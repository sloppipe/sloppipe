// Shared browser-test helpers (the generic part is the same as the platformer starter's).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Observation } from '../../src/game/PlayScene.ts';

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


// ---------------------------------------------------------------- rhythm play

/**
 * Presses lanes through Chrome's real input pipeline (CDP Input.dispatch*: keyboard keys, or
 * touches on the lane pads). Each press carries a hardware timestamp, like an OS-stamped key or
 * touch: `stampPerfMs` on the page's performance.now() clock becomes the event's timeStamp. The
 * game judges at event.timeStamp, so the result depends on when the press is stamped, not on how
 * quickly this test process and the CDP pipe deliver it (only that it arrives before the note's
 * miss window closes). Sends are queued without awaiting acks; the session keeps their order.
 */
export interface Presser {
  press(lanes: number[], stampPerfMs: number): Promise<void>;
}

const LANE_KEYS = [
  { code: 'KeyD', key: 'd', vk: 68 },
  { code: 'KeyF', key: 'f', vk: 70 },
  { code: 'KeyJ', key: 'j', vk: 74 },
  { code: 'KeyK', key: 'k', vk: 75 },
];

async function cdpClock(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const origin = await page.evaluate(() => performance.timeOrigin);
  return { cdp, epoch: (perfMs: number) => (origin + perfMs) / 1000 };
}

export async function keyboardPresser(page: Page): Promise<Presser> {
  const { cdp, epoch } = await cdpClock(page);
  return {
    async press(lanes, stampPerfMs) {
      for (const l of lanes) {
        const k = LANE_KEYS[l]!;
        void cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: k.code, key: k.key, windowsVirtualKeyCode: k.vk, timestamp: epoch(stampPerfMs) }).catch(() => {});
      }
      for (const l of lanes) {
        const k = LANE_KEYS[l]!;
        void cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: k.code, key: k.key, windowsVirtualKeyCode: k.vk, timestamp: epoch(stampPerfMs + 40) }).catch(() => {});
      }
    },
  };
}

/** Touches on the centre of each lane pad (measured once); a chord is one touchStart with several points. */
export async function touchPresser(page: Page): Promise<Presser> {
  const { cdp, epoch } = await cdpClock(page);
  const centres: { x: number; y: number }[] = [];
  for (let l = 0; l < 4; l++) {
    const b = (await page.locator(`#pads [data-lane="${l}"]`).boundingBox())!;
    centres.push({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  }
  return {
    async press(lanes, stampPerfMs) {
      const pts = lanes.map((l) => ({ ...centres[l]!, id: l + 1, radiusX: 6, radiusY: 6, force: 1 }));
      void cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts, timestamp: epoch(stampPerfMs) }).catch(() => {});
      void cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: epoch(stampPerfMs + 40) }).catch(() => {});
    },
  };
}

export interface PlayLog {
  /** Judged (press - note) deltas in ms, in press order, as the game reported them. */
  deltas: number[];
  pressed: number[];
  /** Notes not pressed because the test itself fell too far behind to deliver the press in time. */
  lateSkipped: number[];
  /** Delivery lag (ms after the stamp) the game measured for each judged press. */
  lags: number[];
  leadMs: number;
  captured: boolean;
  last: State;
}

/**
 * Play the current run's chart with real input. For each note (chords together) wait, inside the
 * page, until the game's own judged song clock (audio clock minus offset) reaches the note time
 * minus a small lead, then press. The lead adapts from the deltas the game reports, so delivery
 * latency is measured rather than assumed. No wall-clock sleeps decide when to press.
 */
