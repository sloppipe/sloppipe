/* PSG sound effects for the SN76489 in both the Master System and the Game Gear.
 *
 * An effect is a list of steps. Each step lasts `dur` frames and sets tone channel 0, tone
 * channel 1 and the noise channel: a tone period of 0 or an attenuation of 15 silences that
 * voice. Period = 3579545 / (32 * Hz); attenuation 0 is loudest, 15 is off. The game asks for an
 * effect with sfx_play(); one plays at a time, and a lower-priority effect never cuts off a more
 * important one. Tune the tables below: they are the editable sound source.
 */
#include <gbdk/platform.h>
#include "sound.h"

typedef struct {
    uint8_t dur;
    uint16_t p0;  uint8_t a0;     /* tone channel 0 */
    uint16_t p1;  uint8_t a1;     /* tone channel 1 */
    uint8_t nz;   uint8_t an;     /* noise control (0x04 | rate = white noise) and its attenuation */
} step_t;

/* note periods */
#define C4 427
#define E4 339
#define G4 285
#define A4 254
#define C5 214
#define D5 190
#define E5 170
#define G5 143
#define A5 127
#define C6 107
#define E6 85
#define G6 71
#define C7 53
#define A3 508
#define C3 854
#define A2 1017

static const step_t s_step[]    = { {2, 0, 15, 0, 15, 0x05, 11}, {0} };
static const step_t s_push[]    = { {3, 760, 6, 0, 15, 0x06, 9}, {3, 900, 8, 0, 15, 0x06, 12}, {0} };
static const step_t s_bump[]    = { {4, A2, 5, 990, 8, 0, 15}, {4, A2, 8, 990, 11, 0, 15}, {0} };
static const step_t s_socket[]  = { {4, C5, 4, C6, 10, 0, 15}, {4, E5, 4, E6, 10, 0, 15}, {4, G5, 4, G6, 10, 0, 15},
                                    {8, C6, 4, C7, 11, 0, 15}, {6, C6, 9, C7, 14, 0, 15}, {0} };
static const step_t s_tick[]    = { {2, C7, 7, 0, 15, 0, 15}, {0} };
static const step_t s_caught[]  = { {5, G5, 4, 0, 15, 0x04, 12}, {5, E5, 4, 0, 15, 0, 15}, {5, C5, 4, 0, 15, 0, 15},
                                    {5, G4, 4, 0, 15, 0, 15}, {5, E4, 5, 0, 15, 0, 15}, {12, C4, 5, C3, 9, 0x06, 8},
                                    {8, C4, 10, C3, 12, 0x06, 12}, {0} };
static const step_t s_timeup[]  = { {10, A4, 4, A3, 8, 0, 15}, {4, 0, 15, 0, 15, 0, 15}, {18, A3, 4, A2, 8, 0x06, 10},
                                    {0} };
static const step_t s_clear[]   = { {6, C5, 4, E4, 8, 0, 15}, {6, E5, 4, G4, 8, 0, 15}, {6, G5, 4, C5, 8, 0, 15},
                                    {6, C6, 4, E5, 8, 0, 15}, {6, G5, 5, C5, 9, 0, 15}, {20, C6, 4, E5, 7, 0, 15},
                                    {10, C6, 9, E5, 11, 0, 15}, {0} };
static const step_t s_start[]   = { {3, C5, 5, 0, 15, 0, 15}, {3, G5, 5, 0, 15, 0, 15}, {6, C6, 5, C5, 11, 0, 15}, {0} };
static const step_t s_bonus[]   = { {1, E6, 9, 0, 15, 0, 15}, {0} };
static const step_t s_restart[] = { {3, G4, 6, 0, 15, 0x05, 12}, {5, C5, 6, 0, 15, 0, 15}, {0} };

static const step_t * const sfx_table[SFX_COUNT] = {
    0, s_step, s_push, s_bump, s_socket, s_tick, s_caught, s_timeup, s_clear, s_start, s_bonus, s_restart };
static const uint8_t sfx_prio[SFX_COUNT] = { 0, 1, 2, 3, 4, 2, 6, 6, 6, 5, 2, 5 };

static const step_t *cur;
static uint8_t cur_id, left;
uint8_t sfx_last;
uint16_t sfx_started;

static void tone(uint8_t ch, uint16_t period, uint8_t att) {
    if (!period) att = 15;
    else {
        PSG = 0x80 | (ch << 5) | (period & 0x0F);
        PSG = (period >> 4) & 0x3F;
    }
    PSG = 0x90 | (ch << 5) | (att & 0x0F);
}

static void apply(const step_t *s) {
    tone(0, s->p0, s->a0);
    tone(1, s->p1, s->a1);
    if (s->nz && s->an < 15) {
        PSG = 0xE0 | (s->nz & 0x07);
        PSG = 0xF0 | (s->an & 0x0F);
    } else {
        PSG = 0xFF;
    }
}

static void silence(void) {
    PSG = 0x9F; PSG = 0xBF; PSG = 0xDF; PSG = 0xFF;
}

void sound_init(void) {
#if defined(__TARGET_gg)
    GG_SOUND_PAN = 0xFF;                     /* Game Gear stereo: every channel on both speakers */
#endif
    silence();
    cur = 0;
    cur_id = 0;
    left = 0;
}

void sfx_play(uint8_t id) {
    if (id == SFX_NONE || id >= SFX_COUNT) return;
    if (cur && sfx_prio[cur_id] > sfx_prio[id]) return;
    cur = sfx_table[id];
    cur_id = id;
    left = cur->dur;
    apply(cur);
    sfx_last = id;
    sfx_started++;
}

void sound_update(void) {
    if (!cur) return;
    if (--left) return;
    cur++;
    if (!cur->dur) {
        silence();
        cur = 0;
        cur_id = 0;
        return;
    }
    left = cur->dur;
    apply(cur);
}
