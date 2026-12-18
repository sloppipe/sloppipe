/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { parseContent } from './src/logic/content.ts';
import { pwa } from './tools/pwa.ts';

/**
 * `virtual:content` is content/*.json parsed and validated together at build time (creatures,
 * upgrades and their unlocks, star perks, the goal chain, the rules). Invalid content fails the
 * build with every problem listed.
 */
function content(): Plugin {
  const dir = join(import.meta.dirname, 'content');
  const files = ['generators', 'upgrades', 'perks', 'goals', 'game'];
  return {
    name: 'lumenfold-content',
    enforce: 'pre',
    resolveId(id) {
      return id === 'virtual:content' ? '\0virtual:content' : null;
    },
    load(id) {
      if (id !== '\0virtual:content') return null;
      for (const f of files) this.addWatchFile(join(dir, `${f}.json`));
      const json = (f: string): unknown => {
        try {
          return JSON.parse(readFileSync(join(dir, `${f}.json`), 'utf8'));
        } catch (e) {
          throw new Error(`content/${f}.json: not valid JSON (${(e as Error).message})`);
        }
      };
      const parsed = parseContent({ generators: json('generators'), upgrades: json('upgrades'), perks: json('perks'), goals: json('goals'), game: json('game') });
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
