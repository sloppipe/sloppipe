// The game itself: a fixed-step, deterministic simulation with no engine or DOM imports.
// The renderer reads this state and feeds one Input per tick; it never changes the state.

import { armDistance, onGround, solids, type Island } from './island.ts';
import { ARM_HALF, DT, FALL_TICKS, GRAVITY, INPUT_STEPS, PICKUP_RADIUS, ROVER, TICK_HZ, ZAP_TICKS } from './tuning.ts';

export interface Input {
  /** -1 (reverse) .. 1 (forward). */
  throttle: number;
  /** -1 (left) .. 1 (right). */
  steer: number;
  /** Held flags; the sim derives presses (edges) itself. */
  start: boolean;
  pause: boolean;
  restart: boolean;
}

export const IDLE: Input = Object.freeze({ throttle: 0, steer: 0, start: false, pause: false, restart: false });

export type Mode = 'title' | 'playing' | 'paused' | 'finished';
export type RoverStatus = 'drive' | 'falling' | 'zapped';
export type GameEvent = 'start' | 'collect' | 'bump' | 'fall' | 'splash' | 'zap' | 'respawn' | 'finish' | 'pause' | 'resume' | 'restart';

export interface Rover {
  x: number;
  y: number;
  z: number;
  /** 0 faces +z; forward = (sin h, cos h). */
  heading: number;
  speed: number;
  vy: number;
  status: RoverStatus;
  statusTicks: number;
}

export interface Finish {
  ticks: number;
  seconds: number;
  rank: string;
  resets: number;
  best: boolean;
}

export interface State {
  mode: Mode;
  /** Sim ticks since boot (title and pauses included). */
  tick: number;
  /** Ticks of the current run: the race timer. Frozen while paused and after the finish. */
  runTicks: number;
  attempt: number;
  rover: Rover;
  collected: boolean[];
  got: number;
  total: number;
  /** Respawns this run (falls + zaps). */
  resets: number;
  falls: number;
  zaps: number;
  bumps: number;
  finish: Finish | null;
  /** Best finish this session, in ticks. */
  best: number | null;
  /** Events raised during the last tick (sound and effects hooks). */
  events: GameEvent[];
  /** Running count of every event since boot. */
  counts: Partial<Record<GameEvent, number>>;
  prev: { start: boolean; pause: boolean; restart: boolean };
}

const q = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * INPUT_STEPS) / INPUT_STEPS;

/** Normalise an input: clamp and quantise analog values so replays are exact. */
export function cleanInput(i: Partial<Input>): Input {
  return { throttle: q(i.throttle ?? 0), steer: q(i.steer ?? 0), start: !!i.start, pause: !!i.pause, restart: !!i.restart };
}

function spawnRover(island: Island): Rover {
  const [x, z, heading] = island.spawn;
  return { x, y: 0, z, heading, speed: 0, vy: 0, status: 'drive', statusTicks: 0 };
}

export function createState(island: Island): State {
  return {
    mode: 'title',
    tick: 0,
    runTicks: 0,
    attempt: 0,
    rover: spawnRover(island),
    collected: island.sprockets.map(() => false),
    got: 0,
    total: island.sprockets.length,
    resets: 0,
    falls: 0,
    zaps: 0,
    bumps: 0,
    finish: null,
    best: null,
    events: [],
    counts: {},
    prev: { start: false, pause: false, restart: false },
  };
}

export function rankFor(island: Island, seconds: number): string {
  for (const [letter, max] of island.rank) if (seconds <= max) return letter;
  return 'C';
}

export function forward(heading: number): [number, number] {
  return [Math.sin(heading), Math.cos(heading)];
}

function emit(s: State, e: GameEvent): void {
  s.events.push(e);
  s.counts[e] = (s.counts[e] ?? 0) + 1;
}

function newRun(s: State, island: Island): void {
  s.mode = 'playing';
  s.runTicks = 0;
  s.attempt += 1;
  s.rover = spawnRover(island);
  s.collected = island.sprockets.map(() => false);
  s.got = 0;
  s.resets = 0;
  s.falls = 0;
  s.zaps = 0;
  s.bumps = 0;
  s.finish = null;
}

