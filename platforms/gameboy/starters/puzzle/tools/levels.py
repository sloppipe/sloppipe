"""Level compiler: ASCII maps (levels/*.txt) -> C tables, with validation and a solver.

    python tools/levels.py --out build/gen levels/01-*.txt levels/02-*.txt ...

Map format (Sokoban-style XSB, one level per file, files play in name order):
    #  wall            (space) or -  floor     .  sun patch (goal)
    $  pot             *  pot on a sun patch
    @  gardener        +  gardener on a sun patch
    ;  comment line. "; name: Some Name" sets the level name shown in the HUD log.
Up to 10 columns x 8 rows (the 160x128 play area in 16px cells). Floor not reachable from the
gardener becomes decorative hedge. Every level must have one gardener, as many pots as sun
patches (at least one) and a solution: the solver proves it and writes the shortest one.

Outputs: levels.c, levels.h (tables for src/), solutions.json (shortest move strings,
consumed by replays as `moves @N`), levels.txt (human summary).
Exit 1 with file:line:col on any error.
"""
import argparse
import json
import sys
from collections import deque
from pathlib import Path

W, H = 10, 8
FLOOR, WALL, GOAL, OUTSIDE = 0, 1, 2, 3
MAX_POTS = 6
DIRS = {"U": (0, -1), "D": (0, 1), "L": (-1, 0), "R": (1, 0)}


class LevelError(Exception):
    pass


def fnv16(data: bytes) -> int:
    h = 0x811C9DC5
    for b in data:
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return (h ^ (h >> 16)) & 0xFFFF


def parse(path: Path):
    name = path.stem.split("-", 1)[-1].replace("-", " ").upper()
    rows = []
    for ln, line in enumerate(path.read_text().splitlines(), 1):
        if line.startswith(";"):
            if line[1:].strip().lower().startswith("name:"):
                name = line.split(":", 1)[1].strip().upper()
            continue
        if not line.strip() and not rows:
            continue
        rows.append((ln, line.rstrip()))
    while rows and not rows[-1][1].strip():
        rows.pop()
    if not rows:
        raise LevelError(f"{path}: empty level")
    if len(rows) > H:
        raise LevelError(f"{path}:{rows[H][0]}: more than {H} rows")
    cells = [FLOOR] * (W * H)
    pots, goals, player = set(), set(), None
    known = set("# -.$*@+")
    for y, (ln, line) in enumerate(rows):
        if len(line) > W:
            raise LevelError(f"{path}:{ln}:{W + 1}: more than {W} columns")
        for x, ch in enumerate(line):
            if ch not in known:
                raise LevelError(f"{path}:{ln}:{x + 1}: unknown map character {ch!r}")
            i = y * W + x
            if ch == "#":
                cells[i] = WALL
            if ch in ".*+":
                cells[i] = GOAL
                goals.add(i)
            if ch in "$*":
                pots.add(i)
            if ch in "@+":
                if player is not None:
                    raise LevelError(f"{path}:{ln}:{x + 1}: second gardener")
                player = i
    if player is None:
        raise LevelError(f"{path}: no gardener (@ or +)")
    if not goals:
        raise LevelError(f"{path}: no sun patch (. * +)")
    if len(pots) != len(goals):
        raise LevelError(f"{path}: {len(pots)} pots but {len(goals)} sun patches")
    if len(pots) > MAX_POTS:
        raise LevelError(f"{path}: more than {MAX_POTS} pots")
    # Cells off the map rows/columns are walls for collision; unreachable floor becomes hedge.
    for y in range(len(rows), H):
        for x in range(W):
            cells[y * W + x] = OUTSIDE
    seen, q = {player}, deque([player])
    while q:
        i = q.popleft()
        x, y = i % W, i // W
        for dx, dy in DIRS.values():
            nx, ny = x + dx, y + dy
            j = ny * W + nx
            if 0 <= nx < W and 0 <= ny < H and j not in seen and cells[j] != WALL and cells[j] != OUTSIDE:
                seen.add(j)
                q.append(j)
    for i in range(W * H):
        if cells[i] in (FLOOR, GOAL) and i not in seen:
            if i in goals or i in pots:
                raise LevelError(f"{path}: pot or sun patch at column {i % W + 1}, row {i // W + 1} "
                                 "is walled off from the gardener")
            cells[i] = OUTSIDE
    return {"name": name[:12], "cells": cells, "pots": sorted(pots), "goals": goals, "player": player,
            "file": path}


def blocked(cells, i):
    return cells[i] in (WALL, OUTSIDE)


def step(i, d):
    x, y = i % W + DIRS[d][0], i // W + DIRS[d][1]
    if not (0 <= x < W and 0 <= y < H):
        return None
    return y * W + x


