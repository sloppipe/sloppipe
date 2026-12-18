# New Game

A Sega Genesis / Mega Drive game made with the gametime Genesis kit (`platforms/genesis/`).
To play it, see `PLAY-ME.md`. The brief is `docs/brief.md`.

## Commands (from the repo root)

```
platforms/genesis/build.sh games/new-game [--release]                  # -> out/rom.bin [-> dist/]
platforms/genesis/release_check.sh games/new-game --both               # check_rom + replays on both cores
platforms/genesis/make_preview.sh games/new-game                       # preview/ stills
python3 -I platforms/genesis/lib/audio/compile.py --game games/new-game  # music/ -> src/audio_data.c
.venv/bin/python games/new-game/art/gen_art.py                         # art/ -> res/gfx/*.png
```

## Layout

| Path | What |
|---|---|
| `src/` | C sources (SGDK); `audio.c`/`audio.h` are the kit engine (vendored), `audio_data.c` generated |
| `res/` | rescomp resources and generated PNGs |
| `art/` | Art generators (Pillow, kit `pix.py`) |
| `music/` | Patches, SFX and songs as text |
| `tests/` | `dbgfields.txt` and `replays/` |
| `dist/`, `preview/` | Release ROM; emulator screenshots |
| `docs/` | Brief, spec, progress log |
| `game.conf` | Kit settings: ROM path, header title, release replays, preview shots |
