import { describe, expect, it } from 'vitest';
import { ContentError, parseContent } from '../../src/logic/content.ts';
import { EPOCH, elapsed, readSpeed, wallClock } from '../../src/logic/clock.ts';
import { MAX, duration, fmt, safe } from '../../src/logic/num.ts';
import {
  act,
  advance,
  away,
  finaleOpen,
  newState,
  numbersOk,
  offeredUpgrades,
  pendingStars,
  priceAt,
  production,
  quote,
  type Action,
  type State,
} from '../../src/logic/rules.ts';
import { EXPORT_PREFIX, SAVE_VERSION, deserialize, exportText, importText, serialize } from '../../src/logic/save.ts';
import { SKILLS, createBot, simulate } from '../support/bot.ts';
import { loadContent, readRaw } from '../support/content.ts';

const c = loadContent();
const fresh = (patch: Partial<State> = {}): State => ({ ...newState(c), ...patch });
const gen = (id: string) => c.generators.find((g) => g.id === id)!;

describe('content', () => {
  it('has what the recipe promises', () => {
    expect(c.generators.length).toBeGreaterThanOrEqual(6);
    expect(c.upgrades.length).toBeGreaterThanOrEqual(12);
    expect(c.upgrades.some((u) => 'releases' in u.unlock || 'earned' in u.unlock || 'taps' in u.unlock)).toBe(true);
    expect(c.perks.length).toBeGreaterThanOrEqual(5);
    expect(c.goals.at(-1)!.need).toEqual({ finale: true });
  });

  it('lists every problem in broken content', () => {
    const raw = readRaw() as unknown as Record<string, unknown[]>;
    const gens = structuredClone(raw.generators) as Record<string, unknown>[];
    gens[0]!.growth = 0.9;
    gens[1]!.colour = 'green';
    const ups = structuredClone(raw.upgrades) as Record<string, unknown>[];
    ups[0]!.effect = { teleport: 2 };
    try {
      parseContent({ ...readRaw(), generators: gens, upgrades: ups });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ContentError);
      const p = (e as ContentError).problems.join('\n');
      expect(p).toContain('growth must be above 1');
      expect(p).toContain('colour must be #rrggbb');
      expect(p).toContain('unknown effect');
    }
  });
});

describe('numbers', () => {
  it('formats big numbers readably: digits, suffixes, then scientific', () => {
    expect(fmt(0)).toBe('0');
    expect(fmt(999.9)).toBe('999');
    expect(fmt(999.2, 'up')).toBe('1.00K');
    expect(fmt(1234)).toBe('1.23K');
    expect(fmt(12_345)).toBe('12.3K');
    expect(fmt(999_999)).toBe('999K');
    expect(fmt(999_999, 'up')).toBe('1.00M');
    expect(fmt(1.15e6)).toBe('1.15M');
    expect(fmt(2.5e9)).toBe('2.50B');
    expect(fmt(1e33)).toBe('1.00Dc');
    expect(fmt(1.234e36)).toBe('1.23e36');
    expect(fmt(9.999e38, 'up')).toBe('1.00e39');
    expect(fmt(0.4, 'near')).toBe('0.4');
    expect(fmt(NaN)).toBe('0');
    expect(fmt(Infinity)).toBe('0');
    expect(duration(2 * 3600_000 + 5 * 60_000)).toBe('2h 05m');
    expect(duration(42_000)).toBe('42s');
  });

  it('balances round down and prices round up, so a balance shown as enough is enough', () => {
    const SUF = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];
    const parse = (t: string) => {
      const m = /^([\d.]+)(e(\d+)|[A-Za-z]*)$/.exec(t)!;
      return Number(m[1]) * (m[3] ? 10 ** Number(m[3]) : 1000 ** SUF.indexOf(m[2]!));
    };
    for (const g of c.generators)
      for (let k = 0; k < 200; k += 3) {
        const p = priceAt(g, k, 1);
        expect(parse(fmt(p, 'up')), `${g.id} #${k} price`).toBeGreaterThanOrEqual(p * (1 - 1e-12));
        for (const bal of [p - 1, p * 0.999, p * 1.004])
          if (bal > 0) expect(parse(fmt(bal)), `${g.id} #${k} balance`).toBeLessThanOrEqual(bal * (1 + 1e-12));
      }
  });

  it('safe() keeps every value finite and non-negative', () => {
    expect(safe(NaN)).toBe(0);
    expect(safe(-5)).toBe(0);
    expect(safe(Infinity)).toBe(MAX);
    expect(safe(12)).toBe(12);
  });
});

