/**
 * VGS FLOW — Setup7.gs
 * Set-up, inspection, status, backup and restore for the seven-spreadsheet database (see DatabaseRouting.gs).
 *
 *   inspectSeven()      read-only: what setupAllSeven() WOULD do, per department. Run this first.
 *   setupAllSeven()     idempotent: creates missing tabs, writes headers only into EMPTY tabs, appends missing columns to existing tabs,
 *                       and REFUSES to touch a tab whose existing header conflicts with the schema (it reports it instead). Never deletes or
 *                       overwrites data, never creates a duplicate tab. Stores DATABASES_JSON, which switches the app to seven-file mode.
 *   backupAllSeven()    dated copy of every one of the seven files, logged, retained (14 newest per file), failures e-mailed.
 *   restoreTabFromBackup(db, tab, backupFileId, 'RESTORE <tab>')   restores ONE tab from a backup copy after saving the current state first.
 *   migrateSingleToSeven(sourceSpreadsheetId, true|false)          copies an old single-spreadsheet install into the seven files (dry run by default).
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

VGS.SCHEMA_VERSION = '2026.11.1';
VGS.BACKUP_KEEP = 14;

VGS._norm = function (s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); };

/** Compares an existing header row with the schema for one tab. Pure function (no Sheets calls) so it can be tested directly. */
VGS.compareHeader = function (existing, cols, hasData) {
  var have = existing.map(function (x) { return String(x === null || x === undefined ? '' : x).trim(); });
  var filled = have.filter(function (x) { return x !== ''; });
  if (!filled.length) return hasData ? { status: 'CONFLICT', note: 'The tab has data but no header row. Add the header row by hand (see the schema) or move the data.' } : { status: 'EMPTY' };
  var overlap = cols.filter(function (c) { return have.indexOf(c) >= 0; }), missing = cols.filter(function (c) { return have.indexOf(c) < 0; });
  var extras = filled.filter(function (h) { return cols.indexOf(h) < 0; });
  if (!overlap.length) return { status: 'CONFLICT', note: 'The existing header row does not match this tab\'s schema (found: ' + filled.slice(0, 6).join(', ') + (filled.length > 6 ? ', …' : '') + '). Nothing was changed.', extras: extras };
  var renamed = [];
  missing.forEach(function (m) { extras.forEach(function (x) { if (VGS._norm(x) === VGS._norm(m)) renamed.push(x + ' ≈ ' + m); }); });
  if (renamed.length) return { status: 'CONFLICT', note: 'Some columns look renamed (' + renamed.join('; ') + '). Rename them back to the exact schema names. Nothing was changed.', extras: extras };
  if (!missing.length) return { status: 'OK', extras: extras };
  return { status: 'APPEND', missing: missing, extras: extras };
};

/** Gives a real sheet room for `need` columns (a new Google sheet starts with 26). */
VGS._room = function (sh, need) { if (sh.getMaxColumns && sh.insertColumnsAfter && sh.getMaxColumns() < need) sh.insertColumnsAfter(sh.getMaxColumns(), need - sh.getMaxColumns()); };

VGS._formatCols = function (sh, cols, headNow, onlyThese) {
  var numeric = VGS.NUMERIC_COLS, maxRows = Math.max(sh.getMaxRows() - 1, 1);
  cols.forEach(function (c) {
    if (onlyThese && onlyThese.indexOf(c) < 0) return;
    var pos = headNow.indexOf(c); if (pos >= 0) sh.getRange(2, pos + 1, maxRows, 1).setNumberFormat(numeric[c] ? '0.#########' : '@');   // text cells can never run as formulas
  });
};

