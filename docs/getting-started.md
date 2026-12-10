# Get started with Moomux

Moomux has two parts. The **core** is a background service that runs on the computer where your coding agents work. It keeps each agent session in a plain tmux session and its own git worktree. The **app** runs on Mac, iPhone, Android, Windows and Ubuntu. It shows which sessions need you, a live terminal, a chat view, the diff and the pull request status.

You need the core on one computer before any app shows your own sessions. Install the core first, then the app.

To look around first, install only the app and choose **Try the demo**. It shows sample sessions and changes nothing. Choose **Leave the demo** to return.

## Install the core

Run these commands on the computer that will run your agents. They work on macOS, Ubuntu and WSL2.

```sh
brew install afitzgerald/agent-usage/agent-usage erickgnclvs/moomux/moomux
brew services start moomux
brew services start agent-usage
```

- `moomux` is the core.
- `agent-usage` reports the agents' usage limits to the app.

The core needs `tmux` and `git`. It also needs at least one agent CLI: Claude Code, Codex or OpenCode.

For other install methods, see the [core repository](https://github.com/erickgnclvs/moomux).

Homebrew has two packages named `moomux`, from two taps. The formula `erickgnclvs/moomux/moomux` is the core. The cask `afitzgerald/moomux/moomux` is the Mac app.

## Install the app

The [releases page](https://github.com/afitzgerald/moomux-tauri/releases) lists every build.

### Mac

Needs macOS 27 or later on Apple silicon.

```sh
brew tap afitzgerald/moomux https://github.com/afitzgerald/moomux-tauri
brew install --cask afitzgerald/moomux/moomux
```

Or download `Moomux-<version>-arm64.dmg` from the newest `mac-v` release. Open it and drag Moomux to Applications.

### iPhone

Moomux for iPhone is a TestFlight beta. It needs iOS 27 or later. Ask for the invite link by [opening an issue](https://github.com/afitzgerald/moomux-tauri/issues/new).

### Android

Download the APK from the newest `android-v` release and sideload it. The APK is for arm64 phones.

### Windows

The Windows app is a preview build. The core runs in WSL2, not in Windows. [windows-setup.md](windows-setup.md) walks through the whole setup and takes about 45 minutes.

The installers are test-signed. [Windows test signing](releasing.md#windows-test-signing) explains how to trust the certificate.

### Ubuntu

The Ubuntu app is a preview build. Install the `.deb` from the newest `desktop-v` release.

## Add a project and start a session

Do this in Moomux on the computer that runs the core. A project is a git repo that Moomux cuts session worktrees from.

1. Open Moomux. If the list says "No projects yet", choose **Add a project…**. Otherwise choose **Settings…**, then **Projects**, then **Add**.
2. In **Repo path**, enter the path to the repo on the core's computer, for example `~/src/example`. On a Mac, **Choose…** opens a folder picker. **Name** defaults to the folder name.
3. Choose **Add**.
4. Choose **New…**. Pick the project, write a first prompt, and choose **Create session**.

The core creates a branch and a worktree, starts the agent in tmux, and the session appears in the list. The agent may ask first-run questions, such as whether to trust the folder. Answer them in the session's terminal.

On a phone, tap a row to open its live terminal. Tap **Details** to inspect a session without attaching. A parked row opens in Details with **Resume** and **Start fresh with…**.

## Pair a phone

Both devices must be on the same Tailscale network, signed in with the same account.

1. On the computer that runs the core, open Moomux and choose **Settings > General > Pair phone…**. Or run `moomux pair` in a terminal. Both show a QR code.
2. On the phone, tap the computer name at the top, then **Add computer > Scan QR code**. A new install opens this screen by itself. Scan the code. You can also open a `moomux://connect` link.
3. Check the name and address in the prompt, then choose **Connect**.

Links accept tailnet IPs, `*.ts.net` names and loopback. Enter other addresses by hand.

## Connect to another computer

Choose **Computer…** and save a hostname or IP address. The default TCP port is 45876. Use `host:port` or `[IPv6]:port` for another port.

Moomux connects only through [Tailscale](https://tailscale.com/download). The core listens only on your own tailnet. There is no Moomux account and no relay server. Your terminals never pass through anyone else's machine.

## Terminal renderer

Terminals use xterm.js by default. To use Ghostty on Mac or iPhone, choose **Settings > Terminal** on Mac, or turn on **Settings > Terminal Renderer > Use Ghostty** on iPhone. Every renderer takes its colors from the Ghostty config file on the connected computer, so you do not need Ghostty installed. The change applies to the next terminal you open.

| Platform | Terminal renderer |
|---|---|
| Mac | xterm.js (Ghostty optional) |
| iPhone | xterm.js (Ghostty optional) |
| Android | xterm.js |
| Windows | xterm.js |
| Ubuntu | xterm.js |

Local Mac terminals attach to tmux through a PTY. Remote and phone terminals use the core's streamed attach. Set `MOOMUX_STREAM_LOCAL=1` on the Mac to use the stream locally too. On the Mac, the app uses the core's Unix socket by default. Set `MOOMUX_SOCKET` to use another socket.

## Coming from the Swift app

Moomux replaces the earlier Swift app, `moomux-mac`. On first launch, Moomux imports settings once from the Swift app if it finds them. It imports your computers, snippets and display preferences. It does not import drafts or diff-tool commands.

The `moomux-mac` cask installs version 0.7.0 of this app, then gets no further updates. Switch to the `afitzgerald/moomux/moomux` cask in [Install the app](#mac).

## Troubleshooting

### The Moomux core isn't running

The app shows this, with "on this Mac", "on this computer" or "in WSL", when it cannot reach the core on its own computer. On a Mac and on Ubuntu it also shows the commands from [Install the core](#install-the-core), with a **Copy commands** button.

Run `brew services list` and check that `moomux` is started. If it is not, run `brew services start moomux`. The app reconnects by itself within a few seconds. The core's socket is `~/.local/share/moomux/moomux.sock`.

### Can't reach `<name>`

The app shows: "Can't reach `<name>`. Check that Tailscale is on, on this phone and on `<name>`, and that it's awake." The connection was refused or timed out. Turn Tailscale on for the phone and for the computer, and wake the computer.

### `<name>` refused this phone

The computer answered and then closed the connection. Sign in to Tailscale on the phone with the same account as the computer.

### A phone shows an old state or a late notification

Phones refresh in the background about every 15 minutes. Open the app to see the live state.

### Windows

See the troubleshooting table in [windows-setup.md](windows-setup.md#troubleshooting).
