/**
 * VGS FLOW — Google Sheets -> Supabase sync agent (Apps Script).
 *
 * Watches the MASTER-DATA tabs of your Google Sheets and sends their contents to the VGS FLOW server, which applies the edits through the app's own rules
 * and reports back. Nothing else in the sheets is read or sent. Edits flow ONE WAY: sheet -> Supabase. The agent only writes back to the sheet to
 * (a) fill in the ID the server assigned to a row you added, and (b) mark a cell the server rejected (red background + a note with the reason).
 *
 * Paste this file into an Apps Script project that can open the four spreadsheets (your existing one is fine; every name here starts with "sheetSync"
 * so nothing collides). Then follow sheets-sync/README.md: set the two Script properties, run sheetSyncInstall() once.
 */

var SHEETSYNC = {
  /** tab -> { sheet: the spreadsheet it lives in, key: id column, editable: columns people may change }. Must match server/src/sheet-sync.js (a test checks it). */
  TABS: {
    Customers: { sheet: 'SALES', key: 'customer_id', editable: ['customer_name', 'brand_name', 'city', 'contact_person', 'phone', 'gstin', 'email', 'rate_per_cbm', 'status', 'billing_address', 'delivery_address', 'payment_terms'] },
    Supplier_Master: { sheet: 'RAW_MATERIAL', key: 'supplier_id', editable: ['supplier_name', 'contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms', 'remarks', 'status'] },
    RM_Categories: { sheet: 'RAW_MATERIAL', key: 'category_id', editable: ['category_name', 'short_code', 'status'] },
    FG_Store_Locations: { sheet: 'FINISHED_GOODS', key: 'location_id', editable: ['location_name', 'location_code', 'status', 'warehouse', 'zone', 'rack', 'description'] },
    Outbox_Configuration_Master: { sheet: 'PACKING', key: 'config_id', editable: ['config_name', 'pad_length_mm', 'pad_width_mm', 'pad_thickness_mm', 'outbox_length_mm', 'outbox_width_mm', 'outbox_height_mm', 'pads_per_outbox', 'active', 'notes'] }
  },
  /** The spreadsheet ids (the same four your app used). Can be overridden with the Script property SYNC_SHEETS (JSON). */
  SHEETS: { SALES: '1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM', RAW_MATERIAL: '1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0', PACKING: '1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec', FINISHED_GOODS: '1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs' },
  FULL_SWEEP_MINUTES: 10,      // every tab is re-sent at least this often, so a missed event (deleted row, pasted range, failed call) is caught
  ERROR_COLOUR: '#fde2e2',
  ALERT_AFTER_FAILURES: 5
};

/* ------------------------------------------------------------------------------------------------------------------------------ configuration */
function sheetSyncProps_() { return PropertiesService.getScriptProperties(); }
function sheetSyncConfig_() {
  var p = sheetSyncProps_(), url = p.getProperty('SYNC_URL'), secret = p.getProperty('SYNC_SECRET'), ids = SHEETSYNC.SHEETS;
  if (!url || !/^https:\/\//.test(url)) throw new Error('Set the Script property SYNC_URL to the https address of your server, e.g. https://flow.example.com/sync/sheets');
  if (!secret || secret.length < 24) throw new Error('Set the Script property SYNC_SECRET to the same SYNC_SECRET as the server (at least 24 characters).');
  try { if (p.getProperty('SYNC_SHEETS')) ids = JSON.parse(p.getProperty('SYNC_SHEETS')); } catch (e) { throw new Error('SYNC_SHEETS is not valid JSON.'); }
  return { url: url, secret: secret, ids: ids };
}
function sheetSyncTabsOf_(spreadsheetId, cfg) {
  var out = []; Object.keys(SHEETSYNC.TABS).forEach(function (t) { if (cfg.ids[SHEETSYNC.TABS[t].sheet] === spreadsheetId) out.push(t); }); return out;
}

/* ------------------------------------------------------------------------------------------------------------------------------ signing + sending */
function sheetSyncHex_(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) { var b = bytes[i] & 255; s += (b < 16 ? '0' : '') + b.toString(16); } return s; }

/** Sends one snapshot. Returns { status, body } and never throws for an unreachable server. */
function sheetSyncPost_(cfg, snapshot) {
  var body = JSON.stringify(snapshot), ts = String(new Date().getTime());
  var sig = sheetSyncHex_(Utilities.computeHmacSha256Signature(ts + '.' + body, cfg.secret));
  var r;
  try { r = UrlFetchApp.fetch(cfg.url, { method: 'post', contentType: 'application/json', payload: body, headers: { 'X-Sync-Timestamp': ts, 'X-Sync-Signature': sig }, muteHttpExceptions: true }); }
  catch (e) { return { status: 0, body: { ok: false, error: { message: String(e && e.message || e) } } }; }
  var parsed; try { parsed = JSON.parse(r.getContentText()); } catch (e2) { parsed = { ok: false, error: { message: 'The server answer was not readable.' } }; }
  return { status: r.getResponseCode(), body: parsed };
}

