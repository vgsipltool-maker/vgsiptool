/**
 * VGS FLOW — Supabase -> Google Sheets mirror endpoint (Apps Script web app).
 *
 * The VGS FLOW server calls this web app (a signed POST) whenever data changed in the app. This script writes those changes into the matching tab of the
 * matching spreadsheet, so the sheets always show what the app holds. It is the second half of the sync (SheetSync.gs is the first: sheet -> app).
 *
 * Put this file in the SAME Apps Script project as SheetSync.gs. It defines doPost(e), which Apps Script requires to be called exactly that; everything else
 * starts with "sheetMirror". Deploy it as a web app (sheets-sync/README.md): Execute as: Me; Who has access: Anyone. The signature, not the address, is what
 * protects it: a request without the correct MIRROR_SECRET signature is refused before anything is read or written.
 *
 * What it will and will not do:
 *  - writes only the columns the server sends (the app's own columns), as plain text, so a value like "=IMPORTXML(...)" can never run as a formula;
 *  - leaves every other column of the tab alone; adds a missing header at the right; never deletes a column;
 *  - never overwrites a cell that a person edited in the sheet and that has not been synced yet (the row is skipped and the server tries again);
 *  - only touches the spreadsheets listed below, never any other file.
 */

var SHEETMIRROR = {
  SKEW_MS: 5 * 60 * 1000,
  /** The seven spreadsheets (override with the Script property MIRROR_SHEETS as JSON {"SALES": "id", ...}). */
  SHEETS: {
    SALES: '1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM', RAW_MATERIAL: '1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0', PRODUCTION: '1OonLfJcWk044h9wiMmQj_8BSvhD88qOaaMio7AJW__0',
    PACKING: '1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec', DISPATCH: '1NWN8pxmNbk_-RZ--ZrjTI5hPjo9oM9psnjzNMpync3k', FINISHED_GOODS: '1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs',
    ADMIN: '15wCmvPlI7jf7LqYhEGvc4MSVvNc01tvV0r_u-hcfi5M'
  },
  FORMAT_TEXT: '@',
  FORMAT_NUMBER: '0.#########',
  APPEND_LOOKBACK: 2000     // an append-only tab: how many of the newest rows are checked so a retried delivery never adds a row twice
};

/* ------------------------------------------------------------------------------------------------------------------------------ entry point */
function doPost(e) {
  var out;
  try { out = sheetMirrorHandle_(e); }
  catch (err) { out = { ok: false, error: { message: String(err && err.message || err) } }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function sheetMirrorConfig_() {
  var p = PropertiesService.getScriptProperties(), secret = p.getProperty('MIRROR_SECRET'), ids = SHEETMIRROR.SHEETS;
  if (!secret || secret.length < 24) throw new Error('MIRROR_SECRET is not set (at least 24 characters) in the Script properties.');
  if (p.getProperty('MIRROR_SHEETS')) { try { ids = JSON.parse(p.getProperty('MIRROR_SHEETS')); } catch (e) { throw new Error('MIRROR_SHEETS is not valid JSON.'); } }
  return { secret: secret, ids: ids };
}
function sheetMirrorHex_(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) { var b = bytes[i] & 255; s += (b < 16 ? '0' : '') + b.toString(16); } return s; }
function sheetMirrorSame_(a, b) { if (String(a).length !== String(b).length) return false; var d = 0; for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

function sheetMirrorHandle_(e) {
  var cfg = sheetMirrorConfig_();
  var env = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  var ts = Number(env.ts);
  if (!isFinite(ts) || Math.abs(new Date().getTime() - ts) > SHEETMIRROR.SKEW_MS) return { ok: false, error: { code: 'STALE', message: 'The request is too old or the clock is wrong.' } };
  var want = sheetMirrorHex_(Utilities.computeHmacSha256Signature(env.ts + '.' + env.data, cfg.secret));
  if (!sheetMirrorSame_(want, String(env.sig || ''))) return { ok: false, error: { code: 'SIGNATURE', message: 'Bad signature.' } };
  var p = JSON.parse(env.data), allowed = false;
  Object.keys(cfg.ids).forEach(function (k) { if (cfg.ids[k] === p.spreadsheet_id) allowed = true; });
  if (!allowed) return { ok: false, error: { code: 'SPREADSHEET', message: 'This spreadsheet is not one of the mirrored ones.' } };
  if (!p.tab || !p.headers || !p.key) return { ok: false, error: { code: 'BAD_REQUEST', message: 'tab, headers and key are required.' } };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: { code: 'BUSY', message: 'Another write is in progress.' } };
  try { return sheetMirrorApply_(p); } finally { lock.releaseLock(); }
}

/* ------------------------------------------------------------------------------------------------------------------------------ helpers */
/** Canonical text of a cell, the same recipe as the server's: blank is '', numbers lose trailing zeros, booleans are TRUE/FALSE. */
function sheetMirrorNorm_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Kolkata', "yyyy-MM-dd'T'HH:mm:ssXXX");
  return String(v).trim();
}
function sheetMirrorCoerce_(v, type) { if (v === null || v === undefined || v === '') return ''; return type === 'n' ? Number(v) : String(v); }

