# Recipe: platformer

A short precision platformer: run, jump over hazards and gaps, collect things, reach a goal.
One screen-scrolling level, 15-60 s per run, instant retry.

## Core loop
1. Run right through a level; jump hazards (spikes), gaps (pits) and steps (walls).
2. Collect pickups for score on the way; some sit on optional ledges for skilled players.
3. Touch a hazard or fall in a pit: short death beat (~0.7 s), respawn at the start, keep pickups.
4. Reach the goal: clear screen with pickups, time, falls, time bonus and score. Confirm to replay.

## Input map
| Action | Keyboard | Touch | Pad (if the kit has one) |
|---|---|---|---|
| Move | Left/Right, A/D | on-screen left/right buttons | D-pad |
| Jump (hold for height) | Space, Up, W, Z, X | on-screen jump button | A |
| Start / confirm | Enter (jump also starts) | tap the game or jump | Start |
| Pause / resume | P, Esc | pause button | Start |
| Restart run | R | restart button | Select |

A press shorter than one tick must still register: latch presses between ticks.

## Jump handling (the part that makes it feel right)
All numbers are per tick at a fixed 60 Hz; game logic counts ticks, never wall time.

| Tuning point | Kindle value | What it does |
|---|---|---|
| Take-off velocity | -5.4 px/tick | sets apex with the held gravity |
| Gravity while rising with jump held | 0.30 px/tick² | long, floaty rise |
| Gravity otherwise | 0.60 px/tick² | snappy fall; cut jumps drop fast |
| Jump cut | release while vy < -2.0 → vy = -2.0 | variable height: a tap is ~10 px, a full hold ~46 px (≈3 tiles) |
| Max fall | 5.5 px/tick | stays below tile size, so no tunnelling |
| Coyote time | 6 ticks | jump still allowed for 6 ticks after walking off a ledge |
| Jump buffer | 6 ticks | a press up to 6 ticks before a jump becomes possible fires on landing |
| Run | max 2.0 px/tick, accel 0.25, decel 0.35, air 0.18 | full jump clears ~4 tiles horizontally |

Rules of thumb: presses are edges (holding jump never re-jumps); coyote and buffer are counted
from the tick the state changed; resolve X then Y against the tile grid; hazard hitboxes are
smaller than their tiles (spikes: lower half, 2 px inset) so near misses feel fair.

## Constraints
- Body ≤ 1 tile so it fits single-tile corridors; max speeds below tile size per tick.
- Level height ≈ one screen plus a little; scroll horizontally with a smoothed camera.
- Gaps ≤ 3 tiles at ground level (4 when dropping from higher ground); walls ≤ 2 tiles.
- A hazard right after a landing needs ≥ 2 tiles of run-up.

## Content format
Levels are text, one character per tile, validated at build time (a bad level fails the build
with every problem listed):

```
#  rock      .  air      P  spawn (exactly one, standing on rock)
G  goal (exactly one, on rock)    o  pickup    ^  spikes (on rock)
;  comment line   ; name: Level Title
```

Rows must be rectangular; the first and last columns must be rock in the spawn row. Art is
authored as text grids too (one character per pixel, palette in code).

## Test scenario
Logic (no renderer): full-hold apex and air time; a tap jumps lower; holding never re-jumps;
coyote boundary (tick N jumps, N+1 does not); buffer boundary; flush wall stop; head bonk;
spikes and pit deaths with respawn; pickup scores once; goal clears with the time-bonus formula;
pause freezes ticks; restart resets; same inputs give the same trace; the shipped level is
beaten by the autoplayer within 10-60 s.

Playtest (the real build): title frame → start → full jump (rise and land on the same floor
height) → walk into the first spikes (death, respawn at spawn) → autoplayer run to the goal
collecting pickups (score = pickups x 100 + bonus) → clear frame → play again → pause freezes
game time → restart resets. Assert through read-only state, capture title/gameplay/clear, and
fail on errors, missing assets or a blank frame.

## Implementations
| Kit | Path | Kind | Evidence |
|---|---|---|---|
| phaser (web) | `platforms/phaser/starters/platformer/` (Kindle) | playable template | `platforms/phaser/status.json` (`./gametime selftest --kit phaser`) |
| godot (linux, windows export) | `platforms/godot/starters/platformer/` (Hearthspark) | playable template | `platforms/godot/status.json` (`./gametime selftest --kit godot`) |

The autoplayer in `platforms/phaser/starters/platformer/tests/support/autoplay.ts` (run right,
jump when a hazard, wall or gap is ahead, hold to the apex) is a reusable way to prove a level is
beatable with ordinary inputs.

## Godot: Hearthspark
A small ember climbs a frozen cave to relight the hearth: three stages and a boss, 24 px tiles,
desktop 960x540. It extends the core loop above with what a game-jam platformer usually needs:

| Stage | New idea | Enemies and hazards |
|---|---|---|
| 1 First Light | moving platforms (a horizontal log over a pit, a lift up a cliff) | beetles (walkers, stompable), pits |
| 2 Icicle Hall | falling icicles (shake, then drop when you pass below), spike beds | moths (flyers, stompable), beetles |
| 3 Glass Gap | the dash gem: dash smashes cracked ice and crosses 5-tile gaps | all of the above |
| 4 The Hearth | Frostmaw: telegraph, leap, slam (two ground shockwaves), dazed; stomp its crown 3 times | shockwaves |

- Collectibles have a reason: each clock shard takes 1 s off the stage time; best stage times and
  the best full run are saved (`user://save.cfg`). Lanterns are checkpoints; death is a 32-frame
  beat, then respawn at the last lantern; R restarts the stage.
- Movement numbers are all named in `data/tuning.json` (defaults in `scripts/tuning.gd`). Tiles are
  24 px, so the values differ from the Kindle table: take-off -8.0, rise gravity 0.42, fall 0.85,
  jump cut -3.0, max fall 9.0, run 3.0 px/frame, coyote 6, buffer 6, dash 7.5 px/frame for 12
  frames. A full jump rises 76 px (3.2 tiles), lands after 33 frames and covers about 4 tiles.
- Press edges come from the held state (`main.gd` `_edge`), the same rule the world uses: in Godot
  4.8 `Input.is_action_just_pressed` reports an injected press one physics frame after
  `is_action_pressed`, which would make a replayed jump land a frame late.
- Content is data: levels are text (`levels/*.txt`, legend in `scripts/level_data.gd`), stage order
  in `data/campaign.json`, enemies in `data/enemies.json` (walker, flyer, boss behaviours).
- The whole stage is a pure `World` (`scripts/world.gd`) with `snapshot()`/`restore()`. The autopilot
  (`tests/autopilot.gd`) rebuilds the stage from the snapshot in `gt_state()` and runs a best-first
  search over 6-frame held inputs through the real simulation, discarding branches that die, so
  any valid stage can be proven finishable without route hints. Measured on the shipped stages
  (0 deaths): 1193, 1048, 725 and 465 frames; the recorded full run is 4114 frames with menus.
- Tests: logic (coyote and buffer at the boundary frame and one past it, full and tapped jump
  heights, hold never re-jumps, walls and ceilings, deaths and checkpoint respawn, shard bonus,
  dash lock and smash, one air dash, stomps, movers, the boss, validators) and three replays:
  `full_run` (all stages, unlock, boss, results), `mechanics` (coyote one frame late is buffered,
  last-frame coyote jump, buffered landing jump, checkpoint respawn, pause, settings, restart),
  `hazards` (pit, stomp, spikes or icicle deaths and respawn at the start).
