// Version 1.2.0 of the sheet script: selling prices end in 88, rows with no price leave, and
// the hourly tidy() pass. Run against the in-memory sheet, as built.
// Run: npm run test:overseas-freshness
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv as rawEnv, puppy, page } from './fake-apps-script.mjs';

const DOGZ = (n) => `https://www.dogzonline.com.au/breeds/puppies/litter-${n}.asp`;
const IRISH_LIVE = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const WEB = {
  'https://dogsforsaleireland.ie/robots.txt': { status: 200, body: 'User-agent: *\nDisallow: /wp-admin/\n' },
  [IRISH_LIVE]: page('Labrador puppy - Dogs For Sale Ireland'),
};
const NONE = { price: '', markup: '', half: '' };

const envs = [];
const makeEnv = (opts) => { const env = rawEnv(opts); envs.push(env); return env; };
after(() => { for (const env of envs) assert.ok(env.neverFetched(), `requested a never-fetch site: ${env.requestedHosts().join(', ')}`); });

// Installed on 2026-11-26 in the given mode, with the slate wiped clean for the test.
function installed(rows, { mode = 'DRY-RUN', web = WEB } = {}) {
  const env = makeEnv({ rows, web });
  env.gs.install();
  env.setting('MODE', mode);
  env.requests.length = 0;
  env.mails.length = 0;
  return env;
}
const reasons = (env) => env.archive().map((a) => `${a.id}:${a.reason}`).sort();
const logLines = (env) => env.table('Freshness log').length;
const formulaOf = (env, id, name) => env.rowOf(id).formulas?.[env.col(name)] ?? '';
const cellWrites = (env, id, name) => {
  const row = env.live.rows.indexOf(env.rowOf(id)) + 1;
  return env.live.writes.filter((w) => w.row === row && w.col === env.col(name) + 1);
};

// ---- Task 2.1: prices ---------------------------------------------------------------------------

test('prices end in 88 after a LIVE run and are untouched in DRY-RUN', () => {
  const env = installed([
    puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }),
    puppy('2', DOGZ(2), { price: 3588, markup: 7088, half: 3544 }),
  ]);
  env.gs.nightly();
  assert.equal(env.get('1', 'Mark Up Price'), 4450, 'dry run changes no price');
  assert.equal(env.get('1', '50% Price'), 2225);
  assert.equal(String(env.lastLog().PriceFixed), '1', 'the dry run still counts the row');
  const preview = env.table('Freshness preview').find((p) => String(p['Puppy ID']) === '1');
  assert.ok(preview, 'the would-change row is in the preview');
  assert.match(String(preview.Reason), /4450.*4488/);

  env.setting('MODE', 'LIVE');
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.get('1', 'Mark Up Price'), 4488);
  assert.equal(env.get('1', '50% Price'), 2244);
  assert.equal(env.get('2', 'Mark Up Price'), 7088);
  assert.equal(env.get('2', '50% Price'), 3544);
  assert.deepEqual(cellWrites(env, '2', 'Mark Up Price'), [], 'a right price is not even rewritten');
  assert.equal(String(env.lastLog().PriceFixed), '1');
  assert.deepEqual(env.ids(), ['1', '2'], 'a price fix removes nothing');
});

test('a price typed as text is read and fixed, never taken for no price', () => {
  const env = installed([puppy('1', DOGZ(1), { price: '', markup: '$4,450', half: '' })], { mode: 'LIVE' });
  env.gs.nightly();
  assert.equal(env.get('1', 'Mark Up Price'), 4488);
  assert.equal(env.get('1', '50% Price'), 2244);
  assert.deepEqual(env.archive(), []);
});

test('a formula price is wrapped, never overwritten', () => {
  const env = installed([
    puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }),
    puppy('2', DOGZ(2), { price: 950, markup: 4450, half: 2225 }),
  ], { mode: 'LIVE' });
  env.setFormula('1', 'Mark Up Price', '=F2+3500');
  env.setFormula('2', 'Mark Up Price', '=F3+3500');
  env.setFormula('2', '50% Price', '=J3/2');
  env.gs.nightly();
  // 1.4.0: the wrap carries MIN_PRICE (default 4488); MIN_PRICE 0 gives the 1.2.0 form.
  assert.equal(formulaOf(env, '1', 'Mark Up Price'), '=IFERROR(MAX(4488,FLOOR((F2+3500),100)+88),"")');
  assert.equal(formulaOf(env, '2', 'Mark Up Price'), '=IFERROR(MAX(4488,FLOOR((F3+3500),100)+88),"")');
  assert.deepEqual(cellWrites(env, '1', 'Mark Up Price'), [], 'no number was typed over the formula');
  assert.equal(env.get('1', '50% Price'), 2244, 'a typed half is set to half of the new price');
  assert.equal(formulaOf(env, '2', '50% Price'), '=J3/2', 'a half that is a formula follows the price by itself');
  assert.deepEqual(cellWrites(env, '2', '50% Price'), []);

  // The sheet works the wrapped formulas out; the next run finds nothing to do.
  env.set('1', 'Mark Up Price', 4488);
  env.set('2', 'Mark Up Price', 4488);
  env.set('2', '50% Price', 2244);
  const before = env.live.formulaWrites.length;
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.live.formulaWrites.length, before, 'a wrapped formula is never wrapped again');
  assert.equal(String(env.lastLog().PriceFixed), '0');
});

