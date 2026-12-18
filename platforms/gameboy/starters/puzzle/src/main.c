/* SUNPOTS: push every flower pot onto a sunny patch and watch them bloom.
 *
 * A tiny push-block puzzle starter for GBDK-2020. One source tree builds two targets:
 *   TARGET_DMG  -> .gb  (4 shades, no colour code at all)
 *   TARGET_GBC  -> .gbc (CGB-compatible header 0x80: colour palettes and attribute map on a
 *                        Game Boy Color, the same 4-shade game on an original Game Boy)
 *
 * Controls: D-pad move/push, B undo, SELECT restart level, START begin / continue.
 * Game logic counts game frames (main loop iterations), never wall time.
 */
#include <gb/gb.h>
#include <stdint.h>
#include <string.h>
#include "debug.h"
#include "gfx.h"
#include "sound.h"
#include "levels.h"
#include "tile_ids.h"

#define CELLS (LEVEL_W * LEVEL_H)
#define STEP_FRAMES 8          /* 2 px per frame across a 16 px cell */
#define BUMP_FRAMES 6
#define REPEAT_DELAY 14        /* hold a direction this long to keep walking */
#define WIN_FRAMES 150         /* victory animation length before the next level */
#define WIN_SKIP 50            /* A or START may skip the rest of it after this */
#define HIST_MAX 128
#define OAM_HOG 0
#define OAM_POT 4
#define OAM_SPARK 8

enum { DIR_DOWN = 0, DIR_UP, DIR_LEFT, DIR_RIGHT };
static const int8_t dir_dx[4] = { 0, 0, -1, 1 };
static const int8_t dir_dy[4] = { 1, -1, 0, 0 };
static const uint8_t dir_pad[4] = { J_DOWN, J_UP, J_LEFT, J_RIGHT };
static const uint8_t bump_off[BUMP_FRAMES] = { 0, 1, 2, 3, 2, 1 };
static const uint8_t hop[16] = { 0, 3, 5, 7, 8, 9, 9, 8, 7, 5, 3, 0, 0, 0, 0, 0 };

static uint8_t cells[CELLS];
static uint8_t pot[CELLS];
static uint8_t level_ix;
static uint8_t px, py, facing;
static uint8_t anim, anim_kind;        /* anim_kind: 1 move, 2 bump */
static uint8_t moving_pot, pot_dst;
static uint8_t queued;                 /* one buffered direction (+1), 0 = none */
static uint8_t held_dir = 255, held_frames;
static uint8_t pad, prev_pad, pressed;
static uint16_t scene_timer;
static uint8_t hist[HIST_MAX];         /* bit 7 = pushed a pot, bits 0-1 = direction */
static uint8_t hist_n;

static uint8_t is_blocked(uint8_t x, uint8_t y)
{
    uint8_t c;
    if (x >= LEVEL_W || y >= LEVEL_H) return 1;   /* also catches 255 from 0 - 1 */
    c = cells[y * LEVEL_W + x];
    return c == CELL_WALL || c == CELL_OUTSIDE;
}

static void draw_cell(uint8_t i)
{
    uint8_t x = i % LEVEL_W, y = i / LEVEL_W, c = cells[i];
    if (c == CELL_WALL) gfx_meta(x, y, M_WALL, PAL_WALL);
    else if (c == CELL_OUTSIDE) gfx_meta(x, y, M_OUTSIDE, PAL_HEDGE);
    else if (pot[i]) {
        if (c == CELL_GOAL) gfx_meta(x, y, M_POT_GOAL, PAL_POT_SUN);
        else gfx_meta(x, y, M_POT, PAL_POT);
    } else if (c == CELL_GOAL) gfx_meta(x, y, M_GOAL, PAL_SUN);
    else gfx_meta(x, y, ((x * 3 + y * 5) % 7 == 0) ? M_FLOOR2 : M_FLOOR, PAL_FLOOR);
}

static void count_pots(void)
{
    uint8_t i, left = 0;
    for (i = 0; i < CELLS; i++)
        if (pot[i] && cells[i] != CELL_GOAL) left++;
    dbg.pots_left = left;
}

