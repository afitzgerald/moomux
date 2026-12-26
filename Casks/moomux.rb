cask "moomux" do
  version "0.8.18"
  sha256 "91cfe66a7001e6d8792515571cefe8eae1b7cc5c10e607e903609bf771cb01b9"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.18/Moomux-0.8.18-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
