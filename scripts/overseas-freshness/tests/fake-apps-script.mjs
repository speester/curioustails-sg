// An in-memory stand-in for the Apps Script services Main.gs uses, for tests only.
//
// It is strict where the real services are strict: a range outside the grid throws, a
// setValues block of the wrong size throws, deleting every row below the header throws.
// Those are the mistakes that would only show up in the owner's sheet otherwise.
import vm from 'node:vm';
import { buildText } from '../build-gs.mjs';

// Row 1 of the listings tab, as the owner pasted it on 2026-12-07.
export const HEADERS = ['Puppy ID', 'Breed', 'Age', 'Date of Birth', 'Gender', 'Price', 'Image URL', 'Listing URL', 'Website', 'Mark Up Price', '50% Price', 'Notes', 'Button', 'Origin'];
// The same columns as the site's data feed names them (spaces removed, a dash added). The
// script was first written against these by mistake; it must understand both.
export const FEED_HEADERS = ['PuppyID-', 'Breed-', 'Age-', 'DateofBirth-', 'Gender-', 'Price-', 'ImageURL-', 'ListingURL-', 'Website-', 'MarkUpPrice-', '50%Price-', 'Notes-', 'Button-', 'Origin-'];
const loose = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9%]+/g, '');
export const NEVER_FETCH = /(^|\.)(dogzonline\.com\.au|gumtree\.com\.au|petsforhomes\.com\.au|rightpaw\.com\.au)$/;

const blank = (v) => v === '' || v === null || v === undefined;
// What Sheets reports for a cell nobody has formatted.
export const DEFAULT_FORMAT = '0.###############';
// Formats ride on the row (so they move with it) but stay out of deep compares of row values.
const formatsOf = (row) => {
  if (!Object.prototype.hasOwnProperty.call(row, 'numFormats')) Object.defineProperty(row, 'numFormats', { value: {}, writable: true, enumerable: false });
  return row.numFormats;
};

