"""Level compiler: levels/*.txt (ASCII, one screen each) -> C tables, attribute tables, levels.json.

    python tools/levels.py --art build/gen/art.json --out build/gen levels/01-*.txt levels/02-*.txt

Format: lines starting with ';' are comments, '; name: TEXT' names the level (A-Z, 0-9, space,
max 16). Then exactly 13 rows of exactly 16 characters, one per 16x16 metatile; the screen shows
them below a 2-row HUD (row r starts at y = 32 + 16 r). Levels play in file-name order.

  .  sky              :  sky with stars      *  grass tuft (decoration)
  #  ground (grass on top, soil under it)    =  stone platform
  ^  thorns (hazard: touching the lower half kills)
  G  goal lantern (exactly one; touch it to clear the level)
  @  hero start (exactly one; needs solid ground right below)
  b  beetle start (patrols left/right on the ground below it; up to 4)

Checks (the build fails on any): size, known characters, one start and one goal, start and
beetles standing on solid ground, at most 4 beetles, and at most 3 beetles in any one row so
hero (2 sprites wide) + beetles (2 each) never exceed the NES limit of 8 sprites per scanline.
Every metatile has one palette, so each 16x16 attribute area gets exactly one palette by
construction; the attribute bytes are computed here and the game copies them as they are.
"""
import argparse
import json
import re
import sys
from pathlib import Path

COLS, ROWS, TOP = 16, 13, 32
HUD_ROWS = 2                         # metatile rows above the level (HUD)
MAX_BEETLES, MAX_BEETLES_PER_ROW = 4, 3
CHARS = {".": "SKY", ":": "STAR", "*": "TUFT", "#": "GROUND", "=": "STONE", "^": "THORNS", "G": "GOAL",
         "@": "SKY", "b": "SKY"}


def crc16(data):
    crc = 0xFFFF
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


class LevelError(Exception):
    pass


def parse(path, mt_index, mt_flags):
    name, rows = None, []
    for n, raw in enumerate(Path(path).read_text().splitlines(), 1):
        line = raw.rstrip("\n")
        if line.startswith(";"):
            m = re.match(r";\s*name:\s*(.*)$", line)
            if m:
                name = m.group(1).strip().upper()
            continue
        if not line.strip() and not rows:
            continue
        rows.append((n, line))
    while rows and not rows[-1][1].strip():
        rows.pop()
    if len(rows) != ROWS:
        raise LevelError(f"{path}: {len(rows)} map rows, need exactly {ROWS}")
    grid = []
    for n, line in rows:
        if len(line) != COLS:
            raise LevelError(f"{path}:{n}: row is {len(line)} characters, need exactly {COLS}")
        bad = [c for c in line if c not in CHARS]
        if bad:
            raise LevelError(f"{path}:{n}: unknown character {bad[0]!r} (legend in tools/levels.py)")
        grid.append(line)
    name = name or Path(path).stem.split("-", 1)[-1].replace("-", " ").upper()
    if not re.fullmatch(r"[A-Z0-9 ]{1,16}", name):
        raise LevelError(f"{path}: name {name!r} must be 1-16 of A-Z, 0-9, space")

    def solid(c, r):
        return 0 <= r < ROWS and 0 <= c < COLS and grid[r][c] in "#="

    starts = [(c, r) for r in range(ROWS) for c in range(COLS) if grid[r][c] == "@"]
    goals = [(c, r) for r in range(ROWS) for c in range(COLS) if grid[r][c] == "G"]
    beetles = [(c, r) for r in range(ROWS) for c in range(COLS) if grid[r][c] == "b"]
    if len(starts) != 1:
        raise LevelError(f"{path}: {len(starts)} hero starts '@', need exactly 1")
    if len(goals) != 1:
        raise LevelError(f"{path}: {len(goals)} goals 'G', need exactly 1")
    sc, sr = starts[0]
    if not solid(sc, sr + 1):
        raise LevelError(f"{path}: the hero start at column {sc}, row {sr} needs solid ground right below it")
    if len(beetles) > MAX_BEETLES:
        raise LevelError(f"{path}: {len(beetles)} beetles, at most {MAX_BEETLES}")
    for r in range(ROWS):
        k = sum(1 for _, br in beetles if br == r)
        if k > MAX_BEETLES_PER_ROW:
            raise LevelError(f"{path}: row {r} has {k} beetles; hero + beetles would exceed 8 sprites per "
                             f"scanline (max {MAX_BEETLES_PER_ROW} per row)")
    for c, r in beetles:
        if not solid(c, r + 1):
            raise LevelError(f"{path}: beetle at column {c}, row {r} needs solid ground right below it")

    ids = []
    for r in range(ROWS):
        for c in range(COLS):
            kind = CHARS[grid[r][c]]
            if kind == "GROUND":
                kind = "DIRT" if r > 0 and grid[r - 1][c] == "#" else "GRASS"
            ids.append(mt_index[kind])
    # attribute table: 8x8 bytes, each covers 2x2 metatiles (screen rows include the HUD)
    pal = [[0] * COLS for _ in range(ROWS + HUD_ROWS)]
    for r in range(ROWS):
        for c in range(COLS):
            pal[r + HUD_ROWS][c] = mt_flags[ids[r * COLS + c]]["pal"]
    attr = []
    for ay in range(8):
        for ax in range(8):
            b = 0
            for q, (dx, dy) in enumerate(((0, 0), (1, 0), (0, 1), (1, 1))):
                my, mx = ay * 2 + dy, ax * 2 + dx
                b |= (pal[my][mx] if my < ROWS + HUD_ROWS else 0) << (q * 2)
            attr.append(b)
    start = (sc * 16, TOP + sr * 16)
    bts = [(c * 16, TOP + r * 16) for c, r in beetles]
    blob = bytes(ids) + bytes(start) + bytes(v for b in bts for v in b)
    return {"file": Path(path).name, "name": name, "ids": ids, "attr": attr, "start": start,
            "beetles": bts, "goal": (goals[0][0] * 16, TOP + goals[0][1] * 16), "hash": crc16(blob),
            "area_pal": pal}


