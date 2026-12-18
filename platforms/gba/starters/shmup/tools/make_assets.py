#!/usr/bin/env python3
"""Regenerate graphics/ and audio/ from the editable sources in assets/ (stdlib only).

Runs inside the pinned devkitARM image as Butano's EXTTOOL, so a plain `make` (or the kit's
build) always rebuilds assets from source with the same interpreter. Output is deterministic and
only rewritten when the bytes change, so unchanged assets do not trigger recompiles.

  assets/sprites.txt       -> graphics/<sprite>.bmp + .json   (pixel grids, shared 16-colour palette)
  assets/font.txt          -> graphics/font.bmp + .json, graphics/font_hi.bmp + .json (text palette)
  assets/backgrounds.json  -> graphics/stars.bmp + .json, graphics/ridge.bmp + .json (procedural)
  assets/sfx.json          -> audio/<name>.wav               (8-bit mono 22050 Hz)
  assets/music.txt         -> audio/theme.mod                 (4-channel ProTracker module)
  assets/bmp/*.bmp + .json -> copied as-is into graphics/      (hand-drawn indexed BMPs)

graphics/ and audio/ are generated: never edit them by hand.
"""
import json
import math
import os
import random
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.dirname(HERE)
A = os.path.join(GAME, "assets")
GFX = os.path.join(GAME, "graphics")
AUD = os.path.join(GAME, "audio")
written = []


def fail(msg):
    print("make_assets: " + msg, file=sys.stderr)
    sys.exit(1)


def put(path, data):
    """Write bytes only when they differ (keeps make's timestamps quiet)."""
    try:
        with open(path, "rb") as f:
            if f.read() == data:
                return
    except OSError:
        pass
    with open(path, "wb") as f:
        f.write(data)
    written.append(os.path.relpath(path, GAME))


def put_json(path, obj):
    put(path, (json.dumps(obj, indent=4) + "\n").encode())


# ------------------------------------------------------------------ BMP (4 bpp, BITMAPINFOHEADER)

def bmp4(pixels, w, h, palette):
    """Uncompressed 16-colour BMP with a plain 40-byte header, the format Butano/grit accept."""
    if len(palette) != 16:
        fail("palettes must have exactly 16 colours")
    if w % 8:
        fail("BMP width must be a multiple of 8")
    row = w // 2
    pad = (4 - row % 4) % 4
    body = bytearray()
    for y in range(h - 1, -1, -1):
        line = pixels[y]
        for x in range(0, w, 2):
            body.append((line[x] << 4) | line[x + 1])
        body += b"\0" * pad
    pal = b"".join(struct.pack("<BBBB", b, g, r, 0) for r, g, b in palette)
    off = 14 + 40 + len(pal)
    head = struct.pack("<2sIHHI", b"BM", off + len(body), 0, 0, off)
    info = struct.pack("<IiiHHIIiiII", 40, w, h, 1, 4, 0, len(body), 2835, 2835, 16, 16)
    return head + info + pal + bytes(body)


# ------------------------------------------------------------------ sprites + font

def parse_sprites(path):
    palette, chars, sprites, cur = [], {}, [], None
    mode = None
    with open(path) as f:
        lines = [l.rstrip("\n") for l in f]
    for n, line in enumerate(lines, 1):
        s = line.strip()
        if s.startswith("#"):
            continue
        if s == "palette":
            mode = "pal"
            continue
        if s.startswith("sprite "):
            parts = s.split()
            w, h = (int(v) for v in parts[2].split("x"))
            cur = {"name": parts[1], "w": w, "h": h, "frames": [[]]}
            sprites.append(cur)
            mode = "spr"
            continue
        if mode == "pal":
            if not s:
                continue
            ch, r, g, b = s.split()
            chars[ch] = len(palette)
            palette.append((int(r), int(g), int(b)))
            continue
        if mode == "spr":
            fr = cur["frames"]
            if not s:
                if fr[-1]:
                    fr.append([])
                continue
            if len(s) != cur["w"]:
                fail("%s:%d: row is %d wide, sprite %s is %d" % (path, n, len(s), cur["name"], cur["w"]))
            try:
                fr[-1].append([chars[c] for c in s])
            except KeyError as e:
                fail("%s:%d: colour %s is not in the palette" % (path, n, e))
    for sp in sprites:
        sp["frames"] = [f for f in sp["frames"] if f]
        for i, f in enumerate(sp["frames"]):
            if len(f) != sp["h"]:
                fail("sprite %s frame %d has %d rows, want %d" % (sp["name"], i, len(f), sp["h"]))
    if len(palette) != 16:
        fail("sprites.txt palette must list 16 colours (has %d)" % len(palette))
    return palette, sprites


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


