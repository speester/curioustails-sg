// Overseas listing freshness, version 1.4.0.
//
// GENERATED FILE. Do not edit it here: edit scripts/overseas-freshness/gas/*.gs in the
// Curious Tails repo and run "npm run build:overseas-freshness".
//
// To use: in the sheet open Extensions > Apps Script. Leave every file that is already
// there exactly as it is. Add a new script file named "freshness" (+ next to Files, then
// Script), paste this whole file into it, save, choose the function "install" and press Run.
// To update later: replace the whole contents of that "freshness" file only.
// What it does, its settings and how to switch it off: docs/overseas-listing-freshness.md

// ===================================== gas/Main.gs =====================================
// Overseas listing freshness: the part that touches the sheet.
//
// This file shares the sheet's Apps Script project with the owner's other scripts (an onEdit
// date stamp and a lead feed that runs every minute). Rules that keep it a good neighbour,
// each pinned by a test in tests/sheet.test.mjs:
//   - no annotation that limits the project to the current spreadsheet: it would apply to
//     every file, and the lead feed opens a second spreadsheet;
//   - no top-level name the other files use (one project, one set of names);
//   - only its own three triggers are ever deleted;
//   - the document lock, never the script lock the lead feed takes every minute.
//
// Entry points (the triggers and the menu call these by name):
//   install()       one-time set-up. Safe to run again; it never resets your settings.
//   nightly()       the nightly check and clean-up.
//   onCheckEdit(e)  runs when a Check cell is edited.
//   weeklyEmail()   Monday summary, sent to whoever ran install.
//   selfTest()      can this script read the sites it is allowed to check?
//   useThisTab()    menu only: the owner opens the listings tab and points the script at it.
//   tidy()          every hour: selling prices end in 88 with the deposit of the rule in force,
//                   prices and birth dates show as $ and dates, rows with no price, rows with a
//                   sold picture and rows marked Sold or Gone leave. No web request, no shelf
//                   life, no link checks.
//
// Every decision (what is sold, what is gone, what has expired, what a price should be) is
// made in Core.gs.
// This file only reads and writes the sheet, fetches pages politely and sends email.
// It never requests a site on the never-fetch list and never works around a refusal.

var FRESHNESS_VERSION = '1.4.0';
var FRESHNESS_TZ = 'Asia/Singapore';

var TAB = { ARCHIVE: 'Archive', LOG: 'Freshness log', SETTINGS: 'Freshness settings', PREVIEW: 'Freshness preview', STATE: '_freshness_state' };

// The headings this script reads and writes, spelled as the sheet spells its own
// ("Listing URL"). A heading in the sheet is matched loosely: capitals, spaces and
// punctuation are ignored, so "Listing URL", "listing url" and "ListingURL-" (the name the
// site's data feed gives the same column) are all one column. HEAD holds the spelling used
// when the script writes a heading or names one in a message; COL holds the loose form used
// to look a column up in a colMap_.
var HEAD = {
  ID: 'Puppy ID', URL: 'Listing URL', BREED: 'Breed', DOB: 'Date of Birth', AGE: 'Age',
  FIRST: 'First Seen', LAST: 'Last Checked', CHECK: 'Check', ARCHIVED_ON: 'Archived On', REASON: 'Reason',
  PRICE: 'Price', MARKUP: 'Mark Up Price', HALF: '50% Price', IMAGE: 'Image URL'
};
function headKey_(heading) {
  return (heading === null || heading === undefined ? '' : String(heading)).toLowerCase().replace(/[^a-z0-9%]+/g, '');
}
var COL = (function () {
  var keys = {};
  for (var name in HEAD) keys[name] = headKey_(HEAD[name]);
  return keys;
})();
var LOG_HEADERS = ['Date', 'Time', 'Mode', 'Rows', 'Checked', 'Live', 'Sold', 'Gone', 'NotJudged', 'Expired', 'Archived', 'Waiting', 'ReAdded', 'SitesBlocked', 'PriceFixed', 'NoPrice', 'Formatted', 'SoldPicture', 'Added', 'Note'];
var PREVIEW_HEADERS = ['Puppy ID', 'Breed', 'Listing URL', 'Reason', 'Unconfirmed Since', 'Status'];
var STATE_HEADERS = ['Key', 'LastTried', 'Strikes', 'LastVerdict', 'LastBad', 'LastLive', 'OwnerHold'];
var SITE_KEY = '#site ';
var MAX_REDIRECTS = 3;
// Formulas that fill a whole column from one cell. Deleting the row that holds one would
// blank that column for every listing, so such a row is never removed.
// An array literal ("={...}") spills too.
var SPILL_FORMULA_ = /\b(ARRAYFORMULA|QUERY|IMPORTRANGE|IMPORTDATA|IMPORTXML|IMPORTHTML|FILTER|SORT|SORTN|UNIQUE|SEQUENCE|FLATTEN|BYROW|BYCOL|MAP|MAKEARRAY|SCAN|VSTACK|HSTACK|TOCOL|TOROW|CHOOSECOLS|CHOOSEROWS|WRAPROWS|WRAPCOLS|EXPAND|TRANSPOSE|SPLIT|MMULT|ARRAY_CONSTRAIN)\s*\(|^\s*=\s*\{/i;
var SETTING_ROWS = [
  ['MODE', 'DRY-RUN', 'DRY-RUN = report only, remove nothing. LIVE = move dead, sold and expired rows to the Archive tab. OFF = do nothing.'],
  ['SHELF_DAYS', 21, 'Days a listing may stay with nobody confirming it (7 to 90).'],
  ['DAILY_BUDGET', 60, 'Listing links checked per night, longest-unchecked first (1 to 200).'],
  ['BACKLOG', 'STAGGER', 'Rows already here at install: STAGGER = oldest puppies leave first, FULL = every row gets the whole shelf life. Read once, at install.'],
  ['LIVE_TAB_ID', '', 'Set by the script: the tab that holds the listings. To change it, open the right tab and choose Listing freshness > Use this tab for the listings in the menu bar.'],
  ['SEEDED_ON', '', 'Set by the script: the day the rows already here got their first-seen date.'],
  ['PRICE_88', 'ON', 'ON = every selling price (Mark Up Price) ends in 88, for example 4450 becomes 4488, and 50% Price is set by DEPOSIT. OFF = prices are left as typed.'],
  ['MIN_PRICE', 4488, 'No selling price (Mark Up Price) is below this. A listing that would sell for 4,188 sells for 4,488 and 50% Price follows DEPOSIT. 0 = no minimum.'],
  ['NO_PRICE', 'ALL', 'ALL = a row with no selling price is moved to the Archive tab. NEW = only rows added after install. OFF = rows with no price stay.'],
  ['DEPOSIT', 'HALF', 'HALF = 50% Price is exactly half the selling price. ROUND = half rounded down to a whole hundred, so the balance ends in 88: a price of 4,488 gives a deposit of 2,200 and a balance of 2,288. Choose ROUND only once the websites no longer say "50% deposit".'],
  ['SOLD_PICTURE', 'ON', 'ON = a row whose picture is a "found a loving home" picture is moved to the Archive tab. OFF = such rows stay.'],
  ['SOLD_PICTURE_MARK', '/au_puppy_sold/', 'Part of the web address that every "found a loving home" picture has. Clear it to switch the rule off.'],
  ['SHELF_DAYS_UNCHECKED', 7, 'Days a listing may stay with nobody confirming it when no script may open its link (Dogz Online, Gumtree, Pets4Homes): 3 to 90. Pick Live in its Check cell to give it this many days again.'],
  ['RULES_START', '', 'Set by the script: the day the rules new in 1.3.0 (sold pictures, the short shelf life) start to remove rows. Until then they only list them in "Freshness preview".'],
  ['INTAKE', 'OFF', 'OFF = new listings are not collected. PREVIEW = every night, new listings in the workbook named in INTAKE_WORKBOOK are listed in "Freshness preview". ON = they are added to the listings tab (in LIVE mode).'],
  ['INTAKE_WORKBOOK', '', 'The link of the workbook where new listings arrive. That workbook is only read, never changed.'],
  ['INTAKE_TAB', 'AU Puppy Listings', 'The tab of that workbook that holds the new listings.'],
  ['INTAKE_MAX', 40, 'New listings added per night, at most (1 to 200).']
];

// ---- menu ---------------------------------------------------------------------------------------

var USE_TAB_LABEL = 'Use this tab for the listings';
// What a message tells the owner to do when the script is on the wrong tab.
var USE_TAB_HOW = 'open that tab in the sheet and, in the menu bar, choose Listing freshness > ' + USE_TAB_LABEL + ' (reload the sheet first if the menu is not there)';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Listing freshness')
    .addItem('Run the check now', 'nightly')
    .addItem('Email me the summary', 'weeklyEmail')
    .addItem('Test the sites the script may read', 'selfTest')
    .addItem('Install or repair', 'install')
    .addItem(USE_TAB_LABEL, 'useThisTab')
    .addItem('Tidy prices now', 'tidy')
    .addToUi();
}

// ---- small helpers --------------------------------------------------------------------------------

function today_() {
  return Utilities.formatDate(new Date(), FRESHNESS_TZ, 'yyyy-MM-dd');
}

function clock_() {
  return Utilities.formatDate(new Date(), FRESHNESS_TZ, 'HH:mm');
}

function text_(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}

// A date cell as 'YYYY-MM-DD', or '' when blank or unreadable. A real date cell arrives as a
// Date at midnight in the spreadsheet's own time zone, so it is formatted in that zone.
function cellDate_(v, tz) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  return parseSheetDate(v) || '';
}

// A range outside the grid is an error in Sheets, so grow the grid first.
function ensureGrid_(sheet, rows, cols) {
  if (rows > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), rows - sheet.getMaxRows());
  if (cols > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), cols - sheet.getMaxColumns());
}

function writeBlock_(sheet, row, col, values) {
  if (!values.length) return;
  ensureGrid_(sheet, row + values.length - 1, col + values[0].length - 1);
  sheet.getRange(row, col, values.length, values[0].length).setValues(values);
}

function headerRow_(sheet) {
  var n = sheet.getLastColumn();
  if (n < 1) return [];
  return sheet.getRange(1, 1, 1, n).getValues()[0].map(text_);
}

// Column number by loose heading (see headKey_). Of two headings that read the same, the
// left one wins.
function colMap_(headers) {
  var map = {};
  for (var i = 0; i < headers.length; i++) {
    var key = headKey_(headers[i]);
    if (key && !map[key]) map[key] = i + 1;
  }
  return map;
}

function isOurTab_(name) {
  for (var k in TAB) if (TAB[k] === name) return true;
  return false;
}

