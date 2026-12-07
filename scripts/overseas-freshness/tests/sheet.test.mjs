// The sheet script (gas/Main.gs + gas/Core.gs, as built) run against an in-memory sheet.
// Run: npm run test:overseas-freshness
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildText, DIST } from '../build-gs.mjs';
import { makeEnv as rawEnv, puppy, page, HEADERS, FEED_HEADERS } from './fake-apps-script.mjs';

const IRISH_DEAD = 'https://dogsforsaleireland.ie/ad/boxer-puppy/';
const IRISH_LIVE = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const DOGGO_LIVE = 'https://doggo.com.au/puppy/c9ca0668';
const DOGZ = (n) => `https://www.dogzonline.com.au/breeds/puppies/litter-${n}.asp`;
const GUMTREE = 'https://www.gumtree.com.au/s-ad/sydney/dogs-puppies/x/1330000001';
const ROBOTS_IE = 'https://dogsforsaleireland.ie/robots.txt';
const ROBOTS_DOGGO = 'https://doggo.com.au/robots.txt';
const irish = (i) => `https://dogsforsaleireland.ie/ad/pup-${String(i).padStart(2, '0')}/`;

const WEB = {
  [ROBOTS_IE]: { status: 200, body: 'User-agent: *\nDisallow: /wp-admin/\n' },
  [ROBOTS_DOGGO]: { status: 200, body: '' },
  [IRISH_DEAD]: page('Page not found - Dogs For Sale Ireland', 404),
  [IRISH_LIVE]: page('Labrador puppy - Dogs For Sale Ireland'),
  [DOGGO_LIVE]: page('Cavoodle Puppies For Sale - Doggo'),
};

// Definition of Done: no request is ever made to a never-fetch site, in any scenario.
const envs = [];
const makeEnv = (opts) => { const env = rawEnv(opts); envs.push(env); return env; };
after(() => { for (const env of envs) assert.ok(env.neverFetched(), `requested a never-fetch site: ${env.requestedHosts().join(', ')}`); });

const eightRows = () => [
  puppy('10001', IRISH_DEAD), puppy('10002', IRISH_DEAD), // two puppies on one dead listing page
  puppy('10003', DOGZ(1)), // the owner will mark this one Sold
  puppy('10004', DOGZ(2)), // first seen 30 days ago: past its shelf life
  puppy('10005', DOGZ(3)), // inside its shelf life
  puppy('10006', IRISH_LIVE), puppy('10007', DOGGO_LIVE), puppy('10008', GUMTREE),
];

// The plan's 8-row sheet, installed on 2026-11-26.
function installed({ mode = 'DRY-RUN', ...opts } = {}) {
  const env = makeEnv({ rows: eightRows(), web: WEB, ...opts });
  env.gs.install();
  env.setting('MODE', mode);
  env.set('10003', 'Check', 'Sold');
  env.set('10004', 'First Seen', '2026-10-27');
  env.requests.length = 0;
  env.mails.length = 0;
  return env;
}
const reasons = (env) => env.archive().map((a) => `${a.id}:${a.reason}`).sort();
const subjects = (env, re) => env.mails.filter((m) => re.test(m.subject)).length;

// ---- build ------------------------------------------------------------------------------------

test('the built file on disk matches a fresh build', () => {
  assert.equal(readFileSync(DIST, 'utf8').replace(/\r\n/g, '\n'), buildText());
});

test('the built file is one script with every entry point', () => {
  const env = makeEnv();
  for (const fn of ['install', 'nightly', 'onCheckEdit', 'weeklyEmail', 'selfTest', 'onOpen']) assert.equal(typeof env.gs[fn], 'function', fn);
});

// ---- sharing the Apps Script project with the owner's other scripts ----------------------------------
//
// The sheet's Apps Script project already holds two other files (seen 2026-12-07): an onEdit
// that stamps a date and time when a phone number is typed, and a lead feed that runs every
// minute, opens a second spreadsheet by id and takes the script lock. This script is pasted
// in as one more file beside them, and must not change how they behave.

// Every top-level name those two files define, plus the Apps Script entry points this script
// has no business defining. All files of a project share one set of names: a second
// definition silently replaces the first.
const OTHER_SCRIPT_NAMES = [
  'onEdit', 'FEED_BOARD_ID', 'FEED', 'FEED_EVENTS', 'FEED_BOARD_COLS', 'FEED_FIRST_STATUS',
  'feedDigits_', 'feedParseAt_', 'feedNameMap_', 'feedRowToLead_', 'feedRow_', 'feedMonitor', 'feedInstall',
  'doGet', 'doPost', 'onInstall', 'onSelectionChange', 'onFormSubmit', 'onChange', 'myFunction',
];

test('the built file never limits the project to the current spreadsheet', () => {
  // That annotation applies to the whole project, and the lead feed opens another spreadsheet.
  assert.doesNotMatch(buildText(), /OnlyCurrentDoc/);
});

test('the script defines none of the names the other scripts in the project use', () => {
  const env = makeEnv();
  const defined = new Set(Object.keys(env.gs));
  assert.ok(defined.has('install') && defined.has('FRESHNESS_DEFAULTS'), 'the names this script defines are visible to the test');
  assert.deepEqual(OTHER_SCRIPT_NAMES.filter((name) => defined.has(name)), []);
});

test('install and a second install leave the other script\'s timer alone', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB });
  const feed = env.addTrigger('feedMonitor');
  env.gs.install();
  env.gs.install();
  assert.deepEqual(env.triggers.map((t) => t.handler).sort(), ['feedMonitor', 'nightly', 'onCheckEdit', 'weeklyEmail']);
  assert.ok(env.triggers.includes(feed), 'the very same timer, not a new one');
});

test('a run goes ahead while the other script holds the script lock', () => {
  const env = installed({ mode: 'LIVE' });
  env.locks.script.heldByOther = true;
  env.gs.nightly();
  assert.ok(env.archive().length > 0, 'the nightly run was not skipped');
});

test('a run never takes the script lock, so the other script is never kept waiting', () => {
  const env = installed({ mode: 'LIVE' });
  const seen = [];
  env.hooks.afterRead = () => { seen.push(`${env.locks.script.held}/${env.locks.document.held}`); };
  env.gs.nightly();
  env.hooks.afterRead = null;
  assert.ok(seen.length > 0);
  assert.deepEqual([...new Set(seen)], ['false/true'], 'script lock free, document lock held, for the whole run');
  assert.equal(env.locks.document.held, false, 'released at the end');
});

