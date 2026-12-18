// The installable build, proven in Chromium (shared by every phaser starter, byte for byte; the
// game's own part is the `probe` in pwa.json). Each case runs the production dist/ on a small
// server inside this test, so the test can take it down, change it and serve it again.
//
//   secure context  http://127.0.0.1 (a secure context): the worker installs and controls the page,
//                   the manifest and icons pass Chromium's own checks, the game reloads and plays
//                   offline, and a changed build at the same URL offers a reload that keeps saves.
//   Studio frame    iframe sandbox="allow-scripts allow-pointer-lock" with the Studio's CSP: plays,
//                   registers nothing, says nothing.
//   LAN http://     a private IP over plain http (not a secure context): plays, no worker, no
//                   manifest, says nothing.
//   file://         dist/index.html opened from disk where the browser allows file modules:
//                   plays, no worker, says nothing.
import { cpSync, createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { chromium, expect, test, type Frame, type Page } from '@playwright/test';
import { ICONS, MANIFEST_FILE, SW_FILE, type PwaConfig, listFiles, writeServiceWorker } from '../../tools/pwa.ts';

const cfg = JSON.parse(readFileSync('pwa.json', 'utf8')) as PwaConfig;
const DIST = resolve('dist');
const CAPTURES = process.env.CAPTURE_DIR ?? join(process.env.E2E_OUT ?? 'test-results', 'captures');
const LAN = 'http://192.168.0.2/';
const SENTINEL = ['gametime-pwa-test', 'kept across the update'] as const;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

/** The Studio's play headers (sloppipe/src/server/studio/play.ts), scoped to /play/. */
function studioHeaders(origin: string): Record<string, string> {
  const own = `${origin}/play/`;
  return {
    'content-security-policy': [
      "default-src 'none'",
      `script-src ${own} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:`,
      `style-src ${own} 'unsafe-inline'`,
      `img-src ${own} data: blob:`,
      `media-src ${own} data: blob:`,
      `font-src ${own} data:`,
      `connect-src ${own} data: blob:`,
      `worker-src ${own} blob:`,
      "frame-src 'none'",
      "manifest-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
      'sandbox allow-scripts allow-pointer-lock',
    ].join('; '),
    'access-control-allow-origin': '*',
    'x-content-type-options': 'nosniff',
  };
}

interface Site {
  url: string;
  root: string;
  down: boolean;
  close(): Promise<void>;
}

/** Static server on 127.0.0.1. Also answers proxy-style requests (absolute URLs), which is how
 * the LAN case reaches it. `down` drops every connection; `root` can be swapped live. */
async function site(root: string): Promise<Site> {
  const s = { root, down: false } as Site;
  const server = createServer((req, res) => {
    if (s.down) {
      req.socket.destroy();
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const headers: Record<string, string> = { 'cache-control': 'no-store' };
    if (path === '/studio/') {
      res.writeHead(200, { ...headers, 'content-type': TYPES['.html']! });
      res.end('<!doctype html><title>Studio</title><iframe sandbox="allow-scripts allow-pointer-lock" src="/play/" style="width:960px;height:600px;border:0"></iframe>');
      return;
    }
    if (path.startsWith('/play/')) {
      path = path.slice('/play'.length);
      Object.assign(headers, studioHeaders(`http://${req.headers.host}`));
    }
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(s.root, path));
    let size = -1;
    try {
      if (file.startsWith(s.root + sep) && statSync(file).isFile()) size = statSync(file).size;
    } catch {
      size = -1;
    }
    if (size < 0) {
      res.writeHead(404, headers).end('not found');
      return;
    }
    res.writeHead(200, { ...headers, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': String(size) });
    createReadStream(file).pipe(res);
  });
  const sockets = new Set<import('node:net').Socket>();
  server.on('connection', (c) => {
    sockets.add(c);
    c.on('close', () => sockets.delete(c));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  s.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  s.close = () =>
    new Promise<void>((ok) => {
      for (const c of sockets) c.destroy();
      server.close(() => ok());
    });
  return s;
}

/** Everything the page (and its frames) says on the console, plus page errors. */
function listen(page: Page) {
  const said: string[] = [];
  page.on('console', (m) => {
    // Software WebGL's own performance notes ("GL Driver Message ... GPU stall") are the test
    // machine talking, not the page.
    if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message/.test(m.text())) said.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => said.push(`pageerror: ${e.message}`));
  return { said, assertQuiet: () => expect(said, 'console errors or warnings').toEqual([]) };
}

type Target = Page | Frame;

async function probe(t: Target, which: 'ready' | 'playing'): Promise<void> {
  await t.waitForFunction(
    (src) => {
      const s = (window as unknown as { __GAME_STATE__?: { ready?: boolean } }).__GAME_STATE__;
      // eslint-disable-next-line no-new-func
      return !!s && s.ready !== false && (new Function('s', `return (${src});`) as (s: unknown) => boolean)(s);
    },
    cfg.probe[which],
    { timeout: 20_000, polling: 50 },
  );
}

/** Boot to the title, start a game with the probe's own input, see it playing. */
async function plays(t: Target): Promise<void> {
  await probe(t, 'ready');
  const start = cfg.probe.start;
  // In a frame, a player first clicks into it (that gives it focus); keys then reach the game.
  if ('key' in start && 'parentFrame' in t) await t.click('body', { position: { x: 2, y: 2 } });
  if ('key' in start) await t.press('body', start.key);
  else await t.click(start.click);
  await probe(t, 'playing');
}

const pwaState = (t: Target) => t.evaluate(() => (window as unknown as { __GAME_PWA__: { state: string; reason: string; update: boolean } }).__GAME_PWA__);

test.describe('installable web build @desktop', () => {
  test('secure context: the worker controls the page, manifest and icons pass, offline reload plays, an update keeps the save', async ({ browser }) => {
    test.setTimeout(150_000);
    const srv = await site(DIST);
    const v2 = mkdtempSync(join(tmpdir(), 'pwa-v2-'));
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      const page = await ctx.newPage();
      const log = listen(page);
      await page.goto(srv.url);
      await probe(page, 'ready');
      expect(await page.evaluate(() => window.isSecureContext)).toBe(true);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 30_000 });
      expect(await pwaState(page)).toMatchObject({ state: 'controlled', reason: '', update: false });

      // The precache holds exactly this build's files, under one cache named for this scope.
      const files = listFiles(DIST);
      const caches1 = await page.evaluate(async () => {
        const names = (await caches.keys()).filter((n) => n.startsWith('gametime-pwa '));
        const out: Record<string, number> = {};
        for (const n of names) out[n] = (await (await caches.open(n)).keys()).length;
        return out;
      });
      expect(Object.keys(caches1)).toHaveLength(1);
      expect(Object.values(caches1)[0]).toBe(files.length);
      const sw = readFileSync(join(DIST, SW_FILE), 'utf8');
      expect(Object.keys(caches1)[0]).toContain(JSON.parse(/const VERSION = ("[0-9a-f]+")/.exec(sw)![1]!) as string);

      // Chromium's own checks: manifest parses without errors, installability errors (if reported).
      const cdp = await ctx.newCDPSession(page);
      const man = (await cdp.send('Page.getAppManifest')) as { url: string; errors: { message: string }[]; data?: string };
      expect(man.url.endsWith(MANIFEST_FILE)).toBe(true);
      expect(man.errors).toEqual([]);
      const data = JSON.parse(man.data ?? '{}') as { display?: string; start_url?: string; icons?: { src: string; sizes: string; purpose?: string }[] };
      expect(data.display).toBe('standalone');
      const inst = (await cdp.send('Page.getInstallabilityErrors')) as { installabilityErrors: { errorId: string }[] };
      expect(inst.installabilityErrors.map((e) => e.errorId)).toEqual([]);
      // Every icon loads and decodes at its declared size.
      const declared = [...(data.icons ?? []).map((i) => ({ src: i.src, sizes: i.sizes })), { src: 'icons/apple-touch-icon.png', sizes: '180x180' }];
      expect(declared.length).toBe(ICONS.length);
      const sizes = await page.evaluate(async (list) => {
        const out: string[] = [];
        for (const i of list) {
          const res = await fetch(i.src);
          const bmp = await createImageBitmap(await res.blob());
          out.push(`${bmp.width}x${bmp.height}`);
        }
        return out;
      }, declared);
      expect(sizes).toEqual(declared.map((i) => i.sizes));

      // Play, keep something in storage, then lose the network entirely and reload.
      await plays(page);
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), SENTINEL);
      const before = await page.evaluate(() => Object.keys(localStorage).sort());
      srv.down = true;
      await ctx.setOffline(true);
      const offline = await page.reload();
      expect(offline?.fromServiceWorker(), 'the offline reload came from the service worker').toBe(true);
      await plays(page);

      // Back online with a changed build at the same URL: the old one keeps running, a quiet bar
      // offers the new one, and only the player's tap reloads.
      cpSync(DIST, v2, { recursive: true });
      const html = join(v2, 'index.html');
      writeFileSync(html, readFileSync(html, 'utf8').replace('</head>', '<meta name="gametime-test-build" content="2">\n  </head>'));
      const v2version = writeServiceWorker(v2);
      srv.root = v2;
      srv.down = false;
      await ctx.setOffline(false);
      await page.reload();
      await probe(page, 'ready');
      await expect(page.locator('[data-pwa="update"]')).toBeVisible({ timeout: 30_000 });
      expect(await page.locator('meta[name="gametime-test-build"]').count()).toBe(0);
      expect(await pwaState(page)).toMatchObject({ update: true });
      mkdirSync(CAPTURES, { recursive: true });
      await page.screenshot({ path: join(CAPTURES, 'pwa-update-prompt.png') });
      await page.click('[data-pwa="reload"]');
      await page.waitForFunction(() => document.querySelector('meta[name="gametime-test-build"]') !== null, null, { timeout: 30_000 });
      await probe(page, 'ready');
      const caches2 = await page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith('gametime-pwa ')));
      expect(caches2).toHaveLength(1);
      expect(caches2[0]).toContain(v2version);
      expect(await page.evaluate(([k]) => localStorage.getItem(k), SENTINEL)).toBe(SENTINEL[1]);
      const after = await page.evaluate(() => Object.keys(localStorage));
      for (const k of before) expect(after, `storage key ${k} survives the update`).toContain(k);
      await expect(page.locator('[data-pwa="update"]')).toHaveCount(0);
      await plays(page);
      log.assertQuiet();
    } finally {
      await ctx.close();
      await srv.close();
      rmSync(v2, { recursive: true, force: true });
    }
  });

  test('Studio play frame (sandboxed, no same-origin): plays, registers nothing, says nothing', async ({ browser }) => {
    test.setTimeout(90_000);
    const srv = await site(DIST);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      const page = await ctx.newPage();
      const log = listen(page);
      await page.goto(`${srv.url}studio/`);
      const frame = await (await page.waitForSelector('iframe')).contentFrame();
      expect(frame).not.toBeNull();
      await plays(frame!);
      expect(await frame!.evaluate(() => window.origin)).toBe('null');
      expect(await pwaState(frame!)).toMatchObject({ state: 'off', reason: 'sandboxed' });
      await page.waitForTimeout(1500);
      expect(ctx.serviceWorkers()).toHaveLength(0);
      expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
      expect(await frame!.locator('[data-pwa="update"]').count()).toBe(0);
      log.assertQuiet();
    } finally {
      await ctx.close();
      await srv.close();
    }
  });

  test('plain http on a LAN address (not a secure context): plays, no worker, no manifest, says nothing', async ({ browser }) => {
    test.setTimeout(90_000);
    const srv = await site(DIST);
    // The browser reaches the private address through the test server as its proxy, so nothing
    // listens beyond loopback.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, proxy: { server: srv.url.replace(/\/$/, ''), bypass: '' } });
    try {
      const page = await ctx.newPage();
      const log = listen(page);
      await page.goto(LAN);
      await plays(page);
      expect(await page.evaluate(() => ({ secure: window.isSecureContext, sw: 'serviceWorker' in navigator, manifest: !!document.querySelector('link[rel="manifest"]') }))).toEqual({
        secure: false,
        sw: false,
        manifest: false,
      });
      expect(await pwaState(page)).toMatchObject({ state: 'off', reason: 'insecure' });
      await page.waitForTimeout(1500);
      expect(ctx.serviceWorkers()).toHaveLength(0);
      log.assertQuiet();
    } finally {
      await ctx.close();
      await srv.close();
    }
  });

  test('file:// (where the browser allows file modules): plays, no worker, says nothing', async () => {
    test.setTimeout(90_000);
    // Chromium refuses ES modules from file:// by default (the game says so in its README); a
    // browser or wrapper that allows them is the case the installable layer must stay quiet in.
    const b = await chromium.launch({ args: ['--allow-file-access-from-files'] });
    try {
      const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
      const log = listen(page);
      await page.goto(`file://${join(DIST, 'index.html')}`);
      await plays(page);
      expect(await pwaState(page)).toMatchObject({ state: 'off', reason: 'protocol' });
      expect(await page.locator('link[rel="manifest"]').count()).toBe(0);
      await page.waitForTimeout(1000);
      log.assertQuiet();
    } finally {
      await b.close();
    }
  });
});
