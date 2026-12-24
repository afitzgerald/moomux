# Device checks on Ubuntu and Windows

These checks run the real desktop app on Ubuntu and Windows. They drive the app's page over
WebDriver and the desktop around it with real input. The scripts are in
[tools/device-checks/](../tools/device-checks/). The Mac's check A is
[tests/mac_browser.py](../tests/mac_browser.py).

## Why they exist

The browser tests (`npm run test:ui`) run the shared UI in headless Chrome. They cannot reach
these parts:

- The real webview: WebKitGTK on Ubuntu, WebView2 on Windows. Each has its own proxy, cookie
  and data-folder rules.
- Notifications from the desktop's notification server.
- The tray icon and its menu.
- Drag and drop from another program.
- The system's openers (`xdg-open`, `ShellExecute`), clipboard, fonts and URL handlers.
- Ubuntu's local core: the app's own tmux client and the GTK folder picker.
- Key presses that the webview may keep for itself.

The checks exercise these parts on a real desktop. They found three bugs that the browser
tests missed (see [What the checks found](#what-the-checks-found)).

## The checks

Each check prints its results, then `PASS <name>` or `FAIL <name>: [failed keys]`. The script
exits with 1 when a check fails. A demo core (`tools/device-checks/waiting_core.py`, built on
`tests/demo_core.py`) stands in for a remote computer on `127.0.0.1`. Session 0 waits for input
from the start. The script writes to a trigger file to set session 1 to needs-input or working.
Checks B to H and J run in one app. Check H runs last, because it leaves the
terminal for the inspector.

| Check | What it verifies | Pass rule |
|---|---|---|
| A: session browser | The session browser goes through the computer's dev-server proxy, keeps each session's cookies apart and drops an ended session's data. The script stands in for the proxy on `127.0.0.1:45877`. A test page sets a cookie and reports the cookie it sees. | The first visit goes through the proxy. The redirected current URL and a failed address reach the default browser opener. Session 0 sets cookie A. Session 1 sees no cookie. Session 0 still sees A. After a sweep that ends session 0, a new session 0 sees no cookie, and session 1 still sees none. |
| B: notification | Session 1 starts to wait. A notification shows, and a click on it selects session 1. | Ubuntu: dunst shows a notification for "Preserve scrollback on switch", and dunst's default action selects session 1. Windows: a toast shows and is in the notification database, and a click on a second toast selects session 1. |
| C: tray | The tray shows the waiting sessions. | Ubuntu: the tray menu, read over D-Bus, has the row "2 waiting" and a row for session 1. Windows: the tray tooltip says "2 waiting", the menu opens, its session 1 row selects session 1, and the taskbar shows the red overlay badge. |
| D: file drop | A file dragged from another program onto a remote session's terminal is uploaded to the remote computer. | The demo core receives a `SaveFile` request. Windows also requires a `drop` event on the page. |
| E: terminal links | Session 0's terminal shows a text file path, a web link and an image path. A real Ctrl-click opens each one. | The text file's content shows in the file preview. The opener stub receives the URL. The opener stub receives a path named `check_e.png` (the core's name was `check+e.png`) in a `moomux-copy-*` folder in the temp folder, and the file has the image's bytes. |
| F: clipboard | An OSC 52 copy from the terminal reaches the system clipboard. The core sends it when the terminal sends Enter. | `xclip` (Ubuntu) or `Get-Clipboard` (Windows) reads the copied text. Evidence only: what Ctrl+Shift+V and Ctrl+V send to the core after the script puts text on the clipboard. |
| G: font list | The native font list (`desktop_fonts.rs`, font-kit) reads the system's fonts. | The list has DejaVu Sans Mono (Ubuntu) or Consolas (Windows). |
| H: MergeRight | A `mergeright:` handler is registered before the app starts. The inspector shows the MergeRight button, and the button opens the link. | The button shows. The opener stub receives `mergeright://open?url=<the PR>`. Windows' opener adds a `/` before the `?`, so the rule compares the parts. |
| I: local core (Ubuntu only; Windows has no local core, see the remote run below) | The demo core serves a Unix socket as the local core. Session 0 names a real tmux session. | The app attaches its own tmux client (`tmux list-clients`), typed keys reach the tmux pane, a Ctrl-click on a path too large to preview sends its folder to the opener stub, a real drag of a file onto the terminal types its path into the tmux pane, and Settings > Projects > Add > Choose opens the GTK folder picker, which fills the repository field with the folder typed into it. |
| J: shortcuts | Real key presses in the real webview. | Ctrl+= in the terminal zooms it. With the session list focused, Ctrl+, opens Settings, and Ctrl+R does not reload the page. Ctrl+PageDown in the terminal sends `SelectWindow` with delta 1 to the core (the demo core then shows an "unknown method" alert). |

The opener stub ([opener.py](../tools/device-checks/opener.py)) stands in for the browser and
the default apps. It appends each target to a log. On Ubuntu it is `xdg-open`, first in the app's
`PATH`. On Windows, [handler.ps1](../tools/device-checks/windows/handler.ps1) changes the classes
for this user only: the open command of the class that the user's choice names for `https` and
`http` (`MSEdgeHTM` on the runner), and a new `mergeright:` URL class. The app's `rundll32
url.dll,FileProtocolHandler` then reaches the stub through `ShellExecute`, as it would reach a
real browser. Images take another way: the runner has no image app, and its `.png` user choice
names `PBrush`, a class with no open verb, so Windows shows "How do you want to open this
file?". The user choice is hashed, so a script cannot change it, and a per-user `PBrush` class
does not help. For the image click only, the stub is the debugger for `rundll32.exe` (Image File
Execution Options), so it logs the path that the app gives the opener.

Screenshots and logs go to the folder given as the first argument. Without an argument, they go
to `$DEVICE_CHECKS_OUT`, else to `.build/device-checks/<platform>/`. Set `MOOMUX_APP` to test
another build than `target/debug/moomux-tauri`.

Some results are evidence only, not pass rules. Examples: the Ubuntu tray menu screenshot
(`c-tray-menu.png`), the page's drag events on Ubuntu, and the Windows menu labels, which only
the screenshot shows.

## Ubuntu: a Lima VM

The Ubuntu checks run in an Ubuntu 24.04 VM under [Lima](https://lima-vm.io) on a Mac. Run:

```sh
tools/device-checks/ubuntu/lima.sh            # results in .build/device-checks/ubuntu/
```

`lima.sh` does these steps:

1. It creates the VM `moomux-ubuntu` on first use (2 CPUs, 4 GB memory, 60 GB disk, with Rosetta on so amd64 binaries run), or
   starts it when it is stopped. Set `LIMA_VM` to use another name.
2. It copies the working tree into `~/src` in the VM with `tar`. It copies tracked and
   untracked files, not ignored ones.
3. It runs `provision.sh` in the VM. This script installs the build dependencies, Node 24,
   Rust, tauri-driver, WebKitWebDriver (`webkit2gtk-driver`), Xvfb, dunst, stalonetray,
   xdotool, ImageMagick, tmux, xclip and xdg-utils. It builds snixembed from source. It runs again only when the
   script changes.
4. It builds: `npm ci` (only when `package-lock.json` changes), `npm run build` and
   `cargo build -p moomux-tauri`.
5. It runs `run.sh` and copies the results back.

A re-run is cheap. The VM, `target/` and `node_modules/` stay in the VM. The copied files
keep their times, so cargo rebuilds only what changed.

`run.sh` also runs on any Ubuntu 24.04 machine with the tools installed:

```sh
tools/device-checks/ubuntu/run.sh [out-dir]
```

It starts Xvfb on display `:99` and a private D-Bus session (`dbus-run-session`). In that
session it starts dunst, stalonetray and snixembed. Then it runs `checks.py`, which runs A,
then B to H and J in one app, then I. It stops everything it started. Each check starts the app under tauri-driver
with a scratch `HOME`, so it never touches real Moomux data.

## Windows: a Lima VM

The main way to run the Windows checks is a Windows 11 Arm64 VM under [Lima](https://lima-vm.io)
on an Apple Silicon Mac. It uses Lima's experimental `windows-11` template (QEMU and swtpm).
The Mac builds the app. The VM only runs it.

Set up once:

```sh
brew install qemu swtpm llvm lld
rustup target add aarch64-pc-windows-msvc
cargo install cargo-xwin --version '=0.24.1' --locked
```

Download the Arm64 ISO, English (United States), from
[Microsoft](https://www.microsoft.com/en-us/software-download/windows11arm64). Compare its
SHA-256 with the hash on that page, then run the checks:

```sh
export WINDOWS_ISO=~/Downloads/Win11_25H2_English_Arm64.iso   # the file you downloaded
shasum -a 256 "$WINDOWS_ISO"                                  # compare with the page
WINDOWS_ISO_SHA256=<hash from the page> tools/device-checks/windows/lima.sh
# results in .build/device-checks/windows/
```

`lima.sh` checks the ISO against `WINDOWS_ISO_SHA256` when you set it. Only the first run needs
`WINDOWS_ISO`. Later runs reuse the VM. The first boot runs Windows Setup and can take 45
minutes. To watch the installer, run `limactl screenshot moomux-windows -o /tmp/setup.png` from
another terminal. Keep host disk free for the ISO and the growing 64 GB guest disk.

`lima.sh` does these steps:

1. It creates the VM `moomux-windows` on first use (2 CPUs, 4 GB memory, 64 GB disk: the
   minimum for Windows 11; raise it only when a check needs more), or starts it when it is
   stopped. Set `LIMA_VM` to use another name.
2. It builds on the Mac: `npm run build` and `cargo xwin build -p moomux-tauri --target
   aarch64-pc-windows-msvc`. The first build downloads the Windows SDK. It also cross-builds
   tauri-driver 2.2.0, once, into `.build/device-checks/windows-cache/`.
3. It copies the exe, tauri-driver, `tests/` and `tools/device-checks/` into `~/moomux` in the
   guest with `limactl copy --backend=scp`. Windows guests use Lima's plain mode.
4. It runs `provision.ps1` in the guest. The script installs the Visual C++ Redistributable
   (Arm64) and Python 3.13, the msedgedriver that matches the WebView2 Runtime
   (`edgedriver.ps1`), and the WebView2 policy (`policy.ps1`). It skips what is already there.
   These are the steps of the GitHub workflow below.
5. It runs `task.ps1`, which starts `checks.py` as a scheduled task and waits for it.
6. It copies the screenshots and logs back, stops the VM, and exits 1 if a check failed.
   Set `KEEP_VM=1` to leave the VM running.

Lima's template signs the user in once, at first boot. `provision.ps1` turns on AutoAdminLogon
with the password Lima keeps in `~\password.txt`, so the console is signed in again after a
reboot.

The guest's SSH shell is `cmd.exe`, and `limactl shell` single-quotes its arguments, which
`cmd` passes on literally. Run `powershell -File script.ps1`, never `-Command '...'`. The
console is 800x600, not the runner's 1024x768.

### A remote core from Windows

`REMOTE=HOST:PORT tools/device-checks/windows/lima.sh` (or `checks.py --remote HOST:PORT`) runs
no check A to J. The app connects to the core at that address with no local core, selects the
first session, types a marker, waits for its echo, detaches and prints `PASS: Windows watched
...`. It is the Windows counterpart of `python3 tests/mac_smoke.py --remote HOST:PORT`.

The app connects only to a loopback or Tailscale address (`crates/moomux-client/src/tailnet.rs`),
and the guest has no Tailscale. So a core on the Mac, `python3 tests/demo_core.py --loopback
--port 45990`, goes through a reverse tunnel to the guest's loopback:

```sh
ssh -F ~/.lima/moomux-windows/ssh.config -N -R 127.0.0.1:45990:127.0.0.1:45990 lima-moomux-windows
REMOTE=127.0.0.1:45990 KEEP_VM=1 tools/device-checks/windows/lima.sh
```

The real core runs in WSL (WSL1: WSL2 needs nested virtualization, which QEMU on Apple Silicon
does not give the guest). Install it in the distro with tmux and socat, put a project in
`~/.config/moomux/config.toml`, start `moomux serve`, and bridge its Unix socket to loopback
with `socat -t 30 TCP-LISTEN:45991,bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:<socket>`. WSL1 stops
every process when the last `wsl.exe` session ends, so run them from one long `wsl.exe` session,
for example a scheduled task. Then `REMOTE=127.0.0.1:45991`.

The UI checks need the signed-in desktop session: a process that SSH starts has no desktop.
`task.ps1` runs `checks.py` as a scheduled task with "Run only when user is logged on", so it
starts in that session. It stops with an error when nobody is signed in. Check the console with
`limactl screenshot`.

Windows on Arm runs x64 programs under its own emulation, so an x64 build also runs in this VM.
Rosetta does not reach Windows guests, as it does Linux ones. The VM tests the native Arm64
build, which is what a Windows on Arm user runs.

## Windows: a GitHub runner

The Windows checks also run on a GitHub `windows-2025` runner (x64). The workflow
[windows-device-checks.yml](../.github/workflows/windows-device-checks.yml) runs only when
you start it. It never runs on pull requests or pushes. Start it on a branch:

```sh
gh workflow run windows-device-checks.yml --ref <branch>
gh run list --workflow windows-device-checks.yml --limit 1     # find the run ID
gh run watch <run-id>
gh run download <run-id> --name windows-device-checks --dir .build/device-checks/windows
```

The workflow builds the app in debug mode, installs tauri-driver and the msedgedriver that
matches the runner's WebView2 Runtime, and sets a WebView2 policy. Then it runs
`tools/device-checks/windows/checks.py`. It uploads the screenshots and logs as the artifact
`windows-device-checks`, also when a check fails.

## Setup pitfalls

| Pitfall | Reason |
|---|---|
| On a Mac, `tar` needs `COPYFILE_DISABLE=1`. | Without it, macOS `tar` adds `._` files, and they break the build in the VM. `lima.sh` sets it. |
| snixembed is built from source. | Ubuntu 24.04 has no package for it. Without a StatusNotifierItem host, the app's tray item has no menu to read. |
| Ubuntu check C looks for the tray item on the bus, not only in the watcher's list. | snixembed hosts the item, but its `RegisteredStatusNotifierItems` is always empty. The check then finds the item where libayatana-appindicator exports it (`/org/ayatana/NotificationItem/...`) and reads its menu. |
| Check B on Ubuntu needs dunst, started with `-print`. | Xvfb has no notification server. dunst reports the default action, and the app needs that for the click. dunst keeps no history of a notification closed by its action, so the check reads the `-print` log in `dunst.log`. |
| The Windows workflow sets a WebView2 policy (`AdditionalBrowserArguments`, `--remote-debugging-port=0`) for `moomux-tauri.exe` only. | wry always sets its own browser arguments, and they win over `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, which msedgedriver uses. Without the policy, the DevTools port never opens, and msedgedriver cannot attach. |
| Windows check A starts the app normally and attaches msedgedriver to it. | Under tauri-driver, msedgedriver sets `WEBVIEW2_USER_DATA_FOLDER`, which puts every webview in one data folder. The session browser needs its own folder, so it cannot open. The other checks use tauri-driver. |
| Windows check B turns Do not disturb off first. | The runner starts with Do not disturb on, which holds back every toast. |
| Windows check C reads the tray menu rows from screenshots. | UI Automation shows no names for the rows of this Win32 menu. The check clicks the session 1 row by its position. |
| Windows check D uses a real OLE drag from a WinForms window, driven by `SendInput` mouse events. | A drop must come from another program through OLE, as from Explorer. Script events in the page do not exercise WebView2's drop path. |
| The Windows toast and Do not disturb clicks use fixed coordinates. | The toast host shows no usable window rectangle. The coordinates fit the runner's 1024x768 screen. |
| `Page.select` closes open dialogs first. | Check D leaves the `SaveFile` alert open, and an open dialog makes the terminal pane inert, so the next check's session never attaches. |
| Check J focuses the session row from the script before Ctrl+, and Ctrl+R. | A click on a row moves the focus to the terminal, where these keys belong to the terminal by design. Check J closes Settings with Done, not `close()`, which would leave the pane hidden. |
| Ubuntu check I clicks Home in the folder picker before Ctrl+L. | The GTK picker opens on Recent, where typing searches. After the path and Return, Open picks the open folder. |
| The Windows image open needs no app on the runner. | See the opener stub above: the stub is `rundll32.exe`'s debugger during the image click. |

## What the checks found

PR 74 fixed these bugs:

- Ubuntu cookies after a sweep. wry keeps a data folder's browser context, cookies included,
  until the app quits ([tauri issue 14626](https://github.com/tauri-apps/tauri/issues/14626)).
  A session that came back with a swept session's ID got the old cookies. A swept session's
  next window now uses a new subfolder.
- Windows folder lock. WebView2 can keep a swept session's folder locked, so the folder is not
  removed at once. The new subfolder covers this on Windows too.
- Ubuntu remote drop. With Tauri's drag-drop event on, WebKitGTK sends the page no drop, so a
  drop onto a remote session did nothing. The page now reads each dropped path through
  `read_dropped_file` and uploads it.

Checks E to J found no app bug. They found these facts:

- Windows' opener rewrites `mergeright://open?url=…` to `mergeright://open/?url=…` before the
  handler gets it. MergeRight's Windows handler must accept the `/`.
- Paste is Ctrl+Shift+V on both platforms. Ctrl+V sends `^V` to the terminal, as in other
  terminals.

## Limits

- The Windows build is `target\debug`, which has no app ID. Windows labels its toasts
  "Windows PowerShell". An installed build shows "Moomux".
- Check D drags from a test drag source (a GTK window on Ubuntu, a WinForms window on
  Windows), not from a file manager.
- The demo core has no `SaveFile` handler. After the drop, the app shows an
  `unknown method "SaveFile"` alert. This alert is expected. The request at the core is the
  pass rule.
- Ubuntu check B uses dunst, and check C uses snixembed with stalonetray. The GNOME Shell
  notification and tray code is not exercised.
- Windows check E proves that the image's temporary copy reaches `rundll32`, not that an image
  app opens it. The web link goes the whole way, through `ShellExecute` to the stub.
- Check I runs on Ubuntu only. The Windows app has no local core: with no address, its
  `endpoint()` in `src-tauri/src/lib.rs` returns "Enter the tailnet hostname of your core", and
  `desktop_changes` (local Git reads) and the Unix socket exist only on Unix. A core in WSL is
  reachable only as a remote computer at `127.0.0.1:PORT`, so the Windows app uploads dropped
  files to it and cannot attach its own tmux client. Use the remote run below for it.
- Neither platform runs these checks in CI. Run them when a change touches the session
  browser, notifications, the tray, drag and drop, terminal links, the clipboard, fonts,
  MergeRight, shortcuts or the local core on Ubuntu or Windows.
