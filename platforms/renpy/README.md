# Ren'Py kit (visual novels, desktop)

Ren'Py 8.6.2 SDK (pinned, PGP-verified), a playable branching starter with generated art, GUI and
audio, Ren'Py's **native testcases** run inside the **distributed Linux build** under a private
Xvfb + Mesa llvmpipe, audio captured through SDL's disk driver, and `launcher distribute` packages
for Linux, Windows and macOS. Versions and checksums: `VERSIONS.md`. Last selftest: `status.json`
(`./gametime status`).

## Quickstart
```
./gametime setup --kit renpy                       # once: SDK (signed checksums), Pillow venv, Xvfb/Mesa sysroot
./gametime new my-story --kit renpy                # recipe visual-novel, target linux
./gametime build my-story                          # assets -> lint -> distribute -> games/my-story/build/dist/*.tar.bz2
./gametime test my-story                           # every testcase in the distributed build; result.json
platforms/renpy/kit test games/my-story --case story.save_load   # one route while iterating (the kit's own command)
./gametime preview my-story                        # screenshots + art contact sheet -> games/my-story/preview/
./gametime release my-story                        # gate, then linux + windows + mac packages -> dist/
./gametime selftest --kit renpy                    # prove the kit (writes status.json)
```
Native: `platforms/renpy/kit <command> <game dir> [--target linux|windows|mac|all]`. A game is a
normal Ren'Py project: `.cache/kits/renpy/renpy-8.6.2-sdk/renpy.sh <game dir>` runs it on a desktop,
and the SDK launcher opens it as a project.

## Targets
| Target | Artifact | Verified here |
|---|---|---|
| `linux` | `<name>-<ver>-linux.tar.bz2` (`--package linux`; includes x86_64 and arm64 engines) | built, layout-checked, extracted and **booted**: every testcase runs in it |
| `windows` | `<name>-<ver>-win.zip` (`--package win`) | built and layout-checked (`<name>.exe`, Python, engine DLL, compiled game). **Never run.** |
| `mac` | `<name>-<ver>-mac.zip` (`--package mac`, unsigned `.app`) | built and layout-checked. **Never run**, not notarized. |

All three come from one `launcher distribute` call, offline. Web, Android and iOS need extra
Ren'Py downloads and are not set up (see `VERSIONS.md`).

## Recipes
| Recipe | Starter | State |
|---|---|---|
| `visual-novel` | `starters/visual-novel/` "Static & Tea": a storm knocks out a coastal radio station; Mira (engineer) and Bo (retired lighthouse keeper); 3 menus, `trust` flag, 2 endings + a true ending (needs trust 2), ending card, endings counter, save/load, music loop + 5 SFX, all art/audio generated from code | playable template; doc `recipes/visual-novel.md` |

