/* LEAFHOP: a single-screen NES platformer starter (cc65, NROM-256).
 *
 * Scenes: title -> play (level 1..N) -> [dead -> play] -> clear (bloom + sparkles) -> ... -> end -> title.
 * Physics are fixed point: positions and speeds in 1/256 pixel (8.8), per game frame (NTSC 60 Hz).
 * Everything counts game frames (main loop iterations), never wall time, so a lag frame never
 * makes a timing window unfair. Tuning constants are at the top; levels come from levels/NN-name.txt.
 */
#include "nes.h"
#include "art.h"
#include "levels.h"
#include "debug.h"
#include "sound.h"

#pragma static-locals(on)

/* ---- tuning (1/256 px per frame, or frames) ---- */
#define RUN_MAX       0x0180   /* 1.5 px/frame top speed */
#define ACCEL         0x0018   /* ground acceleration */
#define AIR_ACCEL     0x0012   /* air control */
#define TURN_ACCEL    0x0030   /* pushing against current motion (skid) */
#define FRICTION      0x0020   /* ground slowdown with no direction held */
#define JUMP_VEL      0x0400   /* take-off speed: 4 px/frame up */
#define JUMP_CUT      0x0200   /* releasing A early caps the rise to 2 px/frame: short hops */
#define GRAV_HOLD     0x0024   /* gravity while rising with A held: tall, floaty jump (~57 px) */
#define GRAV_FALL     0x0050   /* gravity otherwise: snappy fall */
#define FALL_MAX      0x0400   /* terminal speed */
#define COYOTE_FRAMES 6        /* jump still allowed this many frames after walking off a ledge */
#define BUFFER_FRAMES 6        /* A pressed this many frames before landing still jumps */
#define DEATH_FRAMES  56
#define CLEAR_FRAMES  150
#define CLEAR_SKIP    50       /* START skips the victory after this many frames */

/* hero hitbox inside the 16x16 sprite (inclusive pixels) */
#define HB_L 3
#define HB_R 12
#define HB_T 3
#define HB_B 15
#define PIT_Y 226              /* hero top below this: fell out of the screen */

#define HUD_ROW 2              /* level name; HUD_ROW + 1: deaths and time */
#define NT 0x2000

static unsigned char scene, level, pad, prev, pressed, t, i, j, k, n;
static unsigned int hx, hy;                 /* hero position, 8.8 */
static int hvx, hvy;                        /* hero velocity, 1/256 px per frame */
static unsigned char px, py, tx, ty, ground, was_ground, coyote, jbuf, facing, anim;
static unsigned char bx[MAX_BEETLES], by[MAX_BEETLES], bdir[MAX_BEETLES], nbeetles;
static unsigned char goal_x, goal_y;
static unsigned char deaths, tsub, oam_i, oam_last, vb_n;
static unsigned int seconds;
static const unsigned char *map;
static unsigned int addr;
static char num[5];

/* ------------------------------------------------------------------ PPU helpers */
static void ppu_off(void)
{
    vbuf[vb_n] = 0xFF;
    if (ppu_ctrl & CTRL_NMI) ppu_wait_nmi();
    vb_n = 0;
    vbuf[0] = 0xFF;
    ppu_mask = 0;
    ppu_ctrl = CTRL_SPR_1000;
    PPU_MASK = 0;
    PPU_CTRL = CTRL_SPR_1000;
}

static void ppu_on(void)
{
    vbuf[vb_n] = 0xFF;
    ppu_ctrl = CTRL_NMI | CTRL_SPR_1000;
    ppu_mask = MASK_ON;
    PPU_CTRL = ppu_ctrl;
    ppu_wait_nmi();
    vb_n = 0;
    vbuf[0] = 0xFF;
}

static void vram_addr(unsigned int a)
{
    PPU_ADDR = (unsigned char)(a >> 8);
    PPU_ADDR = (unsigned char)a;
}

static void vram_text(unsigned char x, unsigned char y, const char *s)
{
    vram_addr(NT + (unsigned int)y * 32 + x);
    while (*s) PPU_DATA = *s++;
}

