// Plays the production bundle in Chromium with real mouse clicks, keys and touch taps. A bot
// (tests/support/bot.ts, the same one the balance tests use) chooses each move from the frozen
// read-only __GAME_STATE__; every move is made through the interface a player uses.

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { parseContent, type RawContent } from '../../src/logic/content.ts';
import type { Action } from '../../src/logic/run.ts';
import { createBot } from '../support/bot.ts';
import { blockStorage, capture, expectFitted, guard, perform, readContentRaw, state, waitFor, writeSummary, type How, type State } from './helpers.ts';

const content = parseContent(readContentRaw() as unknown as RawContent);
const WIN_SEED = 1;

/** Play with the bot through the interface until the summary (or `until`), taking each capture
 * once at its first chance. */
async function botPlay(page: Page, info: TestInfo, how: How, opts: { passive?: boolean; shots?: string[]; until?: (s: State) => boolean; max?: number } = {}) {
  const bot = createBot(content, 1, WIN_SEED);
  const want = new Set(opts.shots ?? []);
  let moves = 0;
  let checkedIntent = false;
  for (let i = 0; i < (opts.max ?? 2000); i++) {
    let s = await state(page);
    if (s.screen === 'summary' || (opts.until && opts.until(s))) return { s, moves };
    const r = s.run!;
    if (r.phase === 'won' || r.phase === 'lost') {
      s = await waitFor(page, (x) => x.screen === 'summary', null, 15_000);
      return { s, moves };
    }
    const shot = (name: string, on: 'canvas' | 'page' = 'page') => {
      if (!want.has(name)) return Promise.resolve();
      want.delete(name);
      return page.waitForTimeout(450).then(() => capture(page, info, name, on));
    };
    if (r.phase === 'battle') {
      if (r.battle!.kind === 'boss') await shot('boss');
      else if (r.battle!.kind === 'elite') await shot('elite');
      else await shot('battle');
    } else if (r.phase !== 'pick') await shot(r.phase);
    let a: Action = bot.decide(r);
    if (opts.passive && r.phase === 'battle') a = { t: 'end' };
    // Once per run: the intent drawn over a foe is the damage the game will deal.
    if (!checkedIntent && r.phase === 'battle' && a.t === 'end' && s.intents.some((x) => x.kinds.includes('attack'))) {
      const it = s.intents.find((x) => x.kinds.includes('attack'))!;
      await expect(page.locator(`.foe[data-foe="${it.uid}"] .ik.attack b`)).toHaveText(`${it.damage}${it.times > 1 ? `\u00d7${it.times}` : ''}`);
      const block = r.battle!.player.block;
      const hp = r.hp;
      const after = await perform(page, content, a, how);
      moves++;
      if (after.run!.phase === 'battle' && s.intents.length === 1 && !s.intents[0]!.statuses.length && r.battle!.player.status.brine === 0)
        expect(hp - after.run!.hp).toBe(Math.max(0, it.damage * it.times - block));
      checkedIntent = true;
      continue;
    }
    await perform(page, content, a, how);
    moves++;
  }
  throw new Error('bot did not finish');
}

