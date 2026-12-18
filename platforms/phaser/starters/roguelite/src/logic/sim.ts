// The run: a deterministic fixed-step simulation (60 ticks per game second). No Phaser, no wall
// time, no Math.random: the same content, config and inputs always give the same run. The
// renderer steps it, feeds it input and draws it; tests and the balance tool step it directly.
//
// A run is a list of floors (from the mode). Each floor is a generated map of rooms; combat rooms
// lock their doors until every foe is down. Shrines and stairs offer upgrade choices. Death ends
// the run (permadeath); amber collected is banked by the caller into the persistent profile.

import { DOOR_APPROACH, ROOM_H, ROOM_W, type Content, type EnemyDef, type FloorDef, type UpgradeDef } from './content.ts';
import { OPPOSITE, generateFloor, mix, roomSpawns, type FloorMap, type Side } from './gen.ts';
import { mulberry32, rngStep } from './rng.ts';

export const TICK_HZ = 60;
export const TILE = 16;
export const COLS = ROOM_W + 2;
export const ROWS = ROOM_H + 2;
export const ROOM_PX = { w: COLS * TILE, h: ROWS * TILE } as const;
const CX = Math.floor(COLS / 2);
const CY = Math.floor(ROWS / 2);
/** Full-room door cells (in the outer wall) per side. */
const DOOR_CELLS: Record<Side, [number, number][]> = {
  n: DOOR_APPROACH.n.map(([x]) => [x + 1, 0]),
  s: DOOR_APPROACH.s.map(([x]) => [x + 1, ROWS - 1]),
  w: DOOR_APPROACH.w.map(([, y]) => [0, y + 1]),
  e: DOOR_APPROACH.e.map(([, y]) => [COLS - 1, y + 1]),
};
const ORBIT_R = 22;
const MAGNET_R = 40;

export interface Input {
  /** Movement, each -1..1 (analog sticks give fractions; the length is capped at 1). */
  x: number;
  y: number;
  fire: boolean;
  dash: boolean;
}
export const NO_INPUT: Input = { x: 0, y: 0, fire: false, dash: false };

export interface RunConfig {
  seed: number;
  mode: string;
  /** Meta unlock ids owned when the run starts. */
  unlocks: string[];
  /** First run: the start room teaches move, throw and dash. */
  tutorial: boolean;
}

export interface Stats {
  maxHp: number;
  speed: number;
  fireCooldown: number;
  damage: number;
  shotSpeed: number;
  range: number;
  shots: number;
  shotSize: number;
  pierce: number;
  bounce: number;
  dashCooldown: number;
  dashDamage: number;
  leech: number;
  poison: number;
  orbit: number;
  thornCoat: number;
  homing: number;
  amberGain: number;
}

export type EnemyState = 'sprout' | 'move' | 'windup' | 'charge' | 'rest' | 'swell' | 'ring' | 'bosscharge';

export interface Enemy {
  id: number;
  type: string;
  x: number;
  y: number;
  r: number;
  hp: number;
  maxHp: number;
  speed: number;
  state: EnemyState;
  /** Ticks left in the current state. */
  t: number;
  /** Attack cooldowns (behaviour-specific). */
  cd: number;
  cd2: number;
  cd3: number;
  /** Locked attack direction (unit). */
  dx: number;
  dy: number;
  poison: number;
  poisonT: number;
  flash: number;
  orbitCd: number;
  dashHit: number;
  boss: boolean;
}

export interface Shot {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  dmg: number;
  life: number;
  pierce: number;
  bounce: number;
  homing: number;
  hit: number[];
}

export interface Spore {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  from: string;
}

export interface Pickup {
  id: number;
  kind: 'heart' | 'amber';
  x: number;
  y: number;
  value: number;
}

export interface RoomState {
  visited: boolean;
  cleared: boolean;
  wave: number;
  altarUsed: boolean;
}

export interface Player {
  x: number;
  y: number;
  r: number;
  hp: number;
  iframes: number;
  fireCd: number;
  dashCd: number;
  dashT: number;
  dashes: number;
  dx: number;
  dy: number;
  fx: number;
  fy: number;
  revive: number;
  moved: number;
}

export type Phase = 'play' | 'choice' | 'dead' | 'won';
export type TutorialStep = 'move' | 'throw' | 'dash' | 'done';

export interface RunStats {
  kills: number;
  killsByType: Record<string, number>;
  amber: number;
  damageTaken: number;
  roomsCleared: number;
  floorsCleared: number;
  bossDefeated: boolean;
  picked: string[];
  deathBy: string | null;
  playTicks: number;
}

export interface Sim {
  seed: number;
  mode: string;
  unlocks: string[];
  phase: Phase;
  tick: number;
  rng: number;
  floorIndex: number;
  floorName: string;
  floor: FloorMap;
  roomStates: RoomState[];
  room: number;
  tiles: string[];
  player: Player;
  enemies: Enemy[];
  shots: Shot[];
  spores: Spore[];
  pickups: Pickup[];
  upgrades: Record<string, number>;
  offer: string[] | null;
  offerFrom: 'shrine' | 'stairs' | 'start' | null;
  offers: number;
  stats: Stats;
  nextId: number;
  killsSinceLeech: number;
  tutorial: TutorialStep;
  run: RunStats;
}

export type SimEvent =
  | { type: 'fire'; n: number }
  | { type: 'hit'; x: number; y: number; enemy: string; dmg: number }
  | { type: 'kill'; x: number; y: number; enemy: string }
  | { type: 'hurt'; dmg: number; hp: number; by: string }
  | { type: 'dash' }
  | { type: 'pickup'; kind: 'heart' | 'amber'; value: number }
  | { type: 'enter'; room: number; kind: string; from: Side }
  | { type: 'spawn'; count: number; boss: boolean }
  | { type: 'clear'; room: number }
  | { type: 'windup'; enemy: string; x: number; y: number }
  | { type: 'spores'; n: number; x: number; y: number }
  | { type: 'choice'; from: 'shrine' | 'stairs' | 'start'; offer: string[] }
  | { type: 'pick'; id: string }
  | { type: 'descend'; floor: number; name: string }
  | { type: 'thorncoat'; x: number; y: number }
  | { type: 'revive' }
  | { type: 'tutorial'; step: TutorialStep }
  | { type: 'dead'; by: string }
  | { type: 'won' };

