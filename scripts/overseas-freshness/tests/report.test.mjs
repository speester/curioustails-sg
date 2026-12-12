// The outside check (report.mjs): is every row in the public feed within the rules?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarise, formatReport, parseArgs } from '../report.mjs';

const TODAY = '2026-11-26';
const DOGZ = 'https://www.dogzonline.com.au/breeds/puppies/litter-1.asp';
const IRISH = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const row = (url, firstSeen, lastChecked, markup = 4488) => ({ 'PuppyID-': '1', 'ListingURL-': url, 'FirstSeen-': firstSeen, 'LastChecked-': lastChecked, 'MarkUpPrice-': markup });

test('summarise: a feed with no FirstSeen- column fails on every row', () => {
  const got = summarise([{ 'PuppyID-': '1', 'ListingURL-': DOGZ }, { 'PuppyID-': '2', 'ListingURL-': IRISH }], { today: TODAY, shelfDays: 21 });
  assert.deepEqual(got, { rows: 2, hasColumns: false, noFirstSeen: 2, pastShelf: 0, staleChecked: 0, noPrice: 2, not88: 0, noDollar: 0, depositBad: 0, soldPicture: 0, uncheckedOld: 0, ok: false });
});

test('summarise: rows inside the rules pass', () => {
  const got = summarise([
    row(DOGZ, '2026-11-05', ''), // exactly 21 days: still inside
    row(DOGZ, '2026-09-01', '2026-11-20'), // confirmed 6 days ago
    row(IRISH, '2026-09-01', '2026-11-25'), // checked last night
    row(IRISH, 46350, 46351), // dates as Sheets serial numbers: 2026-11-24 and 2026-11-25
  ], { today: TODAY, shelfDays: 21 });
  assert.deepEqual(got, { rows: 4, hasColumns: true, noFirstSeen: 0, pastShelf: 0, staleChecked: 0, noPrice: 0, not88: 0, noDollar: 0, depositBad: 0, soldPicture: 0, uncheckedOld: 0, ok: true });
});

test('summarise: a row more than a day past its shelf life is counted', () => {
  const got = summarise([
    row(DOGZ, '2026-11-04', ''), // 22 days: one day of grace, tonight's run takes it
    row(DOGZ, '2026-11-03', ''), // 23 days: the script should have removed it
    row(DOGZ, '2026-09-01', '2026-11-01'), // confirmed 25 days ago
  ], { today: TODAY, shelfDays: 21 });
  assert.equal(got.pastShelf, 2);
  assert.equal(got.ok, false);
});

test('summarise: a checkable link nobody has checked for over a week is counted', () => {
  const got = summarise([
    row(IRISH, '2026-11-01', '2026-11-18'), // 8 days since the last check
    row(IRISH, '2026-11-17', ''), // never checked, in the sheet for 9 days
    row(IRISH, '2026-11-24', ''), // new: not stale yet
    row(DOGZ, '2026-11-10', ''), // a site no script may open is never "stale"
  ], { today: TODAY, shelfDays: 21 });
  assert.equal(got.staleChecked, 2);
  assert.equal(got.pastShelf, 0);
  assert.equal(got.ok, false);
});

test('summarise: the columns are found however the feed spells them', () => {
  // The feed renames the sheet's headings ("Listing URL" becomes "ListingURL-"). How it will
  // name the three new columns is not known until the script is installed.
  const rows = [{ 'Puppy ID': '1', 'Listing URL': IRISH, 'First Seen': '2026-09-01', 'Last Checked': '2026-11-25' }, { 'puppyid-': '2', 'listingurl-': IRISH, 'firstseen-': '2026-11-01', 'lastchecked-': '2026-11-10' }];
  assert.deepEqual(summarise(rows, { today: TODAY, shelfDays: 21 }), { rows: 2, hasColumns: true, noFirstSeen: 0, pastShelf: 0, staleChecked: 1, noPrice: 2, not88: 0, noDollar: 0, depositBad: 0, soldPicture: 0, uncheckedOld: 0, ok: false });
});

test('summarise: the shelf life is a parameter', () => {
  assert.equal(summarise([row(DOGZ, '2026-11-05', '')], { today: TODAY, shelfDays: 14 }).pastShelf, 1);
  assert.equal(summarise([row(DOGZ, '2026-11-05', '')], { today: TODAY, shelfDays: 28 }).pastShelf, 0);
});

