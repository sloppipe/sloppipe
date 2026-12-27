# gametime

A game studio workspace. Start game sessions here. Each game lives in its own folder;
platform toolchains and test tools are shared kits that every game on that platform uses.

## Start here
- `./gametime` is the front door: `list`, `doctor`, `setup --kit K`, `new <slug> --kit K`, `build`,
  `test`, `preview`, `release`, `play`, `selftest --kit K`; for planning `context <slug>`, `write`,
  `goal`, `milestone`, `gates`, `feedback`, `changes`; for a session `brief`, `next <slug>` (the
  next step for a game and the skill that takes it) and `land <branch>` (merge a work branch,
  tested first). Fastest commands: `QUICKSTART.md`.
- Which kit/target/recipe fits a request: `docs/CHOOSING.md`. What is proven: `docs/CAPABILITIES.md`.
  How a kit plugs in: `docs/KIT-CONTRACT.md`. Recipes: `recipes/`. Playable examples: `examples/README.md`.
- People who run their own copy start from the root `README.md`. When a change needs them to act
  (deploy files, `.env` keys, mounts, CLI changes), add a dated entry to `docs/UPDATING.md` in the
  same change. A change to a flow (a command, a screen, a button, an install step) updates the
  matching walkthrough page in `site/` in the same change.

## Requests
A request maps to a skill in `.agents/skills/` (Claude Code loads them through `.claude/skills/`;
`/<name>` also works). Each one starts by reading the plan and ends with checks that ran.

| The owner says | Do |
|---|---|
| "make me a game about ...", "build the whole thing", "run with this" | `game-make`: the whole pipeline, questions up front |
| "new idea: ...", "jot this down", a link or image to keep | `game-idea`, then stop |
| "flesh out X", "write the <page> for X", "add a milestone", "propose ..." | `game-plan` |
| "make this a <platform> game", "start building X", "which kit", a start request in `./gametime brief` | `game-start` |
| "build milestone N of X", "work on X", feedback on a build | `game-build` |
| "playtest X", "screenshots of X", "is milestone N met", "triage the feedback" | `game-playtest` |
| "ship X", "release X" | `game-release` |
| "add a <genre> starter to <kit>", "bump <tool>", "selftest the kits" | `kit-work` |
| "add a <platform> kit" | `kit-new` |
| "what did agents change", "anything to review" | `./gametime changes [slug]` |

Agent types for delegated work are in `.claude/agents/`: `game-builder`, `playtester`,
`design-writer`, `kit-builder`.

## Checkouts
- The main checkout is live: SlopPipe serves its `content/` and a commit service commits it. Never
  switch branches there, and never `stash`, `reset --hard`, `clean`, `add -A` or `commit -a` there.
