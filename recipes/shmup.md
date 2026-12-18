# Recipe: shmup (scrolling shoot-'em-up)

A side-scrolling shooter: the ship flies right over a parallax world, enemies arrive in scripted
waves, the player shoots, dodges, survives a few hits and chases a score. 15-60 seconds a run,
instant restart. Good for any kit with sprites, a scrolling background and a d-pad.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| gba | [`platforms/gba/starters/shmup/`](../platforms/gba/starters/shmup/) ("STARLING RUN": a little blue ship over an alien ridge, darts and eye pods) | **playable template**, verified by `./gametime selftest --kit gba` |

## Core loop
1. Title (scrolling backdrop, best score, controls). START begins a run with 3 lives, score 0.
2. Each frame: move the ship, fire while A is held, spawn enemies from the current wave table,
   move enemies and bullets, resolve collisions, scroll the backdrop.
3. A player shot that touches an enemy removes HP; at 0 the enemy explodes and scores.
4. An enemy or enemy bullet touching the ship costs a life, unless the ship is rolling (dodge) or
   blinking (invulnerable after a hit). Ramming destroys the enemy too, for no points.
5. When the wave table is exhausted and no enemy is left, the wave is over: a banner ("WAVE n
   CLEAR", or "PERFECT" + bonus if every enemy died), then the next wave. Waves loop faster.
6. At 0 lives: an explosion, GAME OVER with the score and best, START returns to the title.

## Input map
| Action | GBA | Keyboard / pad (other kits) |
|---|---|---|
| Fly (8-way) | D-pad | arrows or WASD / left stick |
| Fire (hold for auto-fire) | A | Z or J / A |
| Barrel roll (dodge, immune) | B | X or K / B |
| Start, restart from game over | START | Enter / Start |

Movement is digital and constant speed (no inertia), clamped to the play area under the HUD.
Fire is held, not mashed: a fixed interval and a cap on live shots set the fire rate.

## Constraints
- Fixed screen, scrolling backdrop only: the playfield is the screen; enemies enter at the right
  edge, leave at the left. Game logic counts game frames, never wall time.
- Collision boxes are smaller than the sprites (ship 10x6 inside 16x16) so grazes feel fair.
- Deterministic waves: tables of (frame, enemy type, y), no RNG, so replays are stable and a
  designer can read a wave at a glance.
- GBA budgets: 128 OAM entries (text sprites count; the starter caps each list with `bn::vector<T,N>`),
  32 KB sprite tile VRAM, 16 sprite palettes of 16 colours (starter: all sprites share one, plus one
  for highlighted text), 4 BGs of 256x256 at up to 1024 tiles each (starter: stars + ridge share one
  palette). A 4bpp 16x16 sprite frame is 4 tiles; Butano allocates tiles per live sprite.
- Audio on GBA: Direct Sound via Maxmod (module music + WAV effects). Keep the music quiet enough
  that effects mixed on top do not clip; the kit fails a test on any clipped sample.

## Tuning points
| Knob | GBA starter (`include/tuning.h`) | Effect |
|---|---|---|
| Ship speed | `player_speed` 1.5 px/frame | dodging room vs. control |
| Fire rate | `fire_interval` 8 frames, `max_player_shots` 6, `shot_speed` 4 | DPS and screen clutter |
| Dodge | `roll_frames` 24, `roll_cooldown` 60, `dodge_points` 50 | how forgiving and how rewarding risk is |
| Mercy | `start_lives` 3, `invuln_frames` 120, `dying_frames` 90 | difficulty and pacing after mistakes |
| Darts | `dart_speed` 1.25, `dart_wobble` 18 px | lane reading |
| Pods | `pod_hp` 3, `pod_fire_interval` 90, `pod_stay_frames` 420, `enemy_shot_speed` 1.25 | pressure |
| Flow | `banner_frames` 90, `wave_clear_bonus` 500, loop speed +25% per loop | rhythm between waves |
| Waves | `wave1..wave3` tables at the top of `src/main.cpp` | difficulty curve |
| Parallax | `stars_scroll` 0.25, `ridge_scroll` 1 | sense of speed |

## Content format
- Waves: C++ tables `{frame, type, y}` per wave in `src/main.cpp`; add a table and list it in `waves[]`.
- Sprites: `assets/sprites.txt`, a 16-colour palette (`<char> r g b`) and pixel grids per frame
  (`sprite <name> 16x16`), converted to Butano BMP + JSON by `tools/make_assets.py` on every build.
  Hand-drawn indexed BMPs + JSON can go in `assets/bmp/`.
- Font: `assets/font.txt`, 5x7 glyphs as `#`/`.` grids.
- Backgrounds: `assets/backgrounds.json` (seeds and sizes for the procedural starfield, planet and ridge).
- Sound: `assets/sfx.json` (square/noise sweeps and arpeggios -> 8-bit WAV), `assets/music.txt`
  (4 bars per pattern, chord names + lead notes -> 4-channel MOD).

## Test scenario
Read-only observation of a debug block (scene, frame, wave, wave_clears, lives, score, player x/y,
invuln, rolling, shots fired, kills, hits taken, dodges, enemies alive, enemy shots, `near`,
games started, hi score, dying, banner), event-synchronised with `until`:
1. **smoke**: title appears (capture); START enters play with 3 lives; RIGHT+UP moves the ship;
   holding A fires (shots_fired rises); capture gameplay.
2. **wave**: sweep while firing until wave 1 ends; kills >= 4, banner up (capture), then wave 2.
3. **hit**: idle in a dart's lane until hit; lives 2, invuln > 100 (capture the blink); after the
   blink the ship flies and fires again.
4. **dodge**: wait until a dart is just ahead (`near`), press B; dodges 1, no hit, lives 3 (capture).
5. **gameover**: idle until all lives are lost; GAME OVER (capture); START -> title -> START: a new
   run with lives 3, score 0, games_started 2 (capture).
Plus: captures non-blank, every run has sound and no clipped samples, a deliberately wrong
`expect` must fail the run, a clean rebuild must give the same ROM bytes, and editing
`assets/sprites.txt` must change the generated BMP and the ROM.

## Links
- Butano: https://github.com/GValiente/butano (docs: https://gvaliente.github.io/butano/)
- Kit: `platforms/gba/README.md` (build, harness, replay commands, budgets, gotchas)
