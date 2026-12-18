# Rootdeep (Phaser 4 roguelite starter)

A small original top-down roguelite. You are a sprig, a seedling with a leaf, sent down through
the roots of a sick old tree. Every floor is a map of rooms grown from the run's seed. You throw
thorns, dash through danger, take upgrades at root shrines, and face the Blight Mother at the
bottom. When you die the run is over, but the amber you gathered is banked. You spend it on
Roots: small unlocks that last between runs.

There are two modes. Descent has four floors and takes about 10 to 15 minutes. A short run is
one floor and then the boss. The seed is shown on the title and summary screens, and you can
type one in to replay it.

This game was made from the `roguelite` starter of the gametime `phaser` kit. `game.json`
records which kit revision it came from.

## Commands
Run these from the repo root. The kit supplies Node, the npm cache and Chromium.

| Do | Command |
|---|---|
| Build: typecheck, content check, `vite build` → `dist/` | `./gametime build <slug>` |
| Play (prints the serve command and URL) | `./gametime play <slug>` |
| Test: logic, plus desktop and phone browser runs, captures | `./gametime test <slug>` |
| Save preview images to `preview/` | `./gametime preview <slug>` |
| Release: run the gate, then copy `dist/` → `release/` | `./gametime release <slug>` |

Inside the game, with the kit's Node on `PATH`:
- `npm run dev` hot-reloads on 127.0.0.1.
- `npm run test:logic` runs the logic tests.
- `npm run content` validates the content and prints a summary.
- `npm run balance -- descent 40 0.5` runs bot runs and prints the win rate, run length and causes of death. The arguments are `mode runs skill [unlocks]`. Skill 1 is a sharp player and 0.3 is a first-timer.

Add `?seed=N` to the URL to start with a fixed seed.

## Make it your own: change these first
1. **The cast and the look.** Edit `src/game/art.ts`. Each enemy is a small function that draws to a texture. The texture key is the enemy `id` from `content/enemies.json`, so you can rename foes there and redraw them here. Floor colours are in `PALETTES`.
2. **The foes.** Edit `content/enemies.json`. Each entry picks one of five behaviours, `chase`, `shooter`, `charger`, `bloater` or `boss`, and sets numbers for it: health, speed, wind-up times, shot speed and how much it costs to spawn. The build lists the parameters each behaviour needs. A new behaviour goes in `src/logic/sim.ts` (`updateEnemy`), with a telegraph in `PlayScene.ts`.
3. **The upgrades.** Edit `content/upgrades.json`. Each upgrade adds to or multiplies stats such as `shots`, `pierce`, `bounce`, `homing`, `poison`, `orbit`, `leech`, `dashDamage` and `range`. Upgrades combine because they all feed one stat block (`computeStats`). Give an upgrade `requires` to gate it behind an unlock.
4. **The floors and the pace.** Edit `content/run.json`. It sets the modes, the floors (rooms, enemy points, waves, health and speed scaling, enemy pool) and the player's base stats. `content/rooms.txt` holds the room layouts on a 27x13 grid. The build rejects a layout that blocks a doorway or cuts the room in two.
5. **The meta.** Edit `content/unlocks.json`. It sets what amber buys and what each unlock costs.
6. **The words.** Edit the titles and texts in `content/run.json`, and the screens in `src/game/menus.ts`.

After each change, run `npm run balance` at skill 1 and at skill 0.3. Keep the tests' balance check green: a strong bot should win at least 75% of runs, and a first-timer should still win sometimes.

## Where things are
| Path | What |
|---|---|
| `content/` | All the game's data, validated at build. A bad file fails `npm run build` with every problem listed |
| `src/logic/` | Rules with no Phaser: `sim.ts` (the 60 Hz step, combat, upgrades, rooms, boss, tutorial), `gen.ts` (seeded floor maps and spawns), `content.ts` (parser and validator), `profile.ts` (amber, unlocks, records), `rng.ts` |
| `src/game/` | `PlayScene.ts` (draws the sim, HUD, telegraphs and minimap), `menus.ts` (DOM screens), `input.ts` (keyboard, gamepad, touch stick), `art.ts`, `audio.ts` (Web Audio SFX and floor music, offline measurement), `storage.ts` (localStorage with an in-memory fallback), `settings.ts` |
| `tests/logic/` | Vitest: content validation, generation per seed, reachability, spawns, rules, upgrades, unlocks, tutorial, full winning and losing runs, determinism, balance |
| `tests/support/bot.ts` | The bot player used by the balance tests and, injected into the page, by the browser runs |
| `tests/e2e/` | Playwright on the built bundle: real keys at 1280x720, a test gamepad, touch at 390x844, landscape at 844x390 |
| `tools/` | `check-content.ts`, `balance.ts`, `serve.mjs` |

## Controls
| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Move | WASD / arrows | left stick / d-pad | drag on the left half |
| Throw (aims itself) | Space / J / Z | A / RT / RB | ✦ |
| Dash | Shift / K / X | B / LT / LB | » |
| Pause | P / Esc | Start | II |
| Pick an upgrade | 1–4, or arrows + Enter | d-pad + A | tap |

## Rules
- The sim counts ticks at 60 Hz. Real time only decides how many ticks run, and every random choice comes from the run seed. Same seed and same inputs give the same run.
- Each room's enemies are seeded by (seed, floor, room, wave). The order you visit rooms does not change what you meet.
- `window.__GAME_STATE__` is a frozen, read-only copy for tests. Never add setters or cheats. The browser tests drive the game with real key, gamepad and touch events.
- The profile and settings go through `storage.ts`. When storage is blocked, the game still plays and the settings say that progress is not kept.
- Every sound and image is original and generated in code.