// ---------------------------------------------------------------- helpers

function rand(sim: Sim): number {
  const [v, next] = rngStep(sim.rng);
  sim.rng = next;
  return v;
}

export function enemyDef(content: Content, id: string): EnemyDef {
  return content.enemies.find((e) => e.id === id)!;
}

export function floorDef(content: Content, sim: Sim): FloorDef {
  const mode = content.modes.find((m) => m.id === sim.mode)!;
  return content.floors.find((f) => f.id === mode.floors[sim.floorIndex])!;
}

export function computeStats(content: Content, upgrades: Record<string, number>, unlocks: string[]): Stats {
  const p = content.player;
  const s: Stats = {
    maxHp: p.hp,
    speed: p.speed,
    fireCooldown: p.fireCooldown,
    damage: p.damage,
    shotSpeed: p.shotSpeed,
    range: p.range,
    shots: 1,
    shotSize: 0,
    pierce: 0,
    bounce: 0,
    dashCooldown: p.dashCooldown,
    dashDamage: 0,
    leech: 0,
    poison: 0,
    orbit: 0,
    thornCoat: 0,
    homing: 0,
    amberGain: 1,
  };
  for (const u of content.unlocks) if (unlocks.includes(u.id)) s.maxHp += u.effects.startMaxHp ?? 0;
  for (const u of content.upgrades) {
    const n = upgrades[u.id] ?? 0;
    for (let k = 0; k < n; k++)
      for (const e of u.effects) {
        if ('mul' in e) s[e.stat] *= e.mul;
        else if (e.stat in s) (s as unknown as Record<string, number>)[e.stat]! += e.add;
      }
  }
  s.fireCooldown = Math.max(3, s.fireCooldown);
  return s;
}

export function solidAt(tiles: string[], col: number, row: number): boolean {
  if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return true;
  return tiles[row]![col] === '#';
}

function hitsWall(tiles: string[], x: number, y: number, r: number): boolean {
  const c0 = Math.floor((x - r) / TILE);
  const c1 = Math.floor((x + r - 0.001) / TILE);
  const r0 = Math.floor((y - r) / TILE);
  const r1 = Math.floor((y + r - 0.001) / TILE);
  for (let row = r0; row <= r1; row++)
    for (let col = c0; col <= c1; col++) {
      if (!solidAt(tiles, col, row)) continue;
      // Circle vs tile box.
      const nx = Math.max(col * TILE, Math.min(x, col * TILE + TILE));
      const ny = Math.max(row * TILE, Math.min(y, row * TILE + TILE));
      if ((nx - x) ** 2 + (ny - y) ** 2 < r * r) return true;
    }
  return false;
}

/** Move a circle by (dx, dy) with wall collision, axis by axis, in steps of at most 3 px.
 * Returns true if a wall stopped it. */
function moveCircle(tiles: string[], o: { x: number; y: number }, r: number, dx: number, dy: number): boolean {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 3));
  let blocked = false;
  for (let i = 0; i < steps; i++) {
    const sx = dx / steps;
    const sy = dy / steps;
    if (sx !== 0) {
      if (hitsWall(tiles, o.x + sx, o.y, r)) blocked = true;
      else o.x += sx;
    }
    if (sy !== 0) {
      if (hitsWall(tiles, o.x, o.y + sy, r)) blocked = true;
      else o.y += sy;
    }
  }
  return blocked;
}

/** True when nothing solid lies on the segment (sampled every 4 px). */
export function lineOfSight(tiles: string[], ax: number, ay: number, bx: number, by: number): boolean {
  const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 4);
  for (let i = 1; i < n; i++) if (solidAt(tiles, Math.floor((ax + ((bx - ax) * i) / n) / TILE), Math.floor((ay + ((by - ay) * i) / n) / TILE))) return false;
  return true;
}

/** Foes touch walls with a smaller body than they hit with, so every foe fits a one-tile gap. */
function wallR(e: Enemy): number {
  return Math.min(e.r, e.boss ? 12 : 6);
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/** The current room's tiles: template interior inside the outer wall, doors open where a
 * neighbour exists and the room is not locked. */
export function roomTiles(content: Content, sim: Sim): string[] {
  const node = sim.floor.rooms[sim.room]!;
  const tpl = content.rooms.find((t) => t.name === node.template)!;
  const locked = isLocked(sim);
  const rows: string[][] = [];
  for (let y = 0; y < ROWS; y++) {
    const row: string[] = [];
    for (let x = 0; x < COLS; x++) {
      const inside = x > 0 && y > 0 && x < COLS - 1 && y < ROWS - 1;
      row.push(inside ? (tpl.cells[y - 1]![x - 1] ?? '#') : '#');
    }
    rows.push(row);
  }
  if (!locked)
    for (const [side, n] of Object.entries(node.doors)) if (n !== undefined) for (const [x, y] of DOOR_CELLS[side as Side]) rows[y]![x] = '.';
  return rows.map((r) => r.join(''));
}

export function isLocked(sim: Sim): boolean {
  const st = sim.roomStates[sim.room]!;
  return !st.cleared;
}

/** Breadth-first distance field from the player's tile (enemies walk down it around rocks). */
function flowField(sim: Sim): Int16Array {
  const f = new Int16Array(COLS * ROWS).fill(-1);
  const pc = Math.floor(sim.player.x / TILE);
  const pr = Math.floor(sim.player.y / TILE);
  if (solidAt(sim.tiles, pc, pr)) return f;
  const q = [pr * COLS + pc];
  f[q[0]!] = 0;
  for (let h = 0; h < q.length; h++) {
    const i = q[h]!;
    const x = i % COLS;
    const y = (i - x) / COLS;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (solidAt(sim.tiles, nx, ny)) continue;
      const j = ny * COLS + nx;
      if (f[j] !== -1) continue;
      f[j] = f[i]! + 1;
      q.push(j);
    }
  }
  return f;
}