def c_bytes(name, data, per=16):
    out = [f"const unsigned char {name}[{len(data)}] = {{"]
    for i in range(0, len(data), per):
        out.append("    " + ", ".join(f"0x{v:02X}" for v in data[i:i + per]) + ",")
    return "\n".join(out + ["};"])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--art", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("levels", nargs="+")
    a = ap.parse_args()
    art = json.loads(Path(a.art).read_text())
    mts = art["metatiles"]
    mt_index = {m["name"]: i for i, m in enumerate(mts)}
    try:
        levels = [parse(p, mt_index, mts) for p in sorted(a.levels)]
    except LevelError as e:
        print(f"levels: {e}", file=sys.stderr)
        return 1
    if not 1 <= len(levels) <= 8:
        print(f"levels: {len(levels)} levels; the starter supports 1-8", file=sys.stderr)
        return 1
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    n = len(levels)
    h = ["/* Generated by tools/levels.py from levels/NN-name.txt. Do not edit. */", "#ifndef LEVELS_H", "#define LEVELS_H",
         f"#define LEVEL_COUNT {n}", f"#define LEVEL_COLS {COLS}", f"#define LEVEL_ROWS {ROWS}", f"#define LEVEL_TOP {TOP}",
         f"#define MAX_BEETLES {MAX_BEETLES}",
         "extern const unsigned char level_maps[LEVEL_COUNT * LEVEL_COLS * LEVEL_ROWS];",
         "extern const unsigned char level_attr[LEVEL_COUNT * 64];",
         "extern const unsigned char level_start[LEVEL_COUNT * 2];       /* x, y (sprite top-left) */",
         "extern const unsigned char level_beetle_n[LEVEL_COUNT];",
         "extern const unsigned char level_beetles[LEVEL_COUNT * MAX_BEETLES * 2];",
         "extern const unsigned int level_hash[LEVEL_COUNT];",
         "extern const char level_names[LEVEL_COUNT * 16];             /* space padded */",
         "#endif", ""]
    beetles = []
    for lv in levels:
        flat = [v for b in lv["beetles"] for v in b]
        beetles += flat + [0] * (MAX_BEETLES * 2 - len(flat))
    c = ["/* Generated by tools/levels.py from levels/NN-name.txt. Do not edit. */", '#include "levels.h"', "",
         c_bytes("level_maps", [v for lv in levels for v in lv["ids"]]),
         c_bytes("level_attr", [v for lv in levels for v in lv["attr"]]),
         c_bytes("level_start", [v for lv in levels for v in lv["start"]]),
         c_bytes("level_beetle_n", [len(lv["beetles"]) for lv in levels]),
         c_bytes("level_beetles", beetles),
         f"const unsigned int level_hash[{n}] = {{" + ", ".join(f"0x{lv['hash']:04X}" for lv in levels) + "};",
         f"const char level_names[{n * 16}] = " + " ".join(f'"{lv["name"]:<16}"' for lv in levels) + ";", ""]
    (out / "levels.h").write_text("\n".join(h))
    (out / "levels.c").write_text("\n".join(c))
    meta = {"levels": [{k: lv[k] for k in ("file", "name", "start", "beetles", "goal", "hash", "ids", "attr")}
                       for lv in levels], "rows": ROWS, "cols": COLS, "top": TOP}
    (out / "levels.json").write_text(json.dumps(meta, indent=1) + "\n")
    for i, lv in enumerate(levels, 1):
        print(f"levels: {i} {lv['name']!r} start {lv['start']} beetles {len(lv['beetles'])} hash 0x{lv['hash']:04X}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
