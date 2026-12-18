#!/usr/bin/env python3
"""Count unique 8x8 tiles (with H/V flip dedupe) per image, to check VRAM budgets."""
import sys
from PIL import Image
for path in sys.argv[1:]:
    im = Image.open(path)
    px = im.load()
    seen = set()
    for ty in range(im.height // 8):
        for tx in range(im.width // 8):
            t = tuple(tuple(px[tx * 8 + x, ty * 8 + y] & 15 for x in range(8)) for y in range(8))
            h = tuple(r[::-1] for r in t)
            v = t[::-1]
            hv = h[::-1]
            if not ({t, h, v, hv} & seen):
                seen.add(t)
    print(f"{path}: {len(seen)} tiles")
