// The economy is data: economy/economy.json. This file validates it (at build time through the
// vite plugin, and in `npm run content`) and gives it types. Every number a designer tunes lives
// in that JSON; nothing here hard-codes a price, a recipe or a rent.

import { fnv1a } from './rng.ts';

export interface Ingredient {
  id: string;
  name: string;
  /** Units per pack bought. */
  pack: number;
  /** Coins per pack. */
  packCost: number;
}

export interface Good {
  id: string;
  name: string;
  /** Ingredient id -> units used per item. */
  uses: Record<string, number>;
  bakeTicks: number;
  /** What a typical customer expects to pay; budgets are drawn around it. */
  fairPrice: number;
  startPrice: number;
  /** Relative popularity when a customer picks what they want. */
  weight: number;
}

export interface Economy {
  name: string;
  days: number;
  openTicks: number;
  ticksPerSecond: number;
  startCash: number;
  rentPerDay: number;
  ovenSlots: number;
  ingredients: Ingredient[];
  goods: Good[];
  prices: { min: number; max: number };
  customers: {
    perDay: number[];
    /** A customer's budget is fairPrice x pct / 100, pct drawn uniformly in this range. */
    budgetMinPct: number;
    budgetMaxPct: number;
    patienceTicks: number;
    reputationEffect: number;
    lastArrivalBeforeClose: number;
  };
  reputation: { start: number; min: number; max: number; served: number; stockout: number; tooPricey: number };
  rating: { minProfit: number; stars: number; title: string }[];
  lossTitle: string;
  winStars: number;
  /** Stable hash of the validated economy (saves remember which economy they were made with). */
  fingerprint: string;
}

export class EconomyError extends Error {
  readonly problems: string[];
  constructor(file: string, problems: string[]) {
    super(`${file}: ${problems.length} problem(s)\n  - ${problems.join('\n  - ')}`);
    this.name = 'EconomyError';
    this.problems = problems;
  }
}

const ID = /^[a-z][a-z0-9-]{0,19}$/;

