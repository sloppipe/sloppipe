// Balance by simulation: the bot plays many seeds in Node and prints win rate and run length.
// `npm run balance -- [mode] [runs] [skill]`, e.g. `npm run balance -- descent 60 0.6`.
import { loadContent } from '../tests/support/content.ts';
import { playRun } from '../tests/support/play.ts';

const content = loadContent();
const mode = process.argv[2] ?? 'descent';
const runs = Number(process.argv[3] ?? 40);
const skill = Number(process.argv[4] ?? 1);
const unlocks = (process.argv[5] ?? '').split(',').filter(Boolean);
let wins = 0;
const mins: number[] = [];
const floors: number[] = [];
const deaths: Record<string, number> = {};
let amber = 0;
const t0 = performance.now();
for (let seed = 1; seed <= runs; seed++) {
  const r = playRun(content, { seed, mode, unlocks, tutorial: false }, { skill });
  if (r.summary.result === 'won') wins++;
  else deaths[`${r.summary.floorName} / ${r.summary.deathBy ?? 'timeout'}`] = (deaths[`${r.summary.floorName} / ${r.summary.deathBy ?? 'timeout'}`] ?? 0) + 1;
  mins.push(r.summary.minutes);
  floors.push(r.summary.floorReached);
  amber += r.summary.amber;
}
const sorted = [...mins].sort((a, b) => a - b);
const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))]!;
console.log(JSON.stringify({ mode, runs, skill, unlocks, winRate: wins / runs, minutes: { min: q(0), median: q(0.5), max: q(1) }, meanFloor: floors.reduce((a, b) => a + b, 0) / runs, meanAmber: Math.round(amber / runs), deaths, ms: Math.round(performance.now() - t0) }, null, 2));
