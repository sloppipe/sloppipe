#!/usr/bin/env python3
"""Compile a game's readable music/SFX text into its src/audio_data.c (Genesis kit audio engine).

  python3 -I platforms/genesis/lib/audio/compile.py [--game GAME_DIR] [--out PATH] [--stats] [--check]

GAME_DIR defaults to the current directory. --check exits 1 if the generated file differs from what
the text sources produce.

Inputs (all plain text, see platforms/genesis/docs/AUDIO.md):
  GAME_DIR/music/instruments.txt   FM patches, FM drums, PSG hi-hats
  GAME_DIR/music/sfx.txt           PSG sound effects
  GAME_DIR/music/songs/*.txt       one song per file
Enum order comes from GAME_DIR/src/audio.h (SONG_* and SFX_* enums); every entry must be defined.
"""
import math
import os
import re
import sys

ROOT = os.getcwd()   # the game dir; main() resets it from --game
MUSIC = os.path.join(ROOT, 'music')
PSG_CLOCK = 3579545
CARRIERS = {0: 8, 1: 8, 2: 8, 3: 8, 4: 0b1010, 5: 0b1110, 6: 0b1110, 7: 0b1111}
DT_ENC = {0: 0, 1: 1, 2: 2, 3: 3, -1: 5, -2: 6, -3: 7}
NOTE_BASE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
CHANS = {'fm1': 0, 'fm2': 1, 'fm3': 2, 'fm4': 3, 'fm5': 4, 'fm6': 5, 'noise': 6}
PANS = {'C': 0xC0, 'L': 0x80, 'R': 0x40}
LAYERS = {'base': 1, 'bass': 2, 'sparkle': 4, 'hats': 8}


class Err(Exception):
    pass


def strip(line):
    # '#' starts a comment only at line start or after whitespace (so C#4 survives)
    return re.split(r'(?:^|\s)#', line, maxsplit=1)[0].strip()


def kv(parts, where):
    out = {}
    for p in parts:
        if '=' not in p:
            raise Err(f'{where}: expected key=value, got {p!r}')
        k, v = p.split('=', 1)
        out[k] = v
    return out


def parse_note(name):
    m = re.fullmatch(r'([A-Ga-g])([#b]?)(-?\d)', name)
    if not m:
        return None
    n = NOTE_BASE[m.group(1).upper()] + {'': 0, '#': 1, 'b': -1}[m.group(2)]
    return (int(m.group(3)) + 1) * 12 + n   # MIDI, C4 = 60


def psg_tone(hz):
    t = round(PSG_CLOCK / (32 * hz))
    if not 1 <= t <= 1023:
        raise Err(f'PSG frequency {hz} Hz out of range')
    return t


def freq_of(tok):
    m = parse_note(tok)
    if m is not None:
        return 440.0 * 2 ** ((m - 69) / 12)
    return float(tok)


