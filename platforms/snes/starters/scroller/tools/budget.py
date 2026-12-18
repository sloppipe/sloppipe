#!/usr/bin/env python3
"""Build-time SNES budget check: VRAM, CGRAM, OAM, sprites per scanline and SPC sound RAM.

Run by the Makefile after tools/make_assets.py, before linking; exit 1 fails the build.
Reads assets/layout.json (the memory plan), include/limits.h (OAM slot plan and object caps), the
converted files in res/ and the level object lists. Prints one line per check.
"""
import json
import re
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.dirname(HERE)
VRAM_WORDS = 0x8000
OAM_ENTRIES = 128
SPRITES_PER_LINE = 32           # hardware limit (34 8x8 slivers per line is the other one; 16x16 => 2 each)
SLIVERS_PER_LINE = 34
SPC_EFFECT_MAX = 4096           # PVSnesLib: one streamed effect is at most 4 KiB of BRR
SCREEN_W, SCREEN_H = 256, 224

errors, lines = [], []


def check(ok, what, detail):
    lines.append("budget: %-4s %-26s %s" % ("ok" if ok else "FAIL", what, detail))
    if not ok:
        errors.append(what)


def size(rel):
    p = os.path.join(GAME, rel)
    return os.path.getsize(p) if os.path.isfile(p) else None


def limits():
    lim = {}
    with open(os.path.join(GAME, "include", "limits.h")) as f:
        for line in f:
            p = line.split()
            if len(p) >= 3 and p[0] == "#define" and p[2].isdigit():
                lim[p[1]] = int(p[2])
    return lim


