// Procedural floors and room spawns. Everything here is a pure function of (content, seed,
// floor, room): the same seed always gives the same map and the same foes in each room, no
// matter the order the rooms are explored in.

import { ROOM_H, ROOM_W, type Content, type FloorDef, type RoomKind } from './content.ts';
import { mulberry32 } from './rng.ts';

export type Side = 'n' | 's' | 'w' | 'e';
export const SIDES: readonly Side[] = ['n', 's', 'w', 'e'];
export const OPPOSITE: Record<Side, Side> = { n: 's', s: 'n', w: 'e', e: 'w' };
const STEP: Record<Side, [number, number]> = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] };

export interface RoomNode {
  index: number;
  gx: number;
  gy: number;
  kind: RoomKind;
  template: string;
  /** Neighbour room index through each door. */
  doors: Partial<Record<Side, number>>;
  depth: number;
}

export interface FloorMap {
  floorIndex: number;
  floorId: string;
  rooms: RoomNode[];
  start: number;
  exit: number;
  shrine: number;
}

/** Mix integers into one 32-bit seed (FNV-style). */
export function mix(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h ^= p >>> 0;
    h = Math.imul(h, 0x01000193);
    h ^= h >>> 13;
  }
  return h >>> 0;
}

const GRID = 9;

export function generateFloor(content: Content, seed: number, floorIndex: number, floor: FloorDef): FloorMap {
  const rnd = mulberry32(mix(seed, floorIndex, 0xf100));
  const at = new Map<number, number>(); // gy*GRID+gx -> room index
  const rooms: RoomNode[] = [];
  const add = (gx: number, gy: number) => {
    const r: RoomNode = { index: rooms.length, gx, gy, kind: 'combat', template: '', doors: {}, depth: 0 };
    rooms.push(r);
    at.set(gy * GRID + gx, r.index);
    return r;
  };
  const occupied = (x: number, y: number) => at.has(y * GRID + x);
  const neighbours = (x: number, y: number) => SIDES.filter((s) => occupied(x + STEP[s][0], y + STEP[s][1])).length;
  add(4, 4);
  let attempts = 0;
  while (rooms.length < floor.rooms) {
    attempts++;
    const from = rooms[Math.floor(rnd() * rooms.length)]!;
    const side = SIDES[Math.floor(rnd() * 4)]!;
    const nx = from.gx + STEP[side][0];
    const ny = from.gy + STEP[side][1];
    if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID || occupied(nx, ny)) continue;
    // Branchy, tree-shaped floors: a new room touches only its parent (relaxed if stuck).
    if (attempts < 400 && neighbours(nx, ny) > 1) continue;
    const r = add(nx, ny);
    from.doors[side] = r.index;
    r.doors[OPPOSITE[side]] = from.index;
  }
  // Depth from the start by breadth-first search over doors.
  const depth = rooms.map(() => -1);
  depth[0] = 0;
  const q = [0];
  while (q.length) {
    const i = q.shift()!;
    for (const n of Object.values(rooms[i]!.doors)) {
      if (depth[n] === -1) {
        depth[n] = depth[i]! + 1;
        q.push(n);
      }
    }
  }
  rooms.forEach((r, i) => (r.depth = depth[i]!));
  const deadEnds = (skip: number[]) =>
    rooms
      .filter((r) => r.index !== 0 && !skip.includes(r.index) && Object.keys(r.doors).length === 1)
      .sort((a, b) => b.depth - a.depth || a.index - b.index);
  const anyRoom = (skip: number[]) => rooms.filter((r) => r.index !== 0 && !skip.includes(r.index)).sort((a, b) => b.depth - a.depth || a.index - b.index);
  const exit = (deadEnds([])[0] ?? anyRoom([])[0])!.index;
  const shrine = (deadEnds([exit])[0] ?? anyRoom([exit])[0])!.index;
  rooms[0]!.kind = 'start';
  rooms[exit]!.kind = floor.exit === 'boss' ? 'boss' : 'exit';
  rooms[shrine]!.kind = 'shrine';
  for (const r of rooms) {
    const fits = content.rooms.filter((t) => t.kinds.includes(r.kind));
    r.template = fits[Math.floor(rnd() * fits.length)]!.name;
  }
  return { floorIndex, floorId: floor.id, rooms, start: 0, exit, shrine };
}

export interface Spawn {
  type: string;
  col: number;
  row: number;
}

/** The foes of one wave in one room. `avoid` is the interior cell the player enters at. */
export function roomSpawns(content: Content, seed: number, floorIndex: number, floor: FloorDef, room: RoomNode, wave: number, avoid: [number, number]): Spawn[] {
  const rnd = mulberry32(mix(seed, floorIndex, room.index, wave, 0x5a11));
  const tpl = content.rooms.find((t) => t.name === room.template)!;
  const [lo, hi] = floor.points;
  let budget = lo + Math.floor(rnd() * (hi - lo + 1)) + Math.min(2, Math.floor(room.depth / 3));
  const pool = floor.pool.map((id) => content.enemies.find((e) => e.id === id)!);
  const out: Spawn[] = [];
  const taken = new Set<number>();
  const cells: [number, number][] = [];
  for (let y = 1; y < ROOM_H - 1; y++)
    for (let x = 1; x < ROOM_W - 1; x++) {
      if (tpl.cells[y]?.[x] !== '.') continue;
      const d = Math.hypot(x - avoid[0], y - avoid[1]);
      if (d >= 7) cells.push([x, y]);
    }
  while (budget > 0 && out.length < 14 && cells.length > 0) {
    const fits = pool.filter((e) => e.cost <= budget);
    if (fits.length === 0) break;
    const e = fits[Math.floor(rnd() * fits.length)]!;
    budget -= e.cost;
    let cell: [number, number] | undefined;
    for (let k = 0; k < 20 && !cell; k++) {
      const c = cells[Math.floor(rnd() * cells.length)]!;
      if (!taken.has(c[1] * ROOM_W + c[0])) cell = c;
    }
    if (!cell) break;
    taken.add(cell[1] * ROOM_W + cell[0]);
    out.push({ type: e.id, col: cell[0], row: cell[1] });
  }
  return out;
}

/** Breadth-first reachability over the floor's doors (used by tests and the map display). */
export function reachable(map: FloorMap): Set<number> {
  const seen = new Set([map.start]);
  const q = [map.start];
  while (q.length) {
    const i = q.shift()!;
    for (const n of Object.values(map.rooms[i]!.doors)) if (!seen.has(n)) (seen.add(n), q.push(n));
  }
  return seen;
}
