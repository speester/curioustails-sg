// Read-only outside check of the overseas listing freshness system.
//
// Reads the public sheet feed exactly as scripts/sync-overseas.mjs does and answers one
// question: is every row within the rules? It prints counts only (no link, no puppy ID),
// writes nothing and requests no listing site.
//
// Run:  npm run overseas:freshness -- [--shelf-days 21] [--unchecked-days 7] [--deposit round|half] [--allow-no-price]
// Exit: 0 when every row is within the rules, 1 when not, 2 when the feed cannot be read.
// The rules: every row dated and inside its shelf life (the short clock for sites no script
// may open), every selling price ending in 88, no row without a selling price
// (--allow-no-price drops that one, for NO_PRICE NEW or OFF), every price shown with a $,
// every deposit by the rule in force (--deposit: round = half rounded down to a hundred, the
// default; half = exactly half, while the sheet's DEPOSIT is HALF), and no sold picture.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadGs, ROOT } from './load-gs.mjs';

const core = loadGs(['gas/Core.gs']);
const CHECK_STALE_DAYS = 7; // a link the script may open should be looked at every night

export function parseArgs(argv) {
  let shelfDays = 21;
  let uncheckedDays = 7;
  let deposit = 'round';
  let allowNoPrice = false;
  const days = (flag, text) => {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error(`--${flag} must be a whole number of days, got "${text}"`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--allow-no-price') {
      allowNoPrice = true;
      continue;
    }
    const m = /^--(shelf-days|unchecked-days|deposit)(?:=(.*))?$/.exec(argv[i]);
    if (!m) continue;
    const text = m[2] ?? argv[++i];
    if (m[1] === 'shelf-days') shelfDays = days(m[1], text);
    else if (m[1] === 'unchecked-days') uncheckedDays = days(m[1], text);
    else {
      deposit = String(text ?? '').toLowerCase();
      if (deposit !== 'round' && deposit !== 'half') throw new Error(`--deposit must be round or half, got "${text}"`);
    }
  }
  return { shelfDays, uncheckedDays, deposit, allowNoPrice };
}

// A column of one feed row, whatever its spelling: the sheet says "Listing URL", the feed
// says "ListingURL-". Capitals, spaces and punctuation are ignored, as in the sheet script.
const loose = (name) => String(name).toLowerCase().replace(/[^a-z0-9%]+/g, '');
const pick = (row, name) => {
  for (const key of Object.keys(row)) if (loose(key) === name) return row[key];
  return undefined;
};

const PRICE_COLUMNS = ['price', 'markupprice', '50%price'];

// rows: [{ [columnName]: value }] straight from the feed; a row's __formatted holds the text the
// sheet shows for each column ({ [columnName]: formattedValue }), when the feed gave it.
// deposit: 'round' | 'half' checks every deposit by that rule; left out, deposits are not checked.
// uncheckedDays: the short clock for links no script may open; left out, shelfDays.
export function summarise(rows, { today, shelfDays, allowNoPrice = false, deposit, uncheckedDays = shelfDays }) {
  const cfg = { ...core.FRESHNESS_DEFAULTS, SHELF_DAYS: shelfDays };
  const out = { rows: rows.length, hasColumns: rows.some((r) => Object.keys(r).some((k) => loose(k) === 'firstseen')), noFirstSeen: 0, pastShelf: 0, staleChecked: 0, noPrice: 0, not88: 0, noDollar: 0, depositBad: 0, soldPicture: 0, uncheckedOld: 0, ok: false };
  for (const r of rows) {
    const selling = core.readPrice(pick(r, 'markupprice'));
    if (selling === null) out.noPrice++;
    else if (selling % 100 !== 88) out.not88++;
    const shown = r.__formatted ?? {};
    if (PRICE_COLUMNS.some((name) => {
      const text = pick(shown, name);
      return typeof pick(r, name) === 'number' && text !== undefined && !/[$€£¥]/.test(String(text)); // a cell shown in another currency keeps its format on purpose
    })) out.noDollar++;
    if (deposit && selling !== null && pick(r, '50%price') !== undefined) {
      const want = deposit === 'round' ? core.depositFor(core.priceTo88(selling)) : core.priceTo88(selling) / 2;
      if (core.readPrice(pick(r, '50%price')) !== want) out.depositBad++;
    }
    if (core.isSoldPicture(pick(r, 'imageurl'), cfg)) out.soldPicture++;
    const first = core.parseSheetDate(pick(r, 'firstseen'));
    if (!first) { out.noFirstSeen++; continue; }
    const last = core.parseSheetDate(pick(r, 'lastchecked'));
    const base = last && last > first ? last : first;
    if (core.daysBetween(base, today) > shelfDays + 1) out.pastShelf++; // one day of grace: tonight's run takes it
    if (core.classifyUrl(pick(r, 'listingurl'), cfg) === 'check' && core.daysBetween(last ?? first, today) > CHECK_STALE_DAYS) out.staleChecked++;
    if (core.classifyUrl(pick(r, 'listingurl'), cfg) !== 'check' && core.daysBetween(base, today) > uncheckedDays + 1) out.uncheckedOld++; // one day of grace, as above
  }
  out.ok = out.noFirstSeen === 0 && out.pastShelf === 0 && out.staleChecked === 0 && out.not88 === 0 && (allowNoPrice || out.noPrice === 0)
    && out.noDollar === 0 && out.depositBad === 0 && out.soldPicture === 0 && out.uncheckedOld === 0;
  return out;
}

export function formatReport(s, { today, shelfDays, deposit, uncheckedDays = shelfDays }) {
  return [
    `Overseas listing freshness, ${today} (shelf life ${shelfDays} days)`,
    `  rows: ${s.rows}`,
    s.hasColumns ? null : '  the feed has no First Seen column: the sheet script is not installed, or the site has not picked the new columns up yet',
    `  rows with no first-seen date: ${s.noFirstSeen}`,
    `  rows more than a day past their shelf life: ${s.pastShelf}`,
    `  rows on a checkable site not checked for over ${CHECK_STALE_DAYS} days: ${s.staleChecked}`,
    `  rows with no selling price: ${s.noPrice}`,
    `  selling prices not ending in 88: ${s.not88}`,
    `  prices shown without $: ${s.noDollar}`,
    deposit ? `  deposits that break the ${deposit.toUpperCase()} rule: ${s.depositBad}` : null,
    `  rows with a sold picture: ${s.soldPicture}`,
    `  rows on unchecked sites older than ${uncheckedDays} days: ${s.uncheckedOld}`,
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
    for (const r of batch) {
      const cells = Object.entries(r.cells ?? {});
      const row = Object.fromEntries(cells.map(([name, cell]) => [name, cell?.value ?? '']));
      row.__formatted = Object.fromEntries(cells.map(([name, cell]) => [name, cell?.formattedValue ?? '']));
      rows.push(row);
    }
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
