// Installable web build (PWA), shared by every phaser starter: the same file in each, byte for byte.
// The game's own part is `pwa.json` (names, colours, orientation, the icon drawing, a test probe).
//
// At build time this plugin
//   - draws the icons from pwa.json (192, 512, maskable 512, apple-touch-icon 180) with a small
//     software rasteriser and PNG encoder (pure code, so rebuilds are byte-identical),
//   - writes manifest.webmanifest (start URL and scope "./", so any folder or sub-path works),
//   - adds the icon and app meta tags to index.html (the manifest link is added at run time by
//     src/pwa.ts, only where it can work: a sandboxed frame's CSP would otherwise log a refusal),
//   - after the bundle is written, lists every file in dist/ with its sha256 and writes sw.js.
//     The cache name is derived from those hashes: no clock, no randomness.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import type { Plugin } from 'vite';

export type Shape =
  | { circle: [number, number, number]; fill: string }
  | { ellipse: [number, number, number, number]; fill: string }
  | { rect: [number, number, number, number] | [number, number, number, number, number]; fill: string }
  | { poly: [number, number][]; fill: string }
  | { ring: [number, number, number, number]; fill: string }
  | { glow: [number, number, number]; fill: string };

export interface PwaConfig {
  name: string;
  short_name: string;
  description: string;
  theme_color: string;
  background_color: string;
  orientation?: 'any' | 'portrait' | 'landscape';
  /** Drawn on a 100x100 board; keep the subject inside a circle of radius ~38 around (50, 50). */
  icon: { background: [string, string]; shapes: Shape[] };
  /** For the browser test only (never shipped): JS predicates over __GAME_STATE__ as `s`. */
  probe: { ready: string; start: { key: string } | { click: string }; playing: string };
}

export const SW_FILE = 'sw.js';
export const MANIFEST_FILE = 'manifest.webmanifest';
export const ICONS = [
  { file: 'icons/icon-192.png', size: 192, kind: 'any' },
  { file: 'icons/icon-512.png', size: 512, kind: 'any' },
  { file: 'icons/icon-maskable-512.png', size: 512, kind: 'maskable' },
  { file: 'icons/apple-touch-icon.png', size: 180, kind: 'apple' },
] as const;

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const SHAPES = ['circle', 'ellipse', 'rect', 'poly', 'ring', 'glow'] as const;

