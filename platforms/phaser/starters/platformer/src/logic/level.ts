// Level text format -> validated level data. Pure: used by the build (vite plugin), the CLI check,
// the game and the logic tests. One authoritative source per level: levels/*.txt.

export const TILE = 16;

export const Cell = { Air: 0, Rock: 1, Spikes: 2 } as const;
export type Cell = (typeof Cell)[keyof typeof Cell];

export interface Point {
  col: number;
  row: number;
}

export interface LevelData {
  id: string;
  name: string;
  cols: number;
  rows: number;
  /** Row-major cells, length cols * rows. */
  cells: Cell[];
  spawn: Point;
  goal: Point;
  sparks: Point[];
  /** The source rows exactly as authored (for read-only observation and tooling). */
  source: string[];
}

export class LevelError extends Error {
  readonly file: string;
  readonly problems: string[];
  constructor(file: string, problems: string[]) {
    super(`${file}: ${problems.length} problem(s)\n  - ${problems.join('\n  - ')}`);
    this.name = 'LevelError';
    this.file = file;
    this.problems = problems;
  }
}

export const LEGEND: Record<string, string> = {
  '#': 'rock',
  '.': 'air',
  P: 'spawn (exactly one)',
  G: 'lantern goal (exactly one)',
  o: 'spark, +100',
  '^': 'spikes',
};

export const LIMITS = { minCols: 30, maxCols: 1000, minRows: 12, maxRows: 64 } as const;

/** Parse and validate a level. Throws LevelError listing every problem found. */
export function parseLevel(text: string, id: string): LevelData {
  const problems: string[] = [];
  let name = id;
  const rowsText: { line: number; text: string }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/\s+$/, '');
    if (line.startsWith(';')) {
      const m = /^;\s*name:\s*(.+)$/.exec(line);
      if (m?.[1]) name = m[1].trim();
      return;
    }
    if (line === '') return;
    rowsText.push({ line: i + 1, text: line });
  });

  const rows = rowsText.length;
  const cols = rowsText[0]?.text.length ?? 0;
  if (rows < LIMITS.minRows || rows > LIMITS.maxRows)
    problems.push(`needs ${LIMITS.minRows}..${LIMITS.maxRows} rows, found ${rows}`);
  if (cols < LIMITS.minCols || cols > LIMITS.maxCols)
    problems.push(`needs ${LIMITS.minCols}..${LIMITS.maxCols} columns, found ${cols}`);

  const cells: Cell[] = new Array<Cell>(rows * cols).fill(Cell.Air);
  const spawns: Point[] = [];
  const goals: Point[] = [];
  const sparks: Point[] = [];
  const spikes: Point[] = [];

  rowsText.forEach(({ line, text: rowText }, row) => {
    if (rowText.length !== cols)
      problems.push(`line ${line}: row is ${rowText.length} wide, expected ${cols} (rows must be rectangular)`);
    for (let col = 0; col < Math.min(cols, rowText.length); col++) {
      const ch = rowText[col] ?? '.';
      const at = { col, row };
      switch (ch) {
        case '#':
          cells[row * cols + col] = Cell.Rock;
          break;
        case '.':
          break;
        case '^':
          cells[row * cols + col] = Cell.Spikes;
          spikes.push(at);
          break;
        case 'P':
          spawns.push(at);
          break;
        case 'G':
          goals.push(at);
          break;
        case 'o':
          sparks.push(at);
          break;
        default:
          problems.push(`line ${line} col ${col + 1}: unknown character '${ch}' (legend: ${Object.keys(LEGEND).join(' ')})`);
      }
    }
  });

  const cellAt = (col: number, row: number): Cell =>
    col < 0 || col >= cols || row < 0 || row >= rows ? Cell.Air : (cells[row * cols + col] ?? Cell.Air);
  const where = (p: Point) => `row ${p.row + 1} col ${p.col + 1}`;

  if (spawns.length !== 1) problems.push(`needs exactly one spawn 'P', found ${spawns.length}`);
  if (goals.length !== 1) problems.push(`needs exactly one goal 'G', found ${goals.length}`);
  if (sparks.length < 1) problems.push(`needs at least one spark 'o'`);

  for (const p of spawns) {
    if (cellAt(p.col, p.row + 1) !== Cell.Rock) problems.push(`spawn at ${where(p)} must stand on rock (the cell below)`);
    if (p.row === 0 || cellAt(p.col, p.row - 1) === Cell.Rock)
      problems.push(`spawn at ${where(p)} needs air above it (the player is nearly a tile tall)`);
    if (p.col === 0 || p.col === cols - 1) problems.push(`spawn at ${where(p)} is on the level edge`);
  }
  for (const g of goals) {
    if (cellAt(g.col, g.row + 1) !== Cell.Rock) problems.push(`goal at ${where(g)} must stand on rock (the cell below)`);
    if (spawns[0] && spawns[0].col === g.col && spawns[0].row === g.row) problems.push('goal and spawn overlap');
  }
  for (const s of spikes) {
    if (cellAt(s.col, s.row + 1) !== Cell.Rock) problems.push(`spikes at ${where(s)} must sit on rock`);
  }
  // The left and right edges must be walls in the spawn's row, so the player can't walk off-map.
  if (spawns[0] && rows > 0) {
    const r = spawns[0].row;
    if (cellAt(0, r) !== Cell.Rock || cellAt(cols - 1, r) !== Cell.Rock)
      problems.push(`the first and last columns must be rock in the spawn row (row ${r + 1})`);
  }

  if (problems.length > 0) throw new LevelError(id, problems);
  return {
    id,
    name,
    cols,
    rows,
    cells,
    spawn: spawns[0]!,
    goal: goals[0]!,
    sparks,
    source: rowsText.map((r) => r.text),
  };
}

export function cellAt(level: LevelData, col: number, row: number): Cell {
  if (col < 0 || col >= level.cols) return Cell.Rock; // side walls are implicit
  if (row < 0 || row >= level.rows) return Cell.Air; // open above and below (below = pit)
  return level.cells[row * level.cols + col] ?? Cell.Air;
}
