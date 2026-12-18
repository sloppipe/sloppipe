// A bot player for balance runs and the browser tests. It decides one Action at a time from the
// run and the content, and uses the real reducer on copies of the run to judge each play, so it
// keeps working when the cards change. `skill` 1 plays its best; lower skill sometimes plays a
// random card, picks rewards at random and takes more risks on the map.

import type { Content } from '../../src/logic/content.ts';
import { act, cardCost, cardDef, choices, incoming, optionAllowed, type Action, type Run } from '../../src/logic/run.ts';

export interface Bot {
  decide(run: Run): Action;
}

const clone = (r: Run): Run => JSON.parse(JSON.stringify(r)) as Run;

function chance(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** How good a battle position is for the player (higher is better). */
function score(content: Content, r: Run): number {
  if (r.phase === 'lost') return -10_000;
  if (r.phase !== 'battle') return 10_000 + r.hp * 10;
  const b = r.battle!;
  const foeHp = b.foes.reduce((s, f) => s + f.hp + f.block * 0.5, 0);
  const dmgIn = Math.max(0, incoming(content, r) - b.player.block);
  const danger = r.hp - dmgIn <= 0 ? 400 : 0;
  const debuffs = b.foes.reduce((s, f) => s + (f.status.brine * (f.status.brine + 1)) / 4 + f.status.soaked * 3 + f.status.frayed * 1.5, 0);
  const buffs = b.player.status.swell * 5 + b.player.status.ballast * 4 + b.player.status.moored * 2;
  const lowHp = r.hp < r.maxHp * 0.4 ? 1.8 : 1.2;
  const p = b.player.status;
  const hurting = (p.brine * (p.brine + 1)) / 2 + p.soaked * 3 + p.frayed * 2;
  return -hurting - foeHp - b.foes.length * 6 - dmgIn * lowHp - danger + debuffs + buffs + r.hp * 1.5 + b.hand.length * 1.5 + b.energy * 0.5;
}

const RATING: Record<string, number> = { rare: 3, uncommon: 2, common: 1, starter: 0, token: 0 };

export function createBot(content: Content, skill = 1, salt = 0): Bot {
  let n = 0;
  const sloppy = () => chance(salt, n++) > skill;

  /** Every legal play from here, with the position after it. */
  function options(run: Run): { a: Action; after: Run }[] {
    const b = run.battle!;
    const out: { a: Action; after: Run }[] = [];
    const seen = new Set<string>();
    for (const c of b.hand) {
      if (cardCost(content, c) > b.energy) continue;
      const targets = cardDef(content, c.id).target === 'foe' ? b.foes.map((f) => f.uid) : [undefined];
      for (const t of targets) {
        // Identical cards give identical positions: try each (card, refit, target) once.
        const k = `${c.id}${c.plus ? '+' : ''}@${t ?? ''}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const a: Action = t === undefined ? { t: 'play', uid: c.uid } : { t: 'play', uid: c.uid, target: t };
        const after = clone(run);
        const ev = act(content, after, a);
        if (!ev.some((e) => e.type === 'error')) out.push({ a, after });
      }
    }
    return out;
  }

  function battle(run: Run): Action {
    const base = score(content, run);
    // Two plies: a play is worth the best of stopping after it or making one more play, so
    // energy and draw cards are judged by what they let you do next.
    const plays = options(run).map(({ a, after }) => {
      let s = score(content, after);
      if (after.phase === 'battle') for (const o of options(after)) s = Math.max(s, score(content, o.after));
      return { a, s };
    });
    if (plays.length === 0) return { t: 'end' };
    if (sloppy()) return plays[Math.floor(chance(salt, n++) * plays.length)]!.a;
    plays.sort((x, y) => y.s - x.s);
    return plays[0]!.s > base - 0.5 ? plays[0]!.a : { t: 'end' };
  }

  function cardValue(id: string, run: Run): number {
    const c = cardDef(content, id);
    const attacks = run.deck.filter((d) => cardDef(content, d.id).type === 'attack').length;
    let v = RATING[c.rarity] ?? 0;
    if (c.type === 'attack' && attacks < run.deck.length / 2) v += 0.5;
    if (c.type === 'utility' && c.effects.some((o) => o.op === 'draw')) v += 0.3;
    if (c.target === 'all') v += 0.4;
    return v;
  }

  function map(run: Run): Action {
    const opts = choices(run);
    const frac = run.hp / run.maxHp;
    const want = (k: string): number => {
      switch (k) {
        case 'rest':
          return frac < 0.5 ? 10 : 1;
        case 'elite':
          return frac > 0.75 ? 6 : frac > 0.55 ? 2 : -5;
        case 'fight':
          return frac > 0.35 ? 4 : 1;
        case 'shop':
          return run.gold >= 90 ? 6 : 1;
        case 'event':
          return 3;
        default:
          return 0;
      }
    };
    if (sloppy()) return { t: 'go', node: opts[Math.floor(chance(salt, n++) * opts.length)]! };
    const ranked = [...opts].sort((a, b) => want(run.map.nodes[b]!.kind) - want(run.map.nodes[a]!.kind) || a - b);
    return { t: 'go', node: ranked[0]! };
  }

  function decide(run: Run): Action {
    switch (run.phase) {
      case 'battle':
        return battle(run);
      case 'map':
        return map(run);
      case 'reward': {
        const r = run.reward!;
        if (r.charmChoices.length && !r.charmTaken) return { t: 'takeCharm', index: 0 };
        if (!r.cardsDone) {
          if (run.deck.length >= 24) return { t: 'skipCards' };
          if (sloppy()) return { t: 'takeCard', index: Math.floor(chance(salt, n++) * r.cards.length) };
          let best = 0;
          r.cards.forEach((id, i) => {
            if (cardValue(id, run) > cardValue(r.cards[best]!, run)) best = i;
          });
          return cardValue(r.cards[best]!, run) >= 1 ? { t: 'takeCard', index: best } : { t: 'skipCards' };
        }
        return { t: 'continue' };
      }
      case 'rest':
        return run.hp < run.maxHp * 0.6 || !run.deck.some((c) => !c.plus) ? { t: 'rest' } : { t: 'refit' };
      case 'shop': {
        const s = run.shop!;
        const charm = s.charms.findIndex((c) => !c.sold && c.price <= run.gold);
        if (charm >= 0) return { t: 'buy', kind: 'charm', index: charm };
        const starters = run.deck.filter((c) => cardDef(content, c.id).rarity === 'starter' && cardDef(content, c.id).type === 'attack').length;
        if (!s.removed && s.removePrice <= run.gold && starters > 2) return { t: 'remove' };
        const card = s.cards.findIndex((c) => !c.sold && c.price <= run.gold && cardValue(c.id, run) >= 2);
        if (card >= 0) return { t: 'buy', kind: 'card', index: card };
        return { t: 'leave' };
      }
      case 'event': {
        const e = content.events.find((x) => x.id === run.event)!;
        const safe = e.options.findIndex((o, i) => optionAllowed(content, run, i) && (run.hp > run.maxHp * 0.5 || !o.effects.some((x) => (x.op === 'hp' || x.op === 'maxHp') && x.n < 0)));
        return { t: 'option', index: safe >= 0 ? safe : e.options.findIndex((_, i) => optionAllowed(content, run, i)) };
      }
      case 'pick': {
        const p = run.pick!;
        const order = (id: string) => (cardDef(content, id).rarity === 'starter' ? (cardDef(content, id).type === 'attack' ? 0 : 1) : 2);
        const pool = p.purpose === 'refit' ? run.deck.filter((c) => !c.plus) : run.deck;
        const sorted = [...pool].sort((a, b) => (p.purpose === 'refit' ? order(b.id) - order(a.id) : order(a.id) - order(b.id)) || a.uid - b.uid);
        return sorted[0] ? { t: 'pick', uid: sorted[0].uid } : { t: 'cancel' };
      }
      default:
        return { t: 'continue' };
    }
  }

  return { decide };
}