/* queue a text write for the next vblank (rendering on) */
static void vb_text(unsigned char x, unsigned char y, const char *s, unsigned char len)
{
    addr = NT + (unsigned int)y * 32 + x;
    vbuf[vb_n++] = (unsigned char)(addr >> 8);
    vbuf[vb_n++] = (unsigned char)addr;
    vbuf[vb_n++] = len;
    while (len--) vbuf[vb_n++] = *s++;
}

static void fmt(unsigned int v, unsigned char digits)
{
    num[digits] = 0;
    while (digits--) {
        num[digits] = '0' + (unsigned char)(v % 10);
        v /= 10;
    }
}

static void clear_screen(void)
{
    vram_addr(NT);
    for (addr = 0; addr < 1024; ++addr) PPU_DATA = 0;
}

static void put_metatile_vram(unsigned char mx, unsigned char my, unsigned char id)
{
    /* rendering off: draw one 16x16 metatile at metatile cell (mx, my) of the screen */
    vram_addr(NT + (unsigned int)my * 64 + mx * 2);
    PPU_DATA = mt_tiles[id * 4];
    PPU_DATA = mt_tiles[id * 4 + 1];
    vram_addr(NT + (unsigned int)my * 64 + 32 + mx * 2);
    PPU_DATA = mt_tiles[id * 4 + 2];
    PPU_DATA = mt_tiles[id * 4 + 3];
}

static void vb_metatile(unsigned char x, unsigned char y, unsigned char id)
{
    /* rendering on: replace the metatile whose top-left pixel is (x, y) at the next vblank */
    addr = NT + (unsigned int)(y >> 3) * 32 + (x >> 3);
    for (k = 0; k < 2; ++k) {
        vbuf[vb_n++] = (unsigned char)(addr >> 8);
        vbuf[vb_n++] = (unsigned char)addr;
        vbuf[vb_n++] = 2;
        vbuf[vb_n++] = mt_tiles[id * 4 + k * 2];
        vbuf[vb_n++] = mt_tiles[id * 4 + k * 2 + 1];
        addr += 32;
    }
}

/* ------------------------------------------------------------------ sprites */
static void spr16(unsigned char x, unsigned char y, unsigned char tile, unsigned char attr)
{
    /* 2x2 metasprite; attr bit 6 mirrors it horizontally (tile columns swap). */
    --y;                                    /* OAM Y is one line above the first drawn line */
    k = (attr & 0x40) ? 1 : 0;
    OAM[oam_i] = y;       OAM[oam_i + 1] = tile + k;     OAM[oam_i + 2] = attr; OAM[oam_i + 3] = x;
    OAM[oam_i + 4] = y;   OAM[oam_i + 5] = tile + 1 - k; OAM[oam_i + 6] = attr; OAM[oam_i + 7] = x + 8;
    y += 8;
    OAM[oam_i + 8] = y;   OAM[oam_i + 9] = tile + 2 + k; OAM[oam_i + 10] = attr; OAM[oam_i + 11] = x;
    OAM[oam_i + 12] = y;  OAM[oam_i + 13] = tile + 3 - k; OAM[oam_i + 14] = attr; OAM[oam_i + 15] = x + 8;
    oam_i += 16;
}

static void spr8(unsigned char x, unsigned char y, unsigned char tile, unsigned char attr)
{
    OAM[oam_i] = y - 1; OAM[oam_i + 1] = tile; OAM[oam_i + 2] = attr; OAM[oam_i + 3] = x;
    oam_i += 4;
}

static void oam_finish(void)
{
    dbg.sprites = oam_i >> 2;
    for (k = oam_i; k < oam_last; k += 4) OAM[k] = 0xFF;
    oam_last = oam_i;
    oam_i = 0;
}

static void oam_hide_all(void)
{
    oam_i = 0;
    oam_last = 0;
    k = 0;
    do { OAM[k] = 0xFF; k += 4; } while (k);
}