test('a second run that starts while one is in progress is skipped', () => {
  const env = installed({ mode: 'LIVE' });
  env.locks.document.heldByOther = true;
  assert.equal(env.gs.nightly(), null);
  assert.deepEqual(env.requests, []);
  assert.deepEqual(env.archive(), []);
});

test('where Apps Script gives no document lock, the script lock is used instead', () => {
  const env = installed({ mode: 'LIVE' });
  env.noDocumentLock = true;
  const seen = new Set();
  env.hooks.afterRead = () => { seen.add(env.locks.script.held); };
  env.gs.nightly();
  env.hooks.afterRead = null;
  assert.deepEqual([...seen], [true]);
  assert.ok(env.archive().length > 0);
});

test('install stops and changes nothing when a tab it would use belongs to something else', () => {
  const theirs = [['Name', 'Phone', 'Left on'], ['Ann', '91234567', '2026-10-01']];
  const env = makeEnv({ rows: eightRows(), web: WEB, extraTabs: [['Archive', theirs]] });
  assert.throws(() => env.gs.install(), /"Archive"/);
  assert.deepEqual(env.tab('Archive').rows, theirs);
  assert.deepEqual(env.headers(), HEADERS);
  assert.deepEqual(env.ss.getSheets().map((s) => s.getName()), ['Sheet1', 'Archive']);
  assert.equal(env.triggers.length, 0);
  assert.deepEqual(env.requests, []);
});

test('an empty tab that already has one of its names is simply used', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB, extraTabs: [['Archive', []]] });
  env.gs.install();
  assert.deepEqual(env.headers(env.tab('Archive')), [...HEADERS, 'First Seen', 'Last Checked', 'Check', 'Archived On', 'Reason']);
});

test('in a workbook shared with the enquiry tabs, only the listings tab and its own tabs change', () => {
  const leads = [['Date', 'Time', 'Name', 'Phone'], ['2026-11-25', '10:02:11', 'Ann', '6591234567']];
  const funnel = [['At', 'Phone', 'Event', 'Detail', 'Variant', 'Stage', 'Breed', 'PuppyID'], ['2026-11-25 10:02:11', '6591234567', 'alert_sourcing', 'wants a cavapoo', 'A', '2', 'Cavapoo', '10003']];
  const env = makeEnv({ rows: eightRows(), web: WEB, liveTab: 'Overseas', extraTabs: [['Sheet1', leads], ['Funnel Log', funnel]] });
  env.addTrigger('feedMonitor');
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.set('10003', 'Check', 'Sold');
  env.gs.nightly();
  assert.ok(env.archive().length > 0, 'the night did archive something');
  assert.deepEqual(env.tab('Sheet1').rows, leads);
  assert.deepEqual(env.tab('Funnel Log').rows, funnel);
  assert.equal(env.triggers.filter((t) => t.handler === 'feedMonitor').length, 1);
});

// ---- the sheet's own headings ---------------------------------------------------------------------
//
// The sheet says "Listing URL"; the site's data feed calls the same column "ListingURL-".
// Every other test in this file runs on the sheet's real row 1 (HEADERS). These pin that a
// heading is matched whatever its capitals, spaces and punctuation.

test('the new columns are named in the sheet\'s own style', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB });
  env.gs.install();
  assert.deepEqual(env.headers().slice(HEADERS.length), ['First Seen', 'Last Checked', 'Check']);
  assert.deepEqual(env.headers(env.tab('Freshness preview')), ['Puppy ID', 'Breed', 'Listing URL', 'Reason', 'Unconfirmed Since', 'Status']);
});

test('a sheet whose headings are spelled the feed\'s way works the same', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB, headers: FEED_HEADERS });
  env.gs.install();
  assert.deepEqual(env.headers(), [...FEED_HEADERS, 'First Seen', 'Last Checked', 'Check']);
  env.setting('MODE', 'LIVE');
  env.set('10003', 'Check', 'Sold');
  env.set('10004', 'First Seen', '2026-10-27');
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['10003:owner-sold', '10004:expired-unverified']);
  assert.equal(env.get('10004', 'Button', env.tab('Archive')), 'https://wa.me/0?text=10004', 'every column is copied to the archive');
});

test('headings with odd capitals, spaces or a trailing dash are still found', () => {
  const odd = HEADERS.map((h) => (h === 'Listing URL' ? ' listing url ' : h === 'Puppy ID' ? 'PUPPY-ID' : h === 'Date of Birth' ? 'Date Of Birth:' : h));
  const env = makeEnv({ web: WEB, headers: odd, rows: [puppy('1', DOGZ(1), { dob: '01/07/2026' }), puppy('2', IRISH_LIVE)] });
  env.gs.install();
  assert.equal(env.get('1', 'First Seen'), '2026-11-12', 'the date of birth column was read: an old puppy gets 7 days');
  assert.equal(env.ids().length, 2);
});

test('columns that are already there under another spelling are not added twice', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB, headers: [...HEADERS, 'FirstSeen-', 'last checked', 'CHECK'], maxColumns: 17 });
  env.gs.install();
  assert.equal(env.headers().length, 17);
  assert.equal(env.get('10005', 'FirstSeen-'), '2026-11-26');
});

test('a Check mark is acted on when the column is spelled the feed\'s way', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB, headers: [...HEADERS, 'FirstSeen-', 'LastChecked-', 'Check-'], maxColumns: 17 });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.set('10005', 'Check-', 'Sold');
  env.gs.onCheckEdit(env.editEvent('10005', 'Check-'));
  assert.deepEqual(reasons(env), ['10005:owner-sold']);
});

// ---- install -----------------------------------------------------------------------------------

