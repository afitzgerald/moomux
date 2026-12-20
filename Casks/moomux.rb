cask "moomux" do
  version "0.8.13"
  sha256 "b870a5eef7f85e918b8f86850c315a04e52a5f627ef5f5cac03713947bdcf127"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.13/Moomux-0.8.13-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
