# {{SLUG}}

Master System and Game Gear game made from the sms kit's `action-puzzle` starter, "Lantern Lot"
(GBDK-2020, C, Z80). `game.json` records the kit, the default target and the starter version it
came from. One source tree, two separately built and separately tested ROMs.

## Commands (from the repo root)
| Do | Command |
|---|---|
| Build both | `platforms/sms/kit build games/{{SLUG}} --target all` |
| Test (2 emulators x 2 targets, replays, captures) | `platforms/sms/kit test games/{{SLUG}} --target all` |
| Screenshots into `preview/` | `platforms/sms/kit preview games/{{SLUG}}` |
| Release verified ROMs into `dist/` | `platforms/sms/kit release games/{{SLUG}}` |
| Native build | `make GBDK=<kit cache>/gbdk-4.6.0/gbdk PYTHON=<kit venv>/bin/python sms gg` |

## Where things are
| Path | What | Edit? |
|---|---|---|
| `src/main.c` | scenes, rules, HUD, moth AI, reward animation | yes |
| `src/layout.h` | per-target screen layout: field origin, HUD, sprite offsets | yes |
| `src/sound.c` | PSG sound effects (step tables) | yes |
| `src/debug.h` | read-only test block the harness reads; keep `tests/dbgfields.txt` in step | with dbgfields |
| `levels/*.txt` | text maps, played in name order (format in each file's header and `tools/levels.py`) | yes |
| `art/palette.txt` | the one colour source for both targets, with per-target overrides and ramps | yes |
| `art/gen_art.py` | every tile, glyph, logo and sprite as code | yes |
| `tests/replays/*.txt` | harness scripts (`platforms/sms/harness/replay.py` documents the language; `@sms`/`@gg` lines run on one target) | yes |
| `build/gen/`, `build/<target>/` | generated tiles, levels, palettes, contact sheets, budget.json | never |
| `build/out/` | untested ROMs; `dist/` holds released, verified ROMs | no |

Rules of thumb:
- The level compiler solves every map (moths ignored) and fails the build if one has no solution,
  if a moth starts too close to you, or if there are more than 2 moths (sprites per scanline).
- Colours: the Master System shows 64 colours, the Game Gear 4096. `tools/tiles.py` quantises
  `art/palette.txt` per target and refuses a palette where two entries become identical.
- Game Gear: `set_bkg_tiles` already offsets into the visible 20x18 window; sprites need the
  `SPR_OX`/`SPR_OY` offsets from `layout.h`.
- Game logic counts game frames. Replays synchronise on debug-block fields (`until`), not fixed waits.
- Redraw the whole screen with the display off (`load_level`); a full redraw takes longer than one frame.