# ---------------------------------------------------------------- instruments
def load_instruments(path):
    patches, drums, hats = {}, {}, {}
    cur = None
    for ln, raw in enumerate(open(path), 1):
        line = strip(raw)
        if not line:
            continue
        parts = line.split()
        where = f'{path}:{ln}'
        if parts[0] == 'patch':
            a = kv(parts[2:], where)
            vib = [int(x) for x in a.get('vib', '0,0').split(',')]
            cur = dict(name=parts[1], alg=int(a['alg']), fb=int(a['fb']), vib=vib, ops=[])
            patches[parts[1]] = cur
        elif parts[0] == 'op':
            v = [int(x) for x in parts[1:]]
            if len(v) < 8:
                raise Err(f'{where}: op needs mul dt tl ar d1r d2r sl rr [rs]')
            mul, dt, tl, ar, d1r, d2r, sl, rr = v[:8]
            rs = v[8] if len(v) > 8 else 0
            if not (0 <= mul <= 15 and dt in DT_ENC and 0 <= tl <= 127 and 0 <= ar <= 31 and 0 <= d1r <= 31
                    and 0 <= d2r <= 31 and 0 <= sl <= 15 and 0 <= rr <= 15 and 0 <= rs <= 3):
                raise Err(f'{where}: op value out of range')
            cur['ops'].append([(DT_ENC[dt] << 4) | mul, tl, (rs << 6) | ar, d1r, d2r, (sl << 4) | rr, 0])
        elif parts[0] == 'drum':
            a = kv(parts[2:], where)
            drums[parts[1]] = dict(patch=a['patch'], block=int(a['block']), fnum=int(a['fnum']),
                                   sweep=int(a.get('sweep', 0)), floor=int(a.get('floor', a['fnum'])))
        elif parts[0] == 'hat':
            a = kv(parts[2:], where)
            hats[parts[1]] = dict(mode=noise_mode(a['mode'], where), att=int(a['att']), frames=int(a['len']))
        else:
            raise Err(f'{where}: unknown directive {parts[0]}')
    for p in patches.values():
        if len(p['ops']) != 4:
            raise Err(f'patch {p["name"]} needs 4 ops')
    for d in drums.values():
        if d['patch'] not in patches:
            raise Err(f'drum uses unknown patch {d["patch"]}')
    return patches, drums, hats


def noise_mode(s, where):
    m = re.fullmatch(r'([wp])([012])', s)
    if not m:
        raise Err(f'{where}: noise mode must be w0..w2 or p0..p2 (clock /512, /1024, /2048)')
    return (4 if m.group(1) == 'w' else 0) | int(m.group(2))


# ---------------------------------------------------------------- sfx
def load_sfx(path):
    sfx = {}
    cur = None
    for ln, raw in enumerate(open(path), 1):
        line = strip(raw)
        if not line:
            continue
        where = f'{path}:{ln}'
        parts = line.split(None, 1)
        if parts[0] == 'sfx':
            p = parts[1].split()
            a = kv(p[1:], where)
            cur = dict(name=p[0], prio=int(a.get('prio', 1)), voices=[])
            sfx[p[0]] = cur
        elif parts[0] in ('tone', 'noise'):
            steps = []
            for chunk in parts[1].split(';'):
                f = chunk.split()
                if not f:
                    continue
                frames = int(f[0])
                if not 1 <= frames <= 255:
                    raise Err(f'{where}: step frames 1..255')
                att0, att1 = (f[2].split('>') + [None])[:2]
                att0 = int(att0)
                att1 = int(att1) if att1 is not None else att0
                if parts[0] == 'tone':
                    a, b = (f[1].split('>') + [None])[:2]
                    if a == 'chirp':
                        t0 = t1 = 0xFFFF
                    elif a == '-':
                        t0 = t1 = 1
                        att0 = att1 = 15
                    else:
                        t0 = psg_tone(freq_of(a))
                        t1 = psg_tone(freq_of(b)) if b else t0
                    steps.append((frames, 0, t0, t1, att0, att1))
                else:
                    steps.append((frames, noise_mode(f[1], where) + 1, 0, 0, att0, att1))
            cur['voices'].append(dict(noise=parts[0] == 'noise', steps=steps))
            if len(cur['voices']) > 2:
                raise Err(f'{where}: max 2 voices per sfx')
        else:
            raise Err(f'{where}: unknown directive {parts[0]}')
    return sfx


# ---------------------------------------------------------------- songs
def tokenize(text):
    return text.replace('|', ' | ').replace('[', ' [ ').replace(']', ' ]').split()


