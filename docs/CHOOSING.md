# Choosing a kit, target and recipe

Map the request to three words: **kit** (what builds it), **target** (what it runs on), **recipe**
(what kind of game it starts as). Then:
`./gametime new <slug> --kit K --target T --recipe R`.

Rules of thumb:
1. A named console or handheld means that console's kit, and a real ROM.
2. "Retro-looking", "pixel art", "8-bit style" with **no console named** means a modern kit:
   `phaser` (browser, 2D) or `godot` (desktop, 2D or 3D). Never pick a console kit just for the look.
3. Check `docs/CAPABILITIES.md` before promising a path: only `ready` rows are proven. `./gametime kits`
   shows each kit's real targets and recipes. A recipe a kit does not list is not available there:
   start from the nearest one and say so.
4. Nothing ports automatically. A different target is a different build and a different test.

## By platform in the request
| The request says | Kit | Target | Recipes now |
|---|---|---|---|
| "Genesis", "Mega Drive", "16-bit Sega ROM" | `genesis` | `md` | `blank` only (skeleton; replace its scenes) |
| "Game Boy", "DMG", "four shades" | `gameboy` | `dmg` | `puzzle` |
| "Game Boy Color", "GBC" | `gameboy` | `gbc` | `puzzle` (real colour `.gbc`, not a renamed `.gb`) |
| "Game Boy Advance", "GBA" | `gba` | `gba` | `shmup` |
| "NES", "Famicom", "8-bit Nintendo" | `nes` | `nes` | `platformer` |
| "SNES", "Super Famicom", "16-bit Nintendo" | `snes` | `snes` | `scroller` |
| "Master System", "Game Gear" | `sms` | `sms` / `gg` | `action-puzzle` |
| "Atari 2600", "VCS" | `atari2600` | `a2600` | `dodge` (4 KiB ROM) |
| "PlayStation", "PS1", "PSX" | `ps1` | `ps1` | `arcade-runner` (PS-EXE, no CD image) |
| "TIC-80", "fantasy console" | `tic80` | `tic80` | `score-chase` |
| "browser", "web", "itch.io HTML5", "phone browser", "2D" | `phaser` | `web` | `platformer`, `rhythm`, `management`, `roguelite`, `deckbuilder`, `idle` |
| "3D in the browser", "WebGL" | `playcanvas` | `web` | `collectathon-3d` |
| "PC", "desktop", "Linux/Windows build", "3D", "low-poly" | `godot` | `linux` (`windows`: export only) | `topdown-delivery`, `racer-3d`, `platformer`, `twin-stick` |
| "visual novel", "dating sim", "branching story" | `renpy` | `linux` (`windows`, `mac`: packaged only) | `visual-novel` |
| "interactive fiction", "text adventure", "choose your own adventure", "ink", "text game in the browser or on a phone" | `ink` | `web` | `interactive-fiction` |
| "retro-looking" (no console named) | `phaser` (web) or `godot` (desktop) | `web` / `linux` | the genre's recipe below |

## By genre (when no platform is given)
| Genre | Best kit and target | Recipe | Also exists on |
|---|---|---|---|
| Platformer | `phaser` web | `platformer` | `godot` linux (desktop, three stages and a boss), `nes` (single-screen, real ROM) |
| Rhythm | `phaser` web | `rhythm` | - |
| Management / shop sim | `phaser` web | `management` | - |
| Roguelite (run-based action, seeded rooms, permadeath with unlocks) | `phaser` web | `roguelite` | - |
| Deckbuilder / card battler (turn-based, branching map, phone-friendly) | `phaser` web | `deckbuilder` | - |
| Idle / incremental / clicker (short sessions on a phone) | `phaser` web | `idle` | - |
| Top-down delivery | `godot` linux | `topdown-delivery` | - |
| 3D racer | `godot` linux | `racer-3d` | - |
| Twin-stick / arena shooter | `godot` linux | `twin-stick` | - |
| 3D collectathon | `playcanvas` web | `collectathon-3d` | - |
| Visual novel | `renpy` linux | `visual-novel` | - |
| Interactive fiction / text story | `ink` web | `interactive-fiction` | `renpy` (`visual-novel`, with art) |
| Push-block puzzle | `gameboy` gbc | `puzzle` | - |
| Action puzzle | `sms` sms or gg | `action-puzzle` | - |
| Shoot-'em-up | `gba` | `shmup` | - |
| Side scroller | `snes` | `scroller` | - |
| Dodge | `atari2600` | `dodge` | - |
| Arcade runner | `ps1` | `arcade-runner` | - |
| Score chase | `tic80` | `score-chase` | - |

