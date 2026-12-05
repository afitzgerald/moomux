use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

// Ubuntu's twin of mac_project_folder.rs: the dialog plugin's folder picker, local core only.
#[tauri::command]
pub async fn choose_project_folder(
    app: AppHandle,
    window: WebviewWindow,
    active: State<'_, super::ActiveComputer>,
) -> Result<Option<String>, String> {
    let refusal = "Choose is available only for projects on this computer.";
    crate::require_main_window(&window, refusal)?;
    if active.connections.lock().unwrap().host.as_deref() != Some("") {
        return Err(refusal.into());
    }
    let (sender, receiver) = oneshot::channel();
    app.dialog().file().pick_folder(move |path| {
        let _ = sender.send(path);
    });
    let path = receiver.await.map_err(|_| "The folder picker closed unexpectedly.".to_string())?;
    path.map(|path| {
        path.into_path().map(|path| path.to_string_lossy().into_owned()).map_err(|error| error.to_string())
    })
    .transpose()
}
