#!/usr/bin/env bash
# usage: [CORE=bsnes|snes9x] platforms/snes/harness/run.sh <rom.sfc> <script> <outdir> [--wav] [--fields FILE]
# Headless libretro run (bsnes by default, Snes9x with CORE=snes9x) of a replay script.
# Exit 0 ok, 2 expect/until failed, 1 setup error, 4 core missing.
# Field names: --fields FILE, else dbgfields.txt next to the script, else one dir up.
# Cores are never built here (exit 4 when missing: run ./gametime setup --kit snes); the host is
# compiled once with the host gcc into .cache/kits/snes/harness/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
C="$ROOT/.cache/kits/snes"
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
BSNES_PIN="$(sed -n 's/^PIN=\([0-9a-f]*\).*/\1/p' "$HERE/build_bsnes.sh")"
SNES9X_PIN="$(sed -n 's/^PIN=\([0-9a-f]*\).*/\1/p' "$HERE/build_snes9x.sh")"
case "${CORE:-bsnes}" in
  bsnes) DEF_SO="$C/bsnes-$BSNES_PIN/bsnes/out/bsnes_libretro.so" ;;
  snes9x) DEF_SO="$C/snes9x-$SNES9X_PIN/libretro/snes9x_libretro.so" ;;
  *) echo "run.sh: unknown CORE=$CORE (bsnes, snes9x)" >&2; exit 1 ;;
esac
CORE_SO="${CORE_SO:-$DEF_SO}"
[ -f "$CORE_SO" ] || { echo "run.sh: core $CORE_SO missing; run ./gametime setup --kit snes" >&2; exit 4; }
INC="$C/snes9x-$SNES9X_PIN/libretro"
BIN="$C/harness/host"
if [ ! -x "$BIN" ] || [ "$HERE/host.c" -nt "$BIN" ]; then
  [ -f "$INC/libretro.h" ] || { echo "run.sh: libretro.h missing (Snes9x source); run ./gametime setup --kit snes" >&2; exit 4; }
  mkdir -p "$C/harness"
  gcc -O2 -Wall -Wextra -Wno-unused-parameter -I"$INC" -o "$BIN.$$" "$HERE/host.c" -ldl -lm
  mv -f "$BIN.$$" "$BIN"
fi
# Empty system/save dir: nothing for the cores to load (the SNES has no BIOS) and no save files leak between runs.
mkdir -p "$C/harness/sys"
exec "$BIN" --core "$CORE_SO" --rom "$ROM" --script "$SCRIPT" \
  --out "$OUT" --fields "$FIELDS" --sysdir "$C/harness/sys" "${WAV[@]}"
