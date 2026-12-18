# Genesis kit

Shared tooling for Sega Genesis / Mega Drive games in `games/`: a pinned SGDK build, a ROM checker,
a headless two-core emulator harness with scripted input, a release gate, preview tools, an FM+PSG
audio engine, Pillow pixel-art helpers and a new-game template.

Host needs: Docker (build), `gcc`, `make`, `git` (harness cores), `python3`, and `uv` for the
Pillow venv. No sudo, no system packages. Shared state lives at the repo root: `.cache/` (emulator
cores, compiled harness, scratch run output) and `.venv/` (Pillow), both gitignored.

## What's in it

| Path | What |
|---|---|
| `build.sh` | Builds a game dir in the pinned SGDK 2.11 image, fixes the header checksum, checks the ROM |
| `check_rom.py` | Header, checksum, ROM range, vectors; `--fix` writes the standard checksum |
| `harness/` | `host.c` (libretro frontend), `run.sh`, pinned core builds for Genesis Plus GX and PicoDrive, `selftest/` (SGDK hello ROM + smoke replay) |
| `release_check.sh` | Release gate: `check_rom` + every release replay, on one or both cores, pass/fail table, optional QA.md block |
| `make_preview.sh`, `make_gif.py` | Real emulator stills (native + 2x) and a game-speed GIF into a game's `preview/` |
| `lib/audio/` | Audio engine (`audio.c`, `audio.h`) and the music compiler `compile.py` |
| `art/` | `pix.py` (indexed drawing in Genesis 3-bit levels), `tilecount.py` (unique-tile budget check) |
| `template/` + `new_game.sh` | New-game skeleton and the script that instantiates it |
| `docs/` | `TOOLCHAIN.md`, `HARNESS.md`, `EMULATORS.md`, `AUDIO.md` |

## Start a game

```
platforms/genesis/new_game.sh games/<kebab-name> ["HEADER TITLE"]
platforms/genesis/build.sh games/<kebab-name> --release
platforms/genesis/release_check.sh games/<kebab-name> --both
```

`new_game.sh` copies `template/`, vendors the audio engine into `src/`, sets the name and the
48-character header title, and compiles the demo song. The skeleton boots into a title image, a play
scene and back, with the input lock helper, the debug block, the audio engine and a smoke replay
that passes on both cores. Then put the brief in `docs/brief.md` and replace the scenes.

A game dir is a plain SGDK project plus kit settings:

| Path | What |
|---|---|
| `src/`, `src/boot/rom_head.c`, `res/*.res` | SGDK sources and resources |
| `game.conf` | `ROM=` release ROM path, `TITLE=` header title, `REPLAYS=` release replays, `PREVIEW_REPLAY=`/`PREVIEW_STILLS=`/`PREVIEW_GIF=` |
| `tests/dbgfields.txt` | Debug-block magic and field names, in `DBG_*` order |
| `tests/replays/*.txt` | Harness scripts |
| `art/`, `music/` | Art generators; patches, SFX and songs as text |
| `dist/`, `preview/`, `PLAY-ME.md`, `QA.md`, `README.md`, `docs/` | Release ROM, screenshots, player notes, test record, brief and progress |

`PLAY-ME.md`'s first line is the ROM path relative to the game dir; the gate checks it matches `ROM=`.

## Commands

All take the game dir as an argument and default to the current directory.

| Do | Command |
|---|---|
| Build | `platforms/genesis/build.sh GAME` → `GAME/out/rom.bin` |
| Build and release | `platforms/genesis/build.sh GAME --release [PATH]` (default `ROM=`; prints sha256) |
| Clean | `platforms/genesis/build.sh GAME clean` |
| Check a ROM | `python3 platforms/genesis/check_rom.py --game GAME ROM` |
| One replay | `platforms/genesis/harness/run.sh ROM SCRIPT OUTDIR [--wav] [--fields F]`; `CORE=picodrive` for the second core |
| Release gate | `platforms/genesis/release_check.sh GAME [--rom ROM] [--both] [--qa GAME/QA.md]` |
| Preview | `platforms/genesis/make_preview.sh GAME [--rom ROM]` |
| Music | `python3 -I platforms/genesis/lib/audio/compile.py --game GAME [--stats|--check]` |
| Art | `.venv/bin/python GAME/art/gen_art.py` (venv: `uv venv .venv && uv pip install --python .venv/bin/python pillow==13.0.0`) |
| Harness self-test | `platforms/genesis/harness/run.sh platforms/genesis/harness/selftest/hello.bin platforms/genesis/harness/selftest/smoke.txt .cache/selftest` |

Gate output: `.cache/release/<game>/<core>/<replay>/` (log, screenshots) and `summary.md`.

## How games use the engine: vendored copies

The audio engine is copied into each game's `src/` (by `new_game.sh`), not compiled from the kit:

- SGDK's makefile compiles only the mounted game's `src/` and links objects in its `wildcard` order.
  Pulling kit sources into the build would change object order and the ROM layout, so existing
  ROMs would no longer rebuild byte-identically.
- The game dir stays a complete SGDK project: it builds with the plain image and nothing else.
- Replays are frame-timed. An engine change reaches a game only when that game takes it and reruns
  its gate, never silently.

To take an engine update: copy `lib/audio/audio.c` over the game's, merge `audio.h` outside its
GAME SECTION (that section holds the game's `SONG_*`/`SFX_*` enums), rebuild, run the gate.

## Gotchas learned

- **SGDK 2.11 checksum:** `sizebnd -checksum` writes an XOR checksum, not the standard additive one.
  `build.sh` runs `check_rom.py --fix`, which rewrites the ROM-end field and the standard checksum.
- **Reproducible builds:** every game is mounted at the same `/m68k`, so no host path or date is
  baked in and the same sources give the same bytes. Adding, moving or renaming a source file can
  still change the ROM (link order) even when no code changed.
- **LTO timing:** SGDK release builds use `-O3 -flto`. A code change anywhere can change inlining and
  shift game timing by frames, which breaks frame-exact replays. Rerun the release gate after every
  change, and count game frames (not wall frames) in game logic so lag never makes a window unfair.
- **RAM byte-swap:** both cores expose 68k work RAM byte-swapped within 16-bit words on little-endian
  hosts. The harness detects either order; never hand-decode the raw buffer.
- **Button mapping:** libretro `Y`/`B`/`A` are Genesis A/B/C on both cores; scripts use Genesis
  names. SGDK pad bits: UP 0x01, DOWN 0x02, LEFT 0x04, RIGHT 0x08, B 0x10, C 0x20, A 0x40, START 0x80.
- **Debug block:** an 8-byte magic written at runtime plus u16 fields, observed only (no cheats).
  `tests/dbgfields.txt` lists the names in `DBG_*` order; its `magic` line must match the game's
  magic (default `SCARTDBG`; the template uses `DEBUGBLK`).
- **Second core:** PicoDrive boots one frame earlier than GPGX. Leave a few frames of slack around
  expects that follow a press, or a replay passes on one core and fails on the other.
- **Audio:** no SGDK Z80 driver (`XGM_*`, `XGM2_*`, `SND_*`, `Z80_loadDriver`) alongside the engine;
  call `audio_update()` once per frame from the main loop, never from an interrupt.
- **Header title:** `rom_head.c` strings are space-padded to their full width, and the title must
  equal `TITLE=` in `game.conf`.
- **Docker address pools:** irrelevant here. Builds are `docker run --rm` on the default network and
  create no networks, so the host's exhausted pools never matter.
