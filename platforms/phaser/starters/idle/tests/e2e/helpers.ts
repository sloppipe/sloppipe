// Shared browser-test helpers. The generic part (guard, waitFor, image stats, captures) is the
// same as the other starters'. Nothing here changes the game; inputs are real clicks, taps and keys.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Observation } from '../../src/main.ts';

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
