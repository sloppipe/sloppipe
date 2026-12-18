# __TITLE__

Godot 4.8 game made from the gametime `twin-stick` starter (Bloomguard): a lantern drone defends a
night greenhouse from a spore bloom. Ten waves and a boss (campaign) or waves until you fall
(endless); weapon grafts between waves; score with a multiplier. `game.json` records the kit,
recipe and starter revision. The owner's brief goes in `docs/brief.md`.

| Path | What |
|---|---|
| `data/tuning.json` | every gameplay number by name: movement, dash and its invulnerable frames, hit grace, shot, multiplier, drops, spawn warning, endless ramp |
| `data/enemies.json` | enemy kinds: behaviour (chaser, weaver, charger, shooter, splitter, boss) and their numbers |
| `data/upgrades.json` | weapon grafts: per-level stat changes (all stack) and max level |
| `data/waves.json` | the ten waves: spawn groups (enemy, count, start, every), hp and speed scales, boss wave |
| `scripts/game_data.gd` | loads and validates the data; endless wave generation |
| `scripts/arena.gd` | the whole run as a pure, seeded, deterministic simulation (unit-tested) |
| `scripts/main.gd` | input (keyboard, mouse, pad), menus, drawing, juice, `gt_state()` (read-only test view) |
| `scripts/hud.gd`, `scripts/settings.gd`, `scripts/sfx.gd` | HUD and panels; saved settings; procedural sound and music |
| `tests/logic/` | headless tests: validators, ramp, seeds, every graft, dash window, grace, shield, bomb, multiplier, a bot run that beats the boss |
| `tests/autopilot.gd` | the bot for `auto` plan lines (a plain policy function the logic tests reuse) |
| `tests/replays/plans/*.plan` -> `tests/replays/*.replay` | test plans and their recorded input timelines |
| `addons/gametime_test/` | kit replay driver and logic runner (inert unless a replay is passed) |

```
./gametime build __SLUG__ && ./gametime test __SLUG__        # or platforms/godot/kit test games/__SLUG__
platforms/godot/kit record games/__SLUG__ games/__SLUG__/tests/replays/plans/campaign.plan   # after gameplay/data changes
```

## Make it your own
Change these first, in this order; the first four are data, no engine code:
1. **Theme**: the title in `data/waves.json`, enemy and graft names, the two palettes at the top
   of `scripts/main.gd`, and the tune (`MELODY`/`BASS` in `scripts/sfx.gd`).
2. **Waves**: `data/waves.json`. Keep the ramp (the logic tests check that each wave's total enemy
   hit points grows); move the boss with `boss_wave`.
3. **Grafts**: `data/upgrades.json`. Combine any of the ten stats (`GameData.STATS`) in
   `per_level`; three are offered after each wave.
4. **Feel**: `data/tuning.json`: move speed and accel, dash length and invulnerable frames, fire
   rate, multiplier step. The tests read the numbers, so they follow your changes.
5. **New enemy behaviour**: a `match` arm in `Arena._update_enemies`, its required keys in
   `GameData.BEHAVIOURS`, and its drawing in `main.gd` `_draw_enemy`.

After any gameplay change, re-record the plans (`kit record`): the bot replays the waves with
your numbers; a failing `expect` names what changed.

Recipe notes: `recipes/twin-stick.md`. Kit docs: `platforms/godot/README.md`.
