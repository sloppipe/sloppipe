#!/usr/bin/env python3
"""Validate a PS-X EXE built by the PS1 kit. Prints `check_exe: PASS ...` or `check_exe: FAIL ...`.

usage: check_exe.py <game.exe> [--magic GTPS1DBG]
Checks: 2048-byte header with "PS-X EXE" magic; text segment address/size inside KSEG0 main RAM
(0x80010000-0x801FFFFF, after the BIOS/kernel area); text size = file size - 2048 and a multiple of
2048; entry point (pc0) inside the text segment; the read-only test debug-block magic present in the
image (so the harness can observe the game). Exit 0 pass, 1 fail, 2 usage.
"""
import struct
import sys


def main():
    a = sys.argv[1:]
    if not a or len(a) not in (1, 3) or (len(a) == 3 and a[1] != "--magic"):
        print(__doc__, file=sys.stderr)
        return 2
    magic = (a[2] if len(a) == 3 else "GTPS1DBG").encode()
    try:
        data = open(a[0], "rb").read()
    except OSError as e:
        print("check_exe: FAIL cannot read: %s" % e)
        return 1
    errs = []
    if len(data) < 2048 + 2048:
        errs.append("file too small (%d bytes)" % len(data))
        data += bytes(4096)
    if data[:8] != b"PS-X EXE":
        errs.append("magic %r, want 'PS-X EXE'" % data[:8])
    pc0, gp0, t_addr, t_size = struct.unpack_from("<IIII", data, 0x10)
    if t_size != len(data) - 2048:
        errs.append("text size 0x%x != file size - 2048 (0x%x)" % (t_size, len(data) - 2048))
    if t_size % 2048:
        errs.append("text size 0x%x not a multiple of 2048" % t_size)
    if not (0x80010000 <= t_addr and t_addr + t_size <= 0x80200000):
        errs.append("text 0x%08x+0x%x outside 0x80010000-0x801FFFFF" % (t_addr, t_size))
    if not (t_addr <= pc0 < t_addr + t_size):
        errs.append("entry 0x%08x outside text" % pc0)
    if data.find(magic, 2048) < 0:
        errs.append("debug-block magic %s not in the image" % magic.decode())
    if errs:
        print("check_exe: FAIL " + "; ".join(errs))
        return 1
    print("check_exe: PASS entry 0x%08x, text 0x%08x + %d bytes (%d KiB of 2 MiB RAM), gp 0x%08x"
          % (pc0, t_addr, t_size, t_size // 1024, gp0))
    return 0


if __name__ == "__main__":
    sys.exit(main())