static void draw_hud(void)
{
    uint8_t n = level_pot_count[level_ix];
    gfx_text(0, 0, "L");
    gfx_number(1, 0, level_ix + 1, 1);
    gfx_text(2, 0, "  *");
    gfx_number(5, 0, n - dbg.pots_left, 1);
    gfx_text(6, 0, "/");
    gfx_number(7, 0, n, 1);
    gfx_text(8, 0, "  MOVES ");
    gfx_number(16, 0, dbg.moves, 3);
    gfx_text(19, 0, " ");
}

static void draw_hog(int16_t x, int16_t y, uint8_t step)
{
    uint8_t tile, flip = 0;
    if (facing == DIR_DOWN) tile = step ? S_HOG_DOWN1 : S_HOG_DOWN0;
    else if (facing == DIR_UP) tile = step ? S_HOG_UP1 : S_HOG_UP0;
    else {
        tile = step ? S_HOG_SIDE1 : S_HOG_SIDE0;
        flip = facing == DIR_LEFT;
    }
    gfx_sprite16(OAM_HOG, tile, flip, OPAL_HOG, x, y);
}

static void hide_sparks(void)
{
    uint8_t i;
    for (i = 0; i < MAX_POTS; i++) hide_sprite(OAM_SPARK + i);
}

static void place_hog(void)
{
    draw_hog(px * 16, BOARD_Y * 8 + py * 16, 0);
}

static void load_level(uint8_t n)
{
    uint8_t i, s;
    level_ix = n;
    memcpy(cells, level_cells[n], CELLS);
    memset(pot, 0, CELLS);
    for (i = 0; i < level_pot_count[n]; i++) pot[level_pots[n][i]] = 1;
    s = level_start[n];
    px = s % LEVEL_W;
    py = s / LEVEL_W;
    facing = DIR_DOWN;
    anim = anim_kind = moving_pot = queued = 0;
    held_dir = 255;
    hist_n = 0;
    dbg.moves = dbg.pushes = dbg.bumps = dbg.undos = 0;
    dbg.level = n + 1;
    dbg.level_hash = level_hash[n];
    count_pots();
    gfx_hide16(OAM_POT);
    hide_sparks();
    gfx_flash(0);
    DISPLAY_OFF;
    gfx_clear(PAL_TEXT);
    for (i = 0; i < CELLS; i++) draw_cell(i);
    gfx_hud_line();
    draw_hud();
    DISPLAY_ON;
    place_hog();
    dbg.px = px;
    dbg.py = py;
}

static void bump(void)
{
    anim_kind = 2;
    anim = BUMP_FRAMES;
    dbg.bumps++;
    sound_play(SFX_BUMP);
}

static void record(uint8_t h)
{
    if (hist_n == HIST_MAX) {
        memmove(hist, hist + 1, HIST_MAX - 1);
        hist_n--;
    }
    hist[hist_n++] = h;
}

static void try_move(uint8_t d)
{
    uint8_t nx, ny, bx, by, t, b;
    facing = d;
    nx = px + dir_dx[d];
    ny = py + dir_dy[d];
    if (is_blocked(nx, ny)) { bump(); return; }
    t = ny * LEVEL_W + nx;
    if (pot[t]) {
        bx = nx + dir_dx[d];
        by = ny + dir_dy[d];
        if (is_blocked(bx, by)) { bump(); return; }
        b = by * LEVEL_W + bx;
        if (pot[b]) { bump(); return; }
        pot[t] = 0;
        draw_cell(t);
        moving_pot = 1;
        pot_dst = b;
        dbg.pushes++;
        record(0x80 | d);
        sound_play(SFX_PUSH);
    } else {
        record(d);
        sound_play(SFX_STEP);
    }
    px = nx;
    py = ny;
    dbg.moves++;
    anim_kind = 1;
    anim = STEP_FRAMES;
    draw_hud();
}

