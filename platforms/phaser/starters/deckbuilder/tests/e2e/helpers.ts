// Shared browser-test helpers. The generic part (guard, waitFor, image stats, captures) is the
// same as the other starters'. `perform` turns one game Action into real input: mouse clicks,
// touch taps or keys on the same buttons a player uses. Nothing here changes the game directly.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Observation } from '../../src/game/PlayScene.ts';
import { cardDef, type Action } from '../../src/logic/run.ts';
import type { Content } from '../../src/logic/content.ts';

export type State = Observation;

export const OUT = process.env.E2E_OUT ?? 'test-results';
export const CAPTURES = process.env.CAPTURE_DIR ?? join(OUT, 'captures');

/** Collects browser problems; `assertClean` fails the test if any happened. */
export function guard(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  return {
    problems,
    assertClean: () => expect(problems, 'browser errors, failed requests or missing assets').toEqual([]),
  };
}

export async function state(page: Page): Promise<State> {
  return page.evaluate(() => (window as unknown as { __GAME_STATE__: State }).__GAME_STATE__);
}

/** Wait (per animation frame) until `pred(state, arg)` is true. `pred` runs in the page. */
export async function waitFor<A>(page: Page, pred: (s: State, arg: A) => boolean, arg: A, timeout = 10_000): Promise<State> {
  // Polls every 4 ms and returns the matching snapshot itself (one round trip, no second read).
  const handle = await page.waitForFunction(
    ([src, a]) => {
      const s = (window as unknown as { __GAME_STATE__: State & { ready?: boolean } }).__GAME_STATE__;
      // eslint-disable-next-line no-new-func
      return s.ready === true && (new Function(`return (${src})`)() as (s: State, a: unknown) => boolean)(s, a) ? s : false;
    },
    [pred.toString(), arg] as const,
    { polling: 4, timeout },
  );
  return (await handle.jsonValue()) as State;
}

export interface ImageStats {
  width: number;
  height: number;
  colors: number;
  meanLum: number;
  stdLum: number;
}

/** Decode an 8-bit RGB/RGBA non-interlaced PNG (what Chromium screenshots are). Done in Node:
 * opening a second page to decode would blur the game window, and Phaser releases held keys on blur. */
function decodePng(png: Buffer): { width: number; height: number; channels: number; data: Uint8Array } {
  let off = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('ascii', off + 4, off + 8);
    const body = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const color = body[9];
      if (depth !== 8 || (color !== 2 && color !== 6) || body[12] !== 0) throw new Error(`unsupported PNG (depth ${depth}, color ${color})`);
      channels = color === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(body);
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels]! : 0;
      const v = raw[src + x]!;
      let r: number;
      if (f === 0) r = v;
      else if (f === 1) r = v + a;
      else if (f === 2) r = v + b;
      else if (f === 3) r = v + ((a + b) >> 1);
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[y * stride + x] = r & 255;
    }
  }
  return { width, height, channels, data: out };
}

/** Sample a PNG: distinct colours (5 bits per channel) and luminance spread. */
export function imageStats(png: Buffer): ImageStats {
  const img = decodePng(png);
  const colors = new Set<number>();
  let n = 0;
  let sum = 0;
  let sq = 0;
  for (let y = 0; y < img.height; y += 3)
    for (let x = 0; x < img.width; x += 3) {
      const i = (y * img.width + x) * img.channels;
      const r = img.data[i]!;
      const g = img.data[i + 1]!;
      const b = img.data[i + 2]!;
      colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      sum += l;
      sq += l * l;
      n++;
    }
  const mean = sum / n;
  return { width: img.width, height: img.height, colors: colors.size, meanLum: mean, stdLum: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
}

/** Screenshot the canvas (or the whole page for DOM screens), save it under CAPTURES, and fail
 * if it looks blank. Always also saves `<name>-page.png`. */
export async function capture(page: Page, info: TestInfo, name: string, on: 'canvas' | 'page' = 'canvas'): Promise<ImageStats> {
  mkdirSync(CAPTURES, { recursive: true });
  const file = join(CAPTURES, `${info.project.name}-${name}.png`);
  const pagePng = await page.screenshot({ path: join(CAPTURES, `${info.project.name}-${name}-page.png`) });
  const png = on === 'canvas' ? await page.locator('#game canvas').screenshot({ path: file }) : (writeFileSync(file, pagePng), pagePng);
  const st = imageStats(png);
  expect(st.colors, `${name}: too few colours (blank?)`).toBeGreaterThan(12);
  expect(st.stdLum, `${name}: flat image (blank?)`).toBeGreaterThan(0.02);
  info.annotations.push({ type: 'capture', description: file });
  return st;
}

/** Merge `data` into this project's summary file (several tests contribute to it). */
export function writeSummary(info: TestInfo, data: Record<string, unknown>): void {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `summary-${info.project.name}.json`);
  let old: Record<string, unknown> = {};
  try {
    old = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    old = {};
  }
  writeFileSync(file, JSON.stringify({ ...old, ...data }, null, 2));
}

