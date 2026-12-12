// Version 1.4.0: the minimum selling price, MIN_PRICE (owner, 2026-12-12: "min price for
// overseas import, $4488, even if the real price is $4188, $4288"). The decision logic in
// gas/Core.gs, then the sheet script as built against the in-memory sheet.
// Run: npm run test:overseas-freshness
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadGs } from '../load-gs.mjs';
import { makeEnv as rawEnv, puppy, page, HEADERS } from './fake-apps-script.mjs';

const core = loadGs(['gas/Core.gs']);
const plain = (v) => JSON.parse(JSON.stringify(v));
const cfg = (over = {}) => ({ ...plain(core.FRESHNESS_DEFAULTS), ...over });

const GUMTREE = (n) => `https://www.gumtree.com.au/s-ad/sydney/dogs-puppies/x/14400000${String(n).padStart(2, '0')}`;
const DOGZ = (n) => `https://www.dogzonline.com.au/breeds/puppies/litter-${n}.asp`;
const IRISH_LIVE = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const SCANS = 'https://docs.google.com/spreadsheets/d/second-workbook/edit';
const WEB = {
  'https://dogsforsaleireland.ie/robots.txt': { status: 200, body: 'User-agent: *\nDisallow: /wp-admin/\n' },
  [IRISH_LIVE]: page('Labrador puppy - Dogs For Sale Ireland'),
};

// ---- Core: settings ------------------------------------------------------------------------------

test('config: MIN_PRICE ships as 4488', () => {
  assert.equal(plain(core.FRESHNESS_DEFAULTS).MIN_PRICE, 4488);
});

test('readSettings: MIN_PRICE defaults to 4488, reads a whole number, 0 switches it off', () => {
  const none = plain(core.readSettings([], core.FRESHNESS_DEFAULTS));
  assert.equal(none.cfg.MIN_PRICE, 4488);
  assert.deepEqual(none.notes, []);
  assert.equal(core.readSettings([['MIN_PRICE', '4688']], core.FRESHNESS_DEFAULTS).cfg.MIN_PRICE, 4688);
  assert.equal(core.readSettings([['MIN_PRICE', 0]], core.FRESHNESS_DEFAULTS).cfg.MIN_PRICE, 0);
  assert.equal(core.readSettings([['min_price', ' 5088 ']], core.FRESHNESS_DEFAULTS).cfg.MIN_PRICE, 5088);
  assert.equal(core.readSettings([['MIN_PRICE', '']], core.FRESHNESS_DEFAULTS).cfg.MIN_PRICE, 4488);
});

test('readSettings: an unreadable MIN_PRICE falls back to 4488 and says so', () => {
  for (const bad of ['abc', '4,488', '-1', '4488.5', '50000']) {
    const got = plain(core.readSettings([['MIN_PRICE', bad]], core.FRESHNESS_DEFAULTS));
    assert.equal(got.cfg.MIN_PRICE, 4488, bad);
    assert.match(got.notes.join(';'), /MIN_PRICE/, bad);
  }
});

// ---- Core: priceAction ------------------------------------------------------------------------------

test('priceAction: a price under the minimum is lifted to 4488, the deposit follows DEPOSIT', () => {
  for (const markup of [4188, 4288, 4388, 4150, 4100]) {
    assert.deepEqual(plain(core.priceAction({ price: 700, markup, half: markup / 2 }, cfg())), { kind: 'fix', markup: 4488, half: 2244 }, `HALF ${markup}`);
    assert.deepEqual(plain(core.priceAction({ price: 700, markup, half: markup / 2 }, cfg({ DEPOSIT: 'ROUND' }))), { kind: 'fix', markup: 4488, half: 2200 }, `ROUND ${markup}`);
  }
});

