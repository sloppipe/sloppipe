"""Level compiler: text maps (levels/*.txt) -> C tables, with validation and a solver.

    python tools/levels.py --out build/gen levels/01-*.txt levels/02-*.txt ...

Map format (one level per file, files play in name order), exactly 10 columns x 8 rows (the
playfield in 16x16 cells; shorter lines are padded with floor, the screen edge is a wall):
    #  wall        .  floor (a space works too)
    @  lamplighter (exactly one)
    o  orb         x  lantern socket (as many sockets as orbs, 1..6)
    M  moth flying left/right      W  moth flying up/down      (0..2 moths)
Header lines start with ';':  "; name: TEXT" (HUD, up to 12 chars), "; time: SECONDS" (10..250),
"; moth: FRAMES" (frames per cell, 6..60; lower is faster). Other ';' lines are comments.
Checks: the characters, the size, one lamplighter, orbs == sockets, moths can move (a free cell
next to them on their axis), no moth starts within 2 cells of the lamplighter, and the level is
solvable when the moths are ignored (breadth-first search over pushes; moths only make it harder
in time, never impossible, because they never block a cell for good).
The lamplighter cannot walk onto an empty socket (only an orb goes in), and a filled socket is a
lit lantern: solid for everyone. The game (src/main.c) uses the same rules.

Outputs: levels.c, levels.h (tables for src/), levels.json (hashes, solutions, summary) and
levels.txt (human summary). Exit 1 with file:line:col on any error.
"""
import argparse
import json
import sys
from collections import deque
from pathlib import Path

W, H = 10, 8
FLOOR, WALL, SOCKET = 0, 1, 2
MAX_ORBS, MAX_MOTHS = 6, 2
DIRS = {"U": (0, -1), "D": (0, 1), "L": (-1, 0), "R": (1, 0)}


class LevelError(Exception):
    pass


def fnv16(data: bytes) -> int:
    h = 0x811C9DC5
    for b in data:
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return (h ^ (h >> 16)) & 0xFFFF


def header_int(path, ln, value, lo, hi, what):
    try:
        v = int(value)
    except ValueError:
        raise LevelError(f"{path}:{ln}: {what} must be a number, got {value!r}")
    if not lo <= v <= hi:
        raise LevelError(f"{path}:{ln}: {what} {v} is outside {lo}..{hi}")
    return v


def parse(path: Path):
    name = path.stem.split("-", 1)[-1].replace("-", " ").upper()
    time_s, moth_speed = 60, 14
    rows = []
    for ln, line in enumerate(path.read_text().splitlines(), 1):
        if line.startswith(";"):
            key, _, val = line[1:].strip().partition(":")
            key = key.strip().lower()
            if key == "name":
                name = val.strip().upper()
                if not name or len(name) > 12 or any(not (c.isalnum() or c in " !-.") for c in name):
                    raise LevelError(f"{path}:{ln}: name must be 1-12 of A-Z 0-9 space ! - .")
            elif key == "time":
                time_s = header_int(path, ln, val.strip(), 10, 250, "time")
            elif key == "moth":
                moth_speed = header_int(path, ln, val.strip(), 6, 60, "moth speed")
            continue
        if not line.strip() and not rows:
            continue
        rows.append((ln, line.rstrip("\n")))
    while rows and not rows[-1][1].strip():
        rows.pop()
    if len(rows) != H:
        raise LevelError(f"{path}: {len(rows)} map rows, need exactly {H}")
    cells = [FLOOR] * (W * H)
    orbs, sockets, moths, player = [], [], [], None
    for y, (ln, line) in enumerate(rows):
        if len(line) > W:
            raise LevelError(f"{path}:{ln}:{W + 1}: more than {W} columns")
        for x, ch in enumerate(line):
            i = y * W + x
            if ch in ". ":
                continue
            if ch == "#":
                cells[i] = WALL
            elif ch == "x":
                cells[i] = SOCKET
                sockets.append(i)
            elif ch == "o":
                orbs.append(i)
            elif ch in "MW":
                moths.append((i, 0 if ch == "M" else 1))
            elif ch == "@":
                if player is not None:
                    raise LevelError(f"{path}:{ln}:{x + 1}: second lamplighter")
                player = i
            else:
                raise LevelError(f"{path}:{ln}:{x + 1}: unknown map character {ch!r} (use # . @ o x M W)")
    if player is None:
        raise LevelError(f"{path}: no lamplighter (@)")
    if not orbs:
        raise LevelError(f"{path}: no orb (o)")
    if len(orbs) != len(sockets):
        raise LevelError(f"{path}: {len(orbs)} orbs but {len(sockets)} lantern sockets")
    if len(orbs) > MAX_ORBS:
        raise LevelError(f"{path}: {len(orbs)} orbs, at most {MAX_ORBS}")
    if len(moths) > MAX_MOTHS:
        raise LevelError(f"{path}: {len(moths)} moths, at most {MAX_MOTHS} (sprites per scanline)")
    px, py = player % W, player // W
    for i, axis in moths:
        x, y = i % W, i // W
        free = []
        for d in ((1, 0), (-1, 0)) if axis == 0 else ((0, 1), (0, -1)):
            nx, ny = x + d[0], y + d[1]
            j = ny * W + nx
            if 0 <= nx < W and 0 <= ny < H and cells[j] == FLOOR and j not in orbs and j != player:
                free.append(d)
        if not free:
            raise LevelError(f"{path}: moth at column {x + 1}, row {y + 1} cannot move along its axis")
        if abs(x - px) + abs(y - py) < 3:
            raise LevelError(f"{path}: moth at column {x + 1}, row {y + 1} starts within 2 cells of the lamplighter")
    return {"name": name, "time": time_s, "moth_speed": moth_speed, "cells": cells, "orbs": sorted(orbs),
            "sockets": frozenset(sockets), "moths": moths, "player": player, "file": path}


