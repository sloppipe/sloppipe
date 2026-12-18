#!/usr/bin/env bash
# usage: platforms/gba/build.sh <game_dir> [make args...]     (e.g. `clean`)
# Builds a Butano game in the pinned devkitARM image: the game dir is mounted at /work/game and the
# pinned Butano release read-only at /opt/butano, as the host uid, with no network. Fixed container
# paths keep the ROM byte-identical across hosts and checkouts. Then validates the ROM header.
# Exit 0 ok, 1 build/check failed, 4 toolchain missing (run ./gametime setup --kit gba).
set -euo pipefail
IMAGE="devkitpro/devkitarm@sha256:116afba8df8453961de2936ffab20dd441edf4d682856c1ec8b0e53d7ed0bbf5"  # tag 20260610, devkitARM gcc 16.1.0
BUTANO_VER=21.11.0
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
[ $# -ge 1 ] || { echo "usage: $0 <game_dir> [make args...]" >&2; exit 2; }
G="$(readlink -f "$1")"; shift
[ -f "$G/Makefile" ] && [ -f "$G/game.mk" ] || { echo "build.sh: $G is not a GBA kit game (needs Makefile and game.mk)" >&2; exit 2; }
BUTANO="$(readlink -f "$ROOT/.cache/kits/gba/butano-$BUTANO_VER" 2>/dev/null || true)"
[ -n "$BUTANO" ] && [ -f "$BUTANO/butano/butano.mak" ] || { echo "build.sh: Butano $BUTANO_VER missing; run ./gametime setup --kit gba" >&2; exit 4; }
command -v docker >/dev/null || { echo "build.sh: docker not found (host prerequisite)" >&2; exit 4; }
docker image inspect "$IMAGE" >/dev/null 2>&1 || { echo "build.sh: devkitARM image missing; run ./gametime setup --kit gba" >&2; exit 4; }
JOBS="${JOBS:-$(( $(nproc 2>/dev/null || echo 4) > 8 ? 8 : $(nproc 2>/dev/null || echo 4) ))}"
docker run --rm --network none -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$G:/work/game" -v "$BUTANO:/opt/butano:ro" -w /work/game \
  "$IMAGE" make -j"$JOBS" "$@"
if [ $# -eq 0 ]; then
  python3 -I "$HERE/check_rom.py" "$G/rom.gba" --game-mk "$G/game.mk"
fi
