# Lumenfold (Phaser 4 idle starter)

A small, original idle game. Night has fallen on a meadow with one lantern. Tap the lantern to
gather glow, then spend it on creatures that glow for you: fireflies, glowworms, moon moths,
lantern lilies, wisps, star ponds, aurora looms and comet kilns. Upgrades multiply them. When a
night slows down, release it into the sky for stars, which buy perks that last. A chain of goals
leads to the Moon Gate; opening it raises the moon and ends the starter, about 20 to 40 minutes
of active play in.

The meadow keeps glowing while the game is closed. Coming back shows what it gathered (half the
rate, up to 8 hours).

This game was made from the `idle` starter of the gametime `phaser` kit. `game.json` records which
kit revision it came from.

## Commands
Run these from the repo root. The kit supplies Node, the npm cache and Chromium.

| Do | Command |
|---|---|
| Build: typecheck, content check, `vite build` → `dist/` | `./gametime build <slug>` |
| Play (prints the serve command, URL and how to install it) | `./gametime play <slug>` |
| Test: logic, plus desktop and phone browser runs, captures | `./gametime test <slug>` |
| Save preview images to `preview/` | `./gametime preview <slug>` |
| Release: run the gate, then copy `dist/` → `release/` | `./gametime release <slug>` |

Inside the game, with the kit's Node on `PATH`:
- `npm run dev` hot-reloads on 127.0.0.1.
- `npm run test:logic` runs the logic tests, the balance simulation included.
- `npm run content` validates the content and lists every creature, upgrade, perk and goal.
- `npm run balance` plays the game with a bot at three skills (`careful`, `casual`, `relaxed`) and
  prints minutes to the Moon Gate, releases, which creatures were ever the best buy, and whether
  releasing at the first offer beats never releasing.

Test only: `?speed=N` (2 to 10000) runs the game clock N times faster. It only scales elapsed
time; it never sets or skips state.

## Make it your own: change these first
1. **The creatures.** Edit `content/generators.json`: name, blurb, base price, price growth per
   one owned, glow per second, colour. Draw a new kind in `src/game/MeadowScene.ts` (`syncCreatures` and its texture in `makeTextures`);
   until you do, it shows as a glowing dot in its colour.
2. **The upgrades and perks.** `content/upgrades.json` (cost, unlock, effect) and
   `content/perks.json` (star cost, effect). Effects are data; a new kind of effect goes in
   `production` in `src/logic/rules.ts` and the parser in `src/logic/content.ts`.
3. **The goals and the ending.** `content/goals.json` is the chain, in order; the last one must be
   the finale. The finale's name, text, price and unlock are in `content/game.json`.
4. **The pacing.** `content/game.json`: tap value, tick, time away (cap, share, when the panel
   shows), the release threshold and star formula, the bonus per star and per goal.
5. **The look and the sound.** The meadow, creatures and moonrise are drawn in code in
   `src/game/MeadowScene.ts`; colours and layout in `src/style.css`; sounds in `src/game/audio.ts`;
   the app icon in `pwa.json`.

After a change, run `npm run balance` and keep `npm run test:logic` green: a careful player opens
the gate in 18 to 30 minutes (casual under 36, relaxed under 45), every creature is the best buy at
some point, and releasing at the first offer is clearly faster than never releasing.

## Where things are
| Path | What |
|---|---|
| `content/` | All the game's data, validated at build. A bad file fails `npm run build` with every problem listed |
| `src/logic/` | Rules with no Phaser: `rules.ts` (state, prices, production, actions, ticks, time away), `num.ts` (number guard and format), `clock.ts` (the injected clock, `?speed=`), `save.ts` (versioned saves, migration, export/import), `content.ts` (parser and texts) |
| `src/game/` | `session.ts` (clock, ticks, saving, time away, dialogs), `ui.ts` (DOM: list, tabs, goal bar, dialogs, keys, tutorial), `MeadowScene.ts` (the stage), `audio.ts`, `storage.ts` (localStorage with an in-memory fallback), `settings.ts` |
| `tests/logic/` | Vitest: content, number format, prices without drift, production and upgrades, unlocks, goals, release and perks, finale, ticks, time away, clock, saves, no NaN/Infinity over long random runs, balance |
| `tests/support/bot.ts` | The bot player, used by the balance tests, `npm run balance` and the browser runs |
| `tests/e2e/` | Playwright on the built bundle: first minute and a full run to the moonrise with mouse and keys at 1280x720, a full run by taps at 390x844, time away, a damaged save, export/import, settings, blocked storage, audio, landscape 844x390, and the installable-app checks |

## Controls
| | Mouse / touch | Keyboard |
|---|---|---|
| Gather glow | the lantern button | Space or G |
| Buy a creature | its Buy button | 1–8 |
| Buy amount (x1, x10, Max) | the buttons above the list | X |
| Cheapest upgrade | its Buy button in Upgrades | U |
| Tabs | tap | ← / → on a focused tab |
| Settings, close | gear, × | Esc |
| Mute all | Settings | M |

## Rules
- One clock (`Clock.now()`) drives everything; logic runs in fixed 100 ms ticks. A clock that
  went backwards credits no time.
- Prices are computed from the count owned every time, never stored or accumulated, so they can't
  drift. Every number goes through one guard (finite, 0 to 1e300).
- Saves are versioned and validated. A damaged or newer save starts a fresh game with a notice;
  the old text is kept under `lumenfold:save-unreadable`.
- `window.__GAME_STATE__` is a frozen, read-only copy for tests. Never add setters or cheats. The
  browser tests play through the real buttons and keys.
- Every sound and image is original and generated in code.
