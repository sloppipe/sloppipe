#!/usr/bin/env bash
# usage: [BIOS=hle|openbios] platforms/ps1/harness/run.sh <game.exe> <script> <outdir> [--wav] [--fields FILE]
# Headless PCSX ReARMed (libretro) run of a replay script, booting the PS-EXE directly.
# BIOS=hle (default): the core's built-in HLE BIOS, empty system dir. BIOS=openbios: OpenBIOS built from
# source by setup, alone in its own system dir. Exit 0 ok, 2 expect/until failed, 1 setup error,
# 4 missing core/BIOS (run ./gametime setup --kit ps1). The host is compiled once with the host gcc.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
C="$ROOT/.cache/kits/ps1"
[ $# -ge 3 ] || { echo "usage: $0 <game.exe> <script> <outdir> [--wav] [--fields FILE]" >&2; exit 1; }
EXE="$(readlink -f "$1")"; SCRIPT="$(readlink -f "$2")"; OUT="$3"; shift 3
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
PIN="$(sed -n 's/^PIN=\([0-9a-f]*\).*/\1/p' "$HERE/build_core.sh")"
SRC="$C/pcsx_rearmed-$PIN"
CORE_SO="${CORE_SO:-$SRC/pcsx_rearmed_libretro.so}"
[ -f "$CORE_SO" ] || { echo "run.sh: core $CORE_SO missing; run ./gametime setup --kit ps1" >&2; exit 4; }
case "${BIOS:-hle}" in
  hle) mkdir -p "$C/harness/sys"; SYS="$C/harness/sys"; OPT=(--opt pcsx_rearmed_bios=HLE)
       [ -z "$(ls -A "$SYS")" ] || { echo "run.sh: $SYS must stay empty (HLE run)" >&2; exit 1; } ;;
  openbios) SYS="$C/harness/sys-openbios"; OPT=(--opt pcsx_rearmed_bios=openbios.bin)
       [ -f "$SYS/openbios.bin" ] || { echo "run.sh: OpenBIOS missing; run ./gametime setup --kit ps1" >&2; exit 4; } ;;
  *) echo "run.sh: unknown BIOS=$BIOS (hle, openbios)" >&2; exit 1 ;;
esac
BIN="$C/harness/host"
if [ ! -x "$BIN" ] || [ "$HERE/host.c" -nt "$BIN" ]; then
  INC="$SRC/deps/libretro-common/include"
  [ -f "$INC/libretro.h" ] || { echo "run.sh: libretro.h missing; run ./gametime setup --kit ps1" >&2; exit 4; }
  mkdir -p "$C/harness"
  gcc -O2 -Wall -Wextra -Wno-unused-parameter -I"$INC" -o "$BIN.$$" "$HERE/host.c" -ldl -lm
  mv -f "$BIN.$$" "$BIN"
fi
# Lightrec prints mmap notes on stdout even with the dynarec off; they are harmless.
exec "$BIN" --core "$CORE_SO" --rom "$EXE" --script "$SCRIPT" \
  --out "$OUT" --fields "$FIELDS" --sysdir "$SYS" "${OPT[@]}" "${WAV[@]}"
