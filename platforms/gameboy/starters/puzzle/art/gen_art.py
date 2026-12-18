"""Art generator: the editable source of every tile in the game.

    python art/gen_art.py OUTDIR

Writes OUTDIR/tiles.png (2-bit indexed tile sheet, consumed by GBDK's png2asset),
OUTDIR/tile_ids.h (tile index constants for the C code) and OUTDIR/contact.png (3x
nearest-neighbour contact sheet for review). Deterministic: same source, same bytes.

Colour indices are Game Boy shades: 0 lightest .. 3 darkest. Every shape must read in
those four shades alone; CGB palettes (src/palettes.c) only add hue on top.
To change art: edit the draw_* functions or the FONT/LOGO data below, then rebuild.
"""
import math
import sys
from pathlib import Path

from PIL import Image

from pix import GB_SHADES, Pic

LOGO_TEXT = "SUNPOTS"

# 5x7 glyphs; '#' = ink. Order here does not matter; FONT_ORDER fixes tile order.
FONT = {
    'A': [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    'B': ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
    'C': [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
    'D': ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
    'E': ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
    'F': ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
    'G': [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####"],
    'H': ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    'I': [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
    'J': ["..###", "...#.", "...#.", "...#.", "#..#.", "#..#.", ".##.."],
    'K': ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
    'L': ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
    'M': ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
    'N': ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
    'O': [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    'P': ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
    'Q': [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
    'R': ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
    'S': [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
    'T': ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
    'U': ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    'V': ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
    'W': ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
    'X': ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
    'Y': ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
    'Z': ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
    '0': [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
    '1': ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
    '2': [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
    '3': ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
    '4': ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
    '5': ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
    '6': ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
    '7': ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
    '8': [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
    '9': [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
    '!': ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
    '-': [".....", ".....", ".....", "#####", ".....", ".....", "....."],
    '.': [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
    ':': [".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
    '/': ["....#", "...#.", "...#.", "..#..", ".#...", ".#...", "#...."],
    "'": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
}
FONT_ORDER = " 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
FONT_PUNCT = "!-.:'/*$"          # '*' = sun icon, '$' = pot icon (HUD)


def pic(w=16, h=16, fill=0):
    return Pic(w, h, GB_SHADES, fill)


def glyph_tile(ch):
    p = pic(8, 8)
    if ch == '*':
        p.disc(3.5, 3.5, 2.2, 2)
        for dx, dy in ((0, -1), (0, 1), (-1, 0), (1, 0), (-1, -1), (1, 1), (-1, 1), (1, -1)):
            p.put(int(3.5 + dx * 3.6), int(3.5 + dy * 3.6), 3)
        p.put(3, 3, 1); p.put(4, 3, 1)
    elif ch == '$':
        p.rect(1, 1, 6, 2, 2); p.hline(1, 6, 1, 3)
        p.poly([(1.5, 3), (6.5, 3), (5.5, 7), (2.5, 7)], 2)
        p.vline(2, 3, 5, 1)
    elif ch != ' ':
        for y, row in enumerate(FONT[ch]):
            for x, c in enumerate(row):
                if c == '#':
                    p.put(x + 1, y, 3)
    return p


# ---- 16x16 metatiles (background) -------------------------------------------------------
def draw_floor(alt):
    p = pic()
    for x, y in ((3, 4), (11, 2), (7, 11), (13, 12), (2, 13), (9, 6)):
        p.put(x, y, 1)
    if alt:  # grass tuft
        for x, y0 in ((6, 10), (8, 9), (10, 10)):
            p.vline(x, y0, 12, 2)
        p.put(5, 9, 1); p.put(11, 9, 1)
    return p


def draw_wall():
    p = pic(fill=2)
    for y0, xs in ((0, (15,)), (8, (7,))):
        p.hline(0, 15, y0 + 7, 3)
        for x in xs:
            p.vline(x, y0, y0 + 6, 3)
        p.hline(0, 14, y0, 1)          # top highlight of each brick row
    p.put(4, 3, 1); p.put(11, 12, 1); p.put(2, 11, 3); p.put(12, 4, 3)
    return p


def sun_patch(p, bg, ring, core):
    p.rect(0, 0, 15, 15, bg)
    for i in range(8):
        a = i * math.pi / 4
        for r in (5.6, 6.6):
            p.put(int(round(7.5 + r * math.cos(a))), int(round(7.5 + r * math.sin(a))), ring)
    p.disc(7.5, 7.5, 4.0, ring)
    p.disc(7.5, 7.5, 3.0, core)


def draw_goal():
    p = pic()
    sun_patch(p, 1, 2, 0)
    return p


def pot_shape(sprout=False, bloom=0):
    """Pot on a transparent (index 0) canvas, outlined in 3. No index 0 inside the pot.
    A planted pot (sprout or bloom) sits lower so the plant reads above it."""
    p = pic()
    top = 7 if (sprout or bloom) else 5
    p.rect(3, top, 12, top + 2, 2)                          # rim
    p.poly([(4, top + 3), (12, top + 3), (11, 15), (5, 15)], 2)
    p.hline(4, 11, top, 1)                                  # rim highlight
    p.vline(5, top + 4, 13, 1)                              # body highlight
    if sprout:
        p.vline(7, 3, top - 1, 3)
        p.disc(5.0, 3.5, 1.6, 1); p.disc(10.0, 2.5, 1.6, 1)
    if bloom:
        p.vline(7, 4, top - 1, 3)
        r = 2.4 if bloom == 1 else 3.2
        petals = 4 if bloom == 1 else 6
        for i in range(petals):
            a = i * 2 * math.pi / petals + (math.pi / 4 if bloom == 1 else 0)
            p.disc(7.5 + r * math.cos(a), 3.5 + r * math.sin(a), 1.5, 1)
        p.disc(7.5, 3.5, 1.1, 2)
    p.outline(3)
    return p


def on_bg(bg, fg):
    out = pic()
    out.paste(bg, 0, 0, transparent=False)
    out.paste(fg, 0, 0, transparent=True)
    return out


def draw_pot():
    return on_bg(draw_floor(False), pot_shape())


def lit_bg():
    """A sunlit cell: white with the sun's ray dots, so a planted pot reads as 'in the sun'."""
    p = pic()
    for i in range(8):
        a = i * math.pi / 4
        p.put(int(round(7.5 + 7.0 * math.cos(a))), int(round(7.5 + 7.0 * math.sin(a))), 2)
    return p


def draw_pot_goal():
    return on_bg(lit_bg(), pot_shape(sprout=True))


def draw_bloom(n):
    return on_bg(lit_bg(), pot_shape(bloom=n))


def draw_outside():
    p = pic(fill=2)
    for y in range(16):
        for x in range(16):
            if (x * 3 + y * 5) % 7 == 0:
                p.put(x, y, 3)
    for cx, cy in ((4, 4), (12, 6), (6, 12), (13, 13)):
        p.disc(cx + 0.5, cy + 1.5, 2.2, 3)
        p.disc(cx, cy, 2.2, 1)
        p.put(int(cx) - 1, int(cy) - 1, 0)
    return p


def draw_hud_line():
    p = pic(8, 8)
    p.hline(0, 7, 5, 1); p.hline(0, 7, 6, 3); p.hline(0, 7, 7, 2)
    return p


def draw_logo():
    w = len(LOGO_TEXT) * 16
    p = pic(w, 16)
    for i, ch in enumerate(LOGO_TEXT):
        for y, row in enumerate(FONT[ch]):
            for x, c in enumerate(row):
                if c == '#':
                    p.rect(i * 16 + 3 + x * 2, 1 + y * 2, i * 16 + 4 + x * 2, 2 + y * 2, 1)
    p.outline(3)
    shadow = pic(w, 16)
    for y in range(16):
        for x in range(w):
            if p.get(x, y) and not p.get(x - 1, y - 1) and x >= 1 and y >= 1:
                shadow.put(x, y, 2)
    out = pic(w, 16)
    for y in range(16):
        for x in range(w):
            if p.get(x - 1, y - 1) and not p.get(x, y):
                out.put(x, y, 2)
    out.paste(p, 0, 0)
    return out


def draw_big_sun():
    p = pic(32, 32)
    for i in range(12):
        a = i * math.pi / 6
        p.line(int(15.5 + 11 * math.cos(a)), int(15.5 + 11 * math.sin(a)),
               int(15.5 + 15 * math.cos(a)), int(15.5 + 15 * math.sin(a)), 2)
    p.disc(15.5, 15.5, 9.5, 3)
    p.disc(15.5, 15.5, 8.5, 1)
    p.disc(11.5, 11.0, 1.6, 0)
    for ex in (12, 19):                          # eyes
        p.rect(ex, 13, ex + 1, 15, 3)
    for x in range(12, 21):                      # smile
        y = 19 + int(round(1.5 * math.sin((x - 12) / 8 * math.pi)))
        p.put(x, y, 3)
    p.put(10, 17, 2); p.put(21, 17, 2)           # cheeks
    return p


# ---- 16x16 sprites (index 0 = transparent) -----------------------------------------------
def spiky(p, x0, y0, x1, y1):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            if p.get(x, y) == 2 and (x + 2 * y) % 4 == 0:
                p.put(x, y, 3)


def draw_hog(facing, step):
    p = pic()
    bob = 1 if step else 0
    if facing == 'side':
        p.ellipse(6.5, 8.5 - bob, 6.2, 5.6, 2)
        for x in range(1, 11, 2):                # back spikes
            p.put(x, 2 - bob, 2); p.put(x - 1, 3 - bob, 2)
        spiky(p, 0, 0, 15, 15)
        p.ellipse(11.5, 10 - bob, 3.4, 3.0, 1)
        p.poly([(12, 9 - bob), (15.5, 11 - bob), (12, 13 - bob)], 1)
        p.outline(3)
        p.put(15, 11 - bob, 3)                   # nose
        p.put(12, 9 - bob, 3)                    # eye
        feet = ((4, 14), (9, 14)) if not step else ((3, 14), (10, 14))
    else:
        p.ellipse(7.5, 8.5 - bob, 7.0, 6.2, 2)
        for x in range(2, 14, 2):                # crown spikes
            p.put(x, 1 - bob, 2); p.put(x + 1, 2 - bob, 2)
        spiky(p, 0, 0, 15, 15)
        if facing == 'down':
            p.ellipse(7.5, 10.5 - bob, 4.4, 3.6, 1)
        p.outline(3)
        if facing == 'down':
            p.put(5, 9 - bob, 3); p.put(10, 9 - bob, 3)
            p.rect(7, 12 - bob, 8, 12 - bob, 3)
            p.put(4, 11 - bob, 2); p.put(11, 11 - bob, 2)  # cheeks
        else:
            for x in range(4, 12, 3):
                p.put(x, 5 - bob, 1)
        feet = ((4, 15), (11, 15)) if not step else ((5, 15), (10, 15))
    for fx, fy in feet:
        p.rect(fx, fy - 1, fx + 1, fy, 3)
    return p


def draw_spark():
    p = pic(8, 8)
    p.hline(1, 6, 3, 2); p.vline(3, 0, 6, 2)
    p.put(3, 3, 1); p.put(4, 3, 1); p.put(3, 4, 1)
    p.put(0, 3, 3); p.put(6, 3, 3); p.put(3, 0, 3); p.put(3, 6, 3)
    return p


# ---- sheet assembly ----------------------------------------------------------------------
def tiles_of(p, w_tiles, h_tiles):
    """Split a picture into 8x8 tiles, row-major."""
    out = []
    for ty in range(h_tiles):
        for tx in range(w_tiles):
            out.append([[p.get(tx * 8 + x, ty * 8 + y) for x in range(8)] for y in range(8)])
    return out


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen_art.py OUTDIR")
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    tiles, defs, contact = [], [], []

    def add(name, p, w, h, review=True):
        defs.append((name, len(tiles)))
        tiles.extend(tiles_of(p, w, h))
        if review:
            contact.append((name, p))

    font_chars = FONT_ORDER + FONT_PUNCT
    for ch in font_chars:
        tiles.append(tiles_of(glyph_tile(ch), 1, 1)[0])
    defs.append(("T_FONT", 0))
    add("T_HUD_LINE", draw_hud_line(), 1, 1, review=False)
    metas = [("M_FLOOR", draw_floor(False)), ("M_FLOOR2", draw_floor(True)), ("M_WALL", draw_wall()),
             ("M_GOAL", draw_goal()), ("M_POT", draw_pot()), ("M_POT_GOAL", draw_pot_goal()),
             ("M_BLOOM1", draw_bloom(1)), ("M_BLOOM2", draw_bloom(2)), ("M_OUTSIDE", draw_outside())]
    for name, p in metas:   # metatiles: 4 consecutive tiles TL, TR, BL, BR
        add(name, p, 2, 2)
    logo = draw_logo()
    add("T_LOGO", logo, logo.w // 8, 2)
    add("T_BIG_SUN", draw_big_sun(), 4, 4)
    bg_count = len(tiles)
    spr_defs = []
    for name, p, w, h in (("S_HOG_DOWN0", draw_hog('down', 0), 2, 2), ("S_HOG_DOWN1", draw_hog('down', 1), 2, 2),
                          ("S_HOG_UP0", draw_hog('up', 0), 2, 2), ("S_HOG_UP1", draw_hog('up', 1), 2, 2),
                          ("S_HOG_SIDE0", draw_hog('side', 0), 2, 2), ("S_HOG_SIDE1", draw_hog('side', 1), 2, 2),
                          ("S_POT", pot_shape(), 2, 2), ("S_SPARK", draw_spark(), 1, 1)):
        spr_defs.append((name, len(tiles) - bg_count))
        tiles.extend(tiles_of(p, w, h))
        contact.append((name, p))
    spr_count = len(tiles) - bg_count
    SPR_VRAM = 224
    assert bg_count <= SPR_VRAM, f"background tiles ({bg_count}) overflow into sprite VRAM at {SPR_VRAM}"
    assert spr_count <= 256 - SPR_VRAM, f"too many sprite tiles ({spr_count})"

    # Sheet: 16 tiles per row, tile i at (i % 16, i // 16). png2asset -keep_duplicate_tiles keeps order.
    rows = (len(tiles) + 15) // 16
    sheet = Image.new("P", (128, rows * 8), 0)
    sheet.putpalette([c for rgb in GB_SHADES for c in rgb])
    px = sheet.load()
    for i, t in enumerate(tiles):
        for y in range(8):
            for x in range(8):
                px[(i % 16) * 8 + x, (i // 16) * 8 + y] = t[y][x]
    sheet.save(out / "tiles.png", bits=2, optimize=False)

    h = ["/* Generated by art/gen_art.py. Do not edit; edit the generator and rebuild. */",
         "#ifndef TILE_IDS_H", "#define TILE_IDS_H",
         f"#define TILE_BG_COUNT {bg_count}", f"#define TILE_SPR_COUNT {spr_count}",
         f"#define SPR_VRAM {SPR_VRAM}", f"#define TILE_TOTAL {len(tiles)}",
         f'#define FONT_PUNCT "{FONT_PUNCT}"', f"#define T_FONT_DIGIT 1", f"#define T_FONT_ALPHA 11",
         f"#define T_FONT_PUNCT {len(FONT_ORDER)}",
         f"#define LOGO_W {logo.w // 8}", "#define LOGO_H 2"]
    h += [f"#define {n} {i}" for n, i in defs]
    h += [f"#define {n} {SPR_VRAM + i}  /* sprite tile {i} */" for n, i in spr_defs]
    h += ["#endif", ""]
    (out / "tile_ids.h").write_text("\n".join(h))

    # Contact sheet for review: each asset at 3x on a mid-gray card, labels omitted (see names in tile_ids.h).
    cell = 34
    cols = 8
    rows_c = (len(contact) + cols - 1) // cols
    cs = Image.new("RGB", (cols * (cell * 3 + 6), rows_c * (cell * 3 + 6)), (40, 40, 48))
    for i, (_, p) in enumerate(contact):
        rgb = p.img.convert("RGB")
        if p.w > cell or p.h > cell:
            rgb = rgb.crop((0, 0, min(p.w, cell), min(p.h, cell)))
        rgb = rgb.resize((rgb.width * 3, rgb.height * 3), Image.NEAREST)
        cs.paste(rgb, ((i % cols) * (cell * 3 + 6) + 3, (i // cols) * (cell * 3 + 6) + 3))
    cs.save(out / "contact.png")
    logo3 = logo.img.convert("RGB").resize((logo.w * 3, 48), Image.NEAREST)
    logo3.save(out / "logo3x.png")
    print(f"gen_art: {bg_count} bg tiles, {spr_count} sprite tiles -> {out}")


if __name__ == "__main__":
    main()
