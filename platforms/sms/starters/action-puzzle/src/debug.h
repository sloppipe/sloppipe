/* Read-only debug block for the test harness.
 *
 * The harness finds `_dbg` in the linker's .noi symbol file and reads these bytes from work RAM
 * (0xC000-0xDFFF). It never writes. Field order and sizes must match tests/dbgfields.txt (SDCC
 * packs structs with no padding on the Z80). The game rewrites the block once per game frame.
 */
#ifndef DEBUG_H
#define DEBUG_H
#include <stdint.h>

#define DBG_MAGIC "SMSDBG01"

enum { SCENE_TITLE = 0, SCENE_PLAY = 1, SCENE_FAIL = 2, SCENE_CLEAR = 3, SCENE_END = 4 };
enum { FAIL_NONE = 0, FAIL_CAUGHT = 1, FAIL_TIME = 2 };

typedef struct {
    char magic[8];
    uint16_t frame;       /* game frames since power-on (main loop iterations) */
    uint8_t scene;        /* SCENE_* */
    uint8_t level;        /* 1-based level number */
    uint8_t px, py;       /* lamplighter cell (the target cell while a step is under way) */
    uint8_t busy;         /* frames left in the current step / push / bump */
    uint8_t facing;       /* 0 down, 1 up, 2 left, 3 right */
    uint8_t orbs_left;    /* orbs not yet in a lantern */
    uint8_t placed;       /* orbs put in lanterns on this attempt */
    uint8_t m1x, m1y;     /* first moth cell (255 when the level has none) */
    uint8_t m1dir;        /* first moth heading: 0 right, 1 left, 2 down, 3 up */
    uint8_t m2x, m2y;     /* second moth cell (255 when none) */
    uint8_t time_left;    /* seconds */
    uint16_t score;
    uint16_t steps;       /* steps walked this run */
    uint16_t pushes;      /* orb pushes this run */
    uint16_t bumps;       /* refused moves: into a wall, a lantern, or a push that is blocked */
    uint8_t retries;      /* retries after a fail */
    uint8_t restarts;     /* button-2 restarts */
    uint8_t fails;        /* times caught or out of time */
    uint8_t fail_reason;  /* FAIL_* of the last fail */
    uint8_t cleared;      /* levels cleared this run */
    uint8_t last_sfx;     /* SFX_* id of the last sound started */
    uint16_t sfx_count;   /* sounds started since power-on */
    uint16_t level_hash;  /* hash of the current level's map (proves which map is loaded) */
    uint8_t target;       /* 1 Master System build, 2 Game Gear build */
    uint16_t bonus;       /* time bonus of the last clear */
    uint8_t reward;       /* clear scene: 0 lanterns pulsing, 1 counting the bonus, 2 waiting for button 1 */
    uint8_t pal_step;     /* step of the lantern palette pulse now on screen */
} dbg_t;

extern volatile dbg_t dbg;

#endif
