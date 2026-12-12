// Version 1.3.0 of the sheet script, run against the in-memory sheet as built: the $ format,
// the deposit switch, sold pictures, two clocks with RULES_START, and the intake of new
// listings from the second workbook.
// Run: npm run test:overseas-freshness
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv as rawEnv, puppy, page, HEADERS, DEFAULT_FORMAT } from './fake-apps-script.mjs';

const IRISH_LIVE = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const GUMTREE = (n) => `https://www.gumtree.com.au/s-ad/sydney/dogs-puppies/x/13300000${String(n).padStart(2, '0')}`;
const DOGZ = (n) => `https://www.dogzonline.com.au/breeds/puppies/litter-${n}.asp`;
const SOLD_IMG = 'https://cdn.example.com/uploads/au_puppy_sold/1.jpg';
const MONEY = '"$"#,##0';
const SCANS = 'https://docs.google.com/spreadsheets/d/second-workbook/edit';
const WEB = {
  'https://dogsforsaleireland.ie/robots.txt': { status: 200, body: 'User-agent: *\nDisallow: /wp-admin/\n' },
  [IRISH_LIVE]: page('Labrador puppy - Dogs For Sale Ireland'),
};
// Settings that 1.3.0 adds. Taking them out of the settings tab makes it look like 1.2.0's.
const NEW_SETTINGS = ['DEPOSIT', 'SOLD_PICTURE', 'SOLD_PICTURE_MARK', 'SHELF_DAYS_UNCHECKED', 'RULES_START', 'INTAKE', 'INTAKE_WORKBOOK', 'INTAKE_TAB', 'INTAKE_MAX'];

const envs = [];
const makeEnv = (opts) => { const env = rawEnv(opts); envs.push(env); return env; };
after(() => { for (const env of envs) assert.ok(env.neverFetched(), `requested a never-fetch site: ${env.requestedHosts().join(', ')}`); });

// A first install on 2026-11-26 in the given mode: RULES_START is empty, every rule is active.
function installed(rows, { mode = 'LIVE', web = WEB, settings = {} } = {}) {
  const env = makeEnv({ rows, web });
  env.gs.install();
  env.setting('MODE', mode);
  for (const [k, v] of Object.entries(settings)) env.setting(k, v);
  env.requests.length = 0;
  env.mails.length = 0;
  return env;
}
// The same sheet as 1.2.0 left it: installed, live, and without 1.3.0's settings.
function asOf120(env) {
  const t = env.tab('Freshness settings');
  t.rows = t.rows.filter((r) => !NEW_SETTINGS.includes(r?.[0]));
  return env;
}
const reasons = (env) => env.archive().map((a) => `${a.id}:${a.reason}`).sort();
const subjects = (env, re) => env.mails.filter((m) => re.test(m.subject)).length;
const cellWrites = (env, id, name) => {
  const row = env.live.rows.indexOf(env.rowOf(id)) + 1;
  return env.live.writes.filter((w) => w.row === row && w.col === env.col(name) + 1);
};
const daysAgo = (env, n) => new Date(Date.parse(`${env.today()}T00:00:00Z`) - n * 86400e3).toISOString().slice(0, 10);

// ---- Task 2.1: the $ and the birth date ----------------------------------------------------------

test('a price with no $ format gets it in LIVE and is only counted in DRY-RUN', () => {
  const dry = installed([puppy('1', DOGZ(1))], { mode: 'DRY-RUN' });
  dry.gs.nightly();
  assert.equal(dry.format('1', 'Mark Up Price'), DEFAULT_FORMAT);
  assert.equal(dry.lastLog().Formatted, 3);

  const live = installed([puppy('1', DOGZ(1))]);
  live.gs.tidy();
  for (const col of ['Price', 'Mark Up Price', '50% Price']) assert.equal(live.format('1', col), MONEY, col);
  assert.equal(live.lastLog().Formatted, 3);
});

test('a second tidy sets no format and logs nothing', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2))]);
  env.gs.tidy();
  const lines = env.table('Freshness log').length;
  const writes = env.live.formatWrites.length;
  env.gs.tidy();
  assert.equal(env.table('Freshness log').length, lines);
  assert.equal(env.live.formatWrites.length, writes);
});

