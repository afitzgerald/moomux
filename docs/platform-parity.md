# Platform parity

The Mac app is the baseline for desktops, and the iPhone app is the baseline for phones.
Every other platform should do what its baseline does, unless the feature depends on
something that platform does not have. This page lists each difference and how to close it.

Update a row in the same pull request that changes it. "In #N" marks a gap that pull request #N closes once it merges.

Status:

- **Same**: the platform matches the baseline.
- **Gap**: the platform lacks it and could have it. Size: S (hours), M (a day or two), L (more).
- **Native**: it needs something the platform does not have. The reason is given.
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
| Inspector Tags and Edit buttons | Work | **Gap (bug)**: shown but do nothing | Same | S: set their handlers on every desktop **In #27** |
| Open links and files from the terminal | ⌘-click: browser, MergeRight, file preview, Reveal in Finder | Gap | Gap | M: an OS opener command (`ShellExecute`, `xdg-open`); reuse the file preview **In #27 (web links; file paths still open)** |
| Links in chat, ticket and PR fields | Open | Gap: nothing happens | Same | S once the opener exists **In #27** |
| Keyboard shortcuts and menus | AppKit menu bar, about 30 commands | Gap: only Ctrl+F and the Changes keys | Same | M: Ctrl shortcuts through the existing session commands |
| Session row menu | Right-click or Shift+F10 | Same (#28) | Same (#28) | Its Ticket and Pull Request items open in the browser **In #27** |
| Select several sessions | ⌘- or ⇧-click | Same: Ctrl- or ⇧-click (#28) | Same (#28) | |
| Refused-action alert | Modal, highlights the field | Same (#28) | Same (#28) | |
| Terminal text zoom | ⌘+, ⌘−, ⌘0 | Same: Ctrl +, −, 0 (#28) | Same (#28) | |
| Terminal font | Menlo | Same: Cascadia Mono or Consolas (#28) | Same: DejaVu Sans Mono (#28) | |
| Double-click a row, drag a project | Yes | Same (#28) | Same (#28) | |
| Busy indicator | "Saving", "Creating session" | Same (#28) | Same (#28) | |
| Release notes heading | "Mac" | **Gap (bug)**: also says "Mac" | Same | S: name the platform **In #27** |
| Notifications when a session needs input | Yes, click selects it | Gap | Gap | M: notification plugin; most of `mac_attention.rs` is portable |
| Waiting count and menu | Dock badge, menu bar item | Gap | Gap | M: tray icon with a menu |
| Changes dialog | Local Git: Working tree, Unpushed, History | Core comparison only, as for a remote Mac | Same as Mac | Windows: L, needs new core requests |
| Terminal renderer | xterm.js; Ghostty opt-in | Native: no Ghostty build | xterm.js | Ubuntu Ghostty: L, low value |
| Local terminal attach | Own tmux client, core stream as fallback (#24) | N/A | Same (#31) | |
| Diff tool, folder picker, pair a phone | Yes, on the local core | N/A | Diff tool and pairing: Same (#29). Folder picker: Gap | Folder picker: S, the dialog plugin |
| Drag a file into the terminal | Local path, or upload to a remote | Gap | Gap | Upload: S. Local path: M |
| MergeRight | Detects it, opens PRs in it | Gap | Gap | M: detect the `mergeright:` handler |
| Trackpad swipe between tmux windows | Yes | Gap | Gap | L for the gesture. S alternative: next and previous window shortcuts |
| Window size and position | Restored | Gap: always 1040×680 | Same | S |
| App update notice | Yes | Gap | Gap | S: check `desktop-v` releases; needs the opener **In #27** |
| Settings: sidebar font list | Core Text fonts | Gap | Gap | S |
| Settings: keyboard, menu bar, tools | Yes | Native (keyboard access) / follows the rows above | Same | |
| Settings import from the Swift app | Once | Native: the Swift app was Mac and iPhone only | Same | |
| Clipboard | Native | Same | Same | |
| Distribution | Signed, notarized, Homebrew, TestFlight | Gap: test-signed installers, no updates | Gap: `.deb` only, no updates | M: signing certificate, update channel |

## Phone: Android against iPhone

| Feature | iPhone | Android | Plan |
|---|---|---|---|
| Select and copy terminal text | Long-press, grips, Copy | Gap: copy only from tmux or vim | S: enable `phone-selection.js`; copy through the Android clipboard bridge **In #26** |
| Swipe between tmux windows | Horizontal flick | Gap | S: enable `phone-window-swipe.js` **In #26** |
| Ticket and PR links (Details, More) | Yes | Gap: hidden | S: an Android `phoneTag` that opens the system browser **In #26** |
| "New to Tailscale?" link when pairing | Yes | Gap: hidden | S **In #26** |
| MergeRight links | Opens PRs in MergeRight when installed | Gap: the setting shows but does nothing | M: Android intent check. Until then, hide the setting **In #26 hides the setting on Android** |
| Dev-server links | In-app browser through the computer's proxy | Gap: system browser, where `localhost` is the phone | M–L: a browser activity with a proxy override |
| Background refresh and notifications | Polls computers every 15 minutes, notifies when a session needs input, tap opens it, badge | Same: 15-minute poll, needs-input notifications, tap opens the session. Gap: banners for other sessions while the app is open | **In #33**. The rules are shared Rust (`refresh_ledger.rs`); the iPhone can move onto them |
| Terminal renderer | xterm.js; Ghostty opt-in | Native: no Android Ghostty build | |
| Settings import from the Swift app | Once | Native: there was no earlier Android app | |
| File previews | QuickLook | Same (in-app sheet, PDFs in a viewer) | |
| Keyboard, key bar, Paste | Yes | Same | |
| Pinch zoom, pairing, sessions, Changes, drawers, appearance, release notes, back navigation | Yes | Same | |

## Progress

Pull requests that close rows above. Remove a row's **In #N** note and mark it Same when #N merges.

| PR | Platforms | Closes | State |
|---|---|---|---|
| #24 | Mac, Ubuntu | Local terminal and Changes fall back to the core | Merged |
| #26 | Android | Text selection and copy, window swipe, ticket and PR links, Tailscale link; hides the MergeRight setting | Open |
| #27 | Windows, Ubuntu | Browser opener for terminal, inspector, row menu, chat and update links; Tags and Edit bug; "Mac" heading bug | Open |
| #28 | Windows, Ubuntu | Row menu, multi-selection, alerts, zoom, font, double-click, project drag, busy indicator | Merged |
| #29 | Ubuntu | Diff tool, pair a phone | Merged |
| #31 | Ubuntu | Local tmux attach | Merged |

Next, in the order agreed:

1. Android background refresh and notifications (L).
2. A consolidation pass: move per-platform copies of shared logic into one place, as its own pull request.
3. The remaining gaps above, using official Tauri plugins where one is the standard way.