test('an ARRAYFORMULA price column is left alone and reported', () => {
  for (const where of ['header', 'row']) {
    const env = installed([
      puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }),
      puppy('2', DOGZ(2), { price: 950, markup: 4450, half: 2225 }),
    ], { mode: 'LIVE' });
    const spill = '={"Mark Up Price";ARRAYFORMULA(IF(F2:F="",,F2:F+3500))}';
    if (where === 'header') (env.live.rows[0].formulas ??= {})[env.col('Mark Up Price')] = spill;
    else env.setFormula('1', 'Mark Up Price', '=ARRAYFORMULA(IF(F2:F="",,F2:F+3500))');
    env.gs.nightly();
    assert.equal(env.get('2', 'Mark Up Price'), 4450, where);
    assert.deepEqual(cellWrites(env, '1', 'Mark Up Price').concat(cellWrites(env, '2', 'Mark Up Price')), [], where);
    assert.equal(env.live.formulaWrites.length, 0, where);
    assert.match(String(env.lastLog().Note), /Mark Up Price is filled by one formula/, where);
  }
});

test('PRICE_88 OFF leaves every price as it is', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 })], { mode: 'LIVE' });
  env.setting('PRICE_88', 'OFF');
  env.setting('MIN_PRICE', 0); // 1.4.0: a price under MIN_PRICE is lifted even with PRICE_88 OFF (minprice-140)
  env.gs.nightly();
  assert.equal(env.get('1', 'Mark Up Price'), 4450);
  assert.equal(env.get('1', '50% Price'), 2225);
});

test('a selling price below 1,000 is kept, never rewritten, and named in the weekly email', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 100, markup: 600, half: 300 }), puppy('2', DOGZ(2), { price: 950, markup: '', half: '' })], { mode: 'LIVE' });
  env.gs.nightly();
  assert.equal(env.get('1', 'Mark Up Price'), 600);
  assert.deepEqual(env.ids(), ['1', '2'], 'a slip and a missing selling price are kept');
  const mail = env.gs.weeklyEmail();
  assert.match(mail, /source price but no selling price[\s\S]*PuppyID 2/);
  assert.match(mail, /below 1000[\s\S]*PuppyID 1/);
});

// ---- Task 2.2: rows with no price ---------------------------------------------------------------

test('a row with no price is archived as no-price in LIVE and only listed in DRY-RUN', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2), NONE), puppy('3', DOGZ(3), { price: 950, markup: '', half: '' })]);
  env.gs.nightly();
  assert.deepEqual(env.ids(), ['1', '2', '3']);
  assert.deepEqual(env.archive(), []);
  assert.deepEqual(env.table('Freshness preview').filter((p) => p.Reason === 'no-price').map((p) => String(p['Puppy ID'])), ['2']);
  assert.equal(String(env.lastLog().NoPrice), '1');

  env.setting('MODE', 'LIVE');
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['2:no-price']);
  assert.deepEqual(env.ids(), ['1', '3'], 'a source price without a selling price stays');
  assert.equal(String(env.lastLog().NoPrice), '1');
});

test('NO_PRICE=NEW keeps the rows that were there at install', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('old', DOGZ(2), NONE)], { mode: 'LIVE' });
  env.setting('NO_PRICE', 'NEW');
  env.nextDay();
  env.append(puppy('new', DOGZ(3), NONE));
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['new:no-price']);
  assert.deepEqual(env.ids(), ['1', 'old']);
});

test('NO_PRICE=OFF archives no row for having no price', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2), NONE)], { mode: 'LIVE' });
  env.setting('NO_PRICE', 'OFF');
  env.gs.nightly();
  assert.deepEqual(env.archive(), []);
});

test('no readable price anywhere archives nothing and emails once', () => {
  const env = installed([puppy('1', DOGZ(1), NONE), puppy('2', DOGZ(2), NONE), puppy('3', DOGZ(3), { price: 950, markup: '', half: '' })], { mode: 'LIVE' });
  env.gs.nightly();
  assert.deepEqual(env.archive(), []);
  assert.equal(env.mails.filter((m) => m.subject === 'Listing freshness: no row has a readable price').length, 1);
  env.gs.tidy();
  assert.deepEqual(env.archive(), [], 'the hourly pass holds back too');
  assert.equal(env.mails.filter((m) => /readable price/.test(m.subject)).length, 1, 'and sends no email of its own');
});

