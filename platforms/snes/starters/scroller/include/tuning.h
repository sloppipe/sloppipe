// Feel and difficulty: the numbers to tune first. Speeds are in 1/16 pixel per frame (12.4 fixed
// point), times in game frames (60 per second on NTSC). Game logic counts game frames, not wall time.
#ifndef TUNING_H
#define TUNING_H

// running
#define RUN_ACCEL 2           // added to vx per frame while the d-pad is held
#define RUN_MAX 24            // 1.5 px/frame
#define DASH_MAX 36           // 2.25 px/frame while Y is held
#define RUN_FRICTION 3        // removed from vx per frame with no direction held

// jumping (B or A)
#define GRAVITY 5             // added to vy per frame
#define MAX_FALL 80           // terminal velocity, 5 px/frame
#define JUMP_VELOCITY 96      // vy set to -this on a jump: about 57 px high, 38 frames airborne
#define JUMP_CUT 32           // releasing the button early clamps upward vy to -this (short hop)
#define COYOTE_FRAMES 6       // a jump still works this many frames after running off a ledge
#define JUMP_BUFFER_FRAMES 6  // a press this many frames before landing still jumps
#define STOMP_BOUNCE 72       // vy after stomping a beetle

// getting hurt
#define START_LIVES 3
#define INVULN_FRAMES 90      // blinking after a hit or a fall; hazards ignore you meanwhile
#define KNOCK_FRAMES 18       // no control while knocked back
#define KNOCK_VX 28           // knockback speed away from the hazard
#define KNOCK_VY 56           // knockback hop
#define GAMEOVER_DELAY 50     // frames between the last hit and the GAME OVER screen

// beetles
#define BEETLE_STEP_EVERY 2   // move 1 px every N frames (0.5 px/frame)
#define SQUASH_FRAMES 30      // a stomped beetle stays flat this long

// scoring
#define SEED_POINTS 50
#define STOMP_POINTS 100
#define CLEAR_BONUS 1000
#define LIFE_BONUS 500        // per life left at the flag

// camera and parallax
#define CAMERA_LEAD 112       // player's screen x while the camera follows
#define PARALLAX_SHIFT 2      // backdrop scrolls at camera >> this (1/4 speed)
#define TITLE_PAN_EVERY 2     // title screen pans 1 px every N frames

#endif