describe('prices without drift', () => {
  it('a price depends only on the count owned: one at a time equals the closed form', () => {
    const s = fresh({ glow: 1e300 });
    for (let k = 0; k < 300; k++) {
      expect(quote(c, s, 'firefly', 1).cost).toBe(Math.ceil(10 * 1.12 ** k));
      act(c, s, { t: 'buy', gen: 'firefly', n: 1 });
    }
    expect(s.owned.firefly).toBe(300);
  });

  it('ten at once costs exactly the ten single prices', () => {
    const a = fresh({ glow: 1e30 });
    const b = fresh({ glow: 1e30 });
    for (let i = 0; i < 37; i++) act(c, a, { t: 'buy', gen: 'glowworm', n: 1 });
    for (let i = 0; i < 37; i++) act(c, b, { t: 'buy', gen: 'glowworm', n: 1 });
    const ten = quote(c, a, 'glowworm', 10).cost;
    let singles = 0;
    for (let i = 0; i < 10; i++) {
      const q = quote(c, b, 'glowworm', 1).cost;
      singles += q;
      act(c, b, { t: 'buy', gen: 'glowworm', n: 1 });
    }
    expect(ten).toBe(singles);
    act(c, a, { t: 'buy', gen: 'glowworm', n: 10 });
    expect(a.glow).toBe(b.glow);
  });

  it('exactly enough glow buys it and leaves exactly zero; a hair less does not', () => {
    const p = quote(c, fresh(), 'moth', 1).cost;
    const s = fresh({ glow: p });
    expect(act(c, s, { t: 'buy', gen: 'moth', n: 1 })[0]!.e).toBe('bought');
    expect(s.glow).toBe(0);
    const t = fresh({ glow: p - 0.001 });
    expect(act(c, t, { t: 'buy', gen: 'moth', n: 1 })[0]!.e).toBe('nope');
    expect(t.glow).toBe(p - 0.001);
  });

  it('max buys as many as the glow allows and never overspends', () => {
    const s = fresh({ glow: 5000 });
    const q = quote(c, s, 'firefly', 'max');
    act(c, s, { t: 'buy', gen: 'firefly', n: 'max' });
    expect(s.owned.firefly).toBe(q.count);
    expect(s.glow).toBeGreaterThanOrEqual(0);
    expect(s.glow).toBeLessThan(quote(c, s, 'firefly', 1).cost);
  });
});

describe('production, upgrades and goals', () => {
  it('upgrades multiply their creature, synergies combine, everything multiplies together', () => {
    const s = fresh({ owned: { ...newState(c).owned, firefly: 10, glowworm: 15 } });
    const base = production(c, s);
    expect(base.byGen.firefly).toBeCloseTo(10 * 0.5 * base.all, 9);
    s.upgrades.push('firefly-1');
    expect(production(c, s).byGen.firefly).toBeCloseTo(base.byGen.firefly! * 2, 9);
    s.upgrades.push('trail');
    expect(production(c, s).byGen.glowworm).toBeCloseTo(base.byGen.glowworm! * (1 + 0.02 * 10), 9);
    s.upgrades.push('dew');
    expect(production(c, s).all).toBeCloseTo(base.all * 1.5, 9);
  });

  it('taps grow with tap upgrades and with a share of the rate', () => {
    const s = fresh({ owned: { ...newState(c).owned, glowworm: 10 } });
    const t = c.rules.tap;
    expect(production(c, s).tap).toBe(t);
    s.upgrades.push('hands-1');
    expect(production(c, s).tap).toBe(2 * t);
    s.upgrades.push('hands-2');
    const p = production(c, s);
    expect(p.tap).toBeCloseTo(2 * t + 0.02 * p.rate, 9);
  });

  it('upgrades are offered only once unlocked, by count, glow, taps, releases or stars', () => {
    const s = fresh({ glow: 1e12 });
    expect(offeredUpgrades(c, s).map((u) => u.id)).toEqual([]);
    for (let i = 0; i < 20; i++) act(c, s, { t: 'tap' });
    expect(offeredUpgrades(c, s).map((u) => u.id)).toContain('hands-1');
    act(c, s, { t: 'buy', gen: 'firefly', n: 10 });
    expect(offeredUpgrades(c, s).map((u) => u.id)).toContain('firefly-1');
    expect(offeredUpgrades(c, s).map((u) => u.id)).not.toContain('old-songs');
    expect(act(c, s, { t: 'upgrade', id: 'old-songs' })[0]!.e).toBe('nope');
  });

  it('the goal chain finishes in order and each goal adds glow for good', () => {
    const s = fresh();
    const r0 = production(c, { ...s, owned: { ...s.owned, firefly: 1 } }).rate;
    for (let i = 0; i < 10; i++) act(c, s, { t: 'tap' });
    expect(s.goals).toBe(1);
    act(c, s, { t: 'buy', gen: 'firefly', n: 1 });
    expect(s.goals).toBe(2);
    expect(production(c, s).rate).toBeCloseTo(r0 * (1 + 0.02 * 2) / (1 + 0.02 * 0), 9);
  });
});

