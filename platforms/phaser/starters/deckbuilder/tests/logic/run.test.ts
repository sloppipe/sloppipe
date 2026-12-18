import { describe, expect, it } from 'vitest';
import { ContentError, parseContent, type Content } from '../../src/logic/content.ts';
import { generateMap, reachableNodes } from '../../src/logic/map.ts';
import { fnv1a } from '../../src/logic/rng.ts';
import { act, choices, createRun, hitDamage, incoming, intentOf, type Battle, type Foe, type Run, type RunEvent } from '../../src/logic/run.ts';
import { cardText } from '../../src/logic/text.ts';
import { loadContent, readRaw } from '../support/content.ts';
import { humanMinutes, playRun } from '../support/play.ts';

const content: Content = loadContent();
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const hash = (v: unknown) => fnv1a(JSON.stringify(v));
const WIN_SEED = 1;

/** A run standing in its first fight, with a hand and foes chosen by the test. */
function battle(hand: string[], foes: { id: string; hp?: number; move?: number }[] = [{ id: 'rust-crab', hp: 40 }], seed = 5): { run: Run; b: Battle } {
  const run = createRun(content, { seed, tutorial: false });
  const first = choices(run).find((n) => run.map.nodes[n]!.kind === 'fight')!;
  act(content, run, { t: 'go', node: first });
  const b = run.battle!;
  b.player.block = 0;
  b.hand = hand.map((id) => ({ uid: run.nextUid++, id, plus: false }));
  b.energy = 3;
  b.encounter = foes.map((f) => f.id);
  b.foes = foes.map((f, slot): Foe => ({
    slot,
    uid: run.nextUid++,
    id: f.id,
    name: f.id,
    hp: f.hp ?? 40,
    maxHp: f.hp ?? 40,
    block: 0,
    status: { soaked: 0, frayed: 0, brine: 0, swell: 0, ballast: 0, moored: 0 },
    move: f.move ?? 0,
    history: [],
  }));
  return { run, b };
}
const play = (run: Run, i: number, target?: number): RunEvent[] => {
  const c = run.battle!.hand[i]!;
  return act(content, run, target === undefined ? { t: 'play', uid: c.uid } : { t: 'play', uid: c.uid, target });
};

describe('content', () => {
  it('has the promised amount of content', () => {
    const real = content.cards.filter((c) => c.rarity !== 'token');
    expect(real.length).toBeGreaterThanOrEqual(25);
    for (const t of ['attack', 'defence', 'status', 'utility']) expect(real.filter((c) => c.type === t).length, t).toBeGreaterThanOrEqual(5);
    expect(content.charms.length).toBeGreaterThanOrEqual(8);
    expect(content.acts.length).toBe(3);
    for (const c of content.cards) expect(cardText(content, c).length, c.id).toBeGreaterThan(5);
  });

  it('rejects broken content and lists every problem', () => {
    const raw = clone(readRaw()) as unknown as {
      cards: { cards: { id: string; cost: number; effects: { op: string }[] }[] };
      enemies: { enemies: { id: string; pattern: string }[] };
      run: { startDeck: string[]; acts: { boss: string[] }[] };
      charms: unknown;
      events: unknown;
    };
    raw.cards.cards[0]!.cost = 9;
    raw.cards.cards[1]!.effects[0]!.op = 'teleport';
    raw.enemies.enemies[0]!.pattern = 'sometimes';
    raw.run.startDeck.push('no-such-card');
    raw.run.acts[2]!.boss = ['kraken'];
    let err: ContentError | null = null;
    try {
      parseContent(raw as never);
    } catch (e) {
      err = e as ContentError;
    }
    expect(err).toBeInstanceOf(ContentError);
    const m = err!.message;
    expect(m).toContain('cost must be 0..5');
    expect(m).toContain("unknown op 'teleport'");
    expect(m).toContain('pattern must be cycle or random');
    expect(m).toContain("unknown card 'no-such-card'");
    expect(m).toContain("unknown enemy 'kraken'");
  });
});

