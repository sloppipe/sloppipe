"""Capture statistics for the visual gate (runs in the kit venv, needs Pillow).

    python imgstats.py A.png B.png ...   ->  JSON {path: {"w","h","colors","luma","dark"}} on stdout

colors: distinct colours in a 32x18 sample grid (a blank or single-colour frame gives 1-2);
luma: mean brightness 0..255; dark: share of sampled pixels darker than 12.
"""
import json
import sys

from PIL import Image


def stats(path):
    im = Image.open(path).convert("RGB")
    w, h = im.size
    pts = [im.getpixel((int((x + 0.5) * w / 32), int((y + 0.5) * h / 18))) for y in range(18) for x in range(32)]
    luma = [0.299 * r + 0.587 * g + 0.114 * b for r, g, b in pts]
    return {"w": w, "h": h, "colors": len(set(pts)), "luma": round(sum(luma) / len(luma), 1),
            "dark": round(sum(1 for v in luma if v < 12) / len(luma), 3)}


if __name__ == "__main__":
    print(json.dumps({p: stats(p) for p in sys.argv[1:]}))
