//! Windows and Ubuntu: Ctrl-click on an image or PDF path in the terminal. The core sends the
//! bytes; a private temporary copy with a safe name and a known extension opens in the system's
//! default app. Same rules as the Mac's `MoomuxPreviewCopy` (phone_preview_file.m).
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

/// The last component of the core's name, limited to letters, digits and `-_ .`, with the
/// extension forced to `ext`. No separator, drive colon or control character can survive.
fn safe_name(name: &str, ext: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or("");
    let base: String = last
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || "-_ .".contains(c) { c } else { '_' })
        .take(96)
        .collect();
    // Windows drops trailing dots and spaces; a bare dot name is no name.
    let base = base.trim_matches([' ', '.']);
    let base = if base.is_empty() { "file" } else { base };
    let has_ext = base.rsplit_once('.').is_some_and(|(_, e)| e.eq_ignore_ascii_case(ext));
    if has_ext {
        base.to_owned()
    } else {
        format!("{base}.{ext}")
    }
}

#[cfg(any(target_os = "linux", windows))]
pub fn open_copy(name: &str, data: &str) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "Invalid file data.")?;
    let ext = extension(&bytes).ok_or("Could not open this file type.")?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("moomux-copy-{}-{nanos}", std::process::id()));
    std::fs::create_dir(&dir).map_err(|e| format!("Could not save a copy: {e}"))?;
    let path = dir.join(safe_name(name, ext));
    std::fs::write(&path, bytes).map_err(|e| format!("Could not save a copy: {e}"))?;
    crate::open_url::launch(path.to_str().ok_or("Invalid file path.")?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_have_no_separators_controls_or_foreign_extensions() {
        assert_eq!(safe_name("/synthetic/unsafe.command", "png"), "unsafe.command.png");
        assert_eq!(safe_name("..\\..\\evil\\a:b.PNG", "png"), "a_b.PNG");
        assert_eq!(safe_name("x\n\u{1b}[0m\0.pdf", "pdf"), "x___0m_.pdf");
        assert_eq!(safe_name("..", "gif"), "file.gif");
        assert_eq!(safe_name("dir/", "jpg"), "file.jpg");
        let long = safe_name(&"a".repeat(500), "png");
        assert_eq!(long.len(), 96 + 4);
        for name in [long, safe_name("a/b\\c:d*e\u{7f}\u{202e}", "png")] {
            assert!(!name.contains(['/', '\\', ':']) && !name.chars().any(char::is_control));
        }
    }

    #[test]
    fn only_images_and_pdf_open() {
        assert_eq!(extension(b"\x89PNG\r\n\x1a\nrest"), Some("png"));
        assert_eq!(extension(b"\xff\xd8\xff\xe0"), Some("jpg"));
        assert_eq!(extension(b"GIF89a.."), Some("gif"));
        assert_eq!(extension(b"%PDF-1.7"), Some("pdf"));
        assert_eq!(extension(b"MZ\x90\0"), None);
        assert_eq!(extension(b""), None);
    }
}
