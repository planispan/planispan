use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogButtons};

/// Match projectFile.ts: PDF, session JSON and the 16-byte project header.
const MAX_FILE_BYTES: usize = (256 + 100) * 1024 * 1024 + 16;

/// The frontend matches this text to unlink a project file whose folder is gone.
const MISSING_FOLDER_ERROR: &str = "The folder of this file no longer exists.";

static TEMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Longer than the frontend's own wait for pending saves, so this only fires for a hung page.
const CLOSE_ANSWER_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum ClosePhase {
    #[default]
    Idle,
    /// Waiting for the frontend to answer the close request with this number.
    Waiting(u64),
    Confirming,
}

#[derive(Debug, PartialEq, Eq)]
enum CloseAction {
    /// No guard is registered, so nothing can answer: close as usual.
    Close,
    Ask(u64),
    /// A request is already in progress.
    Ignore,
}

#[derive(Debug, Default)]
struct CloseState {
    armed: bool,
    phase: ClosePhase,
    requests: u64,
    /// macOS waits for an answer to end the app (Quit from the Dock, logout or shutdown).
    terminating: bool,
}

impl CloseState {
    fn request(&mut self) -> CloseAction {
        if !self.armed {
            return CloseAction::Close;
        }
        if self.phase != ClosePhase::Idle {
            return CloseAction::Ignore;
        }
        self.requests += 1;
        self.phase = ClosePhase::Waiting(self.requests);
        CloseAction::Ask(self.requests)
    }

    /// Returns what to do with the frontend's answer: `None` when it is stale.
    fn answer(&mut self, needs_confirmation: bool) -> Option<bool> {
        if !matches!(self.phase, ClosePhase::Waiting(_)) {
            return None;
        }
        self.phase = if needs_confirmation {
            ClosePhase::Confirming
        } else {
            ClosePhase::Idle
        };
        Some(needs_confirmation)
    }

    /// True when this request is still unanswered and must be confirmed natively.
    fn expire(&mut self, request: u64) -> bool {
        if self.phase != ClosePhase::Waiting(request) {
            return false;
        }
        self.phase = ClosePhase::Confirming;
        true
    }

    fn keep_open(&mut self) {
        self.phase = ClosePhase::Idle;
    }

    /// A new page has to register its guard again. An open dialog stays in charge.
    fn page_reloaded(&mut self) {
        self.armed = false;
        if matches!(self.phase, ClosePhase::Waiting(_)) {
            self.phase = ClosePhase::Idle;
        }
    }
}

#[derive(Default)]
struct CloseGuard(Mutex<CloseState>);

impl CloseGuard {
    fn lock(&self) -> MutexGuard<'_, CloseState> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

struct PendingWrite {
    temp_path: PathBuf,
    bytes_written: usize,
}

#[derive(Default)]
struct DesktopFileState {
    allowed_paths: Mutex<HashSet<PathBuf>>,
    pending_launch: Mutex<Option<PathBuf>>,
    pending_writes: Mutex<HashMap<PathBuf, PendingWrite>>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
struct PickedFile {
    path: String,
    name: String,
    mtime: Option<u64>,
}

fn is_supported_launch_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            ext.eq_ignore_ascii_case("planispan")
                || ext.eq_ignore_ascii_case("planmeasure")
                || ext.eq_ignore_ascii_case("pdf")
        })
        .unwrap_or(false)
}

fn file_name_for_path(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("project.planispan")
        .to_string()
}

fn normalize_path(path: &Path) -> Result<PathBuf, String> {
    if path.exists() {
        return fs::canonicalize(path).map_err(|err| format!("Invalid file path: {err}"));
    }
    let parent = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or_else(|| "File path has no parent directory.".to_string())?;
    let file_name = path
        .file_name()
        .ok_or_else(|| "File path has no file name.".to_string())?;
    let canonical_parent = fs::canonicalize(parent).map_err(|err| match err.kind() {
        ErrorKind::NotFound => MISSING_FOLDER_ERROR.to_string(),
        _ => format!("Invalid directory path: {err}"),
    })?;
    Ok(canonical_parent.join(file_name))
}

