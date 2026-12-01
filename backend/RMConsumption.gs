/**
 * VGSIPL Raw Material — RMConsumption.gs
 * Material Consumption: records of material actually used in production, their verification, the stock posting, and the period report.
 *
 * The ERP has no Daily Production Report yet, so this file holds the minimal consumption record (draft -> submitted -> verified) that a future DPR can
 * write to through the same tables (RM_Consumption.source_ref carries the DPR / production entry id). Nothing here changes Sales or any existing RM table:
 * a VERIFIED record appends ledger rows (Floor:<department> -> Consumed) through the existing, idempotent X.post; draft/submitted records never touch stock;
 * reading, filtering or exporting the report never writes. A verified record is corrected only by an auditable REVERSAL.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};

VGS.RMC = {
  SCHEMA: {
    RM_Consumption: ['cons_id', 'cons_date', 'department', 'production_line', 'shift', 'source_ref', 'run_id', 'production_cbm', 'note', 'status', 'request_id', 'version',
      'recorded_by', 'recorded_by_id', 'recorded_at', 'submitted_by', 'submitted_by_id', 'submitted_at', 'verified_by', 'verified_by_id', 'verified_at', 'closed_by', 'closed_at', 'close_reason',
      'created_at', 'created_by', 'updated_at', 'updated_by'],
    RM_Consumption_Lines: ['line_id', 'cons_id', 'line_seq', 'rm_id', 'lot_key', 'batch_no', 'package_type', 'unit', 'qty', 'gsm', 'flute', 'note']
  },
  NUMERIC: { production_cbm: 1 },
  CATS: ['Resin', 'Hardener', 'Colour', 'Glue', 'Paper'],
  LIVE: ['Draft', 'Submitted', 'Verified'],
  MAX_SPAN_DAYS: 3660
};
(function () {
  function install() {
    if (VGS._rmcInstalled) return; VGS._rmcInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer', RO = [A, ST, P, V];
    for (k in VGS.RMC.SCHEMA) VGS.SCHEMA[k] = VGS.RMC.SCHEMA[k];
    for (k in VGS.RMC.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = { 'rm.cons.report': RO, 'rm.cons.get': RO, 'rm.cons.save': [A, ST, P], 'rm.cons.submit': [A, ST, P], 'rm.cons.return': [A, ST, P], 'rm.cons.cancel': [A, ST, P], 'rm.cons.verify': [A, P], 'rm.cons.reverse': [A, P] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, U = function () { return VGS.util; }, C = VGS.RMC;
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }

  /* ---------- dates (all 'YYYY-MM-DD', UTC arithmetic, no time zones involved) ---------- */
  function dms(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; }
  function ds(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function addDays(s, n) { return ds(dms(s) + n * 86400000); }
  function diffDays(a, b) { return Math.round((dms(b) - dms(a)) / 86400000); }
  function addMonths(s, n) { var d = new Date(dms(s)), m = d.getUTCMonth() + n, ty = d.getUTCFullYear() + Math.floor(m / 12), tm = ((m % 12) + 12) % 12, dim = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate(); return ds(Date.UTC(ty, tm, Math.min(d.getUTCDate(), dim))); }
  function monthEnd(s) { var d = new Date(dms(s)); return ds(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)); }
  function minD(a, b) { return a < b ? a : b; }

  /** The reporting period: Daily = the date; Weekly = Monday-Sunday containing it; Monthly = the calendar month; Custom = start..end (any length). */
  C.period = function (mode, date, start, end) {
    var s, e;
    if (mode === 'daily') { s = e = date; }
    else if (mode === 'weekly') { s = addDays(date, -((new Date(dms(date)).getUTCDay() + 6) % 7)); e = addDays(s, 6); }
    else if (mode === 'monthly') { s = date.slice(0, 8) + '01'; e = monthEnd(s); }
    else { s = start; e = end; }
    return { mode: mode, start: s, end: e, days: diffDays(s, e) + 1 };
  };
  /** The comparison period, equivalent in length and position. Returns null for "No Comparison". */
  C.comparePeriod = function (p, kind) {
    var s, e;
    if (kind === 'none') return null;
    if (kind === 'prev') {
      if (p.mode === 'daily') s = e = addDays(p.start, -1);
      else if (p.mode === 'weekly') { s = addDays(p.start, -7); e = addDays(p.end, -7); }
      else if (p.mode === 'monthly') { s = addMonths(p.start, -1); e = monthEnd(s); }
      else { e = addDays(p.start, -1); s = addDays(e, -(p.days - 1)); }
    } else {
      var n = kind === 'year' ? -12 : -1;
      s = addMonths(p.start, n); e = p.mode === 'monthly' ? monthEnd(s) : addMonths(p.end, n);
    }
    return { start: s, end: e, days: diffDays(s, e) + 1, kind: kind };
  };

  /* ---------- reading ---------- */
  /** supplier of every lot = supplier of its first supplier receipt (the existing inward record). */
  X.lotSuppliers = function (ctx) {
    var heads = {}; X.T(ctx, 'RM_Inwards').all().forEach(function (h) { heads[h.inward_id] = h; });
    var out = {};
    X.T(ctx, 'RM_Inward_Lines').all().forEach(function (l) {
      var h = heads[l.inward_id]; if (!h || h.status !== 'Posted' || h.source !== 'Supplier') return;
      var key = h.inward_date + '|' + h.inward_id, cur = out[l.lot_key];
      if (!cur || key < cur.k) out[l.lot_key] = { k: key, supplier_id: h.supplier_id, supplier_name: h.supplier_name };
    });
    return out;
  };
  /** One row per consumption line with its record's fields, material master and supplier. */
  X.consRows = function (ctx) {
    var mats = X.mats(ctx), sup = X.lotSuppliers(ctx), heads = {};
    X.T(ctx, 'RM_Consumption').all().forEach(function (h) { heads[h.cons_id] = h; });
    return X.T(ctx, 'RM_Consumption_Lines').all().filter(function (l) { return heads[l.cons_id]; }).map(function (l) {
      var h = heads[l.cons_id], m = mats[l.rm_id] || {}, s = sup[l.lot_key] || {};
      return { cons_id: l.cons_id, line_id: l.line_id, line_seq: l.line_seq, date: h.cons_date, department: h.department, production_line: h.production_line, shift: h.shift, source_ref: h.source_ref, run_id: h.run_id,
        production_cbm: h.production_cbm, status: h.status, version: h.version, rm_id: l.rm_id, material_type: m.rm_type || '', grade: m.grade || l.rm_id, supplier_id: s.supplier_id || '', supplier_name: s.supplier_name || '',
        batch_no: l.batch_no, lot_key: l.lot_key, unit: l.unit, qty: l.qty, gsm: String(l.gsm == null ? '' : l.gsm), flute: String(l.flute == null ? '' : l.flute), package_type: l.package_type, recorded_by: h.recorded_by, verified_by: h.verified_by };
    });
  };
  function prodKey(r) { return r.source_ref ? 'S:' + U().key(r.source_ref) : 'C:' + r.cons_id; }

  /** Applies the report filters. Entry-level: line, shift, status, and "the entry used this paper / glue / resin" for every attribute filter. Line-level: material type, and each attribute filter narrows only lines of its own material. */
  function select(rows, range, f) {
    var by = {};
    rows.forEach(function (r) { if (r.date < range.start || r.date > range.end || C.LIVE.indexOf(r.status) < 0) return; (by[r.cons_id] = by[r.cons_id] || []).push(r); });
    var attr = [
      ['resin_grade', 'Resin', function (r) { return r.rm_id === f.resin_grade; }],
      ['paper_supplier', 'Paper', function (r) { return r.supplier_id === f.paper_supplier; }],
      ['gsm', 'Paper', function (r) { return r.gsm === String(f.gsm); }],
      ['flute', 'Paper', function (r) { return U().key(r.flute) === U().key(f.flute); }],
      ['glue_supplier', 'Glue', function (r) { return r.supplier_id === f.glue_supplier; }]
    ].filter(function (a) { return f[a[0]]; });
    var out = [];
    Object.keys(by).forEach(function (id) {
      var ls = by[id], h = ls[0];
      if (f.status && h.status !== f.status) return;
      if (f.line && h.production_line !== f.line) return;
      if (f.shift && h.shift !== f.shift) return;
      if (!attr.every(function (a) { return ls.some(function (l) { return l.material_type === a[1] && a[2](l); }); })) return;
      ls.forEach(function (l) {
        if (f.material_type && l.material_type !== f.material_type) return;
        if (!attr.every(function (a) { return l.material_type !== a[1] || a[2](l); })) return;
        out.push(l);
      });
    });
    return out;
  }

  /** Totals per material, and per CBM. Production CBM is counted ONCE per production entry (its source_ref, or the record itself), never once per material line. */
  function totals(sel) {
    var kg = { Total: 0, Other: 0 }, ent = { Total: {} }, other = {}, ids = {};
    C.CATS.forEach(function (c) { kg[c] = 0; ent[c] = {}; });
    sel.forEach(function (r) {
      ids[r.cons_id] = 1;
      if (r.unit !== 'KG') { other[r.unit] = fix((other[r.unit] || 0) + r.qty); return; }
      var c = C.CATS.indexOf(r.material_type) >= 0 ? r.material_type : 'Other', k = prodKey(r), cbm = r.production_cbm > 0 ? r.production_cbm : 0;
      kg[c] = fix(kg[c] + r.qty); kg.Total = fix(kg.Total + r.qty);
      if (c !== 'Other') ent[c][k] = Math.max(ent[c][k] || 0, cbm);
      ent.Total[k] = Math.max(ent.Total[k] || 0, cbm);
    });
    var den = {}, per = {}, entries = {};
    Object.keys(ent).forEach(function (c) { var s = 0, n = 0; Object.keys(ent[c]).forEach(function (k) { s = fix(s + ent[c][k]); n++; }); den[c] = s; entries[c] = n; per[c] = s > 0 ? kg[c] / s : null; });
    per.Total = den.Total > 0 ? kg.Total / den.Total : null;
    return { kg: kg, den: den, per: per, entries: entries, records: Object.keys(ids).length, lines: sel.length, other_units: other };
  }

  /* ---------- approved standards (reused from RM_BOM_Standards; nothing invented) ---------- */
  function stdIndex(ctx) {
    var stds = X.T(ctx, 'RM_BOM_Standards').all().filter(function (s) { return s.status === 'Active' && s.unit === 'KG'; });
    var models = {}; X.T(ctx, 'Sales_Order_Models').all().forEach(function (m) { models[m.model_line_id] = m; });
    var issues = {}; X.T(ctx, 'RM_Issues').all().forEach(function (i) { issues[i.issue_id] = i; });
    var byRun = {};
    X.T(ctx, 'RM_Issue_Order_Allocations').all().forEach(function (a) {
      var i = issues[a.issue_id]; if (a.status !== 'Active' || !i || i.issue_status === 'Cancelled' || !i.batch_id) return;
      (byRun[i.batch_id] = byRun[i.batch_id] || []).push(a);
    });
    var cache = {};
    return function (rmId, runId) {
      var ck = rmId + '|' + runId; if (cache[ck] !== undefined) return cache[ck];
      var al = byRun[runId] || [], types = {}, cols = {}, nt = 0, nc = 0;
      al.forEach(function (a) { var m = models[a.model_line_id]; if (!m) return; var t = U().key(m.resin_type), c = U().key(m.color); if (t && !types[t]) { types[t] = 1; nt++; } if (c && !cols[c]) { cols[c] = 1; nc++; } });
      var mine = stds.filter(function (s) { return s.rm_id === rmId; }), any = mine.filter(function (s) { return s.attribute === 'any'; });
      var spec = mine.filter(function (s) { return (s.attribute === 'resin_type' && nt === 1 && types[U().key(s.attr_value)]) || (s.attribute === 'color' && nc === 1 && cols[U().key(s.attr_value)]); });
      var pick = spec.length ? (spec.length === 1 ? spec[0] : null) : (any.length === 1 ? any[0] : null);   // two different specific standards = ambiguous = not used
      return (cache[ck] = pick ? pick.qty_per_cbm : null);
    };
  }
  /** Actual vs approved standard per material, only over the production entries for which a standard can be established. */
  function variance(ctx, sel) {
    var std = stdIndex(ctx), by = {};
    sel.forEach(function (r) { if (r.unit !== 'KG') return; var b = by[r.rm_id] = by[r.rm_id] || { rm_id: r.rm_id, grade: r.grade, material_type: r.material_type, actual: 0, entries: {}, cov: {} }; b.actual = fix(b.actual + r.qty); (b.entries[prodKey(r)] = b.entries[prodKey(r)] || []).push(r); });
    return Object.keys(by).map(function (id) {
      var b = by[id], total = Object.keys(b.entries).length, got = 0, actualCov = 0, standard = 0;
      Object.keys(b.entries).forEach(function (k) {
        var ls = b.entries[k], rate = std(id, ls[0].run_id), cbm = ls[0].production_cbm > 0 ? ls[0].production_cbm : 0;
        if (rate === null || !(cbm > 0)) return;
        got++; standard = fix(standard + cbm * rate); ls.forEach(function (l) { actualCov = fix(actualCov + l.qty); });
      });
      var o = { rm_id: id, grade: b.grade, material_type: b.material_type, actual: b.actual, entries: total, entries_with_standard: got };
      if (got) { o.actual_covered = actualCov; o.standard = standard; o.variance = fix(actualCov - standard); o.variance_pct = standard > 0 ? (actualCov - standard) / standard * 100 : null; }
      return o;
    }).sort(function (a, b) { return a.grade < b.grade ? -1 : 1; });
  }

  X.linkedOrders = function (ctx, runId) {
    if (!runId) return [];
    var issues = {}; X.T(ctx, 'RM_Issues').all().forEach(function (i) { issues[i.issue_id] = i; });
    var models = {}; X.T(ctx, 'Sales_Order_Models').all().forEach(function (m) { models[m.model_line_id] = m; });
    var seen = {}, out = [];
    X.T(ctx, 'RM_Issue_Order_Allocations').all().forEach(function (a) {
      var i = issues[a.issue_id]; if (a.status !== 'Active' || !i || i.issue_status === 'Cancelled' || i.batch_id !== runId) return;
      var k = a.order_id + '|' + a.model_line_id; if (seen[k]) return; seen[k] = 1;
      var m = models[a.model_line_id] || {}; out.push({ order_id: a.order_id, model_name: m.model_name || '', resin_type: m.resin_type || '', color: m.color || '' });
    });
    return out;
  };

  /* ---------- the report ---------- */
  X.consReport = function (ctx, p) {
    var errs = [], mode = S(p.mode, 10) || 'daily', today = X.today(ctx), date = S(p.date, 10) || today, start = S(p.start, 10), end = S(p.end, 10), cmpKind = S(p.compare, 10) || 'prev';
    if (['daily', 'weekly', 'monthly', 'custom'].indexOf(mode) < 0) X.err(errs, 'mode', 'Choose Daily, Weekly, Monthly or Custom.');
    if (['prev', 'month', 'year', 'none'].indexOf(cmpKind) < 0) X.err(errs, 'compare', 'Choose how to compare.');
    if (mode === 'custom') {
      if (!U().isDate(start)) X.err(errs, 'start', 'Enter the start date.'); if (!U().isDate(end)) X.err(errs, 'end', 'Enter the end date.');
      if (U().isDate(start) && U().isDate(end)) { if (end < start) X.err(errs, 'end', 'The end date cannot be before the start date.'); else if (diffDays(start, end) + 1 > C.MAX_SPAN_DAYS) X.err(errs, 'end', 'Choose a range of at most ten years.'); }
    } else if (!U().isDate(date)) X.err(errs, 'date', 'Enter a valid date.');
    _checkErrs(errs);
    var f = {}; ['line', 'shift', 'resin_grade', 'flute', 'paper_supplier', 'gsm', 'glue_supplier', 'material_type', 'status'].forEach(function (k) { f[k] = S((p.filters || {})[k], 80); });
    if (f.status && C.LIVE.indexOf(f.status) < 0) f.status = '';
    var per = C.period(mode, date, start, end), incomplete = per.end > today, elapsed = Math.max(0, Math.min(per.days, diffDays(per.start, today) + 1));
    var cmp = C.comparePeriod(per, cmpKind), elapsedApplied = false;
    if (cmp && incomplete && p.elapsed_only) { elapsedApplied = true; if (elapsed <= 0) cmp = null; else cmp = { start: cmp.start, end: minD(cmp.end, addDays(cmp.start, elapsed - 1)), days: Math.min(cmp.days, elapsed), kind: cmpKind }; }
    var rows = X.consRows(ctx), cur = select(rows, per, f), ct = totals(cur), cmpT = null, cmpSel = null;
    if (cmp) { cmpSel = select(rows, cmp, f); cmpT = totals(cmpSel); }
    var keys = C.CATS.concat(['Total']), hasCmp = !!(cmpT && cmpT.lines > 0);
    function delta(a, b) { if (!hasCmp || a === null || b === null || a === undefined || b === undefined) return { available: false }; var d = a - b; return { available: true, previous: b, diff: d, pct: b > 0 ? d / b * 100 : null, direction: Math.abs(d) < 1e-9 ? 'flat' : d > 0 ? 'up' : 'down' }; }
    var kpi = {}; keys.forEach(function (k) { kpi[k] = { kg: ct.kg[k], den: ct.den[k], per: ct.per[k], entries: ct.entries[k], kg_delta: delta(ct.kg[k], cmpT ? cmpT.kg[k] : null), per_delta: delta(ct.per[k], cmpT ? cmpT.per[k] : null) }; });
    // register = the lines behind the KPIs, newest first
    var reg = cur.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.cons_id < b.cons_id ? 1 : a.cons_id > b.cons_id ? -1 : a.line_seq - b.line_seq; });
    // dynamic filter options from the data and masters, never hardcoded
    var live = rows.filter(function (r) { return C.LIVE.indexOf(r.status) >= 0; }), uniq = function (fn) { var o = {}; live.forEach(function (r) { var v = fn(r); if (v && v[0]) o[v[0]] = v[1]; }); return Object.keys(o).sort().map(function (k) { return { value: k, label: o[k] }; }); };
    var mats = X.mats(ctx), options = {
      lines: uniq(function (r) { return [r.production_line, r.production_line]; }), shifts: VGS.RM.SHIFTS.concat(uniq(function (r) { return [r.shift, r.shift]; }).map(function (o) { return o.value; }).filter(function (v) { return VGS.RM.SHIFTS.indexOf(v) < 0; })),
      resin_grades: Object.keys(mats).filter(function (id) { return mats[id].rm_type === 'Resin'; }).map(function (id) { return { value: id, label: mats[id].grade }; }),
      flutes: uniq(function (r) { return r.material_type === 'Paper' ? [r.flute, r.flute] : null; }), gsms: uniq(function (r) { return r.material_type === 'Paper' ? [r.gsm, r.gsm + ' GSM'] : null; }),
      paper_suppliers: uniq(function (r) { return r.material_type === 'Paper' ? [r.supplier_id, r.supplier_name] : null; }), glue_suppliers: uniq(function (r) { return r.material_type === 'Glue' ? [r.supplier_id, r.supplier_name] : null; }),
      material_types: C.CATS.concat(VGS.RM.TYPES.filter(function (t) { return C.CATS.indexOf(t) < 0; })), statuses: C.LIVE.slice()
    };
    var provisional = {}; cur.forEach(function (r) { if (r.status !== 'Verified') provisional[r.cons_id] = 1; });
    var closed = {}; rows.forEach(function (r) { if (r.date >= per.start && r.date <= per.end && C.LIVE.indexOf(r.status) < 0) closed[r.cons_id] = r.status; });
    return {
      today: today, period: { mode: mode, start: per.start, end: per.end, days: per.days, incomplete: incomplete, elapsed_days: elapsed },
      compare: cmp ? { kind: cmpKind, start: cmp.start, end: cmp.end, days: cmp.days, elapsed_applied: elapsedApplied, has_data: hasCmp, records: cmpT.records } : { kind: 'none' },
      kpi: kpi, other_units: ct.other_units, records: ct.records, provisional_records: Object.keys(provisional).length, closed_records: Object.keys(closed).length,
      efficiency: { volume_cbm: ct.den.Total, volume_entries: ct.entries.Total, volume_delta: delta(ct.den.Total, cmpT ? cmpT.den.Total : null), variance: variance(ctx, cur) },
      rows: reg, options: options, filters: f
    };
  };

  /* ---------- record handling ---------- */
  var MOD_ID = function (ctx) { return X.id(ctx, 'RMCON', 'CON', true); };
  function loadRec(ctx, id) {
    var h = X.T(ctx, 'RM_Consumption').all().filter(function (x) { return x.cons_id === id; })[0];
    if (!h) throw VGS.Err('NOT_FOUND', 'Consumption record not found.');
    var lines = X.T(ctx, 'RM_Consumption_Lines').all().filter(function (l) { return l.cons_id === id; }).sort(function (a, b) { return a.line_seq - b.line_seq; });
    return { h: h, lines: lines };
  }
  function floorBal(ctx, dept) {
    var bal = VGS.RM.balances(X.ledger(ctx)), out = {}, loc = VGS.RM.locFloor(dept);
    Object.keys(bal).forEach(function (k) { if (bal[k].loc === loc) out[bal[k].lot_key] = bal[k]; });
    return out;
  }
  /** Sum per lot must not exceed what the department holds. Returns messages by line index. */
  function stockErrors(ctx, dept, lines, errs) {
    var fb = floorBal(ctx, dept), sum = {};
    lines.forEach(function (l, i) {
      var b = fb[l.lot_key]; sum[l.lot_key] = fix((sum[l.lot_key] || 0) + l.qty);
      if (!b || b.qty <= 0) X.err(errs, 'lines[' + i + '].lot_key', 'The ' + dept + ' department holds none of this lot.');
      else if (sum[l.lot_key] > b.qty + 1e-9) X.err(errs, 'lines[' + i + '].qty', 'The ' + dept + ' department holds only ' + b.qty + ' ' + b.unit + ' of this lot.');
    });
  }
  function audit(ctx, user, id, action, from, to, reason) { VGS.audit(ctx, user, [X.audit(action, 'Consumption', id, 'status', from, to, reason)]); }
  function expectVersion(h, p) { X.optimistic(h, p.expected_version, 'consumption record'); }

  /** Validates and normalises header + lines of a draft/submission. */
  function resolve(ctx, p, existingId) {
    var errs = [], h = p.header || {}, e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx), mats = X.mats(ctx);
    var date = S(h.cons_date, 10), dept = S(h.department, 60), line = S(h.production_line, 60), shift = S(h.shift, 30), src = S(h.source_ref, 60), run = S(h.run_id, 60), note = S(h.note, 500);
    var cbmRaw = (h.production_cbm === '' || h.production_cbm == null) ? 0 : VGS.RM.num(h.production_cbm);
    if (!U().isDate(date)) e('cons_date', 'Enter the consumption date.'); else if (date > today) e('cons_date', 'The consumption date cannot be in the future.');
    if (X.departments(ctx).indexOf(dept) < 0) e('department', 'Select the department that used the material.');
    if (!line) e('production_line', 'Enter the production line.');
    if (VGS.RM.SHIFTS.indexOf(shift) < 0) e('shift', 'Select the shift.');
    if (!(cbmRaw >= 0 && cbmRaw <= 1e7)) e('production_cbm', 'Enter the production volume in CBM (0 if none was produced).');
    var raw = Array.isArray(p.lines) ? p.lines : [];
    if (!raw.length) e('lines', 'Add at least one material line.'); else if (raw.length > VGS.RM.MAX_LINES) e('lines', 'At most ' + VGS.RM.MAX_LINES + ' material lines per record.');
    var fb = X.departments(ctx).indexOf(dept) >= 0 ? floorBal(ctx, dept) : {}, seen = {}, lines = [];
    raw.slice(0, VGS.RM.MAX_LINES).forEach(function (l, i) {
      var key = S(l.lot_key, 200), q = VGS.RM.num(l.qty), b = fb[key], pth = 'lines[' + i + '].';
      if (!key) { e(pth + 'lot_key', 'Select the material lot.'); return; }
      if (!b) { e(pth + 'lot_key', 'This lot is not held by the ' + (dept || 'selected') + ' department.'); return; }
      if (seen[key]) e(pth + 'lot_key', 'The same lot is on another line. Combine them.'); seen[key] = 1;
      if (!(q > 0 && q <= VGS.RM.MAX_QTY)) e(pth + 'qty', 'Enter the quantity consumed (more than 0).');
      var m = mats[b.rm_id] || {}, gsm = S(l.gsm, 8), flute = S(l.flute, 10);
      if (m.rm_type === 'Paper') { if (gsm && !/^\d{1,4}(\.\d)?$/.test(gsm)) e(pth + 'gsm', 'GSM must be a number such as 120.'); } else { gsm = ''; flute = ''; }
      lines.push({ rm_id: b.rm_id, lot_key: key, batch_no: b.batch_no, package_type: b.package_type, unit: b.unit, qty: q, gsm: gsm, flute: flute, note: S(l.note, 200) });
    });
    if (!errs.length) stockErrors(ctx, dept, lines, errs);
    // the same production entry must carry the same volume everywhere, so its CBM is counted once
    if (src && cbmRaw >= 0) {
      X.T(ctx, 'RM_Consumption').all().forEach(function (o) { if (o.cons_id !== existingId && C.LIVE.indexOf(o.status) >= 0 && U().key(o.source_ref) === U().key(src) && Math.abs(o.production_cbm - cbmRaw) > 1e-9) e('production_cbm', 'Production entry "' + src + '" already carries ' + o.production_cbm + ' CBM (' + o.cons_id + '). Use the same figure so the volume is counted once.'); });
    }
    _checkErrs(errs);
    return { header: { cons_date: date, department: dept, production_line: line, shift: shift, source_ref: src, run_id: run, production_cbm: cbmRaw, note: note }, lines: lines };
  }

  /** Posts a verified record to the ledger: Floor:<department> -> Consumed. Idempotent: a movement key is posted once, ever. */
  function postRecord(ctx, user, h, lines) {
    var fb = floorBal(ctx, h.department), moves = lines.map(function (l) {
      var b = fb[l.lot_key], pk = (!b || b.qty <= 0) ? 0 : (l.qty >= b.qty - 1e-9 ? b.packages : fix(b.packages * l.qty / b.qty));
      return { effective_date: h.cons_date, movement_key: l.line_id + ':CON', movement_type: 'CONSUMPTION', doc_type: 'Consumption', doc_id: h.cons_id, line_id: l.line_id, rm_id: l.rm_id, lot_key: l.lot_key, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit,
        from_loc: VGS.RM.locFloor(h.department), to_loc: VGS.RM.LOCS.CONSUMED, packages: pk, qty: l.qty, note: 'Consumed on ' + h.cons_date + ' · ' + h.production_line };
    });
    return X.post(ctx, user, moves);
  }

  /* the posting internals, shared with the Daily Resin Report so a production entry posts through exactly the same code (and the same idempotent movement keys) */
  C.core = { floorBal: floorBal, stockErrors: stockErrors, postRecord: postRecord };

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('rm.cons.report', false, function (ctx, user, p) { return X.consReport(ctx, p || {}); });

    reg('rm.cons.get', false, function (ctx, user, p) {
      var r = loadRec(ctx, S(p.cons_id, 40)), rows = X.consRows(ctx).filter(function (x) { return x.cons_id === r.h.cons_id; });
      var cbm = r.h.production_cbm > 0 ? r.h.production_cbm : null;
      return { record: r.h, lines: rows.map(function (x) { return Object.assign({}, x, { per_cbm: cbm && x.unit === 'KG' ? x.qty / cbm : null }); }), orders: X.linkedOrders(ctx, r.h.run_id).concat(VGS.PROD && VGS.PROD.consOrders ? VGS.PROD.consOrders(ctx, r.h) : []) };
    });

    reg('rm.cons.save', false, function (ctx, user, p) {
      var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
      return ctx.lock.run(function () {
        var tblH = X.T(ctx, 'RM_Consumption'), tblL = X.T(ctx, 'RM_Consumption_Lines'), dup = tblH.all().filter(function (x) { return x.request_id === rid; })[0];
        if (dup) return { cons_id: dup.cons_id, status: dup.status, replay: true };
        var cur = null, now = ctx.now();
        if (p.cons_id) { cur = loadRec(ctx, S(p.cons_id, 40)).h; expectVersion(cur, p); if (cur.status !== 'Draft') throw VGS.Err('VALIDATION', 'Only a draft can be edited. Return a submitted record to draft first.'); }
        var v = resolve(ctx, p, cur && cur.cons_id), id = cur ? cur.cons_id : MOD_ID(ctx);
        var lrows = v.lines.map(function (l, i) { return Object.assign({ line_id: id + '-' + ('0' + (i + 1)).slice(-2), cons_id: id, line_seq: i + 1 }, l); });
        if (cur) tblL.purge(function (l) { return l.cons_id === id; });
        tblL.insert(lrows);
        var rec = Object.assign({ status: 'Draft', recorded_by: user.name, recorded_by_id: user.user_id, recorded_at: now, created_at: now, created_by: user.name, verified_by: '', verified_by_id: '', verified_at: '', submitted_by: '', submitted_by_id: '', submitted_at: '', closed_by: '', closed_at: '', close_reason: '' }, cur || {}, v.header,
          { cons_id: id, request_id: rid, version: cur ? cur.version + 1 : 1, updated_at: now, updated_by: user.name });
        tblH.save('cons_id', rec);
        audit(ctx, user, id, cur ? 'CONS_UPDATE' : 'CONS_CREATE', cur ? 'Draft' : '', 'Draft', '');
        var out = { cons_id: id, status: 'Draft', version: rec.version };
        if (p.submit) { var s = submit(ctx, user, rec); out.status = s.status; out.version = s.version; }
        return out;
      });
    });

    function submit(ctx, user, h) {
      var r = loadRec(ctx, h.cons_id), errs = [];
      if (r.h.status !== 'Draft') throw VGS.Err('VALIDATION', 'Only a draft can be submitted.');
      stockErrors(ctx, r.h.department, r.lines, errs); _checkErrs(errs);
      var now = ctx.now(), next = Object.assign({}, r.h, { status: 'Submitted', submitted_by: user.name, submitted_by_id: user.user_id, submitted_at: now, version: r.h.version + 1, updated_at: now, updated_by: user.name });
      X.T(ctx, 'RM_Consumption').save('cons_id', next); audit(ctx, user, r.h.cons_id, 'CONS_SUBMIT', 'Draft', 'Submitted', '');
      return { status: 'Submitted', version: next.version };
    }
    reg('rm.cons.submit', false, function (ctx, user, p) {
      return ctx.lock.run(function () { var r = loadRec(ctx, S(p.cons_id, 40)); expectVersion(r.h, p); return submit(ctx, user, r.h); });
    });

    reg('rm.cons.return', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var r = loadRec(ctx, S(p.cons_id, 40)); expectVersion(r.h, p);
        if (r.h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'Only a submitted record can be returned to draft.');
        var next = Object.assign({}, r.h, { status: 'Draft', submitted_by: '', submitted_by_id: '', submitted_at: '', version: r.h.version + 1, updated_at: ctx.now(), updated_by: user.name });
        X.T(ctx, 'RM_Consumption').save('cons_id', next); audit(ctx, user, r.h.cons_id, 'CONS_RETURN', 'Submitted', 'Draft', reason); return { status: 'Draft', version: next.version };
      });
    });

    reg('rm.cons.cancel', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var r = loadRec(ctx, S(p.cons_id, 40)); expectVersion(r.h, p);
        if (r.h.status !== 'Draft' && r.h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'Only a draft or submitted record can be cancelled. A verified record is corrected by a reversal.');
        var now = ctx.now(), next = Object.assign({}, r.h, { status: 'Cancelled', closed_by: user.name, closed_at: now, close_reason: reason, version: r.h.version + 1, updated_at: now, updated_by: user.name });
        X.T(ctx, 'RM_Consumption').save('cons_id', next); audit(ctx, user, r.h.cons_id, 'CONS_CANCEL', r.h.status, 'Cancelled', reason); return { status: 'Cancelled' };
      });
    });

    /** Verification is the only step that moves stock. A different person from the recorder / submitter must verify. */
    reg('rm.cons.verify', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var r = loadRec(ctx, S(p.cons_id, 40));
        if (r.h.status === 'Verified') { postRecord(ctx, user, r.h, r.lines); return { status: 'Verified', replay: true, version: r.h.version }; }   // a retry completes any missing ledger rows; never posts twice
        expectVersion(r.h, p);
        if (r.h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'Only a submitted record can be verified.');
        if (r.h.recorded_by_id === user.user_id || r.h.submitted_by_id === user.user_id) throw VGS.Err('FORBIDDEN', 'A different person must verify this record: the person who recorded or submitted it cannot verify it.');
        var errs = []; stockErrors(ctx, r.h.department, r.lines, errs); _checkErrs(errs);
        postRecord(ctx, user, r.h, r.lines);
        var now = ctx.now(), next = Object.assign({}, r.h, { status: 'Verified', verified_by: user.name, verified_by_id: user.user_id, verified_at: now, version: r.h.version + 1, updated_at: now, updated_by: user.name });
        X.T(ctx, 'RM_Consumption').save('cons_id', next); audit(ctx, user, r.h.cons_id, 'CONS_VERIFY', 'Submitted', 'Verified', ''); return { status: 'Verified', version: next.version };
      });
    });

    /** Correction of a verified record: the ledger rows are reversed by new rows (history is never edited). The record stays on file as Reversed. */
    reg('rm.cons.reverse', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var r = loadRec(ctx, S(p.cons_id, 40)); expectVersion(r.h, p);
        if (r.h.status !== 'Verified') throw VGS.Err('VALIDATION', 'Only a verified record can be reversed.');
        if (VGS.PROD && VGS.PROD.consLinked && VGS.PROD.consLinked(ctx, r.h)) throw VGS.Err('VALIDATION', 'This record was posted from Daily Resin Report entry ' + r.h.source_ref + '. Reverse the entry there, so the report and the stock stay in step.');
        X.reverseDoc(ctx, user, r.h.cons_id, 'Consumption', 'Reversed: ' + reason);
        var now = ctx.now(), next = Object.assign({}, r.h, { status: 'Reversed', closed_by: user.name, closed_at: now, close_reason: reason, version: r.h.version + 1, updated_at: now, updated_by: user.name });
        X.T(ctx, 'RM_Consumption').save('cons_id', next); audit(ctx, user, r.h.cons_id, 'CONS_REVERSE', 'Verified', 'Reversed', reason); return { status: 'Reversed' };
      });
    });
  });
})();
