// An automated player that reads only the observable run state (the same fields the browser
// exposes through window.__GAME_STATE__). It proves the game is winnable with ordinary inputs
// and drives the balance numbers; it is a decent player, not a perfect one.
//
// `createBot` is self-contained (no outer references) on purpose: the logic tests and the
// balance tool call it against the sim, and the browser tests inject its source into the page so
// it decides on every poll while the keys still go through Playwright's real keyboard.

export interface BotView {
  phase: string;
  tick: number;
  tiles: string[];
  room: number;
  player: { x: number; y: number; r: number; hp: number; dashCd: number; dashT: number; iframes: number };
  stats: { maxHp: number; range: number };
  enemies: { x: number; y: number; r: number; type: string; state: string; t: number; dx: number; dy: number; boss: boolean; hp: number }[];
  spores: { x: number; y: number; vx: number; vy: number; r: number }[];
  pickups: { kind: string; x: number; y: number }[];
  floor: { rooms: { index: number; kind: string; doors: Partial<Record<'n' | 's' | 'w' | 'e', number>> }[]; shrine: number; exit: number };
  roomStates: { visited: boolean; cleared: boolean; altarUsed: boolean }[];
  offer: string[] | null;
  tutorial: string;
}

export interface BotOutput {
  x: number;
  y: number;
  fire: boolean;
  dash: boolean;
  /** Index of the upgrade to take while a choice is open. */
  choose: number | null;
}