## What a game looks like
`kit new` copies the starter, fills `build.name`/`save_directory` from the slug, writes `game.json`
(kit, target, recipe, starter git version, Ren'Py version, update instructions) and generates the
assets. Layout and edit rules: the starter's `README.md`. The starter's `docs/brief.md` is a placeholder
for the owner's request; when the game was a SlopPipe concept, `./gametime new` makes it a pointer to
`content/games/<slug>/`. Pipeline (`kit build`):

| Source (edit this) | Step | Output (generated) |
|---|---|---|
| `art/make_art.py`, `art/gui_skin.py`, `art/paint.py` (Pillow, drawn at 2x and downsampled) | run when a hash of `art/*.py` changes | `game/images/gen/*.png`, `game/gui/**.png` (86 images) |
| `audio/make_audio.py` (stdlib synth, seeded) | run when its hash changes | `game/audio/gen/*.wav` (24 s loop, 5 SFX) |
| `game/*.rpy` | `renpy.sh GAME lint --error-code` (fails the build) | `build/work/lint/report.txt` |
| whole project | `renpy.sh launcher distribute GAME --package ...` then layout checks | `build/dist/*.tar.bz2 / *.zip` |

`game/options.rpy` excludes `art/`, `audio/`, `build/`, `dist/`, `preview/`, `docs/`, `*.md` and
`game.json` from packages; the layout check fails the build if any of them ship.

## How `test` proves the game
1. Build (above), extract the Linux package into the run dir.
2. `<name>.sh <app> test --list` enumerates the native testcases (`game/testcases.rpy`).
3. Each case runs in its **own** process of the packaged game: fresh `--savedir`, fresh HOME/XDG,
   `game/saves` cleared, `GT_SHOTS` pointing at the case's screenshot dir, SDL audio to a raw file,
   all under one private Xvfb (started and stopped by PID). Exit status and `Status: PASSED` decide.
4. Gates: lint clean; package layout; every case passed; the save/load case wrote slot 1 into its
   own savedir; `~/.renpy` untouched; every case left a capture, all 1280x720, none blank (>= 8
   distinct colours in a 32x18 sample) or near-black; audio non-silent in every case, 0 clipped
   samples. Output: `<game>/build/test/linux/result.json`, `cases/<case>/{log.txt,shots/}`.

**Testcase rules** (top of the starter's `testcases.rpy`): drive the real GUI (`click "Start"`,
`click id "slot_1"`, `keysym "game_menu"`, `advance until screen "choice"`); observe with
`assert eval (trust == 2)`, `assert screen ...`, `assert id ...`, labels and text selectors; never
set story state. Text selectors only see buttons and the dialogue box: read other on-screen text
with `renpy.get_widget(screen, id).text`. Waits are conditions with timeouts; `pause` only lets a
transition settle before a `screenshot`. Screenshots are never compared with stored images
(software rendering would make pixel goldens brittle).

## Selftest (`kit selftest`, ~6 min)
Fresh game in `.cache/scratch/renpy-selftest/my games/` (a space in the path); second `setup` only
reuses; refusals (bad slug, `..`, overwrite, wrong kit in `game.json` -> 2, empty tool cache -> 4);
build of all three packages; `kit test` for linux (6 cases) and the packaged-only windows/mac;
`selftest/fail_case.rpy` (plays Dead Air, expects the true ending) must make `kit test` exit 1 while
`story.title` still passes; a script edit (new first line) -> rebuild -> a testcase sees the new line
on screen in the rebuilt package; a clean copy in another path regenerates all assets and passes the
full suite again; `~/.renpy` untouched. Writes `status.json`.

**Determinism.** Generated art, GUI and audio are byte-identical across copies and paths (seeded,
no timestamps). The packaged `.tar.bz2` is **not** byte-identical between builds: Ren'Py writes
build-time data (archive mtimes, `game/cache` bytecode and build info). The selftest reports which
packaged files differ. Test outcomes are stable run to run, but timing is wall-clock: Ren'Py has no
frame-stepped mode, so testcases wait on conditions (`until`, `timeout`) rather than frame counts.

## Gotchas
- **HOME must be private.** Even with `--savedir`, Ren'Py writes `~/.renpy/tokens`, and the
  launcher writes `~/.renpy/backups/` (copies of your scripts) and launcher state. The kit runs every
  Ren'Py process with its own HOME/XDG dirs.
- **Saves are mirrored into `game/saves/`** on desktop (Ren'Py's game-local save location),
  persistent data included. Running from source therefore leaks state between runs; the kit tests
  the extracted package and clears its `game/saves` per case. Packages never include `game/saves`.
- **Distributed builds take the base dir explicitly:** `<name>.sh --savedir DIR <app dir> test CASE`.
- **Text selectors miss plain `text` displayables** (only focusable elements and the say window).
- **`screenshot` compares when the file exists;** the kit gives every case an empty dir via `GT_SHOTS`.
- **Pillow does not blend on RGBA images:** `art/paint.py` composites translucent shapes on a
  bounding-box layer; drawing them directly overwrites pixels (white squares instead of a 5% tint).
- **Template `gui.scale(N)`:** the SDK's `gui/game/*.rpy` hold `gui.scale()` markers the launcher
  rewrites; the starter's copies are already resolved for 1280x720.
- **Commit `.rpyc` after a public release:** the starter ignores them, but Ren'Py uses them to keep
  old saves loadable across script edits. Remove `*.rpyc` from the game's `.gitignore` at that point.
- Software GL (llvmpipe, GL 4.6 compat, gl2 renderer) runs the 2D starter at full speed; a
  1280x720 dissolve costs a few hundred ms.
- Never `pkill` Ren'Py or Xvfb on this host (other projects run as the same user); the kit stops
  only the PIDs it started.

## Not covered
GPU drivers, Wayland, real audio devices, running the Windows/macOS packages, web/Android/iOS
builds, voice acting, translations (the starter has none), Steam.
