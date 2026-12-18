/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { parseLevel } from './src/logic/level.ts';
import { pwa } from './tools/pwa.ts';

/**
 * levels/*.txt imported with `?level` are parsed and validated at build time (spawn, goal,
 * collision rules, rectangular rows). An invalid level fails the build with every problem listed.
 */
function levels(): Plugin {
  return {
    name: 'kindle-levels',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('.txt?level')) return null;
      const file = id.slice(0, -'?level'.length);
      this.addWatchFile(file);
      const data = parseLevel(readFileSync(file, 'utf8'), basename(file, '.txt'));
      return `export default ${JSON.stringify(data)};`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [levels(), pwa()],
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