// ---------------------------------------------------------------- run setup

export function createRun(content: Content, cfg: RunConfig): Sim {
  const mode = content.modes.find((m) => m.id === cfg.mode);
  if (!mode) throw new Error(`unknown mode ${cfg.mode}`);
  const seed = cfg.seed >>> 0;
  const sim: Sim = {
    seed,
    mode: mode.id,
    unlocks: [...cfg.unlocks],
    phase: 'play',
    tick: 0,
    rng: mix(seed, 0x2a11),
    floorIndex: 0,
    floorName: '',
    floor: { floorIndex: 0, floorId: '', rooms: [], start: 0, exit: 0, shrine: 0 },
    roomStates: [],
    room: 0,
    tiles: [],
    player: { x: 0, y: 0, r: content.player.radius, hp: 0, iframes: 0, fireCd: 0, dashCd: 0, dashT: 0, dashes: 0, dx: 0, dy: 0, fx: 1, fy: 0, revive: 0, moved: 0 },
    enemies: [],
    shots: [],
    spores: [],
    pickups: [],
    upgrades: {},
    offer: null,
    offerFrom: null,
    offers: 0,
    stats: computeStats(content, {}, cfg.unlocks),
    nextId: 1,
    killsSinceLeech: 0,
    tutorial: cfg.tutorial ? 'move' : 'done',
    run: { kills: 0, killsByType: {}, amber: 0, damageTaken: 0, roomsCleared: 0, floorsCleared: 0, bossDefeated: false, picked: [], deathBy: null, playTicks: 0 },
  };
  sim.player.hp = sim.stats.maxHp;
  enterFloor(content, sim, 0, []);
  // Seed Pouch: free random upgrades before the first room.
  let free = 0;
  for (const u of content.unlocks) if (cfg.unlocks.includes(u.id)) free += u.effects.startUpgrades ?? 0;
  for (let i = 0; i < free; i++) {
    const offer = makeOffer(content, sim, 1);
    if (offer[0]) applyUpgrade(content, sim, offer[0], []);
  }
  return sim;
}

function enterFloor(content: Content, sim: Sim, index: number, events: SimEvent[]): void {
  sim.floorIndex = index;
  const fd = floorDef(content, sim);
  sim.floorName = fd.name;
  sim.floor = generateFloor(content, sim.seed, index, fd);
  sim.roomStates = sim.floor.rooms.map((r) => ({ visited: false, cleared: r.kind !== 'combat' && r.kind !== 'exit' && r.kind !== 'boss', wave: 0, altarUsed: false }));
  if (sim.tutorial !== 'done' && index === 0) sim.roomStates[0]!.cleared = false;
  sim.room = sim.floor.start;
  sim.player.x = CX * TILE + TILE / 2;
  sim.player.y = CY * TILE + TILE / 2;
  sim.shots = [];
  sim.spores = [];
  sim.pickups = [];
  sim.enemies = [];
  sim.roomStates[sim.room]!.visited = true;
  sim.tiles = roomTiles(content, sim);
  if (index > 0) events.push({ type: 'descend', floor: index, name: fd.name });
}

function enterRoom(content: Content, sim: Sim, room: number, from: Side, events: SimEvent[]): void {
  // The dash lesson belongs to the first room: leaving it ends the tutorial either way.
  if (sim.tutorial === 'dash') setTutorial(sim, 'done', events);
  sim.room = room;
  const st = sim.roomStates[room]!;
  st.visited = true;
  sim.shots = [];
  sim.spores = [];
  sim.pickups = [];
  sim.enemies = [];
  // Enter through the door opposite the one we left by.
  const side = OPPOSITE[from];
  const p = sim.player;
  const inset = TILE * 1.6;
  if (side === 'w') (p.x = inset), (p.y = CY * TILE + TILE / 2);
  if (side === 'e') (p.x = ROOM_PX.w - inset), (p.y = CY * TILE + TILE / 2);
  if (side === 'n') (p.x = CX * TILE + TILE / 2), (p.y = inset);
  if (side === 's') (p.x = CX * TILE + TILE / 2), (p.y = ROOM_PX.h - inset);
  p.dashT = 0;
  p.iframes = Math.max(p.iframes, 20);
  const node = sim.floor.rooms[room]!;
  sim.tiles = roomTiles(content, sim);
  events.push({ type: 'enter', room, kind: node.kind, from });
  if (!st.cleared) spawnWave(content, sim, events);
}

function spawnWave(content: Content, sim: Sim, events: SimEvent[]): void {
  const node = sim.floor.rooms[sim.room]!;
  const st = sim.roomStates[sim.room]!;
  const fd = floorDef(content, sim);
  if (node.kind === 'boss') {
    const def = enemyDef(content, fd.boss!);
    const mode = content.modes.find((m) => m.id === sim.mode)!;
    const e = makeEnemy(content, sim, def, CX * TILE + TILE / 2, CY * TILE + TILE / 2, mode.bossHpScale, 1);
    e.t = 90;
    sim.enemies.push(e);
    events.push({ type: 'spawn', count: 1, boss: true });
    return;
  }
  const px = Math.floor(sim.player.x / TILE) - 1;
  const py = Math.floor(sim.player.y / TILE) - 1;
  const spawns = roomSpawns(content, sim.seed, sim.floorIndex, fd, node, st.wave, [px, py]);
  for (const s of spawns) sim.enemies.push(makeEnemy(content, sim, enemyDef(content, s.type), (s.col + 1) * TILE + TILE / 2, (s.row + 1) * TILE + TILE / 2, fd.hpScale, fd.speedScale));
  events.push({ type: 'spawn', count: spawns.length, boss: false });
}

