// All sound is synthesized with Web Audio: no audio files. Every voice is a function of
// (context, destination, start time), so the same code plays live (scheduled on the audio
// clock) and renders offline for the silence, clipping and stuck-tone checks.

import type { ChartData } from '../logic/chart.ts';
import { SONG } from '../logic/tuning.ts';

/** Master output level (live and offline renders share it). */
export const MASTER_GAIN = 0.8;

export type SfxName = 'start' | 'perfect' | 'good' | 'miss' | 'click' | 'fail' | 'clear' | 'pause' | 'nudge';
export const SFX_NAMES: readonly SfxName[] = ['start', 'perfect', 'good', 'miss', 'click', 'fail', 'clear', 'pause', 'nudge'];

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 2024;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1103515245 + 12345) >>> 0;
      d[i] = (s / 2147483648 - 1) * 0.8;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}

function tone(ctx: BaseAudioContext, out: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, attack = 0.005, hold = 0): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  // `hold` (0..1): fraction of the note kept at full level before the decay (pads, drones).
  if (hold > 0) g.gain.setValueAtTime(vol, t + Math.max(attack, dur * hold));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function hiss(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, vol: number, type: BiquadFilterType, freq: number): void {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  f.Q.value = type === 'bandpass' ? 1.2 : 0.7;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
  src.stop(t + dur + 0.02);
}

