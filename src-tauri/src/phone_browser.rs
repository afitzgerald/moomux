use crate::{phone_terminal_link::REFUSAL, tcp_address, ActiveComputer};
use std::ffi::{c_char, c_void, CString};

extern "C" {
    fn moomux_phone_browser(
        controller: *mut c_void,
        webview: *mut c_void,
        instance: *const c_char,
        hostname: *const c_char,
        owner: *const c_char,
        url: *const c_char,
    ) -> bool;
    fn moomux_sweep_browsers(computer: *const c_char, sessions: *const c_char);
}

fn computer_key(hostname: &str, ipc_port: u16) -> String {
    format!("[{}]:{}", hostname.to_lowercase(), ipc_port)
}

#[tauri::command]
pub async fn sweep_phone_browsers(
    window: tauri::WebviewWindow,
    host: String,
    sessions: Vec<String>,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let (hostname, port) = tcp_address(&host)?;
    let computer = CString::new(computer_key(&hostname, port)).map_err(|e| e.to_string())?;
    let sessions = CString::new(serde_json::to_vec(&sessions).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    window
        .run_on_main_thread(move || unsafe {
            moomux_sweep_browsers(computer.as_ptr(), sessions.as_ptr());
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn phone_browser(
    window: tauri::WebviewWindow,
    instance: String,
    url: Option<String>,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let url = url
        .map(|s| crate::web_url::web_url(&s).ok_or("Expected an HTTP or HTTPS URL."))
        .transpose()?
        .map(|url| CString::new(url.as_str()))
        .transpose()
        .map_err(|e| e.to_string())?;
    let handle = window.clone();
    let (sent, received) = tokio::sync::oneshot::channel();
    // Look up the opaque instance at presentation time; a delayed tap must
    // not borrow the next pane's session or computer.
    window
        .with_webview(move |view| {
            use tauri::Manager;
            let active = handle.state::<ActiveComputer>();
            let connections = active.connections.lock().unwrap();
            let result = (|| -> Result<(), String> {
                let pane = connections
                    .panes
                    .get(&instance)
                    .ok_or("Terminal has closed.")?;
                let (hostname, ipc_port) = tcp_address(connections.host.as_deref().unwrap_or(""))?;
                let owner =
                    serde_json::to_string(&(computer_key(&hostname, ipc_port), &pane.session))
                        .map_err(|e| e.to_string())?;
                let hostname = CString::new(hostname).map_err(|e| e.to_string())?;
                let instance = CString::new(instance.as_str()).map_err(|e| e.to_string())?;
                let owner = CString::new(owner).map_err(|e| e.to_string())?;
                if unsafe {
                    moomux_phone_browser(
                        view.view_controller(),
                        view.inner(),
                        instance.as_ptr(),
                        hostname.as_ptr(),
                        owner.as_ptr(),
                        url.as_ref().map_or(std::ptr::null(), |u| u.as_ptr()),
                    )
                } {
                    Ok(())
                } else {
                    Err("Unable to present the session browser.".into())
                }
            })();
            let _ = sent.send(result);
        })
        .map_err(|e| e.to_string())?;
    received.await.map_err(|e| e.to_string())?
}

extern "C" {
    fn moomux_open_external_url(url: *const c_char);
}

#[tauri::command]
pub async fn open_external_url(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let url = crate::web_url::web_url(&url).ok_or("Expected an HTTP or HTTPS URL.")?;
    let url = CString::new(url.as_str()).map_err(|e| e.to_string())?;
    window
        .run_on_main_thread(move || unsafe { moomux_open_external_url(url.as_ptr()) })
        .map_err(|e| e.to_string())
}
