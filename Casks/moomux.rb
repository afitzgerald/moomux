cask "moomux" do
  version "0.8.22"
  sha256 "6c07bd7cc635012294475bc470df08e50015a80c26b2f244b4f749e37002156f"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.22/Moomux-0.8.22-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
