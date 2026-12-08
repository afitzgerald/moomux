#!/usr/bin/env bash
# Cuts a release: one version and one build number for every app, the generated notes bundled
# into them as What's New, and the GitHub release cut once the builds are done.
# .github/workflows/release.yml runs this, and so does a laptop (./desktop).
#
#   tools/release.sh [both|macos|ios|zip|desktop|windows-ubuntu|windows|ubuntu|android]
#
# both   ios and macos, under one build number, tagged build-<N>.
# ios    archives and uploads the iPhone app to TestFlight.
# macos  builds the sandboxed Mac app and uploads it to TestFlight, under the same App Store
#        Connect record as the iPhone app.
# zip    builds the unsandboxed Mac app and zips it into the GitHub release for direct
#        download. It is signed with MAC_SIGN_IDENTITY (a Developer ID Application identity)
#        or, when that is unset, ad hoc. It is not notarized. Not part of `both`.
#
# desktop builds the notarized Mac ZIP for Homebrew and a DMG of the same app, four Windows and Ubuntu installers and the
#        Android APK, and uploads the iPhone and Mac apps to TestFlight, all at one version and
#        one build number, tagged mac-vX.Y.Z. SKIP_INSTALLERS=1, SKIP_ANDROID=1 or
#        SKIP_TESTFLIGHT=1 leaves that part out. With RELEASE=0 the TestFlight builds are
#        exported into a folder instead of uploaded.
# windows-ubuntu builds four installers on a Mac and publishes them together.
# windows, ubuntu and android each build and publish one kind, at the Homebrew version.
#
# ios, macos and both need DEVELOPMENT_TEAM (your Apple team ID). On a Mac it defaults to the
# team of the Apple Development certificate in the login keychain. XC_AUTH carries an App Store
# Connect key on a runner, and a laptop builds it from ASC_KEY_PATH, ASC_KEY_ID and
# ASC_ISSUER_ID. Left empty, xcodebuild signs and uploads as the Apple ID in Xcode > Settings >
# Accounts. EXPORT_DESTINATION=export writes the signed package or ipa into a folder instead
# of uploading it, to check the signing without publishing a build.
# RELEASE=0 skips the notes and the GitHub release. It also works with no origin remote: the
# version then comes from src-tauri/tauri.conf.json alone. A release needs `gh` signed in
# (GH_TOKEN on a runner).
set -euo pipefail
tools_dir=$(cd "$(dirname "$0")" && pwd)
# Packages land in .build/packages. dist/ is the bundled UI.
output_root=${PACKAGES_DIR:-$(dirname "$tools_dir")/.build/packages}
cd "${2:-$tools_dir/..}"
repo_dir=$PWD

platform=${1:-both}
case $platform in both|macos|ios|zip|desktop|windows-ubuntu|windows|ubuntu|android) ;; *) echo "usage: $0 [both|macos|ios|zip|desktop|windows-ubuntu|windows|ubuntu|android]" >&2; exit 2 ;; esac
# Builds that follow the Homebrew version from its mac-vX.Y.Z commit, and the installers each builds.
case $platform in
    windows-ubuntu) follows_mac=true; installers=both ;;
    windows|ubuntu) follows_mac=true; installers=$platform ;;
    android) follows_mac=true; installers= ;;
    *) follows_mac=false; installers= ;;
esac
RELEASE=${RELEASE:-1}
with_testflight=false
if [[ $platform = both || $platform = macos || $platform = ios ]]; then with_testflight=true; fi
if [[ $platform = desktop && ${SKIP_TESTFLIGHT:-0} != 1 ]]; then with_testflight=true; fi
# A desktop dry run must not upload: it checks the TestFlight signing into a folder instead.
if [[ $platform = desktop && $RELEASE != 1 ]]; then EXPORT_DESTINATION=${EXPORT_DESTINATION:-export}; fi
EXPORT_DESTINATION=${EXPORT_DESTINATION:-upload}

