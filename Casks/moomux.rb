cask "moomux" do
  version "0.7.2"
  sha256 "f84ef2c8aabf5921a86c2a9b652cbfcf26230110c5477c134456849dcaa8f67e"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.7.2/Moomux-0.7.2-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