def objs(rel):
    data = open(os.path.join(GAME, rel), "rb").read()
    if len(data) < 4:
        return []
    v = struct.unpack("<%dH" % (len(data) // 2), data)
    return list(zip(v[0::2], v[1::2]))


def main():
    layout = json.load(open(os.path.join(GAME, "assets", "layout.json")))
    # ---- VRAM: alignment, bounds, overlap, contents fit
    regions = []
    for name, r in layout["vram"].items():
        a, n, al = int(r["addr"], 16), int(r["size"], 16), int(r["align"], 16)
        check(a % al == 0, "vram %s align" % name, "0x%04X %% 0x%04X" % (a, al))
        check(a + n <= VRAM_WORDS, "vram %s bounds" % name, "0x%04X-0x%04X of 0x%04X words" % (a, a + n - 1, VRAM_WORDS))
        src = r["holds"]
        if src.startswith("res/"):
            b = size(src)
            check(b is not None and b <= 2 * n, "vram %s fits" % name,
                  "%s %s bytes of %d" % (src, b, 2 * n))
        regions.append((a, a + n, name))
    regions.sort()
    for (a0, e0, n0), (a1, e1, n1) in zip(regions, regions[1:]):
        check(e0 <= a1, "vram overlap", "%s ends 0x%04X, %s starts 0x%04X" % (n0, e0, n1, a1))
    used = sum(e - a for a, e, _ in regions)
    lines.append("budget: info VRAM reserved %d of %d words (%d%%)" % (used, VRAM_WORDS, 100 * used // VRAM_WORDS))
    # 4bpp tile counts against the 10-bit tile number in BG map entries / 9-bit OBJ name
    t1 = (size("res/tiles.pic") or 0) // 32
    t2 = (size("res/backdrop.pic") or 0) // 32
    ts = (size("res/sprites.pic") or 0) // 32
    check(t1 <= 1024 and t2 <= 1024, "bg tile numbers", "BG1 %d, BG2 %d tiles (map entries address 1024)" % (t1, t2))
    check(ts <= 512, "obj tile numbers", "%d sprite tiles (OAM addresses 512 per name table)" % ts)

    # ---- CGRAM
    pals = []
    for name, c in layout["cgram"].items():
        first, count, bpp, pn = c["first"], c["count"], c["bpp"], c["palette"]
        span = 4 if bpp == 2 else 16
        base = (128 if name.startswith("obj") else 0) + pn * span
        check(first == base, "cgram %s palette" % name, "palette %d (%dbpp) starts at colour %d, layout says %d" % (pn, bpp, base, first))
        check(first + count <= 256 and count % span == 0, "cgram %s bounds" % name, "colours %d-%d" % (first, first + count - 1))
        if bpp == 2:
            check(first + count <= 32, "cgram %s 2bpp" % name, "BG3 2bpp palettes must sit in colours 0-31")
        src = c["holds"].split()[0]
        if src.startswith("res/"):
            b = size(src)
            check(b is not None and b // 2 <= count, "cgram %s fits" % name, "%s %s colours of %d" % (src, None if b is None else b // 2, count))
        pals.append((first, first + count, name))
    pals.sort()
    for (a0, e0, n0), (a1, e1, n1) in zip(pals, pals[1:]):
        check(e0 <= a1, "cgram overlap", "%s ends %d, %s starts %d" % (n0, e0, n1, a1))
    lines.append("budget: info CGRAM used %d of 256 colours" % sum(e - a for a, e, _ in pals))

    # ---- OAM slot plan and caps
    lim = limits()
    plan = [("player", lim["OAM_PLAYER"], 1), ("flag", lim["OAM_FLAG"], 2),
            ("dynamic", lim["OAM_FIRST_DYNAMIC"], lim["OAM_DYNAMIC_MAX"])]
    spans = sorted((s, s + n, name) for name, s, n in plan)
    for (a0, e0, n0), (a1, e1, n1) in zip(spans, spans[1:]):
        check(e0 <= a1, "oam overlap", "%s ends %d, %s starts %d" % (n0, e0, n1, a1))
    top = max(e for _, e, _ in spans)
    check(top <= OAM_ENTRIES and top == lim.get("OAM_USED", top), "oam entries",
          "%d of %d used (OAM_USED %s)" % (top, OAM_ENTRIES, lim.get("OAM_USED")))
    need = lim["MAX_SPARKLES"] + lim["MAX_BEETLES"] + lim["MAX_SEEDS"]
    check(lim["OAM_DYNAMIC_MAX"] >= need, "oam dynamic pool",
          "%d slots for up to %d sparkles + beetles + seeds" % (lim["OAM_DYNAMIC_MAX"], need))
    seeds, beetles = objs("res/seeds.bin"), objs("res/beetles.bin")
    check(len(seeds) <= lim["MAX_SEEDS"], "seeds cap", "%d of %d" % (len(seeds), lim["MAX_SEEDS"]))
    check(len(beetles) <= lim["MAX_BEETLES"], "beetles cap", "%d of %d" % (len(beetles), lim["MAX_BEETLES"]))
    # Worst scanline over every camera position: seeds and beetles start where level.txt puts them
    # (beetles patrol, so count them across their whole row band), plus player, flag and sparkles.
    worst, at = 0, 0
    level_w = 1024
    for cam in range(0, level_w - SCREEN_W + 1, 8):
        for y in range(16, SCREEN_H):
            n = 1 + lim["MAX_SPARKLES"] + 1
            n += sum(1 for sx, sy in seeds if sy <= y < sy + 16 and cam - 16 < sx < cam + SCREEN_W)
            n += sum(1 for sx, sy in beetles if sy <= y < sy + 16)
            if n > worst:
                worst, at = n, (cam, y)
    check(worst <= SPRITES_PER_LINE and worst * 2 <= SLIVERS_PER_LINE, "sprites per scanline",
          "worst case %d (camera %d, line %d) of %d sprites / %d slivers" % (worst, at[0], at[1], SPRITES_PER_LINE, SLIVERS_PER_LINE))

    # ---- SPC sound RAM
    region = layout["spc"]["sound_region_blocks"] * 256
    names = [n.strip() for n in open(os.path.join(GAME, "res", "sfx_list.txt")) if n.strip()]
    biggest = 0
    for n in names:
        b = size("res/sfx_%s.brr" % n) or 0
        biggest = max(biggest, b)
        check(b % 9 == 0 and 0 < b <= min(region, SPC_EFFECT_MAX), "sfx %s" % n,
              "%d bytes BRR (region %d, effect cap %d)" % (b, region, SPC_EFFECT_MAX))
    check(region <= 0x6000, "spc region", "%d bytes of SPC RAM reserved for effects (largest %d)" % (region, biggest))

    # ---- debug block: include/gt_debug.h enum order must match tests/dbgfields.txt (the harness
    # reads fields by position, so a mismatch silently checks the wrong values)
    hdr = open(os.path.join(GAME, "include", "gt_debug.h")).read()
    body = re.search(r"enum gt_field\s*\{(.*?)\}", hdr, re.S).group(1)
    enum = [n.strip()[3:].lower() for n in body.split(",") if n.strip() and n.strip() != "GT_FIELD_COUNT"]
    rows = [l.strip() for l in open(os.path.join(GAME, "tests", "dbgfields.txt"))
            if l.strip() and not l.lstrip().startswith("#")]
    check(rows[:1] == ["magic GTSNESDB"] and rows[1:] == enum, "debug fields",
          "%d fields in gt_debug.h, %d in tests/dbgfields.txt%s" % (
              len(enum), len(rows) - 1, "" if rows[1:] == enum else " (order or names differ)"))

    for l in lines:
        print(l)
    if errors:
        print("budget: FAIL (%s)" % ", ".join(errors))
        return 1
    print("budget: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
