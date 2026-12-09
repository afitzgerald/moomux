# Moomux on Windows: setup guide

On Windows, the Moomux core runs inside Ubuntu on WSL2, and the Moomux app for Windows
connects to it. This guide takes a new PC from nothing to a working session. Plan on about 45
minutes, most of it the WSL install and downloads. Do the steps in order: each one needs the
one before it.

## How it fits together

```mermaid
flowchart TB
  subgraph PC["Windows 11 PC"]
    app["Moomux app for Windows<br/><small>the window you work in</small>"]
    wt["Windows Terminal<br/><small>shows sessions as tabs</small>"]
    subgraph WSL["Ubuntu on WSL2"]
      bridge["Bridge<br/><small>127.0.0.1:45876, Step 5</small>"]
      core["moomux serve<br/><small>the core, a background service</small>"]
      tmux["tmux<br/><small>one window per session</small>"]
      agents["Agent CLIs<br/><small>Claude Code, Codex, OpenCode</small>"]
    end
  end
  phone["iPhone or Android<br/><small>Moomux phone app</small>"]
  mac["Mac or another PC<br/><small>Moomux desktop app</small>"]
  app --> bridge --> core
  wt -- attaches --> tmux
  core --> tmux
  tmux -- runs --> agents
  phone -- Tailscale --> WSL
  mac -- Tailscale --> WSL
```

Everything that runs agents lives inside Ubuntu; Windows shows it. Phones and Macs reach the
same core over Tailscale.

**Where to run each command.** Blocks marked `powershell` run in a **Windows PowerShell** tab.
Blocks marked `bash` run in the **Ubuntu** tab. A Linux command such as `brew` or `socat` run in
PowerShell fails with "is not recognized as the name of a cmdlet".

## Before you start

- **Windows 11**, x64 or Arm64, with an account that can install software.
- **Virtualization turned on** in the PC's firmware (BIOS/UEFI). WSL2 runs a small VM and needs
  it.
