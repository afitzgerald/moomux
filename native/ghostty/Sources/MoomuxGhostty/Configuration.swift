import AppKit
import GhosttyTerminal
import WebKit

@MainActor
final class GhosttyPreferences: NSObject, WKScriptMessageHandlerWithReply {
    private let home = NSHomeDirectory()
    private var files: [URL] = []
    private var ignored: [String] = []

    // Keep the config stable until restart, including when switching panes.
    lazy var controller: TerminalController = load()

    private func load() -> TerminalController {
        // Split the unused fraction of a terminal row between the top and
        // bottom instead of leaving it all under the tmux status bar.
        let layoutDefaults = """
            window-padding-y = 0
            window-padding-balance = equal
            """
        let keybinds = """
            keybind = clear
            keybind = super+c=copy_to_clipboard
            keybind = super+v=paste_from_clipboard
            keybind = super+a=select_all
            keybind = super+equal=increase_font_size:1
            keybind = super+plus=increase_font_size:1
            keybind = super+minus=decrease_font_size:1
            keybind = super+zero=reset_font_size
            """
        let xdg = ProcessInfo.processInfo.environment["XDG_CONFIG_HOME"]
        let roots = [
            (xdg.flatMap { $0.isEmpty ? nil : $0 } ?? "\(home)/.config") + "/ghostty",
            "\(home)/Library/Application Support/com.mitchellh.ghostty",
        ]
        let found = roots.flatMap { ["\($0)/config", "\($0)/config.ghostty"] }.compactMap { path -> String? in
            let url = URL(fileURLWithPath: path)
            guard (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
                  let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
            files.append(url)
            return text
        }.joined(separator: "\n")
        let contents = Bundle.main.url(forResource: "ghostty-themes", withExtension: nil).map {
            Self.localizedThemes(found, dir: $0.path) { FileManager.default.fileExists(atPath: $0) }
        } ?? found
        func source(_ text: String) -> TerminalController.ConfigSource {
            .generated(layoutDefaults + "\n" + text + "\n" + keybinds + "\n")
        }
        let terminal = TerminalController(
            configSource: source(contents),
            theme: TerminalTheme(light: TerminalConfiguration(), dark: TerminalConfiguration())
        )
        if terminal.lastConfigurationIssue != nil, !contents.isEmpty {
            // localizedThemes rewrites line for line, so an index names the user's own line.
            let lines = { (text: String) in
                text.components(separatedBy: "\n").map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "\r")) }
            }
            let original = lines(found)
            var kept = ""
            for (index, line) in lines(contents).enumerated() {
                let bare = line.trimmingCharacters(in: .whitespaces)
                let candidate = kept + line + "\n"
                if bare.isEmpty || bare.hasPrefix("#") || terminal.updateConfigSource(source(candidate)) {
                    kept = candidate
                } else {
                    ignored.append(original[index].trimmingCharacters(in: .whitespaces))
                }
            }
            terminal.updateConfigSource(source(kept))
        }
        return terminal
    }

    /// libghostty-spm ships no themes, so point `theme = Nord` (and
    /// `light:A,dark:B`) at the copies bundled in ghostty-themes. A name not
    /// bundled is left alone and dropped by the narrowing above.
    nonisolated static func localizedThemes(_ text: String, dir: String,
                                            exists: (String) -> Bool) -> String {
        text.components(separatedBy: "\n").map { line in
            let parts = line.split(separator: "=", maxSplits: 1)
            guard parts.count == 2, parts[0].trimmingCharacters(in: .whitespaces) == "theme" else { return line }
            // Ghostty accepts a quoted value: `theme = "Nord"`.
            var list = parts[1].trimmingCharacters(in: .whitespaces)
            if list.count >= 2, list.hasPrefix("\""), list.hasSuffix("\"") { list = String(list.dropFirst().dropLast()) }
            let values = list.split(separator: ",").map { raw -> String in
                let value = raw.trimmingCharacters(in: .whitespaces)
                let prefix = ["light:", "dark:"].first { value.hasPrefix($0) } ?? ""
                let name = String(value.dropFirst(prefix.count))
                let path = dir + "/" + name
                return !name.isEmpty && !name.hasPrefix("/") && exists(path) ? prefix + path : value
            }
            return "theme = " + values.joined(separator: ",")
        }.joined(separator: "\n")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame else { replyHandler(nil, "Invalid frame"); return }
        switch message.body as? String {
        case "read":
            let issue = self.controller.lastConfigurationIssue ?? ""
            let paths = files.map {
                $0.path.hasPrefix(home + "/") ? "~" + String($0.path.dropFirst(home.count)) : $0.path
            }
            replyHandler(["paths": paths, "ignored": ignored, "issue": issue], nil)
        case "reveal":
            _ = self.controller
            if let file = files.last { NSWorkspace.shared.activateFileViewerSelecting([file]) }
            replyHandler(nil, nil)
        default:
            replyHandler(nil, "Unknown Ghostty settings request")
        }
    }
}