class FakeRange {
  constructor(sheet, row, col, numRows, numCols) {
    if (!(row >= 1) || !(col >= 1)) throw new Error('The starting row or column of the range is too small.');
    if (!(numRows >= 1)) throw new Error('The number of rows in the range must be at least 1.');
    if (!(numCols >= 1)) throw new Error('The number of columns in the range must be at least 1.');
    if (row + numRows - 1 > sheet.maxRows || col + numCols - 1 > sheet.maxColumns) {
      throw new Error(`The coordinates of the range are outside the dimensions of the sheet (${sheet.name} ${row},${col} ${numRows}x${numCols} in ${sheet.maxRows}x${sheet.maxColumns}).`);
    }
    Object.assign(this, { sheet, row, col, numRows, numCols });
  }
  getSheet() { return this.sheet; }
  getRow() { return this.row; }
  getColumn() { return this.col; }
  getNumRows() { return this.numRows; }
  getNumColumns() { return this.numCols; }
  getValues() {
    if (this.sheet.failReads) throw new Error('Service Spreadsheets failed while accessing document'); // a test's broken workbook
    const values = Array.from({ length: this.numRows }, (_, i) =>
      Array.from({ length: this.numCols }, (_, j) => {
        const v = this.sheet.rows[this.row - 1 + i]?.[this.col - 1 + j];
        return blank(v) ? '' : v;
      }));
    this.sheet.hooks.afterRead?.(this.sheet, this); // lets a test change the tab right after a read
    return values;
  }
  getValue() { return this.getValues()[0][0]; }
  getFormulas() {
    return Array.from({ length: this.numRows }, (_, i) =>
      Array.from({ length: this.numCols }, (_, j) => this.sheet.rows[this.row - 1 + i]?.formulas?.[this.col - 1 + j] ?? ''));
  }
  setValues(values) {
    if (!Array.isArray(values) || values.length !== this.numRows) {
      throw new Error(`The number of rows in the data does not match the number of rows in the range. The data has ${values?.length} but the range has ${this.numRows}.`);
    }
    values.forEach((r, i) => {
      if (!Array.isArray(r) || r.length !== this.numCols) {
        throw new Error(`The number of columns in the data does not match the number of columns in the range. The data has ${r?.length} but the range has ${this.numCols}.`);
      }
      const target = (this.sheet.rows[this.row - 1 + i] ??= []);
      r.forEach((v, j) => {
        // As in Sheets: a number written into a cell formatted as Plain text is stored as text.
        if (typeof v === 'number' && (target.numFormats?.[this.col - 1 + j] ?? this.sheet.formats[this.col + j]) === '@') v = String(v);
        target[this.col - 1 + j] = v;
        if (target.formulas) delete target.formulas[this.col - 1 + j]; // as in Sheets: a typed value replaces a formula
        this.sheet.writes.push({ row: this.row + i, col: this.col + j, value: v });
      });
    });
    this.sheet.hooks.afterWrite?.(this.sheet, this);
    return this;
  }
  setValue(v) { return this.setValues(Array.from({ length: this.numRows }, () => Array(this.numCols).fill(v))); }
  // The value of a formula cell is not recalculated here: it keeps the value it had, as a test sets it.
  setFormulas(formulas) {
    if (!Array.isArray(formulas) || formulas.length !== this.numRows || formulas.some((r) => !Array.isArray(r) || r.length !== this.numCols)) {
      throw new Error('The number of rows or columns in the formulas does not match the range.');
    }
    formulas.forEach((r, i) => {
      const target = (this.sheet.rows[this.row - 1 + i] ??= []);
      r.forEach((f, j) => {
        if (typeof f !== 'string' || (f && f[0] !== '=')) throw new Error(`not a formula: ${f}`);
        (target.formulas ??= {})[this.col - 1 + j] = f;
        this.sheet.formulaWrites.push({ row: this.row + i, col: this.col + j, formula: f });
      });
    });
    this.sheet.hooks.afterWrite?.(this.sheet, this);
    return this;
  }
  setFormula(f) { return this.setFormulas(Array.from({ length: this.numRows }, () => Array(this.numCols).fill(f))); }
  clearContent() { return this.setValue(''); }
  // A number format belongs to a cell and moves with its row, as in Sheets. sheet.formats keeps
  // the last format given to each column as a whole (older tests read it).
  setNumberFormat(f) {
    if (this.row === 1 || this.numRows >= this.sheet.maxRows - 1) this.sheet.formats[this.col] = f;
    return this.setNumberFormats(Array.from({ length: this.numRows }, () => Array(this.numCols).fill(f)), true);
  }
  setNumberFormats(grid, quiet) {
    if (this.sheet.failFormats) throw new Error('You are trying to edit a protected cell or object.'); // a test's protected column
    if (!Array.isArray(grid) || grid.length !== this.numRows || grid.some((r) => !Array.isArray(r) || r.length !== this.numCols)) {
      throw new Error('The number of rows or columns in the formats does not match the range.');
    }
    grid.forEach((r, i) => {
      const target = this.sheet.rows[this.row - 1 + i];
      if (!target) return; // an empty row past the data: the column format below stands for it
      r.forEach((f, j) => { formatsOf(target)[this.col - 1 + j] = f; });
    });
    if (!quiet) this.sheet.formatWrites.push({ row: this.row, col: this.col, numRows: this.numRows, numCols: this.numCols });
    return this;
  }
  getNumberFormat() { return this.getNumberFormats()[0][0]; }
  getNumberFormats() {
    return Array.from({ length: this.numRows }, (_, i) =>
      Array.from({ length: this.numCols }, (_, j) => this.sheet.rows[this.row - 1 + i]?.numFormats?.[this.col - 1 + j] ?? this.sheet.formats[this.col + j] ?? DEFAULT_FORMAT));
  }
  setDataValidation(rule) { this.sheet.validations[this.col] = rule; return this; }
  setFontWeight() { return this; }
}

