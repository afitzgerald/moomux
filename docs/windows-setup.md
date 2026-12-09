# Moomux on Windows: setup guide

On Windows, the Moomux core runs inside Ubuntu on WSL2, and the Moomux app for Windows
connects to it. Plan on about 30 minutes, most of it the WSL install.

## How it fits together

```mermaid
flowchart TB
  subgraph PC["Windows 11 PC"]
    app["Moomux app for Windows<br/><small>the window you work in</small>"]
    wt["Windows Terminal<br/><small>shows sessions as tabs</small>"]
    subgraph WSL["Ubuntu on WSL2"]
      core["moomux serve<br/><small>the core, a systemd service</small>"]
      tmux["tmux<br/><small>one window per session</small>"]
      agents["Agent CLIs<br/><small>Claude Code, Codex, OpenCode</small>"]
    end
  end
  phone["iPhone or Android<br/><small>Moomux phone app</small>"]
  mac["Mac or another PC<br/><small>Moomux desktop app</small>"]
  app -- "This PC (WSL), Step 5" --> core
  wt -- attaches --> tmux
  core --> tmux
  tmux -- runs --> agents
  phone -- Tailscale --> WSL
  mac -- Tailscale --> WSL
```

Everything that runs agents lives inside Ubuntu; Windows shows it. Phones and Macs reach the
same core over Tailscale.

## Before you start

- **Windows 11**, x64 or Arm64, with an account that can install software.
- **Virtualization turned on** in the PC's firmware (BIOS/UEFI). WSL2 runs a small VM; without
  virtualization only WSL1 works, which is fine for a test VM but not recommended for daily use.
