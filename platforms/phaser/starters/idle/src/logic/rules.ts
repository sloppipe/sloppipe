// The whole game as pure functions over plain data. No Phaser, no DOM, no clock: time comes in as
// milliseconds through `advance` and `away`, so tests and the balance bot run the real rules.
//
// Numbers: prices are never stored or updated step by step. A price is always computed from the
// count owned, `ceil(cost * mult * growth ** owned)`, so buying one at a time, ten at a time or
// after a reload gives exactly the same price, and float error cannot pile up. Balances only add
// production and subtract a price that was just checked to be affordable, then pass through
// `safe` (never negative, never NaN, never above MAX).

import type { Content, Generator, Need, Unlock, Upgrade } from './content.ts';
import { safe } from './num.ts';

export interface State {
  glow: number;
  /** Glow gathered this night (since the last release). */
  earned: number;
  /** Glow gathered over all nights. */
  total: number;
  /** Glow gathered by hand, all nights. */
  tapGlow: number;
  taps: number;
  owned: Record<string, number>;
  /** Upgrades bought this night. */
  upgrades: string[];
  /** Unspent stars. */
  stars: number;
  /** Stars ever earned; each adds a production bonus whether spent or not. */
  starsEarned: number;
  perks: string[];
  releases: number;
  /** Finished goals: the chain index of the next one. */
  goals: number;
  finale: boolean;
  /** Play time (ms) when the finale was reached. */
  finaleAt: number | null;
  /** Time played live (ms) and time credited while away (ms). */
  playMs: number;
  awayMs: number;
  /** Fractions carried between ticks: ms not yet ticked, auto-taps not yet made. */
  carryMs: number;
  carryTaps: number;
}

export type BuyAmount = 1 | 10 | 'max';

export type Action =
  | { t: 'tap' }
  | { t: 'buy'; gen: string; n: BuyAmount }
  | { t: 'upgrade'; id: string }
  | { t: 'release' }
  | { t: 'perk'; id: string }
  | { t: 'finale' };

export type Event =
  | { e: 'tap'; glow: number }
  | { e: 'bought'; gen: string; n: number; cost: number }
  | { e: 'upgrade'; id: string }
  | { e: 'release'; stars: number }
  | { e: 'perk'; id: string }
  | { e: 'finale' }
  | { e: 'goal'; id: string; index: number }
  | { e: 'nope'; why: string };

export function newState(c: Content): State {
  const owned: Record<string, number> = {};
  for (const g of c.generators) owned[g.id] = 0;
  return {
    glow: 0,
    earned: 0,
    total: 0,
    tapGlow: 0,
    taps: 0,
    owned,
    upgrades: [],
    stars: 0,
    starsEarned: 0,
    perks: [],
    releases: 0,
    goals: 0,
    finale: false,
    finaleAt: null,
    playMs: 0,
    awayMs: 0,
    carryMs: 0,
    carryTaps: 0,
  };
}

// ------------------------------------------------------------------ production

export interface Production {
  /** Glow per second per creature kind (all of them, multipliers applied). */
  byGen: Record<string, number>;
  /** Total glow per second. */
  rate: number;
  /** Glow from one tap. */
  tap: number;
  /** Automatic taps per second (perk). */
  autoTaps: number;
  /** The multiplier on everything (upgrades, perks, stars, goals). */
  all: number;
}

function perkEffects(c: Content, s: State) {
  return c.perks.filter((p) => s.perks.includes(p.id)).map((p) => p.effect);
}

function boughtUpgrades(c: Content, s: State): Upgrade[] {
  return c.upgrades.filter((u) => s.upgrades.includes(u.id));
}