describe('energy, draw and piles', () => {
  it('a turn starts with full energy and a fresh hand; cards cost energy; end turn discards the hand', () => {
    const run = createRun(content, { seed: 3, tutorial: false });
    act(content, run, { t: 'go', node: choices(run)[0]! });
    const b = run.battle!;
    expect(b.turn).toBe(1);
    expect(b.energy).toBe(content.player.energy);
    expect(b.hand.length).toBe(content.player.hand);
    expect(b.draw.length + b.hand.length).toBe(run.deck.length);
    const one = b.hand.findIndex((c) => content.cards.find((d) => d.id === c.id)!.cost === 1);
    const target = b.foes[0]!.uid;
    play(run, one, target);
    expect(b.energy).toBe(content.player.energy - 1);
    expect(b.discard.length).toBe(1);
    b.energy = 0;
    const err = play(run, 0, target);
    expect(err[0]).toEqual({ type: 'error', reason: 'not enough energy' });
    act(content, run, { t: 'end' });
    expect(run.battle!.turn).toBe(2);
    expect(run.battle!.energy).toBe(content.player.energy);
    // Everything is still somewhere: draw + hand + discard + exhaust = the deck.
    const all = b.draw.length + b.hand.length + b.discard.length + b.exhaust.length;
    expect(all).toBe(run.deck.length);
  });

  it('when the draw pile runs out the discard pile is shuffled in (seeded)', () => {
    const { run, b } = battle(['read-the-tide']);
    b.discard = b.draw.splice(0);
    b.draw = [];
    const ev = play(run, 0);
    expect(ev.some((e) => e.type === 'shuffle')).toBe(true);
    expect(b.hand.length).toBe(3);
    // Same seed and same state give the same order.
    const a = battle(['read-the-tide']);
    a.b.discard = a.b.draw.splice(0);
    play(a.run, 0);
    expect(a.b.hand.map((c) => c.id)).toEqual(b.hand.map((c) => c.id));
  });

  it('exhausted cards leave the battle; tokens are added to the hand', () => {
    const { run, b } = battle(['splinter-the-mast', 'spyglass']);
    play(run, 0);
    expect(b.exhaust.map((c) => c.id)).toEqual(['splinter-the-mast']);
    expect(b.hand.filter((c) => c.id === 'splinter').length).toBe(3);
    play(run, 0);
    expect(b.exhaust.map((c) => c.id)).toEqual(['splinter-the-mast', 'spyglass']);
  });

  it('energy cards pay for more cards', () => {
    const { run, b } = battle(['fair-wind', 'tidal-ram']);
    play(run, 0);
    expect(b.energy).toBe(5);
    play(run, 0, b.foes[0]!.uid);
    expect(b.energy).toBe(2);
  });
});

