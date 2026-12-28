cask "moomux" do
  version "0.8.21"
  sha256 "3ec92e8d2d8105f03015897a2e344d4aac595d67cc78aebd6be648a476bed81b"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.21/Moomux-0.8.21-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
