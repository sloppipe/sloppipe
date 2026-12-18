/*---------------------------------------------------------------------------------
    Meadow Dash: a side-scrolling mini level for the gametime SNES kit (PVSnesLib).

    Sprig runs and jumps through a 1024-px meadow at dusk: seeds to collect, thorns and beetles
    that cost a life (with knockback and a blink), a pit, one-way planks, a flag at the end.
    Mode 1: BG1 = level (16x16 tiles, whole level resident in a 64x32 map), BG2 = parallax
    backdrop at 1/4 camera speed, BG3 = HUD text (high priority). Sprites 16x16.
    Sound: short BRR effects streamed to the SPC700 through PVSnesLib (spcPlaySound).
    The harness reads `gtdbg` (include/gt_debug.h) and never writes to it.
---------------------------------------------------------------------------------*/
#include <snes.h>

#include "layout.h"
#include "sfx_load.h"
#include "limits.h"
#include "tuning.h"
#include "gt_debug.h"
#include "game_title.h"

extern char spr_tiles, spr_tiles_end, spr_pal;
extern char bg1_tiles, bg1_tiles_end, bg1_pal;
extern char bg2_tiles, bg2_tiles_end, bg2_pal, bg2_map, bg2_map_end;
extern char font_tiles, font_tiles_end, hud_pal;
extern char level_map, level_col, seeds_bin, beetles_bin;

// ------------------------------------------------------------------ state
u16 gtdbg[4 + GT_FIELD_COUNT];   // "GTSNESDB" + fields (read-only for the harness)

u8 colmap[LEVEL_W * LEVEL_H];    // collision, copied from ROM
u16 hud[32 * 32];                // BG3 tilemap buffer; changed rows are DMA'd in vblank
u8 hud_lo, hud_hi;               // dirty row range (hud_lo > hud_hi: nothing to copy)
brrsamples sounds[SFX_COUNT];

u16 scene, frame, frames_total;
u16 pad, prevpad, pressed;
u16 cam_x, title_cam;

u16 px, py;                      // player position, 12.4 fixed point (top-left of the 16x16 sprite)
s16 vx, vy;
u16 x, y;                        // player position in pixels (px >> 4)
u8 facing, on_ground, coyote, jump_buf, knock, dying;
u16 invuln, safe_x, safe_y;
u16 lives, score, hiscore, seeds, hits_taken, falls, jumps, stomps, clears, games_started;
u16 sfx_count, last_sfx;
u8 anim;
u16 dyn_slot, dyn_prev;          // dynamic OAM slots: filled in order each frame, leftovers hidden
u16 seed_lo;                     // first seed (sorted by x) that can be on screen
u16 line_start, cpu_lines, cpu_peak;   // scanlines of CPU work per frame (262 per frame; vblank NMI at 225)

u16 seed_x[MAX_SEEDS], seed_y[MAX_SEEDS];
u8 seed_got[MAX_SEEDS];
u16 bx[MAX_BEETLES], by[MAX_BEETLES];
u8 bdir[MAX_BEETLES], bstate[MAX_BEETLES], btimer[MAX_BEETLES];   // bstate 0 gone, 1 walking, 2 squashed
u16 beetles_alive;
u16 spk_x[MAX_SPARKLES], spk_y[MAX_SPARKLES];
u8 spk_t[MAX_SPARKLES];

// ------------------------------------------------------------------ debug block
// Distance from the player to the nearest walking beetle, either side (replays time stomps with it).
u16 beetle_dx(void)
{
    u16 i, d, best = 0xFFFF;
    for (i = 0; i < BEETLE_COUNT; i++)
        if (bstate[i] == 1)
        {
            d = bx[i] > x ? bx[i] - x : x - bx[i];
            if (d < best)
                best = d;
        }
    return best;
}

void dbg_init(void)
{
    u8 *m = (u8 *)gtdbg;
    m[0] = 'G'; m[1] = 'T'; m[2] = 'S'; m[3] = 'N'; m[4] = 'E'; m[5] = 'S'; m[6] = 'D'; m[7] = 'B';
}

