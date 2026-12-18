#!/usr/bin/env bash
# Build the gpSP libretro core (second, independent GBA emulator) from a pinned, checksummed commit
# tarball into .cache/kits/gba/gpsp-<commit>/ (idempotent: a stamp file marks a finished build).
# gpSP ships an open-source replacement BIOS (bios/open_gba_bios.bin, built in); no BIOS file is used.
# Needs: curl, tar, host gcc/g++ and make.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
C="$ROOT/.cache/kits/gba"
PIN=6d362f608b1ea758062c8a0720f921946229ecf6   # libretro/gpsp master, 2026 (gpSP v1.1.0)
SHA=d2490f62f170bc2e5bf6861fd2a93ae8a335a6adc34766a626736caabfc6bf74   # GitHub commit tarball
URL="https://github.com/libretro/gpsp/archive/$PIN.tar.gz"
SRC="$C/gpsp-$PIN"; SO="$SRC/gpsp_libretro.so"; STAMP="$SRC/.built-$SHA"
[ -f "$SO" ] && [ -f "$STAMP" ] && exit 0
mkdir -p "$C/dl"
TGZ="$C/dl/gpsp-$PIN.tar.gz"
if [ ! -f "$TGZ" ] || ! echo "$SHA  $TGZ" | sha256sum -c --quiet - 2>/dev/null; then
  curl -fsSL -o "$TGZ.part" "$URL"
  mv -f "$TGZ.part" "$TGZ"
fi
echo "$SHA  $TGZ" | sha256sum -c --quiet - || { echo "build_gpsp: checksum mismatch for $TGZ" >&2; exit 1; }
rm -rf "$SRC"
tar -xzf "$TGZ" -C "$C"
make -C "$SRC" -j"$(nproc 2>/dev/null || echo 4)" >&2
[ -f "$SO" ] || { echo "build_gpsp: core build failed" >&2; exit 1; }
touch "$STAMP"