test('priceAction: 4488 with the right deposit is ok; a price above the minimum is unchanged', () => {
  assert.deepEqual(plain(core.priceAction({ price: 988, markup: 4488, half: 2244 }, cfg())), { kind: 'ok', markup: 4488, half: 2244 });
  assert.deepEqual(plain(core.priceAction({ price: 988, markup: 4488, half: 2200 }, cfg({ DEPOSIT: 'ROUND' }))), { kind: 'ok', markup: 4488, half: 2200 });
  assert.deepEqual(plain(core.priceAction({ price: 1088, markup: 4588, half: 2294 }, cfg())), { kind: 'ok', markup: 4588, half: 2294 });
  assert.deepEqual(plain(core.priceAction({ price: 950, markup: 4450, half: 2225 }, cfg())), { kind: 'fix', markup: 4488, half: 2244 });
});

test('priceAction: PRICE_88 OFF still lifts a price under the minimum, and leaves the rest', () => {
  assert.deepEqual(plain(core.priceAction({ price: 600, markup: 4100, half: 2050 }, cfg({ PRICE_88: 'OFF' }))), { kind: 'fix', markup: 4488, half: 2244 });
  assert.deepEqual(plain(core.priceAction({ price: 600, markup: 4100, half: 2050 }, cfg({ PRICE_88: 'OFF', DEPOSIT: 'ROUND' }))), { kind: 'fix', markup: 4488, half: 2200 });
  assert.equal(core.priceAction({ price: 1100, markup: 4600, half: 2300 }, cfg({ PRICE_88: 'OFF' })).kind, 'ok');
});

test('priceAction: MIN_PRICE 0 is the old behaviour', () => {
  assert.deepEqual(plain(core.priceAction({ price: 700, markup: 4188, half: 2094 }, cfg({ MIN_PRICE: 0 }))), { kind: 'ok', markup: 4188, half: 2094 });
  assert.deepEqual(plain(core.priceAction({ price: 700, markup: 4150, half: 2075 }, cfg({ MIN_PRICE: 0 }))), { kind: 'fix', markup: 4188, half: 2094 });
  assert.equal(core.priceAction({ price: 600, markup: 4100, half: 2050 }, cfg({ MIN_PRICE: 0, PRICE_88: 'OFF' })).kind, 'ok');
});

test('priceAction: a price below PRICE_MIN is still a typing slip, never lifted', () => {
  assert.equal(core.priceAction({ price: 100, markup: 600, half: 300 }, cfg()).kind, 'odd');
  assert.equal(core.priceAction({ price: 100, markup: 600, half: 300 }, cfg({ PRICE_88: 'OFF' })).kind, 'odd');
});

// ---- Core: intake ------------------------------------------------------------------------------------

const cand = (id, url, markup) => ({
  id, url, markup, image: 'https://img.example/n.jpg',
  cells: { 'Puppy ID': id, 'Breed': 'Cavoodle', 'Price': 650, 'Listing URL': url, 'Mark Up Price': markup, '50% Price': '' },
});
const nobody = { ids: {}, links: {}, archivedLinks: {} };

test('intakeCandidates: a new listing under the minimum comes in at 4488', () => {
  const half = core.intakeCandidates([cand('1', GUMTREE(1), 4150)], nobody, cfg()).add[0];
  assert.equal(half.cells['Mark Up Price'], 4488);
  assert.equal(half.cells['50% Price'], 2244);
  const round = core.intakeCandidates([cand('2', GUMTREE(2), '$4,150')], nobody, cfg({ DEPOSIT: 'ROUND' })).add[0];
  assert.equal(round.cells['Mark Up Price'], 4488);
  assert.equal(round.cells['50% Price'], 2200);
  const off = core.intakeCandidates([cand('3', GUMTREE(3), 4100)], nobody, cfg({ PRICE_88: 'OFF' })).add[0];
  assert.equal(off.cells['Mark Up Price'], 4488);
  const above = core.intakeCandidates([cand('4', GUMTREE(4), 5050)], nobody, cfg()).add[0];
  assert.equal(above.cells['Mark Up Price'], 5088);
  const zero = core.intakeCandidates([cand('5', GUMTREE(5), 4150)], nobody, cfg({ MIN_PRICE: 0 })).add[0];
  assert.equal(zero.cells['Mark Up Price'], 4188);
});

// ---- Core: per-row formulas -------------------------------------------------------------------------

