# Native GBDK-2020 build for this game, two targets from one source. Works on its own:
#   make GBDK=/path/to/gbdk PYTHON=/path/to/python-with-Pillow   (NAME comes from config.mk)
# The kit calls exactly that (platforms/sms/kit build). All paths below are relative to this
# directory, so the ROM bytes do not depend on where the game lives.
#
#   make sms   -> build/out/$(NAME).sms   (Master System: -mz80:sms, TARGET_SMS, 6-bit palette)
#   make gg    -> build/out/$(NAME).gg    (Game Gear: -mz80:gg, TARGET_GG, 12-bit palette)
#   make gen   -> regenerate build/gen/ and build/<target>/palette.* only
#   make clean
#
# Generated sources (never edit them): build/gen/ from art/gen_art.py (tile sheets),
# tools/tiles.py (4bpp tile data) and tools/levels.py (levels/*.txt); build/<target>/palette.*
# from art/palette.txt. Edit the generators, the palette or the maps and rebuild.
# After linking, tools/budget.py checks ROM, RAM, tiles, palette and sprites per scanline.
-include config.mk
GBDK   ?=
PYTHON ?= python3
NAME   ?= game

LCC    = $(GBDK)/bin/lcc
GEN    = build/gen
OUT    = build/out
SRCS   = $(sort $(notdir $(wildcard src/*.c)))
LEVELS = $(sort $(wildcard levels/*.txt))
HDRS   = $(wildcard src/*.h) $(GEN)/tiles.h $(GEN)/levels.h
CFLAGS = -Isrc -I$(GEN)
# -Wl-m/-Wl-j: .map and .noi symbol files (the harness reads _dbg and _shadow_OAM from .noi)
LDFLAGS = -Wl-m -Wl-j

.PHONY: all sms gg gen clean check-gbdk
all: sms gg
gen: $(GEN)/tiles.c $(GEN)/levels.c build/sms/palette.c build/gg/palette.c
sms: $(OUT)/$(NAME).sms
gg: $(OUT)/$(NAME).gg

check-gbdk:
	@test -x "$(LCC)" || { echo "GBDK not found: pass GBDK=<dir with bin/lcc> (platforms/sms/kit setup installs it)" >&2; exit 4; }

$(GEN) $(OUT):
	mkdir -p $@

$(GEN)/bg.png $(GEN)/spr.png $(GEN)/art.json &: art/gen_art.py art/pix.py art/palette.txt | $(GEN)
	$(PYTHON) art/gen_art.py $(GEN)

$(GEN)/tiles.c $(GEN)/tiles.h $(GEN)/tiles.json &: $(GEN)/art.json $(GEN)/bg.png $(GEN)/spr.png tools/tiles.py
	$(PYTHON) tools/tiles.py tiles --gen $(GEN)

$(GEN)/levels.c $(GEN)/levels.h $(GEN)/levels.json &: tools/levels.py $(LEVELS) | $(GEN)
	$(PYTHON) tools/levels.py --out $(GEN) $(LEVELS)

build/%/palette.c build/%/palette.h build/%/palette.json: art/palette.txt tools/tiles.py $(GEN)/art.json
	$(PYTHON) tools/tiles.py palette --gen $(GEN) --target $* --out build/$*

# $(1) = sms|gg, $(2) = SMS|GG
define target_rules
build/$(1)/%.o: src/%.c $$(HDRS) build/$(1)/palette.h | check-gbdk
	$$(LCC) -mz80:$(1) $$(CFLAGS) -Ibuild/$(1) -DTARGET_$(2) -c -o $$@ $$<
build/$(1)/%.o: $$(GEN)/%.c $$(HDRS) build/$(1)/palette.h | check-gbdk
	$$(LCC) -mz80:$(1) $$(CFLAGS) -Ibuild/$(1) -DTARGET_$(2) -c -o $$@ $$<
build/$(1)/palette.o: build/$(1)/palette.c build/$(1)/palette.h | check-gbdk
	$$(LCC) -mz80:$(1) -Ibuild/$(1) -c -o $$@ $$<
$$(OUT)/$$(NAME).$(1): $$(addprefix build/$(1)/,$$(SRCS:.c=.o) tiles.o levels.o palette.o) $$(GEN)/levels.json tools/budget.py | $$(OUT)
	$$(LCC) -mz80:$(1) $$(LDFLAGS) -o build/$(1)/$$(NAME).$(1) $$(filter %.o,$$^)
	$$(PYTHON) tools/budget.py --target $(1) --map build/$(1)/$$(NAME).map --gen $$(GEN) --out build/$(1)/budget.json
	cp build/$(1)/$$(NAME).$(1) $$@
endef
$(eval $(call target_rules,sms,SMS))
$(eval $(call target_rules,gg,GG))

clean:
	rm -rf build
