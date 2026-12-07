cask "moomux" do
  version "0.7.4"
  sha256 "343b7fb67564da6e1e64fed925be8c5a78799c00fd416194289b3a9c400946ec"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.7.4/Moomux-0.7.4-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
