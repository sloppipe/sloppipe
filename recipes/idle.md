# Recipe: idle

An idle (incremental) game: tap for a resource, spend it on things that make it for you, buy
upgrades that multiply them, reset for a permanent currency when progress slows, and work down a
chain of goals to an ending. The game keeps earning while it is closed. The ending is reached in
about 20 to 40 minutes of active play.

Phaser starter: `./gametime new <slug> --kit phaser --recipe idle` (**Lumenfold**).

## Core loop
1. **Tap**: the lantern gives glow per tap. Early on this is the only income.
2. **Generators**: eight kinds of creature, each with a base price, a price growth per one owned
   (1.12 to 1.155) and a glow rate. Buy x1, x10 or Max. New kinds show once you can nearly afford
   them.
3. **Upgrades**: 29 one-off buys. Per kind: x2 at 10 owned and x2 at 25 owned. Taps: x2, x3,
   and "taps also give a share of the rate". Synergies: one kind boosts another per one owned.
   Global: x1.5, x2, +5 % per kind owned. Some unlock by count, glow earned, taps, releases or
   stars.
4. **Goals**: a visible chain of 21 goals, one at a time, each worth +2 % glow for good. The last
   one is the Moon Gate: a big one-off purchase that ends the starter with a moonrise.
5. **Release (prestige)**: once a night has earned 2M glow, release it for stars:
   `floor(sqrt(earned / 100000))`. Glow, creatures and upgrades reset; goals, stars and perks
   stay. Each star adds 5 % glow; stars also buy 7 permanent perks (start with fireflies, taps
   x5, everything x2, automatic taps, cheaper creatures, more time-away credit, everything x3).
6. **Time away**: on return, glow is credited for the time away at half the rate (a perk makes it
   full), capped at 8 hours, and shown in a "while you were away" panel.

## Input map
| Action | Mouse / touch | Keyboard |
|---|---|---|
| Gather glow | tap the lantern button | Space or G |
| Buy a creature | its Buy button | 1–8 (in list order) |
| Buy amount x1 / x10 / Max | the three buttons above the list | X cycles |
| Buy the cheapest upgrade | its button in Upgrades | U |
| Switch tab (Meadow, Upgrades, Stars, Goals) | tap the tab | ← / → on a focused tab |
| Any button | tap | Tab, Enter |
| Settings, close a panel | gear, × | Esc |
| Mute all | Settings | M |

Phone portrait first: every target is at least 44 px, nothing is behind hover, the list scrolls
under a fixed stage and goal bar. Desktop puts the list in a column beside the stage. The first
minute is the tutorial, by doing: a pulse on the lantern until ten glow, then on the first Buy,
then on the first upgrade; the goal bar names each step.

## Time
- One clock is injected into the game (`Clock.now()`). Game logic advances in fixed 100 ms ticks
  from elapsed clock time, so frame rate never changes earnings.
- Time away is the clock time since the saved timestamp. A clock that went backwards (the system
  clock was changed, or the save came from another device) counts as no time: never negative
  earnings, never a bonus.
- A gap longer than a few seconds while the page is open (a sleeping laptop, a background tab) is
  treated as time away, so the same cap and share apply.
- Test only: `?speed=N` (2 to 10000) makes the clock run N times faster than the wall clock from a
  fixed epoch. It scales elapsed time and sets nothing, so a test still has to play the run. Two
  page loads with the same speed agree on the time, so a reload after a pause credits time away.

## Numbers
- Prices are never stored or added up: the price of the k-th creature is always computed fresh
  as `ceil(base * costMultiplier * growth^k)`, and a x10 or Max buy sums those exact prices. So a
  price never drifts with the number of buys, and buying ten at once costs exactly what ten single
  buys cost (tested).
- Every balance and rate passes through one guard (finite, 0 to 1e300). A property test plays
  thousands of random actions, tick lengths and time-away gaps and checks every number stays
  finite and non-negative.
- Format: digits below 1000, then suffixes K, M, B, T, Qa, Qi, Sx, Sp, Oc, No, Dc, then
  scientific (`1.23e36`). Balances round down and prices round up, so a balance shown as enough is
  enough.

## Saves
- `localStorage` through a storage helper with an in-memory fallback (the settings say when the
  save lasts only for this visit). Saved every 5 seconds, after every action, and when the page
  hides.
- Versioned (`v`), with a timestamp, and validated field by field on load. An older version is
  migrated; unknown ids are dropped and new kinds start at zero. A damaged or newer save starts a
  fresh game with a notice, and the unreadable text is kept under its own key.
- Export and import as text in Settings (a prefix plus base64 of the save).

## Rules worth testing
- A price after k buys equals the closed form; x10 equals ten singles; exact glow buys with zero
  left; a hair less does not.
- Upgrades multiply their kind, synergies add per one owned, global multipliers multiply.
- Unlocks by count, glow earned, taps, releases and stars; a locked upgrade cannot be bought.
- Release: the star formula, what resets and what stays; nothing to release before the offer.
- Advancing in one call equals advancing in many small ones.
- Time away: rate times share, the cap, negative or junk time credits nothing.
- Saves: round trip, each kind of damage, newer version, migration, import/export.

## Balance by simulation
A bot plays the real rules at several skill levels: how often it taps, how long it waits between
decisions and how well it picks. It buys whatever adds the most glow per second for its price,
releases when the stars on offer would at least double its lifetime stars, and spends stars in perk order.
Lumenfold's tests enforce:
- a careful player opens the Moon Gate in 18 to 30 minutes, a casual one in under 36, a relaxed
  one in under 45;
- every kind of creature is the best buy at some point in a careful run;
- releasing at the first offer finishes well before (under 0.8x the time of) never releasing.

`npm run balance` prints the numbers for each skill.

## Tuning points (Lumenfold)
| File | What |
|---|---|
| `content/generators.json` | 8 creatures: name, blurb, base price, growth, rate, colour |
| `content/upgrades.json` | 29 upgrades: cost, unlock (`own`, `earned`, `taps`, `releases`, `stars`), effect (`gen` + `mult`, `tap`, `tapShare`, `all`, `synergy`, `kinship`) |
| `content/perks.json` | 7 perks bought with stars: start creatures, tap, all, auto taps, cheaper creatures, time-away share |
| `content/goals.json` | 21 goals in order; the last is the finale |
| `content/game.json` | tap value, tick, time away (cap, share, when the panel shows), release (threshold, divisor, power, bonus per star), goal bonus, the finale's price and unlock |
