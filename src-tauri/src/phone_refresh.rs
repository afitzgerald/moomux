//! Phone background refresh and needs-input notifications, for iPhone and Android.
//! One private TCP Watch per background poll. Never borrows the foreground
//! Watch, Attach, computer switch barrier, or a local Unix socket.
//!
//! Shared by both phones: the snapshot rows, the poll's read, the notification rules
//! (refresh_ledger.rs, kept in `store` below) and routing a tapped notification to its session.
//! Each phone only schedules the poll and posts what the rules return: the iPhone in Swift
//! (PhoneRefresh.swift), Android in Kotlin (PhoneRefresh.kt).
use crate::refresh_ledger::{Poll, Row};
use moomux_client::{Endpoint, Snapshot};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;

#[cfg(target_os = "ios")]
extern "C" {
    fn moomux_refresh_hosts(bytes: *const u8, len: usize);
    fn moomux_refresh_post(bytes: *const u8, len: usize);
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
    store::set_visible(host_key(&host).zip(id));
    Ok(())
}

fn rows(snapshot: &Snapshot) -> Option<Vec<Row>> {
    let sessions = snapshot.sessions.as_deref().unwrap_or_default();
    if sessions.is_empty() && snapshot.err.is_some() {
        return None;
    }
    Some(
        sessions
            .iter()
            .filter_map(|s| {
                let view = snapshot.views.get(&s.id)?;
                (!view.state.is_empty()).then(|| Row {
                    id: s.id.clone(),
                    name: s.name.clone(),
                    project: s.project.clone(),
                    archived: s.archived,
                    waiting: view.state == "needs-input",
                })
            })
            .collect(),
    )
}

/// Hand the platform the notifications to post and cancel, and the badge.
fn post(poll: &Poll) {
    let Ok(json) = serde_json::to_string(poll) else { return };
    #[cfg(target_os = "ios")]
    unsafe {
        moomux_refresh_post(json.as_ptr(), json.len())
    };
    #[cfg(target_os = "android")]
    {
        // Rust cannot reach Kotlin from this thread; the page forwards the notices to
        // MainActivity's moomuxAndroidNotices bridge (ui/app.js).
        let (Ok(detail), Some(window)) = (
            serde_json::to_string(&json),
            APP.get().and_then(|app| app.get_webview_window("main")),
        ) else {
            return;
        };
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('moomux-android-notices', {{ detail: {detail} }}))"
        ));
    }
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
    let (Some(host), Some(rows)) = (host_key(host), rows(snapshot)) else {
        return;
    };
    if let Some(poll) = store::foreground(&host, rows) {
        post(&poll);
    }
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
    // The iPhone schedules its poll only while a computer is saved.
    #[cfg(target_os = "ios")]
    {
        let bytes = serde_json::to_vec(&hosts).map_err(|e| e.to_string())?;
        unsafe { moomux_refresh_hosts(bytes.as_ptr(), bytes.len()) };
    }
    // Notification subtitles name the computer once more than one is saved.
    let poll = store::update(|store| store.save_hosts(hosts, names.unwrap_or_default()));
    // A forgotten computer's notifications go.
    if let Some(poll) = poll.filter(|poll| !poll.cancel.is_empty()) {
        post(&poll);
    }
    Ok(())
}

const REFUSAL: &str = "Only the local phone window can manage notifications";

/// One background read of a saved computer: its first snapshot's rows, or None.
async fn read_rows(host: &str) -> Option<Vec<Row>> {
    let (host, port) = super::tcp_address(host).ok()?;
    tokio::time::timeout(Duration::from_secs(4), async {
        let mut watch = Endpoint::Tcp { host, port }.watch().await.ok()?;
        rows(&watch.next_snapshot().await.ok()?)
    })
    .await
    .ok()
    .flatten()
}

/// An iPhone background read, opaque to Swift: it hands it back to `moomux_refresh_apply`.
#[cfg(target_os = "ios")]
#[derive(Serialize, serde::Deserialize)]
struct Read {
    /// The computer's revision as the read began (`Store::current`).
    revision: u64,
    rows: Vec<Row>,
}

#[cfg(target_os = "ios")]
async fn read(host: &str) -> Option<Vec<u8>> {
    let (_, revision) = store::update(|store| store.begin().into_iter().find(|(saved, _)| saved == host))??;
    serde_json::to_vec(&Read { revision, rows: read_rows(host).await? }).ok()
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
        let bytes = match host {
            Some(host) => read(&host).await,
            None => None,
        };
        match bytes {
            Some(bytes) => reply(context, bytes.as_ptr(), bytes.len()),
            None => reply(context, std::ptr::null(), 0),
        }
    });
}