class FakeSheet {
  constructor(name, id, rows = [], { maxRows = 1000, maxColumns = 26 } = {}) {
    this.name = name;
    this.id = id;
    this.rows = rows.map((r) => r.slice());
    this.maxRows = Math.max(maxRows, this.rows.length);
    this.maxColumns = Math.max(maxColumns, ...this.rows.map((r) => r.length), 1);
    this.hidden = false;
    this.formats = {};
    this.validations = {};
    this.deleted = []; // [start, count] of every deleteRows call
    this.writes = []; // { row, col, value } of every cell written with setValues
    this.formulaWrites = []; // { row, col, formula } of every cell given a formula
    this.formatWrites = []; // { row, col, numRows, numCols } of every setNumberFormats call
    this.deletedColumns = []; // column number of every deleteColumn call
    this.hooks = {}; // shared with the env: afterRead, afterWrite, afterDelete
    this.costs = { deleteMs: 0 }; // shared with the env: clock time one deleteRows call takes
    this.clock = null;
  }
  getName() { return this.name; }
  getSheetId() { return this.id; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxColumns; }
  getLastRow() {
    for (let i = this.rows.length - 1; i >= 0; i--) if ((this.rows[i] ?? []).some((v) => !blank(v))) return i + 1;
    return 0;
  }
  getLastColumn() {
    let last = 0;
    for (const r of this.rows) for (let j = (r ?? []).length - 1; j >= last; j--) if (!blank(r[j])) { last = j + 1; break; }
    return last;
  }
  getRange(row, col, numRows = 1, numCols = 1) { return new FakeRange(this, row, col, numRows, numCols); }
  // A1 cells only ("J5"), as the script uses it: setNumberFormat on each, one formatWrites entry.
  getRangeList(a1s) {
    const sheet = this;
    const cells = a1s.map((a1) => {
      const m = /^([A-Z]+)(\d+)$/.exec(a1);
      if (!m) throw new Error(`fake getRangeList: unsupported ${a1}`);
      const col = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
      return sheet.getRange(Number(m[2]), col);
    });
    return {
      setNumberFormat(f) {
        if (sheet.failFormats) throw new Error('You are trying to edit a protected cell or object.');
        cells.forEach((c) => c.setNumberFormat(f));
        sheet.formatWrites.push({ rangeList: a1s.slice(), format: f });
        return this;
      },
    };
  }
  insertRowsAfter(after, howMany) { this.maxRows += howMany; return this; }
  insertColumnsAfter(after, howMany) { this.maxColumns += howMany; return this; }
  deleteRows(start, howMany) {
    if (start < 1 || start + howMany - 1 > this.maxRows) throw new Error('Those rows are out of bounds.');
    if (this.maxRows - howMany < 2) throw new Error('Sorry, it is not possible to delete all non-frozen rows.');
    this.rows.splice(start - 1, howMany);
    this.maxRows -= howMany;
    this.deleted.push([start, howMany]);
    if (this.clock) this.clock.ms += this.costs.deleteMs;
    this.hooks.afterDelete?.(this, start, howMany);
    return this;
  }
  deleteRow(row) { return this.deleteRows(row, 1); }
  // Everything to the right moves left, with its format, validation and formulas. One call
  // deletes all the columns or none. A test makes it fail the way a protected tab would by
  // setting sheet.refuseColumnDelete to the error text.
  deleteColumns(start, howMany) {
    if (this.refuseColumnDelete) throw new Error(this.refuseColumnDelete);
    if (!(start >= 1) || !(howMany >= 1) || start + howMany - 1 > this.maxColumns) throw new Error('Those columns are out of bounds.');
    if (this.maxColumns - howMany < 1) throw new Error('Sorry, it is not possible to delete all columns.');
    const moved = (key, base) => (key < base ? key : key >= base + howMany ? key - howMany : null); // null = deleted
    const shift = (map, base) => Object.fromEntries(Object.entries(map).map(([k, v]) => [moved(Number(k), base), v]).filter(([k]) => k !== null));
    for (const r of this.rows) {
      if (!r) continue;
      if (r.formulas) r.formulas = shift(r.formulas, start - 1); // formulas are keyed from 0
      if (r.numFormats) r.numFormats = shift(r.numFormats, start - 1);
      if (r.length >= start) r.splice(start - 1, howMany);
    }
    this.formats = shift(this.formats, start);
    this.validations = shift(this.validations, start);
    this.maxColumns -= howMany;
    for (let c = start; c < start + howMany; c++) this.deletedColumns.push(c);
    return this;
  }
  deleteColumn(col) { return this.deleteColumns(col, 1); }
  appendRow(values) {
    const at = this.getLastRow();
    if (at + 1 > this.maxRows) this.maxRows = at + 1;
    this.rows[at] = values.slice();
    return this;
  }
  clearContents() { this.rows = []; return this; }
  hideSheet() { this.hidden = true; return this; }
  setFrozenRows() { return this; }
  activate() { return this; }
}

