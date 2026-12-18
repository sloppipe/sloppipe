// The one source of time. The game reads `now()` (ms, wall-clock based) and never Date.now()
// directly, so tests can hand it a fake clock.
//
// Test-only speed-up: `?speed=N` (2..10000) makes the clock run N times faster than the wall
// clock. It only scales elapsed time, from a fixed epoch, so time away still counts across
// reloads; it never sets or changes game state. Anything else (missing, 1, junk) is real time.

export interface Clock {
  now(): number;
  readonly speed: number;
}

/** Fixed origin for the sped-up clock, so the same wall time maps to the same game time on every load. */
export const EPOCH = Date.UTC(2026, 0, 1);
export const MAX_SPEED = 10_000;

export function readSpeed(search: string): number {
  const m = /[?&]speed=(\d{1,5})(?:&|$)/.exec(search);
  const n = m ? Number(m[1]) : 1;
  return Number.isInteger(n) && n >= 1 && n <= MAX_SPEED ? n : 1;
}

export function wallClock(speed = 1, wall: () => number = () => Date.now()): Clock {
  return {
    speed,
    now: () => (speed === 1 ? wall() : EPOCH + (wall() - EPOCH) * speed),
  };
}

/** Elapsed time between two clock readings that we are willing to believe: a clock that went
 * backwards (or a corrupt timestamp) counts as no time at all. */
export function elapsed(from: number, to: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return to > from ? to - from : 0;
}
