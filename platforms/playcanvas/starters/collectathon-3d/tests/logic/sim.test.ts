import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { IslandError, armAngle, onGround, parseIsland, type Island } from '../../src/logic/island.ts';
import { planTour } from '../../src/logic/route.ts';
import { IDLE, createState, rankFor, step, type Input, type State } from '../../src/logic/sim.ts';
import { FALL_TICKS, TICK_HZ, ZAP_TICKS } from '../../src/logic/tuning.ts';
import { createAutopilot, type Controls } from '../support/autopilot.ts';

const SOURCE = readFileSync(new URL('../../levels/island.json', import.meta.url), 'utf8');
const island = parseIsland(SOURCE);

const press = (k: keyof Input): Partial<Input> => ({ [k]: true });
function run(s: State, isl: Island, input: Partial<Input>, ticks: number): State {
  for (let i = 0; i < ticks; i++) step(s, isl, input);
  return s;
}
function started(isl: Island = island): State {
  const s = createState(isl);
  step(s, isl, press('start'));
  step(s, isl, IDLE);
  return s;
}
const toInput = (c: Controls): Partial<Input> => ({ throttle: c.up ? 1 : c.down ? -1 : 0, steer: c.right ? 1 : c.left ? -1 : 0 });

/** Drive with the autopilot; `lag` ticks of input delay imitate a browser frame or two. */
function autoplay(isl: Island, lag = 0, maxTicks = TICK_HZ * 120): State {
  const s = started(isl);
  const pilot = createAutopilot(planTour(isl));
  const queue: Partial<Input>[] = [];
  for (let i = 0; i < maxTicks && s.mode === 'playing'; i++) {
    queue.push(toInput(pilot.decide(s)));
    step(s, isl, queue.length > lag ? queue.shift()! : IDLE);
  }
  return s;
}

describe('island', () => {
  it('parses and validates the shipped island', () => {
    expect(island.sprockets.length).toBe(8);
    expect(onGround(island, island.spawn[0], island.spawn[1])).toBe(true);
  });

  it('lists every problem in a broken island', () => {
    const bad = JSON.parse(SOURCE) as Record<string, unknown>;
    bad.spawn = [100, 100, 0];
    (bad.sprockets as number[][]).push([-5, 3]); // on the zapper
    (bad.sprockets as number[][]).push([60, 0]); // in the sea
    expect(() => parseIsland(JSON.stringify(bad))).toThrow(IslandError);
    try {
      parseIsland(JSON.stringify(bad));
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/spawn 100,100 is not on solid ground/);
      expect(msg).toMatch(/inside a zapper sweep/);
      expect(msg).toMatch(/sprocket 9 at 60,0 is not over ground/);
    }
  });

  it('every sprocket is reachable on a safe route', () => {
    const legs = planTour(island);
    expect(legs.map((l) => l.sprocket).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const total = legs.reduce((a, l) => a + l.length, 0);
    expect(total, 'tour length (m) suits a 20-45 s run').toBeGreaterThan(100);
    expect(total).toBeLessThan(260);
  });
});

describe('driving', () => {
  it('title waits for start; throttle drives forward along the heading', () => {
    const s = createState(island);
    run(s, island, { throttle: 1 }, 30);
    expect(s.mode).toBe('title');
    expect(s.rover.z).toBe(island.spawn[1]);
    step(s, island, press('start'));
    expect(s.mode).toBe('playing');
    expect(s.events).toContain('start');
    step(s, island, IDLE);
    const z0 = s.rover.z;
    run(s, island, { throttle: 1 }, 30);
    // Spawn faces north (-z).
    expect(s.rover.z).toBeLessThan(z0 - 1);
    expect(Math.abs(s.rover.x - island.spawn[0])).toBeLessThan(1e-3);
    expect(s.rover.speed).toBeGreaterThan(5);
  });

  it('steering right turns clockwise seen from above (heading decreases)', () => {
    const s = started();
    const h0 = s.rover.heading;
    run(s, island, { throttle: 1, steer: 1 }, 10);
    expect(s.rover.heading).toBeLessThan(h0);
  });

  it('rocks stop the rover and count one bump', () => {
    const isl: Island = { ...island, rocks: [[island.spawn[0], island.spawn[1] - 4, 1]], zappers: [] };
    const s = started(isl);
    run(s, isl, { throttle: 1 }, 90);
    expect(s.bumps).toBe(1);
    expect(s.rover.z).toBeGreaterThan(island.spawn[1] - 4 + 1);
    expect(s.rover.status).toBe('drive');
  });
});

