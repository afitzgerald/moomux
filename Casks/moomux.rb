cask "moomux" do
  version "0.8.12"
  sha256 "af55e0bc27034df92d2495116f18bc6ed55efbc95179b20dc4003d36cec758a6"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.12/Moomux-0.8.12-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
