/* Genesis kit audio engine (platforms/genesis/lib/audio/, vendored into each game's src/).
   See audio.h for the API and platforms/genesis/docs/AUDIO.md for the design.
   Everything runs on the 68000 from the main loop; no Z80 sound driver.

   Channel map
     YM2612 FM1..FM6  music (song data decides which part goes where; FM6 = drums)
     PSG tone 0, 1    SFX tone voices
     PSG tone 2       heat tone
     PSG noise        SFX noise > heat hiss > music hi-hats (priority order) */

#define AUDIO_INTERNAL
#include "audio.h"

static const u16 fnum_tab[12] = { 644, 682, 723, 766, 811, 859, 910, 965, 1022, 1083, 1147, 1215 };
static const u8 slot_ofs[4] = { 0, 8, 4, 12 };      /* op1..op4 -> register slot offset */
static const u8 vib_shape[8] = { 0, 1, 2, 1, 0, 0xFF, 0xFE, 0xFF };  /* triangle, s8 */

#define NTRK 10
#define FM_MASTER 8          /* extra carrier attenuation (0.75 dB steps): keeps PSG SFX audible over the band */
#define CHIRP_IDLE 40
#define MAX_LOADS 2          /* patch loads per frame; later note-ons wait a frame (~25 writes each) */

typedef struct {
    const AudTrack *trk;
    const u8 *pc;
    u16 wait;      /* frames until the next event */
    u16 keyoff;    /* frames until key-off; 0 = none pending */
    u8 active;
    u8 on;         /* a note is sounding */
    u8 inst, vol, pan, gate;
    u8 block;
    u16 fnum;
    s16 sweep;
    u16 floor;
    u8 vib_t;
    u8 hat_t, hat_len;            /* noise track: frames into the hit, hit length */
    u16 hat_att, hat_step;        /* 8.8 attenuation and per-frame increase */
    u8 defer;      /* note+1 waiting for a patch-load slot (load budget per frame) */
} Trk;

typedef struct {
    const AudVoice *v;
    u8 step, t, prio, active;
    s32 tone, dtone;   /* 16.8 fixed */
    s16 att, datt;     /* 8.8 fixed */
} SfxVoice;

static Trk trk[NTRK];
static u8 s_song = SONG_NONE;
static u8 s_queued = SONG_NONE;
static u8 s_layers = AUDIO_LAYER_BASE;
static u8 s_paused;
static u8 s_heat;
static u8 s_frame;
static u8 s_vu[2];

static u8 hw_patch[6];       /* patch loaded per FM channel (0xFF = must reload) */
static u8 shadow[6][29];     /* last value written per channel: op*7 + (0x30..0x90 regs), [28] = 0xB0 */
static u8 shadow_ok[6];
static u8 s_preload;
static u8 s_loads;           /* full patch loads done this frame (budget MAX_LOADS) */
static u8 psg_att_hw[4] = { 0xFF, 0xFF, 0xFF, 0xFF };         /* tracks preloaded so far after audio_play_song (spreads patch loads) */
static u8 hw_vol[6];
static u8 hw_pan[6];

static SfxVoice sfxv[3];     /* 0,1 tone (PSG ch0/1), 2 noise */
static u8 sfx_age[2];
static u8 chirp_idx, chirp_idle;
static u16 chirp_tone;

static u8 noise_owner;       /* 0 none, 1 music, 2 heat, 3 sfx */
static u8 noise_mode_hw = 0xFF;

static bool trk_audible(const Trk *t);

/* ---------------- low level ---------------- */

static bool bus_take(void) { return Z80_getAndRequestBus(TRUE); }
static void bus_give(bool was) { if (!was) Z80_releaseBus(); }

u16 audio_dbg_ym_writes;     /* YM2612 writes since boot (profiling aid; read by the audio test ROM) */
static void ym(u8 part, u8 reg, u8 val) { YM2612_writeReg(part, reg, val); audio_dbg_ym_writes++; }

static void fm_key(u8 ch, bool on)
{
    u8 code = (ch < 3) ? ch : (ch + 1);   /* 0,1,2,4,5,6 */
    ym(0, 0x28, (on ? 0xF0 : 0x00) | code);
}

static void fm_freq(u8 ch, u8 block, u16 fnum)
{
    u8 part = ch >= 3, c = ch % 3;
    ym(part, 0xA4 + c, (block << 3) | ((fnum >> 8) & 7));
    ym(part, 0xA0 + c, fnum & 0xFF);
}

