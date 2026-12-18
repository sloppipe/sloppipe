#!/usr/bin/env bash
# Build the Genesis Plus GX libretro core at a pinned commit into .cache/gpgx (idempotent).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"   # repo root: cores live in its .cache/
PIN=51348f65738b0c75f4b8b4488fbc67645e3769af   # libretro/Genesis-Plus-GX
DIR="$ROOT/.cache/gpgx"
SO="$DIR/genesis_plus_gx_libretro.so"
STAMP="$DIR/.built-$PIN"
[ -f "$SO" ] && [ -f "$STAMP" ] && exit 0
mkdir -p "$ROOT/.cache"
if [ ! -d "$DIR/.git" ]; then
  git clone https://github.com/libretro/Genesis-Plus-GX "$DIR"
fi
git -C "$DIR" cat-file -e "$PIN^{commit}" 2>/dev/null || git -C "$DIR" fetch origin
git -C "$DIR" checkout -q "$PIN"
make -C "$DIR" -f Makefile.libretro clean >/dev/null 2>&1 || true
make -C "$DIR" -f Makefile.libretro -j"$(nproc 2>/dev/null || echo 4)" HAVE_CHD=0 >&2
[ -f "$SO" ] || { echo "core build failed" >&2; exit 1; }
touch "$STAMP"
