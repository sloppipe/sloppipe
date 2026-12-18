// Balance by simulation: node tools/balance.ts [skill ...]
// Plays a fresh game per skill (careful, casual, relaxed by default) to the finale and prints the
// play time, releases, which creatures were ever the best buy, and whether releasing at the first
// offer beats never releasing.
import { loadContent } from '../tests/support/content.ts';
import { SKILLS, simulate } from '../tests/support/bot.ts';

const content = loadContent();
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SKILLS);
const round = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const out: Record<string, unknown> = {};
for (const n of names) {
  const skill = SKILLS[n];
  if (!skill) throw new Error(`unknown skill ${n} (${Object.keys(SKILLS).join(', ')})`);
  const r = simulate(content, skill, { limitMin: 240 });
  out[n] = {
    finished: r.finished,
    minutes: round(r.minutes),
    releases: r.releases,
    starsEarned: r.starsEarned,
    firstOfferMin: round(r.firstOfferMin),
    firstReleaseMin: round(r.firstReleaseMin),
    bestBuyKinds: `${r.bestGens.length}/${content.generators.length}`,
    neverBest: content.generators.map((g) => g.id).filter((id) => !r.bestGens.includes(id)),
    goals: `${r.goals}/${content.goals.length}`,
  };
}
const base = SKILLS.careful!;
const first = simulate(content, { ...base, name: 'release-at-first-offer', release: 'first' }, { limitMin: 240 });
const never = simulate(content, { ...base, name: 'never-release', release: 'never' }, { limitMin: 240 });
out.releaseWorthIt = { atFirstOffer: round(first.minutes), never: never.finished ? round(never.minutes) : `not finished in ${round(never.minutes)} min` };
console.log(JSON.stringify(out, null, 2));