test('formatReport prints counts only: no link, no puppy ID', () => {
  const text = formatReport(summarise([row(DOGZ, '2026-11-03', ''), row(IRISH, '', '')], { today: TODAY, shelfDays: 21 }), { today: TODAY, shelfDays: 21 });
  assert.doesNotMatch(text, /https?:|dogzonline|dogsforsaleireland/);
  assert.match(text, /rows: 2/);
  assert.match(text, /FAIL/);
});

test('parseArgs reads --shelf-days and rejects nonsense', () => {
  assert.equal(parseArgs([]).shelfDays, 21);
  assert.equal(parseArgs(['--shelf-days', '28']).shelfDays, 28);
  assert.equal(parseArgs(['--shelf-days=14']).shelfDays, 14);
  assert.throws(() => parseArgs(['--shelf-days', 'soon']), /shelf-days/);
});

// ---- 1.2.0: prices -------------------------------------------------------------------------------

test('summarise: a row with no selling price is counted and fails the check', () => {
  const got = summarise([row(DOGZ, '2026-11-20', ''), row(DOGZ, '2026-11-20', '', ''), row(DOGZ, '2026-11-20', '', 'POA')], { today: TODAY, shelfDays: 21 });
  assert.equal(got.noPrice, 2);
  assert.equal(got.ok, false);
});

test('summarise: a selling price not ending in 88 is counted, as number or text', () => {
  const got = summarise([row(DOGZ, '2026-11-20', '', 4450), row(DOGZ, '2026-11-20', '', '$4,488'), row(DOGZ, '2026-11-20', '', '7,000')], { today: TODAY, shelfDays: 21 });
  assert.equal(got.not88, 2);
  assert.equal(got.noPrice, 0);
  assert.equal(got.ok, false);
});

test('summarise: --allow-no-price drops the no-price count from the verdict, not from the report', () => {
  const rows = [row(DOGZ, '2026-11-20', ''), row(DOGZ, '2026-11-20', '', '')];
  const got = summarise(rows, { today: TODAY, shelfDays: 21, allowNoPrice: true });
  assert.equal(got.noPrice, 1);
  assert.equal(got.ok, true);
  assert.equal(summarise([row(DOGZ, '2026-11-20', '', 4450)], { today: TODAY, shelfDays: 21, allowNoPrice: true }).ok, false, 'a price not ending in 88 still fails');
});

test('summarise: the selling price is found however the feed spells it', () => {
  const got = summarise([{ 'Puppy ID': '1', 'Listing URL': DOGZ, 'First Seen': '2026-11-20', 'Mark Up Price': 4450 }], { today: TODAY, shelfDays: 21 });
  assert.equal(got.not88, 1);
});

test('formatReport prints the two price counts, still no link and no puppy ID', () => {
  const opts = { today: TODAY, shelfDays: 21 };
  const text = formatReport(summarise([row(DOGZ, '2026-11-20', '', 4450), row(DOGZ, '2026-11-20', '', '')], opts), opts);
  assert.match(text, /rows with no selling price: 1/);
  assert.match(text, /selling prices not ending in 88: 1/);
  assert.doesNotMatch(text, /https?:|dogzonline/);
});

test('parseArgs reads --allow-no-price', () => {
  assert.equal(parseArgs([]).allowNoPrice, false);
  assert.equal(parseArgs(['--allow-no-price']).allowNoPrice, true);
  assert.equal(parseArgs(['--allow-no-price', '--shelf-days', '28']).shelfDays, 28);
});

// ---- 1.3.0: the $ sign, the deposit, sold pictures, the short clock --------------------------------

const GUMTREE = 'https://www.gumtree.com.au/s-ad/sydney/dogs-puppies/x/1330000001';
const SOLD_IMG = 'https://cdn.example.com/uploads/au_puppy_sold/1.jpg';
// A feed row as readFeed builds it: values, plus the text the sheet shows in __formatted.
const fed = (over = {}, shown = {}) => ({ 'PuppyID-': '1', 'ListingURL-': IRISH, 'FirstSeen-': '2026-11-20', 'LastChecked-': '2026-11-25', 'Price-': 3500, 'MarkUpPrice-': 7088, '50%Price-': 3500, 'ImageURL-': 'https://img.example/p.jpg', ...over, __formatted: { 'Price-': '$3,500', 'MarkUpPrice-': '$7,088', '50%Price-': '$3,500', ...shown } });

