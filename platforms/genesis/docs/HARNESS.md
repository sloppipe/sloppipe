# Headless test harness

Scripted Genesis emulator for agents: real controller input, frame and audio capture, no display.
It is a small libretro frontend (`platforms/genesis/harness/host.c`) that loads Genesis Plus GX.

## Run
```
platforms/genesis/harness/run.sh <rom> <script> <outdir> [--wav] [--fields FILE]
```
Field names come from `--fields`, else `dbgfields.txt` next to the script, else one directory up (so a
game's `tests/replays/x.txt` uses `tests/dbgfields.txt`). First run clones and builds the core (about
15 s) into the repo-root `.cache/gpgx` and compiles the host to `.cache/harness/host`; later runs
reuse both. Needs only `gcc`, `make`, `git`. Exit codes:
0 ok, 2 an `expect` failed (the script still runs to the end), 1 setup error. Core log goes to
stderr; the harness report goes to stdout and `<outdir>/log.txt`. `--wav` writes `<outdir>/audio.wav`
(44.1 kHz stereo 16-bit).

Pinned core: libretro/Genesis-Plus-GX `51348f65738b0c75f4b8b4488fbc67645e3769af` (2026-11-25),
set in `harness/build_core.sh`. Core options forced: Genesis hardware, region NTSC-U, no BIOS,
no overscan, single-field render, 3-button pad on both ports (`RETRO_DEVICE_SUBCLASS(JOYPAD,0)`).
Video is 320x224 at 59.923 fps; the host accepts RGB565 / XRGB8888 / 0RGB1555 (the core picks RGB565).

## Script
```
# comment
wait N                 N frames, no buttons
hold N BUTTONS         hold for N frames, e.g. hold 30 START   or   hold 10 A+UP
press BUTTONS          2 frames down, 2 frames up
shot NAME              <outdir>/NAME.png, native size (320x224)
shot2x NAME            <outdir>/NAME_3x.png, 3x nearest-neighbour (alias shot3x; the name is
                       historical, the scale is 3x)
peek                   print the debug block as name=value pairs
expect FIELD OP VALUE  ops == != < <= > >=; values unsigned 16-bit, decimal or 0x hex
log TEXT               echo a line
seq NAME N             save a native PNG every Nth emulated frame into <outdir>/NAME/NNNNN_eNN.png
                       (NN = N) until seqstop; repeating the same NAME continues the numbering
seqstop                stop the sequence (make_gif.py turns a sequence into a GIF)
```
Buttons: UP DOWN LEFT RIGHT START A B C. `expect` failures print `FAIL line N ...`, the run continues,
exit status is 2. `shot` writes the latest video frame; PNGs are uncompressed (about 200 KB native).
Audio: per second RMS and peak are printed; a second with peak <= 2 counts as silent. The summary
lists full seconds, silent seconds and overall RMS/peak. Boot always has about 1 s of near-silence
plus a small YM2612 reset blip, so expect a few silent seconds from a ROM that makes no sound.

## Button mapping (verified)
Source: `libretro/libretro.c` `osd_input_update_internal_bitmasks` (DEVICE_PAD3B case):
libretro `Y` -> Genesis A, libretro `B` -> Genesis B, libretro `A` -> Genesis C, D-pad and START direct.
The script names are Genesis names and the host maps them, so scripts say `A`, `B`, `C`.
Verified empirically with `harness/selftest/smoke.txt` against the SGDK hello ROM (`selftest/hello.bin`): A -> SGDK `BUTTON_A`
(0x40), B -> 0x10, C -> 0x20, UP 1, DOWN 2, LEFT 4, RIGHT 8, START 0x80.

## Debug block and RAM byte order
`retro_get_memory_data(SYSTEM_RAM)` is the 64 KiB 68k work RAM. **GPGX stores it byte-swapped inside
each 16-bit word on little-endian hosts**: the string `SCARTDBG` appears as `CSRADTGB` in the raw buffer
(logical 68k byte at address `a` is `raw[a ^ 1]`). The host scans for both forms, picks the layout
automatically, and decodes the following 16-bit big-endian fields in the order of the fields file.

Fields file: one name per line, `#` comments, and an optional `magic XXXXXXXX` line (exactly 8
characters) naming the block's magic; without it the host looks for `SCARTDBG`, the kit default. First `peek`/`expect` prints which layout it found and the RAM offset.
The block may sit at any alignment. If it is missing, `peek` says so and `expect` fails.

## Notes
- Deterministic: same ROM + script gives the same frames (no wall clock involved).
- `frame` in the debug block lags emulated frames by the ROM's boot time (about 30 frames for SGDK).
- Scratch output belongs in the repo-root `.cache/` or a gitignored dir, not committed.

## Self-test
```
platforms/genesis/harness/run.sh platforms/genesis/harness/selftest/hello.bin \
  platforms/genesis/harness/selftest/smoke.txt .cache/selftest            # add CORE=picodrive for the second core
```
Checks the harness itself (boot, button mapping, debug block) against the SGDK hello ROM.
