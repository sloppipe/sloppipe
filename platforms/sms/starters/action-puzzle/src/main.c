/* Lantern Lot: an action puzzle for the Master System and the Game Gear (one source, two builds).
 *
 * Push every glowing orb into a lantern before the time runs out. Moths patrol the lot: if one
 * touches you, your light goes out. Button 1 starts, continues and retries; button 2 restarts
 * the level. Levels come from the maps in levels/ (tools/levels.py), art from art/ (art/gen_art.py,
 * art/palette.txt), sounds from src/sound.c. Game logic counts game frames, not wall time.
 */
#include <gbdk/platform.h>
#include <stdint.h>
#include "layout.h"
#include "tiles.h"
#include "palette.h"
#include "levels.h"
#include "sound.h"
#include "debug.h"

volatile dbg_t dbg;

#define G_FLOOR CELL_FLOOR
#define G_WALL CELL_WALL
#define G_SOCKET CELL_SOCKET
#define G_ORB 3
#define G_LIT 4

/* tuning (game frames; the console runs 60 per second) */
#define STEP_FRAMES 8        /* one cell walked or pushed; 2 pixels a frame */
#define BUMP_FRAMES 12       /* pause after walking or pushing into something solid */
#define CATCH_PX 12          /* a moth this close (both axes, in pixels) catches you */
#define FAIL_WAIT 40         /* frames before a fail accepts button 1 */
#define PULSE_FRAMES 90      /* lanterns pulse this long before the bonus is counted */
#define ORB_SCORE 100
#define SECOND_BONUS 10

/* sprite slots (each 16x16 thing is two 8x16 hardware sprites) */
#define SP_HERO 0
#define SP_ORB 2
#define SP_MOTH 4
#define SP_SPARK 8
#define SP_ALL 64

#define BTN_GO (J_B | J_START)   /* button 1, or the Game Gear's Start */
#define BTN_RESTART J_A          /* button 2 */

static uint8_t grid[LEVEL_W * LEVEL_H];
static uint8_t scene, level, joy, joy_prev, pressed, scene_t;
static uint8_t hold_scene;   /* frames to keep the old dbg.scene after a display-off redraw */
static uint16_t frame;
static uint8_t timer_sub, time_left;
static uint16_t score, level_score, bonus, bonus_left;
static uint8_t orbs_left, placed;
static uint8_t retries, restarts, fails, fail_reason, cleared;
static uint16_t steps_n, pushes_n, bumps_n;
static uint8_t reward, pal_step, hud_dirty;

/* lamplighter */
static uint8_t hx, hy, hpx, hpy, hmove, hbump, facing, hframe;
static int8_t hdx, hdy;
/* orb being pushed */
static uint8_t opush, opx, opy, otx, oty;
/* moths */
static uint8_t mcount, mspeed;
static uint8_t mx[MAX_MOTHS], my[MAX_MOTHS], mt[MAX_MOTHS], mmoving[MAX_MOTHS], mpx[MAX_MOTHS], mpy[MAX_MOTHS];
static int8_t mdx[MAX_MOTHS], mdy[MAX_MOTHS];

static uint8_t line[32];

/* ---- drawing helpers ------------------------------------------------------------------------ */
static void print(uint8_t x, uint8_t y, const char *s) {
    uint8_t n = 0, c;
    while ((c = (uint8_t)*s++) && n < 32) {
        line[n++] = (c >= 32 && c < 96) ? font_tile[c - 32] : 0;
    }
    if (n) set_bkg_tiles(x, y, n, 1, line);
}

static uint8_t slen(const char *s) {
    uint8_t n = 0;
    while (*s++) n++;
    return n;
}

static void print_center(uint8_t y, const char *s) {
    print(PF_TX + ((20 - slen(s)) >> 1), y, s);
}

static void print_num(uint8_t x, uint8_t y, uint16_t v, uint8_t digits, uint8_t accent) {
    uint8_t i = digits, d;
    while (i) {
        i--;
        d = v % 10;
        v /= 10;
        line[i] = (accent ? T_FONTA_30 : T_FONT_30) + d;
    }
    set_bkg_tiles(x, y, digits, 1, line);
}