function bassNote(ctx: BaseAudioContext, out: AudioNode, t: number, f: number, dur: number, vol: number, hold = 0): void {
  const o = ctx.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(f, t);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(900, t);
  lp.frequency.exponentialRampToValueAtTime(220, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  if (hold > 0) g.gain.setValueAtTime(vol, t + dur * hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(lp).connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// ---------------------------------------------------------------- harmony

/** Backing chords, one per bar, cycling: A minor, F, C, G. Root in Hz (octave 2) + chord tones. */
const CHORDS: readonly { root: number; tones: readonly number[] }[] = [
  { root: 110.0, tones: [0, 3, 7, 12] }, // Am
  { root: 87.307, tones: [0, 4, 7, 12] }, // F
  { root: 130.813, tones: [0, 4, 7, 12] }, // C
  { root: 97.999, tones: [0, 4, 7, 12] }, // G
];

export function chordOfBar(bar: number) {
  return CHORDS[((bar % CHORDS.length) + CHORDS.length) % CHORDS.length]!;
}

/** Lane `lane`'s pitch in bar `bar` (0-based): that lane's chord tone, two octaves up. */
export function laneFreq(bar: number, lane: number): number {
  const c = chordOfBar(bar);
  return c.root * 4 * 2 ** ((c.tones[lane] ?? 0) / 12);
}

/** The keysound for a hit: the lane's chord tone as a bright pluck. PERFECT adds a sparkle. */
export function keysound(ctx: BaseAudioContext, out: AudioNode, t: number, bar: number, lane: number, perfect: boolean): void {
  const f = laneFreq(bar, lane);
  tone(ctx, out, t, 'square', f, f, 0.22, 0.07);
  tone(ctx, out, t, 'triangle', f, f, 0.3, 0.1);
  if (perfect) tone(ctx, out, t + 0.01, 'sine', f * 2, f * 2, 0.18, 0.06);
}

// ---------------------------------------------------------------- effects

/** Schedule one effect. Returns its length in seconds. */
export function playSfx(ctx: BaseAudioContext, out: AudioNode, name: SfxName, t = ctx.currentTime): number {
  switch (name) {
    case 'start':
      [440, 554, 659, 880].forEach((f, i) => tone(ctx, out, t + i * 0.06, 'square', f, f, 0.1, 0.1));
      return 0.32;
    case 'perfect':
      keysound(ctx, out, t, 0, 3, true);
      return 0.3;
    case 'good':
      keysound(ctx, out, t, 0, 1, false);
      return 0.3;
    case 'miss':
      tone(ctx, out, t, 'sawtooth', 160, 70, 0.16, 0.12);
      hiss(ctx, out, t, 0.1, 0.12, 'lowpass', 700);
      return 0.18;
    case 'click':
      tone(ctx, out, t, 'square', 1760, 1760, 0.035, 0.12, 0.001);
      return 0.05;
    case 'fail':
      tone(ctx, out, t, 'sawtooth', 440, 40, 0.9, 0.16);
      tone(ctx, out, t + 0.05, 'square', 220, 30, 0.85, 0.08);
      hiss(ctx, out, t, 0.7, 0.18, 'lowpass', 3000);
      return 0.95;
    case 'clear':
      [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ctx, out, t + i * 0.08, i % 2 ? 'square' : 'triangle', f, f, i === 4 ? 0.6 : 0.14, 0.1));
      return 1.0;
    case 'pause':
      tone(ctx, out, t, 'triangle', 660, 440, 0.12, 0.12);
      return 0.14;
    case 'nudge':
      tone(ctx, out, t, 'sine', 1200, 1200, 0.05, 0.1, 0.002);
      return 0.06;
  }
}

// ---------------------------------------------------------------- the backing track

const kick = (ctx: BaseAudioContext, out: AudioNode, t: number, v = 0.55) => tone(ctx, out, t, 'sine', 150, 42, 0.2, v, 0.002);
const snare = (ctx: BaseAudioContext, out: AudioNode, t: number) => {
  hiss(ctx, out, t, 0.16, 0.28, 'bandpass', 1900);
  tone(ctx, out, t, 'triangle', 200, 150, 0.08, 0.12);
};
const hat = (ctx: BaseAudioContext, out: AudioNode, t: number, v = 0.09) => hiss(ctx, out, t, 0.04, v, 'highpass', 7000);

/** One bar of the backing track (bar is 0-based, t0 its start, beat its length in s). The
 * arrangement is by section of four bars: intro, verse, verse+, break, finale, then repeats. */
export function scheduleBar(ctx: BaseAudioContext, out: AudioNode, bar: number, t0: number, beat: number): void {
  const section = Math.floor(bar / 4) % 5;
  const c = chordOfBar(bar);
  const eighth = beat / 2;
  // Drums
  for (let b = 0; b < 4; b++) {
    const t = t0 + b * beat;
    if (section === 3) {
      if (b === 0) kick(ctx, out, t, 0.4);
    } else if (section === 0) {
      if (b % 2 === 0) kick(ctx, out, t);
    } else {
      kick(ctx, out, t);
      if (b % 2 === 1) snare(ctx, out, t);
    }
    if (section !== 3) {
      hat(ctx, out, t + eighth, section === 4 ? 0.12 : 0.09);
      if (section >= 2) hat(ctx, out, t, 0.05);
    } else {
      // Break: a soft shaker keeps the pulse audible.
      hat(ctx, out, t, 0.035);
      hat(ctx, out, t + eighth, 0.05);
    }
  }
  if (section === 4) snare(ctx, out, t0 + 3.5 * beat);
  // Bass: root eighths (octave pumping in the busy sections), long notes in the break.
  if (section === 3) {
    bassNote(ctx, out, t0, c.root, beat * 3.9, 0.14, 0.7);
  } else {
    for (let e = 0; e < 8; e++) {
      const f = section >= 2 && e % 2 === 1 ? c.root * 2 : c.root;
      bassNote(ctx, out, t0 + e * eighth, f, eighth * 0.9, section === 0 ? 0.1 : 0.14);
    }
  }
  // Pad: the chord, soft, in the verse+ and the break.
  if (section === 2 || section === 3) {
    for (const semis of c.tones.slice(0, 3)) {
      const f = c.root * 2 * 2 ** (semis / 12);
      tone(ctx, out, t0, 'triangle', f, f, beat * 3.9, 0.035, 0.25, 0.75);
    }
  }
}

/** Count-in clicks before bar 1 (accent on the first). */
export function scheduleCountIn(ctx: BaseAudioContext, out: AudioNode, songStart: number, beat: number): void {
  for (let i = 0; i < SONG.countInBeats; i++) {
    const t = songStart - (SONG.countInBeats - i) * beat;
    tone(ctx, out, t, 'square', i === 0 ? 1760 : 1320, i === 0 ? 1760 : 1320, 0.04, 0.1, 0.001);
  }
}

/** Live scheduler: keeps the backing track ~0.3 s ahead of the audio clock. Call every frame. */
export class MusicScheduler {
  private nextBar = 0;
  readonly bus: GainNode;
  private readonly ctx: AudioContext;
  private readonly chart: ChartData;
  private readonly songStart: number;

  constructor(ctx: AudioContext, out: AudioNode, chart: ChartData, songStartCtx: number) {
    this.ctx = ctx;
    this.chart = chart;
    this.songStart = songStartCtx;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.55;
    this.bus.connect(out);
    scheduleCountIn(ctx, this.bus, songStartCtx, chart.beatMs / 1000);
  }

  pump(): void {
    const beat = this.chart.beatMs / 1000;
    while (this.nextBar < this.chart.bars) {
      const t0 = this.songStart + this.nextBar * 4 * beat;
      if (t0 > this.ctx.currentTime + 0.3) break;
      if (t0 + 4 * beat > this.ctx.currentTime) scheduleBar(this.ctx, this.bus, this.nextBar, t0, beat);
      this.nextBar++;
    }
  }

  /** Fade out and detach; already-scheduled voices go silent with the bus. */
  stop(fadeS = 0.08): void {
    const t = this.ctx.currentTime;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setValueAtTime(this.bus.gain.value, t);
    this.bus.gain.linearRampToValueAtTime(0, t + fadeS);
    const bus = this.bus;
    setTimeout(() => bus.disconnect(), (fadeS + 0.05) * 1000);
  }
}

/** Calibration metronome: one click per beat at `bpm`, scheduled ahead. Click k plays at
 * start + k * period. */
export class Metronome {
  readonly start: number;
  readonly period: number;
  private next = 0;
  readonly bus: GainNode;
  private readonly ctx: AudioContext;

  constructor(ctx: AudioContext, out: AudioNode, bpm: number) {
    this.ctx = ctx;
    this.period = 60 / bpm;
    this.start = ctx.currentTime + 0.4;
    this.bus = ctx.createGain();
    this.bus.connect(out);
  }

  pump(): void {
    while (this.start + this.next * this.period < this.ctx.currentTime + 0.3) {
      const t = this.start + this.next * this.period;
      if (t >= this.ctx.currentTime) tone(this.ctx, this.bus, t, 'square', this.next % 4 === 0 ? 1760 : 1320, 1760, 0.04, 0.12, 0.001);
      this.next++;
    }
  }

  /** Signed distance (s) from context time `t` to the nearest click. */
  offsetFromClick(t: number): number {
    const k = Math.round((t - this.start) / this.period);
    return t - (this.start + Math.max(0, k) * this.period);
  }

  stop(): void {
    this.bus.disconnect();
  }
}

// ---------------------------------------------------------------- offline checks

export interface SfxStats {
  name: string;
  seconds: number;
  peak: number;
  rms: number;
  clippedSamples: number;
}

function stats(d: Float32Array, from: number, to: number) {
  let peak = 0;
  let sum = 0;
  let clipped = 0;
  for (let i = from; i < to; i++) {
    const a = Math.abs(d[i]!);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
    sum += d[i]! * d[i]!;
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, to - from)), clipped };
}