/* Each YM2612 write costs ~260 68k cycles of busy-wait, so registers go through a per-channel
   shadow and unchanged values are skipped (switching kick/snare rewrites a handful, not 29). */
static void fm_load(u8 ch, u8 pi, u8 vol)
{
    const AudPatch *p = &aud_patches[pi];
    const u8 *r = &p->op[0][0];
    u8 *sh = shadow[ch];
    const bool ok = shadow_ok[ch];
    const u8 part = ch >= 3, c = part ? ch - 3 : ch;
    for (u8 op = 0; op < 4; op++)
    {
        const u8 reg0 = 0x30 + slot_ofs[op] + c;
        const bool carrier = p->carriers & (1 << op);
        for (u8 k = 0; k < 7; k++, r++, sh++)
        {
            u8 v = *r;
            if (k == 1 && carrier) { u16 tl = v + vol + FM_MASTER; v = (tl > 127) ? 127 : (u8)tl; }
            if (!ok || *sh != v) { *sh = v; ym(part, reg0 + (k << 4), v); }
        }
    }
    if (!ok || *sh != p->fbalg) { *sh = p->fbalg; ym(part, 0xB0 + c, p->fbalg); }
    shadow_ok[ch] = 1;
    hw_patch[ch] = pi;
    hw_vol[ch] = vol;
}

static void fm_vol(u8 ch, u8 vol)
{
    const AudPatch *p = &aud_patches[hw_patch[ch]];
    u8 *sh = shadow[ch];
    const u8 part = ch >= 3, c = part ? ch - 3 : ch;
    for (u8 op = 0; op < 4; op++)
    {
        if (!(p->carriers & (1 << op))) continue;
        u16 tl = p->op[op][1] + vol + FM_MASTER;
        u8 v = (tl > 127) ? 127 : (u8)tl;
        if (sh[op * 7 + 1] != v) { sh[op * 7 + 1] = v; ym(part, 0x40 + slot_ofs[op] + c, v); }
    }
    hw_vol[ch] = vol;
}

/* Fast release + key off on every FM channel; patches are reloaded (via the shadow) at the next note. */
static void fm_silence_all(void)
{
    for (u8 ch = 0; ch < 6; ch++)
    {
        u8 *sh = shadow[ch];
        const u8 part = ch >= 3, c = part ? ch - 3 : ch;
        fm_key(ch, FALSE);
        for (u8 op = 0; op < 4; op++)
            if (!shadow_ok[ch] || sh[op * 7 + 5] != 0xFF) { sh[op * 7 + 5] = 0xFF; ym(part, 0x80 + slot_ofs[op] + c, 0xFF); }
        hw_patch[ch] = 0xFF;
    }
}

/* First patch a track will use, or 0xFF (scans the header up to the first note). */
static u8 trk_first_patch(const Trk *t)
{
    const u8 *pc = t->trk->data;
    u8 inst = 0xFF;
    for (u8 n = 0; n < 24; n++)
    {
        u8 op = *pc++;
        if (op < AUD_REST) return (t->trk->kind == AUD_KIND_DRUM) ? aud_drums[op].patch : inst;
        if (op == AUD_REST || op == AUD_TIE) { pc++; continue; }
        if (op == AUD_INST) { inst = *pc++; continue; }
        if (op >= AUD_VOL && op <= AUD_GATE) { pc++; continue; }
        break;
    }
    return 0xFF;
}

/* Load the first patches of a new song two channels per frame; returns TRUE when done. */
static bool preload_step(void)
{
    u8 loads = 0;
    while (s_preload < NTRK && loads < 2)
    {
        Trk *t = &trk[s_preload++];
        if (!t->trk || t->trk->kind == AUD_KIND_NOISE || !trk_audible(t)) continue;
        u8 pi = trk_first_patch(t);
        u8 vol = (t->trk->data[0] == AUD_INST) ? t->trk->data[3] : t->trk->data[1];
        if (pi != 0xFF && hw_patch[t->trk->chan] != pi) { fm_load(t->trk->chan, pi, vol); loads++; }
    }
    return s_preload >= NTRK;
}

static void psg_att(u8 ch, u8 att)
{
    if (att > 15) att = 15;
    if (psg_att_hw[ch] != att) { PSG_setEnvelope(ch, att); psg_att_hw[ch] = att; }
}

static void noise_set(u8 mode, u8 att)
{
    if (mode != noise_mode_hw) { PSG_write(0xE0 | (mode & 7)); noise_mode_hw = mode; }
    psg_att(3, att);
}

/* ---------------- music ---------------- */

