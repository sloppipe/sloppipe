// The persistent profile: what survives permadeath. Banked amber, owned unlocks and a few
// records. Pure functions; the scene stores the result with the storage helper.

import type { Content } from './content.ts';
import type { RunSummary } from './sim.ts';

export const PROFILE_VERSION = 1;

export interface Profile {
  version: number;
  amber: number;
  unlocked: string[];
  runs: number;
  wins: number;
  bestFloor: number;
  tutorialDone: boolean;
}

export function newProfile(): Profile {
  return { version: PROFILE_VERSION, amber: 0, unlocked: [], runs: 0, wins: 0, bestFloor: 0, tutorialDone: false };
}

/** Accept a stored profile only if it has the right shape; otherwise start fresh. */
export function readProfile(raw: unknown, content: Content): Profile {
  const p = raw as Partial<Profile> | null;
  if (!p || typeof p !== 'object' || p.version !== PROFILE_VERSION) return newProfile();
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
  const known = new Set(content.unlocks.map((u) => u.id));
  return {
    version: PROFILE_VERSION,
    amber: int(p.amber),
    unlocked: Array.isArray(p.unlocked) ? p.unlocked.filter((u): u is string => typeof u === 'string' && known.has(u)) : [],
    runs: int(p.runs),
    wins: int(p.wins),
    bestFloor: int(p.bestFloor),
    tutorialDone: p.tutorialDone === true,
  };
}

/** Bank a finished run (won or dead). Returns the new profile. */
export function bankRun(p: Profile, s: RunSummary): Profile {
  return {
    ...p,
    amber: p.amber + s.amber,
    runs: p.runs + 1,
    wins: p.wins + (s.result === 'won' ? 1 : 0),
    bestFloor: Math.max(p.bestFloor, s.floorReached),
    tutorialDone: true,
  };
}

export type BuyResult = { ok: true; profile: Profile } | { ok: false; reason: string };

export function buyUnlock(p: Profile, content: Content, id: string): BuyResult {
  const u = content.unlocks.find((x) => x.id === id);
  if (!u) return { ok: false, reason: 'unknown unlock' };
  if (p.unlocked.includes(id)) return { ok: false, reason: 'already owned' };
  if (p.amber < u.cost) return { ok: false, reason: `needs ${u.cost} amber` };
  return { ok: true, profile: { ...p, amber: p.amber - u.cost, unlocked: [...p.unlocked, id] } };
}
