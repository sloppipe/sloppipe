// Plays the production bundle in Chromium with real keyboard and touch input. Assertions read
// window.__GAME_STATE__ (a frozen, read-only copy); nothing here patches or steps the game.

import { expect, test, type Page } from '@playwright/test';
import {
  autopilotToFinish,
  boot,
  driveAt,
  capture,
  expectFills,
  expectModel,
  guard,
  hueShare,
  keyboardControls,
  state,
  touchControls,
  waitFor,
  writeSummary,
  type State,
} from './helpers.ts';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The chase camera eases in behind the rover after it stops; wait until the rover's projected
 * screen position stops moving so a capture and the measured position describe the same view.
 */
async function cameraSettled(page: Page): Promise<State> {
  let prev = await state(page);
  for (let i = 0; i < 40; i++) {
    const next = await waitFor(page, (x, f) => x.view.frames > f + 3, prev.view.frames);
    const a = prev.view.model.screen;
    const b = next.view.model.screen;
    if (Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2) return next;
    prev = next;
  }
  throw new Error(`camera never settled: ${JSON.stringify(prev.view.model.screen)}`);
}

/** The rendered rover is on screen, and its body colour is really there around that point. */
async function expectRoverOnScreen(page: Page, s: State, png: Buffer, label: string): Promise<number> {
  const m = s.view.model;
  expect(m.screen.visible, `${label}: rover centre projects inside the canvas`).toBe(true);
  const body = m.materials.find((x) => x.name === 'RoverBody')!.diffuse;
  const dpr = s.view.canvas.width / s.view.canvas.cssWidth;
  const shot = await page.evaluate(() => window.devicePixelRatio);
  const share = hueShare(png, m.screen.x, m.screen.y, 40, body, shot);
  expect(share, `${label}: share of rover-body-coloured pixels around the rover at ${m.screen.x},${m.screen.y} (render scale ${dpr})`).toBeGreaterThan(0.08);
  return share;
}