/* ------------------------------------------------------------------------------------------------------------------------------ the work */
function sheetMirrorApply_(p) {
  var book = SpreadsheetApp.openById(p.spreadsheet_id), sheet = book.getSheetByName(p.tab), created = false, added = [];
  if (!sheet) { sheet = book.insertSheet(p.tab); created = true; sheet.getRange(1, 1, 1, p.headers.length).setValues([p.headers]); try { sheet.setFrozenRows(1); } catch (e) { /* cosmetic */ } }

  /* headers: find each managed column; add a missing one at the right (never remove or move anything) */
  var lastCol = Math.max(sheet.getLastColumn(), 1), head = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  p.headers.forEach(function (h) { if (head.indexOf(h) < 0) { head.push(h); sheet.getRange(1, head.length).setValue(h); added.push(h); } });
  var pos = p.headers.map(function (h) { return head.indexOf(h); });                       // sheet column (0-based) of every managed column
  var order = []; pos.forEach(function (c, i) { order.push({ c: c, i: i }); }); order.sort(function (a, b) { return a.c - b.c; });
  var runs = [];                                                                          // consecutive sheet columns written in one call; other columns are never touched
  order.forEach(function (o) { var r = runs[runs.length - 1]; if (r && o.c === r.c0 + r.cols.length) r.cols.push(o.i); else runs.push({ c0: o.c, cols: [o.i] }); });

  var lastRow = sheet.getLastRow(), nData = Math.max(lastRow - 1, 0);
  var res = { ok: true, applied: { updated: 0, appended: 0, deleted: 0 }, skipped: [], created: created, added_headers: added };
  var keyIdx = p.key.map(function (k) { return p.headers.indexOf(k); });
  function keyOfVals(vals) { return keyIdx.map(function (i) { return sheetMirrorNorm_(vals[i]); }).join('|'); }
  function formats(count, run) { var row = run.cols.map(function (i) { return p.types[i] === 'n' ? SHEETMIRROR.FORMAT_NUMBER : SHEETMIRROR.FORMAT_TEXT; }), out = []; for (var n = 0; n < count; n++) out.push(row); return out; }
  function put(startRow, rowsOfVals) {                                                   // rowsOfVals: arrays aligned to p.headers
    if (!rowsOfVals.length) return;
    runs.forEach(function (run) {
      var rng = sheet.getRange(startRow, run.c0 + 1, rowsOfVals.length, run.cols.length);
      rng.setNumberFormats(formats(rowsOfVals.length, run));                              // text format FIRST: a string can then never be parsed as a formula or a date
      rng.setValues(rowsOfVals.map(function (vals) { return run.cols.map(function (i) { return sheetMirrorCoerce_(vals[i], p.types[i]); }); }));
    });
  }

  /* ---- append-only tabs: just add the new rows (checking the newest rows so a retried delivery cannot add one twice) ---- */
  if (p.append) {
    var have = {};
    if (nData > 0) {
      var n = Math.min(nData, SHEETMIRROR.APPEND_LOOKBACK), first = 2 + nData - n, cols = keyIdx.map(function (i) { return sheet.getRange(first, pos[i] + 1, n, 1).getValues(); });
      for (var r = 0; r < n; r++) have[cols.map(function (c) { return sheetMirrorNorm_(c[r][0]); }).join('|')] = 1;
    }
    var fresh = []; (p.upserts || []).forEach(function (u) { if (!have[u.k]) fresh.push(u.v); });
    put(lastRow + 1, fresh); res.applied.appended = fresh.length;
    return res;
  }

  /* ---- other tabs: read the managed columns once, change rows in memory, write back only the span that changed ---- */
  var blocks = runs.map(function (run) { return nData > 0 ? sheet.getRange(2, run.c0 + 1, nData, run.cols.length).getValues() : []; });
  var rowIndex = {}, rowVals = function (ri) { var vals = new Array(p.headers.length); runs.forEach(function (run, k) { run.cols.forEach(function (hi, j) { vals[hi] = blocks[k][ri][j]; }); }); return vals; };
  for (var i = 0; i < nData; i++) { var k0 = keyOfVals(rowVals(i)); if (k0 !== '' && rowIndex[k0] === undefined) rowIndex[k0] = i; }

  var guard = (p.guard || []).map(function (g) { return p.headers.indexOf(g); }), minRi = -1, maxRi = -1, fresh2 = [], inBatch = {};
  (p.upserts || []).forEach(function (u) {
    var ri = rowIndex[u.k];
    if (ri === undefined) { if (!inBatch[u.k]) { inBatch[u.k] = 1; fresh2.push(u.v); } return; }
    if (guard.length) {                                                                   // a person's unsynced edit is never overwritten
      var cur = rowVals(ri), skip = false;
      guard.forEach(function (gi, j) {
        var now = sheetMirrorNorm_(cur[gi]), next = sheetMirrorNorm_(u.v[gi]), expected = (u.x && !p.initial) ? u.x[j] : null;
        if (now === next) return;                                                         // the sheet already shows the new value
        if (expected === null || now !== expected) skip = true;                           // first delivery, or the sheet differs from what we last wrote = an edit
      });
      if (skip) { res.skipped.push(u.k); return; }
    }
    runs.forEach(function (run, k) { run.cols.forEach(function (hi, j) { blocks[k][ri][j] = sheetMirrorCoerce_(u.v[hi], p.types[hi]); }); });
    if (minRi < 0 || ri < minRi) minRi = ri; if (ri > maxRi) maxRi = ri; res.applied.updated++;
  });

  if (minRi >= 0) {                                                                       // write back only rows minRi..maxRi
    runs.forEach(function (run, k) {
      var span = blocks[k].slice(minRi, maxRi + 1), rng = sheet.getRange(2 + minRi, run.c0 + 1, span.length, run.cols.length);
      rng.setNumberFormats(formats(span.length, run)); rng.setValues(span);
    });
  }
  put(lastRow + 1, fresh2); res.applied.appended = fresh2.length;

  /* ---- rows the app no longer has (deleted there), bottom-up so row numbers stay valid ---- */
  var del = []; (p.deletes || []).forEach(function (k) { if (rowIndex[k] !== undefined) del.push(rowIndex[k]); });
  del.sort(function (a, b) { return b - a; }).forEach(function (ri) { sheet.deleteRow(2 + ri); res.applied.deleted++; });
  return res;
}

/* ------------------------------------------------------------------------------------------------------------------------------ set-up check (run by hand) */
/** Checks the set-up without writing anything: secret present, all seven spreadsheets reachable. Read the result in the log. */
function sheetMirrorSelfTest() {
  var cfg = sheetMirrorConfig_(), out = [];
  Object.keys(cfg.ids).forEach(function (k) { try { var b = SpreadsheetApp.openById(cfg.ids[k]); out.push('OK   ' + k + ': ' + b.getName()); } catch (e) { out.push('FAIL ' + k + ': ' + String(e && e.message || e)); } });
  out.push('MIRROR_SECRET: present (' + cfg.secret.length + ' characters)');
  console.log(out.join('\n')); return out.join('\n');
}
