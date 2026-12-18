// Deterministic game simulation. No Phaser, no DOM, no clocks: the renderer feeds one Input per
// fixed 60 Hz tick and reads the state and events back. Logic tests drive exactly this code.

import { Cell, TILE, cellAt, type LevelData } from './level.ts';
import { mulberry32 } from './rng.ts';
import { JUMP, PLAYER, RUN, SCORE, TIMING } from './tuning.ts';

export type Mode = 'title' | 'playing' | 'paused' | 'dying' | 'clear';

/** Buttons held during one tick. Edges (presses) are derived inside the sim. */
export interface Input {
  left: boolean;
  right: boolean;
  jump: boolean;
  /** Start / confirm (Enter, a tap). Jump also starts from the title and clear screens. */
  start: boolean;
  pause: boolean;
  restart: boolean;
}

export const NO_INPUT: Input = Object.freeze({
  left: false,
  right: false,
  jump: false,
  start: false,
  pause: false,
  restart: false,
});

export type SimEvent =
  | { type: 'start' }
  | { type: 'jump'; x: number; y: number }
  | { type: 'land'; x: number; y: number }
  | { type: 'spark'; index: number; x: number; y: number }
  | { type: 'die'; cause: 'spikes' | 'pit'; x: number; y: number }
  | { type: 'respawn' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'restart' }
  | { type: 'clear'; score: number; bonus: number };

export interface Player {
  x: number; // top-left, px
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
  facing: 1 | -1;
  /** Ticks since the player last stood on rock (0 while grounded). */
  airTicks: number;
  /** Ticks since jump was last pressed and not yet used. */
  pressAge: number;
}

export interface Sim {
  readonly level: LevelData;
  readonly seed: number;
  mode: Mode;
  /** Game ticks since the run started (counts while playing and dying, not while paused). */
  tick: number;
  /** Total ticks stepped, in any mode. */
  frame: number;
  player: Player;
  collected: boolean[];
  score: number;
  bonus: number;
  deaths: number;
  clearTick: number | null;
  modeTimer: number;
  /** Seeded cosmetic phase per spark (the renderer uses it for flicker). */
  sparkPhase: number[];
  prev: Input;
  events: SimEvent[];
}

export function createSim(level: LevelData, seed = 1): Sim {
  const rnd = mulberry32(seed);
  const sim: Sim = {
    level,
    seed,
    mode: 'title',
    tick: 0,
    frame: 0,
    player: spawnPlayer(level),
    collected: level.sparks.map(() => false),
    score: 0,
    bonus: 0,
    deaths: 0,
    clearTick: null,
    modeTimer: 0,
    sparkPhase: level.sparks.map(() => Math.floor(rnd() * 60)),
    prev: { ...NO_INPUT },
    events: [],
  };
  return sim;
}

function spawnPlayer(level: LevelData): Player {
  return {
    x: level.spawn.col * TILE + (TILE - PLAYER.w) / 2,
    y: (level.spawn.row + 1) * TILE - PLAYER.h,
    vx: 0,
    vy: 0,
    grounded: true,
    facing: 1,
    airTicks: 0,
    pressAge: NEVER,
  };
}

function resetRun(sim: Sim): void {
  sim.player = spawnPlayer(sim.level);
  sim.collected = sim.level.sparks.map(() => false);
  sim.score = 0;
  sim.bonus = 0;
  sim.deaths = 0;
  sim.tick = 0;
  sim.clearTick = null;
  sim.modeTimer = 0;
  sim.mode = 'playing';
}

/** Pause from outside the input stream (tab hidden, window blur). No-op unless playing. */
export function requestPause(sim: Sim): void {
  if (sim.mode === 'playing' || sim.mode === 'dying') {
    sim.mode = 'paused';
    sim.events.push({ type: 'pause' });
  }
}

