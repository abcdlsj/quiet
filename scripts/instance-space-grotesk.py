#!/usr/bin/env python3
"""Regenerate the iOS static Space Grotesk faces used by the content-font preset.

Space Grotesk ships from Google Fonts as a single variable TTF, but UIKit/SwiftUI
`Font.custom` needs real static faces per weight, so we instance 400/500/700,
subset them to the Latin ranges the web build uses, and write clean family names.

Usage (needs `pip install fonttools`):

    curl -L -o /tmp/SpaceGrotesk[wght].ttf \\
      'https://raw.githubusercontent.com/google/fonts/main/ofl/spacegrotesk/SpaceGrotesk%5Bwght%5D.ttf'
    python3 scripts/instance-space-grotesk.py /tmp/'SpaceGrotesk[wght].ttf'

Output: apps/ios/Quiet/Resources/Fonts/SpaceGrotesk-{Regular,Medium,Bold}.ttf
License: SIL OFL 1.1 — see packages/design-tokens/fonts/OFL-SpaceGrotesk.txt
"""

from __future__ import annotations

import pathlib
import sys

from fontTools.ttLib import TTFont
from fontTools.subset import Options, Subsetter
from fontTools.varLib import instancer

# Latin + Latin-Extended + general punctuation, matching the woff2 subsets that
# packages/design-tokens/tokens.css declares. CJK always falls back to PingFang.
UNICODES = (
    list(range(0x0000, 0x0100))
    + [0x0131, 0x0152, 0x0153, 0x02BB, 0x02BC, 0x02C6, 0x02DA, 0x02DC, 0x0304, 0x0308]
    + list(range(0x2000, 0x2070))
    + [0x20AC, 0x2122, 0x2191, 0x2193, 0x2212, 0x2215, 0xFEFF, 0xFFFD]
    + list(range(0x0100, 0x02BB))
    + list(range(0x02BD, 0x02C6))
    + list(range(0x02C7, 0x02CC))
    + list(range(0x02CE, 0x02D7))
    + list(range(0x02DD, 0x02FF))
    + [0x0329]
    + list(range(0x1D00, 0x1DBF))
    + list(range(0x1E00, 0x1E9F))
    + list(range(0x1EF2, 0x1EFF))
    + [0x2020, 0x20A0]
    + list(range(0x20A0, 0x20AB))
    + list(range(0x20AD, 0x20C5))
    + [0x2113]
    + list(range(0x2C60, 0x2C7F))
    + list(range(0xA720, 0xA7FF))
)

FACES = [(400, "Regular"), (500, "Medium"), (700, "Bold")]

OUT_DIR = pathlib.Path(__file__).resolve().parent.parent / "apps/ios/Quiet/Resources/Fonts"


def build(src: pathlib.Path) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for weight, subfamily in FACES:
        font = instancer.instantiateVariableFont(
            TTFont(src), {"wght": weight}, inplace=False, updateFontNames=False
        )

        options = Options()
        options.layout_features = ["*"]
        options.name_IDs = ["*"]
        options.name_legacy = True
        options.recalc_bounds = True
        options.drop_tables = []
        subsetter = Subsetter(options)
        subsetter.populate(unicodes=UNICODES)
        subsetter.subset(font)

        postscript = f"SpaceGrotesk-{subfamily}"
        name = font["name"]
        for name_id in (1, 2, 4, 6, 16, 17, 21, 22):
            name.removeNames(nameID=name_id)
        for platform in ((3, 1, 0x409), (1, 0, 0)):
            name.setName("Space Grotesk", 1, *platform)
            name.setName(subfamily, 2, *platform)
            name.setName(f"Space Grotesk {subfamily}", 4, *platform)
            name.setName(postscript, 6, *platform)
            name.setName("Space Grotesk", 16, *platform)
            name.setName(subfamily, 17, *platform)

        os2 = font["OS/2"]
        os2.usWeightClass = weight
        is_bold = weight >= 700
        os2.fsSelection = (os2.fsSelection & ~0x60) | (0x20 if is_bold else 0x40)
        font["head"].macStyle = (font["head"].macStyle & ~0x01) | (0x01 if is_bold else 0)

        out = OUT_DIR / f"{postscript}.ttf"
        font.save(out)
        print(f"{out} ({out.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(f"usage: {sys.argv[0]} <SpaceGrotesk[wght].ttf>")
    build(pathlib.Path(sys.argv[1]))
