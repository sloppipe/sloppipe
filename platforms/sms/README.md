# Master System / Game Gear kit (GBDK-2020, Z80)

Real Sega Master System and Game Gear ROMs from one C source tree with GBDK-2020 4.6.0, built
as two separate targets and tested headless on two independent emulators (the Genesis Plus GX
and Gearsystem libretro cores, built from pinned sources) with scripted pad input, read-only
state observation, screenshots, sprites-per-scanline, colour-space and audio checks. Tool
versions, origins and checksums: `VERSIONS.md`. Last selftest: `status.json` (`./gametime status`).

## Quickstart
```
./gametime setup --kit sms                              # once: GBDK, two cores, venv (a few minutes)
./gametime new my-game --kit sms --recipe action-puzzle
platforms/sms/kit build games/my-game --target all      # -> build/out/my-game.sms and my-game.gg
platforms/sms/kit test games/my-game --target all       # 2 emulators x 2 targets, result.json per target
platforms/sms/kit preview games/my-game                 # screenshots + GIF for both targets into preview/
platforms/sms/kit release games/my-game                 # gate both, copy the ROMs to dist/
./gametime selftest --kit sms                           # prove the kit (writes status.json)
```
`./gametime build|test|preview|release my-game` work too (they use the game's default target for
build/test). Inside a game, `make GBDK=.cache/kits/sms/gbdk-4.6.0/gbdk
PYTHON=.cache/kits/sms/venv/bin/python sms gg` works on its own (absolute paths from elsewhere).

## Targets
| Target | Artifact | What it is |
|---|---|---|
| `sms` | `<slug>.sms` | NTSC Sega Master System: 256x192, 2 palettes of 16 from 64 colours (one byte per colour, `--BBGGRR`), 32 KiB ROM, `TMR SEGA` header with region 4 (SMS export), size code 0xC, checksum. |
| `gg` | `<slug>.gg` | Sega Game Gear: 160x144 visible window of the 256x192 VDP screen, 2 palettes of 16 from 4096 colours (one word per colour, `----BBBBGGGGRRRR`), stereo PSG, 32 KiB ROM, header region 6 (GG export). |

These are separate builds, not a rename: `-mz80:sms` / `-mz80:gg` link different GBDK runtimes,
`src/layout.h` lays the screen out per target (the SMS uses its full screen with a side panel; the
GG fits the same 20x16-tile field edge to edge between a HUD row and a status row), and
`tools/tiles.py` writes each target's own palette from `art/palette.txt`.

## Recipes
| Recipe | Starter | State |
|---|---|---|
| `action-puzzle` | `starters/action-puzzle/` "Lantern Lot": a lamplighter pushes glass orbs into lantern sockets while moths patrol; 3 levels, timer, catch and time-up fails, retry, restart, score with time bonus, lantern palette-pulse reward with sparkles, 11 PSG sound effects | playable template; docs `recipes/action-puzzle.md` |

