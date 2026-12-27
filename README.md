<p align="center"><img src="src-tauri/icons/icon.png" width="112" alt="The Moomux icon: a cow with a terminal prompt for a nose"></p>
<h1 align="center">Moomux</h1>
<p align="center"><b>Start, steer and review coding agents from any device.</b></p>
<p align="center">
  <a href="docs/getting-started.md">Get started</a> ·
  <a href="#install">Install</a> ·
  <a href="docs/platform-parity.md">What works where</a> ·
  <a href="https://github.com/erickgnclvs/moomux">The core</a>
</p>

<p align="center">
  <img src="docs/images/mac.png" width="74%" alt="Moomux on a Mac: sessions grouped by project, a chat with a coding agent, and the session's branch, changes and pull request checks">
  <img src="docs/images/iphone.png" width="21%" alt="Moomux on an iPhone: the session list with each session's state">
</p>

Moomux runs Claude Code, Codex and OpenCode on your own computer. Each task gets its own
git worktree and a plain tmux session. The apps for Mac, iPhone, Android, Windows and Ubuntu
show which sessions need you. From any of them you can chat with the agent, read the diff
and check the pull request.

## What you can do

- **Start a session from any device.** Pick a project, an agent and a first prompt. The core
  cuts a branch and a worktree and starts the agent in tmux.
- **See which sessions need you.** Every session shows its state: working, needs input, done
  or parked. The Mac menu bar and the Windows and Ubuntu tray count the ones that wait.
  Phones notify you.
- **Open a session in Chat.** Sessions open in Terminal by default. Turn on
  **Open in Chat by Default** in Settings on this device to change that.
  Switching views overrides the default for that session. With older hosts, choose
  **Open in Chat** from the session menu. Claude supports messages, attachments
  and voice input.
- **Reply to Codex in Chat.** The message box appears when the core can verify the
  active conversation on the shared Codex server. While Codex works, type a
  follow-up. When you see **Adds to the current reply**, **Send** gives Codex
  that message right away. This needs a compatible core and Codex 0.177.4 or
  later. Otherwise you can draft and send when Codex finishes. Chat keeps your
  draft if it needs to check the conversation again.
  Choose **Stop** or press **Escape** to interrupt the current turn and keep your
  draft. Stop appears when the core can verify that turn. Separate Codex processes
  and conversations you pick from a list stay **Read only**. Chat explains when
  the computer running Codex needs an update. Choose **Switch chat** to check for
  the active conversation or **Refresh** to reload the one you picked.
- **Answer a Codex question.** When you see **Answer here**, open the question
  and choose one of the listed answers. **Back** or **Escape** closes the
  choices without answering or stopping the turn. Your draft stays in the
  message box. If the question changes or Chat can’t confirm your answer, use
  **Check again** to see the current choices.
  Chat never sends the answer again automatically. This requires a compatible
  core and a shared Codex server running 0.177.4 or later. Handle approvals,
  custom answers and questions with multiple parts in Codex.
- **Pick up where you left off.** After Stop, review any unsent message before you
  add it to your draft or set it aside. Drafts stay with their conversation. If a
  connection drops during a send, review the messages in Chat before sending again.
- **Find a message.** Use the magnifying glass in Chat or press ⌘F on Mac and
  Ctrl+F on Windows or Ubuntu. Typing searches loaded messages.
  Choose **Search earlier** to look further back in Claude or Codex when
  the core provides older messages. You can also **Load earlier messages**
  at the top of the chat, including in a read-only conversation.
  **Go to message** takes you to the match.
  **Cancel** returns you to where you were reading.
- **Review before you merge.** Read the working tree, the unpushed commits and the history.
  Choose **Unpushed → All changes** to review the combined diff, including commits
  beyond the first page. Uncommitted edits stay in **Working tree**.
  The pull request's state, checks and unresolved comments sit beside the session.
