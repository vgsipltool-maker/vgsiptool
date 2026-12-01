'use strict';
/* Supabase -> Google Sheets mirror. Whatever the app saves is also written to the matching tab of the matching Google spreadsheet, shortly afterwards.
   It never blocks or slows a save: the app only bumps a table version (a database trigger); this worker notices the number moved, works out which rows
   changed, and delivers them to a small Apps Script web endpoint (sheets-sync/SheetMirror.gs). A failed delivery is retried with a growing delay; the
   database stays the system of record and the sheet simply catches up.

   Rules (each tested in test/sheet-mirror.test.js):
   - Only rows that changed are sent (a fingerprint of every delivered row is kept). Append-only tabs (ledgers, audit, histories) send only new rows.
   - Passwords and sealed bank numbers are never written to a sheet.
   - Cells are written as plain text, so a value like "=IMPORTXML(...)" can never run as a formula in the sheet.
   - A cell a person edited in the sheet and that the sync has not applied yet is NEVER overwritten (the row is skipped and retried).
   - Columns of the sheet that the app does not manage are left alone; missing headers are added at the right, never removed.
   - Only one server instance mirrors at a time (a lease), so two instances can never write the same rows. */
const crypto = require('crypto');
const MAP = require('./mirror-map.json');
const { selectList } = require('./pg-repo');
const { TABS: SYNC_TABS, norm } = require('./sheet-sync');

/* Tables the database refuses to edit or delete (see the append-only triggers): only new rows are ever sent. */
const APPEND_ONLY = new Set(['Audit_Log', 'RM_Stock_Ledger', 'FG_Stock_Movements', 'Order_Status_History', 'Order_Revision_History', 'Model_Spec_History', 'Deletion_Log']);
/* Never leave the database: secrets. The column stays in the sheet, empty. */
const REDACT = { Users: ['password_hash', 'salt', 'invite_hash', 'invite_salt'], Customer_Banking: ['account_enc'] };
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const sign = (secret, ts, data) => crypto.createHmac('sha256', secret).update(String(ts) + '.' + data).digest('hex');

