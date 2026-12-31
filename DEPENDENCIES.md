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
For RUSTSEC-2026-0740 and RUSTSEC-2026-0741, the age check allows only these security updates before 72 hours: `zbus` and `zbus_macros` 5.19.2 and 6.10.0, `zbus_utils` 6.2.1, `zvariant` 5.15.2 and `zvariant_utils` 4.2.1. Remove the exception after the hold ends on January 1, 2027.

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

If the age check fails, pin the crate back with `cargo update -p <crate> --precise <older version>` and try again once the release is old enough. CI denies warnings, so a deprecation in an update has to be fixed in the same change.

### Your own packages

- **glass-controls** (shared Vue controls and chrome tokens): a git tag dependency, `github:afitzgerald/glass-controls#vX.Y.Z` in `package.json`. Tag a release in that repository, change the tag here, and run `npm install`.
- **Hunkwork** (diff rendering): the `@afitzgerald/hunkwork-web` release tarball and Rust git tags from `afitzgerald/hunkwork`. Update the URL in `package.json` and both `Cargo.toml` tags to the same release, then refresh both lock files.

### Tooling pinned outside the lock files

- `tools/ubuntu.Dockerfile`: `rust:1.99-bookworm`.
- `tools/ubuntu.Dockerfile` and `tools/desktop-installers.sh`: `@tauri-apps/cli@2.13.1`. Update both pins and the [local install command](docs/releasing.md#build-on-a-fresh-mac) with the `tauri` crate.
- `.github/workflows/audit.yml`: `cargo-audit` 0.23.0.

## Held back now

| What | Waiting for | Why |
| --- | --- | --- |
| `reka-ui` 2.13.1 | Its 72-hour release hold to end | Released too recently for the dependency policy; glass-controls 0.5.9 accepts the current 2.12.0 through its peer range |
| `zbus` 5 in `tauri-plugin-notification` | A stable plugin release using `zbus` 6 | Version 5 has no fix for RUSTSEC-2026-0724. The temporary audit exception expires by 2027-01-15 ET. `notify-rust` uses the patched `zbus` 6.10 |
| `zbus_names`, `zvariant`, `zvariant_derive` (unmaintained) | The same plugin release | They come from the plugin's `zbus` 5 dependency. `cargo audit` warns and passes |
