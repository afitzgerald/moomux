import AppKit

let pid = pid_t(CommandLine.arguments[1])!
guard let app = NSRunningApplication(processIdentifier: pid),
      app.executableURL?.lastPathComponent == "moomux-tauri" else { exit(1) }
if !CommandLine.arguments.contains("--capture-only") {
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
    exit(capture.terminationStatus)
} else { exit(1) }
