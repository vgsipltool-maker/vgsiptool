'use strict';
/* Google Sheets -> Supabase sync (one direction). A small agent in Google (sheets-sync/SheetSync.gs) sends the CURRENT contents of a master-data tab;
   this module works out what a person changed in the sheet and applies it THROUGH THE APP'S OWN RULES, as the user "Google Sheets sync": the same
   validation, duplicate checks, id generation and audit trail as if the person had edited the record in the app. Raw cells are never copied into tables.

   Safety rules (each one is tested in test/sheet-sync.test.js):
   1. Only the tabs listed in TABS can be synced. Orders, stock ledgers, users and the audit trail can never be changed from a sheet.
   2. An edit is detected by comparing the sheet with what the sheet looked like LAST time (sheet_sync_state), not with the database. So a sheet that is out of date
      can never overwrite a change made in the app.
   3. If a field was changed in the app AND edited in the sheet, nothing is applied: the cell is reported as a conflict.
   4. A row deleted or hidden in the sheet is never deleted in the database (it is only counted). Deleting is done in the app.
   5. The first time a tab is seen it is only recorded (a baseline); differences from the database are reported, not applied.
   6. Every applied change is audited ("Edited in Google Sheets by <email>"), and a rejected row is reported back with the reason. */
const crypto = require('crypto');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const nz = (v) => (v === null || v === undefined ? '' : v);

/** Canonical text of a cell, so '12000', 12000 and ' 12000 ' compare equal and blank is always ''. */
function norm(v) {
  v = nz(v);
  if (typeof v === 'number') return isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v).trim();
}

/* One entry per syncable tab. editable = the columns a person may change in the sheet (everything else in the row is ignored: ids, version, created_*, keys).
   action + payload() = the app's own save handler and the input it expects. idOf() reads the new record's id from the handler's answer. */
const TABS = {
  Customers: {
    table: 'Customers', key: 'customer_id', version: 'version', deleted: (r) => !!r.is_deleted,
    editable: ['customer_name', 'brand_name', 'city', 'contact_person', 'phone', 'gstin', 'email', 'rate_per_cbm', 'status', 'billing_address', 'delivery_address', 'payment_terms'],
    action: 'customers.save',
    payload: (v, cur) => ({ customer: Object.assign({}, v, cur ? { customer_id: cur.customer_id, expected_version: cur.version } : {}) }),
    idOf: (d) => d.customer && d.customer.customer_id
  },
  Supplier_Master: {
    table: 'Supplier_Master', key: 'supplier_id', version: 'version', deleted: (r) => r.status === 'Deleted' || !!r.deleted_at,
    editable: ['supplier_name', 'contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms', 'remarks', 'status'],
    action: 'rm.sup.save',
    payload: (v, cur, rid) => ({ supplier: Object.assign({}, v, cur ? { supplier_id: cur.supplier_id, expected_version: cur.version } : {}), request_id: cur ? undefined : rid }),
    idOf: (d) => d.supplier_id
  },
  RM_Categories: {
    table: 'RM_Categories', key: 'category_id', version: 'version',
    editable: ['category_name', 'short_code', 'status'],
    action: 'rm.cat.save',
    payload: (v, cur, rid) => Object.assign({}, v, cur ? { category_id: cur.category_id, expected_version: cur.version } : { request_id: rid }),
    idOf: (d) => d.category_id
  },
  FG_Store_Locations: {
    table: 'FG_Store_Locations', key: 'location_id', version: 'version',
    editable: ['location_name', 'location_code', 'status', 'warehouse', 'zone', 'rack', 'description'],
    action: 'fg.loc.save',
    payload: (v, cur) => Object.assign({}, v, cur ? { location_id: cur.location_id, expected_version: cur.version } : {}),
    idOf: (d) => d.location_id || (d.location && d.location.location_id)
  },
  Outbox_Configuration_Master: {
    table: 'Outbox_Configuration_Master', key: 'config_id', version: null,
    editable: ['config_name', 'pad_length_mm', 'pad_width_mm', 'pad_thickness_mm', 'outbox_length_mm', 'outbox_width_mm', 'outbox_height_mm', 'pads_per_outbox', 'active', 'notes'],
    action: 'pack.config.save',
    payload: (v, cur) => Object.assign({}, v, cur ? { config_id: cur.config_id } : {}),
    idOf: (d) => d.config_id || (d.config && d.config.config_id)
  }
};