/** Looks at (and, unless dryRun, fixes) every tab of every workbook. Returns one report per department. */
VGS.provision = function (books, dryRun) {
  var report = [];
  VGS.DB_KEYS.forEach(function (k) {
    var book = books[k], rep = { key: k, name: VGS.DB_NAMES[k], spreadsheet_id: VGS.DATABASES[k], tabs_expected: 0, created: [], initialised: [], appended: [], ok: [], conflicts: [], unrecognised: [], misplaced: [], errors: [] };
    var owned = Object.keys(VGS.SCHEMA).filter(function (n) { return VGS.TAB_DB[n] === k; });
    rep.tabs_expected = owned.length;
    owned.forEach(function (name) {
      try {
        var cols = VGS.SCHEMA[name], sh = book.getSheetByName(name);
        if (!sh) {
          rep.created.push(name);
          if (!dryRun) {
            sh = book.insertSheet(name); VGS._room(sh, cols.length);
            sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold').setBackground('#082F49').setFontColor('#FFFFFF');
            sh.setFrozenRows(1); VGS._formatCols(sh, cols, cols); sh.setColumnWidths(1, cols.length, 130);
            sh.protect().setDescription('Managed by the VGS FLOW app. Edit through the app.').setWarningOnly(true);
            if (name === 'Users') sh.hideColumns(cols.indexOf('password_hash') + 1, 2);
            if (name === 'Customer_Banking') sh.hideColumns(cols.indexOf('account_enc') + 1, 1);
          }
          return;
        }
        var w = Math.max(sh.getLastColumn(), 1);
        var existing = sh.getRange(1, 1, 1, w).getValues()[0], hasRows = sh.getLastRow() > 1;
        var cmp = VGS.compareHeader(existing, cols, hasRows);
        if (cmp.status === 'EMPTY') {
          rep.initialised.push(name);
          if (!dryRun) {
            VGS._room(sh, cols.length); sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold').setBackground('#082F49').setFontColor('#FFFFFF');
            sh.setFrozenRows(1); VGS._formatCols(sh, cols, cols);
            var pr = sh.getProtections ? sh.getProtections(SpreadsheetApp.ProtectionType.SHEET) : [];
            if (!pr.length) sh.protect().setDescription('Managed by the VGS FLOW app. Edit through the app.').setWarningOnly(true);
          }
        } else if (cmp.status === 'CONFLICT') rep.conflicts.push({ tab: name, note: cmp.note });
        else if (cmp.status === 'APPEND') {
          rep.appended.push({ tab: name, columns: cmp.missing.slice() });
          if (!dryRun) {
            var at = existing.length; while (at > 0 && String(existing[at - 1]).trim() === '') at--;   // after the last used header cell
            VGS._room(sh, at + cmp.missing.length);
            sh.getRange(1, at + 1, 1, cmp.missing.length).setValues([cmp.missing]).setFontWeight('bold').setBackground('#082F49').setFontColor('#FFFFFF');   // header cells only: data rows stay as they are
            var now = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
            VGS._formatCols(sh, cols, now, cmp.missing);
          }
        } else rep.ok.push(name);
      } catch (e) { rep.errors.push({ tab: name, error: String(e && e.message || e) }); }
    });
    // tabs in this workbook that the schema does not place here
    book.getSheets().forEach(function (sh) {
      var n = sh.getName(); if (VGS.TAB_DB[n] === k) return;
      if (VGS.SCHEMA[n]) rep.misplaced.push({ tab: n, belongs_in: VGS.DB_NAMES[VGS.TAB_DB[n]] });
      else if (!(n === 'Sheet1' && sh.getLastRow() === 0)) rep.unrecognised.push(n);
    });
    if (!dryRun) { var d = book.getSheetByName('Sheet1'); if (d && book.getSheets().length > 1 && d.getLastRow() === 0 && !VGS.SCHEMA.Sheet1) { try { book.deleteSheet(d); } catch (e) { } } }
    rep.status = rep.errors.length ? 'ERRORS' : rep.conflicts.length ? 'CONFLICTS' : (dryRun && (rep.created.length || rep.initialised.length || rep.appended.length)) ? 'NEEDS_SETUP' : (rep.misplaced.length || rep.unrecognised.length ? 'OK_WITH_NOTES' : 'OK');
    report.push(rep);
  });
  return report;
};

