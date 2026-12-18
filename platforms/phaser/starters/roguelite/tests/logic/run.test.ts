import { describe, expect, it } from 'vitest';
import { ContentError, parseContent, type Content } from '../../src/logic/content.ts';
import { generateFloor, reachable, roomSpawns } from '../../src/logic/gen.ts';
import { bankRun, buyUnlock, newProfile, readProfile } from '../../src/logic/profile.ts';
import { fnv1a } from '../../src/logic/rng.ts';
import { COLS, NO_INPUT, ROWS, TILE, choose, computeStats, createRun, makeOffer, roomTiles, solidAt, step, summary, type Sim, type SimEvent } from '../../src/logic/sim.ts';
import { loadContent, readRaw } from '../support/content.ts';
import { playRun } from '../support/play.ts';

const content: Content = loadContent();
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const hash = (v: unknown) => fnv1a(JSON.stringify(v));
const cfg = (seed: number, mode = 'descent', unlocks: string[] = [], tutorial = false) => ({ seed, mode, unlocks, tutorial });

/** Step until `pred` or `max` ticks; returns the events seen. */
function until(sim: Sim, pred: (s: Sim) => boolean, input = NO_INPUT, max = 5000): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < max && !pred(sim); i++) all.push(...step(content, sim, input));
  return all;
}

/** An empty test room: clear the current room of foes and walls so a rule can be checked alone. */
function quiet(sim: Sim): void {
  sim.enemies = [];
  sim.spores = [];
}

describe('content', () => {
  it('validates the shipped content', () => {
    expect(content.enemies.length).toBeGreaterThanOrEqual(4);
    expect(content.enemies.filter((e) => e.behaviour !== 'boss').map((e) => e.behaviour).sort()).toEqual(['bloater', 'charger', 'chase', 'shooter']);
    expect(content.upgrades.length).toBeGreaterThanOrEqual(8);
    expect(content.unlocks.length).toBeGreaterThanOrEqual(3);
    expect(content.modes.map((m) => m.id)).toContain('descent');
  });

  it('rejects broken content and lists every problem', () => {
    const raw = clone(readRaw()) as unknown as {
      enemies: { enemies: { id: string; params: Record<string, number> }[] };
      upgrades: { upgrades: { effects: { stat: string }[] }[] };
      run: { floors: { pool: string[] }[]; modes: { floors: string[] }[] };
      rooms: string;
    };
    raw.run.floors[0]!.pool.push('ghost');
    raw.upgrades.upgrades[0]!.effects[0]!.stat = 'luck';
    raw.run.modes[0]!.floors = raw.run.modes[0]!.floors.slice(0, 2);
    raw.rooms = raw.rooms.replace('== open start shrine exit boss combat\n...........................', '== open start shrine exit boss combat\n.............#.............');
    let err: ContentError | null = null;
    try {
      parseContent(raw as never);
    } catch (e) {
      err = e as ContentError;
    }
    expect(err).toBeInstanceOf(ContentError);
    const msg = err!.message;
    expect(msg).toContain("unknown enemy 'ghost'");
    expect(msg).toContain("stat 'luck' is not a known stat");
    expect(msg).toContain('must end in a boss');
    expect(msg).toContain('the n door approach (13,0) is blocked');
  });
});