fn allow_path(state: &DesktopFileState, path: &Path) -> Result<PathBuf, String> {
    let normalized = normalize_path(path)?;
    let mut allowed = state
        .allowed_paths
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    allowed.insert(normalized.clone());
    Ok(normalized)
}

fn ensure_allowed(state: &DesktopFileState, raw_path: &str) -> Result<PathBuf, String> {
    let normalized = normalize_path(Path::new(raw_path))?;
    let allowed = state
        .allowed_paths
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    if !allowed.contains(&normalized) {
        return Err("Access to this path was not granted.".to_string());
    }
    Ok(normalized)
}

fn decode_percent_header(encoded: &str) -> Result<String, String> {
    let bytes = encoded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("Malformed file path header.".to_string());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3])
                .map_err(|_| "Malformed file path header.".to_string())?;
            let value = u8::from_str_radix(hex, 16)
                .map_err(|_| "Malformed file path header.".to_string())?;
            out.push(value);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "File path header is not valid UTF-8.".to_string())
}

fn file_mtime_ms(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_millis() as u64)
}

fn picked_file(path: &Path) -> PickedFile {
    PickedFile {
        path: path.to_string_lossy().into_owned(),
        name: file_name_for_path(path),
        mtime: file_mtime_ms(path),
    }
}

fn request_path(request: &Request<'_>) -> Result<String, String> {
    let raw_header = request
        .headers()
        .get("x-file-path")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "Missing destination file path.".to_string())?;
    decode_percent_header(raw_header)
}

fn request_bytes<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("Expected raw binary payload.".to_string()),
    }
}

fn temp_path_for(path: &Path) -> PathBuf {
    let counter = TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    // Without the destination name: a long one would push this past the 255-byte limit.
    path.with_file_name(format!(".planispan-{}-{counter}.tmp", std::process::id()))
}

