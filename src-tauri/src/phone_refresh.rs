//! One private TCP Watch per background poll. Never borrows the foreground
//! Watch, Attach, computer switch barrier, or a local Unix socket.
use moomux_client::{Endpoint, Snapshot};
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::{c_char, CStr};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;

extern "C" {
    fn moomux_refresh_update(host: *const u8, host_len: usize, bytes: *const u8, len: usize);
    fn moomux_phone_visible(bytes: *const u8, len: usize);
}

#[derive(Clone, Serialize)]
pub struct Route {
    token: u64,
    host: String,
    id: String,
}

// A native response may precede setup or arrive during a host-switch reload.
// Only the destination document claims it, using the matching callback token.
static ROUTE: Mutex<(u64, Option<Route>)> = Mutex::new((0, None));
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
pub fn install(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

#[no_mangle]
pub unsafe extern "C" fn moomux_notification_tap(
    host: *const u8,
    host_len: usize,
    id: *const u8,
    id_len: usize,
) {
    let host = std::str::from_utf8(std::slice::from_raw_parts(host, host_len));
    let id = std::str::from_utf8(std::slice::from_raw_parts(id, id_len));
    let (Ok(host), Ok(id)) = (host, id) else {
        return;
    };
    {
        let mut slot = ROUTE.lock().unwrap();
        slot.0 += 1;
        slot.1 = Some(Route {
            token: slot.0,
            host: host.to_owned(),
            id: id.to_owned(),
        });
    }
    if let Some(window) = APP.get().and_then(|app| app.get_webview_window("main")) {
        let _ = window.eval("window.dispatchEvent(new Event('moomux-phone-notice'))");
    }
}

#[tauri::command]
pub fn phone_notice_route(window: tauri::WebviewWindow) -> Result<Option<Route>, String> {
    local_phone(&window)?;
    Ok(ROUTE.lock().unwrap().1.clone())
}

#[tauri::command]
pub fn claim_phone_notice(window: tauri::WebviewWindow, token: u64) -> Result<bool, String> {
    local_phone(&window)?;
    let mut slot = ROUTE.lock().unwrap();
    if slot.1.as_ref().is_some_and(|route| route.token == token) {
        slot.1 = None;
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub fn set_phone_visible(
    window: tauri::WebviewWindow,
    host: String,
    id: Option<String>,
) -> Result<(), String> {
    local_phone(&window)?;
    let fields = id.map(|id| vec![host, id]).unwrap_or_default();
    let bytes = serde_json::to_vec(&fields).map_err(|e| e.to_string())?;
    unsafe { moomux_phone_visible(bytes.as_ptr(), bytes.len()) };
    Ok(())
}

#[derive(Serialize)]
struct Row<'a> {
    id: &'a str,
    name: &'a str,
    project: &'a str,
    archived: bool,
    waiting: bool,
}

fn rows(snapshot: &Snapshot) -> Option<Vec<u8>> {
    let sessions = snapshot.sessions.as_deref().unwrap_or_default();
    if sessions.is_empty() && snapshot.err.is_some() {
        return None;
    }
    let rows: Vec<_> = sessions
        .iter()
        .filter_map(|s| {
            let view = snapshot.views.get(&s.id)?;
            (!view.state.is_empty()).then_some(Row {
                id: &s.id,
                name: &s.name,
                project: &s.project,
                archived: s.archived,
                waiting: view.state == "needs-input",
            })
        })
        .collect();
    serde_json::to_vec(&rows).ok()
}

pub fn foreground(host: &str, snapshot: &Snapshot) {
    // Older active-host preferences can still contain case, a trailing dot
    // or the explicit default port. Match the chooser's normalized key.
    let Ok((address, port)) = super::tcp_address(host) else {
        return;
    };
    let address = address.trim_end_matches('.').to_ascii_lowercase();
    let host = match (port, address.contains(':')) {
        (45876, _) => address,
        (_, true) => format!("[{address}]:{port}"),
        _ => format!("{address}:{port}"),
    };
    if let Some(bytes) = rows(snapshot) {
        unsafe { moomux_refresh_update(host.as_ptr(), host.len(), bytes.as_ptr(), bytes.len()) };
    }
}

#[tauri::command]
pub fn sync_phone_refresh_hosts(
    window: tauri::WebviewWindow,
    hosts: Vec<String>,
    names: Option<HashMap<String, String>>,
) -> Result<(), String> {
    local_phone(&window)?;
    for host in &hosts {
        super::tcp_address(host)?;
    }
    // Notification subtitles name the computer once more than one is saved.
    let bytes = serde_json::to_vec(&serde_json::json!({ "hosts": hosts, "names": names }))
        .map_err(|e| e.to_string())?;
    unsafe { moomux_refresh_update(std::ptr::null(), 0, bytes.as_ptr(), bytes.len()) };
    Ok(())
}

fn local_phone(window: &tauri::WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|e| e.to_string())?;
    if window.label() != "main" || url.scheme() != "tauri" || url.host_str() != Some("localhost") {
        return Err("Only the local phone window can manage notifications".into());
    }
    Ok(())
}

#[no_mangle]
pub unsafe extern "C" fn moomux_refresh_read(
    host: *const c_char,
    context: usize,
    reply: extern "C" fn(usize, *const u8, usize),
) {
    let address = CStr::from_ptr(host)
        .to_str()
        .ok()
        .and_then(|s| super::tcp_address(s).ok());
    tauri::async_runtime::spawn(async move {
        let result = tokio::time::timeout(Duration::from_secs(4), async {
            let (host, port) = address?;
            let mut watch = Endpoint::Tcp { host, port }.watch().await.ok()?;
            rows(&watch.next_snapshot().await.ok()?)
        })
        .await
        .ok()
        .flatten();
        match result {
            Some(bytes) => reply(context, bytes.as_ptr(), bytes.len()),
            None => reply(context, std::ptr::null(), 0),
        }
    });
}
