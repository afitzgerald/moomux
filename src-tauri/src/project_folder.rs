//! Settings → Projects → Choose, for a project on this computer only. The Mac shows an AppKit
//! sheet (mac_project_folder.m); Ubuntu uses the dialog plugin's folder picker.
use tauri::{State, WebviewWindow};
use tokio::sync::oneshot;

type Selection = Result<Option<String>, String>;

#[cfg(target_os = "macos")]
mod mac {
    use super::Selection;
    use std::ffi::{c_char, c_void, CStr};
    use tokio::sync::oneshot;

    extern "C" {
        pub fn moomux_choose_project_folder(
            webview: *mut c_void,
            context: *mut c_void,
            reply: extern "C" fn(*mut c_void, *const c_char, bool),
        );
    }

    pub extern "C" fn reply(context: *mut c_void, path: *const c_char, presented: bool) {
        let sender = unsafe { Box::from_raw(context.cast::<oneshot::Sender<Selection>>()) };
        let result = if !presented {
            Err("Could not open the folder picker.".into())
        } else if path.is_null() {
            Ok(None)
        } else {
            let text = unsafe { CStr::from_ptr(path) };
            text.to_str()
                .map(|value| Some(value.to_owned()))
                .map_err(|_| "The folder path is not UTF-8.".into())
        };
        let _ = sender.send(result);
    }
}

#[tauri::command]
pub async fn choose_project_folder(
    window: WebviewWindow,
    active: State<'_, super::ActiveComputer>,
) -> Selection {
    #[cfg(target_os = "macos")]
    let refusal = "Choose is available only for projects on this Mac.";
    #[cfg(target_os = "linux")]
    let refusal = "Choose is available only for projects on this computer.";
    crate::require_main_window(&window, refusal)?;
    if active.connections.lock().unwrap().host.as_deref() != Some("") {
        return Err(refusal.into());
    }
    let (sender, receiver) = oneshot::channel::<Selection>();
    #[cfg(target_os = "macos")]
    window
        .with_webview(move |web| unsafe {
            mac::moomux_choose_project_folder(
                web.inner().cast(),
                Box::into_raw(Box::new(sender)).cast(),
                mac::reply,
            )
        })
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        use tauri_plugin_dialog::DialogExt;
        window.app_handle().dialog().file().pick_folder(move |path| {
            let selection = path
                .map(|path| {
                    path.into_path()
                        .map(|path| path.to_string_lossy().into_owned())
                        .map_err(|error| error.to_string())
                })
                .transpose();
            let _ = sender.send(selection);
        });
    }
    receiver.await.map_err(|_| "The folder picker closed unexpectedly.".to_string())?
}
