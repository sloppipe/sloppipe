/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { parseContent } from './src/logic/content.ts';
import { pwa } from './tools/pwa.ts';

/**
 * `virtual:content` is content/*.json parsed and validated together at build time (ids, card
 * effects and targets, enemy moves, charm hooks, events, acts and encounters). Invalid content
 * fails the build with every problem listed.
 */
function content(): Plugin {
  const dir = join(import.meta.dirname, 'content');
  const files = ['cards.json', 'enemies.json', 'charms.json', 'events.json', 'run.json'];
  return {
    name: 'tidewright-content',
    enforce: 'pre',
    resolveId(id) {
      return id === 'virtual:content' ? '\0virtual:content' : null;
    },
    load(id) {
      if (id !== '\0virtual:content') return null;
      for (const f of files) this.addWatchFile(join(dir, f));
      const json = (f: string): unknown => {
        try {
          return JSON.parse(readFileSync(join(dir, f), 'utf8'));
        } catch (e) {
          throw new Error(`content/${f}: not valid JSON (${(e as Error).message})`);
        }
      };
      const parsed = parseContent({ cards: json('cards.json'), enemies: json('enemies.json'), charms: json('charms.json'), events: json('events.json'), run: json('run.json') });
      return `export default ${JSON.stringify(parsed)};`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [content(), pwa()],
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
    testTimeout: 120_000,
  },
});
