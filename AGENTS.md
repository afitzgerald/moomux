# Moomux repository guidance

Follow [CONTRIBUTING.md](CONTRIBUTING.md). By default, every change and new
feature must support Mac, iPhone, Android, Windows, and Ubuntu in the same
change. Follow the platform support and verification guidance there.

Every pull request needs exactly one release-note label: `enhancement`, `bug`, `internal` or
`documentation` (CONTRIBUTING.md, "Pull request titles are release notes"). Pass it when you
open the PR (`gh pr create --label enhancement`), or the `label` check fails.

Mac, iPhone and Android stay at full parity. A user-facing feature or fix ships on
all three in the same change, with a regression test on each. Do not leave one of
the three behind for a later change. The only exception is a capability the
platform does not have, marked **Native** in
[docs/platform-parity.md](docs/platform-parity.md) with the reason.

Share code first. Put behavior in the shared web UI (`ui/`) or in Rust that compiles for
every target, and branch on the platform only where it really differs. When two platforms
need the same native logic, share one implementation (for example `refresh_ledger.rs` for
both phones' notification rules) instead of copying it. Treat a per-platform copy of shared
logic as a bug to fix.

Windows and Ubuntu follow the Mac in the same change, not later. Shared UI code does not
mean they work: check the Rust and native commands the change calls on each platform
(for example `desktop_copy.rs` refused text while the Mac UI offered it). Never finish with
one platform and offer the rest as a follow-up. When a change really cannot reach Windows or
Ubuntu, add or update their row in docs/platform-parity.md with a plan and a size.

## UI testing

- While iterating, run **one focused test per engine**. Choose one relevant profile
  and run that case once in Chromium and once in WebKit. See the
  [focused test example](CONTRIBUTING.md#while-iterating).
- Before finalizing, run the full UI suite in both engines and verify the change on
  all five profiles in each. Keep the required native checks. Report browser profiles
  separately from devices, simulators and native apps.

## Chat across agents

Chat is a Moomux view shared by all agents. Open it directly from the session list.
It replaces Terminal and works with no terminal client attached. Keep entry, navigation,
the transcript, reading position, message actions and recovery in the shared view.
Adapt each agent's data at the boundary. Show an action only when the session supports
it. Test moving between agents without attaching a terminal.

Build on the messages the app already receives from `Conversation` and `CodexMessages`.
Keep features such as finding text in loaded messages in the shared UI. Change the core
only for missing session data or operations the host must verify. A conversation chosen
for reading does not authorize sending a message, stopping a turn or answering a prompt.

## Shared Liquid Glass pieces go to glass-controls

Moomux takes its Liquid Glass look from
[glass-controls](https://github.com/afitzgerald/glass-controls), which other apps share. When you
build or restyle something that belongs to that look and another app could use it, put it in
glass-controls by default. That covers controls, tokens, popover, sheet, menu and select styles, and chrome
behaviours. Release it there, bump the tag here, and keep only this app's selectors and wiring in
this repo. Keep it in this app only when it depends on this app's own screens or data, and say
why in the PR.

## Describe rendering by engine, not OS

Rendering and CSS support follow the browser engine, not the operating system:

| Engine | Runs in |
| --- | --- |
| Chromium | WebView2 (Windows), Android System WebView |
| WebKit | WKWebView (Mac, iPhone, iPad), WebKitGTK (Ubuntu) |

In code, comments, docs, tests and PR text about rendering, CSS support or a browser bug, name
the engine and its version (for example Chromium 135+, WebKit 27). Gate on the feature
(`@supports`, `CSS.supports`), not on the OS or the user agent. Name the OS only for what is
really OS-specific: native APIs, packaging, input devices and window chrome. Test an engine
behaviour in that engine (Playwright Chromium or WebKit). A Chromium test with a Mac user agent
does not test WebKit.
