// Sound made in code with Web Audio: no audio files. Every effect is a function of
// (context, destination, start time) so the same code plays live and renders offline for checks.

export type SfxName =
  | 'card'
  | 'hit'
  | 'block'
  | 'debuff'
  | 'buff'
  | 'brine'
  | 'hurt'
  | 'shuffle'
  | 'foeDies'
  | 'battleWon'
  | 'gold'
  | 'buy'
  | 'rest'
  | 'sail'
  | 'boss'
  | 'won'
  | 'lost'
  | 'ui'
  | 'nope';
export const SFX_NAMES: readonly SfxName[] = ['card', 'hit', 'block', 'debuff', 'buff', 'brine', 'hurt', 'shuffle', 'foeDies', 'battleWon', 'gold', 'buy', 'rest', 'sail', 'boss', 'won', 'lost', 'ui', 'nope'];

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 4242;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1103515245 + 12345) >>> 0;
      d[i] = (s / 2147483648 - 1) * 0.8;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}

function tone(ctx: BaseAudioContext, out: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, dur: number, vol: number): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function hiss(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, vol: number, freq: number, type: BiquadFilterType = 'lowpass'): void {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(60, freq / 5), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
  src.stop(t + dur + 0.02);
}

/** Schedule one effect. Returns its length in seconds. */
export function playSfx(ctx: BaseAudioContext, out: AudioNode, name: SfxName, t = ctx.currentTime): number {
  switch (name) {
    case 'card':
      hiss(ctx, out, t, 0.07, 0.12, 5000, 'highpass');
      tone(ctx, out, t, 'triangle', 700, 1100, 0.06, 0.06);
      return 0.08;
    case 'hit':
      tone(ctx, out, t, 'square', 300, 140, 0.08, 0.1);
      hiss(ctx, out, t, 0.08, 0.16, 2400);
      return 0.09;
    case 'block':
      tone(ctx, out, t, 'triangle', 330, 330, 0.12, 0.14);
      tone(ctx, out, t + 0.02, 'sine', 660, 660, 0.1, 0.08);
      return 0.14;
    case 'debuff':
      tone(ctx, out, t, 'sine', 600, 300, 0.2, 0.12);
      hiss(ctx, out, t, 0.15, 0.06, 1500, 'bandpass');
      return 0.21;
    case 'buff':
      tone(ctx, out, t, 'triangle', 392, 784, 0.2, 0.12);
      return 0.21;
    case 'brine':
      hiss(ctx, out, t, 0.25, 0.14, 900);
      tone(ctx, out, t, 'sine', 180, 120, 0.2, 0.08);
      return 0.26;
    case 'hurt':
      tone(ctx, out, t, 'square', 220, 90, 0.22, 0.16);
      tone(ctx, out, t + 0.02, 'sawtooth', 160, 70, 0.22, 0.08);
      return 0.25;
    case 'shuffle':
      for (let i = 0; i < 5; i++) hiss(ctx, out, t + i * 0.035, 0.04, 0.09, 6000, 'highpass');
      return 0.22;
    case 'foeDies':
      tone(ctx, out, t, 'sawtooth', 300, 60, 0.3, 0.12);
      hiss(ctx, out, t, 0.3, 0.16, 1400);
      return 0.31;
    case 'battleWon':
      [523, 659, 784, 1047].forEach((f, i) => tone(ctx, out, t + i * 0.08, 'triangle', f, f, 0.22, 0.12));
      return 0.55;
    case 'gold':
      tone(ctx, out, t, 'sine', 1319, 1319, 0.08, 0.12);
      tone(ctx, out, t + 0.06, 'sine', 1760, 1760, 0.12, 0.1);
      return 0.19;
    case 'buy':
      [880, 1175, 1568].forEach((f, i) => tone(ctx, out, t + i * 0.05, 'sine', f, f, 0.12, 0.1));
      return 0.25;
    case 'rest':
      [392, 494, 587].forEach((f, i) => tone(ctx, out, t + i * 0.15, 'sine', f, f, 0.5, 0.1));
      return 0.85;
    case 'sail':
      hiss(ctx, out, t, 0.45, 0.12, 700);
      tone(ctx, out, t, 'sine', 196, 262, 0.4, 0.06);
      return 0.46;
    case 'boss':
      tone(ctx, out, t, 'sawtooth', 65, 45, 1.0, 0.18);
      hiss(ctx, out, t, 0.9, 0.2, 500);
      return 1.0;
    case 'won':
      [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(ctx, out, t + i * 0.1, i % 2 ? 'square' : 'triangle', f, f, i === 6 ? 0.6 : 0.14, 0.11));
      return 1.3;
    case 'lost':
      [392, 330, 262, 196].forEach((f, i) => tone(ctx, out, t + i * 0.16, 'triangle', f, f * 0.98, 0.3, 0.14));
      hiss(ctx, out, t, 0.6, 0.12, 1200);
      return 0.95;
    case 'ui':
      tone(ctx, out, t, 'sine', 880, 880, 0.05, 0.08);
      return 0.06;
    case 'nope':
      tone(ctx, out, t, 'square', 180, 150, 0.12, 0.08);
      return 0.13;
  }
}