test('install adds three columns, the tabs, the dropdown and three triggers, and starts in dry run', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB }); // the tab's grid is exactly 14 columns wide
  const result = env.gs.install();
  assert.deepEqual(env.headers(), [...HEADERS, 'First Seen', 'Last Checked', 'Check']);
  for (const name of ['Archive', 'Freshness log', 'Freshness settings', 'Freshness preview', '_freshness_state']) assert.ok(env.tab(name), name);
  assert.equal(env.tab('_freshness_state').hidden, true);
  assert.equal(env.setting('MODE'), 'DRY-RUN');
  assert.equal(String(env.setting('SHELF_DAYS')), '21');
  assert.equal(String(env.setting('DAILY_BUDGET')), '60');
  assert.equal(env.setting('BACKLOG'), 'STAGGER');
  assert.deepEqual(env.live.validations[env.col('Check') + 1].values, ['Live', 'Sold', 'Gone']);
  assert.deepEqual(env.triggers.map((t) => `${t.handler}:${t.kind}`).sort(), ['nightly:time', 'onCheckEdit:edit', 'weeklyEmail:time']);
  const nightly = env.triggers.find((t) => t.handler === 'nightly');
  assert.deepEqual([nightly.everyDays, nightly.hour, nightly.tz], [1, 5, 'Asia/Singapore']);
  const weekly = env.triggers.find((t) => t.handler === 'weeklyEmail');
  assert.deepEqual([weekly.weekDay, weekly.hour, weekly.tz], ['MONDAY', 8, 'Asia/Singapore']);
  assert.match(result, /dogsforsaleireland\.ie/);
  assert.match(result, /doggo\.com\.au/);
  assert.match(result, /DRY-RUN/);
  assert.equal(env.ids().length, 8, 'install removes nothing');
  assert.deepEqual(env.archive(), []);
  assert.deepEqual(env.headers(env.tab('Archive')), [...HEADERS, 'First Seen', 'Last Checked', 'Check', 'Archived On', 'Reason']);
});

test('install dates the rows already there: the oldest puppies get the shortest shelf life', () => {
  const env = makeEnv({
    web: WEB,
    rows: [
      puppy('1', DOGZ(1), { dob: 46204 }), // born 2026-07-01 (a Sheets serial number): 21 weeks
      puppy('2', DOGZ(2), { dob: new Date('2026-08-20T00:00:00+08:00') }), // a real date cell: 14 weeks
      puppy('3', DOGZ(3), { dob: '20/10/2026' }), // 5 weeks
      puppy('4', DOGZ(4), { age: '17 weeks' }), // no date of birth, age text only
      puppy('5', DOGZ(5)), // nothing known
    ],
  });
  env.gs.install();
  assert.equal(env.get('1', 'First Seen'), '2026-11-12'); // 7 days left
  assert.equal(env.get('2', 'First Seen'), '2026-11-19'); // 14 days left
  assert.equal(env.get('3', 'First Seen'), '2026-11-26');
  assert.equal(env.get('4', 'First Seen'), '2026-11-12');
  assert.equal(env.get('5', 'First Seen'), '2026-11-26');
});

test('install twice adds nothing twice and keeps the owner settings and dates', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.setting('SHELF_DAYS', 28);
  env.set('10005', 'First Seen', '2026-11-01');
  env.gs.install();
  assert.equal(env.headers().length, 17);
  assert.equal(env.ss.getSheets().length, 6);
  assert.equal(env.triggers.length, 3);
  assert.equal(env.setting('MODE'), 'LIVE');
  assert.equal(String(env.setting('SHELF_DAYS')), '28');
  assert.equal(env.get('10005', 'First Seen'), '2026-11-01');
});

test('install stops with a plain message when no tab has a Listing URL header', () => {
  const env = makeEnv({ liveTab: null, extraTabs: [['Notes', [['Name', 'Phone']]]] });
  assert.throws(() => env.gs.install(), /Listing URL/);
  assert.equal(env.triggers.length, 0);
  assert.deepEqual(env.ss.getSheets().map((s) => s.getName()), ['Notes'], 'the wrong spreadsheet is left exactly as it was');
});

test('a backup copy of the listings tab is left alone', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB, extraTabs: [['Copy of Sheet1', [HEADERS, puppy('90001', DOGZ(50))]]] });
  const result = env.gs.install();
  env.setting('MODE', 'LIVE');
  env.set('10004', 'First Seen', '2026-10-01');
  env.gs.nightly();
  const copy = env.tab('Copy of Sheet1');
  assert.deepEqual(env.headers(copy), HEADERS);
  assert.deepEqual(env.ids(copy), ['90001']);
  assert.match(result, /Sheet1/);
  assert.ok(!env.ids().includes('10004'));
});

test('nightly before install does nothing', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB });
  env.gs.nightly();
  assert.deepEqual(env.headers(), HEADERS);
  assert.deepEqual(env.requests, []);
});

// ---- the nightly run: the plan's 8-row sheet ------------------------------------------------------

test('dry run: two nights remove nothing and list what would go', () => {
  const env = installed();
  env.gs.nightly();
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(env.ids(), ['10001', '10002', '10003', '10004', '10005', '10006', '10007', '10008']);
  assert.deepEqual(env.archive(), []);
  const preview = env.table('Freshness preview').map((p) => `${p['Puppy ID']}:${p.Reason}`).sort();
  assert.deepEqual(preview, ['10001:source-gone', '10002:source-gone', '10003:owner-sold', '10004:expired-unverified']);
  const log = env.lastLog();
  assert.equal(log.Mode, 'DRY-RUN');
  assert.equal(log.Archived, 0);
  assert.equal(log.Waiting, 4);
  assert.equal(env.get('10003', 'Check'), 'Sold', 'the owner mark waits for LIVE');
});

test('live: sold and expired rows go on night one, a dead link needs two nights', () => {
  const env = installed({ mode: 'LIVE' });
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['10003:owner-sold', '10004:expired-unverified']);
  assert.deepEqual(env.ids(), ['10001', '10002', '10005', '10006', '10007', '10008']);
  assert.equal(env.lastLog().Archived, 2);
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['10001:source-gone', '10002:source-gone', '10003:owner-sold', '10004:expired-unverified']);
  assert.deepEqual(env.ids(), ['10005', '10006', '10007', '10008']);
  assert.equal(env.archive().find((a) => a.id === '10001').on, '2026-11-27');
  assert.equal(env.lastLog().Archived, 2);
  assert.equal(env.lastLog().Mode, 'LIVE');
});

test('a link seen live is stamped with the date; a link no script may open is not', () => {
  const env = installed({ mode: 'LIVE' });
  env.gs.nightly();
  assert.equal(env.get('10006', 'Last Checked'), '2026-11-26');
  assert.equal(env.get('10007', 'Last Checked'), '2026-11-26');
  assert.equal(env.get('10005', 'Last Checked'), '');
  assert.equal(env.get('10008', 'Last Checked'), '');
  const log = env.lastLog();
  assert.deepEqual([log.Rows, log.Checked, log.Live, log.Gone, log.Sold], [8, 3, 2, 1, 0]);
});