/* ------------------------------------------------------------------ level and collision */
static unsigned char cell(unsigned char x, unsigned char y)
{
    if (y < LEVEL_TOP || y >= LEVEL_TOP + LEVEL_ROWS * 16) return 0;
    return mt_flags[map[((y - LEVEL_TOP) & 0xF0) + (x >> 4)]];
}

static void hud_numbers(void)
{
    fmt(deaths, 2);
    vb_text(8, HUD_ROW + 1, num, 2);
    fmt(seconds, 3);
    vb_text(28, HUD_ROW + 1, num, 3);
}

static void reset_actors(void)
{
    hx = (unsigned int)level_start[level * 2] << 8;
    hy = (unsigned int)level_start[level * 2 + 1] << 8;
    px = level_start[level * 2];
    py = level_start[level * 2 + 1];
    hvx = hvy = 0;
    ground = was_ground = 1;
    coyote = jbuf = 0;
    facing = 0;
    anim = 0;
    nbeetles = level_beetle_n[level];
    for (k = 0; k < nbeetles; ++k) {
        bx[k] = level_beetles[(level * MAX_BEETLES + k) * 2];
        by[k] = level_beetles[(level * MAX_BEETLES + k) * 2 + 1];
        bdir[k] = 0;
    }
}

static void load_level(void)
{
    ppu_off();
    oam_hide_all();
    map = level_maps + (unsigned int)level * (LEVEL_COLS * LEVEL_ROWS);
    vram_addr(NT);
    for (k = 0; k < 128; ++k) PPU_DATA = 0;                 /* HUD rows */
    for (j = 0; j < LEVEL_ROWS * 16; j += 16) {
        for (n = 0; n < 4; n += 2) {                         /* top then bottom tile row */
            for (i = 0; i < 16; ++i) {
                k = map[j + i] << 2;
                PPU_DATA = mt_tiles[k + n];
                PPU_DATA = mt_tiles[k + n + 1];
            }
        }
    }
    vram_addr(NT + 0x3C0);
    for (k = 0; k < 64; ++k) PPU_DATA = level_attr[level * 64 + k];
    vram_addr(NT + HUD_ROW * 32 + 1);
    PPU_DATA = '1' + level;
    PPU_DATA = ' ';
    for (k = 0; k < 13; ++k) PPU_DATA = level_names[level * 16 + k];
    vram_text(1, HUD_ROW + 1, "DEATHS 00");
    vram_text(23, HUD_ROW + 1, "TIME 000");
    for (k = 0; k < LEVEL_COLS * LEVEL_ROWS; ++k) {          /* find the goal for the flourish */
        if (mt_flags[map[k]] & F_GOAL) {
            goal_x = (k & 15) << 4;
            goal_y = LEVEL_TOP + (k & 0xF0);
        }
    }
    for (k = 0; k < 32; ++k) pal_buf[k] = palettes[k];
    reset_actors();
    hud_numbers();
    ppu_on();
    dbg.level = level + 1;
    dbg.level_hash = level_hash[level];
    scene = SCENE_PLAY;                                      /* publish only once the screen is up */
}

static void draw_title(void)
{
    ppu_off();
    oam_hide_all();
    vram_addr(NT);
    for (addr = 0; addr < 1024; ++addr) PPU_DATA = title_nam[addr];
    for (k = 0; k < 32; ++k) pal_buf[k] = palettes[k];
    ppu_on();
    t = 0;
    scene = SCENE_TITLE;
}

static void draw_end(void)
{
    ppu_off();
    oam_hide_all();
    clear_screen();
    for (k = 0; k < 16; ++k) {
        put_metatile_vram(k, 13, MT_GRASS);
        put_metatile_vram(k, 14, MT_DIRT);
    }
    put_metatile_vram(3, 12, MT_BLOOM);
    put_metatile_vram(12, 12, MT_BLOOM);
    vram_addr(NT + 0x3C0 + 6 * 8);                           /* attribute row with the blooms */
    for (k = 0; k < 8; ++k) PPU_DATA = (k == 1) ? 0x0C : (k == 6) ? 0x03 : 0x00;   /* bloom quadrants use palette 3 */
    vram_text(8, 7, "ALL LANTERNS LIT");
    vram_text(11, 11, "TIME");
    fmt(seconds, 3);
    vram_text(17, 11, num);
    vram_text(11, 13, "DEATHS");
    fmt(deaths, 2);
    vram_text(18, 13, num);
    vram_text(11, 18, "PRESS START");
    for (k = 0; k < 32; ++k) pal_buf[k] = palettes[k];
    ppu_on();
    t = 0;
    sfx_play(SFX_END);
    scene = SCENE_END;
}

