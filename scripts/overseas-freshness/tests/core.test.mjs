// Decision logic of the overseas listing freshness script (gas/Core.gs).
// Run: npm run test:overseas-freshness
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadGs, ROOT } from '../load-gs.mjs';

const core = loadGs(['gas/Core.gs']);
// Values built inside the vm context belong to another realm; copy them before deep compares.
const plain = (v) => JSON.parse(JSON.stringify(v));
const cfg = (over = {}) => ({ ...plain(core.FRESHNESS_DEFAULTS), ...over });
const samples = JSON.parse(readFileSync(new URL('./fixtures/samples.json', import.meta.url), 'utf8')).samples;

const TODAY = '2026-11-26';
const IRISH = 'https://dogsforsaleireland.ie/ad/labrador-puppy-3/';
const DOGGO = 'https://doggo.com.au/puppy/c9ca0668-e7a4-4e53-9b42-2739fd547239';
const DOGZ = 'https://www.dogzonline.com.au/breeds/puppies/labrador-retriever.asp';

// ---- Task 1.1: config and dates -------------------------------------------------------

test('config: built-in defaults carry the owner decisions and both host lists', () => {
  const d = plain(core.FRESHNESS_DEFAULTS);
  assert.equal(d.SHELF_DAYS, 21);
  assert.equal(d.BACKLOG, 'STAGGER');
  assert.equal(d.DAILY_BUDGET, 60);
  assert.equal(d.SPACING_MS, 2000);
  assert.equal(d.STRIKES_TO_ARCHIVE, 2);
  assert.equal(d.OWNER_MARK_LIMIT, 10);
  assert.equal(d.HOST_ERROR_LIMIT, 3);
  // Apps Script stops a run at 360 seconds: fetching must end early enough to archive and log.
  assert.ok(d.RUN_SECONDS <= 220 && d.RUN_SECONDS < d.HARD_STOP_SECONDS && d.HARD_STOP_SECONDS <= 330);
  assert.deepEqual(d.CHECK_HOSTS, ['dogsforsaleireland.ie', 'doggo.com.au']);
  assert.deepEqual(d.NEVER_FETCH_HOSTS, ['dogzonline.com.au', 'gumtree.com.au', 'petsforhomes.com.au', 'rightpaw.com.au']);
});

