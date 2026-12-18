// Every tunable number and every piece of content lives in content/: enemies.json, upgrades.json,
// unlocks.json, run.json (player, modes, floors) and rooms.txt (room layouts). This file
// validates them together (at build time through the vite plugin, in `npm run content`, and in
// the logic tests) and gives them types. The engine only knows behaviours and stat names; which
// enemies, upgrades and floors exist, and their numbers, is data.

import { fnv1a } from './rng.ts';

export const ROOM_W = 27; // interior columns (the outer wall adds one on each side)
export const ROOM_H = 13; // interior rows

export type Behaviour = 'chase' | 'shooter' | 'charger' | 'bloater' | 'boss';
export const BEHAVIOURS: readonly Behaviour[] = ['chase', 'shooter', 'charger', 'bloater', 'boss'];
/** Params each behaviour reads (all numbers). */
export const BEHAVIOUR_PARAMS: Record<Behaviour, readonly string[]> = {
  chase: [],
  shooter: ['keepAway', 'fireEvery', 'windup', 'shotSpeed'],
  charger: ['sight', 'windup', 'chargeSpeed', 'chargeTicks', 'rest'],
  bloater: ['swell', 'burst', 'shotSpeed'],
  boss: ['ringEvery', 'ringWindup', 'ring', 'shotSpeed', 'summonEvery', 'summon', 'chargeEvery', 'chargeWindup', 'chargeSpeed', 'chargeTicks'],
};

/** Stats an upgrade may change. `add` stats add, `mul` stats multiply. */
export const ADD_STATS = ['shots', 'damage', 'shotSize', 'pierce', 'bounce', 'maxHp', 'heal', 'dashDamage', 'leech', 'poison', 'orbit', 'thornCoat', 'revive', 'homing'] as const;
export const MUL_STATS = ['fireCooldown', 'speed', 'dashCooldown', 'range', 'shotSpeed', 'amberGain'] as const;
export type AddStat = (typeof ADD_STATS)[number];
export type MulStat = (typeof MUL_STATS)[number];

export interface EnemyDef {
  id: string;
  name: string;
  behaviour: Behaviour;
  hp: number;
  speed: number;
  radius: number;
  contact: number;
  cost: number;
  amber: number;
  params: Record<string, number>;
  summons?: string;
}

export type Effect = { stat: AddStat; add: number } | { stat: MulStat; mul: number };

export interface UpgradeDef {
  id: string;
  name: string;
  text: string;
  max: number;
  weight: number;
  requires?: string;
  effects: Effect[];
}

export interface UnlockDef {
  id: string;
  name: string;
  text: string;
  cost: number;
  effects: { startMaxHp?: number; startUpgrades?: number; extraChoices?: number };
}

export interface PlayerDef {
  hp: number;
  speed: number;
  radius: number;
  fireCooldown: number;
  damage: number;
  shotSpeed: number;
  range: number;
  dashSpeed: number;
  dashTicks: number;
  dashCooldown: number;
  iframes: number;
}

export type RoomKind = 'start' | 'combat' | 'shrine' | 'exit' | 'boss';
export const ROOM_KINDS: readonly RoomKind[] = ['start', 'combat', 'shrine', 'exit', 'boss'];

export interface RoomTemplate {
  name: string;
  kinds: RoomKind[];
  /** ROOM_H strings of ROOM_W chars: '.' floor, '#' rock. */
  cells: string[];
}

export interface FloorDef {
  id: string;
  name: string;
  rooms: number;
  points: [number, number];
  waves: number;
  pool: string[];
  hpScale: number;
  speedScale: number;
  exit: 'stairs' | 'boss';
  boss?: string;
  palette: number;
}

export interface ModeDef {
  id: string;
  name: string;
  text: string;
  floors: string[];
  bossHpScale: number;
}

export interface Content {
  title: string;
  player: PlayerDef;
  choices: number;
  drops: { heartChance: number; clearHeartChance: number };
  spawnGrace: number;
  modes: ModeDef[];
  floors: FloorDef[];
  enemies: EnemyDef[];
  upgrades: UpgradeDef[];
  unlocks: UnlockDef[];
  rooms: RoomTemplate[];
  /** Stable hash of the validated content. */
  fingerprint: string;
}