describe('generation', () => {
  it('is reproducible per seed and differs between seeds', () => {
    for (const mode of content.modes)
      mode.floors.forEach((fid, i) => {
        const fd = content.floors.find((f) => f.id === fid)!;
        expect(generateFloor(content, 42, i, fd)).toEqual(generateFloor(content, 42, i, fd));
      });
    const fd = content.floors[0]!;
    const shapes = new Set([1, 2, 3, 4, 5, 6].map((s) => JSON.stringify(generateFloor(content, s, 0, fd).rooms.map((r) => [r.gx, r.gy]))));
    expect(shapes.size).toBeGreaterThan(4);
  });

  it('makes every room reachable, with one start, shrine and exit or boss, over 300 seeds', () => {
    for (let seed = 1; seed <= 300; seed++)
      for (const mode of content.modes)
        mode.floors.forEach((fid, i) => {
          const fd = content.floors.find((f) => f.id === fid)!;
          const map = generateFloor(content, seed, i, fd);
          expect(map.rooms.length).toBe(fd.rooms);
          expect(reachable(map).size, `seed ${seed} ${fid}`).toBe(map.rooms.length);
          const kinds = map.rooms.map((r) => r.kind);
          expect(kinds.filter((k) => k === 'start').length).toBe(1);
          expect(kinds.filter((k) => k === 'shrine').length).toBe(1);
          expect(kinds.filter((k) => k === (fd.exit === 'boss' ? 'boss' : 'exit')).length).toBe(1);
          // Doors are symmetric.
          for (const r of map.rooms)
            for (const [side, n] of Object.entries(r.doors)) {
              const back = { n: 's', s: 'n', w: 'e', e: 'w' }[side]!;
              expect(map.rooms[n]!.doors[back as 'n']).toBe(r.index);
            }
          // The exit is the deepest room (the boss is never next to the start on a long floor).
          expect(map.rooms[map.exit]!.depth).toBe(Math.max(...map.rooms.map((r) => r.depth)));
        });
  });

  it('every open doorway inside every room template connects to the centre', () => {
    const sim = createRun(content, cfg(9));
    for (const t of content.rooms) {
      sim.floor.rooms[sim.room]!.template = t.name;
      sim.floor.rooms[sim.room]!.doors = { n: 1, s: 1, w: 1, e: 1 };
      sim.roomStates[sim.room]!.cleared = true;
      const tiles = roomTiles(content, sim);
      const seen = new Set<number>();
      const q = [Math.floor(ROWS / 2) * COLS + Math.floor(COLS / 2)];
      seen.add(q[0]!);
      for (let h = 0; h < q.length; h++) {
        const c = q[h]! % COLS;
        const r = (q[h]! - c) / COLS;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const j = (r + dy) * COLS + c + dx;
          if (!solidAt(tiles, c + dx, r + dy) && !seen.has(j)) (seen.add(j), q.push(j));
        }
      }
      for (const [c, r] of [[14, 0], [14, ROWS - 1], [0, 7], [COLS - 1, 7]]) expect(seen.has(r! * COLS + c!), `${t.name} door ${c},${r}`).toBe(true);
    }
  });

  it('spawns depend only on seed, floor, room and wave (not on visit order)', () => {
    const fd = content.floors[1]!;
    const map = generateFloor(content, 77, 1, fd);
    const room = map.rooms.find((r) => r.kind === 'combat')!;
    const a = roomSpawns(content, 77, 1, fd, room, 0, [0, 6]);
    expect(roomSpawns(content, 77, 1, fd, room, 0, [0, 6])).toEqual(a);
    expect(a.length).toBeGreaterThan(0);
    const tpl = content.rooms.find((t) => t.name === room.template)!;
    for (const s of a) {
      expect(tpl.cells[s.row]![s.col]).toBe('.');
      expect(Math.hypot(s.col, s.row - 6)).toBeGreaterThanOrEqual(7);
      expect(fd.pool).toContain(s.type);
    }
  });
});

