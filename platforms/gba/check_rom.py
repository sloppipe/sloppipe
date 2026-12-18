#!/usr/bin/env python3
"""Validate a GBA ROM header: entry branch, logo, fixed byte, title/code, complement check.

usage: check_rom.py ROM.gba [--game-mk game.mk]   -> prints `check_rom: PASS ...`, exit 0; else exit 1.
The logo is checked by SHA-256 (the bytes gbafix writes), so the kit does not carry the bitmap.
"""
import hashlib
import re
import sys

LOGO_SHA256 = "08a0153cfd6b0ea54b938f7d209933fa849da0d56f5a34c481060c9ff2fad818"  # header 0x04-0x9F


def main(argv):
    if not argv:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    path, mk = argv[0], None
    if "--game-mk" in argv:
        mk = argv[argv.index("--game-mk") + 1]
    data = open(path, "rb").read()
    errs = []
    if len(data) < 0xC0 or len(data) > 32 * 1024 * 1024:
        errs.append("size %d is outside 192 bytes .. 32 MiB" % len(data))
        data = data.ljust(0xC0, b"\0")
    if data[3] != 0xEA:
        errs.append("0x00 is not an ARM branch (byte 3 = %02X, want EA)" % data[3])
    if hashlib.sha256(data[4:0xA0]).hexdigest() != LOGO_SHA256:
        errs.append("logo bytes 0x04-0x9F do not match (ROM would not boot on hardware)")
    if data[0xB2] != 0x96:
        errs.append("fixed byte 0xB2 is %02X, want 96" % data[0xB2])
    chk = (-(sum(data[0xA0:0xBD]) + 0x19)) & 0xFF
    if data[0xBD] != chk:
        errs.append("complement check 0xBD is %02X, want %02X" % (data[0xBD], chk))
    title = data[0xA0:0xAC].rstrip(b"\0").decode("ascii", "replace")
    code = data[0xAC:0xB0].decode("ascii", "replace")
    if not re.fullmatch(r"[A-Z0-9 ]{0,12}", title):
        errs.append("title %r has characters outside A-Z 0-9 space" % title)
    if not re.fullmatch(r"[A-Z0-9]{4}", code):
        errs.append("game code %r is not 4 chars A-Z 0-9" % code)
    if mk:
        txt = open(mk).read()
        want_t = re.search(r"^ROMTITLE\s*:=\s*(.*?)\s*$", txt, re.M)
        want_c = re.search(r"^ROMCODE\s*:=\s*(.*?)\s*$", txt, re.M)
        if want_t and want_t.group(1) != title:
            errs.append("title %r differs from game.mk %r" % (title, want_t.group(1)))
        if want_c and want_c.group(1) != code:
            errs.append("code %r differs from game.mk %r" % (code, want_c.group(1)))
    if errs:
        for e in errs:
            print("check_rom: FAIL %s" % e)
        return 1
    print("check_rom: PASS %s: %d bytes, title %r, code %s, logo ok, complement %02X ok, sha256 %s"
          % (path, len(data), title, code, chk, hashlib.sha256(data).hexdigest()))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