test('a renamed selling-price column archives nothing', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2), NONE)], { mode: 'LIVE' });
  env.live.rows[0][env.col('Mark Up Price')] = 'Selling';
  env.gs.nightly();
  assert.deepEqual(env.archive(), []);
  assert.equal(env.mails.filter((m) => /readable price/.test(m.subject)).length, 1);
});

test('500 no-price rows are not stopped by the nightly limit, other reasons still are', () => {
  const rows = [];
  for (let i = 0; i < 500; i++) rows.push(puppy(`n${i}`, DOGZ(1000 + i), NONE));
  for (let i = 0; i < 70; i++) rows.push(puppy(`e${i}`, DOGZ(2000 + i)));
  const env = installed(rows, { mode: 'LIVE' });
  for (let i = 0; i < 70; i++) env.set(`e${i}`, 'First Seen', '2026-10-01');
  env.gs.nightly();
  const got = env.archive();
  assert.equal(got.filter((a) => a.reason === 'no-price').length, 500);
  assert.equal(got.filter((a) => a.reason === 'expired-unverified').length, 60, 'the 60-a-night limit still holds for the rest');
  assert.equal(env.ids().length, 10);
});

test('a price-less listing put back by the automation is archived again and counted', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2), NONE)], { mode: 'LIVE' });
  env.gs.nightly();
  env.nextDay();
  env.append(puppy('2b', DOGZ(2), NONE)); // the automation adds the same listing again
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['2:no-price', '2b:no-price']);
  assert.equal(String(env.lastLog().ReAdded), '1');
  const mail = env.gs.weeklyEmail();
  assert.match(mail, /rows removed for no price: 2/i);
  assert.match(mail, /price-less listings put back by the automation: 1/i);
});

test('the weekly email counts the prices corrected this week', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }), puppy('2', DOGZ(2), { price: 950, markup: 4350, half: 2175 })], { mode: 'LIVE' });
  env.gs.nightly();
  assert.match(env.gs.weeklyEmail(), /prices corrected this week: 2/i);
});

test('a Freshness log made by an older version gains the new columns at its right end', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }), puppy('2', DOGZ(2), NONE)]);
  const log = env.tab('Freshness log');
  const old = ['Date', 'Time', 'Mode', 'Rows', 'Checked', 'Live', 'Sold', 'Gone', 'NotJudged', 'Expired', 'Archived', 'Waiting', 'ReAdded', 'SitesBlocked', 'Note'];
  log.rows = [old.slice(), ...env.data(log).map((r) => old.map((_, i) => r[i] ?? ''))];
  env.gs.nightly();
  const headers = env.headers(log);
  assert.deepEqual(headers.slice(0, old.length), old, 'the old columns keep their places');
  assert.deepEqual(headers.slice(old.length), ['PriceFixed', 'NoPrice', 'Formatted', 'SoldPicture', 'Added']); // 1.2.0 added two, 1.3.0 three
  const last = env.lastLog();
  assert.equal(String(last.PriceFixed), '1');
  assert.equal(String(last.NoPrice), '1');
  assert.equal(last.Mode, 'DRY-RUN');
});

// ---- Task 2.3: the hourly tidy() ----------------------------------------------------------------

test('tidy makes no web request', () => {
  const env = installed([
    puppy('1', IRISH_LIVE, { price: 950, markup: 4450, half: 2225 }),
    puppy('2', DOGZ(2), NONE),
    puppy('3', IRISH_LIVE),
  ], { mode: 'LIVE' });
  env.gs.tidy();
  assert.deepEqual(env.requests, []);
  assert.equal(env.get('1', 'Mark Up Price'), 4488);
  assert.deepEqual(reasons(env), ['2:no-price']);
  assert.equal(env.lastLog().Mode, 'TIDY');
});

test('a second tidy changes nothing and logs nothing', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }), puppy('2', DOGZ(2), NONE)], { mode: 'LIVE' });
  env.setFormula('1', 'Mark Up Price', '=F2+3500');
  env.gs.tidy();
  const lines = logLines(env);
  const writes = env.live.writes.length;
  const formulas = env.live.formulaWrites.length;
  const archived = env.archive().length;
  env.gs.tidy();
  assert.equal(logLines(env), lines);
  assert.equal(env.live.writes.length, writes);
  assert.equal(env.live.formulaWrites.length, formulas);
  assert.equal(env.archive().length, archived);
});

