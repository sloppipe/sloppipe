// Validate every level without a full build: `npm run levels` (or `node tools/check-levels.ts FILE...`).
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LevelError, parseLevel } from '../src/logic/level.ts';

const files = process.argv.slice(2);
if (files.length === 0) {
  for (const f of readdirSync('levels').sort()) if (f.endsWith('.txt')) files.push(join('levels', f));
}
let failed = 0;
for (const file of files) {
  try {
    const level = parseLevel(readFileSync(file, 'utf8'), basename(file, '.txt'));
    console.log(`ok   ${file}: "${level.name}" ${level.cols}x${level.rows}, ${level.sparks.length} sparks`);
  } catch (err) {
    failed++;
    console.error(err instanceof LevelError ? `FAIL ${err.message}` : err);
  }
}
process.exit(failed ? 1 : 0);
