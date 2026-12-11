// Usage: mac_key.swift <pid> [image] [--capture-only]
//        mac_key.swift <pid> --text
// --text prints the visible text of the app's terminal pane, read from the accessibility value
// the Ghostty view provides (no screenshot, no OCR). Exit 1: no app or no terminal. Exit 3: no
// Accessibility permission.
// Posts an "a" key to the app's pid, then captures its window to [image]. Exit 1: no app or
// window. Exit 2: the key went out but the window capture failed. Exit 3: no permission to post a key.
import AppKit

let pid = pid_t(CommandLine.arguments[1])!
guard let app = NSRunningApplication(processIdentifier: pid),
      app.executableURL?.lastPathComponent == "moomux-tauri" else { exit(1) }
if CommandLine.arguments.contains("--text") {
    guard AXIsProcessTrusted() else { exit(3) }
    func terminal(_ element: AXUIElement) -> String? {
        var role: CFTypeRef?, label: CFTypeRef?, kids: CFTypeRef?
        AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &role)
        AXUIElementCopyAttributeValue(element, kAXDescriptionAttribute as CFString, &label)
        if role as? String == kAXTextAreaRole, label as? String == "Terminal" {
            var value: CFTypeRef?
            AXUIElementCopyAttributeValue(element, kAXValueAttribute as CFString, &value)
            return value as? String
        }
        AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &kids)
        for child in kids as? [AXUIElement] ?? [] { if let text = terminal(child) { return text } }
        return nil
    }
    guard let text = terminal(AXUIElementCreateApplication(pid)) else { exit(1) }
    print(text)
    exit(0)
}
if !CommandLine.arguments.contains("--capture-only") {
    // CGEvent.postToPid is silently dropped without Accessibility permission. Exit 3 lets a
    // caller use tests/mac_post_key.m instead.
    guard CGPreflightPostEventAccess() else { exit(3) }
    let source = CGEventSource(stateID: .hidSystemState)
    for down in [true, false] {
        CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)?.postToPid(pid)
    }
}
let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
if let window = windows.first(where: {
    $0[kCGWindowOwnerPID as String] as? Int32 == pid && $0[kCGWindowLayer as String] as? Int == 0
}), let id = window[kCGWindowNumber as String] as? Int {
    let capture = Process()
    capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    let output = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : ".build/ghostty.png"
    capture.arguments = ["-x", "-l", "\(id)", output]
    try capture.run()
    capture.waitUntilExit()
    // Without Screen Recording permission screencapture fails. The key was already posted, so
    // exit 2 lets a caller tell "no picture" from "no key".
    if capture.terminationStatus != 0 {
        FileHandle.standardError.write(Data("screencapture failed: grant Screen Recording to the terminal running this script\n".utf8))
        exit(2)
    }
} else { exit(1) }