/** Every problem with a pwa.json, so the build can list them all. */
export function checkConfig(raw: unknown): string[] {
  const p: string[] = [];
  const c = (raw ?? {}) as Record<string, unknown>;
  for (const k of ['name', 'short_name', 'description'] as const)
    if (typeof c[k] !== 'string' || !(c[k] as string).trim()) p.push(`${k} must be a non-empty string`);
  if (typeof c.short_name === 'string' && c.short_name.length > 12) p.push('short_name must be 12 characters or fewer (home screen label)');
  for (const k of ['theme_color', 'background_color'] as const)
    if (typeof c[k] !== 'string' || !/^#[0-9a-f]{6}$/i.test(c[k] as string)) p.push(`${k} must be #rrggbb`);
  if (c.orientation !== undefined && !['any', 'portrait', 'landscape'].includes(c.orientation as string)) p.push('orientation must be any, portrait or landscape');
  const icon = c.icon as Record<string, unknown> | undefined;
  const bg = icon?.background;
  if (!Array.isArray(bg) || bg.length !== 2 || !bg.every((x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)))
    p.push('icon.background must be two #rrggbb colours (top, bottom)');
  const shapes = icon?.shapes;
  if (!Array.isArray(shapes) || shapes.length === 0) p.push('icon.shapes must be a non-empty list');
  else
    shapes.forEach((s: unknown, i: number) => {
      const o = (s ?? {}) as Record<string, unknown>;
      const kinds = SHAPES.filter((k) => k in o);
      const kind = kinds[0];
      if (kinds.length !== 1 || !kind) {
        p.push(`icon.shapes[${i}] needs exactly one of ${SHAPES.join(', ')}`);
        return;
      }
      const v = o[kind];
      const nums = (xs: unknown, n: number[]) => Array.isArray(xs) && n.includes(xs.length) && xs.every((x) => typeof x === 'number' && Number.isFinite(x));
      const ok =
        kind === 'poly'
          ? Array.isArray(v) && v.length >= 3 && v.every((pt) => nums(pt, [2]))
          : nums(v, kind === 'rect' ? [4, 5] : kind === 'circle' || kind === 'glow' ? [3] : [4]);
      if (!ok) p.push(`icon.shapes[${i}].${kind} has the wrong numbers`);
      if (typeof o.fill !== 'string' || !HEX.test(o.fill)) p.push(`icon.shapes[${i}].fill must be #rrggbb or #rrggbbaa`);
    });
  const probe = c.probe as Record<string, unknown> | undefined;
  if (!probe || typeof probe.ready !== 'string' || typeof probe.playing !== 'string' || !probe.start || typeof probe.start !== 'object')
    p.push('probe needs ready, start and playing');
  return p;
}

// ------------------------------------------------------------------ icons

type Rgba = [number, number, number, number];

function rgba(hex: string): Rgba {
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  return [n(1), n(3), n(5), hex.length === 9 ? n(7) / 255 : 1];
}

/** Inside test for one shape, in board units. */
function inside(s: Shape, x: number, y: number): boolean {
  if ('circle' in s) {
    const [cx, cy, r] = s.circle;
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  }
  if ('ring' in s) {
    const [cx, cy, r, w] = s.ring;
    const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
    return d <= r && d >= r - w;
  }
  if ('ellipse' in s) {
    const [cx, cy, rx, ry] = s.ellipse;
    return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  }
  if ('rect' in s) {
    const [rx, ry, w, h] = s.rect;
    const rr = (s.rect as number[])[4] ?? 0;
    if (x < rx || y < ry || x > rx + w || y > ry + h) return false;
    const qx = Math.max(rx + rr - x, 0, x - (rx + w - rr));
    const qy = Math.max(ry + rr - y, 0, y - (ry + h - rr));
    return qx * qx + qy * qy <= rr * rr;
  }
  if ('poly' in s) {
    let c = false;
    const pts = s.poly;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]!;
      const [xj, yj] = pts[j]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  return false;
}

function bounds(s: Shape): [number, number, number, number] {
  if ('circle' in s) return [s.circle[0] - s.circle[2], s.circle[1] - s.circle[2], s.circle[0] + s.circle[2], s.circle[1] + s.circle[2]];
  if ('glow' in s) return [s.glow[0] - s.glow[2], s.glow[1] - s.glow[2], s.glow[0] + s.glow[2], s.glow[1] + s.glow[2]];
  if ('ring' in s) return [s.ring[0] - s.ring[2], s.ring[1] - s.ring[2], s.ring[0] + s.ring[2], s.ring[1] + s.ring[2]];
  if ('ellipse' in s) return [s.ellipse[0] - s.ellipse[2], s.ellipse[1] - s.ellipse[3], s.ellipse[0] + s.ellipse[2], s.ellipse[1] + s.ellipse[3]];
  if ('rect' in s) return [s.rect[0], s.rect[1], s.rect[0] + s.rect[2], s.rect[1] + s.rect[3]];
  const xs = s.poly.map((p) => p[0]);
  const ys = s.poly.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Draw one icon: RGBA bytes, size x size, 4x4 supersampled edges. */
export function drawIcon(icon: PwaConfig['icon'], size: number, kind: 'any' | 'maskable' | 'apple'): Uint8Array {
  const px = new Float64Array(size * size * 4); // premultiplied colour, alpha 0..255
  const unit = size / 100;
  // "any" sits on a rounded tile with clear corners; maskable and apple fill the square (the
  // platform cuts its own shape), with the subject shrunk into the safe zone.
  const scale = kind === 'any' ? 1 : kind === 'maskable' ? 0.78 : 0.9;
  const tile: Shape = { rect: [0, 0, 100, 100, kind === 'any' ? 20 : 0], fill: '#000000' };
  const top = rgba(icon.background[0]);
  const bottom = rgba(icon.background[1]);
  const SS = 4;
  const cover = (s: Shape, x: number, y: number, map: (u: number, v: number) => [number, number]) => {
    let n = 0;
    for (let j = 0; j < SS; j++)
      for (let i = 0; i < SS; i++) {
        const [u, v] = map((x + (i + 0.5) / SS) / unit, (y + (j + 0.5) / SS) / unit);
        if (inside(s, u, v)) n++;
      }
    return n / (SS * SS);
  };
  const over = (o: number, c: Rgba, a: number) => {
    const al = c[3] * a;
    if (al <= 0) return;
    px[o] = c[0] * al + px[o]! * (1 - al);
    px[o + 1] = c[1] * al + px[o + 1]! * (1 - al);
    px[o + 2] = c[2] * al + px[o + 2]! * (1 - al);
    px[o + 3] = 255 * al + px[o + 3]! * (1 - al);
  };
  const ident = (u: number, v: number): [number, number] => [u, v];
  const toBoard = (u: number, v: number): [number, number] => [50 + (u - 50) / scale, 50 + (v - 50) / scale];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const t = (y + 0.5) / size;
      const bg: Rgba = [top[0] + (bottom[0] - top[0]) * t, top[1] + (bottom[1] - top[1]) * t, top[2] + (bottom[2] - top[2]) * t, 1];
      over((y * size + x) * 4, bg, cover(tile, x, y, ident));
    }
  for (const s of icon.shapes) {
    const c = rgba(s.fill);
    const [x0, y0, x1, y1] = bounds(s);
    const sx0 = Math.max(0, Math.floor((50 + (x0 - 50) * scale) * unit) - 1);
    const sy0 = Math.max(0, Math.floor((50 + (y0 - 50) * scale) * unit) - 1);
    const sx1 = Math.min(size - 1, Math.ceil((50 + (x1 - 50) * scale) * unit) + 1);
    const sy1 = Math.min(size - 1, Math.ceil((50 + (y1 - 50) * scale) * unit) + 1);
    for (let y = sy0; y <= sy1; y++)
      for (let x = sx0; x <= sx1; x++) {
        const o = (y * size + x) * 4;
        let a: number;
        if ('glow' in s) {
          const [u, v] = toBoard((x + 0.5) / unit, (y + 0.5) / unit);
          const d = Math.sqrt((u - s.glow[0]) ** 2 + (v - s.glow[1]) ** 2) / s.glow[2];
          a = d >= 1 ? 0 : (1 - d) * (1 - d);
        } else a = cover(s, x, y, toBoard);
        // Shapes never paint outside the tile (the rounded corners of "any" stay clear).
        if (px[o + 3]! < 255) a *= px[o + 3]! / 255;
        over(o, c, a);
      }
  }
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = px[i * 4 + 3]!;
    out[i * 4 + 3] = Math.round(a);
    for (let k = 0; k < 3; k++) out[i * 4 + k] = a > 0 ? Math.min(255, Math.round((px[i * 4 + k]! * 255) / a)) : 0;
  }
  return out;
}

