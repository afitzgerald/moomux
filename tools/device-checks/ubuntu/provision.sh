#!/usr/bin/env bash
# Installs what the Ubuntu device checks need on Ubuntu 24.04. lima.sh runs it inside the VM.
# It does nothing when this file has not changed since its last run.
set -euo pipefail

stamp="$HOME/.device-checks-provisioned"
want=$(sha256sum "${BASH_SOURCE[0]}" | cut -d' ' -f1)
if [[ -f $stamp && $(cat "$stamp") == "$want" ]]; then
  exit 0
fi

sudo apt-get update
# The CI job's build dependencies, then the display, notification and tray tools, then
# snixembed's build dependencies (it is not packaged for noble).
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y \
  build-essential cmake file pkg-config libwebkit2gtk-4.1-dev libxdo-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev libfontconfig1-dev curl git xz-utils \
  xvfb dbus webkit2gtk-driver dunst stalonetray xdotool imagemagick libglib2.0-bin tmux xclip xdg-utils \
  python3-gi gir1.2-gtk-3.0 \
  valac libgtk-3-dev libdbusmenu-gtk3-dev

# Ubuntu's own Node is too old for the UI build, so take the official one.
case $(uname -m) in
  x86_64) arch=x64 ;;
  aarch64) arch=arm64 ;;
  *) echo "Unsupported machine $(uname -m)" >&2; exit 1 ;;
esac
dist=https://nodejs.org/dist/latest-v24.x
tarball=$(curl -fsSL "$dist/SHASUMS256.txt" | awk -v want="linux-$arch.tar.xz" '$2 ~ want"$" {print $2}')
curl -fsSL "$dist/$tarball" | sudo tar -xJ -C /usr/local --strip-components=1

if ! command -v cargo >/dev/null && [[ ! -x $HOME/.cargo/bin/cargo ]]; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
fi
export PATH="$HOME/.cargo/bin:$PATH"
command -v tauri-driver >/dev/null || cargo install tauri-driver --version 2.2.0 --locked

if ! command -v snixembed >/dev/null; then
  build=$(mktemp -d)
  git clone --depth 1 https://git.sr.ht/~steef/snixembed "$build/snixembed"
  make -C "$build/snixembed"
  sudo make -C "$build/snixembed" install
  rm -rf "$build"
fi

echo "$want" >"$stamp"
