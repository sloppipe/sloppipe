#---------------------------------------------------------------------------------------------------
# PVSnesLib project Makefile (gametime SNES kit). Build through the kit, not by hand:
#   ./gametime build <game>      (platforms/snes/build.sh: pinned PVSnesLib, kit Python, header check)
# Every build regenerates res/ from assets/ (tools/make_assets.py), checks the VRAM/CGRAM/OAM/sound
# budgets (tools/budget.py), then compiles src/*.c with 816-tcc and links game.sfc.
#---------------------------------------------------------------------------------------------------
include game.mk

ifeq ($(strip $(PVSNESLIB_HOME)),)
$(error PVSNESLIB_HOME is not set: build with ./gametime build <game> (or platforms/snes/build.sh <game>))
endif

PYTHON ?= python3
SRC := src
CFLAGS += -I$(CURDIR)/include -I$(CURDIR)/res

include $(PVSNESLIB_HOME)/devkitsnes/snes_rules

.PHONY: all clean FORCE

all: $(ROMNAME).sfc

# Asset generation always runs; res/.stamp only changes when a generated file changed, so the
# objects below rebuild exactly when their inputs did.
res/.stamp: FORCE
	@$(PYTHON) -B tools/make_assets.py
	@$(PYTHON) -B tools/budget.py > res/budget.txt || { cat res/budget.txt; exit 1; }
	@tail -n 1 res/budget.txt

src/data.obj: res/.stamp
src/main.obj: res/.stamp $(wildcard include/*.h)

clean: cleanBuildRes cleanRom
	@rm -rf res src/*.obj src/*.ps src/*.asp $(ROMNAME).log

FORCE:
