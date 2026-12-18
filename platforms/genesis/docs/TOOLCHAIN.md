# Toolchain

| | |
|---|---|
| Image | `registry.gitlab.com/doragasu/docker-sgdk:v2.11` (newest stable tag; `-mw` variants add MegaWiFi, unused) |
| Digest | `sha256:327ab838fbdf6bc741c6a7a11ee3c937cf1aaf1dc07a475995e89b741b6a830d` (`platforms/genesis/build.sh` pins this) |
| SGDK | 2.11 (April 2025), GCC 13.2 m68k-elf, rescomp 3.95, sizebnd 1.1 |
| Python venv | repo-root `.venv` (created with `uv venv`; system python lacks ensurepip), Python 3.13.16, Pillow 13.0.0 |

## Build

```
platforms/genesis/build.sh [GAME]              # -> GAME/out/rom.bin (also runs check_rom.py --fix, then the check)
platforms/genesis/build.sh [GAME] clean        # make clean in the image
platforms/genesis/build.sh [GAME] --release    # build, then copy to ROM= from GAME/game.conf and print sha256
platforms/genesis/build.sh [GAME] --release P  # same, to path P
python3 platforms/genesis/check_rom.py [--game GAME | --title T] ROM   # header / checksum / vector check
```
GAME defaults to the current directory.

The container mounts only the game dir at `/m68k`, runs as the host uid/gid, entrypoint is
`make -f /sgdk/makefile.gen`. It compiles `src/**/*.c|s` and `res/*.res`; headers are found via
`-Isrc -Ires`; rescomp writes `resources.h` (include it as `#include "resources.h"`).

## Gotchas
- Each game owns `src/boot/rom_head.c` (SGDK skips its own when it exists): title (must equal
  `TITLE=` in `game.conf`, which `check_rom.py` checks), region `JUE`, I/O `J6`, no SRAM,
  RAM range 0xFF0000-0xFFFFFF.
- SGDK 2.11 `sizebnd -checksum` writes an XOR checksum, not the standard Genesis additive one.
  `check_rom.py --fix` (run by build.sh) rewrites the ROM-end field and the standard checksum
  (sum of 16-bit words from 0x200). ROM is padded to a 128 KiB multiple.
- Vectors in an SGDK ROM point into RAM at 0xE0FFxxxx (68000 ignores the top byte); check_rom masks it.
- build.sh always removes `out/res/resources.{d,o}` first so deleted/renamed assets cannot break make.
- Debug block: `src/debug.[ch]`, `g_dbg` (8-byte magic written at boot + u16 fields); field names in
  the game's `tests/dbgfields.txt` must match the `DBG_*` indices in `debug.h`, and its `magic` line
  must match the magic (default `SCARTDBG`).
- Builds are reproducible: the same sources give the same ROM bytes (no dates or host paths baked
  in, because every game is mounted at the same `/m68k`). SGDK links objects in `wildcard` order
  of `src/*.c`, `src/*/*.c`, so adding, renaming or moving a source file changes the ROM layout
  even when no code changed.

## rescomp (res/resources.res) quick syntax
```
PALETTE name "gfx/p.png"
TILESET name "gfx/t.png" [NONE|BEST|FAST [ALL|DUPLICATE|NONE]]   # NONE opt keeps duplicate tiles
TILEMAP name "gfx/m.png" tileset_id [comp [opt [map_base]]]
MAP     name "gfx/m.png" tileset_id [comp [map_base]]
IMAGE   name "gfx/i.png" [NONE|BEST|FAST [ALL|DUPLICATE|NONE [map_base]]]
SPRITE  name "gfx/s.png" wTiles hTiles [comp [frameTime60hz [NONE|BOX|CIRCLE]]]   # rows = anims, cols = frames
```
Indexed PNG (8bpp/4bpp) is preferred: color 0 is transparent, palette comes from the PNG; image
sizes must be multiples of 8. At most 16 colors per palette, 4 palettes (PAL0-PAL3). In 8bpp
images bits 4-5 of the index select the palette row, bit 7 = high priority.

## SGDK 2.11 API names used here
- Draw: `VDP_drawImageEx(plane, &img, TILE_ATTR_FULL(pal,prio,vf,hf,TILE_USER_INDEX+n), x, y, loadpal, dma)`,
  `VDP_loadTileSet(&ts, idx, DMA)`, `VDP_setTileMapEx(...)`, `VDP_setTileMapXY(plane, attr, x, y)`,
  `VDP_drawText(str, x, y)`, `VDP_clearPlane(plane, wait)`, planes `BG_A`, `BG_B`, `WINDOW`.
- Palette: `PAL_setColor(idx, c)`, `PAL_setColors(idx, pal, n, DMA)`, `PAL_setPalette(n, pal, DMA)`, `PAL_fadeIn/Out`.
- Scroll: `VDP_setScrollingMode(hmode, vmode)`, `VDP_setVerticalScroll(plane, v)`, `VDP_setHorizontalScroll(plane, v)`.
- Sprites: `SPR_init()`, `SPR_addSprite(&def, x, y, TILE_ATTR(pal,prio,vf,hf))`, `SPR_setPosition`, `SPR_setAnim`,
  `SPR_setFrame`, `SPR_setAnimAndFrame`, `SPR_setVisibility`, `SPR_setDepth`, `SPR_setPalette`, `SPR_setHFlip`,
  `SPR_releaseSprite`, `SPR_update()` (call once per frame before `SYS_doVBlankProcess()`).
- Frame loop: `SYS_doVBlankProcess()` replaces the old `VDP_waitVSync` + update pairing.
- Audio: `XGM_startPlay` / `XGM2_play` need VGM/XGM resources (`XGM`/`XGM2` res types); the SGDK PSG helpers
  were reworked in 2.x, check `inc/snd/` in the image before using. Our own sequencer can write the PSG/YM2612 ports directly.
- Read headers in the image: `docker run --rm --entrypoint=/bin/bash <image> -c 'ls /sgdk/inc'`.
