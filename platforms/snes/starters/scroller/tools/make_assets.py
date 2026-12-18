#!/usr/bin/env python3
"""Regenerate res/ from the editable sources in assets/ (Pillow + PVSnesLib's gfx4snes and snesbrr).

Run by the game's Makefile on every build (through the kit: `./gametime build <game>`). Output is
deterministic and a file is only rewritten when its bytes change, so unchanged assets do not
trigger relinks. res/ is generated: never edit it by hand.

  assets/sprites.txt   -> res/sprites.png (indexed) -> gfx4snes -> res/sprites.pic + .pal   (OBJ, 4bpp)
  assets/tiles.txt     -> res/tiles.png             -> gfx4snes -> res/tiles.pic + .pal     (BG1 16x16 metatiles)
  assets/backdrop.json -> res/backdrop.png (procedural) -> gfx4snes -m -> .pic .pal .map  (BG2 parallax)
  assets/font.txt      -> res/font.png (2bpp)      -> gfx4snes -> res/font.pic + .pal      (BG3 HUD text)
  assets/level.txt     -> res/level_map.bin (BG1 tilemap), res/level_col.bin (collision),
                          res/seeds.bin, res/beetles.bin (object lists)
  assets/sfx.json      -> res/sfx_<name>.wav (16-bit mono, synthesised) -> snesbrr -> res/sfx_<name>.brr
  assets/layout.json   -> res/layout.h (VRAM/CGRAM addresses, frame and sound ids, level facts for C)
Then tools/budget.py checks VRAM, CGRAM, OAM and sound-RAM budgets (the Makefile runs it).

Converters come from PVSnesLib through the environment the Makefile exports (GFXCONV, BRCONV).
"""
import json
import math
import os
import random
import struct
import subprocess
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.dirname(HERE)
A = os.path.join(GAME, "assets")
RES = os.path.join(GAME, "res")
written = []

LEVEL_W, LEVEL_H = 64, 14          # cells of 16x16 px; must match assets/level.txt
SFX_RATE = 12000                   # Hz; PVSnesLib plays BRR at pitch*2000 Hz, so pitch 6 = 12 kHz
SFX_PITCH = 6


def fail(msg):
    print("make_assets: " + msg, file=sys.stderr)
    sys.exit(1)


def put(path, data):
    """Write bytes only when they differ (keeps make's timestamps quiet)."""
    try:
        with open(path, "rb") as f:
            if f.read() == data:
                return False
    except OSError:
        pass
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)
    written.append(os.path.relpath(path, GAME))
    return True


def tool(var):
    exe = os.environ.get(var)
    if not exe:
        home = os.environ.get("PVSNESLIB_HOME")
        if not home:
            fail("%s / PVSNESLIB_HOME not set: build through the kit (./gametime build <game>)" % var)
        exe = os.path.join(home, "devkitsnes", "tools", {"GFXCONV": "gfx4snes", "BRCONV": "snesbrr"}[var])
    return exe


def converted(src_png, outputs, argv):
    """Run a converter when its PNG/WAV input changed or an output is missing. gfx4snes writes next
    to its input, so outputs are compared against a cached copy of the input bytes."""
    stamp = src_png + ".src"
    with open(src_png, "rb") as f:
        cur = f.read()
    prev = open(stamp, "rb").read() if os.path.isfile(stamp) else None
    if prev == cur and all(os.path.isfile(o) for o in outputs):
        return
    p = subprocess.run(argv, cwd=RES, capture_output=True, text=True)
    if p.returncode != 0 or not all(os.path.isfile(o) for o in outputs):
        fail("%s failed (rc %d): %s" % (os.path.basename(argv[0]), p.returncode, (p.stdout + p.stderr).strip()[-400:]))
    with open(stamp, "wb") as f:
        f.write(cur)
    written.extend(os.path.relpath(o, GAME) for o in outputs)


# ------------------------------------------------------------------ pixel-grid sources

