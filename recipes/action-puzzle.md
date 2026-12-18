# Recipe: action-puzzle (push under pressure)

A single-screen grid puzzle with a clock and moving hazards: the player pushes objects onto
targets while enemies patrol fixed paths. The puzzle is the goal; the action is the pressure.
Short levels, instant retry, a reward when solved, a score. Good for any kit with a tile grid,
a few sprites and a d-pad.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| sms (sms, gg) | [`platforms/sms/starters/action-puzzle/`](../platforms/sms/starters/action-puzzle/) ("Lantern Lot": a lamplighter pushes glass orbs into lantern sockets while moths patrol the lot) | **playable template**, verified on both targets by `./gametime selftest --kit sms` |

## Core loop
1. Read the level: walls, floor, orbs, sockets, player start, enemy starts and axes, time limit, enemy speed.
2. Move one cell per input (8-frame step). Walking into an orb pushes it one cell if the cell
   beyond is floor or an empty socket.
3. Refuse a move into a wall, or a push into a wall, a lit socket or another orb: no state
   change, a bump sound and a nudge, so the player sees why nothing happened.
4. Enemies fly back and forth along one row or column, turning at anything that is not floor.
   Touching one (pixel distance, not cell) fails the level: "caught".
5. The timer counts down in seconds; the last ten tick. At zero the level fails: "time up".
6. After a fail, a short pause, then button 1 retries the level from its start (score for the
   level is lost). Button 2 restarts the level at any time during play (not counted as a fail).
7. When every socket is lit: the lanterns pulse through a palette ramp with sparkles, then a box
   counts the time bonus into the score, then the next level. After the last level, an end screen
   with the final score, then back to the title.

## Input map
| Action | Master System / Game Gear | Keyboard / pad (other kits) |
|---|---|---|
| Move / push | D-pad | arrows or WASD / d-pad |
| Start, continue, retry | button 1 (GG: also Start) | Enter or Space / A |
| Restart level | button 2 | R / Select |

The SMS Pause button is an NMI, not a joypad bit, so the starter does not rely on it. A direction
held when a step ends starts the next step at once (smooth walking); a new direction wins.

## Constraints
- Grid fits one screen. SMS/GG starter: 10x8 cells of 16x16 px. On the SMS (256x192) the field sits
  in a frame with a side panel (score, time bar, orbs left, a big lantern that lights on clear) and
  a footer; on the GG (160x144) the same field fills the window edge to edge between a one-row HUD
  and a one-row status line. Same levels, separately laid out builds.
- At most 2 enemies, 3 orbs. Worst case sprites per scanline: player 2 + pushed orb 2 + 2 x 2 moths
  = 8, the SMS/GG limit. The level compiler refuses a third enemy.
- Every level must be solvable with the enemies ignored; the compiler checks it with a push-level
  breadth-first search and fails the build otherwise. Enemies may not start within 2 cells of the player.
- Colour: one palette source with per-target quantisation. SMS 64 colours (2 bits per channel),
  GG 4096 (4 bits); the build refuses two identical entries in a palette on either target.

## Tuning points
| Knob | Starter | Effect |
|---|---|---|
| Step animation | `STEP_FRAMES` 8 | pace; enemies are timed against it |
| Enemy speed | `; moth: N` per level (frames per 16 px cell, 6..60) | pressure |
| Time limit | `; time: N` per level (10..250 s) | pressure, size of the time bonus |
| Catch distance | `CATCH_PX` 12 | fairness of near misses |
| Fail pause | `FAIL_WAIT` 40 frames | stops an accidental instant retry |
| Reward | `PULSE_FRAMES` 90, +100 per orb, +10 per second left | satisfaction vs. pace |

## Content format
One text file per level, played in name order. Header lines `; name: TITLE` (1-12 chars),
`; time: SECONDS`, `; moth: FRAMES_PER_CELL`; other `;` lines are comments. Then exactly 8 rows of
10 characters: `#` wall, `.` floor, `@` player, `o` orb, `x` socket, `M` enemy flying left/right,
`W` enemy flying up/down. The screen edge counts as a wall. `tools/levels.py` validates
(file:line:column errors), solves, and writes the C tables plus a per-level map hash the running
ROM reports, so a replay can prove the edited map is the one being played.

## Test scenario
Read-only observation of a debug block (scene, level, player cell, busy, orbs left, sockets lit,
both enemies' cells and directions, time left, score, steps, pushes, bumps, retries, restarts,
fails, fail reason, last sound, level hash, target id, bonus, reward phase, palette step),
event-synchronised (wait on `busy`, enemy cells or scene, never on wall time), run per target:
1. Title; screen size and colour space are the target's (SMS: every pixel on the 64-colour grid;
   GG: 12-bit colours in use); button 1 starts level 1 with the expected map hash.
2. Layout: the field, HUD and panel regions are drawn where the target's layout puts them
   (`rect:X,Y,W,H.colors`); on the GG the far-right lantern and the bottom row are on screen.
3. Walk, then push up into the wall above the orb: refused, `bumps` +1, bump sound.
4. Walk into the enemy's row and wait: caught, fail reason 1, fail sound.
5. Retry: player, timer, score and orbs restored.
6. Push the orb four cells into the socket: cleared, reward pulse (palette steps), bonus counted, audio peaks without clipping.
7. Level 2: walk, button 2 restart resets the player and timer, restart sound.
8. Timeout: stand still, the last ten seconds tick, time-up fail (reason 2), retry.
9. Full solve: all three levels, crossing enemy paths synced on their positions, end screen, back to the title, a fresh game.
10. Level edit: remove the wall above the orb in level 1, rebuild, replay; the ROM reports the new
    hash and the push that used to bump now moves the orb.

SMS/GG evidence: `platforms/sms/status.json`; replays in the starter's `tests/replays/`.
