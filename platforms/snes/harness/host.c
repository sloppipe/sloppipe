/*
 * Headless scripted libretro host for the SNES kit (bsnes and Snes9x libretro cores).
 * Adapted from platforms/gba/harness/host.c (itself from the Genesis host): same script language,
 * including `until` event synchronisation.
 *
 *   host --core CORE.so --rom ROM.sfc --script FILE --out DIR
 *        [--fields dbgfields.txt] [--sysdir DIR] [--wav out.wav]
 *
 * Script language: see platforms/snes/README.md ("Replay scripts").  No SDL, no display, no audio
 * device.  Exit status: 0 ok, 2 an `expect`/`until` failed (script still ran to the end), 1 setup error.
 *
 * SNES differences from the GBA host: the debug block is found by scanning work RAM ($7E0000,
 * 128 KiB) that the core exports through retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM) (bsnes needs
 * the kit's bsnes-wram-export.patch for that); fields are little-endian u16 (65816); buttons are the
 * SNES pad (B Y A X L R START SELECT + d-pad); frames wider than 256 or taller than 239 lines (bsnes
 * renders 512x448) are reduced to the 256-pixel SNES grid for captures; clipped samples are counted.
 * No BIOS or firmware exists for the SNES base unit, so none is ever provided.
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdarg.h>
#include <dlfcn.h>
#include <math.h>
#include <sys/stat.h>
#include <errno.h>
#include "libretro.h"

/* ------------------------------------------------------------------ core */
static void *core_h;
#define SYM(name, var) do { *(void **)(&var) = dlsym(core_h, #name); \
    if (!var) { fprintf(stderr, "missing symbol %s\n", #name); exit(1); } } while (0)

static void (*p_set_env)(retro_environment_t);
static void (*p_set_video)(retro_video_refresh_t);
static void (*p_set_audio)(retro_audio_sample_t);
static void (*p_set_audio_batch)(retro_audio_sample_batch_t);
static void (*p_set_input_poll)(retro_input_poll_t);
static void (*p_set_input_state)(retro_input_state_t);
static void (*p_init)(void);
static void (*p_deinit)(void);
static void (*p_get_system_info)(struct retro_system_info *);
static void (*p_get_av_info)(struct retro_system_av_info *);
static void (*p_set_port_device)(unsigned, unsigned);
static void (*p_run)(void);
static bool (*p_load_game)(const struct retro_game_info *);
static void *(*p_get_mem_data)(unsigned);
static size_t (*p_get_mem_size)(unsigned);

/* ------------------------------------------------------------------ state */
static FILE *logf_;
static char outdir[1024];
static char sysdir[1024];
static unsigned pixfmt = RETRO_PIXEL_FORMAT_0RGB1555;   /* libretro default; bsnes never sets one */
static double sample_rate = 44100.0;
static double fps = 60.0;
static long frames_run;
static int fail_count;
static uint16_t cur_mask; /* RETRO_DEVICE_ID_JOYPAD_* bitmask for port 0 */

/* Work RAM exported by the core (retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM)), $7E0000 */
#define MAXREG 1
static struct { const uint8_t *ptr; size_t start, len; } reg[MAXREG];
static int nreg;
static unsigned native_w, native_h; /* last frame size as the core delivered it */

static void out(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vprintf(fmt, ap);
    va_end(ap);
    if (logf_) {
        va_start(ap, fmt);
        vfprintf(logf_, fmt, ap);
        va_end(ap);
    }
}

/* video: keep a private copy of the latest frame as 32-bit 0xRRGGBB */
static uint32_t *frame_px;
static unsigned frame_w, frame_h;

static void video_cb(const void *data, unsigned w, unsigned h, size_t pitch)
{
    if (!data) return; /* dupe frame */
    native_w = w; native_h = h;
    /* bsnes delivers 512 wide (and 448 tall): keep every other column/line, the 256x224 SNES grid */
    unsigned sx = w >= 512 ? 2 : 1, sy = h >= 400 ? 2 : 1;
    const uint8_t *base = data;
    w /= sx; h /= sy; pitch *= sy;
    data = base;
    if (w != frame_w || h != frame_h) {
        free(frame_px);
        frame_px = malloc((size_t)w * h * 4);
        frame_w = w; frame_h = h;
    }
    for (unsigned y = 0; y < h; y++) {
        const uint8_t *row = (const uint8_t *)data + y * pitch;
        uint32_t *dst = frame_px + (size_t)y * w;
        for (unsigned x = 0; x < w; x++) {
            uint32_t r, g, b;
            unsigned xs = x * sx;
            if (pixfmt == RETRO_PIXEL_FORMAT_XRGB8888) {
                uint32_t v = ((const uint32_t *)row)[xs];
                r = (v >> 16) & 255; g = (v >> 8) & 255; b = v & 255;
            } else if (pixfmt == RETRO_PIXEL_FORMAT_RGB565) {
                uint16_t v = ((const uint16_t *)row)[xs];
                r = (v >> 11) & 31; g = (v >> 5) & 63; b = v & 31;
                r = (r << 3) | (r >> 2); g = (g << 2) | (g >> 4); b = (b << 3) | (b >> 2);
            } else { /* 0RGB1555 */
                uint16_t v = ((const uint16_t *)row)[xs];
                r = (v >> 10) & 31; g = (v >> 5) & 31; b = v & 31;
                r = (r << 3) | (r >> 2); g = (g << 3) | (g >> 2); b = (b << 3) | (b >> 2);
            }
            dst[x] = (r << 16) | (g << 8) | b;
        }
    }
}

/* audio: stats per second + optional wav */
static FILE *wavf;
static long wav_bytes;
static unsigned long aud_in_sec;     /* stereo frames accumulated in current second */
static double aud_sumsq;
static int aud_peak;
static int sec_count, silent_secs;
static int total_peak;
static double total_sumsq;
static unsigned long total_samples;
static unsigned long clipped;    /* samples at full scale (|v| >= 32767) */
#define SILENT_PEAK 2 /* a second whose peak sample magnitude is <= this counts as silent */

static void aud_close_second(int partial)
{
    if (aud_in_sec == 0) return;
    double rms = sqrt(aud_sumsq / (2.0 * aud_in_sec));
    int silent = aud_peak <= SILENT_PEAK;
    if (!partial) sec_count++;
    if (!partial && silent) silent_secs++;
    out("audio sec %d%s: rms=%.1f peak=%d%s\n", partial ? sec_count + 1 : sec_count,
        partial ? " (partial)" : "", rms, aud_peak, silent ? " SILENT" : "");
    aud_in_sec = 0; aud_sumsq = 0; aud_peak = 0;
}

static size_t audio_batch_cb(const int16_t *d, size_t frames)
{
    for (size_t i = 0; i < frames; i++) {
        int l = d[2 * i], r = d[2 * i + 1];
        int al = abs(l), ar = abs(r);
        if (al >= 32767) clipped++;
        if (ar >= 32767) clipped++;
        if (al > aud_peak) aud_peak = al;
        if (ar > aud_peak) aud_peak = ar;
        if (al > total_peak) total_peak = al;
        if (ar > total_peak) total_peak = ar;
        aud_sumsq += (double)l * l + (double)r * r;
        total_sumsq += (double)l * l + (double)r * r;
        total_samples += 2;
        if (++aud_in_sec >= (unsigned long)(sample_rate + 0.5)) aud_close_second(0);
    }
    if (wavf) { fwrite(d, 4, frames, wavf); wav_bytes += (long)frames * 4; }
    return frames;
}
static void audio_cb(int16_t l, int16_t r) { int16_t b[2] = { l, r }; audio_batch_cb(b, 1); }

static void wav_header(FILE *f, long bytes, unsigned rate)
{
    uint8_t h[44]; memcpy(h, "RIFF", 4);
    uint32_t v;
    v = 36 + bytes; memcpy(h + 4, &v, 4);
    memcpy(h + 8, "WAVEfmt ", 8);
    v = 16; memcpy(h + 16, &v, 4);
    uint16_t s = 1; memcpy(h + 20, &s, 2);
    s = 2; memcpy(h + 22, &s, 2);
    v = rate; memcpy(h + 24, &v, 4);
    v = rate * 4; memcpy(h + 28, &v, 4);
    s = 4; memcpy(h + 32, &s, 2);
    s = 16; memcpy(h + 34, &s, 2);
    memcpy(h + 36, "data", 4);
    v = bytes; memcpy(h + 40, &v, 4);
    fwrite(h, 1, 44, f);
}

/* input */
static void input_poll_cb(void) {}
static int16_t input_state_cb(unsigned port, unsigned device, unsigned index, unsigned id)
{
    (void)index;
    if (port != 0 || device != RETRO_DEVICE_JOYPAD) return 0;
    if (id == RETRO_DEVICE_ID_JOYPAD_MASK) return (int16_t)cur_mask;
    return id < 16 ? (cur_mask >> id) & 1 : 0;
}

/* log + env */
static void log_cb(enum retro_log_level level, const char *fmt, ...)
{
    static const char *lv[] = { "DEBUG", "INFO", "WARN", "ERROR" };
    char buf[1024];
    va_list ap; va_start(ap, fmt); vsnprintf(buf, sizeof buf, fmt, ap); va_end(ap);
    if (level >= RETRO_LOG_WARN) fprintf(stderr, "[core %s] %s", level < 4 ? lv[level] : "?", buf);
}

static const struct { const char *key, *val; } options[] = {
    /* bsnes (primary): accuracy settings, no randomness, no hacks */
    { "bsnes_entropy", "None" },              /* power-on RAM/registers not randomised: repeatable runs */
    { "bsnes_ppu_fast", "OFF" },              /* cycle-accurate PPU */
    { "bsnes_dsp_fast", "OFF" },              /* accurate S-DSP */
    { "bsnes_cpu_fastmath", "OFF" },
    { "bsnes_cpu_overclock", "100" },
    { "bsnes_hotfixes", "OFF" },
    { "bsnes_blur_emulation", "OFF" },
    { "bsnes_ppu_deinterlace", "ON" },
    { "bsnes_ppu_no_sprite_limit", "OFF" },   /* real 32 sprites / 34 tiles per line limits */
    { "bsnes_ppu_no_vram_blocking", "OFF" },  /* VRAM writes outside blanking are dropped, like hardware */
    { "bsnes_ppu_show_overscan", "OFF" },
    { "bsnes_dsp_cubic", "OFF" },
    { "bsnes_dsp_echo_shadow", "OFF" },
    { "bsnes_run_ahead_frames", "OFF" },
    { "bsnes_aspect_ratio", "8:7" },
    { "bsnes_touchscreen_lightgun", "OFF" },
    /* Snes9x (second core): no randomness, no overclock, hardware-like VRAM blocking */
    { "snes9x_region", "ntsc" },
    { "snes9x_randomize_memory", "disabled" },
    { "snes9x_overclock_cycles", "disabled" },
    { "snes9x_overclock_superfx", "100%" },
    { "snes9x_reduce_sprite_flicker", "disabled" },
    { "snes9x_block_invalid_vram_access", "enabled" },
    { "snes9x_echo_buffer_hack", "disabled" },
    { "snes9x_overscan", "enabled" },         /* "enabled" = crop overscan: 224 visible lines like bsnes */
    { "snes9x_gfx_hires", "disabled" },
    { "snes9x_hires_blend", "disabled" },
    { "snes9x_blargg", "disabled" },
    { "snes9x_audio_interpolation", "gaussian" },
    { "snes9x_up_down_allowed", "disabled" },
    { NULL, NULL }
};

static bool env_cb(unsigned cmd, void *data)
{
    switch (cmd) {
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)data = true; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
        unsigned f = *(unsigned *)data;
        if (f == RETRO_PIXEL_FORMAT_RGB565 || f == RETRO_PIXEL_FORMAT_XRGB8888 ||
            f == RETRO_PIXEL_FORMAT_0RGB1555) { pixfmt = f; return true; }
        return false;
    }
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_CORE_ASSETS_DIRECTORY:
        *(const char **)data = sysdir; return true;
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
        ((struct retro_log_callback *)data)->log = log_cb; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
        struct retro_variable *v = data;
        v->value = NULL;
        for (int i = 0; options[i].key; i++)
            if (!strcmp(options[i].key, v->key)) { v->value = options[i].val; break; }
        return v->value != NULL;
    }
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE: *(bool *)data = false; return true;
    case RETRO_ENVIRONMENT_SET_MEMORY_MAPS:   /* work RAM comes from retro_get_memory_data */
        return true;
    case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS: return true;
    case RETRO_ENVIRONMENT_SET_VARIABLES:
    case RETRO_ENVIRONMENT_SET_CONTROLLER_INFO:
    case RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS:
    case RETRO_ENVIRONMENT_SET_PERFORMANCE_LEVEL:
    case RETRO_ENVIRONMENT_SET_SUPPORT_ACHIEVEMENTS:
    case RETRO_ENVIRONMENT_SET_SERIALIZATION_QUIRKS:
    case RETRO_ENVIRONMENT_SET_GEOMETRY:
        return true;
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO: {
        struct retro_system_av_info *a = data;
        sample_rate = a->timing.sample_rate; fps = a->timing.fps; return true;
    }
    case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION: *(unsigned *)data = 0; return true;
    default: return false;
    }
}

