cask "moomux" do
  version "0.8.14"
  sha256 "a16a8d3dd217c47bd62be54f5da66477fc45f50f79e74f320eb99f562fc1ed06"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.14/Moomux-0.8.14-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