static void put_block(uint8_t x, uint8_t y, uint8_t w, uint8_t h, uint8_t base) {
    uint8_t i;
    for (i = 0; i < w * h; i++) line[i] = base + i;
    set_bkg_tiles(x, y, w, h, line);
}

static void print_big(uint8_t x, uint8_t y, const char *s) {
    uint8_t c, b;
    while ((c = (uint8_t)*s++)) {
        switch (c) {
            case 'L': b = T_BIG_L_0_0; break;
            case 'A': b = T_BIG_A_0_0; break;
            case 'N': b = T_BIG_N_0_0; break;
            case 'T': b = T_BIG_T_0_0; break;
            case 'E': b = T_BIG_E_0_0; break;
            case 'R': b = T_BIG_R_0_0; break;
            case 'O': b = T_BIG_O_0_0; break;
            default: b = 0; break;
        }
        if (b) put_block(x, y, 2, 2, b);
        x += 2;
    }
}

static const uint8_t meta_base[5] = { T_FLOOR_0_0, T_WALL_0_0, T_SOCKET_0_0, T_ORB_0_0, T_LIT_0_0 };

static void draw_cell(uint8_t x, uint8_t y) {
    put_block(PF_TX + x * 2, PF_TY + y * 2, 2, 2, meta_base[grid[y * LEVEL_W + x]]);
}

static uint8_t rowbuf[LEVEL_W * 4];

static void draw_field(void) {                      /* one VDP write per row of cells */
    uint8_t x, y, b, *top;
    const uint8_t *g = grid;
    for (y = 0; y < LEVEL_H; y++) {
        top = rowbuf;
        for (x = 0; x < LEVEL_W; x++) {
            b = meta_base[*g++];
            top[0] = b;
            top[1] = b + 1;
            top[LEVEL_W * 2] = b + 2;
            top[LEVEL_W * 2 + 1] = b + 3;
            top += 2;
        }
        set_bkg_tiles(PF_TX, PF_TY + y * 2, LEVEL_W * 2, 2, rowbuf);
    }
}

static void meta_sprite(uint8_t nb, uint8_t x, uint8_t y, uint8_t tile) {
    move_sprite(nb, x + SPR_OX, y + SPR_OY);
    set_sprite_tile(nb, tile);
    move_sprite(nb + 1, x + 8 + SPR_OX, y + SPR_OY);
    set_sprite_tile(nb + 1, tile + 2);
}

static void hide_pair(uint8_t nb) {
    hide_sprite(nb);
    hide_sprite(nb + 1);
}

static void hide_all(void) {
    uint8_t i;
    for (i = 0; i < SP_ALL; i++) hide_sprite(i);
}

static void clear_screen(void) {
    fill_bkg_rect(0, 0, SCR_W, SCR_H, T_BLANK);
}

static void message_box(void) {
    fill_bkg_rect(PF_TX + 1, PF_TY + 5, 18, 6, T_BLANK);
}

