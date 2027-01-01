//! Incremental (ISO 32000-1, 7.5.6) saves: the clean base bytes stay untouched,
//! and only the touched pages, annotations and sidecar are appended. A reopen
//! serves `0..base_len` to the viewer and takes the sidecar from the tail.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

use lopdf::{dictionary, Dictionary, Document, IncrementalDocument, Object, ObjectId, Stream, StringFormat};
use serde::Deserialize;

const PT_PER_MM: f64 = 72.0 / 25.4;
const TAIL_SCAN: u64 = 2 * 1024 * 1024;
const MAX_TAIL_BODY: u64 = 64 * 1024 * 1024;
const MAX_OVERLAY_PAGE: usize = 64 * 1024 * 1024;
const MAX_STATE_SCAN: usize = 16 * 1024 * 1024;
const SIDECAR_KEY: &[u8] = b"DipionAnnotations";
const LEGACY_SIDECAR_KEY: &[u8] = b"PDFMasterAnnotations";
const BASE_KEY: &[u8] = b"/PDFMasterBase";
const SIDECAR_PREFIX: &str = "pm1:";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub base_byte_length: u64,
    pub base_page_count: u32,
    pub sidecar: String,
    #[serde(default)]
    pub bookmarks: Vec<Bookmark>,
    #[serde(default)]
    pub pages: Vec<PageUpdate>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub title: String,
    pub page_index: usize,
    pub depth: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageUpdate {
    pub page_index: usize,
    /// Index into the overlay PDF, or none when the page only needs rotation/crop.
    pub overlay_index: Option<usize>,
    pub rotation: i64,
    pub crop_box: Option<CropBox>,
    pub width_mm: f64,
    pub height_mm: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CropBox {
    pub x_mm: f64,
    pub y_mm: f64,
    pub width_mm: f64,
    pub height_mm: f64,
}

/// The clean base length and sidecar found in an incremental file's tail.
#[derive(Debug)]
pub struct Tail {
    pub base_len: u64,
    pub sidecar: String,
}

/// Reads the sidecar of an incrementally saved file without touching the base.
/// Any inconsistency makes this return `None`, so the caller falls back to the
/// legacy read-and-strip path instead of silently losing edits.
pub fn read_tail(path: &Path) -> Option<Tail> {
    let file_len = std::fs::metadata(path).ok()?.len();
    if file_len < 128 {
        return None;
    }
    let tail_len = TAIL_SCAN.min(file_len);
    let tail_start = file_len - tail_len;
    let tail = read_at(path, tail_start, tail_len as usize)?;
    let startxref = tail.windows(9).rposition(|window| window == b"startxref")?;
    let digits = skip_space(&tail, startxref + 9);
    let (xref_at, _) = read_number(&tail, digits)?;
    let startxref_abs = tail_start + startxref as u64;
    if xref_at < 100 || xref_at >= startxref_abs {
        return None;
    }
    let chunk_len = (startxref_abs - xref_at).min(1024 * 1024) as usize;
    let chunk = read_at(path, xref_at, chunk_len)?;
    // An xref stream's dictionary sits at the section start, but a classic
    // xref's trailer dictionary sits at the section END, just before
    // startxref — a section over 1 MB would hide it from the first window.
    let mut base_len = trailer_number(&chunk, BASE_KEY);
    if base_len.is_none() {
        let tail_len = (startxref_abs - xref_at).min(1024 * 1024) as usize;
        if let Some(tail_chunk) = read_at(path, startxref_abs - tail_len as u64, tail_len) {
            base_len = trailer_number(&tail_chunk, BASE_KEY);
        }
    }
    let base_len = base_len?;
    if base_len < 100 || base_len >= file_len || base_len >= xref_at {
        return None;
    }
    let eof_start = base_len.saturating_sub(64);
    let eof = read_at(path, eof_start, (base_len - eof_start) as usize)?;
    if !ends_with_eof(&eof) {
        return None;
    }
    if file_len - base_len > MAX_TAIL_BODY {
        return None;
    }
    let body = read_at(path, base_len, (file_len - base_len) as usize)?;
    let sidecar = extract_sidecar(&body)?;
    if sidecar_base_len(&sidecar)? != base_len {
        return None;
    }
    Some(Tail { base_len, sidecar })
}

/// Writes an incremental update of `base_path[0..base_len]` to `temp`.
/// The base is validated against the manifest, and everything is written to
/// `temp` first so a failure leaves the real file untouched.
pub fn save_to_temp(
    base_path: &Path,
    base_len: u64,
    manifest: &Manifest,
    overlay: &[u8],
    temp: &Path,
) -> Result<u64, String> {
    if manifest.base_byte_length != base_len {
        return Err("The incremental base length changed".into());
    }
    if sidecar_base_len(&manifest.sidecar) != Some(base_len) {
        return Err("The incremental sidecar does not match the base".into());
    }
    let base = read_at(base_path, 0, base_len as usize)
        .ok_or_else(|| format!("Could not read {}: base is missing", base_path.display()))?;
    if !base.starts_with(b"%PDF-") {
        return Err("The incremental base is not a PDF".into());
    }
    if !ends_with_eof(&base) {
        return Err("The incremental base is not a complete PDF".into());
    }
    let base_doc = Document::load_mem(&base).map_err(|error| format!("Could not parse the PDF base: {error}"))?;
    let pages = base_doc.get_pages();
    let page_count = pages.len();
    if page_count != manifest.base_page_count as usize {
        return Err("The PDF changed on disk since it was opened".into());
    }
    let mut incremental = IncrementalDocument::create_from(base, base_doc);
    let mut forms = import_overlays(&mut incremental, manifest, overlay)?;
    apply_page_updates(&mut incremental, &pages, manifest, &mut forms)?;
    write_sidecar_and_outlines(&mut incremental, &pages, manifest)?;
    incremental
        .new_document
        .trailer
        .set(b"PDFMasterBase".to_vec(), Object::Integer(base_len as i64));

    let mut file = BufWriter::new(
        File::create(temp).map_err(|error| format!("Could not create {}: {error}", temp.display()))?,
    );
    incremental
        .save_to(&mut file)
        .map_err(|error| format!("Could not write the incremental PDF: {error}"))?;
    file.flush()
        .map_err(|error| format!("Could not flush {}: {error}", temp.display()))?;
    let file = file
        .into_inner()
        .map_err(|error| format!("Could not finish {}: {error}", temp.display()))?;
    file.sync_all()
        .map_err(|error| format!("Could not sync {}: {error}", temp.display()))?;
    Ok(file
        .metadata()
        .map_err(|error| format!("Could not measure {}: {error}", temp.display()))?
        .len())
}

/// Copies the overlay PDF's page content into one non-isolated Form XObject per
/// touched page, at object ids above the base's highest id.
fn import_overlays(
    incremental: &mut IncrementalDocument,
    manifest: &Manifest,
    overlay: &[u8],
) -> Result<HashMap<usize, ObjectId>, String> {
    let mut forms = HashMap::new();
    if !manifest.pages.iter().any(|page| page.overlay_index.is_some()) {
        return Ok(forms);
    }
    if !overlay.starts_with(b"%PDF-") {
        return Err("The annotation overlay is not a PDF".into());
    }
    let mut overlay_doc =
        Document::load_mem(overlay).map_err(|error| format!("Could not parse the annotation overlay: {error}"))?;
    let start = incremental
        .get_prev_documents()
        .max_id
        .checked_add(1)
        .ok_or_else(|| "The PDF has no object id left".to_string())?;
    overlay_doc.renumber_objects_with(start);
    let overlay_pages: Vec<ObjectId> = overlay_doc.get_pages().values().copied().collect();
    let overlay_max = overlay_doc.max_id;
    for (id, object) in overlay_doc.objects.iter() {
        incremental.new_document.set_object(*id, object.clone());
    }
    incremental.new_document.max_id = incremental.new_document.max_id.max(overlay_max);

    for update in &manifest.pages {
        let Some(overlay_index) = update.overlay_index else {
            continue;
        };
        let page_id = *overlay_pages
            .get(overlay_index)
            .ok_or_else(|| "The annotation overlay page is missing".to_string())?;
        let resources = effective_resources(&overlay_doc, page_id)
            .ok_or_else(|| "The annotation overlay page has no resources".to_string())?;
        let content = overlay_doc
            .get_page_content_with_limit(page_id, MAX_OVERLAY_PAGE)
            .map_err(|error| format!("Could not read the annotation overlay: {error}"))?;
        let width = mm_to_points(update.width_mm)?;
        let height = mm_to_points(update.height_mm)?;
        let dict = dictionary! {
            "Type" => "XObject",
            "Subtype" => "Form",
            "FormType" => 1,
            "BBox" => vec![
                Object::Real(0.0),
                Object::Real(0.0),
                Object::Real(width as f32),
                Object::Real(height as f32)
            ],
            "Resources" => Object::Dictionary(resources),
        };
        forms.insert(update.page_index, incremental.new_document.add_object(Stream::new(dict, content)));
    }
    Ok(forms)
}

fn apply_page_updates(
    incremental: &mut IncrementalDocument,
    pages: &BTreeMap<u32, ObjectId>,
    manifest: &Manifest,
    forms: &mut HashMap<usize, ObjectId>,
) -> Result<(), String> {
    for update in &manifest.pages {
        let page_id = *pages
            .get(&((update.page_index as u32) + 1))
            .ok_or_else(|| "The incremental save names a missing page".to_string())?;
        // Ink coordinates are in the viewer's displayed space; a source /Rotate
        // would need a compensating matrix, so those pages use the full export.
        if inherited_rotation(incremental.get_prev_documents(), page_id) % 360 != 0 {
            return Err("This page has its own rotation; using the full export".into());
        }
        let rotation = normalize_rotation(update.rotation)?;
        let base_crop = page_box(incremental.get_prev_documents(), page_id)
            .ok_or_else(|| "This page has no usable page box; using the full export".to_string())?;
        let crop = match &update.crop_box {
            Some(crop) => {
                let width = mm_to_points(crop.width_mm)?;
                let height = mm_to_points(crop.height_mm)?;
                Some([
                    base_crop[0] + mm_to_points(crop.x_mm)?,
                    base_crop[1] + base_crop[3] - mm_to_points(crop.y_mm)? - height,
                    width,
                    height,
                ])
            }
            None => None,
        };
        incremental
            .opt_clone_object_to_new_document(page_id)
            .map_err(|error| format!("Could not update a page: {error}"))?;
        {
            let page = incremental
                .new_document
                .get_dictionary_mut(page_id)
                .map_err(|error| format!("Could not update a page: {error}"))?;
            if rotation != 0 {
                page.set("Rotate", Object::Integer(rotation));
            }
            if let Some(crop) = crop {
                page.set("CropBox", rect(crop));
            }
        }
        if let Some(form_id) = forms.get(&update.page_index).copied() {
            attach_ink(incremental, page_id, form_id, base_crop, update)?;
        }
    }
    Ok(())
}

/// Wraps the original content in `q ... Q` and draws the ink after it, so a
/// textbook page that leaves its CTM modified cannot flip the overlay.
fn attach_ink(
    incremental: &mut IncrementalDocument,
    page_id: ObjectId,
    form_id: ObjectId,
    crop: [f64; 4],
    update: &PageUpdate,
) -> Result<(), String> {
    let original = page_content_objects(incremental.get_prev_documents(), page_id);
    let mut resources = effective_resources(incremental.get_prev_documents(), page_id).unwrap_or_default();
    let mut xobjects = match resources.get(b"XObject") {
        Ok(Object::Dictionary(dict)) => dict.clone(),
        Ok(Object::Reference(id)) => incremental
            .get_prev_documents()
            .get_object(*id)
            .and_then(Object::as_dict)
            .cloned()
            .unwrap_or_default(),
        _ => Dictionary::new(),
    };
    xobjects.set("PMInk", Object::Reference(form_id));
    resources.set("XObject", Object::Dictionary(xobjects));

    let width = mm_to_points(update.width_mm)?;
    let height = mm_to_points(update.height_mm)?;
    let scale_x = crop[2] / width;
    let scale_y = crop[3] / height;
    // Original pages can leave q/Q unbalanced; unwind every pushed state
    // (including our prefix q) before drawing the ink.
    let pushes = incremental
        .get_prev_documents()
        .get_page_content_with_limit(page_id, MAX_STATE_SCAN)
        .map(|content| graphics_state_depth(&content))
        .unwrap_or(0);
    let prefix = incremental
        .new_document
        .add_object(Stream::new(dictionary! {}, b"q\n".to_vec()));
    let body = format!(
        "{}q {} 0 0 {} {} {} cm /PMInk Do Q\n",
        "Q\n".repeat(pushes + 1),
        number(scale_x),
        number(scale_y),
        number(crop[0]),
        number(crop[1])
    );
    let suffix = incremental
        .new_document
        .add_object(Stream::new(dictionary! {}, body.into_bytes()));

    let mut contents = Vec::with_capacity(original.len() + 2);
    contents.push(Object::Reference(prefix));
    for item in original {
        // A direct stream cannot legally sit in a /Contents array; give it an id.
        if matches!(item, Object::Stream(_)) {
            contents.push(Object::Reference(incremental.new_document.add_object(item)));
        } else {
            contents.push(item);
        }
    }
    contents.push(Object::Reference(suffix));
    let page = incremental
        .new_document
        .get_dictionary_mut(page_id)
        .map_err(|error| format!("Could not append the ink: {error}"))?;
    page.set("Resources", Object::Dictionary(resources));
    page.set("Contents", Object::Array(contents));
    Ok(())
}

fn write_sidecar_and_outlines(
    incremental: &mut IncrementalDocument,
    pages: &BTreeMap<u32, ObjectId>,
    manifest: &Manifest,
) -> Result<(), String> {
    let root = incremental
        .get_prev_documents()
        .trailer
        .get(b"Root")
        .and_then(Object::as_reference)
        .map_err(|error| format!("The PDF has no catalog: {error}"))?;
    incremental
        .opt_clone_object_to_new_document(root)
        .map_err(|error| format!("Could not update the catalog: {error}"))?;

    let entries: Vec<&Bookmark> = manifest
        .bookmarks
        .iter()
        .filter(|bookmark| bookmark.page_index < pages.len())
        .collect();
    if entries.is_empty() {
        let catalog = incremental
            .new_document
            .catalog_mut()
            .map_err(|error| format!("Could not update the catalog: {error}"))?;
        catalog.remove(b"Outlines");
        catalog.remove(b"PageMode");
    } else {
        let outlines_id = incremental.new_document.add_object(dictionary! { "Type" => "Outlines" });
        let mut parents = vec![outlines_id];
        let mut last_child: HashMap<ObjectId, ObjectId> = HashMap::new();
        let mut descendants: HashMap<ObjectId, u32> = HashMap::new();
        for entry in entries {
            let depth = entry.depth.min(parents.len() - 1);
            parents.truncate(depth + 1);
            let parent = parents[depth];
            let page_id = pages[&((entry.page_index as u32) + 1)];
            let previous = last_child.get(&parent).copied();
            let mut item = dictionary! {
                "Title" => text_string(&entry.title),
                "Parent" => parent,
                "Dest" => vec![Object::Reference(page_id), Object::Name(b"Fit".to_vec())],
            };
            if let Some(previous) = previous {
                item.set("Prev", previous);
            }
            let item_id = incremental.new_document.add_object(item);
            if let Some(previous) = previous {
                if let Ok(Object::Dictionary(dict)) = incremental.new_document.get_object_mut(previous) {
                    dict.set("Next", item_id);
                }
            }
            if let Ok(Object::Dictionary(dict)) = incremental.new_document.get_object_mut(parent) {
                if previous.is_none() {
                    dict.set("First", item_id);
                }
                dict.set("Last", item_id);
            }
            last_child.insert(parent, item_id);
            for ancestor in &parents {
                *descendants.entry(*ancestor).or_insert(0) += 1;
            }
            parents.push(item_id);
        }
        for (id, count) in descendants {
            if let Ok(Object::Dictionary(dict)) = incremental.new_document.get_object_mut(id) {
                dict.set("Count", Object::Integer(count as i64));
            }
        }
        let catalog = incremental
            .new_document
            .catalog_mut()
            .map_err(|error| format!("Could not update the catalog: {error}"))?;
        catalog.set("Outlines", outlines_id);
        catalog.set("PageMode", "UseOutlines");
    }

    let catalog = incremental
        .new_document
        .catalog_mut()
        .map_err(|error| format!("Could not update the catalog: {error}"))?;
    catalog.remove(LEGACY_SIDECAR_KEY);
    catalog.set(SIDECAR_KEY.to_vec(), Object::string_literal(manifest.sidecar.as_bytes().to_vec()));
    Ok(())
}

fn effective_resources(doc: &Document, page_id: ObjectId) -> Option<Dictionary> {
    let mut node = doc.get_dictionary(page_id).ok()?;
    let mut seen = HashSet::new();
    loop {
        match node.get(b"Resources") {
            Ok(Object::Dictionary(dict)) => return Some(dict.clone()),
            Ok(Object::Reference(id)) => return doc.get_dictionary(*id).ok().cloned(),
            Ok(_) => return None,
            Err(_) => {}
        }
        let parent = node.get(b"Parent").and_then(Object::as_reference).ok()?;
        if !seen.insert(parent) {
            return None;
        }
        node = doc.get_dictionary(parent).ok()?;
    }
}

/// The page's effective CropBox, or its MediaBox when it has none.
fn page_box(doc: &Document, page_id: ObjectId) -> Option<[f64; 4]> {
    for key in [b"CropBox".as_slice(), b"MediaBox".as_slice()] {
        let value = match inherited_value(doc, page_id, key) {
            Some(Object::Reference(id)) => doc.get_object(*id).ok()?,
            Some(value) => value,
            None => continue,
        };
        if let Object::Array(values) = value {
            if values.len() == 4 {
                let numbers: Option<Vec<f64>> = values.iter().map(|value| number_value(value)).collect();
                if let Some(numbers) = numbers {
                    let x0 = numbers[0].min(numbers[2]);
                    let y0 = numbers[1].min(numbers[3]);
                    let x1 = numbers[0].max(numbers[2]);
                    let y1 = numbers[1].max(numbers[3]);
                    let width = x1 - x0;
                    let height = y1 - y0;
                    if width > 0.0 && height > 0.0 {
                        return Some([x0, y0, width, height]);
                    }
                }
            }
        }
    }
    None
}

fn inherited_rotation(doc: &Document, page_id: ObjectId) -> i64 {
    let value = match inherited_value(doc, page_id, b"Rotate") {
        Some(Object::Reference(id)) => doc.get_object(*id).ok(),
        Some(value) => Some(value),
        None => None,
    };
    value
        .and_then(number_value)
        .map(|value| value.round() as i64)
        .unwrap_or(0)
}

fn inherited_value<'a>(doc: &'a Document, page_id: ObjectId, key: &[u8]) -> Option<&'a Object> {
    let mut node = doc.get_dictionary(page_id).ok()?;
    let mut seen = HashSet::new();
    loop {
        if let Ok(value) = node.get(key) {
            return Some(value);
        }
        let parent = node.get(b"Parent").and_then(Object::as_reference).ok()?;
        if !seen.insert(parent) {
            return None;
        }
        node = doc.get_dictionary(parent).ok()?;
    }
}

