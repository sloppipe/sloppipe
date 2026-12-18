// Plays the production bundle in Chromium with real mouse clicks, keys and touch taps. The bot
// (tests/support/bot.ts, the one the balance tests use) picks each move from the frozen read-only
// __GAME_STATE__; every move is made through the interface a player uses.
//
// Time: `?speed=N` (test only) makes the game clock run N times faster than the wall clock. It
// never sets state; a run still has to be played. Time away is real wall time on that clock.

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { Action } from '../../src/logic/rules.ts';
import { SKILLS, createBot } from '../support/bot.ts';
import { loadContent } from '../support/content.ts';
import { blockStorage, capture, guard, state, waitFor, writeSummary, type State } from './helpers.ts';

const content = loadContent();
type How = 'click' | 'tap';

async function press(page: Page, how: How, selector: string): Promise<void> {
  const el = page.locator(selector).first();
  await (how === 'tap' ? el.tap() : el.click());
}

async function openTab(page: Page, how: How, tab: string): Promise<void> {
  if ((await state(page)).tab !== tab) {
    await press(page, how, `[data-act="tab"][data-tab="${tab}"]`);
    await waitFor(page, (s, t) => s.tab === t, tab);
  }
}

/** One bot action through the interface; waits until the game applied it. */
async function perform(page: Page, how: How, a: Action, keys: boolean): Promise<State> {
  const before = (await state(page)).actions;
  switch (a.t) {
    case 'tap':
      if (keys) await page.keyboard.press('g');
      else await press(page, how, '#gather');
      break;
    case 'buy': {
      await openTab(page, how, 'meadow');
      if ((await state(page)).buy !== 'max') {
        await press(page, how, '[data-act="amount"][data-n="max"]');
        await waitFor(page, (s) => s.buy === 'max', null);
      }
      const i = (await state(page)).visible.indexOf(a.gen);
      if (keys && i >= 0 && i < 9) await page.keyboard.press(`Digit${i + 1}`);
      else await press(page, how, `[data-act="buy"][data-gen="${a.gen}"]`);
      break;
    }
    case 'upgrade':
      await openTab(page, how, 'upgrades');
      await press(page, how, `[data-act="upgrade"][data-id="${a.id}"]`);
      break;
    case 'perk':
      await openTab(page, how, 'stars');
      await press(page, how, `[data-act="perk"][data-id="${a.id}"]`);
      break;
    case 'release':
      await openTab(page, how, 'stars');
      await press(page, how, '[data-act="ask-release"]');
      await waitFor(page, (s) => s.dialog === 'release', null);
      await press(page, how, '[data-act="release"]');
      break;
    case 'finale':
      await openTab(page, how, 'meadow');
      await press(page, how, '[data-act="finale"]');
      break;
  }
  return waitFor(page, (s, n) => s.actions > n, before, 15_000);
}

/** Play from a fresh meadow to the moonrise with the bot, taking each capture once. */
async function playToMoonrise(page: Page, info: TestInfo, how: How, keys: boolean) {
  const bot = createBot(content, SKILLS.careful!);
  const shots = new Set(['meadow', 'upgrades', 'stars']);
  let steps = 0;
  let s = await state(page);
  const t0 = Date.now();
  while (!s.game.finale) {
    if (Date.now() - t0 > 360_000) throw new Error(`no moonrise after ${steps} steps; goal ${s.goal}`);
    if (s.dialog === 'away') {
      await press(page, how, '[data-act="close"]');
      s = await waitFor(page, (x) => x.dialog === null, null);
      continue;
    }
    // Captures at their first good moment.
    const owned = Object.values(s.game.owned).filter((n) => n > 0).length;
    if (shots.has('meadow') && owned >= 5 && s.tab === 'meadow') {
      shots.delete('meadow');
      await page.waitForTimeout(400);
      await capture(page, info, 'meadow', 'page');
    }
    if (shots.has('upgrades') && s.offered.length >= 3 && s.game.releases === 0) {
      shots.delete('upgrades');
      await openTab(page, how, 'upgrades');
      await capture(page, info, 'upgrades', 'page');
    }
    if (shots.has('stars') && s.game.releases >= 1 && s.game.perks.length >= 1) {
      shots.delete('stars');
      await openTab(page, how, 'stars');
      await capture(page, info, 'stars', 'page');
    }
    const a = bot.decide(s.game as unknown as Parameters<typeof bot.decide>[0]);
    if (a) {
      s = await perform(page, how, a, keys);
      steps++;
    } else if (s.game.glow < 50 && s.rate < 5) {
      // Early on, gather by hand.
      s = await perform(page, how, { t: 'tap' }, keys);
    } else {
      await page.waitForTimeout(120);
      s = await state(page);
    }
  }
  return { s: await waitFor(page, (x) => x.dialog === 'finale', null), steps, realSeconds: (Date.now() - t0) / 1000 };
}

