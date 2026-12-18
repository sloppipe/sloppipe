# Recipe: collectathon-3d

A short third-person 3D collect-them-all: one controllable character or vehicle, a follow camera,
a small arena or island, N collectables, hazards that send you back, a race clock, a finish screen
with time and rank, retry. One run of 15-60 s.

## Core loop
1. Title (camera orbits the player), confirm to start. The clock starts on the first tick.
2. Drive or run to collectables; each one pops with a sound and a counter `got/N`.
3. Hazards reset you to the spawn after a short beat (fall or zap: 1 s). Collected items
   stay collected; the clock keeps running, so a reset costs time, not progress.
4. The last collectable ends the run: time, rank letter from thresholds, resets, session best.
   Confirm to race again (attempt 2, clean run). Restart (R) and pause (P) work any time.

## Input map
| Action | Keys | Touch | Pad (not wired in the starter) |
|---|---|---|---|
| `throttle` (+ forward, - reverse) | Up/W, Down/S | joystick y | left stick y / triggers |
| `steer` (+ right) | Right/D, Left/A | joystick x | left stick x |
| `start` (start, race again) | Enter, Space | tap the game | Start |
| `pause` | P, Esc | II button | Select |
| `restart` | R | ↻ button | Y |

Analog values are quantised to 1/32 so a recorded input stream replays exactly. Tank-style
steering (stick x turns, stick y drives) keeps the sim independent of the camera; turning in
place is allowed at 45% rate so a stuck player can always recover.

## Constraints
- Fixed 60 Hz simulation in plain TypeScript; the renderer never changes game state. The camera,
  bobbing, wheel spin and HUD are visual only.
- Hazards are data (edges, rotating arms); the arm angle is a function of run ticks, so a run is
  deterministic from its inputs.
- Content must be fair: the build refuses a collectable that is off the ground or inside a
  hazard sweep, and the route planner must reach every collectable safely.
- 3D props come from editable sources (code or a DCC file) with fixed conventions: metres, +Y up,
  front faces +Z, origin on the ground under the middle, named material and node names.

## Tuning points (PlayCanvas starter)
| Where | Knob | Default |
|---|---|---|
| `src/logic/tuning.ts` | `ROVER.maxSpeed`, `accel`, `brake`, `drag`, `turnRate`, `pivotShare`, `radius` | 9 m/s, 14, 26, 7, 2.7 rad/s, 0.45, 0.7 m |
| `src/logic/tuning.ts` | `PICKUP_RADIUS`, `FALL_TICKS`, `ZAP_TICKS` | 1.3 m, 60, 60 |
| `levels/island.json` | ground discs, bridges, rocks, zappers (length, speed), sprockets, `rank` | 3 islands, 2 bridges, 1 zapper, 8 sprockets, S<=24 s A<=32 s B<=45 s |
| `src/game/view.ts` | `CAM`, `CAM_PORTRAIT` (distance, height, look-ahead) | 6.8/3.4/2.2, 7.4/6.2/2.6 |
| `art/rover.ts`, `art/sprocket.ts` | colours (sRGB), sizes | orange rover ~1.5 x 1.3 x 1.7 m, 1 m gear |

## Content format
`levels/island.json` (see the starter README): `spawn [x, z, heading]`, `ground [[x, z, r]]`,
`bridges [[x1, z1, x2, z2, w]]`, `rocks [[x, z, r]]`, `zappers [{x, z, length, speed, phase}]`,
`sprockets [[x, z]]`, `rank [[letter, seconds]]`. Parsed and validated by a Vite plugin; every
problem is listed and fails the build.

## Test scenario
- Logic (Vitest): drive along the heading, steer sign, rock bump, pickup once within the radius,
  fall -> respawn after exactly `FALL_TICKS` with pickups kept, zapper -> respawn, pause freezes
  the clock, restart, rank thresholds, an autopilot clears the island (also with 3 ticks of input
  lag), two identical runs are byte-identical, retry keeps the best time, island validation
  lists errors, GLB faces/scale/origin/facing/materials.
- Browser (Playwright, production bundle): desktop keyboard: title -> drive -> reverse off the
  edge (fall, respawn) -> drive into the zapper (zap, respawn) -> autopilot collects all 8 ->
  finish (time, rank, resets) -> race again; pause/restart; SFX offline render (audible, no
  clipping); forced high tier capture. Phone touch: joystick drives and steers, pause/restart
  buttons, collect one sprocket by joystick, reverse off an edge; full run to the finish at phone
  size; landscape layout. Every test fails on console errors, page errors, failed requests and
  blank frames; captures are checked for the rover's body colour around its projected position.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| playcanvas (web) | `platforms/playcanvas/starters/collectathon-3d/` | playable template (Sprocket Isle) |
| godot (linux) | none yet; `platforms/godot/starters/racer-3d/` is the nearest (vehicle, chase camera, glTF prop, resets) | guidance only |
