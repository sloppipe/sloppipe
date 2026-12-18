// Lumenfold's content: content/*.json, parsed and validated together at build time (vite.config.ts)
// and by the tests. Every problem is listed at once; an invalid file fails the build.

export interface Generator {
  id: string;
  name: string;
  blurb: string;
  /** Price of the first one. */
  cost: number;
  /** Each one owned multiplies the next price by this. */
  growth: number;
  /** Glow per second from one, before multipliers. */
  rate: number;
  colour: string;
}

export type Unlock = { own: [string, number] } | { earned: number } | { taps: number } | { releases: number } | { stars: number };

export type UpgradeEffect =
  | { gen: string; mult: number }
  | { all: number }
  | { tap: number }
  | { tapShare: number }
  | { synergy: string; per: string; pct: number }
  | { kinship: number };

export interface Upgrade {
  id: string;
  name: string;
  text: string;
  cost: number;
  unlock: Unlock;
  effect: UpgradeEffect;
}

export type PerkEffect = { start: [string, number][] } | { tap: number } | { away: number } | { autoTap: number } | { cost: number } | { all: number };

export interface Perk {
  id: string;
  name: string;
  text: string;
  /** Stars. */
  cost: number;
  effect: PerkEffect;
}

export type Need =
  | { tapGlow: number }
  | { own: [string, number] }
  | { rate: number }
  | { upgrades: number }
  | { earned: number }
  | { releases: number }
  | { perks: number }
  | { stars: number }
  | { finale: true };

export interface Goal {
  id: string;
  need: Need;
}

export interface Rules {
  /** Glow per tap before multipliers. */
  tap: number;
  /** Simulation step in ms (glow, goals and unlocks advance in these steps). */
  tickMs: number;
  away: { capHours: number; share: number; panelAfterSeconds: number };
  release: { minEarned: number; divisor: number; power: number; bonusPerStar: number };
  /** Production bonus per finished goal (0.02 = +2%). */
  goalBonus: number;
  finale: { name: string; text: string; cost: number; unlock: Unlock };
}

export interface Content {
  generators: Generator[];
  upgrades: Upgrade[];
  perks: Perk[];
  goals: Goal[];
  rules: Rules;
  /** Short hash of the parsed content, shown in tooling. */
  fingerprint: string;
}

export interface RawContent {
  generators: unknown;
  upgrades: unknown;
  perks: unknown;
  goals: unknown;
  game: unknown;
}

export class ContentError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`content is invalid:\n  ${problems.join('\n  ')}`);
    this.problems = problems;
  }
}

