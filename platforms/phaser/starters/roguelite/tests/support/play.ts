// Plays whole runs in Node with the bot: used by the logic tests and the balance tool.
import { choose, createRun, step, summary, type RunConfig, type RunSummary, type Sim, type SimEvent } from '../../src/logic/sim.ts';
import type { Content } from '../../src/logic/content.ts';
import { createBot, type BotView } from './bot.ts';

export interface Played {
  sim: Sim;
  summary: RunSummary;
  events: SimEvent[];
}

/** Bot plays one run to the end (or `maxTicks`). `keep` collects the events of these types. */
export function playRun(content: Content, cfg: RunConfig, opts: { explore?: boolean; skill?: number; maxTicks?: number; idle?: boolean; keep?: string[] } = {}): Played {
  const sim = createRun(content, cfg);
  const bot = createBot(opts);
  const max = opts.maxTicks ?? 60 * 60 * 40;
  const keep = new Set(opts.keep ?? []);
  const events: SimEvent[] = [];
  const take = (ev: SimEvent[]) => {
    for (const e of ev) if (keep.has(e.type)) events.push(e);
  };
  while ((sim.phase === 'play' || sim.phase === 'choice') && sim.tick < max) {
    const d = bot.decide(sim as unknown as BotView);
    if (sim.phase === 'choice') {
      take(choose(content, sim, d.choose ?? 0));
      continue;
    }
    // `idle`: walks into the next fight, then stands still and never throws (a losing player).
    const freeze = opts.idle && (sim.enemies.length > 0 || sim.spores.length > 0);
    take(step(content, sim, freeze ? { x: 0, y: 0, fire: false, dash: false } : { x: d.x, y: d.y, fire: opts.idle ? false : d.fire, dash: opts.idle ? false : d.dash }));
  }
  return { sim, summary: summary(content, sim), events };
}
