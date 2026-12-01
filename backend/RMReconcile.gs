/**
 * VGSIPL Raw Material — RMReconcile.gs  (Phase 6: Material Reconciliation)
 * Compares what the stock ledger EXPECTS to be at a location with what was physically COUNTED, and gives a controlled, append-only way to rectify a confirmed difference.
 *
 *  - There is NO second ledger. Expected stock is the Phase 5 engine (RMStockReport.gs) over the single RM_Stock_Ledger, by EFFECTIVE date.
 *  - A physical count is a submitted record with its own cutoff date and time. It is only ever compared with the expected balance at THAT cutoff.
 *    No count → "Not Verified". A missing count is never read as zero. Unused material on a floor is never a discrepancy.
 *  - Unverified (draft / submitted) production consumption is shown as "Consumption Reporting Pending". It is never estimated and never deducted.
 *  - Nothing is ever edited or deleted. A rectification is NEW ledger rows (a delta against the original document, an authorized adjustment) tied to a case and an
 *    action record. The same action cannot post twice: request-id replay, a stored move list posted under fixed movement keys, and a recomputed variance all guard it.
 *  - Recording a missing transaction does not bypass the normal workflows: the transaction is created in Material Issue / Return / Resin Production and then LINKED here.
 *
 * Expected balance at a cutoff covers every movement EFFECTIVE on or before the cutoff DATE (the ledger's effective date has no time of day); the cutoff time is recorded.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMRC = {
  REASONS: ['Incorrect Material Issue', 'Incorrect Consumption Entry', 'Unrecorded Material Return', 'Unrecorded Material Issue', 'Material Wastage / Loss', 'Physical Counting Error', 'Other'],
  METHODS: [['CORRECT', 'Correct an Existing Transaction'], ['MISSING', 'Record a Missing Transaction'], ['ADJUST', 'Authorized Stock Adjustment'], ['RECOUNT', 'Request Physical Recount']],
  STATUSES: ['Matched', 'Shortage', 'Excess', 'Not Verified', 'Pending Investigation', 'Partially Resolved', 'Resolved', 'Consumption Reporting Pending'],
  UNRESOLVED: ['Shortage', 'Excess', 'Pending Investigation', 'Partially Resolved'],
  MAX_QTY: 1e9
};
(function () {
  function install() {
    if (VGS._rmrcInstalled) return; VGS._rmrcInstalled = true;
    var A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer', RO = [A, ST, P, V], k, acc = {
      'rm.rc.meta': RO, 'rm.rc.report': RO, 'rm.rc.dept': RO, 'rm.rc.variances': RO, 'rm.rc.case.get': RO, 'rm.rc.preview': RO, 'rm.rc.ver.items': RO, 'rm.rc.ver.list': RO, 'rm.rc.ver.get': RO, 'rm.rc.export': RO,
      'rm.rc.ver.save': [A, ST], 'rm.rc.ver.submit': [A, ST], 'rm.rc.case.open': [A, ST], 'rm.rc.investigate': [A, ST], 'rm.rc.recount': [A, ST], 'rm.rc.link': [A, ST],
      'rm.rc.correct': [A], 'rm.rc.adjust': [A], 'rm.rc.audit': [A] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

VGS.modules = VGS.modules || [];
VGS.modules.push(function (reg) {
  var X = VGS.RMX, R = VGS.RM, C = VGS.RMRC, EPS = 1e-6;
  var S = function (v, n) { return VGS.util.str(v, n); };
  var fix = function (n) { return VGS.calc.fix(n); };
  var nz = function (v) { var n = Number(v); return n === n ? n : 0; };
  function K() { return VGS.RMST.core; }
  function bad(path, msg) { throw VGS.Err('VALIDATION', msg, [{ path: path, message: msg }]); }
  function allowed(user, a) { return !!(VGS.ACC && VGS.ACC.allowed(user, a)); }
  function mail(user) { return user && user.email ? user.email : (user && user.name ? user.name : ''); }
  function aud(ctx, user, action, id, field, from, to, reason) { VGS.audit(ctx, user, [X.audit(action, 'Reconciliation', id, field, from, to, reason)]); }
  function T(ctx, n) { return X.T(ctx, n); }
  function same(a, b) { return Math.abs(nz(a) - nz(b)) < EPS; }
  function dstr(ts) { return String(ts || '').slice(0, 10); }
  function validDate(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(K().utc(d)); }
  function locOf(ctx, v, depts) {
    v = S(v, 60);
    if (v === 'Stores' || v === 'Store') return { loc: 'Stores', dept: 'Store', label: 'Store' };
    var d = v.replace(/^Floor:/, ''); if (!d || depts.indexOf(d) < 0) bad('location', 'Choose a department or location from the list.');
    return { loc: 'Floor:' + d, dept: d, label: d };
  }
  function labelOf(loc) { return loc === 'Stores' ? 'Store' : String(loc).replace(/^Floor:/, ''); }
  function matLabel(m) { return K().codeOf(m) + ' – ' + K().nameOf(m) + (K().specOf(m) ? ' (' + K().specOf(m) + ')' : ''); }

  /* ---------- expected balances at a cutoff (the Phase 5 rules, by effective date) ---------- */
  /** { date: { 'rm|unit': { location: qty } } } for company locations, from one pass over the normalised ledger. */
  function balancesAt(ledger, dates) {
    var rows = K().normalise(ledger), out = {}, cmp = K().isCompany;
    dates.forEach(function (d) { out[d] = {}; });
    rows.forEach(function (x) {
      var r = x.r, k = r.rm_id + '|' + r.unit;
      dates.forEach(function (d) {
        if (x.d > d) return; var m = out[d], o = m[k] || (m[k] = {});
        if (cmp(r.from_loc)) o[r.from_loc] = fix((o[r.from_loc] || 0) - x.q);
        if (cmp(r.to_loc)) o[r.to_loc] = fix((o[r.to_loc] || 0) + x.q);
      });
    });
    return out;
  }
  function balAt(maps, d, rm, unit, loc) { var m = maps[d] && maps[d][rm + '|' + unit]; return fix(m && m[loc] ? m[loc] : 0); }

  /* ---------- verification / case / action indexes ---------- */
  function submittedIndex(ctx) {
    var heads = {}, out = [];
    T(ctx, 'RM_Physical_Verification_Header').all().forEach(function (h) { if (h.status === 'Submitted') heads[h.verification_id] = h; });
    T(ctx, 'RM_Physical_Verification_Items').all().forEach(function (i) { var h = heads[i.verification_id]; if (h && i.count_status === 'Counted') out.push({ h: h, i: i }); });
    return out;
  }
  function later(a, b) { var x = a.h.cutoff_ts + '|' + a.h.submitted_at, y = b.h.cutoff_ts + '|' + b.h.submitted_at; return x > y; }
  /** The latest SUBMITTED count per material+unit at a location whose cutoff date falls in [from, to]. */
  function countsFor(idx, loc, from, to) {
    var by = {};
    idx.forEach(function (x) { if (x.h.location_id !== loc || x.h.verification_date < from || x.h.verification_date > to) return; var k = x.i.material_id + '|' + x.i.unit; if (!by[k] || later(x, by[k])) by[k] = x; });
    return by;
  }
  function casesIdx(ctx) {
    var byItem = {}, byId = {}, list = T(ctx, 'RM_Reconciliation_Cases').all();
    list.forEach(function (c) { byItem[c.verification_item_id] = c; byId[c.case_id] = c; });
    var posted = {}, acts = T(ctx, 'RM_Reconciliation_Actions').all();
    acts.forEach(function (a) { if (a.action_status === 'Posted') posted[a.case_id] = (posted[a.case_id] || 0) + 1; });
    return { list: list, byItem: byItem, byId: byId, posted: posted, acts: acts };
  }
  function pendingIdx(ctx) {
    var heads = {}, out = [];
    T(ctx, 'RM_Consumption').all().forEach(function (h) { if (h.status === 'Draft' || h.status === 'Submitted') heads[h.cons_id] = h; });
    T(ctx, 'RM_Consumption_Lines').all().forEach(function (l) { var h = heads[l.cons_id]; if (h) out.push({ dept: h.department, date: h.cons_date, rm_id: l.rm_id, unit: l.unit, cons_id: h.cons_id }); });
    return out;
  }
  function pendingCount(pi, dept, rm, unit, ref) { var n = 0; pi.forEach(function (p) { if (p.dept === dept && p.rm_id === rm && p.unit === unit && p.date <= ref) n++; }); return n; }

  /** Physical-count status, investigation status and correction status stay separate in the data; this is the one place they are read together for display. */
  function statusOf(o) {
    if (!o.counted) return o.pending ? 'Consumption Reporting Pending' : 'Not Verified';
    var c = o.c, v = o.variance;
    if (c && c.resolution_status === 'Superseded') return 'Superseded';
    if (c && c.resolution_status === 'Resolved' && /^Recount/.test(c.resolution_label || '')) return 'Resolved';   // a matching recount closes the case even though the original count stays on file
    if (Math.abs(v) < EPS) return (c && !same(c.original_variance, 0)) ? 'Resolved' : 'Matched';
    if (o.pending && v < 0) return 'Consumption Reporting Pending';
    if (c && o.posted > 0) return 'Partially Resolved';
    if (c && c.investigation_status === 'Pending Investigation') return 'Pending Investigation';
    return v < 0 ? 'Shortage' : 'Excess';
  }

  /* ---------- the report ---------- */
  function reportData(ctx, user, p) {
    var k0 = K(), per = k0.period(ctx, p), ledger = X.ledger(ctx), depts = k0.allDepts(ctx, ledger), mats = X.mats(ctx), okMat = k0.filters(ctx, p, mats);
    var dep = S(p.department, 60), loc = S(p.location, 60), sf = S(p.status, 40), all = [];
    if (dep && dep !== 'Store' && depts.indexOf(dep) < 0) bad('department', 'Choose a department from the list.');
    depts.forEach(function (d) { all.push({ scope: k0.scopeOf('Floor:' + d, depts), dept: d }); });
    all.push({ scope: k0.scopeOf('Stores', depts), dept: 'Store' });
    if (dep) all = all.filter(function (t) { return t.dept === dep; });
    if (loc && loc !== 'all') { var want = (loc === 'Store' || loc === 'Stores') ? 'Stores' : (/^Floor:/.test(loc) ? loc : 'Floor:' + loc); all = all.filter(function (t) { return t.scope.loc === want; }); }
    if (!all.length) bad('location', 'The Department and Location filters do not match each other. Choose a department and a location that belong together.');
    var idx = submittedIndex(ctx), ci = casesIdx(ctx), pi = pendingIdx(ctx), pend = [], groups = [];
    all.forEach(function (t) {
      var B = k0.build(ctx, per, t.scope), rows = k0.reportRows(ctx, per, t.scope, B, mats, okMat), cnt = countsFor(idx, t.scope.loc, per.from, per.end), have = {};
      rows.forEach(function (r) { have[r.key] = r; });
      Object.keys(cnt).forEach(function (k) { var x = cnt[k], m = mats[x.i.material_id] || { rm_id: x.i.material_id }; if (have[k] || !okMat(x.i.material_id)) return;
        var stub = { key: k, rm_id: x.i.material_id, material_code: k0.codeOf(m), material_name: k0.nameOf(m), specification: k0.specOf(m), category: k0.catOf(m), unit: x.i.unit, opening: 0, inward: 0, issued: 0, returned: 0, consumed: 0, adjustments: 0, other: 0, closing: 0, quarantined: 0, usable: 0, reconciled: true, negative: false };
        rows.push(stub); have[k] = stub; });
      groups.push({ t: t, rows: rows, cnt: cnt });
      Object.keys(cnt).forEach(function (k) { if (pend.indexOf(cnt[k].h.verification_date) < 0) pend.push(cnt[k].h.verification_date); });
    });
    var maps = balancesAt(ledger, pend), kpiIssued = [], kpiCons = [], kpiRet = [], unresolved = 0, verified = 0, tracked = 0, out = [], flat = [];
    groups.forEach(function (g) {
      var t = g.t, rows = g.rows.map(function (r) {
        var x = g.cnt[r.key], row = { key: t.scope.loc + '|' + r.key, loc: t.scope.loc, loc_label: t.scope.label, dept: t.dept, kind: t.scope.kind, rm_id: r.rm_id, material_code: r.material_code, material_name: r.material_name, specification: r.specification, category: r.category, unit: r.unit,
          opening: r.opening, issued: r.issued, consumed: r.consumed, returned: r.returned, adjustments: r.adjustments, other: r.other, expected: r.closing, physical: null, variance: null, counted_on: '', cutoff_ts: '', verification_id: '', item_id: '', expected_at_count: null,
          case_id: '', pending_cons: pendingCount(pi, t.dept, r.rm_id, r.unit, x ? x.h.verification_date : per.end), negative: !!r.negative };
        var c = null;
        if (x) { var exp = balAt(maps, x.h.verification_date, r.rm_id, r.unit, t.scope.loc); c = ci.byItem[x.i.item_id] || null;
          row.physical = fix(nz(x.i.physical_qty)); row.expected_at_count = exp; row.variance = fix(row.physical - exp); row.counted_on = x.h.verification_date; row.cutoff_ts = x.h.cutoff_ts; row.verification_id = x.h.verification_id; row.item_id = x.i.item_id; row.case_id = c ? c.case_id : ''; }
        row.status = statusOf({ counted: !!x, variance: row.variance, c: c, pending: row.pending_cons > 0, posted: c ? (ci.posted[c.case_id] || 0) : 0 });
        row.resolution = (row.status === 'Resolved' && c) ? c.resolution_label : (row.status === 'Partially Resolved' && c ? c.resolution_label : '');
        row.can_resolve = !!x && C.UNRESOLVED.indexOf(row.status) >= 0 || (row.status === 'Consumption Reporting Pending' && !!x && row.variance !== null && Math.abs(row.variance) >= EPS);
        return row;
      });
      tracked += rows.length;
      rows.forEach(function (r) { if (r.physical !== null) verified++; if (C.UNRESOLVED.indexOf(r.status) >= 0) unresolved++; });
      if (t.scope.kind === 'dept') { kpiIssued = kpiIssued.concat(rows); }
      var shown = sf ? rows.filter(function (r) { return r.status === sf; }) : rows;
      var tot = {}, order = [];
      shown.forEach(function (r) { var a = tot[r.unit]; if (!a) { a = tot[r.unit] = { unit: r.unit, opening: 0, issued: 0, consumed: 0, returned: 0, adjustments: 0, expected: 0, physical: 0, variance: 0, counted: 0 }; order.push(r.unit); }
        ['opening', 'issued', 'consumed', 'returned', 'adjustments', 'expected'].forEach(function (f) { a[f] = fix(a[f] + r[f]); });
        if (r.physical !== null) { a.physical = fix(a.physical + r.physical); a.variance = fix(a.variance + r.variance); a.counted++; } });
      out.push({ loc: t.scope.loc, label: t.scope.label, dept: t.dept, kind: t.scope.kind, signs: k0.signsFor(t.scope.kind), formula: k0.formulaFor(t.scope.kind), rows: shown, totals: order.sort().map(function (u) { return tot[u]; }) });
      flat = flat.concat(shown);
    });
    var ut = k0.unitTotals;
    return { period: k0.periodOut(per), title: 'Reconciliation Report – ' + (per.mode === 'monthly' ? per.label : per.mode === 'daily' ? k0.longDate(per.from) : k0.longDate(per.from) + ' to ' + k0.longDate(per.end)), groups: out, rows: flat,
      kpi: { issued: ut(kpiIssued, function (r) { return r.issued; }), consumed: ut(kpiIssued, function (r) { return r.consumed; }), returned: ut(kpiIssued, function (r) { return r.returned; }), unresolved: unresolved, verified: verified, tracked: tracked,
        pending_consumption: flat.filter(function (r) { return r.pending_cons > 0; }).length },
      filters: { department: dep, location: loc || 'all', category: S(p.category, 60), status: sf }, generated_at: ctx.now(), generated_by: mail(user),
      warnings: flat.some(function (r) { return r.negative; }) ? ['Some rows show a negative balance on the report dates. This happens when a movement is dated before the material reached that location. Check the effective dates of those transactions.'] : [] };
  }
  reg('rm.rc.report', false, function (ctx, user, p) { return reportData(ctx, user, p || {}); });

  reg('rm.rc.dept', false, function (ctx, user, p) {
    var d = reportData(ctx, user, Object.assign({}, p || {}, { status: '' })), heads = T(ctx, 'RM_Physical_Verification_Header').all().filter(function (h) { return h.status === 'Submitted'; }), rows = [];
    d.groups.forEach(function (g) {
      var last = ''; heads.forEach(function (h) { if (h.location_id === g.loc && h.verification_date > last) last = h.verification_date; });
      var n = function (s) { return g.rows.filter(function (r) { return r.status === s; }).length; };
      rows.push({ dept: g.dept, loc: g.loc, label: g.label, tracked: g.rows.length, verified: g.rows.filter(function (r) { return r.physical !== null; }).length, matched: n('Matched') + n('Resolved'), shortages: n('Shortage'), excesses: n('Excess'),
        pending: n('Pending Investigation') + n('Partially Resolved'), consumption_pending: n('Consumption Reporting Pending'), last_verification: last });
    });
    return { period: d.period, title: 'Department Summary – ' + (d.period.mode === 'monthly' ? d.period.label : d.period.from + (d.period.mode === 'daily' ? '' : ' to ' + d.period.end)), rows: rows, generated_at: d.generated_at, generated_by: d.generated_by };
  });

  /* ---------- cases (live view) ---------- */
  function caseViews(ctx, cases) {
    var ledger = X.ledger(ctx), dates = [], ci = casesIdx(ctx), pi = pendingIdx(ctx), out = {};
    cases.forEach(function (c) { if (dates.indexOf(c.cutoff_date) < 0) dates.push(c.cutoff_date); });
    var maps = balancesAt(ledger, dates);
    cases.forEach(function (c) {
      var exp = balAt(maps, c.cutoff_date, c.material_id, c.unit, c.location_id), rem = fix(nz(c.physical_qty) - exp), posted = ci.posted[c.case_id] || 0, pc = pendingCount(pi, c.department_id, c.material_id, c.unit, c.cutoff_date);
      var st = statusOf({ counted: true, variance: rem, c: c, pending: pc > 0, posted: posted });
      if (c.resolution_status === 'Resolved' && /^Recount/.test(c.resolution_label || '')) rem = 0;
      out[c.case_id] = { c: c, expected: exp, remaining: rem, status: st, posted: posted, pending: pc, resolution: (st === 'Resolved' || st === 'Partially Resolved') ? c.resolution_label : '' };
    });
    return out;
  }
  function viewRow(v, mats) {
    var c = v.c, m = mats[c.material_id] || {}, k = K();
    return { case_id: c.case_id, verification_id: c.verification_id, item_id: c.verification_item_id, rm_id: c.material_id, material_code: c.material_code || k.codeOf(m), material_name: k.nameOf(m), specification: k.specOf(m), unit: c.unit, department: c.department_id, loc: c.location_id,
      cutoff_date: c.cutoff_date, expected: v.expected, physical: nz(c.physical_qty), original_expected: nz(c.expected_qty), original_variance: nz(c.original_variance), remaining: v.remaining, status: v.status, resolution: v.resolution, resolution_status: c.resolution_status,
      investigation_status: c.investigation_status, last_reason: c.last_reason || '', created_at: c.created_at, closed_at: c.closed_at || '', posted: v.posted, pending_cons: v.pending, parent_case: c.parent_case || '', superseded_by: c.superseded_by || '', created_by: c.created_by_email || '' };
  }

  reg('rm.rc.variances', false, function (ctx, user, p) {
    p = p || {}; var mats = X.mats(ctx), ci = casesIdx(ctx), dep = S(p.department, 60), rm = S(p.rm_id, 20), sf = S(p.status, 40), rs = S(p.reason, 80), from = S(p.from, 10), to = S(p.to, 10), reasons = {};
    ci.acts.forEach(function (a) { if (a.reason) (reasons[a.case_id] = reasons[a.case_id] || {})[a.reason] = 1; });
    if (from && !validDate(from)) bad('from', 'Choose a valid From date.'); if (to && !validDate(to)) bad('to', 'Choose a valid To date.'); if (from && to && from > to) bad('to', 'To date cannot be before the From date.');
    var list = ci.list.filter(function (c) { return (!dep || c.department_id === dep) && (!rm || c.material_id === rm) && (!from || c.cutoff_date >= from) && (!to || c.cutoff_date <= to); });
    var views = caseViews(ctx, list), rows = list.map(function (c) { var r = viewRow(views[c.case_id], mats); r.reasons = Object.keys(reasons[c.case_id] || {}); return r; });
    var cnt = { shortages: 0, excesses: 0, pending: 0, partial: 0, resolved: 0, other: 0 };
    rows.forEach(function (r) { if (r.status === 'Shortage') cnt.shortages++; else if (r.status === 'Excess') cnt.excesses++; else if (r.status === 'Pending Investigation') cnt.pending++; else if (r.status === 'Partially Resolved') cnt.partial++; else if (r.status === 'Resolved') cnt.resolved++; else cnt.other++; });
    rows = rows.filter(function (r) { return (!sf || r.status === sf) && (!rs || r.reasons.indexOf(rs) >= 0); });
    rows.sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
    return { rows: rows, counts: cnt, generated_at: ctx.now(), generated_by: mail(user) };
  });

  /** Posted ledger documents that touch a case's material at its location, with the quantity each CURRENTLY stands for (originals ± reconciliation corrections, reversals excluded). */
  function docsFor(ledger, c) {
    var rev = {}, docs = {}, order = [], CORR = { ISSUE: 1, SUPPLIER_RECEIPT: 1, CONSUMPTION: 1 };
    ledger.forEach(function (r) { if (r.movement_type === 'REVERSAL') rev[String(r.movement_key).replace(/^REV:/, '')] = 1; });
    ledger.forEach(function (r) {
      if (r.movement_type === 'REVERSAL' || rev[r.movement_key] || r.rm_id !== c.material_id || r.unit !== c.unit || (r.from_loc !== c.location_id && r.to_loc !== c.location_id)) return;
      var key = r.doc_id + '|' + r.movement_type, d = docs[key];
      if (!d) { d = docs[key] = { key: key, doc_id: r.doc_id, doc_type: r.doc_type, movement_type: r.movement_type, date: S(r.effective_date, 10) || dstr(r.timestamp), eff: 0, effect: 0, first_ts: r.timestamp, lines: [], ledger_ids: [], forward: null, posted_by: r.posted_by_email || r.user_name || '' }; order.push(key); }
      var neg = /:NEG$/.test(String(r.movement_key)), q = nz(r.qty);
      d.eff = fix(d.eff + (neg ? -q : q)); d.effect = fix(d.effect + (r.to_loc === c.location_id ? q : 0) - (r.from_loc === c.location_id ? q : 0)); d.lines.push(r); d.ledger_ids.push(r.ledger_id);
      if (!neg && !d.forward) d.forward = r; if (r.timestamp < d.first_ts) d.first_ts = r.timestamp;
    });
    return order.map(function (k) { var d = docs[k]; d.correctable = !!CORR[d.movement_type] && d.doc_type !== 'Reconciliation' && d.eff > EPS && !!d.forward && d.date <= c.cutoff_date; return d; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  }
  function docOut(d) { return { key: d.key, doc_id: d.doc_id, doc_type: d.doc_type, movement_type: d.movement_type, date: d.date, qty: d.eff, effect: d.effect, correctable: d.correctable, posted_by: d.posted_by, ledger_ids: d.ledger_ids }; }

  function mustCase(ctx, id) { var c = T(ctx, 'RM_Reconciliation_Cases').all().filter(function (x) { return x.case_id === S(id, 40); })[0]; if (!c) throw VGS.Err('NOT_FOUND', 'That reconciliation case was not found.'); return c; }
  function actionOut(a) { return { action_id: a.action_id, method: a.rectification_method, reason: a.reason, remarks: a.remarks, original_txn_ref: a.original_txn_ref, correcting_txn_ref: a.correcting_txn_ref, proposed_qty: a.proposed_qty, posted_qty: a.posted_qty, status: a.action_status,
    by: a.performed_by_email, at: a.timestamp, original_qty: a.original_qty, corrected_qty: a.corrected_qty, expected_before: a.expected_before, expected_after: a.expected_after, remaining_after: a.remaining_after, final_status: a.final_status, effective_date: a.effective_date, ledger_refs: a.ledger_refs }; }

  reg('rm.rc.case.get', false, function (ctx, user, p) {
    p = p || {}; var c = mustCase(ctx, p.case_id), mats = X.mats(ctx), v = caseViews(ctx, [c])[c.case_id], ledger = X.ledger(ctx), ci = casesIdx(ctx), docs = docsFor(ledger, c);
    var head = T(ctx, 'RM_Physical_Verification_Header').all().filter(function (h) { return h.verification_id === c.verification_id; })[0] || {};
    var acts = ci.acts.filter(function (a) { return a.case_id === c.case_id; }).sort(function (a, b) { return a.timestamp < b.timestamp ? -1 : 1; }).map(actionOut);
    var out = { kase: viewRow(v, mats), verification: { verification_id: head.verification_id, date: head.verification_date, cutoff_ts: head.cutoff_ts, verified_by: head.verified_by_email, submitted_at: head.submitted_at, recount_of: head.recount_of || '' },
      actions: acts, sources: docs.slice(0, 80).map(docOut), correctable: docs.filter(function (d) { return d.correctable; }).map(docOut), reasons: C.REASONS, methods: C.METHODS.map(function (m) { return { value: m[0], label: m[1] }; }),
      closed: v.status === 'Resolved' || v.status === 'Superseded', pending_cons: v.pending, department_kind: c.location_id === 'Stores' ? 'store' : 'dept' };
    if (allowed(user, 'rm.rc.audit')) out.audit = T(ctx, 'Audit_Log').all().filter(function (a) { return a.ref_type === 'Reconciliation' && (a.ref_id === c.case_id || a.ref_id === c.verification_id || acts.some(function (x) { return x.action_id === a.ref_id; })); })
      .map(function (a) { return { at: a.timestamp, by: a.user_name, action: a.action, field: a.field, from: a.previous_value, to: a.new_value, reason: a.reason }; });
    return out;
  });

  /* ---------- verification ---------- */
  function nowHM(ctx) { return ctx.now().slice(11, 16); }
  function unitsFor(ctx, ledger, mats, rm) {
    var us = {}, m = mats[rm]; if (m && m.base_unit) us[m.base_unit] = 1; ledger.forEach(function (r) { if (r.rm_id === rm) us[r.unit] = 1; }); return Object.keys(us);
  }
  reg('rm.rc.meta', false, function (ctx, user) {
    var k0 = K(), ledger = X.ledger(ctx), depts = k0.allDepts(ctx, ledger), mats = X.mats(ctx), cats = {}, list = [];
    Object.keys(mats).forEach(function (id) { var m = mats[id]; if (m.deleted_at) return; if (k0.catOf(m)) cats[k0.catOf(m)] = 1;
      list.push({ rm_id: id, material_code: k0.codeOf(m), material_name: k0.nameOf(m), specification: k0.specOf(m), category: k0.catOf(m), unit: m.base_unit || '', status: m.status || '' }); });
    list.sort(function (a, b) { return a.material_name < b.material_name ? -1 : a.material_name > b.material_name ? 1 : a.specification < b.specification ? -1 : 1; });
    return { today: X.today(ctx), now_time: nowHM(ctx), departments: depts, locations: depts.map(function (d) { return { value: 'Floor:' + d, label: d }; }).concat([{ value: 'Stores', label: 'Store' }]), categories: Object.keys(cats).sort(), materials: list,
      reasons: C.REASONS, methods: C.METHODS.map(function (m) { return { value: m[0], label: m[1] }; }), statuses: C.STATUSES, units: R.UNITS };
  });

  /** The materials a counter should count at a location. It deliberately carries NO expected quantity, so a count is never a copy of the ERP balance. */
  reg('rm.rc.ver.items', false, function (ctx, user, p) {
    var k0 = K(), ledger = X.ledger(ctx), depts = k0.allDepts(ctx, ledger), L = locOf(ctx, (p || {}).location, depts), mats = X.mats(ctx), seen = {}, out = [];
    ledger.forEach(function (r) { if (r.from_loc !== L.loc && r.to_loc !== L.loc) return; var k = r.rm_id + '|' + r.unit; if (seen[k]) return; var m = mats[r.rm_id]; if (!m || m.deleted_at || m.status === 'Inactive') return; seen[k] = 1;
      out.push({ rm_id: r.rm_id, material_code: k0.codeOf(m), material_name: k0.nameOf(m), specification: k0.specOf(m), category: k0.catOf(m), unit: r.unit }); });
    out.sort(function (a, b) { return a.material_name < b.material_name ? -1 : a.material_name > b.material_name ? 1 : a.specification < b.specification ? -1 : a.specification > b.specification ? 1 : a.unit < b.unit ? -1 : 1; });
    return { location: L.loc, label: L.label, items: out };
  });

  function loadVer(ctx, id) {
    var h = T(ctx, 'RM_Physical_Verification_Header').all().filter(function (x) { return x.verification_id === S(id, 40); })[0]; if (!h) throw VGS.Err('NOT_FOUND', 'That physical verification was not found.');
    return { h: h, items: T(ctx, 'RM_Physical_Verification_Items').all().filter(function (i) { return i.verification_id === h.verification_id; }) };
  }
  function cleanItems(ctx, p, ledger, mats) {
    var list = Array.isArray(p.items) ? p.items : [], seen = {}, out = [], errs = [];
    list.forEach(function (it, n) {
      var raw = it.qty; if (raw === '' || raw === null || raw === undefined) return;   // blank = not counted, never zero
      var rm = S(it.rm_id, 20), m = mats[rm], unit = S(it.unit, 20), q = VGS.util.num(typeof raw === 'string' ? raw.replace(/,/g, '') : raw);
      if (!m || m.deleted_at) { errs.push({ path: 'items.' + n, message: 'Choose a material from the list.' }); return; }
      if (unitsFor(ctx, ledger, mats, rm).indexOf(unit) < 0) { errs.push({ path: 'items.' + n, message: 'Unit ' + (unit || '(blank)') + ' is not valid for ' + K().nameOf(m) + '.' }); return; }
      if (!(q === q) || q > C.MAX_QTY) { errs.push({ path: 'items.' + n, message: 'Enter the quantity counted for ' + K().nameOf(m) + ' as a number, zero or more.' }); return; }
      var k = rm + '|' + unit; if (seen[k]) { errs.push({ path: 'items.' + n, message: K().nameOf(m) + ' is entered twice.' }); return; } seen[k] = 1;
      out.push({ rm_id: rm, unit: unit, qty: fix(q), code: K().codeOf(m) });
    });
    if (errs.length) throw VGS.Err('VALIDATION', errs[0].message, errs);
    return out;
  }
  function checkHeader(ctx, p, depts) {
    var L = locOf(ctx, p.location, depts), date = S(p.date, 10), time = S(p.time, 5) || '00:00';
    if (!validDate(date)) bad('date', 'Choose a valid verification date.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) bad('time', 'Enter the time of the count as HH:MM.');
    var today = X.today(ctx); if (date > today) bad('date', 'A count cannot be dated in the future.');
    if (date === today && time > nowHM(ctx)) bad('time', 'The cutoff time cannot be later than the current time.');
    return { L: L, date: date, time: time, ts: date + 'T' + time + ':00' + (ctx.now().slice(19) || '+05:30') };
  }

  reg('rm.rc.ver.save', false, function (ctx, user, p) {
    p = p || {}; var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
    return ctx.lock.run(function () {
      var tH = T(ctx, 'RM_Physical_Verification_Header'), tI = T(ctx, 'RM_Physical_Verification_Items'), dup = tH.all().filter(function (x) { return x.request_id === rid; })[0];
      if (dup) return { verification_id: dup.verification_id, status: dup.status, version: dup.version, replay: true };
      var ledger = X.ledger(ctx), depts = K().allDepts(ctx, ledger), mats = X.mats(ctx), hd = checkHeader(ctx, p, depts), items = cleanItems(ctx, p, ledger, mats), cur = null, now = ctx.now();
      if (p.verification_id) { cur = loadVer(ctx, p.verification_id).h; if (cur.status !== 'Draft') throw VGS.Err('VALIDATION', 'Only a draft verification can be edited. A submitted count is permanent.');
        if (p.version !== undefined && p.version !== null && Number(p.version) !== cur.version) throw VGS.Err('CONFLICT', 'This verification was changed by someone else. Reload and try again.'); }
      var id = cur ? cur.verification_id : X.id(ctx, 'rm_pv', 'PV', true);
      if (cur) tI.purge(function (i) { return i.verification_id === id; });
      tI.insert(items.map(function (it, n) { return { item_id: id + '-' + ('0' + (n + 1)).slice(-2), verification_id: id, material_id: it.rm_id, variant_id: it.rm_id, material_code: it.code, physical_qty: it.qty, unit: it.unit, count_status: 'Counted' }; }));
      var h = Object.assign({ created_at: now, verified_by_email: mail(user), recount_of: '', recount_case: '' }, cur || {}, { verification_id: id, verification_date: hd.date, cutoff_ts: hd.ts, department_id: hd.L.dept, location_id: hd.L.loc, status: 'Draft', remarks: S(p.remarks, 300),
        item_count: items.length, version: cur ? cur.version + 1 : 1, request_id: rid, updated_at: now, submitted_at: '' });
      tH.save('verification_id', h); aud(ctx, user, cur ? 'PV_DRAFT_UPDATE' : 'PV_DRAFT_CREATE', id, 'verification', '', hd.L.label + ' · ' + hd.ts + ' · ' + items.length + ' count(s)', 'by ' + mail(user));
      var out = { verification_id: id, status: 'Draft', version: h.version };
      if (p.submit && allowed(user, 'rm.rc.ver.submit')) { var s = submit(ctx, user, id); out.status = s.status; out.results = s.results; out.version = s.version; }
      return out;
    });
  });

  /** Creates the case for one counted item when its variance is not zero. Idempotent: one case per verification item. */
  function ensureCase(ctx, user, h, it, maps, parent) {
    var existing = casesIdx(ctx).byItem[it.item_id]; if (existing) return existing;
    var exp = balAt(maps, h.verification_date, it.material_id, it.unit, h.location_id), v = fix(nz(it.physical_qty) - exp); if (Math.abs(v) < EPS) return null;
    var id = X.id(ctx, 'rm_rc_case', 'RC', true), now = ctx.now();
    var c = { case_id: id, verification_item_id: it.item_id, verification_id: h.verification_id, material_id: it.material_id, variant_id: it.variant_id || it.material_id, material_code: it.material_code, department_id: h.department_id, location_id: h.location_id, unit: it.unit,
      cutoff_date: h.verification_date, expected_qty: exp, physical_qty: nz(it.physical_qty), original_variance: v, remaining_variance: v, investigation_status: 'Open', resolution_status: 'Unresolved', resolution_label: '', parent_case: parent || '', superseded_by: '', last_reason: '', investigation_note: '',
      created_at: now, created_by_email: mail(user), closed_at: '', version: 1, request_id: 'case:' + it.item_id, updated_at: now, ledger_mark: ledgerMark(ctx) };
    T(ctx, 'RM_Reconciliation_Cases').insert([c]);
    aud(ctx, user, 'RECON_CASE_OPEN', id, h.department_id + ' · ' + it.material_code, 'expected ' + exp + ' ' + it.unit, 'physical ' + c.physical_qty + ' · variance ' + v + ' ' + it.unit, 'verification ' + h.verification_id + ' by ' + mail(user));
    return c;
  }
  /** Highest ledger sequence at the moment a case is opened: a transaction linked as "missing" must have been recorded AFTER it (no clock needed). */
  function ledgerMark(ctx) { var l = X.ledger(ctx), m = 0; l.forEach(function (r) { if (r.seq > m) m = r.seq; }); return m; }
  function saveCase(ctx, c, patch) { var next = Object.assign({}, c, patch, { version: c.version + 1, updated_at: ctx.now() }); T(ctx, 'RM_Reconciliation_Cases').save('case_id', next); return next; }

  function submit(ctx, user, id) {
    var v = loadVer(ctx, id), h = v.h, items = v.items.filter(function (i) { return i.count_status === 'Counted'; }), ledger = X.ledger(ctx), now = ctx.now();
    if (h.status === 'Draft') {
      if (!items.length) bad('items', 'Enter the quantity counted for at least one material before submitting.');
      var today = X.today(ctx); if (h.verification_date > today) bad('date', 'A count cannot be dated in the future.');
      h = Object.assign({}, h, { status: 'Submitted', submitted_at: now, verified_by_email: h.verified_by_email || mail(user), version: h.version + 1, updated_at: now }); T(ctx, 'RM_Physical_Verification_Header').save('verification_id', h);
      aud(ctx, user, 'PV_SUBMIT', h.verification_id, h.department_id, '', items.length + ' count(s) · cutoff ' + h.cutoff_ts, 'by ' + mail(user));
    } else if (h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'This verification cannot be submitted.');
    var maps = balancesAt(ledger, [h.verification_date]), mats = X.mats(ctx), results = [], recount = h.recount_case ? casesIdx(ctx).byId[h.recount_case] : null;
    items.forEach(function (it) {
      var exp = balAt(maps, h.verification_date, it.material_id, it.unit, h.location_id), v2 = fix(nz(it.physical_qty) - exp), m = mats[it.material_id] || {}, c = null, parent = (recount && recount.material_id === it.material_id && recount.unit === it.unit) ? recount.case_id : '';
      if (Math.abs(v2) >= EPS) c = ensureCase(ctx, user, h, it, maps, parent);
      if (parent) {
        var live = recount;
        if (Math.abs(v2) < EPS && live.resolution_status !== 'Resolved' && live.resolution_status !== 'Superseded') {
          saveCase(ctx, live, { resolution_status: 'Resolved', resolution_label: 'Recount Matched', remaining_variance: 0, closed_at: now });
          logRecount(ctx, user, live, h, 'Recount matched the expected stock', exp, it.physical_qty, 'Resolved — Recount Matched');
        } else if (c && live.resolution_status !== 'Superseded' && live.resolution_status !== 'Resolved') {
          saveCase(ctx, live, { resolution_status: 'Superseded', resolution_label: 'Superseded by recount ' + c.case_id, superseded_by: c.case_id, closed_at: now });
          logRecount(ctx, user, live, h, 'Recount still differs from expected; new case ' + c.case_id, exp, it.physical_qty, 'Superseded by ' + c.case_id);
        }
      }
      results.push({ rm_id: it.material_id, material_code: it.material_code, material_name: K().nameOf(m), specification: K().specOf(m), unit: it.unit, physical: nz(it.physical_qty), expected: exp, variance: v2, case_id: c ? c.case_id : '',
        status: Math.abs(v2) < EPS ? 'Matched' : v2 < 0 ? 'Shortage' : 'Excess' });
    });
    return { status: 'Submitted', version: h.version, results: results };
  }
  function logRecount(ctx, user, c, h, note, exp, phys, finalStatus) {
    var id = X.id(ctx, 'rm_rc_act', 'RCA', true);
    T(ctx, 'RM_Reconciliation_Actions').insert([{ action_id: id, case_id: c.case_id, rectification_method: 'Physical Recount', reason: 'Physical Counting Error', remarks: note, original_txn_ref: c.verification_id, correcting_txn_ref: h.verification_id, proposed_qty: 0, posted_qty: 0, action_status: 'Completed',
      performed_by_email: mail(user), timestamp: ctx.now(), request_id: 'recount:' + h.verification_id + ':' + c.case_id, material_code: c.material_code, department_id: c.department_id, original_qty: nz(c.physical_qty), corrected_qty: nz(phys), expected_before: nz(c.expected_qty), expected_after: nz(exp), remaining_after: fix(nz(phys) - nz(exp)), ledger_refs: '', moves_json: '', final_status: finalStatus, effective_date: h.verification_date }]);
    aud(ctx, user, 'RECON_RECOUNT_RESULT', c.case_id, c.department_id + ' · ' + c.material_code, 'physical ' + c.physical_qty + ' vs expected ' + c.expected_qty, 'recount ' + phys + ' vs expected ' + exp, note + ' · ' + finalStatus + ' · by ' + mail(user));
  }
  reg('rm.rc.ver.submit', false, function (ctx, user, p) {
    return ctx.lock.run(function () { var v = loadVer(ctx, (p || {}).verification_id); if (v.h.status === 'Draft' && p.version !== undefined && p.version !== null && Number(p.version) !== v.h.version) throw VGS.Err('CONFLICT', 'This verification was changed by someone else. Reload and try again.'); return submit(ctx, user, v.h.verification_id); });
  });

  reg('rm.rc.ver.list', false, function (ctx, user, p) {
    p = p || {}; var loc = S(p.location, 60), st = S(p.status, 20), mats = X.mats(ctx), items = T(ctx, 'RM_Physical_Verification_Items').all(), ci = casesIdx(ctx), by = {};
    items.forEach(function (i) { (by[i.verification_id] = by[i.verification_id] || []).push(i); });
    var rows = T(ctx, 'RM_Physical_Verification_Header').all().filter(function (h) { return (!loc || h.location_id === loc) && (!st || h.status === st); }).map(function (h) {
      var its = by[h.verification_id] || [], n = 0, mismatch = 0;
      its.forEach(function (i) { var c = ci.byItem[i.item_id]; if (c) { mismatch++; } n++; });
      return { verification_id: h.verification_id, date: h.verification_date, cutoff_ts: h.cutoff_ts, department: h.department_id, loc: h.location_id, status: h.status, verified_by: h.verified_by_email, created_at: h.created_at, submitted_at: h.submitted_at, version: h.version,
        counted: n, differences: h.status === 'Submitted' ? mismatch : null, recount_of: h.recount_of || '', recount_case: h.recount_case || '', remarks: h.remarks || '' };
    });
    rows.sort(function (a, b) { return a.cutoff_ts < b.cutoff_ts ? 1 : -1; });
    return { rows: rows.slice(0, 300) };
  });

  reg('rm.rc.ver.get', false, function (ctx, user, p) {
    var v = loadVer(ctx, (p || {}).verification_id), h = v.h, mats = X.mats(ctx), out = { header: { verification_id: h.verification_id, date: h.verification_date, time: String(h.cutoff_ts).slice(11, 16), cutoff_ts: h.cutoff_ts, department: h.department_id, loc: h.location_id, status: h.status,
      verified_by: h.verified_by_email, submitted_at: h.submitted_at, remarks: h.remarks || '', version: h.version, recount_of: h.recount_of || '', recount_case: h.recount_case || '' }, items: [] };
    var maps = h.status === 'Submitted' ? balancesAt(X.ledger(ctx), [h.verification_date]) : null, ci = casesIdx(ctx);
    v.items.forEach(function (i) { var m = mats[i.material_id] || {}, row = { item_id: i.item_id, rm_id: i.material_id, material_code: i.material_code, material_name: K().nameOf(m), specification: K().specOf(m), unit: i.unit, qty: nz(i.physical_qty) };
      if (maps) { row.expected = balAt(maps, h.verification_date, i.material_id, i.unit, h.location_id); row.variance = fix(row.qty - row.expected); var c = ci.byItem[i.item_id]; row.case_id = c ? c.case_id : ''; }   // expected is revealed only AFTER submission
      out.items.push(row); });
    return out;
  });

  /* ---------- investigation, recount ---------- */
  function newActionId(ctx) { return X.id(ctx, 'rm_rc_act', 'RCA', true); }
  function actionRow(ctx, user, c, method, p, extra) {
    return Object.assign({ action_id: extra.id, case_id: c.case_id, rectification_method: method, reason: S(p.reason, 80), remarks: S(p.remarks, 500), original_txn_ref: '', correcting_txn_ref: '', proposed_qty: 0, posted_qty: 0, action_status: 'Posting', performed_by_email: mail(user), timestamp: ctx.now(),
      request_id: S(p.request_id, 80), material_code: c.material_code, department_id: c.department_id, original_qty: 0, corrected_qty: 0, expected_before: 0, expected_after: 0, remaining_after: 0, ledger_refs: '', moves_json: '', final_status: '', effective_date: '' }, extra.f || {});
  }
  function mustReason(p) {
    var r = S(p.reason, 80), rem = S(p.remarks, 500), errs = [];
    if (C.REASONS.indexOf(r) < 0) errs.push({ path: 'reason', message: 'Select the reason for the variance.' });
    else if (r === 'Other' && rem.length < 5) errs.push({ path: 'remarks', message: 'Describe the reason in the remarks when you choose “Other”.' });
    if (rem.length < 3) errs.push({ path: 'remarks', message: 'Enter a short explanation of why this correction is being made.' });
    if (errs.length) throw VGS.Err('VALIDATION', errs[0].message, errs);
    return { reason: r, remarks: rem };
  }
  /** A case that has reached zero variance by itself (e.g. the missing transaction was already recorded in its own workflow) may still be LINKED to that transaction for the record. */
  function needOpen(v, allowDerived) {
    if (v.status === 'Superseded' || v.status === 'Matched' || (v.status === 'Resolved' && !(allowDerived && v.c.resolution_status !== 'Resolved'))) throw VGS.Err('VALIDATION', 'This case is already ' + v.status.toLowerCase() + '. Nothing more can be posted against it.');
  }

  reg('rm.rc.case.open', false, function (ctx, user, p) {
    return ctx.lock.run(function () {
      var it = T(ctx, 'RM_Physical_Verification_Items').all().filter(function (i) { return i.item_id === S((p || {}).item_id, 60); })[0]; if (!it) throw VGS.Err('NOT_FOUND', 'That count was not found.');
      var h = loadVer(ctx, it.verification_id).h; if (h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'Only a submitted count can be investigated.');
      var c = ensureCase(ctx, user, h, it, balancesAt(X.ledger(ctx), [h.verification_date]), ''); if (!c) throw VGS.Err('VALIDATION', 'This count matches the expected stock, so there is nothing to resolve.');
      return { case_id: c.case_id };
    });
  });
  reg('rm.rc.investigate', false, function (ctx, user, p) {
    p = p || {}; var note = S(p.remarks, 500); if (note.length < 3) bad('remarks', 'Enter a short note about what is being investigated.');
    return ctx.lock.run(function () {
      var c = mustCase(ctx, p.case_id), v = caseViews(ctx, [c])[c.case_id]; needOpen(v);
      var id = newActionId(ctx), a = actionRow(ctx, user, c, 'Investigation', { reason: p.reason, remarks: note, request_id: S(p.request_id, 80) }, { id: id, f: { action_status: 'Recorded', expected_before: v.expected, expected_after: v.expected, remaining_after: v.remaining, final_status: 'Pending Investigation' } });
      T(ctx, 'RM_Reconciliation_Actions').insert([a]); saveCase(ctx, c, { investigation_status: 'Pending Investigation', investigation_note: note });
      aud(ctx, user, 'RECON_INVESTIGATE', c.case_id, c.department_id + ' · ' + c.material_code, 'investigation ' + c.investigation_status, 'Pending Investigation', note + ' · by ' + mail(user));
      return { action_id: id, status: 'Pending Investigation' };
    });
  });
  reg('rm.rc.recount', false, function (ctx, user, p) {
    p = p || {}; var rr = mustReason({ reason: p.reason || 'Physical Counting Error', remarks: p.remarks });
    return ctx.lock.run(function () {
      var c = mustCase(ctx, p.case_id), v = caseViews(ctx, [c])[c.case_id]; needOpen(v);
      var open = T(ctx, 'RM_Physical_Verification_Header').all().filter(function (h) { return h.status === 'Draft' && h.recount_case === c.case_id; })[0];
      if (open) return { verification_id: open.verification_id, replay: true };
      var tH = T(ctx, 'RM_Physical_Verification_Header'), id = X.id(ctx, 'rm_pv', 'PV', true), now = ctx.now();
      tH.save('verification_id', { verification_id: id, verification_date: X.today(ctx), cutoff_ts: now.slice(0, 16) + ':00' + (now.slice(19) || '+05:30'), department_id: c.department_id, location_id: c.location_id, status: 'Draft', verified_by_email: mail(user), created_at: now, submitted_at: '', recount_of: c.verification_id, recount_case: c.case_id,
        remarks: 'Recount requested: ' + rr.remarks, item_count: 0, version: 1, request_id: 'recount:' + c.case_id + ':' + now, updated_at: now });
      var aid = newActionId(ctx);
      T(ctx, 'RM_Reconciliation_Actions').insert([actionRow(ctx, user, c, 'Physical Recount', { reason: rr.reason, remarks: rr.remarks, request_id: S(p.request_id, 80) }, { id: aid, f: { action_status: 'Recorded', correcting_txn_ref: id, original_txn_ref: c.verification_id, expected_before: v.expected, remaining_after: v.remaining, final_status: v.status } })]);
      aud(ctx, user, 'RECON_RECOUNT_REQUEST', c.case_id, c.department_id + ' · ' + c.material_code, 'no stock change', 'recount draft ' + id, rr.reason + ' · ' + rr.remarks + ' · by ' + mail(user));
      return { verification_id: id, action_id: aid };
    });
  });

  /* ---------- rectification plans (shared by the preview and the posting) ---------- */
  function lotsAt(ledger, rm, unit, loc) {
    var bal = R.balances(ledger), first = {}, out = [];
    ledger.forEach(function (r) { if (r.rm_id === rm && r.unit === unit && first[r.lot_key] === undefined) first[r.lot_key] = r.seq; });
    Object.keys(bal).forEach(function (k) { var b = bal[k]; if (b.rm_id === rm && b.unit === unit && b.loc === loc && b.qty > EPS) out.push({ lot_key: b.lot_key, batch_no: b.batch_no, package_type: b.package_type, qty: b.qty, packages: b.packages, seq: first[b.lot_key] || 0 }); });
    return out;
  }
  function effect(moves, loc) { var e = 0; moves.forEach(function (m) { e += (m.to_loc === loc ? m.qty : 0) - (m.from_loc === loc ? m.qty : 0); }); return fix(e); }

  function planCorrect(ctx, c, p, ledger, id) {
    var doc = docsFor(ledger, c).filter(function (d) { return d.key === S(p.txn_key, 80) || d.doc_id === S(p.txn_ref, 40); })[0];
    if (!doc) bad('txn_key', 'Select the original transaction to correct.');
    if (!doc.correctable) bad('txn_key', doc.date > c.cutoff_date ? 'That transaction is dated after the count cutoff (' + c.cutoff_date + '), so it cannot explain this variance.' : 'That transaction cannot be corrected here. Only a posted Material Issue, Material Inward or Production Consumption can be.');
    var cq = VGS.util.num(typeof p.correct_qty === 'string' ? p.correct_qty.replace(/,/g, '') : p.correct_qty); if (!(cq === cq) || cq > C.MAX_QTY) bad('correct_qty', 'Enter the correct quantity as a number, zero or more.');
    var delta = fix(cq - doc.eff); if (Math.abs(delta) < EPS) bad('correct_qty', 'The transaction already stands for ' + doc.eff + ' ' + c.unit + ' — nothing to correct. (If you just posted this, it has been applied.)');
    var f = doc.forward, pos = delta > 0, from = pos ? f.from_loc : f.to_loc, to = pos ? f.to_loc : f.from_loc, need = Math.abs(delta), seen = {}, lots = [], moves = [];
    doc.lines.forEach(function (r) { if (!seen[r.lot_key]) { seen[r.lot_key] = 1; lots.push(r); } });
    var bal = R.balances(ledger), comp = R.isCompanyLoc(from);
    lots = lots.map(function (r) { var b = R.at(bal, r.lot_key, from); return { r: r, cap: comp ? b.qty : nz(r.qty), b: b }; }).sort(function (a, b) { return b.cap - a.cap; });
    lots.forEach(function (l) {
      if (need < EPS || l.cap < EPS) return; var take = Math.min(need, l.cap), pk = comp ? (take >= l.b.qty - EPS ? l.b.packages : fix(l.b.packages * take / l.b.qty)) : (nz(l.r.qty) > 0 ? fix(nz(l.r.packages) * take / nz(l.r.qty)) : 0);
      moves.push({ movement_key: id + ':COR:' + (moves.length + 1) + (pos ? '' : ':NEG'), movement_type: doc.movement_type, doc_type: doc.doc_type, doc_id: doc.doc_id, line_id: l.r.line_id, rm_id: c.material_id, lot_key: l.r.lot_key, batch_no: l.r.batch_no, package_type: l.r.package_type, unit: c.unit,
        from_loc: from, to_loc: to, packages: pk, qty: fix(take), effective_date: doc.date, note: 'Reconciliation correction ' + id + ' (' + c.case_id + '): ' + doc.eff + ' → ' + fix(cq) + ' ' + c.unit });
      need = fix(need - take);
    });
    if (need > EPS) bad('correct_qty', 'Not enough stock to apply this correction: ' + fix(Math.abs(delta) - need) + ' ' + c.unit + ' is available in ' + labelOf(from) + ' for the lots of this transaction, the correction needs ' + Math.abs(delta) + '.');
    return { moves: moves, original_qty: doc.eff, corrected_qty: fix(cq), original_ref: doc.doc_id, correcting_ref: id, proposed_qty: Math.abs(delta), effective_date: doc.date, label: doc.movement_type === 'CONSUMPTION' ? 'Consumption Corrected' : doc.movement_type === 'ISSUE' ? 'Issue Corrected' : 'Inward Corrected' };
  }
  function planAdjust(ctx, c, v, p, ledger, id) {
    var q = VGS.util.num(typeof p.quantity === 'string' ? p.quantity.replace(/,/g, '') : p.quantity); if (!(q === q) || q <= 0 || q > C.MAX_QTY) bad('quantity', 'Enter the adjustment quantity as a number greater than zero.');
    var rem = v.remaining; if (Math.abs(rem) < EPS) bad('quantity', 'There is no remaining variance to adjust.');
    if (q > Math.abs(rem) + EPS) bad('quantity', 'The adjustment cannot be larger than the remaining variance of ' + Math.abs(rem) + ' ' + c.unit + '.');
    var short = rem < 0, moves = [], need = q, lots = lotsAt(ledger, c.material_id, c.unit, c.location_id);
    if (short) {
      lots.sort(function (a, b) { return a.seq - b.seq; });
      lots.forEach(function (l) { if (need < EPS) return; var take = Math.min(need, l.qty), pk = take >= l.qty - EPS ? l.packages : fix(l.packages * take / l.qty);
        moves.push({ movement_key: id + ':ADJ:' + (moves.length + 1), movement_type: 'ADJUSTMENT', doc_type: 'Reconciliation', doc_id: id, line_id: '', rm_id: c.material_id, lot_key: l.lot_key, batch_no: l.batch_no, package_type: l.package_type, unit: c.unit, from_loc: c.location_id, to_loc: R.LOCS.ADJUST, packages: pk, qty: fix(take), effective_date: c.cutoff_date, note: 'Authorized adjustment (shortage) ' + id + ' for ' + c.case_id });
        need = fix(need - take); });
      if (need > EPS) bad('quantity', 'Only ' + fix(q - need) + ' ' + c.unit + ' is recorded in stock lots at this location right now, so a shortage of ' + q + ' cannot be removed. Check the dates of recent transactions first.');
    } else {
      var last = null; ledger.forEach(function (r) { if (r.rm_id === c.material_id && r.unit === c.unit && r.to_loc === c.location_id && r.movement_type !== 'REVERSAL' && (!last || r.seq > last.seq)) last = r; });
      var lk = last ? last.lot_key : R.lotKey(c.material_id, R.NO_BATCH, c.unit, R.NO_PACK), bn = last ? last.batch_no : R.NO_BATCH, pt = last ? last.package_type : R.NO_PACK;
      moves.push({ movement_key: id + ':ADJ:1', movement_type: 'ADJUSTMENT', doc_type: 'Reconciliation', doc_id: id, line_id: '', rm_id: c.material_id, lot_key: lk, batch_no: bn, package_type: pt, unit: c.unit, from_loc: R.LOCS.ADJUST, to_loc: c.location_id, packages: 0, qty: fix(q), effective_date: c.cutoff_date, note: 'Authorized adjustment (excess) ' + id + ' for ' + c.case_id });
    }
    return { moves: moves, original_qty: 0, corrected_qty: 0, original_ref: '', correcting_ref: id, proposed_qty: fix(q), effective_date: c.cutoff_date, label: short ? 'Stock Adjusted (shortage written off)' : 'Stock Adjusted (excess recorded)' };
  }
  function planLink(ctx, c, v, p, ledger, ci) {
    var ref = S(p.txn_ref, 40); if (!ref) bad('txn_ref', 'Enter the reference of the transaction you recorded.');
    if (ci.acts.some(function (a) { return a.correcting_txn_ref === ref && a.action_status === 'Posted' && a.rectification_method === 'Record Missing Transaction'; })) bad('txn_ref', ref + ' has already been linked to a reconciliation case, so it cannot be counted again.');
    var rev = {}; ledger.forEach(function (r) { if (r.movement_type === 'REVERSAL') rev[String(r.movement_key).replace(/^REV:/, '')] = 1; });
    var rows = ledger.filter(function (r) { return r.doc_id === ref && r.doc_type !== 'Reconciliation' && r.movement_type !== 'REVERSAL' && !rev[r.movement_key] && r.rm_id === c.material_id && r.unit === c.unit && (r.from_loc === c.location_id || r.to_loc === c.location_id); });
    if (!rows.length) bad('txn_ref', 'No posted movement of this material to or from ' + labelOf(c.location_id) + ' was found for “' + ref + '”. Record it in Material Issue, Material Return or Resin Production first.');
    var firstSeq = rows[0].seq, dt = S(rows[0].effective_date, 10) || dstr(rows[0].timestamp); rows.forEach(function (r) { if (r.seq < firstSeq) firstSeq = r.seq; });
    if (dt > c.cutoff_date) bad('txn_ref', ref + ' is dated ' + dt + ', after the count cutoff (' + c.cutoff_date + '), so it cannot explain this variance.');
    if (firstSeq <= nz(c.ledger_mark)) bad('txn_ref', ref + ' was recorded before this discrepancy was raised, so it is not a missing transaction. Use “Correct an Existing Transaction” if its quantity is wrong.');
    var eff = effect(rows.map(function (r) { return { from_loc: r.from_loc, to_loc: r.to_loc, qty: nz(r.qty) }; }), c.location_id), before = fix(v.remaining + eff);   // the ledger already holds this transaction, so "before" adds its effect back
    if (Math.abs(eff) < EPS || eff * before <= 0) bad('txn_ref', ref + ' moves ' + Math.abs(eff) + ' ' + c.unit + ' ' + (eff > 0 ? 'into' : 'out of') + ' ' + labelOf(c.location_id) + ', which does not reduce the ' + (before < 0 ? 'shortage' : 'excess') + '.');
    if (Math.abs(eff) > Math.abs(before) + EPS) bad('txn_ref', ref + ' moves ' + Math.abs(eff) + ' ' + c.unit + ', more than the variance of ' + Math.abs(before) + ' it was meant to explain.');
    return { moves: [], recorded: true, effect: eff, expected_before: fix(v.expected - eff), expected_after: v.expected, remaining_before: before, remaining_after: v.remaining, original_qty: 0, corrected_qty: 0, original_ref: '', correcting_ref: ref, proposed_qty: Math.abs(eff), effective_date: dt, label: 'Missing Transaction Recorded' };
  }

  function planFor(ctx, user, c, v, method, p, id) {
    var ledger = X.ledger(ctx), pl;
    if (method === 'CORRECT') pl = planCorrect(ctx, c, p, ledger, id);
    else if (method === 'ADJUST') pl = planAdjust(ctx, c, v, p, ledger, id);
    else if (method === 'MISSING') pl = planLink(ctx, c, v, p, ledger, casesIdx(ctx));
    else bad('method', 'Choose a rectification method.');
    if (pl.recorded) return pl;
    pl.effect = pl.effect !== undefined ? pl.effect : effect(pl.moves, c.location_id);
    pl.expected_before = v.expected; pl.expected_after = fix(v.expected + pl.effect); pl.remaining_before = v.remaining; pl.remaining_after = fix(nz(c.physical_qty) - pl.expected_after);
    return pl;
  }
  function planOut(pl, c) {
    return { original_ref: pl.original_ref, correcting_ref: pl.correcting_ref, original_qty: pl.original_qty, corrected_qty: pl.corrected_qty, difference: fix(pl.corrected_qty - pl.original_qty), proposed_qty: pl.proposed_qty, effect: pl.effect, expected_before: pl.expected_before, expected_after: pl.expected_after,
      physical: nz(c.physical_qty), remaining_before: pl.remaining_before, remaining_after: pl.remaining_after, unit: c.unit, location: labelOf(c.location_id), effective_date: pl.effective_date, will_post: pl.moves.length, label: pl.label,
      outcome: Math.abs(pl.remaining_after) < EPS ? 'Resolved — ' + pl.label : 'Partially Resolved — ' + Math.abs(pl.remaining_after) + ' ' + c.unit + ' ' + (pl.remaining_after < 0 ? 'shortage' : 'excess') + ' would remain' };
  }
  reg('rm.rc.preview', false, function (ctx, user, p) {
    p = p || {}; var c = mustCase(ctx, p.case_id), v = caseViews(ctx, [c])[c.case_id]; needOpen(v, S(p.method, 12) === 'MISSING'); return planOut(planFor(ctx, user, c, v, S(p.method, 12), p, 'RCA-PREVIEW'), c);
  });

  /** One posting routine for A, B and C. The action row is written FIRST (Posting) with the exact move list, then the ledger, then the action is closed (Posted). If anything is cut short, the same request resumes the stored move list under its fixed movement keys. */
  function post(ctx, user, p, method, kind) {
    p = p || {}; var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
    return ctx.lock.run(function () {
      var ci = casesIdx(ctx), prev = ci.acts.filter(function (a) { return a.request_id === rid; })[0];
      if (prev) {
        if (prev.action_status === 'Posting' && prev.moves_json) { finish(ctx, user, mustCase(ctx, prev.case_id), prev, JSON.parse(prev.moves_json), kind); }
        var c0 = mustCase(ctx, prev.case_id); return { action_id: prev.action_id, status: 'Posted', replay: true, kase: viewRow(caseViews(ctx, [c0])[c0.case_id], X.mats(ctx)) };
      }
      var rr = mustReason(p), c = mustCase(ctx, p.case_id), v = caseViews(ctx, [c])[c.case_id]; needOpen(v, method === 'MISSING');
      if (v.pending > 0 && v.remaining < 0 && method !== 'MISSING') throw VGS.Err('VALIDATION', 'Production consumption for this department is still waiting for verification (' + v.pending + ' report' + (v.pending === 1 ? '' : 's') + '). Wait for it to be verified; the shortage may not be real.');
      var id = newActionId(ctx), pl = planFor(ctx, user, c, v, method, p, id);
      var a = actionRow(ctx, user, c, kind, { reason: rr.reason, remarks: rr.remarks, request_id: rid }, { id: id, f: { original_txn_ref: pl.original_ref, correcting_txn_ref: pl.correcting_ref, proposed_qty: pl.proposed_qty, original_qty: pl.original_qty, corrected_qty: pl.corrected_qty, expected_before: pl.expected_before,
        expected_after: pl.expected_after, remaining_after: pl.remaining_after, effective_date: pl.effective_date, moves_json: JSON.stringify(pl.moves) } });
      T(ctx, 'RM_Reconciliation_Actions').insert([a]);
      try { finish(ctx, user, c, a, pl.moves, kind, pl); }
      catch (e) { if (e && e.code === 'VALIDATION') { T(ctx, 'RM_Reconciliation_Actions').save('action_id', Object.assign({}, a, { action_status: 'Failed', final_status: 'Not posted: ' + S(e.message, 200) })); } throw e; }
      var c2 = mustCase(ctx, c.case_id); return { action_id: id, status: 'Posted', plan: planOut(pl, c), kase: viewRow(caseViews(ctx, [c2])[c2.case_id], X.mats(ctx)) };
    });
  }
  function finish(ctx, user, c, a, moves, kind, pl) {
    var n = moves.length ? X.post(ctx, user, moves) : 0, c1 = mustCase(ctx, c.case_id), v = caseViews(ctx, [c1])[c1.case_id], label = pl ? pl.label : '';
    if (!label) label = a.final_status || '';
    var done = Math.abs(v.remaining) < EPS, st = done ? 'Resolved' : 'Partially Resolved', refs = moves.map(function (m) { return m.movement_key; }).join(', ');
    var fin = Object.assign({}, a, { action_status: 'Posted', posted_qty: a.proposed_qty, expected_after: v.expected, remaining_after: v.remaining, ledger_refs: refs, final_status: st + (label ? ' — ' + label : '') });
    T(ctx, 'RM_Reconciliation_Actions').save('action_id', fin);
    saveCase(ctx, c1, { remaining_variance: v.remaining, resolution_status: done ? 'Resolved' : 'Partially Resolved', resolution_label: label || c1.resolution_label, last_reason: a.reason, closed_at: done ? ctx.now() : '' });
    aud(ctx, user, 'RECON_' + (kind === 'Stock Adjustment' ? 'ADJUST' : kind === 'Record Missing Transaction' ? 'LINK_TXN' : 'CORRECT'), a.action_id, c1.department_id + ' · ' + c1.material_code + ' (' + c1.material_id + '/' + c1.variant_id + ') · ' + c1.case_id,
      'expected ' + c1.expected_qty + ' · physical ' + c1.physical_qty + ' · variance ' + c1.original_variance + ' ' + c1.unit + ' → ' + a.original_txn_ref + ' ' + a.original_qty + ' → ' + a.corrected_qty, a.correcting_txn_ref + ' · posted ' + a.proposed_qty + ' ' + c1.unit + ' · remaining ' + v.remaining + ' · ' + fin.final_status,
      a.reason + ' · ' + a.remarks + ' · ' + kind + ' · by ' + mail(user));
    return n;
  }
  reg('rm.rc.correct', false, function (ctx, user, p) { return post(ctx, user, p, 'CORRECT', 'Correct Transaction'); });
  reg('rm.rc.adjust', false, function (ctx, user, p) { return post(ctx, user, p, 'ADJUST', 'Stock Adjustment'); });
  reg('rm.rc.link', false, function (ctx, user, p) { return post(ctx, user, p, 'MISSING', 'Record Missing Transaction'); });

  /* ---------- audit + export / print (client side; the server enforces permission and writes the audit record) ---------- */
  reg('rm.rc.audit', false, function (ctx, user, p) {
    var id = S((p || {}).ref_id, 40), rows = T(ctx, 'Audit_Log').all().filter(function (a) { return a.ref_type === 'Reconciliation' && (!id || a.ref_id === id); }).slice(-500).reverse();
    return { rows: rows.map(function (a) { return { at: a.timestamp, by: a.user_name, action: a.action, ref_id: a.ref_id, field: a.field, from: a.previous_value, to: a.new_value, reason: a.reason }; }) };
  });
  reg('rm.rc.export', false, function (ctx, user, p) {
    p = p || {}; var kind = S(p.kind, 10) === 'print' ? 'print' : 'export';
    return ctx.lock.run(function () { aud(ctx, user, kind === 'print' ? 'RECON_REPORT_PRINT' : 'RECON_REPORT_EXPORT', S(p.tab, 30) || 'report', 'report', '', S(p.summary, 240), 'by ' + mail(user)); return { ok: true }; });
  });
});
