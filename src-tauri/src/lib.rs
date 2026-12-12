use moomux_client::{Endpoint, Snapshot};
#[cfg(any(target_os = "macos", target_os = "linux"))]
mod project_folder;
#[cfg(target_os = "macos")]
mod mac_fonts;
#[cfg(any(target_os = "linux", target_os = "windows"))]
mod desktop_fonts;
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
mod attention;
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
mod waiting_menu;
// Unix code: the Mac and Ubuntu launch a diff tool on a session's local worktree.
#[cfg(any(target_os = "macos", target_os = "linux"))]
mod mac_diff_tool;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod mac_terminal_link;
// Test-compiled on the Mac too: only the pure name and format rules run there.
#[cfg(any(target_os = "linux", windows, test))]
mod desktop_copy;
// Every platform's preview copies take their file name from here.
mod safe_name;
#[cfg(any(target_os = "linux", windows, test))]
mod desktop_mergeright;
#[cfg(target_os = "macos")]
mod inspector_tag;
// Unix PTY code: the Mac and Ubuntu attach a local session through their own tmux client.
#[cfg(any(target_os = "macos", target_os = "linux"))]
mod local_pty;
#[cfg(target_os = "ios")]
mod pairing_scanner;
#[cfg(any(target_os = "ios", target_os = "android"))]
mod phone_refresh;
// Notification rules for both phones; compiled for tests everywhere.
#[cfg(any(target_os = "ios", target_os = "android", test))]
mod refresh_ledger;
#[cfg(target_os = "ios")]
mod phone_terminal_link;
#[cfg(any(target_os = "ios", target_os = "macos", target_os = "linux", windows))]
mod session_browser;
#[cfg(any(target_os = "ios", target_os = "macos"))]
mod phone_browser;
#[cfg(any(target_os = "linux", windows))]
mod desktop_browser;
#[cfg(target_os = "linux")]
mod linux_drop;
#[cfg(any(target_os = "ios", target_os = "android", target_os = "macos", target_os = "linux", windows))]
mod web_url;
#[cfg(not(target_os = "android"))]
mod terminal_html;
#[cfg(any(target_os = "ios", target_os = "macos"))]
mod swift_defaults;
#[cfg(any(target_os = "ios", target_os = "macos", target_os = "linux", target_os = "windows"))]
mod clipboard;
#[cfg(target_os = "ios")]
mod haptic;
use std::{collections::HashMap, sync::Mutex};
use tauri::{
    ipc::{Channel, Response},
    State,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{mpsc, oneshot},
};

#[cfg(any(target_os = "ios", all(target_os = "macos", feature = "ghostty-trial")))]
mod ghostty {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn moomux_ghostty_install(webview: *const c_void);
        fn moomux_ghostty_receive(key: *const c_char, data: *const u8, len: usize);
    }
    pub fn install(web: &tauri::WebviewWindow) -> tauri::Result<()> {
        // with_webview supplies the live WKWebView on the platform's main thread.
        web.with_webview(|view| unsafe { moomux_ghostty_install(view.inner().cast()) })
    }
    pub async fn write(web: &tauri::WebviewWindow, key: &str, data: &[u8]) -> Result<(), String> {
        let key = CString::new(key).map_err(|e| e.to_string())?;
        let data = data.to_vec();
        let (sent, received) = tokio::sync::oneshot::channel();
        web.run_on_main_thread(move || {
            // The Swift side copies the slice before returning. Await delivery
            // before reading another chunk so a busy pane cannot flood AppKit.
            unsafe { moomux_ghostty_receive(key.as_ptr(), data.as_ptr(), data.len()) };
            let _ = sent.send(());
        })
        .map_err(|e| e.to_string())?;
        received.await.map_err(|e| e.to_string())
    }
}

fn endpoint(host: &str) -> Result<Endpoint, String> {
    if !host.is_empty() {
        let (address, port) = tcp_address(host)?;
        return Ok(Endpoint::Tcp {
            host: address,
            port,
        });
    }
    #[cfg(all(unix, not(any(target_os = "ios", target_os = "android"))))]
    {
        let path = std::env::var_os("MOOMUX_SOCKET")
            .map(Into::into)
            .or_else(|| {
                std::env::home_dir().map(|home| home.join(".local/share/moomux/moomux.sock"))
            })
            .ok_or("No home directory; set MOOMUX_SOCKET")?;
        Ok(Endpoint::Unix(path))
    }
    // Windows has no tmux, so "This PC" is a core in WSL behind the socat bridge that
    // docs/windows-setup.md sets up on the default port.
    #[cfg(windows)]
    return Ok(Endpoint::Tcp {
        host: "127.0.0.1".into(),
        port: 45876,
    });
    #[cfg(any(target_os = "ios", target_os = "android"))]
    Err("Enter the tailnet hostname of your core".into())
}

