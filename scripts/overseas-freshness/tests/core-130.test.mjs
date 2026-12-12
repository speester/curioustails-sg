// Version 1.3.0 decision logic (gas/Core.gs): the deposit rule, sold pictures, two clocks,
// number formats and the intake of new listings from the second workbook.
// Run: npm run test:overseas-freshness
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGs } from '../load-gs.mjs';

const core = loadGs(['gas/Core.gs']);
const plain = (v) => JSON.parse(JSON.stringify(v));
const cfg = (over = {}) => ({ ...plain(core.FRESHNESS_DEFAULTS), ...over });

const TODAY = '2026-12-12';
const IRISH = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const DOGGO = 'https://doggo.com.au/puppy/c9ca0668';
const GUMTREE = 'https://www.gumtree.com.au/s-ad/sydney/dogs-puppies/x/1330000001';
const DOGZ = 'https://www.dogzonline.com.au/breeds/puppies/litter-1.asp';
const SOLD_IMG = 'https://cdn.example.com/uploads/au_puppy_sold/93334.jpg';

// ---- Task 1.1: the deposit -------------------------------------------------------------------

test('config: 1.3.0 defaults ship the deposit as HALF, sold pictures ON, a 7-day short clock, intake OFF', () => {
  const d = plain(core.FRESHNESS_DEFAULTS);
  assert.equal(d.DEPOSIT, 'HALF');
  assert.equal(d.SOLD_PICTURE, 'ON');
  assert.equal(d.SOLD_PICTURE_MARK, '/au_puppy_sold/');
  assert.equal(d.SHELF_DAYS_UNCHECKED, 7);
  assert.equal(d.INTAKE, 'OFF');
  assert.equal(d.INTAKE_TAB, 'AU Puppy Listings');
  assert.equal(d.INTAKE_MAX, 40);
  assert.equal(d.INTAKE_WORKBOOK, '');
});

test('depositFor: half the price rounded down to a whole hundred (owner rule B, 2026-12-11)', () => {
  const cases = [[4488, 2200], [4388, 2100], [4588, 2200], [7088, 3500], [7588, 3700], [11588, 5700], [1088, 500]];
  for (const [p, d] of cases) assert.equal(core.depositFor(p), d, String(p));
});

test('depositFor: for every price ending in 88 the deposit is a round hundred and the balance ends in 88', () => {
  for (let p = 1088; p <= 20088; p += 100) {
    const d = core.depositFor(p);
    assert.equal(d % 100, 0, `deposit of ${p}`);
    assert.equal((p - d) % 100, 88, `balance of ${p}`);
  }
});

test('priceAction DEPOSIT=ROUND: the selling price ends in 88 and the deposit is the rounded one', () => {
  const round = cfg({ DEPOSIT: 'ROUND' });
  assert.deepEqual(plain(core.priceAction({ price: 950, markup: 4450, half: 2225 }, round)), { kind: 'fix', markup: 4488, half: 2200 });
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: 7088, half: 3544 }, round)), { kind: 'fix', markup: 7088, half: 3500 });
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: 7088, half: 3500 }, round)), { kind: 'ok', markup: 7088, half: 3500 });
});

test('priceAction DEPOSIT=HALF: as 1.2.0, exactly half', () => {
  const half = cfg({ DEPOSIT: 'HALF' });
  assert.deepEqual(plain(core.priceAction({ price: 950, markup: 4450, half: 2225 }, half)), { kind: 'fix', markup: 4488, half: 2244 });
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: 7088, half: 3544 }, half)), { kind: 'ok', markup: 7088, half: 3544 });
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: 7088, half: 3500 }, half)), { kind: 'fix', markup: 7088, half: 3544 });
});

test('priceAction PRICE_88=OFF: ok whatever DEPOSIT says', () => {
  for (const DEPOSIT of ['HALF', 'ROUND']) {
    assert.equal(core.priceAction({ price: 950, markup: 4450, half: 2225 }, cfg({ PRICE_88: 'OFF', MIN_PRICE: 0, DEPOSIT })).kind, 'ok', DEPOSIT);
  }
});

test('priceAction: a price held as text that reads as the wanted number is fixed to the number', () => {
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: '7088', half: 3544 }, cfg())), { kind: 'fix', markup: 7088, half: 3544 });
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: '$7,088', half: 3544 }, cfg())), { kind: 'fix', markup: 7088, half: 3544 });
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: 7088, half: '3500' }, cfg({ DEPOSIT: 'ROUND' }))), { kind: 'fix', markup: 7088, half: 3500 });
});