/* ------------------------------------------------------------------ hero physics */
static void hero_input(void)
{
    if (pad & PAD_RIGHT) {
        facing = 0;
        if (hvx < 0) hvx += TURN_ACCEL;
        else hvx += ground ? ACCEL : AIR_ACCEL;
        if (hvx > RUN_MAX) hvx = RUN_MAX;
    } else if (pad & PAD_LEFT) {
        facing = 1;
        if (hvx > 0) hvx -= TURN_ACCEL;
        else hvx -= ground ? ACCEL : AIR_ACCEL;
        if (hvx < -RUN_MAX) hvx = -RUN_MAX;
    } else if (ground) {
        if (hvx > FRICTION) hvx -= FRICTION;
        else if (hvx < -FRICTION) hvx += FRICTION;
        else hvx = 0;
    }
    if (pressed & PAD_A) jbuf = BUFFER_FRAMES;
    else if (jbuf) --jbuf;
    if (ground) coyote = COYOTE_FRAMES;
    else if (coyote) --coyote;
    if (jbuf && coyote) {
        hvy = -JUMP_VEL;
        jbuf = coyote = ground = 0;
        ++dbg.jumps;
        sfx_play(SFX_JUMP);
    }
    if (!(pad & PAD_A) && hvy < -JUMP_CUT) hvy = -JUMP_CUT;
}

static void hero_physics(void)
{
    /* gravity */
    if (hvy < 0 && (pad & PAD_A)) hvy += GRAV_HOLD;
    else hvy += GRAV_FALL;
    if (hvy > FALL_MAX) hvy = FALL_MAX;

    /* horizontal move, then resolve against solid cells */
    hx += hvx;
    if (hvx < 0 && hx > 0xF800) { hx = 0; hvx = 0; }        /* left screen edge (wrapped) */
    if (hx > 0xF000) { hx = 0xF000; hvx = 0; }              /* right screen edge */
    px = hx >> 8;
    if (hvx > 0) {
        tx = px + HB_R;
        if ((cell(tx, py + HB_T) | cell(tx, py + HB_B)) & F_SOLID) {
            px = (tx & 0xF0) - HB_R - 1;
            hx = (unsigned int)px << 8 | 0xFF;
            hvx = 0;
        }
    } else if (hvx < 0) {
        tx = px + HB_L;
        if ((cell(tx, py + HB_T) | cell(tx, py + HB_B)) & F_SOLID) {
            px = (tx & 0xF0) + 16 - HB_L;
            hx = (unsigned int)px << 8;
            hvx = 0;
        }
    }

    /* vertical move */
    hy += hvy;
    if (hvy < 0 && hy < 0x0800) { hy = 0x0800; hvy = 0; }  /* invisible ceiling above the HUD */
    py = hy >> 8;
    was_ground = ground;
    ground = 0;
    if (hvy > 0) {
        ty = py + HB_B;
        if ((cell(px + HB_L, ty) | cell(px + HB_R, ty)) & F_SOLID) {
            py = (ty & 0xF0) - 16;                           /* sank into the floor: stand on it */
            hy = (unsigned int)py << 8;
        }
    } else if (hvy < 0) {
        ty = py + HB_T;
        if ((cell(px + HB_L, ty) | cell(px + HB_R, ty)) & F_SOLID) {
            py = (ty & 0xF0) + 16 - HB_T;                    /* bumped a ceiling */
            hy = (unsigned int)py << 8;
            hvy = 0;
        }
    }
    if (hvy >= 0) {                                          /* feet on something solid? */
        ty = py + 16;
        if ((cell(px + HB_L, ty) | cell(px + HB_R, ty)) & F_SOLID) {
            ground = 1;
            hvy = 0;
            hy &= 0xFF00;
        }
    }
    if (ground && !was_ground) sfx_play(SFX_LAND);
}

