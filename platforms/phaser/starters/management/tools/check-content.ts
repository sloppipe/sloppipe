// Validate the economy without a full build: `npm run content` (or `node tools/check-content.ts FILE`).
import { readFileSync } from 'node:fs';
import { EconomyError, parseEconomy, unitCost } from '../src/logic/economy.ts';

const file = process.argv[2] ?? 'economy/economy.json';
try {
  const eco = parseEconomy(JSON.parse(readFileSync(file, 'utf8')), file);
  console.log(`ok   ${file}: "${eco.name}" ${eco.days} days, ${eco.goods.length} goods, start ${eco.startCash}, rent ${eco.rentPerDay}/day`);
  for (const g of eco.goods) console.log(`     ${g.id.padEnd(8)} cost ${unitCost(eco, g).toFixed(2)}  fair ${g.fairPrice}  bake ${g.bakeTicks} ticks`);
} catch (err) {
  console.error(err instanceof EconomyError ? `FAIL ${err.message}` : `FAIL ${file}: ${(err as Error).message}`);
  process.exit(1);
}
