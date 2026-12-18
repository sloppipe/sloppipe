// Shared browser-test helpers (the generic part is the same as the platformer starter's).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Observation } from '../../src/game/PlayScene.ts';
import { parseEconomy, type Economy } from '../../src/logic/economy.ts';
import type { Sim } from '../../src/logic/sim.ts';
import type { Plan } from '../support/strategies.ts';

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

/** Screenshot the canvas, save it under CAPTURES, and fail if it looks blank. */
export async function capture(page: Page, info: TestInfo, name: string): Promise<ImageStats> {
  mkdirSync(CAPTURES, { recursive: true });
  const file = join(CAPTURES, `${info.project.name}-${name}.png`);
  const png = await page.locator('#game canvas').screenshot({ path: file });
  await page.screenshot({ path: join(CAPTURES, `${info.project.name}-${name}-page.png`) });
  const st = imageStats(png);
  expect(st.colors, `${name}: canvas has too few colours (blank?)`).toBeGreaterThan(12);
  expect(st.stdLum, `${name}: canvas is flat (blank?)`).toBeGreaterThan(0.02);
  info.annotations.push({ type: 'capture', description: file });
  return st;
}

export function writeSummary(info: TestInfo, data: unknown): void {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `summary-${info.project.name}.json`), JSON.stringify(data, null, 2));
}


// ---------------------------------------------------------------- management play


/** The economy this build was made from (tests run in the game dir). */
export function economy(): Economy {
  return parseEconomy(JSON.parse(readFileSync('economy/economy.json', 'utf8')));
}

/** The fields the strategies read, from the observed state (read-only). */
export function asSim(s: State): Sim {
  return { day: s.day, rep: s.rep, cash: s.cash, stock: s.stock, prices: s.prices } as unknown as Sim;
}

/** Real input on a panel control: a mouse click on desktop, a touch tap on phones. */
export function presser(page: Page, how: 'click' | 'tap') {
  return async (sel: string) => {
    const l = page.locator(`#panel ${sel}`).first();
    await (how === 'tap' ? l.tap() : l.click());
  };
}

/** Carry out a morning plan through the panel (prices, then buys, then bakes), checking the
 * state after each group so a lost click is caught where it happened. */
export async function applyPlan(page: Page, press: (sel: string) => Promise<void>, plan: Plan, eco: Economy): Promise<State> {
  let s = await state(page);
  for (const [good, price] of Object.entries(plan.prices)) {
    while (s.prices[good] !== price) {
      const before = s.prices[good]!;
      await press(`[data-act="price"][data-id="${good}"][data-delta="${price > before ? 1 : -1}"]`);
      s = await waitFor(page, (st, a) => st.prices[a.good] !== a.before, { good, before });
    }
  }
  for (const [ing, packs] of Object.entries(plan.buy)) {
    for (let k = 0; k < packs; k++) {
      const before = s.stock[ing]!;
      await press(`[data-act="buy"][data-id="${ing}"]`);
      s = await waitFor(page, (st, a) => st.stock[a.ing] !== a.before, { ing, before });
    }
  }
  for (const [good, n] of Object.entries(plan.bake)) {
    const uses = eco.goods.find((g) => g.id === good)!.uses;
    for (let k = 0; k < n; k++) {
      // Same as the logic run: a bake the stock cannot cover is skipped (its button is disabled).
      if (!Object.entries(uses).every(([i, q]) => (s.stock[i] ?? 0) >= q)) {
        await expect(page.locator(`#panel [data-act="bake"][data-id="${good}"]`)).toBeDisabled();
        break;
      }
      const before = s.inOven[good] ?? 0;
      await press(`[data-act="bake"][data-id="${good}"]`);
      s = await waitFor(page, (st, a) => (st.inOven[a.good] ?? 0) === a.before + 1, { good, before });
    }
  }
  return s;
}

/** Element box (fails if not laid out). */
export async function box(page: Page, sel: string) {
  const b = await page.locator(sel).first().boundingBox();
  expect(b, `${sel} is laid out`).not.toBeNull();
  return b!;
}
