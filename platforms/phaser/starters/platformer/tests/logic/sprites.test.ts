import { describe, expect, it } from 'vitest';
import { ALL_SPRITES, PALETTE } from '../../src/game/sprites.ts';

describe('hand-authored sprites', () => {
  for (const [name, def] of Object.entries(ALL_SPRITES)) {
    for (const [frame, rows] of Object.entries(def.frames)) {
      it(`${name}.${frame} is ${def.w}x${def.h} and uses only palette colors`, () => {
        expect(rows).toHaveLength(def.h);
        rows.forEach((row, i) => expect(row.length, `row ${i}`).toBe(def.w));
        const bad = new Set([...rows.join('')].filter((ch) => ch !== '.' && !(ch in PALETTE)));
        expect([...bad]).toEqual([]);
        expect(rows.join('').replaceAll('.', '').length).toBeGreaterThan(0);
      });
    }
  }
});