function makeEnemy(content: Content, sim: Sim, def: EnemyDef, x: number, y: number, hpScale: number, speedScale: number): Enemy {
  const hp = Math.max(1, Math.round(def.hp * hpScale));
  const e: Enemy = {
    id: sim.nextId++,
    type: def.id,
    x,
    y,
    r: def.radius,
    hp,
    maxHp: hp,
    speed: def.speed * speedScale,
    state: 'sprout',
    t: content.spawnGrace,
    cd: 0,
    cd2: 0,
    cd3: 0,
    dx: 0,
    dy: 0,
    poison: 0,
    poisonT: 0,
    flash: 0,
    orbitCd: 0,
    dashHit: -1,
    boss: def.behaviour === 'boss',
  };
  // Stagger first attacks so a room never fires in unison.
  const p = def.params;
  if (def.behaviour === 'shooter') e.cd = Math.floor(30 + rand(sim) * (p.fireEvery ?? 100));
  if (def.behaviour === 'charger') e.cd = Math.floor(20 + rand(sim) * 60);
  if (def.behaviour === 'boss') {
    e.cd = p.ringEvery ?? 150;
    e.cd2 = p.summonEvery ?? 300;
    e.cd3 = p.chargeEvery ?? 260;
  }
  return e;
}

// ---------------------------------------------------------------- upgrades

/** Weighted sample without replacement of upgrades the player can still take. */
export function makeOffer(content: Content, sim: Sim, count: number): string[] {
  const rnd = mulberry32(mix(sim.seed, sim.offers++, 0x0ffe));
  const pool = content.upgrades.filter((u) => (sim.upgrades[u.id] ?? 0) < u.max && (!u.requires || sim.unlocks.includes(u.requires)));
  const out: string[] = [];
  while (out.length < count && pool.length > 0) {
    const total = pool.reduce((a, u) => a + u.weight, 0);
    let r = rnd() * total;
    let k = 0;
    for (; k < pool.length - 1; k++) {
      r -= pool[k]!.weight;
      if (r < 0) break;
    }
    out.push(pool[k]!.id);
    pool.splice(k, 1);
  }
  return out;
}

function choiceCount(content: Content, sim: Sim): number {
  let n = content.choices;
  for (const u of content.unlocks) if (sim.unlocks.includes(u.id)) n += u.effects.extraChoices ?? 0;
  return n;
}

function openChoice(content: Content, sim: Sim, from: 'shrine' | 'stairs' | 'start', events: SimEvent[]): void {
  const offer = makeOffer(content, sim, choiceCount(content, sim));
  if (offer.length === 0) {
    sim.player.hp = Math.min(sim.stats.maxHp, sim.player.hp + 1);
    return;
  }
  sim.offer = offer;
  sim.offerFrom = from;
  sim.phase = 'choice';
  events.push({ type: 'choice', from, offer });
}

function applyUpgrade(content: Content, sim: Sim, id: string, events: SimEvent[]): void {
  const u: UpgradeDef = content.upgrades.find((x) => x.id === id)!;
  sim.upgrades[id] = (sim.upgrades[id] ?? 0) + 1;
  const before = sim.stats.maxHp;
  sim.stats = computeStats(content, sim.upgrades, sim.unlocks);
  let heal = Math.max(0, sim.stats.maxHp - before);
  for (const e of u.effects) {
    if (e.stat === 'heal' && 'add' in e) heal += e.add;
    if (e.stat === 'revive' && 'add' in e) sim.player.revive += e.add;
  }
  sim.player.hp = Math.min(sim.stats.maxHp, sim.player.hp + heal);
  sim.run.picked.push(id);
  events.push({ type: 'pick', id });
}

/** Take offered upgrade `index`. Only valid while phase is 'choice'. */
export function choose(content: Content, sim: Sim, index: number): SimEvent[] {
  const events: SimEvent[] = [];
  if (sim.phase !== 'choice' || !sim.offer) return events;
  const id = sim.offer[index];
  if (!id) return events;
  applyUpgrade(content, sim, id, events);
  sim.offer = null;
  const from = sim.offerFrom;
  sim.offerFrom = null;
  sim.phase = 'play';
  if (from === 'stairs') enterFloor(content, sim, sim.floorIndex + 1, events);
  return events;
}

// ---------------------------------------------------------------- the tick