def parse_grid(path, kind):
    """palette + `<kind> <name>` blocks of 16x16 frames. Returns (palette, [(name, [frames])])."""
    palette, chars, items, cur, mode = [], {}, [], None, None
    with open(path) as f:
        lines = [l.rstrip("\n") for l in f]
    for n, line in enumerate(lines, 1):
        s = line.strip()
        if s.startswith("#"):
            continue
        if s == "palette":
            mode = "pal"
            continue
        if s.startswith(kind + " "):
            cur = (s.split()[1], [[]])
            items.append(cur)
            mode = "grid"
            continue
        if mode == "pal":
            if not s:
                continue
            parts = s.split()
            if len(parts) != 4:
                fail("%s:%d: palette lines are <char> <r> <g> <b>" % (path, n))
            chars[parts[0]] = len(palette)
            palette.append(tuple(int(v) for v in parts[1:]))
            continue
        if mode == "grid":
            fr = cur[1]
            if not s:
                if fr[-1]:
                    fr.append([])
                continue
            if len(s) != 16:
                fail("%s:%d: row is %d wide, frames are 16x16" % (path, n, len(s)))
            try:
                fr[-1].append([chars[c] for c in s])
            except KeyError as e:
                fail("%s:%d: colour %s is not in the palette" % (path, n, e))
    out = []
    for name, frames in items:
        frames = [f for f in frames if f]
        for i, f in enumerate(frames):
            if len(f) != 16:
                fail("%s: %s frame %d has %d rows, want 16" % (path, name, i, len(f)))
        out.append((name, frames))
    if len(palette) != 16:
        fail("%s: palette must list 16 colours (has %d)" % (path, len(palette)))
    return palette, out


def indexed_png(pixels, w, h, palette):
    """8-bit indexed PNG (palette padded to 256 so gfx4snes always sees 8 bpp)."""
    im = Image.new("P", (w, h), 0)
    flat = []
    for r, g, b in palette:
        flat += [r, g, b]
    im.putpalette(flat + [0] * (768 - len(flat)))
    im.putdata([pixels[y][x] for y in range(h) for x in range(w)])
    from io import BytesIO
    buf = BytesIO()
    im.save(buf, format="PNG", optimize=False, compress_level=9)
    return buf.getvalue()


