/**
 * VGSIPL Raw Material — RMStockReport.gs  (Phase 5: Material Stock)
 * READ-ONLY reporting on the single RM_Stock_Ledger. Nothing here posts, edits or deletes stock.
 * Every figure is an as-of balance rebuilt from posted ledger rows by EFFECTIVE date, so a back-dated entry changes the historical
 * report it belongs to while its posting timestamp and audit trail stay untouched. A reversal is its own row (effective on the day it
 * was posted) and is shown as such; the original row is never rewritten.
 *
 * Location rules (ledger locations: Stores, Quarantine, Floor:<dept>; Supplier / Consumed / Rejected are outside company stock):
 *   Store       Opening + Supplier Inward + Returns − Issues ± Adjustments
 *   Department  Opening + Issues received − Returns − Consumption ± Adjustments
 *   Company     Opening + Supplier Inward − Consumption ± Adjustments (issues / returns are internal and shown for information only)
 * Units are never mixed: totals are always per unit.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMST = {
  TYPES: [['SUPPLIER_INWARD', 'Supplier Inward'], ['MATERIAL_ISSUE', 'Material Issue'], ['DEPT_RETURN', 'Department Return'], ['CONSUMPTION', 'Verified Consumption'],
    ['ADJUSTMENT', 'Authorized Adjustment'], ['REVERSAL', 'Reversal'], ['QUARANTINE', 'Quarantine Movement']],
  MAX_MOVES: 2000
};
(function () {
  function install() {
    if (VGS._rmstInstalled) return; VGS._rmstInstalled = true;
    var A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer', RO = [A, ST, P, V], k, acc = { 'rm.st.meta': RO, 'rm.st.report': RO, 'rm.st.location': RO, 'rm.st.movement': RO, 'rm.st.source': RO, 'rm.st.low': RO,
      'rm.st.summary': RO, 'rm.st.history': RO, 'rm.st.export': RO, 'rm.st.print': RO };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

VGS.modules = VGS.modules || [];
VGS.modules.push(function (reg) {
  var X = VGS.RMX, R = VGS.RM, C = VGS.RMST, U = function () { return VGS.util; };
  var S = function (v, n) { return U().str(v, n); };
  var fix = function (n) { return VGS.calc.fix(n); };
  var nz = function (v) { var n = Number(v); return n === n ? n : 0; };
  function ev(action, id, field, from, to, reason) { return X.audit(action, 'Stock Report', id, field, from, to, reason); }
  function dstr(ts) { return String(ts || '').slice(0, 10); }
  function utc(d) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); if (!m) return NaN; var t = Date.UTC(+m[1], +m[2] - 1, +m[3]), x = new Date(t); return (x.getUTCFullYear() === +m[1] && x.getUTCMonth() === +m[2] - 1 && x.getUTCDate() === +m[3]) ? t : NaN; }
  function longDate(d) { var t = utc(d); return isNaN(t) ? d : new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }); }
  function iso(t) { return new Date(t).toISOString().slice(0, 10); }
  function addDays(d, n) { return iso(utc(d) + n * 86400000); }
  function bad(path, msg) { throw VGS.Err('VALIDATION', msg, [{ path: path, message: msg }]); }
  function allowed(user, a) { return !!(VGS.ACC && VGS.ACC.allowed(user, a)); }
  function codeOf(m) { return m.material_code || m.rm_id; }
  function nameOf(m) { return m.material_name || m.rm_type || m.grade || m.rm_id; }
  function specOf(m) { var s = S(m.specification || m.grade || '', 160), g = nz(m.gsm); if (g > 0 && !/gsm/i.test(s)) s = (s ? s + ' · ' : '') + g + ' GSM'; return s; }
  function catOf(m) { return S(m.category || m.rm_type || '', 60); }
  function isCompany(loc) { return R.isCompanyLoc(loc); }
  function locName(l) { return l === 'Stores' ? 'Store' : R.isFloor(l) ? String(l).slice(6) : l; }

  /* ---------- period ---------- */
  /** Resolves Daily / Monthly / Custom into {from, to(requested), end(cut off at today), opening_as_on, closing_as_on, label}. Rejects invalid or future-only ranges. */
  function period(ctx, p) {
    var today = X.today(ctx), mode = S(p.mode, 10).toLowerCase(), from, to, label;
    if (mode === 'monthly') {
      var m = /^(\d{4})-(\d{2})$/.exec(S(p.month, 7) || today.slice(0, 7)); if (!m || +m[2] < 1 || +m[2] > 12) bad('month', 'Choose a valid month and year.');
      from = m[1] + '-' + m[2] + '-01'; to = iso(Date.UTC(+m[1], +m[2], 0));   // day 0 of the next month = last day of this one (handles 28/29/30/31 and December)
      label = new Date(utc(from)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    } else if (mode === 'custom') {
      from = S(p.from, 10); to = S(p.to, 10);
      if (isNaN(utc(from))) bad('from', 'Choose a valid From date.');
      if (isNaN(utc(to))) bad('to', 'Choose a valid To date.');
      if (from > to) bad('to', 'To date cannot be before the From date.');
      label = 'Custom Range';
    } else {
      mode = 'daily'; from = to = S(p.date, 10) || today; if (isNaN(utc(from))) bad('date', 'Choose a valid date.'); label = 'Daily';
    }
    if (from > today) bad(mode === 'monthly' ? 'month' : mode === 'custom' ? 'from' : 'date', 'This period has not started yet. Stock can only be reported up to today (' + today + ').');
    var end = to > today ? today : to, month0 = today.slice(0, 8) + '01';
    return { mode: mode, label: label, from: from, to: to, end: end, in_progress: to > today, today: today, opening_as_on: addDays(from, -1), closing_as_on: end, historical: end < month0 };
  }
  function guardHistory(user, per) { if (per.historical && !allowed(user, 'rm.st.history')) throw VGS.Err('FORBIDDEN', 'You do not have permission to view historical stock reports. Ask the Super Admin to grant “View Historical Reports”.'); }

  /* ---------- filters ---------- */
  function filters(ctx, p, mats) {
    var q = S(p.q, 80).toLowerCase(), cat = S(p.category, 60), rm = S(p.rm_id, 20), sup = {}, sm = {};
    X.T(ctx, 'Supplier_Master').all().forEach(function (s) { sm[s.supplier_id] = s.supplier_name || s.name || ''; });
    X.T(ctx, 'RM_Supplier_Mapping').all().forEach(function (m) { if (m.status === 'Deleted' || !sm[m.supplier_id]) return; (sup[m.rm_id] = sup[m.rm_id] || []).push(sm[m.supplier_id]); });
    return function (rmId) {
      var m = mats[rmId] || { rm_id: rmId };
      if (rm && rmId !== rm) return false;
      if (cat && catOf(m) !== cat) return false;
      if (q && [codeOf(m), nameOf(m), specOf(m), m.grade, m.gsm, m.brand, m.rm_type, (sup[rmId] || []).join(' ')].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    };
  }
  function scopeOf(loc, depts) {
    loc = S(loc, 60);
    if (!loc || loc === 'all' || loc === 'ALL') return { kind: 'all', loc: 'all', label: 'All Locations', has: isCompany };
    if (loc === 'Stores' || loc === 'Store') return { kind: 'store', loc: 'Stores', label: 'Store', has: function (l) { return l === 'Stores'; } };
    if (loc === 'Quarantine') return { kind: 'quarantine', loc: 'Quarantine', label: 'Quarantine', has: function (l) { return l === 'Quarantine'; } };
    var d = loc.replace(/^Floor:/, ''); if (depts.indexOf(d) < 0) bad('location', 'Choose a location from the list.');
    return { kind: 'dept', loc: 'Floor:' + d, label: d, has: function (l) { return l === 'Floor:' + d; } };
  }
  function allDepts(ctx, ledger) {
    var l = X.departments(ctx).slice(); ledger.forEach(function (r) { [r.from_loc, r.to_loc].forEach(function (x) { if (R.isFloor(x) && l.indexOf(String(x).slice(6)) < 0) l.push(String(x).slice(6)); }); }); return l;
  }

  /* ---------- ledger normalisation ---------- */
  /** Orientation of a row for the flow columns. A reconciliation correction that LOWERS a recorded quantity is posted as a reverse-direction row with a ":NEG" key,
   *  and is read here as a negative amount of the original movement (e.g. consumption 450 → 445 is "consumed −5"), so the Consumed / Issued / Inward columns stay honest. */
  function orient(r) { return /:NEG$/.test(String(r.movement_key)) ? { of: r.to_loc, ot: r.from_loc, m: -1 } : { of: r.from_loc, ot: r.to_loc, m: 1 }; }
  /** Every row with its effective date, and reversals read as the original movement with the opposite sign. */
  function normalise(ledger) {
    var byKey = {}; ledger.forEach(function (r) { byKey[r.movement_key] = r; });
    return ledger.slice().sort(function (a, b) { return a.seq - b.seq; }).map(function (r) {
      var o = r, rev = 1;
      if (r.movement_type === 'REVERSAL') { o = byKey[String(r.movement_key).replace(/^REV:/, '')] || null; rev = -1; }
      var ori = o ? orient(o) : { of: r.to_loc, ot: r.from_loc, m: 1 };
      return { r: r, t: o ? o.movement_type : 'REVERSAL', sign: rev, of: ori.of, ot: ori.ot, d: S(r.effective_date, 10) || dstr(r.timestamp), q: nz(r.qty), fq: nz(r.qty) * ori.m * rev, orig: o };
    });
  }
  function bump(map, k, loc, q) { var m = map[k] || (map[k] = {}); m[loc] = fix((m[loc] || 0) + q); }
  function sumLocs(m, has) { var t = 0; if (!m) return 0; Object.keys(m).forEach(function (l) { if (has(l)) t += m[l]; }); return fix(t); }

  /** One pass over the ledger → per material+unit: balances by location at opening and at the closing cutoff, and the period flows seen from `scope`. */
  function build(ctx, per, scope, keep) {
    var ledger = X.ledger(ctx), rows = normalise(ledger), open = {}, close = {}, info = {}, order = [];
    rows.forEach(function (x) {
      var r = x.r, k = r.rm_id + '|' + r.unit, q = x.q, fq = x.fq, has = scope.has, f = r.from_loc, t = r.to_loc;
      if (!info[k]) { info[k] = { key: k, rm_id: r.rm_id, unit: r.unit, flow: { inward: 0, issuedOut: 0, issuedIn: 0, issuedInt: 0, returnedOut: 0, returnedIn: 0, returnedInt: 0, consumed: 0, adjustments: 0, net: 0 } }; order.push(k); }
      if (x.d <= per.end) {
        if (isCompany(f)) bump(close, k, f, -q); if (isCompany(t)) bump(close, k, t, q);
        if (x.d < per.from) { if (isCompany(f)) bump(open, k, f, -q); if (isCompany(t)) bump(open, k, t, q); }
        else {
          var fl = info[k].flow, net = (has(t) ? q : 0) - (has(f) ? q : 0), ofIn = has(x.of), otIn = has(x.ot);
          fl.net = fix(fl.net + net);
          if (x.t === 'SUPPLIER_RECEIPT') { if (otIn && !ofIn) fl.inward = fix(fl.inward + fq); }
          else if (x.t === 'ISSUE') { if (ofIn && otIn) fl.issuedInt = fix(fl.issuedInt + fq); else if (ofIn) fl.issuedOut = fix(fl.issuedOut + fq); else if (otIn) fl.issuedIn = fix(fl.issuedIn + fq); }
          else if (x.t === 'PRODUCTION_RETURN') { if (ofIn && otIn) fl.returnedInt = fix(fl.returnedInt + fq); else if (ofIn) fl.returnedOut = fix(fl.returnedOut + fq); else if (otIn) fl.returnedIn = fix(fl.returnedIn + fq); }
          else if (x.t === 'CONSUMPTION') { if (ofIn) fl.consumed = fix(fl.consumed + fq); }
          else if (x.t === 'ADJUSTMENT') { fl.adjustments = fix(fl.adjustments + net); }
        }
      }
    });
    return { info: info, order: order, open: open, close: close, rows: rows, ledger: ledger };
  }

  function unitTotals(list, pick) {
    var by = {}, ord = []; list.forEach(function (x) { var v = pick(x); if (!v) return; if (by[x.unit] === undefined) { by[x.unit] = 0; ord.push(x.unit); } by[x.unit] = fix(by[x.unit] + v); });
    return ord.sort().map(function (u) { return { unit: u, qty: by[u] }; });
  }

  /** The Stock Report rows (one per independently tracked material / variant and unit). */
  function reportRows(ctx, per, scope, B, mats, okMat) {
    var out = [];
    B.order.forEach(function (k) {
      var i = B.info[k], m = mats[i.rm_id] || { rm_id: i.rm_id }; if (!okMat(i.rm_id)) return;
      var f = i.flow, op = sumLocs(B.open[k], scope.has), cl = sumLocs(B.close[k], scope.has), issued = fix(f.issuedOut + f.issuedIn + f.issuedInt), returned = fix(f.returnedOut + f.returnedIn + f.returnedInt);
      var explained = fix(f.inward + f.issuedIn - f.issuedOut + f.returnedIn - f.returnedOut - f.consumed + f.adjustments), other = fix(f.net - explained);
      if (!op && !cl && !f.inward && !issued && !returned && !f.consumed && !f.adjustments && !other) return;
      var quar = sumLocs(B.close[k], function (l) { return l === 'Quarantine' && scope.has(l); });
      out.push({ key: k, rm_id: i.rm_id, material_code: codeOf(m), material_name: nameOf(m), specification: specOf(m), category: catOf(m), unit: i.unit, opening: op, inward: f.inward, issued: issued, returned: returned,
        consumed: f.consumed, adjustments: f.adjustments, other: other, closing: cl, quarantined: quar, usable: fix(cl - quar), reconciled: Math.abs(fix(op + f.net - cl)) < 1e-6,
        negative: op < -1e-9 || cl < -1e-9 });
    });
    out.sort(function (a, b) { return a.category < b.category ? -1 : a.category > b.category ? 1 : a.material_name < b.material_name ? -1 : a.material_name > b.material_name ? 1 : a.specification < b.specification ? -1 : a.specification > b.specification ? 1 : a.unit < b.unit ? -1 : 1; });
    return out;
  }
  function formulaFor(kind) {
    return kind === 'store' ? 'Closing Store Stock = Opening + Supplier Inward + Department Returns − Material Issues ± Authorized Adjustments'
      : kind === 'dept' ? 'Closing Department Stock = Opening + Issues Received − Returns − Verified Consumption ± Authorized Adjustments'
      : kind === 'quarantine' ? 'Closing Quarantine Stock = Opening + Quarantined Receipts − QC Releases / Rejections ± Authorized Adjustments'
      : 'Closing Company Stock = Opening + Supplier Inward − Verified Consumption ± Authorized Adjustments (internal issues and returns do not change company stock)';
  }
  function signsFor(kind) { return kind === 'store' ? { issued: '-', returned: '+' } : kind === 'dept' ? { issued: '+', returned: '-' } : kind === 'quarantine' ? { issued: '', returned: '+' } : { issued: 'i', returned: 'i' }; }

  /* ---------- Low stock (as of the closing cutoff) ---------- */
  function lowStock(ctx, per, B, mats, okMat) {
    var items = [], unitsSeen = {};
    B.order.forEach(function (k) { var i = B.info[k]; (unitsSeen[i.rm_id] = unitsSeen[i.rm_id] || []).push(i.unit); });
    Object.keys(mats).forEach(function (id) {
      var m = mats[id]; if (m.status !== 'Active' || m.deleted_at || !okMat(id)) return;
      var seen = unitsSeen[id] || [], unit = m.base_unit || (seen.length === 1 ? seen[0] : ''), min = nz(m.min_stock), k = id + '|' + unit, avail = unit ? sumLocs(B.close[k], function (l) { return l === 'Stores'; }) : 0;
      var quar = unit ? sumLocs(B.close[k], function (l) { return l === 'Quarantine'; }) : 0, other = seen.filter(function (u) { return u !== unit; });
      if (!(min > 0) && !seen.length) return;
      var status = avail <= 1e-9 ? 'Out of Stock' : (min > 0 && avail < min - 1e-9) ? 'Low Stock' : 'Normal';
      items.push({ rm_id: id, material_code: codeOf(m), material_name: nameOf(m), specification: specOf(m), category: catOf(m), unit: unit, available: avail, quarantined: quar, min_stock: min > 0 ? min : null,
        shortfall: min > 0 ? fix(Math.max(0, min - avail)) : 0, status: status, counted: min > 0 && avail < min - 1e-9, note: other.length ? 'Stock is also held in ' + other.join(', ') + ' (not compared with the minimum, different unit).' : (!unit ? 'No unit configured in RM Master.' : (min > 0 ? '' : 'No minimum level set in RM Master.')) });
    });
    var ord = { 'Out of Stock': 0, 'Low Stock': 1, Normal: 2 };
    items.sort(function (a, b) { return ord[a.status] - ord[b.status] || (a.material_name < b.material_name ? -1 : a.material_name > b.material_name ? 1 : 0) || (a.specification < b.specification ? -1 : 1); });
    return items;
  }

  function kpis(ctx, per, B, mats, okMat) {
    var list = [];
    B.order.forEach(function (k) {
      var i = B.info[k]; if (!okMat(i.rm_id)) return;
      var cl = B.close[k] || {}, op = B.open[k] || {}, st = cl.Stores || 0, qr = cl.Quarantine || 0, fl = 0, fo = 0, ostore = op.Stores || 0, oq = op.Quarantine || 0;
      Object.keys(cl).forEach(function (l) { if (R.isFloor(l)) fl += cl[l]; }); Object.keys(op).forEach(function (l) { if (R.isFloor(l)) fo += op[l]; });
      list.push({ unit: i.unit, store: fix(st), dept: fix(fl), quar: fix(qr), company: fix(st + fl + qr), open_company: fix(ostore + fo + oq) });
    });
    var company = unitTotals(list, function (x) { return x.company; }), opening = unitTotals(list, function (x) { return x.open_company; }), trend = null;
    if (company.length === 1 && opening.length === 1 && opening[0].unit === company[0].unit && opening[0].qty > 0) trend = fix((company[0].qty - opening[0].qty) / opening[0].qty * 1000) / 10;
    var low = lowStock(ctx, per, B, mats, okMat);
    return { company: company, store: unitTotals(list, function (x) { return x.store; }), dept: unitTotals(list, function (x) { return x.dept; }), quarantine: unitTotals(list, function (x) { return x.quar; }),
      skus: list.filter(function (x) { return x.company > 1e-9; }).length, trend_pct: trend, low_count: low.filter(function (x) { return x.counted; }).length };
  }

  function periodOut(per) { return { mode: per.mode, label: per.label, from: per.from, to: per.to, end: per.end, in_progress: per.in_progress, today: per.today, opening_as_on: per.opening_as_on, closing_as_on: per.closing_as_on, historical: per.historical }; }
  function title(per, scope) { var t = per.mode === 'monthly' ? per.label : per.mode === 'daily' ? per.from : per.from + ' to ' + per.to; return 'Material Stock Report – ' + t + (scope.kind === 'all' ? '' : ' – ' + scope.label); }

  /** Shared set-up for the screens: validated period, scope and material filter. */
  function setup(ctx, user, p) {
    p = p || {}; var per = period(ctx, p); guardHistory(user, per);
    var ledger = X.ledger(ctx), depts = allDepts(ctx, ledger), scope = scopeOf(p.location, depts), mats = X.mats(ctx), okMat = filters(ctx, p, mats);
    return { per: per, scope: scope, mats: mats, okMat: okMat, depts: depts, ledger: ledger };
  }

  /** The engine, shared READ-ONLY with Material Reconciliation (RMReconcile.gs) so both screens always agree on opening, flows and closing. */
  C.core = { period: period, periodOut: periodOut, build: build, reportRows: reportRows, scopeOf: scopeOf, allDepts: allDepts, filters: filters, normalise: normalise, sumLocs: sumLocs, unitTotals: unitTotals,
    isCompany: isCompany, codeOf: codeOf, nameOf: nameOf, specOf: specOf, catOf: catOf, locName: locName, longDate: longDate, addDays: addDays, utc: utc, signsFor: signsFor, formulaFor: formulaFor };

  /* ---------- endpoints ---------- */
  reg('rm.st.meta', false, function (ctx, user) {
    var mats = X.mats(ctx), ledger = X.ledger(ctx), depts = allDepts(ctx, ledger), cats = {}, list = [];
    Object.keys(mats).forEach(function (id) { var m = mats[id]; if (m.deleted_at) return; if (catOf(m)) cats[catOf(m)] = 1; list.push({ rm_id: id, material_code: codeOf(m), material_name: nameOf(m), specification: specOf(m), category: catOf(m), unit: m.base_unit || '', status: m.status || '' }); });
    list.sort(function (a, b) { return a.material_name < b.material_name ? -1 : a.material_name > b.material_name ? 1 : a.specification < b.specification ? -1 : 1; });
    return { today: X.today(ctx), locations: [{ value: 'all', label: 'All Locations' }, { value: 'Stores', label: 'Store' }].concat(depts.map(function (d) { return { value: 'Floor:' + d, label: d }; })).concat([{ value: 'Quarantine', label: 'Quarantine' }]),
      departments: depts, categories: Object.keys(cats).sort(), materials: list, types: C.TYPES.map(function (t) { return { value: t[0], label: t[1] }; }),
      can: { history: allowed(user, 'rm.st.history'), export: allowed(user, 'rm.st.export'), print: allowed(user, 'rm.st.print'), movement: allowed(user, 'rm.st.movement'), location: allowed(user, 'rm.st.location'), low: allowed(user, 'rm.st.low') } };
  });

  reg('rm.st.report', false, function (ctx, user, p) {
    var s = setup(ctx, user, p), B = build(ctx, s.per, s.scope), rows = reportRows(ctx, s.per, s.scope, B, s.mats, s.okMat);
    var kb = build(ctx, s.per, scopeOf('all', s.depts)), totals = [], units = {};
    rows.forEach(function (r) { var t = units[r.unit]; if (!t) { t = units[r.unit] = { unit: r.unit, opening: 0, inward: 0, issued: 0, returned: 0, consumed: 0, adjustments: 0, other: 0, closing: 0, quarantined: 0 }; totals.push(t); }
      ['opening', 'inward', 'issued', 'returned', 'consumed', 'adjustments', 'other', 'closing', 'quarantined'].forEach(function (f) { t[f] = fix(t[f] + r[f]); }); });
    totals.sort(function (a, b) { return a.unit < b.unit ? -1 : 1; });
    return { period: periodOut(s.per), title: title(s.per, s.scope), scope: { kind: s.scope.kind, loc: s.scope.loc, label: s.scope.label }, signs: signsFor(s.scope.kind), formula: formulaFor(s.scope.kind),
      rows: rows, totals: totals, kpi: kpis(ctx, s.per, kb, s.mats, s.okMat), reconciled: rows.every(function (r) { return r.reconciled; }),
      warnings: rows.filter(function (r) { return r.negative; }).length ? ['Some materials show a negative balance on the report dates. This happens when a movement is dated before the material reached that location (for example a production entry dated earlier than the issue). Check the effective dates of those transactions.'] : [], generated_at: ctx.now(), generated_by: user && user.email ? user.email : '' };
  });

  reg('rm.st.location', false, function (ctx, user, p) {
    var s = setup(ctx, user, p), B = build(ctx, s.per, scopeOf('all', s.depts)), floors = {}, rows = [];
    B.order.forEach(function (k) {
      var i = B.info[k]; if (!s.okMat(i.rm_id)) return; var m = s.mats[i.rm_id] || {}, cl = B.close[k] || {}, fl = {}, tot = 0;
      Object.keys(cl).forEach(function (l) { if (R.isFloor(l) && Math.abs(cl[l]) > 1e-9) { fl[String(l).slice(6)] = fix(cl[l]); floors[String(l).slice(6)] = 1; } });
      var st = fix(cl.Stores || 0), qr = fix(cl.Quarantine || 0); Object.keys(fl).forEach(function (d) { tot += fl[d]; }); tot = fix(tot + st + qr);
      if (Math.abs(tot) < 1e-9 && !st && !qr) return;
      if (s.scope.kind !== 'all' && !(Math.abs(sumLocs(cl, s.scope.has)) > 1e-9)) return;
      rows.push({ key: k, rm_id: i.rm_id, material_code: codeOf(m), material_name: nameOf(m), specification: specOf(m), category: catOf(m), unit: i.unit, store: st, floors: fl, quarantined: qr, total: tot });
    });
    rows.sort(function (a, b) { return a.material_name < b.material_name ? -1 : a.material_name > b.material_name ? 1 : a.specification < b.specification ? -1 : a.specification > b.specification ? 1 : a.unit < b.unit ? -1 : 1; });
    var order = s.depts.filter(function (d) { return floors[d]; }).concat(Object.keys(floors).filter(function (d) { return s.depts.indexOf(d) < 0; }).sort());
    var totals = unitTotals(rows, function (r) { return r.total; }).map(function (t) { return { unit: t.unit, total: t.qty, store: unitTotals(rows.filter(function (r) { return r.unit === t.unit; }), function (r) { return r.store; })[0] ? unitTotals(rows.filter(function (r) { return r.unit === t.unit; }), function (r) { return r.store; })[0].qty : 0,
      quarantined: (unitTotals(rows.filter(function (r) { return r.unit === t.unit; }), function (r) { return r.quarantined; })[0] || { qty: 0 }).qty }; });
    return { period: periodOut(s.per), as_on: s.per.end, departments: order, rows: rows, totals: totals, title: 'Stock by Location – as on ' + longDate(s.per.end) };
  });

  /* ---------- movement register ---------- */
  function typeKey(x) {
    var r = x.r; if (r.movement_type === 'REVERSAL') return 'REVERSAL';
    return r.movement_type === 'SUPPLIER_RECEIPT' ? 'SUPPLIER_INWARD' : r.movement_type === 'ISSUE' ? 'MATERIAL_ISSUE' : r.movement_type === 'PRODUCTION_RETURN' ? 'DEPT_RETURN' : r.movement_type === 'CONSUMPTION' ? 'CONSUMPTION'
      : r.movement_type === 'ADJUSTMENT' ? 'ADJUSTMENT' : 'QUARANTINE';
  }
  function typeLabel(k) { var l = k; C.TYPES.forEach(function (t) { if (t[0] === k) l = t[1]; }); return l; }
  function refMaps(ctx) {
    var m = { inN: {}, inL: {}, isN: {}, isL: {}, co: {} };
    X.T(ctx, 'RM_Inward_Header').all().forEach(function (h) { m.inN[h.inward_number] = h; });
    X.T(ctx, 'RM_Inwards').all().forEach(function (h) { m.inL[h.inward_id] = h; });
    X.T(ctx, 'RM_Issue_Header').all().forEach(function (h) { m.isN[h.issue_number] = h; });
    X.T(ctx, 'RM_Issues').all().forEach(function (h) { m.isL[h.issue_id] = h; });
    X.T(ctx, 'RM_Consumption').all().forEach(function (h) { m.co[h.cons_id] = h; });
    return m;
  }
  function refOf(maps, r) {
    var d = r.doc_id, h;
    if (r.doc_type === 'Material Inward') { h = maps.inN[d]; return h ? h.reference_number || '' : ''; }
    if (r.doc_type === 'Material Issue') { h = maps.isN[d]; return h ? h.reference_number || '' : ''; }
    if (r.doc_type === 'Inward') { h = maps.inL[d]; return h ? [h.po_number, h.invoice_number].filter(Boolean).join(' / ') : ''; }
    if (r.doc_type === 'Issue') { h = maps.isL[d]; return h ? h.batch_id || '' : ''; }
    if (r.doc_type === 'Consumption') { h = maps.co[d]; return h ? h.source_ref || h.production_line || '' : ''; }
    return '';
  }
  function movements(ctx, s, p) {
    var rows = normalise(s.ledger), maps = refMaps(ctx), wantT = S(p.type, 30), q = S(p.search, 80).toLowerCase(), by = {}, out = [], scope = s.scope;
    s.ledger.forEach(function (r) { by[r.ledger_id] = r; });
    rows.forEach(function (x) {
      var r = x.r; if (x.d < s.per.from || x.d > s.per.end) return; if (!s.okMat(r.rm_id)) return;
      if (scope.kind !== 'all' && !(scope.has(r.from_loc) || scope.has(r.to_loc))) return;
      var tk = typeKey(x); if (wantT && tk !== wantT) return;
      var m = s.mats[r.rm_id] || { rm_id: r.rm_id }, ref = refOf(maps, r), who = r.posted_by_email || r.user_name || '';
      var row = { ledger_id: r.ledger_id, seq: r.seq, effective_date: x.d, posted_at: r.timestamp, type_key: tk, type: typeLabel(tk), original_type: (tk === 'REVERSAL' && x.orig) ? typeLabel(typeKey({ r: x.orig })) : '', doc_type: r.doc_type, doc_id: r.doc_id, reference: ref,
        rm_id: r.rm_id, material_code: codeOf(m), material_name: nameOf(m), specification: specOf(m), from: locName(r.from_loc), to: locName(r.to_loc), from_loc: r.from_loc, to_loc: r.to_loc, qty: nz(r.qty), unit: r.unit, batch_no: r.batch_no || '',
        stock_status: r.stock_status || '', recorded_by: who, reversal_ref: r.reversal_ref || '', note: r.note || '' };
      if (q && [row.ledger_id, row.doc_id, ref, row.material_code, row.material_name, row.specification, who, row.type, row.batch_no, row.from, row.to].join(' ').toLowerCase().indexOf(q) < 0) return;
      out.push(row);
    });
    out.sort(function (a, b) { return a.effective_date < b.effective_date ? 1 : a.effective_date > b.effective_date ? -1 : b.seq - a.seq; });
    return out;
  }
  reg('rm.st.movement', false, function (ctx, user, p) {
    var s = setup(ctx, user, p), all = movements(ctx, s, p), cut = all.length > C.MAX_MOVES;
    return { period: periodOut(s.per), title: 'Stock Movement – ' + (s.per.mode === 'daily' ? longDate(s.per.from) : longDate(s.per.from) + ' to ' + longDate(s.per.end)), total: all.length, truncated: cut, rows: cut ? all.slice(0, C.MAX_MOVES) : all };
  });

  /** The original document behind one ledger row. Read-only. */
  reg('rm.st.source', false, function (ctx, user, p) {
    var id = S(p.ledger_id, 30), r = X.ledger(ctx).filter(function (x) { return x.ledger_id === id; })[0]; if (!r) throw VGS.Err('NOT_FOUND', 'That stock movement was not found.');
    var T = function (n) { return X.T(ctx, n).all(); }, m = X.mats(ctx)[r.rm_id] || {}, d = r.doc_id, out = { kind: r.doc_type, id: d, fields: [], lines: [], route: '' }, h, it;
    function add(k, v) { if (v !== '' && v !== undefined && v !== null) out.fields.push([k, String(v)]); }
    if (r.doc_type === 'Material Inward') {
      h = T('RM_Inward_Header').filter(function (x) { return x.inward_number === d; })[0];
      if (h) { out.title = 'Material Inward ' + d; add('Date', h.inward_date); add('Received from', h.inward_type); add('Supplier / Department', h.party_name); add('Return reason', h.return_reason + (h.other_reason_text ? ' – ' + h.other_reason_text : '')); add('Reference', h.reference_number); add('Status', h.status); add('Entered by', h.created_by_email); add('Reversal reason', h.reversal_reason);
        T('RM_Inward_Items').filter(function (x) { return x.inward_number === d; }).forEach(function (l) { out.lines.push({ material: l.material_code + ' · ' + l.material_name, specification: l.specification, qty: nz(l.quantity), unit: l.unit, status: l.stock_status }); }); }
      out.route = '#rm/inwards/register';
    } else if (r.doc_type === 'Material Issue') {
      h = T('RM_Issue_Header').filter(function (x) { return x.issue_number === d; })[0];
      if (h) { out.title = 'Material Issue ' + d; add('Date', h.issue_date); add('Department', h.department_id); add('Purpose', h.issue_purpose + (h.other_purpose_text ? ' – ' + h.other_purpose_text : '')); add('Reference', h.reference_number); add('Status', h.status); add('Issued by', h.created_by_email); add('Reversal reason', h.reversal_reason);
        T('RM_Issue_Items').filter(function (x) { return x.issue_number === d; }).forEach(function (l) { out.lines.push({ material: l.material_code + ' · ' + l.material_name, specification: l.specification, qty: nz(l.quantity), unit: l.unit }); }); }
      out.route = '#rm/issues/register';
    } else if (r.doc_type === 'Inward') {
      h = T('RM_Inwards').filter(function (x) { return x.inward_id === d; })[0];
      if (h) { out.title = 'Material Inward ' + d + ' (earlier format)'; add('Date', h.inward_date); add('Source', h.source); add('Supplier', h.supplier_name); add('PO / Invoice', [h.po_number, h.invoice_number].filter(Boolean).join(' / ')); add('Status', h.status); }
      out.route = '#rm/inward/' + d;
    } else if (r.doc_type === 'Issue') {
      h = T('RM_Issues').filter(function (x) { return x.issue_id === d; })[0];
      if (h) { out.title = 'Material Issue ' + d + ' (earlier format)'; add('Date', h.issue_date); add('Department', h.department); add('Batch', h.batch_id); add('Issued by', h.issued_by); add('Status', h.issue_status); }
      out.route = '#rm/issue/' + d;
    } else if (r.doc_type === 'Consumption') {
      h = T('RM_Consumption').filter(function (x) { return x.cons_id === d; })[0];
      if (h) { out.title = 'Verified Consumption ' + d; add('Date', h.cons_date); add('Department', h.department); add('Production line', h.production_line); add('Production report', h.source_ref || h.run_id); add('Status', h.status);
        T('RM_Consumption_Lines').filter(function (x) { return x.cons_id === d; }).forEach(function (l) { it = X.mats(ctx)[l.rm_id] || {}; out.lines.push({ material: codeOf(it) + ' · ' + nameOf(it), specification: specOf(it), qty: nz(l.qty), unit: l.unit }); }); }
      out.route = '#rm/consumption';
    }
    else if (r.doc_type === 'Reconciliation') {
      h = T('RM_Reconciliation_Actions').filter(function (x) { return x.action_id === d; })[0];
      if (h) { out.title = 'Reconciliation ' + h.method + ' ' + d; add('Case', h.case_id); add('Method', h.method); add('Reason', h.reason); add('Remarks', h.remarks); add('Performed by', h.performed_by_email); add('Status', h.action_status); }
      out.route = '#rm/reconciliation';
    }
    if (!out.title) out.title = (r.doc_type || 'Source') + ' ' + d;
    out.ledger = { ledger_id: r.ledger_id, effective_date: S(r.effective_date, 10) || dstr(r.timestamp), posted_at: r.timestamp, movement_type: r.movement_type, from: locName(r.from_loc), to: locName(r.to_loc), qty: nz(r.qty), unit: r.unit, batch_no: r.batch_no || '',
      stock_status: r.stock_status || '', reversal_ref: r.reversal_ref || '', recorded_by: r.posted_by_email || r.user_name || '', material: codeOf(m) + ' · ' + nameOf(m), specification: specOf(m), note: r.note || '' };
    return out;
  });

  reg('rm.st.low', false, function (ctx, user, p) {
    var s = setup(ctx, user, p), B = build(ctx, s.per, scopeOf('all', s.depts)), items = lowStock(ctx, s.per, B, s.mats, s.okMat), st = S(p.status, 20);
    return { period: periodOut(s.per), as_on: s.per.end, counts: { low: items.filter(function (i) { return i.status === 'Low Stock'; }).length, out: items.filter(function (i) { return i.status === 'Out of Stock'; }).length, normal: items.filter(function (i) { return i.status === 'Normal'; }).length },
      rows: st ? items.filter(function (i) { return i.status === st; }) : items, title: 'Low Stock Alerts – as on ' + longDate(s.per.end) };
  });

  /** Concise period summary (no valuation). */
  reg('rm.st.summary', false, function (ctx, user, p) {
    var s = setup(ctx, user, p), B = build(ctx, s.per, s.scope), rows = reportRows(ctx, s.per, s.scope, B, s.mats, s.okMat), mv = movements(ctx, s, {}), low = lowStock(ctx, s.per, build(ctx, s.per, scopeOf('all', s.depts)), s.mats, s.okMat);
    var counts = {}; mv.forEach(function (m) { counts[m.type_key] = (counts[m.type_key] || 0) + 1; });
    return { period: periodOut(s.per), scope: { kind: s.scope.kind, label: s.scope.label }, signs: signsFor(s.scope.kind), materials: rows.length, movements: mv.length,
      by_type: C.TYPES.map(function (t) { return { type: t[1], count: counts[t[0]] || 0 }; }).filter(function (t) { return t.count; }),
      opening: unitTotals(rows, function (r) { return r.opening; }), inward: unitTotals(rows, function (r) { return r.inward; }), issued: unitTotals(rows, function (r) { return r.issued; }), returned: unitTotals(rows, function (r) { return r.returned; }),
      consumed: unitTotals(rows, function (r) { return r.consumed; }), adjustments: unitTotals(rows, function (r) { return r.adjustments; }), closing: unitTotals(rows, function (r) { return r.closing; }), quarantined: unitTotals(rows, function (r) { return r.quarantined; }),
      low: low.filter(function (i) { return i.status !== 'Normal'; }).slice(0, 12), low_total: low.filter(function (i) { return i.status !== 'Normal'; }).length, reconciled: rows.every(function (r) { return r.reconciled; }) };
  });

  /* ---------- export / print are client side; the server only enforces permission and writes the audit record ---------- */
  reg('rm.st.export', false, function (ctx, user, p) {
    var per = period(ctx, p || {}); guardHistory(user, per);
    return ctx.lock.run(function () { VGS.audit(ctx, user, [ev('STOCK_REPORT_EXPORT', S(p.tab, 30) || 'report', 'export', '', S(p.summary, 240) || per.from + ' to ' + per.end, (user && user.email ? 'by ' + user.email : ''))]); return { ok: true }; });
  });
  reg('rm.st.print', false, function (ctx, user, p) {
    var per = period(ctx, p || {}); guardHistory(user, per);
    return ctx.lock.run(function () { VGS.audit(ctx, user, [ev('STOCK_REPORT_PRINT', S(p.tab, 30) || 'report', 'print', '', S(p.summary, 240) || per.from + ' to ' + per.end, (user && user.email ? 'by ' + user.email : ''))]); return { ok: true }; });
  });
  reg('rm.st.history', false, function () { return { ok: true }; });
});
