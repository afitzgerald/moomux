# Architecture

```
ui/ (JS + Vue, Vite)  <->  Tauri 2 bridge (src-tauri)  <->  crates/moomux-client  <->  moomux serve
                                     |
                                     +-- native adapters (Objective-C and Swift on Apple, Kotlin on Android)
                                     +-- native/ghostty (Swift renderer, Mac and iPhone)
```

- **`crates/moomux-client`.** Rust RPC client for the `moomux serve` daemon.
  It speaks over a Unix socket or TCP. It implements `Watch`, `Config`, the
  streamed `Attach` handshake and `AttachExisting`.
- **`src-tauri`.** The Tauri 2 host. It exposes the client to the UI as
  commands and events. It also holds the generated Apple and Android hosts.
- **`ui/`.** Vanilla JavaScript with Vue screens, bundled by Vite into `dist/`. There is no
  UI framework. `tools/build-about.mjs` and `tools/build-mermaid.mjs` add the
  About page and diagram support to the bundle.
- **Native adapters.** On Apple platforms, Objective-C and Swift cover menus,
  notifications, the status item, QR scanning, background refresh and the
  Ghostty surface. On Android, `MainActivity.kt` covers the system bars,
  appearance, QR scanning and `moomux://` links, bridged to the page with
  `WebViewCompat.addWebMessageListener` rather than Tauri commands.
- **Tests.** `tests/ui-*.test.mjs` run the built UI in headless Chrome against a
  mock Tauri bridge. `tests/demo_core.py` is a fixture core.

## Terminal renderers

xterm.js is the default everywhere and draws with WebGL (`localStorage.xtermWebgl =
"false"` opts out; context loss falls back to the DOM renderer). Its glyph cache is
rebuilt when fonts load, on focus or return from the background, and when the pixel
density changes, since a stale cache draws garbled letters. Its addons use Unicode 11 widths so emoji line up with
tmux, copy OSC 52 text to the system clipboard (never reporting the clipboard
back), and show inline Sixel and iTerm2 images (inside tmux these need
`set -g allow-passthrough on`; iTerm2 images must carry `size=`, as `imgcat` sends it). On Mac
and iPhone, Ghostty is an opt-in alternative: it uses `libghostty-spm` through
the Swift package in `native/ghostty`, and also shows Kitty graphics. libghostty-spm ships no
themes, so the Mac bundles 69 in `native/ghostty/themes` (refresh with
`tools/ghostty-themes.sh`) and points `theme = <name>` at them; the iPhone gets resolved colours
from the computer instead. Both renderers read the same Rust `Attach` stream.

Every renderer takes its colours from the Ghostty config file on the connected
computer (`GhosttyConfig`), so Ghostty need not be installed or selected.
`ui/phone-terminal-theme.js` turns it into xterm.js options: the theme (with the
same 69 themes in `ui/ghostty-palettes.json`, and `light:A,dark:B` pairs that follow
**Appearance**), colours and palette, cursor, `minimum-contrast`, `bold-is-bright`
and `background-opacity`. In measured runs, Ghostty answered keys faster
and used less CPU at idle. Switch renderers in **Settings > Terminal** (Mac) or
**Settings > Use Ghostty** (iPhone). The change applies to the next attach and
leaves an open pane alone. Other platforms have only xterm.js: libghostty-vt
covers terminal emulation there but ships no renderer.

## Attach behaviour

- A local Mac row attaches directly to tmux through a PTY.
- Remote and phone terminals open and reconnect through `AttachExisting`,
  which never revives a parked session. On cores that lack it, the client
  checks that the session is live with `Capture` before falling back to `Attach`.
- Resize happens in place when the core accepts the resize token. Otherwise the
  terminal keeps its size. Detach and attach again to refit it.

## Desktop sidebar

On Mac, Windows and Ubuntu the session list has an icon row (find and collapse) and a
status footer (connection dot, computer, session count). The search field shows only while
searching: Find or ⌘F opens it, and it hides once it is empty and focus has left it (after
the click, so the list never moves under the pointer). Collapsing it leaves an invisible 6pt
strip at the window edge; find and collapse move beside the workspace title. The strip is glass-controls' compact sidebar (`sidebar.css` and
`bindCompactSidebar`, the same pattern as MergeRight's compact sidebar): the sidebar carries
`data-compact` while collapsed, and while a mouse rests on the rail the full list opens over the
workspace as a shelf (`data-shelf`) below the toolbar without moving anything. The pointer also opens it
when it leaves the window across the edge or heads for the edge within the shelf's width. `ui/sidebar-rail.css` holds this app's
selectors and `installSidebarShelf` in `ui/mac-toolbar.js` the wiring. Settings › Appearance ›
Sidebar picks Shelf or Full List, whether hovering shows the full list, and the hover delay
(none, 150, 300 or 600 ms); they are kept in `localStorage` (`sidebarCollapsed`, `sidebarShelf`,
`sidebarShelfDelay`). The column width changes at once; nothing animates.

## Phone sheets

On the phone, the sheets listed in `ui/phone-drawer.js` open as iOS-style drawers: a grab
handle, drag down to dismiss, and a tap on the backdrop to close. Their Done and Close buttons
are hidden on touch, but VoiceOver and a hardware keyboard keep them. Add a new phone sheet's id
to that list. On Android, `ui/android-select-sheet.js` replaces the system `<select>` popup with
the same sheet. It takes the title from the select's label and leaves out an empty placeholder.

## Settings import

On first launch, the Mac and iPhone apps import the Swift app's computers,
snippets and display preferences once. It skips drafts and diff-tool commands.

## Keyboard (Mac)

The Session menu follows the Swift app. Common keys: next and previous session
with Command-Down and Command-Up, find with Command-F, review in tmux with
Command-G, tags with Command-T, archive with Command-E, and inspector with
Command-I. Session Actions is Option-Shift-Command-A. In the terminal, Tab goes
to the running program.
