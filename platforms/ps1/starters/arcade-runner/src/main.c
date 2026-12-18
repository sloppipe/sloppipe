/*
 * Prism Lanes: a pseudo-3D lane runner for the original PlayStation (PSn00bSDK).
 * Steer a hover ship across five lanes, collect prisms, dodge barriers, reach the finish line.
 * Three shields; retry from the result screen. Original code, art (art/sprites.txt), course
 * (levels/course.txt) and sound (audio/sfx.txt).
 *
 * Controls: LEFT/RIGHT change lane, START (or CROSS) start/retry, START pause, SELECT title.
 */
#include <stdint.h>
#include <stddef.h>
#include <psxgpu.h>
#include <psxapi.h>
#include <psxpad.h>
#include <psxspu.h>
#include <hwregs_c.h>

#include "tuning.h"
#include "gt_debug.h"
#include "sprites.h"
#include "sfx.h"
#include "course.h"

#ifndef GAME_TITLE
#define GAME_TITLE "PRISM LANES"
#endif

/* ------------------------------------------------------------------ debug block (write-only) */
volatile GtDebug gt_debug __attribute__((aligned(4))) = { { 'G', 'T', 'P', 'S', '1', 'D', 'B', 'G' }, { 0 } };

/* ------------------------------------------------------------------ screen + render context */
#define SCR_W 320
#define SCR_H 240
#define OT_LEN 32
#define PRIBUF 49152
#define HY 76          /* horizon line */
#define PY 206         /* screen y of the ship's road plane (z = 0) */
#define CAM_D 1024     /* projection distance */
#define LANE_W 52      /* lane width in pixels at z = 0 */

typedef struct {
    DISPENV disp;
    DRAWENV draw;
    uint32_t ot[OT_LEN];
    uint8_t buf[PRIBUF];
} RenderBuffer;

static RenderBuffer rb[2];
static int cur;
static uint8_t *nextp;
static TIM_IMAGE tim;
static int tpage_tex;

static void *prim(int z, size_t size)
{
    uint8_t *p = nextp;
    if (z < 0) z = 0;
    if (z > OT_LEN - 1) z = OT_LEN - 1;
    if (nextp + size > rb[cur].buf + PRIBUF) return NULL;
    addPrim(&rb[cur].ot[z], p);
    nextp += size;
    return p;
}

static void text(int x, int y, const char *s)
{
    if (nextp + 16 * 64 > rb[cur].buf + PRIBUF) return;
    nextp = (uint8_t *)FntSort(&rb[cur].ot[0], nextp, x, y, s);
}

/* ------------------------------------------------------------------ small helpers */
static int isqrt(int v) { int r = 0; while ((r + 1) * (r + 1) <= v) r++; return r; }

static int sin_tab[64];   /* one cycle, amplitude 4096 */
static void init_sin(void)
{
    /* integer parabola approximation of sine: deterministic, no float on the R3000 */
    for (int i = 0; i < 64; i++) {
        int x = (i % 32) * 4096 / 32;          /* 0..4096 over a half cycle */
        int v = 4 * x * (4096 - x) / 4096;     /* 0..4096 */
        sin_tab[i] = i < 32 ? v : -v;
    }
}

static void fmt_num(char *d, unsigned v, int digits)
{
    for (int i = digits - 1; i >= 0; i--) { d[i] = '0' + v % 10; v /= 10; }
    d[digits] = 0;
}

static char *cat(char *d, const char *s) { while (*s) *d++ = *s++; *d = 0; return d; }

