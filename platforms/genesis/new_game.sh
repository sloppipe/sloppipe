#!/usr/bin/env bash
# usage: platforms/genesis/new_game.sh <dest-dir> ["HEADER TITLE"]
# Start a new Genesis game: copies template/ to <dest-dir> (normally games/<kebab-name>), vendors the
# kit audio engine (lib/audio/audio.c, audio.h) into its src/, sets the name and header title
# (default: the dir name in capitals; at most 48 ASCII characters), and compiles the demo music.
# Then: platforms/genesis/build.sh <dest-dir> && platforms/genesis/release_check.sh <dest-dir>
set -euo pipefail
KIT="$(cd "$(dirname "$0")" && pwd)"
[ $# -ge 1 ] && [ $# -le 2 ] || { echo "usage: $0 <dest-dir> [\"HEADER TITLE\"]" >&2; exit 2; }
DEST="$1"
[ ! -e "$DEST" ] || { echo "new_game: $DEST already exists" >&2; exit 2; }
NAME="$(basename "$DEST")"
case "$NAME" in *[!a-z0-9-]*|-*|"") echo "new_game: name must be kebab-case: $NAME" >&2; exit 2 ;; esac
TITLE="${2:-$(echo "$NAME" | tr 'a-z-' 'A-Z ')}"
LC_ALL=C; case "$TITLE" in *[!\ -~]*) echo "new_game: title must be printable ASCII" >&2; exit 2 ;; esac
[ ${#TITLE} -le 48 ] || { echo "new_game: title longer than 48 characters" >&2; exit 2; }

mkdir -p "$(dirname "$DEST")"
cp -r "$KIT/template" "$DEST"
rm -rf "$DEST/out" "$DEST/src/boot/sega.s" "$DEST"/res/*.h
cp "$KIT/lib/audio/audio.c" "$KIT/lib/audio/audio.h" "$DEST/src/"

python3 -I - "$DEST" "$NAME" "$TITLE" <<'PY'
import os, sys
dest, name, title = sys.argv[1:4]
def sub(rel, pairs):
    p = os.path.join(dest, rel)
    s = open(p).read()
    for a, b in pairs:
        s = s.replace(a, b)
    open(p, "w").write(s)
pad = lambda t: t.ljust(48)
sub("src/boot/rom_head.c", [('"%s"' % pad("NEW GAME"), '"%s"' % pad(title))])
sub("game.conf", [("dist/new-game.bin", "dist/%s.bin" % name), ('TITLE="NEW GAME"', 'TITLE="%s"' % title)])
for rel in ("PLAY-ME.md", "QA.md", "README.md"):
    sub(rel, [("new-game", name), ("New Game", title)])
PY
python3 -I "$KIT/lib/audio/compile.py" --game "$DEST"
echo "new_game: created $DEST (title \"$TITLE\")"
echo "next: platforms/genesis/build.sh $DEST --release && platforms/genesis/release_check.sh $DEST"
