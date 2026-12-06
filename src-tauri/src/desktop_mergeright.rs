//! Windows and Ubuntu: is MergeRight installed? It registers a `mergeright:` URL handler, so
//! the answer is whether the system knows one. The page builds the link and opens it through
//! `open_external_url` (open_url.rs).

/// The only non-web link `open_external_url` launches: `mergeright://open?url=…`.
pub fn is_open_link(link: &str) -> bool {
    !link.chars().any(|ch| ch.is_whitespace() || ch.is_control() || ch == '\\')
        && tauri::Url::parse(link).is_ok_and(|url| {
            url.scheme() == "mergeright" && url.host_str() == Some("open") && url.query().is_some()
        })
}

#[cfg(any(target_os = "linux", windows))]
fn handler_registered() -> bool {
    #[cfg(windows)]
    let output = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("reg")
            .args(["query", r"HKEY_CLASSES_ROOT\mergeright", "/v", "URL Protocol"])
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW: no console flash from the GUI app.
            .output()
            .map(|o| o.status.success())
    };
    #[cfg(not(windows))]
    let output = std::process::Command::new("xdg-mime")
        .args(["query", "default", "x-scheme-handler/mergeright"])
        .output()
        .map(|o| o.status.success() && !String::from_utf8_lossy(&o.stdout).trim().is_empty());
    output.unwrap_or(false)
}

#[cfg(any(target_os = "linux", windows))]
#[tauri::command]
pub async fn mergeright_installed(window: tauri::WebviewWindow) -> Result<bool, String> {
    crate::require_main_window(&window, "Only the app can look for MergeRight.")?;
    tauri::async_runtime::spawn_blocking(handler_registered)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::is_open_link;

    #[test]
    fn only_mergeright_open_links_launch() {
        assert!(is_open_link("mergeright://open?url=https%3A%2F%2Fgithub.com%2Fo%2Fr%2Fpull%2F7"));
        for bad in [
            "https://github.com/o/r/pull/7",
            "mergeright://other?url=x",
            "mergeright://open",
            "mergeright://open?url=a b",
            "mergeright://open?url=a\nb",
            "file:///etc/passwd",
        ] {
            assert!(!is_open_link(bad), "{bad}");
        }
    }
}
