# SlopPipe

The studio's phone-first web app over this repo: ideas inbox, game entries, kit and build status,
and content changes. It reads and writes the repo's `content/` tree (contract:
`docs/sloppipe/CONTENT.md`); a host-side committer turns saved content into commits.

Bun · strict TypeScript · TanStack Start · PostgreSQL 18 + Drizzle · Better Auth (Pocket ID OIDC)
· Tailwind 4. Exact version pins in `package.json`.

## Run, test, build

```sh
bun install
bun run dev                 # Vite dev server; needs a Postgres at DATABASE_URL (see src/env.ts)
bun run typecheck
bun run test                # unit tests: access policy, paths, writes, git, front matter, builds
bun run test:db             # DB tests in a throwaway postgres:18 container (docker run --rm)
bun run build               # .output/ (nitro node-server)
docker build -t sloppipe:$(git rev-parse --short HEAD) .
node scripts/screenshots.mjs BASE_URL [OUT_DIR] [ROUTE...]   # phone + desktop, light + dark
node scripts/e2e-acceptance.mjs BASE_URL CONTENT_ROOT [--committer PATH] [--shots DIR]
```

`test:db` starts its own container on a loopback port and stops it by id. Never point
`TEST_DATABASE_URL` at a database that holds real data: the tests drop and recreate the schema.

The screenshot script reuses the phaser kit's Playwright and Chromium from `.cache/kits/phaser/`
(`./gametime setup --kit phaser`); it downloads nothing. It fails on page errors, console errors,
non-2xx responses and sideways overflow. From a worktree without the kit cache, point
`SLOPPIPE_PLAYWRIGHT_CORE` and `PLAYWRIGHT_BROWSERS_PATH` at the main checkout's cache.

### End-to-end acceptance (`scripts/e2e-acceptance.mjs`)

Drives the end-to-end acceptance checks (numbered 2-5 in the script) through the real UI (phone viewport,
headless Chromium) with the real `./gametime` CLI acting as the agent, and asserts on the files on
disk: capture an idea with an image, promote it, edit the pitch, add a mood-board link with a
note, add a milestone (2); context pack, open-mode agent commit, feed shows it, revert from the
feed (3); guided proposal accepted, another rejected (4); strict agent edit and a page locked from
the UI both fail `./gametime plancheck` naming the page (5). Each run uses new `e2e-<run>-*` slugs.


It only runs against a scratch clone, by construction:

