cask "moomux" do
  version "0.7.0"
  sha256 "42881d81df8a224211ce6154cbcbf962af478b5ce6f02ada2e61da097469970c"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.7.0/Moomux-0.7.0-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
