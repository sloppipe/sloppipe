// Records kept between runs (through the storage helper): how many runs, wins, the furthest act
// reached and whether the first-fight tutorial has been seen.

import type { RunSummary } from './run.ts';

export interface Records {
  version: 1;
  runs: number;
  wins: number;
  bestAct: number;
  fastestWinTurns: number | null;
  tutorialDone: boolean;
}

export function newRecords(): Records {
  return { version: 1, runs: 0, wins: 0, bestAct: 0, fastestWinTurns: null, tutorialDone: false };
}

export function readRecords(raw: unknown): Records {
  const r = raw as Partial<Records> | null;
  if (!r || typeof r !== 'object' || r.version !== 1) return newRecords();
  const n = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
  return {
    version: 1,
    runs: n(r.runs),
    wins: n(r.wins),
    bestAct: n(r.bestAct),
    fastestWinTurns: typeof r.fastestWinTurns === 'number' && r.fastestWinTurns > 0 ? r.fastestWinTurns : null,
    tutorialDone: r.tutorialDone === true,
  };
}

export function recordRun(rec: Records, s: RunSummary): Records {
  const won = s.result === 'won';
  return {
    version: 1,
    runs: rec.runs + 1,
    wins: rec.wins + (won ? 1 : 0),
    bestAct: Math.max(rec.bestAct, s.act),
    fastestWinTurns: won ? Math.min(rec.fastestWinTurns ?? Infinity, s.stats.turns) : rec.fastestWinTurns,
    tutorialDone: true,
  };
}
