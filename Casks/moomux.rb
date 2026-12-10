cask "moomux" do
  version "0.8.6"
  sha256 "bb74f006c59873fa2017c75386a0e04af46f6d2827bb43a1e6f9a08ba5f1b007"

  url "https://github.com/afitzgerald/moomux/releases/download/mac-v0.8.6/Moomux-0.8.6-arm64.zip"
  name "Moomux"
  desc "Start, steer and review coding-agent sessions from any device"
  homepage "https://github.com/afitzgerald/moomux"

  depends_on arch: :arm64
  depends_on macos: :golden_gate
  container type: :zip

  app "Moomux.app"

  uninstall quit: "app.moomux.Moomux"
end
