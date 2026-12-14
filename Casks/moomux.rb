cask "moomux" do
  version "0.8.9"
  sha256 "55e42a575bbf5a61e28eca48f6c8c59c5db57b7d94cddff558e2a570f74375df"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.9/Moomux-0.8.9-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
