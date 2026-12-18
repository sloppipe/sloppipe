// The song clock. Song time comes from the AudioContext, never from frames or Date: the audio
// hardware is the one clock the player actually hears, and frame timing jitters.
//
// AudioContext.currentTime is the time of the audio being *rendered*; the speaker plays it
// later (output latency). getOutputTimestamp() pairs the context time *at the speaker* with a
// performance.now() time, so mapping an input event's timeStamp (same clock as performance.now)
// through it gives the song position the player was hearing when they pressed. What it cannot
// know (input device lag, Bluetooth headphones that under-report latency, display lag) is left
// to the player's calibration offset.

export interface OutputStamp {
  contextTime: number;
  performanceTime: number;
}

export type ClockSource = 'output' | 'current';

/** Stamps older or newer than this are not extrapolated (e.g. just after a resume). */
const MAX_EXTRAPOLATE_MS = 250;

/** Context time (s) audible at performance time `perfMs`. Pure, for the logic tests.
 * Prefers the output stamp; falls back to currentTime minus the reported latency. */
export function audibleContextTime(
  stamp: OutputStamp | null,
  perfMs: number,
  currentTime: number,
  nowMs: number,
  latencyS: number,
): { t: number; source: ClockSource } {
  if (stamp && stamp.performanceTime > 0 && stamp.contextTime > 0 && Math.abs(perfMs - stamp.performanceTime) <= MAX_EXTRAPOLATE_MS)
    return { t: stamp.contextTime + (perfMs - stamp.performanceTime) / 1000, source: 'output' };
  return { t: currentTime - latencyS - (nowMs - perfMs) / 1000, source: 'current' };
}

export class SongClock {
  readonly ctx: AudioContext;
  /** Context time (s) of song time 0 (bar 1, beat 1). */
  startCtx = 0;
  source: ClockSource = 'current';
  /** How many reads used each source while running (observability: 'output' should dominate). */
  readonly samples: Record<ClockSource, number> = { output: 0, current: 0 };

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
  }

  latencyS(): number {
    return this.ctx.outputLatency || this.ctx.baseLatency || 0;
  }

  /** Audible context time at `perfMs` (an event.timeStamp or performance.now()). */
  audibleAt(perfMs: number): number {
    const ctx = this.ctx;
    const now = performance.now();
    if (ctx.state !== 'running') {
      // Suspended (paused): the clock stands still.
      return ctx.currentTime - this.latencyS();
    }
    const stamp = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    const r = audibleContextTime(
      stamp && stamp.contextTime !== undefined && stamp.performanceTime !== undefined
        ? { contextTime: stamp.contextTime, performanceTime: stamp.performanceTime }
        : null,
      perfMs,
      ctx.currentTime,
      now,
      this.latencyS(),
    );
    this.source = r.source;
    this.samples[r.source]++;
    return r.t;
  }

  /** Song ms the player heard at `perfMs`. */
  songMsAt(perfMs: number): number {
    return (this.audibleAt(perfMs) - this.startCtx) * 1000;
  }

  /** Context time (s) at which song time `ms` must be scheduled to play. */
  ctxTimeOf(ms: number): number {
    return this.startCtx + ms / 1000;
  }
}
