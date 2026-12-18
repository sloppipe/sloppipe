# {{SLUG}} (TIC-80 score-chase starter: "Spark Skimmer")

A TIC-80 cart made with `platforms/tic80`. How to play: `PLAY-ME.md`. Kit commands and gotchas:
`platforms/tic80/README.md`. Recipe notes: `recipes/score-chase.md`.

## Files
| File | What |
|---|---|
| `cart.lua` | **The whole game source**: a TIC-80 text cart. Lua code first, then the data sections (`-- <TILES>`, `<WAVES>`, `<SFX>`, `<PATTERNS>`, `<TRACKS>`, `<PALETTE>`), one hex row per sprite / waveform / sound / pattern. Edit the code in any editor; edit sprites, sounds and music in TIC-80's own editors (`tic80 --fs .`, `load cart.lua`, ..., `save`) or by hand. |
| `tests/dbgfields.txt` | The debug block layout the game writes at RAM `0x17F00` every frame (`DBGF` in `cart.lua`, same order and sizes; the build refuses a mismatch). |
| `tests/replays/*.txt` | Replays the kit runs on the built cart: `play` (start, move, score, chain, dash, gold, hit, wrecked, best, retry), `survive` (a full round to the time-out while difficulty climbs). |
| `build/` | `kit build` output: `{{SLUG}}.tic`, test runs (ignored). |
| `dist/`, `preview/` | Released cart and screenshots (`kit release`, `kit preview`). |

## Tuning
The constants at the top of `cart.lua`: `ROUND_SECONDS`, `COMBO_FRAMES`, `MAX_MULT`, `SHIELDS`,
`SPEED`, `DASH_*`, `HURT_FRAMES`, `SPARKS_ON_FIELD`, `TIER_SECONDS`, `GOLD_EVERY`. Difficulty per
tier lives in `mine_speed()` and `spark_life()`; mines added per tier in `update_play()`.
If you change scoring or timing, rerun `kit test`: the replays assert outcomes (they sync on game
state, so small tuning changes usually still pass; a failure names the line and leaves a
`fail_lineN.png`).

## Data formats (for hand edits)
- Tiles: 64 hex digits = 8 rows of 8 pixels, one palette index (0-f, Sweetie 16) per pixel; 0 is
  transparent where the code passes colorkey 0. Sprite ids 1-9 are used.
- SFX: 30 ticks of 4 digits (volume stored inverted: 0 loudest, f silent; waveform; arpeggio;
  pitch), then octave/speed, note, and 4 loop bytes. Ids 0-2 are the music instruments, 8-15 the
  sound effects (pickup, gold, hit, dash, start, game over, tick, new best).
- Waveforms 0 square, 1 triangle, 2 saw, 3 25% pulse; an all-zero waveform (4) is noise.
- Music: track 0, two 32-row frames (lead, bass, hats on channels 0-2); channel 3 is left for SFX.
