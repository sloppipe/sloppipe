#!/usr/bin/env bash
# usage: platforms/genesis/release_check.sh [GAME_DIR] [--rom ROM] [--both] [--qa QA.md]
# Release gate for one game (GAME_DIR defaults to the current directory): header/checksum check of
# the ROM (default: ROM= from GAME_DIR/game.conf), then every release replay headless on
# Genesis Plus GX; with --both also on PicoDrive. Replays: REPLAYS= in game.conf (names in
# GAME_DIR/tests/replays/), else every tests/replays/*.txt except the PREVIEW_REPLAY one.
# Prints a pass/fail table (frames, expects, audio) and the ROM sha256; exit 0 only if everything
# passed. Outputs: .cache/release/<game>/<core>/<replay>/ (log.txt, screenshots) and
# .cache/release/<game>/summary.md. --qa FILE rewrites the block between the release_check markers
# in FILE (see a game's QA.md) with the sha256, core commits and the table.
set -uo pipefail
KIT="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$KIT/../.." && pwd)"

GAME="" ; ROM_ARG="" ; BOTH=0 ; QA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --both) BOTH=1; shift ;;
    --rom) [ $# -ge 2 ] || { echo "release_check: --rom needs a file" >&2; exit 2; }; ROM_ARG="$2"; shift 2 ;;
    --qa) [ $# -ge 2 ] || { echo "release_check: --qa needs a file" >&2; exit 2; }; QA="$(readlink -f "$2")"; shift 2 ;;
    -h|--help) sed -n 2,10p "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "release_check: unknown option $1" >&2; exit 2 ;;
    *) [ -z "$GAME" ] || { echo "release_check: one game dir only" >&2; exit 2; }; GAME="$1"; shift ;;
  esac
done
[ -d "${GAME:-.}" ] || { echo "release_check: no such game dir: $GAME" >&2; exit 2; }
[ -z "$ROM_ARG" ] || ROM_ARG="$(readlink -f "$ROM_ARG")"
GAME="$(cd "${GAME:-.}" && pwd)"
[ -f "$GAME/game.conf" ] || { echo "release_check: $GAME/game.conf missing (not a game dir)" >&2; exit 2; }
ROM="" ; TITLE="" ; REPLAYS="" ; PREVIEW_REPLAY=""
# shellcheck disable=SC1091
. "$GAME/game.conf"
CONF_ROM="$ROM"
ROM="${ROM_ARG:-${CONF_ROM:+$GAME/$CONF_ROM}}"
[ -n "$ROM" ] && [ -f "$ROM" ] || { echo "release_check: ROM not found: ${ROM:-<none: set ROM= in game.conf or pass --rom>}" >&2; exit 2; }
ROM="$(readlink -f "$ROM")"

if [ -n "$REPLAYS" ]; then
  read -r -a REPLAYS <<< "$REPLAYS"
