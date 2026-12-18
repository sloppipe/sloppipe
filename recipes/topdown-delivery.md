# Recipe: topdown-delivery

Top-down pickup and delivery against the clock: grab a parcel at a depot, carry it to the one
door it belongs to, dodge moving hazards, finish the quota before time runs out. 15-60 s rounds.

## Core loop
1. Title, press confirm.
2. Walk to the depot; touching it gives one parcel labelled with a door number.
3. Walk to that door and knock (touch it). Right door: points + speed bonus, next parcel.
   Wrong door: buzz, "Not door N!", nothing lost (the invalid action).
4. A car hit stuns you briefly and drops the parcel back at the depot (failure + recovery).
5. Deliver the quota: win screen with score, time bonus, star rating. Timer hits zero: fail screen.
6. Retry from the result screen (or any time with retry).

## Input map
| Action | Keys | Pad |
|---|---|---|
| `move_left/right/up/down` | arrows, WASD | left stick |
| `confirm` (start, continue) | Enter, Space | A, Start |
| `retry` | R | Y |

Movement is 8-directional, normalized, no inertia. Hazards are timing obstacles, not chases.

## Tuning points (Godot starter)
| Where | Knob | Default |
|---|---|---|
| `scripts/delivery_rules.gd` | `TIME_LIMIT_FRAMES`, `PARCELS_TO_WIN` | 45 s, 5 |
| | `BASE_POINTS`, `SPEED_BONUS_MAX`, `SPEED_BONUS_FRAMES`, `TIME_BONUS_PER_SECOND` | 100, 100, 10 s, 10 |
| `scripts/main.gd` | `PLAYER_SPEED`, `CAR_SPEED`, `STUN_FRAMES`, `INVULN_FRAMES`, `SEED` | 168 px/s, 2.4 px/frame, 0.5 s, 1.3 s, 7 |
| `levels/level1.txt` | layout, doors, depot, car lanes | 30x16 tiles of 32 px |

Rule of thumb: a round trip depot-door-depot should take 4-7 s; quota x round trip should use
60-75 % of the timer so a hit or a wrong door costs the star rating, not the round.

## Content format
ASCII level, one char per 32 px tile, rectangular, closed border:
`#` wall, `H` house, `1`-`9` doors (solid, on a house edge, next to a street), `x` crate, `T` tree,
`.` street, `D` depot zone (walkable), `P` player start, `C` car start (drives along its row).
`LevelMap.validate()` checks: one `P`, a depot, at least 3 doors, a closed border, and that the
depot and every door are reachable. A logic test runs it on every shipped level.

## Constraints
- Count everything in physics frames (60/s), never wall time; seeded door order (`SEED` + attempt).
- Doors are solid; a delivery is a touch (player rect grown 4 px), edge-triggered per door.
- Keep the HUD bar (28 px) clear of the playfield; 960x540 viewport, canvas_items stretch.

## Test scenario
Replays (fixed key timelines recorded from plans, see the kit README):
- `full_run`: title capture, start, pickup, knock a wrong door (`wrong_doors == 1`), deliver 5,
  win (`phase == won`), capture, retry (`attempts == 2`, `delivered == 0`).
- `hazard`: carry a parcel into a car lane, get hit (`hits >= 1`, `carrying == -1`), pick it up
  again, deliver it.
- `timeout`: idle until `phase == failed`, capture, retry.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| godot | `platforms/godot/starters/topdown-delivery/` (Doorstep Dash) | playable template: `./gametime new NAME --kit godot --recipe topdown-delivery` |
