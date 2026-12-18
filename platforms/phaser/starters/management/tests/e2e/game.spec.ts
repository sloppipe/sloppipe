// Plays the production bundle in Chromium with real clicks and taps on the panel. Assertions read
// window.__GAME_STATE__ (a frozen, read-only copy); nothing here patches or steps the game.

import { expect, test } from '@playwright/test';
import { playRun, sensible } from '../support/strategies.ts';
import { applyPlan, asSim, box, capture, economy, guard, presser, state, waitFor, writeSummary } from './helpers.ts';

const SEED = 1;

test.describe('desktop mouse @desktop', () => {
  test('title, days with real clicks, pause, 2x, save, reload, load, rating, play again', async ({ page }, info) => {
    const g = guard(page);
    const eco = economy();
    const press = presser(page, 'click');
    await page.goto(`./?seed=${SEED}`);
    let s = await waitFor(page, (st) => st.screen === 'title', null);
    expect(s.save).toBeNull();
    await expect(page.locator('#panel [data-role="continue"]')).toBeHidden();
    await capture(page, info, 'title');

    await press('[data-act="new"]');
    s = await waitFor(page, (st) => st.screen === 'game' && st.phase === 'morning', null);
    expect(s.cash).toBe(eco.startCash);
    const startCashSeen = s.cash;
    const startPricesSeen = s.prices;
    for (const g of eco.goods) expect(s.prices[g.id], `${g.id} opens at its economy startPrice`).toBe(g.startPrice);
    expect(s.economy.fingerprint).toBe(eco.fingerprint);

    // An invalid action: baking with no flour. The control is disabled and a forced click does nothing.
    const bake = page.locator('#panel [data-act="bake"][data-id="loaf"]');
    await expect(bake).toBeDisabled();
    await bake.click({ force: true });
    expect((await state(page)).inOven).toEqual({});

    let shot = false;
    let saved: typeof s | null = null;
    for (let day = 1; day <= eco.days; day++) {
      s = await waitFor(page, (st, d) => st.phase === 'morning' && st.day === d, day);
      await applyPlan(page, press, sensible(eco, asSim(s)), eco);
      await press('[data-act="main"]');
      s = await waitFor(page, (st) => st.phase === 'open', null);
      if (day === 1) {
        await expect(page.locator('#panel [data-act="speed"][data-speed="1"]')).toHaveClass(/on/);
        // A busy moment: pause right after a sale, while the customer is still at the counter.
        const sold = s.today?.served ?? 0;
        s = await waitFor(page, (st, n) => st.phase !== 'open' || (st.today?.served ?? 0) > n, sold, 20_000);
        expect(s.phase).toBe('open');
        await press('[data-act="speed"][data-speed="0"]');
        s = await waitFor(page, (st) => st.speed === 0, null);
        await capture(page, info, 'gameplay');
        shot = true;
        await page.waitForTimeout(400);
        const frozen = await state(page);
        expect(frozen.tick, 'shop time is frozen while paused').toBe(s.tick);
        expect(frozen.frames, 'the game keeps rendering while paused').toBeGreaterThan(s.frames);
        await press('[data-act="speed"][data-speed="1"]');
        await waitFor(page, (st, t) => st.speed === 1 && st.tick > t, frozen.tick);
      }
      await press('[data-act="speed"][data-speed="2"]');
      await waitFor(page, (st) => st.speed === 2 || st.phase !== 'open', null);
      s = await waitFor(page, (st) => st.phase === 'evening' || st.phase === 'ended', null, 60_000);
      if (s.phase === 'ended') break;
      if (day === 1) await capture(page, info, 'evening');
      await press('[data-act="main"]');
      if (day === 2) {
        // Save on the morning of day 3, reload the page, load, and carry on from the same state.
        s = await waitFor(page, (st) => st.phase === 'morning' && st.day === 3, null);
        await press('[data-act="save"]');
        s = await waitFor(page, (st) => st.save !== null && st.save.day === 3, null);
        saved = s;
        await page.reload();
        await waitFor(page, (st) => st.screen === 'title' && st.save !== null, null);
        await expect(page.locator('#panel [data-role="continue"]')).toContainText('day 3');
        await press('[data-role="continue"]');
        s = await waitFor(page, (st) => st.screen === 'game', null);
        for (const k of ['day', 'phase', 'cash', 'rep', 'stock', 'shelf', 'prices', 'history', 'ledger', 'flows', 'seed'] as const)
          expect(s[k], `${k} after load`).toEqual(saved[k]);
      }
    }
    expect(shot).toBe(true);
    expect(saved).not.toBeNull();
    s = await waitFor(page, (st) => st.phase === 'ended', null);
    expect(s.result).not.toBeNull();
    expect(s.result!.won, JSON.stringify(s.result)).toBe(true);
    // Conservation, observed: cash = start + sales - purchases - rent.
    expect(s.cash).toBe(eco.startCash + s.ledger!.sales - s.ledger!.purchases - s.ledger!.rent);
    // Determinism across layers: the clicked run equals the logic-only run with the same seed and plan.
    const ref = playRun(eco, SEED, sensible).sim;
    expect(s.cash, 'browser run reproduces the logic run').toBe(ref.cash);
    expect(s.result).toEqual(ref.result);
    await page.waitForTimeout(600);
    await capture(page, info, 'result');
    writeSummary(info, {
      economy: s.economy,
      startCashSeen,
      startPricesSeen,
      result: s.result,
      cash: s.cash,
      history: s.history,
      ledger: s.ledger,
      savedOn: saved ? { day: saved.day, phase: saved.phase, cash: saved.cash } : null,
      logicRun: { cash: ref.cash, result: ref.result },
      renderer: s.renderer,
      audio: s.audio,
    });

    await press('[data-act="main"]'); // Play again
    s = await waitFor(page, (st) => st.phase === 'morning' && st.day === 1, null);
    expect(s.cash).toBe(eco.startCash);
    expect(s.history).toEqual([]);
    g.assertClean();
  });

  test('an idle shop goes bankrupt; a new game recovers', async ({ page }, info) => {
    const g = guard(page);
    const press = presser(page, 'click');
    await page.goto(`./?seed=${SEED}`);
    await waitFor(page, (st) => st.screen === 'title', null);
    await page.keyboard.press('Enter'); // keyboard: new game
    let s = await waitFor(page, (st) => st.phase === 'morning', null);
    for (let guardDays = 0; guardDays < 10 && s.phase !== 'ended'; guardDays++) {
      await page.keyboard.press('Enter'); // open
      await waitFor(page, (st) => st.phase === 'open', null);
      await page.keyboard.press('Digit2');
      s = await waitFor(page, (st) => st.phase === 'evening' || st.phase === 'ended', null, 60_000);
      if (s.phase === 'evening') await page.keyboard.press('Enter');
    }
    expect(s.result).toMatchObject({ bankrupt: true, won: false, stars: 0 });
    expect(s.cash).toBeLessThan(0);
    await page.waitForTimeout(600);
    await capture(page, info, 'bankrupt');
    await expect(page.locator('#panel [data-act="save"]')).toBeDisabled();
    await press('[data-act="restart"]');
    s = await waitFor(page, (st) => st.phase === 'morning' && st.day === 1 && st.result === null, null);
    g.assertClean();
  });

  test('sound effects are audible and do not clip', async ({ page }) => {
    const g = guard(page);
    await page.goto('./');
    await waitFor(page, (st) => st.screen === 'title', null);
    const stats = await page.evaluate(async () => {
      const a = (window as unknown as { __GAME_AUDIO__: { names: string[]; measure(n: string): Promise<{ name: string; peak: number; rms: number; clippedSamples: number }> } }).__GAME_AUDIO__;
      return Promise.all(a.names.map((n) => a.measure(n)));
    });
    expect(stats.length).toBeGreaterThanOrEqual(10);
    for (const st of stats) {
      expect(st.peak, `${st.name} peak`).toBeGreaterThan(0.03);
      expect(st.peak, `${st.name} peak`).toBeLessThan(0.98);
      expect(st.clippedSamples, `${st.name} clipped samples`).toBe(0);
      expect(st.rms, `${st.name} rms`).toBeGreaterThan(0.002);
    }
    test.info().annotations.push({ type: 'audio', description: JSON.stringify(stats) });
    g.assertClean();
  });
});