def sheet(frames, palette):
    """Frames laid out 8 per row in a 128-px-wide sheet: the SNES 16x16 layout (tile = 2*col + 32*row)."""
    rows = (len(frames) + 7) // 8
    w, h = 128, 16 * rows
    px = [[0] * w for _ in range(h)]
    for i, f in enumerate(frames):
        ox, oy = (i % 8) * 16, (i // 8) * 16
        for y in range(16):
            for x in range(16):
                px[oy + y][ox + x] = f[y][x]
    return indexed_png(px, w, h, palette), rows


def frame_tile(i):
    return (i % 8) * 2 + (i // 8) * 32


# ------------------------------------------------------------------ font (2bpp)

def parse_font(path):
    glyphs, cur = {}, None
    with open(path) as f:
        for n, line in enumerate(f, 1):
            s = line.rstrip("\n")
            if not s.strip() or s.startswith("# ") or s == "#":   # glyph rows never contain a space
                continue
            if s.startswith("glyph "):
                cur = s[6:7]
                glyphs[cur] = []
                continue
            if cur is None or len(s) != 5 or set(s) - {"#", "."}:
                fail("%s:%d: glyph rows are 5 chars of # and ." % (path, n))
            glyphs[cur].append(s)
    for c, rows in glyphs.items():
        if len(rows) != 7:
            fail("glyph %r has %d rows, want 7" % (c, len(rows)))
    return glyphs


def font_png(glyphs):
    """96 cells (ASCII 32..127) of 8x8, 16 per row (128x48). Index 1 = shadow, 2 = ink."""
    w, h = 128, 48
    px = [[0] * w for _ in range(h)]
    for code in range(32, 128):
        ch = chr(code)
        g = glyphs.get(ch) or glyphs.get(ch.upper())
        if not g:
            continue
        i = code - 32
        ox, oy = (i % 16) * 8, (i // 16) * 8
        for y, r in enumerate(g):
            for x, c in enumerate(r):
                if c == "#":
                    px[oy + y][ox + x + 1] = 2
        for y in range(7):
            for x in range(1, 6):
                if px[oy + y][ox + x] == 2 and px[oy + y + 1][ox + x + 1] == 0:
                    px[oy + y + 1][ox + x + 1] = 1
    # Colours here only seed res/font.pal; the game loads its own HUD palettes from layout.json.
    return indexed_png(px, w, h, [(0, 0, 0), (24, 16, 40), (248, 248, 240), (248, 216, 72)])


# ------------------------------------------------------------------ backdrop (procedural BG2)

BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]


def periodic(seed, x, waves):
    """Sum of sines whose periods divide 256, so the 256-px layer wraps seamlessly."""
    rnd = random.Random(seed)
    v = 0.0
    for per, amp in waves:
        ph = rnd.uniform(0, 2 * math.pi)
        v += amp * math.sin(2 * math.pi * x / per + ph)
    return v


def backdrop_png(cfg):
    w, h = 256, 224
    pal = [tuple(c) for c in cfg["palette"]]
    if len(pal) != 16:
        fail("backdrop.json palette must have 16 colours")
    sky = cfg["sky"]                      # palette indexes top -> bottom
    px = [[0] * w for _ in range(h)]
    hz = cfg["horizon"]
    for y in range(h):
        t = min(1.0, y / hz) * (len(sky) - 1)
        i0 = int(t)
        frac = t - i0
        for x in range(w):
            i1 = min(i0 + 1, len(sky) - 1)
            px[y][x] = sky[i1] if frac * 16 > BAYER[y % 4][x % 4] + 0.5 else sky[i0]
    rnd = random.Random(cfg["seed"])
    for cl in cfg["clouds"]:
        cx, cy, cw = cl
        for y in range(cy - 10, cy + 10):
            for x in range(cx - cw, cx + cw):
                dx = (x - cx) / cw
                bump = 6 * math.cos(dx * 3.1) + 3 * math.sin(dx * 9 + cx)
                top = cy - 2 - bump
                if top <= y <= cy + 4 and abs(dx) < 1:
                    px[y][x % w] = cfg["cloud_shade"] if y > cy + 1 else cfg["cloud"]
    m = cfg["mountains"]
    for x in range(w):
        top = int(m["base"] + periodic(cfg["seed"] + 1, x, [(256, m["amp"]), (128, m["amp"] / 2), (64, m["amp"] / 5),
                                                        (32, m["amp"] / 10)]))
        for y in range(max(0, top), h):
            c = m["color"]
            if y < top + 3 and top < m["snow_line"]:
                c = m["snow"]
            elif (x + y) % 7 == 0 and y > top + 6:
                c = m["shade"]
            px[y][x] = c
    hl = cfg["hills"]
    for x in range(w):
        top = int(hl["base"] + periodic(cfg["seed"] + 2, x, [(128, hl["amp"]), (64, hl["amp"] / 2), (256, hl["amp"] / 3)]))
        for y in range(max(0, top), h):
            c = hl["light"] if y < top + 2 else hl["color"]
            if y > top + 4 and BAYER[y % 4][x % 4] < (y - top) // 3:
                c = hl["shade"]
            px[y][x] = c
        # little round trees on the hills
    for tx in range(8, w, 37):
        top = int(hl["base"] + periodic(cfg["seed"] + 2, tx, [(128, hl["amp"]), (64, hl["amp"] / 2), (256, hl["amp"] / 3)]))
        for y in range(top - 14, top + 1):
            for x in range(tx - 5, tx + 6):
                if (x - tx) ** 2 + (y - (top - 8)) ** 2 <= 30:
                    px[y][x % w] = hl["tree"] if (x - tx) + (y - top + 8) > 1 else hl["light"]
    return indexed_png(px, w, h, pal)


# ------------------------------------------------------------------ level

LEGEND = {".": None, "#": "ground", "X": "stone", "=": "plank", "^": "thorns", "*": "flower", '"': "tuft",
          "o": "seed", "b": "beetle", "P": "player", "F": "flag"}
COLLIDE = {"ground": 1, "stone": 1, "plank": 2, "thorns": 3}      # 0 empty, 1 solid, 2 one-way, 3 hazard


def parse_level(path):
    rows = []
    with open(path) as f:
        for n, line in enumerate(f, 1):
            s = line.rstrip("\n")
            if s.startswith("#") and not s.strip("#"):
                pass
            if s.startswith("# ") or s == "#" or not s:
                continue
            if len(s) != LEVEL_W:
                fail("%s:%d: row is %d wide, want %d" % (path, n, len(s), LEVEL_W))
            bad = set(s) - set(LEGEND)
            if bad:
                fail("%s:%d: unknown character(s) %s (see the legend at the top)" % (path, n, "".join(sorted(bad))))
            rows.append(s)
    if len(rows) != LEVEL_H:
        fail("%s: %d rows, want %d" % (path, len(rows), LEVEL_H))
    return rows


def build_level(rows, tile_ids, pal_bg1, limits):
    mt_map = [[0] * LEVEL_W for _ in range(LEVEL_H)]
    col = bytearray(LEVEL_W * LEVEL_H)
    seeds, beetles, player, flag = [], [], [], []
    for r in range(LEVEL_H):
        for c in range(LEVEL_W):
            kind = LEGEND[rows[r][c]]
            if kind == "ground":
                above = rows[r - 1][c] if r else "."
                kind = "dirt" if above == "#" else "grass"
            if kind in ("seed", "beetle", "player", "flag"):
                {"seed": seeds, "beetle": beetles, "player": player, "flag": flag}[kind].append((c * 16, r * 16))
                kind = None
            if kind:
                if kind not in tile_ids:
                    fail("assets/tiles.txt has no tile %r (needed by level.txt)" % kind)
                mt_map[r][c] = tile_ids[kind]
                col[r * LEVEL_W + c] = COLLIDE.get("ground" if kind in ("grass", "dirt") else kind, 0)
    if len(player) != 1 or len(flag) != 1:
        fail("level.txt needs exactly one P and one F (has %d P, %d F)" % (len(player), len(flag)))
    if len(seeds) > limits["MAX_SEEDS"] or len(beetles) > limits["MAX_BEETLES"]:
        fail("level.txt has %d seeds / %d beetles; include/limits.h allows %d / %d"
             % (len(seeds), len(beetles), limits["MAX_SEEDS"], limits["MAX_BEETLES"]))
    # Each object must stand on or float over something reachable: beetles need ground below.
    for x, y in beetles:
        c, r = x // 16, y // 16
        if r + 1 >= LEVEL_H or col[(r + 1) * LEVEL_W + c] not in (1, 2):
            fail("level.txt: beetle at column %d row %d has no ground below it" % (c, r))
    px, py = player[0]
    if py // 16 + 1 >= LEVEL_H or col[(py // 16 + 1) * LEVEL_W + px // 16] != 1:
        fail("level.txt: P must stand on solid ground")
    # BG1 tilemap in SC_64x32 layout: two 32x32 screens side by side, 16x16 tiles, palette pal_bg1.
    entries = [0] * (64 * 32)
    for r in range(LEVEL_H):
        for c in range(LEVEL_W):
            t = mt_map[r][c]
            v = frame_tile(t) | (pal_bg1 << 10) if t else 0
            screen, cc = divmod(c, 32)
            entries[screen * 1024 + r * 32 + cc] = v
    tilemap = struct.pack("<%dH" % len(entries), *entries)
    seeds.sort()                   # by x: the game walks a camera window over this list
    objs = lambda lst: struct.pack("<%dH" % (2 * len(lst)), *[v for p in lst for v in p]) if lst else b"\0\0"
    return tilemap, bytes(col), objs(seeds), objs(beetles), dict(seeds=len(seeds), beetles=len(beetles),
                                                                player=player[0], flag=flag[0])


# ------------------------------------------------------------------ sound effects

def wav16(samples):
    data = b"".join(struct.pack("<h", max(-32767, min(32767, int(round(s * 32767))))) for s in samples)
    fmt = struct.pack("<HHIIHH", 1, 1, SFX_RATE, SFX_RATE * 2, 2, 16)
    body = b"fmt " + struct.pack("<I", 16) + fmt + b"data" + struct.pack("<I", len(data)) + data
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WAVE" + body


def synth(name, p):
    n = int(SFX_RATE * p["ms"] / 1000)
    n -= n % 16                       # BRR blocks are 16 samples
    vol, out = p["vol"], []
    rnd = random.Random(name)
    phase, held, hold_left = 0.0, 0.0, 0
    steps = p.get("steps")
    for i in range(n):
        t = i / n
        if steps:
            f = steps[min(len(steps) - 1, int(t * len(steps)))]
        else:
            f = p["f0"] * (p["f1"] / p["f0"]) ** t       # exponential sweep
        env = (1 - t) ** (0.6 if steps else 1.5)
        if i < 24:
            env *= i / 24                                  # no click at the start
        kind = p["kind"]
        if kind == "square":
            phase = (phase + f / SFX_RATE) % 1.0
            v = 1.0 if phase < p.get("duty", 0.5) else -1.0
        elif kind == "triangle":
            phase = (phase + f / SFX_RATE) % 1.0
            v = 4 * abs(phase - 0.5) - 1
        else:                                              # sample-and-hold noise, f = change rate
            if hold_left <= 0:
                held = rnd.uniform(-1, 1)
                hold_left = max(1, int(SFX_RATE / f))
            hold_left -= 1
            v = held
        out.append(v * env * vol)
    return wav16(out)


# ------------------------------------------------------------------ main

def read_limits():
    lim = {}
    with open(os.path.join(GAME, "include", "limits.h")) as f:
        for line in f:
            p = line.split()
            if len(p) >= 3 and p[0] == "#define" and p[2].isdigit():
                lim[p[1]] = int(p[2])
    for k in ("MAX_SEEDS", "MAX_BEETLES", "MAX_SPARKLES", "OAM_FIRST_DYNAMIC", "OAM_DYNAMIC_MAX"):
        if k not in lim:
            fail("include/limits.h must #define %s" % k)
    return lim


def main():
    os.makedirs(RES, exist_ok=True)
    layout = json.load(open(os.path.join(A, "layout.json")))
    limits = read_limits()
    gfx = tool("GFXCONV")
    brr = tool("BRCONV")
    H = ["// Generated by tools/make_assets.py from assets/ (layout.json, sprites.txt, tiles.txt, level.txt,",
         "// sfx.json). Do not edit: change the sources and rebuild.", "#ifndef RES_LAYOUT_H", "#define RES_LAYOUT_H", ""]

    # VRAM / CGRAM layout
    for k, v in layout["vram"].items():
        H.append("#define VRAM_%s 0x%04X" % (k.upper(), int(v["addr"], 16)))
    for k, v in layout["cgram"].items():
        H.append("#define PAL_%s %d   // CGRAM %d-%d" % (k.upper(), v["palette"], v["first"], v["first"] + v["count"] - 1))
    H.append("")

    # sprites
    pal, items = parse_grid(os.path.join(A, "sprites.txt"), "sprite")
    frames = []
    for name, fr in items:
        H.append("#define SPR_%s %d   // first of %d frame%s (OAM tile numbers)" % (
            name.upper(), frame_tile(len(frames)), len(fr), "" if len(fr) == 1 else "s"))
        for i in range(len(fr)):
            H.append("#define SPR_%s_%d %d" % (name.upper(), i, frame_tile(len(frames) + i)))
        frames += fr
    png, _ = sheet(frames, pal)
    put(os.path.join(RES, "sprites.png"), png)
    converted(os.path.join(RES, "sprites.png"), [os.path.join(RES, "sprites.pic"), os.path.join(RES, "sprites.pal")],
              [gfx, "-q", "-s", "8", "-o", "16", "-u", "16", "-p", "-R", "-t", "png", "-i", "sprites.png"])

    # metatiles
    tpal, titems = parse_grid(os.path.join(A, "tiles.txt"), "tile")
    tile_ids, tframes = {}, []
    for name, fr in titems:
        if len(fr) != 1:
            fail("tiles.txt: tile %s must have exactly one frame" % name)
        tile_ids[name] = len(tframes)
        H.append("#define MT_%s %d" % (name.upper(), len(tframes)))
        tframes += fr
    if tframes and any(any(v for v in row) for row in tframes[0]):
        fail("tiles.txt: the first tile must be fully transparent (empty)")
    png, _ = sheet(tframes, tpal)
    put(os.path.join(RES, "tiles.png"), png)
    converted(os.path.join(RES, "tiles.png"), [os.path.join(RES, "tiles.pic"), os.path.join(RES, "tiles.pal")],
              [gfx, "-q", "-s", "8", "-o", "16", "-u", "16", "-p", "-R", "-t", "png", "-i", "tiles.png"])

    # backdrop (BG2): deduplicated tiles + 32x28 map with the BG2 palette number in every entry
    bcfg = json.load(open(os.path.join(A, "backdrop.json")))
    put(os.path.join(RES, "backdrop.png"), backdrop_png(bcfg))
    converted(os.path.join(RES, "backdrop.png"), [os.path.join(RES, x) for x in ("backdrop.pic", "backdrop.pal", "backdrop.map")],
              [gfx, "-q", "-s", "8", "-o", "16", "-u", "16", "-p", "-m", "-e", str(layout["cgram"]["bg2"]["palette"]),
               "-t", "png", "-i", "backdrop.png"])

    # font (BG3, 2bpp)
    put(os.path.join(RES, "font.png"), font_png(parse_font(os.path.join(A, "font.txt"))))
    converted(os.path.join(RES, "font.png"), [os.path.join(RES, "font.pic"), os.path.join(RES, "font.pal")],
              [gfx, "-q", "-s", "8", "-o", "4", "-u", "4", "-p", "-R", "-t", "png", "-i", "font.png"])
    hud = layout["hud_palettes"]
    hud_bytes = b""
    for p in hud:
        for r, g, b in p:
            hud_bytes += struct.pack("<H", (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10))
    put(os.path.join(RES, "hud.pal"), hud_bytes)
    H.append("#define HUD_PALETTES %d" % len(hud))

    # level
    rows = parse_level(os.path.join(A, "level.txt"))
    tilemap, col, seeds, beetles, facts = build_level(rows, tile_ids, layout["cgram"]["bg1"]["palette"], limits)
    put(os.path.join(RES, "level_map.bin"), tilemap)
    put(os.path.join(RES, "level_col.bin"), col)
    put(os.path.join(RES, "seeds.bin"), seeds)
    put(os.path.join(RES, "beetles.bin"), beetles)
    H += ["", "#define LEVEL_W %d   // cells (16 px)" % LEVEL_W, "#define LEVEL_H %d" % LEVEL_H,
          "#define LEVEL_PX_W %d" % (LEVEL_W * 16), "#define SEED_COUNT %d" % facts["seeds"],
          "#define BEETLE_COUNT %d" % facts["beetles"], "#define PLAYER_START_X %d" % facts["player"][0],
          "#define PLAYER_START_Y %d" % facts["player"][1], "#define FLAG_X %d" % facts["flag"][0],
          "#define FLAG_Y %d" % facts["flag"][1], "#define COL_EMPTY 0", "#define COL_SOLID 1",
          "#define COL_ONEWAY 2", "#define COL_HAZARD 3", ""]

    # sound effects: spcPlaySound(i) reads entry i of the table that spcSetSoundEntry last pointed at
    # (each call moves the table to the entry it just filled). SFX_LOAD_ALL fills an array in
    # sfx.json order and then points the table at entry 0, so an effect's id is its sfx.json order.
    sfx = json.load(open(os.path.join(A, "sfx.json")))
    names = [k for k in sfx if not k.startswith("_")]
    for i, name in enumerate(names):
        wav = os.path.join(RES, "sfx_%s.wav" % name)
        put(wav, synth(name, sfx[name]))
        converted(wav, [os.path.join(RES, "sfx_%s.brr" % name)], [brr, "-e", "sfx_%s.wav" % name, "sfx_%s.brr" % name])
        H.append("#define SFX_%s %d" % (name.upper(), i))
    H += ["#define SFX_COUNT %d" % len(names), "#define SFX_PITCH %d   // %d Hz" % (SFX_PITCH, SFX_PITCH * 2000),
          "#define SFX_REGION_BLOCKS %d   // 256-byte blocks of SPC RAM for streamed effects" % layout["spc"]["sound_region_blocks"],
          "", "#endif", ""]
    put(os.path.join(RES, "layout.h"), "\n".join(H).encode())
    put(os.path.join(RES, "sfx_list.txt"), ("\n".join(names) + "\n").encode())
    # Sound data and loader, generated from the same list so adding an effect is a sfx.json edit.
    inc = ["; Generated by tools/make_assets.py from assets/sfx.json (included by src/data.asm)."]
    for name in names:
        inc += ["sfx_%s:" % name, '.incbin "res/sfx_%s.brr"' % name, "sfx_%s_end:" % name]
    put(os.path.join(RES, "sfx_data.inc"), ("\n".join(inc) + "\n").encode())
    ld = ["// Generated by tools/make_assets.py from assets/sfx.json. Fills a brrsamples table in sfx.json",
          "// order and points PVSnesLib's sound table at its first entry, so spcPlaySound(SFX_<NAME>) works.",
          "#ifndef RES_SFX_LOAD_H", "#define RES_SFX_LOAD_H", ""]
    ld += ["extern char sfx_%s, sfx_%s_end;" % (n, n) for n in names]
    ld += ["", "#define SFX_LOAD_ALL(table) do { \\"]
    for i, name in enumerate(names):
        vol = int(sfx[name].get("spc_volume", 15))
        ld.append("    spcSetSoundEntry(%d, 8, SFX_PITCH, &sfx_%s_end - &sfx_%s, (u8 *)&sfx_%s, &(table)[%d]); \\"
                  % (vol, name, name, name, i))
    ld += ["    spcSetSoundTableEntry(&(table)[0]); \\", "} while (0)", "", "#endif", ""]
    put(os.path.join(RES, "sfx_load.h"), "\n".join(ld).encode())

    stamp = os.path.join(RES, ".stamp")
    if written or not os.path.isfile(stamp):
        with open(stamp, "w") as f:
            f.write("\n".join(sorted(set(written))) + "\n")
        print("make_assets: %d file(s) regenerated" % len(set(written)))
    else:
        print("make_assets: up to date")


if __name__ == "__main__":
    main()