def font_pixels(glyphs):
    """94 cells ('!'..'~'), 8x8 each, stacked vertically. Ink = 2, shadow = 1."""
    rows = []
    for code in range(33, 127):
        ch = chr(code)
        g = glyphs.get(ch) or glyphs.get(ch.upper())
        cell = [[0] * 8 for _ in range(8)]
        if g:
            for y, r in enumerate(g):
                for x, c in enumerate(r):
                    if c == "#":
                        cell[y][x + 1] = 2
            for y in range(7):
                for x in range(1, 6):
                    if cell[y][x] == 2 and cell[y + 1][x + 1] == 0:
                        cell[y + 1][x + 1] = 1
        rows += cell
    return rows


# ------------------------------------------------------------------ backgrounds

BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]


def draw_stars(cfg):
    rnd = random.Random(cfg["seed"])
    W = H = 256
    px = [[0] * W for _ in range(H)]
    # dithered nebula blobs (wrap horizontally and vertically so the layer tiles)
    for _ in range(cfg["nebula_blobs"]):
        cx, cy, r = rnd.randrange(W), rnd.randrange(H), rnd.randrange(28, 56)
        col = rnd.choice([10, 11, 12])
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                d = math.hypot(dx, dy) / r
                if d >= 1:
                    continue
                x, y = (cx + dx) % W, (cy + dy) % H
                if (1 - d) * 16 * 0.75 > BAYER[y % 4][x % 4]:
                    if px[y][x] == 0 or col > px[y][x]:
                        px[y][x] = col
    # planet with a dithered terminator and a ring
    pxc, pyc, pr = cfg["planet"]
    for dy in range(-pr - 2, pr + 3):
        for dx in range(-pr - 12, pr + 13):
            x, y = pxc + dx, pyc + dy
            if not (0 <= x < W and 0 <= y < H):
                continue
            d = math.hypot(dx, dy)
            if d <= pr:
                shade = (dx + dy) / (pr * 1.6)          # light from the top-left
                level = 0.5 - shade + (BAYER[y % 4][x % 4] - 7.5) / 40
                px[y][x] = 7 if level > 0.62 else (6 if level > 0.25 else 13 if level > 0.0 else 12)
                if abs(dy - dx * 0.25) < 1.2 and d > pr * 0.2:
                    px[y][x] = 8 if dx < 0 else 9       # ring passing in front
            else:
                e = (dx / (pr + 11)) ** 2 + ((dy - dx * 0.25) / 3.2) ** 2
                if 0.78 < e < 1.0 and not (d < pr + 0.5):
                    px[y][x] = 8 if dx < 0 else 9
    # stars
    for _ in range(cfg["count"]):
        x, y = rnd.randrange(W), rnd.randrange(H)
        if math.hypot(x - pxc, y - pyc) < pr + 14:
            continue
        if rnd.random() < cfg["bright_fraction"]:
            px[y][x] = 1
            for ddx, ddy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                px[(y + ddy) % H][(x + ddx) % W] = 3
        else:
            px[y][x] = rnd.choice([2, 3, 3, 4, 4])
    return px


def draw_ridge(cfg):
    rnd = random.Random(cfg["seed"])
    W = H = 256
    px = [[0] * W for _ in range(H)]
    waves = [(k, rnd.uniform(0, 2 * math.pi), a) for k, a in ((1, 0.5), (3, 0.3), (7, 0.15), (13, 0.07))]
    top = []
    for x in range(W):
        v = sum(a * math.sin(2 * math.pi * k * x / W + ph) for k, ph, a in waves)  # tiles every 256 px
        top.append(int(cfg["base"] - cfg["height"] * (0.55 + 0.45 * v)))
    for x in range(W):
        for y in range(top[x], H):
            depth = y - top[x]
            if depth == 0:
                c = 13
            elif depth < 3:
                c = 12
            elif depth < 8:
                c = 11 if BAYER[y % 4][x % 4] < 8 else 14
            else:
                c = 14 if BAYER[y % 4][x % 4] < 13 else 11
            px[y][x] = c
    for _ in range(cfg["rocks"]):                     # crater rims on the slopes
        x = rnd.randrange(W)
        y = top[x] + rnd.randrange(6, 20)
        r = rnd.randrange(3, 7)
        for dx in range(-r, r + 1):
            xx = (x + dx) % W
            yy = y + int(math.sqrt(max(0, r * r - dx * dx)) * 0.4)
            if top[xx] < yy < H:
                px[yy][xx] = 13
            if top[xx] < y - 1 < H and abs(dx) < r:
                px[y - 1][xx] = 11
    return px


# ------------------------------------------------------------------ audio

RATE = 22050


