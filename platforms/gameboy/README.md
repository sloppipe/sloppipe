# Game Boy / Game Boy Color kit (GBDK-2020)

Real `.gb` and `.gbc` ROMs from C with GBDK-2020 4.6.0, tested headless on two independent
emulators (PyBoy 2.9.0 and mGBA 0.10.5) with scripted pad input, read-only state observation,
screenshots and audio checks. Tool versions, origins and checksums: `VERSIONS.md`. Last selftest:
`status.json` (`./gametime status`).

## Quickstart
```
./gametime setup --kit gameboy                       # once: GBDK, PyBoy venv, mGBA core (~1 min)
./gametime new my-game --kit gameboy --target gbc --recipe puzzle
./gametime build my-game                             # -> games/my-game/build/out/my-game-gbc.gbc
./gametime test my-game                              # 2 emulators, replays, captures, result.json
./gametime preview my-game                           # screenshots + GIF into games/my-game/preview/
./gametime release my-game                           # gate both targets, copy ROMs to dist/
./gametime selftest --kit gameboy                    # prove the kit (writes status.json)
```
Native: `platforms/gameboy/kit <command> <absolute game dir> [--target dmg|gbc|all]`; inside a game,
`make GBDK=.cache/kits/gameboy/gbdk-4.6.0/gbdk PYTHON=.cache/kits/gameboy/venv/bin/python` works
on its own (paths relative to the repo root shown; use absolute ones from elsewhere).

## Targets
| Target | Artifact | What it is |
|---|---|---|
| `dmg` | `<slug>-dmg.gb` | Original Game Boy. Built with `-DTARGET_DMG`: no colour code at all, header CGB flag 0x00. |
| `gbc` | `<slug>-gbc.gbc` | Built with `-DTARGET_GBC` and `-Wm-yc`: header flag 0x80 (CGB-compatible). On a Game Boy Color it loads 8 BG + 3 OBJ palettes through the CGB palette registers and writes a per-cell attribute map in VRAM bank 1; on an original Game Boy (`_cpu != CGB_TYPE`) the same ROM runs in the 4 shades. `kit test` checks both: colour on a CGB model, zero coloured pixels in DMG mode. |

Each target is built and tested separately; nothing is a renamed copy.

## Recipes
| Recipe | Starter | State |
|---|---|---|
| `puzzle` | `starters/puzzle/` "SUNPOTS": a hedgehog gardener pushes flower pots onto sunny patches; three levels, undo, restart, bloom animation, 9 sounds | playable template; doc `recipes/puzzle.md` |

## What a game looks like
`kit new` copies the starter and writes `game.json` (kit, target, recipe, starter version and how to
take updates) and `config.mk` (NAME, header TITLE from the slug, max 11 chars). Layout and edit rules:
the starter's `README.md`. Pipeline (all in the game's `Makefile`, outputs in `build/`):

| Source (edit this) | Tool | Generated (never edit) |
|---|---|---|
| `art/gen_art.py` (Pillow, 4 shades, `art/pix.py` helpers copied from the Genesis kit) | `gen_art.py` -> GBDK `png2asset -map -tiles_only -keep_palette_order -keep_duplicate_tiles` | `build/gen/tiles.png`, `tiles.c/.h`, `tile_ids.h`, `contact.png` (3x review sheet) |
| `levels/*.txt` (ASCII maps) | `tools/levels.py` (validate + BFS solver) | `build/gen/levels.c/.h`, `solutions.json`, `levels.txt` |
| `src/*.c` | `lcc` per target | `build/<target>/*.o`, `.map`, `.noi`, `.sym`; ROM in `build/out/` |

Released, gated ROMs go to the game's `dist/` with `RELEASE.json` (hashes, scenario counts). A failed
gate leaves `dist/` untouched.

## Testing (`kit test`)
Per target: build, ROM header check (`tools/romcheck.py`: size, entry, boot logo, title, cart type,
header checksum, global checksum, CGB flag), then every `tests/replays/*.txt` on PyBoy and on mGBA,
plus (gbc) every replay again on PyBoy in DMG mode. Gates: every `expect`, no blank capture, colour
present on CGB runs and absent on DMG runs, APU output peak > 1000 on every run. Output:
`<game>/build/test/<target>/result.json` plus per-run `log.txt`, PNGs (native and 3x), `solve.gif`,
`audio.wav` (PyBoy play run).

