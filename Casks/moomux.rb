cask "moomux" do
  version "0.8.17"
  sha256 "9093831e4c455bbd38df887a9475bfc06a9ddeea841581630512991989fa4afc"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.17/Moomux-0.8.17-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
