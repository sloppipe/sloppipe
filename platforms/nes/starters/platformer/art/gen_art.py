"""Generate every graphic of the platformer starter (Pillow, indexed colour, original art).

    python art/gen_art.py OUT_DIR

Writes into OUT_DIR (build/gen/, never edit those files):
  bg.png, spr.png     128x128 indexed sheets (pixel value = 2-bit colour index 0..3), one per
                      pattern table; tools/png2chr.py turns them into the 8 KiB CHR-ROM
  art.json            palettes, tile and metatile tables, the title screen (for levels.py and budget.py)
  art.c, art.h        the same tables for the game code
  contact.png         3x review sheet in real NES colours (metatiles, sprites, font)
  title_preview.png   the title screen as the PPU will show it (without sprites)

To change art: edit the draw_* functions, FONT, LOGO_TEXT or the PALETTES below, then rebuild.
A hand-drawn sheet works too: any 128x128 indexed PNG whose pixels are 0..3 can replace
bg.png/spr.png (see tools/png2chr.py), as long as the tile numbers in art.h still match.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pix import Pic, dither  # noqa: E402

LOGO_TEXT = "LEAFHOP"

# NES colour numbers ($00-$3F). Entry 0 of every palette is the shared backdrop.
BACKDROP = 0x01                       # deep night blue
PALETTES = {
    "bg": [[BACKDROP, 0x07, 0x1A, 0x30],   # 0 ground and HUD text: soil, grass, white
           [BACKDROP, 0x2D, 0x10, 0x30],   # 1 stone: dark grey, grey, white
           [BACKDROP, 0x06, 0x16, 0x37],   # 2 thorns: dark red, red, tan tips
           [BACKDROP, 0x17, 0x28, 0x38]],  # 3 lantern flower, stars, logo: brown, yellow, pale
    "spr": [[BACKDROP, 0x0F, 0x27, 0x2A],  # 0 hero: outline, orange, leaf green
            [BACKDROP, 0x0F, 0x14, 0x24],  # 1 beetle: outline, purple, pink
            [BACKDROP, 0x0F, 0x28, 0x30],  # 2 sparkles: outline, yellow, white
            [BACKDROP, 0x0F, 0x30, 0x10]],  # 3 hero hurt flash: outline, white, grey
}

# Approximate 2C02 colours, only for the PNG previews (the console has its own).
NES_RGB = [
    0x666666, 0x002A88, 0x1412A7, 0x3B00A4, 0x5C007E, 0x6E0040, 0x6C0600, 0x561D00,
    0x333500, 0x0B4800, 0x005200, 0x004F08, 0x00404D, 0x000000, 0x000000, 0x000000,
    0xADADAD, 0x155FD9, 0x4240FF, 0x7527FE, 0xA01ACC, 0xB71E7B, 0xB53120, 0x994E00,
    0x6B6D00, 0x388700, 0x0C9300, 0x008F32, 0x007C8D, 0x000000, 0x000000, 0x000000,
    0xFFFEFF, 0x64B0FF, 0x9290FF, 0xC676FF, 0xF36AFF, 0xFE6ECC, 0xFE8170, 0xEA9E22,
    0xBCBE00, 0x88D800, 0x5CE430, 0x45E082, 0x48CDDE, 0x4F4F4F, 0x000000, 0x000000,
    0xFFFEFF, 0xC0DFFF, 0xD3D2FF, 0xE8C8FF, 0xFBC2FF, 0xFEC4EA, 0xFECCC5, 0xF7D8A5,
    0xE4E594, 0xCFEF96, 0xBDF4AB, 0xB3F3CC, 0xB5EBF2, 0xB8B8B8, 0x000000, 0x000000,
]
SHEET_PAL = [(0, 0, 0), (85, 85, 85), (170, 170, 170), (255, 255, 255)]   # how bg.png/spr.png look

# 5x7 glyphs; '#' = ink. Font tiles sit at their ASCII code in the BG table (0x20..0x5F).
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

# Metatile flags (must match the game's use in src/main.c)
F_SOLID, F_HAZARD, F_GOAL = 1, 2, 4


def pic(w=16, h=16):
    return Pic(w, h, SHEET_PAL, 0)


# ---------------------------------------------------------------- background metatiles (16x16)
def draw_sky():
    return pic()


def draw_star():
    p = pic()
    for x, y, big in ((4, 5, True), (12, 12, False)):
        p.put(x, y, 3)
        if big:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                p.put(x + dx, y + dy, 2)
    return p


def soil(p, y0):
    for y in range(y0, 16):
        for x in range(16):
            p.put(x, y, 1)
    for x, y in ((3, 9), (11, 7), (7, 13), (13, 14), (1, 15)):   # pebbles and roots
        if y >= y0:
            p.put(x, y, 2 if (x + y) % 3 else 0)
            p.put(x + 1, y, 0 if (x + y) % 3 else 2)


def draw_grass():
    p = pic()
    soil(p, 5)
    for x in range(16):
        top = 1 + ((x * 7) % 3)          # ragged blade tips
        for y in range(top, 5 + (x % 2)):
            p.put(x, y, 2)
    for x in (2, 7, 12):                 # a few lit blade tips
        p.put(x, 1 + ((x * 7) % 3), 3)
    return p


def draw_dirt():
    p = pic()
    soil(p, 0)
    return p


def draw_stone():
    p = pic()
    p.rect(0, 0, 15, 15, 2)
    p.hline(0, 15, 0, 3)
    for y in (7, 15):
        p.hline(0, 15, y, 1)
    p.vline(7, 0, 7, 1)
    p.vline(3, 8, 15, 1)
    p.vline(12, 8, 15, 1)
    p.put(2, 3, 3)
    p.put(10, 11, 3)
    p.vline(15, 0, 15, 1)
    return p


def draw_thorns():
    p = pic()
    for x0 in (0, 5, 10):                # three bramble stalks in the lower half
        p.poly([(x0, 16), (x0 + 3, 7), (x0 + 6, 16)], 1)
        p.line(x0 + 3, 8, x0 + 3, 15, 2)
        p.put(x0 + 3, 7, 3)
        p.put(x0 + 3, 6, 3)
        p.put(x0 + 1, 12, 3)
        p.put(x0 + 5, 11, 3)
    p.hline(0, 15, 15, 2)
    return p


def draw_goal(bloom):
    p = pic()
    p.vline(8, 7, 15, 1)                 # stem
    p.put(7, 12, 1)
    p.put(6, 11, 1)
    p.put(9, 13, 1)
    p.put(10, 12, 1)
    if not bloom:
        p.ellipse(8, 5, 4, 5, 2)         # closed lantern bud, glowing seams
        p.vline(8, 1, 9, 3)
        p.vline(6, 3, 7, 3)
        p.vline(10, 3, 7, 3)
        p.put(8, 0, 1)
        p.put(1, 2, 3)
        p.put(15, 5, 3)
    else:
        for dx, dy in ((-4, -1), (4, -1), (-3, -5), (3, -5), (0, -6)):
            p.disc(8 + dx, 5 + dy, 2, 2)  # open petals
        p.disc(8, 4, 3, 3)               # glowing heart
        p.put(1, 1, 3)
        p.put(14, 2, 3)
        p.put(15, 9, 2)
        p.put(0, 8, 2)
    return p


def draw_tuft():
    p = pic()
    for x, h in ((4, 4), (6, 6), (8, 3), (10, 5), (12, 4)):
        p.vline(x, 16 - h, 15, 2)
    p.put(6, 9, 3)
    p.put(5, 9, 3)
    p.put(7, 9, 3)
    p.put(6, 8, 3)
    p.put(6, 10, 3)
    return p


# ---------------------------------------------------------------- sprites (16x16, 2x2 tiles)
def draw_hero(frame):
    """frame: idle, run1, run2, jump, fall, hurt. Faces right; the game flips it for left."""
    p = pic()
    bob = 1 if frame == "run2" else 0
    ry = 5.0 if frame != "jump" else 5.5
    cy = 8.5 + bob - (0.5 if frame == "jump" else 0)
    p.ellipse(7.5, cy, 5.2, ry, 2)
    feet = {"idle": ((4, 6), (9, 11)), "run1": ((2, 4), (11, 13)), "run2": ((5, 7), (8, 10)),
            "jump": ((5, 6), (9, 10)), "fall": ((3, 5), (10, 12)), "hurt": ((4, 6), (9, 11))}[frame]
    fy = 14 if frame != "jump" else 13
    for x0, x1 in feet:                     # orange feet, outlined with the body
        p.hline(x0, x1, fy, 2)
        if frame == "fall":
            p.hline(x0, x1, fy - 1, 2)
    if frame == "fall":
        p.ellipse(9.5, 1.3, 2.2, 1.2, 3)
        p.vline(8, 2, 3, 3)
    elif frame == "jump":
        p.ellipse(4.5, 2.5, 2.4, 1.2, 3)
        p.put(6, 3, 3)
    else:
        p.ellipse(10, 1.3 + bob, 2.4, 1.2, 3)
        p.put(8, 2 + bob, 3)
    p.outline(1)
    ey = int(cy) - 2
    if frame == "hurt":
        for d in (-1, 0, 1):
            p.put(10 + d, ey + 1 + d, 1)
            p.put(10 + d, ey + 1 - d, 1)
    else:
        p.vline(10, ey, ey + 1, 1)
        p.put(11, ey + 3, 1)
    return p


def draw_beetle(step):
    p = pic()
    p.ellipse(8, 10, 6, 4.5, 2)            # shell
    p.rect(1, 11, 14, 13, 2)
    p.hline(3, 6, 7, 3)                    # shine
    p.put(2, 8, 3)
    p.vline(8, 7, 13, 1)                   # wing seam
    p.rect(13, 9, 15, 12, 1)               # head (faces right)
    p.put(15, 9, 0)
    p.outline(1)
    for i, x in enumerate((3, 7, 11)):     # legs alternate
        dx = (1 if (i + step) % 2 else -1)
        p.put(x, 14, 1)
        p.put(x + dx, 15, 1)
    p.put(14, 10, 3)                       # eye glint
    return p


def draw_spark(big):
    p = pic(8, 8)
    if big:
        p.vline(3, 0, 6, 2)
        p.hline(0, 6, 3, 2)
        p.put(3, 3, 3)
        p.put(2, 3, 3)
        p.put(4, 3, 3)
        p.put(3, 2, 3)
        p.put(3, 4, 3)
    else:
        p.vline(3, 2, 4, 2)
        p.hline(2, 4, 3, 2)
        p.put(3, 3, 3)
    return p


# ---------------------------------------------------------------- font and logo
def glyph_tile(ch):
    p = pic(8, 8)
    rows = FONT.get(ch)
    if rows:
        for y, row in enumerate(rows):
            for x, c in enumerate(row):
                if c == "#":
                    p.put(x + 2, y + 1, 1)     # shadow, overdrawn by the ink below
        for y, row in enumerate(rows):
            for x, c in enumerate(row):
                if c == "#":
                    p.put(x + 1, y, 3)
    return p


def logo_letter(ch):
    p = pic()
    for y, row in enumerate(FONT[ch]):
        for x, c in enumerate(row):
            if c == "#":
                p.rect(3 + 2 * x, 1 + 2 * y, 4 + 2 * x, 2 + 2 * y, 2)
    p.outline(1)
    for y in range(16):                        # light the top edge of every stroke
        for x in range(16):
            if p.get(x, y) == 2 and (y == 0 or p.get(x, y - 1) != 2):
                p.put(x, y, 3)
    return p


# ---------------------------------------------------------------- sheets
def tiles_of(p):
    """8x8 tiles of a picture in row-major order (16x16 -> TL, TR, BL, BR)."""
    out = []
    for ty in range(p.h // 8):
        for tx in range(p.w // 8):
            t = pic(8, 8)
            for y in range(8):
                for x in range(8):
                    t.put(x, y, p.get(tx * 8 + x, ty * 8 + y))
            out.append(t)
    return out


class Sheet:
    def __init__(self):
        self.tiles = [None] * 256
        self.meta = {}

    def put(self, idx, tile, name, pal):
        assert self.tiles[idx] is None, f"tile {idx:#04x} used twice ({name})"
        self.tiles[idx] = tile
        self.meta[idx] = {"name": name, "pal": pal}

    def image(self):
        p = pic(128, 128)
        for i, t in enumerate(self.tiles):
            if t is not None:
                p.paste(t, (i % 16) * 8, (i // 16) * 8, transparent=False)
        return p


def c_array(ctype, name, data, per_line=16):
    lines = [f"const {ctype} {name}[{len(data)}] = {{"]
    for i in range(0, len(data), per_line):
        lines.append("    " + ", ".join(f"0x{v:02X}" for v in data[i:i + per_line]) + ",")
    lines.append("};")
    return "\n".join(lines)


def preview(img_tiles, nam, attr_pal, bg_pal):
    """Render a 32x30 nametable with per-16px-area palettes to RGB (no sprites)."""
    from PIL import Image
    im = Image.new("RGB", (256, 240))
    px = im.load()
    for ty in range(30):
        for tx in range(32):
            t = img_tiles[nam[ty * 32 + tx]]
            pal = bg_pal[attr_pal[ty // 2][tx // 2]]
            for y in range(8):
                for x in range(8):
                    c = t.get(x, y) if t is not None else 0
                    rgb = NES_RGB[pal[c]]
                    px[tx * 8 + x, ty * 8 + y] = (rgb >> 16, (rgb >> 8) & 255, rgb & 255)
    return im


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "build/gen")
    out.mkdir(parents=True, exist_ok=True)
    bg, spr = Sheet(), Sheet()
    bg.put(0, pic(8, 8), "blank", None)

    # font at ASCII codes (palette-agnostic: ink is colour 3 in every palette)
    for ch in FONT:
        bg.put(ord(ch), glyph_tile(ch), f"font {ch}", None)

    # metatiles: (id name, drawing, palette, flags)
    mdefs = [("SKY", draw_sky(), 0, 0), ("STAR", draw_star(), 3, 0), ("GRASS", draw_grass(), 0, F_SOLID),
             ("DIRT", draw_dirt(), 0, F_SOLID), ("STONE", draw_stone(), 1, F_SOLID),
             ("THORNS", draw_thorns(), 2, F_HAZARD), ("GOAL", draw_goal(False), 3, F_GOAL),
             ("BLOOM", draw_goal(True), 3, F_GOAL), ("TUFT", draw_tuft(), 0, 0)]
    nxt = 0x60
    metatiles, uniq = [], {}
    for name, p, pal, flags in mdefs:
        ids = []
        for t in tiles_of(p):
            key = bytes(t.get(x, y) for y in range(8) for x in range(8))
            if not any(key):
                ids.append(0)                       # empty tiles share tile 0
                continue
            if (key, pal) not in uniq:              # deduplicate identical tiles
                bg.put(nxt, t, f"{name.lower()} part", pal)
                uniq[(key, pal)] = nxt
                nxt += 1
            ids.append(uniq[(key, pal)])
        metatiles.append({"name": name, "tiles": ids, "pal": pal, "flags": flags})
    logo = {}
    for ch in dict.fromkeys(LOGO_TEXT):
        ids = []
        for t in tiles_of(logo_letter(ch)):
            bg.put(nxt, t, f"logo {ch}", 3)
            ids.append(nxt)
            nxt += 1
        logo[ch] = ids

    sprite_defs = {}
    s = 0
    for frame in ("idle", "run1", "run2", "jump", "fall", "hurt"):
        for t in tiles_of(draw_hero(frame)):
            spr.put(s, t, f"hero {frame}", 0)
            s += 1
        sprite_defs[f"HERO_{frame.upper()}"] = s - 4
    for step in (0, 1):
        for t in tiles_of(draw_beetle(step)):
            spr.put(s, t, f"beetle {step}", 1)
            s += 1
        sprite_defs[f"BEETLE_{step}"] = s - 4
    for big in (True, False):
        spr.put(s, draw_spark(big), "spark", 2)
        sprite_defs["SPARK_BIG" if big else "SPARK_SMALL"] = s
        s += 1

    # ---- title screen: 32x30 nametable + palette per 16x16 area
    nam = [0] * 960
    area = [[0] * 16 for _ in range(15)]
    mt = {m["name"]: m for m in metatiles}

    def put_mt(mx, my, name):
        m = mt[name]
        for i, t in enumerate(m["tiles"]):
            nam[(my * 2 + i // 2) * 32 + mx * 2 + i % 2] = t
        area[my][mx] = m["pal"]

    def text(tx, ty, s):
        for i, ch in enumerate(s):
            nam[ty * 32 + tx + i] = ord(ch) if ch in FONT else 0

    for mx, my in ((1, 1), (6, 2), (12, 1), (14, 4), (2, 5), (13, 8), (1, 8), (9, 4), (15, 11)):
        put_mt(mx, my, "STAR")
    lx = (16 - len(LOGO_TEXT)) & ~1          # logo letters are 2x2 tiles: start on an even column
    for i, ch in enumerate(LOGO_TEXT):
        for j, t in enumerate(logo[ch]):
            nam[(6 + j // 2) * 32 + lx + 2 * i + j % 2] = t
        area[3][lx // 2 + i] = 3
    sub = "A NIGHT GARDEN HOP"
    text(16 - len(sub) // 2, 11, sub)
    press = "PRESS START"
    press_x, press_y = 16 - len(press) // 2, 17
    text(press_x, press_y, press)
    help_ = "D-PAD RUN    A JUMP"
    text(16 - len(help_) // 2, 20, help_)
    for mx in range(16):
        put_mt(mx, 13, "GRASS")
        put_mt(mx, 14, "DIRT")
    put_mt(12, 12, "GOAL")
    put_mt(5, 12, "TUFT")
    put_mt(9, 12, "TUFT")
    attr = []
    for ay in range(8):
        for ax in range(8):
            b = 0
            for q, (dx, dy) in enumerate(((0, 0), (1, 0), (0, 1), (1, 1))):
                my, mx = ay * 2 + dy, ax * 2 + dx
                b |= (area[my][mx] if my < 15 else 0) << (q * 2)
            attr.append(b)

    pal32 = [c for p in PALETTES["bg"] for c in p] + [c for p in PALETTES["spr"] for c in p]
    for i in range(4, 32, 4):
        pal32[i] = BACKDROP                   # mirrors of the backdrop

    # ---- write sheets, json, C
    bg_img, spr_img = bg.image(), spr.image()
    bg_img.save(out / "bg.png")
    spr_img.save(out / "spr.png")
    art = {
        "palettes": PALETTES, "backdrop": BACKDROP, "palette32": pal32,
        "bg_tiles": {str(k): v for k, v in sorted(bg.meta.items())},
        "spr_tiles": {str(k): v for k, v in sorted(spr.meta.items())},
        "metatiles": metatiles, "sprites": sprite_defs,
        "screens": {"title": {"nam": nam, "area_pal": area, "attr": attr}},
        "title_press": [press_x, press_y, press],
    }
    (out / "art.json").write_text(json.dumps(art, indent=1) + "\n")
    h = ["/* Generated by art/gen_art.py. Do not edit. */", "#ifndef ART_H", "#define ART_H", ""]
    for i, m in enumerate(metatiles):
        h.append(f"#define MT_{m['name']} {i}")
    h += [f"#define MT_COUNT {len(metatiles)}", f"#define F_SOLID {F_SOLID}", f"#define F_HAZARD {F_HAZARD}",
          f"#define F_GOAL {F_GOAL}", ""]
    for k, v in sprite_defs.items():
        h.append(f"#define SPR_{k} 0x{v:02X}")
    h += [f"#define TITLE_PRESS_X {press_x}", f"#define TITLE_PRESS_Y {press_y}",
          f"#define TITLE_PRESS_LEN {len(press)}", "",
          "extern const unsigned char mt_tiles[MT_COUNT * 4];", "extern const unsigned char mt_flags[MT_COUNT];",
          "extern const unsigned char palettes[32];", "extern const unsigned char title_nam[1024];", "", "#endif", ""]
    (out / "art.h").write_text("\n".join(h))
    c = ["/* Generated by art/gen_art.py. Do not edit. */", '#include "art.h"', "",
         c_array("unsigned char", "mt_tiles", [t for m in metatiles for t in m["tiles"]]),
         c_array("unsigned char", "mt_flags", [m["flags"] for m in metatiles]),
         c_array("unsigned char", "palettes", pal32),
         c_array("unsigned char", "title_nam", nam + attr, 32), ""]
    (out / "art.c").write_text("\n".join(c))

    # ---- review images (real NES colours, 3x)
    from PIL import Image
    tiles_by_id = bg.tiles
    preview(tiles_by_id, nam, area, PALETTES["bg"]).save(out / "title_preview.png")
    sheet = Image.new("RGB", (16 * 20 + 4, 80), tuple((NES_RGB[BACKDROP] >> s) & 255 for s in (16, 8, 0)))

    def blit(p, pal, x0, y0):
        for y in range(p.h):
            for x in range(p.w):
                c = p.get(x, y)
                if c:
                    rgb = NES_RGB[pal[c]]
                    sheet.putpixel((x0 + x, y0 + y), (rgb >> 16, (rgb >> 8) & 255, rgb & 255))

    for i, (name, p, pal, _) in enumerate(mdefs):
        blit(p, PALETTES["bg"][pal], 4 + i * 20, 4)
    for i, frame in enumerate(("idle", "run1", "run2", "jump", "fall", "hurt")):
        blit(draw_hero(frame), PALETTES["spr"][0], 4 + i * 20, 24)
    blit(draw_hero("hurt"), PALETTES["spr"][3], 4 + 6 * 20, 24)
    for i in (0, 1):
        blit(draw_beetle(i), PALETTES["spr"][1], 4 + (8 + i) * 20, 24)
    blit(draw_spark(True), PALETTES["spr"][2], 4 + 10 * 20, 24)
    blit(draw_spark(False), PALETTES["spr"][2], 4 + 10 * 20 + 10, 24)
    for i, ch in enumerate(LOGO_TEXT):
        blit(logo_letter(ch), PALETTES["bg"][3], 4 + i * 20, 44)
    for i, ch in enumerate("0123456789ABCDEFGHIJ"):
        blit(glyph_tile(ch), PALETTES["bg"][0], 4 + i * 10, 66)
    sheet.resize((sheet.width * 3, sheet.height * 3), Image.NEAREST).save(out / "contact.png")
    print(f"gen_art: {sum(t is not None for t in bg.tiles)} BG tiles, {s} sprite tiles, "
          f"{len(metatiles)} metatiles -> {out}")


if __name__ == "__main__":
    main()