test('summarise: a price shown without $ is counted', () => {
  const got = summarise([fed(), fed({}, { 'MarkUpPrice-': '7088' }), fed({}, { 'Price-': '3500', '50%Price-': '3500' })], { today: TODAY, shelfDays: 21, deposit: 'round', uncheckedDays: 7 });
  assert.equal(got.noDollar, 2);
  assert.equal(got.ok, false);
});

test('summarise: deposits are checked against the rule asked for', () => {
  const rows = [fed(), fed({ '50%Price-': 3544 }, { '50%Price-': '$3,544' }), fed({ 'MarkUpPrice-': 4588, '50%Price-': 2200 }, { 'MarkUpPrice-': '$4,588', '50%Price-': '$2,200' })];
  assert.equal(summarise(rows, { today: TODAY, shelfDays: 21, deposit: 'round', uncheckedDays: 7 }).depositBad, 1);
  assert.equal(summarise(rows, { today: TODAY, shelfDays: 21, deposit: 'half', uncheckedDays: 7 }).depositBad, 2);
  assert.equal(summarise(rows, { today: TODAY, shelfDays: 21 }).depositBad, 0, 'no rule asked for, no deposit check');
});

test('summarise: rows with a sold picture are counted', () => {
  const got = summarise([fed(), fed({ 'ImageURL-': SOLD_IMG })], { today: TODAY, shelfDays: 21, deposit: 'round', uncheckedDays: 7 });
  assert.equal(got.soldPicture, 1);
  assert.equal(got.ok, false);
});

test('summarise: rows on unchecked sites past the short clock are counted, with a day of grace', () => {
  const rows = [fed({ 'ListingURL-': GUMTREE, 'FirstSeen-': '2026-11-18', 'LastChecked-': '' }), fed({ 'ListingURL-': GUMTREE, 'FirstSeen-': '2026-11-17', 'LastChecked-': '' }), fed({ 'ListingURL-': IRISH, 'FirstSeen-': '2026-11-10', 'LastChecked-': '2026-11-25' })];
  const got = summarise(rows, { today: TODAY, shelfDays: 21, deposit: 'round', uncheckedDays: 7 });
  assert.equal(got.uncheckedOld, 1); // 9 days; the 8-day row leaves tonight
  assert.equal(got.ok, false);
});

test('summarise: a clean 1.3.0 feed passes', () => {
  const got = summarise([fed(), fed({ 'ListingURL-': GUMTREE, 'FirstSeen-': '2026-11-22', 'LastChecked-': '' })], { today: TODAY, shelfDays: 21, deposit: 'round', uncheckedDays: 7 });
  assert.equal(got.ok, true, JSON.stringify(got));
});

test('formatReport prints the four 1.3.0 counts, no link and no puppy ID', () => {
  const opts = { today: TODAY, shelfDays: 21, deposit: 'round', uncheckedDays: 7 };
  const text = formatReport(summarise([fed({ 'ImageURL-': SOLD_IMG }, { 'MarkUpPrice-': '7088' })], opts), opts);
  assert.match(text, /prices shown without \$: 1/);
  assert.match(text, /deposits that break the ROUND rule: 0/);
  assert.match(text, /rows with a sold picture: 1/);
  assert.match(text, /rows on unchecked sites older than 7 days: 0/);
  assert.doesNotMatch(text, /https?:|gumtree|cdn\.example/);
});

test('parseArgs reads --deposit and --unchecked-days, with the plan defaults', () => {
  assert.equal(parseArgs([]).deposit, 'round');
  assert.equal(parseArgs([]).uncheckedDays, 7);
  assert.equal(parseArgs(['--deposit', 'half']).deposit, 'half');
  assert.equal(parseArgs(['--deposit=ROUND']).deposit, 'round');
  assert.equal(parseArgs(['--unchecked-days', '14']).uncheckedDays, 14);
  assert.throws(() => parseArgs(['--deposit', 'third']), /deposit/);
  assert.throws(() => parseArgs(['--unchecked-days', '0']), /unchecked-days/);
});

test('summarise: a price shown in euros is not counted as missing its $', () => {
  const got = summarise([fed({}, { 'Price-': '€950' })], { today: TODAY, shelfDays: 21, deposit: 'half', uncheckedDays: 7 });
  assert.equal(got.noDollar, 0);
});