describe('rules', () => {
  it('throws on a cooldown and auto-aims at the nearest awake foe', () => {
    const sim = createRun(content, cfg(3));
    quiet(sim);
    const ev = step(content, sim, { ...NO_INPUT, fire: true });
    expect(ev.some((e) => e.type === 'fire')).toBe(true);
    expect(sim.shots.length).toBe(1);
    const cd = sim.player.fireCd;
    expect(cd).toBe(content.player.fireCooldown);
    for (let i = 0; i < cd - 1; i++) step(content, sim, { ...NO_INPUT, fire: true });
    expect(sim.shots.length).toBe(1);
    step(content, sim, { ...NO_INPUT, fire: true });
    expect(sim.shots.length).toBe(2);
  });

  it('locks the doors of a combat room until it is clear, then opens them', () => {
    const r = playRun(content, cfg(5), { maxTicks: 1 });
    const sim = r.sim;
    const node = sim.floor.rooms[0]!;
    const [side, next] = Object.entries(node.doors)[0]!;
    // Walk out of the start room through the first door.
    const dir = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] }[side]!;
    until(sim, (s) => s.room !== 0, { x: dir[0]!, y: dir[1]!, fire: false, dash: false }, 2000);
    expect(sim.room).toBe(next);
    if (sim.floor.rooms[sim.room]!.kind === 'combat') {
      expect(sim.roomStates[sim.room]!.cleared).toBe(false);
      expect(sim.tiles.every((row, y) => (y === 0 || y === ROWS - 1 ? !row.includes('.') : row[0] === '#' && row[COLS - 1] === '#'))).toBe(true);
      expect(sim.enemies.length).toBeGreaterThan(0);
      for (const e of sim.enemies) expect(e.state).toBe('sprout');
    }
  });

  it('contact hurts once, then grants invulnerability frames; dashing is invulnerable', () => {
    const sim = createRun(content, cfg(11));
    quiet(sim);
    const mite = content.enemies.find((e) => e.id === 'mite')!;
    sim.enemies.push({ id: 999, type: 'mite', x: sim.player.x + 3, y: sim.player.y, r: mite.radius, hp: 4, maxHp: 4, speed: 0, state: 'move', t: 0, cd: 0, cd2: 0, cd3: 0, dx: 0, dy: 0, poison: 0, poisonT: 0, flash: 0, orbitCd: 0, dashHit: -1, boss: false });
    const hp = sim.player.hp;
    const ev = step(content, sim, NO_INPUT);
    expect(ev.filter((e) => e.type === 'hurt').length).toBe(1);
    expect(sim.player.hp).toBe(hp - 1);
    for (let i = 0; i < content.player.iframes - 2; i++) step(content, sim, NO_INPUT);
    expect(sim.player.hp).toBe(hp - 1);
    // Dash through: no damage while dashing.
    sim.player.iframes = 0;
    const ev2 = step(content, sim, { x: 1, y: 0, fire: false, dash: true });
    expect(ev2.some((e) => e.type === 'dash')).toBe(true);
    expect(ev2.some((e) => e.type === 'hurt')).toBe(false);
  });

  it('every upgrade changes what it says, and stacks combine', () => {
    const base = computeStats(content, {}, []);
    for (const u of content.upgrades) {
      const s = computeStats(content, { [u.id]: 1 }, []);
      for (const e of u.effects) {
        if (e.stat === 'heal' || e.stat === 'revive') continue;
        const k = e.stat as keyof typeof s;
        if ('mul' in e) expect(s[k], `${u.id} ${e.stat}`).toBeCloseTo((base[k] as number) * e.mul, 5);
        else expect(s[k], `${u.id} ${e.stat}`).toBe((base[k] as number) + e.add);
      }
    }
    const combo = computeStats(content, { 'split-thorn': 2, needlepoint: 1, ricochet: 1, 'quick-hands': 2 }, []);
    expect(combo.shots).toBe(3);
    expect(combo.pierce).toBe(1);
    expect(combo.bounce).toBe(1);
    expect(combo.fireCooldown).toBeCloseTo(content.player.fireCooldown * 0.75 * 0.75, 5);
  });

  it('split thorns, piercing and ricochet hit more foes in the same line-up', () => {
    const hits = (ups: Record<string, number>) => {
      const sim = createRun(content, cfg(21));
      quiet(sim);
      sim.upgrades = ups;
      sim.stats = computeStats(content, ups, []);
      const y = sim.player.y;
      [40, 60, 80].forEach((dx, i) =>
        sim.enemies.push({ id: 500 + i, type: 'beetle', x: sim.player.x + dx, y: y + (i === 2 ? 30 : 0), r: 8, hp: 99, maxHp: 99, speed: 0, state: 'rest', t: 9999, cd: 0, cd2: 0, cd3: 0, dx: 0, dy: 0, poison: 0, poisonT: 0, flash: 0, orbitCd: 0, dashHit: -1, boss: false }),
      );
      let n = 0;
      step(content, sim, { ...NO_INPUT, fire: true });
      for (let i = 0; i < 60; i++) n += step(content, sim, NO_INPUT).filter((e) => e.type === 'hit').length;
      return n;
    };
    const plain = hits({});
    expect(plain).toBe(1);
    expect(hits({ needlepoint: 1 })).toBe(2);
    expect(hits({ ricochet: 1 })).toBe(2);
    expect(hits({ needlepoint: 1, ricochet: 1 })).toBeGreaterThanOrEqual(3);
  });

  it('offers only upgrades below their max, and unlock-gated ones only when unlocked', () => {
    const sim = createRun(content, cfg(13));
    for (const u of content.upgrades) sim.upgrades[u.id] = u.max;
    sim.upgrades['quick-hands'] = 0;
    expect(makeOffer(content, sim, 3)).toEqual(['quick-hands']);
    const gated = content.upgrades.filter((u) => u.requires).map((u) => u.id);
    const seen = new Set<string>();
    const s2 = createRun(content, cfg(14));
    for (let i = 0; i < 200; i++) for (const id of makeOffer(content, s2, 3)) seen.add(id);
    for (const g of gated) expect(seen.has(g)).toBe(false);
    const s3 = createRun(content, cfg(14, 'descent', ['old-bloom']));
    const seen3 = new Set<string>();
    for (let i = 0; i < 200; i++) for (const id of makeOffer(content, s3, 3)) seen3.add(id);
    for (const g of gated) expect(seen3.has(g)).toBe(true);
  });

  it('shrine opens a choice; picking applies the upgrade; stairs open a choice and descend', () => {
    const r = playRun(content, cfg(8), { keep: ['choice', 'pick', 'descend'], maxTicks: 60 * 60 * 6 });
    const kinds = r.events.map((e) => e.type);
    expect(kinds).toContain('choice');
    expect(kinds).toContain('pick');
    expect(kinds).toContain('descend');
    const first = r.events.find((e) => e.type === 'choice') as Extract<SimEvent, { type: 'choice' }>;
    expect(first.offer.length).toBe(content.choices);
    expect(new Set(first.offer).size).toBe(first.offer.length);
    const pick = r.events.find((e) => e.type === 'pick') as Extract<SimEvent, { type: 'pick' }>;
    expect(first.offer).toContain(pick.id);
    expect(r.sim.run.picked[0]).toBe(pick.id);
  });

  it('the tutorial teaches move, throw and dash in the start room', () => {
    const sim = createRun(content, cfg(4, 'descent', [], true));
    expect(sim.tutorial).toBe('move');
    expect(sim.roomStates[0]!.cleared).toBe(false);
    until(sim, (s) => s.tutorial !== 'move', { x: 1, y: 0, fire: false, dash: false }, 300);
    expect(sim.tutorial).toBe('throw');
    expect(sim.enemies.length).toBe(2);
    // Throw from the centre until both practice foes are down.
    until(sim, (s) => s.tutorial !== 'throw', { x: 0, y: 0, fire: true, dash: false }, 3000);
    expect(sim.tutorial).toBe('dash');
    expect(sim.roomStates[0]!.cleared).toBe(true);
    step(content, sim, { x: 1, y: 0, fire: false, dash: true });
    expect(sim.tutorial).toBe('done');
  });
});

