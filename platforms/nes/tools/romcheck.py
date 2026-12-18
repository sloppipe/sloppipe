"""iNES ROM checks for the NES kit (stdlib only).

    python tools/romcheck.py ROM.nes        prints each check, exit 0 if all pass

check(data) -> (checks, info): checks is a list of {"name", "ok", "detail"}; info has the
header facts (mapper, PRG/CHR sizes, mirroring, vectors) plus sha256 and size. The kit's starters
build NROM (mapper 0) with CHR-ROM, so that is what passes here: 16 or 32 KiB PRG, 8 KiB CHR,
no trainer, no four-screen, iNES 1.0 with clean padding bytes, vectors inside PRG.
"""
import hashlib
import sys


def check(data):
    checks = []

    def add(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})

    info = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    if len(data) < 16 or data[:4] != b"NES\x1a":
        add("magic", False, f"first bytes {data[:4]!r}, want b'NES\\x1a'")
        return checks, info
    add("magic", True, "NES<EOF>")
    prg_banks, chr_banks, f6, f7 = data[4], data[5], data[6], data[7]
    nes2 = (f7 & 0x0C) == 0x08
    mapper = (f6 >> 4) | (f7 & 0xF0)
    prg, chr_ = prg_banks * 16384, chr_banks * 8192
    mirroring = "four-screen" if f6 & 0x08 else ("vertical" if f6 & 0x01 else "horizontal")
    info.update({"format": "NES 2.0" if nes2 else "iNES 1.0", "mapper": mapper, "prg_kib": prg // 1024,
                 "chr_kib": chr_ // 1024, "mirroring": mirroring, "battery": bool(f6 & 0x02),
                 "trainer": bool(f6 & 0x04)})
    add("format", not nes2 and data[8:16] == bytes(8),
        f"{info['format']}, bytes 8-15 {'zero' if data[8:16] == bytes(8) else data[8:16].hex()}")
    add("mapper", mapper == 0, f"mapper {mapper} ({'NROM' if mapper == 0 else 'not NROM'})")
    add("prg-size", prg_banks in (1, 2), f"{prg_banks} x 16 KiB PRG ({'NROM-256' if prg_banks == 2 else 'NROM-128' if prg_banks == 1 else 'invalid for NROM'})")
    add("chr-size", chr_banks == 1, f"{chr_banks} x 8 KiB CHR-ROM")
    add("layout", not info["trainer"] and mirroring != "four-screen",
        f"mirroring {mirroring}, trainer {'yes' if info['trainer'] else 'no'}, battery {'yes' if info['battery'] else 'no'}")
    want = 16 + prg + chr_
    add("file-size", len(data) == want, f"{len(data)} bytes, header says {want}")
    if len(data) < want or prg == 0:
        return checks, info
    prg_data = data[16:16 + prg]
    vec = prg_data[-6:]
    nmi, reset, irq = (vec[0] | vec[1] << 8), (vec[2] | vec[3] << 8), (vec[4] | vec[5] << 8)
    info["vectors"] = {"nmi": f"${nmi:04X}", "reset": f"${reset:04X}", "irq": f"${irq:04X}"}
    base = 0x10000 - prg
    in_prg = all(base <= v <= 0xFFFF for v in (nmi, reset, irq))
    first = prg_data[reset - base] if base <= reset <= 0xFFFF else None
    add("vectors", in_prg and first not in (None, 0x00, 0xFF),
        f"NMI ${nmi:04X} RESET ${reset:04X} IRQ ${irq:04X}, first opcode at reset "
        + (f"${first:02X}" if first is not None else "outside PRG"))
    chr_data = data[16 + prg:16 + prg + chr_]
    used = sum(1 for i in range(0, len(chr_data), 16) if any(chr_data[i:i + 16]))
    info["chr_tiles_nonblank"] = used
    add("chr-data", used > 0, f"{used} of {len(chr_data) // 16} CHR tiles have pixels")
    return checks, info


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    checks, info = check(open(sys.argv[1], "rb").read())
    for c in checks:
        print(f"{'ok  ' if c['ok'] else 'FAIL'} {c['name']:10s} {c['detail']}")
    print(f"sha256 {info['sha256']}  {info['bytes']} bytes")
    return 0 if all(c["ok"] for c in checks) else 1


if __name__ == "__main__":
    sys.exit(main())
