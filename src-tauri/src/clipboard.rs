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
