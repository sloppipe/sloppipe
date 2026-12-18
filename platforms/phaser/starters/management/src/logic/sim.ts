// Deterministic bakery simulation. No Phaser, no DOM, no clocks: the renderer applies player
// actions with act() and advances shop time with tick(); logic tests drive exactly this code.
// Same seed + same actions at the same ticks -> the same state, always.
//
// Money and goods move only through these events (the ledger the conservation test replays):
//   buy    cash -> supplier,         + ingredient units            (source of ingredients, sink of cash)
//   bake   ingredient units -> one queued item                     (conversion)
//   baked  queued item -> shelf                                    (internal move)
//   sale   shelf item -> customer,   + cash                        (sink of goods, source of cash)
//   waste  unsold shelf / oven / queue items at closing            (sink of goods)
//   rent   cash -> landlord, once per day at closing               (sink of cash)

import type { Economy } from './economy.ts';
import { rngStep } from './rng.ts';

export type Phase = 'morning' | 'open' | 'evening' | 'ended';

export interface Customer {
  id: number;
  /** Tick of the day they walk in. */
  at: number;
  /** What they came for; if it is sold out they take anything else on the shelf they can afford. */
  want: string;
  /** Budget as a percent of each good's fair price (see budgetFor). */
  pct: number;
}

export interface Waiting extends Customer {
  patience: number;
}

export interface DayReport {
  day: number;
  customers: number;
  revenue: number;
  purchases: number;
  rent: number;
  served: number;
  lostPricey: number;
  lostStockout: number;
  wasted: number;
}

export interface Sim {
  seed: number;
  /** RNG state (uint32); saved with the game. */
  rng: number;
  phase: Phase;
  /** 1-based. */
  day: number;
  /** Ticks into the open day. */
  tick: number;
  cash: number;
  rep: number;
  stock: Record<string, number>;
  shelf: Record<string, number>;
  queue: string[];
  oven: ({ good: string; left: number } | null)[];
  prices: Record<string, number>;
  /** Today's arrivals, generated when the shop opens. */
  schedule: Customer[];
  nextArrival: number;
  line: Waiting[];
  nextCustomerId: number;
  ledger: { sales: number; purchases: number; rent: number };
  flows: {
    bought: Record<string, number>;
    used: Record<string, number>;
    queued: Record<string, number>;
    baked: Record<string, number>;
    sold: Record<string, number>;
    wasted: Record<string, number>;
  };
  today: DayReport;
  days: DayReport[];
  result: { stars: number; title: string; profit: number; bankrupt: boolean; won: boolean } | null;
}

export type Action =
  | { type: 'buy'; ingredient: string; packs?: number }
  | { type: 'bake'; good: string; count?: number }
  | { type: 'price'; good: string; price: number }
  | { type: 'open' }
  | { type: 'next' };

export type SimEvent =
  | { type: 'buy'; ingredient: string; packs: number; units: number; cost: number }
  | { type: 'bake'; good: string; uses: Record<string, number> }
  | { type: 'ovenStart'; good: string; slot: number }
  | { type: 'baked'; good: string; slot: number }
  | { type: 'price'; good: string; price: number }
  | { type: 'open'; day: number; customers: number }
  | { type: 'arrive'; id: number; want: string }
  | { type: 'sale'; id: number; good: string; price: number; substitute: boolean }
  | { type: 'leave'; id: number; reason: 'pricey' | 'stockout' | 'closing' }
  | { type: 'waste'; good: string; count: number; from: 'shelf' | 'oven' | 'queue' }
  | { type: 'rent'; amount: number }
  | { type: 'close'; day: number }
  | { type: 'morning'; day: number }
  | { type: 'end'; stars: number; title: string; profit: number; bankrupt: boolean; won: boolean }
  | { type: 'refused'; action: Action['type']; reason: string };

const zeros = (ids: string[]) => Object.fromEntries(ids.map((i) => [i, 0])) as Record<string, number>;