/// Record a background read and post what it changed. False if it no longer counts: the
/// computer was forgotten or seen in the foreground since the read began.
#[cfg(target_os = "ios")]
#[no_mangle]
pub unsafe extern "C" fn moomux_refresh_apply(host: *const std::ffi::c_char, bytes: *const u8, len: usize) -> bool {
    let Ok(host) = std::ffi::CStr::from_ptr(host).to_str() else { return false };
    let Ok(read) = serde_json::from_slice::<Read>(std::slice::from_raw_parts(bytes, len)) else {
        return false;
    };
    let poll = store::update(|store| {
        store
            .current(host, read.revision)
            .then(|| store.apply_reads(vec![(host.to_owned(), read.revision, Some(read.rows))]))
    });
    let Some(Some(poll)) = poll else { return false };
    post(&poll);
    true
}

/// The app is on screen: foreground snapshots stand for what the person saw.
#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn moomux_refresh_on_screen(on: bool) {
    store::set_on_screen(on);
}

/// Both phones keep the saved computers and the ledger in one JSON file in the app's own
/// folder, which the page and a background poll can both reach.
mod store {
    use crate::refresh_ledger::{Poll, Row, Store};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;

    #[cfg(target_os = "android")]
    static DIR: Mutex<Option<PathBuf>> = Mutex::new(None);
    // The foreground Watch keeps running after the app leaves the screen. Its snapshots stand
    // for what the person saw only while the app is visible: recording them while hidden
    // would swallow the change the background poll must notify.
    static ON_SCREEN: AtomicBool = AtomicBool::new(false);
    // The session on screen, as (host, id): it gets no banner of its own.
    static VISIBLE: Mutex<Option<(String, String)>> = Mutex::new(None);
    // The page and a background poll run in one process and can both write; one at a time.
    static STORE_LOCK: Mutex<()> = Mutex::new(());

    #[cfg(target_os = "android")]
    pub fn configure(dir: PathBuf) {
        *DIR.lock().unwrap() = Some(dir);
    }

    fn dir() -> Option<PathBuf> {
        #[cfg(target_os = "ios")]
        return std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support"));
        #[cfg(target_os = "android")]
        DIR.lock().unwrap().clone()
    }

    pub fn set_on_screen(on: bool) {
        ON_SCREEN.store(on, Ordering::Relaxed);
    }

    pub fn set_visible(session: Option<(String, String)>) {
        *VISIBLE.lock().unwrap() = session;
    }

    pub fn update<T>(change: impl FnOnce(&mut Store) -> T) -> Option<T> {
        let _held = STORE_LOCK.lock().unwrap();
        let dir = dir()?;
        std::fs::create_dir_all(&dir).ok()?;
        let path = dir.join("phone-refresh.json");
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

    /// Record a foreground snapshot while the app is on screen. None when nothing changed.
    pub fn foreground(host: &str, rows: Vec<Row>) -> Option<Poll> {
        if !ON_SCREEN.load(Ordering::Relaxed) {
            return None;
        }
        let visible = VISIBLE.lock().unwrap().clone().filter(|(on, _)| on == host).map(|(_, id)| id);
        let (before, poll) =
            update(|store| (store.ledger.waiting(), store.foreground(host, rows, visible.as_deref())))?;
        (!poll.post.is_empty() || !poll.cancel.is_empty() || poll.waiting != before).then_some(poll)
    }
}

/// Android's JNI side: the background job (PhoneRefresh.kt) polls through `poll`.
#[cfg(target_os = "android")]
mod android {
    use super::store;
    use jni::objects::{JClass, JString};
    use jni::sys::jstring;
    use jni::JNIEnv;

    /// Read every saved computer once, and say which notifications to post and cancel.
    fn poll() -> String {
        let begun = store::update(|store| store.begin()).unwrap_or_default();
        let reads = tauri::async_runtime::block_on(async {
            // Every computer at once, as on the iPhone: the radio is up for one four-second
            // timeout when computers are out of reach, not for one each.
            let tasks: Vec<_> = begun
                .into_iter()
                .map(|(host, revision)| {
                    tauri::async_runtime::spawn(async move {
                        let rows = super::read_rows(&host).await;
                        (host, revision, rows)
                    })
                })
                .collect();
            let mut reads = Vec::new();
            for task in tasks {
                if let Ok(read) = task.await {
                    reads.push(read);
                }
            }
            reads
        });
        let poll = store::update(|store| store.apply_reads(reads)).unwrap_or_default();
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
            store::configure(dir.into());
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_app_moomux_Moomux_PhoneRefresh_visible(
        _: JNIEnv,
        _: JClass,
        on_screen: jni::sys::jboolean,
    ) {
        store::set_on_screen(on_screen != 0);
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