test('Core.gs is plain script text: no import, export, require or URL class', () => {
  const src = readFileSync(join(ROOT, 'gas/Core.gs'), 'utf8');
  assert.doesNotMatch(src, /^\s*(import|export)\s/m);
  assert.doesNotMatch(src, /\brequire\(|\bnew URL\(|\bfetch\(/);
});

test('parseSheetDate reads a Sheets serial number, as number or text', () => {
  assert.equal(core.parseSheetDate(46244), '2026-08-10');
  assert.equal(core.parseSheetDate('46244'), '2026-08-10');
  assert.equal(core.parseSheetDate('46244.75'), '2026-08-10');
});

test('parseSheetDate reads a Date object', () => {
  assert.equal(core.parseSheetDate(new Date(2026, 7, 10)), '2026-08-10');
});

test('parseSheetDate reads day-first text and ISO text', () => {
  assert.equal(core.parseSheetDate('10/08/2026'), '2026-08-10');
  assert.equal(core.parseSheetDate('1-2-26'), '2026-02-01');
  assert.equal(core.parseSheetDate(' 2026-08-10 '), '2026-08-10');
});

test('parseSheetDate reads month-first text when day-first is impossible, and month names', () => {
  assert.equal(core.parseSheetDate('11/25/2026'), '2026-11-25');
  assert.equal(core.parseSheetDate('25 Nov 2026'), '2026-11-25');
  assert.equal(core.parseSheetDate('Nov 25, 2026'), '2026-11-25');
  assert.equal(core.parseSheetDate('3 September 2026'), '2026-09-03');
  assert.equal(core.parseSheetDate('10/08/2026'), '2026-08-10'); // either order is possible: day first wins
  assert.equal(core.parseSheetDate('13/13/2026'), null);
  assert.equal(core.parseSheetDate('31 Foo 2026'), null);
});

test('parseSheetDate returns null for blank, words, small numbers and impossible dates', () => {
  for (const v of ['', '   ', null, undefined, 'soon', 12, '8 weeks', '31/02/2026', '2026-13-01', new Date(NaN)]) {
    assert.equal(core.parseSheetDate(v), null, String(v));
  }
});

test('daysBetween counts whole days and is NaN for an unreadable date', () => {
  assert.equal(core.daysBetween('2026-11-01', '2026-11-22'), 21);
  assert.equal(core.daysBetween('2026-11-22', '2026-11-22'), 0);
  assert.equal(core.daysBetween('2026-11-22', '2026-11-01'), -21);
  assert.equal(core.daysBetween('2026-02-27', '2026-03-02'), 3);
  assert.ok(Number.isNaN(core.daysBetween('soon', '2026-11-22')));
});

// ---- Task 1.2: which links may be checked, and in what order ---------------------------

test('hostOf lower-cases, drops www, the port and any user part', () => {
  assert.equal(core.hostOf('https://WWW.DogsForSaleIreland.ie:443/ad/x/'), 'dogsforsaleireland.ie');
  assert.equal(core.hostOf('https://dogsforsaleireland.ie@evil.example/ad/x/'), 'evil.example');
  assert.equal(core.hostOf('not a url'), null);
  assert.equal(core.hostOf(''), null);
  assert.equal(core.hostOf(null), null);
});

test('classifyUrl: listings on the two open sites are checked', () => {
  assert.equal(core.classifyUrl(IRISH, cfg()), 'check');
  assert.equal(core.classifyUrl('https://www.dogsforsaleireland.ie/ad/chihuahua-6/', cfg()), 'check');
  assert.equal(core.classifyUrl(DOGGO, cfg()), 'check');
});

test('classifyUrl: blocked sites, unknown sites and junk are shelf-only', () => {
  for (const u of [
    DOGZ,
    'https://www.gumtree.com.au/s-ad/sydney/dogs-puppies/x/1330000000',
    'https://m.gumtree.com.au/s-ad/x',
    'https://www.petsforhomes.com.au/dog/x',
    'https://rightpaw.com.au/l/x',
    'https://example.com/ad/x/',
    'https://dogsforsaleireland.ie.evil.example/ad/x/',
    'https://dogsforsaleireland.ie@evil.example/ad/x/',
    'https://evil.example/?next=https://dogsforsaleireland.ie/ad/x/',
    'ftp://dogsforsaleireland.ie/ad/x/',
    'not a url',
    '',
    null,
  ]) {
    assert.equal(core.classifyUrl(u, cfg()), 'shelf-only', String(u));
  }
});

test('classifyUrl: a host on both lists is never fetched', () => {
  const both = cfg({ CHECK_HOSTS: ['dogsforsaleireland.ie', 'dogzonline.com.au'] });
  assert.equal(core.classifyUrl(DOGZ, both), 'shelf-only');
  assert.equal(core.classifyUrl(IRISH, both), 'check');
});

const urls = (n) => Array.from({ length: n }, (_, i) => `https://dogsforsaleireland.ie/ad/pup-${String(i).padStart(3, '0')}/`);

test('pickBatch: with 59 links and a budget of 60, every link is picked', () => {
  const states = Object.fromEntries(urls(59).map((u) => [u, { lastTried: '2026-11-25' }]));
  const batch = plain(core.pickBatch(states, TODAY, cfg()));
  assert.equal(batch.length, 59);
  assert.equal(new Set(batch).size, 59);
});

test('pickBatch: never-tried links come first, then the oldest tried', () => {
  const states = {
    'https://doggo.com.au/puppy/b': { lastTried: '2026-11-20' },
    'https://doggo.com.au/puppy/a': { lastTried: '2026-11-25' },
    'https://doggo.com.au/puppy/c': { lastTried: null },
    'https://doggo.com.au/puppy/d': { lastTried: '2026-11-22' },
  };
  assert.deepEqual(plain(core.pickBatch(states, TODAY, cfg())), [
    'https://doggo.com.au/puppy/c',
    'https://doggo.com.au/puppy/b',
    'https://doggo.com.au/puppy/d',
    'https://doggo.com.au/puppy/a',
  ]);
});

test('pickBatch: never returns more than the daily budget', () => {
  const states = Object.fromEntries(urls(100).map((u) => [u, { lastTried: null }]));
  assert.equal(core.pickBatch(states, TODAY, cfg()).length, 60);
  assert.equal(core.pickBatch(states, TODAY, cfg({ DAILY_BUDGET: 7 })).length, 7);
});

test('pickBatch: with 100 links and a budget of 60, two days cover all 100', () => {
  const states = Object.fromEntries(urls(100).map((u) => [u, { lastTried: null }]));
  const day1 = plain(core.pickBatch(states, '2026-11-26', cfg()));
  for (const u of day1) states[u].lastTried = '2026-11-26';
  const day2 = plain(core.pickBatch(states, '2026-11-27', cfg()));
  assert.equal(new Set([...day1, ...day2]).size, 100);
  assert.ok(day2.slice(0, 40).every((u) => !day1.includes(u)), 'the 40 untried links lead day 2');
});

test('pickBatch: a link already tried today is not picked again', () => {
  const states = {
    'https://doggo.com.au/puppy/a': { lastTried: TODAY },
    'https://doggo.com.au/puppy/b': { lastTried: '2026-11-25' },
  };
  assert.deepEqual(plain(core.pickBatch(states, TODAY, cfg())), ['https://doggo.com.au/puppy/b']);
});

const ROBOTS_IRISH = 'User-agent: *\r\nDisallow: /wp-admin/\r\nAllow: /wp-admin/admin-ajax.php\r\n\r\nSitemap: https://dogsforsaleireland.ie/sitemap.xml\r\n';
const ROBOTS_RIGHTPAW = '# robots\nUser-agent: Googlebot\nAllow: /\n\nUser-agent: *\nDisallow: /\n';

test('robotsAllows: the Irish file allows listing pages and blocks wp-admin', () => {
  assert.equal(core.robotsAllows(ROBOTS_IRISH, '/ad/labrador-puppy-3/'), true);
  assert.equal(core.robotsAllows(ROBOTS_IRISH, '/wp-admin/options.php'), false);
  assert.equal(core.robotsAllows(ROBOTS_IRISH, '/wp-admin/admin-ajax.php'), true);
});

test('robotsAllows: a file that disallows everything for * blocks every path', () => {
  assert.equal(core.robotsAllows(ROBOTS_RIGHTPAW, '/l/some-litter'), false);
  assert.equal(core.robotsAllows(ROBOTS_RIGHTPAW, '/'), false);
});

test('robotsAllows: an empty file, an empty Disallow and a file with no * group allow', () => {
  assert.equal(core.robotsAllows('', '/puppy/x'), true);
  assert.equal(core.robotsAllows(null, '/puppy/x'), true);
  assert.equal(core.robotsAllows('User-agent: *\nDisallow:\n', '/puppy/x'), true);
  assert.equal(core.robotsAllows('User-agent: Googlebot\nDisallow: /\n', '/puppy/x'), true);
});

test('robotsAllows: agents that share a group share its rules, and wildcards work', () => {
  const shared = 'User-agent: Bingbot\nUser-agent: *\nDisallow: /private/\nDisallow: /*.pdf$\n';
  assert.equal(core.robotsAllows(shared, '/private/x'), false);
  assert.equal(core.robotsAllows(shared, '/files/a.pdf'), false);
  assert.equal(core.robotsAllows(shared, '/files/a.pdf.html'), true);
  assert.equal(core.robotsAllows(shared, '/puppy/x'), true);
});

test('resolveUrl follows absolute, protocol-relative, root-relative and relative targets', () => {
  const base = 'https://dogsforsaleireland.ie/ad/boxer-puppy/?x=1';
  assert.equal(core.resolveUrl(base, 'https://www.dogsforsaleireland.ie/dogs/'), 'https://www.dogsforsaleireland.ie/dogs/');
  assert.equal(core.resolveUrl(base, '//dogsforsaleireland.ie/dogs/'), 'https://dogsforsaleireland.ie/dogs/');
  assert.equal(core.resolveUrl(base, '/dogs/boxer/'), 'https://dogsforsaleireland.ie/dogs/boxer/');
  assert.equal(core.resolveUrl(base, 'other/'), 'https://dogsforsaleireland.ie/ad/boxer-puppy/other/');
  assert.equal(core.resolveUrl(base, ''), null);
  assert.equal(core.resolveUrl(base, 'javascript:alert(1)'), null);
});

test('extractTitle returns the page title with entities decoded and spaces collapsed', () => {
  assert.equal(core.extractTitle('<html><head><TITLE lang="en">\n  Beatiful Cavapoo&#8217;s for sale &#8211; Dogs &amp; Pups \n</TITLE></head>'), "Beatiful Cavapoo's for sale - Dogs & Pups");
  assert.equal(core.extractTitle('<html><body>no title</body></html>'), '');
  assert.equal(core.extractTitle(null), '');
});

// ---- Task 1.3: judge one fetched page ---------------------------------------------------

const IE = 'dogsforsaleireland.ie';
const page = (over = {}) => ({ status: 200, requestedUrl: IRISH, finalUrl: IRISH, title: 'Labrador puppy - Dogs For Sale Ireland', ...over });

test('judgeFetch agrees with the pages captured on 2026-11-26', () => {
  assert.ok(samples.length >= 8, 'fixture holds the captured samples');
  assert.ok(samples.some((s) => s.status === 404) && samples.some((s) => s.status === 200));
  for (const s of samples) {
    assert.equal(core.judgeFetch(s.host, s), s.status === 404 ? 'gone' : 'live', s.requestedUrl);
  }
});

test('judgeFetch: 404 and 410 are gone', () => {
  assert.equal(core.judgeFetch(IE, page({ status: 404, title: 'Page not found - Dogs For Sale Ireland' })), 'gone');
  assert.equal(core.judgeFetch(IE, page({ status: 410, title: '' })), 'gone');
});

test('judgeFetch: a removed ad that still answers 200 is gone (soft 404)', () => {
  assert.equal(core.judgeFetch(IE, page({ title: 'Page not found - Dogs For Sale Ireland' })), 'gone');
  assert.equal(core.judgeFetch('doggo.com.au', { status: 200, requestedUrl: DOGGO, finalUrl: DOGGO, title: '404 | Doggo' }), 'gone');
  assert.equal(core.judgeFetch('doggo.com.au', { status: 200, requestedUrl: DOGGO, finalUrl: DOGGO, title: 'Listing not found - Doggo' }), 'gone');
});

test('judgeFetch: an Irish ad redirected away from /ad/ is gone', () => {
  assert.equal(core.judgeFetch(IE, page({ finalUrl: 'https://dogsforsaleireland.ie/dogs/labrador/', title: 'Labrador puppies - Dogs For Sale Ireland' })), 'gone');
  assert.equal(core.judgeFetch(IE, page({ finalUrl: 'https://dogsforsaleireland.ie/', title: 'Dogs For Sale Ireland' })), 'gone');
});

test('judgeFetch: an Irish page that never lived under /ad/ is not judged by the /ad/ rule', () => {
  const other = 'https://dogsforsaleireland.ie/listing/cavapoo-pups/';
  assert.equal(core.judgeFetch(IE, page({ requestedUrl: other, finalUrl: other, title: 'Cavapoo pups - Dogs For Sale Ireland' })), 'live');
});

test('judgeFetch: a redirect to a different page of the same site cannot be judged', () => {
  assert.equal(core.judgeFetch(IE, page({ finalUrl: 'https://dogsforsaleireland.ie/ad/some-other-ad/', title: 'Some other ad - Dogs For Sale Ireland' })), 'error');
  assert.equal(core.judgeFetch('doggo.com.au', { status: 200, requestedUrl: DOGGO, finalUrl: 'https://doggo.com.au/search?breed=cavoodle', title: 'Cavoodle puppies - Doggo' }), 'error');
});

test('judgeFetch: a redirect that only tidies the address (www, slash, letter case) is the same page', () => {
  assert.equal(core.judgeFetch(IE, page({ requestedUrl: 'http://www.dogsforsaleireland.ie/ad/Labrador-Puppy-3', finalUrl: IRISH })), 'live');
});

test('judgeFetch: on the Irish site only the exact "Page not found" title is a soft 404', () => {
  assert.equal(core.judgeFetch(IE, page({ title: 'Lost collie not found yet, pups for sale - Dogs For Sale Ireland' })), 'live');
  assert.equal(core.judgeFetch(IE, page({ title: 'Page Not Found - Dogs For Sale Ireland' })), 'gone');
});

test('judgeFetch: any listing redirected to the site home page is gone', () => {
  assert.equal(core.judgeFetch('doggo.com.au', { status: 200, requestedUrl: DOGGO, finalUrl: 'https://doggo.com.au/', title: 'Doggo' }), 'gone');
});

test('judgeFetch: a redirect that lands on another site cannot be judged', () => {
  assert.equal(core.judgeFetch(IE, page({ finalUrl: 'https://parked.example/landing' })), 'error');
});

test('judgeFetch: an Irish ad marked sold in its title or slug is sold', () => {
  assert.equal(core.judgeFetch(IE, page({ title: 'SOLD - Labrador puppy - Dogs For Sale Ireland' })), 'sold');
  assert.equal(core.judgeFetch(IE, page({ title: 'Labrador puppy (now sold) - Dogs For Sale Ireland' })), 'sold');
  const slug = 'https://dogsforsaleireland.ie/ad/sold-labrador-puppy/';
  assert.equal(core.judgeFetch(IE, page({ requestedUrl: slug, finalUrl: slug })), 'sold');
});

test('judgeFetch: "sold" inside another word is not sold', () => {
  assert.equal(core.judgeFetch(IE, page({ title: 'Unsold litter of collies - Dogs For Sale Ireland' })), 'live');
  const slug = 'https://dogsforsaleireland.ie/ad/soldier-the-boxer/';
  assert.equal(core.judgeFetch(IE, page({ requestedUrl: slug, finalUrl: slug, title: 'Soldier the boxer - Dogs For Sale Ireland' })), 'live');
});

test('judgeFetch: 403, 429 and challenge pages are blocked, whatever the status', () => {
  assert.equal(core.judgeFetch(IE, page({ status: 403, title: '' })), 'blocked');
  assert.equal(core.judgeFetch(IE, page({ status: 429, title: '' })), 'blocked');
  assert.equal(core.judgeFetch(IE, page({ status: 200, title: 'Just a moment...' })), 'blocked');
  assert.equal(core.judgeFetch(IE, page({ status: 503, title: 'Just a moment...' })), 'blocked');
  assert.equal(core.judgeFetch(IE, page({ status: 200, title: 'Attention Required! | Cloudflare' })), 'blocked');
  assert.equal(core.judgeFetch(IE, page({ status: 200, title: 'Browser Challenge' })), 'blocked');
});

test('judgeFetch: server errors, no answer and unfollowed redirects are errors', () => {
  for (const status of [500, 502, 503, 0, undefined, null, 301, 400]) {
    assert.equal(core.judgeFetch(IE, page({ status, title: '' })), 'error', String(status));
  }
});

test('judgeFetch: an ordinary 200 page is live', () => {
  assert.equal(core.judgeFetch(IE, page()), 'live');
  assert.equal(core.judgeFetch('doggo.com.au', { status: 200, requestedUrl: DOGGO, finalUrl: DOGGO, title: 'Cavoodle Puppies For Sale - Doggo' }), 'live');
});

// ---- Task 1.4: verdicts into row actions -------------------------------------------------

const fresh = () => ({ lastTried: null, strikes: 0, lastVerdict: null, lastBad: null, lastLive: null, ownerHold: null });

test('nextUrlState: live clears the strikes and records the day', () => {
  const prev = { ...fresh(), lastTried: '2026-11-25', strikes: 1, lastVerdict: 'gone', lastBad: 'gone', lastLive: '2026-11-20' };
  assert.deepEqual(plain(core.nextUrlState(prev, 'live', TODAY, cfg())), { lastTried: TODAY, strikes: 0, lastVerdict: 'live', lastBad: null, lastLive: TODAY, ownerHold: null });
});

test('nextUrlState: gone adds one strike each time', () => {
  const one = plain(core.nextUrlState(fresh(), 'gone', '2026-11-25', cfg()));
  assert.deepEqual(one, { lastTried: '2026-11-25', strikes: 1, lastVerdict: 'gone', lastBad: 'gone', lastLive: null, ownerHold: null });
  assert.equal(core.nextUrlState(one, 'gone', TODAY, cfg()).strikes, 2);
});

test('nextUrlState: sold needs no second look', () => {
  assert.deepEqual(plain(core.nextUrlState(fresh(), 'sold', TODAY, cfg())), { lastTried: TODAY, strikes: 2, lastVerdict: 'sold', lastBad: 'sold', lastLive: null, ownerHold: null });
  assert.equal(core.nextUrlState(fresh(), 'sold', TODAY, cfg({ STRIKES_TO_ARCHIVE: 3 })).strikes, 3);
});

test('nextUrlState: blocked and error leave the strikes, their cause and the last live day alone', () => {
  const prev = { ...fresh(), lastTried: '2026-11-25', strikes: 1, lastVerdict: 'gone', lastBad: 'gone', lastLive: '2026-11-20' };
  assert.deepEqual(plain(core.nextUrlState(prev, 'error', TODAY, cfg())), { lastTried: TODAY, strikes: 1, lastVerdict: 'error', lastBad: 'gone', lastLive: '2026-11-20', ownerHold: null });
  assert.deepEqual(plain(core.nextUrlState(prev, 'blocked', TODAY, cfg())), { lastTried: TODAY, strikes: 1, lastVerdict: 'blocked', lastBad: 'gone', lastLive: '2026-11-20', ownerHold: null });
});

test('nextUrlState: a link with no history starts from zero', () => {
  assert.deepEqual(plain(core.nextUrlState(undefined, 'gone', TODAY, cfg())), { lastTried: TODAY, strikes: 1, lastVerdict: 'gone', lastBad: 'gone', lastLive: null, ownerHold: null });
});

test('wasLive: a link seen live with no strike since, even after an error night', () => {
  const live = core.nextUrlState(fresh(), 'live', '2026-11-24', cfg());
  assert.equal(core.wasLive(live), true);
  assert.equal(core.wasLive(core.nextUrlState(live, 'error', '2026-11-25', cfg())), true);
  assert.equal(core.wasLive(core.nextUrlState(live, 'gone', '2026-11-25', cfg())), false);
  assert.equal(core.wasLive(fresh()), false);
  assert.equal(core.wasLive(core.nextUrlState(fresh(), 'error', TODAY, cfg())), false);
  assert.equal(core.wasLive(undefined), false);
});

test('ownerConfirms clears the strikes and starts a hold', () => {
  const struck = { ...fresh(), lastTried: '2026-11-25', strikes: 2, lastVerdict: 'sold', lastBad: 'sold' };
  assert.deepEqual(plain(core.ownerConfirms(struck, TODAY)), { lastTried: '2026-11-25', strikes: 0, lastVerdict: 'sold', lastBad: null, lastLive: null, ownerHold: TODAY });
  assert.deepEqual(plain(core.ownerConfirms(undefined, TODAY)), { ...fresh(), ownerHold: TODAY });
});

test('nextUrlState: while the owner hold lasts, sold and gone add no strike', () => {
  const held = core.ownerConfirms(undefined, '2026-11-20');
  const sold = plain(core.nextUrlState(held, 'sold', TODAY, cfg()));
  assert.deepEqual([sold.strikes, sold.lastBad, sold.lastVerdict, sold.ownerHold], [0, null, 'sold', '2026-11-20']);
  assert.equal(core.nextUrlState(held, 'gone', TODAY, cfg()).strikes, 0);
  assert.equal(core.nextUrlState(core.ownerConfirms(undefined, '2026-11-05'), 'gone', TODAY, cfg()).strikes, 0); // day 21: still held
});

test('nextUrlState: once the owner hold has run out, the checker counts again', () => {
  const lapsed = core.ownerConfirms(undefined, '2026-11-04'); // 22 days ago
  assert.equal(core.nextUrlState(lapsed, 'gone', TODAY, cfg()).strikes, 1);
  assert.equal(core.nextUrlState(lapsed, 'sold', TODAY, cfg()).strikes, 2);
});

const verdicts = (gone, live) => [...Array(gone).fill('gone'), ...Array(live).fill('live')];

test('hostLooksDown: more than half of a host gone in one run looks like an outage', () => {
  assert.equal(core.hostLooksDown(verdicts(30, 27), cfg()), true);
  assert.equal(core.hostLooksDown(verdicts(6, 0), cfg()), true);
});

test('hostLooksDown: a few gone links, or exactly half, is normal', () => {
  assert.equal(core.hostLooksDown(verdicts(3, 54), cfg()), false);
  assert.equal(core.hostLooksDown(verdicts(3, 3), cfg()), false);
});

test('hostLooksDown: fewer than 6 links is never called an outage', () => {
  assert.equal(core.hostLooksDown(verdicts(5, 0), cfg()), false);
  assert.equal(core.hostLooksDown([], cfg()), false);
});

test('seedFirstSeen: oldest puppies get the shortest remaining shelf life', () => {
  assert.equal(core.seedFirstSeen(18, TODAY, cfg()), '2026-11-12'); // 7 days left of 21
  assert.equal(core.seedFirstSeen(16, TODAY, cfg()), '2026-11-12');
  assert.equal(core.seedFirstSeen(13, TODAY, cfg()), '2026-11-19'); // 14 days left
  assert.equal(core.seedFirstSeen(12, TODAY, cfg()), '2026-11-19');
  for (const age of [11.9, 9, 3, null, undefined, NaN, -5]) {
    assert.equal(core.seedFirstSeen(age, TODAY, cfg()), TODAY, String(age));
  }
});

test('seedFirstSeen: BACKLOG FULL gives every row the full shelf life', () => {
  for (const age of [18, 13, 9, null]) assert.equal(core.seedFirstSeen(age, TODAY, cfg({ BACKLOG: 'FULL' })), TODAY);
});

test('seedFirstSeen: a short shelf life never yields a date in the future', () => {
  assert.equal(core.seedFirstSeen(13, TODAY, cfg({ SHELF_DAYS: 14 })), TODAY);
  assert.equal(core.seedFirstSeen(18, TODAY, cfg({ SHELF_DAYS: 14 })), '2026-11-19');
  assert.equal(core.seedFirstSeen(18, TODAY, cfg({ SHELF_DAYS: 5 })), TODAY);
});

test('ageWeeksOf: date of birth first, the age text as a fallback', () => {
  assert.equal(core.ageWeeksOf(46244, '8 weeks', TODAY), 108 / 7); // born 2026-08-10
  assert.equal(core.ageWeeksOf('', '8 weeks', TODAY), 8);
  assert.equal(core.ageWeeksOf('', '10 Weeks old', TODAY), 10);
  assert.equal(core.ageWeeksOf('', '-5 weeks', TODAY), null);
  assert.equal(core.ageWeeksOf('', '', TODAY), null);
  assert.equal(core.ageWeeksOf('2027-01-01', '', TODAY), null); // born in the future
});

const row = (over = {}) => ({ url: DOGZ, firstSeen: '2026-11-20', lastChecked: '', check: '', ...over });
const state = (over = {}) => ({ lastTried: TODAY, strikes: 0, lastVerdict: 'live', lastBad: null, ...over });

test('rowAction: the owner marking Sold or Gone archives the row', () => {
  assert.deepEqual(plain(core.rowAction(row({ check: 'Sold' }), undefined, TODAY, cfg())), { action: 'archive', reason: 'owner-sold', lastChecked: '' });
  assert.equal(core.rowAction(row({ check: 'Gone' }), undefined, TODAY, cfg()).reason, 'owner-gone');
  assert.equal(core.rowAction(row({ check: ' sold ', firstSeen: '' }), undefined, TODAY, cfg()).reason, 'owner-sold');
});

test('rowAction: the owner marking Live keeps the row and stamps today, even past shelf life', () => {
  assert.deepEqual(plain(core.rowAction(row({ check: 'Live', firstSeen: '2026-09-01' }), undefined, TODAY, cfg())), { action: 'keep', reason: 'owner-live', lastChecked: TODAY });
});

test('rowAction: a checked link seen live today is stamped today', () => {
  assert.deepEqual(plain(core.rowAction(row({ url: IRISH, firstSeen: '2026-09-01', lastChecked: '2026-11-25' }), state(), TODAY, cfg())), { action: 'keep', reason: 'checked-live', lastChecked: TODAY });
});

test('rowAction: a live verdict from an earlier day does not stamp today', () => {
  const got = plain(core.rowAction(row({ url: IRISH, lastChecked: '2026-11-25' }), state({ lastTried: '2026-11-25' }), TODAY, cfg()));
  assert.deepEqual(got, { action: 'keep', reason: 'within-shelf-life', lastChecked: '2026-11-25' });
});

test('rowAction: enough strikes archive a checked link, with the right reason', () => {
  assert.equal(core.rowAction(row({ url: IRISH }), state({ strikes: 2, lastVerdict: 'sold', lastBad: 'sold' }), TODAY, cfg()).reason, 'source-sold');
  assert.deepEqual(plain(core.rowAction(row({ url: IRISH }), state({ strikes: 2, lastVerdict: 'gone', lastBad: 'gone' }), TODAY, cfg())), { action: 'archive', reason: 'source-gone', lastChecked: '' });
  assert.equal(core.rowAction(row({ url: IRISH }), state({ strikes: 2, lastVerdict: 'error', lastBad: 'gone' }), TODAY, cfg()).reason, 'source-gone');
  assert.equal(core.rowAction(row({ url: IRISH }), state({ strikes: 2, lastVerdict: 'error', lastBad: 'sold' }), TODAY, cfg()).reason, 'source-sold');
});

test('rowAction: one strike keeps the row', () => {
  assert.equal(core.rowAction(row({ url: IRISH }), state({ strikes: 1, lastVerdict: 'gone', lastBad: 'gone' }), TODAY, cfg()).action, 'keep');
});

test('rowAction: strikes recorded for a link that may no longer be fetched are ignored', () => {
  assert.equal(core.rowAction(row({ url: DOGZ }), state({ strikes: 5, lastVerdict: 'gone', lastBad: 'gone' }), TODAY, cfg()).action, 'keep');
});

// A link a script may open keeps SHELF_DAYS (1.3.0: other links get SHELF_DAYS_UNCHECKED, see core-130).
test('rowAction: a row nobody confirmed for more than the shelf life expires', () => {
  assert.deepEqual(plain(core.rowAction(row({ url: IRISH, firstSeen: '2026-11-04' }), undefined, TODAY, cfg())), { action: 'archive', reason: 'expired-unverified', lastChecked: '' }); // 22 days
  assert.equal(core.rowAction(row({ url: IRISH, firstSeen: '2026-11-05' }), undefined, TODAY, cfg()).action, 'keep'); // exactly 21
  assert.equal(core.rowAction(row({ url: IRISH, firstSeen: '2026-11-11' }), undefined, TODAY, cfg({ SHELF_DAYS: 14 })).action, 'archive'); // 15 days
});

test('rowAction: the later of first-seen and last-checked starts the clock', () => {
  assert.equal(core.rowAction(row({ firstSeen: '2026-09-01', lastChecked: '2026-11-20' }), undefined, TODAY, cfg()).action, 'keep');
  assert.equal(core.rowAction(row({ firstSeen: '2026-11-20', lastChecked: '2026-09-01' }), undefined, TODAY, cfg()).action, 'keep');
  assert.equal(core.rowAction(row({ firstSeen: '2026-09-01', lastChecked: '2026-10-01' }), undefined, TODAY, cfg()).reason, 'expired-unverified');
});

test('rowAction: a missing or unreadable first-seen date never archives', () => {
  for (const firstSeen of ['', null, undefined, 'soon']) {
    assert.deepEqual(plain(core.rowAction(row({ firstSeen, lastChecked: '2026-01-01' }), undefined, TODAY, cfg())), { action: 'keep', reason: 'no-first-seen', lastChecked: '2026-01-01' }, String(firstSeen));
  }
});

test('rowAction: an unreadable last-checked date is ignored, not treated as old', () => {
  assert.equal(core.rowAction(row({ firstSeen: '2026-11-20', lastChecked: 'yesterday' }), undefined, TODAY, cfg()).action, 'keep');
});

test('rowAction: a last-checked value that is there but unreadable never lets the row expire', () => {
  const got = plain(core.rowAction(row({ firstSeen: '2026-09-01', lastChecked: 'last Tuesday' }), undefined, TODAY, cfg()));
  assert.deepEqual(got, { action: 'keep', reason: 'unreadable-last-checked', lastChecked: 'last Tuesday' });
});

test('rowAction: a hand-typed last-checked date is understood', () => {
  assert.equal(core.rowAction(row({ firstSeen: '2026-09-01', lastChecked: '25 Nov 2026' }), undefined, TODAY, cfg()).reason, 'within-shelf-life');
  assert.equal(core.rowAction(row({ firstSeen: '2026-09-01', lastChecked: '11/25/2026' }), undefined, TODAY, cfg()).reason, 'within-shelf-life');
});

test('rowAction: strikes do not archive a link the owner is holding', () => {
  const held = state({ strikes: 2, lastVerdict: 'sold', lastBad: 'sold', ownerHold: '2026-11-20' });
  assert.equal(core.rowAction(row({ url: IRISH, lastChecked: '2026-11-20' }), held, TODAY, cfg()).action, 'keep');
  const lapsed = state({ strikes: 2, lastVerdict: 'sold', lastBad: 'sold', ownerHold: '2026-11-01' });
  assert.equal(core.rowAction(row({ url: IRISH, lastChecked: '2026-11-20' }), lapsed, TODAY, cfg()).reason, 'source-sold');
});

const archives = (n, reason = 'expired-unverified') => Array.from({ length: n }, (_, i) => ({ id: i, reason }));

test('capArchive: a normal night goes through whole', () => {
  const got = core.capArchive(archives(40), 690, cfg());
  assert.equal(got.allowed.length, 40);
  assert.equal(got.held.length, 0);
  assert.equal(got.capHit, false);
});

test('capArchive: a bad night is cut at 60 rows, in the order given', () => {
  const got = core.capArchive(archives(200), 690, cfg());
  assert.deepEqual(plain(got.allowed).map((a) => a.id), Array.from({ length: 60 }, (_, i) => i));
  assert.equal(got.held.length, 140);
  assert.equal(got.capHit, true);
});

test('capArchive: never more than a quarter of the sheet in one run', () => {
  const got = core.capArchive(archives(30), 80, cfg());
  assert.equal(got.allowed.length, 20);
  assert.equal(got.held.length, 10);
  assert.equal(got.capHit, true);
});

test('capArchive: on a small sheet the limit is 10 rows, not a quarter of very little', () => {
  const got = core.capArchive(archives(12), 20, cfg()); // a quarter of 20 is only 5
  assert.equal(got.allowed.length, 10);
  assert.equal(got.held.length, 2);
  assert.equal(core.capArchive(archives(2), 6, cfg()).allowed.length, 2);
});

test('capArchive: a tiny sheet can still lose one row a night', () => {
  assert.equal(core.capArchive(archives(1), 3, cfg()).allowed.length, 1);
  assert.equal(core.capArchive([], 690, cfg()).capHit, false);
});

test('sortArchive: source findings first, then the longest-unconfirmed rows', () => {
  const list = [
    { id: 'e2', reason: 'expired-unverified', base: '2026-11-01' },
    { id: 'g', reason: 'source-gone', base: '2026-11-20' },
    { id: 'e1', reason: 'expired-unverified', base: '2026-10-01' },
    { id: 's', reason: 'source-sold', base: '2026-11-25' },
  ];
  assert.deepEqual(plain(core.sortArchive(list)).map((a) => a.id), ['s', 'g', 'e1', 'e2']);
  assert.equal(list[0].id, 'e2', 'the input is not reordered');
});

test('readSettings: owner-typed values are tidied', () => {
  const got = plain(core.readSettings([['MODE', ' live '], ['SHELF_DAYS', '28'], ['DAILY_BUDGET', 30], ['BACKLOG', 'full']], core.FRESHNESS_DEFAULTS));
  assert.equal(got.mode, 'LIVE');
  assert.equal(got.cfg.SHELF_DAYS, 28);
  assert.equal(got.cfg.DAILY_BUDGET, 30);
  assert.equal(got.cfg.BACKLOG, 'FULL');
  assert.deepEqual(got.notes, []);
});

test('readSettings: anything unreadable falls back to the safe default and says so', () => {
  const got = plain(core.readSettings([['MODE', 'go'], ['SHELF_DAYS', 'three weeks'], ['DAILY_BUDGET', 5000], ['BACKLOG', '']], core.FRESHNESS_DEFAULTS));
  assert.equal(got.mode, 'DRY-RUN');
  assert.equal(got.cfg.SHELF_DAYS, 21);
  assert.equal(got.cfg.DAILY_BUDGET, 60);
  assert.equal(got.cfg.BACKLOG, 'STAGGER');
  assert.equal(got.notes.length, 3);
});

test('readSettings: a missing settings tab means dry run with defaults', () => {
  const got = plain(core.readSettings([], core.FRESHNESS_DEFAULTS));
  assert.equal(got.mode, 'DRY-RUN');
  assert.equal(got.cfg.SHELF_DAYS, 21);
  assert.deepEqual(got.cfg.NEVER_FETCH_HOSTS, plain(core.FRESHNESS_DEFAULTS.NEVER_FETCH_HOSTS));
});

test('readSettings: OFF is honoured', () => {
  assert.equal(core.readSettings([['MODE', 'off']], core.FRESHNESS_DEFAULTS).mode, 'OFF');
});

// ---- 1.2.0: prices end in 88, no listing without a price -------------------------------

test('config: the price rules default to ON, ALL and a 1,000 floor', () => {
  const d = plain(core.FRESHNESS_DEFAULTS);
  assert.equal(d.PRICE_88, 'ON');
  assert.equal(d.NO_PRICE, 'ALL');
  assert.equal(d.PRICE_MIN, 1000);
});

test('readPrice: numbers and price text are read, anything else is no price', () => {
  assert.equal(core.readPrice(4450), 4450);
  assert.equal(core.readPrice('$4,450'), 4450);
  assert.equal(core.readPrice(' 4450 '), 4450);
  assert.equal(core.readPrice(4450.4), 4450.4);
  for (const v of ['', null, undefined, 'POA', 'contact seller', 0, -5, '0', 'S$', '4,450 or 5,000']) assert.equal(core.readPrice(v), null, String(v));
});

test('priceTo88: keep the thousands and hundreds, the last two digits become 88', () => {
  const cases = [[4450, 4488], [7000, 7088], [4300, 4388], [4488, 4488], [4490, 4488], [4399, 4388], [4350.5, 4388], [10000, 10088]];
  for (const [from, to] of cases) assert.equal(core.priceTo88(from), to, String(from));
});

test('priceAction: a selling price not ending in 88 is fixed, the deposit is exactly half', () => {
  assert.deepEqual(plain(core.priceAction({ price: 950, markup: 4450, half: 2225 }, cfg())), { kind: 'fix', markup: 4488, half: 2244 });
});

test('priceAction: a selling price that already ends in 88 with the right half is ok', () => {
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: 7088, half: 3544 }, cfg())), { kind: 'ok', markup: 7088, half: 3544 });
});

