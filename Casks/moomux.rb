cask "moomux" do
  version "0.8.19"
  sha256 "280aa0e5f9386891e8067a2033c7aa4199481697b324aca26718ef582df5e98d"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.19/Moomux-0.8.19-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
