# NES kit (cc65, NROM)

Real iNES ROMs from C with cc65 V2.19, tested headless on two independent emulators (the FCEUmm
and Mesen libretro cores, built from pinned sources) with scripted pad input, read-only state
observation, screenshots, sprites-per-scanline and audio checks. Tool versions, origins and
checksums: `VERSIONS.md`. Last selftest: `status.json` (`./gametime status`).

## Quickstart
```
./gametime setup --kit nes                           # once: builds cc65, FCEUmm, Mesen, venv (~1.5 min)
./gametime new my-game --kit nes --recipe platformer
./gametime build my-game                             # -> games/my-game/build/out/my-game.nes
./gametime test my-game                              # 2 emulators, replays, captures, result.json (~7 s)
./gametime preview my-game                           # screenshots + GIF into games/my-game/preview/
./gametime release my-game                           # gate, copy the ROM to dist/
./gametime selftest --kit nes                        # prove the kit (writes status.json, ~20 s)
```
Native: `platforms/nes/kit <command> <absolute game dir>`; inside a game,
`make CC65=.cache/kits/nes/cc65-2.19 PYTHON=.cache/kits/nes/venv/bin/python` works on its own
(paths relative to the repo root shown; use absolute ones from elsewhere).

## Target
| Target | Artifact | What it is |
|---|---|---|
| `nes` | `<slug>.nes` | NTSC NES / Famicom, iNES 1.0, mapper 0 (NROM-256): 32 KiB PRG-ROM + 8 KiB CHR-ROM, vertical mirroring, no battery. Runs in any emulator or on an NROM flash cart. |

## Recipes
| Recipe | Starter | State |
|---|---|---|
| `platformer` | `starters/platformer/` "LEAFHOP": an orange sprout hops across a night garden to light lantern flowers; 2 single-screen levels, thorns, a beetle, a pit, death and respawn, level restart, victory bloom with sparkles, 7 APU sound effects | playable template; docs `recipes/platformer.md` (shared) and `recipes/platformer-retro.md` (console notes) |

## What a game looks like
`kit new` copies the starter and writes `game.json` (kit, target, starter version and how to take
updates) and `config.mk` (NAME). Layout and edit rules: the starter's `README.md`. Pipeline (all in
the game's `Makefile`, outputs in `build/`):

| Source (edit this) | Tool | Generated (never edit) |
|---|---|---|
| `art/gen_art.py` (Pillow, palettes, metatiles, sprites, font, logo, title screen) | `gen_art.py` -> `tools/png2chr.py` (any 128x128 indexed PNG with values 0-3 converts) | `build/gen/bg.png`, `spr.png`, `chr.bin` (8 KiB CHR), `art.c/.h/.json`, `contact.png` (3x review sheet), `title_preview.png` |
| `levels/NN-name.txt` (16x13 ASCII per screen) | `tools/levels.py` (validate, auto-tile, attribute bytes, map hash) | `build/gen/levels.c/.h/.json` |
| `src/*.c`, `src/crt0.s`, `cfg/nrom256.cfg` | cc65 -> ca65 -> ld65 with `nes.lib` | `build/obj/`, `build/<slug>.map`, `.labels`; ROM in `build/out/` |
| (all of the above) | `tools/budget.py` after linking | `build/gen/budget.json`; the build fails on a broken NES limit |

Released, gated ROMs go to the game's `dist/` with `RELEASE.json`. A failed gate leaves `dist/` untouched.

## NES constraints the build checks (`tools/budget.py`, `tools/levels.py`)
- **Mapper and sizes:** iNES header says mapper 0, 2 x 16 KiB PRG, 1 x 8 KiB CHR, file size matches.
- **Memory:** PRG, RAM ($0300-$05FF) and zero-page use from the ld65 map (the starter uses ~30 % PRG).
- **Palettes:** 4 BG + 4 sprite palettes of 3 colours plus one shared backdrop; colours $00-$3F, never $0D.
- **CHR:** at most 256 tiles per pattern table (BG at $0000, sprites at $1000).
- **Attributes:** every 16x16 area of every screen (title and each level) shows only tiles drawn
  for the palette its attribute bits select. The check decodes the attribute bytes the ROM loads.
  It caught a real bug during development (a logo on an odd tile column).
