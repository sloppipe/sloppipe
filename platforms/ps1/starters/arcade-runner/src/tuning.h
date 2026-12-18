/* Prism Lanes tuning points. Times are game frames (one per game loop, ~60 per second on NTSC);
 * distances are world units along the road. Change these, rebuild, rerun the replays. */
#pragma once

#define SPEED          32     /* world units per game frame */
#define ROW_SPACING    960    /* world units between course rows (30 frames at SPEED 32) */
#define START_GAP      3072   /* distance before row 0 reaches the ship (96 frames) */
#define FINISH_GAP     640    /* distance after the last row to the finish line */
#define Z_FAR          6400   /* draw distance */
#define SHIELDS        3      /* hits allowed before game over */
#define INVULN_FRAMES  50     /* after a hit, barriers pass through the ship */
#define RESULT_LOCK    40     /* frames before the result screen accepts a retry */
#define GEM_POINTS     100
#define SHIELD_BONUS   250    /* per shield left at the finish */
#define LANE_SLIDE     4      /* ship x approaches its lane by 1/LANE_SLIDE per frame */
