// Content: content/*.json parsed and validated together. The build (vite plugin), the content
// check and the logic tests all go through parseContent, so a bad file fails early with every
// problem listed. The rules engine only knows the ops and statuses below; everything with a name
// comes from content.

import { fnv1a } from './rng.ts';

export const STATUSES = ['soaked', 'frayed', 'brine', 'swell', 'ballast', 'moored'] as const;
export type StatusId = (typeof STATUSES)[number];
/** Debuffs land on the other side; buffs on whoever plays or acts. */
export const DEBUFFS: readonly StatusId[] = ['soaked', 'frayed', 'brine'];
export const STATUS_INFO: Record<StatusId, { name: string; letter: string; text: string }> = {
  soaked: { name: 'Soaked', letter: 'S', text: 'Takes 50% more damage from attacks. Wears off by 1 each turn.' },
  frayed: { name: 'Frayed', letter: 'F', text: 'Deals 25% less attack damage. Wears off by 1 each turn.' },
  brine: { name: 'Brine', letter: 'B', text: 'Loses that much HP at the start of its turn, then Brine drops by 1.' },
  swell: { name: 'Swell', letter: 'W', text: 'Each hit deals that much more damage. Lasts the battle.' },
  ballast: { name: 'Ballast', letter: 'L', text: 'Block from cards is that much higher. Lasts the battle.' },
  moored: { name: 'Moored', letter: 'M', text: 'Block is kept at the start of your next turn.' },
};

export const CARD_TYPES = ['attack', 'defence', 'status', 'utility'] as const;
export type CardType = (typeof CARD_TYPES)[number];
export const RARITIES = ['starter', 'common', 'uncommon', 'rare', 'token'] as const;
export type Rarity = (typeof RARITIES)[number];
export const TARGETS = ['foe', 'all', 'self', 'none'] as const;
export type Target = (typeof TARGETS)[number];

export type CardOp =
  | { op: 'damage'; n: number; times?: number }
  | { op: 'damageBlock' }
  | { op: 'block'; n: number }
  | { op: 'apply'; status: StatusId; n: number }
  | { op: 'double'; status: StatusId }
  | { op: 'draw'; n: number }
  | { op: 'energy'; n: number }
  | { op: 'heal'; n: number }
  | { op: 'lose'; n: number }
  | { op: 'addCard'; card: string; n: number };

export interface CardFace {
  cost: number;
  effects: CardOp[];
  exhaust: boolean;
}
export interface CardDef extends CardFace {
  id: string;
  name: string;
  type: CardType;
  rarity: Rarity;
  target: Target;
  plus: CardFace;
}

export type FoeOp =
  | { op: 'damage'; n: number; times?: number }
  | { op: 'block'; n: number }
  | { op: 'apply'; status: StatusId; n: number; allies?: boolean }
  | { op: 'heal'; n: number };
export interface MoveDef {
  name: string;
  effects: FoeOp[];
}
export interface EnemyDef {
  id: string;
  name: string;
  hp: [number, number];
  pattern: 'cycle' | 'random';
  moves: MoveDef[];
}

export const CHARM_WHEN = ['pickup', 'battleStart', 'firstTurn', 'turnStart', 'turnEnd', 'battleEnd', 'passive'] as const;
export type CharmWhen = (typeof CHARM_WHEN)[number];
export type CharmOp =
  | { op: 'block' | 'heal' | 'maxHp' | 'gold' | 'draw' | 'energy'; n: number }
  | { op: 'apply'; status: StatusId; n: number }
  | { op: 'energyPerTurn' | 'drawPerTurn' | 'goldMul' | 'brineBonus' | 'rewardChoices'; n: number };
export interface CharmDef {
  id: string;
  name: string;
  rarity: 'starter' | 'common' | 'uncommon' | 'rare';
  text: string;
  hooks: { when: CharmWhen; ops: CharmOp[] }[];
}

export type EventOp =
  | { op: 'gold' | 'hp' | 'maxHp'; n: number }
  | { op: 'card'; card: string }
  | { op: 'remove' | 'refit' | 'charm' };
export interface EventDef {
  id: string;
  title: string;
  text: string;
  options: { label: string; effects: EventOp[] }[];
}

