use serde::Deserialize;
use std::ffi::{c_char, c_void, CString};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase", deny_unknown_fields)]
pub enum Destination {
    Web { url: String },
    File { name: String, data: String },
}

extern "C" {
    fn moomux_phone_link(
        controller: *mut c_void,
        webview: *mut c_void,
        name_or_url: *const c_char,
        base64: *const c_char,
        merge_right: bool,
    ) -> bool;
    fn moomux_phone_can_merge(url: *const c_char) -> bool;
}

pub(super) fn check_origin(window: &tauri::WebviewWindow) -> Result<(), String> {
    let origin = window.url().map_err(|e| e.to_string())?;
    if window.label() != "main"
        || origin.scheme() != "tauri"
        || origin.host_str() != Some("localhost")
    {
        return Err("Only the local phone pane can open terminal links.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn phone_merge_target(
    window: tauri::WebviewWindow,
    pr: Option<String>,
    ticket: Option<String>,
) -> Result<Option<String>, String> {
    check_origin(&window)?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |_| {
            let target = [pr, ticket].into_iter().flatten().find(|tag| {
                crate::web_url::web_url(tag)
                    .and_then(|url| CString::new(url.as_str()).ok())
                    .is_some_and(|url| unsafe { moomux_phone_can_merge(url.as_ptr()) })
            });
            let _ = sender.send(target);
        })
        .map_err(|e| e.to_string())?;
    receiver.await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn phone_terminal_link(
    window: tauri::WebviewWindow,
    destination: Destination,
    merge_right: Option<bool>,
) -> Result<(), String> {
    check_origin(&window)?;
    let (name, data) = match destination {
        Destination::Web { url } => {
            let url = crate::web_url::web_url(&url).ok_or("Expected an HTTP or HTTPS URL.")?;
            (url.to_string(), None)
        }
        Destination::File { name, data } => {
            if name.len() > 1024 || data.len() > (8 * 1024 * 1024usize).div_ceil(3) * 4 {
                return Err("Preview exceeds the 8 MiB file or filename limit.".into());
            }
            (
                name,
                Some(CString::new(data).map_err(|_| "Invalid preview data.")?),
            )
        }
    };
    let name = CString::new(name).map_err(|_| "Invalid link or filename.")?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |view| {
            let ok = unsafe {
                moomux_phone_link(
                    view.view_controller(),
                    view.inner(),
                    name.as_ptr(),
                    data.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
                    merge_right.unwrap_or(false),
                )
            };
            let _ = sender.send(ok);
        })
        .map_err(|e| e.to_string())?;
    if receiver.await.unwrap_or(false) {
        Ok(())
    } else {
        Err("Unable to open this link or preview this file type.".into())
    }
}
