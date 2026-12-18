# Recipe: puzzle (push-block)

A single-screen grid puzzle: the player pushes blocks onto target cells. Short levels, instant
retry, undo, a reward when solved. Good for any kit with a tile grid and a d-pad or arrow keys.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| gameboy (dmg, gbc) | [`platforms/gameboy/starters/puzzle/`](../platforms/gameboy/starters/puzzle/) ("SUNPOTS": a hedgehog pushes flower pots into the sun) | **playable template**, verified by `./gametime selftest --kit gameboy` |

## Core loop
1. Read the level: walls, floor, blocks, targets, player start.
2. Move one cell per input. Walking into a block pushes it one cell if the cell beyond is free.
3. Refuse a move into a wall, or a push into a wall or another block: no state change, a bump
   sound and a small nudge animation so the player sees *why* nothing happened.
4. When every block sits on a target: victory animation and jingle, then the next level.
5. After the last level: an end screen with total moves, then back to the title.

## Input map
| Action | Game Boy | Keyboard / pad (other kits) |
|---|---|---|
| Move / push | D-pad | arrows or WASD / left stick or d-pad |
| Undo one step | B | Z or Backspace / B |
| Restart level | SELECT | R / Select |
| Start, skip victory | START (A also skips) | Enter or Space / Start |

Edge-triggered moves, one buffered move while an animation runs, auto-repeat after holding a
direction (14 frames on GB). No diagonal moves; the first pressed direction wins.

## Constraints
- One block per push (no chains). Blocks cannot be pulled. Number of blocks == number of targets.
- Grid fits one screen. GB: 10x8 cells of 16x16 px under a 2-row HUD; up to 6 blocks per level.
- Every level must be solvable; check it with a solver at build time, not by hand.
- Readability without colour: walls, floor, targets, blocks and "block on target" must differ by
  shape and contrast (GB: the 4 DMG shades), colour only reinforces it.

## Tuning points
| Knob | GB starter | Effect |
|---|---|---|
| Step animation | `STEP_FRAMES` 8 (2 px/frame) | feel; longer = calmer, slower replays |
| Bump nudge | `BUMP_FRAMES` 6 | how loud a refused move reads |
| Hold-to-repeat | `REPEAT_DELAY` 14 | fast traversal vs. accidental double moves |
| Victory length | `WIN_FRAMES` 150, skippable after `WIN_SKIP` 50 | reward vs. pace |
| Undo depth | `HIST_MAX` 128 | memory vs. forgiveness |
| Level set | `levels/*.txt`, name order | difficulty curve: 1 block, then 2, then a corner trap |

## Content format
Sokoban-style ASCII (XSB), one level per text file, files play in name order:
`#` wall, space or `-` floor, `.` target, `$` block, `*` block on target, `@` player, `+` player on
target, `;` comment (`; name: TITLE` names the level). Floor the player cannot reach becomes
decoration. The GB starter's `tools/levels.py` validates (one player, blocks == targets, size,
walled-off targets), solves every level by breadth-first search (shortest in moves), fails the
build if one is unsolvable, and writes the C tables, a per-level map hash and `solutions.json`.

## Test scenario
Read-only observation of a debug block (scene, level, player cell, moves, pushes, bumps, undos,
restarts, blocks left, last sound, level hash), event-synchronised (wait for `busy == 0`, never on
wall time):
1. Title appears; START enters level 1 (capture title and level start).
2. A real move changes the player cell and the move count.
3. Walking into a wall: position and moves unchanged, `bumps` +1, bump sound, audio not silent.
4. Recovery: undo restores the cell and count; then a push moves a block (`pushes` +1).
5. Restart resets moves/pushes/position.
6. The shortest solution solves the level: `scene` = win, `blocks left` 0, victory capture, jingle audible.
7. Level 2: a push into a wall is refused (and the block is now stuck), restart, solve.
8. `solve_all`: every level via the solver's routes (`moves @N`), end screen.
9. Level edit: change a map, rebuild, replay; the running game must report the new map hash.

GB evidence: `platforms/gameboy/status.json`; replays in the starter's `tests/replays/`.