export async function playChart(
  page: Page,
  presser: Presser,
  opts: { skip?: number[]; untilIndex?: number; leadMs?: number; onGap?: (s: State) => Promise<void>; timeoutMs?: number } = {},
): Promise<PlayLog> {
  const s0 = await waitFor(page, (s) => s.mode === 'playing', null);
  const runId = s0.runId;
  const notes = s0.chart.notes;
  const skip = new Set(opts.skip ?? []);
  const groups: { ms: number; idx: number[] }[] = [];
  notes.forEach(([, ms], i) => {
    const g = groups.at(-1);
    if (g && Math.abs(g.ms - ms) < 0.5) g.idx.push(i);
    else groups.push({ ms, idx: [i] });
  });
  // `lead`: how far ahead of a note the press is sent, learned from the delivery lag the game
  // reports, so presses arrive around their stamped moment and well before the miss window closes.
  let lead = opts.leadMs ?? 60;
  const log: PlayLog = { deltas: [], pressed: [], lateSkipped: [], lags: [], leadMs: lead, captured: false, last: s0 };
  let pending: number[] = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    if (opts.untilIndex !== undefined && g.idx[0]! > opts.untilIndex) break;
    const want = g.idx.filter((i) => !skip.has(i));
    if (want.length === 0) continue;
    const s = await waitFor(
      page,
      (st, a) => st.runId !== a.runId || st.mode === 'results' || (st.mode === 'playing' && st.judgedMs !== null && st.judgedMs >= a.t),
      { runId, t: g.ms - lead },
      opts.timeoutMs ?? 30_000,
    );
    log.last = s;
    if (process.env.RHYTHM_TRACE) console.log('note', g.idx.join('+'), 'at', g.ms.toFixed(0), 'judged', s.judgedMs, 'lead', lead.toFixed(1), 'strays', s.strays, 'last', JSON.stringify(s.lastHit));
    if (s.runId !== runId || s.mode === 'results') break;
    // Learn from what the game judged for the previous press (its reported delta).
    for (const i of pending) {
      if (s.lastHit && s.lastHit.index === i) {
        log.deltas.push(s.lastHit.deltaMs);
        if (s.inputLagMs !== null) {
          log.lags.push(s.inputLagMs);
          lead = Math.max(20, Math.min(250, lead + 0.5 * (s.inputLagMs - 15)));
        }
      }
    }
    if (s.judgedMs !== null && s.judgedMs > g.ms + s.windows.missMs - 30) {
      // The harness is late (host stall): the press could not arrive before the note expires.
      log.lateSkipped.push(...want);
      continue;
    }
    // The moment the song clock reaches the note, on the page's performance.now() clock.
    const stamp = s.songPerfMs! + (g.ms + s.offsetMs - s.songMs!);
    await presser.press(want.map((i) => notes[i]![0]), stamp);
    pending = want;
    log.pressed.push(...want);
    const next = groups[gi + 1];
    if (opts.onGap && next && next.ms - g.ms >= 900 && !log.captured) {
      const after = await waitFor(page, (st, a) => st.results.length > a && st.results[a] !== '.', want.at(-1)!, 5_000);
      if (after.judgedMs !== null && after.judgedMs > after.chart.lengthMs * 0.4) {
        log.captured = true;
        await opts.onGap(after);
      }
    }
  }
  log.leadMs = lead;
  return log;
}

/**
 * Warm-up: play the opening notes to learn this host's input delivery lag. If the lag is beyond
 * the miss window, presses land as strays, nothing is learned and the run can fail; then retry
 * with a longer lead (up to 250 ms) until the opening goes through. Leaves the run in progress
 * (mode 'playing') and returns the learned lead. `retry` must start a fresh run from 'results'.
 */
export async function warmUp(page: Page, presser: Presser, retry: () => Promise<void>, untilIndex = 7): Promise<{ leadMs: number; attempts: number }> {
  let lead = 60;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const log = await playChart(page, presser, { untilIndex, leadMs: lead });
    // Let the last warm-up press be judged before deciding.
    const s = await waitFor(page, (st, a) => st.mode !== 'playing' || (st.judgedMs ?? 0) >= a, (log.last.chart.notes[untilIndex]?.[1] ?? 0) + log.last.windows.missMs, 15_000);
    const hits = [...s.results.slice(0, untilIndex + 1)].filter((r) => r === 'P' || r === 'G').length;
    if (s.mode === 'playing' && hits >= 2) return { leadMs: log.leadMs, attempts: attempt };
    lead = Math.min(250, Math.max(log.leadMs, lead) + 110);
    if (s.mode === 'playing') {
      await page.keyboard.press('KeyP');
      await waitFor(page, (st) => st.mode === 'paused', null);
      await page.keyboard.press('KeyQ');
      await waitFor(page, (st) => st.mode === 'title', null);
      await page.keyboard.press('Enter');
      await waitFor(page, (st, r) => st.mode === 'playing' && st.runId === r + 1, s.runId);
    } else {
      await waitFor(page, (st) => st.mode === 'results', null);
      await retry();
      await waitFor(page, (st, r) => st.mode === 'playing' && st.runId === r + 1, s.runId);
    }
  }
  throw new Error('warm-up never hit the opening notes, even with a 250 ms lead (host input lag too high)');
}

/** Element boxes must be inside the viewport (and optionally not overlap another box). */
export async function box(page: Page, sel: string) {
  const b = await page.locator(sel).first().boundingBox();
  expect(b, `${sel} is laid out`).not.toBeNull();
  return b!;
}

export function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
}
