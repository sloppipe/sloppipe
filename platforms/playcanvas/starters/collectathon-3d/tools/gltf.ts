// Minimal deterministic glTF 2.0 binary (.glb) writer and reader for generated low-poly props.
// Standard library only. Units are metres, +Y up, and a prop faces +Z (the glTF convention).

export type Vec3 = [number, number, number];

export interface Geometry {
  positions: Vec3[];
  normals: Vec3[];
  indices: number[];
}

export interface MaterialSpec {
  name: string;
  /** sRGB 0..1, as a colour picker shows it; stored linear in the file as glTF requires. */
  color: Vec3;
  metallic?: number;
  roughness?: number;
  /** sRGB 0..1 like `color`. */
  emissive?: Vec3;
}

/** sRGB channel (0..1) to linear. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export interface NodeSpec {
  name: string;
  mesh?: string;
  translation?: Vec3;
  children?: NodeSpec[];
}

export interface Prop {
  name: string;
  materials: MaterialSpec[];
  meshes: { name: string; geometry: Geometry; material: string }[];
  root: NodeSpec;
}

/** Geometric normal (b - a) x (c - a). */
export function faceNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Add a quad facing `n`: the winding is chosen so the face is counter-clockwise seen from outside. */
function quad(g: Geometry, n: Vec3, a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
  const base = g.positions.length;
  g.positions.push(a, b, c, d);
  g.normals.push(n, n, n, n);
  if (dot(faceNormal(a, b, c), n) >= 0) g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  else g.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
}

function tri(g: Geometry, n: Vec3, a: Vec3, b: Vec3, c: Vec3): void {
  const base = g.positions.length;
  g.positions.push(a, b, c);
  g.normals.push(n, n, n);
  if (dot(faceNormal(a, b, c), n) >= 0) g.indices.push(base, base + 1, base + 2);
  else g.indices.push(base, base + 2, base + 1);
}

const empty = (): Geometry => ({ positions: [], normals: [], indices: [] });

/** Axis-aligned box centred on `c` (flat normals, counter-clockwise faces seen from outside). */
export function box(sx: number, sy: number, sz: number, c: Vec3 = [0, 0, 0], g: Geometry = empty()): Geometry {
  const [x, y, z] = c;
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  const p = (dx: number, dy: number, dz: number): Vec3 => [x + dx * hx, y + dy * hy, z + dz * hz];
  quad(g, [1, 0, 0], p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1));
  quad(g, [-1, 0, 0], p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1));
  quad(g, [0, 1, 0], p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1));
  quad(g, [0, -1, 0], p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1));
  quad(g, [0, 0, 1], p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1));
  quad(g, [0, 0, -1], p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1));
  return g;
}

/**
 * Faceted prism around an axis ('x' for wheels, 'y' for pillars and discs), centred on `c`.
 * `radius(i)` may vary per vertex to make gears and stars.
 */
export function prism(axis: 'x' | 'y', sides: number, length: number, radius: number | ((i: number) => number), c: Vec3 = [0, 0, 0], g: Geometry = empty()): Geometry {
  const r = typeof radius === 'number' ? () => radius : radius;
  const h = length / 2;
  // Local frame: u, v span the cap; w is the axis.
  const at = (u: number, v: number, w: number): Vec3 =>
    axis === 'x' ? [c[0] + w, c[1] + u, c[2] + v] : [c[0] + u, c[1] + w, c[2] + v];
  const dir = (u: number, v: number, w: number): Vec3 => (axis === 'x' ? [w, u, v] : [u, w, v]);
  const ring = Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2;
    const rr = r(i);
    return [Math.cos(a) * rr, Math.sin(a) * rr] as [number, number];
  });
  for (let i = 0; i < sides; i++) {
    const [u0, v0] = ring[i]!;
    const [u1, v1] = ring[(i + 1) % sides]!;
    const nu = v1 - v0;
    const nv = -(u1 - u0);
    const nl = Math.hypot(nu, nv) || 1;
    // Outward normal of the side face.
    let n = dir(nu / nl, nv / nl, 0);
    const mid: [number, number] = [(u0 + u1) / 2, (v0 + v1) / 2];
    if (mid[0] * nu + mid[1] * nv < 0) n = dir(-nu / nl, -nv / nl, 0);
    const a = at(u0, v0, -h);
    const b = at(u1, v1, -h);
    const cc = at(u1, v1, h);
    const d = at(u0, v0, h);
    quad(g, n, a, b, cc, d);
    // Caps (fan triangles).
    tri(g, dir(0, 0, 1), at(0, 0, h), d, cc);
    tri(g, dir(0, 0, -1), at(0, 0, -h), a, b);
  }
  return g;
}