static bool trk_audible(const Trk *t)
{
    const AudTrack *a = t->trk;
    if (a->need && !(s_layers & a->need)) return FALSE;
    if (s_layers & a->skip) return FALSE;
    return TRUE;
}

static void trk_off(Trk *t)
{
    t->defer = 0;
    if (!t->on) return;
    t->on = 0;
    if (t->trk->chan < 6) fm_key(t->trk->chan, FALSE);
    else if (noise_owner == 1) psg_att(3, 15);
}

static void vu_bump(u8 pan, u8 vol)
{
    u8 lvl = (vol >= 30) ? 4 : 15 - (vol >> 1);
    if ((pan & 0x80) && s_vu[0] < lvl) s_vu[0] = lvl;
    if ((pan & 0x40) && s_vu[1] < lvl) s_vu[1] = lvl;
}

static void trk_note(Trk *t, u8 n)
{
    const AudTrack *a = t->trk;
    u8 ch = a->chan;

    if (a->kind == AUD_KIND_NOISE)
    {
        const AudHat *h = &aud_hats[n];
        t->hat_t = 0; t->hat_len = h->frames;
        t->hat_att = (u16)h->att << 8; t->hat_step = ((u16)(15 - h->att) << 8) / h->frames;
        t->on = 1;
        if (noise_owner <= 1) { noise_owner = 1; noise_set(h->mode, h->att); }
        vu_bump(0xC0, 10);
        return;
    }

    u8 pi = t->inst;
    if (a->kind == AUD_KIND_DRUM)
    {
        const AudDrum *d = &aud_drums[n];
        pi = d->patch;
        t->block = d->block; t->fnum = d->fnum; t->sweep = d->sweep; t->floor = d->floor;
    }
    else
    {
        u8 b = 0;
        while (n >= 12) { n -= 12; b++; }     /* no divide: the 68000 has no cheap u8 div */
        t->block = b; t->fnum = fnum_tab[n]; t->sweep = 0;
    }
    if (t->on) { fm_key(ch, FALSE); t->on = 0; }
    t->defer = 0;
    if (hw_patch[ch] != pi)
    {
        if (s_loads >= MAX_LOADS) { t->defer = n + 1; return; }
        fm_load(ch, pi, t->vol);
        s_loads++;
    }
    else if (hw_vol[ch] != t->vol) fm_vol(ch, t->vol);
    if (hw_pan[ch] != t->pan) { ym(ch >= 3, 0xB4 + ch % 3, t->pan); hw_pan[ch] = t->pan; }  /* not shadowed: pan is rare */
    fm_freq(ch, t->block, t->fnum);
    fm_key(ch, TRUE);
    t->on = 1;
    t->vib_t = 0;
    vu_bump(t->pan, t->vol);
}

static void trk_events(Trk *t)
{
    for (;;)
    {
        u8 op = *t->pc++;
        if (op < AUD_REST)
        {
            u16 dur = *t->pc++;
            while (*t->pc == AUD_TIE) { dur += t->pc[1]; t->pc += 2; }
            if (trk_audible(t)) trk_note(t, op); else trk_off(t);
            t->wait = dur;
            t->keyoff = t->gate ? ((dur > t->gate) ? dur - t->gate : 1) : 0;
            if (t->trk->kind == AUD_KIND_NOISE) t->keyoff = 0;
            return;
        }
        switch (op)
        {
            case AUD_REST:
            case AUD_TIE:
                trk_off(t);
                t->wait = *t->pc++;
                t->keyoff = 0;
                return;
            case AUD_INST: t->inst = *t->pc++; break;
            case AUD_VOL:  t->vol = *t->pc++; break;
            case AUD_PAN:  t->pan = *t->pc++; break;
            case AUD_GATE: t->gate = *t->pc++; break;
            case AUD_LOOP: t->pc = t->trk->data + t->trk->loop; break;
            default:       /* AUD_END */
                trk_off(t);
                t->active = 0;
                return;
        }
    }
}

static void trk_tick_pitch(Trk *t)
{
    u8 ch = t->trk->chan;
    if (t->sweep)
    {
        s32 f = (s32)t->fnum + t->sweep;
        if (t->sweep < 0 && f <= t->floor) { f = t->floor; t->sweep = 0; }
        if (t->sweep > 0 && f >= t->floor) { f = t->floor; t->sweep = 0; }
        t->fnum = (u16)f;
        fm_freq(ch, t->block, t->fnum);
        return;
    }
    const AudPatch *p = &aud_patches[hw_patch[ch]];
    if (p->vib_depth && t->trk->kind == AUD_KIND_FM)
    {
        if (t->vib_t < 255) t->vib_t++;
        if (t->vib_t > p->vib_delay)
        {
            s8 sh = (s8)vib_shape[t->vib_t & 7];
            fm_freq(ch, t->block, t->fnum + sh * p->vib_depth);
        }
    }
}

