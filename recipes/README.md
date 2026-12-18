# Recipes

A recipe is what kind of game a project starts as, independent of the kit. One file per recipe,
`recipes/<id>.md`, platform-neutral: core loop, input map, constraints, tuning points, content
format, test scenario, and links to the kits that implement it (`platforms/<kit>/starters/<id>/`).
Each implementation is a **playable template** (a starter that `./gametime new` copies and the
kit's selftest proves) or **guidance only** (the doc describes it; no starter).

`./gametime recipes` lists every recipe doc plus every recipe id a kit declares in its `kit.json`,
with the kits that implement it. Which paths are verified: `docs/CAPABILITIES.md`. Choosing one for a
request: `docs/CHOOSING.md`. Kit owners add their recipe files here and a row below.

| Recipe | Doc | Kits (starter path) | Kind |
|---|---|---|---|
| `blank` | (none: no genre) | genesis (`platforms/genesis/template/`) | playable template (title, play scene, input lock, audio engine, smoke replay) |
| `puzzle` | [puzzle.md](puzzle.md) | gameboy (`platforms/gameboy/starters/puzzle/`; dmg, gbc) | playable template |
| `action-puzzle` | [action-puzzle.md](action-puzzle.md) | sms (`platforms/sms/starters/action-puzzle/`; sms, gg) | playable template |
| `platformer` | [platformer.md](platformer.md), [platformer-retro.md](platformer-retro.md) | phaser (`platforms/phaser/starters/platformer/`); nes (`platforms/nes/starters/platformer/`); godot (`platforms/godot/starters/platformer/`) | playable template on both |
| `scroller` | [scroller.md](scroller.md) | snes (`platforms/snes/starters/scroller/`) | playable template |
| `shmup` | [shmup.md](shmup.md) | gba (`platforms/gba/starters/shmup/`) | playable template |
| `dodge` | [dodge.md](dodge.md) | atari2600 (`platforms/atari2600/starters/dodge/`) | playable template |
| `score-chase` | [score-chase.md](score-chase.md) | tic80 (`platforms/tic80/starters/score-chase/`) | playable template |
| `arcade-runner` | [arcade-runner.md](arcade-runner.md) | ps1 (`platforms/ps1/starters/arcade-runner/`) | playable template |
| `topdown-delivery` | [topdown-delivery.md](topdown-delivery.md) | godot (`platforms/godot/starters/topdown-delivery/`) | playable template |
| `racer-3d` | [racer-3d.md](racer-3d.md) | godot (`platforms/godot/starters/racer-3d/`) | playable template |
| `twin-stick` | [twin-stick.md](twin-stick.md) | godot (`platforms/godot/starters/twin-stick/`) | playable template |
| `collectathon-3d` | [collectathon-3d.md](collectathon-3d.md) | playcanvas (`platforms/playcanvas/starters/collectathon-3d/`); godot guidance only (nearest: `racer-3d`) | playable template (playcanvas), guidance only (godot) |
| `visual-novel` | [visual-novel.md](visual-novel.md) | renpy (`platforms/renpy/starters/visual-novel/`) | playable template; other kits guidance only |
| `interactive-fiction` | [interactive-fiction.md](interactive-fiction.md) | ink (`platforms/ink/starters/interactive-fiction/`) | playable template (The Tide That Stayed Out; selftest 43/43) |
| `rhythm` | [rhythm.md](rhythm.md) | phaser (`platforms/phaser/starters/rhythm/`) | playable template (Pulse Relay; see `docs/CAPABILITIES.md`) |
| `management` | [management.md](management.md) | phaser (`platforms/phaser/starters/management/`) | playable template (Crumbworks; see `docs/CAPABILITIES.md`) |
| `roguelite` | [roguelite.md](roguelite.md) | phaser (`platforms/phaser/starters/roguelite/`) | playable template (Rootdeep; see `docs/CAPABILITIES.md`) |
| `deckbuilder` | [deckbuilder.md](deckbuilder.md) | phaser (`platforms/phaser/starters/deckbuilder/`) | playable template (Tidewright; see `docs/CAPABILITIES.md`) |
| `idle` | [idle.md](idle.md) | phaser (`platforms/phaser/starters/idle/`) | playable template (Lumenfold; see `docs/CAPABILITIES.md`) |

Recipe ids are kebab-case and shared across kits: reuse an existing id when the game kind matches
(`puzzle`, `platformer`, `dodge`, `topdown-delivery`, `racer-3d`, `rhythm`, `management`, ...).
