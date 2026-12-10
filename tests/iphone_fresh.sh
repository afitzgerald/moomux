#!/usr/bin/env bash
# Reset a disposable iPhone Simulator to a clean state with the debug app installed.
#
#   tests/iphone_fresh.sh [--erase] <simulator-udid> [path/to/Moomux.app]
#
# The default resets only the app and leaves the simulator booted: it terminates and uninstalls
# the app (which drops its container, so no saved computer, renderer choice or notification
# answer survives), resets the app's privacy grants and the simulator's keychain, then installs
# the app again. Booting is skipped when the simulator already runs. Run it before each
# iphone_*.py script.
#
# --erase also ERASES the simulator (every app, saved computer and setting on it) and cold-boots
# it. Use it once at the start of a pass, or when a reset leaves state behind. Use either form only
# on a simulator made for these tests.
#
# The app defaults to the one the iOS build in docs/development.md leaves in
# src-tauri/gen/apple/build/moomux-tauri_iOS.xcarchive.
set -euo pipefail
erase=0
if [[ ${1:-} == --erase ]]; then erase=1; shift; fi
udid=${1:?usage: iphone_fresh.sh [--erase] <simulator-udid> [Moomux.app]}
app=${2:-src-tauri/gen/apple/build/moomux-tauri_iOS.xcarchive/Products/Applications/Moomux.app}
bundle=app.moomux.Moomux
if (( erase )); then
    xcrun simctl shutdown "$udid" 2>/dev/null || true
    xcrun simctl erase "$udid"
fi
if [[ $(xcrun simctl list devices booted) != *"$udid"* ]]; then
    xcrun simctl boot "$udid"
fi
xcrun simctl bootstatus "$udid" -b >/dev/null
# The first use of the software keyboard shows a "slide to type" tip that covers the app.
for key in DidShowGestureKeyboardIntroduction DidShowContinuousPathIntroduction; do
    xcrun simctl spawn "$udid" defaults write com.apple.keyboard.preferences "$key" -bool true
done
if (( ! erase )); then
    xcrun simctl terminate "$udid" "$bundle" 2>/dev/null || true
    xcrun simctl uninstall "$udid" "$bundle" 2>/dev/null || true
    xcrun simctl privacy "$udid" reset all "$bundle" 2>/dev/null || true
    xcrun simctl keychain "$udid" reset
fi
xcrun simctl install "$udid" "$app"
