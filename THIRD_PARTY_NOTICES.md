# Third-party notices

Moomux is MIT licensed (see [LICENSE](LICENSE)). Release builds include the
third-party software below. The app's About sheet shows the full license
texts under **Acknowledgements**, which `tools/build-about.mjs` builds from
the sources listed here. Only the Mac and iPhone apps link Ghostty, so only
their About sheets carry the Ghostty, DisplayLink, LGPL and OFL texts.

| Component | Used for | License | Full text |
|---|---|---|---|
| [Ghostty](https://github.com/ghostty-org/ghostty) via [libghostty-spm](https://github.com/Lakr233/libghostty-spm) | Native terminal on Mac and iPhone | MIT; bundled libintl LGPL-2.1-or-later; JetBrains Mono and Symbols Nerd Font SIL OFL 1.1 | [native/ghostty/NOTICE](native/ghostty/NOTICE), [LGPL-2.1](native/ghostty/LICENSE-LGPL-2.1), [OFL-1.1](native/ghostty/LICENSE-OFL-1.1) |
| [DisplayLink](https://github.com/Lakr233/DisplayLink) | Frame timing for the Ghostty terminal (dependency of libghostty-spm) | MIT | the package's `LICENSE` |
| [iTerm2-Color-Schemes](https://github.com/mbadolato/iTerm2-Color-Schemes) | The 69 Ghostty themes: `native/ghostty/themes` for Ghostty on Mac, and `ui/ghostty-palettes.json` for xterm.js everywhere | MIT; each theme's copyright belongs to its author | [native/ghostty/themes-LICENSE.txt](native/ghostty/themes-LICENSE.txt) |
| [xterm.js](https://github.com/xtermjs/xterm.js) and its fit, image, WebGL, Unicode 11 and clipboard addons | Default terminal renderer, inline images, GPU drawing, emoji widths, OSC 52 copy | MIT | the package's `LICENSE` |
| [Symbols Nerd Font Mono](https://github.com/ryanoasis/nerd-fonts) 3.4.0 | Nerd Font icons in xterm.js terminals | MIT | [ui/fonts/SymbolsNerdFont-LICENSE.txt](ui/fonts/SymbolsNerdFont-LICENSE.txt) |
| [Hunkwork](https://github.com/afitzgerald/hunkwork) web viewer | Change and diff views | MIT | the package's `LICENSE` |
| [markdown-it](https://github.com/markdown-it/markdown-it) | Rendered markdown | MIT | the package's `LICENSE` |
| [Mermaid](https://github.com/mermaid-js/mermaid) (`@mermaid-js/tiny`) | Diagrams in rendered markdown | MIT | the package's `LICENSE` and notices |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | Pairing QR codes | MIT | the package's source header |
| [zxing-android-embedded](https://github.com/journeyapps/zxing-android-embedded) and [ZXing](https://github.com/zxing/zxing) core | Reading pairing QR codes on Android | Apache-2.0 | the libraries' `LICENSE` |
| [clipboard-win](https://github.com/DoumanAsh/clipboard-win) and [error-code](https://github.com/DoumanAsh/error-code) | Terminal clipboard writes on Windows | BSL-1.0 | the crates' `LICENSE` |
| Rust crates in the Mac and iPhone builds (Tauri and its dependencies) | App shell and daemon client | MIT, Apache-2.0 and others, per crate | [ui/apple-native-notices.txt](ui/apple-native-notices.txt) |
