cask "moomux" do
  version "0.8.7"
  sha256 "90bbe5003b17fe5b52495625083f5d721a67172eda172073bca572a83a6decd3"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.7/Moomux-0.8.7-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