test('wrapDepositFormula: a deposit formula is wrapped once to round down to a hundred', () => {
  assert.equal(core.wrapDepositFormula('=J2/2'), '=IFERROR(FLOOR((J2/2),100),"")');
  assert.equal(core.wrapDepositFormula('=IFERROR(FLOOR((J2/2),100),"")'), '=IFERROR(FLOOR((J2/2),100),"")');
  assert.equal(core.wrapDepositFormula(' =J7*0.5 '), '=IFERROR(FLOOR((J7*0.5),100),"")');
});

test('readSettings: DEPOSIT is read and tidied; anything else falls back with a note', () => {
  assert.equal(core.readSettings([['DEPOSIT', 'round']], core.FRESHNESS_DEFAULTS).cfg.DEPOSIT, 'ROUND');
  const bad = plain(core.readSettings([['DEPOSIT', 'maybe']], core.FRESHNESS_DEFAULTS));
  assert.equal(bad.cfg.DEPOSIT, 'HALF');
  assert.match(bad.notes.join(';'), /DEPOSIT "MAYBE"/);
});

// ---- Task 1.2: the sold picture --------------------------------------------------------------------

test('isSoldPicture: a "found a loving home" picture address is a sold sign', () => {
  assert.equal(core.isSoldPicture(SOLD_IMG, cfg()), true);
  assert.equal(core.isSoldPicture('https://CDN.example.com/x/AU_PUPPY_SOLD/1.jpg', cfg()), true);
  assert.equal(core.isSoldPicture('https://i.ebayimg.com/images/g/abc/s-l1600.jpg', cfg()), false); // Gumtree
  assert.equal(core.isSoldPicture('https://d1234.cloudfront.net/puppies/88.jpg', cfg()), false);
  assert.equal(core.isSoldPicture('', cfg()), false);
  assert.equal(core.isSoldPicture(null, cfg()), false);
  assert.equal(core.isSoldPicture(SOLD_IMG, cfg({ SOLD_PICTURE: 'OFF' })), false);
  assert.equal(core.isSoldPicture(SOLD_IMG, cfg({ SOLD_PICTURE_MARK: '' })), false);
});

test('soldPicturesUnsafe: more than half the rows marked sold means a mark typed wrong', () => {
  assert.equal(core.soldPicturesUnsafe(220, 38), false);
  assert.equal(core.soldPicturesUnsafe(220, 111), true);
  assert.equal(core.soldPicturesUnsafe(220, 110), false);
  assert.equal(core.soldPicturesUnsafe(0, 0), false);
});

test('sortArchive: sold-picture rows go with the source findings, before expired rows', () => {
  const list = [{ id: 'e', reason: 'expired-unverified', base: '2026-11-01' }, { id: 'p', reason: 'sold-picture', base: '2026-12-01' }, { id: 'g', reason: 'source-gone', base: '2026-11-01' }];
  assert.deepEqual(plain(core.sortArchive(list)).map((a) => a.id), ['p', 'g', 'e']);
});

test('readSettings: SOLD_PICTURE and SOLD_PICTURE_MARK are read; a cleared mark switches the rule off', () => {
  const got = plain(core.readSettings([['SOLD_PICTURE', 'off'], ['SOLD_PICTURE_MARK', ' /sold-pics/ ']], core.FRESHNESS_DEFAULTS));
  assert.equal(got.cfg.SOLD_PICTURE, 'OFF');
  assert.equal(got.cfg.SOLD_PICTURE_MARK, '/sold-pics/');
  assert.equal(core.readSettings([['SOLD_PICTURE_MARK', '']], core.FRESHNESS_DEFAULTS).cfg.SOLD_PICTURE_MARK, '');
  assert.equal(core.readSettings([], core.FRESHNESS_DEFAULTS).cfg.SOLD_PICTURE_MARK, '/au_puppy_sold/');
});

// ---- Task 1.3: the shorter clock -------------------------------------------------------------------

test('shelfDaysFor: links a script may open keep SHELF_DAYS, the rest get SHELF_DAYS_UNCHECKED', () => {
  const c = cfg({ SHELF_DAYS: 21, SHELF_DAYS_UNCHECKED: 7 });
  assert.equal(core.shelfDaysFor(IRISH, c), 21);
  assert.equal(core.shelfDaysFor(DOGGO, c), 21);
  assert.equal(core.shelfDaysFor(GUMTREE, c), 7);
  assert.equal(core.shelfDaysFor(DOGZ, c), 7);
  assert.equal(core.shelfDaysFor('https://example.org/pup', c), 7);
  assert.equal(core.shelfDaysFor('', c), 7);
});

test('rulesActive: empty start means active; before the start day not, from it yes', () => {
  assert.equal(core.rulesActive(TODAY, ''), true);
  assert.equal(core.rulesActive(TODAY, null), true);
  assert.equal(core.rulesActive(TODAY, '2026-12-13'), false);
  assert.equal(core.rulesActive(TODAY, '2026-12-12'), true);
  assert.equal(core.rulesActive(TODAY, '2026-12-01'), true);
});