test.describe('desktop keyboard @desktop', () => {
  test('title, drive, fall reset, zapper reset, collect everything, finish, retry', async ({ page }, info) => {
    test.setTimeout(420_000);
    const g = guard(page);
    let s = await boot(page);
    expect(s.touchControls).toBe(false);
    await expect(page.locator('#touch')).toBeHidden();
    await expect(page.locator('#title-panel')).toBeVisible();
    await expectFills(page);
    expectModel(s);
    expect(s.view.sprocketsVisible).toBe(s.total);
    await capture(page, info, 'title');

    await page.keyboard.press('Enter');
    s = await waitFor(page, (st) => st.mode === 'playing', null);
    const spawn = s.island.spawn;
    expect(s.runTicks).toBeLessThan(30);

    // Drive forward: the rover moves along its heading (spawn faces north, -z).
    await page.keyboard.down('ArrowUp');
    s = await waitFor(page, (st, z) => st.rover.z < z - 2, spawn[1]);
    await page.keyboard.up('ArrowUp');
    expect(s.rover.speed).toBeGreaterThan(2);
    s = await waitFor(page, (st) => st.rover.speed === 0, null);
    expect(s.view.model.facing).toBeGreaterThan(0.95);
    // The model's origin is the ground point under it (minY 0 at load), so this puts it on the island.
    expect(s.view.model.placementError, 'rendered rover is where the sim says').toBeLessThan(0.01);
    expect(s.view.model.upright, 'rendered rover is upright').toBeGreaterThan(0.99);

    // Hazard 1: reverse off the south edge -> fall -> respawn at the dock.
    await page.keyboard.down('ArrowDown');
    s = await waitFor(page, (st) => st.rover.status === 'falling', null, 20_000);
    await page.keyboard.up('ArrowDown');
    await capture(page, info, 'falling');
    s = await waitFor(page, (st) => st.resets === 1 && st.rover.status === 'drive', null);
    expect(s.falls).toBe(1);
    expect([s.rover.x, s.rover.z]).toEqual([spawn[0], spawn[1]]);

    // Hazard 2: drive into the zapper pylon; the sweeping arm catches the rover -> respawn.
    const zp = s.island.zappers[0]!;
    s = await driveAt(page, keyboardControls(page), zp.x, zp.z, (st) => st.rover.status === 'zapped');
    await capture(page, info, 'zapped');
    s = await waitFor(page, (st) => st.resets === 2 && st.rover.status === 'drive', null);
    expect(s.zaps).toBe(1);
    const clockAfterHazards = s.runTicks;
    expect(clockAfterHazards, 'the clock kept running through both resets').toBeGreaterThan(60);

    // Retry from the dock with the autopilot on the real keyboard: collect every sprocket.
    let shot = false;
    let share = 0;
    s = await autopilotToFinish(page, keyboardControls(page), 240_000, async (st) => {
      if (shot || st.got < 2) return;
      shot = true;
      await waitFor(page, (x) => x.rover.speed === 0 && x.view.frames > 0, null);
      const at = await cameraSettled(page);
      const c = await capture(page, info, 'gameplay');
      share = await expectRoverOnScreen(page, at, c.png, 'gameplay');
    });
    expect(s.mode).toBe('finished');
    expect(s.got).toBe(s.total);
    expect(s.collected.every(Boolean)).toBe(true);
    expect(s.finish!.ticks).toBe(s.runTicks);
    expect(s.finish!.seconds).toBeCloseTo(s.runTicks / 60, 2);
    // Two planned hazard resets; the autopilot may add one under heavy input lag (it is still a legal run).
    expect(s.finish!.resets).toBeGreaterThanOrEqual(2);
    expect(s.finish!.resets).toBe(s.resets);
    expect(['S', 'A', 'B', 'C']).toContain(s.finish!.rank);
    // The last sprocket shrinks away over a few frames after the pickup.
    await waitFor(page, (st) => st.view.sprocketsVisible === 0, null);
    await expect(page.locator('#finish-panel')).toBeVisible();
    await expect(page.locator('#rank')).toHaveText(s.finish!.rank);
    await page.waitForTimeout(600);
    await capture(page, info, 'finish');
    const audio = (await state(page)).audio;
    writeSummary(info, {
      finish: s.finish,
      runTicks: s.runTicks,
      resets: s.resets,
      falls: s.falls,
      zaps: s.zaps,
      bumps: s.bumps,
      counts: s.counts,
      renderer: s.view.renderer,
      quality: s.view.quality,
      fps: s.view.fps,
      model: { size: s.view.model.size, minY: s.view.model.minY, facing: s.view.model.facing, materials: s.view.model.materials, bodyHueShare: share },
      audio,
    });
    expect(audio.context).toBe('running');
    expect(audio.sfxPlayed, 'sound effects played live').toBeGreaterThan(8);

    // Race again from the finish screen.
    await page.keyboard.press('Enter');
    s = await waitFor(page, (st) => st.mode === 'playing' && st.runTicks < 30, null);
    expect(s.attempt).toBe(2);
    expect(s.got).toBe(0);
    expect(s.resets).toBe(0);
    expect(s.best).not.toBeNull();
    g.assertClean();
  });

  test('pause freezes the clock; restart resets the run', async ({ page }) => {
    const g = guard(page);
    await boot(page);
    await page.keyboard.press('Enter');
    let s = await waitFor(page, (st) => st.mode === 'playing', null);
    await page.keyboard.down('ArrowUp');
    s = await waitFor(page, (st) => st.runTicks > 40, null);
    await page.keyboard.up('ArrowUp');
    await page.keyboard.press('KeyP');
    s = await waitFor(page, (st) => st.mode === 'paused', null);
    const frozen = s.runTicks;
    await expect(page.locator('#pause-panel')).toBeVisible();
    await page.waitForTimeout(500);
    s = await state(page);
    expect(s.runTicks, 'race clock is frozen while paused').toBe(frozen);
    await page.keyboard.press('Escape');
    s = await waitFor(page, (st, t) => st.mode === 'playing' && st.runTicks > t + 5, frozen);
    await page.keyboard.press('KeyR');
    s = await waitFor(page, (st) => st.runTicks < 20 && st.attempt === 2, null);
    expect(s.rover.z).toBe(s.island.spawn[1]);
    g.assertClean();
  });

  test('sound effects are audible and do not clip', async ({ page }) => {
    const g = guard(page);
    await boot(page);
    const stats = await page.evaluate(async () => {
      const a = (window as unknown as { __GAME_AUDIO__: { names: string[]; measure(n: string): Promise<{ name: string; peak: number; rms: number; clippedSamples: number }> } }).__GAME_AUDIO__;
      return Promise.all(a.names.map((n) => a.measure(n)));
    });
    expect(stats.length).toBeGreaterThanOrEqual(8);
    for (const st of stats) {
      expect(st.peak, `${st.name} peak`).toBeGreaterThan(0.05);
      expect(st.peak, `${st.name} peak`).toBeLessThan(0.98);
      expect(st.clippedSamples, `${st.name} clipped samples`).toBe(0);
      expect(st.rms, `${st.name} rms`).toBeGreaterThan(0.005);
    }
    test.info().annotations.push({ type: 'audio', description: JSON.stringify(stats) });
    g.assertClean();
  });

  test('high quality tier (shadows, MSAA) renders the same scene', async ({ page }, info) => {
    // Headless Chromium picks the low tier automatically (software GL). This forces the tier real
    // GPUs get, for a visual check only: it runs at a few frames per second here.
    const g = guard(page);
    let s = await boot(page, '?quality=high');
    expect(s.view.quality).toBe('high');
    expectModel(s);
    await capture(page, info, 'hq-title');
    await page.keyboard.press('Enter');
    await page.keyboard.down('ArrowUp');
    s = await waitFor(page, (st, z) => st.rover.z < z - 4, s.island.spawn[1], 30_000);
    await page.keyboard.up('ArrowUp');
    await waitFor(page, (st) => st.rover.speed === 0, null, 30_000);
    s = await cameraSettled(page);
    const c = await capture(page, info, 'hq-gameplay');
    await expectRoverOnScreen(page, s, c.png, 'hq-gameplay');
    g.assertClean();
  });
});