test('priceAction: a wrong half alone is fixed', () => {
  assert.deepEqual(plain(core.priceAction({ price: 3500, markup: 7088, half: 3500 }, cfg())), { kind: 'fix', markup: 7088, half: 3544 });
});

test('priceAction: the selling price counts, typed as text or not, with no source price', () => {
  assert.deepEqual(plain(core.priceAction({ price: '', markup: '$4,450', half: '' }, cfg())), { kind: 'fix', markup: 4488, half: 2244 });
});

test('priceAction: no selling price and no source price is no-price', () => {
  assert.equal(core.priceAction({ price: '', markup: '', half: '' }, cfg()).kind, 'no-price');
  assert.equal(core.priceAction({ price: 'POA', markup: 0, half: '' }, cfg()).kind, 'no-price');
});

test('priceAction: a source price without a selling price is kept and reported, never invented', () => {
  const got = plain(core.priceAction({ price: 950, markup: '', half: '' }, cfg()));
  assert.equal(got.kind, 'needs-markup');
  assert.equal(got.markup, null);
});

test('priceAction: a selling price below PRICE_MIN is a typing slip, never rewritten', () => {
  assert.equal(core.priceAction({ price: 100, markup: 600, half: 300 }, cfg()).kind, 'odd');
});

test('priceAction: PRICE_88 OFF leaves prices alone but still finds rows with no price', () => {
  // MIN_PRICE 0: since 1.4.0 a price under the minimum is lifted even with PRICE_88 OFF (minprice-140).
  assert.equal(core.priceAction({ price: 950, markup: 4450, half: 2225 }, cfg({ PRICE_88: 'OFF', MIN_PRICE: 0 })).kind, 'ok');
  assert.equal(core.priceAction({ price: '', markup: '', half: '' }, cfg({ PRICE_88: 'OFF' })).kind, 'no-price');
});

