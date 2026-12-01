/* A mock of the Google services SheetMirror.gs uses (SpreadsheetApp, ContentService, LockService, PropertiesService, Utilities), faithful where it matters:
   cell values and number formats are kept per cell, getLastRow() only counts rows that hold something, ranges can reach past the data, deleteRow shifts rows up,
   and a text number-format keeps a string from ever being evaluated. Real Google behaviour (quotas, latency, authorisation) is NOT covered. */
const crypto = require('crypto');

function makeGoogle() {
  const g = { books: {}, props: {}, locked: false, mails: [] };
  const empty = (v) => v === '' || v === null || v === undefined;
  function sheetObj(book, name, grid) {
    const sh = { name, grid, fmt: {}, frozen: 0, writes: 0 };
    const width = () => Math.max(1, ...sh.grid.map((r) => r.length));
    const ensure = (r, c) => { while (sh.grid.length < r) sh.grid.push([]); const row = sh.grid[r - 1]; while (row.length < c) row.push(''); };
    sh.getName = () => name;
    sh.getLastColumn = () => { let w = 0; sh.grid.forEach((r) => { for (let i = r.length; i > 0; i--) if (!empty(r[i - 1])) { w = Math.max(w, i); break; } }); return w; };
    sh.getLastRow = () => { for (let i = sh.grid.length; i > 0; i--) if (sh.grid[i - 1].some((x) => !empty(x))) return i; return 0; };
    sh.getMaxRows = () => 1000; sh.setFrozenRows = (n) => { sh.frozen = n; };
    sh.getDataRange = () => sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), Math.max(sh.getLastColumn(), 1));
    sh.deleteRow = (r) => { sh.grid.splice(r - 1, 1); };
    sh.getRange = (r, c, nr, nc) => {
      nr = nr || 1; nc = nc || 1;
      return {
        getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { const v = (sh.grid[r - 1 + i] || [])[c - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); } return out; },
        setValues: (vals) => { sh.writes++; if (vals.length !== nr || vals.some((x) => x.length !== nc)) throw new Error('setValues: range is ' + nr + 'x' + nc + ' but data is ' + vals.length + 'x' + (vals[0] || []).length);
          vals.forEach((row, i) => row.forEach((v, j) => { ensure(r + i, c + j); const f = sh.fmt[(r + i) + ',' + (c + j)]; sh.grid[r - 1 + i][c - 1 + j] = (f === '@' && typeof v === 'string') ? v : (typeof v === 'string' && /^=/.test(v) ? '#FORMULA:' + v : v); })); },
        setNumberFormats: (f) => { if (f.length !== nr || f.some((x) => x.length !== nc)) throw new Error('setNumberFormats: wrong shape'); f.forEach((row, i) => row.forEach((x, j) => { sh.fmt[(r + i) + ',' + (c + j)] = x; })); },
        setValue: (v) => { ensure(r, c); sh.grid[r - 1][c - 1] = v; }
      };
    };
    return sh;
  }
  g.addBook = (id, tabs) => {
    const book = { id, sheets: {} };
    book.getId = () => id; book.getName = () => 'Book ' + id; book.getSheetByName = (n) => book.sheets[n] || null;
    book.insertSheet = (n) => { book.sheets[n] = sheetObj(book, n, []); return book.sheets[n]; };
    Object.keys(tabs || {}).forEach((n) => { book.sheets[n] = sheetObj(book, n, tabs[n]); }); g.books[id] = book; return book;
  };
  g.globals = {
    console, JSON, Date, Object, Array, String, Number, Math, isFinite,
    SpreadsheetApp: { openById: (id) => { if (!g.books[id]) throw new Error('No access to spreadsheet ' + id); return g.books[id]; } },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; }, getContent() { return t; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { if (g.locked) return false; return true; }, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in g.props ? g.props[k] : null), setProperty: (k, v) => { g.props[k] = String(v); }, deleteProperty: (k) => { delete g.props[k]; } }) },
    Utilities: {
      computeHmacSha256Signature: (v, k) => Array.from(crypto.createHmac('sha256', Buffer.from(String(k), 'utf8')).update(Buffer.from(String(v), 'utf8')).digest()).map((b) => (b > 127 ? b - 256 : b)),
      formatDate: (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 19) + '+05:30'
    }
  };
  return g;
}
module.exports = { makeGoogle };
