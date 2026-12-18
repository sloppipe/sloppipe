/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { parseIsland } from './src/logic/island.ts';
import { planTour } from './src/logic/route.ts';

/**
 * levels/*.json imported with `?island` are parsed and validated at build time (spawn, ground,
 * sprockets clear of rocks and zapper sweeps) and the planner must find a safe route to every
 * sprocket. An invalid island fails the build with every problem listed.
 */
function islands(): Plugin {
  return {
    name: 'sprocket-isle-islands',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('.json?island')) return null;
      const file = id.slice(0, -'?island'.length);
      this.addWatchFile(file);
      const island = parseIsland(readFileSync(file, 'utf8'), basename(file));
      planTour(island);
      return `export default ${JSON.stringify(island)};`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [islands()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 3000,
    sourcemap: false,
  },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  test: {
    include: ['tests/logic/**/*.test.ts'],
    environment: 'node',
  },
});
