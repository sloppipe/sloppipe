#ifndef DEBUG_H
#define DEBUG_H

#include <genesis.h>

/* Read-only observation block the test harness finds in work RAM by its 8-byte magic.
   The magic and field order must match tests/dbgfields.txt. Nothing in the game reads these back:
   replays press buttons like a player and only observe. Add fields at the end as the game grows. */
#define DBG_MAGIC    "DEBUGBLK"
#define DBG_FRAME    0   /* frames since boot */
#define DBG_PAD      1   /* buttons held (SGDK BUTTON_* bits) */
#define DBG_SCENE    2   /* SCN_* in main.c */
#define DBG_PRESSES  3   /* A presses in the play scene */
#define DBG_SONG     4   /* audio_current_song() (255 = none) */
#define DBG_NFIELDS  5

typedef struct {
    char magic[8];
    u16 fields[DBG_NFIELDS];
} DebugBlock;

extern volatile DebugBlock g_dbg;

void DBG_init(void);
#define DBG_set(i, v) (g_dbg.fields[(i)] = (u16)(v))

#endif
