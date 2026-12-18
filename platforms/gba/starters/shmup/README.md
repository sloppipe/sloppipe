# Shmup starter (gametime GBA kit)

Butano C++ project. Build, test and preview through `./gametime` (see `platforms/gba/README.md`).

| Path | What |
|---|---|
| `src/main.cpp` | The game: title, play (waves, shots, hits, roll, banner), game over. Wave tables at the top. |
| `include/tuning.h` | Speeds, timings, scores: the numbers to tune first. |
| `include/gt_debug.h` | Read-only debug block the test harness reads (keep in sync with `tests/dbgfields.txt`). |
| `include/game_title.h`, `game.mk` | Title text and ROM header fields, written by `kit new`. |
| `assets/` | Editable sources: `sprites.txt` (pixel grids + palette), `font.txt`, `backgrounds.json`, `sfx.json`, `music.txt`, `bmp/` (hand-drawn indexed BMPs + JSON, copied as-is). |
| `tools/make_assets.py` | Turns `assets/` into `graphics/` and `audio/` (generated, gitignored). Runs on every build. |
| `tests/replays/*.txt` | Replays run by `./gametime test` (all of them, in name order). |
| `tests/preview.txt` | Capture script for `./gametime preview`. |
| `build/<slug>.gba` | Build artifact. `dist/<slug>.gba` is the gated release. |

Edit an asset: change `assets/sprites.txt` (or another source), run `./gametime build <game>`; the
generator rewrites only what changed. Never edit `graphics/` or `audio/` by hand.
