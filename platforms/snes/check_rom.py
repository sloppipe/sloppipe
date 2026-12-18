#!/usr/bin/env python3
"""Validate a SNES ROM header: mapping, size, checksum + complement, vectors, title.

usage: check_rom.py ROM.sfc [--game-mk game.mk]   -> prints `check_rom: PASS ...`, exit 0; else exit 1.

The internal header sits at $7FC0 (LoROM) or $FFC0 (HiROM) in the file (no 512-byte copier header).
Checked: no copier header (size is a multiple of 32 KiB), the map-mode byte agrees with where the
header was found (LoROM $20/$30, HiROM $21/$31), the ROM-size byte covers the file
(1 KiB << n >= size), checksum = 16-bit sum of every byte (SNES rule: a size that is not a power of
two mirrors its last part up to the next power of two), complement = checksum XOR $FFFF, the
emulation-mode RESET and native NMI vectors point into ROM ($8000-$FFFF), title is printable ASCII
and, with --game-mk, equals ROMTITLE and the mapping equals the game's HIROM/FASTROM setting.
"""
import hashlib
import re
import sys

MODES = {0x20: ("LoROM", False), 0x30: ("LoROM", True), 0x21: ("HiROM", False), 0x31: ("HiROM", True)}


def snes_checksum(data):
    n = len(data)
    size = 1
    while size < n:
        size <<= 1
    if size == n:
        return sum(data) & 0xFFFF
    # Not a power of two: the largest power-of-two part, plus the rest mirrored to fill the gap.
    base = 1
    while base * 2 <= n:
        base *= 2
    rest = data[base:]
    reps = (size - base) // len(rest)
    return (sum(data[:base]) + sum(rest) * reps) & 0xFFFF


def header_score(data, off):
    """How plausible a header at `off` is (higher is better)."""
    if off + 0x40 > len(data):
        return -1
    h = data[off:off + 0x40]
    score = 0
    mode = h[0x15]
    if mode in MODES and (MODES[mode][0] == "HiROM") == (off == 0xFFC0):
        score += 4
    if (h[0x1C] | (h[0x1D] << 8)) ^ (h[0x1E] | (h[0x1F] << 8)) == 0xFFFF:
        score += 4
    if all(0x20 <= b < 0x7F for b in h[:21]):
        score += 2
    reset = h[0x3C] | (h[0x3D] << 8)
    if reset >= 0x8000:
        score += 2
    return score


def main(argv):
    if not argv:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    path, mk = argv[0], None
    if "--game-mk" in argv:
        mk = argv[argv.index("--game-mk") + 1]
    data = open(path, "rb").read()
    errs = []
    if len(data) < 0x8000:
        print("check_rom: FAIL %s is %d bytes, smaller than one 32 KiB bank" % (path, len(data)))
        return 1
    if len(data) % 0x8000:
        errs.append("size %d is not a multiple of 32 KiB (copier header or truncated ROM)" % len(data))
    if len(data) > 0x600000:
        errs.append("size %d exceeds 6 MiB" % len(data))
    off = max((0x7FC0, 0xFFC0), key=lambda o: header_score(data, o))
    h = data[off:off + 0x40]
    mode = h[0x15]
    mapping, fast = MODES.get(mode, ("unknown", False))
    if mode not in MODES:
        errs.append("map mode byte $%02X at $%04X is not LoROM/HiROM ($20/$30/$21/$31)" % (mode, off + 0x15))
    elif (mapping == "HiROM") != (off == 0xFFC0):
        errs.append("map mode %s does not match header location $%04X" % (mapping, off))
    size_kib = 1 << h[0x17] if h[0x17] < 16 else 0
    if size_kib * 1024 < len(data):
        errs.append("ROM size byte $%02X (%d KiB) is smaller than the file (%d KiB)" % (h[0x17], size_kib, len(data) // 1024))
    elif size_kib * 1024 >= 2 * len(data):
        errs.append("ROM size byte $%02X (%d KiB) is more than twice the file (%d KiB)" % (h[0x17], size_kib, len(data) // 1024))
    comp = h[0x1C] | (h[0x1D] << 8)
    chk = h[0x1E] | (h[0x1F] << 8)
    want = snes_checksum(data)
    if chk != want:
        errs.append("checksum $%04X at $%04X, computed $%04X" % (chk, off + 0x1E, want))
    if comp ^ chk != 0xFFFF:
        errs.append("complement $%04X is not checksum $%04X XOR $FFFF" % (comp, chk))
    reset = h[0x3C] | (h[0x3D] << 8)
    nmi = h[0x2A] | (h[0x2B] << 8)
    if reset < 0x8000:
        errs.append("emulation RESET vector $%04X is not in ROM ($8000-$FFFF)" % reset)
    if nmi < 0x8000:
        errs.append("native NMI vector $%04X is not in ROM ($8000-$FFFF)" % nmi)
    title_raw = h[:21]
    title = title_raw.decode("ascii", "replace").rstrip(" \0")
    if not all(0x20 <= b < 0x7F for b in title_raw.rstrip(b"\0")):
        errs.append("title bytes %r are not printable ASCII" % title_raw)
    if mk:
        txt = open(mk).read()
        want_t = re.search(r"^ROMTITLE\s*:?=\s*(.*?)\s*$", txt, re.M)
        if want_t and want_t.group(1).strip() != title:
            errs.append("title %r differs from game.mk ROMTITLE %r" % (title, want_t.group(1).strip()))
        want_hi = bool(re.search(r"^export\s+HIROM\s*:?=\s*1\s*$", txt, re.M))
        want_fast = bool(re.search(r"^export\s+FASTROM\s*:?=\s*1\s*$", txt, re.M))
        if mode in MODES and ((mapping == "HiROM") != want_hi or fast != want_fast):
            errs.append("mapping %s%s differs from game.mk (HIROM=%d FASTROM=%d)"
                        % (mapping, " FastROM" if fast else "", want_hi, want_fast))
    if errs:
        for e in errs:
            print("check_rom: FAIL %s" % e)
        return 1
    print("check_rom: PASS %s: %d bytes, %s %s, header $%04X, title %r, size byte $%02X (%d KiB), "
          "checksum $%04X complement $%04X ok, RESET $%04X NMI $%04X, sha256 %s"
          % (path, len(data), mapping, "FastROM" if fast else "SlowROM", off, title, h[0x17], size_kib,
             chk, comp, reset, nmi, hashlib.sha256(data).hexdigest()))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