/* ------------------------------------------------------------------------------------------------------------------------------ reading a tab */
function sheetSyncCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Kolkata', "yyyy-MM-dd'T'HH:mm:ssXXX");
  if (v === null || v === undefined) return '';
  return v;
}
/** Reads the tab and keeps only what the server needs: the key column and the editable columns, and only rows that hold something. */
function sheetSyncRead_(sheet, tab) {
  var def = SHEETSYNC.TABS[tab], values = sheet.getDataRange().getValues(); if (!values.length) return null;
  var head = values[0].map(String), want = [def.key].concat(def.editable), pos = [], missing = [];
  want.forEach(function (c) { var i = head.indexOf(c); if (i < 0) missing.push(c); pos.push(i); });
  if (missing.length) return { error: 'The tab "' + tab + '" is missing the column(s): ' + missing.join(', ') + '. Do not rename or delete header cells.' };
  var rows = [], rowNumbers = [];
  for (var r = 1; r < values.length; r++) {
    var out = pos.map(function (i) { return sheetSyncCell_(values[r][i]); });
    if (out.every(function (x) { return x === ''; })) continue;                     // Google keeps ~1000 empty formatted rows
    rows.push(out); rowNumbers.push(r + 1);
  }
  return { headers: want, rows: rows, rowNumbers: rowNumbers, headRow: head };
}

/* ------------------------------------------------------------------------------------------------------------------------------ one tab, end to end */
/** mode: 'normal' (default) or 'dry' (the server reports what it WOULD do and writes nothing). Returns the server's answer, or null when nothing was sent. */
function sheetSyncTab_(cfg, spreadsheetId, tab, email, mode) {
  var ss = SpreadsheetApp.openById(spreadsheetId), sheet = ss.getSheetByName(tab); if (!sheet) return null;
  var data = sheetSyncRead_(sheet, tab); if (!data) return null;
  if (data.error) { sheetSyncNoteError_(data.error); return null; }
  var res = sheetSyncPost_(cfg, { spreadsheet_id: spreadsheetId, tab: tab, headers: data.headers, rows: data.rows, edited_by: email || '', mode: mode || 'normal' });
  if (res.status !== 200 || !res.body || res.body.ok !== true) { sheetSyncNoteError_('Sync of ' + tab + ' failed (' + res.status + '): ' + (res.body && res.body.error && res.body.error.message || 'no answer')); return null; }
  sheetSyncRecordOk_();
  if (mode !== 'dry') sheetSyncApply_(sheet, tab, data, res.body, spreadsheetId);
  return res.body;
}

/** Writes back what the server decided: assigned ids for new rows, red notes for rejected cells (cleared again once fixed). */
function sheetSyncApply_(sheet, tab, data, body, spreadsheetId) {
  var def = SHEETSYNC.TABS[tab], head = data.headRow, keyCol = head.indexOf(def.key) + 1, sent = {};
  data.rowNumbers.forEach(function (n, i) { sent[n] = data.rows[i]; });
  /* new rows: put the assigned id into the id cell, but only if that row still holds what we sent (the person may have inserted or sorted rows meanwhile) */
  (body.assigned || []).forEach(function (a) {
    var wanted = sent[a.row]; if (!wanted) return;
    var target = sheetSyncFindRow_(sheet, head, def, wanted, a.row); if (target) sheet.getRange(target, keyCol).setValue(a.id);
  });
  /* rejected cells */
  var propKey = 'PAINTED:' + spreadsheetId + ':' + tab, old = []; try { old = JSON.parse(sheetSyncProps_().getProperty(propKey) || '[]'); } catch (e) { old = []; }
  var now = [];
  (body.rejected || []).forEach(function (rj) {
    var c = rj.column ? head.indexOf(rj.column) + 1 : keyCol; if (c < 1) c = keyCol;
    var cell = sheet.getRange(rj.row, c); cell.setBackground(SHEETSYNC.ERROR_COLOUR); cell.setNote('VGS FLOW did not apply this change:\n' + rj.message); now.push(rj.row + ',' + c);
  });
  old.forEach(function (rc) { if (now.indexOf(rc) < 0) { var p = rc.split(','), cell = sheet.getRange(Number(p[0]), Number(p[1])); cell.setBackground(null); cell.setNote(''); } });
  sheetSyncProps_().setProperty(propKey, JSON.stringify(now));
}
/** The row where the sent values now live (normally the same row number), or 0. Never writes into a row that holds something else. */
function sheetSyncFindRow_(sheet, head, def, wanted, row) {
  var cols = [def.key].concat(def.editable).map(function (c) { return head.indexOf(c); }), values = sheet.getDataRange().getValues();
  function same(r) { for (var i = 1; i < cols.length; i++) { if (String(sheetSyncCell_(values[r][cols[i]])) !== String(wanted[i])) return false; } return String(values[r][cols[0]]) === ''; }
  if (values[row - 1] && same(row - 1)) return row;
  for (var r = 1; r < values.length; r++) { if (same(r)) return r + 1; }
  return 0;
}