void publish(void)
{
    u16 *f = gtdbg + 4;
    f[GT_SCENE] = scene;
    f[GT_FRAME] = frame;
    f[GT_CAM_X] = cam_x;
    f[GT_PLAYER_X] = x;
    f[GT_PLAYER_Y] = y;
    f[GT_ON_GROUND] = on_ground;
    f[GT_FACING] = facing;
    f[GT_VX] = (u16)vx;
    f[GT_VY] = (u16)vy;
    f[GT_LIVES] = lives;
    f[GT_SCORE] = score;
    f[GT_SEEDS] = seeds;
    f[GT_SEEDS_TOTAL] = SEED_COUNT;
    f[GT_HITS_TAKEN] = hits_taken;
    f[GT_FALLS] = falls;
    f[GT_INVULN] = invuln;
    f[GT_KNOCK] = knock;
    f[GT_JUMPS] = jumps;
    f[GT_STOMPS] = stomps;
    f[GT_BEETLES_ALIVE] = beetles_alive;
    f[GT_CLEARS] = clears;
    f[GT_GAMES_STARTED] = games_started;
    f[GT_HISCORE] = hiscore;
    f[GT_DYING] = dying;
    f[GT_SFX_COUNT] = sfx_count;
    f[GT_LAST_SFX] = last_sfx;
    f[GT_LAG] = lag_frame_counter;
    f[GT_BG2_X] = cam_x >> PARALLAX_SHIFT;
    f[GT_CPU_LINES] = cpu_lines;
    f[GT_CPU_PEAK] = cpu_peak;
    f[GT_BEETLE_DX] = beetle_dx();
}

// PPU vertical counter: latch with $2137, reset the read flip-flop with $213F, read $213D twice.
u16 vline(void)
{
    u16 lo, hi;
    lo = *(vuint8 *)0x2137;
    lo = *(vuint8 *)0x213F;
    lo = *(vuint8 *)0x213D;
    hi = *(vuint8 *)0x213D & 1;
    return lo | (hi << 8);
}

// ------------------------------------------------------------------ sound
void sfx(u8 id)
{
    spcPlaySound(id);
    sfx_count++;
    last_sfx = id;
}

// ------------------------------------------------------------------ HUD (BG3 text)
void hud_mark(u8 y0, u8 y1)
{
    if (y0 < hud_lo)
        hud_lo = y0;
    if (y1 > hud_hi)
        hud_hi = y1;
}

void hud_clear(u8 y0, u8 y1)
{
    u16 i;
    for (i = (u16)y0 << 5; i < ((u16)(y1 + 1) << 5); i++)
        hud[i] = 0;
    hud_mark(y0, y1);
}

void hud_text(u8 col, u8 row, char *s, u8 pal)
{
    u16 *p = hud + ((u16)row << 5) + col;
    u16 attr = BG_TIL_PRIO | ((u16)pal << 10);
    while (*s)
    {
        *p = (u16)(*s - 32) | attr;
        p++;
        s++;
    }
    hud_mark(row, row);
}

void hud_center(u8 row, char *s, u8 pal)
{
    u8 n = 0;
    while (s[n])
        n++;
    hud_text((32 - n) >> 1, row, s, pal);
}

u16 pow10[5] = {10000, 1000, 100, 10, 1};

void hud_num(u8 col, u8 row, u16 v, u8 digits, u8 pal)
{
    // repeated subtraction: the 65816 has no divide instruction and this runs on game events
    char buf[6];
    u8 i, n = 0;
    for (i = 5 - digits; i < 5; i++)
    {
        char d = '0';
        while (v >= pow10[i])
        {
            v -= pow10[i];
            d++;
        }
        buf[n++] = d;
    }
    buf[n] = 0;
    hud_text(col, row, buf, pal);
}

// Status line: labels once per run, then only the number that changed.
void hud_score(void) { hud_num(7, 1, score, 5, 1); }
void hud_seeds(void) { hud_num(20, 1, seeds, 2, 1); }
void hud_lives(void) { hud_num(28, 1, lives, 1, 1); }

void hud_status(void)
{
    hud_text(1, 1, "SCORE", 0);
    hud_text(14, 1, "SEEDS", 0);
    hud_text(22, 1, "/", 0);
    hud_num(23, 1, SEED_COUNT, 2, 0);
    hud_text(27, 1, "x", 0);
    hud_score();
    hud_seeds();
    hud_lives();
}