describe('release, perks and the end', () => {
  it('a release turns glow into stars and starts the night again, keeping stars, perks and goals', () => {
    const s = fresh({ earned: 1e8, glow: 5e7, owned: { ...newState(c).owned, firefly: 40 }, upgrades: ['firefly-1'], goals: 13 });
    expect(pendingStars(c, s)).toBe(Math.floor(Math.sqrt(1e8 / 1e5)));
    const ev = act(c, s, { t: 'release' });
    expect(ev[0]).toEqual({ e: 'release', stars: 31 });
    expect(s).toMatchObject({ glow: 0, earned: 0, upgrades: [], stars: 31, starsEarned: 31, releases: 1 });
    expect(s.owned.firefly).toBe(0);
    expect(s.goals).toBeGreaterThanOrEqual(14);
    expect(production(c, s).all).toBeGreaterThan(1 + 0.05 * 31);
  });

  it('nothing to release before the offer', () => {
    const s = fresh({ earned: 1.9e6 });
    expect(pendingStars(c, s)).toBe(0);
    expect(act(c, s, { t: 'release' })[0]!.e).toBe('nope');
  });

  it('perks cost stars, apply at once and last through releases', () => {
    const s = fresh({ stars: 6, starsEarned: 6 });
    act(c, s, { t: 'perk', id: 'early-bloom' });
    expect(s.owned.firefly).toBe(10);
    act(c, s, { t: 'perk', id: 'constellation' });
    expect(s.stars).toBe(0);
    expect(act(c, s, { t: 'perk', id: 'starlit-hands' })[0]!.e).toBe('nope');
    s.earned = 1e7;
    act(c, s, { t: 'release' });
    expect(s.perks).toEqual(['early-bloom', 'constellation']);
    expect(s.owned.firefly).toBe(10);
    expect(s.owned.glowworm).toBe(5);
  });

  it('the gate opens after a big night and ends the starter', () => {
    const s = fresh({ earned: 1e9, glow: c.rules.finale.cost });
    expect(finaleOpen(c, s)).toBe(true);
    s.goals = c.goals.length - 1;
    act(c, s, { t: 'finale' });
    expect(s.finale).toBe(true);
    expect(s.goals).toBe(c.goals.length);
    expect(finaleOpen(c, s)).toBe(false);
  });
});

