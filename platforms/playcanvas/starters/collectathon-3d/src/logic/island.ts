// The island: data format, validation and geometry queries. No engine imports.
// levels/island.json is parsed by a Vite plugin at build time, so an invalid island fails the build.

import { ARM_HALF, PICKUP_RADIUS, PYLON_RADIUS, ROVER } from './tuning.ts';

export interface Zapper {
  x: number;
  z: number;
  /** Arm length from the pylon centre (m). */
  length: number;
  /** Angular speed (rad/s, positive = counter-clockwise seen from above). */
  speed: number;
  /** Arm angle at the first tick of a run (rad). */
  phase: number;
}

export interface Island {
  name: string;
  /** [x, z, heading]: heading 0 faces +z (south), pi faces -z (north). */
  spawn: [number, number, number];
  /** Walkable discs [x, z, r]. */
  ground: [number, number, number][];
  /** Walkable planks [x1, z1, x2, z2, width] (no rails: drive off and you fall). */
  bridges: [number, number, number, number, number][];
  /** Solid boulders [x, z, r]. */
  rocks: [number, number, number][];
  zappers: Zapper[];
  /** Collectables [x, z]; collect them all to finish. */
  sprockets: [number, number][];
  /** [letter, max seconds] best first; slower than the last entry ranks "C". */
  rank: [string, number][];
}

export class IslandError extends Error {}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const tuple = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(isNum);

/** Parse and validate an island. Throws IslandError listing every problem. */
export function parseIsland(text: string, file = 'island.json'): Island {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch (e) {
    throw new IslandError(`${file}: not JSON (${(e as Error).message})`);
  }
  const errs: string[] = [];
  const list = <T>(key: string, n: number): T[] => {
    const v = raw[key];
    if (!Array.isArray(v)) {
      errs.push(`"${key}" must be a list`);
      return [];
    }
    v.forEach((e, i) => {
      if (!tuple(e, n)) errs.push(`"${key}"[${i}] must be ${n} numbers`);
    });
    return v.filter((e) => tuple(e, n)) as T[];
  };
  const island: Island = {
    name: typeof raw.name === 'string' ? raw.name : 'Island',
    spawn: (tuple(raw.spawn, 3) ? raw.spawn : (errs.push('"spawn" must be [x, z, heading]'), [0, 0, 0])) as [number, number, number],
    ground: list('ground', 3),
    bridges: list('bridges', 5),
    rocks: list('rocks', 3),
    zappers: [],
    sprockets: list('sprockets', 2),
    rank: [],
  };
  const zs = raw.zappers;
  if (!Array.isArray(zs)) errs.push('"zappers" must be a list (may be empty)');
  else
    zs.forEach((z, i) => {
      const o = z as Record<string, unknown>;
      if (!o || !['x', 'z', 'length', 'speed', 'phase'].every((k) => isNum(o[k]))) errs.push(`"zappers"[${i}] needs numeric x, z, length, speed, phase`);
      else island.zappers.push({ x: o.x as number, z: o.z as number, length: o.length as number, speed: o.speed as number, phase: o.phase as number });
    });
  const rk = raw.rank;
  if (!Array.isArray(rk) || rk.length === 0) errs.push('"rank" must be a non-empty list of [letter, seconds]');
  else
    rk.forEach((r, i) => {
      if (!Array.isArray(r) || r.length !== 2 || typeof r[0] !== 'string' || !isNum(r[1])) errs.push(`"rank"[${i}] must be [letter, seconds]`);
      else island.rank.push([r[0], r[1]]);
    });
  for (let i = 1; i < island.rank.length; i++)
    if (island.rank[i]![1] <= island.rank[i - 1]![1]) errs.push('"rank" seconds must increase');
  if (island.ground.length === 0) errs.push('no "ground" discs');
  if (island.sprockets.length === 0) errs.push('no "sprockets" to collect');
  for (const [x, z, r] of island.ground) if (r <= 0) errs.push(`ground disc at ${x},${z} has radius ${r}`);
  for (const b of island.bridges) if (b[4] < ROVER.radius * 2) errs.push(`bridge ${b.slice(0, 4).join(',')} is narrower than the rover`);
  if (errs.length === 0) {
    const [sx, sz] = island.spawn;
    if (!onGround(island, sx, sz, ROVER.radius)) errs.push(`spawn ${sx},${sz} is not on solid ground (with ${ROVER.radius} m clearance)`);
    if (blocked(island, sx, sz, ROVER.radius)) errs.push(`spawn ${sx},${sz} is inside a rock or pylon`);
    if (inSweep(island, sx, sz, ROVER.radius + 0.5)) errs.push(`spawn ${sx},${sz} is inside a zapper sweep`);
    island.sprockets.forEach(([x, z], i) => {
      if (!onGround(island, x, z, 0.3)) errs.push(`sprocket ${i} at ${x},${z} is not over ground`);
      if (blocked(island, x, z, 0.3)) errs.push(`sprocket ${i} at ${x},${z} is inside a rock or pylon`);
      if (inSweep(island, x, z, ROVER.radius + 0.4)) errs.push(`sprocket ${i} at ${x},${z} is inside a zapper sweep (unfair: move it out)`);
      island.sprockets.forEach(([x2, z2], j) => {
        if (j > i && Math.hypot(x - x2, z - z2) < PICKUP_RADIUS * 2) errs.push(`sprockets ${i} and ${j} overlap`);
      });
    });
  }
  if (errs.length) throw new IslandError(`${file}: ${errs.length} problem(s):\n  - ${errs.join('\n  - ')}`);
  return island;
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Is (x, z) over walkable ground with at least `margin` metres to the edge? */
export function onGround(island: Island, x: number, z: number, margin = 0): boolean {
  for (const [cx, cz, r] of island.ground) if (Math.hypot(x - cx, z - cz) <= r - margin) return true;
  for (const [ax, az, bx, bz, w] of island.bridges) if (segDist(x, z, ax, az, bx, bz) <= w / 2 - margin) return true;
  return false;
}

/** Solid obstacles as discs: rocks and zapper pylons. */
export function solids(island: Island): [number, number, number][] {
  return [...island.rocks, ...island.zappers.map((z) => [z.x, z.z, PYLON_RADIUS] as [number, number, number])];
}

export function blocked(island: Island, x: number, z: number, radius: number): boolean {
  return solids(island).some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r + radius);
}