// ------------------------------------------------------------------ level + collision
u8 col_at(u16 cx, u16 cy)
{
    if (cx >= LEVEL_PX_W)
        return COL_SOLID;          // level edges (a negative x wraps to a large u16 too)
    if (cy >= LEVEL_H * 16)
        return COL_EMPTY;          // below the level: the pit
    return colmap[((cy >> 4) << 6) + (cx >> 4)];
}

u8 floor_at(u16 cx, u16 cy)       // something to stand on at pixel (cx, cy)
{
    u8 c = col_at(cx, cy);
    return c == COL_SOLID || c == COL_ONEWAY;
}

void reset_level(void)
{
    u16 i;
    u16 *s = (u16 *)&seeds_bin;
    u16 *b = (u16 *)&beetles_bin;
    u8 *c = (u8 *)&level_col;
    for (i = 0; i < LEVEL_W * LEVEL_H; i++)
        colmap[i] = c[i];
    for (i = 0; i < SEED_COUNT; i++)
    {
        seed_x[i] = s[i << 1];
        seed_y[i] = s[(i << 1) + 1];
        seed_got[i] = 0;
    }
    beetles_alive = 0;
    for (i = 0; i < BEETLE_COUNT; i++)
    {
        bx[i] = b[i << 1];
        by[i] = b[(i << 1) + 1];
        bdir[i] = 1;
        bstate[i] = 1;
        btimer[i] = 0;
        beetles_alive++;
    }
    for (i = 0; i < MAX_SPARKLES; i++)
        spk_t[i] = 0;
    px = PLAYER_START_X << 4;
    py = PLAYER_START_Y << 4;
    x = PLAYER_START_X;
    y = PLAYER_START_Y;
    vx = 0;
    vy = 0;
    facing = 0;
    on_ground = 1;
    coyote = 0;
    jump_buf = 0;
    knock = 0;
    invuln = 0;
    dying = 0;
    safe_x = x;
    safe_y = y;
    cam_x = 0;
    seed_lo = 0;
}

void sparkle(u16 sx, u16 sy)
{
    u8 i;
    for (i = 0; i < MAX_SPARKLES; i++)
        if (spk_t[i] == 0)
        {
            spk_x[i] = sx;
            spk_y[i] = sy;
            spk_t[i] = 16;
            return;
        }
}

// ------------------------------------------------------------------ player
void hurt(u8 from_right)
{
    if (invuln || dying)
        return;
    hits_taken++;
    lives--;
    invuln = INVULN_FRAMES;
    knock = KNOCK_FRAMES;
    vx = from_right ? -KNOCK_VX : KNOCK_VX;
    vy = -KNOCK_VY;
    sfx(SFX_HURT);
    if (lives == 0)
        dying = GAMEOVER_DELAY;
    hud_lives();
}

