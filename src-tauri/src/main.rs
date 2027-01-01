#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod pdf_incremental;

use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::http::{header, Method, Response, StatusCode};
use tauri::{Emitter, Manager};

/// One file the frontend opened or saved. The id is the only handle the webview
/// may use to read bytes; the path is returned for Ctrl+S and for display.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeFileMeta {
    id: String,
    path: String,
    name: String,
    size: u64,
    has_sidecar: bool,
    /// Present for an incrementally saved file: the sidecar lives in the tail.
    #[serde(skip_serializing_if = "Option::is_none")]
    inline_sidecar: Option<String>,
}

#[derive(Clone)]
struct FileEntry {
    /// The real path the user opened. It is what Ctrl+S overwrites.
    path: PathBuf,
    path_key: String,
    /// The file actually served for `id`. It becomes a snapshot after a save so
    /// the PDF.js document keeps reading the bytes its xref table was built from.
    backing: PathBuf,
    backing_key: String,
    /// For an incremental save the viewer only sees `0..byte_limit`; the tail
    /// carries the baked ink and is never streamed to PDF.js.
    byte_limit: Option<u64>,
}

struct FileRegistry {
    next_id: u64,
    /// Pre-canonicalized keys of files the user explicitly chose through a
    /// dialog or the command line, so checks never do disk syscalls under lock.
    path_keys: HashSet<String>,
    entries: HashMap<String, FileEntry>,
    /// Paths the user has opened before, so a restored workspace tab can be
    /// re-registered after a restart without accepting arbitrary paths.
    known: Vec<PathBuf>,
    known_keys: HashSet<String>,
    known_file: Option<PathBuf>,
    snapshots: HashSet<PathBuf>,
}

impl FileRegistry {
    fn new() -> Self {
        Self {
            next_id: 0,
            path_keys: HashSet::new(),
            entries: HashMap::new(),
            known: Vec::new(),
            known_keys: HashSet::new(),
            known_file: None,
            snapshots: HashSet::new(),
        }
    }
}

static REGISTRY: OnceLock<Mutex<FileRegistry>> = OnceLock::new();
static STARTUP_PDF: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The frontend proves it booted by asking for the boot query. Until then the
/// window closes on the first `X`, so a broken WebView2 can never trap the user.
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);
/// Set by the frontend once it has handled the close request itself.
static FORCE_CLOSE: AtomicBool = AtomicBool::new(false);

/// Saves one file suffix for temp and snapshot siblings; concurrent writes must
/// never pick the same name.
static FILE_SEQ: AtomicU64 = AtomicU64::new(0);

const SIDECAR_MARKER: &[u8] = b"DipionAnnotations";
const LEGACY_SIDECAR_MARKER: &[u8] = b"PDFMasterAnnotations";
/// Comment PDF Master can leave near the header; a full scan is then worthwhile.
const SIDECAR_HINT: &[u8] = b"%PDFMaster";
/// Files this small are cheaper to scan whole than to seek around.
const SIDECAR_SMALL_FILE: u64 = 4 * 1024 * 1024;
const SIDECAR_HEAD_BYTES: u64 = 256 * 1024;
const SIDECAR_TAIL_BYTES: u64 = 4 * 1024 * 1024;
const SIDECAR_CATALOG_BYTES: u64 = 64 * 1024;
const KNOWN_LIMIT: usize = 500;

fn registry() -> &'static Mutex<FileRegistry> {
    REGISTRY.get_or_init(|| Mutex::new(FileRegistry::new()))
}

fn normalize_path(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Comparable form of a path: canonical, without Windows' verbatim prefix and
/// case-insensitive there, because the same file reached the app in different
/// spellings (dialog vs. restored workspace) must stay one allowed path.
fn path_key(path: &Path) -> String {
    let normalized = normalize_path(path);
    let text = normalized.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text).to_string();
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text
    }
}

/// Fast key comparison for already-canonicalized paths stored in `known`.
fn path_key_nofs(path: &Path) -> String {
    let text = path.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text.to_string()
    }
}

fn remember_known(registry: &mut FileRegistry, path: PathBuf, key: String) {
    // O(1) normalized-key dedupe: no canonicalize() syscalls under the mutex.
    if !registry.known_keys.insert(key) {
        return;
    }
    registry.known.push(path);
    while registry.known.len() > KNOWN_LIMIT {
        let removed = registry.known.remove(0);
        registry.known_keys.remove(&path_key_nofs(&removed));
    }
    if let Some(file) = &registry.known_file {
        let _ = write_known_file(file, &registry.known);
    }
}

fn allow_path(path: &Path) {
    let normalized = normalize_path(path);
    let key = path_key_nofs(&normalized);
    if let Ok(mut registry) = registry().lock() {
        registry.path_keys.insert(key.clone());
        registry.path_keys.insert(path_key_nofs(path));
        remember_known(&mut registry, normalized, key);
    }
}

fn is_path_allowed(path: &Path) -> bool {
    let key = path_key(path);
    registry()
        .lock()
        .map(|registry| registry.path_keys.contains(&key))
        .unwrap_or(false)
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            let extension = extension.to_ascii_lowercase();
            extension == "md" || extension == "markdown"
        })
        .unwrap_or(false)
}

/// Percent-encodes a value. Safe bytes pass through; everything else is `%XX`.
/// `space_as_plus` is for the boot query, where spaces become `+` so a paper
/// name such as `A4 Landscape` survives the trip into the webview. Otherwise
/// this is strict RFC 3986 component encoding (`encodeURIComponent`
/// compatible): spaces are `%20` and a literal `+` stays a `+`.
fn encode_uri(value: &str, space_as_plus: bool) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (byte as char).to_string(),
            b' ' if space_as_plus => "+".to_string(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// Strict RFC 3986 decoding; `+` is a literal plus, never a space.
fn decode_component(value: &str) -> Result<String, String> {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] != b'%' {
            decoded.push(bytes[index]);
            index += 1;
            continue;
        }
        if index + 2 >= bytes.len() {
            return Err("Malformed percent escape".into());
        }
        let high = hex_value(bytes[index + 1]).ok_or("Malformed percent escape")?;
        let low = hex_value(bytes[index + 2]).ok_or("Malformed percent escape")?;
        decoded.push(high * 16 + low);
        index += 3;
    }
    String::from_utf8(decoded).map_err(|error| format!("Path is not valid UTF-8: {error}"))
}

/// Maps `--new "A4 Landscape" --fullscreen --print` onto the same query contract
/// the browser build reads (`?new=A4+Landscape&fullscreen=1&print=1`).
fn boot_query(args: &[String]) -> String {
    let mut query: Vec<String> = Vec::new();
    let mut index = 0;
    while index < args.len() {
        // Windows launchers use `/flag` as well as `--flag`.
        let trimmed = args[index].trim_start_matches(['-', '/']);
        let (raw_name, inline) = match trimmed.split_once(['=', ':']) {
            Some((name, value)) => (name, Some(value.to_string())),
            None => (trimmed, None),
        };
        let lower = raw_name.to_ascii_lowercase();
        let (name, negated) = match lower.strip_prefix("no-") {
            Some(rest) => (rest.to_string(), true),
            None => (lower, false),
        };
        match name.as_str() {
            "new" => {
                let value = match inline {
                    Some(value) => Some(value),
                    None if index + 1 < args.len() => {
                        index += 1;
                        Some(args[index].clone())
                    }
                    None => None,
                };
                if let Some(value) = value.filter(|value| !value.trim().is_empty()) {
                    query.push(format!("new={}", encode_uri(value.trim(), true)));
                }
            }
            "fullscreen" | "print" => {
                let on = !negated && inline.as_deref().map(is_on).unwrap_or(true);
                if on {
                    query.push(format!("{name}=1"));
                }
            }
            _ => {}
        }
        index += 1;
    }
    query.join("&")
}