test('a birth date shown as a bare number becomes a date, a typed text date is left alone', () => {
  const env = installed([puppy('1', DOGZ(1), { dob: 46279 }), puppy('2', DOGZ(2), { dob: '2026-09-14' })]);
  env.setFormat('2', 'Date of Birth', '@');
  env.gs.tidy();
  assert.equal(env.format('1', 'Date of Birth'), 'yyyy-mm-dd');
  assert.equal(env.get('1', 'Date of Birth'), 46279, 'the value is never changed');
  assert.equal(env.format('2', 'Date of Birth'), '@');
});

test('the source price is formatted, never rewritten', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 })]);
  env.gs.tidy();
  assert.equal(env.get('1', 'Price'), 950);
  assert.equal(env.format('1', 'Price'), MONEY);
  assert.deepEqual(cellWrites(env, '1', 'Price'), []);
});

test('a cell that already shows a currency keeps its format', () => {
  const env = installed([puppy('1', DOGZ(1))]);
  env.setFormat('1', 'Price', '[$€]#,##0');
  env.gs.tidy();
  assert.equal(env.format('1', 'Price'), '[$€]#,##0');
  assert.equal(env.format('1', 'Mark Up Price'), MONEY);
});

test('a price typed as text becomes the number and then shows the $', () => {
  const env = installed([puppy('1', DOGZ(1), { markup: '6088', half: 3044 })]);
  env.gs.tidy();
  assert.equal(env.get('1', 'Mark Up Price'), 6088);
  assert.equal(env.format('1', 'Mark Up Price'), MONEY);
});

// ---- Task 2.2: the deposit switch ------------------------------------------------------------------

test('DEPOSIT=ROUND writes the rounded deposit and the balance ends in 88', () => {
  const env = installed([
    puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }),
    puppy('2', DOGZ(2), { price: 3500, markup: 7088, half: 3544 }),
    puppy('3', DOGZ(3), { price: 1000, markup: 4588, half: 2294 }),
  ], { settings: { DEPOSIT: 'ROUND' } });
  env.gs.tidy();
  assert.deepEqual(['1', '2', '3'].map((id) => [env.get(id, 'Mark Up Price'), env.get(id, '50% Price')]), [[4488, 2200], [7088, 3500], [4588, 2200]]);
  for (const id of ['1', '2', '3']) assert.equal((env.get(id, 'Mark Up Price') - env.get(id, '50% Price')) % 100, 88);
});

test('DEPOSIT=HALF behaves as 1.2.0', () => {
  const env = installed([puppy('1', DOGZ(1), { price: 950, markup: 4450, half: 2225 }), puppy('2', DOGZ(2), { markup: 7088, half: 3544 })]);
  assert.equal(env.setting('DEPOSIT'), 'HALF');
  env.gs.tidy();
  assert.deepEqual([env.get('1', '50% Price'), env.get('2', '50% Price')], [2244, 3544]);
});

test('a deposit formula is wrapped, never overwritten', () => {
  const env = installed([puppy('1', DOGZ(1), { markup: 7088, half: 3544 })], { settings: { DEPOSIT: 'ROUND' } });
  env.setFormula('1', '50% Price', '=J2/2');
  env.gs.tidy();
  assert.equal(env.rowOf('1').formulas[env.col('50% Price')], '=IFERROR(FLOOR((J2/2),100),"")');
  assert.deepEqual(cellWrites(env, '1', '50% Price'), []);
  const before = env.live.formulaWrites.length;
  env.gs.tidy(); // the wrapped formula is left alone from now on
  assert.equal(env.live.formulaWrites.length, before);
});

test('a deposit formula is left alone under DEPOSIT=HALF', () => {
  const env = installed([puppy('1', DOGZ(1), { markup: 7088, half: 3544 })]);
  env.setFormula('1', '50% Price', '=J2/2');
  env.gs.tidy();
  assert.equal(env.rowOf('1').formulas[env.col('50% Price')], '=J2/2');
});

test('a deposit column filled by one formula is reported under DEPOSIT=ROUND, nothing written', () => {
  const env = installed([puppy('1', DOGZ(1), { markup: 7088, half: 3544 }), puppy('2', DOGZ(2), { markup: 6088, half: 3044 })], { settings: { DEPOSIT: 'ROUND' } });
  env.live.rows[0].formulas = { [env.col('50% Price')]: '=ARRAYFORMULA(IF(J2:J="","",J2:J/2))' };
  env.gs.tidy();
  assert.deepEqual(cellWrites(env, '1', '50% Price'), []);
  assert.match(env.lastLog().Note, /50% Price is filled by one formula/);
});

