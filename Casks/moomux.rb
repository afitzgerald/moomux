cask "moomux" do
  version "0.8.15"
  sha256 "4f9c255a7ac98af0518212efaf0cedee289a3be9e0a68b49c6b5740ae295d020"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.15/Moomux-0.8.15-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