else
  REPLAYS=()
  for f in "$GAME"/tests/replays/*.txt; do
    r="$(basename "$f" .txt)"; [ "$r" = "$PREVIEW_REPLAY" ] || REPLAYS+=("$r")
  done
fi
[ ${#REPLAYS[@]} -gt 0 ] || { echo "release_check: no replays in $GAME/tests/replays/" >&2; exit 2; }
CORES=(gpgx); [ "$BOTH" = 1 ] && CORES+=(picodrive)
OUT="$ROOT/.cache/release/$(basename "$GAME")"
SHA="$(sha256sum "$ROM" | cut -d' ' -f1)"
echo "game     : $GAME"
echo "ROM      : $ROM"
echo "sha256   : $SHA"
echo "== check_rom.py =="
python3 -I "$KIT/check_rom.py" --game "$GAME" "$ROM"; ROMCHK=$?
if [ "$ROMCHK" = 0 ] && [ -n "$CONF_ROM" ] && [ -f "$GAME/PLAY-ME.md" ] \
   && [ "$(head -1 "$GAME/PLAY-ME.md")" != "$CONF_ROM" ]; then
  echo "check_rom: PLAY-ME.md first line is not the release ROM path ($CONF_ROM)"; ROMCHK=1
fi
[ "$ROMCHK" = 0 ] && echo "check_rom: PASS" || echo "check_rom: FAIL"

mkdir -p "$OUT"; : > "$OUT/status.tsv"
FAIL=0; [ "$ROMCHK" = 0 ] || FAIL=1
for core in "${CORES[@]}"; do
  for r in "${REPLAYS[@]}"; do
    d="$OUT/$core/$r"; rm -rf "$d"; mkdir -p "$d"
    echo "== $core / $r =="
    CORE="$core" "$KIT/harness/run.sh" "$ROM" "$GAME/tests/replays/$r.txt" "$d" > "$d/stdout.txt" 2> "$d/stderr.txt"
    rc=$?
    [ "$rc" = 0 ] || FAIL=1
    printf '%s\t%s\t%s\n' "$core" "$r" "$rc" >> "$OUT/status.tsv"
    tail -3 "$d/stdout.txt"
  done
done

COREVER=""
for core in "${CORES[@]}"; do
  case "$core" in
    gpgx) COREVER+="Genesis Plus GX $(git -C "$ROOT/.cache/gpgx" rev-parse HEAD 2>/dev/null || echo unknown); " ;;
    picodrive) COREVER+="PicoDrive $(git -C "$ROOT/.cache/picodrive" rev-parse HEAD 2>/dev/null || echo unknown); " ;;
  esac
done

python3 -I - "$OUT" "$SHA" "$ROMCHK" "$COREVER" "$QA" <<'PY'
import os, re, sys
out, sha, romchk, corever, qa = sys.argv[1:6]
rows = []
for line in open(os.path.join(out, "status.tsv")):
    core, rep, rc = line.rstrip("\n").split("\t")
    log = os.path.join(out, core, rep, "log.txt")
    txt = open(log).read() if os.path.exists(log) else ""
    m = re.search(r"frames run: (\d+) \(([\d.]+) s", txt)
    frames, secs = (m.group(1), m.group(2)) if m else ("-", "-")
    oks = len(re.findall(r"^ok   expect", txt, re.M))
    fails = len(re.findall(r"^FAIL", txt, re.M))
    a = re.search(r"audio: (\d+) full seconds, (\d+) silent \(peak<=2\), overall rms=([\d.]+) peak=(\d+)", txt)
    audio = "%s s, %s silent, rms %s, peak %s" % a.groups() if a else "-"
    res = re.search(r"result: (\w+)", txt)
    ok = rc == "0" and res and res.group(1) == "PASS" and fails == 0
    rows.append((core, rep, "PASS" if ok else "FAIL", frames, "%d ok / %d fail" % (oks, fails), audio))
head = "| Core | Replay | Result | Frames | Expects | Audio |\n|---|---|---|---|---|---|\n"
table = head + "".join("| %s | %s | %s | %s | %s | %s |\n" % r for r in rows)
allok = romchk == "0" and all(r[2] == "PASS" for r in rows)
block = ("ROM sha256: `%s`\n\ncheck_rom.py: %s\n\nCores: %s\n\n%s\nOverall: **%s**\n"
         % (sha, "PASS" if romchk == "0" else "FAIL", corever.strip(), table, "PASS" if allok else "FAIL"))
open(os.path.join(out, "summary.md"), "w").write(block)
print()
print("sha256 :", sha)
print("cores  :", corever.strip())
print("%-10s %-16s %-5s %7s  %-14s %s" % ("core", "replay", "", "frames", "expects", "audio"))
for r in rows:
    print("%-10s %-16s %-5s %7s  %-14s %s" % r)
print("check_rom: %s   overall: %s" % ("PASS" if romchk == "0" else "FAIL", "PASS" if allok else "FAIL"))
if qa:
    b, e = "<!-- release_check:begin -->", "<!-- release_check:end -->"
    s = open(qa).read()
    if b not in s or e not in s:
        sys.exit("release_check: %s has no release_check markers" % qa)
    pre, rest = s.split(b, 1); _, post = rest.split(e, 1)
    open(qa, "w").write(pre + b + "\n" + block + e + post)
    print("updated", qa)
PY
SUMRC=$?
[ "$SUMRC" = 0 ] || FAIL=1
if [ "$FAIL" = 0 ]; then echo "RELEASE CHECK: PASS"; else echo "RELEASE CHECK: FAIL"; fi
exit "$FAIL"