export function production(c: Content, s: State): Production {
  const ups = boughtUpgrades(c, s);
  const perks = perkEffects(c, s);
  const kinds = c.generators.filter((g) => (s.owned[g.id] ?? 0) > 0).length;
  let all = (1 + c.rules.release.bonusPerStar * s.starsEarned) * (1 + c.rules.goalBonus * s.goals);
  let tapMult = 1;
  let share = 0;
  for (const u of ups) {
    const e = u.effect;
    if ('all' in e) all *= e.all;
    else if ('kinship' in e) all *= 1 + (e.kinship / 100) * kinds;
    else if ('tap' in e) tapMult *= e.tap;
    else if ('tapShare' in e) share += e.tapShare;
  }
  let autoTaps = 0;
  for (const e of perks) {
    if ('all' in e) all *= e.all;
    else if ('tap' in e) tapMult *= e.tap;
    else if ('autoTap' in e) autoTaps += e.autoTap;
  }
  const byGen: Record<string, number> = {};
  let rate = 0;
  for (const g of c.generators) {
    let m = 1;
    let syn = 0;
    for (const u of ups) {
      const e = u.effect;
      if ('gen' in e && e.gen === g.id) m *= e.mult;
      else if ('synergy' in e && e.synergy === g.id) syn += (e.pct / 100) * (s.owned[e.per] ?? 0);
    }
    const r = safe(g.rate * (s.owned[g.id] ?? 0) * m * (1 + syn) * all);
    byGen[g.id] = r;
    rate += r;
  }
  rate = safe(rate);
  return { byGen, rate, tap: safe(c.rules.tap * tapMult + share * rate), autoTaps, all };
}

/** What one more of `gen` would add per second right now (for the shop's "+x/s" and the bot). */
export function marginalRate(c: Content, s: State, gen: string): number {
  const owned = s.owned[gen] ?? 0;
  const before = production(c, s);
  const after = production(c, { ...s, owned: { ...s.owned, [gen]: owned + 1 } });
  return Math.max(0, after.rate - before.rate);
}

// ------------------------------------------------------------------ prices

export function costMult(c: Content, s: State): number {
  let m = 1;
  for (const e of perkEffects(c, s)) if ('cost' in e) m *= e.cost;
  return m;
}

/** Price of the creature number `k` (0-based) of `g`, from the closed form. */
export function priceAt(g: Generator, k: number, mult: number): number {
  const v = g.cost * mult * g.growth ** k;
  return safe(v < 9e15 ? Math.ceil(v) : v);
}

export function genOf(c: Content, id: string): Generator | undefined {
  return c.generators.find((g) => g.id === id);
}

/** Price and count for buying `n` of `gen` now. 'max' buys as many as the glow allows (at least
 * the price of one is reported, so the button can show it). */
export function quote(c: Content, s: State, gen: string, n: BuyAmount): { count: number; cost: number } {
  const g = genOf(c, gen);
  if (!g) return { count: 0, cost: 0 };
  const owned = s.owned[gen] ?? 0;
  const mult = costMult(c, s);
  if (n === 'max') {
    let count = 0;
    let cost = 0;
    while (count < 1000) {
      const p = priceAt(g, owned + count, mult);
      if (cost + p > s.glow) break;
      cost += p;
      count++;
    }
    return count === 0 ? { count: 1, cost: priceAt(g, owned, mult) } : { count, cost };
  }
  let cost = 0;
  for (let k = 0; k < n; k++) cost += priceAt(g, owned + k, mult);
  return { count: n, cost: safe(cost) };
}

// ------------------------------------------------------------------ unlocks, goals, release

export function isUnlocked(c: Content, s: State, u: Unlock): boolean {
  if ('own' in u) return (s.owned[u.own[0]] ?? 0) >= u.own[1];
  if ('earned' in u) return s.earned >= u.earned;
  if ('taps' in u) return s.taps >= u.taps;
  if ('releases' in u) return s.releases >= u.releases;
  return s.starsEarned >= u.stars;
}

/** Upgrades the shop offers now: unlocked and not bought, cheapest first. */
export function offeredUpgrades(c: Content, s: State): Upgrade[] {
  return c.upgrades.filter((u) => !s.upgrades.includes(u.id) && isUnlocked(c, s, u.unlock)).sort((a, b) => a.cost - b.cost);
}