- **About 10 GB free** for Ubuntu, the core, the agents and your repositories.
- **[Windows Terminal](https://aka.ms/terminal).** It is built into Windows 11; the core opens
  sessions as new tabs in it.
- **An account for each agent you use** (a Claude subscription, a ChatGPT account, or an API
  key). You sign in during Step 3.

## Step 1: install WSL2 and Ubuntu

1. Open **PowerShell as administrator** (right-click **Start**, then **Terminal (Admin)**) and
   run:

   ```powershell
   wsl --install -d Ubuntu
   ```

2. Restart Windows when asked. Ubuntu opens by itself afterwards. Create your Linux user name and
   password; `sudo` asks for this password later.
3. In PowerShell, check that Ubuntu runs on WSL **2**:

   ```powershell
   wsl --list --verbose
   ```

   The `VERSION` column must say `2`. If it says `1`, turn on virtualization in the firmware,
   then run `wsl --set-version Ubuntu 2`.
4. Open Ubuntu from Windows Terminal: click the **⌄** next to the **+** tab button and choose
   **Ubuntu**. Use this **Ubuntu** tab for every `bash` block in this guide.

## Step 2: prepare Ubuntu for background services

The core runs as a background service, so Ubuntu needs systemd and a user session bus. Run these
in the Ubuntu tab.

1. Turn on systemd:

   ```bash
   ps -p 1 -o comm=
   ```

   If it prints `systemd`, go to item 2. If it prints anything else, run:

   ```bash
   printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
   ```

   Then run `wsl --shutdown` in PowerShell, open the Ubuntu tab again, and check that
   `ps -p 1 -o comm=` now prints `systemd`.
2. Refresh the package list:

   ```bash
   sudo apt-get update
   ```

   It must finish with no lines that start with `E:`. If it says "Mirror sync in progress?",
   Ubuntu is publishing updates: wait 15–30 minutes and run it again. Skipping this makes the
   installs below fail with `404 Not Found`.
3. Install the session bus and the build tools, and have your services start with Ubuntu:

   ```bash
   sudo apt-get install -y dbus-user-session build-essential procps curl file git socat
   sudo loginctl enable-linger "$USER"
   sudo systemctl restart "user@$(id -u).service"
   ls -l "/run/user/$(id -u)/bus"
   ```

   The last command must list the bus file. Without `dbus-user-session`, which some WSL Ubuntu
   images leave out, starting the core in Step 3 fails with "Failed to connect to user scope
   bus". Homebrew needs the build tools, and the bridge in Step 5 needs `socat`.

## Step 3: install the core and your agents

Moomux installs through Homebrew, which also installs tmux and agent-usage (the Claude and
Codex quota display) and keeps them all up to date. Follow these items rather than the
instructions Homebrew prints.

1. Install Homebrew:

   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```

2. Add `brew` to your `PATH`, for this tab and for new ones:

   ```bash
   echo 'eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv)"' >> ~/.bashrc
   eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv)"
   brew --version
   ```

3. Install Moomux and agent-usage, and start both in the background:

   ```bash
   brew install afitzgerald/agent-usage/agent-usage erickgnclvs/moomux/moomux
   brew services start moomux
   brew services start agent-usage
   brew services list
   ```

   `brew services list` must show `moomux` as `started` and `agent-usage` as `scheduled` (it
   runs on a timer). From now on both start by themselves whenever Ubuntu starts.
4. Install the agents you use. Pick the lines you need:

   ```bash
   brew install --cask claude-code   # Claude Code
   brew install --cask codex         # Codex
   brew install opencode             # OpenCode
   ```

5. Sign in to each agent. Each command prints a sign-in link. If no browser opens by itself,
   copy the link into a browser on Windows, sign in there, and paste back any code the terminal
   asks for.

   ```bash
   claude auth login     # Claude subscription; --console for API billing, --sso for SSO
   codex login           # ChatGPT account; --device-auth if the browser step does not return
   opencode auth login   # choose a provider from the list, then follow its prompts
   ```

   Check that each one is signed in with `claude auth status`, `codex login status` or
   `opencode auth list`. To use an OpenAI API key instead of an account, run
   `printenv OPENAI_API_KEY | codex login --with-api-key`.

## Step 4: add a project and start a session

1. Set your Git name and email once:

   ```bash
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   ```

2. Put a repository in Ubuntu, under `~/src`. Keep repositories in Ubuntu, not under `/mnt/c`:
   it is much faster. Either clone one (the GitHub CLI handles sign-in for private
   repositories):

   ```bash
   brew install gh && gh auth login
   mkdir -p ~/src && cd ~/src
   gh repo clone OWNER/REPO
   ```

   or start a new one. Sessions branch from a commit, so give it a first one:

   ```bash
   mkdir -p ~/src/my-project && cd ~/src/my-project
   git init -b main
   git commit --allow-empty -m "Initial commit"
   ```

3. Run `moomux`, press `/` then `n`, and enter the project's **Linux path**, for example
   `~/src/REPO`. The core runs in Ubuntu, so it reads Linux paths only: a Windows path such as
   `C:\Users\…` or `\\wsl.localhost\Ubuntu\…` does not work. `pwd` in the repository's folder
   prints its path.
4. Press `n` to create a test session. Leave **Existing branch** and **Base branch** empty: the
   session gets a new branch from the repository's default branch.
5. Answer the agent's first-run questions in the session:
   - **"Do you trust this folder?"** Choose yes. Moomux starts the agent in the session's own
     folder, so this trusts only that project.
   - **"Bypass Permissions mode"** appears when the project has **Skip permission prompts** on.
     Its default, **No, exit**, closes Claude. Choose **Yes, I accept**; Claude Code remembers
     it. To have Claude ask before each command instead, turn the project setting off.

Each session works in its own Git worktree, at
`~/.local/share/moomux/worktrees/<project>/<session>`. From Windows, open
`\\wsl.localhost\Ubuntu\home\<your Linux user>\.local\share\moomux\worktrees` in File Explorer.
A project set to **One folder, no worktrees** works in the repository folder itself.

## Step 5: open the core to the Windows app

The core listens on a Unix socket inside Ubuntu, and the app connects only to loopback or
Tailscale addresses. A small bridge in Ubuntu puts the core on `127.0.0.1:45876`, and WSL forwards
that address to Windows. Set it up before you install the app, so the app finds the core the
first time it starts.

1. Create the bridge service:

   ```bash
   mkdir -p ~/.config/systemd/user
   cat > ~/.config/systemd/user/moomux-bridge.service <<'EOF'
   [Unit]
   Description=Moomux core on 127.0.0.1:45876 for the Windows app

   [Service]
   ExecStart=/usr/bin/socat -t 30 TCP-LISTEN:45876,bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:%h/.local/share/moomux/moomux.sock
   Restart=on-failure

   [Install]
   WantedBy=default.target
   EOF
   ```

   Keep `-t 30`. The app closes its side of the connection after each request, and with
   socat's default of 0.5 s the bridge drops slower replies: the app then shows "The computer
   disconnected before sending a complete reply."
2. Start it, have it start with Ubuntu, and check that it listens:

   ```bash
   systemctl --user daemon-reload
   systemctl --user enable --now moomux-bridge.service
   ss -ltn 'sport = :45876'
   ```

   The last command must list `127.0.0.1:45876`.

The bridge is open to every program on this PC, not only your Linux user.

## Step 6: install the Moomux app for Windows

The Windows app is a preview build. Its installers are test-signed, so Windows needs to trust its
certificate once.

1. Open the newest **Windows and Ubuntu** release (tag `desktop-v…`) in the
   [app's releases](https://github.com/afitzgerald/moomux-tauri/releases). Download
   `Moomux-Windows.cer` and the installer for your PC: `Moomux-VERSION-windows-x64-setup.exe`, or
   `…-windows-arm64-setup.exe` on an Arm laptop.
2. Trust the certificate: open `Moomux-Windows.cer`, choose **Install Certificate**, then
   **Current User**. Choose **Place all certificates in the following store**, select **Trusted
   Root Certification Authorities**, and finish.
3. Run the installer. The app needs Microsoft Edge WebView2, which Windows 11 already has.
4. Start **Moomux** from the Start menu. It opens **This PC (WSL)**, the core behind the bridge,
   and lists the session from Step 4. Add more projects there under **Settings → Projects →
   Add**, with the same Linux path as in Step 4.

Setup is done.

## Day to day

- **After a restart, or `wsl --shutdown`.** The core runs only while Ubuntu runs, so the tmux
  sessions end. Open the Ubuntu tab once; the core and the bridge start by themselves.
  Worktrees and saved sessions stay, and reopen from the app or `moomux`. To check:

  ```bash
  brew services list                                         # moomux: started
  systemctl --user status moomux-bridge.service --no-pager   # active (running)
  ```

- **Updates.** `brew upgrade` updates Moomux, agent-usage and the agents. `u` in `moomux` does
  the same for Moomux. The app's certificate is renewed every two years; trust the new one as
  in Step 6 when a release says so.

## Phones and other computers

Phones and other computers reach the core over [Tailscale](https://tailscale.com/download),
signed in to the same account. The core listens only on its machine's Tailscale address, and only
for devices signed in as you.

1. Install Tailscale **inside Ubuntu** and sign in, so the WSL distro is a device on your tailnet:

   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   ```

   If Windows also runs another VPN, such as a work VPN, Tailscale's DNS can clash with it, and
   names stop resolving in Ubuntu or through the other VPN. Stop Tailscale from taking over DNS:

   ```bash
   sudo tailscale set --accept-dns=false
   ```

   Tailscale names (MagicDNS) then don't resolve inside Ubuntu, so use Tailscale IPs from there.
   Other devices still reach this one by its Tailscale name.