/** Inside the disc any zapper arm sweeps (plus `margin`)? */
export function inSweep(island: Island, x: number, z: number, margin: number): boolean {
  return island.zappers.some((zp) => Math.hypot(x - zp.x, z - zp.z) < zp.length + ARM_HALF + margin);
}

/** Arm tip angle of a zapper at run tick `t`. */
export function armAngle(zp: Zapper, t: number, hz: number): number {
  return zp.phase + (zp.speed * t) / hz;
}

/** Distance from (x, z) to a zapper's arm at run tick `t`. */
export function armDistance(zp: Zapper, t: number, hz: number, x: number, z: number): number {
  const a = armAngle(zp, t, hz);
  return segDist(x, z, zp.x, zp.z, zp.x + Math.cos(a) * zp.length, zp.z - Math.sin(a) * zp.length);
}

/** Bounds of all ground, for cameras and planners. */
export function bounds(island: Island): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z, r] of island.ground) {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minZ = Math.min(minZ, z - r);
    maxZ = Math.max(maxZ, z + r);
  }
  for (const [ax, az, bx, bz, w] of island.bridges) {
    minX = Math.min(minX, ax - w, bx - w);
    maxX = Math.max(maxX, ax + w, bx + w);
    minZ = Math.min(minZ, az - w, bz - w);
    maxZ = Math.max(maxZ, az + w, bz + w);
  }
  return { minX, maxX, minZ, maxZ };
}