class FakeSpreadsheet {
  constructor() { this.sheets = []; this.nextId = 100; this.toasts = []; this.deletedSheets = []; this.hooks = {}; this.costs = { deleteMs: 0 }; this.clock = null; }
  add(name, rows, opts) {
    const s = new FakeSheet(name, this.nextId++, rows, opts);
    Object.assign(s, { hooks: this.hooks, costs: this.costs, clock: this.clock });
    this.sheets.push(s);
    return s;
  }
  getSheets() { return this.sheets.slice(); }
  // The tab the owner has open. A test sets it with env.open(name).
  getActiveSheet() { return this.active ?? this.sheets[0] ?? null; }
  getSheetByName(name) { return this.sheets.find((s) => s.name === name) ?? null; }
  insertSheet(name) {
    if (this.getSheetByName(name)) throw new Error(`A sheet with the name "${name}" already exists.`);
    return this.add(name, []);
  }
  deleteSheet(sheet) {
    const at = this.sheets.indexOf(sheet);
    if (at < 0) throw new Error('Sheet not found.');
    if (this.sheets.length < 2) throw new Error("You can't remove all the sheets in a document.");
    this.sheets.splice(at, 1);
    this.deletedSheets.push(sheet.name);
    if (this.active === sheet) this.active = null;
  }
  getSpreadsheetTimeZone() { return 'Asia/Singapore'; }
  toast(message) { this.toasts.push(String(message)); }
}

// One row of the listings tab, in the real column order.
// The default prices already follow the 88 rule (2,500 + 3,500 = 6,000, sold at 6,088).
export function puppy(id, url, { breed = 'Cavoodle', dob = '', age = '', price = 2500, markup = 6088, half = 3044 } = {}) {
  const row = HEADERS.map(() => '');
  const set = (h, v) => { row[HEADERS.indexOf(h)] = v; };
  set('Puppy ID', id); set('Breed', breed); set('Age', age); set('Date of Birth', dob); set('Gender', 'Male');
  set('Price', price); set('Image URL', 'https://img.example/p.jpg'); set('Listing URL', url); set('Website', 'Test');
  set('Mark Up Price', markup); set('50% Price', half); set('Notes', 'For Reservation Only'); set('Button', `https://wa.me/0?text=${id}`); set('Origin', 'Australia');
  return row;
}

export function page(title, status = 200) { return { status, body: `<html><head><title>${title}</title></head><body></body></html>` }; }