/** Creatures shown in the shop: everything owned, plus the next one to discover. */
export function visibleGens(c: Content, s: State): Generator[] {
  const out: Generator[] = [];
  for (const g of c.generators) {
    out.push(g);
    if ((s.owned[g.id] ?? 0) === 0 && s.total < g.cost * 0.5) break;
  }
  return out;
}

export function progress(c: Content, s: State, need: Need): [number, number] {
  if ('tapGlow' in need) return [s.tapGlow, need.tapGlow];
  if ('own' in need) return [s.owned[need.own[0]] ?? 0, need.own[1]];
  if ('rate' in need) return [production(c, s).rate, need.rate];
  if ('upgrades' in need) return [s.upgrades.length, need.upgrades];
  if ('earned' in need) return [s.earned, need.earned];
  if ('releases' in need) return [s.releases, need.releases];
  if ('perks' in need) return [s.perks.length, need.perks];
  if ('stars' in need) return [s.starsEarned, need.stars];
  return [s.finale ? 1 : 0, 1];
}

function checkGoals(c: Content, s: State, out: Event[]): boolean {
  let any = false;
  while (s.goals < c.goals.length) {
    const g = c.goals[s.goals]!;
    const [have, want] = progress(c, s, g.need);
    if (have < want) break;
    out.push({ e: 'goal', id: g.id, index: s.goals });
    s.goals++;
    any = true;
  }
  return any;
}

/** Stars a release would give now (0 when it is not offered yet). */
export function pendingStars(c: Content, s: State): number {
  const r = c.rules.release;
  if (s.earned < r.minEarned) return 0;
  return Math.floor((s.earned / r.divisor) ** r.power);
}

export function finaleOpen(c: Content, s: State): boolean {
  return !s.finale && isUnlocked(c, s, c.rules.finale.unlock);
}

function startOwned(c: Content, s: State): Record<string, number> {
  const owned: Record<string, number> = {};
  for (const g of c.generators) owned[g.id] = 0;
  for (const e of perkEffects(c, s)) if ('start' in e) for (const [id, n] of e.start) owned[id] = Math.max(owned[id] ?? 0, n);
  return owned;
}

// ------------------------------------------------------------------ actions and time

function gain(s: State, glow: number, byHand: boolean): void {
  const g = safe(glow);
  s.glow = safe(s.glow + g);
  s.earned = safe(s.earned + g);
  s.total = safe(s.total + g);
  if (byHand) s.tapGlow = safe(s.tapGlow + g);
}

