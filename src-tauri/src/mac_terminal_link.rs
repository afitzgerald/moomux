// The Mac's terminal links. Ubuntu shares `reveal_mac_terminal_file`: its local core resolves
// the path, and the system opener shows the containing folder. Windows and Ubuntu share
// `open_mac_terminal_binary` too: they save a copy and open it with the default app (desktop_copy.rs).
use crate::ActiveComputer;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use crate::endpoint;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use moomux_client::Action;
#[cfg(target_os = "macos")]
use crate::web_url::web_url;
#[cfg(target_os = "macos")]
use std::ffi::{c_char, CString};
use tauri::{State, WebviewWindow};

#[cfg(target_os = "macos")]
extern "C" {
    fn moomux_mac_terminal_binary(name: *const c_char, data: *const c_char, text: bool) -> bool;
    fn moomux_reveal_terminal_file(path: *const c_char) -> bool;
    fn moomux_open_terminal_url(url: *const c_char, merge_right: bool) -> bool;
}

const REFUSAL: &str = "Only the local terminal pane can open files.";

#[cfg(any(target_os = "macos", target_os = "linux", windows))]
#[tauri::command]
pub async fn open_mac_terminal_binary(
    window: WebviewWindow,
    active: State<'_, ActiveComputer>,
    host: String,
    instance: String,
    name: String,
    data: String,
    text: Option<bool>,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let text = text.unwrap_or(false);
    if crate::terminal_file_too_large(&name, &data) {
        return Err("Terminal file is too large.".into());
    }
    #[cfg(target_os = "macos")]
    let (name, data) = (
        CString::new(name).map_err(|_| "Invalid file name.")?,
        CString::new(data).map_err(|_| "Invalid file data.")?,
    );
    let _operation = active.operations.read().await;
    let connections = active.connections.lock().unwrap();
    if connections.host.as_deref() != Some(&host) || !connections.panes.contains_key(&instance) {
        return Err("The terminal connection changed.".into());
    }
    #[cfg(target_os = "macos")]
    if unsafe { moomux_mac_terminal_binary(name.as_ptr(), data.as_ptr(), text) } {
        Ok(())
    } else {
        Err("Could not open this file type.".into())
    }
    #[cfg(not(target_os = "macos"))]
    crate::desktop_copy::open_copy(&name, &data, text)
}

/// Command-click on a terminal URL. Opens through the system, via MergeRight
/// when preferred; the same http(s) validation as inspector tags applies.
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn open_mac_terminal_url(
    window: WebviewWindow,
    url: String,
    merge_right: Option<bool>,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let url = web_url(&url).ok_or("Expected an absolute HTTP or HTTPS URL.")?;
    open_url(url.as_str(), merge_right.unwrap_or(false))
}

/// The Mac's web-link opener: MergeRight for a PR when asked and installed, else the browser.
/// Also behind `open_external_url` (open_url.rs).
#[cfg(target_os = "macos")]
pub fn open_url(url: &str, merge_right: bool) -> Result<(), String> {
    let text = CString::new(url).map_err(|e| e.to_string())?;
    if unsafe { moomux_open_terminal_url(text.as_ptr(), merge_right) } {
        Ok(())
    } else {
        Err("Could not open this link.".into())
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
#[tauri::command]
pub async fn reveal_mac_terminal_file(
    window: WebviewWindow,
    active: State<'_, ActiveComputer>,
    instance: String,
    id: String,
    path: String,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let matching_pane = || {
        let connections = active.connections.lock().unwrap();
        connections.host.as_deref() == Some("")
            && connections.panes.get(&instance).is_some_and(|pane| pane.session == id)
    };
    let _operation = active.operations.read().await;
    if !matching_pane() {
        return Err("The local terminal connection changed.".into());
    }
    let resolved = endpoint("")?
        .action(Action::ResolveFile { id: id.clone(), path })
        .await
        .map_err(|error| error.to_string())?;
    let path = resolved["path"].as_str().ok_or("The core could not resolve the path.")?;
    #[cfg(target_os = "macos")]
    let path = CString::new(path).map_err(|_| "Invalid file path.")?;
    if !matching_pane() {
        return Err("The local terminal connection changed.".into());
    }
    #[cfg(target_os = "macos")]
    if unsafe { moomux_reveal_terminal_file(path.as_ptr()) } {
        Ok(())
    } else {
        Err("The resolved file could not be found in Finder.".into())
    }
    #[cfg(target_os = "linux")]
    {
        let path = std::path::Path::new(path);
        let folder = path.parent().filter(|_| path.is_absolute() && path.exists());
        let folder = folder.and_then(|f| f.to_str()).ok_or("The resolved file could not be found.")?;
        crate::open_url::launch(folder)
    }
}
