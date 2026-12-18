// Hand-authored pixel art as text. One character per pixel, '.' is transparent.
// Edit these grids directly; tests/logic/sprites.test.ts checks sizes and palette use.

export const PALETTE: Record<string, string> = {
  r: '#b8321c', // ember red
  o: '#ff6f1f', // orange
  y: '#ffc93c', // yellow
  w: '#fff3c4', // white-hot
  k: '#24121c', // eyes
  b: '#c99a2e', // brass
  d: '#6b4a1a', // dark brass
  g: '#2c3a5e', // cold glass
  l: '#ffe7a0', // lit glass
};

export interface SpriteDef {
  w: number;
  h: number;
  frames: Record<string, string[]>;
}

const BODY = [
  '...royyyor..',
  '..royywyyor.',
  '..roywwwyor.',
  '..rokwwkyor.',
  '..roywwwyor.',
  '..royywyyor.',
  '..rooyyyoor.',
  '...rooooor..',
  '....rrrrr...',
];

const TIP_A = ['......r.....', '.....ror....', '.....roo....', '....rooyr...', '....royyo...'];
const TIP_B = ['.....r......', '....ror.....', '....oor.....', '...ryoor....', '...oyyor....'];
const TIP_RUN = ['...r........', '...ror......', '....roo.....', '....rooyr...', '....royyo...'];
const TIP_AIR = ['.....rr.....', '.....ro.....', '....rooo....', '....royo....', '....royyo...'];

const LEGS_STAND = ['....r...r...', '....r...r...'];
const LEGS_RUN_A = ['...r....r...', '..r......r..'];
const LEGS_RUN_B = ['.....rr.....', '.....rr.....'];
const LEGS_AIR = ['...rr..rr...', '............'];

/** Kindle, the ember. 12x16, faces right (flip for left). */
export const KINDLE: SpriteDef = {
  w: 12,
  h: 16,
  frames: {
    idle0: [...TIP_A, ...BODY, ...LEGS_STAND],
    idle1: [...TIP_B, ...BODY, ...LEGS_STAND],
    run0: [...TIP_RUN, ...BODY, ...LEGS_RUN_A],
    run1: [...TIP_RUN, ...BODY, ...LEGS_RUN_B],
    air: [...TIP_AIR, ...BODY, ...LEGS_AIR],
  },
};

/** A spark to collect. 8x8, two twinkle frames. */
export const SPARK: SpriteDef = {
  w: 8,
  h: 8,
  frames: {
    a: ['...w....', '...y....', '..yyy...', 'wyywyyw.', '..yyy...', '...y....', '...w....', '........'],
    b: ['........', '...y....', '..yyy...', '.yywyy..', '..yyy...', '...y....', '........', '........'],
  },
};

const LANTERN_TOP = ['......dddd......', '.....d....d.....', '......dddd......', '....bbbbbbbb....', '...bddddddddb...'];
const LANTERN_BASE = [
  '...bddddddddb...',
  '....bbbbbbbb....',
  '.....bddddb.....',
  '....bbbbbbbb....',
  '...bbbbbbbbbb...',
  '...dddddddddd...',
  '...dddddddddd...',
];
const GLASS = '...bggggggggb...';

function lanternGlass(lit: boolean): string[] {
  const flame = lit
    ? ['...bgggyygggb...', '...bggyooyggb...', '...bggoyyoggb...', '...bggoyyoggb...', '...bgggoogggb...']
    : [GLASS, GLASS, GLASS, GLASS, '...bgggddgggb...'];
  const rows = [GLASS, GLASS, GLASS, GLASS, ...flame, GLASS, GLASS, GLASS];
  return lit ? rows.map((r) => r.replaceAll('g', 'l')) : rows;
}

/** The goal lantern. 16x24, unlit and lit. */
export const LANTERN: SpriteDef = {
  w: 16,
  h: 24,
  frames: {
    unlit: [...LANTERN_TOP, ...lanternGlass(false), ...LANTERN_BASE],
    lit: [...LANTERN_TOP, ...lanternGlass(true), ...LANTERN_BASE],
  },
};

export const ALL_SPRITES = { KINDLE, SPARK, LANTERN } as const;