## What a game looks like
`kit new` copies the starter, writes `game.json` (kit, default target, starter version and how to
take updates) and `config.mk` (NAME), and regenerates sources. Layout and edit rules: the starter's
`README.md`. The starter's `docs/brief.md` is a placeholder for the owner's request; when the game was a
SlopPipe concept, `./gametime new` makes it a pointer to `content/games/<slug>/`. Pipeline (the game's `Makefile`, outputs in `build/`):

| Source (edit this) | Tool | Generated (never edit) |
|---|---|---|
| `art/gen_art.py` (Pillow: font, metatiles, frame, HUD icons, logo, sprites as 8x16 pairs) | `tools/tiles.py tiles` | `build/gen/tiles.c/.h/.json` (4bpp tile data, tile ids) |
| `art/palette.txt` (RGB per entry, `sms=`/`gg=` overrides, `ramp` animations) | `tools/tiles.py palette --target T` | `build/<t>/palette.c/.h/.json`, `contact.png` (3x review sheet in the target's real colours) |
| `levels/NN-name.txt` (10x8 text map + `; time:` `; moth:`) | `tools/levels.py` (validate, solve, hash) | `build/gen/levels.c/.h/.json/.txt` |
| `src/*.c` | GBDK `lcc -mz80:<t> -DTARGET_<T>` (`-Wl-m -Wl-j` for .map/.noi) | `build/<t>/<slug>.<t>`, copied to `build/out/` |
| (all of the above) | `tools/budget.py` after linking | `build/<t>/budget.json`; the build fails on a broken limit |

Released, gated ROMs go to the game's `dist/` with `RELEASE.json`. A failed gate leaves `dist/` untouched.

## Constraints the build checks
- **ROM:** code and data must end below the Sega header at 0x7FF0 (32 KiB, no mapper; the starter uses ~47%).
- **RAM:** variables in 0xC000-0xDEFF (the top 256 bytes are left for the stack).
- **Tiles:** at most 256 background tiles and 192 sprite tiles (VRAM tiles 256+); sprites in 8x16 pairs.
- **Palette:** two palettes of 16; after quantising for a target no two entries may be identical
  (sprite entry 0 is transparent). `palette.json` lists the GG-only colours.
- **Sprites per scanline:** the level compiler caps moths at 2 (player 2 + orb 2 + 2 x 2 = 8);
  `kit test` measures the real count from GBDK's shadow OAM every frame of every replay and
  fails a run above 8.
- **Levels:** solvable (push-level BFS, moths ignored), sockets == orbs, moth axes free, no moth
  within 2 cells of the start; errors name file:line:column.

## Testing (`kit test`)
Per target: build, header check (`tools/romcheck.py`: size, `TMR SEGA`, region code for the
target, size code, checksum, reset vector, IRQ 0x38 and NMI 0x66 handlers), budget, then every
`tests/replays/*.txt` on Genesis Plus GX and on Gearsystem. Gates: every `expect`; at least one replay takes screenshots; every capture
at the target's real screen size (256x192 or 160x144) and not blank; the colour space (SMS: every
pixel on the 64-colour grid; GG: at least 4 colours off it in one capture, i.e. the 12-bit palette
is really used); at most 8 sprites on any scanline; no clipped audio sample; each core's replays
audible (PSG peak > 1000). Output: `<game>/build/test/<t>/result.json` plus per-run `log.txt`,
PNGs (native and 3x), `level1.gif`, `audio.wav` (play runs) and a `fail_lineN.png` of the first
failing moment.

Replay language (full reference at the top of `harness/replay.py`): `wait N`, `hold N BTN+BTN`,
`press BTN`, `holdu BTN FIELD OP N [MAX]`, `until FIELD OP N [MAX]`, `expect FIELD OP N`,
`audio mark`, `shot`/`shot3x NAME`, `gif start NAME [EVERY]`/`gif stop`, `peek`, `log`. Buttons
`1 2 START UP DOWN LEFT RIGHT`. A line starting `@sms` or `@gg` runs on that target only. Fields
come from the game's debug block (`src/debug.h` <-> `tests/dbgfields.txt`), found via the `_dbg`
symbol in the linker's `.noi`, checked by its magic and only ever read; plus `frames`,
`screen.w`, `screen.h`, `screen.colors`, `rect:X,Y,W,H.colors`, `offgrid` (colours off the SMS
grid), `audio.peak`, `audio.clip`, `oam.line` and `ram:ADDR`.

## Selftest (`kit selftest`)
Fresh game in `.cache/scratch/sms-selftest/my games/` (a path with a space); a second `setup`
is a pure reuse; refusals (bad slug, `..`, overwrite, unknown target, wrong kit in game.json -> 2,
empty tool cache -> 4); build + header check of both ROMs; `kit test --target all`; a
deliberately failing replay (`selftest/fail.txt`) that must make `kit test` exit 1; a palette edit
that collapses two SMS colours, which the build must refuse; an unsolvable level the compiler
must refuse; a clean copy in another path that must rebuild byte-identical for both targets; and
a level edit (the wall above the orb in level 1 removed) -> rebuild -> replay where the running
ROM must report the new map hash and the push that used to bump must move the orb, on both targets
and both cores. Writes `status.json`.

**Determinism:** GBDK builds are reproducible here: relative paths only, deterministic
generators, and makebin/sdld embed no dates or paths. The same sources give the same ROM bytes
from any directory (checked by the selftest for both targets).

## Gotchas
- **Game Gear coordinates:** on GG, GBDK's `set_bkg_tiles` already adds the (6,3) tile offset of
  the visible window, so background coordinates are window-relative. Sprites are not: add
  `DEVICE_SPRITE_PX_OFFSET_X/Y` (48/23 on GG; 0/-1 on SMS), as `src/layout.h` does.
- **Genesis Plus GX reads stale option values.** Its `check_variables` reuses one
  `retro_variable` and does not clear `value` between keys, so a frontend that declines a key
  leaves the previous key's string in place. With the overclock option that is a divide by zero
  (SIGFPE); with the PSG volume options, silence. The harness answers every key: pinned values
  from `CORE_VARS`, otherwise the default from `SET_VARIABLES`, and NULL for unknown keys.
- **Gearsystem without git reports version "undefined";** setup passes `GIT_VERSION=3.9.27`.
- **The SMS Pause button is an NMI**, not a joypad bit. The starter uses button 1 to start,
  continue and retry and button 2 to restart; GG Start also starts.
- **Redraw whole screens with the display off,** and write rows, not cells: 80 separate
  `set_bkg_tiles` calls per level load took long enough that a replay checking two frames
  after a restart saw the old state. Replays wait on debug fields (`until`), never on a count.
- **Only globals are in the `.noi`.** The debug block (and anything you want to `ram:` peek at)
  must be a non-static global.
- **Sprite list end:** Y = 0xD0 ends the sprite list in 192-line mode; GBDK hides sprites at Y 0xC0.
  The harness's OAM count stops at 0xD0 the same way the VDP does.

## Not covered
Real hardware and flash carts, PAL timing, the SMS BIOS boot path, Game Gear LCD ghosting, VDP
access timing on real silicon (level loads write VRAM with the display off; HUD updates during
play are not checked against real VDP access windows), mappers and bank switching (32 KiB only), FM sound (YM2413), light
phaser and paddle, music (sound effects only).