#[cfg(all(unix, not(any(target_os = "ios", target_os = "android"))))]
mod desktop_changes;
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "linux", windows))]
mod open_url;

/// The bundled page's origin: `tauri://localhost` on macOS, iOS and Linux, and
/// `http(s)://tauri.localhost` on Windows and Android, where the webview cannot serve a custom scheme.
fn bundled_origin(origin: &tauri::Url) -> bool {
    match (origin.scheme(), origin.host_str()) {
        ("tauri", Some("localhost")) => true,
        ("http" | "https", Some("tauri.localhost")) => origin.port().is_none(),
        _ => false,
    }
}

/// Native commands that touch local files or apps accept only the bundled main page.
fn require_main_window(window: &tauri::WebviewWindow, refusal: &str) -> Result<(), String> {
    let origin = window.url().map_err(|e| e.to_string())?;
    let bundled = bundled_origin(&origin);
    // `cargo tauri dev` serves the same bundle from its own local server.
    #[cfg(debug_assertions)]
    let bundled = bundled
        || tauri::Manager::config(window).build.dev_url.as_ref().is_some_and(|dev| dev.origin() == origin.origin());
    if window.label() == "main" && bundled {
        return Ok(());
    }
    Err(refusal.into())
}

/// A terminal file link sends at most a 1 KiB name and 8 MiB of bytes as base64.
#[cfg(any(target_os = "ios", target_os = "macos", target_os = "linux", windows))]
fn terminal_file_too_large(name: &str, data: &str) -> bool {
    name.len() > 1024 || data.len() > (8 * 1024 * 1024usize).div_ceil(3) * 4
}

fn tcp_address(address: &str) -> Result<(String, u16), String> {
    use std::net::Ipv6Addr;
    const DEFAULT_PORT: u16 = 45876;
    let parse_port = |value: &str| {
        value
            .parse::<u16>()
            .ok()
            .filter(|p| *p != 0)
            .ok_or_else(|| "Enter a port from 1 to 65535".to_owned())
    };
    if let Some(bracketed) = address.strip_prefix('[') {
        let (ip, tail) = bracketed
            .split_once(']')
            .ok_or("Missing ] in IPv6 address")?;
        let ip: Ipv6Addr = ip.parse().map_err(|_| "Invalid IPv6 address")?;
        let port = if tail.is_empty() {
            DEFAULT_PORT
        } else {
            parse_port(tail.strip_prefix(':').ok_or("Expected :port after ]")?)?
        };
        return Ok((ip.to_string(), port));
    }
    if let Ok(ip) = address.parse::<Ipv6Addr>() {
        return Ok((ip.to_string(), DEFAULT_PORT));
    }
    let (name, port) = match address.split_once(':') {
        Some((name, port)) => (name, parse_port(port)?),
        None => (address, DEFAULT_PORT),
    };
    if name.is_empty() || name.contains(['/', '[', ']']) || name.chars().any(char::is_whitespace) {
        return Err("Enter a hostname or IP address".into());
    }
    Ok((name.to_owned(), port))
}

#[derive(Default)]
struct ActiveComputer {
    connections: Mutex<Connections>,
    operations: tokio::sync::RwLock<()>,
}

#[derive(Default)]
struct Connections {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    dock: attention::DockBadge,
    host: Option<String>,
    watch: Option<WatchHandle>,
    // One chat at a time: only the selected session shows one.
    chat: Option<StreamHandle>,
    panes: HashMap<String, PaneHandle>,
}

#[cfg(test)]
mod computer_tests {
    use super::*;

