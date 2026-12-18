import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EconomyError, parseEconomy, type Economy } from '../../src/logic/economy.ts';
import { fnv1a, mulberry32 } from '../../src/logic/rng.ts';
import { SAVE_SCHEMA, deserialize, serialize } from '../../src/logic/save.ts';
import { act, budgetFor, createSim, inProgress, tick, type Action, type Sim, type SimEvent } from '../../src/logic/sim.ts';
import { MAX_TICKS_PER_FRAME, ticksDue } from '../../src/logic/time.ts';
import { greedy, hoarder, idle, planActions, playRun, sensible } from '../support/strategies.ts';

const RAW = JSON.parse(readFileSync(new URL('../../economy/economy.json', import.meta.url), 'utf8'));
const eco: Economy = parseEconomy(RAW);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const hash = (v: unknown) => fnv1a(JSON.stringify(v));
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** Independent books kept from events only. If the sim moved coins or items any other way, the
 * replay and the state disagree. */
class Books {
  cash = eco.startCash;
  stock: Record<string, number> = {};
  items: Record<string, number> = {}; // queued + in oven + on shelf
  sales = 0;
  purchases = 0;
  rent = 0;
  apply(events: SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'buy') {
        this.cash -= e.cost;
        this.purchases += e.cost;
        this.stock[e.ingredient] = (this.stock[e.ingredient] ?? 0) + e.units;
      } else if (e.type === 'bake') {
        for (const [i, n] of Object.entries(e.uses)) this.stock[i] = (this.stock[i] ?? 0) - n;
        this.items[e.good] = (this.items[e.good] ?? 0) + 1;
      } else if (e.type === 'sale') {
        this.cash += e.price;
        this.sales += e.price;
        this.items[e.good] = (this.items[e.good] ?? 0) - 1;
      } else if (e.type === 'waste') this.items[e.good] = (this.items[e.good] ?? 0) - e.count;
      else if (e.type === 'rent') {
        this.cash -= e.amount;
        this.rent += e.amount;
      }
    }
  }
  check(sim: Sim): void {
    expect(sim.cash, 'cash = start + sales - purchases - rent').toBe(this.cash);
    expect(sim.ledger).toEqual({ sales: this.sales, purchases: this.purchases, rent: this.rent });
    const held = inProgress(sim);
    for (const i of eco.ingredients) {
      expect(sim.stock[i.id], `${i.id} = bought - used`).toBe(this.stock[i.id] ?? 0);
      expect(sim.stock[i.id]).toBeGreaterThanOrEqual(0);
      expect(sim.flows.bought[i.id]! - sim.flows.used[i.id]!).toBe(sim.stock[i.id]);
    }
    for (const g of eco.goods) {
      const here = (sim.shelf[g.id] ?? 0) + (held[g.id] ?? 0);
      expect(here, `${g.id} on shelf + in oven = baked - sold - wasted`).toBe(this.items[g.id] ?? 0);
      expect(sim.shelf[g.id]).toBeGreaterThanOrEqual(0);
      expect(sim.flows.queued[g.id]! - sim.flows.sold[g.id]! - sim.flows.wasted[g.id]!).toBe(here);
      // Ingredients used match the recipe exactly.
    }
    for (const i of eco.ingredients) {
      const want = eco.goods.reduce((s, g) => s + (g.uses[i.id] ?? 0) * sim.flows.queued[g.id]!, 0);
      expect(sim.flows.used[i.id], `${i.id} used = recipe x items queued`).toBe(want);
    }
  }
}

