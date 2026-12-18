# Recipe: racer-3d

A short low-poly time trial: one controllable vehicle, a chase camera, a closed course with
checkpoints that must be passed in order, a way to get back on track, a finish time, retry.
One lap of 30-60 s.

## Core loop
1. Title, press confirm. 3-2-1-GO countdown (inputs ignored, engine idles).
2. Drive through the glowing gate; it turns green and the next one lights up. Out-of-order
   gates and backwards crossings don't count.
3. Barriers slow you down hard (bump: speed x0.55, sound, flash). Some stretches have no
   barriers: drive off and you fall in, then reset to the last gate passed after ~0.7 s.
4. Reset to checkpoint at any time (R): back on the road just past the last gate, at rest.
5. Pass the finish line (the last checkpoint) after every gate: finish time, best this session,
   resets and bumps. Confirm to race again.

## Input map
| Action | Keys | Pad |
|---|---|---|
| `accelerate` | W, Up | A, right trigger |
| `brake` (reverse when stopped) | S, Down | B, left trigger |
| `steer_left` / `steer_right` | A/D, Left/Right | left stick |
| `reset_checkpoint` | R, Backspace | Y |
| `confirm` (start, retry) | Enter, Space | Start |

Digital steering must be drivable: steering rate scales with speed and the camera is smoothed.

## Tuning points (Godot starter)
| Where | Knob | Default |
|---|---|---|
| `scripts/kart.gd` | `MAX_SPEED`, `ACCEL`, `BRAKE`, `DRAG`, `STEER_RATE`, `STEER_FULL_SPEED`, `WALL_SPEED_KEEP` | 30 m/s, 16, 34, 0.08, 2.1 rad/s, 7 m/s, 0.55 |
| `scripts/race_rules.gd` | `COUNTDOWN_FRAMES`, `FALL_RESET_FRAMES` | 3 s, 40 frames |
| `scripts/main.gd` | `CAM_DIST`, `CAM_HEIGHT`, `CAM_LOOK_AHEAD`, `GRID_BACK` | 7.5, 3.2, 5, 9 m |
| `course/course.json` | points, width, checkpoints, open spans | 13 points, 12 m, 5 gates, one rail-less bridge |
| `art/make_gate.py` | gate size and materials (regenerates `assets/gate.gltf`) | 12 m opening |

The arcade model is a scalar speed with yaw steering on a `CharacterBody3D` (`move_and_slide`),
so collisions with barriers and gate pillars come from the physics engine and there is no
tumbling. Swap in `VehicleBody3D` only if the game needs suspension.

## Content format
`course/course.json`: `points` = closed centerline control points `[x, z]` in metres (Catmull-Rom
smoothed, `samples_per_segment` samples each), `width`, `checkpoints` = control-point indices in
passing order with the start/finish point last, `open` = `[from, to]` control-point spans without
barriers, `seed` for scenery. Logic tests check that the lap length suits a 20-60 s lap, that
non-adjacent stretches never come closer than 1.6 road widths, that gate crossing is
directional, and that the open span exists. The gate prop comes from `art/make_gate.py`
(glTF 2.0 generated with the standard library), imported by Godot like any artist asset; a logic
test checks its scale, origin, orientation and node/material names.

## Constraints
- Physics frames only (60/s); the race timer is frames raced. No wall-clock logic.
- The camera, hover bob and HUD are visual only and never feed back into gameplay.
- Resets are gameplay (player input or falling), never a test hook.

## Test scenario
- `full_run`: title, countdown capture, first gate (`next_cp == 1`), deliberate barrier bump
  (`wall_hits >= 1`), finish (`phase == finished`, `next_cp == 5`), finish capture, retry
  (`phase == countdown`, `attempts == 2`).
- `fall_reset`: drive off the rail-less bridge, automatic reset (`resets == 1`, progress kept),
  manual reset (`resets == 2`), carry on through the next gate.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| godot | `platforms/godot/starters/racer-3d/` (Hoverloop) | playable template: `./gametime new NAME --kit godot --recipe racer-3d` |