test('an upgrade from 1.2.0 adds DEPOSIT as HALF and changes no deposit', () => {
  const env = asOf120(installed([puppy('1', DOGZ(1), { markup: 7088, half: 3544 })]));
  env.gs.install();
  assert.equal(env.setting('DEPOSIT'), 'HALF');
  env.gs.tidy();
  assert.equal(env.get('1', '50% Price'), 3544);
  assert.match(env.table('Freshness log').filter((l) => l.Mode === 'INSTALL').at(-1).Note, /DEPOSIT HALF/);
});

// ---- Task 2.3: sold pictures -----------------------------------------------------------------------------

const soldRow = (id, url) => { const r = puppy(id, url); r[HEADERS.indexOf('Image URL')] = SOLD_IMG; return r; };

test('a row with a sold picture is archived as sold-picture', () => {
  const env = installed([soldRow('1', DOGZ(1)), puppy('2', DOGZ(2)), puppy('3', DOGZ(3))]);
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:sold-picture']);
  assert.equal(env.lastLog().SoldPicture, 1);
});

test('SOLD_PICTURE=OFF keeps it', () => {
  const env = installed([soldRow('1', DOGZ(1)), puppy('2', DOGZ(2))], { settings: { SOLD_PICTURE: 'OFF' } });
  env.gs.nightly();
  assert.deepEqual(reasons(env), []);
});

test('more than half the rows marked sold archives nothing and emails once', () => {
  const env = installed([soldRow('1', DOGZ(1)), soldRow('2', DOGZ(2)), puppy('3', DOGZ(3))]);
  env.gs.tidy();
  env.gs.nightly();
  assert.deepEqual(reasons(env), []);
  assert.equal(subjects(env, /too many rows look sold/), 1);
});

test('tidy archives sold pictures without a web request', () => {
  const env = installed([soldRow('1', IRISH_LIVE), puppy('2', DOGZ(2)), puppy('3', DOGZ(3))]);
  env.gs.tidy();
  assert.deepEqual(reasons(env), ['1:sold-picture']);
  assert.deepEqual(env.requests, []);
  assert.equal(env.mails.length, 0);
});

test('the weekly email counts the rows removed for a sold picture', () => {
  const env = installed([soldRow('1', DOGZ(1)), puppy('2', DOGZ(2)), puppy('3', DOGZ(3))]);
  env.gs.nightly();
  const body = env.gs.weeklyEmail();
  assert.match(body, /Rows removed for a sold picture: 1/);
});

// ---- Task 2.4: the shorter clock and RULES_START -----------------------------------------------------

test('an upgrade install sets RULES_START to tomorrow', () => {
  const env = asOf120(installed([puppy('1', DOGZ(1))]));
  env.gs.install();
  assert.equal(env.setting('RULES_START'), '2026-11-27');
});

test('a first install leaves RULES_START empty', () => {
  const env = installed([puppy('1', DOGZ(1))]);
  assert.equal(env.setting('RULES_START'), '');
});

test('running install again does not move RULES_START', () => {
  const env = asOf120(installed([puppy('1', DOGZ(1))]));
  env.gs.install();
  env.nextDay(3);
  env.gs.install();
  assert.equal(env.setting('RULES_START'), '2026-11-27');
});

test('on install day the new rules list rows and remove none', () => {
  const env = asOf120(installed([soldRow('1', DOGZ(1)), puppy('2', GUMTREE(2)), puppy('3', DOGZ(3)), puppy('4', DOGZ(4))]));
  env.set('2', 'First Seen', daysAgo(env, 9));
  env.gs.install();
  assert.match(env.table('Freshness log').at(-1).Note, /2 row\(s\) will leave from 2026-11-27/);
  env.gs.tidy();
  env.gs.nightly();
  assert.deepEqual(reasons(env), []);
  const preview = env.table('Freshness preview').map((p) => `${p['Puppy ID']}:${p.Reason}`).sort();
  assert.deepEqual(preview, ['1:sold-picture', '2:would-expire']);
  assert.equal(subjects(env, /too many|limit/), 0);
});

test('from the next day they remove them', () => {
  const env = asOf120(installed([soldRow('1', DOGZ(1)), puppy('2', GUMTREE(2)), puppy('3', DOGZ(3)), puppy('4', DOGZ(4))]));
  env.set('2', 'First Seen', daysAgo(env, 9));
  env.gs.install();
  env.gs.nightly();
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:sold-picture', '2:expired-unverified']);
});