/* ------------------------------------------------------------------------------------------------------------------------------ failures */
function sheetSyncNoteError_(message) {
  var p = sheetSyncProps_(), n = Number(p.getProperty('SYNC_FAILS') || 0) + 1; p.setProperty('SYNC_FAILS', String(n)); p.setProperty('SYNC_LAST_ERROR', message + ' (' + new Date().toISOString() + ')');
  try { console.error(message); } catch (e) { /* no console */ }
  var last = Number(p.getProperty('SYNC_ALERTED_AT') || 0), now = new Date().getTime();
  if (n >= SHEETSYNC.ALERT_AFTER_FAILURES && now - last > 3600000) {                  // at most one alert email per hour
    try { MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'VGS FLOW sheet sync is failing', 'The Google Sheets to VGS FLOW sync has failed ' + n + ' times in a row.\n\nLast error: ' + message + '\n\nEdits in the sheets are NOT reaching the app until this is fixed.'); p.setProperty('SYNC_ALERTED_AT', String(now)); } catch (e2) { /* mail unavailable */ }
  }
}
function sheetSyncRecordOk_() { var p = sheetSyncProps_(); if (p.getProperty('SYNC_FAILS')) { p.setProperty('SYNC_FAILS', '0'); p.deleteProperty('SYNC_LAST_ERROR'); } }

/* ------------------------------------------------------------------------------------------------------------------------------ running one tab safely */
/** Takes the script lock so two events never sync at once; if it is busy the tab is remembered and the next minute tick sends it. */
function sheetSyncRequest_(spreadsheetId, tab, email) {
  var lock = LockService.getScriptLock(), cfg;
  try { cfg = sheetSyncConfig_(); } catch (e) { sheetSyncNoteError_(e.message); return; }
  if (!lock.tryLock(20000)) { sheetSyncMarkDirty_(spreadsheetId, tab); return; }
  try { sheetSyncTab_(cfg, spreadsheetId, tab, email, 'normal'); } catch (e2) { sheetSyncNoteError_('Sync of ' + tab + ' stopped: ' + String(e2 && e2.message || e2)); }
  finally { lock.releaseLock(); }
}
function sheetSyncMarkDirty_(spreadsheetId, tab) { var c = CacheService.getScriptCache(), list = []; try { list = JSON.parse(c.get('SYNC_DIRTY') || '[]'); } catch (e) { list = []; } var k = spreadsheetId + '|' + tab; if (list.indexOf(k) < 0) list.push(k); c.put('SYNC_DIRTY', JSON.stringify(list), 21600); }

/* ------------------------------------------------------------------------------------------------------------------------------ trigger handlers (names must stay as they are) */
/** A person edited a cell (installable trigger). */
function sheetSyncOnEdit(e) {
  try {
    var sheet = e.range.getSheet(), tab = sheet.getName(); if (!SHEETSYNC.TABS[tab]) return;                   // any other tab: ignore, send nothing
    var email = ''; try { email = (e.user && e.user.getEmail && e.user.getEmail()) || Session.getActiveUser().getEmail(); } catch (x) { email = ''; }
    sheetSyncRequest_(e.source.getId(), tab, email);
  } catch (err) { sheetSyncNoteError_('onEdit: ' + String(err && err.message || err)); }
}
/** Rows inserted or removed, or a bigger change (installable trigger): re-send every synced tab of that spreadsheet. */
function sheetSyncOnChange(e) {
  try {
    var id = e.source.getId(), cfg = sheetSyncConfig_(), tabs = sheetSyncTabsOf_(id, cfg);
    var email = ''; try { email = Session.getActiveUser().getEmail(); } catch (x) { email = ''; }
    tabs.forEach(function (t) { sheetSyncRequest_(id, t, email); });
  } catch (err) { sheetSyncNoteError_('onChange: ' + String(err && err.message || err)); }
}
/** Every minute: send tabs that were busy, and every FULL_SWEEP_MINUTES re-send everything (the safety net). */
function sheetSyncTick() {
  var cfg; try { cfg = sheetSyncConfig_(); } catch (e) { sheetSyncNoteError_(e.message); return; }
  var c = CacheService.getScriptCache(), p = sheetSyncProps_(), todo = [], now = new Date().getTime();
  try { todo = JSON.parse(c.get('SYNC_DIRTY') || '[]'); } catch (e2) { todo = []; } c.remove('SYNC_DIRTY');
  if (now - Number(p.getProperty('SYNC_LAST_SWEEP') || 0) >= SHEETSYNC.FULL_SWEEP_MINUTES * 60000) {
    todo = []; Object.keys(SHEETSYNC.TABS).forEach(function (t) { todo.push(cfg.ids[SHEETSYNC.TABS[t].sheet] + '|' + t); }); p.setProperty('SYNC_LAST_SWEEP', String(now));
  }
  todo.forEach(function (k) { var i = k.indexOf('|'); sheetSyncRequest_(k.slice(0, i), k.slice(i + 1), 'scheduled sweep'); });
}