fn page_content_objects(doc: &Document, page_id: ObjectId) -> Vec<Object> {
    fn collect(doc: &Document, object: &Object, out: &mut Vec<Object>, depth: usize) {
        if depth > 16 {
            return;
        }
        match object {
            Object::Reference(id) => match doc.get_object(*id) {
                Ok(Object::Array(array)) => {
                    for item in array {
                        collect(doc, item, out, depth + 1);
                    }
                }
                _ => out.push(Object::Reference(*id)),
            },
            Object::Array(array) => {
                for item in array {
                    collect(doc, item, out, depth + 1);
                }
            }
            Object::Stream(_) => out.push(object.clone()),
            _ => {}
        }
    }

    let mut out = Vec::new();
    if let Ok(page) = doc.get_dictionary(page_id) {
        if let Ok(contents) = page.get(b"Contents") {
            collect(doc, contents, &mut out, 0);
        }
    }
    out
}

/// Net open graphics-state saves left by a page's content stream.
fn graphics_state_depth(content: &[u8]) -> usize {
    let mut depth = 0i64;
    let mut at = 0usize;
    let is_space = |byte: u8| byte.is_ascii_whitespace();
    let is_delim = |byte: u8| matches!(byte, b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%');
    while at < content.len() {
        let byte = content[at];
        if is_space(byte) {
            at += 1;
            continue;
        }
        if byte == b'%' {
            while at < content.len() && content[at] != b'\n' && content[at] != b'\r' {
                at += 1;
            }
            continue;
        }
        if byte == b'(' {
            let mut nesting = 1usize;
            at += 1;
            while at < content.len() && nesting > 0 {
                match content[at] {
                    b'\\' => at += 2,
                    b'(' => {
                        nesting += 1;
                        at += 1;
                    }
                    b')' => {
                        nesting -= 1;
                        at += 1;
                    }
                    _ => at += 1,
                }
            }
            continue;
        }
        if byte == b'<' {
            if content.get(at + 1) == Some(&b'<') {
                // Track nested `<< ... >>` dictionaries so an inner `>` cannot exit early.
                let mut nesting = 1usize;
                at += 2;
                while at < content.len() && nesting > 0 {
                    if content[at] == b'<' && content.get(at + 1) == Some(&b'<') {
                        nesting += 1;
                        at += 2;
                    } else if content[at] == b'>' && content.get(at + 1) == Some(&b'>') {
                        nesting -= 1;
                        at += 2;
                    } else {
                        at += 1;
                    }
                }
            } else {
                at += 1;
                while at < content.len() && content[at] != b'>' {
                    at += 1;
                }
                at += 1;
            }
            continue;
        }
        if byte == b'/' || is_delim(byte) {
            at += 1;
            while at < content.len() && !is_space(content[at]) && !is_delim(content[at]) {
                at += 1;
            }
            continue;
        }
        let start = at;
        while at < content.len() && !is_space(content[at]) && !is_delim(content[at]) {
            at += 1;
        }
        match &content[start..at] {
            b"q" => depth += 1,
            b"Q" => depth -= 1,
            _ => {}
        }
    }
    depth.max(0) as usize
}

fn normalize_rotation(value: i64) -> Result<i64, String> {
    let rotation = ((value % 360) + 360) % 360;
    if matches!(rotation, 0 | 90 | 180 | 270) {
        Ok(rotation)
    } else {
        Err("Unsupported page rotation".into())
    }
}

fn mm_to_points(value: f64) -> Result<f64, String> {
    let points = value * PT_PER_MM;
    if points.is_finite() && points > 0.0 {
        Ok(points)
    } else {
        Err("A page has an invalid size".into())
    }
}

fn number(value: f64) -> String {
    let mut text = format!("{value:.6}");
    while text.ends_with('0') {
        text.pop();
    }
    if text.ends_with('.') {
        text.pop();
    }
    if text == "-0" {
        "0".into()
    } else {
        text
    }
}

fn rect(values: [f64; 4]) -> Object {
    Object::Array(
        values
            .iter()
            .map(|value| Object::Real(*value as f32))
            .collect::<Vec<_>>(),
    )
}

fn number_value(object: &Object) -> Option<f64> {
    match object {
        Object::Integer(value) => Some(*value as f64),
        Object::Real(value) => Some(*value as f64),
        _ => None,
    }
}

fn text_string(value: &str) -> Object {
    let mut bytes = vec![0xFE, 0xFF];
    for unit in value.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    Object::String(bytes, StringFormat::Hexadecimal)
}

fn skip_space(bytes: &[u8], mut at: usize) -> usize {
    while at < bytes.len() && bytes[at].is_ascii_whitespace() {
        at += 1;
    }
    at
}

fn read_number(bytes: &[u8], at: usize) -> Option<(u64, usize)> {
    let mut end = at;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    if end == at {
        return None;
    }
    let value = std::str::from_utf8(&bytes[at..end]).ok()?.parse().ok()?;
    Some((value, end))
}

fn read_at(path: &Path, offset: u64, len: usize) -> Option<Vec<u8>> {
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut bytes = vec![0u8; len];
    let mut read = 0;
    while read < len {
        let count = file.read(&mut bytes[read..]).ok()?;
        if count == 0 {
            break;
        }
        read += count;
    }
    bytes.truncate(read);
    Some(bytes)
}

fn ends_with_eof(bytes: &[u8]) -> bool {
    let end = bytes
        .iter()
        .rposition(|byte| !byte.is_ascii_whitespace())
        .map(|index| index + 1)
        .unwrap_or(0);
    end >= 5 && &bytes[end - 5..end] == b"%%EOF"
}

fn trailer_number(bytes: &[u8], key: &[u8]) -> Option<u64> {
    let at = bytes.windows(key.len()).position(|window| window == key)?;
    read_number(bytes, skip_space(bytes, at + key.len())).map(|(value, _)| value)
}

/// The sidecar string can be a PDF literal `(...)` or hex `<...>` string.
/// Steps backward past bogus trailing markers, matching the JS reader.
/// Prefers the current `DipionAnnotations` key and falls back to the legacy
/// `PDFMasterAnnotations` key for files saved by v1.0.0.
fn extract_sidecar(bytes: &[u8]) -> Option<String> {
    extract_sidecar_for_key(bytes, SIDECAR_KEY)
        .or_else(|| extract_sidecar_for_key(bytes, LEGACY_SIDECAR_KEY))
}

fn extract_sidecar_for_key(bytes: &[u8], key: &[u8]) -> Option<String> {
    let mut limit = bytes.len();
    while limit >= key.len() {
        let at = bytes[..limit].windows(key.len()).rposition(|window| window == key)?;
        let value = skip_space(bytes, at + key.len());
        let parsed = match bytes.get(value) {
            Some(b'(') => parse_literal(bytes, value + 1),
            Some(b'<') => parse_hex(bytes, value + 1),
            _ => None,
        };
        if let Some(parsed) = parsed {
            if parsed.starts_with(SIDECAR_PREFIX) {
                return Some(parsed);
            }
        }
        if at == 0 {
            break;
        }
        limit = at;
    }
    None
}

fn parse_literal(bytes: &[u8], mut at: usize) -> Option<String> {
    let mut out = Vec::new();
    let mut depth = 1usize;
    while at < bytes.len() {
        let byte = bytes[at];
        at += 1;
        match byte {
            b'\\' => {
                let escaped = *bytes.get(at)?;
                at += 1;
                match escaped {
                    b'n' => out.push(b'\n'),
                    b'r' => out.push(b'\r'),
                    b't' => out.push(b'\t'),
                    b'b' => out.push(0x08),
                    b'f' => out.push(0x0C),
                    b'(' | b')' | b'\\' => out.push(escaped),
                    b'\r' => {
                        if bytes.get(at) == Some(&b'\n') {
                            at += 1;
                        }
                    }
                    b'\n' => {}
                    b'0'..=b'7' => {
                        let mut value = u32::from(escaped - b'0');
                        for _ in 0..2 {
                            match bytes.get(at) {
                                Some(digit @ b'0'..=b'7') => {
                                    value = value * 8 + u32::from(digit - b'0');
                                    at += 1;
                                }
                                _ => break,
                            }
                        }
                        out.push((value & 0xFF) as u8);
                    }
                    other => out.push(other),
                }
            }
            b'(' => {
                depth += 1;
                out.push(byte);
            }
            b')' => {
                depth -= 1;
                if depth == 0 {
                    return String::from_utf8(out).ok();
                }
                out.push(byte);
            }
            _ => out.push(byte),
        }
    }
    None
}

fn parse_hex(bytes: &[u8], mut at: usize) -> Option<String> {
    let mut out = Vec::new();
    let mut high = None;
    while at < bytes.len() {
        let byte = bytes[at];
        at += 1;
        match byte {
            b'>' => {
                if high.is_some() {
                    out.push(0);
                }
                return String::from_utf8(out).ok();
            }
            byte if byte.is_ascii_hexdigit() => {
                let value = (byte as char).to_digit(16)? as u8;
                match high.take() {
                    Some(high) => out.push((high << 4) | value),
                    None => high = Some(value),
                }
            }
            byte if byte.is_ascii_whitespace() => {}
            _ => return None,
        }
    }
    None
}

fn sidecar_base_len(value: &str) -> Option<u64> {
    use base64::Engine as _;
    let encoded = value.strip_prefix(SIDECAR_PREFIX)?;
    let json = base64::engine::general_purpose::STANDARD.decode(encoded).ok()?;
    let parsed: serde_json::Value = serde_json::from_slice(&json).ok()?;
    parsed.get("baseByteLength")?.as_u64()
}

#[cfg(test)]
mod tests {
    use super::{
        ends_with_eof, extract_sidecar, parse_hex, parse_literal, read_tail, save_to_temp, sidecar_base_len,
        Bookmark, Manifest, PageUpdate,
    };
    use base64::Engine as _;
    use lopdf::{dictionary, Document, Object, Stream};
    use std::path::PathBuf;

    fn temp(name: &str) -> PathBuf {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "dipion-reader-inc-{name}-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A two-page PDF whose pages share one indirect resources dictionary.
    fn base_pdf(classic: bool, shared_resources: bool) -> Vec<u8> {
        let mut doc = Document::new();
        doc.version = if classic { "1.4".into() } else { "1.5".into() };
        if classic {
            doc.reference_table.cross_reference_type = lopdf::xref::XrefType::CrossReferenceTable;
        } else {
            doc.reference_table.cross_reference_type = lopdf::xref::XrefType::CrossReferenceStream;
        }
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica"
        });
        let resources_id = doc.add_object(dictionary! { "Font" => dictionary! { "F1" => font_id } });
        let mut kids = Vec::new();
        for index in 0..2 {
            let content_id = doc.add_object(Stream::new(
                dictionary! {},
                format!("BT /F1 12 Tf 72 {} Td (Page {}) Tj ET", 700 - index * 40, index + 1).into_bytes(),
            ));
            let mut page = dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 300.into(), 300.into()],
                "Contents" => content_id,
            };
            if shared_resources {
                page.set("Resources", resources_id);
            }
            kids.push(doc.add_object(page));
        }
        let mut pages = dictionary! { "Type" => "Pages", "Count" => 2 };
        pages.set(
            "Kids",
            Object::Array(kids.into_iter().map(Object::Reference).collect::<Vec<_>>()),
        );
        if !shared_resources {
            pages.set("Resources", resources_id);
        }
        doc.set_object(pages_id, pages);
        let catalog_id = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog_id);
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        bytes
    }

    fn overlay_pdf() -> Vec<u8> {
        let mut doc = Document::new();
        let pages_id = doc.new_object_id();
        let content = doc.add_object(Stream::new(dictionary! {}, b"0 0 1 rg 10 10 20 20 re f".to_vec()));
        let page = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 300.into(), 300.into()],
            "Contents" => content,
            "Resources" => dictionary! {},
        });
        let mut pages = dictionary! { "Type" => "Pages", "Count" => 1 };
        pages.set("Kids", Object::Array(vec![Object::Reference(page)]));
        doc.set_object(pages_id, pages);
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        bytes
    }

    fn sidecar(base_len: u64) -> String {
        let json = serde_json::json!({
            "version": 2,
            "title": "Test",
            "savedAt": "2026-01-01T00:00:00.000Z",
            "baseByteLength": base_len,
            "pages": [],
        });
        format!(
            "pm1:{}",
            base64::engine::general_purpose::STANDARD.encode(serde_json::to_vec(&json).unwrap())
        )
    }

    fn manifest(base_len: u64, sidecar: String, pages: Vec<PageUpdate>) -> Manifest {
        Manifest {
            base_byte_length: base_len,
            base_page_count: 2,
            sidecar,
            bookmarks: vec![Bookmark {
                title: "First".into(),
                page_index: 0,
                depth: 0,
            }],
            pages,
        }
    }

    fn update(page_index: usize, overlay_index: Option<usize>) -> PageUpdate {
        PageUpdate {
            page_index,
            overlay_index,
            rotation: 0,
            crop_box: None,
            width_mm: 300.0 / (72.0 / 25.4),
            height_mm: 300.0 / (72.0 / 25.4),
        }
    }

    fn save(dir: &std::path::Path, base: &[u8], manifest: &Manifest, overlay: &[u8]) -> (PathBuf, Vec<u8>) {
        let base_path = dir.join("base.pdf");
        std::fs::write(&base_path, base).unwrap();
        let out = dir.join("out.pdf");
        let len = save_to_temp(&base_path, base.len() as u64, manifest, overlay, &out).unwrap();
        let bytes = std::fs::read(&out).unwrap();
        assert_eq!(len, bytes.len() as u64);
        (out, bytes)
    }

    #[test]
    fn appends_an_incremental_tail_for_classic_and_xref_stream_bases() {
        for classic in [true, false] {
            let dir = temp("roundtrip");
            let base = base_pdf(classic, true);
            let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![update(0, Some(0))]);
            let (out, bytes) = save(&dir, &base, &manifest, &overlay_pdf());
            assert!(ends_with_eof(&bytes));
            assert_eq!(&bytes[..base.len()], base.as_slice());
            let tail = read_tail(&out).expect("tail detected");
            assert_eq!(tail.base_len, base.len() as u64);
            assert_eq!(tail.sidecar, manifest.sidecar);
            let opened = Document::load_mem(&bytes).unwrap();
            assert_eq!(opened.get_pages().len(), 2);
            assert!(opened.catalog().unwrap().has(b"DipionAnnotations"));
            assert!(!opened.catalog().unwrap().has(b"PDFMasterAnnotations"));
            std::fs::remove_dir_all(&dir).unwrap();
        }
    }

    #[test]
    fn wraps_content_and_keeps_shared_resources_untouched() {
        let dir = temp("resources");
        let base = base_pdf(false, true);
        let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![update(0, Some(0))]);
        let (_, bytes) = save(&dir, &base, &manifest, &overlay_pdf());
        let opened = Document::load_mem(&bytes).unwrap();
        let pages: Vec<_> = opened.get_pages().values().copied().collect();

        let first = opened.get_dictionary(pages[0]).unwrap();
        let contents = first.get(b"Contents").unwrap().as_array().unwrap();
        assert_eq!(contents.len(), 3);
        let resources = first.get(b"Resources").unwrap().as_dict().unwrap();
        assert!(resources.get(b"XObject").unwrap().as_dict().unwrap().has(b"PMInk"));
        assert!(resources.get(b"Font").unwrap().as_dict().unwrap().has(b"F1"));

        let second = opened.get_dictionary(pages[1]).unwrap();
        let shared = second.get(b"Resources").unwrap().as_reference().unwrap();
        let shared = opened.get_dictionary(shared).unwrap();
        assert!(!shared.has(b"XObject"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_second_save_replaces_the_tail_without_growing_it() {
        let dir = temp("repeat");
        let base = base_pdf(true, true);
        let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![update(0, Some(0))]);
        let (_, first) = save(&dir, &base, &manifest, &overlay_pdf());
        let (_, second) = save(&dir, &base, &manifest, &overlay_pdf());
        assert_eq!(first, second);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn saves_a_sidecar_with_no_touched_pages() {
        let dir = temp("empty");
        let base = base_pdf(true, true);
        let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![]);
        let (out, bytes) = save(&dir, &base, &manifest, &[]);
        assert_eq!(&bytes[..base.len()], base.as_slice());
        assert!(read_tail(&out).is_some());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_a_trailer_that_disagrees_with_the_sidecar() {
        let dir = temp("strict");
        let base = base_pdf(true, true);
        let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![update(0, Some(0))]);
        let (out, mut bytes) = save(&dir, &base, &manifest, &overlay_pdf());
        let key = b"/PDFMasterBase ";
        let at = bytes.windows(key.len()).rposition(|window| window == key).unwrap() + key.len();
        let digits = bytes[at..].iter().take_while(|byte| byte.is_ascii_digit()).count();
        assert!(digits > 0);
        let replacement = format!("{:0width$}", base.len() + 1, width = digits);
        bytes[at..at + digits].copy_from_slice(replacement.as_bytes());
        std::fs::write(&out, bytes).unwrap();
        assert!(read_tail(&out).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn extracts_literal_and_hex_sidecars() {
        let current = b"<< /DipionAnnotations (pm1:new) >>";
        assert_eq!(extract_sidecar(current).as_deref(), Some("pm1:new"));
        let literal = b"<< /PDFMasterAnnotations (pm1:abc) >>";
        assert_eq!(extract_sidecar(literal).as_deref(), Some("pm1:abc"));
        let escaped = b"<< /PDFMasterAnnotations (pm1:a\\(b\\)c) >>";
        assert_eq!(extract_sidecar(escaped).as_deref(), Some("pm1:a(b)c"));
        let hex = b"<< /PDFMasterAnnotations <706d313a616263> >>";
        assert_eq!(extract_sidecar(hex).as_deref(), Some("pm1:abc"));
        let both = b"<< /PDFMasterAnnotations (pm1:old) /DipionAnnotations (pm1:new) >>";
        assert_eq!(extract_sidecar(both).as_deref(), Some("pm1:new"));
        assert_eq!(parse_literal(b"a\\142c)", 0).as_deref(), Some("abc"));
        assert_eq!(parse_hex(b"41 42>", 0).as_deref(), Some("AB"));
        assert_eq!(sidecar_base_len("pm1:abc"), None);
    }

    #[test]
    fn extracts_sidecar_past_bogus_trailing_markers() {
        let mut bytes = b"<< /PDFMasterAnnotations (pm1:real) >>".to_vec();
        bytes.extend_from_slice(
            b" /PDFMasterAnnotations (bogus) /PDFMasterAnnotations 42 /PDFMasterAnnotations <706d323a66616b65>",
        );
        assert_eq!(extract_sidecar(&bytes).as_deref(), Some("pm1:real"));
    }

    #[test]
    fn erasing_every_annotation_round_trips_through_read_tail() {
        let dir = temp("erase-all");
        let base = base_pdf(true, true);
        let base_len = base.len() as u64;
        let with_ink = manifest(base_len, sidecar(base_len), vec![update(0, Some(0))]);
        let (out, _) = save(&dir, &base, &with_ink, &overlay_pdf());
        assert!(read_tail(&out).is_some());

        let erased = manifest(base_len, sidecar(base_len), vec![]);
        let out_clean = dir.join("clean.pdf");
        save_to_temp(&dir.join("base.pdf"), base_len, &erased, &[], &out_clean).unwrap();
        let bytes = std::fs::read(&out_clean).unwrap();
        assert_eq!(&bytes[..base.len()], base.as_slice());
        let tail = read_tail(&out_clean).expect("clean tail detected");
        assert_eq!(tail.base_len, base_len);
        assert_eq!(tail.sidecar, erased.sidecar);
        let opened = Document::load_mem(&bytes).unwrap();
        assert_eq!(opened.get_pages().len(), 2);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn unwinds_unbalanced_page_graphics_state_before_drawing_ink() {
        let dir = temp("unbalanced");
        let mut doc = Document::new();
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica"
        });
        let content_id = doc.add_object(Stream::new(
            dictionary! {},
            b"q 2 0 0 2 10 20 cm BT /F1 12 Tf (q Q) Tj ET".to_vec(),
        ));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 300.into(), 300.into()],
            "Contents" => content_id,
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => font_id } },
        });
        let mut pages = dictionary! { "Type" => "Pages", "Count" => 1 };
        pages.set("Kids", Object::Array(vec![Object::Reference(page_id)]));
        doc.set_object(pages_id, pages);
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut base = Vec::new();
        doc.save_to(&mut base).unwrap();

        let mut manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![update(0, Some(0))]);
        manifest.base_page_count = 1;
        let (_, bytes) = save(&dir, &base, &manifest, &overlay_pdf());
        let opened = Document::load_mem(&bytes).unwrap();
        let pages: Vec<_> = opened.get_pages().values().copied().collect();
        let page = opened.get_dictionary(pages[0]).unwrap();
        let contents = page.get(b"Contents").unwrap().as_array().unwrap();
        assert_eq!(contents.len(), 3);
        let prefix = opened
            .get_object(contents[0].as_reference().unwrap())
            .unwrap()
            .as_stream()
            .unwrap()
            .decompressed_content()
            .unwrap();
        assert_eq!(prefix, b"q\n");
        let suffix = opened
            .get_object(contents[2].as_reference().unwrap())
            .unwrap()
            .as_stream()
            .unwrap()
            .decompressed_content()
            .unwrap();
        let suffix = String::from_utf8(suffix).unwrap();
        assert!(suffix.starts_with("Q\nQ\n"), "suffix starts with {suffix:?}");
        assert!(suffix.contains("/PMInk Do Q"), "suffix is {suffix:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn read_tail_tolerates_trailing_junk_after_eof() {
        let dir = temp("trailing-junk");
        let base = base_pdf(true, true);
        let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![]);
        let (out, mut bytes) = save(&dir, &base, &manifest, &[]);
        bytes.extend_from_slice(b"\n   \n trailing junk after the last EOF\n");
        std::fs::write(&out, bytes).unwrap();
        let tail = read_tail(&out).expect("tail detected past trailing junk");
        assert_eq!(tail.base_len, base.len() as u64);
        assert_eq!(tail.sidecar, manifest.sidecar);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn inherited_page_attributes_are_used() {
        let dir = temp("inherited");
        let mut base = base_pdf(true, false);
        let _ = &mut base;
        let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![update(1, Some(0))]);
        let (_, bytes) = save(&dir, &base, &manifest, &overlay_pdf());
        let opened = Document::load_mem(&bytes).unwrap();
        let pages: Vec<_> = opened.get_pages().values().copied().collect();
        let page = opened.get_dictionary(pages[1]).unwrap();
        assert!(page.get(b"Resources").unwrap().as_dict().unwrap().has(b"XObject"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejected_page_rotation_leaves_no_output() {
        let dir = temp("rotation");
        let base = base_pdf(true, true);
        let mut update = update(0, Some(0));
        update.rotation = 45;
        let manifest = manifest(base.len() as u64, sidecar(base.len() as u64), vec![update]);
        let base_path = dir.join("base.pdf");
        std::fs::write(&base_path, &base).unwrap();
        let out = dir.join("out.pdf");
        assert!(save_to_temp(&base_path, base.len() as u64, &manifest, &overlay_pdf(), &out).is_err());
        assert!(!out.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn graphics_state_depth_ignores_nested_dictionary_tokens() {
        let content = b"q << /A << /B 1 >> q >> Q";
        assert_eq!(super::graphics_state_depth(content), 0);
        let unbalanced = b"q << /A << /B (x) >> q q >>";
        assert_eq!(super::graphics_state_depth(unbalanced), 1);
    }
}