Recipe docs are in `recipes/` (index: `recipes/README.md`). Playable examples: `examples/README.md`.

## Copyable starter requests
Each is a sentence you can paste, followed by the command it becomes. Unless a row says otherwise
its path is `ready` in `docs/CAPABILITIES.md`.

| Request | Command |
|---|---|
| "Make a Game Boy Color puzzle game." | `--kit gameboy --target gbc --recipe puzzle` |
| "Make a Game Boy puzzle game in four shades." | `--kit gameboy --target dmg --recipe puzzle` |
| "Try this as a browser platformer with touch controls." | `--kit phaser --target web --recipe platformer` |
| "Prototype a low-poly driving game for PC." | `--kit godot --target linux --recipe racer-3d` |
| "Make a top-down delivery game for desktop." | `--kit godot --target linux --recipe topdown-delivery` |
| "Make a twin-stick arena shooter for PC." | `--kit godot --target linux --recipe twin-stick` |
| "Make a desktop platformer with a boss." | `--kit godot --target linux --recipe platformer` |
| "Make a 3D collect-a-thon you can play in the browser." | `--kit playcanvas --target web --recipe collectathon-3d` |
| "Make a rhythm game for the browser." | `--kit phaser --target web --recipe rhythm` |
| "Make a bakery management sim for the browser." | `--kit phaser --target web --recipe management` |
| "Make a roguelite I can play in short runs." | `--kit phaser --target web --recipe roguelite` |
| "Make a deckbuilder that works on my phone." | `--kit phaser --target web --recipe deckbuilder` |
| "Make an idle game I can install on my phone." | `--kit phaser --target web --recipe idle` |
| "Make a short visual novel with three endings." | `--kit renpy --target linux --recipe visual-novel` |
| "Make a Game Boy Advance shoot-'em-up." | `--kit gba --target gba --recipe shmup` |
| "Make a Super Nintendo side scroller." | `--kit snes --target snes --recipe scroller` |
| "Make a NES platformer." | `--kit nes --target nes --recipe platformer` |
| "Make a Master System (or Game Gear) action puzzle game." | `--kit sms --target sms --recipe action-puzzle` (`--target gg` for Game Gear) |
| "Make an Atari 2600 dodge game." | `--kit atari2600 --target a2600 --recipe dodge` |
| "Make a PlayStation arcade runner." | `--kit ps1 --target ps1 --recipe arcade-runner` |
| "Make a score-chase arcade game for TIC-80." | `--kit tic80 --target tic80 --recipe score-chase` |
| "Make a Genesis game where you ..." | `--kit genesis` (then replace the `blank` scenes and keep the two-core gate green) |

Every command starts `./gametime new <kebab-slug>` and is followed by `build`, `test`, `preview`,
`release` (see `QUICKSTART.md`). Run `./gametime setup --kit K` first on a fresh checkout.

## Not available yet
Nothing below has a kit; do not fake it with another kit. Status, blockers and next experiments
are in `docs/BACKLOG.md`.
- **Android** (APK): needs the owner to accept the Android SDK licenses (and a JDK); the Godot kit is the planned route.
- **iOS**: needs macOS and Xcode; not possible on this Linux host.
- **N64, Dreamcast**: surveyed only; a headless runtime route is unproven. Sega 32X and Sega CD (needs legally owned BIOS) are also unbuilt.
- **Unity, Unreal**: blocked on accounts, licenses and disk.
- **A real console cartridge, disc or device run**: no kit tests on real hardware.
- A genre a kit does not list (for example a console shmup other than GBA): say so and start from the nearest recipe.
