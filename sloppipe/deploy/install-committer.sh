#!/usr/bin/env bash
# Install the committer and its systemd user units into the stack dir.
# Leaves them DISABLED: enabling is a separate, deliberate step:
#   systemctl --user link STACK/systemd/sloppipe-committer.{service,path,timer}
#   systemctl --user enable --now sloppipe-committer.path sloppipe-committer.timer
#
#   install-committer.sh STACK_DIR REPO_DIR [REMOTE]
#
# REMOTE is the git remote the committer pushes `main` to (default origin).
set -euo pipefail
[ $# -eq 2 ] || [ $# -eq 3 ] || { echo "usage: $0 STACK_DIR REPO_DIR [REMOTE]" >&2; exit 2; }
stack="$(cd "$1" && pwd -P)"
repo="$(cd "$2" && pwd -P)"
remote="${3:-origin}"
here="$(cd "$(dirname "$0")" && pwd -P)"
# The paths are pasted into unit files with sed: refuse characters that sed
# (# & \) or systemd (% specifiers, spaces, @ placeholders) would read.
case "$stack$repo$remote" in
*[@\ \#\&\\%]* | *$'\n'* | *$'\t'*) echo "paths must not contain spaces or any of @ # & \\ %" >&2; exit 2 ;;
esac
install -d -m 755 "$stack/committer" "$stack/systemd" "$stack/run"
install -d -m 700 "$stack/committer/state"
install -m 755 "$here/sloppipe-committer" "$stack/committer/sloppipe-committer"
# Install-level env file for the service (never tracked). Created once, never overwritten.
if [ ! -e "$stack/committer/committer.env" ]; then
	install -m 600 /dev/null "$stack/committer/committer.env"
	cat >"$stack/committer/committer.env" <<'ENV'
# SlopPipe committer settings (systemd EnvironmentFile; mode 600).
# Command called once per NEW condition (failed push, failed validate, a new
# plan-check violation, a new pending proposal, checkout off main). The
# message is appended as its last argument; SLOPPIPE_NOTIFY_KEY names the
# condition. Empty or unset: no notifications (conditions are still logged).
#SLOPPIPE_NOTIFY_CMD=/path/to/notify -T SlopPipe -p high -t warning
ENV
fi
# The lock moved to $XDG_RUNTIME_DIR; the app can write run/, so the old one goes.
rm -f -- "$stack/run/committer.lock"
for unit in sloppipe-committer.service sloppipe-committer.path sloppipe-committer.timer; do
	sed -e "s#@STACK@#$stack#g" -e "s#@REPO@#$repo#g" -e "s#@REMOTE@#$remote#g" "$here/systemd/$unit" > "$stack/systemd/$unit"
	chmod 644 "$stack/systemd/$unit"
done
# Declare this checkout live, so ./gametime and the agent hooks know it is the tree SlopPipe serves
# (an ordinary clone sets gametime.live false, or leaves it unset).
git -C "$repo" config gametime.live true || echo "warning: could not set gametime.live in $repo; run: git -C $repo config gametime.live true" >&2
echo "installed into $stack (units not enabled); $repo is marked live (git config gametime.live)"