test('tidy does nothing in DRY-RUN or OFF', () => {
  for (const mode of ['DRY-RUN', 'OFF']) {
    const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }), puppy('2', DOGZ(2), NONE)], { mode });
    env.set('1', 'Check', 'Gone');
    const lines = logLines(env);
    const writes = env.live.writes.length;
    env.gs.tidy();
    assert.equal(env.get('1', 'Mark Up Price'), 4450, mode);
    assert.deepEqual(env.archive(), [], mode);
    assert.equal(env.live.writes.length, writes, mode);
    assert.equal(logLines(env), lines, mode);
  }
});

test('tidy archives up to ten Gone marks written by the automation, without email', () => {
  const rows = [puppy('keep', DOGZ(1))];
  for (let i = 0; i < 10; i++) rows.push(puppy(`g${i}`, DOGZ(10 + i)));
  const env = installed(rows, { mode: 'LIVE' });
  for (let i = 0; i < 10; i++) env.set(`g${i}`, 'Check', 'Gone');
  env.gs.tidy();
  assert.equal(env.archive().filter((a) => a.reason === 'owner-gone').length, 10);
  assert.deepEqual(env.mails, []);
  assert.deepEqual(env.ids(), ['keep']);
});

test('more than ten Sold or Gone marks at once are left to the nightly run and its alarm', () => {
  const rows = [puppy('keep', DOGZ(1))];
  for (let i = 0; i < 12; i++) rows.push(puppy(`g${i}`, DOGZ(10 + i)));
  const env = installed(rows, { mode: 'LIVE' });
  for (let i = 0; i < 12; i++) env.set(`g${i}`, 'Check', 'Sold');
  env.gs.tidy();
  env.gs.tidy();
  assert.deepEqual(env.archive(), [], 'a fill-down is not drained ten an hour');
  env.gs.nightly();
  assert.equal(env.archive().length, 10);
  assert.equal(env.mails.filter((m) => /rows are marked Sold or Gone/.test(m.subject)).length, 1);
});

test('tidy leaves the shelf life and the link checks to the nightly run', () => {
  const env = installed([puppy('1', DOGZ(1))], { mode: 'LIVE' });
  env.set('1', 'First Seen', '2026-09-01');
  env.gs.tidy();
  assert.deepEqual(env.archive(), []);
});

test('install adds the price settings, an hourly tidy timer and a menu item', () => {
  const env = makeEnv({ rows: [puppy('1', DOGZ(1))], web: WEB });
  const report = env.gs.install();
  assert.equal(env.setting('PRICE_88'), 'ON');
  assert.equal(env.setting('NO_PRICE'), 'ALL');
  const tidy = env.triggers.filter((t) => t.handler === 'tidy');
  assert.equal(tidy.length, 1);
  assert.equal(tidy[0].everyHours, 1);
  env.gs.install();
  assert.equal(env.triggers.filter((t) => t.handler === 'tidy').length, 1, 'install twice, one timer');
  env.gs.onOpen();
  const item = env.menus.at(-1).items.find((i) => i.label === 'Tidy prices now');
  assert.equal(item?.fn, 'tidy');
  assert.match(report, /1\.4\.0/);
  assert.match(report, /Mark Up Price: typed values/);
});

test('install names a price column that is one formula', () => {
  const env = makeEnv({ rows: [puppy('1', DOGZ(1)), puppy('2', DOGZ(2))], web: WEB });
  env.setFormula('1', 'Mark Up Price', '=ARRAYFORMULA(IF(F2:F="",,F2:F+3500))');
  assert.match(env.gs.install(), /Mark Up Price: one formula fills the column/);
});

test('a renamed source-price column archives no row for having no price', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2), { price: 950, markup: '', half: '' })], { mode: 'LIVE' });
  env.live.rows[0][env.col('Price')] = 'Price (AUD)';
  env.gs.nightly();
  env.gs.tidy();
  assert.deepEqual(env.archive(), []);
  assert.match(String(env.lastLog().Note), /no "Price" heading/);
});

test('a price column filled by an array literal or a newer array function is left alone', () => {
  for (const formula of ['={"Mark Up Price";VSTACK(F2:F)}', '={"Mark Up Price";MAKEARRAY(9,1,LAMBDA(r,c,r))}', '=TRANSPOSE(F2:F)']) {
    const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }), puppy('2', DOGZ(2), { price: 950, markup: 4450, half: 2225 })], { mode: 'LIVE' });
    (env.live.rows[0].formulas ??= {})[env.col('Mark Up Price')] = formula;
    env.gs.nightly();
    assert.equal(env.get('2', 'Mark Up Price'), 4450, formula);
    assert.deepEqual(cellWrites(env, '2', 'Mark Up Price'), [], formula);
  }
});
