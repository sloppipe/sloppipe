#include "genesis.h"

/* ROM header (derived from SGDK 2.11 src/boot/rom_head.c). new_game.sh sets the title; keep it equal
   to TITLE= in game.conf (check_rom.py checks it). Every string is space-padded to its full width.
   The checksum is fixed by the kit's check_rom.py --fix (build.sh runs it). No save RAM. */
__attribute__((externally_visible))
const ROMHeader rom_header = {
    "SEGA MEGA DRIVE ",
    "(C)HOMEBREW 2026",
    "NEW GAME                                        ",
    "NEW GAME                                        ",
    "GM 00000000-00",
    0x000,
    "J6              ",
    0x00000000,
    0x000FFFFF,
    0x00FF0000,
    0x00FFFFFF,
    "  ",
    0x2020,
    0x20202020,
    0x20202020,
    "            ",
    "ORIGINAL HOMEBREW GAME                  ",
    "JUE             "
};