test('a listing page shared by several rows is fetched once', () => {
  const env = installed();
  env.gs.nightly();
  assert.deepEqual(env.listingRequests().slice().sort(), [IRISH_DEAD, IRISH_LIVE, DOGGO_LIVE].sort());
});

test('an owner Sold on one row of a shared listing page archives only that row', () => {
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE), puppy('2', IRISH_LIVE), puppy('3', DOGZ(1))], web: WEB });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.set('1', 'Check', 'Sold');
  env.gs.nightly();
  assert.deepEqual(env.ids(), ['2', '3']);
  assert.deepEqual(reasons(env), ['1:owner-sold']);
});

test('an archived row keeps every column, plus the date and the reason', () => {
  const env = installed({ mode: 'LIVE' });
  env.gs.nightly();
  const a = env.tab('Archive');
  assert.equal(env.get('10004', 'Listing URL', a), DOGZ(2));
  assert.equal(env.get('10004', 'Button', a), 'https://wa.me/0?text=10004');
  assert.equal(env.get('10004', 'Breed', a), 'Cavoodle');
  assert.equal(env.get('10004', 'First Seen', a), '2026-10-27');
  assert.equal(env.get('10004', 'Archived On', a), '2026-11-26');
  assert.equal(env.get('10004', 'Reason', a), 'expired-unverified');
});

test('a row holding a formula that fills a whole column is never removed', () => {
  const env = installed({ mode: 'LIVE' });
  // 10003 is marked Sold, but its row carries the formula that fills the price column.
  env.setFormula('10003', 'Mark Up Price', '=ARRAYFORMULA(IF(F2:F="",,F2:F*2))');
  env.gs.nightly();
  assert.ok(env.ids().includes('10003'));
  assert.deepEqual(reasons(env), ['10004:expired-unverified']);
  assert.match(String(env.lastLog().Note), /formula/);
});

test('an ordinary per-row formula does not protect a row', () => {
  const env = installed({ mode: 'LIVE' });
  env.setFormula('10003', 'Mark Up Price', '=F4*2');
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['10003:owner-sold', '10004:expired-unverified']);
});

test('install warns when a row holds a formula that fills a whole column', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB });
  env.setFormula('10001', 'Mark Up Price', '=ArrayFormula(F2:F*2)');
  assert.match(env.gs.install(), /formula that fills a whole column/);
  const clean = makeEnv({ rows: eightRows(), web: WEB });
  assert.doesNotMatch(clean.gs.install(), /formula that fills/);
});

test('a Live typed into Check is honoured by the nightly run and the cell is cleared', () => {
  const env = installed({ mode: 'LIVE' });
  env.set('10004', 'Check', 'Live'); // the expired row, confirmed by a person or by the intake
  env.gs.nightly();
  assert.ok(env.ids().includes('10004'));
  assert.equal(env.get('10004', 'Last Checked'), '2026-11-26');
  assert.equal(env.get('10004', 'Check'), '');
});

test('a first-seen date retyped as a real date cell is still read', () => {
  const env = installed({ mode: 'LIVE' });
  env.set('10005', 'First Seen', new Date('2026-10-01T00:00:00+08:00'));
  env.gs.nightly();
  assert.ok(reasons(env).includes('10005:expired-unverified'));
});

test('an unreadable first-seen date is stamped afresh, never used to archive', () => {
  const env = installed({ mode: 'LIVE' });
  env.set('10005', 'First Seen', 'soon');
  env.gs.nightly();
  assert.ok(env.ids().includes('10005'));
  assert.equal(env.get('10005', 'First Seen'), '2026-11-26');
});

test('MODE OFF: no request, no change', () => {
  const env = installed({ mode: 'OFF' });
  const before = JSON.stringify(env.live.rows);
  env.gs.nightly();
  assert.deepEqual(env.requests, []);
  assert.equal(JSON.stringify(env.live.rows), before);
  assert.equal(env.lastLog().Mode, 'OFF');
});

test('a listings tab with only its header row installs and runs clean', () => {
  const env = makeEnv({ rows: [], web: WEB });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.gs.nightly();
  assert.equal(env.lastLog().Rows, 0);
  assert.deepEqual(env.archive(), []);
});

// ---- the owner's Check dropdown ------------------------------------------------------------------

const litter = () => {
  const env = makeEnv({ rows: [puppy('1', DOGZ(1)), puppy('2', DOGZ(1)), puppy('3', DOGZ(2))], web: WEB });
  env.gs.install();
  env.nextDay(3);
  return env;
};

test('onCheckEdit: Live stamps every row of that listing page and clears the cell', () => {
  const env = litter();
  env.set('1', 'Check', 'Live');
  env.gs.onCheckEdit(env.editEvent('1', 'Check'));
  assert.equal(env.get('1', 'Last Checked'), '2026-11-29');
  assert.equal(env.get('2', 'Last Checked'), '2026-11-29');
  assert.equal(env.get('3', 'Last Checked'), '');
  assert.equal(env.get('1', 'Check'), '');
});

test('onCheckEdit: Sold archives that one row at once when the script is live', () => {
  const env = litter();
  env.setting('MODE', 'LIVE');
  env.set('1', 'Check', 'Sold');
  env.gs.onCheckEdit(env.editEvent('1', 'Check'));
  assert.deepEqual(env.ids(), ['2', '3']);
  assert.deepEqual(env.archive(), [{ id: '1', reason: 'owner-sold', on: '2026-11-29' }]);
});

test('onCheckEdit: in dry run a Gone stays put until the script is live', () => {
  const env = litter();
  env.set('3', 'Check', 'Gone');
  env.gs.onCheckEdit(env.editEvent('3', 'Check'));
  assert.deepEqual(env.ids(), ['1', '2', '3']);
  assert.deepEqual(env.archive(), []);
  assert.equal(env.get('3', 'Check'), 'Gone');
});

test('onCheckEdit ignores other columns, other tabs and an empty event', () => {
  const env = litter();
  env.setting('MODE', 'LIVE');
  env.set('1', 'Check', 'Sold');
  env.gs.onCheckEdit(env.editEvent('1', 'Breed'));
  env.gs.onCheckEdit({ range: env.tab('Archive').getRange(2, 1) });
  env.gs.onCheckEdit(undefined);
  env.gs.onCheckEdit({});
  assert.deepEqual(env.ids(), ['1', '2', '3']);
});

