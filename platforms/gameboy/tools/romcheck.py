"""Game Boy ROM header checker (read-only).

    python3 tools/romcheck.py ROM --target dmg|gbc [--json]

Checks: size (power of two, >= 32 KiB, matches the header size byte), entry point, boot logo
bitmap, printable title, cartridge type, header checksum (0x14D), global checksum (0x14E-F), and
the CGB flag at 0x143: a dmg target must not set it, a gbc target must be 0x80 (CGB-compatible,
runs on DMG too) or 0xC0 (CGB only). Exit 0 ok, 1 a check failed, 2 usage error.
"""
import argparse
import hashlib
import json
import sys

# The 48-byte boot logo bitmap every cartridge header must carry for the boot ROM to start it.
LOGO = bytes.fromhex(
    "CEED6666CC0D000B03730083000C000D0008111F8889000EDCCC6EE6DDDDD999BBBB67636E0EECCCDDDC999FBBB9333E")
CART_TYPES = {0x00: "ROM ONLY", 0x01: "MBC1", 0x02: "MBC1+RAM", 0x03: "MBC1+RAM+BATTERY",
              0x05: "MBC2", 0x06: "MBC2+BATTERY", 0x0F: "MBC3+TIMER+BATTERY", 0x10: "MBC3+TIMER+RAM+BATTERY",
              0x11: "MBC3", 0x12: "MBC3+RAM", 0x13: "MBC3+RAM+BATTERY", 0x19: "MBC5", 0x1A: "MBC5+RAM",
              0x1B: "MBC5+RAM+BATTERY", 0x1C: "MBC5+RUMBLE", 0x1D: "MBC5+RUMBLE+RAM",
              0x1E: "MBC5+RUMBLE+RAM+BATTERY"}


def check(rom: bytes, target: str):
    checks = []

    def add(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})

    n = len(rom)
    add("size", n >= 0x8000 and n & (n - 1) == 0, f"{n} bytes")
    if n < 0x150:
        return checks, {}
    size_code = rom[0x148]
    add("size_byte", size_code <= 8 and (0x8000 << size_code) == n,
        f"0x148=0x{size_code:02X} says {0x8000 << size_code if size_code <= 8 else '?'} bytes")
    entry = rom[0x100:0x104]
    jumps = (0xC3, 0x18)                         # jp nn / jr e, optionally after a nop
    add("entry", entry[0] in jumps or (entry[0] == 0x00 and entry[1] in jumps), f"0x100: {entry.hex(' ')} (jump to code)")
    add("logo", rom[0x104:0x134] == LOGO, "boot logo bitmap at 0x104-0x133")
    flag = rom[0x143]
    title_end = 0x143 if flag in (0x80, 0xC0) else 0x144
    raw_title = rom[0x134:title_end].rstrip(b"\x00")
    add("title", all(0x20 <= b < 0x7F for b in raw_title) and len(raw_title) > 0, repr(raw_title.decode("latin-1")))
    ct = rom[0x147]
    add("cart_type", ct in CART_TYPES, f"0x147=0x{ct:02X} {CART_TYPES.get(ct, 'unknown')}")
    x = 0
    for b in rom[0x134:0x14D]:
        x = (x - b - 1) & 0xFF
    add("header_checksum", rom[0x14D] == x, f"stored 0x{rom[0x14D]:02X}, computed 0x{x:02X}")
    g = (sum(rom) - rom[0x14E] - rom[0x14F]) & 0xFFFF
    stored = (rom[0x14E] << 8) | rom[0x14F]
    add("global_checksum", stored == g, f"stored 0x{stored:04X}, computed 0x{g:04X}")
    if target == "gbc":
        add("cgb_flag", flag in (0x80, 0xC0),
            f"0x143=0x{flag:02X} ({'CGB-compatible, DMG fallback' if flag == 0x80 else 'CGB only' if flag == 0xC0 else 'not a colour ROM'})")
    else:
        add("cgb_flag", flag not in (0x80, 0xC0), f"0x143=0x{flag:02X} (DMG ROM must not claim CGB)")
    info = {"title": raw_title.decode("latin-1"), "cgb_flag": f"0x{flag:02X}", "cart_type": f"0x{ct:02X}",
            "bytes": n, "sha256": hashlib.sha256(rom).hexdigest()}
    return checks, info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("rom")
    ap.add_argument("--target", choices=("dmg", "gbc"), required=True)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    try:
        rom = open(a.rom, "rb").read()
    except OSError as e:
        print(f"romcheck: {e}", file=sys.stderr)
        return 2
    checks, info = check(rom, a.target)
    ok = all(c["ok"] for c in checks)
    if a.json:
        print(json.dumps({"ok": ok, "target": a.target, "info": info, "checks": checks}, indent=1))
    else:
        for c in checks:
            print(f"{'ok  ' if c['ok'] else 'FAIL'} {c['name']:16s} {c['detail']}")
        print(f"{'ROM OK' if ok else 'ROM FAILED'}: {a.rom} ({a.target}) sha256 {info.get('sha256', '?')}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
