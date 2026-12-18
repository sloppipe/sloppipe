import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type CDPSession, type Page, type TestInfo } from '@playwright/test';
import type { Observation } from '../../src/game/PlayScene.ts';
import { createAutoPlayer } from '../support/autoplay.ts';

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

export async function nextTick(page: Page, after: number, timeout = 5_000): Promise<State> {
  return waitFor(page, (s, f) => s.frame > f, after, timeout);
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

/** Canvas must keep 16:9, fit inside the viewport, fill one axis and be centred. */
export async function expectFitted(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const vp = page.viewportSize()!;
  const box = (await page.locator('#game canvas').boundingBox())!;
  expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02);
  expect(box.width).toBeLessThanOrEqual(vp.width + 1);
  expect(box.height).toBeLessThanOrEqual(vp.height + 1);
  const fillsW = Math.abs(box.width - vp.width) <= 1;
  const fillsH = Math.abs(box.height - vp.height) <= 1;
  expect(fillsW || fillsH, 'FIT scaling fills one axis').toBe(true);
  expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - vp.height / 2)).toBeLessThan(2);
  return box;
}

export interface Controls {
  set(right: boolean, jump: boolean): Promise<void>;
  release(): Promise<void>;
}

export function keyboardControls(page: Page): Controls {
  let r = false;
  let j = false;
  return {
    async set(right, jump) {
      if (right !== r) await (right ? page.keyboard.down('ArrowRight') : page.keyboard.up('ArrowRight'));
      if (jump !== j) await (jump ? page.keyboard.down('Space') : page.keyboard.up('Space'));
      r = right;
      j = jump;
    },
    async release() {
      await this.set(false, false);
    },
  };
}

/** Real touch input through Chrome's input pipeline (CDP), on the on-screen buttons. */
export async function touchControls(page: Page): Promise<Controls & { tap(sel: string): Promise<void>; hold(sel: string[], wait?: boolean): Promise<void> }> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  // Button centres are measured once (the layout is fixed for the viewport), so a press costs one
  // or two CDP messages and the autoplayer keeps up with the game.
  const ids: Record<string, number> = { '[data-k="right"]': 1, '[data-k="jump"]': 2, '[data-k="left"]': 3, '[data-k="pause"]': 4, '[data-k="restart"]': 5 };
  const centres: Record<string, { x: number; y: number }> = {};
  for (const sel of Object.keys(ids)) {
    const b = (await page.locator(sel).boundingBox())!;
    centres[sel] = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  let active: string[] = [];
  // Chrome acks a touch event only after a later rendered frame, which is slow under software GL;
  // the event itself reaches the page sooner. So the autoplayer queues messages (the CDP session
  // keeps their order) and only explicit holds/taps wait for delivery.
  let pending: Promise<unknown>[] = [];
  const send = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) => {
    pending.push(cdp.send('Input.dispatchTouchEvent', { type, touchPoints }));
  };
  const flush = async () => {
    const p = pending;
    pending = [];
    await Promise.all(p);
  };
  const hold = async (sels: string[], wait = true) => {
    if (sels.join() !== active.join()) {
      const pts = sels.map((s) => ({ ...centres[s]!, id: ids[s] ?? 9, radiusX: 4, radiusY: 4, force: 1 }));
      if (sels.length === 0) send('touchEnd', []);
      else if (sels.some((s) => !active.includes(s))) send('touchStart', pts);
      // Partial release: Chrome releases the points listed in a touchEnd and keeps the rest.
      else send('touchEnd', active.filter((s) => !sels.includes(s)).map((s) => ({ ...centres[s]!, id: ids[s] ?? 9 })));
      active = sels;
    }
    if (wait) await flush();
  };
  return {
    hold,
    async set(right, jump) {
      const sels = [...(right ? ['[data-k="right"]'] : []), ...(jump ? ['[data-k="jump"]'] : [])];
      await hold(sels, false);
    },
    async release() {
      await hold([]);
    },
    async tap(sel) {
      await hold([]);
      await hold([sel]);
      await hold([]);
    },
  };
}

/** Drive the autoplayer with real input until the level is clear (or time runs out). The bot's
 * decisions run inside the page on every poll (read-only: it only reads __GAME_STATE__); each
 * change of desired buttons is then sent through the real keyboard or touch pipeline. */
export async function autoplayToClear(page: Page, controls: Controls, info: TestInfo, timeoutMs = 150_000): Promise<State> {
  await page.evaluate((src) => {
    (window as unknown as { __autoplay: unknown }).__autoplay = (0, eval)(`(${src})`)();
  }, createAutoPlayer.toString());
  const deadline = Date.now() + timeoutMs;
  let cur = { right: false, jump: false };
  let shot = false;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(`autoplay timed out: ${JSON.stringify((await state(page)).player)}`);
    const h = await page.waitForFunction(
      ([c, wantShot]) => {
        const w = window as unknown as { __GAME_STATE__: State; __autoplay: ReturnType<typeof createAutoPlayer> };
        const s = w.__GAME_STATE__;
        if (s.mode === 'clear') return { kind: 'done' as const, s };
        const d = w.__autoplay.decide(s);
        if (wantShot && s.mode === 'playing' && s.player.grounded && s.player.x > s.level.cols * s.level.tile * 0.45 && !w.__autoplay.hazardAhead(s, 8))
          return { kind: 'shot' as const, s };
        if (d.right !== c.right || d.jump !== c.jump) return { kind: 'input' as const, d, s };
        return false;
      },
      [cur, !shot] as const,
      { polling: 4, timeout: left },
    );
    const r = (await h.jsonValue()) as Exclude<Awaited<ReturnType<typeof h.jsonValue>>, false>;
    if (r.kind === 'done') {
      await controls.release();
      return r.s;
    }
    if (process.env.BOT_TRACE) console.log('bot', r.s.frame, r.s.mode, r.s.player.x.toFixed(1), r.kind, JSON.stringify(r.kind === 'input' ? r.d : {}));
    if (r.kind === 'shot') {
      // Stop on safe ground for the mid-level capture, then carry on.
      shot = true;
      await controls.release();
      cur = { right: false, jump: false };
      await waitFor(page, (st, f) => st.frame > f + 12, r.s.frame);
      await capture(page, info, 'gameplay');
      continue;
    }
    await controls.set(r.d.right, r.d.jump);
    cur = r.d;
  }
}
