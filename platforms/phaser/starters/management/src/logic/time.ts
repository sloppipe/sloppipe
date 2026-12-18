// Time controls: wall time -> whole sim ticks. Pure, so the logic tests cover the speeds. The
// renderer adds real elapsed ms (performance.now(), not Phaser's clamped delta) to an accumulator
// and steps exactly the ticks this returns; game rules only ever count ticks.

export const SPEEDS = [0, 1, 2] as const;
export type Speed = (typeof SPEEDS)[number];

/** Never step more than this many ticks in one frame (a stalled tab must not fast-forward a day). */
export const MAX_TICKS_PER_FRAME = 8;

/** Ticks due for `accMs` of accumulated wall time at `speed` x `ticksPerSecond`; returns
 * [ticks, leftover ms to carry]. Paused (speed 0) never ticks and drops the accumulator. */
export function ticksDue(accMs: number, speed: Speed, ticksPerSecond: number): [number, number] {
  if (speed === 0 || accMs <= 0) return [0, 0];
  const per = 1000 / (ticksPerSecond * speed);
  const n = Math.floor(accMs / per);
  if (n > MAX_TICKS_PER_FRAME) return [MAX_TICKS_PER_FRAME, 0];
  return [n, accMs - n * per];
}
