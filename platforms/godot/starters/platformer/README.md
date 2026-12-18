# __TITLE__

Godot 4.8 game made from the gametime `platformer` starter (Hearthspark): a small ember climbs a
frozen cave in three stages and a boss fight to relight the hearth. `game.json` records the kit,
recipe and starter revision. The owner's brief goes in `docs/brief.md`.

| Path | What |
|---|---|
| `data/tuning.json` | every movement number by name: run, jump, gravity, jump cut, coyote and buffer frames, dash, stomp, respawn, movers, icicles |
| `data/enemies.json` | enemy kinds: behaviour (walker, flyer, boss), level glyph, size, speed, colours |
| `data/campaign.json`, `levels/*.txt` | stage order and the text levels (format in `scripts/level_data.gd`) |
| `scripts/world.gd` | the whole simulation of one stage (pure, deterministic, unit-tested) |
| `scripts/main.gd` | input, menus, camera, drawing, juice, `gt_state()` (read-only test view) |
| `scripts/hud.gd`, `scripts/settings.gd`, `scripts/sfx.gd` | HUD and panels; saved settings; procedural sound and music |
| `tests/logic/` | headless tests: jump arc, coyote and buffer boundaries, deaths, checkpoints, dash, boss, content validators |
| `tests/autopilot.gd` | search player for `auto` plan lines (finds a way through any valid stage) |
| `tests/replays/plans/*.plan` -> `tests/replays/*.replay` | test plans and their recorded key timelines |
| `addons/gametime_test/` | kit replay driver and logic runner (inert unless a replay is passed) |

```
./gametime build __SLUG__ && ./gametime test __SLUG__        # or platforms/godot/kit test games/__SLUG__
platforms/godot/kit record games/__SLUG__ games/__SLUG__/tests/replays/plans/full_run.plan   # after gameplay/level changes
```

## Make it your own
Change these first, in this order; each is data, no engine code:
1. **Theme**: the title in `data/campaign.json`, stage names and teach lines (`; name:` / `; teach:`
   in each level), the two palettes at the top of `scripts/main.gd`, and the tune (`MELODY`/`BASS`
   in `scripts/sfx.gd`).
2. **Levels**: edit `levels/*.txt` (22 rows; one character per 24 px tile). Add a stage by adding a
   file and listing it in `data/campaign.json`. `kit build` runs the validator through the logic
   tests; then `kit record` the plans (the autopilot finds a way through, or fails and says so).
3. **Feel**: `data/tuning.json`. Coyote, buffer, jump cut and gravity are the feel; the logic
   tests check the windows by name, so they follow your numbers.
4. **Enemies**: add an entry to `data/enemies.json` with an existing behaviour and a free glyph.
   A new behaviour is a new `match` arm in `World._update_enemies` plus its drawing in `main.gd`.
5. **The ember**: `_draw_ember()` in `scripts/main.gd` (all art is drawn in code).

Recipe notes: `recipes/platformer.md`. Kit docs: `platforms/godot/README.md`.
