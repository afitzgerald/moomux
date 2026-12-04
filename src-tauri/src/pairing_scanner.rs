use std::ffi::c_void;
use tokio::sync::oneshot;

type ScanResult = Result<Option<String>, String>;

extern "C" {
    fn moomux_scan_pairing_qr(
        controller: *mut c_void,
        context: *mut c_void,
        reply: extern "C" fn(*mut c_void, *const u8, usize, bool),
    );
}

extern "C" fn reply(context: *mut c_void, bytes: *const u8, len: usize, failed: bool) {
    // Swift consumes this callback exactly once, including for cancellation.
    let sender = unsafe { Box::from_raw(context.cast::<oneshot::Sender<ScanResult>>()) };
    let result = if bytes.is_null() {
        Ok(None)
    } else {
        // Swift lends valid UTF-8 for this call. Copy by length: QR strings
        // can contain embedded NULs and must reach the parser unchanged.
        let text = unsafe { std::slice::from_raw_parts(bytes, len) };
        let value = String::from_utf8_lossy(text).into_owned();
        if failed {
            Err(value)
        } else {
            Ok(Some(value))
        }
    };
    let _ = sender.send(result);
}

#[tauri::command]
pub async fn scan_pairing_qr(window: tauri::WebviewWindow) -> ScanResult {
    let (sender, receiver) = oneshot::channel();
    window
        .with_webview(move |view| unsafe {
            moomux_scan_pairing_qr(
                view.view_controller(),
                Box::into_raw(Box::new(sender)).cast(),
                reply,
            )
        })
        .map_err(|e| e.to_string())?;
    receiver
        .await
        .map_err(|_| "The scanner closed unexpectedly.".to_string())?
}
