#!/usr/bin/env bash
# Build one game (an SGDK project dir with src/ and res/) in the pinned image -> <game>/out/rom.bin.
# Usage: platforms/genesis/build.sh [GAME_DIR] [clean] [--release [DEST]]
#   GAME_DIR  defaults to the current directory.
#   --release copies the ROM to DEST (relative to the current directory) or, without DEST, to the
#             game's release ROM (ROM= in GAME_DIR/game.conf), and prints its sha256.
# The game dir is mounted alone at /m68k, so the compiler sees the same paths for every game.
set -euo pipefail

IMAGE="registry.gitlab.com/doragasu/docker-sgdk@sha256:327ab838fbdf6bc741c6a7a11ee3c937cf1aaf1dc07a475995e89b741b6a830d" # v2.11
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

GAME="." ; RELEASE="" ; WANT_RELEASE=0 ; MAKE_ARGS=()
if [ $# -gt 0 ] && [ -d "$1" ]; then GAME="$1"; shift; fi
while [ $# -gt 0 ]; do
  case "$1" in
    --release)
      WANT_RELEASE=1
      if [ $# -ge 2 ] && [ "${2#-}" = "$2" ] && [ "$2" != clean ]; then RELEASE="$(readlink -f "$2")"; shift; fi
      shift ;;
    *) MAKE_ARGS+=("$1"); shift ;;
  esac
done
GAME="$(cd "$GAME" && pwd)"
[ -d "$GAME/src" ] || { echo "build.sh: $GAME has no src/ (not a game dir)" >&2; exit 2; }
if [ "$WANT_RELEASE" = 1 ] && [ -z "$RELEASE" ]; then
  [ -f "$GAME/game.conf" ] || { echo "build.sh: --release without a path needs ROM= in $GAME/game.conf" >&2; exit 2; }
  RELEASE="$(. "$GAME/game.conf"; echo "${ROM:-}")"
  [ -n "$RELEASE" ] || { echo "build.sh: ROM= missing in $GAME/game.conf" >&2; exit 2; }
  RELEASE="$GAME/$RELEASE"
fi
cd "$GAME"

mkdir -p out res
# Always re-run rescomp (cheap) so deleted/renamed assets never leave stale .d deps.
rm -f out/rom.bin out/res/resources.d out/res/resources.o
# Mount only the game dir at /m68k, run as host uid/gid (outputs not root-owned).
docker run --rm -u "$(id -u):$(id -g)" -v "$GAME:/m68k" -t "$IMAGE" ${MAKE_ARGS[@]+"${MAKE_ARGS[@]}"} \
  || { echo "build.sh: BUILD FAILED" >&2; exit 1; }

if [ "${MAKE_ARGS[0]:-}" = "clean" ]; then exit 0; fi
[ -s out/rom.bin ] || { echo "build.sh: out/rom.bin missing or empty" >&2; exit 1; }
python3 -I "$KIT/check_rom.py" --fix --game "$GAME" out/rom.bin || { echo "build.sh: ROM CHECK FAILED" >&2; exit 1; }

if [ -n "$RELEASE" ]; then
  mkdir -p "$(dirname "$RELEASE")"
  cp out/rom.bin "$RELEASE"
  echo "build.sh: copied to $RELEASE"
  sha256sum "$RELEASE"
fi
echo "build.sh: OK $GAME/out/rom.bin"
