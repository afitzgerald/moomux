# Releasing

Run these commands from the repository root on your Mac:

| Command | Result |
| --- | --- |
| `./desktop` | Build the next version from the working tree. Write the notarized Mac ZIP and DMG, four Windows and Ubuntu installers, and the Android APK together under `.build/packages/`, and export the signed TestFlight builds locally without uploading them. |
| `./desktop publish` | Build the selected packages from a temporary checkout of `origin/main`, upload to TestFlight, publish the Mac release and Homebrew cask, then publish the installers and APK at the same version and build number. |
| `./desktop publish-windows` | Publish the two Windows installers for the version already live on Homebrew. |
| `./desktop publish-ubuntu` | Publish the two Ubuntu packages for the version already live on Homebrew. |
| `./desktop publish-android` | Publish the Android APK for the version already live on Homebrew. |
| `./desktop clean` | Delete build output to free disk space: the Rust, Xcode and Gradle build folders, and everything under `.build/` except screenshots, `.build/apk` and package folders from the last 7 days. The shared publish cache is kept. |

The three single-kind commands also complete a release whose Mac publication succeeded
before a later upload failed. Windows and Ubuntu share one release: the first one
published creates it, and the other is added to it. Republishing replaces only missing or changed files.

If a step fails after the Mac release goes live, the script prints the remaining commands
in order. After the Mac release and cask succeed, you can reuse the original package
directory printed by `./desktop publish`. For example, run `./desktop publish-ubuntu "$package_dir"`.
The same option works for Windows and Android. Use only your own trusted output directory.
The script checks `release.json` against the repository, live version, tagged commit, build
number and published Mac ZIP digest. It checks each selected file's SHA-256 before upload.
Missing or changed packages stop the retry. GitHub keeps files that already have the
right SHA-256. An interrupted draft can finish if its tag, commit and title match and
it contains only files selected for this upload. Review other drafts on GitHub.
Omit the directory to rebuild from the tag.
A rebuild uses the published Mac build number and notes, including on the native Actions
runners. The tag itself only contains placeholder notes.

Run `./desktop --help` for a reminder. The wrapper selects the sole Developer ID
Application identity in your keychain. If you have several, set `MAC_SIGN_IDENTITY`.
It notarizes with the App Store Connect key from `.envrc` (see `.envrc.example`), or with the
`moomux-notary` keychain profile when no key is set, and publishes with your GitHub CLI login.
If you use direnv, `direnv exec . ./desktop` loads those variables for a local build.

`SKIP_INSTALLERS=1`, `SKIP_ANDROID=1` or `SKIP_TESTFLIGHT=1` leaves that part out. The
quickest local check of the Mac package is:

```sh
RELEASE=0 SKIP_INSTALLERS=1 SKIP_ANDROID=1 SKIP_TESTFLIGHT=1 ./desktop build
```

The releases use `mac-vX.Y.Z`, `desktop-vX.Y.Z` and `android-vX.Y.Z`. Only the `mac-v`
release is marked latest on GitHub, because the Mac app's update notice reads the latest
release. `tools/release.sh both` uploads TestFlight on its own, as the next version, under a
`build-<N>` tag. To add TestFlight to a version already released, set that version and its
build number: `MAC_VERSION=0.7.1 XC_BUILD=770000 tools/release.sh both`.

The `mac-v` release and the TestFlight `build-<N>` release carry GitHub's generated notes since
the previous version's `mac-v` tag. What's New shows them, then one section for each older
version. The `desktop-v` and `android-v` releases use GitHub's default generated notes. They
follow the `mac-v` release on the same commit, so they list no changes.

## Build on a fresh Mac

