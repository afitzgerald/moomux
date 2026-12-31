cask "moomux" do
  version "0.8.24"
  sha256 "7572443eb4102e02a958579efd1092597a4e3539c52c3f598f7eca80c101d3c3"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.24/Moomux-0.8.24-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