/** Render one effect offline and measure it (browser tests: silence and clipping). */
export async function measureSfx(name: SfxName): Promise<SfxStats> {
  const rate = 22050;
  const ctx = new OfflineAudioContext(1, Math.ceil(rate * 1.4), rate);
  const master = ctx.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(ctx.destination);
  const len = playSfx(ctx, master, name, 0);
  const buf = await ctx.startRendering();
  const s = stats(buf.getChannelData(0), 0, Math.ceil(rate * len));
  return { name, seconds: len, peak: s.peak, rms: s.rms, clippedSamples: s.clipped };
}

export interface SongStats {
  seconds: number;
  peak: number;
  rms: number;
  clippedSamples: number;
  /** Longest stretch inside the song (count-in excluded) with |sample| < 0.002, in s. */
  longestSilenceS: number;
  /** Peak in the window 0.8-1.5 s after the last bar ends: anything here is a stuck voice. */
  tailPeak: number;
}

/** Render the whole backing track (count-in, every bar, the music bus gain) and a tail. */
export async function measureSong(chart: ChartData): Promise<SongStats> {
  const rate = 22050;
  const beat = chart.beatMs / 1000;
  const lead = SONG.countInBeats * beat + 0.1;
  const seconds = lead + chart.lengthMs / 1000 + 1.6;
  const ctx = new OfflineAudioContext(1, Math.ceil(rate * seconds), rate);
  const master = ctx.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(ctx.destination);
  const bus = ctx.createGain();
  bus.gain.value = 0.55;
  bus.connect(master);
  scheduleCountIn(ctx, bus, lead, beat);
  for (let b = 0; b < chart.bars; b++) scheduleBar(ctx, bus, b, lead + b * 4 * beat, beat);
  const d = (await ctx.startRendering()).getChannelData(0);
  const songFrom = Math.floor(lead * rate);
  const songTo = Math.floor((lead + chart.lengthMs / 1000) * rate);
  const all = stats(d, songFrom, songTo);
  let run = 0;
  let longest = 0;
  for (let i = songFrom; i < songTo; i++) {
    if (Math.abs(d[i]!) < 0.002) longest = Math.max(longest, ++run);
    else run = 0;
  }
  const tail = stats(d, Math.floor((lead + chart.lengthMs / 1000 + 0.8) * rate), Math.min(d.length, Math.floor((lead + chart.lengthMs / 1000 + 1.5) * rate)));
  return { seconds: chart.lengthMs / 1000, peak: all.peak, rms: all.rms, clippedSamples: all.clipped, longestSilenceS: longest / rate, tailPeak: tail.peak };
}

