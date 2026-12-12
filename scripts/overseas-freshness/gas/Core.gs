// Overseas listing freshness: decision logic.
//
// Pure functions only. No SpreadsheetApp, no UrlFetchApp, no Node APIs and no URL class
// (Apps Script has none). Main.gs supplies the sheet, the network and the clock.
// Tested from Node: npm run test:overseas-freshness
//
// Dates are 'YYYY-MM-DD' text everywhere.

var FRESHNESS_DEFAULTS = {
  // Sites whose servers and robots.txt let a plain script read a listing page.
  CHECK_HOSTS: ['dogsforsaleireland.ie', 'doggo.com.au'],
  // Sites that block scripts or disallow them in robots.txt. Never requested, even if a
  // later edit puts one of them in CHECK_HOSTS by mistake.
  NEVER_FETCH_HOSTS: ['dogzonline.com.au', 'gumtree.com.au', 'petsforhomes.com.au', 'rightpaw.com.au'],
  DAILY_BUDGET: 60,          // links checked per night, oldest-checked first
  SPACING_MS: 2000,          // pause between two requests to one site
  STRIKES_TO_ARCHIVE: 2,     // nights a link must look gone before its rows are archived
  SHELF_DAYS: 21,            // days a row may stay with nobody confirming it (owner, 2026-11-26)
  BACKLOG: 'STAGGER',        // rows already in the sheet at install: oldest puppies leave first
  MAX_ARCHIVE_PER_RUN: 60,   // a bad night can never remove more than this
  MAX_ARCHIVE_SHARE: 0.25,   // ...or more than this share of the sheet
  MIN_ARCHIVE_PER_RUN: 10,   // ...but a small sheet may always lose up to this many
  OUTAGE_SHARE: 0.5,         // more than this share of a site suddenly gone = site trouble, not sales
  HOST_ERROR_LIMIT: 3,       // server errors in a row before a site is left alone for the night
  OWNER_MARK_LIMIT: 10,      // Sold / Gone marks acted on at once; more than this looks like a slip
  BACKLOG_DAYS: 30,          // after this many days the install backlog is over: any held row is unusual
  RUN_SECONDS: 210,          // stop fetching after this long; the rest waits for tomorrow
  HARD_STOP_SECONDS: 320,    // stop archiving after this long (Apps Script ends a run at 360)
  PRICE_88: 'ON',            // ON = selling prices are rewritten to end in 88. OFF = prices are left alone.
  NO_PRICE: 'ALL',           // ALL = every row with no selling price is archived. NEW = only rows added after install. OFF = none.
  PRICE_MIN: 1000,           // a selling price below this is a typing slip: kept, reported, never rewritten
  MIN_PRICE: 4488,           // no selling price is below this (owner, 2026-12-12): 4188 sells for 4488. 0 = no minimum.
  DEPOSIT: 'HALF',           // HALF = 50% Price is exactly half (as 1.2.0). ROUND = half rounded down to a whole hundred (owner, 2026-12-11).
  SOLD_PICTURE: 'ON',        // ON = a row whose picture is a "found a loving home" picture is archived. OFF = kept.
  SOLD_PICTURE_MARK: '/au_puppy_sold/', // what such a picture's address contains
  SHELF_DAYS_UNCHECKED: 7,   // days a row may stay when no script may open its link (3 to 90)
  INTAKE: 'OFF',             // OFF = the second workbook is not read. PREVIEW = new listings there are listed. ON = they are added.
  INTAKE_WORKBOOK: '',       // the second workbook's link, typed into the settings tab by the owner, never in code
  INTAKE_TAB: 'AU Puppy Listings', // the tab of that workbook that holds new listings
  INTAKE_MAX: 40             // listings added per night (1 to 200)
};

// ---- dates ------------------------------------------------------------------------------

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

