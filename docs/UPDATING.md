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

### 2026-12-24: mark the served checkout live; new `land`, `next` and `test --record`

Affects you if coding agents work in your checkout.

- **Mark the checkout the app serves.** The agent guards used to treat every main checkout as live.
  That is now declared with a git setting. Reinstalling the commit service sets it
  (`sloppipe/deploy/install-committer.sh <stack-dir> <repo-dir>`), or set it yourself:

  ```sh
  git -C <repo-dir> config gametime.live true
  ```

  Nothing breaks if you do not: unset still counts as live, and `./gametime brief` says "assumed".
  In a clone that nothing serves (a laptop copy, a cloud session) set it to `false`, and agents
  there work on their branch without a worktree.
- **Merging agent work.** `./gametime land <branch>` replaces a hand-made `git merge` of a
  `work/...` branch: it refuses plan changes on the branch and tests the games it touches before
  the merge is committed. `./gametime test <slug> --record <milestone> [--done]` tests and records
  the evidence in one step, and `./gametime next <slug>` says what the next step for a game is.
- **Stricter guard.** In the live checkout agents are now also stopped from `git rebase`,
  `git pull --rebase`, `git commit --amend`, `git checkout -f`, `git add -u` and `git add content`,
  and everywhere from pushing a `+refspec` or deleting `main`. If a script of yours drives an agent
  with one of these, change it to a merge or a new commit.
- **Hook failures are visible.** A hook that cannot run its check still lets the step through, but
  now reports it and logs to `.cache/hooks.log` (ignored by git).
- **CI.** Pull requests run the CLI tests and the content checks, and a release is published only
  from a commit that passes them. If your fork publishes its own image, a red CI run now blocks it.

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