fn write_file_atomically(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let temp_path = temp_path_for(path);
    let result = (|| {
        let mut file =
            File::create(&temp_path).map_err(|err| format!("Could not save file: {err}"))?;
        file.write_all(bytes)
            .map_err(|err| format!("Could not save file: {err}"))?;
        file.sync_all()
            .map_err(|err| format!("Could not save file: {err}"))?;
        drop(file);
        fs::rename(&temp_path, path).map_err(|err| format!("Could not save file: {err}"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

fn begin_chunked_write(state: &DesktopFileState, path: &Path) -> Result<(), String> {
    let temp_path = temp_path_for(path);
    File::create(&temp_path).map_err(|err| format!("Could not save file: {err}"))?;
    let mut pending = state
        .pending_writes
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    if let Some(previous) = pending.insert(
        path.to_path_buf(),
        PendingWrite {
            temp_path: temp_path.clone(),
            bytes_written: 0,
        },
    ) {
        let _ = fs::remove_file(previous.temp_path);
    }
    Ok(())
}

fn append_chunk(state: &DesktopFileState, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut pending = state
        .pending_writes
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    let entry = pending
        .get_mut(path)
        .ok_or_else(|| "No active file write for this destination.".to_string())?;
    if entry.bytes_written.saturating_add(bytes.len()) > MAX_FILE_BYTES {
        return Err("The project file exceeds the maximum supported size.".to_string());
    }
    let mut file = OpenOptions::new()
        .append(true)
        .open(&entry.temp_path)
        .map_err(|err| format!("Could not save file: {err}"))?;
    file.write_all(bytes)
        .map_err(|err| format!("Could not save file: {err}"))?;
    entry.bytes_written += bytes.len();
    Ok(())
}

fn finish_chunked_write(state: &DesktopFileState, path: &Path) -> Result<(), String> {
    let pending = {
        let mut writes = state
            .pending_writes
            .lock()
            .map_err(|_| "Desktop file state is unavailable.".to_string())?;
        writes
            .remove(path)
            .ok_or_else(|| "No active file write for this destination.".to_string())?
    };
    // Windows only syncs handles opened for writing.
    let result = OpenOptions::new()
        .write(true)
        .open(&pending.temp_path)
        .and_then(|file| file.sync_all())
        .and_then(|()| fs::rename(&pending.temp_path, path))
        .map_err(|err| format!("Could not save file: {err}"));
    if result.is_err() {
        let _ = fs::remove_file(&pending.temp_path);
    }
    result
}

fn abort_chunked_write(state: &DesktopFileState, path: &Path) {
    let pending = state
        .pending_writes
        .lock()
        .ok()
        .and_then(|mut writes| writes.remove(path));
    if let Some(pending) = pending {
        let _ = fs::remove_file(&pending.temp_path);
    }
}

fn register_launch_path(state: &DesktopFileState, candidate: &Path) -> bool {
    if !candidate.is_file() || !is_supported_launch_path(candidate) {
        return false;
    }
    let Ok(normalized) = allow_path(state, candidate) else {
        return false;
    };
    if let Ok(mut pending) = state.pending_launch.lock() {
        *pending = Some(normalized);
        return true;
    }
    false
}

#[tauri::command]
async fn open_project_file(
    app: AppHandle,
    state: State<'_, DesktopFileState>,
) -> Result<Option<PickedFile>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Planispan project", &["planispan", "planmeasure"])
            .blocking_pick_file()
    })
    .await
    .map_err(|err| format!("Could not open file picker: {err}"))?;

    let Some(FilePath::Path(path)) = picked else {
        return Ok(None);
    };
    let normalized = allow_path(&state, &path)?;
    Ok(Some(picked_file(&normalized)))
}

#[tauri::command]
async fn pick_save_project_path(
    app: AppHandle,
    state: State<'_, DesktopFileState>,
    suggested_name: String,
) -> Result<Option<PickedFile>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Planispan project", &["planispan"])
            .set_file_name(suggested_name)
            .blocking_save_file()
    })
    .await
    .map_err(|err| format!("Could not open save dialog: {err}"))?;

    let Some(FilePath::Path(path)) = picked else {
        return Ok(None);
    };
    let normalized = allow_path(&state, &path)?;
    Ok(Some(picked_file(&normalized)))
}

fn export_filter(file_name: &str) -> Result<(&'static str, &'static str), String> {
    let extension = Path::new(file_name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase);
    match extension.as_deref() {
        Some("csv") => Ok(("CSV", "csv")),
        Some("xlsx") => Ok(("Excel workbook", "xlsx")),
        Some("ods") => Ok(("OpenDocument spreadsheet", "ods")),
        Some("json") => Ok(("JSON", "json")),
        Some("zip") => Ok(("ZIP archive", "zip")),
        Some("pdf") => Ok(("PDF document", "pdf")),
        Some("planispan") => Ok(("Planispan project", "planispan")),
        _ => Err("Unsupported export file type.".to_string()),
    }
}

#[tauri::command]
async fn pick_export_path(
    app: AppHandle,
    state: State<'_, DesktopFileState>,
    suggested_name: String,
) -> Result<Option<PickedFile>, String> {
    let (description, extension) = export_filter(&suggested_name)?;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter(description, &[extension])
            .set_file_name(suggested_name)
            .blocking_save_file()
    })
    .await
    .map_err(|err| format!("Could not open save dialog: {err}"))?;

    let Some(FilePath::Path(path)) = picked else {
        return Ok(None);
    };
    let normalized = allow_path(&state, &path)?;
    Ok(Some(picked_file(&normalized)))
}

