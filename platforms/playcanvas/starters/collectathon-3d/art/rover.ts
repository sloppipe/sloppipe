// The rover: editable source of public/generated/rover.glb (written by `npm run assets`, which every
// build runs). Edit the numbers and colours here, never the .glb.
//
// Conventions the game relies on (checked by tests/logic/assets.test.ts and the browser tests):
// - metres, +Y up, the rover faces +Z (glTF forward); the game turns it to its heading;
// - the origin is the ground point under the middle of the rover (wheels touch y = 0);
// - node names HeadlightL/HeadlightR and Beacon, and the material names below.

import { box, merge, prism, type Prop, type Vec3 } from '../tools/gltf.ts';

/** sRGB 0..1 (what a colour picker shows); the writer stores them linear as glTF requires. */
export const COLORS = {
  body: [0.95, 0.42, 0.1] as Vec3, // safety orange
  trim: [0.16, 0.17, 0.2] as Vec3,
  tire: [0.06, 0.06, 0.07] as Vec3,
  glass: [0.1, 0.32, 0.45] as Vec3,
  lamp: [1.0, 0.86, 0.45] as Vec3,
  beacon: [0.2, 0.95, 0.85] as Vec3,
};

export const SIZE = {
  wheelRadius: 0.3,
  wheelWidth: 0.22,
  wheelSides: 10,
  /** Wheel centres: +/- x, front/back z. */
  track: 0.62,
  wheelbase: 0.5,
  body: [1.0, 0.36, 1.5] as Vec3,
  bodyY: 0.48,
  cab: [0.72, 0.34, 0.62] as Vec3,
  cabZ: -0.22,
};

export function rover(): Prop {
  const { wheelRadius: wr, wheelWidth: ww, track, wheelbase, body, bodyY, cab, cabZ } = SIZE;
  const front = body[2] / 2;
  const bodyTop = bodyY + body[1] / 2;
  const wheel = prism('x', SIZE.wheelSides, ww, wr);
  const hub = prism('x', 6, ww + 0.04, wr * 0.42);
  const lamp = box(0.18, 0.1, 0.06);
  return {
    name: 'Rover',
    materials: [
      { name: 'RoverBody', color: COLORS.body, roughness: 0.55 },
      { name: 'RoverTrim', color: COLORS.trim, metallic: 0.4, roughness: 0.5 },
      { name: 'RoverTire', color: COLORS.tire, roughness: 0.95 },
      { name: 'RoverGlass', color: COLORS.glass, roughness: 0.2, metallic: 0.1 },
      { name: 'RoverLamp', color: COLORS.lamp, roughness: 0.4, emissive: COLORS.lamp },
      { name: 'RoverBeacon', color: COLORS.beacon, roughness: 0.4, emissive: COLORS.beacon },
    ],
    meshes: [
      { name: 'Body', geometry: box(body[0], body[1], body[2], [0, bodyY, 0]), material: 'RoverBody' },
      {
        name: 'Trim',
        geometry: merge(
          box(body[0] + 0.08, 0.12, 0.14, [0, bodyY - 0.08, front + 0.02]), // front bumper
          box(body[0] + 0.08, 0.12, 0.14, [0, bodyY - 0.08, -front - 0.02]), // rear bumper
          box(0.05, 0.5, 0.05, [0.3, bodyTop + 0.25, -front + 0.2]), // antenna mast
          box(body[0] - 0.1, 0.06, 0.4, [0, bodyTop + 0.03, front - 0.3]), // bonnet vent
        ),
        material: 'RoverTrim',
      },
      { name: 'Cab', geometry: box(cab[0], cab[1], cab[2], [0, bodyTop + cab[1] / 2, cabZ]), material: 'RoverGlass' },
      { name: 'Wheel', geometry: wheel, material: 'RoverTire' },
      { name: 'Hub', geometry: hub, material: 'RoverTrim' },
      { name: 'Lamp', geometry: lamp, material: 'RoverLamp' },
      { name: 'Beacon', geometry: prism('y', 8, 0.16, 0.1), material: 'RoverBeacon' },
    ],
    root: {
      name: 'Rover',
      children: [
        { name: 'Body', mesh: 'Body' },
        { name: 'Trim', mesh: 'Trim' },
        { name: 'Cab', mesh: 'Cab' },
        ...(
          [
            ['WheelFL', track, wheelbase],
            ['WheelFR', -track, wheelbase],
            ['WheelRL', track, -wheelbase],
            ['WheelRR', -track, -wheelbase],
          ] as const
        ).map(([name, x, z]) => ({
          name,
          translation: [x, wr, z] as Vec3,
          children: [{ name: name + 'Tire', mesh: 'Wheel' }, { name: name + 'Hub', mesh: 'Hub' }],
        })),
        { name: 'HeadlightL', mesh: 'Lamp', translation: [0.3, bodyY + 0.05, front + 0.03] },
        { name: 'HeadlightR', mesh: 'Lamp', translation: [-0.3, bodyY + 0.05, front + 0.03] },
        { name: 'Beacon', mesh: 'Beacon', translation: [0.3, bodyTop + 0.56, -front + 0.2] },
      ],
    },
  };
}