describe('meta progression', () => {
  it('banks amber on death or win, buys unlocks, refuses what it cannot afford', () => {
    let p = newProfile();
    const lost = playRun(content, cfg(2), { idle: true });
    expect(lost.summary.result).toBe('dead');
    p = bankRun(p, { ...lost.summary, amber: 70 });
    expect(p).toMatchObject({ amber: 70, runs: 1, wins: 0, tutorialDone: true });
    const cheap = [...content.unlocks].sort((a, b) => a.cost - b.cost)[0]!;
    const dear = [...content.unlocks].sort((a, b) => b.cost - a.cost)[0]!;
    const no = buyUnlock(p, content, dear.id);
    expect(no.ok).toBe(false);
    const yes = buyUnlock(p, content, cheap.id);
    expect(yes.ok).toBe(true);
    if (yes.ok) {
      expect(yes.profile.amber).toBe(70 - cheap.cost);
      expect(yes.profile.unlocked).toEqual([cheap.id]);
      expect(buyUnlock(yes.profile, content, cheap.id)).toEqual({ ok: false, reason: 'already owned' });
    }
  });

  it('reads stored profiles defensively', () => {
    expect(readProfile(null, content)).toEqual(newProfile());
    expect(readProfile({ version: 99, amber: 5 }, content)).toEqual(newProfile());
    expect(readProfile({ version: 1, amber: -3, unlocked: ['deep-roots', 'nope'], runs: 2, wins: 'x', bestFloor: 3, tutorialDone: true }, content)).toEqual({
      version: 1, amber: 0, unlocked: ['deep-roots'], runs: 2, wins: 0, bestFloor: 3, tutorialDone: true,
    });
  });

  it('unlocks change the next run', () => {
    expect(createRun(content, cfg(5, 'descent', ['deep-roots'])).stats.maxHp).toBe(content.player.hp + 1);
    const pouch = createRun(content, cfg(5, 'descent', ['seed-pouch']));
    expect(Object.values(pouch.upgrades).reduce((a, b) => a + b, 0)).toBe(1);
    const wide = createRun(content, cfg(5, 'descent', ['wide-choice']));
    const r = playRun(content, cfg(5, 'descent', ['wide-choice']), { keep: ['choice'], maxTicks: 60 * 60 * 4 });
    expect(wide.unlocks).toContain('wide-choice');
    expect((r.events[0] as Extract<SimEvent, { type: 'choice' }>).offer.length).toBe(content.choices + 1);
  });
});

