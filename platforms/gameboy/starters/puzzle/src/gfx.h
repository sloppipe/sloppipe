/* Graphics: tiles, colour palettes, the 16x16 board cells, text and sprites. */
#ifndef GFX_H
#define GFX_H
#include <stdint.h>

/* Background palette slots (CGB). The DMG build ignores them and shows the 4 shades. */
enum { PAL_FLOOR = 0, PAL_WALL, PAL_SUN, PAL_POT, PAL_POT_SUN, PAL_BLOOM, PAL_TEXT, PAL_HEDGE };
/* Sprite palette slots (CGB) */
enum { OPAL_HOG = 0, OPAL_POT, OPAL_SPARK };

#define BOARD_Y 2               /* board starts at tile row 2 (rows 0-1 are the HUD) */

extern uint8_t gfx_cgb;          /* 1 when CGB colour features are active */

void gfx_init(void);
void gfx_clear(uint8_t pal);
void gfx_meta(uint8_t cx, uint8_t cy, uint8_t first_tile, uint8_t pal);
void gfx_text(uint8_t x, uint8_t y, const char *s);
void gfx_number(uint8_t x, uint8_t y, uint16_t v, uint8_t digits);
void gfx_block(uint8_t x, uint8_t y, uint8_t w, uint8_t h, uint8_t first_tile, uint8_t pal);
void gfx_hud_line(void);
void gfx_sprite16(uint8_t first_oam, uint8_t tile, uint8_t flip, uint8_t pal, int16_t x, int16_t y);
void gfx_hide16(uint8_t first_oam);
void gfx_flash(uint8_t on);
void gfx_sun_glow(uint8_t on);

#endif
