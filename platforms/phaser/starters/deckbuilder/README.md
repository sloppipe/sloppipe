# Tidewright (Phaser 4 deckbuilder starter)

A small, original single-player card battler. You are the Tidewright, a sea-witch in a little
skiff. You cross three storm seas (the Shallows, the Kelp Deep and the Maelstrom) to quiet the
Maelstrom Heart.

You start with ten tide-spells and three energy a turn. Every foe shows above its head what it
will do next. Between fights you choose your route on a branching map: fights, an elite, rest
coves, the Floating Market and odd events, then the act's boss. Along the way you add, refit and
remove cards and collect charms.

The seed is on the title and summary screens. Type a seed in to replay the same seas. A run takes
about 15 to 20 minutes.

This game was made from the `deckbuilder` starter of the gametime `phaser` kit. `game.json`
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
- `npm run content` validates the content and lists every card with its generated text.
- `npm run balance -- 40 0.3` runs 40 bot runs and prints the win rate, where runs ended, what sank them and estimated run length. The arguments are `runs skill`. Skill 1 is a careful player; 0.3 plays a random card most of the time.

Add `?seed=N` to the URL to start with a fixed seed.

## Make it your own: change these first
1. **The cards.** Edit `content/cards.json`. A card is a cost, a target (`foe`, `all`, `self` or `none`) and a list of effects: `damage` (optionally `times`), `damageBlock`, `block`, `apply` a status, `double` a status, `draw`, `energy`, `heal`, `lose`, `addCard`. Every card also has a `plus` version for refits. Card text is written from the effects, so you never write it by hand. A new kind of effect goes in `playCard` in `src/logic/run.ts` and `opText` in `src/logic/text.ts`.
2. **The foes.** Edit `content/enemies.json`. Each foe has an HP range, a `cycle` or `random` move pattern and moves made of `damage`, `block`, `apply` and `heal`. The intent icon is worked out from the moves. Draw a new foe in `src/game/art.ts` (`FOES`, keyed by id). Until you do, it shows as a tinted blob.
3. **The run.** Edit `content/run.json`: the starting deck, HP and energy, the three acts with their encounters, elites and bosses, map size and room weights, rewards and prices.
4. **The charms and events.** Edit `content/charms.json` (hooks such as `battleStart`, `firstTurn`, `turnEnd`, `battleEnd`, `pickup` and `passive`) and `content/events.json` (options that give or take gold, HP, cards, charms, refits and removals).
5. **The look and the words.** The sky and sea palettes per act and the Tidewright herself are in `src/game/art.ts`. The colours and the card frame are in `src/style.css`. The screens are in `src/game/ui.ts`.

After a change, run `npm run balance` at skill 1 and 0.3. Keep the balance test green: a careful bot wins at least 65% of runs, a first-timer still wins sometimes, and a run lasts 10 to 22 estimated minutes.

## Where things are
| Path | What |
|---|---|
| `content/` | All the game's data, validated at build. A bad file fails `npm run build` with every problem listed |
| `src/logic/` | Rules with no Phaser: `run.ts` (the whole run as one reducer: battles, intents, statuses, rewards, shop, rest, events), `map.ts` (seeded branching maps), `content.ts` (parser and validator), `text.ts` (card text), `records.ts`, `rng.ts` |
| `src/game/` | `PlayScene.ts` (input, sea, figures, hit numbers, sounds), `ui.ts` (hand, foe plates and intents, map, every screen), `layout.ts` (where figures stand), `art.ts`, `audio.ts`, `storage.ts` (localStorage with an in-memory fallback), `settings.ts` |
| `tests/logic/` | Vitest: content, energy, draw and reshuffle, exhaust, block, every status, intents against real damage, map rules, rewards, rest, shop, events, charms, tutorial, full winning and losing runs, determinism, balance |
| `tests/support/bot.ts` | The bot player. It judges plays with the real reducer, so it keeps working when the cards change. The balance tests and the browser runs use it |
| `tests/e2e/` | Playwright on the built bundle: a full won run with the mouse and a lost run with the keyboard at 1280x720, taps at 390x844, layout at 844x390 |

## Controls
| | Mouse / touch | Keyboard |
|---|---|---|
| Pick a card | tap or click it | 1–9 |
| Play it | tap a foe, or tap the card again if it needs no target | Enter (Tab or ←/→ changes target) |
| End turn | End turn | E |
| Look at piles | Draw / Discard / Exhaust, Deck | D, S, X |
| Map, rewards, shop | tap | arrows and Enter |
| Pause / mute | II | P or Esc / M |

## Rules
- The game moves only on player actions. Shuffles, intents, rewards, shops and events all come from the run's seed. The same seed and the same choices give the same run.
- An act's map depends only on (seed, act).
- `window.__GAME_STATE__` is a frozen, read-only copy for tests. Never add setters or cheats. The browser tests play through the real buttons and keys.
- Records and settings go through `storage.ts`. When storage is blocked, the game still plays and the settings screen says so.
- Every sound and image is original and generated in code.
