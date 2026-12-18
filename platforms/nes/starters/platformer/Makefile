# Native cc65 build for this game. Works on its own:
#   make CC65=/path/to/cc65 PYTHON=/path/to/python-with-Pillow     (NAME comes from config.mk)
# The kit calls exactly that (platforms/nes/kit build). All paths below are relative to this
# directory, so the ROM bytes do not depend on where the game lives.
#
#   make        -> build/out/$(NAME).nes   (iNES, mapper 0 NROM-256, 32 KiB PRG + 8 KiB CHR)
#   make gen    -> regenerate build/gen/ only (art, CHR, levels)
#   make clean
#
# Generated (never edit): build/gen/ from art/gen_art.py (tiles, palettes, title screen),
# tools/png2chr.py (CHR-ROM) and tools/levels.py (levels/*.txt). tools/budget.py checks the
# NES limits after linking and writes build/gen/budget.json; the build fails if one is broken.
-include config.mk
CC65   ?=
PYTHON ?= python3
NAME   ?= game

BIN     = $(CC65)/bin
GEN     = build/gen
OBJ     = build/obj
OUT     = build/out
CSRCS   = $(sort $(notdir $(wildcard src/*.c)))
GENCS   = art.c levels.c
LEVELS  = $(sort $(wildcard levels/*.txt))
HDRS    = $(wildcard src/*.h) $(GEN)/art.h $(GEN)/levels.h
OBJS    = $(OBJ)/crt0.o $(addprefix $(OBJ)/,$(CSRCS:.c=.o) $(GENCS:.c=.o))
CFLAGS  = -t nes --cpu 6502 -Oirs -I src -I $(GEN) -I $(CC65)/include

.PHONY: all gen clean check-cc65
all: $(OUT)/$(NAME).nes
gen: $(GEN)/chr.bin $(GEN)/art.c $(GEN)/levels.c

check-cc65:
	@test -x "$(BIN)/cc65" || { echo "cc65 not found: pass CC65=<dir with bin/cc65> (platforms/nes/kit setup builds it)" >&2; exit 4; }

$(GEN) $(OBJ) $(OUT):
	mkdir -p $@

$(GEN)/bg.png $(GEN)/spr.png $(GEN)/art.json $(GEN)/art.c $(GEN)/art.h &: art/gen_art.py art/pix.py | $(GEN)
	$(PYTHON) art/gen_art.py $(GEN)

$(GEN)/chr.bin $(GEN)/chr.json &: $(GEN)/bg.png $(GEN)/spr.png tools/png2chr.py
	$(PYTHON) tools/png2chr.py --bg $(GEN)/bg.png --spr $(GEN)/spr.png -o $(GEN)/chr.bin --json $(GEN)/chr.json

$(GEN)/levels.c $(GEN)/levels.h $(GEN)/levels.json &: tools/levels.py $(LEVELS) $(GEN)/art.json
	$(PYTHON) tools/levels.py --art $(GEN)/art.json --out $(GEN) $(LEVELS)

$(OBJ)/%.s: src/%.c $(HDRS) | $(OBJ) check-cc65
	$(BIN)/cc65 $(CFLAGS) -o $@ $<
$(OBJ)/%.s: $(GEN)/%.c $(HDRS) | $(OBJ) check-cc65
	$(BIN)/cc65 $(CFLAGS) -o $@ $<
$(OBJ)/%.o: $(OBJ)/%.s | check-cc65
	$(BIN)/ca65 -t nes -o $@ $<
$(OBJ)/crt0.o: src/crt0.s $(GEN)/chr.bin | $(OBJ) check-cc65
	$(BIN)/ca65 -t nes --bin-include-dir $(GEN) -o $@ $<

$(OUT)/$(NAME).nes: $(OBJS) cfg/nrom256.cfg tools/budget.py $(GEN)/levels.json $(GEN)/chr.json | $(OUT)
	$(BIN)/ld65 -C cfg/nrom256.cfg -m build/$(NAME).map -Ln build/$(NAME).labels -o build/$(NAME).nes $(OBJS) $(CC65)/lib/nes.lib
	$(PYTHON) tools/budget.py --rom build/$(NAME).nes --map build/$(NAME).map --art $(GEN)/art.json --levels $(GEN)/levels.json --chr $(GEN)/chr.json --out $(GEN)/budget.json
	cp build/$(NAME).nes $@

clean:
	rm -rf build