export function step(content: Content, sim: Sim, input: Input): SimEvent[] {
  const events: SimEvent[] = [];
  if (sim.phase !== 'play') return events;
  sim.tick++;
  sim.run.playTicks++;
  const st = sim.stats;
  const p = sim.player;
  const flow = sim.enemies.length > 0 ? flowField(sim) : null;

  // --- player movement and dash
  let mx = Math.max(-1, Math.min(1, input.x));
  let my = Math.max(-1, Math.min(1, input.y));
  const len = Math.hypot(mx, my);
  if (len > 1) (mx /= len), (my /= len);
  if (len > 0.2) {
    const l = Math.hypot(mx, my);
    p.fx = mx / l;
    p.fy = my / l;
  }
  if (p.dashCd > 0) p.dashCd--;
  if (input.dash && p.dashCd <= 0 && p.dashT <= 0) {
    p.dashT = content.player.dashTicks;
    p.dashCd = st.dashCooldown;
    p.dashes++;
    p.dx = p.fx;
    p.dy = p.fy;
    events.push({ type: 'dash' });
    if (sim.tutorial === 'dash') setTutorial(sim, 'done', events);
  }
  const ox = p.x;
  const oy = p.y;
  if (p.dashT > 0) {
    p.dashT--;
    moveCircle(sim.tiles, p, p.r, p.dx * content.player.dashSpeed, p.dy * content.player.dashSpeed);
  } else moveCircle(sim.tiles, p, p.r, mx * st.speed, my * st.speed);
  p.moved += Math.hypot(p.x - ox, p.y - oy);
  if (p.iframes > 0) p.iframes--;
  if (sim.tutorial === 'move' && p.moved > 48) {
    setTutorial(sim, 'throw', events);
    // Two gentle mites to practise on.
    const def = floorDef(content, sim).pool.map((id) => enemyDef(content, id)).sort((a, b) => a.cost - b.cost || a.hp - b.hp)[0]!;
    for (const [cx, cy] of [[CX - 7, CY - 3], [CX + 7, CY + 3]] as const) sim.enemies.push(makeEnemy(content, sim, def, cx * TILE + 8, cy * TILE + 8, 1, 0.7));
    events.push({ type: 'spawn', count: 2, boss: false });
  }

  // --- leaving through an open door
  const door = doorUnder(sim);
  if (door) {
    const next = sim.floor.rooms[sim.room]!.doors[door];
    if (next !== undefined) {
      enterRoom(content, sim, next, door, events);
      return events;
    }
  }

  // --- throwing thorns (auto-aim at the nearest awake foe)
  if (p.fireCd > 0) p.fireCd--;
  if (input.fire && p.fireCd <= 0) {
    let ax = p.fx;
    let ay = p.fy;
    let best = Infinity;
    for (const e of sim.enemies) {
      if (e.state === 'sprout' || e.state === 'swell') continue;
      const d = dist(p.x, p.y, e.x, e.y);
      if (d < best) {
        best = d;
        ax = (e.x - p.x) / d;
        ay = (e.y - p.y) / d;
      }
    }
    const base = Math.atan2(ay, ax);
    const n = Math.max(1, Math.round(st.shots));
    for (let i = 0; i < n; i++) {
      // The first thorn flies straight at the target; the rest fan out on alternate sides.
      const a = base + Math.ceil(i / 2) * (i % 2 ? 1 : -1) * 0.14;
      sim.shots.push({
        id: sim.nextId++,
        x: p.x,
        y: p.y,
        vx: Math.cos(a) * st.shotSpeed,
        vy: Math.sin(a) * st.shotSpeed,
        r: 2 + st.shotSize,
        dmg: st.damage,
        life: Math.ceil(st.range / st.shotSpeed),
        pierce: st.pierce,
        bounce: st.bounce,
        homing: st.homing,
        hit: [],
      });
    }
    p.fireCd = st.fireCooldown;
    events.push({ type: 'fire', n });
  }

  // --- enemies
  for (const e of sim.enemies) updateEnemy(content, sim, e, flow, events);
  // Keep foes from stacking on one spot.
  for (let i = 0; i < sim.enemies.length; i++)
    for (let j = i + 1; j < sim.enemies.length; j++) {
      const a = sim.enemies[i]!;
      const b = sim.enemies[j]!;
      const d = dist(a.x, a.y, b.x, b.y);
      const min = a.r + b.r;
      if (d > 0 && d < min) {
        const push = (min - d) / 2;
        const ux = (a.x - b.x) / d;
        const uy = (a.y - b.y) / d;
        if (!a.boss) moveCircle(sim.tiles, a, wallR(a), ux * push, uy * push);
        if (!b.boss) moveCircle(sim.tiles, b, wallR(b), -ux * push, -uy * push);
      }
    }

  // --- orbit leaves
  if (st.orbit > 0) {
    for (const lf of orbitLeaves(sim)) {
      for (const e of sim.enemies) {
        if (e.orbitCd > 0 || e.state === 'sprout' || e.state === 'swell') continue;
        if (dist(lf.x, lf.y, e.x, e.y) < e.r + 5) {
          e.orbitCd = 24;
          damageEnemy(content, sim, e, st.damage, events);
        }
      }
      sim.spores = sim.spores.filter((s) => dist(lf.x, lf.y, s.x, s.y) > s.r + 5);
    }
  }

  // --- dash damage
  if (p.dashT > 0 && st.dashDamage > 0)
    for (const e of sim.enemies) {
      if (e.dashHit === p.dashes || e.state === 'sprout' || e.state === 'swell') continue;
      if (dist(p.x, p.y, e.x, e.y) < p.r + e.r + 2) {
        e.dashHit = p.dashes;
        damageEnemy(content, sim, e, st.dashDamage, events);
      }
    }

  // --- thorns
  for (const s of sim.shots) {
    if (s.homing > 0) {
      let tgt: Enemy | null = null;
      let best = 90;
      for (const e of sim.enemies) {
        if (e.state === 'sprout' || e.state === 'swell' || s.hit.includes(e.id)) continue;
        const d = dist(s.x, s.y, e.x, e.y);
        if (d < best) (best = d), (tgt = e);
      }
      if (tgt) {
        const sp = Math.hypot(s.vx, s.vy);
        const cur = Math.atan2(s.vy, s.vx);
        const want = Math.atan2(tgt.y - s.y, tgt.x - s.x);
        let d = want - cur;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        const turn = Math.max(-0.07 * s.homing, Math.min(0.07 * s.homing, d));
        s.vx = Math.cos(cur + turn) * sp;
        s.vy = Math.sin(cur + turn) * sp;
      }
    }
    s.x += s.vx;
    s.y += s.vy;
    s.life--;
    if (solidAt(sim.tiles, Math.floor(s.x / TILE), Math.floor(s.y / TILE))) s.life = 0;
    if (s.life <= 0) continue;
    for (const e of sim.enemies) {
      if (e.state === 'sprout' || e.state === 'swell' || s.hit.includes(e.id)) continue;
      if (dist(s.x, s.y, e.x, e.y) >= e.r + s.r) continue;
      s.hit.push(e.id);
      if (st.poison > 0) e.poison += 3 * st.poison;
      damageEnemy(content, sim, e, s.dmg, events);
      if (s.pierce > 0) s.pierce--;
      else if (s.bounce > 0) {
        s.bounce--;
        let tgt: Enemy | null = null;
        let best = 130;
        for (const o of sim.enemies) {
          if (o === e || o.hp <= 0 || o.state === 'sprout' || o.state === 'swell' || s.hit.includes(o.id)) continue;
          const d = dist(s.x, s.y, o.x, o.y);
          if (d < best) (best = d), (tgt = o);
        }
        if (tgt) {
          const sp = Math.hypot(s.vx, s.vy);
          s.vx = ((tgt.x - s.x) / best) * sp;
          s.vy = ((tgt.y - s.y) / best) * sp;
          s.life = Math.max(s.life, Math.ceil(best / sp) + 4);
        } else s.life = 0;
      } else s.life = 0;
      break;
    }
  }
  sim.shots = sim.shots.filter((s) => s.life > 0);

  // --- poison
  for (const e of sim.enemies) {
    if (e.poison > 0 && e.hp > 0 && ++e.poisonT >= TICK_HZ) {
      e.poisonT = 0;
      const d = Math.ceil(e.poison / 3);
      e.poison -= d;
      damageEnemy(content, sim, e, d, events);
    }
  }

  // --- spores
  for (const s of sim.spores) {
    s.x += s.vx;
    s.y += s.vy;
    s.life--;
    if (solidAt(sim.tiles, Math.floor(s.x / TILE), Math.floor(s.y / TILE))) s.life = 0;
    if (s.life > 0 && dist(s.x, s.y, p.x, p.y) < s.r + p.r - 1 && canBeHurt(sim)) {
      s.life = 0;
      hurt(content, sim, 1, s.from, events);
    }
  }
  sim.spores = sim.spores.filter((s) => s.life > 0);

  // --- contact damage
  for (const e of sim.enemies) {
    if (e.state === 'sprout' || e.state === 'swell' || !canBeHurt(sim)) continue;
    if (dist(e.x, e.y, p.x, p.y) < e.r + p.r - 1) hurt(content, sim, enemyDef(content, e.type).contact, e.type, events);
  }

  // --- removals, pickups, room clear
  sim.enemies = sim.enemies.filter((e) => !(e.hp <= 0 && e.state !== 'swell'));
  if (sim.phase !== 'play') return events;
  const room = sim.roomStates[sim.room]!;
  if (sim.tutorial === 'throw' && sim.enemies.length === 0) setTutorial(sim, 'dash', events);
  if (!room.cleared && sim.enemies.length === 0 && (sim.tutorial === 'done' || sim.tutorial === 'dash' || sim.room !== sim.floor.start)) {
    const node = sim.floor.rooms[sim.room]!;
    const fd = floorDef(content, sim);
    if (node.kind !== 'start' && node.kind !== 'boss' && room.wave + 1 < fd.waves) {
      room.wave++;
      spawnWave(content, sim, events);
    } else if (node.kind === 'boss') {
      // Unreachable: the boss kill wins the run below.
    } else {
      room.cleared = true;
      sim.run.roomsCleared++;
      sim.tiles = roomTiles(content, sim);
      events.push({ type: 'clear', room: sim.room });
      if (node.kind !== 'start' && rand(sim) < content.drops.clearHeartChance) sim.pickups.push({ id: sim.nextId++, kind: 'heart', x: p.x + (p.x < ROOM_PX.w / 2 ? 24 : -24), y: p.y, value: 1 });
    }
  }
  const taken = new Set<number>();
  for (const k of sim.pickups) {
    const d = dist(k.x, k.y, p.x, p.y);
    const wanted = k.kind === 'amber' || p.hp < st.maxHp;
    if (wanted && (d < MAGNET_R || (room.cleared && d < 400))) {
      const sp = room.cleared ? 3.2 : 1.6;
      k.x += ((p.x - k.x) / Math.max(1, d)) * Math.min(sp, d);
      k.y += ((p.y - k.y) / Math.max(1, d)) * Math.min(sp, d);
    }
    if (wanted && d < p.r + 5) {
      taken.add(k.id);
      if (k.kind === 'heart') p.hp = Math.min(st.maxHp, p.hp + k.value);
      else sim.run.amber += k.value;
      events.push({ type: 'pickup', kind: k.kind, value: k.value });
    }
  }
  if (taken.size) sim.pickups = sim.pickups.filter((k) => !taken.has(k.id));

  // --- shrine altar and stairs (room centre)
  const node = sim.floor.rooms[sim.room]!;
  const atCentre = dist(p.x, p.y, CX * TILE + TILE / 2, CY * TILE + TILE / 2) < 11;
  if (node.kind === 'shrine' && !room.altarUsed && atCentre) {
    room.altarUsed = true;
    openChoice(content, sim, 'shrine', events);
  } else if (node.kind === 'exit' && room.cleared && atCentre) {
    sim.run.floorsCleared++;
    openChoice(content, sim, 'stairs', events);
    if (sim.phase === 'play') enterFloor(content, sim, sim.floorIndex + 1, events);
  }
  return events;
}