function drive(s: State, island: Island, input: Input): void {
  const r = s.rover;
  const t = input.throttle;
  if (t !== 0) {
    const opposing = r.speed !== 0 && Math.sign(t) !== Math.sign(r.speed);
    r.speed += t * (opposing ? ROVER.brake : ROVER.accel) * DT;
  } else {
    const d = Math.min(Math.abs(r.speed), ROVER.drag * DT);
    r.speed -= Math.sign(r.speed) * d;
  }
  r.speed = Math.max(-ROVER.maxReverse, Math.min(ROVER.maxSpeed, r.speed));
  // Steering right turns clockwise seen from above (heading decreases). Turning in place is slower,
  // and reversing steers like a car (the nose swings the other way).
  const share = Math.max(ROVER.pivotShare, Math.min(1, Math.abs(r.speed) / 3));
  const dir = r.speed < -0.2 ? -1 : 1;
  r.heading -= input.steer * ROVER.turnRate * share * dir * DT;
  r.heading = Math.atan2(Math.sin(r.heading), Math.cos(r.heading));
  const [fx, fz] = forward(r.heading);
  r.x += fx * r.speed * DT;
  r.z += fz * r.speed * DT;
  // Rocks and pylons push the rover out and cost speed (one bump per contact).
  let hit = false;
  for (const [cx, cz, cr] of solids(island)) {
    const dx = r.x - cx;
    const dz = r.z - cz;
    const d = Math.hypot(dx, dz);
    const min = cr + ROVER.radius;
    if (d < min) {
      const nx = d > 1e-9 ? dx / d : 0;
      const nz = d > 1e-9 ? dz / d : 1;
      r.x = cx + nx * min;
      r.z = cz + nz * min;
      hit = true;
    }
  }
  if (hit) {
    if (r.statusTicks === 0) {
      s.bumps += 1;
      emit(s, 'bump');
    }
    r.speed *= ROVER.bumpKeep;
    r.statusTicks = 8; // contact cooldown so grinding along a rock is one bump
  } else if (r.statusTicks > 0) r.statusTicks -= 1;
  // Off the edge?
  if (!onGround(island, r.x, r.z)) {
    r.status = 'falling';
    r.statusTicks = 0;
    r.vy = 0;
    s.falls += 1;
    emit(s, 'fall');
    return;
  }
  for (const zp of island.zappers) {
    if (armDistance(zp, s.runTicks, TICK_HZ, r.x, r.z) < ROVER.radius + ARM_HALF) {
      r.status = 'zapped';
      r.statusTicks = 0;
      r.speed = 0;
      s.zaps += 1;
      emit(s, 'zap');
      return;
    }
  }
  island.sprockets.forEach(([x, z], i) => {
    if (!s.collected[i] && Math.hypot(r.x - x, r.z - z) <= PICKUP_RADIUS) {
      s.collected[i] = true;
      s.got += 1;
      emit(s, 'collect');
    }
  });
  if (s.got === s.total) {
    const seconds = Math.round((s.runTicks / TICK_HZ) * 100) / 100;
    const best = s.best === null || s.runTicks < s.best;
    if (best) s.best = s.runTicks;
    s.finish = { ticks: s.runTicks, seconds, rank: rankFor(island, seconds), resets: s.resets, best };
    s.mode = 'finished';
    r.speed = 0;
    emit(s, 'finish');
  }
}

function respawn(s: State, island: Island): void {
  s.rover = spawnRover(island);
  s.resets += 1;
  emit(s, 'respawn');
}

/** Advance one tick. Mutates and returns `s`. */
export function step(s: State, island: Island, raw: Partial<Input>): State {
  const input = cleanInput(raw);
  const pressed = {
    start: input.start && !s.prev.start,
    pause: input.pause && !s.prev.pause,
    restart: input.restart && !s.prev.restart,
  };
  s.prev = { start: input.start, pause: input.pause, restart: input.restart };
  s.events = [];
  s.tick += 1;
  switch (s.mode) {
    case 'title':
    case 'finished':
      if (pressed.start || pressed.restart) {
        newRun(s, island);
        emit(s, 'start');
      }
      return s;
    case 'paused':
      if (pressed.pause || pressed.start) {
        s.mode = 'playing';
        emit(s, 'resume');
      } else if (pressed.restart) {
        newRun(s, island);
        emit(s, 'restart');
      }
      return s;
    case 'playing':
      break;
  }
  if (pressed.pause) {
    s.mode = 'paused';
    emit(s, 'pause');
    return s;
  }
  if (pressed.restart) {
    newRun(s, island);
    emit(s, 'restart');
    return s;
  }
  s.runTicks += 1;
  const r = s.rover;
  if (r.status === 'drive') drive(s, island, input);
  else if (r.status === 'falling') {
    r.statusTicks += 1;
    r.vy -= GRAVITY * DT;
    r.y += r.vy * DT;
    r.speed *= 0.96;
    const [fx, fz] = forward(r.heading);
    r.x += fx * r.speed * DT;
    r.z += fz * r.speed * DT;
    if (r.y < -2 && r.y - r.vy * DT >= -2) emit(s, 'splash');
    if (r.statusTicks >= FALL_TICKS) respawn(s, island);
  } else {
    r.statusTicks += 1;
    if (r.statusTicks >= ZAP_TICKS) respawn(s, island);
  }
  return s;
}

/** Seconds on the race clock. */
export function clockSeconds(s: State): number {
  return s.runTicks / TICK_HZ;
}
