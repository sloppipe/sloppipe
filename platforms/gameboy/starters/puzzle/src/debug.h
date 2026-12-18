/* Read-only debug block for the test harness.
 *
 * The harness finds `_dbg` in the linker's .noi symbol file and reads these bytes from WRAM. It
 * never writes. Field order and sizes must match tests/dbgfields.txt (SDCC packs structs with no
 * padding on the Game Boy). Keep the block small and update it once per game frame.
 */
#ifndef DEBUG_H
#define DEBUG_H
#include <stdint.h>

#define DBG_MAGIC "GBDBG001"

enum { SCENE_TITLE = 0, SCENE_PLAY = 1, SCENE_WIN = 2, SCENE_END = 3 };

typedef struct {
    char magic[8];
    uint16_t frame;       /* game frames since power-on (main loop iterations) */
    uint8_t scene;        /* SCENE_* */
    uint8_t level;        /* 1-based level number */
    uint8_t px, py;       /* gardener cell */
    uint8_t busy;         /* 1 while a move/bump animation runs; input is buffered */
    uint8_t facing;       /* 0 down, 1 up, 2 left, 3 right */
    uint16_t moves;       /* moves on this attempt (undo subtracts) */
    uint16_t pushes;
    uint16_t bumps;       /* refused moves: walking or pushing into something solid */
    uint16_t undos;
    uint16_t restarts;
    uint8_t pots_left;    /* pots not yet on a sun patch */
    uint8_t solved;       /* levels cleared this run */
    uint8_t cgb;          /* 1 when running with Game Boy Color features */
    uint8_t last_sfx;     /* SFX_* id of the last sound started */
    uint16_t sfx_count;   /* sounds started since power-on */
    uint16_t level_hash;  /* hash of the current level's map (proves which map is loaded) */
    uint16_t total_moves; /* moves over all cleared levels */
} dbg_t;

extern volatile dbg_t dbg;

void dbg_init(void);

#endif
