cask "moomux" do
  version "0.8.1"
  sha256 "19e067f37e7118b4e05dce87ca287b701b13e7b8cd9492d45b1f64576e817adf"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.8.1/Moomux-0.8.1-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
