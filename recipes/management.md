# Recipe: management

A small tick-based shop sim: plan in the morning, watch the day run, read the evening report,
repeat for a fixed number of days, then get a rating. 15-60 s per day at normal speed.

## Core loop
1. **Morning** (time stopped): buy ingredients from the supplier, queue items to bake, set
   prices. Then open the shop.
2. **Open** (ticks run): the oven bakes the queue in order; seeded customers arrive wanting
   one item with a budget. They buy if it is on the shelf and affordable, take an affordable
   substitute, leave if everything is too pricey, or give up when their patience runs out.
   You can keep baking while open; you can pause or run at 2x.
3. **Close**: everything unsold is wasted, rent is paid, the day report shows sales, losses,
   waste and cash. Reputation (from served and lost customers) moves tomorrow's footfall.
4. After the last day, or when cash goes negative: a star rating from total profit.

## Input map
| Action | Mouse / keyboard | Touch |
|---|---|---|
| Buy, bake, price −/+ | panel buttons | the same buttons (≥ 34 px tall) |
| Open shop / next day / see rating / play again | the big panel button, or Enter | the big button |
| Pause, 1x, 2x | panel buttons, or Space / 1 / 2 | panel buttons |
| Save / load | panel buttons, or S / L | panel buttons |
| New game / continue | title buttons (Enter = new) | title buttons |

The controls are DOM, not canvas: dense numbers stay crisp at any scale, and buttons are real
buttons for touch, screen readers and tests. The canvas shows the shop.

## Time and determinism
- The simulation counts **ticks**; real time only decides how many ticks to run. The renderer
  accumulates `performance.now()` deltas and steps `floor(acc / (1000 / (ticksPerSecond ×
  speed)))` ticks, at most 8 per frame (a stalled tab never fast-forwards a day).
- Speed 0 pauses: no ticks, the accumulator is dropped, rendering continues. Hiding the tab
  pauses.
- All randomness comes from one seeded uint32 RNG state stored in the save. Same seed + same
  actions → same day, to the coin, in Node and in the browser.

## Money and stock rules (sources and sinks)
| Event | Cash | Stock / goods |
|---|---|---|
| buy (morning only, never on credit) | − pack cost | + ingredient units |
| bake (queue an item) | | − recipe ingredients, + 1 item in progress |
| baked | | in progress → shelf |
| sale | + price | − 1 from shelf |
| waste (at close) | | shelf, oven and queue emptied |
| rent (at close) | − rent | |

Nothing else may move cash or goods. The ledger and flow counters make this checkable:
`cash = start + sales − purchases − rent`; `stock = bought − used`;
`shelf + in progress = queued − sold − wasted`.

## Tuning points (`economy/economy.json`)
| Field | Crumbworks value | Effect |
|---|---|---|
| days, openTicks, ticksPerSecond | 5, 90, 10 | 9 s per day at 1x |
| startCash, rentPerDay | 50, 18 | the pressure: idle play goes broke on day 3 |
| ovenSlots, goods[].bakeTicks | 2; 8 / 5 / 12 | throughput cap; long bakes must start early |
| goods[].fairPrice, startPrice, weight | loaf 6, bun 5, tart 12 | what customers expect; weights pick wants |
| customers.perDay, budgetMinPct/MaxPct | 10..18, 80-150 % | demand and price tolerance |
| customers.patienceTicks | 24 | how long a stockout can be fixed by baking |
| reputation (served, stockout, tooPricey, effect) | +1, −4, −1, 0.4 | footfall swing |
| rating[] (minProfit → stars, title), winStars | 120 / 50 / 0; 2 | the rating thresholds |

The file is validated at build time (every problem listed). Saves carry an economy fingerprint:
a save from a different economy is refused, not misread.

## Save format
`localStorage["crumbworks.save"] = {schema, economy, sim}`. `schema` is an integer; loading runs
a migration chain from older schemas, refuses newer ones, and checks structure. Bump the
schema and add a migration whenever the sim's shape changes.

## Test scenario
Logic (no renderer): conservation (replay the event stream into independent books and compare
with the state after every step, over 8 seeds × 4000 random valid and invalid actions; refused
actions change nothing); determinism (same seed + plan → same state and event hash; different
seeds differ); save → load equality at morning, mid-day (line + busy oven) and evening, plus
identical continuation; refusals for newer schema, other economy and damage, and a migration
from schema 0; balance (a sensible strategy wins on every seed, idle and max-price strategies
lose, over-baking wastes far more and never reaches 3 stars); the rules (morning-only buying,
no credit, ingredients consumed, oven slots, price clamps, budgets, patience, waste and rent at
close, bankruptcy ends the run); time-control tick math.

Playtest (the real build, headless Chromium): title → new game → play every day with real
clicks following the sensible strategy → pause mid-day (tick frozen while frames continue) →
1x → 2x → save on day 3 → reload the page → continue → state equals the saved state → finish
with a rating that equals the logic-only run with the same seed → play again. A second run does
nothing and goes bankrupt. Phone portrait: shop on top, panel below, controls tappable, a full
run by taps. Landscape: side by side. Sound effects render with no clipping. Capture title,
gameplay, evening and result frames.

## Implementations
| Kit | Path | Kind | Evidence |
|---|---|---|---|
| phaser (web) | `platforms/phaser/starters/management/` (Crumbworks) | playable template | `platforms/phaser/status.json` (`./gametime selftest --kit phaser`) |

On other kits this file is guidance. `tests/support/strategies.ts` in the starter shows how to
prove an economy is winnable and losable by simulating simple players before anyone playtests.
