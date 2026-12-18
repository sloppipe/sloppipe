# Atari 2600 kit (batari Basic + DASM)

Real 4 KiB Atari 2600 ROMs from batari Basic 1.8 (with its bundled DASM), tested headless on two
emulators (the Stella 7.0 and stella2014 libretro cores, built from pinned sources) with scripted
joystick, fire and console-switch input, read-only RAM observation, screenshots and audio checks.
Tool versions, origins and checksums: `VERSIONS.md`. Last selftest: `status.json` (`./gametime status`).

## Quickstart
```
./gametime setup --kit atari2600                      # once: bB release, Stella 7 + stella2014 cores, venv (~1.5 min)
./gametime new my-game --kit atari2600 --recipe dodge
./gametime build my-game                              # -> games/my-game/build/out/my-game.bin
./gametime test my-game                               # 2 emulators, 2 replays, captures, result.json (~15 s)
./gametime preview my-game                            # 3x screenshots + GIF into games/my-game/preview/
./gametime release my-game                            # gate, copy the ROM to dist/
./gametime selftest --kit atari2600                   # prove the kit (writes status.json, ~1 min)
```
Native: `platforms/atari2600/kit <command> <absolute game dir>`; inside a game,
`make BB=<repo>/.cache/kits/atari2600/bB-1.8` works on its own.

## Target
| Target | Artifact | What it is |
|---|---|---|
| `a2600` | `<slug>.bin` | NTSC Atari 2600 / VCS cartridge image, 4 KiB, no bankswitching, no header (none exists on the 2600). Runs in any 2600 emulator or on a flash cart. |

## Recipes
| Recipe | Starter | State |
|---|---|---|
| `dodge` | `starters/dodge/` "HAILSTORM HOLLOW": a gardener with a red umbrella dodges hail falling from three clouds; title and game-over words in the playfield sky, 3 lives, survival + dodge scoring, storm 1-3 on SELECT, clusters of 1-3 hailstones (NUSIZ copies), hit flash, invulnerability blink, 6 TIA sounds | playable template; docs `recipes/dodge.md` |

## What a game looks like
`kit new` copies the starter and writes `game.json` and `config.mk` (NAME). The whole game is one
file, `src/game.bas`. Pipeline (the game's `Makefile`, everything in `build/`, a clean build each time):

| Step | Tool | Output |
|---|---|---|
| `preprocess < game.bas \| 2600basic -i BB` | bB compiler (30 s limit) | `build/bb/bB.asm`, `includes.bB`, `2600basic_variable_redefs.h` |
| `postprocess -i BB` | links the kernel and includes | `build/bb/game.asm` |
| `dasm game.asm -I BB/includes -f3 -l -s -o` | DASM 2.20.15 | `game.bin`, `.lst`, `.sym` (copied to `build/<slug>.sym/.lst`) |
| `tools/romcheck.py` | 2600 limits | `build/budget.json`; the build fails on a broken limit |

bB's own `2600basic.sh` also runs `relocateBB` and makes a PXE `.elf` for the Chameleon cart; the
Makefile leaves both out (not needed for a plain 4K ROM).

## 2600 limits the build checks (`tools/romcheck.py`)
- **ROM:** exactly 4096 bytes; DASM's "bytes of ROM space left" must not be negative (an overflow
  fails the build with "ROM overflow"; the starter has ~1.2 KiB free).
- **Vectors:** reset and IRQ/BRK at `$FFFC`/`$FFFE` point into `$F000-$FFFF`, reset target starts with SEI.
- **RAM map:** every `dim` resolves (DASM symbol file) into RIOT RAM; a `dim` in the stack
  (`$F6-$FF`) fails the build; one outside a-z (`$D4-$ED`) or var0-var47 (`$A4-$D3`, the
  standard kernel's playfield) is a warning. `budget.json` lists every variable's address.
- **Sprites:** 2 player sprites + ball are what the starter uses (`playercolors` and `player1colors`
  trade the missiles for per-line colours). The TIA cannot draw more; that is a design limit, not
  something a script can count.

## Testing (`kit test`)
Build, ROM check, then every `tests/replays/*.txt` on Stella 7 and on stella2014. Gates: every
`expect`, no blank capture, no clipped audio sample, and each core's replays audible (peak > 1000).
Output: `<game>/build/test/a2600/result.json` plus per-run `log.txt`, PNGs (native and `@3x`: 3x
tall, 6x wide, since 2600 pixels are about twice as wide as tall), `play.gif`, `audio.wav` (play
runs) and a `fail_lineN.png` of the first failing moment.

**Read-only observation.** The 2600 has 128 bytes of RAM and no room for a debug block, so the
harness reads the game's own variables. `tests/dbgfields.txt` names them (`hp`, `score score bcd3`,
`px player0x`, ...); the harness resolves each name through DASM's symbol file, so moving a `dim`
needs no edit there. RAM comes from `retro_get_memory_data(SYSTEM_RAM)` and is only read
(`ctypes.string_at`); the harness has no write path. A `magic boot 0xA5` line names the byte the
game sets after its init, because Stella randomises power-on RAM.