// ---- the daily intake --------------------------------------------------------------------------------

test('a row added later gets today as its first-seen date, whatever the puppy age', () => {
  const env = installed();
  env.nextDay(2);
  env.append(puppy('20001', DOGZ(9), { dob: 46204 })); // 21 weeks old, but new to the sheet
  env.gs.nightly();
  assert.equal(env.get('20001', 'First Seen'), '2026-11-28');
  assert.equal(env.lastLog().ReAdded, 0);
});

test('a listing that comes back after being archived is counted as re-added', () => {
  const env = installed({ mode: 'LIVE' });
  env.gs.nightly(); // archives 10004 (expired) and 10003 (owner sold)
  env.nextDay();
  env.append(puppy('20002', DOGZ(2))); // the intake adds 10004's listing again
  env.append(puppy('20003', DOGZ(77))); // and a brand-new one
  env.gs.nightly();
  assert.equal(env.lastLog().ReAdded, 1);
  assert.equal(env.get('20002', 'First Seen'), '2026-11-27');
  assert.ok(env.ids().includes('20002'));
});

// ---- being a polite visitor ----------------------------------------------------------------------------

const irishOnly = (n, answer) => {
  const rows = Array.from({ length: n }, (_, i) => puppy(String(i + 1), irish(i)));
  const web = { ...WEB };
  for (let i = 0; i < n; i++) web[irish(i)] = answer(i);
  return { rows, web };
};

test('a site that refuses the script is left alone for the rest of the run', () => {
  const env = makeEnv(irishOnly(5, () => page('', 403)));
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.requests.length = 0;
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.listingRequests().length, 1, 'one refusal ends the visit');
  assert.match(String(env.lastLog().SitesBlocked), /dogsforsaleireland\.ie/);
  assert.equal(env.ids().length, 5);
  assert.deepEqual(env.archive(), []);
});

test('three refused nights in a row email the owner once', () => {
  const env = makeEnv(irishOnly(5, () => page('Just a moment...', 403)));
  env.gs.install();
  for (let night = 0; night < 4; night++) {
    env.nextDay();
    env.gs.nightly();
    assert.equal(subjects(env, /dogsforsaleireland\.ie/), night >= 2 ? 1 : 0, `night ${night + 1}`);
  }
});

test('a robots.txt that disallows listings means no listing is requested', () => {
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE)], web: { ...WEB, [ROBOTS_IE]: { status: 200, body: 'User-agent: *\nDisallow: /\n' } } });
  env.gs.install();
  env.requests.length = 0;
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(env.listingRequests(), []);
  assert.equal(env.get('1', 'Last Checked'), '');
});

test('a robots.txt that cannot be read (server error) skips the site for the night', () => {
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE)], web: { ...WEB, [ROBOTS_IE]: { status: 500, body: '' } } });
  env.gs.install();
  env.requests.length = 0;
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(env.listingRequests(), []);
});

test('a site with no robots.txt (404) may be checked', () => {
  const web = { ...WEB };
  delete web[ROBOTS_IE];
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE)], web });
  env.gs.install();
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.get('1', 'Last Checked'), '2026-11-27');
});

test('requests to one site are spaced at least two seconds apart', () => {
  const env = makeEnv(irishOnly(4, () => page('Pup - Dogs For Sale Ireland')));
  env.gs.install();
  env.nextDay();
  const stamps = [];
  const realFetch = env.gs.UrlFetchApp.fetch;
  env.gs.UrlFetchApp.fetch = (url, o) => { stamps.push(env.clock.ms); return realFetch(url, o); };
  env.gs.nightly();
  assert.equal(stamps.length, 5); // robots.txt + 4 listings
  for (let i = 1; i < stamps.length; i++) assert.ok(stamps[i] - stamps[i - 1] >= 2000 + env.fetchMs, `gap ${stamps[i] - stamps[i - 1]} ms`);
});

test('a redirect to a never-fetch site is not followed', () => {
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE)], web: { ...WEB, [IRISH_LIVE]: { status: 301, location: GUMTREE } } });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.nextDay();
  env.gs.nightly();
  env.nextDay();
  env.gs.nightly();
  assert.ok(!env.requests.includes(GUMTREE));
  assert.deepEqual(env.ids(), ['1']);
  assert.equal(env.get('1', 'Last Checked'), '');
});

test('an ad redirected to a category page is gone, and archived after two nights', () => {
  const category = 'https://dogsforsaleireland.ie/dogs/labrador/';
  const env = makeEnv({
    rows: [puppy('1', IRISH_LIVE), puppy('2', DOGZ(1))],
    web: { ...WEB, [IRISH_LIVE]: { status: 301, location: '/dogs/labrador/' }, [category]: page('Labrador puppies - Dogs For Sale Ireland') },
  });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(env.ids(), ['1', '2']);
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:source-gone']);
});

test('a redirect loop is given up on after three hops', () => {
  const hop = (n) => `https://dogsforsaleireland.ie/ad/hop-${n}/`;
  const web = { ...WEB, [IRISH_LIVE]: { status: 302, location: hop(1) } };
  for (let n = 1; n <= 8; n++) web[hop(n)] = { status: 302, location: hop(n + 1) };
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE)], web });
  env.gs.install();
  env.requests.length = 0;
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.listingRequests().length, 4); // the listing and three hops
  assert.deepEqual(env.ids(), ['1']);
});

test('a network failure on one link does not stop the run', () => {
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE), puppy('2', DOGGO_LIVE)], web: { ...WEB, [IRISH_LIVE]: { throws: 'Address unavailable' } } });
  env.gs.install();
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.get('1', 'Last Checked'), '');
  assert.equal(env.get('2', 'Last Checked'), '2026-11-27');
});

test('when most live links of a site vanish in one night, nothing is struck and the owner hears on night three', () => {
  const { rows, web } = irishOnly(8, () => page('Pup - Dogs For Sale Ireland'));
  const env = makeEnv({ rows, web });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.nextDay();
  env.gs.nightly(); // all eight seen live
  for (let i = 0; i < 8; i++) env.web[irish(i)] = page('Page not found - Dogs For Sale Ireland', 404);
  for (let night = 1; night <= 4; night++) {
    env.nextDay();
    env.gs.nightly();
    assert.equal(env.ids().length, 8, `night ${night}`);
    assert.match(String(env.lastLog().Note), /looks down/);
    assert.equal(subjects(env, /dogsforsaleireland\.ie/), night >= 3 ? 1 : 0, `night ${night}`);
  }
  assert.deepEqual(env.archive(), []);
});

