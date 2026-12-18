import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type CDPSession, type Page, type TestInfo } from '@playwright/test';
import type { Island } from '../../src/logic/island.ts';
import { planTour } from '../../src/logic/route.ts';
import type { State as SimState } from '../../src/logic/sim.ts';
import type { ModelReport } from '../../src/game/view.ts';
import { createAutopilot, type Controls } from '../support/autopilot.ts';

/** What window.__GAME_STATE__ returns (a frozen copy, read-only). */
export type State = Omit<SimState, 'events' | 'prev'> & {
  ready: boolean;
  seconds: number;
  island: Island;
  touchControls: boolean;
  audio: { context: string; sfxPlayed: number; muted: boolean };
  view: {
    renderer: string;
    quality: 'high' | 'low';
    fps: number;
    frames: number;
    canvas: { width: number; height: number; cssWidth: number; cssHeight: number };
    camera: number[];
    model: ModelReport;
    sprocketsVisible: number;
  };
};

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

/** Wait (polling every 4 ms) until `pred(state, arg)` is true; returns that snapshot. `pred` runs in the page. */
export async function waitFor<A>(page: Page, pred: (s: State, arg: A) => boolean, arg: A, timeout = 15_000): Promise<State> {
  const handle = await page.waitForFunction(
    ([src, a]) => {
      const s = (window as unknown as { __GAME_STATE__: State }).__GAME_STATE__;
      // eslint-disable-next-line no-new-func
      return s.ready === true && (new Function(`return (${src})`)() as (s: State, a: unknown) => boolean)(s, a) ? s : false;
    },
    [pred.toString(), arg] as const,
    { polling: 4, timeout },
  );
  return (await handle.jsonValue()) as State;
}

/** Boot the game and wait until it is ready on the title screen. */
export async function boot(page: Page, query = ''): Promise<State> {
  await page.goto(`./${query}`);
  return waitFor(page, (s) => s.mode === 'title' && s.view.model.loaded && s.view.frames > 3, null, 60_000);
}

export interface ImageStats {
  width: number;
  height: number;
  colors: number;
  meanLum: number;
  stdLum: number;
}

/** Decode an 8-bit RGB/RGBA non-interlaced PNG (what Chromium screenshots are). Decoding in Node
 * avoids opening a second page, which would blur the game and drop held keys. */
export function decodePng(png: Buffer): { width: number; height: number; channels: number; data: Uint8Array } {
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

function hue(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max / 255 };
}

/**
 * Share of pixels in a square around (cx, cy) (CSS px; `scale` = device pixels per CSS px) whose
 * hue is within 25 degrees of `rgb` (0..1) and clearly saturated. GPU-tolerant: no exact pixels.
 */
export function hueShare(png: Buffer, cx: number, cy: number, half: number, rgb: number[], scale = 1): number {
  const img = decodePng(png);
  const want = hue(rgb[0]! * 255, rgb[1]! * 255, rgb[2]! * 255).h;
  let hit = 0;
  let n = 0;
  for (let y = Math.round((cy - half) * scale); y <= Math.round((cy + half) * scale); y++)
    for (let x = Math.round((cx - half) * scale); x <= Math.round((cx + half) * scale); x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const i = (y * img.width + x) * img.channels;
      const c = hue(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!);
      const dh = Math.min(Math.abs(c.h - want), 360 - Math.abs(c.h - want));
      if (dh < 25 && c.s > 0.35 && c.v > 0.25) hit++;
      n++;
    }
  return n ? hit / n : 0;
}

/** Screenshot the page (the canvas fills it), save it under CAPTURES, and fail if it looks blank. */
export async function capture(page: Page, info: TestInfo, name: string): Promise<{ stats: ImageStats; png: Buffer; file: string }> {
  mkdirSync(CAPTURES, { recursive: true });
  const file = join(CAPTURES, `${info.project.name}-${name}.png`);
  const png = await page.screenshot({ path: file });
  const stats = imageStats(png);
  expect(stats.colors, `${name}: too few colours (blank?)`).toBeGreaterThan(24);
  expect(stats.stdLum, `${name}: flat image (blank?)`).toBeGreaterThan(0.03);
  info.annotations.push({ type: 'capture', description: file });
  return { stats, png, file };
}

