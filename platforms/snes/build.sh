#!/usr/bin/env bash
# usage: platforms/snes/build.sh <game_dir> [make args...]     (e.g. `clean`)
# Builds a PVSnesLib game with the pinned release in .cache/kits/snes/ (816-tcc, wla-dx, gfx4snes,
# snesbrr; prebuilt x86_64 Linux binaries) and the kit's Python (pinned Pillow) for asset
# generation. Then validates the ROM header. No network. PVSnesLib embeds no host paths in the ROM:
# the selftest rebuilds a clean copy elsewhere and compares sha256.
# Exit 0 ok, 1 build/check failed, 2 usage, 4 toolchain missing (run ./gametime setup --kit snes).
set -euo pipefail
PVSNESLIB_VER=4.8.0
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
C="$ROOT/.cache/kits/snes"
[ $# -ge 1 ] || { echo "usage: $0 <game_dir> [make args...]" >&2; exit 2; }
G="$(readlink -f "$1")"; shift
[ -f "$G/Makefile" ] && [ -f "$G/game.mk" ] || { echo "build.sh: $G is not a SNES kit game (needs Makefile and game.mk)" >&2; exit 2; }
PV="$C/pvsneslib-$PVSNESLIB_VER"
[ -x "$PV/devkitsnes/bin/816-tcc" ] && [ -f "$PV/.verified" ] || { echo "build.sh: PVSnesLib $PVSNESLIB_VER missing; run ./gametime setup --kit snes" >&2; exit 4; }
PY="$C/venv/bin/python"
[ -x "$PY" ] || { echo "build.sh: kit Python (Pillow) missing; run ./gametime setup --kit snes" >&2; exit 4; }
JOBS="${JOBS:-1}"   # PVSnesLib's rules regenerate hdr.asm at parse time; serial make keeps logs readable
# make (and PVSnesLib's snes_rules, which adds -I$(CURDIR)) can't handle spaces or other special
# characters in paths: build such a game through a plain symlink and tell make that is its CURDIR.
MK="$G"
if [[ "$G" =~ [^A-Za-z0-9._/+-] ]]; then
  MK="$C/links/$(printf '%s' "$G" | sha256sum | cut -c1-16)"
  mkdir -p "$C/links"; ln -sfn "$G" "$MK"
fi
# make's own environment only: no host CFLAGS or locale leaks into the toolchain
env -i PATH="/usr/bin:/bin" HOME="${HOME:-/tmp}" LC_ALL=C PVSNESLIB_HOME="$PV" PYTHON="$PY" \
  make -C "$MK" CURDIR="$MK" -j"$JOBS" --no-print-directory "$@"
if [ $# -eq 0 ]; then
  python3 -I "$HERE/check_rom.py" "$G/game.sfc" --game-mk "$G/game.mk"
fi
