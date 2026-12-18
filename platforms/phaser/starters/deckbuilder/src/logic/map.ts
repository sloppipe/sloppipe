// Seeded act maps: rows of nodes joined by paths that branch and merge, ending in the boss.
// The map depends only on (seed, act), never on what happened earlier in the run.

import type { Content, NodeKind } from './content.ts';
import { mulberry32 } from './rng.ts';

export interface MapNode {
  id: number;
  row: number;
  col: number;
  kind: NodeKind;
  next: number[];
}
export interface ActMap {
  act: number;
  rows: number;
  columns: number;
  nodes: MapNode[];
  boss: number;
}

export function mix(...xs: number[]): number {
  let h = 0x9e3779b9;
  for (const x of xs) {
    h = Math.imul(h ^ (x >>> 0), 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

export function generateMap(content: Content, seed: number, act: number): ActMap {
  const { rows, columns, paths, weights, eliteFrom, restFrom } = content.map;
  const rnd = mulberry32(mix(seed, act, 0x6d6170));
  const int = (n: number) => Math.floor(rnd() * n);
  const key = (r: number, c: number) => r * columns + c;
  const cells = new Set<number>();
  const edges = new Set<string>();
  const ek = (r: number, c: number, c2: number) => `${r}:${c}>${c2}`;
  const starts: number[] = [];
  for (let p = 0; p < paths; p++) {
    let c = int(columns);
    // The first two paths start apart so the first choice is a real one.
    if (p === 1 && columns > 1) while (c === starts[0]) c = int(columns);
    starts.push(c);
    cells.add(key(0, c));
    for (let r = 0; r < rows - 1; r++) {
      let dx = int(3) - 1;
      if (c + dx < 0 || c + dx >= columns) dx = 0;
      // No crossing lines: a diagonal may not cross the opposite diagonal of the same square.
      if (dx !== 0 && edges.has(ek(r, c + dx, c))) dx = 0;
      edges.add(ek(r, c, c + dx));
      c += dx;
      cells.add(key(r + 1, c));
    }
  }
  const sorted = [...cells].sort((a, b) => a - b);
  const index = new Map(sorted.map((k, i) => [k, i]));
  const nodes: MapNode[] = sorted.map((k, i) => ({ id: i, row: Math.floor(k / columns), col: k % columns, kind: 'fight', next: [] }));
  for (const e of edges) {
    const [r, rest] = e.split(':') as [string, string];
    const [c, c2] = rest.split('>').map(Number) as [number, number];
    const a = nodes[index.get(key(Number(r), c))!]!;
    const b = index.get(key(Number(r) + 1, c2))!;
    if (!a.next.includes(b)) a.next.push(b);
  }
  for (const n of nodes) n.next.sort((x, y) => nodes[x]!.col - nodes[y]!.col);
  const boss: MapNode = { id: nodes.length, row: rows, col: Math.floor((columns - 1) / 2), kind: 'boss', next: [] };
  for (const n of nodes) if (n.row === rows - 1) n.next.push(boss.id);
  nodes.push(boss);

  // Kinds: the first row is fights, the last row before the boss is a rest; the rest is weighted.
  const parents = (id: number) => nodes.filter((n) => n.next.includes(id));
  for (const n of nodes) {
    if (n.kind === 'boss') continue;
    if (n.row === 0) n.kind = 'fight';
    else if (n.row === rows - 1) n.kind = 'rest';
    else {
      const allowed = (Object.keys(weights) as (keyof typeof weights)[]).filter((k) => {
        if (k === 'elite' && n.row < eliteFrom) return false;
        if (k === 'rest' && (n.row < restFrom || n.row >= rows - 2)) return false;
        // Never the same special room twice in a row along a path.
        if (k !== 'fight' && parents(n.id).some((p) => p.kind === k)) return false;
        return weights[k] > 0;
      });
      const total = allowed.reduce((s, k) => s + weights[k], 0);
      let roll = rnd() * total;
      n.kind = allowed.find((k) => (roll -= weights[k]) < 0) ?? 'fight';
    }
  }
  // Every act has at least one elite, shop and event.
  for (const kind of ['elite', 'shop', 'event'] as const) {
    if (nodes.some((n) => n.kind === kind)) continue;
    const from = kind === 'elite' ? eliteFrom : 1;
    const spots = nodes.filter((n) => n.kind === 'fight' && n.row >= from && n.row <= rows - 2);
    const pick = spots[int(spots.length)];
    if (pick) pick.kind = kind;
  }
  return { act, rows, columns, nodes, boss: boss.id };
}

/** Node ids reachable from the start row (every node should be). */
export function reachableNodes(map: ActMap): Set<number> {
  const seen = new Set<number>();
  const q = map.nodes.filter((n) => n.row === 0).map((n) => n.id);
  for (const id of q) seen.add(id);
  for (let i = 0; i < q.length; i++)
    for (const nx of map.nodes[q[i]!]!.next)
      if (!seen.has(nx)) {
        seen.add(nx);
        q.push(nx);
      }
  return seen;
}