    #[test]
    fn computer_addresses_keep_ports_and_ipv6_unambiguous() {
        for (address, host, port) in [
            ("studio", "studio", 45876),
            ("studio:5000", "studio", 5000),
            ("::1", "::1", 45876),
            ("[::1]:5000", "::1", 5000),
        ] {
            assert_eq!(tcp_address(address).unwrap(), (host.to_owned(), port));
        }
        for invalid in [":123", "studio:0", "studio:65536", "[::1]x"] {
            assert!(tcp_address(invalid).is_err());
        }
    }

    #[test]
    fn delayed_registrations_cannot_reopen_the_previous_host() {
        let mut active = Connections::default();
        active.check_host("studio").unwrap();
        active.host = Some("laptop".into());
        assert!(active.check_host("studio").is_err());
        assert!(active.check_host("laptop").is_ok());
    }
}

impl Connections {
    fn check_host(&mut self, host: &str) -> Result<(), String> {
        if self.host.get_or_insert_with(|| host.to_owned()) != host {
            return Err("Computer has changed".into());
        }
        Ok(())
    }
}

struct StreamHandle {
    cancel: Option<oneshot::Sender<()>>,
    closed: oneshot::Receiver<()>,
}

struct WatchHandle {
    stream: StreamHandle,
    refresh: mpsc::Sender<oneshot::Sender<Result<(), String>>>,
}

impl StreamHandle {
    fn new() -> (Self, oneshot::Receiver<()>, oneshot::Sender<()>) {
        let (cancel, cancelled) = oneshot::channel();
        let (done, closed) = oneshot::channel();
        (
            Self {
                cancel: Some(cancel),
                closed,
            },
            cancelled,
            done,
        )
    }
    fn stop(mut self) -> oneshot::Receiver<()> {
        self.cancel.take();
        self.closed
    }
}

#[tauri::command]
async fn switch_computer(
    _app: tauri::AppHandle,
    host: String,
    restoring: Option<bool>,
    active: State<'_, ActiveComputer>,
) -> Result<(), String> {
    if !host.is_empty() {
        tcp_address(&host)?;
    }
    // A mutation may already have been accepted by the daemon. Don't abandon
    // its reply or replay it elsewhere; let it finish on the original host.
    let _exclusive = if restoring == Some(true) {
        active.operations.write().await
    } else {
        active
            .operations
            .try_write()
            .map_err(|_| "A computer operation is in progress. Try again when it finishes.")?
    };
    let closed = {
        let mut connections = active.connections.lock().unwrap();
        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        {
            let changed = connections.host.as_ref() != Some(&host);
            connections.dock.switch(changed);
        }
        connections.host = Some(host);
        let mut closed: Vec<_> = connections
            .panes
            .drain()
            .map(|(_, p)| p.stream.stop())
            .collect();
        if let Some(watch) = connections.watch.take() {
            closed.push(watch.stream.stop());
        }
        if let Some(chat) = connections.chat.take() {
            closed.push(chat.stop());
        }
        closed
    };
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    attention::refresh(&_app);
    // A cancellation request alone is not proof the old Attach and Watch
    // sockets have been dropped. New UI is loaded only after this barrier.
    for stream in closed {
        let _ = stream.await;
    }
    Ok(())
}

