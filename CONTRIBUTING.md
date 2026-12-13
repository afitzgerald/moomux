# Contributing

## Platform support

Every change and new feature must support Mac, iPhone, Android, Windows, and
Ubuntu by default, including platforms with preview builds. Use as much shared
code as possible:

- Shared behavior goes in the web UI (`ui/`) or in Rust that compiles for every
  target. Branch on the platform (see the flags in
  [docs/platform-parity.md](docs/platform-parity.md#how-the-platform-is-chosen))
  only for what a platform really does differently.
- Native code stays thin: it reaches a platform API and hands the result back to
  shared code. When two platforms need the same native logic, share one
  implementation (for example `refresh_ledger.rs`, the notification rules for
  both phones) rather than copying it.
- A per-platform copy of shared logic is a bug. Fold it into one place when you
  touch it, or record it on the parity page.

Use platform-specific controls or integrations where needed. Verify the affected behavior across the supported platforms. Use browser
tests for shared UI and platform-specific branches, and native checks when the
behavior depends on a native API or WebView.

Limit a change to fewer platforms only if the request explicitly scopes it that
way or the behavior depends on a capability that has no equivalent on another
platform. Document which platforms are excluded and why in the change
description, and update [docs/platform-parity.md](docs/platform-parity.md) if the
change introduces or closes a parity gap.

### Mac, iPhone and Android parity

These three stay at full parity, and the request scoping above does not apply to
them. A user-facing feature or fix lands on all three in one change. The only
exception is a capability a platform lacks, which the parity page marks **Native**.

Each of the three needs its own regression test for the change:

- A browser test with that platform's user agent (`Macintosh`, `iPhone`, `Android`)
  for the shared UI and every platform branch. The user agent picks the app's platform
  branch; the browser engine decides rendering. The suite runs in both engines, Chromium
  and WebKit (see AGENTS.md for which platform uses which), so a Mac or iPhone layout
  check also runs in the engine those apps use.
- A native check when the behavior depends on a native API, a WebView or a separate
  process: a simulator or emulator script in `tests/` (for example
  `tests/android_browser.py`, `tests/iphone_computers.py`, `tests/mac_smoke.py`).
  Each script documents how to run it at the top. Run it before you open the pull
  request, and say in the description that it passed.

Windows and Ubuntu follow the Mac. Cover them in the same browser tests when the
change reaches them. Otherwise, record the gap on the parity page with a plan. For the
session browser, notifications, the tray and drag and drop, run the
[device checks](docs/device-checks.md) in an Ubuntu VM and on a Windows runner.

## Build and test

### While iterating

Run `npm ci` once per worktree and again when dependencies change. Build the UI once
for both engines. Reuse `dist/` when only the test changed. Run **one focused test per
engine**. Pick the profile that exercises the change and match its full test name.
Check that each engine reports one passing test.

```sh
pattern='^Mac: a chat reconnect keeps the message being read in place$'
npm run test:ui:both -- --test-name-pattern "$pattern" tests/ui-chat-history.test.mjs
```

After editing only the test, skip the build and run the same case again.

```sh
node tests/run-ui-both.mjs --test-name-pattern "$pattern" tests/ui-chat-history.test.mjs
```

The Chat tests share `tests/ui-chat-fixtures.mjs`. Search for the test title to find
the file to run. Keep related cases together so the runner can distribute Chat
across the existing workers. Run all Chat cases against the built UI with
`node tests/run-ui-both.mjs tests/ui-chat*.test.mjs`.

### Before finalizing

Run both full UI suites before opening the PR. Check that the changed behavior has
coverage on Mac, iPhone, Android, Windows and Ubuntu in each engine. For a shared case,
that means ten browser runs. Report any native checks separately.

```sh
npm run test:ui:both       # one fresh build, both full suites
cargo test -p moomux-client
```

These commands reuse the same build across engines. `npm run test:ui` includes its own
build when running a single engine. Tauri embeds `dist/` at compile time, so build the
UI before `cargo check` or `cargo test` on the app crate. Chromium runs need Google
Chrome, or Chromium through `CHROME_BIN`. WebKit runs need Playwright's WebKit build:
`npx playwright-core install webkit` (add `--with-deps` on Ubuntu). On a Mac, WebKit tabs to buttons only
with keyboard navigation on (System Settings > Keyboard, or `defaults write -g AppleKeyboardUIMode -int 2`). On macOS, CI builds the Rust tests with
`RUSTFLAGS='-D warnings'` using `cargo test --workspace --all-targets` and
`cargo test --workspace --doc`. CI builds `dist/` once per run. Ubuntu runs three browser
shards per engine. The macOS UI job runs the native bridge tests and the browser files
listed in `tests/ui-shards.mjs` that still need the macOS runner. These jobs and the native
checks on macOS, Windows and Ubuntu download the same UI. Each native job compiles for its own
platform. Both engines run every UI test file. Drive touches with `touchscreen(page)` from
`tests/ui-browser.mjs`, which works in both. Skip a test in WebKit only when it needs a Chromium-only
override with no WebKit equivalent (safe-area insets, a trusted file drop, a hidden page), with
`{ skip: chromiumOnly("reason") }`; branch on `engine` when only one step needs it. CI assigns files using `tests/ui-shard-seconds.json`. When
refreshing the estimates, use several successful CI runs and count nested cases only
in the enclosing case's time. New files are discovered automatically and use a median
estimate until timings are available.
Windows and Ubuntu runs check all app targets with warnings denied.
[docs/development.md](docs/development.md) has the build commands for each platform.
[docs/releasing.md](docs/releasing.md) covers signing, TestFlight and releases.

Put new logic that can fail without anyone noticing under a test: protocol mapping, parsing,
state that survives a reload. Trivial code needs none. Add a browser case for each new UI
interaction first. Use a simulator or a device only for what the browser cannot check.

Browser-test notes:

- A test that reloads the page and expects `localStorage` to survive must open the app with
  `gotoStoredApp` (`tests/ui-browser.mjs`), not `appUrl`. On `file:` URLs storage persistence
  depends on the browser, and those tests flake when files run in parallel. The suite serves
  these pages over a shared loopback origin; each test page still has its own browser context.
- Playwright's browsers report `navigator.webdriver`, so the app skips the WebGL renderer and xterm.js
  draws with the DOM. A test that needs WebGL sets `window.moomuxTestWebgl = true` first.

### Native end-to-end scripts

The scripts in `tests/` drive the real app. Each starts from state it sets itself, so their order does
not matter.

- **Mac** (`tests/mac_*.py`). Build with `cargo build -p moomux-tauri --features desktop-webdriver`.
  Each run uses a scratch `HOME` and resets the one saved window-frame key of the dev build (`moomux-tauri` defaults domain).
  Keep the Mac unlocked and awake (`caffeinate -d`): a locked screen stops WebKit from painting, so the
  scripts print `SKIP (needs a human)` and exit 77. The paint benchmark (`--paint`) needs Screen Recording
  and Accessibility. Without them, it prints the same status. Run it from a foreground terminal with the permissions granted
  (System Settings > Privacy & Security). From a Moomux session, macOS checks the permissions against
  **tmux** (`realpath $(command -v tmux)`), because the session runs in a tmux server the core started;
  granting the terminal app or Moomux does not reach it. A grant applies only to a tmux server started
  after it, and restarting the session's server ends every session. Run the paint check in a fresh tmux
  server that launchd starts instead (keep the socket path short; Unix sockets allow about 100 characters):

  ```sh
  t=$(realpath "$(command -v tmux)"); s=/tmp/mmx-perm.sock
  launchctl submit -l local.moomux.permcheck -- "$t" -S "$s" -D
  "$t" -S "$s" new-session -d -s run "cd $PWD && python3 tests/mac_smoke.py --paint > .build/paint.log 2>&1"
  launchctl remove local.moomux.permcheck; rm -f "$s"    # when done
  ```
- **iPhone** (`tests/iphone_*.py`). Use a throwaway simulator (iOS 27.2 offers only "iPhone Duo", so
  screenshots use `--display=primary`). Build the app with the iOS command in [docs/development.md](docs/development.md), then run
  `tests/iphone_fresh.sh --erase <udid>` once to erase and boot the simulator, then
  `tests/iphone_fresh.sh <udid>` before each script: it resets only the app (uninstall, privacy and
  keychain reset, install) and leaves the simulator booted. The
  scripts allow the notification prompt themselves, and close What's New when an update has put it up. On the Duo the system's status
  capsule covers a sheet's Done button and the details header's Actions… button, so the scripts close
  sheets by dragging them down and use the buttons in the page body instead.
- **Android** (`tests/android_*.py`). Use a throwaway emulator and pass its serial. Start it light and
  headless, one emulator at a time:
  `emulator -avd <name> -port 5584 -no-window -no-audio -no-boot-anim -no-snapshot-save -memory 2048 -cores 2`.
  Kill it (`adb -s emulator-5584 emu kill`) before starting another.

- **Chat** (`tests/phone_chat.py`). Run the same journey on each disposable phone after installing
  the debug build. Start with fresh app data. On the iPhone, use `tests/iphone_fresh.sh` first.
  On Android, use a new emulator or clear only the test app on that emulator. Install Pillow
  for the Android pixel checks. Use
  `python3 tests/phone_chat.py --udid <udid>` or
  `python3 tests/phone_chat.py --serial emulator-5584`. The script pairs to a loopback fixture,
  types a custom answer and searches with the keyboard up. Typing must make no history
  requests. Search earlier must follow two cursors to a second match and leave the
  original answer ready to submit. The Mac test checks the same two cursors.
  After submitting the answer, the phone test opens a read-only Codex chat and
  refreshes it. The fixture drops that reply to test recovery. Once the core verifies
  the thread, Find retrieves an earlier Codex match with the same history request
  Claude uses. The test starts a turn, sends a follow-up during that turn,
  answers a question and taps Stop during an approval wait. Check the follow-up
  hint in `active-follow-up.png` and the wait above the keyboard in `waiting.png`.
  The test sends the preserved draft with a fresh token. It checks that the same
  thread received two ordinary messages, one active follow-up and one Stop.
  The Android test also checks the color behind the message, question and Answer button in
  the actual WebView. A browser profile can support system colors that the WebView lacks.
  After the Mac build above, run `python3 tests/mac_smoke.py --chat` to check that the verified
  text stays visible across the same failure and that Stop preserves a draft.
  The tests check the selected session, the exact answer, thread and turn, and
  the absence of a terminal attachment. Screenshots and the request log go to
  `.build/chat/`. Use this when changing Chat entry, phone insets or keyboard behavior.

## Screenshots for UI changes

For visible UI changes, capture the affected screen in Chromium and in WebKit, light and dark,
in the state that demonstrates the change. Use the browser: a UI test, or the demo from
`node tools/iphone-preview.mjs` (add `--mac` for the desktop layout) opened in each engine.
Include the screenshots when sharing the result for review and in the pull request description.

A simulator, emulator or device screenshot is an optional extra, for what only the native app
draws: the keyboard, safe areas, native menus and window chrome.

## Pull request titles are release notes

Releases use GitHub's generated notes, and the app shows them as What's New
([docs/releasing.md](docs/releasing.md)). Each pull request's title is its line, and its label
picks the heading (`.github/release.yml`). Titles are final at merge. Retitling afterwards does
not change a published release.

- **Title.** Say what a user can now do, or no longer suffers, as an imperative sentence:
  "Let parked sessions resume with another agent". No `feat:` or `fix:` prefix, no file or type
  names, no ticket numbers, no trailing period. Say which platform it affects when it is not
  all of them.
- **Label, exactly one.**
  - `enhancement` goes under **New**.
  - `bug` goes under **Fixed**.
  - `internal` is for anything a user cannot notice, such as CI or refactors. It is left out.
  - `documentation` is for docs. It is left out.
  - An unlabelled pull request ships under **Other changes**. That is a sign a label was missed.

## Dependencies

[DEPENDENCIES.md](DEPENDENCIES.md) has the update steps and what is held back now, with the reasons.

Nothing published less than 72 hours ago gets in: a crate that `Cargo.lock` adds or changes,
an npm package that `package-lock.json` adds or changes, or an action in a workflow. Pin actions
to a commit SHA with the version as a trailing comment. `.npmrc` sets `min-release-age=3`, so
`npm install` skips newer releases itself; Cargo has no such setting, so run
`tools/dependency_age.sh` after `cargo update`. CI runs it on every change. An urgent security
fix that cannot wait goes through with `MIN_AGE_HOURS=0`, said out loud in the pull request.

`tools/audit.sh` checks both lock files against the advisory databases (`cargo audit` and
`npm audit`). CI runs it on every change and weekly (`.github/workflows/audit.yml`). Install the
tool once with `cargo install cargo-audit --version 0.23.0 --locked`. An advisory you accept for
now goes in `.cargo/audit.toml`, with the reason and the date it goes.

## Code and comments

- Comments explain why, not what. Keep them sparing.
- Mark a deliberate shortcut with a plain comment that names its ceiling and the upgrade path.
- Describe the shape of a case in comments, commit messages and docs ("a parked session lost
  its worktree"). Do not cite the private repository, pull request or ticket where you found
  it. Readers outside that project cannot open the link, and it goes stale.
