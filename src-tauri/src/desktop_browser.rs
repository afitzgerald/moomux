//! The session browser on Windows and Linux, as the Mac's (mac_browser.m): a remote computer's
//! dev server opens in its own window, every request through the computer's core proxy, with a
//! data folder per computer and session. The window's label matches no capability, so remote
//! pages get no Tauri bridge.
use crate::{tcp_address, ActiveComputer};
use std::{
    collections::{BTreeMap, HashSet},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

const REFUSAL: &str = "Only the app window can open the session browser.";
const LABEL: &str = "browser-";

fn hex(text: &str) -> String {
    text.bytes().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<String> {
    let bytes = (0..text.len()).step_by(2).map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok());
    String::from_utf8(bytes.collect::<Option<Vec<u8>>>()?).ok()
}

/// Folders are `session-browsers/<hex computer>/<hex session>`; the sweep decodes the names.
fn computer_dir(app: &tauri::AppHandle, hostname: &str, ipc_port: u16) -> Result<(String, PathBuf), String> {
    let computer = hex(&format!("[{}]:{}", hostname.to_lowercase(), ipc_port));
    let root = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok((computer.clone(), root.join("session-browsers").join(computer)))
}

/// How many times each session folder was swept in this run. On Linux, wry keeps a data
/// folder's browser context, cookies included, until the app quits (tauri issue 14626), so a
/// session that returns with the same ID gets a new subfolder and so a new context.
static SWEPT: Mutex<BTreeMap<PathBuf, u32>> = Mutex::new(BTreeMap::new());

fn data_dir(session_dir: &Path) -> PathBuf {
    match SWEPT.lock().unwrap().get(session_dir) {
        Some(n) => session_dir.join(n.to_string()),
        None => session_dir.to_path_buf(),
    }
}

fn mark_swept(session_dir: PathBuf) {
    *SWEPT.lock().unwrap().entry(session_dir).or_default() += 1;
}

/// What the window shows with no address: a form on a data: page, which has no bridge either.
fn start_page(hostname: &str) -> Url {
    let host = hostname.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let page = format!(
        "<!doctype html><meta charset=utf-8><title>Browser</title>\
         <body style=\"font:16px system-ui;margin:2em\"><p>Open a dev server. Addresses resolve on {host}.</p>\
         <form onsubmit=\"var v=address.value.trim();location=/^[a-z][a-z0-9+.-]*:\\/\\//i.test(v)?v:'http://'+v;return false\">\
         <input id=address size=40 placeholder=localhost:3000/app autofocus></form>"
    );
    let encoded: String = page
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect();
    Url::parse(&format!("data:text/html;charset=utf-8,{encoded}")).expect("data URL")
}

fn is_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && url.has_host()
}

#[tauri::command]
pub async fn mac_browser(
    window: tauri::WebviewWindow,
    instance: String,
    url: Option<String>,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let url = url
        .map(|s| crate::web_url::web_url(&s).ok_or("Expected an HTTP or HTTPS URL."))
        .transpose()?;
    // Look up the opaque instance now; a delayed click must not borrow the next pane's
    // session or computer.
    let (hostname, ipc_port, session) = {
        let active = window.state::<ActiveComputer>();
        let connections = active.connections.lock().unwrap();
        let pane = connections.panes.get(&instance).ok_or("Terminal has closed.")?;
        let host = connections.host.as_deref().ok_or("Local dev servers open in your browser.")?;
        let (hostname, ipc_port) = tcp_address(host)?;
        (hostname, ipc_port, pane.session.clone())
    };
    let app = window.app_handle();
    let (computer, dir) = computer_dir(app, &hostname, ipc_port)?;
    let label = format!("{LABEL}{computer}-{}", hex(&session));
    if let Some(open) = app.get_webview_window(&label) {
        if let Some(url) = url {
            open.navigate(url).map_err(|e| e.to_string())?;
        }
        return open.set_focus().map_err(|e| e.to_string());
    }
    // Core's ipc.TailnetProxyPort is fixed, independent of its IPC port.
    let authority = if hostname.contains(':') { format!("[{hostname}]:45877") } else { format!("{hostname}:45877") };
    let start = start_page(&hostname);
    let (allowed, link) = (start.clone(), app.clone());
    let target = label.clone();
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url.unwrap_or_else(|| start.clone())))
        .title("Browser")
        .inner_size(1100.0, 760.0)
        .data_directory(data_dir(&dir.join(hex(&session))))
        .proxy_url(Url::parse(&format!("http://{authority}")).map_err(|e| e.to_string())?)
        .on_navigation(move |url| is_web(url) || *url == allowed)
        // A target=_blank link loads in this window, as on the Mac.
        .on_new_window(move |url, _| {
            if let (true, Some(w)) = (is_web(&url), link.get_webview_window(&target)) {
                let _ = w.navigate(url);
            }
            tauri::webview::NewWindowResponse::Deny
        });
    // WebView2 ignores proxy_url once browser args are set, and sends localhost direct unless
    // loopback leaves the bypass list. Passing args replaces wry's defaults, so repeat them.
    #[cfg(windows)]
    let builder = builder.additional_browser_args(&format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --proxy-server=http://{authority} --proxy-bypass-list=<-loopback>"
    ));
    builder.build().map(|_| ()).map_err(|_| "Unable to open the session browser.".to_string())
}

/// Closes the windows and deletes the folders of this computer's sessions that are gone.
#[tauri::command]
pub async fn sweep_phone_browsers(
    window: tauri::WebviewWindow,
    host: String,
    sessions: Vec<String>,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    let (hostname, port) = tcp_address(&host)?;
    let app = window.app_handle();
    let (computer, dir) = computer_dir(app, &hostname, port)?;
    let live: HashSet<String> = sessions.into_iter().collect();
    let gone = |hexed: &str| unhex(hexed).is_some_and(|s| !live.contains(&s));
    let prefix = format!("{LABEL}{computer}-");
    for (label, open) in app.webview_windows() {
        if label.strip_prefix(&prefix).is_some_and(gone) {
            let _ = open.destroy();
        }
    }
    // A folder a closing window still holds survives until the next sweep.
    for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        if entry.file_name().to_str().is_some_and(gone) {
            mark_swept(entry.path());
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
    let _ = std::fs::remove_dir(&dir);
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_swept_session_gets_a_new_folder() {
        let dir = std::path::Path::new("/data/session-browsers/c/s");
        assert_eq!(super::data_dir(dir), dir);
        super::mark_swept(dir.to_path_buf());
        assert_eq!(super::data_dir(dir), dir.join("1"));
        super::mark_swept(dir.to_path_buf());
        assert_eq!(super::data_dir(dir), dir.join("2"));
    }
}