/// A flag with no value is on; `0`, `false`, `off` and `no` switch it off.
fn is_on(value: &str) -> bool {
    !matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "0" | "false" | "off" | "no"
    )
}

#[derive(Debug, PartialEq, Eq)]
enum CliAction {
    Version,
    Help,
}

/// Checks for `--version`/`-V` and `--help`/`-h` before any GUI or GTK init.
fn cli_action(args: &[String]) -> Option<CliAction> {
    for arg in args {
        if arg == "--" {
            return None;
        }
        match arg.as_str() {
            "--version" | "-V" => return Some(CliAction::Version),
            "--help" | "-h" => return Some(CliAction::Help),
            _ => {}
        }
    }
    None
}

fn version_text() -> String {
    format!("Dipion Reader {}", env!("CARGO_PKG_VERSION"))
}

fn help_text() -> String {
    format!(
        "{}\n\
         \n\
         Usage:\n\
         \x20 dipion-reader [OPTIONS] [FILE]\n\
         \n\
         Arguments:\n\
         \x20 [FILE]              Open a PDF or Markdown (.md/.markdown) file\n\
         \n\
         Options:\n\
         \x20 --new <TEMPLATE>    Open a new paper document (e.g. \"A4 Landscape\")\n\
         \x20 --fullscreen        Start in presentation mode\n\
         \x20 --print             Open the print dialog after launch\n\
         \x20 -h, --help          Print help and exit\n\
         \x20 -V, --version       Print version and exit",
        version_text()
    )
}

/// Streams the sidecar marker instead of loading a 70 MB PDF into memory.
fn contains_marker<R: Read>(mut reader: R, chunk_size: usize) -> std::io::Result<bool> {
    let max_len = SIDECAR_MARKER.len().max(LEGACY_SIDECAR_MARKER.len());
    let mut buffer = vec![0u8; chunk_size.max(max_len)];
    let mut carry: Vec<u8> = Vec::new();
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            return Ok(false);
        }
        let mut window = Vec::with_capacity(carry.len() + read);
        window.extend_from_slice(&carry);
        window.extend_from_slice(&buffer[..read]);
        if has_sidecar_marker(&window) {
            return Ok(true);
        }
        let keep = (max_len - 1).min(window.len());
        carry = window[window.len() - keep..].to_vec();
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|window| window == needle)
}

fn has_sidecar_marker(bytes: &[u8]) -> bool {
    contains(bytes, SIDECAR_MARKER) || contains(bytes, LEGACY_SIDECAR_MARKER)
}

fn read_at(file: &mut std::fs::File, start: u64, len: usize) -> std::io::Result<Vec<u8>> {
    let size = file.metadata()?.len();
    if start >= size {
        return Ok(Vec::new());
    }
    let len = (size - start).min(len as u64) as usize;
    let mut buffer = vec![0u8; len];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut buffer)?;
    Ok(buffer)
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

/// Offset written after the last `startxref`.
fn startxref_offset(tail: &[u8]) -> Option<u64> {
    let at = tail.windows(9).rposition(|window| window == b"startxref")?;
    let digits = skip_space(tail, at + 9);
    read_number(tail, digits).map(|(offset, _)| offset)
}

/// Object number of `/Root` in the last trailer dictionary.
fn root_object(tail: &[u8]) -> Option<u64> {
    let startxref = tail.windows(9).rposition(|window| window == b"startxref")?;
    let trailer = tail[..startxref].windows(7).rposition(|window| window == b"trailer")?;
    let dict = &tail[trailer..startxref];
    let root = dict.windows(5).rposition(|window| window == b"/Root")?;
    let digits = skip_space(dict, root + 5);
    read_number(dict, digits).map(|(object, _)| object)
}

/// Classic xref entry offset for `object`; compressed xrefs return None.
/// Subsection headers are read in small windows and the matching entry is
/// read at its absolute offset, so xref tables of any size work (the old
/// fixed 64 KB window silently missed catalogs past ~3,276 objects).
fn xref_object_offset(file: &mut std::fs::File, xref_at: u64, object: u64) -> Option<u64> {
    let head = read_at(file, xref_at, 8192).ok()?;
    let start = skip_space(&head, 0);
    if !head[start..].starts_with(b"xref") {
        return None;
    }
    let mut pos = xref_at + (start + 4) as u64;
    loop {
        let window = read_at(file, pos, 128).ok()?;
        let at = skip_space(&window, 0);
        if at >= window.len() {
            return None;
        }
        if window[at..].starts_with(b"trailer") {
            return None;
        }
        let (first, next) = read_number(&window, at)?;
        let (count, count_end) = read_number(&window, skip_space(&window, next))?;
        let entries_abs = pos + skip_space(&window, count_end) as u64;
        if object >= first && object < first + count {
            let entry_at = entries_abs + (object - first) * 20;
            let entry = read_at(file, entry_at, 10).ok()?;
            return std::str::from_utf8(&entry).ok()?.trim().parse().ok();
        }
        pos = entries_abs.checked_add(count * 20)?;
    }
}

fn scan_sidecar(path: &Path) -> bool {
    if is_markdown(path) {
        return false;
    }
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    let size = metadata.len();
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    if size < SIDECAR_SMALL_FILE {
        return contains_marker(std::io::BufReader::new(file), 1024 * 1024).unwrap_or(false);
    }

    // A Dipion Reader file keeps the marker in its catalog. Check the ends first:
    // the catalog is usually written first, and the trailer last.
    let overlap = SIDECAR_MARKER.len().max(LEGACY_SIDECAR_MARKER.len()) - 1;
    let head = read_at(&mut file, 0, SIDECAR_HEAD_BYTES as usize + overlap).unwrap_or_default();
    let tail_start = size.saturating_sub(SIDECAR_TAIL_BYTES + overlap as u64);
    let tail = read_at(&mut file, tail_start, (size - tail_start) as usize).unwrap_or_default();
    if has_sidecar_marker(&head) || has_sidecar_marker(&tail) {
        return true;
    }

    // The catalog can sit past both ends; the classic xref points right at it.
    if let (Some(xref_at), Some(root)) = (startxref_offset(&tail), root_object(&tail)) {
        if let Some(offset) = xref_object_offset(&mut file, xref_at, root) {
            let catalog = read_at(&mut file, offset, SIDECAR_CATALOG_BYTES as usize).unwrap_or_default();
            if has_sidecar_marker(&catalog) {
                return true;
            }
        }
    }

    // A foreign re-save may move the catalog; only then pay for the full scan.
    // Full exports carry /Creator (DipionReader or legacy PDFMaster) and
    // /Producer (Dipion Reader or legacy PDF Master) in the tail Info dictionary,
    // so any of these strings earns the scan.
    if contains(&head, SIDECAR_HINT)
        || contains(&tail, SIDECAR_HINT)
        || contains(&head, b"DipionReader")
        || contains(&tail, b"DipionReader")
        || contains(&head, b"Dipion Reader")
        || contains(&tail, b"Dipion Reader")
        || contains(&head, b"PDFMaster")
        || contains(&tail, b"PDFMaster")
        || contains(&head, b"PDF Master")
        || contains(&tail, b"PDF Master")
        || contains(&tail, b"PDFMasterBase")
    {
        let _ = file.seek(SeekFrom::Start(0));
        return contains_marker(std::io::BufReader::new(file), 1024 * 1024).unwrap_or(false);
    }
    // A compressed /Type /XRef stream hides the catalog offset from the classic
    // xref lookup above, so a large file can carry the marker past both windows
    // with no hint. Stream it once rather than locking ink into the page.
    if contains(&tail, b"/XRef") || contains(&head, b"/XRef") {
        let _ = file.seek(SeekFrom::Start(0));
        return contains_marker(std::io::BufReader::new(file), 1024 * 1024).unwrap_or(false);
    }
    false
}

