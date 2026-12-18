/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { parseChart } from './src/logic/chart.ts';
import { pwa } from './tools/pwa.ts';

/**
 * charts/*.txt imported with `?chart` are parsed and validated at build time (tempo, bar lengths,
 * lane width, same-lane spacing). An invalid chart fails the build with every problem listed.
 */
function charts(): Plugin {
  return {
    name: 'pulse-relay-charts',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('.txt?chart')) return null;
      const file = id.slice(0, -'?chart'.length);
      this.addWatchFile(file);
      const data = parseChart(readFileSync(file, 'utf8'), basename(file, '.txt'));
      return `export default ${JSON.stringify(data)};`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [charts(), pwa()],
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
