// Joins gas/Main.gs and gas/Core.gs into the one file the owner pastes into Apps Script.
// Run: npm run build:overseas-freshness
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './load-gs.mjs';

// Not "dist/": the repo's .gitignore ignores every dist folder, and this file must be committed.
export const DIST = join(ROOT, 'paste', 'overseas-freshness.gs');

export function buildText() {
  const read = (name) => readFileSync(join(ROOT, 'gas', name), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  const main = read('Main.gs');
  const core = read('Core.gs');
  const version = /var FRESHNESS_VERSION = '([^']+)'/.exec(main)?.[1] ?? 'unknown';
  return [
    '/** @OnlyCurrentDoc */',
    `// Overseas listing freshness, version ${version}.`,
    '//',
    '// GENERATED FILE. Do not edit it here: edit scripts/overseas-freshness/gas/*.gs in the',
    '// Curious Tails repo and run "npm run build:overseas-freshness".',
    '//',
    '// To use: paste this whole file into the sheet (Extensions > Apps Script), save,',
    '// choose the function "install" and press Run.',
    '// What it does, its settings and how to switch it off: docs/overseas-listing-freshness.md',
    '',
    '// ===================================== gas/Main.gs =====================================',
    main,
    '',
    '// ===================================== gas/Core.gs =====================================',
    core,
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(dirname(DIST), { recursive: true });
  const text = buildText();
  writeFileSync(DIST, text);
  console.log(`wrote ${DIST} (${text.split('\n').length} lines)`);
}
