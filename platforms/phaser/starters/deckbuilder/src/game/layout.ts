// Where things stand on the 960x540 stage. The Phaser scene draws sprites here and the DOM layer
// puts the foe plates (health, block, statuses, intent) over the same spots.

import { SIZE } from './art.ts';

export const VIEW = { w: 960, h: 540 } as const;
/** Feet line of every figure, just below the horizon. The hand and hint bar cover the stage
 * below about y=330 on a short landscape phone, so plates must end above that. */
export const FEET = 270;
export const PLAYER = { x: 190, feet: FEET + 26, w: 120, h: 140 } as const;

export interface Slot {
  x: number;
  feet: number;
  size: number;
}

export function foeSlots(n: number, kind: 'fight' | 'elite' | 'boss'): Slot[] {
  const size = SIZE[kind];
  const gap = n === 1 ? 0 : n === 2 ? 190 : 165;
  return Array.from({ length: n }, (_, i) => ({ x: 650 + (i - (n - 1) / 2) * gap, feet: FEET, size }));
}