fn native_meta(path: &Path) -> Result<NativeFileMeta, String> {
    let metadata =
        std::fs::metadata(path).map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .ok_or_else(|| format!("{} has no file name", path.display()))?;
    // An incremental file knows its clean base length from the final trailer;
    // the sidecar in the tail then needs no 70 MB read in the webview.
    let tail = if is_markdown(path) { None } else { pdf_incremental::read_tail(path) };
    let has_sidecar = tail.is_some() || scan_sidecar(path);
    let inline_sidecar = tail.as_ref().map(|tail| tail.sidecar.clone());
    let size = tail.as_ref().map(|tail| tail.base_len).unwrap_or(metadata.len());
    let byte_limit = tail.as_ref().map(|tail| tail.base_len);
    let key = path_key(path);
    let id = {
        let mut registry = registry()
            .lock()
            .map_err(|_| "File registry is unavailable".to_string())?;
        registry.next_id += 1;
        let id = format!("file-{}", registry.next_id);
        registry.entries.insert(
            id.clone(),
            FileEntry {
                path: path.to_path_buf(),
                path_key: key.clone(),
                backing: path.to_path_buf(),
                backing_key: key,
                byte_limit,
            },
        );
        id
    };
    Ok(NativeFileMeta {
        id,
        path: path.to_string_lossy().to_string(),
        name,
        size,
        has_sidecar,
        inline_sidecar,
    })
}

fn registered_entry(id: &str) -> Option<(PathBuf, Option<u64>)> {
    registry()
        .lock()
        .ok()?
        .entries
        .get(id)
        .map(|entry| (entry.backing.clone(), entry.byte_limit))
}

fn read_registered(id: &str) -> Result<Vec<u8>, String> {
    let (path, limit) = registered_entry(id).ok_or_else(|| "Unknown file id".to_string())?;
    let file = std::fs::File::open(&path)
        .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(limit.unwrap_or(u64::MAX))
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    Ok(bytes)
}

/// The first positional argument that names an existing PDF or Markdown file.
/// Relative arguments from a second launch resolve against that launch's cwd.
fn find_startup_pdf_in(args: &[String], cwd: Option<&Path>) -> Option<PathBuf> {
    let path = args.iter().find_map(|arg| {
        let lower = arg.to_lowercase();
        if !(lower.ends_with(".pdf") || lower.ends_with(".md") || lower.ends_with(".markdown")) {
            return None;
        }
        let candidate = Path::new(arg);
        let resolved = match cwd {
            Some(base) if candidate.is_relative() => base.join(candidate),
            _ => candidate.to_path_buf(),
        };
        resolved.is_file().then_some(resolved)
    })?;
    allow_path(&path);
    Some(path)
}

/// Hands the file to the first window that asks; later calls see nothing.
#[tauri::command]
async fn get_startup_pdf() -> Option<NativeFileMeta> {
    let path = STARTUP_PDF.lock().ok().and_then(|mut slot| slot.take())?;
    tauri::async_runtime::spawn_blocking(move || native_meta(&path).ok())
        .await
        .ok()
        .flatten()
}

/// The boot query is read by the frontend once it mounts. Navigating the window
/// from `setup` instead would race the first load and can leave it blank.
#[tauri::command]
fn get_boot_query() -> String {
    FRONTEND_READY.store(true, Ordering::SeqCst);
    boot_query(&std::env::args().skip(1).collect::<Vec<_>>())
}

/// The frontend already asked the user about unsaved edits; destroy the window.
#[tauri::command]
fn force_close_window(window: tauri::WebviewWindow) -> Result<(), String> {
    FORCE_CLOSE.store(true, Ordering::SeqCst);
    window.destroy().map_err(|error| error.to_string())
}

/// Only plain https URLs may be handed to the OS opener (About tab and Markdown links).
fn valid_external_url(url: &str) -> bool {
    if !url.starts_with("https://") || url.len() <= 8 {
        return false;
    }
    !url.chars()
        .any(|c| c <= ' ' || matches!(c, '"' | '<' | '>' | '`' | '\\'))
}