export const NODE_KINDS = ['fight', 'elite', 'rest', 'shop', 'event', 'boss'] as const;
export type NodeKind = (typeof NODE_KINDS)[number];
export interface ActDef {
  id: string;
  name: string;
  palette: number;
  easy: string[][];
  fights: string[][];
  elites: string[][];
  boss: string[];
}
export interface RunDef {
  title: string;
  tagline: string;
  player: { name: string; hp: number; energy: number; hand: number; maxHand: number };
  startDeck: string[];
  startCharms: string[];
  map: { rows: number; columns: number; paths: number; weights: Record<'fight' | 'event' | 'shop' | 'elite' | 'rest', number>; eliteFrom: number; restFrom: number };
  acts: ActDef[];
  rewards: {
    fightGold: [number, number];
    eliteGold: [number, number];
    bossGold: [number, number];
    cardChoices: number;
    fightRarity: Record<'common' | 'uncommon' | 'rare', number>;
    eliteRarity: Record<'common' | 'uncommon' | 'rare', number>;
    bossCharmChoices: number;
    bossHealPercent: number;
  };
  rest: { healPercent: number };
  shop: { cards: number; charms: number; prices: Record<'common' | 'uncommon' | 'rare' | 'charm', number>; removeBase: number; removeStep: number };
  startGold: number;
}

export interface Content extends RunDef {
  cards: CardDef[];
  enemies: EnemyDef[];
  charms: CharmDef[];
  events: EventDef[];
  fingerprint: string;
}

export interface RawContent {
  cards: unknown;
  enemies: unknown;
  charms: unknown;
  events: unknown;
  run: unknown;
}

export class ContentError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`content has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n  - ${problems.join('\n  - ')}`);
    this.problems = problems;
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min = -Infinity, max = Infinity): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const ID = /^[a-z][a-z0-9-]*$/;

function list(p: string[], raw: unknown, key: string, file: string): Obj[] {
  if (!isObj(raw) || !Array.isArray(raw[key])) {
    p.push(`${file}: needs a "${key}" list`);
    return [];
  }
  const out: Obj[] = [];
  (raw[key] as unknown[]).forEach((v, i) => (isObj(v) ? out.push(v) : p.push(`${file} ${key}[${i}]: not an object`)));
  return out;
}

function ids(p: string[], items: Obj[], file: string): Set<string> {
  const seen = new Set<string>();
  for (const [i, it] of items.entries()) {
    const id = it.id;
    if (typeof id !== 'string' || !ID.test(id)) p.push(`${file}[${i}]: id ${JSON.stringify(id)} must be lower-case-with-dashes`);
    else if (seen.has(id)) p.push(`${file}: duplicate id '${id}'`);
    else seen.add(id);
  }
  return seen;
}

function cardOps(p: string[], raw: unknown, where: string, cardIds: Set<string>): CardOp[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    p.push(`${where}: effects must be a non-empty list`);
    return [];
  }
  const out: CardOp[] = [];
  for (const [i, e] of raw.entries()) {
    const w = `${where} effect ${i + 1}`;
    if (!isObj(e)) {
      p.push(`${w}: not an object`);
      continue;
    }
    const n = e.n;
    switch (e.op) {
      case 'damage':
        if (!isInt(n, 0, 999)) p.push(`${w}: damage n must be a whole number 0..999`);
        if (e.times !== undefined && !isInt(e.times, 1, 10)) p.push(`${w}: times must be 1..10`);
        out.push(e.times === undefined ? { op: 'damage', n: n as number } : { op: 'damage', n: n as number, times: e.times as number });
        break;
      case 'damageBlock':
        out.push({ op: 'damageBlock' });
        break;
      case 'block':
      case 'draw':
      case 'energy':
      case 'heal':
      case 'lose':
        if (!isInt(n, 1, 99)) p.push(`${w}: ${String(e.op)} n must be a whole number 1..99`);
        out.push({ op: e.op, n: n as number });
        break;
      case 'apply':
        if (!STATUSES.includes(e.status as StatusId)) p.push(`${w}: status '${String(e.status)}' is not one of ${STATUSES.join(', ')}`);
        if (!isInt(n, 1, 99)) p.push(`${w}: apply n must be 1..99`);
        out.push({ op: 'apply', status: e.status as StatusId, n: n as number });
        break;
      case 'double':
        if (!STATUSES.includes(e.status as StatusId)) p.push(`${w}: status '${String(e.status)}' is not one of ${STATUSES.join(', ')}`);
        out.push({ op: 'double', status: e.status as StatusId });
        break;
      case 'addCard':
        if (!cardIds.has(e.card as string)) p.push(`${w}: unknown card '${String(e.card)}'`);
        if (!isInt(n, 1, 5)) p.push(`${w}: addCard n must be 1..5`);
        out.push({ op: 'addCard', card: e.card as string, n: n as number });
        break;
      default:
        p.push(`${w}: unknown op '${String(e.op)}' (damage, damageBlock, block, apply, double, draw, energy, heal, lose, addCard)`);
    }
  }
  return out;
}

