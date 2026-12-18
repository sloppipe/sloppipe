// Validate content/ and print what is in it: node tools/check-content.ts
import { ContentError, goalText, unlockText } from '../src/logic/content.ts';
import { fmt } from '../src/logic/num.ts';
import { priceAt } from '../src/logic/rules.ts';
import { loadContent } from '../tests/support/content.ts';

try {
  const c = loadContent();
  console.log(`content ok (${c.fingerprint}): ${c.generators.length} creatures, ${c.upgrades.length} upgrades, ${c.perks.length} perks, ${c.goals.length} goals`);
  for (const g of c.generators) console.log(`  ${g.name.padEnd(14)} price ${fmt(g.cost, 'up').padStart(6)} (x${g.growth} each; #25 ${fmt(priceAt(g, 24, 1), 'up')})  +${fmt(g.rate, 'near')}/s`);
  for (const u of c.upgrades) console.log(`  ${u.name.padEnd(22)} ${fmt(u.cost, 'up').padStart(6)}  ${u.text}  [${unlockText(c, u.unlock, (n) => fmt(n, 'up'))}]`);
  for (const p of c.perks) console.log(`  ${p.name.padEnd(22)} ${String(p.cost).padStart(3)} stars  ${p.text}`);
  c.goals.forEach((g, i) => console.log(`  ${String(i + 1).padStart(2)}. ${goalText(c, g.need, (n) => fmt(n, 'up'))}`));
} catch (e) {
  if (e instanceof ContentError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