#[tauri::command]
fn read_allowed_file(state: State<'_, DesktopFileState>, path: String) -> Result<Response, String> {
    let allowed_path = ensure_allowed(&state, &path)?;
    let metadata =
        fs::metadata(&allowed_path).map_err(|err| format!("Could not inspect file: {err}"))?;
    if metadata.len() as usize > MAX_FILE_BYTES {
        return Err("The selected file exceeds the maximum supported size.".to_string());
    }
    let bytes = fs::read(&allowed_path).map_err(|err| format!("Could not read file: {err}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    let bytes = request_bytes(&request)?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err("The project file exceeds the maximum supported size.".to_string());
    }
    write_file_atomically(&allowed_path, bytes)
}

#[tauri::command]
fn begin_write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    begin_chunked_write(&state, &allowed_path)
}

#[tauri::command]
fn write_allowed_file_chunk(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    let bytes = request_bytes(&request)?;
    append_chunk(&state, &allowed_path, bytes)
}

#[tauri::command]
fn finish_write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    finish_chunked_write(&state, &allowed_path)
}

#[tauri::command]
fn abort_write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    abort_chunked_write(&state, &allowed_path);
    Ok(())
}

#[tauri::command]
fn take_launched_file(state: State<'_, DesktopFileState>) -> Result<Option<PickedFile>, String> {
    let path = {
        let mut pending = state
            .pending_launch
            .lock()
            .map_err(|_| "Desktop file state is unavailable.".to_string())?;
        pending.take()
    };
    Ok(path.as_deref().map(picked_file))
}

/// Ends the close request: closes the app or leaves it open.
fn resolve_close(app: &AppHandle, close: bool) {
    let terminating = {
        let guard = app.state::<CloseGuard>();
        let mut state = guard.lock();
        state.keep_open();
        std::mem::take(&mut state.terminating)
    };
    #[cfg(target_os = "macos")]
    if terminating {
        // AppKit ends the process itself, so a logout or shutdown can go on.
        macos_quit::answer(app, close);
        return;
    }
    let _ = terminating;
    if close {
        destroy_main_window(app);
    }
}

fn destroy_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.destroy();
    }
}

fn confirm_close(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    // The dialog is a sheet of this window, which may be minimized or behind others.
    let _ = window.unminimize();
    let _ = window.set_focus();
    let handle = app.clone();
    app.dialog()
        .message("Some changes are not saved. Close anyway?")
        .title("Planispan")
        .parent(&window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Close".to_string(),
            "Cancel".to_string(),
        ))
        .show(move |close| resolve_close(&handle, close));
}

fn ask_frontend_to_close(app: &AppHandle, request: u64) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.dispatchEvent(new Event('planispan:close-request'))");
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(CLOSE_ANSWER_TIMEOUT);
        if app.state::<CloseGuard>().lock().expire(request) {
            confirm_close(&app);
        }
    });
}

#[cfg(target_os = "macos")]
const QUIT_MENU_ID: &str = "planispan-quit";

/// The default menu, except that Quit goes through the close guard: the predefined item sends
/// `terminate:`, which ends the process without a close request.
#[cfg(target_os = "macos")]
fn app_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};

    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_submenu)) = menu.items()?.into_iter().next() {
        for item in app_submenu.items()? {
            if let MenuItemKind::Predefined(predefined) = &item {
                if predefined.text()?.starts_with("Quit") {
                    app_submenu.remove(predefined)?;
                }
            }
        }
        app_submenu.append(&MenuItem::with_id(
            app,
            QUIT_MENU_ID,
            "Quit Planispan",
            true,
            Some("CmdOrCtrl+Q"),
        )?)?;
    }
    Ok(menu)
}

#[cfg(target_os = "macos")]
fn quit_from_menu(app: &AppHandle) {
    if app.get_webview_window("main").is_none() {
        app.exit(0);
        return;
    }
    let action = app.state::<CloseGuard>().lock().request();
    match action {
        CloseAction::Close => destroy_main_window(app),
        CloseAction::Ask(request) => ask_frontend_to_close(app, request),
        CloseAction::Ignore => {}
    }
}

