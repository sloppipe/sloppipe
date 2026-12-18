// Save format: versioned JSON of the whole State plus the clock time it was saved at.
//
// Loading never trusts the text: it is parsed, migrated from older versions, and every field is
// checked (finite, non-negative, whole where it must be, known ids). Anything wrong returns a
// reason instead of a state, and the game starts fresh with a notice; it never crashes on a save.
// Content changes are tolerated: unknown ids are dropped and new creatures start at zero.
//
// Changing State? Bump SAVE_VERSION and add a migration from the previous version below.

import type { Content } from './content.ts';
import { MAX } from './num.ts';
import { newState, type State } from './rules.ts';

export const SAVE_VERSION = 2;
export const EXPORT_PREFIX = 'LUMENFOLD-SAVE ';

export interface SaveFile {
  v: number;
  savedAt: number;
  state: State;
}

export type Loaded = { ok: true; state: State; savedAt: number; migrated: boolean } | { ok: false; reason: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Version n -> n + 1. Version 1 kept creature counts as an array in content order. */
const MIGRATIONS: Record<number, (c: Content, f: Obj) => Obj> = {
  1: (c, f) => {
    const s = isObj(f.state) ? f.state : {};
    const arr = Array.isArray(s.owned) ? s.owned : [];
    const owned: Record<string, unknown> = {};
    c.generators.forEach((g, i) => (owned[g.id] = arr[i] ?? 0));
    return { v: 2, savedAt: f.savedAt, state: { ...s, owned } };
  },
};

export function serialize(s: State, savedAt: number): string {
  const f: SaveFile = { v: SAVE_VERSION, savedAt, state: s };
  return JSON.stringify(f);
}

export function deserialize(c: Content, text: string): Loaded {
  let f: unknown;
  try {
    f = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'the save is not readable (damaged text)' };
  }
  if (!isObj(f) || typeof f.v !== 'number' || !Number.isInteger(f.v)) return { ok: false, reason: 'the save has no version' };
  if (f.v > SAVE_VERSION) return { ok: false, reason: `the save is from a newer version of the game (v${f.v})` };
  let migrated = false;
  while ((f.v as number) < SAVE_VERSION) {
    const m = MIGRATIONS[f.v as number];
    if (!m) return { ok: false, reason: `the save is too old to read (v${String(f.v)})` };
    f = m(c, f);
    migrated = true;
    if (!isObj(f)) return { ok: false, reason: 'the save could not be upgraded' };
  }
  const savedAt = f.savedAt;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt < 0) return { ok: false, reason: 'the save has no valid time' };
  const checked = check(c, f.state);
  if (typeof checked === 'string') return { ok: false, reason: `the save is damaged (${checked})` };
  return { ok: true, state: checked, savedAt, migrated };
}

function check(c: Content, raw: unknown): State | string {
  if (!isObj(raw)) return 'no game state';
  const s = newState(c);
  const num = (k: keyof State, whole = false): string | null => {
    const v = raw[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX) return `${k} is not a valid number`;
    if (whole && !Number.isInteger(v)) return `${k} is not a whole number`;
    (s as unknown as Obj)[k] = v;
    return null;
  };
  for (const k of ['glow', 'earned', 'total', 'tapGlow', 'playMs', 'awayMs', 'carryMs', 'carryTaps'] as const) {
    const p = num(k);
    if (p) return p;
  }
  for (const k of ['taps', 'stars', 'starsEarned', 'releases', 'goals'] as const) {
    const p = num(k, true);
    if (p) return p;
  }
  if (s.goals > c.goals.length) return 'goals out of range';
  if (s.stars > s.starsEarned) return 'more stars than ever earned';
  if (!isObj(raw.owned)) return 'creature counts missing';
  for (const g of c.generators) {
    const v = raw.owned[g.id] ?? 0;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 1e9) return `count of ${g.id} is not valid`;
    s.owned[g.id] = v;
  }
  if (!Array.isArray(raw.upgrades) || !raw.upgrades.every((x) => typeof x === 'string')) return 'upgrades list is not valid';
  if (!Array.isArray(raw.perks) || !raw.perks.every((x) => typeof x === 'string')) return 'perks list is not valid';
  s.upgrades = c.upgrades.map((u) => u.id).filter((id) => (raw.upgrades as string[]).includes(id));
  s.perks = c.perks.map((p) => p.id).filter((id) => (raw.perks as string[]).includes(id));
  if (typeof raw.finale !== 'boolean') return 'finale flag is not valid';
  s.finale = raw.finale;
  const at = raw.finaleAt;
  if (at !== null && (typeof at !== 'number' || !Number.isFinite(at) || at < 0)) return 'finale time is not valid';
  s.finaleAt = at;
  return s;
}

/** Text a player can copy somewhere safe and paste back with importText. */
export function exportText(s: State, savedAt: number): string {
  return EXPORT_PREFIX + btoa(serialize(s, savedAt));
}

export function importText(c: Content, text: string): Loaded {
  const t = text.trim();
  if (!t) return { ok: false, reason: 'nothing to import' };
  if (t.startsWith(EXPORT_PREFIX)) {
    let json: string;
    try {
      json = atob(t.slice(EXPORT_PREFIX.length).replace(/\s+/g, ''));
    } catch {
      return { ok: false, reason: 'the save text is damaged (not base64)' };
    }
    return deserialize(c, json);
  }
  if (t.startsWith('{')) return deserialize(c, t);
  return { ok: false, reason: `that is not a Lumenfold save (it should start with "${EXPORT_PREFIX.trim()}")` };
}