/* ------------------------------------------------------------------ PNG (stored deflate, no zlib) */
static uint32_t crc_tab[256];
static void crc_init(void)
{
    for (uint32_t n = 0; n < 256; n++) {
        uint32_t c = n;
        for (int k = 0; k < 8; k++) c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
        crc_tab[n] = c;
    }
}
static uint32_t crc_upd(uint32_t crc, const uint8_t *b, size_t n)
{
    for (size_t i = 0; i < n; i++) crc = crc_tab[(crc ^ b[i]) & 255] ^ (crc >> 8);
    return crc;
}
static void be32(uint8_t *p, uint32_t v) { p[0] = v >> 24; p[1] = v >> 16; p[2] = v >> 8; p[3] = v; }
static void chunk(FILE *f, const char *type, const uint8_t *d, size_t n)
{
    uint8_t h[8]; be32(h, (uint32_t)n); memcpy(h + 4, type, 4);
    fwrite(h, 1, 8, f); if (n) fwrite(d, 1, n, f);
    uint32_t c = crc_upd(0xFFFFFFFFu, (const uint8_t *)type, 4);
    c = crc_upd(c, d, n) ^ 0xFFFFFFFFu;
    uint8_t t[4]; be32(t, c); fwrite(t, 1, 4, f);
}