/* ------------------------------------------------------------------------------------------------------------------------------ set-up (run these by hand from the Apps Script editor) */
/** Installs the triggers: edit + change on each of the four spreadsheets, and the one-minute tick. Safe to run again (it replaces its own triggers). */
function sheetSyncInstall() {
  var cfg = sheetSyncConfig_(), mine = { sheetSyncOnEdit: 1, sheetSyncOnChange: 1, sheetSyncTick: 1 };
  ScriptApp.getProjectTriggers().forEach(function (t) { if (mine[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t); });
  var done = {};
  Object.keys(SHEETSYNC.TABS).forEach(function (t) {
    var id = cfg.ids[SHEETSYNC.TABS[t].sheet]; if (!id || done[id]) return; done[id] = 1;
    var ss = SpreadsheetApp.openById(id);
    ScriptApp.newTrigger('sheetSyncOnEdit').forSpreadsheet(ss).onEdit().create();
    ScriptApp.newTrigger('sheetSyncOnChange').forSpreadsheet(ss).onChange().create();
  });
  ScriptApp.newTrigger('sheetSyncTick').timeBased().everyMinutes(1).create();
  return 'Installed for ' + Object.keys(done).length + ' spreadsheet(s). Next: run sheetSyncDryRun() to see what would happen, then sheetSyncNow().';
}
/** Asks the server what it WOULD do with every synced tab right now. Changes nothing anywhere. Read the result under View > Logs / Executions. */
function sheetSyncDryRun() {
  var cfg = sheetSyncConfig_(), out = [];
  Object.keys(SHEETSYNC.TABS).forEach(function (t) {
    var body = sheetSyncTab_(cfg, cfg.ids[SHEETSYNC.TABS[t].sheet], t, 'dry run', 'dry');
    out.push(t + ': ' + (body ? JSON.stringify(body.summary) + (body.rejected.length ? ' REJECTED: ' + JSON.stringify(body.rejected.slice(0, 5)) : '') : 'NOT SENT (see SYNC_LAST_ERROR in Script properties)'));
  });
  console.log(out.join('\n')); return out.join('\n');
}
/** Sends every synced tab now (the first run records each tab as a baseline and changes nothing in the database). */
function sheetSyncNow() {
  var cfg = sheetSyncConfig_(), out = [];
  Object.keys(SHEETSYNC.TABS).forEach(function (t) {
    var body = sheetSyncTab_(cfg, cfg.ids[SHEETSYNC.TABS[t].sheet], t, 'manual run', 'normal');
    out.push(t + ': ' + (body ? body.mode + ' ' + JSON.stringify(body.summary) : 'NOT SENT'));
  });
  console.log(out.join('\n')); return out.join('\n');
}
/** Optional: puts a warning-only protection on every column people should not edit (ids, versions, keys, created/updated stamps). */
function sheetSyncProtect() {
  var cfg = sheetSyncConfig_(), n = 0;
  Object.keys(SHEETSYNC.TABS).forEach(function (t) {
    var def = SHEETSYNC.TABS[t], sheet = SpreadsheetApp.openById(cfg.ids[def.sheet]).getSheetByName(t); if (!sheet) return;
    var head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
    head.forEach(function (h, i) { if (def.editable.indexOf(h) < 0) { var pr = sheet.getRange(1, i + 1, sheet.getMaxRows(), 1).protect(); pr.setDescription('Managed by VGS FLOW; edits here are ignored.'); pr.setWarningOnly(true); n++; } });
  });
  return 'Protected ' + n + ' system column(s) (warning only).';
}
/** Switches the sync off completely. */
function sheetSyncUninstall() {
  var mine = { sheetSyncOnEdit: 1, sheetSyncOnChange: 1, sheetSyncTick: 1 }, n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) { if (mine[t.getHandlerFunction()]) { ScriptApp.deleteTrigger(t); n++; } });
  return 'Removed ' + n + ' trigger(s). The sheets are no longer synced.';
}
