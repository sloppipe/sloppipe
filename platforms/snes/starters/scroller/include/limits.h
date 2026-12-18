// Object limits and OAM slot plan. tools/budget.py reads these #defines (keep them plain numbers)
// and checks: every slot fits in the 128 OAM entries, level.txt does not exceed the caps, and no
// scanline can carry more than 32 sprites.
#ifndef LIMITS_H
#define LIMITS_H

#define MAX_SEEDS 32
#define MAX_BEETLES 8
#define MAX_SPARKLES 4

// Fixed slots, then a dynamic pool filled each frame with whatever is on screen
// (sparkles, beetles, seeds) in that order.
#define OAM_PLAYER 0
#define OAM_FLAG 1            // flag (top) + pole (bottom): 2 entries
#define OAM_FIRST_DYNAMIC 3
#define OAM_DYNAMIC_MAX 44    // MAX_SPARKLES + MAX_BEETLES + MAX_SEEDS
#define OAM_USED 47           // OAM_FIRST_DYNAMIC + OAM_DYNAMIC_MAX

#endif
