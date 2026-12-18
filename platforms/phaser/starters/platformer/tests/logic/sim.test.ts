import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelError, TILE, parseLevel, type LevelData } from '../../src/logic/level.ts';
import { fnv1a } from '../../src/logic/rng.ts';
import { NO_INPUT, createSim, snapshot, step, type Input, type Sim } from '../../src/logic/sim.ts';
import { JUMP, PLAYER, SCORE, TIMING, fullJumpApexPx } from '../../src/logic/tuning.ts';
import { createAutoPlayer } from '../support/autoplay.ts';

// 40x12 test room. Row 10 is the floor surface (rows 10-11 rock). Features are placed per test.
function room(edit: (rows: string[][]) => void = () => {}): LevelData {
  const rows = Array.from({ length: 12 }, (_, r) =>
    Array.from({ length: 40 }, (_, c): string => (r >= 10 || c === 0 || c === 39 ? '#' : '.')),
  );
  rows[9]![2] = 'P';
  rows[9]![37] = 'G';
  rows[9]![30] = 'o';
  edit(rows);
  return parseLevel(rows.map((r) => r.join('')).join('\n'), 'room');
}

const input = (over: Partial<Input> = {}): Input => ({ ...NO_INPUT, ...over });

function started(level: LevelData): Sim {
  const sim = createSim(level, 7);
  step(sim, input({ start: true }));
  step(sim, NO_INPUT);
  expect(sim.mode).toBe('playing');
  return sim;
}

function run(sim: Sim, ticks: number, i: Input = NO_INPUT): void {
  for (let n = 0; n < ticks; n++) step(sim, i);
}

const FLOOR_Y = 10 * TILE - PLAYER.h;

describe('jump arc', () => {
  it('full-hold jump reaches the tuned apex and lands back on the floor', () => {
    const sim = started(room());
    let minY = sim.player.y;
    let air = 0;
    step(sim, input({ jump: true }));
    while (!sim.player.grounded && air < 200) {
      step(sim, input({ jump: true }));
      minY = Math.min(minY, sim.player.y);
      air++;
    }
    const apex = FLOOR_Y - minY;
    // Discrete integration (move after gravity) gives slightly less than v^2/2g.
    expect(apex).toBeCloseTo(45.9, 5);
    expect(apex).toBeLessThanOrEqual(fullJumpApexPx());
    expect(apex).toBeGreaterThan(fullJumpApexPx() * 0.9);
    expect(sim.player.y).toBe(FLOOR_Y);
    expect(air).toBeGreaterThan(25);
    expect(air).toBeLessThan(40);
  });

  it('a one-tick tap jumps much lower (variable height)', () => {
    const sim = started(room());
    step(sim, input({ jump: true }));
    let minY = sim.player.y;
    for (let n = 0; n < 60; n++) {
      step(sim, NO_INPUT);
      minY = Math.min(minY, sim.player.y);
    }
    const apex = FLOOR_Y - minY;
    expect(apex).toBeGreaterThan(3);
    expect(apex).toBeLessThan(15);
    expect(sim.player.grounded).toBe(true);
  });

  it('holding jump does not re-jump on landing (presses are edges)', () => {
    const sim = started(room());
    let jumps = 0;
    for (let n = 0; n < 120; n++) jumps += step(sim, input({ jump: true })).filter((e) => e.type === 'jump').length;
    expect(jumps).toBe(1);
  });
});