function parseCards(p: string[], raw: unknown): CardDef[] {
  const items = list(p, raw, 'cards', 'cards.json');
  const cardIds = ids(p, items, 'cards.json');
  return items.map((c, i) => {
    const where = `cards.json '${String(c.id ?? i)}'`;
    if (!isStr(c.name)) p.push(`${where}: needs a name`);
    if (!CARD_TYPES.includes(c.type as CardType)) p.push(`${where}: type '${String(c.type)}' is not one of ${CARD_TYPES.join(', ')}`);
    if (!RARITIES.includes(c.rarity as Rarity)) p.push(`${where}: rarity '${String(c.rarity)}' is not one of ${RARITIES.join(', ')}`);
    if (!TARGETS.includes(c.target as Target)) p.push(`${where}: target '${String(c.target)}' is not one of ${TARGETS.join(', ')}`);
    if (!isInt(c.cost, 0, 5)) p.push(`${where}: cost must be 0..5`);
    const effects = cardOps(p, c.effects, where, cardIds);
    const exhaust = c.exhaust === true;
    const target = c.target as Target;
    const checkTarget = (ops: CardOp[], w: string) => {
      const hitsFoe = ops.some((o) => o.op === 'damage' || o.op === 'damageBlock' || o.op === 'double' || (o.op === 'apply' && DEBUFFS.includes(o.status)));
      if (hitsFoe && (target === 'self' || target === 'none')) p.push(`${w}: hits or debuffs a foe, so target must be foe or all`);
      if (!hitsFoe && (target === 'foe' || target === 'all') && !ops.some((o) => o.op === 'apply')) p.push(`${w}: target ${target} but nothing affects a foe`);
    };
    checkTarget(effects, where);
    const plusRaw = isObj(c.plus) ? c.plus : null;
    if (!plusRaw) p.push(`${where}: needs "plus" (the refitted card: cost, effects and/or exhaust)`);
    else if (plusRaw.cost !== undefined && !isInt(plusRaw.cost, 0, 5)) p.push(`${where} plus: cost must be 0..5`);
    const plus: CardFace = {
      cost: plusRaw && plusRaw.cost !== undefined ? (plusRaw.cost as number) : (c.cost as number),
      effects: plusRaw && plusRaw.effects !== undefined ? cardOps(p, plusRaw.effects, `${where} plus`, cardIds) : effects,
      exhaust: plusRaw && plusRaw.exhaust !== undefined ? plusRaw.exhaust === true : exhaust,
    };
    checkTarget(plus.effects, `${where} plus`);
    if (plusRaw && JSON.stringify(plus) === JSON.stringify({ cost: c.cost, effects, exhaust })) p.push(`${where}: plus must change something`);
    return { id: c.id as string, name: c.name as string, type: c.type as CardType, rarity: c.rarity as Rarity, target, cost: c.cost as number, effects, exhaust, plus };
  });
}

