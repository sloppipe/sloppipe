// Plays the production bundle in Chromium with real keyboard and touch input. Every press is timed
// against the game's own song clock (the audio clock, read from window.__GAME_STATE__), and every
// assertion reads that frozen, read-only copy. Nothing here patches the game or moves its clock.

import { expect, test } from '@playwright/test';
import { box, capture, guard, keyboardPresser, overlaps, playChart, state, touchPresser, waitFor, warmUp, writeSummary } from './helpers.ts';

const medianOf = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1]! : null);

/** Note index the desktop run leaves alone on purpose (bar 1, beat 4). */
const SKIP = 3;

test.describe('desktop keyboard @desktop', () => {
  test('title, full song with PERFECTs and one deliberate MISS, results grade, retry', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./?seed=1');
    let s = await waitFor(page, (st) => st.mode === 'title', null);
    expect(s.touchControls).toBe(false);
    expect(s.chart.notes.length).toBeGreaterThan(40);
    await expect(page.locator('#pads')).toBeHidden();
    await capture(page, info, 'title');

    await page.keyboard.press('Enter');
    s = await waitFor(page, (st) => st.mode === 'playing' && st.songMs !== null, null);
    expect(s.songMs!, 'a count-in precedes bar 1').toBeLessThan(0);
    expect(s.audio.context).toBe('running');

    // Warm-up: play the opening to measure this host's input delivery lag, then retry (R) and play
    // the whole song starting from the learned lead.
    const keys = await keyboardPresser(page);
    const warm = await warmUp(page, keys, () => page.keyboard.press('KeyR'));
    s = await state(page);
    await page.keyboard.press('KeyR');
    s = await waitFor(page, (st, r) => st.mode === 'playing' && st.runId === r + 1, s.runId);
    const log = await playChart(page, keys, {
      leadMs: warm.leadMs,
      skip: [SKIP],
      onGap: async () => {
        await capture(page, info, 'gameplay');
      },
    });
    expect(log.captured, 'gameplay captured in a gap').toBe(true);
    s = await waitFor(page, (st) => st.mode === 'results', null, 30_000);
    expect(s.outcome).toBe('cleared');
    expect(s.results[SKIP], 'the note we left alone is a MISS').toBe('M');
    expect(s.results).not.toContain('.');
    expect(s.counts.perfect, 'at least one PERFECT').toBeGreaterThanOrEqual(1);
    expect(s.counts.perfect + s.counts.good + s.counts.miss).toBe(s.chart.notes.length);
    expect(['S', 'A', 'B', 'C', 'D']).toContain(s.grade);
    expect(s.score).toBeGreaterThan(0);
    // A screenshot on a loaded host can stall the harness past a note; allow two such skips.
    expect(log.lateSkipped.length, `harness-late notes ${log.lateSkipped.join(',')}`).toBeLessThanOrEqual(2);
    const out = s.clockSamples.output;
    expect(out / (out + s.clockSamples.current), 'song time comes from the audio output clock').toBeGreaterThan(0.9);
    // Every reported delta agrees with the stated windows.
    const abs = log.deltas.map(Math.abs).sort((a, b) => a - b);
    const median = abs[abs.length >> 1] ?? 0;
    expect(median, 'median |press - note| (ms)').toBeLessThanOrEqual(s.windows.perfectMs);
    await page.waitForTimeout(500); // let the results banner settle (visual only)
    await capture(page, info, 'results');
    writeSummary(info, {
      notes: { total: s.chart.notes.length, results: s.results, skipped: SKIP },
      counts: s.counts,
      grade: s.grade,
      score: s.score,
      maxCombo: s.maxCombo,
      accuracy: s.accuracy,
      timing: { clock: s.clock, clockSamples: s.clockSamples, outputLatencyMs: s.outputLatencyMs, medianAbsDeltaMs: median, leadMs: log.leadMs, presses: log.deltas.length, harnessLate: log.lateSkipped, deliveryLagMs: { median: medianOf(log.lags), max: log.lags.length ? Math.max(...log.lags) : null } },
      renderer: s.renderer,
      audio: s.audio,
    });

    // Retry from the results screen: a fresh run.
    const run = s.runId;
    await page.keyboard.press('Enter');
    s = await waitFor(page, (st, r) => st.runId === r + 1 && st.mode === 'playing', run);
    expect(s.score).toBe(0);
    expect(s.results).toMatch(/^\.+$/);
    g.assertClean();
  });

  test('silence empties the fail meter; retry, pause freezes the song clock, quit', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./');
    await waitFor(page, (st) => st.mode === 'title', null);
    await page.keyboard.press('Enter');
    let s = await waitFor(page, (st) => st.mode === 'results', null, 30_000);
    expect(s.outcome).toBe('failed');
    expect(s.grade).toBe('F');
    expect(s.health).toBe(0);
    expect(s.counts.miss).toBe(5);
    await page.waitForTimeout(400);
    await capture(page, info, 'failed');

    await page.keyboard.press('KeyR');
    s = await waitFor(page, (st) => st.mode === 'playing' && st.judgedMs !== null && st.judgedMs > 0, null);
    expect(s.outcome).toBeNull();
    await page.keyboard.press('KeyP');
    s = await waitFor(page, (st) => st.mode === 'paused', null);
    // Give the audio context time to suspend, then the song clock must stand still.
    const a = await waitFor(page, (st) => st.audio.context === 'suspended', null);
    await page.waitForTimeout(400);
    const b = await state(page);
    expect(b.songMs, 'song time is frozen while paused').toBe(a.songMs);
    await capture(page, info, 'paused');
    await page.keyboard.press('Escape');
    s = await waitFor(page, (st, t) => st.mode === 'playing' && st.songMs !== null && st.songMs > t + 100, b.songMs!);
    await page.keyboard.press('Escape');
    await waitFor(page, (st) => st.mode === 'paused', null);
    await page.keyboard.press('KeyQ');
    s = await waitFor(page, (st) => st.mode === 'title', null);
    expect(s.songMs).toBeNull();
    g.assertClean();
  });

  test('calibration: taps after each click suggest a late offset; offsets persist', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./');
    let s = await waitFor(page, (st) => st.mode === 'title', null);
    const start = s.offsetMs;
    await page.keyboard.press('BracketLeft');
    await page.keyboard.press('BracketLeft');
    s = await waitFor(page, (st, o) => st.offsetMs === o - 10, start);

    await page.keyboard.press('KeyC');
    s = await waitFor(page, (st) => st.mode === 'calibrate' && st.calibration.sinceClickMs !== null, null);
    // Tap each click at least 40 ms late as heard, synchronised on the game's metronome phase.
    // Delivery only adds lateness, so every delta must be >= 40 and the suggestion follows them.
    for (let i = 0; i < 6; i++) {
      await waitFor(page, (st) => st.calibration.sinceClickMs !== null && st.calibration.sinceClickMs > 300, null);
      await waitFor(page, (st) => st.calibration.sinceClickMs !== null && st.calibration.sinceClickMs >= 40 && st.calibration.sinceClickMs < 300, null);
      await page.keyboard.press('KeyJ');
    }
    s = await waitFor(page, (st) => st.calibration.deltas.length >= 6, null);
    expect(s.calibration.suggestionMs).not.toBeNull();
    for (const d of s.calibration.deltas) expect(d, `tap delta ${d} ms`).toBeGreaterThanOrEqual(38);
    const sorted = [...s.calibration.deltas].sort((a, b) => a - b);
    const median = (sorted[2]! + sorted[3]!) / 2;
    expect(s.calibration.suggestionMs!, 'suggestion = median tap delta, rounded to 5 ms').toBe(Math.min(250, Math.round(median / 5) * 5));
    expect(s.calibration.suggestionMs!).toBeGreaterThanOrEqual(40);
    await capture(page, info, 'calibrate');
    const suggested = s.calibration.suggestionMs!;
    await page.keyboard.press('Enter');
    s = await waitFor(page, (st) => st.mode === 'title', null);
    expect(s.offsetMs).toBe(suggested);
    await page.keyboard.press('BracketRight');
    s = await waitFor(page, (st, o) => st.offsetMs === o + 5, suggested);

    await page.reload();
    s = await waitFor(page, (st) => st.mode === 'title', null);
    expect(s.offsetMs, 'offset persists across a reload').toBe(suggested + 5);
    g.assertClean();
  });

  test('sound: effects and the whole song render offline, audible, unclipped, no stuck tones', async ({ page }) => {
    const g = guard(page);
    await page.goto('./');
    await waitFor(page, (st) => st.mode === 'title', null);
    const r = await page.evaluate(async () => {
      type A = {
        names: string[];
        measure(n: string): Promise<{ name: string; peak: number; rms: number; clippedSamples: number }>;
        measureSong(): Promise<{ seconds: number; peak: number; rms: number; clippedSamples: number; longestSilenceS: number; tailPeak: number }>;
      };
      const a = (window as unknown as { __GAME_AUDIO__: A }).__GAME_AUDIO__;
      return { sfx: await Promise.all(a.names.map((n) => a.measure(n))), song: await a.measureSong() };
    });
    expect(r.sfx.length).toBeGreaterThanOrEqual(8);
    for (const st of r.sfx) {
      expect(st.peak, `${st.name} peak`).toBeGreaterThan(0.03);
      expect(st.peak, `${st.name} peak`).toBeLessThan(0.98);
      expect(st.clippedSamples, `${st.name} clipped samples`).toBe(0);
      expect(st.rms, `${st.name} rms`).toBeGreaterThan(0.003);
    }
    expect(r.song.peak).toBeGreaterThan(0.1);
    expect(r.song.peak).toBeLessThan(0.98);
    expect(r.song.clippedSamples).toBe(0);
    expect(r.song.longestSilenceS, 'no dead air inside the song').toBeLessThan(0.5);
    expect(r.song.tailPeak, 'nothing still sounding after the song ends').toBeLessThan(0.01);
    test.info().annotations.push({ type: 'audio', description: JSON.stringify([...r.sfx, { name: 'song', ...r.song }]) });
    g.assertClean();
  });
});

