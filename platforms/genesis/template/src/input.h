#ifndef INPUT_H
#define INPUT_H

#include <genesis.h>

/* Pad 1 input: edge-triggered presses with a release guard across scene changes. */
extern u16 inp_cur;      /* buttons held now (minus locked ones) */
extern u16 inp_press;    /* fresh presses this frame (zero while locked) */

void input_init(void);   /* once at boot: installs the VBlank pad sampler, then locks */
void inp_update(void);   /* once per frame, right after SYS_doVBlankProcess() */
void inp_lock(void);     /* ignore buttons held now until they are released (call on scene entry) */

#define BTN_DIR (BUTTON_UP | BUTTON_DOWN | BUTTON_LEFT | BUTTON_RIGHT)

#endif