describe('whole runs', () => {
  it('is deterministic: same seed and inputs give the same run', () => {
    const a = playRun(content, cfg(31), { maxTicks: 60 * 60 * 3 });
    const b = playRun(content, cfg(31), { maxTicks: 60 * 60 * 3 });
    expect(hash(a.sim)).toBe(hash(b.sim));
    const c = playRun(content, cfg(32), { maxTicks: 60 * 60 * 3 });
    expect(hash(c.sim)).not.toBe(hash(a.sim));
  });

  it('a full winning run from a fixed seed: every floor, the boss, a win', () => {
    const r = playRun(content, cfg(1), { keep: ['descend', 'won', 'spawn'] });
    expect(r.summary.result).toBe('won');
    expect(r.sim.run.bossDefeated).toBe(true);
    expect(r.summary.floorReached).toBe(content.modes[0]!.floors.length);
    expect(r.events.filter((e) => e.type === 'descend').length).toBe(content.modes[0]!.floors.length - 1);
    expect(r.events.some((e) => e.type === 'spawn' && e.boss)).toBe(true);
    expect(r.summary.upgrades.length).toBeGreaterThanOrEqual(4);
    expect(new Set(Object.keys(r.sim.run.killsByType)).size).toBeGreaterThanOrEqual(4);
    expect(r.summary.minutes).toBeGreaterThan(3);
  });

  it('a losing run from a fixed seed: permadeath, a cause, nothing carried but amber', () => {
    const r = playRun(content, cfg(1), { idle: true });
    expect(r.summary.result).toBe('dead');
    expect(r.sim.phase).toBe('dead');
    expect(r.summary.deathBy).not.toBeNull();
    // A dead run cannot be stepped any further.
    const before = hash(r.sim);
    step(content, r.sim, { x: 1, y: 1, fire: true, dash: true });
    choose(content, r.sim, 0);
    expect(hash(r.sim)).toBe(before);
    // A new run from the same seed starts fresh.
    const again = createRun(content, cfg(1));
    expect(again.player.hp).toBe(again.stats.maxHp);
    expect(again.upgrades).toEqual({});
    expect(summary(content, again).kills).toBe(0);
  });

  it('the short run reaches and beats the boss', () => {
    const r = playRun(content, cfg(1, 'short'));
    expect(r.summary.result).toBe('won');
  });

  it('balance: a strong bot nearly always wins; a slower one sometimes; runs take minutes', () => {
    const play = (skill: number, n: number) => {
      const out = { wins: 0, minutes: [] as number[] };
      for (let seed = 101; seed < 101 + n; seed++) {
        const r = playRun(content, cfg(seed), { skill });
        if (r.summary.result === 'won') out.wins++;
        out.minutes.push(r.summary.minutes);
      }
      out.minutes.sort((a, b) => a - b);
      return out;
    };
    const strong = play(1, 12);
    const slow = play(0.5, 16);
    expect(strong.wins / 12).toBeGreaterThanOrEqual(0.75);
    expect(slow.wins / 16).toBeGreaterThan(0.1);
    expect(slow.wins / 16).toBeLessThan(0.8);
    const median = strong.minutes[6]!;
    expect(median).toBeGreaterThan(4);
    expect(median).toBeLessThan(20);
  });
});

it('tile size and room size agree with the drawn room', () => {
  expect(TILE * COLS).toBe(464);
  expect(TILE * ROWS).toBe(240);
});
