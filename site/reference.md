# Reference

## Commands

`./gametime --help` lists every command, and `./gametime <command> --help` its flags. The fastest
list with examples is [`QUICKSTART.md`](https://github.com/sloppipe/sloppipe/blob/main/QUICKSTART.md).

| Group | Commands |
|---|---|
| Look around | `list`, `kits`, `recipes`, `status`, `doctor` |
| Kits | `setup --kit K`, `selftest --kit K` |
| A game | `new`, `build`, `test` (`--record <milestone> [--done]` attaches a passing result as evidence), `play`, `preview`, `release` |
| Plans | `idea`, `concept`, `page`, `write`, `propose`, `note`, `goal`, `milestone`, `gates`, `feedback` |
| Checks | `validate` (content format), `plancheck` (modes and locks), `context <slug>` (what an agent is told), `changes`, `brief` |
| Agent sessions | `next <slug>` (the next step and its skill; what waits on you), `land <branch>` (merge a work branch: no plan changes, tested before the merge is committed), `guard` (what the hooks ask) |

In a git worktree, put `--main` first to run a plan command in the main checkout:
`./gametime --main context pebble-hop`.

Exit codes: `0` ok, `1` a check or test failed, `2` bad input, `3` unsupported, `4` a tool is missing
(the message names the `setup` command).

## Content format

Plans are plain files under `content/`: ideas in `content/inbox/`, each game in
`content/games/<slug>/` (`settings.json`, `pages/`, `goals.json`, `moodboard/`, `proposals/`,
`notes/`, `feedback/`, `baseline.json`), page templates in `content/templates/`. Reference files
(`content/**/files/**`) are stored with Git LFS. The full format is
[`docs/sloppipe/CONTENT.md`](https://github.com/sloppipe/sloppipe/blob/main/docs/sloppipe/CONTENT.md).
Use the commands above rather than writing these files by hand, and run `./gametime validate` after
any hand edit.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Browser shows 403 | The address is not in `SLOPPIPE_LAN_ORIGINS` (scheme, host and port must match exactly). Edit `.env`, then `docker compose up -d`, or add it under Settings, LAN origins. |
| Container not healthy | `docker compose logs sloppipe`. A missing `.env` value is named in the error. |
| Yellow bar "Commit service has not reported yet" | The commit service is not installed or not running: [Install, step 5](./install#_5-the-commit-service). |
| A save says validation failed | Run `./gametime validate` in the checkout; it names the file and the rule. |
| Saves are not committed | `journalctl --user -u sloppipe-committer.service -n 50`. The checkout must be on `main` with no merge in progress; a failed push is retried on the next run. |
| Tiny text files instead of images, or "does not match its sha256" | Git LFS is missing: `git lfs install && git lfs pull`. |
| Saves fail with a permission error | `SLOPPIPE_UID` and `SLOPPIPE_GID` must own `<repo-dir>/content`. |
| "This concept has not been reviewed yet" | An agent made it from the terminal. Open the game's Settings and record your review ([details](./idea-to-game#a-concept-made-by-an-agent)). |
| A kit command exits 4 | A tool is missing: run the `./gametime setup --kit <kit>` it prints. |
| Evidence shows `stale` | The game changed after the test. Run `./gametime test <slug>` and record the milestone again. |
| `release` refuses | The plan check failed, or Release gates is on and a gate is open. The message says which. |
| Docker "address pools have been fully subnetted" | Give the compose network an explicit free private `/28` subnet (see the README). |

## Updating

Each update arrives as one commit on `main`.
[`docs/UPDATING.md`](https://github.com/sloppipe/sloppipe/blob/main/docs/UPDATING.md) lists the
changes that need you to do something, newest first. The steps for the app are on the
[Install page](./install#update). After pulling, run `./gametime validate`, and
`./gametime doctor` to see which kits need `setup` again.

## License

You may use, change and share this for any purpose, including at work and in a business. Games you
make with it are yours, and you may sell them. The one thing you may not do is charge other people
for SlopPipe itself: no selling copies, and no paid hosting or paid service that is in substance
this software. The terms are in
[`LICENSE`](https://github.com/sloppipe/sloppipe/blob/main/LICENSE): the MIT License with the Commons
Clause condition and an exception for your games. Because of that limit it is source-available, not
open source in the strict sense.

## About these docs

The site is built from the `site/` folder of the repository with VitePress. A change to a flow
updates the matching page in the same change.
