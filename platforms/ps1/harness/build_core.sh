#!/usr/bin/env bash
# Build the PCSX ReARMed libretro core from a pinned, checksummed source tarball into
# .cache/kits/ps1/pcsx_rearmed-<PIN>/ (idempotent: a stamp file marks a finished build).
# Needs: curl, tar, make, gcc. Software GPU (gpu_neon C path on x86-64), HLE BIOS built in.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
C="$ROOT/.cache/kits/ps1"
PIN=e18c57469424764a191275868fa292da5899cb42   # libretro/pcsx_rearmed master, 2026-12-14 (core reports r26 cdfacc6)
SHA=cab06e724c17d0b5122dcfa735d548f92fc5debc17a3a726ab792b8572024aff   # GitHub commit tarball
URL="https://github.com/libretro/pcsx_rearmed/archive/$PIN.tar.gz"
SRC="$C/pcsx_rearmed-$PIN"; SO="$SRC/pcsx_rearmed_libretro.so"; STAMP="$SRC/.built-$SHA"
[ -f "$SO" ] && [ -f "$STAMP" ] && exit 0
mkdir -p "$C/dl"
TGZ="$C/dl/pcsx_rearmed-$PIN.tar.gz"
if [ ! -f "$TGZ" ] || ! echo "$SHA  $TGZ" | sha256sum -c --quiet - 2>/dev/null; then
  curl -fsSL -o "$TGZ.part" "$URL"
  mv -f "$TGZ.part" "$TGZ"
fi
echo "$SHA  $TGZ" | sha256sum -c --quiet - || { echo "build_core: checksum mismatch for $TGZ" >&2; exit 1; }
rm -rf "$SRC"
tar -xzf "$TGZ" -C "$C"
make -C "$SRC" -f Makefile.libretro -j"$(nproc 2>/dev/null || echo 4)" >&2
[ -f "$SO" ] || { echo "build_core: core build failed" >&2; exit 1; }
touch "$STAMP"