function emptyDay(day: number): DayReport {
  return { day, customers: 0, revenue: 0, purchases: 0, rent: 0, served: 0, lostPricey: 0, lostStockout: 0, wasted: 0 };
}

export function createSim(eco: Economy, seed = 1): Sim {
  const ing = eco.ingredients.map((i) => i.id);
  const goods = eco.goods.map((g) => g.id);
  return {
    seed,
    rng: (seed * 2654435761) >>> 0,
    phase: 'morning',
    day: 1,
    tick: 0,
    cash: eco.startCash,
    rep: eco.reputation.start,
    stock: zeros(ing),
    shelf: zeros(goods),
    queue: [],
    oven: Array.from({ length: eco.ovenSlots }, () => null),
    prices: Object.fromEntries(eco.goods.map((g) => [g.id, g.startPrice])),
    schedule: [],
    nextArrival: 0,
    line: [],
    nextCustomerId: 1,
    ledger: { sales: 0, purchases: 0, rent: 0 },
    flows: { bought: zeros(ing), used: zeros(ing), queued: zeros(goods), baked: zeros(goods), sold: zeros(goods), wasted: zeros(goods) },
    today: emptyDay(1),
    days: [],
    result: null,
  };
}

function rand(sim: Sim): number {
  const [v, s] = rngStep(sim.rng);
  sim.rng = s;
  return v;
}

/** Customers expected today at the current reputation (what the strategies plan for). */
export function expectedCustomers(eco: Economy, sim: Sim): number {
  const base = eco.customers.perDay[sim.day - 1] ?? 0;
  const mid = (eco.reputation.min + eco.reputation.max) / 2;
  const span = Math.max(1, (eco.reputation.max - eco.reputation.min) / 2);
  return Math.max(0, Math.round(base * (1 + eco.customers.reputationEffect * ((sim.rep - mid) / span))));
}

function clampRep(eco: Economy, v: number): number {
  return Math.max(eco.reputation.min, Math.min(eco.reputation.max, v));
}

/** Apply one player action. Invalid actions change nothing and return a 'refused' event. */
export function act(sim: Sim, eco: Economy, a: Action): SimEvent[] {
  const refuse = (reason: string): SimEvent[] => [{ type: 'refused', action: a.type, reason }];
  if (sim.phase === 'ended') return refuse('the run is over');
  switch (a.type) {
    case 'buy': {
      const ing = eco.ingredients.find((i) => i.id === a.ingredient);
      const packs = a.packs ?? 1;
      if (!ing || !Number.isInteger(packs) || packs < 1) return refuse('unknown ingredient');
      if (sim.phase !== 'morning') return refuse('the supplier only delivers in the morning');
      const cost = packs * ing.packCost;
      if (cost > sim.cash) return refuse('not enough cash');
      const units = packs * ing.pack;
      sim.cash -= cost;
      sim.stock[ing.id] = (sim.stock[ing.id] ?? 0) + units;
      sim.ledger.purchases += cost;
      sim.flows.bought[ing.id] = (sim.flows.bought[ing.id] ?? 0) + units;
      sim.today.purchases += cost;
      return [{ type: 'buy', ingredient: ing.id, packs, units, cost }];
    }
    case 'bake': {
      const good = eco.goods.find((g) => g.id === a.good);
      const count = a.count ?? 1;
      if (!good || !Number.isInteger(count) || count < 1) return refuse('unknown good');
      if (sim.phase !== 'morning' && sim.phase !== 'open') return refuse('the oven is off for the night');
      for (const [ing, n] of Object.entries(good.uses)) if ((sim.stock[ing] ?? 0) < n * count) return refuse(`not enough ${ing}`);
      const out: SimEvent[] = [];
      for (let k = 0; k < count; k++) {
        for (const [ing, n] of Object.entries(good.uses)) {
          sim.stock[ing] = (sim.stock[ing] ?? 0) - n;
          sim.flows.used[ing] = (sim.flows.used[ing] ?? 0) + n;
        }
        sim.queue.push(good.id);
        sim.flows.queued[good.id] = (sim.flows.queued[good.id] ?? 0) + 1;
        out.push({ type: 'bake', good: good.id, uses: { ...good.uses } });
      }
      if (sim.phase === 'open') out.push(...fillOven(sim, eco));
      return out;
    }
    case 'price': {
      if (!eco.goods.some((g) => g.id === a.good) || !Number.isFinite(a.price)) return refuse('unknown good');
      const price = Math.max(eco.prices.min, Math.min(eco.prices.max, Math.round(a.price)));
      sim.prices[a.good] = price;
      return [{ type: 'price', good: a.good, price }];
    }
    case 'open': {
      if (sim.phase !== 'morning') return refuse('the shop is not in its morning');
      sim.phase = 'open';
      sim.tick = 0;
      sim.schedule = makeSchedule(sim, eco);
      sim.nextArrival = 0;
      sim.today.customers = sim.schedule.length;
      return [{ type: 'open', day: sim.day, customers: sim.schedule.length }, ...fillOven(sim, eco)];
    }
    case 'next': {
      if (sim.phase !== 'evening') return refuse('the day is not over');
      sim.day++;
      sim.phase = 'morning';
      sim.tick = 0;
      sim.today = emptyDay(sim.day);
      return [{ type: 'morning', day: sim.day }];
    }
  }
}

