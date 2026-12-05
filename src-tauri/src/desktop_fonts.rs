// Windows and Ubuntu: the installed font families, as mac_fonts.rs does with Core Text.
#[tauri::command]
pub fn list_font_families() -> Result<Vec<String>, String> {
    font_kit::source::SystemSource::new().all_families().map_err(|error| error.to_string())
}
