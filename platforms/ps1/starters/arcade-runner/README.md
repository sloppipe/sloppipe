# {{TITLE}} (PS1 arcade-runner starter)

Made from `platforms/ps1/starters/arcade-runner`. This copy is yours: edit anything. The kit never
rewrites it (`game.json` records the starter version).

| Path | What |
|---|---|
| `src/main.c` | the whole game: scenes, lane logic, pseudo-3D road, HUD, SPU sound |
| `src/tuning.h` | speed, row spacing, shields, invulnerability, scoring |
| `src/gt_debug.h`, `tests/dbgfields.txt` | read-only test block `GTPS1DBG` (keep the two in sync) |
| `art/sprites.txt` | sprite sheet as text pixels + palette (one 16-colour CLUT, 64x32 4bpp) |
| `audio/sfx.txt` | sound effects as synth parameters, encoded to SPU ADPCM at build time |
| `levels/course.txt` | the course: rows of five lanes, `.` empty, `G` prism, `X` barrier |
| `tools/` | converters (run by `make`) and `autoroute.py` (re-records `tests/replays/clear.txt`) |
| `tests/replays/` | harness scripts run by `./gametime test` under both BIOS runtimes |
| `build/` | generated: `gen/*.h`, `gen/sprites_4x.png`, `gen/sfx_preview.wav`, the ELF, map and EXE |

Loop: `./gametime build <dir>` -> `./gametime test <dir>` -> look at the PNGs listed in the run's
`result.json`. After editing the course, regenerate the full-clear replay:
`.cache/kits/ps1/venv/bin/python -I tools/autoroute.py levels/course.txt > tests/replays/clear.txt`.
Hand-written replays (`interaction.txt`, `gameover.txt`) name rows and lanes; update them too.
