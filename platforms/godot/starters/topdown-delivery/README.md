# __TITLE__

Godot 4.8 game made from the gametime `topdown-delivery` starter (Doorstep Dash). `game.json`
records the kit, recipe and starter revision. The owner's brief goes in `docs/brief.md`.

| Path | What |
|---|---|
| `scripts/main.gd` | game loop, world building, drawing, juice, `gt_state()` (read-only test view) |
| `scripts/delivery_rules.gd` | timer, parcels, scoring, win/fail (pure, unit-tested) |
| `scripts/level_map.gd`, `levels/level1.txt` | ASCII level format + validator |
| `scripts/hud.gd`, `scripts/sfx.gd` | HUD panels; procedural sound effects |
| `tests/logic/` | headless logic tests |
| `tests/replays/plans/*.plan` -> `tests/replays/*.replay` | test plans and their recorded key timelines |
| `addons/gametime_test/` | kit replay driver and logic runner (inert unless a replay is passed) |

```
./gametime build __SLUG__ && ./gametime test __SLUG__        # or platforms/godot/kit test games/__SLUG__
platforms/godot/kit record games/__SLUG__ games/__SLUG__/tests/replays/plans/full_run.plan   # after gameplay/level changes
```
Recipe notes: `recipes/topdown-delivery.md`. Kit docs: `platforms/godot/README.md`.
