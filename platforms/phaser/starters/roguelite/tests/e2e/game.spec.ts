// Plays the production bundle in Chromium with real keyboard, emulated-gamepad and touch input.
// Assertions read window.__GAME_STATE__ (a frozen, read-only copy); nothing here patches or
// steps the game. The bot decides in the page; its key changes are real keyboard events.

import { readFileSync } from 'node:fs';
import { expect, test, type CDPSession } from '@playwright/test';
import { parseContent } from '../../src/logic/content.ts';
import { blockStorage, botPlay, capture, expectFitted, guard, installFakeGamepad, pad, state, waitFor, writeSummary } from './helpers.ts';

const SEED = 1;
const raw = (f: string) => readFileSync(`content/${f}`, 'utf8');
const content = parseContent({ enemies: JSON.parse(raw('enemies.json')), upgrades: JSON.parse(raw('upgrades.json')), unlocks: JSON.parse(raw('unlocks.json')), run: JSON.parse(raw('run.json')), rooms: raw('rooms.txt') });
const cheapest = [...content.unlocks].sort((a, b) => a.cost - b.cost)[0]!;

test.describe('desktop keyboard @desktop', () => {
  test('title, tutorial, a won short run, summary, unlock bought and kept after reload', async ({ page }, info) => {
    const g = guard(page);
    await page.goto(`./?seed=${SEED}`);
    let s = await waitFor(page, (st) => st.screen === 'title', null);
    expect(s.storagePersistent).toBe(true);
    expect(s.profile.runs).toBe(0);
    await expectFitted(page);
    await capture(page, info, 'title', 'page');

    await page.click('[data-act="start"][data-mode="short"]');
    s = await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    expect(s.sim!.seed).toBe(SEED);
    const startHearts = s.sim!.stats.maxHp;
    expect(startHearts).toBe(content.player.hp);
    expect(s.sim!.tutorial).toBe('move');
    expect(s.prompt).toContain('WASD');
    // Tutorial by doing: moving brings out two practice foes and the next prompt.
    await page.keyboard.down('ArrowRight');
    s = await waitFor(page, (st) => st.sim!.tutorial === 'throw', null);
    await page.keyboard.up('ArrowRight');
    expect(s.prompt).toContain('Space');
    expect(s.sim!.enemies.length).toBe(2);

    const run = await botPlay(page, info, { shots: ['gameplay', 'choice', 'boss'] });
    s = run.final;
    expect(s.screen).toBe('summary');
    expect(s.summary!.result, JSON.stringify(s.summary)).toBe('won');
    expect(s.sim!.run.bossDefeated).toBe(true);
    expect(run.choices).toBeGreaterThanOrEqual(1);
    expect(s.sim!.tutorial).toBe('done');
    expect(Object.keys(s.sim!.run.killsByType).length).toBeGreaterThanOrEqual(3);
    // Permadeath and meta: the run is banked into the profile.
    expect(s.profile).toMatchObject({ runs: 1, wins: 1, amber: s.summary!.amber, tutorialDone: true });
    await page.waitForTimeout(300);
    await capture(page, info, 'won', 'page');
    const audio = (await state(page)).audio;
    expect(audio.sfxPlayed).toBeGreaterThan(20);

    // Spend the amber on the cheapest unlock, then reload: it is still owned.
    expect(s.profile.amber).toBeGreaterThanOrEqual(cheapest.cost);
    await page.click('[data-act="title"]');
    await page.click('[data-act="roots"]');
    await capture(page, info, 'roots', 'page');
    await page.click(`[data-act="buy"][data-id="${cheapest.id}"]`);
    s = await waitFor(page, (st, id) => st.profile.unlocked.includes(id), cheapest.id);
    const after = s.profile.amber;
    await page.reload();
    s = await waitFor(page, (st) => st.screen === 'title', null);
    expect(s.profile.unlocked).toEqual([cheapest.id]);
    expect(s.profile.amber).toBe(after);
    await page.click('[data-act="start"][data-mode="descent"]');
    s = await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    expect(s.sim!.tutorial, 'the tutorial runs once').toBe('done');
    if (cheapest.effects.startMaxHp) expect(s.sim!.stats.maxHp).toBe(content.player.hp + cheapest.effects.startMaxHp);
    writeSummary(info, {
      content: { fingerprint: content.fingerprint, enemies: content.enemies.length, upgrades: content.upgrades.length, unlocks: content.unlocks.length, startHeartsSeen: startHearts },
      win: { seed: SEED, mode: 'short', summary: run.final.summary, choices: run.choices, keyChanges: run.keyChanges, shots: run.shots },
      unlock: { bought: cheapest.id, keptAfterReload: true },
      renderer: s.renderer,
      audio,
    });
    g.assertClean();
  });

  test('a losing run: permadeath, the cause on the summary, amber banked, the same seed again', async ({ page }, info) => {
    const g = guard(page);
    await page.goto(`./?seed=${SEED}`);
    await waitFor(page, (st) => st.screen === 'title', null);
    await page.click('[data-act="start"][data-mode="descent"]');
    await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    const run = await botPlay(page, info, { idleFights: true, timeoutMs: 90_000 });
    let s = run.final;
    expect(s.summary!.result).toBe('dead');
    expect(s.summary!.deathBy).toBeTruthy();
    expect(s.sim!.phase).toBe('dead');
    expect(s.profile.runs).toBe(1);
    expect(s.profile.wins).toBe(0);
    await expect(page.locator('[data-v="sum-title"]')).toContainText('withers');
    await capture(page, info, 'dead', 'page');
    // Dead runs do not tick.
    const t = s.ticks;
    await page.waitForTimeout(300);
    expect((await state(page)).ticks).toBe(t);
    // "Again" starts the same seed from scratch.
    await page.click('[data-act="again"]');
    s = await waitFor(page, (st) => st.screen === 'none' && st.sim !== null && st.sim.tick < 30, null);
    expect(s.sim!.seed).toBe(SEED);
    expect(s.sim!.run.kills).toBe(0);
    expect(s.sim!.player.hp).toBe(s.sim!.stats.maxHp);
    writeSummary(info, { loss: { seed: SEED, summary: run.final.summary } });
    g.assertClean();
  });

  test('pause freezes the run; settings apply live and persist', async ({ page }, info) => {
    const g = guard(page);
    await page.goto(`./?seed=${SEED + 1}`);
    await waitFor(page, (st) => st.screen === 'title', null);
    await page.keyboard.press('Enter'); // the focused first button: Descent
    let s = await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    await page.keyboard.down('ArrowLeft');
    s = await waitFor(page, (st) => st.sim!.tutorial === 'throw', null);
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.press('KeyP');
    s = await waitFor(page, (st) => st.screen === 'pause', null);
    const frozen = s.sim!.tick;
    await page.waitForTimeout(400);
    expect((await state(page)).sim!.tick, 'game time is frozen while paused').toBe(frozen);
    await page.click('#ui [data-screen="pause"] [data-act="settings"]');
    await waitFor(page, (st) => st.screen === 'settings', null);
    await page.check('[data-set="colourSafe"]');
    await page.check('[data-set="reducedMotion"]');
    await page.locator('[data-set="volume"]').fill('40');
    s = await waitFor(page, (st) => st.settings.colourSafe && st.settings.reducedMotion && Math.abs(st.settings.volume - 0.4) < 0.01, null);
    await capture(page, info, 'settings', 'page');
    await page.click('#ui [data-screen="settings"] [data-act="back"]');
    await waitFor(page, (st) => st.screen === 'pause', null);
    await page.keyboard.press('Escape');
    s = await waitFor(page, (st, t) => st.screen === 'none' && st.sim!.tick > t + 5, frozen);
    // Colour-safe cues on a real fight: wait for a telegraph and capture it.
    const run = await botPlay(page, info, {
      stopWhen: (st) => !!st.sim && st.sim.enemies.some((e) => e.state === 'windup' || e.state === 'swell'),
      timeoutMs: 120_000,
    });
    if (run.final.screen === 'none') await capture(page, info, 'colour-safe');
    await page.reload();
    s = await waitFor(page, (st) => st.screen === 'title', null);
    expect(s.settings).toMatchObject({ colourSafe: true, reducedMotion: true, volume: 0.4 });
    g.assertClean();
  });

  test('with storage blocked the game still plays and says progress is not kept', async ({ page }) => {
    const g = guard(page);
    await blockStorage(page);
    await page.goto(`./?seed=${SEED}`);
    let s = await waitFor(page, (st) => st.screen === 'title', null);
    expect(s.storagePersistent).toBe(false);
    await page.click('[data-act="settings"]');
    await expect(page.locator('[data-v="storage"]')).toContainText('blocked');
    await page.click('#ui [data-screen="settings"] [data-act="back"]');
    await page.click('[data-act="start"][data-mode="short"]');
    await page.keyboard.down('ArrowRight');
    s = await waitFor(page, (st) => st.sim !== null && st.sim.tutorial === 'throw', null);
    await page.keyboard.up('ArrowRight');
    g.assertClean();
  });

  test('a standard gamepad starts, moves, throws, dashes and pauses', async ({ page }) => {
    const g = guard(page);
    await installFakeGamepad(page);
    await page.goto(`./?seed=${SEED}`);
    await waitFor(page, (st) => st.screen === 'title', null);
    await pad(page, { button: 0, pressed: true }); // A on the focused first button
    let s = await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    await pad(page, { button: 0, pressed: false });
    expect(s.device).toBe('gamepad');
    expect(s.prompt).toContain('stick');
    const x0 = s.sim!.player.x;
    await pad(page, { axes: [1, 0] });
    s = await waitFor(page, (st, x) => st.sim!.player.x > x + 30, x0);
    s = await waitFor(page, (st) => st.sim!.tutorial === 'throw', null);
    await pad(page, { axes: [0, 0] });
    await pad(page, { button: 0, pressed: true });
    s = await waitFor(page, (st) => st.sim!.shots.length > 0, null);
    await pad(page, { button: 0, pressed: false });
    await pad(page, { button: 1, pressed: true });
    s = await waitFor(page, (st) => st.sim!.player.dashes > 0, null);
    await pad(page, { button: 1, pressed: false });
    await pad(page, { button: 9, pressed: true });
    s = await waitFor(page, (st) => st.screen === 'pause', null);
    await pad(page, { button: 9, pressed: false });
    await pad(page, { button: 1, pressed: true }); // B resumes
    s = await waitFor(page, (st) => st.screen === 'none', null);
    await pad(page, { button: 1, pressed: false });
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
    expect(stats.length).toBeGreaterThanOrEqual(12);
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
  async function touch(page: import('@playwright/test').Page): Promise<CDPSession> {
    return page.context().newCDPSession(page);
  }

  test('tap to start; the thumb stick moves, the buttons throw, dash and pause', async ({ page }, info) => {
    const g = guard(page);
    await page.goto(`./?seed=${SEED}`);
    let s = await waitFor(page, (st) => st.screen === 'title', null);
    expect(s.touchControls).toBe(true);
    await capture(page, info, 'title', 'page');
    await page.locator('[data-act="start"][data-mode="short"]').tap();
    s = await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    await expect(page.locator('#touch')).toBeVisible();
    const canvas = await expectFitted(page);
    const vp = page.viewportSize()!;
    for (const k of ['fire', 'dash', 'pause']) {
      const b = (await page.locator(`#touch [data-k="${k}"]`).boundingBox())!;
      expect(b.width, `${k} is thumb-sized`).toBeGreaterThanOrEqual(44);
      expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height, `${k} on screen`).toBe(true);
    }
    // In portrait the thumb controls sit below the game, not over it.
    const fire = (await page.locator('#touch [data-k="fire"]').boundingBox())!;
    expect(fire.y).toBeGreaterThan(canvas.y + canvas.height);
    expect(s.prompt).toContain('Drag');

    const cdp = await touch(page);
    const zone = (await page.locator('#stick').boundingBox())!;
    const ox = zone.x + 80;
    const oy = zone.y + zone.height / 2;
    const x0 = s.sim!.player.x;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: ox, y: oy, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: ox + 40, y: oy, id: 1 }] });
    s = await waitFor(page, (st, x) => st.sim!.player.x > x + 30, x0);
    s = await waitFor(page, (st) => st.sim!.tutorial === 'throw', null);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const fb = fire;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fb.x + fb.width / 2, y: fb.y + fb.height / 2, id: 2 }] });
    s = await waitFor(page, (st) => st.sim!.shots.length > 0, null);
    await page.waitForTimeout(300);
    await capture(page, info, 'gameplay');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const db = (await page.locator('#touch [data-k="dash"]').boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: db.x + db.width / 2, y: db.y + db.height / 2, id: 3 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    s = await waitFor(page, (st) => st.sim!.player.dashes > 0, null);
    await page.locator('#touch [data-k="pause"]').tap();
    s = await waitFor(page, (st) => st.screen === 'pause', null);
    await capture(page, info, 'paused', 'page');
    await page.locator('#ui [data-act="resume"]').tap();
    s = await waitFor(page, (st) => st.screen === 'none', null);
    expect(s.device).toBe('touch');
    writeSummary(info, { touch: { dashes: s.sim!.player.dashes, kills: s.sim!.run.kills }, renderer: s.renderer });
    g.assertClean();
  });

  test('a phone-sized losing run ends on a readable summary', async ({ page }, info) => {
    const g = guard(page);
    await page.goto(`./?seed=${SEED}`);
    await waitFor(page, (st) => st.screen === 'title', null);
    await page.locator('[data-act="start"][data-mode="descent"]').tap();
    await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    const run = await botPlay(page, info, { idleFights: true, timeoutMs: 90_000 });
    expect(run.final.summary!.result).toBe('dead');
    const vp = page.viewportSize()!;
    const panel = (await page.locator('#ui [data-screen="summary"]').boundingBox())!;
    expect(panel.width).toBeLessThanOrEqual(vp.width);
    expect(panel.height).toBeLessThanOrEqual(vp.height);
    await capture(page, info, 'dead', 'page');
    g.assertClean();
  });

  test('landscape phone keeps the whole room and the controls visible', async ({ page }, info) => {
    const g = guard(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`./?seed=${SEED}`);
    await waitFor(page, (st) => st.screen === 'title', null);
    await page.locator('[data-act="start"][data-mode="short"]').tap();
    await waitFor(page, (st) => st.screen === 'none' && st.sim !== null, null);
    await expectFitted(page);
    for (const k of ['fire', 'dash', 'pause']) await expect(page.locator(`#touch [data-k="${k}"]`)).toBeInViewport();
    await page.waitForTimeout(300);
    await capture(page, info, 'landscape');
    g.assertClean();
  });
});