export interface RawContent {
  enemies: unknown;
  upgrades: unknown;
  unlocks: unknown;
  run: unknown;
  rooms: string;
}

export class ContentError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`content: ${problems.length} problem(s)\n  - ${problems.join('\n  - ')}`);
    this.name = 'ContentError';
    this.problems = problems;
  }
}

const ID = /^[a-z][a-z0-9-]{0,23}$/;

/** Parse rooms.txt. Problems are pushed to `p`. */
export function parseRooms(text: string, p: string[], file = 'rooms.txt'): RoomTemplate[] {
  const rooms: RoomTemplate[] = [];
  let cur: RoomTemplate | null = null;
  let curLine = 0;
  const lines = text.split(/\r?\n/);
  const finish = () => {
    if (!cur) return;
    checkRoom(cur, p, `${file}:${curLine} (${cur.name})`);
    rooms.push(cur);
  };
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (line === '' || line.startsWith(';')) return;
    if (line.startsWith('==')) {
      finish();
      const [name, ...kinds] = line.slice(2).trim().split(/\s+/);
      curLine = i + 1;
      cur = { name: name ?? '?', kinds: [], cells: [] };
      if (!name || !ID.test(name)) p.push(`${file}:${i + 1}: room name '${name ?? ''}' must be lowercase letters, digits or dashes`);
      for (const k of kinds) {
        if ((ROOM_KINDS as readonly string[]).includes(k)) cur.kinds.push(k as RoomKind);
        else p.push(`${file}:${i + 1}: unknown room kind '${k}' (kinds: ${ROOM_KINDS.join(', ')})`);
      }
      if (cur.kinds.length === 0) p.push(`${file}:${i + 1}: room '${name}' needs at least one kind`);
      return;
    }
    if (!cur) {
      p.push(`${file}:${i + 1}: map row before any '== name kinds' header`);
      return;
    }
    const bad = line.replace(/[.#]/g, '');
    if (bad.length > 0) p.push(`${file}:${i + 1}: unknown character '${bad[0]}' (use '.' floor, '#' rock)`);
    if (line.length !== ROOM_W) p.push(`${file}:${i + 1}: row is ${line.length} wide, rooms are ${ROOM_W}`);
    (cur as RoomTemplate).cells.push(line);
  });
  finish();
  if (rooms.length === 0) p.push(`${file}: no rooms`);
  for (const k of ROOM_KINDS) if (!rooms.some((r) => r.kinds.includes(k))) p.push(`${file}: no room can be a '${k}' room`);
  if (new Set(rooms.map((r) => r.name)).size !== rooms.length) p.push(`${file}: room names must be unique`);
  return rooms;
}

/** Interior cells next to each door, and the centre: these must be floor. */
export const DOOR_APPROACH: Record<'n' | 's' | 'w' | 'e', [number, number][]> = {
  n: [[12, 0], [13, 0], [14, 0]],
  s: [[12, ROOM_H - 1], [13, ROOM_H - 1], [14, ROOM_H - 1]],
  w: [[0, 5], [0, 6], [0, 7]],
  e: [[ROOM_W - 1, 5], [ROOM_W - 1, 6], [ROOM_W - 1, 7]],
};

function checkRoom(r: RoomTemplate, p: string[], where: string): void {
  if (r.cells.length !== ROOM_H) {
    p.push(`${where}: has ${r.cells.length} rows, rooms are ${ROOM_H}`);
    return;
  }
  const floor = (x: number, y: number) => r.cells[y]?.[x] === '.';
  for (const [side, cells] of Object.entries(DOOR_APPROACH))
    for (const [x, y] of cells) if (!floor(x, y)) p.push(`${where}: the ${side} door approach (${x},${y}) is blocked`);
  const cx = Math.floor(ROOM_W / 2);
  const cy = Math.floor(ROOM_H / 2);
  if (!floor(cx, cy)) p.push(`${where}: the centre (${cx},${cy}) is blocked`);
  // Every floor cell must connect to the centre.
  const seen = new Set<number>();
  const q: [number, number][] = [[cx, cy]];
  seen.add(cy * ROOM_W + cx);
  while (q.length) {
    const [x, y] = q.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= ROOM_W || ny >= ROOM_H || !floor(nx, ny) || seen.has(ny * ROOM_W + nx)) continue;
      seen.add(ny * ROOM_W + nx);
      q.push([nx, ny]);
    }
  }
  let total = 0;
  for (let y = 0; y < ROOM_H; y++) for (let x = 0; x < ROOM_W; x++) if (floor(x, y)) total++;
  if (seen.size !== total) p.push(`${where}: ${total - seen.size} floor cell(s) cannot be reached from the centre`);
}

