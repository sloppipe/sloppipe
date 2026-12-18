// Builds the static island scene from the Island data and loads the generated props.
// Visual only: nothing here feeds back into the simulation.

import * as pc from 'playcanvas';
import type { Island } from '../logic/island.ts';
import { ARM_HALF, PYLON_RADIUS } from '../logic/tuning.ts';

export const SKY = new pc.Color(0.55, 0.78, 0.95);
export const WATER_Y = -1.1;

function mat(color: [number, number, number], opts: { emissive?: [number, number, number]; gloss?: number; opacity?: number } = {}): pc.StandardMaterial {
  const m = new pc.StandardMaterial();
  m.diffuse = new pc.Color(...color);
  if (opts.emissive) m.emissive = new pc.Color(...opts.emissive);
  m.gloss = opts.gloss ?? 0.25;
  m.useMetalness = true;
  m.metalness = 0;
  if (opts.opacity !== undefined) {
    m.opacity = opts.opacity;
    m.blendType = pc.BLEND_NORMAL;
    m.depthWrite = false;
  }
  m.update();
  return m;
}

function meshEntity(app: pc.AppBase, name: string, geometry: pc.Geometry, material: pc.Material, shadows = true): pc.Entity {
  const e = new pc.Entity(name);
  const mesh = pc.Mesh.fromGeometry(app.graphicsDevice, geometry);
  e.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, material)], castShadows: shadows, receiveShadows: true });
  return e;
}

type Shape = 'box' | 'cylinder' | 'sphere' | 'plane';

function prim(name: string, type: Shape, material: pc.Material, pos: [number, number, number], scale: [number, number, number], shadows = true): pc.Entity {
  const e = new pc.Entity(name);
  e.addComponent('render', { type, material, castShadows: shadows, receiveShadows: true });
  e.setLocalPosition(...pos);
  e.setLocalScale(...scale);
  return e;
}

export interface WorldRefs {
  root: pc.Entity;
  arms: pc.Entity[];
  sprocketSpots: pc.Entity[];
}