const row = (over = {}) => ({ url: GUMTREE, firstSeen: '2026-12-04', lastChecked: '', check: '', ...over });

test('rowAction: an unchecked-site row expires after SHELF_DAYS_UNCHECKED', () => {
  assert.deepEqual(plain(core.rowAction(row({ firstSeen: '2026-12-04' }), undefined, TODAY, cfg())), { action: 'archive', reason: 'expired-unverified', lastChecked: '' }); // 8 days
  assert.equal(core.rowAction(row({ firstSeen: '2026-12-05' }), undefined, TODAY, cfg()).action, 'keep'); // 7 days
});

test('rowAction: a Last Checked 2 days ago keeps an 8-day unchecked row', () => {
  assert.equal(core.rowAction(row({ lastChecked: '2026-12-10' }), undefined, TODAY, cfg()).action, 'keep');
});

test('rowAction: before RULES_START the short clock only says would-expire', () => {
  assert.deepEqual(plain(core.rowAction(row(), undefined, TODAY, cfg(), false)), { action: 'keep', reason: 'would-expire', lastChecked: '' });
  // A row past the old 21 days still leaves: that rule was already in force.
  assert.equal(core.rowAction(row({ firstSeen: '2026-11-20' }), undefined, TODAY, cfg(), false).reason, 'expired-unverified');
});

test('rowAction: an Irish row keeps the 21-day clock', () => {
  assert.equal(core.rowAction(row({ url: IRISH }), undefined, TODAY, cfg()).action, 'keep'); // 8 days
  assert.equal(core.rowAction(row({ url: IRISH, firstSeen: '2026-11-20' }), undefined, TODAY, cfg()).reason, 'expired-unverified'); // 22 days
});

test('readSettings: SHELF_DAYS_UNCHECKED is a whole number from 3 to 90, default 7', () => {
  assert.equal(core.readSettings([['SHELF_DAYS_UNCHECKED', '14']], core.FRESHNESS_DEFAULTS).cfg.SHELF_DAYS_UNCHECKED, 14);
  assert.equal(core.readSettings([['SHELF_DAYS_UNCHECKED', '3']], core.FRESHNESS_DEFAULTS).cfg.SHELF_DAYS_UNCHECKED, 3);
  const bad = plain(core.readSettings([['SHELF_DAYS_UNCHECKED', '2']], core.FRESHNESS_DEFAULTS));
  assert.equal(bad.cfg.SHELF_DAYS_UNCHECKED, 7);
  assert.equal(bad.notes.length, 1);
});

// ---- Task 1.4: which cells need a format ------------------------------------------------------------

test('needsMoneyFormat: a number shown without a currency sign needs the $ format', () => {
  assert.equal(core.needsMoneyFormat(7088, '0.###'), true);
  assert.equal(core.needsMoneyFormat(7088, '0.###############'), true);
  assert.equal(core.needsMoneyFormat(7088, '"$"#,##0'), false);
  assert.equal(core.needsMoneyFormat(7088, '[$€]#,##0'), false);
  assert.equal(core.needsMoneyFormat(7088, '£#,##0'), false);
  assert.equal(core.needsMoneyFormat('', '0.###'), false);
  assert.equal(core.needsMoneyFormat('POA', '0.###'), false);
  assert.equal(core.needsMoneyFormat('7088', '0.###'), false); // text: the price pass turns it into a number first
});

test('needsDateFormat: a birth date shown as a bare serial number needs a date format', () => {
  assert.equal(core.needsDateFormat(46279, '0.###'), true);
  assert.equal(core.needsDateFormat(46279, 'yyyy-mm-dd'), false);
  assert.equal(core.needsDateFormat(46279, 'd/m/yyyy'), false);
  assert.equal(core.needsDateFormat('2026-09-14', '@'), false);
  assert.equal(core.needsDateFormat('', '0.###'), false);
  assert.equal(core.needsDateFormat(12, '0.###'), false); // not a date serial
  assert.equal(core.needsDateFormat(new Date(2026, 8, 14), 'yyyy-mm-dd'), false);
});

// ---- Task 5.2: intake of new listings from the second workbook -------------------------------------

const cand = (id, url, { markup = 4450, image = 'https://img.example/p.jpg', breed = 'Cavoodle' } = {}) => ({
  id, url, image, markup,
  cells: { 'Puppy ID': id, 'Breed': breed, 'Age': '', 'Date of Birth': '', 'Gender': 'Male', 'Price': 950, 'Image URL': image, 'Listing URL': url, 'Website': 'Gumtree', 'Mark Up Price': markup, '50% Price': '', 'Notes': '', 'Button': '', 'Origin': 'Australia' },
});
const known = (ids = [], links = [], archivedLinks = []) => ({ ids: Object.fromEntries(ids.map((i) => [i, true])), links: Object.fromEntries(links.map((l) => [l, true])), archivedLinks: Object.fromEntries(archivedLinks.map((l) => [l, true])) });
const skippedFor = (res, why) => plain(res.skipped).filter((s) => s.why === why).map((s) => s.id || s.url);