test.describe('phone touch @phone', () => {
  test('touch lane pads play the whole song at phone size', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./?seed=1');
    let s = await waitFor(page, (st) => st.mode === 'title', null);
    expect(s.touchControls).toBe(true);
    await capture(page, info, 'title');
    await page.locator('#game').tap(); // tap the game to start
    s = await waitFor(page, (st) => st.mode === 'playing', null);
    await expect(page.locator('#pads')).toBeVisible();
    const vp = page.viewportSize()!;
    const canvas = await box(page, '#game canvas');
    for (let l = 0; l < 4; l++) {
      const b = await box(page, `#pads [data-lane="${l}"]`);
      expect(b.width, `pad ${l} is thumb-sized`).toBeGreaterThanOrEqual(60);
      expect(b.height).toBeGreaterThanOrEqual(120);
      expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height, `pad ${l} on screen`).toBe(true);
      expect(overlaps(b, canvas), `pad ${l} sits below the game, not over it`).toBe(false);
    }
    // Measure the pads and this host's touch delivery lag on the opening notes, then restart
    // through the touch menu so the full song starts with the harness ready.
    const presser = await touchPresser(page);
    const warm = await warmUp(page, presser, () => page.locator('#game').tap());
    s = await state(page);
    await page.locator('#menu [data-act="pause"]').tap({ timeout: 10_000 });
    await waitFor(page, (st) => st.mode === 'paused', null);
    await capture(page, info, 'paused');
    await page.locator('#menu [data-act="retry"]').tap();
    s = await waitFor(page, (st, r) => st.mode === 'playing' && st.runId === r + 1, s.runId);
    const log = await playChart(page, presser, {
      leadMs: warm.leadMs,
      onGap: async () => {
        await capture(page, info, 'gameplay');
      },
    });
    s = await waitFor(page, (st) => st.mode === 'results', null, 30_000);
    // Touch reached every lane and was judged on the same clock as the keyboard.
    for (let l = 0; l < 4; l++) {
      const hitOnLane = s.chart.notes.some(([lane], i) => lane === l && (s.results[i] === 'P' || s.results[i] === 'G'));
      expect(hitOnLane, `a touch on lane ${l + 1} scored (results ${s.results}; deltas ${log.deltas.map(Math.round).join(' ')})`).toBe(true);
    }
    expect(s.counts.perfect).toBeGreaterThanOrEqual(1);
    expect(s.outcome).toBe('cleared');
    expect(log.lateSkipped.length, 'the harness kept up with the song').toBeLessThanOrEqual(2);
    await page.waitForTimeout(500);
    await capture(page, info, 'results');
    writeSummary(info, { touch: { results: s.results, counts: s.counts, grade: s.grade, presses: log.deltas.length, lateSkipped: log.lateSkipped, leadMs: log.leadMs, deliveryLagMs: { median: medianOf(log.lags), max: log.lags.length ? Math.max(...log.lags) : null } } });
    await page.locator('#game').tap(); // tap to retry
    await waitFor(page, (st, r) => st.runId === r + 1 && st.mode === 'playing', s.runId);
    g.assertClean();
  });

  test('landscape phone keeps the game and all four pads visible', async ({ page }, info) => {
    const g = guard(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('./');
    await waitFor(page, (st) => st.mode === 'title', null);
    await page.locator('#game').tap();
    await waitFor(page, (st) => st.mode === 'playing', null);
    const canvas = await box(page, '#game canvas');
    expect(canvas.height).toBeGreaterThan(380);
    for (let l = 0; l < 4; l++) {
      const b = await box(page, `#pads [data-lane="${l}"]`);
      expect(overlaps(b, canvas), `pad ${l} beside the game`).toBe(false);
      expect(b.width).toBeGreaterThanOrEqual(60);
    }
    await capture(page, info, 'landscape');
    g.assertClean();
  });
});
