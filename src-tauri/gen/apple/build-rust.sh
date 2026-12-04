#!/bin/sh
# Xcode's "Build Rust Code" phase: builds the app crate as a static library for each
# architecture and copies it to Externals/<arch>/<configuration>/libapp.a, where the target
# links it. Tauri's own `cargo tauri ios xcode-script` only works while `cargo tauri ios
# build` or `dev` is running, so it is used only then. A plain `xcodebuild archive`
# (tools/release.sh, tools/dev-install.sh) builds the library here instead. It embeds dist/ and does not
# build it: run `npm run build` first.
set -eu

# `cargo tauri ios dev` and `build` write this file while they run and serve their options
# (dev server URL, features, --config) from it. Let the CLI build so those apply.
if [ -f "$SRCROOT/.tauri/cli-options-server.json" ]; then
    # FORCE_COLOR and ARCHS are several words on purpose.
    # shellcheck disable=SC2086
    exec cargo tauri ios xcode-script -v --platform "${PLATFORM_DISPLAY_NAME:?}" --sdk-root "${SDKROOT:?}" \
        --framework-search-paths "${FRAMEWORK_SEARCH_PATHS:?}" --header-search-paths "${HEADER_SEARCH_PATHS:?}" \
        --gcc-preprocessor-definitions "${GCC_PREPROCESSOR_DEFINITIONS:-}" --configuration "${CONFIGURATION:?}" \
        ${FORCE_COLOR:-} ${ARCHS:?}
fi

export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
cd "$SRCROOT/../.."
# The workspace target/ at the repo root, which every other build shares.
cargo_target_dir="${CARGO_TARGET_DIR:-../target}"

set --
case "$CONFIGURATION" in
    release|Release) profile=release; set -- --release ;;
    *) profile=debug ;;
esac

for arch in $ARCHS; do
    case "$PLATFORM_NAME/$arch" in
        iphoneos/arm64) target=aarch64-apple-ios ;;
        iphonesimulator/arm64) target=aarch64-apple-ios-sim ;;
        iphonesimulator/x86_64) target=x86_64-apple-ios ;;
        *) echo "Unsupported iOS target: $PLATFORM_NAME/$arch" >&2; exit 1 ;;
    esac
    cargo rustc --locked -p moomux-tauri --lib --crate-type staticlib --features custom-protocol \
        --target "$target" --target-dir "$cargo_target_dir" "$@"
    mkdir -p "$SRCROOT/Externals/$arch/$CONFIGURATION"
    cp "$cargo_target_dir/$target/$profile/libmoomux_app.a" "$SRCROOT/Externals/$arch/$CONFIGURATION/libapp.a"
done