/** A random player: any action (valid or not) at random moments, plus ticks. */
function fuzzRun(seed: number, steps: number, onStep: (sim: Sim, ev: SimEvent[], a: Action | 'tick') => void): Sim {
  const r = mulberry32(seed);
  const sim = createSim(eco, seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  for (let n = 0; n < steps && sim.phase !== 'ended'; n++) {
    const roll = r();
    let a: Action | 'tick';
    if (sim.phase === 'open' && roll < 0.85) a = 'tick';
    else if (roll < 0.25) a = { type: 'buy', ingredient: pick(eco.ingredients).id, packs: 1 + Math.floor(r() * 3) };
    else if (roll < 0.6) a = { type: 'bake', good: pick(eco.goods).id, count: 1 + Math.floor(r() * 3) };
    else if (roll < 0.7) a = { type: 'price', good: pick(eco.goods).id, price: Math.floor(r() * 40) - 5 };
    else if (roll < 0.85) a = { type: 'open' };
    else if (roll < 0.95) a = { type: 'next' };
    else a = { type: 'buy', ingredient: 'gold', packs: 1 };
    const ev = a === 'tick' ? tick(sim, eco) : act(sim, eco, a);
    onStep(sim, ev, a);
  }
  return sim;
}

describe('conservation: coins and goods move only through buy, bake, sale, waste and rent', () => {
  it.each(SEEDS)('random player, seed %i: books replayed from events match the state every step', (seed) => {
    const books = new Books();
    let refused = 0;
    let before = JSON.stringify(createSim(eco, seed));
    const sim = fuzzRun(seed, 4000, (s, ev, a) => {
      if (ev.length === 1 && ev[0]!.type === 'refused') {
        refused++;
        expect(JSON.stringify(s), `refused ${JSON.stringify(a)} changed nothing`).toBe(before);
      }
      books.apply(ev);
      books.check(s);
      before = JSON.stringify(s);
    });
    expect(refused).toBeGreaterThan(5);
    expect(sim.day).toBeGreaterThanOrEqual(1);
  });

  it.each([
    ['sensible', sensible],
    ['hoarder', hoarder],
  ] as const)('%s strategy over a whole run', (_n, strat) => {
    for (const seed of SEEDS.slice(0, 3)) {
      const { sim, events } = playRun(eco, seed, strat);
      const books = new Books();
      books.apply(events);
      books.check(sim);
      expect(sim.phase).toBe('ended');
      // After closing, nothing is left in the oven or on the shelf.
      expect(Object.values(sim.shelf).every((n) => n === 0)).toBe(true);
      expect(sim.queue).toEqual([]);
    }
  });
});

describe('determinism', () => {
  it('same seed and same actions -> identical state and event stream', () => {
    for (const seed of [1, 2, 3]) {
      const a = playRun(eco, seed, sensible);
      const b = playRun(eco, seed, sensible);
      expect(hash(a.sim)).toBe(hash(b.sim));
      expect(hash(a.events)).toBe(hash(b.events));
    }
    expect(new Set(SEEDS.map((s) => hash(playRun(eco, s, sensible).events))).size).toBe(SEEDS.length);
  });

  it('the random player is reproducible too', () => {
    const t = (seed: number) => hash(fuzzRun(seed, 3000, () => {}));
    expect(t(9)).toBe(t(9));
  });
});

describe('save and load', () => {
  /** Snapshots at interesting moments: morning, mid-day with a line and a busy oven, evening. */
  function moments(seed: number): Sim[] {
    const out: Sim[] = [];
    const sim = createSim(eco, seed);
    out.push(clone(sim));
    for (const a of planActions(sensible(eco, sim))) act(sim, eco, a);
    act(sim, eco, { type: 'open' });
    // Stop mid-morning with loaves in the oven and customers waiting in line.
    while (sim.tick < 60 && !(sim.line.length > 0 && sim.oven.some(Boolean))) tick(sim, eco);
    expect(sim.line.length).toBeGreaterThan(0);
    expect(sim.oven.some(Boolean)).toBe(true);
    out.push(clone(sim));
    while (sim.phase === 'open') tick(sim, eco);
    out.push(clone(sim));
    return out;
  }

  it('serialize -> deserialize gives back an equal state, and both continue identically', () => {
    for (const snap of moments(4)) {
      const text = serialize(snap, eco);
      expect(JSON.parse(text).schema).toBe(SAVE_SCHEMA);
      const r = deserialize(text, eco);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.sim).toEqual(snap);
      const go = (s: Sim) => {
        const evs: SimEvent[] = [];
        for (let guard = 0; guard < 5000 && s.phase !== 'ended'; guard++) {
          if (s.phase === 'morning') {
            for (const a of planActions(sensible(eco, s))) evs.push(...act(s, eco, a));
            evs.push(...act(s, eco, { type: 'open' }));
          } else if (s.phase === 'open') evs.push(...tick(s, eco));
          else evs.push(...act(s, eco, { type: 'next' }));
        }
        return hash({ s, evs });
      };
      expect(go(r.sim)).toBe(go(clone(snap)));
    }
  });

  it('refuses newer schemas, other economies, damaged or foreign files; migrates old ones', () => {
    const sim = createSim(eco, 1);
    const good = JSON.parse(serialize(sim, eco));
    expect(deserialize(JSON.stringify({ ...good, schema: SAVE_SCHEMA + 1 }), eco)).toMatchObject({ ok: false, reason: expect.stringMatching(/newer version/) });
    expect(deserialize(JSON.stringify({ ...good, economy: 'deadbeef' }), eco)).toMatchObject({ ok: false, reason: expect.stringMatching(/different economy/) });
    expect(deserialize(JSON.stringify({ ...good, sim: { ...sim, cash: 1.5 } }), eco)).toMatchObject({ ok: false, reason: expect.stringMatching(/damaged: cash/) });
    expect(deserialize('{not json', eco)).toMatchObject({ ok: false });
    expect(deserialize('{"hello":1}', eco)).toMatchObject({ ok: false, reason: 'not a save file' });
    const { days: _d, ...v0sim } = sim;
    const migrated = deserialize(JSON.stringify({ schema: 0, economy: eco.fingerprint, sim: v0sim }), eco);
    expect(migrated).toMatchObject({ ok: true });
    if (migrated.ok) expect(migrated.sim).toEqual(sim);
  });
});

