/**
 * VGSIPL Raw Material — RMStock.gs
 * RM Dashboard and Material Stock: READ-ONLY views computed from the existing ledger, inwards, issues, master and Sales (read-only),
 * plus two small additive tables the existing screens do not have:
 *   RM_Batch_Attributes  manufacturing / expiry / retest date and physical store location of a batch (the Inward form does not capture them)
 *   RM_BOM_Standards     approved material consumption per CBM (Sales holds none; nothing is ever assumed)
 * It never writes a Sales table, the stock ledger or any existing RM table. Nothing here moves stock.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};

VGS.RMS = {
  SCHEMA: {
    RM_Batch_Attributes: ['attr_id', 'batch_key', 'rm_id', 'batch_no', 'mfg_date', 'expiry_date', 'retest_date', 'store_location', 'note', 'version', 'created_at', 'created_by', 'updated_at', 'updated_by'],
    RM_BOM_Standards: ['bom_id', 'rm_id', 'attribute', 'attr_value', 'qty_per_cbm', 'unit', 'note', 'status', 'version', 'created_at', 'created_by', 'updated_at', 'updated_by']
  },
  NUMERIC: { qty_per_cbm: 1 },
  MAIN_STORE: 'Main RM Store',
  SOON_DAYS: 30, WEEK_DAYS: 7
};
(function () {
  function install() {
    if (VGS._rmsInstalled) return; VGS._rmsInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer', RO = [A, ST, P, V];
    for (k in VGS.RMS.SCHEMA) VGS.SCHEMA[k] = VGS.RMS.SCHEMA[k];
    for (k in VGS.RMS.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = { 'rm.stock.register': RO, 'rm.stock.dashboard': RO, 'rm.dash': RO, 'rm.stock.batch': RO, 'rm.stock.attrs.save': [A, ST], 'rm.bom.list': RO, 'rm.bom.save': [A, P] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, U = function () { return VGS.util; }, S = RMS_S;
  function RMS_S(v, n) { return VGS.util.str(v, n); }
  var C = VGS.RMS;

  /* ---------- small helpers ---------- */
  function ms(d) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; }
  function daysTo(d, today) { var a = ms(d), b = ms(today); return (a === a && b === b) ? Math.round((a - b) / 86400000) : NaN; }
  function batchKey(rmId, batch) { return rmId + '|' + U().key(batch); }
  function fix(n) { return VGS.calc.fix(n); }
  function band(days) { return days <= 30 ? '0–30 days' : days <= 60 ? '31–60 days' : days <= 90 ? '61–90 days' : 'Over 90 days'; }
  function expiryClass(exp, today) {
    if (!exp) return { key: 'na', label: 'Not Applicable', days: null };
    var d = daysTo(exp, today);
    if (d < 0) return { key: 'expired', label: 'Expired', days: d };
    if (d <= C.WEEK_DAYS) return { key: 'w7', label: 'Expiring Within 7 Days', days: d };
    if (d <= C.SOON_DAYS) return { key: 'w30', label: 'Expiring Within 30 Days', days: d };
    return { key: 'valid', label: 'Valid', days: d };
  }

  /** Everything the two screens need, computed once from the existing tables. */
  X.stockModel = function (ctx) {
    var R = VGS.RM, today = X.today(ctx), mats = X.mats(ctx), sups = X.sups(ctx), ledger = X.ledger(ctx), bal = R.balances(ledger);
    var heads = X.T(ctx, 'RM_Inwards').all(), hById = {}; heads.forEach(function (h) { hById[h.inward_id] = h; });
    var inLines = X.T(ctx, 'RM_Inward_Lines').all();
    // first supplier receipt of each lot (FIFO date, supplier, storage location)
    var first = {};
    inLines.forEach(function (l) {
      var h = hById[l.inward_id]; if (!h || h.status !== 'Posted' || h.source !== 'Supplier') return;
      var cur = first[l.lot_key], k = h.inward_date + '|' + h.inward_id;
      if (!cur || k < cur.k) first[l.lot_key] = { k: k, date: h.inward_date, inward_id: h.inward_id, supplier_id: h.supplier_id, supplier_name: h.supplier_name, storage_location: h.storage_location, po: h.po_number, invoice: h.invoice_number };
    });
    var attrs = {}; X.T(ctx, 'RM_Batch_Attributes').all().forEach(function (a) { attrs[a.batch_key] = a; });
    // reservations: quantities on issues that are waiting for a specification approval (they hold intent but have not moved stock)
    var issues = X.T(ctx, 'RM_Issues').all(), issById = {}; issues.forEach(function (i) { issById[i.issue_id] = i; });
    var issLines = X.T(ctx, 'RM_Issue_Lines').all(), reserved = {};
    issLines.forEach(function (l) { var i = issById[l.issue_id]; if (i && i.issue_status === 'Awaiting Approval') reserved[l.lot_key] = fix((reserved[l.lot_key] || 0) + l.total_qty); });

    var rows = [];
    Object.keys(bal).forEach(function (k) {
      var b = bal[k]; if (!(b.qty > 1e-9 || b.packages > 1e-9)) return;
      var m = mats[b.rm_id] || {}, f = first[b.lot_key] || {}, at = attrs[batchKey(b.rm_id, b.batch_no)] || {}, floor = R.isFloor(b.loc), dept = floor ? b.loc.replace(/^Floor:/, '') : 'Stores';
      var qc = b.loc === 'Quarantine' ? 'QC Hold' : b.loc === 'Rejected' ? 'Rejected' : 'Approved';
      var exp = at.expiry_date || '', ec = expiryClass(exp, today), loc = floor ? dept + ' Department' : b.loc === 'Quarantine' ? 'Quarantine area' : b.loc === 'Rejected' ? 'Rejected area' : (at.store_location || f.storage_location || C.MAIN_STORE);
      var age = f.date ? Math.max(0, -daysTo(f.date, today)) : null;
      var inStores = b.loc === 'Stores', res = inStores ? Math.min(b.qty, reserved[b.lot_key] || 0) : 0;
      var eligible = inStores && ec.key !== 'expired' && fix(b.qty - res) > 1e-9;
      var badge = qc === 'QC Hold' ? 'QC Hold' : qc === 'Rejected' ? 'Rejected' : ec.key === 'expired' ? 'Expired' : (ec.key === 'w7' || ec.key === 'w30') ? 'Expiring Soon' : 'Approved';
      rows.push({ row_id: k, lot_key: b.lot_key, rm_id: b.rm_id, rm_type: m.rm_type || '', grade: m.grade || b.rm_id, supplier_id: f.supplier_id || '', supplier_name: f.supplier_name || '', batch_no: b.batch_no, package_type: b.package_type, unit: b.unit,
        packages: b.packages, qty: b.qty, loc_code: b.loc, department: dept, store_location: loc, holder: floor ? 'Production floor' : (b.loc === 'Stores' ? 'Stores' : b.loc),
        qc_status: qc, expiry_class: ec.label, expiry_key: ec.key, days_to_expiry: ec.days, badge: badge, inward_date: f.date || '', inward_id: f.inward_id || '', po_number: f.po || '', invoice_number: f.invoice || '',
        mfg_date: at.mfg_date || '', expiry_date: exp, retest_date: at.retest_date || '', shelf_life_days: (at.mfg_date && exp) ? daysTo(exp, at.mfg_date) : null, attrs_version: at.version || 0,
        retest_overdue: !!(at.retest_date && daysTo(at.retest_date, today) < 0), issue_method: exp ? 'FEFO' : 'FIFO', age_days: age, age_band: age === null ? '' : band(age),
        reserved_qty: res, available_qty: inStores ? fix(b.qty - res) : 0, eligible: eligible, usable_company: b.loc !== 'Rejected' });
    });

    /* issue priority: per material and unit, eligible Stores lots. Lots with an expiry date first (earliest expiry = FEFO), then the rest oldest-received first (FIFO). */
    var q = {};
    rows.forEach(function (r) { if (r.eligible) { var k = r.rm_id + '|' + r.unit; (q[k] = q[k] || []).push(r); } });
    Object.keys(q).forEach(function (k) {
      q[k].sort(function (a, b) {
        var ae = a.expiry_date ? 0 : 1, be = b.expiry_date ? 0 : 1; if (ae !== be) return ae - be;
        if (a.expiry_date !== b.expiry_date) return a.expiry_date < b.expiry_date ? -1 : 1;
        if (a.inward_date !== b.inward_date) return (a.inward_date || '9') < (b.inward_date || '9') ? -1 : 1;
        return a.batch_no < b.batch_no ? -1 : a.batch_no > b.batch_no ? 1 : 0;
      });
      q[k].forEach(function (r, i) { r.priority = i + 1; r.priority_of = q[k].length; });
    });
    rows.forEach(function (r) { r.recommendation = X.recommend(r, q[r.rm_id + '|' + r.unit] || []); });
    rows.sort(function (a, b) { return a.grade < b.grade ? -1 : a.grade > b.grade ? 1 : a.batch_no < b.batch_no ? -1 : a.batch_no > b.batch_no ? 1 : a.loc_code < b.loc_code ? -1 : 1; });
    return { today: today, rows: rows, queues: q, mats: mats, sups: sups, issues: issues, issLines: issLines, reserved: reserved };
  };

  X.recommend = function (r, queue) {
    var why = r.issue_method === 'FEFO' ? 'FEFO: earliest expiry first' : 'FIFO: oldest received first';
    if (r.loc_code === 'Rejected') return { eligible: false, text: 'Not eligible: rejected by QC. Visible for traceability only.' };
    if (r.loc_code === 'Quarantine') return { eligible: false, text: 'Not eligible: held in quarantine until QC releases it.' };
    if (r.department !== 'Stores') return { eligible: false, text: 'Held by the ' + r.department + ' department, not in Stores. Return it to Stores before it can be issued again.' };
    if (r.expiry_key === 'expired') return { eligible: false, text: 'Do not issue: expired on ' + r.expiry_date + '.' };
    if (!r.eligible) return { eligible: false, text: 'Not available: fully reserved by issues waiting for specification approval.' };
    var tail = r.reserved_qty > 0 ? ' ' + r.available_qty + ' ' + r.unit + ' is free (' + r.reserved_qty + ' reserved).' : '';
    if (r.priority === 1) return { eligible: true, text: 'Eligible. Issue first (' + why + ').' + tail };
    var lead = queue[0];
    return { eligible: true, text: 'Eligible, but not first. Issue lot "' + lead.batch_no + '" before this one (' + why + ').' + tail };
  };

  /* ---------- requirement vs availability ---------- */
  X.requirements = function (ctx, model) {
    var R = VGS.RM, mats = model.mats, stds = X.T(ctx, 'RM_BOM_Standards').all().filter(function (s) { return s.status === 'Active'; });
    var rules = X.T(ctx, 'RM_Specification_Rules').all().filter(function (r) { return r.status === 'Active'; });
    var orders = X.salesOrders(ctx, ''), lines = [];
    orders.forEach(function (o) { o.models.forEach(function (m) { lines.push({ order: o, m: m }); }); });
    var lineById = {}; lines.forEach(function (x) { lineById[x.m.model_line_id] = x; });
    var key = function (v) { return U().key(v); };
    var stdsFor = function (m) {
      var g = {};   // rm_id|unit -> { specific:[], any:[] }
      stds.forEach(function (s) {
        var ok = s.attribute === 'any' ? 'any' : (s.attribute === 'resin_type' && key(s.attr_value) === key(m.resin_type)) || (s.attribute === 'color' && key(s.attr_value) === key(m.color)) ? 'specific' : '';
        if (!ok) return; var k = s.rm_id + '|' + s.unit; (g[k] = g[k] || { specific: [], any: [] })[ok].push(s);
      });
      var out = []; Object.keys(g).forEach(function (k) { (g[k].specific.length ? g[k].specific : g[k].any).forEach(function (s) { out.push(s); }); });
      return out.filter(function (s) { return approved(m, s.rm_id); });
    };
    /** An approved specification rule that names other grades for this order means this material is not used for it. */
    var approved = function (m, rmId) {
      var mat = mats[rmId]; if (!mat) return false;
      var rs = R.rulesFor(rules, mat.rm_type, { resin_type: m.resin_type, color: m.color });
      return !rs.length || rs.some(function (r) { return R.ids(r).indexOf(rmId) >= 0; });
    };
    var req = {}, pending = {}, slot = function (rm, unit) { var k = rm + '|' + unit; return req[k] || (req[k] = { rm_id: rm, unit: unit, unplanned: 0, planned: 0, allocated: 0, net_batches: 0, batches: {}, lines: 0 }); };

    // active allocations of live issues grouped by batch
    var issById = {}; model.issues.forEach(function (i) { issById[i.issue_id] = i; });
    var allocs = X.T(ctx, 'RM_Issue_Order_Allocations').all().filter(function (a) { return a.status === 'Active' && issById[a.issue_id] && issById[a.issue_id].issue_status !== 'Cancelled'; });
    var seenAlloc = {};   // several issues of one batch may carry the same order line: count the requirement once per batch and line
    allocs.forEach(function (a) {
      var x = lineById[a.model_line_id]; if (!x) return;       // order no longer open for planning: its material is no longer a requirement
      var dk = a.batch_id + '|' + a.model_line_id; if (seenAlloc[dk]) return; seenAlloc[dk] = 1;
      stdsFor(x.m).forEach(function (s) { var e = slot(s.rm_id, s.unit), bk = a.batch_id; e.batches[bk] = e.batches[bk] || { req: 0, got: 0 }; e.batches[bk].req = fix(e.batches[bk].req + a.planned_cbm * s.qty_per_cbm); });
    });
    // material already given to each batch: issued (net of production returns) plus quantities reserved by issues waiting for approval
    var returned = {}, posted = {}; X.T(ctx, 'RM_Inwards').all().forEach(function (h) { if (h.status === 'Posted' && h.source === 'Return') posted[h.inward_id] = 1; });
    X.T(ctx, 'RM_Inward_Lines').all().forEach(function (l) { if (l.issue_line_id && posted[l.inward_id]) returned[l.issue_line_id] = fix((returned[l.issue_line_id] || 0) + l.total_qty); });
    model.issLines.forEach(function (l) {
      var i = issById[l.issue_id]; if (!i || (i.issue_status !== 'Issued' && i.issue_status !== 'Awaiting Approval')) return;
      var e = req[l.rm_id + '|' + l.unit]; if (!e || !e.batches[i.batch_id]) return;
      e.batches[i.batch_id].got = fix(e.batches[i.batch_id].got + l.total_qty - (returned[l.line_id] || 0));
    });
    // requirement of order lines not yet planned in any batch
    lines.forEach(function (x) {
      var bal = x.m.balance_cbm > 0 ? x.m.balance_cbm : 0, mine = stdsFor(x.m);
      mine.forEach(function (s) { var e = slot(s.rm_id, s.unit); e.unplanned = fix(e.unplanned + bal * s.qty_per_cbm); e.lines++; });
      // can the requirement be established for every material this line may need?
      Object.keys(mats).forEach(function (id) {
        var m = mats[id]; if (m.status !== 'Active') return;
        if (mine.some(function (s) { return s.rm_id === id; })) return;
        var rs = R.rulesFor(rules, m.rm_type, { resin_type: x.m.resin_type, color: x.m.color });
        if (rs.length && !rs.some(function (r) { return R.ids(r).indexOf(id) >= 0; })) return;   // an approved rule says this order uses a different grade
        pending[id] = (pending[id] || 0) + 1;
      });
    });
    Object.keys(req).forEach(function (k) {
      var e = req[k]; e.planned = 0; e.allocated = 0; e.net_batches = 0;
      Object.keys(e.batches).forEach(function (b) { var bb = e.batches[b]; e.planned = fix(e.planned + bb.req); e.allocated = fix(e.allocated + Math.min(bb.got, bb.req)); e.net_batches = fix(e.net_batches + Math.max(0, bb.req - bb.got)); });
      e.net = fix(e.net_batches + e.unplanned);
    });
    return { req: req, pending: pending, openLines: lines.length, stds: stds };
  };

  X.dashboard = function (ctx) {
    var R = VGS.RM, m = X.stockModel(ctx), rq = X.requirements(ctx, m), rows = m.rows, depts = X.departments(ctx);
    var byUnit = function (list, pick) { var o = {}; list.forEach(function (r) { o[r.unit] = fix((o[r.unit] || 0) + pick(r)); }); return Object.keys(o).sort().map(function (u) { return { unit: u, qty: o[u] }; }); };
    var storesOk = rows.filter(function (r) { return r.loc_code === 'Stores' && r.expiry_key !== 'expired'; });
    var floor = rows.filter(function (r) { return r.department !== 'Stores'; });
    var pendingQc = X.T(ctx, 'RM_Inward_Lines').all().filter(function (l) { return l.qc_status === 'Quarantine'; });
    var hs = {}; X.T(ctx, 'RM_Inwards').all().forEach(function (h) { hs[h.inward_id] = h; }); pendingQc = pendingQc.filter(function (l) { return hs[l.inward_id] && hs[l.inward_id].status === 'Posted'; });

    // material rows: every active material, one row per unit that has stock or a requirement
    var table = [], seen = {}, stockKey = {};
    rows.forEach(function (r) { if (r.eligible || r.loc_code === 'Stores') { var k = r.rm_id + '|' + r.unit; stockKey[k] = (stockKey[k] || 0) + (r.eligible ? r.available_qty : 0); } });
    var keys = {}; Object.keys(stockKey).forEach(function (k) { keys[k] = 1; }); Object.keys(rq.req).forEach(function (k) { keys[k] = 1; });
    Object.keys(m.mats).forEach(function (id) { if (m.mats[id].status === 'Active' && !Object.keys(keys).some(function (k) { return k.indexOf(id + '|') === 0; })) keys[id + '|'] = 1; });
    Object.keys(keys).forEach(function (k) {
      var p = k.split('|'), id = p[0], unit = p[1], mat = m.mats[id]; if (!mat) return;
      var e = rq.req[k] || { net: 0, planned: 0, allocated: 0, unplanned: 0 }, avail = stockKey[k] || 0, short = unit ? Math.max(0, fix(e.net - avail)) : 0;
      var pend = rq.pending[id] || 0, status = short > 1e-9 ? 'Shortage' : pend ? 'Pending Verification' : 'Sufficient';
      var reasonText = status === 'Pending Verification' ? 'No approved consumption standard (BOM) for ' + pend + ' open order line' + (pend > 1 ? 's' : '') + '.' : status === 'Shortage' ? 'Needs ' + e.net + ' ' + unit + ' more than is free in Stores.' : '';
      var resv = 0; rows.forEach(function (r) { if (r.rm_id === id && r.unit === unit) resv = fix(resv + r.reserved_qty); });
      var sup = {}; rows.forEach(function (r) { if (r.rm_id === id && r.supplier_name) sup[r.supplier_name] = 1; });
      table.push({ rm_id: id, rm_type: mat.rm_type, grade: mat.grade, unit: unit, available: unit ? avail : 0, reserved: resv, planned: e.planned + e.unplanned, allocated: e.allocated, required: e.net, shortage: short, status: status, reason: reasonText, pending_lines: pend });
    });
    table.sort(function (a, b) { var o = { 'Shortage': 0, 'Pending Verification': 1, 'Sufficient': 2 }; return o[a.status] - o[b.status] || (a.grade < b.grade ? -1 : a.grade > b.grade ? 1 : 0); });

    var prio = []; Object.keys(m.queues).forEach(function (k) { m.queues[k].forEach(function (r) { prio.push(r); }); });
    prio.sort(function (a, b) { return a.grade < b.grade ? -1 : a.grade > b.grade ? 1 : a.priority - b.priority; });

    var locs = ['Stores'].concat(depts); floor.forEach(function (r) { if (locs.indexOf(r.department) < 0) locs.push(r.department); });
    var unitsSeen = {}; rows.forEach(function (r) { if (r.usable_company && r.loc_code !== 'Quarantine') unitsSeen[r.unit] = 1; });
    var holdings = Object.keys(unitsSeen).sort().map(function (u) {
      var list = locs.map(function (d) { var q = 0; rows.forEach(function (r) { if (r.unit === u && r.department === d && r.loc_code !== 'Quarantine' && r.loc_code !== 'Rejected') q = fix(q + r.qty); }); return { department: d, qty: q }; });
      return { unit: u, rows: list, max: Math.max.apply(null, list.map(function (x) { return x.qty; }).concat([0])) };
    });
    var grades = Object.keys(m.mats).length;
    // low stock: only materials that have a minimum stock set; compared with eligible Stores stock in the material's base unit
    var low = [];
    Object.keys(m.mats).forEach(function (id) {
      var mt = m.mats[id], mn = Number(mt.min_stock); if (mt.status !== 'Active' || !(mn > 0)) return;
      var have = 0, unit = mt.base_unit || ''; storesOk.forEach(function (r) { if (r.rm_id === id && (!unit || r.unit === unit)) { unit = unit || r.unit; have = fix(have + r.available_qty); } });
      if (have < mn - 1e-9) low.push({ rm_id: id, grade: mt.grade, rm_type: mt.rm_type, available: have, min_stock: mn, unit: unit || '' });
    });
    var typeUnit = {}; storesOk.forEach(function (r) { var mt = m.mats[r.rm_id] || {}, k = (mt.rm_type || 'Other') + '|' + r.unit; typeUnit[k] = fix((typeUnit[k] || 0) + r.qty); });
    var byType = Object.keys(typeUnit).map(function (k) { var q = k.split('|'); return { rm_type: q[0], unit: q[1], qty: typeUnit[k] }; }).sort(function (a, b) { return b.qty - a.qty; });
    var recent = X.ledger(ctx).slice().sort(function (a, b) { return b.seq - a.seq; }).slice(0, 8).map(function (r) { var mt = m.mats[r.rm_id] || {}; return { timestamp: r.timestamp, movement_type: r.movement_type, doc_id: r.doc_id, grade: mt.grade || r.rm_id, qty: r.qty, unit: r.unit, from_loc: r.from_loc, to_loc: r.to_loc }; });
    return { today: m.today, low: low, by_type: byType, recent: recent,
      cards: { grades: grades, active_grades: Object.keys(m.mats).filter(function (i) { return m.mats[i].status === 'Active'; }).length,
        shortages: table.filter(function (t) { return t.status === 'Shortage'; }).length, pending: table.filter(function (t) { return t.status === 'Pending Verification'; }).length,
        expiring: rows.filter(function (r) { return r.eligible && (r.expiry_key === 'w7' || r.expiry_key === 'w30'); }).length, expiring_7: rows.filter(function (r) { return r.eligible && r.expiry_key === 'w7'; }).length,
        stores: byUnit(storesOk, function (r) { return r.qty; }), floor: byUnit(floor, function (r) { return r.qty; }),
        pending_qc: pendingQc.length, low_stock: low.length },
      requirements: table, open_order_lines: rq.openLines, standards: rq.stds.length, priority: prio.slice(0, 60), priority_total: prio.length, holdings: holdings };
  };


  /* ---------- RM Dashboard (Phase 1): store / floor / company stock, period movements, floor reconciliation ----------
   * Floor reconciliation is a roll-forward, NOT an issued-minus-consumed variance:
   *   Closing Floor = Opening Floor + Issued - Consumed - Returned to Store ± authorised adjustments.
   * Material issued but not yet consumed is stock on the production floor. A shortage is only reported when a verified physical count
   * disagrees with the expected closing balance; no count table exists yet, so none is ever assumed. Read-only; every figure is per unit. */
  var PROD_DEPTS = ['Resin', 'Oven', 'Cutting', 'Packing'];
  function dstr(ts) { return String(ts || '').slice(0, 10); }
  function addDays(d, n) { var t = ms(d); if (t !== t) return d; return new Date(t + n * 86400000).toISOString().slice(0, 10); }
  X.dashRange = function (today, p) {
    p = p || {}; var preset = String(p.preset || 'week'), from, to = today, label;
    if (preset === 'today') { from = today; label = 'Today'; }
    else if (preset === 'yesterday') { from = to = addDays(today, -1); label = 'Yesterday'; }
    else if (preset === 'month') { from = today.slice(0, 8) + '01'; label = 'This Month'; }
    else if (preset === 'custom') {
      from = String(p.from || ''); to = String(p.to || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw VGS.Err('VALIDATION', 'Choose a valid From and To date.', { to: 'Choose a valid From and To date.' });
      if (from > to) throw VGS.Err('VALIDATION', 'From date is after To date.', { from: 'From date is after To date.' });
      if (to > today) to = today;
      label = 'Custom Range';
    } else { preset = 'week'; var dow = (new Date(ms(today)).getUTCDay() + 6) % 7; from = addDays(today, -dow); label = 'This Week'; }
    return { preset: preset, from: from, to: to, label: label };
  };
  X.rmdash = function (ctx, p) {
    var R = VGS.RM, today = X.today(ctx), rg = X.dashRange(today, p), mats = X.mats(ctx), ledger = X.ledger(ctx).slice().sort(function (a, b) { return a.seq - b.seq; });
    var byKey = {}; ledger.forEach(function (r) { byKey[r.movement_key] = r; });
    var heads = {}; X.T(ctx, 'RM_Inwards').all().forEach(function (h) { heads[h.inward_id] = h; }); X.T(ctx, 'RM_Inward_Header').all().forEach(function (h) { heads[h.inward_number] = { supplier_name: h.party_name }; });
    function cls(loc) { if (loc === R.LOCS.STORES || loc === 'Stores') return 'store'; if (R.isFloor(loc)) return PROD_DEPTS.indexOf(String(loc).slice(6)) >= 0 ? 'prod' : 'other'; if (loc === 'Quarantine') return 'other'; return 'ext'; }
    // normalise every ledger row: a reversal counts as the original movement with the opposite sign
    var rows = ledger.map(function (r) {
      var o = r, sign = 1;
      if (r.movement_type === 'REVERSAL') { o = byKey[String(r.movement_key).replace(/^REV:/, '')] || null; sign = -1; }
      return { r: r, t: o ? o.movement_type : 'REVERSAL', sign: sign, from: o ? o.from_loc : r.to_loc, to: o ? o.to_loc : r.from_loc, date: dstr(r.timestamp), rev: sign < 0 };
    });
    function K(r) { return r.rm_id + '|' + r.unit; }
    var M = {};   // per material + unit
    function slot(r) { var k = K(r); return M[k] || (M[k] = { rm_id: r.rm_id, unit: r.unit, store: 0, prod: 0, other: 0, op: 0, cl: 0, issued: 0, consumed: 0, returned: 0, inward: 0, issueAll: 0, consAll: 0 }); }
    function mv(m, field, qty) { m[field] = fix(m[field] + qty); }
    rows.forEach(function (x) {
      var r = x.r, m = slot(r), q = r.qty;
      // current balances, whatever the date range
      var f = cls(r.from_loc), t = cls(r.to_loc);
      if (f !== 'ext') mv(m, f, -q); if (t !== 'ext') mv(m, t, q);
      // production floor roll-forward
      var fl = cls(x.from), tl = cls(x.to), sg = x.sign;
      var inOpen = x.date < rg.from, inPeriod = x.date >= rg.from && x.date <= rg.to, inClose = x.date <= rg.to;
      var dProd = (cls(r.to_loc) === 'prod' ? q : 0) - (cls(r.from_loc) === 'prod' ? q : 0);   // the row's own from / to (a reversal row already has them swapped)
      if (inOpen) mv(m, 'op', dProd);
      if (inClose) mv(m, 'cl', dProd);
      if (inPeriod) {
        if (x.t === 'ISSUE' && tl === 'prod') mv(m, 'issued', sg * q);
        if (x.t === 'CONSUMPTION' && fl === 'prod') mv(m, 'consumed', sg * q);
        if (x.t === 'PRODUCTION_RETURN' && fl === 'prod') mv(m, 'returned', sg * q);
        if (x.t === 'SUPPLIER_RECEIPT') mv(m, 'inward', sg * q);
        if (x.t === 'ISSUE') mv(m, 'issueAll', sg * q);
        if (x.t === 'CONSUMPTION') mv(m, 'consAll', sg * q);
      }
    });
    function sumBy(list, pick) { var o = {}; list.forEach(function (m) { var v = pick(m); if (v) o[m.unit] = fix((o[m.unit] || 0) + v); }); return Object.keys(o).sort().map(function (u) { return { unit: u, qty: o[u] }; }); }
    var list = Object.keys(M).map(function (k) { return M[k]; });
    var active = Object.keys(mats).filter(function (id) { return mats[id].status === 'Active'; });
    // key items: every active material (one row per unit it is held in)
    var items = [];
    active.forEach(function (id) {
      var mt = mats[id], mine = list.filter(function (m) { return m.rm_id === id && (m.store || m.prod || m.other); });
      var mn = Number(mt.min_stock);
      if (!mine.length) { items.push({ rm_id: id, grade: mt.grade, rm_type: mt.rm_type, unit: mt.base_unit || '', store: 0, floor: 0, other: 0, total: 0, status: mn > 0 ? 'Low' : 'Out' }); return; }
      mine.forEach(function (m) {
        var total = fix(m.store + m.prod + m.other), unitOk = !mt.base_unit || mt.base_unit === m.unit;
        var status = total <= 0 ? 'Out' : (mn > 0 && unitOk && m.store < mn - 1e-9) ? 'Low' : 'OK';
        items.push({ rm_id: id, grade: mt.grade, rm_type: mt.rm_type, unit: m.unit, store: m.store, floor: m.prod, other: m.other, total: total, min_stock: mn > 0 ? mn : null, status: status });
      });
    });
    var ord = { Out: 0, Low: 1, OK: 2 }; items.sort(function (a, b) { return ord[a.status] - ord[b.status] || (a.rm_type < b.rm_type ? -1 : a.rm_type > b.rm_type ? 1 : 0) || (a.grade < b.grade ? -1 : 1); });
    var low = {}; items.forEach(function (i) { if (i.status === 'Low') low[i.rm_id] = 1; });
    // reconciliation rows (production floor): one per material + unit that had any floor activity or balance in the period
    var recon = list.filter(function (m) { return m.op || m.issued || m.consumed || m.returned || m.cl || m.prod; }).map(function (m) {
      var mt = mats[m.rm_id] || {}, expected = fix(m.op + m.issued - m.consumed - m.returned), adj = fix(m.cl - expected);
      var status = m.cl < -1e-9 ? 'Check ledger' : 'Balanced';
      return { rm_id: m.rm_id, grade: mt.grade || m.rm_id, rm_type: mt.rm_type || '', unit: m.unit, opening: m.op, issued: m.issued, consumed: m.consumed, returned: m.returned, adjustments: adj, closing: m.cl, status: status, unconsumed_note: m.cl > 0 ? 'Unconsumed material on the production floor' : '' };
    });
    recon.sort(function (a, b) { return a.rm_type < b.rm_type ? -1 : a.rm_type > b.rm_type ? 1 : a.grade < b.grade ? -1 : 1; });
    // recent transactions in the period
    var typesFor = { inward: ['SUPPLIER_RECEIPT', 'PRODUCTION_RETURN'], issue: ['ISSUE'], consumption: ['CONSUMPTION'] }, recent = { inward: [], issue: [], consumption: [], reconciliation: [] };
    function who(x) { var r = x.r, h = heads[r.doc_id]; if (x.t === 'SUPPLIER_RECEIPT') return h && h.supplier_name ? h.supplier_name : 'Supplier'; if (x.t === 'PRODUCTION_RETURN') return 'Returned from ' + String(x.from).replace(/^Floor:/, ''); if (x.t === 'ISSUE') return String(x.to).replace(/^Floor:/, ''); if (x.t === 'CONSUMPTION') return String(x.from).replace(/^Floor:/, ''); return ''; }
    rows.slice().reverse().forEach(function (x) {
      if (x.date < rg.from || x.date > rg.to) return; var r = x.r, mt = mats[r.rm_id] || {};
      var row = { ledger_id: r.ledger_id, timestamp: r.timestamp, date: x.date, rm_id: r.rm_id, grade: mt.grade || r.rm_id, doc_id: r.doc_id, party: who(x), qty: x.sign * r.qty, unit: r.unit, user_name: r.user_name || '', movement_type: r.movement_type, original_type: x.t };
      if (x.rev) { if (recent.reconciliation.length < 8) recent.reconciliation.push(row); return; }
      Object.keys(typesFor).forEach(function (k) { if (typesFor[k].indexOf(x.t) >= 0 && recent[k].length < 8) recent[k].push(row); });
    });
    return { today: today, range: rg,
      cards: { total_items: active.length, low_stock: Object.keys(low).length,
        inward: sumBy(list, function (m) { return m.inward; }), issue: sumBy(list, function (m) { return m.issueAll; }), consumption: sumBy(list, function (m) { return m.consAll; }) },
      key_items: items, recon: recon, recent: recent,
      formula: 'Closing Floor Stock = Opening Floor Stock + Issued − Consumed − Returned to Store ± Authorised Adjustments',
      physical_count_recorded: false,
      note: 'Material issued but not yet consumed is stock on the production floor, not a shortage. A shortage or discrepancy is shown only when a verified physical count differs from the expected closing balance.' };
  };

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('rm.stock.dashboard', false, function (ctx) { return X.dashboard(ctx); });
    reg('rm.dash', false, function (ctx, user, p) { return X.rmdash(ctx, p); });

    reg('rm.stock.register', false, function (ctx) {
      var m = X.stockModel(ctx), rows = m.rows, depts = X.departments(ctx);
      var locs = {}; rows.forEach(function (r) { locs[r.store_location] = 1; });
      var batches = {}; rows.forEach(function (r) { batches[r.lot_key] = 1; });
      var hold = {}; rows.forEach(function (r) { if (r.qc_status !== 'Approved') hold[r.lot_key] = 1; });
      return { today: m.today, rows: rows, departments: ['Stores'].concat(depts), locations: Object.keys(locs).sort(), stats: { batches: Object.keys(batches).length, locations: Object.keys(locs).length, qc_hold: Object.keys(hold).length } };
    });

    reg('rm.stock.batch', false, function (ctx, user, p) {
      var m = X.stockModel(ctx), id = S(p.row_id, 200), r = m.rows.filter(function (x) { return x.row_id === id; })[0];
      if (!r) throw VGS.Err('NOT_FOUND', 'This stock row no longer exists (the balance may have moved). Reload the register.');
      var mv = X.ledger(ctx).filter(function (x) { return x.lot_key === r.lot_key; }).map(function (x) { return { timestamp: x.timestamp, movement_type: x.movement_type, doc_type: x.doc_type, doc_id: x.doc_id, from_loc: x.from_loc, to_loc: x.to_loc, packages: x.packages, qty: x.qty, unit: x.unit, user_name: x.user_name, note: x.note }; });
      var others = m.rows.filter(function (x) { return x.lot_key === r.lot_key && x.row_id !== r.row_id; }).map(function (x) { return { store_location: x.store_location, department: x.department, qty: x.qty, unit: x.unit, qc_status: x.qc_status }; });
      var mat = m.mats[r.rm_id] || {}, mp = X.T(ctx, 'RM_Supplier_Mapping').all().filter(function (x) { return x.rm_id === r.rm_id && x.supplier_id === r.supplier_id; })[0];
      return { row: r, movements: mv.reverse(), same_lot_elsewhere: others, specification: mp ? mp.specification : '', material_status: mat.status || '' };
    });

    reg('rm.stock.attrs.save', false, function (ctx, user, p) {
      var errs = [], e = function (path, msg) { X.err(errs, path, msg); }, reason = X.reason(p.reason, errs), rmId = S(p.rm_id, 20), batch = S(p.batch_no, 60);
      var mfg = S(p.mfg_date, 10), exp = S(p.expiry_date, 10), ret = S(p.retest_date, 10), loc = S(p.store_location, 80), note = S(p.note, 300);
      [['mfg_date', mfg], ['expiry_date', exp], ['retest_date', ret]].forEach(function (d) { if (d[1] && !U().isDate(d[1])) e(d[0], 'Enter a valid date.'); });
      if (mfg && exp && U().isDate(mfg) && U().isDate(exp) && exp < mfg) e('expiry_date', 'The expiry date cannot be before the manufacturing date.');
      if (ret && mfg && U().isDate(mfg) && U().isDate(ret) && ret < mfg) e('retest_date', 'The retest date cannot be before the manufacturing date.');
      if (!rmId || !batch) e('batch_no', 'Batch is missing.');
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var has = X.ledger(ctx).some(function (r) { return r.rm_id === rmId && U().key(r.batch_no) === U().key(batch); });
        if (!has) throw VGS.Err('NOT_FOUND', 'No stock movement exists for this material and batch.');
        var tbl = X.T(ctx, 'RM_Batch_Attributes'), bk = batchKey(rmId, batch), cur = tbl.all().filter(function (a) { return a.batch_key === bk; })[0], now = ctx.now();
        if (cur) X.optimistic(cur, p.expected_version, 'batch record');
        var next = Object.assign({ created_at: now, created_by: user.name }, cur || {}, { batch_key: bk, rm_id: rmId, batch_no: batch, mfg_date: mfg, expiry_date: exp, retest_date: ret, store_location: loc, note: note, version: cur ? cur.version + 1 : 1, updated_at: now, updated_by: user.name });
        if (!cur) next.attr_id = X.id(ctx, 'BATTR', 'BA', false);
        var ent = []; ['mfg_date', 'expiry_date', 'retest_date', 'store_location', 'note'].forEach(function (f) { var a = cur ? String(cur[f]) : '', b = String(next[f]); if (a !== b) ent.push(X.audit('BATCH_ATTRS', 'Batch', bk, f, a, b, reason)); });
        if (!ent.length) return { changed: 0 };
        tbl.save('attr_id', next); VGS.audit(ctx, user, ent); return { changed: ent.length, version: next.version };
      });
    });

    reg('rm.bom.list', false, function (ctx) {
      var mats = X.mats(ctx), list = X.T(ctx, 'RM_BOM_Standards').all().map(function (s) { var m = mats[s.rm_id] || {}; return Object.assign({}, s, { grade: m.grade || s.rm_id, rm_type: m.rm_type || '' }); });
      return { standards: list, materials: Object.keys(mats).map(function (k) { return { rm_id: k, rm_type: mats[k].rm_type, grade: mats[k].grade, status: mats[k].status }; }), units: VGS.RM.UNITS, attributes: VGS.RM.ATTRIBUTES };
    });

    reg('rm.bom.save', false, function (ctx, user, p) {
      var s = p.standard || {}, errs = [], e = function (path, msg) { X.err(errs, path, msg); }, reason = X.reason(p.reason, errs), R = VGS.RM;
      var rmId = S(s.rm_id, 20), attr = S(s.attribute, 20), val = S(s.attr_value, 60), q = R.num(s.qty_per_cbm), unit = S(s.unit, 20), note = S(s.note, 300), status = s.status === 'Inactive' ? 'Inactive' : 'Active';
      if (!rmId) e('rm_id', 'Select the material.');
      if (R.ATTRIBUTES.indexOf(attr) < 0) e('attribute', 'Select what the standard depends on.');
      if (attr !== 'any' && !val) e('attr_value', 'Enter the ' + (attr === 'color' ? 'colour' : 'resin type') + ' this standard applies to.');
      if (!(q > 0 && q <= 1e6)) e('qty_per_cbm', 'Enter the approved quantity of material per CBM of finished product (more than 0).');
      if (R.UNITS.indexOf(unit) < 0) e('unit', 'Select the unit.');
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var mats = X.mats(ctx), tbl = X.T(ctx, 'RM_BOM_Standards'), all = tbl.all(), cur = s.bom_id ? all.filter(function (x) { return x.bom_id === s.bom_id; })[0] : null, now = ctx.now();
        if (!mats[rmId]) _fieldErr('rm_id', 'This material does not exist.');
        if (s.bom_id && !cur) throw VGS.Err('NOT_FOUND', 'Standard not found.');
        if (cur) X.optimistic(cur, s.expected_version, 'standard');
        var av = attr === 'any' ? '' : val;
        if (status === 'Active' && all.some(function (x) { return x.status === 'Active' && x.rm_id === rmId && x.attribute === attr && U().key(x.attr_value) === U().key(av) && x.unit === unit && (!cur || x.bom_id !== cur.bom_id); })) _fieldErr('qty_per_cbm', 'An active standard for this material, condition and unit already exists. Edit that one.');
        var rec = Object.assign({ created_at: now, created_by: user.name }, cur || {}, { rm_id: rmId, attribute: attr, attr_value: av, qty_per_cbm: q, unit: unit, note: note, status: status, version: cur ? cur.version + 1 : 1, updated_at: now, updated_by: user.name });
        if (!cur) rec.bom_id = X.id(ctx, 'BOM', 'BOM', false);
        var d = mats[rmId].grade + ' · ' + (attr === 'any' ? 'any order' : attr + ' ' + av) + ' · ' + q + ' ' + unit + '/CBM';
        tbl.save('bom_id', rec);
        VGS.audit(ctx, user, [X.audit(cur ? 'BOM_UPDATE' : 'BOM_CREATE', 'BOM', rec.bom_id, 'standard', cur ? cur.qty_per_cbm + ' ' + cur.unit + ' / ' + cur.status : '', d + ' / ' + status, reason)]);
        return { bom_id: rec.bom_id };
      });
    });
  });
})();