2. With the core running, pair a phone: run `moomux pair` in Ubuntu and scan the code with the
   Moomux app on the phone. The first pair turns on `tailnet_listen` in
   `~/.config/moomux/config.toml`.
3. On a Mac or another PC, choose **Computer…** in the Moomux app and save the WSL device's
   Tailscale name or IP. The port is 45876.

Tailscale inside WSL2 has not yet been tested for this guide. If a step here does not work for
you, open an issue.

## Without Homebrew

The core also ships as a `.deb` package. Use it instead of Step 3, items 1–3; the agents still
install as in items 4–5 (or with their own installers).

1. Check the architecture: `dpkg --print-architecture` prints `amd64` (most PCs) or `arm64` (Arm
   laptops).
2. Download the matching `moomux_VERSION_ARCH.deb` and `checksums.txt` from the
   [core's releases](https://github.com/erickgnclvs/moomux/releases) into one folder.
3. Verify and install it from that folder, with your file name, and start the core:

   ```bash
   package=moomux_0.6.135_amd64.deb
   grep -F "  $package" checksums.txt | sha256sum --check &&
     sudo apt install "./$package"
   systemctl --user daemon-reload
   systemctl --user enable --now moomux.service
   ```

   The package also installs tmux, Git and SQLite. Install agent-usage yourself if you want the
   quota display. Where this guide says `sh.brew.moomux.service`, use `moomux.service`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `wsl --list --verbose` shows version 1 | Turn on virtualization in the PC's firmware, then `wsl --set-version Ubuntu 2`. |
| A Linux command "is not recognized as the name of a cmdlet" | It ran in PowerShell. Run it in the Ubuntu tab. |
| `apt-get install` fails with `404 Not Found` | Run `sudo apt-get update` until it finishes with no `E:` lines, then the install again (Step 2, item 2). |
| `apt-get update` says "File has unexpected size … Mirror sync in progress?" | Ubuntu is publishing updates. Wait 15–30 minutes and run `sudo apt-get update` again. |
| `brew install` stops with "No developer tools installed" | Do Step 2, item 3, then run `brew install` again. |
| `brew: command not found` | Run the two `brew shellenv` lines in Step 3, item 2, or open a new Ubuntu tab. |
| `moomux: command not found` | The `brew install` did not finish. Fix its error, run it again, then `moomux --version`. |
| `brew services start` fails with "Failed to connect to user scope bus" | Do Step 2 (the fix is usually `dbus-user-session`), then start the services again. |
| `systemctl --user` fails with "System has not been booted with systemd" | Do Step 2, item 1. |
| A `brew upgrade` stops with "Refusing to load formula … from untrusted tap" | Run `brew trust --formula afitzgerald/agent-usage/agent-usage` and retry. |
| The core does not find `claude` or another agent installed outside Homebrew (nvm, npm) | Run `systemctl --user edit sh.brew.moomux.service`, add a `[Service]` section with `Environment="PATH=..."` listing the agent's folder, then `systemctl --user restart sh.brew.moomux.service`. |
| Sessions do not open as Windows Terminal tabs | In Ubuntu, `printenv WT_SESSION` must print a value. If it is empty, add `WT_SESSION/u` to your Windows user `WSLENV` variable and open a new terminal. |
| The app says "The computer disconnected before sending a complete reply" (for example "Core settings unavailable", or when killing tmux) | The bridge is missing `-t 30`. Add it to `ExecStart` in `~/.config/systemd/user/moomux-bridge.service` as in Step 5, then run `systemctl --user daemon-reload && systemctl --user restart moomux-bridge.service`. If the error stays, see [WSL mirrored networking](#if-the-app-still-disconnects-wsl-mirrored-networking). |
| The app cannot reach **This PC (WSL)** | In Ubuntu, `systemctl --user status moomux-bridge.service sh.brew.moomux.service` must show both `active (running)`. Redo Step 5 if the bridge is missing. |
| The installer says the publisher is unknown, or will not run | Trust `Moomux-Windows.cer` first (Step 6, item 2), then run the installer again. |
| After `tailscale up`, names stop resolving in Ubuntu or through another VPN | Run `sudo tailscale set --accept-dns=false` in Ubuntu (see [Phones and other computers](#phones-and-other-computers)). |
| Sessions disappeared after a restart | Restarts end tmux sessions. Open the Ubuntu tab, then reopen the sessions from the app or `moomux`; worktrees are kept. |

### If the app still disconnects: WSL mirrored networking

Use this only if the app still shows "The computer disconnected before sending a complete reply"
after the bridge has `-t 30`. WSL2 normally forwards `127.0.0.1` from Windows into Ubuntu through
a relay. Mirrored networking removes the relay: Windows and Ubuntu share one network, and the app
reaches the bridge directly.

1. In PowerShell, turn it on and restart WSL:

   ```powershell
   Add-Content "$env:USERPROFILE\.wslconfig" "`n[wsl2]`nnetworkingMode=mirrored"
   wsl --shutdown
   ```

   If `.wslconfig` already has a `[wsl2]` section, add `networkingMode=mirrored` under it
   instead: open it with `notepad "$env:USERPROFILE\.wslconfig"`.
2. Open the Ubuntu tab, so the core and the bridge start again. Then try the app again.

To undo it, delete the `networkingMode=mirrored` line and run `wsl --shutdown`. Mirrored
networking changes networking for every WSL distro on the PC, not only Ubuntu.

## Sources

- [Moomux on Ubuntu and Windows 11](https://github.com/erickgnclvs/moomux/blob/main/docs/linux-windows.md):
  the core's own install guide
- [Core README: Pairing an iPhone](https://github.com/erickgnclvs/moomux#pairing-an-iphone)
- [Core releases](https://github.com/erickgnclvs/moomux/releases) and
  [app releases](https://github.com/afitzgerald/moomux-tauri/releases)
- [Trusting the Windows certificate](releasing.md)
