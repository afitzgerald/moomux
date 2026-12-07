cask "moomux" do
  version "0.7.5"
  sha256 "d3013a6d2164eef89e6e78e13da9318b0fe81de64599ef5aed17393b92ccc004"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.7.5/Moomux-0.7.5-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