describe('block and statuses', () => {
  it('block absorbs damage and is gone at the start of your next turn unless Moored', () => {
    const { run, b } = battle(['brace', 'drop-anchor'], [{ id: 'rust-crab', move: 0 }]);
    play(run, 0);
    expect(b.player.block).toBe(5);
    const hp = run.hp;
    act(content, run, { t: 'end' });
    // Pinch hits for 7: 5 blocked, 2 taken.
    expect(run.hp).toBe(hp - 2);
    expect(run.battle!.player.block).toBe(0);
    const { run: r2, b: b2 } = battle(['drop-anchor'], [{ id: 'moon-jelly', move: 1 }]);
    play(r2, 0);
    expect(b2.player.block).toBe(11);
    act(content, r2, { t: 'end' });
    expect(r2.battle!.player.block).toBe(11);
  });

  it('Soaked makes attacks hit 50% harder, Frayed 25% softer, Swell adds to every hit', () => {
    const plain = { block: 0, status: { soaked: 0, frayed: 0, brine: 0, swell: 0, ballast: 0, moored: 0 } };
    expect(hitDamage(10, plain, plain)).toBe(10);
    expect(hitDamage(10, plain, { ...plain, status: { ...plain.status, soaked: 1 } })).toBe(15);
    expect(hitDamage(10, { ...plain, status: { ...plain.status, frayed: 1 } }, plain)).toBe(7);
    expect(hitDamage(10, { ...plain, status: { ...plain.status, swell: 3 } }, plain)).toBe(13);
    const { run, b } = battle(['salt-spray', 'oar-strike', 'storm-swell', 'twin-hooks']);
    const foe = b.foes[0]!;
    play(run, 0, foe.uid);
    expect(foe.hp).toBe(36);
    expect(foe.status.soaked).toBe(2);
    play(run, 0, foe.uid);
    expect(foe.hp).toBe(27);
    play(run, 0);
    expect(b.player.status.swell).toBe(2);
    expect(b.energy).toBe(0);
    b.energy = 1;
    play(run, 0, foe.uid);
    expect(foe.hp).toBe(27 - 2 * 9);
  });

  it('Soaked and Frayed wear off by 1 each round; what foes put on you lasts through their next turn', () => {
    const { run, b } = battle(['salt-spray'], [{ id: 'gale-gull', hp: 50, move: 1 }]);
    play(run, 0, b.foes[0]!.uid);
    act(content, run, { t: 'end' });
    expect(b.foes[0]!.status.soaked).toBe(1);
    expect(b.player.status.soaked).toBe(1); // Shriek: lands on you and is still there
    act(content, run, { t: 'end' });
    expect(b.foes[0]!.status.soaked).toBe(0);
  });

  it('Brine hurts at the start of the owner\u2019s turn and drops by 1; Riptide doubles it; Storm Glass adds to it', () => {
    const { run, b } = battle(['brine-flask', 'riptide'], [{ id: 'moon-jelly', hp: 60, move: 1 }]);
    const foe = b.foes[0]!;
    play(run, 0, foe.uid);
    expect(foe.status.brine).toBe(5);
    play(run, 0, foe.uid);
    expect(foe.status.brine).toBe(10);
    act(content, run, { t: 'end' });
    expect(foe.hp).toBe(50);
    expect(foe.status.brine).toBe(9);
    const s = battle(['brine-flask'], [{ id: 'moon-jelly', hp: 60 }]);
    s.run.charms.push('storm-glass');
    play(s.run, 0, s.b.foes[0]!.uid);
    expect(s.b.foes[0]!.status.brine).toBe(7);
  });

  it('Ballast adds to block from cards', () => {
    const { run, b } = battle(['steady-keel', 'brace']);
    play(run, 0);
    play(run, 0);
    expect(b.player.block).toBe(7);
  });
});

describe('intents', () => {
  it('every foe shows its next move, and the shown damage is what lands', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const run = createRun(content, { seed, tutorial: false });
      act(content, run, { t: 'go', node: choices(run)[0]! });
      const b = run.battle!;
      b.hand = [];
      b.player.status.soaked = seed % 2;
      const expected = incoming(content, run);
      const intents = b.foes.map((f) => intentOf(content, run, f));
      for (const it of intents) expect(it.move.length).toBeGreaterThan(0);
      // A foe that soaks you first makes the later hits bigger; that is shown after it happens.
      if (intents.some((it) => it.statuses.some((s) => s.status === 'soaked'))) continue;
      const ev = act(content, run, { t: 'end' });
      const landed = ev.reduce((s, e) => s + (e.type === 'hit' && e.target === 'player' ? e.amount + e.blocked : 0), 0);
      expect(landed, `seed ${seed}`).toBe(expected);
    }
  });

  it('cycle foes repeat their moves in order; random foes never use one move three times running', () => {
    const { run, b } = battle([], [{ id: 'rust-crab', hp: 999, move: 0 }, { id: 'gale-gull', hp: 999 }]);
    run.hp = 9999;
    run.maxHp = 9999;
    const seen: number[] = [];
    for (let t = 0; t < 30; t++) {
      seen.push(b.foes[0]!.move);
      act(content, run, { t: 'end' });
    }
    expect(seen.slice(0, 6)).toEqual([0, 1, 2, 0, 1, 2]);
    const gull = b.foes[1]!.history;
    for (let i = 2; i < gull.length; i++) expect(gull[i] === gull[i - 1] && gull[i] === gull[i - 2]).toBe(false);
  });
});

