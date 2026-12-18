/* Sound effects on the Game Boy APU (no driver): pulse 1, pulse 2 and noise.
 * Call sound_update() once per frame. Melodies run from a tiny per-frame sequencer. */
#ifndef SOUND_H
#define SOUND_H
#include <stdint.h>

enum { SFX_NONE = 0, SFX_STEP, SFX_PUSH, SFX_BUMP, SFX_SUN, SFX_UNDO, SFX_RESTART, SFX_WIN, SFX_START, SFX_END };

void sound_init(void);
void sound_play(uint8_t sfx);
void sound_update(void);

#endif