void move_player(void)
{
    u16 nx, ny, left, right, top, feet, oldfeet;
    s16 maxv;

    // horizontal input (none while knocked back or dying)
    if (knock == 0 && dying == 0)
    {
        maxv = (pad & KEY_Y) ? DASH_MAX : RUN_MAX;
        if (pad & KEY_RIGHT)
        {
            facing = 0;
            if (vx < maxv)
                vx += RUN_ACCEL;
            else if (vx > maxv)
                vx -= RUN_FRICTION;
        }
        else if (pad & KEY_LEFT)
        {
            facing = 1;
            if (vx > -maxv)
                vx -= RUN_ACCEL;
            else if (vx < -maxv)
                vx += RUN_FRICTION;
        }
        else if (vx > 0)
            vx = vx > RUN_FRICTION ? vx - RUN_FRICTION : 0;
        else if (vx < 0)
            vx = vx < -RUN_FRICTION ? vx + RUN_FRICTION : 0;

        // jump: buffered press + coyote time; releasing early cuts the jump short
        if (pressed & (KEY_B | KEY_A))
            jump_buf = JUMP_BUFFER_FRAMES;
        if (jump_buf && coyote)
        {
            vy = -JUMP_VELOCITY;
            jump_buf = 0;
            coyote = 0;
            jumps++;
            sfx(SFX_JUMP);
        }
        if (!(pad & (KEY_B | KEY_A)) && vy < -JUMP_CUT)
            vy = -JUMP_CUT;
    }
    if (jump_buf)
        jump_buf--;
    if (knock)
        knock--;

    vy += GRAVITY;
    if (vy > MAX_FALL)
        vy = MAX_FALL;

    // move x, stop at solid cells (planks and thorns never block sideways)
    if (vx < 0 && px < (u16)(-vx))
        nx = 0;
    else
        nx = px + vx;
    x = nx >> 4;
    top = y + 3;
    feet = y + 15;
    if (vx > 0)
    {
        right = x + 12;
        if (col_at(right, top) == COL_SOLID || col_at(right, feet) == COL_SOLID)
        {
            x = ((right >> 4) << 4) - 13;
            nx = x << 4;
            vx = 0;
        }
    }
    else if (vx < 0)
    {
        left = x + 3;
        if (col_at(left, top) == COL_SOLID || col_at(left, feet) == COL_SOLID)
        {
            x = (((left >> 4) + 1) << 4) - 3;
            nx = x << 4;
            vx = 0;
        }
    }
    px = nx;
    left = x + 3;
    right = x + 12;

    // move y: land on solid cells, and on planks only when falling onto them from above
    oldfeet = y + 15;
    ny = py + vy;
    if (vy < 0 && ny > py)
        ny = 0;                    // never wrap above the top
    y = ny >> 4;
    if (y < 8)
    {
        y = 8;
        ny = y << 4;
        vy = 0;
    }
    if (vy > 0)
    {
        feet = y + 15;
        if (col_at(left, feet) == COL_SOLID || col_at(right, feet) == COL_SOLID ||
            ((col_at(left, feet) == COL_ONEWAY || col_at(right, feet) == COL_ONEWAY) &&
             (oldfeet >> 4) < (feet >> 4)))
        {
            y = ((feet >> 4) << 4) - 16;
            ny = y << 4;
            vy = 0;
        }
    }
    else if (vy < 0)
    {
        top = y + 3;
        if (col_at(left, top) == COL_SOLID || col_at(right, top) == COL_SOLID)
        {
            y = (((top >> 4) + 1) << 4) - 3;
            ny = y << 4;
            vy = 0;
        }
    }
    py = ny;

    on_ground = vy >= 0 && ((y + 16) & 15) == 0 && (floor_at(left, y + 16) || floor_at(right, y + 16));
    if (on_ground)
    {
        coyote = COYOTE_FRAMES;
        if (col_at(left, y + 16) == COL_SOLID && col_at(right, y + 16) == COL_SOLID &&
            col_at(left - 16, y + 16) != COL_EMPTY && col_at(right + 16, y + 16) != COL_EMPTY &&
            col_at(left, y + 14) != COL_HAZARD && col_at(right, y + 14) != COL_HAZARD)
        {
            safe_x = x;            // remembered for respawning after a fall
            safe_y = y;
        }
    }
    else if (coyote)
        coyote--;

    // thorns hurt from the feet up
    if (col_at(left, y + 14) == COL_HAZARD || col_at(right, y + 14) == COL_HAZARD)
        hurt(vx > 0 || (vx == 0 && facing == 0));

    // fell into a pit: lose a life, respawn on the last safe ground
    if (y >= LEVEL_H * 16 + 16 && dying == 0)
    {
        falls++;
        lives--;
        sfx(SFX_HURT);
        if (lives == 0)
            dying = GAMEOVER_DELAY;
        else
        {
            x = safe_x;
            y = safe_y;
            px = x << 4;
            py = y << 4;
            vx = 0;
            vy = 0;
            knock = 0;
            invuln = INVULN_FRAMES;
        }
        hud_lives();
    }
    if (invuln)
        invuln--;
}