/* ---- HUD --------------------------------------------------------------------------------------- */
static void hud_static(void) {
#if defined(TARGET_SMS)
    uint8_t i;
    for (i = 0; i < 32; i++) {                         /* a starry strip above and below */
        line[i] = ((i * 7 + 3) % 5 == 0) ? T_SKY2 : (((i * 3) % 4 == 1) ? T_SKY1 : T_BLANK);
    }
    set_bkg_tiles(0, 0, 32, 1, line);
    set_bkg_tiles(0, 23, 32, 1, line);
    print(1, 1, "LANTERN LOT");
    print(PANEL_X, 1, "LEVEL");
    print_num(PANEL_X + 6, 1, level + 1, 1, 0);
    print(PANEL_X + 7, 1, "/");
    print_num(PANEL_X + 8, 1, LEVEL_COUNT, 1, 0);
    fill_bkg_rect(1, 2, 20, 1, T_FRAME_H);
    fill_bkg_rect(1, 19, 20, 1, T_FRAME_H);
    fill_bkg_rect(0, 3, 1, 16, T_FRAME_V);
    fill_bkg_rect(21, 3, 1, 16, T_FRAME_V);
    line[0] = T_FRAME_C;
    set_bkg_tiles(0, 2, 1, 1, line);
    set_bkg_tiles(21, 2, 1, 1, line);
    set_bkg_tiles(0, 19, 1, 1, line);
    set_bkg_tiles(21, 19, 1, 1, line);
    print(PANEL_X, 3, "SCORE");
    print(PANEL_X, 6, "TIME");
    line[0] = T_ICON_CLOCK;
    set_bkg_tiles(PANEL_X + 5, 6, 1, 1, line);
    print(PANEL_X, 10, "ORBS");
    print(PANEL_X, 13, "MOTHS");
    print_num(PANEL_X + 6, 13, mcount, 1, 0);
    put_block(PANEL_X + 2, 15, 4, 4, T_BIGLAMP_0_0);
    print(1, 20, level_name[level]);
    print(1, 21, "D-PAD WALK AND PUSH");
    print(1, 22, "1 GO   2 RESTART LEVEL");
#else
    line[0] = T_ICON_STAR;
    set_bkg_tiles(0, 0, 1, 1, line);
    line[0] = T_ICON_ORB;
    line[1] = T_TIMES;
    set_bkg_tiles(7, 0, 2, 1, line);
    line[0] = T_ICON_CLOCK;
    set_bkg_tiles(15, 0, 1, 1, line);
    print(11, 0, "L");
    print_num(12, 0, level + 1, 1, 0);
    print(0, 17, level_name[level]);
    print(15, 17, "2:RST");
#endif
}

static void hud_update(void) {
    uint8_t urgent = time_left <= 10;
#if defined(TARGET_SMS)
    uint16_t fill;
    uint8_t i, n;
    print_num(PANEL_X + 1, 4, score, 5, 0);
    print_num(PANEL_X + 1, 7, time_left, 3, urgent);
    fill = (uint16_t)time_left * 64 / level_time[level];
    for (i = 0; i < 8; i++) {
        n = fill > 8 ? 8 : (uint8_t)fill;
        line[i] = T_BAR0 + n;
        fill -= n;
    }
    set_bkg_tiles(PANEL_X, 8, 8, 1, line);
    n = level_orb_count[level];
    for (i = 0; i < n; i++) line[i] = i < placed ? T_ICON_LIT : T_ICON_ORB;
    set_bkg_tiles(PANEL_X, 11, n, 1, line);
#else
    print_num(1, 0, score, 5, 0);
    print_num(9, 0, orbs_left, 1, 0);
    print_num(16, 0, time_left, 3, urgent);
#endif
    hud_dirty = 0;
}

/* ---- moths -------------------------------------------------------------------------------------- */
static uint8_t moth_free(int8_t x, int8_t y) {
    if (x < 0 || y < 0 || x >= LEVEL_W || y >= LEVEL_H) return 0;
    if (grid[y * LEVEL_W + x] != G_FLOOR) return 0;
    if (opush && otx == (uint8_t)x && oty == (uint8_t)y) return 0;
    return 1;
}

static void moth_choose(uint8_t i) {
    if (!moth_free(mx[i] + mdx[i], my[i] + mdy[i])) {
        mdx[i] = -mdx[i];
        mdy[i] = -mdy[i];
    }
    mmoving[i] = moth_free(mx[i] + mdx[i], my[i] + mdy[i]);
}

static void moth_update(uint8_t i) {
    uint8_t off = 0;
    if (!mmoving[i]) {
        moth_choose(i);                                /* boxed in: wait until a path opens */
        mt[i] = 0;
    } else if (++mt[i] >= mspeed) {
        mt[i] = 0;
        mx[i] += mdx[i];
        my[i] += mdy[i];
        moth_choose(i);
    } else {
        off = (uint8_t)(((uint16_t)mt[i] << 4) / mspeed);
    }
    mpx[i] = (mx[i] << 4) + (uint8_t)(mdx[i] * (int8_t)off);
    mpy[i] = (my[i] << 4) + (uint8_t)(mdy[i] * (int8_t)off);
}

static uint8_t moth_at(uint8_t x, uint8_t y) {
    uint8_t i;
    for (i = 0; i < mcount; i++) {
        if (mx[i] == x && my[i] == y) return 1;
        if (mmoving[i] && (uint8_t)(mx[i] + mdx[i]) == x && (uint8_t)(my[i] + mdy[i]) == y) return 1;
    }
    return 0;
}