has_origin=false
if git remote get-url origin >/dev/null 2>&1; then has_origin=true; fi
if [[ $RELEASE = 1 && $has_origin = false ]]; then
    echo "A release needs the origin remote on GitHub. Set RELEASE=0 to build only." >&2
    exit 1
fi

# A release names the commit it was built from, so a laptop must be building main itself,
# not a feature branch and not a stale main. A runner checks out exactly the pushed commit.
if [[ -z ${GITHUB_ACTIONS:-} && $RELEASE = 1 ]]; then
    git fetch -q origin main
    if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
        echo "HEAD is not origin/main. Run git switch --detach origin/main, or set RELEASE=0." >&2
        exit 1
    fi
    if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
        echo "uncommitted changes would ship in the build" >&2
        exit 1
    fi
fi
if [[ $platform = desktop ]]; then
    : "${MAC_SIGN_IDENTITY:?set MAC_SIGN_IDENTITY to your Developer ID Application identity}"
    if [ "$(uname -m)" != arm64 ]; then
        echo "The Homebrew cask requires an Apple Silicon build." >&2
        exit 1
    fi
    if [[ $with_testflight = true ]]; then DEVELOPMENT_TEAM=$("$tools_dir/apple-team.sh"); fi
elif [[ "$platform" != zip && $follows_mac = false ]]; then
    # A runner passes DEVELOPMENT_TEAM. A Mac can take it from its Apple Development certificate.
    DEVELOPMENT_TEAM=$("$tools_dir/apple-team.sh")
fi
# A laptop can sign and upload with an App Store Connect key instead of the Apple ID session in
# Xcode, which Apple expires from time to time. See .envrc.example. An XC_AUTH passed in wins.
if [[ $follows_mac = false ]] && [ -z "${XC_AUTH:-}" ] && [ -n "${ASC_KEY_PATH:-}" ]; then
    : "${ASC_KEY_ID:?ASC_KEY_PATH is set but ASC_KEY_ID is not}"
    : "${ASC_ISSUER_ID:?ASC_KEY_PATH is set but ASC_ISSUER_ID is not}"
    XC_AUTH="-authenticationKeyPath $ASC_KEY_PATH -authenticationKeyID $ASC_KEY_ID -authenticationKeyIssuerID $ASC_ISSUER_ID"
fi

# Nothing under 72 hours old ships. The check compares against origin/main and dates actions
# through GitHub, so a checkout with no origin yet skips it. A release always runs it.
if [[ $has_origin = true ]]; then
    "$tools_dir/dependency_age.sh"
else
    echo "No origin remote: skipping the dependency age check." >&2
fi

# One number for every build and the tag. Minutes since an arbitrary epoch: monotonic, needs no
# stored state, stays well inside the field, and is above the Swift app's last iPhone build.
export XC_BUILD=${XC_BUILD:-$(( ($(date +%s) - 1750000000) / 60 ))}
if [[ $has_origin = true ]]; then
    GITHUB_REPOSITORY=${GITHUB_REPOSITORY:-$(gh repo view "$(git remote get-url origin)" --json nameWithOwner -q .nameWithOwner)}
    export GITHUB_REPOSITORY
fi
# shellcheck source=tools/desktop-installers.sh
source "$tools_dir/desktop-installers.sh"
with_android=false
if [[ $platform = android || ( $platform = desktop && ${SKIP_ANDROID:-0} != 1 ) ]]; then
    with_android=true
    # shellcheck source=tools/android.sh
    source "$tools_dir/android.sh"
    # Before the Mac build, so a missing keystore fails in seconds, not after notarization.
    android_env
fi
with_installers=false
if [[ $platform = desktop && ${SKIP_INSTALLERS:-0} != 1 ]]; then with_installers=true; fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$repo_dir/target}"

