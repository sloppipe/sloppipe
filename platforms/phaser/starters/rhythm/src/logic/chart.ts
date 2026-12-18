// Chart text format -> validated chart data. Pure: used by the build (vite plugin), the CLI check,
// the game and the logic tests. One authoritative source per song: charts/*.txt.
//
//   ; title: Pulse Relay          header lines are `; key: value`; other `;` lines are comments
//   ; bpm: 128                    tempo, 60..220
//   ; division: 2                 rows per beat: 1 (quarters), 2 (eighths) or 4 (sixteenths)
//   x...                          one row per step, one character per lane (4 lanes: D F J K)
//   ....                          'x' = tap note, '.' = empty
//   --                            a line of dashes ends a bar; every bar has 4 * division rows

import { CHART_LIMITS } from './tuning.ts';

export interface Note {
  /** Index in time order (then lane order); stable for a given chart text. */
  index: number;
  lane: number;
  bar: number;
  /** Beat from the start of bar 1 (may be fractional). */
  beat: number;
  /** Song time in ms. */
  ms: number;
}

export interface ChartData {
  id: string;
  title: string;
  bpm: number;
  division: number;
  lanes: number;
  bars: number;
  beatMs: number;
  /** End of the last bar, ms. */
  lengthMs: number;
  notes: Note[];
  /** Rows as authored, bar separators included (for tooling and observation). */
  source: string[];
}

export class ChartError extends Error {
  readonly file: string;
  readonly problems: string[];
  constructor(file: string, problems: string[]) {
    super(`${file}: ${problems.length} problem(s)\n  - ${problems.join('\n  - ')}`);
    this.name = 'ChartError';
    this.file = file;
    this.problems = problems;
  }
}

/** Parse and validate a chart. Throws ChartError listing every problem found. */
export function parseChart(text: string, id: string): ChartData {
  const problems: string[] = [];
  const header: Record<string, string> = {};
  const bars: { line: number; rows: { line: number; text: string }[] }[] = [];
  let cur: { line: number; rows: { line: number; text: string }[] } | null = null;
  const source: string[] = [];

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/\s+$/, '');
    const n = i + 1;
    if (line.startsWith(';')) {
      const m = /^;\s*([a-z]+)\s*:\s*(.+)$/.exec(line);
      if (m?.[1] && m[2] && ['title', 'bpm', 'division'].includes(m[1])) {
        if (m[1] in header) problems.push(`line ${n}: '${m[1]}' given twice`);
        header[m[1]] = m[2].trim();
      }
      return;
    }
    if (line === '') return;
    source.push(line);
    if (/^-+$/.test(line)) {
      if (!cur || cur.rows.length === 0) problems.push(`line ${n}: empty bar`);
      else bars.push(cur);
      cur = null;
      return;
    }
    cur ??= { line: n, rows: [] };
    cur.rows.push({ line: n, text: line });
  });
  if (cur !== null) {
    const open: { line: number; rows: unknown[] } = cur;
    problems.push(`line ${open.line}: last bar is not closed with a line of dashes`);
  }

  const bpm = Number(header.bpm);
  if (!header.bpm) problems.push("missing '; bpm: N' header");
  else if (!Number.isFinite(bpm) || bpm < CHART_LIMITS.minBpm || bpm > CHART_LIMITS.maxBpm)
    problems.push(`bpm must be ${CHART_LIMITS.minBpm}..${CHART_LIMITS.maxBpm}, found '${header.bpm}'`);
  const division = Number(header.division);
  if (!header.division) problems.push("missing '; division: N' header (rows per beat: 1, 2 or 4)");
  else if (!CHART_LIMITS.divisions.includes(division)) problems.push(`division must be 1, 2 or 4, found '${header.division}'`);

  const lanes = CHART_LIMITS.lanes;
  const rowsPerBar = CHART_LIMITS.beatsPerBar * (CHART_LIMITS.divisions.includes(division) ? division : 1);
  const beatMs = 60000 / (Number.isFinite(bpm) && bpm > 0 ? bpm : 120);
  const notes: Note[] = [];
  bars.forEach((bar, b) => {
    if (bar.rows.length !== rowsPerBar)
      problems.push(`bar ${b + 1} (line ${bar.line}): has ${bar.rows.length} rows, expected ${rowsPerBar} (4 beats x division ${division || '?'})`);
    bar.rows.forEach((row, r) => {
      if (row.text.length !== lanes) problems.push(`line ${row.line}: row is ${row.text.length} wide, expected ${lanes} (one character per lane)`);
      for (let lane = 0; lane < row.text.length; lane++) {
        const ch = row.text[lane];
        if (ch === '.') continue;
        if (ch !== 'x') {
          problems.push(`line ${row.line} col ${lane + 1}: unknown character '${ch}' (use 'x' for a note, '.' for empty)`);
          continue;
        }
        if (lane >= lanes) continue;
        const beat = b * CHART_LIMITS.beatsPerBar + r / (division || 1);
        notes.push({ index: 0, lane, bar: b + 1, beat, ms: beat * beatMs });
      }
    });
  });

  if (bars.length === 0) problems.push('no bars');
  if (notes.length < CHART_LIMITS.minNotes) problems.push(`needs at least ${CHART_LIMITS.minNotes} notes, found ${notes.length}`);
  const lengthMs = bars.length * CHART_LIMITS.beatsPerBar * beatMs;
  if (lengthMs > CHART_LIMITS.maxSeconds * 1000)
    problems.push(`song is ${(lengthMs / 1000).toFixed(1)} s long; the limit is ${CHART_LIMITS.maxSeconds} s`);

  notes.sort((a, b) => a.ms - b.ms || a.lane - b.lane);
  notes.forEach((n, i) => (n.index = i));
  const lastInLane = new Map<number, Note>();
  for (const n of notes) {
    const prev = lastInLane.get(n.lane);
    if (prev && n.ms - prev.ms < CHART_LIMITS.minSameLaneGapMs - 1e-9)
      problems.push(
        `lane ${n.lane + 1}: notes at bar ${prev.bar} beat ${fmtBeat(prev.beat)} and bar ${n.bar} beat ${fmtBeat(n.beat)} are ` +
          `${(n.ms - prev.ms).toFixed(0)} ms apart; one lane needs >= ${CHART_LIMITS.minSameLaneGapMs} ms between notes`,
      );
    lastInLane.set(n.lane, n);
  }

  if (problems.length > 0) throw new ChartError(id, problems);
  return {
    id,
    title: header.title ?? id,
    bpm,
    division,
    lanes,
    bars: bars.length,
    beatMs,
    lengthMs,
    notes,
    source,
  };
}

function fmtBeat(beat: number): string {
  const inBar = (beat % CHART_LIMITS.beatsPerBar) + 1;
  return Number.isInteger(inBar) ? String(inBar) : inBar.toFixed(2);
}
