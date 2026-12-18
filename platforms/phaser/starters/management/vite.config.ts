/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { parseEconomy } from './src/logic/economy.ts';
import { pwa } from './tools/pwa.ts';

/**
 * economy/*.json imported with `?economy` is parsed and validated at build time (ids, recipes,
 * prices, one customer count per day, a reachable win). An invalid economy fails the build with
 * every problem listed.
 */
function economy(): Plugin {
  return {
    name: 'crumbworks-economy',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('.json?economy')) return null;
      const file = id.slice(0, -'?economy'.length);
      this.addWatchFile(file);
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(file, 'utf8'));
      } catch (e) {
        throw new Error(`${basename(file)}: not valid JSON (${(e as Error).message})`);
      }
      return `export default ${JSON.stringify(parseEconomy(raw, basename(file)))};`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [economy(), pwa()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
    sourcemap: false,
  },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  test: {
    include: ['tests/logic/**/*.test.ts'],
    environment: 'node',
  },
});
