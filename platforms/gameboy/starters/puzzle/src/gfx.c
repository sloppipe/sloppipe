#include <gb/gb.h>
#include <gb/cgb.h>
#include <string.h>
#include "gfx.h"
#include "tiles.h"
#include "tile_ids.h"

uint8_t gfx_cgb;

#ifdef TARGET_GBC
/* Colour index 0 is the lightest shade and 3 the darkest in every palette, matching the DMG
 * shades the art is drawn in, so the game reads the same in colour and in grey. */
static const palette_color_t bg_pal[8 * 4] = {
    RGB8(232, 240, 200), RGB8(176, 208, 120), RGB8( 88, 144,  64), RGB8( 32,  56,  32), /* floor */
    RGB8(240, 224, 200), RGB8(184, 160, 128), RGB8(112,  88,  72), RGB8( 40,  32,  32), /* wall */
    RGB8(255, 248, 176), RGB8(248, 208,  72), RGB8(200, 128,  40), RGB8( 72,  40,  16), /* sun */
    RGB8(232, 240, 200), RGB8(240, 176, 120), RGB8(192,  96,  56), RGB8( 56,  24,  16), /* pot */
    RGB8(255, 248, 176), RGB8(136, 208,  88), RGB8(192,  96,  56), RGB8( 48,  32,  16), /* pot in sun */
    RGB8(255, 248, 176), RGB8(248, 144, 184), RGB8(192,  96,  56), RGB8( 56,  24,  40), /* bloom */
    RGB8(255, 248, 176), RGB8(200, 184, 152), RGB8( 96,  96, 144), RGB8( 24,  24,  64), /* text */
    RGB8(120, 168,  88), RGB8( 72, 128,  64), RGB8( 40,  88,  48), RGB8( 16,  40,  24), /* hedge */
};
static const palette_color_t bg_sun_bright[4] = {
    RGB8(255, 255, 232), RGB8(255, 232, 120), RGB8(240, 160,  48), RGB8( 72,  40,  16),
};
static const palette_color_t bg_bloom_bright[4] = {
    RGB8(255, 255, 232), RGB8(255, 184, 216), RGB8(208, 112,  64), RGB8( 56,  24,  40),
};
static const palette_color_t obj_pal[3 * 4] = {
    RGB8(  0,   0,   0), RGB8(248, 208, 168), RGB8(136,  88,  56), RGB8( 32,  24,  24), /* gardener */
    RGB8(  0,   0,   0), RGB8(240, 176, 120), RGB8(192,  96,  56), RGB8( 56,  24,  16), /* pot */
    RGB8(  0,   0,   0), RGB8(255, 255, 255), RGB8(255, 224,  96), RGB8(240, 128,  32), /* sparkle */
};
#endif

void gfx_init(void)
{
    DISPLAY_OFF;
    gfx_cgb = 0;
#ifdef TARGET_GBC
    if (_cpu == CGB_TYPE) {
        gfx_cgb = 1;
        set_bkg_palette(0, 8, bg_pal);
        set_sprite_palette(0, 3, obj_pal);
    }
#endif
    BGP_REG = DMG_PALETTE(DMG_WHITE, DMG_LITE_GRAY, DMG_DARK_GRAY, DMG_BLACK);
    OBP0_REG = DMG_PALETTE(DMG_WHITE, DMG_LITE_GRAY, DMG_DARK_GRAY, DMG_BLACK);
    OBP1_REG = DMG_PALETTE(DMG_WHITE, DMG_LITE_GRAY, DMG_DARK_GRAY, DMG_BLACK);
    set_bkg_data(0, TILE_BG_COUNT, tiles_tiles);
    set_sprite_data(SPR_VRAM, TILE_SPR_COUNT, tiles_tiles + (uint16_t)TILE_BG_COUNT * 16u);
    SPRITES_8x8;
    SHOW_BKG;
    SHOW_SPRITES;
    HIDE_WIN;
}

void gfx_block(uint8_t x, uint8_t y, uint8_t w, uint8_t h, uint8_t first_tile, uint8_t pal)
{
    uint8_t row[20];
    uint8_t i, j;
    for (j = 0; j < h; j++) {
        for (i = 0; i < w; i++) row[i] = first_tile + j * w + i;
        set_bkg_tiles(x, y + j, w, 1, row);
#ifdef TARGET_GBC
        if (gfx_cgb) {
            memset(row, pal, w);
            set_bkg_attributes(x, y + j, w, 1, row);
        }
#else
        (void)pal;
#endif
    }
}

