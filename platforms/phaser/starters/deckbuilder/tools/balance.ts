// Balance by simulation: node tools/balance.ts [runs] [skill]
// Prints the win rate, how far losing runs got, what killed them, and run length.
import { loadContent } from '../tests/support/content.ts';
import { humanMinutes, playRun } from '../tests/support/play.ts';

const runs = Number(process.argv[2] ?? 40);
const skill = Number(process.argv[3] ?? 1);
const content = loadContent();
let wins = 0;
const acts = [0, 0, 0, 0];
const deaths: Record<string, number> = {};
const minutes: number[] = [];
const turns: number[] = [];
for (let seed = 1; seed <= runs; seed++) {
  const p = playRun(content, { seed, tutorial: false }, { skill });
  if (p.summary.result === 'won') wins++;
  else deaths[p.summary.deathBy ?? '?'] = (deaths[p.summary.deathBy ?? '?'] ?? 0) + 1;
  acts[p.summary.result === 'won' ? 3 : p.summary.act - 1]!++;
  minutes.push(humanMinutes(p));
  turns.push(p.summary.stats.turns);
}
minutes.sort((a, b) => a - b);
turns.sort((a, b) => a - b);
const mid = (xs: number[]) => xs[Math.floor(xs.length / 2)];
console.log(
  JSON.stringify(
    {
      runs,
      skill,
      winRate: wins / runs,
      endedIn: { act1: acts[0], act2: acts[1], act3: acts[2], won: acts[3] },
      deaths,
      humanMinutes: { min: minutes[0], median: mid(minutes), max: minutes[minutes.length - 1] },
      turns: { min: turns[0], median: mid(turns), max: turns[turns.length - 1] },
    },
    null,
    2,
  ),
);