def expand(tokens, defs, where, depth=0, transpose=0):
    """Expand $macros (with ^+n transpose) and [ ... ]n repeats into a flat token list."""
    if depth > 20:
        raise Err(f'{where}: macro nesting too deep')
    out = []
    i = 0
    while i < len(tokens):
        t = tokens[i]
        if t.startswith('$'):
            m = re.fullmatch(r'\$(\w+)(\^([+-]?\d+))?', t)
            if not m or m.group(1) not in defs:
                raise Err(f'{where}: unknown macro {t}')
            out += expand(defs[m.group(1)], defs, where, depth + 1, transpose + int(m.group(3) or 0))
            i += 1
        elif t == '[':
            lvl, j = 1, i + 1
            while j < len(tokens):
                if tokens[j] == '[':
                    lvl += 1
                elif re.fullmatch(r'\](\d*)', tokens[j]):
                    lvl -= 1
                    if lvl == 0:
                        break
                j += 1
            if j >= len(tokens):
                raise Err(f'{where}: unclosed [')
            n = int(tokens[j][1:] or 2)
            body = expand(tokens[i + 1:j], defs, where, depth + 1, transpose)
            out += body * n
            i = j + 1
        else:
            if transpose:
                m = re.fullmatch(r'([A-Ga-g][#b]?-?\d)(:\d+)?', t)
                if m:
                    midi = parse_note(m.group(1)) + transpose
                    t = f'#{midi}' + (m.group(2) or '')
            out.append(t)
            i += 1
    return out