/** Validate parsed JSON. Throws EconomyError listing every problem found. */
export function parseEconomy(raw: unknown, file = 'economy.json'): Economy {
  const p: string[] = [];
  const o = (raw ?? {}) as Record<string, unknown>;
  const int = (v: unknown, path: string, min: number, max = Number.MAX_SAFE_INTEGER): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      p.push(`${path} must be a whole number ${min}..${max === Number.MAX_SAFE_INTEGER ? 'up' : max}, found ${JSON.stringify(v)}`);
      return min;
    }
    return v;
  };
  const num = (v: unknown, path: string, min: number, max: number): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      p.push(`${path} must be a number ${min}..${max}, found ${JSON.stringify(v)}`);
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
  const arr = (v: unknown, path: string): unknown[] => {
    if (!Array.isArray(v) || v.length === 0) {
      p.push(`${path} must be a non-empty list`);
      return [];
    }
    return v;
  };
  const obj = (v: unknown, path: string): Record<string, unknown> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      p.push(`${path} must be an object`);
      return {};
    }
    return v as Record<string, unknown>;
  };

  const days = int(o.days, 'days', 1, 30);
  const ingredients: Ingredient[] = arr(o.ingredients, 'ingredients').map((x, i) => {
    const r = obj(x, `ingredients[${i}]`);
    const id = str(r.id, `ingredients[${i}].id`);
    if (!ID.test(id)) p.push(`ingredients[${i}].id '${id}' must be lowercase letters, digits or dashes`);
    return { id, name: str(r.name, `ingredients[${i}].name`), pack: int(r.pack, `ingredients[${i}].pack`, 1, 100), packCost: int(r.packCost, `ingredients[${i}].packCost`, 1, 1000) };
  });
  const ingIds = new Set(ingredients.map((i) => i.id));
  if (ingIds.size !== ingredients.length) p.push('ingredient ids must be unique');
  const prices = obj(o.prices, 'prices');
  const pMin = int(prices.min, 'prices.min', 0, 1000);
  const pMax = int(prices.max, 'prices.max', 1, 10000);
  if (pMax <= pMin) p.push('prices.max must be above prices.min');
  const goods: Good[] = arr(o.goods, 'goods').map((x, i) => {
    const r = obj(x, `goods[${i}]`);
    const id = str(r.id, `goods[${i}].id`);
    if (!ID.test(id)) p.push(`goods[${i}].id '${id}' must be lowercase letters, digits or dashes`);
    const usesRaw = obj(r.uses, `goods[${i}].uses`);
    const uses: Record<string, number> = {};
    for (const [k, v] of Object.entries(usesRaw)) {
      if (!ingIds.has(k)) p.push(`goods[${i}] (${id}) uses unknown ingredient '${k}' (known: ${[...ingIds].join(', ')})`);
      uses[k] = int(v, `goods[${i}].uses.${k}`, 1, 100);
    }
    if (Object.keys(uses).length === 0) p.push(`goods[${i}] (${id}) must use at least one ingredient`);
    const startPrice = int(r.startPrice, `goods[${i}].startPrice`, 0, 10000);
    if (startPrice < pMin || startPrice > pMax) p.push(`goods[${i}].startPrice ${startPrice} is outside prices.min..max`);
    return {
      id,
      name: str(r.name, `goods[${i}].name`),
      uses,
      bakeTicks: int(r.bakeTicks, `goods[${i}].bakeTicks`, 1, 1000),
      fairPrice: int(r.fairPrice, `goods[${i}].fairPrice`, 1, 10000),
      startPrice,
      weight: int(r.weight, `goods[${i}].weight`, 1, 100),
    };
  });
  if (new Set(goods.map((g) => g.id)).size !== goods.length) p.push('good ids must be unique');
  const openTicks = int(o.openTicks, 'openTicks', 10, 10000);
  const c = obj(o.customers, 'customers');
  const perDay = arr(c.perDay, 'customers.perDay').map((v, i) => int(v, `customers.perDay[${i}]`, 0, 500));
  if (perDay.length !== days) p.push(`customers.perDay needs one entry per day (${days}), found ${perDay.length}`);
  const budgetMinPct = int(c.budgetMinPct, 'customers.budgetMinPct', 10, 1000);
  const budgetMaxPct = int(c.budgetMaxPct, 'customers.budgetMaxPct', 10, 1000);
  if (budgetMaxPct < budgetMinPct) p.push('customers.budgetMaxPct must be >= budgetMinPct');
  const lastArrival = int(c.lastArrivalBeforeClose, 'customers.lastArrivalBeforeClose', 0, 10000);
  if (lastArrival >= openTicks) p.push('customers.lastArrivalBeforeClose must be below openTicks');
  const rep = obj(o.reputation, 'reputation');
  const repMin = int(rep.min, 'reputation.min', 0, 1000);
  const repMax = int(rep.max, 'reputation.max', 1, 1000);
  const repStart = int(rep.start, 'reputation.start', 0, 1000);
  if (repStart < repMin || repStart > repMax) p.push('reputation.start must be within min..max');
  const rating = arr(o.rating, 'rating').map((x, i) => {
    const r = obj(x, `rating[${i}]`);
    return { minProfit: int(r.minProfit, `rating[${i}].minProfit`, -1_000_000), stars: int(r.stars, `rating[${i}].stars`, 1, 5), title: str(r.title, `rating[${i}].title`) };
  });
  for (let i = 1; i < rating.length; i++)
    if (rating[i]!.minProfit >= rating[i - 1]!.minProfit) p.push('rating entries must be sorted by minProfit, highest first');
  const winStars = int(o.winStars, 'winStars', 1, 5);
  if (!rating.some((r) => r.stars >= winStars)) p.push('no rating reaches winStars: the run could never be won');

  const eco = {
    name: str(o.name, 'name'),
    days,
    openTicks,
    ticksPerSecond: int(o.ticksPerSecond, 'ticksPerSecond', 1, 120),
    startCash: int(o.startCash, 'startCash', 0, 1_000_000),
    rentPerDay: int(o.rentPerDay, 'rentPerDay', 0, 1_000_000),
    ovenSlots: int(o.ovenSlots, 'ovenSlots', 1, 12),
    ingredients,
    goods,
    prices: { min: pMin, max: pMax },
    customers: {
      perDay,
      budgetMinPct,
      budgetMaxPct,
      patienceTicks: int(c.patienceTicks, 'customers.patienceTicks', 1, 10000),
      reputationEffect: num(c.reputationEffect, 'customers.reputationEffect', 0, 1),
      lastArrivalBeforeClose: lastArrival,
    },
    reputation: {
      start: repStart,
      min: repMin,
      max: repMax,
      served: int(rep.served, 'reputation.served', 0, 100),
      stockout: int(rep.stockout, 'reputation.stockout', -100, 0),
      tooPricey: int(rep.tooPricey, 'reputation.tooPricey', -100, 0),
    },
    rating,
    lossTitle: str(o.lossTitle, 'lossTitle'),
    winStars,
  };
  if (p.length > 0) throw new EconomyError(file, p);
  return { ...eco, fingerprint: fnv1a(JSON.stringify(eco)) };
}

/** Coins of ingredients one item of `good` costs at pack prices (for UI hints and strategies). */
export function unitCost(eco: Economy, good: Good): number {
  let c = 0;
  for (const [ing, n] of Object.entries(good.uses)) {
    const i = eco.ingredients.find((x) => x.id === ing)!;
    c += (n * i.packCost) / i.pack;
  }
  return c;
}