const OLD = '=IFERROR(FLOOR((F2+3500),100)+88,"")';
const NEW = '=IFERROR(MAX(4488,FLOOR((F2+3500),100)+88),"")';

test('wrapFormula88: a plain formula gets the minimum and the 88 ending', () => {
  assert.equal(core.wrapFormula88('=F2+3500', 4488), NEW);
  assert.equal(core.wrapFormula88(' =f2+3500 ', 4488), '=IFERROR(MAX(4488,FLOOR((f2+3500),100)+88),"")');
  assert.equal(core.wrapFormula88('=IF(F2="","",F2+3500)', 4488), '=IFERROR(MAX(4488,FLOOR((IF(F2="","",F2+3500)),100)+88),"")');
});

test('wrapFormula88: an old wrap (no minimum) is re-wrapped, never wrapped twice', () => {
  assert.equal(core.wrapFormula88(OLD, 4488), NEW);
  assert.equal(core.wrapFormula88('=IFERROR(FLOOR((IF(F2="","",F2+3500)),100)+88,"")', 4488), '=IFERROR(MAX(4488,FLOOR((IF(F2="","",F2+3500)),100)+88),"")');
});

test('wrapFormula88: a new wrap with the same minimum is unchanged; another minimum is replaced', () => {
  assert.equal(core.wrapFormula88(NEW, 4488), NEW);
  assert.equal(core.wrapFormula88(NEW, 4688), '=IFERROR(MAX(4688,FLOOR((F2+3500),100)+88),"")');
});

test('wrapFormula88: MIN_PRICE 0 (or none) keeps the old form', () => {
  assert.equal(core.wrapFormula88('=F2+3500', 0), OLD);
  assert.equal(core.wrapFormula88(OLD, 0), OLD);
  assert.equal(core.wrapFormula88('=F2+3500'), OLD);
});

test('wrapFormulaMin: under PRICE_88 OFF a formula only gets the minimum, once', () => {
  assert.equal(core.wrapFormulaMin('=F2+3500', 4488), '=IFERROR(MAX(4488,(F2+3500)),"")');
  assert.equal(core.wrapFormulaMin('=IFERROR(MAX(4488,(F2+3500)),"")', 4488), '=IFERROR(MAX(4488,(F2+3500)),"")');
  assert.equal(core.wrapFormulaMin('=IFERROR(MAX(4488,(F2+3500)),"")', 4688), '=IFERROR(MAX(4688,(F2+3500)),"")');
  // An 88 wrap someone put there is kept inside, not stripped.
  assert.equal(core.wrapFormulaMin(OLD, 4488), '=IFERROR(MAX(4488,(IFERROR(FLOOR((F2+3500),100)+88,""))),"")');
});

// ---- The sheet ---------------------------------------------------------------------------------------

const envs = [];
const makeEnv = (opts) => { const env = rawEnv(opts); envs.push(env); return env; };
after(() => { for (const env of envs) assert.ok(env.neverFetched(), `requested a never-fetch site: ${env.requestedHosts().join(', ')}`); });

function installed(rows, { mode = 'LIVE', settings = {} } = {}) {
  const env = makeEnv({ rows, web: WEB });
  env.gs.install();
  env.setting('MODE', mode);
  for (const [k, v] of Object.entries(settings)) env.setting(k, v);
  env.requests.length = 0;
  env.mails.length = 0;
  return env;
}
const formulaOf = (env, id, name) => env.rowOf(id).formulas?.[env.col(name)] ?? '';
const cellWrites = (env, id, name) => {
  const row = env.live.rows.indexOf(env.rowOf(id)) + 1;
  return env.live.writes.filter((w) => w.row === row && w.col === env.col(name) + 1);
};

test('install adds MIN_PRICE = 4488 with its plain description, and the install report names it', () => {
  const env = installed([puppy('1', DOGZ(1))]);
  assert.equal(env.setting('MIN_PRICE'), 4488);
  const row = env.tab('Freshness settings').rows.find((r) => r?.[0] === 'MIN_PRICE');
  assert.match(String(row[2]), /No selling price \(Mark Up Price\) is below this/);
  assert.match(env.table('Freshness log').filter((l) => l.Mode === 'INSTALL').at(-1).Note, /MIN_PRICE 4488/);
});

