# Platform parity

By default, every change and new feature supports all five platforms in the same
change. Mac, iPhone and Android stay at full parity, each with regression tests;
only **Native** rows may differ between them. The Mac app is the UI baseline for
Windows and Ubuntu, and the iPhone app is the UI baseline for Android. See
[CONTRIBUTING.md](../CONTRIBUTING.md#mac-iphone-and-android-parity) for the rules
and verification guidance. This page tracks differences and how to close them.

Update a row in the same pull request that changes it. "In #N" marks a gap that pull request #N closes once it merges.

Status:

- **Same**: the platform matches the baseline.
- **Gap**: the platform lacks it and could have it. Size: S (hours), M (a day or two), L (more).
- **Native**: it needs something the platform does not have. The reason is given.
- **Future**: a known gap deliberately left for later.
- **N/A**: it does not apply. For example, Windows always connects to a remote core, so
  features that need a local worktree do not apply there.

## How the platform is chosen

| Flag | Where | Meaning |
|---|---|---|
| `moomuxDesktop` | `src-tauri/src/lib.rs` init script | Any desktop build |
| `macDesktop` | `ui/app.js` | Desktop with a Macintosh user agent |
| `moomuxLocalSocket` | `lib.rs` init script | Mac (not sandboxed) and Linux. Never Windows: it reaches cores over TCP only |
| `iosClient`, `nativePhone` | `ui/app.js` | iPhone; `nativePhone` is the native app, not Safari |
| `android` | `ui/app.js` | Android, not desktop |
| `.ios`, `.mac-settings`, `.mac-desktop` | `ui/platform.js` | Layout classes; `.ios` covers both phones |

Many gaps are web features behind a `macDesktop` or `iosClient` check that could take a wider one.

## Desktop: Windows and Ubuntu against Mac

A Mac connected to a remote computer loses the same local-only features as Windows.

| Feature | Mac | Windows | Ubuntu | Plan |
|---|---|---|---|---|
| Connect to the local core | Unix socket, "This Mac" | Native: the core needs tmux; run it in WSL or on another machine | Same | |
| Inspector Tags and Edit buttons | Work | Same (#27) | Same (#27) | |
| Open links and files from the terminal | ⌘-click: browser, MergeRight, file preview, Reveal in Finder | Web links: Same, Ctrl-click (#27). File paths: Gap | Same as Windows | File paths: M, reuse the file preview |
| Links in chat, ticket and PR fields | Open | Same (#27) | Same (#27) | |
| Keyboard shortcuts and menus | AppKit menu bar, about 30 commands | Gap: only Ctrl+F and the Changes keys | Same | M: Ctrl shortcuts through the existing session commands |
| Session row menu | Right-click or Shift+F10 | Same (#28, links #27) | Same (#28, links #27) | |
| Select several sessions | ⌘- or ⇧-click | Same: Ctrl- or ⇧-click (#28) | Same (#28) | |
| Refused-action alert | Modal, highlights the field | Same (#28) | Same (#28) | |
| Terminal text zoom | ⌘+, ⌘−, ⌘0 | Same: Ctrl +, −, 0 (#28) | Same (#28) | |
| Terminal font | Menlo | Same: Cascadia Mono or Consolas (#28) | Same: DejaVu Sans Mono (#28) | |
| Double-click a row, drag a project | Yes | Same (#28) | Same (#28) | |
| Busy indicator | "Saving", "Creating session" | Same (#28) | Same (#28) | |
| Release notes heading | "Mac" | Same: "Moomux" (#27) | Same (#27) | |
| Notifications when a session needs input | Yes, click selects it | Gap | Gap | M: notification plugin; most of `mac_attention.rs` is portable |
| Waiting count and menu | Dock badge, menu bar item | Gap | Gap | M: tray icon with a menu |
| Changes dialog | Working tree, Unpushed and History on local and remote computers; older remote cores show a single comparison | Same (#35, core v0.6.125) | Same | |
| Terminal renderer | xterm.js; Ghostty opt-in | Native: no Ghostty build | xterm.js | Ubuntu Ghostty: L, low value |
| Local terminal attach | Own tmux client, core stream as fallback (#24) | N/A | Same (#31) | |
| Diff tool, folder picker, pair a phone | Yes, on the local core | N/A | Diff tool and pairing: Same (#29). Folder picker: Gap | Folder picker: S, the dialog plugin |
| Drag a file into the terminal | Local path, or upload to a remote | Gap | Gap | Upload: S. Local path: M |
| MergeRight | Detects it, opens PRs in it | Gap | Gap | M: detect the `mergeright:` handler |
| Trackpad swipe between tmux windows | Yes | Gap | Gap | L for the gesture. S alternative: next and previous window shortcuts |
| Dev-server links on a remote computer | Session browser window, as on the phones: through the core's proxy, one data store per session (`mac_browser.m`). Command-click a link, or Open Browser in the row menu | Gap: opens the local machine's localhost | Gap: same as Windows | M: a webview window through the core's proxy, with its own data folder per session. WebView2 needs `--proxy-bypass-list=<-loopback>` so localhost goes through the proxy |
| Window size and position | Restored | Gap: always 1040×680 | Same | S |
| App update notice | Yes | Same, links the `desktop-v` release (#27) | Same (#27) | |
| Settings: sidebar font list | Core Text fonts | Gap | Gap | S |
| Settings: keyboard, menu bar, tools | Yes | Native (keyboard access) / follows the rows above | Same | |
| Settings import from the Swift app | Once | Native: the Swift app was Mac and iPhone only | Same | |
| Clipboard | Native | Same | Same | |
| Distribution | Signed, notarized, Homebrew, TestFlight | Future: test-signed installers, no update channel | Future: `.deb` only, no update channel | Later, by choice: a code-signing certificate (paid) and an update channel |

## Phone: Android against iPhone

| Feature | iPhone | Android | Plan |
|---|---|---|---|
| Select and copy terminal text | Long-press, grips, Copy | Same (#26) | |
| Swipe between tmux windows | Horizontal flick | Same (#26) | |
| Ticket and PR links (Details, More) | Yes | Same, in the system browser (#26) | |
| "New to Tailscale?" link when pairing | Yes | Same (#26) | |
| MergeRight links | Opens PRs in MergeRight when installed | Same once MergeRight's Android app registers `mergeright://open`: the setting, Details link and terminal links check for it and open it | MergeRight side in progress in its own repo |
| Dev-server links | In-app browser through the computer's proxy, with its own cookies and storage per session, removed when the session ends or the computer is forgotten | Same: in-app browser in its own process, through the core's proxy, one WebView profile per session. Plain http needs core v0.6.126 or later. A WebView without multi-profile support shares one profile across sessions. A forgotten session's profile is removed on a later browser open, once Android has restarted the browser process | |
| Background refresh and notifications | Polls computers every 15 minutes, notifies when a session needs input, tap opens it; banners while the app is open, except for the session on screen | Same: 15-minute poll, banners while open (not for the session on screen), tap opens the session | The rules are shared Rust (`refresh_ledger.rs`); the iPhone can move onto them |
| Terminal renderer | xterm.js; Ghostty opt-in | Native: no Android Ghostty build | |
| Settings import from the Swift app | Once | Native: there was no earlier Android app | |
| File previews | QuickLook | Same (in-app sheet, PDFs in a viewer) | |
| Keyboard, key bar, Paste | Yes | Same | |
| Changes | Working tree, Unpushed and History with core v0.6.125 or newer. Compare branch shows the single comparison available on older cores. | Same | |
| Pinch zoom, pairing, sessions, drawers, appearance, release notes, back navigation | Yes | Same | |

## Progress

Pull requests that close rows above. Remove a row's **In #N** note and mark it Same when #N merges.

| PR | Platforms | Closes | State |
|---|---|---|---|
| #24 | Mac, Ubuntu | Local terminal and Changes fall back to the core | Merged |
| #26 | Android | Text selection and copy, window swipe, ticket and PR links, Tailscale link; hides the MergeRight setting | Merged |
| #27 | Windows, Ubuntu | Browser opener for terminal, inspector, row menu, chat and update links; Tags and Edit bug; "Mac" heading bug | Merged |
| #28 | Windows, Ubuntu | Row menu, multi-selection, alerts, zoom, font, double-click, project drag, busy indicator | Merged |
| #29 | Ubuntu | Diff tool, pair a phone | Merged |
| #31 | Ubuntu | Local tmux attach | Merged |
| #32 | All | CI: computer-switch test race | Merged |
| #33 | Android | Background refresh and needs-input notifications | Merged |
| #34 | All | CI: the label check reads current labels | Merged |
| #35 | Windows, Ubuntu | Changes dialog on remote computers | Merged |
| #37 | iPhone, Android | Changes: working tree, Unpushed and History | Merged |
| #40 | Android | Banners while the app is open | Merged |
| #41 | Android | MergeRight links | Merged |
| #45 | Android | Dev-server links in an in-app browser | Merged |

Next, in the order agreed:

1. Android background refresh and notifications (L): done in #33.
2. A consolidation pass: move per-platform copies of shared logic into one place, as its own pull request.
3. The remaining gaps above, using official Tauri plugins where one is the standard way.
