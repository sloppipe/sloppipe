# Recipe: twin-stick

A top-down arena shooter: move with one stick, aim and fire with the other, survive waves in a
single-screen arena, grow your weapon between waves, beat a boss, chase a score. 5-10 min per
campaign; endless mode for score runs.

## Core loop
1. A wave starts: enemies sprout at the arena edges after a short warning marker (never on top
   of the player).
2. Move, aim, fire; dash through danger with invulnerability frames. Kills raise a combo; the
   combo sets the score multiplier; any hit resets it.
3. Wave cleared: pick one of three weapon upgrades ("grafts"). They stack and combine.
4. Wave 10 is the boss. Beat it to win the campaign; endless mode keeps going, bigger and
   faster, with the boss every tenth wave, until you fall.
5. Results: score, best, wave, kills, best multiplier, time, upgrades taken. Confirm to replay.

## Input map
| Action | Keyboard + mouse | Pad |
|---|---|---|
| Move | WASD | left stick, d-pad |
| Aim + fire | arrow keys (aim and fire together), or mouse aim + left button | right stick (past ~1/3 fires), RT fires along the last aim |
| Dash | Space, Shift, right mouse button | LB, RB, LT |
| Pick an upgrade | 1 / 2 / 3, or up/down + Enter | d-pad + A |
| Pause / back | Esc, P | Start / B |
| Menus | up/down + Enter | d-pad + A |

The aim source switches to whatever moved last: a mouse motion switches to mouse aim, a stick or
arrow push switches back. Game logic sees only "move", "aim", "fire", "dash pressed" per tick.

## Rules worth keeping
- Fixed 60 Hz ticks; all timers count ticks. One seeded integer RNG owns every random choice
  (spawn points, drops, upgrade offers), so a seed plus the inputs replays exactly. The seed is
  visible and changeable on the title screen.
- Spawn warnings ~0.75 s, at a minimum distance from the player.
- Dash: fixed distance, a short invulnerability window (in ticks, tested to the tick), a cooldown
  shown on the player.
- Hit: lose a heart, ~1.25 s of grace frames, multiplier reset. A shield absorbs one hit.
- Screen-clear pickup: kills everything but the boss (the boss loses a slice), clears shots.
- Upgrades change how you play, not just numbers: more projectiles (fan), fire rate, pierce,
  wall bounce, damage/size, homing, burst-on-kill, speed/range. Offers never repeat within one
  choice and never exceed an upgrade's max.
- Difficulty ramp is data: per-wave enemy counts, spawn spacing, hp and speed scales. Test that
  the total enemy hit points per wave grows over the campaign and keeps growing in endless.

## Tuning points (Bloomguard values; all in `data/tuning.json`)
| Tuning point | Value | Notes |
|---|---|---|
| Move speed / accel | 3.2 px/tick, lerp 0.35 | snappy but not instant |
| Dash | 9 px/tick for 9 ticks, 14 invulnerable ticks, 45-tick cooldown | the window outlasts the move a little |
| Hit grace | 75 ticks | |
| Shot | 8 px/tick, 52-tick range, 11-tick cooldown, 9 deg fan per extra seed | |
| Multiplier | +1 per 10 kills, max x8 | |
| Drops | 3% per kill, bomb or shield | |
| Spawn warning / min distance | 45 ticks / 180 px | the boss warns twice as long |

## Content format
JSON in `data/`: `enemies.json` (behaviour + numbers per kind), `upgrades.json` (per-level stat
changes; all stack), `waves.json` (ten waves of spawn groups: enemy, count, start, every; hp and
speed scales; `boss_wave`), `tuning.json`. Validators reject unknown keys, behaviours, stats and
enemies with a message naming the file and key.

## Test scenario
- Logic: data validators catch typos; the ramp grows over 10 waves and in endless; the same seed
  gives the same spawns (different seeds differ); every upgrade applies and they stack and
  combine; offers respect max; the dash invulnerability window to the tick; grace frames; shield;
  bomb; multiplier; charger telegraph; a headless bot run that reaches and beats the boss.
- Replays: a win (whole campaign, boss, results), a loss (endless until the player falls), and
  a mechanics run (keyboard, mouse and pad aim, dash window, upgrade pick, pause, settings,
  restart on the same seed).

## Implementations
| Kit | Starter | Kind | Proof |
|---|---|---|---|
| godot (linux, windows export) | `platforms/godot/starters/twin-stick/` (Bloomguard) | playable template | `platforms/godot/status.json` (`./gametime selftest --kit godot`) |

## Godot: Bloomguard
A lantern drone defends a night greenhouse from a spore bloom. 960x540, everything drawn in
code, procedural sound and music.

| Enemy | Behaviour | What it asks of you |
|---|---|---|
| Spore mite | chaser | keep moving; crowds |
| Pollen wisp | weaver (sine approach) | lead your shots |
| Ram beetle | charger: telegraph line, then a fast straight charge | sidestep or dash |
| Spitter bulb | shooter: keeps its distance, strafes, spits slow spores | close in, dodge spores |
| Puffball | splitter: bursts into three mites | kill it away from you |
| Mother Bloom (wave 10) | boss: spiral spore rings, summons mites, enrages at half life | everything at once |

Upgrades (8): Twin Sprout (+1 seed), Quick Pollen (fire rate), Thorn Tip (pierce), Rubber Seed
(bounce), Acorn Shell (damage, size), Sunseeker (homing), Seed Pod (burst on kill), Tailwind
(speed, range). Pickups: bloom bomb (screen clear) and shield.

Tuning by automated play (`tests/autopilot.gd` policy, headless): a perfect-reaction bot wins
the seed-1 campaign without losing a heart (about 7000-8000 ticks); with a 10-tick reaction lag
and aim wobble it wins narrowly or falls to the boss; with an 18-tick lag it falls between waves
4 and 9. Endless: the perfect bot reaches wave 30-40.
