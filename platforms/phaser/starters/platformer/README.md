# Kindle (Phaser 4 platformer starter)

A tiny original platformer: carry a little flame through a frozen cave, grab sparks, dodge ice
spikes and pits, light the lantern. 15-40 s per run. Made from the gametime `phaser` kit's
`platformer` starter; `game.json` records which kit revision it came from.

## Commands
Run from the repo root (the kit supplies Node, the npm cache and Chromium):

| Do | Command |
|---|---|
| Build (typecheck, level check, `vite build` → `dist/`) | `./gametime build <slug>` |
| Play | `./gametime play <slug>` prints the serve command and URL |
| Test (logic + desktop/phone browser run, captures) | `./gametime test <slug>` |
| Preview images → `preview/` | `./gametime preview <slug>` |
| Release (gate, then `dist/` → `release/`) | `./gametime release <slug>` |

Inside the game, with the kit's Node on `PATH`: `npm run dev` (hot reload on 127.0.0.1),
`npm run test:logic`, `npm run levels`.

## Where things are
| Path | What |
|---|---|
| `src/logic/` | Deterministic game rules, no Phaser: `sim.ts` (fixed 60 Hz step), `tuning.ts` (every gameplay number), `level.ts` (level parser and validator), `rng.ts` |
| `src/game/` | Phaser rendering and input: `PlayScene.ts`, `art.ts` (textures drawn at boot), `sprites.ts` (hand-authored pixel art as text), `audio.ts` (Web Audio SFX and music, no files), `input.ts` (keyboard + touch buttons) |
| `levels/*.txt` | Levels as text. `#` rock, `.` air, `P` spawn, `G` lantern, `o` spark, `^` spikes. The build rejects invalid levels |
| `tests/logic/` | Vitest: jump arc, coyote time, jump buffer, collision, hazards, scoring, clear, determinism, parser |
| `tests/e2e/` | Playwright on the built bundle: keyboard at 1280x720, touch at 390x844 and 844x390 |
| `tests/support/autoplay.ts` | Run-right autoplayer used by both test layers (reads state only) |

## Rules
- Game logic lives in `src/logic/` and counts ticks, never wall time. Rendering reads the sim.
- `window.__GAME_STATE__` is a frozen read-only copy for tests. Never add setters or cheats.
- Every asset is original and generated in code or authored as text here.
