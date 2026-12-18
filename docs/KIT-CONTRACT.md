# Kit contract (v1)

How a kit plugs into the root `./gametime` CLI. Every kit agent builds to this contract.

## Concepts
- **Kit**: what builds it (`genesis`, `gameboy`, `phaser`, `godot`, …), one folder `platforms/<kit>/`.
- **Target**: what it runs on (`md`, `dmg`, `gbc`, `web`, `linux`, `windows`, …). A kit lists its
  targets. Each target is tested separately, and nothing implies automatic porting.
- **Recipe**: what kind of game it starts as (`puzzle`, `platformer`, `arcade-dodger`,
  `topdown-delivery`, `racer-3d`, `rhythm`, `management`, …). Docs live in `recipes/<recipe>.md`
  (shared, platform-neutral: core loop, input map, tuning points, content format, test scenario,
  links to implementations). A kit implements a recipe as a starter under
  `platforms/<kit>/starters/<recipe>/` (or `template/` for a kit's single base).

## Files a kit provides
```
platforms/<kit>/
  kit.json          data-only metadata (below). The CLI reads it with a JSON parser, nothing else.
  kit               executable entry point implementing the subcommands below (bash or python).
  README.md         quickstart, commands, gotchas, versions, reinstall.
  VERSIONS.md       each third-party tool: version, origin URL, license, checksum/verification, host reqs, reinstall.
  status.json       last selftest evidence (written by `kit selftest`, committed; small; relative paths only).
  starters/… or template/   tracked starter sources (copied into new games; no generated junk). Each
                    starter (and template/) ships docs/brief.md: a short placeholder for the owner's request.
  selftest/         tracked replays/fixtures the selftest uses.
```
Third-party SDKs, emulators, cores, browsers and engines are installed under the repo's
gitignored `.cache/kits/<kit>/` (`.cache` is shared by worktrees), and only by `kit setup`.

### kit.json
```json
{
  "contract": 1,
  "kit": "gameboy",
  "title": "Game Boy / Game Boy Color (GBDK-2020)",
  "targets": [{"id": "dmg", "title": "Game Boy (DMG)", "artifact": "rom"},
              {"id": "gbc", "title": "Game Boy Color", "artifact": "rom"}],
  "recipes": ["puzzle"],
  "default_target": "gbc",
  "default_recipe": "puzzle",
  "capabilities": ["setup","doctor","new","build","play","test","preview","release","selftest"],
  "play_note": "Open dist/<slug>-gbc.gbc in any GBC emulator (e.g. mGBA, SameBoy)."
}
```

### game.json (written into each new game by `kit new`; data only)
```json
{"contract": 1, "slug": "pocket-garden", "kit": "gameboy", "target": "gbc", "recipe": "puzzle",
 "created": "2026-12-17", "starter": {"kit": "gameboy", "path": "starters/puzzle", "version": "<kit git sha or semver>"}}
```
Existing games that predate this file are resolved by the CLI without editing
them: a game dir with `game.conf` + `src/boot/rom_head.c` means kit `genesis`, target `md`.

## Subcommands of `platforms/<kit>/kit`
All take explicit paths. Nothing except `setup` downloads or installs.
| Command | Meaning |
|---|---|
| `doctor [--json]` | Report installed tool versions and what is missing; never installs. JSON: `{"kit","ok","tools":[{"name","version","ok","detail"}],"missing":[…]}` |
| `setup` | Idempotent, resumable install into `.cache/kits/<kit>/`, with pinned versions and checksums. A second run reuses validated installs. |
| `new <dest_dir> --slug S [--target T] [--recipe R]` | Copy the starter into `<dest_dir>` (which must not exist), write `game.json`, regenerate generated sources. |
| `build <game_dir> [--target T]` | Build to `<game_dir>/dist/` (or `build/`; say which). Prints the artifact path(s). |
| `play <game_dir> [--target T]` | Print exact human play instructions/commands, or launch locally if a display exists. Never blocks unattended. |
| `test <game_dir> [--target T] [--out DIR]` | Build if needed, boot the real deliverable, replay scenarios with read-only state observation, capture frames, and write `DIR/result.json` (schema below). Exit nonzero on any failure. |
| `preview <game_dir>` | Captures → `<game_dir>/preview/`. |
| `release <game_dir>` | Gate (test) and then copy the verified artifact to the release location. Never overwrite a release with a failed build. |
| `selftest [--scratch DIR]` | Create a fresh game from each starter in scratch (default `.cache/scratch/<kit>-selftest/`), then setup-check, build, validate, test both targets, plus negative tests (a deliberately failing replay must return nonzero). Writes `platforms/<kit>/status.json`. |

Exit codes: 0 ok · 1 check/test failed · 2 usage or bad input · 3 unsupported capability (print
exactly why) · 4 missing dependency (print the `setup` command).

## result.json (per test run; under the run's out dir, ignored)
```json
{"contract":1,"kit":"…","target":"…","recipe":"…","game":"<relative path>",
 "source":{"rev":"<git sha>","dirty":true},
 "tools":{"name":"version"},
 "commands":[["argv","…"]],
 "artifact":{"path":"relative","sha256":"…","bytes":0},
 "launch":"how a human plays it",
 "scenarios":[{"name":"…","ok":true,"detail":"…","last_good_frame":"…"}],
 "scope":"what this run proves and what it does not (e.g. 'headless logic only', 'software-rendered capture')",
 "captures":["relative/paths.png"],
 "audio":{"checked":true,"detail":"…"},
 "blockers":[],
 "timestamp":"ISO-8601"}
```
status.json = the same shape, plus `"targets":{…per target…}` from the last selftest.

## Rules
- Read-only state observation for gameplay assertions: no state patching, teleporting or level
  skipping in release evidence. Use seeded runs, explicit timing units and bounded timeouts.
- Every starter ships `docs/brief.md`, a placeholder for the owner's verbatim request, and `kit new`
  copies it unchanged. When `./gametime new` promotes a SlopPipe concept it replaces that untouched
  placeholder with a pointer to `content/games/<slug>/` (it writes the pointer itself if the file is
  missing). Keep `docs/` out of the shipped artifact. `tests/cli` checks every starter has one.
- Disposable projects go in `.cache/scratch/`, never `games/`.
- Local servers bind to 127.0.0.1 only and are stopped after tests (by PID).
- Original art, sound and characters only. Existing games and their branding are never a dependency.

## How the CLI calls a kit (v1 clarifications, additive)
Nothing above changed; these pin down what `./gametime` actually does, so a kit can rely on it.
- Kits run with the repo root as the working directory. Every path argument is absolute.
- Before calling `new`, the CLI has already checked: slug matches `^[a-z0-9][a-z0-9-]{1,40}$`,
  target and recipe are in `kit.json`, the destination does not exist, has no `..` component, is
  not inside `platforms/` or `.git`, and inside `games/` is exactly `games/<slug>`. It always passes
  `--slug`, `--target` and `--recipe` (defaults from `kit.json`). After `new` exits 0 the CLI
  requires a valid `game.json` in the destination, else it exits 1.
- `build`, `play` and `test` always get `--target` (the user's, else the game's `game.json`
  target). `preview` and `release` get `--target` only when the user passes one, so accept it as
  optional there. `test --out` and `selftest --scratch` are passed only when given.
- `doctor --json` must print only the JSON object on stdout (logs to stderr) and exit 4 when
  something required is missing. A kit dir without a valid `kit.json` is listed as INVALID and
  makes a bare `./gametime doctor` exit 1, so commit `kit.json` early.
- A command not in `kit.json` `capabilities` exits 3 without calling the kit. A missing or
  non-executable `kit` exits 3. Kit exit codes other than 0-4 are reported as 1.
- Exit 4 from any kit command makes the CLI print `./gametime setup --kit <kit>`.
- Optional fields the CLI and the Genesis kit use: `result.json`/`status.json` `"paths"` (what
  relative paths are relative to; Genesis uses the repo root) and per-scenario `"log"`;
  `status.json` `"targets": {"<id>": {"ok": bool, "scenarios": "n/m", ...}}` (the CLI reads `ok`);
  `game.json` `starter.dirty` and `starter.update` (how to take a newer starter).
- Games without `game.json` (legacy) resolve by the rule above. For them the CLI refuses
  `preview` and `release` (exit 3) because those rewrite tracked files; use the native scripts
  on purpose.
