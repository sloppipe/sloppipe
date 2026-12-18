// Every gameplay number in one place. Units: pixels and ticks (one tick = 1/60 s of game time;
// the renderer steps the simulation at a fixed 60 Hz no matter the display rate).

export const TICK_HZ = 60;

export const PLAYER = { w: 10, h: 14 } as const;

export const RUN = {
  maxSpeed: 2.0, // px/tick (120 px/s)
  groundAccel: 0.25,
  groundDecel: 0.35,
  airAccel: 0.18,
} as const;

export const JUMP = {
  velocity: -5.4, // px/tick at take-off
  gravityHeld: 0.3, // while rising with jump held
  gravity: 0.6, // falling, or rising after release
  cutVelocity: -2.0, // releasing jump while rising faster than this clamps to it (variable height)
  maxFall: 5.5,
  coyoteTicks: 6, // can still jump this many ticks after walking off a ledge
  bufferTicks: 6, // a press this many ticks before landing still jumps on landing
} as const;

export const TIMING = {
  dyingTicks: 42, // death animation before respawn
  clearInputDelayTicks: 30, // ignore start on the clear screen for this long
  parTicks: 45 * TICK_HZ, // time bonus runs out at 45 s
} as const;

export const SCORE = {
  spark: 100,
  /** Time bonus: 10 points per 6 ticks under par. */
  bonusPer6Ticks: 10,
} as const;

/** Full-hold apex height and air time on flat ground, derived from the numbers above. */
export function fullJumpApexPx(): number {
  const v = -JUMP.velocity;
  return (v * v) / (2 * JUMP.gravityHeld);
}
