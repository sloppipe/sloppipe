# Prism Lanes (PS1, PSn00bSDK 0.24). Normally driven by `./gametime build <game>`, which passes
# SDK (the PSn00bSDK prefix) and PY (the kit's Python with Pillow). Direct use:
#   make SDK=/path/to/PSn00bSDK-0.24-Linux PY=python3
# Output: build/<slug>.exe (PS-X EXE) and build/<slug>.elf. Generated sources: build/gen/.
include game.mk
SDK ?= $(error SDK is not set: run through ./gametime build, or pass SDK=<PSn00bSDK prefix>)
PY ?= python3
CC := $(SDK)/bin/mipsel-none-elf-gcc
NM := $(SDK)/bin/mipsel-none-elf-nm
ELF2X := $(SDK)/bin/elf2x
LIBDIR := $(SDK)/lib/libpsn00b/release
B := build
GEN := $(B)/gen

CFLAGS := -g -Wa,--strip-local-absolute -ffreestanding -fno-builtin -nostdlib -fdata-sections \
  -ffunction-sections -fsigned-char -fno-strict-overflow -fno-strict-aliasing -msoft-float -march=r3000 -mtune=r3000 \
  -mabi=32 -mno-mt -mno-llsc -O2 -G8 -fno-pic -mno-abicalls -mgpopt -mno-extern-sdata \
  -DPSN00BSDK=1 -DNDEBUG=1 -Wall -Wno-unused-function \
  -I$(SDK)/include/libpsn00b -Isrc -I$(GEN) -DGAME_TITLE='"$(TITLE)"'
LIBS := psxgpu psxgte psxspu psxcd psxsio psxetc psxapi c
LDFLAGS := -nostdlib -Wl,-gc-sections -G8 -static -T$(SDK)/lib/libpsn00b/ldscripts/exe.ld \
  -Wl,--build-id=none
GENH := $(GEN)/sprites.h $(GEN)/sfx.h $(GEN)/course.h

.PHONY: all clean gen
all: $(B)/$(SLUG).exe

gen: $(GENH)

$(GEN)/sprites.h: art/sprites.txt tools/sprites2tim.py
	$(PY) -I tools/sprites2tim.py art/sprites.txt $(GEN)
$(GEN)/sfx.h: audio/sfx.txt tools/sfx2adpcm.py
	$(PY) -I tools/sfx2adpcm.py audio/sfx.txt $(GEN)
$(GEN)/course.h: levels/course.txt tools/course2h.py
	$(PY) -I tools/course2h.py levels/course.txt $(GEN)

$(B)/main.o: src/main.c src/*.h $(GENH) game.mk
	@mkdir -p $(B)
	$(CC) $(CFLAGS) -c $< -o $@

$(B)/$(SLUG).elf: $(B)/main.o
	$(CC) $(LDFLAGS) $^ -o $@ -Wl,--start-group $(foreach l,$(LIBS),$(LIBDIR)/lib$(l)_exe_gprel.a) -lgcc -Wl,--end-group
	$(NM) -f posix -l -n $@ > $(B)/$(SLUG).map

$(B)/$(SLUG).exe: $(B)/$(SLUG).elf
	$(ELF2X) -q $< $@

clean:
	rm -rf $(B)
