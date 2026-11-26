# quiet App Icon

Parametric vector source and reproducible generator for the `quiet` desktop app icon.

## Design

Built in the shared family language of `kip`, `hark`, and `zoet`:

- **Plate**: 824×824 superellipse (`n = 5`) on a 1024×1024 canvas (100 px macOS safe margin), solid obsidian `#141416`.
- **Mark**: A single paper page with a turned top-right corner — the one atomic object in `quiet` — composed of two machined slabs canted `-8°` with generous breathing room inside the plate.
- **Optical variants**:
  - `appicon.svg` (`> 32 px`): warm-silver linear gradients with top-left lighting and a soft lift drop shadow.
  - `appicon-flat.svg` (`24–32 px`): flat `#FAF9F6` with a slightly wider fold crease for small-size legibility.
  - `appicon-small.svg` (`16 px`): simplified upright solid corner-notched page in `#FAF9F6` for crisp rendering on a 16×16 pixel grid.

## Regenerating

Requires Node.js, `rsvg-convert` (`brew install librsvg`), and macOS `iconutil` (for `.icns`).

```sh
# Regenerate source SVGs and render all PNG, ICO, and ICNS outputs into assets/icon/dist/
node assets/icon/generate.mjs

# Regenerate source SVGs only
node assets/icon/generate.mjs --svg-only
```

## Using with Tauri

When `apps/desktop` is scaffolded, copy the pre-rendered outputs from `assets/icon/dist/` into `apps/desktop/src-tauri/icons/`:

```sh
cp assets/icon/dist/* apps/desktop/src-tauri/icons/
```
