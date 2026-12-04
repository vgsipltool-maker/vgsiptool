/**
 * VGSIPL Production — ProdResin.gs
 * Daily Resin Production Report: the ACTUAL resin production entered each day (not a plan), the raw material consumed to make it, the efficiency figures, the register and the reports.
 *
 * Stock rule (same as Material Consumption): Draft and Submitted never touch stock. VERIFYING an entry is the only step that does. It creates ONE Verified record in
 * RM_Consumption (source_ref = the entry id) and posts it through the existing, idempotent consumption posting (Floor:Resin -> Consumed), so the Material Consumption report,
 * Raw Material Dashboard and Material Stock update from the same ledger. A verified entry is corrected only by an auditable REVERSAL (a new draft can then be copied from it).
 * Nothing here changes Sales or any existing table; reading, filtering or exporting never writes.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};

VGS.PROD = VGS.PROD || {};
VGS.PROD.SCHEMA = {
  Resin_Production_Entries: ['entry_id', 'production_date', 'month', 'week_no', 'week_year', 'production_line', 'shift', 'resin_rm_id', 'resin_name', 'flute', 'block_cbm', 'block_qty', 'block_qty_set',
    'ready_cbm', 'ready_cbm_set', 'purpose', 'internal_ref', 'remarks', 'department', 'status', 'request_id', 'version', 'corrects_entry', 'cons_id',
    'created_at', 'created_by', 'created_by_id', 'submitted_by', 'submitted_by_id', 'submitted_at', 'verified_by', 'verified_by_id', 'verified_at', 'closed_by', 'closed_at', 'close_reason', 'updated_at', 'updated_by'],
  Resin_Production_Materials: ['line_id', 'entry_id', 'line_seq', 'category', 'rm_id', 'material_name', 'supplier_id', 'supplier_name', 'lot_key', 'batch_no', 'package_type', 'type_grade', 'gsm', 'kg', 'kg_set', 'unit', 'note',
    'posted_status', 'cons_line_id', 'ledger_ref'],
  Resin_Production_Order_Allocations: ['alloc_id', 'entry_id', 'order_id', 'customer_name', 'alloc_cbm', 'status', 'created_at', 'created_by', 'removed_at', 'removed_by']
};
/* numeric columns (a blank numeric cell reads back as 0, so every OPTIONAL number has a *_set flag next to it: blank is never turned into a recorded zero) */
VGS.PROD.NUMERIC = { block_cbm: 1, block_qty: 1, ready_cbm: 1, week_no: 1, week_year: 1, kg: 1, alloc_cbm: 1 };
VGS.PROD.CATS = ['Resin', 'Hardener', 'Colour', 'Glue', 'Paper'];
VGS.PROD.RM4 = ['Resin', 'Hardener', 'Glue', 'Paper'];   // the four material groups of the entry form (the Total RM KG formula)
VGS.PROD.PURPOSES = ['Order', 'Stock', 'Sample', 'Trial & R&D', 'Replacement & Rework', 'Other'];
VGS.PROD.SHIFTS = ['Day', 'Night'];
VGS.PROD.DEFAULT_LINES = ['Line 1', 'Line 2', 'Line 3'];
VGS.PROD.LIVE = ['Draft', 'Submitted', 'Verified'];
VGS.PROD.DEPT = 'Resin';                         // the department whose floor stock this report consumes from
VGS.PROD.SCRAP_FORMULAS = { block_ready: '(Block CBM − Ready CBM) ÷ Block CBM × 100' };   // offered only; NONE is enforced until an Admin confirms one
VGS.PROD.MAX_LINES = 20;