#[tauri::command]
async fn session_action(
    host: String,
    action: moomux_client::Action,
    active: State<'_, ActiveComputer>,
) -> Result<serde_json::Value, String> {
    let _operation = active.operations.read().await;
    active.connections.lock().unwrap().check_host(&host)?;
    endpoint(&host)?
        .action(action)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn refresh_watch(host: String, active: State<'_, ActiveComputer>) -> Result<(), String> {
    let refresh = {
        let mut connections = active.connections.lock().unwrap();
        connections.check_host(&host)?;
        connections.watch.as_ref().ok_or("No active session list")?.refresh.clone()
    };
    let (done, result) = oneshot::channel();
    refresh.try_send(done).map_err(|_| "The session list cannot refresh right now")?;
    result.await.map_err(|_| "The session list disconnected during refresh")?
}

#[tauri::command]
async fn watch(
    _app: tauri::AppHandle,
    host: String,
    snapshots: Channel<Snapshot>,
    active: State<'_, ActiveComputer>,
) -> Result<(), String> {
    let (handle, cancelled, _done) = StreamHandle::new();
    let (refresh, mut refresh_requests) = mpsc::channel::<oneshot::Sender<Result<(), String>>>(1);
    // Reloading the webview or choosing a computer must release the old socket,
    // even when the old host has stopped sending snapshots.
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    let generation;
    {
        let mut connections = active.connections.lock().unwrap();
        connections.check_host(&host)?;
        connections.watch.replace(WatchHandle { stream: handle, refresh });
        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        {
            generation = connections.dock.next_watch();
        }
    }
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    attention::refresh(&_app);
    let result = tokio::select! {
        biased;
        _ = cancelled => Ok(()),
        result = async {
            let mut watch = endpoint(&host)?.watch().await.map_err(|e| e.to_string())?;
            // A nudge is answered with a snapshot. No answer in time means the
            // socket is dead: fail the refresh and end Watch so the UI reconnects.
            let mut waiting: Vec<oneshot::Sender<Result<(), String>>> = Vec::new();
            let mut deadline = tokio::time::Instant::now();
            loop {
                let snapshot = tokio::select! {
                    frame = watch.next_snapshot() => {
                        let frame = frame.map_err(|e| e.to_string())?;
                        for reply in waiting.drain(..) { let _ = reply.send(Ok(())); }
                        frame
                    }
                    Some(reply) = refresh_requests.recv() => {
                        if let Err(e) = watch.nudge().await {
                            let e = e.to_string();
                            let _ = reply.send(Err(e.clone()));
                            return Err(e);
                        }
                        if waiting.is_empty() {
                            deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
                        }
                        waiting.push(reply);
                        continue;
                    }
                    _ = tokio::time::sleep_until(deadline), if !waiting.is_empty() => {
                        let e = "The computer stopped responding".to_string();
                        for reply in waiting.drain(..) { let _ = reply.send(Err(e.clone())); }
                        return Err(e);
                    }
                };
                #[cfg(any(target_os = "ios", target_os = "android"))]
                phone_refresh::foreground(&host, &snapshot);
                #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
                if active.connections.lock().unwrap().dock.adopt(generation, &snapshot) {
                    attention::refresh(&_app);
                }
                snapshots.send(snapshot)
                    .map_err(|e| e.to_string())?;
            }
        } => result
    };
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    if active.connections.lock().unwrap().dock.disconnected(generation) {
        attention::refresh(&_app);
    }
    result
}

#[tauri::command]
async fn conversation(
    host: String,
    id: String,
    frames: Channel<serde_json::Value>,
    active: State<'_, ActiveComputer>,
) -> Result<(), String> {
    let (handle, cancelled, _done) = StreamHandle::new();
    {
        let mut connections = active.connections.lock().unwrap();
        connections.check_host(&host)?;
        // Replacing the handle drops its cancel sender, which ends the old chat.
        connections.chat.replace(handle);
    }
    tokio::select! {
        biased;
        _ = cancelled => Ok(()),
        result = async {
            let mut chat = endpoint(&host)?.conversation(&id).await.map_err(|e| e.to_string())?;
            loop {
                let frame = chat.next_frame().await.map_err(|e| e.to_string())?;
                frames.send(frame).map_err(|e| e.to_string())?;
            }
        } => result
    }
}

#[tauri::command]
fn conversation_stop(active: State<'_, ActiveComputer>) {
    if let Some(chat) = active.connections.lock().unwrap().chat.take() {
        drop(chat.stop());
    }
}

enum Input {
    Keys { generation: u32, data: Vec<u8> },
    Size(u16, u16),
}

struct PaneHandle {
    #[cfg(any(target_os = "ios", target_os = "macos", target_os = "windows", target_os = "linux"))]
    session: String,
    input: mpsc::Sender<Input>,
    stream: StreamHandle,
}

#[derive(serde::Deserialize)]
struct AttachRequest {
    host: String,
    id: String,
    instance: String,
    cols: u16,
    rows: u16,
    native: bool,
}

#[tauri::command]
async fn attach(
    request: AttachRequest,
    bytes: Channel<Response>,
    reconnected: Channel<u32>,
    stream_notice: Channel<String>,
    window: tauri::WebviewWindow,
    active: State<'_, ActiveComputer>,
) -> Result<(), String> {
    let AttachRequest {
        host,
        id,
        instance,
        mut cols,
        mut rows,
        native,
    } = request;
    let endpoint = endpoint(&host)?;
    let (tx, mut rx) = mpsc::channel(64);
    let (stream, cancelled, _done) = StreamHandle::new();
    {
        let mut connections = active.connections.lock().unwrap();
        connections.check_host(&host)?;
        connections
            .panes
            .insert(instance.clone(), PaneHandle {
                #[cfg(any(target_os = "ios", target_os = "macos", target_os = "windows", target_os = "linux"))]
                session: id.clone(),
                input: tx,
                stream,
            });
    }
    let drive = async {
        let mut buffer = vec![0; 16384];
        let output = async |data: &[u8]| -> Result<(), String> {
            if !native {
                return bytes
                    .send(Response::new(data.to_vec()))
                    .map_err(|e| e.to_string());
            }
            #[cfg(any(target_os = "ios", all(target_os = "macos", feature = "ghostty-trial")))]
            return ghostty::write(&window, &instance, data).await;
            #[cfg(not(any(target_os = "ios", all(target_os = "macos", feature = "ghostty-trial"))))]
            {
                let _ = &window;
                Err("Ghostty is unavailable".into())
            }
        };
        // A session on this computer attaches through its own tmux client. When that cannot open
        // (no tmux target, tmux missing), it falls back to the core's stream below, like a
        // remote session. MOOMUX_STREAM_LOCAL forces the stream: the Mac tests set it to
        // exercise that path against a local core.
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let local = if host.is_empty() && std::env::var_os("MOOMUX_STREAM_LOCAL").is_none() {
            let target = endpoint
                .sessions()
                .await
                .ok()
                .and_then(|sessions| sessions.into_iter().find(|s| s.id == id))
                .map(|s| s.tmux_session)
                .filter(|s| !s.is_empty());
            target.and_then(|target| match local_pty::Pane::open(&target, cols, rows) {
                Ok(pty) => Some(pty),
                Err(error) => {
                    eprintln!("Local tmux unavailable, using the core's stream: {error}");
                    None
                }
            })
        } else {
            None
        };
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        if let Some(pty) = local {
            loop {
                tokio::select! {
                    n = pty.read(&mut buffer) => {
                        let n = n.map_err(|e| e.to_string())?;
                        if n == 0 { return Err("Terminal disconnected.".into()); }
                        output(&buffer[..n]).await?;
                    }
                    input = rx.recv() => match input {
                        None => return Ok(()),
                        Some(Input::Keys { data, .. }) => pty.write(&data).await.map_err(|e| e.to_string())?,
                        Some(Input::Size(cols, rows)) => pty.resize(cols, rows).map_err(|e| e.to_string())?,
                    }
                }
            }
        }
        let mut generation = 0;
        let mut pane = endpoint
            .attach_existing(&id, cols, rows)
            .await
            .map_err(|e| e.to_string())?;
        loop {
            let (mut read, mut write) = tokio::io::split(pane.stream);
            loop {
                tokio::select! {
                    n = read.read(&mut buffer) => {
                        let n = match n {
                            Ok(n) if n > 0 => n,
                            _ => {
                                drop((read, write));
                                generation += 1;
                                // Retry with backoff until the core says the session is gone.
                                pane = endpoint
                                    .reattach(&id, cols, rows, moomux_client::reconnect_delay)
                                    .await
                                    .map_err(|e| e.to_string())?;
                                reconnected.send(generation).map_err(|e| e.to_string())?;
                                break;
                            }
                        };
                        output(&buffer[..n]).await?;
                    }
                    input = rx.recv() => match input {
                        None => return Ok(()),
                        Some(Input::Keys { generation: typed_on, data }) => {
                            if typed_on == generation {
                                write.write_all(&data).await.map_err(|e| e.to_string())?;
                            }
                        }
                        Some(Input::Size(new_cols, new_rows)) => {
                            if (cols, rows) == (new_cols, new_rows) { continue; }
                            if let Some(token) = &pane.resize_token {
                                if endpoint.resize(token, new_cols, new_rows).await.is_ok() {
                                    (cols, rows) = (new_cols, new_rows);
                                    continue;
                                }
                            }
                            // Keep the working stream until the core acknowledges a
                            // safe replacement. The size is recorded only once one succeeds.
                            match endpoint.attach_existing(&id, new_cols, new_rows).await {
                                Ok(next) => { (cols, rows) = (new_cols, new_rows); pane = next; break; }
                                Err(_) => {
                                    let message = "Terminal kept at its previous size. Detach and choose Attach terminal to resize manually.";
                                    stream_notice.send(message.to_string()).map_err(|e| e.to_string())?;
                                }
                            }
                        }
                    }
                }
            }
        }
    };
    let result = tokio::select! {
        biased;
        _ = cancelled => Ok(()),
        result = drive => result,
    };
    active.connections.lock().unwrap().panes.remove(&instance);
    result
}

#[tauri::command]
fn detach(instance: String, active: State<'_, ActiveComputer>) {
    if let Some(pane) = active.connections.lock().unwrap().panes.get_mut(&instance) {
        pane.stream.cancel.take();
    }
}

impl ActiveComputer {
    async fn send(&self, instance: String, input: Input) -> Result<(), String> {
        let sender = self
            .connections
            .lock()
            .unwrap()
            .panes
            .get(&instance)
            .map(|pane| pane.input.clone())
            .ok_or("Terminal is detached")?;
        sender
            .send(input)
            .await
            .map_err(|_| "Terminal is detached".into())
    }
}

#[tauri::command]
async fn keys(
    instance: String,
    data: Vec<u8>,
    generation: u32,
    active: State<'_, ActiveComputer>,
) -> Result<(), String> {
    active.send(instance, Input::Keys { generation, data }).await
}

#[tauri::command]
async fn resize(
    instance: String,
    cols: u16,
    rows: u16,
    active: State<'_, ActiveComputer>,
) -> Result<(), String> {
    active.send(instance, Input::Size(cols, rows)).await
}

#[derive(Default)]
struct PairingLinks(Mutex<Vec<String>>);

/// Whether an installed MergeRight app handles this session's PR (else ticket)
/// link; `open` also launches it. Only the local webview may ask.
#[cfg(target_os = "macos")]
#[tauri::command]
fn mergeright_link(
    window: tauri::WebviewWindow,
    pr: Option<String>,
    ticket: Option<String>,
    open: bool,
) -> Result<bool, String> {
    extern "C" {
        fn moomux_mergeright_link(
            pr: *const std::ffi::c_char,
            ticket: *const std::ffi::c_char,
            open: bool,
        ) -> bool;
    }
    crate::require_main_window(&window, "Only the local inspector can open MergeRight.")?;
    let c = |tag: Option<String>| tag.and_then(|t| std::ffi::CString::new(t).ok());
    let (pr, ticket) = (c(pr), c(ticket));
    let ptr = |t: &Option<std::ffi::CString>| t.as_ref().map_or(std::ptr::null(), |t| t.as_ptr());
    Ok(unsafe { moomux_mergeright_link(ptr(&pr), ptr(&ticket), open) })
}

/// Settings → Keyboard: Swift's "Open Keyboard settings".
#[cfg(target_os = "macos")]
#[tauri::command]
fn open_keyboard_settings(window: tauri::WebviewWindow) -> Result<(), String> {
    extern "C" {
        fn moomux_open_keyboard_settings() -> bool;
    }
    crate::require_main_window(&window, "Only the local settings can open System Settings.")?;
    if unsafe { moomux_open_keyboard_settings() } { Ok(()) } else { Err("Couldn’t open System Settings.".into()) }
}

/// Settings → Appearance: "system", "light" or "dark", for the native chrome. The page
/// sets its own color-scheme. Android's bars follow through MainActivity instead.
#[tauri::command]
fn set_appearance(_app: tauri::AppHandle, mode: String) {
    #[cfg(desktop)]
    _app.set_theme(match mode.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    });
    #[cfg(target_os = "ios")]
    {
        extern "C" {
            fn moomux_set_appearance(style: i32);
        }
        // UIUserInterfaceStyle: 0 follows the system, 1 light, 2 dark.
        let style = match mode.as_str() { "light" => 1, "dark" => 2, _ => 0 };
        unsafe { moomux_set_appearance(style) }
    }
    #[cfg(target_os = "android")]
    let _ = mode;
}