test.describe('phone touch @phone', () => {
  test('joystick drives, buttons pause and restart, collect and fall by touch', async ({ page }, info) => {
    test.setTimeout(300_000);
    const g = guard(page);
    let s = await boot(page);
    expect(s.touchControls).toBe(true);
    await expect(page.locator('#touch')).toBeVisible();
    await expectFills(page);
    expectModel(s);
    const vp = page.viewportSize()!;
    await expect(page.locator('#stick'), 'joystick hidden on the title (it would cover the panel)').toBeHidden();
    await capture(page, info, 'title');

    await page.locator('#game').tap(); // tap the game to start
    s = await waitFor(page, (st) => st.mode === 'playing', null);
    for (const sel of ['[data-k="pause"]', '[data-k="restart"]', '#stick']) {
      const b = (await page.locator(sel).boundingBox())!;
      expect(b.width, `${sel} is thumb-sized`).toBeGreaterThanOrEqual(44);
      expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height, `${sel} on screen`).toBe(true);
    }
    const touch = await touchControls(page);
    const spawn = s.island.spawn;

    // Stick forward: drive north.
    await touch.stick(0, 1);
    s = await waitFor(page, (st, z) => st.rover.z < z - 1.5, spawn[1]);
    await touch.release();
    s = await waitFor(page, (st) => st.rover.speed === 0, null);
    // Stick right: turn clockwise (heading decreases).
    const h0 = s.rover.heading;
    await touch.stick(1, 0);
    s = await waitFor(page, (st, h) => Math.sin(h - st.rover.heading) > 0.3, h0);
    await touch.release();

    await touch.tap('[data-k="pause"]');
    s = await waitFor(page, (st) => st.mode === 'paused', null);
    await capture(page, info, 'paused');
    await touch.tap('[data-k="pause"]');
    s = await waitFor(page, (st) => st.mode === 'playing', null);
    await touch.tap('[data-k="restart"]');
    s = await waitFor(page, (st) => st.attempt === 2 && st.runTicks < 30, null);

    // Collect the first sprocket by steering with the stick (proportional, read-only on state).
    const target = s.island.sprockets[0]!;
    const deadline = Date.now() + 60_000;
    while (s.got === 0 && Date.now() < deadline) {
      const err = wrap(Math.atan2(target[0] - s.rover.x, target[1] - s.rover.z) - s.rover.heading);
      await touch.stick(Math.max(-1, Math.min(1, -err * 2)), Math.abs(err) > 0.8 ? 0.3 : 0.8);
      s = await waitFor(page, (st, f) => st.tick > f + 2, s.tick);
    }
    await touch.release();
    expect(s.got, 'collected a sprocket by touch').toBe(1);
    expect(s.collected[0]).toBe(true);
    s = await waitFor(page, (st) => st.rover.speed === 0, null);
    await capture(page, info, 'touch-collect');

    // Stick back: reverse until the rover drops off an edge, then it respawns.
    await touch.stick(0, -1);
    s = await waitFor(page, (st) => st.rover.status === 'falling', null, 30_000);
    await touch.release();
    s = await waitFor(page, (st) => st.resets === 1 && st.rover.status === 'drive', null);
    expect(s.got, 'collected sprockets survive a reset').toBe(1);
    writeSummary(info, { touch: { got: s.got, resets: s.resets, falls: s.falls }, renderer: s.view.renderer, quality: s.view.quality, fps: s.view.fps });
    g.assertClean();
  });

  test('phone viewport plays through to the finish (keyboard autopilot)', async ({ page }, info) => {
    // Touch steering is proven above. The full run reuses the keyboard autopilot so it does not
    // depend on CDP touch latency in software GL.
    test.setTimeout(300_000);
    const g = guard(page);
    await boot(page);
    await page.keyboard.press('Enter');
    await waitFor(page, (st) => st.mode === 'playing', null);
    const s = await autopilotToFinish(page, keyboardControls(page));
    expect(s.mode).toBe('finished');
    expect(s.got).toBe(s.total);
    await page.waitForTimeout(600);
    await capture(page, info, 'finish');
    await expect(page.locator('#finish-panel')).toBeVisible();
    const box = (await page.locator('#finish-panel').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    g.assertClean();
  });

  test('landscape phone keeps the HUD and controls on screen', async ({ page }, info) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const g = guard(page);
    await boot(page);
    await expectFills(page);
    await page.locator('#game').tap();
    await waitFor(page, (st) => st.mode === 'playing', null);
    for (const sel of ['[data-k="pause"]', '[data-k="restart"]', '#stick', '#hud']) {
      const b = (await page.locator(sel).boundingBox())!;
      expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= 844 && b.y + b.height <= 390, `${sel} on screen`).toBe(true);
    }
    await capture(page, info, 'landscape');
    g.assertClean();
  });
});
