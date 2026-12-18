#!/usr/bin/env bash
# usage: platforms/genesis/make_preview.sh [GAME_DIR] [--rom ROM]
# Runs the game's preview replay (PREVIEW_REPLAY= in GAME_DIR/game.conf) headless on Genesis Plus GX
# and fills GAME_DIR/preview/ with real emulator output: native 320x224 PNGs plus a 2x
# nearest-neighbour copy of each still listed in PREVIEW_STILLS ("shot:stem" pairs), and
# preview/gameplay.gif from the PREVIEW_GIF `seq` frames (skipped if unset). ROM defaults to ROM= in
# game.conf. Raw run output stays in .cache/preview/<game>/.
# Needs the repo-root .venv (Pillow): uv venv .venv && uv pip install --python .venv/bin/python pillow==13.0.0
set -euo pipefail
KIT="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$KIT/../.." && pwd)"
GAME="." ; ROM_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --rom) [ $# -ge 2 ] || { echo "make_preview: --rom needs a file" >&2; exit 2; }; ROM_ARG="$(readlink -f "$2")"; shift 2 ;;
    -*) echo "usage: $0 [GAME_DIR] [--rom ROM]" >&2; exit 2 ;;
    *) GAME="$1"; shift ;;
  esac
done
GAME="$(cd "$GAME" && pwd)"
ROM="" ; PREVIEW_REPLAY="" ; PREVIEW_STILLS="" ; PREVIEW_GIF=""
# shellcheck disable=SC1091
. "$GAME/game.conf"
ROM="${ROM_ARG:-$GAME/$ROM}"
[ -f "$ROM" ] || { echo "make_preview: ROM not found: $ROM" >&2; exit 2; }
[ -n "$PREVIEW_REPLAY" ] || { echo "make_preview: PREVIEW_REPLAY= missing in $GAME/game.conf" >&2; exit 2; }
PY="$ROOT/.venv/bin/python"
[ -x "$PY" ] || { echo "make_preview: $PY missing (see header for the venv command)" >&2; exit 1; }
RUN="$ROOT/.cache/preview/$(basename "$GAME")"
rm -rf "$RUN"; mkdir -p "$RUN" "$GAME/preview"

"$KIT/harness/run.sh" "$ROM" "$GAME/tests/replays/$PREVIEW_REPLAY.txt" "$RUN" > "$RUN/stdout.txt" 2> "$RUN/stderr.txt" \
  || { echo "make_preview: replay failed (see $RUN/log.txt)" >&2; grep '^FAIL' "$RUN/log.txt" >&2 || true; exit 1; }
tail -3 "$RUN/stdout.txt"

# shellcheck disable=SC2086
"$PY" -I - "$RUN" "$GAME/preview" $PREVIEW_STILLS <<'PY'
import os, sys
from PIL import Image
run, dst = sys.argv[1:3]
for pair in sys.argv[3:]:
    shot, stem = pair.split(":")
    im = Image.open(os.path.join(run, shot + ".png")).convert("RGB")
    assert im.size == (320, 224), (shot, im.size)
    im.save(os.path.join(dst, stem + ".png"), optimize=True)
    im.resize((640, 448), Image.NEAREST).save(os.path.join(dst, stem + "-2x.png"), optimize=True)
    print("preview/%s.png (+ -2x)" % stem)
PY
if [ -n "$PREVIEW_GIF" ]; then
  "$PY" -I "$KIT/make_gif.py" "$RUN/$PREVIEW_GIF" "$GAME/preview/gameplay.gif" --scale 2
fi
