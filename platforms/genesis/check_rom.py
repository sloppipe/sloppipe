#!/usr/bin/env python3
"""Check a Genesis ROM: header fields, checksum, vectors. Exit 1 on any failure.

usage: check_rom.py [--fix] [--title TITLE | --game GAME_DIR] ROM
--title (or TITLE= in GAME_DIR/game.conf) is the expected domestic and overseas title; without
either, the title only has to be non-blank.
--fix rewrites the ROM-end header field and the standard additive checksum (sum of
16-bit big-endian words from 0x200, mod 65536) at 0x18E. SGDK 2.11's sizebnd writes
an XOR-based checksum instead, which is not the standard one, so build.sh runs --fix.
"""
import os
import re
import shlex
import struct
import sys

TITLE = None


def conf_value(game, key):
    """Read KEY=value from GAME_DIR/game.conf (the shell-sourced per-game settings)."""
    path = os.path.join(game, "game.conf")
    for line in open(path):
        m = re.match(r"\s*%s=(.*)$" % key, line)
        if m:
            vals = shlex.split(m.group(1), comments=True)
            return vals[0] if vals else ""
    return None


def checksum(d):
    c = 0
    for (w,) in struct.iter_unpack(">H", d[0x200:]):
        c = (c + w) & 0xFFFF
    return c


def fix(path):
    d = bytearray(open(path, "rb").read())
    d[0x1A4:0x1A8] = struct.pack(">I", len(d) - 1)
    d[0x18E:0x190] = struct.pack(">H", checksum(d))
    open(path, "wb").write(d)


def main(path):
    d = open(path, "rb").read()
    errs = []
    if len(d) < 0x200 or len(d) % 2:
        sys.exit("FAIL: bad size %d" % len(d))
    f = lambda a, n: d[a:a + n].decode("ascii", "replace")
    print("size       :", len(d), "bytes (%d KiB)" % (len(d) // 1024))
    print("console    :", repr(f(0x100, 16)))
    print("copyright  :", repr(f(0x110, 16)))
    print("title_local:", repr(f(0x120, 48).rstrip()))
    print("title_int  :", repr(f(0x150, 48).rstrip()))
    print("serial     :", repr(f(0x180, 14)))
    print("io support :", repr(f(0x190, 16).rstrip()))
    print("region     :", repr(f(0x1F0, 16).rstrip()))
    if not f(0x100, 16).startswith("SEGA"):
        errs.append("console field must start with SEGA")
    for a in (0x120, 0x150):
        if TITLE is not None and f(a, 48).rstrip() != TITLE:
            errs.append("title at 0x%X is not %r" % (a, TITLE))
        elif not f(a, 48).strip():
            errs.append("title at 0x%X is blank" % a)
    if set(f(0x1F0, 16).rstrip()) != set("JUE"):
        errs.append("region is not JUE")
    stored = struct.unpack(">H", d[0x18E:0x190])[0]
    calc = checksum(d)
    print("checksum   : stored 0x%04X computed 0x%04X" % (stored, calc))
    if stored != calc:
        errs.append("checksum mismatch")
    rom_start, rom_end = struct.unpack(">II", d[0x1A0:0x1A8])
    ram_start, ram_end = struct.unpack(">II", d[0x1A8:0x1B0])
    print("rom range  : 0x%X-0x%X (file %d)" % (rom_start, rom_end, len(d)))
    print("ram range  : 0x%X-0x%X" % (ram_start, ram_end))
    if rom_start != 0 or rom_end != len(d) - 1:
        errs.append("rom end 0x%X does not match file size-1 0x%X" % (rom_end, len(d) - 1))
    if f(0x1B0, 2) == "RA":
        errs.append("SRAM signature present (no save RAM wanted)")
    vec = struct.unpack(">64I", d[:256])
    print("vectors    : SP=0x%08X reset=0x%08X vblank=0x%08X hblank=0x%08X"
          % (vec[0], vec[1], vec[30], vec[28]))
    # SGDK links with RAM at 0xE0FF0000 (68000 ignores the top byte): mask to 24 bits.
    vec = [v & 0xFFFFFF for v in vec]
    if not (vec[0] == 0 or 0xE00000 <= vec[0] <= 0xFFFFFF):  # 0x01000000 wraps to 0
        errs.append("initial SP not in work RAM")
    for i, v in enumerate(vec[1:], 1):
        if 0xE00000 <= v <= 0xFFFFFF:
            continue  # handler in RAM (e.g. HInt jump slot)
        if v >= len(d):
            errs.append("vector %d -> 0x%X outside ROM" % (i, v))
        if v & 1:
            errs.append("vector %d -> 0x%X odd" % (i, v))
    if f(0x100, 4) != "SEGA":
        errs.append("no SEGA at 0x100")
    if errs:
        print("FAIL:\n  " + "\n  ".join(errs))
        sys.exit(1)
    print("OK")


if __name__ == "__main__":
    args = sys.argv[1:]
    do_fix = "--fix" in args
    if do_fix:
        args.remove("--fix")
    for opt in ("--title", "--game"):
        if opt in args:
            i = args.index(opt)
            if i + 1 >= len(args):
                sys.exit("check_rom.py: %s needs a value" % opt)
            v = args[i + 1]
            del args[i:i + 2]
            TITLE = v if opt == "--title" else conf_value(v, "TITLE")
    if len(args) != 1:
        sys.exit("usage: check_rom.py [--fix] [--title TITLE | --game GAME_DIR] ROM")
    if do_fix:
        fix(args[0])
    main(args[0])
