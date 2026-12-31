cask "moomux" do
  version "0.8.23"
  sha256 "671d90d1a820bd724a764223d28dae62b26a110ab0c711a91a0b6a1e8004d53c"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.23/Moomux-0.8.23-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