describe('coyote time and jump buffer', () => {
  // A pit from column 8 to 20: walk off its left edge.
  const ledge = () =>
    room((rows) => {
      for (let c = 8; c <= 20; c++) {
        rows[10]![c] = '.';
        rows[11]![c] = '.';
      }
    });

  function walkOff(): { sim: Sim; leftAt: number } {
    const sim = started(ledge());
    for (let n = 0; n < 400; n++) {
      step(sim, input({ right: true }));
      if (!sim.player.grounded) return { sim, leftAt: sim.frame };
    }
    throw new Error('never left the ledge');
  }

  for (let k = 1; k <= JUMP.coyoteTicks + 1; k++) {
    const allowed = k <= JUMP.coyoteTicks;
    it(`a press ${k} tick(s) after walking off ${allowed ? 'still jumps' : 'is too late'}`, () => {
      const { sim } = walkOff();
      run(sim, k - 1, input({ right: true }));
      const ev = step(sim, input({ right: true, jump: true }));
      expect(ev.some((e) => e.type === 'jump')).toBe(allowed);
    });
  }

  function dropFrom(heightRows: number): { sim: Sim; landTick: number } {
    const lvl = room((rows) => {
      rows[9]![2] = '.';
      rows[9 - heightRows]![2] = 'P';
      rows[10 - heightRows]![2] = '#';
      rows[10 - heightRows]![3] = '#';
    });
    const sim = started(lvl);
    // Step off the perch to the right, then let go.
    for (let n = 0; n < 200 && sim.player.grounded; n++) step(sim, input({ right: true }));
    run(sim, 3, NO_INPUT);
    return { sim, landTick: -1 };
  }

  it('finds the landing tick for the buffer tests', () => {
    const { sim } = dropFrom(4);
    let n = 0;
    while (!sim.player.grounded && n < 200) {
      step(sim, NO_INPUT);
      n++;
    }
    expect(sim.player.grounded).toBe(true);
    expect(sim.player.y).toBe(FLOOR_Y);
  });

  for (let early = 1; early <= JUMP.bufferTicks + 1; early++) {
    // The jump can fire on the tick after landing; a press is kept for bufferTicks ticks.
    const allowed = early <= JUMP.bufferTicks;
    it(`a press ${early} tick(s) before the first possible jump ${allowed ? 'is buffered' : 'is dropped'}`, () => {
      // Dry run to find the landing frame.
      const dry = dropFrom(4).sim;
      let n = 0;
      while (!dry.player.grounded && n < 200) {
        step(dry, NO_INPUT);
        n++;
      }
      const firstJumpFrame = dry.frame + 1;
      const { sim } = dropFrom(4);
      let jumped = false;
      while (sim.frame < firstJumpFrame + 2) {
        const pressNow = sim.frame + 1 === firstJumpFrame - early;
        const ev = step(sim, input({ jump: pressNow }));
        if (ev.some((e) => e.type === 'jump')) jumped = true;
      }
      expect(jumped).toBe(allowed);
    });
  }
});

describe('collision', () => {
  it('stops flush against a wall and cannot pass it', () => {
    const sim = started(
      room((rows) => {
        rows[9]![10] = '#';
        rows[8]![10] = '#';
        rows[7]![10] = '#';
        rows[6]![10] = '#';
        rows[5]![10] = '#';
      }),
    );
    run(sim, 200, input({ right: true }));
    expect(sim.player.x).toBe(10 * TILE - PLAYER.w);
    expect(sim.player.vx).toBe(0);
  });

  it('bonks its head on a low ceiling', () => {
    const sim = started(room((rows) => (rows[7]![2] = '#')));
    step(sim, input({ jump: true }));
    let minY = sim.player.y;
    for (let n = 0; n < 60; n++) {
      step(sim, input({ jump: true }));
      minY = Math.min(minY, sim.player.y);
    }
    expect(minY).toBe(8 * TILE);
    expect(sim.player.grounded).toBe(true);
  });
});

describe('hazards, scoring and the clear', () => {
  it('spikes kill, then the player respawns at the start', () => {
    const sim = started(room((rows) => (rows[9]![6] = '^')));
    let died = false;
    for (let n = 0; n < 200 && !died; n++) died = step(sim, input({ right: true })).some((e) => e.type === 'die');
    expect(died).toBe(true);
    expect(sim.mode).toBe('dying');
    expect(sim.deaths).toBe(1);
    run(sim, TIMING.dyingTicks, NO_INPUT);
    expect(sim.mode).toBe('playing');
    expect(sim.player.x).toBe(2 * TILE + (TILE - PLAYER.w) / 2);
  });

  it('falling into a pit kills', () => {
    const sim = started(
      room((rows) => {
        rows[10]![5] = rows[10]![6] = rows[11]![5] = rows[11]![6] = '.';
      }),
    );
    const causes: string[] = [];
    for (let n = 0; n < 300 && causes.length === 0; n++)
      for (const e of step(sim, input({ right: true }))) if (e.type === 'die') causes.push(e.cause);
    expect(causes).toEqual(['pit']);
  });

  it('a spark scores once and reaching the lantern clears with a time bonus', () => {
    const sim = started(room());
    let sparks = 0;
    let clear = 0;
    for (let n = 0; n < 1000 && sim.mode === 'playing'; n++)
      for (const e of step(sim, input({ right: true }))) {
        if (e.type === 'spark') sparks++;
        if (e.type === 'clear') clear++;
      }
    expect(sparks).toBe(1);
    expect(clear).toBe(1);
    expect(sim.mode).toBe('clear');
    const expectedBonus = Math.floor((TIMING.parTicks - sim.clearTick!) / 6) * SCORE.bonusPer6Ticks;
    expect(sim.bonus).toBe(expectedBonus);
    expect(sim.score).toBe(SCORE.spark + expectedBonus);
  });

  it('pause freezes the game, resume continues, restart resets', () => {
    const sim = started(room());
    run(sim, 20, input({ right: true }));
    step(sim, input({ pause: true }));
    expect(sim.mode).toBe('paused');
    const frozen = JSON.stringify(snapshot(sim).player);
    const tick = sim.tick;
    run(sim, 60, input({ right: true }));
    expect(sim.tick).toBe(tick);
    expect(JSON.stringify(snapshot(sim).player)).toBe(frozen);
    step(sim, input({ pause: true }));
    step(sim, NO_INPUT);
    expect(sim.mode).toBe('playing');
    run(sim, 300, input({ right: true }));
    expect(sim.score).toBeGreaterThan(0);
    step(sim, input({ restart: true }));
    expect(sim.mode).toBe('playing');
    expect(sim.score).toBe(0);
    expect(sim.tick).toBe(0);
  });
});

