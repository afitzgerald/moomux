use core_foundation::{
    array::{CFArray, CFArrayRef},
    base::TCFType,
    string::CFString,
};

#[link(name = "CoreText", kind = "framework")]
extern "C" {
    fn CTFontManagerCopyAvailableFontFamilyNames() -> CFArrayRef;
}

#[tauri::command]
pub fn list_font_families() -> Vec<String> {
    // Core Text returns an owned CFArray of CFStrings (the Copy rule).
    let names: CFArray<CFString> =
        unsafe { CFArray::wrap_under_create_rule(CTFontManagerCopyAvailableFontFamilyNames()) };
    names.iter().map(|name| name.to_string()).collect()
}

#[test]
fn core_text_reports_installed_font_families() {
    let names = list_font_families();
    assert!(!names.is_empty());
    assert!(names.iter().all(|name| !name.is_empty()));
}
