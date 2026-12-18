/* Tiny APU sound-effect player: each effect is a per-frame register script on up to two
 * channels (pulse 1, pulse 2, triangle, noise). sfx_update() runs once per game frame. */
#ifndef SOUND_H
#define SOUND_H

enum { SFX_NONE = 0, SFX_JUMP, SFX_LAND, SFX_DIE, SFX_CLEAR, SFX_START, SFX_SPAWN, SFX_END };

void sfx_init(void);
void sfx_play(unsigned char id);
void sfx_update(void);

#endif