export function createBot(opts: { explore?: boolean; skill?: number } = {}) {
  const TILE = 16;
  const COLS = 29;
  const ROWS = 15;
  const explore = opts.explore !== false;
  /** 1 = full skill; lower values react later to spores (a rough "worse player"). */
  const skill = opts.skill ?? 1;
  const PRIORITY = [
    'heartwood', 'quick-hands', 'split-thorn', 'sap-heart', 'orbit-leaf', 'needlepoint', 'ricochet', 'rot-tip',
    'second-bloom', 'long-reach', 'seeking-seeds', 'leech-sap', 'swift-roots', 'thorn-coat', 'bramble-dash', 'amber-sense',
  ];
  let stuckTicks = 0;
  let idleFight = 0;
  let lastFoeHp = 0;
  let lastRoom = -1;
  let lastX = 0;
  let lastY = 0;
  let jitter = 0;
  let jx = 0;
  let jy = 0;

  const solid = (tiles: string[], c: number, r: number) => r < 0 || r >= ROWS || c < 0 || c >= COLS || tiles[r]![c] === '#';

  /** Next cell (centre) on a shortest tile path from (px,py) to any goal cell. */
  function pathStep(tiles: string[], px: number, py: number, goal: (c: number, r: number) => boolean): [number, number] | null {
    const sc = Math.floor(px / TILE);
    const sr = Math.floor(py / TILE);
    if (goal(sc, sr)) return null;
    const prev = new Int32Array(COLS * ROWS).fill(-2);
    const q = [sr * COLS + sc];
    prev[q[0]!] = -1;
    for (let h = 0; h < q.length; h++) {
      const i = q[h]!;
      const c = i % COLS;
      const r = (i - c) / COLS;
      if (goal(c, r)) {
        let j = i;
        while (prev[j]! >= 0 && prev[j] !== q[0]) j = prev[j]!;
        const nc = j % COLS;
        return [nc * TILE + TILE / 2, ((j - nc) / COLS) * TILE + TILE / 2];
      }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = c + dx!;
        const nr = r + dy!;
        if (solid(tiles, nc, nr)) continue;
        const j = nr * COLS + nc;
        if (prev[j] !== -2) continue;
        prev[j] = i;
        q.push(j);
      }
    }
    return null;
  }

  /** The room to head for next, by breadth-first search over doors. */
  function nextRoomSide(s: BotView): string | null {
    const rooms = s.floor.rooms;
    const want = (i: number) => {
      const st = s.roomStates[i]!;
      const unvisited = s.roomStates.some((x, j) => !x.visited && j !== s.floor.exit);
      if (explore && !st.visited && i !== s.floor.exit) return true;
      if (i === s.floor.shrine && !st.altarUsed) return true;
      if (i === s.floor.exit && (!explore || !unvisited) && (s.roomStates[s.floor.shrine]!.altarUsed || !explore)) return true;
      return false;
    };
    const prev = new Map<number, [number, string]>();
    const q = [s.room];
    prev.set(s.room, [-1, '']);
    for (let h = 0; h < q.length; h++) {
      const i = q[h]!;
      if (i !== s.room && want(i)) {
        let j = i;
        let side = '';
        while (prev.get(j)![0] !== s.room) j = prev.get(j)![0];
        side = prev.get(j)![1];
        return side;
      }
      for (const [side, n] of Object.entries(rooms[i]!.doors)) {
        if (n === undefined || prev.has(n)) continue;
        prev.set(n, [i, side]);
        q.push(n);
      }
    }
    return null;
  }

  /** Reaction time in ticks: a lower skill keeps acting on what it saw a while ago. */
  const delay = Math.round((1 - skill) * 30);
  let held: BotOutput | null = null;
  let heldAt = -1;

  let cacheTick = -1;
  let cache: BotOutput | null = null;

  /** One decision per game tick: the browser polls far more often than the game ticks, and the
   * bot's memory (stuck and stall counters) must count ticks, not polls. */
  function decide(s: BotView): BotOutput {
    if (s.phase === 'play' && cache && s.tick === cacheTick) return cache;
    cache = decideTick(s);
    cacheTick = s.tick;
    return cache;
  }

  function decideTick(s: BotView): BotOutput {
    if (delay > 0 && s.phase === 'play' && (s.enemies.length > 0 || s.spores.length > 0) && held && s.tick - heldAt < delay && s.tick >= heldAt) return { ...held, dash: false };
    const d = think(s);
    held = d;
    heldAt = s.tick;
    return d;
  }

  function think(s: BotView): BotOutput {
    const out: BotOutput = { x: 0, y: 0, fire: false, dash: false, choose: null };
    if (s.phase === 'choice' && s.offer) {
      let best = 0;
      let bestRank = 999;
      s.offer.forEach((id, i) => {
        let rank = PRIORITY.indexOf(id);
        if (rank < 0) rank = 50;
        if (id === 'sap-heart' && s.player.hp <= 2) rank = -1;
        if (rank < bestRank) (bestRank = rank), (best = i);
      });
      out.choose = best;
      return out;
    }
    if (s.phase !== 'play') return out;
    const p = s.player;
    const st = s.roomStates[s.room]!;
    const node = s.floor.rooms[s.room]!;
    let vx = 0;
    let vy = 0;
    const awake = s.enemies.filter((e) => e.state !== 'sprout' && e.state !== 'swell' && e.hp > 0);
    const threats = s.enemies.filter((e) => e.hp > 0 || e.state === 'swell');
    let danger = 0;

    if (threats.length > 0 || s.spores.length > 0) {
      out.fire = awake.length > 0;
      // Keep a working distance from the nearest foe.
      let near: (typeof awake)[number] | null = null;
      let nd = Infinity;
      for (const e of awake) {
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < nd) (nd = d), (near = e);
      }
      const clear = (ax: number, ay: number, bx: number, by: number) => {
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const n = Math.ceil(len / 2);
        const ox = (-(by - ay) / len) * 3;
        const oy = ((bx - ax) / len) * 3;
        for (let i = 1; i < n; i++)
          for (const k of [-1, 0, 1]) {
            const x = ax + ((bx - ax) * i) / n + ox * k;
            const y = ay + ((by - ay) * i) / n + oy * k;
            if (solid(s.tiles, Math.floor(x / TILE), Math.floor(y / TILE))) return false;
          }
        return true;
      };
      // Count ticks spent in a fight without hurting anything; then press in close.
      const hpNow = awake.reduce((a, e) => a + e.hp, 0);
      if (hpNow < lastFoeHp || s.room !== lastRoom) idleFight = 0;
      else idleFight++;
      lastFoeHp = hpNow;
      lastRoom = s.room;
      if (near && (idleFight > 240 || !clear(p.x, p.y, near.x, near.y))) {
        // No line of sight: walk around the rock toward the target.
        const tc = Math.floor(near.x / TILE);
        const tr = Math.floor(near.y / TILE);
        const stepTo = pathStep(s.tiles, p.x, p.y, (c, r) => Math.abs(c - tc) + Math.abs(r - tr) <= 1);
        if (stepTo) {
          const d = Math.hypot(stepTo[0] - p.x, stepTo[1] - p.y) || 1;
          vx += ((stepTo[0] - p.x) / d) * 1.4;
          vy += ((stepTo[1] - p.y) / d) * 1.4;
        }
      } else if (near) {
        const want = near.boss ? 110 : near.type === 'spitter' ? 90 : 80;
        const ux = (near.x - p.x) / nd;
        const uy = (near.y - p.y) / nd;
        if (nd > want + 25) (vx += ux * 0.8), (vy += uy * 0.8);
        else if (nd < want - 15) (vx -= ux * 1.2), (vy -= uy * 1.2);
        else (vx += -uy * 0.5), (vy += ux * 0.5); // circle-strafe
      }
      for (const e of threats) {
        const d = Math.max(1, Math.hypot(e.x - p.x, e.y - p.y));
        const reach = (e.boss ? 70 : 46) + e.r;
        if (d < reach) {
          const w = ((reach - d) / reach) ** 2 * 4;
          vx -= ((e.x - p.x) / d) * w;
          vy -= ((e.y - p.y) / d) * w;
          if (d < e.r + p.r + 6 && e.state !== 'swell') danger = Math.max(danger, 2);
        }
        // Get out of a charge line.
        if (e.state === 'windup' || e.state === 'charge' || e.state === 'bosscharge') {
          const ax = e.dx;
          const ay = e.dy;
          const rx = p.x - e.x;
          const ry = p.y - e.y;
          const along = rx * ax + ry * ay;
          const perp = rx * -ay + ry * ax;
          if (along > -10 && along < 220 && Math.abs(perp) < e.r + p.r + 14) {
            const sgn = perp >= 0 ? 1 : -1;
            vx += -ay * sgn * 3;
            vy += ax * sgn * 3;
            if (e.state !== 'windup' && along < 70) danger = Math.max(danger, 2);
          }
        }
        if (e.state === 'swell' && d < 50) (vx -= ((e.x - p.x) / d) * 2), (vy -= ((e.y - p.y) / d) * 2);
      }
      // Spores: closest approach in the next ~40 ticks if we stood still.
      const horizon = 40 * skill;
      for (const sp of s.spores) {
        const rx = sp.x - p.x;
        const ry = sp.y - p.y;
        const vv = sp.vx * sp.vx + sp.vy * sp.vy || 1;
        const t = Math.max(0, Math.min(horizon, -(rx * sp.vx + ry * sp.vy) / vv));
        const cx = rx + sp.vx * t;
        const cy = ry + sp.vy * t;
        const dmin = Math.hypot(cx, cy);
        const lim = sp.r + p.r + 7;
        if (dmin < lim) {
          const w = ((lim - dmin) / lim) * 3.2 / (1 + t / 12);
          const l = dmin || 1;
          const nx = dmin > 0.01 ? -cx / l : -sp.vy / Math.sqrt(vv);
          const ny = dmin > 0.01 ? -cy / l : sp.vx / Math.sqrt(vv);
          vx += nx * w;
          vy += ny * w;
          if (t < 7 && dmin < sp.r + p.r) danger = Math.max(danger, 1);
        }
      }
      // Walls and corners: drift back toward open floor.
      const c = Math.floor(p.x / TILE);
      const r = Math.floor(p.y / TILE);
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          if (!solid(s.tiles, c + dx, r + dy)) continue;
          const wx = (c + dx) * TILE + TILE / 2 - p.x;
          const wy = (r + dy) * TILE + TILE / 2 - p.y;
          const d = Math.max(1, Math.hypot(wx, wy));
          if (d < 30) (vx -= (wx / d) * ((30 - d) / 30) * 1.2), (vy -= (wy / d) * ((30 - d) / 30) * 1.2);
        }
      const mx = (COLS * TILE) / 2 - p.x;
      const my = (ROWS * TILE) / 2 - p.y;
      const md = Math.hypot(mx, my) || 1;
      vx += (mx / md) * 0.25;
      vy += (my / md) * 0.25;
    } else if (s.pickups.some((k) => k.kind === 'amber' || p.hp < s.stats.maxHp)) {
      // Pickups fly to us once a room is clear; wait for them.
    } else {
      let target: [number, number] | null = null;
      const cx = Math.floor(COLS / 2);
      const cy = Math.floor(ROWS / 2);
      const centre = (cc: number, rr: number) => cc === cx && rr === cy;
      const allSeen = !s.roomStates.some((x) => !x.visited);
      const shrineDone = s.roomStates[s.floor.shrine]!.altarUsed;
      if (node.kind === 'shrine' && !st.altarUsed) target = pathStep(s.tiles, p.x, p.y, centre) ?? [cx * TILE + 8, cy * TILE + 8];
      else if (node.kind === 'exit' && st.cleared && (!explore || (allSeen && shrineDone))) target = pathStep(s.tiles, p.x, p.y, centre) ?? [cx * TILE + 8, cy * TILE + 8];
      else if (st.cleared) {
        const side = nextRoomSide(s);
        if (side) {
          const isDoor = (cc: number, rr: number) =>
            (side === 'w' && cc === 0) || (side === 'e' && cc === COLS - 1) || (side === 'n' && rr === 0) || (side === 's' && rr === ROWS - 1);
          const stepTo = pathStep(s.tiles, p.x, p.y, isDoor);
          if (stepTo) target = stepTo;
          else {
            const o = { w: [-1, 0], e: [1, 0], n: [0, -1], s: [0, 1] }[side as 'w']!;
            target = [p.x + o[0]! * 20, p.y + o[1]! * 20];
          }
        }
      }
      if (!st.cleared && !target) target = [cx * TILE + 8 + 64, cy * TILE + 8]; // tutorial: take a few steps
      if (target) {
        vx = target[0] - p.x;
        vy = target[1] - p.y;
      }
    }

    // Unstick: if we wanted to move but did not for a while, wiggle.
    const moved = Math.hypot(p.x - lastX, p.y - lastY);
    lastX = p.x;
    lastY = p.y;
    if (Math.hypot(vx, vy) > 0.3 && moved < 0.05) stuckTicks++;
    else stuckTicks = 0;
    if (stuckTicks > 40 && jitter <= 0) {
      jitter = 24;
      const a = ((s.tick * 2654435761) >>> 0) / 4294967296 * Math.PI * 2;
      jx = Math.cos(a);
      jy = Math.sin(a);
      stuckTicks = 0;
    }
    if (jitter > 0) {
      jitter--;
      vx = jx;
      vy = jy;
    }

    // Quantise to 8 directions (what a keyboard can press).
    const mag = Math.hypot(vx, vy);
    if (mag > 0.15) {
      const a = Math.round(Math.atan2(vy, vx) / (Math.PI / 4)) * (Math.PI / 4);
      out.x = Math.round(Math.cos(a));
      out.y = Math.round(Math.sin(a));
    }
    if (danger > 0 && p.dashCd <= 0 && p.iframes <= 0 && (out.x !== 0 || out.y !== 0)) out.dash = true;
    return out;
  }

  return { decide };
}

export type Bot = ReturnType<typeof createBot>;
