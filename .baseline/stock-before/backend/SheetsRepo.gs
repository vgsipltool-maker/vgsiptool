/**
 * VGSIPL Sales — SheetsRepo.gs
 * Google Sheets storage layer. The Service holds a script-wide lock around every
 * write, so this layer assumes exclusive access while it runs.
 *
 * Google Sheets has no transactions, so a multi-sheet save follows one rule: write the detail rows first
 * (tagged with the new items_version), then write the header row LAST. The header row is the COMMIT POINT:
 * readers only trust detail rows whose items_version equals the header's. A crash at any step therefore
 * leaves the previous committed version of the record readable and the half-written rows invisible.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

VGS.SheetsRepo = function (ss) {
  var NUM = VGS.NUMERIC_COLS, SCHEMA = VGS.SCHEMA;
  var tables = {};   // per-execution cache of sheet handles and header maps
  var cache = {};    // per-execution cache of whole-sheet reads; cleared on every write and whenever the script lock is taken

  function fmtDate(v) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) return Utilities.formatDate(v, VGS.CONST.TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
    return v.toISOString();
  }
  function fmtDay(v) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) return Utilities.formatDate(v, VGS.CONST.TZ, 'yyyy-MM-dd');
    return v.toISOString().slice(0, 10);
  }

  function table(name) {
    if (tables[name]) return tables[name];
    var sh = ss.getSheetByName(name);
    if (!sh) throw VGS.Err('SETUP', 'Sheet "' + name + '" is missing. Run VGSIPL Sales > 1. Set up from the spreadsheet menu.');
    var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
    var idx = {};
    head.forEach(function (h, i) { idx[h] = i; });
    SCHEMA[name].forEach(function (c) {
      if (idx[c] === undefined) throw VGS.Err('SETUP', 'Sheet "' + name + '" has no column "' + c + '". Do not rename or delete header cells.');
    });
    return (tables[name] = { name: name, sh: sh, idx: idx, width: head.length, cols: SCHEMA[name] });
  }

  function readAll(name) {
    if (cache[name]) return cache[name];
    return (cache[name] = readAllRaw(name));
  }
  function unpack(t, row, rowNum) {
    var o = { _row: rowNum }, blank = true;
    t.cols.forEach(function (c) {
      var v = row[t.idx[c]];
      if (v !== '' && v !== null && v !== undefined) blank = false;
      if (NUM[c]) o[c] = (v === '' || v === null || v === undefined) ? 0 : Number(v);
      else if (v instanceof Date) o[c] = /(_at|last_login|timestamp)$/.test(c) ? fmtDate(v) : fmtDay(v);
      else o[c] = (v === null || v === undefined) ? '' : String(v);
    });
    return blank ? null : o;
  }
  function readAllRaw(name) {
    var t = table(name), last = t.sh.getLastRow();
    if (last < 2) return [];
    var vals = t.sh.getRange(1, 1, last, t.width).getValues(), out = [];
    for (var r = 1; r < vals.length; r++) { var o = unpack(t, vals[r], r + 1); if (o) out.push(o); }
    return out;
  }
  function readLast(name) {
    if (cache[name]) { var c = cache[name]; return c.length ? c[c.length - 1] : null; }
    var t = table(name), n = t.sh.getLastRow();
    if (n < 2) return null;
    return unpack(t, t.sh.getRange(n, 1, 1, t.width).getValues()[0], n);
  }
  function strip(o) { var c = Object.assign({}, o); delete c._row; return c; }

  /** Build the cell array and per-cell number formats ('@' forces text so "=..." is never evaluated). */
  function pack(t, obj) {
    var vals = new Array(t.width), fmts = new Array(t.width);
    for (var i = 0; i < t.width; i++) { vals[i] = ''; fmts[i] = '@'; }
    t.cols.forEach(function (c) {
      var v = obj[c], i = t.idx[c];
      if (NUM[c]) { vals[i] = (v === '' || v === undefined || v === null) ? '' : Number(v); fmts[i] = '0.#########'; }
      else vals[i] = (v === undefined || v === null) ? '' : (typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
    });
    return { vals: vals, fmts: fmts };
  }
  /** What a later read of this row would return (numbers stay numbers, everything else becomes text). Keeps the read cache exact without re-reading the sheet. */
  function norm(t, obj, rowNum) {
    var o = { _row: rowNum };
    t.cols.forEach(function (c) {
      var v = obj[c];
      if (NUM[c]) o[c] = (v === '' || v === undefined || v === null) ? 0 : Number(v);
      else o[c] = (v === undefined || v === null) ? '' : (typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
    });
    return o;
  }
  /** Test hook: after every write, the cache must equal a fresh read of the sheet. */
  function verify(name) {
    if (!VGS.DEBUG_CACHE_VERIFY || !cache[name]) return;
    var fresh = JSON.stringify(readAllRaw(name)), mine = JSON.stringify(cache[name]);
    if (fresh !== mine) throw new Error('READ CACHE DIVERGED from sheet ' + name + '\nfresh: ' + fresh.slice(0, 400) + '\ncache: ' + mine.slice(0, 400));
  }
  function appendRows(name, objs) {
    if (!objs.length) return;
    var t = table(name), start = t.sh.getLastRow() + 1, packed = objs.map(function (o) { return pack(t, o); });
    try {
      var rng = t.sh.getRange(start, 1, packed.length, t.width);
      rng.setNumberFormats(packed.map(function (p) { return p.fmts; }));
      rng.setValues(packed.map(function (p) { return p.vals; }));
    } catch (e) { delete cache[name]; throw e; }
    if (cache[name]) objs.forEach(function (o, i) { cache[name].push(norm(t, o, start + i)); });
    verify(name);
  }
  function writeRow(name, rowNum, obj) {
    var t = table(name), p = pack(t, obj);
    try {
      var rng = t.sh.getRange(rowNum, 1, 1, t.width);
      rng.setNumberFormats([p.fmts]); rng.setValues([p.vals]);
    } catch (e) { delete cache[name]; throw e; }
    if (cache[name]) { for (var i = 0; i < cache[name].length; i++) if (cache[name][i]._row === rowNum) { cache[name][i] = norm(t, obj, rowNum); break; } }
    verify(name);
  }
  function upsert(name, keyCol, obj) {
    var hit = readAll(name).filter(function (r) { return r[keyCol] === obj[keyCol]; })[0];
    if (hit) writeRow(name, hit._row, obj); else appendRows(name, [obj]);
  }
  /** Delete the given row numbers, bottom-up, collapsing contiguous runs into one call. */
  function deleteRowNums(name, rowNums) {
    if (!rowNums.length) return;
    var t = table(name), rows = rowNums.slice().sort(function (a, b) { return b - a; }), i = 0;
    try {
      while (i < rows.length) {
        var end = rows[i], j = i;
        while (j + 1 < rows.length && rows[j + 1] === rows[j] - 1) j++;
        t.sh.deleteRows(rows[j], end - rows[j] + 1);
        i = j + 1;
      }
    } catch (e) { delete cache[name]; throw e; }
    if (cache[name]) {
      var gone = {}, asc = rows.slice().reverse(); rows.forEach(function (r) { gone[r] = 1; });
      cache[name] = cache[name].filter(function (o) { return !gone[o._row]; }).map(function (o) {
        var below = 0; for (var k = 0; k < asc.length && asc[k] < o._row; k++) below++;
        o._row -= below; return o;
      });
    }
    verify(name);
  }

  var repo = {};

  /** Generic access to any tab. */
  repo.t = function (name) {
    return {
      all: function () { return readAll(name).map(strip); },
      insert: function (rows) { appendRows(name, rows); },
      save: function (keyCol, obj) { upsert(name, keyCol, obj); },
      saveMany: function (keyCol, objs) {
        if (!objs.length) return;
        var have = {}; readAll(name).forEach(function (r) { have[r[keyCol]] = r._row; });
        var fresh = [];
        objs.forEach(function (o) { if (have[o[keyCol]]) writeRow(name, have[o[keyCol]], o); else fresh.push(o); });
        appendRows(name, fresh);
      },
      /** Delete every row for which fn(row) is true; returns how many were removed. */
      purge: function (fn) {
        var rows = readAll(name).filter(function (r) { return fn(strip(r)); }).map(function (r) { return r._row; });
        deleteRowNums(name, rows); return rows.length;
      },
      last: function () { var o = readLast(name); return o ? strip(o) : null; }
    };
  };
  repo.invalidate = function () { cache = {}; };

  repo.users = {
    all: function () { return readAll('Users').map(strip); },
    byId: function (id) { return repo.users.all().filter(function (u) { return u.user_id === id; })[0] || null; },
    byEmail: function (e) { return repo.users.all().filter(function (u) { return u.email.toLowerCase() === e; })[0] || null; },
    save: function (u) { upsert('Users', 'user_id', u); }
  };

  repo.counters = {
    /** Returns the next number for `key`; never lower than `floor + 1`, so a damaged counter self-heals. */
    next: function (key, floor) {
      var row = readAll('Counters').filter(function (c) { return c.key === key; })[0];
      var v = Math.max(row ? row.value : 0, floor || 0) + 1;
      var rec = { key: key, value: v, updated_at: new Date().toISOString() };
      if (row) writeRow('Counters', row._row, rec); else appendRows('Counters', [rec]);
      return v;
    }
  };
  return repo;
};
