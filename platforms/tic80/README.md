# TIC-80 kit (fantasy console, Lua carts)

Real `.tic` carts for the TIC-80 fantasy console, written as an editable text cart (Lua plus
sprite/sound/music data in TIC-80's own text format), packed by TIC-80's `prj2cart`. They are tested
headless in the TIC-80 libretro core, built from the same pinned source, with scripted gamepad input,
read-only state observation, screenshots, audio checks and a run-twice determinism digest. Tool
versions, origins and checksums: `VERSIONS.md`. Last selftest: `status.json` (`./gametime status`).

## Quickstart
```
./gametime setup --kit tic80                            # once: venv + TIC-80 core and tools from source (~1.5 min)
./gametime new my-game --kit tic80 --recipe score-chase
./gametime build my-game                                # -> games/my-game/build/my-game.tic
./gametime test my-game                                 # replays, captures, audio, determinism (~5 s)
./gametime preview my-game                              # screenshots + GIF into games/my-game/preview/
./gametime release my-game                              # gate, copy the cart to dist/
./gametime selftest --kit tic80                         # prove the kit (writes status.json, ~16 s)
```
Native: `platforms/tic80/kit <command> <absolute game dir>`. Manual pack without the kit:
`.cache/kits/tic80/bin/prj2cart cart.lua out.tic` (and `cart2prj out.tic back.lua`).

## Target
| Target | Artifact | What it is |
|---|---|---|
| `tic80` | `<slug>.tic` | A TIC-80 1.4 cartridge: 240x136, 16 colours, 4 sound channels, Lua 5.3. Plays in the official TIC-80 app (Linux, Windows, macOS, Android, browser at tic80.com), RetroArch's TIC-80 core, or any TIC-80 1.4 player. |

## Recipes
| Recipe | Starter | State |
|---|---|---|
| `score-chase` | `starters/score-chase/` "Spark Skimmer": 45 s rounds, chain sparks up to x8, spiked mines take a shield and the chain, a mine is added every 10 s, gold sparks +3 s, dash, session best, retry, particles, floating scores, screen shake, 8 SFX and a 2-frame music loop | playable template; recipe doc `recipes/score-chase.md` |

## What a game looks like
`kit new` copies the starter and writes `game.json`. There is nothing to generate: `cart.lua` is
the whole source (see the starter's `README.md` for its layout and the data formats).

| Source (edit this) | Tool | Output |
|---|---|---|
| `cart.lua`: Lua code, then `-- <TILES>`, `<WAVES>`, `<SFX>`, `<PATTERNS>`, `<TRACKS>`, `<PALETTE>` sections | `tools/cartcheck.py` (Lua header, code size <= 64 KiB, section row lengths, `DBGF` == `tests/dbgfields.txt`), then `prj2cart` | `build/<slug>.tic` |
| (the .tic) | `cartcheck.check_tic` (whole chunks, no unknown/deprecated types, code chunk == source code, every data section present), `cart2prj` round trip (same lines as `cart.lua`) | the build fails on any mismatch, leaving the old .tic in place |

Edit art, sound and music in TIC-80 itself when a display is available: `tic80 --fs <game dir>`,
then `load cart.lua`, use the editors, `save`. TIC-80 writes the same text format back, so diffs
stay readable.

## Testing (`kit test`)
Build and cart checks, then every `tests/replays/*.txt` against the built `.tic` in the libretro
core, then the `play` replay a second time for determinism. Gates: every `expect`, captures not
blank and 240x136, no clipped audio sample, the loudest run audible (peak > 1000), identical run
digests. Output: `<game>/build/test/tic80/result.json`, per-run `log.txt`, PNGs (native and 3x),
`game_over.gif`, `audio.wav` (play run) and `fail_lineN.png` at the first failing moment.

Replay language (full reference at the top of `harness/replay.py`): `wait N`, `hold N BTN+BTN`,
`press BTN`, `holdu BTN FIELD OP N [MAX]`, `until FIELD OP N [MAX]`, `chase FX FY FIELD OP N [MAX]`
(steer the d-pad toward an observed point), `dodge ...` (the same, but steer away from the hazard at
`mx,my` within 20 px), `expect`, `audio mark`, `shot`/`shot3x`, `gif start NAME [EVERY]`/`gif stop`,
`peek`, `log`. Buttons: A B X Y UP DOWN LEFT RIGHT (A = Z key, B = X key). Fields come from the
game's debug block: `tests/dbgfields.txt` names the address (`addr 0x17F00`, inside free RAM
0x14EA4-0x17FFF), the magic and the fields (1, 2 or 4 bytes). The harness reads it through
`retro_get_memory_data` and has no write path. Also `frames`, `screen.colors`, `audio.peak`,
`audio.clip`, `ram:ADDR`. Timing unit: frames, 60 per second exactly. `--trace FILE` writes
per-frame hashes (picture, audio, debug block) to find where two runs diverge.

## Selftest (`kit selftest`, ~16 s)
Fresh game in `.cache/scratch/tic80-selftest/my games/` (a path with a space). It checks that a
second `setup` is pure reuse, and that bad slugs, `..`, overwrites and a wrong kit in game.json
are refused (exit 2) and an empty tool cache gives exit 4. It then runs build, cart checks, `play`
and `test` (play + survive replays, visual, determinism, audio). Negative cases:
`selftest/fail.txt` must make `kit test` exit 1, and a `dbgfields.txt` that disagrees with `DBGF`
must make the build refuse. A clean copy in another path must rebuild byte-identical. A source edit
(`ROUND_SECONDS` 45 -> 30) is rebuilt and the running cart must report a 30 s round, with the
timer on screen. Finally `release` must copy exactly the tested cart to `dist/`.

## Determinism
- **Cart bytes:** `prj2cart` output depends only on `cart.lua`; the selftest rebuilds a clean copy
  elsewhere and compares sha256.
- **Runtime:** the harness gives the core no frame-time callback, so TIC-80 advances exactly 1/60 s
  per frame. The game seeds its own xorshift RNG from title frames and never uses `math.random` or
  `tstamp`. Two runs of the same replay produce the same digest over every frame's picture, audio
  and debug block. This needed one upstream fix: see "Gotchas".

## Gotchas
- **Upstream sound bug (patched here):** in TIC-80 1.4.1 `runEnvelope()` reads the waveform with a
  phase left over from `runNoise()`, a 17-bit LFSR state. So the first sample of a note after silence
  (a silent channel counts as noise) was read up to 64 KB past the waveform. The audio differed
  from process to process; picture and state did not. `patches/0001-sound-envelope-phase-after-noise.patch`
  wraps the phase first, and `setup` applies it. Stock TIC-80 players still have the bug (an
  occasional one-sample click); it is not filed upstream.
- The v1.4.1 source archive still says 1.4.0 in `cmake/version.cmake`, so the core reports
  "TIC-80 1.4.0". The pin is the v1.4.1 tag commit.
- Upstream's `BUILD_TOOLS` refuses unless every script language is built. The kit compiles
  `prj2cart`/`cart2prj` directly against the Lua-only core instead and verifies each cart chunk by
  chunk, because a tool missing the cart's language silently writes a code-only cart.
- SFX volume is stored inverted in the cart data (0 loudest, f silent). An all-zero waveform plays
  as noise.
- `btnp` is edge-triggered on the frame a button goes down; the harness `press` holds 2 frames.
  Dash needs a direction held on the same frame as A (`press A+LEFT`).
- Difficulty must follow frames played, not the timer: the first draft derived the tier from
  `tleft`, so a gold +3 s made the game easier. The `survive` replay caught it.
- Don't put the debug block outside free RAM: the harness refuses addresses outside
  0x14EA4-0x17FFF (lower RAM is VRAM, sprites, map, sound and persistent memory).

## Not done yet
- **Web export (untried):** the release's `tic80-v1.4-html.zip` (sha256
  `66ab85a6d184f3a7bc329b53eec805d75af029c85dcdad4e4d491eaf68af7e64`: `index.html`, `tic80.js`,
  `tic80.wasm`) plus `cart.tic` is what TIC-80's `export html` produces: the console replaces
  `arguments: []` in `index.html` with `arguments: ['cart.tic']`. That works offline from a static
  server (not `file://`, because the wasm is fetched). Next experiment: build that folder in `kit release` and boot it
  in the phaser kit's headless Chromium from 127.0.0.1 with a canvas capture.
- The desktop player (sokol, needs X11/GL headers not on this host) and the in-console editors.
- A second independent runtime: none exists; every TIC-80 player is this code base.