void update_beetles(void)
{
    u8 i;
    u16 front, l, r, t, b;
    for (i = 0; i < BEETLE_COUNT; i++)
    {
        if (bstate[i] == 2)
        {
            if (--btimer[i] == 0)
                bstate[i] = 0;
            continue;
        }
        if (bstate[i] != 1)
            continue;
        if ((frame % BEETLE_STEP_EVERY) == 0)
        {
            front = bdir[i] ? bx[i] : bx[i] + 15;
            if (bdir[i])
                front--;
            else
                front++;
            if (col_at(front, by[i] + 8) == COL_SOLID || !floor_at(front, by[i] + 16) ||
                col_at(front, by[i] + 14) == COL_HAZARD)
                bdir[i] ^= 1;
            else if (bdir[i])
                bx[i]--;
            else
                bx[i]++;
        }
        // player contact: stomp from above, otherwise it hurts
        l = bx[i] + 1;
        r = bx[i] + 14;
        t = by[i] + 6;
        b = by[i] + 15;
        if (dying == 0 && x + 12 >= l && x + 3 <= r && y + 15 >= t && y + 3 <= b)
        {
            if (vy > 0 && y + 15 <= t + 6)
            {
                bstate[i] = 2;
                btimer[i] = SQUASH_FRAMES;
                beetles_alive--;
                stomps++;
                score += STOMP_POINTS;
                vy = -STOMP_BOUNCE;
                coyote = 0;
                sfx(SFX_STOMP);
                hud_score();
            }
            else
                hurt(bx[i] + 8 > x + 8);
        }
    }
}

void update_seeds(void)
{
    // seeds are sorted by x and the player is always on screen, so start at the camera window
    u16 i;
    for (i = seed_lo; i < SEED_COUNT && seed_x[i] + 3 <= x + 12; i++)
    {
        if (seed_got[i] || x + 3 > seed_x[i] + 12)
            continue;
        if (y + 15 < seed_y[i] + 3 || y + 3 > seed_y[i] + 13)
            continue;
        seed_got[i] = 1;
        seeds++;
        score += SEED_POINTS;
        sparkle(seed_x[i], seed_y[i]);
        sfx(SFX_SEED);
        hud_score();
        hud_seeds();
    }
}

void seed_window(void)
{
    while (seed_lo > 0 && seed_x[seed_lo - 1] + 16 > cam_x)
        seed_lo--;
    while (seed_lo < SEED_COUNT && seed_x[seed_lo] + 16 <= cam_x)
        seed_lo++;
}

void follow_camera(void)
{
    if (x > CAMERA_LEAD)
        cam_x = x - CAMERA_LEAD;
    else
        cam_x = 0;
    if (cam_x > LEVEL_PX_W - 256)
        cam_x = LEVEL_PX_W - 256;
    seed_window();
}

// ------------------------------------------------------------------ scenes
void enter_title(void)
{
    scene = SCENE_TITLE;
    frame = 0;
    reset_level();
    title_cam = 0;
    hud_clear(0, 27);
    hud_center(6, GAME_TITLE, 1);
    hud_center(8, "A SNES MEADOW RUN", 0);
    hud_center(17, "D-PAD RUN  B JUMP  Y DASH", 0);
    hud_text(11, 21, "HI", 0);
    hud_num(14, 21, hiscore, 5, 1);
}

void enter_play(void)
{
    scene = SCENE_PLAY;
    frame = 0;
    reset_level();
    lives = START_LIVES;
    score = 0;
    seeds = 0;
    games_started++;
    cpu_peak = 0;
    hud_clear(0, 27);
    hud_status();
    sfx(SFX_START);
}

void enter_clear(void)
{
    u16 bonus = CLEAR_BONUS + LIFE_BONUS * lives;
    scene = SCENE_CLEAR;
    frame = 0;
    clears++;
    score += bonus;
    if (score > hiscore)
        hiscore = score;
    vx = 0;
    sfx(SFX_CLEAR);
    hud_status();
    hud_center(7, "LEVEL CLEAR!", 1);
    hud_text(9, 9, "SEEDS", 0);
    hud_num(15, 9, seeds, 2, 1);
    hud_text(17, 9, "/", 0);
    hud_num(18, 9, SEED_COUNT, 2, 0);
    hud_text(9, 11, "BONUS", 0);
    hud_num(17, 11, bonus, 5, 1);
}

