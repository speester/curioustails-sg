// Read-only outside check of the overseas listing freshness system.
//
// Reads the public sheet feed exactly as scripts/sync-overseas.mjs does and answers one
// question: is every row within the rules? It prints counts only (no link, no puppy ID),
// writes nothing and requests no listing site.
//
// Run:  npm run overseas:freshness -- --shelf-days 21 [--allow-no-price]
// Exit: 0 when every row is within the rules, 1 when not, 2 when the feed cannot be read.
// The rules: every row dated and inside its shelf life, every selling price ending in 88, and
// no row without a selling price (--allow-no-price drops that last one, for NO_PRICE NEW or OFF).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadGs, ROOT } from './load-gs.mjs';

const core = loadGs(['gas/Core.gs']);
const CHECK_STALE_DAYS = 7; // a link the script may open should be looked at every night

export function parseArgs(argv) {
  let shelfDays = 21;
  let allowNoPrice = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--allow-no-price') {
      allowNoPrice = true;
      continue;
    }
    const m = /^--shelf-days(?:=(.*))?$/.exec(argv[i]);
    if (!m) continue;
    const text = m[1] ?? argv[++i];
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error(`--shelf-days must be a whole number of days, got "${text}"`);
    shelfDays = n;
  }
  return { shelfDays, allowNoPrice };
}

// A column of one feed row, whatever its spelling: the sheet says "Listing URL", the feed
// says "ListingURL-". Capitals, spaces and punctuation are ignored, as in the sheet script.
const loose = (name) => String(name).toLowerCase().replace(/[^a-z0-9%]+/g, '');
const pick = (row, name) => {
  for (const key of Object.keys(row)) if (loose(key) === name) return row[key];
  return undefined;
};

// rows: [{ [columnName]: value }] straight from the feed.
export function summarise(rows, { today, shelfDays, allowNoPrice = false }) {
  const cfg = { ...core.FRESHNESS_DEFAULTS, SHELF_DAYS: shelfDays };
  const out = { rows: rows.length, hasColumns: rows.some((r) => Object.keys(r).some((k) => loose(k) === 'firstseen')), noFirstSeen: 0, pastShelf: 0, staleChecked: 0, noPrice: 0, not88: 0, ok: false };
  for (const r of rows) {
    const selling = core.readPrice(pick(r, 'markupprice'));
    if (selling === null) out.noPrice++;
    else if (selling % 100 !== 88) out.not88++;
    const first = core.parseSheetDate(pick(r, 'firstseen'));
    if (!first) { out.noFirstSeen++; continue; }
    const last = core.parseSheetDate(pick(r, 'lastchecked'));
    const base = last && last > first ? last : first;
    if (core.daysBetween(base, today) > shelfDays + 1) out.pastShelf++; // one day of grace: tonight's run takes it
    if (core.classifyUrl(pick(r, 'listingurl'), cfg) === 'check' && core.daysBetween(last ?? first, today) > CHECK_STALE_DAYS) out.staleChecked++;
  }
  out.ok = out.noFirstSeen === 0 && out.pastShelf === 0 && out.staleChecked === 0 && out.not88 === 0 && (allowNoPrice || out.noPrice === 0);
  return out;
}

export function formatReport(s, { today, shelfDays }) {
  return [
    `Overseas listing freshness, ${today} (shelf life ${shelfDays} days)`,
    `  rows: ${s.rows}`,
    s.hasColumns ? null : '  the feed has no First Seen column: the sheet script is not installed, or the site has not picked the new columns up yet',
    `  rows with no first-seen date: ${s.noFirstSeen}`,
    `  rows more than a day past their shelf life: ${s.pastShelf}`,
    `  rows on a checkable site not checked for over ${CHECK_STALE_DAYS} days: ${s.staleChecked}`,
    `  rows with no selling price: ${s.noPrice}`,
    `  selling prices not ending in 88: ${s.not88}`,
    s.ok ? 'PASS: every row is within the rules' : 'FAIL: see the counts above',
  ].filter((line) => line !== null).join('\n');
}

// The feed token and options live in scripts/sync-overseas.mjs. Read them from there; never retype them.
async function readFeed() {
  const src = readFileSync(join(dirname(ROOT), 'sync-overseas.mjs'), 'utf8');
  const sheet = /const SHEET = '([^']+)'/.exec(src)?.[1];
  const options = /const OPTIONS = '([^']+)'/.exec(src)?.[1];
  if (!sheet || !options) throw new Error('could not find SHEET and OPTIONS in scripts/sync-overseas.mjs');
  const rows = [];
  let total = Infinity;
  for (let page = 1; rows.length < total; page++) {
    const query = Buffer.from(JSON.stringify({ paginate: { currentPage: page } })).toString('base64');
    const res = await fetch(`https://spread.name/sheet/${sheet}?query=${encodeURIComponent(query)}&options=${encodeURIComponent(options)}`, { headers: { 'User-Agent': 'Mozilla/5.0 (curious-tails sync)' } });
    if (!res.ok) throw new Error(`feed answered HTTP ${res.status}`);
    const json = await res.json();
    const batch = json.table?.rows ?? [];
    total = json.totalRows ?? batch.length;
    if (!batch.length) break;
    for (const r of batch) rows.push(Object.fromEntries(Object.entries(r.cells ?? {}).map(([name, cell]) => [name, cell?.value ?? ''])));
    if (batch.length < 40) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = { ...parseArgs(process.argv.slice(2)), today: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) }; // Asia/Singapore
    const summary = summarise(await readFeed(), opts);
    console.log(formatReport(summary, opts));
    process.exit(summary.ok ? 0 : 1);
  } catch (err) {
    console.error(`overseas:freshness could not run: ${err.message}`);
    process.exit(2);
  }
}
