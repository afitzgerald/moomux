/// Puts plain text on the system clipboard. WebKit refuses navigator.clipboard
/// writes that no user gesture started, such as an OSC 52 copy from a terminal.
#[cfg(any(target_os = "ios", target_os = "macos"))]
#[tauri::command]
pub fn write_clipboard(text: String) -> Result<(), String> {
    extern "C" {
        fn moomux_write_clipboard(text: *const std::ffi::c_char);
    }
    let text = std::ffi::CString::new(text).map_err(|_| "Text contains a NUL byte".to_string())?;
    unsafe { moomux_write_clipboard(text.as_ptr()) };
    Ok(())
}

/// WebKitGTK refuses the same writes. A sync command already runs on the main
/// thread, where GTK's clipboard lives.
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn write_clipboard(text: String) {
    gtk::Clipboard::get(&gtk::gdk::Atom::intern("CLIPBOARD")).set_text(&text);
}

/// OSC 52 does not start with a user gesture, so use the Windows clipboard
/// directly instead of depending on WebView2's clipboard permission.
#[cfg(target_os = "windows")]
#[tauri::command]
pub fn write_clipboard(window: tauri::WebviewWindow, text: String) -> Result<(), String> {
    if text.contains('\0') {
        return Err("Text contains a NUL byte".into());
    }
    let owner = window.hwnd().map_err(|error| error.to_string())?.0;
    let _clipboard = clipboard_win::Clipboard::new_attempts_for(owner.cast(), 10)
        .map_err(|error| error.to_string())?;
    clipboard_win::set(clipboard_win::Unicode, text.as_str()).map_err(|error| error.to_string())
}
