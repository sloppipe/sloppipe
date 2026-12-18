# GBA kit (Butano)

Game Boy Advance games in C++ with [Butano](https://github.com/GValiente/butano) 21.11.0, built in
the pinned `devkitpro/devkitarm` Docker image, tested headless on two independent libretro cores:
mGBA 0.10.5 and gpSP (pinned commit). Every replay must pass on both.
One target (`gba`), one recipe (`shmup`, `starters/shmup/`). Contract: `docs/KIT-CONTRACT.md`.
The starter's `docs/brief.md` is a placeholder for the owner's request; when the game was a SlopPipe
concept, `./gametime new` makes it a pointer to `content/games/<slug>/`.

## Quickstart
```
./gametime setup --kit gba                      # image pull, Butano download (sha256), mGBA + gpSP core builds; idempotent
./gametime new my-shmup --kit gba               # -> games/my-shmup (throwaway: --dest .cache/scratch/my-shmup)
./gametime build my-shmup                       # -> games/my-shmup/build/my-shmup.gba (+ header check)
./gametime test my-shmup                        # build, 5 replays x 2 cores, captures, audio -> result.json
./gametime preview my-shmup                     # 3x PNGs -> games/my-shmup/preview/
./gametime release my-shmup                     # gate, then dist/my-shmup.gba (never on a failed gate)
./gametime play my-shmup                        # how to play it (host is headless)
./gametime selftest --kit gba                   # fresh game in scratch, all of the above + negatives -> status.json
```
Native scripts work without the CLI: `platforms/gba/build.sh <game> [clean]`,
`[CORE=gpsp] platforms/gba/harness/run.sh <rom.gba> <replay.txt> <outdir> [--wav] [--fields F]`,
`platforms/gba/check_rom.py <rom.gba> [--game-mk game.mk]`.

## How it builds
- `build.sh` runs `make` in `devkitpro/devkitarm@sha256:116afba8…` (tag 20260610, devkitARM gcc 16.1.0)
  with `docker run --rm --network none`, as the host uid. The game dir is mounted at `/work/game`
  and Butano read-only at `/opt/butano`; those fixed paths make the ROM byte-identical across hosts
  and checkout locations (the selftest rebuilds a clean copy in another dir and compares sha256).
- The game's `Makefile` sets Butano's `EXTTOOL` to `tools/make_assets.py`, so every build regenerates
  `graphics/` and `audio/` from `assets/` inside the same image (stdlib Python 3.11, deterministic,
  rewrites only changed files). Never edit `graphics/` or `audio/`.
- `check_rom.py` validates the header gbafix wrote: ARM entry branch, logo (by sha256), fixed byte
  0x96, complement check, title/code equal to `game.mk`. The kit then copies `rom.gba` to
  `build/<slug>.gba` (the artifact). `release` gates and copies to `dist/<slug>.gba`.

## How it tests
- `harness/host.c` is the Genesis headless libretro host adapted for the GBA: scripted pad input,
  PNG capture (`shot`, `shot3x`), per-second audio stats with a clipped-sample count, and a
  read-only debug block. The block is found by its 8-byte magic (`GTGBADBG`) in the RAM regions the
  core publishes (IWRAM `0x03000000`, EWRAM `0x02000000`); fields are little-endian u16 in the
  order of `tests/dbgfields.txt`. The host never writes emulated memory.
- **BIOS:** none. The host sets `mgba_use_bios=OFF` and gives the cores an empty system dir, so mGBA
  runs its built-in HLE BIOS; gpSP runs its built-in open-source replacement BIOS
  (`gpsp_bios=builtin`). Butano's BIOS call (VBlankIntrWait, every frame) works under both; every
  replay passes this way. The official BIOS is never needed or downloaded.
- Cores: mGBA (accurate, the default for `run.sh` and `preview`) and gpSP (interpreter mode,
  `gpsp_drc=disabled`). gpSP reaches the title ~2 frames earlier, which is why replays sync on
  events with `until` instead of fixed frame counts.
- Timing: 59.728 fps (GBA), audio 32768 Hz stereo from both cores. Game logic counts game frames.
  Core options (in `host.c`): mGBA idle-loop removal off, frameskip 0, low-pass off; gpSP no
  frameskip, RTC off, deterministic time source.
- `kit test` runs every `tests/replays/*.txt` in name order on both cores; each must PASS, every capture must be
  non-blank, and every run must have non-silent seconds and 0 clipped samples.

### Replay scripts
One command per line, `#` comments. Times are emulated frames.
| Command | Meaning |
|---|---|
| `wait N` | run N frames, no buttons |
| `hold N BUTTONS` | run N frames holding e.g. `UP+A` (`UP DOWN LEFT RIGHT A B L R START SELECT`) |
| `press BUTTONS` | hold 2 frames, release 2 |
| `until MAX FIELD OP VALUE [BUTTONS]` | run frames (holding BUTTONS) until the condition holds; fail after MAX. Use this to sync on game events instead of guessing frame counts |
| `expect FIELD OP VALUE` | check a debug field now (`== != < <= > >=`) |
| `peek` | log every field |
| `shot NAME` / `shot3x NAME` | save `NAME.png` / `NAME_3x.png` (nearest-neighbour) |
| `seq NAME N` / `seqstop` | save every Nth frame into `NAME/` |
| `log TEXT` | echo into the log |

Exit: 0 pass, 2 a check failed (the script still runs to the end), 1 setup error, 4 core missing.

## The shmup starter
`starters/shmup/`: side-scrolling shooter with parallax stars + ridge, darts (sine wobble) and pods
(stop, aim, 3 HP), a barrel roll on B (immune, scores dodges), lives with an invulnerability blink,
wave banners (PERFECT bonus), game over and restart, hi score for the session, Direct Sound music
(generated 4-channel MOD via Maxmod) and seven synthesised SFX. Details: its `README.md`, recipe
`recipes/shmup.md`. Replays: `smoke` (move, shoot), `wave` (clear wave 1, wave 2 starts), `hit`
(hit, blink, recover), `dodge` (roll through a dart), `gameover` (lose all lives, restart).

## Budgets worth knowing (GBA)
- OAM: 128 sprites. The starter stays well under it: its `bn::vector` caps (6 player shots, 16 enemy shots, 12 enemies, 8 explosions, HUD text) bound the total. Text sprites count too.
- Sprite VRAM: 32 KB tiles (1024 4bpp tiles); 16 sprite palettes of 16 colours. All starter
  sprites share one palette (`assets/sprites.txt`); the title/banner font uses a second.
- Backgrounds: 4 regular BGs; each 256x256 4bpp map is at most 1024 tiles. Starter: 2 BGs, 1 palette.
- ROM ~226 KB of 32 MB; IWRAM 32 KB (stack, Butano hot code, the debug block); EWRAM 256 KB.
- Butano limits containers at compile time (`bn::vector<T, N>`); raise N in `src/main.cpp` with care.

## Gotchas
- Butano runs `make` again inside `build/`; include files from the Makefile by absolute path
  (the starter does this for `game.mk`).
- Sprites default to BG priority 3, i.e. behind any BG with priority < 3. The starter puts every
  sprite at priority 1 (`make()` / `make_text()` helpers).
- `bn::sprite_ptr::set_scale(2)` needs `set_double_size_mode(ENABLED)` or the sprite is clipped.
- A captured frame shows the state before the current frame's sprite changes; `wait` a few frames
  after an event before `shot`.
- In `assets/music.txt` and `assets/font.txt` a `#` inside a line is data (sharps, glyph ink);
  comments are whole lines only.
- Both cores are built with the host gcc from checksummed tarballs; mGBA's `cmake`/`ninja` come
  from the kit venv (`.cache/kits/gba/venv`), not the host; gpSP uses plain `make`.

## Not covered
Real hardware (flash cart), the official BIOS, save data (no SRAM use yet), link cable, other
recipes. History and evidence: `status.json`, `docs/CAPABILITIES.md`.

Versions, licences, checksums, reinstall: `VERSIONS.md`.