#[cfg(windows)]
fn open_url_windows(url: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut std::ffi::c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show_cmd: i32,
        ) -> isize;
    }
    let to_wide = |text: &str| -> Vec<u16> {
        OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect()
    };
    let op = to_wide("open");
    let target = to_wide(url);
    // Calls ShellExecuteW directly with no cmd.exe, so &, |, ^, % cannot run commands.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if result <= 32 {
        return Err(format!("Could not open link (ShellExecuteW returned {result})"));
    }
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !valid_external_url(&url) {
        return Err("Only https:// URLs can be opened".into());
    }
    #[cfg(windows)]
    {
        open_url_windows(&url)?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn pick_open_files(window: tauri::WebviewWindow) -> Vec<NativeFileMeta> {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .add_filter("PDF and Markdown", &["pdf", "md", "markdown"])
            .pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|path| {
                allow_path(&path);
                native_meta(&path).ok()
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
async fn pick_save_file(
    window: tauri::WebviewWindow,
    default_name: String,
    kind: String,
) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (label, extension) = if kind == "markdown" {
            ("Markdown document", "md")
        } else {
            ("PDF document", "pdf")
        };
        let mut path = rfd::FileDialog::new()
            .set_parent(&window)
            .add_filter(label, &[extension])
            .set_file_name(default_name)
            .save_file()?;
        if path.extension().is_none() {
            path.set_extension(extension);
        }
        allow_path(&path);
        Some(path.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn read_file_raw(id: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || read_registered(&id).map(tauri::ipc::Response::new))
        .await
        .map_err(|error| format!("File read task failed: {error}"))?
}

fn sibling_path(target: &Path, suffix: &str) -> PathBuf {
    let sequence = FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let mut name = target.as_os_str().to_owned();
    name.push(format!(
        ".dipionreader.{}.{}.{suffix}",
        std::process::id(),
        sequence
    ));
    PathBuf::from(name)
}

fn snapshot_open_files(target: &Path) -> Result<(), String> {
    if !target.is_file() {
        return Ok(());
    }
    let target_key = path_key(target);
    // Only ids still reading the live file need a snapshot; one already backed
    // by an earlier save keeps those bytes for the life of its document.
    let referenced = registry()
        .lock()
        .map(|registry| {
            registry
                .entries
                .values()
                .any(|entry| entry.path_key == target_key && entry.backing_key == target_key)
        })
        .unwrap_or(false);
    if !referenced {
        return Ok(());
    }
    let snapshot = sibling_path(target, "snap");
    if std::fs::hard_link(target, &snapshot).is_err() {
        std::fs::copy(target, &snapshot).map_err(|error| {
            format!(
                "Could not preserve the open document while saving {}: {error}",
                target.display()
            )
        })?;
    }
    let snapshot_key = path_key(&snapshot);
    let mut registry = registry()
        .lock()
        .map_err(|_| "File registry is unavailable".to_string())?;
    let mut used = false;
    for entry in registry.entries.values_mut() {
        if entry.path_key == target_key && entry.backing_key == target_key {
            entry.backing = snapshot.clone();
            entry.backing_key = snapshot_key.clone();
            used = true;
        }
    }
    if used {
        registry.snapshots.insert(snapshot);
    } else {
        drop(registry);
        let _ = std::fs::remove_file(&snapshot);
    }
    Ok(())
}

/// Replaces `path` through a flushed temp sibling, so a crash never leaves a
/// half-written PDF at the real path and a full disk never truncates it.
fn write_atomic(target: &Path, bytes: &[u8]) -> Result<u64, String> {
    let is_pdf = target
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if is_pdf {
        if bytes.is_empty() {
            return Err("Refusing to write an empty PDF".into());
        }
        if !bytes.starts_with(b"%PDF-") {
            return Err("Refusing to write a file that is not a PDF".into());
        }
    }
    let temp = sibling_path(target, "tmp");
    {
        let mut file = std::fs::File::create(&temp)
            .map_err(|error| format!("Could not create {}: {error}", temp.display()))?;
        file.write_all(bytes)
            .map_err(|error| format!("Could not write {}: {error}", temp.display()))?;
        file.flush()
            .map_err(|error| format!("Could not flush {}: {error}", temp.display()))?;
        file.sync_all()
            .map_err(|error| format!("Could not sync {}: {error}", temp.display()))?;
    }
    let written = std::fs::metadata(&temp).map(|meta| meta.len()).unwrap_or(0);
    if written != bytes.len() as u64 {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("Could not write {} completely", temp.display()));
    }
    commit_temp(&temp, target, written)
}

/// Atomically moves a fully written temp file over its target after moving open
/// ids to an untouched snapshot.
fn commit_temp(temp: &Path, target: &Path, expected: u64) -> Result<u64, String> {
    let written = std::fs::metadata(temp).map(|meta| meta.len()).unwrap_or(0);
    if written != expected {
        let _ = std::fs::remove_file(temp);
        return Err(format!("Could not write {} completely", temp.display()));
    }
    // Before a save replaces the target, open ids move to an untouched snapshot
    // so their xref tables and annotation-free bytes stay valid.
    if let Err(error) = snapshot_open_files(target) {
        let _ = std::fs::remove_file(temp);
        return Err(error);
    }
    // Windows refuses to rename over a target a viewer or antivirus holds open
    // for a moment. Retry, then fail: truncating the original is never allowed.
    let mut last_error = None;
    for _ in 0..6 {
        match std::fs::rename(temp, target) {
            Ok(()) => return Ok(expected),
            Err(error) => last_error = Some(error),
        }
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
    let _ = std::fs::remove_file(temp);
    Err(format!(
        "Could not replace {}: {}",
        target.display(),
        last_error.map(|error| error.to_string()).unwrap_or_default()
    ))
}

#[tauri::command]
async fn write_file_atomic(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    let encoded = request
        .headers()
        .get("x-file-path")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "Missing x-file-path header".to_string())?
        .to_string();
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => return Err("Expected a raw byte payload".into()),
    };
    let path = decode_component(&encoded)?;
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(&path);
        if !is_path_allowed(&target) {
            return Err("Access denied: file was not selected by the user".into());
        }
        write_atomic(&target, &bytes)
    })
    .await
    .map_err(|error| format!("File write task failed: {error}"))?
}

/// Appends an incremental update to a native PDF. The body is
/// `[u32 LE manifest length][manifest JSON][overlay PDF]`; the base bytes never
/// cross IPC. Any failure leaves the original file untouched so JS can fall
/// back to the full export.
#[tauri::command]
async fn save_pdf_incremental(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    let id = request
        .headers()
        .get("x-file-id")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "Missing x-file-id header".to_string())?
        .to_string();
    let body = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => return Err("Expected a raw byte payload".into()),
    };
    if body.len() < 4 {
        return Err("The incremental save payload is incomplete".into());
    }
    let manifest_len = u32::from_le_bytes([body[0], body[1], body[2], body[3]]) as usize;
    if manifest_len > body.len() - 4 {
        return Err("The incremental manifest is incomplete".into());
    }
    let manifest: pdf_incremental::Manifest = serde_json::from_slice(&body[4..4 + manifest_len])
        .map_err(|error| format!("Could not read the incremental manifest: {error}"))?;
    let overlay = body[4 + manifest_len..].to_vec();
    tauri::async_runtime::spawn_blocking(move || {
        let (target, base_path, byte_limit) = {
            let registry = registry()
                .lock()
                .map_err(|_| "File registry is unavailable".to_string())?;
            let entry = registry.entries.get(&id).ok_or_else(|| "Unknown file id".to_string())?;
            (entry.path.clone(), entry.backing.clone(), entry.byte_limit)
        };
        let base_len = manifest.base_byte_length;
        if base_len < 100 {
            return Err("The incremental base is too small".into());
        }
        if let Some(limit) = byte_limit {
            if limit != base_len {
                return Err("The incremental base changed while the document was open".into());
            }
        }
        let backing_len = std::fs::metadata(&base_path)
            .map_err(|error| format!("Could not read {}: {error}", base_path.display()))?
            .len();
        if base_len > backing_len || (byte_limit.is_none() && base_len != backing_len) {
            return Err("The PDF changed on disk since it was opened".into());
        }
        let temp = sibling_path(&target, "tmp");
        let saved = match pdf_incremental::save_to_temp(&base_path, base_len, &manifest, &overlay, &temp) {
            Ok(saved) => saved,
            Err(error) => {
                let _ = std::fs::remove_file(&temp);
                return Err(error);
            }
        };
        if let Err(error) = commit_temp(&temp, &target, saved) {
            let _ = std::fs::remove_file(&temp);
            return Err(error);
        }
        // The tab keeps this id for its next Ctrl+S; serving only the clean base
        // is still correct after the file on disk gained a tail.
        if let Ok(mut registry) = registry().lock() {
            if let Some(entry) = registry.entries.get_mut(&id) {
                entry.byte_limit = Some(base_len);
            }
        }
        Ok(saved)
    })
    .await
    .map_err(|error| format!("Incremental save task failed: {error}"))?
}

/// The frontend no longer needs the file (all tabs sharing the id are gone).
#[tauri::command]
fn release_native_file(id: String) {
    let Ok(mut registry) = registry().lock() else {
        return;
    };
    let Some(entry) = registry.entries.remove(&id) else {
        return;
    };
    if entry.backing != entry.path
        && !registry
            .entries
            .values()
            .any(|other| other.backing == entry.backing)
    {
        registry.snapshots.remove(&entry.backing);
        let _ = std::fs::remove_file(&entry.backing);
    }
}

fn cleanup_snapshots() {
    let Ok(mut registry) = registry().lock() else {
        return;
    };
    for entry in registry.entries.values() {
        if entry.backing != entry.path {
            let _ = std::fs::remove_file(&entry.backing);
        }
    }
    registry.entries.clear();
    registry.snapshots.clear();
}

fn read_known_file(file: &Path) -> Vec<PathBuf> {
    std::fs::read_to_string(file)
        .map(|text| {
            text.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .filter_map(|line| decode_component(line).ok())
                .map(PathBuf::from)
                .collect()
        })
        .unwrap_or_default()
}

