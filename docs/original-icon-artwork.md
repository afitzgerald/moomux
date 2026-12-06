# Original Moomux icon artwork

The source is [`afitzgerald/moomux-mac` at `2ad0e93`](https://github.com/afitzgerald/moomux-mac/tree/2ad0e93b737d63d328cd0c82b17a4d39b27d5b94).
The original Mac icon (`Resources/AppIcon.icns`), Peekaboo bitmap
(`Resources/PeekabooPlate.png`), Swift brand catalog
(`Sources/MoomuxKit/Resources/BrandMarks.xcassets/`), iPhone catalog's top-level
`Contents.json`, and `Scripts/rasterize.swift` are preserved at their original
paths and match that commit byte for byte. The original Mac icon predates the
margin added to the shipping Tauri icon.

The rest of the tracked artwork is already present at these byte-identical paths:

| Original path | Path in this repository |
| --- | --- |
| `Resources/icons/moomux-menubar.svg` | `src-tauri/icons/moomux-menubar.svg` |
| `Resources/icons/moomux-peekaboo-plate.svg` | `ui/marks/peekaboo-plate.svg` |
| `Resources/icons/moomux-peekaboo.svg` | `ui/marks/peekaboo.svg` |
| `Resources/icons/moomux-terminal-nose-plate.svg` | `ui/marks/cow-plate.svg` |
| `Resources/icons/moomux-terminal-nose.svg` | `ui/marks/cow.svg` |
| `Sources/MoomuxiOS/Assets.xcassets/AppIcon.appiconset/Contents.json` | `src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/Contents.json` |
| `Resources/ghostty-themes/` (all 69 themes) | `native/ghostty/themes/` |

Copy the preserved files and map these counterparts back to their original
paths to recover the exact tracked artwork layout. Earlier revisions are
available in the [Swift repo's history](https://github.com/afitzgerald/moomux-mac/commits/main/).

## Regenerate the original iPhone PNGs

The Swift app generated these PNGs at build time. Run the following on macOS
from this repo's root. It writes to a fresh scratch directory and follows the
iPhone archive rules in the [original Makefile](https://github.com/afitzgerald/moomux-mac/blob/2ad0e93b737d63d328cd0c82b17a4d39b27d5b94/Makefile#L538-L549).

```sh
scratch="$(mktemp -d "${TMPDIR:-/tmp}/moomux-icons.XXXXXXXX")" || exit 1
ios="$scratch/Sources/MoomuxiOS"
appicons="$ios/Assets.xcassets/AppIcon.appiconset"
mkdir -p "$appicons" &&
  cp Sources/MoomuxiOS/Assets.xcassets/Contents.json "$ios/Assets.xcassets/" &&
  cp src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/Contents.json "$appicons/" &&
  swift Scripts/rasterize.swift ui/marks/cow.svg "$ios/moomux-terminal-nose.png" 84 &&
  sed -E 's/ rx="[0-9]+" ry="[0-9]+"//' ui/marks/cow-plate.svg > "$scratch/icon-full-bleed.svg" &&
  swift Scripts/rasterize.swift "$scratch/icon-full-bleed.svg" "$appicons/icon-1024.png" 1024 --opaque
```
