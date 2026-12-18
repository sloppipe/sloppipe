// Test-only driver: pure pursuit along planned legs, deciding which controls a player would hold.
// It only reads state. `createAutopilot` must stay self-contained (no imports, no closures over
// module scope): the browser tests inject its source into the page so decisions run per frame.

export interface PilotView {
  mode: string;
  rover: { x: number; z: number; heading: number; speed: number; status: string };
  collected: boolean[];
  /** Browser only: measured frame rate. Few frames per second means coarse control, so drive slower. */
  view?: { fps: number };
}

export interface PilotLeg {
  sprocket: number;
  points: [number, number][];
  /** Per segment: near an edge, keep speed down. */
  slow?: boolean[];
}

export interface Controls {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export function createAutopilot(legs: PilotLeg[], opts: { lookahead?: number; deadband?: number; cautious?: number } = {}) {
  const look = opts.lookahead ?? 2.2;
  const dead = opts.deadband ?? 0.07;
  const careful = opts.cautious ?? 4;
  let lastSteer = 0;
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

  /** Point `look` metres ahead of the closest point on the polyline. */
  function target(pts: [number, number][], x: number, z: number): { at: [number, number]; off: number; seg: number; ahead: number } {
    let bestD = Infinity;
    let bestSeg = 0;
    let bestT = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i]!;
      const [bx, bz] = pts[i + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
      if (d < bestD - 1e-6) {
        bestD = d;
        bestSeg = i;
        bestT = t;
      }
    }
    let left = look;
    let seg = bestSeg;
    let t = bestT;
    while (seg < pts.length - 1) {
      const [ax, az] = pts[seg]!;
      const [bx, bz] = pts[seg + 1]!;
      const len = Math.hypot(bx - ax, bz - az);
      const remain = len * (1 - t);
      if (remain >= left) {
        const tt = t + left / (len || 1e-9);
        return { at: [ax + (bx - ax) * tt, az + (bz - az) * tt], off: bestD, seg: bestSeg, ahead: seg };
      }
      left -= remain;
      seg += 1;
      t = 0;
    }
    return { at: pts[pts.length - 1]!, off: bestD, seg: bestSeg, ahead: pts.length - 2 };
  }

  function decide(s: PilotView): Controls {
    const none = { up: false, down: false, left: false, right: false };
    if (s.mode !== 'playing' || s.rover.status !== 'drive') return none;
    const leg = legs.find((l) => !s.collected[l.sprocket]);
    if (!leg) return none;
    const r = s.rover;
    const { at, off, seg, ahead } = target(leg.points, r.x, r.z);
    const nearEdge = !!(leg.slow?.[seg] || leg.slow?.[ahead]);
    const [tx, tz] = at;
    const want = Math.atan2(tx - r.x, tz - r.z);
    const err = wrap(want - r.heading);
    // Hysteresis: keep turning until well inside the dead band, so lagged input does not chatter.
    const band = lastSteer !== 0 ? dead * 0.4 : dead;
    const steer = err > band ? -1 : err < -band ? 1 : 0; // steer right lowers the heading
    lastSteer = steer;
    // Slow down for turns and when drifting off the line (bridges have no rails).
    const a = Math.abs(err);
    let cap = off > 0.6 ? 3 : a < 0.15 ? 99 : a < 0.4 ? 5.5 : 2.5;
    if (nearEdge) cap = Math.min(cap, careful);
    const fps = s.view ? s.view.fps : 60;
    if (fps > 0 && fps < 30) cap *= Math.max(0.5, fps / 30);
    return { up: r.speed < cap, down: false, left: steer < 0, right: steer > 0 };
  }

  return { decide };
}
