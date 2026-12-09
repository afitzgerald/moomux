#!/usr/bin/env bash
# Runs the Windows device checks in a Lima Windows 11 Arm64 VM from a Mac (docs/device-checks.md).
#
#   WINDOWS_ISO=~/Downloads/Win11_Arm64.iso [WINDOWS_ISO_SHA256=<hash>] \
#     tools/device-checks/windows/lima.sh [out-dir]
#
# The first run installs Windows from the ISO (WINDOWS_ISO, checked against WINDOWS_ISO_SHA256
# when set); it can take 45 minutes. Later runs need no ISO and start the VM when it is stopped.
# The Mac cross-builds the aarch64 debug app (cargo-xwin) and tauri-driver, copies them with the
# checks into ~/moomux in the guest, and installs the guest's tools (provision.ps1, skipped steps
# when done). The checks run in the signed-in desktop session through a scheduled task. Results
# come back to out-dir, default .build/device-checks/windows/. Exits 1 if a check fails. Stops the
# VM at the end unless KEEP_VM=1. REMOTE=HOST:PORT runs only the remote check against that core
# (Lima's user network makes the Mac 192.168.5.2 to the guest).
set -euo pipefail

vm=${LIMA_VM:-moomux-windows}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out=${1:-$repo/.build/device-checks/windows}
mkdir -p "$out"
out=$(cd "$out" && pwd)   # absolute: the script changes directory
cache=$repo/.build/device-checks/windows-cache
target=aarch64-pc-windows-msvc
copy=(limactl copy --backend=scp)
# Windows' OpenSSH runs a command through cmd.exe, with the home folder as the directory. limactl
# single-quotes its arguments, which cmd passes on literally: give powershell only -File and a
# path with no spaces or quotes, never -Command.
guest=(limactl shell "$vm" -- powershell -NoProfile -ExecutionPolicy Bypass -File)

if ! grep -qx "$vm" <<<"$(limactl list --quiet)"; then
  : "${WINDOWS_ISO:?Set WINDOWS_ISO to the Windows 11 Arm64 ISO (docs/device-checks.md)}"
  if [[ -n ${WINDOWS_ISO_SHA256:-} ]]; then
    actual=$(shasum -a 256 "$WINDOWS_ISO" | cut -d' ' -f1)
    [[ $actual == "$(tr '[:upper:]' '[:lower:]' <<<"$WINDOWS_ISO_SHA256")" ]] ||
      { echo "SHA-256 of $WINDOWS_ISO is $actual, not $WINDOWS_ISO_SHA256" >&2; exit 1; }
  fi
  limactl start --yes --timeout=45m --name="$vm" --arch=aarch64 --cpus=2 --memory=4 --disk=64 \
    --set ".images = [{\"location\": \"$WINDOWS_ISO\", \"arch\": \"aarch64\"}]" template:windows-11
elif [[ $(limactl list --format '{{.Status}}' "$vm") != Running ]]; then
  limactl start --yes --timeout=45m "$vm"
fi
[[ ${KEEP_VM:-} == 1 ]] || trap 'limactl stop "$vm"' EXIT

# Build on the Mac. cargo-xwin downloads the Windows SDK on first use.
PATH="$(brew --prefix llvm)/bin:$(brew --prefix lld)/bin:$PATH"
export PATH XWIN_ARCH=aarch64 CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0
cd "$repo"
[[ -d node_modules ]] || npm ci
npm run build
cargo xwin build -p moomux-tauri --target $target --locked
# tauri-driver 2.2.0, as in the workflow. `cargo xwin` has no install, so use its environment.
if [[ ! -f $cache/bin/tauri-driver.exe ]]; then
  (
    eval "$(cargo xwin env --target $target)"
    cargo install tauri-driver --version 2.2.0 --locked --target $target --root "$cache"
  )
fi

# The guest gets the layout checks.py expects: target/debug, tests/, tools/device-checks/.
stage=$cache/moomux
rm -rf "$stage"
mkdir -p "$stage/target/debug" "$stage/bin" "$stage/tools"
cp "${CARGO_TARGET_DIR:-$repo/target}/$target/debug/moomux-tauri.exe" "$stage/target/debug/"
cp "$cache/bin/tauri-driver.exe" "$stage/bin/"
rsync -a --exclude __pycache__ tests "$stage/"
rsync -a --exclude __pycache__ tools/device-checks "$stage/tools/"
"${copy[@]}" -r "$stage" "$vm:./"

"${guest[@]}" moomux/tools/device-checks/windows/provision.ps1
code=0
"${guest[@]}" moomux/tools/device-checks/windows/task.ps1 ${REMOTE:+-Remote "$REMOTE"} || code=$?

rm -rf "$out"
mkdir -p "$(dirname "$out")"
"${copy[@]}" -r "$vm:device-checks-out" "$out"
echo "Results in $out"
exit "$code"