#[tauri::command]
fn take_pairing_links(links: State<'_, PairingLinks>) -> Vec<String> {
    std::mem::take(&mut *links.0.lock().unwrap())
}

#[cfg(target_os = "ios")]
fn on_ios_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    use tauri::Manager;
    let tauri::RunEvent::Opened { urls } = event else {
        return;
    };
    let links = app.state::<PairingLinks>();
    let mut pending = links.0.lock().unwrap();
    let before = pending.len();
    pending.extend(
        urls.into_iter()
            // The url crate keeps an opaque host's case; the UI's parser ignores it.
            .filter(|url| {
                url.scheme() == "moomux"
                    && url.host_str().is_some_and(|host| host.eq_ignore_ascii_case("connect"))
            })
            .map(String::from),
    );
    if before == pending.len() {
        return;
    }
    drop(pending);
    // A webview that hasn't installed its listener yet will drain on startup.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.dispatchEvent(new Event('moomux-pairing-ready'))");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Background refresh and needs-input notifications (phone_refresh.rs).
    #[cfg(any(target_os = "ios", target_os = "android"))]
    let builder = builder.append_invoke_initialization_script("window.moomuxPhoneRefresh = true;");
    #[cfg(desktop)]
    let builder = builder.append_invoke_initialization_script("window.moomuxDesktop = true;");
    #[cfg(target_os = "macos")]
    let builder = builder.append_invoke_initialization_script("window.moomuxNativeMacMenus = true;");
    // macOS sets this only inside the App Sandbox, i.e. the TestFlight/App Store build. The
    // sandbox cannot reach the core's Unix socket, so that build connects over TCP only.
    #[cfg(target_os = "macos")]
    let builder = if std::env::var_os("APP_SANDBOX_CONTAINER_ID").is_some() {
        builder.append_invoke_initialization_script("window.moomuxSandboxed = true;")
    } else {
        builder.append_invoke_initialization_script("window.moomuxLocalSocket = true;")
    };
    #[cfg(target_os = "linux")]
    let builder = builder.append_invoke_initialization_script("window.moomuxLocalSocket = true;");
    #[cfg(windows)]
    let builder = builder.append_invoke_initialization_script("window.moomuxWslCore = true;");
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(tauri_plugin_dialog::init());
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder.plugin(tauri_plugin_notification::init());
    #[cfg(all(target_os = "macos", debug_assertions, feature = "desktop-webdriver"))]
    let builder = match std::env::var("TAURI_WEBDRIVER_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
    {
        Some(port) => builder.plugin(tauri_plugin_wdio_webdriver::init_with_port(port)),
        None => builder,
    };
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    let builder = builder
        .manage(terminal_html::Documents::default())
        .register_uri_scheme_protocol("moomux-preview", terminal_html::serve);
    let app = builder
        .setup(|_app| {
            #[cfg(any(target_os = "ios", target_os = "android"))]
            phone_refresh::install(_app.handle());
            #[cfg(target_os = "ios")]
            {
                use tauri::Manager;
                extern "C" {
                    fn moomux_enable_phone_navigation(web: *mut std::ffi::c_void);
                    fn moomux_install_reduce_transparency(web: *mut std::ffi::c_void);
                }
                _app.get_webview_window("main").expect("main window").with_webview(|web| unsafe {
                    moomux_enable_phone_navigation(web.inner());
                    moomux_install_reduce_transparency(web.inner());
                })?;
            }
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            attention::install(_app.handle());
            #[cfg(target_os = "macos")]
            {
                use tauri::Manager;
                extern "C" {
                    fn moomux_install_terminal_drop(web: *mut std::ffi::c_void);
                    fn moomux_install_xterm_swipe(web: *mut std::ffi::c_void);
                    fn moomux_install_session_menu(web: *mut std::ffi::c_void);
                    fn moomux_install_window_frame(window: *mut std::ffi::c_void);
                    fn moomux_install_reduce_transparency(web: *mut std::ffi::c_void);
                }
                let window = _app.get_webview_window("main").expect("main window");
                unsafe { moomux_install_window_frame(window.ns_window()?) };
                window.with_webview(|web| unsafe {
                    moomux_install_terminal_drop(web.inner().cast());
                    moomux_install_xterm_swipe(web.inner().cast());
                    moomux_install_session_menu(web.inner().cast());
                    moomux_install_reduce_transparency(web.inner().cast());
                })?;
            }
            #[cfg(any(target_os = "ios", all(target_os = "macos", feature = "ghostty-trial")))]
            {
                use tauri::Manager;
                ghostty::install(&_app.get_webview_window("main").expect("main window"))?;
            }
            Ok(())
        })
        .manage(ActiveComputer::default())
        .manage(PairingLinks::default())
        .invoke_handler({
            let handle: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            set_appearance,
            #[cfg(any(target_os = "ios", target_os = "macos"))]
            swift_defaults::swift_defaults,
            #[cfg(any(target_os = "ios", target_os = "macos", target_os = "linux", target_os = "windows"))]
            clipboard::write_clipboard,
            #[cfg(target_os = "ios")]
            haptic::haptic,
            #[cfg(target_os = "macos")]
            mac_fonts::list_font_families,
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            desktop_fonts::list_font_families,
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            project_folder::choose_project_folder,
            #[cfg(target_os = "linux")]
            linux_drop::read_dropped_file,
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            attention::set_waiting_menu_emoji,
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            attention::set_waiting_selection,
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            mac_diff_tool::open_local_diff_tool,
            #[cfg(any(target_os = "macos", target_os = "linux", windows))]
            mac_terminal_link::open_mac_terminal_binary,
            #[cfg(target_os = "macos")]
            mac_terminal_link::open_mac_terminal_url,
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            mac_terminal_link::reveal_mac_terminal_file,
            #[cfg(any(target_os = "linux", windows))]
            desktop_mergeright::mergeright_installed,
            #[cfg(target_os = "macos")]
            inspector_tag::open_inspector_tag,
            #[cfg(target_os = "macos")]
            mergeright_link,
            #[cfg(target_os = "macos")]
            open_keyboard_settings,
            #[cfg(target_os = "ios")]
            pairing_scanner::scan_pairing_qr,
            #[cfg(any(target_os = "ios", target_os = "android"))]
            phone_refresh::sync_phone_refresh_hosts,
            #[cfg(any(target_os = "ios", target_os = "android"))]
            phone_refresh::phone_notice_route,
            #[cfg(any(target_os = "ios", target_os = "android"))]
            phone_refresh::claim_phone_notice,
            #[cfg(any(target_os = "ios", target_os = "android"))]
            phone_refresh::set_phone_visible,
            #[cfg(target_os = "ios")]
            phone_terminal_link::phone_terminal_link,
            #[cfg(not(target_os = "android"))]
            terminal_html::open_terminal_html,
            #[cfg(target_os = "ios")]
            phone_browser::phone_browser,
            #[cfg(any(target_os = "ios", target_os = "macos"))]
            phone_browser::sweep_phone_browsers,
            #[cfg(target_os = "macos")]
            phone_browser::mac_browser,
            #[cfg(any(target_os = "linux", windows))]
            desktop_browser::sweep_phone_browsers,
            #[cfg(any(target_os = "linux", windows))]
            desktop_browser::mac_browser,
            #[cfg(target_os = "ios")]
            phone_terminal_link::phone_merge_target,
            take_pairing_links,
            watch,
            refresh_watch,
            conversation,
            conversation_stop,
            switch_computer,
            attach,
            detach,
            keys,
            resize,
            #[cfg(all(unix, not(any(target_os = "ios", target_os = "android"))))]
            desktop_changes::local_changes,
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "linux", windows))]
            open_url::open_external_url,
            session_action
            ];
            move |invoke| {
                #[cfg(not(any(target_os = "ios", target_os = "android")))]
                if invoke.message.webview().label().starts_with(terminal_html::WINDOW_PREFIX) {
                    invoke.resolver.reject("Interactive previews cannot call native commands.");
                    return true;
                }
                handle(invoke)
            }
        })
        .build(tauri::generate_context!())
        .expect("could not run Moomux");
    #[cfg(target_os = "ios")]
    app.run(on_ios_event);
    #[cfg(not(target_os = "ios"))]
    app.run(|_, _| {});
}

#[cfg(test)]
mod origin_tests {
    #[test]
    fn only_the_bundled_page_counts_as_the_main_window() {
        let ok = |url: &str| super::bundled_origin(&url.parse().unwrap());
        assert!(ok("tauri://localhost/index.html"));
        assert!(ok("http://tauri.localhost/"));
        assert!(ok("https://tauri.localhost/index.html"));
        assert!(!ok("http://tauri.localhost:8080/"));
        assert!(!ok("https://example.com/"));
        assert!(!ok("http://localhost/"));
        assert!(!ok("https://tauri.localhost.example.com/"));
    }
}
