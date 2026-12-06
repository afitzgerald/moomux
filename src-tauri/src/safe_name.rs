//! The file name of a private preview copy, on every platform: Windows and Ubuntu
//! (desktop_copy.rs), the Mac and the iPhone (phone_preview_file.m), and Android (MainActivity.kt).
//! The core's name is display text only. Nothing in it may pick a folder, hide a character or
//! reverse how the name reads (U+202E), so only `[A-Za-z0-9-_ .]` survives.

/// The last component of the core's name, limited to letters, digits and `-_ .` and to 96
/// characters, with the extension forced to `ext`. No separator, drive colon or control
/// character can survive.
pub fn safe_name(name: &str, ext: &str) -> String {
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

/// For `MoomuxPreviewCopy`: writes the safe name and a NUL into `out`. False if it does not fit.
#[cfg(any(target_os = "macos", target_os = "ios"))]
#[no_mangle]
pub unsafe extern "C" fn moomux_safe_file_name(
    name: *const std::ffi::c_char,
    ext: *const std::ffi::c_char,
    out: *mut std::ffi::c_char,
    len: usize,
) -> bool {
    use std::ffi::CStr;
    if name.is_null() || ext.is_null() || out.is_null() {
        return false;
    }
    let name = CStr::from_ptr(name).to_string_lossy();
    let ext = CStr::from_ptr(ext).to_string_lossy();
    let safe = safe_name(&name, &ext);
    if safe.len() >= len {
        return false;
    }
    std::ptr::copy_nonoverlapping(safe.as_ptr(), out.cast::<u8>(), safe.len());
    *out.add(safe.len()) = 0;
    true
}

/// For `TerminalPreview.safeName` in MainActivity.kt.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_app_moomux_Moomux_TerminalPreview_safeName(
    mut env: jni::JNIEnv,
    _: jni::objects::JClass,
    name: jni::objects::JString,
    ext: jni::objects::JString,
) -> jni::sys::jstring {
    let text = |env: &mut jni::JNIEnv, value: &jni::objects::JString| -> String {
        env.get_string(value).map(Into::into).unwrap_or_default()
    };
    let (name, ext) = (text(&mut env, &name), text(&mut env, &ext));
    env.new_string(safe_name(&name, &ext)).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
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
        assert_eq!(safe_name("", "pdf"), "file.pdf");
        let long = safe_name(&"a".repeat(500), "png");
        assert_eq!(long.len(), 96 + 4);
        for name in [long, safe_name("a/b\\c:d*e\u{7f}\u{202e}", "png")] {
            assert!(!name.contains(['/', '\\', ':']) && !name.chars().any(char::is_control));
        }
    }

    #[test]
    fn a_reversed_name_cannot_hide_its_extension() {
        // "report<U+202E>fdp.exe" would read as "reportexe.pdf".
        assert_eq!(safe_name("report\u{202e}fdp.exe", "pdf"), "report_fdp.exe.pdf");
        assert!(safe_name("\u{202e}\u{200f}\u{2066}x.pdf", "pdf").is_ascii());
    }

    #[test]
    fn the_name_is_cut_before_it_is_trimmed() {
        // 95 letters then a space: cut at 96 leaves the space, which the trim then drops.
        let name = format!("{} tail", "a".repeat(95));
        assert_eq!(safe_name(&name, "pdf"), format!("{}.pdf", "a".repeat(95)));
        assert_eq!(safe_name(" . name . ", "txt"), "name.txt");
        assert_eq!(safe_name("trailing...", "pdf"), "trailing.pdf");
    }

    #[cfg(any(target_os = "macos", target_os = "ios"))]
    #[test]
    fn objective_c_gets_the_same_name() {
        let mut out = [0 as std::ffi::c_char; 128];
        let ok = unsafe {
            moomux_safe_file_name(c"a\u{202e}b.pdf".as_ptr(), c"pdf".as_ptr(), out.as_mut_ptr(), out.len())
        };
        assert!(ok);
        let text = unsafe { std::ffi::CStr::from_ptr(out.as_ptr()) };
        assert_eq!(text.to_str().unwrap(), "a_b.pdf");
        let mut small = [0 as std::ffi::c_char; 4];
        assert!(!unsafe { moomux_safe_file_name(c"long.pdf".as_ptr(), c"pdf".as_ptr(), small.as_mut_ptr(), small.len()) });
    }
}
