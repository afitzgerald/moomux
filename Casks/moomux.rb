cask "moomux" do
  version "0.8.3"
  sha256 "cec98ce1a9fc4da6efbe97d4b9a496a46c609a4232a898ac76b6c06f7743c34f"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.8.3/Moomux-0.8.3-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
