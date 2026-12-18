"""Post-link budget check for one target: ROM, RAM, VRAM tiles, palette, sprites per scanline.

    python tools/budget.py --target sms|gg --map build/sms/NAME.map --gen build/gen --out build/sms/budget.json

Reads the sdld .map (area start and size), build/gen/tiles.json, build/gen/levels.json and
build/<target>/palette.json. Limits: code and data below the Sega header at 0x7FF0 (32 KiB
cartridge, no mapper), work RAM 0xC000-0xDEFF (the top 256 bytes are left for the stack),
256 background + 192 sprite tiles, two 16-colour palettes without collisions, and at most 8
sprites on any scanline in the worst case (lamplighter + pushed orb + every moth on one row).
Writes budget.json; exit 1 when anything is over.
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROM_LIMIT = 0x7FF0
RAM_START, RAM_LIMIT = 0xC000, 0xDF00
AREA = re.compile(r"^(_\w+)\s+([0-9A-Fa-f]{8})\s+([0-9A-Fa-f]{8})\s+=\s+(\d+)\. bytes")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--target", required=True, choices=("sms", "gg"))
    ap.add_argument("--map", required=True)
    ap.add_argument("--gen", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    rom_end, ram_end = 0, RAM_START
    areas = {}
    for line in Path(a.map).read_text().splitlines():
        m = AREA.match(line.strip())
        if not m:
            continue
        name, start, size = m.group(1), int(m.group(2), 16), int(m.group(3), 16)
        if size == 0 or name.startswith("_HEADER"):
            continue
        areas[name] = {"start": start, "size": size}
        if start >= RAM_START:
            ram_end = max(ram_end, start + size)
        else:
            rom_end = max(rom_end, start + size)
    gen = Path(a.gen)
    tiles = json.loads((gen / "tiles.json").read_text())
    levels = json.loads((gen / "levels.json").read_text())
    pal = json.loads((Path(a.out).parent / "palette.json").read_text())
    worst_line = 2 + 2 + 2 * max(lv["moths"] for lv in levels["levels"])
    problems = []
    if rom_end > ROM_LIMIT:
        problems.append(f"ROM: code and data end at 0x{rom_end:04X}, past the header at 0x{ROM_LIMIT:04X} "
                        "(a bigger game needs a mapper: -Wm-yo4 -autobank)")
    if ram_end > RAM_LIMIT:
        problems.append(f"RAM: variables end at 0x{ram_end:04X}, past 0x{RAM_LIMIT:04X} (stack space)")
    if tiles["bg"] > tiles["bg_limit"] or tiles["spr"] > tiles["spr_limit"]:
        problems.append(f"tiles: {tiles['bg']}/{tiles['bg_limit']} background, {tiles['spr']}/{tiles['spr_limit']} sprite")
    if pal.get("problems"):
        problems += pal["problems"]
    if worst_line > 8:
        problems.append(f"sprites: up to {worst_line} on one scanline (limit 8)")
    budget = {"target": a.target, "ok": not problems,
              "rom": {"used": rom_end, "size": ROM_LIMIT, "pct": round(100 * rom_end / ROM_LIMIT, 1)},
              "ram": {"used": ram_end - RAM_START, "size": RAM_LIMIT - RAM_START},
              "tiles": {"used": tiles["bg"] + tiles["spr"], "size": tiles["bg_limit"] + tiles["spr_limit"],
                        "bg": tiles["bg"], "spr": tiles["spr"]},
              "palette": {"bg": 16, "spr": 16, "ramps": pal["ramps"], "gg_only_colours": pal["gg_only_colours"]},
              "sprites_per_line_worst": worst_line, "areas": areas, "problems": problems}
    Path(a.out).write_text(json.dumps(budget, indent=1) + "\n")
    for p in problems:
        print(f"budget[{a.target}]: {p}", file=sys.stderr)
    print(f"budget[{a.target}]: ROM {rom_end}/{ROM_LIMIT} bytes ({budget['rom']['pct']}%), RAM "
          f"{ram_end - RAM_START}/{RAM_LIMIT - RAM_START}, tiles {tiles['bg']}+{tiles['spr']}, "
          f"worst sprites/line {worst_line}: {'ok' if not problems else 'OVER'}")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
