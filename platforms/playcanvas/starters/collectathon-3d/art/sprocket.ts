// The collectable sprocket: editable source of public/generated/sprocket.glb.
// A gear standing on its edge (axis along X so it faces the camera as it spins), centred on its
// origin; the game floats it ~1 m above the ground and spins it.

import { prism, type Prop, type Vec3 } from '../tools/gltf.ts';

export const SPROCKET = {
  teeth: 10,
  outer: 0.5,
  inner: 0.38,
  thickness: 0.16,
  color: [1.0, 0.72, 0.12] as Vec3,
  glow: [0.45, 0.28, 0.02] as Vec3,
  hub: [0.9, 0.9, 0.95] as Vec3,
};

export function sprocket(): Prop {
  const s = SPROCKET;
  // Two vertices per tooth, alternating outer and inner radius.
  const gear = prism('x', s.teeth * 4, s.thickness, (i) => (i % 4 < 2 ? s.outer : s.inner));
  return {
    name: 'Sprocket',
    materials: [
      { name: 'SprocketGold', color: s.color, metallic: 0.3, roughness: 0.35, emissive: s.glow },
      { name: 'SprocketHub', color: s.hub, metallic: 0.2, roughness: 0.4 },
    ],
    meshes: [
      { name: 'Gear', geometry: gear, material: 'SprocketGold' },
      { name: 'Hub', geometry: prism('x', 6, s.thickness + 0.08, s.inner * 0.4), material: 'SprocketHub' },
    ],
    root: { name: 'Sprocket', children: [{ name: 'Gear', mesh: 'Gear' }, { name: 'Hub', mesh: 'Hub' }] },
  };
}