/* ---- sprites ----------------------------------------------------------------------------------- */
static void draw_sprites(void) {
    uint8_t i, t = S_HERO_DOWN0 + ((facing << 1) + (hmove ? hframe : 0)) * 4;
    if (scene == SCENE_FAIL && fail_reason == FAIL_CAUGHT && (scene_t & 4)) hide_pair(SP_HERO);
    else meta_sprite(SP_HERO, PF_PX + hpx, PF_PY + hpy, t);
    if (opush) meta_sprite(SP_ORB, PF_PX + opx, PF_PY + opy, S_ORB);
    else hide_pair(SP_ORB);
    for (i = 0; i < MAX_MOTHS; i++) {
        if (i < mcount && scene != SCENE_CLEAR)
            meta_sprite(SP_MOTH + i * 2, PF_PX + mpx[i], PF_PY + mpy[i], S_MOTH0 + (((frame >> 3) + i) & 1) * 4);
        else hide_pair(SP_MOTH + i * 2);
    }
}

static void sparkles(void) {
    uint8_t i, n = 0, ph;
    for (i = 0; i < LEVEL_W * LEVEL_H && n < MAX_ORBS; i++) {
        if (grid[i] != G_LIT) continue;
        ph = ((frame >> 3) + n) & 3;
        move_sprite(SP_SPARK + n, PF_PX + (i % LEVEL_W) * 16 + (ph & 1 ? 9 : 1) + SPR_OX,
                    PF_PY + (i / LEVEL_W) * 16 + (ph & 2 ? 2 : 0) + SPR_OY);
        set_sprite_tile(SP_SPARK + n, ph < 2 ? S_SPARK0 : S_SPARK1);
        n++;
    }
}

static void pulse(void) {
    if ((frame & 3) == 0) {
        pal_step++;
        if (pal_step >= RAMP_GLASS_LEN) pal_step = 0;
        set_palette_entry(0, RAMP_GLASS_INDEX, ramp_glass[pal_step]);
        set_palette_entry(0, RAMP_FLAME_INDEX, ramp_flame[pal_step % RAMP_FLAME_LEN]);
    }
}

/* ---- scenes ------------------------------------------------------------------------------------- */
static void load_palettes(void) {
    set_bkg_palette(0, 1, pal_bg);
    set_sprite_palette(0, 1, pal_spr);
    pal_step = 0;
}

static void load_level(void) {
    uint8_t i, c;
    const uint8_t *src = level_cells[level];
    DISPLAY_OFF;
    hide_all();
    load_palettes();
    for (i = 0; i < LEVEL_W * LEVEL_H; i++) grid[i] = src[i];
    for (i = 0; i < level_orb_count[level]; i++) grid[level_orbs[level][i]] = G_ORB;
    mcount = level_moth_count[level];
    mspeed = level_moth_speed[level];
    for (i = 0; i < mcount; i++) {
        c = level_moths[level][i * 2];
        mx[i] = c % LEVEL_W;
        my[i] = c / LEVEL_W;
        mdx[i] = level_moths[level][i * 2 + 1] ? 0 : 1;
        mdy[i] = level_moths[level][i * 2 + 1] ? 1 : 0;
        mt[i] = 0;
        moth_choose(i);
        mpx[i] = mx[i] << 4;
        mpy[i] = my[i] << 4;
    }
    c = level_start[level];
    hx = c % LEVEL_W;
    hy = c / LEVEL_W;
    hpx = hx << 4;
    hpy = hy << 4;
    hmove = hbump = hframe = 0;
    facing = 0;
    opush = 0;
    orbs_left = level_orb_count[level];
    placed = 0;
    time_left = level_time[level];
    timer_sub = 0;
    score = level_score;
    clear_screen();
    hud_static();
    draw_field();
    hud_update();
    scene = SCENE_PLAY;
    scene_t = 0;
    draw_sprites();
    DISPLAY_ON;
    hold_scene = 2;          /* publish the scene once a whole frame shows it */
}