(function () {
  function install() {
    if (VGS._prodInstalled) return; VGS._prodInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer', RO = [A, ST, P, V];
    for (k in VGS.PROD.SCHEMA) VGS.SCHEMA[k] = VGS.PROD.SCHEMA[k];
    for (k in VGS.PROD.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = { 'prod.resin.meta': RO, 'prod.resin.report': RO, 'prod.resin.get': RO, 'prod.resin.save': [A, ST, P], 'prod.resin.submit': [A, ST, P], 'prod.resin.return': [A, ST, P], 'prod.resin.cancel': [A, ST, P],
      'prod.resin.allocate': [A, ST, P], 'prod.resin.verify': [A, P], 'prod.resin.reverse': [A, P], 'prod.resin.settings': [A, P] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, PR = VGS.PROD, U = function () { return VGS.util; };
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function pad2(n) { return ('0' + n).slice(-2); }
  function blank(v) { return v === '' || v === null || v === undefined; }
  var RMC = function () { return VGS.RMC; };

  /* ---------- calendar: ISO 8601 weeks (Monday first; week 1 holds the year's first Thursday). The Material Consumption report also runs Monday-Sunday. ---------- */
  function dms(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; }
  PR.isoWeek = function (s) {
    var t = dms(s), d = new Date(t), dow = (d.getUTCDay() + 6) % 7, thu = new Date(t + (3 - dow) * 86400000), wy = thu.getUTCFullYear();
    return { year: wy, week: Math.floor((thu.getTime() - Date.UTC(wy, 0, 1)) / 86400000 / 7) + 1 };
  };

  /* ---------- settings: production lines and the (unconfirmed) scrap definition ---------- */
  function setting(ctx, key) { var r = T(ctx, 'System_Settings').all().filter(function (x) { return x.setting_key === key; })[0]; return r ? String(r.setting_value || '') : ''; }
  /** Existing production lines: the configured list plus every line already used in Material Issue, Material Consumption and this report. Never hardcoded. */
  PR.lines = function (ctx) {
    var seen = {}, out = [];
    function add(v) { v = S(v, 60); var k = U().key(v); if (!k || seen[k]) return; seen[k] = 1; out.push(v); }
    PR.DEFAULT_LINES.forEach(add);
    setting(ctx, 'prod_lines').split('|').forEach(add);
    T(ctx, 'Resin_Production_Entries').all().forEach(function (e) { add(e.production_line); });
    T(ctx, 'RM_Issues').all().forEach(function (i) { add(i.production_line); });
    T(ctx, 'RM_Consumption').all().forEach(function (c) { add(c.production_line); });
    return out.sort(function (a, b) { return U().key(a) < U().key(b) ? -1 : 1; });
  };
  PR.scrapFormula = function (ctx) { var f = setting(ctx, 'resin_scrap_formula'); return PR.SCRAP_FORMULAS[f] ? f : ''; };
  /** Scrap % only under a confirmed definition; otherwise null (shown as "not defined"). Never guessed. */
  function scrapPct(e, formula) {
    if (formula === 'block_ready' && e.block_cbm > 0 && e.ready_cbm_set) return fix((e.block_cbm - e.ready_cbm) / e.block_cbm * 100);
    return null;
  }

  /* ---------- the Raw Material master as the entry form needs it (active only) ---------- */
  function masterView(ctx) {
    var sups = X.sups(ctx), maps = T(ctx, 'RM_Supplier_Mapping').all().filter(function (m) { return m.status === 'Active'; }), out = {};
    PR.CATS.forEach(function (c) { out[c] = []; });
    T(ctx, 'RM_Master').all().filter(function (m) { return m.status === 'Active' && out[m.rm_type]; }).forEach(function (m) {
      var ms = maps.filter(function (p) { return p.rm_id === m.rm_id && sups[p.supplier_id] && sups[p.supplier_id].status === 'Active'; }).map(function (p) { return { supplier_id: p.supplier_id, supplier_name: sups[p.supplier_id].supplier_name, specification: p.specification }; });
      var gsm = '', g;   // GSM is not a master field; it is read from the supplier specification text ONLY when that text states it ("120 GSM"), else left blank
      ms.some(function (s) { g = /(\d{2,4}(?:\.\d)?)\s*gsm/i.exec(s.specification || ''); if (g) { gsm = g[1]; return true; } return false; });
      if (!gsm && (g = /(\d{2,4}(?:\.\d)?)\s*gsm/i.exec(m.grade || ''))) gsm = g[1];
      if (m.gsm !== undefined && m.gsm !== '' && m.gsm !== null && Number(m.gsm) > 0) gsm = String(m.gsm);   // the master's own GSM field wins when it is filled
      out[m.rm_type].push({ rm_id: m.rm_id, rm_type: m.rm_type, grade: m.grade, suppliers: ms, gsm: gsm });
    });
    PR.CATS.forEach(function (c) { out[c].sort(function (a, b) { return a.grade < b.grade ? -1 : 1; }); });
    return out;
  }

  /* ---------- reading ---------- */
  function loadEntry(ctx, id) {
    var h = T(ctx, 'Resin_Production_Entries').all().filter(function (x) { return x.entry_id === id; })[0];
    if (!h) throw VGS.Err('NOT_FOUND', 'Production entry not found.');
    var lines = T(ctx, 'Resin_Production_Materials').all().filter(function (l) { return l.entry_id === id; }).sort(function (a, b) { return a.line_seq - b.line_seq; });
    return { h: h, lines: lines };
  }
  function activeAllocs(ctx, id) { return T(ctx, 'Resin_Production_Order_Allocations').all().filter(function (a) { return a.entry_id === id && a.status === 'Active'; }); }
  function uniqJoin(list) { var seen = {}, out = []; list.forEach(function (v) { v = String(v == null ? '' : v).trim(); if (v && !seen[U().key(v)]) { seen[U().key(v)] = 1; out.push(v); } }); return out.join(' / '); }
  /** One register row per entry. Production CBM is a property of the ENTRY, so it is counted once however many material lines it has. */
  function entryRow(h, lines, formula) {
    var set = lines.filter(function (l) { return l.kg_set; }), by = {}, row;
    PR.CATS.forEach(function (c) { var ls = set.filter(function (l) { return l.category === c; }); by[c] = ls.length ? { kg: fix(ls.reduce(function (s, l) { return s + l.kg; }, 0)), n: ls.length } : null; });
    var all = lines.filter(function (l) { return l.category; }), of = function (c) { return all.filter(function (l) { return l.category === c; }); };
    /* A ratio needs a Block CBM and a recorded, non-zero quantity of that material; otherwise N/A (null). Zero is stored as a real 0 but has no ratio. */
    function per(c) { return by[c] && by[c].kg > 0 && h.block_cbm > 0 ? by[c].kg / h.block_cbm : null; }
    /* Total RM KG = Resin + Hardener + Glue + Paper (the four groups of the entry form). Colour is kept on old entries but is not part of this total. */
    var total = PR.RM4.some(function (c) { return by[c]; }) ? fix(PR.RM4.reduce(function (s, c) { return s + (by[c] ? by[c].kg : 0); }, 0)) : null;
    row = {
      entry_id: h.entry_id, version: h.version, status: h.status, month: h.month, date: h.production_date, week_no: h.week_no, week_year: h.week_year, line: h.production_line, shift: h.shift, resin: h.resin_name, flute: h.flute,
      block_cbm: h.block_cbm, block_qty: h.block_qty_set ? h.block_qty : null, ready_cbm: h.ready_cbm_set ? h.ready_cbm : null, scrap_pct: scrapPct(h, formula),
      resin_type: uniqJoin(of('Resin').map(function (l) { return l.type_grade || l.material_name; })), resin_kg: by.Resin ? by.Resin.kg : null, hardener_kg: by.Hardener ? by.Hardener.kg : null,
      colour: uniqJoin(of('Colour').map(function (l) { return l.type_grade || l.material_name; })), colour_kg: by.Colour ? by.Colour.kg : null,
      glue_supplier: uniqJoin(of('Glue').map(function (l) { return l.supplier_name; })), glue_kg: by.Glue ? by.Glue.kg : null,
      paper_company: uniqJoin(of('Paper').map(function (l) { return l.supplier_name; })), paper_gsm: uniqJoin(of('Paper').map(function (l) { return l.gsm; })), paper_kg: by.Paper ? by.Paper.kg : null,
      resin_per_cbm: per('Resin'), hardener_per_cbm: per('Hardener'), glue_per_cbm: per('Glue'), paper_per_cbm: per('Paper'), total_rm_kg: total, total_per_cbm: total !== null && total > 0 && h.block_cbm > 0 ? total / h.block_cbm : null,
      purpose: h.purpose, internal_ref: h.internal_ref, created_by: h.created_by, verified_by: h.verified_by, has: {}
    };
    PR.CATS.forEach(function (c) { row.has[c] = !!by[c]; });
    return row;
  }

  /** The calculated figures of an entry, always worked out here from the raw numbers (the form shows the same arithmetic, but this is the one that counts). */
  PR.calcOf = function (h, lines, formula) {
    var r = entryRow(h, lines, formula);
    return { resin_kg: r.resin_kg, hardener_kg: r.hardener_kg, glue_kg: r.glue_kg, paper_kg: r.paper_kg, total_rm_kg: r.total_rm_kg, resin_per_cbm: r.resin_per_cbm, hardener_per_cbm: r.hardener_per_cbm, glue_per_cbm: r.glue_per_cbm, paper_per_cbm: r.paper_per_cbm, total_per_cbm: r.total_per_cbm, scrap_pct: r.scrap_pct };
  };

  /** Period + filters over entries. All filters are entry-level, so every figure and the register always agree. */
  function select(rows, range, f) {
    var live = PR.LIVE, key = function (v) { return U().key(v); };
    return rows.filter(function (r) {
      if (r.date < range.start || r.date > range.end) return false;
      if (f.status ? r.status !== f.status : live.indexOf(r.status) < 0) return false;
      if (f.line && r.line !== f.line) return false;
      if (f.shift && r.shift !== f.shift) return false;
      if (f.purpose && r.purpose !== f.purpose) return false;
      if (f.flute && key(r.flute) !== key(f.flute)) return false;
      if (f.resin_type && key(r.resin) !== key(f.resin_type) && !r.resin_type.split(' / ').some(function (t) { return key(t) === key(f.resin_type); })) return false;
      if (f.paper_company && !r.paper_company.split(' / ').some(function (t) { return key(t) === key(f.paper_company); })) return false;
      if (f.gsm && !r.paper_gsm.split(' / ').some(function (t) { return key(t) === key(f.gsm); })) return false;
      if (f.glue_supplier && !r.glue_supplier.split(' / ').some(function (t) { return key(t) === key(f.glue_supplier); })) return false;
      return true;
    });
  }
  /** Aggregate figures. A ratio is TOTAL material KG / TOTAL block CBM of the entries that used that material, never an average of entry ratios. */
  function totals(rows) {
    var t = { entries: rows.length, block_cbm: 0, ready_cbm: 0, kg: { Resin: 0, Hardener: 0, Colour: 0, Glue: 0, Paper: 0, Total: 0 }, den: { Resin: 0, Hardener: 0, Glue: 0, Paper: 0 }, used: { Resin: 0, Hardener: 0, Glue: 0, Paper: 0 } };
    rows.forEach(function (r) {
      t.block_cbm = fix(t.block_cbm + r.block_cbm); if (r.ready_cbm !== null) t.ready_cbm = fix(t.ready_cbm + r.ready_cbm);
      var m = { Resin: r.resin_kg, Hardener: r.hardener_kg, Colour: r.colour_kg, Glue: r.glue_kg, Paper: r.paper_kg };
      Object.keys(m).forEach(function (c) { if (m[c] !== null) { t.kg[c] = fix(t.kg[c] + m[c]); if (PR.RM4.indexOf(c) >= 0) t.kg.Total = fix(t.kg.Total + m[c]); if (t.den[c] !== undefined && m[c] > 0) { t.den[c] = fix(t.den[c] + r.block_cbm); t.used[c]++; } } });
    });
    t.per = {}; ['Resin', 'Hardener', 'Glue', 'Paper'].forEach(function (c) { t.per[c] = t.den[c] > 0 && t.kg[c] > 0 ? t.kg[c] / t.den[c] : null; });
    return t;
  }

  function allRows(ctx) {
    var formula = PR.scrapFormula(ctx), by = {};
    T(ctx, 'Resin_Production_Materials').all().forEach(function (l) { (by[l.entry_id] = by[l.entry_id] || []).push(l); });
    return T(ctx, 'Resin_Production_Entries').all().map(function (h) { return entryRow(h, by[h.entry_id] || [], formula); });
  }

  /** What an edit changed: one row per changed header field and per changed material line, each with the original and the new value. */
  PR.diffAudit = function (before, after, oldLines, newLines, id) {
    var out = [], str = function (x) { return x === null || x === undefined ? '' : String(x); }, num = function (x) { return x === '' || x === null || x === undefined ? '' : String(Number(x)); };
    ['production_date', 'production_line', 'shift', 'resin_rm_id', 'flute', 'block_cbm', 'block_qty', 'ready_cbm', 'purpose', 'internal_ref', 'remarks'].forEach(function (f) {
      var a = ['block_cbm', 'block_qty', 'ready_cbm'].indexOf(f) >= 0 ? num(before[f]) : str(before[f]), b = ['block_cbm', 'block_qty', 'ready_cbm'].indexOf(f) >= 0 ? num(after[f]) : str(after[f]);
      if (a !== b) { var x = X.audit('RES_FIELD', 'ResinEntry', id, f, a, b, ''); x.module = 'Production'; out.push(x); }
    });
    var desc = function (l) { return l ? [l.rm_id, l.supplier_name, l.gsm === '' || l.gsm === null || l.gsm === undefined ? '' : 'GSM ' + l.gsm, l.kg_set ? num(l.kg) + ' KG' : 'not recorded'].filter(Boolean).join(' · ') : 'none'; };
    var key = function (list) { var seen = {}, m = {}; list.forEach(function (l) { seen[l.category] = (seen[l.category] || 0) + 1; m[l.category + (seen[l.category] > 1 ? ' #' + seen[l.category] : '')] = l; }); return m; };
    var o = key(oldLines || []), n = key(newLines || []), names = {};
    Object.keys(o).concat(Object.keys(n)).forEach(function (k) { names[k] = 1; });
    Object.keys(names).forEach(function (k) { var a = desc(o[k]), b = desc(n[k]); if (a !== b) { var x = X.audit('RES_FIELD', 'ResinEntry', id, k, a, b, ''); x.module = 'Production'; out.push(x); } });
    return out;
  };

  PR.report = function (ctx, p) {
    var errs = [], mode = S(p.mode, 10) || 'daily', today = X.today(ctx), date = S(p.date, 10) || today, start = S(p.start, 10), end = S(p.end, 10);
    if (['daily', 'weekly', 'monthly', 'custom'].indexOf(mode) < 0) X.err(errs, 'mode', 'Choose Daily, Weekly, Monthly or Custom.');
    if (mode === 'custom') {
      if (!U().isDate(start)) X.err(errs, 'start', 'Enter the start date.'); if (!U().isDate(end)) X.err(errs, 'end', 'Enter the end date.');
      if (U().isDate(start) && U().isDate(end) && end < start) X.err(errs, 'end', 'The end date cannot be before the start date.');
      if (U().isDate(start) && U().isDate(end) && (dms(end) - dms(start)) / 86400000 + 1 > RMC().MAX_SPAN_DAYS) X.err(errs, 'end', 'Choose a range of at most ten years.');
    } else if (!U().isDate(date)) X.err(errs, 'date', 'Enter a valid date.');
    _checkErrs(errs);
    var f = {}; ['line', 'shift', 'resin_type', 'flute', 'purpose', 'paper_company', 'gsm', 'glue_supplier', 'status'].forEach(function (k) { f[k] = S((p.filters || {})[k], 80); });
    if (f.status && ['Draft', 'Submitted', 'Verified', 'Cancelled', 'Reversed'].indexOf(f.status) < 0) f.status = '';
    var per = RMC().period(mode, date, start, end), rows = allRows(ctx), sel = select(rows, per, f), t = totals(sel);
    sel.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.entry_id < b.entry_id ? 1 : -1; });
    var live = rows.filter(function (r) { return PR.LIVE.indexOf(r.status) >= 0; }), uniq = function (fn) { var o = {}; live.forEach(function (r) { String(fn(r) || '').split(' / ').forEach(function (v) { v = v.trim(); if (v && !o[U().key(v)]) o[U().key(v)] = v; }); }); return Object.keys(o).sort().map(function (k) { return o[k]; }); };
    var provisional = sel.filter(function (r) { return r.status === 'Draft' || r.status === 'Submitted'; }).length, closed = rows.filter(function (r) { return r.date >= per.start && r.date <= per.end && PR.LIVE.indexOf(r.status) < 0; }).length;
    return {
      today: today, period: { mode: mode, start: per.start, end: per.end, days: per.days, incomplete: per.end > today }, filters: f, scrap_formula: PR.scrapFormula(ctx),
      kpi: { entries: t.entries, block_cbm: t.block_cbm, ready_cbm: t.ready_cbm, ready_entries: sel.filter(function (r) { return r.ready_cbm !== null; }).length, kg: t.kg, per: t.per, den: t.den, used: t.used },
      provisional_entries: provisional, closed_entries: closed, rows: sel,
      options: { lines: PR.lines(ctx), shifts: PR.SHIFTS.slice(), purposes: PR.PURPOSES.slice(), statuses: ['Draft', 'Submitted', 'Verified', 'Cancelled', 'Reversed'],
        resin_types: uniq(function (r) { return r.resin + ' / ' + r.resin_type; }), flutes: uniq(function (r) { return r.flute; }), paper_companies: uniq(function (r) { return r.paper_company; }),
        gsms: uniq(function (r) { return r.paper_gsm; }), glue_suppliers: uniq(function (r) { return r.glue_supplier; }) }
    };
  };

  /* ---------- writing ---------- */
  function audit(ctx, user, id, action, from, to, reason) { var a = X.audit(action, 'ResinEntry', id, 'status', from, to, reason); a.module = 'Production'; VGS.audit(ctx, user, [a]); }
  function auditCons(ctx, user, id, action, from, to, reason) { VGS.audit(ctx, user, [X.audit(action, 'Consumption', id, 'status', from, to, reason)]); }
  function expectVersion(h, p) { X.optimistic(h, p.expected_version, 'production entry'); }

  /** Sales Order links are optional and separate from the purpose: any production may be linked now or later. */
  function resolveAllocs(ctx, al, errs) {
    var e = function (path, msg) { X.err(errs, path, msg); }, orders = {}, allocs = [], aseen = {};
    T(ctx, 'Sales_Orders').all().forEach(function (o) { orders[o.order_id] = o; });
    al = Array.isArray(al) ? al : [];
    if (al.length > VGS.RM.MAX_ALLOCS) e('allocations', 'At most ' + VGS.RM.MAX_ALLOCS + ' Sales Order links.');
    al.slice(0, VGS.RM.MAX_ALLOCS).forEach(function (a, i) {
      var pth = 'allocations[' + i + '].', id = S(a.order_id, 40), o = orders[id], c = blank(a.alloc_cbm) ? 0 : VGS.RM.num(a.alloc_cbm);
      if (!o || VGS.RM.ORDER_STATUSES.indexOf(o.status) < 0) { e(pth + 'order_id', 'Select an existing Sales Order that is in production.'); return; }
      if (aseen[id]) { e(pth + 'order_id', 'This Sales Order is linked twice.'); return; } aseen[id] = 1;
      if (!(c >= 0 && c <= 1e7)) e(pth + 'alloc_cbm', 'Enter the CBM for this order, or leave it blank.');
      allocs.push({ order_id: id, customer_name: o.customer_name || '', alloc_cbm: c });
    });
    return allocs;
  }

  /** Validates and normalises a draft: header, material lines, Sales Order links. Optional numbers stay BLANK (flag unset); a typed 0 is kept as a real 0. */
  function resolve(ctx, p, existingId) {
    var errs = [], h = p.header || {}, e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx), mats = X.mats(ctx), sups = X.sups(ctx);
    var date = S(h.production_date, 10), line = S(h.production_line, 60), shift = S(h.shift, 20), resinId = S(h.resin_rm_id, 20), flute = S(h.flute, 40), purpose = S(h.purpose, 40), ref = S(h.internal_ref, 60), remarks = S(h.remarks, 500);
    var blockRaw = VGS.RM.num(h.block_cbm), qSet = !blank(h.block_qty), rSet = !blank(h.ready_cbm), qty = qSet ? VGS.RM.num(h.block_qty) : 0, ready = rSet ? VGS.RM.num(h.ready_cbm) : 0;
    if (!U().isDate(date)) e('production_date', 'Enter the production date.'); else if (date > today) e('production_date', 'The production date cannot be in the future.');
    var known = PR.lines(ctx), kl = known.filter(function (k) { return U().key(k) === U().key(line); })[0];
    if (!line) e('production_line', 'Select the production line.'); else if (!kl) e('production_line', 'Select one of the existing production lines. An Admin or Planner can add a line under Settings.'); else line = kl;
    if (PR.SHIFTS.indexOf(shift) < 0) e('shift', 'Select Day or Night.');
    var rm = mats[resinId];
    if (!resinId) e('resin_rm_id', 'Select the resin.'); else if (!rm || rm.status !== 'Active' || rm.rm_type !== 'Resin') e('resin_rm_id', 'Select an active Resin from RM & Supplier Master. A new resin must be registered there first.');
    if (!(blockRaw > 0 && blockRaw <= 1e7)) e('block_cbm', 'Enter the Block CBM produced (more than 0).');
    if (qSet && !(qty >= 0 && qty <= 1e9)) e('block_qty', 'Enter the block quantity as a number, or leave it blank.');
    if (rSet && !(ready >= 0 && ready <= 1e7)) e('ready_cbm', 'Enter the Ready CBM as a number, or leave it blank.');
    if (PR.PURPOSES.indexOf(purpose) < 0) e('purpose', 'Select the production purpose.');
    var fb = RMC().core.floorBal(ctx, PR.DEPT), raw = Array.isArray(p.materials) ? p.materials : [], lines = [], seen = {};
    if (raw.length > PR.MAX_LINES) e('materials', 'At most ' + PR.MAX_LINES + ' material lines per entry.');
    raw.slice(0, PR.MAX_LINES).forEach(function (l, i) {
      var pth = 'materials[' + i + '].', cat = S(l.category, 20), id = S(l.rm_id, 20), m = mats[id];
      if (PR.CATS.indexOf(cat) < 0) { e(pth + 'category', 'Unknown material category.'); return; }
      if (!id) { e(pth + 'rm_id', 'Select the ' + cat.toLowerCase() + ' material, or remove this line if none was used.'); return; }
      if (!m || m.status !== 'Active' || m.rm_type !== cat) { e(pth + 'rm_id', 'Select an active ' + cat + ' from RM & Supplier Master. A material that is not there must be registered first; it is never created from this form.'); return; }
      var set = !blank(l.kg), kg = 0;
      if (set) { kg = VGS.RM.num(l.kg); if (!(kg >= 0 && kg <= VGS.RM.MAX_QTY)) { e(pth + 'kg', 'Enter the KG used (0 or more), or leave it blank if none was used.'); set = false; } }
      var lot = S(l.lot_key, 200), b = lot ? fb[lot] : null;
      if (lot) {
        if (!b) e(pth + 'lot_key', 'This batch is not held by the ' + PR.DEPT + ' department. Issue it from Stores to the department first.');
        else if (b.rm_id !== id) e(pth + 'lot_key', 'This batch belongs to a different material.');
        else if (b.unit !== 'KG') e(pth + 'lot_key', 'This batch is counted in ' + b.unit + ', but consumption is recorded in KG.');
        if (seen[lot]) e(pth + 'lot_key', 'The same batch is on another line. Combine them.'); seen[lot] = 1;
      }
      var gsm = cat === 'Paper' ? S(l.gsm, 8) : '';
      if (gsm && !/^\d{1,4}(\.\d)?$/.test(gsm)) e(pth + 'gsm', 'GSM must be a number such as 120.');
      var sid = S(l.supplier_id, 20);
      lines.push({ category: cat, rm_id: id, material_name: m.grade, supplier_id: sups[sid] ? sid : '', supplier_name: S(l.supplier_name, 120), lot_key: lot, batch_no: b ? b.batch_no : '', package_type: b ? b.package_type : '', type_grade: S(l.type_grade, 120),
        gsm: gsm, kg: set ? kg : '', kg_set: set ? '1' : '', unit: b ? b.unit : 'KG', note: S(l.note, 200) });
    });
    var allocs = resolveAllocs(ctx, p.allocations, errs);
    var corr = S(h.corrects_entry, 30);
    if (corr && !T(ctx, 'Resin_Production_Entries').all().some(function (x) { return x.entry_id === corr; })) e('corrects_entry', 'The entry being corrected was not found.');
    _checkErrs(errs);
    var wk = PR.isoWeek(date);
    return { header: { production_date: date, month: date.slice(0, 7), week_no: wk.week, week_year: wk.year, production_line: line, shift: shift, resin_rm_id: resinId, resin_name: rm.grade, flute: flute, block_cbm: blockRaw,
      block_qty: qSet ? qty : '', block_qty_set: qSet ? '1' : '', ready_cbm: rSet ? ready : '', ready_cbm_set: rSet ? '1' : '', purpose: purpose, internal_ref: ref, remarks: remarks, department: PR.DEPT, corrects_entry: corr }, lines: lines, allocs: allocs };
  }

  /** Lots are no longer picked by hand. A line without a batch draws from the Resin department's holdings of that material, oldest receipt first, and may span several batches.
      Returns { by: {lineIndex: [{lot_key, batch_no, package_type, unit, qty}]}, short: {lineIndex: shortfallKg} }. Nothing is posted here. */
  function autoAlloc(ctx, lines, fb) {
    var ledger = X.ledger(ctx), first = {}, rem = {}, out = { by: {}, short: {} };
    ledger.forEach(function (r, i) { if (first[r.lot_key] === undefined) first[r.lot_key] = i; });
    Object.keys(fb).forEach(function (k) { rem[k] = fb[k].qty; });
    lines.forEach(function (l) { if (l.kg_set && l.kg > 0 && l.lot_key && rem[l.lot_key] !== undefined) rem[l.lot_key] = fix(rem[l.lot_key] - l.kg); });
    lines.forEach(function (l, i) {
      if (!(l.kg_set && l.kg > 0) || l.lot_key) return;
      var need = l.kg, picks = [];
      Object.keys(fb).filter(function (k) { return fb[k].rm_id === l.rm_id && fb[k].unit === 'KG' && rem[k] > 1e-9; })
        .sort(function (a, b) { return (first[fb[a].lot_key] || 0) - (first[fb[b].lot_key] || 0) || (fb[a].lot_key < fb[b].lot_key ? -1 : 1); })
        .forEach(function (k) { if (need <= 1e-9) return; var take = Math.min(need, rem[k]); rem[k] = fix(rem[k] - take); need = fix(need - take); picks.push({ lot_key: fb[k].lot_key, batch_no: fb[k].batch_no, package_type: fb[k].package_type, unit: 'KG', qty: fix(take) }); });
      out.by[i] = picks; if (need > 1e-9) out.short[i] = need;
    });
    return out;
  }

  /** What must hold before submitting or posting: every line says how much was used, and the department really holds the quantity. */
  function readyErrors(ctx, lines, errs) {
    if (X.departments(ctx).indexOf(PR.DEPT) < 0) X.err(errs, 'department', 'The "' + PR.DEPT + '" department does not exist in Raw Material settings, so stock cannot be deducted from it.');
    var fb = RMC().core.floorBal(ctx, PR.DEPT), sum = {};
    lines.forEach(function (l, i) {
      var pth = 'materials[' + i + '].';
      if (!l.kg_set) { X.err(errs, pth + 'kg', 'Enter the KG used, or remove this line if none was used. A blank is not recorded as zero.'); return; }
      if (!(l.kg > 0)) return;
      if (!l.lot_key) return;   // batches are allocated automatically (checked below)
      var b = fb[l.lot_key];
      if (!b || b.qty <= 0) { X.err(errs, pth + 'lot_key', 'The ' + PR.DEPT + ' department holds none of this batch.'); return; }
      if (b.unit !== 'KG') X.err(errs, pth + 'lot_key', 'This batch is counted in ' + b.unit + ', not KG.');
      sum[l.lot_key] = fix((sum[l.lot_key] || 0) + l.kg);
      if (sum[l.lot_key] > b.qty + 1e-9) X.err(errs, pth + 'kg', 'The ' + PR.DEPT + ' department holds only ' + b.qty + ' ' + b.unit + ' of this batch.');
    });
    var al = autoAlloc(ctx, lines, fb);
    Object.keys(al.short).forEach(function (i) {
      var l = lines[i], held = fix(l.kg - al.short[i]);
      X.err(errs, 'materials[' + i + '].kg', 'The ' + PR.DEPT + ' department holds only ' + held + ' KG of ' + (l.material_name || l.category) + ' for this entry (needs ' + l.kg + '). Issue more from Stores to the department first.');
    });
  }

  function consOf(ctx, entryId) { return T(ctx, 'RM_Consumption').all().filter(function (c) { return c.source_ref === entryId && c.status === 'Verified'; })[0] || null; }
  /** Creates (once) the Verified consumption record for the entry and posts it through the existing idempotent posting. Replaying completes anything missing and never posts twice. */
  function postEntry(ctx, user, h, lines) {
    var use = lines.filter(function (l) { return l.kg_set && l.kg > 0; });
    if (!use.length) return null;
    var cons = consOf(ctx, h.entry_id), now = ctx.now(), id, clines;
    if (cons) { id = cons.cons_id; clines = T(ctx, 'RM_Consumption_Lines').all().filter(function (l) { return l.cons_id === id; }).sort(function (a, b) { return a.line_seq - b.line_seq; }); }
    else {
      id = X.id(ctx, 'RMCON', 'CON', true);
      var al = autoAlloc(ctx, lines, RMC().core.floorBal(ctx, PR.DEPT)), parts = [];
      lines.forEach(function (l, li) {
        if (!(l.kg_set && l.kg > 0)) return;
        if (l.lot_key) parts.push({ l: l, lot_key: l.lot_key, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, qty: l.kg });
        else (al.by[li] || []).forEach(function (pk) { parts.push({ l: l, lot_key: pk.lot_key, batch_no: pk.batch_no, package_type: pk.package_type, unit: pk.unit, qty: pk.qty }); });
      });
      clines = parts.map(function (x, i) {
        var l = x.l;
        return { line_id: id + '-' + pad2(i + 1), cons_id: id, line_seq: i + 1, rm_id: l.rm_id, lot_key: x.lot_key, batch_no: x.batch_no, package_type: x.package_type, unit: x.unit, qty: x.qty, gsm: l.category === 'Paper' ? l.gsm : '', flute: l.category === 'Paper' ? h.flute : '', note: l.category };
      });
      cons = { cons_id: id, cons_date: h.production_date, department: PR.DEPT, production_line: h.production_line, shift: h.shift, source_ref: h.entry_id, run_id: '', production_cbm: h.block_cbm, note: 'Posted from Daily Resin Report ' + h.entry_id + ' (' + h.purpose + ')',
        status: 'Verified', request_id: 'resin:' + h.entry_id, version: 1, recorded_by: h.created_by, recorded_by_id: h.created_by_id, recorded_at: h.created_at, submitted_by: h.submitted_by, submitted_by_id: h.submitted_by_id, submitted_at: h.submitted_at,
        verified_by: user.name, verified_by_id: user.user_id, verified_at: now, closed_by: '', closed_at: '', close_reason: '', created_at: now, created_by: user.name, updated_at: now, updated_by: user.name };
      T(ctx, 'RM_Consumption_Lines').insert(clines); T(ctx, 'RM_Consumption').save('cons_id', cons);
      auditCons(ctx, user, id, 'CONS_CREATE', '', 'Verified', 'Posted from Daily Resin Report ' + h.entry_id);
    }
    RMC().core.postRecord(ctx, user, cons, clines);
    return { cons_id: id, lines: clines };
  }

  function setLines(ctx, id, lines, extra) { lines.forEach(function (l) { T(ctx, 'Resin_Production_Materials').save('line_id', Object.assign({}, l, extra(l))); }); }

  function submitEntry(ctx, user, r) {
    if (r.h.status !== 'Draft') throw VGS.Err('VALIDATION', 'Only a draft can be submitted.');
    var errs = []; readyErrors(ctx, r.lines, errs); _checkErrs(errs);
    var now = ctx.now(), next = Object.assign({}, r.h, { status: 'Submitted', submitted_by: user.name, submitted_by_id: user.user_id, submitted_at: now, version: r.h.version + 1, updated_at: now, updated_by: user.name });
    T(ctx, 'Resin_Production_Entries').save('entry_id', next); audit(ctx, user, r.h.entry_id, 'RES_SUBMIT', 'Draft', 'Submitted', '');
    return { status: 'Submitted', version: next.version };
  }

  /* hooks used by the Material Consumption screen so the two stay in step */
  PR.consLinked = function (ctx, h) { return !!h.source_ref && T(ctx, 'Resin_Production_Entries').all().some(function (e) { return e.entry_id === h.source_ref; }); };
  PR.consOrders = function (ctx, h) { return PR.consLinked(ctx, h) ? activeAllocs(ctx, h.source_ref).map(function (a) { return { order_id: a.order_id, model_name: '', resin_type: '', color: '' }; }) : []; };

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('prod.resin.meta', false, function (ctx) {
      var f = PR.scrapFormula(ctx);
      return { lines: PR.lines(ctx), shifts: PR.SHIFTS, purposes: PR.PURPOSES, categories: PR.CATS, department: PR.DEPT, materials: masterView(ctx), today: X.today(ctx),
        scrap: { formula: f, label: f ? PR.SCRAP_FORMULAS[f] : '', options: PR.SCRAP_FORMULAS }, week_rule: 'ISO 8601 week (Monday first)' };
    });

    reg('prod.resin.report', false, function (ctx, user, p) { return PR.report(ctx, p || {}); });

    reg('prod.resin.get', false, function (ctx, user, p) {
      var r = loadEntry(ctx, S(p.entry_id, 40)), fb = RMC().core.floorBal(ctx, PR.DEPT), formula = PR.scrapFormula(ctx), row = entryRow(r.h, r.lines, formula);
      var hist = T(ctx, 'Audit_Log').all().filter(function (a) { return a.module === 'Production' && a.ref_id === r.h.entry_id; }).slice(-100).reverse();
      var cons = r.h.cons_id ? T(ctx, 'RM_Consumption').all().filter(function (c) { return c.cons_id === r.h.cons_id; })[0] : null;
      var corrected = T(ctx, 'Resin_Production_Entries').all().filter(function (e) { return e.corrects_entry === r.h.entry_id; }).map(function (e) { return e.entry_id; });
      return { entry: r.h, row: row, materials: r.lines.map(function (l) { var b = l.lot_key ? fb[l.lot_key] : null; return Object.assign({}, l, { available: b ? b.qty : null, per_cbm: l.kg_set && r.h.block_cbm > 0 ? l.kg / r.h.block_cbm : null }); }),
        allocations: activeAllocs(ctx, r.h.entry_id), history: hist, consumption: cons ? { cons_id: cons.cons_id, status: cons.status } : null, corrected_by: corrected };
    });

    reg('prod.resin.save', false, function (ctx, user, p) {
      var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
      return ctx.lock.run(function () {
        var tE = T(ctx, 'Resin_Production_Entries'), tM = T(ctx, 'Resin_Production_Materials'), tA = T(ctx, 'Resin_Production_Order_Allocations'), dup = tE.all().filter(function (x) { return x.request_id === rid; })[0];
        if (dup) return { entry_id: dup.entry_id, status: dup.status, version: dup.version, replay: true };
        var cur = null, now = ctx.now();
        if (p.entry_id) { cur = loadEntry(ctx, S(p.entry_id, 40)).h; expectVersion(cur, p); if (cur.status !== 'Draft') throw VGS.Err('VALIDATION', 'Only a draft can be edited. Return a submitted entry to draft first; a verified entry is corrected by a reversal.'); }
        var v = resolve(ctx, p, cur && cur.entry_id), id = cur ? cur.entry_id : X.id(ctx, 'RPE', 'RPE', true);
        var oldLines = cur ? tM.all().filter(function (l) { return l.entry_id === id; }) : [];
        if (cur) { tM.purge(function (l) { return l.entry_id === id; }); tA.purge(function (a) { return a.entry_id === id; }); }
        tM.insert(v.lines.map(function (l, i) { return Object.assign({ line_id: id + '-M' + pad2(i + 1), entry_id: id, line_seq: i + 1, posted_status: 'Pending', cons_line_id: '', ledger_ref: '' }, l); }));
        tA.insert(v.allocs.map(function (a, i) { return Object.assign({ alloc_id: id + '-A' + pad2(i + 1), entry_id: id, status: 'Active', created_at: now, created_by: user.name, removed_at: '', removed_by: '' }, a); }));
        var rec = Object.assign({ status: 'Draft', created_at: now, created_by: user.name, created_by_id: user.user_id, cons_id: '', submitted_by: '', submitted_by_id: '', submitted_at: '', verified_by: '', verified_by_id: '', verified_at: '', closed_by: '', closed_at: '', close_reason: '' },
          cur || {}, v.header, { entry_id: id, request_id: rid, version: cur ? cur.version + 1 : 1, updated_at: now, updated_by: user.name });
        if (cur) rec.corrects_entry = cur.corrects_entry;
        tE.save('entry_id', rec);
        audit(ctx, user, id, cur ? 'RES_UPDATE' : 'RES_CREATE', cur ? 'Draft' : '', 'Draft', rec.corrects_entry ? 'Correction of ' + rec.corrects_entry : '');
        if (cur) VGS.audit(ctx, user, PR.diffAudit(cur, rec, oldLines, v.lines, id));
        var out = { entry_id: id, status: 'Draft', version: rec.version, calc: PR.calcOf(rec, v.lines, PR.scrapFormula(ctx)) };
        if (p.submit) { var s = submitEntry(ctx, user, loadEntry(ctx, id)); out.status = s.status; out.version = s.version; }
        return out;
      });
    });

    reg('prod.resin.submit', false, function (ctx, user, p) {
      return ctx.lock.run(function () { var r = loadEntry(ctx, S(p.entry_id, 40)); expectVersion(r.h, p); return submitEntry(ctx, user, r); });
    });

    reg('prod.resin.return', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var r = loadEntry(ctx, S(p.entry_id, 40)); expectVersion(r.h, p);
        if (r.h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'Only a submitted entry can be returned to draft.');
        var next = Object.assign({}, r.h, { status: 'Draft', submitted_by: '', submitted_by_id: '', submitted_at: '', version: r.h.version + 1, updated_at: ctx.now(), updated_by: user.name });
        T(ctx, 'Resin_Production_Entries').save('entry_id', next); audit(ctx, user, r.h.entry_id, 'RES_RETURN', 'Submitted', 'Draft', reason); return { status: 'Draft', version: next.version };
      });
    });

    reg('prod.resin.cancel', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var r = loadEntry(ctx, S(p.entry_id, 40)); expectVersion(r.h, p);
        if (r.h.status !== 'Draft' && r.h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'Only a draft or submitted entry can be cancelled. A verified entry is corrected by a reversal.');
        var now = ctx.now(), next = Object.assign({}, r.h, { status: 'Cancelled', closed_by: user.name, closed_at: now, close_reason: reason, version: r.h.version + 1, updated_at: now, updated_by: user.name });
        T(ctx, 'Resin_Production_Entries').save('entry_id', next); audit(ctx, user, r.h.entry_id, 'RES_CANCEL', r.h.status, 'Cancelled', reason); return { status: 'Cancelled' };
      });
    });

    /** Verification is the only step that moves stock. A different person from the recorder / submitter must verify. */
    reg('prod.resin.verify', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var r = loadEntry(ctx, S(p.entry_id, 40));
        if (r.h.status === 'Verified') { postEntry(ctx, user, r.h, r.lines); return { status: 'Verified', replay: true, version: r.h.version, cons_id: r.h.cons_id }; }   // a retry completes any missing ledger rows; never posts twice
        expectVersion(r.h, p);
        if (r.h.status !== 'Submitted') throw VGS.Err('VALIDATION', 'Only a submitted entry can be verified.');
        if (r.h.created_by_id === user.user_id || r.h.submitted_by_id === user.user_id) throw VGS.Err('FORBIDDEN', 'A different person must verify this entry: the person who recorded or submitted it cannot verify it.');
        var errs = []; readyErrors(ctx, r.lines, errs); _checkErrs(errs);
        var posted = postEntry(ctx, user, r.h, r.lines), now = ctx.now(), byLine = {};
        if (posted) posted.lines.forEach(function (cl) { byLine[cl.rm_id + '|' + cl.lot_key] = cl; });
        setLines(ctx, r.h.entry_id, r.lines, function (l) {
          if (!(l.kg_set && l.kg > 0)) return { posted_status: 'Not consumed' };
          if (l.lot_key) { var cl = byLine[l.rm_id + '|' + l.lot_key]; return cl ? { posted_status: 'Posted', cons_line_id: cl.line_id, ledger_ref: cl.line_id + ':CON' } : { posted_status: 'Not consumed' }; }
          var mine = posted ? posted.lines.filter(function (c) { return c.rm_id === l.rm_id && c.note === l.category; }) : [];   // batches were allocated automatically
          return mine.length ? { posted_status: 'Posted', cons_line_id: mine[0].line_id, ledger_ref: mine.map(function (c) { return c.line_id + ':CON'; }).join(' '), batch_no: mine.map(function (c) { return c.batch_no + ' (' + c.qty + ')'; }).join(', ') } : { posted_status: 'Not consumed' };
        });
        var next = Object.assign({}, r.h, { status: 'Verified', cons_id: posted ? posted.cons_id : '', verified_by: user.name, verified_by_id: user.user_id, verified_at: now, version: r.h.version + 1, updated_at: now, updated_by: user.name });
        T(ctx, 'Resin_Production_Entries').save('entry_id', next); audit(ctx, user, r.h.entry_id, 'RES_VERIFY', 'Submitted', 'Verified', posted ? 'Posted to stock as ' + posted.cons_id : 'No material consumption to post');
        return { status: 'Verified', version: next.version, cons_id: next.cons_id };
      });
    });

    /** Correction of a verified entry: the stock rows are reversed by new rows (history is never edited). The entry stays on file as Reversed; copy it to a new draft to correct it. */
    reg('prod.resin.reverse', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var r = loadEntry(ctx, S(p.entry_id, 40)); expectVersion(r.h, p);
        if (r.h.status !== 'Verified') throw VGS.Err('VALIDATION', 'Only a verified entry can be reversed.');
        var now = ctx.now(), cons = r.h.cons_id ? T(ctx, 'RM_Consumption').all().filter(function (c) { return c.cons_id === r.h.cons_id; })[0] : null;
        if (cons && cons.status === 'Verified') {
          X.reverseDoc(ctx, user, cons.cons_id, 'Consumption', 'Reversed: ' + reason + ' (' + r.h.entry_id + ')');
          T(ctx, 'RM_Consumption').save('cons_id', Object.assign({}, cons, { status: 'Reversed', closed_by: user.name, closed_at: now, close_reason: 'Reversed from ' + r.h.entry_id + ': ' + reason, version: cons.version + 1, updated_at: now, updated_by: user.name }));
          auditCons(ctx, user, cons.cons_id, 'CONS_REVERSE', 'Verified', 'Reversed', 'Reversed from ' + r.h.entry_id + ': ' + reason);
        }
        setLines(ctx, r.h.entry_id, r.lines, function (l) { return l.posted_status === 'Posted' ? { posted_status: 'Reversed' } : {}; });
        T(ctx, 'Resin_Production_Entries').save('entry_id', Object.assign({}, r.h, { status: 'Reversed', closed_by: user.name, closed_at: now, close_reason: reason, version: r.h.version + 1, updated_at: now, updated_by: user.name }));
        audit(ctx, user, r.h.entry_id, 'RES_REVERSE', 'Verified', 'Reversed', reason); return { status: 'Reversed' };
      });
    });

    /** Sales Order links can be added or changed after the fact; they never touch stock. Old links stay on file as Removed. */
    reg('prod.resin.allocate', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var r = loadEntry(ctx, S(p.entry_id, 40)); expectVersion(r.h, p);
        if (PR.LIVE.indexOf(r.h.status) < 0) throw VGS.Err('VALIDATION', 'A cancelled or reversed entry cannot be linked to orders.');
        var errs2 = [], v = { allocs: resolveAllocs(ctx, p.allocations, errs2) }; _checkErrs(errs2); var now = ctx.now(), tA = T(ctx, 'Resin_Production_Order_Allocations'), old = activeAllocs(ctx, r.h.entry_id);
        old.forEach(function (a) { tA.save('alloc_id', Object.assign({}, a, { status: 'Removed', removed_at: now, removed_by: user.name })); });
        var n = tA.all().filter(function (a) { return a.entry_id === r.h.entry_id; }).length;
        tA.insert(v.allocs.map(function (a, i) { return Object.assign({ alloc_id: r.h.entry_id + '-A' + pad2(n + i + 1), entry_id: r.h.entry_id, status: 'Active', created_at: now, created_by: user.name, removed_at: '', removed_by: '' }, a); }));
        T(ctx, 'Resin_Production_Entries').save('entry_id', Object.assign({}, r.h, { version: r.h.version + 1, updated_at: now, updated_by: user.name }));
        audit(ctx, user, r.h.entry_id, 'RES_ALLOCATE', old.map(function (a) { return a.order_id; }).join(', '), v.allocs.map(function (a) { return a.order_id; }).join(', '), reason);
        return { version: r.h.version + 1 };
      });
    });

    /** Production lines (Admin or Planning) and the scrap definition (Admin only). Audited; nothing else is configurable here. */
    reg('prod.resin.settings', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs), tS = T(ctx, 'System_Settings');
      var list = Array.isArray(p.lines) ? p.lines.map(function (x) { return S(x, 60); }).filter(Boolean) : null, seen = {};
      if (list) { list = list.filter(function (x) { var k = U().key(x); if (seen[k]) return false; seen[k] = 1; return true; }); if (list.some(function (x) { return x.indexOf('|') >= 0; })) errs.push({ path: 'lines', message: 'A line name cannot contain "|".' }); if (list.length > 40) errs.push({ path: 'lines', message: 'At most 40 lines.' }); }
      var scrap = p.scrap_formula === undefined ? null : S(p.scrap_formula, 30);
      if (scrap !== null && scrap !== '' && !PR.SCRAP_FORMULAS[scrap]) errs.push({ path: 'scrap_formula', message: 'Choose a listed definition, or "Not defined".' });
      if (scrap !== null && user.role !== 'Admin') throw VGS.Err('FORBIDDEN', 'Only an Admin can set the scrap definition.');
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var now = ctx.now();
        if (list) {
          var used = {}; T(ctx, 'Resin_Production_Entries').all().forEach(function (e) { used[U().key(e.production_line)] = 1; });
          var cur = setting(ctx, 'prod_lines').split('|').filter(Boolean);
          tS.save('setting_key', { setting_key: 'prod_lines', setting_value: list.join('|'), updated_at: now, updated_by: user.name });
          var a = X.audit('PROD_LINES_CHANGE', 'Setting', 'prod_lines', 'lines', cur.join(', '), list.join(', '), reason); a.module = 'Production'; VGS.audit(ctx, user, [a]);
        }
        if (scrap !== null && scrap !== PR.scrapFormula(ctx)) {
          var before = PR.scrapFormula(ctx);
          tS.save('setting_key', { setting_key: 'resin_scrap_formula', setting_value: scrap, updated_at: now, updated_by: user.name });
          var b = X.audit('SCRAP_DEFINITION_CHANGE', 'Setting', 'resin_scrap_formula', 'formula', before || 'Not defined', scrap || 'Not defined', reason); b.module = 'Production'; VGS.audit(ctx, user, [b]);
        }
        return { lines: PR.lines(ctx), scrap_formula: PR.scrapFormula(ctx) };
      });
    });
  });
})();
