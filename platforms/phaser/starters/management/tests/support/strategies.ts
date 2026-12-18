// Player strategies for the balance tests (and the browser test's morning plan). They read the
// state and return a plan; applying it goes through the same act() calls (or UI clicks) a player
// makes. They are not AIs: just enough to show the default economy can be won and lost.

import type { Economy } from '../../src/logic/economy.ts';
import { act, createSim, expectedCustomers, tick, type Action, type Sim, type SimEvent } from '../../src/logic/sim.ts';

export interface Plan {
  prices: Record<string, number>;
  buy: Record<string, number>; // packs
  bake: Record<string, number>; // items, in this order
}

export type Strategy = (eco: Economy, sim: Sim) => Plan;

/** Bake for the customers expected today (popularity-weighted, capped by oven time), price a
 * notch under the fair price, buy only what that needs and never spend the rent. */
export const sensible: Strategy = (eco, sim) => {
  const expected = expectedCustomers(eco, sim);
  const total = eco.goods.reduce((s, g) => s + g.weight, 0);
  const bake: Record<string, number> = {};
  for (const g of eco.goods) bake[g.id] = Math.round((expected * g.weight) / total);
  // Fit the oven: total bake time over the slots must finish well before closing.
  const budgetTicks = (eco.openTicks - 15) * eco.ovenSlots;
  const time = () => eco.goods.reduce((s, g) => s + (bake[g.id] ?? 0) * g.bakeTicks, 0);
  while (time() > budgetTicks) {
    const g = [...eco.goods].sort((a, b) => (bake[b.id] ?? 0) * b.bakeTicks - (bake[a.id] ?? 0) * a.bakeTicks)[0]!;
    bake[g.id]!--;
  }
  const prices = Object.fromEntries(eco.goods.map((g) => [g.id, Math.max(eco.prices.min, g.fairPrice - 1)]));
  return { prices, bake, buy: buyFor(eco, sim, bake, eco.rentPerDay) };
};

/** Never buys or bakes: rent eats the cash. */
export const idle: Strategy = (eco) => ({ prices: Object.fromEntries(eco.goods.map((g) => [g.id, g.startPrice])), buy: {}, bake: {} });

/** Bakes sensibly but charges the maximum: everyone walks out. */
export const greedy: Strategy = (eco, sim) => ({ ...sensible(eco, sim), prices: Object.fromEntries(eco.goods.map((g) => [g.id, eco.prices.max])) });

/** Spends everything on stock and bakes all of it: most of it goes stale. */
export const hoarder: Strategy = (eco, sim) => {
  const buy: Record<string, number> = {};
  let cash = sim.cash;
  for (let k = 0; k < 50; k++)
    for (const i of eco.ingredients)
      if (cash >= i.packCost) {
        buy[i.id] = (buy[i.id] ?? 0) + 1;
        cash -= i.packCost;
      }
  const stock = { ...sim.stock };
  for (const i of eco.ingredients) stock[i.id] = (stock[i.id] ?? 0) + (buy[i.id] ?? 0) * i.pack;
  const bake: Record<string, number> = {};
  for (const g of [...eco.goods].reverse()) {
    while (Object.entries(g.uses).every(([ing, n]) => (stock[ing] ?? 0) >= n)) {
      for (const [ing, n] of Object.entries(g.uses)) stock[ing]! -= n;
      bake[g.id] = (bake[g.id] ?? 0) + 1;
    }
  }
  return { prices: Object.fromEntries(eco.goods.map((g) => [g.id, g.fairPrice])), buy, bake };
};

/** Packs needed for `bake` beyond current stock, trimmed so `reserve` cash stays unspent. */
export function buyFor(eco: Economy, sim: Sim, bake: Record<string, number>, reserve: number): Record<string, number> {
  const need: Record<string, number> = {};
  for (const g of eco.goods) for (const [ing, n] of Object.entries(g.uses)) need[ing] = (need[ing] ?? 0) + n * (bake[g.id] ?? 0);
  const buy: Record<string, number> = {};
  let cash = sim.cash - reserve;
  for (const i of eco.ingredients) {
    let packs = Math.max(0, Math.ceil(((need[i.id] ?? 0) - (sim.stock[i.id] ?? 0)) / i.pack));
    while (packs > 0 && packs * i.packCost > cash) packs--;
    buy[i.id] = packs;
    cash -= packs * i.packCost;
  }
  return buy;
}

/** Turn a plan into actions (prices, buys, bakes; bakes that lack ingredients are skipped). */
export function planActions(plan: Plan): Action[] {
  const out: Action[] = [];
  for (const [good, price] of Object.entries(plan.prices)) out.push({ type: 'price', good, price });
  for (const [ingredient, packs] of Object.entries(plan.buy)) if (packs > 0) out.push({ type: 'buy', ingredient, packs });
  for (const [good, count] of Object.entries(plan.bake)) for (let k = 0; k < count; k++) out.push({ type: 'bake', good });
  return out;
}

/** Play a whole run with a strategy. Returns the final sim and every event, in order. */
export function playRun(eco: Economy, seed: number, strategy: Strategy): { sim: Sim; events: SimEvent[] } {
  const sim = createSim(eco, seed);
  const events: SimEvent[] = [];
  for (let guard = 0; guard < 10_000 && sim.phase !== 'ended'; guard++) {
    if (sim.phase === 'morning') {
      for (const a of planActions(strategy(eco, sim))) {
        const ev = act(sim, eco, a);
        events.push(...ev.filter((e) => e.type !== 'refused'));
      }
      events.push(...act(sim, eco, { type: 'open' }));
    } else if (sim.phase === 'open') events.push(...tick(sim, eco));
    else if (sim.phase === 'evening') events.push(...act(sim, eco, { type: 'next' }));
  }
  return { sim, events };
}
