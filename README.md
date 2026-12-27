# gametime + SlopPipe

gametime is a workspace for making games with coding agents: one command-line tool (`./gametime`)
drives a set of platform kits that build, test and capture real games, from NES and Game Boy ROMs to
browser and desktop games. SlopPipe is the planning side: a phone-friendly web app where you keep
ideas, game concepts, design pages, mood boards and goals as plain files in this repo, so you and your
agents work from the same plan. Everything is files and git; the app is an optional view on top.

- Walkthroughs for every flow, with screenshots: [the docs site](https://sloppipe.github.io/sloppipe/).
- What changed and what you need to do after pulling: [`docs/UPDATING.md`](docs/UPDATING.md).
- Fastest command list: [`QUICKSTART.md`](QUICKSTART.md).

## What you get

| Part | Where | Start with |
|---|---|---|
| Platform kits (toolchain, headless emulator harness, scripted tests, screenshots, release gate) | `platforms/<kit>/` | `./gametime kits` lists every kit with its real targets and recipes |
| Game recipes (what kind of game a starter is) | `recipes/` | `./gametime recipes` |
| Which kit fits a request, what is proven | `docs/CHOOSING.md`, `docs/CAPABILITIES.md` | |
| Your games | `games/<slug>/` (empty in a fresh clone) | `./gametime new` |
| Your plans (ideas, concepts, pages, mood boards, goals) | `content/` (format: `docs/sloppipe/CONTENT.md`) | `./gametime idea`, or the app |
| SlopPipe web app | `sloppipe/` | [Run the planning app](#run-the-planning-app-sloppipe) |
| Agent instructions, skills and hooks | `AGENTS.md`, `.agents/`, `.claude/`, `.codex/` | [Work with a coding agent](#work-with-a-coding-agent) |

## Requirements

- Linux on x86_64 (all checks run headless; no display needed).
- Python 3 (the CLI is standard library only), Git, and Git LFS (`git lfs install` once per user:
  reference images and other files in your plans are stored with LFS).
- Per kit: whatever `./gametime doctor` lists as missing. Typical: `gcc`, `g++`, `make`, `uv`, and
  Docker for the Genesis and Game Boy Advance kits. Kits install their SDKs and emulators themselves, into
  the gitignored `.cache/`, only when you run `setup`.
- For the planning app: Docker with the Compose plugin, on x86_64 or 64-bit ARM (the ready-made
  image covers both). Bun only if you want to develop the app.
- Optional: a coding agent CLI (Claude Code or Codex). Nothing requires one.

## Quick start: make a game

```sh
git clone -o upstream <shared-repo-url> gametime && cd gametime
./gametime doctor                       # what each kit has and lacks; never installs
./gametime setup --kit nes              # once per kit: pinned, checksummed installs into .cache/
./gametime new leap-frog --kit nes      # -> games/leap-frog from the kit's starter
./gametime build leap-frog
./gametime test leap-frog               # boots the ROM in two emulators, replays scenarios, captures
./gametime play leap-frog               # prints the artifact and how to play it
```

`./gametime new` takes `--target` and `--recipe` (see `./gametime kits`). Put your own brief for a
game in `games/<slug>/docs/brief.md`. `./gametime preview <slug>` saves screenshots and
`./gametime release <slug>` copies the artifact to its release folder only after the kit's gate passes.
Each kit's `README.md` has its own commands and gotchas.

The clone command names the shared repository `upstream`, so that `origin` stays free for your own
private repository (see [the commit service](#7-the-commit-service)).

## Run the planning app (SlopPipe)

The app runs in Docker next to a PostgreSQL database. It reads and writes the `content/` folder of a
checkout of this repo on the same machine. A small host-side service (the commit service) turns your
saves into git commits and pushes them. Full details: [`sloppipe/README.md`](sloppipe/README.md).

You do not build anything: every update of the shared repository is also a release with a ready
image, `ghcr.io/sloppipe/sloppipe`, tagged with its date version (for example `2026.12.18`) and
`latest`. The [releases page](https://github.com/sloppipe/sloppipe/releases) lists them.

Placeholders below: `<repo-dir>` is your clone (absolute path), `<stack-dir>` a folder for the
running stack (for example `stacks/sloppipe` in your home folder), `<server-ip>` the address you open in the browser.

### 1. The checkout the app will use

Use a clone you keep on `main`, with Git LFS set up:

```sh
git lfs install                      # once per user
git -C <repo-dir> lfs pull           # fetch any LFS files
```

The app's plans live in that checkout. Agents may work in the same checkout or in worktrees of it.

### 2. Get the image

```sh
docker pull ghcr.io/sloppipe/sloppipe:latest   # `docker compose up` would also pull it on first start
```

Changing the app itself? Build your own image instead, and put its tag in `SLOPPIPE_IMAGE` (step 3):
`docker build -t sloppipe:$(git -C <repo-dir> rev-parse --short HEAD) <repo-dir>/sloppipe/`.

### 3. Create the stack folder

```sh
mkdir -p <stack-dir>/run && cd <stack-dir>
cp <repo-dir>/sloppipe/deploy/compose.yaml compose.yaml
cp <repo-dir>/sloppipe/deploy/.env.example .env && chmod 600 .env
```

Fill in `.env`:

| Key | Value |
|---|---|
| `SLOPPIPE_IMAGE` | leave empty to run the latest release. To stay on one release, set `ghcr.io/sloppipe/sloppipe:<version>`; for your own build, its tag |
| `POSTGRES_PASSWORD` | a random secret: `openssl rand -hex 32` |
| `BETTER_AUTH_SECRET` | a second random secret, at least 32 characters: `openssl rand -hex 32` |
| `SLOPPIPE_LAN_ORIGINS` | every address you will type in the browser, exactly `scheme://host:port`, comma-separated, for example `http://<server-ip>:3230`. Requests for any other address are refused. |
| `SLOPPIPE_REPO_DIR` | `<repo-dir>`, absolute |
| `SLOPPIPE_UID`, `SLOPPIPE_GID` | the owner of the checkout: `id -u` and `id -g` |
| `PUBLIC_BASE_URL`, `OIDC_*` | leave empty for now (see [Login](#8-optional-login-with-openid-connect)) |

To write the secrets without them showing on screen:

```sh
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 32)|" .env
sed -i "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -hex 32)|" .env
```

### 4. Check the compose file

`compose.yaml` works as it is on a machine with no other SlopPipe. Adjust it when you need to:

- **Port:** it publishes `0.0.0.0:3230`, which every device on your network can reach. To keep it
  on one interface, use `127.0.0.1:3230:3000` or `<server-ip>:3230:3000`. Keep `SLOPPIPE_LAN_ORIGINS`
  in step with the address and port.
- **Names:** the project, containers, network and database volume are all called `sloppipe...`.
  Running a second copy on the same machine means renaming all of them (and a second port).
- **Network:** Docker picks the subnet. If `docker compose up` fails with "all predefined address
  pools have been fully subnetted", add a free private `/28` under `networks.sloppipe`:
  `ipam: {config: [{subnet: <free-subnet>/28}]}` (check `docker network inspect` output first).

The container sees the checkout read-only, except `content/`, which it may write.

### 5. Start it and check it

```sh
cd <stack-dir>
docker compose up -d                          # pulls the image if needed; the app migrates its database on start
docker compose ps                             # both containers "healthy" after ~20 s
curl -fsS http://<server-ip>:3230/api/health  # {"status":"ok","checks":{"database":"ok"}}
```

Open `http://<server-ip>:3230` on your phone or computer. Login is off at first, so the address
must be one of `SLOPPIPE_LAN_ORIGINS`. More addresses (for example a VPN address) can be added in
the app under Settings.

### 6. Back up

| What | How |
|---|---|
| Your plans | They are git commits in `<repo-dir>`; the commit service pushes them to your remote. Reference files go with Git LFS (`git lfs push --all origin` to be sure). |
| App settings and the search index | `docker compose exec -T sloppipe-db pg_dump -U sloppipe -Fc sloppipe > sloppipe-$(date +%F).dump`. Restore into the running stack: `docker compose exec -T sloppipe-db pg_restore -U sloppipe -d sloppipe --clean --if-exists < <file>`. The index rebuilds itself from the files, so losing the database loses only settings. |
| Secrets | Keep a copy of `<stack-dir>/.env` somewhere private. |

### 7. The commit service

When you save in the app, it writes the files and drops a request in `<stack-dir>/run/`. The commit
service, a systemd user service on the host, then validates the content with the committed
`./gametime validate`, commits only paths under `content/` (your saves in one commit, anything else changed under
`content/` in a second one), and pushes `main` to one remote. It never force-pushes, and skips
when the checkout is not on `main` or a merge or rebase is in progress. It needs `bash`, `git`,
`git-lfs`, `python3` and `flock` on the host, and a git identity (`user.name`, `user.email`) in the
checkout; it uses the checkout's own signing settings.

Decide where your plans are pushed before you enable it. They are yours: do not push them to the
shared repository.

```sh
git -C <repo-dir> remote add origin <your-private-repo-url>   # the service pushes to "origin"
```

No private repository? Then add `--no-push` to the `ExecStart=` line of
`<stack-dir>/systemd/sloppipe-committer.service` after installing (step below), and back up
`<repo-dir>` yourself.

Install and enable:

```sh
<repo-dir>/sloppipe/deploy/install-committer.sh <stack-dir> <repo-dir>   # copies files; units stay disabled
systemctl --user link <stack-dir>/systemd/sloppipe-committer.service \
  <stack-dir>/systemd/sloppipe-committer.path <stack-dir>/systemd/sloppipe-committer.timer
systemctl --user daemon-reload
systemctl --user enable --now sloppipe-committer.path sloppipe-committer.timer
loginctl enable-linger "$USER"          # so it runs while you are logged out (may ask for a password)
```

The install script also marks `<repo-dir>` as the live checkout (`git config gametime.live true`), which is
what tells coding agents not to switch branches, stash or rebase there.

It runs on every save (the `.path` unit) and every 10 minutes (the timer). Check it:

```sh
systemctl --user start sloppipe-committer.service                  # one run now
journalctl --user -u sloppipe-committer.service -n 20 --no-pager   # "owner commit ..." / "pushed main ..."
git -C <repo-dir> log -3 --format='%h %s'
cat <stack-dir>/run/committer-status.json                          # last run and its result
```

The app shows the same status under Settings → Commit service. To be told about a failed push or
validation, a new proposal or a plan-rule break, put a command in
`<stack-dir>/committer/committer.env` as `SLOPPIPE_NOTIFY_CMD=<command>`; the message is added as
its last argument.

### 8. Optional: login with OpenID Connect

With login on, every page needs a session from your OpenID Connect provider (the app was built
against Pocket ID; any provider with a discovery URL should work). You need an HTTPS address that
reaches the app (a reverse proxy or tunnel) and a client at your provider:

1. At the provider, create a client with the redirect URL
   `<public-url>/api/auth/oauth2/callback/pocket-id`, and allow only your own account to use it:
   anyone the provider lets in gets full access to the app.
2. In `.env`: `PUBLIC_BASE_URL=<public-url>` (https), `OIDC_DISCOVERY_URL` (the provider's
   `.well-known/openid-configuration` URL), `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`.
3. `docker compose up -d`, then turn on Settings → Login in the app.

Requests that arrive through the public address always need a session; while login is off the app
refuses them outright.

### 9. Update

Read [`docs/UPDATING.md`](docs/UPDATING.md) first for anything extra a change needs. Then:

```sh
cd <repo-dir>
git pull --no-rebase upstream main
diff <repo-dir>/sloppipe/deploy/compose.yaml <stack-dir>/compose.yaml   # copy it over if it changed, keep your edits
cd <stack-dir>
docker compose pull                           # the new release image
docker compose up -d
```

Pinned a release in `SLOPPIPE_IMAGE`? Change it to the new version first. Running your own build?
Build again from the updated checkout and set its tag instead of pulling.

If `sloppipe/deploy/sloppipe-committer`, `install-committer.sh` or `sloppipe/deploy/systemd/`
changed, run
`install-committer.sh` again (and re-add `--no-push` if you use it), then
`systemctl --user daemon-reload` and
`systemctl --user restart sloppipe-committer.path sloppipe-committer.timer`.

### 10. Stop or remove

```sh
cd <stack-dir> && docker compose stop            # stop; `docker compose up -d` starts again
systemctl --user disable --now sloppipe-committer.path sloppipe-committer.timer
systemctl --user disable sloppipe-committer.service
docker compose down                              # remove containers and network, keep the database
docker compose down -v                           # also delete the database (settings and index only)
docker image rm ghcr.io/sloppipe/sloppipe:latest   # or the tag in SLOPPIPE_IMAGE
```

Your plans stay in `<repo-dir>/content/` and its git history in every case.

## Use it day to day

| Where | What |
|---|---|
| Inbox | Capture an idea in a line (Ctrl+Enter saves), with links, tags, photos or files. Archive it, promote it to a game concept, or tap **Make it a game**: one step that creates the concept and records which kit and recipe you want. |
| Search | Everything in your plans: ideas, games, pages, notes, proposals, goals, mood boards (`/` jumps there). |
| Games | Each concept has design pages from templates (pitch, pillars, mechanics, story, levels, art, audio, then tech, scope, risks, UX, playtest plan, release, devlog, postmortem, and free pages), a mood board of references with notes, goals and milestones, agent notes and proposals. A concept shows a **Start building** card: pick a kit and recipe, then tell your agent "start building <slug>" (or run the command it shows). |
| Goals | Milestones can sit on a gate (prototype, vertical slice, content complete, release candidate, release). An agent can mark one done only with a passing test result of the game; you review the proof and accept it. A gate passes when all its milestones are done, proven and accepted. |
| Feedback | Notes from playing a build: yours (from the game overview or a build page, with stars and a photo), your agents', and your playtesters'. Triage in bulk, tie entries to milestones, close them when fixed. |
| Game settings | The agent mode for the game and page locks (below), and whether a release must wait for its gates. A concept an agent created from the terminal shows "not reviewed yet": review it there once before editing. |
| Studio | Each kit's last selftest (marked stale when the kit changed since), your builds, test results, captures and downloads; browser builds play in a sandboxed frame. A build page makes **playtest links**: a page where someone without an account plays that one build and leaves feedback; each link expires, can cap responses and can be turned off. |
| Changes | What changed since you last looked, who changed it (you, an agent, or outside the app), and revert. |
| Settings | Login, whether playtest links work without sign-in, extra network addresses, the commit service's last run, light or dark. |

Agent modes, per game: **open** (agents edit pages directly and may write the whole concept),
**guided** (agents write proposals; you accept or reject them with a diff), **strict** (agents only
read). A **locked** page is read-only for agents in every mode. In every mode agents may add notes
and inbox ideas, and never change a game's settings, its baseline or its decision log.
`./gametime plancheck` fails when a page changed against these rules, and `./gametime release`
refuses to ship until it passes.

The same plans from a terminal: `./gametime idea "..."`, `concept <slug> --from-idea <id>`,
`page <slug> <template>`, `write ...`, `propose ...`, `note <slug> "..."`, `goal`, `milestone`,
`gates <slug>`, `feedback <slug> add|list|resolve`, `context <slug>`, `validate`, `plancheck`.
When a concept is ready, `./gametime new <slug> --kit <kit>` makes it a kit game; with a start
request from the app, plain `./gametime new <slug>` uses the kit and recipe you picked there.

Web games from the `phaser`, `playcanvas` and `ink` kits are static folders: host the build
anywhere, or share one build through a playtest link.

## Work with a coding agent

Open the repo in your agent and ask in plain words ("plan a game from my lighthouse idea",
"make it a Game Boy puzzle game", "playtest it"). The agent reads [`AGENTS.md`](AGENTS.md) (Claude
Code through `CLAUDE.md`). Workflows are skills in `.agents/skills/` (linked for Claude Code from
`.claude/skills/`), with agent types in `.claude/agents/`. Project hooks (`.claude/settings.json`,
`.codex/hooks.json`) ask `./gametime guard` before an agent writes or runs a command, so the agent
modes and locks above hold even when an agent forgets them. Let an agent start with
`./gametime brief` and `./gametime context <slug>`.

## Security notes

- With login off, anyone who can reach the port can read and change your plans. Keep the port on
  your own network or VPN, and never expose it to the internet without login.
- The app container can write only the `content/` folder of your checkout. The commit service runs
  as your user, commits only `content/` and pushes with your credentials, so anything someone
  writes through the app ends up in your history and your remote.
- Plans are also instructions for your agents: an agent reads pages and notes as context. Only let
  people you trust edit them.
- A playtest link lets anyone who has it play that one build and post text feedback (size-limited,
  rate-limited, capped if you set a cap) until it expires or you turn it off. Feedback text is
  shown as plain text and lands in your plans like any other entry: read it before an agent does.
- Secrets live only in `<stack-dir>/.env`. Never commit it.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Browser shows 403 | The address is not in `SLOPPIPE_LAN_ORIGINS` (scheme, host and port must match exactly). Edit `.env`, then `docker compose up -d`. |
| Container not healthy | `docker compose logs sloppipe`. A missing `.env` value is named in the error. |
| `docker compose pull` says "manifest unknown" or "not found" | The tag in `SLOPPIPE_IMAGE` does not exist. Use a version from the releases page, or leave it empty for `latest`. |
| A save says validation failed | Run `./gametime validate` in `<repo-dir>`; it names the file and the rule. |
| Saves are not committed | `journalctl --user -u sloppipe-committer.service -n 50`. The checkout must be on `main` with no merge in progress; a failed push is retried on the next run. |
| "does not match its sha256" or tiny text files instead of images | Git LFS is missing: `git lfs install && git lfs pull`. |
| Saves fail with a permission error | `SLOPPIPE_UID`/`SLOPPIPE_GID` must own `<repo-dir>/content`. |
| A kit command exits 4 | A tool is missing: run the `./gametime setup --kit <kit>` it prints. |
| Docker "address pools have been fully subnetted" | Give the network an explicit free subnet (step 4). |

## License

Use, change and share this for any purpose, including at work and in a business. Games you make with
it are yours, and you may sell them. The one thing you may not do is charge other people for SlopPipe
itself: no selling copies, and no paid hosting or paid service that is in substance this software.
The terms are in [`LICENSE`](LICENSE): the MIT License with the Commons Clause condition and an
exception for your games. Because of that one limit it is source-available, not "open source" in the
strict sense.

## What changed

[`docs/UPDATING.md`](docs/UPDATING.md) lists changes that need you to do something, newest first,
and the update steps.
