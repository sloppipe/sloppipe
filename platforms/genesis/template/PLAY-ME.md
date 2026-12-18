dist/new-game.bin

Full path from the repo root: games/new-game/dist/new-game.bin

# New Game

One line on what the game is. Open the ROM above in a Genesis emulator and press Start.

## Controls (standard 3-button pad)

| Button | Action |
|---|---|
| D-pad | Move |
| A | Action |
| Start | Begin, confirm |

## Loading the ROM

Plain uncompressed `.bin`, NTSC (60 Hz), 3-button pad, no BIOS. Region J/U/E.

| Emulator | How |
|---|---|
| Genesis Plus GX via RetroArch | Load Core, pick Genesis Plus GX, then Load Content and choose the `.bin` |
| BlastEm | Run `blastem new-game.bin` |

## Tested emulators

Genesis Plus GX and PicoDrive (libretro), driven with scripted pad input. See `QA.md`.
