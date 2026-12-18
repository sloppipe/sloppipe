// The generated props: valid GLB, outward faces, and the scale, origin, orientation and material
// conventions the game relies on. The browser tests check the same things on the loaded model.
import { describe, expect, it } from 'vitest';
import { ASSETS } from '../../art/index.ts';
import { SIZE } from '../../art/rover.ts';
import { faceNormal, glbBounds, readGlb, toGlb, type Prop } from '../../tools/gltf.ts';

const glb = (name: string) => readGlb(toGlb(ASSETS[name]!(), 'test'));

describe('generated props', () => {
  it.each(Object.keys(ASSETS))('%s: every face is wound counter-clockwise around its normal', (name) => {
    const prop: Prop = ASSETS[name]!();
    for (const m of prop.meshes) {
      const { positions: p, normals: n, indices: idx } = m.geometry;
      for (let i = 0; i < idx.length; i += 3) {
        const f = faceNormal(p[idx[i]!]!, p[idx[i + 1]!]!, p[idx[i + 2]!]!);
        const nn = n[idx[i]!]!;
        expect(f[0] * nn[0] + f[1] * nn[1] + f[2] * nn[2], `${m.name} triangle ${i / 3}`).toBeGreaterThan(0);
      }
    }
  });

  it.each(Object.keys(ASSETS))('%s: same source gives the same bytes', (name) => {
    const a = toGlb(ASSETS[name]!(), 'x');
    const b = toGlb(ASSETS[name]!(), 'x');
    expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).toBe(0);
    expect(a.byteLength % 4).toBe(0);
  });

  it('rover: rover-sized, sits on the ground, centred, faces +Z', () => {
    const info = glb('rover');
    const { min, max, byNode } = glbBounds(info);
    const size = [0, 1, 2].map((k) => max[k]! - min[k]!);
    expect(size[0], 'width (m)').toBeGreaterThan(1.2);
    expect(size[0]).toBeLessThan(1.7);
    expect(size[1], 'height (m)').toBeGreaterThan(0.9);
    expect(size[1]).toBeLessThan(1.6);
    expect(size[2], 'length (m)').toBeGreaterThan(1.4);
    expect(size[2]).toBeLessThan(2.0);
    expect(min[1], 'wheels touch y = 0').toBeCloseTo(0, 5);
    expect(Math.abs(min[0] + max[0]), 'centred on x').toBeLessThan(0.05);
    expect(Math.abs(min[2] + max[2]), 'centred on z').toBeLessThan(0.2);
    // Headlights at the front (+Z), the beacon and cab towards the back.
    expect(byNode.HeadlightL!.min[2]).toBeGreaterThan(SIZE.body[2] / 2 - 0.05);
    expect(byNode.HeadlightR!.min[2]).toBeGreaterThan(SIZE.body[2] / 2 - 0.05);
    expect(byNode.Beacon!.max[2]).toBeLessThan(0);
    expect(byNode.Beacon!.max[1]).toBeCloseTo(max[1], 5);
  });

  it('rover: named materials with the expected look', () => {
    const mats = Object.fromEntries(glb('rover').json.materials.map((m) => [m.name, m]));
    expect(Object.keys(mats).sort()).toEqual(['RoverBeacon', 'RoverBody', 'RoverGlass', 'RoverLamp', 'RoverTire', 'RoverTrim']);
    expect(mats.RoverLamp!.emissiveFactor).toBeDefined();
    expect(mats.RoverBody!.emissiveFactor).toBeUndefined();
    const nodes = glb('rover').json.nodes.map((n) => n.name);
    for (const n of ['Rover', 'Body', 'Cab', 'HeadlightL', 'HeadlightR', 'Beacon', 'WheelFL', 'WheelRR']) expect(nodes).toContain(n);
  });

  it('sprocket: about a metre across, centred, gold', () => {
    const info = glb('sprocket');
    const { min, max } = glbBounds(info);
    expect(max[1] - min[1]).toBeGreaterThan(0.8);
    expect(max[1] - min[1]).toBeLessThan(1.2);
    for (let k = 0; k < 3; k++) expect(Math.abs(min[k]! + max[k]!)).toBeLessThan(0.02);
    expect(info.json.materials.map((m) => m.name)).toContain('SprocketGold');
  });
});
