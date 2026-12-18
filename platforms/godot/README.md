# Godot kit (desktop 2D + 3D)

Godot 4.8 standard (not .NET), typed GDScript, Compatibility renderer, CLI import/export, a
replay driver that injects real key events and observes state read-only, rendered captures under
a user-space Xvfb + Mesa llvmpipe, audio checked from Movie Maker PCM, and four playable starters.
Targets: `linux` (exported and run) and `windows` (cross-built, never run here).

## Quickstart
```
./gametime setup --kit godot                       # Godot 4.8 + templates + render sysroot into .cache/kits/godot
./gametime new my-dash --kit godot --recipe topdown-delivery   # or racer-3d, platformer, twin-stick
./gametime build my-dash                           # import + export -> games/my-dash/build/linux/
./gametime test my-dash                            # logic + rendered replays (editor runtime AND exported binary)
./gametime preview my-dash                         # captures + gameplay.gif -> games/my-dash/preview/
./gametime release my-dash                         # gate, then build/linux -> dist/linux + dist/release.json
./gametime selftest --kit godot                    # everything below, on fresh scratch games
```
The kit is also usable directly: `platforms/godot/kit <command> ...` (absolute or relative paths).
Open a game in an editor anywhere: it is a plain Godot 4.8 project (`project.godot` at the game root).

## Starters
| Recipe | Game | What it proves |
|---|---|---|
| `topdown-delivery` | Doorstep Dash (2D) | ASCII level -> walls/doors/depot/car lanes, CharacterBody2D, timer, score, win/fail/retry, particles, shake, popups, 8 procedural SFX |
| `racer-3d` | Hoverloop (3D) | course.json spline -> road/barriers/collision, kinematic hover-kart, chase camera, ordered gates (imported glTF), fall + reset-to-checkpoint, finish time, retry, engine hum + SFX |
| `platformer` | Hearthspark (2D) | text levels -> a pure tile World (no physics server) with coyote time, jump buffer, variable jump, all named in `data/tuning.json`; movers, icicles, spikes, a dash unlock, walker/flyer enemies, a 3-hit boss; checkpoints, shards that cut the time, best times; a search autopilot that proves every stage finishable |
| `twin-stick` | Bloomguard (2D) | a pure seeded Arena: keyboard, mouse and pad aim; 5 enemy behaviours plus a boss; 8 stacking upgrades picked between waves; dash invulnerability frames; bomb and shield pickups; 10-wave campaign + endless; score multiplier; results |
All four have a title screen, pause, settings (volume, screen shake, reduced motion, colour-safe
cues; no control remapping), procedural sound and music, and art drawn in code or generated.
Recipe docs: `recipes/topdown-delivery.md`, `recipes/racer-3d.md`, `recipes/platformer.md` (Godot
section), `recipes/twin-stick.md`.

A new game gets: the starter, `addons/gametime_test/` (driver, logic runner, test base), `game.json`,
`.gitignore` (`.godot/`, `build/`, `dist/*` except `release.json`) and `.gdignore` in
`dist/ preview/ docs/ art/ tests/replays/` so Godot never imports evidence or sources.
The starter's `docs/brief.md` is a placeholder for the owner's request; when the game was a SlopPipe
concept, `./gametime new` makes it a pointer to `content/games/<slug>/`.

## Commands (`platforms/godot/kit`)
| Command | Does |
|---|---|
| `doctor [--json]` | Versions, render probe result; exit 4 if anything required is missing |
| `setup [--keep-downloads] [--force-sysroot]` | Idempotent install (see `VERSIONS.md`); ends with a 3D render probe |
| `new DEST --slug S [--recipe R] [--target T]` | Copy starter + addon, write `game.json`, run `art/*.py` generators, import |
| `build GAME [--target linux\|windows\|all]` | Generators, `--import`, `--export-release` -> `build/<target>/<slug>.x86_64\|.exe` + `.pck` + `build.json` |
| `test GAME [--target] [--only logic\|project\|export] [--replay NAME] [--replay-file F] [--out DIR] [--no-movie]` | See below; `result.json` in `build/test/<target>/` |
| `record GAME PLAN [--output F] [--rendered]` | Run a plan (with `auto` lines) headless and save the frame-exact replay |
| `preview GAME` | Run the preview replay rendered; copy PNGs + `gameplay.gif` to `preview/` |
| `release GAME` | Full linux gate, then `dist/linux/` + `dist/release.json`; untouched on failure |
| `play GAME [--launch]` | Print how to play; `--launch` only with a display, detached |
| `selftest [--scratch DIR]` | Fresh games for every starter, all checks, writes `status.json` |
| `godot -- ARGS` | The pinned Godot with the kit's environment (e.g. `kit godot -- --path GAME -e` on a desktop) |

## How `test` proves gameplay
1. **Logic** (`--headless --script res://addons/gametime_test/logic_runner.gd`): every `test_*`
   method in `tests/logic/test_*.gd` (extends `GtTestCase`). Rules, content validators, asset checks.
2. **Rendered replays, editor runtime** (`--path GAME --rendering-driver opengl3`) under a
   private Xvfb (started and stopped by PID per test) with Mesa llvmpipe.
3. **Rendered replays, exported binary**: `--export-release Linux`, then the `.x86_64` itself runs
   the same replays. This is the release evidence.
4. **Audio**: the `audio_replay` (default: first replay) also runs with `--write-movie movie.avi`;
   the kit parses the AVI's PCM and requires non-silent seconds and zero clipped samples. Godot's
   Dummy audio driver cannot be captured otherwise. The movie's JPEG frames become `gameplay.gif`.
