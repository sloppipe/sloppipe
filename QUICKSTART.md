# Quickstart

Everything goes through `./gametime` (Python 3 stdlib, no install). `./gametime --help` lists the
commands. Exit codes: 0 ok, 1 check or test failed, 2 bad input, 3 unsupported, 4 missing dependency
(it prints the `setup` command to run).

## Look around
```
./gametime list                    # kits, games, last selftest per kit (flags stale or dirty evidence)
./gametime kits                    # each kit's real targets, recipes, how to play
./gametime recipes                 # recipe ids and which kits implement them
./gametime status                  # last selftest evidence per kit (status.json)
./gametime doctor                  # what is installed; never installs
```
Which kit fits a request: `docs/CHOOSING.md`. What is proven: `docs/CAPABILITIES.md`.
Ready-to-play examples: `examples/README.md`.

## Make a game
```
./gametime setup --kit gameboy                                  # once per kit: explicit, idempotent, pinned installs
./gametime new pocket-garden --kit gameboy --target gbc --recipe puzzle   # -> games/pocket-garden
./gametime build pocket-garden
./gametime test pocket-garden      # boot the real artifact, replay, capture; writes result.json
./gametime play pocket-garden      # prints how to play it (never blocks unattended)
./gametime preview pocket-garden   # screenshots and GIF into games/pocket-garden/preview/
./gametime release pocket-garden   # gate first; copies to dist/ only if the gate passes
```
Throwaway: `./gametime new try-it --kit phaser --dest .cache/scratch/try-it` (gitignored; never use
`games/` for experiments). Put the owner's brief in `games/<slug>/docs/brief.md`.

## Plan a game (SlopPipe)
Ideas, concepts and design pages live in `content/` (format: `docs/sloppipe/CONTENT.md`).
The owner edits it in the web app (`sloppipe/README.md`); a new concept needs their review there first.
```
./gametime context crab-fix                           # read first: mode, what you may change, pages, goals
./gametime idea "a crab that repairs cables" --link https://example.org/ref --file sketch.png
./gametime concept crab-fix --from-idea <idea-id>     # -> content/games/crab-fix (pitch page)
./gametime page crab-fix mechanics                    # page from a template (guided mode: a proposal)
./gametime write crab-fix pitch --summary "why" --file new-pitch.md   # edits (open), proposes (guided), refuses (strict/locked)
./gametime propose crab-fix pitch --summary "why" --file new-pitch.md
./gametime note crab-fix "what I tried and why"       # always allowed
./gametime goal crab-fix fun --title "Fun in the first minute"
./gametime milestone crab-fix m1 --title "One fixed cable" --goal fun --gate prototype
./gametime milestone crab-fix m1 --status done --evidence .cache/scratch/phaser-test/crab-fix/result.json   # done needs a passing result
./gametime gates crab-fix                             # gate track: passed, or what blocks each gate (the owner accepts in SlopPipe)
./gametime feedback crab-fix add "Jump feels floaty" --rating 3 --tag feel     # always allowed; also: list, show
./gametime feedback crab-fix resolve <id> --note "Lowered gravity 10%"
./gametime validate                                   # whole content/ tree (--no-cache rehashes every reference file)
./gametime plancheck                                  # locks and modes vs the owner's last save; release runs it
./gametime new crab-fix --kit phaser                  # promotes the concept to a kit game
./gametime new crab-fix                               # no --kit: uses the owner's start request from SlopPipe (flags override it)
./gametime changes crab-fix                           # who changed the plan: owner, agent, outside
./gametime brief                                      # checkout kind, plans, modes, waiting proposals
./gametime --main context crab-fix                    # from a worktree: run in the main checkout
./gametime next crab-fix                              # the next step for this game, the skill that takes it, what waits on the owner
./gametime --main land work/crab-fix-m1 --record m1 --done   # merge a work branch: tested with the branch merged, undone on failure, result recorded
./gametime test crab-fix --record m1                  # test and attach the passing result to a milestone in one step
```

## Prove a kit
```
./gametime selftest --kit atari2600     # fresh game in scratch: build, clean rebuild, replays, negative tests
python3 -m unittest discover -s tests/cli   # CLI tests (GAMETIME_SLOW=1 adds the Genesis selftest)
```
Selftest time: tic80 and atari2600 about 1 min, gba and snes about 2 min, sms and ps1 about 4 min,
renpy about 6 min, playcanvas about 8 min, godot about 34 min (3D under software GL).

## Clean checkout
`.cache/` and `.venv/` are gitignored, so a fresh clone has no SDKs, emulators or scratch games.
Setup is explicit: normal commands never install or download. They exit 4 and name the fix.
```
./gametime setup --kit <kit>       # per kit you need (SDKs land in .cache/kits/<kit>/)
./gametime doctor                  # confirm
./gametime selftest --kit <kit>    # regenerates the scratch artifacts that examples/README.md lists
```

## Where things land
| What | Where |
|---|---|
| Source game | `games/<slug>/` (`game.json` records kit, target, recipe) |
| Build output | `games/<slug>/build/out/` for console kits; `dist/` for the web kits; `build/linux/` for Godot (`build` prints the path) |
| Test result, logs, captures | printed by `test`: `games/<slug>/build/test/<target>/result.json` for console kits, `.cache/scratch/<kit>-test/<slug>/` for web kits, or `--out DIR` |
| Previews | `games/<slug>/preview/` |
| Release | `games/<slug>/dist/` (console kits, Godot) or `games/<slug>/release/` (web kits), written only after the gate passes |
| Selftest scratch games and captures | `.cache/scratch/<kit>-selftest/` |
| Last selftest summary | `platforms/<kit>/status.json` (tracked, relative paths) |
| Ideas, design pages, goals, mood boards | `content/` (SlopPipe; never inside `games/`) |
Kit-native scripts also work: `platforms/<kit>/kit <command> <game dir>`; see `platforms/<kit>/README.md`.