- **Open the session's dev server.** From a phone or another computer, the session's
  `localhost` links open in a private in-app browser that goes through your computer.
- **Keep plain tmux.** Quit Moomux and every session keeps running. `tmux attach` still works.
- **Stay on your own network.** The apps reach your computer only over your Tailscale
  network. There is no account and no relay server.

## Install

Moomux has two parts. The **core** runs on the computer where your agents work. The **app**
runs on each device you want to use. On a Mac that does both:

```sh
# The core, and the usage reporter it depends on
brew install afitzgerald/agent-usage/agent-usage erickgnclvs/moomux/moomux
brew services start moomux
brew services start agent-usage

# The app
brew tap afitzgerald/moomux https://github.com/afitzgerald/moomux
brew install --cask afitzgerald/moomux/moomux
```

Open Moomux, add a project, and start a session. Then
[pair a phone](docs/getting-started.md#pair-a-phone) by scanning a QR code.

To look around before you install the core, open the app and choose **Try the demo**. It shows
sample sessions.

| Platform | Get the app | Status |
|---|---|---|
| Mac (macOS 27 or later, Apple silicon) | The cask above, or the DMG from a [`mac-v` release](https://github.com/afitzgerald/moomux/releases?q=mac-v) | Signed and notarized |
| iPhone (iOS 27 or later) | TestFlight: [ask for an invite](docs/getting-started.md#iphone) | Beta |
| Android (arm64) | The APK from an [`android-v` release](https://github.com/afitzgerald/moomux/releases?q=android-v) | Sideload |
| Windows (x64 and arm64) | The installer from a [`desktop-v` release](https://github.com/afitzgerald/moomux/releases?q=desktop-v), then the [Windows setup](docs/windows-setup.md) | Preview |
| Ubuntu (amd64 and arm64) | The `.deb` from a [`desktop-v` release](https://github.com/afitzgerald/moomux/releases?q=desktop-v) | Preview |

[Get started](docs/getting-started.md) has the steps for each platform, pairing and
troubleshooting.

## How Moomux fits together

```
 your computer                              your devices
┌───────────────────────────────┐
│ core (moomux serve)           │◀─ Unix socket ─ the app on the same computer
│   tmux sessions               │
│   git worktrees               │◀─ Tailscale ─── iPhone, Android, Windows,
│   Claude Code, Codex, OpenCode│                 Ubuntu, other Macs
└───────────────────────────────┘
```

| Part | What it does | Repository |
|---|---|---|
| Core | Runs the sessions: tmux, worktrees, agents and their state. Also a terminal UI. | [erickgnclvs/moomux](https://github.com/erickgnclvs/moomux) |
| Apps | Mac, iPhone, Android, Windows and Ubuntu, from one Tauri 2 codebase | This repository |
| agent-usage | Reports each agent's usage limits to the apps | [afitzgerald/agent-usage](https://github.com/afitzgerald/agent-usage) |
| glass-controls | The Liquid Glass controls the apps share | [afitzgerald/glass-controls](https://github.com/afitzgerald/glass-controls) |

## Good to know

- **Phones poll.** A phone asks your computer for news about every 15 minutes in the
  background, so a notification can be late. An open app is live.
- **Tailscale is required** for every device except the computer that runs the core.
  [Connect to another computer](docs/getting-started.md#connect-to-another-computer) says why.
- **Windows and Ubuntu are preview builds.** [What works where](docs/platform-parity.md)
  lists every difference.

## Docs

- [Get started](docs/getting-started.md): install, pair, connect, troubleshoot
- [Windows setup](docs/windows-setup.md)
- [What works where](docs/platform-parity.md)
- [Develop Moomux](docs/development.md), [Contributing](CONTRIBUTING.md) and
  [Architecture](docs/architecture.md)
- [Releasing](docs/releasing.md) and [Security](SECURITY.md)

## License

MIT. See [LICENSE](LICENSE). Bundled third-party software is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
