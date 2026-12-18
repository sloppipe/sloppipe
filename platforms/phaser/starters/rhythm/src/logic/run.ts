// One play of a chart. Pure and deterministic: no clocks, no Phaser, no DOM. The game converts
// every input event to a song time (ms, audio clock, calibration offset already applied) and calls
// press(); once per frame it calls advance() with the current song time so unplayed notes expire.
// Same presses at the same song times -> same results, always.

import type { ChartData } from './chart.ts';
import { GRADES, HEALTH, OFFSET, SCORE, SONG, WINDOWS } from './tuning.ts';

export type Judgement = 'perfect' | 'good' | 'miss';
export type Outcome = 'cleared' | 'failed';

/** Judgement for a press `deltaMs` away from a note (negative = early). null: too far to count. */
export function judge(deltaMs: number): Judgement | null {
  const d = Math.abs(deltaMs);
  if (d <= WINDOWS.perfectMs) return 'perfect';
  if (d <= WINDOWS.goodMs) return 'good';
  if (d <= WINDOWS.missMs) return 'miss';
  return null;
}

export function comboMultiplier(combo: number): number {
  return 1 + SCORE.comboStep * Math.min(Math.floor(combo / SCORE.comboEvery), SCORE.comboSteps);
}

export interface NoteResult {
  judgement: Judgement;
  /** Press time - note time (ms); null when the note expired unplayed. */
  deltaMs: number | null;
}

export type RunEvent =
  | { type: 'hit'; index: number; lane: number; judgement: Judgement; deltaMs: number; combo: number; gained: number }
  | { type: 'expire'; index: number; lane: number }
  | { type: 'stray'; lane: number; atMs: number }
  | { type: 'end'; outcome: Outcome; grade: string };

export interface Run {
  readonly chart: ChartData;
  results: (NoteResult | null)[];
  counts: Record<Judgement, number>;
  strays: number;
  combo: number;
  maxCombo: number;
  score: number;
  health: number;
  outcome: Outcome | null;
  grade: string | null;
  /** Latest song time seen by advance(). */
  nowMs: number;
  lastHit: { index: number; lane: number; judgement: Judgement; deltaMs: number } | null;
}

export function createRun(chart: ChartData): Run {
  return {
    chart,
    results: chart.notes.map(() => null),
    counts: { perfect: 0, good: 0, miss: 0 },
    strays: 0,
    combo: 0,
    maxCombo: 0,
    score: 0,
    health: HEALTH.start,
    outcome: null,
    grade: null,
    nowMs: -Infinity,
    lastHit: null,
  };
}

function apply(run: Run, j: Judgement, out: RunEvent[]): number {
  run.counts[j]++;
  let gained = 0;
  if (j === 'miss') {
    run.combo = 0;
    run.health = Math.max(0, run.health + HEALTH.miss);
  } else {
    run.combo++;
    run.maxCombo = Math.max(run.maxCombo, run.combo);
    gained = Math.round(SCORE[j] * comboMultiplier(run.combo));
    run.score += gained;
    run.health = Math.min(HEALTH.max, run.health + HEALTH[j]);
  }
  if (run.health <= 0 && run.outcome === null) finish(run, 'failed', out);
  return gained;
}

function finish(run: Run, outcome: Outcome, out: RunEvent[]): void {
  run.outcome = outcome;
  run.grade = outcome === 'failed' ? 'F' : gradeFor(accuracy(run));
  out.push({ type: 'end', outcome, grade: run.grade });
}

/** A press in `lane` at song time `atMs`. Takes the nearest unplayed note in that lane within the
 * MISS window; a press near no note is a stray (counted, no penalty). */
export function press(run: Run, lane: number, atMs: number): RunEvent[] {
  const out: RunEvent[] = [];
  if (run.outcome !== null) return out;
  let best = -1;
  let bestAbs = Infinity;
  for (const n of run.chart.notes) {
    if (n.lane !== lane || run.results[n.index] !== null) continue;
    const a = Math.abs(atMs - n.ms);
    if (a <= WINDOWS.missMs && a < bestAbs) {
      best = n.index;
      bestAbs = a;
    }
    if (n.ms - atMs > WINDOWS.missMs) break;
  }
  if (best < 0) {
    run.strays++;
    out.push({ type: 'stray', lane, atMs });
    return out;
  }
  const note = run.chart.notes[best]!;
  const deltaMs = atMs - note.ms;
  const j = judge(deltaMs)!;
  run.results[best] = { judgement: j, deltaMs };
  run.lastHit = { index: best, lane, judgement: j, deltaMs };
  const gained = apply(run, j, out);
  out.unshift({ type: 'hit', index: best, lane, judgement: j, deltaMs, combo: run.combo, gained });
  return out;
}

/** Move song time forward: notes more than missMs in the past expire as MISS; the run clears
 * once the song (plus a short tail) is over. Time never moves backwards here. */
export function advance(run: Run, nowMs: number): RunEvent[] {
  const out: RunEvent[] = [];
  if (run.outcome !== null || nowMs <= run.nowMs) return out;
  run.nowMs = nowMs;
  for (const n of run.chart.notes) {
    if (n.ms + WINDOWS.missMs >= nowMs) break;
    if (run.results[n.index] !== null) continue;
    run.results[n.index] = { judgement: 'miss', deltaMs: null };
    out.push({ type: 'expire', index: n.index, lane: n.lane });
    apply(run, 'miss', out);
    if (run.outcome !== null) return out;
  }
  if (nowMs >= run.chart.lengthMs + SONG.tailMs && run.results.every((r) => r !== null)) finish(run, 'cleared', out);
  return out;
}

export function accuracy(run: Run): number {
  const total = run.chart.notes.length;
  return total === 0 ? 0 : (run.counts.perfect + 0.5 * run.counts.good) / total;
}

export function gradeFor(acc: number): string {
  for (const g of GRADES) if (acc >= g.min - 1e-12) return g.grade;
  return 'D';
}

/** Compact per-note results for observation: '.' unplayed, 'P' perfect, 'G' good, 'M' miss. */
export function resultString(run: Run): string {
  return run.results.map((r) => (r === null ? '.' : r.judgement === 'perfect' ? 'P' : r.judgement === 'good' ? 'G' : 'M')).join('');
}

/** Calibration: suggest an input offset from tap deltas (tap time - click time, ms, measured with
 * offset 0). The median ignores a stray early or late tap; the result is clamped and rounded to
 * the nudge step. null until there are at least 4 taps. */
export function suggestOffset(deltasMs: readonly number[]): number | null {
  if (deltasMs.length < 4) return null;
  const s = [...deltasMs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  const median = s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  return clampOffset(Math.round(median / OFFSET.step) * OFFSET.step);
}

export function clampOffset(ms: number): number {
  return Math.max(OFFSET.min, Math.min(OFFSET.max, Math.round(ms))) || 0; // `|| 0` folds -0
}