// Builds a spreadsheet, the service stand-ins and a V8 context holding the built script.
// web: { [url]: { status, body, location } }. Unknown URLs answer 404.
// leftTabs sit to the left of the listings tab, extraTabs to its right.
export function makeEnv({ rows = [], today = '2026-11-26', web = {}, liveTab = 'Sheet1', maxColumns = HEADERS.length, extraTabs = [], leftTabs = [], headers = HEADERS } = {}) {
  const clock = { ms: Date.parse(`${today}T05:30:00+08:00`) };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(clock.ms); else super(...args); }
    static now() { return clock.ms; }
  }

  const ss = new FakeSpreadsheet();
  ss.clock = clock;
  for (const [name, tabRows] of leftTabs) ss.add(name, tabRows);
  const live = liveTab === null ? null : ss.add(liveTab, [headers, ...rows], { maxRows: rows.length + 6, maxColumns });
  for (const [name, tabRows] of extraTabs) ss.add(name, tabRows);

  const env = { books: {}, opened: [], ss, live, clock, web: { ...web }, requests: [], mails: [], triggers: [], menus: [], alerts: [], answer: 'YES', logs: [], fetchMs: 300, hooks: ss.hooks, costs: ss.costs };

  const shift = (d) => new RealDate(d.getTime() + 8 * 3600e3).toISOString(); // Asia/Singapore, no DST
  const Utilities = {
    sleep(ms) { clock.ms += ms; },
    formatDate(d, tz, fmt) {
      if (tz !== 'Asia/Singapore') throw new Error(`unexpected time zone ${tz}`);
      const iso = shift(d);
      return fmt.replace('yyyy', iso.slice(0, 4)).replace('MM', iso.slice(5, 7)).replace('dd', iso.slice(8, 10)).replace('HH', iso.slice(11, 13)).replace('mm', iso.slice(14, 16));
    },
  };
  const UrlFetchApp = {
    fetch(url, options = {}) {
      if (options.followRedirects !== false) throw new Error('fetch must not follow redirects by itself');
      if (options.muteHttpExceptions !== true) throw new Error('fetch must mute HTTP exceptions');
      if (options.headers && Object.keys(options.headers).some((h) => /user-agent/i.test(h))) throw new Error('never set a user agent');
      env.requests.push(url);
      clock.ms += env.fetchMs;
      const hit = env.web[url];
      if (hit && hit.throws) throw new Error(hit.throws);
      const res = hit ?? { status: 404, body: '<title>Page not found</title>' };
      return {
        getResponseCode: () => res.status,
        getContentText: () => res.body ?? '',
        getHeaders: () => res.headers ?? (res.location ? { Location: res.location } : {}),
      };
    },
  };
  // Two separate locks, as in Apps Script. heldByOther stands for another execution
  // (a different script file in the same project, say) holding the lock right now.
  const locks = { script: { held: false, heldByOther: false }, document: { held: false, heldByOther: false } };
  const lockOf = (state) => ({
    tryLock(ms) {
      if (typeof ms !== 'number') throw new Error('tryLock needs a timeout in milliseconds');
      if (state.held || state.heldByOther) return false;
      state.held = true;
      return true;
    },
    releaseLock() { state.held = false; },
  });
  const trigger = (handler, kind) => ({ handler, kind, getHandlerFunction: () => handler });
  const ScriptApp = {
    WeekDay: { MONDAY: 'MONDAY' },
    getProjectTriggers: () => env.triggers.slice(),
    deleteTrigger(t) { env.triggers.splice(env.triggers.indexOf(t), 1); },
    newTrigger(handler) {
      const spec = { handler, kind: '' };
      const b = {
        timeBased() { spec.kind = 'time'; return b; },
        everyDays(n) { spec.everyDays = n; return b; },
        everyHours(n) { spec.everyHours = n; return b; },
        onWeekDay(d) { spec.weekDay = d; return b; },
        atHour(h) { spec.hour = h; return b; },
        inTimezone(tz) { spec.tz = tz; return b; },
        forSpreadsheet(s) { spec.kind = 'spreadsheet'; spec.ss = s; return b; },
        onEdit() { spec.kind = 'edit'; return b; },
        create() { const t = Object.assign(trigger(handler, spec.kind), spec); env.triggers.push(t); return t; },
      };
      return b;
    },
  };
  const sandbox = {
    Date: FakeDate,
    console: { log: (...a) => env.logs.push(a.join(' ')), warn: (...a) => env.logs.push(a.join(' ')), error: (...a) => env.logs.push(a.join(' ')) },
    SpreadsheetApp: {
      // Another workbook, by its link. A test adds one with env.addBook(url, tabs).
      openByUrl(url) {
        const book = env.books[String(url)];
        if (!book) throw new Error('Unexpected error while getting the method or property openByUrl on object SpreadsheetApp.');
        env.opened.push(String(url));
        return book;
      },
      getActive: () => ss,
      getActiveSpreadsheet: () => ss,
      flush() {},
      newDataValidation() {
        const rule = { values: null, allowInvalid: null };
        const b = { requireValueInList(v) { rule.values = Array.from(v); return b; }, setAllowInvalid(x) { rule.allowInvalid = x; return b; }, build: () => rule };
        return b;
      },
      getUi() {
        return {
          ButtonSet: { YES_NO: 'YES_NO' },
          Button: { YES: 'YES', NO: 'NO' },
          // A question put to the owner. A test answers with env.answer ('YES' unless set).
          alert(title, prompt, buttons) {
            if (buttons !== 'YES_NO') throw new Error('alert needs a title, a prompt and ui.ButtonSet.YES_NO');
            env.alerts.push({ title, prompt });
            return env.answer;
          },
          createMenu(name) {
            const menu = { name, items: [] };
            const b = { addItem(label, fn) { menu.items.push({ label, fn }); return b; }, addSeparator() { return b; }, addToUi() { env.menus.push(menu); } };
            return b;
          },
        };
      },
    },
    UrlFetchApp,
    Utilities,
    ScriptApp,
    LockService: {
      getScriptLock: () => lockOf(locks.script),
      getDocumentLock: () => (env.noDocumentLock ? null : lockOf(locks.document)), // null outside a document
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.test' }) },
    MailApp: { sendEmail(to, subject, body) { env.mails.push({ to, subject, body }); } },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(buildText(), context, { filename: 'overseas-freshness.gs' });
  env.gs = context;

  // ---- helpers for the tests ----
  env.addBook = (url, tabs) => { const book = new FakeSpreadsheet(); for (const [name, tabRows] of tabs) book.add(name, tabRows); env.books[url] = book; return book; };
  env.format = (id, name, sheet = env.live) => env.rowOf(id, sheet).numFormats?.[env.col(name, sheet)] ?? sheet.formats[env.col(name, sheet) + 1] ?? DEFAULT_FORMAT;
  env.setFormat = (id, name, f) => { formatsOf(env.rowOf(id))[env.col(name)] = f; };
  env.locks = locks;
  env.noDocumentLock = false;
  env.addTrigger = (handler, kind = 'time') => { const t = trigger(handler, kind); env.triggers.push(t); return t; }; // a timer another script made
  env.tab = (name) => ss.getSheetByName(name);
  env.open = (name) => { ss.active = ss.getSheetByName(name); if (!ss.active) throw new Error(`no tab ${name}`); return ss.active; }; // the owner clicks a tab
  env.headers = (sheet = env.live) => (sheet.rows[0] ?? []).map(String);
  // By exact heading; failing that, by the same heading spelled another way ("Puppy ID" finds "PuppyID-").
  env.col = (name, sheet = env.live) => {
    const all = env.headers(sheet);
    let i = all.indexOf(name);
    if (i < 0) i = all.findIndex((h) => loose(h) === loose(name));
    if (i < 0) throw new Error(`no column ${name} on ${sheet.name}`);
    return i;
  };
  env.data = (sheet = env.live) => sheet.rows.slice(1).filter((r) => (r ?? []).some((v) => !blank(v)));
  env.ids = (sheet = env.live) => env.data(sheet).map((r) => String(r[env.col('Puppy ID', sheet)]));
  env.rowOf = (id, sheet = env.live) => { const r = sheet.rows.find((x, i) => i > 0 && String(x?.[env.col('Puppy ID', sheet)]) === String(id)); if (!r) throw new Error(`no row ${id} on ${sheet.name}`); return r; };
  env.get = (id, name, sheet = env.live) => { const v = env.rowOf(id, sheet)[env.col(name, sheet)]; return blank(v) ? '' : v; };
  env.set = (id, name, value) => { env.rowOf(id)[env.col(name)] = value; };
  // A formula lives on its row, so it moves with the row when rows above are deleted.
  env.setFormula = (id, name, formula) => { const r = env.rowOf(id); (r.formulas ??= {})[env.col(name)] = formula; };
  env.append = (row) => { const padded = env.headers().map((_, i) => row[i] ?? ''); env.live.appendRow(padded); };
  // What an insert, a sort or another writer does to the tab while the script is working.
  env.insertAtTop = (row) => { env.live.rows.splice(1, 0, env.headers().map((_, i) => row[i] ?? '')); env.live.maxRows += 1; };
  env.archive = () => { const a = env.tab('Archive'); return env.data(a).map((r) => ({ id: String(r[env.col('Puppy ID', a)]), reason: r[env.col('Reason', a)], on: r[env.col('Archived On', a)] })); };
  env.table = (name) => { const t = env.tab(name); const h = env.headers(t); return env.data(t).map((r) => Object.fromEntries(h.map((k, i) => [k, blank(r[i]) ? '' : r[i]]))); };
  env.lastLog = () => env.table('Freshness log').at(-1);
  env.setting = (key, value) => { const t = env.tab('Freshness settings'); const r = t.rows.find((x) => x?.[0] === key); if (!r) throw new Error(`no setting ${key}`); if (value !== undefined) r[1] = value; return r[1]; };
  env.nextDay = (n = 1) => { clock.ms = Date.parse(`${env.today()}T05:30:00+08:00`) + n * 86400e3; };
  env.today = () => shift(new RealDate(clock.ms)).slice(0, 10);
  env.listingRequests = () => env.requests.filter((u) => !/\/robots\.txt$/.test(u));
  env.requestedHosts = () => [...new Set(env.requests.map((u) => new URL(u).hostname.replace(/^www\./, '')))];
  env.neverFetched = () => env.requestedHosts().every((h) => !NEVER_FETCH.test(h));
  env.editEvent = (id, name) => ({ range: env.live.getRange(env.live.rows.indexOf(env.rowOf(id)) + 1, env.col(name) + 1) });
  return env;
}
