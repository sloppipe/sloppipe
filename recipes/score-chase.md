# Recipe: score-chase (arcade round)

A short timed round on one screen: grab things for points, a hook that multiplies the score,
hazards that end the chain, difficulty that climbs during the round, a session high score, game
over and instant retry. 30-60 seconds a round. Good for fantasy consoles, the browser and any kit
with a d-pad.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| tic80 (tic80) | [`platforms/tic80/starters/score-chase/`](../platforms/tic80/starters/score-chase/) ("Spark Skimmer": a star-catcher chains sparks while dodging spiked mines) | **playable template**, verified by `./gametime selftest --kit tic80` |

## Core loop
1. Title shows the session best; a button starts a round (the round's random seed comes from the
   frames spent on the title, so humans get variety and replays repeat exactly).
2. Move freely; collectibles keep respawning (Spark Skimmer: 3 sparks on the field, each lives a few
   seconds and blinks before it vanishes).
3. **Hook: the chain.** A pickup within the combo window raises the multiplier (x1..x8); the combo
   bar drains, and an empty bar or a hit resets it to x1. Points = base x multiplier.
4. Hazards cost a shield and the chain, followed by a short invulnerable blink. No shields left ends the round early.
5. Difficulty steps up on a fixed clock of frames actually played: one more hazard, faster hazards,
   shorter-lived pickups. A rare bonus pickup adds time and pays x5.
6. Round over (time, or all shields gone): banner, score count-up, best, "NEW BEST!", stats, then
   retry with one button after a short input lock (so a held button can't skip the screen).

## Input map
| Action | TIC-80 (keyboard / pad) | Other kits |
|---|---|---|
| Move (8 directions, diagonals normalised) | arrows / d-pad | arrows or WASD / stick |
| Dash (short burst in the held direction, ignores hazards, cooldown) | Z / A | Space or Shift / A |
| Start, retry | Z / A | Enter or Space / Start |

## Constraints
- One screen, no scrolling. TIC-80: 240x136, HUD in the top 9 px, 16-colour palette (Sweetie 16).
- Count game frames, not wall time: the round timer, difficulty tiers and combo window all tick
  in update steps, so a slow frame never steals time from the player.
- Difficulty must depend on time played, not on the timer (a time bonus must never make the game easier).
- Readable at a glance: pickups warm (yellow/orange), hazards red with light spikes, player cyan;
  a new hazard blinks harmlessly for 1 s before it goes live.
- Sound: at most one channel for SFX over the music (TIC-80: music on channels 0-2, SFX on 3).

## Tuning points
| Knob | Spark Skimmer | Effect |
|---|---|---|
| Round length | `ROUND_SECONDS` 45 | session length; the selftest edits this to 30 |
| Combo window | `COMBO_FRAMES` 150 | how forgiving the chain is |
| Multiplier cap | `MAX_MULT` 8 | score spread between good and great runs |
| Shields | `SHIELDS` 3 | how often a round ends early |
| Movement | `SPEED` 1.6, `DASH_SPEED` 3.6, `DASH_FRAMES` 10, `DASH_COOLDOWN` 40 | feel and escape options |
| Difficulty clock | `TIER_SECONDS` 10; `mine_speed()` 0.55 + 0.18/tier; `spark_life()` 360 - 45/tier frames | ramp steepness |
| Bonus | `GOLD_EVERY` 480 frames, +3 s, x5 | comeback and greed |

## Content format
No level files: the round is generated from a seeded RNG (xorshift32 in the cart). Art and sound
live in the TIC-80 text cart (`cart.lua` sections: TILES, WAVES, SFX, PATTERNS, TRACKS, PALETTE),
editable in TIC-80's own editors or as hex rows (formats in the starter's README).

## Test scenario
Read-only observation of a debug block the game writes into free RAM every frame (scene, score,
best, multiplier, shields, time left, player and nearest pickup/hazard/bonus positions, hazard
count, tier, pickups, hits, rounds, last sound and count, round length, best chain, end reason).
Input is real pad presses. `chase`/`dodge` steer the d-pad toward an observed position, and
`dodge` also steers away from hazards that come within 20 px. Nothing is written into the game.
1. Title (capture), start: score 0, 3 shields, 2 hazards, start sound.
2. Move right 30 frames: the player x grows by the expected amount.
3. Grab a pickup: score > 0 and the pickup sound. Keep grabbing until 6: best chain >= x3.
4. Dash: dashing flag and dash sound. Grab the bonus: bonus sound (capture).
5. Fly into a hazard: one shield gone, chain back to x1, hit sound (capture). Two more hits: the round ends
   "wrecked" with a new best and the fanfare (capture and GIF of the count-up).
6. Retry: round 2, score 0, 3 shields, best kept.
7. A second replay plays a whole round by dodging: tiers 1, 2, 4 add hazards on schedule, the last
   seconds tick, the round ends on time with shields left.
8. Gates: no blank capture, audio audible and never clipping, the same replay twice gives the
   same per-frame digest (picture, audio, debug block), a failing replay exits nonzero.