def solve(level, limit=400000):
    """Breadth-first search over (gardener, pots): shortest solution in moves, or None."""
    cells, goals = level["cells"], level["goals"]
    start = (level["player"], frozenset(level["pots"]))
    prev = {start: None}
    q = deque([start])
    while q:
        state = q.popleft()
        p, pots = state
        if pots == goals:
            path = []
            while prev[state] is not None:
                state, d = prev[state]
                path.append(d)
            return "".join(reversed(path))
        for d in "URDL":
            t = step(p, d)
            if t is None or blocked(cells, t):
                continue
            np_ = pots
            if t in pots:
                b = step(t, d)
                if b is None or blocked(cells, b) or b in pots:
                    continue
                np_ = (pots - {t}) | {b}
            ns = (t, np_)
            if ns not in prev:
                prev[ns] = (state, d)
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
                raise LevelError(f"{f}: no solution (the solver tried every reachable position)")
            lv["solution"] = sol
            levels.append(lv)
    except LevelError as e:
        print(f"levels: {e}", file=sys.stderr)
        return 1
    n = len(levels)
    if not 1 <= n <= 32:
        print("levels: need 1..32 level files", file=sys.stderr)
        return 1
    c = ["/* Generated by tools/levels.py from the maps in levels/. Do not edit; edit the maps and rebuild. */",
         '#include "levels.h"', "",
         f"const uint8_t level_cells[LEVEL_COUNT][LEVEL_W * LEVEL_H] = {{"]
    for lv in levels:
        c.append("  { " + ",".join(str(v) for v in lv["cells"]) + " },")
    c += ["};", "", "const uint8_t level_start[LEVEL_COUNT] = { " + ", ".join(str(lv["player"]) for lv in levels) + " };",
          "const uint8_t level_pot_count[LEVEL_COUNT] = { " + ", ".join(str(len(lv["pots"])) for lv in levels) + " };",
          f"const uint8_t level_pots[LEVEL_COUNT][MAX_POTS] = {{"]
    for lv in levels:
        ps = lv["pots"] + [255] * (MAX_POTS - len(lv["pots"]))
        c.append("  { " + ", ".join(str(v) for v in ps) + " },")
    c += ["};", "const uint8_t level_par[LEVEL_COUNT] = { " + ", ".join(str(min(255, len(lv["solution"]))) for lv in levels) + " };"]
    hashes = []
    for lv in levels:
        blob = bytes(lv["cells"]) + bytes([lv["player"]]) + bytes(lv["pots"])
        hashes.append(fnv16(blob))
    c.append("const uint16_t level_hash[LEVEL_COUNT] = { " + ", ".join(f"0x{h:04X}u" for h in hashes) + " };")
    c.append("const char * const level_name[LEVEL_COUNT] = { " + ", ".join(json.dumps(lv["name"]) for lv in levels) + " };")
    c.append("")
    h = ["/* Generated by tools/levels.py. Do not edit. */", "#ifndef LEVELS_H", "#define LEVELS_H",
         "#include <stdint.h>", f"#define LEVEL_COUNT {n}", f"#define LEVEL_W {W}", f"#define LEVEL_H {H}",
         f"#define MAX_POTS {MAX_POTS}",
         "#define CELL_FLOOR 0", "#define CELL_WALL 1", "#define CELL_GOAL 2", "#define CELL_OUTSIDE 3",
         "extern const uint8_t level_cells[LEVEL_COUNT][LEVEL_W * LEVEL_H];",
         "extern const uint8_t level_start[LEVEL_COUNT];", "extern const uint8_t level_pot_count[LEVEL_COUNT];",
         "extern const uint8_t level_pots[LEVEL_COUNT][MAX_POTS];", "extern const uint8_t level_par[LEVEL_COUNT];",
         "extern const uint16_t level_hash[LEVEL_COUNT];", "extern const char * const level_name[LEVEL_COUNT];",
         "#endif", ""]
    (out / "levels.c").write_text("\n".join(c))
    (out / "levels.h").write_text("\n".join(h))
    sols = {str(i + 1): lv["solution"] for i, lv in enumerate(levels)}
    meta = {"count": n, "solutions": sols, "hash": {str(i + 1): hashes[i] for i in range(n)},
            "files": [lv["file"].name for lv in levels]}
    (out / "solutions.json").write_text(json.dumps(meta, indent=1, sort_keys=True) + "\n")
    summary = [f"{i + 1:2d} {lv['file'].name:28s} {lv['name']:12s} pots={len(lv['pots'])} par={len(lv['solution']):3d} "
               f"hash=0x{hashes[i]:04X} {lv['solution']}" for i, lv in enumerate(levels)]
    (out / "levels.txt").write_text("\n".join(summary) + "\n")
    print("\n".join("levels: " + s for s in summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
