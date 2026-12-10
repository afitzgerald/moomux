# Moomux

Moomux is a client for the `moomux serve` daemon. It lists your coding-agent
sessions (Claude Code, codex, opencode) across git worktrees. It shows which
ones wait for you, and it attaches a live terminal to any of them.

One Tauri 2 codebase builds the app for every platform.

| Platform | Status | Terminal renderer |
|---|---|---|
| Mac (macOS 27.0 or later, Apple silicon) | Supported, signed and notarized | xterm.js (Ghostty optional) |
| iPhone (iOS 27.0 or later) | Supported, TestFlight | xterm.js (Ghostty optional) |
| Android (arm64) | Supported, APK build | xterm.js |
| Windows (x64 and arm64) | Preview build, TCP only, needs WebView2 | xterm.js |
| Ubuntu (amd64 and arm64; GTK 3, WebKitGTK 4.1) | Preview build | xterm.js |

Moomux replaces the earlier Swift app, `moomux-mac`.

## Install

**Mac.** Use Homebrew or the DMG.

```sh
brew tap afitzgerald/moomux https://github.com/afitzgerald/moomux-tauri
brew install --cask afitzgerald/moomux/moomux
```

Or download `Moomux-<version>-arm64.dmg` from the newest `mac-v` release on the
[releases page](https://github.com/afitzgerald/moomux-tauri/releases),
open it, and drag Moomux to Applications. The `moomux-mac` cask from the
Swift app installs 0.7.0 of this app, then gets no further updates. Switch to
the tap above.

**iPhone.** Join the TestFlight beta. Ask the maintainer for the invite link.

**Android.** Download the APK from an `android-v` release and sideload it.

**Windows and Ubuntu.** Download the installer or `.deb` from a `desktop-v`
release. The Windows installers are test-signed. docs/releasing.md explains how to trust
their certificate. On Windows the core runs in WSL2:
[docs/windows-setup.md](docs/windows-setup.md) walks through the whole setup.

On first launch, Moomux imports settings once from the Swift app if it finds
them. It imports your computers, snippets and display preferences. It does not
import drafts or diff-tool commands.

## Connect to a core

- **Local Mac.** Moomux uses the core's Unix socket by default. Set
  `MOOMUX_SOCKET` to use another socket.
- **Another computer.** Choose **Computer...** and save a hostname or IP
  address. The default TCP port is 45876. Use `host:port` or `[IPv6]:port` for
  another port.
- **Pairing.** Run `moomux pair` on the core machine. On the phone, tap the
  computer name at the top, then **Add computer > Scan QR code**, or open a
  `moomux://connect` link. Check the
  name and address in the prompt, then choose **Connect**. Links accept tailnet
  IPs, `*.ts.net` names and loopback. Enter other addresses by hand.

Local Mac terminals attach to tmux through a PTY. Remote and phone terminals
use the daemon's streamed `Attach`. Set `MOOMUX_STREAM_LOCAL=1` on the Mac to
use the stream locally too.

On a phone, tap a row to open a live terminal. Tap **Details** to inspect a
session without attaching. A parked row opens in Details with **Resume** and
**Start fresh with...**. Terminals use xterm.js by default. To use Ghostty on
Mac or iPhone, choose **Settings > Terminal** on Mac or turn on **Settings >
Terminal Renderer > Use Ghostty** on iPhone. Every renderer takes its colors
from the Ghostty config file on the connected computer, so you do not need
Ghostty installed. The change applies to the next terminal you open.

## Build from source

You need Rust, Node.js with npm, the Tauri 2 CLI (`cargo install tauri-cli`),
and Xcode for the Apple targets.

```sh
npm ci
npm run dev
```

`npm run dev` runs `cargo tauri dev` as **Moomux Dev** (`app.moomux.Moomux.dev`),
so it keeps its own settings and never touches an installed Moomux.

Other targets:

```sh
cargo tauri build --debug --bundles app                          # Mac debug bundle
APPLE_DEVELOPMENT_TEAM=$(tools/apple-team.sh) cargo tauri ios build --debug --target aarch64-sim --ci --no-sign --archive-only
cargo tauri android build --ci --debug --apk --target aarch64    # needs ANDROID_HOME and NDK_HOME
cargo build --locked --release -p moomux-tauri --features custom-protocol   # Linux, after npm run build
```

Linux needs the GTK 3, WebKitGTK 4.1, libsoup 3 and librsvg development
packages. Windows builds from a Mac with `cargo-xwin`:
`cargo xwin build --locked -p moomux-tauri --features custom-protocol --target x86_64-pc-windows-msvc`.

`tools/dev-install.sh ios` or `tools/dev-install.sh android` builds the
working tree and installs it on a connected phone. No Apple team ID lives in
the repository: `tools/apple-team.sh` finds yours from the Apple Development
certificate in your keychain, or `DEVELOPMENT_TEAM`.

The Mac build bundles Ghostty from `native/ghostty` (a Swift package that
wraps `libghostty-spm`). Build it with `swift build --package-path native/ghostty --product MoomuxGhostty`.

## Tests

```sh
npm run test:ui              # builds the UI, drives it in headless Chromium with a mock bridge
MOOMUX_TEST_ENGINE=webkit npm run test:ui   # the same suite in WebKit
cargo test -p moomux-client  # RPC client and transport tests
```

The Chromium run needs Chrome; set `CHROME_BIN` to use Chromium. The WebKit run needs
`npx playwright-core install webkit`. Mac, iPhone and Ubuntu render with WebKit; Windows and
Android with Chromium.

Add a browser case for each new UI interaction first. Use a simulator or a
device only for what the browser cannot check, such as WKWebView keyboard
focus, camera decoding, or the real Rust bridge.

For visual work without a native build:

```sh
node tools/iphone-preview.mjs        # phone layout, 402 x 874
node tools/iphone-preview.mjs --mac  # Mac layout
```

It serves the built UI with the fixture core from `tests/demo_core.py`.

The `tests/` folder also holds device and simulator smoke tests (Python and
Swift) for Mac, iPhone, Android and Linux. Each script documents its own
flags at the top. Most need a booted simulator or emulator, `tesseract` and
`python3`. To try the app without real agents, run
`python3 tests/demo_core.py --loopback` and add `127.0.0.1` as a computer.

To list sessions on a running core without the UI:

```sh
cargo run --example sessions -- --socket "$HOME/.local/share/moomux/moomux.sock"
cargo run --example sessions -- --tcp YOUR-CORE-HOST 45876
```

## Architecture

See [docs/architecture.md](docs/architecture.md).

## Releasing

See [docs/releasing.md](docs/releasing.md).

## License

MIT. See [LICENSE](LICENSE). Bundled third-party software is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
