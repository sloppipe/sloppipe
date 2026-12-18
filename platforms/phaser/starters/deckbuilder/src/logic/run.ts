// The whole run as one pure reducer: act(content, run, action) changes the run and returns what
// happened. No Phaser, no clock: the game advances only on player actions (cards, turns, map
// choices), and every random choice (shuffles, intents, rewards, shops, events) comes from the
// run's seeded generator, so the same seed and the same actions give the same run.

import { DEBUFFS, STATUS_INFO, type CardDef, type CharmOp, type CharmWhen, type Content, type EnemyDef, type FoeOp, type NodeKind, type StatusId } from './content.ts';
import { generateMap, mix, type ActMap } from './map.ts';
import { rngStep } from './rng.ts';
import { face } from './text.ts';

export interface CardInst {
  uid: number;
  id: string;
  plus: boolean;
}
export type Statuses = Record<StatusId, number>;
export interface Side {
  block: number;
  status: Statuses;
}
export interface Foe extends Side {
  uid: number;
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  /** Its place in the line-up (stays put when others fall). */
  slot: number;
  /** Index of the move it will make on its next turn (its intent). */
  move: number;
  history: number[];
}
export interface Battle {
  kind: 'fight' | 'elite' | 'boss';
  encounter: string[];
  turn: number;
  energy: number;
  draw: CardInst[];
  hand: CardInst[];
  discard: CardInst[];
  exhaust: CardInst[];
  player: Side;
  foes: Foe[];
}
export interface Reward {
  kind: 'fight' | 'elite' | 'boss';
  gold: number;
  cards: string[];
  cardTaken: string | null;
  cardsDone: boolean;
  charm: string | null;
  charmChoices: string[];
  charmTaken: string | null;
}
export interface ShopItem {
  id: string;
  price: number;
  sold: boolean;
}
export interface Shop {
  cards: ShopItem[];
  charms: ShopItem[];
  removePrice: number;
  removed: boolean;
}
export type Phase = 'map' | 'battle' | 'reward' | 'rest' | 'shop' | 'event' | 'pick' | 'won' | 'lost';
export type TutorialStep = 'attack' | 'block' | 'end' | 'done';
export interface RunStats {
  turns: number;
  cardsPlayed: number;
  damageDealt: number;
  damageTaken: number;
  blockGained: number;
  biggestHit: number;
  fights: number;
  elites: number;
  bosses: number;
  goldEarned: number;
  goldSpent: number;
  cardsAdded: number;
  cardsRemoved: number;
  refits: number;
  nodes: number;
}
export interface Run {
  seed: number;
  rng: number;
  act: number;
  hp: number;
  maxHp: number;
  gold: number;
  deck: CardInst[];
  charms: string[];
  nextUid: number;
  map: ActMap;
  at: number | null;
  path: number[];
  phase: Phase;
  battle: Battle | null;
  reward: Reward | null;
  shop: Shop | null;
  event: string | null;
  pick: { purpose: 'remove' | 'refit'; from: 'shop' | 'rest' | 'event' } | null;
  seenEvents: string[];
  lastEncounter: string;
  removals: number;
  tutorial: TutorialStep;
  stats: RunStats;
  deathBy: string | null;
}

export type Action =
  | { t: 'go'; node: number }
  | { t: 'play'; uid: number; target?: number }
  | { t: 'end' }
  | { t: 'takeCard'; index: number }
  | { t: 'skipCards' }
  | { t: 'takeCharm'; index: number }
  | { t: 'continue' }
  | { t: 'rest' }
  | { t: 'refit' }
  | { t: 'buy'; kind: 'card' | 'charm'; index: number }
  | { t: 'remove' }
  | { t: 'leave' }
  | { t: 'option'; index: number }
  | { t: 'pick'; uid: number }
  | { t: 'cancel' };

export type Who = 'player' | number;
export type RunEvent =
  | { type: 'error'; reason: string }
  | { type: 'play'; card: string; plus: boolean; target: number | null }
  | { type: 'hit'; target: Who; amount: number; blocked: number; from: Who }
  | { type: 'block'; target: Who; n: number }
  | { type: 'status'; target: Who; status: StatusId; n: number }
  | { type: 'brine'; target: Who; amount: number }
  | { type: 'heal'; n: number }
  | { type: 'draw'; n: number }
  | { type: 'shuffle' }
  | { type: 'exhaust'; card: string }
  | { type: 'foeMove'; uid: number; move: string }
  | { type: 'foeDies'; uid: number; id: string }
  | { type: 'turn'; turn: number }
  | { type: 'battle'; kind: Battle['kind']; foes: string[] }
  | { type: 'battleWon'; kind: Battle['kind'] }
  | { type: 'gold'; n: number }
  | { type: 'card'; id: string }
  | { type: 'charm'; id: string }
  | { type: 'removed'; id: string }
  | { type: 'refitted'; id: string }
  | { type: 'node'; kind: NodeKind }
  | { type: 'act'; act: number }
  | { type: 'tutorial'; step: TutorialStep }
  | { type: 'won' }
  | { type: 'lost'; by: string };

