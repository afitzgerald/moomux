//! Opens a web link in the default browser on Windows and Linux, as the Mac does through
//! `open_mac_terminal_url`. Without it, links in chat, ticket and PR fields, the terminal and
//! the update notice did nothing, or loaded inside the app's own webview.

use std::process::Command;

#[tauri::command]
pub fn open_external_url(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    crate::require_main_window(&window, "Only the app can open links.")?;
    let url = crate::web_url::web_url(&url).ok_or("Expected an HTTP or HTTPS URL.")?;
    // The URL is one argument, never a shell line, so `&` or quotes in it cannot run anything.
    #[cfg(windows)]
    let mut command = {
        let mut command = Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", url.as_str()]);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(url.as_str());
        command
    };
    let mut child = command.spawn().map_err(|e| format!("Could not open the link: {e}"))?;
    // Reap the launcher so it does not linger as a zombie until the app exits.
    std::thread::spawn(move || child.wait());
    Ok(())
}