Every run uses `--fixed-fps 60` so each rendered frame is exactly one physics tick, and a fresh
`XDG_DATA_HOME` (clean `user://`). Script/engine `ERROR` lines in the log fail the scenario.

### The replay driver (`addons/gametime_test/test_driver.gd`, autoload `GametimeTest`)
Inert unless started with `-- --gt-replay=FILE`. Each physics frame (priority -1000, before game
logic) it injects `InputEventKey`s through `Input.parse_input_event` (so the InputMap is
exercised), reads `gt_state()` from the node in group `gt_observable` (a read-only dictionary
the game provides), saves PNGs from the root viewport, writes `driver.json`, and quits 0/1.
It never moves or edits anything in the game. Format (frames are physics frames):
```
20 capture title            # PNG of the rendered frame
40 tap Enter                # press now, release next frame (also: press KEY / release KEY)
+0 press JOY_A              # pad buttons JOY_A/B/X/Y/BACK/START/LB/RB/LS/RS/UP/DOWN/LEFT/RIGHT
+0 axis 2 -1.0              # pad axis N (0 LX, 1 LY, 2 RX, 3 RY, 4 LT, 5 RT), -1..1, held until changed
+0 mouse 560 60             # move the mouse to viewport pixel X Y (mapped through the window stretch)
+0 press MOUSE_LEFT         # mouse buttons at the last mouse position
sync phase == playing within 30   # wait (fail after 30 frames); time base resets to 0 here
0 expect delivered == 0     # KEY OP VALUE, OP in == != < <= > >=
+60 tap R                   # +N = relative to the previous line
auto win within 2400        # plans only: tests/autopilot.gd holds keys until the goal is met
40 end
```
**Plans and replays.** `tests/replays/plans/*.plan` may use `auto` (a closed-loop policy that
reads the same state and the level/course data; its answer is keys, and optionally `axes`
{N: value} and `mouse` Vector2, so a policy can play with a pad or mouse). `kit record GAME PLAN` runs the plan once and
writes `tests/replays/<name>.replay`: the exact key timeline plus every check. Tests run the
fixed replays. After changing gameplay code or content, re-record (timing moves); the plan's
checks are the contract, the replay is its frame-exact expansion. On failure: `fail.png`, the
last good capture, the final state and the failing line are in `driver.json`/`result.json`.

## Asset workflows (both verified by the selftest)
- 3D: `art/make_gate.py` (stdlib glTF 2.0 writer) -> `assets/gate.gltf` -> Godot import ->
  `TrackBuilder.gates()` places one per checkpoint. `tests/logic/test_gate_asset.gd` checks
  scale, origin, orientation and node/material names; the `racing` capture shows it in place.
  Blender was not used (not installed; the generator is enough for props this size). An artist's
  .glb/.gltf drops into `assets/` the same way.
- 2D: edit `levels/level1.txt` -> `kit build` -> the validator logic test checks it -> the old replay
  desyncs (detected) -> `kit record` -> passes rendered. The selftest does exactly this (doors 1/2 swapped);
  for `platformer` (a rock added to stage 1, `mechanics` re-recorded) and `twin-stick` (three more
  enemies in wave 1) too, and then a broken edit (two starts; an unknown enemy) must fail the logic tests.

## Gotchas
- Rendering here is software (llvmpipe, GL 4.6 Compatibility). The 3D starter runs at a few fps
  under llvmpipe, so a 3D replay takes minutes; game logic is unaffected (`--fixed-fps`). Avoid
  pixel-exact image checks: the driver only rejects blank frames (fewer than 3 distinct colors
  in a 16x9 sample grid).
- `Input.parse_input_event` is buffered; the driver calls `Input.flush_buffered_events()` so a
  press is visible to `is_action_just_pressed` in the same physics frame.
- The export templates are release builds: `assert()` is stripped, so the driver never uses it.
- Godot 4.4+ writes `*.uid` files next to scripts on import. Commit them in a real game
  (`games/<slug>`); starters don't ship them (each new game gets its own).
- Clean rebuilds: the `.x86_64` is the unmodified release template (identical every time). The
  2D starter's `.pck` is byte-identical from a clean copy because its scene pins `uid=` and every
  node's `unique_id=` (Godot 4.6+ invents random ones otherwise: keep them when hand-writing
  `.tscn`). The 3D `.pck` still differs in one file: Godot's import of `gate.gltf` assigns random
  node IDs on every fresh import. The selftest reports which case it saw.
- Typed GDScript is enforced: `untyped_declaration` is an error in every starter.
- Release builds keep the inert test driver autoload (it reads only command-line user args).
- Never `pkill` Godot or Xvfb on this host (other projects run as the same user); the kit stops
  only the PIDs it started.
- The test driver needs the window to receive no real input; there is no window manager under
  Xvfb so focus never changes.

## Evaluated, not added
- **GdUnit4 / GUT**: not needed for this loop. The 60-line `logic_runner.gd` + `GtTestCase` runs
  headless with no editor plugin, no addon version to track against Godot 4.8, and writes JSON
  the kit reads. Add GdUnit4 to a game if it needs mocks, parameterized tests or scene runners.
- **Runtime bridges (Godai, godot-playtest, MCP/websocket bridges)**: not evaluated hands-on.
  They add interactive poking at a live game; the agent loop here is CLI-only (build, replay,
  capture, assert) and needs no long-running server. Revisit if an agent needs to explore a
  scene interactively; keep the CLI path independent.
- **Blender**: not installed on this host; a portable tarball is ~300 MB+ and the stdlib glTF
  generator covers simple props. Any `.glb`/`.gltf` from Blender imports the same way.
