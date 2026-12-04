"""Prune stale, regenerable build outputs from this worktree."""

import argparse
import os
from pathlib import Path
import shutil
import time

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = (".app", ".dmg", ".ipa", ".pkg", ".xcarchive", ".xcresult")
EVIDENCE = (".log", ".md", ".png", ".jpg", ".jpeg", ".jsonl")
RECEIPTS = ("comparison", "identity", "inventory", "proof", "receipt", "verification")
CACHE_NAMES = {"DerivedData", "derived", "ModuleCache", "ModuleCache.noindex"}
LOCAL_CACHES = (
    ROOT / "target",
    ROOT / "native/ghostty/.build/out",
    ROOT / "src-tauri/gen/apple/Externals/arm64/debug",
    ROOT / "src-tauri/gen/apple/Externals/arm64/release",
    ROOT / "src-tauri/gen/apple/Externals/x86_64/debug",
    ROOT / "src-tauri/gen/apple/Externals/x86_64/release",
)


def scratch_caches():
    scratch = ROOT / ".build"
    if scratch.is_symlink():
        return
    for location, dirs, files in os.walk(scratch):
        folder = Path(location)
        if folder != scratch and "CACHEDIR.TAG" in files and (".rustc_info.json" in files or folder.name == "target"):
            yield folder
            dirs.clear()
            continue
        dirs[:] = [name for name in dirs if not name.endswith(PACKAGES) and name not in {".git", "node_modules"}]
        for name in CACHE_NAMES.intersection(dirs):
            path = folder / name
            # A test can use these names too. Require a known cache marker.
            markers = ("SDKStatCaches.noindex", "SDKExplicitPrecompiledModules", "Build/Products")
            module_cache = name.startswith("ModuleCache") and any(path.glob("**/*.pcm"))
            if module_cache or any((path / marker).exists() for marker in markers):
                yield path
                dirs.remove(name)


def stale(path, cutoff):
    if path.is_symlink() or path.resolve() != path or not path.is_dir():
        return False
    for location, dirs, files in os.walk(path):
        folder = Path(location)
        if folder.stat().st_mtime >= cutoff:
            return False
        # .app bundles in Xcode Build/Products and Cargo bundle/macos are raw
        # build outputs. Refuse to prune directories holding exported packages.
        if any(name.endswith(PACKAGES[1:]) for name in dirs + files):
            return False
        for name in files:
            file = folder / name
            if file.lstat().st_mtime >= cutoff:
                return False
            if not (name.endswith(EVIDENCE) or (name.endswith(".json") and name.startswith(RECEIPTS))):
                continue
            parts = file.relative_to(path).parts
            if not ("Logs" in parts or "Intermediates.noindex" in parts or any(part.endswith(".app") for part in parts)):
                return False
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="remove eligible outputs instead of listing them")
    parser.add_argument("--older-than", type=int, default=7, metavar="DAYS",
                        help="minimum age in days (default: 7)")
    args = parser.parse_args()
    if args.older_than < 1:
        parser.error("--older-than must be at least 1 day")
    cutoff = time.time() - args.older_than * 86400
    count = 0
    for path in sorted(set(LOCAL_CACHES).union(scratch_caches())):
        if not stale(path, cutoff):
            continue
        if args.apply:
            shutil.rmtree(path)
        print(f"{'Removed' if args.apply else 'Would remove'} {path.relative_to(ROOT)}")
        count += 1
    print(f"{count} stale build director{'y' if count == 1 else 'ies'} "
          f"{'removed' if args.apply else 'eligible; run with --apply to remove'}")


if __name__ == "__main__":
    main()