// 'YYYY-MM-DD' when y-m-d is a real calendar date, else null.
function ymd_(y, m, d) {
  var t = new Date(Date.UTC(y, m - 1, d));
  if (isNaN(t.getTime()) || t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return y + '-' + pad2_(m) + '-' + pad2_(d);
}

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

var MONTH_NAMES_ = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// 1 to 12 for "Nov", "nov." or "November"; 0 for anything else.
function monthNumber_(word) {
  var w = String(word).toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return 0;
  for (var i = 0; i < MONTH_NAMES_.length; i++) if (MONTH_NAMES_[i].indexOf(w) === 0) return i + 1;
  return 0;
}

// Reads a date in any shape the sheet, its feed or a person's typing hands over: a Sheets
// serial number, a Date, ISO text, day-first text (10/08/2026; month-first only when day-first
// is impossible) or a month name (25 Nov 2026, Nov 25, 2026). Returns 'YYYY-MM-DD' or null.
function parseSheetDate(value) {
  if (value === null || value === undefined) return null;
  if (isDate_(value)) {
    if (isNaN(value.getTime())) return null;
    return ymd_(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  var s = String(value).trim();
  if (!s) return null;
  var m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return ymd_(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})$/.exec(s);
  if (m) {
    var year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return ymd_(year, +m[2], +m[1]) || ymd_(year, +m[1], +m[2]);
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3,9}\.?),?[\s\-]+(\d{4})$/.exec(s);
  if (m) return monthNumber_(m[2]) ? ymd_(+m[3], monthNumber_(m[2]), +m[1]) : null;
  m = /^([A-Za-z]{3,9}\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(s);
  if (m) return monthNumber_(m[1]) ? ymd_(+m[3], monthNumber_(m[1]), +m[2]) : null;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    var serial = Math.floor(Number(s));
    if (serial < 20000 || serial > 80000) return null;
    var t = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
    return ymd_(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  return null;
}

function dateMs_(value) {
  var p = parseSheetDate(value);
  if (!p) return NaN;
  var a = p.split('-');
  return Date.UTC(+a[0], +a[1] - 1, +a[2]);
}

// Whole days from a to b. NaN when either date is unreadable.
function daysBetween(a, b) {
  return Math.round((dateMs_(b) - dateMs_(a)) / 86400000);
}

function addDays(ymd, n) {
  var t = new Date(dateMs_(ymd) + n * 86400000);
  return ymd_(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// ---- URLs (no URL class in Apps Script) ---------------------------------------------------

// Splits an http(s) URL into its parts. Returns null for anything else.
function splitUrl_(url) {
  var m = /^(https?):\/\/([^\/?#]*)([^?#]*)(\?[^#]*)?/i.exec(String(url === null || url === undefined ? '' : url).trim());
  if (!m) return null;
  var authority = m[2];
  var at = authority.lastIndexOf('@');
  if (at !== -1) authority = authority.slice(at + 1);
  authority = authority.toLowerCase();
  var host = authority.replace(/:\d*$/, '');
  if (!/^[a-z0-9.-]+$/.test(host) || host.indexOf('.') === -1) return null;
  return { scheme: m[1].toLowerCase(), authority: authority, host: host, path: m[3] || '/', query: m[4] || '' };
}

// Host name in lower case without "www.", or null.
function hostOf(url) {
  var p = splitUrl_(url);
  return p ? p.host.replace(/^www\./, '') : null;
}

function pathOf(url) {
  var p = splitUrl_(url);
  return p ? p.path : null;
}

function hostListed_(host, list) {
  for (var i = 0; i < list.length; i++) {
    var h = String(list[i]).toLowerCase();
    if (host === h || host.slice(-(h.length + 1)) === '.' + h) return true;
  }
  return false;
}

// 'check' when a script may open this listing, else 'shelf-only'. Never-fetch always wins.
function classifyUrl(url, cfg) {
  var host = hostOf(url);
  if (!host) return 'shelf-only';
  if (hostListed_(host, cfg.NEVER_FETCH_HOSTS)) return 'shelf-only';
  return hostListed_(host, cfg.CHECK_HOSTS) ? 'check' : 'shelf-only';
}

// Where a redirect points, as an absolute http(s) URL, or null.
function resolveUrl(base, location) {
  var loc = String(location === null || location === undefined ? '' : location).trim();
  var b = splitUrl_(base);
  if (!loc || !b) return null;
  if (/^https?:\/\//i.test(loc)) return splitUrl_(loc) ? loc : null;
  if (/^[a-z][a-z0-9+.\-]*:/i.test(loc)) return null; // mailto:, javascript:, ...
  var origin = b.scheme + '://' + b.authority;
  if (loc.slice(0, 2) === '//') return splitUrl_(b.scheme + ':' + loc) ? b.scheme + ':' + loc : null;
  if (loc.charAt(0) === '/') return origin + loc;
  if (loc.charAt(0) === '?') return origin + b.path + loc;
  return origin + b.path.replace(/[^\/]*$/, '') + loc;
}

// ---- which links tonight ------------------------------------------------------------------

// states: { [url]: { lastTried } } for 'check' links only. Never-tried links first, then the
// longest-untried; a link already tried today waits for tomorrow. At most DAILY_BUDGET.
// With more links than the budget this is the rotation: budget 60 covers 420 links a week.
function pickBatch(states, today, cfg) {
  var due = [];
  for (var url in states) {
    if (!Object.prototype.hasOwnProperty.call(states, url)) continue;
    var tried = parseSheetDate(states[url] && states[url].lastTried);
    if (tried === today) continue;
    due.push({ url: url, tried: tried || '' });
  }
  due.sort(function (a, b) {
    if (a.tried !== b.tried) return a.tried < b.tried ? -1 : 1;
    return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
  });
  return due.slice(0, cfg.DAILY_BUDGET).map(function (d) {
    return d.url;
  });
}

// ---- robots.txt ---------------------------------------------------------------------------

// Allow / Disallow rules of the generic "User-agent: *" group.
function robotsRules_(robotsTxt) {
  var rules = [];
  var lines = String(robotsTxt === null || robotsTxt === undefined ? '' : robotsTxt).split(/\r?\n/);
  var agents = [];
  var groupHasRules = false;
  for (var i = 0; i < lines.length; i++) {
    var m = /^([A-Za-z\-]+)\s*:\s*(.*)$/.exec(lines[i].replace(/#.*$/, '').trim());
    if (!m) continue;
    var key = m[1].toLowerCase();
    var value = m[2].trim();
    if (key === 'user-agent') {
      if (groupHasRules) {
        agents = [];
        groupHasRules = false;
      }
      agents.push(value.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      groupHasRules = true;
      if (value && agents.indexOf('*') !== -1) rules.push({ allow: key === 'allow', pattern: value });
    }
  }
  return rules;
}

function robotsPatternMatches_(pattern, path) {
  var anchored = pattern.charAt(pattern.length - 1) === '$';
  var body = anchored ? pattern.slice(0, -1) : pattern;
  var source = body.split('*').map(function (part) {
    return part.replace(/[.+?^${}()|[\]\\\/]/g, '\\$&');
  }).join('.*');
  return new RegExp('^' + source + (anchored ? '$' : '')).test(path);
}

// May a generic client request this path? Longest matching rule wins; Allow wins a tie.
function robotsAllows(robotsTxt, path) {
  var rules = robotsRules_(robotsTxt);
  var best = null;
  for (var i = 0; i < rules.length; i++) {
    var r = rules[i];
    if (!robotsPatternMatches_(r.pattern, path)) continue;
    if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

// ---- judging one fetched page ---------------------------------------------------------------

var ENTITY_NAMES_ = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'" };

function entityChar_(code) {
  if (code === 8216 || code === 8217) return "'";
  if (code === 8211 || code === 8212) return '-';
  if (code === 8220 || code === 8221) return '"';
  if (code === 160) return ' ';
  return String.fromCharCode(code);
}

// Text of the page <title>, entities decoded, spaces collapsed. '' when there is none.
function extractTitle(html) {
  var m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html === null || html === undefined ? '' : html).slice(0, 200000));
  if (!m) return '';
  return m[1]
    .replace(/&#(\d+);/g, function (_, n) {
      return entityChar_(+n);
    })
    .replace(/&([a-z]+);/gi, function (whole, name) {
      var c = ENTITY_NAMES_[name.toLowerCase()];
      return c === undefined ? whole : c;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

var CHALLENGE_TITLE_ = /just a moment|browser challenge|attention required|access denied|verify you are human/i;
// A removed page that still answers 200. On the Irish site ad titles are free text and the
// removed-ad title was observed ("Page not found - ..."), so only that exact opening counts.
var NOT_FOUND_TITLE_ = /\bnot found\b|^\s*404\b/i;
var IRISH_NOT_FOUND_TITLE_ = /^\s*page not found\b/i;

// Two paths of one site that differ only by letter case or a trailing slash are one page.
function samePage_(a, b) {
  var tidy = function (p) {
    return String(p).toLowerCase().replace(/\/+$/, '');
  };
  return tidy(a) === tidy(b);
}

// Same rule as scripts/imports/adapters/dfsi.mjs hasSoldToken: the whole word "sold" in the
// title, or a slug segment that is exactly "sold". "Unsold" and "soldier" do not count.
function hasSoldToken_(title, url) {
  if (/\bsold\b/i.test(title || '')) return true;
  var segments = (pathOf(url) || '').split('/').filter(function (s) {
    return s;
  });
  var slug = segments.length ? segments[segments.length - 1] : '';
  return slug.toLowerCase().split(/[^a-z0-9]+/).indexOf('sold') !== -1;
}

// What one fetched listing page tells us. r = { status, finalUrl, title, requestedUrl }.
// 'blocked' means the site refused the script: the caller stops that site for the run.
function judgeFetch(host, r) {
  var status = Number(r && r.status) || 0;
  var title = String((r && r.title) || '');
  if (status === 401 || status === 403 || status === 429 || status === 451) return 'blocked';
  if (CHALLENGE_TITLE_.test(title)) return 'blocked';
  if (status === 404 || status === 410) return 'gone';
  if (status < 200 || status >= 300) return 'error';

  var requested = (r && r.requestedUrl) || '';
  var finalUrl = (r && r.finalUrl) || requested;
  var requestedHost = hostOf(requested);
  var finalHost = hostOf(finalUrl);
  if (requestedHost && finalHost && requestedHost !== finalHost) return 'error'; // landed on another site
  var irish = String(host || '').toLowerCase().replace(/^www\./, '') === 'dogsforsaleireland.ie';
  if ((irish ? IRISH_NOT_FOUND_TITLE_ : NOT_FOUND_TITLE_).test(title)) return 'gone'; // removed page that still answers 200
  var requestedPath = pathOf(requested) || '/';
  var finalPath = pathOf(finalUrl) || '/';
  if (requestedPath !== '/' && finalPath === '/') return 'gone'; // redirected to the home page
  // An Irish ad lives under /ad/. Sent anywhere else, the ad is gone. (A page that never
  // was under /ad/ is not judged by this rule.)
  var irishAd = irish && requestedPath.toLowerCase().indexOf('/ad/') === 0;
  if (irishAd && finalPath.toLowerCase().indexOf('/ad/') !== 0) return 'gone';
  // Sent to some other page of the same site: this is not the listing we asked for, so it
  // proves nothing. The row then relies on its shelf life.
  if (!samePage_(requestedPath, finalPath)) return 'error';
  if (irish && (hasSoldToken_(title, finalUrl) || hasSoldToken_('', requested))) return 'sold';
  return 'live';
}

// ---- verdicts into row actions ----------------------------------------------------------------

// Per-link memory kept between runs:
//   lastTried    day of the last attempt
//   strikes      nights in a row the page looked gone (a sold page counts as enough at once)
//   lastVerdict  what the last attempt said
//   lastBad      why the strikes are there ('sold' | 'gone'), so a later error night does
//                not blur the archive reason
//   lastLive     last day the page was seen live; an error night does not erase it
//   ownerHold    day the owner said "Live": for SHELF_DAYS the checker cannot strike the link

// Is the owner's own confirmation still in force for this link?
function holdActive_(state, today, cfg) {
  if (!state || !state.ownerHold) return false;
  var days = daysBetween(state.ownerHold, today);
  return days >= 0 && days <= cfg.SHELF_DAYS;
}

function nextUrlState(prev, verdict, today, cfg) {
  var c = cfg || FRESHNESS_DEFAULTS;
  var s = {
    lastTried: today,
    strikes: Number(prev && prev.strikes) || 0,
    lastVerdict: verdict,
    lastBad: (prev && prev.lastBad) || null,
    lastLive: (prev && prev.lastLive) || null,
    ownerHold: (prev && prev.ownerHold) || null
  };
  if (verdict === 'live') {
    s.strikes = 0;
    s.lastBad = null;
    s.lastLive = today;
  } else if ((verdict === 'gone' || verdict === 'sold') && !holdActive_(s, today, c)) {
    if (verdict === 'gone') s.strikes += 1;
    else s.strikes = Math.max(s.strikes, c.STRIKES_TO_ARCHIVE); // explicit: no second look needed
    s.lastBad = verdict;
  }
  return s; // 'blocked' and 'error' change nothing but lastTried and lastVerdict
}

// Was this link live the last time it gave a clear answer? (Seen live, and not struck since.)
function wasLive(state) {
  return !!(state && state.lastLive && !(Number(state.strikes) > 0));
}

// The owner looked and says the listing is live. That outranks the checker: the strikes are
// cleared and the link is held for the shelf life. Without this a wrong "sold" or "gone"
// (a title like "2 sold, 3 left") could never be overruled.
function ownerConfirms(prev, today) {
  return {
    lastTried: (prev && prev.lastTried) || null,
    strikes: 0,
    lastVerdict: (prev && prev.lastVerdict) || null,
    lastBad: null,
    lastLive: (prev && prev.lastLive) || null,
    ownerHold: today
  };
}

// verdicts: tonight's verdicts for links on one site that were live at their last clear answer.
// More than OUTAGE_SHARE of them gone at once is site trouble; the caller records no strikes.
function hostLooksDown(verdicts, cfg) {
  var total = verdicts ? verdicts.length : 0;
  if (total < 6) return false;
  var gone = 0;
  for (var i = 0; i < total; i++) if (verdicts[i] === 'gone') gone++;
  return gone / total > cfg.OUTAGE_SHARE;
}

// Puppy age in weeks: from the date of birth when there is one, else from text like "8 weeks".
function ageWeeksOf(dobValue, ageText, today) {
  var dob = parseSheetDate(dobValue);
  if (dob) {
    var days = daysBetween(dob, today);
    return days >= 0 ? days / 7 : null;
  }
  var m = /^\s*(\d+(?:\.\d+)?)\s*w/i.exec(String(ageText === null || ageText === undefined ? '' : ageText));
  return m ? Number(m[1]) : null;
}

// First-seen date for a row that was already in the sheet at install (it has no real one).
// STAGGER: 16 weeks and older get 7 days, 12 to 16 weeks get 14, the rest the full shelf life.
function seedFirstSeen(ageWeeks, today, cfg) {
  if (cfg.BACKLOG !== 'STAGGER') return today;
  var age = Number(ageWeeks);
  if (ageWeeks === null || ageWeeks === undefined || isNaN(age)) return today;
  var daysLeft = age >= 16 ? 7 : age >= 12 ? 14 : cfg.SHELF_DAYS;
  var daysUsed = Math.max(0, cfg.SHELF_DAYS - daysLeft);
  return daysUsed ? addDays(today, -daysUsed) : today;
}

// The date the shelf-life clock runs from: the later of first seen and last confirmed.
// null when the row has no readable first-seen date.
function shelfBase(row) {
  var first = parseSheetDate(row.firstSeen);
  if (!first) return null;
  var last = parseSheetDate(row.lastChecked);
  return last && last > first ? last : first;
}

// Days a row may stay with nobody confirming it. A link a script may open is looked at every
// night, so it keeps SHELF_DAYS. A link no script may open (or no link) has nothing but the
// clock, so it gets the shorter SHELF_DAYS_UNCHECKED (owner, 2026-12-11).
function shelfDaysFor(url, cfg) {
  return classifyUrl(url, cfg) === 'check' ? cfg.SHELF_DAYS : cfg.SHELF_DAYS_UNCHECKED;
}

// Do the rules added in 1.3.0 remove rows yet? rulesStart = RULES_START ('' = always).
// On install day of an upgrade they only list what would leave, so nothing leaves by surprise.
function rulesActive(today, rulesStart) {
  var start = parseSheetDate(rulesStart);
  if (!start) return true;
  return String(today) >= start;
}

// What to do with one row tonight. row = { url, firstSeen, lastChecked, check };
// urlState is the per-link memory of its listing page (undefined when never checked).
// active = rulesActive(...): false keeps the shorter clock to "would-expire" (the old
// SHELF_DAYS rule still removes). Left out, the rules are active.
function rowAction(row, urlState, today, cfg, active) {
  var check = String(row.check === null || row.check === undefined ? '' : row.check).trim().toLowerCase();
  var lastChecked = row.lastChecked === null || row.lastChecked === undefined ? '' : row.lastChecked;
  if (check === 'sold') return { action: 'archive', reason: 'owner-sold', lastChecked: lastChecked };
  if (check === 'gone') return { action: 'archive', reason: 'owner-gone', lastChecked: lastChecked };
  if (check === 'live') return { action: 'keep', reason: 'owner-live', lastChecked: today };

  if (urlState && classifyUrl(row.url, cfg) === 'check') {
    if (Number(urlState.strikes) >= cfg.STRIKES_TO_ARCHIVE && !holdActive_(urlState, today, cfg)) {
      return { action: 'archive', reason: urlState.lastBad === 'sold' ? 'source-sold' : 'source-gone', lastChecked: lastChecked };
    }
    if (urlState.lastVerdict === 'live' && urlState.lastTried === today) {
      return { action: 'keep', reason: 'checked-live', lastChecked: today };
    }
  }

  var base = shelfBase(row);
  if (!base) return { action: 'keep', reason: 'no-first-seen', lastChecked: lastChecked }; // never archive on a missing date
  // Something is written in Last Checked but it is not a date we can read (typed by hand,
  // perhaps). It may well be recent, so the row never expires on it.
  if (String(lastChecked).trim() && !parseSheetDate(lastChecked)) return { action: 'keep', reason: 'unreadable-last-checked', lastChecked: lastChecked };
  var age = daysBetween(base, today);
  var limit = active === false ? cfg.SHELF_DAYS : shelfDaysFor(row.url, cfg);
  if (age > limit) return { action: 'archive', reason: 'expired-unverified', lastChecked: lastChecked };
  if (active === false && age > shelfDaysFor(row.url, cfg)) return { action: 'keep', reason: 'would-expire', lastChecked: lastChecked };
  return { action: 'keep', reason: 'within-shelf-life', lastChecked: lastChecked };
}

var ARCHIVE_ORDER_ = { 'owner-sold': 0, 'owner-gone': 0, 'no-price': 1, 'sold-picture': 1, 'source-sold': 1, 'source-gone': 2, 'expired-unverified': 3 };

// ---- sold pictures ----------------------------------------------------------------------------
//
// Rows whose picture is the sheet's own "FOUND A LOVING HOME" image are sold. No web request.

function isSoldPicture(imageUrl, cfg) {
  if (cfg.SOLD_PICTURE !== 'ON') return false;
  var mark = String(cfg.SOLD_PICTURE_MARK === null || cfg.SOLD_PICTURE_MARK === undefined ? '' : cfg.SOLD_PICTURE_MARK).trim().toLowerCase();
  if (!mark) return false;
  return String(imageUrl === null || imageUrl === undefined ? '' : imageUrl).toLowerCase().indexOf(mark) !== -1;
}

// rows = rows in the tab, marked = rows with a sold picture. More than half looks like a mark
// typed wrong (say "/upload/"): the caller archives none and raises one alarm.
function soldPicturesUnsafe(rows, marked) {
  return rows > 0 && marked * 2 > rows;
}

// Archive candidates in the order they should go when a cap applies: what the source said
// first, then the rows nobody has confirmed for longest. items = [{ reason, base, ... }].
function sortArchive(list) {
  return list
    .map(function (item, i) {
      return { item: item, i: i };
    })
    .sort(function (a, b) {
      var ra = ARCHIVE_ORDER_[a.item.reason];
      var rb = ARCHIVE_ORDER_[b.item.reason];
      if (ra === undefined) ra = 9;
      if (rb === undefined) rb = 9;
      if (ra !== rb) return ra - rb;
      var ba = a.item.base || '';
      var bb = b.item.base || '';
      if (ba !== bb) return ba < bb ? -1 : 1;
      return a.i - b.i;
    })
    .map(function (w) {
      return w.item;
    });
}

// The nightly safety limit. A bug or a bad night can remove at most MAX_ARCHIVE_PER_RUN rows
// and at most MAX_ARCHIVE_SHARE of the sheet; the rest is held for the next run. A quarter
// of a very small sheet is next to nothing, so the share never limits below MIN_ARCHIVE_PER_RUN.
function capArchive(actions, totalRows, cfg) {
  var share = Math.max(cfg.MIN_ARCHIVE_PER_RUN || 1, Math.floor(totalRows * cfg.MAX_ARCHIVE_SHARE));
  var limit = Math.min(cfg.MAX_ARCHIVE_PER_RUN, share);
  return { allowed: actions.slice(0, limit), held: actions.slice(limit), capHit: actions.length > limit };
}

// ---- prices ---------------------------------------------------------------------------------------
//
// The selling price a buyer sees is MarkUpPrice-. It always ends in 88 (owner, 2026-12-06):
// the thousands and hundreds stay, the last two digits become 88. It is never below MIN_PRICE
// (owner, 2026-12-12: 4,188 sells for 4,488). The deposit (50%Price-) follows DEPOSIT. No web
// request is made anywhere in this section.

// A price cell as a number above zero, or null. Reads 4450, '$4,450', ' 4450 ', 'S$4,450'.
// Text that is not one plain amount ('POA', 'contact seller', '4,450 or 5,000') is no price.
function readPrice(value) {
  if (value === null || value === undefined) return null;
  var n;
  if (typeof value === 'number') {
    n = value;
  } else {
    var s = String(value).trim().replace(/^(?:[A-Za-z]{1,3}\s*)?[$€£]\s*/, '');
    if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
    if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
    n = Number(s);
  }
  return isFinite(n) && n > 0 ? n : null;
}

// 4450 -> 4488, 7000 -> 7088, 4490 -> 4488. Up by at most 88, down by at most 11.
function priceTo88(n) {
  return Math.floor(Number(n) / 100) * 100 + 88;
}

// The minimum selling price in force: a whole number above zero, or 0 for none.
function minPrice_(cfg) {
  var n = Number(cfg && cfg.MIN_PRICE);
  return isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// The selling price a row should have: ending in 88 (PRICE_88 ON) and never below MIN_PRICE.
// Under PRICE_88 OFF only the minimum applies.
function wantedPrice(markup, cfg) {
  var p = cfg.PRICE_88 === 'OFF' ? Number(markup) : priceTo88(markup);
  return Math.max(minPrice_(cfg), p);
}

// What one row's prices need. row = { price, markup, half } as raw cell values.
//   ok            nothing to change
//   fix           write markup and half (the selling price ending in 88 and not below
//                 MIN_PRICE, and the deposit of the DEPOSIT rule)
//   no-price      no selling price and no source price: the row is not shown to buyers
//   needs-markup  a source price but no selling price: kept and reported, never invented
//   odd           a selling price below PRICE_MIN: a typing slip, kept and reported
function priceAction(row, cfg) {
  var markup = readPrice(row.markup);
  if (markup === null) {
    return { kind: hasSourcePrice_(row.price) ? 'needs-markup' : 'no-price', markup: null, half: null };
  }
  var half = readPrice(row.half);
  if (markup < cfg.PRICE_MIN) return { kind: 'odd', markup: markup, half: half };
  // PRICE_88 OFF leaves a price as typed, unless it is below the minimum.
  if (cfg.PRICE_88 === 'OFF' && markup >= minPrice_(cfg)) return { kind: 'ok', markup: markup, half: half };
  var want = wantedPrice(markup, cfg);
  var wantHalf = cfg.DEPOSIT === 'ROUND' ? depositFor(want) : want / 2;
  // A price held as text ("7088", "$7,088") is rewritten as the number, so the cell can show
  // the $ format like every other price.
  var typed = typeof row.markup === 'number' && typeof row.half === 'number';
  return { kind: want === markup && half === wantHalf && typed ? 'ok' : 'fix', markup: want, half: wantHalf };
}

// The deposit under DEPOSIT=ROUND (owner, 2026-12-11): half the selling price rounded down to
// a whole hundred. For a price ending in 88 the balance then ends in 88 as well:
// 4488 -> 2200 (balance 2288), 4588 -> 2200 (balance 2388).
function depositFor(price) {
  return Math.floor(Number(price) / 200) * 100;
}

var WRAPPED_DEPOSIT_ = /^=IFERROR\(FLOOR\(\(([\s\S]*)\),100\),""\)$/i;

// A per-row deposit formula made to round down to a hundred, keeping the formula alive:
// '=J2/2' -> '=IFERROR(FLOOR((J2/2),100),"")'. Already wrapped: unchanged.
function wrapDepositFormula(formula) {
  var f = String(formula === null || formula === undefined ? '' : formula).trim();
  if (WRAPPED_DEPOSIT_.test(f)) return f;
  return '=IFERROR(FLOOR((' + f.replace(/^=/, '') + '),100),"")';
}

// ---- number formats ----------------------------------------------------------------------------
//
// A price or a date is a typed number; how it shows is only the cell's number format. These
// say which cells show a bare number. No value is ever changed for a format.

// A number in a price column whose format shows no currency sign gets "$"#,##0.
function needsMoneyFormat(value, format) {
  if (typeof value !== 'number' || !isFinite(value)) return false;
  return !/[$€£¥]/.test(String(format === null || format === undefined ? '' : format));
}

// A Sheets date serial number whose format is not a date format gets yyyy-mm-dd.
function needsDateFormat(value, format) {
  if (typeof value !== 'number' || !isFinite(value) || value < 20000 || value > 80000) return false;
  return !/[dy]/i.test(String(format === null || format === undefined ? '' : format));
}

// ---- intake of new listings from the second workbook -----------------------------------------
//
// rows: [{ id, url, markup, image, cells: { heading: value } }] from the second workbook, in
// sheet order. known: { ids, links, archivedLinks } as sets ({ key: true }) from the listings
// tab and the Archive. Returns { add: [{ id, url, cells }], skipped: [{ id, url, why }] }.
// No web request.
var FRESHNESS_INTAKE_COLUMNS = ['Puppy ID', 'Breed', 'Age', 'Date of Birth', 'Gender', 'Price', 'Image URL', 'Listing URL', 'Website', 'Mark Up Price', '50% Price', 'Notes', 'Button', 'Origin'];

function intakeCandidates(rows, known, cfg) {
  var add = [];
  var skipped = [];
  var seen = {};
  var has = function (set, key) {
    return !!(set && key && Object.prototype.hasOwnProperty.call(set, key));
  };
  for (var i = 0; i < (rows ? rows.length : 0); i++) {
    var r = rows[i];
    var id = String(r.id === null || r.id === undefined ? '' : r.id).trim();
    var url = String(r.url === null || r.url === undefined ? '' : r.url).trim();
    var skip = function (why) {
      skipped.push({ id: id, url: url, why: why });
    };
    if (id ? has(known.ids, id) || has(seen, id) : has(known.links, url)) { skip('known'); continue; }
    if (!url) { skip('no-link'); continue; }
    // A listing page archived as sold or gone does not come back under a new id.
    if (has(known.archivedLinks, url)) { skip('archived'); continue; }
    var markup = readPrice(r.markup);
    if (markup === null || markup < cfg.PRICE_MIN) { skip('no-price'); continue; }
    if (isSoldPicture(r.image, cfg)) { skip('sold-picture'); continue; }
    if (add.length >= cfg.INTAKE_MAX) { skip('over-limit'); continue; }
    if (id) seen[id] = true;
    var price = wantedPrice(markup, cfg);
    var cells = {};
    for (var c = 0; c < FRESHNESS_INTAKE_COLUMNS.length; c++) {
      var v = r.cells ? r.cells[FRESHNESS_INTAKE_COLUMNS[c]] : '';
      cells[FRESHNESS_INTAKE_COLUMNS[c]] = v === null || v === undefined ? '' : v;
    }
    cells['Mark Up Price'] = price;
    cells['50% Price'] = cfg.DEPOSIT === 'ROUND' ? depositFor(price) : price / 2;
    add.push({ id: id, url: url, cells: cells });
  }
  return { add: add, skipped: skipped };
}

// Is there a source price, read generously? 'AUD 2,500' or '2500 each' are not one plain amount,
// but they are a price: such a row must never be archived as having none.
function hasSourcePrice_(value) {
  return readPrice(value) !== null || /[1-9]/.test(String(value === null || value === undefined ? '' : value));
}

// Does the no-price rule apply to a row first seen on firstSeen? seededOn = install day.
function noPriceApplies(firstSeen, seededOn, cfg) {
  if (cfg.NO_PRICE === 'ALL') return true;
  if (cfg.NO_PRICE !== 'NEW') return false;
  var first = parseSheetDate(firstSeen);
  var seeded = parseSheetDate(seededOn);
  return !!(first && seeded && first > seeded);
}

// rows = rows in the tab, priced = rows with a readable selling price. Not one readable price
// among many rows means the price column was renamed, moved or broken: archive nothing.
function pricesUnreadable(rows, priced) {
  return rows > 0 && priced === 0;
}

// The wraps this script puts around a per-row price formula:
//   WRAPPED_88_      1.2.0, ends in 88:           =IFERROR(FLOOR((F2+3500),100)+88,"")
//   WRAPPED_88_MIN_  1.4.0, ends in 88, minimum:  =IFERROR(MAX(4488,FLOOR((F2+3500),100)+88),"")
//   WRAPPED_MIN_     1.4.0 under PRICE_88 OFF:    =IFERROR(MAX(4488,(F2+3500)),"")
var WRAPPED_88_ = /^=IFERROR\(FLOOR\(\(([\s\S]*)\),100\)\+88,""\)$/i;
var WRAPPED_88_MIN_ = /^=IFERROR\(MAX\(\d+,FLOOR\(\(([\s\S]*)\),100\)\+88\),""\)$/i;
var WRAPPED_MIN_ = /^=IFERROR\(MAX\(\d+,\(([\s\S]*)\)\),""\)$/i;

function formulaText_(formula) {
  return String(formula === null || formula === undefined ? '' : formula).trim();
}

// A per-row price formula made to end in 88 and never fall below minPrice, keeping the
// formula alive: '=F2+3500' -> '=IFERROR(MAX(4488,FLOOR((F2+3500),100)+88),"")'. A formula
// this script wrapped before (any form above) is unwrapped first, so it is never wrapped
// twice. minPrice 0 (or left out) gives the 1.2.0 form, '=IFERROR(FLOOR((F2+3500),100)+88,"")'.
function wrapFormula88(formula, minPrice) {
  var inner = formulaText_(formula).replace(/^=/, '');
  for (var i = 0; i < 5; i++) {
    var m = WRAPPED_88_MIN_.exec('=' + inner) || WRAPPED_88_.exec('=' + inner) || WRAPPED_MIN_.exec('=' + inner);
    if (!m) break;
    inner = m[1];
  }
  var body = 'FLOOR((' + inner + '),100)+88';
  var min = minPrice_({ MIN_PRICE: minPrice });
  return '=IFERROR(' + (min ? 'MAX(' + min + ',' + body + ')' : body) + ',"")';
}

// Under PRICE_88 OFF a per-row price formula only gets the minimum:
// '=F2+3500' -> '=IFERROR(MAX(4488,(F2+3500)),"")'. A minimum this script put there before is
// replaced, never stacked. Anything else in the formula (an 88 ending someone typed) is kept.
function wrapFormulaMin(formula, minPrice) {
  var f = formulaText_(formula);
  var min = minPrice_({ MIN_PRICE: minPrice });
  if (!min) return f;
  var m = WRAPPED_MIN_.exec(f);
  var inner = m ? m[1] : f.replace(/^=/, '');
  return '=IFERROR(MAX(' + min + ',(' + inner + ')),"")';
}

// ---- settings typed by the owner ----------------------------------------------------------------

function choiceSetting_(raw, key, allowed, fallback, notes) {
  if (!Object.prototype.hasOwnProperty.call(raw, key)) return fallback;
  var v = String(raw[key] === null || raw[key] === undefined ? '' : raw[key]).trim().toUpperCase();
  if (!v) return fallback;
  if (allowed.indexOf(v) !== -1) return v;
  notes.push(key + ' "' + v + '" is not ' + allowed.slice(0, -1).join(', ') + ' or ' + allowed[allowed.length - 1] + '; using ' + fallback);
  return fallback;
}

function intSetting_(raw, key, min, max, fallback, notes) {
  if (!Object.prototype.hasOwnProperty.call(raw, key)) return fallback;
  var text = String(raw[key] === null || raw[key] === undefined ? '' : raw[key]).trim();
  if (!text) return fallback;
  var n = Number(text);
  if (isNaN(n) || Math.floor(n) !== n || n < min || n > max) {
    notes.push(key + ' "' + text + '" is not a whole number from ' + min + ' to ' + max + '; using ' + fallback);
    return fallback;
  }
  return n;
}

function textSetting_(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

// pairs: [[name, value], ...] from the settings tab. Anything unreadable falls back to the
// built-in value, and an unreadable MODE falls back to DRY-RUN (the one that removes nothing).
function readSettings(pairs, defaults) {
  var cfg = {};
  for (var k in defaults) if (Object.prototype.hasOwnProperty.call(defaults, k)) cfg[k] = defaults[k];
  var raw = {};
  for (var i = 0; i < (pairs ? pairs.length : 0); i++) {
    var name = String(pairs[i][0] === null || pairs[i][0] === undefined ? '' : pairs[i][0]).trim().toUpperCase();
    if (name) raw[name] = pairs[i][1];
  }
  var notes = [];
  var mode = 'DRY-RUN';
  if (Object.prototype.hasOwnProperty.call(raw, 'MODE')) {
    var m = String(raw.MODE).trim().toUpperCase().replace(/[\s_]+/g, '-');
    if (m === 'LIVE' || m === 'OFF' || m === 'DRY-RUN') mode = m;
    else notes.push('MODE "' + String(raw.MODE).trim() + '" is not DRY-RUN, LIVE or OFF; using DRY-RUN');
  }
  cfg.SHELF_DAYS = intSetting_(raw, 'SHELF_DAYS', 7, 90, defaults.SHELF_DAYS, notes);
  cfg.DAILY_BUDGET = intSetting_(raw, 'DAILY_BUDGET', 1, 200, defaults.DAILY_BUDGET, notes);
  if (Object.prototype.hasOwnProperty.call(raw, 'BACKLOG')) {
    var b = String(raw.BACKLOG === null || raw.BACKLOG === undefined ? '' : raw.BACKLOG).trim().toUpperCase();
    if (b === 'STAGGER' || b === 'FULL') cfg.BACKLOG = b;
    else if (b) notes.push('BACKLOG "' + b + '" is not STAGGER or FULL; using ' + defaults.BACKLOG);
  }
  cfg.PRICE_88 = choiceSetting_(raw, 'PRICE_88', ['ON', 'OFF'], defaults.PRICE_88, notes);
  cfg.MIN_PRICE = intSetting_(raw, 'MIN_PRICE', 0, 20000, defaults.MIN_PRICE, notes);
  cfg.NO_PRICE = choiceSetting_(raw, 'NO_PRICE', ['ALL', 'NEW', 'OFF'], defaults.NO_PRICE, notes);
  cfg.DEPOSIT = choiceSetting_(raw, 'DEPOSIT', ['HALF', 'ROUND'], defaults.DEPOSIT, notes);
  cfg.SOLD_PICTURE = choiceSetting_(raw, 'SOLD_PICTURE', ['ON', 'OFF'], defaults.SOLD_PICTURE, notes);
  // A cleared mark is a choice (the rule matches nothing), so it is not replaced by the default.
  if (Object.prototype.hasOwnProperty.call(raw, 'SOLD_PICTURE_MARK')) cfg.SOLD_PICTURE_MARK = textSetting_(raw.SOLD_PICTURE_MARK);
  cfg.SHELF_DAYS_UNCHECKED = intSetting_(raw, 'SHELF_DAYS_UNCHECKED', 3, 90, defaults.SHELF_DAYS_UNCHECKED, notes);
  cfg.INTAKE = choiceSetting_(raw, 'INTAKE', ['OFF', 'PREVIEW', 'ON'], defaults.INTAKE, notes);
  if (Object.prototype.hasOwnProperty.call(raw, 'INTAKE_WORKBOOK')) cfg.INTAKE_WORKBOOK = textSetting_(raw.INTAKE_WORKBOOK);
  if (Object.prototype.hasOwnProperty.call(raw, 'INTAKE_TAB')) cfg.INTAKE_TAB = textSetting_(raw.INTAKE_TAB) || defaults.INTAKE_TAB;
  cfg.INTAKE_MAX = intSetting_(raw, 'INTAKE_MAX', 1, 200, defaults.INTAKE_MAX, notes);
  return { mode: mode, cfg: cfg, notes: notes };
}