test.describe('phone touch @phone', () => {
  test('a full run with taps at phone size: shop on top, panel below', async ({ page }, info) => {
    const g = guard(page);
    const eco = economy();
    const tap = presser(page, 'tap');
    await page.goto(`./?seed=${SEED + 1}`);
    let s = await waitFor(page, (st) => st.screen === 'title', null);
    expect(s.touchControls).toBe(true);
    await capture(page, info, 'title');
    await tap('[data-act="new"]');
    s = await waitFor(page, (st) => st.phase === 'morning', null);
    const vp = page.viewportSize()!;
    const canvas = await box(page, '#game canvas');
    const panel = await box(page, '#panel');
    expect(canvas.width).toBeGreaterThan(vp.width - 2);
    expect(panel.y, 'panel sits below the shop').toBeGreaterThanOrEqual(canvas.y + canvas.height - 2);
    for (const sel of ['[data-act="main"]', '[data-act="bake"][data-id="loaf"]', '[data-act="buy"][data-id="flour"]', '[data-act="price"][data-id="tart"][data-delta="1"]']) {
      const b = await box(page, `#panel ${sel}`);
      expect(b.height, `${sel} is tappable`).toBeGreaterThanOrEqual(34);
      expect(b.x >= 0 && b.x + b.width <= vp.width, `${sel} fits the width`).toBe(true);
    }
    for (let day = 1; day <= eco.days; day++) {
      s = await waitFor(page, (st, d) => st.phase === 'morning' && st.day === d, day);
      await applyPlan(page, tap, sensible(eco, asSim(s)), eco);
      await tap('[data-act="main"]');
      await waitFor(page, (st) => st.phase === 'open', null);
      if (day === 1) {
        // Pause right after a sale, while the customer is still at the counter.
        const sold = (await state(page)).today?.served ?? 0;
        s = await waitFor(page, (st, n) => st.phase !== 'open' || (st.today?.served ?? 0) > n, sold, 20_000);
        expect(s.phase).toBe('open');
        await tap('[data-act="speed"][data-speed="0"]');
        await waitFor(page, (st) => st.speed === 0, null);
        await capture(page, info, 'gameplay');
      }
      await tap('[data-act="speed"][data-speed="2"]');
      s = await waitFor(page, (st) => st.phase === 'evening' || st.phase === 'ended', null, 60_000);
      if (s.phase === 'ended') break;
      await tap('[data-act="main"]');
    }
    s = await waitFor(page, (st) => st.phase === 'ended', null);
    expect(s.result!.won, JSON.stringify(s.result)).toBe(true);
    expect(s.result).toEqual(playRun(eco, SEED + 1, sensible).sim.result);
    await page.waitForTimeout(600);
    await capture(page, info, 'result');
    writeSummary(info, { touch: { result: s.result, cash: s.cash } });
    await tap('[data-act="main"]');
    await waitFor(page, (st) => st.phase === 'morning' && st.day === 1, null);
    g.assertClean();
  });

  test('landscape phone keeps the shop and the panel side by side', async ({ page }, info) => {
    const g = guard(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('./');
    await waitFor(page, (st) => st.screen === 'title', null);
    await page.locator('#panel [data-act="new"]').tap();
    await waitFor(page, (st) => st.phase === 'morning', null);
    const canvas = await box(page, '#game canvas');
    const panel = await box(page, '#panel');
    expect(canvas.x + canvas.width).toBeLessThanOrEqual(panel.x + 2);
    expect(canvas.width).toBeGreaterThan(400);
    // Controls fit the panel without overlapping, and the day's main action is on screen unscrolled.
    const ctl = await page.locator('#panel .controls button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }));
    for (let i = 0; i < ctl.length; i++) {
      expect(ctl[i]!.x + ctl[i]!.width, 'control inside the panel').toBeLessThanOrEqual(panel.x + panel.width + 0.5);
      if (i > 0) expect(ctl[i]!.x, 'controls do not overlap').toBeGreaterThanOrEqual(ctl[i - 1]!.x + ctl[i - 1]!.width - 0.5);
    }
    const main = await box(page, '#panel [data-act="main"]');
    expect(main.y + main.height).toBeLessThanOrEqual(390);
    await capture(page, info, 'landscape');
    g.assertClean();
  });
});