test('a Gumtree row expires after SHELF_DAYS_UNCHECKED, an Irish row after SHELF_DAYS', () => {
  const env = installed([puppy('1', GUMTREE(1)), puppy('2', DOGZ(2)), puppy('3', IRISH_LIVE), puppy('4', DOGZ(4))]);
  env.set('1', 'First Seen', daysAgo(env, 8));
  env.set('2', 'First Seen', daysAgo(env, 7));
  env.set('3', 'First Seen', daysAgo(env, 8));
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:expired-unverified']);
});

test('a Live mark gives an unchecked row a fresh clock', () => {
  const env = installed([puppy('1', GUMTREE(1)), puppy('2', DOGZ(2))]);
  env.set('1', 'First Seen', daysAgo(env, 8));
  env.set('1', 'Check', 'Live');
  env.gs.nightly();
  assert.deepEqual(reasons(env), []);
  env.nextDay(7);
  env.gs.nightly();
  assert.deepEqual(reasons(env), []);
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:expired-unverified', '2:expired-unverified']); // row 2 was first seen at install
});

test('expired rows still obey the nightly limit', () => {
  const rows = Array.from({ length: 20 }, (_, i) => puppy(String(i + 1), GUMTREE(i + 1)));
  const env = installed(rows);
  for (let i = 1; i <= 20; i++) env.set(String(i), 'First Seen', daysAgo(env, 8));
  env.gs.nightly();
  assert.equal(env.archive().length, 10);
  assert.equal(env.data().length, 10);
});

test('the install report and the emails name both clocks', () => {
  const env = installed([puppy('1', DOGZ(1))]);
  assert.match(env.table('Freshness log').find((l) => l.Mode === 'INSTALL').Note, /21 days.*7 days/);
  const body = env.gs.weeklyEmail();
  assert.match(body, /21 days/);
  assert.match(body, /7 days/);
});

// ---- Task 5.3: new listings from the second workbook --------------------------------------------------

const scanRow = (id, url, { markup = 4450, image = 'https://img.example/n.jpg' } = {}) => {
  const r = puppy(id, url, { price: 950, markup, half: '' });
  r[HEADERS.indexOf('Image URL')] = image;
  return r;
};
function withScans(scanRows, intake, liveRows = [puppy('1', DOGZ(1)), puppy('2', DOGZ(2))]) {
  const env = installed(liveRows, { settings: { INTAKE: intake, INTAKE_WORKBOOK: SCANS } });
  const book = env.addBook(SCANS, [['AU Puppy Listings', [HEADERS, ...scanRows]]]);
  return { env, book };
}
const untouched = (book) => book.sheets.every((s) => !s.writes.length && !s.formulaWrites.length && !s.deleted.length && !s.formatWrites.length && !s.deletedColumns.length);

test('INTAKE=OFF opens nothing', () => {
  const { env } = withScans([scanRow('50', GUMTREE(50))], 'OFF');
  env.gs.nightly();
  assert.deepEqual(env.opened, []);
  assert.deepEqual(env.ids().sort(), ['1', '2']);
});

test('PREVIEW lists and adds none', () => {
  const { env, book } = withScans([scanRow('50', GUMTREE(50)), scanRow('1', DOGZ(1)), scanRow('51', GUMTREE(51), { markup: '' })], 'PREVIEW');
  env.gs.nightly();
  assert.deepEqual(env.ids().sort(), ['1', '2']);
  const preview = env.table('Freshness preview').filter((p) => p.Reason === 'would-add').map((p) => p['Puppy ID']);
  assert.deepEqual(preview, ['50']);
  assert.equal(env.lastLog().Added, 0);
  assert.ok(untouched(book));
});

test('ON appends new priced rows with the 88 price and First Seen', () => {
  const { env, book } = withScans([scanRow('50', GUMTREE(50)), scanRow('51', GUMTREE(51), { image: SOLD_IMG }), scanRow('52', DOGZ(52), { markup: 7000 })], 'ON');
  env.gs.nightly();
  assert.deepEqual(env.ids().sort(), ['1', '2', '50', '52']);
  assert.equal(env.get('50', 'Mark Up Price'), 4488);
  assert.equal(env.get('50', '50% Price'), 2244);
  assert.equal(env.get('52', 'Mark Up Price'), 7088);
  assert.equal(env.get('50', 'First Seen'), env.today());
  assert.equal(env.get('50', 'Breed'), 'Cavoodle');
  assert.equal(env.format('50', 'Mark Up Price'), MONEY);
  assert.equal(env.lastLog().Added, 2);
  assert.ok(untouched(book));
});