VGS._reportText = function (report, title) {
  var out = [title];
  report.forEach(function (r) {
    out.push('', r.name + ' — ' + r.status + ' (' + r.tabs_expected + ' tabs)');
    if (r.created.length) out.push('  created: ' + r.created.join(', '));
    if (r.initialised.length) out.push('  header written into empty tab: ' + r.initialised.join(', '));
    if (r.appended.length) out.push('  columns appended: ' + r.appended.map(function (a) { return a.tab + ' (+' + a.columns.join(', ') + ')'; }).join('; '));
    r.conflicts.forEach(function (c) { out.push('  CONFLICT ' + c.tab + ': ' + c.note); });
    r.errors.forEach(function (c) { out.push('  ERROR ' + c.tab + ': ' + c.error); });
    r.misplaced.forEach(function (c) { out.push('  note: tab "' + c.tab + '" belongs in ' + c.belongs_in + ' (left as is)'); });
    if (r.unrecognised.length) out.push('  note: tabs not used by the app (left as is): ' + r.unrecognised.join(', '));
  });
  return out.join('\n');
};

/** Read-only dry run. */
function inspectSeven() {
  var books = VGS.openDatabases(VGS.DATABASES), report = VGS.provision(books, true);
  _say(VGS._reportText(report, 'Inspection only — nothing was changed.'));
  return report;
}

/** Idempotent set-up of all seven files. Safe to run again at any time. */
function setupAllSeven() {
  var props = PropertiesService.getScriptProperties(), books = VGS.openDatabases(VGS.DATABASES);
  var report = VGS.provision(books, false);
  var blocked = report.filter(function (r) { return r.conflicts.length || r.errors.length; }).length;
  props.setProperty('DATABASES_JSON', JSON.stringify(VGS.DATABASES));
  props.setProperty('SPREADSHEET_ID', VGS.DATABASES.ADMIN);
  var notes = [];
  if (!props.getProperty('DATA_KEY')) {
    props.setProperty('DATA_KEY', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
    notes.push('A data key was generated. Copy it somewhere safe (Project Settings > Script properties > DATA_KEY): without it saved bank account numbers cannot be read.');
  }
  if (!props.getProperty('ATTACHMENT_FOLDER_ID')) {
    var f = DriveApp.createFolder('VGS FLOW Attachments (private)'); props.setProperty('ATTACHMENT_FOLDER_ID', f.getId());
    notes.push('Created the private Drive folder "' + f.getName() + '". Do not share it.');
  }
  // schema versions + Super Admin upgrade (Administration workbook)
  try {
    var ctx = VGS.gasContext(), stamp = ctx.now();
    ctx.lock.run(function () {
      var t = ctx.repo.t('Schema_Versions'), have = {}; t.all().forEach(function (x) { have[x.tab] = x; });
      report.forEach(function (r) {
        Object.keys(VGS.SCHEMA).filter(function (n) { return VGS.TAB_DB[n] === r.key; }).forEach(function (n) {
          var bad = r.conflicts.some(function (c) { return c.tab === n; }) || r.errors.some(function (c) { return c.tab === n; });
          t.save('tab', { database: r.key, tab: n, schema_version: VGS.SCHEMA_VERSION, columns: VGS.SCHEMA[n].length, checked_at: stamp, note: bad ? 'NOT PROVISIONED: see set-up report' : (have[n] ? 'verified' : 'provisioned') });
        });
      });
    });
    var us = ctx.repo.users.all();
    if (us.length && !us.some(function (x) { return VGS.ACC.isSuper(x); })) {
      var first = us.filter(function (x) { return x.role === 'Admin' && x.status === 'Active'; })[0];
      if (first) { ctx.lock.run(function () { first.is_super = 'TRUE'; ctx.repo.users.save(first); VGS.audit(ctx, null, [{ module: 'Access', action: 'SUPER_ADMIN_SET', ref_type: 'User', ref_id: first.user_id, field: 'super admin', to: first.email, reason: 'set automatically for the earliest active Admin during upgrade' }]); }); notes.push('Super Admin set to ' + first.email + '.'); }
    }
  } catch (e) { notes.push('Could not record schema versions: ' + (e && e.message || e)); }
  _say(VGS._reportText(report, blocked ? 'Set-up finished WITH PROBLEMS in ' + blocked + ' workbook(s). Fix the CONFLICT lines and run again.' : 'Set-up complete. All seven workbooks are ready.') + (notes.length ? '\n\n' + notes.join('\n') : '') + '\n\nNext: create the administrator (menu 2), then Deploy > New deployment > Web app.');
  return { ready: blocked === 0, report: report };
}

/* =================================================== status =================================================== */
function showStatusSeven() {
  var p = PropertiesService.getScriptProperties(), lines = [], problems = [];
  var ids = null; try { ids = VGS.databaseIds(p); } catch (e) { problems.push(e.message); }
  lines.push('Mode: ' + (ids ? 'seven spreadsheets' : 'single spreadsheet (run setupAllSeven)'));
  if (ids) {
    var books = null; try { books = VGS.openDatabases(ids); } catch (e) { problems.push(e.message); }
    if (books) {
      var rep = VGS.provision(books, true);
      rep.forEach(function (r) { lines.push(r.name + ': ' + r.status); });
    }
  }
  lines.push('Data key: ' + (p.getProperty('DATA_KEY') ? 'present' : 'MISSING'), 'Attachment folder: ' + (p.getProperty('ATTACHMENT_FOLDER_ID') ? 'yes' : 'not set'),
    'Backups: ' + (p.getProperty('LAST_BACKUP_STATUS') || 'never run'), 'Backup schedule: ' + (VGS.backupTriggerInstalled() ? 'daily trigger installed' : 'NOT scheduled (run installBackupTrigger)'));
  lines.push('Web app address: ' + (function () { try { return ScriptApp.getService().getUrl() || 'not deployed yet'; } catch (e) { return 'not deployed yet'; } })());
  if (problems.length) lines.push('Problems: ' + problems.join('; '));
  _say(lines.join('\n'));
  return lines;
}

/* =================================================== backups =================================================== */
VGS.backupFolder = function (props) {
  var id = props.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder was deleted: make a new one below */ } }
  var f = DriveApp.createFolder('VGS FLOW Backups (private)'); props.setProperty('BACKUP_FOLDER_ID', f.getId()); return f;
};

