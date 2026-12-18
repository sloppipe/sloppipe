// Shared browser-test helpers (the generic part is the same as the platformer starter's) and the
// in-page bot driver: the bot decides inside the page on every poll (reading only
// __GAME_STATE__), and every resulting key change is a real keyboard event.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Observation } from '../../src/game/PlayScene.ts';
import { createBot } from '../support/bot.ts';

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

/** A standard-mapping gamepad the test can press, installed before the game loads. This emulates
 * the browser's Gamepad API (a test double for the device), not the game. */
export async function installFakeGamepad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pad = {
      id: 'test gamepad (standard)',
      index: 0,
      connected: true,
      mapping: 'standard',
      timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    (window as unknown as { __pad: typeof pad }).__pad = pad;
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] });
  });
}

export async function pad(page: Page, change: { button?: number; pressed?: boolean; axes?: [number, number] }): Promise<void> {
  await page.evaluate((c) => {
    const p = (window as unknown as { __pad: { axes: number[]; buttons: { pressed: boolean; value: number }[] } }).__pad;
    if (c.button !== undefined) {
      p.buttons[c.button]!.pressed = c.pressed ?? true;
      p.buttons[c.button]!.value = c.pressed === false ? 0 : 1;
    }
    if (c.axes) {
      p.axes[0] = c.axes[0];
      p.axes[1] = c.axes[1];
    }
  }, change);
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

export interface BotRun {
  final: State;
  shots: string[];
  choices: number;
  keyChanges: number;
}

/** Play with the bot through the real keyboard until the run ends (summary screen) or `stopWhen`
 * (a page-side predicate over the state) holds. `idleFights`: walk into a fight, then stand still
 * and never throw (a losing player). `shots`: capture names to take once, when the moment comes. */
export async function botPlay(
  page: Page,
  info: TestInfo,
  opts: { idleFights?: boolean; shots?: ('gameplay' | 'choice' | 'boss')[]; stopWhen?: (s: State) => boolean; timeoutMs?: number } = {},
): Promise<BotRun> {
  await page.evaluate((src) => {
    (window as unknown as { __bot: unknown }).__bot = (0, eval)(`(${src})`)();
  }, createBot.toString());
  const deadline = Date.now() + (opts.timeoutMs ?? 240_000);
  const want = new Set(opts.shots ?? []);
  const taken: string[] = [];
  const held = new Set<string>();
  let choices = 0;
  let keyChanges = 0;
  const stopSrc = opts.stopWhen ? opts.stopWhen.toString() : null;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(`bot timed out: ${JSON.stringify((await state(page)).sim?.run ?? null)}`);
    const h = await page.waitForFunction(
      ([heldKeys, wantShots, idle, stop]) => {
        const w = window as unknown as { __GAME_STATE__: State; __bot: { decide(s: unknown): { x: number; y: number; fire: boolean; dash: boolean; choose: number | null } } };
        const s = w.__GAME_STATE__;
        if (!s.ready) return false;
        if (s.screen === 'summary') return { kind: 'done' as const, s };
        // eslint-disable-next-line no-new-func
        if (stop && (new Function(`return (${stop})`)() as (s: State) => boolean)(s)) return { kind: 'done' as const, s };
        const sim = s.sim;
        if (!sim) return false;
        if (s.screen === 'choice' && sim.phase === 'choice') {
          if (wantShots.includes('choice')) return { kind: 'shot' as const, name: 'choice', s };
          return { kind: 'choose' as const, index: w.__bot.decide(sim).choose ?? 0, s };
        }
        if (s.screen !== 'none' || sim.phase !== 'play') return heldKeys.length ? { kind: 'keys' as const, keys: [] as string[], dash: false, s } : false;
        const awake = sim.enemies.filter((e) => e.state !== 'sprout' && e.hp > 0);
        if (wantShots.includes('gameplay') && awake.length >= 2 && sim.room !== sim.floor.start && sim.spores.length + sim.shots.length > 0)
          return { kind: 'shot' as const, name: 'gameplay', s };
        const boss = awake.find((e) => e.boss);
        if (wantShots.includes('boss') && boss && boss.hp < boss.maxHp * 0.85) return { kind: 'shot' as const, name: 'boss', s };
        let d = w.__bot.decide(sim);
        if (idle && (sim.enemies.length > 0 || sim.spores.length > 0)) d = { x: 0, y: 0, fire: false, dash: false, choose: null };
        const keys: string[] = [];
        if (d.x < 0) keys.push('ArrowLeft');
        if (d.x > 0) keys.push('ArrowRight');
        if (d.y < 0) keys.push('ArrowUp');
        if (d.y > 0) keys.push('ArrowDown');
        if (d.fire) keys.push('Space');
        const same = keys.length === heldKeys.length && keys.every((k) => heldKeys.includes(k));
        if (!same || (d.dash && sim.player.dashCd <= 0)) return { kind: 'keys' as const, keys, dash: d.dash, s };
        return false;
      },
      [[...held], [...want], opts.idleFights === true, stopSrc] as const,
      { polling: 4, timeout: left },
    );
    const r = (await h.jsonValue()) as Exclude<Awaited<ReturnType<typeof h.jsonValue>>, false>;
    if (r.kind === 'done') {
      for (const k of held) await page.keyboard.up(k);
      return { final: r.s, shots: taken, choices, keyChanges };
    }
    if (r.kind === 'shot') {
      for (const k of held) await page.keyboard.up(k);
      held.clear();
      want.delete(r.name as 'gameplay');
      await capture(page, info, r.name, r.name === 'choice' ? 'page' : 'canvas');
      taken.push(r.name);
      continue;
    }
    if (r.kind === 'choose') {
      choices++;
      await page.keyboard.press(`Digit${r.index + 1}`);
      await page.waitForFunction(() => (window as unknown as { __GAME_STATE__: State }).__GAME_STATE__.screen !== 'choice', null, { polling: 4, timeout: 10_000 });
      continue;
    }
    for (const k of [...held]) if (!r.keys.includes(k)) (await page.keyboard.up(k), held.delete(k));
    for (const k of r.keys) if (!held.has(k)) (await page.keyboard.down(k), held.add(k));
    if (r.dash) await page.keyboard.press('ShiftLeft');
    keyChanges++;
  }
}