function makeSchedule(sim: Sim, eco: Economy): Customer[] {
  const n = expectedCustomers(eco, sim);
  const total = eco.goods.reduce((s, g) => s + g.weight, 0);
  const last = eco.openTicks - eco.customers.lastArrivalBeforeClose;
  const list: Customer[] = [];
  for (let i = 0; i < n; i++) {
    const at = Math.floor(rand(sim) * last);
    let pick = rand(sim) * total;
    let want = eco.goods[0]!;
    for (const g of eco.goods) {
      pick -= g.weight;
      if (pick < 0) {
        want = g;
        break;
      }
    }
    const pct = eco.customers.budgetMinPct + Math.floor(rand(sim) * (eco.customers.budgetMaxPct - eco.customers.budgetMinPct + 1));
    list.push({ id: sim.nextCustomerId++, at, want: want.id, pct });
  }
  return list.sort((a, b) => a.at - b.at || a.id - b.id);
}

/** Most a customer pays for `good` (coins). */
export function budgetFor(eco: Economy, c: Customer, good: string): number {
  const g = eco.goods.find((x) => x.id === good);
  return g ? Math.floor((g.fairPrice * c.pct) / 100) : 0;
}

function fillOven(sim: Sim, eco: Economy): SimEvent[] {
  const out: SimEvent[] = [];
  sim.oven.forEach((slot, i) => {
    if (slot || sim.queue.length === 0) return;
    const good = sim.queue.shift()!;
    const g = eco.goods.find((x) => x.id === good)!;
    sim.oven[i] = { good, left: g.bakeTicks };
    out.push({ type: 'ovenStart', good, slot: i });
  });
  return out;
}

