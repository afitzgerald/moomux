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

# One-platform rebuilds start from a tag that contains placeholder notes.
# Use the actual release body and build number, even if main has moved on.
if [[ $previous_tag = --published ]]; then
    published=$(gh api "repos/$GITHUB_REPOSITORY/releases/tags/$tag")
    if ! XC_BUILD=$(jq -er --arg tag "$tag" --arg title "Moomux $version" '
        select(.tag_name == $tag and .draft == false) | .name
        | capture("^(?<title>.*) [(]build (?<n>[0-9]+)[)]$") | select(.title == $title) | .n
    ' <<<"$published"); then
        echo "Cannot identify the published build for $tag." >&2
        exit 1
    fi
    echo "$XC_BUILD" > "$dir/build-number"
    jq -r '.body // ""' <<<"$published" > "$dir/notes.md"
else
    since=()
    if [[ -n $previous_tag ]]; then since=(-f previous_tag_name="$previous_tag"); fi
    target=$(git rev-parse HEAD)
    gh api "repos/${GITHUB_REPOSITORY}/releases/generate-notes" -f target_commitish="$target" \
      -f tag_name="$tag" ${since[@]+"${since[@]}"} -q .body > "$dir/notes.md"
fi
# What's New drops a release with no items, and a version of internal changes only has none.
# A line of its own keeps the version in the list.
if ! grep -qE '^[*-] ' "$dir/notes.md"; then
    printf '\n### Other changes\n* Maintenance release with no changes you will notice\n' >> "$dir/notes.md"
fi

# One response includes the bodies. Prefer the Mac notes over the often empty
# installer notes for the same version. Never bundle a draft or a later version.
gh api "repos/$GITHUB_REPOSITORY/releases?per_page=40" |
  jq --arg tag "$tag" --arg version "$version" '
    def parts: split(".") | map(tonumber);
    [.[] | select(.draft != true and .tag_name != $tag)
      | ((.name // "") | capture("(?<v>[0-9]+[.][0-9]+[.][0-9]+) [(]build (?<n>[0-9]+)[)]$") // {}) as $m
      | {tag: .tag_name, v: $m.v, n: $m.n, body: (.body // "")}
      | select(.v != null and ((.v | parts) < ($version | parts)))]
    | group_by(.v) | map((map(select(.tag | startswith("mac-v"))) + .)[0])
    | sort_by(.v | parts) | reverse | .[:9]' > "$dir/history.json"

# GitHub's format: "### New" headings over "* Title by @author in <url>" bullets. The credit
# and the "New Contributors" list mean nothing inside the app, so both go.
python3 - "$dir" "$version" > "$dir/preview-notes.json" <<'PY'
import json, re, sys
from pathlib import Path
folder = Path(sys.argv[1])
releases = []
notes = [(sys.argv[2], (folder / "notes.md").read_text())]
notes.extend((entry["v"], entry["body"]) for entry in json.loads((folder / "history.json").read_text()))
for version, body in notes:
    current = {"title": "", "items": []}
    sections = [current]
    for line in body.splitlines():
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