def step(i, d):
    x, y = i % W + DIRS[d][0], i // W + DIRS[d][1]
    if not (0 <= x < W and 0 <= y < H):
        return None
    return y * W + x


def reach(cells, p, orbs, lit):
    """Cells the lamplighter can walk to without pushing anything."""
    seen, q = {p}, deque([p])
    while q:
        i = q.popleft()
        for d in DIRS:
            t = step(i, d)
            if t is None or t in seen or cells[t] != FLOOR or t in orbs or t in lit:
                continue
            seen.add(t)
            q.append(t)
    return seen


def solve(level, limit=200000):
    """Breadth-first search over pushes, moths ignored: a state is (loose orbs, lit sockets, the
    lamplighter's reachable area named by its smallest cell). An orb pushed onto a socket locks
    there (a lit lantern, solid from then on), as in the game; the player cannot walk onto an
    empty socket either. Returns the pushes as 'cellDIR' tokens (e.g. '13R'), or None."""
    cells = level["cells"]
    orbs0 = frozenset(level["orbs"])
    area0 = reach(cells, level["player"], orbs0, frozenset())
    start = (orbs0, frozenset(), min(area0))
    prev = {start: None}
    areas = {start: area0}
    q = deque([start])
    while q:
        state = q.popleft()
        orbs, lit, _ = state
        if not orbs:
            path = []
            while prev[state] is not None:
                state, push = prev[state]
                path.append(push)
            return " ".join(reversed(path))
        area = areas.pop(state)
        for o in sorted(orbs):
            for d in "URDL":
                back = step(o, {"U": "D", "D": "U", "L": "R", "R": "L"}[d])
                if back is None or back not in area:
                    continue
                b = step(o, d)
                if b is None or cells[b] == WALL or b in orbs or b in lit:
                    continue
                if cells[b] == SOCKET:
                    no, nl = orbs - {o}, lit | {b}
                else:
                    no, nl = (orbs - {o}) | {b}, lit
                na = reach(cells, o, no, nl)
                ns = (no, nl, min(na))
                if ns not in prev:
                    prev[ns] = (state, f"{o}{d}")
                    areas[ns] = na
                    if len(prev) > limit:
                        raise LevelError(f"{level['file']}: solver gave up after {limit} states")
                    q.append(ns)
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True)
    ap.add_argument("files", nargs="+")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    levels = []
    try:
        for f in a.files:
            lv = parse(Path(f))
            sol = solve(lv)
            if sol is None:
                raise LevelError(f"{f}: no solution, even with the moths ignored")
            lv["solution"] = sol
            levels.append(lv)
    except LevelError as e:
        print(f"levels: {e}", file=sys.stderr)
        return 1
    n = len(levels)
    if not 1 <= n <= 16:
        print("levels: need 1..16 level files", file=sys.stderr)
        return 1
    hashes = []
    for lv in levels:
        blob = bytes(lv["cells"]) + bytes([lv["player"], lv["time"], lv["moth_speed"]]) + bytes(lv["orbs"]) \
            + bytes(v for i, ax in lv["moths"] for v in (i, ax))
        hashes.append(fnv16(blob))
    c = ["/* Generated by tools/levels.py from the maps in levels/. Do not edit; edit the maps and rebuild. */",
         '#include "levels.h"', "",
         "const uint8_t level_cells[LEVEL_COUNT][LEVEL_W * LEVEL_H] = {"]
    for lv in levels:
        c.append("  { " + ",".join(str(v) for v in lv["cells"]) + " },")
    c += ["};", "",
          "const uint8_t level_start[LEVEL_COUNT] = { " + ", ".join(str(lv["player"]) for lv in levels) + " };",
          "const uint8_t level_time[LEVEL_COUNT] = { " + ", ".join(str(lv["time"]) for lv in levels) + " };",
          "const uint8_t level_moth_speed[LEVEL_COUNT] = { " + ", ".join(str(lv["moth_speed"]) for lv in levels) + " };",
          "const uint8_t level_orb_count[LEVEL_COUNT] = { " + ", ".join(str(len(lv["orbs"])) for lv in levels) + " };",
          "const uint8_t level_orbs[LEVEL_COUNT][MAX_ORBS] = {"]
    for lv in levels:
        c.append("  { " + ", ".join(str(v) for v in lv["orbs"] + [255] * (MAX_ORBS - len(lv["orbs"]))) + " },")
    c += ["};", "const uint8_t level_moth_count[LEVEL_COUNT] = { " + ", ".join(str(len(lv["moths"])) for lv in levels) + " };",
          "/* per moth: start cell, axis (0 = left/right, 1 = up/down) */",
          "const uint8_t level_moths[LEVEL_COUNT][MAX_MOTHS * 2] = {"]
    for lv in levels:
        ms = [v for i, ax in lv["moths"] for v in (i, ax)] + [255, 0] * (MAX_MOTHS - len(lv["moths"]))
        c.append("  { " + ", ".join(str(v) for v in ms) + " },")
    c += ["};",
          "const uint16_t level_hash[LEVEL_COUNT] = { " + ", ".join(f"0x{h:04X}u" for h in hashes) + " };",
          "const char * const level_name[LEVEL_COUNT] = { " + ", ".join(json.dumps(lv["name"]) for lv in levels) + " };",
          ""]
    h = ["/* Generated by tools/levels.py. Do not edit. */", "#ifndef LEVELS_H", "#define LEVELS_H",
         "#include <stdint.h>", f"#define LEVEL_COUNT {n}", f"#define LEVEL_W {W}", f"#define LEVEL_H {H}",
         f"#define MAX_ORBS {MAX_ORBS}", f"#define MAX_MOTHS {MAX_MOTHS}",
         "#define CELL_FLOOR 0", "#define CELL_WALL 1", "#define CELL_SOCKET 2",
         "extern const uint8_t level_cells[LEVEL_COUNT][LEVEL_W * LEVEL_H];",
         "extern const uint8_t level_start[LEVEL_COUNT];", "extern const uint8_t level_time[LEVEL_COUNT];",
         "extern const uint8_t level_moth_speed[LEVEL_COUNT];", "extern const uint8_t level_orb_count[LEVEL_COUNT];",
         "extern const uint8_t level_orbs[LEVEL_COUNT][MAX_ORBS];", "extern const uint8_t level_moth_count[LEVEL_COUNT];",
         "extern const uint8_t level_moths[LEVEL_COUNT][MAX_MOTHS * 2];",
         "extern const uint16_t level_hash[LEVEL_COUNT];", "extern const char * const level_name[LEVEL_COUNT];",
         "#endif", ""]
    (out / "levels.c").write_text("\n".join(c))
    (out / "levels.h").write_text("\n".join(h))
    meta = {"count": n, "levels": [{"file": lv["file"].name, "name": lv["name"], "hash": hashes[i], "time": lv["time"],
                                    "moth_speed": lv["moth_speed"], "orbs": len(lv["orbs"]), "moths": len(lv["moths"]),
                                    "solution": lv["solution"]} for i, lv in enumerate(levels)]}
    (out / "levels.json").write_text(json.dumps(meta, indent=1) + "\n")
    summary = [f"{i + 1:2d} {lv['file'].name:24s} {lv['name']:12s} orbs={len(lv['orbs'])} moths={len(lv['moths'])} "
               f"time={lv['time']:3d}s moth={lv['moth_speed']}f/cell hash=0x{hashes[i]:04X} "
               f"pushes(no moths)={lv['solution']}" for i, lv in enumerate(levels)]
    (out / "levels.txt").write_text("\n".join(summary) + "\n")
    print("\n".join("levels: " + s for s in summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