/** Advance one tick. Returns the events produced this tick (also left on sim.events). */
export function step(sim: Sim, input: Input): SimEvent[] {
  sim.events = [];
  const pressed = (k: keyof Input) => input[k] && !sim.prev[k];
  const startPressed = pressed('start') || pressed('jump');
  sim.frame++;

  switch (sim.mode) {
    case 'title':
      if (startPressed) {
        resetRun(sim);
        sim.events.push({ type: 'start' });
      }
      break;
    case 'clear':
      sim.modeTimer++;
      if ((startPressed || pressed('restart')) && sim.modeTimer >= TIMING.clearInputDelayTicks) {
        resetRun(sim);
        sim.events.push({ type: 'restart' });
      }
      break;
    case 'paused':
      if (pressed('restart')) {
        resetRun(sim);
        sim.events.push({ type: 'restart' });
      } else if (pressed('pause') || pressed('start')) {
        sim.mode = sim.modeTimer > 0 ? 'dying' : 'playing';
        sim.events.push({ type: 'resume' });
      }
      break;
    case 'dying':
      if (pressed('pause')) {
        sim.mode = 'paused';
        sim.events.push({ type: 'pause' });
        break;
      }
      if (pressed('restart')) {
        resetRun(sim);
        sim.events.push({ type: 'restart' });
        break;
      }
      sim.tick++;
      sim.modeTimer--;
      if (sim.modeTimer <= 0) {
        sim.modeTimer = 0;
        sim.player = spawnPlayer(sim.level);
        sim.mode = 'playing';
        sim.events.push({ type: 'respawn' });
      }
      break;
    case 'playing':
      if (pressed('pause')) {
        sim.mode = 'paused';
        sim.events.push({ type: 'pause' });
        break;
      }
      if (pressed('restart')) {
        resetRun(sim);
        sim.events.push({ type: 'restart' });
        break;
      }
      sim.tick++;
      stepPlayer(sim, input, pressed('jump'));
      break;
  }
  sim.prev = { ...input };
  return sim.events;
}

const NEVER = 1_000_000;

function approach(v: number, target: number, amount: number): number {
  return v < target ? Math.min(v + amount, target) : Math.max(v - amount, target);
}

function solidAt(level: LevelData, px: number, py: number): boolean {
  return cellAt(level, Math.floor(px / TILE), Math.floor(py / TILE)) === Cell.Rock;
}

const EPS = 1e-6;

function stepPlayer(sim: Sim, input: Input, jumpPressed: boolean): void {
  const p = sim.player;
  const level = sim.level;

  // Horizontal
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (dir !== 0) p.facing = dir > 0 ? 1 : -1;
  const accel = p.grounded ? (dir !== 0 ? RUN.groundAccel : RUN.groundDecel) : RUN.airAccel;
  p.vx = approach(p.vx, dir * RUN.maxSpeed, accel);

  // Jump. Coyote time: allowed up to coyoteTicks ticks after leaving the ground. Buffer: a press
  // is remembered for bufferTicks ticks and fires on the first tick a jump is allowed.
  p.airTicks = p.grounded ? 0 : Math.min(NEVER, p.airTicks + 1);
  p.pressAge = jumpPressed ? 0 : Math.min(NEVER, p.pressAge + 1);
  if (p.pressAge <= JUMP.bufferTicks && p.airTicks <= JUMP.coyoteTicks) {
    p.vy = JUMP.velocity;
    p.grounded = false;
    p.airTicks = NEVER;
    p.pressAge = NEVER;
    sim.events.push({ type: 'jump', x: p.x, y: p.y });
  }
  // Variable height: let go early and the rise is cut short.
  if (!input.jump && p.vy < JUMP.cutVelocity) p.vy = JUMP.cutVelocity;
  p.vy += p.vy < 0 && input.jump ? JUMP.gravityHeld : JUMP.gravity;
  if (p.vy > JUMP.maxFall) p.vy = JUMP.maxFall;

  // Move X, resolve against rock
  p.x += p.vx;
  const top = p.y;
  const bottom = p.y + PLAYER.h - EPS;
  if (p.vx > 0) {
    const right = p.x + PLAYER.w - EPS;
    if (solidAt(level, right, top) || solidAt(level, right, bottom) || solidAt(level, right, top + PLAYER.h / 2)) {
      p.x = Math.floor(right / TILE) * TILE - PLAYER.w;
      p.vx = 0;
    }
  } else if (p.vx < 0) {
    const left = p.x;
    if (solidAt(level, left, top) || solidAt(level, left, bottom) || solidAt(level, left, top + PLAYER.h / 2)) {
      p.x = (Math.floor(left / TILE) + 1) * TILE;
      p.vx = 0;
    }
  }

  // Move Y, resolve against rock
  const wasGrounded = p.grounded;
  p.y += p.vy;
  const l = p.x;
  const r = p.x + PLAYER.w - EPS;
  p.grounded = false;
  if (p.vy > 0) {
    const feet = p.y + PLAYER.h - EPS;
    if (solidAt(level, l, feet) || solidAt(level, r, feet)) {
      p.y = Math.floor(feet / TILE) * TILE - PLAYER.h;
      p.vy = 0;
      p.grounded = true;
    }
  } else if (p.vy < 0) {
    if (solidAt(level, l, p.y) || solidAt(level, r, p.y)) {
      p.y = (Math.floor(p.y / TILE) + 1) * TILE;
      p.vy = 0;
    }
  }
  if (p.grounded && !wasGrounded) sim.events.push({ type: 'land', x: p.x, y: p.y });

  // Hazards
  const box = { l: p.x, r: p.x + PLAYER.w, t: p.y, b: p.y + PLAYER.h };
  const c0 = Math.floor(box.l / TILE);
  const c1 = Math.floor((box.r - EPS) / TILE);
  const r0 = Math.floor(box.t / TILE);
  const r1 = Math.floor((box.b - EPS) / TILE);
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      if (cellAt(level, col, row) !== Cell.Spikes) continue;
      // Spike hitbox: the lower half of the cell, inset 2 px each side.
      const sl = col * TILE + 2;
      const sr = col * TILE + TILE - 2;
      const st = row * TILE + 8;
      const sb = row * TILE + TILE;
      if (box.l < sr && box.r > sl && box.t < sb && box.b > st) return die(sim, 'spikes');
    }
  }
  if (p.y > level.rows * TILE + 24) return die(sim, 'pit');

  // Sparks
  level.sparks.forEach((s, i) => {
    if (sim.collected[i]) return;
    const sl = s.col * TILE + 3;
    const st = s.row * TILE + 3;
    if (box.l < sl + 10 && box.r > sl && box.t < st + 10 && box.b > st) {
      sim.collected[i] = true;
      sim.score += SCORE.spark;
      sim.events.push({ type: 'spark', index: i, x: s.col * TILE + 8, y: s.row * TILE + 8 });
    }
  });

  // Goal
  const g = level.goal;
  const gl = g.col * TILE + 2;
  const gt = g.row * TILE;
  if (box.l < gl + 12 && box.r > gl && box.t < gt + TILE && box.b > gt) {
    sim.bonus = Math.max(0, Math.floor((TIMING.parTicks - sim.tick) / 6)) * SCORE.bonusPer6Ticks;
    sim.score += sim.bonus;
    sim.clearTick = sim.tick;
    sim.mode = 'clear';
    sim.modeTimer = 0;
    p.vx = 0;
    sim.events.push({ type: 'clear', score: sim.score, bonus: sim.bonus });
  }
}

