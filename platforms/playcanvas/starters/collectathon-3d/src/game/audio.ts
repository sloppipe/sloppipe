// Sound made in code with Web Audio: no audio files. Every effect is a function of
// (context, destination, start time) so the same code plays live and renders offline for checks.

export type SfxName = 'start' | 'collect' | 'bump' | 'fall' | 'splash' | 'zap' | 'respawn' | 'finish' | 'pause';
export const SFX_NAMES: readonly SfxName[] = ['start', 'collect', 'bump', 'fall', 'splash', 'zap', 'respawn', 'finish', 'pause'];

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.8), ctx.sampleRate);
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
      [392, 523, 659, 784].forEach((f, i) => tone(ctx, out, t + i * 0.08, 'square', f, f, 0.1, 0.11));
      return 0.42;
    case 'collect':
      tone(ctx, out, t, 'triangle', 880, 880, 0.08, 0.2);
      tone(ctx, out, t + 0.05, 'square', 1320, 1320, 0.07, 0.08);
      tone(ctx, out, t + 0.1, 'triangle', 1760, 1760, 0.18, 0.18);
      return 0.3;
    case 'bump':
      tone(ctx, out, t, 'sine', 140, 60, 0.16, 0.35);
      hiss(ctx, out, t, 0.1, 0.2, 1200);
      return 0.18;
    case 'fall':
      tone(ctx, out, t, 'triangle', 700, 160, 0.55, 0.16);
      return 0.56;
    case 'splash':
      hiss(ctx, out, t, 0.6, 0.42, 3500);
      hiss(ctx, out, t + 0.05, 0.35, 0.2, 9000, 'highpass');
      return 0.66;
    case 'zap':
      for (let i = 0; i < 6; i++) tone(ctx, out, t + i * 0.045, 'sawtooth', 1800 - i * 180, 300, 0.05, 0.12);
      hiss(ctx, out, t, 0.35, 0.22, 7000, 'highpass');
      return 0.4;
    case 'respawn':
      tone(ctx, out, t, 'sine', 300, 900, 0.22, 0.18);
      return 0.24;
    case 'finish':
      [523, 659, 784, 1047, 784, 1047, 1319, 1568].forEach((f, i) =>
        tone(ctx, out, t + i * 0.09, i % 2 ? 'square' : 'triangle', f, f, i === 7 ? 0.55 : 0.12, 0.12),
      );
      return 1.25;
    case 'pause':
      tone(ctx, out, t, 'triangle', 660, 440, 0.12, 0.12);
      return 0.14;
  }
}

/** Live audio: a context created on the first user gesture, SFX and an engine hum that follows speed. */
export class Sound {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private humOsc: OscillatorNode | null = null;
  private humGain: GainNode | null = null;
  muted = false;
  played = 0;

  /** Call from a user gesture (key or pointer); browsers only start audio after one. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(this.ctx.destination);
    this.humOsc = this.ctx.createOscillator();
    this.humOsc.type = 'sawtooth';
    this.humOsc.frequency.value = 50;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    this.humGain = this.ctx.createGain();
    this.humGain.gain.value = 0;
    this.humOsc.connect(lp).connect(this.humGain).connect(this.master);
    this.humOsc.start();
  }

  play(name: SfxName): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    playSfx(this.ctx, this.master, name);
    this.played += 1;
  }

  /** Engine hum: pitch and level follow |speed| (0 = silent). */
  engine(speed: number, on: boolean): void {
    if (!this.ctx || !this.humOsc || !this.humGain) return;
    const t = this.ctx.currentTime;
    const s = Math.min(1, Math.abs(speed) / 9);
    this.humOsc.frequency.setTargetAtTime(48 + 70 * s, t, 0.05);
    this.humGain.gain.setTargetAtTime(on ? 0.02 + 0.05 * s : 0, t, 0.08);
  }

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.8;
  }

  info(): { context: string; sfxPlayed: number; muted: boolean } {
    return { context: this.ctx?.state ?? 'none', sfxPlayed: this.played, muted: this.muted };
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
