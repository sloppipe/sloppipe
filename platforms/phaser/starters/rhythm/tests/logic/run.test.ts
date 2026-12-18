import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { audibleContextTime } from '../../src/game/clock.ts';
import { ChartError, parseChart, type ChartData } from '../../src/logic/chart.ts';
import { fnv1a, mulberry32 } from '../../src/logic/rng.ts';
import { accuracy, advance, clampOffset, comboMultiplier, createRun, gradeFor, judge, press, resultString, suggestOffset, type Run } from '../../src/logic/run.ts';
import { CHART_LIMITS, HEALTH, OFFSET, SCORE, SONG, WINDOWS } from '../../src/logic/tuning.ts';

const SHIPPED = readFileSync(new URL('../../charts/pulse-relay.txt', import.meta.url), 'utf8');
const shipped = () => parseChart(SHIPPED, 'pulse-relay');

/** A small valid chart: bpm 120 (500 ms beats), division 1, 3 bars, one note per beat cycling lanes. */
function chart(text?: string): ChartData {
  return parseChart(
    text ??
      ['; title: Test', '; bpm: 120', '; division: 1', 'x...', '.x..', '..x.', '...x', '--', 'x...', '.x..', '..x.', '...x', '--', 'x..x', '....', '.xx.', '....', '--'].join('\n'),
    'test',
  );
}

function playAll(run: Run, deltaOf: (i: number) => number | null): void {
  for (const n of run.chart.notes) {
    const d = deltaOf(n.index);
    advance(run, n.ms - WINDOWS.missMs - 1);
    if (d !== null) press(run, n.lane, n.ms + d);
  }
  advance(run, run.chart.lengthMs + SONG.tailMs);
}

describe('judgement windows (inclusive boundaries, either side)', () => {
  it.each([
    [0, 'perfect'],
    [WINDOWS.perfectMs, 'perfect'],
    [-WINDOWS.perfectMs, 'perfect'],
    [WINDOWS.perfectMs + 0.001, 'good'],
    [-WINDOWS.perfectMs - 0.001, 'good'],
    [WINDOWS.goodMs, 'good'],
    [-WINDOWS.goodMs, 'good'],
    [WINDOWS.goodMs + 0.001, 'miss'],
    [-WINDOWS.goodMs - 0.001, 'miss'],
    [WINDOWS.missMs, 'miss'],
    [-WINDOWS.missMs, 'miss'],
    [WINDOWS.missMs + 0.001, null],
    [-WINDOWS.missMs - 0.001, null],
  ] as const)('delta %s ms -> %s', (d, want) => {
    expect(judge(d)).toBe(want);
  });

  it('press() uses the same boundaries against a real note', () => {
    const c = chart();
    const n = c.notes[4]!;
    for (const [d, want] of [
      [45, 'perfect'],
      [45.5, 'good'],
      [-100, 'good'],
      [-100.5, 'miss'],
      [150, 'miss'],
    ] as const) {
      const run = createRun(c);
      const ev = press(run, n.lane, n.ms + d);
      expect(ev[0]).toMatchObject({ type: 'hit', index: n.index, judgement: want });
    }
    const run = createRun(c);
    expect(press(run, n.lane, n.ms + 150.5)[0]).toMatchObject({ type: 'stray' });
    expect(run.results[n.index]).toBeNull();
  });

  it('an unplayed note expires as MISS only once song time passes note + missMs', () => {
    const c = chart();
    const run = createRun(c);
    const n = c.notes[0]!;
    expect(advance(run, n.ms + WINDOWS.missMs)).toEqual([]);
    expect(run.results[0]).toBeNull();
    // A late press at the very edge still takes the note (as a MISS, with its delta).
    const ev = press(run, n.lane, n.ms + WINDOWS.missMs);
    expect(ev[0]).toMatchObject({ type: 'hit', judgement: 'miss', deltaMs: WINDOWS.missMs });
    const run2 = createRun(c);
    const ev2 = advance(run2, n.ms + WINDOWS.missMs + 0.001);
    expect(ev2[0]).toMatchObject({ type: 'expire', index: 0 });
    expect(run2.results[0]).toEqual({ judgement: 'miss', deltaMs: null });
  });

  it('wrong lane or a second press on a judged note is a stray, with no penalty', () => {
    const c = chart();
    const run = createRun(c);
    const n = c.notes[0]!;
    expect(press(run, (n.lane + 1) % 4, n.ms)[0]).toMatchObject({ type: 'stray' });
    expect(press(run, n.lane, n.ms)[0]).toMatchObject({ type: 'hit', judgement: 'perfect' });
    expect(press(run, n.lane, n.ms + 5)[0]).toMatchObject({ type: 'stray' });
    expect(run.strays).toBe(2);
    expect(run.health).toBe(HEALTH.start + HEALTH.perfect);
    expect(run.combo).toBe(1);
  });

  it('takes the nearest unplayed note in the lane, not the oldest', () => {
    // Same lane 250 ms apart (bpm 120, division 2 -> 250 ms rows).
    const c = parseChart(['; bpm: 120', '; division: 2', 'x...', 'x...', ...Array(6).fill('....'), '--', 'x...', '.x..', '..x.', '...x', 'x...', '.x..', '..x.', '...x', '--'].join('\n'), 'pair');
    const run = createRun(c);
    // 130 ms after the first note = 120 ms before the second: the second is nearer.
    expect(press(run, 0, 130)[0]).toMatchObject({ type: 'hit', index: 1, judgement: 'miss' });
    const run2 = createRun(c);
    expect(press(run2, 0, 160)[0]).toMatchObject({ type: 'hit', index: 1, judgement: 'good', deltaMs: -90 });
  });
});