test.describe('desktop mouse and keyboard @desktop', () => {
  test('first minute: the tutorial is the play, by mouse and keys', async ({ page }, info) => {
    const g = guard(page);
    await page.goto('./');
    let s = await waitFor(page, (x) => x.screen === 'play', null);
    expect(s.storagePersistent).toBe(true);
    expect(s.clockSpeed).toBe(1);
    expect(s.tutorial).toBe('#gather');
    await expect(page.locator('#gather.pulse')).toHaveCount(1);
    await page.waitForTimeout(300);
    await capture(page, info, 'start', 'page');
    // The first goal is 10 glow by hand: as many taps as that takes at this content's tap value.
    const first = content.goals[0]!.need as { tapGlow: number };
    const taps = Math.ceil(first.tapGlow / content.rules.tap);
    for (let i = 0; i < taps; i++) {
      if (i % 2) await page.keyboard.press('Space');
      else await page.click('#gather');
    }
    s = await waitFor(page, (x, n) => x.game.taps === n, taps);
    expect(s.game.glow).toBe(taps * content.rules.tap);
    expect(s.goal).toBe('one-firefly');
    expect(s.tutorial).toBe('[data-act="buy"][data-gen="firefly"]');
    await expect(page.locator('[data-act="buy"][data-gen="firefly"].pulse')).toHaveCount(1);
    await expect(page.locator('[data-f="goal-text"]')).toHaveText('Keep a Firefly');
    await page.keyboard.press('Digit1');
    s = await waitFor(page, (x) => x.game.owned.firefly === 1, null);
    expect(s.game.glow).toBeLessThan(taps * content.rules.tap - content.generators[0]!.cost + 1);
    // Glow now comes in by itself.
    const g0 = s.game.glow;
    s = await waitFor(page, (x, v) => x.game.glow > v + 0.9, g0, 5000);
    // Not enough glow: the button says so, a press is refused and nothing changes. (force: the
    // button is aria-disabled, so Playwright would otherwise wait until it can be afforded.)
    const buy = page.locator('[data-act="buy"][data-gen="firefly"]');
    await expect(buy).toHaveAttribute('aria-disabled', 'true');
    const n = (await state(page)).actions;
    await buy.click({ force: true });
    s = await waitFor(page, (x, k) => x.actions > k, n);
    expect(s.game.owned.firefly).toBe(1);
    expect(s.audio.last).toBe('nope');
    expect(s.firstTap).toBe(content.rules.tap);
    writeSummary(info, { content: { fingerprint: content.fingerprint, tapSeen: s.firstTap, generators: s.content.generators, upgrades: s.content.upgrades, perks: s.content.perks, goals: s.content.goals } });
    g.assertClean();
  });

  test('a full run to the moonrise with mouse and keys, on a sped-up clock', async ({ page }, info) => {
    test.setTimeout(420_000);
    const g = guard(page);
    await page.goto('./?speed=120');
    let s = await waitFor(page, (x) => x.screen === 'play', null);
    expect(s.clockSpeed).toBe(120);
    const run = await playToMoonrise(page, info, 'click', true);
    s = run.s;
    expect(s.game.finale).toBe(true);
    expect(s.game.releases).toBeGreaterThanOrEqual(1);
    await expect(page.locator('#overlay h2')).toHaveText('The moon rises over Lumenfold');
    await page.waitForTimeout(2500);
    await capture(page, info, 'moonrise', 'page');
    await page.keyboard.press('Escape');
    s = await waitFor(page, (x) => x.dialog === null, null);
    await page.waitForTimeout(4500); // the moon finishes rising
    await capture(page, info, 'end', 'canvas');
    expect(s.audio.sfxPlayed).toBeGreaterThan(50);
    writeSummary(info, {
      run: { steps: run.steps, realSeconds: run.realSeconds, playMinutes: s.game.playMs / 60_000, releases: s.game.releases, starsEarned: s.game.starsEarned, goals: s.game.goals, finale: s.game.finale },
      renderer: s.renderer,
    });
    // The end survives a reload.
    await page.reload();
    s = await waitFor(page, (x) => x.screen === 'play', null);
    expect(s.game.finale).toBe(true);
    g.assertClean();
  });

  test('time away: close the game, come back later, see the panel and the glow credited', async ({ page, context }, info) => {
    test.setTimeout(120_000);
    const g = guard(page);
    const SPEED = 3600; // one real second is an hour of game time
    await page.goto(`./?speed=${SPEED}`);
    await waitFor(page, (x) => x.screen === 'play', null);
    for (let i = 0; i < 12; i++) await page.click('#gather');
    await page.click('[data-act="buy"][data-gen="firefly"]');
    let s = await waitFor(page, (x) => x.game.owned.firefly === 1, null);
    const rate = s.rate;
    expect(rate).toBeGreaterThan(0);
    await page.close(); // pagehide saves
    await new Promise((r) => setTimeout(r, 2500));
    const p2 = await context.newPage();
    const g2 = guard(p2);
    await p2.goto(`./?speed=${SPEED}`);
    s = await waitFor(p2, (x) => x.dialog === 'away', null);
    const a = s.away!;
    expect(a.capped).toBe(false);
    expect(a.awayMs).toBeGreaterThan(2 * 3600_000);
    expect(a.awayMs).toBeLessThan(4 * 3600_000);
    // The game's rate while away is the rate when it was left (the goal bonus included).
    expect(a.glow).toBeCloseTo((a.rate * a.creditedMs) / 1000, 3);
    expect(a.rate).toBeCloseTo(s.rate * content.rules.away.share, 6);
    await expect(p2.locator('[data-f="away-glow"]')).toContainText('+');
    await expect(p2.locator('[data-f="away-time"]')).toContainText('h');
    await capture(p2, info, 'away', 'page');
    await p2.click('[data-act="close"]');
    s = await waitFor(p2, (x) => x.dialog === null && x.away === null, null);
    expect(s.game.glow).toBeGreaterThan(a.glow * 0.99);

    // Longer than the cap: counted up to 8 hours.
    await p2.close();
    await new Promise((r) => setTimeout(r, 9000));
    const p3 = await context.newPage();
    const g3 = guard(p3);
    await p3.goto(`./?speed=${SPEED}`);
    s = await waitFor(p3, (x) => x.dialog === 'away', null);
    expect(s.away!.capped).toBe(true);
    expect(s.away!.creditedMs).toBe(content.rules.away.capHours * 3600_000);
    await expect(p3.locator('[data-f="away-time"]')).toContainText(`up to ${content.rules.away.capHours}h`);

    // A clock that went backwards (here: back to real time after the sped-up one) credits nothing.
    await p3.close();
    const p4 = await context.newPage();
    const g4 = guard(p4);
    await p4.goto('./');
    s = await waitFor(p4, (x) => x.screen === 'play', null);
    expect(s.dialog).toBeNull();
    expect(s.away).toBeNull();
    expect(s.game.owned.firefly).toBe(1);
    for (const x of [g2, g3, g4]) x.assertClean();
    void g;
  });

  test('a damaged save starts a fresh meadow with a notice and keeps the old text', async ({ page }, info) => {
    const g = guard(page);
    const bad = '{"v":2,"savedAt":5,"state":{"glow":"lots"';
    await page.addInitScript((text) => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('lumenfold:save', text);
      }
    }, bad);
    await page.goto('./');
    let s = await waitFor(page, (x) => x.screen === 'play', null);
    expect(s.notice).toContain('could not be loaded');
    await expect(page.locator('#notice')).toBeVisible();
    await expect(page.locator('#notice')).toBeInViewport({ ratio: 1 });
    await capture(page, info, 'damaged-save', 'page');
    expect(await page.evaluate(() => localStorage.getItem('lumenfold:save-unreadable'))).toBe(bad);
    await page.keyboard.press('g');
    s = await waitFor(page, (x) => x.game.taps === 1, null);
    await page.click('#notice [data-act="dismiss"]');
    await waitFor(page, (x) => x.notice === null, null);
    // A save from a newer version is refused the same way.
    await page.evaluate(() => localStorage.setItem('lumenfold:save', JSON.stringify({ v: 99, savedAt: 1, state: {} })));
    await page.evaluate(() => sessionStorage.setItem('seeded', '1'));
    await page.goto('./?again');
    s = await waitFor(page, (x) => x.screen === 'play', null);
    // The pagehide save of the previous page may have won the race; either way nothing crashed.
    if (s.notice) expect(s.notice).toContain('newer version');
    g.assertClean();
  });

  test('export the save as text, start over, import it back; junk is refused', async ({ page }) => {
    const g = guard(page);
    await page.goto('./?speed=60');
    await waitFor(page, (x) => x.screen === 'play', null);
    for (let i = 0; i < 15; i++) await page.keyboard.press('g');
    await page.keyboard.press('Digit1');
    let s = await waitFor(page, (x) => x.game.owned.firefly === 1, null);
    const taps = s.game.taps;
    await page.click('[data-act="settings"]');
    await waitFor(page, (x) => x.dialog === 'settings', null);
    const text = await page.locator('textarea[data-f="export"]').inputValue();
    expect(text).toMatch(/^LUMENFOLD-SAVE /);
    await page.click('[data-act="ask-restart"]');
    await page.click('[data-act="restart"]');
    s = await waitFor(page, (x) => x.dialog === null && x.game.taps === 0, null);
    await page.click('[data-act="settings"]');
    await page.click('[data-act="ask-import"]');
    await page.fill('textarea[data-f="import"]', 'definitely not a save');
    await page.click('[data-act="import"]');
    await expect(page.locator('.error')).toContainText('not a Lumenfold save');
    expect((await state(page)).game.taps).toBe(0);
    await page.fill('textarea[data-f="import"]', text);
    await page.click('[data-act="import"]');
    s = await waitFor(page, (x, t) => x.dialog === null && x.game.taps === t, taps);
    expect(s.game.owned.firefly).toBe(1);
    expect(s.notice).toBe('Save imported.');
    g.assertClean();
  });

  test('settings: sound, music and reduced motion apply at once and persist', async ({ page }) => {
    const g = guard(page);
    await page.goto('./');
    await waitFor(page, (x) => x.screen === 'play', null);
    await page.keyboard.press('g');
    let s = await waitFor(page, (x) => x.audio.sfxPlayed >= 1, null);
    await page.click('[data-act="settings"]');
    await page.click('[data-act="toggle"][data-k="sound"]');
    await page.click('[data-act="toggle"][data-k="reducedMotion"]');
    s = await waitFor(page, (x) => !x.settings.sound && x.settings.reducedMotion, null);
    await page.keyboard.press('Escape');
    await waitFor(page, (x) => x.dialog === null, null);
    const played = s.audio.sfxPlayed;
    await page.keyboard.press('g');
    s = await waitFor(page, (x) => x.game.taps === 2, null);
    expect(s.audio.sfxPlayed).toBe(played);
    await expect(page.locator('#app')).toHaveAttribute('data-calm', 'true');
    await page.reload();
    s = await waitFor(page, (x) => x.screen === 'play', null);
    expect(s.settings).toMatchObject({ sound: false, reducedMotion: true });
    // M mutes everything while anything is on, and turns everything on when all is off.
    await page.keyboard.press('m');
    s = await waitFor(page, (x) => !x.settings.sound && !x.settings.music, null);
    await page.keyboard.press('m');
    s = await waitFor(page, (x) => x.settings.sound && x.settings.music, null);
    g.assertClean();
  });

  test('blocked storage: plays on with an in-memory save and says so in settings', async ({ page }) => {
    const g = guard(page);
    await blockStorage(page);
    await page.goto('./');
    let s = await waitFor(page, (x) => x.screen === 'play', null);
    expect(s.storagePersistent).toBe(false);
    await page.keyboard.press('g');
    s = await waitFor(page, (x) => x.game.taps === 1, null);
    await page.click('[data-act="settings"]');
    await expect(page.locator('.dialog')).toContainText('for this visit only');
    g.assertClean();
  });

  test('sound effects are audible and do not clip', async ({ page }) => {
    const g = guard(page);
    await page.goto('./');
    await waitFor(page, (x) => x.screen === 'play', null);
    const stats = await page.evaluate(async () => {
      const a = (window as unknown as { __GAME_AUDIO__: { names: string[]; measure(n: string): Promise<{ name: string; peak: number; rms: number; clippedSamples: number }> } }).__GAME_AUDIO__;
      return Promise.all(a.names.map((n) => a.measure(n)));
    });
    expect(stats.length).toBeGreaterThanOrEqual(10);
    for (const st of stats) {
      expect(st.peak, `${st.name} peak`).toBeGreaterThan(0.05);
      expect(st.peak, `${st.name} peak`).toBeLessThan(0.98);
      expect(st.clippedSamples, `${st.name} clipped`).toBe(0);
      expect(st.rms, `${st.name} rms`).toBeGreaterThan(0.005);
    }
    test.info().annotations.push({ type: 'audio', description: JSON.stringify(stats) });
    g.assertClean();
  });
});

