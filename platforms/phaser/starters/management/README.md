# Crumbworks (Phaser 4 management starter)

A tiny original bakery sim: buy flour, sugar and butter in the morning, bake loaves, buns and
tarts, set prices, open the shop and watch seeded customers come and go. Five days to make it
pay, then a star rating. Pause, 1x and 2x speed; save and load in the browser. Made from the
gametime `phaser` kit's `management` starter; `game.json` records which kit revision it came
from. Design notes: `recipes/management.md` at the repo root.

## Commands
Run from the repo root (the kit supplies Node, the npm cache and Chromium):

| Do | Command |
|---|---|
| Build (typecheck, economy check, `vite build` → `dist/`) | `./gametime build <slug>` |
| Play | `./gametime play <slug>` prints the serve command and URL |
| Test (logic + desktop/phone browser run, captures) | `./gametime test <slug>` |
| Preview images → `preview/` | `./gametime preview <slug>` |
| Release (gate, then `dist/` → `release/`) | `./gametime release <slug>` |

Inside the game, with the kit's Node on `PATH`: `npm run dev` (hot reload on 127.0.0.1),
`npm run test:logic`, `npm run content` (validates the economy and prints unit costs).
Add `?seed=N` to the URL for a fixed seed.

## Where things are
| Path | What |
|---|---|
| `economy/economy.json` | Every tuning number: days, ticks, cash, rent, ingredients, goods, customers, reputation, rating. Validated at build |
| `src/logic/` | Rules with no Phaser: `sim.ts` (actions, ticks, customers, close, rating; documents the money and stock sources and sinks), `economy.ts` (validator and fingerprint), `save.ts` (versioned save, migrations), `time.ts` (speed → ticks), `rng.ts` |
| `src/game/` | `PlayScene.ts` (time controls, shop drawing, customers, overlays), `ui.ts` (DOM control panel built from the economy), `art.ts` (textures drawn at boot), `audio.ts` (Web Audio SFX and music box, offline measurement) |
| `tests/logic/` | Vitest: conservation from the event ledger, determinism, save round trip and refusals, balance, rules, time controls, economy validation |
| `tests/support/strategies.ts` | Simple players (sensible, idle, greedy, hoarder) used by the balance tests and as the browser run's morning plan |
| `tests/e2e/` | Playwright on the built bundle: clicks at 1280x720, taps at 390x844, layout at 844x390 |

## Rules
- The sim counts ticks; real time only decides how many ticks run. Randomness comes from the
  seeded state stored in the save.
- Cash and goods move only through buy, bake, sale, waste and rent. Add a new source or sink to
  the event list and the conservation test together.
- Change the sim's shape → bump `SAVE_SCHEMA` and add a migration in `save.ts`.
- `window.__GAME_STATE__` is a frozen read-only copy for tests. Never add setters or cheats.
- Every sound and image is original and generated in code.
