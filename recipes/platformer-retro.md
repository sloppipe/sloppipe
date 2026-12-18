# Recipe notes: platformer on a retro console (NES)

Companion to [`platformer.md`](platformer.md), which holds the shared core loop, input map and
jump-handling rules. This file covers what changes on 8-bit hardware and how the NES kit's
`platformer` starter implements it. Recipe id stays `platformer`.

## Implementations
| Kit | Path | Kind | Evidence |
|---|---|---|---|
| nes (NTSC, NROM-256) | [`platforms/nes/starters/platformer/`](../platforms/nes/starters/platformer/) ("LEAFHOP": a sprout hops across a night garden to light lantern flowers) | **playable template**, 2 single-screen levels | `platforms/nes/status.json` (`./gametime selftest --kit nes`) |

## Core loop (single screen)
1. Title; START begins at screen 1.
2. Run and jump across one fixed screen (no scrolling); thorns, a patrolling beetle and a pit kill.
3. Death: hurt hop and fall (~1 s), respawn at the screen's start, deaths +1. SELECT restarts the screen.
4. Touch the lantern: it blooms, 8 sparkles ring out, the hero does two hops, a jingle (2.5 s, START skips).
5. After the last screen: time and deaths, START returns to the title.

## Input map
| Action | NES pad |
|---|---|
| Run | D-pad left/right |
| Jump (hold for height) | A |
| Restart screen | SELECT |
| Start / skip victory / back to title | START |

Presses are edges on the game-frame pad read. Inputs that start and end while a screen loads
(rendering off for a few frames) are never seen, so tests wait ~10 frames after a screen appears.

## Jump handling in fixed point
Positions and speeds are 8.8 (1/256 px per frame, NTSC 60 Hz); cc65 has no floats and 16-bit
integer math is cheap enough. Per frame: input -> gravity -> move X, resolve -> move Y, resolve.

| Tuning point | LEAFHOP (`src/main.c`) | What it does |
|---|---|---|
| Run | max 0x0180 (1.5 px), accel 0x18, air 0x12, skid 0x30, friction 0x20 | NES-like weight: ~16 frames to full speed |
| Take-off | 0x0400 (4 px/frame) | with held gravity: apex ~57 px (3.5 metatiles) |
| Gravity | 0x24 rising with A held, 0x50 otherwise | long rise, snappy fall |
| Jump cut | release A while vy < -0x200 -> vy = -0x200 | a tap hops ~11 px |
| Max fall | 0x0400 | below 16 px: no tunnelling through a metatile |
| Coyote / buffer | 6 / 6 frames | late and early presses still jump |
| Hitbox | x+3..x+12, y+3..y+15 in the 16x16 sprite | thorns kill only in their lower half |

## Constraints that shape the design
- **NROM:** 32 KiB PRG, 8 KiB CHR, no bank switching. The starter uses ~30 % of PRG.
- **Attributes:** one palette per 16x16 area. Build levels from 16x16 metatiles that each have one
  palette and the constraint holds by construction; text and logos sit on even tile coordinates.
- **Palettes:** 4 BG + 4 sprite palettes, 3 colours each plus one shared backdrop.
- **Sprites:** 64 total, at most 8 per scanline. A 16x16 actor is 2 sprites wide, so hero +
  3 actors in a row is the limit; effects (sparkle rings) must not bunch on one line.
- **CPU:** cc65 C is slow. Keep hot variables global (`#pragma static-locals(on)`), avoid
  per-pixel function calls, draw whole screens with rendering off and change little during play
  (a small VRAM update list the NMI writes in vblank).

## Content format
One screen per text file, 16 columns x 13 rows of 16x16 metatiles under a 2-row HUD
(`tools/levels.py`): `.` sky, `:` stars, `*` tuft, `#` ground (auto grass top / soil), `=` stone,
`^` thorns, `G` lantern (one), `@` start (one, on solid ground), `b` beetle (on ground, max 4,
max 3 per row). `; name: TEXT` names the screen. The compiler fails the build on any rule break
and writes a map hash the ROM reports, so a test can prove which map is running.

## Test scenario (as the starter's replays do it)
Read-only debug block (scene, level, hero position and velocity, ground, coyote frames, deaths,
cause, restarts, respawns, clears, last sound, level hash, first beetle), event-synchronised:
title -> walk -> walk into thorns (death, cause thorns) -> respawn at start -> running jump onto
the ledge (lands at the ledge height) -> jump to the mound and touch the lantern (clear, jingle)
-> screen 2: SELECT restart resets hero and beetle -> walk into the beetle (death) -> step,
bridge, platform, lantern -> end screen -> START -> title -> START (new game, counters reset).
A second replay proves the feel: tap hop height, jump buffer (A in the air fires on landing) and
coyote (A two frames after leaving a ledge still jumps). Every run also checks at most 8 sprites
per scanline from shadow OAM, non-blank captures and unclipped APU output, on two emulators.
