cask "moomux" do
  version "0.7.3"
  sha256 "4796728a9b39668501cffe24e002a5de57520be07ed80c83429d797cce06c312"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.7.3/Moomux-0.7.3-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
