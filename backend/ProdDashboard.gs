/**
 * VGSIPL Production — ProdDashboard.gs
 * Production Dashboard: one READ-ONLY report over the existing Resin Production, Cutting Production, Weekly Production Schedule and Raw Material data.
 * It owns no table and writes nothing (no stock, no ledger, no audit rows). Every figure is rebuilt on each call from the same handlers the operational
 * screens use, so the dashboard can never disagree with them and there is no second production dataset.
 *
 * Rules that matter (see also the on-screen notes):
 *  - Resin block CBM and Cutting pad CBM are different stages of one process. They are NEVER added together; "Total Production" is the Resin block CBM.
 *  - "Confirmed" Resin entries = status Verified. Draft/Submitted entries are shown separately and only counted when the user switches that on.
 *  - Material KG is taken from the material lines of the Resin entries only (the single physical source). RM issues and RM_Consumption rows are never added on top.
 *  - A filter that a department does not record (Cutting has no line / shift / resin type; Resin has no cooler model) switches that department OFF with a reason, instead of
 *    silently returning unfiltered or zero figures.
 *  - Plan achievement = actual / planned in the same unit and stage. No efficiency percentage and no scrap percentage is invented.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.PDASH = VGS.PDASH || {};
VGS.PDASH.ACCESS = { 'prod.dash.get': ['Admin', 'Stores', 'Planning', 'Viewer'] };

(function () {
  function install() {
    if (VGS._pdashInstalled) return; VGS._pdashInstalled = true;
    var k; for (k in VGS.PDASH.ACCESS) VGS.ACCESS[k] = VGS.PDASH.ACCESS[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, U = function () { return VGS.util; };
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function dms(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; }
  function ds(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function addDays(s, n) { return ds(dms(s) + n * 86400000); }
  function diffDays(a, b) { return Math.round((dms(b) - dms(a)) / 86400000); }
  function monday(s) { return addDays(s, -((new Date(dms(s)).getUTCDay() + 6) % 7)); }
  function key(v) { return U().key(v); }
  function call(ctx, user, name, p) { return VGS.handlers[name].fn(ctx, user, p); }
  function pct(cur, prev) { return prev > 0 ? fix((cur - prev) / prev * 100) : null; }   // never a made-up growth figure: no valid previous value, no percentage

  /** Sales order -> its current models (used only for the cooler-model filter on Cutting, which records a Sales Order but no model). */
  function modelMap(ctx) {
    var cur = {}, by = {};
    T(ctx, 'Sales_Orders').all().forEach(function (o) { cur[o.order_id] = o.items_version; });
    T(ctx, 'Sales_Order_Models').all().forEach(function (m) { if (cur[m.order_id] === m.items_version) (by[m.order_id] = by[m.order_id] || []).push(m.model_name); });
    return by;
  }

  /** Resin entries of a range, filtered like the Resin report (it is that report). Returns { rows, kpi }. */
  function resinOf(ctx, user, start, end, f, withProvisional) {
    var filters = { line: f.line, shift: f.shift, resin_type: f.resin_type, status: withProvisional ? '' : 'Verified' };
    var r = call(ctx, user, 'prod.resin.report', { mode: 'custom', start: start, end: end, filters: filters });
    return r;
  }
  /** Cutting entries of a range: one record per ENTRY (the report lists one row per size). */
  function cuttingOf(ctx, user, start, end, f, models) {
    var r = call(ctx, user, 'prod.cut.report', { mode: 'custom', start: start, end: end, filters: {} }), seen = {}, out = [], want = f.model ? key(f.model) : '';
    r.rows.forEach(function (x) {
      if (seen[x.entry_id]) return; seen[x.entry_id] = 1;
      if (want && !(models[x.order_id] || []).some(function (m) { return key(m) === want; })) return;
      out.push({ entry_id: x.entry_id, date: x.date, order_id: x.order_id, purpose: x.purpose, flute: x.flute, pieces: x.entry_pieces, cbm: x.entry_cbm, sizes: x.entry_sizes });
    });
    var t = { entries: out.length, pieces: 0, cbm: 0 }; out.forEach(function (e) { t.pieces += e.pieces; t.cbm = fix(t.cbm + e.cbm); });
    return { rows: out, kpi: t };
  }

  function bucketOf(days) { return days <= 45 ? 'day' : days <= 180 ? 'week' : 'month'; }
  function bucketKey(d, b) { return b === 'day' ? d : b === 'week' ? monday(d) : d.slice(0, 7) + '-01'; }
  function buckets(start, end, b) {
    var out = [], seen = {}, d = start;
    while (d <= end) { var k = bucketKey(d, b); if (!seen[k]) { seen[k] = 1; out.push(k); } d = addDays(d, 1); }
    return out;
  }

  /** Planned output of a department over a period, straight from the active allocations of the weekly plans. */
  function plannedOf(ctx, dept, start, end, f, models) {
    var t = { cbm: 0, pcs: 0, allocations: 0 }, want = f.model ? key(f.model) : '';
    if (!VGS.planningOn(ctx)) return t;   // Planning & Schedule is off: nothing is read from it
    T(ctx, 'Weekly_Plan_Allocations').all().forEach(function (a) {
      if (a.status !== 'Active' || (a.dept || 'Resin') !== dept || a.production_date < start || a.production_date > end) return;
      if (dept === 'Resin') { if (f.line && ('Line ' + a.line_no) !== f.line) return; if (f.shift && a.shift !== f.shift) return; }
      if (want && !(models[a.order_id] || []).some(function (m) { return key(m) === want; })) return;
      t.cbm = fix(t.cbm + a.planned_cbm); t.pcs += a.pcs || 0; t.allocations++;
    });
    return t;
  }

  /** Weekly plan vs actual for the week of the selected period. Uses the Weekly Schedule's own "executed" so unplanned production stays separate. */
  function planWeek(ctx, user, dept, anchor, f, resinOn, cutOn, models) {
    var ws = monday(anchor), we = addDays(ws, 6), out = { dept: dept, week_start: ws, week_end: we, applicable: dept === 'Resin' ? resinOn : cutOn, why: '' };
    if (!VGS.planningOn(ctx)) { out.applicable = false; out.off = true; out.why = 'Planning & Schedule is temporarily disabled.'; return out; }
    if (!out.applicable) { out.why = dept === 'Resin' ? 'Resin is switched off by the cooler-model filter.' : 'Cutting records no line, shift or resin type, so those filters cannot be applied to it.'; return out; }
    var pv = call(ctx, user, 'plan.week.get', { dept: dept, week_start: ws }), items = pv.allocations.filter(function (a) {
      if (dept === 'Resin') { if (f.line && ('Line ' + a.line_no) !== f.line) return false; if (f.shift && a.shift !== f.shift) return false; }
      if (f.model && !(models[a.order_id] || []).some(function (m) { return key(m) === key(f.model); })) return false; return true;
    });
    out.week_no = pv.week_no; out.week_year = pv.week_year; out.exists = pv.exists; out.status = pv.status; out.plan_id = pv.plan_id; out.version = pv.version;
    out.planned_cbm = 0; out.planned_pcs = 0; out.linked_cbm = 0; out.linked_pcs = 0;
    items.forEach(function (a) { out.planned_cbm = fix(out.planned_cbm + a.planned_cbm); out.planned_pcs += a.pcs || 0; out.linked_cbm = fix(out.linked_cbm + (a.executed_cbm || 0)); out.linked_pcs += a.executed_pcs || 0; });
    if (dept === 'Resin') {
      var r = resinOf(ctx, user, ws, we, f, true);     // the Weekly Schedule counts every live entry, so the comparison uses the same basis
      out.actual_cbm = r.kpi.block_cbm; out.actual_pcs = null; out.basis = 'All live Resin entries (Draft, Submitted and Verified), the same basis as the Weekly Schedule';
    } else {
      var c = cuttingOf(ctx, user, ws, we, f, models), planned = {}; pv.allocations.forEach(function (a) { if (a.order_id) planned[a.order_id] = 1; });
      var lc = 0, lp = 0; c.rows.forEach(function (e) { if (planned[e.order_id]) { lc = fix(lc + e.cbm); lp += e.pieces; } });
      out.actual_cbm = c.kpi.cbm; out.actual_pcs = c.kpi.pieces; out.linked_cbm = lc; out.linked_pcs = lp; out.basis = 'All Cutting entries of the week; "in plan" = entries for Sales Orders that have a Cutting allocation this week';
    }
    out.in_plan_cbm = out.linked_cbm; out.unplanned_cbm = Math.max(0, fix(out.actual_cbm - out.linked_cbm));
    out.remaining_cbm = Math.max(0, fix(out.planned_cbm - out.actual_cbm)); out.excess_cbm = Math.max(0, fix(out.actual_cbm - out.planned_cbm));
    out.achievement = out.planned_cbm > 0 ? fix(out.actual_cbm / out.planned_cbm * 100) : null;
    return out;
  }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('prod.dash.get', false, function (ctx, user, p) {
      var errs = [], today = X.today(ctx), preset = S(p.preset, 10), start = S(p.start, 10) || today, end = S(p.end, 10) || start, fp = p.filters || {}, f = { line: S(fp.line, 40), shift: S(fp.shift, 20), resin_type: S(fp.resin_type, 80), model: S(fp.model, 80) };
      /* quick ranges are resolved here, on the server's own date, so the screen and the data can never disagree about what "today" is */
      if (preset === 'today') { start = end = today; } else if (preset === 'yesterday') { start = end = addDays(today, -1); }
      else if (preset === 'week') { start = monday(today); end = addDays(start, 6); }
      else if (preset === 'month') { start = today.slice(0, 8) + '01'; end = ds(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)); }
      var prov = !!fp.include_unverified, pdept = S(p.plan_dept, 12) === 'Cutting' ? 'Cutting' : 'Resin';
      if (!U().isDate(start)) X.err(errs, 'start', 'Enter a valid start date.'); if (!U().isDate(end)) X.err(errs, 'end', 'Enter a valid end date.');
      if (U().isDate(start) && U().isDate(end) && end < start) X.err(errs, 'end', 'The end date cannot be before the start date.');
      if (U().isDate(start) && U().isDate(end) && diffDays(start, end) + 1 > 3660) X.err(errs, 'end', 'Choose a range of at most ten years.');
      _checkErrs(errs);
      var days = diffDays(start, end) + 1, pend = addDays(start, -1), pstart = addDays(pend, -(days - 1)), models = modelMap(ctx);
      var resinOn = !f.model, cutOn = !(f.line || f.shift || f.resin_type);
      var empty = { rows: [], kpi: { entries: 0, block_cbm: 0, ready_cbm: 0, ready_entries: 0, kg: { Resin: 0, Hardener: 0, Colour: 0, Glue: 0, Paper: 0, Total: 0 }, used: {} }, provisional_entries: 0 };
      var R = resinOn ? resinOf(ctx, user, start, end, f, prov) : empty, RP = resinOn ? resinOf(ctx, user, pstart, pend, f, prov) : empty;
      var C = cutOn ? cuttingOf(ctx, user, start, end, f, models) : { rows: [], kpi: { entries: 0, pieces: 0, cbm: 0 } }, CP = cutOn ? cuttingOf(ctx, user, pstart, pend, f, models) : { rows: [], kpi: { entries: 0, pieces: 0, cbm: 0 } };
      // entries that exist but are not counted yet (Draft / Submitted), so the screen can say so instead of hiding them
      var notCounted = 0; if (resinOn && !prov) { var all = resinOf(ctx, user, start, end, f, true); notCounted = all.rows.filter(function (r) { return r.status !== 'Verified'; }).length; }

      // trend: real buckets only; a bucket with no entries is a true zero and is labelled so
      var b = bucketOf(days), keys = buckets(start, end, b), tr = {};
      keys.forEach(function (k) { tr[k] = { key: k, resin_cbm: 0, cutting_cbm: 0, resin_entries: 0, cutting_entries: 0 }; });
      R.rows.forEach(function (r) { var k = bucketKey(r.date, b); if (tr[k]) { tr[k].resin_cbm = fix(tr[k].resin_cbm + r.block_cbm); tr[k].resin_entries++; } });
      C.rows.forEach(function (r) { var k = bucketKey(r.date, b); if (tr[k]) { tr[k].cutting_cbm = fix(tr[k].cutting_cbm + r.cbm); tr[k].cutting_entries++; } });

      // materials: only the material lines of the Resin entries that are counted above
      var mats = {}, withMat = 0, noMat = 0, byType = {};
      R.rows.forEach(function (r) { var any = r.has.Resin || r.has.Hardener || r.has.Colour || r.has.Glue || r.has.Paper; if (any) withMat++; else noMat++; });
      var ids = {}; R.rows.forEach(function (r) { ids[r.entry_id] = 1; });
      T(ctx, 'Resin_Production_Materials').all().forEach(function (l) {
        if (!ids[l.entry_id] || !l.kg_set) return; var k = [l.category, l.type_grade || l.material_name, l.supplier_name].join('|');
        byType[k] = byType[k] || { category: l.category, type_grade: l.type_grade || l.material_name, supplier: l.supplier_name, unit: l.unit || 'KG', kg: 0 }; byType[k].kg = fix(byType[k].kg + l.kg);
      });
      var detail = Object.keys(byType).map(function (k) { return byType[k]; }).sort(function (a, c) { return a.category < c.category ? -1 : a.category > c.category ? 1 : (c.kg - a.kg); });
      var kg = R.kpi.kg, kgP = RP.kpi.kg;

      var plR = plannedOf(ctx, 'Resin', start, end, f, models), plC = plannedOf(ctx, 'Cutting', start, end, f, models);
      var achR = resinOn && plR.cbm > 0 ? fix(R.kpi.block_cbm / plR.cbm * 100) : null, achC = cutOn && plC.cbm > 0 ? fix(C.kpi.cbm / plC.cbm * 100) : null;
      var achRP = resinOn ? (function () { var pp = plannedOf(ctx, 'Resin', pstart, pend, f, models); return pp.cbm > 0 ? fix(RP.kpi.block_cbm / pp.cbm * 100) : null; })() : null;

      var recent = [];
      R.rows.forEach(function (r) { recent.push({ entry_id: r.entry_id, date: r.date, dept: 'Resin', line: r.line, shift: r.shift, ref: r.purpose === 'Stock' ? 'Stock' : (r.internal_ref || r.purpose || ''), purpose: r.purpose, cbm: r.block_cbm, pieces: null, status: r.status, editable: r.status === 'Draft' }); });
      C.rows.forEach(function (r) { recent.push({ entry_id: r.entry_id, date: r.date, dept: 'Cutting', line: '', shift: '', ref: r.order_id || (r.purpose === 'Stock' ? 'Stock' : r.purpose), purpose: r.purpose, cbm: r.cbm, pieces: r.pieces, status: 'Recorded', editable: true }); });
      recent.sort(function (a, c) { return a.date < c.date ? 1 : a.date > c.date ? -1 : a.entry_id < c.entry_id ? 1 : -1; });

      var anchor = end > today ? today : end, resMeta = call(ctx, user, 'prod.resin.meta', {});
      var opts = { lines: resMeta.lines || [], shifts: VGS.PROD.SHIFTS.slice(), resin_types: (R.options && R.options.resin_types) || [], models: [] };
      var mm = {}; Object.keys(models).forEach(function (id) { models[id].forEach(function (n) { if (n && !mm[key(n)]) mm[key(n)] = n; }); }); opts.models = Object.keys(mm).sort().map(function (k) { return mm[k]; });
      if (!opts.resin_types.length) opts.resin_types = ((resinOf(ctx, user, today, today, {}, true).options) || {}).resin_types || [];

      return {
        planning: VGS.planningOn(ctx), today: today, period: { start: start, end: end, days: days }, previous: { start: pstart, end: pend }, filters: f, include_unverified: prov, bucket: b,
        applicable: { resin: resinOn, cutting: cutOn, resin_why: resinOn ? '' : 'Resin entries are not recorded by cooler model.', cutting_why: cutOn ? '' : 'Cutting entries record no production line, shift or resin type.' },
        not_counted_entries: notCounted,
        resin: { entries: R.kpi.entries, block_cbm: R.kpi.block_cbm, ready_cbm: R.kpi.ready_cbm, ready_entries: R.kpi.ready_entries, prev_entries: RP.kpi.entries, prev_block_cbm: RP.kpi.block_cbm, change_pct: pct(R.kpi.block_cbm, RP.kpi.block_cbm) },
        cutting: { entries: C.kpi.entries, pieces: C.kpi.pieces, cbm: C.kpi.cbm, prev_entries: CP.kpi.entries, prev_pieces: CP.kpi.pieces, prev_cbm: CP.kpi.cbm, change_pct: pct(C.kpi.cbm, CP.kpi.cbm), pieces_change_pct: pct(C.kpi.pieces, CP.kpi.pieces) },
        materials: { kg: { Resin: kg.Resin, Hardener: kg.Hardener, Glue: kg.Glue, Colour: kg.Colour, Paper: kg.Paper, Total: kg.Total }, prev_total: kgP.Total, change_pct: pct(kg.Total, kgP.Total), entries_with: withMat, entries_without: noMat, detail: detail, source: 'Material lines of the counted Resin entries' },
        plan: planWeek(ctx, user, pdept, anchor, f, resinOn, cutOn, models),
        achievement: { resin: achR, resin_prev: achRP, cutting: achC, resin_planned_cbm: plR.cbm, cutting_planned_cbm: plC.cbm },
        trend: { bucket: b, points: keys.map(function (k) { return tr[k]; }) },
        summary: [
          { dept: 'Resin', applicable: resinOn, why: resinOn ? '' : 'Not recorded by cooler model', entries: R.kpi.entries, planned_cbm: plR.cbm, planned_allocations: plR.allocations, actual_cbm: R.kpi.block_cbm, actual_pcs: null, achievement: achR },
          { dept: 'Cutting', applicable: cutOn, why: cutOn ? '' : 'Cutting records no line, shift or resin type', entries: C.kpi.entries, planned_cbm: plC.cbm, planned_pcs: plC.pcs, planned_allocations: plC.allocations, actual_cbm: C.kpi.cbm, actual_pcs: C.kpi.pieces, achievement: achC }
        ],
        recent: recent.slice(0, Math.min(Number(p.recent_limit) || 10, 50)), recent_total: recent.length, options: opts
      };
    });
  });
})();
