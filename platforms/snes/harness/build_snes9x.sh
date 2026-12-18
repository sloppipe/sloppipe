#!/usr/bin/env bash
# Build the Snes9x libretro core (second, independent SNES emulator) from a pinned, checksummed
# upstream commit tarball into .cache/kits/snes/snes9x-<commit>/ (idempotent: a stamp marks a
# finished build). Needs: curl, tar, host g++ and make.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
C="$ROOT/.cache/kits/snes"
PIN=e466fef5b122825090097eb78370638d554fd492   # snes9xgit/snes9x master, 2026-12-13 (after 1.63)
SHA=1f88313e7c79b983ec8e59588e8b852dea3997dad54de70f9a283ac55d4d3542   # GitHub commit tarball
URL="https://github.com/snes9xgit/snes9x/archive/$PIN.tar.gz"
SRC="$C/snes9x-$PIN"; SO="$SRC/libretro/snes9x_libretro.so"; STAMP="$SRC/.built-$SHA"
[ -f "$SO" ] && [ -f "$STAMP" ] && exit 0
mkdir -p "$C/dl"
TGZ="$C/dl/snes9x-$PIN.tar.gz"
if [ ! -f "$TGZ" ] || ! echo "$SHA  $TGZ" | sha256sum -c --quiet - 2>/dev/null; then
  curl -fsSL -o "$TGZ.part" "$URL"
  mv -f "$TGZ.part" "$TGZ"
fi
echo "$SHA  $TGZ" | sha256sum -c --quiet - || { echo "build_snes9x: checksum mismatch for $TGZ" >&2; exit 1; }
rm -rf "$SRC"
tar -xzf "$TGZ" -C "$C"
make -C "$SRC/libretro" -j"$(nproc 2>/dev/null || echo 4)" >&2
[ -f "$SO" ] || { echo "build_snes9x: core build failed" >&2; exit 1; }
touch "$STAMP"