if [[ $follows_mac = true ]]; then
    if [[ $has_origin = true ]]; then
        version=$(homebrew_release_version)
        commit=$(mac_release_commit "$version")
        source_dir=$(mktemp -d)
        trap 'rm -rf "$source_dir"' EXIT
        git archive "$commit" | tar -x -C "$source_dir"
    else
        # No GitHub repository yet: build the working tree at its configured version.
        version=$(jq -r .version src-tauri/tauri.conf.json)
        commit=
        source_dir=$repo_dir
    fi
    mkdir -p "$output_root"
    dir=$(mktemp -d "$output_root/Moomux-$version.XXXXXX")
    cd "$source_dir"
    [[ -d node_modules ]] || npm ci
    if [ "$platform" = android ]; then
        build_android_apk "$version" "$dir"
        echo "Android $version APK: $dir"
        if [ "$RELEASE" = 1 ]; then
            publish_android_apk "$XC_BUILD" "$version" "$dir" "$commit"
        fi
        exit 0
    fi
    build_desktop_installers "$version" "$dir" "$installers"
    echo "$platform $version installers: $dir"
    if [ "$RELEASE" = 1 ]; then
        publish_desktop_installers "$XC_BUILD" "$version" "$dir" "$commit" "$installers"
    fi
    exit 0
