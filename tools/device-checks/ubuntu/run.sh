#!/usr/bin/env bash
# Runs the Ubuntu device checks A to J on a virtual display (docs/device-checks.md).
#
#   tools/device-checks/ubuntu/run.sh [out-dir]
#
# Build the app first (npm run build, then cargo build -p moomux-tauri). Needs Xvfb, dbus,
# dunst, stalonetray, snixembed, xdotool, ImageMagick, tmux, xclip, tauri-driver and WebKitWebDriver;
# lima.sh installs them. Screenshots and logs go to out-dir, $DEVICE_CHECKS_OUT or
# .build/device-checks/ubuntu/. Stops everything it started and exits 1 if a check fails.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out=${1:-${DEVICE_CHECKS_OUT:-$repo/.build/device-checks/ubuntu}}
mkdir -p "$out"
out=$(cd "$out" && pwd)
export PATH="$HOME/.cargo/bin:$PATH"

if [[ -z ${DEVICE_CHECKS_BUS:-} ]]; then
  # Outside the bus: start the display, then run this script again inside a private session bus.
  display=:99
  Xvfb "$display" -screen 0 1920x1080x24 -nolisten tcp >"$out/xvfb.log" 2>&1 &
  xvfb=$!
  trap 'kill "$xvfb" 2>/dev/null || true' EXIT
  for _ in $(seq 50); do
    [[ -e /tmp/.X11-unix/X99 ]] && break
    sleep 0.1
  done
  DISPLAY=$display DEVICE_CHECKS_BUS=1 dbus-run-session -- "$0" "$out"
  exit
fi

# Inside the bus: the notification server and the tray host, then the checks.
started=()
cleanup() {
  for pid in "${started[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT
# -print logs each notification, which check B reads.
dunst -print >"$out/dunst.log" 2>&1 &
started+=("$!")
# snixembed hosts StatusNotifierItems as XEmbed icons in stalonetray. The geometry puts the
# first icon's centre at (1716, 16), where checks.py right-clicks it.
stalonetray --geometry 1x1+1700+0 --icon-size 32 >"$out/stalonetray.log" 2>&1 &
started+=("$!")
sleep 1
snixembed >"$out/snixembed.log" 2>&1 &
started+=("$!")
sleep 1
python3 -u "$here/checks.py" "$out" 2>&1 | tee "$out/checks.log"
