# {{SLUG}}

Atari 2600 game made from the atari2600 kit's `dodge` starter ("HAILSTORM HOLLOW", batari Basic
1.8, 4 KiB, NTSC). `game.json` records the kit, target and the starter version it came from.

## Commands (from the repo root)
| Do | Command |
|---|---|
| Build | `./gametime build {{SLUG}}` (or `platforms/atari2600/kit build $PWD/games/{{SLUG}}`) |
| Test (2 emulators, replays, captures) | `./gametime test {{SLUG}}` |
| Screenshots into `preview/` | `./gametime preview {{SLUG}}` |
| Release the verified ROM into `dist/` | `./gametime release {{SLUG}}` |
| Native build | `make BB=<repo>/.cache/kits/atari2600/bB-1.8` |

## Where things are
| Path | What | Edit? |
|---|---|---|
| `src/game.bas` | the whole game: tuning `const`s at the top, RAM map (`dim`), states, spawning, sound envelopes, sprites, playfields, colours | yes |
| `tests/dbgfields.txt` | the RAM the harness reads, by `dim` name (addresses come from the DASM symbol file at test time) | with `dim` changes |
| `tests/replays/*.txt` | harness scripts (`platforms/atari2600/harness/replay.py` documents the language) | yes |
| `tools/romcheck.py` | build-time 2600 limit check (size, vectors, free ROM, RAM map) | rarely |
| `Makefile` | the bB pipeline (preprocess, 2600basic, postprocess, dasm) with time limits | rarely |
| `build/` | generated: `bb/` (bB work dir, `game.asm`), `<slug>.sym`, `<slug>.lst`, `budget.json`, `out/<slug>.bin` | never |

Rules of thumb (more in `platforms/atari2600/README.md`):
- 26 user bytes (`a`-`z`); this game uses 25. `temp1`-`temp6` are wiped by `drawscreen`.
- Division only by powers of two (`/ 2`, `/ 4`, `/ 8`): bB 1.8 hangs on `/ 6` (the build times out after 30 s).
- Set `NUSIZ1`, `REFP0`, `CTRLPF`, colours every frame before `drawscreen`: the kernel resets them.
- bB sprite data is listed bottom row first.
- The RAM a frame's capture comes with is one logic step ahead of its picture.
- Change the tuning: edit a `const`, `./gametime build`, `./gametime test`. The replays follow the
  game through RAM fields, so most tuning changes keep them green; update expectations that name
  the value you changed (for example `expect hp == 3`).