/** Validate all content. Throws ContentError listing every problem found. */
export function parseContent(raw: RawContent): Content {
  const p: string[] = [];
  const num = (v: unknown, path: string, min: number, max: number, int = false): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) {
      p.push(`${path} must be a ${int ? 'whole number' : 'number'} ${min}..${max}, found ${JSON.stringify(v)}`);
      return min;
    }
    return v;
  };
  const str = (v: unknown, path: string): string => {
    if (typeof v !== 'string' || v.trim() === '') {
      p.push(`${path} must be a non-empty string`);
      return '?';
    }
    return v;
  };
  const id = (v: unknown, path: string): string => {
    const s = str(v, path);
    if (s !== '?' && !ID.test(s)) p.push(`${path} '${s}' must be lowercase letters, digits or dashes`);
    return s;
  };
  const obj = (v: unknown, path: string): Record<string, unknown> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      p.push(`${path} must be an object`);
      return {};
    }
    return v as Record<string, unknown>;
  };
  const list = (v: unknown, path: string): unknown[] => {
    if (!Array.isArray(v) || v.length === 0) {
      p.push(`${path} must be a non-empty list`);
      return [];
    }
    return v;
  };
  const unique = (ids: string[], what: string) => {
    const seen = new Set<string>();
    for (const i of ids) {
      if (seen.has(i)) p.push(`${what} id '${i}' is used twice`);
      seen.add(i);
    }
  };

  // enemies.json
  const enemies: EnemyDef[] = list(obj(raw.enemies, 'enemies.json').enemies, 'enemies.json: enemies').map((x, i) => {
    const r = obj(x, `enemies[${i}]`);
    const where = `enemies[${i}]`;
    const behaviour = r.behaviour as Behaviour;
    if (!BEHAVIOURS.includes(behaviour)) p.push(`${where}.behaviour '${String(r.behaviour)}' is not one of ${BEHAVIOURS.join(', ')}`);
    const params: Record<string, number> = {};
    const rp = obj(r.params ?? {}, `${where}.params`);
    for (const k of BEHAVIOUR_PARAMS[behaviour] ?? []) params[k] = num(rp[k], `${where}.params.${k}`, 0, 10000);
    for (const k of Object.keys(rp)) if (!(BEHAVIOUR_PARAMS[behaviour] ?? []).includes(k)) p.push(`${where}.params.${k} is not read by the '${behaviour}' behaviour`);
    const e: EnemyDef = {
      id: id(r.id, `${where}.id`),
      name: str(r.name, `${where}.name`),
      behaviour,
      hp: num(r.hp, `${where}.hp`, 1, 100000),
      speed: num(r.speed, `${where}.speed`, 0, 8),
      radius: num(r.radius, `${where}.radius`, 2, 30),
      contact: num(r.contact, `${where}.contact`, 0, 10, true),
      cost: num(r.cost, `${where}.cost`, 0, 100, true),
      amber: num(r.amber, `${where}.amber`, 0, 1000, true),
      params,
    };
    if (r.summons !== undefined) e.summons = id(r.summons, `${where}.summons`);
    return e;
  });
  unique(enemies.map((e) => e.id), 'enemy');
  const enemyIds = new Set(enemies.map((e) => e.id));
  for (const e of enemies) {
    if (e.behaviour === 'boss' && !e.summons) p.push(`enemy '${e.id}': a boss needs 'summons' (an enemy id)`);
    if (e.summons && !enemyIds.has(e.summons)) p.push(`enemy '${e.id}' summons unknown enemy '${e.summons}'`);
    if (e.behaviour !== 'boss' && e.cost < 1) p.push(`enemy '${e.id}': cost must be at least 1 (it is spent from a room's points)`);
  }

  // unlocks.json
  const unlocks: UnlockDef[] = list(obj(raw.unlocks, 'unlocks.json').unlocks, 'unlocks.json: unlocks').map((x, i) => {
    const r = obj(x, `unlocks[${i}]`);
    const ef = obj(r.effects ?? {}, `unlocks[${i}].effects`);
    const effects: UnlockDef['effects'] = {};
    for (const [k, v] of Object.entries(ef)) {
      if (k === 'startMaxHp' || k === 'startUpgrades' || k === 'extraChoices') effects[k] = num(v, `unlocks[${i}].effects.${k}`, 1, 5, true);
      else p.push(`unlocks[${i}].effects.${k} is not a known unlock effect (startMaxHp, startUpgrades, extraChoices)`);
    }
    return { id: id(r.id, `unlocks[${i}].id`), name: str(r.name, `unlocks[${i}].name`), text: str(r.text, `unlocks[${i}].text`), cost: num(r.cost, `unlocks[${i}].cost`, 1, 100000, true), effects };
  });
  unique(unlocks.map((u) => u.id), 'unlock');
  const unlockIds = new Set(unlocks.map((u) => u.id));

  // upgrades.json
  const upgrades: UpgradeDef[] = list(obj(raw.upgrades, 'upgrades.json').upgrades, 'upgrades.json: upgrades').map((x, i) => {
    const r = obj(x, `upgrades[${i}]`);
    const where = `upgrades[${i}]`;
    const effects: Effect[] = list(r.effects, `${where}.effects`).map((y, j) => {
      const ef = obj(y, `${where}.effects[${j}]`);
      const stat = ef.stat as string;
      if ((ADD_STATS as readonly string[]).includes(stat)) {
        if (ef.mul !== undefined) p.push(`${where}.effects[${j}]: '${stat}' adds; use "add"`);
        return { stat: stat as AddStat, add: num(ef.add, `${where}.effects[${j}].add`, -100, 100) };
      }
      if ((MUL_STATS as readonly string[]).includes(stat)) {
        if (ef.add !== undefined) p.push(`${where}.effects[${j}]: '${stat}' multiplies; use "mul"`);
        return { stat: stat as MulStat, mul: num(ef.mul, `${where}.effects[${j}].mul`, 0.1, 10) };
      }
      p.push(`${where}.effects[${j}].stat '${String(stat)}' is not a known stat (${[...ADD_STATS, ...MUL_STATS].join(', ')})`);
      return { stat: 'damage', add: 0 };
    });
    const u: UpgradeDef = {
      id: id(r.id, `${where}.id`),
      name: str(r.name, `${where}.name`),
      text: str(r.text, `${where}.text`),
      max: num(r.max, `${where}.max`, 1, 9, true),
      weight: num(r.weight, `${where}.weight`, 1, 100, true),
      effects,
    };
    if (r.requires !== undefined) {
      u.requires = id(r.requires, `${where}.requires`);
      if (!unlockIds.has(u.requires)) p.push(`${where}.requires unknown unlock '${u.requires}'`);
    }
    return u;
  });
  unique(upgrades.map((u) => u.id), 'upgrade');

  // run.json
  const run = obj(raw.run, 'run.json');
  const pl = obj(run.player, 'run.player');
  const player: PlayerDef = {
    hp: num(pl.hp, 'run.player.hp', 1, 20, true),
    speed: num(pl.speed, 'run.player.speed', 0.2, 6),
    radius: num(pl.radius, 'run.player.radius', 2, 7),
    fireCooldown: num(pl.fireCooldown, 'run.player.fireCooldown', 2, 120),
    damage: num(pl.damage, 'run.player.damage', 1, 100),
    shotSpeed: num(pl.shotSpeed, 'run.player.shotSpeed', 0.5, 10),
    range: num(pl.range, 'run.player.range', 20, 500),
    dashSpeed: num(pl.dashSpeed, 'run.player.dashSpeed', 1, 8),
    dashTicks: num(pl.dashTicks, 'run.player.dashTicks', 1, 60, true),
    dashCooldown: num(pl.dashCooldown, 'run.player.dashCooldown', 1, 600),
    iframes: num(pl.iframes, 'run.player.iframes', 0, 300, true),
  };
  const floors: FloorDef[] = list(run.floors, 'run.floors').map((x, i) => {
    const r = obj(x, `floors[${i}]`);
    const where = `floors[${i}]`;
    const pts = Array.isArray(r.points) ? r.points : [];
    const points: [number, number] = [num(pts[0], `${where}.points[0]`, 1, 100, true), num(pts[1], `${where}.points[1]`, 1, 100, true)];
    if (points[1] < points[0]) p.push(`${where}.points must be [min, max]`);
    const pool = list(r.pool, `${where}.pool`).map((v, j) => id(v, `${where}.pool[${j}]`));
    for (const e of pool) {
      const def = enemies.find((d) => d.id === e);
      if (!def) p.push(`${where}.pool has unknown enemy '${e}'`);
      else if (def.behaviour === 'boss') p.push(`${where}.pool: '${e}' is a boss; bosses go in "boss"`);
      else if (def.cost > points[0]) p.push(`${where}.pool: '${e}' costs ${def.cost}, more than the room minimum ${points[0]}`);
    }
    const exit = r.exit === 'boss' ? 'boss' : r.exit === 'stairs' ? 'stairs' : (p.push(`${where}.exit must be "stairs" or "boss"`), 'stairs');
    const f: FloorDef = {
      id: id(r.id, `${where}.id`),
      name: str(r.name, `${where}.name`),
      rooms: num(r.rooms, `${where}.rooms`, 4, 20, true),
      points,
      waves: num(r.waves, `${where}.waves`, 1, 4, true),
      pool,
      hpScale: num(r.hpScale, `${where}.hpScale`, 0.1, 20),
      speedScale: num(r.speedScale, `${where}.speedScale`, 0.2, 3),
      exit,
      palette: num(r.palette, `${where}.palette`, 0, 3, true),
    };
    if (exit === 'boss') {
      const b = id(r.boss, `${where}.boss`);
      f.boss = b;
      if (enemies.find((d) => d.id === b)?.behaviour !== 'boss') p.push(`${where}.boss '${b}' is not an enemy with the boss behaviour`);
    }
    return f;
  });
  unique(floors.map((f) => f.id), 'floor');
  const modes: ModeDef[] = list(run.modes, 'run.modes').map((x, i) => {
    const r = obj(x, `modes[${i}]`);
    const fl = list(r.floors, `modes[${i}].floors`).map((v, j) => id(v, `modes[${i}].floors[${j}]`));
    fl.forEach((f, j) => {
      const def = floors.find((d) => d.id === f);
      if (!def) p.push(`modes[${i}].floors has unknown floor '${f}'`);
      else if (j === fl.length - 1 && def.exit !== 'boss') p.push(`modes[${i}]: the last floor '${f}' must end in a boss (exit "boss"), or the run cannot be won`);
      else if (j < fl.length - 1 && def.exit !== 'stairs') p.push(`modes[${i}]: floor '${f}' ends in a boss but is not the last floor`);
    });
    return { id: id(r.id, `modes[${i}].id`), name: str(r.name, `modes[${i}].name`), text: str(r.text, `modes[${i}].text`), floors: fl, bossHpScale: num(r.bossHpScale, `modes[${i}].bossHpScale`, 0.05, 10) };
  });
  unique(modes.map((m) => m.id), 'mode');
  const drops = obj(run.drops, 'run.drops');
  const choices = num(run.choices, 'run.choices', 1, 5, true);
  if (upgrades.filter((u) => !u.requires).length < choices + 1) p.push(`upgrades: need more than ${choices} upgrades without "requires" to offer a choice`);
  const rooms = parseRooms(raw.rooms, p);

  const content = {
    title: str(run.title, 'run.title'),
    player,
    choices,
    drops: { heartChance: num(drops.heartChance, 'run.drops.heartChance', 0, 1), clearHeartChance: num(drops.clearHeartChance, 'run.drops.clearHeartChance', 0, 1) },
    spawnGrace: num(run.spawnGrace, 'run.spawnGrace', 0, 300, true),
    modes,
    floors,
    enemies,
    upgrades,
    unlocks,
    rooms,
  };
  if (p.length > 0) throw new ContentError(p);
  return { ...content, fingerprint: fnv1a(JSON.stringify(content)) };
}
