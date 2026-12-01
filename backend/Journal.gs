/**
 * VGS FLOW — Journal.gs
 * Cross-spreadsheet posting journal.
 *
 * Google Sheets cannot make one change atomic across seven files. What this does instead (and all it claims):
 *   1. DETECT  - the first write of a request opens a Pending row in Posting_Journal (Administration workbook); every write is listed on it
 *                as "<DB>/<Tab>:<op>:<rows>". When the request ends the row becomes Completed, or Failed with the error. A row still Pending
 *                after 10 minutes means the script was killed mid-request; review() marks it Interrupted.
 *   2. COMPENSATE - modules already undo their own half-done work when an error is thrown (e.g. dispatch reverses its carton links).
 *                crossCheck() finds what a hard kill leaves behind between workbooks and repairs only what is safe to repair.
 *   3. NEVER HIDE - anything it cannot safely repair is reported, not guessed at.
 * It is only active in seven-spreadsheet mode (a router workbook); in single-spreadsheet mode every call is a no-op.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

VGS.Journal = (function () {
  var QUIET = { Posting_Journal: 1, Audit_Log: 1, Schema_Versions: 1, Backup_Log: 1 };   // writes to these never open a journal row on their own
  var STALE_MS = 10 * 60 * 1000;

  function nowIso(ctx) { return ctx.now(); }

  /** Installs the write hooks on the context's repository. Returns { enter, settle }. Safe to call when not in multi mode (returns inert hooks). */
  function attach(ctx, repo, ss) {
    var j = { on: !!(ss && ss._multi), entered: false, open: false, row: null, writes: [], dbs: {}, failed: null };
    var api = {
      enter: function () { j.entered = true; j.open = false; j.row = null; j.writes = []; j.dbs = {}; j.failed = null; },
      settle: function (err) {
        j.entered = false;
        if (!j.on || !j.row) return;
        var row = j.row; j.row = null;
        try {
          row.status = err ? 'Failed' : 'Completed';
          row.finished_at = nowIso(ctx);
          row.workbooks = Object.keys(j.dbs).join(',');
          row.writes = j.writes.join(' | ').slice(0, 45000);
          if (err) { row.error_code = String(err.code || 'INTERNAL'); row.error_message = String(err.message || err).slice(0, 500); row.recovery_note = 'Modules reverse their own partial writes on error; run Journal check to confirm nothing is left between workbooks.'; }
          repo.t('Posting_Journal').save('journal_id', row);
        } catch (e) {
          if (ctx.log) ctx.log(e);   // a journal that cannot be closed stays Pending and is reported by review()
        }
      }
    };
    if (!j.on) return api;
    repo.hooks.before = function (name, op) {
      if (!j.entered || QUIET[name] || j.row || j.open) return;
      j.open = true;   // guards re-entry while the journal row itself is being written
      try {
        var req = ctx.req || {};
        j.row = {
          journal_id: 'JRN-' + ctx.uuid().replace(/-/g, '').slice(0, 12).toUpperCase(), request_id: String(req.request_id || ''), action: String(req.action || 'system'), user_id: String(req.user_id || ''),
          status: 'Pending', started_at: nowIso(ctx), finished_at: '', workbooks: '', writes: '', error_code: '', error_message: '', recovery_note: ''
        };
        repo.t('Posting_Journal').insert([j.row]);
      } finally { j.open = false; }
    };
    repo.hooks.after = function (name, op, n) {
      if (!j.row || name === 'Posting_Journal') return;
      var db = repo.dbOf(name); j.dbs[db] = 1;
      var tag = db + '/' + name + ':' + op + ':' + n;
      if (j.writes.length < 400 && j.writes[j.writes.length - 1] !== tag) j.writes.push(tag);
    };
    return api;
  }

  /** Marks Pending rows older than 10 minutes as Interrupted (the script was killed or timed out before it could close them). */
  function review(ctx) {
    var t = ctx.repo.t('Posting_Journal'), now = Date.parse(nowIso(ctx)), out = [];
    t.all().forEach(function (r) {
      if (r.status !== 'Pending') return;
      var age = now - Date.parse(r.started_at);
      if (isFinite(age) && age >= STALE_MS) {
        r.status = 'Interrupted'; r.finished_at = nowIso(ctx);
        r.recovery_note = 'The request stopped before it finished. Run the cross-workbook check to find and repair anything left half-written.';
        t.save('journal_id', r); out.push(r.journal_id);
      }
    });
    return out;
  }

  /**
   * Looks for data a killed request can leave BETWEEN workbooks and repairs the safe cases.
   *   repairable : Active Packing_Dispatch_Lines (Packing workbook) whose Dispatch_Entries header (Dispatch workbook) does not exist, for dispatches
   *                created by the Dispatch screen (DSP- ids). The cartons go back into packed stock (line marked Reversed with the reason).
   *   report only: confirmed dispatches with no active carton links; Verified consumptions with no stock-ledger rows; Verified resin entries pointing at a
   *                missing consumption record. These need a person to decide, so they are listed, never changed.
   */
  function crossCheck(ctx, user, repair) {
    var R = ctx.repo, findings = [], fixed = 0;
    var heads = {}; R.t('Dispatch_Entries').all().forEach(function (h) { heads[h.dispatch_id] = h; });
    var lines = R.t('Packing_Dispatch_Lines').all();
    var active = {};
    lines.forEach(function (l) {
      if (l.state !== 'Active') return;
      active[l.dispatch_entry_id] = (active[l.dispatch_entry_id] || 0) + 1;
    });
    var orphanIds = Object.keys(active).filter(function (id) { return /^DSP-/.test(id) && !heads[id]; });
    orphanIds.forEach(function (id) {
      var f = { check: 'dispatch_lines_without_header', ref: id, detail: active[id] + ' active carton link(s) in Packing, no dispatch record in Dispatch.', repairable: true, repaired: false };
      if (repair) {
        ctx.lock.run(function () {
          var t = R.t('Packing_Dispatch_Lines'), now = nowIso(ctx);
          t.all().filter(function (l) { return l.dispatch_entry_id === id && l.state === 'Active'; }).forEach(function (l) {
            l.state = 'Reversed'; l.reversed_by = user ? user.name : 'system'; l.reversed_at = now; l.reverse_reason = 'Recovered: dispatch record was never written (interrupted request).'; t.save('dispatch_line_id', l);
          });
        });
        f.repaired = true; fixed++;
      }
      findings.push(f);
    });
    Object.keys(heads).forEach(function (id) {
      var h = heads[id];
      if (h.status === 'Confirmed' && !active[id]) findings.push({ check: 'confirmed_dispatch_without_links', ref: id, detail: 'Dispatch is Confirmed but has no active carton links in Packing.', repairable: false, repaired: false });
    });
    var ledgerDocs = {}; R.t('RM_Stock_Ledger').all().forEach(function (l) { ledgerDocs[l.doc_id] = 1; });
    var cons = {}; R.t('RM_Consumption').all().forEach(function (c) {
      cons[c.cons_id] = c;
      if (c.status === 'Verified' && !ledgerDocs[c.cons_id]) findings.push({ check: 'verified_consumption_without_ledger', ref: c.cons_id, detail: 'Verified consumption has no stock-ledger movements.', repairable: false, repaired: false });
    });
    R.t('Resin_Production_Entries').all().forEach(function (e) {
      if (e.cons_id && !cons[e.cons_id]) findings.push({ check: 'resin_entry_missing_consumption', ref: e.entry_id, detail: 'Entry points at consumption ' + e.cons_id + ' which does not exist.', repairable: false, repaired: false });
    });
    return { checked_at: nowIso(ctx), findings: findings, repaired: fixed, clean: findings.length === 0 };
  }

  function list(ctx, p) {
    var rows = ctx.repo.t('Posting_Journal').all(), st = p && p.status;
    if (st) rows = rows.filter(function (r) { return r.status === st; });
    rows = rows.slice(-Math.min(Number(p && p.limit) || 100, 500)).reverse();
    var all = ctx.repo.t('Posting_Journal').all(), counts = { Pending: 0, Completed: 0, Failed: 0, Interrupted: 0 };
    all.forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
    return { counts: counts, rows: rows };
  }

  VGS.modules.push(function (reg) {
    reg('system.journal', false, function (ctx, user, p) { return ctx.lock.run(function () { var stale = review(ctx); var o = list(ctx, p); o.newly_interrupted = stale; return o; }); });
    reg('system.crosscheck', false, function (ctx, user, p) { return ctx.lock.run(function () { review(ctx); return crossCheck(ctx, user, !!(p && p.repair)); }); });
  });

  return { attach: attach, review: review, crossCheck: crossCheck, list: list, STALE_MS: STALE_MS };
})();