static unsigned char thorn_at(unsigned char x, unsigned char y)
{
    return (cell(x, y) & F_HAZARD) && (((y - LEVEL_TOP) & 15) >= 7);
}

/* ------------------------------------------------------------------ beetles */
static void beetles_update(void)
{
    if (dbg.frame & 1) return;                               /* 0.5 px per frame */
    for (k = 0; k < nbeetles; ++k) {
        tx = bdir[k] ? bx[k] + 16 : bx[k] - 1;               /* the pixel column just ahead */
        if ((bdir[k] && bx[k] >= 240) || (!bdir[k] && bx[k] == 0)
            || (cell(tx, by[k] + 8) & F_SOLID) || !(cell(tx, by[k] + 16) & F_SOLID)) {
            bdir[k] ^= 1;                                    /* wall or edge ahead: turn round */
        } else if (bdir[k]) {
            ++bx[k];
        } else {
            --bx[k];
        }
    }
}

static unsigned char beetle_hit(void)
{
    for (k = 0; k < nbeetles; ++k) {
        if ((unsigned char)(bx[k] - px + 11) < 23 && (unsigned char)(by[k] - py + 11) < 23) return 1;
    }
    return 0;
}

/* ------------------------------------------------------------------ scenes */
static void start_game(void)
{
    level = 0;
    deaths = 0;
    seconds = 0;
    tsub = 0;
    dbg.deaths = dbg.restarts = dbg.spawns = dbg.cleared = dbg.cause = 0;
    dbg.jumps = 0;
    ++dbg.games;
    sfx_play(SFX_START);
    load_level();
}

static void die(unsigned char cause)
{
    dbg.cause = cause;
    ++deaths;
    dbg.deaths = deaths;
    hvy = -0x0300;
    t = 0;
    sfx_play(SFX_DIE);
    hud_numbers();
    scene = SCENE_DEAD;
}

static void tick_clock(void)
{
    if (++tsub == 60) {
        tsub = 0;
        ++seconds;
        hud_numbers();
    }
}

static void update_play(void)
{
    if (pressed & PAD_SELECT) {                              /* restart the level */
        ++dbg.restarts;
        reset_actors();
        sfx_play(SFX_SPAWN);
        return;
    }
    hero_input();
    hero_physics();
    beetles_update();
    tick_clock();
    if (py >= PIT_Y) {
        die(CAUSE_PIT);
    } else if (thorn_at(px + HB_L, py + HB_B) || thorn_at(px + HB_R, py + HB_B)
               || thorn_at(px + HB_L, py + 9) || thorn_at(px + HB_R, py + 9)) {
        die(CAUSE_THORNS);
    } else if (beetle_hit()) {
        die(CAUSE_BEETLE);
    } else if (cell(px + 8, py + 8) & F_GOAL) {
        t = 0;
        ++dbg.cleared;
        sfx_play(SFX_CLEAR);
        vb_metatile(goal_x, goal_y, MT_BLOOM);
        hvx = 0;
        scene = SCENE_CLEAR;
    }
}

static void update_dead(void)
{
    tick_clock();
    if (py < 240) {                                          /* hurt hop, then fall off screen */
        hvy += GRAV_FALL;
        hy += hvy;
        py = hy >> 8;
    }
    if (++t == DEATH_FRAMES) {
        ++dbg.spawns;
        reset_actors();
        sfx_play(SFX_SPAWN);
        scene = SCENE_PLAY;
    }
}

static void update_clear(void)
{
    n = pressed & PAD_START;                                 /* real input, before the scripted hops */
    ++t;
    pad = (t < 9 || (t >= 50 && t < 58)) ? PAD_A : 0;       /* two happy hops */
    pressed = (t == 1 || t == 50) ? PAD_A : 0;
    hero_input();
    hero_physics();
    pal_buf[14] = (t & 8) ? 0x38 : 0x28;                     /* lantern glow pulses */
    if (t == CLEAR_FRAMES || (t > CLEAR_SKIP && n)) {
        ++level;
        if (level == LEVEL_COUNT) draw_end();
        else load_level();
    }
}

