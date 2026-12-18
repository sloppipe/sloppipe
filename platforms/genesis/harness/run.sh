#!/usr/bin/env bash
# usage: platforms/genesis/harness/run.sh <rom> <script> <outdir> [--wav] [--fields FILE]
# Headless libretro run of a replay script. Exit 0 ok, 2 expect failed.
# Debug-block field names: --fields FILE, else dbgfields.txt next to the script, else one dir up
# (a game's tests/replays/x.txt uses <game>/tests/dbgfields.txt).
# Default core: Genesis Plus GX. CORE=picodrive selects PicoDrive (built by build_picodrive.sh);
# CORE=/path/to/other_libretro.so uses any core (needs matching core options in host.c).
# Cores, the compiled host and its sysdir live in the repo-root .cache/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
[ $# -ge 3 ] || { echo "usage: $0 <rom> <script> <outdir> [--wav] [--fields FILE]" >&2; exit 1; }
ROM="$(readlink -f "$1")"; SCRIPT="$(readlink -f "$2")"; OUT="$3"; shift 3
WANT_WAV=0 ; FIELDS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --wav) WANT_WAV=1; shift ;;
    --fields) [ $# -ge 2 ] || { echo "run.sh: --fields needs a file" >&2; exit 1; }; FIELDS="$(readlink -f "$2")"; shift 2 ;;
    *) echo "run.sh: unknown option $1" >&2; exit 1 ;;
  esac
done
mkdir -p "$OUT"; OUT="$(readlink -f "$OUT")"
WAV=(); [ "$WANT_WAV" = 0 ] || WAV=(--wav "$OUT/audio.wav")
if [ -z "$FIELDS" ]; then
  SD="$(dirname "$SCRIPT")"
  for f in "$SD/dbgfields.txt" "$SD/../dbgfields.txt"; do
    [ -f "$f" ] && { FIELDS="$(readlink -f "$f")"; break; }
  done
fi
[ -n "$FIELDS" ] || { echo "run.sh: no dbgfields.txt next to or above $SCRIPT (use --fields)" >&2; exit 1; }

CORE="${CORE:-gpgx}"
case "$CORE" in
  gpgx) "$HERE/build_core.sh"; CORE_SO="$ROOT/.cache/gpgx/genesis_plus_gx_libretro.so" ;;
  picodrive) "$HERE/build_picodrive.sh"; CORE_SO="$ROOT/.cache/picodrive/picodrive_libretro.so" ;;
  *) CORE_SO="$(readlink -f "$CORE")"; [ -f "$CORE_SO" ] || { echo "CORE not found: $CORE" >&2; exit 1; } ;;
esac
BIN="$ROOT/.cache/harness/host"
INC="$ROOT/.cache/gpgx/libretro/libretro-common/include"
[ -f "$INC/libretro.h" ] || INC="$ROOT/.cache/picodrive/platform/libretro/libretro-common/include"
if [ ! -x "$BIN" ] || [ "$HERE/host.c" -nt "$BIN" ]; then
  mkdir -p "$ROOT/.cache/harness"
  gcc -O2 -Wall -Wextra -Wno-unused-parameter -I"$INC" -o "$BIN.$$" "$HERE/host.c" -ldl -lm
  mv -f "$BIN.$$" "$BIN"
fi
mkdir -p "$ROOT/.cache/harness/sys"
exec "$BIN" --core "$CORE_SO" --rom "$ROM" --script "$SCRIPT" \
  --out "$OUT" --fields "$FIELDS" --sysdir "$ROOT/.cache/harness/sys" "${WAV[@]}"