- Which checkout is live is declared: `git config gametime.live true` in the checkout SlopPipe
  serves (the commit service's install script sets it), `false` in an ordinary clone that nothing
  serves, such as a cloud session. Unset counts as live. In a clone declared not live, work on the
  session's branch directly: no worktree is needed, `--main` is a no-op, and plan changes reach the
  owner when that branch is merged to `main`. `./gametime brief` says which kind this checkout is.
- Code (`games/`, `platforms/`, `recipes/`, `sloppipe/`, `lib/`, the CLI) is written in a worktree
  on `work/<topic>` and merged by the orchestrator: the session the owner talks to, never a
  delegated agent. It merges with `./gametime --main land <branch>`, which refuses a branch that
  changes `content/`, runs the tests of the games the branch touches before the merge is committed
  and undoes the merge when one fails; `--record <milestone> [--done]` attaches that result as the
  milestone's evidence. Never rebase or amend in the live checkout.
- Pushing: plain `git push`, never forced. A delegated agent never pushes.
- Protected check: a kit that backs a protected game (`"protected": true` in its settings) is
  changed only when `./gametime test <that game>` passes the same scenarios before and after the
  change and `git status -- games/<that game>` stays clean.
- Plans (`content/`) are read and written in the main checkout, because the owner only sees main:
  from a worktree put `--main` first (`./gametime --main context <slug>`). Commit plan changes by
  explicit paths when your session works in the main checkout; otherwise the commit service
  records them within minutes.
- Project hooks (`.claude/settings.json`, `.codex/hooks.json`, both calling `.agents/hooks/run.sh`)
  enforce these rules and the agent modes through `./gametime guard`. When one blocks you, its
  message names the command to use instead. They fail open and hold no rules of their own. A hook
  that could not run its check says so ("its guard did NOT run") and logs to `.cache/hooks.log`:
  treat that step as unguarded, fix the cause (`./gametime brief` shows the error) and tell the owner.
- `tests/cli/test_skills.py` checks that every `./gametime` command, repo path, skill and agent type
  named in this file, the skills and the agent types exists. Run the CLI tests after editing them.

## Layout
| Path | What |
|---|---|
| `platforms/<kit>/` | Shared kit for one platform: `kit` entry point + `kit.json`, build, harness, release gate, preview tools, starters/template, `README.md`, `VERSIONS.md`, `status.json`. Native scripts stay usable. |
| `games/<game>/` | One real game, editable independently of its kit; `game.json` records kit, target, recipe and starter version. Throwaway projects go in `.cache/scratch/`, never `games/`. |
| `content/` | SlopPipe planning content for every game (ideas, concepts, design pages, mood boards, goals). Never inside `games/`. |
| `sloppipe/` | The SlopPipe web app. |
| `lib/` | Parts of the `./gametime` CLI loaded on demand (agent-session commands). |
| `.agents/`, `.claude/`, `.codex/` | Skills, hooks and agent types for coding agents (see Requests). |
| `site/` | The docs site (VitePress): one walkthrough page per flow, screenshots from a throwaway demo instance; `cd site && bun install --frozen-lockfile && bun run build`. Deployed to GitHub Pages by the docs workflow. |
| `.cache/`, `.venv/` | Shared, gitignored: SDKs and cores (new kits under `.cache/kits/<kit>/`), tool venvs, scratch runs. Only `setup` installs. |

## Starting a new game
1. Pick the kit with `docs/CHOOSING.md`; if none fits, build a kit to `docs/KIT-CONTRACT.md` (pinned toolchain, headless harness with scripted input and screenshots, release gate).
2. `./gametime new <kebab-name> --kit K [--target T] [--recipe R]`, then follow the kit's `README.md`.
3. Put the owner's brief in `games/<name>/docs/brief.md`. Ship milestones with `./gametime release`, which gates first. Don't claim a check passed unless it ran.
4. Improvements that any game could use go back into the kit, not into one game.

## SlopPipe
SlopPipe is the planning workspace and its web UI: the owner's ideas, game concepts and design
live as files in `content/` (format: `docs/sloppipe/CONTENT.md`).
The web app is in `sloppipe/` (see its README). The owner edits content through it, and a host-side
committer commits `content/` on `main`: expect `main` to move under you, and never leave unrelated
changes under `content/` (the committer would record them).
- Before working on a game or concept, read `./gametime context <slug>`; it says what you may change.
- Agent modes per game: `open` (edit freely), `guided` (write proposals with `./gametime propose`;
  the owner accepts them), `strict` (read only). Locked pages are read-only in every mode. Notes
  (`./gametime note`) and ideas (`./gametime idea`) are always allowed.
- Use the `./gametime` helpers (`idea`, `concept`, `page`, `write`, `propose`, `note`) instead of
  hand-writing formats. `write` is the one verb for a plan document: it edits in open mode, proposes
  in guided mode and refuses for strict games and locked pages. Run `./gametime validate` and
  `./gametime plancheck` before committing content.
- Never edit `settings.json`, `baseline.json` or `decisions.jsonl` by hand, and never run
  `./gametime owner` (it is hidden and refuses for agents): those are the owner's. `release` refuses
  when the plan check fails.
- A guided or strict game without `baseline.json`, or any game whose baseline was deleted, fails
  `./gametime plancheck` (rule `baseline`) until the owner records a reviewed save in SlopPipe.
- Milestones can carry a gate. `done` needs passing evidence (for a kit game, a passing kit result
  of that game), and only the owner accepts a milestone, in SlopPipe: never write `accepted`. A gate
  passes when every milestone on it is done, proven and accepted (`./gametime gates <slug>`).
- Playtest feedback lives in `content/games/<slug>/feedback/` and is always writable: add it with
  `./gametime feedback <slug> add "..."`, close the loop with `feedback <slug> resolve <id> --note "..."`.
- To replace your own waiting proposal use `./gametime propose <game> <doc> --supersedes <proposal-id>`;
  never delete proposal files.
- In a worktree or fresh clone, files under `content/**/files/**` may be Git LFS pointers: `validate`
  passes with a "not fetched" warning, and `git lfs pull` fetches them.

## Platforms
One kit per platform; `./gametime kits` lists the live targets and recipes. Request-to-kit map:
`docs/CHOOSING.md`. Proven vs untried: `docs/CAPABILITIES.md`. Not built (Android, N64, ...): `docs/BACKLOG.md`.

| Kit | Targets | Recipes |
|---|---|---|
| `genesis` | md | blank (SGDK 2.11; two-core gate) |
| `gameboy` | dmg, gbc | puzzle |
| `gba` | gba | shmup |
| `nes` | nes | platformer |
| `snes` | snes | scroller |
| `sms` | sms, gg | action-puzzle |
| `atari2600` | a2600 | dodge |
| `ps1` | ps1 | arcade-runner |
| `tic80` | tic80 | score-chase |
| `phaser` | web (installable, offline) | platformer, rhythm, management, roguelite, deckbuilder, idle |
| `playcanvas` | web | collectathon-3d |
| `godot` | linux, windows (export only) | topdown-delivery, racer-3d, platformer, twin-stick |
| `renpy` | linux, windows/mac (packaged only) | visual-novel |
| `ink` | web | interactive-fiction |

Default a retro-looking desktop or web game to `phaser` or `godot`; use a console kit only when a real ROM is asked for.


## Rules learned
- Replays are frame-timed. Code changes can shift game timing through LTO inlining, so rerun the release gate after every change.
- Game logic should count game frames, not wall frames, so lag never makes timing windows unfair.
- Genesis: no SGDK Z80 sound driver (XGM/SND) alongside the kit's audio engine; the engine drives the YM2612/PSG directly.
- Original art, music and characters only; never depict real people. Brand looks are referenced, never copied.