static void draw_title(void) {
    DISPLAY_OFF;
    hide_all();
    load_palettes();
    clear_screen();
#if defined(TARGET_SMS)
    print_big(5, 3, "LANTERN LOT");
    put_block(14, 7, 4, 4, T_BIGLIT_0_0);
    print(2, 13, "PUSH EVERY GLOWING ORB");
    print(2, 14, "INTO A LANTERN BEFORE");
    print(2, 15, "THE TIME RUNS OUT.");
    print(2, 16, "DON'T LET A MOTH TOUCH YOU!");
    print(5, 21, "A GAMETIME STARTER  SMS");
#else
    print_big(3, 2, "LANTERN");
    print_big(7, 4, "LOT");
    put_block(8, 7, 4, 4, T_BIGLIT_0_0);
    print(1, 12, "FILL THE LANTERNS.");
    print(1, 13, "MIND THE MOTHS!");
    print(1, 17, "GAMETIME STARTER GG");
#endif
    scene = SCENE_TITLE;
    scene_t = 0;
    DISPLAY_ON;
    hold_scene = 2;          /* publish the scene once a whole frame shows it */
}

static void title_update(void) {
    uint8_t blink = (frame >> 5) & 1;
    uint8_t m = frame & 63;
#if defined(TARGET_SMS)
    if ((frame & 31) == 0) print(8, 19, blink ? "                " : "PRESS 1 TO START");
    meta_sprite(SP_HERO, 96, 72, S_HERO_RIGHT0 + ((frame >> 4) & 1) * 4);
    meta_sprite(SP_MOTH, 152 + (m < 32 ? m : 63 - m), 60 + ((frame >> 2) & 3), S_MOTH0 + ((frame >> 3) & 1) * 4);
#else
    if ((frame & 31) == 0) print(2, 15, blink ? "                " : "PRESS 1 OR START");
    meta_sprite(SP_HERO, 40, 64, S_HERO_RIGHT0 + ((frame >> 4) & 1) * 4);
    meta_sprite(SP_MOTH, 104 + ((m < 32 ? m : 63 - m) >> 1), 56 + ((frame >> 2) & 3), S_MOTH0 + ((frame >> 3) & 1) * 4);
#endif
    if (pressed & BTN_GO) {
        level = 0;
        score = level_score = 0;
        steps_n = pushes_n = bumps_n = 0;
        retries = restarts = fails = cleared = 0;
        fail_reason = FAIL_NONE;
        sfx_play(SFX_START);
        load_level();
    }
}

static void start_fail(uint8_t reason) {
    scene = SCENE_FAIL;
    scene_t = 0;
    fails++;
    fail_reason = reason;
    sfx_play(reason == FAIL_CAUGHT ? SFX_CAUGHT : SFX_TIMEUP);
    message_box();
    print_center(PF_TY + 6, reason == FAIL_CAUGHT ? "LIGHTS OUT!" : "OUT OF TIME!");
    print_center(PF_TY + 8, reason == FAIL_CAUGHT ? "A MOTH GOT YOU" : "THE LOT GOES DARK");
}

static void start_clear(void) {
    scene = SCENE_CLEAR;
    scene_t = 0;
    reward = 0;
    cleared++;
    bonus = bonus_left = (uint16_t)time_left * SECOND_BONUS;
    sfx_play(SFX_CLEAR);
}

static void finish_move(void) {
    uint8_t i;
    if (!opush) return;
    opush = 0;
    hide_pair(SP_ORB);
    i = oty * LEVEL_W + otx;
    if (grid[i] == G_SOCKET) {
        grid[i] = G_LIT;
        score += ORB_SCORE;
        orbs_left--;
        placed++;
        sfx_play(SFX_SOCKET);
        hud_dirty = 1;
    } else {
        grid[i] = G_ORB;
    }
    draw_cell(otx, oty);
    if (!orbs_left) start_clear();
}

static void bump(void) {
    hbump = BUMP_FRAMES;
    bumps_n++;
    sfx_play(SFX_BUMP);
}