test.describe('desktop mouse and keyboard @desktop', () => {
  test('a full winning run with the mouse: map, fights, elite, rest, shop, events, three bosses', async ({ page }, info) => {
    test.setTimeout(420_000);
    const g = guard(page);
    await page.goto(`./?seed=${WIN_SEED}`);
    let s = await waitFor(page, (x) => x.screen === 'title', null);
    expect(s.storagePersistent).toBe(true);
    await expectFitted(page);
    await capture(page, info, 'title', 'page');
    await page.click('[data-act="start"]');
    s = await waitFor(page, (x) => x.run?.phase === 'map', null);
    expect(s.run!.seed).toBe(WIN_SEED);
    const startHp = s.run!.maxHp;
    expect(startHp).toBe(content.player.hp);
    expect(s.run!.tutorial).toBe('attack');
    await capture(page, info, 'map', 'page');
    // The first fight teaches by doing.
    await page.click('.node.open >> nth=0');
    s = await waitFor(page, (x) => x.run?.phase === 'battle', null);
    expect(s.prompt).toContain('attack card');
    await expect(page.locator('#hand .card.pulse').first()).toBeVisible();
    const run = await botPlay(page, info, 'click', { shots: ['battle', 'reward', 'rest', 'shop', 'event', 'elite', 'boss'] });
    s = run.s;
    expect(s.screen).toBe('summary');
    expect(s.summary!.result).toBe('won');
    expect(s.summary!.stats.bosses).toBe(3);
    expect(s.records).toMatchObject({ runs: 1, wins: 1, tutorialDone: true });
    await expect(page.locator('[data-v="sum-title"]')).toContainText('quiet');
    await page.waitForTimeout(300);
    await capture(page, info, 'won', 'page');
    expect(s.audio.sfxPlayed).toBeGreaterThan(50);
    writeSummary(info, {
      content: { fingerprint: content.fingerprint, cards: content.cards.length, enemies: content.enemies.length, charms: content.charms.length, events: content.events.length, startHpSeen: startHp },
      win: { seed: WIN_SEED, moves: run.moves, summary: s.summary },
      renderer: s.renderer,
    });
    // Records survive a reload; the tutorial does not run twice.
    await page.reload();
    s = await waitFor(page, (x) => x.screen === 'title', null);
    expect(s.records.wins).toBe(1);
    await expect(page.locator('[data-v="records"]')).toContainText('Wins 1');
    g.assertClean();
  });

  test('a losing run with the keyboard only: pick, target, play, piles, end turn until sunk', async ({ page }, info) => {
    test.setTimeout(240_000);
    const g = guard(page);
    await page.goto(`./?seed=${WIN_SEED}`);
    await waitFor(page, (x) => x.screen === 'title', null);
    await page.keyboard.press('Enter'); // "Set sail" has focus
    let s = await waitFor(page, (x) => x.run?.phase === 'map', null);
    const first = s.run!.map.nodes.find((n) => n.row === 0)!.id;
    s = await perform(page, content, { t: 'go', node: first }, 'keys');
    expect(s.run!.phase).toBe('battle');
    expect(s.prompt).toContain('number');
    // Pick a card by number, change target with Tab, play with Enter.
    const b = s.run!.battle!;
    const atk = b.hand.findIndex((c) => content.cards.find((d) => d.id === c.id)!.target === 'foe');
    await page.keyboard.press(`Digit${atk + 1}`);
    s = await waitFor(page, (x, uid) => x.selected === uid, b.hand[atk]!.uid);
    const t0 = s.target;
    if (b.foes.length > 1) {
      await page.keyboard.press('Tab');
      s = await waitFor(page, (x, t) => x.target !== t, t0);
    }
    const target = s.target!;
    const hp0 = b.foes.find((f) => f.uid === target)!.hp;
    await page.keyboard.press('Enter');
    s = await waitFor(page, (x, n) => x.run!.battle!.hand.length === n, b.hand.length - 1);
    const foe = s.run!.battle!.foes.find((f) => f.uid === target);
    expect(!foe || foe.hp < hp0).toBe(true);
    // Piles open from the keyboard and close with Escape.
    await page.keyboard.press('KeyS');
    s = await waitFor(page, (x) => x.screen === 'piles', null);
    await expect(page.locator('.panel.piles .card')).toHaveCount(1);
    await capture(page, info, 'piles', 'page');
    await page.keyboard.press('Escape');
    await waitFor(page, (x) => x.screen === 'none', null);
    const run = await botPlay(page, info, 'keys', { passive: true });
    s = run.s;
    expect(s.summary!.result).toBe('lost');
    expect(s.summary!.deathBy).toBeTruthy();
    expect(s.records.runs).toBe(1);
    await capture(page, info, 'lost', 'page');
    // "Again" starts the same seed fresh.
    await page.keyboard.press('Enter');
    s = await waitFor(page, (x) => x.screen === 'none' && x.run?.phase === 'map', null);
    expect(s.run!.seed).toBe(WIN_SEED);
    expect(s.run!.hp).toBe(content.player.hp);
    writeSummary(info, { loss: { seed: WIN_SEED, moves: run.moves, summary: run.s.summary } });
    g.assertClean();
  });

  test('pause, settings that apply and persist, colour-safe cues', async ({ page }, info) => {
    const g = guard(page);
    await page.goto(`./?seed=${WIN_SEED + 2}`);
    await waitFor(page, (x) => x.screen === 'title', null);
    await page.click('[data-act="start"]');
    await page.click('.node.open >> nth=0');
    let s = await waitFor(page, (x) => x.run?.phase === 'battle', null);
    await page.keyboard.press('KeyP');
    s = await waitFor(page, (x) => x.screen === 'pause', null);
    // Paused: the game ignores input.
    await page.keyboard.press('KeyE');
    expect((await state(page)).run!.battle!.turn).toBe(1);
    await page.click('#ui [data-act="settings"]');
    await page.check('[data-set="colourSafe"]');
    await page.check('[data-set="reducedMotion"]');
    await page.locator('[data-set="volume"]').fill('35');
    s = await waitFor(page, (x) => x.settings.colourSafe && x.settings.reducedMotion && Math.abs(x.settings.volume - 0.35) < 0.01, null);
    await page.click('#ui [data-act="back"]');
    await page.click('#ui [data-act="resume"]');
    await waitFor(page, (x) => x.screen === 'none', null);
    expect(await page.evaluate(() => document.body.classList.contains('colour-safe'))).toBe(true);
    await capture(page, info, 'colour-safe', 'page');
    await page.reload();
    s = await waitFor(page, (x) => x.screen === 'title', null);
    expect(s.settings).toMatchObject({ colourSafe: true, reducedMotion: true, volume: 0.35 });
    g.assertClean();
  });

  test('with storage blocked the game still plays and says so', async ({ page }) => {
    const g = guard(page);
    await blockStorage(page);
    await page.goto(`./?seed=${WIN_SEED}`);
    let s = await waitFor(page, (x) => x.screen === 'title', null);
    expect(s.storagePersistent).toBe(false);
    await page.click('[data-act="settings"]');
    await expect(page.locator('[data-v="storage"]')).toContainText('blocked');
    await page.click('#ui [data-act="back"]');
    await page.click('[data-act="start"]');
    await page.click('.node.open >> nth=0');
    s = await waitFor(page, (x) => x.run?.phase === 'battle', null);
    g.assertClean();
  });

  test('sound effects are audible and do not clip', async ({ page }) => {
    const g = guard(page);
    await page.goto('./');
    await waitFor(page, (x) => x.screen === 'title', null);
    const stats = await page.evaluate(async () => {
      const a = (window as unknown as { __GAME_AUDIO__: { names: string[]; measure(n: string): Promise<{ name: string; peak: number; rms: number; clippedSamples: number }> } }).__GAME_AUDIO__;
      return Promise.all(a.names.map((n) => a.measure(n)));
    });
    expect(stats.length).toBeGreaterThanOrEqual(15);
    for (const st of stats) {
      expect(st.peak, `${st.name} peak`).toBeGreaterThan(0.05);
      expect(st.peak, `${st.name} peak`).toBeLessThan(0.98);
      expect(st.clippedSamples, `${st.name} clipped`).toBe(0);
    }
    // The kit reads this annotation into result.json `audio`; without it the evidence says the check never ran.
    test.info().annotations.push({ type: 'audio', description: JSON.stringify(stats) });
    g.assertClean();
  });
});

