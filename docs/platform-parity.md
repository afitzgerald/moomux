# Platform parity

By default, every change and new feature supports all five platforms in the same
change. Mac, iPhone and Android stay at full parity, each with regression tests;
only **Native** rows may differ between them. The Mac app is the UI baseline for
Windows and Ubuntu, and the iPhone app is the UI baseline for Android. See
[CONTRIBUTING.md](../CONTRIBUTING.md#mac-iphone-and-android-parity) for the rules
and verification guidance. This page tracks differences and how to close them.
Rows "checked in an Ubuntu 24.04 VM" or "on a Windows Server 2025 runner" (also a Windows 11 Arm64 VM) use the
[device checks](device-checks.md).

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
| `moomuxWslCore` | `lib.rs` init script | Windows. Adds "This PC (WSL)", a core in WSL at `127.0.0.1:45876`, without the local-file features |
| `iosClient`, `nativePhone` | `ui/app.js` | iPhone; `nativePhone` is the native app, not Safari |
| `android` | `ui/app.js` | Android, not desktop |
| `.ios`, `.mac-settings`, `.mac-desktop`, `.android` | `ui/platform.js` | Layout classes; `.ios` covers both phones, `.android` marks what Android's WebView lacks (the native switch) |

Many gaps are web features behind a `macDesktop` or `iosClient` check that could take a wider one.

## Desktop: Windows and Ubuntu against Mac

A Mac connected to a remote computer loses the same local-only features as Windows.

| Feature | Mac | Windows | Ubuntu | Plan |
|---|---|---|---|---|
| Connect to the local core | Unix socket, "This Mac" | "This PC (WSL)": a core in WSL over the `127.0.0.1:45876` bridge (`docs/windows-setup.md`) | Unix socket | |
| Demo with sample sessions | "Try the demo" on the first-run panel and in the computer chooser: a fake core in the page (`ui/demo-core.js`), xterm.js only, writes refused. The sidebar footer names the demo and holds "Leave the demo" | Same | Same | Checked in the browser suite (`tests/ui-demo-mode.test.mjs`, `tests/ui-first-run.test.mjs`) |
| Inspector Tags and Edit buttons | Work | Same (#27) | Same (#27) | |
| Open links and files from the terminal | ⌘-click: browser, MergeRight, file preview, Reveal in Finder | Ctrl-click: web links (#27) and file paths in the core's file preview. Images and PDFs: a private temporary copy with a safe name and a known extension opens in the default app (`desktop_copy.rs`, same command as the Mac). Every platform names copies by the same rules (`safe_name.rs`) | Same. A file that cannot be previewed opens its folder (`xdg-open`) | Checked on a Windows Server 2025 runner and in an Ubuntu 24.04 VM (check E; Ubuntu's folder reveal in check I). Copies stay in the temp folder (the opener does not wait, so nothing removes them) |
| Links in chat, ticket and PR fields | Open | Same (#27) | Same (#27) | |
| Files in a Chat message | Pictures and names inside the message box, apart from the words: press a picture to mark it up, × to remove it. The agent gets the words, then the paths. Words and files are kept for each conversation until sent, through leaving, a failed send and a restart (then a picture shows its name). A failed send whose box holds a newer draft is set aside, and **Restore** adds it to the draft. An upload goes on after you leave. One that fails or that a restart cuts off is named when you are back (shared `ui/chat-draft.js`). In the sent message a picture stands for itself, and other files are chips below the words. The box is one row until the words wrap, then grows to 240px of text, and to less in a low window, so Send stays in it | Same | Same | Both phones do the same: `tests/ui-chat-input.test.mjs` |
| Send and Stop in Chat | One round button. It is Stop while the agent works and the box is empty, and Send otherwise; Stop then moves to the busy line. A new Stop takes no press for 400ms, so a double click on Send can't stop the turn. Escape stops too. Focus goes to the message box when the button it is on goes away | Same | Same | Both phones do the same, without the focus move, which would raise the keyboard: `tests/ui-chat-composer.test.mjs` |
| A message sent during a turn | "Up next" under it (Codex: "Adding to this reply") until the transcript has it. "Awaiting confirmation" with Dismiss comes four seconds after the turn ends, and a lost connection warns at once. After a restart in the middle of a send, **Restore** puts the words and files back in the box. It never sends them itself (shared `ChatTranscript.vue` and `ui/chat-delivery.js`) | Same | Same | Also on both phones: `tests/ui-chat-composer.test.mjs` |
| A Claude reply while it is written | Shows line by line with a caret behind its last words, then becomes the finished message in the same place. Needs core v0.6.167 on the computer; with an older one a reply comes in whole blocks. Until it is finished, Find, the plan and screen readers leave it out, and it has no pictures, diagrams or pull request card. Codex has no live text (shared `ui/chat-feed.js` and `ChatMarkdown.vue`) | Same | Same | Same on both phones. All five: `tests/ui-chat-draft.test.mjs` |
| Following a Chat | Your message glides to the top when you send it, or when its turn comes, and the answer grows beneath it. One that does not fit stops with its first line at the top, and the round arrow over the message box then says "New reply". A press on it leads to the end, and the chat follows the end from there. Scrolling up stops all movement at once. The busy line and the plan slide away, and the text stays where it is. A lost connection keeps your place in a reply being written. A slash command shows as your message. With reduced motion the chat jumps (shared `ChatTranscript.vue`) | Same | Same | Same on both phones. All five: `tests/ui-chat-glide.test.mjs` |
| What Codex did in Chat | The same work lines, steps, diffs and reply times as for Claude: commands, patches, searches, pictures and MCP tools, and its thoughts. A step shows when it has ended. New steps join the chat in place, and what is on screen stays when a newer page leaves it out. "Earlier steps not shown" marks where steps are missing. Reading place, unread and sent messages go by the messages alone. Needs core v0.6.167 on the computer; with an older one Codex chats show the messages only (shared `ui/codex-messages.js` and `ui/chat-feed.js`) | Same | Same | Also on both phones: `tests/ui-chat-codex-work.test.mjs` |
| The agent's plan in Chat | The checklist the agent wrote last (three or more items that start with `[x]`, `[ ]`, ✓, ●, ○ or ✗), or its `TodoWrite` list, over the message box: one line with a ring, "2 of 5" and the current step. A press opens the steps above that line, which stays where it is, until you close them or the plan is done. A step leads back to its message. "All done" leaves four seconds after the turn. A list of ticks alone is a report and shows none (shared `ui/chat-plan.js` and `ChatPlan.vue`). Read-only chats have no message box and no plan | Same | Same | Also on both phones, for Claude and Codex: `tests/ui-chat-plan.test.mjs` |
| Stop a Codex turn | Offer Stop and Escape for a verified turn. Keep the draft and recheck the conversation. | Same | Same | `tests/ui-chat-access.test.mjs` and `tests/mac_smoke.py --chat` |
| Answer a Codex question | Open a verified question, choose one answer or dismiss with Back or Escape. Preserve the draft. Keep approvals in Codex. | Same | Same | `tests/ui-chat-codex-questions.test.mjs` and `tests/mac_smoke.py --chat` |
| Reply to Codex in Chat | Use the shared message box. Keep the draft while rechecking access. Explain when Send adds a follow-up to a verified active turn. Manual choices stay read-only. | Same | Same | `tests/ui-chat-access.test.mjs` and `tests/mac_smoke.py --chat` |
| Find in chat | Use the toolbar or ⌘F to search loaded messages. Search earlier checks up to three older Claude or Codex pages per click when the core provides a cursor. Read-only chats keep the same controls. Find Session still works in the sidebar. | Same with Ctrl+F | Same with Ctrl+F | `tests/ui-chat-history.test.mjs` and `tests/mac_smoke.py --chat` |
| Chat's pull request link | Under the message box: the session's PR tag with its state, else the last link a `gh pr` command printed (shared `ui/components/ChatPr.vue`) | Same | Same | Mac, iPhone and Android: `tests/ui-chat-messages.test.mjs` |
| Keyboard shortcuts and menus | AppKit menu bar, about 30 commands | Ctrl shortcuts for the commands that have keys, outside the terminal and text fields (shared web code, `ctrlCommands` in `ui/app.js`). Same letters as the ⌘ keys, except Move Up and Down (Ctrl+Shift+↑↓) and Session Actions (none). Ctrl+Alt+↑↓ is GNOME's workspace switch and Ctrl+Alt+Shift+A is AltGr. No native menu bar; commands without a key stay in the row menu | Same | Checked on both (check J) |
| Session row menu | Right-click or Shift+F10 | Same (#28, links #27) | Same (#28, links #27) | |
| Select several sessions | ⌘- or ⇧-click | Same: Ctrl- or ⇧-click (#28) | Same (#28) | |
| Refused-action alert | Modal, highlights the field | Same (#28) | Same (#28) | |
| Terminal text zoom | ⌘+, ⌘−, ⌘0 | Same: Ctrl +, −, 0 (#28) | Same (#28) | Checked on both (check J) |
| Terminal font | Menlo | Same: Cascadia Mono or Consolas (#28) | Same: DejaVu Sans Mono (#28) | |
| Double-click a row, drag a project | Yes | Same (#28) | Same (#28) | |
| Busy indicator | "Saving", "Creating session" | Same (#28) | Same (#28) | |
| Release notes heading | "Mac" | Same: "Moomux" (#27) | Same (#27) | |
| Notifications when a session needs input | Yes, click selects it | Same (`attention.rs`, notification plugin). A click selects only while the toast is on screen, not once it is in the Action Center. Checked on a Windows Server 2025 runner | Same (click needs a notification server that reports the default action). Checked in an Ubuntu 24.04 VM with dunst | Posted banners are not withdrawn when a session stops waiting (the plugin cannot remove them on desktop) |
| Waiting count and menu | Dock badge, menu bar item | Same: tray icon, menu of waiting sessions, count in the tooltip, and a taskbar overlay icon with the count ("9+" above nine; drawn in `waiting_menu.rs`, cleared at zero). Checked on a Windows Server 2025 runner | Same: tray icon and menu, count beside the icon (no tooltip on Ubuntu), launcher badge on Unity only. Checked in an Ubuntu 24.04 VM | |
| Changes dialog | Working tree, Unpushed and History on local and remote computers. **Unpushed → All changes** combines all unpushed commits. **Show commits** returns to the list. Cores without Changes show a single comparison. ⌘- or ⇧-click a second commit to compare two commits (local computer now; a remote computer needs the core's `range` request, see Plan) | Same (#35, core v0.6.125) | Same | |
| Working tree → File list options → Show ignored files | Local Git; remote needs core support | Needs core support | Same as Mac | Core plan below under phone Changes |
| Terminal renderer | xterm.js | xterm.js | xterm.js | |
| Local terminal attach | Own tmux client, core stream as fallback (#24) | N/A | Same (#31) | Ubuntu checked in an Ubuntu 24.04 VM (check I) |
| Diff tool, folder picker, pair a phone | Yes, on the local core | N/A | Diff tool, pairing and folder picker (dialog plugin): Same | Ubuntu folder picker checked in an Ubuntu 24.04 VM (check I) |
| Drag a file into the terminal | Local path, or upload to a remote | Upload to a remote: Same, checked on a Windows Server 2025 runner with a real drag. Local path: N/A, no local core | Same, both from Tauri's drag-drop event: WebKitGTK then sends the page no drop, so a remote drop reads each file (`linux_drop.rs`) and uploads it. Checked in an Ubuntu 24.04 VM | Ubuntu local path checked (check I) |
| MergeRight | Opens GitHub PRs and Linear issues by default when installed. Each has its own switch in Settings. | Same: the registered `mergeright:` handler (`HKEY_CLASSES_ROOT\mergeright`) | Same: `xdg-mime query default x-scheme-handler/mergeright` | Checked on both (check H). Windows' opener sends `mergeright://open/?url=…` |
| Trackpad swipe between tmux windows | Yes; ⌘PageDown and ⌘PageUp too | Ctrl+PageDown and Ctrl+PageUp, also inside the terminal (same `SelectWindow` as the swipe). No gesture | Same | Decision: no gesture; Ctrl+PageDown and Ctrl+PageUp do the same. Ctrl+PageDown checked on both (check J) |
| Dev-server links on a remote computer | Session browser window, as on the phones: through the core's proxy, one data store per session (`mac_browser.m`). Command-click a link, or Open Browser in the row menu | Same, with Ctrl-click: a webview window (`desktop_browser.rs`) through the core's proxy, with its own data folder per computer and session, removed when the session ends or the computer is forgotten. WebView2 gets `--proxy-server` and `--proxy-bypass-list=<-loopback>` so localhost goes through the proxy. Plain http needs core v0.6.126 or later. Checked on a Windows Server 2025 runner. WebView2 can still lock a swept session's folder, so its next window uses a new subfolder | Same (WebKitGTK proxy set per data folder). Checked in an Ubuntu 24.04 VM: localhost goes through the proxy. wry keeps a folder's context until the app quits, so a swept session's next window uses a new subfolder | Address bar only on the first page (a form when no link is given); the last page is not remembered. The window has no Tauri bridge: its label matches no capability |
| Open the session browser's page in the default browser | Toolbar button | Browser menu or Ctrl+Shift+O, shown in the window title | Same as Windows | Opens the current or last attempted HTTP(S) URL directly. An address such as `localhost` on a different computer cannot load without the in-app proxy |
| Moomux Help, Report an Issue… | Help menu and workspace menu; open the getting-started guide and the new-issue page in the browser (`tests/ui-help-links.test.mjs`) | Same, in the workspace menu | Same | |
| First run: the local core is not running | The empty pane welcomes a new install with the tagline, the Homebrew commands that install and start the core, **Copy commands** and a **Setup guide** link. The status line says the core isn't running, in place of the socket's error. An install that has reached a core before gets the same steps without the welcome (`tests/ui-first-run.test.mjs`) | Same, without the commands: the core needs WSL and a bridge first, so the guide has the steps | Same as the Mac | |
| What's New | Opens by itself after an update, never on a fresh install | Same | Same | |
| Window size and position | Restored | Same (window-state plugin) | Same (window-state plugin) | |
| Session sidebar | An icon row (find, collapse) and a status footer. The toolbar shows the selected session in a centred pill (state, name, ticket, pull request); usage pills hide, least used first, only when it is short of room. Collapsing leaves only an edge strip and the icon row moves beside the workspace title: glass-controls' compact sidebar, so resting the pointer on the edge, heading for it within the shelf's width, or leaving the window across it opens the full list over the workspace, below the toolbar. Settings › Appearance › Sidebar: Shelf or Full List, the hover, its delay; kept on the device | Same (shared `ui/sidebar-rail.css`, `ui/mac-toolbar.js`). No window controls, so the icon row starts at the window's edge | Same | `tests/ui-desktop-sidebar-rail.test.mjs` loops over the three |
| App update notice | Yes | Same, links the `desktop-v` release (#27) | Same (#27) | |
| Settings > Projects: rename a project, view, edit, add and remove setup scripts | Edit form, with core v0.6.130. Older cores hide both | Same | Same | |
| Settings: sidebar font list | Core Text fonts | Same (font-kit, DirectWrite) | Same (font-kit, fontconfig) | Checked on both (check G) |
| Settings: keyboard, menu bar, tools | Yes | Native (keyboard access) / follows the rows above | Same | |
| Settings import from the Swift app | Once | Native: the Swift app was Mac and iPhone only | Same | |
| Settings switches | WebKit's native switch (`<input type=checkbox switch>`) | Drawn switch: WebView2 ignores the attribute | Drawn switch | |
| Transparency setting | Default, More Opaque or Solid; starts at Default. The system's Reduce Transparency makes it solid while on, and the saved level stays (`reduce_transparency.m`: WebKit has no `prefers-reduced-transparency`) | Same, with Windows' Transparency effects off read by Chromium's `prefers-reduced-transparency` | Same, but starts Solid until changed: WebKitGTK's backdrop blur is slow. GNOME has no Reduce Transparency setting | Decision |
| Sidebar material | Opaque. Native vibrancy (Tauri `windowEffects` sidebar) is deferred: it needs a transparent WKWebView, which Tauri only allows with `macOSPrivateApi`, a risk for the App Store build | Opaque | Opaque | Later: decide whether the direct-download Mac build takes vibrancy (small) |
| Clipboard | Native | Same | Same | OSC 52 copy checked on both (check F). Paste is Ctrl+Shift+V |
| Distribution | Signed, notarized, Homebrew, TestFlight | Future: test-signed installers, no update channel | Future: `.deb` only, no update channel | Later, by choice: a code-signing certificate (paid) and an update channel |

## Phone: Android against iPhone

| Feature | iPhone | Android | Plan |
|---|---|---|---|
| Select and copy terminal text | Long-press, grips, Copy | Same (#26) | |
| Swipe between tmux windows | Horizontal flick | Same (#26) | |
| Stop a Codex turn | Tap Stop for the active turn. Keep the draft until the next reply. | Same | `tests/phone_chat.py` |
| Answer a Codex question | Tap Answer here, then choose an answer or tap Back. Keep the choices and draft reachable above the keyboard. | Same | `tests/ui-chat-codex-questions.test.mjs` and `tests/phone_chat.py` |
| Reply to Codex in Chat | Use the desktop message box and read-only guidance. Keep the draft during checks and send a follow-up with the keyboard open when the core verifies the running turn. | Same | `tests/ui-chat-access.test.mjs` and `tests/phone_chat.py` |
| Find in chat | Tap the magnifying glass to search loaded messages. Tap Search earlier for older Claude or Codex messages, including in a read-only chat. Cancel restores your place. Go to message keeps the match in view. | Same | `tests/ui-chat-history.test.mjs` and `tests/phone_chat.py` |
| Ticket and PR links (Details, More) | Yes | Same, in the system browser (#26) | |
| "New to Tailscale?" link when pairing | Yes | Same (#26) | |
| MergeRight links | Opens GitHub PRs and Linear issues by default when installed. Each has its own switch in Settings. | Same: checks for a `mergeright://open` handler before opening a link | The explicit Open in MergeRight action remains available with either switch off. |
| Dev-server links | In-app browser through the computer's proxy, with its own cookies and storage per session, removed when the session ends or the computer is forgotten | Same: in-app browser in its own process, through the core's proxy, one WebView profile per session. Plain http needs core v0.6.126 or later. A WebView without multi-profile support shares one profile across sessions. A forgotten session's profile is removed on a later browser open, once Android has restarted the browser process. Links and browser addresses are checked by the iPhone's Rust rules (`web_url.rs`) | |
| Open the in-app browser's page in the default browser | Toolbar button | Same | Opens the current or last attempted HTTP(S) URL directly; remote `localhost` addresses still need the in-app proxy |
| Background refresh and notifications | Polls computers every 15 minutes, notifies when a session needs input, tap opens it; banners while the app is open, except for the session on screen | Same: 15-minute poll, banners while open (not for the session on screen), tap opens the session | Both phones use the shared Rust rules (`refresh_ledger.rs`, `phone_refresh.rs`); only scheduling and posting are native |
| Terminal renderer | xterm.js | xterm.js | |
| Settings import from the Swift app | Once | Native: there was no earlier Android app | |
| Chrome text follows the system text size | Dynamic Type: the root takes the body text style | Native: Android's WebView has no system text styles (`-apple-system-body`) | |
| Settings switches | Native switch | Drawn switch: Android's WebView ignores the `switch` attribute | |
| File previews | Full-screen reader for plain files; Quick Look for native document previews | Same reader for plain files and terminal images; PDFs open in a viewer | |
| Keyboard, key bar, Paste | Yes | Same | |
| Settings > Projects: rename and setup scripts | Edit form, with core v0.6.130. Older cores hide both | Same | |
| Changes | Working tree, Unpushed and History with core v0.6.125 or newer. **Unpushed → All changes** opens the combined file list. It uses pinned commit and file reads when the core lacks `range`. Compare branch shows the single comparison available on older cores. Compare commits (History) reads two picked commits through the core's `Changes` `range` request. | Same | Blocked on the core, which lives outside this repo: it must serve `Changes` with `{kind:"range", from, to}` (validate both hashes, order the pair old to new itself (ancestry, then committer date; the clients send them in the order picked, so `from` may be the newer), run `git diff` on the ordered pair through the same patch limit as `commit`, reply with `base_commit` the older and `revision` the newer, which the clients label from). Size: S, about 40 lines plus one test, mirroring `range_patch` in `src-tauri/src/desktop_changes.rs`. Until then a phone shows the core's error under the sheet title |
| Working tree → Show ignored files | Available when the core advertises `supports_ignored` | Same | External core, size S: mirror `desktop_changes.rs` and test that the real index stays unchanged. Advertise `supports_ignored: true` even on clean working replies. Only for `Changes` with `{kind:"working", include_ignored:true}`, append bounded ignored patches after normal edits and return `ignored_paths` and `truncated`. |
| Pinch zoom, pairing, sessions, drawers, appearance, release notes, back navigation | Yes | Same | |
| Help, Report an Issue… (list options menu) | Open the getting-started guide and the new-issue page in Safari | Same, over the preview bridge | |
| First run: no computer yet | The computer chooser opens as a welcome: the tagline, and where a pairing code comes from (**Settings > General > Pair phone…** or `moomux pair`). With the chooser closed, the list says to connect a computer and offers **Add a computer…**, with no spinner (`tests/ui-phone-first-launch.test.mjs`) | Same | |
| What's New | Opens by itself after an update, never on a fresh install | Same | |
| Pairing: QR scan, moomux:// links, first-run scan | Yes | Same: one shared `listenForPairing`, with only the scanner and link bridges native | |
| Demo with sample sessions | "Try the demo" in the computer chooser; xterm.js; never a saved computer, so background refresh skips it | Same | |

## Mac and the phones

**Mac, iPhone and Android are in sync.** Every feature works the same way on all
three, from the same code in `ui/` and `crates/`. The tables below are the only
differences, each with its reason:

- **Form factor**: a 6-inch touch screen makes the Mac's version the wrong one,
  and the owner has agreed.
- **Native**: the platform does not have what the feature needs.

Anything else that differs is a bug. Fix it in the shared code, not with a
platform branch, and add the platform to the test's user-agent loop.

### How they stay in sync

- **One UI.** The same `ui/` runs on all three. A platform check (`macDesktop`,
  `iosClient`, `android`) chooses only between native ends, such as a Tauri command
  on the iPhone and a `MainActivity` bridge on Android, never between two copies of
  a feature.
- **Shared Rust.** Connections, Tailscale pinning and the background refresh rules
  are in `crates/` and `src-tauri/src/`, used by every platform.
- **Tests run per platform.** UI tests loop over the user agents: `phoneUserAgents`
  for iPhone and Android, plus the Mac, Windows and Ubuntu agents for the desktop.
  Native checks drive each real app: `tests/mac_browser.py`,
  `tests/iphone_browser.py`, `tests/android_browser.py`.

### Form factor

| Feature | Mac | Phones | Why |
|---|---|---|---|
| Create or remove a project | Settings > Projects: add, edit, remove. Rename and setup scripts need core v0.6.130 | Edit only: emoji, order, skip-permissions (#59); rename and setup scripts with core v0.6.130 | A new project needs a repository path on the computer. Removing one is a decision made at the computer |
| Menu bar, Dock, keyboard shortcuts | Yes | None | A hardware keyboard reaches the pane, but the phones define no commands |
| First run | Setup steps for the core on this Mac, in the empty pane | A welcome in the computer chooser | A phone has no core of its own: its first step is to connect to a computer |
| Row actions | Right-click menu, multi-selection | Swipe, Details, Select mode with Actions and Delete (#61) | Actions follow the input device. The same session calls run underneath |
| Selecting text | Pointer | Long-press, grips, Copy | Touch input |
| Click in the chat to type | A click anywhere but a link, a control, the menu or selected text puts the cursor in the message box | Only a tap on empty space does | Focus raises the on-screen keyboard, which would cover the chat on every tap while reading |
| Copy and Quote under a chat reply | Shown when the reply finishes, then only while the pointer is on it | Always shown, with 44px targets | Touch has no hover |
| Work going on now in Chat | Shows its last four steps and any that still run, then **N earlier steps** | Shows its last three steps on a screen up to 480px wide | A row is 44px tall on touch, and the screen is short |
| Arrow on a step in Chat | Shown under the pointer, on a focused step and on a failed one | Always shown | Touch has no hover to say that a step opens |
| The agent's plan in Chat | A 36px line. Hidden under a tall message box in a window up to 480px high | A 44px line. Hidden the same way, and with the keyboard up in a view under 420px high | Touch needs a taller target, and the keyboard takes from the screen |
| Files in a Chat message | Wrap onto more rows. × shows under the pointer and on focus, and always if there is a touch screen. After a removal the next file or the message box has the focus | One row to swipe, which fades where there is more. × always shows, with a 44px target, and a tap moves no focus. The text stops at 160px, and sooner when the keyboard leaves less room. On its side with the keyboard up, a tall box takes the header's place | Touch has no hover, the screen is short, and a focus move would raise or drop the keyboard |
| Long lines of code in a chat reply | Scroll sideways until **Wrap lines** is pressed | Wrap until **Wrap lines** is pressed, on a screen up to 480px wide | Scrolling sideways inside a chat gets in the way of a swipe. The choice covers every block and is remembered |
| Key bar over the keyboard | None | Yes | The Mac has no on-screen keyboard to add to |
| Session sidebar rail | Collapses to a rail beside the workspace, with a hover shelf and its settings | None: the list is its own screen | A phone has no room for a sidebar beside the workspace, and touch has no hover. Checked: no rail on either phone |
| Changes layout | Unified or side by side | Unified | A side-by-side diff does not fit a phone screen |
| Diff tool, folder picker | Yes, on the local core | None | They open apps on the computer the phone is not at |
| Text size | Zoom | Pinch and Text Size controls | |

### Native

| Feature | Mac | Phones | Why |
|---|---|---|---|
| Notifications | When a session needs input, while running | The same rule, from a 15-minute background poll | Real-time delivery needs a push server and a certificate, out of scope by decision |
| App updates | Update notice | Android: update notice (#54). iPhone: TestFlight | iPhone apps update through TestFlight, never the App Store |
| Haptic tap on the mic (Chat and New session) | None | A tap as it starts and stops listening: iPhone through `haptic.rs`, Android through `MainActivity` | The Mac has no haptics for a click |
| System Reduce Transparency | Solid chrome while it is on, whatever the Transparency level | iPhone: the same, through the shared `reduce_transparency.m`. Android: none | Android has no Reduce Transparency setting |
| Terminal Screen Reader Mode | Follows VoiceOver until an explicit terminal setting is saved | iPhone: same. Android: manual, as on Windows and Ubuntu | VoiceOver state comes from AppKit and UIKit. The manual setting uses the shared xterm.js accessibility mode. |
| Tap the status bar to scroll to the top | None | iPhone: scrolls the pane under the screen centre. Android: none | A UIKit gesture. The Mac has no status bar, and Android has no system equivalent |
| No ˄ ˅ ✓ strip above the chat's keyboard | None | iPhone: `phone_navigation.m` hides WebKit's form strip while the message box has focus, as it does for the terminal. Android: none | Only WebKit on the iPhone adds the strip. The Mac has no on-screen keyboard, and Android has no strip to hide |

### Decisions

Owner decisions that changed the Swift apps' behaviour (old `docs/macos-vs-ios.md`):

- **No session grid** on any platform.
- **Connections go only through Tailscale** (#60), unless the core is local. Any
  other address must be in `100.64.0.0/10` or `fd7a:115c:a1e0::/48`, and the socket
  binds to the Tailscale source address (`crates/moomux-client/src/tailnet.rs`).
  The session browsers reach the computer's proxy at its saved address instead.
- **Kill tmux asks first** (#58), for one session and for a selection.
- **Each session has its own browser** for dev servers (#45, #46, #53): through
  the computer's proxy, with its own cookies, removed when the session ends or the
  computer is forgotten.
- **No trackpad swipe on Windows and Ubuntu.** Ctrl+PageDown and Ctrl+PageUp
  switch tmux windows instead.
- **No notification actions.** An Approve button would send keys into an agent's
  pane, with no safe write path.

### Facts worth keeping

- **Neither device takes a session from the other.** Each is an ordinary tmux
  client. Under `window-size latest`, the window follows whoever typed last.
- **Shared settings live in the core's `config.toml`.** Everything else is per
  device, with no sync.
- **Attachments on a remote computer go through the core**, so the computer gets
  the file, not a path on this device.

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
| #46 | Android | A browser profile per session | Merged |
| #47 | Windows, Ubuntu | Project drag; parity regression tests | Merged |
| #49 | All | Repo guidance: Mac, iPhone and Android parity, shared code first | Merged |
| #50, #51 | Android, iPhone | CI: gesture and selection test flakes | Merged |
| #52 | All | Optional cross-platform desktop smoke tests | Merged |
| #53 | Mac | Session browser for remote dev servers | Merged |
| #54 | Android | App update notice | Merged |
| #55 | iPhone, Android | Session settings, edit fields, Details fields | Merged |
| #56 | Mac | Attach Files, remembered zoom | Merged |
| #57 | Mac, Windows, Ubuntu | Rename and forget saved computers | Merged |
| #58 | Mac, Windows, Ubuntu | Snippets, Kill tmux confirmation | Merged |
| #59 | iPhone, Android | Project edits | Merged |
| #60 | All | Tailscale-only connections | Merged |
| #61 | iPhone, Android | Select mode Actions menu | Merged |
| #62 | Android | The phone UI tests run on Android too | Merged |
| #63 | Mac, iPhone, Android | In sync: shared pairing, refusal alerts, bookmarks; the parity doc lists only intended differences | Merged |
| #64 | Windows, Ubuntu | CI builds both with warnings as errors | Merged |
| #65 | iPhone, Android | The computer chooser and first-run scan wait for What's New | Merged |
| #66 | Windows, Ubuntu | The Mac's commands as Ctrl shortcuts | Merged |
| #67, #70 | Windows, Ubuntu | Notifications, tray menu of waiting sessions; build fix | Merged |
| #68 | Windows, Ubuntu | Session browser for remote dev servers | Merged |
| #69 | Windows, Ubuntu | Open file paths, drop local paths, MergeRight | Merged |
| #71 | Windows, Ubuntu | Open terminal images and PDFs; Windows taskbar badge | Merged |
| #72 | iPhone | Build fix: the Swift appearance hook | Merged |
| #73 | Android | Back closes the top sheet | Merged |
| #74 | Ubuntu, Windows | Session browser sweep, Ubuntu remote file drops (found by the device checks) | Merged |
| #75 | Windows, Ubuntu | Device checks and their doc (`docs/device-checks.md`) | Merged |

Next, in the order agreed:

1. Android background refresh and notifications (L): done in #33.
2. A consolidation pass: move per-platform copies of shared logic into one place, as its own pull request. Done: the session browser setup, project folder command, file size limit, theme picker, model list, platform detection, Hunkwork patch shape, preview file names and web link checks now have one implementation each.
3. The remaining gaps above, using official Tauri plugins where one is the standard way.
