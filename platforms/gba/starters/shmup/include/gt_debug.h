// Read-only debug block for the kit's headless harness. The harness finds the 8-byte magic in work
// RAM and reads the u16 fields that follow, in the order listed in tests/dbgfields.txt. The game
// only writes it (once per frame, in publish()); nothing ever reads it back, and the harness never
// writes to emulated memory. Keep this enum and tests/dbgfields.txt in the same order.
#ifndef GT_DEBUG_H
#define GT_DEBUG_H

#include <cstdint>

namespace gt
{
    enum field : int
    {
        SCENE, FRAME, WAVE, WAVE_CLEARS, LIVES, SCORE, PLAYER_X, PLAYER_Y, INVULN, ROLLING,
        SHOTS_FIRED, KILLS, HITS_TAKEN, DODGES, ENEMIES_ALIVE, ENEMY_SHOTS, NEAR, GAMES_STARTED,
        HISCORE, DYING, BANNER,
        FIELD_COUNT
    };

    enum scene_id : uint16_t { SCENE_BOOT = 0, SCENE_TITLE = 1, SCENE_PLAY = 2, SCENE_GAMEOVER = 3 };

    struct debug_block
    {
        char magic[8];
        uint16_t f[FIELD_COUNT];
    };

    extern volatile debug_block dbg;

    inline void set(field i, int v)
    {
        dbg.f[i] = uint16_t(v < 0 ? 0 : (v > 65535 ? 65535 : v));
    }
}

#endif