/** Advance the open shop by one tick. No-op outside opening hours. */
export function tick(sim: Sim, eco: Economy): SimEvent[] {
  if (sim.phase !== 'open') return [];
  const out: SimEvent[] = [];
  // Oven
  sim.oven.forEach((slot, i) => {
    if (!slot) return;
    slot.left--;
    if (slot.left <= 0) {
      sim.shelf[slot.good] = (sim.shelf[slot.good] ?? 0) + 1;
      sim.flows.baked[slot.good] = (sim.flows.baked[slot.good] ?? 0) + 1;
      out.push({ type: 'baked', good: slot.good, slot: i });
      sim.oven[i] = null;
    }
  });
  out.push(...fillOven(sim, eco));
  // Arrivals: a customer who finds the price above their budget turns around at the door.
  while (sim.nextArrival < sim.schedule.length && sim.schedule[sim.nextArrival]!.at <= sim.tick) {
    const c = sim.schedule[sim.nextArrival++]!;
    out.push({ type: 'arrive', id: c.id, want: c.want });
    if ((sim.prices[c.want] ?? 0) > budgetFor(eco, c, c.want)) {
      sim.rep = clampRep(eco, sim.rep + eco.reputation.tooPricey);
      sim.today.lostPricey++;
      out.push({ type: 'leave', id: c.id, reason: 'pricey' });
    } else sim.line.push({ ...c, patience: eco.customers.patienceTicks });
  }
  // Serve the line in order; whoever can't be served waits, and gives up when patience runs out.
  const still: Waiting[] = [];
  for (const w of sim.line) {
    const affordable = (g: string) => (sim.shelf[g] ?? 0) > 0 && (sim.prices[g] ?? 0) <= budgetFor(eco, w, g);
    const take = affordable(w.want) ? w.want : eco.goods.map((g) => g.id).find((g) => g !== w.want && affordable(g));
    if (take) {
      const price = sim.prices[take] ?? 0;
      sim.shelf[take]!--;
      sim.cash += price;
      sim.ledger.sales += price;
      sim.flows.sold[take] = (sim.flows.sold[take] ?? 0) + 1;
      sim.today.revenue += price;
      sim.today.served++;
      sim.rep = clampRep(eco, sim.rep + eco.reputation.served);
      out.push({ type: 'sale', id: w.id, good: take, price, substitute: take !== w.want });
    } else if (--w.patience <= 0) {
      sim.today.lostStockout++;
      sim.rep = clampRep(eco, sim.rep + eco.reputation.stockout);
      out.push({ type: 'leave', id: w.id, reason: 'stockout' });
    } else still.push(w);
  }
  sim.line = still;
  sim.tick++;
  if (sim.tick >= eco.openTicks) out.push(...close(sim, eco));
  return out;
}

function close(sim: Sim, eco: Economy): SimEvent[] {
  const out: SimEvent[] = [];
  for (const w of sim.line) out.push({ type: 'leave', id: w.id, reason: 'closing' });
  sim.line = [];
  const waste = (good: string, count: number, from: 'shelf' | 'oven' | 'queue') => {
    if (count <= 0) return;
    sim.flows.wasted[good] = (sim.flows.wasted[good] ?? 0) + count;
    sim.today.wasted += count;
    out.push({ type: 'waste', good, count, from });
  };
  for (const g of eco.goods) {
    waste(g.id, sim.shelf[g.id] ?? 0, 'shelf');
    sim.shelf[g.id] = 0;
  }
  sim.oven.forEach((slot, i) => {
    if (slot) waste(slot.good, 1, 'oven');
    sim.oven[i] = null;
  });
  for (const g of eco.goods) waste(g.id, sim.queue.filter((q) => q === g.id).length, 'queue');
  sim.queue = [];
  sim.cash -= eco.rentPerDay;
  sim.ledger.rent += eco.rentPerDay;
  sim.today.rent = eco.rentPerDay;
  out.push({ type: 'rent', amount: eco.rentPerDay });
  out.push({ type: 'close', day: sim.day });
  sim.days.push({ ...sim.today });
  sim.phase = 'evening';
  const bankrupt = sim.cash < 0;
  if (bankrupt || sim.day >= eco.days) {
    sim.phase = 'ended';
    sim.result = rate(sim, eco, bankrupt);
    out.push({ type: 'end', ...sim.result });
  }
  return out;
}

export function rate(sim: Sim, eco: Economy, bankrupt: boolean): NonNullable<Sim['result']> {
  const profit = sim.cash - eco.startCash;
  const r = bankrupt ? undefined : eco.rating.find((x) => profit >= x.minProfit);
  const stars = r?.stars ?? 0;
  return { stars, title: r?.title ?? eco.lossTitle, profit, bankrupt, won: stars >= eco.winStars };
}

/** Items of each good currently in the oven or waiting for it. */
export function inProgress(sim: Sim): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of sim.queue) out[g] = (out[g] ?? 0) + 1;
  for (const s of sim.oven) if (s) out[s.good] = (out[s.good] ?? 0) + 1;
  return out;
}
