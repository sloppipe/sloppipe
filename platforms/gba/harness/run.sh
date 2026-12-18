#!/usr/bin/env bash
# usage: [CORE=mgba|gpsp] platforms/gba/harness/run.sh <rom.gba> <script> <outdir> [--wav] [--fields FILE]
# Headless libretro run (mGBA by default, gpSP with CORE=gpsp) of a replay script. Exit 0 ok, 2 expect/until failed, 1 setup error.
# Field names: --fields FILE, else dbgfields.txt next to the script, else one dir up.
# Cores are never built here (exit 4 when missing: run ./gametime setup --kit gba); the host is
# compiled once with the host gcc into .cache/kits/gba/harness/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
C="$ROOT/.cache/kits/gba"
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
# CORE=mgba (default) or CORE=gpsp; CORE_SO=/path/to/x_libretro.so overrides both.
GPSP_PIN="$(sed -n 's/^PIN=\([0-9a-f]*\).*/\1/p' "$HERE/build_gpsp.sh")"
case "${CORE:-mgba}" in
  mgba) DEF_SO="$C/build-mgba/mgba_libretro.so" ;;
  gpsp) DEF_SO="$C/gpsp-$GPSP_PIN/gpsp_libretro.so" ;;
  *) echo "run.sh: unknown CORE=$CORE (mgba, gpsp)" >&2; exit 1 ;;
esac
CORE_SO="${CORE_SO:-$DEF_SO}"
[ -f "$CORE_SO" ] || { echo "run.sh: core $CORE_SO missing; run ./gametime setup --kit gba" >&2; exit 4; }
INC="$(ls -d "$C"/mgba-*/src/platform/libretro 2>/dev/null | head -1)"
BIN="$C/harness/host"
if [ ! -x "$BIN" ] || [ "$HERE/host.c" -nt "$BIN" ]; then
  [ -f "$INC/libretro.h" ] || { echo "run.sh: libretro.h missing (mGBA source); run ./gametime setup --kit gba" >&2; exit 4; }
  mkdir -p "$C/harness"
  gcc -O2 -Wall -Wextra -Wno-unused-parameter -I"$INC" -o "$BIN.$$" "$HERE/host.c" -ldl -lm
  mv -f "$BIN.$$" "$BIN"
fi
# Empty system dir: no BIOS file exists anywhere the core could find one (HLE BIOS only).
mkdir -p "$C/harness/sys"
exec "$BIN" --core "$CORE_SO" --rom "$ROM" --script "$SCRIPT" \
  --out "$OUT" --fields "$FIELDS" --sysdir "$C/harness/sys" "${WAV[@]}"
