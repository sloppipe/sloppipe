// Route planning over the island (grid Dijkstra + line-of-sight smoothing). Used at build time to
// prove every sprocket is reachable without crossing a zapper sweep, and by the tests' autopilot.

import { blocked, bounds, inSweep, onGround, type Island } from './island.ts';
import { PICKUP_RADIUS, ROVER } from './tuning.ts';

export const CELL = 0.5;
/** Extra clearance the planner keeps from edges, rocks and zapper sweeps. */
export const SAFETY = { edge: ROVER.radius + 0.25, solid: ROVER.radius + 0.35, sweep: ROVER.radius + 0.35 };

export type Point = [number, number];
export interface Leg {
  sprocket: number;
  points: Point[];
  /** Per segment: passes close to an edge (bridges, rims), so a driver should slow down. */
  slow: boolean[];
  length: number;
}

/** Extra margin beyond SAFETY.edge under which a segment counts as close to an edge. */
export const CAUTION = 0.9;

function cautious(island: Island, a: Point, b: Point): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    if (!onGround(island, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, SAFETY.edge + CAUTION)) return true;
  }
  return false;
}

export function safe(island: Island, x: number, z: number): boolean {
  return onGround(island, x, z, SAFETY.edge) && !blocked(island, x, z, SAFETY.solid) && !inSweep(island, x, z, SAFETY.sweep);
}

interface Grid {
  x0: number;
  z0: number;
  w: number;
  h: number;
  ok: Uint8Array;
}

function grid(island: Island): Grid {
  const b = bounds(island);
  const x0 = Math.floor(b.minX / CELL) * CELL;
  const z0 = Math.floor(b.minZ / CELL) * CELL;
  const w = Math.ceil((b.maxX - x0) / CELL) + 1;
  const h = Math.ceil((b.maxZ - z0) / CELL) + 1;
  const ok = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) ok[j * w + i] = safe(island, x0 + i * CELL, z0 + j * CELL) ? 1 : 0;
  return { x0, z0, w, h, ok };
}

const SQ2 = Math.SQRT2;
const NB: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQ2], [1, -1, SQ2], [-1, 1, SQ2], [-1, -1, SQ2],
];

/** Dijkstra from one cell over the whole grid: distance and parent per cell. */
function flood(g: Grid, start: number): { dist: Float64Array; parent: Int32Array } {
  const n = g.w * g.h;
  const dist = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[start] = 0;
  // Binary heap of [dist, cell].
  const heap: [number, number][] = [[0, start]];
  const push = (e: [number, number]) => {
    heap.push(e);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, c] = pop();
    if (done[c]) continue;
    done[c] = 1;
    const ci = c % g.w;
    const cj = (c - ci) / g.w;
    for (const [di, dj, cost] of NB) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 0 || j < 0 || i >= g.w || j >= g.h) continue;
      const k = j * g.w + i;
      if (!g.ok[k]) continue;
      // No corner cutting on diagonals.
      if (di && dj && (!g.ok[cj * g.w + i] || !g.ok[j * g.w + ci])) continue;
      const nd = d + cost * CELL;
      if (nd < dist[k]!) {
        dist[k] = nd;
        parent[k] = c;
        push([nd, k]);
      }
    }
  }
  return { dist, parent };
}

function nearestCell(g: Grid, x: number, z: number, within: number): number {
  let best = -1;
  let bd = Infinity;
  const r = Math.ceil(within / CELL);
  const ci = Math.round((x - g.x0) / CELL);
  const cj = Math.round((z - g.z0) / CELL);
  for (let j = cj - r; j <= cj + r; j++)
    for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= g.w || j >= g.h || !g.ok[j * g.w + i]) continue;
      const d = Math.hypot(g.x0 + i * CELL - x, g.z0 + j * CELL - z);
      if (d <= within && d < bd) {
        bd = d;
        best = j * g.w + i;
      }
    }
  return best;
}

function lineSafe(island: Island, a: Point, b: Point): boolean {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2);
  for (let k = 0; k <= n; k++) {
    const t = n ? k / n : 0;
    if (!safe(island, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false;
  }
  return true;
}

function smooth(island: Island, pts: Point[]): Point[] {
  if (pts.length <= 2) return pts;
  const out: Point[] = [pts[0]!];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !lineSafe(island, pts[i]!, pts[j]!)) j--;
    out.push(pts[j]!);
    i = j;
  }
  return out;
}

const pathLength = (pts: Point[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]), 0);

/**
 * Greedy tour from `from` to every sprocket not in `skip`, nearest (by path) first.
 * Throws if any sprocket cannot be reached safely.
 */
export function planTour(island: Island, from: Point = [island.spawn[0], island.spawn[1]], skip: readonly boolean[] = []): Leg[] {
  const g = grid(island);
  let cur = nearestCell(g, from[0], from[1], 2);
  if (cur < 0) throw new Error(`no safe ground near ${from.join(',')}`);
  const left = new Set(island.sprockets.map((_, i) => i).filter((i) => !skip[i]));
  const targets = new Map<number, number>();
  for (const i of left) {
    const [x, z] = island.sprockets[i]!;
    const c = nearestCell(g, x, z, PICKUP_RADIUS - 0.35);
    if (c < 0) throw new Error(`sprocket ${i} at ${x},${z} has no safe approach within ${PICKUP_RADIUS - 0.35} m`);
    targets.set(i, c);
  }
  const legs: Leg[] = [];
  let pos: Point = from;
  while (left.size) {
    const { dist, parent } = flood(g, cur);
    let pick = -1;
    let pd = Infinity;
    for (const i of left) {
      const d = dist[targets.get(i)!]!;
      if (d < pd) {
        pd = d;
        pick = i;
      }
    }
    if (pick < 0 || !Number.isFinite(pd)) throw new Error(`sprockets ${[...left].join(', ')} are unreachable without falling or crossing a zapper`);
    const cells: number[] = [];
    for (let c = targets.get(pick)!; c !== -1; c = parent[c]!) cells.push(c);
    cells.reverse();
    const pts: Point[] = [pos, ...cells.slice(1).map((c): Point => [g.x0 + (c % g.w) * CELL, g.z0 + Math.floor(c / g.w) * CELL])];
    pts.push(island.sprockets[pick]!);
    const sm = smooth(island, pts);
    legs.push({ sprocket: pick, points: sm, slow: sm.slice(1).map((p, i) => cautious(island, sm[i]!, p)), length: pathLength(sm) });
    left.delete(pick);
    cur = targets.get(pick)!;
    pos = island.sprockets[pick]!;
  }
  return legs;
}
