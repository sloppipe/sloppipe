// Sound made in code with Web Audio: no audio files. Every effect is a function of
// (context, destination, start time) so the same code plays live and renders offline for checks.

export type SfxName = 'tap' | 'buy' | 'upgrade' | 'goal' | 'release' | 'perk' | 'finale' | 'nope' | 'ui' | 'away' | 'unlock';
export const SFX_NAMES: readonly SfxName[] = ['tap', 'buy', 'upgrade', 'goal', 'release', 'perk', 'finale', 'nope', 'ui', 'away', 'unlock'];

// A major pentatonic, so any run of taps sounds like a tune rather than noise.
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];
const hz = (semis: number, root = 523.25) => root * 2 ** (semis / 12);

function bell(ctx: BaseAudioContext, out: AudioNode, t: number, f: number, dur: number, vol: number): void {
  // Two partials, quick attack, long soft tail.
  for (const [mul, v] of [
    [1, 1],
    [2.76, 0.25],
  ] as const) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f * mul, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * v, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur * (mul > 1 ? 0.4 : 1));
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
}

function tone(ctx: BaseAudioContext, out: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, attack = 0.01): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function shimmer(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, vol: number): void {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.5), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 1234567;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1103515245 + 12345) >>> 0;
      d[i] = (s / 2147483648 - 1) * 0.7;
    }
    noiseCache.set(ctx, buf);
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.setValueAtTime(5000, t);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
  src.stop(t + dur + 0.02);
}

/** Schedule one effect. `n` varies it (the tap's note). Returns its length in seconds. */
export function playSfx(ctx: BaseAudioContext, out: AudioNode, name: SfxName, t = ctx.currentTime, n = 0): number {
  switch (name) {
    case 'tap':
      bell(ctx, out, t, hz(PENTA[Math.abs(n) % PENTA.length]!), 0.35, 0.16);
      return 0.36;
    case 'buy':
      bell(ctx, out, t, hz(0, 392), 0.25, 0.16);
      bell(ctx, out, t + 0.06, hz(7, 392), 0.3, 0.13);
      return 0.37;
    case 'upgrade':
      [0, 4, 7, 12].forEach((s, i) => bell(ctx, out, t + i * 0.055, hz(s), 0.4, 0.12));
      shimmer(ctx, out, t, 0.4, 0.05);
      return 0.6;
    case 'goal':
      bell(ctx, out, t, hz(7), 0.5, 0.15);
      bell(ctx, out, t + 0.12, hz(12), 0.7, 0.15);
      return 0.83;
    case 'release':
      tone(ctx, out, t, 'sine', 196, 784, 1.2, 0.14, 0.4);
      shimmer(ctx, out, t, 1.4, 0.1);
      [12, 16, 19, 24].forEach((s, i) => bell(ctx, out, t + 0.6 + i * 0.12, hz(s, 392), 0.9, 0.1));
      return 1.6;
    case 'perk':
      [0, 7, 12].forEach((s, i) => bell(ctx, out, t + i * 0.09, hz(s, 659.25), 0.6, 0.12));
      return 0.8;
    case 'finale':
      [0, 4, 7].forEach((s) => tone(ctx, out, t, 'triangle', hz(s, 261.63), hz(s, 261.63), 2.2, 0.07, 0.5));
      [12, 16, 19, 24, 28].forEach((s, i) => bell(ctx, out, t + 0.4 + i * 0.18, hz(s, 261.63), 1.2, 0.1));
      shimmer(ctx, out, t + 0.2, 1.8, 0.06);
      return 2.3;
    case 'nope':
      tone(ctx, out, t, 'triangle', 220, 180, 0.14, 0.12);
      return 0.15;
    case 'ui':
      tone(ctx, out, t, 'sine', 1100, 1100, 0.05, 0.07);
      return 0.06;
    case 'away':
      [0, 4, 7, 11, 14].forEach((s, i) => bell(ctx, out, t + i * 0.1, hz(s, 440), 0.8, 0.09));
      return 1.2;
    case 'unlock':
      bell(ctx, out, t, hz(12), 0.3, 0.1);
      bell(ctx, out, t + 0.07, hz(19), 0.4, 0.08);
      return 0.48;
  }
}

/** A slow night pad: four soft chords and a few bell notes, around 32 seconds a loop. */
export class Music {
  private next = 0;
  private step = 0;
  private readonly bus: GainNode;
  private readonly ctx: AudioContext;
  private on = false;

  constructor(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.0001;
    this.bus.connect(out);
  }

  set enabled(v: boolean) {
    this.on = v;
    this.bus.gain.setTargetAtTime(v ? 0.55 : 0.0001, this.ctx.currentTime, 0.4);
  }

  /** Call every frame; schedules about half a second ahead. */
  pump(): void {
    const ctx = this.ctx;
    if (!this.on || ctx.state !== 'running') return;
    const beat = 1;
    const chords = [
      [0, 4, 7],
      [-3, 0, 4],
      [-7, -3, 0],
      [-5, -1, 2],
    ];
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.1;
    while (this.next < ctx.currentTime + 0.5) {
      const i = this.step++ % 32;
      const chord = chords[Math.floor(i / 8)]!;
      if (i % 8 === 0) for (const s of chord) tone(ctx, this.bus, this.next, 'sine', hz(s, 196), hz(s, 196), beat * 8.5, 0.035, 2.5);
      if (i % 4 === 2 && (i * 7) % 3 !== 0) bell(ctx, this.bus, this.next, hz(chord[(i >> 2) % 3]! + 12, 392), 1.8, 0.03);
      this.next += beat;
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

/** Render one effect offline and measure it (the browser test's silence and clipping check). */
export async function measureSfx(name: SfxName): Promise<SfxStats> {
  const rate = 22050;
  const ctx = new OfflineAudioContext(1, Math.ceil(rate * 2.6), rate);
  const len = playSfx(ctx, ctx.destination, name, 0, 3);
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
