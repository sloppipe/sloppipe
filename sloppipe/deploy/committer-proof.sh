#!/usr/bin/env bash
# Prove the committer against a scratch checkout and a scratch bare remote.
# Never touches a real checkout or remote.
#
#   committer-proof.sh SCRATCH_DIR SOURCE_REPO
#
# SOURCE_REPO is only read: its ./gametime CLI and the content templates are
# copied into the scratch checkout and committed there, so the committer runs
# the committed CLI for real. Real game content is not copied. The scratch
# clone has its own empty core.hooksPath (scratch config only): the host's
# global hooks never see the scratch remote, and the real repo keeps them.
#
# Every commit the committer makes is recorded with the author it is meant
# to have (owner or agent); the end checks the change feed's classification
# rule (src/server/changes/classify.ts: the owner trailer in the last
# paragraph) gives that author for each one.
#
# The assertions are eval'd strings, expanded when they run:
# shellcheck disable=SC2016,SC2034
set -euo pipefail
[ $# -eq 2 ] || { echo "usage: $0 SCRATCH_DIR SOURCE_REPO" >&2; exit 2; }
S="$1"
SRC="$(cd "$2" && pwd -P)"
HERE="$(cd "$(dirname "$0")" && pwd -P)"
COMMITTER="$HERE/sloppipe-committer"
export PATH="$HOME/.local/bin:$PATH"

case "$S" in */scratch/*) ;; *) echo "SCRATCH_DIR must be under a scratch/ folder" >&2; exit 2 ;; esac
rm -rf "$S"
mkdir -p "$S/run"
S="$(cd "$S" && pwd -P)"
W="$S/checkout"
REMOTE="$S/remote.git"
LOG="$S/committer.log"
STATE="$S/state"
STATUS="$S/run/committer-status.json"
NOTIFY_LOG="$S/notify.log"
PASS=0
FAIL=0
OWNER_MARKER="Saved from SlopPipe."
OWNER_TRAILER="SlopPipe-Saved: owner"
OUTSIDE_SUBJECT="docs(content): record changes made outside SlopPipe"
declare -A INTENT=()
# The committer's lock lives in the user's runtime dir; the proof gives it a
# private one inside the scratch dir.
export XDG_RUNTIME_DIR="$S/xdg"
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
LOCK="$XDG_RUNTIME_DIR/sloppipe-committer.lock"
# The notify command: appends its last argument (the message) to a log.
NOTIFY_BIN="$S/notify-cmd"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "${@: -1}" >>"%s"\n' "$NOTIFY_LOG" >"$NOTIFY_BIN"
chmod +x "$NOTIFY_BIN"
: >"$NOTIFY_LOG"

ok() { PASS=$((PASS + 1)); printf 'PASS %s\n' "$*"; }
bad() { FAIL=$((FAIL + 1)); printf 'FAIL %s\n' "$*"; }
expect() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }
gw() { git -C "$W" "$@"; }
run_committer() {
	set +e
	SLOPPIPE_NOTIFY_CMD="$NOTIFY_BIN --flag x" "$COMMITTER" --repo "$W" --request-dir "$S/run" --state-dir "$STATE" \
		--remote origin --branch main "$@" >>"$LOG" 2>&1
	local code=$?
	set -e
	return $code
}
# request SUBJECT_JSON [PATH...]: the app's request file, written the app's way
# (temp file, then rename). `request_legacy SUBJECT_JSON` has no paths key.
request() {
	local subject="$1"; shift
	python3 -c 'import json, sys, datetime
print(json.dumps({"requestedAt": datetime.datetime.now(datetime.UTC).isoformat(), "subject": json.loads(sys.argv[1]), "paths": sys.argv[2:]}))' "$subject" "$@" >"$S/run/.commit-request.tmp"
	mv -T "$S/run/.commit-request.tmp" "$S/run/commit-request"
}
request_legacy() { printf '{"requestedAt":"%s","subject":%s}\n' "$(date -u +%FT%TZ)" "$1" >"$S/run/commit-request"; }
claimed() { find "$S/run" -maxdepth 1 -name 'commit-request.claimed.*' | wc -l; }
status_of() { gw status --porcelain=v1 -- "$1" | cut -c1-2; }
cli() { (cd "$W" && GAMETIME_AUTHOR=owner GAMETIME_OWNER_TOOLING=1 PYTHONDONTWRITEBYTECODE=1 ./gametime "$@" >/dev/null); }
agent_note() { (cd "$W" && PYTHONDONTWRITEBYTECODE=1 ./gametime note crab-fix "$1" --author agent:proof >/dev/null); }
lfsg() { git -C "$W" -c 'filter.lfs.clean=git-lfs clean -- %f' -c 'filter.lfs.smudge=git-lfs smudge -- %f' -c 'filter.lfs.process=git-lfs filter-process' "$@"; }
# Dirty content paths, one per line (the proof's own file names have no newlines).
dirty() { lfsg status --porcelain=v1 -z --no-renames --untracked-files=all -- content/ | tr '\0' '\n' | cut -c4- | sort; }
names() { gw show --name-only --format= "$1" | sort; }
first_body_line() { gw log -1 --format=%b "$1" | awk 'NF { sub(/^[ \t]+/, ""); sub(/[ \t\r]+$/, ""); print; exit }'; }
# classify.ts: owner iff the message's last paragraph holds the exact trailer line.
classify() {
	gw log -1 --format=%B "$1" | python3 -c 'import re, sys
paras = [p.strip() for p in re.split(r"\n[ \t]*\n", sys.stdin.read().replace("\r\n", "\n")) if p.strip()]
print("owner" if paras and any(l.strip() == sys.argv[1] for l in paras[-1].split("\n")) else "agent")' "$OWNER_TRAILER"
}
# Field of the status file (python expression on d).
st() { python3 -c 'import json, sys; d = json.load(open(sys.argv[1])); print(eval(sys.argv[2]))' "$STATUS" "$1"; }
notified() { grep -c . "$NOTIFY_LOG" || true; }
intend() { INTENT["$(gw rev-parse "$1")"]="$2"; }
new_commits() { gw rev-list --count "$1..HEAD"; }

# --- scratch remote and checkout ----------------------------------------------
git init -q --bare -b main "$REMOTE"
git init -q -b main "$W"
# The scratch repo's own configured identity (the committer always uses the
# repo's identity), and no global hooks for this scratch clone only.
git -C "$W" config user.name "sloppipe-scratch"
mkdir -p "$S/no-hooks"
git -C "$W" config core.hooksPath "$S/no-hooks"
cp "$SRC/gametime" "$W/gametime"
mkdir -p "$W/content"
cp -r "$SRC/content/templates" "$W/content/templates"
cp "$SRC/content/README.md" "$W/content/README.md"
mkdir -p "$W/sloppipe/deploy" "$W/sloppipe/src/server/content"
cp "$HERE/content-pathspecs" "$W/sloppipe/deploy/content-pathspecs"
# The CLI reads the upload type list from here (idea --file).
cp "$SRC/sloppipe/src/server/content/upload-types.json" "$W/sloppipe/src/server/content/upload-types.json"
cp "$SRC/.gitattributes" "$W/.gitattributes"
cp "$SRC/.gitignore" "$W/.gitignore"
echo base >"$W/other.txt"
echo base >"$W/staged.txt"
gw add -A
gw commit -q -m "chore: scratch base"
gw remote add origin "$REMOTE"
gw push -q origin main
base_head="$(gw rev-parse HEAD)"

# --- 1. content edits next to unrelated dirty, staged and untracked files ----
printf '\x89PNG\r\n\x1a\nscratch-reference-bytes\n' >"$S/sketch.png"
cli idea "A crab that repairs cables" --file "$S/sketch.png"
cli concept crab-fix --title "Crab Fix"
mapfile -t owner1 < <(dirty)
echo "dirty" >>"$W/other.txt"                       # someone's unstaged edit
echo "agent staged" >>"$W/staged.txt"; gw add staged.txt # someone's staged edit
echo junk >"$W/junk.txt"                             # someone's untracked file
request '"feat(content): add crab-fix concept and an idea"' "${owner1[@]}"
# A tampered working-tree CLI (agents or an old mount could change it): the
# committer must run the committed one, never this.
cp "$W/gametime" "$S/gametime.good"
printf '#!/usr/bin/env python3\nimport sys\nopen("%s", "w").write("ran")\nprint("{\\"ok\\": true, \\"errors\\": [], \\"warnings\\": [], \\"games\\": []}")\n' "$S/tampered-ran" >"$W/gametime"
if run_committer; then ok "1 committer exits 0"; else bad "1 committer exits 0"; fi
expect "1 the tampered working-tree gametime never ran" '[ ! -e "$S/tampered-ran" ]'
expect "1 the committed CLI ran with GAMETIME_ROOT" '! grep -q "does not read GAMETIME_ROOT yet" "$LOG" && [ "$(st "d[\"cli\"][\"rootOverride\"]")" = True ]'
cp "$S/gametime.good" "$W/gametime"
intend HEAD owner
files="$(gw show --name-only --format= HEAD)"
expect "1 new commit holds only content/ paths" '[ -n "$files" ] && ! printf "%s\n" "$files" | grep -qv "^content/"'
expect "1 subject comes from the request" '[ "$(gw log -1 --format=%s)" = "feat(content): add crab-fix concept and an idea" ]'
expect "1 unrelated unstaged edit untouched" '[ "$(status_of other.txt)" = " M" ]'
expect "1 unrelated staged edit still staged, not committed" '[ "$(status_of staged.txt)" = "M " ]'
expect "1 unrelated untracked file untouched" '[ "$(status_of junk.txt)" = "??" ]'
expect "1 nothing left dirty under content/" '[ -z "$(lfsg status --porcelain -- content/)" ]'
expect "1 pushed: remote main equals HEAD" '[ "$(git -C "$REMOTE" rev-parse main)" = "$(gw rev-parse HEAD)" ]'
expect "1 request file consumed" '[ ! -e "$S/run/commit-request" ] && [ "$(claimed)" = 0 ]'
expect "1 attachment stored as an LFS pointer" 'gw show "HEAD:$(printf "%s\n" "$files" | grep "/files/" | head -1)" | grep -q "^version https://git-lfs"'
expect "1 LFS object uploaded to the remote" '[ -n "$(find "$REMOTE/lfs/objects" -type f 2>/dev/null | head -1)" ]'
expect "1 base commit is an ancestor (no rewrite)" 'gw merge-base --is-ancestor "$base_head" HEAD'
if [ "$(git -C "$W" config --get commit.gpgsign || true)" = "true" ] && [ "$(git -C "$W" config --get gpg.format || true)" = "ssh" ]; then
	key="$(git -C "$W" config --get user.signingkey)"
	pub="$key"; [ -f "$key.pub" ] && pub="$key.pub"
	printf '%s %s\n' "$(git -C "$W" config --get user.email)" "$(cat "$pub")" >"$S/allowed_signers"
	expect "1 commit is signed with the repo's signing key" 'gw -c gpg.ssh.allowedSignersFile="$S/allowed_signers" verify-commit HEAD 2>/dev/null'
fi
expect "1 commit uses the repo's identity" '[ "$(gw log -1 --format=%ae)" = "$(git -C "$W" config --get user.email)" ]'
expect "1 owner commit ends with the owner trailer" '[ "$(gw log -1 --format="%(trailers:key=SlopPipe-Saved,valueonly)" | tr -d "[:space:]")" = owner ]'
expect "1 status: ok, on main, commit and push recorded, checks ran" '[ "$(st "d[\"result\"]")" = ok ] && [ "$(st "d[\"onBranch\"]")" = True ] && [ "$(st "d[\"branch\"]")" = main ] && [ "$(st "d[\"commits\"][0][\"sha\"]")" = "$(gw rev-parse HEAD)" ] && [ "$(st "d[\"commits\"][0][\"kind\"]")" = owner ] && [ "$(st "d[\"push\"][\"result\"]")" = ok ] && [ "$(st "d[\"validate\"][\"result\"]")" = ok ] && [ "$(st "d[\"planCheck\"][\"result\"]")" = ok ] && [ "$(st "d[\"pendingProposals\"][\"total\"]")" = 0 ]'
expect "1 status file is mode 644 in the request dir, not a symlink" '[ -f "$STATUS" ] && [ ! -L "$STATUS" ] && [ "$(stat -c %a "$STATUS")" = 644 ]'
expect "1 first run initialises the notify state without sending" 'grep -q "notify state initialised" "$LOG" && [ "$(notified)" = 0 ] && [ -f "$STATE/notify-state.json" ]'
expect "1 the lock is in the runtime dir, nothing in the request dir" '[ -f "$LOCK" ] && [ ! -e "$S/run/committer.lock" ]'

# --- 2. another process holds .git/index.lock ----------------------------------
# The request names a directory: everything below it is the owner's.
cli note crab-fix "Claw timing feels best at 20 frames"
request null content/games/crab-fix/notes/
touch "$W/.git/index.lock"
(sleep 4; rm -f "$W/.git/index.lock") &
holder=$!
before="$(gw rev-parse HEAD)"
start=$(date +%s)
if run_committer; then ok "2 committer succeeds once the lock is released"; else bad "2 committer succeeds once the lock is released"; fi
wait "$holder"
intend HEAD owner
expect "2 it waited for the lock (>=3s)" '[ $(( $(date +%s) - start )) -ge 3 ]'
expect "2 the retry was logged" 'grep -q "index.lock held by another process" "$LOG"'
expect "2 a new commit with only the note" '[ "$(gw rev-parse HEAD)" != "$before" ] && [ "$(gw show --name-only --format= HEAD | grep -cv "^content/games/crab-fix/notes/")" = 0 ]'
expect "2 default Conventional subject" 'gw log -1 --format=%s | grep -qE "^docs\(content\): update "'

# --- 3. invalid content is refused; the claimed request survives ---------------
cli idea "A valid owner idea saved next to a broken file"
mapfile -t owner3 < <(dirty)
echo "stray" >"$W/content/games/crab-fix/stray.txt"
request '"docs(content): add an idea after a failed run"' "${owner3[@]}"
before="$(gw rev-parse HEAD)"
if run_committer; then bad "3 committer refuses an invalid tree"; else ok "3 committer refuses an invalid tree"; fi
expect "3 no commit was made" '[ "$(gw rev-parse HEAD)" = "$before" ]'
expect "3 nothing was staged" '[ -z "$(gw diff --cached --name-only -- content/)" ]'
expect "3 request kept for the next run (claimed)" '[ ! -e "$S/run/commit-request" ] && [ "$(claimed)" = 1 ]'
expect "3 the owner's file and the broken file are still dirty" '[ "$(dirty | grep -c .)" = 2 ]'
expect "3 status: failed/validate with the first error" '[ "$(st "d[\"result\"]")" = failed ] && [ "$(st "d[\"reason\"]")" = validate ] && [ "$(st "d[\"validate\"][\"result\"]")" = failed ] && st "d[\"validate\"][\"first\"][0][\"path\"]" | grep -q stray.txt && [ "$(st "d[\"push\"][\"result\"]")" = not-run ]'
expect "3 one notification for the failed validate" '[ "$(notified)" = 1 ] && grep -q "^Content validate failed" "$NOTIFY_LOG"'
if run_committer; then bad "3 second refused run"; else ok "3 second refused run"; fi
expect "3 the same failure is not notified again" '[ "$(notified)" = 1 ]'
rm -f "$W/content/games/crab-fix/stray.txt"
if run_committer; then ok "3 next run exits 0"; else bad "3 next run exits 0"; fi
intend HEAD owner
expect "3 next run merges the claimed request: owner commit with its subject" '[ "$(gw log -1 --format=%s)" = "docs(content): add an idea after a failed run" ] && [ "$(names HEAD)" = "$(printf "%s\n" "${owner3[@]}" | sort)" ]'
expect "3 claimed request deleted after the owner commit" '[ "$(claimed)" = 0 ]'

# --- 4. deletions are committed (a deleted owner path) ----------------------------
note="$(gw ls-files content/games/crab-fix/notes | head -1)"
rm -f "$W/$note"
request '"docs(content): remove a note"' "$note"
if run_committer; then ok "4 committer exits 0"; else bad "4 committer exits 0"; fi
intend HEAD owner
expect "4 the deletion is committed" '[ "$(gw show --name-status --format= HEAD)" = "D	$note" ]'
expect "4 deleted owner path is in the owner commit" '[ "$(first_body_line HEAD)" = "$OWNER_MARKER" ] && [ "$(classify HEAD)" = owner ]'

# --- 5. nothing to do ---------------------------------------------------------------
before="$(gw rev-parse HEAD)"
if run_committer; then ok "5 no-op exits 0"; else bad "5 no-op exits 0"; fi
expect "5 no empty commit" '[ "$(gw rev-parse HEAD)" = "$before" ]'

# --- 6. not on main: skip -------------------------------------------------------------
gw switch -q -c side
cli note crab-fix "On a side branch"
if run_committer; then ok "6 exits 0 off main"; else bad "6 exits 0 off main"; fi
expect "6 nothing committed off main" '[ "$(gw rev-parse HEAD)" = "$before" ] && [ -n "$(gw status --porcelain -- content/)" ]'
expect "6 status records the skip and the branch" '[ "$(st "d[\"result\"]")" = skipped ] && [ "$(st "d[\"reason\"]")" = not-on-branch ] && [ "$(st "d[\"branch\"]")" = side ] && [ "$(st "d[\"onBranch\"]")" = False ] && [ "$(st "d[\"validate\"][\"result\"]")" = not-run ]'
n6="$(notified)"
expect "6 off-branch notified once" 'tail -1 "$NOTIFY_LOG" | grep -q "on side, not main"'
run_committer || true
expect "6 a second off-branch run does not notify again" '[ "$(notified)" = "$n6" ]'
gw clean -q -f -- content/games/crab-fix/notes # scratch checkout only: drop the side-branch note
gw switch -q main

# --- 9. owner request + an agent's dirty file: two commits ------------------------
cli idea "Owner idea saved while an agent works"
mapfile -t owner9 < <(dirty)
agent_note "Agent note written in the checkout"
mapfile -t agent9 < <(dirty | grep -vxF -f <(printf '%s\n' "${owner9[@]}"))
request '"feat(content): add an owner idea"' "${owner9[@]}"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "9 committer exits 0"; else bad "9 committer exits 0"; fi
intend HEAD~1 owner
intend HEAD agent
expect "9 two commits" '[ "$(new_commits "$before")" = 2 ]'
expect "9 owner commit first: owner files only, request subject, owner marker" '[ "$(names HEAD~1)" = "$(printf "%s\n" "${owner9[@]}" | sort)" ] && [ "$(gw log -1 --format=%s HEAD~1)" = "feat(content): add an owner idea" ] && [ "$(first_body_line HEAD~1)" = "$OWNER_MARKER" ] && [ "$(classify HEAD~1)" = owner ]'
expect "9 outside commit second: agent file only, outside subject and marker" '[ "${#agent9[@]}" = 1 ] && [ "$(names HEAD)" = "${agent9[0]}" ] && [ "$(gw log -1 --format=%s HEAD)" = "$OUTSIDE_SUBJECT" ] && [ "$(first_body_line HEAD)" = "Changed in the checkout, not saved from SlopPipe." ] && [ "$(classify HEAD)" = agent ]'
expect "9 one push: remote main equals HEAD" '[ "$(git -C "$REMOTE" rev-parse main)" = "$(gw rev-parse HEAD)" ] && [ "$(grep -c "pushed main to origin (2 commit(s) ahead)" "$LOG")" = 1 ]'
expect "9 unrelated paths still untouched" '[ "$(status_of other.txt)" = " M" ] && [ "$(status_of staged.txt)" = "M " ] && [ "$(status_of junk.txt)" = "??" ]'

# --- 10. timer run: no request, agent edits -> one outside commit -------------------
agent_note "Agent note picked up by the timer"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "10 timer run exits 0"; else bad "10 timer run exits 0"; fi
intend HEAD agent
expect "10 one outside commit" '[ "$(new_commits "$before")" = 1 ] && [ "$(gw log -1 --format=%s)" = "$OUTSIDE_SUBJECT" ] && [ -z "$(dirty)" ]'

# --- 11. owner upload of an LFS binary next to an agent edit ------------------------
printf '\x89PNG\r\n\x1a\nowner-upload-bytes-11\n' >"$S/upload.png"
cli idea "Owner idea with an uploaded reference" --file "$S/upload.png"
mapfile -t owner11 < <(dirty)
bin11="$(printf '%s\n' "${owner11[@]}" | grep '/files/' | head -1)"
agent_note "Agent note next to the upload"
request '"feat(content): add an idea with a reference"' "${owner11[@]}"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "11 committer exits 0"; else bad "11 committer exits 0"; fi
intend HEAD~1 owner
intend HEAD agent
oid11="$(sha256sum "$W/$bin11" | cut -d' ' -f1)"
expect "11 the binary is in the owner commit" '[ -n "$bin11" ] && names HEAD~1 | grep -qxF "$bin11" && ! names HEAD | grep -q "/files/"'
expect "11 stored as an LFS pointer in git" 'gw show "HEAD~1:$bin11" | grep -q "^oid sha256:$oid11"'
expect "11 LFS object pushed to the scratch remote" '[ -f "$REMOTE/lfs/objects/${oid11:0:2}/${oid11:2:2}/$oid11" ]'

# --- 12. a request path that is no longer dirty: no empty commit ---------------------
request '"docs(content): nothing really changed"' "${owner9[0]}"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "12 committer exits 0"; else bad "12 committer exits 0"; fi
expect "12 no empty commit" '[ "$(gw rev-parse HEAD)" = "$before" ]'
expect "12 request consumed" '[ ! -e "$S/run/commit-request" ] && [ "$(claimed)" = 0 ]'

# --- 13. a request path that is a glob is literal, and paths outside content/ refused
agent_note "Agent note that a glob must not claim"
request '"docs(content): glob"' 'content/games/crab-fix/notes/*' other.txt staged.txt
before="$(gw rev-parse HEAD)"
if run_committer; then ok "13 committer exits 0"; else bad "13 committer exits 0"; fi
intend HEAD agent
expect "13 glob request path matched nothing: one outside commit" '[ "$(new_commits "$before")" = 1 ] && [ "$(gw log -1 --format=%s)" = "$OUTSIDE_SUBJECT" ]'
expect "13 paths outside content/ refused and untouched" 'grep -q "refusing path outside the content pathspecs" "$LOG" && [ "$(status_of other.txt)" = " M" ] && [ "$(status_of staged.txt)" = "M " ]'

# --- 14. legacy request without paths: everything dirty is the owner's -------------
cli idea "Owner idea from an older app"
agent_note "Agent note swept in by a legacy request"
request_legacy '"docs(content): legacy save"'
before="$(gw rev-parse HEAD)"
if run_committer; then ok "14 committer exits 0"; else bad "14 committer exits 0"; fi
intend HEAD owner
expect "14 one owner commit with both files" '[ "$(new_commits "$before")" = 1 ] && [ "$(gw log -1 --format=%s)" = "docs(content): legacy save" ] && [ "$(names HEAD | grep -c .)" = 2 ] && [ -z "$(dirty)" ]'

# --- 15. a request written while a run is in progress is not lost ---------------------
# A: owner save with its request. B: owner file whose request the app writes
# only after the committer listed the dirty paths. C: agent edit. D: an owner
# save made entirely during the run. The hook (honoured only in a scratch
# checkout) writes B and D's request between the split and the commits.
cli idea "Owner idea A"
mapfile -t ownerA < <(dirty)
request '"docs(content): owner save A"' "${ownerA[@]}"
cli idea "Owner idea B"
mapfile -t ownerB < <(dirty | grep -vxF -f <(printf '%s\n' "${ownerA[@]}"))
agent_note "Agent note C"
mapfile -t agentC < <(dirty | grep -vxF -f <(printf '%s\n' "${ownerA[@]}" "${ownerB[@]}"))
printf '%s\n' "${ownerB[@]}" >"$S/ownerB"
hook="$S/hook-15.sh"
cat >"$hook" <<'HOOK'
#!/usr/bin/env bash
# Runs inside the committer, after it listed the dirty paths. $1 = request dir.
set -euo pipefail
cd "$PROOF_W"
list() { git status --porcelain=v1 --untracked-files=all -- content/ | cut -c4- | sort; }
before="$(list)"
GAMETIME_AUTHOR=owner PYTHONDONTWRITEBYTECODE=1 ./gametime idea "Owner idea D" >/dev/null
comm -13 <(printf '%s\n' "$before") <(list) >"$PROOF_S/ownerD"
mapfile -t paths < <(cat "$PROOF_S/ownerB" "$PROOF_S/ownerD")
python3 -c 'import json, sys; print(json.dumps({"requestedAt": "mid-run", "subject": None, "paths": sys.argv[1:]}))' "${paths[@]}" >"$1/.commit-request.tmp"
mv -T "$1/.commit-request.tmp" "$1/commit-request"
HOOK
chmod +x "$hook"
before="$(gw rev-parse HEAD)"
if PROOF_W="$W" PROOF_S="$S" SLOPPIPE_TEST_HOOK_AFTER_SPLIT="$hook" run_committer; then ok "15 committer exits 0"; else bad "15 committer exits 0"; fi
intend HEAD~2 owner
intend HEAD~1 agent
intend HEAD owner
mapfile -t ownerD <"$S/ownerD"
expect "15 three commits: owner A, outside C, then owner B+D in a second pass" '[ "$(new_commits "$before")" = 3 ] && [ "$(names HEAD~2)" = "$(printf "%s\n" "${ownerA[@]}" | sort)" ] && [ "$(names HEAD~1)" = "$(printf "%s\n" "${agentC[@]}" | sort)" ] && [ "$(names HEAD)" = "$(printf "%s\n" "${ownerB[@]}" "${ownerD[@]}" | sort)" ]'
expect "15 B was deferred, not swept into the outside commit" 'grep -q "named by a newer request; left for the next pass" "$LOG"'
expect "15 mid-run request consumed, nothing claimed, nothing dirty, pushed" '[ ! -e "$S/run/commit-request" ] && [ "$(claimed)" = 0 ] && [ -z "$(dirty)" ] && [ "$(git -C "$REMOTE" rev-parse main)" = "$(gw rev-parse HEAD)" ]'

# --- 16. a committed CLI that predates GAMETIME_ROOT runs through the shim -------------
cp "$W/gametime" "$S/gametime.current"
sed -i 's/GAMETIME_ROOT/GT_OLD_ROOT/g' "$W/gametime"
gw add gametime
gw commit -q -m "chore: scratch CLI without GAMETIME_ROOT"
intend HEAD agent
cli idea "Owner idea checked by an older committed CLI"
mapfile -t owner16 < <(dirty)
request '"docs(content): add an idea"' "${owner16[@]}"
printf '#!/usr/bin/env python3\nopen("%s", "w").write("ran")\n' "$S/tampered-ran" >"$W/gametime"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "16 committer exits 0"; else bad "16 committer exits 0"; fi
intend HEAD owner
expect "16 owner commit made with the committed CLI; tampered one never ran" '[ "$(new_commits "$before")" = 1 ] && [ ! -e "$S/tampered-ran" ]'
expect "16 shim fallback logged and recorded; validate still ran on the checkout" 'grep -q "does not read GAMETIME_ROOT yet" "$LOG" && [ "$(st "d[\"cli\"][\"rootOverride\"]")" = False ] && [ "$(st "d[\"validate\"][\"result\"]")" = ok ]'
cp "$S/gametime.current" "$W/gametime"
gw add gametime
gw commit -q -m "chore: scratch CLI back to the current one"
intend HEAD agent

# --- 17. a changed .gitattributes is refused (root, or a new one under content/) ------
printf '\x89PNG\r\n\x1a\nattr-bytes-17\n' >"$S/attr.png"
cli idea "Owner idea with a file while the LFS rule is gone" --file "$S/attr.png"
mapfile -t owner17 < <(dirty)
bin17="$(printf '%s\n' "${owner17[@]}" | grep '/files/' | head -1)"
request '"feat(content): add an idea with a file"' "${owner17[@]}"
cp "$W/.gitattributes" "$S/gitattributes.good"
grep -v 'filter=lfs' "$S/gitattributes.good" >"$W/.gitattributes" || true
before="$(gw rev-parse HEAD)"
if run_committer; then bad "17 refused with a tampered root .gitattributes"; else ok "17 refused with a tampered root .gitattributes"; fi
expect "17 no commit, request kept, status says why" '[ "$(gw rev-parse HEAD)" = "$before" ] && [ "$(claimed)" = 1 ] && [ "$(st "d[\"reason\"]")" = gitattributes ] && grep -q "refusing to commit: .gitattributes differs from HEAD" "$LOG"'
expect "17 with --attr-source=HEAD git still sees the LFS rule (defence in depth)" '[ "$(gw --attr-source=HEAD check-attr filter -- "$bin17" | sed "s/.*: //")" = lfs ] && [ "$(gw check-attr filter -- "$bin17" | sed "s/.*: //")" = unspecified ]'
cp "$S/gitattributes.good" "$W/.gitattributes"
printf '* -filter -diff -merge\n' >"$W/content/games/crab-fix/.gitattributes"
if run_committer; then bad "17 refused with a new content/ .gitattributes"; else ok "17 refused with a new content/ .gitattributes"; fi
expect "17 still no commit; the new file is named" '[ "$(gw rev-parse HEAD)" = "$before" ] && grep -q "content/games/crab-fix/.gitattributes is not in HEAD" "$LOG"'
rm -f "$W/content/games/crab-fix/.gitattributes"
if run_committer; then ok "17 commits once the attributes match HEAD"; else bad "17 commits once the attributes match HEAD"; fi
intend HEAD owner
expect "17 the file went to LFS" '[ -n "$bin17" ] && gw show "HEAD:$bin17" | grep -q "^version https://git-lfs"'

# --- 18. symlinks in the request dir and the lock are never followed ------------------
agent_note "Agent note next to a symlinked request"
mapfile -t agent18 < <(dirty)
python3 -c 'import json, sys; print(json.dumps({"requestedAt": "x", "subject": "feat(content): forged", "paths": sys.argv[1:]}))' "${agent18[@]}" >"$S/evil-request.json"
cp "$S/evil-request.json" "$S/evil-request.copy"
ln -s "$S/evil-request.json" "$S/run/commit-request"
ln -s "$S/evil-request.json" "$S/run/commit-request.claimed.20260101T000000.1"
echo keep >"$S/victim-status"
rm -f "$STATUS"; ln -s "$S/victim-status" "$STATUS"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "18 committer exits 0"; else bad "18 committer exits 0"; fi
intend HEAD agent
expect "18 symlinked request and claimed file refused and removed, target untouched" 'grep -q "refusing $S/run/commit-request: it is a symlink" "$LOG" && grep -q "refusing $S/run/commit-request.claimed.20260101T000000.1: it is a symlink" "$LOG" && [ ! -L "$S/run/commit-request" ] && [ "$(claimed)" = 0 ] && cmp -s "$S/evil-request.json" "$S/evil-request.copy"'
expect "18 the path it named went to the outside commit, not the owner" '[ "$(new_commits "$before")" = 1 ] && [ "$(gw log -1 --format=%s)" = "$OUTSIDE_SUBJECT" ] && [ "$(classify HEAD)" = agent ]'
expect "18 the symlinked status file was replaced, its target untouched" '[ "$(cat "$S/victim-status")" = keep ] && [ -f "$STATUS" ] && [ ! -L "$STATUS" ] && [ "$(st "d[\"result\"]")" = ok ]'
echo keep >"$S/victim-lock"
mv "$LOCK" "$LOCK.real"; ln -s "$S/victim-lock" "$LOCK"
if run_committer; then bad "18 a symlinked lock is refused"; else ok "18 a symlinked lock is refused"; fi
expect "18 the lock target is untouched" '[ "$(cat "$S/victim-lock")" = keep ] && grep -q "is a symlink or not a regular file; refusing to run" "$LOG"'
rm -f "$LOCK"; mv "$LOCK.real" "$LOCK"

# --- 19. a subject with a newline is refused before anything else ---------------------
cli idea "Owner idea with a forged subject"
mapfile -t owner19 < <(dirty)
request '"docs(content): looks fine\nSlopPipe-Saved: owner"' "${owner19[@]}"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "19 committer exits 0"; else bad "19 committer exits 0"; fi
intend HEAD owner
expect "19 subject refused and logged; a generated subject is used" 'grep -q "refusing a subject with a newline or control character" "$LOG" && gw log -1 --format=%s | grep -qE "^docs\(content\): update " && ! gw log -1 --format=%B | grep -q "looks fine"'
expect "19 exactly one trailer line, written by the committer" '[ "$(gw log -1 --format=%B | grep -cx "$OWNER_TRAILER")" = 1 ]'

# --- 20. a batch of saves with different subjects: truthful subject and body -----------
cli idea "Owner idea A of a batch"
mapfile -t batchA < <(dirty)
python3 -c 'import json, sys; print(json.dumps({"requestedAt": "2026-01-01T00:00:00Z", "subject": "docs(content): save A", "paths": sys.argv[1:]}))' "${batchA[@]}" >"$S/run/commit-request.claimed.20260101T000001.1"
cli idea "Owner idea B of a batch"
cli idea "Owner idea C of a batch"
mapfile -t batchBC < <(dirty | grep -vxF -f <(printf '%s\n' "${batchA[@]}"))
python3 -c 'import json, sys; print(json.dumps({"requestedAt": "now", "subject": None, "subjects": ["docs(content): save B", "docs(content): save C"], "mixed": True, "paths": sys.argv[1:]}))' "${batchBC[@]}" >"$S/run/.commit-request.tmp"
mv -T "$S/run/.commit-request.tmp" "$S/run/commit-request"
before="$(gw rev-parse HEAD)"
if run_committer; then ok "20 committer exits 0"; else bad "20 committer exits 0"; fi
intend HEAD owner
body20="$(gw log -1 --format=%B)"
expect "20 one owner commit with all three saves" '[ "$(new_commits "$before")" = 1 ] && [ "$(names HEAD)" = "$(printf "%s\n" "${batchA[@]}" "${batchBC[@]}" | sort)" ] && [ "$(classify HEAD)" = owner ]'
expect "20 generated subject (not the last save), body lists every subject" 'gw log -1 --format=%s | grep -qx "docs(content): update 3 SlopPipe content files" && printf "%s\n" "$body20" | grep -qx -- "- docs(content): save A" && printf "%s\n" "$body20" | grep -qx -- "- docs(content): save B" && printf "%s\n" "$body20" | grep -qx -- "- docs(content): save C"'

# --- 21. plan check and proposals: status per game, one notification each ------------
cli concept plan-strict --mode strict --title "Plan Strict"
cli concept plan-guided --mode guided --title "Plan Guided"
cli owner save plan-strict
cli owner save plan-guided
request '"feat(content): add two guarded concepts"' content/games/plan-strict/ content/games/plan-guided/
if run_committer; then ok "21 committer exits 0"; else bad "21 committer exits 0"; fi
intend HEAD owner
expect "21 guarded concepts: plan check ok" '[ "$(st "d[\"planCheck\"][\"result\"]")" = ok ]'
n21="$(notified)"
printf '\nAgent line in a strict game.\n' >>"$W/content/games/plan-strict/pages/pitch.md"
{ cat "$W/content/games/plan-guided/pages/pitch.md"; printf '\nProposed line.\n'; } >"$S/proposal.md"
(cd "$W" && PYTHONDONTWRITEBYTECODE=1 ./gametime propose plan-guided pitch --summary "Add a line" --file "$S/proposal.md" --author agent:proof >/dev/null)
if run_committer; then ok "21 committer exits 0 with a violation"; else bad "21 committer exits 0 with a violation"; fi
intend HEAD agent
expect "21 status: the strict game's violation and one pending proposal" '[ "$(st "d[\"result\"]")" = ok ] && [ "$(st "d[\"planCheck\"][\"result\"]")" = failed ] && [ "$(st "d[\"planCheck\"][\"games\"][0][\"slug\"]")" = plan-strict ] && [ "$(st "d[\"planCheck\"][\"games\"][0][\"violations\"][0][\"rule\"]")" = strict ] && [ "$(st "d[\"pendingProposals\"][\"total\"]")" = 1 ] && [ "$(st "d[\"pendingProposals\"][\"games\"][0][\"slug\"]")" = plan-guided ]'
expect "21 one notification each for the violation and the proposal" '[ "$(notified)" = $((n21 + 2)) ] && grep -q "^Plan check plan-strict: strict content/games/plan-strict/pages/pitch.md" "$NOTIFY_LOG" && grep -q "^New proposal waiting in plan-guided:" "$NOTIFY_LOG"'
expect "21 the notify command got its own arguments first" 'grep -q "notified: Plan check plan-strict" "$LOG"'
if run_committer; then ok "21 timer run exits 0"; else bad "21 timer run exits 0"; fi
expect "21 nothing new: no notification on the next run, status still shows them" '[ "$(notified)" = $((n21 + 2)) ] && [ "$(st "d[\"planCheck\"][\"result\"]")" = failed ] && [ "$(st "len(d[\"commits\"])")" = 0 ]'

# --- 7. remote moved on: commit locally, never force ----------------------------------
other="$S/other-clone"
git clone -q "$REMOTE" "$other"
git -C "$other" config user.name "sloppipe-scratch"
echo "from elsewhere" >"$other/elsewhere.txt"
git -C "$other" add elsewhere.txt
git -C "$other" commit -q -m "chore: commit from another clone"
git -C "$other" push -q origin main
remote_head="$(git -C "$REMOTE" rev-parse main)"
cli note crab-fix "Written after the remote moved on"
if run_committer; then bad "7 push to a moved remote reports failure"; else ok "7 push to a moved remote reports failure"; fi
intend HEAD agent
expect "7 the content commit exists locally" '[ -z "$(lfsg status --porcelain -- content/)" ] && gw show --name-only --format= HEAD | grep -q "^content/games/crab-fix/notes/"'
expect "7 the failed push was logged" 'grep -q "push to origin failed" "$LOG"'
expect "7 the remote was not forced" '[ "$(git -C "$REMOTE" rev-parse main)" = "$remote_head" ]'
expect "7 status: failed/push, the commit listed" '[ "$(st "d[\"result\"]")" = failed ] && [ "$(st "d[\"reason\"]")" = push ] && [ "$(st "d[\"push\"][\"result\"]")" = failed ] && [ "$(st "len(d[\"commits\"])")" = 1 ]'
expect "7 push failure notified" 'tail -1 "$NOTIFY_LOG" | grep -q "^Push to origin failed"'
n7="$(notified)"
if run_committer; then bad "7 push still fails next run"; else ok "7 push still fails next run"; fi
expect "7 the same push failure is not notified again" '[ "$(notified)" = "$n7" ]'

# --- 8. a second concurrent run is dropped, not doubled ------------------------------
exec 8>>"$LOCK"
flock -n 8
if run_committer; then ok "8 concurrent run exits 0 without work"; else bad "8 concurrent run exits 0 without work"; fi
expect "8 it said so" 'grep -q "another committer run holds the lock" "$LOG"'
exec 8>&-

# --- every commit the committer made is classified as intended ----------------------
while IFS= read -r sha; do
	want="${INTENT[$sha]:-}"
	got="$(classify "$sha")"
	subject="$(gw log -1 --format=%s "$sha")"
	if [ -z "$want" ]; then
		bad "classify ${sha:0:7} has no recorded intent ($subject)"
	elif [ "$got" = "$want" ]; then
		ok "classify ${sha:0:7} is $want ($subject)"
	else
		bad "classify ${sha:0:7} is $got, meant $want ($subject)"
	fi
done < <(gw rev-list --reverse "$base_head..HEAD")
expect "classify every intended commit exists on main" '[ "$(gw rev-list --count "$base_head..HEAD")" = "${#INTENT[@]}" ]'

printf '\n%d passed, %d failed. Log: %s\n' "$PASS" "$FAIL" "$LOG"
[ "$FAIL" -eq 0 ]
