# Recipe: roguelite

A run-based top-down action game: descend through seeded floors of rooms, fight, take upgrades,
beat a boss. Death ends the run, but a meta currency carries over between runs and buys small
permanent unlocks. A full run takes 10 to 15 minutes; a short mode takes a few.

Phaser starter: `./gametime new <slug> --kit phaser --recipe roguelite` (**Rootdeep**).

## Core loop
1. **Title**: pick a mode, keep or type a seed, spend banked currency on unlocks.
2. **Floor**: a map of rooms grown from (seed, floor). Entering a room with foes locks its
   doors until every wave is cleared. Clearing rooms drops pickups (currency, health, upgrade
   seeds).
3. **Shrine**: three upgrades to choose from (four with an unlock). Upgrades combine because
   they all feed one stat block.
4. **Exit**: the deepest room leads down. Foes get tougher and more numerous each floor.
5. **Boss** at the bottom, with telegraphed phases. Win or die, a summary shows the seed, time,
   kills, upgrades and what killed you. The run's currency is banked.

## Input map
| Action | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Move | WASD / arrows | left stick / d-pad | drag on the left half |
| Attack (aims itself) | Space / J / Z | A / RT / RB | button |
| Dash (brief invulnerability) | Shift / K / X | B / LT / LB | button |
| Pause | P / Esc | Start | II |
| Choose an upgrade | 1–4, or arrows + Enter | d-pad + A | tap |

Auto-aim keeps touch and gamepad play fair. The tutorial is by doing: prompts for move, attack
and dash in the first rooms, each cleared when the player does it.

## Time and determinism
- The sim counts 60 Hz ticks; real time only decides how many ticks run (capped per frame).
- Floor layouts come from (seed, floor); each room's spawns from (seed, floor, room, wave), so
  the order of rooms visited does not change what you meet.
- Same seed and same inputs give the same run, in Node and in the browser.

## Rules worth testing
- Every generated floor is connected, doors are symmetric and the exit is the deepest room.
- Room layouts never block a doorway or cut the room in two (checked at build).
- Contact damage respects invulnerability frames; dashing grants them.
- Upgrade offers never exceed an upgrade's stack limit and respect unlock gates.
- Idle play dies; a sharp bot wins from a fixed seed; meta unlocks persist across reloads and
  survive blocked storage (in-memory fallback, and the settings say so).

## Tuning points (Rootdeep)
| File | What |
|---|---|
| `content/run.json` | modes and floors (rooms, enemy points, waves, scaling, pool), player base stats |
| `content/enemies.json` | 4 foes and the boss: behaviour (`chase`, `shooter`, `charger`, `bloater`, `boss`) plus numbers |
| `content/upgrades.json` | 16 upgrades: split, pierce, ricochet, homing, poison, orbit, leech, dash damage, range and more |
| `content/unlocks.json` | 4 meta unlocks and their costs (60 / 140 / 220 / 320) |
| `content/rooms.txt` | room layouts on a 27x13 grid |

Balance by simulation: `npm run balance -- descent 40 <skill>` plays bot runs and prints win
rate, run length and causes of death. Target: a sharp bot wins most runs, a first-timer
(skill 0.3) wins within a few tries, unlocks raise the first-timer's odds, a run lasts 10-15 min.