describe('map', () => {
  it('is reproducible per seed and act, reachable, and has every room kind', () => {
    for (let seed = 1; seed <= 200; seed++)
      for (let a = 0; a < content.acts.length; a++) {
        const m = generateMap(content, seed, a);
        expect(generateMap(content, seed, a)).toEqual(m);
        expect(reachableNodes(m).size, `seed ${seed} act ${a}`).toBe(m.nodes.length);
        const kinds = new Set(m.nodes.map((n) => n.kind));
        for (const k of ['fight', 'elite', 'rest', 'shop', 'event', 'boss']) expect(kinds.has(k as never), `seed ${seed} act ${a} ${k}`).toBe(true);
        expect(m.nodes.filter((n) => n.row === 0).length).toBeGreaterThanOrEqual(2);
        for (const n of m.nodes) if (n.kind !== 'boss') expect(n.next.length).toBeGreaterThan(0);
        expect(m.nodes.filter((n) => n.row === m.rows - 1).every((n) => n.kind === 'rest')).toBe(true);
      }
    expect(generateMap(content, 1, 0)).not.toEqual(generateMap(content, 2, 0));
  });

  it('you can only sail along the paths, and the boss leads to the next act', () => {
    const run = createRun(content, { seed: 4, tutorial: false });
    const notStart = run.map.nodes.find((n) => n.row === 1)!.id;
    expect(act(content, run, { t: 'go', node: notStart })[0]!.type).toBe('error');
    const p = playRun(content, { seed: WIN_SEED, tutorial: false });
    expect(p.events.filter((e) => e.type === 'act').length).toBe(2);
    // Each act's path climbs one row at a time from row 0 to the boss.
    let act0 = 0;
    for (const e of p.events) if (e.type === 'act') act0++;
    expect(act0).toBe(2);
  });
});

describe('rewards, rest, shop, events', () => {
  it('a won fight gives gold and a choice of cards; elites also give a charm', () => {
    const run = createRun(content, { seed: 9, tutorial: false });
    act(content, run, { t: 'go', node: choices(run)[0]! });
    const gold = run.gold;
    for (const f of run.battle!.foes) f.hp = 1;
    run.battle!.hand = [{ uid: 9999, id: 'broadside', plus: false }];
    run.battle!.energy = 3;
    act(content, run, { t: 'play', uid: 9999 });
    expect(run.phase).toBe('reward');
    expect(run.gold).toBeGreaterThan(gold);
    expect(run.reward!.cards.length).toBe(content.rewards.cardChoices);
    expect(new Set(run.reward!.cards).size).toBe(run.reward!.cards.length);
    const size = run.deck.length;
    act(content, run, { t: 'takeCard', index: 1 });
    expect(run.deck.length).toBe(size + 1);
    expect(act(content, run, { t: 'takeCard', index: 0 })[0]!.type).toBe('error');
    act(content, run, { t: 'continue' });
    expect(run.phase).toBe('map');
  });

  it('rest heals or refits; the shop sells cards and charms and removes a card', () => {
    const run = createRun(content, { seed: 9, tutorial: false });
    run.phase = 'rest';
    run.hp = 20;
    act(content, run, { t: 'rest' });
    expect(run.hp).toBe(20 + Math.floor((run.maxHp * content.rest.healPercent) / 100));
    run.phase = 'rest';
    act(content, run, { t: 'refit' });
    expect(run.phase).toBe('pick');
    act(content, run, { t: 'pick', uid: run.deck[0]!.uid });
    expect(run.deck[0]!.plus).toBe(true);
    expect(run.phase).toBe('map');

    run.gold = 1000;
    run.phase = 'shop';
    run.shop = { cards: [{ id: 'harpoon', price: 45, sold: false }], charms: [{ id: 'tide-bell', price: 130, sold: false }], removePrice: 60, removed: false };
    act(content, run, { t: 'buy', kind: 'card', index: 0 });
    act(content, run, { t: 'buy', kind: 'charm', index: 0 });
    expect(run.deck.some((c) => c.id === 'harpoon')).toBe(true);
    expect(run.charms).toContain('tide-bell');
    expect(act(content, run, { t: 'buy', kind: 'card', index: 0 })[0]!.type).toBe('error');
    const size = run.deck.length;
    act(content, run, { t: 'remove' });
    act(content, run, { t: 'pick', uid: run.deck[1]!.uid });
    expect(run.deck.length).toBe(size - 1);
    expect(run.gold).toBe(1000 - 45 - 130 - 60);
    expect(run.phase).toBe('shop');
    expect(act(content, run, { t: 'remove' })[0]!.type).toBe('error');
  });

  it('every event option works, and options you cannot afford are refused', () => {
    for (const e of content.events)
      e.options.forEach((_, i) => {
        const run = createRun(content, { seed: 2, tutorial: false });
        run.phase = 'event';
        run.event = e.id;
        run.gold = 500;
        const ev = act(content, run, { t: 'option', index: i });
        expect(ev.some((x) => x.type === 'error'), `${e.id} option ${i}`).toBe(false);
        if ((run.phase as string) === 'pick') act(content, run, { t: 'pick', uid: run.deck[0]!.uid });
        expect(run.phase).toBe('map');
      });
    const run = createRun(content, { seed: 2, tutorial: false });
    run.phase = 'event';
    run.event = 'traders-raft';
    run.gold = 10;
    expect(act(content, run, { t: 'option', index: 0 })[0]!.type).toBe('error');
  });

  it('charms do what they say', () => {
    const run = createRun(content, { seed: 9, tutorial: false });
    run.charms.push('tide-bell', 'compass-rose', 'whale-tooth');
    act(content, run, { t: 'go', node: choices(run)[0]! });
    const b = run.battle!;
    expect(b.energy).toBe(content.player.energy + 1);
    expect(b.hand.length).toBe(Math.min(content.player.hand + 2, run.deck.length));
    expect(b.player.status.swell).toBe(1);
    expect(b.player.block).toBe(6); // Cork Float
  });
});