const LIMITS = { rows: 20000, cols: 80, bodyBytes: 5 * 1024 * 1024 };

class SyncError extends Error { constructor(status, message) { super(message); this.status = status; } }

/* ------------------------------------------------------------------------------------------------------------------------------ signing */
const SKEW_MS = 5 * 60 * 1000;
/** HMAC-SHA256(secret, timestamp + '.' + body) as hex. The agent computes the same with Utilities.computeHmacSha256Signature. */
const sign = (secret, ts, body) => crypto.createHmac('sha256', secret).update(String(ts) + '.' + body).digest('hex');
function verify(secret, ts, signature, body, nowMs) {
  if (!secret || String(secret).length < 24) throw new SyncError(404, 'Not found.');                 // sync is switched off until a real secret is set
  const t = Number(ts); if (!isFinite(t) || Math.abs((nowMs || Date.now()) - t) > SKEW_MS) throw new SyncError(401, 'The request is too old or its clock is wrong.');
  const want = Buffer.from(sign(secret, ts, body), 'hex'), got = Buffer.from(String(signature || ''), 'hex');
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new SyncError(401, 'Bad signature.');
}

/* ------------------------------------------------------------------------------------------------------------------------------ state */
function loadState(engine, tab) { const m = {}; engine.db.q('select row_key, cells, db_version from sheet_sync_state where tab = $1', [tab]).forEach((r) => { m[r.row_key] = { cells: JSON.parse(r.cells), v: r.db_version === null ? null : Number(r.db_version) }; }); return m; }
function saveState(engine, tab, key, cells, v) {
  engine.db.q('insert into sheet_sync_state (tab, row_key, cells, db_version, seen_at) values ($1, $2, $3, $4, now()) on conflict (tab, row_key) do update set cells = excluded.cells, db_version = excluded.db_version, seen_at = now()', [tab, key, JSON.stringify(cells), v]);
}

/** The user the changes are made as. It has no password and cannot sign in; it only exists to be named in the audit trail. */
function syncUser(engine) {
  const ctx = engine.ctx(); let u = ctx.repo.users.byEmail('sheets-sync@system.local');
  if (!u) ctx.lock.run(() => {
    const now = ctx.now(); u = { user_id: 'USR-SYNC', name: 'Google Sheets sync', email: 'sheets-sync@system.local', role: 'Admin', status: 'Active', created_at: now, last_login: '', must_change_password: false, password_hash: '', salt: '', designation: 'system' };
    ctx.repo.users.save(u); engine.VGS.audit(ctx, null, [{ module: 'Users', action: 'SYNC_USER_CREATE', ref_type: 'User', ref_id: u.user_id, field: 'system user', to: 'Google Sheets sync (cannot sign in)' }]);
  });
  return u;
}

/* ------------------------------------------------------------------------------------------------------------------------------ main */
/**
 * snap = { spreadsheet_id, tab, headers: [..], rows: [[..]], edited_by, mode: 'normal'|'dry', baseline: 'record'|'apply' }
 * Returns { ok, mode, summary, rejected: [{row, key, column, message, kind}], assigned: [{row, id}], accepted: [row] }.
 */
