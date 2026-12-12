//! Windows and Ubuntu: Ctrl-click on an image or PDF path in the terminal. The core sends the
//! bytes; a private temporary copy with a safe name and a known extension opens in the system's
//! default app. Every platform names the copy with safe_name.rs.
// On the Mac only the pure rules compile, for their tests.
#![cfg_attr(not(any(target_os = "linux", windows)), allow(dead_code))]

/// The extension for the formats that open: images and PDF, by magic bytes. Anything else
/// (text opens in the file preview instead) is refused, so no executable name ever opens.
fn extension(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => Some("png"),
        [0xff, 0xd8, 0xff, ..] => Some("jpg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("gif"),
        [b'%', b'P', b'D', b'F', b'-', ..] => Some("pdf"),
        _ => None,
    }
}

/// Text opens only when the reader asks for it, and always as an inert .txt copy.
fn text_extension(bytes: &[u8]) -> Option<&'static str> {
    (!bytes.contains(&0) && std::str::from_utf8(bytes).is_ok()).then_some("txt")
}

#[cfg(any(target_os = "linux", windows))]
pub fn open_copy(name: &str, data: &str, text: bool) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "Invalid file data.")?;
    let ext = if text { text_extension(&bytes) } else { extension(&bytes) }.ok_or("Could not open this file type.")?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("moomux-copy-{}-{nanos}", std::process::id()));
    std::fs::create_dir(&dir).map_err(|e| format!("Could not save a copy: {e}"))?;
    let path = dir.join(crate::safe_name::safe_name(name, ext));
    std::fs::write(&path, bytes).map_err(|e| format!("Could not save a copy: {e}"))?;
    crate::open_url::launch(path.to_str().ok_or("Invalid file path.")?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_images_and_pdf_open() {
        assert_eq!(extension(b"\x89PNG\r\n\x1a\nrest"), Some("png"));
        assert_eq!(extension(b"\xff\xd8\xff\xe0"), Some("jpg"));
        assert_eq!(extension(b"GIF89a.."), Some("gif"));
        assert_eq!(extension(b"%PDF-1.7"), Some("pdf"));
        assert_eq!(extension(b"MZ\x90\0"), None);
        assert_eq!(extension(b""), None);
        assert_eq!(text_extension(b"a,b\n"), Some("txt"));
        assert_eq!(text_extension(b"\0ELF"), None);
        assert_eq!(text_extension(b"\xff"), None);
    }
}