/** Makes a dated copy of each of the seven files into the private backup folder. One file failing does not stop the others. Logs every copy. */
function backupAllSeven() {
  var props = PropertiesService.getScriptProperties(), ids = VGS.databaseIds(props) || VGS.DATABASES, folder = VGS.backupFolder(props), ctx = VGS.gasContext();
  var stamp = Utilities.formatDate(new Date(), VGS.CONST.TZ, 'yyyy-MM-dd HH.mm'), log = [], failed = [];
  VGS.DB_KEYS.forEach(function (k) {
    var row = { backup_id: 'BKP-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase(), started_at: ctx.now(), finished_at: '', status: '', database: k, file_id: '', file_name: '', message: '' };
    try {
      var src = DriveApp.getFileById(ids[k]), copy = src.makeCopy(VGS.DB_NAMES[k] + ' — backup ' + stamp, folder);
      row.file_id = copy.getId(); row.file_name = copy.getName(); row.status = 'Completed';
    } catch (e) { row.status = 'Failed'; row.message = String(e && e.message || e).slice(0, 300); failed.push(VGS.DB_NAMES[k] + ': ' + row.message); }
    row.finished_at = ctx.now(); log.push(row);
  });
  try { ctx.lock.run(function () { ctx.repo.t('Backup_Log').insert(log); }); } catch (e) { failed.push('Backup_Log could not be written: ' + (e && e.message || e)); }
  // retention: keep the newest VGS.BACKUP_KEEP copies of each file; older ones go to the Drive bin (recoverable for 30 days)
  var trashed = 0;
  try {
    var all = [], it = folder.getFiles();
    while (it.hasNext()) { var f = it.next(); all.push({ f: f, n: f.getName(), d: f.getDateCreated().getTime() }); }
    VGS.DB_KEYS.forEach(function (k) {
      all.filter(function (x) { return x.n.indexOf(VGS.DB_NAMES[k] + ' — backup ') === 0; }).sort(function (a, b) { return b.d - a.d; }).slice(VGS.BACKUP_KEEP).forEach(function (x) { x.f.setTrashed(true); trashed++; });
    });
  } catch (e) { failed.push('Retention clean-up failed: ' + (e && e.message || e)); }
  var summary = (failed.length ? 'FAILED ' : 'OK ') + stamp + ' — ' + (log.length - log.filter(function (r) { return r.status === 'Failed'; }).length) + '/7 copied' + (trashed ? ', ' + trashed + ' old copies removed' : '');
  props.setProperty('LAST_BACKUP_STATUS', summary);
  if (failed.length) VGS.alertBackupFailure(ctx, summary, failed);
  return { ok: failed.length === 0, summary: summary, backups: log, failures: failed };
}

/** E-mails the active Super Admin(s) and the script owner. Never throws. */
VGS.alertBackupFailure = function (ctx, summary, failed) {
  try {
    var to = {}; ctx.repo.users.all().forEach(function (u) { if (u.status === 'Active' && VGS.ACC.isSuper(u) && u.email) to[u.email] = 1; });
    try { var me = Session.getEffectiveUser().getEmail(); if (me) to[me] = 1; } catch (e) { }
    var list = Object.keys(to); if (!list.length) return;
    ctx.mail.send(list.join(','), 'VGS FLOW backup problem', summary + '\n\n' + failed.join('\n') + '\n\nOpen the Backup_Log tab (Administration workbook) for details.');
  } catch (e) { if (ctx.log) ctx.log(e); }
};

/** Run once from the script editor: schedules backupAllSeven every day around 02:00. Safe to run again (it never adds a second trigger). */
function installBackupTrigger() {
  if (VGS.backupTriggerInstalled()) { _say('The daily backup is already scheduled.'); return false; }
  ScriptApp.newTrigger('backupAllSeven').timeBased().everyDays(1).atHour(2).create();
  _say('Daily backup scheduled (about 02:00). Run backupAllSeven once now to confirm it works.'); return true;
}
VGS.backupTriggerInstalled = function () {
  try { return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'backupAllSeven'; }); } catch (e) { return false; }
};

