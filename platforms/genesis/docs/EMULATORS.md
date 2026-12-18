# Emulator cross-check

The Genesis ROM is checked on two emulator cores through the headless harness (`HARNESS.md`). The measurements below were taken on
a finished Genesis game; the core facts apply to every Genesis game.
Genesis Plus GX (GPGX) is the default. PicoDrive is the second opinion.

| Core | Commit | Build | Notes |
|---|---|---|---|
| Genesis Plus GX (libretro) | `51348f65738b0c75f4b8b4488fbc67645e3769af` (2026-11-25) | `harness/build_core.sh` | cycle-accurate 68k/Z80/VDP, 59.923 fps NTSC |
| PicoDrive (libretro) | `dbdec263599e9aed2a845899ee7e2c32ee74ef0c` (2026-12-16), submodules at their pinned commits | `harness/build_picodrive.sh` (about 20 s, host gcc, `make -f Makefile.libretro`) | 68k is FAME (C interpreter, no Cyclone asm on x86-64), Z80 CZ80, VDP renderer "accurate", reports 60.000 fps |

PicoDrive builds cleanly with no flags; BlastEm and other cores were not needed.

## Running
```
platforms/genesis/harness/run.sh <rom> <script> <outdir> [--wav]                 # GPGX (default)
CORE=picodrive platforms/genesis/harness/run.sh <rom> <script> <outdir> [--wav]  # PicoDrive
CORE=/path/to/x_libretro.so platforms/genesis/harness/run.sh ...                 # any core (add its option keys to host.c)
platforms/genesis/release_check.sh <game> --both                                 # the whole gate on both cores
```
`host.c` keeps one core-option table that holds both cores' keys; a core ignores keys it does not
know. PicoDrive is forced to: 3-button pad on both ports (`picodrive_input1/2 = 3 button pad`),
region `US` (NTSC), renderer `accurate`, sprite limit kept, no overclock, YM2612, no audio
filter, 44.1 kHz, no frameskip. PicoDrive has `need_fullpath = true`; the host already passes the
ROM path, so no change was needed. `retro_set_controller_port_device` is a no-op in PicoDrive.

## Compatibility facts (read from the PicoDrive source)
- **Buttons:** `platform/libretro/libretro.c` maps libretro `Y` -> Genesis A, `B` -> B, `A` -> C,
  D-pad and START direct: the same as GPGX, so scripts need no change. Confirmed by
  `harness/selftest/smoke.txt` (SGDK pad bits 0x40/0x10/0x20/0x01...) passing on both cores.
- **SYSTEM_RAM** is the 64 KiB 68k RAM, and it is byte-swapped within 16-bit words on little-endian
  hosts, exactly like GPGX. The host's dual-order `SCARTDBG` scan finds the block at the same
  offset (0x006A) on both.


## Timing: no desync, one constant frame of boot offset
- PicoDrive boots the ROM exactly 1 frame earlier than GPGX. The debug `frame` counter is higher by
  1 on PicoDrive at every sample point (frame 13/14 at host frame 60, 13951/13952 at host frame
  14000), so there is **no drift** over 14000 frames.
- A per-frame probe of the title animation confirms it: PicoDrive video frame N equals GPGX frame
  N+1, pixel for pixel, for 15 consecutive frames.
- Consequence: a screenshot taken at the same script line shows PicoDrive one frame further along.
  The campaign and robustness replays have wait slack, so none of the expects are sensitive to it.
  A 1-frame-wide window (for example `expect dgpulse == 1` two frames after a press in
  `campaign_degauss.txt`) can pass on one core and fail on the other.

## Graphics
Raw PNGs differ on almost every pixel, but only because of the palette. After normalising the DAC
levels (below), all static screens are pixel-identical between the cores: title (seated), every
reward and tally screen, the ticket intros, the end rank and offer screens.

- **Palette levels:** the 3-bit Genesis colour levels come out as GPGX `0,33,66,99,140,173,206,239`
  and PicoDrive `0,49,82,115,140,173,206,239` (levels 1-3 are 16 brighter in PicoDrive, so dark
  tones look lighter). The mapping is consistent (582 distinct colour pairs, all of this form). This
  is each core's DAC curve, not a ROM issue.
- **Animated screens** differ only by the 1-frame offset. With PicoDrive shifted by 1 (or 2) frames
  they are 0 pixels different: end van scene (parallax line scroll), credits scroll, Spooly stamp
  animation, reward bounce (checked on end_a, credits, t1_stamp, t2/t4/t5 rewards). The ending's line-scroll parallax and the DEGAUSS wobble
  and colour bands render the same on both: no garbage tiles, no wrong sprite priority, no sprite
  flicker, no missing sprites, no palette corruption, no mid-frame effect failures were seen
  (the ROM has no H-int; line scroll is the only per-line effect).
- **Residual, not matched even with the best alignment** (about 100-300 pixels, inside the CRT
  preview window only): ticket 3 (rolling picture) and ticket 6 (hum bar). These are free-running
  animations whose phase depends on sub-frame input timing; they look the same in kind on both
  cores.
- DEGAUSS: the game state diverges between cores (score 3600 vs 10700 at TIME) because the scripted
  steering is frame-exact and the cores are 1 frame apart. Rendering looks correct on both.

Side-by-side comparison images were made in `.cache/xemu/cmp/` (scratch, since deleted); rerun the
replays on both cores to regenerate them.

## Audio
Both runs make sound at the same seconds: campaign 14 silent of 235 seconds, robustness 12 of 293, on
both cores. The per-second RMS envelopes correlate at 0.99 (campaign) and 0.98 (robustness).
PicoDrive is about 12% quieter (median RMS ratio 0.88; campaign overall RMS 2169 vs 2457, peak
12155 vs 13767). Peaks never clip on either. This is FM/PSG mixing level, not a ROM issue. Only the
level and envelope were compared, not the waveform.

## Findings that look like ROM issues
None. The ROM runs the full replays and the extra DEGAUSS script on both cores with identical game
logic and no visual corruption. Two script-side notes, not emulator-specific:
- `campaign_degauss.txt` fails `expect dghits == 1 (got 2)` on **both** cores against
  `m4-degauss.bin` (the script in the game's `tests/replays` is newer than that known-good build, or the hit
  count is steering-sensitive). It also fails `expect dgpulse == 1` on GPGX only, a 1-frame window.
- Replays that depend on exact frame counts after a press should leave a few frames of slack to
  stay portable across cores.
