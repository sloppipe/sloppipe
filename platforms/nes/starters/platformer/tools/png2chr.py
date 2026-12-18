"""Convert indexed PNG tile sheets to NES CHR-ROM (2 bits per pixel, planar).

    python tools/png2chr.py --bg bg.png --spr spr.png -o chr.bin [--json chr.json]

Each sheet is one pattern table: a 128x128 image read as 16x16 tiles of 8x8 pixels, tile n at
column n % 16, row n // 16. Pixel values must be colour indices 0..3 (an indexed "P" or "L"
image; 0 is transparent for sprites and the backdrop for background). Anything else is refused,
so a hand-drawn sheet from any pixel editor works if it is saved with a 4-entry palette.
--bg becomes $0000-$0FFF and --spr $1000-$1FFF (the game sets PPUCTRL so sprites use $1000).
Output: exactly 8192 bytes. --json writes per-table tile usage for tools/budget.py.
"""
import argparse
import json
import sys

from PIL import Image


def table(path):
    im = Image.open(path)
    if im.mode not in ("P", "L"):
        sys.exit(f"png2chr: {path}: mode {im.mode}; save it as an indexed (palette) PNG")
    if im.size != (128, 128):
        sys.exit(f"png2chr: {path}: size {im.size}; a pattern table sheet is 128x128")
    px = im.load()
    out = bytearray()
    used = 0
    for n in range(256):
        tx, ty = (n % 16) * 8, (n // 16) * 8
        lo, hi = bytearray(8), bytearray(8)
        for y in range(8):
            for x in range(8):
                c = px[tx + x, ty + y]
                if c > 3:
                    sys.exit(f"png2chr: {path}: pixel ({tx + x},{ty + y}) has colour index {c}; only 0..3 fit a tile")
                lo[y] |= (c & 1) << (7 - x)
                hi[y] |= (c >> 1) << (7 - x)
        if any(lo) or any(hi):
            used += 1
        out += lo + hi
    return out, used


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bg", required=True)
    ap.add_argument("--spr", required=True)
    ap.add_argument("-o", "--out", required=True)
    ap.add_argument("--json")
    a = ap.parse_args()
    bg, bg_used = table(a.bg)
    spr, spr_used = table(a.spr)
    data = bg + spr
    assert len(data) == 8192
    with open(a.out, "wb") as f:
        f.write(data)
    if a.json:
        with open(a.json, "w") as f:
            json.dump({"bg_nonblank_tiles": bg_used, "spr_nonblank_tiles": spr_used, "bytes": len(data)}, f, indent=1)
    print(f"png2chr: {bg_used} BG + {spr_used} sprite tiles with pixels -> {a.out} (8192 bytes)")


if __name__ == "__main__":
    main()
