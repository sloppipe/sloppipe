/* APU sound effects. Data: 3 bytes per frame per channel, 0xFF ends the effect.
 *   pulse:    reg0 (duty | 0x30 | volume), period low, period high
 *   triangle: on (nonzero) / off, period low, period high
 *   noise:    reg0 (0x30 | volume), mode|period (0..15), unused
 * Periods (NTSC): pulse f = 1789773 / (16 (p + 1)); the triangle plays one octave lower
 * for the same p. C5 0x0D5, E5 0x0A9, G5 0x08E, C6 0x06A.
 */
#include "nes.h"
#include "sound.h"
#include "debug.h"

#define D50 0xB0
#define D25 0x70
#define D12 0x30
#define P(v, per) (v), ((per) & 0xFF), ((((per) >> 8) & 7) | 0x08)
#define N(v, per) (0x30 | (v)), (per), 0
#define END 0xFF

static const unsigned char s_jump[] = {
    P(D50 | 10, 0x0F0), P(D50 | 10, 0x0D8), P(D50 | 9, 0x0C0), P(D50 | 8, 0x0A8),
    P(D50 | 7, 0x098), P(D50 | 5, 0x088), P(D50 | 4, 0x078), P(D50 | 2, 0x070), END };
static const unsigned char s_land[] = { N(7, 0x0C), N(5, 0x0D), N(3, 0x0E), N(1, 0x0E), END };
static const unsigned char s_die_p[] = {
    P(D25 | 12, 0x0C0), P(D25 | 12, 0x0D0), P(D25 | 11, 0x0F0), P(D25 | 11, 0x110),
    P(D25 | 10, 0x140), P(D25 | 10, 0x170), P(D25 | 9, 0x1A0), P(D25 | 8, 0x1E0),
    P(D25 | 7, 0x220), P(D25 | 6, 0x260), P(D25 | 5, 0x2A0), P(D25 | 4, 0x2E0),
    P(D25 | 3, 0x320), P(D25 | 2, 0x360), END };
static const unsigned char s_die_n[] = {
    N(12, 0x06), N(11, 0x06), N(10, 0x07), N(9, 0x07), N(8, 0x08), N(7, 0x08), N(6, 0x09),
    N(5, 0x09), N(4, 0x0A), N(3, 0x0A), N(2, 0x0B), N(1, 0x0B), END };
#define NOTE6(v, p) P(D50 | (v), p), P(D50 | (v), p), P(D50 | (v), p), P(D50 | (v) - 1, p), P(D50 | (v) - 2, p), P(D50 | (v) - 3, p)
#define TRI6(p) 1, (p) & 0xFF, ((p) >> 8) | 0x08, 1, (p) & 0xFF, ((p) >> 8) | 0x08, 1, (p) & 0xFF, ((p) >> 8) | 0x08, \
                1, (p) & 0xFF, ((p) >> 8) | 0x08, 1, (p) & 0xFF, ((p) >> 8) | 0x08, 0, (p) & 0xFF, ((p) >> 8) | 0x08
static const unsigned char s_clear_p[] = {
    NOTE6(10, 0x0D5), NOTE6(10, 0x0A9), NOTE6(10, 0x08E), NOTE6(11, 0x06A), NOTE6(8, 0x06A), NOTE6(5, 0x06A), END };
static const unsigned char s_clear_t[] = { TRI6(0x0D5), TRI6(0x0A9), TRI6(0x08E), TRI6(0x06A), END };
static const unsigned char s_start[] = {
    NOTE6(9, 0x08E), NOTE6(10, 0x06A), NOTE6(7, 0x06A), END };
static const unsigned char s_spawn[] = {
    P(D12 | 7, 0x0A0), P(D12 | 7, 0x090), P(D12 | 6, 0x080), P(D12 | 6, 0x070), P(D12 | 5, 0x060),
    P(D12 | 4, 0x058), END };
static const unsigned char s_end_p[] = {
    NOTE6(10, 0x08E), NOTE6(10, 0x0A9), NOTE6(10, 0x08E), NOTE6(11, 0x06A), NOTE6(9, 0x06A), NOTE6(6, 0x06A),
    NOTE6(3, 0x06A), END };
static const unsigned char s_end_t[] = { TRI6(0x08E), TRI6(0x0A9), TRI6(0x08E), TRI6(0x06A), TRI6(0x06A), END };

/* per effect: channel (0 pulse1, 1 pulse2, 2 triangle, 3 noise, 0xFF none) and data, twice */
static const unsigned char fx_ch[8][2] = {
    {0xFF, 0xFF}, {0, 0xFF}, {3, 0xFF}, {1, 3}, {1, 2}, {0, 0xFF}, {0, 0xFF}, {1, 2} };
static const unsigned char *const fx_data[8][2] = {
    {0, 0}, {s_jump, 0}, {s_land, 0}, {s_die_p, s_die_n}, {s_clear_p, s_clear_t}, {s_start, 0},
    {s_spawn, 0}, {s_end_p, s_end_t} };

static const unsigned char *ch_ptr[4];
static unsigned char ch_hi[4];
static unsigned char c, b;
static const unsigned char *p;

static void silence(void)
{
    switch (c) {
    case 0: APU[0x00] = 0x30; break;
    case 1: APU[0x04] = 0x30; break;
    case 2: APU[0x08] = 0x80; APU[0x0B] = 0x08; break;
    default: APU[0x0C] = 0x30; break;
    }
}

void sfx_init(void)
{
    APU_STATUS = 0x0F;          /* pulse 1, pulse 2, triangle, noise on; DMC off */
    APU[0x01] = 0x08;           /* sweeps off (negate set so low periods are not muted) */
    APU[0x05] = 0x08;
    APU[0x11] = 0x00;           /* DMC output level 0 */
    for (c = 0; c < 4; ++c) {
        silence();
        ch_ptr[c] = 0;
    }
}

void sfx_play(unsigned char id)
{
    for (b = 0; b < 2; ++b) {
        c = fx_ch[id][b];
        if (c > 3) continue;
        ch_ptr[c] = fx_data[id][b];
        ch_hi[c] = 0xFF;        /* force a high-byte write: reloads the length counter */
    }
    dbg.last_sfx = id;
    ++dbg.sfx_count;
}

void sfx_update(void)
{
    for (c = 0; c < 4; ++c) {
        p = ch_ptr[c];
        if (!p) continue;
        if (p[0] == END) {
            silence();
            ch_ptr[c] = 0;
            continue;
        }
        b = c << 2;
        if (c == 2) {
            APU[0x08] = p[0] ? 0xFF : 0x80;
            APU[0x0A] = p[1];
        } else {
            APU[b] = p[0];
            APU[b + 2] = p[1];
        }
        if (p[2] != ch_hi[c]) {
            APU[b + 3] = p[2];
            ch_hi[c] = p[2];
        }
        ch_ptr[c] = p + 3;
    }
}