class SheetMirror {
  /** opts: { url, secret, fetch, intervalMs, batchRows, holder, exclude: [tab], sheets: {SALES: id, ...}, log } */
  constructor(engine, opts) {
    this.e = engine; this.o = Object.assign({ intervalMs: 20000, batchRows: 300, resyncHours: 6, exclude: [], sheets: {}, fetch: (...a) => fetch(...a), log: () => {}, holder: 'mirror-' + process.pid + '-' + crypto.randomBytes(3).toString('hex') }, opts);
    if (!this.o.url || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:\/])/.test(this.o.url)) throw new Error('MIRROR_URL must be the https address of the Apps Script web app (plain http is accepted only for localhost, in tests).');
    if (!this.o.secret || String(this.o.secret).length < 24) throw new Error('MIRROR_SECRET must be at least 24 characters.');
    this.sheets = Object.assign({}, MAP.sheets, this.o.sheets); this.timer = null; this.running = false;
    const rows = engine.db.q("select a.attname::text col, i.indrelid::regclass::text tbl from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indisprimary and i.indrelid::regclass::text in (" + Object.keys(MAP.tabs).map((t) => "'" + t.toLowerCase() + "'").join(',') + ') order by array_position(i.indkey::int2[], a.attnum)', []);
    this.pk = {}; rows.forEach((r) => { (this.pk[r.tbl] = this.pk[r.tbl] || []).push(r.col); });
    this.tabs = Object.keys(MAP.tabs).filter((t) => engine.meta[t.toLowerCase()] && this.pk[t.toLowerCase()] && this.o.exclude.indexOf(t) < 0);
  }

  start() { if (this.timer) return; this.timer = setInterval(() => { this.runOnce().catch((e) => this.o.log('mirror cycle failed: ' + (e && e.message || e))); }, this.o.intervalMs); this.timer.unref(); this.runOnce().catch((e) => this.o.log('mirror cycle failed: ' + (e && e.message || e))); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** Repair pass: every resyncHours each non-append-only tab is re-sent in full, so a value a person changed by hand where editing is not allowed is put back. */
  /** keys = the tabs whose repair pass is still fresh, read in ONE round trip per cycle. (Asking per tab was ~60 blocking round trips every cycle: invisible on a
      local database, but about 12 s of frozen server per cycle when the database is a network hop away.) */
  freshKeys() { return new Set(this.e.db.call('kvKeys', ['mirror:full:'])); }
  dueForResync(tab, keys) { return !!this.o.resyncHours && !APPEND_ONLY.has(tab) && !(keys || this.freshKeys()).has('mirror:full:' + tab); }
  markResynced(tab) { if (this.o.resyncHours) this.e.db.call('kvPut', ['mirror:full:' + tab, String(Date.now()), Math.round(this.o.resyncHours * 3600)]); }
  /** Forces the repair pass for every tab on the next cycle. */
  resyncAll() { this.tabs.forEach((t) => { if (!APPEND_ONLY.has(t)) this.e.db.call('kvDel', ['mirror:full:' + t]); }); }

  lease() { return this.e.db.q("update sheet_mirror_lease set holder = $1, until = now() + interval '90 seconds' where id = 1 and (holder = $1 or holder is null or until is null or until < now()) returning holder", [this.o.holder]).length > 0; }

  /** One pass: deliver every tab whose version moved. Returns a short report. */
  async runOnce() {
    if (this.running) return { skipped: 'busy' }; this.running = true;
    try {
      if (!this.lease()) return { skipped: 'another instance is mirroring' };
      const ver = {}; this.e.db.q('select "name", v from table_versions', []).forEach((r) => { ver[r.name] = String(r.v); });
      const st = {}; this.e.db.q('select tab, v_synced, next_try_at, attempts from sheet_mirror_state', []).forEach((r) => { st[r.tab] = r; });
      const now = Date.now(), report = { sent: [], failed: [], skipped: [] }, fresh = this.freshKeys();
      for (const tab of this.tabs) {
        const s = st[tab], v = ver[tab.toLowerCase()] || '0', due = !!s && this.dueForResync(tab, fresh);
        if (s && String(s.v_synced) === v && !due) continue;
        if (s && s.next_try_at && new Date(s.next_try_at).getTime() > now) { report.skipped.push(tab); continue; }
        try {
          if (due) this.e.db.q("update sheet_mirror_rows set hash = '' where tab = $1", [tab]);   // repair pass: re-send every row (the last-delivered cells are kept, so a pending sheet edit is still protected)
          const r = await this.mirrorTab(tab, v, !s); report.sent.push(Object.assign({ tab, repair: due }, r)); if (!s || due) this.markResynced(tab);
        }
        catch (err) { this.fail(tab, err); report.failed.push({ tab, error: String(err && err.message || err) }); }
      }
      return report;
    } finally { this.running = false; }
  }

  /** Raw rows as stored (blank stays blank, dates and times in the shapes the sheets always had). */
  readRows(tab, afterSeq) {
    const info = selectList(this.e.VGS, this.e.meta, tab), rows = this.e.db.q(`select ${info.sel} from ${info.pg} ${afterSeq !== null ? 'where row_seq > ' + Number(afterSeq) : ''} order by row_seq`, []);
    return { cols: info.cols, rows };
  }

  async mirrorTab(tab, v, initial) {
    const NUM = this.e.VGS.NUMERIC_COLS, keyCols = this.pk[tab.toLowerCase()], append = APPEND_ONLY.has(tab), guard = SYNC_TABS[tab] ? SYNC_TABS[tab].editable : [];
    const prevState = this.e.db.q('select last_row_seq from sheet_mirror_state where tab = $1', [tab])[0], lastSeq = prevState ? Number(prevState.last_row_seq) : 0;
    const { cols, rows } = this.readRows(tab, append ? lastSeq : null), red = REDACT[tab] || [];
    const val = (r, c) => (red.indexOf(c) >= 0 ? '' : r[c] === null || r[c] === undefined ? '' : NUM[c] ? Number(r[c]) : String(r[c]));
    const cur = rows.map((r) => { const vals = cols.map((c) => val(r, c)); return { k: keyCols.map((c) => String(r[c])).join('|'), v: vals, h: sha1(JSON.stringify(vals)), seq: Number(r.row_seq), c: guard.length ? guard.map((c) => norm(val(r, c))) : null }; });

    let prev = new Map();
    if (!append) this.e.db.q('select row_key, hash, cells from sheet_mirror_rows where tab = $1', [tab]).forEach((r) => prev.set(r.row_key, r));
    const upserts = [], seen = new Set();
    cur.forEach((x) => { seen.add(x.k); const p = prev.get(x.k); if (append || !p || p.hash !== x.h) upserts.push({ k: x.k, v: x.v, x: p && p.cells ? JSON.parse(p.cells) : null, _h: x.h, _c: x.c }); });
    const deletes = append ? [] : [...prev.keys()].filter((k) => !seen.has(k));

    const base = { spreadsheet_id: this.sheets[MAP.tabs[tab].sheet], tab, headers: cols, types: cols.map((c) => (NUM[c] ? 'n' : 't')), key: keyCols, append, guard, initial: !!initial };
    if (!base.spreadsheet_id) throw new Error('No spreadsheet id for ' + MAP.tabs[tab].sheet);
    const batches = []; for (let i = 0; i < upserts.length; i += this.o.batchRows) batches.push(upserts.slice(i, i + this.o.batchRows));
    if (!batches.length) batches.push([]);
    let applied = { updated: 0, appended: 0, deleted: 0 }, skipped = 0, sentRows = 0;
    for (let b = 0; b < batches.length; b++) {
      const last = b === batches.length - 1, body = Object.assign({}, base, { upserts: batches[b].map((u) => ({ k: u.k, v: u.v, x: u.x })), deletes: last ? deletes : [] });
      if (!body.upserts.length && !body.deletes.length) continue;
      const res = await this.post(body); sentRows += body.upserts.length;
      const skip = new Set(res.skipped || []); skipped += skip.size;
      ['updated', 'appended', 'deleted'].forEach((k) => { applied[k] += (res.applied && res.applied[k]) || 0; });
      const okRows = batches[b].filter((u) => !skip.has(u.k));
      if (!append && okRows.length) this.e.db.q("insert into sheet_mirror_rows (tab, row_key, hash, cells) select $1, e->>'k', e->>'h', e->>'c' from json_array_elements($2::json) e on conflict (tab, row_key) do update set hash = excluded.hash, cells = excluded.cells", [tab, JSON.stringify(okRows.map((u) => ({ k: u.k, h: u._h, c: u._c ? JSON.stringify(u._c) : null })))]);
      if (last && deletes.length && !append) this.e.db.q('delete from sheet_mirror_rows where tab = $1 and row_key in (select json_array_elements_text($2::json))', [tab, JSON.stringify(deletes)]);
    }
    const maxSeq = cur.reduce((m, x) => Math.max(m, x.seq), lastSeq), rowsTotal = append ? this.e.db.q(`select count(*)::int n from ${selectList(this.e.VGS, this.e.meta, tab).pg}`, [])[0].n : cur.length;
    if (skipped) {                                                                    // a person's edit is waiting to be synced: leave the version behind and look again soon
      this.e.db.q("insert into sheet_mirror_state (tab, v_synced, rows_total, last_try_at, last_error, next_try_at, last_row_seq) values ($1, 0, $2, now(), $3, now() + interval '60 seconds', $4) on conflict (tab) do update set rows_total = excluded.rows_total, last_try_at = now(), last_error = excluded.last_error, next_try_at = excluded.next_try_at, last_row_seq = excluded.last_row_seq",
        [tab, rowsTotal, skipped + ' row(s) not overwritten: edited in the sheet and waiting for the sync', maxSeq]);
    } else {
      this.e.db.q('insert into sheet_mirror_state (tab, v_synced, rows_total, last_ok_at, last_try_at, attempts, last_error, next_try_at, last_row_seq) values ($1, $2, $3, now(), now(), 0, null, null, $4) on conflict (tab) do update set v_synced = excluded.v_synced, rows_total = excluded.rows_total, last_ok_at = now(), last_try_at = now(), attempts = 0, last_error = null, next_try_at = null, last_row_seq = excluded.last_row_seq',
        [tab, v, rowsTotal, maxSeq]);
    }
    return { rows: sentRows, applied, skipped };
  }

  fail(tab, err) {
    const msg = String(err && err.message || err).slice(0, 500); this.o.log('mirror ' + tab + ': ' + msg);
    this.e.db.q("insert into sheet_mirror_state (tab, v_synced, last_try_at, attempts, last_error, next_try_at) values ($1, 0, now(), 1, $2, now() + interval '10 seconds') on conflict (tab) do update set last_try_at = now(), attempts = sheet_mirror_state.attempts + 1, last_error = excluded.last_error, next_try_at = now() + (least(900, 10 * power(2, least(sheet_mirror_state.attempts, 7))) || ' seconds')::interval", [tab, msg]);
  }

  /** Signed POST to the Apps Script web endpoint. Throws on anything but a clean ok. */
  async post(payload) {
    /* The signed text is made pure ASCII (every non-ASCII character becomes \uXXXX, which JSON.parse restores on Google's side). Apps Script signs strings
       its own way for non-ASCII characters (found live: only the audit tab, with its rupee sign and middle dots, was refused with "Bad signature"), so the
       two sides must never disagree about how such a character is turned into bytes. */
    const data = JSON.stringify(payload).replace(/[\u007f-\uffff]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')), ts = String(Date.now()), body = JSON.stringify({ ts, sig: sign(this.o.secret, ts, data), data });
    let res; try { res = await this.o.fetch(this.o.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow', signal: AbortSignal.timeout(120000) }); }
    catch (e) { throw new Error('Google Sheets endpoint unreachable: ' + (e && e.message || e)); }
    const text = await res.text(); let j; try { j = JSON.parse(text); } catch (e) { throw new Error('Google answered HTTP ' + res.status + ' with something that is not JSON (is the web app deployed with access "Anyone"?)'); }
    if (!j || j.ok !== true) throw new Error('Google Sheets endpoint refused: ' + ((j && j.error && j.error.message) || 'unknown'));
    return j;
  }

  /** How far the mirror is behind, per tab (for /sync/status and support). */
  status() {
    const ver = {}; this.e.db.q('select "name", v from table_versions', []).forEach((r) => { ver[r.name] = String(r.v); });
    const st = {}; this.e.db.q('select tab, v_synced, rows_total, last_ok_at, last_try_at, attempts, last_error, next_try_at from sheet_mirror_state', []).forEach((r) => { st[r.tab] = r; });
    return this.tabs.map((t) => { const s = st[t], v = ver[t.toLowerCase()] || '0'; return { tab: t, version: Number(v), delivered_version: s ? Number(s.v_synced) : null, up_to_date: !!s && String(s.v_synced) === v, rows: s ? s.rows_total : null, last_ok_at: s ? s.last_ok_at : null, attempts: s ? s.attempts : 0, last_error: s ? s.last_error : null }; });
  }
}

/** What the first delivery would write, without sending anything (rows per tab and the spreadsheet it goes to). */
function plan(engine, sheets) {
  const m = new SheetMirror(engine, { url: 'https://plan.invalid/', secret: 'x'.repeat(24), sheets });
  return m.tabs.map((t) => { const info = selectList(engine.VGS, engine.meta, t), n = engine.db.q(`select count(*)::int n from ${info.pg}`, [])[0].n; return { tab: t, spreadsheet: MAP.tabs[t].sheet, rows: n, append_only: APPEND_ONLY.has(t), redacted: REDACT[t] || [] }; });
}

module.exports = { SheetMirror, APPEND_ONLY, REDACT, MAP, plan, sign };
