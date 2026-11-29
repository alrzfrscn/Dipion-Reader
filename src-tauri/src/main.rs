#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::Engine;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{Emitter, Manager};

/// One file the frontend opened or saved, with the real path so Ctrl+S can
/// overwrite that file instead of asking again.
#[derive(Clone, serde::Serialize)]
struct NativeFile {
    path: String,
    name: String,
    base64: String,
}

static STARTUP_PDF: Mutex<Option<NativeFile>> = Mutex::new(None);

/// The frontend proves it booted by asking for the boot query. Until then the
/// window closes on the first `X`, so a broken WebView2 can never trap the user.
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);
/// Set by the frontend once it has handled the close request itself.
static FORCE_CLOSE: AtomicBool = AtomicBool::new(false);

/// Files the user explicitly chose through a dialog or the command line. Every
/// other path is refused, so a compromised frontend cannot read or write disks.
static ALLOWED_PATHS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

fn allowed_paths() -> &'static Mutex<HashSet<PathBuf>> {
    ALLOWED_PATHS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn normalize_path(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn allow_path(path: &Path) {
    if let Ok(mut set) = allowed_paths().lock() {
        set.insert(normalize_path(path));
        set.insert(path.to_path_buf());
    }
}

fn is_path_allowed(path: &Path) -> bool {
    let normalized = normalize_path(path);
    allowed_paths()
        .lock()
        .map(|set| set.contains(&normalized) || set.contains(path))
        .unwrap_or(false)
}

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
                    query.push(format!("new={}", encode(value.trim())));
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
/// Relative arguments from a second launch resolve against that launch's cwd.
fn find_startup_pdf_in(args: &[String], cwd: Option<&Path>) -> Option<NativeFile> {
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
    native_file(&path).ok()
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
    FRONTEND_READY.store(true, Ordering::SeqCst);
    boot_query(&std::env::args().skip(1).collect::<Vec<_>>())
}

/// The frontend already asked the user about unsaved edits; destroy the window.
#[tauri::command]
fn force_close_window(window: tauri::WebviewWindow) -> Result<(), String> {
    FORCE_CLOSE.store(true, Ordering::SeqCst);
    window.destroy().map_err(|error| error.to_string())
}

#[tauri::command]
async fn pick_open_files(window: tauri::WebviewWindow) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .add_filter("PDF and Markdown", &["pdf", "md", "markdown"])
            .pick_files()
            .unwrap_or_default()
            .into_iter()
            .map(|path| {
                allow_path(&path);
                path.to_string_lossy().to_string()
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
async fn read_file_bytes(path: String) -> Result<NativeFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !is_path_allowed(Path::new(&path)) {
            return Err("Access denied: file was not selected by the user".into());
        }
        native_file(Path::new(&path))
    })
    .await
    .map_err(|error| format!("File read task failed: {error}"))?
}

/// Replaces `path` through a flushed temp sibling, so a crash never leaves a
/// half-written PDF at the real path and a full disk never truncates it.
#[tauri::command]
async fn write_file_atomic(path: String, base64: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !is_path_allowed(Path::new(&path)) {
            return Err("Access denied: file was not selected by the user".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(base64.as_bytes())
            .map_err(|error| format!("Invalid base64 payload: {error}"))?;
        let target = PathBuf::from(&path);
        if path.to_lowercase().ends_with(".pdf") {
            if bytes.is_empty() {
                return Err("Refusing to write an empty PDF".into());
            }
            if !bytes.starts_with(b"%PDF-") {
                return Err("Refusing to write a file that is not a PDF".into());
            }
        }
        // A stale temp from a crashed run of this PID must not be reused.
        let mut temp_name = target.as_os_str().to_owned();
        temp_name.push(format!(".pdfmaster.{}.tmp", std::process::id()));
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
        let fallback = (|| -> Result<(), String> {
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
            Ok(())
        })();
        if let Err(error) = fallback {
            let _ = std::fs::remove_file(&temp);
            return Err(error);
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
    })
    .await
    .map_err(|error| format!("File write task failed: {error}"))?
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
        *slot = find_startup_pdf_in(&args, None);
    }

    tauri::Builder::default()
        // Must be the first plugin: a second launch focuses the running window
        // and hands it the file instead of starting another copy.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            // `argv` starts with the executable; relative files come from the
            // second launch's working directory, not this process's.
            if let Some(file) = find_startup_pdf_in(argv.get(1..).unwrap_or(&[]), Some(Path::new(&cwd))) {
                match app.get_webview_window("main") {
                    Some(window) => {
                        let _ = window.emit("pm:open-native-file", file);
                    }
                    None => {
                        let _ = app.emit("pm:open-native-file", file);
                    }
                }
            }
        }))
        .invoke_handler(tauri::generate_handler![
            get_startup_pdf,
            get_boot_query,
            pick_open_files,
            pick_save_file,
            read_file_bytes,
            write_file_atomic,
            clear_webview_cache,
            force_close_window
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
        .run(tauri::generate_context!())
        .expect("error while running PDF Master");
}

#[cfg(test)]
mod tests {
    use super::{boot_query, find_startup_pdf_in};
    use std::path::Path;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn builds_the_frontend_query() {
        assert_eq!(
            boot_query(&args(&["--new", "A4 Landscape", "--fullscreen", "--print"])),
            "new=A4+Landscape&fullscreen=1&print=1"
        );
    }

    #[test]
    fn accepts_slash_flags_and_off_values() {
        assert_eq!(
            boot_query(&args(&["/new:A4", "/fullscreen=false", "/print=0"])),
            "new=A4"
        );
        assert_eq!(
            boot_query(&args(&["--FULLSCREEN", "--no-print"])),
            "fullscreen=1"
        );
        assert_eq!(boot_query(&args(&["--fullscreen=off", "--print=NO"])), "");
    }

    #[test]
    fn ignores_an_empty_new_value() {
        assert_eq!(boot_query(&args(&["--new=", "--print"])), "print=1");
        assert_eq!(boot_query(&args(&["--new", "", "--print"])), "print=1");
    }

    #[test]
    fn resolves_a_relative_startup_file_against_the_launch_cwd() {
        let dir = std::env::temp_dir().join(format!("pdf-master-startup-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("notes.pdf"), b"%PDF-1.4\n").unwrap();

        let found = find_startup_pdf_in(&args(&["notes.pdf"]), Some(&dir)).expect("resolved relative path");
        assert_eq!(found.name, "notes.pdf");
        assert_eq!(found.base64, "JVBERi0xLjQK");
        assert!(Path::new(&found.path).is_file());

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
