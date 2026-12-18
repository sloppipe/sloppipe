#!/usr/bin/env bash
# Build OpenBIOS (MIT, from PCSX-Redux's nugget repo) with the kit's PSn00bSDK GCC and install it as
# .cache/kits/ps1/harness/sys-openbios/openbios.bin, the second BIOS the tests boot with.
# Needs the SDK (run after the SDK step of `kit setup`), curl, tar, make. Idempotent via a stamp.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
C="$ROOT/.cache/kits/ps1"
PIN=2283d153e668ccef7c09879023e24c9f50a8cf70   # pcsx-redux/nugget main, 2026-12-17
SHA=070c632bd1571a73625b90c376f41cd65374045aa56a9d4a14793adff4a36c31   # GitHub commit tarball
URL="https://github.com/pcsx-redux/nugget/archive/$PIN.tar.gz"
SDKBIN="$C/sdk/PSn00bSDK-0.24-Linux/bin"
SRC="$C/nugget-src/nugget-$PIN"; OUT="$C/harness/sys-openbios/openbios.bin"; STAMP="$C/harness/sys-openbios/.built-$SHA"
[ -f "$OUT" ] && [ -f "$STAMP" ] && exit 0
[ -x "$SDKBIN/mipsel-none-elf-gcc" ] || { echo "build_openbios: PSn00bSDK GCC missing; run ./gametime setup --kit ps1" >&2; exit 4; }
mkdir -p "$C/dl"
TGZ="$C/dl/nugget-$PIN.tar.gz"
if [ ! -f "$TGZ" ] || ! echo "$SHA  $TGZ" | sha256sum -c --quiet - 2>/dev/null; then
  curl -fsSL -o "$TGZ.part" "$URL"
  mv -f "$TGZ.part" "$TGZ"
fi
echo "$SHA  $TGZ" | sha256sum -c --quiet - || { echo "build_openbios: checksum mismatch for $TGZ" >&2; exit 1; }
rm -rf "$SRC"; mkdir -p "$C/nugget-src"
tar -xzf "$TGZ" -C "$C/nugget-src"
# OPENBIOS_SHELL=shell: the plain C boot shell (the default psyqo shell needs C++20 extras).
PATH="$SDKBIN:$PATH" make -C "$SRC/openbios" -j"$(nproc 2>/dev/null || echo 4)" PREFIX=mipsel-none-elf OPENBIOS_SHELL=shell >&2
[ "$(stat -c %s "$SRC/openbios/openbios.bin")" = 524288 ] || { echo "build_openbios: openbios.bin missing or not 512 KiB" >&2; exit 1; }
mkdir -p "$(dirname "$OUT")"
cp -f "$SRC/openbios/openbios.bin" "$OUT.tmp" && mv -f "$OUT.tmp" "$OUT"
touch "$STAMP"