/** Apply one player action. Mutates `s`; returns what happened. */
export function act(c: Content, s: State, a: Action): Event[] {
  const out: Event[] = [];
  switch (a.t) {
    case 'tap': {
      const v = production(c, s).tap;
      s.taps++;
      gain(s, v, true);
      out.push({ e: 'tap', glow: v });
      break;
    }
    case 'buy': {
      const q = quote(c, s, a.gen, a.n);
      if (!genOf(c, a.gen) || q.count === 0) out.push({ e: 'nope', why: 'unknown creature' });
      else if (q.cost > s.glow) out.push({ e: 'nope', why: 'not enough glow' });
      else {
        s.glow = safe(s.glow - q.cost);
        s.owned[a.gen] = (s.owned[a.gen] ?? 0) + q.count;
        out.push({ e: 'bought', gen: a.gen, n: q.count, cost: q.cost });
      }
      break;
    }
    case 'upgrade': {
      const u = offeredUpgrades(c, s).find((x) => x.id === a.id);
      if (!u) out.push({ e: 'nope', why: 'not offered' });
      else if (u.cost > s.glow) out.push({ e: 'nope', why: 'not enough glow' });
      else {
        s.glow = safe(s.glow - u.cost);
        s.upgrades.push(u.id);
        out.push({ e: 'upgrade', id: u.id });
      }
      break;
    }
    case 'release': {
      const stars = pendingStars(c, s);
      if (stars < 1) out.push({ e: 'nope', why: 'nothing to release yet' });
      else {
        s.stars += stars;
        s.starsEarned += stars;
        s.releases++;
        s.glow = 0;
        s.earned = 0;
        s.upgrades = [];
        s.owned = startOwned(c, s);
        out.push({ e: 'release', stars });
      }
      break;
    }
    case 'perk': {
      const p = c.perks.find((x) => x.id === a.id);
      if (!p || s.perks.includes(p.id)) out.push({ e: 'nope', why: 'not available' });
      else if (p.cost > s.stars) out.push({ e: 'nope', why: 'not enough stars' });
      else {
        s.stars -= p.cost;
        s.perks.push(p.id);
        // A head start applies at once (the night has usually just begun).
        if ('start' in p.effect) for (const [id, n] of p.effect.start) s.owned[id] = Math.max(s.owned[id] ?? 0, n);
        out.push({ e: 'perk', id: p.id });
      }
      break;
    }
    case 'finale': {
      if (!finaleOpen(c, s)) out.push({ e: 'nope', why: 'not open' });
      else if (c.rules.finale.cost > s.glow) out.push({ e: 'nope', why: 'not enough glow' });
      else {
        s.glow = safe(s.glow - c.rules.finale.cost);
        s.finale = true;
        s.finaleAt = s.playMs;
        out.push({ e: 'finale' });
      }
      break;
    }
  }
  checkGoals(c, s, out);
  return out;
}

/** Live time: `ms` of play, stepped in fixed ticks (production, auto-taps, goals). Negative or
 * non-finite input counts as nothing. */
export function advance(c: Content, s: State, ms: number): Event[] {
  const out: Event[] = [];
  if (!(ms > 0) || !Number.isFinite(ms)) return out;
  const tick = c.rules.tickMs;
  s.carryMs += ms;
  let p = production(c, s);
  while (s.carryMs >= tick) {
    s.carryMs -= tick;
    s.playMs += tick;
    gain(s, (p.rate * tick) / 1000, false);
    if (p.autoTaps > 0) {
      s.carryTaps += (p.autoTaps * tick) / 1000;
      while (s.carryTaps >= 1) {
        s.carryTaps -= 1;
        gain(s, p.tap, false);
      }
    }
    if (checkGoals(c, s, out)) p = production(c, s);
  }
  return out;
}

export interface AwayReport {
  /** Time actually away and the part credited (capped). */
  awayMs: number;
  creditedMs: number;
  capped: boolean;
  /** Glow per second while away (rate times the away share) and the glow credited. */
  rate: number;
  share: number;
  glow: number;
}

/** Time away: production at the current rate times the away share, for at most the cap. */
export function away(c: Content, s: State, ms: number): AwayReport {
  const awayMs = ms > 0 && Number.isFinite(ms) ? ms : 0;
  const cap = c.rules.away.capHours * 3600_000;
  const creditedMs = Math.min(awayMs, cap);
  let share = c.rules.away.share;
  for (const e of perkEffects(c, s)) if ('away' in e) share = Math.max(share, e.away);
  const rate = production(c, s).rate * share;
  const glow = safe((rate * creditedMs) / 1000);
  gain(s, glow, false);
  s.awayMs += creditedMs;
  checkGoals(c, s, []);
  return { awayMs, creditedMs, capped: awayMs > cap, rate, share, glow };
}

/** Every number in the state is finite and in range (used by tests and the save check). */
export function numbersOk(s: State): boolean {
  const vals = [s.glow, s.earned, s.total, s.tapGlow, s.taps, s.stars, s.starsEarned, s.releases, s.goals, s.playMs, s.awayMs, s.carryMs, s.carryTaps, ...Object.values(s.owned)];
  return vals.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
}
