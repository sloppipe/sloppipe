// Validate every chart without a full build: `npm run content` (or `node tools/check-content.ts FILE...`).
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ChartError, parseChart } from '../src/logic/chart.ts';

const files = process.argv.slice(2);
if (files.length === 0) {
  for (const f of readdirSync('charts').sort()) if (f.endsWith('.txt')) files.push(join('charts', f));
}
let failed = 0;
for (const file of files) {
  try {
    const c = parseChart(readFileSync(file, 'utf8'), basename(file, '.txt'));
    console.log(`ok   ${file}: "${c.title}" ${c.bpm} bpm, ${c.bars} bars (${(c.lengthMs / 1000).toFixed(1)} s), ${c.notes.length} notes`);
  } catch (err) {
    failed++;
    console.error(err instanceof ChartError ? `FAIL ${err.message}` : err);
  }
}
process.exit(failed ? 1 : 0);
