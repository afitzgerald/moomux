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
