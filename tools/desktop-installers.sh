#!/usr/bin/env bash
# Shared by the local release command and the manual Actions workflow.
desktop_dockerfile="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ubuntu.Dockerfile"

homebrew_release_version() (
    set -euo pipefail
    git fetch -q --no-tags origin main
    git show FETCH_HEAD:Casks/moomux.rb | ruby -e '
      version = STDIN.read[/^  version "([0-9]+\.[0-9]+\.[0-9]+)"$/, 1]
      abort "The published Moomux cask has no release version" unless version
      puts version'
)

mac_release_commit() (
    set -euo pipefail
    git fetch -q --no-tags origin "refs/tags/mac-v$1"
    git rev-parse 'FETCH_HEAD^{commit}'
)

# Writes version $1 into src-tauri/tauri.conf.json in the current tree. The UI bundles that
# file's version for What's New and the update notice, so `--config` alone is not enough.
# tools/release.sh puts the tracked file back on exit.
stamp_version() {
    perl -0pi -e 's/"version":\s*"[0-9.]+"/"version": "'"$1"'"/' src-tauri/tauri.conf.json
}

build_desktop_installer() (
    set -euo pipefail
    target=$1 version=$2 out=$3
    case "$target" in
        aarch64-unknown-linux-gnu) arch=arm64; bundle=deb ;;
        x86_64-unknown-linux-gnu) arch=amd64; bundle=deb ;;
        aarch64-pc-windows-msvc) arch=arm64; bundle=nsis ;;
        x86_64-pc-windows-msvc) arch=x64; bundle=nsis ;;
        *) echo "Unsupported installer target: $target" >&2; exit 2 ;;
    esac
    mkdir -p "$out"
    stamp_version "$version"
    if [[ $(uname -s) = Darwin && $bundle = deb ]]; then
        docker buildx build --platform "linux/$arch" -f "$desktop_dockerfile" \
            --build-arg "VERSION=$version" --output "type=local,dest=$out" .
        return
    fi

    command=(cargo tauri build)
    if [[ $(uname -s) = Darwin ]]; then
        PATH="$(brew --prefix llvm)/bin:$(brew --prefix lld)/bin:$PATH"
        command+=(--runner cargo-xwin)
    fi
    target_dir=${CARGO_TARGET_DIR:-$PWD/target}
    command+=(--target "$target" --bundles "$bundle")
    if [[ $bundle = nsis ]]; then
        signing_config=${MOOMUX_WINDOWS_SIGN_CONFIG:-}
        if [[ -z $signing_config && $(uname -s) = Darwin ]]; then
            signing_dir="$HOME/.local/share/moomux/windows-test-signing"
            if [[ -s $signing_dir/tauri.json && -s $signing_dir/cert.pem ]]; then
                signing_config="$signing_dir/tauri.json"
                openssl x509 -in "$signing_dir/cert.pem" -outform DER \
                    -out "$out/Moomux-Windows.cer"
            fi
        fi
        if [[ -z $signing_config ]]; then
            echo "Windows signing setup is missing. See docs/releasing.md." >&2
            exit 1
        fi
        command+=(--config "$signing_config")
    fi
    "${command[@]}" -- --locked
    path="$target_dir/$target/release/bundle/$bundle/Moomux_${version}_${arch}"
    if [[ $bundle = deb ]]; then
        cp "$path.deb" "$out/Moomux-${version}-ubuntu-$arch.deb"
    else
        cp "$path-setup.exe" "$out/Moomux-${version}-windows-$arch-setup.exe"
    fi
)

# $3 picks the installers: windows, ubuntu, or both (the default).
build_desktop_installers() {
    local version=$1 out=$2 kind=${3:-both} target targets=()
    if [[ $kind != ubuntu ]]; then targets+=(x86_64-pc-windows-msvc aarch64-pc-windows-msvc); fi
    if [[ $kind != windows ]]; then targets+=(x86_64-unknown-linux-gnu aarch64-unknown-linux-gnu); fi
    for target in "${targets[@]}"; do
        build_desktop_installer "$target" "$version" "$out"
    done
}

# Windows and Ubuntu share the desktop-vX.Y.Z release. The first kind published creates it,
# and the other uploads into it, so either can be published, or republished, on its own.
# Only the mac-v release is marked latest, because the Mac app's update notice reads it.
publish_desktop_installers() {
    local build=$1 version=$2 dir=$3 commit=$4 kind=${5:-both} assets=()
    if [[ $kind != ubuntu ]]; then
        assets+=("$dir/Moomux-${version}-"windows-{x64,arm64}-setup.exe)
        # Only the local test-signing fallback writes this certificate.
        if [[ -f $dir/Moomux-Windows.cer ]]; then assets+=("$dir/Moomux-Windows.cer"); fi
    fi
    if [[ $kind != windows ]]; then assets+=("$dir/Moomux-${version}-"ubuntu-{amd64,arm64}.deb); fi
    publish_release_assets "desktop-v$version" "Windows and Ubuntu $version (build $build)" "$commit" "${assets[@]}"
}

# Uploads assets into release <tag>, replacing any of the same name, or creates it when it does
# not exist yet, so a failed upload or a rebuild can be published again. Never marked latest:
# only the mac-v release is, because the Mac app's update notice reads it.
publish_release_assets() {
    local tag=$1 title=$2 commit=$3
    shift 3
    if gh release view "$tag" --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1; then
        gh release upload "$tag" --repo "$GITHUB_REPOSITORY" --clobber "$@"
    else
        gh release create "$tag" --repo "$GITHUB_REPOSITORY" --target "$commit" \
            --title "$title" --generate-notes --latest=false "$@"
    fi
}