function parseEnemies(p: string[], raw: unknown): EnemyDef[] {
  const items = list(p, raw, 'enemies', 'enemies.json');
  ids(p, items, 'enemies.json');
  return items.map((e, i) => {
    const where = `enemies.json '${String(e.id ?? i)}'`;
    if (!isStr(e.name)) p.push(`${where}: needs a name`);
    const hp = e.hp;
    if (!Array.isArray(hp) || hp.length !== 2 || !isInt(hp[0], 1, 9999) || !isInt(hp[1], 1, 9999) || hp[0] > hp[1]) p.push(`${where}: hp must be [min, max] whole numbers`);
    if (e.pattern !== 'cycle' && e.pattern !== 'random') p.push(`${where}: pattern must be cycle or random`);
    const moves: MoveDef[] = [];
    if (!Array.isArray(e.moves) || e.moves.length < 2) p.push(`${where}: needs at least 2 moves`);
    for (const [mi, m] of (Array.isArray(e.moves) ? e.moves : []).entries()) {
      const w = `${where} move ${mi + 1}`;
      if (!isObj(m) || !isStr(m.name) || !Array.isArray(m.effects) || m.effects.length === 0) {
        p.push(`${w}: needs a name and effects`);
        continue;
      }
      const effects: FoeOp[] = [];
      for (const [k, o] of (m.effects as unknown[]).entries()) {
        const ww = `${w} effect ${k + 1}`;
        if (!isObj(o)) {
          p.push(`${ww}: not an object`);
          continue;
        }
        if (o.op === 'damage') {
          if (!isInt(o.n, 1, 999)) p.push(`${ww}: damage n must be 1..999`);
          if (o.times !== undefined && !isInt(o.times, 1, 10)) p.push(`${ww}: times must be 1..10`);
          effects.push(o.times === undefined ? { op: 'damage', n: o.n as number } : { op: 'damage', n: o.n as number, times: o.times as number });
        } else if (o.op === 'block' || o.op === 'heal') {
          if (!isInt(o.n, 1, 999)) p.push(`${ww}: ${o.op} n must be 1..999`);
          effects.push({ op: o.op, n: o.n as number });
        } else if (o.op === 'apply') {
          if (!STATUSES.includes(o.status as StatusId)) p.push(`${ww}: status '${String(o.status)}' is not one of ${STATUSES.join(', ')}`);
          if (!isInt(o.n, 1, 99)) p.push(`${ww}: apply n must be 1..99`);
          if (o.allies === true && DEBUFFS.includes(o.status as StatusId)) p.push(`${ww}: "allies" is for buffs only`);
          effects.push(o.allies === true ? { op: 'apply', status: o.status as StatusId, n: o.n as number, allies: true } : { op: 'apply', status: o.status as StatusId, n: o.n as number });
        } else p.push(`${ww}: unknown op '${String(o.op)}' (damage, block, apply, heal)`);
      }
      moves.push({ name: m.name as string, effects });
    }
    return { id: e.id as string, name: e.name as string, hp: hp as [number, number], pattern: e.pattern as 'cycle' | 'random', moves };
  });
}

function parseCharms(p: string[], raw: unknown): CharmDef[] {
  const items = list(p, raw, 'charms', 'charms.json');
  ids(p, items, 'charms.json');
  const passive = ['energyPerTurn', 'drawPerTurn', 'goldMul', 'brineBonus', 'rewardChoices'];
  const active = ['block', 'heal', 'maxHp', 'gold', 'draw', 'energy', 'apply'];
  return items.map((c, i) => {
    const where = `charms.json '${String(c.id ?? i)}'`;
    if (!isStr(c.name) || !isStr(c.text)) p.push(`${where}: needs a name and a text`);
    if (!['starter', 'common', 'uncommon', 'rare'].includes(c.rarity as string)) p.push(`${where}: rarity must be starter, common, uncommon or rare`);
    const hooks: CharmDef['hooks'] = [];
    if (!Array.isArray(c.hooks) || c.hooks.length === 0) p.push(`${where}: needs hooks`);
    for (const [hi, h] of (Array.isArray(c.hooks) ? c.hooks : []).entries()) {
      const w = `${where} hook ${hi + 1}`;
      if (!isObj(h) || !CHARM_WHEN.includes(h.when as CharmWhen) || !Array.isArray(h.ops)) {
        p.push(`${w}: needs when (${CHARM_WHEN.join(', ')}) and ops`);
        continue;
      }
      const ops: CharmOp[] = [];
      for (const o of h.ops as unknown[]) {
        if (!isObj(o) || typeof o.op !== 'string') {
          p.push(`${w}: bad op`);
          continue;
        }
        const ok = h.when === 'passive' ? passive.includes(o.op) : active.includes(o.op);
        if (!ok) p.push(`${w}: op '${o.op}' does not work with when '${String(h.when)}' (passive: ${passive.join(', ')}; others: ${active.join(', ')})`);
        if (!isInt(o.n, -99, 999)) p.push(`${w}: n must be a whole number`);
        if (o.op === 'apply' && !STATUSES.includes(o.status as StatusId)) p.push(`${w}: status '${String(o.status)}' is not one of ${STATUSES.join(', ')}`);
        ops.push(o as unknown as CharmOp);
      }
      hooks.push({ when: h.when as CharmWhen, ops });
    }
    return { id: c.id as string, name: c.name as string, rarity: c.rarity as CharmDef['rarity'], text: c.text as string, hooks };
  });
}

