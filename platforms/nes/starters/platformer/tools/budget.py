"""NES budget check, run by the Makefile right after linking. Fails the build on any violation.

    python tools/budget.py --rom R.nes --map R.map --art art.json --levels levels.json --chr chr.json --out budget.json

Checks:
  rom        iNES header: mapper 0, 2 x 16 KiB PRG (NROM-256), 1 x 8 KiB CHR, file size
  prg/ram/zp segment use from the ld65 map against the cfg/nrom256.cfg areas (fails above 100 %)
  palettes   4 BG + 4 sprite palettes, 3 colours each plus one shared backdrop, valid colours
             ($00-$3F, never $0D which upsets some TVs)
  chr        at most 256 tiles per pattern table
  attributes every 16x16 area of every screen (title + each level) shows only tiles drawn for the
             palette its attribute bits select (font tiles fit any palette); the attribute bytes
             are decoded from what the ROM will load, not assumed
  sprites    worst case per scanline: hero (2 wide) + 2 per beetle in one row <= 8; the replay
             harness also measures it every frame from shadow OAM
"""
import argparse
import json
import re
import sys
from pathlib import Path

PRG_SIZE, RAM_SIZE, ZP_SIZE = 0x7FFA, 0x0300, 0x0100
PRG_SEGS = ("STARTUP", "LOWCODE", "ONCE", "CODE", "RODATA", "DATA")


def segments(map_text):
    segs = {}
    m = re.search(r"Segment list:\n-+\n.*?\n-+\n(.*?)(?:\n\n|\n?\Z)", map_text, re.S)
    if not m:
        return segs
    for line in m.group(1).splitlines():
        p = line.split()
        if len(p) >= 4:
            segs[p[0]] = int(p[3], 16)
    return segs


def decode_attr(attr):
    """8x8 attribute bytes -> palette per 16x16 area (15 rows x 16 cols)."""
    area = [[0] * 16 for _ in range(15)]
    for ay in range(8):
        for ax in range(8):
            b = attr[ay * 8 + ax]
            for q, (dx, dy) in enumerate(((0, 0), (1, 0), (0, 1), (1, 1))):
                my, mx = ay * 2 + dy, ax * 2 + dx
                if my < 15:
                    area[my][mx] = (b >> (q * 2)) & 3
    return area


