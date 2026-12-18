# {{SLUG}}

Game Boy / Game Boy Color game made from the gameboy kit's `puzzle` starter (GBDK-2020, C).
`game.json` records the kit, target and the starter version it came from. Header title: `{{TITLE}}`.

## Commands (from the repo root)
| Do | Command |
|---|---|
| Build | `./gametime build {{SLUG}}` (or `platforms/gameboy/kit build $PWD/games/{{SLUG}} --target gbc`) |
| Test (2 emulators, replays, captures) | `./gametime test {{SLUG}}` |
| Screenshots into `preview/` | `./gametime preview {{SLUG}}` |
| Release verified ROMs into `dist/` | `./gametime release {{SLUG}}` |
| Native build | `make GBDK=<kit cache>/gbdk-4.6.0/gbdk PYTHON=<kit venv>/bin/python` |

## Where things are
| Path | What | Edit? |
|---|---|---|
| `src/` | game code (`main.c` scenes and rules, `gfx.c` palettes/drawing, `sound.c` APU sfx, `debug.h` test block) | yes |
| `levels/*.txt` | ASCII maps, played in name order (format in `tools/levels.py`) | yes |
| `art/gen_art.py` | every tile, font glyph, logo and sprite, drawn in 4 shades | yes |
| `tests/replays/*.txt` | harness scripts (`platforms/gameboy/harness/replay.py` documents the language) | yes |
| `tests/dbgfields.txt` | debug block layout; keep in step with `src/debug.h` | with debug.h |
| `build/gen/` | generated: tiles (png2asset), tile ids, level tables, `solutions.json`, `contact.png` | never |
| `build/out/` | untested ROMs; `dist/` holds released, verified ROMs | no |

Rules of thumb:
- The DMG build is the 4-shade truth. Draw with shape and contrast; CGB palettes (`src/gfx.c`) only add hue.
  Colour index 0 is the lightest, 3 the darkest in every palette.
- The level compiler solves every map and fails the build if one has no solution. `moves @N` in a replay
  plays level N's shortest solution, so `solve_all.txt` keeps working after level edits.
- Game logic counts game frames. Replays synchronise on debug-block fields (`until`), not on fixed waits.
- Scenes publish `dbg.scene` only after their screen is drawn; keep that when adding scenes, or replays will
  press buttons while the game is still loading.
