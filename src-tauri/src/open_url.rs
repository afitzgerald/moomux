//! `open_external_url`: open a web link in the system browser. One command on macOS, iOS,
//! Windows and Linux, each with its own native launcher; the page calls it through `openWeb`
//! in ui/app.js. Android has no Rust opener: its page sends links over the preview bridge.

#[tauri::command]
pub fn open_external_url(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    crate::require_main_window(&window, "Only the app can open links.")?;
    // Windows and Ubuntu also open the page's mergeright://open?url=… link (desktop_mergeright.rs).
    #[cfg(any(target_os = "linux", windows))]
    if crate::desktop_mergeright::is_open_link(&url) {
        return launch(&url);
    }
    let url = crate::web_url::web_url(&url).ok_or("Expected an HTTP or HTTPS URL.")?;
    open(&window, url.as_str())
}

// The Mac's terminal-link opener, without the MergeRight hand-off.
#[cfg(target_os = "macos")]
fn open(_: &tauri::WebviewWindow, url: &str) -> Result<(), String> {
    crate::mac_terminal_link::open_url(url, false)
}

#[cfg(target_os = "ios")]
fn open(window: &tauri::WebviewWindow, url: &str) -> Result<(), String> {
    extern "C" {
        fn moomux_open_external_url(url: *const std::ffi::c_char);
    }
    let url = std::ffi::CString::new(url).map_err(|e| e.to_string())?;
    // UIApplication.open must run on the main thread.
    window
        .run_on_main_thread(move || unsafe { moomux_open_external_url(url.as_ptr()) })
        .map_err(|e| e.to_string())
}

#[cfg(any(target_os = "linux", windows))]
fn open(_: &tauri::WebviewWindow, url: &str) -> Result<(), String> {
    launch(url)
}

// Also opens a folder on Linux (the terminal file "reveal"). The target is one argument, never
// a shell line, so `&` or quotes in it cannot run anything.
#[cfg(any(target_os = "linux", windows))]
pub fn launch(url: &str) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = {
        let mut command = std::process::Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", url]);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url);
        command
    };
    let mut child = command.spawn().map_err(|e| format!("Could not open the link: {e}"))?;
    // Reap the launcher so it does not linger as a zombie until the app exits.
    std::thread::spawn(move || child.wait());
    Ok(())
}
