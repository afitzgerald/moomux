//! Ubuntu: files dropped on a remote session's terminal. With Tauri's drag-drop event on
//! (tauri.linux.conf.json) WebKitGTK sends the page no `drop`, only the paths, so the page reads
//! each file here and uploads it as the Mac does (ui/mac-terminal-drop.js).
const LIMIT: u64 = 32 * 1024 * 1024;

#[tauri::command]
pub async fn read_dropped_file(window: tauri::WebviewWindow, path: String) -> Result<tauri::ipc::Response, String> {
    crate::require_main_window(&window, "Only the app window can read a dropped file.")?;
    let file = std::path::Path::new(&path);
    if !file.is_absolute() {
        return Err("Expected an absolute path.".into());
    }
    if std::fs::metadata(file).map_err(|e| e.to_string())?.len() > LIMIT {
        return Err("larger than 32 MB".into());
    }
    std::fs::read(file).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}
