# Develop Moomux

Contributors should also read [CONTRIBUTING.md](../CONTRIBUTING.md).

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

The pictures of the README and the site (`docs/index.html`) come from the in-app demo
(`ui/demo-core.js`). After `npm run build`, `node tools/readme-images.mjs` redraws
`docs/images/`.

The `tests/` folder also holds device and simulator smoke tests (Python and
Swift) for Mac, iPhone, Android and Linux. Each script documents its own
flags at the top. Most need a booted simulator or emulator, `tesseract` and
`python3`. To try the app without real agents, run
`python3 tests/demo_core.py --loopback` and add `127.0.0.1` as a computer. That fixture speaks
the core's real protocol. **Try the demo** in the app needs no core at all: it answers the
bridge inside the page.

To list sessions on a running core without the UI:

```sh
cargo run --example sessions -- --socket "$HOME/.local/share/moomux/moomux.sock"
cargo run --example sessions -- --tcp YOUR-CORE-HOST 45876
```

## Architecture

See [architecture.md](architecture.md).

## Releasing

See [releasing.md](releasing.md).