/** 8-bit PNG (RGB when opaque, else RGBA), no filters, zlib level 9: same pixels, same bytes. */
export function encodePng(pixels: Uint8Array, size: number, opaque: boolean): Buffer {
  const ch = opaque ? 3 : 4;
  const stride = size * ch + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      for (let k = 0; k < ch; k++) raw[y * stride + 1 + x * ch + k] = pixels[(y * size + x) * 4 + k]!;
  const chunk = (type: string, body: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(tb) >>> 0);
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = opaque ? 2 : 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function manifest(c: PwaConfig): string {
  const m: Record<string, unknown> = {
    id: './',
    name: c.name,
    short_name: c.short_name,
    description: c.description,
    start_url: './',
    scope: './',
    display: 'standalone',
    ...(c.orientation && c.orientation !== 'any' ? { orientation: c.orientation } : {}),
    background_color: c.background_color,
    theme_color: c.theme_color,
    icons: ICONS.filter((i) => i.kind !== 'apple').map((i) => ({ src: i.file, sizes: `${i.size}x${i.size}`, type: 'image/png', purpose: i.kind })),
  };
  return `${JSON.stringify(m, null, 2)}\n`;
}

// ------------------------------------------------------------------ service worker

/** Every file under dir except sw.js, sorted by path, with its sha256. */
export function listFiles(dir: string): [string, string][] {
  const out: [string, string][] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else {
        const r = relative(dir, p).split(sep).join('/');
        if (r !== SW_FILE) out.push([r, createHash('sha256').update(readFileSync(p)).digest('hex')]);
      }
    }
  };
  walk(dir);
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The build version: sha256 over the "path sha256\n" lines, first 16 hex (the kit recomputes it). */
export function buildVersion(files: [string, string][]): string {
  return createHash('sha256')
    .update(files.map(([p, h]) => `${p} ${h}\n`).join(''))
    .digest('hex')
    .slice(0, 16);
}