def check_screen(name, nam, attr, tile_pal, problems):
    area = decode_attr(attr)
    for ty in range(30):
        for tx in range(32):
            t = nam[ty * 32 + tx]
            want = tile_pal.get(t)
            if want is None:
                continue
            got = area[ty // 2][tx // 2]
            if want != got:
                problems.append(f"{name}: tile {t:#04x} at ({tx},{ty}) is drawn for palette {want} but its "
                                f"16x16 area uses palette {got}")
                return


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for k in ("rom", "map", "art", "levels", "chr", "out"):
        ap.add_argument(f"--{k}", required=True)
    a = ap.parse_args()
    rom = Path(a.rom).read_bytes()
    art = json.loads(Path(a.art).read_text())
    lv = json.loads(Path(a.levels).read_text())
    chrj = json.loads(Path(a.chr).read_text())
    segs = segments(Path(a.map).read_text())
    problems, report = [], {}

    # rom header
    hdr = rom[:16]
    mapper = (hdr[6] >> 4) | (hdr[7] & 0xF0)
    ok_hdr = (hdr[:4] == b"NES\x1a" and hdr[4] == 2 and hdr[5] == 1 and mapper == 0
              and len(rom) == 16 + 2 * 16384 + 8192)
    report["rom"] = {"bytes": len(rom), "prg_16k": hdr[4], "chr_8k": hdr[5], "mapper": mapper,
                     "mirroring": "vertical" if hdr[6] & 1 else "horizontal"}
    if not ok_hdr:
        problems.append(f"iNES header/size not NROM-256: {report['rom']}")

    # segment use
    prg = sum(segs.get(s, 0) for s in PRG_SEGS)
    ram = segs.get("DATA", 0) + segs.get("BSS", 0)
    zp = segs.get("ZEROPAGE", 0)
    report["prg"] = {"used": prg, "size": PRG_SIZE, "pct": round(100 * prg / PRG_SIZE, 1)}
    report["ram"] = {"used": ram, "size": RAM_SIZE, "pct": round(100 * ram / RAM_SIZE, 1)}
    report["zeropage"] = {"used": zp, "size": ZP_SIZE}
    if not segs:
        problems.append("could not read the segment list from the ld65 map")
    for k, (used, size) in {"PRG": (prg, PRG_SIZE), "RAM": (ram, RAM_SIZE), "zero page": (zp, ZP_SIZE)}.items():
        if used > size:
            problems.append(f"{k}: {used} bytes used of {size}")

    # palettes
    pals = art["palettes"]
    back = art["backdrop"]
    if len(pals["bg"]) > 4 or len(pals["spr"]) > 4:
        problems.append("more than 4 BG or 4 sprite palettes")
    for kind in ("bg", "spr"):
        for i, p in enumerate(pals[kind]):
            if len(p) != 4 or p[0] != back:
                problems.append(f"{kind} palette {i}: needs the shared backdrop {back:#04x} + 3 colours, got {p}")
            for c in p:
                if not 0 <= c <= 0x3F or c == 0x0D:
                    problems.append(f"{kind} palette {i}: colour {c:#04x} is not a safe NES colour")
    report["palettes"] = {"bg": len(pals["bg"]), "spr": len(pals["spr"]), "backdrop": back}

    # CHR
    nbg, nspr = len(art["bg_tiles"]), len(art["spr_tiles"])
    report["chr"] = {"bg_tiles": nbg, "spr_tiles": nspr, "bg_nonblank": chrj["bg_nonblank_tiles"],
                     "spr_nonblank": chrj["spr_nonblank_tiles"]}
    if nbg > 256 or nspr > 256:
        problems.append(f"pattern tables over 256 tiles: BG {nbg}, sprites {nspr}")

    # attributes per screen
    tile_pal = {int(k): v["pal"] for k, v in art["bg_tiles"].items()}
    mts = art["metatiles"]
    title = art["screens"]["title"]
    check_screen("title", title["nam"], title["attr"], tile_pal, problems)
    rows, cols, hud = lv["rows"], lv["cols"], lv["top"] // 16
    for i, l in enumerate(lv["levels"], 1):
        nam = [0] * 960                      # the nametable exactly as src/main.c load_level draws it
        for r in range(rows):
            for c in range(cols):
                t4 = mts[l["ids"][r * cols + c]]["tiles"]
                for q in range(4):
                    nam[((hud + r) * 2 + q // 2) * 32 + c * 2 + q % 2] = t4[q]
        check_screen(f"level {i} ({l['name']})", nam, l["attr"], tile_pal, problems)
    report["levels"] = [l["name"] for l in lv["levels"]]

    # sprites per scanline (static worst case)
    worst = 0
    for l in lv["levels"]:
        rows = {}
        for _, y in l["beetles"]:
            rows[y] = rows.get(y, 0) + 1
        worst = max(worst, 2 + 2 * max(rows.values(), default=0))
    report["sprites_per_line_worst"] = worst
    if worst > 8:
        problems.append(f"hero + beetles can put {worst} sprites on one scanline (limit 8)")

    report["ok"] = not problems
    report["problems"] = problems
    Path(a.out).write_text(json.dumps(report, indent=1) + "\n")
    print(f"budget: PRG {prg}/{PRG_SIZE} ({report['prg']['pct']}%), RAM {ram}/{RAM_SIZE}, ZP {zp}/{ZP_SIZE}, "
          f"CHR {nbg} BG + {nspr} sprite tiles, {len(pals['bg'])}+{len(pals['spr'])} palettes, "
          f"worst sprites/line {worst}: {'ok' if not problems else 'FAILED'}")
    for p in problems:
        print(f"budget: {p}", file=sys.stderr)
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