def wav8(samples):
    """8-bit unsigned mono PCM WAV."""
    data = bytes(max(0, min(255, int(round(128 + s * 127)))) for s in samples)
    fmt = struct.pack("<HHIIHH", 1, 1, RATE, RATE, 1, 8)
    body = b"fmt " + struct.pack("<I", 16) + fmt + b"data" + struct.pack("<I", len(data)) + data
    if len(data) % 2:
        body += b"\0"
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WAVE" + body


def synth(name, p):
    n = int(RATE * p["ms"] / 1000)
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
        env = (1 - t) ** 1.5 if p["kind"] != "square" or not steps else (1 - t) ** 0.6
        if i < 40:
            env *= i / 40                                  # no click at the start
        if p["kind"] == "square":
            phase = (phase + f / RATE) % 1.0
            v = 1.0 if phase < p.get("duty", 0.5) else -1.0
        else:                                              # sample-and-hold noise, f = change rate
            if hold_left <= 0:
                held = rnd.uniform(-1, 1)
                hold_left = max(1, int(RATE / f))
            hold_left -= 1
            v = held
        out.append(v * env * vol)
    return wav8(out)


NOTE = {"C-": 0, "C#": 1, "D-": 2, "D#": 3, "E-": 4, "F-": 5, "F#": 6, "G-": 7, "G#": 8, "A-": 9, "A#": 10, "B-": 11}
PERIODS = [856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453,
           428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
           214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113]
CHORDS = {"Am": (9, [9, 12, 16]), "F": (5, [5, 9, 12]), "C": (0, [0, 4, 7]), "G": (7, [7, 11, 14]),
          "Dm": (2, [2, 5, 9]), "E": (4, [4, 8, 11]), "Em": (4, [4, 7, 11]), "D": (2, [2, 6, 9])}


def note_index(tok):
    """'C-2' -> index into PERIODS (octave 1..3)."""
    try:
        return NOTE[tok[:2]] + 12 * (int(tok[2]) - 1)
    except (KeyError, ValueError, IndexError):
        fail("bad note %r (use C-1..B-3, sharps as C#2)" % tok)


def parse_music(path):
    song = {"speed": 6, "order": [], "patterns": {}}
    cur = None
    with open(path) as f:
        for n, line in enumerate(f, 1):
            s = line.strip()
            if not s or s.startswith("#"):          # whole-line comments only: '#' also means sharp
                continue
            key, _, rest = s.partition(" ")
            if key == "speed":
                song["speed"] = int(rest)
            elif key == "order":
                song["order"] = [int(v) for v in rest.split()]
            elif key == "pattern":
                cur = {"chords": [], "lead": []}
                song["patterns"][int(rest)] = cur
            elif key == "chords" and cur is not None:
                cur["chords"] = rest.split()
            elif key == "lead" and cur is not None:
                bars = [b.split() for b in rest.split("|")]
                for b in bars:
                    rows = sum(int(t.split(":")[1]) for t in b)
                    if rows != 16:
                        fail("%s:%d: a lead bar must add up to 16 rows (got %d): %s" % (path, n, rows, " ".join(b)))
                cur["lead"] = bars
            else:
                fail("%s:%d: unknown line %r" % (path, n, s))
    return song


def mod_cell(sample, period, effect=0, param=0):
    return bytes([(sample & 0xF0) | (period >> 8), period & 0xFF, ((sample & 0x0F) << 4) | effect, param])