1. `CONTENT_ROOT` must hold an untracked `.sloppipe-e2e-scratch` marker (create it only in a
   scratch clone; add it to that clone's `.git/info/exclude`). A tracked marker is refused.
2. The script writes a fresh nonce into the marker and reads it back through
   `BASE_URL/api/file/.sloppipe-e2e-scratch`, so the server must be serving that same root.
3. With `--committer PATH` (and `SLOPPIPE_REQUEST_DIR` = the server's `COMMIT_REQUEST_DIR`) every
   remote of the clone must be a local path; after each owner save it runs the committer and checks
   for a signed owner commit containing the saved path, pushed to the scratch remote.

Scratch setup, all under the worktree's ignored `.cache/scratch/<name>/`:

```sh
git clone -q --no-local <worktree> <scratch>/repo
git clone -q --bare --no-local <scratch>/repo <scratch>/remote.git   # seeds the remote without a push
git -C <scratch>/repo remote set-url origin <scratch>/remote.git && git -C <scratch>/repo fetch -q origin
touch <scratch>/repo/.sloppipe-e2e-scratch && echo /.sloppipe-e2e-scratch >> <scratch>/repo/.git/info/exclude
docker run --rm -d -e POSTGRES_USER=sloppipe -e POSTGRES_DB=sloppipe -e POSTGRES_PASSWORD=<pw> \
  -p 127.0.0.1:<pg-port>:5432 postgres:18.7-alpine            # stop it later by container id
bun run build && bun build scripts/migrate.mjs --target=node --outfile=.output/migrate.mjs
NODE_ENV=production PORT=<port> HOST=127.0.0.1 DATABASE_URL=postgresql://sloppipe:<pw>@127.0.0.1:<pg-port>/sloppipe \
  BETTER_AUTH_SECRET=<32+ random> SLOPPIPE_LAN_ORIGINS=http://127.0.0.1:<port> \
  CONTENT_ROOT=<scratch>/repo COMMIT_REQUEST_DIR=<scratch>/run node scripts/start.mjs
SLOPPIPE_REQUEST_DIR=<scratch>/run node scripts/e2e-acceptance.mjs http://127.0.0.1:<port> <scratch>/repo \
  --committer deploy/sloppipe-committer
```

## Deploy

`deploy/compose.yaml` and `deploy/.env.example` are copies of the running stack's files. The stack
dir holds `compose.yaml`, a mode-600 `.env`, `run/` (the commit-request drop and the committer's
status file) and, once installed, `committer/` (script, mode-600 `committer.env`, private
`state/`) and `systemd/`.

Mounts (review B1: the container must never change the CLI, kits, docs, `.gitattributes` or git).
The checkout is read-only; only `content/` is read-write; the CLI's hash cache goes to tmpfs:

```yaml
    environment:
      GAMETIME_STATE_DIR: /tmp/gametime-state
    volumes:
      - ${SLOPPIPE_REPO_DIR:?set SLOPPIPE_REPO_DIR in .env}:/content:ro
      - ${SLOPPIPE_REPO_DIR}/content:/content/content
      - ./run:/run/sloppipe
```

Everything the app writes is under `content/` (atomic-write temp files in `content/.sloppipe-tmp/`,
removed when empty) or in `run/`. `scripts/ro-mount-proof.sh SCRATCH_DIR REPO IMAGE [BUILD_DIR]`
proves it: a scratch clone, a throwaway Postgres and the image with exactly these mounts and the
compose hardening, then the full e2e run through the UI with the host committer (capture with a
file, promote, page save, mood-board link and upload, milestone, agent flows, index rebuild,
Studio, a playable build in the play frame), then host-side checks that nothing outside
`content/` changed and that the container cannot write `gametime`, `.gitattributes` or `.git`.

Image: `deploy/compose.yaml` runs `${SLOPPIPE_IMAGE:-ghcr.io/sloppipe/sloppipe:latest}`. Empty
`SLOPPIPE_IMAGE` means the latest release; set it to pin a release (`ghcr.io/sloppipe/sloppipe:<version>`)
or to run an image built from a checkout (`sloppipe:<short-sha>`).

1. Copy `deploy/compose.yaml` over `<stack-dir>/compose.yaml` if it changed.
2. Released image: `cd <stack-dir> && docker compose pull`. Own build instead: on `main` in the repo
   `docker build -t sloppipe:<short-sha> sloppipe/`, then `SLOPPIPE_IMAGE=sloppipe:<short-sha>` in
   `<stack-dir>/.env`.
3. `cd <stack-dir> && docker compose up -d`. The app applies its migrations on start; there is no
   migrations container.
4. `curl -fsS -H 'Origin: http://<lan-host>:<port>' http://<lan-host>:<port>/api/health`.

Releases: every snapshot pushed to the shared repository's `main` runs `.github/workflows/release.yml`
there. It takes the date version from the snapshot's `.export.json` (`YYYY.MM.DD`, then `.1`, `.2`
for more releases on one day; a commit that already has a release keeps it), builds the image,
smoke-tests the linux/amd64 build against a throwaway PostgreSQL (`.github/scripts/smoke.sh`: the
compose mounts and hardening, health check, two pages, migrations), and only then pushes linux/amd64
and linux/arm64 as `ghcr.io/sloppipe/sloppipe:<version>` and `:latest`, tags `v<version>` and creates
the GitHub Release. Pushes to `ci/**` branches build and smoke-test but publish nothing.


Committer (once, then again whenever `deploy/sloppipe-committer`, `deploy/install-committer.sh` or
`deploy/systemd/*` change):

```sh
<repo>/sloppipe/deploy/install-committer.sh <stack-dir> <repo> [remote]   # copies, leaves units disabled
systemctl --user link <stack-dir>/systemd/sloppipe-committer.service \
  <stack-dir>/systemd/sloppipe-committer.path <stack-dir>/systemd/sloppipe-committer.timer
systemctl --user daemon-reload
systemctl --user enable --now sloppipe-committer.path sloppipe-committer.timer
systemctl --user start sloppipe-committer.service                  # one run now
journalctl --user -u sloppipe-committer.service -n 20 --no-pager   # "committed ..." / "pushed main ..."
git -C <repo> log -3 --format='%h %G? %s'                          # owner commits, signed
```

After a reinstall: `systemctl --user daemon-reload` and `systemctl --user restart
sloppipe-committer.path sloppipe-committer.timer`. The service's PATH comes from the script
(`$HOME/.local/bin` first, where the user-space `git-lfs` lives); linger must be on so the units
run without a login. The lock is `$XDG_RUNTIME_DIR/sloppipe-committer.lock` (the user manager
sets the variable); the notify de-duplication state is `committer/state/notify-state.json`.

The optional third argument is the git remote the committer pushes `main` to (default `origin`); it
is written into the unit's `--remote`. Re-run the installer to change it.


Notifications (install-level, never in tracked config): set `SLOPPIPE_NOTIFY_CMD` in
`<stack-dir>/committer/committer.env` (created mode 600 by the installer, never overwritten). The
service calls it once per NEW condition: a failed push, a failed validate, a new plan-check
violation (per game, rule and path; `invalid` ones are covered by validate), a new pending
proposal, the checkout off `main`. The message is appended as the last argument and
`SLOPPIPE_NOTIFY_KEY` names the condition, for example
`SLOPPIPE_NOTIFY_CMD=/path/to/notify -T SlopPipe -p high -t warning`. A condition that clears and
comes back notifies again; the first run after install records the current conditions without
sending. Unset: conditions are only logged.

Upgrading a stack that predates the read-only mount (the orchestrator runs these; order matters,
the app and the committer change together):

1. `main` must hold a CLI that reads `GAMETIME_ROOT` and ignores dot-directories under `content/`
   (it does from this change on); the committer runs `HEAD:gametime`, never the working tree.
2. `install-committer.sh <stack-dir> <repo> [remote]` (adds `--state-dir`, `EnvironmentFile`, creates
   `committer/state/` and `committer/committer.env`, removes the old `run/committer.lock`), then
   `systemctl --user daemon-reload`.
3. Copy `deploy/compose.yaml` over the stack's (new volume lines and `GAMETIME_STATE_DIR`), pull
   the image (or build one and set `SLOPPIPE_IMAGE`), `docker compose up -d`.
4. `rm -rf <repo>/.sloppipe-tmp` if it is empty (the old temp dir; still gitignored if not).
5. `systemctl --user start sloppipe-committer.service`, then check
   `<stack-dir>/run/committer-status.json` (`"result": "ok"`, `"cli": {"rootOverride": true}`) and
   the Settings page's Commit service block. Optionally set `SLOPPIPE_NOTIFY_CMD`.

Container: runs as the checkout's owner uid, read-only root filesystem, tmpfs `/tmp`, no
capabilities. The checkout is mounted read-only at `/content` with only `content/` read-write over
it. The image has `git` (read-only commands only) and `python3` (for the read-only `./gametime`
commands) and no SSH client or keys.

## Where settings live

| Setting | Where |
|---|---|
| Login on/off, extra LAN origins, theme | UI (Settings), stored in `app_setting` |
| Database URL, auth secret, always-allowed LAN origins | stack `.env` |
| Public URL, Pocket ID discovery URL and client | stack `.env` (install-level; empty until the route and client exist) |
| What the app may write | `src/server/content/allowlist.ts` (single module) |
| What the committer commits | `deploy/content-pathspecs`, read from HEAD (kept equal to the write allowlist by a test) |
| Committer notify command | `<stack-dir>/committer/committer.env` `SLOPPIPE_NOTIFY_CMD` (install-level, mode 600) |

## Access invariants

Enforced twice: by `server/access.ts` (nitro middleware, before anything, static files included:
host and origin rules) and by the request middleware in `src/start.ts` (adds the session rule).
Both use the pure `decideAccess` in `src/server/access/policy.ts`; the matrix is in
`policy.test.ts` and `gate.test.ts`.

1. A request naming the public hostname (Host, X-Forwarded-Host or Forwarded) is never served
   without a valid session. With login off it is refused outright.
2. With login off, only the allowlisted LAN/Tailscale hosts are served, and every non-GET request
   needs an `Origin` that exactly matches an allowed origin on the same side as the Host.
3. With login on, everything except the login flow (`/login`, `/api/auth/*`) and `/api/health`
   needs a session.

Login can only be switched on once Pocket ID is configured. Extra LAN origins must be private or
Tailscale addresses and never the public host.

## Content layer (`src/server/content/`)

| Module | What |
|---|---|
| `allowlist.ts` | Write allowlist `content/**`, deny list, read deny list (`.cache` readable only under `.cache/scratch/`), index and binary globs, size caps, upload types |
| `paths.ts` | `resolveForRead` (realpath containment + deny list), `resolveForWrite` (allowlist, no symlinked component) |
| `write.ts` | `writeContentFile` (atomic: temp in `content/.sloppipe-tmp/`, fsync, rename, temp dir removed when empty; optional sha256 conflict check), `deleteContentFile` |
| `frontmatter.ts` | Contract front matter (`key: <JSON>` per line), `formatContentJson` (2-space, trailing newline) |
| `layout.ts` | `locate(path)` → kind, slug, id per the contract; `slugify` |
| `git.ts` | Read-only git: `gitLog`, `gitShowFile`, `gitDiff`, `gitHead`, `gitBranch`; subcommand allowlist, no optional locks |
| `cli.ts` | `gametimeJson(root, "list" \| "validate" \| "plancheck" \| "context", slug?)`: the reference CLI's JSON; `gametimeText(root, "context", slug)`: the text an agent reads |
| `index-store.ts` | PG index of `content/**`: `rebuildIndex` (one transaction, advisory lock, single-flight), `reindexPath`, `queryIndex`, `indexStatus` |
| `seen.ts` | Per-viewer last-seen markers: `getLastSeen`, `markSeen` |
| `builds.ts` | `listKits` (kit.json + status.json), `listGames`, `findResults`/`readResult` (`result.json`) |
| `entries.ts` | `listEntries`: `content/games/*/settings.json` joined with kit games |
| `commit-request.ts` | `requestCommit` / `pendingCommitRequest`: the committer's trigger file (paths, `subjects`, `mixed`) |
| `root.ts` | `contentRoot`, `contentRootStatus` |
| `owner.ts` | Every owner write (pages, goals, mood board, settings, ideas, concepts, proposals, revert, `recordBaseline`); the only writer of `baseline.json`, per CONTENT.md section 8, bytes equal to the CLI's (`owner.test.ts` runs both) |
| `owner-live.server.ts` | `runOwner(action)`: live context (validator, reindex, commit request), errors as `{ ok: false, code, error }` |
| `changeset.ts` | Apply an action's files under a per-root lock, run `./gametime validate`, roll back when the action adds an error |
| `docs.ts`, `pyjson.ts` | Document paths, hashes and baseline bytes; CLI-identical JSON and front matter |
| `reads.ts` | Read views shared by areas: ideas, goals, board, proposals, notes |
| `upload.ts`, `range.ts` | Reference uploads (`POST /api/upload`), byte ranges for `/api/file` |

The temp dir sits in `content/.sloppipe-tmp/` so the rename never crosses a mount (only `content/`
is writable in the stack). A dot-directory directly under `content/` is never content: `paths.ts`
`isAppInternal` keeps it out of reads, writes and the index, `./gametime validate` skips it, the
committer excludes it from its pathspecs, and `.gitignore` ignores `/content/.*/`. The commit
service's status (`src/server/commit-status/`) is read from `run/committer-status.json`: the shell
shows `CommitBanner` when the last run failed, a push failed, the checkout is off `main`, the
status is over 30 minutes old (or missing), or a game has plan-check violations (linked); Settings
shows the whole status.

## Owner writes

Server functions call `runOwner((ctx) => savePage(ctx, input))` (or any other action in
`owner.ts`). Each action: checks input and `expectedSha256` (conflict when the file changed),
writes its files atomically, records the baseline the way `./gametime owner save|decide` would,
runs `./gametime validate` and restores every file when the action introduced a new error
(errors that already existed elsewhere do not block it), then reindexes the paths and drops a
commit request with a Conventional Commit subject. Unchanged saves are no-ops.

Owner version guard (protects agent modes and locks): an action may only change a key of
`baseline.json` to the hash of bytes it wrote itself, or to the exact hash the owner reviewed
(`reviewed: { docId: sha256 | null }` on `saveGameSettings` and `recordBaseline`). Anything else
refuses the whole action with code `needs-review`, checked before any write and again under the
content lock when the baseline bytes are computed, so an agent edit that lands after the review is
refused rather than recorded. Consequences:

- A game with no `baseline.json` (made outside SlopPipe, for example `./gametime concept` run by an
  agent) refuses every owner write except rejecting a proposal, until the owner reviews and records
  every document (Settings → "no baseline · review", `recordFirstSave`, equal to
  `./gametime owner save`). `createConcept`/`promoteIdea` write their own first baseline, so games
  made in SlopPipe need no extra step. Tests that seed a game with the CLI run
  `./gametime owner save <slug>` (or use `createConcept`) before calling owner writes.
- "Accept current" is `recordBaseline(ctx, { slug, docs: [id], reviewed: { [id]: sha } })`
  (`owner save --doc`). Proposal accepts pass `expectedCurrentSha256` to `decideProposal`,
  checked under the lock (`conflict`).
- UI: `getGame` returns `needsReview` (entry without a valid baseline). The game layout shows a
  banner on every tab ("This concept has not been reviewed yet") whose Review link opens Settings
  with `?review=1`, which starts the first-save review panel. Editing controls on Pages, Mood
  board, Goals and proposal Accept read `useReviewGate()` (`src/components/review-gate.tsx`) and
  stay disabled with its tooltip until the review is recorded; Reject stays available. The Games
  list marks such cards "review". A `needs-review` that still comes back from a save (something
  changed after a review) shows as a toast and, in Settings, reopens the review.

Uploads: the browser posts one file with `uploadFile()` (`src/lib/upload-client.ts`) to
`POST /api/upload` (`target` idea|moodboard, `id`, `file`). The bytes land under the target's
`files/` folder with a sanitised unique name; the type comes from the extension allowlist
(`allowlist.ts` `UPLOAD_TYPES`, no SVG or HTML) and must match the bytes; 50 MiB cap. The caller
then records the file with `updateIdea` (attachments) or `saveMoodboard`, which recompute the
metadata from disk and list the recorded files in the commit request (so the committer attributes
the upload to that save). Removing a file: `saveMoodboard`'s `removeFiles` and `updateIdea`'s
`patch.removeFiles` delete files only inside that board's or idea's own `files/` folder, only when
nothing references them any more (the idea itself after the patch, or any game's mood board).

## Feature areas

Shared files (do not edit from an area branch): `src/functions/app.ts`, `src/functions/games.ts`,
`src/server/content/**`, `src/server/access/**`, `src/components/{ui,form,segmented,toast,confirm-dialog,markdown-editor,diff-view,file-drop,game-nav,content-page,pixel-icons}.tsx`,
`src/lib/**`, `src/routes/_app/games.$slug.tsx`, `games.$slug.index.tsx`, `games.index.tsx`,
`src/db/schema.ts`, `package.json`, `bun.lock`. Each area owns its own files:

| Area | Routes (`src/routes/_app/`) | Functions | Server | Schema |
|---|---|---|---|---|
| A inbox, mood boards, uploads UI | `inbox.*` , `games.$slug.moodboard.*` | `inbox.ts`, `moodboard.ts` | `src/server/inbox/`, `src/server/moodboard/` | `src/db/schema-a.ts` |
| B pages, history, change feed | `games.$slug.pages.*`, `changes.*` | `pages.ts`, `changes.ts` | `src/server/pages/`, `src/server/changes/` | `src/db/schema-b.ts` |
| C studio | `studio*` | `studio.ts` | `src/server/studio/` | none |
| D modes, locks, proposals, goals | `games.$slug.{goals,proposals,settings,notes}.*` | `goals.ts`, `proposals.ts`, `game-settings.ts`, `notes.ts` | `src/server/{goals,proposals,game-settings,notes}/` | `src/db/schema-d.ts` |

New routes are new files next to these (`inbox.$id.edit.tsx`, ...); the route tree is
regenerated by `bun run generate-routes` (commit `src/routeTree.gen.ts`; on a merge conflict in it,
regenerate instead of hand-merging). Per-game pages read the layout's data with `useGame()`.

## Idea to game, and kit evidence

An idea's "Make it a game" promotes it to a concept and records a start request (`settings.json`
`start`: kit, target, recipe) in one owner action; "Decide later" promotes without one. The
concept's Start building card shows the request, the command (`./gametime new <slug>`) and the
sentence for an agent, and disappears once `games/<slug>` exists. The app never scaffolds a game
itself: the checkout is mounted read-only, an agent session on the host runs the command, and
`./gametime brief` lists open start requests.

Studio kit cards mark selftest evidence `stale` (kit files changed after the recorded revision) or
`dirty` (recorded from an uncommitted tree), using read-only git (`src/server/studio/freshness.ts`,
the same rule as `./gametime list`).

`node scripts/e2e-start.mjs BASE_URL CONTENT_ROOT REQUEST_DIR [--shots DIR]` drives idea to game end
to end against a scratch clone.

## Milestone gates and acceptance

A milestone in `goals.json` can sit on a gate (`prototype`, `vertical-slice`, `content-complete`,
`release-candidate`, `release`). Marking it done needs evidence: for a kit game a passing kit test
or release `result.json` of that game. Evidence turns stale when the result file or the game's
source changes. The owner accepts a done milestone on the Goals screen (review panel: scenario
counts, captures, build link); only the app writes `accepted`, and changing the evidence voids it.
A gate passes when every milestone on it is done, proven and accepted. `./gametime gates <slug>`
prints the same track. The per-game setting "Release gates" makes `./gametime release` refuse while
a gate is open; without it the release only prints them.

## Feedback and playtest links

Feedback entries are files under `content/games/<slug>/feedback/` (the game's Feedback tab: filter,
shift-click range select, bulk status, milestone and tag). The owner adds them from the overview,
the Studio build page (stars and a photo, tied to that build) or the CLI; agents add and resolve
them with `./gametime feedback`.

Playtest links (Studio build page, or a game's Feedback, Links) give other people a page to play one
build and leave feedback without an account. Each link is bound to one build, expires in 1, 7 or 30
days, can cap responses and can be turned off. The setting "Playtest links: without sign-in"
(default on) decides whether they bypass login on the public hostname; with login off the public
hostname serves nothing, links included. Links are stored in the database; each response becomes a
feedback file with one commit request. Route rules (`src/server/playtest/`, access invariant 5):
only `/api/playtest/~<token>/` pages, build files and downloads by GET or HEAD and the `feedback`
POST; the token is an HMAC bound to the link's database record; the POST needs an exact same-side
Origin, a urlencoded body of at most 32 KiB, passes a rate limit and claims a response slot
atomically.

`node scripts/e2e-gates-playtest.mjs BASE CONTENT_ROOT REQUEST_DIR SLUG [--shots DIR]` drives the
whole gates and playtest flow against a scratch clone.

## Database migrations

Additive only (new tables, nullable or defaulted columns). Put tables in your area's
`src/db/schema-<letter>.ts`, then `bunx drizzle-kit generate --name <letter>-<topic>` (for
example `0001_a-idea-drafts.sql`). At most one migration per area branch. If `main` gained a
migration after your base, delete yours (the `.sql`, its snapshot and its `_journal.json`
entry), merge `main` and generate again; never renumber or hand-edit the journal. The app applies
migrations on start.

## Play tokens (sandboxed builds with login on)

The studio's play frame has no `allow-same-origin`, so its requests carry no session cookie.
`signPlayToken(id)` (`src/server/access/play-token.server.ts`, default 1 h, max 6 h) mints a
token for one build; load the frame from `playTokenPrefix(id, token)` =
`/api/play/b/<id>/~<token>/`. Both gate layers accept it only for GET/HEAD under that prefix,
after the host rules. Wiring left to the studio integration: the play route must strip the
`~<token>` segment (`parsePlayPath`) and the build CSP must allow that prefix.

## Committer

`deploy/sloppipe-committer` runs on the host as the checkout owner, so commits carry the repo's
own identity and signing. The app never runs a git write.

Trust: the container can write `content/` and `run/` and nothing else, so the committer never runs
or trusts a file from there. It runs the COMMITTED CLI (`git show HEAD:gametime` to a private temp
file, `python3 -I -B`, `GAMETIME_ROOT=<repo>`, clean environment; a committed CLI that predates
`GAMETIME_ROOT` runs through a shim that sets `__file__` to the checkout, logged), reads its
pathspec list from `HEAD:sloppipe/deploy/content-pathspecs`, refuses to commit while any
`.gitattributes` governing `content/` differs from HEAD (and reads attributes with
`--attr-source=HEAD` anyway), never follows a symlink in `run/` (a symlinked request or claimed
file is refused and removed, the status file is replaced by rename), and keeps its lock in
`$XDG_RUNTIME_DIR` and its own state in `committer/state/`.

1. Skips unless the checkout is on `main` with no merge, rebase, cherry-pick or revert in
   progress (the skip is recorded in the status file); one run at a time (`flock`).
2. Claims the app's request: renames `run/commit-request` to
   `run/commit-request.claimed.<time>.<pid>` (atomic), and merges every claimed file left by an
   earlier failed run.
3. Lists dirty paths under `content/`, minus dot-directories directly below it
   (`git status --porcelain -z --no-renames`). Nothing dirty: drops the claimed files, pushes if
   ahead, runs the checks, done.
4. Checks `.gitattributes`, then runs `validate` (committed CLI); on failure it commits nothing and
   keeps the claimed request.
5. Makes up to two commits, each with literal pathspecs (`--pathspec-from-file`, commit-only
   semantics, so whatever else is staged or dirty in the shared checkout is left alone; waits and
   retries while another process holds `index.lock`, never deletes it):
   - **owner**: the dirty paths a request names (exact, or below a `dir/` entry). Subject from the
     request when every merged save gave the same Conventional Commit subject; otherwise a
     generated `docs(content): update ...` and the body lists each save's subject (review B8). A
     subject with a newline or any control character is refused first (B7). Body starts
     `Saved from SlopPipe.`; the message ends with the trailer `SlopPipe-Saved: owner`, which only
     the committer writes (B11). A legacy request without `paths` makes every dirty path the
     owner's.
   - **outside**: every other dirty content path (an agent's uncommitted edits, a terminal edit),
     subject `docs(content): record changes made outside SlopPipe`, body starts
     `Changed in the checkout, not saved from SlopPipe.`, no trailer. Paths a newer request names
     are held back for the next pass.
6. Goes round again (up to 10 passes) while a new request arrived during the run, then
   `git lfs push` and one plain `git push` of `main` to the configured remote (`origin` by default). Never forces; a rejected push is
   retried on the next run.
7. Runs `validate` (unless this run already validated the same tree) and `plancheck --json` with
   the committed CLI, counts pending proposals in HEAD, and writes `run/committer-status.json`:
   `result` (ok, failed, skipped), `reason`, `detail`, `branch`/`onBranch`, `head`, `commits`
   (sha, owner or outside, subject), `push` (ok, failed, not-needed, not-run), `validate` (result,
   counts, first errors), `planCheck` (failing games with their violations), `pendingProposals`
   (total, per game), `cli` (HEAD, GAMETIME_ROOT or shim). Then notifies new conditions. A request
   that arrived after the last pass re-runs the script (at most 3 times).

The change feed (`server/changes/classify.ts`) shows a commit as the owner's only when the last
paragraph of its message holds the line `SlopPipe-Saved: owner`. The old body marker
`Saved from SlopPipe.` still counts for commits whose committer date is before
`OWNER_TRAILER_SINCE` (2026-12-19T00:00:00Z), the date boundary chosen for history written before
the trailer existed; callers that pass no commit date give it no credit. The outside commit and
agent commits show as agent. The app's side: `commit-request.ts` merges paths across saves (up
to 2000) and keeps `subjects` plus a `mixed` flag once saves disagree; `pendingCommitRequest`
also reads claimed files, so Settings and the feed's pending list include a request a failed run
holds. Small known gap: a file the app writes in the milliseconds between a run's status listing
and the app's request rename lands in the outside commit.

Reference files under `content/**/files/**` are stored in Git LFS (root `.gitattributes`). The
committer passes the LFS filter settings per command, so no git config is changed; `git-lfs` must
be on the host `PATH` (the script puts `$HOME/.local/bin` first). The checkout keeps the real
bytes, which `/api/file` serves. The app's own git has no git-lfs, so for a modified reference
file the feed's pending list compares the HEAD pointer's `oid sha256:` with the working bytes
(`binaryChanged` in `server/changes/repo.ts`) instead of trusting `git diff`.

Triggers: a `.path` unit on `run/commit-request` (written by the app) plus a 10-minute timer.
`deploy/install-committer.sh STACK_DIR REPO_DIR [REMOTE]` installs the script and units into the stack dir
and leaves them disabled (steps under Deploy).

`deploy/committer-proof.sh SCRATCH_DIR REPO_DIR` proves it against a scratch checkout and a
scratch bare remote (SCRATCH_DIR must contain `/scratch/`; the scratch clone gets its own empty
`core.hooksPath`, its lock its own runtime dir): unrelated dirty, staged and untracked files, a
held `index.lock`, validation failure (request kept), deletion, no-op, off-main (skip recorded), a
remote that moved on, LFS objects, a concurrent run, owner + agent edits split into two commits, a
timer run with only agent edits, an owner LFS upload, a requested path no longer dirty, glob
characters taken literally, a legacy request, a request written mid-run, a tampered working-tree
`gametime` that must not run (GAMETIME_ROOT and shim modes), a changed root `.gitattributes` and a
new one under `content/` (refused), symlinked request, claimed, status and lock files, a subject
with a newline, a mixed-subject batch, the status file's fields, plan-check and proposal
notifications, notify de-duplication (validate, off-main, push, plan check, proposals), and a
classification check of every commit with the feed's rule.
