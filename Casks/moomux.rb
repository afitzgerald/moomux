cask "moomux" do
  version "0.8.4"
  sha256 "2740e0bc1af433a82a61aadf0ee7390d116fd98c6e9d80fca432f4ddfda11e34"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.8.4/Moomux-0.8.4-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
