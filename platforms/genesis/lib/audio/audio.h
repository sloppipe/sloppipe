#ifndef AUDIO_H
#define AUDIO_H

/* Genesis kit audio engine: a tiny 68000-side sequencer (platforms/genesis/lib/audio/).
   Music: YM2612 FM (6 channels, ch6 in normal mode, no DAC) + PSG noise for hi-hats.
   SFX:   PSG tone 0/1 + PSG noise.  Heat tone: PSG tone 2 (+ hiss on noise).
   No Z80 sound driver is loaded (SGDK keeps its NULL driver); we take the Z80 bus
   briefly each frame while writing the YM2612.  See platforms/genesis/docs/AUDIO.md.
   Only the GAME SECTION below differs between games; the rest is the kit's. */

#include <genesis.h>

/* ==== GAME SECTION: this game's songs and effects (music/ text, compiled by compile.py). ==== */

/* Songs (every SONG_* needs a music/songs/ file; generated table in audio_data.c). */
enum {
    SONG_DEMO = 0,       /* short looping demo groove (template) */
    SONG_COUNT
};

/* Sound effects (PSG only, never cut the music). The engine needs SFX_CHIRP; every SFX_* needs a music/sfx.txt entry. */
enum {
    SFX_CONFIRM = 0,     /* menu confirm */
    SFX_MOVE,            /* small tick */
    SFX_CHIRP,           /* rising step per call (resets after ~0.7 s idle); required by the engine */
    SFX_COUNT
};
/* ==== end of GAME SECTION ==== */

#define SONG_NONE 0xFF

/* Layer bits for audio_set_layers(). BASE is the plain groove.
   BASS swaps the simple root bass for a funky slap line ("a new bass line kicks in").
   SPARKLE adds a bell counter-melody. HATS adds busier percussion.
   Songs without optional parts simply ignore the extra bits. */
#define AUDIO_LAYER_BASE    0x01
#define AUDIO_LAYER_BASS    0x02
#define AUDIO_LAYER_SPARKLE 0x04
#define AUDIO_LAYER_HATS    0x08
#define AUDIO_LAYER_ALL     0x0F

void audio_init(void);               /* call once at boot (resets YM2612 + PSG) */
void audio_update(void);             /* call exactly once per frame from the vblank-paced main loop */

void audio_play_song(u8 song);       /* restarts from the top; stings play once then go silent */
void audio_queue_song(u8 song);      /* start after the current one-shot song (sting) ends; immediate if nothing is playing or the current song loops */
void audio_stop_song(void);          /* keys off every FM channel and music noise */
void audio_set_layers(u8 mask);      /* AUDIO_LAYER_* bits; takes effect at each track's next note */
u8   audio_get_layers(void);
u8   audio_current_song(void);       /* SONG_NONE when silent */
bool audio_song_playing(void);       /* FALSE once a one-shot song has finished (or after stop) */

void audio_sfx(u8 id);
void audio_heat(u8 level);           /* 0 = off; 1..255 = rising heat tone + soft hiss while the iron is held */
void audio_pause(bool paused);       /* TRUE: freeze music + heat, key off everything (SFX still play) */

/* VU meter helper for the CRT: 0..15 per side (0 = left, 1 = right), decays each frame. */
u8   audio_vu(u8 side);

/* ---- internal: data layout shared with the generated src/audio_data.c ---- */
#ifdef AUDIO_INTERNAL
typedef struct {
    u8 fbalg;          /* reg 0xB0: feedback << 3 | algorithm */
    u8 carriers;       /* bit n = operator n+1 is a carrier (volume applies) */
    u8 vib_delay;      /* frames before vibrato starts (0 = no vibrato) */
    u8 vib_depth;      /* fnum units */
    u8 op[4][7];       /* op1..op4: regs 0x30 DT/MUL, 0x40 TL, 0x50 RS/AR, 0x60 AM/D1R, 0x70 D2R, 0x80 D1L/RR, 0x90 SSG */
} AudPatch;

typedef struct { u8 patch; u8 block; u16 fnum; s16 sweep; u16 floor; } AudDrum;
typedef struct { u8 mode; u8 att; u8 frames; } AudHat;   /* PSG noise mode, start attenuation, fade length */

/* Track bytecode: 0x00-0x5F note (n = midi - 12; or drum/hat index) + dur byte,
   0x60 rest + dur, 0x61 tie + dur, 0x80 inst i, 0x81 vol v, 0x82 pan p, 0x83 gate g,
   0xFE jump to loop point, 0xFF end. Durations are frames (60 Hz). */
#define AUD_REST 0x60
#define AUD_TIE  0x61
#define AUD_INST 0x80
#define AUD_VOL  0x81
#define AUD_PAN  0x82
#define AUD_GATE 0x83
#define AUD_LOOP 0xFE
#define AUD_END  0xFF

#define AUD_CH_NOISE 6
#define AUD_KIND_FM    0
#define AUD_KIND_DRUM  1
#define AUD_KIND_NOISE 2

typedef struct { const u8 *data; u16 loop; u8 chan; u8 kind; u8 need; u8 skip; } AudTrack;
typedef struct { const AudTrack *tracks; u8 count; u8 loops; } AudSong;

/* SFX: tone 0xFFFF = continuity-chirp pitch; mode 0 = tone voice, else PSG noise reg value + 1 */
typedef struct { u8 frames; u8 mode; u16 tone0; u16 tone1; u8 att0; u8 att1; } AudStep;
typedef struct { const AudStep *steps; u8 nsteps; u8 noise; } AudVoice;
typedef struct { AudVoice v[2]; u8 nvoices; u8 prio; } AudSfx;

extern const AudPatch aud_patches[];
extern const AudDrum  aud_drums[];
extern const AudHat   aud_hats[];
extern const AudSong  aud_songs[SONG_COUNT];
extern const AudSfx   aud_sfx[SFX_COUNT];
extern const u16      aud_chirp[];
extern const u8       aud_chirp_count;
extern const u16      aud_heat_tone[32];
#endif

#endif
