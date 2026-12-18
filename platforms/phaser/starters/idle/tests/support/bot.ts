// A player bot for balance tests, the balance tool and the browser run. It reads the state and
// picks actions through the same rules a player's taps go through.
//
// Skill: how fast it taps, how often it looks at the game, how often it picks the best buy
// (glow per second gained per glow spent) rather than any affordable one, and when it releases.

import type { Content } from '../../src/logic/content.ts';
import {
  act,
  advance,
  finaleOpen,
  newState,
  offeredUpgrades,
  pendingStars,
  production,
  quote,
  visibleGens,
  type Action,
  type State,
} from '../../src/logic/rules.ts';

export interface Skill {
  name: string;
  /** Taps per second while playing. */
  taps: number;
  /** How often it looks at the game and buys (ms). */
  thinkMs: number;
  /** Chance of taking the best buy (otherwise a random affordable one). */
  smart: number;
  /** 'double': release when it would at least double lifetime stars; 'first': once, at the first
   * offer; 'never'. */
  release: 'double' | 'first' | 'never';
}

export const SKILLS: Record<string, Skill> = {
  careful: { name: 'careful', taps: 6, thinkMs: 500, smart: 1, release: 'double' },
  casual: { name: 'casual', taps: 3, thinkMs: 3000, smart: 0.7, release: 'double' },
  relaxed: { name: 'relaxed', taps: 1, thinkMs: 15000, smart: 0.6, release: 'double' },
};

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Choice {
  action: Action;
  cost: number;
  /** Glow per second gained per glow spent. */
  value: number;
}

/** Everything worth buying now with its value, best first. `tapsPerSec` values tap upgrades. */
export function choices(c: Content, s: State, tapsPerSec: number): Choice[] {
  const base = production(c, s);
  const worth = (p: ReturnType<typeof production>) => p.rate + (tapsPerSec + p.autoTaps) * p.tap - (base.rate + (tapsPerSec + base.autoTaps) * base.tap);
  const out: Choice[] = [];
  for (const g of visibleGens(c, s)) {
    const q = quote(c, s, g.id, 1);
    const after = production(c, { ...s, owned: { ...s.owned, [g.id]: (s.owned[g.id] ?? 0) + 1 } });
    out.push({ action: { t: 'buy', gen: g.id, n: 1 }, cost: q.cost, value: worth(after) / q.cost });
  }
  for (const u of offeredUpgrades(c, s)) {
    const after = production(c, { ...s, upgrades: [...s.upgrades, u.id] });
    out.push({ action: { t: 'upgrade', id: u.id }, cost: u.cost, value: worth(after) / u.cost });
  }
  return out.sort((a, b) => b.value - a.value);
}

export interface Bot {
  /** Next action, or null to wait. Call repeatedly until null. */
  decide(s: State): Action | null;
  /** Creature kinds that were the best creature buy when the bot bought one. */
  bestGens: Set<string>;
}

export function createBot(c: Content, skill: Skill, seed = 1): Bot {
  const r = rng(seed);
  const bestGens = new Set<string>();
  let released = 0;
  return {
    bestGens,
    decide(s) {
      if (finaleOpen(c, s) && s.glow >= c.rules.finale.cost) return { t: 'finale' };
      const pend = pendingStars(c, s);
      // Not when the gate is about to be affordable anyway.
      const rate = production(c, s).rate;
      const gateSoon = finaleOpen(c, s) && rate > 0 && (c.rules.finale.cost - s.glow) / rate < 180;
      const wantRelease =
        pend >= 1 && !gateSoon && (skill.release === 'double' ? pend >= Math.max(1, s.starsEarned) : skill.release === 'first' ? released === 0 : false);
      if (wantRelease) {
        released++;
        return { t: 'release' };
      }
      // Star perks in the order the content lists them (its recommended order), saving for each.
      const perk = c.perks.find((p) => !s.perks.includes(p.id));
      if (perk && perk.cost <= s.stars) return { t: 'perk', id: perk.id };
      // Saving up for the gate: once it is open, stop buying when the gate is within reach.
      if (gateSoon && (c.rules.finale.cost - s.glow) / rate < 120) return null;
      const list = choices(c, s, skill.taps);
      if (list.length === 0) return null;
      let pick = list[0]!;
      if (r() > skill.smart) {
        const affordable = list.filter((x) => x.cost <= s.glow);
        if (affordable.length) pick = affordable[Math.floor(r() * affordable.length)]!;
      }
      if (pick.cost > s.glow) return null;
      if (pick.action.t === 'buy') {
        const bestGen = list.find((x) => x.action.t === 'buy');
        if (bestGen && bestGen.action.t === 'buy' && bestGen === pick) bestGens.add(bestGen.action.gen);
      }
      return pick.action;
    },
  };
}

export interface RunResult {
  skill: string;
  finished: boolean;
  /** Play time to the finale (or the limit), minutes. */
  minutes: number;
  releases: number;
  starsEarned: number;
  firstOfferMin: number | null;
  firstReleaseMin: number | null;
  bestGens: string[];
  goals: number;
  state: State;
  /** Every number stayed finite and non-negative at every tick. */
  numbersOk: boolean;
}

/** Play from a fresh state until the finale or `limitMin` minutes of play. */
export function simulate(c: Content, skill: Skill, opts: { seed?: number; limitMin?: number } = {}): RunResult {
  const s = newState(c);
  const bot = createBot(c, skill, opts.seed ?? 1);
  const limit = (opts.limitMin ?? 120) * 60_000;
  const tick = c.rules.tickMs;
  let tapCarry = 0;
  let nextThink = 0;
  let firstOffer: number | null = null;
  let firstRelease: number | null = null;
  let ok = true;
  while (s.playMs < limit && !s.finale) {
    advance(c, s, tick);
    tapCarry += (skill.taps * tick) / 1000;
    while (tapCarry >= 1) {
      tapCarry -= 1;
      act(c, s, { t: 'tap' });
    }
    if (firstOffer === null && pendingStars(c, s) >= 1) firstOffer = s.playMs;
    if (s.playMs >= nextThink) {
      nextThink = s.playMs + skill.thinkMs;
      for (let i = 0; i < 200; i++) {
        const a = bot.decide(s);
        if (!a) break;
        act(c, s, a);
        if (a.t === 'release' && firstRelease === null) firstRelease = s.playMs;
      }
    }
    if (!Number.isFinite(s.glow) || s.glow < 0 || !Number.isFinite(s.earned)) ok = false;
  }
  return {
    skill: skill.name,
    finished: s.finale,
    minutes: s.playMs / 60_000,
    releases: s.releases,
    starsEarned: s.starsEarned,
    firstOfferMin: firstOffer === null ? null : firstOffer / 60_000,
    firstReleaseMin: firstRelease === null ? null : firstRelease / 60_000,
    bestGens: [...bot.bestGens],
    goals: s.goals,
    state: s,
    numbersOk: ok,
  };
}