function processSnapshot(engine, snap) {
  const cfg = TABS[snap && snap.tab]; if (!cfg) throw new SyncError(400, 'This tab cannot be synced: ' + String(snap && snap.tab).slice(0, 60));
  if (!Array.isArray(snap.headers) || !Array.isArray(snap.rows)) throw new SyncError(400, 'headers and rows are required.');
  if (snap.headers.length > LIMITS.cols || snap.rows.length > LIMITS.rows) throw new SyncError(413, 'The tab is too large to sync.');
  const idx = {}; snap.headers.forEach((h, i) => { idx[String(h)] = i; });
  const need = [cfg.key].concat(cfg.editable), miss = need.filter((c) => idx[c] === undefined);
  if (miss.length) throw new SyncError(400, 'The tab is missing the column(s): ' + miss.join(', ') + '. Do not rename or delete header cells.');

  const dry = snap.mode === 'dry', editor = String(snap.edited_by || 'unknown').slice(0, 120);
  const res = { ok: true, mode: dry ? 'dry' : 'normal', summary: { received: 0, created: 0, updated: 0, rejected: 0, conflicts: 0, ignored: 0, missing: 0, baseline_differences: 0 }, rejected: [], assigned: [], accepted: [] };
  const S = res.summary, reject = (row, key, kind, message, column) => { res.rejected.push({ row, key, column: column || '', message, kind }); S.rejected++; if (kind === 'conflict') S.conflicts++; };

  /* the sheet, as rows of canonical editable values */
  const rows = []; const seenKeys = {}; const dupKeys = {};
  snap.rows.forEach((r, i) => {
    const key = norm(r[idx[cfg.key]]), vals = {}; cfg.editable.forEach((c) => { vals[c] = norm(r[idx[c]]); });
    if (key === '' && cfg.editable.every((c) => vals[c] === '')) return;            // an empty line
    if (key) { if (seenKeys[key]) dupKeys[key] = true; seenKeys[key] = true; }
    rows.push({ row: i + 2, key, vals });
  });
  S.received = rows.length;

  const ctx = engine.ctx(), db = {}; ctx.repo.t(cfg.table).all().forEach((r) => { db[r[cfg.key]] = r; });
  const state = loadState(engine, snap.tab);
  const prior = engine.db.q("select count(*)::int n from sheet_sync_log where tab = $1 and mode <> 'dry'", [snap.tab])[0].n;
  const baseline = prior === 0 && Object.keys(state).length === 0;            // first time this tab is seen
  if (baseline) res.mode = dry ? 'dry' : 'baseline';
  const applyDiffsAtBaseline = baseline && snap.baseline === 'apply';

  let token = null;
  const call = (action, payload) => {
    if (!token) { token = 'sheet-sync-' + crypto.randomBytes(24).toString('hex'); const u = syncUser(engine); engine.ctx().kv.put('sess:' + token, u.user_id, 300); }
    return engine.handle({ token, action, payload });
  };
  const failure = (r) => { const d = r.error.details && r.error.details[0]; return { message: (d && d.message) || r.error.message, column: d && d.path && cfg.editable.indexOf(d.path) >= 0 ? d.path : '' }; };
  const audit = (action, key, cols, reason) => {
    const c2 = engine.ctx(); c2.lock.run(() => engine.VGS.audit(c2, syncUser(engine), [{ module: 'Sync', action, ref_type: snap.tab, ref_id: key, field: cols.join(', '), to: 'applied from Google Sheets', reason: 'Edited in Google Sheets by ' + editor }]));
  };
  const dbVal = (cur, c) => norm(cur[c]);

  rows.forEach((x) => {
    const { row, key, vals } = x;
    if (key && dupKeys[key]) return reject(row, key, 'duplicate', 'The ID ' + key + ' appears on more than one row. Remove the duplicate row.');

    /* ---- a new row (no id yet) ---- */
    if (!key) {
      if (dry) { S.created++; res.accepted.push(row); return; }
      const rid = 'sync-' + sha(snap.spreadsheet_id + '|' + snap.tab + '|' + row + '|' + JSON.stringify(vals)).slice(0, 40);   // a retry of the same row returns the same record
      const r = call(cfg.action, cfg.payload(vals, null, rid));
      if (!r.ok) { const f = failure(r); return reject(row, '', 'invalid', f.message, f.column); }
      const id = cfg.idOf(r.data); if (!id) return reject(row, '', 'invalid', 'The record was saved but its id could not be read.');
      audit('SHEET_ADD', id, cfg.editable.filter((c) => vals[c] !== ''), ''); saveState(engine, snap.tab, id, vals, newVersion(engine, cfg, id)); S.created++; res.assigned.push({ row, id }); res.accepted.push(row); return;
    }

    /* ---- an existing id ---- */
    const cur = db[key]; if (!cur) return reject(row, key, 'unknown', 'There is no record with the ID ' + key + '. To add one, leave the ID cell empty.');
    if (cfg.deleted && cfg.deleted(cur)) return reject(row, key, 'deleted', 'This record was deleted in the app, so it cannot be edited here.');
    const st = state[key];

    if (!st) {                                                                       // first time this row is seen: remember it, change nothing
      const diff = cfg.editable.filter((c) => vals[c] !== dbVal(cur, c));
      if (diff.length) S.baseline_differences++;
      if (!(applyDiffsAtBaseline && diff.length)) { if (!dry) saveState(engine, snap.tab, key, vals, cfg.version ? Number(cur[cfg.version]) : null); S.ignored++; return; }
      state[key] = { cells: Object.assign({}, ...cfg.editable.map((c) => ({ [c]: dbVal(cur, c) }))), v: cfg.version ? Number(cur[cfg.version]) : null };   // treat the differences as edits
    }
    const base = state[key].cells, changed = cfg.editable.filter((c) => vals[c] !== nz(base[c]));
    if (!changed.length) { S.ignored++; return; }                                    // nothing was edited in the sheet

    const clash = changed.filter((c) => dbVal(cur, c) !== nz(base[c]) && dbVal(cur, c) !== vals[c]);   // changed in the app to something else
    if (clash.length) return reject(row, key, 'conflict', 'Changed in the app since the last sync (' + clash.join(', ') + '). The sheet value was NOT applied. Set the cell to the current value, or change it in the app.', clash[0]);

    const patch = changed.filter((c) => dbVal(cur, c) !== vals[c]);                  // fields where the sheet really differs from the database
    if (!patch.length) { if (!dry) saveState(engine, snap.tab, key, vals, cfg.version ? Number(cur[cfg.version]) : null); S.ignored++; res.accepted.push(row); return; }
    if (dry) { S.updated++; res.accepted.push(row); return; }
    const full = {}; cfg.editable.forEach((c) => { full[c] = patch.indexOf(c) >= 0 ? vals[c] : cur[c]; });
    const r = call(cfg.action, cfg.payload(full, cur));
    if (!r.ok) { const f = failure(r); return reject(row, key, r.error.code === 'CONFLICT' ? 'conflict' : 'invalid', f.message, f.column || patch[0]); }
    audit('SHEET_EDIT', key, patch, ''); saveState(engine, snap.tab, key, vals, newVersion(engine, cfg, key)); S.updated++; res.accepted.push(row);
  });

  S.missing = Object.keys(state).filter((k) => !seenKeys[k]).length;                  // seen before, not in this sheet any more: reported, never deleted
  if (!dry) engine.db.q('insert into sheet_sync_log (mode, spreadsheet_id, tab, edited_by, received, created, updated, rejected, conflicts, ignored, missing, baseline_differences, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [res.mode, String(snap.spreadsheet_id || '').slice(0, 80), snap.tab, editor, S.received, S.created, S.updated, S.rejected, S.conflicts, S.ignored, S.missing, S.baseline_differences, res.rejected.slice(0, 5).map((x) => 'row ' + x.row + ': ' + x.message).join(' | ').slice(0, 900)]);
  return res;
}

function newVersion(engine, cfg, key) { if (!cfg.version) return null; const r = engine.ctx().repo.t(cfg.table).all().filter((x) => x[cfg.key] === key)[0]; return r ? Number(r[cfg.version]) : null; }

/** Recent sync runs, for support. */
function status(engine, limit) {
  return engine.db.q('select id, at, mode, tab, edited_by, received, created, updated, rejected, conflicts, ignored, missing, baseline_differences, note from sheet_sync_log order by id desc limit $1', [Math.min(Number(limit) || 30, 200)]);
}

module.exports = { TABS, LIMITS, SyncError, norm, sign, verify, processSnapshot, status, syncUser };