test('ON in DRY-RUN only previews', () => {
  const { env } = withScans([scanRow('50', GUMTREE(50))], 'ON');
  env.setting('MODE', 'DRY-RUN');
  env.gs.nightly();
  assert.deepEqual(env.ids().sort(), ['1', '2']);
  assert.deepEqual(env.table('Freshness preview').filter((p) => p.Reason === 'would-add').map((p) => p['Puppy ID']), ['50']);
});

test('a row already in the Archive is not added again', () => {
  const { env } = withScans([scanRow('2', DOGZ(2)), scanRow('60', DOGZ(2))], 'OFF', [puppy('1', DOGZ(1)), puppy('2', DOGZ(2)), puppy('3', DOGZ(3))]);
  env.set('2', 'Check', 'Sold');
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['2:owner-sold']);
  env.setting('INTAKE', 'ON');
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(env.ids().sort(), ['1', '3'], 'neither the sold id nor a new id on the sold page');
});

test('the nightly limit on intake: INTAKE_MAX rows a night', () => {
  const scans = Array.from({ length: 5 }, (_, i) => scanRow(String(70 + i), GUMTREE(70 + i)));
  const { env } = withScans(scans, 'ON');
  env.setting('INTAKE_MAX', 2);
  env.gs.nightly();
  assert.equal(env.lastLog().Added, 2);
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.lastLog().Added, 2);
});

test('a missing workbook logs a note and the run continues', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2))], { settings: { INTAKE: 'ON', INTAKE_WORKBOOK: 'https://docs.google.com/spreadsheets/d/gone/edit' } });
  env.set('1', 'Check', 'Sold');
  env.gs.nightly();
  assert.match(env.lastLog().Note, /new listings could not be read/);
  assert.deepEqual(reasons(env), ['1:owner-sold']);
});

test('a missing tab or heading in the second workbook logs a note', () => {
  const { env, book } = withScans([], 'ON');
  book.sheets[0].name = 'Other';
  env.gs.nightly();
  assert.match(env.lastLog().Note, /new listings could not be read.*AU Puppy Listings/);
});

test('three failed nights running email the owner once', () => {
  const env = installed([puppy('1', DOGZ(1))], { settings: { INTAKE: 'ON', INTAKE_WORKBOOK: 'https://docs.google.com/spreadsheets/d/gone/edit' } });
  for (let n = 0; n < 5; n++) { env.gs.nightly(); env.nextDay(); }
  assert.equal(subjects(env, /new listings could not be read/), 1);
});

test('the second workbook is never written', () => {
  const { env, book } = withScans([scanRow('50', GUMTREE(50)), scanRow('51', GUMTREE(51))], 'ON');
  env.gs.nightly();
  env.gs.tidy();
  env.nextDay();
  env.gs.nightly();
  assert.ok(untouched(book));
});

test('tidy never opens the second workbook', () => {
  const { env } = withScans([scanRow('50', GUMTREE(50))], 'ON');
  env.gs.tidy();
  assert.deepEqual(env.opened, []);
});

test('install adds the 1.3.0 settings with their defaults', () => {
  const env = installed([puppy('1', DOGZ(1))]);
  assert.deepEqual(NEW_SETTINGS.map((k) => [k, env.setting(k)]), [
    ['DEPOSIT', 'HALF'], ['SOLD_PICTURE', 'ON'], ['SOLD_PICTURE_MARK', '/au_puppy_sold/'], ['SHELF_DAYS_UNCHECKED', 7],
    ['RULES_START', ''], ['INTAKE', 'OFF'], ['INTAKE_WORKBOOK', ''], ['INTAKE_TAB', 'AU Puppy Listings'], ['INTAKE_MAX', 40],
  ]);
});

// ---- Final review of the branch ----------------------------------------------------------------------------

test('pasted over 1.2.0 but install not yet run: tidy and nightly remove nothing under the new rules', () => {
  const env = asOf120(installed([soldRow('1', DOGZ(1)), puppy('2', GUMTREE(2)), puppy('3', DOGZ(3)), puppy('4', DOGZ(4))]));
  env.set('2', 'First Seen', daysAgo(env, 11));
  env.gs.tidy();
  env.gs.nightly();
  assert.deepEqual(reasons(env), []);
  assert.match(env.lastLog().Note, /wait for install/);
});

