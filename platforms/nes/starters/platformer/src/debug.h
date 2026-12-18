/* Read-only debug block for the test harness.
 *
 * The harness finds `_dbg` in the linker's label file (build/<name>.labels, ld65 -Ln) and checks
 * the magic, then reads these bytes from CPU RAM after each emulated frame. It never writes.
 * Field order and sizes must match tests/dbgfields.txt (cc65 packs structs with no padding;
 * int is 16-bit little-endian). The game updates the block once per game frame (end of loop).
 */
#ifndef DEBUG_H
#define DEBUG_H

#define DBG_MAGIC "NESDBG01"

enum { SCENE_TITLE = 0, SCENE_PLAY = 1, SCENE_DEAD = 2, SCENE_CLEAR = 3, SCENE_END = 4 };
enum { CAUSE_NONE = 0, CAUSE_THORNS = 1, CAUSE_BEETLE = 2, CAUSE_PIT = 3 };

typedef struct {
    char magic[8];
    unsigned int frame;        /* game frames since power-on (main loop iterations) */
    unsigned char scene;       /* SCENE_* (published only after the scene's screen is drawn) */
    unsigned char level;       /* 1-based */
    unsigned char px, py;      /* hero sprite top-left, pixels */
    signed char vx, vy;        /* hero velocity, 1/16 px per frame */
    unsigned char ground;      /* 1 while standing on something solid */
    unsigned char coyote;      /* coyote frames left (jump still allowed after leaving a ledge) */
    unsigned char deaths;      /* this game */
    unsigned char restarts;    /* SELECT level restarts this game */
    unsigned char spawns;      /* respawns after a death, this game */
    unsigned char cleared;     /* levels cleared this game */
    unsigned char cause;       /* CAUSE_* of the last death */
    unsigned char last_sfx;    /* SFX_* id of the last sound started */
    unsigned int sfx_count;    /* sounds started since power-on */
    unsigned int level_hash;   /* hash of the loaded level (tools/levels.py), proves which map is in ROM */
    unsigned int jumps;        /* jumps this game */
    unsigned int seconds;      /* play time this game, whole seconds of game frames */
    unsigned char bx, by;      /* first beetle (0,0 if the level has none) */
    unsigned char bdir;        /* first beetle: 1 right, 0 left */
    unsigned char sprites;     /* hardware sprites drawn this frame */
    unsigned char games;       /* games started since power-on */
} dbg_t;

extern dbg_t dbg;

void dbg_init(void);

#endif
