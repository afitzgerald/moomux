import Testing
@testable import MoomuxGhostty

@Test func bundledThemeNamesBecomePaths() {
    let dir = "/app/ghostty-themes"
    let bundled: Set<String> = ["\(dir)/Nord", "\(dir)/Nord Light", "\(dir)/Dracula"]
    func run(_ text: String) -> String { GhosttyPreferences.localizedThemes(text, dir: dir) { bundled.contains($0) } }
    #expect(run("theme = Nord") == "theme = /app/ghostty-themes/Nord")
    #expect(run("theme=Dracula") == "theme = /app/ghostty-themes/Dracula")
    #expect(run("theme = Nord Light") == "theme = /app/ghostty-themes/Nord Light")
    #expect(run("theme = light:Nord Light,dark:Nord")
            == "theme = light:/app/ghostty-themes/Nord Light,dark:/app/ghostty-themes/Nord")
    #expect(run("theme = \"Nord\"") == "theme = /app/ghostty-themes/Nord")
    #expect(run("theme = \"light:Nord Light,dark:Nord\"")
            == "theme = light:/app/ghostty-themes/Nord Light,dark:/app/ghostty-themes/Nord")
    #expect(run("theme = Not Bundled") == "theme = Not Bundled")
    #expect(run("theme = /abs/Mine") == "theme = /abs/Mine")
    #expect(run("font-size = 13\ntheme = Nord\n") == "font-size = 13\ntheme = /app/ghostty-themes/Nord\n")
    #expect(run("# theme = Nord") == "# theme = Nord")
}