test('a RULES_START that is not a date removes nothing under the new rules and says so', () => {
  const env = installed([soldRow('1', DOGZ(1)), puppy('2', DOGZ(2)), puppy('3', DOGZ(3))]);
  env.setting('RULES_START', 'tomorrow');
  env.gs.nightly();
  assert.deepEqual(reasons(env), []);
  assert.match(env.lastLog().Note, /RULES_START "tomorrow" is not a date/);
});

test('a text price in a Plain text cell becomes a number with the $, and the next hour leaves it', () => {
  const env = installed([puppy('1', DOGZ(1), { markup: '6088', half: 3044 })]);
  env.setFormat('1', 'Mark Up Price', '@');
  env.gs.tidy();
  assert.equal(env.get('1', 'Mark Up Price'), 6088);
  assert.equal(env.format('1', 'Mark Up Price'), MONEY);
  const lines = env.table('Freshness log').length;
  env.gs.tidy();
  assert.equal(env.table('Freshness log').length, lines);
});

test('intake leaves a column filled by one formula empty, so that formula keeps working', () => {
  const { env } = withScans([scanRow('50', GUMTREE(50))], 'ON');
  env.live.rows[0].formulas = { [env.col('Button')]: '=ARRAYFORMULA(IF(A2:A="","","https://wa.me/0?text="&A2:A))' };
  env.gs.nightly();
  assert.ok(env.ids().includes('50'));
  assert.equal(env.get('50', 'Button'), '');
  assert.equal(env.get('50', 'Mark Up Price'), 4488);
});

test('a column that cannot take a format does not stop the night: rows leave, the log line is written', () => {
  const env = installed([puppy('1', DOGZ(1)), puppy('2', DOGZ(2)), puppy('3', DOGZ(3))]);
  env.set('1', 'Check', 'Sold');
  env.live.failFormats = true;
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:owner-sold']);
  assert.match(env.lastLog().Note, /number formats could not be set/);
});

test('a second workbook that fails while being read does not stop the night', () => {
  const { env, book } = withScans([scanRow('50', GUMTREE(50))], 'ON');
  book.sheets[0].failReads = true;
  env.set('1', 'Check', 'Sold');
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:owner-sold']);
  assert.match(env.lastLog().Note, /new listings could not be read/);
});

// ---- Deferred minors, fixed on the owner's word (2026-12-12) ------------------------------------------------

test('formats are set only on the cells that need one; a blank birth date keeps no format of its own', () => {
  const env = installed([puppy('1', DOGZ(1), { dob: 46279 }), puppy('2', DOGZ(2), { dob: '' })]);
  env.gs.tidy();
  assert.equal(env.format('1', 'Date of Birth'), 'yyyy-mm-dd');
  assert.equal(Object.prototype.hasOwnProperty.call(env.rowOf('2').numFormats ?? {}, env.col('Date of Birth')), false);
});

test('under ROUND a deposit formula already wrapped but giving another deposit is reported', () => {
  const env = installed([puppy('1', DOGZ(1), { markup: 4588, half: 2300 }), puppy('2', DOGZ(2)), puppy('3', DOGZ(3))], { settings: { DEPOSIT: 'ROUND' } });
  env.setFormula('1', '50% Price', '=IFERROR(FLOOR((ROUND(J2/2,-2)),100),"")');
  env.gs.nightly();
  assert.deepEqual(cellWrites(env, '1', '50% Price'), []);
  assert.match(env.lastLog().Note, /1 deposit formula\(s\) give a deposit that is not half the price rounded down/);
});

test('the hourly tidy removes no sold picture before the first nightly run on or after RULES_START', () => {
  const env = asOf120(installed([soldRow('1', DOGZ(1)), puppy('2', DOGZ(2)), puppy('3', DOGZ(3)), puppy('4', DOGZ(4))]));
  env.gs.install();
  env.gs.nightly();
  env.nextDay();
  env.gs.tidy();
  assert.deepEqual(reasons(env), []);
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:sold-picture']);
  env.set('2', 'Image URL', SOLD_IMG);
  env.gs.tidy();
  assert.deepEqual(reasons(env), ['1:sold-picture', '2:sold-picture']);
});
