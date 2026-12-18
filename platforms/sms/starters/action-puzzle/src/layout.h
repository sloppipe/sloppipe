/* Screen layout per target. Coordinates are in 8x8 tiles relative to the visible screen; GBDK
 * adds the Game Gear's window offset (column 6, row 3 of the name table) to map writes itself.
 * Sprites take raw VDP coordinates, so SPR_OX/SPR_OY move screen pixels into the window.
 *
 *   Master System 32x24 tiles (256x192): title bar, framed 20x16-tile playfield on the left,
 *     side panel with score, time bar, orb lamps and a big lantern; help text below.
 *   Game Gear 20x18 tiles (160x144): one HUD row, the same 20x16-tile playfield edge to edge,
 *     one status row. Same rules and levels, laid out for the small screen.
 */
#ifndef LAYOUT_H
#define LAYOUT_H

#if defined(TARGET_GG)
#define TARGET_ID 2
#define SCR_W 20
#define SCR_H 18
#define PF_TX 0          /* playfield top-left, in tiles */
#define PF_TY 1
#define SPR_OX 48        /* = DEVICE_SPRITE_PX_OFFSET_X: VDP x of the window's left edge */
#define SPR_OY 23        /* = DEVICE_SPRITE_PX_OFFSET_Y: sprites draw one line below their Y */
#elif defined(TARGET_SMS)
#define TARGET_ID 1
#define SCR_W 32
#define SCR_H 24
#define PF_TX 1
#define PF_TY 3
#define SPR_OX 0
#define SPR_OY 255       /* -1 as a uint8_t */
#define PANEL_X 23       /* side panel column */
#else
#error "build with -DTARGET_SMS or -DTARGET_GG"
#endif

#define PF_PX (PF_TX * 8)   /* playfield top-left in screen pixels */
#define PF_PY (PF_TY * 8)

#endif
