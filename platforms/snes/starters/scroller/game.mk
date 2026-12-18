# ROM settings (read by the Makefile and by the kit's check_rom.py). `kit new` writes ROMTITLE from
# the game's slug: at most 21 characters, A-Z 0-9 space. LoROM FastROM (3.58 MHz ROM access: about a
# third more CPU per frame than SlowROM; header map mode $30), 256 KiB (8 banks of 32 KiB): raise
# ROMSIZE (log2 KiB) and ROMBANKS together if the game grows.
export ROMNAME := game
export FASTROM := 1
ROMTITLE := MEADOW DASH
ROMSIZE := 08
ROMBANKS := 8