Use an Apple Silicon Mac with Xcode, the iOS SDK, Rust and the `aarch64-apple-ios`
target, Node.js and npm, Git, GitHub CLI, Python 3, Ruby, jq, ripgrep and rsync.
Bash 3.2 works. Install the [installer toolchains](#publish-the-windows-and-ubuntu-installers)
and [Android tools](#publish-the-android-apk) for the platforms you select.
Run `gh auth login` and set the signing variables from `.envrc.example` in your shell.
`./desktop` resolves relative key paths from the repository root before switching
checkouts. It does not load `.envrc` itself.
A stock Cargo installation works with an empty cache. No agent tools are required.
Install the Tauri CLI with `cargo install tauri-cli --version '=2.13.1' --locked`.
The native release workflow builds the UI once from the Mac tag, then sends it and
the release notes to all four installer runners. Each runner installs the prebuilt
CLI with npm in its temporary directory. To use a standalone CLI locally, set `TAURI_CLI` to
its command name or path. Android uses `cargo tauri`.

For an offline test with no Apple account, signing keys, Rust toolchain or Docker engine,
run `python3 tests/test_release.py`. It uses a local Git repository and substitutes test
commands for the build and publishing tools. It needs Bash, Git, Python 3, Ruby, jq,
ripgrep and rsync.

## Build order, logs and caches

`./desktop` builds the UI once after preparing the version and notes. Windows and
Ubuntu start in separate source trees while the Mac app builds. Each installer pair
builds one architecture at a time. Developer ID and TestFlight sign separate copies of
the same Mac app. Mac notarization can run while Android and the Apple archives build.
The two TestFlight exports start together after all selected packages and archives pass.
GitHub publication waits for both exports to succeed. If either fails, the other finishes
and records its result. A local `./desktop build` always exports to
disk, even if `EXPORT_DESTINATION` is set to `upload`.

The terminal shows each stage's elapsed time and log path. Redirecting the command
to a file also records live tool output from all stages. Look in `.build/packages/<package>/logs/`
for build details. Each row of `logs/stages.tsv` gives a stage, seconds from the start of the
release script, duration in seconds, and exit code. Overlapping durations do not add up
to the total time. The TestFlight line gives the separate archive and export directory.
Use `RELEASE_SERIAL=1 ./desktop build` to run one job at a time on a smaller machine.
Set `CARGO_BUILD_JOBS` to limit each Cargo invocation. By default the two concurrent
host builds each use half the logical CPUs.

Linked worktrees share a publish cache under `~/Library/Caches/moomux/release-<id>/target`.
The ID comes from the common Git directory. `XDG_CACHE_HOME` changes the cache root and
`CARGO_TARGET_DIR` overrides the target path. Windows has its own `windows/` subdirectory.
A lock prevents two `./desktop` runs on the same clone from racing. New releases
reuse compiled dependencies and build the selected source revision.

Docker Desktop or another working Buildx engine is sufficient. `DOCKER_HOST`,
`DOCKER_CONTEXT` and `BUILDX_BUILDER` work as usual. If Docker is unavailable in the
default context and Colima is installed, `./desktop` tries the default Colima VM.
On that context, unless a host or builder was supplied, it creates or reuses
`moomux-release-<id>`. It stops this builder on exit and keeps its cache.
It only stops a VM it started when no containers are running. To reclaim the
builder's disk space, find its name with `docker buildx ls` and use
`docker buildx rm <builder-name>` while idle. The next Ubuntu build will be cold.
For its managed Colima builder, the wrapper checks that Rosetta is enabled,
disables BuildKit's bundled x64 QEMU inside that builder and verifies the x64
Rust compiler before starting the release. If an existing Colima VM lacks
Rosetta, enable it before retrying. A caller-selected builder is left unchanged.

## Version numbers

The version in `src-tauri/tauri.conf.json` is a floor. Each release ships the highest
`mac-vX.Y.Z` tag on `origin` with its patch component incremented, or the configured version
when that is higher. The first release, 0.7.0, shipped the configured version because no
`mac-v` tag existed. It took over from the Swift app, whose last release was v0.0.210. Patch
releases followed up to 0.7.5. Bump the configured version above every published tag for a minor or
major step. `MAC_VERSION=X.Y.Z` picks a version instead. Every
package, the cask, and the GitHub releases use that version. The release stamps it into
`tauri.conf.json` (and the iPhone `Info.plist`) for the build and puts the files back on exit.

The build number is the minutes since an arbitrary epoch. It needs no stored state, it only
grows, and it is far above the Swift app's last iPhone build (765096), so TestFlight accepts
it. It becomes each app's `CFBundleVersion`.

## What a release does

`tools/release.sh [both|macos|ios|zip|desktop|windows-ubuntu|windows|ubuntu|android]` runs
from the repository root. The manual Release workflow uses the same installer names, versions,
and publishing commands.

1. **Checks the tree.** Publishing from a laptop requires a clean `origin/main`.
   The `./desktop publish` commands create that checkout automatically.
2. **Checks dependency age.** `tools/dependency_age.sh` checks changed dependencies and
   each distinct action pin once. The default minimum age is 72 hours.
3. **Picks the version and the build number.**
4. **Writes the release notes** (`tools/release_notes.sh`). GitHub generates notes for the new
   tag, grouped by `.github/release.yml`. The script converts them, with the last nine
   versions' notes, newest first, into `ui/preview-notes.json`, which every app bundles.
5. **Builds the selected apps.**
   - Homebrew (`desktop`): `cargo tauri build`, then sets `CFBundleVersion`. It signs the app
     with Developer ID and the hardened runtime, notarizes and staples it, runs `spctl`, and
     zips it as `Moomux-<version>-arm64.zip`, which the cask installs. The same stapled app,
     not rebuilt and not re-signed, then goes into `Moomux-<version>-arm64.dmg` for direct
     download, with an Applications link and the app icon as the volume icon. The DMG is
     signed with the same identity, notarized as a second submission, stapled, verified with
     `hdiutil verify`, and checked by Gatekeeper as a quarantined download. Both files go on
     the `mac-vX.Y.Z` release.
   - Direct download (`zip`): the same app, signed with `MAC_SIGN_IDENTITY` or ad hoc, and
     not notarized. Not part of `desktop`.
   - Mac TestFlight (`macos`): the same app, signed ad hoc with the sandbox entitlements in
     `src-tauri/macos-appstore.entitlements`, inside an `.xcarchive` assembled by hand, and
     exported with `TestFlightExportOptions.plist`. Export re-signs the app with the team's
     distribution certificate, embeds the Mac App Store profile, wraps it in a package signed
     with the Mac installer certificate, and uploads it to TestFlight.
   - iPhone (`ios`): `xcodebuild archive` with
     `CURRENT_PROJECT_VERSION=<N>` and `MARKETING_VERSION=<version>`, then the same export.
     The project's Rust build phase (`src-tauri/gen/apple/build-rust.sh`) builds the app crate
     as a static library and embeds `dist/`, but does not build `dist/`. It replaces Tauri's
     `cargo tauri ios xcode-script`, which works only while `cargo tauri ios build` runs.
   - Windows and Ubuntu (`windows-ubuntu`, or `windows` or `ubuntu` alone): builds the
     installers locally and publishes them with GitHub-generated notes.
   - Android (`android`): builds the signed 64-bit ARM APK and publishes it on its own release.
6. **Publishes to GitHub** after every selected build and export succeeds. If a later publication
   fails, use the cask retry or the single-platform commands for that version.

`ui/preview-notes.json` is tracked as a placeholder, so local builds have notes to bundle. A
release swaps the real notes in for the builds and restores the placeholder on exit.

## Running it

From a laptop, on a clean `origin/main`:

```sh
git switch --detach origin/main
tools/release.sh                    # iOS and Mac to TestFlight, and the release
RELEASE=0 tools/release.sh ios      # upload this build to TestFlight only
tools/release.sh zip                # the direct-download Mac app
```

`RELEASE=0` also works in a checkout with no `origin` remote. It then skips
the dependency age check, the tag lookup and the notes, and takes the version from
`tauri.conf.json`.

### The Apple team

No team ID lives in the repository. `tools/apple-team.sh` prints `DEVELOPMENT_TEAM` when set,
or else the team of the Apple Development certificate in your login keychain. The release,
`tools/dev-install.sh` and the device tests pass it to `xcodebuild` as `DEVELOPMENT_TEAM`.
For `cargo tauri ios dev` or `cargo tauri ios build`, set `APPLE_DEVELOPMENT_TEAM`, which
Tauri reads in place of `bundle > iOS > developmentTeam`:

```sh
APPLE_DEVELOPMENT_TEAM=$(tools/apple-team.sh) cargo tauri ios build --target aarch64
```

`cargo tauri ios build` writes the team (`DEVELOPMENT_TEAM`) and literal versions into
`src-tauri/gen/apple/moomux-tauri.xcodeproj/project.pbxproj` and
`src-tauri/gen/apple/moomux-tauri_iOS/Info.plist`. Do not commit the team.
`rg -n DEVELOPMENT_TEAM src-tauri/gen/apple` before a commit must print nothing. The release stamps
its own version and build number into that `Info.plist` for the archive, restores it on exit,
and fails when the archive does not carry them.

On the Apple-only commands, `RELEASE=0` skips GitHub publication. The TestFlight
destination still defaults to upload. To check signing locally, also set
`EXPORT_DESTINATION=export`. The signed
package or ipa then lands in a folder instead of going to App Store Connect:

```sh
RELEASE=0 EXPORT_DESTINATION=export tools/release.sh ios
RELEASE=0 EXPORT_DESTINATION=export tools/release.sh macos
```

The API key needs the Admin role, because export uses cloud signing. With a weaker role the
archive succeeds and export fails with `Cloud signing permission error`.

## Publish to Homebrew

`./desktop publish` publishes the Homebrew build with the rest. The repository doubles as the
tap:

```sh
brew tap afitzgerald/moomux https://github.com/afitzgerald/moomux
brew install --cask afitzgerald/moomux/moomux
```

The repository was named `moomux-tauri` until December 2026. GitHub redirects the old address,
so a tap or link made before then keeps working, and so does the update check of an app
installed before then. Never create a repository with the old name: that ends the redirect.
The Cargo package and the app's binary keep the name `moomux-tauri`.

The script staples and validates the app before creating the final ZIP. It publishes that
ZIP to the GitHub release, then writes `Casks/moomux.rb` on `main` through the GitHub contents
API, with the asset's download URL and GitHub's SHA-256. The write is a compare-and-swap on the
file's blob, and it refuses to replace a newer version. The publishing identity needs Contents
write access to `main`.

If the release succeeded but the cask write failed, run `tools/publish-cask.sh X.Y.Z` from
this checkout with an authorized GitHub CLI login. Use the version from tag `mac-vX.Y.Z`. The
command can be retried. TestFlight-only and direct-download releases leave the cask at its last
build.

## Publish the Windows and Ubuntu installers

Install the Windows cross-build tools on your Mac.

```sh
brew install llvm lld cmake makensis osslsigncode
cargo install cargo-xwin --version '=0.24.1' --locked
rustup target add x86_64-pc-windows-msvc aarch64-pc-windows-msvc
```

Start a local Docker engine with Buildx support for `linux/amd64` and `linux/arm64`.
On Apple Silicon, use Rosetta for the amd64 build when available. The UI runs on
the host. Only the Linux packaging tools and Rust compiler need emulation.
The first build downloads the Ubuntu toolchains. Later releases reuse Docker and Cargo caches.

```sh
RELEASE=0 tools/release.sh windows-ubuntu   # Build and inspect without publishing
tools/release.sh windows-ubuntu             # Build and publish from clean origin/main
```

The command cross-builds and signs the Windows installers and builds and checks each
Debian package inside Ubuntu 24.04 (`tools/ubuntu.Dockerfile`). All four installers use the
version in the published Homebrew cask and build from its `mac-vX.Y.Z` commit. Publish the Mac
release first. The separate `desktop-vX.Y.Z` release then points to the same commit.
Rebuilding before the next Mac release keeps the same version. The command prints the output
directory under `.build/packages/`. Publishing uses your local GitHub CLI login and starts only
after all four builds succeed. With `RELEASE=0` and no `origin` remote, it builds the working
tree at the configured version.

Windows connects to a core over TCP only. It has no Unix socket.

### Check the locally built installers

Build the packages on your Mac, then install them on a Windows or Ubuntu test machine.
Run the relevant check from a checkout on that machine. Both checks use a disposable
core and verify terminal input.

- **Windows:** With Node.js, Python and WebView2 installed, run `npm ci`, then run
  `node tests/windows_release.mjs "$env:LOCALAPPDATA/Moomux/moomux-tauri.exe"` in
  PowerShell. This also writes fixture text to the Windows clipboard and verifies it.
- **Ubuntu:** Run `python3 tests/linux_release.py /usr/bin/moomux-tauri`. The script's
  header lists its Xvfb and OCR dependencies.

### Optional: Check remote desktop connections

Use this separate smoke test when you want to verify cross-platform remote
connections. It is not a release requirement. For a full pass, check these six
directions with the native desktop apps, running the demo core on a different
machine or VM from the app in each case.

| Desktop app | Demo core hosts |
| --- | --- |
| Mac | Windows, Ubuntu |
| Windows | Mac, Ubuntu |
| Ubuntu | Mac, Windows |

On the core host, run `python3 tests/demo_core.py --listen CORE_IP --port 45876`
(use `py -3` instead of `python3` on Windows if needed). Use the core host's IP
on a private test network; the fixture listens for plain TCP without authentication.
It serves sample sessions and an echo pane. No installed Moomux core or agents are required.

On the app host, use **Computer…** to save and select `CORE_IP:45876`. Check
that the session list loads, open **Compare terminal renderers**, and type a
unique phrase followed by Enter. Verify that it appears in the terminal and
that the core logs `Watch`, `AttachExisting`, and `input:`. Detach and repeat
with the other core host.

For an automated check, pass `--remote CORE_IP:45876` to the Windows or Ubuntu
smoke command above. On Mac, build the native app with the test driver:
`cargo build --locked -p moomux-tauri --features custom-protocol,desktop-webdriver`
(build the UI first; see [CONTRIBUTING.md](../CONTRIBUTING.md)).
Then run `python3 tests/mac_smoke.py --remote CORE_IP:45876`.

### Windows test signing

Keep `key.pem` and `cert.pem` outside the checkout. Set `MOOMUX_WINDOWS_SIGN_DIR`
to the directory that contains them. The default is `~/.local/share/moomux/windows-test-signing/`.
`tools/sign-windows.sh` uses `osslsigncode` from `PATH` and verifies the signed copy before
replacing the executable or installer. An existing `tauri.json` in the directory overrides
the bundled helper. Set `MOOMUX_WINDOWS_SIGN_CONFIG` to a separate Tauri config file or
inline JSON to supply your own signing command. Only the local certificate setup adds
`Moomux-Windows.cer` to the local build's release assets.

To create a new test identity, run this once. It stops if the signing directory already exists.
Reuse the existing identity when moving an established release setup.

```sh
(
  set -e
  umask 077
  mkdir -p "$HOME/.local/share/moomux"
  cd "$HOME/.local/share/moomux"
  mkdir windows-test-signing
  cd windows-test-signing
  openssl req -x509 -newkey rsa:3072 -nodes -days 730 -subj "/CN=Moomux" \
    -addext "extendedKeyUsage=codeSigning" -addext "keyUsage=critical,digitalSignature" \
    -keyout key.pem -out cert.pem
)
```

For the manual Windows workflow, set `WINDOWS_TEST_SIGNING` in the target repository.
Its JSON has two fields, `pfx` (the base64-encoded PKCS#12) and `password`.
The following command replaces the Actions secret using the same test identity.
Run it from the repository root when setting up or rotating that identity.

```sh
(
  set -euo pipefail
  identity="${MOOMUX_WINDOWS_SIGN_DIR:-$HOME/.local/share/moomux/windows-test-signing}"
  PFX_PASSWORD=$(openssl rand -base64 24)
  export PFX_PASSWORD
  payload=$(openssl pkcs12 -export -name Moomux -inkey "$identity/key.pem" \
    -in "$identity/cert.pem" -passout env:PFX_PASSWORD | base64 | tr -d '\r\n' |
    jq -Rs '{pfx: ., password: env.PFX_PASSWORD}')
  printf '%s' "$payload" | gh secret set WINDOWS_TEST_SIGNING
)
```

The test certificate above expires after 730 days. When rotating the identity,
update the secret and install the new certificate on each test machine.

When using `Moomux-Windows.cer`, on each Windows test
machine, open the certificate and select **Install Certificate**, then
**Current User**. Choose **Place all certificates in the following store**
and select **Trusted Root Certification Authorities**. The test identity
is self-signed and trust must be configured on each test machine.

**Manual GitHub fallback.** Select **Actions → Release → Run workflow → windows-ubuntu**
to use native Windows and Ubuntu runners. Each runner installs its package and checks the
executable. On `main`, leave **release** checked to publish. A branch run or an unchecked
**release** leaves the installers in the workflow's Artifacts section. Pushes and tags
do not start a release.

## Publish the Android APK

Install Android Studio, then the SDK, an NDK and the Android Rust targets once:

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

The release script finds Android Studio's JDK and the newest NDK under
`~/Library/Android/sdk`. Set `JAVA_HOME`, `ANDROID_HOME` or `NDK_HOME` to override them.

**The release keystore.** Every update must be signed with the same key, or Android refuses
to install it over the previous version. Create the key once, keep it outside the
repository, and back up the file and its password together. Losing either means users
must uninstall and reinstall.

```sh
mkdir -p "$HOME/.private_keys"
keytool=("${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}/bin/keytool")
"${keytool[@]}" -genkeypair -storetype PKCS12 -keystore ~/.private_keys/moomux-android.p12 \
  -alias moomux -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Moomux"
security add-generic-password -a "$USER" -s moomux-android-keystore -w   # prompts for it
```

The script uses `~/.private_keys/moomux-android.p12` when it exists, or
`ANDROID_KEYSTORE_PATH` (see `.envrc.example`). It reads the password from
`ANDROID_KEYSTORE_PASSWORD` or the `moomux-android-keystore` keychain item, and
`ANDROID_KEY_ALIAS` defaults to `moomux`. `./desktop` builds an unsigned APK, with a
warning, when no keystore is set. Publishing refuses to.

```sh
RELEASE=0 tools/release.sh android   # Build and inspect without publishing
./desktop publish-android            # Build and publish from clean origin/main
```

Like the Windows and Ubuntu installers, the APK uses the Homebrew version and builds from its
`mac-vX.Y.Z` commit. Android's version code comes from the version: 0.7.4 becomes 7004. The
APK holds only 64-bit ARM code, which covers current phones. Install it by opening the file on
the phone, which asks once to allow installs from that app, or with `adb install`.

## Development builds on a phone

`tools/dev-install.sh ios [udid]` builds the working tree and installs it on a paired iPhone.
It replaces a TestFlight install and keeps its saved computers.
`tools/dev-install.sh android [serial]` does the same on an Android phone with USB debugging,
or an emulator.

To check Android pairing locally, open a `moomux://connect` link with the app closed
and again while it is running. Deny camera permission and check that manual entry
is still available. Then allow camera access and scan a code from `moomux pair`.

Wireless `adb` can fail with "No route to host" when it runs from a process that macOS has not
given Local Network access, such as a shell inside tmux. A terminal app with that access works.
Otherwise copy the APK from
`src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk` into
`.build/apk`, which `./desktop clean` keeps. Serve that folder with `python3 -m http.server`,
bound to an address the phone can reach (a Tailscale address works), and open the link on the
phone.

`./desktop` builds the Mac packages first. Without Windows signing set up (see above), it stops at
the Windows step with "Windows signing setup is missing". The Mac ZIP and DMG already written
under `.build/packages/` are complete.

## The Mac TestFlight build is sandboxed

App Store distribution requires the sandbox, so the TestFlight Mac build gets its own
container. It starts with no saved computers and no preferences, and never shares them with
the Homebrew build beside it. That is the sandbox working, not a bug, but it looks like one
the first time. Its entitlements are network client access and read access to a folder the
user picks (`src-tauri/macos-appstore.entitlements`).

What works the same: connecting to a core over TCP, on another computer or on this Mac,
xterm.js terminals through the core's streamed attach, notifications, and
opening web links.

What does not work, and what the user does instead:

- **The local Unix socket.** The core's socket under `~/.local/share/moomux/` is outside the
  container, and the app's home directory is the container. Have the core listen on TCP and
  add this Mac as a computer (`127.0.0.1` or its hostname).
- **Local terminals through tmux.** The app cannot start tmux outside the sandbox. Over TCP,
  terminals use the streamed attach, as on the phone.
- **Pair a phone from Settings.** This action requires the local Unix socket. Run
  `moomux pair` on the core machine and scan the code on the phone.
- **The project folder picker.** The app only offers it for a core connected over the
  local Unix socket. Enter the path as it appears on the core machine.
- **Diff tool commands.** They start other programs on worktree files. Use the Homebrew build.
- **Opening or revealing worktree files** in Finder or an editor can be refused, because the
  sandbox grants no access to those paths.
- **Importing the Swift app's settings.** The sandbox cannot read another app's preferences.
- **The update notice.** It points at Homebrew, so this build leaves it out. TestFlight and
  the App Store deliver its updates.

## The GitHub Release workflow

**Actions, Release, Run workflow**, or `gh workflow run release.yml`, runs
`tools/release.sh` on a macOS runner for `both`, `macos`, `ios` or `zip`, or builds the
Windows and Ubuntu installers on native runners for `windows-ubuntu`. A run from a branch
other than `main`, or with **release** unchecked, never creates a release.

It needs the repository variable `DEVELOPMENT_TEAM` (your Apple team ID), and optionally
`RELEASE_RUNNER` to pick another macOS runner. Secrets:

| Secret | What it is |
| --- | --- |
| `ASC_KEY_ID` | App Store Connect, Users and Access, Integrations: the key ID |
| `ASC_ISSUER_ID` | The issuer ID on that page, one per team |
| `ASC_KEY_P8` | The downloaded `AuthKey_*.p8`, base64 |
| `DEV_CERT_P12` | One Apple Development identity for the team, exported as `.p12`, base64 |
| `DEV_CERT_PASSWORD` | The password used for that export |
| `WINDOWS_TEST_SIGNING` | The Windows test identity, as described above |

The App Store Connect key needs the Admin role. Do not put a distribution certificate in a
secret: export with automatic signing ignores the runner's keychain. Do import the one
development certificate: `xcodebuild archive` signs with Apple Development first, and on an
empty keychain `-allowProvisioningUpdates` mints and discards a new certificate on every run
until the account hits its limit. The workflow notarizes nothing, so the Homebrew release
(`desktop`) runs only from a laptop.

## Checking a build

- **Mac:** `/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' Moomux.app/Contents/Info.plist`
  must match the build number, and `CFBundleShortVersionString` the version.
  `spctl --assess --type execute --verbose Moomux.app` must say `accepted` and
  `source=Notarized Developer ID`. For the TestFlight package, run
  `pkgutil --expand-full Moomux.pkg out` and check the app inside. It must carry
  `com.apple.security.app-sandbox`, `com.apple.application-identifier` and
  `com.apple.developer.team-identifier` (`codesign -d --entitlements - <app>`), and an
  `embedded.provisionprofile`. `pkgutil --check-signature` must show the installer certificate.
- **iPhone:** the same version checks on `Products/Applications/Moomux.app` inside the
  `.xcarchive`.
- **What's New:** with a release, the first entry of `ui/preview-notes.json` during the build
  is the new version. The script checks that before it builds.

## Writing notes that read well

Each pull request's title is its line in the notes, and its label picks the heading. Titles are
final at merge. [CONTRIBUTING.md](../CONTRIBUTING.md) has the rules. The app shows the
headings and bullets, without GitHub's trailing `by @author in <url>` credit.

## The site

`docs/index.html` is the site. GitHub Pages serves the `docs/` folder of `main` (Settings >
Pages > Deploy from a branch), so a merge to `main` publishes it. No workflow builds it.
`docs/.nojekyll` makes Pages serve the folder as it is. The Markdown files stay plain text
there, so the page links to them on github.com.

The page states its own address three times: `rel=canonical`, `og:url` and `og:image`. GitHub
redirects git, web and release links after a repository rename, but not the Pages address.
Change the three with a rename or a move to another domain, and do either before you share the
address. Once Pages is on, `tests/ui-site.test.mjs` fails in CI while they disagree with the
repository's name.

Its pictures are in `docs/images/`. [development.md](development.md#tests) says how to redraw
them.

## Seeing who visits and downloads

`tools/traffic.sh` prints the repository's views, referrers and clones for the last 14 days,
and the download count of every release asset. GitHub keeps traffic for 14 days only, so run it
every week or two if you want a record.

## Takeover from the Swift app

Version 0.7.0 took over from the Swift app. Existing Swift users update through two paths.
Both read `afitzgerald/moomux-mac`.

- The Swift app's update check reads `moomux-mac` releases/latest. It shows a badge when the
  tag is newer than the running version.
- The Homebrew cask `moomux-mac` (tap `afitzgerald/moomux-mac`, repo
  `afitzgerald/homebrew-moomux-mac`) installs `Moomux.app` from the `moomux-mac` release DMG.
  The new app has the same bundle ID (`app.moomux.Moomux`), so it replaces the old one in place.

The cutover is complete:

1. `./desktop publish` published `mac-v0.7.0` here, with `Moomux-0.7.0-arm64.zip` and
   `Moomux-0.7.0-arm64.dmg`, and wrote `Casks/moomux.rb`.
2. The same DMG is the final release `v0.7.0` on `afitzgerald/moomux-mac`, named
   `Moomux-v0.7.0.dmg`. Its notes point here, under this repository's old name `moomux-tauri`,
   and give the tap commands.
3. The `moomux-mac` cask installs that release. Its caveats tell users to switch to
   `afitzgerald/moomux/moomux`.
4. `afitzgerald/moomux-mac` is archived. Publish only here. The `moomux-mac` cask stays at
   0.7.0.

On first launch the new app imports the Swift app's settings once. See [Coming from the Swift app](getting-started.md#coming-from-the-swift-app).

The [original Swift app artwork](original-icon-artwork.md) is preserved in this repo.

iPhone users need no migration. The TestFlight app record `app.moomux.Moomux` continues. New
builds replace the Swift build there.
