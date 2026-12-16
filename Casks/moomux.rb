cask "moomux" do
  version "0.8.10"
  sha256 "50faf8e77adb7d25e09c946ad934e546af33c74395a1fe310e9097cc9409302f"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.10/Moomux-0.8.10-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