#[tauri::command]
fn set_close_guard(guard: State<'_, CloseGuard>) {
    guard.lock().armed = true;
}

#[tauri::command]
fn finish_close(app: AppHandle, guard: State<'_, CloseGuard>, needs_confirmation: bool) {
    let answer = guard.lock().answer(needs_confirmation);
    match answer {
        Some(true) => confirm_close(&app),
        Some(false) => resolve_close(&app, true),
        None => {}
    }
}

/// Quit from the Dock, logout and shutdown send `terminate:`, which ends the process without a
/// close request. The event loop's delegate has no `applicationShouldTerminate:`, so add one that
/// goes through the close guard.
#[cfg(target_os = "macos")]
mod macos_quit {
    use super::{ask_frontend_to_close, CloseAction, CloseGuard};
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{ffi, msg_send, sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
    use std::sync::OnceLock;
    use tauri::{AppHandle, Manager};

    static APP: OnceLock<AppHandle> = OnceLock::new();

    extern "C-unwind" fn should_terminate(
        _delegate: &AnyObject,
        _selector: Sel,
        _sender: *mut AnyObject,
    ) -> NSApplicationTerminateReply {
        let Some(app) = APP.get() else {
            return NSApplicationTerminateReply::TerminateNow;
        };
        if app.get_webview_window("main").is_none() {
            return NSApplicationTerminateReply::TerminateNow;
        }
        let action = {
            let guard = app.state::<CloseGuard>();
            let mut state = guard.lock();
            let action = state.request();
            state.terminating = action != CloseAction::Close;
            action
        };
        match action {
            CloseAction::Close => return NSApplicationTerminateReply::TerminateNow,
            CloseAction::Ask(request) => ask_frontend_to_close(app, request),
            // The request in progress also answers this one.
            CloseAction::Ignore => {}
        }
        NSApplicationTerminateReply::TerminateLater
    }

    pub fn install(app: &AppHandle) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let Some(delegate) = NSApplication::sharedApplication(mtm).delegate() else {
            return;
        };
        if APP.set(app.clone()).is_err() {
            return;
        }
        // SAFETY: the signature matches `applicationShouldTerminate:` (NSUInteger, self, _cmd,
        // id), and `class_addMethod` leaves the class alone if it already has the method.
        unsafe {
            let class: *const AnyClass = msg_send![&*delegate, class];
            let method: extern "C-unwind" fn(
                &AnyObject,
                Sel,
                *mut AnyObject,
            ) -> NSApplicationTerminateReply = should_terminate;
            let added = ffi::class_addMethod(
                class.cast_mut(),
                sel!(applicationShouldTerminate:),
                std::mem::transmute::<
                    extern "C-unwind" fn(
                        &AnyObject,
                        Sel,
                        *mut AnyObject,
                    ) -> NSApplicationTerminateReply,
                    Imp,
                >(method),
                c"Q@:@".as_ptr(),
            );
            if !added.as_bool() {
                eprintln!("Could not guard Quit from the Dock, logout and shutdown.");
            }
        }
    }