static void undo(void)
{
    uint8_t h, d, p, f;
    if (!hist_n) { bump(); return; }
    h = hist[--hist_n];
    d = h & 3;
    p = py * LEVEL_W + px;
    if (h & 0x80) {                          /* the pot ahead goes back where we stand */
        f = (py + dir_dy[d]) * LEVEL_W + (px + dir_dx[d]);
        pot[f] = 0;
        draw_cell(f);
        pot[p] = 1;
        draw_cell(p);
        dbg.pushes--;
    }
    px -= dir_dx[d];
    py -= dir_dy[d];
    facing = d;
    dbg.moves--;
    dbg.undos++;
    count_pots();
    draw_hud();
    place_hog();
    sound_play(SFX_UNDO);
}

static void start_win(void)
{
    dbg.scene = SCENE_WIN;
    dbg.solved++;
    dbg.total_moves += dbg.moves;
    scene_timer = 0;
    gfx_text(0, 0, "    LEVEL CLEAR!    ");
    sound_play(SFX_WIN);
}

static void finish_anim(void)
{
    if (anim_kind == 1 && moving_pot) {
        moving_pot = 0;
        pot[pot_dst] = 1;
        draw_cell(pot_dst);
        gfx_hide16(OAM_POT);
        if (cells[pot_dst] == CELL_GOAL) sound_play(SFX_SUN);
        count_pots();
        draw_hud();
    }
    anim_kind = 0;
    place_hog();
    if (!dbg.pots_left) start_win();
}

static void animate(void)
{
    int16_t x = px * 16, y = BOARD_Y * 8 + py * 16;
    uint8_t d = facing, off;
    anim--;
    if (anim_kind == 1) {
        off = anim * 2;
        x -= dir_dx[d] * off;
        y -= dir_dy[d] * off;
        draw_hog(x, y, anim >= 2 && anim < 6);
        if (moving_pot)
            gfx_sprite16(OAM_POT, S_POT, 0, OPAL_POT,
                         (pot_dst % LEVEL_W) * 16 - dir_dx[d] * off,
                         BOARD_Y * 8 + (pot_dst / LEVEL_W) * 16 - dir_dy[d] * off);
    } else {
        off = bump_off[anim];
        draw_hog(x + dir_dx[d] * off, y + dir_dy[d] * off, 0);
    }
    if (!anim) finish_anim();
}

static void play_update(void)
{
    uint8_t d = 255;
    if (pressed & J_SELECT) {
        sound_play(SFX_RESTART);
        load_level(level_ix);
        dbg.restarts++;
        return;
    }
    if (pressed & J_RIGHT) d = DIR_RIGHT;
    else if (pressed & J_LEFT) d = DIR_LEFT;
    else if (pressed & J_UP) d = DIR_UP;
    else if (pressed & J_DOWN) d = DIR_DOWN;
    if (d != 255) {
        held_dir = d;
        held_frames = 0;
        if (anim) queued = d + 1;
        else try_move(d);
    } else if (held_dir != 255 && (pad & dir_pad[held_dir])) {
        if (held_frames < REPEAT_DELAY) held_frames++;
        else if (!anim) try_move(held_dir);
    } else held_dir = 255;
    if (!anim && (pressed & J_B)) undo();
    if (anim) {
        animate();
        if (!anim && queued && dbg.scene == SCENE_PLAY) {
            d = queued - 1;
            queued = 0;
            try_move(d);
        }
    }
}

static void end_enter(void)
{
    scene_timer = 0;
    DISPLAY_OFF;
    gfx_clear(PAL_TEXT);
    gfx_block(8, 2, 4, 4, T_BIG_SUN, PAL_SUN);
    gfx_text(2, 8, "ALL POTS BLOOM!");
    gfx_text(3, 10, "TOTAL MOVES");
    gfx_number(15, 10, dbg.total_moves, 3);
    gfx_text(4, 15, "PRESS START");
    DISPLAY_ON;
    sound_play(SFX_END);
    dbg.scene = SCENE_END;
}