static void music_tick(void)
{
    bool any = FALSE;
    s_loads = 0;
    for (u8 i = 0; i < NTRK; i++)
    {
        Trk *t = &trk[i];
        if (!t->trk) continue;
        if (t->defer && t->active)
        {
            if (trk_audible(t)) trk_note(t, t->defer - 1); else t->defer = 0;
        }
        if (t->active)
        {
            if (t->on && !trk_audible(t)) trk_off(t);
            if (t->keyoff && --t->keyoff == 0) trk_off(t);
            if (--t->wait == 0) trk_events(t);
            if (t->active) any = TRUE;
        }
        if (t->on)
        {
            if (t->trk->kind == AUD_KIND_NOISE)
            {
                if (t->hat_t < t->hat_len)
                {
                    t->hat_t++;
                    t->hat_att += t->hat_step;
                    if (noise_owner <= 1) { noise_owner = 1; psg_att(3, t->hat_att >> 8); }
                }
                else { t->on = 0; if (noise_owner == 1) psg_att(3, 15); }
            }
            else trk_tick_pitch(t);
        }
    }
    if (!any)
    {
        s_song = SONG_NONE;
        if (s_queued != SONG_NONE) { u8 q = s_queued; s_queued = SONG_NONE; audio_play_song(q); }
    }
}

static void music_kill(void)
{
    bool b = bus_take();
    fm_silence_all();
    bus_give(b);
    for (u8 i = 0; i < NTRK; i++) trk[i].on = 0;
    if (noise_owner == 1) { psg_att(3, 15); noise_owner = 0; }
}

/* ---------------- sfx ---------------- */

static void sfx_step_start(SfxVoice *s)
{
    const AudStep *st = &s->v->steps[s->step];
    u16 t0 = st->tone0, t1 = st->tone1;
    if (t0 == 0xFFFF) t0 = chirp_tone;
    if (t1 == 0xFFFF) t1 = chirp_tone;
    s->t = 0;
    s->tone = (s32)t0 << 8;
    s->dtone = (((s32)t1 - (s32)t0) << 8) / (s32)st->frames;
    s->att = (s16)st->att0 << 8;
    s->datt = (s16)((((s16)st->att1 - (s16)st->att0) << 8) / (s16)st->frames);
}

static void sfx_tick(void)
{
    for (u8 i = 0; i < 3; i++)
    {
        SfxVoice *s = &sfxv[i];
        if (!s->active) continue;
        const AudStep *st = &s->v->steps[s->step];
        u8 att = (u8)((s->att + 0x80) >> 8);
        if (i < 2)
        {
            u16 tone = (u16)(s->tone >> 8);
            PSG_setTone(i, tone > 1023 ? 1023 : (tone < 1 ? 1 : tone));
            psg_att(i, att);
            if (sfx_age[i] < 255) sfx_age[i]++;
        }
        else
        {
            noise_owner = 3;
            noise_set(st->mode - 1, att);
        }
        s->tone += s->dtone;
        s->att += s->datt;
        if (++s->t >= st->frames)
        {
            if (++s->step >= s->v->nsteps)
            {
                s->active = 0;
                if (i < 2) psg_att(i, 15);
                else { psg_att(3, 15); noise_owner = 0; }
            }
            else sfx_step_start(s);
        }
    }
}

void audio_sfx(u8 id)
{
    if (id >= SFX_COUNT) return;
    const AudSfx *x = &aud_sfx[id];
    if (id == SFX_CHIRP)
    {
        if (chirp_idle >= CHIRP_IDLE) chirp_idx = 0;
        chirp_tone = aud_chirp[chirp_idx];
        if (chirp_idx + 1 < aud_chirp_count) chirp_idx++;
        chirp_idle = 0;
    }
    for (u8 k = 0; k < x->nvoices; k++)
    {
        const AudVoice *v = &x->v[k];
        u8 slot;
        if (v->noise) slot = 2;
        else
        {
            /* free slot, else lowest priority, else the oldest */
            if (!sfxv[0].active) slot = 0;
            else if (!sfxv[1].active) slot = 1;
            else if (sfxv[0].prio != sfxv[1].prio) slot = (sfxv[0].prio < sfxv[1].prio) ? 0 : 1;
            else slot = (sfx_age[0] >= sfx_age[1]) ? 0 : 1;
        }
        SfxVoice *s = &sfxv[slot];
        if (s->active && s->prio > x->prio) continue;
        s->v = v; s->step = 0; s->prio = x->prio; s->active = 1;
        if (slot < 2) sfx_age[slot] = 0;
        sfx_step_start(s);
    }
}

