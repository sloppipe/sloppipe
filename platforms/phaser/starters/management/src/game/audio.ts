// Sound made in code with Web Audio: no audio files. Every effect is a function of
// (context, destination, start time) so the same code plays live and renders offline for checks.

export type SfxName = 'bell' | 'coin' | 'ding' | 'sad' | 'buy' | 'click' | 'open' | 'close' | 'win' | 'lose' | 'refuse' | 'save';
export const SFX_NAMES: readonly SfxName[] = ['bell', 'coin', 'ding', 'sad', 'buy', 'click', 'open', 'close', 'win', 'lose', 'refuse', 'save'];

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.4), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 777;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1103515245 + 12345) >>> 0;
      d[i] = (s / 2147483648 - 1) * 0.8;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}

function tone(ctx: BaseAudioContext, out: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, attack = 0.005): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function rustle(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, vol: number, freq: number): void {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
  src.stop(t + dur + 0.02);
}

/** A struck bell: a few inharmonic partials. */
function bell(ctx: BaseAudioContext, out: AudioNode, t: number, f: number, vol: number): void {
  for (const [ratio, v, d] of [
    [1, 1, 0.9],
    [2.76, 0.5, 0.5],
    [5.4, 0.25, 0.25],
  ] as const)
    tone(ctx, out, t, 'sine', f * ratio, f * ratio, d, vol * v, 0.002);
}

/** Schedule one effect. Returns its length in seconds. */
export function playSfx(ctx: BaseAudioContext, out: AudioNode, name: SfxName, t = ctx.currentTime): number {
  switch (name) {
    case 'bell':
      bell(ctx, out, t, 1568, 0.12);
      bell(ctx, out, t + 0.09, 1319, 0.1);
      return 1.0;
    case 'coin':
      tone(ctx, out, t, 'square', 1319, 1319, 0.06, 0.08);
      tone(ctx, out, t + 0.06, 'square', 1976, 1976, 0.16, 0.08);
      return 0.24;
    case 'ding':
      bell(ctx, out, t, 1047, 0.14);
      return 0.9;
    case 'sad':
      tone(ctx, out, t, 'triangle', 392, 311, 0.22, 0.14);
      tone(ctx, out, t + 0.2, 'triangle', 311, 262, 0.3, 0.12);
      return 0.52;
    case 'buy':
      rustle(ctx, out, t, 0.18, 0.3, 1800);
      tone(ctx, out, t + 0.05, 'sine', 220, 180, 0.1, 0.12);
      return 0.2;
    case 'click':
      tone(ctx, out, t, 'square', 880, 880, 0.03, 0.06, 0.001);
      return 0.04;
    case 'open':
      bell(ctx, out, t, 1568, 0.12);
      [523, 659, 784].forEach((f, i) => tone(ctx, out, t + 0.1 + i * 0.09, 'triangle', f, f, 0.22, 0.1));
      return 1.0;
    case 'close':
      [784, 659, 523, 392].forEach((f, i) => tone(ctx, out, t + i * 0.11, 'triangle', f, f, 0.25, 0.1));
      return 0.7;
    case 'win':
      [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(ctx, out, t + i * 0.1, i % 2 ? 'square' : 'triangle', f, f, i === 6 ? 0.6 : 0.14, 0.1));
      return 1.3;
    case 'lose':
      [392, 349, 311, 262].forEach((f, i) => tone(ctx, out, t + i * 0.18, 'sawtooth', f, f * 0.97, 0.3, 0.07));
      return 0.95;
    case 'refuse':
      tone(ctx, out, t, 'square', 180, 150, 0.12, 0.08);
      return 0.13;
    case 'save':
      tone(ctx, out, t, 'sine', 660, 660, 0.08, 0.12);
      tone(ctx, out, t + 0.08, 'sine', 990, 990, 0.14, 0.12);
      return 0.24;
  }
}

/** A gentle music-box loop while the shop is open (pentatonic, seeded). */
export class Music {
  private next = 0;
  private stepIndex = 0;
  private readonly melody: number[];
  private readonly bus: GainNode;
  private readonly ctx: AudioContext;

  constructor(ctx: AudioContext, out: AudioNode, seed: number) {
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.28;
    this.bus.connect(out);
    const scale = [0, 2, 4, 7, 9, 12, 14];
    let s = seed >>> 0 || 1;
    this.melody = Array.from({ length: 16 }, () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s >>> 24) % 4 === 0 ? -1 : (scale[(s >>> 16) % scale.length] ?? 0);
    });
  }

  /** Call every frame while music should play; schedules ~0.25 s ahead. `rate` follows game speed. */
  pump(rate: number): void {
    const ctx = this.ctx;
    if (ctx.state !== 'running' || rate <= 0) return;
    const stepDur = 0.24 / rate;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05;
    while (this.next < ctx.currentTime + 0.25) {
      const i = this.stepIndex++ % 16;
      const semis = this.melody[i] ?? -1;
      if (semis >= 0) {
        const f = 523.25 * 2 ** (semis / 12);
        tone(ctx, this.bus, this.next, 'sine', f, f, 0.35, 0.07);
        tone(ctx, this.bus, this.next, 'triangle', f * 2, f * 2, 0.12, 0.02);
      }
      if (i % 4 === 0) {
        const root = [131, 110, 147, 98][Math.floor(i / 4)] ?? 131;
        tone(ctx, this.bus, this.next, 'triangle', root, root, 0.5, 0.06);
      }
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