describe('scoring, combo and the fail meter', () => {
  it('combo multiplier steps every 10 and caps at 2x', () => {
    expect([0, 9, 10, 19, 20, 30, 40, 99].map(comboMultiplier)).toEqual([1, 1, 1.25, 1.25, 1.5, 1.75, 2, 2]);
  });

  it('an all-PERFECT run on the shipped chart scores the closed-form total, grade S', () => {
    const c = shipped();
    const run = createRun(c);
    playAll(run, () => 0);
    let want = 0;
    for (let k = 1; k <= c.notes.length; k++) want += Math.round(SCORE.perfect * comboMultiplier(k));
    expect(run.score).toBe(want);
    expect(run.maxCombo).toBe(c.notes.length);
    expect(run.outcome).toBe('cleared');
    expect(run.grade).toBe('S');
    expect(accuracy(run)).toBe(1);
    expect(run.health).toBe(HEALTH.max);
  });

  it('a MISS resets the combo but keeps the best; GOOD scores less than PERFECT', () => {
    const c = chart();
    const run = createRun(c);
    playAll(run, (i) => (i === 3 ? null : i === 5 ? 80 : 0));
    expect(run.counts).toEqual({ perfect: c.notes.length - 2, good: 1, miss: 1 });
    expect(run.maxCombo).toBe(c.notes.length - 4);
    expect(resultString(run)[3]).toBe('M');
    expect(resultString(run)[5]).toBe('G');
    expect(run.outcome).toBe('cleared');
  });

  it('five misses in a row from the start empty the meter: failed, grade F, input ignored', () => {
    const c = shipped();
    const run = createRun(c);
    const misses = Math.ceil(HEALTH.start / -HEALTH.miss);
    const fifth = c.notes[misses - 1]!;
    const ev = advance(run, fifth.ms + WINDOWS.missMs + 1);
    expect(ev.filter((e) => e.type === 'expire')).toHaveLength(misses);
    expect(ev.at(-1)).toEqual({ type: 'end', outcome: 'failed', grade: 'F' });
    expect(run.health).toBe(0);
    expect(run.outcome).toBe('failed');
    const next = c.notes[misses]!;
    expect(press(run, next.lane, next.ms)).toEqual([]);
  });

  it('the run only clears after the last bar plus the tail', () => {
    const c = chart();
    const run = createRun(c);
    playAll(run, () => 0);
    const run2 = createRun(c);
    for (const n of c.notes) press(run2, n.lane, n.ms);
    advance(run2, c.lengthMs + SONG.tailMs - 1);
    expect(run2.outcome).toBeNull();
    advance(run2, c.lengthMs + SONG.tailMs);
    expect(run2.outcome).toBe('cleared');
    expect(run.score).toBe(run2.score);
  });

  it.each([
    [1, 'S'],
    [0.95, 'S'],
    [0.9499, 'A'],
    [0.85, 'A'],
    [0.7, 'B'],
    [0.5, 'C'],
    [0.4999, 'D'],
    [0, 'D'],
  ] as const)('accuracy %s -> grade %s', (acc, g) => expect(gradeFor(acc)).toBe(g));
});

describe('determinism', () => {
  it('the same presses at the same song times give identical results', () => {
    const c = shipped();
    const trace = (seed: number) => {
      const rnd = mulberry32(seed);
      const run = createRun(c);
      for (const n of c.notes) {
        advance(run, n.ms - 200);
        const r = rnd();
        if (r < 0.1) continue; // skipped -> expires
        press(run, r < 0.15 ? (n.lane + 1) % 4 : n.lane, n.ms + (rnd() - 0.5) * 220);
      }
      advance(run, c.lengthMs + SONG.tailMs);
      return fnv1a(JSON.stringify({ r: run.results, s: run.score, c: run.counts, h: run.health, o: run.outcome, g: run.grade }));
    };
    for (const seed of [1, 2, 3]) expect(trace(seed)).toBe(trace(seed));
    expect(new Set([1, 2, 3].map(trace)).size).toBe(3);
  });
});