describe('balance: the default economy can be won and lost', () => {
  it.each(SEEDS)('sensible play wins (>= winStars) on seed %i', (seed) => {
    const { sim } = playRun(eco, seed, sensible);
    expect(sim.result?.won, JSON.stringify(sim.result)).toBe(true);
    expect(sim.result!.stars).toBeGreaterThanOrEqual(eco.winStars);
    expect(sim.result!.bankrupt).toBe(false);
  });

  it('doing nothing goes bankrupt before the last day', () => {
    for (const seed of SEEDS) {
      const { sim } = playRun(eco, seed, idle);
      expect(sim.result).toMatchObject({ bankrupt: true, stars: 0, won: false, title: eco.lossTitle });
      expect(sim.day).toBeLessThan(eco.days);
    }
  });

  it('charging the maximum drives every customer away and loses', () => {
    for (const seed of SEEDS) {
      const { sim } = playRun(eco, seed, greedy);
      expect(sim.result?.won).toBe(false);
      expect(sim.days.every((d) => d.served === 0)).toBe(true);
    }
  });

  it('overbaking wastes far more than sensible play, and never reaches 3 stars', () => {
    let wasteH = 0;
    let wasteS = 0;
    for (const seed of SEEDS) {
      const h = playRun(eco, seed, hoarder).sim;
      const s = playRun(eco, seed, sensible).sim;
      wasteH += Object.values(h.flows.wasted).reduce((a, b) => a + b, 0);
      wasteS += Object.values(s.flows.wasted).reduce((a, b) => a + b, 0);
      expect(h.result!.stars).toBeLessThan(3);
    }
    expect(wasteH).toBeGreaterThan(wasteS * 3);
  });

  it('a run lasts the configured days when the shop survives', () => {
    const { sim } = playRun(eco, 1, sensible);
    expect(sim.days.map((d) => d.day)).toEqual(Array.from({ length: eco.days }, (_, i) => i + 1));
  });
});