function setTutorial(sim: Sim, step: TutorialStep, events: SimEvent[]): void {
  sim.tutorial = step;
  events.push({ type: 'tutorial', step });
}

function canBeHurt(sim: Sim): boolean {
  return sim.player.iframes <= 0 && sim.player.dashT <= 0 && sim.phase === 'play';
}

function doorUnder(sim: Sim): Side | null {
  const p = sim.player;
  if (p.x < TILE * 0.6) return 'w';
  if (p.x > ROOM_PX.w - TILE * 0.6) return 'e';
  if (p.y < TILE * 0.6) return 'n';
  if (p.y > ROOM_PX.h - TILE * 0.6) return 's';
  return null;
}

export function orbitLeaves(sim: Sim): { x: number; y: number }[] {
  const n = Math.round(sim.stats.orbit);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = sim.tick * 0.075 + (i * Math.PI * 2) / n;
    out.push({ x: sim.player.x + Math.cos(a) * ORBIT_R, y: sim.player.y + Math.sin(a) * ORBIT_R });
  }
  return out;
}

function hurt(content: Content, sim: Sim, dmg: number, by: string, events: SimEvent[]): void {
  const p = sim.player;
  if (dmg <= 0) return;
  p.hp -= dmg;
  p.iframes = content.player.iframes;
  sim.run.damageTaken += dmg;
  events.push({ type: 'hurt', dmg, hp: Math.max(0, p.hp), by });
  if (sim.stats.thornCoat > 0) {
    events.push({ type: 'thorncoat', x: p.x, y: p.y });
    for (const e of sim.enemies) {
      if (e.state === 'sprout' || e.state === 'swell') continue;
      const d = dist(e.x, e.y, p.x, p.y);
      if (d < 52) {
        damageEnemy(content, sim, e, sim.stats.thornCoat, events);
        if (!e.boss && d > 0) moveCircle(sim.tiles, e, wallR(e), ((e.x - p.x) / d) * 14, ((e.y - p.y) / d) * 14);
      }
    }
  }
  if (p.hp > 0) return;
  if (p.revive > 0) {
    p.revive--;
    p.hp = Math.min(3, sim.stats.maxHp);
    p.iframes = 150;
    sim.spores = [];
    events.push({ type: 'revive' });
    return;
  }
  p.hp = 0;
  sim.phase = 'dead';
  sim.run.deathBy = by;
  events.push({ type: 'dead', by });
}