- **Sprites per scanline:** at most 3 beetles per level row (hero 2 + 2 x 3 = 8). `kit test` also
  measures the real count from shadow OAM ($0200) every frame of every replay and fails a run
  above 8. That caught the victory sparkle ring starting at radius 0 (10 sprites on a line).

## Testing (`kit test`)
Build, iNES check (`tools/romcheck.py`: magic, format, mapper, PRG/CHR sizes, mirroring, trainer,
file size, vectors, CHR present), budget, then every `tests/replays/*.txt` on FCEUmm and on Mesen.
Gates: every `expect`, no blank capture, at most 8 sprites on any scanline, no clipped audio
sample, and each core's replays audible (APU peak > 1000). Output:
`<game>/build/test/nes/result.json` plus per-run `log.txt`, PNGs (native and 3x), `level1.gif`,
`audio.wav` (play runs), and a `fail_lineN.png` of the first failing moment.

Replay language (full reference at the top of `harness/replay.py`): `wait N`, `hold N BTN+BTN`,
`press BTN`, `holdu BTN+BTN FIELD OP N [MAX]` (hold until), `until FIELD OP N [MAX]`,
`expect FIELD OP N`, `audio mark`, `shot`/`shot3x NAME`, `gif start NAME [EVERY]`/`gif stop`,
`peek`, `log`. Fields come from the game's debug block (`src/debug.h` <-> `tests/dbgfields.txt`,
`1s` = signed byte), found via the `_dbg` symbol in the ld65 label file (`-Ln`), checked by its
magic and only ever read; plus `frames`, `screen.colors`, `audio.peak`, `audio.clip`, `oam.line`
and `ram:ADDR` (raw byte, for debugging). Timing unit: frames (60.1 Hz NTSC). Replays synchronise
on game state, so one script passes on both cores even though their boot timing differs by a frame.

## Selftest (`kit selftest`, ~20 s)
Fresh game in `.cache/scratch/nes-selftest/my games/` (a path with a space), second `setup` is a
pure reuse, refusals (bad slug, `..`, overwrite, wrong kit in game.json -> 2, empty tool cache -> 4),
build + iNES check + test, a deliberately failing replay (`selftest/fail.txt`) that must make
`kit test` exit 1, a level with 4 beetles in a row that the build must refuse, a clean copy in
another path that must rebuild byte-identical, and a level edit (thorns removed from level 1) ->
rebuild -> replay where the running ROM must report the new map hash and let the hero walk
across where the thorns were. Writes `status.json`.

**Determinism:** cc65 builds are reproducible here. The Makefile uses only relative paths, the
generators are deterministic, and ld65 embeds no dates or paths. The same sources give the same
ROM bytes from any directory and from two separately built cc65 toolchains.

## Gotchas
- **Inputs during a screen load are not seen.** Loading a level turns rendering off and draws for
  a few frames; a press and release that both happen then never produce an edge. Replays (and
  players) wait ~10 frames on the title before pressing START.
- **`holdu A vy >= 0` is already true on the ground.** Hold until rising first (`holdu A vy < 0 10`),
  then until the apex.
- **Mesen's libretro core creates its console in `retro_init`**: set the video/audio/input
  callbacks after `retro_init` (RetroArch's order), or it segfaults.
- **Power-on RAM is not OAM.** Mesen starts with zeroed RAM, which reads as 64 sprites on line 0;
  the harness measures OAM only once the debug block's magic is present.
- **Victory effects and the sprite limit:** a ring of 8 sparkles at small radius puts them all on
  the same lines. Start rings wide or stagger them.
- **cc65 V2.19 reports itself as "V2.18"** (its `version.c` was not bumped for the tag). Builds
  inside this repo would stamp the repo's git revision into cc65 and FCEUmm; setup sets
  `GIT_CEILING_DIRECTORIES` to each source tree's parent.
- **cc65 C:** declarations at block start, `#pragma static-locals(on)`, globals for hot loop
  variables, no `bool`. Functions with parameters use the slow software stack; keep them out of
  per-pixel loops.

## Not covered
Real hardware, PAL timing, mappers beyond NROM (no bank switching, no CHR-RAM, no save RAM),
scrolling, DPCM samples, music (sound effects only), Famicom expansion audio.
