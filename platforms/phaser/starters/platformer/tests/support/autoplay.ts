// A simple run-right autoplayer that reads only the observable snapshot (never game internals).
// It proves a level is beatable with ordinary inputs; it is not an AI.
//
// `createAutoPlayer` is self-contained (no outer references) on purpose: the logic tests call it
// directly against the sim, and the browser tests inject its source into the page so decisions
// happen on every poll with no round trip, while the inputs still go through Playwright's real
// keyboard or touch pipeline.

import type { Snapshot } from '../../src/logic/sim.ts';

export interface BotOutput {
  right: boolean;
  jump: boolean;
}

export function createAutoPlayer() {
  /** Look this far ahead of the front edge for spikes and walls. */
  const LOOKAHEAD_PX = 14;
  const PLAYER_W = 10;
  const PLAYER_H = 14;
  let held = false;
  let pressFrame = 0;
  let lastFrame = -1;

  function cell(s: Snapshot, col: number, row: number): string {
    if (col < 0 || col >= s.level.cols) return '#';
    if (row < 0 || row >= s.level.rows) return '.';
    return s.level.map[row]?.[col] ?? '.';
  }

  /** Why the bot wants to jump right now (or null). `latencyTicks`: ticks until input lands. */
  function hazardAhead(s: Snapshot, latencyTicks = 1): string | null {
    const t = s.level.tile;
    const p = s.player;
    const front = p.x + PLAYER_W;
    const feetRow = Math.floor((p.y + PLAYER_H - 0.01) / t);
    const headRow = Math.floor(p.y / t);
    const travel = Math.abs(p.vx) * Math.max(0, latencyTicks - 1);
    const probeCol = Math.floor((front + LOOKAHEAD_PX + travel) / t);
    // Only rows the body occupies: a ledge overhead is not a wall.
    for (let row = headRow; row <= feetRow; row++) {
      const c = cell(s, probeCol, row);
      if (c === '^') return `spikes at col ${probeCol}`;
      if (c === '#') return `wall at col ${probeCol}`;
    }
    // Gap: nothing to land on under the front edge within three rows (a small step down is fine).
    const gapCol = Math.floor((front - 2 + Math.min(travel, 6)) / t);
    for (let row = feetRow + 1; row <= feetRow + 3; row++) if (cell(s, gapCol, row) === '#') return null;
    return `gap at col ${gapCol}`;
  }

  function decide(s: Snapshot): BotOutput {
    const latency = lastFrame < 0 ? 1 : Math.min(8, Math.max(1, s.frame - lastFrame));
    lastFrame = s.frame;
    if (s.mode !== 'playing') {
      held = false;
      return { right: false, jump: false };
    }
    const p = s.player;
    if (p.grounded) {
      if (hazardAhead(s, latency)) {
        // Press and keep holding: input can land a few ticks late. If it was held a while
        // without taking off, release so the next press is a fresh edge.
        if (!held) {
          held = true;
          pressFrame = s.frame;
        } else if (s.frame - pressFrame > 8) {
          held = false;
        }
      } else {
        held = false;
      }
    } else {
      // Hold for a full-height jump until the apex.
      held = held && p.vy < 0;
    }
    return { right: true, jump: held };
  }

  return { decide, hazardAhead };
}

export type AutoPlayer = ReturnType<typeof createAutoPlayer>;
