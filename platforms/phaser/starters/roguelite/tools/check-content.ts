// Validate content/ without a full build: `npm run content`.
import { ContentError } from '../src/logic/content.ts';
import { loadContent } from '../tests/support/content.ts';

try {
  const c = loadContent();
  console.log(`ok   "${c.title}": ${c.enemies.length} enemies, ${c.upgrades.length} upgrades, ${c.unlocks.length} unlocks, ${c.rooms.length} rooms, ${c.floors.length} floors`);
  for (const m of c.modes) console.log(`     mode ${m.id.padEnd(8)} ${m.floors.join(' > ')}`);
} catch (err) {
  console.error(err instanceof ContentError ? `FAIL ${err.message}` : `FAIL ${(err as Error).message}`);
  process.exit(1);
}
