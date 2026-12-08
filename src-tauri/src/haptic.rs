/// A tap under the finger as the chat's mic starts and stops listening.
/// Android has MainActivity's moomuxAndroidHaptic; the Mac has no haptics.
#[tauri::command]
pub fn haptic(release: bool) {
    extern "C" {
        fn moomux_haptic(release: bool);
    }
    unsafe { moomux_haptic(release) };
}
