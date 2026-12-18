# Recipe: dodge (single-screen survival)

Move along one axis while things fall or cross the screen; every one that gets past scores, time
survived scores, a hit costs a life (or ends the game), and the hazards escalate. Game over shows
the score; one button or switch starts again. 15-60 seconds a round. The smallest complete
arcade loop, so it fits the tightest machines (Atari 2600) as well as any modern kit.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| atari2600 (a2600) | [`platforms/atari2600/starters/dodge/`](../platforms/atari2600/starters/dodge/) ("Hailstorm Hollow": a gardener with an umbrella dodges hail; batari Basic, 4 KiB) | **playable template**, verified by `./gametime selftest --kit atari2600` |

## Core loop
1. Title: the hazards drift harmlessly as an attract mode. A selector (2600: the SELECT switch)
   picks the difficulty; fire (or RESET) starts. The round's randomness depends only on the
   frames spent on the title, so humans get variety and replays repeat exactly.
2. Walk left and right along the ground. Hazards spawn at the top at a random x and fall.
3. A hazard that reaches the ground is "dodged": +1 point and a short tick. One more point per
   second survived.
4. A hit: lives - 1, a crunch, the screen flashes and the hazards freeze for ~0.75 s, then the
   sky clears (fresh hazards at the top) and the player blinks, invulnerable, for 1 s.
5. Every few dodges the level rises (a short rising tone): more hazards at once (2600: the same
   sprite drawn 1, 2 or 3 times with NUSIZ), then faster ones on the harder settings.
6. No lives left: game over banner, hazards gone, score kept. Fire restarts after a short input
   lock (so a held button can't skip the screen); RESET restarts any time; SELECT returns to the title.

## Input map
| Action | Atari 2600 | Other kits |
|---|---|---|
| Walk | joystick left/right | arrows / A-D / d-pad, touch halves of the screen |
| Start, retry | fire; console RESET at any time | Enter / Space / Start, tap |
| Difficulty | console SELECT on the title | menu or a key on the title |

## Constraints
- One screen, no scrolling. 2600: 160x192 visible, playfield blocks 4 px x 8 lines over the
  centre 128 px (batari Basic standard kernel), 2 player sprites + ball (+ missiles when not
  traded for multicolour sprites), 128 bytes of RAM (26 free for the game), 4 KiB ROM.
- Collisions should be what the player sees: the 2600 starter uses the TIA's hardware collision
  latches, so a hit is pixel-exact on every copy of a hazard.
- Count game frames, not wall time: survival points, invulnerability, the hit pause and the
  game-over lock all tick per game frame.
- Escalate by count of dodges (or time played), never by score: score sources may change.
- Readable at a glance: hazards light/icy against a dark sky; the player warm-coloured; lives
  and difficulty as bars by the score.
- Sound: one channel for events (start, hit, game over), one for ticks (landed, level up, select).

## Tuning points
| Knob | Hailstorm Hollow (`src/game.bas` consts) | Effect |
|---|---|---|
| Lives | `startlives` 3 | round length; the selftest edits it to 4 |
| Walk speed | `walkspeed` 2 px/frame, `xmin`/`xmax` 16/136 | escape options |
| Level step | `levelstep` 6 dodges | how fast the clusters grow |
| Fall speed | `spawn_hail`: 1 px/frame; 2 on storm >= 2 from level 2; 3 on storm 3 from level 3; ball `storm + 1` | difficulty spread between storms |
| Hit pause, invulnerability | `pausehit` 45, `invframes` 60 frames | fairness after a hit |
| Survival tick | `survivetick` 60 frames per point | score spread |
| Game-over lock | `overwait` 40 frames | stops a held fire from skipping the result |

## Content format
No level files. Patterns come from a seeded generator (bB `rand`, seeded to a constant at power-on
and advanced on the title). Art is inline in the source: sprites as `player0:`/`player1:` bit rows
(bottom row first) with per-line colour tables, playfields as 32x11 `X`/`.` grids, one per screen
(title word, play, OVER word), and per-row playfield colours.

## Test scenario
Read-only RAM observation (2600: by DASM symbol, no debug block fits), real joystick, fire and
console-switch input. `dodge` steers the joystick away from falling hazards it observes (every
NUSIZ copy), `chase` walks into the lowest one; nothing is written into the game.
1. Title capture; SELECT three times cycles the difficulty 1 -> 2 -> 3 -> 1 (capture at 3).
2. Fire: 3 lives, score 0, start sound audible (capture).
3. Walk left into the wall (x stops at the wall), then right.
4. Dodge until 14 hazards have landed: no hits, level >= 2, score >= 14 (capture).
5. Walk into a hazard: a hit, 2 lives, hit sound audible, no clipping (capture, GIF of the play).
6. Play resumes with invulnerability; two more hits end the game (capture).
7. Fire right away is ignored; after the lock, fire starts game 2 with everything reset.
8. Dodge a little, then RESET: game 3 starts with score 0 (capture).
9. A second replay on the hardest storm survives to the three-in-a-row level (capture).
