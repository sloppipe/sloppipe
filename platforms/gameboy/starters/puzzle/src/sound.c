#include <gb/gb.h>
#include "sound.h"
#include "debug.h"

/* 11-bit APU period for a frequency in Hz: 2048 - 131072 / f */
#define P(hz) ((uint16_t)(2048u - (uint16_t)(131072ul / (hz))))
#define C5 P(523)
#define D5 P(587)
#define E5 P(659)
#define G5 P(784)
#define A5 P(880)
#define C6 P(1047)
#define D6 P(1175)
#define E6 P(1319)
#define G6 P(1568)
#define REST 0

typedef struct { uint16_t period; uint8_t frames; } note_t;

/* Melodies on pulse 2. A zero-length note ends the tune. */
static const note_t tune_sun[] = { {G5, 4}, {C6, 8}, {0, 0} };
static const note_t tune_win[] = { {C5, 6}, {E5, 6}, {G5, 6}, {C6, 10}, {REST, 4}, {A5, 6}, {C6, 6}, {E6, 18}, {0, 0} };
static const note_t tune_start[] = { {E5, 4}, {G5, 4}, {C6, 10}, {0, 0} };
static const note_t tune_end[] = { {C6, 8}, {G5, 8}, {E5, 8}, {G5, 8}, {C6, 8}, {E6, 8}, {G6, 24}, {0, 0} };
static const note_t tune_undo[] = { {E5, 3}, {C5, 5}, {0, 0} };

static const note_t *tune;
static uint8_t tune_left;

static void pulse2(uint16_t period, uint8_t env)
{
    NR21_REG = 0x80;                 /* 50% duty */
    NR22_REG = env;
    NR23_REG = (uint8_t)period;
    NR24_REG = 0x80 | (uint8_t)(period >> 8);
}

static void start_tune(const note_t *t)
{
    tune = t;
    tune_left = 0;
}

void sound_init(void)
{
    NR52_REG = 0x80;                 /* APU on */
    NR50_REG = 0x77;                 /* full volume both sides */
    NR51_REG = 0xFF;                 /* every channel to both sides */
    tune = 0;
}

void sound_play(uint8_t sfx)
{
    dbg.last_sfx = sfx;
    dbg.sfx_count++;
    switch (sfx) {
    case SFX_STEP:                   /* short soft tick on pulse 1 */
        NR10_REG = 0x00; NR11_REG = 0x80 | 0x38; NR12_REG = 0x51;
        NR13_REG = (uint8_t)P(1400); NR14_REG = 0xC0 | (P(1400) >> 8);
        break;
    case SFX_PUSH:                   /* scrape: noise burst */
        NR41_REG = 0x30; NR42_REG = 0x82; NR43_REG = 0x46; NR44_REG = 0xC0;
        break;
    case SFX_BUMP:                   /* low thud with a downward sweep */
        NR10_REG = 0x1D; NR11_REG = 0x40; NR12_REG = 0xC2;
        NR13_REG = (uint8_t)P(220); NR14_REG = 0x80 | (P(220) >> 8);
        NR41_REG = 0x38; NR42_REG = 0x61; NR43_REG = 0x71; NR44_REG = 0xC0;
        break;
    case SFX_RESTART:                /* upward whoosh */
        NR10_REG = 0x16; NR11_REG = 0x80; NR12_REG = 0xA3;
        NR13_REG = (uint8_t)P(300); NR14_REG = 0x80 | (P(300) >> 8);
        break;
    case SFX_SUN:   start_tune(tune_sun); break;
    case SFX_WIN:   start_tune(tune_win); break;
    case SFX_START: start_tune(tune_start); break;
    case SFX_END:   start_tune(tune_end); break;
    case SFX_UNDO:  start_tune(tune_undo); break;
    }
}

void sound_update(void)
{
    if (!tune) return;
    if (tune_left) { tune_left--; return; }
    if (tune->frames == 0) {         /* end: release the note */
        NR22_REG = 0x00; NR24_REG = 0x80;
        tune = 0;
        return;
    }
    if (tune->period == REST) NR22_REG = 0x00, NR24_REG = 0x80;
    else pulse2(tune->period, 0xB3);
    tune_left = tune->frames - 1;
    tune++;
}