void enter_gameover(void)
{
    scene = SCENE_GAMEOVER;
    frame = 0;
    if (score > hiscore)
        hiscore = score;
    hud_center(8, "GAME OVER", 1);
    hud_center(10, "THE MEADOW WAITS", 0);
}

void update_title(void)
{
    if ((frame % TITLE_PAN_EVERY) == 0)
        title_cam++;
    if (title_cam >= 2 * (LEVEL_PX_W - 256))
        title_cam = 0;
    cam_x = title_cam < LEVEL_PX_W - 256 ? title_cam : 2 * (LEVEL_PX_W - 256) - title_cam;
    seed_window();
    if ((frame & 31) == 0)
        hud_center(13, (frame & 32) ? "           " : "PRESS START", 1);
    if (frame > 30 && (pressed & KEY_START))
        enter_play();
}

void update_play(void)
{
    if (frame == 2)
        lag_frame_counter = 0;     // lag is counted from the first full play frame (setup is one long frame)
    move_player();
    update_beetles();
    update_seeds();
    follow_camera();
    if (dying)
    {
        if (--dying == 0)
            enter_gameover();
        return;
    }
    if (x + 12 >= FLAG_X + 2)
        enter_clear();
}

void update_result(void)
{
    u16 start = pressed & KEY_START;
    if (scene == SCENE_CLEAR)
    {
        pad = 0;                   // let Sprig land if the flag was touched mid-air, with no input
        pressed = 0;
        move_player();
    }
    if ((frame & 31) == 0)
        hud_center(13, (frame & 32) ? "           " : "PRESS START", 1);
    if (frame > 60 && start)
        enter_title();
}

// ------------------------------------------------------------------ drawing
// Fixed slots: player, flag, pole. Everything else takes the next free slot each frame (only what
// is on screen costs time); slots used last frame but not this one are hidden.
void put_fixed(u16 id, u16 wx, u16 wy, u16 tile, u8 flip)
{
    s16 sx = (s16)wx - (s16)cam_x;
    if (sx <= -16 || sx >= 256)
        oamSetVisible(id << 2, OBJ_HIDE);
    else   // oamSet writes x bit 8 itself (negative x = partly off the left edge), which also un-hides
        oamSet(id << 2, (u16)sx & 0x1FF, wy - 1, 2, flip, 0, tile, 0);
}

void put_dyn(u16 wx, u16 wy, u16 tile, u8 flip)
{
    s16 sx = (s16)wx - (s16)cam_x;
    if (sx <= -16 || sx >= 256 || dyn_slot >= OAM_FIRST_DYNAMIC + OAM_DYNAMIC_MAX)
        return;
    oamSet(dyn_slot << 2, (u16)sx & 0x1FF, wy - 1, 2, flip, 0, tile, 0);
    dyn_slot++;
}

void draw(void)
{
    u16 i, t;
    // player
    if (scene == SCENE_PLAY && invuln && (frame & 4))
        oamSetVisible(OAM_PLAYER << 2, OBJ_HIDE);
    else
    {
        if (knock || (dying && scene == SCENE_PLAY))
            t = SPR_PLAYER_4;
        else if (!on_ground)
            t = SPR_PLAYER_3;
        else if (vx != 0)
            t = (anim & 8) ? SPR_PLAYER_1 : SPR_PLAYER_2;
        else
            t = SPR_PLAYER_0;
        put_fixed(OAM_PLAYER, x, y, t, facing);
    }
    // flag + pole
    put_fixed(OAM_FLAG, FLAG_X, FLAG_Y - 16, (anim & 16) ? SPR_FLAG_1 : SPR_FLAG_0, 0);
    put_fixed(OAM_FLAG + 1, FLAG_X, FLAG_Y, SPR_POLE, 0);

    dyn_slot = OAM_FIRST_DYNAMIC;
    for (i = 0; i < MAX_SPARKLES; i++)
        if (spk_t[i])
        {
            put_dyn(spk_x[i], spk_y[i], spk_t[i] > 8 ? SPR_SPARKLE_0 : SPR_SPARKLE_1, 0);
            spk_t[i]--;
        }
    for (i = 0; i < BEETLE_COUNT; i++)
        if (bstate[i])
            put_dyn(bx[i], by[i], bstate[i] == 2 ? SPR_BEETLE_2 : ((anim & 8) ? SPR_BEETLE_1 : SPR_BEETLE_0), bdir[i] ^ 1);
    t = cam_x + 256;
    for (i = seed_lo; i < SEED_COUNT && seed_x[i] < t; i++)
        if (!seed_got[i])
            put_dyn(seed_x[i], seed_y[i], ((anim + (i << 2)) & 16) ? SPR_SEED_1 : SPR_SEED_0, 0);
    for (i = dyn_slot; i < dyn_prev; i++)
        oamSetVisible(i << 2, OBJ_HIDE);
    dyn_prev = dyn_slot;
}

