cask "moomux" do
  version "0.8.5"
  sha256 "f57d6c962fafc83c9858e563552230adcc910a4abd60908485afc7178c789f49"

  url "https://github.com/afitzgerald/moomux-tauri/releases/download/mac-v0.8.5/Moomux-0.8.5-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux-tauri"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
