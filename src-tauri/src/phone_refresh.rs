//! Phone background refresh and needs-input notifications, for iPhone and Android.
//! One private TCP Watch per background poll. Never borrows the foreground
//! Watch, Attach, computer switch barrier, or a local Unix socket.
//!
//! Shared by both phones: the snapshot rows, the poll's read, and routing a tapped
//! notification to its session. The iPhone schedules and posts in Swift (PhoneRefresh.swift);
//! Android does both in Kotlin (PhoneRefreshJob.kt) and keeps its state in `android` below.
use moomux_client::{Endpoint, Snapshot};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;

#[cfg(target_os = "ios")]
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

/// A notification was tapped: hold its session for the page and wake the page.
fn tapped(host: &str, id: &str) {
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

#[cfg(target_os = "ios")]
#[no_mangle]
pub unsafe extern "C" fn moomux_notification_tap(
    host: *const u8,
    host_len: usize,
    id: *const u8,
    id_len: usize,
) {
    let host = std::str::from_utf8(std::slice::from_raw_parts(host, host_len));
    let id = std::str::from_utf8(std::slice::from_raw_parts(id, id_len));
    if let (Ok(host), Ok(id)) = (host, id) {
        tapped(host, id);
    }
}

#[tauri::command]
pub fn phone_notice_route(window: tauri::WebviewWindow) -> Result<Option<Route>, String> {
    crate::require_main_window(&window, REFUSAL)?;
    Ok(ROUTE.lock().unwrap().1.clone())
}

#[tauri::command]
pub fn claim_phone_notice(window: tauri::WebviewWindow, token: u64) -> Result<bool, String> {
    crate::require_main_window(&window, REFUSAL)?;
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
    crate::require_main_window(&window, REFUSAL)?;
    // The session on screen gets no banner of its own.
    #[cfg(target_os = "ios")]
    {
        let fields = id.map(|id| vec![host, id]).unwrap_or_default();
        let bytes = serde_json::to_vec(&fields).map_err(|e| e.to_string())?;
        unsafe { moomux_phone_visible(bytes.as_ptr(), bytes.len()) };
    }
    #[cfg(target_os = "android")]
    android::set_visible(host_key(&host).zip(id));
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

/// The saved-computer key a host is stored under: the chooser's normalized form.
fn host_key(host: &str) -> Option<String> {
    // Older active-host preferences can still contain case, a trailing dot
    // or the explicit default port. Match the chooser's normalized key.
    let (address, port) = super::tcp_address(host).ok()?;
    let address = address.trim_end_matches('.').to_ascii_lowercase();
    Some(match (port, address.contains(':')) {
        (45876, _) => address,
        (_, true) => format!("[{address}]:{port}"),
        _ => format!("{address}:{port}"),
    })
}

/// The foreground Watch saw a snapshot: the background poll starts from it, so a session
/// already waiting while the app was open does not notify again later.
pub fn foreground(host: &str, snapshot: &Snapshot) {
    let (Some(host), Some(bytes)) = (host_key(host), rows(snapshot)) else {
        return;
    };
    #[cfg(target_os = "ios")]
    unsafe {
        moomux_refresh_update(host.as_ptr(), host.len(), bytes.as_ptr(), bytes.len())
    };
    #[cfg(target_os = "android")]
    android::foreground(&host, &bytes);
}

#[tauri::command]
pub fn sync_phone_refresh_hosts(
    window: tauri::WebviewWindow,
    hosts: Vec<String>,
    names: Option<HashMap<String, String>>,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    for host in &hosts {
        super::tcp_address(host)?;
    }
    #[cfg(target_os = "ios")]
    {
        // Notification subtitles name the computer once more than one is saved.
        let bytes = serde_json::to_vec(&serde_json::json!({ "hosts": hosts, "names": names }))
            .map_err(|e| e.to_string())?;
        unsafe { moomux_refresh_update(std::ptr::null(), 0, bytes.as_ptr(), bytes.len()) };
    }
    #[cfg(target_os = "android")]
    android::save_hosts(hosts, names.unwrap_or_default());
    Ok(())
}

const REFUSAL: &str = "Only the local phone window can manage notifications";

/// One background read of a saved computer: its first snapshot's rows, or None.
async fn read_rows(host: &str) -> Option<Vec<u8>> {
    let (host, port) = super::tcp_address(host).ok()?;
    tokio::time::timeout(Duration::from_secs(4), async {
        let mut watch = Endpoint::Tcp { host, port }.watch().await.ok()?;
        rows(&watch.next_snapshot().await.ok()?)
    })
    .await
    .ok()
    .flatten()
}

#[cfg(target_os = "ios")]
#[no_mangle]
pub unsafe extern "C" fn moomux_refresh_read(
    host: *const std::ffi::c_char,
    context: usize,
    reply: extern "C" fn(usize, *const u8, usize),
) {
    let host = std::ffi::CStr::from_ptr(host).to_str().ok().map(str::to_owned);
    tauri::async_runtime::spawn(async move {
        match host {
            Some(host) => match read_rows(&host).await {
                Some(bytes) => reply(context, bytes.as_ptr(), bytes.len()),
                None => reply(context, std::ptr::null(), 0),
            },
            None => reply(context, std::ptr::null(), 0),
        }
    });
}

/// Android keeps the saved computers and the ledger in one JSON file in the app's files
/// folder, which both the page's process and the background job can reach.
#[cfg(target_os = "android")]
mod android {
    use crate::refresh_ledger::{Row, Store};
    use jni::objects::{JClass, JString};
    use jni::sys::jstring;
    use jni::JNIEnv;
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::Mutex;

    static DIR: Mutex<Option<PathBuf>> = Mutex::new(None);
    // The foreground Watch keeps running after the app leaves the screen. Its snapshots stand
    // for what the person saw only while the app is visible (the iPhone checks the same):
    // recording them while hidden would swallow the change the background job must notify.
    static ON_SCREEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    // The session on screen, as (host, id): it gets no banner of its own.
    static VISIBLE: Mutex<Option<(String, String)>> = Mutex::new(None);

    pub fn set_visible(session: Option<(String, String)>) {
        *VISIBLE.lock().unwrap() = session;
    }
    // The page and a background job run in one process and can both write; one at a time.
    static STORE_LOCK: Mutex<()> = Mutex::new(());

    fn update<T>(change: impl FnOnce(&mut Store) -> T) -> Option<T> {
        let _held = STORE_LOCK.lock().unwrap();
        let path = DIR.lock().unwrap().as_ref()?.join("phone-refresh.json");
        // A missing or unreadable file starts empty; the page's next sync restores the hosts.
        let mut store: Store = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let result = change(&mut store);
        let bytes = serde_json::to_vec(&store).ok()?;
        // Write then rename, so a reader never sees half a file.
        let next = path.with_extension("json.next");
        std::fs::write(&next, bytes).ok()?;
        std::fs::rename(next, &path).ok()?;
        Some(result)
    }

    pub fn save_hosts(hosts: Vec<String>, names: HashMap<String, String>) {
        update(|store| store.save_hosts(hosts, names));
    }

    pub fn foreground(host: &str, bytes: &[u8]) {
        if !ON_SCREEN.load(std::sync::atomic::Ordering::Relaxed) {
            return;
        }
        let Ok(rows) = serde_json::from_slice::<Vec<Row>>(bytes) else { return };
        let visible = VISIBLE.lock().unwrap().clone().filter(|(on, _)| on == host).map(|(_, id)| id);
        let Some(poll) = update(|store| store.foreground(host, rows, visible.as_deref())) else { return };
        if poll.post.is_empty() && poll.cancel.is_empty() {
            return;
        }
        // Rust cannot reach Kotlin from this thread; the page forwards the notices to
        // MainActivity's moomuxAndroidNotices bridge (ui/app.js).
        let (Ok(json), Some(window)) = (
            serde_json::to_string(&poll).and_then(|poll| serde_json::to_string(&poll)),
            super::APP.get().and_then(|app| tauri::Manager::get_webview_window(app, "main")),
        ) else {
            return;
        };
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('moomux-android-notices', {{ detail: {json} }}))"
        ));
    }

    /// Read every saved computer once, and say which notifications to post and cancel.
    fn poll() -> String {
        let hosts = update(|store| store.hosts.clone()).unwrap_or_default();
        let reads = tauri::async_runtime::block_on(async {
            let mut reads = Vec::new();
            for host in hosts {
                let rows = super::read_rows(&host)
                    .await
                    .and_then(|bytes| serde_json::from_slice(&bytes).ok());
                reads.push((host, rows));
            }
            reads
        });
        let poll = update(|store| store.apply_reads(reads)).unwrap_or_default();
        serde_json::to_string(&poll).unwrap_or_else(|_| "{}".into())
    }

    fn text(env: &mut JNIEnv, value: &JString) -> Option<String> {
        env.get_string(value).ok().map(Into::into)
    }

    #[no_mangle]
    pub extern "system" fn Java_app_moomux_Moomux_PhoneRefresh_configure(
        mut env: JNIEnv,
        _: JClass,
        dir: JString,
    ) {
        if let Some(dir) = text(&mut env, &dir) {
            *DIR.lock().unwrap() = Some(dir.into());
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_app_moomux_Moomux_PhoneRefresh_visible(
        _: JNIEnv,
        _: JClass,
        on_screen: jni::sys::jboolean,
    ) {
        ON_SCREEN.store(on_screen != 0, std::sync::atomic::Ordering::Relaxed);
    }

    #[no_mangle]
    pub extern "system" fn Java_app_moomux_Moomux_PhoneRefresh_poll(env: JNIEnv, _: JClass) -> jstring {
        env.new_string(poll()).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
    }

    #[no_mangle]
    pub extern "system" fn Java_app_moomux_Moomux_PhoneRefresh_tapped(
        mut env: JNIEnv,
        _: JClass,
        host: JString,
        id: JString,
    ) {
        if let (Some(host), Some(id)) = (text(&mut env, &host), text(&mut env, &id)) {
            super::tapped(&host, &id);
        }
    }
}