    pub fn answer(app: &AppHandle, close: bool) {
        let _ = app.run_on_main_thread(move || {
            if let Some(mtm) = MainThreadMarker::new() {
                NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(close);
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let file_state = DesktopFileState::default();
    for arg in std::env::args_os().skip(1) {
        if register_launch_path(&file_state, Path::new(&arg)) {
            break;
        }
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Opens target="_blank" links in the browser; the capability allows only this repository.
        .plugin(tauri_plugin_opener::init())
        .manage(file_state)
        .manage(CloseGuard::default())
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == PageLoadEvent::Started {
                webview.state::<CloseGuard>().lock().page_reloaded();
            }
        })
        .on_window_event(|window, event| {
            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            if window.label() != "main" {
                return;
            }
            let action = window.state::<CloseGuard>().lock().request();
            if action != CloseAction::Close {
                api.prevent_close();
            }
            if let CloseAction::Ask(request) = action {
                ask_frontend_to_close(window.app_handle(), request);
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_project_file,
            pick_save_project_path,
            pick_export_path,
            read_allowed_file,
            write_allowed_file,
            begin_write_allowed_file,
            write_allowed_file_chunk,
            finish_write_allowed_file,
            abort_write_allowed_file,
            take_launched_file,
            set_close_guard,
            finish_close,
        ]);

    #[cfg(target_os = "macos")]
    let builder = builder.menu(app_menu).on_menu_event(|app, event| {
        if event.id() == QUIT_MENU_ID {
            quit_from_menu(app);
        }
    });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building Planispan desktop shell");

    app.run(|_app_handle, _event| {
        #[cfg(target_os = "macos")]
        if matches!(_event, tauri::RunEvent::Ready) {
            macos_quit::install(_app_handle);
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let state = _app_handle.state::<DesktopFileState>();
            let mut opened = false;
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if register_launch_path(&state, &path) {
                        opened = true;
                        break;
                    }
                }
            }
            if opened {
                if let Some(window) = _app_handle.get_webview_window("main") {
                    let _ = window.eval("window.dispatchEvent(new Event('planispan:open-file'))");
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn armed_close_state() -> CloseState {
        CloseState {
            armed: true,
            ..CloseState::default()
        }
    }

    #[test]
    fn closes_normally_until_the_frontend_registers_its_guard() {
        let mut state = CloseState::default();
        assert_eq!(state.request(), CloseAction::Close);
        state.armed = true;
        assert_eq!(state.request(), CloseAction::Ask(1));
    }

    #[test]
    fn keeps_a_single_close_request_in_progress() {
        let mut state = armed_close_state();
        assert_eq!(state.request(), CloseAction::Ask(1));
        assert_eq!(state.request(), CloseAction::Ignore);
        assert_eq!(state.answer(true), Some(true));
        assert_eq!(state.request(), CloseAction::Ignore);
        assert_eq!(state.answer(false), None);
        assert!(!state.expire(1));
        state.keep_open();
        assert_eq!(state.request(), CloseAction::Ask(2));
        assert_eq!(state.answer(false), Some(false));
    }

    #[test]
    fn confirms_natively_only_for_the_unanswered_request() {
        let mut state = armed_close_state();
        assert_eq!(state.request(), CloseAction::Ask(1));
        assert_eq!(state.answer(true), Some(true));
        state.keep_open();
        assert_eq!(state.request(), CloseAction::Ask(2));
        assert!(!state.expire(1));
        assert!(state.expire(2));
        assert_eq!(state.answer(false), None);
    }

    #[test]
    fn requires_a_new_registration_after_a_page_reload() {
        let mut state = armed_close_state();
        state.request();
        state.page_reloaded();
        assert!(!state.expire(1));
        assert_eq!(state.request(), CloseAction::Close);
    }

    #[test]
    fn accepts_only_project_and_pdf_extensions() {
        assert!(is_supported_launch_path(Path::new("site.planmeasure")));
        assert!(is_supported_launch_path(Path::new("site.PLANISPAN")));
        assert!(is_supported_launch_path(Path::new("FLOOR.PDF")));
        assert!(!is_supported_launch_path(Path::new("notes.txt")));
        assert!(!is_supported_launch_path(Path::new("README")));
    }

    #[test]
    fn filters_export_dialogs_by_supported_extension() {
        for extension in ["csv", "xlsx", "ods", "json", "zip", "pdf", "planispan"] {
            let name = format!("plan-data.{extension}");
            assert_eq!(export_filter(&name).unwrap().1, extension);
        }
        assert_eq!(export_filter("PLAN.CSV").unwrap().1, "csv");
        assert!(export_filter("plan.exe").is_err());
        assert!(export_filter("plan").is_err());
    }

    #[test]
    fn keeps_the_destination_when_a_chunked_write_cannot_finish() {
        let dir = test_dir("unsynced");
        let target = dir.join("plan.csv");
        fs::write(&target, b"old").unwrap();
        let state = DesktopFileState::default();
        let allowed = allow_path(&state, &target).unwrap();

        begin_chunked_write(&state, &allowed).unwrap();
        let temp_path = state.pending_writes.lock().unwrap()[&allowed]
            .temp_path
            .clone();
        fs::remove_file(temp_path).unwrap();

        assert!(finish_chunked_write(&state, &allowed).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"old");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn decodes_percent_encoded_utf8_paths() {
        let encoded = "%2FUsers%2Fdemo%2FPlanta%20baja%20%C3%B1.planmeasure";
        assert_eq!(
            decode_percent_header(encoded).unwrap(),
            "/Users/demo/Planta baja ñ.planmeasure"
        );
        assert!(decode_percent_header("%ZZ").is_err());
    }

    #[test]
    fn reports_file_identity_with_mtime() {
        let dir = test_dir("mtime");
        let file = dir.join("house.planmeasure");
        fs::write(&file, b"ok").unwrap();
        let picked = picked_file(&file);
        assert_eq!(picked.name, "house.planmeasure");
        assert!(picked.mtime.is_some());
        assert!(picked_file(&dir.join("missing.planispan")).mtime.is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_files_atomically_and_cleans_up_temp() {
        let dir = test_dir("atomic");
        let target = dir.join("house.planispan");
        write_file_atomically(&target, b"first").unwrap();
        write_file_atomically(&target, b"second").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"second");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn streams_chunked_writes_and_renames_on_finish() {
        let dir = test_dir("chunked");
        let target = dir.join("house.planispan");
        fs::write(&target, b"old").unwrap();
        let state = DesktopFileState::default();
        let allowed = allow_path(&state, &target).unwrap();

        begin_chunked_write(&state, &allowed).unwrap();
        append_chunk(&state, &allowed, b"hello ").unwrap();
        append_chunk(&state, &allowed, b"world").unwrap();
        finish_chunked_write(&state, &allowed).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"hello world");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);

        begin_chunked_write(&state, &allowed).unwrap();
        append_chunk(&state, &allowed, b"partial").unwrap();
        abort_chunked_write(&state, &allowed);
        assert_eq!(fs::read(&target).unwrap(), b"hello world");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    fn test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "planispan-test-{label}-{}-{}",
            std::process::id(),
            TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn saves_files_whose_name_is_at_the_length_limit() {
        let dir = test_dir("long-name");
        // Mostly single-byte: APFS counts characters rather than bytes.
        let name = format!("\u{e9}{}.planispan", "a".repeat(243));
        assert_eq!(name.len(), 255);
        let target = dir.join(name);

        write_file_atomically(&target, b"small").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"small");

        let state = DesktopFileState::default();
        begin_chunked_write(&state, &target).unwrap();
        append_chunk(&state, &target, b"chunked").unwrap();
        finish_chunked_write(&state, &target).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"chunked");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reports_a_missing_folder_with_the_text_the_frontend_matches() {
        let dir = test_dir("missing-folder");
        let target = dir.join("gone").join("house.planispan");
        let state = DesktopFileState::default();
        assert_eq!(
            ensure_allowed(&state, target.to_str().unwrap()),
            Err(MISSING_FOLDER_ERROR.to_string())
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_explicit_path_allowlist() {
        let dir = std::env::temp_dir().join(format!("planispan-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let allowed_file = dir.join("house.planmeasure");
        let blocked_file = dir.join("secret.planmeasure");
        fs::write(&allowed_file, b"ok").unwrap();
        fs::write(&blocked_file, b"no").unwrap();

        let state = DesktopFileState::default();
        let normalized = allow_path(&state, &allowed_file).unwrap();
        assert_eq!(
            ensure_allowed(&state, normalized.to_str().unwrap()).unwrap(),
            normalized
        );
        assert!(ensure_allowed(&state, blocked_file.to_str().unwrap()).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
