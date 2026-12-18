# Updating

How to bring a clone and a running SlopPipe stack up to date, and the changes that need you to do
something. Every update arrives as one commit on `main` whose message lists what changed.

## Every time

```sh
cd <repo-dir>
git pull --no-rebase upstream main     # your own plan commits stay; this makes a merge commit
./gametime validate                    # your plans still match the content format
```

If you run the planning app, also pull its new image and restart it (README, "Update"):

```sh
diff sloppipe/deploy/compose.yaml <stack-dir>/compose.yaml   # copy over if changed, keep your edits
cd <stack-dir> && docker compose pull && docker compose up -d
```

A pinned `SLOPPIPE_IMAGE` gets the new version first; an image you build yourself is rebuilt and its
tag set instead of pulling.

and reinstall the commit service when `sloppipe/deploy/sloppipe-committer`,
`sloppipe/deploy/install-committer.sh` or `sloppipe/deploy/systemd/` changed (`git diff --stat ORIG_HEAD HEAD -- sloppipe/deploy` shows it).

Kits: `./gametime doctor` tells you when a kit's pinned tools changed; run
`./gametime setup --kit <kit>` again for those.

## Changes that need action

Newest first. Each entry says what changed, who is affected and what to do.

### 2026-12-18: ready-made app image, no more building

Affects you if you run the planning app. Every update is now also a release with a ready image for
x86_64 and 64-bit ARM, `ghcr.io/sloppipe/sloppipe:<version>` and `:latest` (versions are dates, for
example `2026.12.18`; the releases page of the shared repository lists them). `compose.yaml` uses
that image unless `.env` says otherwise.

1. After `git pull`, copy the new `sloppipe/deploy/compose.yaml` over `<stack-dir>/compose.yaml`
   (keep your own port or subnet edits). The only change is the `image:` line, which now reads
   `${SLOPPIPE_IMAGE:-ghcr.io/sloppipe/sloppipe:latest}`.
2. In `<stack-dir>/.env`, empty the value: `SLOPPIPE_IMAGE=`. To stay on one release instead, set
   `SLOPPIPE_IMAGE=ghcr.io/sloppipe/sloppipe:<version>`.
3. `cd <stack-dir> && docker compose pull && docker compose up -d`.
4. Optional: delete the images you built before (`docker image ls sloppipe`, then
   `docker image rm sloppipe:<short-sha>`).

Building the app yourself still works: keep your own tag in `SLOPPIPE_IMAGE` and skip steps 2 to 4.

### 2026-12-18: license added

Nothing to do. The repository now has a [`LICENSE`](../LICENSE): free for any use, your games are
yours to sell, and nobody may charge others for SlopPipe itself. Keep the file when you share a copy.

### 2026-12-17: first snapshot

Nothing to do. Set up from the README.