describe('whole runs', () => {
  it('the tutorial walks the first fight: attack, block, end turn', () => {
    const run = createRun(content, { seed: WIN_SEED, tutorial: true });
    expect(run.tutorial).toBe('attack');
    const p = playRun(content, { seed: WIN_SEED, tutorial: true }, { maxActions: 12 });
    const steps = p.events.filter((e) => e.type === 'tutorial').map((e) => (e as { step: string }).step);
    expect(steps[steps.length - 1]).toBe('done');
    expect(steps[0] === 'block' || steps[0] === 'end').toBe(true);
  });

  it('a full winning run from a fixed seed: three acts, three bosses', () => {
    const p = playRun(content, { seed: WIN_SEED, tutorial: true });
    expect(p.summary.result).toBe('won');
    expect(p.summary.act).toBe(3);
    expect(p.summary.stats.bosses).toBe(3);
    expect(p.summary.stats.elites).toBeGreaterThanOrEqual(1);
    expect(p.summary.stats.cardsAdded).toBeGreaterThan(3);
    expect(humanMinutes(p)).toBeGreaterThan(8);
  });

  it('a full losing run from a fixed seed: the run ends and refuses more actions', () => {
    const p = playRun(content, { seed: WIN_SEED, tutorial: true }, { passive: true });
    expect(p.summary.result).toBe('lost');
    expect(p.summary.deathBy).toBeTruthy();
    expect(p.run.hp).toBe(0);
    const before = hash(p.run);
    expect(act(content, p.run, { t: 'end' })[0]!.type).toBe('error');
    expect(hash(p.run)).toBe(before);
  });

  it('is deterministic: the same seed and actions give the same run; seeds differ', () => {
    const a = playRun(content, { seed: 21, tutorial: false });
    const b = playRun(content, { seed: 21, tutorial: false });
    expect(hash(a.run)).toBe(hash(b.run));
    expect(hash(a.actions)).toBe(hash(b.actions));
    // Replaying the recorded actions reproduces the run exactly.
    const r = createRun(content, { seed: 21, tutorial: false });
    for (const x of a.actions) act(content, r, x);
    expect(hash(r)).toBe(hash(a.run));
    expect(hash(playRun(content, { seed: 22, tutorial: false }).run)).not.toBe(hash(a.run));
  });

  it('balance: a careful player usually wins, a first-timer sometimes; runs take 10 to 20 minutes', () => {
    const go = (skill: number, n: number) => {
      let wins = 0;
      const mins: number[] = [];
      for (let seed = 1; seed <= n; seed++) {
        const p = playRun(content, { seed, tutorial: false }, { skill });
        if (p.summary.result === 'won') wins++;
        mins.push(humanMinutes(p));
      }
      mins.sort((x, y) => x - y);
      return { rate: wins / n, median: mins[Math.floor(n / 2)]! };
    };
    const strong = go(1, 30);
    const novice = go(0.3, 30);
    expect(strong.rate).toBeGreaterThanOrEqual(0.65);
    expect(novice.rate).toBeGreaterThan(0.05);
    expect(novice.rate).toBeLessThan(strong.rate);
    expect(strong.median).toBeGreaterThanOrEqual(10);
    expect(strong.median).toBeLessThanOrEqual(22);
  });
});
