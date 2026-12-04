#!/usr/bin/env bash
# Writes the release notes for <tag> into <dir>, for tools/release.sh. <version> is the
# version every build type ships (0.1.3). <previous-tag>, when given, is the release the notes
# start after, normally the previous version's mac-v tag.
#   notes.md            GitHub's generated notes for the tag, grouped by .github/release.yml.
#                       This is the GitHub release's body. Counting from the previous version,
#                       not the newest release, gives each release of one version (Mac, Windows
#                       and Ubuntu, Android, TestFlight) the same full notes.
#   preview-notes.json  those notes, then one entry per older version, newest first and at most
#                       nine, in the format ui/release-notes.js reads:
#                       [{"version": "0.1.3", "sections": [{"title": "New", "items": [...]}]}].
#                       Every app bundles it as What's New. An upgrade that skips a few
#                       versions still sees them all.
# Needs GH_TOKEN (or a `gh` login) and GITHUB_REPOSITORY.
set -euo pipefail
tag=$1 dir=$2 version=$3 previous_tag=${4:-}

since=()
if [[ -n $previous_tag ]]; then since=(-f previous_tag_name="$previous_tag"); fi
gh api "repos/${GITHUB_REPOSITORY}/releases/generate-notes" \
  -f tag_name="$tag" ${since[@]+"${since[@]}"} -q .body > "$dir/notes.md"
# What's New drops a release with no items, and a version of internal changes only has none.
# A line of its own keeps the version in the list.
if ! grep -qE '^[*-] ' "$dir/notes.md"; then
    printf '\n### Other changes\n* Maintenance release with no changes you will notice\n' >> "$dir/notes.md"
fi
mkdir -p "$dir/older"
printf '%s\n' "$version" > "$dir/older/versions"
# Older versions only: this version is the entry above. A newer version, such as one this
# build is re-released after, is left out too. Each version's notes come from its mac-v
# release: the android-v and desktop-v releases of one version are created on the same
# commit after it, so their generated notes hold no items.
gh release list --repo "$GITHUB_REPOSITORY" --limit 40 --json tagName,name |
  jq -r --arg tag "$tag" --arg version "$version" '
    def parts: split(".") | map(tonumber);
    [.[] | select(.tagName != $tag)
      | ((.name | capture("(?<v>[0-9]+[.][0-9]+[.][0-9]+) [(]build [0-9]+[)]$")) // {}) as $m
      | select($m.v != null and (($m.v | parts) < ($version | parts)))
      | {tag: .tagName, v: $m.v}]
    | group_by(.v) | map((map(select(.tag | startswith("mac-v"))) + .)[0])
    | sort_by(.v | parts) | reverse
    | .[:9][] | [.tag, .v] | @tsv' |
  while IFS=$'\t' read -r previous older; do
      gh release view "$previous" --repo "$GITHUB_REPOSITORY" --json body -q .body > "$dir/older/$older.md"
      printf '%s\n' "$older" >> "$dir/older/versions"
  done
cp "$dir/notes.md" "$dir/older/$version.md"

# GitHub's format: "### New" headings over "* Title by @author in <url>" bullets. The credit
# and the "New Contributors" list mean nothing inside the app, so both go.
python3 - "$dir/older" > "$dir/preview-notes.json" <<'PY'
import json, re, sys
from pathlib import Path
folder = Path(sys.argv[1])
releases = []
for version in (folder / "versions").read_text().split():
    current = {"title": "", "items": []}
    sections = [current]
    for line in (folder / f"{version}.md").read_text().splitlines():
        if line.startswith("#"):
            title = line.lstrip("#").strip()
            current = None if title == "New Contributors" else {"title": "" if title == "What's Changed" else title, "items": []}
            if current is not None:
                sections.append(current)
        elif current is not None and re.match(r"[*-] ", line):
            current["items"].append(re.sub(r" by @\S+ in https://\S+$", "", line[2:].strip()))
    sections = [s for s in sections if s["items"]]
    if sections:
        releases.append({"version": version, "sections": sections})
json.dump(releases, sys.stdout, indent=2, ensure_ascii=False)
print()
PY
