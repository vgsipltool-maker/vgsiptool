/**
 * Minimal in-memory stand-ins for the Google Apps Script services the backend touches.
 * They enforce two rules the real platform cannot enforce for us, so tests catch violations:
 *   - any sheet write outside LockService.getScriptLock() throws
 *   - text-formatted ('@') cells are the only protection against "=formula" injection, so a
 *     formula-looking string written to a non-text cell is recorded as a leak
 * `state.failOn` lets a test crash the next write to a named sheet (simulates a timeout mid-save).
 */
const crypto = require('crypto');

const MULTI_IDS = { SALES: '1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM', RAW_MATERIAL: '1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0', PRODUCTION: '1OonLfJcWk044h9wiMmQj_8BSvhD88qOaaMio7AJW__0',
  PACKING: '1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec', DISPATCH: '1NWN8pxmNbk_-RZ--ZrjTI5hPjo9oM9psnjzNMpync3k', FINISHED_GOODS: '1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs', ADMIN: '15wCmvPlI7jf7LqYhEGvc4MSVvNc01tvV0r_u-hcfi5M' };

/** createMockEnv({ multi: true }) builds seven independent spreadsheets with the real ids; env.ss then looks up a tab across all seven (so older tests keep working). */
function createMockEnv(opts) {
  opts = opts || {};
  const state = { lockHeld: false, lockDeny: 0, enforceLock: false, failOn: null, leaks: [], writes: 0,
    fixedNow: null, webAppUrl: 'https://script.google.com/macros/s/AKfycbzTESTDEPLOYMENT/exec', html: { Index: '<script>/*__BOOT__*/</script><body>app</body>' }, props: {}, cache: new Map(), files: {}, folders: { FOLDER1: [] }, alerts: [] };

  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.cell(this.r + i, this.c + j)); out.push(row); }
      return out;
    }
    getValue() { return this.sh.cell(this.r, this.c); }
    setValues(v) {
      this.sh.guard();
      if (state.failOn && state.failOn.sheet === this.sh.name) { state.failOn = null; throw new Error('SIMULATED CRASH writing ' + this.sh.name); }
      for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) {
        const val = v[i][j], fmt = this.sh.fmt(this.r + i, this.c + j);
        if (typeof val === 'string' && /^[=+\-@]/.test(val) && fmt !== '@') state.leaks.push(this.sh.name + '!' + (this.r + i) + ',' + (this.c + j));
        this.sh.set(this.r + i, this.c + j, val);
      }
      state.writes++; return this;
    }
    setNumberFormats(f) { this.sh.guard(); for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.setFmt(this.r + i, this.c + j, f[i][j]); return this; }
    setNumberFormat(f) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.setFmt(this.r + i, this.c + j, f); return this; }
    setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
  }
  class Sheet {
    constructor(name) { this.name = name; this.grid = []; this.formats = {}; }
    guard() { if (state.enforceLock && !state.lockHeld) throw new Error('WRITE OUTSIDE LOCK on ' + this.name); }
    cell(r, c) { const row = this.grid[r - 1]; const v = row ? row[c - 1] : undefined; return v === undefined ? '' : v; }
    set(r, c, v) { while (this.grid.length < r) this.grid.push([]); const row = this.grid[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v; }
    fmt(r, c) { return this.formats[r + ',' + c]; }
    setFmt(r, c, f) { this.formats[r + ',' + c] = f; }
    getLastRow() { for (let i = this.grid.length; i > 0; i--) if (this.grid[i - 1].some(x => x !== '' && x !== undefined)) return i; return 0; }
    getLastColumn() { let m = 0; this.grid.forEach(r => r.forEach((x, i) => { if (x !== '' && x !== undefined && i + 1 > m) m = i + 1; })); return m; }
    getMaxRows() { return 1000; }
    getName() { return this.name; }
    getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
    getProtections() { return this.protections || []; }
    deleteRows(start, count) { this.guard(); this.grid.splice(start - 1, count); }
    setFrozenRows() {} setColumnWidths() {} hideColumns() {}
    protect() { const p = { setDescription() { return this; }, setWarningOnly() { return this; } }; (this.protections = this.protections || []).push(p); return p; }
  }
  class Spreadsheet {
    constructor(id, name) { this.id = id || 'SS1'; this.name = name || 'VGSIPL ERP Data'; this.sheets = [new Sheet('Sheet1')]; }
    getId() { return this.id; }
    getName() { return this.name; }
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
    getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
    insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
    getSheets() { return this.sheets; }
    deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
  }
  const books = {}, byId = {};   // multi mode: department key -> Spreadsheet, id -> Spreadsheet
  let ss;
  if (opts.multi) {
    const NAMES = { SALES: 'Sales', RAW_MATERIAL: 'Raw Material', PRODUCTION: 'Production', PACKING: 'Packing', DISPATCH: 'Dispatch', FINISHED_GOODS: 'Finished Goods', ADMIN: 'Administration' };
    Object.keys(MULTI_IDS).forEach(k => { books[k] = new Spreadsheet(MULTI_IDS[k], 'VGS FLOW ' + NAMES[k]); byId[MULTI_IDS[k]] = books[k]; });
    // a federated view: finds a tab in whichever of the seven files holds it (read-only convenience for tests)
    ss = { getSheetByName: (n) => { for (const k of Object.keys(books)) { const s = books[k].getSheetByName(n); if (s) return s; } return null; },
      getSheets: () => [].concat(...Object.keys(books).map(k => books[k].sheets)),
      deleteSheet: (sh) => { Object.keys(books).forEach(k => books[k].deleteSheet(sh)); }, getId: () => MULTI_IDS.ADMIN, getName: () => 'VGS FLOW Administration' };
  } else ss = new Spreadsheet();
  let nextId = 1, nextFolder = 2, clock = 1000;
  state.triggers = []; state.folderFiles = {}; state.books = books; state.byId = byId; state.trashed = [];
  const cloneBook = (src, name) => {
    const c = new Spreadsheet('COPY' + (nextId++) + '_' + src.id.slice(0, 6), name);
    c.sheets = src.sheets.map(sh => { const n = new Sheet(sh.name); n.grid = sh.grid.map(r => r.slice()); n.formats = Object.assign({}, sh.formats); return n; });
    byId[c.id] = c; return c;
  };
  const fileOf = (book, folderId) => { const f = { book, created: ++clock, trashed: false };
    return { getId: () => book.id, getName: () => book.name, getDateCreated: () => ({ getTime: () => f.created }), setTrashed: (v) => { f.trashed = v; if (v) state.trashed.push(book.id); }, _f: f, _folder: folderId }; };
  const folderObj = (id, name) => ({ getId: () => id, getName: () => name || id,
    createFile: (blob) => { const fid = 'F' + Object.keys(state.files).length; state.files[fid] = { name: blob.name, mime: blob.mime, data: blob.data, folder: id }; return { getId: () => fid }; },
    getFiles: () => { const list = (state.folderFiles[id] || []).filter(x => !x._f.trashed); let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; } });

  const bytes = (x) => Array.isArray(x) ? x : Array.from(Buffer.from(String(x)));
  const buf = (a) => Buffer.from(a.map(b => b & 255));
  const signed = (b) => Array.from(b).map(x => x > 127 ? x - 256 : x);
  const pad = (n) => String(n).padStart(2, '0');

  const globals = {
    SpreadsheetApp: { getActiveSpreadsheet: () => opts.multi ? books.ADMIN : ss,
      openById: (id) => { if (!opts.multi) return ss; if (state.denyOpen && state.denyOpen.indexOf(id) >= 0) throw new Error('You do not have access to ' + id); if (!byId[id]) throw new Error('Unable to open ' + id); return byId[id]; },
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      getUi: () => ({ alert: (m) => state.alerts.push(m), createMenu: () => ({ addItem() { return this; }, addSeparator() { return this; }, addToUi() {} }) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => state.props[k] || null, setProperty: (k, v) => { state.props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => state.cache.has(k) ? state.cache.get(k) : null, put: (k, v) => state.cache.set(k, v), remove: (k) => state.cache.delete(k) }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { if (state.lockDeny > 0) { state.lockDeny--; return false; } if (state.lockHeld) throw new Error('DOUBLE LOCK'); state.lockHeld = true; return true; },
      releaseLock: () => { state.lockHeld = false; } }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz, f) => {
        const t = new Date((state.fixedNow || d).getTime() + 330 * 60000), y = t.getUTCFullYear(), mo = pad(t.getUTCMonth() + 1), da = pad(t.getUTCDate());
        return f === 'yyyy-MM-dd' ? `${y}-${mo}-${da}` : `${y}-${mo}-${da}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}+05:30`;
      },
      newBlob: (data, mime, name) => ({ data: bytes(data), mime, name, getBytes() { return this.data; } }),
      base64Decode: (s) => signed(Buffer.from(s, 'base64')),
      base64Encode: (x) => buf(bytes(x)).toString('base64'),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', buf(bytes(k))).update(buf(bytes(v))).digest())
    },
    MailApp: { sendEmail: (o) => { if (state.mailFail) throw new Error('Service invoked too many times'); (state.mails = state.mails || []).push(o); } },
    HtmlService: { createHtmlOutputFromFile: (n) => ({ getContent: () => state.html[n] || '' }),
      createHtmlOutput: (h) => ({ html: h, setTitle() { return this; }, addMetaTag() { return this; } }) },
    ScriptApp: { getService: () => ({ getUrl: () => state.webAppUrl }), getProjectTriggers: () => state.triggers.map(t => ({ getHandlerFunction: () => t.fn })),
      newTrigger: (fn) => { const t = { fn }; const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => { state.triggers.push(t); return t; } }; return b; } },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@vgs.test' }) },
    DriveApp: {
      createFolder: (name) => { const first = !state.firstFolder; state.firstFolder = true; const id = first ? 'FOLDER1' : 'FOLDER' + (nextFolder++); if (first) state.folders.CREATED = []; state.folders[id] = state.folders[id] || []; return folderObj(id, name); },
      getFolderById: (id) => { if (!(id in state.folders)) throw new Error('No such folder ' + id); return folderObj(id); },
      getFileById: (id) => {
        if (byId[id]) { const bk = byId[id]; return Object.assign(fileOf(bk), { makeCopy: (name, folder) => {
          if (state.copyFail && state.copyFail.indexOf(id) >= 0) throw new Error('Service error: Drive');
          const c = cloneBook(bk, name), fo = fileOf(c, folder && folder.getId && folder.getId()); fo._f.created = ++clock;
          const fid = folder && folder.getId ? folder.getId() : 'ROOT'; (state.folderFiles[fid] = state.folderFiles[fid] || []).push(fo); return fo; } }); }
        const f = state.files[id]; if (!f) throw new Error('No such file');
        return { getParents: () => { let done = false; return { hasNext: () => !done, next: () => { done = true; return { getId: () => f.folder }; } }; },
          getName: () => f.name, getMimeType: () => f.mime, getBlob: () => ({ getBytes: () => f.data }) };
      }
    }
  };
  return { state, ss, globals };
}
module.exports = { createMockEnv, MULTI_IDS };
