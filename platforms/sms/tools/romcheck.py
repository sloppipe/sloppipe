"""Master System / Game Gear ROM header checker (read-only).

    python3 tools/romcheck.py ROM --target sms|gg [--json]

Checks the Sega "TMR SEGA" header at 0x7FF0 (the only place an export SMS BIOS and the GG BIOS
look for a 32 KiB+ ROM): the signature, the region nibble (sms: 4 = SMS export, which the export
BIOS requires; gg: 5/6/7 = GG Japan/export/international), the size nibble against the file size,
and the 16-bit checksum over the range the size code covers (the header itself excluded), which
the export SMS BIOS verifies before it boots a cartridge. Also: file size (multiple of 16 KiB,
at least 32 KiB), a `di`/`jp` at the reset vector, and handlers at the IRQ (0x38) and NMI
(0x66, the SMS pause button) vectors. Exit 0 ok, 1 a check failed, 2 usage error.
"""
import argparse
import hashlib
import json
import sys

HDR = 0x7FF0
# Size nibble -> (bytes the code means, checksum range end). Codes above 32 KiB checksum the
# first 32 KiB minus the header, then the rest up to the size (header at 0x7FF0..0x7FFF skipped).
SIZES = {0xA: 0x2000, 0xB: 0x4000, 0xC: 0x8000, 0xD: 0xC000, 0xE: 0x10000, 0xF: 0x20000,
         0x0: 0x40000, 0x1: 0x80000, 0x2: 0x100000}
REGIONS = {3: "SMS Japan", 4: "SMS export", 5: "GG Japan", 6: "GG export", 7: "GG international"}
WANT_REGION = {"sms": (4,), "gg": (5, 6, 7)}


def sega_checksum(rom: bytes, size: int) -> int:
    """Checksum as the BIOS computes it: bytes 0..0x7FEF, then 0x8000..size-1."""
    total = sum(rom[0:min(size, HDR)])
    if size > 0x8000:
        total += sum(rom[0x8000:size])
    return total & 0xFFFF


def check(rom: bytes, target: str):
    checks = []

    def add(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})

    n = len(rom)
    add("size", n >= 0x8000 and n % 0x4000 == 0, f"{n} bytes")
    if n < 0x8000:
        return checks, {"bytes": n, "sha256": hashlib.sha256(rom).hexdigest()}
    sig = rom[HDR:HDR + 8]
    add("signature", sig == b"TMR SEGA", f"0x7FF0: {sig!r}")
    stored = rom[HDR + 0xA] | (rom[HDR + 0xB] << 8)
    last = rom[HDR + 0xF]
    region, size_code = last >> 4, last & 0xF
    add("region", region in WANT_REGION[target],
        f"0x7FFF high nibble {region} = {REGIONS.get(region, 'unknown')} (want {'/'.join(map(str, WANT_REGION[target]))} "
        f"for {target})")
    size = SIZES.get(size_code)
    add("size_code", size is not None and size <= n and (size == n or size_code == 0xC),
        f"0x7FFF low nibble 0x{size_code:X} = {size or '?'} bytes, file {n}")
    calc = sega_checksum(rom, size or n)
    add("checksum", calc == stored, f"stored 0x{stored:04X}, computed 0x{calc:04X}")
    add("reset_vector", rom[0] in (0xF3, 0xC3), f"0x0000: {rom[0:4].hex(' ')} (di / jp)")
    add("irq_vector", rom[0x38] not in (0x00, 0xFF), f"0x0038: {rom[0x38:0x3B].hex(' ')}")
    add("nmi_vector", rom[0x66] not in (0x00, 0xFF), f"0x0066: {rom[0x66:0x69].hex(' ')} (SMS pause)")
    product = f"{rom[HDR + 0xE] >> 4:X}{rom[HDR + 0xD]:02X}{rom[HDR + 0xC]:02X}"
    info = {"bytes": n, "sha256": hashlib.sha256(rom).hexdigest(), "region": REGIONS.get(region, str(region)),
            "size_code": f"0x{size_code:X}", "checksum": f"0x{stored:04X}", "product": product,
            "version": rom[HDR + 0xE] & 0xF}
    return checks, info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("rom")
    ap.add_argument("--target", required=True, choices=sorted(WANT_REGION))
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    checks, info = check(open(a.rom, "rb").read(), a.target)
    ok = all(c["ok"] for c in checks)
    if a.json:
        print(json.dumps({"ok": ok, "checks": checks, "info": info}, indent=1))
    else:
        for c in checks:
            print(f"{'ok  ' if c['ok'] else 'FAIL'} {c['name']:12s} {c['detail']}")
        print(f"{'PASS' if ok else 'FAIL'} {a.rom} {info.get('bytes')} bytes sha256 {info.get('sha256')}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
