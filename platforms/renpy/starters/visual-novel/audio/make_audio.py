"""Generate the game's music loop and sound effects from code (Python stdlib only, seeded, deterministic).

    python audio/make_audio.py GAME_DIR      # writes GAME_DIR/game/audio/gen/*.wav

This file is the editable source; the WAVs are generated (never hand-edit them). Output is 16-bit
mono 44.1 kHz WAV, which Ren'Py plays directly. Peaks are normalised low (music 0.40, effects
0.50) so music + one effect never clip. To ship smaller files, convert to .ogg/.opus with any
encoder and change the file names in game/script.rpy (`define audio.*`).

  theme.wav    24 s seamless loop: lo-fi chords (Am7 Fmaj7 Cmaj7 G6), keys arpeggio, bass, brushes, radio crackle
  thunder.wav  crack + rolling rumble
  static.wav   radio static burst with a dying whine
  clink.wav    a mug set down on the console
  knock.wav    three knocks on the booth door
  click.wav    UI button click
"""
import argparse
import math
import random
import struct
import wave
from array import array
from pathlib import Path

RATE = 44100
TAU = 2 * math.pi


def midi(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def buf(seconds):
    return array("d", bytes(8 * int(seconds * RATE)))


def add_note(out, start, dur, freq, amp, harmonics=((1, 1.0),), attack=0.01, decay=None, release=0.05, wrap=False):
    """Additive voice: sum of sine harmonics with an attack/exp-decay/release envelope."""
    n0, n = int(start * RATE), int((dur + release) * RATE)
    size = len(out)
    for i in range(n):
        t = i / RATE
        env = min(1.0, t / attack) if attack else 1.0
        if decay:
            env *= math.exp(-t / decay)
        if t > dur:
            env *= max(0.0, 1 - (t - dur) / release)
        v = 0.0
        for k, a in harmonics:
            v += a * math.sin(TAU * freq * k * t)
        j = n0 + i
        if j >= size:
            if not wrap:
                break
            j %= size
        out[j] += amp * env * v


def lowpass(x, cutoff):
    a = 1 - math.exp(-TAU * cutoff / RATE)
    y, prev = array("d", bytes(8 * len(x))), 0.0
    for i, v in enumerate(x):
        prev += a * (v - prev)
        y[i] = prev
    return y


def highpass(x, cutoff):
    lp = lowpass(x, cutoff)
    return array("d", (a - b for a, b in zip(x, lp)))


def normalise(x, peak):
    m = max(1e-9, max(abs(v) for v in x))
    return array("d", (v * peak / m for v in x))


def fade_edges(x, ms=8):
    n = int(RATE * ms / 1000)
    for i in range(min(n, len(x))):
        x[i] *= i / n
        x[-1 - i] *= i / n
    return x


def write_wav(path, x):
    path.parent.mkdir(parents=True, exist_ok=True)
    data = b"".join(struct.pack("<h", max(-32767, min(32767, int(round(v * 32767))))) for v in x)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(data)


# ---------------------------------------------------------------- music
CHORDS = [(57, 60, 64, 67), (53, 57, 60, 64), (48, 52, 55, 59), (55, 59, 62, 64)]  # Am7 Fmaj7 Cmaj7 G6
MELODY = [(0, 76, 1.5), (1.5, 74, 0.75), (2.25, 72, 0.75), (3, 72, 2.25), (5.25, 69, 0.75), (6, 67, 1.5),
          (7.5, 69, 0.75), (8.25, 72, 0.75), (9, 71, 1.5), (10.5, 67, 1.5)]


def theme(rng):
    beat = 60 / 80
    bar = 4 * beat
    total = 8 * bar                          # 24 s
    out = buf(total)
    pad = buf(total)
    keys_h = ((1, 1.0), (2, 0.35), (3, 0.12), (4, 0.05))
    pad_h = tuple((k, 0.6 / k) for k in range(1, 7))
    for b in range(8):
        chord = CHORDS[b % 4]
        t0 = b * bar
        for m in chord:
            for det in (-0.12, 0.12):        # two detuned voices per note
                add_note(pad, t0, bar - 0.2, midi(m) * 2 ** (det / 12), 0.020, pad_h, attack=0.6, release=0.8, wrap=True)
        for i, step in enumerate((0, 1, 2, 3, 2, 1, 2, 3)):                       # keys arpeggio, 8ths
            m = chord[step] + 12
            add_note(out, t0 + i * beat / 2, 0.5, midi(m), 0.055 * (1.0 if i % 2 == 0 else 0.7), keys_h,
                     attack=0.004, decay=0.45, release=0.2, wrap=True)
        for beat_i in (0, 2.5):                                                     # bass
            add_note(out, t0 + beat_i * beat, beat * 1.2, midi(chord[0] - 12), 0.16, ((1, 1.0), (2, 0.25)),
                     attack=0.01, decay=0.5, release=0.1, wrap=True)
        for beat_i in (0, 2):                                                       # soft kick
            n0 = int((t0 + beat_i * beat) * RATE)
            ph = 0.0
            for i in range(int(0.25 * RATE)):
                t = i / RATE
                f = 50 + 60 * math.exp(-t / 0.03)
                ph += TAU * f / RATE
                out[(n0 + i) % len(out)] += 0.22 * math.exp(-t / 0.08) * math.sin(ph)
        for beat_i in (1, 3, 3.5):                                                  # brushes
            n0 = int((t0 + beat_i * beat) * RATE)
            for i in range(int(0.12 * RATE)):
                out[(n0 + i) % len(out)] += 0.035 * math.exp(-i / RATE / 0.03) * rng.uniform(-1, 1)
    if True:                                                                        # melody in bars 5-8
        for start, m, dur in MELODY:
            add_note(out, 4 * bar + start * beat, dur * beat * 0.9, midi(m), 0.05,
                     ((1, 1.0), (2, 0.2), (3, 0.08)), attack=0.03, decay=1.2, release=0.3, wrap=True)
    pad = lowpass(pad, 1400)
    for i in range(len(out)):
        out[i] += pad[i]
    for _ in range(int(total * 6)):                                                 # radio crackle
        j = rng.randrange(len(out))
        out[j] += rng.uniform(-0.25, 0.25)
    out = lowpass(out, 7000)
    return normalise(out, 0.40)


# ---------------------------------------------------------------- effects
def noise(rng, seconds):
    return array("d", (rng.uniform(-1, 1) for _ in range(int(seconds * RATE))))


def thunder(rng):
    n = noise(rng, 3.2)
    crack = highpass(n, 2500)
    rumble = lowpass(lowpass(n, 140), 140)
    out = buf(3.2)
    for i in range(len(out)):
        t = i / RATE
        swell = 0.6 + 0.4 * math.sin(TAU * 1.3 * t) * math.exp(-t / 1.5)
        out[i] = crack[i] * 0.5 * math.exp(-t / 0.05) + rumble[i] * 9.0 * min(1, t / 0.08) * math.exp(-t / 1.1) * swell
    return fade_edges(normalise(out, 0.5))


def static(rng):
    n = noise(rng, 1.3)
    band = lowpass(highpass(n, 900), 5000)
    out = buf(1.3)
    gate = 1.0
    for i in range(len(out)):
        t = i / RATE
        if i % 441 == 0:
            gate = 1.0 if rng.random() < 0.7 else 0.25
        whine = 0.12 * math.sin(TAU * (1200 - 500 * t) * t) * math.exp(-t / 0.5)
        out[i] = (band[i] * gate + whine) * min(1, t / 0.01) * math.exp(-t / 0.6)
    return fade_edges(normalise(out, 0.5))


def clink(rng):
    out = buf(1.0)
    for f, a, d in ((2093, 1.0, 0.25), (3520, 0.6, 0.18), (5274, 0.35, 0.12), (6700, 0.2, 0.07)):
        add_note(out, 0.0, 0.9, f, a, attack=0.001, decay=d, release=0.05)
    add_note(out, 0.09, 0.6, 2093 * 1.01, 0.4, attack=0.001, decay=0.15, release=0.05)  # small bounce
    return fade_edges(normalise(out, 0.45))


def knock(rng):
    out = buf(1.1)
    for t0 in (0.0, 0.26, 0.48):
        add_note(out, t0, 0.12, 150, 1.0, ((1, 1.0), (2, 0.3)), attack=0.001, decay=0.05, release=0.02)
        n0 = int(t0 * RATE)
        thump = lowpass(noise(rng, 0.05), 900)
        for i, v in enumerate(thump):
            out[n0 + i] += 3.0 * v * math.exp(-i / RATE / 0.012)
    return fade_edges(normalise(out, 0.5))


def click(rng):
    out = buf(0.09)
    add_note(out, 0.0, 0.07, 1800, 1.0, ((1, 1.0), (2, 0.3)), attack=0.0005, decay=0.012, release=0.01)
    return fade_edges(normalise(out, 0.30), ms=2)


SOUNDS = {"theme": theme, "thunder": thunder, "static": static, "clink": clink, "knock": knock, "click": click}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("game_dir")
    a = ap.parse_args()
    out = Path(a.game_dir) / "game" / "audio" / "gen"
    for i, (name, fn) in enumerate(SOUNDS.items()):
        x = fn(random.Random(1000 + i))
        write_wav(out / f"{name}.wav", x)
    print(f"make_audio: {len(SOUNDS)} sounds -> game/audio/gen")


if __name__ == "__main__":
    main()
