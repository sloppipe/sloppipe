// Every rhythm number in one place. Units: milliseconds of song time, measured on the audio clock
// (see src/game/clock.ts), never frames. Song time 0 is the first beat of bar 1 of the chart.

/** Hit windows, inclusive, on |press - note| after the calibration offset is applied. */
export const WINDOWS = {
  perfectMs: 45,
  goodMs: 100,
  /** A press within this but outside GOOD still takes the note, as a MISS (too early or late).
   * A note nobody pressed becomes a MISS once song time passes note + missMs. */
  missMs: 150,
} as const;

export const SCORE = {
  perfect: 300,
  good: 100,
  /** Multiplier = 1 + comboStep * min(floor(combo / comboEvery), comboSteps): 1x .. 2x. */
  comboEvery: 10,
  comboStep: 0.25,
  comboSteps: 4,
} as const;

/** The fail meter. Reaching 0 ends the run as "signal lost". */
export const HEALTH = {
  start: 50,
  max: 100,
  perfect: 3,
  good: 1,
  miss: -12,
} as const;

/** Grade by accuracy = (perfect + 0.5 * good) / notes. First match wins. */
export const GRADES: readonly { grade: string; min: number }[] = [
  { grade: 'S', min: 0.95 },
  { grade: 'A', min: 0.85 },
  { grade: 'B', min: 0.7 },
  { grade: 'C', min: 0.5 },
  { grade: 'D', min: 0 },
];

export const SONG = {
  /** Metronome beats before bar 1 (the count-in). */
  countInBeats: 4,
  /** Scheduling lead when a run starts, so the first click is never late. */
  startLeadMs: 150,
  /** Results appear this long after the last bar ends. */
  tailMs: 400,
} as const;

/** Calibration offset (ms): what the player's presses lag the audio by. Positive = presses late. */
export const OFFSET = { min: -250, max: 250, step: 5, calibrationBpm: 100, calibrationTaps: 8 } as const;

export const CHART_LIMITS = {
  lanes: 4,
  minBpm: 60,
  maxBpm: 220,
  divisions: [1, 2, 4] as readonly number[],
  beatsPerBar: 4,
  minNotes: 8,
  maxSeconds: 120,
  /** Notes in one lane must be at least this far apart, so one press can never fit two notes. */
  minSameLaneGapMs: 2 * WINDOWS.goodMs,
} as const;

/** Note fall speed on screen: px per ms of song time (rendering only). */
export const SCROLL_PX_PER_MS = 0.6;