/* ---------------- heat ---------------- */

static void heat_tick(void)
{
    u8 lvl = s_paused ? 0 : s_heat;
    if (!lvl)
    {
        psg_att(2, 15);
        if (noise_owner == 2) { psg_att(3, 15); noise_owner = 0; }
        return;
    }
    /* soft warble: +-1.5% triangle every 16 frames */
    u16 tone = aud_heat_tone[lvl >> 3];
    s8 sh = (s8)vib_shape[(s_frame >> 2) & 7];
    tone += (s16)sh * (s16)(tone >> 7);
    PSG_setTone(2, tone);
    psg_att(2, (lvl < 96) ? 8 : (lvl < 192 ? 7 : 6));
    if (noise_owner != 3)
    {
        noise_owner = 2;
        u8 mode = 0x04 | ((lvl < 86) ? 2 : (lvl < 170 ? 1 : 0));   /* white noise, clock /2048 .. /512 */
        noise_set(mode, (lvl < 128) ? 11 : 10);
    }
}

/* ---------------- API ---------------- */

void audio_init(void)
{
    YM2612_reset();
    PSG_reset();
    for (u8 i = 0; i < 4; i++) psg_att_hw[i] = 15;
    bool b = bus_take();
    ym(0, 0x22, 0x00);          /* LFO off */
    ym(0, 0x27, 0x00);          /* ch3 normal, timers off */
    ym(0, 0x2B, 0x00);          /* DAC off: FM6 is a normal channel */
    for (u8 ch = 0; ch < 6; ch++) { ym(ch >= 3, 0xB4 + ch % 3, 0xC0); hw_pan[ch] = 0xC0; shadow_ok[ch] = 0; }
    fm_silence_all();
    bus_give(b);
    memset(trk, 0, sizeof(trk));
    memset(sfxv, 0, sizeof(sfxv));
    s_song = s_queued = SONG_NONE;
    s_layers = AUDIO_LAYER_BASE;
    s_paused = 0; s_heat = 0; noise_owner = 0; noise_mode_hw = 0xFF;
    chirp_idle = CHIRP_IDLE;
}

void audio_play_song(u8 song)
{
    if (song >= SONG_COUNT) { audio_stop_song(); return; }
    if (s_song != SONG_NONE) music_kill();
    const AudSong *sg = &aud_songs[song];
    memset(trk, 0, sizeof(trk));
    for (u8 i = 0; i < sg->count && i < NTRK; i++)
    {
        Trk *t = &trk[i];
        t->trk = &sg->tracks[i];
        t->pc = t->trk->data;
        t->wait = 1;
        t->active = 1;
        t->pan = 0xC0;
        t->gate = 1;
    }
    s_song = song;
    s_queued = SONG_NONE;
    s_preload = 0;
}

void audio_queue_song(u8 song)
{
    if (s_song == SONG_NONE || aud_songs[s_song].loops) audio_play_song(song);
    else s_queued = song;
}

void audio_stop_song(void)
{
    music_kill();
    memset(trk, 0, sizeof(trk));
    s_song = SONG_NONE;
    s_queued = SONG_NONE;
}

void audio_set_layers(u8 mask) { s_layers = mask | AUDIO_LAYER_BASE; }
u8 audio_get_layers(void) { return s_layers; }
u8 audio_current_song(void) { return s_song; }
bool audio_song_playing(void) { return s_song != SONG_NONE; }
void audio_heat(u8 level) { s_heat = level; }
u8 audio_vu(u8 side) { return s_vu[side & 1]; }

void audio_pause(bool paused)
{
    if (paused && !s_paused) music_kill();
    s_paused = paused ? 1 : 0;
}

void audio_update(void)
{
    s_frame++;
    if (chirp_idle < 255) chirp_idle++;
    if (!s_paused && s_song != SONG_NONE)
    {
        bool b = bus_take();
        if (s_preload >= NTRK) music_tick(); else preload_step();
        bus_give(b);
    }
    heat_tick();
    sfx_tick();
    if ((s_frame & 1) == 0)
    {
        if (s_vu[0]) s_vu[0]--;
        if (s_vu[1]) s_vu[1]--;
    }
}
