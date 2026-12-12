const REFUSAL: &str = "Only the local terminal can open interactive previews.";
#[cfg(not(target_os = "ios"))]
pub(crate) const WINDOW_PREFIX: &str = "terminal-html-preview-";

#[tauri::command]
pub async fn open_terminal_html(
    window: tauri::WebviewWindow,
    name: String,
    html: String,
) -> Result<(), String> {
    crate::require_main_window(&window, REFUSAL)?;
    if name.len() > 1024 || html.len() > 8 * 1024 * 1024 + 512 || html.contains('\0') {
        return Err("The HTML preview exceeds its file or filename limit.".into());
    }
    open(window, name, html).await
}

#[cfg(target_os = "ios")]
async fn open(window: tauri::WebviewWindow, name: String, html: String) -> Result<(), String> {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn moomux_phone_html(
            controller: *mut c_void,
            webview: *mut c_void,
            name: *const c_char,
            html: *const c_char,
        ) -> bool;
    }
    let name = CString::new(name).map_err(|_| "Invalid preview filename.")?;
    let html = CString::new(html).map_err(|_| "Invalid preview contents.")?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |view| {
            let opened = unsafe {
                moomux_phone_html(
                    view.view_controller(),
                    view.inner(),
                    name.as_ptr(),
                    html.as_ptr(),
                )
            };
            let _ = sender.send(opened);
        })
        .map_err(|error| error.to_string())?;
    if receiver.await.unwrap_or(false) {
        Ok(())
    } else {
        Err("Unable to open the interactive preview.".into())
    }
}

#[cfg(not(target_os = "ios"))]
#[derive(Default)]
pub struct Documents(std::sync::Mutex<std::collections::HashMap<String, String>>);

#[cfg(not(target_os = "ios"))]
pub fn serve(
    context: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    use tauri::{http::Response, Manager};
    let label = context.webview_label();
    if label.starts_with(WINDOW_PREFIX)
        && request.method() == tauri::http::Method::GET
        && request.uri().path() == "/"
        && request.uri().query().is_none()
    {
        let documents = context.app_handle().state::<Documents>();
        let documents = documents.0.lock().unwrap();
        if let Some(html) = documents.get(label) {
            return Response::builder()
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Cache-Control", "no-store")
                .header("Content-Security-Policy",
                    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts")
                .body(html.as_bytes().to_vec())
                .unwrap();
        }
    }
    Response::builder().status(404).body(Vec::new()).unwrap()
}

#[cfg(not(target_os = "ios"))]
async fn open(window: tauri::WebviewWindow, name: String, html: String) -> Result<(), String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

    static NEXT: AtomicU64 = AtomicU64::new(0);
    let app = window.app_handle();
    let label = format!("{WINDOW_PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let address = if cfg!(windows) {
        "http://moomux-preview.localhost/"
    } else {
        "moomux-preview://localhost/"
    };
    let url = Url::parse(address).expect("preview protocol URL");
    let allowed = url.clone();
    let close = url.join("close").expect("preview close URL");
    let preview_app = app.clone();
    let preview_label = label.clone();
    let documents = app.state::<Documents>();
    documents.0.lock().unwrap().insert(label.clone(), html);
    let result = WebviewWindowBuilder::new(app, &label, WebviewUrl::CustomProtocol(url))
        .title(name)
        .inner_size(940.0, 680.0)
        .incognito(true)
        .disable_drag_drop_handler()
        .initialization_script(include_str!("terminal-preview-keys.js"))
        .on_navigation(move |url| {
            // The only action a preview document can request is closing its own window.
            if *url == close {
                if let Some(preview) = preview_app.get_webview_window(&preview_label) {
                    let _ = preview.close();
                }
            }
            *url == allowed
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build();
    match result {
        Ok(preview) => {
            let app = app.clone();
            preview.on_window_event(move |event| {
                if matches!(event, WindowEvent::Destroyed) {
                    app.state::<Documents>().0.lock().unwrap().remove(&label);
                }
            });
            Ok(())
        }
        Err(error) => {
            documents.0.lock().unwrap().remove(&label);
            Err(error.to_string())
        }
    }
}
