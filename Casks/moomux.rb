cask "moomux" do
  version "0.8.0"
  sha256 "0171f667506cbd7454b1c96e057fedc53d78892a11add16c4e4c1f932552b4ec"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.8.0/Moomux-0.8.0-arm64.zip"
  name "Moomux"
  desc "Lists and attaches to coding-agent sessions in tmux"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
