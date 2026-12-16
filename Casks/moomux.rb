cask "moomux" do
  version "0.8.11"
  sha256 "d43106b084f02368db5a4c287656b3780a94cd2c81eb94dff039155897e7aabc"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.11/Moomux-0.8.11-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