fi
dir=${RUNNER_TEMP:-$(mktemp -d)}
# Every build type ships one version: the newest mac-v tag's, one patch up, but never below the
# version in tauri.conf.json, which is a floor (bump it there for a minor or major step). With
# no tags yet, that is the configured version itself. MAC_VERSION rebuilds a released version
# (TestFlight for a version already on the other platforms). Remote tags also cover releases
# whose cask update still needs a retry. The notes start after the newest tag below that
# version. With no origin, there are no tags to read.
remote_tags=
if [[ $has_origin = true ]]; then remote_tags=$(git ls-remote --tags --refs origin 'refs/tags/mac-v*'); fi
read -r mac_version previous_tag < <(printf '%s\n' "$remote_tags" |
    MAC_VERSION=${MAC_VERSION:-} python3 -c '
import json, os, re, sys
floor = tuple(map(int, json.load(open("src-tauri/tauri.conf.json"))["version"].split(".")))
tagged = []
for line in sys.stdin:
    match = re.fullmatch(r"[0-9a-f]+\s+refs/tags/mac-v(\d+)\.(\d+)\.(\d+)", line.strip())
    if match:
        tagged.append(tuple(map(int, match.groups())))
if os.environ["MAC_VERSION"]:
    version = tuple(map(int, os.environ["MAC_VERSION"].split(".")))
elif tagged:
    major, minor, patch = max(tagged)
    version = max(floor, (major, minor, patch + 1))
else:
    version = floor
older = [v for v in tagged if v < version]
previous = "mac-v%d.%d.%d" % max(older) if older else ""
print("%d.%d.%d" % version, previous)')
tag="build-$XC_BUILD"
title="Moomux $mac_version (build $XC_BUILD)"
echo "Building $title"
if [[ $platform = desktop ]]; then
    tag="mac-v$mac_version"
    mkdir -p "$output_root"
    desktop_dir=$(mktemp -d "$output_root/Moomux-$mac_version.XXXXXX")
fi
[[ -d node_modules ]] || npm ci

# Every app reads its version from src-tauri/tauri.conf.json, the UI included (What's New and
# the update notice), so the build stamps the release version there. ui/preview-notes.json is
# tracked as a placeholder so every build has notes to bundle. A release swaps the real notes
# in. The iPhone archive takes its version and build number from the iPhone Info.plist, which
# `cargo tauri ios build` rewrites with literal values, so the iPhone build stamps that too.
# All three files are put back on exit.
ios_info=src-tauri/gen/apple/moomux-tauri_iOS/Info.plist
saved=$(mktemp -d)
cp src-tauri/tauri.conf.json ui/preview-notes.json "$ios_info" "$saved/"
restore() {
    cp "$saved/tauri.conf.json" "$repo_dir/src-tauri/tauri.conf.json"
    cp "$saved/preview-notes.json" "$repo_dir/ui/preview-notes.json"
    cp "$saved/Info.plist" "$repo_dir/$ios_info"
    rm -rf "$saved"
}
trap restore EXIT
stamp_version "$mac_version"
if [ "$RELEASE" = 1 ]; then
    "$tools_dir/release_notes.sh" "$tag" "$dir" "$mac_version" "$previous_tag"
    cp "$dir/preview-notes.json" ui/preview-notes.json
    cat "$dir/notes.md"
    # Without this the app silently shows the previous version's notes.
    if ! jq -e --arg v "$mac_version" '.[0].version == $v' ui/preview-notes.json >/dev/null; then
        echo "ui/preview-notes.json does not start with $mac_version" >&2
        exit 1
    fi
fi

# Writes the export options for a TestFlight upload to $1: the checked-in file plus the team
# and the destination, so no team ID lives in the repository.
export_options() {
    cp src-tauri/gen/apple/TestFlightExportOptions.plist "$1"
    /usr/libexec/PlistBuddy -c "Add :teamID string $DEVELOPMENT_TEAM" "$1"
    /usr/libexec/PlistBuddy -c "Set :destination $EXPORT_DESTINATION" "$1"
}

# Builds Moomux.app once, stamps it with this build's number, and checks its version. Leaves
# it unsigned and prints its path. Each package signs its own copy.
mac_app() {
    cargo tauri build --bundles app --no-sign >&2
    local app="$CARGO_TARGET_DIR/release/bundle/macos/Moomux.app"
    local info="$app/Contents/Info.plist"
    /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $XC_BUILD" "$info"
    if [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$info")" != "$mac_version" ]; then
        echo "Moomux.app is not version $mac_version" >&2
        exit 1
    fi
    echo "$app"
}

# Packs the notarized, stapled app $1 into the direct-download DMG $2, with an Applications
# link and the app's icon as the volume icon, then signs, notarizes and staples the DMG. The app
# inside is the same one the ZIP carries: no rebuild and no re-signing.
mac_dmg() {
    local app=$1 dmg=$2 stage=$dir/dmg-stage mount=$dir/dmg-mount icon check=$dir/dmg-check
    mkdir -p "$stage" "$mount" "$check"
    ditto "$app" "$stage/Moomux.app"
    ln -s /Applications "$stage/Applications"
    icon=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIconFile" "$app/Contents/Info.plist")
    icon=$app/Contents/Resources/${icon%.icns}.icns
    cp "$icon" "$stage/.VolumeIcon.icns"
    # The custom-icon flag must be on the volume's root, so set it on the mounted image.
    hdiutil create -volname Moomux -srcfolder "$stage" -format UDRW -ov "$dir/dmg-rw.dmg"
    hdiutil attach -readwrite -nobrowse -noautoopen -mountpoint "$mount" "$dir/dmg-rw.dmg"
    if command -v SetFile >/dev/null; then
        SetFile -a C "$mount"
    else
        # kHasCustomIcon in the folder's Finder info, which is what SetFile -a C sets.
        xattr -wx com.apple.FinderInfo 0000000000000000040000000000000000000000000000000000000000000000 "$mount"
    fi
    hdiutil detach "$mount"
    hdiutil convert "$dir/dmg-rw.dmg" -format UDZO -o "$dmg"
    codesign --force --sign "$MAC_SIGN_IDENTITY" --timestamp "$dmg"
    codesign --verify --strict "$dmg"
    xcrun notarytool submit "$dmg" "${notary[@]}" --wait
    xcrun stapler staple "$dmg"
    xcrun stapler validate "$dmg"
    hdiutil verify "$dmg"
    # Gatekeeper sees a download as quarantined, so check a quarantined copy.
    cp "$dmg" "$check/check.dmg"
    xattr -w com.apple.quarantine "0081;00000000;Safari;" "$check/check.dmg"
    spctl --assess --type open --context context:primary-signature --verbose "$check/check.dmg"
    # The app icon on the DMG file itself shows only on this Mac, so it may fail quietly.
    osascript -l JavaScript -e 'function run(argv) { ObjC.import("AppKit");
        $.NSWorkspace.sharedWorkspace.setIconForFileOptions(
            $.NSImage.alloc.initWithContentsOfFile(argv[0]), argv[1], 0) }' "$icon" "$dmg" \
        >/dev/null 2>&1 || true
}