function damageEnemy(content: Content, sim: Sim, e: Enemy, dmg: number, events: SimEvent[]): void {
  if (e.hp <= 0 || e.state === 'sprout' || e.state === 'swell') return;
  e.hp -= dmg;
  e.flash = 6;
  events.push({ type: 'hit', x: e.x, y: e.y, enemy: e.type, dmg });
  if (e.hp > 0) return;
  const def = enemyDef(content, e.type);
  sim.run.kills++;
  sim.run.killsByType[e.type] = (sim.run.killsByType[e.type] ?? 0) + 1;
  events.push({ type: 'kill', x: e.x, y: e.y, enemy: e.type });
  const amber = Math.round(def.amber * sim.stats.amberGain);
  if (amber > 0) sim.pickups.push({ id: sim.nextId++, kind: 'amber', x: e.x, y: e.y, value: amber });
  if (!e.boss && rand(sim) < content.drops.heartChance) sim.pickups.push({ id: sim.nextId++, kind: 'heart', x: e.x + 4, y: e.y + 4, value: 1 });
  if (sim.stats.leech > 0) {
    sim.killsSinceLeech++;
    const every = Math.max(4, 13 - 3 * sim.stats.leech);
    if (sim.killsSinceLeech >= every) {
      sim.killsSinceLeech = 0;
      sim.player.hp = Math.min(sim.stats.maxHp, sim.player.hp + 1);
      events.push({ type: 'pickup', kind: 'heart', value: 1 });
    }
  }
  if (def.behaviour === 'bloater') {
    e.state = 'swell';
    e.t = def.params.swell ?? 30;
  }
  if (e.boss) {
    // The run ends on the spot: collect the amber still lying around, the boss's included.
    for (const k of sim.pickups) if (k.kind === 'amber') sim.run.amber += k.value;
    sim.pickups = [];
    sim.run.bossDefeated = true;
    sim.run.floorsCleared++;
    sim.roomStates[sim.room]!.cleared = true;
    sim.spores = [];
    for (const o of sim.enemies) if (o !== e) o.hp = 0;
    sim.phase = 'won';
    events.push({ type: 'won' });
  }
}

function sporeRing(sim: Sim, x: number, y: number, n: number, speed: number, offset: number, from: string, events: SimEvent[]): void {
  for (let i = 0; i < n; i++) {
    const a = offset + (i * Math.PI * 2) / n;
    sim.spores.push({ id: sim.nextId++, x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, r: 3, life: 400, from });
  }
  events.push({ type: 'spores', n, x, y });
}

function walk(sim: Sim, e: Enemy, flow: Int16Array | null, speed: number, away = false): void {
  const p = sim.player;
  let tx = p.x - e.x;
  let ty = p.y - e.y;
  const c = Math.floor(e.x / TILE);
  const r = Math.floor(e.y / TILE);
  const here = flow ? flow[r * COLS + c]! : -1;
  if (!away && flow && here > 1) {
    // Step toward the neighbouring tile closest to the player.
    let best = here;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const v = flow[(r + dy) * COLS + (c + dx)];
      if (v !== undefined && v >= 0 && v < best && !solidAt(sim.tiles, c + dx, r + dy)) {
        best = v;
        tx = (c + dx) * TILE + TILE / 2 - e.x;
        ty = (r + dy) * TILE + TILE / 2 - e.y;
      }
    }
  }
  const d = Math.hypot(tx, ty);
  if (d < 0.01) return;
  const s = away ? -speed : speed;
  moveCircle(sim.tiles, e, wallR(e), (tx / d) * s, (ty / d) * s);
}