| Variable | Address (starter) | Meaning |
|---|---|---|
| `state` | `$D4` (a) | 0 title, 1 playing, 2 hit flash, 3 game over |
| `hp`, `hits`, `dodged`, `level` | `$D5`, `$D7`, `$D8`, `$D9` | lives, hits, landed hazards, 1-4 |
| `storm`, `games`, `inv`, `timer`, `lastsfx` | `$E0`, `$DD`, `$DE`, `$DF`, `$DC` | difficulty, games started, invulnerability, scene timer, last sound |
| `boot` | `$ED` (z) | `$A5` once init ran |
| `player0x`, `player1x/y`, `ballx/y`, `score` | `$80`, `$81/$86`, `$84/$89`, `$93-$95` | bB kernel variables (score is 3 BCD bytes) |
Full list with every address: the game's `build/budget.json` (`ram.dims`) and `build/<slug>.sym`.

Replay language (full reference at the top of `harness/replay.py`): `wait N`, `hold N BTN+BTN`,
`press BTN`, `holdu BTN FIELD OP N [MAX]`, `until FIELD OP N [MAX]`, `expect FIELD OP N`,
`dodge FIELD OP N [MAX]` (steer away from the falling hazards declared in dbgfields.txt, every
NUSIZ copy included), `chase FIELD OP N [MAX]` (walk into the lowest one), `audio mark`,
`shot`/`shot3x NAME`, `gif start NAME [EVERY]`/`gif stop`, `peek`, `log`. Buttons: `UP DOWN LEFT
RIGHT FIRE` (joystick 1) and `RESET SELECT` (console switches; both Stella cores map RetroPad
Start/Select to them). Timing unit: frames (60 Hz NTSC). Replays synchronise on RAM, so one
script passes on both cores even though stella2014 boots a frame earlier.

Each run also reports a **digest** (sha256 over RAM, audio and picture of every frame from boot);
the selftest reruns the play replay on both cores and requires the same digest.

## Selftest (`kit selftest`, ~1 min)
Fresh game in `.cache/scratch/atari2600-selftest/my games/` (a path with a space), second `setup`
is a pure reuse, refusals (bad slug, `..`, overwrite, wrong kit in game.json -> 2, empty tool cache
-> 4), build + ROM check, a second build in place with identical bytes, `kit test`, the replay
rerun digest check on both cores, a deliberately failing replay (`selftest/fail.txt`) that must make
`kit test` exit 1, two broken limits the build must refuse (1400 extra bytes -> ROM overflow;
`dim oops = $F8` -> stack), a clean copy in another path that must rebuild byte-identical, and a
source edit (`const startlives = 3` -> 4) -> rebuild -> replay where the running ROM must start with
4 lives and lose one to a hit. Writes `status.json`.

**Determinism:** bB and DASM embed no dates or paths, and the Makefile works only inside
`build/bb/`, so the same `game.bas` gives the same ROM bytes from any directory.

## Gotchas
- **bB 1.8 hangs on some input** instead of failing: division by a constant that is not a power
  of two (`x / 6`, or `x / name` where `name` is a `const`) loops forever. Every pipeline step has
  a time limit; a timeout in the first step means "look for an unsupported expression". Use
  `/ 2`, `/ 4`, `/ 8` or a counter.
- **Undefined labels and typos reach DASM:** bB accepts `goto nowhere`, and DASM fails with
  "Unknown Mnemonic". The DASM error names the line in `build/bb/game.asm`; the matching bB line is
  in the `;;line N;;` comment above it.
- **The kernel resets registers every frame:** set `NUSIZ1`, `REFP0`, `CTRLPF` (ball size) and
  `COLUBK` before each `drawscreen`. Missiles disappear with `playercolors`/`player1colors`.
- **Sprite rows are listed bottom first** (`player0:` data, `player0color:` too).
- **The picture lags the RAM by one step:** bB runs game logic in overscan, after the visible frame,
  so a capture shows the state from the logic step before the RAM you read with it.
- **Power-on state is random in Stella:** RAM, CPU registers and the RIOT timer. bB clears RAM;
  the starter seeds `rand` with a constant and sets `TIM64T` in its init, otherwise the first
  `drawscreen` waits on the random timer and the game starts 0-13 frames late (Stella 7), which
  breaks run-to-run determinism. Keep both lines in new games.
- **Score digits are BCD:** `score = score + 1` is decimal; the harness `bcd3` type reads it as a number.
- **Collision latches are cleared by the kernel at the top of each frame**: test `collision()`
  after `drawscreen` (the main loop does), not before.
- Stella 7's core prints `File open/read error` once at load (it looks for a settings file in
  the run dir). Harmless.

## Not covered
Real hardware, PAL/SECAM (separate TIA timing and colours; NTSC only), bankswitched ROMs (8K+),
the multisprite and DPC+ kernels, paddles/driving controllers, scanline-count stability (a frame
whose logic overruns rolls the picture on a TV; nothing measures the line count yet, so look at
the captures after adding heavy logic), music (sound effects only).
