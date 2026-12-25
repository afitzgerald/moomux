cask "moomux" do
  version "0.8.16"
  sha256 "c2207d4f3abd74cbffd92fdbf006dce5a8bb2e7c0ab7b70b217b0f3318c54f03"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.16/Moomux-0.8.16-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
