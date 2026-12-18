# Scroller starter (gametime SNES kit): Meadow Dash

PVSnesLib C project (816-tcc + WLA-DX). Build, test and preview through `./gametime` (see
`platforms/snes/README.md`).

| Path | What |
|---|---|
| `src/main.c` | The game: title, play (run, jump, seeds, thorns, beetles, pit, flag), level clear, game over. |
| `src/data.asm` | ROM data: graphics, palettes, level and sound effects from `res/` (`.incbin`). |
| `include/tuning.h` | Speeds, jump, knockback, timings, scores: the numbers to tune first (12.4 fixed point). |
| `include/limits.h` | Object caps and the OAM slot plan (checked by `tools/budget.py`). |
| `include/gt_debug.h` | Read-only debug block the test harness reads (keep in sync with `tests/dbgfields.txt`; the build checks). |
| `include/game_title.h`, `game.mk` | Title text and ROM header fields (`ROMTITLE`, size, FastROM), written by `kit new`. |
| `assets/` | Editable sources: `sprites.txt` and `tiles.txt` (pixel grids + palettes), `level.txt` (the level), `backdrop.json` (parallax scene drawn by code), `font.txt`, `sfx.json` (effects synthesised by code), `layout.json` (VRAM/CGRAM/SPC plan). |
| `tools/make_assets.py` | Turns `assets/` into `res/` (generated, gitignored) with Pillow, `gfx4snes` and `snesbrr`. Runs on every build and rewrites only what changed. |
| `tools/budget.py` | Build-time budget check: VRAM regions, CGRAM palettes, OAM slots, sprites per scanline, SPC RAM, debug fields. Report in `res/budget.txt`; a failure stops the build. |
| `tests/replays/*.txt` | Replays run by `./gametime test` on bsnes and Snes9x (all of them, in name order). |
| `tests/preview.txt` | Capture script for `./gametime preview`. |
| `build/<slug>.sfc` | Build artifact. `dist/<slug>.sfc` is the gated release. |

Video: Mode 1. BG1 is the level (16x16 tiles; the whole 1024-px level sits in one 64x32 map), BG2
the parallax backdrop at 1/4 camera speed, BG3 the HUD (2bpp, high priority). Sprites are 16x16.
Sound: short BRR effects streamed to the SPC700 with PVSnesLib's `spcPlaySound`.

Edit an asset: change `assets/sprites.txt` (or another source), run `./gametime build <game>`.
Never edit `res/` by hand. A new sprite gets `SPR_<NAME>` in `res/layout.h`; a new effect in
`sfx.json` gets `SFX_<NAME>`.
