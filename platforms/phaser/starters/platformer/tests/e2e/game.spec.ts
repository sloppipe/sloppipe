// Plays the production bundle in Chromium with real keyboard and touch input. Assertions read
// window.__GAME_STATE__ (a frozen, read-only copy); nothing here patches or steps the game.

import { expect, test } from '@playwright/test';
import { autoplayToClear, capture, expectFitted, guard, keyboardControls, state, touchControls, waitFor, writeSummary } from './helpers.ts';

const SPARK = 100;

test.describe('desktop keyboard @desktop', () => {
  test('title, jump, hazard death, retry, collect, clear, then restart', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./?seed=1');
    let s = await waitFor(page, (st) => st.mode === 'title', null);
    expect(s.touchControls).toBe(false);
    await expect(page.locator('#touch')).toBeHidden();
    await expectFitted(page);
    await capture(page, info, 'title');

    await page.keyboard.press('Enter');
    s = await waitFor(page, (st) => st.mode === 'playing', null);
    const spawnX = s.player.x;
    const floorY = s.player.y;

    // Jump: hold for a full jump, watch the arc rise and land back on the floor.
    await page.keyboard.down('Space');
    s = await waitFor(page, (st) => st.player.vy < 0 && !st.player.grounded, null);
    let minY = s.player.y;
    while (!s.player.grounded || s.player.vy < 0) {
      s = await waitFor(page, (st, f) => st.frame > f, s.frame);
      minY = Math.min(minY, s.player.y);
      if (s.player.vy >= 0) await page.keyboard.up('Space');
    }
    await page.keyboard.up('Space');
    expect(floorY - minY, 'full jump height (px)').toBeGreaterThan(40);
    expect(floorY - minY).toBeLessThan(50);
    expect(s.player.y).toBe(floorY);

    // Walk into the first spikes without jumping: death, then respawn at the start.
    await page.keyboard.down('ArrowRight');
    s = await waitFor(page, (st) => st.mode === 'dying', null, 15_000);
    await page.keyboard.up('ArrowRight');
    expect(s.deaths).toBe(1);
    s = await waitFor(page, (st) => st.mode === 'playing', null);
    expect(s.player.x).toBe(spawnX);

    // Retry with the autoplayer on the real keyboard: collect sparks, light the lantern.
    s = await autoplayToClear(page, keyboardControls(page), info);
    expect(s.mode).toBe('clear');
    expect(s.sparks.got).toBeGreaterThanOrEqual(8);
    expect(s.score).toBe(s.sparks.got * SPARK + s.bonus);
    await page.waitForTimeout(900); // let the clear banner fade in (visual only)
    await capture(page, info, 'clear');
    const audio = (await state(page)).audio;
    writeSummary(info, {
      clearTick: s.clearTick,
      score: s.score,
      bonus: s.bonus,
      deaths: s.deaths,
      sparks: s.sparks,
      level: { id: s.level.id, name: s.level.name, cols: s.level.cols, rows: s.level.rows, map: s.level.map },
      renderer: s.renderer,
      audio,
    });
    expect(audio.sfxPlayed).toBeGreaterThan(5);

    // Play again from the clear screen.
    await page.keyboard.press('Enter');
    s = await waitFor(page, (st) => st.mode === 'playing' && st.tick < 30, null);
    expect(s.score).toBe(0);
    expect(s.deaths).toBe(0);
    g.assertClean();
  });

  test('pause freezes the game; restart resets the run', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./?seed=1');
    await waitFor(page, (st) => st.mode === 'title', null);
    await page.keyboard.press('Space');
    let s = await waitFor(page, (st) => st.mode === 'playing', null);
    await page.keyboard.down('ArrowRight');
    s = await waitFor(page, (st) => st.sparks.got >= 1, null);
    await page.keyboard.up('ArrowRight');
    s = await waitFor(page, (st) => st.player.vx === 0 && st.player.grounded, null);
    await page.keyboard.press('KeyP');
    s = await waitFor(page, (st) => st.mode === 'paused', null);
    const frozen = s.tick;
    const frozenScore = s.score;
    expect(frozenScore).toBeGreaterThanOrEqual(SPARK);
    await page.waitForTimeout(400);
    s = await state(page);
    expect(s.tick, 'game time is frozen while paused').toBe(frozen);
    await capture(page, info, 'paused');
    await page.keyboard.press('Escape');
    s = await waitFor(page, (st, t) => st.mode === 'playing' && st.tick > t + 5, frozen);
    expect(s.score).toBe(frozenScore);
    await page.keyboard.press('KeyR');
    s = await waitFor(page, (st) => st.score === 0 && st.tick < 30, null);
    expect(s.sparks.got).toBe(0);
    await expectFitted(page);
    g.assertClean();
  });

  test('sound effects are audible and do not clip', async ({ page }) => {
    const g = guard(page);
    await page.goto('./');
    await waitFor(page, (st) => st.mode === 'title', null);
    const stats = await page.evaluate(async () => {
      const a = (window as unknown as { __GAME_AUDIO__: { names: string[]; measure(n: string): Promise<{ name: string; peak: number; rms: number; clippedSamples: number }> } }).__GAME_AUDIO__;
      return Promise.all(a.names.map((n) => a.measure(n)));
    });
    expect(stats.length).toBeGreaterThanOrEqual(6);
    for (const st of stats) {
      expect(st.peak, `${st.name} peak`).toBeGreaterThan(0.05);
      expect(st.peak, `${st.name} peak`).toBeLessThan(0.98);
      expect(st.clippedSamples, `${st.name} clipped samples`).toBe(0);
      expect(st.rms, `${st.name} rms`).toBeGreaterThan(0.005);
    }
    test.info().annotations.push({ type: 'audio', description: JSON.stringify(stats) });
    g.assertClean();
  });
});