// The tab with this name, created with its header row when missing.
function tab_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (headers && sheet.getLastRow() === 0) {
    writeBlock_(sheet, 1, 1, [headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Tabs that carry one of this script's names but were not made by it: each of its tabs has
// a heading in row 1 that nothing else would have. An empty tab counts as usable.
function foreignTabs_(ss) {
  var marks = [[TAB.ARCHIVE, HEAD.ARCHIVED_ON], [TAB.LOG, 'NotJudged'], [TAB.SETTINGS, 'Setting'], [TAB.PREVIEW, 'Unconfirmed Since'], [TAB.STATE, 'LastVerdict']];
  var found = [];
  for (var i = 0; i < marks.length; i++) {
    var sheet = ss.getSheetByName(marks[i][0]);
    if (sheet && sheet.getLastRow() > 0 && !colMap_(headerRow_(sheet))[headKey_(marks[i][1])]) found.push(marks[i][0]);
  }
  return found;
}

function mail_(subject, body) {
  var to = Session.getEffectiveUser().getEmail();
  if (!to) {
    console.log('Listing freshness: no email address for the installer, not sent: ' + subject);
    return;
  }
  MailApp.sendEmail(to, subject, body + '\n\n--\nSent by the listing freshness script inside your overseas listings sheet.\nTo switch it off, set MODE to OFF in the "' + TAB.SETTINGS + '" tab.');
}

// The lock that keeps two runs of this script apart. It is the document lock because the
// lead feed in the same project takes the script lock every minute: sharing it would make
// each wait for the other. Apps Script gives no document lock outside a document, so the
// script lock is the fallback.
function runLock_() {
  return LockService.getDocumentLock() || LockService.getScriptLock();
}

// Runs one job under that lock. A failure is written to the log tab, emailed
// (unless quiet) and thrown again so it also shows in the Apps Script execution list.
function guarded_(what, quiet, job) {
  var ss = SpreadsheetApp.getActive();
  var lock = runLock_();
  if (!lock.tryLock(30000)) {
    console.log('Listing freshness: another run is in progress, skipped the ' + what + '.');
    return null;
  }
  try {
    return job(ss);
  } catch (err) {
    var message = String((err && err.message) || err);
    try {
      if (ss.getSheetByName(TAB.LOG)) appendLog_(ss, { Date: today_(), Time: clock_(), Mode: 'ERROR', Note: 'The ' + what + ' failed: ' + message });
    } catch (ignored) {}
    if (!quiet) {
      try {
        mail_('Listing freshness: the ' + what + ' failed', 'The ' + what + ' stopped with this message:\n\n  ' + message + '\n\nIt will try again at the next scheduled time. To see whether any row was moved before it stopped, look for today\'s date in the Archived On column of the "' + TAB.ARCHIVE + '" tab.');
      } catch (ignored2) {}
    }
    throw err;
  } finally {
    lock.releaseLock();
  }
}

// ---- settings -----------------------------------------------------------------------------------------

function loadSettings_(ss) {
  var sheet = ss.getSheetByName(TAB.SETTINGS);
  if (!sheet || sheet.getLastRow() < 1) return null; // not installed
  var pairs = sheet.getRange(1, 1, sheet.getLastRow(), 2).getValues();
  var settings = readSettings(pairs, FRESHNESS_DEFAULTS);
  settings.raw = {};
  for (var i = 0; i < pairs.length; i++) settings.raw[text_(pairs[i][0]).toUpperCase()] = pairs[i][1];
  return settings;
}

function setSetting_(ss, key, value) {
  var sheet = ss.getSheetByName(TAB.SETTINGS);
  var n = sheet.getLastRow();
  var keys = n ? sheet.getRange(1, 1, n, 1).getValues() : [];
  for (var i = 0; i < keys.length; i++) {
    if (text_(keys[i][0]).toUpperCase() === key) {
      sheet.getRange(i + 1, 2).setValue(value);
      return;
    }
  }
  writeBlock_(sheet, n + 1, 1, [[key, value, '']]);
}

// Adds any setting that is not there yet. Never changes a value the owner has set. The
// explanation beside a setting is this script's own text, so an older wording is replaced.
function ensureSettings_(ss) {
  var sheet = tab_(ss, TAB.SETTINGS, ['Setting', 'Value', 'What it means']);
  var n = sheet.getLastRow();
  ensureGrid_(sheet, n, 3);
  var keys = sheet.getRange(1, 1, n, 3).getValues();
  var have = {};
  for (var i = 0; i < keys.length; i++) have[text_(keys[i][0]).toUpperCase()] = i + 1;
  SETTING_ROWS.forEach(function (row) {
    var at = have[row[0]];
    if (at && text_(keys[at - 1][2]) !== row[2]) sheet.getRange(at, 3).setValue(row[2]);
  });
  var missing = SETTING_ROWS.filter(function (row) {
    return !have[row[0]];
  });
  writeBlock_(sheet, n + 1, 1, missing);
  if (!have.MODE) {
    var modes = SpreadsheetApp.newDataValidation().requireValueInList(['DRY-RUN', 'LIVE', 'OFF'], true).setAllowInvalid(true).build();
    sheet.getRange(n + 1, 2).setDataValidation(modes);
  }
}

// ---- the listings tab ---------------------------------------------------------------------------------------

// How many rows of a tab link to one of the overseas sites this script knows: the ones it may
// read and the ones it never requests. Only the text of the link is compared; nothing is fetched.
function overseasRows_(sheet, headers, cfg) {
  var at = colMap_(headers)[COL.URL];
  var last = sheet.getLastRow();
  if (!at || last < 2) return 0;
  var known = cfg.CHECK_HOSTS.concat(cfg.NEVER_FETCH_HOSTS);
  var links = sheet.getRange(2, at, last - 1, 1).getValues();
  var n = 0;
  for (var i = 0; i < links.length; i++) {
    var host = hostOf(text_(links[i][0]));
    if (host && hostListed_(host, known)) n++;
  }
  return n;
}

// Every tab that could be the listings tab (a Listing URL heading in row 1, and not one of
// this script's own tabs), left to right, with its count of overseas listings.
function listingTabs_(ss, cfg) {
  var sheets = ss.getSheets();
  var found = [];
  for (var i = 0; i < sheets.length; i++) {
    if (isOurTab_(sheets[i].getName())) continue;
    var headers = headerRow_(sheets[i]);
    if (!colMap_(headers)[COL.URL]) continue;
    found.push({ sheet: sheets[i], headers: headers, overseas: overseasRows_(sheets[i], headers, cfg) });
  }
  return found;
}

function liveOf_(sheet, headers) {
  return { sheet: sheet, headers: headers, col: colMap_(headers) };
}

function sheetById_(ss, id) {
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) if (String(sheets[i].getSheetId()) === String(id)) return sheets[i];
  return null;
}

// Finds the listings tab. With nothing remembered, it is the tab that holds the most overseas
// listings (the leftmost when equal): a workbook can have a second tab with a Listing URL
// heading, so the heading or the position alone is not enough. Once a tab is chosen its id is
// remembered. If that tab later disappears the script stops: it never moves on to another tab
// by itself, because that tab could be a backup copy.
function findLiveTab_(ss, settings) {
  var wantId = settings && settings.raw ? text_(settings.raw.LIVE_TAB_ID) : '';
  if (wantId) {
    var sheet = sheetById_(ss, wantId);
    if (!sheet || isOurTab_(sheet.getName())) {
      throw new Error('The listings tab chosen at install (LIVE_TAB_ID ' + wantId + ') is no longer in this spreadsheet, so nothing was done. If the listings now live in another tab, ' + USE_TAB_HOW + '.');
    }
    var headers = headerRow_(sheet);
    if (!colMap_(headers)[COL.URL]) {
      throw new Error('The listings tab "' + sheet.getName() + '" no longer has a "' + HEAD.URL + '" heading in row 1. Put the heading back. If the listings now live in another tab, ' + USE_TAB_HOW + '.');
    }
    return liveOf_(sheet, headers);
  }
  var tabs = listingTabs_(ss, settings ? settings.cfg : FRESHNESS_DEFAULTS);
  if (!tabs.length) throw new Error('No tab has a "' + HEAD.URL + '" heading in row 1, so the listings tab cannot be found. Nothing was changed.');
  var best = tabs[0];
  for (var i = 1; i < tabs.length; i++) if (tabs[i].overseas > best.overseas) best = tabs[i];
  return liveOf_(best.sheet, best.headers);
}

// A tab the owner points at must be able to hold the listings. Throws, having changed nothing.
function pickable_(sheet) {
  var name = sheet.getName();
  if (isOurTab_(name)) throw new Error('"' + name + '" is one of this script\'s own tabs. Open the tab that holds the listings and choose "' + USE_TAB_LABEL + '" again. Nothing was changed.');
  var headers = headerRow_(sheet);
  if (!colMap_(headers)[COL.URL]) throw new Error('The tab "' + name + '" has no "' + HEAD.URL + '" heading in row 1, so it cannot be the listings tab. Nothing was changed.');
  return liveOf_(sheet, headers);
}

function archiveHasRows_(ss) {
  var archive = ss.getSheetByName(TAB.ARCHIVE);
  return !!archive && archive.getLastRow() > 1;
}

// True when a tab carries all three of this script's columns.
function hasOwnColumns_(headers) {
  var col = colMap_(headers);
  return !!(col[COL.FIRST] && col[COL.LAST] && col[COL.CHECK]);
}

// Which tab set-up works on, and whether that is a change from the tab remembered.
// picked: the tab the owner chose from the menu, or null.
// Without a pick, a remembered tab is kept, with one exception: a tab that holds no overseas
// listing at all gives way to a tab that holds some, as long as nothing has ever been archived.
// That corrects a wrong first choice (version 1.1.2 took the leftmost tab with a Listing URL
// heading, and landed on a tab of pet shop listings). A remembered tab that holds even one
// overseas listing is never left by the script itself, however full another tab is: the other
// tab could be a backup copy. The install report says what each tab holds, and only the
// owner's own pick from the menu changes the tab then.
function chooseLiveTab_(ss, settings, cfg, picked) {
  var prevId = settings ? text_(settings.raw.LIVE_TAB_ID) : '';
  var out = { live: null, from: null, changed: false, chosen: false, why: '' };
  if (picked) {
    out.live = pickable_(picked);
  } else {
    out.live = findLiveTab_(ss, settings);
    out.chosen = !prevId;
    if (prevId && !archiveHasRows_(ss) && overseasRows_(out.live.sheet, out.live.headers, cfg) === 0) {
      var tabs = listingTabs_(ss, cfg);
      var best = null;
      for (var i = 0; i < tabs.length; i++) if (tabs[i].overseas > 0 && (!best || tabs[i].overseas > best.overseas)) best = tabs[i];
      if (best) {
        out.why = '"' + out.live.sheet.getName() + '" has no row that links to an overseas site this script knows, and "' + best.sheet.getName() + '" has ' + best.overseas;
        out.live = liveOf_(best.sheet, best.headers);
        out.chosen = true;
      }
    }
  }
  var newId = String(out.live.sheet.getSheetId());
  if (settings && newId !== prevId) {
    // With LIVE_TAB_ID cleared by hand the old tab is not known. A tab that already carries the
    // script's columns is the tab it was on, found again: nothing has changed.
    out.changed = prevId ? true : !!text_(settings.raw.SEEDED_ON) && !hasOwnColumns_(out.live.headers);
    if (out.changed && prevId) out.from = sheetById_(ss, prevId);
  }
  return out;
}

function clearBelowHeader_(sheet) {
  if (sheet && sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
}

// Takes First Seen, Last Checked and Check off a tab the script is leaving. It deletes them
// only when they are plainly its own: the last three columns, in the order install adds them,
// holding nothing but dates and an empty Check. A column the tab had before (install adopts a
// column that is already there) sits elsewhere, and a typed mark means someone has used them;
// in both cases all three stay. Returns a sentence for the report.
function removeOwnColumns_(sheet, tz) {
  var name = sheet.getName();
  var own = [HEAD.FIRST, HEAD.LAST, HEAD.CHECK];
  var listed = own[0] + ', ' + own[1] + ' and ' + own[2];
  var byHand = ' Delete them by hand if you do not want them there.';
  var headers = headerRow_(sheet);
  var n = headers.length;
  var col = colMap_(headers);
  if (!col[COL.FIRST] && !col[COL.LAST] && !col[COL.CHECK]) return '';
  if (n < 4 || col[COL.FIRST] !== n - 2 || col[COL.LAST] !== n - 1 || col[COL.CHECK] !== n) {
    return 'The columns ' + listed + ' were left in "' + name + '" because they are not its last three columns, in that order, as this script adds them.' + byHand;
  }
  var last = sheet.getLastRow();
  if (last > 1) {
    var cells = sheet.getRange(2, n - 2, last - 1, 3).getValues();
    for (var i = 0; i < cells.length; i++) {
      for (var j = 0; j < 3; j++) {
        if (text_(cells[i][j]) && (j === 2 || !cellDate_(cells[i][j], tz))) {
          return 'The columns ' + listed + ' were left in "' + name + '" because ' + own[j] + ' in row ' + (i + 2) + ' holds something this script did not write.' + byHand;
        }
      }
    }
  }
  try {
    sheet.deleteColumns(n - 2, 3); // one call: all three go or none does
  } catch (err) {
    return 'The columns ' + listed + ' could not be taken off "' + name + '" (' + String((err && err.message) || err) + ').' + byHand;
  }
  return 'The columns ' + listed + ' were taken off "' + name + '".';
}

// The script moves to another listings tab: it takes its columns off the old tab and forgets
// what it knew about that tab's rows, so the new tab starts like a fresh install. Settings the
// owner typed and rows already in the Archive are kept. Returns a sentence for the report.
function changeTab_(ss, choice, tz) {
  var from = choice.from;
  var note = 'The listings tab was changed' + (from ? ' from "' + from.getName() + '"' : '') + ' to "' + choice.live.sheet.getName() + '"' + (choice.why ? ' because ' + choice.why : '') + '.';
  var cleaned = from
    ? removeOwnColumns_(from, tz)
    : 'The tab the script worked on before is not known. If the columns ' + HEAD.FIRST + ', ' + HEAD.LAST + ' and ' + HEAD.CHECK + ' are still on another tab, delete them there by hand.';
  setSetting_(ss, 'SEEDED_ON', '');
  clearBelowHeader_(ss.getSheetByName(TAB.STATE));
  clearBelowHeader_(ss.getSheetByName(TAB.PREVIEW));
  // An Archive with nothing archived yet is made again, so it takes the new tab's headings
  // and no leftover cell format. (foreignTabs_ has already checked the tab is this script's.)
  var archive = ss.getSheetByName(TAB.ARCHIVE);
  if (archive && archive.getLastRow() <= 1) ss.deleteSheet(archive);
  return note + (cleaned ? ' ' + cleaned : '');
}

// Adds First Seen, Last Checked and Check at the right edge when missing.
function ensureColumns_(live) {
  var sheet = live.sheet;
  var missing = ['FIRST', 'LAST', 'CHECK'].filter(function (name) {
    return !live.col[COL[name]];
  }).map(function (name) {
    return HEAD[name];
  });
  if (missing.length) {
    writeBlock_(sheet, 1, sheet.getLastColumn() + 1, [missing]);
    live.headers = headerRow_(sheet);
    live.col = colMap_(live.headers);
  }
  var rows = sheet.getMaxRows();
  // Dates are kept as plain text so no time zone setting can shift them by a day.
  sheet.getRange(1, live.col[COL.FIRST], rows, 1).setNumberFormat('@');
  sheet.getRange(1, live.col[COL.LAST], rows, 1).setNumberFormat('@');
  if (rows > 1) {
    var marks = SpreadsheetApp.newDataValidation().requireValueInList(['Live', 'Sold', 'Gone'], true).setAllowInvalid(true).build();
    sheet.getRange(2, live.col[COL.CHECK], rows - 1, 1).setDataValidation(marks);
  }
}

// Every data row of the listings tab, as it is right now. Nothing here is written back
// directly: a change is recorded with setCell_ and written by writeChanges_.
function readTab_(live, tz) {
  var sheet = live.sheet;
  var c = live.col;
  var last = sheet.getLastRow();
  var table = { values: [], rows: [], changes: [] };
  if (last < 2) return table;
  table.values = sheet.getRange(2, 1, last - 1, live.headers.length).getValues();
  for (var i = 0; i < table.values.length; i++) {
    var v = table.values[i];
    var cell = function (name) {
      return c[name] ? v[c[name] - 1] : '';
    };
    var url = text_(cell(COL.URL));
    var id = text_(cell(COL.ID));
    if (!url && !id) continue; // a blank line in the middle of the tab
    table.rows.push({
      r: i + 2, id: id, url: url, breed: text_(cell(COL.BREED)),
      firstSeen: cellDate_(cell(COL.FIRST), tz),
      // An unreadable Last Checked keeps its text, so Core can refuse to expire the row on it.
      lastChecked: cellDate_(cell(COL.LAST), tz) || text_(cell(COL.LAST)),
      check: text_(cell(COL.CHECK)),
      dob: cellDate_(cell(COL.DOB), tz), age: text_(cell(COL.AGE)),
      // Raw cells: Core reads them (readPrice), so "$4,450" typed as text still counts.
      price: cell(COL.PRICE), markup: cell(COL.MARKUP), half: cell(COL.HALF),
      image: text_(cell(COL.IMAGE))
    });
  }
  return table;
}

function setCell_(table, row, name, value) {
  table.changes.push({ row: row, name: name, value: value });
}

// One price cell to write. expect = what the cell held when read; formula = value is a formula.
function setPrice_(table, row, name, value, formula, expect) {
  table.changes.push({ row: row, name: name, value: value, cell: true, formula: !!formula, expect: expect });
}

function isSameRow_(live, values, row) {
  var idCol = live.col[COL.ID];
  return !!values && text_(values[live.col[COL.URL] - 1]) === row.url && (!idCol || text_(values[idCol - 1]) === row.id);
}

// Writes the recorded changes. The tab is read again first: if any row is no longer where it
// was read, nothing is written and false comes back (a shifted write would put one puppy's
// date or mark on another). The date columns are written whole, built from that fresh read,
// so a newer edit by someone else is not undone. A Check cell is cleared one cell at a time,
// and only if it still holds what was read.
function writeChanges_(live, table) {
  var changes = table.changes;
  table.changes = [];
  if (!changes.length) return true;
  var sheet = live.sheet;
  var n = table.values.length;
  if (sheet.getLastRow() < n + 1) return false;
  var fresh = sheet.getRange(2, 1, n, live.headers.length).getValues();
  for (var i = 0; i < table.rows.length; i++) {
    if (!isSameRow_(live, fresh[table.rows[i].r - 2], table.rows[i])) return false;
  }
  var columns = {};
  for (var k = 0; k < changes.length; k++) {
    var ch = changes[k];
    var c = live.col[ch.name];
    if (ch.name === COL.CHECK) {
      if (text_(fresh[ch.row.r - 2][c - 1]).toLowerCase() === ch.row.check.toLowerCase()) sheet.getRange(ch.row.r, c).setValue(ch.value);
      continue;
    }
    if (ch.cell) {
      // A price cell is written alone, never as part of a whole column: a column write would
      // turn every formula in it into a number. Skipped when the cell changed since the read.
      if (text_(fresh[ch.row.r - 2][c - 1]) !== text_(ch.expect)) continue;
      var cell = sheet.getRange(ch.row.r, c);
      if (ch.formula) cell.setFormula(ch.value);
      else {
        // In a cell formatted as Plain text a number is stored as text, and would be
        // "corrected" again every hour without ever showing its $. Give it the $ format first.
        if (typeof ch.value === 'number' && String(cell.getNumberFormat()).indexOf('@') !== -1) cell.setNumberFormat(FRESHNESS_MONEY_FORMAT);
        cell.setValue(ch.value);
      }
      continue;
    }
    fresh[ch.row.r - 2][c - 1] = ch.value;
    columns[ch.name] = c;
  }
  for (var name in columns) {
    var col = columns[name];
    sheet.getRange(2, col, fresh.length, 1).setValues(fresh.map(function (v) {
      return [v[col - 1]];
    }));
  }
  return true;
}

// Gives every row without a first-seen date one. seeding = the rows were already in the
// sheet at install, so the oldest puppies get the shortest remaining shelf life.
function stampFirstSeen_(table, today, cfg, seeding, archivedLinks) {
  var result = { stamped: 0, readded: 0 };
  for (var i = 0; i < table.rows.length; i++) {
    var row = table.rows[i];
    if (row.firstSeen) continue;
    row.firstSeen = seeding ? seedFirstSeen(ageWeeksOf(row.dob, row.age, today), today, cfg) : today;
    setCell_(table, row, COL.FIRST, row.firstSeen);
    result.stamped++;
    if (!seeding && archivedLinks && row.url && archivedLinks[row.url]) result.readded++;
  }
  return result;
}

// ---- archive, state, log, preview tabs -------------------------------------------------------------------------

// The Archive tab holds every listings column by name, plus Archived On and Reason.
function ensureArchive_(ss, liveHeaders) {
  var sheet = tab_(ss, TAB.ARCHIVE, null);
  var headers = headerRow_(sheet);
  var have = colMap_(headers);
  var want = liveHeaders.filter(function (h) {
    var key = headKey_(h);
    return key && key !== COL.ARCHIVED_ON && key !== COL.REASON;
  }).concat([HEAD.ARCHIVED_ON, HEAD.REASON]);
  var missing = want.filter(function (h) {
    var key = headKey_(h);
    if (have[key]) return false;
    have[key] = true; // two listings columns that read the same get one archive column
    return true;
  });
  if (missing.length) {
    writeBlock_(sheet, 1, headers.length + 1, [missing]);
    sheet.setFrozenRows(1);
    headers = headers.concat(missing);
    var col = colMap_(headers);
    [COL.FIRST, COL.LAST, COL.ARCHIVED_ON].forEach(function (name) {
      if (col[name]) sheet.getRange(1, col[name], sheet.getMaxRows(), 1).setNumberFormat('@');
    });
  }
  return { sheet: sheet, headers: headers, col: colMap_(headers) };
}

function readArchive_(ss, tz) {
  var sheet = ss.getSheetByName(TAB.ARCHIVE);
  var out = [];
  if (!sheet || sheet.getLastRow() < 2) return out;
  var headers = headerRow_(sheet);
  var c = colMap_(headers);
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  for (var i = 0; i < values.length; i++) {
    var v = values[i];
    var get = function (name) {
      return c[name] ? v[c[name] - 1] : '';
    };
    out.push({ id: text_(get(COL.ID)), url: text_(get(COL.URL)), on: cellDate_(get(COL.ARCHIVED_ON), tz), reason: text_(get(COL.REASON)) });
  }
  return out;
}

// Column numbers filled by one formula, in the header row or any row (see SPILL_FORMULA_).
function spillColumns_(live) {
  var found = {};
  var last = Math.max(1, live.sheet.getLastRow());
  var formulas = live.sheet.getRange(1, 1, last, live.headers.length).getFormulas();
  for (var i = 0; i < formulas.length; i++) {
    for (var j = 0; j < formulas[i].length; j++) {
      if (formulas[i][j] && SPILL_FORMULA_.test(formulas[i][j])) found[j + 1] = true;
    }
  }
  return found;
}

// Sheet row numbers that hold a column-filling formula (see SPILL_FORMULA_).
function spillRows_(live) {
  var found = {};
  var last = live.sheet.getLastRow();
  if (last < 2) return found;
  var formulas = live.sheet.getRange(2, 1, last - 1, live.headers.length).getFormulas();
  for (var i = 0; i < formulas.length; i++) {
    for (var j = 0; j < formulas[i].length; j++) {
      if (formulas[i][j] && SPILL_FORMULA_.test(formulas[i][j])) {
        found[i + 2] = true;
        break;
      }
    }
  }
  return found;
}

// Moves rows to the Archive tab: copies them there, then deletes them from the listings tab.
// items = [{ row, reason }]. deadline = clock time (ms) after which no more is deleted; 0 = none.
//
// A row is deleted only if, in the call just before the delete, it is still the row that was
// copied (same Puppy ID and Listing URL at the same place). The script lock does not stop a
// person or another tool from inserting, deleting or sorting rows meanwhile, and deleting by
// a stale row number would remove the wrong puppy with no copy. On the first mismatch the
// script stops, and the copies of rows it did not delete are taken back out of Archive.
//
// Returns { moved, protectedRows, changed, timedOut, left }: rows moved; rows never touched
// because they hold a column-filling formula; whether the tab changed under us; whether the
// deadline cut the work short; and the items still in the listings tab.
function archiveRows_(ss, live, items, today, deadline) {
  var result = { moved: 0, protectedRows: 0, changed: false, timedOut: false, left: [] };
  if (!items.length) return result;
  var sheet = live.sheet;
  var width = live.headers.length;
  var spill = spillRows_(live);
  var todo = items.filter(function (item) {
    if (!spill[item.row.r]) return true;
    result.protectedRows++;
    return false;
  });
  if (!todo.length) return result;
  todo.sort(function (a, b) {
    return b.row.r - a.row.r; // bottom-up: deleting a row never moves the rows still to go
  });

  // 1. Copy, in the order the rows will be deleted.
  var last = sheet.getLastRow();
  var fresh = last >= 2 ? sheet.getRange(2, 1, last - 1, width).getValues() : [];
  for (var k = 0; k < todo.length; k++) {
    if (!isSameRow_(live, fresh[todo[k].row.r - 2], todo[k].row)) {
      result.changed = true;
      result.left = todo;
      return result;
    }
  }
  var archive = ensureArchive_(ss, live.headers);
  var lines = todo.map(function (item) {
    var from = fresh[item.row.r - 2];
    var line = archive.headers.map(function () {
      return '';
    });
    for (var j = 0; j < live.headers.length; j++) {
      var key = headKey_(live.headers[j]);
      var at = archive.col[key];
      if (key && at && live.col[key] === j + 1) line[at - 1] = from[j];
    }
    line[archive.col[COL.ARCHIVED_ON] - 1] = today;
    line[archive.col[COL.REASON] - 1] = item.reason;
    return line;
  });
  var firstLine = archive.sheet.getLastRow() + 1;
  writeBlock_(archive.sheet, firstLine, 1, lines);

  // 2. Delete, one run of neighbouring rows at a time.
  // Sheets refuses to delete every row under the header, so keep one spare row in the grid.
  var spare = sheet.getMaxRows() - todo.length;
  if (spare < 2) sheet.insertRowsAfter(sheet.getMaxRows(), 2 - spare);
  var i = 0;
  while (i < todo.length) {
    var j2 = i;
    while (j2 + 1 < todo.length && todo[j2 + 1].row.r === todo[j2].row.r - 1) j2++;
    var start = todo[j2].row.r;
    var count = j2 - i + 1;
    if (deadline && Date.now() > deadline) {
      result.timedOut = true;
      break;
    }
    var now = sheet.getLastRow() >= start + count - 1 ? sheet.getRange(start, 1, count, width).getValues() : null;
    var unmoved = !!now;
    for (var g = i; unmoved && g <= j2; g++) unmoved = isSameRow_(live, now[todo[g].row.r - start], todo[g].row);
    if (!unmoved) {
      result.changed = true;
      break;
    }
    sheet.deleteRows(start, count);
    result.moved += count;
    i = j2 + 1;
  }

  // 3. Rows copied but not deleted are still listed: take their copies back out of Archive.
  if (i < todo.length) {
    result.left = todo.slice(i);
    archive.sheet.getRange(firstLine + i, 1, todo.length - i, archive.headers.length).clearContent();
  }
  return result;
}

// Per-link and per-site memory between runs, kept in a hidden tab.
function loadState_(ss, tz) {
  var state = { links: {}, sites: {} };
  var sheet = ss.getSheetByName(TAB.STATE);
  if (!sheet || sheet.getLastRow() < 2) return state;
  ensureGrid_(sheet, 2, STATE_HEADERS.length);
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, STATE_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    var key = text_(values[i][0]);
    if (!key) continue;
    var entry = {
      lastTried: cellDate_(values[i][1], tz) || null, strikes: Number(values[i][2]) || 0,
      lastVerdict: text_(values[i][3]) || null, lastBad: text_(values[i][4]) || null,
      lastLive: cellDate_(values[i][5], tz) || null, ownerHold: cellDate_(values[i][6], tz) || null
    };
    if (key.indexOf(SITE_KEY) === 0) state.sites[key.slice(SITE_KEY.length)] = entry;
    else state.links[key] = entry;
  }
  return state;
}

function saveState_(ss, state, linksInTab) {
  var sheet = tab_(ss, TAB.STATE, STATE_HEADERS);
  var line = function (key, s) {
    return [key, s.lastTried || '', s.strikes || 0, s.lastVerdict || '', s.lastBad || '', s.lastLive || '', s.ownerHold || ''];
  };
  var out = [STATE_HEADERS];
  for (var site in state.sites) out.push(line(SITE_KEY + site, state.sites[site]));
  for (var url in state.links) if (linksInTab[url]) out.push(line(url, state.links[url])); // forget links that left the tab
  var last = sheet.getLastRow();
  ensureGrid_(sheet, Math.max(last, out.length), STATE_HEADERS.length);
  if (last > 0) sheet.getRange(1, 1, last, STATE_HEADERS.length).clearContent();
  [2, 6, 7].forEach(function (col) {
    sheet.getRange(1, col, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
  writeBlock_(sheet, 1, 1, out);
}

// Writes one line under the headings the tab has. A log made by an older version gains the
// newer headings at its right end, so its old columns keep their meaning.
function appendLog_(ss, line) {
  var sheet = tab_(ss, TAB.LOG, LOG_HEADERS);
  var headers = headerRow_(sheet);
  var missing = LOG_HEADERS.filter(function (h) {
    return headers.indexOf(h) === -1;
  });
  if (missing.length) {
    writeBlock_(sheet, 1, headers.length + 1, [missing]);
    headers = headers.concat(missing);
  }
  writeBlock_(sheet, sheet.getLastRow() + 1, 1, [headers.map(function (h) {
    return line[h] === undefined ? '' : line[h];
  })]);
}

// Every line of the log tab, as { heading: value }.
function readLog_(ss) {
  var sheet = ss.getSheetByName(TAB.LOG);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var headers = headerRow_(sheet);
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues().map(function (v) {
    var line = {};
    for (var i = 0; i < headers.length; i++) line[headers[i]] = v[i];
    return line;
  });
}

// Has the nightly check ever run here? (Install and error lines do not count.)
function hadRun_(ss) {
  var sheet = ss.getSheetByName(TAB.LOG);
  if (!sheet || sheet.getLastRow() < 2) return false;
  var modes = sheet.getRange(2, LOG_HEADERS.indexOf('Mode') + 1, sheet.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < modes.length; i++) if (modes[i][0] === 'DRY-RUN' || modes[i][0] === 'LIVE') return true;
  return false;
}

// The rows that are due to leave but have not left: all of them in a dry run, or the ones
// held back when live. Rewritten on every run.
// priceLines: in a dry run, the first rows whose price would change ([{ row, from, to }]).
// extra: other lines with their own status ([{ row, reason, base, status }]): rows the rules
// new in 1.3.0 will remove from RULES_START, and new listings the intake would add.
function writePreview_(ss, waiting, mode, priceLines, extra) {
  var sheet = tab_(ss, TAB.PREVIEW, PREVIEW_HEADERS);
  var last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, PREVIEW_HEADERS.length).clearContent();
  var status = mode === 'LIVE' ? 'waiting its turn' : 'would be archived (dry run)';
  var lines = waiting.map(function (w) {
    return [w.row.id, w.row.breed, w.row.url, w.reason, w.base || '', status];
  });
  (extra || []).forEach(function (w) {
    lines.push([w.row.id, w.row.breed, w.row.url, w.reason, w.base || '', w.status]);
  });
  (priceLines || []).forEach(function (p) {
    lines.push([p.row.id, p.row.breed, p.row.url, 'price ' + p.from + ' -> ' + p.to, '', 'price would change (dry run)']);
  });
  writeBlock_(sheet, 2, 1, lines);
}

// ---- prices -----------------------------------------------------------------------------------------------------------------
//
// The rules live in Core.gs (priceAction). This part only finds out how a price column is
// filled and records the writes. It makes no web request.

// How one price column is filled: 'values' (typed numbers), 'row-formulas' (a formula in some
// rows), 'array-formula' (one formula fills the column, in the header or a row) or 'missing'.
// formulas[i] is the formula of sheet row i + 1, '' for a typed value.
function priceColumn_(live, key) {
  var at = live.col[key];
  if (!at) return { kind: 'missing', formulas: [] };
  var last = Math.max(1, live.sheet.getLastRow());
  var formulas = live.sheet.getRange(1, at, last, 1).getFormulas().map(function (r) {
    return r[0] || '';
  });
  var kind = 'values';
  for (var i = 0; i < formulas.length; i++) {
    if (!formulas[i]) continue;
    if (SPILL_FORMULA_.test(formulas[i])) return { kind: 'array-formula', formulas: formulas };
    kind = 'row-formulas';
  }
  return { kind: kind, formulas: formulas };
}

var PRICE_KIND_WORDS_ = {
  'values': 'typed values',
  'row-formulas': 'a formula in each row (the script wraps it so the price ends in 88 and is not below MIN_PRICE)',
  'array-formula': 'one formula fills the column (the script cannot change it: see the runbook)',
  'missing': 'no such heading found (no price is checked or changed)'
};

// What the prices a column-wide formula holds back are: not ending in 88, below the minimum.
function heldWords_(cfg) {
  var min = Number(cfg.MIN_PRICE) > 0 ? 'below the minimum of ' + cfg.MIN_PRICE : '';
  if (cfg.PRICE_88 === 'OFF') return min;
  return 'not ending in 88' + (min ? ' or ' + min : '');
}

// MIN_PRICE as the reports print it.
function minPriceWords_(cfg) {
  return 'MIN_PRICE ' + cfg.MIN_PRICE + (Number(cfg.MIN_PRICE) > 0 ? ' (no selling price below ' + cfg.MIN_PRICE + ')' : ' (no minimum)');
}

// What every row's prices need, and the price writes when write is true (LIVE only).
// Returns { kind, fixed, priced, noPrice, needsMarkup, odd, changed, notes }:
//   fixed    rows whose price was (or, without write, would be) corrected
//   priced   rows with a readable selling price (none at all means a broken column)
//   changed  [{ row, from, to }] for the preview
function pricePass_(live, table, cfg, write) {
  var markupCol = priceColumn_(live, COL.MARKUP);
  var halfCol = priceColumn_(live, COL.HALF);
  var out = { kind: markupCol.kind, fixed: 0, priced: 0, noPrice: [], needsMarkup: [], odd: [], changed: [], notes: [], sourceMissing: !live.col[COL.PRICE] };
  var canMarkup = markupCol.kind === 'values' || markupCol.kind === 'row-formulas';
  var canHalf = halfCol.kind === 'values' || halfCol.kind === 'row-formulas';
  var round = cfg.DEPOSIT === 'ROUND';
  var held = 0;
  var heldHalf = 0;
  var badHalfFormula = 0;
  for (var i = 0; i < table.rows.length; i++) {
    var row = table.rows[i];
    var act = priceAction({ price: row.price, markup: row.markup, half: row.half }, cfg);
    if (act.kind === 'no-price') {
      out.noPrice.push(row);
      continue;
    }
    if (act.kind === 'needs-markup') {
      out.needsMarkup.push(row);
      continue;
    }
    out.priced++;
    if (act.kind === 'odd') out.odd.push(row);
    if (act.kind !== 'fix') continue;
    if (!canMarkup) {
      held++;
      continue;
    }
    var did = false;
    var markupFormula = markupCol.formulas[row.r - 1] || '';
    if (markupFormula) {
      var wrapped = cfg.PRICE_88 === 'OFF' ? wrapFormulaMin(markupFormula, cfg.MIN_PRICE) : wrapFormula88(markupFormula, cfg.MIN_PRICE);
      if (wrapped !== markupFormula) {
        did = true;
        if (write) setPrice_(table, row, COL.MARKUP, wrapped, true, row.markup);
      }
    } else if (readPrice(row.markup) !== act.markup || typeof row.markup !== 'number') {
      // A price held as text is written back as the number, so it can show the $ format.
      did = true;
      if (write) setPrice_(table, row, COL.MARKUP, act.markup, false, row.markup);
    }
    var halfFormula = canHalf ? halfCol.formulas[row.r - 1] || '' : '';
    if (halfFormula) {
      // A deposit that is a formula follows the price by itself. Under DEPOSIT=ROUND it is
      // wrapped to round down to a hundred, never overwritten.
      if (round) {
        var wrappedHalf = wrapDepositFormula(halfFormula);
        if (wrappedHalf !== halfFormula) {
          did = true;
          if (write) setPrice_(table, row, COL.HALF, wrappedHalf, true, row.half);
        } else if (typeof row.half === 'number' && row.half !== act.half) {
          // Wrapped already, yet it gives another deposit (it rounds some other way first).
          badHalfFormula++;
        }
      }
    } else if (canHalf && (readPrice(row.half) !== act.half || typeof row.half !== 'number')) {
      did = true;
      if (write) setPrice_(table, row, COL.HALF, act.half, false, row.half);
    } else if (!canHalf && readPrice(row.half) !== act.half) {
      heldHalf++;
    }
    if (did) {
      out.fixed++;
      out.changed.push({ row: row, from: readPrice(row.markup), to: act.markup });
    }
  }
  if (held) out.notes.push(HEAD.MARKUP + ' is filled by one formula, so ' + held + ' price(s) ' + heldWords_(cfg) + ' were left as they are; change that formula as the runbook shows');
  if (heldHalf && round && halfCol.kind === 'array-formula') out.notes.push(HEAD.HALF + ' is filled by one formula, so ' + heldHalf + ' deposit(s) were left as they are; change that formula as the runbook shows (section "The deposit")');
  if (badHalfFormula) out.notes.push(badHalfFormula + ' deposit formula(s) give a deposit that is not half the price rounded down to a whole hundred; the script cannot fix such a formula, so check it (runbook section "The deposit")');
  if (heldHalf && round && halfCol.kind === 'missing') out.notes.push('no "' + HEAD.HALF + '" heading was found, so no deposit was set');
  if (markupCol.kind === 'missing') out.notes.push('no "' + HEAD.MARKUP + '" heading was found, so no price was checked');
  if (out.sourceMissing) out.notes.push('no "' + HEAD.PRICE + '" heading was found, so no row was removed for having no price');
  return out;
}

// The rows the no-price rule takes out, or null when no price is readable at all (a renamed or
// broken price column must never empty the sheet). seededOn = install day ('YYYY-MM-DD').
function noPriceRows_(prices, rowCount, seededOn, cfg) {
  if (pricesUnreadable(rowCount, prices.priced)) return null;
  var out = {};
  // Without the source-price column a row waiting for its selling price looks price-less.
  if (prices.sourceMissing) return out;
  for (var i = 0; i < prices.noPrice.length; i++) {
    var row = prices.noPrice[i];
    if (noPriceApplies(row.firstSeen, seededOn, cfg)) out[row.r] = true;
  }
  return out;
}

// ---- number formats ---------------------------------------------------------------------------------------------------------
//
// Every price is a typed number; the $ in front is only the cell's number format, and rows
// written with no format show 7088 instead of $7,088 (on every site that prints the sheet's
// text). The same goes for a birth date shown as 46279. This pass gives such cells the right
// format. It never changes a value and makes no web request.

var FRESHNESS_MONEY_FORMAT = '"$"#,##0';
var FRESHNESS_DATE_FORMAT = 'yyyy-mm-dd';

// Returns { prices, dates, notes }: cells given (or, without write, needing) a format. It runs
// last, after rows were archived, so a failure here (a protected column) becomes a note: it
// must never cost the run its log line or its emails.
function formatPass_(live, write) {
  try {
    return formatCells_(live, write);
  } catch (err) {
    return { prices: 0, dates: 0, notes: ['number formats could not be set (' + String((err && err.message) || err) + ')'] };
  }
}

// colLetter_(1) = 'A', colLetter_(28) = 'AB'.
function colLetter_(n) {
  var s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function formatCells_(live, write) {
  var out = { prices: 0, dates: 0, notes: [] };
  var last = live.sheet.getLastRow();
  if (last < 2) return out;
  var jobs = [
    [COL.PRICE, needsMoneyFormat, FRESHNESS_MONEY_FORMAT, 'prices'],
    [COL.MARKUP, needsMoneyFormat, FRESHNESS_MONEY_FORMAT, 'prices'],
    [COL.HALF, needsMoneyFormat, FRESHNESS_MONEY_FORMAT, 'prices'],
    [COL.DOB, needsDateFormat, FRESHNESS_DATE_FORMAT, 'dates']
  ];
  for (var j = 0; j < jobs.length; j++) {
    var at = live.col[jobs[j][0]];
    if (!at) {
      if (jobs[j][0] === COL.HALF || jobs[j][0] === COL.DOB) out.notes.push('no "' + (jobs[j][0] === COL.HALF ? HEAD.HALF : HEAD.DOB) + '" heading was found, so that column was not formatted');
      continue;
    }
    // Values and formats are read, then only the cells that need a format get one (one call
    // for the column): every other cell keeps its own format, "Automatic" included.
    var range = live.sheet.getRange(2, at, last - 1, 1);
    var values = range.getValues();
    var formats = range.getNumberFormats();
    var cells = [];
    for (var i = 0; i < values.length; i++) {
      if (jobs[j][1](values[i][0], formats[i][0])) cells.push(colLetter_(at) + (i + 2));
    }
    out[jobs[j][3]] += cells.length;
    if (write && cells.length) live.sheet.getRangeList(cells).setNumberFormat(jobs[j][2]);
  }
  return out;
}

function unreadableAlarm_(rows) {
  return {
    subject: 'Listing freshness: no row has a readable price',
    body: 'None of the ' + rows + ' rows in the listings tab has a selling price the script can read in the "' + HEAD.MARKUP + '" column. That looks like a renamed, moved or broken column, not like ' + rows + ' listings without a price, so no row was removed for having no price.\n\n'
      + 'Check that row 1 still says "' + HEAD.MARKUP + '" above the selling prices. Once a price can be read again, everything goes back to normal by itself.'
  };
}

// ---- fetching, politely ---------------------------------------------------------------------------------------------

function headerValue_(headers, name) {
  for (var key in headers) if (String(key).toLowerCase() === name) return headers[key];
  return '';
}

// One GET. Redirects are not followed here and nothing is thrown: no answer is status 0.
// No headers are set, so the request carries Apps Script's own user agent.
function httpGet_(url) {
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false });
    return { status: res.getResponseCode(), body: res.getContentText() || '', location: String(headerValue_(res.getHeaders() || {}, 'location') || '') };
  } catch (err) {
    return { status: 0, body: '', location: '' };
  }
}

function newVisit_(cfg, startedAt) {
  return { cfg: cfg, hosts: {}, origins: {}, started: startedAt };
}

// What one run knows about one site, whatever address it is reached by (www or not, http or
// https): when we last asked it anything, whether it refused us, how it has been answering.
// The spacing rule and "a refusal ends the visit" are per site, so they live here.
function hostInfo_(visit, url) {
  var name = hostOf(url);
  if (!visit.hosts[name]) visit.hosts[name] = { host: name, lastAt: 0, blocked: false, stopped: false, answered: false, errors: 0, robotsUnreadable: false };
  return visit.hosts[name];
}

// robots.txt belongs to one exact address (scheme and host), so it is kept per address.
function originInfo_(visit, url) {
  var p = splitUrl_(url);
  var key = p.scheme + '://' + p.authority;
  if (!visit.origins[key]) visit.origins[key] = { origin: key, robots: '', robotsState: 'unread' };
  return visit.origins[key];
}

function politeGet_(visit, host, url) {
  if (host.lastAt) {
    var wait = host.lastAt + visit.cfg.SPACING_MS - Date.now();
    if (wait > 0) Utilities.sleep(wait);
  }
  var res = httpGet_(url);
  host.lastAt = Date.now();
  return res;
}

// Reads robots.txt once per address per run: 'ok', 'blocked' (the site refused) or 'unreadable'.
function loadRobots_(visit, origin, host) {
  var url = origin.origin + '/robots.txt';
  origin.robotsState = 'unreadable';
  for (var hop = 0; hop < 3; hop++) {
    var res = politeGet_(visit, host, url);
    if (res.status >= 300 && res.status < 400) {
      var next = resolveUrl(url, res.location);
      if (!next || hostOf(next) !== host.host) break; // robots.txt moved to another site: do not follow
      url = next;
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      origin.robotsState = 'blocked';
      host.blocked = true;
    } else if (res.status >= 200 && res.status < 300) {
      origin.robots = res.body;
      origin.robotsState = 'ok';
      host.answered = true;
    } else if (res.status >= 400 && res.status < 500) {
      origin.robots = ''; // no robots.txt: nothing is disallowed
      origin.robotsState = 'ok';
      host.answered = true;
    }
    break; // 5xx or no answer stays 'unreadable': the site is skipped tonight
  }
  if (origin.robotsState === 'unreadable') host.robotsUnreadable = true;
}

// Checks one listing link. verdict is one of judgeFetch's, or 'skipped' when no request for a
// listing page was allowed (robots.txt says no, or the site is being left alone tonight).
function checkListing_(visit, url) {
  var current = url;
  var status = 0;
  for (var hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // A redirect may only be followed to a site this script is allowed to check.
    if (classifyUrl(current, visit.cfg) !== 'check') return { verdict: 'error', status: status };
    var host = hostInfo_(visit, current);
    if (host.blocked || host.stopped) return { verdict: hop ? 'error' : 'skipped', status: status };
    if (hop && Date.now() - visit.started > visit.cfg.RUN_SECONDS * 1000) return { verdict: 'error', status: status };
    var origin = originInfo_(visit, current);
    if (origin.robotsState === 'unread') {
      loadRobots_(visit, origin, host);
      if (host.blocked) return { verdict: 'blocked', status: 403 };
    }
    if (origin.robotsState !== 'ok') return { verdict: 'skipped', status: status };
    var p = splitUrl_(current);
    if (!robotsAllows(origin.robots, p.path + p.query)) return { verdict: 'skipped', status: status };
    var res = politeGet_(visit, host, current);
    status = res.status;
    if (status >= 300 && status < 400) {
      var next = resolveUrl(current, res.location);
      if (!next) return { verdict: 'error', status: status };
      current = next;
      continue;
    }
    var verdict = judgeFetch(hostOf(url), { status: status, requestedUrl: url, finalUrl: current, title: extractTitle(res.body) });
    if (verdict === 'blocked') {
      host.blocked = true; // stop this site for the run: no retry, no workaround
    } else if (status === 0 || status >= 500) {
      host.errors++; // a site in trouble is not hammered with the rest of the batch
      if (host.errors >= visit.cfg.HOST_ERROR_LIMIT) host.stopped = true;
    } else {
      host.errors = 0;
      host.answered = true;
    }
    return { verdict: verdict, status: status };
  }
  return { verdict: 'error', status: status }; // too many redirects
}

// ---- the nightly run ---------------------------------------------------------------------------------------------------

function nightly() {
  return guarded_('nightly check', false, runNightly_);
}

function runNightly_(ss) {
  var startedAt = Date.now();
  var settings = loadSettings_(ss);
  if (!settings) {
    console.log('Listing freshness is not installed in this spreadsheet yet. Run install first.');
    return null;
  }
  var today = today_();
  if (settings.mode === 'OFF') {
    var off = { Date: today, Time: clock_(), Mode: 'OFF', Note: 'MODE is OFF in "' + TAB.SETTINGS + '": nothing was done' };
    appendLog_(ss, off);
    return off;
  }
  var tz = ss.getSpreadsheetTimeZone() || FRESHNESS_TZ;
  var live = findLiveTab_(ss, settings);
  if (!live.col[COL.FIRST] || !live.col[COL.LAST] || !live.col[COL.CHECK]) ensureColumns_(live);
  var firstRun = !hadRun_(ss);

  // Slow part first: look at the listing pages. Then read the tab afresh and act on it in one
  // quick pass, so an edit made while pages were loading is never overwritten.
  var looked = lookAtListings_(ss, live, tz, settings.cfg, today, startedAt);
  var done = decideAndApply_(ss, live, tz, settings, today, looked.state, startedAt + settings.cfg.HARD_STOP_SECONDS * 1000);

  var line = {
    Date: today, Time: clock_(), Mode: settings.mode, Rows: done.rows,
    Checked: looked.counts.checked, Live: looked.counts.live, Sold: looked.counts.sold, Gone: looked.counts.gone, NotJudged: looked.counts.notJudged,
    Expired: done.expired, Archived: done.archived, Waiting: done.waiting.length, ReAdded: done.readded,
    SitesBlocked: looked.blocked.join(', '), PriceFixed: done.priceFixed, NoPrice: done.noPrice,
    Formatted: done.formatted, SoldPicture: done.soldPicture, Added: done.added,
    Note: settings.notes.concat(looked.notes, done.notes).join('; ')
  };
  appendLog_(ss, line);

  var mails = looked.alerts.concat(done.alarms);
  for (var i = 0; i < mails.length; i++) mail_(mails[i].subject, mails[i].body);
  if (firstRun) mail_("Listing freshness: first night's result", firstNightBody_(settings, line, done));
  return line;
}

// Part 1 of the run: check tonight's batch of links and update the per-link memory.
function lookAtListings_(ss, live, tz, cfg, today, startedAt) {
  var state = loadState_(ss, tz);
  var table = readTab_(live, tz);
  var linksInTab = {};
  var due = {};
  for (var i = 0; i < table.rows.length; i++) {
    var url = table.rows[i].url;
    if (!url) continue;
    linksInTab[url] = true;
    if (classifyUrl(url, cfg) === 'check') due[url] = { lastTried: state.links[url] ? state.links[url].lastTried : null };
  }
  var batch = pickBatch(due, today, cfg);
  var visit = newVisit_(cfg, startedAt);
  var out = { state: state, counts: { checked: 0, live: 0, sold: 0, gone: 0, notJudged: 0 }, blocked: [], notes: [], alerts: [] };
  var verdicts = {};
  for (var b = 0; b < batch.length; b++) {
    if (Date.now() - visit.started > cfg.RUN_SECONDS * 1000) {
      out.notes.push('time ran out after ' + out.counts.checked + ' links; the rest go first tomorrow');
      break;
    }
    var got = checkListing_(visit, batch[b]);
    if (got.verdict === 'skipped') {
      out.counts.notJudged++;
      continue;
    }
    verdicts[batch[b]] = got.verdict;
    out.counts.checked++;
  }

  // Site trouble: when most of the links that were live at their last clear answer are gone
  // tonight, believe none of it. Those links keep their memory untouched and fall back on
  // the shelf life.
  var wereLive = {};
  for (var u in verdicts) {
    if (wasLive(state.links[u])) {
      var h = hostOf(u);
      (wereLive[h] = wereLive[h] || []).push(verdicts[u]);
    }
  }
  var down = {};
  for (var host in wereLive) if (hostLooksDown(wereLive[host], cfg)) down[host] = true;

  for (var link in verdicts) {
    var verdict = verdicts[link];
    if (down[hostOf(link)] && (verdict === 'gone' || verdict === 'sold')) {
      out.counts.notJudged++;
      continue;
    }
    state.links[link] = nextUrlState(state.links[link], verdict, today, cfg);
    if (verdict === 'live' || verdict === 'sold' || verdict === 'gone') out.counts[verdict]++;
    else out.counts.notJudged++;
  }

  // Per-site memory: how many nights in a row a site refused us or looked down.
  for (var name in visit.hosts) {
    var s = visit.hosts[name];
    var mark = s.blocked ? 'blocked' : down[name] ? 'down' : s.stopped ? 'failing' : s.answered ? 'ok' : s.robotsUnreadable ? 'unreadable' : '';
    if (mark === 'blocked') out.blocked.push(name);
    if (mark === 'down') out.notes.push(name + ' looks down: most links that were live are gone tonight, so no strikes were recorded');
    if (mark === 'failing') out.notes.push(name + ' gave no usable answer ' + cfg.HOST_ERROR_LIMIT + ' times in a row and was left alone for the rest of the run');
    if (mark === 'unreadable') out.notes.push(name + ': robots.txt could not be read, site skipped tonight');
    if (mark !== 'blocked' && mark !== 'down' && mark !== 'ok') continue;
    var before = state.sites[name] || { lastTried: null, strikes: 0, lastVerdict: null, lastBad: null };
    var bad = mark !== 'ok';
    var strikes = !bad ? 0 : before.lastTried === today && before.strikes ? before.strikes : before.strikes + 1;
    if (bad && strikes === 3 && before.strikes !== 3) {
      out.alerts.push(mark === 'blocked'
        ? { subject: 'Listing freshness: ' + name + ' has refused the check 3 nights running', body: name + ' has turned the script away three nights in a row. The script does not work around a refusal.\n\nListings from ' + name + ' now stay up only for the shelf life (' + cfg.SHELF_DAYS + ' days) unless you confirm them with Live in the Check column. (Listings on sites no script may open stay ' + cfg.SHELF_DAYS_UNCHECKED + ' days.)' }
        : { subject: 'Listing freshness: ' + name + ' looks down, 3 nights running', body: 'For three nights in a row most listing pages on ' + name + ' that used to be live answered "not found". That looks like trouble at the site, or a change to its web addresses, more than like sales, so the script has archived nothing because of it.\n\nPlease open one or two of those listings by hand. If they really are gone, mark them Gone in the Check column, or leave them: they leave by themselves after the shelf life (' + cfg.SHELF_DAYS + ' days).' });
    }
    state.sites[name] = { lastTried: today, strikes: strikes, lastVerdict: mark, lastBad: bad ? mark : null, lastLive: null, ownerHold: null };
  }
  saveState_(ss, state, linksInTab);
  return out;
}

// Part 2 of the run: read the tab afresh, decide every row, write the dates back, archive.
function decideAndApply_(ss, live, tz, settings, today, state, deadline) {
  var cfg = settings.cfg;
  var mode = settings.mode;
  var out = { rows: 0, expired: 0, archived: 0, readded: 0, priceFixed: 0, noPrice: 0, formatted: 0, soldPicture: 0, added: 0, waiting: [], notes: [], alarms: [] };
  // New listings from the second workbook come first, so tonight's price, deposit and format
  // passes cover them too.
  var intake = intakePass_(ss, live, tz, cfg, today, mode);
  out.added = intake.added;
  if (intake.note) out.notes.push(intake.note);
  if (intake.alarm) out.alarms.push(intake.alarm);
  var extra = intake.preview.slice();
  var table = readTab_(live, tz);
  out.rows = table.rows.length;

  var archivedLinks = {};
  var past = readArchive_(ss, tz);
  for (var a = 0; a < past.length; a++) if (past[a].url) archivedLinks[past[a].url] = true;
  var seeding = !text_(settings.raw.SEEDED_ON);
  out.readded = stampFirstSeen_(table, today, cfg, seeding, archivedLinks).readded;
  if (seeding) setSetting_(ss, 'SEEDED_ON', today);

  // Prices first: they are written with the dates below, in LIVE only. A dry run counts them.
  var prices = pricePass_(live, table, cfg, mode === 'LIVE');
  out.priceFixed = prices.fixed;
  out.notes = out.notes.concat(prices.notes);
  var noPriceRows = noPriceRows_(prices, table.rows.length, seeding ? today : cellDate_(settings.raw.SEEDED_ON, tz), cfg);
  if (!noPriceRows) {
    noPriceRows = {};
    out.alarms.push(unreadableAlarm_(table.rows.length));
  }

  // An owner Live confirms the whole listing page and holds the checker off it for the
  // shelf life. Record that before deciding, so a litter-mate is not archived the same night.
  var confirmed = {};
  var linksInTab = {};
  var anyConfirmed = false;
  for (var i = 0; i < table.rows.length; i++) {
    var r = table.rows[i];
    if (r.url) linksInTab[r.url] = true;
    if (r.url && r.check.toLowerCase() === 'live') confirmed[r.url] = true;
  }
  for (var link in confirmed) {
    state.links[link] = ownerConfirms(state.links[link], today);
    anyConfirmed = true;
  }
  if (anyConfirmed) saveState_(ss, state, linksInTab);

  var rules = newRules_(ss, settings, table, today, tz);
  if (rules.note) out.notes.push(rules.note);
  if (rules.unsafe) {
    out.notes.push(rules.unsafeNote);
    if (!lastNightSaid_(ss, 'too many rows look sold')) out.alarms.push(soldUnsafeAlarm_(rules.marked, table.rows.length, cfg));
  }
  var owner = [];
  var noPrice = [];
  var soldPic = [];
  var rest = [];
  var unreadable = 0;
  for (var k = 0; k < table.rows.length; k++) {
    var row = table.rows[k];
    var mark = row.check.toLowerCase();
    // No price, no listing: after the owner's own Sold / Gone, before every other reason.
    if (mark !== 'sold' && mark !== 'gone' && noPriceRows[row.r]) {
      noPrice.push({ row: row, reason: 'no-price', base: shelfBase(row) });
      continue;
    }
    // The sheet's own sold sign: a "found a loving home" picture. Next, before the rest.
    var pending = false;
    if (mark !== 'sold' && mark !== 'gone' && rules.sold(row)) {
      if (rules.active) {
        soldPic.push({ row: row, reason: 'sold-picture', base: shelfBase(row) });
        continue;
      }
      extra.push({ row: row, reason: 'sold-picture', base: shelfBase(row), status: rules.status });
      pending = true;
    }
    var pageConfirmed = mark !== 'sold' && mark !== 'gone' && row.url && confirmed[row.url];
    var act = rowAction(pageConfirmed ? { url: row.url, firstSeen: row.firstSeen, lastChecked: row.lastChecked, check: 'Live' } : row, state.links[row.url], today, cfg, rules.active);
    if (act.reason === 'would-expire' && !pending) extra.push({ row: row, reason: 'would-expire', base: shelfBase(row), status: rules.status });
    if (act.action === 'archive') {
      (act.reason.indexOf('owner-') === 0 ? owner : rest).push({ row: row, reason: act.reason, base: shelfBase(row) });
      if (act.reason === 'expired-unverified') out.expired++;
      continue;
    }
    if (act.reason === 'unreadable-last-checked') unreadable++;
    if (act.lastChecked !== row.lastChecked) setCell_(table, row, COL.LAST, act.lastChecked);
    if (mark === 'live') setCell_(table, row, COL.CHECK, ''); // the confirmation is used up
  }
  if (unreadable) out.notes.push(unreadable + ' row(s) have a Last Checked value the script cannot read as a date; they are kept until it is corrected or cleared');
  rest = sortArchive(rest);
  out.noPrice = noPrice.length;
  out.soldPicture = soldPic.length;
  var priceLines = mode === 'LIVE' ? [] : prices.changed.slice(0, 5);

  if (!writeChanges_(live, table)) {
    out.notes.push('the listings tab changed while the check was running, so nothing was written or archived tonight');
    out.priceFixed = 0;
    out.waiting = owner.concat(noPrice, soldPic, rest);
    writePreview_(ss, out.waiting, mode, priceLines, extra);
    return out;
  }

  // The nightly limits. Rows found sold or gone at the source go first, then the rows nobody
  // has confirmed for longest. Rows the owner marked go ahead of the limit, but only
  // OWNER_MARK_LIMIT of them a night: more than that at once looks like a slip. Rows with no
  // price are outside the nightly limit (the owner decided they all go); only the clock stops them.
  var capped = capArchive(rest, table.rows.length, cfg);
  var ownerNow = owner.slice(0, cfg.OWNER_MARK_LIMIT);
  var ownerLater = owner.slice(cfg.OWNER_MARK_LIMIT);
  if (mode !== 'LIVE') {
    out.waiting = owner.concat(noPrice, soldPic, capped.allowed, capped.held);
    writePreview_(ss, out.waiting, mode, priceLines, extra);
    var counted = formatPass_(live, false);
    out.formatted = counted.prices + counted.dates;
    return out;
  }

  // Rows with a sold picture are outside the nightly limit, like rows with no price: the
  // owner decided they all go, and a mark that matches too many rows has already been stopped.
  var moved = archiveRows_(ss, live, ownerNow.concat(noPrice, soldPic, capped.allowed), today, deadline);
  out.archived = moved.moved;
  out.waiting = moved.left.concat(ownerLater, capped.held);
  if (moved.protectedRows) out.notes.push(moved.protectedRows + ' row(s) due to leave hold a formula that fills a whole column and were left in place; move that formula into the header row and they can be archived');
  if (moved.changed) out.notes.push('the listings tab changed while rows were being archived; ' + moved.moved + ' row(s) were moved and the rest wait for the next run');
  if (moved.timedOut) out.notes.push('time ran out while archiving; ' + moved.left.length + ' row(s) wait for the next run');

  if (ownerLater.length) {
    out.alarms.push({
      subject: 'Listing freshness: ' + owner.length + ' rows are marked Sold or Gone',
      body: owner.length + ' rows had Sold or Gone in their Check cell tonight. The script archives at most ' + cfg.OWNER_MARK_LIMIT + ' marked rows a night, so ' + ownerNow.length + ' were archived and ' + ownerLater.length + ' wait for the next nights.\n\n'
        + 'If you marked them on purpose, nothing to do. If this was a slip (a fill-down, a paste), clear those Check cells now, and put the archived rows back from the "' + TAB.ARCHIVE + '" tab: they carry today\'s date in Archived On.'
    });
  }
  var heldBySource = capped.held.filter(function (w) {
    return w.reason.indexOf('source-') === 0;
  }).length;
  var seededOn = cellDate_(settings.raw.SEEDED_ON, tz);
  var backlogOver = !!seededOn && daysBetween(seededOn, today) > cfg.BACKLOG_DAYS;
  if (heldBySource || (capped.held.length && backlogOver)) {
    out.alarms.push({
      subject: 'Listing freshness: more removals than the nightly limit',
      body: capped.held.length + ' rows that are due to leave are still waiting (' + heldBySource + ' of them because their listing page is sold or gone). The script never removes more than ' + cfg.MAX_ARCHIVE_PER_RUN + ' rows, or a quarter of the sheet, in one night by itself.\n\n'
        + 'That many at once is unusual. They are listed in the "' + TAB.PREVIEW + '" tab and will go over the next nights. If the list looks wrong, set MODE to DRY-RUN in the "' + TAB.SETTINGS + '" tab and nothing more is removed.'
    });
  }
  writePreview_(ss, out.waiting, mode, null, extra);
  var formats = formatPass_(live, true);
  out.formatted = formats.prices + formats.dates;
  out.notes = out.notes.concat(formats.notes);
  return out;
}

// The rules new in 1.3.0 for one run: which rows carry a sold picture, whether that sign can be
// trusted tonight, and whether the rules remove rows yet (RULES_START).
function newRules_(ss, settings, table, today, tz) {
  var cfg = settings.cfg;
  // 1.3.0 pasted over 1.2.0, install not run yet: the old triggers already call the new code,
  // but RULES_START is only written by install. Until then the new rules remove nothing.
  var hasStart = Object.prototype.hasOwnProperty.call(settings.raw, 'RULES_START');
  var waiting = !hasStart && !!text_(settings.raw.SEEDED_ON);
  var rawStart = hasStart ? settings.raw.RULES_START : '';
  var start = cellDate_(rawStart, tz);
  // A RULES_START the script cannot read as a date ("tomorrow") holds the rules too.
  var unreadable = !start && text_(rawStart) !== '';
  var note = waiting ? 'the rules new in 1.3.0 wait for install (run install once): until then they remove no row'
    : unreadable ? 'RULES_START "' + text_(rawStart) + '" is not a date, so the rules new in 1.3.0 remove no row; write a date (YYYY-MM-DD) or clear it'
      : '';
  var marked = 0;
  for (var i = 0; i < table.rows.length; i++) if (isSoldPicture(table.rows[i].image, cfg)) marked++;
  var unsafe = soldPicturesUnsafe(table.rows.length, marked);
  return {
    active: !waiting && !unreadable && rulesActive(today, start),
    start: start,
    note: note,
    status: start ? 'leaves from ' + start + ' (rules new in 1.3.0)' : 'waits (rules new in 1.3.0): ' + note,
    marked: marked,
    unsafe: unsafe,
    unsafeNote: 'too many rows look sold: ' + marked + ' of ' + table.rows.length + ' rows have a picture that matches SOLD_PICTURE_MARK, so none was removed for it',
    sold: function (row) {
      return !unsafe && isSoldPicture(row.image, cfg);
    }
  };
}

function soldUnsafeAlarm_(marked, rows, cfg) {
  return {
    subject: 'Listing freshness: too many rows look sold',
    body: marked + ' of the ' + rows + ' rows in the listings tab have a picture whose address contains "' + cfg.SOLD_PICTURE_MARK + '" (SOLD_PICTURE_MARK in the "' + TAB.SETTINGS + '" tab). That is more than half, which looks like a mark typed wrong rather than that many sales, so no row was removed for its picture.\n\n'
      + 'Check SOLD_PICTURE_MARK: it should be a part of the address that only the "found a loving home" pictures have. To switch this rule off, set SOLD_PICTURE to OFF.'
  };
}

// Has a LIVE nightly run been logged on or after this day ('YYYY-MM-DD')?
function nightlySince_(ss, day, tz) {
  return readLog_(ss).some(function (l) {
    return l.Mode === 'LIVE' && cellDate_(l.Date, tz) >= day;
  });
}

// Did the last nightly run's log line say this? (Used to send an alarm once, not every night.)
function lastNightSaid_(ss, words) {
  var lines = readLog_(ss).filter(function (l) {
    return l.Mode === 'LIVE' || l.Mode === 'DRY-RUN';
  });
  return !!lines.length && String(lines[lines.length - 1].Note || '').indexOf(words) !== -1;
}

// ---- new listings from the second workbook (INTAKE) -------------------------------------------------------------
//
// New listings have arrived in another workbook since December 2026. With INTAKE on, the
// nightly run reads that workbook's tab (never writes it), and adds listings that are new, have
// a selling price and are not sold to the listings tab, with First Seen = today. The rules are
// intakeCandidates in Core.gs. No web request.

var DEAD_REASONS_ = { 'owner-sold': true, 'owner-gone': true, 'source-sold': true, 'source-gone': true, 'sold-picture': true };
var INTAKE_FAILED_ = 'new listings could not be read';

// Returns { added, preview, note, alarm }.
function intakePass_(ss, live, tz, cfg, today, mode) {
  var out = { added: 0, preview: [], note: '', alarm: null };
  if (cfg.INTAKE === 'OFF') return out;
  var fail = function (why) {
    out.note = INTAKE_FAILED_ + ': ' + why;
    // Three nights running (tonight and the two before): tell the owner, once.
    var nights = readLog_(ss).filter(function (l) {
      return l.Mode === 'LIVE' || l.Mode === 'DRY-RUN';
    }).slice(-3).map(function (l) {
      return String(l.Note || '').indexOf(INTAKE_FAILED_) !== -1;
    });
    if (nights.length >= 2 && nights[nights.length - 1] && nights[nights.length - 2] && !(nights.length === 3 && nights[0])) {
      out.alarm = {
        subject: 'Listing freshness: ' + INTAKE_FAILED_ + ', 3 nights running',
        body: 'For three nights in a row the script could not read the new listings: ' + why + '.\n\nNew listings do not reach the websites until this is fixed. Check INTAKE_WORKBOOK and INTAKE_TAB in the "' + TAB.SETTINGS + '" tab. To stop collecting, set INTAKE to OFF.'
      };
    }
    return out;
  };
  if (!cfg.INTAKE_WORKBOOK) return fail('INTAKE_WORKBOOK is empty in "' + TAB.SETTINGS + '"');
  var book;
  try {
    book = SpreadsheetApp.openByUrl(cfg.INTAKE_WORKBOOK);
  } catch (err) {
    return fail('the workbook in INTAKE_WORKBOOK could not be opened (' + String((err && err.message) || err) + ')');
  }
  var sheet = book.getSheetByName(cfg.INTAKE_TAB);
  if (!sheet) return fail('that workbook has no tab named "' + cfg.INTAKE_TAB + '"');
  var headers, c, values;
  try {
    headers = headerRow_(sheet);
    c = colMap_(headers);
    if (!c[COL.ID] || !c[COL.URL] || !c[COL.MARKUP]) return fail('the tab "' + cfg.INTAKE_TAB + '" has no "' + HEAD.ID + '", "' + HEAD.URL + '" or "' + HEAD.MARKUP + '" heading in row 1');
    var last = sheet.getLastRow();
    values = last >= 2 ? sheet.getRange(2, 1, last - 1, headers.length).getValues() : [];
  } catch (err) {
    return fail('the tab "' + cfg.INTAKE_TAB + '" could not be read (' + String((err && err.message) || err) + ')');
  }
  var rows = values.map(function (v) {
    var cells = {};
    FRESHNESS_INTAKE_COLUMNS.forEach(function (name) {
      var at = c[headKey_(name)];
      cells[name] = at ? v[at - 1] : '';
    });
    return { id: text_(cells[HEAD.ID]), url: text_(cells[HEAD.URL]), markup: cells[HEAD.MARKUP], image: text_(cells[HEAD.IMAGE]), cells: cells };
  });

  var known = { ids: {}, links: {}, archivedLinks: {} };
  var table = readTab_(live, tz);
  table.rows.forEach(function (r) {
    if (r.id) known.ids[r.id] = true;
    if (r.url) known.links[r.url] = true;
  });
  readArchive_(ss, tz).forEach(function (a) {
    if (a.id) known.ids[a.id] = true;
    if (a.url) known.links[a.url] = true;
    if (a.url && DEAD_REASONS_[a.reason]) known.archivedLinks[a.url] = true;
  });
  var found = intakeCandidates(rows, known, cfg);
  if (cfg.INTAKE === 'PREVIEW' || mode !== 'LIVE') {
    out.preview = found.add.map(function (a) {
      return { row: { id: a.id, breed: text_(a.cells.Breed), url: a.url }, reason: 'would-add', base: '', status: 'would be added (INTAKE ' + cfg.INTAKE + (mode !== 'LIVE' ? ', MODE ' + mode : '') + ')' };
    });
    return out;
  }
  if (!found.add.length) return out;
  var byKey = {};
  FRESHNESS_INTAKE_COLUMNS.forEach(function (name) {
    byKey[headKey_(name)] = name;
  });
  // A column filled by one formula (in the header or a row) is left empty: a value under it
  // would block that formula, and the column would show an error on every listing.
  var spill = spillColumns_(live);
  var lines = found.add.map(function (a) {
    return live.headers.map(function (h, j) {
      var key = headKey_(h);
      if (spill[j + 1]) return '';
      if (live.col[key] !== j + 1) return ''; // a second column with the same heading
      if (key === COL.FIRST) return today;
      return byKey[key] ? a.cells[byKey[key]] : '';
    });
  });
  writeBlock_(live.sheet, live.sheet.getLastRow() + 1, 1, lines);
  out.added = lines.length;
  return out;
}

function firstNightBody_(settings, line, done) {
  var lines = [
    'The listing freshness script has run for the first time.',
    '',
    'Mode: ' + line.Mode + (line.Mode === 'DRY-RUN' ? ' (nothing is removed until you set MODE to LIVE in the "' + TAB.SETTINGS + '" tab)' : ''),
    'Rows on the site: ' + line.Rows,
    'Listing links checked: ' + line.Checked + ' (live ' + line.Live + ', sold ' + line.Sold + ', gone ' + line.Gone + ', not judged ' + line.NotJudged + ')',
    'Sites that refused the check: ' + (line.SitesBlocked || 'none'),
    'Rows archived tonight: ' + line.Archived,
    (line.Mode === 'LIVE' ? 'Selling prices set to end in 88: ' : 'Selling prices that would be set to end in 88: ') + line.PriceFixed,
    (line.Mode === 'LIVE' ? 'Rows with no price, archived or waiting: ' : 'Rows with no price that would be archived: ') + line.NoPrice,
    (line.Mode === 'LIVE' ? 'Rows waiting their turn: ' : 'Rows that would be archived: ') + done.waiting.length,
    ''
  ];
  if (done.waiting.length) {
    lines.push('The first ' + Math.min(50, done.waiting.length) + ' (the full list is in the "' + TAB.PREVIEW + '" tab):');
    for (var i = 0; i < done.waiting.length && i < 50; i++) lines.push('  PuppyID ' + done.waiting[i].row.id + ' - ' + done.waiting[i].reason + ' - ' + done.waiting[i].row.url);
    lines.push('');
  }
  lines.push('A link needs to look gone on two nights before its rows are archived, so more may appear tomorrow.');
  lines.push('If the script is wrong about a listing, pick Live in its Check cell: that keeps it, and holds the checker off that listing for ' + settings.cfg.SHELF_DAYS + ' days.');
  lines.push(shelfWords_(settings.cfg));
  if (line.Note) lines.push('Notes: ' + line.Note);
  return lines.join('\n');
}

// ---- the hourly tidy ------------------------------------------------------------------------------------------------------------

// Every hour, in LIVE only: selling prices end in 88, rows with no price leave, and rows marked
// Sold or Gone in their Check cell leave (the daily automation writes Gone, and a script's
// write fires no edit trigger). No web request, no shelf life, no link checks, no email. It
// writes a log line only when it changed something, so a quiet hour leaves no trace.
function tidy() {
  return guarded_('hourly tidy', true, runTidy_);
}

function runTidy_(ss) {
  var settings = loadSettings_(ss);
  if (!settings || settings.mode !== 'LIVE') return null;
  var cfg = settings.cfg;
  var tz = ss.getSpreadsheetTimeZone() || FRESHNESS_TZ;
  var today = today_();
  var deadline = Date.now() + cfg.HARD_STOP_SECONDS * 1000;
  var live = findLiveTab_(ss, settings);
  if (!hasOwnColumns_(live.headers)) return null; // the nightly run adds the columns first
  var table = readTab_(live, tz);
  var prices = pricePass_(live, table, cfg, true);
  var noPriceRows = noPriceRows_(prices, table.rows.length, cellDate_(settings.raw.SEEDED_ON, tz), cfg) || {};
  var rules = newRules_(ss, settings, table, today, tz);
  // With a RULES_START date, the hour removes sold pictures only once a nightly run on or after
  // that day has removed them (and sent its email), never in the hours before it.
  var tidyRules = rules.active && (!rules.start || nightlySince_(ss, rules.start, tz));
  var owner = [];
  var noPrice = [];
  var soldPic = [];
  for (var i = 0; i < table.rows.length; i++) {
    var row = table.rows[i];
    var mark = row.check.toLowerCase();
    if (mark === 'sold' || mark === 'gone') owner.push({ row: row, reason: 'owner-' + mark, base: shelfBase(row) });
    else if (noPriceRows[row.r]) noPrice.push({ row: row, reason: 'no-price', base: shelfBase(row) });
    else if (tidyRules && rules.sold(row)) soldPic.push({ row: row, reason: 'sold-picture', base: shelfBase(row) });
  }
  if (!writeChanges_(live, table)) return null; // the tab moved under us: the next hour tries again
  // More than OWNER_MARK_LIMIT marks at once looks like a slip (a fill-down, a paste): tidy
  // leaves them all to the nightly run, which takes ten a night and emails the owner.
  if (owner.length > cfg.OWNER_MARK_LIMIT) owner = [];
  var moved = archiveRows_(ss, live, owner.concat(noPrice, soldPic), today, deadline);
  var formats = formatPass_(live, true);
  var formatted = formats.prices + formats.dates;
  if (!prices.fixed && !moved.moved && !formatted) return null;
  var notes = prices.notes.concat(formats.notes);
  if (rules.unsafe) notes.push(rules.unsafeNote);
  if (rules.note) notes.push(rules.note);
  if (moved.changed) notes.push('the listings tab changed while rows were being archived; the rest wait for the next run');
  if (moved.timedOut) notes.push('time ran out while archiving; ' + moved.left.length + ' row(s) wait for the next run');
  var line = {
    Date: today, Time: clock_(), Mode: 'TIDY', Rows: table.rows.length, Archived: moved.moved,
    PriceFixed: prices.fixed, NoPrice: noPrice.length, Formatted: formatted, SoldPicture: soldPic.length, Note: notes.join('; ')
  };
  appendLog_(ss, line);
  return line;
}

// ---- the owner's Check dropdown -----------------------------------------------------------------------------------------

// Runs when a cell is edited.
//   Live          stamps today on every row of that listing page, clears the cell, and holds
//                 the checker off that listing for the shelf life (the owner outranks it).
//   Sold or Gone  archives that one row at once (in a dry run it waits for LIVE).
// More than OWNER_MARK_LIMIT Sold / Gone cells in one edit looks like a slip: nothing is
// removed and the owner is told.
function onCheckEdit(e) {
  if (!e || !e.range) return null;
  var range = e.range;
  var sheet = range.getSheet();
  if (isOurTab_(sheet.getName())) return null;
  var checkCol = colMap_(headerRow_(sheet))[COL.CHECK];
  var firstRow = Math.max(2, range.getRow());
  var lastRow = range.getRow() + range.getNumRows() - 1;
  if (!checkCol || lastRow < firstRow || checkCol < range.getColumn() || checkCol > range.getColumn() + range.getNumColumns() - 1) return null;

  return guarded_('Check edit', true, function (ss) {
    var settings = loadSettings_(ss);
    if (!settings || settings.mode === 'OFF') return null;
    var live = findLiveTab_(ss, settings);
    if (live.sheet.getSheetId() !== sheet.getSheetId()) return null;
    var cfg = settings.cfg;
    var tz = ss.getSpreadsheetTimeZone() || FRESHNESS_TZ;
    var today = today_();
    var table = readTab_(live, tz);
    var confirmed = {};
    var linksInTab = {};
    var anyConfirmed = false;
    var leaving = [];
    // The row's own Check cell is read here, not taken from the event, so a row that has
    // moved since the edit cannot pass its mark to a neighbour.
    for (var i = 0; i < table.rows.length; i++) {
      var row = table.rows[i];
      if (row.url) linksInTab[row.url] = true;
      if (row.r < firstRow || row.r > lastRow) continue;
      var mark = row.check.toLowerCase();
      if (mark === 'live') {
        row.confirmedHere = true;
        anyConfirmed = true;
        if (row.url) confirmed[row.url] = true;
      } else if (mark === 'sold' || mark === 'gone') {
        leaving.push({ row: row, reason: 'owner-' + mark });
      }
    }
    if (anyConfirmed) {
      for (var j = 0; j < table.rows.length; j++) {
        var other = table.rows[j];
        if (other.confirmedHere || (other.url && confirmed[other.url])) setCell_(table, other, COL.LAST, today);
        if (other.confirmedHere) setCell_(table, other, COL.CHECK, '');
      }
      if (!writeChanges_(live, table)) {
        ss.toast('The tab changed while this was being handled. Please pick Live again.', 'Listing freshness', 10);
        return null;
      }
      var state = loadState_(ss, tz);
      for (var link in confirmed) state.links[link] = ownerConfirms(state.links[link], today);
      saveState_(ss, state, linksInTab);
    }
    if (!leaving.length) return null;
    if (settings.mode !== 'LIVE') {
      ss.toast('Dry run: the row stays for now. It is archived once MODE is LIVE.', 'Listing freshness', 10);
      return null;
    }
    if (leaving.length > cfg.OWNER_MARK_LIMIT) {
      ss.toast(leaving.length + ' rows were marked at once, so nothing was removed. If you meant it, mark ' + cfg.OWNER_MARK_LIMIT + ' or fewer at a time. If it was a slip, clear those cells.', 'Listing freshness', 30);
      mail_('Listing freshness: ' + leaving.length + ' rows were marked Sold or Gone at once', leaving.length + ' Check cells were set to Sold or Gone in a single edit. That looks like a slip (a fill-down or a paste), so the script removed nothing.\n\nIf it was a slip, clear those cells now: cells still marked tonight are archived by the nightly run, ' + cfg.OWNER_MARK_LIMIT + ' a night.\nIf you meant it, mark ' + cfg.OWNER_MARK_LIMIT + ' rows or fewer at a time and each batch is archived at once.');
      return null;
    }
    var moved = archiveRows_(ss, live, leaving, today, 0);
    if (moved.changed) ss.toast('The tab changed while this was being handled. The nightly run will archive the row.', 'Listing freshness', 10);
    else if (moved.protectedRows) ss.toast('This row holds a formula that fills a whole column, so it was left in place. Move that formula into the header row first.', 'Listing freshness', 15);
    return null;
  });
}

// ---- weekly email -----------------------------------------------------------------------------------------------------------

function weeklyEmail() {
  return guarded_('weekly email', false, function (ss) {
    var settings = loadSettings_(ss);
    if (!settings || settings.mode === 'OFF') return null;
    var cfg = settings.cfg;
    var tz = ss.getSpreadsheetTimeZone() || FRESHNESS_TZ;
    var today = today_();
    var live = findLiveTab_(ss, settings);
    var table = readTab_(live, tz);
    var state = loadState_(ss, tz);

    var prices = pricePass_(live, table, cfg, false);
    var noPriceRows = noPriceRows_(prices, table.rows.length, cellDate_(settings.raw.SEEDED_ON, tz), cfg) || {};
    var rules = newRules_(ss, settings, table, today, tz);
    var due = [];
    var unconfirmed = [];
    var unreadable = [];
    for (var i = 0; i < table.rows.length; i++) {
      var row = table.rows[i];
      var mark0 = row.check.toLowerCase();
      if (mark0 !== 'sold' && mark0 !== 'gone' && noPriceRows[row.r]) {
        due.push({ row: row, reason: 'no-price', base: shelfBase(row) });
        continue;
      }
      if (mark0 !== 'sold' && mark0 !== 'gone' && rules.active && rules.sold(row)) {
        due.push({ row: row, reason: 'sold-picture', base: shelfBase(row) });
        continue;
      }
      var act = rowAction(row, state.links[row.url], today, cfg, rules.active);
      var base = shelfBase(row);
      if (act.action === 'archive') due.push({ row: row, reason: act.reason, base: base });
      else if (act.reason === 'unreadable-last-checked') unreadable.push(row);
      else if (base) unconfirmed.push({ row: row, base: base });
    }
    unconfirmed.sort(function (a, b) {
      return a.base < b.base ? -1 : a.base > b.base ? 1 : 0;
    });

    var byReason = {};
    var week = 0;
    var ownerLinks = {};
    var noPriceLinks = {};
    var putBack = 0;
    var past = readArchive_(ss, tz);
    for (var a = 0; a < past.length; a++) {
      if (past[a].reason.indexOf('owner-') === 0 && past[a].url) ownerLinks[past[a].url] = past[a].on;
      var age = daysBetween(past[a].on, today);
      var thisWeek = age >= 0 && age < 7;
      // A listing archived for no price that was archived for no price before: the daily
      // automation put it back.
      if (past[a].reason === 'no-price' && past[a].url) {
        if (thisWeek && noPriceLinks[past[a].url]) putBack++;
        noPriceLinks[past[a].url] = true;
      }
      if (!thisWeek) continue;
      week++;
      byReason[past[a].reason] = (byReason[past[a].reason] || 0) + 1;
    }
    var fixedThisWeek = 0;
    readLog_(ss).forEach(function (l) {
      var days = daysBetween(cellDate_(l.Date, tz), today);
      if (days >= 0 && days < 7 && (l.Mode === 'LIVE' || l.Mode === 'TIDY')) fixedThisWeek += Number(l.PriceFixed) || 0;
    });
    var back = table.rows.filter(function (row) {
      return row.url && ownerLinks[row.url] && row.firstSeen > ownerLinks[row.url];
    });

    var lines = [
      'Overseas listings, week to ' + today,
      '',
      'Mode: ' + settings.mode + (settings.mode === 'DRY-RUN' ? ' (nothing is removed until you set MODE to LIVE in the "' + TAB.SETTINGS + '" tab)' : ''),
      'Rows on the site now: ' + table.rows.length,
      'Archived in the last 7 days: ' + week
    ];
    for (var reason in byReason) lines.push('  ' + reason + ': ' + byReason[reason]);
    lines.push('Prices corrected this week: ' + fixedThisWeek + (cfg.PRICE_88 === 'OFF' ? ' (PRICE_88 is OFF)' : ''));
    lines.push('Rows removed for no price: ' + (byReason['no-price'] || 0));
    lines.push('Rows removed for a sold picture: ' + (byReason['sold-picture'] || 0));
    lines.push('Deposit rule: DEPOSIT ' + cfg.DEPOSIT + ' (' + DEPOSIT_WORDS_[cfg.DEPOSIT] + ')');
    lines.push('Minimum selling price: ' + minPriceWords_(cfg));
    lines.push(shelfWords_(cfg));
    lines.push('Price-less listings put back by the automation: ' + putBack);
    lines.push((settings.mode === 'LIVE' ? 'Waiting their turn to be archived: ' : 'Would be archived now: ') + due.length);
    for (var site in state.sites) {
      var s = state.sites[site];
      if (s.strikes) lines.push(site + ': ' + (s.lastBad === 'blocked' ? 'refused the check' : 'looked down') + ' on the last ' + s.strikes + ' night(s)');
    }
    if (settings.mode !== 'LIVE' && due.length) {
      lines.push('', 'Rows that would be archived now:');
      for (var d = 0; d < due.length && d < 300; d++) lines.push('  PuppyID ' + due[d].row.id + ' - ' + due[d].reason + ' - ' + due[d].row.url);
      if (due.length > 300) lines.push('  ... and ' + (due.length - 300) + ' more, see the "' + TAB.PREVIEW + '" tab');
    }
    if (unreadable.length) {
      lines.push('', 'Last Checked holds something that is not a date on these rows. They are kept until it is corrected or cleared:');
      for (var q = 0; q < unreadable.length && q < 50; q++) lines.push('  PuppyID ' + unreadable[q].id + ' - "' + unreadable[q].lastChecked + '"');
    }
    if (prices.needsMarkup.length) {
      lines.push('', 'Rows with a source price but no selling price in ' + HEAD.MARKUP + '. They stay on the sites; add the selling price:');
      for (var nm = 0; nm < prices.needsMarkup.length && nm < 50; nm++) lines.push('  PuppyID ' + prices.needsMarkup[nm].id);
    }
    if (prices.odd.length) {
      lines.push('', 'Selling prices below ' + cfg.PRICE_MIN + ' (a typing slip?). They are kept as typed:');
      for (var od = 0; od < prices.odd.length && od < 50; od++) lines.push('  PuppyID ' + prices.odd[od].id + ' - ' + text_(prices.odd[od].markup));
    }
    if (prices.notes.length) lines.push('', 'Prices: ' + prices.notes.join('; '));
    if (back.length) {
      lines.push('', 'Listing pages back in the sheet after you marked a row on them Sold or Gone (the daily intake added a row again):');
      for (var k = 0; k < back.length && k < 50; k++) lines.push('  PuppyID ' + back[k].id + ' - ' + back[k].url);
    }
    if (unconfirmed.length) {
      lines.push('', 'Longest without anyone confirming them (they leave ' + cfg.SHELF_DAYS + ' days after the date shown, or ' + cfg.SHELF_DAYS_UNCHECKED + ' days on sites no script may open):');
      for (var n = 0; n < unconfirmed.length && n < 20; n++) lines.push('  PuppyID ' + unconfirmed[n].row.id + ' - since ' + unconfirmed[n].base + ' - ' + unconfirmed[n].row.url);
    }
    lines.push('', 'To keep a listing, pick Live in its Check cell (that also overrules the checker for ' + cfg.SHELF_DAYS + ' days, and gives a listing on a site no script may open ' + cfg.SHELF_DAYS_UNCHECKED + ' more days). To remove one now, pick Sold or Gone.');
    mail_('Listing freshness: weekly summary', lines.join('\n'));
    return lines.join('\n');
  });
}

// ---- self-test and install ------------------------------------------------------------------------------------------------------

// Tries robots.txt and one listing on each site the script may check, with this script's
// own fetcher. A site that refuses is reported and left on the shelf life. No workaround.
function selfTest() {
  var ss = SpreadsheetApp.getActive();
  var settings = loadSettings_(ss);
  var cfg = settings ? settings.cfg : FRESHNESS_DEFAULTS;
  var live = findLiveTab_(ss, settings);
  var table = readTab_(live, ss.getSpreadsheetTimeZone() || FRESHNESS_TZ);
  var visit = newVisit_(cfg, Date.now());
  var lines = [];
  for (var i = 0; i < cfg.CHECK_HOSTS.length; i++) {
    var name = cfg.CHECK_HOSTS[i];
    var sample = '';
    for (var j = 0; j < table.rows.length && !sample; j++) {
      var url = table.rows[j].url;
      if (classifyUrl(url, cfg) === 'check' && hostListed_(hostOf(url), [name])) sample = url;
    }
    if (!sample) {
      lines.push(name + ': NOT TRIED - no listing from this site is in the tab.');
      continue;
    }
    var got = checkListing_(visit, sample);
    var host = hostInfo_(visit, sample);
    var origin = originInfo_(visit, sample);
    if (host.blocked) lines.push(name + ': REFUSED - this site turns the script away (HTTP ' + got.status + '). Its listings will run on the shelf life only. Nothing to fix: the script does not work around a refusal.');
    else if (got.verdict === 'skipped') lines.push(name + ': NOT CHECKED - ' + (origin.robotsState === 'ok' ? 'its robots.txt does not allow listing pages' : 'its robots.txt could not be read just now') + '. Its listings run on the shelf life until that changes.');
    else if (got.verdict === 'error') lines.push(name + ': NO CLEAR ANSWER (HTTP ' + got.status + '). The nightly run will try again.');
    else lines.push(name + ': OK - robots.txt read, a sample listing answered HTTP ' + got.status + ' (' + got.verdict + ').');
  }
  var text = lines.join('\n');
  console.log(text);
  ss.toast(text, 'Listing freshness self-test', 30);
  return text;
}

function installTriggers_(ss) {
  var mine = { nightly: true, weeklyEmail: true, onCheckEdit: true, tidy: true };
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) if (mine[existing[i].getHandlerFunction()]) ScriptApp.deleteTrigger(existing[i]);
  ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(5).inTimezone(FRESHNESS_TZ).create();
  ScriptApp.newTrigger('weeklyEmail').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).inTimezone(FRESHNESS_TZ).create();
  ScriptApp.newTrigger('onCheckEdit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('tidy').timeBased().everyHours(1).create();
}

// One-time set-up. Safe to run again: it adds what is missing and never resets a setting,
// a date or the Archive. It removes nothing from the listings tab.
function install() {
  return guarded_('install', true, function (ss) {
    return setUp_(ss, null);
  });
}

// Menu only. The owner opens the tab that holds the listings and chooses this; the script
// then works on that tab. It asks first, naming the tab, because run from the script editor
// "the tab that is open" is not something the owner can see.
function useThisTab() {
  var book = SpreadsheetApp.getActive();
  var sheet = book.getActiveSheet();
  pickable_(sheet);
  var name = sheet.getName();
  var settings = loadSettings_(book);
  var prevId = settings ? text_(settings.raw.LIVE_TAB_ID) : '';
  if (prevId === String(sheet.getSheetId())) {
    var same = 'The script already works on the tab "' + name + '". Nothing was changed.';
    book.toast(same, 'Listing freshness', 15);
    return same;
  }
  var old = prevId ? sheetById_(book, prevId) : null;
  var own = HEAD.FIRST + ', ' + HEAD.LAST + ' and ' + HEAD.CHECK;
  var mode = settings ? settings.mode : 'DRY-RUN';
  var question = 'Use the tab "' + name + '" for the listings?\n\n'
    + (old ? 'The script will stop working on "' + old.getName() + '" and take its columns ' + own + ' off that tab. ' : '')
    + 'It will add the columns ' + own + ' to "' + name + '".\n\n'
    + (mode === 'LIVE' ? 'The mode is LIVE: from the next nightly check, dead, sold and expired rows are moved from "' + name + '" to the Archive tab.'
      : mode === 'OFF' ? 'The mode is OFF: nothing more happens until you change it.'
        : 'The mode is DRY-RUN: the script only reports, and removes no row from "' + name + '".');
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('Listing freshness', question, ui.ButtonSet.YES_NO) !== ui.Button.YES) return 'Nothing was changed.';
  var result = guarded_('change of listings tab', true, function (ss) {
    return setUp_(ss, sheet);
  });
  if (result === null) book.toast('Another run of this script is in progress, so nothing was changed. Try again in a minute.', 'Listing freshness', 15);
  return result;
}

