// Loads Google Apps Script source files into a bare V8 context so Node can call them.
//
// The .gs files have no import / export, so the same text runs unchanged in Apps Script.
// The context starts empty on purpose: Apps Script has no URL class, no fetch, no timers
// and no Node globals, so code that reaches for one fails here instead of in the sheet.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = dirname(fileURLToPath(import.meta.url));

export function loadGs(files, sandbox = {}) {
  const context = vm.createContext(sandbox);
  for (const file of files) {
    vm.runInContext(readFileSync(join(ROOT, file), 'utf8'), context, { filename: file });
  }
  return context;
}