test('noPriceApplies: ALL, OFF and NEW (only rows first seen after install)', () => {
  assert.equal(core.noPriceApplies('2026-11-01', '2026-12-06', cfg({ NO_PRICE: 'ALL' })), true);
  assert.equal(core.noPriceApplies('2026-12-10', '2026-12-06', cfg({ NO_PRICE: 'OFF' })), false);
  assert.equal(core.noPriceApplies('2026-12-07', '2026-12-06', cfg({ NO_PRICE: 'NEW' })), true);
  assert.equal(core.noPriceApplies('2026-12-06', '2026-12-06', cfg({ NO_PRICE: 'NEW' })), false);
  assert.equal(core.noPriceApplies('2026-11-20', '2026-12-06', cfg({ NO_PRICE: 'NEW' })), false);
  assert.equal(core.noPriceApplies('2026-12-07', '', cfg({ NO_PRICE: 'NEW' })), false);
});

test('pricesUnreadable: rows but not one readable price means a broken column', () => {
  assert.equal(core.pricesUnreadable(720, 0), true);
  assert.equal(core.pricesUnreadable(720, 1), false);
  assert.equal(core.pricesUnreadable(0, 0), false);
});

test('wrapFormula88: a price formula is wrapped once, never replaced', () => {
  assert.equal(core.wrapFormula88('=F2+3500'), '=IFERROR(FLOOR((F2+3500),100)+88,"")');
  assert.equal(core.wrapFormula88('=IFERROR(FLOOR((F2+3500),100)+88,"")'), '=IFERROR(FLOOR((F2+3500),100)+88,"")');
  assert.equal(core.wrapFormula88('=IF(F2="","",F2+3500)'), '=IFERROR(FLOOR((IF(F2="","",F2+3500)),100)+88,"")');
  assert.equal(core.wrapFormula88(' =f2+3500 '), '=IFERROR(FLOOR((f2+3500),100)+88,"")');
});

