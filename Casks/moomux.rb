cask "moomux" do
  version "0.8.2"
  sha256 "c5e2be83edf98b4f068a3c195bb3c2d3c5ad57133d9cb1d1d1a4c74fce4d918a"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.8.2/Moomux-0.8.2-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