fn write_known_file(file: &Path, paths: &[PathBuf]) -> std::io::Result<()> {
    let text = paths
        .iter()
        .map(|path| encode_uri(&path.to_string_lossy(), false))
        .collect::<Vec<_>>()
        .join("\n");
    // Atomic like write_atomic: a crash mid-write must not corrupt the list
    // that restored tabs depend on to find their files again.
    let temp = sibling_path(file, "tmp");
    let write_result = (|| {
        let mut handle = std::fs::File::create(&temp)?;
        handle.write_all(text.as_bytes())?;
        handle.flush()?;
        handle.sync_all()
    })();
    if let Err(error) = write_result {
        let _ = std::fs::remove_file(&temp);
        return Err(error);
    }
    match std::fs::rename(&temp, file) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = std::fs::remove_file(&temp);
            Err(error)
        }
    }
}

fn restore_candidate(path: &Path, known_keys: &HashSet<String>) -> Option<PathBuf> {
    if !path.is_absolute() || !path.is_file() {
        return None;
    }
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())?;
    if !matches!(extension.as_str(), "pdf" | "md" | "markdown") {
        return None;
    }
    known_keys.contains(&path_key(path)).then_some(path.to_path_buf())
}

#[tauri::command]
async fn restore_native_file(path: String) -> Option<NativeFileMeta> {
    tauri::async_runtime::spawn_blocking(move || {
        let candidate = PathBuf::from(path);
        if !candidate.is_absolute() || !candidate.is_file() {
            return None;
        }
        let supported = candidate
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "pdf" | "md" | "markdown"))
            .unwrap_or(false);
        if !supported {
            return None;
        }
        let candidate_key = path_key(&candidate);
        let allowed = {
            let registry = registry().lock().ok()?;
            registry.known_keys.contains(&candidate_key).then_some(candidate)
        }?;
        allow_path(&allowed);
        native_meta(&allowed).ok()
    })
    .await
    .ok()
    .flatten()
}

/// Last-resort recovery for a stuck WebView2 profile: the boot guard calls this
/// before reloading so a stale HTTP cache or service worker cannot survive.
#[tauri::command]
fn clear_webview_cache(window: tauri::WebviewWindow) -> Result<(), String> {
    window.clear_all_browsing_data().map_err(|error| error.to_string())
}

#[derive(Debug, PartialEq)]
enum RangeRequest {
    Full,
    Partial(u64, u64),
    Unsatisfiable,
}

fn parse_range(header: &str, len: u64) -> RangeRequest {
    let Some((unit, spec)) = header.split_once('=') else {
        return RangeRequest::Full;
    };
    if !unit.trim().eq_ignore_ascii_case("bytes") {
        return RangeRequest::Full;
    }
    let spec = spec.trim();
    if spec.is_empty() || spec.contains(',') {
        return RangeRequest::Full;
    }
    if let Some(suffix) = spec.strip_prefix('-') {
        let Ok(count) = suffix.parse::<u64>() else {
            return RangeRequest::Full;
        };
        if count == 0 {
            return RangeRequest::Full;
        }
        if len == 0 {
            return RangeRequest::Unsatisfiable;
        }
        let start = len.saturating_sub(count);
        return RangeRequest::Partial(start, len - 1);
    }
    let Some((start, end)) = spec.split_once('-') else {
        return RangeRequest::Full;
    };
    let Ok(start) = start.trim().parse::<u64>() else {
        return RangeRequest::Full;
    };
    if start >= len {
        return RangeRequest::Unsatisfiable;
    }
    let end = if end.trim().is_empty() {
        len - 1
    } else {
        let Ok(end) = end.trim().parse::<u64>() else {
            return RangeRequest::Full;
        };
        if end < start {
            return RangeRequest::Full;
        }
        end.min(len - 1)
    };
    RangeRequest::Partial(start, end)
}

fn read_range(path: &Path, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let mut file = std::fs::File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = vec![0u8; (end - start + 1) as usize];
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn with_cors(builder: tauri::http::response::Builder) -> tauri::http::response::Builder {
    builder
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Length, Content-Range, Accept-Ranges",
        )
        .header(header::CACHE_CONTROL, "no-store")
}

