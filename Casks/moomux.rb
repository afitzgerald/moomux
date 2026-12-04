cask "moomux" do
  version "0.7.1"
  sha256 "f0b1c7e0ea5460554e696ac8b3b97516893d1676a4e7312db9b69b5285d13fe8"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.7.1/Moomux-0.7.1-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
