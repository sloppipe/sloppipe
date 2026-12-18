# Kits and the Studio

You will end up with the right kit, target and recipe for a game, knowing how fresh each kit's
proof is, and playing a build in the Studio.

## Kit, target, recipe

A game is three words:

| Word | Meaning | Example |
|---|---|---|
| Kit | What builds it: one per platform, in `platforms/<kit>/` | `gameboy` |
| Target | What it runs on | `gbc` (Game Boy Color) |
| Recipe | What kind of game the starter is | `puzzle` |

`./gametime kits` lists each kit's real targets and recipes; `./gametime recipes` lists recipes and
the kits that implement them. The Make it a game dialog shows the same choices.

| Kit | Targets | Recipes |
|---|---|---|
| `phaser` | web (installable, offline) | platformer, rhythm, management, roguelite, deckbuilder, idle |
| `playcanvas` | web | collectathon-3d |
| `ink` | web | interactive-fiction |
| `godot` | linux, windows (export only) | topdown-delivery, racer-3d, platformer, twin-stick |
| `renpy` | linux, windows and mac (packaged only) | visual-novel |
| `genesis` | md | blank (a skeleton, no genre) |
| `gameboy` | dmg, gbc | puzzle |
| `gba` | gba | shmup |
| `nes` | nes | platformer |
| `snes` | snes | scroller |
| `sms` | sms, gg | action-puzzle |
| `atari2600` | a2600 | dodge |
| `ps1` | ps1 | arcade-runner |
| `tic80` | tic80 | score-chase |

How to choose:

1. A named console or handheld means that console's kit and a real ROM.
2. "Retro-looking" or "pixel art" with no console named means `phaser` (browser) or `godot`
   (desktop). A console kit is not picked for the look alone.
3. A genre a kit does not list: start from the nearest recipe and say so.
4. Nothing ports automatically: another target is another build and another test.

The full request-to-kit table, with sentences you can paste, is
[`docs/CHOOSING.md`](https://github.com/sloppipe/sloppipe/blob/main/docs/CHOOSING.md).

## What is proven, and what is not

[`docs/CAPABILITIES.md`](https://github.com/sloppipe/sloppipe/blob/main/docs/CAPABILITIES.md) has one
row per kit, target and recipe, each step marked `ready`, `partial`, `untried` or `blocked`. Only
`ready` is a promise. Untried or not covered today:

- Windows and macOS builds (`godot` windows, `renpy` windows and mac) are exported and checked, but
  never run.
- Installing a web game on a real phone; the installable build is proven only in headless Chromium.
- Real gamepads and mice (the tests inject input), and real console hardware.
- PAL and other regions on console kits (Atari 2600 is NTSC only), and genre recipes for Genesis.
- Android, iOS, N64, Dreamcast, Unity and Unreal have no kit.

## Evidence freshness

Each kit has a selftest (`./gametime selftest --kit <kit>`): a fresh game from every starter, built,
booted, replayed, with negative tests that must fail. Its summary is the kit's evidence.
`./gametime list` and the Studio mark it:

| Mark | Meaning | Fix |
|---|---|---|
| (none) | The kit's files are unchanged since the selftest. | |
| `stale` | The kit changed after the recorded run. | Run the selftest again. |
| `dirty` | It was recorded from uncommitted files. | Commit, then run the selftest again. |

Selftests take from about a minute (tic80, atari2600) to over half an hour (godot).

## The Studio

**Studio** shows every kit as a card: its last selftest (scenarios passed per target), recipes,
revision, and your builds as chips.

![The Studio on a computer: one card per kit with its selftest counts, and a pebble-hop build chip on the Phaser card](./images/studio.webp)

Tap a build to open its page:

| Block | What it shows |
|---|---|
| **Play** | **Play** runs a browser build in a sandboxed frame; **Fullscreen**; **Open** in a new tab. |
| **Feedback** | A note with stars and a photo, tied to this build. |
| **Playtest links** | Links for other people ([Playtest and feedback](./playtest)). |
| **Scenarios** | Every test with pass or fail; **json** opens the raw result. |
| **Captures** | Screenshots and GIFs from the test run. |
| **Artifacts** | The built files with size and checksum; **Open** serves them. |
| **Run details** | How to play it, the audio check, tool versions. |

![A build page with the game running in the Play frame](./images/studio-play.webp)

Only browser builds (`phaser`, `playcanvas`, `ink`) play inside the app. For ROMs and desktop builds,
get the file from **Artifacts** and use the emulator or system named under Run details, or run
`./gametime play <slug>` on the server.

## Installable web builds

Every `phaser` starter builds an installable web app that plays offline. Installing needs HTTPS:

| Where the build is served | Plays | Installs, works offline |
|---|---|---|
| An HTTPS address | yes | yes |
| `http://localhost` or `http://127.0.0.1` on the same machine | yes | yes |
| A LAN address over plain `http://` | yes | no: browsers allow it only on HTTPS |

To install: iPhone or iPad Safari, Share, **Add to Home Screen**; Android Chrome, menu, **Install
app**; a computer, the install icon in Chrome's or Edge's address bar. Installing on a real phone is
untried (see above). A new build shows a small **New version: Reload** bar; saves are kept.

Next: [playtest and feedback](./playtest).
