/* NES hardware access for cc65 C. The routines marked (crt0.s) are in assembly. */
#ifndef NES_H
#define NES_H

#define PPU_CTRL   (*(volatile unsigned char *)0x2000)
#define PPU_MASK   (*(volatile unsigned char *)0x2001)
#define PPU_STATUS (*(volatile unsigned char *)0x2002)
#define PPU_ADDR   (*(volatile unsigned char *)0x2006)
#define PPU_DATA   (*(volatile unsigned char *)0x2007)
#define APU        ((volatile unsigned char *)0x4000)
#define APU_STATUS (*(volatile unsigned char *)0x4015)
#define OAM        ((unsigned char *)0x0200)   /* shadow OAM, DMA'd by NMI */

/* pad_read() bits */
#define PAD_A      0x80
#define PAD_B      0x40
#define PAD_SELECT 0x20
#define PAD_START  0x10
#define PAD_UP     0x08
#define PAD_DOWN   0x04
#define PAD_LEFT   0x02
#define PAD_RIGHT  0x01

#define CTRL_NMI      0x80
#define CTRL_SPR_1000 0x08   /* sprites use pattern table $1000, background $0000 */
#define MASK_ON       0x1E   /* show BG + sprites, including the left 8 px */

extern unsigned char nmi_frame;
#pragma zpsym("nmi_frame")
extern unsigned char nmi_ready;
#pragma zpsym("nmi_ready")
extern unsigned char ppu_mask;
#pragma zpsym("ppu_mask")
extern unsigned char ppu_ctrl;
#pragma zpsym("ppu_ctrl")
extern unsigned char pal_buf[32];
extern unsigned char vbuf[80];

void ppu_wait_nmi(void);          /* (crt0.s) upload this frame at the next vblank, then return */
unsigned char pad_read(void);     /* (crt0.s) controller 1 */

#endif
