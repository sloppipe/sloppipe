// Plays whole runs with the bot (no browser): used by the logic tests and tools/balance.ts.
import type { Content } from '../../src/logic/content.ts';
import { act, createRun, summary, type Action, type Run, type RunConfig, type RunEvent, type RunSummary } from '../../src/logic/run.ts';
import { createBot } from './bot.ts';

export interface Played {
  run: Run;
  summary: RunSummary;
  actions: Action[];
  events: RunEvent[];
}

/** `passive`: a losing player who ends every turn without playing a card. */
export function playRun(content: Content, cfg: RunConfig, opts: { skill?: number; passive?: boolean; maxActions?: number } = {}): Played {
  const run = createRun(content, cfg);
  const bot = createBot(content, opts.skill ?? 1, cfg.seed);
  const actions: Action[] = [];
  const events: RunEvent[] = [];
  for (let i = 0; i < (opts.maxActions ?? 20_000) && run.phase !== 'won' && run.phase !== 'lost'; i++) {
    let a = bot.decide(run);
    if (opts.passive && run.phase === 'battle') a = { t: 'end' };
    actions.push(a);
    const ev = act(content, run, a);
    const err = ev.find((e) => e.type === 'error');
    if (err) throw new Error(`bot made an invalid move ${JSON.stringify(a)} in ${run.phase}: ${JSON.stringify(err)}`);
    events.push(...ev);
  }
  return { run, summary: summary(content, run), actions, events };
}

/** Minutes a person would take, roughly: 4 s per card, 3 s per end of turn, 20 s per map node
 * (choosing it, then its reward, shop, rest or event screen). An estimate, not a measurement. */
export function humanMinutes(p: Played): number {
  const s = p.summary.stats;
  return Math.round((s.cardsPlayed * 4 + s.turns * 3 + s.nodes * 20) / 6) / 10;
}
