# SNES kit (PVSnesLib)

Super Nintendo / Super Famicom games in C with [PVSnesLib](https://github.com/alekmaul/pvsneslib)
4.8.0 (816-tcc, WLA-DX, gfx4snes, snesbrr), built on the host from the release's prebuilt Linux
binaries, tested headless on two independent libretro cores built from pinned source: bsnes
(accuracy profile) and Snes9x. Every replay must pass on both.
One target (`snes`: NTSC, LoROM FastROM), one recipe (`scroller`, `starters/scroller/`).
Contract: `docs/KIT-CONTRACT.md`.
The starter's `docs/brief.md` is a placeholder for the owner's request; when the game was a SlopPipe
concept, `./gametime new` makes it a pointer to `content/games/<slug>/`.

## Quickstart
```
./gametime setup --kit snes                     # PVSnesLib zip (sha256), Pillow venv, bsnes + Snes9x core builds; idempotent
./gametime new my-run --kit snes                # -> games/my-run (throwaway: --dest .cache/scratch/my-run)
./gametime build my-run                         # -> games/my-run/build/my-run.sfc (+ budgets + header check)
./gametime test my-run                          # build, 5 replays x 2 cores, captures, audio -> result.json
./gametime preview my-run                       # 3x PNGs -> games/my-run/preview/
./gametime release my-run                       # gate, then dist/my-run.sfc (never on a failed gate)
./gametime play my-run                          # how to play it (host is headless)
./gametime selftest --kit snes                  # fresh game in scratch, all of the above + negatives -> status.json
```
Native scripts work without the CLI: `platforms/snes/build.sh <game> [clean]`,
`[CORE=snes9x] platforms/snes/harness/run.sh <rom.sfc> <replay.txt> <outdir> [--wav] [--fields F]`,
`platforms/snes/check_rom.py <rom.sfc> [--game-mk game.mk]`.

## How it builds
- `build.sh` runs the game's `Makefile` (PVSnesLib's `snes_rules`) with a clean environment
  (`env -i`, `LC_ALL=C`), `PVSNESLIB_HOME` pointing at `.cache/kits/snes/pvsneslib-4.8.0` and the kit
  venv's Python. No Docker and no network. A game path with spaces or other special characters is
  built through a plain symlink in `.cache/kits/snes/links/` (make can't quote paths).
- Every build first runs `tools/make_assets.py` (assets → `res/`: Pillow draws indexed PNGs,
  gfx4snes converts tiles/maps/palettes, a synth writes WAVs that snesbrr turns into BRR, plus
  `res/layout.h` with every VRAM address, palette slot, sprite frame and effect id), then
  `tools/budget.py` (below). Both rewrite only what changed. Never edit `res/`.
- PVSnesLib embeds no host paths: the selftest rebuilds a clean copy in another directory and
  compares sha256 (identical).
- `check_rom.py` validates the result: header at $7FC0 (LoROM) or $FFC0 (HiROM), map mode
  consistent with the location and with `game.mk` (`FASTROM`/`HIROM`), ROM size byte covers the
  file, checksum (with the SNES mirroring rule for non-power-of-two sizes) and its complement,
  RESET and NMI vectors in ROM, printable title equal to `ROMTITLE`. The kit then copies
  `game.sfc` to `build/<slug>.sfc` (the artifact); `release` gates and copies to `dist/<slug>.sfc`.

### Build-time budgets (`tools/budget.py`, report in `res/budget.txt`)
| Budget | Check |
|---|---|
| VRAM (64 KiB) | every region in `assets/layout.json` aligned (tiles 8 KiB-word, maps 1 KiB-word), in bounds, not overlapping, and big enough for its generated file |
| Tile numbers | BG tiles ≤ 1024 per layer, OBJ tiles ≤ 512 |
| CGRAM (256 colours) | each palette at the slot its BG/OBJ number implies, 2bpp BG3 palettes in colours 0-31, no overlap, every `.pal` fits |
| OAM (128 sprites) | the slot plan in `include/limits.h` doesn't overlap and its dynamic pool holds every object cap; `level.txt` doesn't exceed the caps |
| Sprites per scanline | worst line over every camera position ≤ 32 sprites and ≤ 34 8-px slivers |
| SPC700 RAM | every BRR effect a multiple of 9 bytes, ≤ 4 KiB (PVSnesLib's cap) and ≤ the reserved region |
| Debug block | `include/gt_debug.h` enum order equals `tests/dbgfields.txt` |

## How it tests
- `harness/host.c` is the GBA kit's headless libretro host adapted for the SNES: scripted SNES pad
  input (B Y A X L R START SELECT + d-pad), PNG capture, per-second audio stats with a
  clipped-sample count, and a read-only debug block. The block is found by its 8-byte magic
  (`GTSNESDB`) in work RAM ($7E0000, 128 KiB, via `RETRO_MEMORY_SYSTEM_RAM`); fields are
  little-endian u16 in the order of `tests/dbgfields.txt`. The host never writes emulated memory.
- Cores: bsnes (default for `run.sh` and `preview`; `ppu_fast`, `dsp_fast`, fast math, hotfixes,
  run-ahead off, no sprite-limit removal, VRAM blocking on, entropy none) and Snes9x (no RAM
  randomisation, no overclock, invalid VRAM access blocked, no sprite-flicker reduction). bsnes
  renders 512x448; the host reduces it to the 256x224 SNES grid so captures from both cores match
  pixel for pixel (measured difference ≤ 2 per channel, from 5-bit colour rounding).
- Timing: 60.099 fps (NTSC). Audio 48000 Hz (bsnes) / 32040 Hz (Snes9x), stereo. Snes9x reaches
  the title a frame earlier, which is why replays sync on events with `until`.
- `kit test` runs every `tests/replays/*.txt` in name order on both cores; each must PASS, every
  capture must be non-blank, and every run must have non-silent seconds and 0 clipped samples.
- The selftest also reruns the clear replay twice per core and requires identical logs and
  captures (determinism), and checks that a corrupted ROM fails `check_rom.py`.

### Replay scripts
One command per line, `#` comments. Times are emulated frames.
| Command | Meaning |
|---|---|
| `wait N` | run N frames, no buttons |
| `hold N BUTTONS` | run N frames holding e.g. `RIGHT+Y+B` (`UP DOWN LEFT RIGHT A B X Y L R START SELECT`) |
| `press BUTTONS` | hold 2 frames, release 2 |
| `until MAX FIELD OP VALUE [BUTTONS]` | run frames (holding BUTTONS) until the condition holds; fail after MAX. Sync on game events with this instead of guessing frame counts |
| `expect FIELD OP VALUE` | check a debug field now (`== != < <= > >=`) |
| `peek` | log every field |
| `shot NAME` / `shot3x NAME` | save `NAME.png` / `NAME_3x.png` (nearest-neighbour) |
| `seq NAME N` / `seqstop` | save every Nth frame into `NAME/` |
| `log TEXT` | echo into the log |

Exit: 0 pass, 2 a check failed (the script still runs to the end), 1 setup error, 4 core missing.
Fields are unsigned: a negative velocity reads as 65535 and down.

## The scroller starter (Meadow Dash)
`starters/scroller/`: Sprig runs through a 1024-px meadow at dusk. Mode 1: BG1 is the level
(16x16 tiles, the whole level resident in one 64x32 map, so scrolling never streams tiles), BG2 a
parallax backdrop (sky bands, clouds, mountains, hills) at 1/4 camera speed, BG3 the HUD (2bpp,
high priority, a WRAM tilemap copied by DMA in vblank, only the rows that changed). Run, dash,
variable jump with coyote time and a jump buffer, one-way planks, 20 seeds, thorns, a pit with
respawn on safe ground, three stompable beetles, knockback + blinking invulnerability, three lives,
level clear with bonus, game over, restart, session high score, six synthesised SFX through the
SPC700. Details: its `README.md`, recipe `recipes/scroller.md`. Replays: `smoke` (run, jump, camera
and parallax), `pickup` (ground, mid-air and plank seeds), `hit` (thorns, knockback, blink,
recover), `clear` (stomp all beetles, pit, steps, flag, restart), `gameover` (three pit falls).

The debug block also carries `lag` (lag frames since play started; the replays require 0) and
`cpu_lines`/`cpu_peak` (scanlines of CPU work per frame, read from the PPU counter): the starter
peaks around 160 of the ~225 lines before vblank.

## Gotchas
- **Sound table:** `spcSetSoundEntry` points PVSnesLib's sound table at the entry it just filled,
  and `spcPlaySound(i)` reads entry `i` counting forward from there. After loading all effects,
  point it back at entry 0 (`spcSetSoundTableEntry(&table[0])`); the generated `SFX_LOAD_ALL` does.
  Without it every effect but the last loaded reads garbage and the SPC stalls the CPU.
- **CPU time:** 816-tcc output is slow (~3.58 MHz CPU, no divide instruction). The starter uses
  FastROM (`FASTROM := 1` in `game.mk`, about a third faster), avoids `/` and `%` in per-frame code,
  only touches OAM slots that are on screen, and copies only changed HUD rows. Watch `cpu_peak`.
- `oamSet` writes the X high bit itself, which also un-hides a sprite that `oamSetVisible(...,
  OBJ_HIDE)` parked at X=257; negative X (sprite partly off the left edge) works.
- `bgInitTileSet` / `oamInitGfxSet` force a vblank and blank the screen; call them only during
  setup, before `setScreenOn`.
- The libretro bsnes port never declares a pixel format, so it uses the libretro default 0RGB1555;
  the host must not assume RGB565 (colours come out wrong, not garbled).
- `snes9x_overscan=enabled` means "crop the overscan" (224 lines), the reverse of what it reads like.
- `check_rom.py` is strict on purpose: it rejects one of PVSnesLib's own HiROM examples, whose size
  byte says 256 KiB for a 512 KiB file.
- gfx4snes wants 8-bit indexed PNGs whose palette is padded to 256 entries; sprite sheets must be
  128 px wide for the 16x16 OBJ layout.
- A captured frame shows the HUD before the current frame's DMA; `wait` a few frames after an
  event before `shot`.

## Not covered
Real hardware (flash cart), PAL timing, HiROM and SRAM saves (the check supports HiROM headers; no
starter uses them), SNESMOD music (effects only), Mode 7, other recipes. Evidence: `status.json`,
`docs/CAPABILITIES.md`.

Versions, licences, checksums, reinstall: `VERSIONS.md`.