static int write_png(const char *path, const uint32_t *px, unsigned w, unsigned h, unsigned scale)
{
    unsigned W = w * scale, H = h * scale;
    size_t rowlen = 1 + (size_t)W * 3, rawlen = rowlen * H;
    uint8_t *raw = malloc(rawlen);
    if (!raw) return -1;
    for (unsigned y = 0; y < H; y++) {
        uint8_t *r = raw + y * rowlen; *r++ = 0;
        const uint32_t *src = px + (size_t)(y / scale) * w;
        for (unsigned x = 0; x < W; x++) {
            uint32_t v = src[x / scale];
            *r++ = v >> 16; *r++ = v >> 8; *r++ = v;
        }
    }
    /* zlib stream of stored blocks */
    size_t nblk = (rawlen + 65534) / 65535;
    size_t zlen = 2 + rawlen + nblk * 5 + 4;
    uint8_t *z = malloc(zlen), *zp = z;
    *zp++ = 0x78; *zp++ = 0x01;
    uint32_t a = 1, b = 0;
    for (size_t i = 0; i < rawlen; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
    for (size_t off = 0; off < rawlen;) {
        size_t n = rawlen - off > 65535 ? 65535 : rawlen - off;
        *zp++ = (off + n >= rawlen) ? 1 : 0;
        *zp++ = n & 255; *zp++ = n >> 8; *zp++ = ~n & 255; *zp++ = (~n >> 8) & 255;
        memcpy(zp, raw + off, n); zp += n; off += n;
    }
    be32(zp, (b << 16) | a); zp += 4;
    FILE *f = fopen(path, "wb");
    if (!f) { free(raw); free(z); return -1; }
    static const uint8_t sig[8] = { 137, 80, 78, 71, 13, 10, 26, 10 };
    fwrite(sig, 1, 8, f);
    uint8_t ihdr[13]; be32(ihdr, W); be32(ihdr + 4, H);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    chunk(f, "IHDR", ihdr, 13);
    chunk(f, "IDAT", z, (size_t)(zp - z));
    chunk(f, "IEND", NULL, 0);
    fclose(f); free(raw); free(z);
    return 0;
}

/* ------------------------------------------------------------------ debug block */
#define MAXF 64
static char fname[MAXF][48];
static int nfields;
static char dbg_magic[9] = "GTSNESDB";  /* the kit's default; a fields file may set `magic XXXXXXXX` */
static int dbg_reg = -1;     /* region index holding the block */
static size_t dbg_off;       /* byte offset of the magic inside that region */
static int found_reported;

static void load_fields(const char *path)
{
    FILE *f = fopen(path, "r");
    if (!f) { fprintf(stderr, "warn: cannot open fields file %s\n", path); return; }
    char line[256];
    while (nfields < MAXF && fgets(line, sizeof line, f)) {
        char *p = line; while (*p == ' ' || *p == '\t') p++;
        char *e = p + strlen(p); while (e > p && (e[-1] == '\n' || e[-1] == '\r' || e[-1] == ' ')) *--e = 0;
        if (!*p || *p == '#') continue;
        if (!strncmp(p, "magic ", 6)) {   /* optional: 8-char block magic, default GTSNESDB */
            const char *m = p + 6; while (*m == ' ') m++;
            if (strlen(m) != 8) { fprintf(stderr, "error: magic must be 8 characters: %s\n", m); exit(1); }
            memcpy(dbg_magic, m, 8);
            continue;
        }
        snprintf(fname[nfields++], sizeof fname[0], "%s", p);
    }
    fclose(f);
}

/* Read-only: the host never writes to emulated memory. */
static int find_dbg(void)
{
    if (dbg_reg >= 0 && dbg_reg < nreg && dbg_off + 8 <= reg[dbg_reg].len &&
        !memcmp(reg[dbg_reg].ptr + dbg_off, dbg_magic, 8))
        return 1;
    dbg_reg = -1;
    for (int r = 0; r < nreg && dbg_reg < 0; r++)
        for (size_t i = 0; i + 8 <= reg[r].len; i += 2)   /* the block is u16-aligned */
            if (!memcmp(reg[r].ptr + i, dbg_magic, 8)) { dbg_reg = r; dbg_off = i; break; }
    if (dbg_reg < 0) return 0;
    if (!found_reported) {
        found_reported = 1;
        out("debug block %s found at $%06lX (WRAM)\n", dbg_magic, (unsigned long)(reg[dbg_reg].start + dbg_off));
    }
    return 1;
}

static int field_val(int i, unsigned *v)
{
    size_t a = dbg_off + 8 + 2 * (size_t)i;
    if (dbg_reg < 0 || a + 2 > reg[dbg_reg].len) return 0;
    const uint8_t *p = reg[dbg_reg].ptr + a;
    *v = p[0] | (p[1] << 8);   /* 65816: little-endian */
    return 1;
}

static void do_peek(void)
{
    if (!find_dbg()) { out("peek: %s block not found in work RAM\n", dbg_magic); return; }
    if (!nfields) { out("peek: no fields known; raw words:");
        for (int i = 0; i < 8; i++) { unsigned v; if (field_val(i, &v)) out(" %u", v); }
        out("\n"); return; }
    out("peek @frame %ld:", frames_run);
    for (int i = 0; i < nfields; i++) {
        unsigned v;
        if (field_val(i, &v)) out(" %s=%u", fname[i], v);
    }
    out("\n");
}

/* ------------------------------------------------------------------ run */
static void seq_capture(void);
static long seq_every;     /* 0 = off; else save every Nth emulated frame while on */
static char seq_name[256];
static unsigned seq_count;

static void run_frame(uint16_t mask)
{
    cur_mask = mask;
    p_run();
    frames_run++;
    if (seq_every) seq_capture();
}

static struct { const char *name; int id; } btn[] = {
    { "UP", RETRO_DEVICE_ID_JOYPAD_UP }, { "DOWN", RETRO_DEVICE_ID_JOYPAD_DOWN },
    { "LEFT", RETRO_DEVICE_ID_JOYPAD_LEFT }, { "RIGHT", RETRO_DEVICE_ID_JOYPAD_RIGHT },
    { "START", RETRO_DEVICE_ID_JOYPAD_START }, { "SELECT", RETRO_DEVICE_ID_JOYPAD_SELECT },
    /* bsnes and Snes9x map the SNES pad 1:1 onto the libretro RetroPad (same face-button layout) */
    { "A", RETRO_DEVICE_ID_JOYPAD_A }, { "B", RETRO_DEVICE_ID_JOYPAD_B },
    { "X", RETRO_DEVICE_ID_JOYPAD_X }, { "Y", RETRO_DEVICE_ID_JOYPAD_Y },
    { "L", RETRO_DEVICE_ID_JOYPAD_L }, { "R", RETRO_DEVICE_ID_JOYPAD_R },
    { NULL, 0 }
};

static int parse_buttons(const char *s, uint16_t *mask)
{
    char buf[128]; snprintf(buf, sizeof buf, "%s", s);
    *mask = 0;
    for (char *t = strtok(buf, "+, \t"); t; t = strtok(NULL, "+, \t")) {
        int ok = 0;
        for (int i = 0; btn[i].name; i++)
            if (!strcasecmp(t, btn[i].name)) { *mask |= 1u << btn[i].id; ok = 1; }
        if (!ok && strcasecmp(t, "NONE")) return -1;
    }
    return 0;
}

static void save_shot(const char *name, unsigned scale)
{
    char path[1400];
    if (!frame_px) { out("shot %s: no video frame yet\n", name); fail_count++; return; }
    if (scale > 1) snprintf(path, sizeof path, "%s/%s_%ux.png", outdir, name, scale);
    else snprintf(path, sizeof path, "%s/%s.png", outdir, name);
    if (write_png(path, frame_px, frame_w, frame_h, scale)) {
        out("shot %s: write failed\n", path); fail_count++;
    } else out("shot %s (%ux%u @frame %ld)\n", path, frame_w * scale, frame_h * scale, frames_run);
}

/* seq NAME N: save a native-size PNG every Nth emulated frame into <outdir>/NAME/NNNNN_eNN.png (NN =
 * N, so a GIF assembler can derive the per-frame delay) until seqstop. Calling seq again with the same NAME keeps numbering, so a script can record in segments. */
static void seq_capture(void)
{
    if (frames_run % seq_every || !frame_px) return;
    char path[1500];
    snprintf(path, sizeof path, "%s/%s/%05u_e%02ld.png", outdir, seq_name, seq_count, seq_every);
    if (write_png(path, frame_px, frame_w, frame_h, 1)) { out("seq %s: write failed\n", path); fail_count++; seq_every = 0; return; }
    seq_count++;
}

static void seq_start(const char *rest)
{
    char name[200]; long n = 0; char dir[1400];
    if (sscanf(rest, "%199s %ld", name, &n) != 2 || n < 1) { out("seq: usage: seq NAME EVERY_N_FRAMES\n"); fail_count++; return; }
    if (strcmp(name, seq_name)) { seq_count = 0; snprintf(seq_name, sizeof seq_name, "%s", name); }
    snprintf(dir, sizeof dir, "%s/%s", outdir, name);
    mkdir(dir, 0755);
    seq_every = n;
    out("seq %s every %ld frames from frame %ld (next index %u)\n", name, n, frames_run, seq_count);
}

static void seq_stop(void)
{
    if (seq_every) out("seqstop %s at frame %ld (%u frames saved)\n", seq_name, frames_run, seq_count);
    seq_every = 0;
}

/* Evaluate "FIELD OP VALUE". Returns 1 true, 0 false, -1 error (message printed). */
static int eval_cond(const char *line, int lineno, long *got_out, int quiet)
{
    char name[64], op[8]; char *end;
    char valstr[64];
    if (sscanf(line, "%63s %7s %63s", name, op, valstr) != 3) {
        out("line %d: bad condition: %s\n", lineno, line); return -1;
    }
    long want = strtol(valstr, &end, 0);
    if (*end) { out("line %d: bad value: %s\n", lineno, line); return -1; }
    if (!find_dbg()) { if (!quiet) out("FAIL line %d: %s: %s block not found\n", lineno, line, dbg_magic); return -1; }
    int idx = -1;
    for (int i = 0; i < nfields; i++) if (!strcmp(fname[i], name)) idx = i;
    unsigned v;
    if (idx < 0 || !field_val(idx, &v)) { out("FAIL line %d: unknown field '%s'\n", lineno, name); return -1; }
    long got = v; int ok;
    if (!strcmp(op, "==")) ok = got == want;
    else if (!strcmp(op, "!=")) ok = got != want;
    else if (!strcmp(op, "<")) ok = got < want;
    else if (!strcmp(op, "<=")) ok = got <= want;
    else if (!strcmp(op, ">")) ok = got > want;
    else if (!strcmp(op, ">=")) ok = got >= want;
    else { out("line %d: bad operator '%s'\n", lineno, op); return -1; }
    *got_out = got;
    return ok;
}

static int do_expect(const char *line, int lineno)
{
    long got = 0;
    int r = eval_cond(line, lineno, &got, 0);
    if (r < 0) return 1;
    if (r) out("ok   expect %s (got %ld) @frame %ld\n", line, got, frames_run);
    else out("FAIL line %d: expect %s (got %ld) @frame %ld\n", lineno, line, got, frames_run);
    return !r;
}

/* until MAXFRAMES FIELD OP VALUE [BUTTONS...]: run frames holding BUTTONS (default none) until the
 * condition holds; fail if it has not held after MAXFRAMES. Event synchronization for replays. */
static int do_until(const char *rest, int lineno)
{
    char *e; long maxf = strtol(rest, &e, 10);
    char f[64], op[8], val[64]; int n = 0;
    if (maxf < 1 || sscanf(e, "%63s %7s %63s%n", f, op, val, &n) != 3) {
        out("line %d: usage: until MAXFRAMES FIELD OP VALUE [BUTTONS]\n", lineno); return 1;
    }
    char cond[200]; snprintf(cond, sizeof cond, "%s %s %s", f, op, val);
    const char *b = e + n; while (*b == ' ' || *b == '\t') b++;
    uint16_t m = 0;
    if (*b && parse_buttons(b, &m)) { out("line %d: bad buttons: %s\n", lineno, b); return 1; }
    long start = frames_run, got = 0;
    for (long i = 0; ; i++) {
        int r = eval_cond(cond, lineno, &got, 1);
        if (r == 1) { out("ok   until %s (got %ld) after %ld frames @frame %ld\n", cond, got, frames_run - start, frames_run); return 0; }
        if (i >= maxf) break;
        run_frame(m);
    }
    out("FAIL line %d: until %s not reached in %ld frames (last %ld) @frame %ld\n", lineno, cond, maxf, got, frames_run);
    return 1;
}

static void run_script(const char *path)
{
    FILE *f = fopen(path, "r");
    if (!f) { fprintf(stderr, "cannot open script %s\n", path); exit(1); }
    char line[512]; int lineno = 0;
    while (fgets(line, sizeof line, f)) {
        lineno++;
        char *p = line; while (*p == ' ' || *p == '\t') p++;
        size_t n = strlen(p); while (n && (p[n - 1] == '\n' || p[n - 1] == '\r' || p[n - 1] == ' ')) p[--n] = 0;
        if (!*p || *p == '#') continue;
        char cmd[32] = ""; int off = 0;
        sscanf(p, "%31s%n", cmd, &off);
        const char *rest = p + off; while (*rest == ' ' || *rest == '\t') rest++;
        if (!strcmp(cmd, "wait")) {
            long c = strtol(rest, NULL, 10);
            for (long i = 0; i < c; i++) run_frame(0);
        } else if (!strcmp(cmd, "hold")) {
            char *e; long c = strtol(rest, &e, 10); uint16_t m;
            if (parse_buttons(e, &m)) { out("line %d: bad buttons: %s\n", lineno, p); fail_count++; continue; }
            for (long i = 0; i < c; i++) run_frame(m);
        } else if (!strcmp(cmd, "press")) {
            uint16_t m;
            if (parse_buttons(rest, &m)) { out("line %d: bad buttons: %s\n", lineno, p); fail_count++; continue; }
            run_frame(m); run_frame(m); run_frame(0); run_frame(0);
        } else if (!strcmp(cmd, "shot")) save_shot(rest, 1);
        else if (!strcmp(cmd, "shot2x") || !strcmp(cmd, "shot3x")) save_shot(rest, 3);
        else if (!strcmp(cmd, "seq")) seq_start(rest);
        else if (!strcmp(cmd, "seqstop")) seq_stop();
        else if (!strcmp(cmd, "peek")) do_peek();
        else if (!strcmp(cmd, "expect")) fail_count += do_expect(rest, lineno);
        else if (!strcmp(cmd, "until")) fail_count += do_until(rest, lineno);
        else if (!strcmp(cmd, "log")) out("log: %s\n", rest);
        else { out("line %d: unknown command '%s'\n", lineno, cmd); fail_count++; }
    }
    fclose(f);
}

int main(int argc, char **argv)
{
    const char *core = NULL, *rom = NULL, *script = NULL, *fields = NULL, *wav = NULL, *od = NULL, *sd = NULL;
    for (int i = 1; i < argc; i++) {
        const char *a = argv[i], *v = i + 1 < argc ? argv[i + 1] : NULL;
        if (!strcmp(a, "--core") && v) core = argv[++i];
        else if (!strcmp(a, "--rom") && v) rom = argv[++i];
        else if (!strcmp(a, "--script") && v) script = argv[++i];
        else if (!strcmp(a, "--out") && v) od = argv[++i];
        else if (!strcmp(a, "--fields") && v) fields = argv[++i];
        else if (!strcmp(a, "--sysdir") && v) sd = argv[++i];
        else if (!strcmp(a, "--wav") && v) wav = argv[++i];
        else { fprintf(stderr, "bad arg %s\n", a); return 1; }
    }
    if (!core || !rom || !script || !od) {
        fprintf(stderr, "usage: host --core C.so --rom ROM --script S --out DIR [--fields F] [--sysdir D] [--wav W]\n");
        return 1;
    }
    snprintf(outdir, sizeof outdir, "%s", od);
    snprintf(sysdir, sizeof sysdir, "%s", sd ? sd : od);
    mkdir(outdir, 0755); mkdir(sysdir, 0755);
    char p[1400]; snprintf(p, sizeof p, "%s/log.txt", outdir);
    logf_ = fopen(p, "w");
    crc_init();
    if (fields) load_fields(fields);

    core_h = dlopen(core, RTLD_NOW | RTLD_LOCAL);
    if (!core_h) { fprintf(stderr, "dlopen: %s\n", dlerror()); return 1; }
    SYM(retro_set_environment, p_set_env); SYM(retro_set_video_refresh, p_set_video);
    SYM(retro_set_audio_sample, p_set_audio); SYM(retro_set_audio_sample_batch, p_set_audio_batch);
    SYM(retro_set_input_poll, p_set_input_poll); SYM(retro_set_input_state, p_set_input_state);
    SYM(retro_init, p_init); SYM(retro_deinit, p_deinit);
    SYM(retro_get_system_info, p_get_system_info); SYM(retro_get_system_av_info, p_get_av_info);
    SYM(retro_set_controller_port_device, p_set_port_device); SYM(retro_run, p_run);
    SYM(retro_load_game, p_load_game); SYM(retro_get_memory_data, p_get_mem_data);
    SYM(retro_get_memory_size, p_get_mem_size);

    p_set_env(env_cb);
    p_set_video(video_cb); p_set_audio(audio_cb); p_set_audio_batch(audio_batch_cb);
    p_set_input_poll(input_poll_cb); p_set_input_state(input_state_cb);
    p_init();

    FILE *rf = fopen(rom, "rb");
    if (!rf) { fprintf(stderr, "cannot open rom %s\n", rom); return 1; }
    fseek(rf, 0, SEEK_END); long rsz = ftell(rf); fseek(rf, 0, SEEK_SET);
    uint8_t *rbuf = malloc(rsz);
    if (fread(rbuf, 1, rsz, rf) != (size_t)rsz) { fprintf(stderr, "rom read failed\n"); return 1; }
    fclose(rf);
    struct retro_game_info gi = { rom, rbuf, (size_t)rsz, NULL };
    if (!p_load_game(&gi)) { fprintf(stderr, "retro_load_game failed\n"); return 1; }
    p_set_port_device(0, RETRO_DEVICE_JOYPAD);
    {
        void *wram = p_get_mem_data(RETRO_MEMORY_SYSTEM_RAM);
        size_t wlen = p_get_mem_size(RETRO_MEMORY_SYSTEM_RAM);
        if (!wram || wlen < 0x2000) {
            fprintf(stderr, "core does not export work RAM (retro_get_memory_data(SYSTEM_RAM)); "
                    "bsnes needs harness/bsnes-wram-export.patch (./gametime setup --kit snes)\n");
            return 1;
        }
        reg[0].ptr = wram; reg[0].start = 0x7E0000; reg[0].len = wlen; nreg = 1;
    }

    struct retro_system_av_info av; p_get_av_info(&av);
    sample_rate = av.timing.sample_rate; fps = av.timing.fps;
    struct retro_system_info si; memset(&si, 0, sizeof si); p_get_system_info(&si);
    out("host: core=%s %s rom=%s (%ld bytes) fps=%.3f audio=%.0fHz pixfmt=%u wram=%zu bytes\n",
        si.library_name ? si.library_name : "?", si.library_version ? si.library_version : "",
        rom, rsz, fps, sample_rate, pixfmt, reg[0].len);

    if (wav) {
        wavf = fopen(wav, "wb");
        if (!wavf) { fprintf(stderr, "cannot open wav %s\n", wav); return 1; }
        wav_header(wavf, 0, (unsigned)(sample_rate + 0.5));
    }

    run_script(script);

    aud_close_second(1);
    out("frames run: %ld (%.2f s at %.3f fps), core frame %ux%u -> captures %ux%u\n", frames_run, frames_run / fps, fps,
        native_w, native_h, frame_w, frame_h);
    out("audio: %d full seconds, %d silent (peak<=%d), overall rms=%.1f peak=%d clipped=%lu\n", sec_count, silent_secs,
        SILENT_PEAK, total_samples ? sqrt(total_sumsq / total_samples) : 0.0, total_peak, clipped);
    if (wavf) { fseek(wavf, 0, SEEK_SET); wav_header(wavf, wav_bytes, (unsigned)(sample_rate + 0.5)); fclose(wavf); }
    out("result: %s (%d failure%s)\n", fail_count ? "FAIL" : "PASS", fail_count, fail_count == 1 ? "" : "s");
    if (logf_) fclose(logf_);
    p_deinit();
    return fail_count ? 2 : 0;
}