static void try_move(int8_t dx, int8_t dy) {
    int8_t nx = hx + dx, ny = hy + dy, bx, by;
    uint8_t c, b;
    if (nx < 0 || ny < 0 || nx >= LEVEL_W || ny >= LEVEL_H) { bump(); return; }
    c = grid[ny * LEVEL_W + nx];
    if (c == G_ORB) {
        bx = nx + dx;
        by = ny + dy;
        if (bx < 0 || by < 0 || bx >= LEVEL_W || by >= LEVEL_H) { bump(); return; }
        b = grid[by * LEVEL_W + bx];
        if ((b != G_FLOOR && b != G_SOCKET) || moth_at(bx, by)) { bump(); return; }
        grid[ny * LEVEL_W + nx] = G_FLOOR;
        draw_cell(nx, ny);
        opush = 1;
        opx = nx << 4;
        opy = ny << 4;
        otx = bx;
        oty = by;
        pushes_n++;
        sfx_play(SFX_PUSH);
    } else if (c != G_FLOOR) {
        bump();
        return;
    } else {
        steps_n++;
        sfx_play(SFX_STEP);
    }
    hx = nx;
    hy = ny;
    hdx = dx;
    hdy = dy;
    hmove = STEP_FRAMES;
}

static void hero_update(void) {
    int8_t dx = 0, dy = 0;
    if (hbump) {
        hbump--;
    } else if (hmove) {
        hpx += (uint8_t)(hdx * 2);
        hpy += (uint8_t)(hdy * 2);
        if (opush) {
            opx += (uint8_t)(hdx * 2);
            opy += (uint8_t)(hdy * 2);
        }
        hmove--;
        if ((hmove & 3) == 0) hframe ^= 1;
        if (!hmove) finish_move();
    }
    if (scene != SCENE_PLAY || hmove || hbump) return;
    if (joy & J_UP) { dy = -1; facing = 1; }
    else if (joy & J_DOWN) { dy = 1; facing = 0; }
    else if (joy & J_LEFT) { dx = -1; facing = 2; }
    else if (joy & J_RIGHT) { dx = 1; facing = 3; }
    if (dx || dy) try_move(dx, dy);
}

static void play_update(void) {
    uint8_t i;
    int16_t d;
    if (pressed & BTN_RESTART) {
        restarts++;
        sfx_play(SFX_RESTART);
        load_level();
        return;
    }
    hero_update();
    if (scene != SCENE_PLAY) return;                  /* the last orb just went in */
    for (i = 0; i < mcount; i++) {
        moth_update(i);
        d = (int16_t)hpx - mpx[i];
        if (d < 0) d = -d;
        if (d >= CATCH_PX) continue;
        d = (int16_t)hpy - mpy[i];
        if (d < 0) d = -d;
        if (d < CATCH_PX) {
            start_fail(FAIL_CAUGHT);
            return;
        }
    }
    if (++timer_sub >= 60) {
        timer_sub = 0;
        if (time_left) time_left--;
        hud_dirty = 1;
        if (!time_left) {
            hud_update();
            start_fail(FAIL_TIME);
            return;
        }
        if (time_left <= 10) sfx_play(SFX_TICK);
    }
}

static void fail_update(void) {
    if (scene_t == FAIL_WAIT) print_center(PF_TY + 9, "PRESS 1 TO RETRY");
    if (scene_t >= FAIL_WAIT && (pressed & BTN_GO)) {
        retries++;
        sfx_play(SFX_RESTART);
        load_level();
    }
}

static void end_screen(void) {
    DISPLAY_OFF;
    hide_all();
    clear_screen();
#if defined(TARGET_SMS)
    print_big(5, 3, "LANTERN LOT");
    put_block(14, 7, 4, 4, T_BIGLIT_0_0);
    print(7, 13, "ALL LANTERNS LIT!");
    print(9, 15, "SCORE");
    print_num(15, 15, score, 5, 1);
    print(8, 19, "PRESS 1 FOR TITLE");
#else
    put_block(8, 2, 4, 4, T_BIGLIT_0_0);
    print(1, 8, "ALL LANTERNS LIT!");
    print(4, 10, "SCORE");
    print_num(10, 10, score, 5, 1);
    print(1, 14, "PRESS 1 FOR TITLE");
#endif
    scene = SCENE_END;
    scene_t = 0;
    DISPLAY_ON;
    hold_scene = 2;          /* publish the scene once a whole frame shows it */
}