describe('level 1 (the shipped level)', () => {
  const text = readFileSync(new URL('../../levels/level1.txt', import.meta.url), 'utf8');
  const level = parseLevel(text, 'level1');

  function autoplay(seed: number): { sim: Sim; hash: string } {
    const sim = createSim(level, seed);
    const bot = createAutoPlayer();
    step(sim, input({ start: true }));
    const trace: string[] = [];
    for (let n = 0; n < 60 * 60 && sim.mode !== 'clear'; n++) {
      const b = bot.decide(snapshot(sim));
      step(sim, input({ right: b.right, jump: b.jump }));
      trace.push(`${sim.player.x.toFixed(3)},${sim.player.y.toFixed(3)}`);
    }
    return { sim, hash: fnv1a(trace.join(';')) };
  }

  it('is beatable with ordinary inputs; a flawless run takes 10-60 s', () => {
    // A perfect bot run is ~13 s; first human plays with a few deaths land around 20-40 s.
    const { sim } = autoplay(1);
    expect(sim.mode).toBe('clear');
    expect(sim.deaths).toBe(0);
    expect(sim.clearTick!).toBeGreaterThan(10 * 60);
    expect(sim.clearTick!).toBeLessThan(60 * 60);
    expect(snapshot(sim).sparks.got).toBeGreaterThanOrEqual(8);
  });

  it('is deterministic: same inputs give the same trace; the seed only changes cosmetics', () => {
    const a = autoplay(1);
    const b = autoplay(1);
    const c = autoplay(99);
    expect(a.hash).toBe(b.hash);
    expect(c.hash).toBe(a.hash);
    expect(createSim(level, 1).sparkPhase).not.toEqual(createSim(level, 99).sparkPhase);
  });
});

describe('level parser', () => {
  const base = room().source.map((r) => r.split(''));
  const text = (rows: string[][]) => rows.map((r) => r.join('')).join('\n');
  const problems = (rows: string[][]) => {
    try {
      parseLevel(text(rows), 'bad');
      return [];
    } catch (e) {
      expect(e).toBeInstanceOf(LevelError);
      return (e as LevelError).problems;
    }
  };
  const copy = () => base.map((r) => [...r]);

  it('accepts the test room', () => expect(problems(copy())).toEqual([]));
  it('rejects a missing spawn', () => {
    const r = copy();
    r[9]![2] = '.';
    expect(problems(r).join()).toMatch(/exactly one spawn/);
  });
  it('rejects two goals', () => {
    const r = copy();
    r[9]![20] = 'G';
    expect(problems(r).join()).toMatch(/exactly one goal/);
  });
  it('rejects a floating spawn and floating spikes', () => {
    const r = copy();
    r[9]![2] = '.';
    r[5]![4] = 'P';
    r[5]![8] = '^';
    const p = problems(r).join();
    expect(p).toMatch(/spawn .* must stand on rock/);
    expect(p).toMatch(/spikes .* must sit on rock/);
  });
  it('rejects ragged rows and unknown characters', () => {
    const r = copy();
    r[3]!.push('.');
    r[4]![5] = 'x';
    const p = problems(r).join();
    expect(p).toMatch(/rectangular/);
    expect(p).toMatch(/unknown character 'x'/);
  });
});