export function writeSummary(info: TestInfo, data: unknown): void {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `summary-${info.project.name}.json`), JSON.stringify(data, null, 2));
}

/** The 3D canvas must fill the viewport (it resizes with the window). */
export async function expectFills(page: Page): Promise<void> {
  const vp = page.viewportSize()!;
  const box = (await page.locator('#game').boundingBox())!;
  expect(Math.abs(box.width - vp.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.height - vp.height)).toBeLessThanOrEqual(1);
}

/** Model checks shared by every viewport: scale, ground contact, orientation, materials. */
export function expectModel(s: State): void {
  const m = s.view.model;
  expect(m.loaded).toBe(true);
  const [w, h, l] = m.size as [number, number, number];
  expect(w, 'rover width (m)').toBeGreaterThan(1.2);
  expect(w).toBeLessThan(1.7);
  expect(h, 'rover height (m)').toBeGreaterThan(0.9);
  expect(h).toBeLessThan(1.6);
  expect(l, 'rover length (m)').toBeGreaterThan(1.4);
  expect(l).toBeLessThan(2.0);
  expect(Math.abs(m.minY), 'wheels on the ground').toBeLessThan(0.02);
  expect(m.facing, 'headlights point where the rover drives').toBeGreaterThan(0.95);
  expect(m.materials.map((x) => x.name)).toEqual(['RoverBeacon', 'RoverBody', 'RoverGlass', 'RoverLamp', 'RoverTire', 'RoverTrim']);
}

export interface KeyControls {
  set(c: Controls): Promise<void>;
  release(): Promise<void>;
}

const KEY: Record<keyof Controls, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

export function keyboardControls(page: Page): KeyControls {
  let cur: Controls = { up: false, down: false, left: false, right: false };
  return {
    async set(c) {
      for (const k of Object.keys(KEY) as (keyof Controls)[]) {
        if (c[k] !== cur[k]) await (c[k] ? page.keyboard.down(KEY[k]) : page.keyboard.up(KEY[k]));
      }
      cur = { ...c };
    },
    async release() {
      await this.set({ up: false, down: false, left: false, right: false });
    },
  };
}

/** Real touch through Chrome's input pipeline (CDP): the floating joystick and the buttons. */
export async function touchControls(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const zone = (await page.locator('#stick-zone').boundingBox())!;
  const centre = (sel: string) => page.locator(sel).boundingBox().then((b) => ({ x: b!.x + b!.width / 2, y: b!.y + b!.height / 2 }));
  // Thumb lands here; the joystick base centres on it.
  const origin = { x: zone.x + Math.min(110, zone.width / 2), y: zone.y + zone.height - 110 };
  let down = false;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ ...p, id: 1, radiusX: 4, radiusY: 4, force: 1 })) });
  return {
    origin,
    /** Push the stick: x right, y forward, each -1..1 of the stick radius (64 px). */
    async stick(x: number, y: number) {
      const p = { x: origin.x + x * 64, y: origin.y - y * 64 };
      if (!down) {
        await send('touchStart', [origin]);
        down = true;
      }
      await send('touchMove', [p]);
    },
    async release() {
      if (down) await send('touchEnd', []);
      down = false;
    },
    async tap(sel: string) {
      const c = await centre(sel);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...c, id: 2 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
  };
}

/** Planned legs from the rover's current position to every sprocket not yet collected. */
export function plan(s: State) {
  return planTour(s.island, [s.rover.x, s.rover.z], s.collected).map((l) => ({ sprocket: l.sprocket, points: l.points, slow: l.slow }));
}

/**
 * Steer with real keys straight at (x, z) until `stop` holds (e.g. the rover is zapped). The
 * decisions run in the page with the autopilot on a one-segment leg; only key changes cross the wire.
 */
