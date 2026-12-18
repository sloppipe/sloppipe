#!/usr/bin/env bash
# Prove the app works with the deployed mounts (review B1): the checkout
# READ-ONLY at /content and only content/ read-write over it, exactly as
# deploy/compose.yaml mounts them, with the same container hardening (uid of
# the checkout owner, read-only root filesystem, tmpfs /tmp, no capabilities).
#
#   scripts/ro-mount-proof.sh SCRATCH_DIR SOURCE_REPO IMAGE [BUILD_DIR]
#
# SCRATCH_DIR must contain /scratch/. SOURCE_REPO is cloned (never written).
# IMAGE is a built app image (docker build -t <image> sloppipe/). BUILD_DIR,
# optional, is a kit run folder under some checkout's .cache/scratch (for
# example <repo>/.cache/scratch/phaser-selftest): its result.json files, the
# artifact folders they name and their captures are copied into the clone's
# .cache/scratch so the Studio has a playable build to open.
#
# It starts a throwaway Postgres and the app container (stopped by id at the
# end), then runs scripts/e2e-acceptance.mjs through the real UI with the host
# committer (capture an idea with a file, promote, save a page, mood-board link
# and upload, milestone, agent flows, rebuild the index, Studio, play frame),
# and finally checks from the host that nothing outside content/ changed and
# that the container really cannot write outside content/.
set -euo pipefail
[ $# -ge 3 ] || { echo "usage: $0 SCRATCH_DIR SOURCE_REPO IMAGE [BUILD_DIR]" >&2; exit 2; }
S="$1"
SRC="$(cd "$2" && pwd -P)"
IMAGE="$3"
BUILD_DIR="${4:-}"
HERE="$(cd "$(dirname "$0")/.." && pwd -P)"
case "$S" in */scratch/*) ;; *) echo "SCRATCH_DIR must be under a scratch/ folder" >&2; exit 2 ;; esac
rm -rf "$S"
mkdir -p "$S/run"
S="$(cd "$S" && pwd -P)"
R="$S/repo"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); printf 'PASS %s\n' "$*"; }
bad() { FAIL=$((FAIL + 1)); printf 'FAIL %s\n' "$*"; }
expect() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

# --- scratch clone and remote ---------------------------------------------------
git clone -q --no-local "$SRC" "$R"
# The committer works on main: the clone's checked-out commit becomes main.
git -C "$R" branch -q -M main
git clone -q --bare --no-local "$R" "$S/remote.git"
git -C "$R" remote set-url origin "$S/remote.git"
git -C "$R" fetch -q origin
git -C "$R" branch -q --set-upstream-to=origin/main main 2>/dev/null || true
mkdir -p "$S/no-hooks"
git -C "$R" config core.hooksPath "$S/no-hooks"
touch "$R/.sloppipe-e2e-scratch"
echo /.sloppipe-e2e-scratch >>"$R/.git/info/exclude"
if [ -n "$BUILD_DIR" ]; then
	# Copy a kit run (results, artifacts, captures) to the same repo-relative place.
	base="$(cd "$BUILD_DIR" && pwd -P)"
	src_root="${base%%/.cache/scratch/*}"
	python3 -I - "$src_root" "$base" "$R" <<'PY'
import json, os, shutil, sys
src, base, dst = sys.argv[1:4]
copied = 0
for dirpath, _, files in os.walk(base):
    if "result.json" not in files:
        continue
    res = os.path.join(dirpath, "result.json")
    data = json.load(open(res))
    want = [res]
    art = (data.get("artifact") or {}).get("path")
    if isinstance(art, str):
        want.append(os.path.join(src, art))
    for cap in (data.get("captures") or [])[:40]:
        if isinstance(cap, str):
            for b in (src, dirpath):
                p = os.path.join(b, cap)
                if os.path.isfile(p):
                    want.append(p)
                    break
    for p in want:
        if not os.path.exists(p) or not os.path.realpath(p).startswith(src + "/"):
            continue
        rel = os.path.relpath(p, src)
        out = os.path.join(dst, rel)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        if os.path.isdir(p):
            shutil.copytree(p, out, dirs_exist_ok=True, symlinks=True)
        else:
            shutil.copy2(p, out)
        copied += 1
print("copied %d result/artifact/capture item(s)" % copied)
PY
fi
before_head="$(git -C "$R" rev-parse HEAD)"
git -C "$R" status --porcelain=v1 --untracked-files=all --ignored=no >"$S/status.before"

# --- throwaway Postgres + app with the compose mounts ----------------------------
PORT="${SLOPPIPE_PROOF_PORT:-38231}"
PW="$(python3 -c 'import secrets; print(secrets.token_hex(16))')"
SECRET="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
PG="$(docker run --rm -d -e POSTGRES_USER=sloppipe -e POSTGRES_DB=sloppipe -e "POSTGRES_PASSWORD=$PW" \
	-p "127.0.0.1:$PORT:3000" postgres:18.7-alpine)"
APP=""
cleanup() {
	[ -z "$APP" ] || docker stop "$APP" >/dev/null 2>&1 || true
	docker stop "$PG" >/dev/null 2>&1 || true
}
trap cleanup EXIT
for _ in $(seq 60); do
	docker exec "$PG" pg_isready -U sloppipe -d sloppipe >/dev/null 2>&1 && break
	sleep 1
done
# The volume lines below are deploy/compose.yaml's, with the stack paths
# replaced by the scratch ones (SLOPPIPE_REPO_DIR -> $R, ./run -> $S/run).
APP="$(docker run --rm -d --network "container:$PG" \
	--user "$(id -u):$(id -g)" --read-only --tmpfs /tmp --cap-drop ALL \
	--security-opt no-new-privileges:true --init \
	-e HOME=/tmp \
	-e "DATABASE_URL=postgresql://sloppipe:$PW@127.0.0.1:5432/sloppipe" \
	-e "BETTER_AUTH_SECRET=$SECRET" \
	-e "SLOPPIPE_LAN_ORIGINS=http://127.0.0.1:$PORT" \
	-e CONTENT_ROOT=/content -e COMMIT_REQUEST_DIR=/run/sloppipe -e GAMETIME_STATE_DIR=/tmp/gametime-state \
	-v "$R:/content:ro" \
	-v "$R/content:/content/content" \
	-v "$S/run:/run/sloppipe" \
	"$IMAGE")"
for _ in $(seq 90); do
	curl -fsS -o /dev/null -H "Origin: http://127.0.0.1:$PORT" "http://127.0.0.1:$PORT/api/health" && break
	sleep 1
done
expect "app is healthy behind the read-only mount" 'curl -fsS -o /dev/null -H "Origin: http://127.0.0.1:$PORT" "http://127.0.0.1:$PORT/api/health"'
expect "container: the checkout root is read-only" '! docker exec "$APP" sh -c "touch /content/proof-x" 2>/dev/null && [ ! -e "$R/proof-x" ]'
expect "container: gametime, .gitattributes and .git are read-only" '! docker exec "$APP" sh -c "echo x >> /content/gametime" 2>/dev/null && ! docker exec "$APP" sh -c "echo x >> /content/.gitattributes" 2>/dev/null && ! docker exec "$APP" sh -c "touch /content/.git/proof-x" 2>/dev/null'
expect "container: content/ is writable" 'docker exec "$APP" sh -c "touch /content/content/.proof-x && rm /content/content/.proof-x"'

# --- the real UI flows -----------------------------------------------------------
play=()
[ -z "$BUILD_DIR" ] || play=(--play)
set +e
(cd "$HERE" && SLOPPIPE_REQUEST_DIR="$S/run" node scripts/e2e-acceptance.mjs "http://127.0.0.1:$PORT" "$R" \
	--committer "$HERE/deploy/sloppipe-committer" --shots "$S/shots" "${play[@]}") 2>&1 | tee "$S/e2e.log"
e2e=${PIPESTATUS[0]}
set -e
expect "e2e acceptance through the UI passed" '[ "$e2e" = 0 ]'
# Phone and desktop, light and dark, with the commit-service banner showing
# the plan-check violations the e2e run leaves behind.
expect "screenshots of the banner and the Settings block" '(cd "$HERE" && node scripts/screenshots.mjs "http://127.0.0.1:$PORT" "$S/screens" /settings /inbox >"$S/screens.log" 2>&1)'

# --- after: nothing outside content/ changed -------------------------------------
git -C "$R" status --porcelain=v1 --untracked-files=all --ignored=no >"$S/status.after"
expect "no working-tree change outside content/ (before vs after)" '[ -z "$(comm -13 <(sort "$S/status.before") <(sort "$S/status.after") | cut -c4- | grep -v "^content/")" ]'
expect "commits since the start touch only content/ (plus the e2e agent commits there)" '[ -z "$(git -C "$R" log --format= --name-only "$before_head..HEAD" | grep -v "^content/" | grep .)" ]'
expect "no temp dir left under content/" '[ ! -e "$R/content/.sloppipe-tmp" ]'
expect "no root temp dir or bytecode written" '[ ! -e "$R/.sloppipe-tmp" ] && [ -z "$(find "$R" -name __pycache__ -newer "$S/status.before" -not -path "*/.cache/*" | head -1)" ]'
expect "the app logged no write error" '! docker logs "$APP" 2>&1 | grep -qiE "EROFS|read-only file system"'
docker logs "$APP" >"$S/app.log" 2>&1 || true

printf '\n%d passed, %d failed. Logs: %s\n' "$PASS" "$FAIL" "$S"
[ "$FAIL" -eq 0 ]