assets=()
built=
if [[ $platform = zip || $platform = desktop || ( $with_testflight = true && $platform != ios ) ]]; then
    built=$(mac_app)
fi

if [[ $platform = zip || $platform = desktop ]]; then
    app=$dir/zip/Moomux.app
    mkdir -p "$dir/zip"
    ditto "$built" "$app"
    identity=${MAC_SIGN_IDENTITY:--}
    if [ "$identity" = - ]; then
        echo "WARNING: signed ad hoc; Gatekeeper will block it on other Macs" >&2
        codesign --force --deep --sign - "$app"
    else
        codesign --force --deep --options runtime --timestamp --entitlements src-tauri/macos.entitlements \
            --sign "$identity" "$app"
    fi
    codesign --verify --deep --strict "$app"
    ditto -c -k --keepParent "$app" "$dir/Moomux-$XC_BUILD.zip"
    if [[ $platform = desktop ]]; then
        codesign --verify --strict -R='anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$app"
        executable=$(/usr/libexec/PlistBuddy -c "Print :CFBundleExecutable" "$app/Contents/Info.plist")
        lipo -verify_arch arm64 "$app/Contents/MacOS/$executable"
        if [ -n "${ASC_KEY_PATH:-}" ]; then
            notary=(--key "$ASC_KEY_PATH" --key-id "${ASC_KEY_ID:?}" --issuer "${ASC_ISSUER_ID:?}")
        else
            notary=(--keychain-profile "${NOTARY_PROFILE:-moomux-notary}")
        fi
        xcrun notarytool submit "$dir/Moomux-$XC_BUILD.zip" "${notary[@]}" --wait
        xcrun stapler staple "$app"
        xcrun stapler validate "$app"
        spctl --assess --type execute --verbose "$app"
        ditto -c -k --keepParent "$app" "$dir/Moomux-$mac_version-arm64.zip"
        assets+=("$dir/Moomux-$mac_version-arm64.zip")
        mac_dmg "$app" "$dir/Moomux-$mac_version-arm64.dmg"
        assets+=("$dir/Moomux-$mac_version-arm64.dmg")
    else
        assets+=("$dir/Moomux-$XC_BUILD.zip")
    fi
fi

if [ "$platform" = desktop ]; then
    cp "${assets[@]}" "$desktop_dir/"
    if [[ $with_installers = true ]]; then build_desktop_installers "$mac_version" "$desktop_dir"; fi
    if [[ $with_android = true ]]; then build_android_apk "$mac_version" "$desktop_dir"; fi
    echo "Desktop packages: $desktop_dir"
fi

if [[ $with_testflight = true && $platform != ios ]]; then
    # Xcode archives the Mac app from an Xcode target. This one is built by Tauri, so assemble
    # the archive by hand: the app, and the Info.plist that describes it.
    archive=$dir/moomux-mac.xcarchive
    app=$archive/Products/Applications/Moomux.app
    mkdir -p "$archive/Products/Applications"
    ditto "$built" "$app"
    # The App Store build is sandboxed, so it is signed with the sandbox entitlements. The
    # signature here is ad hoc and only carries those entitlements into the archive. Export
    # re-signs the app with the team's distribution certificate and wraps it in a signed
    # package, using the same cloud signing as the iPhone build.
    codesign --force --deep --sign - --entitlements src-tauri/macos-appstore.entitlements "$app"
    plist=$archive/Info.plist
    info=$app/Contents/Info.plist
    pb=/usr/libexec/PlistBuddy
    "$pb" -c "Add :Name string Moomux" "$plist" >/dev/null
    "$pb" -c "Add :SchemeName string moomux" "$plist"
    "$pb" -c "Add :ArchiveVersion integer 2" "$plist"
    "$pb" -c "Add :ApplicationProperties dict" "$plist"
    "$pb" -c "Add :ApplicationProperties:ApplicationPath string Applications/Moomux.app" "$plist"
    "$pb" -c "Add :ApplicationProperties:CFBundleIdentifier string $("$pb" -c 'Print :CFBundleIdentifier' "$info")" "$plist"
    "$pb" -c "Add :ApplicationProperties:CFBundleShortVersionString string $("$pb" -c 'Print :CFBundleShortVersionString' "$info")" "$plist"
    "$pb" -c "Add :ApplicationProperties:CFBundleVersion string $XC_BUILD" "$plist"
    "$pb" -c "Add :ApplicationProperties:Team string $DEVELOPMENT_TEAM" "$plist"
    options=$dir/ExportOptions-mac.plist
    export_options "$options"
    # XC_AUTH is several words on purpose.
    # shellcheck disable=SC2086
    xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" \
        -exportPath "$dir/export-mac" ${XC_AUTH:-} -allowProvisioningUpdates
    echo "Mac build $XC_BUILD: $EXPORT_DESTINATION done ($dir/export-mac)"
