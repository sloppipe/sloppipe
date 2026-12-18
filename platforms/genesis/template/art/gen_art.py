#!/usr/bin/env python3
"""Template art generator: one full-screen title image drawn in code with the kit's pix helpers.
Run from the repo root:  .venv/bin/python games/<game>/art/gen_art.py
Writes res/gfx/title.png (indexed, 16 colors; rescomp input, committed).
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

def kit_art():
    """platforms/genesis/art (pix.py) from the nearest parent that has it (works in games/ and the template)."""
    d = HERE
    while d != os.path.dirname(d):
        cand = os.path.join(d, "platforms", "genesis", "art")
        if os.path.isfile(os.path.join(cand, "pix.py")):
            return cand
        d = os.path.dirname(d)
    sys.exit("gen_art: platforms/genesis/art/pix.py not found above " + HERE)


sys.path.insert(1, kit_art())
from pix import Pic, lv, dither  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, ".."))   # the game dir
GFX = os.path.join(ROOT, "res", "gfx")

# PAL0. Index 0 is the backdrop; index 15 is the SGDK text color, so keep it bright.
PAL = [
    lv(0, 0, 1),  # 0 backdrop
    lv(0, 0, 0),  # 1 black
    lv(0, 1, 2),  # 2 navy
    lv(1, 2, 4),  # 3 blue
    lv(2, 4, 6),  # 4 sky
    lv(7, 4, 0),  # 5 amber
    lv(7, 6, 2),  # 6 amber light
    lv(3, 3, 3),  # 7 gray
    lv(0, 0, 0), lv(0, 0, 0), lv(0, 0, 0), lv(0, 0, 0), lv(0, 0, 0), lv(0, 0, 0),
    lv(5, 5, 5),  # 14 silver
    lv(7, 7, 7),  # 15 white (text)
]


def title():
    p = Pic(320, 224, PAL, fill=0)
    for y in range(224):            # dithered sky gradient, 8 px bands
        lvl = min(16, y * 16 // 160)
        for x in range(320):
            p.put(x, y, 3 if dither(x, y, lvl) else 2)
    p.rect(0, 160, 319, 223, 1)     # floor
    p.hline(0, 319, 160, 14)
    p.box(32, 40, 287, 119, 6)      # placeholder logo plate
    p.rect(33, 41, 286, 118, 5)
    p.rect(48, 64, 271, 95, 1)
    for i in range(8):              # a few "pixels" on the plate
        p.rect(64 + i * 26, 72, 79 + i * 26, 87, 4 if i % 2 else 15)
    p.save(os.path.join(GFX, "title.png"))


if __name__ == "__main__":
    os.makedirs(GFX, exist_ok=True)
    title()
    print("art: wrote", os.path.relpath(os.path.join(GFX, "title.png"), ROOT))