describe('rules', () => {
  const opened = () => {
    const sim = createSim(eco, 3);
    act(sim, eco, { type: 'open' });
    return sim;
  };

  it('the supplier only delivers in the morning and never on credit', () => {
    const sim = createSim(eco, 1);
    const flour = eco.ingredients.find((i) => i.id === 'flour')!;
    const packs = Math.floor(sim.cash / flour.packCost);
    expect(act(sim, eco, { type: 'buy', ingredient: 'flour', packs: packs + 1 })[0]).toMatchObject({ type: 'refused', reason: 'not enough cash' });
    expect(act(sim, eco, { type: 'buy', ingredient: 'flour', packs })[0]).toMatchObject({ type: 'buy', units: packs * flour.pack });
    expect(sim.cash).toBe(eco.startCash - packs * flour.packCost);
    act(sim, eco, { type: 'open' });
    expect(act(sim, eco, { type: 'buy', ingredient: 'flour' })[0]).toMatchObject({ type: 'refused' });
  });

  it('baking needs every ingredient; the oven bakes in order and fills its slots', () => {
    const sim = createSim(eco, 1);
    expect(act(sim, eco, { type: 'bake', good: 'loaf' })[0]).toMatchObject({ type: 'refused', reason: 'not enough flour' });
    act(sim, eco, { type: 'buy', ingredient: 'flour', packs: 2 });
    expect(act(sim, eco, { type: 'bake', good: 'loaf', count: 3 })).toHaveLength(3);
    act(sim, eco, { type: 'open' });
    expect(sim.oven.filter(Boolean)).toHaveLength(eco.ovenSlots);
    const loaf = eco.goods.find((g) => g.id === 'loaf')!;
    for (let i = 0; i < loaf.bakeTicks - 1; i++) tick(sim, eco);
    expect(sim.flows.baked.loaf).toBe(0);
    const ev = tick(sim, eco);
    expect(ev.filter((e) => e.type === 'baked')).toHaveLength(eco.ovenSlots);
  });

  it('prices clamp to the economy range', () => {
    const sim = createSim(eco, 1);
    expect(act(sim, eco, { type: 'price', good: 'bun', price: 999 })[0]).toMatchObject({ price: eco.prices.max });
    expect(act(sim, eco, { type: 'price', good: 'bun', price: -3 })[0]).toMatchObject({ price: eco.prices.min });
  });

  it('customers pay up to their budget, take a substitute, or leave when patience runs out', () => {
    const sim = opened();
    const c = sim.schedule[0]!;
    expect(budgetFor(eco, c, c.want)).toBe(Math.floor((eco.goods.find((g) => g.id === c.want)!.fairPrice * c.pct) / 100));
    // Nothing baked: everyone who arrives and stays eventually leaves for a stockout.
    const evs: SimEvent[] = [];
    while (sim.phase === 'open') evs.push(...tick(sim, eco));
    const stock = evs.filter((e) => e.type === 'leave' && e.reason === 'stockout').length;
    const pricey = evs.filter((e) => e.type === 'leave' && e.reason === 'pricey').length;
    const closing = evs.filter((e) => e.type === 'leave' && e.reason === 'closing').length;
    expect(stock + pricey + closing).toBe(sim.schedule.length);
    expect(stock).toBeGreaterThan(0);
    expect(sim.rep).toBeLessThan(eco.reputation.start);
  });

  it('closing wastes unsold and unbaked goods and charges rent; bankruptcy ends the run', () => {
    const sim = createSim(eco, 1);
    act(sim, eco, { type: 'buy', ingredient: 'flour', packs: 3 });
    act(sim, eco, { type: 'bake', good: 'loaf', count: 9 });
    act(sim, eco, { type: 'price', good: 'loaf', price: eco.prices.max });
    act(sim, eco, { type: 'open' });
    const evs: SimEvent[] = [];
    while (sim.phase === 'open') evs.push(...tick(sim, eco));
    const wasted = evs.filter((e) => e.type === 'waste').reduce((s, e) => s + (e.type === 'waste' ? e.count : 0), 0);
    expect(wasted).toBe(9);
    expect(evs.some((e) => e.type === 'rent' && e.amount === eco.rentPerDay)).toBe(true);
    expect(sim.cash).toBe(eco.startCash - 18 - eco.rentPerDay);
    // Keep losing until the cash runs out.
    while (sim.phase !== 'ended') {
      if (sim.phase === 'evening') act(sim, eco, { type: 'next' });
      else if (sim.phase === 'morning') act(sim, eco, { type: 'open' });
      else tick(sim, eco);
    }
    expect(sim.result).toMatchObject({ bankrupt: true, stars: 0, won: false });
    expect(act(sim, eco, { type: 'open' })[0]).toMatchObject({ type: 'refused', reason: 'the run is over' });
  });

  it('rating thresholds come from the economy file', () => {
    const top = eco.rating[0]!;
    const { sim } = playRun(eco, 1, sensible);
    const want = eco.rating.find((r) => sim.result!.profit >= r.minProfit)!;
    expect(sim.result!.title).toBe(want.title);
    expect(top.stars).toBe(3);
  });
});

describe('time controls', () => {
  it('converts wall time to whole ticks at each speed', () => {
    expect(ticksDue(1000, 0, 10)).toEqual([0, 0]);
    expect(ticksDue(250, 1, 10)).toEqual([2, 50]);
    expect(ticksDue(250, 2, 10)).toEqual([5, 0]);
    expect(ticksDue(99, 1, 10)).toEqual([0, 99]);
    expect(ticksDue(5000, 2, 10)).toEqual([MAX_TICKS_PER_FRAME, 0]);
  });
});

describe('economy file', () => {
  it('the shipped economy validates and has a stable fingerprint', () => {
    expect(eco.name).toBe('Crumbworks');
    expect(parseEconomy(RAW).fingerprint).toBe(eco.fingerprint);
    expect(parseEconomy({ ...RAW, startCash: RAW.startCash + 1 }).fingerprint).not.toBe(eco.fingerprint);
  });

  it('lists every problem in a broken economy', () => {
    const bad = clone(RAW);
    bad.goods[0].uses = { flour: 2, yeast: 1 };
    bad.customers.perDay = [1, 2];
    bad.rating = [{ minProfit: 0, stars: 1, title: 'a' }, { minProfit: 10, stars: 1, title: 'b' }];
    bad.rentPerDay = -1;
    let err: EconomyError | null = null;
    try {
      parseEconomy(bad);
    } catch (e) {
      err = e as EconomyError;
    }
    expect(err).toBeInstanceOf(EconomyError);
    const msg = err!.problems.join('\n');
    expect(msg).toContain("uses unknown ingredient 'yeast'");
    expect(msg).toContain('one entry per day (5), found 2');
    expect(msg).toContain('sorted by minProfit');
    expect(msg).toContain('no rating reaches winStars');
    expect(msg).toContain('rentPerDay must be a whole number');
  });
});
