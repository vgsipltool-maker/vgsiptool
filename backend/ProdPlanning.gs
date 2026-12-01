/**
 * VGSIPL Manufacturing ERP: Planning & Schedule.
 *   Order Planning        : every Sales Order, its FG / raw material availability, FG allocation, and the Block / Cutting / Packing / Dispatch planning requests.
 *   Weekly Production Schedule : the Monday-Sunday Resin (block) production calendar: Day / Night shift, Line 1-3, any number of orders per cell.
 *
 * This module only READS the other departments (Sales orders, Finished Goods, Raw Material, Resin production, Cutting, Packing, Dispatch) and never writes to them.
 * Planning and actual production stay separate: an allocation is a plan; what was produced comes from the Daily Resin Report ("executed").
 * Nothing is locked by submission: a submitted weekly plan can be revised at any time, every change is versioned with its reason, and earlier versions stay printable.
 * All rules (executed quantities protected, no duplicate allocations / requests, versioning, conflict detection) are enforced here, never in the browser.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.FG = VGS.FG || {};
VGS.PLN = VGS.PLN || {};

VGS.PLN.SCHEMA = {
  /** A planning request from Order Planning to Block production, Cutting, Packing or Dispatch. lines_json carries the pad lines and quantities. */
  Planning_Requests: ['request_id', 'order_id', 'customer_name', 'dept', 'status', 'lines_json', 'req_pcs', 'req_cbm', 'priority', 'required_date', 'instructions', 'order_revision',
    'order_items_version', 'version', 'client_rid', 'cancel_reason', 'created_at', 'created_by', 'created_by_id', 'updated_at', 'updated_by'],
  /** Finished goods held for an order. A reservation only: physical stock is never deducted. */
  Planning_FG_Alloc: ['fga_id', 'order_id', 'pad_line_id', 'source', 'pool_key', 'pcs', 'cbm', 'stock_state', 'status', 'reason', 'created_at', 'created_by', 'created_by_id', 'released_at', 'released_by', 'version'],
  /** One row per Monday-Sunday week. The plan id never changes; edit_seq moves on every saved change (conflict detection); version counts submitted revisions. */
  Weekly_Plans: ['plan_id', 'dept', 'week_start', 'week_end', 'deadline_date', 'status', 'version', 'edit_seq', 'created_at', 'created_by', 'submitted_at', 'submitted_by', 'submitted_late', 'last_revised_at', 'last_revised_by', 'last_revision_reason'],
  /** One row per allocation (a block production plan for one order, in one cell of the calendar). alloc_id is stable for life, also across moves between weeks. */
  Weekly_Plan_Allocations: ['alloc_id', 'plan_id', 'dept', 'order_id', 'customer_name', 'production_date', 'shift', 'line_no', 'planned_cbm', 'stock_cbm', 'is_stock', 'remarks', 'status', 'moved_from',
    'added_in_version', 'version', 'client_rid', 'cancel_reason', 'created_at', 'created_by', 'created_by_id', 'updated_at', 'updated_by',
    'priority', 'resin_type', 'flute', 'source_type', 'source_ref', 'source_label', 'spec_json', 'pcs', 'waste_cbm', 'vehicle'],
  /** Append-only audit of every change to a submitted plan, to a planning request or to an FG allocation. */
  Planning_Revisions: ['revision_id', 'ref_type', 'plan_id', 'plan_version', 'request_ref', 'order_id', 'alloc_id', 'change_type', 'orig_date', 'new_date', 'orig_shift', 'new_shift', 'orig_line', 'new_line',
    'orig_cbm', 'new_cbm', 'summary', 'reason', 'modified_by', 'modified_by_id', 'modified_at'],
  /** The full plan as it stood at each version, so any earlier version can be shown and printed. */
  Planning_Plan_Versions: ['pv_key', 'plan_id', 'version', 'created_at', 'created_by', 'reason', 'summary', 'snapshot_json']
};
VGS.PLN.NUMERIC = { req_pcs: 1, req_cbm: 1, edit_seq: 1, line_no: 1, planned_cbm: 1, stock_cbm: 1, added_in_version: 1, plan_version: 1, orig_cbm: 1, new_cbm: 1, pcs: 1, waste_cbm: 1, qty: 1, received_qty: 1 };
VGS.PLN.DEPTS = ['Block Production', 'Cutting', 'Packing', 'Dispatch'];
VGS.PLN.SHIFTS = ['Day', 'Night'];
VGS.PLN.LINES = [1, 2, 3];
/** The four weekly plans. rows = the calendar rows (shift and line); unit = what the plan is measured in for protection of produced quantities; code = plan id infix (Resin keeps WP-yyyy-mm-dd). */
VGS.PLN.WDEPTS = ['Resin', 'Cutting', 'Packing', 'Dispatch'];
VGS.PLN.DCFG = {
  Resin: { code: '', shifts: ['Day', 'Night'], lines: [1, 2, 3], unit: 'CBM', title: 'Resin Production', sign: 'Resin In-charge' },
  Cutting: { code: 'CUT-', shifts: ['Day', 'Night'], lines: [1], unit: 'pcs', title: 'Cutting', sign: 'Cutting In-charge' },
  Packing: { code: 'PCK-', shifts: ['Single'], lines: [1], unit: 'pcs', title: 'Packing', sign: 'Packing In-charge' },
  Dispatch: { code: 'DSP-', shifts: ['Single'], lines: [1], unit: 'pcs', title: 'Dispatch', sign: 'Dispatch In-charge' }
};

