// Sound made in code with Web Audio: no audio files. Every effect is a function of
// (context, destination, start time) so the same code plays live and renders offline for checks.

export type SfxName =
  | 'throw'
  | 'hit'
  | 'kill'
  | 'hurt'
  | 'dash'
  | 'amber'
  | 'heart'
  | 'clear'
  | 'windup'
  | 'spores'
  | 'choice'
  | 'pick'
  | 'descend'
  | 'boss'
  | 'won'
  | 'dead'
  | 'ui';
export const SFX_NAMES: readonly SfxName[] = ['throw', 'hit', 'kill', 'hurt', 'dash', 'amber', 'heart', 'clear', 'windup', 'spores', 'choice', 'pick', 'descend', 'boss', 'won', 'dead', 'ui'];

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
    case 'throw':
      tone(ctx, out, t, 'triangle', 900, 1500, 0.05, 0.07);
      hiss(ctx, out, t, 0.05, 0.05, 6000, 'highpass');
      return 0.06;
    case 'hit':
      tone(ctx, out, t, 'square', 320, 180, 0.06, 0.08);
      hiss(ctx, out, t, 0.05, 0.1, 2200);
      return 0.07;
    case 'kill':
      tone(ctx, out, t, 'sawtooth', 260, 60, 0.22, 0.12);
      hiss(ctx, out, t, 0.25, 0.2, 1800);
      return 0.26;
    case 'hurt':
      tone(ctx, out, t, 'square', 220, 90, 0.25, 0.18);
      tone(ctx, out, t + 0.02, 'sawtooth', 160, 70, 0.25, 0.1);
      return 0.28;
    case 'dash':
      hiss(ctx, out, t, 0.18, 0.22, 3000, 'bandpass');
      return 0.19;
    case 'amber':
      tone(ctx, out, t, 'sine', 1175, 1175, 0.08, 0.14);
      tone(ctx, out, t + 0.05, 'sine', 1568, 1568, 0.1, 0.12);
      return 0.16;
    case 'heart':
      [523, 659, 784].forEach((f, i) => tone(ctx, out, t + i * 0.06, 'triangle', f, f, 0.14, 0.16));
      return 0.3;
    case 'clear':
      [392, 523, 659, 784].forEach((f, i) => tone(ctx, out, t + i * 0.07, 'triangle', f, f, 0.2, 0.13));
      return 0.5;
    case 'windup':
      tone(ctx, out, t, 'sine', 220, 440, 0.3, 0.09);
      return 0.31;
    case 'spores':
      hiss(ctx, out, t, 0.22, 0.18, 900);
      tone(ctx, out, t, 'sine', 140, 90, 0.2, 0.08);
      return 0.23;
    case 'choice':
      [659, 880, 1047, 1319].forEach((f, i) => tone(ctx, out, t + i * 0.05, 'sine', f, f, 0.3, 0.1));
      return 0.5;
    case 'pick':
      tone(ctx, out, t, 'triangle', 523, 1047, 0.25, 0.16);
      tone(ctx, out, t + 0.08, 'sine', 1568, 1568, 0.25, 0.08);
      return 0.34;
    case 'descend':
      [784, 659, 523, 392, 330].forEach((f, i) => tone(ctx, out, t + i * 0.09, 'triangle', f, f, 0.22, 0.12));
      return 0.66;
    case 'boss':
      tone(ctx, out, t, 'sawtooth', 70, 45, 1.0, 0.2);
      hiss(ctx, out, t, 0.9, 0.22, 600);
      return 1.0;
    case 'won':
      [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(ctx, out, t + i * 0.1, i % 2 ? 'square' : 'triangle', f, f, i === 6 ? 0.6 : 0.14, 0.12));
      return 1.3;
    case 'dead':
      [392, 330, 262, 196].forEach((f, i) => tone(ctx, out, t + i * 0.16, 'triangle', f, f * 0.98, 0.3, 0.14));
      hiss(ctx, out, t, 0.6, 0.12, 1200);
      return 0.95;
    case 'ui':
      tone(ctx, out, t, 'sine', 880, 880, 0.05, 0.08);
      return 0.06;
  }
}

/** A dark loop for the depths: a drone, a slow bass line and a seeded melody; deeper floors
 * play lower and busier. */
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

  /** New seeded melody for a floor (0 = top). */
  setFloor(seed: number, depth: number): void {
    this.depth = depth;
    const scale = [0, 3, 5, 7, 10, 12, 15];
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