test('an upgrade from 1.3.0 adds MIN_PRICE and keeps every other value', () => {
  const env = installed([puppy('1', DOGZ(1))], { settings: { DEPOSIT: 'ROUND' } });
  const t = env.tab('Freshness settings');
  t.rows = t.rows.filter((r) => r?.[0] !== 'MIN_PRICE');
  env.gs.install();
  assert.equal(env.setting('MIN_PRICE'), 4488);
  assert.equal(env.setting('DEPOSIT'), 'ROUND');
});

test('the hourly tidy lifts 4188, 4288 and 4388 to 4488 in LIVE, and the deposit follows', () => {
  const env = installed([
    puppy('1', DOGZ(1), { price: 688, markup: 4188, half: 2094 }),
    puppy('2', DOGZ(2), { price: 788, markup: 4288, half: 2144 }),
    puppy('3', DOGZ(3), { price: 888, markup: 4388, half: 2194 }),
    puppy('4', DOGZ(4), { price: 1088, markup: 4588, half: 2294 }),
  ]);
  env.gs.tidy();
  assert.deepEqual(['1', '2', '3', '4'].map((id) => [env.get(id, 'Mark Up Price'), env.get(id, '50% Price')]), [[4488, 2244], [4488, 2244], [4488, 2244], [4588, 2294]]);
  assert.deepEqual(cellWrites(env, '4', 'Mark Up Price'), [], 'a price above the minimum is not touched');
  assert.equal(env.get('1', 'Price'), 688, 'the source price is never changed');
});

test('under DEPOSIT=ROUND the lifted price gets 2200 (balance 2288)', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 688, markup: 4188, half: 2094 })], { settings: { DEPOSIT: 'ROUND' } });
  env.gs.tidy();
  assert.deepEqual([env.get('1', 'Mark Up Price'), env.get('1', '50% Price')], [4488, 2200]);
});

test('in DRY-RUN a price under the minimum is only counted and previewed', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 688, markup: 4188, half: 2094 })], { mode: 'DRY-RUN' });
  env.gs.nightly();
  assert.equal(env.get('1', 'Mark Up Price'), 4188);
  assert.equal(String(env.lastLog().PriceFixed), '1');
  const preview = env.table('Freshness preview').find((p) => String(p['Puppy ID']) === '1');
  assert.match(String(preview.Reason), /4188.*4488/);
});

test('MIN_PRICE 0 leaves 4188 as it is', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 688, markup: 4188, half: 2094 })], { settings: { MIN_PRICE: 0 } });
  env.gs.tidy();
  assert.deepEqual([env.get('1', 'Mark Up Price'), env.get('1', '50% Price')], [4188, 2094]);
});

test('PRICE_88 OFF: 4100 becomes 4488, 4600 stays', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 600, markup: 4100, half: 2050 }), puppy('2', DOGZ(2), { price: 1100, markup: 4600, half: 2300 })], { settings: { PRICE_88: 'OFF' } });
  env.gs.tidy();
  assert.deepEqual([env.get('1', 'Mark Up Price'), env.get('1', '50% Price')], [4488, 2244]);
  assert.deepEqual([env.get('2', 'Mark Up Price'), env.get('2', '50% Price')], [4600, 2300]);
});