fn empty_response(status: StatusCode, allow: Option<&str>) -> Response<Vec<u8>> {
    let mut builder = with_cors(Response::builder().status(status));
    if let Some(allow) = allow {
        builder = builder.header(header::ALLOW, allow);
    }
    builder
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn pdf_headers() -> tauri::http::response::Builder {
    with_cors(
        Response::builder()
            .header(header::CONTENT_TYPE, "application/pdf")
            .header(header::ACCEPT_RANGES, "bytes"),
    )
}

fn file_response(path: &Path, method: &Method, range: Option<&str>, limit: Option<u64>) -> Response<Vec<u8>> {
    let file_len = match std::fs::metadata(path) {
        Ok(metadata) if metadata.is_file() => metadata.len(),
        _ => return empty_response(StatusCode::NOT_FOUND, None),
    };
    // An incremental file serves its clean base only; the tail must never reach
    // PDF.js, or the baked ink would be drawn twice.
    let len = limit.unwrap_or(file_len).min(file_len);
    if method.as_str() == "OPTIONS" {
        return empty_response(StatusCode::NO_CONTENT, None);
    }
    if method.as_str() != "GET" && method.as_str() != "HEAD" {
        return empty_response(StatusCode::METHOD_NOT_ALLOWED, Some("GET, HEAD, OPTIONS"));
    }
    if method.as_str() == "HEAD" {
        return pdf_headers()
            .header(header::CONTENT_LENGTH, len.to_string())
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }
    match range.map(|value| parse_range(value, len)) {
        Some(RangeRequest::Partial(start, end)) => match read_range(path, start, end) {
            Ok(bytes) => pdf_headers()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"))
                .header(header::CONTENT_LENGTH, bytes.len().to_string())
                .body(bytes)
                .unwrap_or_else(|_| Response::new(Vec::new())),
            Err(_) => empty_response(StatusCode::INTERNAL_SERVER_ERROR, None),
        },
        Some(RangeRequest::Unsatisfiable) => with_cors(
            Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{len}")),
        )
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new())),
        _ => {
            // shortcut: Tauri v2's responder takes Response<Vec<u8>> (no streaming
            // body), so a non-Range request reads the whole file into RAM. The
            // pdf.js Range path above reads only the asked bytes.
            let bytes = std::fs::File::open(path)
                .and_then(|file| {
                    let mut bytes = Vec::with_capacity(len as usize);
                    file.take(len).read_to_end(&mut bytes)?;
                    Ok(bytes)
                });
            match bytes {
                Ok(bytes) => pdf_headers()
                    .header(header::CONTENT_LENGTH, bytes.len().to_string())
                    .body(bytes)
                    .unwrap_or_else(|_| Response::new(Vec::new())),
                Err(_) => empty_response(StatusCode::INTERNAL_SERVER_ERROR, None),
            }
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(action) = cli_action(&args) {
        match action {
            CliAction::Version => println!("{}", version_text()),
            CliAction::Help => println!("{}", help_text()),
        }
        std::process::exit(0);
    }
    if let Ok(mut slot) = STARTUP_PDF.lock() {
        *slot = find_startup_pdf_in(&args, None);
    }

    let app = tauri::Builder::default()
        // Must be the first plugin: a second launch focuses the running window
        // and hands it the file instead of starting another copy.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            // `argv` starts with the executable; relative files come from the
            // second launch's working directory, not this process's.
            if let Some(path) = find_startup_pdf_in(argv.get(1..).unwrap_or(&[]), Some(Path::new(&cwd))) {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let meta = tauri::async_runtime::spawn_blocking(move || native_meta(&path).ok())
                        .await
                        .ok()
                        .flatten();
                    if let Some(meta) = meta {
                        match handle.get_webview_window("main") {
                            Some(window) => {
                                let _ = window.emit("pm:open-native-file", meta);
                            }
                            None => {
                                let _ = handle.emit("pm:open-native-file", meta);
                            }
                        }
                    }
                });
            }
        }))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("pmpdf", |_app, request, responder| {
            let method = request.method().clone();
            let range = request
                .headers()
                .get(header::RANGE)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);
            let id = request.uri().path().trim_start_matches('/').to_string();
            tauri::async_runtime::spawn_blocking(move || {
                let response = match registered_entry(&id) {
                    Some((path, limit)) => file_response(&path, &method, range.as_deref(), limit),
                    None => empty_response(StatusCode::NOT_FOUND, None),
                };
                responder.respond(response);
            });
        })
        .setup(|app| {
            if let Ok(directory) = app.path().app_data_dir() {
                let _ = std::fs::create_dir_all(&directory);
                let file = directory.join("known-files.txt");
                let known = read_known_file(&file);
                let pending_startup = STARTUP_PDF
                    .lock()
                    .ok()
                    .and_then(|slot| slot.clone())
                    .map(|path| {
                        let normalized = normalize_path(&path);
                        let key = path_key_nofs(&normalized);
                        (normalized, key)
                    });
                if let Ok(mut registry) = registry().lock() {
                    registry.known_file = Some(file);
                    for path in known {
                        let key = path_key_nofs(&path);
                        if registry.known_keys.insert(key) {
                            registry.known.push(path);
                        }
                    }
                    // The startup file was allowed before this directory existed.
                    if let Some((normalized, key)) = pending_startup {
                        remember_known(&mut registry, normalized, key);
                    }
                    while registry.known.len() > KNOWN_LIMIT {
                        let removed = registry.known.remove(0);
                        registry.known_keys.remove(&path_key_nofs(&removed));
                    }
                }
            }
            // zoomHotkeysEnabled:false also disables pinch zoom in wry, which
            // suppresses Precision Touchpad pinch wheel events entirely.
            // Re-enable pinch only; Ctrl +/- scaling stays off.
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.with_webview(|webview| {
                    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings5;
                    use windows_core::Interface;
                    unsafe {
                        if let Ok(settings) = webview
                            .controller()
                            .CoreWebView2()
                            .and_then(|core| core.Settings())
                        {
                            if let Ok(settings5) = settings.cast::<ICoreWebView2Settings5>() {
                                let _ = settings5.SetIsPinchZoomEnabled(true);
                            }
                        }
                    }
                });
            }
            // Start maximised like a desktop document window; this is not
            // Presentation Mode (that stays mobile `--fullscreen`/`?fullscreen=1`).
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.maximize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_startup_pdf,
            get_boot_query,
            pick_open_files,
            pick_save_file,
            read_file_raw,
            write_file_atomic,
            save_pdf_incremental,
            release_native_file,
            restore_native_file,
            clear_webview_cache,
            force_close_window,
            open_external_url
        ])
        // Let the frontend decide whether closing would lose edits.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if FRONTEND_READY.load(Ordering::SeqCst) && !FORCE_CLOSE.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.emit("pm:close-requested", ());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Dipion Reader");
    app.run(|_app, event| {
        if let tauri::RunEvent::Exit = event {
            cleanup_snapshots();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{
        allow_path, contains_marker, decode_component, file_response, find_startup_pdf_in,
        native_meta, parse_range, read_known_file, read_registered, release_native_file,
        restore_candidate, scan_sidecar, valid_external_url, write_atomic, write_known_file,
        RangeRequest, FILE_SEQ,
    };
    use std::path::{Path, PathBuf};
    use std::sync::atomic::Ordering;
    use tauri::http::{header, Method, StatusCode};

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn validates_https_only_external_urls() {
        assert!(valid_external_url("https://github.com/alrzfrscn/Dipion-Reader"));
        assert!(!valid_external_url("http://example.com"));
        assert!(!valid_external_url("javascript:alert(1)"));
        assert!(!valid_external_url("data:text/plain,hi"));
        assert!(!valid_external_url(""));
        assert!(!valid_external_url("https://"));
        assert!(!valid_external_url("https://example.com/\"x"));
        assert!(!valid_external_url("https://example.com/a b"));
        assert!(!valid_external_url("https://example.com/`x`"));
        assert!(!valid_external_url("https://example.com/\\evil"));
        assert!(valid_external_url("https://example.com/?a=1&b=2"));
    }

    fn temp_dir(name: &str) -> PathBuf {
        let sequence = FILE_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "dipion-reader-{name}-{}-{sequence}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn builds_the_frontend_query() {
        assert_eq!(
            super::boot_query(&args(&["--new", "A4 Landscape", "--fullscreen", "--print"])),
            "new=A4+Landscape&fullscreen=1&print=1"
        );
    }

    #[test]
    fn accepts_slash_flags_and_off_values() {
        assert_eq!(
            super::boot_query(&args(&["/new:A4", "/fullscreen=false", "/print=0"])),
            "new=A4"
        );
        assert_eq!(
            super::boot_query(&args(&["--FULLSCREEN", "--no-print"])),
            "fullscreen=1"
        );
        assert_eq!(super::boot_query(&args(&["--fullscreen=off", "--print=NO"])), "");
    }

    #[test]
    fn ignores_an_empty_new_value() {
        assert_eq!(super::boot_query(&args(&["--new=", "--print"])), "print=1");
        assert_eq!(super::boot_query(&args(&["--new", "", "--print"])), "print=1");
    }

    #[test]
    fn resolves_a_relative_startup_file_against_the_launch_cwd() {
        let dir = temp_dir("startup");
        std::fs::write(dir.join("notes.pdf"), b"%PDF-1.4\n").unwrap();

        let found = find_startup_pdf_in(&args(&["notes.pdf"]), Some(&dir)).expect("resolved relative path");
        assert_eq!(found.file_name().unwrap(), "notes.pdf");
        assert!(found.is_file());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_a_marker_split_across_chunks() {
        let data = b"xxxxxxxxDipionAnnotationsyyyy".to_vec();
        assert!(contains_marker(std::io::Cursor::new(data), 7).unwrap());
        let legacy = b"xxxxxxxxPDFMasterAnnotationsyyyy".to_vec();
        assert!(contains_marker(std::io::Cursor::new(legacy), 7).unwrap());
        assert!(!contains_marker(std::io::Cursor::new(b"PDFMaster".to_vec()), 3).unwrap());
    }

    #[test]
    fn parses_cli_help_and_version_before_gui_init() {
        assert_eq!(super::cli_action(&args(&["--version"])), Some(super::CliAction::Version));
        assert_eq!(super::cli_action(&args(&["-V"])), Some(super::CliAction::Version));
        assert_eq!(super::cli_action(&args(&["--help"])), Some(super::CliAction::Help));
        assert_eq!(super::cli_action(&args(&["-h"])), Some(super::CliAction::Help));
        assert_eq!(super::cli_action(&args(&["--", "--version"])), None);
        assert_eq!(super::cli_action(&args(&["notes.pdf"])), None);
        assert_eq!(super::version_text(), format!("Dipion Reader {}", env!("CARGO_PKG_VERSION")));
        let help = super::help_text();
        assert!(help.contains("--new"));
        assert!(help.contains("--fullscreen"));
        assert!(help.contains("--print"));
        assert!(help.contains("--version"));
        assert!(help.contains("--help"));
    }

    #[test]
    fn metadata_and_raw_reads_use_the_registry() {
        let dir = temp_dir("meta");
        let path = dir.join("sample.pdf");
        let bytes = b"%PDF-1.4\nPDFMasterAnnotations\n";
        std::fs::write(&path, bytes).unwrap();
        allow_path(&path);

        let meta = native_meta(&path).unwrap();
        assert_eq!(meta.name, "sample.pdf");
        assert_eq!(meta.size, bytes.len() as u64);
        assert!(meta.has_sidecar);
        assert_eq!(read_registered(&meta.id).unwrap(), bytes);
        assert!(read_registered("unknown-id").is_err());

        release_native_file(meta.id);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_sidecar_scan_skips_markdown() {
        let dir = temp_dir("markdown");
        let path = dir.join("notes.md");
        std::fs::write(&path, b"PDFMasterAnnotations but not a PDF").unwrap();
        allow_path(&path);
        let meta = native_meta(&path).unwrap();
        assert!(!meta.has_sidecar);
        release_native_file(meta.id);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn write_large(name: &str, size: usize, at: usize, bytes: &[u8]) -> (PathBuf, PathBuf) {
        let dir = temp_dir(name);
        let path = dir.join("large.pdf");
        let mut data = vec![b' '; size];
        data[at..at + bytes.len()].copy_from_slice(bytes);
        std::fs::write(&path, &data).unwrap();
        (dir, path)
    }

    #[test]
    fn finds_a_sidecar_marker_in_a_large_file_tail() {
        let marker = b"PDFMasterAnnotations";
        let size = 5 * 1024 * 1024;
        let (dir, path) = write_large("sidecar-tail", size, size - marker.len(), marker);
        assert!(scan_sidecar(&path));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_a_sidecar_marker_in_a_large_file_head() {
        let (dir, path) = write_large("sidecar-head", 5 * 1024 * 1024, 16, b"PDFMasterAnnotations");
        assert!(scan_sidecar(&path));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn skips_a_middle_marker_without_a_hint() {
        let marker = b"PDFMasterAnnotations";
        // 512 KB is past the 256 KB head and before the 4 MB tail window.
        let (dir, path) = write_large("sidecar-middle", 5 * 1024 * 1024, 512 * 1024, marker);
        assert!(!scan_sidecar(&path));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn scans_fully_when_the_header_hints_at_pdf_master() {
        let marker = b"PDFMasterAnnotations";
        let size = 5 * 1024 * 1024;
        let (dir, path) = write_large("sidecar-hint", size, 1024 * 1024, marker);
        let mut data = std::fs::read(&path).unwrap();
        data[..10].copy_from_slice(b"%PDFMaster");
        std::fs::write(&path, data).unwrap();
        assert!(scan_sidecar(&path));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_a_catalog_past_both_scanned_ends() {
        let dir = temp_dir("sidecar-catalog");
        let path = dir.join("large.pdf");
        let size = 5 * 1024 * 1024;
        let mut data = vec![b' '; size];
        let catalog_at = 1024 * 1024;
        let catalog = b"1 0 obj\n<< /Type /Catalog /PDFMasterAnnotations (pm1:x) >>\nendobj\n";
        data[catalog_at..catalog_at + catalog.len()].copy_from_slice(catalog);
        let xref_at = 4 * 1024 * 1024;
        let xref = format!(
            "xref\n0 2\n0000000000 65535 f \n{catalog_at:010} 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n"
        );
        data[xref_at..xref_at + xref.len()].copy_from_slice(xref.as_bytes());
        std::fs::write(&path, &data).unwrap();

        assert!(scan_sidecar(&path));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_a_sidecar_in_a_large_compressed_xref_stream() {
        let dir = temp_dir("sidecar-xref-stream");
        let path = dir.join("large.pdf");
        let size = 5 * 1024 * 1024;
        let mut data = vec![b' '; size];
        // Catalog in the dead zone: past the 256 KB head and before the 4 MB
        // tail window. The compressed xref stream near the tail must trigger a
        // full-file scan even without a PDFMaster hint.
        let catalog_at = 512 * 1024usize;
        let catalog = b"6000 0 obj\n<< /Type /Catalog /PDFMasterAnnotations (pm1:x) >>\nendobj\n";
        data[catalog_at..catalog_at + catalog.len()].copy_from_slice(catalog);
        let xref_at = size - 4096;
        let mut xref = b"7000 0 obj\n<< /Type /XRef /Filter /FlateDecode /Length 4 /W [1 2 1] /Root 6000 0 R /Size 7001 >>\nstream\n".to_vec();
        xref.extend_from_slice(&[0x78, 0x9c, 0x03, 0x00]);
        xref.extend_from_slice(format!("\nendstream\nendobj\nstartxref\n{xref_at}\n%%EOF\n").as_bytes());
        data[xref_at..xref_at + xref.len()].copy_from_slice(&xref);
        std::fs::write(&path, &data).unwrap();

        assert!(scan_sidecar(&path));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_a_catalog_past_object_5000_in_a_large_classic_xref() {
        let dir = temp_dir("sidecar-big-xref");
        let path = dir.join("large.pdf");
        let size = 5 * 1024 * 1024;
        let mut data = vec![b' '; size];
        // Catalog object 6000 in the dead zone: past the head window and
        // before the tail window, so only the xref lookup can find it.
        let catalog_at = 512 * 1024u64;
        let catalog = b"6000 0 obj\n<< /Type /Catalog /PDFMasterAnnotations (pm1:x) >>\nendobj\n";
        data[catalog_at as usize..catalog_at as usize + catalog.len()].copy_from_slice(catalog);
        let xref_at = 2 * 1024 * 1024u64;
        let mut xref = format!("xref\n0 6001\n0000000000 65535 f \n");
        for _ in 1..6000 {
            xref.push_str("0000000000 65535 f \n");
        }
        xref.push_str(&format!("{catalog_at:010} 00000 n \n"));
        xref.push_str(&format!(
            "trailer\n<< /Size 6001 /Root 6000 0 R >>\nstartxref\n{xref_at}\n%%EOF\n"
        ));
        assert!(xref.len() > 64 * 1024, "fixture must exceed the old 64 KB window");
        data[xref_at as usize..xref_at as usize + xref.len()].copy_from_slice(xref.as_bytes());
        std::fs::write(&path, &data).unwrap();

        assert!(scan_sidecar(&path));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn decodes_strict_percent_escapes() {
        assert_eq!(
            decode_component("C%3A%5CUsers%5CA%20B%5C100%25%20%E2%9C%93.pdf").unwrap(),
            "C:\\Users\\A B\\100% \u{2713}.pdf"
        );
        assert_eq!(decode_component("a+b").unwrap(), "a+b");
        assert!(decode_component("%ZZ").is_err());
        assert!(decode_component("%2").is_err());
    }

    #[test]
    fn parses_single_byte_ranges() {
        let cases = [
            ("bytes=0-9", 100, RangeRequest::Partial(0, 9)),
            ("bytes=90-", 100, RangeRequest::Partial(90, 99)),
            ("bytes=-10", 100, RangeRequest::Partial(90, 99)),
            ("bytes=95-200", 100, RangeRequest::Partial(95, 99)),
            ("bytes=100-", 100, RangeRequest::Unsatisfiable),
            ("bytes=5-2", 100, RangeRequest::Full),
            ("bytes=-0", 100, RangeRequest::Full),
            ("bytes=0-", 0, RangeRequest::Unsatisfiable),
            ("junk", 100, RangeRequest::Full),
            ("bytes=0-1,4-5", 100, RangeRequest::Full),
            ("Bytes = 3 - 4", 100, RangeRequest::Partial(3, 4)),
        ];
        for (value, len, expected) in cases {
            assert_eq!(parse_range(value, len), expected, "{value} with len {len}");
        }
    }

    #[test]
    fn serves_full_partial_head_and_416_responses() {
        let dir = temp_dir("range");
        let path = dir.join("data.pdf");
        let data: Vec<u8> = (0..100).collect();
        std::fs::write(&path, &data).unwrap();

        let partial = file_response(&path, &Method::GET, Some("bytes=10-19"), None);
        assert_eq!(partial.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(partial.body(), &data[10..20]);
        assert_eq!(
            partial.headers().get(header::CONTENT_RANGE).unwrap().to_str().unwrap(),
            "bytes 10-19/100"
        );
        assert_eq!(
            partial.headers().get(header::CONTENT_LENGTH).unwrap().to_str().unwrap(),
            "10"
        );
        assert_eq!(
            partial.headers().get(header::ACCESS_CONTROL_ALLOW_HEADERS).unwrap().to_str().unwrap(),
            "Range"
        );

        let full = file_response(&path, &Method::GET, None, None);
        assert_eq!(full.status(), StatusCode::OK);
        assert_eq!(full.body(), &data);

        let head = file_response(&path, &Method::HEAD, None, None);
        assert_eq!(head.status(), StatusCode::OK);
        assert!(head.body().is_empty());
        assert_eq!(
            head.headers().get(header::CONTENT_LENGTH).unwrap().to_str().unwrap(),
            "100"
        );

        let unsatisfiable = file_response(&path, &Method::GET, Some("bytes=100-"), None);
        assert_eq!(unsatisfiable.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(
            unsatisfiable.headers().get(header::CONTENT_RANGE).unwrap().to_str().unwrap(),
            "bytes */100"
        );

        let missing = file_response(&dir.join("missing.pdf"), &Method::GET, None, None);
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn byte_limited_ids_serve_only_the_clean_base() {
        let dir = temp_dir("byte-limit");
        let path = dir.join("incremental.pdf");
        let base = b"%PDF-1.4 clean base";
        let mut data = base.to_vec();
        data.extend_from_slice(b"TAIL WITH BAKED INK");
        std::fs::write(&path, &data).unwrap();
        let id = "test-byte-limit".to_string();
        let key = super::path_key(&path);
        super::registry().lock().unwrap().entries.insert(
            id.clone(),
            super::FileEntry {
                path: path.clone(),
                path_key: key.clone(),
                backing: path.clone(),
                backing_key: key,
                byte_limit: Some(base.len() as u64),
            },
        );

        assert_eq!(read_registered(&id).unwrap(), base);
        let full = file_response(&path, &Method::GET, None, Some(base.len() as u64));
        assert_eq!(full.body(), base);
        let head = file_response(&path, &Method::HEAD, None, Some(base.len() as u64));
        assert_eq!(
            head.headers().get(header::CONTENT_LENGTH).unwrap().to_str().unwrap(),
            base.len().to_string()
        );
        let partial = file_response(
            &path,
            &Method::GET,
            Some(&format!("bytes={}-", base.len() - 4)),
            Some(base.len() as u64),
        );
        assert_eq!(partial.body(), &base[base.len() - 4..]);
        let beyond = file_response(&path, &Method::GET, Some("bytes=14-"), Some(14));
        assert_eq!(beyond.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(
            beyond.headers().get(header::CONTENT_RANGE).unwrap().to_str().unwrap(),
            "bytes */14"
        );

        super::registry().lock().unwrap().entries.remove(&id);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn write_atomic_rejects_bad_pdfs_and_markdown_writes_freely() {
        let dir = temp_dir("write-checks");
        let path = dir.join("doc.pdf");
        assert!(write_atomic(&path, b"not a pdf").is_err());
        assert!(write_atomic(&path, b"").is_err());

        let markdown = dir.join("notes.md");
        assert_eq!(write_atomic(&markdown, b"# Notes").unwrap(), 7);
        assert_eq!(std::fs::read(&markdown).unwrap(), b"# Notes");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn failed_rename_keeps_the_target_and_removes_the_temp() {
        let dir = temp_dir("atomic-fail");
        let target = dir.join("doc.pdf");
        // A non-empty directory at the target makes the final rename fail on
        // every platform, standing in for a file another process holds open.
        std::fs::create_dir(&target).unwrap();
        std::fs::write(target.join("keep.txt"), b"keep").unwrap();

        assert!(write_atomic(&target, b"%PDF-1.7 new bytes").is_err());
        assert!(target.is_dir());
        assert_eq!(std::fs::read(target.join("keep.txt")).unwrap(), b"keep");

        let leftovers: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "temp files left behind: {leftovers:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn overwriting_keeps_open_ids_on_the_untouched_bytes() {
        let dir = temp_dir("snapshot");
        let path = dir.join("doc.pdf");
        let old = b"%PDF-1.7 old bytes";
        let new = b"%PDF-1.7 new bytes";
        std::fs::write(&path, old).unwrap();
        allow_path(&path);
        let meta = native_meta(&path).unwrap();

        assert_eq!(write_atomic(&path, new).unwrap(), new.len() as u64);
        assert_eq!(std::fs::read(&path).unwrap(), new);
        assert_eq!(read_registered(&meta.id).unwrap(), old);

        release_native_file(meta.id);
        assert_eq!(std::fs::read(&path).unwrap(), new);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn known_files_round_trip_unicode_paths() {
        let dir = temp_dir("known");
        let file = dir.join("known-files.txt");
        let path = dir.join("\u{dc}n\u{ef}code + name.pdf");
        write_known_file(&file, &[path.clone()]).unwrap();
        assert_eq!(read_known_file(&file), vec![path]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn known_files_write_is_atomic_and_leaves_no_temp() {
        let dir = temp_dir("known-atomic");
        let file = dir.join("known-files.txt");
        let first = dir.join("first.pdf");
        let second = dir.join("second.pdf");
        write_known_file(&file, &[first.clone()]).unwrap();
        write_known_file(&file, &[first.clone(), second.clone()]).unwrap();
        assert_eq!(read_known_file(&file), vec![first, second]);
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "temp files left behind: {leftovers:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restores_only_known_files_with_supported_extensions() {
        let dir = temp_dir("restore");
        let pdf = dir.join("known.pdf");
        let exe = dir.join("known.exe");
        std::fs::write(&pdf, b"%PDF-1.4\n").unwrap();
        std::fs::write(&exe, b"MZ").unwrap();
        let known_keys: std::collections::HashSet<String> = [super::path_key(&pdf), super::path_key(&exe)]
            .into_iter()
            .collect();

        assert_eq!(restore_candidate(&pdf, &known_keys), Some(pdf.clone()));
        assert!(restore_candidate(&dir.join("other.pdf"), &known_keys).is_none());
        assert!(restore_candidate(&exe, &known_keys).is_none());
        assert!(restore_candidate(Path::new("relative.pdf"), &known_keys).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