class Song:
    def __init__(self, path):
        self.path = path
        self.name = None
        self.loops = False
        self.f8, self.s16 = 14, 7
        self.bar = 16
        self.defs = {}
        self.tracks = []
        cur = None
        for ln, raw in enumerate(open(path), 1):
            line = strip(raw)
            if not line:
                continue
            where = f'{path}:{ln}'
            parts = line.split()
            if parts[0] == 'song':
                self.name = parts[1]
                self.loops = 'loop' in parts[2:]
            elif parts[0] == 'grid':
                self.f8 = int(parts[1])
                if len(parts) > 2:
                    self.s16 = int(parts[2])
                else:
                    if self.f8 % 2:
                        raise Err(f'{where}: odd grid needs an explicit first-16th length')
                    self.s16 = self.f8 // 2
            elif parts[0] == 'bar':
                self.bar = int(parts[1])
            elif parts[0] == 'def':
                m = re.fullmatch(r'def\s+(\w+)\s*=\s*(.*)', line)
                if not m:
                    raise Err(f'{where}: def NAME = tokens')
                self.defs[m.group(1)] = tokenize(m.group(2))
            elif parts[0] == 'track':
                opts = {}
                flags = []
                for p in parts[2:]:
                    if '=' in p:
                        k, v = p.split('=', 1)
                        opts[k] = v
                    else:
                        flags.append(p)
                if parts[1] not in CHANS:
                    raise Err(f'{where}: channel must be one of {list(CHANS)}')
                kind = 'noise' if parts[1] == 'noise' else ('drums' if 'drums' in flags else 'fm')
                cur = dict(chan=CHANS[parts[1]], kind=kind, opts=opts, tokens=[], where=where)
                self.tracks.append(cur)
            else:
                if cur is None:
                    raise Err(f'{where}: notes before any track')
                cur['tokens'] += tokenize(line)
        if not self.name:
            raise Err(f'{path}: missing "song NAME"')
        # Two tracks may share a channel only if their layer conditions exclude each other.
        def mask(t, k):
            return sum(LAYERS[x] for x in t['opts'][k].split('+')) if k in t['opts'] else 0
        for i, a in enumerate(self.tracks):
            for b in self.tracks[i + 1:]:
                if a['chan'] == b['chan'] and not ((mask(a, 'need') & mask(b, 'skip')) or
                                                   (mask(b, 'need') & mask(a, 'skip'))):
                    raise Err(f'{path}: tracks at {a["where"]} and {b["where"]} share a channel '
                              f'without exclusive need=/skip= layers')
        if len(self.tracks) > 10:
            raise Err(f'{path}: at most 10 tracks per song')

    def frame(self, pos):
        return (pos // 2) * self.f8 + (pos % 2) * self.s16


def compile_track(song, tr, patches, drums, hats):
    where = f'{song.path} track {tr["where"].split(":")[-1]}'
    toks = expand(tr['tokens'], song.defs, where)
    o = tr['opts']
    state = dict(inst=None, vol=int(o.get('vol', 0)), pan=PANS[o.get('pan', 'C')], gate=int(o.get('gate', 1)))
    out = bytearray()
    if tr['kind'] == 'fm':
        if 'inst' not in o or o['inst'] not in patches:
            raise Err(f'{where}: fm track needs inst=<patch>')
        state['inst'] = list(patches).index(o['inst'])

    def emit_state():
        if state['inst'] is not None:
            out.extend([0x80, state['inst']])
        out.extend([0x81, state['vol'], 0x82, state['pan'], 0x83, state['gate']])

    emit_state()
    pos = 0
    dur = 4
    loop_ofs, loop_pos = None, None
    notes = 0

    def emit_timed(code, d16, is_note):
        nonlocal pos
        frames = song.frame(pos + d16) - song.frame(pos)
        if frames <= 0:
            raise Err(f'{where}: zero-length event at 16th {pos}')
        first = True
        while frames > 0:
            chunk = min(frames, 255)
            if first:
                out.extend([code, chunk])
            else:
                out.extend([0x61 if is_note else 0x60, chunk])
            frames -= chunk
            first = False
        pos += d16

    for t in toks:
        if t == '|':
            if pos % song.bar:
                raise Err(f'{where}: bar line at 16th {pos} is not on a bar boundary (bar {song.bar})')
            continue
        if t == '@loop':
            loop_ofs, loop_pos = len(out), pos
            emit_state()
            continue
        if t.startswith('@'):
            if t[1:] not in patches:
                raise Err(f'{where}: unknown patch {t}')
            state['inst'] = list(patches).index(t[1:])
            out.extend([0x80, state['inst']])
            continue
        m = re.fullmatch(r'v(\d+)', t)
        if m:
            state['vol'] = int(m.group(1))
            out.extend([0x81, state['vol']])
            continue
        m = re.fullmatch(r'p([LRC])', t)
        if m:
            state['pan'] = PANS[m.group(1)]
            out.extend([0x82, state['pan']])
            continue
        m = re.fullmatch(r'g(\d+)', t)
        if m:
            state['gate'] = int(m.group(1))
            out.extend([0x83, state['gate']])
            continue
        head, _, d = t.partition(':')
        if d:
            dur = int(d)
        if head == 'r':
            emit_timed(0x60, dur, False)
        elif head == '~':
            emit_timed(0x61, dur, True)
        elif tr['kind'] == 'drums':
            if head not in drums:
                raise Err(f'{where}: unknown drum {head}')
            emit_timed(list(drums).index(head), dur, True)
            notes += 1
        elif tr['kind'] == 'noise':
            if head not in hats:
                raise Err(f'{where}: unknown hat {head}')
            emit_timed(list(hats).index(head), dur, True)
            notes += 1
        else:
            midi = int(head[1:]) if head.startswith('#') else parse_note(head)
            if midi is None:
                raise Err(f'{where}: bad token {t!r}')
            n = midi - 12
            if not 0 <= n < 0x60:
                raise Err(f'{where}: note {t} out of range')
            emit_timed(n, dur, True)
            notes += 1
    out.append(0xFE if song.loops else 0xFF)
    need = sum(LAYERS[x] for x in o['need'].split('+')) if 'need' in o else 0
    skip = sum(LAYERS[x] for x in o['skip'].split('+')) if 'skip' in o else 0
    return dict(data=out, loop=loop_ofs if loop_ofs is not None else 0, loop_pos=loop_pos or 0, length=pos,
                chan=tr['chan'], kind={'fm': 0, 'drums': 1, 'noise': 2}[tr['kind']], need=need, skip=skip,
                notes=notes)


def enum_names(prefix):
    text = open(os.path.join(ROOT, 'src', 'audio.h')).read()
    names = re.findall(r'^\s*(' + prefix + r'_[A-Z0-9_]+)\s*(?:=\s*0\s*)?,', text, re.M)
    return [n for n in names if not n.endswith('_COUNT')]


def carray(name, data, ctype='u8'):
    rows = []
    for i in range(0, len(data), 16):
        rows.append('    ' + ', '.join(f'0x{b:02X}' for b in data[i:i + 16]) + ',')
    return f'static const {ctype} {name}[{len(data)}] = {{\n' + '\n'.join(rows) + '\n};\n'


def main():
    global ROOT, MUSIC
    args = sys.argv[1:]
    if '--game' in args:
        ROOT = os.path.abspath(args[args.index('--game') + 1])
    MUSIC = os.path.join(ROOT, 'music')
    if not os.path.isfile(os.path.join(ROOT, 'src', 'audio.h')):
        raise Err(f'{ROOT} has no src/audio.h (pass --game GAME_DIR)')
    out_path = os.path.join(ROOT, 'src', 'audio_data.c')
    if '--out' in args:
        out_path = args[args.index('--out') + 1]
    stats = '--stats' in args
    patches, drums, hats = load_instruments(os.path.join(MUSIC, 'instruments.txt'))
    sfx = load_sfx(os.path.join(MUSIC, 'sfx.txt'))
    songdir = os.path.join(MUSIC, 'songs')
    songs = {}
    for fn in sorted(os.listdir(songdir)):
        if fn.endswith('.txt'):
            s = Song(os.path.join(songdir, fn))
            songs[s.name] = s

    song_enum, sfx_enum = enum_names('SONG'), enum_names('SFX')
    for n in song_enum:
        if n not in songs:
            raise Err(f'song {n} (from audio.h) has no file in music/songs/')
    for n in sfx_enum:
        if 'SFX_' + n[4:] and n[4:] not in sfx:
            raise Err(f'sfx {n[4:]} (from audio.h) missing in sfx.txt')

    c = ['/* GENERATED by platforms/genesis/lib/audio/compile.py from the text files in music/. Do not edit by hand. */',
         '#define AUDIO_INTERNAL', '#include "audio.h"', '']
    c.append(f'const AudPatch aud_patches[{len(patches)}] = {{')
    for p in patches.values():
        ops = ', '.join('{' + ', '.join(f'0x{b:02X}' for b in op) + '}' for op in p['ops'])
        c.append(f'    /* {p["name"]} */ {{ 0x{(p["fb"] << 3) | p["alg"]:02X}, 0x{CARRIERS[p["alg"]]:X}, '
                 f'{p["vib"][0]}, {p["vib"][1]}, {{ {ops} }} }},')
    c.append('};\n')
    c.append(f'const AudDrum aud_drums[{max(1, len(drums))}] = {{')
    for n, d in drums.items():
        c.append(f'    /* {n} */ {{ {list(patches).index(d["patch"])}, {d["block"]}, {d["fnum"]}, {d["sweep"]}, {d["floor"]} }},')
    c.append('};\n')
    c.append(f'const AudHat aud_hats[{max(1, len(hats))}] = {{')
    for n, h in hats.items():
        c.append(f'    /* {n} */ {{ 0x{h["mode"]:02X}, {h["att"]}, {h["frames"]} }},')
    c.append('};\n')

    report = []
    for si, n in enumerate(song_enum):
        s = songs[n]
        comp = [compile_track(s, t, patches, drums, hats) for t in s.tracks]
        if s.loops:
            lens = {x['length'] for x in comp}
            lps = {x['loop_pos'] for x in comp}
            if len(lens) != 1 or len(lps) != 1:
                raise Err(f'{s.path}: looping tracks must share length and loop point '
                          f'(lengths {[x["length"] for x in comp]}, loop points {[x["loop_pos"] for x in comp]})')
        for ti, x in enumerate(comp):
            c.append(carray(f'{n.lower()}_{ti}', x['data']))
        c.append(f'static const AudTrack {n.lower()}_tracks[{len(comp)}] = {{')
        for ti, x in enumerate(comp):
            c.append(f'    {{ {n.lower()}_{ti}, {x["loop"]}, {x["chan"]}, {x["kind"]}, {x["need"]}, {x["skip"]} }},')
        c.append('};\n')
        L = max(x['length'] for x in comp)
        secs = s.frame(L) / 60.0
        lp = comp[0]['loop_pos'] if s.loops else None
        report.append(f'{n:20s} {"loop" if s.loops else "once"} {len(comp)} tracks, {L // s.bar} bars '
                      f'({L} 16ths) = {secs:6.1f} s' + (f', loop from 16th {lp}' if s.loops else '') +
                      f', {sum(len(x["data"]) for x in comp)} bytes')
    c.append('const AudSong aud_songs[SONG_COUNT] = {')
    for n in song_enum:
        s = songs[n]
        c.append(f'    {{ {n.lower()}_tracks, {len(s.tracks)}, {1 if s.loops else 0} }},  /* {n} */')
    c.append('};\n')

    for n in sfx_enum:
        x = sfx[n[4:]]
        for vi, v in enumerate(x['voices']):
            c.append(f'static const AudStep {n.lower()}_{vi}[{len(v["steps"])}] = {{')
            for st in v['steps']:
                c.append('    { %d, %d, %d, %d, %d, %d },' % st)
            c.append('};')
    c.append('\nconst AudSfx aud_sfx[SFX_COUNT] = {')
    for n in sfx_enum:
        x = sfx[n[4:]]
        vs = [f'{{ {n.lower()}_{vi}, {len(v["steps"])}, {1 if v["noise"] else 0} }}' for vi, v in enumerate(x['voices'])]
        while len(vs) < 2:
            vs.append('{ 0, 0, 0 }')
        c.append(f'    {{ {{ {vs[0]}, {vs[1]} }}, {len(x["voices"])}, {x["prio"]} }},  /* {n} */')
    c.append('};\n')

    # continuity chirp: rising A-major pentatonic from A5
    chirp = [psg_tone(880 * 2 ** (s / 12)) for s in (0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26)]
    c.append(f'const u16 aud_chirp[{len(chirp)}] = {{ ' + ', '.join(map(str, chirp)) + ' };')
    c.append(f'const u8 aud_chirp_count = {len(chirp)};')
    # heat tone: E3 (165 Hz) rising exponentially to D5 (587 Hz) over 32 steps
    heat = [psg_tone(164.8 * (587.3 / 164.8) ** (i / 31)) for i in range(32)]
    c.append('const u16 aud_heat_tone[32] = { ' + ', '.join(map(str, heat)) + ' };')

    text = '\n'.join(c) + '\n'
    if '--check' in args:
        old = open(out_path).read() if os.path.exists(out_path) else ''
        if old != text:
            print(f'compile.py: {os.path.relpath(out_path, ROOT)} is out of date; run platforms/genesis/lib/audio/compile.py', file=sys.stderr)
            sys.exit(1)
        print(f'compile.py: {os.path.relpath(out_path, ROOT)} is up to date')
        return
    with open(out_path, 'w') as f:
        f.write(text)
    if stats:
        print('\n'.join(report))
    print(f'compile.py: wrote {os.path.relpath(out_path, ROOT)} ({len(patches)} patches, {len(drums)} drums, '
          f'{len(hats)} hats, {len(song_enum)} songs, {len(sfx_enum)} sfx)')


if __name__ == '__main__':
    try:
        main()
    except Err as e:
        print('compile.py: error:', e, file=sys.stderr)
        sys.exit(1)