test.describe('phone touch @phone', () => {
  test('portrait: tap cards and foes through the first fight, readable hand, reward', async ({ page }, info) => {
    test.setTimeout(180_000);
    const g = guard(page);
    await page.goto(`./?seed=${WIN_SEED}`);
    await waitFor(page, (x) => x.screen === 'title', null);
    await capture(page, info, 'title', 'page');
    await page.locator('[data-act="start"]').tap();
    await waitFor(page, (x) => x.run?.phase === 'map', null);
    await capture(page, info, 'map', 'page');
    await page.locator('.node.open').first().tap();
    let s = await waitFor(page, (x) => x.run?.phase === 'battle', null);
    expect(s.device).toBe('touch');
    expect(s.prompt).toContain('Tap');
    await expectFitted(page);
    // Readable at phone size: cards and buttons are thumb-sized and their text is not tiny.
    const vp = page.viewportSize()!;
    const card = (await page.locator('#hand .card').first().boundingBox())!;
    expect(card.width).toBeGreaterThanOrEqual(78);
    const fs = await page.locator('#hand .card .ctext').first().evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
    expect(fs).toBeGreaterThanOrEqual(11);
    const end = (await page.locator('[data-act="end"]').boundingBox())!;
    expect(end.height).toBeGreaterThanOrEqual(44);
    for (const loc of [page.locator('#hand .card').last(), page.locator('[data-act="end"]')]) await expect(loc).toBeInViewport();
    const lastCard = (await page.locator('#hand .card').last().boundingBox())!;
    expect(lastCard.y + lastCard.height).toBeLessThanOrEqual(vp.height);
    await capture(page, info, 'battle', 'page');
    const run = await botPlay(page, info, 'tap', { until: (x) => x.run?.phase === 'reward' });
    s = run.s;
    expect(s.run!.phase).toBe('reward');
    expect(s.run!.tutorial).toBe('done');
    await capture(page, info, 'reward', 'page');
    await page.locator('[data-act="take-card"]').first().tap();
    await page.locator('[data-act="continue"]').tap();
    s = await waitFor(page, (x) => x.run?.phase === 'map', null);
    expect(s.run!.deck.length).toBe(content.startDeck.length + 1);
    writeSummary(info, { touch: { moves: run.moves, deck: s.run!.deck.length }, renderer: s.renderer });
    g.assertClean();
  });

  test('landscape phone: the hand does not cover the foes, everything reachable by thumb', async ({ page }, info) => {
    const g = guard(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`./?seed=${WIN_SEED}`);
    await waitFor(page, (x) => x.screen === 'title', null);
    await page.locator('[data-act="start"]').tap();
    await page.locator('.node.open').first().tap();
    await waitFor(page, (x) => x.run?.phase === 'battle', null);
    await expectFitted(page);
    const handTop = (await page.locator('#hand .card').first().boundingBox())!.y;
    const bar = (await page.locator('#battlebar .hint').boundingBox())!;
    for (const plate of await page.locator('.foe .bar').all()) {
      const box = (await plate.boundingBox())!;
      expect(box.y + box.height, 'foe health bar sits above the hint bar and hand').toBeLessThanOrEqual(Math.min(bar.y, handTop) + 1);
    }
    for (const loc of [page.locator('#hand .card').last(), page.locator('[data-act="end"]'), page.locator('#top [data-act="pause"]')]) await expect(loc).toBeInViewport();
    await page.locator('#hand .card').first().tap();
    await page.waitForTimeout(200);
    await capture(page, info, 'landscape', 'page');
    g.assertClean();
  });
});