describe('time', () => {
  it('advancing in one call or in many small ones gives the same game', () => {
    const a = fresh({ owned: { ...newState(c).owned, firefly: 7, glowworm: 3 }, perks: ['song'] });
    const b = structuredClone(a);
    advance(c, a, 60_000);
    for (let i = 0; i < 1000; i++) advance(c, b, 60);
    expect(b).toEqual(a);
  });

  it('time away pays the rate times the share, up to the cap; negative or junk time pays nothing', () => {
    const s = fresh({ owned: { ...newState(c).owned, glowworm: 10 } });
    const rate = production(c, s).rate;
    const r = away(c, s, 3600_000);
    expect(r.glow).toBeCloseTo(rate * 3600 * 0.5, 6);
    expect(r.capped).toBe(false);
    const t = fresh({ owned: { ...newState(c).owned, glowworm: 10 }, perks: ['long-night'] });
    const r2 = away(c, t, 30 * 3600_000);
    expect(r2.capped).toBe(true);
    expect(r2.creditedMs).toBe(8 * 3600_000);
    expect(r2.glow).toBeCloseTo(production(c, t).rate * 8 * 3600, 0);
    const u = fresh({ owned: { ...newState(c).owned, glowworm: 10 } });
    expect(away(c, u, -5000).glow).toBe(0);
    expect(away(c, u, NaN).glow).toBe(0);
    expect(advance(c, u, -100)).toEqual([]);
    expect(u.glow).toBe(0);
  });

  it('a clock that went backwards counts as no time', () => {
    expect(elapsed(1000, 500)).toBe(0);
    expect(elapsed(1000, 1500)).toBe(500);
    expect(elapsed(NaN, 1500)).toBe(0);
  });

  it('the test-only speed only scales elapsed time, from a fixed epoch', () => {
    expect(readSpeed('?speed=300')).toBe(300);
    expect(readSpeed('?x=1&speed=20')).toBe(20);
    for (const bad of ['', '?speed=0', '?speed=-4', '?speed=1e9', '?speed=abc', '?speed=99999']) expect(readSpeed(bad)).toBe(1);
    let wall = EPOCH + 1000;
    const k = wallClock(60, () => wall);
    const t0 = k.now();
    wall += 2000;
    expect(k.now() - t0).toBe(120_000);
    // The same wall time maps to the same game time on a new clock (a reload).
    expect(wallClock(60, () => wall).now()).toBe(k.now());
    expect(wallClock(1, () => 42).now()).toBe(42);
  });
});

describe('saves', () => {
  const played = () => {
    const s = fresh();
    for (let i = 0; i < 30; i++) act(c, s, { t: 'tap' });
    act(c, s, { t: 'buy', gen: 'firefly', n: 1 });
    advance(c, s, 12_345);
    return s;
  };

  it('round-trips exactly', () => {
    const s = played();
    const r = deserialize(c, serialize(s, 123));
    expect(r).toEqual({ ok: true, state: s, savedAt: 123, migrated: false });
  });

  it('refuses damaged, foreign and newer saves with a reason (never throws)', () => {
    const s = played();
    const good = JSON.parse(serialize(s, 5)) as Record<string, Record<string, unknown>>;
    const cases: [string, string][] = [
      ['{not json', 'not readable'],
      ['null', 'no version'],
      [JSON.stringify({ ...good, v: SAVE_VERSION + 1 }), 'newer version'],
      [JSON.stringify({ ...good, v: 0 }), 'too old'],
      [JSON.stringify({ ...good, savedAt: 'soon' }), 'no valid time'],
      [JSON.stringify({ ...good, state: { ...good.state, glow: -1 } }), 'glow'],
      [JSON.stringify({ ...good, state: { ...good.state, glow: '1e400' } }), 'glow'],
      [JSON.stringify({ ...good, state: { ...good.state, taps: 1.5 } }), 'taps'],
      [JSON.stringify({ ...good, state: { ...good.state, owned: { firefly: -2 } } }), 'firefly'],
      [JSON.stringify({ ...good, state: { ...good.state, stars: 9, starsEarned: 1 } }), 'more stars'],
      [JSON.stringify({ ...good, state: 7 }), 'no game state'],
    ];
    for (const [text, why] of cases) {
      const r = deserialize(c, text);
      expect(r.ok, text.slice(0, 60)).toBe(false);
      if (!r.ok) expect(r.reason).toContain(why);
    }
    // JSON can't hold Infinity or NaN; a 1e999 literal parses to Infinity and is refused.
    const inf = serialize(s, 5).replace(/"glow":[^,]+/, '"glow":1e999');
    expect(deserialize(c, inf).ok).toBe(false);
  });

  it('drops ids the content no longer has and fills new creatures with zero', () => {
    const s = played();
    const f = JSON.parse(serialize(s, 5)) as { state: Record<string, unknown> };
    f.state.upgrades = ['hands-1', 'gone-upgrade'];
    f.state.owned = { firefly: 3, ghost: 9 };
    const r = deserialize(c, JSON.stringify(f));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.state.upgrades).toEqual(['hands-1']);
      expect(r.state.owned.firefly).toBe(3);
      expect(r.state.owned.comet).toBe(0);
      expect('ghost' in r.state.owned).toBe(false);
    }
  });

  it('migrates a version 1 save (counts as a list)', () => {
    const s = played();
    const v1 = { v: 1, savedAt: 9, state: { ...s, owned: c.generators.map((g) => s.owned[g.id]) } };
    const r = deserialize(c, JSON.stringify(v1));
    expect(r.ok && r.migrated && r.state.owned.firefly === 1).toBe(true);
  });

  it('exports as text and imports it back; junk is refused', () => {
    const s = played();
    const text = exportText(s, 77);
    expect(text.startsWith(EXPORT_PREFIX)).toBe(true);
    const r = importText(c, `  ${text}\n`);
    expect(r.ok && r.state.taps === s.taps).toBe(true);
    expect(importText(c, 'hello').ok).toBe(false);
    expect(importText(c, `${EXPORT_PREFIX}%%%`).ok).toBe(false);
    expect(importText(c, '').ok).toBe(false);
  });
});