/** Write dir/sw.js for the files now in dir. Returns the version. */
export function writeServiceWorker(dir: string): string {
  const files = listFiles(dir);
  const version = buildVersion(files);
  writeFileSync(join(dir, SW_FILE), serviceWorkerSource(version, files));
  return version;
}

export function serviceWorkerSource(version: string, files: [string, string][]): string {
  return `// Generated by tools/pwa.ts at build time: precaches this build and serves it offline.
const VERSION = ${JSON.stringify(version)};
const FILES = ${JSON.stringify(files)};
${SW_BODY}`;
}

// Plain JS that runs in the service worker. Scope-relative throughout, so the same build works at
// any path; caches are named per scope, so two games under one origin never touch each other.
const SW_BODY = `const SCOPE = self.registration.scope;
const PREFIX = 'gametime-pwa ' + SCOPE + ' ';
const CACHE = PREFIX + VERSION;
const PATHS = new Set(FILES.map((f) => f[0]));
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const [path, sha] of FILES) {
      const res = await fetch(new Request(SCOPE + path, { cache: 'reload' }));
      if (!res.ok) throw new Error('precache ' + path + ': HTTP ' + res.status);
      // A half-deployed server can serve an old file under a new name: refuse the whole version.
      const got = hex(await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer()));
      if (got !== sha) throw new Error('precache ' + path + ': content does not match this build');
      await cache.put(SCOPE + path, res);
    }
    // First install takes over at once; an update waits until the player chooses to reload.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'gametime-pwa:activate') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  let path = decodeURIComponent(new URL(req.url).pathname.slice(new URL(SCOPE).pathname.length));
  if (path === '') path = 'index.html';
  if (!PATHS.has(path)) {
    if (req.mode !== 'navigate') return;
    path = 'index.html';
  }
  event.respondWith((async () => {
    const hit = await (await caches.open(CACHE)).match(SCOPE + path);
    return hit || fetch(req);
  })());
});
`;

// ------------------------------------------------------------------ vite plugin

export function readConfig(root: string): PwaConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(root, 'pwa.json'), 'utf8'));
  } catch (e) {
    throw new Error(`pwa.json: not valid JSON (${(e as Error).message})`);
  }
  const problems = checkConfig(raw);
  if (problems.length) throw new Error(`pwa.json:\n  ${problems.join('\n  ')}`);
  return raw as PwaConfig;
}

export function pwa(): Plugin {
  let outDir = 'dist';
  let cfg: PwaConfig | null = null;
  const config = (): PwaConfig => {
    if (!cfg) throw new Error('pwa.json not read');
    return cfg;
  };
  return {
    name: 'gametime-pwa',
    apply: 'build',
    configResolved(c) {
      outDir = join(c.root, c.build.outDir);
      cfg = readConfig(c.root);
    },
    transformIndexHtml() {
      const c = config();
      return [
        { tag: 'meta', attrs: { name: 'description', content: c.description }, injectTo: 'head' },
        { tag: 'link', attrs: { rel: 'icon', type: 'image/png', sizes: '192x192', href: './icons/icon-192.png' }, injectTo: 'head' },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', sizes: '180x180', href: './icons/apple-touch-icon.png' }, injectTo: 'head' },
        { tag: 'meta', attrs: { name: 'mobile-web-app-capable', content: 'yes' }, injectTo: 'head' },
        { tag: 'meta', attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' }, injectTo: 'head' },
        { tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: c.short_name }, injectTo: 'head' },
      ];
    },
    generateBundle() {
      const c = config();
      for (const i of ICONS)
        this.emitFile({ type: 'asset', fileName: i.file, source: encodePng(drawIcon(c.icon, i.size, i.kind), i.size, i.kind !== 'any') });
      this.emitFile({ type: 'asset', fileName: MANIFEST_FILE, source: manifest(c) });
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        writeServiceWorker(outDir);
      },
    },
  };
}
