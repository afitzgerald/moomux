# Dependencies

How Moomux takes dependency updates, and what is held back right now and why.

## The 72-hour hold

No crate, npm package or GitHub Action goes in until its release is at least 72 hours old.

**Why:** a compromised or broken release is usually caught and yanked within a day or two. Waiting that long costs nothing for an update you chose to make, and it keeps a poisoned release out of the build and the signed packages.

**How it is enforced:**

| Ecosystem | At install time | In CI |
| --- | --- | --- |
| npm | `.npmrc` sets `min-release-age=3`, so `npm install` resolves only releases at least 3 days old | `tools/dependency_age.sh` dates every package that `package-lock.json` adds or changes |
| Cargo | No Cargo setting exists. Run the script after `cargo update` | `tools/dependency_age.sh` dates every crate that `Cargo.lock` adds or changes |
| GitHub Actions | Pin to a commit SHA with the version as a comment (`uses: actions/checkout@<sha> # v7.0.1`) | The same script dates the commit, its tag and its GitHub release. A moving tag such as `@v7` fails |

Releases from your own repositories (`afitzgerald/*`, such as glass-controls and Hunkwork) are exempt. The hold guards against someone else's release going bad, and your own release is often the reason for the bump.

An urgent security fix that cannot wait goes through with `MIN_AGE_HOURS=0 tools/dependency_age.sh`. Say so in the pull request.

## Advisories

`tools/audit.sh` runs `cargo audit` (RustSec) against `Cargo.lock` and `npm audit` against `package-lock.json`. A vulnerability fails it. An unmaintained or unsound crate prints a warning and passes. CI runs it on every pull request, on every push to `main` and weekly (`.github/workflows/audit.yml`), because a new advisory can land on a lock file that has not changed.

Install the tool once:

```sh
cargo install cargo-audit --version 0.23.0 --locked
```

An advisory you accept for now goes in `.cargo/audit.toml` as an `ignore` entry, with a comment saying why and when it comes out. Remove the entry when the fix lands.

## Updating

### npm

```sh
npm install --save-exact <package>@<version>   # .npmrc refuses releases under 3 days old
tools/dependency_age.sh
npm run build && npm run test:ui
```

Versions are exact, so a lock refresh never moves a package by itself.

### Cargo

```sh
cargo update -p <crate>                          # or --precise <version>
tools/dependency_age.sh                          # fails if anything new is under 72 hours old
RUSTFLAGS="-D warnings" cargo check --workspace --all-targets
cargo test -p moomux-client
```

If the age check fails, pin the crate back with `cargo update -p <crate> --precise <older version>` and try again once the release is old enough. CI denies warnings, so a deprecation in an update has to be fixed in the same change. `cargo check` needs the Ghostty build output first: `swift build --package-path native/ghostty --configuration release --product MoomuxGhostty`.

### Your own packages

- **glass-controls** (shared Vue controls and chrome tokens): a git tag dependency, `github:afitzgerald/glass-controls#vX.Y.Z` in `package.json`. Tag a release in that repository, change the tag here, and run `npm install`.
- **Hunkwork** (diff rendering): the `@afitzgerald/hunkwork-web` release tarball from `afitzgerald/hunkwork`. Change the version in its URL and run `npm install`.

### Tooling pinned outside the lock files

- `tools/ubuntu.Dockerfile`: `rust:1.99-bookworm` and `@tauri-apps/cli@2.12.1`. Move the CLI with the `tauri` crate.
- `.github/workflows/audit.yml`: `cargo-audit` 0.23.0.
- `Cargo.toml` `[patch.crates-io]`: `tao` from a pinned upstream commit (see below).

## Held back now

| What | Waiting for | Why |
| --- | --- | --- |
| `serde_json` 1.0.157 | 2026-12-10 (72 hours after release) | It fixes RUSTSEC-2026-0649 and -0650, but was published on 2026-12-07. `.cargo/audit.toml` accepts both advisories until then. On the day: `cargo update -p serde_json`, run the age check, delete the two `ignore` lines |
| Tauri 2.13 | A stable `tauri-plugin-wdio-webdriver` 2.0 | Every 1.5.x release of the WebDriver plugin pins pre-2.13 Tauri (`tauri-utils` ~2.10 and GTK 0.18). Only the pre-release `2.0.0-next.1` supports 2.13. The upgrade then also needs `gtk` 0.19 on Linux, removing the `tao` patch, and `@tauri-apps/cli` 2.13 in the Dockerfile |
| The `tao` git patch | The same plugin release | `Cargo.toml` takes `tao` from upstream PR tauri-apps/tao#1376, before its GTK 0.19 rebase. Remove it with the Tauri 2.13 upgrade |
| `glib` 0.18 (unsound, RUSTSEC-2024-0429) | Tauri 2.13 | It comes with GTK 0.18, so it moves with the Tauri upgrade. Linux only |
| `chrono`, `proc-macro-error`, `zbus_names`, `zvariant` (unmaintained) | Upstream | They are transitive. There is no known vulnerability, so `cargo audit` warns and passes |
| Vite 8, Reka UI 2.12, xterm 6 | Evaluation | Not held for age. They are upgrades that nobody has tested yet. xterm 6 has breaking changes, and Reka UI changes with glass-controls |
