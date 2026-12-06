//! The web links the app opens from a terminal or a session browser, on every platform:
//! http or https, a host, and no user name, password, whitespace or backslash.
use tauri::Url;

pub fn web_url(input: &str) -> Option<Url> {
    if input
        .chars()
        .any(|ch| ch.is_whitespace() || ch.is_control() || ch == '\\')
    {
        return None;
    }
    let (scheme, rest) = input.split_once("://")?;
    if !["http", "https"]
        .iter()
        .any(|s| scheme.eq_ignore_ascii_case(s))
        || rest.is_empty()
        || rest.starts_with(['/', '?', '#'])
    {
        return None;
    }
    Url::parse(input)
        .ok()
        .filter(|url| url.has_host() && url.username().is_empty() && url.password().is_none())
}

/// For `TerminalPreview.webUrl` in MainActivity.kt: the checked URL, or null.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_app_moomux_Moomux_TerminalPreview_webUrl(
    mut env: jni::JNIEnv,
    _: jni::objects::JClass,
    url: jni::objects::JString,
) -> jni::sys::jstring {
    let Some(url) = env.get_string(&url).ok().map(String::from).and_then(|url| web_url(&url)) else {
        return std::ptr::null_mut();
    };
    env.new_string(url.as_str()).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
}

#[cfg(test)]
mod tests {
    use super::web_url;

    #[test]
    fn only_plain_http_and_https_links_open() {
        assert_eq!(web_url("https://example.test/a?b#c").unwrap().as_str(), "https://example.test/a?b#c");
        assert_eq!(web_url("HTTP://Example.test").unwrap().as_str(), "http://example.test/");
        for refused in [
            "", "example.test", "ftp://example.test", "javascript:alert(1)", "file:///etc/hosts",
            "https://", "https:///path", "https://user@example.test", "https://user:pw@example.test",
            "https://example.test/a b", "https://example.test\\evil", "https://exa\nmple.test",
            "mergeright://open?url=x",
        ] {
            assert!(web_url(refused).is_none(), "{refused:?}");
        }
    }
}