/** Static scenery: sea, islands, bridges, rocks, zapper pylons (arms are animated by the view). */
export function buildWorld(app: pc.AppBase, island: Island): WorldRefs {
  const root = new pc.Entity('World');
  const grass = mat([0.36, 0.7, 0.3]);
  const grassDark = mat([0.3, 0.6, 0.26]);
  const cliff = mat([0.55, 0.42, 0.3]);
  const sand = mat([0.93, 0.84, 0.6]);
  const rock = mat([0.52, 0.53, 0.56], { gloss: 0.15 });
  const plank = mat([0.62, 0.42, 0.24]);
  const plankDark = mat([0.5, 0.33, 0.18]);
  // Opaque on purpose: a blended sea plane doubles the per-pixel cost in software GL.
  const water = mat([0.12, 0.42, 0.62], { emissive: [0.02, 0.08, 0.12], gloss: 0.7 });
  const metal = mat([0.22, 0.24, 0.3], { gloss: 0.5 });
  const danger = mat([0.95, 0.2, 0.15], { emissive: [0.7, 0.08, 0.04] });
  const warnEdge = mat([0.95, 0.42, 0.16]);
  const scorch = mat([0.42, 0.36, 0.22]);

  const sea = meshEntity(app, 'Sea', new pc.PlaneGeometry({ halfExtents: new pc.Vec2(160, 160) }), water, false);
  sea.setLocalPosition(0, WATER_Y, 0);
  root.addChild(sea);

  island.ground.forEach(([x, z, r], i) => {
    const segs = Math.max(24, Math.round(r * 3.2));
    const body = meshEntity(app, `Cliff${i}`, new pc.CylinderGeometry({ radius: r, height: 3, capSegments: segs }), cliff);
    body.setLocalPosition(x, -1.6, z);
    root.addChild(body);
    const beach = meshEntity(app, `Beach${i}`, new pc.CylinderGeometry({ radius: r + 0.9, height: 0.3, capSegments: segs }), sand, false);
    beach.setLocalPosition(x, WATER_Y + 0.05, z);
    root.addChild(beach);
    const top = meshEntity(app, `Grass${i}`, new pc.CylinderGeometry({ radius: r, height: 0.12, capSegments: segs }), i % 2 ? grassDark : grass);
    top.setLocalPosition(x, -0.06, z);
    root.addChild(top);
    // Grass tufts: a ring of darker patches so speed and turning read on screen.
    for (let k = 0; k < Math.round(r * 1.5); k++) {
      const a = k * 2.399963; // golden angle
      const d = r * 0.85 * Math.sqrt((k + 0.5) / Math.round(r * 1.5));
      const tuft = prim(`Tuft${i}.${k}`, 'cylinder', grassDark, [x + Math.cos(a) * d, 0.0, z + Math.sin(a) * d], [0.9, 0.04, 0.9], false);
      root.addChild(tuft);
    }
  });

  island.bridges.forEach(([ax, az, bx, bz, w], i) => {
    const len = Math.hypot(bx - ax, bz - az);
    const yaw = (Math.atan2(bx - ax, bz - az) * 180) / Math.PI;
    const b = new pc.Entity(`Bridge${i}`);
    b.setLocalPosition((ax + bx) / 2, 0, (az + bz) / 2);
    b.setLocalEulerAngles(0, yaw, 0);
    const n = Math.max(2, Math.round(len / 0.55));
    for (let k = 0; k < n; k++) {
      const z = -len / 2 + (k + 0.5) * (len / n);
      b.addChild(prim(`Plank${k}`, 'box', k % 2 ? plank : plankDark, [0, -0.08, z], [w, 0.16, (len / n) * 0.9]));
    }
    for (const sx of [-1, 1]) b.addChild(prim('Beam', 'box', plankDark, [sx * (w / 2 - 0.25), -0.35, 0], [0.25, 0.3, len]));
    for (const sz of [-1, 1]) for (const sx of [-1, 1]) b.addChild(prim('Post', 'cylinder', plankDark, [sx * (w / 2 - 0.25), -1.2, sz * (len / 2 - 0.4)], [0.3, 2.2, 0.3]));
    root.addChild(b);
  });

  island.rocks.forEach(([x, z, r], i) => {
    const e = meshEntity(app, `Rock${i}`, new pc.SphereGeometry({ radius: 1, latitudeBands: 5, longitudeBands: 7 }), rock);
    e.setLocalPosition(x, r * 0.25, z);
    e.setLocalScale(r, r * 0.85, r);
    e.setLocalEulerAngles(0, i * 47, 0);
    root.addChild(e);
  });

  const arms: pc.Entity[] = [];
  island.zappers.forEach((zp, i) => {
    const base = new pc.Entity(`Zapper${i}`);
    base.setLocalPosition(zp.x, 0, zp.z);
    // The disc the arm sweeps: a scorched patch with a warning-orange rim.
    const d = (zp.length + ARM_HALF) * 2;
    base.addChild(prim('SweepRim', 'cylinder', warnEdge, [0, 0.012, 0], [d + 0.5, 0.02, d + 0.5], false));
    base.addChild(prim('SweepScorch', 'cylinder', scorch, [0, 0.016, 0], [d - 0.1, 0.02, d - 0.1], false));
    base.addChild(prim('Pylon', 'cylinder', metal, [0, 0.8, 0], [PYLON_RADIUS * 2, 1.6, PYLON_RADIUS * 2]));
    base.addChild(prim('PylonCap', 'sphere', danger, [0, 1.7, 0], [0.7, 0.7, 0.7]));
    // The arm pivots at the pylon and extends along its local +X; the view sets its yaw each frame.
    const arm = new pc.Entity('Arm');
    arm.setLocalPosition(0, 0.55, 0);
    arm.addChild(prim('Beam', 'box', danger, [zp.length / 2, 0, 0], [zp.length, ARM_HALF * 2, ARM_HALF * 2]));
    arm.addChild(prim('Tip', 'sphere', danger, [zp.length, 0, 0], [0.55, 0.55, 0.55]));
    base.addChild(arm);
    arms.push(arm);
    root.addChild(base);
  });

  const sprocketSpots = island.sprockets.map(([x, z], i) => {
    const e = new pc.Entity(`Sprocket${i}`);
    e.setLocalPosition(x, 1.0, z);
    // A soft shadow disc under each sprocket helps judge where it is.
    const shadow = prim('Shadow', 'cylinder', mat([0.2, 0.4, 0.15], { opacity: 0.5 }), [x, 0.015, z], [0.9, 0.01, 0.9], false);
    root.addChild(shadow);
    root.addChild(e);
    return e;
  });

  app.root.addChild(root);
  return { root, arms, sprocketSpots };
}

/** A soft dark disc on the ground (used instead of real shadows in the low quality tier). */
export function blobShadow(w: number, l: number): pc.Entity {
  return prim('BlobShadow', 'cylinder', mat([0.1, 0.2, 0.08], { opacity: 0.45 }), [0, 0.02, 0], [w, 0.01, l], false);
}

/** Load a generated .glb as a container asset. */
export function loadGlb(app: pc.AppBase, name: string, url: string): Promise<pc.Asset> {
  return new Promise((resolve, reject) => {
    const asset = new pc.Asset(name, 'container', { url });
    asset.once('load', () => resolve(asset));
    asset.once('error', (err: unknown) => reject(new Error(`failed to load ${url}: ${String(err)}`)));
    app.assets.add(asset);
    app.assets.load(asset);
  });
}