test('sortArchive: no-price goes after owner marks and before expired-unverified', () => {
  const list = [
    { id: 'e', reason: 'expired-unverified', base: '2026-10-01' },
    { id: 'n', reason: 'no-price', base: '2026-11-01' },
    { id: 'o', reason: 'owner-sold', base: '2026-11-20' },
  ];
  assert.deepEqual(plain(core.sortArchive(list)).map((a) => a.id), ['o', 'n', 'e']);
});

test('readSettings: PRICE_88 and NO_PRICE are read and tidied', () => {
  const got = plain(core.readSettings([['PRICE_88', 'on'], ['NO_PRICE', 'new']], core.FRESHNESS_DEFAULTS));
  assert.equal(got.cfg.PRICE_88, 'ON');
  assert.equal(got.cfg.NO_PRICE, 'NEW');
  assert.deepEqual(got.notes, []);
  assert.equal(plain(core.readSettings([['PRICE_88', ' off ']], core.FRESHNESS_DEFAULTS)).cfg.PRICE_88, 'OFF');
});

test('readSettings: an unreadable PRICE_88 or NO_PRICE falls back to the default and says so', () => {
  const got = plain(core.readSettings([['PRICE_88', 'maybe'], ['NO_PRICE', 'some']], core.FRESHNESS_DEFAULTS));
  assert.equal(got.cfg.PRICE_88, 'ON');
  assert.equal(got.cfg.NO_PRICE, 'ALL');
  assert.equal(got.notes.length, 2);
});

test('priceAction: a source price the reader cannot parse still counts as a source price, never as no price', () => {
  for (const price of ['AUD 2,500', '$2,500 - $3,000', '2500 each']) {
    assert.equal(core.priceAction({ price, markup: '', half: '' }, cfg()).kind, 'needs-markup', price);
  }
  assert.equal(core.priceAction({ price: 'POA', markup: '', half: '' }, cfg()).kind, 'no-price');
  assert.equal(core.priceAction({ price: '0', markup: '', half: '' }, cfg()).kind, 'no-price');
});
