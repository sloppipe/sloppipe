#!/usr/bin/env bash
# Build the PicoDrive libretro core at a pinned commit into .cache/picodrive (idempotent).
# Second-emulator cross-check for the Genesis ROM; see platforms/genesis/docs/EMULATORS.md.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"   # repo root: cores live in its .cache/
PIN=dbdec263599e9aed2a845899ee7e2c32ee74ef0c   # libretro/picodrive (2026-12-16)
DIR="$ROOT/.cache/picodrive"
SO="$DIR/picodrive_libretro.so"
STAMP="$DIR/.built-$PIN"
[ -f "$SO" ] && [ -f "$STAMP" ] && exit 0
mkdir -p "$ROOT/.cache"
if [ ! -d "$DIR/.git" ]; then
  git clone --recursive https://github.com/libretro/picodrive "$DIR"
fi
git -C "$DIR" cat-file -e "$PIN^{commit}" 2>/dev/null || git -C "$DIR" fetch origin
git -C "$DIR" checkout -q "$PIN"
git -C "$DIR" submodule update --init --recursive -q
make -C "$DIR" -f Makefile.libretro clean >/dev/null 2>&1 || true
make -C "$DIR" -f Makefile.libretro -j"$(nproc 2>/dev/null || echo 4)" >&2
[ -f "$SO" ] || { echo "core build failed" >&2; exit 1; }
touch "$STAMP"