describe('collection, hazards, timer, rank', () => {
  it('collects a sprocket once and only within the pickup radius', () => {
    const isl: Island = { ...island, sprockets: [[island.spawn[0], island.spawn[1] - 5], [20, 3]] };
    const s = started(isl);
    run(s, isl, { throttle: 1 }, 20);
    expect(s.got).toBe(0);
    for (let i = 0; i < 40 && s.got === 0; i++) step(s, isl, { throttle: 1 });
    expect(s.got).toBe(1);
    expect(s.collected).toEqual([true, false]);
    expect(s.events).toContain('collect');
    run(s, isl, { throttle: -1 }, 60);
    expect(s.got).toBe(1);
    expect(s.counts.collect).toBe(1);
  });

  it('falling off the edge resets the rover to the spawn and keeps collected sprockets', () => {
    const isl: Island = { ...island, sprockets: [[island.spawn[0], island.spawn[1] - 2], [20, 3]] };
    const s = started(isl);
    for (let i = 0; i < 60 && s.got === 0; i++) step(s, isl, { throttle: 1 });
    expect(s.got).toBe(1);
    // Reverse off the south edge (spawn faces north, the edge is 4 m behind).
    let ticks = 0;
    while (s.rover.status === 'drive' && ticks++ < 300) step(s, isl, { throttle: -1 });
    expect(s.rover.status).toBe('falling');
    expect(s.falls).toBe(1);
    const fellAt = s.runTicks;
    while (s.rover.status === 'falling') step(s, isl, IDLE);
    expect(s.runTicks - fellAt).toBe(FALL_TICKS);
    expect(s.counts.splash).toBe(1);
    expect(s.events).toContain('respawn');
    expect([s.rover.x, s.rover.z, s.rover.heading]).toEqual(isl.spawn);
    expect(s.resets).toBe(1);
    expect(s.got).toBe(1);
    expect(s.mode).toBe('playing');
  });

  it('a zapper arm resets the rover; the timer keeps running', () => {
    const zp = island.zappers[0]!;
    // Park beside the pylon on the arm's sweep and wait for it to come round.
    const isl: Island = { ...island, spawn: [zp.x + 2, zp.z + 0.3, 0] };
    const s = createState(isl);
    step(s, isl, press('start'));
    // Spawn is deliberately inside the sweep here (parseIsland would refuse it).
    const rev = Math.ceil((2 * Math.PI * TICK_HZ) / zp.speed) + 2;
    let t = 0;
    while (s.rover.status === 'drive' && t++ < rev) step(s, isl, IDLE);
    expect(s.rover.status).toBe('zapped');
    expect(s.zaps).toBe(1);
    const at = s.runTicks;
    run(s, isl, IDLE, ZAP_TICKS);
    expect(s.resets).toBe(1);
    expect(s.runTicks).toBe(at + ZAP_TICKS);
    expect(armAngle(zp, 0, TICK_HZ)).toBe(zp.phase);
  });

  it('pause freezes the race clock; restart starts a clean run', () => {
    const s = started();
    run(s, island, { throttle: 1 }, 60);
    const t = s.runTicks;
    step(s, island, press('pause'));
    expect(s.mode).toBe('paused');
    run(s, island, { throttle: 1 }, 120);
    expect(s.runTicks).toBe(t);
    step(s, island, IDLE);
    step(s, island, press('pause'));
    expect(s.mode).toBe('playing');
    run(s, island, IDLE, 10);
    expect(s.runTicks).toBe(t + 10);
    step(s, island, press('restart'));
    expect(s.runTicks).toBe(0);
    expect(s.attempt).toBe(2);
    expect(s.rover.z).toBe(island.spawn[1]);
  });

  it('ranks by time against the island thresholds', () => {
    expect(rankFor(island, 10)).toBe('S');
    expect(rankFor(island, island.rank[0]![1])).toBe('S');
    expect(rankFor(island, island.rank[0]![1] + 0.01)).toBe('A');
    expect(rankFor(island, 999)).toBe('C');
  });
});

describe('full runs', () => {
  it('the autopilot collects every sprocket and finishes with a time and rank', () => {
    const s = autoplay(island);
    expect(s.mode).toBe('finished');
    expect(s.got).toBe(8);
    expect(s.resets).toBe(0);
    expect(s.finish!.ticks).toBe(s.runTicks);
    expect(s.finish!.seconds).toBeCloseTo(s.runTicks / TICK_HZ, 2);
    expect(['S', 'A']).toContain(s.finish!.rank);
    expect(s.finish!.seconds).toBeGreaterThan(15);
    expect(s.finish!.seconds).toBeLessThan(45);
  });

  it('still clears with 3 ticks of input lag (what a slow browser frame costs)', () => {
    const s = autoplay(island, 3);
    expect(s.mode).toBe('finished');
    expect(s.resets).toBe(0);
  });

  it('is deterministic: identical inputs give identical runs', () => {
    const a = autoplay(island, 2);
    const b = autoplay(island, 2);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('retry from the finish screen starts attempt 2 and keeps the best time', () => {
    const s = autoplay(island);
    const best = s.best;
    step(s, island, IDLE);
    step(s, island, press('start'));
    expect(s.mode).toBe('playing');
    expect(s.attempt).toBe(2);
    expect(s.got).toBe(0);
    expect(s.best).toBe(best);
  });
});
