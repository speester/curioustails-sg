// The outside check (report.mjs): is every row in the public feed within the rules?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarise, formatReport, parseArgs } from '../report.mjs';

const TODAY = '2026-11-26';
const DOGZ = 'https://www.dogzonline.com.au/breeds/puppies/litter-1.asp';
const IRISH = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const row = (url, firstSeen, lastChecked) => ({ 'PuppyID-': '1', 'ListingURL-': url, 'FirstSeen-': firstSeen, 'LastChecked-': lastChecked });

test('summarise: a feed with no FirstSeen- column fails on every row', () => {
  const got = summarise([{ 'PuppyID-': '1', 'ListingURL-': DOGZ }, { 'PuppyID-': '2', 'ListingURL-': IRISH }], { today: TODAY, shelfDays: 21 });
  assert.deepEqual(got, { rows: 2, hasColumns: false, noFirstSeen: 2, pastShelf: 0, staleChecked: 0, ok: false });
});

test('summarise: rows inside the rules pass', () => {
  const got = summarise([
    row(DOGZ, '2026-11-05', ''), // exactly 21 days: still inside
    row(DOGZ, '2026-09-01', '2026-11-20'), // confirmed 6 days ago
    row(IRISH, '2026-09-01', '2026-11-25'), // checked last night
    row(IRISH, 46350, 46351), // dates as Sheets serial numbers: 2026-11-24 and 2026-11-25
  ], { today: TODAY, shelfDays: 21 });
  assert.deepEqual(got, { rows: 4, hasColumns: true, noFirstSeen: 0, pastShelf: 0, staleChecked: 0, ok: true });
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
  assert.deepEqual(summarise(rows, { today: TODAY, shelfDays: 21 }), { rows: 2, hasColumns: true, noFirstSeen: 0, pastShelf: 0, staleChecked: 1, ok: false });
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
