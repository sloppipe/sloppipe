// Sound made in code with Web Audio: no audio files. Every effect is a function of
// (context, destination, start time) so the same code plays live and renders offline for checks.

export type SfxName = 'start' | 'jump' | 'land' | 'spark' | 'die' | 'clear' | 'pause';
export const SFX_NAMES: readonly SfxName[] = ['start', 'jump', 'land', 'spark', 'die', 'clear', 'pause'];

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1103515245 + 12345) >>> 0;
      d[i] = (s / 2147483648 - 1) * 0.8;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}

function tone(
  ctx: BaseAudioContext,
  out: AudioNode,
  t: number,
  type: OscillatorType,
  f0: number,
  f1: number,
  dur: number,
  vol: number,
): void {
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

function hiss(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, vol: number, freq: number): void {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(60, freq / 6), t + dur);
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
    case 'start':
      [523, 784, 1047].forEach((f, i) => tone(ctx, out, t + i * 0.07, 'square', f, f, 0.09, 0.12));
      return 0.3;
    case 'jump':
      tone(ctx, out, t, 'square', 280, 620, 0.13, 0.14);
      hiss(ctx, out, t, 0.08, 0.08, 4000);
      return 0.15;
    case 'land':
      hiss(ctx, out, t, 0.07, 0.18, 900);
      return 0.08;
    case 'spark':
      tone(ctx, out, t, 'sine', 1319, 1319, 0.09, 0.22);
      tone(ctx, out, t + 0.06, 'sine', 1976, 1976, 0.16, 0.2);
      tone(ctx, out, t + 0.06, 'triangle', 988, 988, 0.12, 0.08);
      return 0.24;
    case 'die':
      tone(ctx, out, t, 'sawtooth', 520, 70, 0.45, 0.16);
      hiss(ctx, out, t, 0.5, 0.3, 2500);
      return 0.52;
    case 'clear':
      [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) =>
        tone(ctx, out, t + i * 0.09, i % 2 ? 'square' : 'triangle', f, f, i === 6 ? 0.5 : 0.12, 0.13),
      );
      return 1.1;
    case 'pause':
      tone(ctx, out, t, 'triangle', 660, 440, 0.12, 0.12);
      return 0.14;
  }
}

/** A soft pentatonic loop: bass on beats, a seeded melody on eighths. */
export class Music {
  private next = 0;
  private stepIndex = 0;
  private readonly melody: number[];
  private readonly bus: GainNode;
  private readonly ctx: AudioContext;

  constructor(ctx: AudioContext, out: AudioNode, seed: number) {
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.35;
    this.bus.connect(out);
    const scale = [0, 3, 5, 7, 10, 12, 15];
    let s = seed >>> 0 || 1;
    this.melody = Array.from({ length: 16 }, () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s >>> 24) % 5 === 0 ? -1 : (scale[(s >>> 16) % scale.length] ?? 0);
    });
  }

  /** Call every frame while music should play; schedules ~0.2 s ahead. */
  pump(): void {
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    const stepDur = 0.2;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05;
    while (this.next < ctx.currentTime + 0.2) {
      const i = this.stepIndex++ % 16;
      const semis = this.melody[i] ?? -1;
      if (semis >= 0) tone(ctx, this.bus, this.next, 'triangle', 330 * 2 ** (semis / 12), 330 * 2 ** (semis / 12), 0.18, 0.06);
      if (i % 4 === 0) {
        const root = [110, 98, 87.3, 98][Math.floor(i / 4)] ?? 110;
        tone(ctx, this.bus, this.next, 'sine', root, root, 0.35, 0.12);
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
  const ctx = new OfflineAudioContext(1, Math.ceil(rate * 1.4), rate);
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