/** Merge geometries into one (same material). */
export function merge(...parts: Geometry[]): Geometry {
  const g = empty();
  for (const p of parts) {
    const base = g.positions.length;
    g.positions.push(...p.positions);
    g.normals.push(...p.normals);
    g.indices.push(...p.indices.map((i) => i + base));
  }
  return g;
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Build a .glb (deterministic bytes for the same Prop). */
export function toGlb(prop: Prop, generator: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const views: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const addView = (bytes: Uint8Array, target: number): number => {
    const pad = (4 - (length % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      length += pad;
    }
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, target });
    chunks.push(bytes);
    length += bytes.byteLength;
    return views.length - 1;
  };
  const matIndex = new Map(prop.materials.map((m, i) => [m.name, i]));
  const meshIndex = new Map<string, number>();
  const meshes = prop.meshes.map((m, mi) => {
    const { positions, normals, indices } = m.geometry;
    const pos = new Float32Array(positions.flat());
    const nrm = new Float32Array(normals.flat());
    const big = positions.length > 65535;
    const idx = big ? new Uint32Array(indices) : new Uint16Array(indices);
    const min = [0, 1, 2].map((k) => Math.min(...positions.map((p) => Math.fround(p[k]!))));
    const max = [0, 1, 2].map((k) => Math.max(...positions.map((p) => Math.fround(p[k]!))));
    const pv = addView(new Uint8Array(pos.buffer), 34962);
    const nv = addView(new Uint8Array(nrm.buffer), 34962);
    const iv = addView(new Uint8Array(idx.buffer), 34963);
    accessors.push({ bufferView: pv, componentType: 5126, count: positions.length, type: 'VEC3', min, max });
    accessors.push({ bufferView: nv, componentType: 5126, count: normals.length, type: 'VEC3' });
    accessors.push({ bufferView: iv, componentType: big ? 5125 : 5123, count: indices.length, type: 'SCALAR' });
    const a = accessors.length - 3;
    const mat = matIndex.get(m.material);
    if (mat === undefined) throw new Error(`mesh ${m.name}: unknown material ${m.material}`);
    meshIndex.set(m.name, mi);
    return { name: m.name, primitives: [{ attributes: { POSITION: a, NORMAL: a + 1 }, indices: a + 2, material: mat }] };
  });
  const nodes: Record<string, unknown>[] = [];
  const addNode = (n: NodeSpec): number => {
    const node: Record<string, unknown> = { name: n.name };
    const i = nodes.length;
    nodes.push(node);
    if (n.mesh !== undefined) {
      const m = meshIndex.get(n.mesh);
      if (m === undefined) throw new Error(`node ${n.name}: unknown mesh ${n.mesh}`);
      node.mesh = m;
    }
    if (n.translation && n.translation.some((v) => v !== 0)) node.translation = n.translation.map(r6);
    if (n.children?.length) node.children = n.children.map(addNode);
    return i;
  };
  const root = addNode(prop.root);
  const materials = prop.materials.map((m) => {
    const o: Record<string, unknown> = {
      name: m.name,
      pbrMetallicRoughness: { baseColorFactor: [...m.color.map((c) => r6(srgbToLinear(c))), 1], metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.7 },
    };
    if (m.emissive) o.emissiveFactor = m.emissive.map((c) => r6(srgbToLinear(c)));
    return o;
  });
  const pad = (4 - (length % 4)) % 4;
  if (pad) {
    chunks.push(new Uint8Array(pad));
    length += pad;
  }
  const json = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ name: prop.name, nodes: [root] }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: length }],
  };
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const jsonBytes = new TextEncoder().encode(text);
  const total = 12 + 8 + jsonBytes.byteLength + 8 + length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jsonBytes, 20);
  let off = 20 + jsonBytes.byteLength;
  dv.setUint32(off, length, true);
  dv.setUint32(off + 4, 0x004e4942, true); // 'BIN\0'
  off += 8;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export interface GlbInfo {
  json: {
    asset: { version: string; generator?: string };
    nodes: { name: string; mesh?: number; translation?: number[]; children?: number[] }[];
    meshes: { name: string; primitives: { attributes: Record<string, number>; material: number }[] }[];
    materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[] }; emissiveFactor?: number[] }[];
    accessors: { min?: number[]; max?: number[] }[];
    scenes: { nodes: number[] }[];
  };
  binBytes: number;
}

/** Parse a .glb header and JSON chunk (for tests and the kit's bundle check). */
export function readGlb(bytes: Uint8Array): GlbInfo {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB (bad magic)');
  if (dv.getUint32(4, true) !== 2) throw new Error('GLB version is not 2');
  if (dv.getUint32(8, true) !== bytes.byteLength) throw new Error('GLB length field does not match the file');
  const jl = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) throw new Error('first chunk is not JSON');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl))) as GlbInfo['json'];
  const bl = dv.getUint32(20 + jl, true);
  return { json, binBytes: bl };
}

/** World-space bounds of a GLB scene (node translations only, which is all these props use). */
export function glbBounds(info: GlbInfo): { min: Vec3; max: Vec3; byNode: Record<string, { min: Vec3; max: Vec3 }> } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const byNode: Record<string, { min: Vec3; max: Vec3 }> = {};
  const visit = (i: number, off: Vec3) => {
    const n = info.json.nodes[i]!;
    const t = n.translation ?? [0, 0, 0];
    const o: Vec3 = [off[0] + t[0]!, off[1] + t[1]!, off[2] + t[2]!];
    if (n.mesh !== undefined) {
      const acc = info.json.accessors[info.json.meshes[n.mesh]!.primitives[0]!.attributes.POSITION!]!;
      const lo: Vec3 = [0, 1, 2].map((k) => acc.min![k]! + o[k]!) as Vec3;
      const hi: Vec3 = [0, 1, 2].map((k) => acc.max![k]! + o[k]!) as Vec3;
      byNode[n.name] = { min: lo, max: hi };
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, lo[k]!);
        max[k] = Math.max(max[k]!, hi[k]!);
      }
    }
    for (const c of n.children ?? []) visit(c, o);
  };
  for (const r of info.json.scenes[0]!.nodes) visit(r, [0, 0, 0]);
  return { min, max, byNode };
}