/** Opens a backup copy and checks it is a usable copy of the workbook: every tab the department owns is there with the right header and a row count. */
VGS.verifyBackupFile = function (dbKey, fileId) {
  var book = SpreadsheetApp.openById(fileId), out = { database: dbKey, file_id: fileId, tabs: {}, ok: true, problems: [] };
  Object.keys(VGS.SCHEMA).filter(function (n) { return VGS.TAB_DB[n] === dbKey; }).forEach(function (n) {
    var sh = book.getSheetByName(n);
    if (!sh) { out.ok = false; out.problems.push('missing tab ' + n); return; }
    var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String), missing = VGS.SCHEMA[n].filter(function (c) { return head.indexOf(c) < 0; });
    if (missing.length) { out.ok = false; out.problems.push(n + ' lacks ' + missing.join(', ')); }
    out.tabs[n] = Math.max(sh.getLastRow() - 1, 0);
  });
  return out;
};

/**
 * Restores ONE tab of ONE department from a backup copy. It will only run when the confirmation text is exactly 'RESTORE <tab>'.
 * Steps: check the backup tab's header → copy the CURRENT tab into a sibling tab "<tab> (before restore <time>)" so nothing is lost → clear the live data rows →
 * write the backup's rows (by column name) → write a Backup_Log line. Returns what it did. Takes the script lock so the app cannot write meanwhile.
 */
