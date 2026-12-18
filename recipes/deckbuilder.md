# Recipe: deckbuilder

A single-player card battler: build a deck over a run of three acts, fighting turn-based
battles against foes that show what they will do next. A run takes 15 to 20 minutes.

Phaser starter: `./gametime new <slug> --kit phaser --recipe deckbuilder` (**Tidewright**).

## Core loop
1. **Map**: each act is a branching map of rows of nodes. Pick the next node from those
   connected to the last one: fight, elite, rest, shop or event. The act's boss waits at the top.
2. **Battle**: draw a hand (5), get energy (3), play cards, end the turn. Foes then act out the
   intent shown above them. Block lasts one turn. Statuses tick at set moments.
3. **After a battle**: gold, a choice of three cards (or skip), and a charm after elites and
   bosses. Beating a boss heals fully and opens the next act.
4. **Rest**: heal a share of max HP or refit (upgrade) a card. **Shop**: cards, charms and one
   card removal with a rising price. **Event**: a short scene with options that trade gold, HP,
   cards, charms, refits or removals.
5. Beating the third boss wins. Win or lose, a summary shows the seed, turns, damage, deck and
   charms.

## Input map
| Action | Mouse / touch | Keyboard |
|---|---|---|
| Pick a card | click or tap it | 1–9 |
| Play it | click or tap a foe, or the card again if it has no target | Enter (Tab or arrows change target) |
| End turn | End turn button | E |
| Draw / discard / exhaust piles, deck | buttons by the hand, deck in the top bar | D, S, X |
| Map, rewards, shop, rest, events | click or tap | arrows + Enter |
| Pause / mute | II | P or Esc / M |

Tap to select, tap a target: nothing needs drag, hover or right-click. Card text is generated
from the card's effects, so it always matches the rules. The tutorial is by doing: the first
fight asks for an attack, then a block, then ending the turn.

## Layout
- Landscape: the 16:9 stage fills the screen; the top bar, hint bar, piles and hand sit over its
  lower part, with foe plates kept above them even on a 390 px tall phone.
- Portrait: the stage takes the full width at the top; the hand wraps below it with thumb-sized
  cards (at least 78 px wide, 11 px text) and a 44 px End turn button.
- The hand, screens and foe plates are DOM, so text stays crisp and buttons are real buttons
  for touch, screen readers and tests. The canvas draws the sea and the figures.

## Turns and determinism
- The whole run is one pure reducer: `act(content, run, action) → events`. The renderer only
  sends actions and animates the events.
- Every shuffle, intent roll, reward, shop and event comes from the run's seed; each act's map
  depends only on (seed, act). Same seed and same choices give the same run.

## Rules worth testing
- Energy refills each turn; draw reshuffles the discard when the draw pile runs out; exhaust
  removes a card for the battle; the hand has a size cap.
- The damage an intent shows is the damage the player takes, after statuses and block.
- Maps: every node is reachable from row 0, paths don't cross, an elite, a shop and an event
  appear in every act, rows before `eliteFrom` have no elites, the last row is rest.
- Shop prices, removal price steps, rest heal, reward rarities and charm hooks.
- Passive play (end turn only) loses in act 1; a careful bot wins from a fixed seed.

## Tuning points (Tidewright)
| File | What |
|---|---|
| `content/cards.json` | 31 cards (10 attack, 7 defence, 8 status, 6 utility) with cost, target, effects and a refit (`plus`) version |
| `content/enemies.json` | 18 foes: HP range, `cycle` or `random` move pattern, moves of damage, block, statuses, heal |
| `content/charms.json` | 13 charms on hooks (battle start, first turn, turn end, battle end, pickup, passive) |
| `content/events.json` | 5 events |
| `content/run.json` | start deck, HP 80, energy 3, hand 5; 3 acts with encounters, elites and bosses; map 6 rows x 4 columns; rewards, shop prices, rest 35 % |

Balance by simulation: `npm run balance -- 60 <skill>` plays bot runs and prints win rate,
where runs ended, what sank them and an estimated human run length. Target: a careful bot wins
at least 65 %, a first-timer (skill 0.3) wins about one run in four, a run lasts 10-22
estimated minutes.
