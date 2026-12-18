// Validate content/ and print what is in it: node tools/check-content.ts
import { ContentError } from '../src/logic/content.ts';
import { cardText } from '../src/logic/text.ts';
import { loadContent } from '../tests/support/content.ts';

try {
  const c = loadContent();
  const by = (k: string) => c.cards.filter((x) => x.type === k).length;
  console.log(`content ok (${c.fingerprint}): ${c.cards.length} cards (${by('attack')} attack, ${by('defence')} defence, ${by('status')} status, ${by('utility')} utility), ${c.enemies.length} foes, ${c.charms.length} charms, ${c.events.length} events, ${c.acts.length} acts`);
  for (const card of c.cards) console.log(`  ${card.name.padEnd(20)} ${String(card.cost)}  ${card.type.padEnd(8)} ${cardText(c, card)}`);
} catch (e) {
  if (e instanceof ContentError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
