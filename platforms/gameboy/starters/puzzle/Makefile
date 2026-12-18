# Native GBDK-2020 build for this game. Works on its own:
#   make GBDK=/path/to/gbdk PYTHON=/path/to/python-with-Pillow   (NAME and TITLE come from config.mk)
# The kit calls exactly that (platforms/gameboy/kit build). All paths below are relative to
# this directory, so the ROM bytes do not depend on where the game lives.
#
#   make dmg   -> build/out/$(NAME)-dmg.gb   (TARGET_DMG, no CGB flag)
#   make gbc   -> build/out/$(NAME)-gbc.gbc  (TARGET_GBC, CGB flag 0x80: colour + DMG fallback)
#   make gen   -> regenerate build/gen/ only
#   make clean
#
# Generated sources (never edit them): build/gen/ from art/gen_art.py (tiles), GBDK png2asset,
# and tools/levels.py (levels/*.txt). Edit the generator or the maps and rebuild.
-include config.mk
GBDK   ?=
PYTHON ?= python3
NAME   ?= game
TITLE  ?= GAME

LCC       = $(GBDK)/bin/lcc
PNG2ASSET = $(GBDK)/bin/png2asset
GEN       = build/gen
OUT       = build/out
SRCS      = $(sort $(notdir $(wildcard src/*.c)))
GENSRCS   = tiles.c levels.c
LEVELS    = $(sort $(wildcard levels/*.txt))
HDRS      = $(wildcard src/*.h) $(GEN)/tiles.h $(GEN)/tile_ids.h $(GEN)/levels.h
CFLAGS    = -Isrc -I$(GEN)
# -Wl-m/-Wl-j: .map and .noi symbol files (the harness reads the debug block's address from .noi)
LDFLAGS   = -Wl-m -Wl-j -Wm-yS -Wm-yn"$(TITLE)"

.PHONY: all dmg gbc gen clean check-gbdk
all: dmg gbc
gen: $(GEN)/tiles.c $(GEN)/levels.c
dmg: $(OUT)/$(NAME)-dmg.gb
gbc: $(OUT)/$(NAME)-gbc.gbc

check-gbdk:
	@test -x "$(LCC)" || { echo "GBDK not found: pass GBDK=<dir with bin/lcc> (platforms/gameboy/kit setup installs it)" >&2; exit 4; }

$(GEN) build/dmg build/gbc $(OUT):
	mkdir -p $@

$(GEN)/tiles.png $(GEN)/tile_ids.h &: art/gen_art.py art/pix.py | $(GEN)
	$(PYTHON) art/gen_art.py $(GEN)

$(GEN)/tiles.c $(GEN)/tiles.h &: $(GEN)/tiles.png | check-gbdk
	$(PNG2ASSET) $(GEN)/tiles.png -map -tiles_only -keep_palette_order -noflip -keep_duplicate_tiles -no_palettes -o $(GEN)/tiles.c

$(GEN)/levels.c $(GEN)/levels.h $(GEN)/solutions.json &: tools/levels.py $(LEVELS) | $(GEN)
	$(PYTHON) tools/levels.py --out $(GEN) $(LEVELS)

build/dmg/%.o: src/%.c $(HDRS) | build/dmg check-gbdk
	$(LCC) $(CFLAGS) -DTARGET_DMG -c -o $@ $<
build/dmg/%.o: $(GEN)/%.c $(HDRS) | build/dmg check-gbdk
	$(LCC) $(CFLAGS) -DTARGET_DMG -c -o $@ $<
build/gbc/%.o: src/%.c $(HDRS) | build/gbc check-gbdk
	$(LCC) $(CFLAGS) -DTARGET_GBC -c -o $@ $<
build/gbc/%.o: $(GEN)/%.c $(HDRS) | build/gbc check-gbdk
	$(LCC) $(CFLAGS) -DTARGET_GBC -c -o $@ $<

$(OUT)/$(NAME)-dmg.gb: $(addprefix build/dmg/,$(SRCS:.c=.o) $(GENSRCS:.c=.o)) | $(OUT)
	$(LCC) $(LDFLAGS) -o build/dmg/$(NAME).gb $^
	cp build/dmg/$(NAME).gb $@

$(OUT)/$(NAME)-gbc.gbc: $(addprefix build/gbc/,$(SRCS:.c=.o) $(GENSRCS:.c=.o)) | $(OUT)
	$(LCC) $(LDFLAGS) -Wm-yc -o build/gbc/$(NAME).gbc $^
	cp build/gbc/$(NAME).gbc $@

clean:
	rm -rf build
