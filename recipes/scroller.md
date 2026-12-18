# Recipe: scroller

A side-scrolling action level on a console with hardware layers: run and jump right through a
level wider than the screen, layered parallax behind it, pickups, hazards and walking enemies, a
goal flag. One level, 30-90 s per run, three lives, score and a session high score.

Close to `platformer` (same jump feel); the difference is the console shape: a camera over a wide
tile map, several background layers scrolling at different rates, sprites with a per-line limit,
knockback and lives instead of instant retry, and enemies you can stomp.

## Core loop
1. Title (camera pans the level, blinking PRESS START, high score) → START.
2. Run right; the camera leads the player. Jump thorns, a pit and steps; hop onto planks
   (one-way: pass through from below, land from above).
3. Pickups score; landing on a walking enemy squashes it and bounces you; touching an enemy or a
   hazard costs a life with knockback and a short invulnerable blink. Falling into a pit costs a
   life and respawns you on the last safe ground.
4. Touch the flag: LEVEL CLEAR with pickups, bonus (fixed + per life left). START → title.
5. No lives left: GAME OVER, START → title. A new run resets the level; the high score stays.

## Input map
| Action | Pad (SNES) | Keyboard (if a kit has one) |
|---|---|---|
| Run | D-pad left/right | Left/Right, A/D |
| Jump (hold for height) | B (A also works) | Space, Z |
| Dash (hold) | Y | Shift, X |
| Start / continue | START | Enter |

Presses are edges: holding jump never re-jumps.

## Tuning points (SNES starter values; 12.4 fixed point, per game frame at 60 Hz)
| Point | Value | Effect |
|---|---|---|
| Run max / dash max | 24 / 36 (1.5 / 2.25 px) | dash jump clears ~5 tiles, a run jump ~3.5 |
| Accel / friction | 2 / 3 | about 12 frames to full run speed |
| Gravity / max fall | 5 / 80 (5 px) | max fall stays below a 16-px tile |
| Jump velocity / cut | 96 / 32 | full hold ~58 px (3.5 tiles); a tap ~20 px |
| Coyote / jump buffer | 6 / 6 frames | forgiving ledges and early presses |
| Stomp bounce | 72 | a stomp lifts you ~2 tiles |
| Knockback | 18 frames, vx 28, vy 56 | pushes you out of the hazard |
| Invulnerable | 90 frames | blinking; no further hits |
| Camera lead / parallax | 112 px / backdrop at 1/4 camera speed | |

## Constraints
- Body 16x16 with a smaller hitbox (3 px inset, feet at the bottom row); hazards hurt from the feet.
- Gaps ≤ 2 tiles at ground level (a dash jump clears 5); steps ≤ 1 tile per jump.
- Sprites per scanline: the SNES shows 32 sprites / 34 8-px slivers per line; keep pickups and
  enemies spread out vertically (the starter's budget check computes the worst line).
- Game logic counts game frames, so a slow frame never makes a jump shorter.

## Content format
- Level: a text grid (`assets/level.txt`), one character per 16x16 cell: `#` ground, `X` stone
  block, `=` plank (one-way), `^` thorns, `o` pickup, `b` enemy, `P` start (one), `F` flag (one),
  plus decoration characters. Generated at build time into a tile map, a collision map and object
  lists; a bad level fails the build.
- Art: text pixel grids with a palette per sheet (`sprites.txt`, `tiles.txt`), a parallax backdrop
  described in JSON and drawn by code, sound effects described in JSON and synthesised by code.

## Test scenario
Replays on the real ROM with read-only state observation, synced on game events (`until`):
- smoke: title → start → run → jump the first thorns → camera and parallax moved, no lag frames.
- pickup: collect ground pickups, jump-collect the ones over the thorns, hop onto the planks.
- hit: walk into thorns: life lost, knockback, invulnerability, recovery, then clear them.
- clear: stomp every enemy, cross the pit, climb the steps, touch the flag; clear bonus; restart
  from the title resets everything but the high score.
- gameover: fall into the pit until lives run out; game over → title.
Captures: title, gameplay, clear, game over (non-blank). Audio: every run has sound and no clipped
samples.

## Implementations
| Kit | Path | Kind | Evidence |
|---|---|---|---|
| snes (PVSnesLib) | `platforms/snes/starters/scroller/` (Meadow Dash) | playable template | `platforms/snes/status.json` (`./gametime selftest --kit snes`) |
