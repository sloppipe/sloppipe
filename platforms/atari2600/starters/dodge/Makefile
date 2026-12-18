# Native batari Basic build for this game. Works on its own:
#   make BB=/path/to/bB                (NAME comes from config.mk; needs python3 for the ROM check)
# The kit calls exactly that (platforms/atari2600/kit build). Everything runs inside build/bb/,
# so the ROM bytes do not depend on where the game lives.
#
#   make        -> build/out/$(NAME).bin   (4 KiB, NTSC; plus build/$(NAME).sym, .lst, budget.json)
#   make clean
#
# Pipeline (the same steps as bB's own 2600basic.sh, without its relocate/PXE extras):
#   preprocess < game.bas | 2600basic -i BB > bB.asm      (also writes includes.bB and
#   postprocess -i BB > game.asm                           2600basic_variable_redefs.h)
#   dasm game.asm -I BB/includes -f3 -l.lst -s.sym -o.bin
# then tools/romcheck.py checks size, vectors, free ROM and the RAM map, and fails the build
# if a 2600 limit is broken. Each step has a time limit: bB 1.8 loops forever on some input
# (for example division by a constant that is not a power of two).
-include config.mk
BB     ?=
PYTHON ?= python3
NAME   ?= game

SHELL       := /bin/bash
.SHELLFLAGS := -eo pipefail -c
OUT  = build/out
WORK = build/bb

.PHONY: all clean check-bb
all: $(OUT)/$(NAME).bin

check-bb:
	@test -x "$(BB)/2600basic" -a -x "$(BB)/dasm" || { echo "batari Basic not found: pass BB=<dir with 2600basic and dasm> (platforms/atari2600/kit setup installs it)" >&2; exit 4; }

$(OUT)/$(NAME).bin: src/game.bas tools/romcheck.py | check-bb
	rm -rf $(WORK) && mkdir -p $(WORK) $(OUT)
	cp src/game.bas $(WORK)/game.bas
	cd $(WORK) && timeout 30 "$(BB)/preprocess" < game.bas | timeout 30 "$(BB)/2600basic" -i "$(BB)" > bB.asm 2> bb.err || { cat bb.err >&2; echo "batari Basic failed or timed out (a loop on unsupported input: see the kit README gotchas)" >&2; exit 1; }
	@cat $(WORK)/bb.err >&2
	@! grep -qi "error" $(WORK)/bb.err || { echo "batari Basic reported an error (above)" >&2; exit 1; }
	cd $(WORK) && timeout 30 "$(BB)/postprocess" -i "$(BB)" > game.asm
	cd $(WORK) && timeout 60 "$(BB)/dasm" game.asm -I"$(BB)/includes" -f3 -lgame.lst -sgame.sym -ogame.bin > dasm.txt || { cat dasm.txt >&2; if grep -q -- "-[0-9]* bytes of ROM space left" dasm.txt; then echo "2600 limit broken: ROM overflow, the game does not fit in 4 KiB (see the negative count above)" >&2; else echo "DASM failed (undefined label or branch out of range; see above)" >&2; fi; exit 1; }
	@grep -i "bytes of ROM space left" $(WORK)/dasm.txt >&2 || true
	cp $(WORK)/game.sym build/$(NAME).sym
	cp $(WORK)/game.lst build/$(NAME).lst
	$(PYTHON) tools/romcheck.py --rom $(WORK)/game.bin --sym $(WORK)/game.sym --src $(WORK)/game.bas --dasm-log $(WORK)/dasm.txt --out build/budget.json
	cp $(WORK)/game.bin $@

clean:
	rm -rf build