- **About 10 GB free** for Ubuntu, the core and your repositories.
- **[Windows Terminal](https://aka.ms/terminal).** It is built into Windows 11; the core opens
  sessions as new tabs in it.
- **The agent CLIs you use** (Claude Code, Codex, OpenCode), installed later inside Ubuntu, not
  on Windows.

## Step 1: install WSL2 and Ubuntu

1. Open **PowerShell as administrator** and run:

   ```powershell
   wsl --install -d Ubuntu
   ```

   `wsl --list --online` shows the other Ubuntu LTS versions if you want a specific one (24.04
   or 26.04).
2. Restart Windows when asked. Ubuntu opens by itself afterwards; create your Linux user name
   and password.
3. Check that Ubuntu runs on WSL **2**, not 1:

   ```powershell
   wsl --list --verbose
   ```

   The `VERSION` column must say `2`. If it says `1`, turn on virtualization in the firmware,
   then run `wsl --set-version Ubuntu 2`.
4. From now on, open Ubuntu from the **Ubuntu** profile in Windows Terminal. Keep your
   repositories in the Linux home folder (for example `~/src`), not under `/mnt/c`: it is much
   faster, and Windows can still reach the files at `\\wsl.localhost\Ubuntu`.

## Step 2: install the Moomux core inside Ubuntu

Run everything in this step in the Ubuntu tab, not in PowerShell. Use one of the two ways below,
not both.

**Homebrew on Linux** (preferred). It also installs tmux, Git and agent-usage, which shows Claude
and Codex quotas, and `u` in the TUI upgrades through it:

1. Install [Homebrew on Linux](https://docs.brew.sh/Homebrew-on-Linux) if Ubuntu does not have it
   yet, and follow its last lines to add `brew` to your `PATH`.
2. Install both formulae by their full names:

   ```bash
   brew install afitzgerald/agent-usage/agent-usage erickgnclvs/moomux/moomux
   moomux --version
   ```

   If a later upgrade stops with "Refusing to load formula … from untrusted tap", run
   `brew trust --formula afitzgerald/agent-usage/agent-usage` and retry.

**The .deb package** (if you'd rather not use Homebrew):

1. Check the architecture: `dpkg --print-architecture` prints `amd64` (most PCs) or `arm64` (Arm
   laptops).
2. Download the matching `moomux_VERSION_ARCH.deb` and `checksums.txt` from the
   [core's releases](https://github.com/erickgnclvs/moomux/releases) into one folder.
3. Verify and install it from that folder, with your file name:

   ```bash
   package=moomux_0.6.135_amd64.deb
   grep -F "  $package" checksums.txt | sha256sum --check &&
     sudo apt install "./$package"
   moomux --version
   ```

   The package also installs tmux, Git and SQLite. Install agent-usage yourself if you want the
   quota display.

Then install and sign in to your agent CLIs **inside Ubuntu**. Run `moomux` once, add a project
with `/` then `n`, and create a test session with `n`.

## Step 3: keep the core running in the background

The Moomux app talks to `moomux serve`, the background core, which runs as a systemd user
service.

1. Check that Ubuntu runs systemd: `ps -p 1 -o comm=` should print `systemd`. If not, add this to
   `/etc/wsl.conf` inside Ubuntu, then run `wsl --shutdown` in PowerShell and reopen Ubuntu:

   ```ini
   [boot]
   systemd=true
   ```

2. Start the core and have it start with Ubuntu.
   - **Homebrew:**

     ```bash
     brew services start moomux
     brew services start agent-usage
     ```

   - **.deb:**

     ```bash
     systemctl --user daemon-reload
     systemctl --user enable --now moomux.service
     journalctl --user -u moomux.service
     ```

3. If an agent is not found from the service (installed through nvm, npm or Homebrew with slow
   shell start-up), run `systemctl --user edit moomux.service` (Homebrew:
   `homebrew.moomux.service`), add a `[Service]` section with `Environment="PATH=..."` listing its
   folder, and restart the service.

The core lives only while Ubuntu runs: `wsl --shutdown` or restarting Windows stops it and its
tmux sessions. Worktrees and saved sessions stay, and reopen afterwards.

## Step 4: install the Moomux app for Windows

The Windows app is a preview build. Its installers are test-signed, so Windows needs to trust its
certificate once.

1. Open the newest **Windows and Ubuntu** release (tag `desktop-v…`) in the
   [app's releases](https://github.com/afitzgerald/moomux-tauri/releases). Download
   `Moomux-Windows.cer` and the installer for your PC: `Moomux-VERSION-windows-x64-setup.exe`, or
   `…-windows-arm64-setup.exe` on an Arm laptop.
2. Trust the certificate: open `Moomux-Windows.cer`, choose **Install Certificate**, then
   **Current User**. Choose **Place all certificates in the following store**, select **Trusted
   Root Certification Authorities**, and finish. Repeat with the new certificate when it is
   renewed, every two years.
3. Run the installer. The app needs Microsoft Edge WebView2, which Windows 11 already has.
4. Start **Moomux** from the Start menu.

## Step 5: connect the app to the core in WSL

The core listens on a Unix socket inside Ubuntu, and the app connects only to loopback or
Tailscale addresses. A small bridge in Ubuntu puts the core on `127.0.0.1:45876`, and WSL forwards
that address to Windows.

1. Install the bridge tool in Ubuntu: `sudo apt install socat`.
2. Create `~/.config/systemd/user/moomux-bridge.service` with:

   ```ini
   [Unit]
   Description=Moomux core on 127.0.0.1:45876 for the Windows app

   [Service]
   ExecStart=/usr/bin/socat TCP-LISTEN:45876,bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:%h/.local/share/moomux/moomux.sock
   Restart=on-failure

   [Install]
   WantedBy=default.target
   ```

3. Start it and have it start with Ubuntu:

   ```bash
   systemctl --user daemon-reload
   systemctl --user enable --now moomux-bridge.service
   ```

4. The Moomux app opens **This PC (WSL)**, the core behind the bridge, when no other computer is
   selected. To go back to it later, choose it under **Computer…**. Moomux 0.7 and earlier have no
   such entry: save `127.0.0.1` there instead.

The bridge is open to every program on this PC, not only your Linux user. This route was tested
with WSL1 on a Windows 11 test VM; WSL2 forwards `127.0.0.1` to Windows the same way by default.

## Phones and other computers

Phones and other computers reach the core over [Tailscale](https://tailscale.com/download),
signed in to the same account. The core listens only on its machine's Tailscale address, and only
for devices signed in as you.

1. Install Tailscale **inside Ubuntu** and sign in, so the WSL distro is a device on your tailnet:

   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   ```

2. With the core running, pair a phone: run `moomux pair` in Ubuntu and scan the code with the
   Moomux app on the phone. The first pair turns on `tailnet_listen` in
   `~/.config/moomux/config.toml`.
3. On a Mac or another PC, choose **Computer…** in the Moomux app and save the WSL device's
   Tailscale name or IP. The port is 45876.

Tailscale inside WSL2 has not yet been tested for this guide. If a step here does not work for
you, open an issue.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `wsl --list --verbose` shows version 1 | Turn on virtualization in the PC's firmware, then `wsl --set-version Ubuntu 2`. |
| `systemctl --user` fails with "System has not been booted with systemd" | Add `[boot]` / `systemd=true` to `/etc/wsl.conf`, run `wsl --shutdown`, reopen Ubuntu. |
| The core does not find `claude` or another agent | Add the agent's folder to the service `PATH` with `systemctl --user edit moomux.service` (Homebrew: `homebrew.moomux.service`), then restart it. |
| Sessions do not open as Windows Terminal tabs | In Ubuntu, `printenv WT_SESSION` must print a value. If it is empty, add `WT_SESSION/u` to your Windows user `WSLENV` variable and open a new terminal. |
| The installer says the publisher is unknown, or will not run | Trust `Moomux-Windows.cer` first (Step 4), then run the installer again. |
| Sessions disappeared after a restart | `wsl --shutdown` and Windows restarts end tmux sessions. Reopen them from the app or `moomux`; worktrees are kept. |

## Sources

- [Moomux on Ubuntu and Windows 11](https://github.com/erickgnclvs/moomux/blob/main/docs/linux-windows.md):
  the core's own install guide
- [Core README: Pairing an iPhone](https://github.com/erickgnclvs/moomux#pairing-an-iphone)
- [Core releases](https://github.com/erickgnclvs/moomux/releases) and
  [app releases](https://github.com/afitzgerald/moomux-tauri/releases)
- [Trusting the Windows certificate](releasing.md)