def make_mod(song):
    L = 32
    square = [100 if i < L // 2 else -100 for i in range(L)]
    thin = [90 if i < L // 4 else -60 for i in range(L)]
    tri = [int(110 * (1 - 4 * abs(i / L - 0.5))) - 0 for i in range(L)]
    rnd = random.Random(1)
    noise = [int(rnd.uniform(-100, 100) * (1 - i / 1800) ** 2) for i in range(1800)]
    kick = [int(110 * math.sin(2 * math.pi * 60 * (i / 8287) * (1 + 3 * (1 - i / 1400) ** 3)) * (1 - i / 1400))
            for i in range(1400)]
    samples = [("lead", square, 40, True), ("arp", thin, 18, True), ("bass", tri, 48, True),
               ("snare", noise, 36, False), ("kick", kick, 52, False)]
    head = b"gametime shmup theme"[:20].ljust(20, b"\0")
    for i in range(31):
        if i < len(samples):
            nm, data, vol, loop = samples[i]
            ln = len(data) // 2
            head += nm.encode().ljust(22, b"\0") + struct.pack(">HBBHH", ln, 0, vol, 0 if loop else 0,
                                                                ln if loop else 1)
        else:
            head += b"\0" * 22 + struct.pack(">HBBHH", 0, 0, 0, 0, 1)
    order = song["order"]
    npat = max(song["patterns"]) + 1
    head += bytes([len(order), 127]) + bytes(order + [0] * (128 - len(order))) + b"M.K."
    pats = b""
    for pi in range(npat):
        p = song["patterns"].get(pi)
        if p is None or len(p["chords"]) != 4 or len(p["lead"]) != 4:
            fail("pattern %d needs 4 chords and 4 lead bars" % pi)
        grid = [[mod_cell(0, 0) for _ in range(4)] for _ in range(64)]
        for bar in range(4):
            base = bar * 16
            root, tones = CHORDS.get(p["chords"][bar], (None, None))
            if root is None:
                fail("unknown chord %r (known: %s)" % (p["chords"][bar], ", ".join(CHORDS)))
            r = base
            for tok in p["lead"][bar]:
                nt, ln = tok.split(":")
                if nt == "---":
                    grid[r][0] = mod_cell(0, 0, 0xC, 0)
                else:
                    grid[r][0] = mod_cell(1, PERIODS[note_index(nt)])
                    if int(ln) >= 3:
                        grid[r + int(ln) - 1][0] = mod_cell(0, 0, 0xC, 8)   # soften the tail
                r += int(ln)
            for k in range(16):
                grid[base + k][1] = mod_cell(2, PERIODS[12 + tones[k % 3]])
                if k % 2 == 0:
                    idx = root + (12 if k % 4 == 2 else 0)
                    grid[base + k][2] = mod_cell(3, PERIODS[idx])
                if k in (0, 8, 10):
                    grid[base + k][3] = mod_cell(5, PERIODS[12])
                elif k in (4, 12):
                    grid[base + k][3] = mod_cell(4, PERIODS[14])
                elif k % 2 == 0:
                    grid[base + k][3] = mod_cell(4, PERIODS[30], 0xC, 10)
        if pi == 0:
            grid[0][3] = grid[0][3][:2] + bytes([grid[0][3][2] & 0xF0 | 0xF, song["speed"]])
        pats += b"".join(b"".join(row) for row in grid)
    data = b"".join(bytes((v & 0xFF) for v in s[1][: (len(s[1]) // 2) * 2]) for s in samples)
    return head + pats + data


# ------------------------------------------------------------------ main

def main():
    os.makedirs(GFX, exist_ok=True)
    os.makedirs(AUD, exist_ok=True)
    palette, sprites = parse_sprites(os.path.join(A, "sprites.txt"))
    for sp in sprites:
        rows = [r for f in sp["frames"] for r in f]
        put(os.path.join(GFX, sp["name"] + ".bmp"), bmp4(rows, sp["w"], len(rows), palette))
        put_json(os.path.join(GFX, sp["name"] + ".json"), {"type": "sprite", "height": sp["h"]})
    glyphs = parse_font(os.path.join(A, "font.txt"))
    frows = font_pixels(glyphs)
    put(os.path.join(GFX, "font.bmp"), bmp4(frows, 8, len(frows), palette))
    put_json(os.path.join(GFX, "font.json"), {"type": "sprite", "height": 8})
    hi = list(palette)
    hi[1], hi[2] = (120, 24, 64), (248, 224, 80)      # yellow ink, maroon shadow for titles
    put(os.path.join(GFX, "font_hi.bmp"), bmp4(frows[:8], 8, 8, hi))
    put_json(os.path.join(GFX, "font_hi.json"), {"type": "sprite", "height": 8})

    with open(os.path.join(A, "backgrounds.json")) as f:
        bg = json.load(f)
    bpal = [tuple(c) for c in bg["palette"]]
    put(os.path.join(GFX, "stars.bmp"), bmp4(draw_stars(bg["stars"]), 256, 256, bpal))
    put_json(os.path.join(GFX, "stars.json"), {"type": "regular_bg"})
    put(os.path.join(GFX, "ridge.bmp"), bmp4(draw_ridge(bg["ridge"]), 256, 256, bpal))
    put_json(os.path.join(GFX, "ridge.json"), {"type": "regular_bg"})

    with open(os.path.join(A, "sfx.json")) as f:
        sfx = json.load(f)
    for name, p in sfx.items():
        if not name.startswith("_"):
            put(os.path.join(AUD, name + ".wav"), synth(name, p))
    put(os.path.join(AUD, "theme.mod"), make_mod(parse_music(os.path.join(A, "music.txt"))))

    hand = os.path.join(A, "bmp")
    if os.path.isdir(hand):
        for fn in sorted(os.listdir(hand)):
            if fn.endswith((".bmp", ".json")):
                with open(os.path.join(hand, fn), "rb") as f:
                    put(os.path.join(GFX, fn), f.read())
    print("make_assets: %s" % (("updated " + ", ".join(written)) if written else "assets up to date"))


if __name__ == "__main__":
    main()
