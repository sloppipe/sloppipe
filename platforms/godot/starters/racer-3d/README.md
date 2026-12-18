# __TITLE__

Godot 4.8 game made from the gametime `racer-3d` starter (Hoverloop). `game.json`
records the kit, recipe and starter revision. The owner's brief goes in `docs/brief.md`.

| Path | What |
|---|---|
| `scripts/main.gd` | race loop, checkpoints, falls/resets, chase camera, `gt_state()` (read-only test view) |
| `scripts/kart.gd` | kinematic hover-kart (speed model is pure and unit-tested) |
| `scripts/race_rules.gd` | countdown, ordered gates, timing (pure, unit-tested) |
| `scripts/course_data.gd`, `course/course.json` | course format: spline, width, gates, rail-less spans |
| `scripts/track_builder.gd` | road, barriers, collision, scenery, gate placement |
| `art/make_gate.py` -> `assets/gate.gltf` | gate prop source and its generated glTF (rerun by `kit build`) |
| `scripts/hud.gd`, `scripts/sfx.gd` | HUD; procedural sound effects and engine hum |
| `tests/logic/` | headless logic tests |
| `tests/replays/plans/*.plan` -> `tests/replays/*.replay` | test plans and their recorded key timelines |
| `addons/gametime_test/` | kit replay driver and logic runner (inert unless a replay is passed) |

```
./gametime build __SLUG__ && ./gametime test __SLUG__        # or platforms/godot/kit test games/__SLUG__
platforms/godot/kit record games/__SLUG__ games/__SLUG__/tests/replays/plans/full_run.plan   # after gameplay/level changes
```
Recipe notes: `recipes/racer-3d.md`. Kit docs: `platforms/godot/README.md`.