function updateEnemy(content: Content, sim: Sim, e: Enemy, flow: Int16Array | null, events: SimEvent[]): void {
  if (e.flash > 0) e.flash--;
  if (e.orbitCd > 0) e.orbitCd--;
  const def = enemyDef(content, e.type);
  const P = def.params;
  const p = sim.player;
  const d = dist(e.x, e.y, p.x, p.y);
  if (e.state === 'sprout') {
    if (--e.t <= 0) e.state = 'move';
    return;
  }
  if (e.state === 'swell') {
    if (--e.t <= 0) {
      sporeRing(sim, e.x, e.y, P.burst ?? 8, P.shotSpeed ?? 1, (sim.tick % 8) * 0.2, e.type, events);
      e.state = 'move'; // removed this tick (hp <= 0)
    }
    return;
  }
  if (e.hp <= 0) return;
  switch (def.behaviour) {
    case 'chase':
    case 'bloater':
      walk(sim, e, flow, e.speed);
      return;
    case 'shooter': {
      if (e.state === 'windup') {
        if (--e.t <= 0) {
          const a = Math.atan2(p.y - e.y, p.x - e.x);
          const sp = P.shotSpeed ?? 1.5;
          sim.spores.push({ id: sim.nextId++, x: e.x, y: e.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3, life: 360, from: e.type });
          events.push({ type: 'spores', n: 1, x: e.x, y: e.y });
          e.state = 'move';
          e.cd = Math.floor((P.fireEvery ?? 120) * (0.8 + rand(sim) * 0.4));
        }
        return;
      }
      // Keep a distance while the player is in sight; come around rocks when not.
      const keep = P.keepAway ?? 90;
      const sees = lineOfSight(sim.tiles, e.x, e.y, p.x, p.y);
      if (!sees || d > keep + 50) walk(sim, e, flow, e.speed);
      else if (d < keep) walk(sim, e, flow, e.speed, true);
      if (e.cd > 0) e.cd--;
      if (e.cd <= 0 && sees) {
        e.state = 'windup';
        e.t = P.windup ?? 24;
        events.push({ type: 'windup', enemy: e.type, x: e.x, y: e.y });
      }
      return;
    }
    case 'charger': {
      if (e.state === 'windup') {
        // Aim during the first half of the windup, then commit.
        if (e.t > (P.windup ?? 40) / 2 && d > 0) {
          e.dx = (p.x - e.x) / d;
          e.dy = (p.y - e.y) / d;
        }
        if (--e.t <= 0) {
          e.state = 'charge';
          e.t = P.chargeTicks ?? 30;
        }
        return;
      }
      if (e.state === 'charge') {
        const blocked = moveCircle(sim.tiles, e, wallR(e), e.dx * (P.chargeSpeed ?? 3), e.dy * (P.chargeSpeed ?? 3));
        if (--e.t <= 0 || blocked) {
          e.state = 'rest';
          e.t = P.rest ?? 60;
        }
        return;
      }
      if (e.state === 'rest') {
        if (--e.t <= 0) e.state = 'move';
        return;
      }
      walk(sim, e, flow, e.speed);
      if (e.cd > 0) e.cd--;
      else if (d < (P.sight ?? 150)) {
        e.state = 'windup';
        e.t = P.windup ?? 40;
        e.dx = (p.x - e.x) / Math.max(1, d);
        e.dy = (p.y - e.y) / Math.max(1, d);
        e.cd = 40;
        events.push({ type: 'windup', enemy: e.type, x: e.x, y: e.y });
      }
      return;
    }
    case 'boss': {
      const frac = e.hp / e.maxHp;
      const phase = frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
      if (e.state === 'ring') {
        if (--e.t <= 0) {
          sporeRing(sim, e.x, e.y, (P.ring ?? 12) + (phase - 1) * 2, P.shotSpeed ?? 1.2, sim.tick * 0.37, e.type, events);
          e.state = 'move';
          e.cd = P.ringEvery ?? 150;
        }
        return;
      }
      if (e.state === 'windup') {
        if (e.t > (P.chargeWindup ?? 48) / 2 && d > 0) {
          e.dx = (p.x - e.x) / d;
          e.dy = (p.y - e.y) / d;
        }
        if (--e.t <= 0) {
          e.state = 'bosscharge';
          e.t = P.chargeTicks ?? 40;
        }
        return;
      }
      if (e.state === 'bosscharge') {
        const blocked = moveCircle(sim.tiles, e, wallR(e), e.dx * (P.chargeSpeed ?? 3), e.dy * (P.chargeSpeed ?? 3));
        if (--e.t <= 0 || blocked) {
          e.state = 'move';
          e.cd3 = P.chargeEvery ?? 260;
          if (blocked) sporeRing(sim, e.x, e.y, 6, (P.shotSpeed ?? 1.2) * 0.8, 0, e.type, events);
        }
        return;
      }
      walk(sim, e, flow, e.speed * (phase === 3 ? 1.3 : 1));
      if (--e.cd <= 0) {
        e.state = 'ring';
        e.t = P.ringWindup ?? 36;
        events.push({ type: 'windup', enemy: e.type, x: e.x, y: e.y });
        return;
      }
      if (phase >= 2 && --e.cd2 <= 0) {
        e.cd2 = P.summonEvery ?? 300;
        const def2 = enemyDef(content, def.summons!);
        const living = sim.enemies.filter((o) => !o.boss && o.hp > 0).length;
        for (let i = 0; i < (P.summon ?? 2) && living + i < 6; i++) {
          const a = rand(sim) * Math.PI * 2;
          const m = makeEnemy(content, sim, def2, e.x, e.y, 1, 1);
          moveCircle(sim.tiles, m, wallR(m), Math.cos(a) * 34, Math.sin(a) * 34);
          sim.enemies.push(m);
        }
        events.push({ type: 'spawn', count: P.summon ?? 2, boss: false });
      }
      if (phase >= 3 && --e.cd3 <= 0) {
        e.state = 'windup';
        e.t = P.chargeWindup ?? 48;
        events.push({ type: 'windup', enemy: e.type, x: e.x, y: e.y });
      }
      return;
    }
  }
}

// ---------------------------------------------------------------- read-only views

export interface RunSummary {
  result: 'won' | 'dead' | 'running';
  mode: string;
  seed: number;
  floorReached: number;
  floorName: string;
  minutes: number;
  kills: number;
  killsByType: Record<string, number>;
  amber: number;
  damageTaken: number;
  roomsCleared: number;
  upgrades: { id: string; name: string; stacks: number }[];
  deathBy: string | null;
}

export function summary(content: Content, sim: Sim): RunSummary {
  return {
    result: sim.phase === 'won' ? 'won' : sim.phase === 'dead' ? 'dead' : 'running',
    mode: sim.mode,
    seed: sim.seed,
    floorReached: sim.floorIndex + 1,
    floorName: sim.floorName,
    minutes: Math.round((sim.run.playTicks / TICK_HZ / 60) * 10) / 10,
    kills: sim.run.kills,
    killsByType: { ...sim.run.killsByType },
    amber: sim.run.amber,
    damageTaken: sim.run.damageTaken,
    roomsCleared: sim.run.roomsCleared,
    upgrades: Object.entries(sim.upgrades).map(([id, stacks]) => ({ id, name: content.upgrades.find((u) => u.id === id)?.name ?? id, stacks })),
    deathBy: sim.run.deathBy ? (content.enemies.find((e) => e.id === sim.run.deathBy)?.name ?? sim.run.deathBy) : null,
  };
}
