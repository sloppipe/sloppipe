// Loads and validates content/ from disk (Node side: logic tests, tools, browser-test driver). The
// browser build gets the same validated object from the vite plugin.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseContent, type Content, type RawContent } from '../../src/logic/content.ts';

export const CONTENT_FILES = ['generators', 'upgrades', 'perks', 'goals', 'game'] as const;

export function readRaw(dir = join(import.meta.dirname, '..', '..', 'content')): RawContent {
  const json = (f: string) => JSON.parse(readFileSync(join(dir, `${f}.json`), 'utf8')) as unknown;
  return { generators: json('generators'), upgrades: json('upgrades'), perks: json('perks'), goals: json('goals'), game: json('game') };
}

export function loadContent(dir?: string): Content {
  return parseContent(readRaw(dir));
}
