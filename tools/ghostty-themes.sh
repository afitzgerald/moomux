#!/usr/bin/env bash
# Refresh native/ghostty/themes from upstream (mbadolato/iTerm2-Color-Schemes,
# where Ghostty gets its themes). libghostty-spm ships no themes, so a user's
# `theme = <name>` resolves only against these. tools/ghostty-themes.txt is the list.
set -euo pipefail
cd "$(dirname "$0")/.."
dest=native/ghostty/themes
# Pinned: bump by hand, and keep it 72h old.
sha=c806b1bea6c8d0dee8848e37015ba5b6e357bd8b
url=https://github.com/mbadolato/iTerm2-Color-Schemes/archive/$sha.tar.gz

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$url" | tar xz -C "$tmp" --strip-components=2 "iTerm2-Color-Schemes-$sha/ghostty/*"

rm -rf "$dest"; mkdir -p "$dest"
missing=0
while IFS= read -r name; do
  [ -z "$name" ] && continue
  if [ -f "$tmp/$name" ]; then cp "$tmp/$name" "$dest/$name"
  else echo "gone from upstream: $name" >&2; missing=1; fi
done < tools/ghostty-themes.txt
# A theme file is colours only; anything else (a `command =`, an include) would reach every pane.
if bad=$(rg -v '^(palette|background|foreground|cursor-color|cursor-text|selection-background|selection-foreground) = |^$' "$dest"); then
  echo "unexpected lines in themes:" >&2; echo "$bad" >&2; exit 1
fi
echo "themes: $(find "$dest" -type f | wc -l)"
exit $missing
