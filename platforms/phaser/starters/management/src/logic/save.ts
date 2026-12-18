// Save format: versioned JSON. The whole Sim is plain data (RNG state included), so a save is the
// state itself plus the schema version and the economy fingerprint it was made with.
//
// Changing the Sim shape? Bump SAVE_SCHEMA and add a migration from the previous version below;
// old saves then load through the chain, and saves from a newer build are refused, not guessed at.

import type { Economy } from './economy.ts';
import type { Sim } from './sim.ts';

export const SAVE_SCHEMA = 1;
export const SAVE_KEY = 'crumbworks.save';

export interface SaveFile {
  schema: number;
  economy: string;
  sim: Sim;
}

/** Version n -> n + 1. Example kept for the next agent: version 0 saves had no `days` history. */
const MIGRATIONS: Record<number, (s: Record<string, unknown>) => Record<string, unknown>> = {
  0: (s) => ({ ...s, sim: { ...(s.sim as object), days: [] }, schema: 1 }),
};

export function serialize(sim: Sim, eco: Economy): string {
  const file: SaveFile = { schema: SAVE_SCHEMA, economy: eco.fingerprint, sim };
  return JSON.stringify(file);
}

export type LoadResult = { ok: true; sim: Sim } | { ok: false; reason: string };

export function deserialize(text: string, eco: Economy): LoadResult {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'save is not valid JSON' };
  }
  if (!raw || typeof raw !== 'object' || typeof raw.schema !== 'number') return { ok: false, reason: 'not a save file' };
  if (raw.schema > SAVE_SCHEMA) return { ok: false, reason: `save is from a newer version (schema ${raw.schema}, this build reads ${SAVE_SCHEMA})` };
  while ((raw.schema as number) < SAVE_SCHEMA) {
    const m = MIGRATIONS[raw.schema as number];
    if (!m) return { ok: false, reason: `no migration from schema ${raw.schema}` };
    raw = m(raw);
  }
  if (raw.economy !== eco.fingerprint) return { ok: false, reason: 'save was made with a different economy (economy.json changed)' };
  const sim = raw.sim as Sim;
  const problem = check(sim, eco);
  if (problem) return { ok: false, reason: `save is damaged: ${problem}` };
  return { ok: true, sim };
}

function check(s: Sim, eco: Economy): string | null {
  if (!s || typeof s !== 'object') return 'no game state';
  const ints: [string, unknown][] = [
    ['seed', s.seed],
    ['rng', s.rng],
    ['day', s.day],
    ['tick', s.tick],
    ['cash', s.cash],
    ['rep', s.rep],
  ];
  for (const [k, v] of ints) if (typeof v !== 'number' || !Number.isInteger(v)) return `${k} is not a whole number`;
  if (!['morning', 'open', 'evening', 'ended'].includes(s.phase)) return 'unknown phase';
  if (s.day < 1 || s.day > eco.days) return 'day out of range';
  for (const i of eco.ingredients) if (!Number.isInteger(s.stock?.[i.id]) || s.stock[i.id]! < 0) return `stock of ${i.id}`;
  for (const g of eco.goods) {
    if (!Number.isInteger(s.shelf?.[g.id]) || s.shelf[g.id]! < 0) return `shelf of ${g.id}`;
    if (!Number.isInteger(s.prices?.[g.id])) return `price of ${g.id}`;
  }
  if (!Array.isArray(s.queue) || !Array.isArray(s.oven) || s.oven.length !== eco.ovenSlots) return 'oven or queue';
  if (!Array.isArray(s.schedule) || !Array.isArray(s.line) || !Array.isArray(s.days)) return 'customers';
  if (!s.ledger || !s.flows || !s.today) return 'ledger';
  return null;
}
