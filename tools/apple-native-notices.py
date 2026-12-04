"""Refresh the checked-in Apple native notices from locked, locally cached crates."""
import argparse
import csv
import json
import subprocess
from collections import defaultdict
from pathlib import Path


def cargo(*args):
    return subprocess.check_output(["cargo", *args, "--locked", "--offline"], text=True)


packages = {}
for target in ("aarch64-apple-darwin", "aarch64-apple-ios"):
    rows = cargo("tree", "--target", target, "-p", "moomux-tauri", "--features",
                 "custom-protocol", "--edges", "normal,no-proc-macro", "--prefix", "none")
    runtime = {tuple(line.split()[:2]) for line in rows.splitlines()}
    metadata = json.loads(cargo("metadata", "--format-version", "1", "--filter-platform", target))
    for package in metadata["packages"]:
        key = package["name"], "v" + package["version"]
        if key in runtime and package["source"]:
            packages[key] = package

objc_dir = Path("ui/notices/objc2")
with (objc_dir / "releases.tsv").open() as manifest:
    objc_releases = {(row["crate"], row["version"]): row
                     for row in csv.DictReader(manifest, delimiter="\t")}

groups = defaultdict(list)
inventory = []
for key, package in sorted(packages.items()):
    name = " ".join(key)
    root = Path(package["manifest_path"]).parent
    files = [p for p in root.iterdir() if p.is_file() and
             p.name.lower().startswith(("license", "licence", "copying", "notice", "copyright"))]
    if package["license_file"]:
        files.append(root / package["license_file"])
    # Both allocator crates ship from the same repository and declare BSD-3-Clause.
    if key[0] == "alloc-stdlib" and not files:
        sibling = next(p for (n, _), p in packages.items() if n == "alloc-no-stdlib")
        assert sibling["repository"] == package["repository"]
        files.append(Path(sibling["manifest_path"]).with_name("LICENSE"))
    inventory.append(f"{name}: {package['license'] or package['license_file']}")
    if package["repository"] == "https://github.com/madsmtm/objc2":
        reviewed = objc_releases.get((package["name"], package["version"]))
        commit = json.loads((root / ".cargo_vcs_info.json").read_text())["git"]["sha1"]
        if not reviewed or reviewed["commit"] != commit or reviewed["license"] != package["license"]:
            raise ValueError(f"Review tagged objc2 notices for {name}")
        inventory[-1] += f" (MIT selected; upstream tag {reviewed['tag']})"
        if package["authors"]:
            inventory[-1] += "; manifest authors: " + ", ".join(package["authors"])
        groups["Tagged upstream license policy:\n\n" + (objc_dir / "LICENSE.md").read_text().strip()].append(name)
        groups["MIT text supplied by upstream after these tags:\n\n" +
               (objc_dir / "LICENSE-MIT.txt").read_text().strip()].append(name)
        if package["license"] == "MIT":
            groups["Historical objc2 repository MIT notice retained for legacy code:\n\n" +
                   (objc_dir / "LICENSE-historical.txt").read_text().strip()].append(name)
    elif not files:
        raise ValueError(f"No reviewed license text for {name}")
    for text in sorted({p.read_text().strip() for p in files}):
        groups[text].append(name)

parts = ["Apple native components (Mac and iPhone release dependency graphs)", "\n".join(inventory)]
for text, names in groups.items():
    parts.extend([", ".join(names), text])
output = Path("ui/apple-native-notices.txt")
text = "\n\n".join(parts) + "\n"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true", help="compare generated notices without writing")
if parser.parse_args().check:
    if output.read_text() != text:
        raise SystemExit(f"{output} is stale; regenerate it before packaging")
    print(f"{output}: matches {len(packages)} locked Apple runtime packages")
else:
    output.write_text(text)
