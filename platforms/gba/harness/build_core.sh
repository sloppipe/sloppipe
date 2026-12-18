#!/usr/bin/env bash
# Build the mGBA libretro core from a pinned, checksummed release tarball into
# .cache/kits/gba/build-mgba (idempotent: a stamp file marks a finished build).
# Needs: curl, tar, gcc/g++, and cmake + ninja from the kit venv (.cache/kits/gba/venv, made by setup).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
C="$ROOT/.cache/kits/gba"
VER=0.10.5   # mgba-emu/mgba release tag (commit 26b7884bc25a5933960f3cdcd98bac1ae14d42e2)
SHA=91d6fbd32abcbdf030d58d3f562de25ebbc9d56040d513ff8e5c19bee9dacf14   # GitHub tag tarball
URL="https://github.com/mgba-emu/mgba/archive/refs/tags/$VER.tar.gz"
SRC="$C/mgba-$VER"; BLD="$C/build-mgba"; SO="$BLD/mgba_libretro.so"; STAMP="$BLD/.built-$VER-$SHA"
[ -f "$SO" ] && [ -f "$STAMP" ] && exit 0
export PATH="$C/venv/bin:$PATH"
command -v cmake >/dev/null && command -v ninja >/dev/null || { echo "build_core: cmake/ninja missing; run ./gametime setup --kit gba" >&2; exit 4; }
mkdir -p "$C/dl"
TGZ="$C/dl/mgba-$VER.tar.gz"
if [ ! -f "$TGZ" ] || ! echo "$SHA  $TGZ" | sha256sum -c --quiet - 2>/dev/null; then
  curl -fsSL -o "$TGZ.part" "$URL"
  mv -f "$TGZ.part" "$TGZ"
fi
echo "$SHA  $TGZ" | sha256sum -c --quiet - || { echo "build_core: checksum mismatch for $TGZ" >&2; exit 1; }
rm -rf "$SRC" "$BLD"
tar -xzf "$TGZ" -C "$C"
cmake -S "$SRC" -B "$BLD" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DBUILD_LIBRETRO=ON -DBUILD_QT=OFF -DBUILD_SDL=OFF -DBUILD_SHARED=OFF -DBUILD_STATIC=OFF \
  -DBUILD_GL=OFF -DBUILD_GLES2=OFF -DBUILD_GLES3=OFF -DUSE_EPOXY=OFF -DUSE_FFMPEG=OFF -DUSE_ZLIB=OFF \
  -DUSE_MINIZIP=OFF -DUSE_PNG=OFF -DUSE_LIBZIP=OFF -DUSE_SQLITE3=OFF -DUSE_ELF=OFF -DUSE_LUA=OFF \
  -DUSE_LZMA=OFF -DUSE_DISCORD_RPC=OFF -DENABLE_SCRIPTING=OFF -DUSE_EDITLINE=OFF -DUSE_GDB_STUB=OFF \
  -DUSE_DEBUGGERS=OFF -DBUILD_LTO=OFF >&2
ninja -C "$BLD" -j"$(nproc 2>/dev/null || echo 4)" mgba_libretro >&2
[ -f "$SO" ] || { echo "build_core: core build failed" >&2; exit 1; }
touch "$STAMP"
