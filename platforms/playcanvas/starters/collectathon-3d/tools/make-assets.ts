// Regenerate public/generated/*.glb from art/*.ts. Run by every build (`npm run assets`).
// Deterministic: the same source gives the same bytes, and unchanged files are not rewritten.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS } from '../art/index.ts';
import { toGlb } from './gltf.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'generated');
mkdirSync(outDir, { recursive: true });
for (const [name, make] of Object.entries(ASSETS)) {
  const bytes = toGlb(make(), `gametime collectathon-3d art/${name}.ts`);
  const file = join(outDir, `${name}.glb`);
  let same = false;
  try {
    same = Buffer.compare(readFileSync(file), Buffer.from(bytes)) === 0;
  } catch {
    /* first build */
  }
  if (!same) writeFileSync(file, bytes);
  console.log(`${same ? 'up to date' : 'wrote'} public/generated/${name}.glb (${bytes.byteLength} bytes)`);
}
