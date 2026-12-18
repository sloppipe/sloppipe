// Loads and validates content/ from disk (Node side: logic tests, tools). The browser build gets
// the same validated object from the vite plugin.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseContent, type Content, type RawContent } from '../../src/logic/content.ts';

export function readRaw(dir = join(import.meta.dirname, '..', '..', 'content')): RawContent {
  const json = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown;
  return { enemies: json('enemies.json'), upgrades: json('upgrades.json'), unlocks: json('unlocks.json'), run: json('run.json'), rooms: readFileSync(join(dir, 'rooms.txt'), 'utf8') };
}

export function loadContent(dir?: string): Content {
  return parseContent(readRaw(dir));
}
