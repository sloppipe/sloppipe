// Read-only debug block for the kit's headless harness. The harness finds the 8-byte magic
// "GTSNESDB" in work RAM and reads the u16 fields that follow, in the order listed in
// tests/dbgfields.txt. The game only writes it (once per frame, in publish()); nothing ever reads it
// back, and the harness never writes to emulated memory. Keep this enum and tests/dbgfields.txt in
// the same order.
#ifndef GT_DEBUG_H
#define GT_DEBUG_H

enum gt_field
{
    GT_SCENE, GT_FRAME, GT_CAM_X, GT_PLAYER_X, GT_PLAYER_Y, GT_ON_GROUND, GT_FACING, GT_VX, GT_VY,
    GT_LIVES, GT_SCORE, GT_SEEDS, GT_SEEDS_TOTAL, GT_HITS_TAKEN, GT_FALLS, GT_INVULN, GT_KNOCK,
    GT_JUMPS, GT_STOMPS, GT_BEETLES_ALIVE, GT_CLEARS, GT_GAMES_STARTED, GT_HISCORE, GT_DYING,
    GT_SFX_COUNT, GT_LAST_SFX, GT_LAG, GT_BG2_X, GT_CPU_LINES, GT_CPU_PEAK,
    GT_BEETLE_DX,
    GT_FIELD_COUNT
};

#define SCENE_BOOT 0
#define SCENE_TITLE 1
#define SCENE_PLAY 2
#define SCENE_CLEAR 3
#define SCENE_GAMEOVER 4

#endif