test('the run stops fetching when its time is up and carries on tomorrow', () => {
  const env = makeEnv(irishOnly(59, () => page('Pup - Dogs For Sale Ireland')));
  env.gs.install();
  env.requests.length = 0;
  env.fetchMs = 10000; // a very slow site
  env.nextDay();
  env.gs.nightly();
  const first = new Set(env.listingRequests());
  assert.ok(first.size >= 15 && first.size < 59, `checked ${first.size} of 59`);
  env.requests.length = 0;
  env.nextDay();
  env.gs.nightly();
  const second = env.listingRequests();
  assert.ok(second.length > 0 && second.every((u) => !first.has(u)), 'night two starts with the links night one did not reach');
});

// ---- the nightly limit -----------------------------------------------------------------------------------

test('the nightly limit spreads a big expiry over several nights, without an alarm', () => {
  const env = makeEnv({ rows: Array.from({ length: 100 }, (_, i) => puppy(String(1000 + i), DOGZ(i))), web: WEB });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  for (const id of env.ids()) env.set(id, 'First Seen', '2026-10-01');
  env.gs.nightly();
  assert.equal(env.archive().length, 25); // a quarter of 100
  assert.equal(env.ids().length, 75);
  assert.equal(env.lastLog().Waiting, 75);
  assert.equal(env.table('Freshness preview').length, 75);
  assert.equal(subjects(env, /limit/i), 0);
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.ids().length, 57); // a quarter of 75 is 18
});

test('more source-confirmed removals than the limit hold the rest and email the owner', () => {
  const rows = [];
  const web = { ...WEB };
  for (let link = 0; link < 10; link++) {
    web[irish(link)] = page('Page not found - Dogs For Sale Ireland', 404);
    for (let pup = 0; pup < 3; pup++) rows.push(puppy(`${link}${pup}`, irish(link)));
  }
  for (let i = 0; i < 50; i++) rows.push(puppy(String(5000 + i), DOGZ(i)));
  const env = makeEnv({ rows, web });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.gs.nightly();
  assert.deepEqual(env.archive(), []);
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.archive().length, 20); // a quarter of 80
  assert.equal(env.lastLog().Waiting, 10);
  assert.equal(subjects(env, /limit/i), 1);
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.archive().length, 30);
});

// ---- emails, errors, menu ----------------------------------------------------------------------------------

test('the first night after install emails the owner what happened, once', () => {
  const env = installed();
  env.gs.nightly();
  assert.equal(subjects(env, /first night/i), 1);
  assert.equal(env.mails[0].to, 'owner@example.test');
  assert.match(env.mails[0].body, /10003/);
  env.nextDay();
  env.gs.nightly();
  assert.equal(subjects(env, /first night/i), 1);
});

test('the weekly email gives the installer the week in numbers', () => {
  const env = installed({ mode: 'LIVE' });
  env.gs.nightly();
  env.nextDay();
  env.gs.nightly();
  env.mails.length = 0;
  env.gs.weeklyEmail();
  assert.equal(env.mails.length, 1);
  const mail = env.mails[0];
  assert.equal(mail.to, 'owner@example.test');
  assert.match(mail.subject, /weekly/i);
  assert.match(mail.body, /Mode: LIVE/);
  assert.match(mail.body, /Rows on the site now: 4/);
  assert.match(mail.body, /Archived in the last 7 days: 4/);
  assert.match(mail.body, /source-gone: 2/);
  assert.match(mail.body, /owner-sold: 1/);
  assert.match(mail.body, /expired-unverified: 1/);
});

test('in dry run the weekly email lists every row that would be archived', () => {
  const env = installed();
  env.gs.nightly();
  env.mails.length = 0;
  env.gs.weeklyEmail();
  const body = env.mails[0].body;
  assert.match(body, /Mode: DRY-RUN/);
  assert.match(body, /10003.*owner-sold/);
  assert.match(body, /10004.*expired-unverified/);
  assert.equal(env.ids().length, 8);
});

test('a failed run is logged, emailed and rethrown, and removes nothing', () => {
  const env = installed({ mode: 'LIVE' });
  env.live.rows[0][env.col('Listing URL')] = 'Link'; // someone renamed the header
  assert.throws(() => env.gs.nightly(), /Listing URL/);
  assert.equal(subjects(env, /failed/i), 1);
  assert.match(String(env.lastLog().Note), /Listing URL/);
  assert.equal(env.ids().length, 8);
  // The email must not promise more than the script can know at the point of failure.
  const body = env.mails.find((m) => /failed/i.test(m.subject)).body;
  assert.doesNotMatch(body, /nothing was removed/i);
  assert.match(body, /Archive/);
});

// ---- the tab changing under the script (review C1) ------------------------------------------------------

// Every row that left the listings tab is in Archive, and nothing in Archive is still listed.
const leftEqualsArchived = (env, before) => {
  const now = new Set(env.ids());
  const left = before.filter((id) => !now.has(id)).sort();
  assert.deepEqual(env.archive().map((a) => a.id).sort(), left, 'rows that left the tab = rows in Archive');
};

test('a row inserted above while rows are being archived stops the run before a wrong row is deleted', () => {
  const env = installed({ mode: 'LIVE' });
  const before = env.ids();
  let fired = false;
  env.hooks.afterWrite = (sheet) => {
    if (fired || sheet.name !== 'Archive' || !env.data(sheet).length) return;
    fired = true;
    env.insertAtTop(puppy('99999', DOGZ(99))); // another writer puts a row above ours
  };
  env.gs.nightly();
  assert.ok(fired);
  leftEqualsArchived(env, before);
  assert.deepEqual(env.ids().filter((id) => id !== '99999'), before, 'no row left the tab');
  assert.match(String(env.lastLog().Note), /changed/);
});

