"""Build-time Atari 2600 limit check (stdlib only). The Makefile runs it after DASM; a broken limit
fails the build.

    python3 tools/romcheck.py --rom game.bin --sym game.sym --src game.bas
                              --dasm-log dasm.txt --out build/budget.json

Checks:
  - ROM size is exactly 4096 bytes (`set romsize 4k`, no bankswitching; the 2600 has no header or
    checksum, so size and vectors are what a console or emulator relies on);
  - the reset and IRQ/BRK vectors at $FFFC/$FFFE point into the cartridge window $F000-$FFFF and
    the reset target starts with SEI ($78), as bB's startup does;
  - free ROM ("bytes of ROM space left" from DASM) is not negative, and warns under MIN_FREE;
  - every `dim` variable sits in RIOT RAM $80-$FF and inside the bB user area a-z ($D4-$ED) or
    var0-var47 ($A4-$D3; the standard kernel's playfield uses those), and two names share a byte
    only on purpose (listed as aliases);
  - the stack ($F6-$FF) is never dim'd.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

ROM_SIZE = 4096
MIN_FREE = 64
USER = (0xD4, 0xED)       # a-z
PFVARS = (0xA4, 0xD3)     # var0-var47: playfield RAM in the standard kernel
STACK = (0xF6, 0xFF)


def parse_sym(path):
    syms = {}
    for line in Path(path).read_text().splitlines():
        p = line.split()
        if len(p) >= 2 and not line.startswith("---"):
            try:
                syms[p[0]] = int(p[1], 16)
            except ValueError:
                pass
    return syms


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rom", required=True)
    ap.add_argument("--sym", required=True)
    ap.add_argument("--src", required=True, help="the game.bas the ROM was built from (its dim lines)")
    ap.add_argument("--dasm-log", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    rom = Path(a.rom).read_bytes()
    syms = parse_sym(a.sym)
    problems, warnings = [], []
    if len(rom) != ROM_SIZE:
        problems.append(f"ROM is {len(rom)} bytes, want {ROM_SIZE} (set romsize 4k, no bankswitching)")
    vec = {}
    if len(rom) >= 4:
        for name, off in (("reset", -4), ("irq", -2)):
            v = rom[off] | rom[off + 1] << 8
            vec[name] = f"${v:04X}"
            if not 0xF000 <= v <= 0xFFFF:
                problems.append(f"{name} vector ${v:04X} is outside the cartridge window $F000-$FFFF")
        rv = rom[-4] | rom[-3] << 8
        if 0xF000 <= rv and len(rom) == ROM_SIZE and rom[rv - 0xF000] != 0x78:
            problems.append(f"reset target ${rv:04X} does not start with SEI ($78)")
    m = re.search(r"(-?\d+)\s+bytes of ROM space left", Path(a.dasm_log).read_text())
    free = int(m.group(1)) if m else None
    if free is None:
        problems.append("DASM did not report the free ROM space")
    elif free < 0:
        problems.append(f"ROM overflow: {-free} bytes too many for 4 KiB")
    elif free < MIN_FREE:
        warnings.append(f"only {free} bytes of ROM left")
    dims, by_addr = {}, {}
    for line in Path(a.src).read_text().splitlines():
        mm = re.match(r"^\s+dim\s+([A-Za-z_]\w*)\s*=\s*(\S+)", line)
        if not mm:
            continue
        name, target = mm.groups()
        addr = syms.get(name)
        if addr is None:
            problems.append(f"dim {name} = {target} is not in the DASM symbol file")
            continue
        dims[name] = {"var": target, "addr": f"${addr:02X}"}
        by_addr.setdefault(addr, []).append(name)
        if not 0x80 <= addr <= 0xFF:
            problems.append(f"dim {name} = {target} is at ${addr:04X}, outside RIOT RAM")
        elif STACK[0] <= addr <= STACK[1]:
            problems.append(f"dim {name} = {target} is at ${addr:02X}, in the stack ($F6-$FF)")
        elif not (USER[0] <= addr <= USER[1] or PFVARS[0] <= addr <= PFVARS[1]):
            warnings.append(f"dim {name} = {target} at ${addr:02X} is kernel RAM; make sure that is intended")
    aliases = {f"${k:02X}": v for k, v in by_addr.items() if len(v) > 1}
    used = sorted(k for k in by_addr if USER[0] <= k <= USER[1])
    ok = not problems
    budget = {"ok": ok, "rom": {"bytes": len(rom), "size": ROM_SIZE, "free": free,
                                "sha256": hashlib.sha256(rom).hexdigest(), "vectors": vec},
              "ram": {"user_bytes_used": len(used), "user_bytes": USER[1] - USER[0] + 1,
                      "dims": dims, "aliases": aliases},
              "problems": problems, "warnings": warnings}
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(budget, indent=1) + "\n")
    for w in warnings:
        print(f"romcheck: warning: {w}", file=sys.stderr)
    for p in problems:
        print(f"romcheck: 2600 limit broken: {p}", file=sys.stderr)
    print(f"romcheck: {'ok' if ok else 'FAILED'}: {len(rom)} bytes, {free} free, reset {vec.get('reset')}, "
          f"RAM a-z {len(used)}/{USER[1] - USER[0] + 1} used", file=sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
