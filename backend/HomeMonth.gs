/**
 * VGSIPL — HomeMonth.gs
 * Command Centre, monthly view (home.month). ONE READ-ONLY summary: it owns no table and writes nothing (no stock, ledger, audit or status change).
 * Period figures follow the selected month; balances (pending orders / amount, alerts) are always AS OF NOW and are labelled so.
 *
 * Money: Sales_Order_Pads carry quantity, cbm, rate_per_cbm and amount per order line. The ERP stores no GST, so every amount is the stored line amount
 * (no tax is added or removed). A dispatched piece is valued at ITS order line: the packing detail's size is matched to the order's pad line (same
 * length × width × thickness, same pad type preferred). A dispatch line that cannot be matched is valued at that order's average price per piece and is
 * counted in `money.fallback_pcs`; a stock (non-order) dispatch has no order rate, so it is never priced and is counted in `money.unpriced_dispatches`.
 * Orders: unique Sales Order ids, cancelled orders excluded. Pending = ordered − dispatched per order line, never "month order value − all dispatch value".
 * Production: Resin = Verified block CBM; Cutting = non-draft entries (the Cutting module has no separate Verified state); Packing = not Draft / Cancelled;
 * Dispatch = Confirmed. These are independent monthly outputs, not the same batches. CBM and pcs are never mixed; block CBM and pad CBM are never added.
 * Scrap % = Σ(block − ready) ÷ Σ block over Verified entries that recorded Ready CBM, ONLY under the scrap definition an Admin has confirmed; otherwise "Data Unavailable".
 * Sections are returned only when the caller may use the matching department action (server-side); an unauthorised section is null, never hidden.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.HOMEM = VGS.HOMEM || {};
VGS.HOMEM.ACCESS = { 'home.month': ['Admin', 'Sales', 'Viewer', 'Stores', 'Planning'] };
(function () {
  function install() { if (VGS._homeMInstalled) return; VGS._homeMInstalled = true; var k; for (k in VGS.HOMEM.ACCESS) VGS.ACCESS[k] = VGS.HOMEM.ACCESS[k]; }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX;
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function num(v) { var n = Number(v); return n === n ? n : 0; }
  function T(ctx, n) { return X.T(ctx, n); }
  function bad(path, msg) { throw VGS.Err('VALIDATION', msg, [{ path: path, message: msg }]); }
  function dms(s) { return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)); }
  function ds(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function monthEnd(m) { return ds(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)); }
  function inR(d, a, b) { return !!d && d >= a && d <= b; }
  function allowed(user, a) { return VGS.ACC && VGS.ACC.allowed ? !!VGS.ACC.allowed(user, a) : !!VGS.can(user.role, a); }
  function call(ctx, user, name, p) { return VGS.handlers[name].fn(ctx, user, p || {}); }
  function dimKey(l, w, t) { return fix(num(l)) + 'x' + fix(num(w)) + 'x' + fix(num(t)); }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('home.month', false, function (ctx, user, p) {
      p = p || {};
      var today = X.today(ctx), month = S(p.month, 7) || today.slice(0, 7), m = /^(\d{4})-(\d{2})$/.exec(month);
      if (!m || +m[2] < 1 || +m[2] > 12) bad('month', 'Choose a valid month and year.');
      var start = month + '-01', end = monthEnd(month), days = +end.slice(8, 10), errors = {}, can = {}, sec = {};
      ['orders.list', 'disp.dash', 'prod.resin.report', 'prod.cut.report', 'pack.report', 'rm.st.low', 'rm.rc.variances', 'fgv.status'].forEach(function (a) { can[a] = allowed(user, a); });
      var guard = function (name, ok, fn) { if (!ok) { sec[name] = false; return null; } try { var r = fn(); sec[name] = true; return r; } catch (e) { errors[name] = (e && e.message) || 'This section could not be loaded.'; sec[name] = false; return null; } };

      /* ---------- orders and their lines (current items version), dispatch lines at order-line level ---------- */
      var orders = {}, padsBy = {}, liveIds = [];
      var salesOk = can['orders.list'], dispOk = can['disp.dash'];
      if (salesOk) {
        T(ctx, 'Sales_Orders').all().forEach(function (o) { if (o.status === 'Cancelled') return; orders[o.order_id] = o; liveIds.push(o.order_id); });
        T(ctx, 'Sales_Order_Pads').all().forEach(function (pd) { var o = orders[pd.order_id]; if (!o || pd.items_version !== o.items_version) return; (padsBy[pd.order_id] = padsBy[pd.order_id] || []).push(pd); });
      }
      var heads = {}, confirmed = [];
      if (dispOk || salesOk) T(ctx, 'Dispatch_Entries').all().forEach(function (h) { if (h.status === VGS.DSP.ST.CONFIRMED) { heads[h.dispatch_id] = h; confirmed.push(h); } });
      var details = {}; T(ctx, 'Packing_Entry_Details').all().forEach(function (d) { details[d.packing_detail_id] = d; });
      var money = { fallback_pcs: 0, unpriced_dispatches: 0, basis: 'Stored sales-order line amounts. The ERP stores no GST, so no tax is added or removed.' };
      var padDisp = {}, ordDisp = {}, ordDispAvgPcs = {}, entryAmt = {}, entryOrderPcs = {};
      function avgPrice(id) { var o = orders[id], pads = padsBy[id] || [], q = 0; pads.forEach(function (x) { q += num(x.quantity); }); return q > 0 ? num(o.total_amount) / q : 0; }
      function unitOf(pd) { return num(pd.quantity) > 0 ? num(pd.amount) / num(pd.quantity) : 0; }
      if (salesOk) T(ctx, 'Packing_Dispatch_Lines').all().forEach(function (l) {
        var h = heads[l.dispatch_entry_id]; if (!h || l.state !== 'Active' || !h.order_id || !orders[h.order_id]) return;
        var d = details[l.packing_detail_id], pads = padsBy[h.order_id] || [], pcs = num(l.dispatched_pcs), hit = null, k;
        if (d) { k = dimKey(d.length_mm, d.width_mm, d.thickness_mm); pads.forEach(function (x) { if (dimKey(x.length_mm, x.width_mm, x.thickness_mm) !== k) return; if (!hit || (x.pad_type === d.component && hit.pad_type !== d.component)) hit = x; }); }
        var amt;
        if (hit) { padDisp[hit.pad_line_id] = (padDisp[hit.pad_line_id] || 0) + pcs; amt = pcs * unitOf(hit); }
        else { ordDispAvgPcs[h.order_id] = (ordDispAvgPcs[h.order_id] || 0) + pcs; amt = pcs * avgPrice(h.order_id); money.fallback_pcs += pcs; }
        ordDisp[h.order_id] = (ordDisp[h.order_id] || 0) + pcs; entryAmt[h.dispatch_id] = (entryAmt[h.dispatch_id] || 0) + amt; entryOrderPcs[h.dispatch_id] = (entryOrderPcs[h.dispatch_id] || 0) + pcs;
      });
      function orderPcs(id) { var q = 0; (padsBy[id] || []).forEach(function (x) { q += num(x.quantity); }); return q; }
      function orderStatus(id) { var q = orderPcs(id), d = ordDisp[id] || 0; return q > 0 && d >= q ? 'full' : d > 0 ? 'part' : 'none'; }
      function pendingAmt(id) { var t = 0; (padsBy[id] || []).forEach(function (x) { t += Math.max(0, num(x.quantity) - (padDisp[x.pad_line_id] || 0)) * unitOf(x); }); t -= (ordDispAvgPcs[id] || 0) * avgPrice(id); return Math.max(0, t); }

      /* ---------- A. business KPIs ---------- */
      var kpi = guard('orders', salesOk, function () {
        var inMonth = liveIds.filter(function (id) { return inR(orders[id].order_date, start, end); }), amount = 0, pend = 0, pendAmt = 0, cohort = { none: 0, part: 0, full: 0 };
        inMonth.forEach(function (id) { amount += num(orders[id].total_amount); cohort[orderStatus(id)]++; });
        liveIds.forEach(function (id) { var q = orderPcs(id); if (q > 0 && (ordDisp[id] || 0) < q) { pend++; pendAmt += pendingAmt(id); } });
        var dOrders = {}, dAmt = 0;
        confirmed.forEach(function (h) { if (!inR(h.dispatch_date, start, end)) return; if (h.order_id && orders[h.order_id]) { dOrders[h.order_id] = 1; dAmt += entryAmt[h.dispatch_id] || 0; } else money.unpriced_dispatches++; });
        return { total_orders: inMonth.length, pending_orders: pend, orders_dispatched: Object.keys(dOrders).length, order_amount: fix(amount), dispatch_amount: fix(dAmt), pending_amount: fix(pendAmt), cohort: cohort };
      });
      if (kpi && !dispOk) { kpi.orders_dispatched = null; kpi.dispatch_amount = null; }

      /* ---------- B. production summary and daily trend ---------- */
      var day = {}, i; for (i = 1; i <= days; i++) { var dd = month + '-' + (i < 10 ? '0' : '') + i; day[dd] = { date: dd, resin_cbm: 0, cut_cbm: 0, cut_pcs: 0, pack_cbm: 0, pack_pcs: 0, disp_cbm: 0, disp_pcs: 0 }; }
      var prod = { resin: null, cutting: null, packing: null, dispatch: null, scrap: { pct: null, available: false, note: '' } };
      guard('resin', can['prod.resin.report'], function () {
        var t = 0, rr = call(ctx, user, 'prod.resin.report', { mode: 'custom', start: start, end: end, filters: { status: 'Verified' } }).rows; rr.forEach(function (r) { if (day[r.date]) { day[r.date].resin_cbm = fix(day[r.date].resin_cbm + num(r.block_cbm)); t += num(r.block_cbm); } });
        prod.resin = { cbm: fix(t), entries: rr.length };
        var formula = VGS.PROD && VGS.PROD.scrapFormula ? VGS.PROD.scrapFormula(ctx) : '', blk = 0, scr = 0, n = 0;
        if (formula === 'block_ready') { T(ctx, 'Resin_Production_Entries').all().forEach(function (e) { if (e.status !== 'Verified' || !inR(e.production_date, start, end) || !e.ready_cbm_set || !(num(e.block_cbm) > 0)) return; blk += num(e.block_cbm); scr += num(e.block_cbm) - num(e.ready_cbm); n++; });
          if (blk > 0) prod.scrap = { pct: fix(scr / blk * 100), available: true, scrap_cbm: fix(scr), block_cbm: fix(blk), entries: n, note: 'Weighted: Σ(block − ready) ÷ Σ block over Verified entries that recorded Ready CBM.' };
          else prod.scrap.note = 'No Verified resin entry in this month recorded Ready CBM.'; }
        else prod.scrap.note = 'The scrap definition has not been confirmed by an Admin, so no scrap % is shown.';
        return true;
      });
      guard('cutting', can['prod.cut.report'], function () {
        var seen = {}, c = 0, q = 0; call(ctx, user, 'prod.cut.report', { mode: 'custom', start: start, end: end, filters: {} }).rows.forEach(function (r) { if (seen[r.entry_id]) return; seen[r.entry_id] = 1; if (!day[r.date]) return; day[r.date].cut_cbm = fix(day[r.date].cut_cbm + num(r.entry_cbm)); day[r.date].cut_pcs += num(r.entry_pieces); c += num(r.entry_cbm); q += num(r.entry_pieces); });
        prod.cutting = { cbm: fix(c), pcs: q }; return true;
      });
      guard('packing', can['pack.report'], function () {
        var c = 0, q = 0; T(ctx, 'Packing_Entries').all().forEach(function (e) { if (!VGS.PAK.live(e) || !day[e.packing_date]) return; var d = day[e.packing_date]; d.pack_cbm = fix(d.pack_cbm + num(e.total_pad_cbm)); d.pack_pcs += num(e.total_pcs); c += num(e.total_pad_cbm); q += num(e.total_pcs); });
        prod.packing = { cbm: fix(c), pcs: q }; return true;
      });
      guard('dispatch', dispOk, function () {
        var c = 0, q = 0; confirmed.forEach(function (h) { if (!day[h.dispatch_date]) return; var d = day[h.dispatch_date]; d.disp_cbm = fix(d.disp_cbm + num(h.total_pad_cbm)); d.disp_pcs += num(h.total_pads); c += num(h.total_pad_cbm); q += num(h.total_pads); });
        prod.dispatch = { cbm: fix(c), pcs: q }; return true;
      });
      var trend = Object.keys(day).sort().map(function (k) { return day[k]; });

      /* ---------- C. top 3 parties, grouped by customer id ---------- */
      function rank(map, f) { return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b[f] - a[f] || (a.name < b.name ? -1 : 1); }).slice(0, 3).map(function (x, n) { return { rank: n + 1, customer_id: x.id, name: x.name, cbm: fix(x.cbm), amount: x.amount === null ? null : fix(x.amount) }; }); }
      var tops = { order: null, dispatch: null };
      if (salesOk) { var om = {}; liveIds.forEach(function (id) { var o = orders[id]; if (!inR(o.order_date, start, end)) return; var k = o.customer_id || ('n:' + o.customer_name), x = om[k] = om[k] || { id: o.customer_id || '', name: o.customer_name, cbm: 0, amount: 0 }; x.cbm += num(o.total_cbm); x.amount += num(o.total_amount); });
        tops.order = { by_amount: rank(om, 'amount'), by_cbm: rank(om, 'cbm'), parties: Object.keys(om).length }; }
      if (dispOk) { var dm = {}; confirmed.forEach(function (h) { if (!inR(h.dispatch_date, start, end)) return; var k = h.customer_id || ('n:' + h.party_name), x = dm[k] = dm[k] || { id: h.customer_id || '', name: h.party_name, cbm: 0, amount: 0, priced: false }; x.cbm += num(h.total_pad_cbm); if (h.order_id && orders[h.order_id]) { x.amount += entryAmt[h.dispatch_id] || 0; x.priced = true; } });
        Object.keys(dm).forEach(function (k) { if (!dm[k].priced) dm[k].amount = null; }); var dmA = {}; Object.keys(dm).forEach(function (k) { dmA[k] = Object.assign({}, dm[k], { amount: dm[k].amount === null ? -1 : dm[k].amount }); });
        tops.dispatch = { by_amount: rank(dmA, 'amount').map(function (r) { if (r.amount !== null && r.amount < 0) r.amount = null; return r; }), by_cbm: rank(dm, 'cbm'), parties: Object.keys(dm).length }; }

      /* ---------- D. Attention Required: current unresolved conditions, independent of the selected month ---------- */
      var alerts = [];
      function add(key, title, text, n, level, href, ok) { alerts.push({ key: key, title: title, text: text, n: ok === false ? null : n, level: n > 0 ? level : 'none', href: href, available: ok !== false }); }
      var overdue = 0; if (salesOk) liveIds.forEach(function (id) { var o = orders[id], q = orderPcs(id); if (q > 0 && (ordDisp[id] || 0) < q && o.expected_delivery_date && o.expected_delivery_date < today) overdue++; });
      add('overdue', 'Overdue Orders', 'Orders past expected delivery date', overdue, 'crit', '#sales/orders', salesOk);
      var low = guard('rm_low', can['rm.st.low'], function () { var c = call(ctx, user, 'rm.st.low', { mode: 'daily', date: today }).counts; return c.low + c.out; });
      add('rm_short', 'Raw Material Shortage', 'Materials below minimum stock level', low || 0, 'warn', '#rm/stock/alerts', can['rm.st.low'] && low !== null);
      var pendDisp = guard('pend_disp', dispOk, function () { return call(ctx, user, 'disp.dash', { lite: true }).kpi.ready_orders; });
      add('pend_dispatch', 'Pending Dispatch', 'Packed orders awaiting dispatch', pendDisp || 0, 'warn', '#dispatch/new', dispOk && pendDisp !== null);
      var rec = guard('rm_rec', can['rm.rc.variances'], function () { var c = call(ctx, user, 'rm.rc.variances', {}).counts; return c.shortages + c.excesses + c.pending + c.partial; });
      add('rm_rec', 'RM Reconciliation', 'Unresolved physical stock variance', rec || 0, 'warn', '#rm/reconciliation', can['rm.rc.variances'] && rec !== null);
      var ver = guard('verify', can['fgv.status'], function () { var s = call(ctx, user, 'fgv.status', {}); return { due: s.status === 'Overdue' || s.level === 'at_risk' || s.level === 'due_soon', overdue: s.status === 'Overdue' || s.level === 'at_risk', hint: s.hint || s.status }; });
      add('verify', 'Stock Verification', ver && ver.hint ? ver.hint : 'Verification task pending this week', ver && ver.due ? 1 : 0, ver && ver.overdue ? 'crit' : 'warn', '#fg/verify', can['fgv.status'] && ver !== null);

      return { month: month, start: start, end: end, today: today, generated_at: ctx.now(), is_current: month === today.slice(0, 7), sections: sec, errors: errors, kpi: kpi, production: prod, trend: trend, top: tops, alerts: alerts,
        attention_items: alerts.filter(function (a) { return a.n > 0; }).length, money: money, notes: { as_of_now: ['pending_orders', 'pending_amount', 'alerts'], gst: 'No GST is stored in the ERP; amounts are the stored order-line amounts.' } };
    });
  });
})();
