cask "moomux" do
  version "0.8.8"
  sha256 "075401a1a040cbd41f825f9d7888922d4c2fb4036eacd037a56cc91fa7df6622"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.8/Moomux-0.8.8-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