static void clear_update(void) {
    pulse();
    sparkles();
    if (reward == 0 && scene_t >= PULSE_FRAMES) {
        reward = 1;
        message_box();
        print_center(PF_TY + 6, "LEVEL CLEAR!");
        print(PF_TX + 5, PF_TY + 8, "BONUS");
#if defined(TARGET_SMS)
        put_block(PANEL_X + 2, 15, 4, 4, T_BIGLIT_0_0);
#endif
    }
    if (reward == 1) {
        if (bonus_left >= SECOND_BONUS) {
            bonus_left -= SECOND_BONUS;
            score += SECOND_BONUS;
            if ((scene_t & 3) == 0) sfx_play(SFX_BONUS);
        } else {
            reward = 2;
            print_center(PF_TY + 9, "PRESS 1 TO GO ON");
        }
        print_num(PF_TX + 11, PF_TY + 8, bonus - bonus_left, 4, 1);
        hud_dirty = 1;
    } else if (reward == 2 && (pressed & BTN_GO)) {
        hide_all();
        level_score = score;
        level++;
        if (level >= LEVEL_COUNT) end_screen();
        else {
            sfx_play(SFX_START);
            load_level();
        }
    }
}

static void end_update(void) {
    pulse();
    meta_sprite(SP_HERO,
#if defined(TARGET_SMS)
                120, 132,
#else
                72, 92,
#endif
                S_HERO_DOWN0 + ((frame >> 3) & 1) * 4);
    if (scene_t >= 30 && (pressed & BTN_GO)) draw_title();
}

static void dbg_update(void) {
    dbg.frame = frame;
    if (hold_scene) hold_scene--;
    else dbg.scene = scene;
    dbg.level = level + 1;
    dbg.px = hx;
    dbg.py = hy;
    dbg.busy = hmove ? hmove : hbump;
    dbg.facing = facing;
    dbg.orbs_left = orbs_left;
    dbg.placed = placed;
    dbg.m1x = mcount ? mx[0] : 255;
    dbg.m1y = mcount ? my[0] : 255;
    dbg.m1dir = mdx[0] > 0 ? 0 : (mdx[0] < 0 ? 1 : (mdy[0] > 0 ? 2 : 3));
    dbg.m2x = mcount > 1 ? mx[1] : 255;
    dbg.m2y = mcount > 1 ? my[1] : 255;
    dbg.time_left = time_left;
    dbg.score = score;
    dbg.steps = steps_n;
    dbg.pushes = pushes_n;
    dbg.bumps = bumps_n;
    dbg.retries = retries;
    dbg.restarts = restarts;
    dbg.fails = fails;
    dbg.fail_reason = fail_reason;
    dbg.cleared = cleared;
    dbg.last_sfx = sfx_last;
    dbg.sfx_count = sfx_started;
    dbg.level_hash = level_hash[level < LEVEL_COUNT ? level : LEVEL_COUNT - 1];
    dbg.bonus = bonus;
    dbg.reward = reward;
    dbg.pal_step = pal_step;
}

void main(void) {
    static const char magic[] = DBG_MAGIC;
    uint8_t i;
    DISPLAY_OFF;
    hide_all();
    SPRITES_8x16;
    set_bkg_4bpp_data(0, BG_TILE_COUNT, bg_tiles);
    set_sprite_4bpp_data(0, SPR_TILE_COUNT, spr_tiles);
    sound_init();
    level = 0;
    dbg.target = TARGET_ID;
    for (i = 0; i < 8; i++) dbg.magic[i] = magic[i];   /* last: the harness starts reading now */
    draw_title();
    SHOW_SPRITES;
    while (1) {
        vsync();
        sound_update();
        joy_prev = joy;
        joy = joypad();
        pressed = joy & ~joy_prev;
        switch (scene) {
            case SCENE_TITLE: title_update(); break;
            case SCENE_PLAY: play_update(); break;
            case SCENE_FAIL: fail_update(); break;
            case SCENE_CLEAR: clear_update(); break;
            default: end_update(); break;
        }
        if (scene == SCENE_PLAY || scene == SCENE_FAIL || scene == SCENE_CLEAR) {
            draw_sprites();
            if (hud_dirty) hud_update();
        }
        if (scene_t < 255) scene_t++;
        frame++;
        dbg_update();
    }
}