function parseEvents(p: string[], raw: unknown, cards: CardDef[]): EventDef[] {
  const items = list(p, raw, 'events', 'events.json');
  ids(p, items, 'events.json');
  return items.map((e, i) => {
    const where = `events.json '${String(e.id ?? i)}'`;
    if (!isStr(e.title) || !isStr(e.text)) p.push(`${where}: needs a title and a text`);
    const options: EventDef['options'] = [];
    if (!Array.isArray(e.options) || e.options.length < 2) p.push(`${where}: needs at least 2 options`);
    for (const [oi, o] of (Array.isArray(e.options) ? e.options : []).entries()) {
      const w = `${where} option ${oi + 1}`;
      if (!isObj(o) || !isStr(o.label) || !Array.isArray(o.effects)) {
        p.push(`${w}: needs a label and effects (may be empty)`);
        continue;
      }
      const effects: EventOp[] = [];
      for (const x of o.effects as unknown[]) {
        if (!isObj(x)) continue;
        if (x.op === 'gold' || x.op === 'hp' || x.op === 'maxHp') {
          if (!isInt(x.n, -999, 999) || x.n === 0) p.push(`${w}: ${x.op} n must be a non-zero whole number`);
          effects.push({ op: x.op, n: x.n as number });
        } else if (x.op === 'card') {
          const ok = ['common', 'uncommon', 'rare'].includes(x.card as string) || cards.some((c) => c.id === x.card);
          if (!ok) p.push(`${w}: card '${String(x.card)}' is not a card id or common/uncommon/rare`);
          effects.push({ op: 'card', card: x.card as string });
        } else if (x.op === 'remove' || x.op === 'refit' || x.op === 'charm') effects.push({ op: x.op });
        else p.push(`${w}: unknown op '${String(x.op)}' (gold, hp, maxHp, card, remove, refit, charm)`);
      }
      if (effects.filter((x) => x.op === 'remove' || x.op === 'refit').length > 1) p.push(`${w}: at most one remove or refit`);
      options.push({ label: o.label as string, effects });
    }
    return { id: e.id as string, title: e.title as string, text: e.text as string, options };
  });
}