var DEPOSIT_WORDS_ = {
  HALF: '50% Price is exactly half the selling price',
  ROUND: '50% Price is half the selling price rounded down to a whole hundred, so the balance ends in 88'
};

function shelfWords_(cfg) {
  return 'Shelf life: ' + cfg.SHELF_DAYS + ' days for listings the script checks, ' + cfg.SHELF_DAYS_UNCHECKED + ' days on sites no script may open (Dogz Online, Gumtree, Pets4Homes).';
}

// Before RULES_START, what the rules new in 1.3.0 will remove from that day, as one sentence
// for the install report (and the same rows in "Freshness preview"). '' when they are active.
function pendingNewRules_(ss, settings, live, table, today, tz) {
  var rules = newRules_(ss, settings, table, today, tz);
  if (rules.active) return '';
  var state = loadState_(ss, tz);
  var extra = [];
  var sold = 0;
  var expiring = 0;
  for (var i = 0; i < table.rows.length; i++) {
    var row = table.rows[i];
    var mark = row.check.toLowerCase();
    if (mark === 'sold' || mark === 'gone') continue;
    if (rules.sold(row)) {
      sold++;
      extra.push({ row: row, reason: 'sold-picture', base: shelfBase(row), status: rules.status });
    } else if (rowAction(row, state.links[row.url], today, settings.cfg, false).reason === 'would-expire') {
      expiring++;
      extra.push({ row: row, reason: 'would-expire', base: shelfBase(row), status: rules.status });
    }
  }
  writePreview_(ss, [], settings.mode, null, extra);
  return extra.length + ' row(s) will leave from ' + rules.start + ' under the rules new in 1.3.0: ' + sold + ' with a "found a loving home" picture and ' + expiring + ' past the ' + settings.cfg.SHELF_DAYS_UNCHECKED + '-day shelf life on sites no script may open. They are listed in the "' + TAB.PREVIEW + '" tab; today nothing is removed for these rules.';
}

