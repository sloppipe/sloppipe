; ROM data for the game: everything comes from res/, which tools/make_assets.py regenerates from
; assets/ on every build. Labels are referenced from src/main.c as `extern char <label>`.
.include "hdr.asm"

.section ".rodata1" superfree
spr_tiles:
.incbin "res/sprites.pic"
spr_tiles_end:
spr_pal:
.incbin "res/sprites.pal"
bg1_tiles:
.incbin "res/tiles.pic"
bg1_tiles_end:
bg1_pal:
.incbin "res/tiles.pal"
font_tiles:
.incbin "res/font.pic"
font_tiles_end:
hud_pal:
.incbin "res/hud.pal"
level_map:
.incbin "res/level_map.bin"
level_col:
.incbin "res/level_col.bin"
seeds_bin:
.incbin "res/seeds.bin"
beetles_bin:
.incbin "res/beetles.bin"
.ends

.section ".rodata2" superfree
bg2_tiles:
.incbin "res/backdrop.pic"
bg2_tiles_end:
bg2_pal:
.incbin "res/backdrop.pal"
bg2_map:
.incbin "res/backdrop.map"
bg2_map_end:
.ends

.section ".rodata3" superfree
.include "res/sfx_data.inc"
.ends
