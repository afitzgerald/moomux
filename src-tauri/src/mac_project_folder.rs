use std::ffi::{c_char, c_void, CStr};
use tauri::{State, WebviewWindow};
use tokio::sync::oneshot;

type Selection = Result<Option<String>, String>;

extern "C" {
    fn moomux_choose_project_folder(
        webview: *mut c_void,
        context: *mut c_void,
        reply: extern "C" fn(*mut c_void, *const c_char, bool),
    );
}

extern "C" fn reply(context: *mut c_void, path: *const c_char, presented: bool) {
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

#[tauri::command]
pub async fn choose_project_folder(
    window: WebviewWindow,
    active: State<'_, super::ActiveComputer>,
) -> Selection {
    let origin = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main"
        || origin.scheme() != "tauri"
        || origin.host_str() != Some("localhost")
        || active.connections.lock().unwrap().host.as_deref() != Some("")
    {
        return Err("Choose is available only for projects on this Mac.".into());
    }
    let (sender, receiver) = oneshot::channel();
    window
        .with_webview(move |web| unsafe {
            moomux_choose_project_folder(
                web.inner().cast(),
                Box::into_raw(Box::new(sender)).cast(),
                reply,
            )
        })
        .map_err(|error| error.to_string())?;
    receiver.await.map_err(|_| "The folder picker closed unexpectedly.".to_string())?
}
