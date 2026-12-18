# Make a game without the app

You will end up with a playable game built from a kit starter, tested headless, with screenshots and
a released copy. Only the terminal and `./gametime`; no Docker app, no agent needed.

## Before you start

- Linux on x86_64, Python 3, Git and Git LFS. No display is needed: every check runs headless.
- Per kit, whatever `./gametime doctor` lists as missing. Typical: `gcc`, `g++`, `make`, `uv`, and
  Docker for the Genesis and Game Boy Advance kits.

Every command exits `0` when it worked, `1` when a check or test failed, `2` for bad input, `3` for
something the kit does not support, and `4` when a tool is missing (it prints the `setup` command
to run).

## 1. See what is installed

```sh
git clone -o upstream https://github.com/sloppipe/sloppipe.git gametime && cd gametime
./gametime doctor
```

You see one block per kit, `ok` or `--` per tool, and a line like
`missing: ... -> ./gametime setup --kit atari2600`. `doctor` never installs anything.

`./gametime kits` lists each kit's targets and recipes. Not sure which to pick? See
[Kits and the Studio](./kits-studio).

## 2. Set up one kit

```sh
./gametime setup --kit phaser
```

It downloads the pinned, checksummed toolchain into the gitignored `.cache/kits/phaser/`. Run it
once per kit; a second run reuses everything. No other command downloads anything.

## 3. Create the game

```sh
./gametime new pebble-hop --kit phaser --recipe platformer
```

You see `created games/pebble-hop (phaser/web, recipe platformer). Next: ./gametime build pebble-hop`.
The slug is kebab-case, 2 to 41 characters. Add `--target` where a kit has more than one (for
example `--kit gameboy --target gbc`). Put your own brief for the game in
`games/pebble-hop/docs/brief.md`.

Trying something out? Use `--dest .cache/scratch/try-it` so it never lands in `games/`.

## 4. Build and test

```sh
./gametime build pebble-hop
./gametime test pebble-hop
```

`test` builds the real artifact, boots it (an emulator for console kits, headless Chromium for web
kits, the exported binary for desktop kits), replays scripted input, checks game state and saves
captures. Each scenario prints a `PASS` or `FAIL` line, and the last line names the result file, for
example `result: .cache/scratch/phaser-test/pebble-hop/result.json`.

## 5. Look and play

```sh
./gametime preview pebble-hop     # screenshots into games/pebble-hop/preview/
./gametime play pebble-hop        # prints how to play it
```

`play` never blocks on a server without a display. For a web game it prints the serve command and
the address, for example `platforms/phaser/kit serve games/pebble-hop -> http://127.0.0.1:4173/`,
and how to reach it from another machine over SSH. For a ROM it names the emulators that run it.

## 6. Release

```sh
./gametime release pebble-hop
```

It runs the plan check, then the kit's full gate, and only then copies the verified artifact to the
game's release folder. See [Release a game](./release).

## Where things land

| What | Where |
|---|---|
| Source | `games/<slug>/` (`game.json` records kit, target and recipe) |
| Build output | `games/<slug>/build/out/` for console kits, `dist/` for web kits, `build/linux/` for Godot (`build` prints the path) |
| Test result and captures | printed by `test` |
| Screenshots | `games/<slug>/preview/` |
| Release | `games/<slug>/dist/` (console kits, Godot) or `games/<slug>/release/` (web kits), written only after the gate passes |

Next: plan the game in the app ([Plan a game](./plan)), or hand it to your agent
([Work with a coding agent](./coding-agent)).