function restoreTabFromBackup(dbKey, tab, backupFileId, confirm) {
  if (VGS.DB_KEYS.indexOf(dbKey) < 0) throw new Error('Unknown department ' + dbKey);
  if (VGS.TAB_DB[tab] !== dbKey) throw new Error('"' + tab + '" does not belong to ' + dbKey);
  if (confirm !== 'RESTORE ' + tab) throw new Error('Type the confirmation exactly: RESTORE ' + tab);
  var props = PropertiesService.getScriptProperties(), ids = VGS.databaseIds(props) || VGS.DATABASES;
  var live = SpreadsheetApp.openById(ids[dbKey]), bak = SpreadsheetApp.openById(backupFileId);
  var lsh = live.getSheetByName(tab), bsh = bak.getSheetByName(tab);
  if (!lsh || !bsh) throw new Error('The tab is missing in the live file or in the backup.');
  var cols = VGS.SCHEMA[tab], bw = Math.max(bsh.getLastColumn(), 1), bhead = bsh.getRange(1, 1, 1, bw).getValues()[0].map(String);
  var miss = cols.filter(function (c) { return bhead.indexOf(c) < 0; }); if (miss.length) throw new Error('The backup copy of ' + tab + ' lacks columns: ' + miss.join(', '));
  var lock = LockService.getScriptLock(); if (!lock.tryLock(30000)) throw new Error('The system is busy. Try again in a minute.');
  try {
    var lw = Math.max(lsh.getLastColumn(), 1), lhead = lsh.getRange(1, 1, 1, lw).getValues()[0].map(String), lrows = Math.max(lsh.getLastRow() - 1, 0);
    var stamp = Utilities.formatDate(new Date(), VGS.CONST.TZ, 'yyyy-MM-dd HH.mm.ss'), keepName = (tab + ' (before restore ' + stamp + ')').slice(0, 99), kept = null;
    if (lrows > 0) {
      kept = live.insertSheet(keepName); VGS._room(kept, lw);
      kept.getRange(1, 1, lrows + 1, lw).setValues(lsh.getRange(1, 1, lrows + 1, lw).getValues());
    }
    var brows = Math.max(bsh.getLastRow() - 1, 0), data = brows ? bsh.getRange(2, 1, brows, bw).getValues() : [];
    // map backup columns onto the live header by NAME
    var out = data.map(function (r) { return lhead.map(function (h) { var i = bhead.indexOf(h); return i >= 0 ? r[i] : ''; }); });
    if (lrows > 0) lsh.deleteRows(2, lrows);
    if (out.length) lsh.getRange(2, 1, out.length, lw).setValues(out);
    var res = { database: dbKey, tab: tab, restored_rows: out.length, previous_rows: lrows, previous_state_kept_in: kept ? keepName : '(tab was empty)' };
    try {
      var ctx = VGS.gasContext();
      ctx.repo.invalidate();
      ctx.repo.t('Backup_Log').insert([{ backup_id: 'RST-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase(), started_at: ctx.now(), finished_at: ctx.now(), status: 'Restored', database: dbKey, file_id: backupFileId, file_name: tab, message: out.length + ' rows restored (was ' + lrows + ')' }]);
    } catch (e) { res.log_warning = String(e && e.message || e); }
    return res;
  } finally { lock.releaseLock(); }
}

/* =================================================== migration from the single spreadsheet =================================================== */
/** Copies every row of an old single-spreadsheet install into the seven files. Dry run unless run=true. Refuses to write into a destination tab that already has data. */
function migrateSingleToSeven(sourceId, run) {
  var src = SpreadsheetApp.openById(sourceId), books = VGS.openDatabases(VGS.DATABASES), plan = [], blocked = [];
  Object.keys(VGS.SCHEMA).forEach(function (n) {
    var s = src.getSheetByName(n), d = books[VGS.dbForTab(n)].getSheetByName(n);
    if (!s || s.getLastRow() < 2) return;
    if (!d) { blocked.push(n + ': destination tab missing — run setupAllSeven first'); return; }
    if (d.getLastRow() > 1) { blocked.push(n + ': destination already has data — not touched'); return; }
    plan.push({ tab: n, db: VGS.dbForTab(n), rows: s.getLastRow() - 1 });
  });
  if (run && !blocked.length) {
    plan.forEach(function (p) {
      var s = src.getSheetByName(p.tab), d = books[p.db].getSheetByName(p.tab), sw = s.getLastColumn(), dw = Math.max(d.getLastColumn(), 1);
      var sh = s.getRange(1, 1, 1, sw).getValues()[0].map(String), dh = d.getRange(1, 1, 1, dw).getValues()[0].map(String), vals = s.getRange(2, 1, p.rows, sw).getValues();
      d.getRange(2, 1, p.rows, dw).setValues(vals.map(function (r) { return dh.map(function (h) { var i = sh.indexOf(h); return i >= 0 ? r[i] : ''; }); }));
    });
  }
  var total = plan.reduce(function (a, p) { return a + p.rows; }, 0);
  _say((run ? (blocked.length ? 'NOT RUN — fix the blocked tabs first.' : 'Migration finished.') : 'Dry run — nothing was written.') + '\n' + plan.length + ' tabs, ' + total + ' rows' + (blocked.length ? '\nBlocked:\n' + blocked.join('\n') : ''));
  return { ran: !!run && !blocked.length, plan: plan, blocked: blocked, rows: total };
}