const ID = /^[a-z][a-z0-9-]{0,31}$/;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const pos = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const whole = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function parseContent(raw: RawContent): Content {
  const p: string[] = [];
  const list = (v: unknown, file: string): Obj[] => {
    if (!Array.isArray(v) || v.length === 0) {
      p.push(`${file}: must be a non-empty list`);
      return [];
    }
    return v.map((x, i) => {
      if (!isObj(x)) p.push(`${file}[${i}]: must be an object`);
      return isObj(x) ? x : {};
    });
  };
  const ids = (xs: Obj[], file: string) => {
    const seen = new Set<string>();
    xs.forEach((x, i) => {
      const id = x.id;
      if (typeof id !== 'string' || !ID.test(id)) p.push(`${file}[${i}]: id must be lower-case kebab (got ${JSON.stringify(id)})`);
      else if (seen.has(id)) p.push(`${file}: duplicate id '${id}'`);
      else seen.add(id);
    });
    return seen;
  };
  const text = (x: Obj, k: string, where: string) => {
    if (typeof x[k] !== 'string' || !(x[k] as string).trim()) p.push(`${where}: ${k} must be text`);
  };

  const gens = list(raw.generators, 'generators.json');
  const genIds = ids(gens, 'generators.json');
  gens.forEach((g, i) => {
    const w = `generators.json[${i}] (${String(g.id)})`;
    text(g, 'name', w);
    text(g, 'blurb', w);
    if (!pos(g.cost)) p.push(`${w}: cost must be a positive number`);
    if (!pos(g.rate)) p.push(`${w}: rate must be a positive number`);
    if (typeof g.growth !== 'number' || !(g.growth > 1 && g.growth <= 2)) p.push(`${w}: growth must be above 1 and at most 2`);
    if (typeof g.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(g.colour)) p.push(`${w}: colour must be #rrggbb`);
    if (i > 0 && pos(g.cost) && pos(gens[i - 1]!.cost) && (g.cost as number) <= (gens[i - 1]!.cost as number))
      p.push(`${w}: each creature must cost more than the one before`);
  });
  if (gens.length < 6) p.push(`generators.json: needs at least 6 creatures (has ${gens.length})`);

  const unlock = (u: unknown, w: string) => {
    if (!isObj(u) || Object.keys(u).length !== 1) return void p.push(`${w}: unlock must be one of own, earned, taps, releases, stars`);
    const [k, v] = Object.entries(u)[0]!;
    if (k === 'own') {
      if (!Array.isArray(v) || v.length !== 2 || !genIds.has(v[0] as string) || !whole(v[1]) || (v[1] as number) < 1)
        p.push(`${w}: unlock.own must be [creature id, count >= 1]`);
    } else if (['earned', 'taps', 'releases', 'stars'].includes(k)) {
      if (!pos(v)) p.push(`${w}: unlock.${k} must be a positive number`);
    } else p.push(`${w}: unknown unlock '${k}'`);
  };

  const ups = list(raw.upgrades, 'upgrades.json');
  ids(ups, 'upgrades.json');
  ups.forEach((u, i) => {
    const w = `upgrades.json[${i}] (${String(u.id)})`;
    text(u, 'name', w);
    text(u, 'text', w);
    if (!pos(u.cost)) p.push(`${w}: cost must be a positive number`);
    unlock(u.unlock, w);
    const e = u.effect;
    if (!isObj(e)) return void p.push(`${w}: effect must be an object`);
    if ('gen' in e) {
      if (!genIds.has(e.gen as string)) p.push(`${w}: effect.gen '${String(e.gen)}' is not a creature`);
      if (typeof e.mult !== 'number' || !(e.mult > 1)) p.push(`${w}: effect.mult must be above 1`);
    } else if ('synergy' in e) {
      if (!genIds.has(e.synergy as string) || !genIds.has(e.per as string)) p.push(`${w}: effect.synergy and effect.per must be creatures`);
      if (!pos(e.pct)) p.push(`${w}: effect.pct must be a positive number`);
    } else if ('all' in e || 'tap' in e) {
      const v = 'all' in e ? e.all : e.tap;
      if (typeof v !== 'number' || !(v > 1)) p.push(`${w}: effect multiplier must be above 1`);
    } else if ('tapShare' in e) {
      if (typeof e.tapShare !== 'number' || !(e.tapShare > 0 && e.tapShare < 1)) p.push(`${w}: effect.tapShare must be between 0 and 1`);
    } else if ('kinship' in e) {
      if (!pos(e.kinship)) p.push(`${w}: effect.kinship must be a positive number`);
    } else p.push(`${w}: unknown effect ${JSON.stringify(Object.keys(e))}`);
  });
  if (ups.length < 12) p.push(`upgrades.json: needs at least 12 upgrades (has ${ups.length})`);

  const perks = list(raw.perks, 'perks.json');
  ids(perks, 'perks.json');
  perks.forEach((k, i) => {
    const w = `perks.json[${i}] (${String(k.id)})`;
    text(k, 'name', w);
    text(k, 'text', w);
    if (!whole(k.cost) || (k.cost as number) < 1) p.push(`${w}: cost must be a whole number of stars >= 1`);
    const e = k.effect;
    if (!isObj(e) || Object.keys(e).length !== 1) return void p.push(`${w}: effect must have one key`);
    const [key, v] = Object.entries(e)[0]!;
    if (key === 'start') {
      if (!Array.isArray(v) || !v.every((x) => Array.isArray(x) && genIds.has(x[0] as string) && whole(x[1]))) p.push(`${w}: effect.start must be [[creature id, count], ...]`);
    } else if (key === 'tap' || key === 'all') {
      if (typeof v !== 'number' || !(v > 1)) p.push(`${w}: effect.${key} must be above 1`);
    } else if (key === 'away' || key === 'cost') {
      if (typeof v !== 'number' || !(v > 0 && v <= 1)) p.push(`${w}: effect.${key} must be above 0 and at most 1`);
    } else if (key === 'autoTap') {
      if (!pos(v) || (v as number) > 20) p.push(`${w}: effect.autoTap must be 0..20 taps a second`);
    } else p.push(`${w}: unknown effect '${key}'`);
  });
  if (perks.length < 5) p.push(`perks.json: needs at least 5 perks (has ${perks.length})`);

  const goals = list(raw.goals, 'goals.json');
  ids(goals, 'goals.json');
  goals.forEach((g, i) => {
    const w = `goals.json[${i}] (${String(g.id)})`;
    const n = g.need;
    if (!isObj(n) || Object.keys(n).length !== 1) return void p.push(`${w}: need must have one key`);
    const [k, v] = Object.entries(n)[0]!;
    if (k === 'own') {
      if (!Array.isArray(v) || v.length !== 2 || !genIds.has(v[0] as string) || !whole(v[1]) || (v[1] as number) < 1) p.push(`${w}: need.own must be [creature id, count >= 1]`);
    } else if (k === 'finale') {
      if (v !== true) p.push(`${w}: need.finale must be true`);
    } else if (['tapGlow', 'rate', 'upgrades', 'earned', 'releases', 'perks', 'stars'].includes(k)) {
      if (!pos(v)) p.push(`${w}: need.${k} must be a positive number`);
    } else p.push(`${w}: unknown need '${k}'`);
  });
  const last = goals[goals.length - 1]?.need;
  if (!isObj(last) || last.finale !== true) p.push('goals.json: the last goal must be { "finale": true } (the end of the starter)');

  const game = isObj(raw.game) ? raw.game : (p.push('game.json: must be an object'), {} as Obj);
  if (!pos(game.tap)) p.push('game.json: tap must be a positive number');
  if (!whole(game.tickMs) || (game.tickMs as number) < 10 || (game.tickMs as number) > 1000) p.push('game.json: tickMs must be 10..1000');
  const away = isObj(game.away) ? game.away : {};
  if (!pos(away.capHours) || (away.capHours as number) > 72) p.push('game.json: away.capHours must be 0..72');
  if (typeof away.share !== 'number' || !(away.share > 0 && away.share <= 1)) p.push('game.json: away.share must be above 0 and at most 1');
  if (!whole(away.panelAfterSeconds)) p.push('game.json: away.panelAfterSeconds must be a whole number');
  const rel = isObj(game.release) ? game.release : {};
  for (const k of ['minEarned', 'divisor', 'power', 'bonusPerStar']) if (!pos(rel[k])) p.push(`game.json: release.${k} must be a positive number`);
  if (pos(rel.power) && (rel.power as number) >= 1) p.push('game.json: release.power must be below 1');
  if (typeof game.goalBonus !== 'number' || !(game.goalBonus >= 0 && game.goalBonus <= 1)) p.push('game.json: goalBonus must be 0..1');
  const fin = isObj(game.finale) ? game.finale : {};
  text(fin, 'name', 'game.json finale');
  text(fin, 'text', 'game.json finale');
  if (!pos(fin.cost)) p.push('game.json: finale.cost must be a positive number');
  unlock(fin.unlock, 'game.json finale');

  if (p.length) throw new ContentError(p);
  const body = { generators: gens, upgrades: ups, perks, goals, rules: game } as unknown as Omit<Content, 'fingerprint'>;
  return { ...body, fingerprint: hash(JSON.stringify(body)) };
}