void gfx_clear(uint8_t pal)
{
    fill_bkg_rect(0, 0, 20, 18, T_FONT);
#ifdef TARGET_GBC
    if (gfx_cgb) {
        VBK_REG = VBK_ATTRIBUTES;
        fill_bkg_rect(0, 0, 20, 18, pal);
        VBK_REG = VBK_TILES;
    }
#else
    (void)pal;
#endif
}

void gfx_meta(uint8_t cx, uint8_t cy, uint8_t first_tile, uint8_t pal)
{
    gfx_block(cx * 2, BOARD_Y + cy * 2, 2, 2, first_tile, pal);
}

static uint8_t glyph(char c)
{
    const char *p = FONT_PUNCT;
    uint8_t i = 0;
    if (c >= '0' && c <= '9') return T_FONT + T_FONT_DIGIT + (c - '0');
    if (c >= 'A' && c <= 'Z') return T_FONT + T_FONT_ALPHA + (c - 'A');
    if (c >= 'a' && c <= 'z') return T_FONT + T_FONT_ALPHA + (c - 'a');
    while (p[i]) {
        if (p[i] == c) return T_FONT + T_FONT_PUNCT + i;
        i++;
    }
    return T_FONT;  /* space and anything unknown */
}

void gfx_text(uint8_t x, uint8_t y, const char *s)
{
    uint8_t t;
    while (*s && x < 20) {
        t = glyph(*s++);
        set_bkg_tile_xy(x++, y, t);
    }
}

void gfx_number(uint8_t x, uint8_t y, uint16_t v, uint8_t digits)
{
    char buf[6];
    uint8_t i = digits;
    buf[digits] = 0;
    while (i) {
        buf[--i] = '0' + (v % 10);
        v /= 10;
    }
    gfx_text(x, y, buf);
}

void gfx_hud_line(void)
{
    fill_bkg_rect(0, 1, 20, 1, T_HUD_LINE);
}

/* A 16x16 object from four 8x8 sprites. flip mirrors it horizontally (tiles swap sides). */
void gfx_sprite16(uint8_t n, uint8_t tile, uint8_t flip, uint8_t pal, int16_t x, int16_t y)
{
    uint8_t prop = flip ? S_FLIPX : 0;
    uint8_t l = flip ? 1 : 0, r = flip ? 0 : 1;
#ifdef TARGET_GBC
    if (gfx_cgb) prop |= pal;
#else
    (void)pal;
#endif
    set_sprite_tile(n + 0, tile + l);
    set_sprite_tile(n + 1, tile + r);
    set_sprite_tile(n + 2, tile + 2 + l);
    set_sprite_tile(n + 3, tile + 2 + r);
    set_sprite_prop(n + 0, prop);
    set_sprite_prop(n + 1, prop);
    set_sprite_prop(n + 2, prop);
    set_sprite_prop(n + 3, prop);
    move_sprite(n + 0, x + 8, y + 16);
    move_sprite(n + 1, x + 16, y + 16);
    move_sprite(n + 2, x + 8, y + 24);
    move_sprite(n + 3, x + 16, y + 24);
}

void gfx_hide16(uint8_t n)
{
    hide_sprite(n); hide_sprite(n + 1); hide_sprite(n + 2); hide_sprite(n + 3);
}

/* Victory flash. DMG: lighten the whole background palette. CGB: brighten the sun and bloom. */
void gfx_flash(uint8_t on)
{
#ifdef TARGET_GBC
    if (gfx_cgb) {
        gfx_sun_glow(on);
        return;
    }
#endif
    BGP_REG = on ? DMG_PALETTE(DMG_WHITE, DMG_WHITE, DMG_LITE_GRAY, DMG_BLACK)
                 : DMG_PALETTE(DMG_WHITE, DMG_LITE_GRAY, DMG_DARK_GRAY, DMG_BLACK);
}

void gfx_sun_glow(uint8_t on)
{
#ifdef TARGET_GBC
    if (!gfx_cgb) return;
    set_bkg_palette(PAL_SUN, 1, on ? bg_sun_bright : bg_pal + PAL_SUN * 4);
    set_bkg_palette(PAL_BLOOM, 1, on ? bg_bloom_bright : bg_pal + PAL_BLOOM * 4);
#else
    (void)on;
#endif
}
