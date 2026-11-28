#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::Engine;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// One file the frontend opened or saved, with the real path so Ctrl+S can
/// overwrite that file instead of asking again.
#[derive(serde::Serialize)]
struct NativeFile {
    path: String,
    name: String,
    base64: String,
}

static STARTUP_PDF: Mutex<Option<NativeFile>> = Mutex::new(None);

/// Percent-encodes a value for the boot query; spaces become `+` so a paper name
/// such as `A4 Landscape` survives the trip into the webview.
fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (byte as char).to_string(),
            b' ' => "+".to_string(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

/// Maps `--new "A4 Landscape" --fullscreen --print` onto the same query contract
/// the browser build reads (`?new=A4+Landscape&fullscreen=1&print=1`).
fn boot_query(args: &[String]) -> String {
    let mut query: Vec<String> = Vec::new();
    let mut index = 0;
    while index < args.len() {
        let trimmed = args[index].trim_start_matches('-');
        let (name, inline) = match trimmed.split_once(['=', ':']) {
            Some((name, value)) => (name, Some(value.to_string())),
            None => (trimmed, None),
        };
        match name.to_lowercase().as_str() {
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
                    query.push(format!("new={}", encode(value.trim())));
                }
            }
            "fullscreen" | "print" => {
                let on = inline.map(|value| value != "0").unwrap_or(true);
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

fn native_file(path: &Path) -> Result<NativeFile, String> {
    let bytes = std::fs::read(path).map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .ok_or_else(|| format!("{} has no file name", path.display()))?;
    Ok(NativeFile {
        path: path.to_string_lossy().to_string(),
        name,
        base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
    })
}

/// The first positional argument that names an existing PDF or Markdown file.
fn find_startup_pdf(args: &[String]) -> Option<NativeFile> {
    let path = args.iter().find(|arg| {
        let lower = arg.to_lowercase();
        (lower.ends_with(".pdf") || lower.ends_with(".md") || lower.ends_with(".markdown"))
            && Path::new(arg).is_file()
    })?;
    native_file(Path::new(path)).ok()
}

/// Hands the file to the first window that asks; later calls see nothing.
#[tauri::command]
fn get_startup_pdf() -> Option<NativeFile> {
    STARTUP_PDF.lock().ok().and_then(|mut slot| slot.take())
}

/// The boot query is read by the frontend once it mounts. Navigating the window
/// from `setup` instead would race the first load and can leave it blank.
#[tauri::command]
fn get_boot_query() -> String {
    boot_query(&std::env::args().skip(1).collect::<Vec<_>>())
}

#[tauri::command]
fn pick_open_files() -> Vec<String> {
    rfd::FileDialog::new()
        .add_filter("PDF and Markdown", &["pdf", "md", "markdown"])
        .pick_files()
        .unwrap_or_default()
        .into_iter()
        .map(|path| path.to_string_lossy().to_string())
        .collect()
}

#[tauri::command]
fn pick_save_file(default_name: String, kind: String) -> Option<String> {
    let (label, extension) = if kind == "markdown" {
        ("Markdown document", "md")
    } else {
        ("PDF document", "pdf")
    };
    let mut path = rfd::FileDialog::new()
        .add_filter(label, &[extension])
        .set_file_name(default_name)
        .save_file()?;
    if path.extension().is_none() {
        path.set_extension(extension);
    }
    Some(path.to_string_lossy().to_string())
}

#[tauri::command]
fn read_file_bytes(path: String) -> Result<NativeFile, String> {
    native_file(Path::new(&path))
}

/// Replaces `path` through a flushed temp sibling, so a crash never leaves a
/// half-written PDF at the real path and a full disk never truncates it.
#[tauri::command]
fn write_file_atomic(path: String, base64: String) -> Result<u64, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64.as_bytes())
        .map_err(|error| format!("Invalid base64 payload: {error}"))?;
    if bytes.is_empty() {
        return Err("Refusing to write an empty file".into());
    }
    let target = PathBuf::from(&path);
    let mut temp_name = target.as_os_str().to_owned();
    temp_name.push(".pdfmaster.tmp");
    let temp = PathBuf::from(temp_name);
    {
        use std::io::Write;
        let mut file =
            std::fs::File::create(&temp).map_err(|error| format!("Could not create {}: {error}", temp.display()))?;
        file.write_all(&bytes)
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
    // Windows refuses to rename over a target a viewer or antivirus holds open
    // for a moment, so retry briefly before falling back to a direct overwrite.
    let mut last_error = None;
    for _ in 0..6 {
        match std::fs::rename(&temp, &target) {
            Ok(()) => return Ok(bytes.len() as u64),
            Err(error) => last_error = Some(error),
        }
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
    {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&target)
            .map_err(|error| format!("Could not open {}: {error}", target.display()))?;
        file.write_all(&bytes)
            .map_err(|error| format!("Could not write {}: {error}", target.display()))?;
        file.flush()
            .map_err(|error| format!("Could not flush {}: {error}", target.display()))?;
        file.sync_all()
            .map_err(|error| format!("Could not sync {}: {error}", target.display()))?;
    }
    let _ = std::fs::remove_file(&temp);
    let replaced = std::fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
    if replaced != bytes.len() as u64 {
        return Err(format!(
            "Could not replace {}: {}",
            target.display(),
            last_error.map(|error| error.to_string()).unwrap_or_default()
        ));
    }
    Ok(bytes.len() as u64)
}

/// Last-resort recovery for a stuck WebView2 profile: the boot guard calls this
/// before reloading so a stale HTTP cache or service worker cannot survive.
#[tauri::command]
fn clear_webview_cache(window: tauri::WebviewWindow) -> Result<(), String> {
    window.clear_all_browsing_data().map_err(|error| error.to_string())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Ok(mut slot) = STARTUP_PDF.lock() {
        *slot = find_startup_pdf(&args);
    }

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_startup_pdf,
            get_boot_query,
            pick_open_files,
            pick_save_file,
            read_file_bytes,
            write_file_atomic,
            clear_webview_cache
        ])
        .run(tauri::generate_context!())
        .expect("error while running PDF Master");
}
