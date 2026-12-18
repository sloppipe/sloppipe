"""Lantern Lot art generator. The editable source of every tile in the game.

    python art/gen_art.py OUTDIR

Draws background tiles and sprites from code and hand-drawn pixel maps (below) using the colour
names in art/palette.txt, and writes:
  OUTDIR/bg.png   background tiles, 8x8 each, 16 per row, palette-0 indices (indexed PNG)
  OUTDIR/spr.png  sprite tiles, 8x8 each, 16 per row, palette-1 indices (0 = transparent), in
                  VDP 8x16 order: a 16x16 sprite is 4 tiles TL, BL, TR, BR (two 8x16 sprites)
  OUTDIR/art.json tile names in sheet order (tools/tiles.py turns them into tile ids)
The PNGs carry the 24-bit preview colours from palette.txt; tools/tiles.py does the per-target
colour conversion. Edit a pixel map or a drawing function, rebuild, and the game picks it up.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pix import Pic  # noqa: E402

HERE = Path(__file__).resolve().parent


def load_palette():
    pal = {"bg": {}, "spr": {}}
    rgb = {"bg": [(0, 0, 0)] * 16, "spr": [(0, 0, 0)] * 16}
    for line in (HERE / "palette.txt").read_text().splitlines():
        p = line.split("#", 1)[0].split()
        if len(p) >= 6 and p[0] in pal:
            i = int(p[1])
            pal[p[0]][p[2]] = i
            rgb[p[0]][i] = tuple(int(v) for v in p[3:6])
    return pal, rgb


PAL, RGB = load_palette()
B = PAL["bg"]       # background colour indices by name
S = PAL["spr"]      # sprite colour indices by name


# ---- 5x7 font (also scaled up for the title) -----------------------------------------------
FONT = {
    "A": ".###.#...##...#######...##...##...#", "B": "####.#...#####.#...##...##...#####.",
    "C": ".####.....#....#....#....#.....####", "D": "####.#...##...##...##...##...#####.",
    "E": "######....####.#....#....#....#####", "F": "######....####.#....#....#....#....",
    "G": ".####.....#....#..###...##...#.####", "H": "#...##...#######...##...##...##...#",
    "I": "#####..#....#....#....#....#..#####", "J": "....#....#....#....##...##...#.###.",
    "K": "#...##..#.###..#..#.#...##...##...#", "L": "#....#....#....#....#....#....#####",
    "M": "#...###.###.#.##...##...##...##...#", "N": "#...###..##.#.##..###...##...##...#",
    "O": ".###.#...##...##...##...##...#.###.", "P": "####.#...##...#####.#....#....#....",
    "Q": ".###.#...##...##...##.#.##..#..##.#", "R": "####.#...##...#####.#..#.#...##...#",
    "S": ".#####....#.....###.....#....#####.", "T": "#####..#....#....#....#....#....#..",
    "U": "#...##...##...##...##...##...#.###.", "V": "#...##...##...##...#.#.#..#.#...#..",
    "W": "#...##...##...##.#.##.#.###.###...#", "X": "#...#.#.#...#...#.#.#...##...##...#",
    "Y": "#...#.#.#...#....#....#....#....#..", "Z": "#####....#...#...#...#...#....#####",
    "0": ".###.#..###.#.###..##...##...#.###.", "1": "..#...##....#....#....#....#...###.",
    "2": ".###.#...#....#...#...#...#...#####", "3": "####.....#....#.###.....#....#####.",
    "4": "...#...##..#.#.#..#.#####...#....#.", "5": "######....####.....#....#....#####.",
    "6": ".###.#....#....####.#...##...#.###.", "7": "#####....#...#...#...#....#....#...",
    "8": ".###.#...##...#.###.#...##...#.###.", "9": ".###.#...##...#.####....#....#.###.",
    ":": "......##...##........##...##.......", "!": "..#....#....#....#....#.........#..",
    "-": "................###................", ".": "..............................##...",
    "/": "....#...#....#...#....#...#....#...", "*": ".....#.#.#.###.#####.###.#.#.#.....",
    "x": "......#...#.#.#...#...#.#.#...#....", "'": "..#....#...#.......................",
}


def glyph_rows(ch):
    s = FONT[ch]
    return [s[i * 5:(i + 1) * 5] for i in range(7)]


# ---- helpers --------------------------------------------------------------------------------
def tiles_of(pic, name, w_tiles, h_tiles, order="rows"):
    """Split a Pic into 8x8 tiles. rows: TL, TR, ... ; sprite: column pairs TL, BL, TR, BR, ..."""
    out = []
    coords = [(tx, ty) for ty in range(h_tiles) for tx in range(w_tiles)] if order == "rows" else \
        [(tx, ty) for tx in range(w_tiles) for ty in range(h_tiles)]
    for tx, ty in coords:
        t = Pic(8, 8, [RGB["bg"][0]] * 16)
        for y in range(8):
            for x in range(8):
                t.put(x, y, pic.get(tx * 8 + x, ty * 8 + y))
        out.append((f"{name}_{tx}_{ty}" if (w_tiles, h_tiles) != (1, 1) else name, t))
    return out


def stamp(pic, x, y, rows, key):
    pic.sprite(x, y, rows, key)


# ---- background tiles -------------------------------------------------------------------------
def floor16():
    p = Pic(16, 16, RGB["bg"], B["floor_dk"])
    for (x0, y0, x1, y1) in ((1, 1, 7, 6), (9, 0, 14, 5), (0, 8, 5, 14), (7, 8, 14, 14)):
        p.rect(x0, y0, x1, y1, B["floor_lt"])
        p.put(x0, y0, B["floor_dk"])
        p.put(x1, y1, B["floor_dk"])
        p.hline(x0 + 1, x1, y1, B["floor_dk"]) if y1 - y0 > 4 else None
    for (x, y) in ((3, 3), (11, 2), (2, 11), (12, 11), (8, 7)):
        p.put(x, y, B["night"])
    return p


def wall16():
    p = Pic(16, 16, RGB["bg"], B["wall_dk"])
    for row in range(4):
        y0 = row * 4
        off = 0 if row % 2 == 0 else 4
        for bx in range(-1, 3):
            x0 = bx * 8 + off
            p.rect(x0 + 1, y0 + 1, x0 + 7, y0 + 3, B["wall_md"])
            p.hline(x0 + 1, x0 + 6, y0 + 1, B["wall_lt"])
    return p


def orb_on(p, cx, cy, ink, dk, md, lt):
    p.disc(cx, cy, 6.2, ink)
    p.disc(cx, cy, 5.2, dk)
    p.disc(cx - 0.6, cy - 0.6, 3.9, md)
    p.disc(cx - 2, cy - 2, 1.6, lt)
    p.put(int(cx) + 2, int(cy) + 3, md)


def orb16():
    p = floor16()
    orb_on(p, 7.5, 7.5, B["ink"], B["orb_dk"], B["orb_md"], B["orb_lt"])
    return p


LANTERN16 = [
    "......kkkk......",
    ".....kmMMmk.....",
    "....kmmmmmmk....",
    "...kkkkkkkkkk...",
    "...kmGGGGGGmk...",
    "...kmGGFFGGmk...",
    "...kmGFFFFGmk...",
    "...kmGFFFFGmk...",
    "...kmGGFFGGmk...",
    "...kmGGGGGGmk...",
    "...kkkkkkkkkk...",
    "....kmMMMMmk....",
    ".....kmmmmk.....",
    "....kkkkkkkk....",
    "...kmmmmmmmmk...",
    "....kkkkkkkk....",
]


def lantern16(lit):
    p = floor16()
    key = {"k": B["ink"], "m": B["metal_dk"], "M": B["metal_lt"],
           "G": B["glass"] if lit else B["floor_dk"], "F": B["flame"] if lit else B["ink"]}
    stamp(p, 0, 0, LANTERN16, key)
    if lit:
        for (x, y) in ((1, 5), (14, 5), (2, 9), (13, 9), (1, 1), (14, 1)):
            p.put(x, y, B["flame"])
    else:
        p.put(7, 6, B["orb_dk"])
        p.put(8, 7, B["orb_dk"])
    return p


def big_lantern(lit):
    """32x32 lantern for the SMS side panel and the title (4x4 tiles)."""
    p = Pic(32, 32, RGB["bg"], B["night"])
    ink, md, ml = B["ink"], B["metal_dk"], B["metal_lt"]
    g = B["glass"] if lit else B["floor_dk"]
    f = B["flame"] if lit else B["ink"]
    p.rect(14, 0, 17, 2, md)
    p.ring(15.5, 2.5, 2.2, ml)
    p.poly([(8, 8), (23, 8), (19, 3), (12, 3)], md)
    p.hline(12, 19, 3, ml)
    p.rect(7, 8, 24, 9, ink)
    p.rect(8, 10, 23, 23, g)
    p.vline(7, 10, 23, ink)
    p.vline(24, 10, 23, ink)
    for x in (9, 15, 16, 22):
        p.vline(x, 10, 23, md)
    p.vline(15, 10, 23, ml)
    p.ellipse(15.5, 17, 3.2, 4.6, f)
    if lit:
        p.ellipse(15.5, 18, 1.6, 2.6, B["glass"])
        for (x, y) in ((4, 12), (27, 12), (3, 18), (28, 18), (5, 24), (26, 24)):
            p.put(x, y, B["flame"])
    p.rect(7, 24, 24, 25, ink)
    p.poly([(8, 26), (23, 26), (20, 30), (11, 30)], md)
    p.hline(11, 20, 26, ml)
    p.rect(10, 30, 21, 31, ink)
    return p


def glyph_tile(ch, fg, shadow, bg):
    p = Pic(8, 8, RGB["bg"], bg)
    if ch == " ":
        return p
    rows = glyph_rows(ch)
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            if c == "#":
                p.put(x + 2, y + 1, shadow)
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            if c == "#":
                p.put(x + 1, y, fg)
    return p


def big_glyph(ch):
    """16x16 title letter: the 5x7 glyph at 2x, flame-lit top, outlined."""
    p = Pic(16, 16, RGB["bg"], B["night"])
    rows = glyph_rows(ch)
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            if c == "#":
                col = B["glass"] if y < 2 else (B["flame"] if y < 5 else B["accent"])
                p.rect(x * 2 + 3, y * 2 + 1, x * 2 + 4, y * 2 + 2, col)
    p.outline(B["ink"])
    return p


def frame_tiles():
    """Metal frame around the SMS playfield (corners, edges)."""
    out = []
    md, ml, ink = B["metal_dk"], B["metal_lt"], B["ink"]
    h = Pic(8, 8, RGB["bg"], B["night"])
    h.rect(0, 2, 7, 5, md)
    h.hline(0, 7, 3, ml)
    h.hline(0, 7, 6, ink)
    v = Pic(8, 8, RGB["bg"], B["night"])
    v.rect(2, 0, 5, 7, md)
    v.vline(3, 0, 7, ml)
    v.vline(6, 0, 7, ink)
    c = Pic(8, 8, RGB["bg"], B["night"])
    c.disc(3.5, 3.5, 3.2, md)
    c.disc(3, 3, 1.4, ml)
    c.put(6, 6, ink)
    out += [("frame_h", h), ("frame_v", v), ("frame_c", c)]
    return out


def timebar_tiles():
    out = []
    for n in range(9):
        p = Pic(8, 8, RGB["bg"], B["night"])
        p.hline(0, 7, 1, B["ink"])
        p.hline(0, 7, 6, B["ink"])
        p.rect(0, 2, 7, 5, B["floor_dk"])
        if n:
            p.rect(0, 2, n - 1, 5, B["flame"])
            p.hline(0, n - 1, 2, B["glass"])
        out.append((f"bar{n}", p))
    return out


def icon_tiles():
    out = []
    clock = Pic(8, 8, RGB["bg"], B["night"])
    clock.disc(3.5, 3.5, 3.4, B["text"])
    clock.disc(3.5, 3.5, 2.4, B["floor_dk"])
    clock.vline(3, 1, 3, B["text"])
    clock.hline(3, 5, 4, B["text"])
    orb = Pic(8, 8, RGB["bg"], B["night"])
    orb.disc(3.5, 3.5, 3.4, B["ink"])
    orb.disc(3.5, 3.5, 2.6, B["orb_md"])
    orb.put(2, 2, B["orb_lt"])
    orb.put(5, 5, B["orb_dk"])
    lit = Pic(8, 8, RGB["bg"], B["night"])
    lit.rect(2, 1, 5, 6, B["ink"])
    lit.rect(3, 2, 4, 5, B["glass"])
    lit.put(3, 4, B["flame"])
    lit.hline(1, 6, 0, B["metal_lt"])
    lit.hline(1, 6, 7, B["metal_dk"])
    star = Pic(8, 8, RGB["bg"], B["night"])
    stamp(star, 0, 0, ["...g....", "...g....", ".ggGgg..", "..gGg...", ".g...g..", "........", "........",
                       "........"], {"g": B["glass"], "G": B["text"]})
    sky = Pic(8, 8, RGB["bg"], B["night"])
    sky.put(2, 5, B["floor_lt"])
    sky2 = Pic(8, 8, RGB["bg"], B["night"])
    sky2.put(6, 1, B["text"])
    sky2.put(1, 6, B["floor_dk"])
    out += [("icon_clock", clock), ("icon_orb", orb), ("icon_lit", lit), ("icon_star", star),
            ("sky1", sky), ("sky2", sky2)]
    return out


def build_bg():
    tiles = [("blank", Pic(8, 8, RGB["bg"], B["night"]))]       # tile 0: the cleared screen
    for name, pic in (("floor", floor16()), ("wall", wall16()), ("orb", orb16()),
                      ("socket", lantern16(False)), ("lit", lantern16(True))):
        tiles += tiles_of(pic, name, 2, 2)
    tiles += frame_tiles() + timebar_tiles() + icon_tiles()
    tiles += tiles_of(big_lantern(False), "biglamp", 4, 4)
    tiles += tiles_of(big_lantern(True), "biglit", 4, 4)
    chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:!-./*x'"
    for ch in chars:
        tiles.append((f"font_{ord(ch):02X}", glyph_tile(ch, B["text"], B["ink"], B["night"])))
    for ch in "0123456789":                                         # accent digits (score pops)
        tiles.append((f"fonta_{ord(ch):02X}", glyph_tile(ch, B["glass"], B["ink"], B["night"])))
    for ch in "LANTERO":
        tiles += tiles_of(big_glyph(ch), f"big_{ch}", 2, 2)
    return tiles


# ---- sprites ----------------------------------------------------------------------------------
# Lamplighter. k ink, h hat, s skin, c coat, d coat shade, g coat highlight, l lamp, e eyes.
HERO_DOWN = [
    "......kkkk......",
    ".....khhhhk.....",
    "....khhhhhhk....",
    "...kkkkkkkkkk...",
    "....kssssssk....",
    "....ksekkesk....",
    "....kssssssk....",
    ".....kssssk.....",
    "....kgccccgk..k.",
    "...kccccccccklk.",
    "...kcdccccdckllk",
    "...kskccccksklk.",
    "....kccddcck.k..",
    "....kddkkddk....",
    "....kkk..kkk....",
    "................",
]
HERO_UP = [
    "......kkkk......",
    ".....khhhhk.....",
    "....khhhhhhk....",
    "...kkkkkkkkkk...",
    "....kssssssk....",
    "....kssssssk....",
    "....kkssssk.....",
    ".....kkkkkk.....",
    "....kgccccgk....",
    "...kccccccccklk.",
    "...kccddddcckllk",
    "...kscddddcsklk.",
    "....kccddcck.k..",
    "....kddkkddk....",
    "....kkk..kkk....",
    "................",
]
HERO_SIDE = [                     # facing right; left is the mirror
    "......kkkk......",
    ".....khhhhk.....",
    "....khhhhhhkk...",
    "....kkkkkkkk....",
    ".....ksssssk....",
    ".....ksssesk....",
    ".....kssssssk...",
    "......kssssk....",
    ".....kgcccck..k.",
    "....kccccccckklk",
    "....kcdcccckkllk",
    "....kcdccsskklk.",
    ".....kcccck..k..",
    ".....kddddk.....",
    ".....kkkkkk.....",
    "................",
]
HERO_KEY = {"k": "ink", "h": "hat", "s": "skin", "c": "coat_md", "d": "coat_dk", "g": "coat_lt", "l": "lamp",
            "e": "ink"}

MOTH_UP = [
    "................",
    ".kk..........kk.",
    "kmMk...kk...kMmk",
    "kmMMk.kddk.kMMmk",
    "kmdMMkdeedkMMdmk",
    "kmddMMkddkMMddmk",
    ".kmMMMkddkMMMmk.",
    "..kmMMkddkMMmk..",
    "...kkkkddkkkk...",
    "..kMMMkddkMMMk..",
    ".kmMMk.kk.kMMmk.",
    ".kmmk......kmmk.",
    "..kk........kk..",
    "................",
    "................",
    "................",
]
MOTH_DOWN = [
    "................",
    "................",
    "................",
    ".......kk.......",
    "......kddk......",
    "....kkdeedkk....",
    "..kkMMkddkMMkk..",
    ".kmMMMkddkMMMmk.",
    "kmMdMMkddkMMdMmk",
    "kmddMkkddkkMddmk",
    "kmmdk.kddk.kdmmk",
    ".kmk...kk...kmk.",
    "..k..........k..",
    "................",
    "................",
    "................",
]
MOTH_KEY = {"k": "ink", "m": "moth_dk", "M": "moth_md", "d": "moth_dk", "e": "moth_eye", "L": "moth_lt"}


def hero_frame(rows, step):
    """Walking frame: step 1 shifts the feet."""
    rows = list(rows)
    if step:
        rows[13] = rows[13].replace("kddkkddk", "kddk.kddk"[:8]) if "kddkkddk" in rows[13] else rows[13]
        rows[14] = rows[14].replace("kkk..kkk", ".kk..kk.") if "kkk..kkk" in rows[14] else \
            rows[14].replace("kkkkkk", ".kkkk.")
        rows[12] = rows[12][1:] + "." if step == 1 else rows[12]
    return rows


def sprite16(rows, key, flip=False):
    p = Pic(16, 16, RGB["spr"], 0)
    p.sprite(0, 0, rows, {ch: S[name] for ch, name in key.items()}, flipx=flip)
    return p


def moth16(rows):
    p = sprite16(rows, MOTH_KEY)
    # pale wing edges: lighten wing pixels that touch transparency on the top side
    for y in range(16):
        for x in range(16):
            if p.get(x, y) == S["moth_md"] and p.get(x, y - 1) == S["ink"]:
                p.put(x, y, S["moth_lt"])
    return p


def orb_sprite():
    p = Pic(16, 16, RGB["spr"], 0)
    orb_on(p, 7.5, 7.5, S["ink"], S["orb_dk"], S["orb_md"], S["orb_lt"])
    return p


def sparkle(big):
    p = Pic(8, 16, RGB["spr"], 0)
    if big:
        stamp(p, 0, 0, ["...s....", "...s....", "..sws...", "sswwwss.", "..sws...", "...s....", "...s....",
                        "........", "........", "......s.", ".....sws", "......s."], {"s": S["spark"], "w": S["orb_lt"]})
    else:
        stamp(p, 0, 0, ["........", "...s....", "..sws...", "...s....", "........", "........", "........",
                        "........", "........", "........", "......s.", "........"], {"s": S["spark"], "w": S["orb_lt"]})
    return p


def build_spr():
    tiles = []
    frames = [("hero_down0", sprite16(HERO_DOWN, HERO_KEY)), ("hero_down1", sprite16(hero_frame(HERO_DOWN, 1), HERO_KEY)),
              ("hero_up0", sprite16(HERO_UP, HERO_KEY)), ("hero_up1", sprite16(hero_frame(HERO_UP, 1), HERO_KEY)),
              ("hero_left0", sprite16(HERO_SIDE, HERO_KEY, flip=True)),
              ("hero_left1", sprite16(hero_frame(HERO_SIDE, 2), HERO_KEY, flip=True)),
              ("hero_right0", sprite16(HERO_SIDE, HERO_KEY)),
              ("hero_right1", sprite16(hero_frame(HERO_SIDE, 2), HERO_KEY)),
              ("moth0", moth16(MOTH_UP)), ("moth1", moth16(MOTH_DOWN)), ("orb", orb_sprite())]
    for name, pic in frames:
        tiles += [(f"{name}_{i}", t) for i, (_, t) in enumerate(tiles_of(pic, name, 2, 2, order="sprite"))]
    for name, big in (("spark0", True), ("spark1", False)):
        tiles += [(f"{name}_{i}", t) for i, (_, t) in enumerate(tiles_of(sparkle(big), name, 1, 2, order="sprite"))]
    return tiles


def sheet(tiles, rgb, path):
    n = len(tiles)
    rows = (n + 15) // 16
    p = Pic(128, rows * 8, rgb, 0)
    for i, (_, t) in enumerate(tiles):
        x0, y0 = (i % 16) * 8, (i // 16) * 8
        for y in range(8):
            for x in range(8):
                p.put(x0 + x, y0 + y, t.get(x, y))
    p.save(path)


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    bg, spr = build_bg(), build_spr()
    names = [n for n, _ in bg]
    if len(set(names)) != len(names):
        raise SystemExit("gen_art: duplicate background tile names")
    sheet(bg, RGB["bg"], out / "bg.png")
    sheet(spr, RGB["spr"], out / "spr.png")
    (out / "art.json").write_text(json.dumps({"bg": names, "spr": [n for n, _ in spr]}, indent=0) + "\n")
    print(f"gen_art: {len(bg)} background tiles, {len(spr)} sprite tiles -> {out}")


if __name__ == "__main__":
    main()