(function () {
  function install() {
    if (VGS._plnInstalled) return; VGS._plnInstalled = true;
    var k, A = 'Admin', S = 'Sales', ST = 'Stores', P = 'Planning', V = 'Viewer';
    VGS.ADDITIVE_TABS = VGS.ADDITIVE_TABS || {};
    for (k in VGS.PLN.SCHEMA) { VGS.SCHEMA[k] = VGS.PLN.SCHEMA[k]; VGS.ADDITIVE_TABS[k] = 1; }
    for (k in VGS.PLN.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var read = [A, P, V], write = [A, P], acc = {
      'plan.meta': read, 'plan.orders': read, 'plan.order.get': read, 'plan.req.list': read, 'plan.week.get': read, 'plan.week.list': read, 'plan.week.revisions': read, 'plan.day.get': read,
      'plan.fg.allocate': write, 'plan.fg.release': write, 'plan.fg.recon': read, 'plan.fg.reconcile': write, 'plan.req.save': write, 'plan.req.cancel': write, 'plan.req.status': write,
      'plan.alloc.save': write, 'plan.alloc.move': write, 'plan.alloc.cancel': write, 'plan.week.submit': write, 'plan.week.revise': write
    };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, PL = VGS.PLN;
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function U() { return VGS.util; }
  function T(ctx, n) { return X.T(ctx, n); }
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function isInt(n) { return isFinite(n) && Math.floor(n) === n; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function uniq(list) { var o = {}, out = []; list.forEach(function (v) { if (v !== '' && v !== null && v !== undefined && !o[v]) { o[v] = 1; out.push(v); } }); return out; }
  function audit(ctx, user, type, id, list) { VGS.audit(ctx, user, list.map(function (a) { a.module = 'Planning'; a.ref_type = type; a.ref_id = id; return a; })); }
  function cbmOf(l, w, t, n) { return fix((Number(l) * Number(w) * Number(t) * Number(n)) / 1e9); }

  /* ---------------------------------------------------------------- dates (IST calendar days, yyyy-mm-dd) ---------------------------------------------------------------- */
  function addDays(d, n) { var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function dow(d) { return (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; }
  function weekStart(d) { return addDays(d, -dow(d)); }
  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s; }
  function isoWeekNo(d) { var t = new Date(d + 'T00:00:00Z'), dd = (t.getUTCDay() + 6) % 7, thu = new Date(t.getTime() + (3 - dd) * 86400000), y = thu.getUTCFullYear(); return { year: y, week: Math.floor((thu.getTime() - Date.UTC(y, 0, 1)) / 86400000 / 7) + 1 }; }
  function weekDays(ws) { var out = [], i; for (i = 0; i < 7; i++) out.push(addDays(ws, i)); return out; }
  var DAYN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  function planIdOf(ws, dept) { var c = PL.DCFG[dept || 'Resin']; return 'WP-' + (c ? c.code : '') + ws; }
  function deptOf(x) { return (x && x.dept) || 'Resin'; }
  function cfgOf(d) { var c = PL.DCFG[d]; if (!c) throw VGS.Err('VALIDATION', 'Choose the department: Resin, Cutting, Packing or Dispatch.'); return c; }
  function ordLive(st) { return st !== 'Cancelled'; }

  /* ================================================================ READING THE OTHER DEPARTMENTS (never written) ================================================================ */
  /** Sales orders with their current pad lines. */
  function orderModel(ctx) {
    var models = {}, pads = {}, byId = {}, list = [];
    T(ctx, 'Sales_Order_Models').all().forEach(function (m) { models[m.model_line_id] = m; });
    T(ctx, 'Sales_Order_Pads').all().forEach(function (p) { (pads[p.order_id] = pads[p.order_id] || []).push(p); });
    T(ctx, 'Sales_Orders').all().forEach(function (o) {
      var lines = (pads[o.order_id] || []).filter(function (p) { return p.items_version === o.items_version; }).map(function (p) {
        var m = models[p.model_line_id] || {};
        return { pad_line_id: p.pad_line_id, model_name: m.model_name || '', model_seq: m.model_seq || 0, pad_seq: p.pad_seq, resin_type: m.resin_type || '', color: m.color || '', pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm,
          thickness_mm: p.thickness_mm, distributor: (p.distributor_mm === '' || p.distributor_mm === null || p.distributor_mm === undefined) ? '' : p.distributor_mm, ordered_pcs: p.quantity, ordered_cbm: p.cbm > 0 ? fix(p.cbm) : cbmOf(p.length_mm, p.width_mm, p.thickness_mm, p.quantity) };
      }).sort(function (a, b) { return (a.model_seq - b.model_seq) || (a.pad_seq - b.pad_seq); });
      var tp = 0, tc = 0; lines.forEach(function (l) { tp += l.ordered_pcs; tc += l.ordered_cbm; });
      var r = { o: o, lines: lines, total_pcs: tp, total_cbm: fix(tc), party_key: o.customer_id || U().key(o.customer_name) }; byId[o.order_id] = r; list.push(r);
    });
    list.sort(function (a, b) { return cmp(b.o.order_date, a.o.order_date) || cmp(b.o.order_id, a.o.order_id); });
    return { byId: byId, list: list };
  }
  function padKey(c, l, w, t) { return [c, l, w, t].join('|'); }
  /** Finished goods by product pool: party + pad specification, and General Stock + pad specification. Physical pieces, all locations. */
  function fgPools(ctx) {
    var out = { tot: {}, np: {}, pa: {}, info: {} }, F = VGS.FG && VGS.FG._e; if (!F) return out;
    F.buildRows(F.world(ctx)).forEach(function (r) {
      var party = r.party_key === F.GENERAL_KEY ? '__general' : r.party_key, k = party + '|' + padKey(r.component, r.length_mm, r.width_mm, r.thickness_mm);
      out.tot[k] = (out.tot[k] || 0) + r.total_pcs; out.np[k] = (out.np[k] || 0) + r.nonpacked_pcs; out.pa[k] = (out.pa[k] || 0) + r.packed_pcs;
      if (!out.info[k]) out.info[k] = { party_key: party, party_name: party === '__general' ? 'General Stock' : r.party_name, pad_type: r.component, length_mm: r.length_mm, width_mm: r.width_mm, thickness_mm: r.thickness_mm, resin: r.resin || '', flute: r.flute || '', model_name: r.model_name || '' };
    });
    return out;
  }
  /** Resin (block) production actually recorded: per Sales Order and per calendar cell. Only live reports count (Draft, Submitted, Verified). */
  function lineNoOf(name) { var m = /(\d+)\s*$/.exec(String(name || '')); return m ? Number(m[1]) : 0; }
  function actualModel(ctx) {
    var heads = {}, byOrder = {}, cells = {}, stockCells = {};
    T(ctx, 'Resin_Production_Entries').all().forEach(function (e) {
      if (['Draft', 'Submitted', 'Verified'].indexOf(e.status) < 0) return; heads[e.entry_id] = e;
      if (e.purpose === 'Stock') { var sk = [e.production_date, e.shift, lineNoOf(e.production_line)].join('|'); stockCells[sk] = fix((stockCells[sk] || 0) + e.block_cbm); }
    });
    T(ctx, 'Resin_Production_Order_Allocations').all().forEach(function (a) {
      var h = heads[a.entry_id]; if (!h || a.status !== 'Active') return;
      byOrder[a.order_id] = fix((byOrder[a.order_id] || 0) + a.alloc_cbm);
      var k = [a.order_id, h.production_date, h.shift, lineNoOf(h.production_line)].join('|'); cells[k] = fix((cells[k] || 0) + a.alloc_cbm);
    });
    return { byOrder: byOrder, cells: cells, stockCells: stockCells };
  }
  /** Cutting, packing and dispatch progress per order (pieces). */
  function flowModel(ctx, user) {
    var cutBy = {}, heads = {}, flutes = {}, pk = {}, dp = {};
    T(ctx, 'Cutting_Entries').all().forEach(function (h) { if (h.order_id && h.status !== 'Draft') { heads[h.cutting_entry_id] = h; if (h.flute) (flutes[h.order_id] = flutes[h.order_id] || []).push(h.flute); } });
    T(ctx, 'Cutting_Entry_Sizes').all().forEach(function (s) { var h = heads[s.cutting_entry_id]; if (h) cutBy[h.order_id] = (cutBy[h.order_id] || 0) + s.pieces; });
    try { VGS.handlers['pack.orders'].fn(ctx, user, {}).rows.forEach(function (r) { pk[r.order_id] = r; }); } catch (e) { /* packing module not present */ }
    try { VGS.handlers['disp.orders'].fn(ctx, user, {}).rows.forEach(function (r) { dp[r.order_id] = r; }); } catch (e2) { /* dispatch module not present */ }
    return { cut: cutBy, flutes: flutes, pack: pk, disp: dp };
  }
  /** Raw material: total, reserved and available per material and specification. Read only. */
  function rmStock(ctx) {
    var rows = [], by = {}, order = [];
    try { rows = X.stockModel(ctx).rows; } catch (e) { rows = []; }
    rows.forEach(function (r) {
      if (r.usable_company === false) return;
      var k = r.rm_id + '|' + r.unit, m = by[k];
      if (!m) { m = by[k] = { rm_id: r.rm_id, material: r.rm_type, specification: r.grade, unit: r.unit, total: 0, reserved: 0, available: 0, on_floor: 0 }; order.push(k); }
      if (r.loc_code === 'Stores' || r.loc_code === 'Quarantine') { m.total = fix(m.total + r.qty); m.reserved = fix(m.reserved + r.reserved_qty); m.available = fix(m.available + r.available_qty); }
      else m.on_floor = fix(m.on_floor + r.qty);
    });
    return order.map(function (k) { return by[k]; }).sort(function (a, b) { return cmp(String(a.material).toLowerCase(), String(b.material).toLowerCase()) || cmp(String(a.specification).toLowerCase(), String(b.specification).toLowerCase()); });
  }

  /* ================================================================ PLANNING STATE ================================================================ */
  var ACTIVE_REQ = ['Requested', 'Scheduled'];
  function shiftIdx(s) { return s === 'Day' ? 0 : 1; }
  function allocSort(a, b) { return cmp(a.production_date, b.production_date) || (shiftIdx(a.shift) - shiftIdx(b.shift)) || (a.line_no - b.line_no) || cmp(a.created_at, b.created_at) || cmp(a.alloc_id, b.alloc_id); }
  function cellKey(a) { return [a.order_id || '', a.production_date, a.shift, a.line_no].join('|'); }

  /** The whole planning picture in one read. Everything derived (classification, executed, requirement, status) is rebuilt here each time, so it can never be stale. */
  function build(ctx, user) {
    var O = orderModel(ctx), P = fgPools(ctx), act = actualModel(ctx), flow = flowModel(ctx, user), M = { O: O, act: act, flow: flow, pools: P.tot, np: P.np, pa: P.pa, poolInfo: P.info, today: X.today(ctx) };
    /* Planning & Schedule switched off: its tabs are neither read nor written, so the operational figures below stand on Sales / Resin / Cutting / Packing / Dispatch records alone. */
    var on = VGS.planningOn(ctx); M.planning_on = on;
    M.fga = !on ? [] : T(ctx, 'Planning_FG_Alloc').all().filter(function (a) { return a.status === 'Active'; });
    M.reqs = !on ? [] : T(ctx, 'Planning_Requests').all();
    M.allocs = !on ? [] : T(ctx, 'Weekly_Plan_Allocations').all().filter(function (a) { return a.status === 'Active'; }).map(function (a) { if (!a.dept) a.dept = 'Resin'; return a; }).sort(allocSort);
    M.rallocs = M.allocs.filter(function (a) { return a.dept === 'Resin'; });
    M.plans = {}; if (on) T(ctx, 'Weekly_Plans').all().forEach(function (p) { M.plans[p.plan_id] = p; });
    var reserved = {}; M.fga.forEach(function (a) { reserved[a.pool_key] = (reserved[a.pool_key] || 0) + a.pcs; }); M.reserved = reserved; fgStates(M);
    var fgBy = {}; M.fga.forEach(function (a) { fgBy[a.pad_line_id] = (fgBy[a.pad_line_id] || 0) + a.pcs; }); M.fgBy = fgBy;
    classify(M);
    M.fl = PL.FL && on ? PL.FL.model(ctx, M) : { act: {}, ho: [] };
    M.stats = {}; O.list.forEach(function (r) { M.stats[r.o.order_id] = orderStats(M, r); });
    return M;
  }
  /** The stock state (Packed / Unpacked) each finished-goods reservation holds. A recorded state is used as it is. A reservation made before states were recorded (blank) is NEVER
   *  assumed to be Unpacked: it takes a state only when the finished-goods ledger proves it (the pool holds stock of one state only and enough of it); otherwise it is flagged
   *  "Needs reconciliation" and held back from BOTH states, so nothing can be over-planned while it is unresolved. Nothing is written here; plan.fg.reconcile writes. */
  function fgStates(M) {
    var st = {}, resS = {}, blank = {}, unver = {}, flagged = [], derived = [];
    M.fga.forEach(function (a) {
      if (a.stock_state === 'Packed' || a.stock_state === 'Unpacked') { st[a.fga_id] = { state: a.stock_state, basis: 'Recorded when reserved', recorded: true }; var k = a.pool_key + '|' + a.stock_state; resS[k] = (resS[k] || 0) + a.pcs; }
      else (blank[a.pool_key] = blank[a.pool_key] || []).push(a);
    });
    Object.keys(blank).forEach(function (key) {
      var rows = blank[key], sum = rows.reduce(function (n, a) { return n + a.pcs; }, 0), np = M.np[key] || 0, pa = M.pa[key] || 0, state = '', why;
      if (pa === 0 && np > 0 && np - (resS[key + '|Unpacked'] || 0) >= sum) { state = 'Unpacked'; why = 'Derived from the finished-goods ledger: this pool holds only unpacked stock (' + np + ' pcs).'; }
      else if (np === 0 && pa > 0 && pa - (resS[key + '|Packed'] || 0) >= sum) { state = 'Packed'; why = 'Derived from the finished-goods ledger: this pool holds only packed stock (' + pa + ' pcs).'; }
      else why = (np > 0 && pa > 0) ? 'The pool holds both packed (' + pa + ') and unpacked (' + np + ') stock, so the state of this earlier reservation cannot be derived.' : 'The pool does not hold enough stock to verify the state of this earlier reservation (packed ' + pa + ', unpacked ' + np + ').';
      rows.forEach(function (a) {
        st[a.fga_id] = { state: state, basis: why, recorded: false, derived: !!state };
        if (state) { var k = key + '|' + state; resS[k] = (resS[k] || 0) + a.pcs; derived.push(a.fga_id); } else { unver[key] = (unver[key] || 0) + a.pcs; flagged.push(a.fga_id); }
      });
    });
    M.fgS = st; M.reservedS = resS; M.unver = unver; M.fgFlagged = flagged; M.fgDerived = derived;
  }
  function fgSt(M, a) { var x = M.fgS[a.fga_id]; return x ? x.state : ''; }
  function poolKeys(r, l) { return { party: r.party_key + '|' + padKey(l.pad_type, l.length_mm, l.width_mm, l.thickness_mm), general: '__general|' + padKey(l.pad_type, l.length_mm, l.width_mm, l.thickness_mm) }; }
  function poolAvail(M, key) { return Math.max(0, (M.pools[key] || 0) - (M.reserved[key] || 0)); }
  /** Pieces of one state (Packed / Unpacked) in a pool that no order has reserved. */
  function poolAvailS(M, key, state, exceptOrder) { var have = state === 'Packed' ? (M.pa[key] || 0) : (M.np[key] || 0), res = (M.reservedS[key + '|' + state] || 0) + (M.unver[key] || 0); if (exceptOrder) M.fga.forEach(function (a) { if (a.order_id === exceptOrder && a.pool_key === key) { if (fgSt(M, a) === state) res -= a.pcs; else if (!fgSt(M, a)) res -= a.pcs; } }); return Math.max(0, have - res); }

  /** Per order: requirement, FG allocation, planned, executed, balances. */
  function orderStats(M, r) {
    var o = r.o, live = ordLive(o.status), fgPcs = 0, fgCbm = 0, i;
    r.lines.forEach(function (l) { var p = M.fgBy[l.pad_line_id] || 0; fgPcs += p; fgCbm += cbmOf(l.length_mm, l.width_mm, l.thickness_mm, p); });
    fgCbm = fix(fgCbm);
    var requirement = live ? Math.max(0, fix(r.total_cbm - fgCbm)) : 0, produced = fix(M.act.byOrder[o.order_id] || 0);
    var plannedAll = 0, against = 0, executedAll = 0;
    M.rallocs.forEach(function (a) { if (a.order_id === o.order_id) { plannedAll = fix(plannedAll + a.planned_cbm); against = fix(against + a._against); executedAll = fix(executedAll + a._executed); } });
    var cut = M.flow.cut[o.order_id] || 0, pkr = M.flow.pack[o.order_id], dpr = M.flow.disp[o.order_id];
    // pieces to be produced (ordered less FG held for the order)
    var needPcs = Math.max(0, r.total_pcs - fgPcs);
    var st = {
      order_cbm: r.total_cbm, order_pcs: r.total_pcs, fg_alloc_pcs: fgPcs, fg_alloc_cbm: fgCbm, requirement_cbm: requirement, produced_cbm: produced, planned_cbm: plannedAll, planned_against_cbm: against, executed_cbm: executedAll,
      balance_cbm: Math.max(0, fix(requirement - produced)), unplanned_cbm: Math.max(0, fix(requirement - Math.max(against, produced))),
      cut_pcs: cut, need_pcs: needPcs, packed_pcs: pkr ? pkr.packed_pcs : 0, dispatched_pcs: dpr ? dpr.dispatched_pcs : 0, live: live
    };
    st.dept = deptStatuses(M, r, st);
    // available FG for the order: each pool is consumed once across the order's lines
    var left = {}, availPcs = 0, availCbm = 0;
    r.lines.forEach(function (l) {
      var k = poolKeys(r, l), want = Math.max(0, l.ordered_pcs - (M.fgBy[l.pad_line_id] || 0));
      [k.party, k.general].forEach(function (pk) { if (left[pk] === undefined) left[pk] = poolAvail(M, pk); var t = Math.min(want, left[pk]); want -= t; left[pk] -= t; availPcs += t; availCbm += cbmOf(l.length_mm, l.width_mm, l.thickness_mm, t); });
    });
    st.fg_available_pcs = availPcs; st.fg_available_cbm = fix(availCbm);
    // the same, split into packed and unpacked pieces (packed first: it can go straight to Dispatch)
    var lf = {}, pkP = 0, pkC = 0, upP = 0, upC = 0;
    r.lines.forEach(function (l) {
      var k = poolKeys(r, l), want = Math.max(0, l.ordered_pcs - (M.fgBy[l.pad_line_id] || 0));
      ['Packed', 'Unpacked'].forEach(function (state) {
        [k.party, k.general].forEach(function (pk) {
          var lk = pk + '|' + state; if (lf[lk] === undefined) lf[lk] = poolAvailS(M, pk, state);
          var t = Math.min(want, lf[lk]); want -= t; lf[lk] -= t; if (state === 'Packed') { pkP += t; pkC += cbmOf(l.length_mm, l.width_mm, l.thickness_mm, t); } else { upP += t; upC += cbmOf(l.length_mm, l.width_mm, l.thickness_mm, t); }
        });
      });
    });
    st.packed_available_pcs = pkP; st.packed_available_cbm = fix(pkC); st.unpacked_available_pcs = upP; st.unpacked_available_cbm = fix(upC);
    st.flutes = uniq(M.flow.flutes[o.order_id] || []);
    return st;
  }
  var ORDER_RANK = { Pending: 0, Requested: 1, Scheduled: 2, 'In Progress': 3, Completed: 4 };
  function upgrade(cur, next) { return ORDER_RANK[next] > ORDER_RANK[cur] ? next : cur; }
  function deptStatuses(M, r, st) {
    var o = r.o, out = {}, reqsOf = M.reqs.filter(function (q) { return q.order_id === o.order_id; });
    PL.DEPTS.forEach(function (d) {
      var s = 'Pending', note = '', done = 0, total = 0, unit = 'pcs', req = null;
      reqsOf.forEach(function (q) { if (q.dept === d && ACTIVE_REQ.indexOf(q.status) >= 0) req = q; });
      if (req) s = upgrade(s, req.status);
      if (d === 'Block Production') {
        unit = 'CBM'; total = st.requirement_cbm; done = st.produced_cbm;
        if (st.planned_cbm - st.executed_cbm > 1e-9 || M.rallocs.some(function (a) { return a.order_id === o.order_id; })) s = upgrade(s, 'Scheduled');
        if (total === 0 && st.live) note = 'Not needed: covered by finished goods stock';
        else if (done > 0) s = upgrade(s, done >= total ? 'Completed' : 'In Progress');
      } else if (d === 'Cutting') {
        total = st.need_pcs; done = st.cut_pcs; if (total === 0 && st.live) note = 'Not needed: covered by finished goods stock'; else if (done > 0) s = upgrade(s, done >= total ? 'Completed' : 'In Progress');
      } else if (d === 'Packing') {
        total = st.order_pcs; done = st.packed_pcs; if (done > 0) s = upgrade(s, done >= total ? 'Completed' : 'In Progress');
      } else {
        total = st.order_pcs; done = st.dispatched_pcs; if (done > 0) s = upgrade(s, done >= total ? 'Completed' : 'In Progress');
      }
      if (!st.live) { s = 'Pending'; note = 'Sales Order cancelled'; }
      out[d] = { dept: d, status: s, done: done, total: total, unit: unit, note: note, request_id: req ? req.request_id : '' };
    });
    return out;
  }
  function overallStatus(st) {
    if (!st.live) return 'Cancelled';
    var v = PL.DEPTS.map(function (d) { return st.dept[d].status; });
    if (st.dept['Dispatch'].status === 'Completed') return 'Completed';
    if (v.indexOf('In Progress') >= 0 || v.indexOf('Completed') >= 0) return 'In Progress';
    if (v.indexOf('Scheduled') >= 0) return 'Scheduled';
    if (v.indexOf('Requested') >= 0) return 'Requested';
    return 'Pending';
  }

  /** Splits every active allocation into "against the order" and "extra for stock", and works out how much of it has already been produced. */
  function classify(M) {
    var byOrder = {}, req = {}, cells = {};
    M.rallocs.forEach(function (a) { if (a.order_id) (byOrder[a.order_id] = byOrder[a.order_id] || []).push(a); (cells[cellKey(a)] = cells[cellKey(a)] || []).push(a); });
    M.O.list.forEach(function (r) {
      var fgc = 0; r.lines.forEach(function (l) { fgc += cbmOf(l.length_mm, l.width_mm, l.thickness_mm, M.fgBy[l.pad_line_id] || 0); });
      req[r.o.order_id] = ordLive(r.o.status) ? Math.max(0, fix(r.total_cbm - fgc)) : 0;
    });
    M.allocs.forEach(function (a) { a._against = 0; a._stock = a.planned_cbm; a._executed = 0; });
    Object.keys(byOrder).forEach(function (oid) {
      var left = req[oid] === undefined ? 0 : req[oid];
      byOrder[oid].sort(allocSort).forEach(function (a) {
        var manual = Math.min(a.stock_cbm || 0, a.planned_cbm), want = fix(a.planned_cbm - manual), t = Math.min(want, left);
        a._against = fix(t); left = fix(left - t); a._stock = fix(a.planned_cbm - a._against);
      });
    });
    Object.keys(cells).forEach(function (k) {
      var list = cells[k].sort(function (x, y) { return cmp(x.created_at, y.created_at) || cmp(x.alloc_id, y.alloc_id); }), a0 = list[0], tot = a0.order_id ? (M.act.cells[k] || 0) : (M.act.stockCells[[a0.production_date, a0.shift, a0.line_no].join('|')] || 0);
      list.forEach(function (a) { var t = Math.min(a.planned_cbm, tot); a._executed = fix(t); tot = fix(tot - t); });
    });
    M.rallocs.forEach(function (a) { a._remaining = fix(a.planned_cbm - a._executed); });
    M.cellExec = {}; Object.keys(cells).forEach(function (k) { var e = 0; cells[k].forEach(function (a) { e = fix(e + a._executed); }); M.cellExec[k] = { executed: e, actual: cells[k][0].order_id ? (M.act.cells[k] || 0) : (M.act.stockCells[[cells[k][0].production_date, cells[k][0].shift, cells[k][0].line_no].join('|')] || 0) }; });
  }

  /* ================================================================ WEEKLY TOTALS ================================================================ */
  /** Cell, row, shift-per-day, day and week totals for one department's calendar. `val` picks the quantity of an allocation. */
  function totalsOf(days, allocs, val, dept) {
    var cfg = cfgOf(dept || 'Resin'), t = { cells: {}, rows: {}, shift_day: {}, shift: {}, day: {}, week: 0 };
    cfg.shifts.forEach(function (s) { cfg.lines.forEach(function (l) { t.rows[s + '|' + l] = 0; days.forEach(function (d) { t.cells[s + '|' + l + '|' + d] = 0; }); }); t.shift[s] = 0; days.forEach(function (d) { t.shift_day[s + '|' + d] = 0; }); });
    days.forEach(function (d) { t.day[d] = 0; });
    allocs.forEach(function (a) {
      var v = val(a), ck = a.shift + '|' + a.line_no + '|' + a.production_date; if (t.cells[ck] === undefined) return;
      t.cells[ck] = fix(t.cells[ck] + v); t.rows[a.shift + '|' + a.line_no] = fix(t.rows[a.shift + '|' + a.line_no] + v); t.shift_day[a.shift + '|' + a.production_date] = fix(t.shift_day[a.shift + '|' + a.production_date] + v);
      t.shift[a.shift] = fix(t.shift[a.shift] + v); t.day[a.production_date] = fix(t.day[a.production_date] + v); t.week = fix(t.week + v);
    });
    return t;
  }

  /* ================================================================ WEEK / PLAN VIEWS ================================================================ */
  function planStatus(plan, ws, today) {
    var deadline = addDays(ws, -3);
    if (plan && plan.status === 'Submitted') return plan.version > 1 ? 'Revised' : 'Submitted';
    return today > deadline ? 'Overdue' : 'Pending';
  }
  function parseJ(j, dflt) { try { var v = JSON.parse(j || ''); return v === null || v === undefined ? dflt : v; } catch (e) { return dflt; } }
  function allocView(M, a) {
    var r = a.order_id ? M.O.byId[a.order_id] : null, d = deptOf(a), spec = parseJ(a.spec_json, null), fv = PL.FL ? PL.FL.viewExtra(M, a) : {};
    return Object.assign({ alloc_id: a.alloc_id, plan_id: a.plan_id, dept: d, order_id: a.order_id, customer_name: a.customer_name, production_date: a.production_date, shift: a.shift, line_no: a.line_no, planned_cbm: a.planned_cbm, pcs: a.pcs || 0,
      against_order_cbm: a._against, stock_cbm: a._stock, executed_cbm: a._executed, remaining_cbm: a._remaining, executed_pcs: a._exec_pcs || 0, is_stock: a.is_stock === 'Yes', remarks: a.remarks, moved_from: a.moved_from, added_in_version: a.added_in_version,
      version: a.version, order_cancelled: !!(r && !ordLive(r.o.status)), priority: a.priority || (r ? r.o.priority : ''), resin_type: a.resin_type || '', flute: a.flute || '', source_type: a.source_type || '', source_ref: a.source_ref || '', source_label: a.source_label || '',
      spec: spec, waste_cbm: a.waste_cbm || 0, vehicle: a.vehicle || '' }, fv);
  }
  function orderOptions(M) {
    return M.O.list.filter(function (r) { return ordLive(r.o.status); }).map(function (r) {
      var st = M.stats[r.o.order_id]; return { order_id: r.o.order_id, customer_name: r.o.customer_name, priority: r.o.priority, order_cbm: st.order_cbm, requirement_cbm: st.requirement_cbm, planned_cbm: st.planned_against_cbm, produced_cbm: st.produced_cbm, unplanned_cbm: st.unplanned_cbm };
    }).sort(function (a, b) { return (b.unplanned_cbm > 0) - (a.unplanned_cbm > 0) || cmp(a.order_id, b.order_id); });
  }
  function versionList(ctx, planId) {
    return T(ctx, 'Planning_Plan_Versions').all().filter(function (v) { return v.plan_id === planId; }).sort(function (a, b) { return a.version - b.version; }).map(function (v) { return { version: v.version, at: v.created_at, by: v.created_by, reason: v.reason, summary: v.summary }; });
  }
  function revisionList(ctx, planId) {
    return T(ctx, 'Planning_Revisions').all().filter(function (v) { return v.ref_type === 'Weekly Plan' && v.plan_id === planId; }).sort(function (a, b) { return (b.plan_version - a.plan_version) || cmp(b.modified_at, a.modified_at) || cmp(b.revision_id, a.revision_id); });
  }
  /** Compact copy of every active allocation, kept with each version so any earlier version can be shown and printed. */
  function snapshotOf(allocsActive) {
    return JSON.stringify(allocsActive.map(function (a) { return [a.alloc_id, a.order_id, a.customer_name, a.production_date, a.shift, a.line_no, a.planned_cbm, a.is_stock === 'Yes' ? 1 : 0, a.remarks, a.stock_cbm || 0,
      a.pcs || 0, a.source_type || '', a.source_label || '', a.spec_json || '', a.priority || '', a.resin_type || '', a.flute || '', a.waste_cbm || 0, a.vehicle || '']; }));
  }
  function fromSnapshot(json, planId, dept) {
    var arr = parseJ(json, []);
    return arr.map(function (r) { return { alloc_id: r[0], plan_id: planId, dept: dept, order_id: r[1], customer_name: r[2], production_date: r[3], shift: r[4], line_no: r[5], planned_cbm: r[6], is_stock: r[7] ? 'Yes' : '', remarks: r[8], stock_cbm: r[9] || 0,
      pcs: r[10] || 0, source_type: r[11] || '', source_label: r[12] || '', spec_json: r[13] || '', priority: r[14] || '', resin_type: r[15] || '', flute: r[16] || '', waste_cbm: r[17] || 0, vehicle: r[18] || '' }; });
  }

  function weekView(ctx, user, dept, ws, ver) {
    var cfg = cfgOf(dept), M = build(ctx, user), days = weekDays(ws), id = planIdOf(ws, dept), plan = M.plans[id] || null, today = M.today, wk = isoWeekNo(ws);
    var status = planStatus(plan, ws, today), latest = plan ? plan.version : 0, viewing = ver ? Number(ver) : latest, hist = !!(ver && plan && viewing !== latest), items, tot;
    if (hist) {
      var pv = T(ctx, 'Planning_Plan_Versions').all().filter(function (v) { return v.plan_id === id && v.version === viewing; })[0];
      if (!pv) throw VGS.Err('NOT_FOUND', 'That version of the plan was not found.');
      items = fromSnapshot(pv.snapshot_json, id, dept).map(function (a) { var v = allocView(M, Object.assign({ status: 'Active' }, a)); v.against_order_cbm = null; v.stock_cbm = null; v.executed_cbm = null; v.remaining_cbm = null; v.executed_pcs = null; v.version = 0; v.order_cancelled = false; v.source_status = ''; v.source_note = ''; return v; });
    } else items = M.allocs.filter(function (a) { return a.plan_id === id; }).map(function (a) { return allocView(M, a); });
    tot = totalsOf(days, items, function (a) { return a.planned_cbm; }, dept);
    var totPcs = totalsOf(days, items, function (a) { return a.pcs || 0; }, dept);
    var vers = plan ? versionList(ctx, id) : [], src = (!hist && PL.FL) ? PL.FL.sources(M, dept, {}) : [];
    return { dept: dept, dept_title: cfg.title, unit: cfg.unit, sign: cfg.sign, shifts: cfg.shifts, lines: cfg.lines, today: today, week_start: ws, week_end: addDays(ws, 6), week_no: wk.week, week_year: wk.year, days: days, day_names: DAYN, plan_id: id, exists: !!plan, status: status, submitted: !!(plan && plan.status === 'Submitted'),
      version: latest, viewing_version: viewing, is_latest: !hist, edit_seq: plan ? plan.edit_seq : 0, deadline_date: addDays(ws, -3), submitted_at: plan ? plan.submitted_at : '', submitted_by: plan ? plan.submitted_by : '', submitted_late: !!(plan && plan.submitted_late === 'Yes'),
      last_revised_at: plan ? (plan.last_revised_at || plan.submitted_at) : '', last_revised_by: plan ? (plan.last_revised_by || plan.submitted_by) : '', last_revision_reason: plan ? plan.last_revision_reason : '', created_by: plan ? plan.created_by : '',
      allocations: items, totals: tot, totals_pcs: totPcs, orders: hist || dept !== 'Resin' ? [] : orderOptions(M), versions: vers, revisions: plan ? revisionList(ctx, id) : [], executed_total: fix(items.reduce(function (s, a) { return s + (a.executed_cbm || 0); }, 0)),
      against_order_total: fix(items.reduce(function (s, a) { return s + (a.against_order_cbm || 0); }, 0)), stock_total: fix(items.reduce(function (s, a) { return s + (a.stock_cbm || 0); }, 0)),
      eligible_sources: src.filter(function (x) { return x.available > 1e-9; }).length, shortfalls: items.filter(function (a) { return a.source_status && a.source_status !== 'OK'; }).length };
  }

  /* ================================================================ WEEKLY PLAN CHANGES (one engine for add / edit / move / cancel / revise, for all four departments) ================================================================ */
  function Session(ctx, user) {
    this.ctx = ctx; this.user = user; this.now = ctx.now(); this.today = X.today(ctx);
    this.M = build(ctx, user); this.plans = {}; this.allocs = T(ctx, 'Weekly_Plan_Allocations').all(); this.byId = {};
    var s = this; this.allocs.forEach(function (a) { if (!a.dept) a.dept = 'Resin'; s.byId[a.alloc_id] = a; });
    this.dirty = {}; this.created = []; this.touched = {}; this.changes = []; this.newPlans = {};
  }
  Session.prototype.plan = function (ws, dept) {
    var id = planIdOf(ws, dept), p = this.plans[id];
    if (!p) {
      p = this.M.plans[id] ? Object.assign({}, this.M.plans[id]) : null;
      if (!p) { p = { plan_id: id, dept: dept, week_start: ws, week_end: addDays(ws, 6), deadline_date: addDays(ws, -3), status: 'Draft', version: 0, edit_seq: 0, created_at: this.now, created_by: this.user.name, submitted_at: '', submitted_by: '', submitted_late: '', last_revised_at: '', last_revised_by: '', last_revision_reason: '' }; this.newPlans[id] = true; }
      p.dept = dept; this.plans[id] = p;
    }
    return p;
  };
  Session.prototype.touch = function (ws, dept) { this.touched[planIdOf(ws, dept)] = { ws: ws, dept: dept }; this.plan(ws, dept); };
  Session.prototype.activeIn = function (planId) { return this.allocs.filter(function (a) { return a.plan_id === planId && a.status === 'Active'; }); };
  function place(a) { return { date: a.production_date, shift: a.shift, line: a.line_no, cbm: a.planned_cbm, pcs: a.pcs || 0 }; }
  function placeText(a) { var d = deptOf(a), c = PL.DCFG[d]; return a.production_date + ' ' + (c.shifts.length > 1 ? a.shift + (c.lines.length > 1 ? ' Line ' + a.line_no : '') : (d === 'Resin' ? a.shift : 'Single shift')); }
  function qtyText(a) { return deptOf(a) === 'Resin' || deptOf(a) === 'Cutting' && !(a.pcs > 0) ? a.planned_cbm + ' CBM' : (a.pcs || 0) + ' pcs (' + a.planned_cbm + ' CBM)'; }
  function newAllocId(ctx) { return X.id(ctx, 'WPA', 'WPA', true); }
  Session.prototype.record = function (a, type, before, after, text) {
    this.changes.push({ plan_id: a.plan_id, dept: deptOf(a), week_start: weekStart(a.production_date), alloc_id: a.alloc_id, order_id: a.order_id, type: type, before: before, after: after, text: text });
  };

  /** Validates the common fields of a placement. */
  function checkPlace(s, errs, pth, dept, date, shift, line, needFuture) {
    var e = function (p, m) { X.err(errs, pth + p, m); }, c = cfgOf(dept);
    if (!isDate(date)) e('production_date', 'Enter the ' + (dept === 'Resin' ? 'production' : dept === 'Cutting' ? 'cutting' : dept === 'Packing' ? 'packing' : 'dispatch') + ' date.'); else if (needFuture && date < s.today) e('production_date', 'Choose today or a later date. Work that was due earlier and has not been done must be moved forward.');
    if (c.shifts.indexOf(shift) < 0) e('shift', c.shifts.length > 1 ? 'Choose Day or Night shift.' : 'This department works a single shift.');
    if (c.lines.indexOf(Number(line)) < 0) e('line_no', c.lines.length > 1 ? 'Choose Line 1, 2 or 3.' : 'Invalid line.');
  }
  function orderFor(s, id, errs, pth, forGrowth) {
    var r = s.M.O.byId[id]; if (!id) { X.err(errs, pth + 'order_id', 'Choose the Sales Order.'); return null; }
    if (!r) { X.err(errs, pth + 'order_id', 'This Sales Order was not found.'); return null; }
    if (!ordLive(r.o.status) && forGrowth) { X.err(errs, pth + 'order_id', 'This Sales Order is cancelled. Production cannot be planned against it.'); return null; }
    return r;
  }
  function blankNum(v) { return v === null || v === undefined || String(v).trim() === ''; }
  function dupKey(a) { return [deptOf(a), a.order_id || '', a.production_date, a.shift, a.line_no, a.source_ref || ''].join('|'); }

  /** The department-specific fields of an allocation (order, quantity, source, sizes). cur = the allocation being edited, if any. Returns null when `errs` was filled. */
  function fieldsFor(s, dept, op, cur, errs, pth) {
    var f = {};
    if (dept === 'Resin') {
      var stockOnly = op.is_stock !== undefined ? (op.is_stock === true || op.is_stock === 'Yes' || op.is_stock === 'true') : (cur ? cur.is_stock === 'Yes' : false), oid = cur ? cur.order_id : (stockOnly ? '' : S(op.order_id, 40)), r = null;
      var cbm = op.planned_cbm !== undefined ? num(op.planned_cbm) : (cur ? cur.planned_cbm : NaN), manual = op.stock_cbm !== undefined ? (blankNum(op.stock_cbm) ? 0 : num(op.stock_cbm)) : (cur ? (cur.stock_cbm || 0) : 0);
      if (!cur) r = stockOnly ? null : orderFor(s, oid, errs, pth, true); else r = oid ? s.M.O.byId[oid] : null;
      if (!(cbm > 0) || cbm > 100000) X.err(errs, pth + 'planned_cbm', 'Enter the planned CBM (more than 0).' + (cur ? ' To remove the allocation use Remove.' : ''));
      if (!(manual >= 0) || (cbm > 0 && manual > cbm + 1e-9)) X.err(errs, pth + 'stock_cbm', 'Extra for stock cannot be more than the planned CBM.');
      if (cur && cur.order_id && cbm > cur.planned_cbm && !ordLive(r ? r.o.status : 'Cancelled')) X.err(errs, pth + 'planned_cbm', 'This Sales Order is cancelled. The planned CBM cannot be increased.');
      var flute = op.flute !== undefined ? S(op.flute, 20) : (cur ? cur.flute : ''), rt = op.resin_type !== undefined ? S(op.resin_type, 40) : (cur ? cur.resin_type : (r && r.lines[0] ? r.lines[0].resin_type : ''));
      f = { order_id: oid, customer_name: cur ? cur.customer_name : (stockOnly ? 'Stock' : (r ? r.o.customer_name : '')), planned_cbm: fix(cbm), stock_cbm: fix(manual), is_stock: stockOnly ? 'Yes' : '', pcs: 0, spec_json: '', source_type: '', source_ref: '', source_label: stockOnly ? 'Stock production' : 'Customer order', resin_type: rt, flute: flute, waste_cbm: 0, vehicle: '',
        priority: op.priority !== undefined ? S(op.priority, 20) : (cur ? cur.priority : (r ? r.o.priority : '')) };
    } else {
      f = PL.FL.fields(s, dept, op, cur, errs, pth); if (!f) return null;
      f.stock_cbm = 0; f.is_stock = '';
    }
    if (errs.length) return null;
    f.remarks = op.remarks !== undefined ? S(op.remarks, 300) : (cur ? cur.remarks : '');
    if (op.priority !== undefined) f.priority = S(op.priority, 20);
    return f;
  }

  /** op: {op:'add'|'edit'|'move'|'cancel', dept, ...}. Applies one change to the in-memory session. */
  Session.prototype.apply = function (op, i) {
    var s = this, errs = [], pth = (i === undefined ? '' : 'ops[' + i + '].'), kind = S(op.op, 10), a, before, f;
    function bad() { throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs); }
    if (kind === 'add') {
      var dept = S(op.dept, 12) || 'Resin'; cfgOf(dept);
      var date = S(op.production_date, 10), shift = S(op.shift, 10) || (PL.DCFG[dept].shifts.length === 1 ? PL.DCFG[dept].shifts[0] : ''), line = blankNum(op.line_no) ? (PL.DCFG[dept].lines.length === 1 ? PL.DCFG[dept].lines[0] : NaN) : Number(op.line_no);
      checkPlace(s, errs, pth, dept, date, shift, line, true); f = fieldsFor(s, dept, op, null, errs, pth); if (errs.length || !f) bad();
      var rid = S(op.client_rid, 80), ex = rid ? s.allocs.filter(function (x) { return x.client_rid === rid; })[0] : null; if (ex) { return { alloc_id: ex.alloc_id, replay: true }; }
      var ws = weekStart(date), probe = Object.assign({ dept: dept, production_date: date, shift: shift, line_no: line }, f), dk = dupKey(probe);
      var dup = s.allocs.filter(function (x) { return x.status === 'Active' && dupKey(x) === dk; })[0];
      if (dup) { X.err(errs, pth + (dept === 'Resin' ? 'order_id' : 'source_ref'), (f.is_stock === 'Yes' ? 'Stock production' : 'This ' + (dept === 'Resin' ? 'order' : 'order and source')) + ' is already planned in that cell (' + dup.alloc_id + '). Edit that allocation to change its quantity.'); bad(); }
      s.touch(ws, dept); var p = s.plan(ws, dept);
      a = Object.assign({ alloc_id: newAllocId(s.ctx), plan_id: p.plan_id, dept: dept, production_date: date, shift: shift, line_no: line, status: 'Active', moved_from: '', added_in_version: p.status === 'Submitted' ? p.version + 1 : 0, version: 1, client_rid: rid, cancel_reason: '',
        created_at: s.now, created_by: s.user.name, created_by_id: s.user.user_id, updated_at: s.now, updated_by: s.user.name }, f);
      s.allocs.push(a); s.byId[a.alloc_id] = a; s.created.push(a);
      s.record(a, p.status === 'Submitted' ? 'Urgent' : 'Added', null, place(a), (a.is_stock === 'Yes' ? 'Stock production' : a.customer_name + (a.order_id ? ' · ' + a.order_id : '')) + ' added: ' + qtyText(a) + ' on ' + placeText(a));
      return { alloc_id: a.alloc_id };
    }
    a = s.byId[S(op.alloc_id, 40)]; if (!a || a.status !== 'Active') throw VGS.Err('NOT_FOUND', 'That allocation was not found or has been cancelled. Reload the plan.');
    if (op.expected_version !== undefined && op.expected_version !== null && Number(op.expected_version) !== a.version) throw VGS.Err('CONFLICT', 'This allocation was changed by someone else while you were editing. Reload the plan and try again.');
    var dpt = deptOf(a); before = place(a); var oldWs = weekStart(a.production_date); s.touch(oldWs, dpt);
    if (kind === 'edit') {
      var nd = op.production_date !== undefined ? S(op.production_date, 10) : a.production_date, ns = op.shift !== undefined ? S(op.shift, 10) : a.shift, nl = op.line_no !== undefined ? Number(op.line_no) : a.line_no, moved = (nd !== a.production_date || ns !== a.shift || nl !== a.line_no);
      checkPlace(s, errs, pth, dpt, nd, ns, nl, moved); f = fieldsFor(s, dpt, op, a, errs, pth); if (errs.length || !f) bad();
      var probe2 = Object.assign({}, a, f, { production_date: nd, shift: ns, line_no: nl }), dupk = dupKey(probe2), d2 = s.allocs.filter(function (x) { return x.status === 'Active' && x !== a && dupKey(x) === dupk; })[0];
      if (d2) { X.err(errs, pth + 'production_date', 'This order and source is already planned in that cell (' + d2.alloc_id + '). Edit that allocation, or move only part of the quantity.'); bad(); }
      var newWs = weekStart(nd), np = s.plan(newWs, dpt); s.touch(newWs, dpt);
      var bq = dpt === 'Resin' ? a.planned_cbm : (a.pcs || 0), nq = dpt === 'Resin' ? f.planned_cbm : (f.pcs || 0), changedOther = (f.source_ref !== (a.source_ref || '')) || (f.spec_json !== (a.spec_json || '')) || (f.order_id !== a.order_id) || (f.waste_cbm !== (a.waste_cbm || 0));
      var type = moved ? 'Moved' : (nq > bq ? 'Increased' : nq < bq ? 'Decreased' : 'Edited');
      Object.keys(f).forEach(function (k) { a[k] = f[k]; });
      a.production_date = nd; a.shift = ns; a.line_no = nl; a.plan_id = np.plan_id; a.version += 1; a.updated_at = s.now; a.updated_by = s.user.name; s.dirty[a.alloc_id] = a;
      var txt = moved ? 'Moved ' + (before.date + ' ' + before.shift + (PL.DCFG[dpt].lines.length > 1 ? ' Line ' + before.line : '')) + ' → ' + placeText(a) + (nq !== bq ? '; ' + (dpt === 'Resin' ? 'CBM ' : 'pcs ') + bq + ' → ' + nq : '') : type === 'Edited' ? (changedOther ? 'Source / sizes edited' : 'Remarks / details edited') : (dpt === 'Resin' ? 'Planned CBM ' : 'Planned pcs ') + bq + ' → ' + nq + ' on ' + placeText(a);
      s.changes.push({ plan_id: planIdOf(oldWs, dpt), dept: dpt, week_start: oldWs, alloc_id: a.alloc_id, order_id: a.order_id, type: type, before: before, after: place(a), text: (a.customer_name + ': ') + txt });
      if (newWs !== oldWs) s.changes.push({ plan_id: np.plan_id, dept: dpt, week_start: newWs, alloc_id: a.alloc_id, order_id: a.order_id, type: 'Added', before: null, after: place(a), text: a.customer_name + ': moved in from week of ' + oldWs + ', ' + qtyText(a) + ' on ' + placeText(a), inbound: true });
      return { alloc_id: a.alloc_id };
    }
    if (kind === 'cancel') {
      a.status = 'Cancelled'; a.cancel_reason = S(op.reason, 300); a.version += 1; a.updated_at = s.now; a.updated_by = s.user.name; s.dirty[a.alloc_id] = a;
      s.changes.push({ plan_id: a.plan_id, dept: dpt, week_start: oldWs, alloc_id: a.alloc_id, order_id: a.order_id, type: 'Cancelled', before: Object.assign({}, before), after: null, text: a.customer_name + ': ' + qtyText(a) + ' on ' + (before.date + ' ' + before.shift + (PL.DCFG[dpt].lines.length > 1 ? ' Line ' + before.line : '')) + ' cancelled' });
      return { alloc_id: a.alloc_id };
    }
    if (kind === 'move') {
      var cfg = PL.DCFG[dpt], td = S(op.to_date, 10), ts = S(op.to_shift, 10) || (cfg.shifts.length === 1 ? cfg.shifts[0] : ''), tl = blankNum(op.to_line_no) ? (cfg.lines.length === 1 ? cfg.lines[0] : NaN) : Number(op.to_line_no), resin = dpt === 'Resin';
      var mc = resin ? (blankNum(op.cbm) ? null : num(op.cbm)) : (blankNum(op.pcs) ? null : num(op.pcs)), total = resin ? a.planned_cbm : (a.pcs || 0);
      checkPlace(s, errs, pth, dpt, td, ts, tl, true); if (mc !== null && !(mc > 0)) X.err(errs, pth + (resin ? 'cbm' : 'pcs'), 'Enter the ' + (resin ? 'CBM' : 'pieces') + ' to move (more than 0).'); if (mc !== null && !resin && !isInt(mc)) X.err(errs, pth + 'pcs', 'Enter whole pieces.');
      if (td === a.production_date && ts === a.shift && tl === a.line_no) X.err(errs, pth + 'production_date', 'This is the cell the allocation is already in. Choose a different date' + (cfg.shifts.length > 1 ? ', shift or line' : '') + '.');
      if (errs.length) bad();
      var fullMove = (mc === null) || mc >= total - 1e-9;
      if (fullMove) { return s.apply({ op: 'edit', alloc_id: a.alloc_id, production_date: td, shift: ts, line_no: tl }, i); }
      if (dpt === 'Cutting') { X.err(errs, pth + 'pcs', 'A cutting allocation with several sizes moves as a whole. To split it across days, reduce its sizes here and add the other sizes on the new day.'); bad(); }
      // part of it moves: the rest stays where it is
      var tws = weekStart(td), tp = s.plan(tws, dpt); s.touch(tws, dpt);
      var share = resin ? 1 : mc / (a.pcs || 1), mvC = resin ? fix(mc) : fix(a.planned_cbm * share), mvP = resin ? 0 : mc, probe3 = Object.assign({}, a, { production_date: td, shift: ts, line_no: tl }), mk = dupKey(probe3);
      var dest = s.allocs.filter(function (x) { return x.status === 'Active' && dupKey(x) === mk; })[0], keepStock = Math.min(a.stock_cbm || 0, mvC);
      a.planned_cbm = fix(a.planned_cbm - mvC); a.pcs = resin ? 0 : (a.pcs || 0) - mvP; a.stock_cbm = Math.min(a.stock_cbm || 0, a.planned_cbm); a.version += 1; a.updated_at = s.now; a.updated_by = s.user.name; s.dirty[a.alloc_id] = a;
      var mvText = resin ? mvC + ' CBM' : mvP + ' pcs';
      s.changes.push({ plan_id: planIdOf(oldWs, dpt), dept: dpt, week_start: oldWs, alloc_id: a.alloc_id, order_id: a.order_id, type: 'Decreased', before: before, after: place(a), text: a.customer_name + ': ' + mvText + ' moved out of ' + (before.date + ' ' + before.shift + (cfg.lines.length > 1 ? ' Line ' + before.line : '')) + ' to ' + td + ' ' + ts + (cfg.lines.length > 1 ? ' Line ' + tl : '') });
      if (dest) { var bd = place(dest); dest.planned_cbm = fix(dest.planned_cbm + mvC); dest.pcs = (dest.pcs || 0) + mvP; dest.stock_cbm = fix((dest.stock_cbm || 0) + keepStock); dest.version += 1; dest.updated_at = s.now; dest.updated_by = s.user.name; s.dirty[dest.alloc_id] = dest; s.changes.push({ plan_id: dest.plan_id, dept: dpt, week_start: tws, alloc_id: dest.alloc_id, order_id: dest.order_id, type: 'Increased', before: bd, after: place(dest), text: dest.customer_name + ': ' + mvText + ' moved in to ' + placeText(dest) }); return { alloc_id: dest.alloc_id }; }
      var na = Object.assign({}, a, { alloc_id: newAllocId(s.ctx), plan_id: tp.plan_id, production_date: td, shift: ts, line_no: tl, planned_cbm: mvC, pcs: mvP, stock_cbm: fix(keepStock), status: 'Active', moved_from: a.alloc_id, added_in_version: tp.status === 'Submitted' ? tp.version + 1 : 0, version: 1, client_rid: '', cancel_reason: '',
        created_at: s.now, created_by: s.user.name, created_by_id: s.user.user_id, updated_at: s.now, updated_by: s.user.name });
      if (!resin && a.spec_json) { na.spec_json = a.spec_json; }
      s.allocs.push(na); s.byId[na.alloc_id] = na; s.created.push(na); s.changes.push({ plan_id: tp.plan_id, dept: dpt, week_start: tws, alloc_id: na.alloc_id, order_id: na.order_id, type: 'Moved', before: null, after: place(na), text: na.customer_name + ': ' + mvText + ' moved in from ' + (before.date + ' ' + before.shift) + ' to ' + placeText(na), inbound: true });
      return { alloc_id: na.alloc_id };
    }
    throw VGS.Err('VALIDATION', 'Unknown plan change.');
  };

  function protKey(a) { return deptOf(a) === 'Resin' ? cellKey(a) : deptOf(a) + '|' + (a.order_id || '') + '|' + a.production_date; }
  function protQty(a) { return deptOf(a) === 'Resin' ? a.planned_cbm : (a.pcs || 0); }

  /** After all changes: the produced quantity of every touched cell must still be covered, then everything is written. */
  Session.prototype.commit = function (reason, expected, label) {
    var s = this, ctx = s.ctx, user = s.user, errs = [], ids = Object.keys(s.touched), tPlans = T(ctx, 'Weekly_Plans'), tA = T(ctx, 'Weekly_Plan_Allocations'), tR = T(ctx, 'Planning_Revisions'), tV = T(ctx, 'Planning_Plan_Versions');
    // executed quantities protected: planned total of a cell (Resin) or of an order's day (Cutting, Packing, Dispatch) may never drop below what was produced
    var before = {}, after = {};
    s.M.allocs.forEach(function (a) { var k = protKey(a); before[k] = fix((before[k] || 0) + protQty(a)); });
    s.allocs.forEach(function (a) { if (a.status === 'Active') { var k = protKey(a); after[k] = fix((after[k] || 0) + protQty(a)); } });
    Object.keys(before).forEach(function (k) {
      var resin = ['Cutting|', 'Packing|', 'Dispatch|'].every(function (pf) { return k.indexOf(pf) !== 0; }), ex = resin ? (s.M.cellExec[k] ? s.M.cellExec[k].actual : 0) : ((s.M.fl.floor || {})[k] || 0), aft = after[k] || 0, need = Math.min(ex, before[k]);
      if (ex > 0 && aft + 1e-9 < need) {
        var p = k.split('|');
        if (resin) errs.push({ path: 'planned_cbm', message: ex + ' CBM has already been produced for ' + (p[0] || 'stock') + ' on ' + p[1] + ' ' + p[2] + ' Line ' + p[3] + '. Planned CBM there cannot go below the produced quantity; only the remaining ' + fix(Math.max(0, before[k] - ex)) + ' CBM can be moved, reduced or cancelled.' });
        else errs.push({ path: 'pcs', message: ex + ' pcs of ' + (p[1] || 'stock') + ' have already been ' + (p[0] === 'Cutting' ? 'cut or handed over' : p[0] === 'Packing' ? 'packed or handed over' : 'dispatched') + ' on ' + p[2] + '. The plan for that day cannot go below the executed quantity; only the remaining ' + fix(Math.max(0, before[k] - ex)) + ' pcs can be moved, reduced or cancelled.' });
      }
    });
    if (errs.length) throw VGS.Err('VALIDATION', 'Executed work is protected.', errs);
    // concurrency and reasons
    ids.forEach(function (id) {
      var p = s.plans[id], cur = s.M.plans[id], seq = cur ? cur.edit_seq : 0;
      if (expected && expected[id] !== undefined && expected[id] !== null && Number(expected[id]) !== seq) throw VGS.Err('CONFLICT', 'This weekly plan was changed by someone else while you were editing. Reload the plan and try again.');
      if (p.status === 'Submitted' && S(reason, 500).length < 3) errs.push({ path: 'reason', message: 'Enter the reason for this change (at least 3 characters). A submitted plan keeps a reason for every revision.' });
    });
    if (errs.length) throw VGS.Err('VALIDATION', 'A reason is required.', errs);
    var now = s.now, why = S(reason, 500);
    s.created.forEach(function (a) { tA.insert([a]); });
    Object.keys(s.dirty).forEach(function (id) { if (s.created.indexOf(s.dirty[id]) < 0) tA.save('alloc_id', s.dirty[id]); });
    var out = { plans: [] };
    ids.forEach(function (id) {
      var p = s.plans[id], mine = s.changes.filter(function (c) { return c.plan_id === id; }); if (!mine.length) { return; }
      p.edit_seq += 1;
      if (p.status === 'Submitted') {
        p.version += 1; p.last_revised_at = now; p.last_revised_by = user.name; p.last_revision_reason = why;
        mine.forEach(function (c) {
          tR.insert([{ revision_id: X.id(ctx, 'PRV', 'PRV', true), ref_type: 'Weekly Plan', plan_id: id, plan_version: p.version, request_ref: '', order_id: c.order_id, alloc_id: c.alloc_id, change_type: c.type === 'Urgent' ? 'Urgent order added' : c.type,
            orig_date: c.before ? c.before.date : '', new_date: c.after ? c.after.date : '', orig_shift: c.before ? c.before.shift : '', new_shift: c.after ? c.after.shift : '', orig_line: c.before ? String(c.before.line) : '', new_line: c.after ? String(c.after.line) : '',
            orig_cbm: c.before ? c.before.cbm : 0, new_cbm: c.after ? c.after.cbm : 0, summary: c.text, reason: why, modified_by: user.name, modified_by_id: user.user_id, modified_at: now }]);
        });
        var act = s.allocs.filter(function (a) { return a.plan_id === id && a.status === 'Active'; }).sort(allocSort), summary = mine.map(function (c) { return c.text; }).join(' | ');
        tV.insert([{ pv_key: id + '|V' + p.version, plan_id: id, version: p.version, created_at: now, created_by: user.name, reason: why, summary: summary.length > 900 ? summary.slice(0, 897) + '…' : summary, snapshot_json: capSnapshot(snapshotOf(act)) }]);
      }
      if (s.newPlans[id]) { tPlans.insert([p]); delete s.newPlans[id]; } else tPlans.save('plan_id', p);
      audit(ctx, user, 'WeeklyPlan', id, mine.map(function (c) { return { action: p.status === 'Submitted' ? 'PLAN_REVISE' : 'PLAN_EDIT', field: (c.dept || 'Resin') + ' ' + c.type, from: c.before ? c.before.date + ' ' + c.before.shift + ' L' + c.before.line + ' ' + c.before.cbm : '', to: c.after ? c.after.date + ' ' + c.after.shift + ' L' + c.after.line + ' ' + c.after.cbm : '', reason: why || label || '' }; }));
      out.plans.push({ plan_id: id, version: p.version, edit_seq: p.edit_seq, status: p.status });
    });
    return out;
  };
  function capSnapshot(js) { if (js.length > 48000) throw VGS.Err('VALIDATION', 'This weekly plan has too many allocations to keep a version of. Combine or remove some allocations.'); return js; }
  function expectOf(p, dept) { var o = {}; if (p.expected_edit_seq !== undefined && p.expected_edit_seq !== null && p.week_start) o[planIdOf(S(p.week_start, 10), dept)] = p.expected_edit_seq; return o; }
  function wkOf(p) { var d = S(p.week_start, 10) || S(p.production_date, 10); return isDate(d) ? weekStart(d) : ''; }

  /* ================================================================ ORDER PLANNING VIEWS ================================================================ */
  function orderRow(M, r) {
    var o = r.o, st = M.stats[o.order_id], flags = [];
    M.reqs.forEach(function (q) { if (q.order_id === o.order_id && ACTIVE_REQ.indexOf(q.status) >= 0 && (q.order_revision !== o.revision || q.order_items_version !== o.items_version)) { if (flags.indexOf('Order changed after planning') < 0) flags.push('Order changed after planning'); } });
    if (!st.live) flags.push('Sales Order cancelled');
    return { order_id: o.order_id, customer_name: o.customer_name, order_date: o.order_date, priority: o.priority, expected_delivery_date: o.expected_delivery_date, order_status: o.status, total_qty: st.order_pcs, total_cbm: st.order_cbm, fg_available_pcs: st.fg_available_pcs,
      fg_available_cbm: st.fg_available_cbm, packed_available_pcs: st.packed_available_pcs, packed_available_cbm: st.packed_available_cbm, unpacked_available_pcs: st.unpacked_available_pcs, unpacked_available_cbm: st.unpacked_available_cbm, fg_allocated_cbm: st.fg_alloc_cbm, net_requirement_cbm: Math.max(0, fix(st.requirement_cbm - st.fg_available_cbm)), requirement_cbm: st.requirement_cbm, production_balance_cbm: st.balance_cbm, planned_cbm: st.planned_against_cbm, unplanned_cbm: st.unplanned_cbm, produced_cbm: st.produced_cbm,
      planning_status: overallStatus(st), dept: PL.DEPTS.map(function (d) { return { dept: d, status: st.dept[d].status }; }), flags: flags };
  }
  /** Finished goods that could cover the open orders shown, counting every piece once: a pool shared by two orders is not added twice (Urgent and earlier orders draw first). */
  var PRI_RANK = { Urgent: 0, High: 1, Normal: 2 };
  function fgCoverage(M, only) {
    var left = {}, total = 0, list = M.O.list.filter(function (r) { return ordLive(r.o.status) && (!only || only[r.o.order_id]); }).sort(function (a, b) {
      return ((PRI_RANK[a.o.priority] === undefined ? 3 : PRI_RANK[a.o.priority]) - (PRI_RANK[b.o.priority] === undefined ? 3 : PRI_RANK[b.o.priority])) || cmp(a.o.order_date, b.o.order_date) || cmp(a.o.order_id, b.o.order_id); });
    list.forEach(function (r) {
      r.lines.forEach(function (l) {
        var k = poolKeys(r, l), want = Math.max(0, l.ordered_pcs - (M.fgBy[l.pad_line_id] || 0));
        [k.party, k.general].forEach(function (pk) { if (left[pk] === undefined) left[pk] = poolAvail(M, pk); var t = Math.min(want, left[pk]); want -= t; left[pk] -= t; total += cbmOf(l.length_mm, l.width_mm, l.thickness_mm, t); });
      });
    });
    return fix(total);
  }
  function requestView(q, M) {
    var lines = []; try { lines = JSON.parse(q.lines_json || '[]'); } catch (e) { lines = []; }
    var r = M.O.byId[q.order_id], st = M.stats[q.order_id], d = st ? st.dept[q.dept] : null, eff = q.status;
    if (ACTIVE_REQ.indexOf(q.status) >= 0 && d && (d.status === 'In Progress' || d.status === 'Completed')) eff = d.status;
    return { request_id: q.request_id, order_id: q.order_id, customer_name: q.customer_name, dept: q.dept, stored_status: q.status, status: eff, lines: lines, req_pcs: q.req_pcs, req_cbm: q.req_cbm, priority: q.priority, required_date: q.required_date, instructions: q.instructions, version: q.version,
      created_at: q.created_at, created_by: q.created_by, updated_at: q.updated_at, updated_by: q.updated_by, cancel_reason: q.cancel_reason, order_changed: !!(r && ACTIVE_REQ.indexOf(q.status) >= 0 && (q.order_revision !== r.o.revision || q.order_items_version !== r.o.items_version)), active: ACTIVE_REQ.indexOf(q.status) >= 0 };
  }
  function lineViews(M, r) {
    return r.lines.map(function (l) {
      var k = poolKeys(r, l), party = M.pools[k.party] || 0, gen = M.pools[k.general] || 0, held = M.fgBy[l.pad_line_id] || 0, hp = 0, hu = 0, hv = 0;
      M.fga.forEach(function (a) { if (a.pad_line_id === l.pad_line_id) { var q = fgSt(M, a); if (q === 'Packed') hp += a.pcs; else if (q === 'Unpacked') hu += a.pcs; else hv += a.pcs; } });
      var pa = poolAvail(M, k.party), ga = poolAvail(M, k.general), cb = function (n) { return cbmOf(l.length_mm, l.width_mm, l.thickness_mm, n); };
      var phPk = (M.pa[k.party] || 0) + (M.pa[k.general] || 0), phUp = (M.np[k.party] || 0) + (M.np[k.general] || 0), avPk = poolAvailS(M, k.party, 'Packed') + poolAvailS(M, k.general, 'Packed'), avUp = poolAvailS(M, k.party, 'Unpacked') + poolAvailS(M, k.general, 'Unpacked');
      return { pad_line_id: l.pad_line_id, model_name: l.model_name, resin_type: l.resin_type, color: l.color, pad_type: l.pad_type, length_mm: l.length_mm, width_mm: l.width_mm, thickness_mm: l.thickness_mm, distributor: l.distributor, flute: '',
        ordered_pcs: l.ordered_pcs, ordered_cbm: l.ordered_cbm, physical_pcs: party + gen, physical_cbm: cb(party + gen), party_physical_pcs: party, general_physical_pcs: gen,
        reserved_pcs: (M.reserved[k.party] || 0) + (M.reserved[k.general] || 0), available_pcs: pa + ga, available_cbm: cb(pa + ga), party_available_pcs: pa, general_available_pcs: ga,
        physical_packed_pcs: phPk, physical_unpacked_pcs: phUp, available_packed_pcs: avPk, available_unpacked_pcs: avUp, available_packed_cbm: cb(avPk), available_unpacked_cbm: cb(avUp),
        allocated_pcs: held, allocated_cbm: cb(held), allocated_unverified_pcs: hv, allocated_packed_pcs: hp, allocated_unpacked_pcs: hu, allocated_packed_cbm: cb(hp), allocated_unpacked_cbm: cb(hu), remaining_pcs: Math.max(0, l.ordered_pcs - held), remaining_cbm: cb(Math.max(0, l.ordered_pcs - held)) };
    });
  }
  /** What can be planned for an order RIGHT NOW, per department, from exact-specification stock and from confirmed department output.
   *  Each piece is counted once: packed stock is taken first, unpacked stock second, and only the rest is new production (no double allocation).
   *  Stock is matched on the exact pad specification only (lineViews / poolKeys). Planning never moves stock. Quantities are pieces; CBM is derived per line. */
  function decide(M, r, st, lines) {
    var live = st.live, perLine = [], tot = { ordered: 0, packed_stock: 0, unpacked_stock: 0, allocated: 0, allocated_packed: 0, allocated_unpacked: 0, remaining: 0, shortage: 0, usable_packed: 0, usable_unpacked: 0, remaining_cbm: 0, shortage_cbm: 0 };
    lines.forEach(function (l) {
      var rem = l.remaining_pcs, useP = Math.min(l.available_packed_pcs, rem), useU = Math.min(l.available_unpacked_pcs, rem - useP), short = Math.max(0, rem - useP - useU), cb = function (n) { return cbmOf(l.length_mm, l.width_mm, l.thickness_mm, n); };
      perLine.push({ pad_line_id: l.pad_line_id, ordered: l.ordered_pcs, held_packed: l.allocated_packed_pcs, held_unpacked: l.allocated_unpacked_pcs, held_unverified: l.allocated_unverified_pcs, use_packed: useP, use_unpacked: useU, shortage: short, per_pc_cbm: l.ordered_pcs > 0 ? l.ordered_cbm / l.ordered_pcs : cb(1) });
      tot.ordered += l.ordered_pcs; tot.packed_stock += l.available_packed_pcs; tot.unpacked_stock += l.available_unpacked_pcs; tot.allocated += l.allocated_pcs; tot.allocated_packed += l.allocated_packed_pcs; tot.allocated_unpacked += l.allocated_unpacked_pcs;
      tot.remaining += rem; tot.usable_packed += useP; tot.usable_unpacked += useU; tot.shortage += short; tot.remaining_cbm = fix(tot.remaining_cbm + cb(rem)); tot.shortage_cbm = fix(tot.shortage_cbm + cb(short));
    });
    // Confirmed department output is ALREADY in the stock figures: cut pieces enter unpacked stock when the Cutting report is saved, and packed pieces enter packed stock when the Packing report is saved.
    // So packing is offered what is physically unpacked for this order and dispatch what is physically packed; adding the reports on top would count each piece twice.
    function ready(x, held, use, phys) { return Math.min(held + use, phys); }
    var readyU = 0, readyP = 0; lines.forEach(function (l, i) { var x = perLine[i]; x.ready_u = ready(x, x.held_unpacked, x.use_unpacked, l.physical_unpacked_pcs); x.ready_p = ready(x, x.held_packed, x.use_packed, l.physical_packed_pcs); readyU += x.ready_u; readyP += x.ready_p; });
    var share = st.requirement_cbm > 0 ? Math.min(1, st.produced_cbm / st.requirement_cbm) : 0;
    var cutElig = live ? Math.max(0, Math.min(tot.shortage, Math.round(st.need_pcs * share) - st.cut_pcs)) : 0, blockElig = live && st.requirement_cbm - st.produced_cbm > 1e-9 ? Math.max(0, tot.shortage - cutElig) : 0;
    var packElig = live ? readyU : 0, dispElig = live ? Math.max(0, Math.min(tot.ordered - st.dispatched_pcs, readyP)) : 0;
    // greedy split of a quantity over the lines, bounded by each line's capacity, in line order
    function split(total, cap) { var left = total, out = {}; perLine.forEach(function (x) { var c = Math.max(0, Math.min(left, cap(x))); out[x.pad_line_id] = c; left -= c; }); return out; }
    var cLine = split(cutElig, function (x) { return x.shortage; });
    var bLine = split(blockElig, function (x) { return x.shortage - cLine[x.pad_line_id]; });
    var pLine = split(packElig, function (x) { return x.ready_u; });
    var dLine = split(dispElig, function (x) { return x.ready_p; });
    var per = { 'Block Production': bLine, Cutting: cLine, Packing: pLine, Dispatch: dLine }, qty = { 'Block Production': blockElig, Cutting: cutElig, Packing: packElig, Dispatch: dispElig };
    var why = {
      'Block Production': blockElig > 0 ? (tot.packed_stock + tot.unpacked_stock + tot.allocated === 0 ? 'No matching finished goods: the whole remaining quantity must be produced.' : 'Finished goods of this exact specification do not cover the order: the shortage must be produced.') : 'No shortage to produce.',
      Cutting: cutElig > 0 ? 'Block production output recorded for this order can be cut.' : (blockElig > 0 ? 'Waiting for block production output.' : 'No production to cut.'),
      Packing: packElig > 0 ? (tot.allocated_unpacked + tot.usable_unpacked > 0 ? 'Matching unpacked pieces (stock and confirmed cutting output) are ready to pack.' : 'Unpacked pieces are ready to pack.') : 'No unpacked pieces are ready to pack.',
      Dispatch: dispElig > 0 ? 'Matching packed pieces (stock and confirmed packing output) are ready to dispatch.' : 'No packed pieces are ready to dispatch.' };
    var cbOf = function (d) { var c = 0; perLine.forEach(function (x) { c += (per[d][x.pad_line_id] || 0) * x.per_pc_cbm; }); return fix(c); };
    var actions = PL.DEPTS.map(function (d) {
      var active = M.reqs.filter(function (q) { return q.order_id === r.o.order_id && q.dept === d && ACTIVE_REQ.indexOf(q.status) >= 0; })[0];
      return { dept: d, eligible_pcs: qty[d], eligible_cbm: cbOf(d), by_line: per[d], reason: why[d], request_id: active ? active.request_id : '', show: live && (qty[d] > 0 || !!active), done: st.dept[d].status === 'Completed' };
    });
    return { summary: { ordered_pcs: tot.ordered, packed_stock_pcs: tot.packed_stock, unpacked_stock_pcs: tot.unpacked_stock, allocated_pcs: tot.allocated, allocated_packed_pcs: tot.allocated_packed, allocated_unpacked_pcs: tot.allocated_unpacked, remaining_pcs: tot.remaining, remaining_cbm: tot.remaining_cbm,
      production_pcs: tot.shortage, production_cbm: tot.shortage_cbm, usable_packed_pcs: tot.usable_packed, usable_unpacked_pcs: tot.usable_unpacked, cut_pcs: st.cut_pcs, packed_out_pcs: st.packed_pcs, dispatched_pcs: st.dispatched_pcs }, actions: actions, lines: perLine.map(function (x) { return { pad_line_id: x.pad_line_id, use_packed: x.use_packed, use_unpacked: x.use_unpacked, shortage: x.shortage }; }) };
  }
  function revisionRows(ctx, filter) { return T(ctx, 'Planning_Revisions').all().filter(filter).sort(function (a, b) { return cmp(b.modified_at, a.modified_at) || cmp(b.revision_id, a.revision_id); }); }
  function revRow(ctx, user, type, planId, requestRef, orderId, change, summary, reason, o) {
    T(ctx, 'Planning_Revisions').insert([Object.assign({ revision_id: X.id(ctx, 'PRV', 'PRV', true), ref_type: type, plan_id: planId || '', plan_version: 0, request_ref: requestRef || '', order_id: orderId || '', alloc_id: '', change_type: change, orig_date: '', new_date: '', orig_shift: '', new_shift: '', orig_line: '', new_line: '',
      orig_cbm: 0, new_cbm: 0, summary: summary, reason: reason || '', modified_by: user.name, modified_by_id: user.user_id, modified_at: ctx.now() }, o || {})]);
  }

  /** Upgrades planning tabs that were created by an earlier version (missing header columns, missing Material_Handovers tab). Additive only: see SheetsRepo.addMissing.
   *  Runs once per execution before any planning action and is remembered for 10 minutes, so a refresh never re-triggers it and a healthy sheet costs nothing. */
  PL.ensure = function (ctx) {
    if (ctx._plnSchemaOk || !VGS.planningOn(ctx)) return; var names = Object.keys(VGS.ADDITIVE_TABS || {}), sig = 'pln.schema.' + names.map(function (n) { return n + VGS.SCHEMA[n].length; }).join(',');
    try { if (ctx.kv.get(sig) === '1') { ctx._plnSchemaOk = true; return; } } catch (e) { /* no cache: just check */ }
    var gaps = ctx.repo.schemaGaps(names);
    if (gaps.length) {
      ctx.lock.run(function () {
        var done = ctx.repo.addMissing(names);
        if (done.length) VGS.audit(ctx, null, done.map(function (g) { return { module: 'Planning', ref_type: 'Schema', ref_id: g.tab, action: 'SCHEMA_UPGRADE', field: g.missing_tab ? 'tab created' : 'columns added', from: '', to: g.columns.join(', '), reason: 'Additive upgrade of a planning tab from an earlier version; no data changed' }; }));
      });
    }
    try { ctx.kv.put(sig, '1', 600); } catch (e) { /* ignore */ } ctx._plnSchemaOk = true;
  };

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg0) {
    var reg = function (name, flag, fn) { return reg0(name, flag, function (ctx, user, p) { PL.ensure(ctx); return fn(ctx, user, p); }); };
    reg('plan.meta', false, function (ctx, user) {
      var today = X.today(ctx);
      return { today: today, depts: PL.DEPTS, wdepts: PL.WDEPTS, dcfg: PL.DCFG, shifts: PL.SHIFTS, lines: PL.LINES, week_start: weekStart(today), can_edit: user.role === 'Admin' || user.role === 'Planning', role: user.role, priorities: VGS.CONST && VGS.CONST.PRIORITIES ? VGS.CONST.PRIORITIES : [] };
    });

    /* ---------------- Order Planning register ---------------- */
    reg('plan.orders', false, function (ctx, user, p) {
      var M = build(ctx, user), q = U().key(S(p.q, 60)), status = S(p.status, 20), pri = S(p.priority, 20), from = S(p.start, 10), to = S(p.end, 10), rows = [];
      M.O.list.forEach(function (r) {
        var o = r.o; if (q && U().key(o.order_id + ' ' + o.customer_name + ' ' + o.model_names).indexOf(q) < 0) return; if (pri && o.priority !== pri) return; if (from && o.order_date < from) return; if (to && o.order_date > to) return;
        var row = orderRow(M, r); if (status && row.planning_status !== status) return; rows.push(row);
      });
      var k = { orders: rows.length, order_cbm: 0, fg_allocated_cbm: 0, fg_available_cbm: 0, net_requirement_cbm: 0, planned_cbm: 0 }, shown = {};
      rows.forEach(function (r) { shown[r.order_id] = 1; if (r.planning_status !== 'Cancelled') { k.order_cbm = fix(k.order_cbm + r.total_cbm); k.fg_allocated_cbm = fix(k.fg_allocated_cbm + r.fg_allocated_cbm); k.planned_cbm = fix(k.planned_cbm + r.planned_cbm); } });
      k.fg_available_cbm = fgCoverage(M, shown);
      k.net_requirement_cbm = Math.max(0, fix(k.order_cbm - k.fg_allocated_cbm - k.fg_available_cbm));
      return { rows: rows, kpi: k, fg_recon: { open: (M.fgFlagged || []).length, derived: (M.fgDerived || []).length }, today: M.today, priorities: uniq(M.O.list.map(function (r) { return r.o.priority; })).sort() };
    });

    reg('plan.order.get', false, function (ctx, user, p) {
      var M = build(ctx, user), id = S(p.order_id, 40), r = M.O.byId[id]; if (!r) throw VGS.Err('NOT_FOUND', 'This Sales Order was not found.');
      var o = r.o, st = M.stats[id], lines = lineViews(M, r), fl = st.flutes.join(', ');
      lines.forEach(function (l) { l.flute = fl; });
      var reqs = M.reqs.filter(function (q) { return q.order_id === id; }).sort(function (a, b) { return cmp(b.created_at, a.created_at); }).map(function (q) { return requestView(q, M); });
      var allocs = M.allocs.filter(function (a) { return a.order_id === id; }).map(function (a) { return allocView(M, a); });
      var hist = revisionRows(ctx, function (v) { return v.order_id === id; }).slice(0, 60);
      return { order: Object.assign(orderRow(M, r), { customer_po: o.customer_po, order_source: o.order_source, committed_dispatch_date: o.committed_dispatch_date, delivery_address: o.delivery_address, packing_instructions: o.packing_instructions, remarks: o.remarks, revision: o.revision, items_version: o.items_version, flute: fl }),
        lines: lines, decision: decide(M, r, st, lines), stats: { order_cbm: st.order_cbm, order_pcs: st.order_pcs, fg_alloc_pcs: st.fg_alloc_pcs, fg_alloc_cbm: st.fg_alloc_cbm, requirement_cbm: st.requirement_cbm, produced_cbm: st.produced_cbm, planned_cbm: st.planned_against_cbm, unplanned_cbm: st.unplanned_cbm, balance_cbm: st.balance_cbm,
          cut_pcs: st.cut_pcs, packed_pcs: st.packed_pcs, dispatched_pcs: st.dispatched_pcs, need_pcs: st.need_pcs }, dept: PL.DEPTS.map(function (d) { return st.dept[d]; }), requests: reqs, allocations: allocs, history: hist, rm: rmStock(ctx), today: M.today };
    });

    /** Sales-side view of how far each order has actually got, read from the same linked records Planning uses (no manual statuses, no estimates).
     *  One order (order_id) or all of them. Delivery is not recorded anywhere in the ERP, so it is reported as untracked rather than guessed. */
    reg('orders.fulfilment', false, function (ctx, user, p) {
      var M = build(ctx, user), only = S(p.order_id, 40), out = {};
      M.O.list.forEach(function (r) {
        var o = r.o, st = M.stats[o.order_id]; if (only && o.order_id !== only) return;
        var reqs = M.reqs.filter(function (q) { return q.order_id === o.order_id && ACTIVE_REQ.indexOf(q.status) >= 0; }).length;
        out[o.order_id] = { order_id: o.order_id, live: !!st.live, planning_status: overallStatus(st), ordered_pcs: st.order_pcs, ordered_cbm: st.order_cbm, fg_alloc_pcs: st.fg_alloc_pcs, fg_alloc_cbm: st.fg_alloc_cbm,
          requirement_cbm: st.requirement_cbm, planned_cbm: st.planned_against_cbm, produced_cbm: st.produced_cbm, cut_pcs: st.cut_pcs, need_pcs: st.need_pcs, packed_pcs: st.packed_pcs, dispatched_pcs: st.dispatched_pcs,
          dispatched_cbm: st.order_pcs > 0 ? fix(st.order_cbm * Math.min(1, st.dispatched_pcs / st.order_pcs)) : 0, remaining_pcs: Math.max(0, st.order_pcs - st.dispatched_pcs),
          planned: M.planning_on && (reqs > 0 || st.fg_alloc_pcs > 0 || st.planned_cbm > 0), dept: PL.DEPTS.map(function (d) { var x = st.dept[d]; return { dept: d, status: x.status, done: x.done, total: x.total, unit: x.unit, note: x.note }; }) };
      });
      return { orders: out };
    });

    /* ---------------- FG reservation (never deducts physical stock) ---------------- */
    reg('plan.fg.allocate', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var M = build(ctx, user), id = S(p.order_id, 40), r = M.O.byId[id], errs = [], now = ctx.now(), t = T(ctx, 'Planning_FG_Alloc'), made = [];
        if (!r) throw VGS.Err('NOT_FOUND', 'This Sales Order was not found.'); if (!ordLive(r.o.status)) throw VGS.Err('CONFLICT', 'This Sales Order is cancelled.');
        var avail = {}; function left(k, state) { var lk = k + '|' + state; if (avail[lk] === undefined) avail[lk] = poolAvailS(M, k, state); return avail[lk]; }
        var wanted = []; // [{line, source, state, pcs}]
        if (p.auto) {
          var want0 = {}; r.lines.forEach(function (l) { want0[l.pad_line_id] = Math.max(0, l.ordered_pcs - (M.fgBy[l.pad_line_id] || 0)); });
          ['Packed', 'Unpacked'].forEach(function (state) { r.lines.forEach(function (l) { var k = poolKeys(r, l); [['Party', k.party], ['General', k.general]].forEach(function (src) { var q = Math.min(want0[l.pad_line_id], left(src[1], state)); if (q > 0) { wanted.push({ line: l, source: src[0], key: src[1], state: state, pcs: q }); avail[src[1] + '|' + state] -= q; want0[l.pad_line_id] -= q; } }); }); });
          if (!wanted.length) throw VGS.Err('VALIDATION', 'There is no available finished goods stock for this order\'s pad specifications.');
        } else {
          var l0 = r.lines.filter(function (l) { return l.pad_line_id === S(p.pad_line_id, 60); })[0], src0 = S(p.source, 10), pcs = num(p.pcs), state0 = S(p.state, 10) || 'Unpacked';
          if (!l0) errs.push({ path: 'pad_line_id', message: 'Choose the order line.' }); if (['Party', 'General'].indexOf(src0) < 0) errs.push({ path: 'source', message: 'Choose Customer stock or General Stock.' });
          if (['Packed', 'Unpacked'].indexOf(state0) < 0) errs.push({ path: 'state', message: 'Choose Packed or Unpacked stock.' });
          if (!isInt(pcs) || pcs < 1) errs.push({ path: 'pcs', message: 'Enter the pieces to reserve (a whole number, at least 1).' });
          if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
          var k0 = poolKeys(r, l0), key = src0 === 'Party' ? k0.party : k0.general, held = M.fgBy[l0.pad_line_id] || 0;
          if (pcs > left(key, state0)) errs.push({ path: 'pcs', message: 'Only ' + left(key, state0) + ' ' + state0.toLowerCase() + ' pcs of this specification are available (the rest is reserved for other orders).' });
          else if (held + pcs > l0.ordered_pcs) errs.push({ path: 'pcs', message: 'The order line needs ' + l0.ordered_pcs + ' pcs and already holds ' + held + '. You cannot reserve more than the order.' });
          if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
          wanted.push({ line: l0, source: src0, key: key, state: state0, pcs: pcs });
        }
        wanted.forEach(function (w) {
          var rec = { fga_id: X.id(ctx, 'PFA', 'PFA', true), order_id: id, pad_line_id: w.line.pad_line_id, source: w.source, pool_key: w.key, pcs: w.pcs, cbm: cbmOf(w.line.length_mm, w.line.width_mm, w.line.thickness_mm, w.pcs), stock_state: w.state, status: 'Active', reason: S(p.reason, 300), created_at: now, created_by: user.name, created_by_id: user.user_id, released_at: '', released_by: '', version: 1 };
          t.insert([rec]); made.push(rec.fga_id);
          revRow(ctx, user, 'FG Allocation', '', '', id, 'FG reserved', w.pcs + ' ' + w.state.toLowerCase() + ' pcs of ' + w.line.pad_type + ' ' + w.line.length_mm + '×' + w.line.width_mm + '×' + w.line.thickness_mm + ' reserved from ' + (w.source === 'Party' ? 'customer' : 'general') + ' stock', S(p.reason, 300), { alloc_id: rec.fga_id, new_cbm: rec.cbm });
        });
        audit(ctx, user, 'SalesOrder', id, [{ action: 'PLAN_FG_RESERVE', field: 'FG reserved', from: '', to: made.join(', '), reason: S(p.reason, 300) }]);
        return { allocated: made.length };
      });
    });
    reg('plan.fg.release', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var t = T(ctx, 'Planning_FG_Alloc'), id = S(p.order_id, 40), line = S(p.pad_line_id, 60), list = t.all().filter(function (a) { return a.status === 'Active' && a.order_id === id && (!line || a.pad_line_id === line); }), now = ctx.now();
        if (!list.length) throw VGS.Err('NOT_FOUND', 'There is no finished goods reservation to release.');
        list.forEach(function (a) { t.save('fga_id', Object.assign({}, a, { status: 'Released', released_at: now, released_by: user.name, version: a.version + 1 })); revRow(ctx, user, 'FG Allocation', '', '', id, 'FG released', a.pcs + ' pcs released back to available stock', S(p.reason, 300), { alloc_id: a.fga_id, orig_cbm: a.cbm }); });
        audit(ctx, user, 'SalesOrder', id, [{ action: 'PLAN_FG_RELEASE', field: 'FG reserved', from: list.map(function (a) { return a.fga_id; }).join(', '), to: '', reason: S(p.reason, 300) }]);
        return { released: list.length };
      });
    });

    /* ---------------- finished-goods reservations made before the Packed / Unpacked state was recorded ---------------- */
    function reconRows(M) {
      return M.fga.filter(function (a) { return !(M.fgS[a.fga_id] || {}).recorded; }).map(function (a) {
        var x = M.fgS[a.fga_id], o = M.O.byId[a.order_id], inf = M.poolInfo[a.pool_key] || {}, ln = o ? o.lines.filter(function (l) { return l.pad_line_id === a.pad_line_id; })[0] : null;
        return { fga_id: a.fga_id, order_id: a.order_id, customer_name: o ? o.o.customer_name : '', spec: ln ? { pad_type: ln.pad_type, length_mm: ln.length_mm, width_mm: ln.width_mm, thickness_mm: ln.thickness_mm } : null, pcs: a.pcs, source: a.source, pool_party: inf.party_name || '',
          created_at: a.created_at, created_by: a.created_by, packed_in_pool: M.pa[a.pool_key] || 0, unpacked_in_pool: M.np[a.pool_key] || 0, suggested_state: x.state, basis: x.basis, status: x.state ? 'Derived from the ledger, not yet saved' : 'Needs reconciliation' };
      });
    }
    reg('plan.fg.recon', false, function (ctx, user) {
      var M = build(ctx, user), rows = reconRows(M);
      return { rows: rows, open: rows.filter(function (r) { return !r.suggested_state; }).length, derived: rows.filter(function (r) { return !!r.suggested_state; }).length, can_edit: user.role === 'Admin' || user.role === 'Planning' };
    });
    reg('plan.fg.reconcile', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var M = build(ctx, user), t = T(ctx, 'Planning_FG_Alloc'), saved = [], reason = S(p.reason, 300), list;
        function write(a, state, why) {
          t.save('fga_id', Object.assign({}, a, { stock_state: state, version: a.version + 1 }));
          revRow(ctx, user, 'FG Allocation', '', '', a.order_id, 'FG state verified', a.pcs + ' pcs of reservation ' + a.fga_id + ' recorded as ' + state.toLowerCase() + ' stock. ' + why, reason || 'Verified against the finished-goods ledger', { alloc_id: a.fga_id });
          audit(ctx, user, 'SalesOrder', a.order_id, [{ action: 'PLAN_FG_STATE', field: 'stock_state ' + a.fga_id, from: '', to: state, reason: reason || why }]); saved.push(a.fga_id);
        }
        if (p.confirm_derived === true || p.confirm_derived === 'true') {
          list = M.fga.filter(function (a) { return (M.fgDerived || []).indexOf(a.fga_id) >= 0; });
          list.forEach(function (a) { write(a, M.fgS[a.fga_id].state, M.fgS[a.fga_id].basis); });
        } else {
          var id = S(p.fga_id, 40), state = S(p.state, 10), a = M.fga.filter(function (x) { return x.fga_id === id; })[0], errs = [];
          if (!a) throw VGS.Err('NOT_FOUND', 'This finished-goods reservation was not found or is no longer active.');
          if ((M.fgS[a.fga_id] || {}).recorded) throw VGS.Err('CONFLICT', 'The stock state of this reservation is already recorded.');
          if (['Packed', 'Unpacked'].indexOf(state) < 0) errs.push({ path: 'state', message: 'Choose Packed or Unpacked.' });
          if (!reason) errs.push({ path: 'reason', message: 'Say how the state was verified (for example a physical count or the stock register).' });
          if (!errs.length) {
            var have = state === 'Packed' ? (M.pa[a.pool_key] || 0) : (M.np[a.pool_key] || 0), taken = (M.reservedS[a.pool_key + '|' + state] || 0) - (fgSt(M, a) === state ? a.pcs : 0);
            if (have - taken < a.pcs) errs.push({ path: 'state', message: 'The finished-goods ledger shows only ' + Math.max(0, have - taken) + ' ' + state.toLowerCase() + ' pcs free in this pool, so ' + a.pcs + ' pcs cannot be recorded as ' + state.toLowerCase() + '.' });
          }
          if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
          write(a, state, 'Confirmed by ' + user.name + ' against the ledger (' + have + ' ' + state.toLowerCase() + ' pcs in the pool).');
        }
        return { reconciled: saved.length, ids: saved };
      });
    });

    /* ---------------- Department planning requests ---------------- */
    reg('plan.req.save', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var M = build(ctx, user), errs = [], e = function (path, msg) { errs.push({ path: path, message: msg }); }, t = T(ctx, 'Planning_Requests'), now = ctx.now(), edit = S(p.request_id, 40), cur = null;
        var rid = S(p.client_rid, 80); if (!edit && rid) { var dupr = M.reqs.filter(function (q) { return q.client_rid === rid; })[0]; if (dupr) return { request_id: dupr.request_id, replay: true }; }
        if (edit) { cur = M.reqs.filter(function (q) { return q.request_id === edit; })[0]; if (!cur) throw VGS.Err('NOT_FOUND', 'This planning request was not found.'); if (ACTIVE_REQ.indexOf(cur.status) < 0) throw VGS.Err('CONFLICT', 'This request is ' + cur.status.toLowerCase() + ' and cannot be changed. Create a new request.'); if (p.expected_version !== undefined && p.expected_version !== null && Number(p.expected_version) !== cur.version) throw VGS.Err('CONFLICT', 'This request was changed by someone else while you were editing. Reload and try again.'); }
        var oid = cur ? cur.order_id : S(p.order_id, 40), dept = cur ? cur.dept : S(p.dept, 30), r = M.O.byId[oid];
        if (!r) throw VGS.Err('NOT_FOUND', 'This Sales Order was not found.'); if (PL.DEPTS.indexOf(dept) < 0) throw VGS.Err('VALIDATION', 'Choose the department.');
        if (!ordLive(r.o.status)) throw VGS.Err('CONFLICT', 'This Sales Order is cancelled. Nothing can be planned for it.');
        var st = M.stats[oid];
        if (!cur) {
          var act = M.reqs.filter(function (q) { return q.order_id === oid && q.dept === dept && ACTIVE_REQ.indexOf(q.status) >= 0; })[0];
          if (act) throw VGS.Err('CONFLICT', 'There is already an active ' + dept + ' request for this order (' + act.request_id + ', ' + act.status + '). Edit that request instead of creating another.');
          if (st.dept[dept].status === 'Completed') throw VGS.Err('CONFLICT', dept + ' for this order is already complete.');
          if ((dept === 'Block Production' || dept === 'Cutting') && st.requirement_cbm <= 0) throw VGS.Err('CONFLICT', 'This order is fully covered by finished goods stock: no ' + dept.toLowerCase() + ' is needed. You can send it straight to Dispatch Planning.');
        }
        var lines = [], raw = Array.isArray(p.lines) ? p.lines : null, vl = lineViews(M, r), reqPcs = 0, reqCbm = 0;
        if (!raw) raw = vl.map(function (l) { return { pad_line_id: l.pad_line_id, pcs: dept === 'Dispatch' ? l.ordered_pcs : dept === 'Packing' ? Math.max(0, l.ordered_pcs - l.allocated_packed_pcs) : l.remaining_pcs }; });
        raw.forEach(function (x, i) {
          var l = vl.filter(function (y) { return y.pad_line_id === S(x.pad_line_id, 60); })[0], q = num(x.pcs), pth = 'lines[' + i + '].pcs';
          if (!l) { e('lines', 'One of the order lines was not found.'); return; }
          if (!isInt(q) || q < 0) { e(pth, 'Enter whole pieces (0 or more).'); return; } if (q > l.ordered_pcs) { e(pth, 'The order line has only ' + l.ordered_pcs + ' pcs.'); return; } if (q === 0) return;
          lines.push({ pad_line_id: l.pad_line_id, model_name: l.model_name, pad_type: l.pad_type, length_mm: l.length_mm, width_mm: l.width_mm, thickness_mm: l.thickness_mm, distributor: l.distributor, resin_type: l.resin_type, pcs: q, cbm: cbmOf(l.length_mm, l.width_mm, l.thickness_mm, q) });
          reqPcs += q; reqCbm = fix(reqCbm + cbmOf(l.length_mm, l.width_mm, l.thickness_mm, q));
        });
        if (!lines.length && !errs.length) e('lines', 'Include at least one order line with pieces to plan.');
        var pri = S(p.priority, 20) || r.o.priority || '', rd = S(p.required_date, 10) || r.o.expected_delivery_date || r.o.committed_dispatch_date || ''; if (rd && !isDate(rd)) e('required_date', 'Enter a valid required date.');
        var ins = p.instructions !== undefined ? S(p.instructions, 500) : (cur ? cur.instructions : (dept === 'Packing' ? S(r.o.packing_instructions, 500) : dept === 'Dispatch' ? S(r.o.delivery_address, 500) : S(r.o.remarks, 500)));
        var reason = S(p.reason, 300); if (cur && reason.length < 3) e('reason', 'Enter the reason for changing this request (at least 3 characters).');
        if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
        if (cur) {
          var before = requestView(cur, M), rec = Object.assign({}, cur, { lines_json: JSON.stringify(lines), req_pcs: reqPcs, req_cbm: fix(reqCbm), priority: pri, required_date: rd, instructions: ins, order_revision: r.o.revision, order_items_version: r.o.items_version, version: cur.version + 1, updated_at: now, updated_by: user.name });
          t.save('request_id', rec);
          revRow(ctx, user, 'Request', '', cur.request_id, oid, 'Request revised', dept + ' request revised: ' + before.req_pcs + ' → ' + reqPcs + ' pcs, ' + before.req_cbm + ' → ' + fix(reqCbm) + ' CBM, required ' + (before.required_date || '—') + ' → ' + (rd || '—'), reason, { orig_cbm: before.req_cbm, new_cbm: fix(reqCbm), orig_date: before.required_date, new_date: rd });
          audit(ctx, user, 'PlanningRequest', cur.request_id, [{ action: 'PLAN_REQ_REVISE', field: dept, from: before.req_pcs + ' pcs', to: reqPcs + ' pcs', reason: reason }]);
          return { request_id: cur.request_id, version: rec.version };
        }
        var id = X.id(ctx, 'PRQ', 'PRQ', true);
        t.insert([{ request_id: id, order_id: oid, customer_name: r.o.customer_name, dept: dept, status: 'Requested', lines_json: JSON.stringify(lines), req_pcs: reqPcs, req_cbm: fix(reqCbm), priority: pri, required_date: rd, instructions: ins, order_revision: r.o.revision, order_items_version: r.o.items_version, version: 1, client_rid: rid, cancel_reason: '', created_at: now, created_by: user.name, created_by_id: user.user_id, updated_at: now, updated_by: user.name }]);
        revRow(ctx, user, 'Request', '', id, oid, 'Request created', dept + ' planning requested: ' + reqPcs + ' pcs, ' + fix(reqCbm) + ' CBM', S(p.reason, 300), { new_cbm: fix(reqCbm), new_date: rd });
        audit(ctx, user, 'PlanningRequest', id, [{ action: 'PLAN_REQ_CREATE', field: dept, from: '', to: oid, reason: '' }]);
        return { request_id: id, version: 1 };
      });
    });
    reg('plan.req.cancel', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var t = T(ctx, 'Planning_Requests'), id = S(p.request_id, 40), q = t.all().filter(function (x) { return x.request_id === id; })[0], reason = S(p.reason, 300);
        if (!q) throw VGS.Err('NOT_FOUND', 'This planning request was not found.'); if (ACTIVE_REQ.indexOf(q.status) < 0) throw VGS.Err('CONFLICT', 'This request is already ' + q.status.toLowerCase() + '.');
        if (p.expected_version !== undefined && p.expected_version !== null && Number(p.expected_version) !== q.version) throw VGS.Err('CONFLICT', 'This request was changed by someone else. Reload and try again.');
        if (reason.length < 3) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', [{ path: 'reason', message: 'Enter the reason for cancelling (at least 3 characters).' }]);
        t.save('request_id', Object.assign({}, q, { status: 'Cancelled', cancel_reason: reason, version: q.version + 1, updated_at: ctx.now(), updated_by: user.name }));
        revRow(ctx, user, 'Request', '', id, q.order_id, 'Request cancelled', q.dept + ' request cancelled', reason, { orig_cbm: q.req_cbm });
        audit(ctx, user, 'PlanningRequest', id, [{ action: 'PLAN_REQ_CANCEL', field: q.dept, from: q.status, to: 'Cancelled', reason: reason }]);
        return { request_id: id };
      });
    });
    reg('plan.req.status', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var t = T(ctx, 'Planning_Requests'), id = S(p.request_id, 40), q = t.all().filter(function (x) { return x.request_id === id; })[0], to = S(p.status, 20);
        if (!q) throw VGS.Err('NOT_FOUND', 'This planning request was not found.'); if (ACTIVE_REQ.indexOf(q.status) < 0) throw VGS.Err('CONFLICT', 'This request is ' + q.status.toLowerCase() + ' and cannot be changed.');
        if (ACTIVE_REQ.indexOf(to) < 0) throw VGS.Err('VALIDATION', 'Choose Requested or Scheduled. In Progress and Completed follow the department\'s actual work.');
        if (p.expected_version !== undefined && p.expected_version !== null && Number(p.expected_version) !== q.version) throw VGS.Err('CONFLICT', 'This request was changed by someone else. Reload and try again.');
        if (to === q.status) return { request_id: id };
        t.save('request_id', Object.assign({}, q, { status: to, version: q.version + 1, updated_at: ctx.now(), updated_by: user.name }));
        revRow(ctx, user, 'Request', '', id, q.order_id, 'Status changed', q.dept + ' request: ' + q.status + ' → ' + to, S(p.reason, 300));
        return { request_id: id };
      });
    });
    reg('plan.req.list', false, function (ctx, user, p) {
      var M = build(ctx, user), dept = S(p.dept, 30), status = S(p.status, 20), active = p.active !== false && p.active !== 'false', out = {};
      PL.DEPTS.forEach(function (d) { out[d] = []; });
      M.reqs.forEach(function (q) { var v = requestView(q, M); if (dept && q.dept !== dept) return; if (status && v.status !== status) return; if (active && !v.active && v.status !== 'Completed' && v.status !== 'In Progress') return; if (out[q.dept]) out[q.dept].push(v); });
      PL.DEPTS.forEach(function (d) { out[d].sort(function (a, b) { return cmp(a.required_date || '9999', b.required_date || '9999') || cmp(a.request_id, b.request_id); }); });
      return { groups: out, depts: PL.DEPTS };
    });

    /* ---------------- Weekly Production Schedule ---------------- */
    reg('plan.week.get', false, function (ctx, user, p) {
      var d = S(p.week_start, 10) || S(p.date, 10) || X.today(ctx); if (!isDate(d)) throw VGS.Err('VALIDATION', 'Enter a valid date.');
      return weekView(ctx, user, S(p.dept, 12) || 'Resin', weekStart(d), p.version);
    });
    reg('plan.week.list', false, function (ctx, user, p) {
      var dept = S(p.dept, 12) || 'Resin', today = X.today(ctx), cur = weekStart(today), plans = {}, out = [], i; cfgOf(dept);
      T(ctx, 'Weekly_Plans').all().forEach(function (pl) { if ((pl.dept || 'Resin') === dept) plans[pl.week_start] = pl; });
      var allocs = {}; T(ctx, 'Weekly_Plan_Allocations').all().forEach(function (a) { if (a.status === 'Active' && (a.dept || 'Resin') === dept) allocs[a.plan_id] = fix((allocs[a.plan_id] || 0) + a.planned_cbm); });
      var starts = {}; Object.keys(plans).forEach(function (k) { starts[k] = 1; }); for (i = -2; i <= 4; i++) starts[addDays(cur, i * 7)] = 1;
      Object.keys(starts).sort().forEach(function (ws) { var pl = plans[ws] || null, wk = isoWeekNo(ws); out.push({ week_start: ws, week_end: addDays(ws, 6), week_no: wk.week, status: planStatus(pl, ws, today), version: pl ? pl.version : 0, total_cbm: pl ? (allocs[pl.plan_id] || 0) : 0, deadline_date: addDays(ws, -3), current: ws === cur }); });
      return { dept: dept, weeks: out, today: today, current_week: cur, next_week: addDays(cur, 7) };
    });
    reg('plan.week.revisions', false, function (ctx, user, p) {
      var dept = S(p.dept, 12) || 'Resin', ws = weekStart(S(p.week_start, 10) || X.today(ctx)), id = planIdOf(ws, dept); return { dept: dept, plan_id: id, revisions: revisionList(ctx, id), versions: versionList(ctx, id) };
    });

    function runAndReturn(ctx, user, ops, reason, p, label) {
      var s = new Session(ctx, user), res = [], i, dept = S(p.dept, 12) || S(ops[0].dept, 12) || (ops[0].alloc_id && s.byId[S(ops[0].alloc_id, 40)] ? deptOf(s.byId[S(ops[0].alloc_id, 40)]) : 'Resin');
      for (i = 0; i < ops.length; i++) { if (ops[i].op === 'add' && !ops[i].dept) ops[i].dept = dept; res.push(s.apply(ops[i], ops.length > 1 || p.batch ? i : undefined)); }
      var out = s.commit(reason, expectOf(p, dept), label); out.results = res; out.dept = dept;
      var d = S(p.week_start, 10) || S(ops[0].production_date, 10) || S(ops[0].to_date, 10); if (!isDate(d) && ops[0].alloc_id && s.byId[ops[0].alloc_id]) d = s.byId[ops[0].alloc_id].production_date; out.week_start = isDate(d) ? weekStart(d) : '';
      return out;
    }
    reg('plan.alloc.save', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var op = Object.assign({}, p, { op: S(p.alloc_id, 40) ? 'edit' : 'add' }); return runAndReturn(ctx, user, [op], S(p.reason, 500), p, 'Allocation');
      });
    });
    reg('plan.alloc.move', false, function (ctx, user, p) {
      return ctx.lock.run(function () { return runAndReturn(ctx, user, [Object.assign({}, p, { op: 'move' })], S(p.reason, 500), p, 'Move'); });
    });
    reg('plan.alloc.cancel', false, function (ctx, user, p) {
      return ctx.lock.run(function () { return runAndReturn(ctx, user, [Object.assign({}, p, { op: 'cancel' })], S(p.reason, 500), p, 'Cancel'); });
    });
    /** Revise Weekly Plan: several changes saved together as ONE new version with one reason. */
    reg('plan.week.revise', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var ops = Array.isArray(p.ops) ? p.ops : []; if (!ops.length) throw VGS.Err('VALIDATION', 'Add at least one change to the plan.'); if (ops.length > 40) throw VGS.Err('VALIDATION', 'At most 40 changes in one revision.');
        return runAndReturn(ctx, user, ops, S(p.reason, 500), Object.assign({ batch: true }, p), 'Revision');
      });
    });
    reg('plan.week.submit', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var dept = S(p.dept, 12) || 'Resin', ws = weekStart(S(p.week_start, 10) || X.today(ctx)), id = planIdOf(cfgOf(dept) && ws, dept), tP = T(ctx, 'Weekly_Plans'), plan = tP.all().filter(function (x) { return x.plan_id === id; })[0], now = ctx.now(), today = X.today(ctx);
        if (!plan) throw VGS.Err('VALIDATION', 'There is nothing to submit yet. Add at least one allocation to this week first.', [{ path: 'week', message: 'Add at least one allocation to this week first.' }]);
        if (p.expected_edit_seq !== undefined && p.expected_edit_seq !== null && Number(p.expected_edit_seq) !== plan.edit_seq) throw VGS.Err('CONFLICT', 'This weekly plan was changed by someone else while you were editing. Reload the plan and try again.');
        if (plan.status === 'Submitted') throw VGS.Err('CONFLICT', 'This plan is already submitted (version ' + plan.version + '). Change it from the calendar; every change becomes a new version.');
        var act = T(ctx, 'Weekly_Plan_Allocations').all().filter(function (a) { return a.plan_id === id && a.status === 'Active'; }).sort(allocSort);
        if (!act.length) throw VGS.Err('VALIDATION', 'There is nothing to submit yet. Add at least one allocation to this week first.', [{ path: 'week', message: 'Add at least one allocation to this week first.' }]);
        var late = today > addDays(ws, -3), rec = Object.assign({}, plan, { status: 'Submitted', version: 1, edit_seq: plan.edit_seq + 1, submitted_at: now, submitted_by: user.name, submitted_late: late ? 'Yes' : '', last_revised_at: now, last_revised_by: user.name, last_revision_reason: 'Initial planning' });
        tP.save('plan_id', rec);
        var total = 0; act.forEach(function (a) { total = fix(total + a.planned_cbm); });
        T(ctx, 'Planning_Plan_Versions').insert([{ pv_key: id + '|V1', plan_id: id, version: 1, created_at: now, created_by: user.name, reason: 'Initial planning', summary: 'Original plan submitted: ' + act.length + ' allocations, ' + total + ' CBM' + (late ? ' (submitted after the Friday deadline)' : ''), snapshot_json: capSnapshot(snapshotOf(act)) }]);
        revRow(ctx, user, 'Weekly Plan', id, '', '', 'Plan submitted', 'Original plan submitted: ' + act.length + ' allocations, ' + total + ' CBM' + (late ? ' (after the Friday deadline)' : ''), 'Initial planning', { plan_version: 1, new_cbm: total });
        audit(ctx, user, 'WeeklyPlan', id, [{ action: 'PLAN_SUBMIT', field: 'Weekly plan', from: 'Draft', to: 'Submitted V1', reason: late ? 'Submitted after the Friday deadline' : '' }]);
        return { plan_id: id, dept: dept, version: 1, status: 'Submitted', late: late, week_start: ws };
      });
    });

    /* ---------------- Daily plan of each department (built from the latest saved weekly plan) ---------------- */
    reg('plan.day.get', false, function (ctx, user, p) {
      var d = S(p.date, 10) || X.today(ctx), dept = S(p.dept, 12) || 'Resin', cfg = cfgOf(dept); if (!isDate(d)) throw VGS.Err('VALIDATION', 'Enter a valid date.');
      var M = build(ctx, user), ws = weekStart(d), id = planIdOf(ws, dept), plan = M.plans[id] || null, ver = p.version ? Number(p.version) : 0, hist = !!(ver && plan && ver !== plan.version), rows;
      if (hist) {
        var pv = T(ctx, 'Planning_Plan_Versions').all().filter(function (v) { return v.plan_id === id && v.version === ver; })[0]; if (!pv) throw VGS.Err('NOT_FOUND', 'That version of the plan was not found.');
        rows = fromSnapshot(pv.snapshot_json, id, dept).filter(function (a) { return a.production_date === d; }).map(function (a) { var v = allocView(M, Object.assign({ status: 'Active' }, a)); v.executed_cbm = null; v.source_status = ''; return v; });
      } else rows = M.allocs.filter(function (a) { return a.plan_id === id && a.production_date === d; }).map(function (a) { return allocView(M, a); });
      rows.sort(function (a, b) { return (shiftIdx(a.shift) - shiftIdx(b.shift)) || (a.line_no - b.line_no) || cmp(a.alloc_id, b.alloc_id); });
      var tot = {}, totP = {}; cfg.shifts.forEach(function (s0) { tot[s0] = 0; totP[s0] = 0; }); var all = 0, allP = 0; rows.forEach(function (r) { tot[r.shift] = fix(tot[r.shift] + r.planned_cbm); totP[r.shift] += r.pcs || 0; all = fix(all + r.planned_cbm); allP += r.pcs || 0; });
      return { dept: dept, dept_title: cfg.title, sign: cfg.sign, unit: cfg.unit, shifts: cfg.shifts, date: d, weekday: DAYN[dow(d)], week_start: ws, plan_id: id, exists: !!plan, status: planStatus(plan, ws, M.today), version: hist ? ver : (plan ? plan.version : 0), latest_version: plan ? plan.version : 0, historical: hist, submitted: !!(plan && plan.status === 'Submitted'),
        last_revised_at: plan ? (plan.last_revised_at || plan.submitted_at) : '', last_revised_by: plan ? (plan.last_revised_by || plan.submitted_by) : '', rows: rows, shift_totals: tot, shift_totals_pcs: totP, total_cbm: all, total_pcs: allP, executed_total: fix(rows.reduce(function (s0, r) { return s0 + (r.executed_cbm || 0); }, 0)), prepared_by: plan ? (plan.last_revised_by || plan.created_by) : '' };
    });
  });
  PL._e = { build: build, orderModel: orderModel, totalsOf: totalsOf, weekStart: weekStart, isoWeekNo: isoWeekNo };
})();