/** Plain words for a goal, from its need (so the text always matches the rule). */
/** English plural of a creature name: Firefly → Fireflies, Moon Moth → Moon Moths. */
export function plural(name: string): string {
  if (/[^aeiou]y$/i.test(name)) return `${name.slice(0, -1)}ies`;
  if (/(s|sh|ch|x|z)$/i.test(name)) return `${name}es`;
  return `${name}s`;
}

export function goalText(c: Content, need: Need, fmt: (n: number) => string): string {
  const gen = (id: string) => c.generators.find((g) => g.id === id)?.name ?? id;
  if ('tapGlow' in need) return `Gather ${fmt(need.tapGlow)} glow by hand`;
  if ('own' in need) return need.own[1] === 1 ? `Keep a ${gen(need.own[0])}` : `Keep ${need.own[1]} ${plural(gen(need.own[0]))}`;
  if ('rate' in need) return `Reach ${fmt(need.rate)} glow a second`;
  if ('upgrades' in need) return need.upgrades === 1 ? 'Buy an upgrade' : `Buy ${need.upgrades} upgrades in one night`;
  if ('earned' in need) return `Gather ${fmt(need.earned)} glow in one night`;
  if ('releases' in need) return need.releases === 1 ? 'Release the light' : `Release the light ${need.releases} times`;
  if ('perks' in need) return need.perks === 1 ? 'Learn a star perk' : `Learn ${need.perks} star perks`;
  if ('stars' in need) return `Earn ${need.stars} stars in all`;
  return `Open the ${c.rules.finale.name}`;
}

export function unlockText(c: Content, u: Unlock, fmt: (n: number) => string): string {
  if ('own' in u) return `at ${u.own[1]} ${plural(c.generators.find((g) => g.id === u.own[0])?.name ?? u.own[0])}`;
  if ('earned' in u) return `after ${fmt(u.earned)} glow in a night`;
  if ('taps' in u) return `after ${u.taps} taps`;
  if ('releases' in u) return 'after a release';
  return `at ${u.stars} stars`;
}