test('a row inserted above between two deletions stops the rest and loses nothing', () => {
  const env = installed({ mode: 'LIVE' });
  env.set('10008', 'First Seen', '2026-10-01'); // a third row due to leave, not next to the others
  const before = env.ids();
  let fired = false;
  env.hooks.afterDelete = (sheet) => {
    if (fired || sheet !== env.live) return;
    fired = true;
    env.insertAtTop(puppy('99999', DOGZ(99)));
  };
  env.gs.nightly();
  assert.ok(fired);
  leftEqualsArchived(env, before);
  assert.deepEqual(env.archive().map((a) => a.id), ['10008'], 'only the group deleted before the change is archived');
  assert.equal(env.lastLog().Archived, 1);
  assert.equal(env.lastLog().Waiting, 2);
});

test('a row inserted above between the read and the write-back shifts no date and no mark', () => {
  const env = installed({ mode: 'LIVE' });
  env.set('10005', 'Check', 'Live');
  const snapshot = (id) => ['First Seen', 'Last Checked', 'Check'].map((c) => env.get(id, c));
  const before = Object.fromEntries(env.ids().map((id) => [id, snapshot(id)]));
  let dataReads = 0;
  env.hooks.afterRead = (sheet, range) => {
    if (sheet !== env.live || range.getRow() !== 2 || range.getNumColumns() < 14) return;
    if (++dataReads === 2) env.insertAtTop(puppy('99999', DOGZ(99))); // right after the run's second full read
  };
  env.gs.nightly();
  for (const id of Object.keys(before)) assert.deepEqual(snapshot(id), before[id], `row ${id} keeps its own cells`);
  assert.deepEqual(snapshot('99999'), ['', '', '']);
  assert.deepEqual(env.archive(), []);
  assert.match(String(env.lastLog().Note), /changed/);
});

// ---- one site, several addresses (review C2) ---------------------------------------------------------------

test('the www and the bare address of one site share the two-second spacing', () => {
  const www = (i) => `https://www.dogsforsaleireland.ie/ad/pup-0${i}/`;
  const web = { ...WEB, 'https://www.dogsforsaleireland.ie/robots.txt': { status: 200, body: '' } };
  for (let i = 0; i < 3; i++) {
    web[www(i)] = { status: 301, location: irish(i) };
    web[irish(i)] = page('Pup - Dogs For Sale Ireland');
  }
  const env = makeEnv({ rows: [0, 1, 2].map((i) => puppy(String(i + 1), www(i))), web });
  env.gs.install();
  env.nextDay();
  const stamps = [];
  const realFetch = env.gs.UrlFetchApp.fetch;
  env.gs.UrlFetchApp.fetch = (url, o) => { stamps.push(env.clock.ms); return realFetch(url, o); };
  env.gs.nightly();
  assert.equal(stamps.length, 8); // two robots.txt files, three listings, three redirect targets
  for (let i = 1; i < stamps.length; i++) assert.ok(stamps[i] - stamps[i - 1] >= 2000 + env.fetchMs, `gap ${stamps[i] - stamps[i - 1]} ms before request ${i + 1}`);
  assert.equal(env.get('1', 'Last Checked'), '2026-11-27');
});

test('a refusal on one address of a site stops its other address too', () => {
  const bare = 'https://dogsforsaleireland.ie/ad/a-first/';
  const www = 'https://www.dogsforsaleireland.ie/ad/b-second/';
  const web = { ...WEB, 'https://www.dogsforsaleireland.ie/robots.txt': { status: 200, body: '' }, [bare]: page('', 403), [www]: page('Pup - Dogs For Sale Ireland') };
  const env = makeEnv({ rows: [puppy('1', bare), puppy('2', www)], web });
  env.gs.install();
  env.requests.length = 0;
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(env.requests, [ROBOTS_IE, bare]);
});

// ---- outage after an error night (review I1) -------------------------------------------------------------------

test('an error night does not disarm the outage guard', () => {
  const { rows, web } = irishOnly(8, () => page('Pup - Dogs For Sale Ireland'));
  const env = makeEnv({ rows, web });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.nextDay();
  env.gs.nightly(); // all eight live
  for (let i = 0; i < 8; i++) env.web[irish(i)] = page('', 503);
  env.nextDay();
  env.gs.nightly(); // a night of server errors
  for (let i = 0; i < 8; i++) env.web[irish(i)] = page('Page not found - Dogs For Sale Ireland', 404);
  for (let night = 0; night < 2; night++) {
    env.nextDay();
    env.gs.nightly();
    assert.match(String(env.lastLog().Note), /looks down/);
  }
  assert.equal(env.ids().length, 8);
  assert.deepEqual(env.archive(), []);
});

test('a site that keeps failing is left alone after three errors in a row', () => {
  const env = makeEnv(irishOnly(8, () => page('', 500)));
  env.gs.install();
  env.requests.length = 0;
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.listingRequests().length, 3);
  assert.match(String(env.lastLog().Note), /no usable answer/);
});

// ---- the owner overrules the checker (review I2) -------------------------------------------------------------------

const SOLDISH = 'https://dogsforsaleireland.ie/ad/cavapoo-litter/';
const soldish = () => {
  const env = makeEnv({
    rows: [puppy('1', SOLDISH), puppy('2', SOLDISH), puppy('3', DOGZ(1))],
    web: { ...WEB, [SOLDISH]: page('Cavapoo pups, 2 sold 3 left - Dogs For Sale Ireland') },
  });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  return env;
};

test('without the owner, a title that says sold archives the rows', () => {
  const env = soldish();
  env.gs.nightly();
  assert.deepEqual(reasons(env), ['1:source-sold', '2:source-sold']);
});

test('an owner Live overrules the checker for the shelf life, for every row of that page', () => {
  const env = soldish();
  env.set('1', 'Check', 'Live'); // typed, or written by the intake: handled by the nightly run
  for (let night = 0; night < 4; night++) {
    env.gs.nightly();
    assert.deepEqual(env.ids(), ['1', '2', '3'], `night ${night + 1}`);
    env.nextDay();
  }
  assert.equal(env.get('1', 'Last Checked'), '2026-11-26');
  assert.equal(env.get('2', 'Last Checked'), '2026-11-26', 'the litter-mate is confirmed too');
  assert.equal(env.get('1', 'Check'), '');
  env.nextDay(20); // the hold runs out with the shelf life, and the checker counts again
  env.gs.nightly();
  assert.deepEqual(reasons(env).filter((r) => /^[12]:/.test(r)), ['1:source-sold', '2:source-sold']);
});

test('an owner Live picked in the dropdown holds the checker off as well', () => {
  const env = soldish();
  env.set('2', 'Check', 'Live');
  env.gs.onCheckEdit(env.editEvent('2', 'Check'));
  env.gs.nightly();
  env.nextDay();
  env.gs.nightly();
  assert.deepEqual(env.ids(), ['1', '2', '3']);
});

