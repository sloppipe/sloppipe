# Updating

How to bring a clone and a running SlopPipe stack up to date, and the changes that need you to do
something. Every update arrives as one commit on `main` whose message lists what changed.

## Every time

```sh
cd <repo-dir>
git pull --no-rebase upstream main     # your own plan commits stay; this makes a merge commit
./gametime validate                    # your plans still match the content format
```

If you run the planning app, also rebuild and restart it (README, "Update"):

```sh
docker build -t sloppipe:$(git rev-parse --short HEAD) sloppipe/
# <stack-dir>/.env: SLOPPIPE_IMAGE=sloppipe:<new short-sha>
diff sloppipe/deploy/compose.yaml <stack-dir>/compose.yaml   # copy over if changed, keep your edits
cd <stack-dir> && docker compose up -d
```

and reinstall the commit service when `sloppipe/deploy/sloppipe-committer`,
`sloppipe/deploy/install-committer.sh` or `sloppipe/deploy/systemd/` changed (`git diff --stat ORIG_HEAD HEAD -- sloppipe/deploy` shows it).

Kits: `./gametime doctor` tells you when a kit's pinned tools changed; run
`./gametime setup --kit <kit>` again for those.

## Changes that need action

Newest first. Each entry says what changed, who is affected and what to do.

### 2026-12-18: license added

Nothing to do. The repository now has a [`LICENSE`](../LICENSE): free for any use, your games are
yours to sell, and nobody may charge others for SlopPipe itself. Keep the file when you share a copy.

### 2026-12-17: first snapshot

Nothing to do. Set up from the README.
