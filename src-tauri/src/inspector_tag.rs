use std::ffi::{c_char, c_void, CString};
use tauri::WebviewWindow;
use crate::web_url::web_url;

extern "C" {
    fn moomux_show_inspector_tag(
        parent: *mut c_void,
        url: *const c_char,
        merge_right: bool,
    ) -> bool;
}

#[tauri::command]
pub async fn open_inspector_tag(
    window: WebviewWindow,
    url: String,
    merge_right: Option<bool>,
) -> Result<(), String> {
    let origin = window.url().map_err(|e| e.to_string())?;
    if window.label() != "main"
        || origin.scheme() != "tauri"
        || origin.host_str() != Some("localhost")
    {
        return Err("Only the local inspector can open tags.".into());
    }
    let url = web_url(&url).ok_or("Expected an absolute HTTP or HTTPS tag URL.")?;
    let text = CString::new(url.as_str()).map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |parent| {
            // Tauri runs this on AppKit's main thread; the sheet copies the URL.
            let shown = unsafe {
                moomux_show_inspector_tag(
                    parent.inner().cast(),
                    text.as_ptr(),
                    merge_right.unwrap_or(false),
                )
            };
            let _ = tx.send(shown);
        })
        .map_err(|e| e.to_string())?;
    if rx.await.unwrap_or(false) {
        Ok(())
    } else {
        Err("Could not present the tag sheet. Close any open sheet and retry.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tag_urls_are_absolute_web_destinations() {
        for invalid in [
            "T-17",
            "file:///tmp/x",
            "javascript:alert(1)",
            "ssh://host",
            "https:///evil",
            "https://a\\b",
            "http://u:p@example.test",
            "//example.test",
            "https://a\n.test",
        ] {
            assert!(web_url(invalid).is_none(), "{invalid}");
        }
        assert!(web_url("HTTPS://example.test/pr/1?a=b#c").is_some());
    }
}
