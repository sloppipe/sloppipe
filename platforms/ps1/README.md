# PS1 kit (PSn00bSDK)

Original PlayStation games in C with [PSn00bSDK](https://github.com/Lameguy64/PSn00bSDK) 0.24
(prebuilt, bundled mipsel GCC 12.3), built to a PS-X EXE and tested headless on the PCSX ReARMed
libretro core twice: with its HLE BIOS and with OpenBIOS built from source. No Sony BIOS, no
Docker, no disc image. One target (`ps1`, NTSC-U EXE), one recipe (`arcade-runner`,
`starters/arcade-runner/`: Prism Lanes, a pseudo-3D lane runner). Contract: `docs/KIT-CONTRACT.md`.
The starter's `docs/brief.md` is a placeholder for the owner's request; when the game was a SlopPipe
concept, `./gametime new` makes it a pointer to `content/games/<slug>/`.

## Quickstart
```
./gametime setup --kit ps1                      # SDK zip (sha256), Pillow venv, core + OpenBIOS builds; idempotent
./gametime new my-runner --kit ps1              # -> games/my-runner
./gametime build my-runner                      # -> games/my-runner/build/my-runner.exe (+ EXE check)
./gametime test my-runner                       # build, 3 replays x 2 BIOS, captures, audio -> result.json
./gametime preview my-runner                    # 3x PNGs -> games/my-runner/preview/
./gametime release my-runner                    # gate, then dist/my-runner.exe (never on a failed gate)
./gametime play my-runner                       # how to play it (host is headless)
./gametime selftest --kit ps1                   # fresh game in scratch, all of the above + negatives -> status.json
```
Native commands work without the CLI:
`make -C <game> SDK=.cache/kits/ps1/sdk/PSn00bSDK-0.24-Linux PY=.cache/kits/ps1/venv/bin/python`,
`[BIOS=openbios] platforms/ps1/harness/run.sh <game.exe> <replay.txt> <outdir> [--wav] [--fields F]`,
`platforms/ps1/check_exe.py <game.exe>`.

## How it builds
- The game's own `Makefile` calls the SDK's GCC with the flags from PSn00bSDK's CMake scripts
  (`-O2 -G8`, gp-relative, `exe.ld`), links libpsn00b statically and runs `elf2x`. No CMake.
- Every build regenerates `build/gen/` from text sources: `art/sprites.txt` -> 4bpp TIM + CLUT
  (`sprites.h`, plus `sprites_4x.png` preview), `audio/sfx.txt` -> SPU ADPCM bank (`sfx.h`, plus
  `sfx_preview.wav`), `levels/course.txt` -> `course.h` with a 16-bit course hash.
- Byte-identical: the selftest rebuilds a clean copy at another path and compares sha256.
- `check_exe.py`: PS-X EXE magic, text segment inside 0x80010000-0x801FFFFF, size = file - 2048 and a
  multiple of 2048, entry inside text, debug-block magic present.

## How it tests
- `harness/host.c` (adapted from the GBA/Genesis hosts) loads the core with `dlopen`, boots the EXE
  directly, feeds the digital pad, captures PNGs, measures audio per second (peak, RMS, clipping)
  and reads the game's `GTPS1DBG` block from main RAM (`RETRO_MEMORY_SYSTEM_RAM`), never writing it.
- Script language (same as the GBA kit): `wait N`, `hold N BUTTONS`, `press BUTTONS` (2 frames down,
  2 up), `until MAX FIELD OP VALUE [BUTTONS]`, `expect FIELD OP VALUE`, `peek`, `shot NAME`,
  `shot3x NAME`, `seq NAME N`/`seqstop`, `log TEXT`. Buttons: `UP DOWN LEFT RIGHT CROSS CIRCLE SQUARE
  TRIANGLE L1 R1 L2 R2 START SELECT`. Field names come from the game's `tests/dbgfields.txt`.
- `kit test` runs every `tests/replays/*.txt` under `BIOS=hle` and `BIOS=openbios`, requires the core
  log to prove which BIOS loaded, non-blank captures, and per replay some sound with 0 clipped samples.

## Gotchas (learned here)
- PSn00bSDK `DRAWENV.ofs` is relative to the clip rectangle, unlike Sony's libgpu: setting it to the
  buffer's absolute y draws the second buffer off-screen (every other frame black).
- Several back-to-back `SpuWrite` DMA uploads lost all but the first sample under PCSX ReARMed; the
  starter uploads one concatenated bank in a single transfer.
- The BIOS pad driver needs a few frames after boot: replays `wait 30` after the title appears
  before the first press.
- The core runs the interpreter (`pcsx_rearmed_drc=disabled`); Lightrec still prints `mmap` notes on
  stdout. Fractional frame rate is off, so the harness counts exactly 60 frames per second.
- The course format uses `X` for barriers because `#` starts a comment.

## Not verified
- Real hardware (would need a serial/USB loader such as Unirom; untested), Sony BIOS, PAL.
- A CD image: `mkpsxiso` ships with the SDK, but a disc that boots on hardware needs licence data this
  kit does not provide, and the tests boot the EXE directly.
- An independent second emulator: both runtimes are PCSX ReARMed. Next experiment: build the
  SwanStation or Beetle PSX libretro core and try booting the EXE with OpenBIOS as its BIOS image.