function die(sim: Sim, cause: 'spikes' | 'pit'): void {
  const p = sim.player;
  sim.deaths++;
  sim.mode = 'dying';
  sim.modeTimer = TIMING.dyingTicks;
  sim.events.push({ type: 'die', cause, x: p.x + PLAYER.w / 2, y: Math.min(p.y, sim.level.rows * TILE) + PLAYER.h / 2 });
  p.vx = 0;
  p.vy = 0;
}

/** Plain, JSON-safe snapshot for observation (tests, the read-only window hook, HUD). */
export interface Snapshot {
  mode: Mode;
  tick: number;
  frame: number;
  seed: number;
  player: { x: number; y: number; vx: number; vy: number; grounded: boolean; facing: 1 | -1 };
  score: number;
  bonus: number;
  deaths: number;
  sparks: { got: number; total: number; collected: number[] };
  clearTick: number | null;
  level: { id: string; name: string; cols: number; rows: number; tile: number; spawn: { col: number; row: number }; goal: { col: number; row: number }; map: string[] };
}

export function snapshot(sim: Sim): Snapshot {
  const p = sim.player;
  const collected: number[] = [];
  sim.collected.forEach((c, i) => {
    if (c) collected.push(i);
  });
  return {
    mode: sim.mode,
    tick: sim.tick,
    frame: sim.frame,
    seed: sim.seed,
    player: { x: p.x, y: p.y, vx: p.vx, vy: p.vy, grounded: p.grounded, facing: p.facing },
    score: sim.score,
    bonus: sim.bonus,
    deaths: sim.deaths,
    sparks: { got: collected.length, total: sim.collected.length, collected },
    clearTick: sim.clearTick,
    level: {
      id: sim.level.id,
      name: sim.level.name,
      cols: sim.level.cols,
      rows: sim.level.rows,
      tile: TILE,
      spawn: { ...sim.level.spawn },
      goal: { ...sim.level.goal },
      map: [...sim.level.source],
    },
  };
}