/** A sea shanty-ish loop: a drone, a slow bass line and a seeded melody per act; later acts play
 * lower and busier. */
export class Music {
  private next = 0;
  private stepIndex = 0;
  private melody: number[] = [];
  private readonly bus: GainNode;
  private readonly ctx: AudioContext;
  private depth = 0;

  constructor(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.3;
    this.bus.connect(out);
  }

  setVolume(v: number): void {
    this.bus.gain.setTargetAtTime(0.5 * v, this.ctx.currentTime, 0.05);
  }

  /** New seeded melody for an act (0 = first). */
  setAct(seed: number, depth: number): void {
    this.depth = depth;
    const scale = [0, 2, 4, 7, 9, 12, 14];
    let s = (seed ^ (depth * 0x9e3779b1)) >>> 0 || 1;
    this.melody = Array.from({ length: 32 }, () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s >>> 24) % 3 === 0 ? -1 : (scale[(s >>> 16) % scale.length] ?? 0);
    });
  }

  /** Call every frame while music should play; schedules ~0.25 s ahead. */
  pump(): void {
    const ctx = this.ctx;
    if (ctx.state !== 'running' || this.melody.length === 0) return;
    const stepDur = 0.24 - this.depth * 0.015;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05;
    const root = 110 * 2 ** (-this.depth / 12);
    while (this.next < ctx.currentTime + 0.25) {
      const i = this.stepIndex++ % 32;
      const semis = this.melody[i] ?? -1;
      if (semis >= 0 && i % 2 === 0) tone(ctx, this.bus, this.next, 'triangle', root * 4 * 2 ** (semis / 12), root * 4 * 2 ** (semis / 12), stepDur * 1.6, 0.05);
      if (i % 8 === 0) {
        const b = [0, -2, -4, -5][Math.floor(i / 8)] ?? 0;
        tone(ctx, this.bus, this.next, 'sine', root * 2 ** (b / 12), root * 2 ** (b / 12), stepDur * 7, 0.12);
      }
      if (i % 4 === 2) hiss(ctx, this.bus, this.next, 0.05, 0.03, 5000, 'highpass');
      this.next += stepDur;
    }
  }
}

export interface SfxStats {
  name: SfxName;
  seconds: number;
  peak: number;
  rms: number;
  clippedSamples: number;
}

/** Render one effect offline and measure it (used by the browser tests: silence and clipping). */
export async function measureSfx(name: SfxName): Promise<SfxStats> {
  const rate = 22050;
  const ctx = new OfflineAudioContext(1, Math.ceil(rate * 1.6), rate);
  const len = playSfx(ctx, ctx.destination, name, 0);
  const buf = await ctx.startRendering();
  const d = buf.getChannelData(0);
  let peak = 0;
  let sum = 0;
  let clipped = 0;
  for (const v of d) {
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
    sum += v * v;
  }
  const n = Math.max(1, Math.ceil(rate * len));
  return { name, seconds: len, peak, rms: Math.sqrt(sum / n), clippedSamples: clipped };
}