describe('calibration and the audio clock', () => {
  it('suggests the median tap offset, rounded to the nudge step, once there are 4 taps', () => {
    expect(suggestOffset([10, 20, 30])).toBeNull();
    expect(suggestOffset([22, 18, 25, 19])).toBe(20);
    expect(suggestOffset([31, 29, 33, 500, -400, 30, 32])).toBe(30); // outliers ignored
    expect(suggestOffset([-12, -13, -11, -14])).toBe(-10);
    expect(suggestOffset([1, 2, -1, -2])).toBe(0);
    expect(suggestOffset([900, 900, 900, 900])).toBe(OFFSET.max);
    expect(clampOffset(-1000)).toBe(OFFSET.min);
  });

  it('an offset shifts judgement: a press 30 ms late with offset +30 is dead on', () => {
    const c = chart();
    const n = c.notes[2]!;
    const offset = 30;
    const heard = n.ms + 30; // the song time the player heard when they pressed
    expect(press(createRun(c), n.lane, heard - offset)[0]).toMatchObject({ judgement: 'perfect', deltaMs: 0 });
  });

  it('maps an event time through the output stamp; stale stamps fall back to currentTime - latency', () => {
    const stamp = { contextTime: 10, performanceTime: 5000 };
    expect(audibleContextTime(stamp, 5040, 10.1, 5045, 0.03)).toEqual({ t: 10.04, source: 'output' });
    expect(audibleContextTime(stamp, 4990, 10.1, 5045, 0.03).t).toBeCloseTo(9.99, 9);
    const stale = audibleContextTime(stamp, 9000, 14.2, 9010, 0.03);
    expect(stale.source).toBe('current');
    expect(stale.t).toBeCloseTo(14.2 - 0.03 - 0.01, 9);
    expect(audibleContextTime({ contextTime: 0, performanceTime: 0 }, 100, 1, 100, 0.02)).toEqual({ t: 0.98, source: 'current' });
    expect(audibleContextTime(null, 100, 1, 110, 0).t).toBeCloseTo(0.99, 9);
  });
});

describe('chart format', () => {
  // Only properties that must survive chart edits: authors are expected to change the notes.
  it('parses the shipped chart', () => {
    const c = shipped();
    expect(c.lanes).toBe(CHART_LIMITS.lanes);
    expect(c.lengthMs).toBeCloseTo(c.bars * 4 * c.beatMs, 6);
    expect(c.notes.length).toBeGreaterThanOrEqual(CHART_LIMITS.minNotes);
    expect(c.notes[0]!.index).toBe(0);
    for (let i = 1; i < c.notes.length; i++) {
      const a = c.notes[i - 1]!;
      const b = c.notes[i]!;
      expect(b.ms > a.ms || (b.ms === a.ms && b.lane > a.lane)).toBe(true);
      expect(b.index).toBe(i);
    }
    expect(c.lengthMs / 1000).toBeGreaterThanOrEqual(30);
    expect(c.lengthMs / 1000).toBeLessThanOrEqual(45);
  });

  it('places beats from bpm and division', () => {
    const c = parseChart(['; bpm: 150', '; division: 4', ...Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? 'xx..' : i % 4 === 2 ? '.x..' : '....')), '--'].join('\n'), 'd4');
    expect(c.beatMs).toBe(400);
    expect(c.notes.filter((n) => n.lane === 0).map((n) => n.ms)).toEqual([0, 400, 800, 1200]);
    expect(c.notes.filter((n) => n.lane === 1).map((n) => n.beat)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  });

  it('lists every problem in a broken chart', () => {
    const text = ['; bpm: 999', '; division: 3', 'x...', 'xx', 'q...', '--', 'x...', '....'].join('\n');
    let err: ChartError | null = null;
    try {
      parseChart(text, 'broken');
    } catch (e) {
      err = e as ChartError;
    }
    expect(err).toBeInstanceOf(ChartError);
    const msg = err!.problems.join('\n');
    expect(msg).toContain('bpm must be');
    expect(msg).toContain('division must be 1, 2 or 4');
    expect(msg).toContain('row is 2 wide');
    expect(msg).toContain("unknown character 'q'");
    expect(msg).toContain('last bar is not closed');
    expect(msg).toContain('at least 8 notes');
    expect(err!.message).toMatch(/^broken: \d+ problem/);
  });

  it('rejects a bar with the wrong number of rows and notes too close in one lane', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ['x...', '.x..', '..x.', '...x'][i % 4]!);
    expect(() => parseChart(['; bpm: 120', '; division: 1', ...rows(4), '--', ...rows(3), '--', ...rows(4), '--'].join('\n'), 'short')).toThrow(/bar 2 .*has 3 rows, expected 4/);
    // division 4 at 120 bpm: rows are 125 ms apart, so two notes in one lane on adjacent rows are too close.
    const close = ['; bpm: 120', '; division: 4', 'x...', 'x...', ...rows(14), '--'].join('\n');
    expect(() => parseChart(close, 'close')).toThrow(/lane 1: .* 125 ms apart; one lane needs >= 200 ms/);
  });

  it('requires bpm and division headers', () => {
    expect(() => parseChart(['x...', '--'].join('\n'), 'bare')).toThrow(/missing '; bpm: N'[\s\S]*missing '; division: N'/);
  });
});