test.describe('phone touch @phone', () => {
  test('touch buttons move, jump, pause, restart and score', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./?seed=1');
    let s = await waitFor(page, (st) => st.mode === 'title', null);
    expect(s.touchControls).toBe(true);
    await expect(page.locator('#touch')).toBeVisible();
    const canvas = await expectFitted(page);
    const vp = page.viewportSize()!;
    for (const k of ['left', 'right', 'jump', 'pause', 'restart']) {
      const b = (await page.locator(`[data-k="${k}"]`).boundingBox())!;
      expect(b.width, `${k} button is thumb-sized`).toBeGreaterThanOrEqual(44);
      expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height, `${k} on screen`).toBe(true);
    }
    // In portrait the movement buttons sit below the game, not over it.
    const jump = (await page.locator('[data-k="jump"]').boundingBox())!;
    expect(jump.y).toBeGreaterThan(canvas.y + canvas.height);
    await capture(page, info, 'title');

    const touch = await touchControls(page);
    await page.locator('#game canvas').tap(); // tap the game to start
    s = await waitFor(page, (st) => st.mode === 'playing', null);
    const x0 = s.player.x;

    await touch.hold(['[data-k="right"]']);
    s = await waitFor(page, (st, x) => st.player.x > x + 30, x0);
    expect(s.player.facing).toBe(1);
    await touch.release();
    await touch.hold(['[data-k="left"]']);
    s = await waitFor(page, (st) => st.player.facing === -1 && st.player.vx < 0, null);
    await touch.release();

    await touch.hold(['[data-k="jump"]']);
    s = await waitFor(page, (st) => !st.player.grounded && st.player.vy < 0, null);
    await touch.release();
    s = await waitFor(page, (st) => st.player.grounded, null);

    await touch.tap('[data-k="pause"]');
    s = await waitFor(page, (st) => st.mode === 'paused', null);
    await capture(page, info, 'paused');
    await touch.tap('[data-k="pause"]');
    s = await waitFor(page, (st) => st.mode === 'playing', null);

    await touch.tap('[data-k="restart"]');
    s = await waitFor(page, (st) => st.mode === 'playing' && st.tick < 30 && st.score === 0, null);

    // Scoring by touch: walk right over the first spark and let go. The spikes are ~5 tiles
    // further, which leaves room for touch release lag (up to ~15 ticks headless).
    await touch.hold(['[data-k="right"]']);
    s = await waitFor(page, (st) => st.sparks.got >= 1, null);
    await touch.release();
    s = await waitFor(page, (st) => st.player.vx === 0, null);
    expect(s.score).toBeGreaterThanOrEqual(SPARK);
    expect(s.score % SPARK).toBe(0);
    expect(s.mode).toBe('playing');
    await capture(page, info, 'touch-score');
    writeSummary(info, { touch: { score: s.score, sparks: s.sparks, deaths: s.deaths }, renderer: s.renderer });
    g.assertClean();
  });

  test('phone viewport plays through to the clear (keyboard-driven autoplayer)', async ({ page }, info) => {
    // Touch input is proven above. Over CDP in headless software GL each touch change lands
    // 8-15 ticks late, too slow for a reactive bot on spikes, so the full run uses the keyboard.
    const g = guard(page);
    await page.goto('./?seed=1');
    await waitFor(page, (st) => st.mode === 'title', null);
    await page.keyboard.press('Enter');
    await waitFor(page, (st) => st.mode === 'playing', null);
    const s = await autoplayToClear(page, keyboardControls(page), info);
    expect(s.mode).toBe('clear');
    expect(s.score).toBe(s.sparks.got * SPARK + s.bonus);
    await page.waitForTimeout(900);
    await capture(page, info, 'clear');
    await expectFitted(page);
    g.assertClean();
  });

  test('landscape phone keeps the whole game visible', async ({ page }, info) => {
    const g = guard(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('./');
    await waitFor(page, (st) => st.mode === 'title', null);
    await expectFitted(page);
    await capture(page, info, 'landscape');
    g.assertClean();
  });
});