fi

if [[ $with_testflight = true && $platform != macos ]]; then
    # The Xcode project's Rust build phase (build-rust.sh) embeds dist/ but does not build it.
    # The iPhone links Ghostty, so its About sheet carries Ghostty's notices, read from the
    # resolved package checkouts.
    swift package resolve --package-path native/ghostty
    MOOMUX_BUNDLE_GHOSTTY=1 npm run build
    /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $mac_version" \
        -c "Set :CFBundleVersion $XC_BUILD" "$ios_info"
    archive=$dir/moomux.xcarchive
    options=$dir/ExportOptions-ios.plist
    export_options "$options"
    # shellcheck disable=SC2086
    xcodebuild -project src-tauri/gen/apple/moomux-tauri.xcodeproj -scheme moomux-tauri_iOS \
        -destination 'generic/platform=iOS' -configuration release -archivePath "$archive" \
        DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" CURRENT_PROJECT_VERSION="$XC_BUILD" MARKETING_VERSION="$mac_version" ${XC_AUTH:-} \
        -allowProvisioningUpdates archive
    # Catch a version mismatch here rather than at App Store Connect.
    properties=$(/usr/libexec/PlistBuddy -c 'Print :ApplicationProperties' "$archive/Info.plist")
    if [[ $properties != *"CFBundleShortVersionString = $mac_version"* || $properties != *"CFBundleVersion = $XC_BUILD"* ]]; then
        echo "The iPhone archive is not $mac_version ($XC_BUILD). Check $ios_info." >&2
        exit 1
    fi
    # shellcheck disable=SC2086
    xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" \
        -exportPath "$dir/export-ios" ${XC_AUTH:-} -allowProvisioningUpdates
    echo "iOS build $XC_BUILD: $EXPORT_DESTINATION done ($dir/export-ios)"
fi

# After the builds, so a failed run leaves no release behind and the next one's generated
# notes still cover its pull requests. Only the mac-v release is marked latest, because the
# Mac app's update notice reads GitHub's latest release.
if [ "$RELEASE" = 1 ]; then
    latest=(--latest=false)
    if [[ $platform = desktop ]]; then latest=(--latest); fi
    gh release create "$tag" --repo "$GITHUB_REPOSITORY" --target "$(git rev-parse HEAD)" \
        --title "$title" --notes-file "$dir/notes.md" "${latest[@]}" ${assets[@]+"${assets[@]}"}
    if [[ $platform = desktop ]]; then
        "$tools_dir/publish-cask.sh" "$mac_version"
        if [[ $with_installers = true ]]; then
            publish_desktop_installers "$XC_BUILD" "$mac_version" "$desktop_dir" "$(git rev-parse HEAD)"
        fi
        if [[ $with_android = true ]]; then
            publish_android_apk "$XC_BUILD" "$mac_version" "$desktop_dir" "$(git rev-parse HEAD)"
        fi
    fi
fi
