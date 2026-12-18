/* PSG (SN76489) sound effects: two tone channels and the noise channel, one effect at a time. */
#ifndef SOUND_H
#define SOUND_H
#include <stdint.h>

enum { SFX_NONE = 0, SFX_STEP, SFX_PUSH, SFX_BUMP, SFX_SOCKET, SFX_TICK, SFX_CAUGHT, SFX_TIMEUP, SFX_CLEAR,
       SFX_START, SFX_BONUS, SFX_RESTART, SFX_COUNT };

void sound_init(void);
void sfx_play(uint8_t id);    /* starts an effect unless a higher-priority one is still playing */
void sound_update(void);      /* call once per frame */
extern uint8_t sfx_last;
extern uint16_t sfx_started;

#endif
