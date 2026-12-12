fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let mut build = cc::Build::new();
        build
            .file("src/inspector_sheet.m")
            .file("src/mac_attention.m")
            .file("src/mac_terminal_drop.m")
            .file("src/mac_terminal_link.m")
            .file("src/phone_preview_file.m")
            .file("src/swift_defaults.m")
            .file("src/clipboard.m")
            .file("src/mac_xterm_swipe.m")
            .file("src/mac_session_menu.m")
            .file("src/mac_window_frame.m")
            .file("src/mac_project_folder.m")
            .file("src/mac_notifications.m")
            .file("src/mac_waiting_menu.m")
            .file("src/inspector_routing.m")
            .file("src/mac_browser.m")
            .file("src/browser_stores.m")
            .file("src/reduce_transparency.m")
            .file("src/apple_voice_over.m")
            .flag("-fobjc-arc");
        // A debug build also trusts the page `cargo tauri dev` serves (inspector_routing.h).
        if std::env::var("PROFILE").as_deref() == Ok("debug") {
            build.define("MOOMUX_DEV_ORIGIN", None);
        }
        build.compile("inspector_sheet");
        println!("cargo:rerun-if-changed=src/reduce_transparency.m");
        println!("cargo:rerun-if-changed=src/apple_voice_over.m");
        println!("cargo:rerun-if-changed=src/mac_browser.m");
        println!("cargo:rerun-if-changed=src/browser_stores.m");
        println!("cargo:rerun-if-changed=src/browser_stores.h");
        println!("cargo:rustc-link-lib=framework=Network");
        println!("cargo:rerun-if-changed=src/inspector_sheet.m");
        println!("cargo:rerun-if-changed=src/mac_attention.m");
        println!("cargo:rerun-if-changed=src/mac_terminal_drop.m");
        println!("cargo:rerun-if-changed=src/mac_terminal_link.m");
        println!("cargo:rerun-if-changed=src/phone_preview_file.m");
        println!("cargo:rerun-if-changed=src/mac_xterm_swipe.m");
        println!("cargo:rerun-if-changed=src/mac_session_menu.m");
        println!("cargo:rerun-if-changed=src/mac_window_frame.m");
        println!("cargo:rerun-if-changed=src/swift_defaults.m");
        println!("cargo:rerun-if-changed=src/clipboard.m");
        println!("cargo:rerun-if-changed=src/mac_project_folder.m");
        println!("cargo:rerun-if-changed=src/mac_window_swipe.h");
        println!("cargo:rerun-if-changed=src/mac_notifications.m");
        println!("cargo:rerun-if-changed=src/mac_notifications.h");
        println!("cargo:rerun-if-changed=src/mac_waiting_menu.m");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rerun-if-changed=src/inspector_routing.m");
        println!("cargo:rerun-if-changed=src/inspector_routing.h");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=WebKit");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        cc::Build::new()
            .file("src/phone_terminal_link.m")
            .file("src/phone_browser.m")
            .file("src/browser_stores.m")
            .file("src/inspector_routing.m")
            .file("src/phone_preview_file.m")
            .file("src/phone_navigation.m")
            .file("src/swift_defaults.m")
            .file("src/clipboard.m")
            .file("src/phone_haptic.m")
            .file("src/reduce_transparency.m")
            .file("src/apple_voice_over.m")
            .flag("-fobjc-arc")
            .compile("phone_terminal_link");
        println!("cargo:rerun-if-changed=src/reduce_transparency.m");
        println!("cargo:rerun-if-changed=src/apple_voice_over.m");
        println!("cargo:rerun-if-changed=src/phone_terminal_link.m");
        println!("cargo:rerun-if-changed=src/phone_browser.m");
        println!("cargo:rerun-if-changed=src/phone_haptic.m");
        println!("cargo:rerun-if-changed=src/browser_stores.m");
        println!("cargo:rerun-if-changed=src/browser_stores.h");
        println!("cargo:rustc-link-lib=framework=Network");
        println!("cargo:rerun-if-changed=src/inspector_routing.m");
        println!("cargo:rerun-if-changed=src/inspector_routing.h");
        println!("cargo:rerun-if-changed=src/phone_preview_file.m");
        println!("cargo:rerun-if-changed=src/phone_navigation.m");
        println!("cargo:rerun-if-changed=src/swift_defaults.m");
        println!("cargo:rerun-if-changed=src/clipboard.m");
        println!("cargo:rustc-link-lib=framework=QuickLook");
        // Xcode links the Rust staticlib with the host's Swift entry points.
        // Cargo also emits a cdylib (used on Android); only this unused iOS
        // intermediate needs to defer the host-provided symbol to load time.
        println!("cargo:rustc-cdylib-link-arg=-Wl,-U,_moomux_scan_pairing_qr");
        println!("cargo:rustc-cdylib-link-arg=-Wl,-U,_moomux_refresh_hosts");
        println!("cargo:rustc-cdylib-link-arg=-Wl,-U,_moomux_refresh_post");
        println!("cargo:rustc-cdylib-link-arg=-Wl,-U,_moomux_register_phone_page");
    }
    tauri_build::build()
}
