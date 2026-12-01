/**
 * VGSIPL — ProdCommand.gs
 * Home / Command Centre: ONE READ-ONLY management summary (home.get). It owns no table and writes nothing (no stock, ledger, audit or status change).
 * Every figure comes from the handlers and tables the department screens already use, so the Command Centre cannot disagree with them:
 *   Sales/Planning  orders.fulfilment (linked records)      Resin/Cutting  prod.resin.report, prod.cut.report, Weekly_Plan_Allocations
 *   Raw Material    rm.stock.dashboard, rm.issues.list      Packing        Packing_Entries (live = not Draft / Cancelled)
 *   Dispatch        Dispatch_Entries (Confirmed), disp.dash Finished Goods fgg.ageing (lot ledger), fgv.status
 * Rules: a section is returned only when the caller's role may use the matching department action; a failing section is reported as an error for that
 * section only; nothing is estimated (no capacity, no standard block size); a previous-period change is null (N/A) unless the previous period has a real value;
 * Ready for Dispatch is never counted as Dispatched; resin block CBM and cutting pad CBM are separate stages and are never added together.
 * Order status buckets are mutually exclusive and add up to the live orders; "Overdue" is a flag on top of them (it is not a bucket).
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.HOME = VGS.HOME || {};
VGS.HOME.ACCESS = { 'home.get': ['Admin', 'Sales', 'Viewer', 'Stores', 'Planning'] };
(function () {
  function install() { if (VGS._homeInstalled) return; VGS._homeInstalled = true; var k; for (k in VGS.HOME.ACCESS) VGS.ACCESS[k] = VGS.HOME.ACCESS[k]; }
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
  function monthStart(s) { return s.slice(0, 7) + '-01'; }
  function monthEnd(s) { return ds(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0)); }
  function addMonths(s, n) { var y = +s.slice(0, 4), m = +s.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + (m + 1 < 10 ? '0' : '') + (m + 1) + '-01'; }
  function call(ctx, user, name, p) { return VGS.handlers[name].fn(ctx, user, p || {}); }
  function pct(cur, prev) { return prev > 0 ? fix((cur - prev) / prev * 100) : null; }   // no valid previous value -> no percentage (the screen shows N/A)
  function inR(d, a, b) { return !!d && d >= a && d <= b; }

  function bucketKey(d, g) { return g === 'daily' ? d : g === 'weekly' ? monday(d) : monthStart(d); }
  function bucketList(anchor, g) {
    var out = [], i;
    if (g === 'daily') for (i = 13; i >= 0; i--) out.push(addDays(anchor, -i));
    else if (g === 'weekly') for (i = 7; i >= 0; i--) out.push(addDays(monday(anchor), -7 * i));
    else for (i = 5; i >= 0; i--) out.push(addMonths(anchor, -i));
    return out;
  }
  function bucketEnd(k, g) { return g === 'daily' ? k : g === 'weekly' ? addDays(k, 6) : monthEnd(k); }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('home.get', false, function (ctx, user, p) {
      var errs = [], today = X.today(ctx), preset = S(p.preset, 10) || 'week', start = S(p.start, 10), end = S(p.end, 10), gran = S(p.trend, 10) || 'weekly';
      if (['daily', 'weekly', 'monthly'].indexOf(gran) < 0) X.err(errs, 'trend', 'Choose daily, weekly or monthly.');
      if (['today', 'yesterday', 'week', 'month', 'custom'].indexOf(preset) < 0) X.err(errs, 'preset', 'Choose Today, Yesterday, This Week, This Month or Custom Range.');
      if (preset === 'today') { start = end = today; } else if (preset === 'yesterday') { start = end = addDays(today, -1); }
      else if (preset === 'week') { start = monday(today); end = addDays(start, 6); } else if (preset === 'month') { start = monthStart(today); end = monthEnd(today); }
      else { if (!U().isDate(start)) X.err(errs, 'start', 'Enter a valid start date.'); if (!U().isDate(end)) X.err(errs, 'end', 'Enter a valid end date.'); }
      if (U().isDate(start) && U().isDate(end) && end < start) X.err(errs, 'end', 'The end date cannot be before the start date.');
      if (U().isDate(start) && U().isDate(end) && diffDays(start, end) + 1 > 366) X.err(errs, 'end', 'Choose a range of at most one year.');
      _checkErrs(errs);
      var days = diffDays(start, end) + 1, pend = addDays(start, -1), pstart = addDays(pend, -(days - 1));
      var can = function (a) { return VGS.can(user.role, a); }, sec = {}, errors = {};
      var guard = function (name, action, fn) { if (!can(action)) { sec[name] = null; return null; } try { var r = fn(); sec[name] = true; return r; } catch (e) { errors[name] = (e && e.message) || 'This section could not be loaded.'; sec[name] = null; return null; } };

      /* ---------- sales orders: one status per live order, from the same linked records Planning uses ---------- */
      var orders = guard('sales', 'orders.list', function () {
        var ful = call(ctx, user, 'orders.fulfilment', {}).orders, heads = {}; T(ctx, 'Sales_Orders').all().forEach(function (o) { heads[o.order_id] = o; });
        var rows = [], cnt = { awaiting: 0, planned: 0, production: 0, partial: 0, ready: 0, part_disp: 0, full: 0 }, tot = { open: 0, overdue: 0, new_in_period: 0, new_prev: 0, pending_pcs: 0, pending_cbm: 0 };
        Object.keys(ful).forEach(function (id) {
          var f = ful[id], h = heads[id]; if (!f.live || !h) return;
          var ord = f.ordered_pcs, st;
          if (ord > 0 && f.dispatched_pcs >= ord) st = 'full';
          else if (f.dispatched_pcs > 0) st = 'part_disp';
          else if (ord > 0 && f.packed_pcs >= ord) st = 'ready';
          else if (f.packed_pcs > 0) st = 'partial';
          else if (f.produced_cbm > 0 || f.cut_pcs > 0 || (planOn && f.planning_status === 'In Progress')) st = 'production';
          else if (planOn && f.planned) st = 'planned';
          else st = 'awaiting';
          cnt[st]++;
          var due = h.expected_delivery_date || h.committed_dispatch_date || '', overdue = st !== 'full' && !!due && due < today;
          if (st !== 'full') { tot.open++; tot.pending_pcs += f.remaining_pcs; tot.pending_cbm = fix(tot.pending_cbm + Math.max(0, f.ordered_cbm - f.dispatched_cbm)); }
          if (overdue) tot.overdue++;
          if (inR(h.order_date, start, end)) tot.new_in_period++; if (inR(h.order_date, pstart, pend)) tot.new_prev++;
          rows.push({ order_id: id, customer_name: h.customer_name, order_date: h.order_date, due_date: due, status: st, overdue: overdue, planning_status: f.planning_status, ordered_pcs: ord, ordered_cbm: f.ordered_cbm, requirement_cbm: f.requirement_cbm,
            produced_cbm: f.produced_cbm, need_pcs: f.need_pcs, cut_pcs: f.cut_pcs, packed_pcs: f.packed_pcs, dispatched_pcs: f.dispatched_pcs, remaining_pcs: f.remaining_pcs, planned: f.planned, fg_alloc_pcs: f.fg_alloc_pcs });
        });
        rows.sort(function (a, b) { return (b.order_date || '') < (a.order_date || '') ? -1 : (b.order_date || '') > (a.order_date || '') ? 1 : a.order_id < b.order_id ? 1 : -1; });
        var pr = 0, pk = 0; rows.forEach(function (r) { if (r.status !== 'full') { pr += Math.max(0, r.requirement_cbm - r.produced_cbm); pk += Math.max(0, r.need_pcs - r.cut_pcs); } });
        var prio = rows.filter(function (r) { return r.status !== 'full'; }).sort(function (a, b) { if (a.overdue !== b.overdue) return a.overdue ? -1 : 1; var da = a.due_date || '9999-99-99', db = b.due_date || '9999-99-99'; return da < db ? -1 : da > db ? 1 : a.order_id < b.order_id ? -1 : 1; }).slice(0, 5);
        return { priority: prio, counts: cnt, totals: tot, live: rows.length, rows: rows.slice(0, 300), truncated: rows.length > 300, pending_resin_cbm: fix(pr), pending_cutting_pcs: pk };
      });

      /* ---------- dated facts: fetched once over previous period + trend window, then summed per period / bucket ---------- */
      var anchor = end > today ? today : end, bl = bucketList(anchor, gran), trendStart = bl[0], lo = trendStart < pstart ? trendStart : pstart, hi = end > anchor ? end : anchor;
      var planOn = VGS.planningOn(ctx);   // Planning & Schedule off: no planned figures, no plan reads
      var facts = { resin: [], cut: [], plan: [], pack: [], disp: [] };
      var prodOk = can('prod.dash.get');
      if (prodOk) guard('production', 'prod.dash.get', function () {
        call(ctx, user, 'prod.resin.report', { mode: 'custom', start: lo, end: hi, filters: { status: 'Verified' } }).rows.forEach(function (r) { facts.resin.push({ date: r.date, line: r.line, shift: r.shift, cbm: r.block_cbm }); });
        var seen = {}; call(ctx, user, 'prod.cut.report', { mode: 'custom', start: lo, end: hi, filters: {} }).rows.forEach(function (r) { if (seen[r.entry_id]) return; seen[r.entry_id] = 1; facts.cut.push({ date: r.date, pcs: r.entry_pieces, cbm: r.entry_cbm }); });
        if (planOn) T(ctx, 'Weekly_Plan_Allocations').all().forEach(function (a) { if (a.status === 'Active' && inR(a.production_date, lo, hi)) facts.plan.push({ dept: a.dept || 'Resin', date: a.production_date, line: a.line_no, shift: a.shift, cbm: a.planned_cbm, pcs: a.pcs || 0, order_id: a.order_id }); });
        return true;
      });
      guard('packing', 'pack.report', function () { T(ctx, 'Packing_Entries').all().forEach(function (e) { if (VGS.PAK.live(e) && inR(e.packing_date, lo, hi)) facts.pack.push({ date: e.packing_date, pcs: e.total_pcs, boxes: e.total_outboxes, cbm: e.total_pad_cbm }); }); return true; });
      var dispRecent = [];
      guard('dispatch', 'disp.dash', function () {
        T(ctx, 'Dispatch_Entries').all().forEach(function (h) {
          if (h.status !== VGS.DSP.ST.CONFIRMED) return;
          if (inR(h.dispatch_date, lo, hi)) facts.disp.push({ date: h.dispatch_date, pcs: h.total_pads, boxes: h.total_outboxes, cbm: h.total_pad_cbm });
          dispRecent.push({ dispatch_id: h.dispatch_id, date: h.dispatch_date, party_name: h.party_name, order_id: h.order_id, pcs: h.total_pads, outboxes: h.total_outboxes, vehicle_no: h.vehicle_no, transporter: h.transporter });
        });
        dispRecent.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.dispatch_id < b.dispatch_id ? 1 : -1; });
        return true;
      });
      function sum(list, a, b, f) { var t = 0; list.forEach(function (r) { if (inR(r.date, a, b)) t += f(r); }); return fix(t); }
      function per(a, b) {
        return { resin_planned_cbm: sum(facts.plan.filter(function (x) { return x.dept === 'Resin'; }), a, b, function (r) { return r.cbm; }), resin_actual_cbm: sum(facts.resin, a, b, function (r) { return r.cbm; }),
          cut_planned_cbm: sum(facts.plan.filter(function (x) { return x.dept === 'Cutting'; }), a, b, function (r) { return r.cbm; }), cut_planned_pcs: sum(facts.plan.filter(function (x) { return x.dept === 'Cutting'; }), a, b, function (r) { return r.pcs; }),
          cut_pcs: sum(facts.cut, a, b, function (r) { return r.pcs; }), cut_cbm: sum(facts.cut, a, b, function (r) { return r.cbm; }),
          packed_pcs: sum(facts.pack, a, b, function (r) { return r.pcs; }), packed_boxes: sum(facts.pack, a, b, function (r) { return r.boxes; }),
          dispatched_pcs: sum(facts.disp, a, b, function (r) { return r.pcs; }), dispatched_boxes: sum(facts.disp, a, b, function (r) { return r.boxes; }), dispatches: facts.disp.filter(function (r) { return inR(r.date, a, b); }).length };
      }
      var cur = per(start, end), prv = per(pstart, pend), td = per(today, today);
      var chg = {}; Object.keys(cur).forEach(function (k) { chg[k] = pct(cur[k], prv[k]); });
      var trend = bl.map(function (k) { var e = bucketEnd(k, gran), r = per(k, e < hi ? e : hi); r.key = k; r.end = e; return r; });

      /* resin line / shift: actual (Verified entries) beside planned allocations; many orders in one line-shift are one cell with an order count */
      var cells = {};
      facts.plan.forEach(function (x) { if (x.dept !== 'Resin' || !inR(x.date, start, end)) return; var k = 'Line ' + x.line + '|' + x.shift, c = cells[k] = cells[k] || { line: 'Line ' + x.line, shift: x.shift, planned_cbm: 0, actual_cbm: 0, orders: {} }; c.planned_cbm = fix(c.planned_cbm + x.cbm); if (x.order_id) c.orders[x.order_id] = 1; });
      facts.resin.forEach(function (x) { if (!inR(x.date, start, end)) return; var k = x.line + '|' + x.shift, c = cells[k] = cells[k] || { line: x.line, shift: x.shift, planned_cbm: 0, actual_cbm: 0, orders: {} }; c.actual_cbm = fix(c.actual_cbm + x.cbm); });
      var lines = Object.keys(cells).sort().map(function (k) { var c = cells[k]; return { line: c.line, shift: c.shift, planned_cbm: c.planned_cbm, actual_cbm: c.actual_cbm, orders: Object.keys(c.orders).length }; });

      /* production delays: active allocations of this and last week dated before today that still have remaining CBM (the Weekly Schedule's own "remaining") */
      var delays = null;
      if (planOn && prodOk && can('plan.week.get')) try {
        var n = 0, list = [], ws = monday(today);
        ['Resin', 'Cutting'].forEach(function (d) { [ws, addDays(ws, -7)].forEach(function (w) {
          call(ctx, user, 'plan.week.get', { dept: d, week_start: w }).allocations.forEach(function (a) { if (a.production_date < today && a.remaining_cbm > 0.0005 && !a.order_cancelled) { n++; if (list.length < 8) list.push({ dept: d, order_id: a.order_id || '', date: a.production_date, line: a.line_no, shift: a.shift, remaining_cbm: fix(a.remaining_cbm) }); } });
        }); });
        delays = { count: n, rows: list };
      } catch (e) { errors.delays = (e && e.message) || ''; }

      /* ---------- raw material ---------- */
      var rm = guard('rm', 'rm.stock.dashboard', function () {
        var d = call(ctx, user, 'rm.stock.dashboard', {}), out = { materials: d.cards.active_grades, low: d.low.map(function (l) { return { rm_id: l.rm_id, grade: l.grade, rm_type: l.rm_type, available: l.available, min_stock: l.min_stock, unit: l.unit }; }),
          shortages: d.cards.shortages, awaiting_qc: d.cards.pending_qc, stores: d.cards.stores, floor: d.cards.floor, expiring_7: d.cards.expiring_7, pending_issues: null, on_hold_issues: null };
        if (can('rm.issues.list')) try { var s = call(ctx, user, 'rm.issues.list', {}).stats; out.pending_issues = s.pending; out.on_hold_issues = s.on_hold; } catch (e) { /* the rest still shows */ }
        out.above_min = Math.max(0, out.materials - out.low.length); out.low_basis = 'Only materials that have a minimum stock set are checked.';
        return out;
      });

      /* ---------- finished goods: the lot ledger, each piece once ---------- */
      var fg = guard('fg', 'fgg.ageing', function () {
        var a = call(ctx, user, 'fgg.ageing', {}), loc = {}, pk = { Packed: { pcs: 0, cbm: 0 }, 'Non-Packed': { pcs: 0, cbm: 0 } };
        a.rows.forEach(function (r) { var n = r.location_name || 'Unassigned', l = loc[n] = loc[n] || { location: n, pcs: 0, cbm: 0 }; l.pcs += r.pcs; l.cbm = fix(l.cbm + r.cbm); pk[r.bucket].pcs += r.pcs; pk[r.bucket].cbm = fix(pk[r.bucket].cbm + r.cbm); });
        var b = a.kpi.buckets, tot = a.kpi.total_pcs;
        return { total_pcs: a.kpi.total_pcs, total_cbm: fix(a.kpi.total_cbm), packed: pk.Packed, nonpacked: pk['Non-Packed'], unreconciled_pcs: a.unreconciled_pcs || 0,
          ageing: ['Normal', 'Attention', 'Warning', 'Critical'].map(function (k, i) { return { key: k, label: ['0–30 days', '31–60 days', '61–90 days', '91+ days'][i], pcs: b[k].pcs, cbm: fix(b[k].cbm), share: tot > 0 ? fix(b[k].pcs / tot * 100) : null }; }),
          locations: Object.keys(loc).map(function (k) { return loc[k]; }).sort(function (x, y) { return y.pcs - x.pcs; }), critical_lots: a.rows.filter(function (r) { return r.category === 'Critical'; }).length };
      });
      var ver = can('fgv.status') ? (function () { try { var s = call(ctx, user, 'fgv.status', {}); return { status: s.status, level: s.level, hint: s.hint || '' }; } catch (e) { errors.verification = (e && e.message) || ''; return null; } })() : null;

      /* ---------- dispatch / packing snapshot (as of now) ---------- */
      var disp = null, packNow = null;
      if (sec.dispatch) try {
        var d = call(ctx, user, 'disp.dash', { lite: true }), readyPcs = 0; d.packed.forEach(function (r) { readyPcs += r.available_pcs; });
        disp = { ready_orders: d.kpi.ready_orders, ready_outboxes: d.kpi.ready_outboxes, ready_pcs: readyPcs + d.kpi.stock_pcs, ready_order_pcs: readyPcs, stock_ready_pcs: d.kpi.stock_pcs, open_orders: d.kpi.open_orders, pending_pcs: d.kpi.pending_pcs,
          flow: d.flow, recent: dispRecent.slice(0, 5), awaiting_ready: d.awaiting_ready };
      } catch (e) { errors.dispatch = (e && e.message) || ''; }
      if (sec.packing && fg) packNow = { nonpacked_pcs: fg.nonpacked.pcs, packed_pcs: fg.packed.pcs };

      /* ---------- alerts: only rules that exist in the application ---------- */
      var alerts = [];
      if (orders && orders.totals.overdue) alerts.push({ key: 'overdue', level: 'crit', n: orders.totals.overdue, text: 'overdue order(s) — expected delivery date passed, not fully dispatched', href: '#sales/orders' });
      if (rm && rm.shortages) alerts.push({ key: 'rm_short', level: 'crit', n: rm.shortages, text: 'raw material shortage(s) against open orders', href: '#rm/dashboard' });
      if (rm && rm.low.length) alerts.push({ key: 'rm_low', level: 'warn', n: rm.low.length, text: 'material(s) below their minimum stock', href: '#rm/stock' });
      if (delays && delays.count) alerts.push({ key: 'delay', level: 'warn', n: delays.count, text: 'planned production line(s) from this or last week still have CBM left to produce', href: '#plan/week' });
      if (disp && disp.ready_orders) alerts.push({ key: 'dispatch', level: 'info', n: disp.ready_orders, text: 'sales order(s) packed and waiting to be dispatched', href: '#dispatch/new' });
      if (fg && fg.nonpacked.pcs > 0 && sec.packing) alerts.push({ key: 'pack', level: 'info', n: fg.nonpacked.pcs, text: 'non-packed finished goods pcs waiting to be packed', href: '#pack/entry' });
      if (ver && (ver.status === 'Overdue' || ver.level === 'at_risk' || ver.level === 'due_soon')) alerts.push({ key: 'verify', level: ver.status === 'Overdue' || ver.level === 'at_risk' ? 'crit' : 'warn', n: 0, text: 'Stock verification: ' + (ver.status === 'Overdue' ? 'overdue' : ver.level === 'at_risk' ? 'at risk this week' : 'due soon'), href: '#fg/verify' });
      if (fg && fg.critical_lots) alerts.push({ key: 'ageing', level: 'info', n: fg.critical_lots, text: 'finished goods lot(s) aged 91+ days — review, not proof of damage', href: '#fg/ageing' });

      alerts.sort(function (a, b) { var r = { crit: 0, warn: 1, info: 2 }; return r[a.level] - r[b.level]; });
      /* department progress: Planned only where the application holds a plan (Weekly Schedule: resin CBM, cutting pcs). Packing and dispatch have no plan, so Planned is null (screen: "Not planned")
         and Balance is the work still waiting as of now (non-packed FG; pending dispatch pcs). Resin block CBM, cutting pcs and packing/dispatch pcs are never mixed. */
      var pg = {
        resin: { unit: 'CBM', planned: cur.resin_planned_cbm > 0 ? cur.resin_planned_cbm : null, actual: cur.resin_actual_cbm, balance: cur.resin_planned_cbm > 0 ? fix(Math.max(0, cur.resin_planned_cbm - cur.resin_actual_cbm)) : null },
        cutting: { unit: 'pcs', planned: cur.cut_planned_pcs > 0 ? cur.cut_planned_pcs : null, actual: cur.cut_pcs, balance: cur.cut_planned_pcs > 0 ? Math.max(0, cur.cut_planned_pcs - cur.cut_pcs) : null },
        packing: { unit: 'pcs', planned: null, actual: cur.packed_pcs, balance: fg ? fg.nonpacked.pcs : null, balance_note: 'Non-packed finished goods waiting to be packed (as of now)' },
        dispatch: { unit: 'pcs', planned: null, actual: cur.dispatched_pcs, balance: disp ? disp.pending_pcs : null, balance_note: 'Ordered pieces not yet dispatched (as of now)' }
      };
      return { progress: pg, today: today, generated_at: ctx.now(), period: { preset: preset, start: start, end: end, days: days }, previous: { start: pstart, end: pend }, trend_granularity: gran,
        sections: { sales: !!sec.sales, production: !!sec.production, rm: !!sec.rm, packing: !!sec.packing, dispatch: !!sec.dispatch, fg: !!sec.fg, planning: planOn && !!can('plan.week.get') }, planning_enabled: planOn, errors: errors,
        period_values: cur, previous_values: prv, change_pct: chg, today_values: td, trend: trend, resin_lines: lines,
        orders: orders, raw_material: rm, fg: fg, verification: ver, dispatch: disp, packing: packNow, delays: delays, alerts: alerts };
    });
  });
})();
