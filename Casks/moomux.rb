cask "moomux" do
  version "0.8.20"
  sha256 "7ae56f5cc291f4d20963e9e7cd098651456644d08b46095cd0d92abc6f31ec42"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.20/Moomux-0.8.20-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