Replay language (full reference at the top of `harness/replay.py`): `wait N`, `hold N BTN+BTN`,
`press BTN`, `until FIELD OP N [MAX]`, `idle FIELD OP N`, `moves UDLR|@level`, `expect FIELD OP N`,
`audio mark`, `shot`/`shot3x NAME`, `gif start NAME [EVERY]`/`gif stop`, `peek`, `log`. Fields come
from the game's debug block (`src/debug.h` <-> `tests/dbgfields.txt`), found via the `_dbg` symbol in
the linker's `.noi` file and only ever read; plus `frames`, `screen.colors`, `screen.chroma`,
`audio.peak`. Timing unit: frames (~59.73 Hz). Replays synchronise on game state, so the same
script passes on both emulators even though their boot timing differs.

## Selftest (`kit selftest`, ~1 min)
Fresh game in `.cache/scratch/gameboy-selftest/my games/` (a path with a space), second `setup` is a
pure reuse, refusals (bad slug, `..`, overwrite, wrong kit in game.json -> 2, empty tool cache -> 4),
build + test of both targets, a deliberately failing replay (`selftest/fail.txt`) that must make
`kit test` exit 1, a clean copy in another path that must rebuild byte-identical ROMs, and a level
edit (one new wall in level 2) -> rebuild -> replay where the running ROM must report the edited
map's hash. Writes `status.json`.

**Determinism:** GBDK builds are reproducible here. The Makefile uses only relative paths, png2asset
output and the generators are deterministic, and no dates are embedded; the same sources give the
same ROM bytes from any directory (proven by the selftest and by a third path via `./gametime`).

## Gotchas
- **Publish scene changes after the screen is drawn.** `load_level` runs several frames with the LCD
  off; if `dbg.scene` flips first, a replay presses buttons the game never reads. The starter writes
  the debug magic last at boot and sets `dbg.scene`/`restarts` only after loading.
- **Take screenshots 2 frames after a screen change.** The frame where the LCD turns back on is white.
- **SDCC folds `(224 + 24)` as signed char** and warns "overflow in implicit constant conversion";
  `gen_art.py` therefore writes sprite tile ids as plain literals.
- **Sprite vs BG tiles:** BG tiles use 0-223, sprite tiles 224-255, so the shared 0x8800 region never
  collides whichever BG addressing mode is active. `gen_art.py` asserts the budget.
- **GBDK's entry point is `jr`, not `nop; jp`**; `romcheck.py` accepts both.
- **mGBA version string:** built inside this repo, mGBA's CMake would pick up the repo's git revision;
  setup sets `GIT_CEILING_DIRECTORIES`.
- **PyBoy** loads `<rom>.ram` next to a ROM if present; the harness copies the ROM into the run's own
  out dir, so runs never share save files. PyBoy's sound buffer is int8 at 48 kHz; the harness scales
  it to int16 for peaks and WAV.
- **Second emulator:** mGBA runs through a ~150-line ctypes libretro host (`harness/replay.py`); it reads
  WRAM from the core's `SET_MEMORY_MAPS` descriptors. SameBoy was not installed (needs clang + RGBDS).

## Optional authoring tools (evaluated, not required)
**GB Studio** (v4.3.3, December 2026, MIT; https://github.com/chrismaltby/gb-studio) is a visual,
event-scripted editor that exports GB/GBC ROMs and has its own GBDK-based engine. It suits adventure,
platformer and shooter projects made by a person clicking through scenes, and its `.gbsproj` projects
are JSON. It is an Electron GUI, so it does not fit the unattended C loop here, and its ROMs would not
carry this kit's debug block. If a brief asks for it: install the Linux AppImage by hand, export the
ROM, and test it with `harness/replay.py` using `screen.*`/`audio.*` fields and screenshots only, or
add a small RAM-observation convention through GB Studio's engine ejection. Not installed.

**ModRetro Chromatic plugin** is a plugin for OpenAI's Codex in the ChatGPT desktop app (announced on
OpenAI's developer blog). It bundles GB Studio project editing, a preview emulator, and GBDK `lcc`
builds, and installs ROMs onto a ModRetro Chromatic handheld through a rewritable homebrew cartridge
(device Developer Mode, and the cartridge write erases what is on it). It needs that app and that
hardware and is interactive, so it is not usable from this host or from Claude sessions. The ROMs this
kit releases are ordinary `.gbc` files that such a flasher could write. Not installed.

## Not covered
Real hardware, SameBoy, link cable, MBC banking and save RAM (the starter is a 32 KiB ROM-only
cart), Super Game Boy borders.
