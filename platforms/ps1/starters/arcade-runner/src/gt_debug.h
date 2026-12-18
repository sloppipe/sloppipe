/* Read-only test observation block. The harness finds the 8-byte magic in main RAM and reads the
 * u16 fields in this order; the names are listed in tests/dbgfields.txt (keep them in sync).
 * The game only ever writes it; nothing in the game reads it back. */
#pragma once
#include <stdint.h>

enum {
    DBG_SCENE, DBG_PAUSED, DBG_LANE, DBG_GEMS, DBG_SHIELDS, DBG_SCORE, DBG_RESOLVED, DBG_ROWS,
    DBG_HITS, DBG_BUMPS, DBG_SFX_LAST, DBG_SFX_COUNT, DBG_ATTEMPTS, DBG_FRAMES, DBG_CLEARS,
    DBG_OVERS, DBG_INVULN, DBG_COURSE_HASH, DBG_GEMS_TOTAL, DBG_LAG, DBG_BEST, DBG_COUNT
};

enum { SCENE_BOOT, SCENE_TITLE, SCENE_PLAY, SCENE_OVER, SCENE_CLEAR };

typedef struct {
    char magic[8];
    uint16_t f[DBG_COUNT];
} GtDebug;

extern volatile GtDebug gt_debug;