/* ------------------------------------------------------------------ block font (3x5) */
static const char glyph_chars[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!-";
static const uint16_t glyph_bits[] = {0x5bea, 0x3aeb, 0x624e, 0x3b6b, 0x72cf, 0x12cf, 0x6b4e, 0x5bed, 0x7497, 0x2b24, 0x5aed, 0x7249, 0x5bff, 0x5b6b, 0x2b6a, 0x12eb, 0x676a, 0x5aeb, 0x388e, 0x2497, 0x7b6d, 0x2b6d, 0x5fed, 0x5aad, 0x24ad, 0x72a7, 0x7b6f, 0x749a, 0x72a3, 0x38a3, 0x49ed, 0x38cf, 0x7bce, 0x24a7, 0x7bef, 0x39ef, 0x2092, 0x01c0};

static void big_text(int cy, const char *s, int cell, int r, int g, int b, int wave)
{
    int n = 0; while (s[n]) n++;
    int w = n * 4 * cell - cell;
    while (w > SCR_W - 8 && cell > 2) { cell--; w = n * 4 * cell - cell; }
    int x0 = (SCR_W - w) / 2;
    for (int i = 0; s[i]; i++) {
        int gi = -1;
        for (int k = 0; glyph_chars[k]; k++) if (glyph_chars[k] == s[i]) gi = k;
        if (gi < 0) continue;
        int dy = wave ? (sin_tab[(wave + i * 6) & 63] * 3) >> 12 : 0;
        for (int py = 0; py < 5; py++)
            for (int px = 0; px < 3; px++) {
                if (!(glyph_bits[gi] >> (py * 3 + px) & 1)) continue;
                int x = x0 + i * 4 * cell + px * cell, y = cy + py * cell + dy;
                TILE *sh = prim(1, sizeof(TILE));
                if (sh) { setTile(sh); setXY0(sh, x + 2, y + 2); setWH(sh, cell, cell); setRGB0(sh, 20, 8, 40); }
                POLY_G4 *q = prim(0, sizeof(POLY_G4));
                if (!q) continue;
                setPolyG4(q);
                setXY4(q, x, y, x + cell, y, x, y + cell, x + cell, y + cell);
                int k = py * 40;
                setRGB0(q, r, g, b); setRGB1(q, r, g, b);
                setRGB2(q, r * (200 - k) / 256, g * (200 - k) / 256, b * (240 - k) / 256);
                setRGB3(q, r * (200 - k) / 256, g * (200 - k) / 256, b * (240 - k) / 256);
            }
    }
}

/* ------------------------------------------------------------------ sound */
static int sfx_addr[SFX_COUNT];
static int next_voice;

static void sound_init(void)
{
    SpuInit();
    SPU_MASTER_VOL_L = 0x3fff;
    SPU_MASTER_VOL_R = 0x3fff;
    /* the whole bank in one DMA transfer, right after psxspu's reserved area */
    SpuSetTransferMode(SPU_TRANSFER_BY_DMA);
    SpuSetTransferStartAddr(0x1010);
    SpuWrite((const uint32_t *)sfx_bank, SFX_BANK_BYTES);
    SpuIsTransferCompleted(SPU_TRANSFER_WAIT);
    for (int i = 0; i < SFX_COUNT; i++) sfx_addr[i] = 0x1010 + sfx_offset[i];
}

static void sfx(int id)
{
    int ch = next_voice;
    next_voice = (next_voice + 1) & 3;
    SpuSetKey(0, 1 << ch);
    SPU_CH_FREQ(ch) = getSPUSampleRate(SFX_RATE);
    SPU_CH_ADDR(ch) = getSPUAddr(sfx_addr[id - 1]);
    SPU_CH_VOL_L(ch) = 0x3000;
    SPU_CH_VOL_R(ch) = 0x3000;
    SPU_CH_ADSR1(ch) = 0x00ff;
    SPU_CH_ADSR2(ch) = 0x0000;
    SpuSetKey(1, 1 << ch);
    gt_debug.f[DBG_SFX_LAST] = id;
    gt_debug.f[DBG_SFX_COUNT]++;
}

/* ------------------------------------------------------------------ game state */
static int scene = SCENE_BOOT;
static int paused, lane, ship_x, gems, shields, score, resolved, hits, bumps, attempts;
static int frames, clears, overs, invuln, best, lag, shake, result_t, title_t;
static int dist;               /* distance travelled this run (world units) */
static uint8_t taken[COURSE_ROWS];
static uint16_t pad_now, pad_prev;

#define MAXSPARK 12
static struct { int x, y, vx, vy, life; } spark[MAXSPARK];

static void add_sparks(int x, int y)
{
    for (int i = 0, n = 0; i < MAXSPARK && n < 6; i++) {
        if (spark[i].life) continue;
        spark[i].x = x << 4; spark[i].y = y << 4;
        spark[i].vx = (n - 3) * 10 + 5; spark[i].vy = -40 - (n % 3) * 12;
        spark[i].life = 22; n++;
    }
}

static void start_run(void)
{
    scene = SCENE_PLAY;
    paused = 0; lane = 2; ship_x = 0; gems = 0; shields = SHIELDS; score = 0; resolved = 0;
    hits = 0; bumps = 0; frames = 0; invuln = 0; shake = 0; dist = 0; result_t = 0;
    for (int i = 0; i < COURSE_ROWS; i++) taken[i] = 0;
    for (int i = 0; i < MAXSPARK; i++) spark[i].life = 0;
    attempts++;
}

static int pressed(uint16_t m) { return (pad_now & m) && !(pad_prev & m); }

static void finish(int won)
{
    scene = won ? SCENE_CLEAR : SCENE_OVER;
    result_t = 0;
    if (won) { score += shields * SHIELD_BONUS; clears++; sfx(SFX_CLEAR); }
    else { overs++; sfx(SFX_OVER); }
    if (score > best) best = score;
}

static void update_play(void)
{
    if (pressed(PAD_START)) paused = !paused;
    if (pressed(PAD_SELECT)) { scene = SCENE_TITLE; title_t = 0; return; }
    if (paused) return;
    frames++;
    if (pressed(PAD_LEFT)) { if (lane > 0) { lane--; sfx(SFX_MOVE); } else bumps++; }
    if (pressed(PAD_RIGHT)) { if (lane < 4) { lane++; sfx(SFX_MOVE); } else bumps++; }
    ship_x += ((lane - 2) * 256 - ship_x) / LANE_SLIDE;
    if (invuln) invuln--;
    if (shake) shake--;
    dist += SPEED;
    /* resolve every row that has reached the ship's plane, in order */
    while (resolved < COURSE_ROWS && START_GAP + resolved * ROW_SPACING <= dist) {
        int r = course_rows[resolved];
        if ((r >> lane) & 1) {
            taken[resolved] |= 1 << lane;
            gems++; score += GEM_POINTS; sfx(SFX_GEM);
            add_sparks(SCR_W / 2 + ((ship_x * LANE_W) >> 8), PY - 16);
        }
        if ((r >> (8 + lane)) & 1) {
            if (!invuln) {
                shields--; hits++; invuln = INVULN_FRAMES; shake = 12; sfx(SFX_HIT);
            }
        }
        resolved++;
        if (shields <= 0) { finish(0); return; }
    }
    if (dist >= START_GAP + COURSE_ROWS * ROW_SPACING + FINISH_GAP) finish(1);
    for (int i = 0; i < MAXSPARK; i++)
        if (spark[i].life) { spark[i].x += spark[i].vx; spark[i].y += spark[i].vy; spark[i].vy += 4; spark[i].life--; }
}

static void update(void)
{
    switch (scene) {
    case SCENE_BOOT: scene = SCENE_TITLE; break;
    case SCENE_TITLE:
        title_t++;
        dist += SPEED / 2;   /* attract-mode scroll */
        if (pressed(PAD_START) || pressed(PAD_CROSS)) start_run();
        break;
    case SCENE_PLAY: update_play(); break;
    default:
        result_t++;
        if (result_t >= RESULT_LOCK && (pressed(PAD_START) || pressed(PAD_CROSS))) start_run();
        else if (result_t >= RESULT_LOCK && pressed(PAD_SELECT)) { scene = SCENE_TITLE; title_t = 0; }
        break;
    }
}

static void publish(void)
{
    volatile uint16_t *f = gt_debug.f;
    f[DBG_SCENE] = scene; f[DBG_PAUSED] = paused; f[DBG_LANE] = lane; f[DBG_GEMS] = gems;
    f[DBG_SHIELDS] = shields; f[DBG_SCORE] = score; f[DBG_RESOLVED] = resolved; f[DBG_ROWS] = COURSE_ROWS;
    f[DBG_HITS] = hits; f[DBG_BUMPS] = bumps; f[DBG_ATTEMPTS] = attempts; f[DBG_FRAMES] = frames;
    f[DBG_CLEARS] = clears; f[DBG_OVERS] = overs; f[DBG_INVULN] = invuln; f[DBG_COURSE_HASH] = COURSE_HASH;
    f[DBG_GEMS_TOTAL] = COURSE_GEMS; f[DBG_LAG] = lag; f[DBG_BEST] = best;
}

/* ------------------------------------------------------------------ drawing */
static int proj(int z) { return (CAM_D << 12) / (CAM_D + z); }          /* scale, 4096 = 1.0 */
static int sy(int s) { return HY + (((PY - HY) * s) >> 12); }
static int sx(int lanefx, int s) { return SCR_W / 2 + ((((lanefx * LANE_W) >> 8) * s) >> 12); }
static int zslot(int z) { int k = 3 + (z >> 8); return k > OT_LEN - 6 ? OT_LEN - 6 : k; }

static void fog(int z, int *r, int *g, int *b, int fr, int fg, int fb)
{
    int t = z <= 0 ? 0 : z >= Z_FAR ? 256 : z * 256 / Z_FAR;
    *r += ((fr - *r) * t) >> 8; *g += ((fg - *g) * t) >> 8; *b += ((fb - *b) * t) >> 8;
}

static void quad_f(int z, int x0, int y0, int x1, int y1, int x2, int y2, int x3, int y3, int r, int g, int b)
{
    POLY_F4 *q = prim(z, sizeof(POLY_F4));
    if (!q) return;
    setPolyF4(q); setXY4(q, x0, y0, x1, y1, x2, y2, x3, y3); setRGB0(q, r, g, b);
}

static void draw_sky(void)
{
    POLY_G4 *q = prim(OT_LEN - 1, sizeof(POLY_G4));
    if (q) {
        setPolyG4(q); setXY4(q, 0, 0, SCR_W, 0, 0, HY, SCR_W, HY);
        setRGB0(q, 18, 6, 44); setRGB1(q, 18, 6, 44); setRGB2(q, 190, 50, 120); setRGB3(q, 190, 50, 120);
    }
    /* banded sun sitting on the horizon */
    int R = 34, cx = SCR_W / 2, cy = HY - 6;
    for (int y = -R; y < 6; y += 3) {
        if (y > -12 && ((y + 40) / 3) % 2) continue;
        int hw = isqrt(R * R - y * y);
        TILE *t = prim(OT_LEN - 2, sizeof(TILE));
        if (!t) break;
        int k = (y + R) * 255 / (R + 6);
        setTile(t); setXY0(t, cx - hw, cy + y); setWH(t, hw * 2, 2);
        setRGB0(t, 255, 220 - k * 120 / 255, 60 + k * 40 / 255);
    }
    /* far ridge */
    static const int8_t ridge[] = { 0, 14, 6, 22, 10, 30, 4, 18, 26, 8, 16, 2, 24, 12, 20, 6, 0 };
    int n = sizeof ridge;
    for (int i = 0; i + 1 < n; i++) {
        int xa = i * SCR_W / (n - 1), xb = (i + 1) * SCR_W / (n - 1);
        quad_f(OT_LEN - 3, xa, HY - ridge[i], xb, HY - ridge[i + 1], xa, HY, xb, HY, 52, 18, 72);
    }
    TILE *g = prim(OT_LEN - 3, sizeof(TILE));
    if (g) { setTile(g); setXY0(g, 0, HY); setWH(g, SCR_W, SCR_H - HY); setRGB0(g, 22, 10, 40); }
}

static void draw_road(void)
{
    const int band = 384;
    int off = dist % (band * 2);
    for (int z0 = -256 - off; z0 < Z_FAR; z0 += band) {
        int z1 = z0 + band;
        int za = z0 < -256 ? -256 : z0;
        if (z1 <= za) continue;
        int sa = proj(za), sb = proj(z1);
        int ya = sy(sa), yb = sy(sb);
        if (ya == yb) continue;
        int stripe = ((z0 + off) / band) & 1;
        int r = stripe ? 60 : 48, g = stripe ? 46 : 36, b = stripe ? 118 : 100;
        fog(za, &r, &g, &b, 150, 40, 110);
        int slot = OT_LEN - 4;
        int ea = (5 * 256) / 2, xla = sx(-ea, sa), xra = sx(ea, sa), xlb = sx(-ea, sb), xrb = sx(ea, sb);
        quad_f(slot, xlb, yb, xrb, yb, xla, ya, xra, ya, r, g, b);
        /* rumble strips */
        int rr = stripe ? 240 : 255, rg = stripe ? 240 : 60, rbb = stripe ? 255 : 90;
        fog(za, &rr, &rg, &rbb, 150, 40, 110);
        int wa = (LANE_W * sa) >> 14, wb = (LANE_W * sb) >> 14;
        quad_f(slot - 1, xlb - wb, yb, xlb, yb, xla - wa, ya, xla, ya, rr, rg, rbb);
        quad_f(slot - 1, xrb, yb, xrb + wb, yb, xra, ya, xra + wa, ya, rr, rg, rbb);
        /* dashed lane lines */
        if (!stripe) {
            for (int l = -1; l <= 2; l++) {
                int lf = l * 256 - 128;
                int xa = sx(lf, sa), xb = sx(lf, sb);
                int ha = (sa >> 11) + 1, hb = (sb >> 11) + 1;
                int lr = 170, lg = 150, lb = 230;
                fog(za, &lr, &lg, &lb, 150, 40, 110);
                quad_f(slot - 1, xb - hb, yb, xb + hb, yb, xa - ha, ya, xa + ha, ya, lr, lg, lb);
            }
        }
    }
}

static void draw_gem(int z, int lanefx, int bob)
{
    int s = proj(z);
    int x = sx(lanefx, s), y = sy(s);
    int h = (30 * s) >> 12, w = h;
    if (h < 2) return;
    y -= h + ((sin_tab[bob & 63] * 4 * s) >> 24) + (h >> 2);
    POLY_FT4 *p = prim(zslot(z), sizeof(POLY_FT4));
    if (!p) return;
    setPolyFT4(p);
    setXY4(p, x - w / 2, y, x + w / 2, y, x - w / 2, y + h, x + w / 2, y + h);
    setUV4(p, SPR_GEM_U, SPR_GEM_V, SPR_GEM_U + SPR_GEM_W - 1, SPR_GEM_V,
           SPR_GEM_U, SPR_GEM_V + SPR_GEM_H - 1, SPR_GEM_U + SPR_GEM_W - 1, SPR_GEM_V + SPR_GEM_H - 1);
    setRGB0(p, 128, 128, 128);
    p->tpage = tpage_tex;
    p->clut = getClut(tim.crect->x, tim.crect->y);
}

static void draw_barrier(int z, int lanefx)
{
    int s = proj(z), s2 = proj(z + 160);
    int hw = (LANE_W * 220 / 256 * s) >> 13, hw2 = (LANE_W * 220 / 256 * s2) >> 13;
    int h = (26 * s) >> 12, h2 = (26 * s2) >> 12;
    int x = sx(lanefx, s), y = sy(s), x2 = sx(lanefx, s2), y2 = sy(s2);
    if (h < 1) return;
    int k = zslot(z);
    int r = 250, g = 120, b = 40, tr = 255, tg = 200, tb = 90;
    fog(z, &r, &g, &b, 150, 40, 110); fog(z, &tr, &tg, &tb, 150, 40, 110);
    quad_f(k, x2 - hw2, y2 - h2, x2 + hw2, y2 - h2, x - hw, y - h, x + hw, y - h, tr, tg, tb);   /* top */
    POLY_G4 *q = prim(k, sizeof(POLY_G4));
    if (!q) return;
    setPolyG4(q);
    setXY4(q, x - hw, y - h, x + hw, y - h, x - hw, y, x + hw, y);
    setRGB0(q, r, g, b); setRGB1(q, r, g, b); setRGB2(q, r / 3, g / 4, b / 3); setRGB3(q, r / 3, g / 4, b / 3);
    /* warning stripe */
    int sh = h / 3;
    if (sh > 0) quad_f(k, x - hw, y - h + sh, x + hw, y - h + sh, x - hw, y - h + 2 * sh - sh / 2, x + hw, y - h + 2 * sh - sh / 2, 30, 14, 40);
}

static void draw_finish(int z)
{
    if (z < -256 || z > Z_FAR) return;
    int s = proj(z), s2 = proj(z + 200);
    int y = sy(s), y2 = sy(s2);
    for (int i = 0; i < 10; i++) {
        int la = -640 + i * 128, lb = la + 128;
        int c = (i & 1) ? 250 : 30;
        quad_f(zslot(z), sx(la, s2), y2, sx(lb, s2), y2, sx(la, s), y, sx(lb, s), y, c, c, c);
    }
}

static void draw_objects(void)
{
    for (int i = resolved; i < COURSE_ROWS; i++) {
        int z = START_GAP + i * ROW_SPACING - dist;
        if (z > Z_FAR) break;
        int r = course_rows[i];
        for (int l = 0; l < 5; l++) {
            if ((r >> (8 + l)) & 1) draw_barrier(z, (l - 2) * 256);
            if (((r >> l) & 1) && !(taken[i] >> l & 1)) draw_gem(z, (l - 2) * 256, frames * 2 + i * 9 + l * 5);
        }
    }
    draw_finish(START_GAP + COURSE_ROWS * ROW_SPACING + FINISH_GAP - dist);
}

static void draw_ship(void)
{
    if (invuln && (invuln >> 2) & 1) return;   /* blink while invulnerable */
    int x = SCR_W / 2 + ((ship_x * LANE_W) >> 8);
    int lean = ((lane - 2) * 256 - ship_x) / 40;
    int w = 48, h = 26, y = PY - h + 4;
    quad_f(2, x - 22, PY + 2, x + 22, PY + 2, x - 16, PY + 7, x + 16, PY + 7, 12, 4, 24);  /* shadow */
    POLY_FT4 *p = prim(1, sizeof(POLY_FT4));
    if (!p) return;
    setPolyFT4(p);
    setXY4(p, x - w / 2 + lean, y - lean / 2, x + w / 2 + lean, y + lean / 2, x - w / 2, y + h, x + w / 2, y + h);
    setUV4(p, SPR_SHIP_U, SPR_SHIP_V, SPR_SHIP_U + SPR_SHIP_W - 1, SPR_SHIP_V,
           SPR_SHIP_U, SPR_SHIP_V + SPR_SHIP_H - 1, SPR_SHIP_U + SPR_SHIP_W - 1, SPR_SHIP_V + SPR_SHIP_H - 1);
    setRGB0(p, 128, 128, 128);
    p->tpage = tpage_tex;
    p->clut = getClut(tim.crect->x, tim.crect->y);
}

static void draw_sparks(void)
{
    for (int i = 0; i < MAXSPARK; i++) {
        if (!spark[i].life) continue;
        SPRT_8 *s = prim(1, sizeof(SPRT_8));
        if (!s) return;
        setSprt8(s); setXY0(s, (spark[i].x >> 4) - 4, (spark[i].y >> 4) - 4);
        setUV0(s, SPR_SPARK_U, SPR_SPARK_V); setRGB0(s, 128, 128, 128);
        setClut(s, tim.crect->x, tim.crect->y);
    }
    DR_TPAGE *t = prim(1, sizeof(DR_TPAGE));   /* SPRT uses the current texture page */
    if (t) setDrawTPage(t, 0, 1, tpage_tex);
}

static void draw_hud(void)
{
    char line[64], *p = line;
    char num[8];
    p = cat(p, "SCORE "); fmt_num(num, score, 5); p = cat(p, num);
    p = cat(p, "   GEMS "); fmt_num(num, gems, 2); p = cat(p, num); p = cat(p, "/"); fmt_num(num, COURSE_GEMS, 2); p = cat(p, num);
    text(8, 8, line);
    p = line; p = cat(p, "SHIELD ");
    for (int i = 0; i < SHIELDS; i++) p = cat(p, i < shields ? "#" : "-");
    text(236, 8, line);
    /* course progress bar */
    int total = START_GAP + COURSE_ROWS * ROW_SPACING + FINISH_GAP;
    int w = dist >= total ? 304 : dist * 304 / total;
    TILE *bg = prim(0, sizeof(TILE)), *fg = prim(0, sizeof(TILE));
    if (fg) { setTile(fg); setXY0(fg, 8, 20); setWH(fg, w, 3); setRGB0(fg, 120, 230, 255); }
    if (bg) { setTile(bg); setXY0(bg, 8, 20); setWH(bg, 304, 3); setRGB0(bg, 40, 20, 70); }
}

static void draw(void)
{
    draw_sky();
    draw_road();
    if (scene == SCENE_TITLE) {
        big_text(36, GAME_TITLE, 7, 120, 230, 255, title_t);
        if ((title_t >> 5) & 1 || title_t < 30) text(112, 150, "PRESS START");
        text(56, 196, "LEFT/RIGHT  CHANGE LANE");
        text(56, 208, "GET PRISMS, DODGE BARRIERS");
        text(4, 228, "ORIGINAL PSN00BSDK STARTER");
        return;
    }
    draw_objects();
    draw_sparks();
    draw_ship();
    draw_hud();
    if (scene == SCENE_PLAY && paused) {
        big_text(90, "PAUSED", 6, 255, 230, 120, 0);
        text(100, 140, "START TO RESUME");
    }
    if (scene == SCENE_PLAY && !paused && frames < 80) big_text(90, "GO!", 8, 120, 255, 160, frames);
    if (scene == SCENE_OVER || scene == SCENE_CLEAR) {
        char line[48], num[8], *p = line;
        if (scene == SCENE_CLEAR) big_text(64, "CLEAR!", 8, 120, 255, 160, result_t);
        else big_text(64, "GAME OVER", 6, 255, 90, 90, 0);
        p = cat(p, "SCORE "); fmt_num(num, score, 5); p = cat(p, num);
        p = cat(p, "  BEST "); fmt_num(num, best, 5); cat(p, num);
        text(80, 124, line);
        if (result_t >= RESULT_LOCK) text(84, 140, "PRESS X TO RETRY");
    }
}

/* ------------------------------------------------------------------ main loop */
static uint8_t pad_buf[2][34];

int main(int argc, const char **argv)
{
    (void)argc; (void)argv;
    ResetGraph(0);
    for (int i = 0; i < 2; i++) {
        SetDefDispEnv(&rb[i].disp, 0, i ? 0 : SCR_H, SCR_W, SCR_H);
        SetDefDrawEnv(&rb[i].draw, 0, i ? SCR_H : 0, SCR_W, SCR_H);
        setRGB0(&rb[i].draw, 0, 0, 0);
        rb[i].draw.isbg = 1;
        rb[i].draw.dtd = 1;
    }
    GetTimInfo(sprites_tim, &tim);
    LoadImage(tim.prect, tim.paddr);
    LoadImage(tim.crect, tim.caddr);
    DrawSync(0);
    tpage_tex = getTPage(0, 0, tim.prect->x, tim.prect->y);
    FntLoad(960, 0);
    init_sin();
    sound_init();
    InitPAD(pad_buf[0], 34, pad_buf[1], 34);
    StartPAD();
    ChangeClearPAD(0);
    cur = 0;
    nextp = rb[0].buf;
    ClearOTagR(rb[0].ot, OT_LEN);
    SetDispMask(1);
    int last_vb = VSync(-1);

    for (;;) {
        PADTYPE *pad = (PADTYPE *)pad_buf[0];
        pad_prev = pad_now;
        pad_now = (pad->stat == 0) ? (uint16_t)~pad->btn : 0;
        update();
        publish();
        draw();
        rb[cur].draw.ofs[0] = shake ? ((shake & 2) ? 3 : -3) : 0;
        rb[cur].draw.ofs[1] = shake ? ((shake & 4) ? 2 : -2) : 0;   /* PSn00bSDK: ofs is relative to clip */
        DrawSync(0);
        VSync(0);
        int vb = VSync(-1);
        if (vb - last_vb > 1 && scene == SCENE_PLAY && !paused) lag++;
        last_vb = vb;
        PutDispEnv(&rb[cur].disp);
        DrawOTagEnv(&rb[cur].ot[OT_LEN - 1], &rb[cur].draw);
        cur ^= 1;
        nextp = rb[cur].buf;
        ClearOTagR(rb[cur].ot, OT_LEN);
    }
    return 0;
}