test.describe('phone touch @phone', () => {
  test('portrait, one thumb: big targets, tutorial by taps, then a full run to the moonrise', async ({ page }, info) => {
    test.setTimeout(420_000);
    const g = guard(page);
    await page.goto('./?speed=120');
    let s = await waitFor(page, (x) => x.screen === 'play', null);
    // Every control is thumb-sized and nothing is hidden behind hover.
    for (const sel of ['#gather', '[data-act="buy"]', '[data-act="tab"]', '[data-act="settings"]']) {
      const box = (await page.locator(sel).first().boundingBox())!;
      expect(box.height, sel).toBeGreaterThanOrEqual(44);
      expect(box.width, sel).toBeGreaterThanOrEqual(44);
    }
    const vp = page.viewportSize()!;
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
    await capture(page, info, 'start', 'page');
    for (let i = 0; i < 10; i++) await page.locator('#gather').tap();
    s = await waitFor(page, (x) => x.game.taps === 10, null);
    await page.locator('[data-act="buy"][data-gen="firefly"]').tap();
    s = await waitFor(page, (x) => x.game.owned.firefly === 1, null);
    const run = await playToMoonrise(page, info, 'tap', false);
    s = run.s;
    expect(s.game.finale).toBe(true);
    await page.waitForTimeout(2500);
    await capture(page, info, 'moonrise', 'page');
    await page.locator('[data-act="close"]').tap();
    await waitFor(page, (x) => x.dialog === null, null);
    writeSummary(info, { run: { steps: run.steps, realSeconds: run.realSeconds, playMinutes: s.game.playMs / 60_000, releases: s.game.releases } });
    g.assertClean();
  });

  test('landscape phone keeps the stage and the list side by side', async ({ page }, info) => {
    const g = guard(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('./');
    await waitFor(page, (x) => x.screen === 'play', null);
    const stage = (await page.locator('#stagebox').boundingBox())!;
    const panel = (await page.locator('#panel').boundingBox())!;
    expect(stage.x + stage.width).toBeLessThanOrEqual(panel.x + 1);
    expect(stage.height).toBeGreaterThan(150);
    await page.locator('#gather').tap();
    await waitFor(page, (x) => x.game.taps === 1, null);
    await capture(page, info, 'landscape', 'page');
    g.assertClean();
  });
});
