#!/usr/bin/env bash
# Build the bsnes libretro core (primary, accuracy-oriented SNES emulator) from a pinned,
# checksummed commit tarball into .cache/kits/snes/bsnes-<commit>/ (idempotent: a stamp marks a
# finished build). Needs: curl, tar, patch, host g++ (C++17) and make. No BIOS or firmware is involved.
# bsnes-wram-export.patch (next to this script) makes retro_get_memory_data export work RAM so the
# harness can read the debug block; it changes nothing else.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
C="$ROOT/.cache/kits/snes"
PIN=63ee22f7af8f5d1ada295c2c98fd7bf261fa62a7   # libretro/bsnes master, 2026-09-04 (bsnes v115 lineage)
SHA=63ceded7a53e8bc5d9088f503330a79c5740b83525ffebabd6c3e2ec174b7c8b   # GitHub commit tarball
URL="https://github.com/libretro/bsnes/archive/$PIN.tar.gz"
HERE="$(cd "$(dirname "$0")" && pwd)"
PATCH="$HERE/bsnes-wram-export.patch"
PSHA="$(sha256sum "$PATCH" | cut -c1-16)"
SRC="$C/bsnes-$PIN"; SO="$SRC/bsnes/out/bsnes_libretro.so"; STAMP="$SRC/.built-$SHA-patch-$PSHA"
[ -f "$SO" ] && [ -f "$STAMP" ] && exit 0
mkdir -p "$C/dl"
TGZ="$C/dl/bsnes-$PIN.tar.gz"
if [ ! -f "$TGZ" ] || ! echo "$SHA  $TGZ" | sha256sum -c --quiet - 2>/dev/null; then
  curl -fsSL -o "$TGZ.part" "$URL"
  mv -f "$TGZ.part" "$TGZ"
fi
echo "$SHA  $TGZ" | sha256sum -c --quiet - || { echo "build_bsnes: checksum mismatch for $TGZ" >&2; exit 1; }
rm -rf "$SRC"
tar -xzf "$TGZ" -C "$C"
patch -d "$SRC" -p1 --no-backup-if-mismatch < "$PATCH" >&2
make -C "$SRC/bsnes" target=libretro binary=library build=performance local=false \
  -j"$(nproc 2>/dev/null || echo 4)" >&2
[ -f "$SO" ] || { echo "build_bsnes: core build failed" >&2; exit 1; }
touch "$STAMP"