export interface RunConfig {
  seed: number;
  tutorial: boolean;
}

const zero = (): Statuses => ({ soaked: 0, frayed: 0, brine: 0, swell: 0, ballast: 0, moored: 0 });

export function cardDef(content: Content, id: string): CardDef {
  const c = content.cards.find((x) => x.id === id);
  if (!c) throw new Error(`unknown card ${id}`);
  return c;
}
export function enemyDef(content: Content, id: string): EnemyDef {
  const e = content.enemies.find((x) => x.id === id);
  if (!e) throw new Error(`unknown enemy ${id}`);
  return e;
}
export function cardCost(content: Content, c: CardInst): number {
  return face(cardDef(content, c.id), c.plus).cost;
}

function rand(run: Run): number {
  const [v, s] = rngStep(run.rng);
  run.rng = s;
  return v;
}
function int(run: Run, n: number): number {
  return Math.floor(rand(run) * n);
}
function shuffle<T>(run: Run, xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = int(run, i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
function weighted<K extends string>(run: Run, w: Record<K, number>): K {
  const keys = Object.keys(w) as K[];
  const total = keys.reduce((s, k) => s + w[k], 0);
  let r = rand(run) * total;
  return keys.find((k) => (r -= w[k]) < 0) ?? keys[0]!;
}

// ---------------------------------------------------------------- charms

function charmOps(content: Content, run: Run, when: CharmWhen): CharmOp[] {
  const out: CharmOp[] = [];
  for (const id of run.charms) for (const h of content.charms.find((c) => c.id === id)?.hooks ?? []) if (h.when === when) out.push(...h.ops);
  return out;
}
export function passive(content: Content, run: Run, op: 'energyPerTurn' | 'drawPerTurn' | 'goldMul' | 'brineBonus' | 'rewardChoices'): number {
  const ops = charmOps(content, run, 'passive').filter((o) => o.op === op);
  if (op === 'goldMul') return ops.reduce((m, o) => (m * o.n) / 100, 100);
  return ops.reduce((s, o) => s + o.n, 0);
}

/** Run the instant charm hooks for a moment (block, heal, draw, energy, statuses, gold, max HP). */
function fireCharms(content: Content, run: Run, when: CharmWhen, ev: RunEvent[], only?: string): void {
  const ids = only ? [only] : run.charms;
  for (const id of ids)
    for (const h of content.charms.find((c) => c.id === id)?.hooks ?? [])
      if (h.when === when)
        for (const o of h.ops) {
          const b = run.battle;
          switch (o.op) {
            case 'block':
              if (b) gainBlock(run, b, o.n, false, ev);
              break;
            case 'heal':
              heal(run, o.n, ev);
              break;
            case 'maxHp':
              run.maxHp = Math.max(1, run.maxHp + o.n);
              if (o.n > 0) heal(run, o.n, ev);
              run.hp = Math.min(run.hp, run.maxHp);
              break;
            case 'gold':
              gainGold(run, o.n, ev);
              break;
            case 'draw':
              if (b) draw(content, run, b, o.n, ev);
              break;
            case 'energy':
              if (b) b.energy += o.n;
              break;
            case 'apply':
              if (b) {
                if (DEBUFFS.includes(o.status)) for (const f of b.foes) applyStatus(content, run, f, f.uid, o.status, o.n, true, ev);
                else applyStatus(content, run, b.player, 'player', o.status, o.n, true, ev);
              }
              break;
            default:
              break;
          }
        }
}

function gainCharm(content: Content, run: Run, id: string, ev: RunEvent[]): void {
  if (run.charms.includes(id)) return;
  run.charms.push(id);
  ev.push({ type: 'charm', id });
  fireCharms(content, run, 'pickup', ev, id);
}

function unownedCharms(content: Content, run: Run): string[] {
  return content.charms.filter((c) => c.rarity !== 'starter' && !run.charms.includes(c.id)).map((c) => c.id);
}

// ---------------------------------------------------------------- run setup

export function createRun(content: Content, cfg: RunConfig): Run {
  const seed = cfg.seed >>> 0;
  const run: Run = {
    seed,
    rng: mix(seed, 0x72756e),
    act: 0,
    hp: content.player.hp,
    maxHp: content.player.hp,
    gold: content.startGold,
    deck: [],
    charms: [],
    nextUid: 1,
    map: generateMap(content, seed, 0),
    at: null,
    path: [],
    phase: 'map',
    battle: null,
    reward: null,
    shop: null,
    event: null,
    pick: null,
    seenEvents: [],
    lastEncounter: '',
    removals: 0,
    tutorial: cfg.tutorial ? 'attack' : 'done',
    stats: { turns: 0, cardsPlayed: 0, damageDealt: 0, damageTaken: 0, blockGained: 0, biggestHit: 0, fights: 0, elites: 0, bosses: 0, goldEarned: 0, goldSpent: 0, cardsAdded: 0, cardsRemoved: 0, refits: 0, nodes: 0 },
    deathBy: null,
  };
  for (const id of content.startDeck) run.deck.push({ uid: run.nextUid++, id, plus: false });
  const ev: RunEvent[] = [];
  for (const id of content.startCharms) gainCharm(content, run, id, ev);
  return run;
}

/** Nodes the player may sail to now. */
export function choices(run: Run): number[] {
  if (run.phase !== 'map') return [];
  if (run.at === null) return run.map.nodes.filter((n) => n.row === 0).map((n) => n.id);
  return run.map.nodes[run.at]!.next;
}

// ---------------------------------------------------------------- battle

function aliveFoes(b: Battle): Foe[] {
  return b.foes.filter((f) => f.hp > 0);
}

/** Damage of one hit after Swell, Frayed (attacker) and Soaked (defender). */
export function hitDamage(base: number, attacker: Side, defender: Side): number {
  let d = base + attacker.status.swell;
  if (attacker.status.frayed > 0) d = Math.floor(d * 0.75);
  if (defender.status.soaked > 0) d = Math.floor(d * 1.5);
  return Math.max(0, d);
}

function gainBlock(run: Run, b: Battle, n: number, fromCard: boolean, ev: RunEvent[]): void {
  const total = n + (fromCard ? b.player.status.ballast : 0);
  b.player.block += total;
  run.stats.blockGained += total;
  ev.push({ type: 'block', target: 'player', n: total });
}

function heal(run: Run, n: number, ev: RunEvent[]): void {
  const before = run.hp;
  run.hp = Math.min(run.maxHp, run.hp + n);
  if (run.hp > before) ev.push({ type: 'heal', n: run.hp - before });
}

function gainGold(run: Run, n: number, ev: RunEvent[]): void {
  run.gold = Math.max(0, run.gold + n);
  if (n > 0) run.stats.goldEarned += n;
  ev.push({ type: 'gold', n });
}

function applyStatus(content: Content, run: Run, side: Side, who: Who, status: StatusId, n: number, fromPlayer: boolean, ev: RunEvent[]): void {
  const amount = n + (fromPlayer && status === 'brine' && who !== 'player' ? passive(content, run, 'brineBonus') : 0);
  side.status[status] += amount;
  ev.push({ type: 'status', target: who, status, n: amount });
}

function hitFoe(run: Run, b: Battle, foe: Foe, base: number, ev: RunEvent[]): void {
  if (foe.hp <= 0) return;
  const d = hitDamage(base, b.player, foe);
  const blocked = Math.min(foe.block, d);
  foe.block -= blocked;
  foe.hp = Math.max(0, foe.hp - (d - blocked));
  run.stats.damageDealt += d - blocked;
  run.stats.biggestHit = Math.max(run.stats.biggestHit, d - blocked);
  ev.push({ type: 'hit', target: foe.uid, amount: d - blocked, blocked, from: 'player' });
}

function hurtPlayer(run: Run, amount: number, by: string, ev: RunEvent[]): void {
  run.hp = Math.max(0, run.hp - amount);
  run.stats.damageTaken += amount;
  if (run.hp <= 0 && run.phase !== 'lost') {
    run.phase = 'lost';
    run.deathBy = by;
    ev.push({ type: 'lost', by });
  }
}

function draw(content: Content, run: Run, b: Battle, n: number, ev: RunEvent[]): void {
  let drawn = 0;
  for (let i = 0; i < n; i++) {
    if (b.draw.length === 0) {
      if (b.discard.length === 0) break;
      b.draw = shuffle(run, b.discard);
      b.discard = [];
      ev.push({ type: 'shuffle' });
    }
    const c = b.draw.shift()!;
    if (b.hand.length >= content.player.maxHand) b.discard.push(c);
    else b.hand.push(c);
    drawn++;
  }
  if (drawn) ev.push({ type: 'draw', n: drawn });
}

function chooseMove(run: Run, def: EnemyDef, foe: Foe): void {
  const n = def.moves.length;
  if (def.pattern === 'cycle') {
    const last = foe.history[foe.history.length - 1];
    foe.move = last === undefined ? int(run, n) : (last + 1) % n;
    return;
  }
  const [a, b] = foe.history.slice(-2);
  for (;;) {
    const m = int(run, n);
    if (!(a === m && b === m)) {
      foe.move = m;
      return;
    }
  }
}

export interface Intent {
  move: string;
  kinds: ('attack' | 'defend' | 'buff' | 'debuff' | 'heal')[];
  /** Per hit, after Swell, Frayed and your Soaked: exactly what will land if nothing changes. */
  damage: number;
  times: number;
  block: number;
  statuses: { status: StatusId; n: number; allies: boolean }[];
}

export function intentOf(content: Content, run: Run, foe: Foe): Intent {
  const def = enemyDef(content, foe.id);
  const move = def.moves[foe.move]!;
  const b = run.battle!;
  const it: Intent = { move: move.name, kinds: [], damage: 0, times: 0, block: 0, statuses: [] };
  for (const o of move.effects) {
    if (o.op === 'damage') {
      it.damage = hitDamage(o.n, foe, b.player);
      it.times = o.times ?? 1;
      if (!it.kinds.includes('attack')) it.kinds.push('attack');
    } else if (o.op === 'block') {
      it.block += o.n;
      if (!it.kinds.includes('defend')) it.kinds.push('defend');
    } else if (o.op === 'heal') it.kinds.push('heal');
    else {
      it.statuses.push({ status: o.status, n: o.n, allies: o.allies === true });
      const k = DEBUFFS.includes(o.status) ? 'debuff' : 'buff';
      if (!it.kinds.includes(k)) it.kinds.push(k);
    }
  }
  return it;
}

/** Total damage the foes will deal next turn if nothing changes. */
export function incoming(content: Content, run: Run): number {
  if (!run.battle) return 0;
  return aliveFoes(run.battle).reduce((s, f) => {
    const it = intentOf(content, run, f);
    return s + it.damage * it.times;
  }, 0);
}

function encounterFor(content: Content, run: Run, kind: 'fight' | 'elite' | 'boss', row: number): string[] {
  const a = content.acts[run.act]!;
  if (kind === 'boss') return a.boss;
  const pool = kind === 'elite' ? a.elites : row < 2 ? a.easy : a.fights;
  const options = pool.filter((e) => e.join() !== run.lastEncounter);
  const list = options.length ? options : pool;
  return list[int(run, list.length)]!;
}

function startBattle(content: Content, run: Run, kind: 'fight' | 'elite' | 'boss', row: number, ev: RunEvent[]): void {
  const enc = encounterFor(content, run, kind, row);
  run.lastEncounter = enc.join();
  const foes: Foe[] = enc.map((id, slot) => {
    const d = enemyDef(content, id);
    const hp = d.hp[0] + int(run, d.hp[1] - d.hp[0] + 1);
    return { uid: run.nextUid++, id, name: d.name, hp, maxHp: hp, block: 0, status: zero(), slot, move: 0, history: [] };
  });
  run.battle = { kind, encounter: enc, turn: 0, energy: 0, draw: shuffle(run, run.deck), hand: [], discard: [], exhaust: [], player: { block: 0, status: zero() }, foes };
  run.phase = 'battle';
  ev.push({ type: 'battle', kind, foes: enc });
  for (const f of foes) chooseMove(run, enemyDef(content, f.id), f);
  fireCharms(content, run, 'battleStart', ev);
  startTurn(content, run, ev);
}

function startTurn(content: Content, run: Run, ev: RunEvent[]): void {
  const b = run.battle!;
  b.turn++;
  run.stats.turns++;
  ev.push({ type: 'turn', turn: b.turn });
  const p = b.player;
  if (p.status.moored > 0) p.status.moored--;
  else if (b.turn > 1) p.block = 0;
  if (p.status.brine > 0) {
    const n = p.status.brine;
    p.status.brine--;
    ev.push({ type: 'brine', target: 'player', amount: n });
    hurtPlayer(run, n, 'Brine', ev);
    if (run.phase === 'lost') return;
  }
  b.energy = content.player.energy + passive(content, run, 'energyPerTurn');
  if (b.turn === 1) fireCharms(content, run, 'firstTurn', ev);
  fireCharms(content, run, 'turnStart', ev);
  draw(content, run, b, Math.max(0, content.player.hand + passive(content, run, 'drawPerTurn')), ev);
}

function resolveDead(run: Run, b: Battle, ev: RunEvent[]): void {
  for (const f of b.foes) if (f.hp <= 0 && !f.history.includes(-1)) {
    f.history.push(-1);
    ev.push({ type: 'foeDies', uid: f.uid, id: f.id });
  }
  b.foes = b.foes.filter((f) => f.hp > 0);
}

function playCard(content: Content, run: Run, a: { uid: number; target?: number }, ev: RunEvent[]): void {
  const b = run.battle!;
  const hi = b.hand.findIndex((c) => c.uid === a.uid);
  if (hi < 0) return void ev.push({ type: 'error', reason: 'that card is not in your hand' });
  const inst = b.hand[hi]!;
  const def = cardDef(content, inst.id);
  const f = face(def, inst.plus);
  if (f.cost > b.energy) return void ev.push({ type: 'error', reason: 'not enough energy' });
  let target: Foe | null = null;
  if (def.target === 'foe') {
    target = b.foes.find((x) => x.uid === a.target && x.hp > 0) ?? null;
    if (!target) return void ev.push({ type: 'error', reason: 'pick a foe' });
  }
  b.energy -= f.cost;
  b.hand.splice(hi, 1);
  run.stats.cardsPlayed++;
  ev.push({ type: 'play', card: inst.id, plus: inst.plus, target: target?.uid ?? null });
  const targets = (): Foe[] => (def.target === 'all' ? aliveFoes(b) : target && target.hp > 0 ? [target] : []);
  for (const o of f.effects) {
    if (run.phase === 'lost') break;
    switch (o.op) {
      case 'damage':
        for (let t = 0; t < (o.times ?? 1); t++) for (const x of targets()) hitFoe(run, b, x, o.n, ev);
        break;
      case 'damageBlock':
        for (const x of targets()) hitFoe(run, b, x, b.player.block, ev);
        break;
      case 'block':
        gainBlock(run, b, o.n, true, ev);
        break;
      case 'apply':
        if (DEBUFFS.includes(o.status)) for (const x of targets()) applyStatus(content, run, x, x.uid, o.status, o.n, true, ev);
        else applyStatus(content, run, b.player, 'player', o.status, o.n, true, ev);
        break;
      case 'double':
        for (const x of targets()) {
          const add = x.status[o.status];
          if (add > 0) applyStatus(content, run, x, x.uid, o.status, add, false, ev);
        }
        break;
      case 'draw':
        draw(content, run, b, o.n, ev);
        break;
      case 'energy':
        b.energy += o.n;
        break;
      case 'heal':
        heal(run, o.n, ev);
        break;
      case 'lose':
        hurtPlayer(run, o.n, def.name, ev);
        break;
      case 'addCard':
        for (let i = 0; i < o.n; i++) {
          const c = { uid: run.nextUid++, id: o.card, plus: false };
          if (b.hand.length < content.player.maxHand) b.hand.push(c);
          else b.discard.push(c);
        }
        break;
    }
  }
  if (f.exhaust) {
    b.exhaust.push(inst);
    ev.push({ type: 'exhaust', card: inst.id });
  } else b.discard.push(inst);
  resolveDead(run, b, ev);
  if (run.tutorial === 'attack' && def.type === 'attack') setTutorial(content, run, ev);
  else if (run.tutorial === 'block' && b.player.block > 0) setTutorial(content, run, ev, 'end');
  if (run.phase === 'battle' && b.foes.length === 0) winBattle(content, run, ev);
}

function setTutorial(content: Content, run: Run, ev: RunEvent[], step?: TutorialStep): void {
  let next = step;
  if (!next) {
    const b = run.battle!;
    const canBlock = b.hand.some((c) => cardDef(content, c.id).type === 'defence' && cardCost(content, c) <= b.energy);
    next = canBlock && incoming(content, run) > 0 ? 'block' : 'end';
  }
  run.tutorial = next;
  ev.push({ type: 'tutorial', step: next });
}

function foeAct(content: Content, run: Run, b: Battle, foe: Foe, ev: RunEvent[]): void {
  foe.block = 0;
  if (foe.status.brine > 0) {
    const n = foe.status.brine;
    foe.status.brine--;
    foe.hp = Math.max(0, foe.hp - n);
    run.stats.damageDealt += n;
    ev.push({ type: 'brine', target: foe.uid, amount: n });
    if (foe.hp <= 0) return;
  }
  const def = enemyDef(content, foe.id);
  const move = def.moves[foe.move]!;
  ev.push({ type: 'foeMove', uid: foe.uid, move: move.name });
  for (const o of move.effects as FoeOp[]) {
    if (run.phase === 'lost') return;
    if (o.op === 'damage') {
      for (let t = 0; t < (o.times ?? 1) && (run.phase as string) !== 'lost'; t++) {
        const d = hitDamage(o.n, foe, b.player);
        const blocked = Math.min(b.player.block, d);
        b.player.block -= blocked;
        ev.push({ type: 'hit', target: 'player', amount: d - blocked, blocked, from: foe.uid });
        hurtPlayer(run, d - blocked, foe.name, ev);
      }
    } else if (o.op === 'block') {
      foe.block += o.n;
      ev.push({ type: 'block', target: foe.uid, n: o.n });
    } else if (o.op === 'heal') {
      foe.hp = Math.min(foe.maxHp, foe.hp + o.n);
    } else if (DEBUFFS.includes(o.status)) applyStatus(content, run, b.player, 'player', o.status, o.n, false, ev);
    else for (const f of o.allies ? aliveFoes(b) : [foe]) applyStatus(content, run, f, f.uid, o.status, o.n, false, ev);
  }
  foe.history.push(foe.move);
}

function endTurn(content: Content, run: Run, ev: RunEvent[]): void {
  const b = run.battle!;
  fireCharms(content, run, 'turnEnd', ev);
  b.discard.push(...b.hand);
  b.hand = [];
  if (run.tutorial === 'end' || run.tutorial === 'block' || run.tutorial === 'attack') setTutorial(content, run, ev, 'done');
  // Your Soaked and Frayed wear off at the end of the round, but not what foes put on you this turn.
  const before = { soaked: b.player.status.soaked, frayed: b.player.status.frayed };
  for (const f of aliveFoes(b)) {
    foeAct(content, run, b, f, ev);
    if (run.phase === 'lost') return;
  }
  resolveDead(run, b, ev);
  if (b.foes.length === 0) return winBattle(content, run, ev);
  for (const s of ['soaked', 'frayed'] as const) {
    if (before[s] > 0) b.player.status[s] = Math.max(0, b.player.status[s] - 1);
    for (const f of b.foes) f.status[s] = Math.max(0, f.status[s] - 1);
  }
  for (const f of b.foes) chooseMove(run, enemyDef(content, f.id), f);
  startTurn(content, run, ev);
}

function rollCards(content: Content, run: Run, n: number, table: Record<'common' | 'uncommon' | 'rare', number>): string[] {
  const out: string[] = [];
  for (let guard = 0; out.length < n && guard < 200; guard++) {
    const rar = weighted(run, table);
    const pool = content.cards.filter((c) => c.rarity === rar && !out.includes(c.id));
    if (pool.length) out.push(pool[int(run, pool.length)]!.id);
  }
  return out;
}

function winBattle(content: Content, run: Run, ev: RunEvent[]): void {
  const b = run.battle!;
  ev.push({ type: 'battleWon', kind: b.kind });
  fireCharms(content, run, 'battleEnd', ev);
  run.stats[b.kind === 'fight' ? 'fights' : b.kind === 'elite' ? 'elites' : 'bosses']++;
  const r = content.rewards;
  const range = b.kind === 'fight' ? r.fightGold : b.kind === 'elite' ? r.eliteGold : r.bossGold;
  const gold = Math.floor(((range[0] + int(run, range[1] - range[0] + 1)) * passive(content, run, 'goldMul')) / 100);
  gainGold(run, gold, ev);
  const count = r.cardChoices + passive(content, run, 'rewardChoices');
  const reward: Reward = {
    kind: b.kind,
    gold,
    cards: rollCards(content, run, count, b.kind === 'fight' ? r.fightRarity : r.eliteRarity),
    cardTaken: null,
    cardsDone: false,
    charm: null,
    charmChoices: [],
    charmTaken: null,
  };
  const free = unownedCharms(content, run);
  if (b.kind === 'elite' && free.length) {
    reward.charm = free[int(run, free.length)]!;
    gainCharm(content, run, reward.charm, ev);
  }
  if (b.kind === 'boss' && run.act < content.acts.length - 1) reward.charmChoices = shuffle(run, free).slice(0, r.bossCharmChoices);
  run.reward = reward;
  run.battle = null;
  if (b.kind === 'boss' && run.act === content.acts.length - 1) {
    run.phase = 'won';
    ev.push({ type: 'won' });
    return;
  }
  run.phase = 'reward';
}

// ---------------------------------------------------------------- map rooms

function openShop(content: Content, run: Run): Shop {
  const s = content.shop;
  const cards = rollCards(content, run, s.cards, content.rewards.fightRarity).map((id) => ({ id, price: s.prices[cardDef(content, id).rarity as 'common'], sold: false }));
  const charms = shuffle(run, unownedCharms(content, run))
    .slice(0, s.charms)
    .map((id) => ({ id, price: s.prices.charm, sold: false }));
  return { cards, charms, removePrice: s.removeBase + s.removeStep * run.removals, removed: false };
}

function addCard(content: Content, run: Run, id: string, ev: RunEvent[]): void {
  run.deck.push({ uid: run.nextUid++, id, plus: false });
  run.stats.cardsAdded++;
  ev.push({ type: 'card', id });
}

function goNode(content: Content, run: Run, node: number, ev: RunEvent[]): void {
  if (!choices(run).includes(node)) return void ev.push({ type: 'error', reason: 'you cannot sail there from here' });
  const n = run.map.nodes[node]!;
  run.at = node;
  run.path.push(node);
  run.stats.nodes++;
  ev.push({ type: 'node', kind: n.kind });
  switch (n.kind) {
    case 'fight':
    case 'elite':
    case 'boss':
      return startBattle(content, run, n.kind, n.row, ev);
    case 'rest':
      run.phase = 'rest';
      return;
    case 'shop':
      run.shop = openShop(content, run);
      run.phase = 'shop';
      return;
    case 'event': {
      const fresh = content.events.filter((e) => !run.seenEvents.includes(e.id));
      const pool = fresh.length ? fresh : content.events;
      const e = pool[int(run, pool.length)]!;
      run.seenEvents.push(e.id);
      run.event = e.id;
      run.phase = 'event';
      return;
    }
  }
}

export function optionAllowed(content: Content, run: Run, index: number): boolean {
  const e = content.events.find((x) => x.id === run.event);
  const o = e?.options[index];
  if (!o) return false;
  for (const x of o.effects) {
    if (x.op === 'gold' && x.n < 0 && run.gold < -x.n) return false;
    if (x.op === 'remove' && run.deck.length <= 1) return false;
    if (x.op === 'charm' && unownedCharms(content, run).length === 0) return false;
  }
  return true;
}

function eventOption(content: Content, run: Run, index: number, ev: RunEvent[]): void {
  if (!optionAllowed(content, run, index)) return void ev.push({ type: 'error', reason: 'you cannot choose that' });
  const e = content.events.find((x) => x.id === run.event)!;
  run.phase = 'map';
  for (const x of e.options[index]!.effects) {
    switch (x.op) {
      case 'gold':
        if (x.n < 0) run.stats.goldSpent -= x.n;
        gainGold(run, x.n, ev);
        break;
      case 'hp':
        if (x.n > 0) heal(run, x.n, ev);
        else run.hp = Math.max(1, run.hp + x.n);
        break;
      case 'maxHp':
        run.maxHp = Math.max(1, run.maxHp + x.n);
        if (x.n > 0) heal(run, x.n, ev);
        run.hp = Math.min(run.hp, run.maxHp);
        break;
      case 'card': {
        const pool = content.cards.filter((c) => c.rarity === x.card);
        addCard(content, run, pool.length ? pool[int(run, pool.length)]!.id : x.card, ev);
        break;
      }
      case 'charm': {
        const free = unownedCharms(content, run);
        if (free.length) gainCharm(content, run, free[int(run, free.length)]!, ev);
        break;
      }
      case 'refit': {
        const plain = run.deck.filter((c) => !c.plus);
        const c = plain[int(run, plain.length)];
        if (c) {
          c.plus = true;
          run.stats.refits++;
          ev.push({ type: 'refitted', id: c.id });
        }
        break;
      }
      case 'remove':
        run.phase = 'pick';
        run.pick = { purpose: 'remove', from: 'event' };
        break;
    }
  }
  if (run.phase === 'map') run.event = null;
}

function nextAct(content: Content, run: Run, ev: RunEvent[]): void {
  run.act++;
  run.map = generateMap(content, run.seed, run.act);
  run.at = null;
  run.lastEncounter = '';
  heal(run, Math.floor((run.maxHp * content.rewards.bossHealPercent) / 100), ev);
  ev.push({ type: 'act', act: run.act });
}

// ---------------------------------------------------------------- the reducer

export function act(content: Content, run: Run, a: Action): RunEvent[] {
  const ev: RunEvent[] = [];
  const bad = (reason: string) => [{ type: 'error', reason } as RunEvent];
  switch (run.phase) {
    case 'won':
    case 'lost':
      return bad('the run is over');
    case 'map':
      if (a.t !== 'go') return bad('choose where to sail');
      goNode(content, run, a.node, ev);
      return ev;
    case 'battle':
      if (a.t === 'play') playCard(content, run, a, ev);
      else if (a.t === 'end') endTurn(content, run, ev);
      else return bad('play a card or end your turn');
      return ev;
    case 'reward': {
      const r = run.reward!;
      if (a.t === 'takeCard') {
        const id = r.cards[a.index];
        if (r.cardsDone || !id) return bad('no such card');
        r.cardTaken = id;
        r.cardsDone = true;
        addCard(content, run, id, ev);
      } else if (a.t === 'skipCards') r.cardsDone = true;
      else if (a.t === 'takeCharm') {
        const id = r.charmChoices[a.index];
        if (r.charmTaken || !id) return bad('no such charm');
        r.charmTaken = id;
        gainCharm(content, run, id, ev);
      } else if (a.t === 'continue') {
        if (r.charmChoices.length && !r.charmTaken) return bad('take a charm first');
        run.reward = null;
        run.phase = 'map';
        if (r.kind === 'boss') nextAct(content, run, ev);
      } else return bad('take a reward or continue');
      return ev;
    }
    case 'rest':
      if (a.t === 'rest') {
        heal(run, Math.floor((run.maxHp * content.rest.healPercent) / 100), ev);
        run.phase = 'map';
      } else if (a.t === 'refit') {
        if (!run.deck.some((c) => !c.plus)) return bad('every card is already refitted');
        run.phase = 'pick';
        run.pick = { purpose: 'refit', from: 'rest' };
      } else return bad('rest or refit');
      return ev;
    case 'shop': {
      const s = run.shop!;
      if (a.t === 'buy') {
        const item = (a.kind === 'card' ? s.cards : s.charms)[a.index];
        if (!item || item.sold) return bad('not for sale');
        if (run.gold < item.price) return bad('not enough gold');
        run.gold -= item.price;
        run.stats.goldSpent += item.price;
        item.sold = true;
        if (a.kind === 'card') addCard(content, run, item.id, ev);
        else gainCharm(content, run, item.id, ev);
        ev.push({ type: 'gold', n: -item.price });
      } else if (a.t === 'remove') {
        if (s.removed || run.gold < s.removePrice || run.deck.length <= 1) return bad('you cannot remove a card now');
        run.phase = 'pick';
        run.pick = { purpose: 'remove', from: 'shop' };
      } else if (a.t === 'leave') {
        run.shop = null;
        run.phase = 'map';
      } else return bad('buy something or leave');
      return ev;
    }
    case 'event':
      if (a.t !== 'option') return bad('choose an option');
      eventOption(content, run, a.index, ev);
      return ev;
    case 'pick': {
      const p = run.pick!;
      const back = () => {
        run.pick = null;
        run.phase = p.from === 'shop' ? 'shop' : p.from === 'rest' ? 'rest' : 'map';
        if (run.phase === 'map') run.event = null;
      };
      if (a.t === 'cancel') {
        back();
        return ev;
      }
      if (a.t !== 'pick') return bad('pick a card');
      const i = run.deck.findIndex((c) => c.uid === a.uid);
      const c = run.deck[i];
      if (!c) return bad('no such card');
      if (p.purpose === 'refit') {
        if (c.plus) return bad('already refitted');
        c.plus = true;
        run.stats.refits++;
        ev.push({ type: 'refitted', id: c.id });
        run.pick = null;
        run.phase = 'map';
        return ev;
      }
      run.deck.splice(i, 1);
      run.stats.cardsRemoved++;
      run.removals++;
      ev.push({ type: 'removed', id: c.id });
      if (p.from === 'shop') {
        const s = run.shop!;
        run.gold -= s.removePrice;
        run.stats.goldSpent += s.removePrice;
        s.removed = true;
        ev.push({ type: 'gold', n: -s.removePrice });
      }
      back();
      return ev;
    }
  }
}

export interface RunSummary {
  result: 'won' | 'lost' | 'running';
  seed: number;
  act: number;
  actName: string;
  hp: number;
  maxHp: number;
  gold: number;
  deckSize: number;
  charms: string[];
  deathBy: string | null;
  stats: RunStats;
}

export function summary(content: Content, run: Run): RunSummary {
  return {
    result: run.phase === 'won' ? 'won' : run.phase === 'lost' ? 'lost' : 'running',
    seed: run.seed,
    act: run.act + 1,
    actName: content.acts[run.act]!.name,
    hp: run.hp,
    maxHp: run.maxHp,
    gold: run.gold,
    deckSize: run.deck.length,
    charms: [...run.charms],
    deathBy: run.deathBy,
    stats: { ...run.stats },
  };
}

export { STATUS_INFO };
