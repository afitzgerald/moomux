//! What every session browser shares: the iPhone and the Mac (phone_browser.rs), Windows and
//! Ubuntu (desktop_browser.rs). Each computer's sessions are keyed by `computer_key`.
use tauri::Url;

pub const REFUSAL: &str = "Only the app window can open the session browser.";

/// One computer: `[hostname]:ipc_port`, the hostname lowercased.
pub fn computer_key(hostname: &str, ipc_port: u16) -> String {
    format!("[{}]:{}", hostname.to_lowercase(), ipc_port)
}

pub fn web_url(url: Option<String>) -> Result<Option<Url>, String> {
    url.map(|s| crate::web_url::web_url(&s).ok_or_else(|| "Expected an HTTP or HTTPS URL.".to_owned()))
        .transpose()
}

/// The desktops' pane lookup, as (hostname, IPC port, session). Look up the opaque instance
/// when the click arrives; a delayed click must not borrow the next pane's session or computer.
/// The iPhone looks it up at presentation time instead (phone_browser.rs).
#[cfg(not(target_os = "ios"))]
pub fn pane_computer(window: &tauri::WebviewWindow, instance: &str) -> Result<(String, u16, String), String> {
    use crate::{tcp_address, ActiveComputer};
    use tauri::Manager;
    let active = window.state::<ActiveComputer>();
    let connections = active.connections.lock().unwrap();
    let pane = connections.panes.get(instance).ok_or("Terminal has closed.")?;
    let host = connections.host.as_deref().ok_or("Local dev servers open in your browser.")?;
    let (hostname, ipc_port) = tcp_address(host)?;
    Ok((hostname, ipc_port, pane.session.clone()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_computer_key_ignores_hostname_case() {
        assert_eq!(super::computer_key("Studio.Local", 45876), "[studio.local]:45876");
        assert_eq!(super::computer_key("::1", 7000), "[::1]:7000");
    }
}