/** Canvas keeps 16:9 and fits the viewport. Landscape: centred and filling one axis (FIT).
 * Portrait: full width at the top, leaving the space below for the hand. */
export async function expectFitted(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const vp = page.viewportSize()!;
  const box = (await page.locator('#game canvas').boundingBox())!;
  expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02);
  expect(box.width).toBeLessThanOrEqual(vp.width + 1);
  expect(box.height).toBeLessThanOrEqual(vp.height + 1);
  if (vp.height > vp.width) {
    expect(Math.abs(box.width - vp.width)).toBeLessThanOrEqual(1);
  } else {
    expect(Math.abs(box.width - vp.width) <= 1 || Math.abs(box.height - vp.height) <= 1, 'FIT fills one axis').toBe(true);
    expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThan(2);
  }
  return box;
}

/** Make localStorage throw, as in a locked-down browser. */
export async function blockStorage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
  });
}

export type How = 'click' | 'tap' | 'keys';

async function press(page: Page, how: How, selector: string): Promise<void> {
  const el = page.locator(selector).first();
  if (how === 'tap') await el.tap();
  else if (how === 'click') await el.click();
  else {
    // Keyboard: move focus with the arrow keys until the control is focused, then Enter.
    for (let i = 0; i < 80; i++) {
      if (await el.evaluate((n) => n === document.activeElement)) break;
      await page.keyboard.press('ArrowRight');
    }
    expect(await el.evaluate((n) => n === document.activeElement), `keyboard focus reaches ${selector}`).toBe(true);
    await page.keyboard.press('Enter');
  }
}

/** Do one game action through the interface and wait until the game has applied it. */
export async function perform(page: Page, content: Content, a: Action, how: How): Promise<State> {
  const before = (await state(page)).actions;
  const s0 = await state(page);
  switch (a.t) {
    case 'go':
      await press(page, how, `[data-act="node"][data-node="${a.node}"]`);
      break;
    case 'play': {
      const hand = s0.run!.battle!.hand;
      const i = hand.findIndex((c) => c.uid === a.uid);
      const def = cardDef(content, hand[i]!.id);
      if (how === 'keys' && i < 9) {
        await page.keyboard.press(`Digit${i + 1}`);
        await waitFor(page, (s, uid) => s.selected === uid, a.uid);
        if (a.target !== undefined)
          for (let k = 0; k < 4 && (await state(page)).target !== a.target; k++) await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
      } else {
        const card = page.locator(`#hand [data-uid="${a.uid}"]`);
        await (how === 'tap' ? card.tap() : card.click());
        await waitFor(page, (s, uid) => s.selected === uid, a.uid);
        if (def.target === 'foe') {
          const foe = page.locator(`.foe[data-foe="${a.target}"]`);
          await (how === 'tap' ? foe.tap() : foe.click());
        } else await (how === 'tap' ? card.tap() : card.click());
      }
      break;
    }
    case 'end':
      if (how === 'keys') await page.keyboard.press('KeyE');
      else await press(page, how, '[data-act="end"]');
      break;
    case 'takeCard':
      await press(page, how, `[data-act="take-card"][data-index="${a.index}"]`);
      break;
    case 'skipCards':
      await press(page, how, '[data-act="skip-cards"]');
      break;
    case 'takeCharm':
      await press(page, how, `[data-act="take-charm"][data-index="${a.index}"]`);
      break;
    case 'continue':
      await press(page, how, '[data-act="continue"]');
      break;
    case 'rest':
      await press(page, how, '[data-act="rest"]');
      break;
    case 'refit':
      await press(page, how, '[data-act="refit"]');
      break;
    case 'buy':
      await press(page, how, `[data-act="buy"][data-kind="${a.kind}"][data-index="${a.index}"]`);
      break;
    case 'remove':
      await press(page, how, '[data-act="remove"]');
      break;
    case 'leave':
      await press(page, how, '[data-act="leave"]');
      break;
    case 'option':
      await press(page, how, `[data-act="option"][data-index="${a.index}"]`);
      break;
    case 'pick':
      await press(page, how, `[data-act="pick"][data-uid="${a.uid}"]`);
      break;
    case 'cancel':
      await press(page, how, '[data-act="cancel"]');
      break;
  }
  return waitFor(page, (s, n) => s.actions > n, before);
}

export function readContentRaw(): Record<string, unknown> {
  const f = (n: string) => JSON.parse(readFileSync(join('content', `${n}.json`), 'utf8')) as unknown;
  return { cards: f('cards'), enemies: f('enemies'), charms: f('charms'), events: f('events'), run: f('run') };
}