test('intakeCandidates: known, no-link, no-price and sold-picture rows are skipped', () => {
  const rows = [
    cand('1', GUMTREE + '1'), // known id
    cand('', GUMTREE + '2'), // no id, known link
    cand('3', ''), // no link
    cand('4', GUMTREE + '4', { markup: '' }), // no price
    cand('5', GUMTREE + '5', { markup: 'POA' }),
    cand('6', GUMTREE + '6', { markup: 450 }), // under PRICE_MIN
    cand('7', GUMTREE + '7', { image: SOLD_IMG }),
    cand('8', GUMTREE + '8'),
  ];
  const res = core.intakeCandidates(rows, known(['1'], [GUMTREE + '2']), cfg());
  assert.deepEqual(plain(res.add).map((a) => a.id), ['8']);
  assert.deepEqual(skippedFor(res, 'known'), ['1', GUMTREE + '2']);
  assert.deepEqual(skippedFor(res, 'no-link'), ['3']);
  assert.deepEqual(skippedFor(res, 'no-price'), ['4', '5', '6']);
  assert.deepEqual(skippedFor(res, 'sold-picture'), ['7']);
});

test('intakeCandidates: two new puppies on one listing page (a litter) are both added; a repeated id once', () => {
  const res = core.intakeCandidates([cand('21', GUMTREE + 'L'), cand('22', GUMTREE + 'L'), cand('21', GUMTREE + 'L')], known(), cfg());
  assert.deepEqual(plain(res.add).map((a) => a.id), ['21', '22']);
  assert.deepEqual(skippedFor(res, 'known'), ['21']);
});

test('intakeCandidates: a link archived as sold or gone is not added again under a new id', () => {
  const res = core.intakeCandidates([cand('31', GUMTREE + 'S')], known([], [], [GUMTREE + 'S']), cfg());
  assert.deepEqual(plain(res.add), []);
  assert.deepEqual(skippedFor(res, 'archived'), ['31']);
});

test('intakeCandidates: at most INTAKE_MAX rows, the first ones in sheet order', () => {
  const rows = Array.from({ length: 60 }, (_, i) => cand(String(100 + i), `${GUMTREE}${i}`));
  const res = core.intakeCandidates(rows, known(), cfg({ INTAKE_MAX: 40 }));
  assert.equal(res.add.length, 40);
  assert.equal(res.add[0].id, '100');
  assert.equal(res.add[39].id, '139');
  assert.equal(skippedFor(res, 'over-limit').length, 20);
});

test('intakeCandidates: an added row carries the 88 price and the deposit of the rule in force', () => {
  const half = core.intakeCandidates([cand('41', GUMTREE + 'A', { markup: '$4,450' })], known(), cfg()).add[0];
  assert.equal(half.cells['Mark Up Price'], 4488);
  assert.equal(half.cells['50% Price'], 2244);
  assert.equal(half.cells['Breed'], 'Cavoodle');
  assert.deepEqual(Object.keys(plain(half.cells)), ['Puppy ID', 'Breed', 'Age', 'Date of Birth', 'Gender', 'Price', 'Image URL', 'Listing URL', 'Website', 'Mark Up Price', '50% Price', 'Notes', 'Button', 'Origin']);
  const round = core.intakeCandidates([cand('42', GUMTREE + 'B', { markup: 4588 })], known(), cfg({ DEPOSIT: 'ROUND' })).add[0];
  assert.equal(round.cells['Mark Up Price'], 4588);
  assert.equal(round.cells['50% Price'], 2200);
});

test('readSettings: the intake settings are read and tidied', () => {
  const got = plain(core.readSettings([['INTAKE', 'preview'], ['INTAKE_WORKBOOK', ' https://docs.google.com/spreadsheets/d/x/edit '], ['INTAKE_TAB', ''], ['INTAKE_MAX', '25']], core.FRESHNESS_DEFAULTS));
  assert.equal(got.cfg.INTAKE, 'PREVIEW');
  assert.equal(got.cfg.INTAKE_WORKBOOK, 'https://docs.google.com/spreadsheets/d/x/edit');
  assert.equal(got.cfg.INTAKE_TAB, 'AU Puppy Listings');
  assert.equal(got.cfg.INTAKE_MAX, 25);
  assert.equal(core.readSettings([['INTAKE_MAX', '500']], core.FRESHNESS_DEFAULTS).cfg.INTAKE_MAX, 40);
});