void vblank_work(void)
{
    bgSetScroll(0, cam_x, 0x3FF);
    bgSetScroll(1, cam_x >> PARALLAX_SHIFT, 0x3FF);
    if (hud_lo <= hud_hi)
    {
        dmaCopyVram((u8 *)(hud + ((u16)hud_lo << 5)), VRAM_BG3_MAP + ((u16)hud_lo << 5),
                    (u16)(hud_hi - hud_lo + 1) << 6);
        hud_lo = 255;
        hud_hi = 0;
    }
}

// ------------------------------------------------------------------ setup + main loop
void setup_video(void)
{
    u16 i;
    bgInitTileSet(0, &bg1_tiles, &bg1_pal, PAL_BG1, (&bg1_tiles_end - &bg1_tiles), 16 * 2, BG_16COLORS, VRAM_BG1_TILES);
    bgInitMapSet(0, &level_map, 64 * 32 * 2, SC_64x32, VRAM_BG1_MAP);
    bgInitTileSet(1, &bg2_tiles, &bg2_pal, PAL_BG2, (&bg2_tiles_end - &bg2_tiles), 16 * 2, BG_16COLORS, VRAM_BG2_TILES);
    bgInitMapSet(1, &bg2_map, (&bg2_map_end - &bg2_map), SC_32x32, VRAM_BG2_MAP);
    bgInitTileSet(2, &font_tiles, &hud_pal, PAL_HUD, (&font_tiles_end - &font_tiles), HUD_PALETTES * 4 * 2, BG_4COLORS, VRAM_BG3_TILES);
    for (i = 0; i < 32 * 32; i++)
        hud[i] = 0;
    bgInitMapSet(2, (u8 *)hud, 32 * 32 * 2, SC_32x32, VRAM_BG3_MAP);
    oamInitGfxSet(&spr_tiles, (&spr_tiles_end - &spr_tiles), &spr_pal, 16 * 2, PAL_OBJ0, VRAM_OBJ_TILES, OBJ_SIZE16_L32);
    for (i = 0; i < 128; i++)
        oamSetEx(i << 2, OBJ_SMALL, OBJ_HIDE);
    dyn_prev = OAM_FIRST_DYNAMIC;
    hud_lo = 255;
    hud_hi = 0;
    setMode(BG_MODE1, BG3_MODE1_PRIORITY_HIGH | BG1_TSIZE16x16);
    bgSetScroll(0, 0, 0x3FF);
    bgSetScroll(1, 0, 0x3FF);
    bgSetScroll(2, 0, 0x3FF);
}

int main(void)
{
    dbg_init();
    spcBoot();
    spcAllocateSoundRegion(SFX_REGION_BLOCKS);
    SFX_LOAD_ALL(sounds);
    setup_video();
    enter_title();
    setScreenOn();
    while (1)
    {
        prevpad = pad;
        pad = padsCurrent(0);
        pressed = pad & ~prevpad;
        frame++;
        frames_total++;
        anim++;
        if (scene == SCENE_TITLE)
            update_title();
        else if (scene == SCENE_PLAY)
            update_play();
        else
            update_result();
        draw();
        spcProcess();
        cpu_lines = vline();
        cpu_lines = cpu_lines >= line_start ? cpu_lines - line_start : cpu_lines + 262 - line_start;
        if (cpu_lines > cpu_peak && frame > 2)
            cpu_peak = cpu_lines;
        publish();
        WaitForVBlank();
        vblank_work();
        line_start = vline();
    }
    return 0;
}