export async function driveAt(page: Page, keys: KeyControls, x: number, z: number, stop: (s: State) => boolean, timeoutMs = 45_000): Promise<State> {
  const s0 = await state(page);
  await page.evaluate(
    ([src, legs]) => {
      (window as unknown as { __pilot: unknown }).__pilot = (0, eval)(`(${src})`)(legs);
    },
    [createAutopilot.toString(), [{ sprocket: -1, points: [[s0.rover.x, s0.rover.z], [x, z]] }]] as const,
  );
  const deadline = Date.now() + timeoutMs;
  let cur: Controls = { up: false, down: false, left: false, right: false };
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(`driveAt(${x}, ${z}) timed out: ${JSON.stringify((await state(page)).rover)}`);
    const h = await page.waitForFunction(
      ([c, stopSrc]) => {
        const w = window as unknown as { __GAME_STATE__: State; __pilot: { decide(s: State): Controls } };
        const s = w.__GAME_STATE__;
        // eslint-disable-next-line no-new-func
        if ((new Function(`return (${stopSrc})`)() as (s: State) => boolean)(s)) return { kind: 'done' as const, s };
        const d = w.__pilot.decide(s);
        if (d.up !== c.up || d.down !== c.down || d.left !== c.left || d.right !== c.right) return { kind: 'input' as const, d, s };
        return false;
      },
      [cur, stop.toString()] as const,
      { polling: 4, timeout: left },
    );
    const r = (await h.jsonValue()) as Exclude<Awaited<ReturnType<typeof h.jsonValue>>, false>;
    if (r.kind === 'done') {
      await keys.release();
      return r.s;
    }
    await keys.set(r.d);
    cur = r.d;
  }
}

/**
 * Drive with the autopilot through real keyboard input until the run finishes. Decisions run in
 * the page (read-only on __GAME_STATE__); only key changes cross the wire. `onCollect` runs after
 * each new sprocket (e.g. for a capture) with the rover stopped.
 */
export async function autopilotToFinish(page: Page, keys: KeyControls, timeoutMs = 180_000, onCollect?: (s: State) => Promise<void>): Promise<State> {
  const inject = (s: State) =>
    page.evaluate(
      ([src, legs]) => {
        (window as unknown as { __pilot: unknown }).__pilot = (0, eval)(`(${src})`)(legs);
      },
      [createAutopilot.toString(), plan(s)] as const,
    );
  const s0 = await state(page);
  await inject(s0);
  const deadline = Date.now() + timeoutMs;
  let cur: Controls = { up: false, down: false, left: false, right: false };
  let got = s0.got;
  let resets = s0.resets;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(`autopilot timed out: ${JSON.stringify((await state(page)).rover)}`);
    const h = await page.waitForFunction(
      ([c, g, rs]) => {
        const w = window as unknown as { __GAME_STATE__: State; __pilot: { decide(s: State): Controls } };
        const s = w.__GAME_STATE__;
        if (s.mode === 'finished') return { kind: 'done' as const, s };
        if (s.got > g) return { kind: 'collect' as const, s };
        if (s.resets > rs && s.rover.status === 'drive') return { kind: 'reset' as const, s };
        const d = w.__pilot.decide(s);
        if (d.up !== c.up || d.down !== c.down || d.left !== c.left || d.right !== c.right) return { kind: 'input' as const, d, s };
        return false;
      },
      [cur, got, resets] as const,
      { polling: 4, timeout: left },
    );
    const r = (await h.jsonValue()) as Exclude<Awaited<ReturnType<typeof h.jsonValue>>, false>;
    if (r.kind === 'done') {
      await keys.release();
      return r.s;
    }
    if (r.kind === 'reset') {
      // Back at the dock (the bot fell or was zapped under input lag): plan again from here.
      resets = r.s.resets;
      await keys.release();
      cur = { up: false, down: false, left: false, right: false };
      await inject(r.s);
      continue;
    }
    if (r.kind === 'collect') {
      got = r.s.got;
      if (onCollect) {
        await keys.release();
        cur = { up: false, down: false, left: false, right: false };
        await onCollect(r.s);
      }
      continue;
    }
    await keys.set(r.d);
    cur = r.d;
  }
}