function parseRun(p: string[], raw: unknown, cards: CardDef[], enemies: EnemyDef[], charms: CharmDef[]): RunDef {
  if (!isObj(raw)) {
    p.push('run.json: not an object');
    return raw as unknown as RunDef;
  }
  const r = raw as unknown as RunDef;
  const card = (id: string, w: string) => cards.some((c) => c.id === id) || p.push(`${w}: unknown card '${id}'`);
  const foe = (id: string, w: string) => enemies.some((c) => c.id === id) || p.push(`${w}: unknown enemy '${id}'`);
  if (!isStr(r.title)) p.push('run.json: needs a title');
  const pl = r.player;
  if (!isObj(pl) || !isInt(pl.hp, 1, 999) || !isInt(pl.energy, 1, 10) || !isInt(pl.hand, 1, 10) || !isInt(pl.maxHand, pl.hand as number, 15)) p.push('run.json player: needs hp, energy 1..10, hand 1..10 and maxHand >= hand');
  if (!Array.isArray(r.startDeck) || r.startDeck.length < 5) p.push('run.json startDeck: needs at least 5 cards');
  else r.startDeck.forEach((id, i) => card(id, `run.json startDeck[${i}]`));
  if (!Array.isArray(r.startCharms)) p.push('run.json startCharms: needs a list');
  else r.startCharms.forEach((id) => charms.some((c) => c.id === id) || p.push(`run.json startCharms: unknown charm '${id}'`));
  const m = r.map;
  if (!isObj(m) || !isInt(m.rows, 4, 12) || !isInt(m.columns, 2, 7) || !isInt(m.paths, 2, 7)) p.push('run.json map: rows 4..12, columns 2..7, paths 2..7');
  else {
    if (!isObj(m.weights) || !['fight', 'event', 'shop', 'elite', 'rest'].every((k) => isInt((m.weights as unknown as Obj)[k], 0, 100))) p.push('run.json map.weights: fight, event, shop, elite and rest weights 0..100');
    if (!isInt(m.eliteFrom, 1, m.rows - 2) || !isInt(m.restFrom, 1, m.rows - 2)) p.push('run.json map: eliteFrom and restFrom must be rows between 1 and rows-2');
  }
  if (!Array.isArray(r.acts) || r.acts.length < 1) p.push('run.json acts: needs at least one act');
  for (const [ai, a] of (Array.isArray(r.acts) ? r.acts : []).entries()) {
    const w = `run.json act ${ai + 1}`;
    if (!isStr(a.id) || !isStr(a.name)) p.push(`${w}: needs id and name`);
    if (!isInt(a.palette, 0, 2)) p.push(`${w}: palette must be 0..2`);
    for (const k of ['easy', 'fights', 'elites'] as const) {
      if (!Array.isArray(a[k]) || a[k].length === 0) p.push(`${w}: ${k} needs at least one encounter`);
      else
        a[k].forEach((enc, ei) => {
          if (!Array.isArray(enc) || enc.length < 1 || enc.length > 3) p.push(`${w} ${k}[${ei}]: an encounter is 1..3 foes`);
          else enc.forEach((id) => foe(id, `${w} ${k}[${ei}]`));
        });
    }
    if (!Array.isArray(a.boss) || a.boss.length < 1 || a.boss.length > 3) p.push(`${w}: boss must be 1..3 foes`);
    else a.boss.forEach((id) => foe(id, `${w} boss`));
  }
  const rw = r.rewards;
  if (!isObj(rw) || !isInt(rw.cardChoices, 1, 5) || !isInt(rw.bossCharmChoices, 1, 5) || !isInt(rw.bossHealPercent, 0, 100)) p.push('run.json rewards: cardChoices 1..5, bossCharmChoices 1..5, bossHealPercent 0..100');
  else
    for (const k of ['fightGold', 'eliteGold', 'bossGold'] as const) {
      const g = rw[k];
      if (!Array.isArray(g) || !isInt(g[0], 0, 999) || !isInt(g[1], 0, 999) || g[0] > g[1]) p.push(`run.json rewards.${k}: [min, max]`);
    }
  if (!isObj(r.rest) || !isInt(r.rest.healPercent, 0, 100)) p.push('run.json rest.healPercent: 0..100');
  const s = r.shop;
  if (!isObj(s) || !isInt(s.cards, 0, 8) || !isInt(s.charms, 0, 4) || !isObj(s.prices) || !isInt(s.removeBase, 0, 999) || !isInt(s.removeStep, 0, 999)) p.push('run.json shop: cards 0..8, charms 0..4, prices, removeBase, removeStep');
  if (!isInt(r.startGold, 0, 9999)) p.push('run.json startGold: a whole number');
  // Every pool the run draws from must have something in it.
  for (const rar of ['common', 'uncommon', 'rare'] as const) if (!cards.some((c) => c.rarity === rar)) p.push(`cards.json: no ${rar} cards to offer`);
  if (charms.filter((c) => c.rarity !== 'starter').length < 3) p.push('charms.json: needs at least 3 non-starter charms for rewards and shops');
  return r;
}

export function parseContent(raw: RawContent): Content {
  const p: string[] = [];
  const cards = parseCards(p, raw.cards);
  const enemies = parseEnemies(p, raw.enemies);
  const charms = parseCharms(p, raw.charms);
  const events = parseEvents(p, raw.events, cards);
  const run = parseRun(p, raw.run, cards, enemies, charms);
  if (events.length === 0) p.push('events.json: needs at least one event');
  if (p.length) throw new ContentError(p);
  const { about: _about, ...rest } = run as RunDef & { about?: string };
  const body = { ...rest, cards, enemies, charms, events };
  return { ...body, fingerprint: fnv1a(JSON.stringify(body)) };
}
