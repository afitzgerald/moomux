use std::ffi::{c_char, c_void, CStr};

extern "C" {
    fn moomux_swift_defaults() -> *mut c_char;
    fn free(pointer: *mut c_void);
}

/// JSON text of the previous Swift app's saved preferences, or None.
#[tauri::command]
pub fn swift_defaults() -> Option<String> {
    unsafe {
        let text = moomux_swift_defaults();
        if text.is_null() {
            return None;
        }
        let owned = CStr::from_ptr(text).to_str().ok().map(str::to_owned);
        free(text.cast());
        owned
    }
}