test('an ad redirected to a different ad is not confirmed live', () => {
  const other = 'https://dogsforsaleireland.ie/ad/some-other-ad/';
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE)], web: { ...WEB, [IRISH_LIVE]: { status: 301, location: other }, [other]: page('Some other ad - Dogs For Sale Ireland') } });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.nextDay();
  env.gs.nightly();
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.get('1', 'Last Checked'), '');
  assert.deepEqual(env.ids(), ['1']);
});

test('a redirect header in any letter case is followed', () => {
  const category = 'https://dogsforsaleireland.ie/dogs/labrador/';
  const env = makeEnv({ rows: [puppy('1', IRISH_LIVE)], web: { ...WEB, [IRISH_LIVE]: { status: 301, headers: { LOCATION: '/dogs/labrador/' } }, [category]: page('Labradors - Dogs For Sale Ireland') } });
  env.gs.install();
  env.nextDay();
  env.gs.nightly();
  assert.ok(env.requests.includes(category));
});

// ---- many owner marks at once (review I4) ------------------------------------------------------------------------------

const thirty = () => {
  const env = makeEnv({ rows: Array.from({ length: 30 }, (_, i) => puppy(String(100 + i), DOGZ(i))), web: WEB });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  return env;
};

test('a fill-down of Sold over many rows removes nothing and warns the owner', () => {
  const env = thirty();
  for (const id of env.ids()) env.set(id, 'Check', 'Sold');
  env.gs.onCheckEdit({ range: env.live.getRange(2, env.col('Check') + 1, 30, 1) });
  assert.equal(env.ids().length, 30);
  assert.deepEqual(env.archive(), []);
  assert.equal(subjects(env, /marked Sold or Gone/i), 1);
});

test('up to ten owner marks in one edit are archived at once', () => {
  const env = thirty();
  for (const id of env.ids().slice(0, 10)) env.set(id, 'Check', 'Gone');
  env.gs.onCheckEdit({ range: env.live.getRange(2, env.col('Check') + 1, 10, 1) });
  assert.equal(env.ids().length, 20);
  assert.equal(env.archive().length, 10);
  assert.equal(subjects(env, /marked Sold or Gone/i), 0);
});

test('the nightly run archives at most ten owner-marked rows a night and says so', () => {
  const env = thirty();
  for (const id of env.ids().slice(0, 25)) env.set(id, 'Check', 'Sold');
  env.gs.nightly();
  assert.equal(env.archive().length, 10);
  assert.equal(env.lastLog().Waiting, 15);
  assert.equal(subjects(env, /marked Sold or Gone/i), 1);
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.archive().length, 20);
});

// ---- time limit (review I5) ------------------------------------------------------------------------------------------------

test('archiving stops before the time limit and the rest waits for tomorrow', () => {
  const env = makeEnv({ rows: Array.from({ length: 300 }, (_, i) => puppy(String(1000 + i), DOGZ(i))), web: WEB });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.ids().forEach((id, i) => { if (i % 5 === 0) env.set(id, 'First Seen', '2026-10-01'); }); // 60 scattered rows
  const before = env.ids();
  env.costs.deleteMs = 8000; // a slow night at Google
  env.nextDay();
  const start = env.clock.ms;
  env.gs.nightly();
  assert.ok(env.clock.ms - start < 330000, `run took ${(env.clock.ms - start) / 1000} s`);
  const moved = env.archive().length;
  assert.ok(moved > 0 && moved < 60, `moved ${moved}`);
  assert.equal(env.lastLog().Waiting, 60 - moved);
  leftEqualsArchived(env, before);
  env.costs.deleteMs = 0;
  env.nextDay();
  env.gs.nightly();
  assert.equal(env.archive().length, 60);
});

// ---- unreadable dates, missing tab, late alarms (review I6, I7, R14) ----------------------------------------------------------

test('a Last Checked the script cannot read keeps the row and is reported', () => {
  const env = installed({ mode: 'LIVE' });
  env.set('10005', 'First Seen', '2026-09-01');
  env.set('10005', 'Last Checked', 'last Tuesday');
  env.gs.nightly();
  assert.ok(env.ids().includes('10005'));
  assert.equal(env.get('10005', 'Last Checked'), 'last Tuesday', 'the owner text is left as typed');
  assert.match(String(env.lastLog().Note), /cannot read/);
});

test('if the tab chosen at install is deleted, the script stops instead of adopting a copy', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB, extraTabs: [['Backup 2026-11', [HEADERS, puppy('90001', DOGZ(50))]]] });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.ss.sheets.splice(env.ss.sheets.indexOf(env.live), 1);
  assert.throws(() => env.gs.nightly(), /LIVE_TAB_ID/);
  const backup = env.tab('Backup 2026-11');
  assert.deepEqual(env.headers(backup), HEADERS);
  assert.deepEqual(env.ids(backup), ['90001']);
});

test('after the backlog weeks, any row held back by the limit emails the owner', () => {
  const env = makeEnv({ rows: Array.from({ length: 100 }, (_, i) => puppy(String(1000 + i), DOGZ(i))), web: WEB });
  env.gs.install();
  env.setting('MODE', 'LIVE');
  env.setting('SEEDED_ON', '2026-10-01'); // installed eight weeks ago
  for (const id of env.ids()) env.set(id, 'First Seen', '2026-10-20');
  env.gs.nightly();
  assert.equal(env.archive().length, 25);
  assert.equal(subjects(env, /limit/i), 1);
});

test('onOpen adds a menu whose items are real functions', () => {
  const env = makeEnv({ rows: eightRows(), web: WEB });
  env.gs.onOpen();
  assert.equal(env.menus.length, 1);
  assert.ok(env.menus[0].items.length >= 3);
  for (const item of env.menus[0].items) assert.equal(typeof env.gs[item.fn], 'function', item.fn);
});

test('selfTest says plainly which site answers and which refuses', () => {
  const env = makeEnv({ rows: eightRows(), web: { ...WEB, [IRISH_DEAD]: page('Just a moment...', 403) } });
  env.gs.install();
  const text = env.gs.selfTest();
  assert.match(text, /dogsforsaleireland\.ie: REFUSED/);
  assert.match(text, /doggo\.com\.au: OK/);
});