// picked: the tab the owner chose from the menu, or null to let the script find it.
function setUp_(ss, picked) {
  var today = today_();
  var tz = ss.getSpreadsheetTimeZone() || FRESHNESS_TZ;
  var before = loadSettings_(ss);
  var choice = chooseLiveTab_(ss, before, before ? before.cfg : FRESHNESS_DEFAULTS, picked); // stops here, having changed nothing, when there is no listings tab
  var live = choice.live;
  var foreign = foreignTabs_(ss);
  if (foreign.length) {
    throw new Error('This spreadsheet already has a tab named "' + foreign.join('" and "') + '" that this script did not make, and the script needs that name for its own tab. Nothing was changed. Rename your tab (for example add " old" to its name) and run install again.');
  }
  // An upgrade (the rows already have their first-seen dates) gets RULES_START = tomorrow: the
  // rules new in 1.3.0 then list rows today and remove them only from tomorrow. A first install
  // leaves it empty. Once the row is there, install never moves it.
  var upgrade = !!(before && text_(before.raw.SEEDED_ON) && !Object.prototype.hasOwnProperty.call(before.raw, 'RULES_START'));
  ensureSettings_(ss);
  if (upgrade) setSetting_(ss, 'RULES_START', addDays(today, 1));
  var moved = choice.changed ? changeTab_(ss, choice, tz) : '';
  setSetting_(ss, 'LIVE_TAB_ID', String(live.sheet.getSheetId()));
  ensureColumns_(live);
  ensureArchive_(ss, live.headers);
  tab_(ss, TAB.LOG, LOG_HEADERS);
  tab_(ss, TAB.PREVIEW, PREVIEW_HEADERS);
  tab_(ss, TAB.STATE, STATE_HEADERS).hideSheet();

  var settings = loadSettings_(ss);
  var table = readTab_(live, tz);
  var stamped = 0;
  var seedNote = '';
  if (!text_(settings.raw.SEEDED_ON)) {
    stamped = stampFirstSeen_(table, today, settings.cfg, true, null).stamped;
    if (writeChanges_(live, table)) setSetting_(ss, 'SEEDED_ON', today);
    else seedNote = ' The tab changed while the dates were being written, so none were; the nightly run will add them.';
  }
  installTriggers_(ss);

  // With more than one possible listings tab, the report says what each holds, every time.
  var tabs = listingTabs_(ss, settings.cfg);
  var others = '';
  if (tabs.length > 1) {
    var mine = 0;
    var fuller = null;
    tabs.forEach(function (t) {
      if (t.sheet.getSheetId() === live.sheet.getSheetId()) mine = t.overseas;
    });
    tabs.forEach(function (t) {
      if (t.overseas > mine && (!fuller || t.overseas > fuller.overseas)) fuller = t;
    });
    others = ' ' + tabs.length + ' tabs have a "' + HEAD.URL + '" heading. Rows that link to an overseas site this script knows: ' + tabs.map(function (t) {
      return '"' + t.sheet.getName() + '" ' + t.overseas;
    }).join(', ') + '. The script is set to work on "' + live.sheet.getName() + '".'
      + (fuller
        ? ' "' + fuller.sheet.getName() + '" has more such rows. If "' + fuller.sheet.getName() + '" is your listings tab, ' + USE_TAB_HOW + '.'
        : ' If your listings are in another tab, ' + USE_TAB_HOW + '.');
  }
  var lines = [
    'Listing freshness ' + FRESHNESS_VERSION + ' is installed. Mode: ' + settings.mode + (settings.mode === 'DRY-RUN' ? ' (it reports only and removes nothing).' : '.'),
    'Listings tab: "' + live.sheet.getName() + '", ' + table.rows.length + ' rows.' + others,
    (stamped ? stamped + ' rows were given a first-seen date (' + settings.cfg.BACKLOG + ').' : 'No first-seen dates needed adding.') + seedNote,
    'It runs by itself every night between 05:00 and 06:00 Singapore time, tidies prices every hour, and emails a summary on Mondays.',
    'Selling prices, ' + HEAD.MARKUP + ': ' + PRICE_KIND_WORDS_[priceColumn_(live, COL.MARKUP).kind] + '. PRICE_88 ' + settings.cfg.PRICE_88 + ', ' + minPriceWords_(settings.cfg) + ', NO_PRICE ' + settings.cfg.NO_PRICE + ', DEPOSIT ' + settings.cfg.DEPOSIT + ' (' + DEPOSIT_WORDS_[settings.cfg.DEPOSIT] + ').',
    shelfWords_(settings.cfg) + ' Rows with a "found a loving home" picture: SOLD_PICTURE ' + settings.cfg.SOLD_PICTURE + '. New listings from the second workbook: INTAKE ' + settings.cfg.INTAKE + '.'
  ];
  var pending = pendingNewRules_(ss, settings, live, table, today, tz);
  if (pending) lines.push(pending);
  if (moved) lines.splice(1, 0, moved);
  var spill = Object.keys(spillRows_(live));
  if (spill.length) {
    lines.push('Warning: row ' + spill.join(', ') + ' of the listings tab holds a formula that fills a whole column. The script never removes such a row, because that would blank the column for every listing. To let it be archived like any other row, move that formula into the header row.');
  }
  lines = lines.concat(['Self-test:'], selfTest().split('\n').map(function (l) {
    return '  ' + l;
  }));
  var text = lines.join('\n');
  appendLog_(ss, { Date: today, Time: clock_(), Mode: 'INSTALL', Rows: table.rows.length, Note: lines.join(' | ') });
  console.log(text);
  ss.toast('Installed in ' + settings.mode + ' mode on the tab "' + live.sheet.getName() + '". Details are in the "' + TAB.LOG + '" tab.', 'Listing freshness', 30);
  return text;
}

// ===================================== gas/Core.gs =====================================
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