static const signed char ring_x[8] = { 16, 11, 0, -11, -16, -11, 0, 11 };
static const signed char ring_y[8] = { 0, 11, 16, 11, 0, -11, -16, -11 };

static void draw_sprites(void)
{
    oam_i = 0;
    if (scene == SCENE_TITLE) {
        spr16(48, 192, ((t >> 4) & 1) ? SPR_HERO_IDLE : SPR_HERO_RUN2, 0);
    } else if (scene == SCENE_END) {
        j = t & 31;                                          /* a little hop every half second */
        j = j < 16 ? (j < 8 ? j : 16 - j) : 0;
        spr16(120, 192 - j, j ? SPR_HERO_JUMP : SPR_HERO_IDLE, 0);
    } else {
        if (scene == SCENE_DEAD) {
            if (py < 240) spr16(px, py, SPR_HERO_HURT, (t & 4) ? 3 : 0);
        } else {
            if (!ground) k = hvy < 0 ? SPR_HERO_JUMP : SPR_HERO_FALL;
            else if (hvx) k = ((++anim >> 3) & 1) ? SPR_HERO_RUN1 : SPR_HERO_RUN2;
            else k = SPR_HERO_IDLE;
            spr16(px, py, k, facing ? 0x40 : 0);
        }
        for (n = 0; n < nbeetles; ++n) {
            spr16(bx[n], by[n], ((bx[n] >> 2) & 1) ? SPR_BEETLE_1 : SPR_BEETLE_0, bdir[n] ? 0x01 : 0x41);
        }
        if (scene == SCENE_CLEAR && t < 96) {
            j = t < 40 ? 12 + (t >> 1) : 32;                 /* radius 12 -> 32 px: never 8 sparkles on one line */
            for (n = 0; n < 8; ++n) {
                spr8(goal_x + 4 + (signed char)((ring_x[n] * (signed char)j) >> 4),
                     goal_y + 4 + (signed char)((ring_y[n] * (signed char)j) >> 4),
                     ((t >> 2) & 1) ? SPR_SPARK_BIG : SPR_SPARK_SMALL, 2);
            }
        }
    }
    oam_finish();
}

static void dbg_update(void)
{
    ++dbg.frame;
    dbg.px = px;
    dbg.py = py;
    dbg.vx = (signed char)(hvx >> 4);
    dbg.vy = (signed char)(hvy >> 4);
    dbg.ground = ground;
    dbg.coyote = coyote;
    dbg.seconds = seconds;
    if (nbeetles) {
        dbg.bx = bx[0];
        dbg.by = by[0];
        dbg.bdir = bdir[0];
    } else {
        dbg.bx = dbg.by = dbg.bdir = 0;
    }
    dbg.scene = scene;
}

void main(void)
{
    sfx_init();
    draw_title();
    dbg_init();                                              /* magic last: the harness waits for it */
    for (;;) {
        pad = pad_read();
        pressed = pad & ~prev;
        prev = pad;
        switch (scene) {
        case SCENE_TITLE:
            ++t;
            if ((t & 31) == 0) vb_text(TITLE_PRESS_X, TITLE_PRESS_Y, (t & 32) ? "           " : "PRESS START", TITLE_PRESS_LEN);
            if (pressed & PAD_START) start_game();
            break;
        case SCENE_PLAY:
            update_play();
            break;
        case SCENE_DEAD:
            update_dead();
            break;
        case SCENE_CLEAR:
            update_clear();
            break;
        default:
            ++t;
            if (t > 40 && (pressed & PAD_START)) {
                sfx_play(SFX_START);
                draw_title();
            }
            break;
        }
        draw_sprites();
        sfx_update();
        dbg_update();
        vbuf[vb_n] = 0xFF;
        ppu_wait_nmi();
        vb_n = 0;
    }
}
