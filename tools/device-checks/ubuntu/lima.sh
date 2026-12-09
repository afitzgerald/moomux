#!/usr/bin/env bash
# Runs the Ubuntu device checks in a Lima VM from a Mac (docs/device-checks.md).
#
#   tools/device-checks/ubuntu/lima.sh [out-dir]
#
# Creates the VM on first use and starts it when it is stopped. Copies the working tree
# (tracked and untracked files, not ignored ones) into ~/src in the VM, installs the tools
# (provision.sh, skipped when unchanged), builds and runs run.sh. Cargo's target folder and
# node_modules stay in the VM, so a re-run rebuilds only what changed. Screenshots and logs
# come back to out-dir, default .build/device-checks/ubuntu/. Exits 1 if a check fails.
set -euo pipefail

vm=${LIMA_VM:-moomux-ubuntu}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out=${1:-$repo/.build/device-checks/ubuntu}

if ! grep -qx "$vm" <<<"$(limactl list --quiet)"; then
  limactl start --tty=false --name="$vm" --vm-type=vz --rosetta --cpus=2 --memory=4 --disk=60 template://ubuntu-24.04
elif [[ $(limactl list --format '{{.Status}}' "$vm") != Running ]]; then
  limactl start --tty=false "$vm"
fi

# COPYFILE_DISABLE stops macOS tar from adding ._ files, which break the build. Extracted
# files keep their times, so cargo and the lock check below see only real changes.
(cd "$repo" && git ls-files -z --cached --others --exclude-standard |
  COPYFILE_DISABLE=1 tar --null -T - -cf -) |
  limactl shell "$vm" -- bash -c 'mkdir -p ~/src && tar -xf - -C ~/src'

# These scripts run in the VM's shell, so their variables expand there.
# shellcheck disable=SC2016
limactl shell "$vm" -- bash -c '
  set -euo pipefail
  cd ~/src
  tools/device-checks/ubuntu/provision.sh
  export PATH="$HOME/.cargo/bin:$PATH"
  lock=$(sha256sum package-lock.json | cut -d" " -f1)
  if [[ ! -d node_modules || $(cat node_modules/.lock-sha 2>/dev/null) != "$lock" ]]; then
    npm ci
    echo "$lock" >node_modules/.lock-sha
  fi
  npm run build
  cargo build -p moomux-tauri
  rm -rf ~/device-checks-out
'

code=0
# shellcheck disable=SC2016
limactl shell "$vm" -- bash -c '"$HOME/src/tools/device-checks/ubuntu/run.sh" "$HOME/device-checks-out"' || code=$?

mkdir -p "$out"
# shellcheck disable=SC2016
limactl shell "$vm" -- bash -c 'tar -cf - -C "$HOME/device-checks-out" .' | tar -xf - -C "$out"
echo "Results in $out"
exit "$code"