test('a per-row price formula is wrapped with the minimum; an old wrap is re-wrapped once', () => {
  const env = installed([
    puppy('1', DOGZ(1), { price: 650, markup: 4150, half: 2075 }),
    puppy('2', DOGZ(2), { price: 650, markup: 4188, half: 2094 }),
  ]);
  env.setFormula('1', 'Mark Up Price', '=F2+3500');
  env.setFormula('2', 'Mark Up Price', '=IFERROR(FLOOR((F3+3500),100)+88,"")');
  env.setFormula('2', '50% Price', '=J3/2');
  env.gs.tidy();
  assert.equal(formulaOf(env, '1', 'Mark Up Price'), '=IFERROR(MAX(4488,FLOOR((F2+3500),100)+88),"")');
  assert.equal(formulaOf(env, '2', 'Mark Up Price'), '=IFERROR(MAX(4488,FLOOR((F3+3500),100)+88),"")');
  assert.deepEqual(cellWrites(env, '1', 'Mark Up Price'), [], 'no number was typed over the formula');
  assert.equal(env.get('1', '50% Price'), 2244, 'a typed deposit is set from the new price');
  assert.equal(formulaOf(env, '2', '50% Price'), '=J3/2', 'a deposit formula follows the price by itself');

  // The sheet works the new formulas out; the next pass finds nothing to do.
  env.set('1', 'Mark Up Price', 4488);
  env.set('2', 'Mark Up Price', 4488);
  env.set('2', '50% Price', 2244);
  const before = env.live.formulaWrites.length;
  env.gs.tidy();
  assert.equal(env.live.formulaWrites.length, before, 'a new-form formula is never wrapped again');
});

test('under DEPOSIT=ROUND a deposit formula is wrapped and works off the lifted price', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 650, markup: 4188, half: 2094 })], { settings: { DEPOSIT: 'ROUND' } });
  env.setFormula('1', 'Mark Up Price', '=IFERROR(FLOOR((F2+3500),100)+88,"")');
  env.setFormula('1', '50% Price', '=J2/2');
  env.gs.tidy();
  assert.equal(formulaOf(env, '1', 'Mark Up Price'), '=IFERROR(MAX(4488,FLOOR((F2+3500),100)+88),"")');
  assert.equal(formulaOf(env, '1', '50% Price'), '=IFERROR(FLOOR((J2/2),100),"")');
  // Worked out by the sheet: 4488 and 2200. Nothing more to do.
  env.set('1', 'Mark Up Price', 4488);
  env.set('1', '50% Price', 2200);
  const before = env.live.formulaWrites.length;
  env.gs.tidy();
  assert.equal(env.live.formulaWrites.length, before);
});

test('under PRICE_88 OFF a per-row formula under the minimum only gets the minimum', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 600, markup: 4100, half: 2050 })], { settings: { PRICE_88: 'OFF' } });
  env.setFormula('1', 'Mark Up Price', '=F2+3500');
  env.gs.tidy();
  assert.equal(formulaOf(env, '1', 'Mark Up Price'), '=IFERROR(MAX(4488,(F2+3500)),"")');
});

test('a price column filled by one formula is left alone, and the note names the minimum', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 688, markup: 4188, half: 2094 }), puppy('2', DOGZ(2), { price: 688, markup: 4188, half: 2094 })]);
  env.setFormula('1', 'Mark Up Price', '=ARRAYFORMULA(IF(F2:F="",,F2:F+3500))');
  env.gs.tidy();
  assert.equal(env.get('2', 'Mark Up Price'), 4188);
  assert.equal(env.live.formulaWrites.length, 0);
  assert.match(String(env.lastLog().Note), /Mark Up Price is filled by one formula/);
  assert.match(String(env.lastLog().Note), /below the minimum of 4488/);
});

test('the weekly email names MIN_PRICE', () => {
  const env = installed([puppy('1', DOGZ(1))]);
  assert.match(env.gs.weeklyEmail(), /MIN_PRICE 4488/);
  env.setting('MIN_PRICE', 0);
  assert.match(env.gs.weeklyEmail(), /MIN_PRICE 0 \(no minimum\)/);
});

test('intake ON adds a listing marked up to 4150 at 4488', () => {
  const env = installed([puppy('1', DOGZ(1))], { settings: { INTAKE: 'ON', INTAKE_WORKBOOK: SCANS } });
  const r = puppy('50', GUMTREE(50), { price: 650, markup: 4150, half: '' });
  r[HEADERS.indexOf('Image URL')] = 'https://img.example/n.jpg';
  env.addBook(SCANS, [['AU Puppy Listings', [HEADERS, r]]]);
  env.gs.nightly();
  assert.equal(env.get('50', 'Mark Up Price'), 4488);
  assert.equal(env.get('50', '50% Price'), 2244);
});