static void win_update(void)
{
    uint8_t i, k = 0, t;
    scene_timer++;
    if ((scene_timer & 7) == 0 && scene_timer <= 48) gfx_flash((scene_timer >> 3) & 1);
    if (scene_timer == 56) gfx_flash(0);
    if (scene_timer % 12 == 1) {                 /* pots bloom, petals breathing */
        t = ((scene_timer / 12) & 1) ? M_BLOOM2 : M_BLOOM1;
        for (i = 0; i < CELLS; i++)
            if (pot[i]) gfx_meta(i % LEVEL_W, i / LEVEL_W, t, PAL_BLOOM);
    }
    for (i = 0; i < CELLS && k < MAX_POTS; i++) {  /* a sparkle bobbing over each flower */
        if (!pot[i]) continue;
        set_sprite_tile(OAM_SPARK + k, S_SPARK);
        set_sprite_prop(OAM_SPARK + k, gfx_cgb ? OPAL_SPARK : 0);
        move_sprite(OAM_SPARK + k, (i % LEVEL_W) * 16 + 8 + 12,
                    BOARD_Y * 8 + (i / LEVEL_W) * 16 + 16 - 2 - (((scene_timer + k * 5) & 8) ? 2 : 0));
        k++;
    }
    facing = DIR_DOWN;
    draw_hog(px * 16, BOARD_Y * 8 + py * 16 - hop[scene_timer & 15], (scene_timer & 16) ? 1 : 0);
    if (scene_timer >= WIN_FRAMES || (scene_timer >= WIN_SKIP && (pressed & (J_A | J_START)))) {
        hide_sparks();
        gfx_flash(0);
        if (level_ix + 1 < LEVEL_COUNT) {
            load_level(level_ix + 1);
            dbg.scene = SCENE_PLAY;
        } else {
            gfx_hide16(OAM_HOG);
            end_enter();
        }
    }
}

static void title_enter(void)
{
    scene_timer = 0;
    gfx_hide16(OAM_POT);
    hide_sparks();
    DISPLAY_OFF;
    gfx_clear(PAL_TEXT);
    gfx_block(3, 1, LOGO_W, LOGO_H, T_LOGO, PAL_SUN);
    gfx_block(8, 4, 4, 4, T_BIG_SUN, PAL_SUN);
    gfx_text(3, 9, "PUSH EVERY POT");
    gfx_text(4, 10, "INTO THE SUN");
    gfx_text(0, 17, "B UNDO  SELECT RETRY");
    DISPLAY_ON;
    dbg.scene = SCENE_TITLE;
}

static void title_update(void)
{
    scene_timer++;
    facing = ((scene_timer >> 5) & 1) ? DIR_RIGHT : DIR_DOWN;
    draw_hog(56, 92 - ((scene_timer >> 3) & 1), (scene_timer >> 4) & 1);
    gfx_sprite16(OAM_POT, S_POT, 0, OPAL_POT, 88, 92);
    gfx_text(4, 14, (scene_timer & 32) ? "           " : "PRESS START");
    if (pressed & J_START) {
        sound_play(SFX_START);
        dbg.total_moves = 0;
        load_level(0);
        dbg.scene = SCENE_PLAY;
    }
}

static void end_update(void)
{
    scene_timer++;
    facing = ((scene_timer >> 4) & 1) ? DIR_LEFT : DIR_RIGHT;
    draw_hog(72, 96 - hop[(scene_timer >> 1) & 15], (scene_timer >> 3) & 1);
    if (scene_timer > 30 && (pressed & J_START)) title_enter();
}

void main(void)
{
    sound_init();
    gfx_init();
    dbg.cgb = gfx_cgb;
    title_enter();
    dbg_init();         /* magic last: observers see the block only once the title is up */
    while (1) {
        vsync();
        dbg.frame++;
        pad = joypad();
        pressed = pad & ~prev_pad;
        prev_pad = pad;
        switch (dbg.scene) {
        case SCENE_TITLE: title_update(); break;
        case SCENE_PLAY:  play_update(); break;
        case SCENE_WIN:   win_update(); break;
        default:          end_update(); break;
        }
        dbg.px = px;
        dbg.py = py;
        dbg.busy = anim ? 1 : 0;
        dbg.facing = facing;
        sound_update();
    }
}
