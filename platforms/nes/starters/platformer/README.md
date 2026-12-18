# {{SLUG}}

NES game made from the nes kit's `platformer` starter ("LEAFHOP", cc65 C, NROM-256).
`game.json` records the kit, target and the starter version it came from.

## Commands (from the repo root)
| Do | Command |
|---|---|
| Build | `./gametime build {{SLUG}}` (or `platforms/nes/kit build $PWD/games/{{SLUG}}`) |
| Test (2 emulators, replays, captures) | `./gametime test {{SLUG}}` |
| Screenshots into `preview/` | `./gametime preview {{SLUG}}` |
| Release the verified ROM into `dist/` | `./gametime release {{SLUG}}` |
| Native build | `make CC65=<kit cache>/cc65-2.19 PYTHON=<kit venv>/bin/python` |

## Where things are
| Path | What | Edit? |
|---|---|---|
| `src/main.c` | scenes, physics (tuning constants at the top), beetles, HUD, victory flourish | yes |
| `src/sound.c` | APU sound effects as per-frame register scripts | yes |
| `src/crt0.s`, `src/nes.h` | reset, NMI (OAM DMA, palette, VRAM update list), pad reading | carefully |
| `src/debug.h` + `tests/dbgfields.txt` | read-only debug block for tests; keep the two in step | together |
| `cfg/nrom256.cfg` | ld65 memory map (NROM-256, RAM layout) | rarely |
| `levels/NN-name.txt` | one screen each, played in name order (legend in `tools/levels.py`) | yes |
| `art/gen_art.py` | palettes, every tile, metatile, sprite, the font, logo and title screen | yes |
| `tests/replays/*.txt` | harness scripts (`platforms/nes/harness/replay.py` documents the language) | yes |
| `build/gen/` | generated: CHR, tables, `contact.png`, `title_preview.png`, `budget.json` | never |
| `build/out/` | untested ROM; `dist/` holds the released, verified ROM | no |

Rules of thumb:
- Positions and speeds are 8.8 fixed point (1/256 px per frame). Logic counts game frames.
- One metatile = one 16x16 attribute area = one palette. Keep that and the attribute check stays green.
- At most 3 beetles per level row (8 sprites per scanline). Victory sparkles start at radius 12 for the same reason.
- Scenes publish `dbg.scene` only after their screen is drawn; inputs during a load are not seen.
- Change a level: edit its text file, `./gametime build`, then `./gametime test`. The replays
  in `tests/replays/` follow the stock levels; update their routes when you change the maps.
- Change art: edit `art/gen_art.py` and look at `build/gen/contact.png` (3x, real NES colours).
  A hand-drawn 128x128 indexed PNG (pixel values 0-3) can replace a sheet via `tools/png2chr.py`.