describe('no NaN or Infinity, ever (property test)', () => {
  it('random play over long runs keeps every number finite and non-negative', () => {
    for (let seed = 1; seed <= 12; seed++) {
      let x = seed * 2654435761;
      const r = () => ((x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x6d2b79f5) >>> 0) / 4294967296);
      const s = newState(c);
      for (let step = 0; step < 4000; step++) {
        const k = r();
        let a: Action;
        if (k < 0.3) a = { t: 'tap' };
        else if (k < 0.7) a = { t: 'buy', gen: c.generators[Math.floor(r() * c.generators.length)]!.id, n: ([1, 10, 'max'] as const)[Math.floor(r() * 3)]! };
        else if (k < 0.85) a = { t: 'upgrade', id: c.upgrades[Math.floor(r() * c.upgrades.length)]!.id };
        else if (k < 0.92) a = { t: 'perk', id: c.perks[Math.floor(r() * c.perks.length)]!.id };
        else if (k < 0.97) a = { t: 'release' };
        else a = { t: 'finale' };
        act(c, s, a);
        if (step % 10 === 0) advance(c, s, r() * 120_000);
        if (step % 500 === 0) away(c, s, r() * 40 * 3600_000);
        expect(numbersOk(s), `seed ${seed} step ${step}`).toBe(true);
      }
    }
  });

  it('an absurdly rich state clamps instead of overflowing', () => {
    const s = fresh({ glow: 1e299, earned: 1e299, total: 1e299, owned: { ...newState(c).owned, comet: 1e9 }, upgrades: c.upgrades.map((u) => u.id), perks: c.perks.map((p) => p.id), starsEarned: 1e9 });
    advance(c, s, 3600_000);
    away(c, s, 1e12);
    for (let i = 0; i < 50; i++) act(c, s, { t: 'tap' });
    expect(numbersOk(s)).toBe(true);
    expect(s.glow).toBeLessThanOrEqual(MAX);
    expect(fmt(s.glow)).toMatch(/e\d+$/);
  });
});

describe('balance by simulation', () => {
  // Minutes of active play to open the gate, by player. The numbers are in the starter README.
  const careful = simulate(c, SKILLS.careful!, { limitMin: 120 });
  const casual = simulate(c, SKILLS.casual!, { limitMin: 120 });
  const relaxed = simulate(c, SKILLS.relaxed!, { limitMin: 120 });

  it('the gate opens in roughly 20 to 40 minutes of active play', () => {
    expect(careful.finished && casual.finished && relaxed.finished).toBe(true);
    expect(careful.minutes).toBeGreaterThan(18);
    expect(careful.minutes).toBeLessThan(30);
    expect(casual.minutes).toBeLessThan(36);
    expect(relaxed.minutes).toBeLessThan(45);
    for (const r of [careful, casual, relaxed]) expect(r.numbersOk).toBe(true);
  });

  it('no creature dominates forever: each one is the best buy at some point', () => {
    expect(careful.bestGens.sort()).toEqual(c.generators.map((g) => g.id).sort());
  });

  it('releasing is worth it when offered: at the first offer beats never by a wide margin', () => {
    const first = simulate(c, { ...SKILLS.careful!, name: 'first', release: 'first' }, { limitMin: 180 });
    const never = simulate(c, { ...SKILLS.careful!, name: 'never', release: 'never' }, { limitMin: 180 });
    expect(first.finished).toBe(true);
    expect(first.firstReleaseMin).not.toBeNull();
    expect(first.minutes).toBeLessThan(never.minutes * 0.8);
  });

  it('the bot plays through the rules only (same decisions from the same state)', () => {
    const s = newState(c);
    s.glow = 100;
    expect(createBot(c, SKILLS.careful!).decide(s)).toEqual(createBot(c, SKILLS.careful!).decide(structuredClone(s)));
  });
});
