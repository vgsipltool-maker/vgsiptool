/**
 * VGSIPL Dispatch Department — ProdDispatch.gs
 * Dispatch Dashboard, New Dispatch Entry, Order-Wise Dispatch Status, Dispatch Register, Dispatch Reports.
 *
 * One source of truth, no duplicate records:
 *   - Cartons shipped        = Packing_Dispatch_Lines (the ledger the Packing Department already reads: it is what lowers "available outboxes"). A dispatch is one header row
 *                              (Dispatch_Entries: who ordered, who receives, vehicle, totals) plus its ledger lines (dispatch_entry_id = dispatch_id).
 *   - Finished goods stock   = Ready-for-Dispatch packing entries that belong to no Sales Order (Daily Production / stock). There is no separate inventory module; entries that belong to an
 *                              order are RESERVED for that order and can only go on that order's dispatch. A stock dispatch must name a Sales Order and a size that order still needs.
 *   - Order dispatch status  = derived (Pending / Partially / Fully Dispatched) from the confirmed ledger lines against the order's pad lines, size by size. Nothing is written to Sales_Orders.
 *   - Reports / register     = the confirmed dispatch lines. Cancelled dispatches stay on file (marked Cancelled) and never count.
 * Reads never write. Sales, Raw Material, Resin and Cutting tables are only ever read. Cartons are real cartons: full cartons plus at most one partial carton per size with its real piece count;
 * overriding a carton size changes the CBM of that dispatch only and never the pieces or cartons that exist.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.PAK = VGS.PAK || {};
VGS.DSP = VGS.DSP || {};

VGS.DSP.SCHEMA = {
  Dispatch_Entries: ['dispatch_id', 'dispatch_date', 'month', 'source_type', 'order_id', 'customer_id', 'party_name', 'brand_name', 'customer_po', 'consignee_name', 'delivery_address', 'delivery_city',
    'contact_person', 'contact_phone', 'delivery_override', 'delivery_override_reason', 'original_delivery_json', 'packing_override', 'packing_override_reason', 'packing_override_json',
    'total_pads', 'total_outboxes', 'total_pad_cbm', 'total_outbox_cbm', 'vehicle_no', 'transporter', 'driver_name', 'driver_mobile', 'lr_gr_no', 'invoice_no', 'challan_no', 'transport_mode', 'remarks',
    'status', 'cancel_reason', 'cancelled_by', 'cancelled_at', 'request_id', 'version', 'created_by', 'created_by_id', 'created_at']
};
VGS.DSP.NUMERIC = { total_pads: 1, total_outboxes: 1, total_pad_cbm: 1, total_outbox_cbm: 1 };
VGS.DSP.SOURCES = ['Packed Orders', 'Finished Goods Stock'];
VGS.DSP.MODES = ['Road', 'Rail', 'Air', 'Sea', 'Courier', 'Customer pickup'];
VGS.DSP.ST = { CONFIRMED: 'Confirmed', CANCELLED: 'Cancelled' };

(function () {
  function install() {
    if (VGS._dspInstalled) return; VGS._dspInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer';
    for (k in VGS.DSP.SCHEMA) VGS.SCHEMA[k] = VGS.DSP.SCHEMA[k];
    for (k in VGS.DSP.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = { 'disp.dash': [A, ST, P, V], 'disp.source': [A, ST, P], 'disp.orders': [A, ST, P, V], 'disp.order.get': [A, ST, P, V], 'disp.register': [A, ST, P, V], 'disp.get': [A, ST, P, V],
      'disp.rpt': [A, ST, P, V], 'disp.confirm': [A, ST, P], 'disp.cancel': [A, ST, P] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, PK = VGS.PAK, D = VGS.DSP, U = function () { return VGS.util; };
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function isInt(n) { return isFinite(n) && Math.floor(n) === n; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function pct(a, b) { return b > 0 ? Math.round(Math.min(100, Math.max(0, (a / b) * 100)) * 100) / 100 : 0; }
  function uniq(list) { var o = {}, out = []; list.forEach(function (v) { if (v && !o[v]) { o[v] = 1; out.push(v); } }); return out; }
  function addDays(s, n) { return new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10); }
  function weekStart(s) { var dow = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay(); return addDays(s, -((dow + 6) % 7)); }
  function monthEnd(m) { return new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10); }
  function audit(ctx, user, id, list) { VGS.audit(ctx, user, list.map(function (a) { a.module = 'Dispatch'; a.ref_type = 'Dispatch'; a.ref_id = id; return a; })); }
  var PEND = 'Pending Dispatch', PART = 'Partially Dispatched', FULL = 'Fully Dispatched';
  function sizeText(r) { return r.component + ' ' + r.length_mm + '×' + r.width_mm + '×' + r.thickness_mm; }
  function parse(s) { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } }

  /* ================================================================ one read of everything, then computed in memory ================================================================ */
  function world(ctx) {
    var w = { orders: {}, list: [], cust: {}, ents: {}, dets: {}, detById: {}, heads: {}, hl: {}, disp: PK.dispatched(ctx), holds: {} };
    T(ctx, 'Customers').all().forEach(function (c) { w.cust[c.customer_id] = c; });
    T(ctx, 'Sales_Orders').all().forEach(function (o) { w.orders[o.order_id] = o; w.list.push(o); });
    T(ctx, 'Packing_Entries').all().forEach(function (e) { w.ents[e.packing_entry_id] = e; });
    T(ctx, 'Packing_Entry_Details').all().forEach(function (d) { w.detById[d.packing_detail_id] = d; (w.dets[d.packing_entry_id] = w.dets[d.packing_entry_id] || []).push(d); });
    Object.keys(w.dets).forEach(function (k) { w.dets[k].sort(function (a, b) { return a.row_no - b.row_no; }); });
    T(ctx, 'Dispatch_Entries').all().forEach(function (h) { w.heads[h.dispatch_id] = h; });
    T(ctx, 'Packing_Dispatch_Lines').all().forEach(function (l) { (w.hl[l.dispatch_entry_id] = w.hl[l.dispatch_entry_id] || []).push(l); });
    // what each order has had dispatched, by pad size (confirmed dispatches only; a ledger line with no header counts for its packing entry's order)
    w.dispByOrder = {}; w.packedByOrder = {}; w.stock = {};
    Object.keys(w.hl).forEach(function (id) {
      var h = w.heads[id]; if (h && h.status !== D.ST.CONFIRMED) return;
      w.hl[id].forEach(function (l) {
        if (l.state !== 'Active') return;
        var d = w.detById[l.packing_detail_id], e = w.ents[l.packing_entry_id]; if (!d || !e) return;
        var oid = h ? h.order_id : e.order_id; if (!oid) return;
        var o = w.dispByOrder[oid] = w.dispByOrder[oid] || {}, k = PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm), b = o[k] = o[k] || { pcs: 0 }; b.pcs += l.dispatched_pcs;
      });
    });
    Object.keys(w.ents).forEach(function (id) {
      var e = w.ents[id]; if (!PK.live(e) || !e.order_id) return;
      (w.dets[id] || []).forEach(function (d) { var o = w.packedByOrder[e.order_id] = w.packedByOrder[e.order_id] || {}, k = PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm), b = o[k] = o[k] || { pcs: 0 }; b.pcs += d.packed_pcs; });
    });
    T(ctx, 'Packing_Status_Log').all().forEach(function (l) { if (l.to_status === PK.ST.HOLD) w.holds[l.packing_entry_id] = l.reason; });
    return w;
  }
  function customerOf(w, o) { var s = parse(o.customer_snapshot_json), c = w.cust[o.customer_id] || {}; return { brand_name: s.brand_name || c.brand_name || '', city: s.city || c.city || '', contact_person: s.contact_person || c.contact_person || '', phone: s.phone || c.phone || '' }; }
  /** The consignee, address and contact a Sales Order implies. The order has one delivery address; the receiving party defaults to the ordering party, and the city and contact come from the order's customer details. */
  function defaultsOf(w, o) { var c = customerOf(w, o); return { consignee_name: o.customer_name || '', delivery_address: o.delivery_address || '', delivery_city: c.city, contact_person: c.contact_person, contact_phone: c.phone }; }
  function orderCalc(ctx, w, o) {
    var pads = PK.orderPads(ctx, o), packed = PK.lineBalances(pads, w.packedByOrder[o.order_id] || {}), sent = PK.lineBalances(pads, w.dispByOrder[o.order_id] || {}), lines = [], ordered = 0, pk = 0, ds = 0, pending = 0, ppending = 0, byKey = {};
    sent.forEach(function (b, i) {
      var p = b.pm.pad, pkd = packed[i].packed, line = { pad_line_id: p.pad_line_id, key: b.key, model_name: b.pm.model_name, component: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm, resin: b.pm.resin,
        ordered_pcs: b.ordered, packed_pcs: pkd, dispatched_pcs: b.packed, pending_pcs: Math.max(0, b.ordered - b.packed), pack_pending_pcs: Math.max(0, b.ordered - pkd) };
      line.progress = pct(Math.min(b.packed, b.ordered), b.ordered); line.status = b.packed <= 0 ? PEND : b.packed >= b.ordered ? FULL : PART; lines.push(line);
      ordered += b.ordered; pk += pkd; ds += b.packed; pending += line.pending_pcs; ppending += line.pack_pending_pcs;
      var q = byKey[b.key] = byKey[b.key] || { ordered: 0, dispatched: 0, pending: 0 }; q.ordered += b.ordered; q.pending += line.pending_pcs;
    });
    Object.keys(byKey).forEach(function (k) { byKey[k].dispatched = (w.dispByOrder[o.order_id] && w.dispByOrder[o.order_id][k]) ? w.dispByOrder[o.order_id][k].pcs : 0; byKey[k].pending = Math.max(0, byKey[k].ordered - byKey[k].dispatched); });
    var c = customerOf(w, o), df = defaultsOf(w, o);
    return { order_id: o.order_id, order_date: o.order_date, customer_id: o.customer_id, party_name: o.customer_name, brand_name: c.brand_name, customer_po: o.customer_po || '', order_status: o.status, consignee_name: df.consignee_name,
      delivery_address: df.delivery_address, delivery_city: df.delivery_city, contact_person: df.contact_person, contact_phone: df.contact_phone, expected_date: o.committed_dispatch_date || o.expected_delivery_date || '',
      lines: lines, by_key: byKey, ordered_pcs: ordered, packed_pcs: pk, dispatched_pcs: ds, pending_pcs: pending, completion: pct(ordered - pending, ordered),
      packing_status: !lines.length || pk <= 0 ? 'Not Started' : ppending === 0 ? 'Fully Packed' : 'Partially Packed', status: !lines.length || ds <= 0 ? PEND : pending === 0 ? FULL : PART };
  }
  function readyEntries(w) {   // Ready for Dispatch entries that still have cartons in the warehouse
    var out = [];
    Object.keys(w.ents).forEach(function (id) {
      var e = w.ents[id], det = w.dets[id] || [], r = PK.readiness(e, det, w.disp, w.holds[id] || ''); if (!r.dispatchable) return;
      out.push({ e: e, det: det, r: r });
    });
    out.sort(function (a, b) { return cmp(a.e.packing_date, b.e.packing_date) || cmp(a.e.packing_entry_id, b.e.packing_entry_id); });
    return out;
  }
  function lineOf(w, d, e, extra) {
    var b = PK.detailBalance(d, w.disp.byDetail);
    return Object.assign({ packing_detail_id: d.packing_detail_id, packing_entry_id: d.packing_entry_id, source_id: e.source_id, packing_date: e.packing_date, order_id: e.order_id, component: d.component, length_mm: d.length_mm, width_mm: d.width_mm,
      thickness_mm: d.thickness_mm, resin: d.resin, flute: d.flute, gsm: d.gsm, packed_pcs: d.packed_pcs, pads_per_outbox: d.pads_per_outbox, partial_pads: d.partial_pads, outbox_length_mm: d.outbox_length_mm, outbox_width_mm: d.outbox_width_mm,
      outbox_height_mm: d.outbox_height_mm, remaining_full: b.remaining_full, remaining_partial: b.remaining_partial, remaining_boxes: b.remaining_boxes, remaining_pcs: b.remaining_pcs, remaining_cbm: b.remaining_cbm }, extra || {});
  }
  function match(q, list) { q = U().key(q); if (!q) return true; return list.some(function (v) { return U().key(v).indexOf(q) >= 0; }); }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    /* ---------------------------------------------------------------- Dashboard ---------------------------------------------------------------- */
    reg('disp.dash', false, function (ctx, user, p) {
      var f = { q: S(p.q, 60), city: S(p.city, 60), status: S(p.status, 30), start: S(p.start, 10), end: S(p.end, 10) }, errs = [];
      if (f.status && [PEND, PART, FULL].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose Pending, Partially or Fully Dispatched.');
      if (f.start && !U().isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !U().isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.');
      var tr = { mode: S(p.tmode, 10) || 'monthly', metric: S(p.tmetric, 10) || 'pads', month: S(p.tmonth, 7), start: S(p.tstart, 10), end: S(p.tend, 10) };
      if (['daily', 'weekly', 'monthly', 'custom'].indexOf(tr.mode) < 0) X.err(errs, 'tmode', 'Choose daily, weekly, monthly or custom.');
      if (['pads', 'outboxes', 'cbm', 'entries'].indexOf(tr.metric) < 0) X.err(errs, 'tmetric', 'Choose a trend metric from the list.');
      _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); }
      var today = X.today(ctx); if (!/^\d{4}-\d{2}$/.test(tr.month)) tr.month = today.slice(0, 7);
      if (tr.mode === 'custom') {
        if (!U().isDate(tr.start) || !U().isDate(tr.end)) { X.err(errs, 'tstart', 'Enter both dates for a custom trend.'); _checkErrs(errs); }
        if (tr.start > tr.end) { X.err(errs, 'tstart', 'The trend From date cannot be later than the To date.'); _checkErrs(errs); }
        if ((Date.parse(tr.end) - Date.parse(tr.start)) / 86400000 > 366) { X.err(errs, 'tend', 'A custom trend can cover at most one year.'); _checkErrs(errs); }
      }
      var w = world(ctx), calc = {}, open = 0, pendingPcs = 0, ready = readyEntries(w), cal = function (o) { return calc[o.order_id] || (calc[o.order_id] = orderCalc(ctx, w, o)); };
      function orderOk(o, c, ignoreStatus, skipQ) {   // the dashboard filters, applied to one Sales Order
        if (f.q && !skipQ && !match(f.q, [o.order_id, o.customer_name, c.consignee_name, c.delivery_city, c.brand_name, c.customer_po])) return false;
        if (f.city && U().key(c.delivery_city).indexOf(U().key(f.city)) < 0) return false;
        if (f.start && (o.order_date || '') < f.start) return false; if (f.end && (o.order_date || '') > f.end) return false;
        if (!ignoreStatus && f.status && c.status !== f.status) return false; return true;
      }
      var cities = {}, flow = { pending: 0, partial: 0, full: 0 }, okAll = {};
      w.list.forEach(function (o) {
        if (o.status === 'Cancelled') return; var c = cal(o);
        if (c.delivery_city) cities[c.delivery_city] = 1;
        if (c.lines.length && c.status !== FULL) { open++; pendingPcs += c.pending_pcs; }
        if (c.lines.length && orderOk(o, c, true)) { okAll[o.order_id] = 1; flow[c.status === FULL ? 'full' : c.status === PART ? 'partial' : 'pending']++; }
      });
      var kpi = { open_orders: open, ready_orders: 0, ready_outboxes: 0, stock_pcs: 0, pending_pcs: pendingPcs, dispatched_pcs: 0, dispatched_cbm: 0, dispatched_outbox_cbm: 0, entries: 0,
        fg_pcs: 0, fg_packed_pcs: 0, fg_unpacked_pcs: 0, fg_allocated_pcs: 0, fg_available_pcs: 0 }, orderSet = {}, packed = [], stock = [], stockPcs = {};
      ready.forEach(function (x) {
        var e = x.e; kpi.ready_outboxes += x.r.available_boxes;
        if (e.order_id) {
          orderSet[e.order_id] = 1; var o = w.orders[e.order_id]; if (!o || o.status === 'Cancelled') return; var c = cal(o);
          var sizes = x.det.map(function (d) { return lineOf(w, d, e); }).filter(function (l) { return l.remaining_boxes > 0; }), mn = [];
          sizes.forEach(function (s) { var k = PK.padKey(s.component, s.length_mm, s.width_mm, s.thickness_mm); c.lines.forEach(function (ln) { if (ln.key === k && ln.model_name && mn.indexOf(ln.model_name) < 0) mn.push(ln.model_name); }); s.model_name = ''; c.lines.forEach(function (ln) { if (ln.key === k && !s.model_name) s.model_name = ln.model_name || ''; }); });
          var row = { packing_entry_id: e.packing_entry_id, packing_date: e.packing_date, order_id: o.order_id, order_date: o.order_date, party_name: o.customer_name, brand_name: c.brand_name, consignee_name: c.consignee_name, delivery_city: c.delivery_city,
            model_name: mn.join(' / '), sizes: sizes, ordered_pcs: c.ordered_pcs, packed_pcs: c.packed_pcs, dispatched_pcs: c.dispatched_pcs, available_pcs: x.r.available_pcs, ready_outboxes: x.r.available_boxes, available_outbox_cbm: x.r.available_cbm,
            expected_date: c.expected_date, dispatch_status: c.status, readiness_status: x.r.dispatched_boxes > 0 ? 'Partially Dispatched' : 'Ready for Dispatch' };
          if (!orderOk(o, c, false, true)) return; if (f.q && !match(f.q, [row.packing_entry_id, row.model_name]) && !match(f.q, [o.order_id, o.customer_name, c.consignee_name, c.delivery_city, c.brand_name, c.customer_po])) return;
          packed.push(row);
        } else {
          x.det.forEach(function (d) {
            var l = lineOf(w, d, e); if (l.remaining_boxes <= 0) return; kpi.stock_pcs += l.remaining_pcs; var k = PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm); stockPcs[k] = (stockPcs[k] || 0) + l.remaining_pcs;
            var row = Object.assign(l, { stock_id: d.packing_detail_id, batch_id: e.source_id, available_pcs: l.remaining_pcs, location: '', reserved_for: '' });
            if (f.q && !match(f.q, [row.packing_entry_id, row.batch_id, row.component, sizeText(row), row.resin, row.flute])) return; stock.push(row);
          });
        }
      });
      kpi.ready_orders = Object.keys(orderSet).filter(function (id) { var o = w.orders[id]; return o && o.status !== 'Cancelled'; }).length;
      var parties = [];
      w.list.forEach(function (o) {
        if (o.status === 'Cancelled') return; var c = cal(o); if (!c.lines.length) return;
        var left = {}, avail = 0; Object.keys(stockPcs).forEach(function (k) { left[k] = stockPcs[k]; });
        c.lines.forEach(function (l) { var take = Math.min(l.pending_pcs, left[l.key] || 0); left[l.key] = (left[l.key] || 0) - take; avail += take; });
        var row = { order_id: o.order_id, order_date: o.order_date, party_name: o.customer_name, brand_name: c.brand_name, consignee_name: c.consignee_name, delivery_city: c.delivery_city, ordered_pcs: c.ordered_pcs, dispatched_pcs: c.dispatched_pcs, pending_pcs: c.pending_pcs,
          packed_pcs: c.packed_pcs, packing_status: c.packing_status, stock_available_pcs: avail, dispatch_status: c.status };
        if (!orderOk(o, c, false)) return; parties.push(row);
      });
      parties.sort(function (a, b) { return ((a.dispatch_status === FULL) - (b.dispatch_status === FULL)) || cmp(a.order_date, b.order_date) || cmp(a.order_id, b.order_id); });
      var heads = [];
      Object.keys(w.heads).forEach(function (id) {
        var h = w.heads[id]; if (h.status !== D.ST.CONFIRMED) return; kpi.entries++; kpi.dispatched_pcs += h.total_pads; kpi.dispatched_cbm += h.total_pad_cbm; kpi.dispatched_outbox_cbm += h.total_outbox_cbm;
        if (!(h.order_id && okAll[h.order_id]) && (f.q || f.city || f.start || f.end)) return; heads.push(h);
      });
      kpi.dispatched_cbm = fix(kpi.dispatched_cbm); kpi.dispatched_outbox_cbm = fix(kpi.dispatched_outbox_cbm);
      /* trend: confirmed dispatch entries only, bucketed by dispatch date; a bucket with no dispatch is a real zero */
      var tStart, tEnd, step;
      if (tr.mode === 'custom') { tStart = tr.start; tEnd = tr.end; step = (Date.parse(tEnd) - Date.parse(tStart)) / 86400000 > 62 ? 'week' : 'day'; }
      else if (tr.mode === 'daily') { tStart = tr.month + '-01'; tEnd = monthEnd(tr.month); step = 'day'; }
      else if (tr.mode === 'weekly') { tStart = weekStart(tr.month + '-01'); tEnd = monthEnd(tr.month); step = 'week'; }
      else { var y = +tr.month.slice(0, 4), m = +tr.month.slice(5, 7) - 11; while (m < 1) { m += 12; y--; } tStart = y + '-' + (m < 10 ? '0' : '') + m + '-01'; tEnd = monthEnd(tr.month); step = 'month'; }
      var bkey = function (d) { return step === 'day' ? d : step === 'week' ? weekStart(d) : d.slice(0, 7); }, buckets = [], bmap = {}, cur = tStart;
      while (cur <= tEnd) { var kx = bkey(cur); if (!bmap[kx]) { bmap[kx] = { key: kx, pads: 0, outboxes: 0, cbm: 0, entries: 0 }; buckets.push(bmap[kx]); } cur = addDays(cur, 1); }
      heads.forEach(function (h) {
        if (h.dispatch_date < tStart || h.dispatch_date > tEnd) return; var b = bmap[bkey(h.dispatch_date)]; if (!b) return;
        b.pads += h.total_pads; b.outboxes += h.total_outboxes; b.cbm += h.total_pad_cbm; b.entries++;
      });
      buckets.forEach(function (b) { b.cbm = fix(b.cbm); b.value = b[tr.metric]; });
      var trend = { mode: tr.mode, metric: tr.metric, month: tr.month, start: tStart, end: tEnd, step: step, buckets: buckets, total: fix(buckets.reduce(function (s, b) { return s + b.value; }, 0)), has_data: buckets.some(function (b) { return b.entries > 0; }) };
      /* finished goods: the Finished Goods ledger, split into packed and not-yet-packed stock; packed stock that belongs to a Sales Order is allocated to it */
      var fg = [], E = p.lite ? null : (VGS.FG && VGS.FG._e);
      if (E) {
        var fw = E.world(ctx), frows = E.sortRows(E.buildRows(fw));
        frows.forEach(function (r) {
          var reserved = r.party_key !== E.GENERAL_KEY;
          kpi.fg_pcs += r.total_pcs; kpi.fg_packed_pcs += r.packed_pcs; kpi.fg_unpacked_pcs += r.nonpacked_pcs;
          if (reserved) kpi.fg_allocated_pcs += r.packed_pcs; else kpi.fg_available_pcs += r.packed_pcs;
          if (f.q && !E.filterRows([r], { q: f.q }).length) return;
          [['Packed', r.packed_pcs], ['Unpacked', r.nonpacked_pcs]].forEach(function (b) {
            if (!(b[1] > 0)) return; var packedB = b[0] === 'Packed', alloc = packedB && reserved ? b[1] : 0, avail = packedB && !reserved ? b[1] : 0;
            fg.push({ row_id: r.row_id + '#' + b[0], stock_id: r.stock_id, party_name: r.party_name, model_name: r.model_name, component: r.component, length_mm: r.length_mm, width_mm: r.width_mm, thickness_mm: r.thickness_mm, state: b[0],
              total_pcs: b[1], allocated_pcs: alloc, available_pcs: avail, available_cbm: E.padCbm(r, avail), location_name: r.location_name, orders: r.orders.join(', '), outboxes: packedB ? r.outboxes : 0 });
          });
        });
      }
      kpi.fg_available_cbm = fg.reduce(function (s, r) { return s + r.available_cbm; }, 0); kpi.fg_available_cbm = fix(kpi.fg_available_cbm);
      var awaiting = Object.keys(w.ents).filter(function (id) { return w.ents[id].status === PK.ST.PACKED; }).length;
      return { today: today, filters: f, kpi: kpi, packed: packed, parties: parties, stock: stock, fg: fg, flow: flow, trend: trend, awaiting_ready: awaiting, options: { cities: Object.keys(cities).sort() } };
    });

    /* ---------------------------------------------------------------- the New Dispatch Entry form's data ---------------------------------------------------------------- */
    reg('disp.source', false, function (ctx, user, p) {
      var mode = S(p.source_type, 30), oid = S(p.order_id, 60), w = world(ctx), errs = [];
      if (D.SOURCES.indexOf(mode) < 0) X.err(errs, 'source_type', 'Choose Packed Orders or Finished Goods Stock.'); if (!oid) X.err(errs, 'order_id', 'Choose the Sales Order this dispatch is for.'); _checkErrs(errs);
      var o = w.orders[oid]; if (!o) throw VGS.Err('NOT_FOUND', 'Sales Order not found.'); if (o.status === 'Cancelled') throw VGS.Err('CONFLICT', 'This Sales Order was cancelled.');
      var c = orderCalc(ctx, w, o), lines = [], keys = {}; c.lines.forEach(function (l) { keys[l.key] = 1; });
      readyEntries(w).forEach(function (x) {
        var e = x.e; if (mode === 'Packed Orders' ? e.order_id !== oid : !!e.order_id) return;
        x.det.forEach(function (d) {
          var l = lineOf(w, d, e), k = PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm); if (l.remaining_boxes <= 0) return; if (mode !== 'Packed Orders' && !keys[k]) return;
          l.order_pending_pcs = c.by_key[k] ? c.by_key[k].pending : 0; l.order_ordered_pcs = c.by_key[k] ? c.by_key[k].ordered : 0; l.model_name = ''; c.lines.forEach(function (ln) { if (ln.key === k && !l.model_name) l.model_name = ln.model_name || ''; }); lines.push(l);
        });
      });
      var order = Object.assign({}, c); delete order.by_key;
      return { today: X.today(ctx), source_type: mode, focus: S(p.focus, 60), order: order, lines: lines, modes: D.MODES };
    });

    /* ---------------------------------------------------------------- Confirm a dispatch ---------------------------------------------------------------- */
    reg('disp.confirm', false, function (ctx, user, p) {
      var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id.');
      return ctx.lock.run(function () {
        var tH = T(ctx, 'Dispatch_Entries'), dup = tH.all().filter(function (h) { return h.request_id === rid; })[0];
        if (dup) return { dispatch_id: dup.dispatch_id, replay: true, version: dup.version };
        var errs = [], e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx), now = ctx.now(), src = S(p.source_type, 30), oid = S(p.order_id, 60), date = S(p.dispatch_date, 10), w = world(ctx), o = w.orders[oid];
        if (D.SOURCES.indexOf(src) < 0) e('source_type', 'Choose Packed Orders or Finished Goods Stock.');
        if (!o) e('order_id', 'Choose the Sales Order this dispatch is for.'); else if (o.status === 'Cancelled') e('order_id', 'This Sales Order was cancelled.');
        if (!U().isDate(date)) e('dispatch_date', 'Enter the dispatch date.'); else if (date > today) e('dispatch_date', 'The dispatch date cannot be in the future.');
        var t = p.transport || {}, veh = S(t.vehicle_no, 20).toUpperCase().replace(/\s+/g, ' ');
        if (!veh) e('transport.vehicle_no', 'Enter the vehicle number.'); else if (!/^[A-Z0-9][A-Z0-9 \-]{3,18}$/.test(veh)) e('transport.vehicle_no', 'Enter a valid vehicle number, for example HR55AB1234.');
        var mob = S(t.driver_mobile, 40); if (mob) { mob = VGS.validate.phone(mob); if (!mob) e('transport.driver_mobile', 'Enter a valid 10-digit mobile number.'); }
        var mode = S(t.transport_mode, 20) || 'Road'; if (D.MODES.indexOf(mode) < 0) e('transport.transport_mode', 'Choose a transport mode from the list.');
        ['transporter', 'driver_name'].forEach(function (k) { if (S(t[k], 200).length > 120) e('transport.' + k, 'Keep this under 120 characters.'); });
        ['lr_gr_no', 'invoice_no', 'challan_no'].forEach(function (k) { if (S(t[k], 200).length > 60) e('transport.' + k, 'Keep this under 60 characters.'); });
        // delivery: defaults come from the Sales Order; any difference is an override that needs a reason and applies to this dispatch only
        var dl = p.delivery || {}, df = o ? defaultsOf(w, o) : {}, val = {}, changed = [];
        ['consignee_name', 'delivery_address', 'delivery_city', 'contact_person', 'contact_phone'].forEach(function (k) {
          var given = dl[k] === undefined ? df[k] : S(dl[k], 400); val[k] = given;
          if (df[k] && U().key(given) !== U().key(df[k])) changed.push(k);
        });
        var dreason = S(dl.reason, 300);
        if (!S(val.consignee_name, 150)) e('delivery.consignee_name', 'Enter who the goods are delivered to.'); else if (val.consignee_name.length > 150) e('delivery.consignee_name', 'Keep the consignee name under 150 characters.');
        if (!S(val.delivery_city, 80)) e('delivery.delivery_city', 'Enter the delivery city.'); if (val.contact_phone) { var ph = VGS.validate.phone(val.contact_phone); if (!ph) e('delivery.contact_phone', 'Enter a valid mobile or landline number.'); else val.contact_phone = ph; }
        if (changed.length && !dl.override) e('delivery.override', 'These delivery details differ from the Sales Order. Turn on Override Delivery Details and give the reason.');
        if (changed.length && dl.override && dreason.length < 3) e('delivery.reason', 'Enter the reason for the delivery override, at least 3 characters.');
        var po = p.packing_override || {}, poReason = S(po.reason, 300), raw = Array.isArray(p.lines) ? p.lines : [];
        if (!raw.length) e('lines', 'Add at least one pad size to dispatch.');
        var ovr = raw.filter(function (r) { return ['outbox_length_mm', 'outbox_width_mm', 'outbox_height_mm'].some(function (k) { return r[k] !== undefined && r[k] !== ''; }); });
        if (ovr.length && !po.enabled) e('packing_override.enabled', 'Carton sizes were changed. Turn on Override Carton Details and give the reason.');
        if (ovr.length && po.enabled && poReason.length < 3) e('packing_override.reason', 'Enter the reason for the carton override, at least 3 characters.');
        _checkErrs(errs);
        // each line: the right source, a size this order needs, no more than the order still needs
        var c = orderCalc(ctx, w, o), need = {}, give = {};
        Object.keys(c.by_key).forEach(function (k) { need[k] = c.by_key[k].pending; });
        raw.forEach(function (r, i) {
          var pth = 'lines[' + i + '].', d = w.detById[S(r.packing_detail_id, 60)]; if (!d) return;   // the packing link reports unknown lines itself
          var en = w.ents[d.packing_entry_id], k = PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm), lab = d.packing_entry_id + ' ' + sizeText(d) + ': ';
          if (src === 'Packed Orders' && en.order_id !== oid) { e(pth + 'packing_detail_id', lab + (en.order_id ? 'this packing belongs to ' + en.order_id + ', not ' + oid + '.' : 'this is stock, dispatch it as Finished Goods Stock.')); return; }
          if (src === 'Finished Goods Stock' && en.order_id) { e(pth + 'packing_detail_id', lab + 'this stock is reserved for ' + en.order_id + ' and cannot go on another order.'); return; }
          if (!c.by_key[k]) { e(pth + 'packing_detail_id', lab + 'this size is not on Sales Order ' + oid + '.'); return; }
          var full = r.full_cartons === undefined || r.full_cartons === '' ? 0 : num(r.full_cartons), part = r.partial_cartons === undefined || r.partial_cartons === '' ? 0 : num(r.partial_cartons);
          if (!isInt(full) || full < 0 || !isInt(part) || part < 0 || part > 1) return;   // reported with the carton wording by the packing link below
          var pcs = full * d.pads_per_outbox + part * d.partial_pads; give[k] = (give[k] || 0) + pcs;
          if (give[k] > need[k]) e(pth + 'full_cartons', lab + 'the order needs only ' + need[k] + ' more of this size, and these cartons hold ' + give[k] + '.');
        });
        _checkErrs(errs);
        if (VGS.FG && VGS.FG.guardDispatch) { VGS.FG.guardDispatch(ctx, raw, e); _checkErrs(errs); }   // stock removed by an approved Finished Goods correction cannot be shipped
        var id = X.id(ctx, 'DSP', 'DSP', true), lines = raw.map(function (r) { var l = { packing_detail_id: r.packing_detail_id, full_cartons: r.full_cartons, partial_cartons: r.partial_cartons };
          if (r.outbox_length_mm !== undefined && r.outbox_length_mm !== '' || r.outbox_width_mm !== undefined && r.outbox_width_mm !== '' || r.outbox_height_mm !== undefined && r.outbox_height_mm !== '') { l.outbox_length_mm = r.outbox_length_mm; l.outbox_width_mm = r.outbox_width_mm; l.outbox_height_mm = r.outbox_height_mm; } return l; });
        var linked = PK.linkLines(ctx, user, { request_id: rid, dispatch_entry_id: id, dispatch_date: date, lines: lines }), made = T(ctx, 'Packing_Dispatch_Lines').all().filter(function (l) { return l.dispatch_entry_id === id && l.state === 'Active'; });
        try {
          var pads = 0, boxes = 0, padCbm = 0, boxCbm = 0, ovrJson = [];
          made.forEach(function (l) { var d = w.detById[l.packing_detail_id]; pads += l.dispatched_pcs; boxes += l.full_cartons + l.partial_cartons; padCbm += (d.length_mm * d.width_mm * d.thickness_mm * l.dispatched_pcs) / 1e9; boxCbm += l.carton_cbm; });
          lines.forEach(function (l) { if (l.outbox_length_mm !== undefined) { var d = w.detById[l.packing_detail_id]; ovrJson.push({ packing_detail_id: l.packing_detail_id, from: [d.outbox_length_mm, d.outbox_width_mm, d.outbox_height_mm], to: [num(l.outbox_length_mm), num(l.outbox_width_mm), num(l.outbox_height_mm)] }); } });
          var dover = changed.length > 0 && !!dl.override, c0 = customerOf(w, o), head = { dispatch_id: id, dispatch_date: date, month: date.slice(0, 7), source_type: src, order_id: oid, customer_id: o.customer_id, party_name: o.customer_name, brand_name: c0.brand_name,
            customer_po: o.customer_po || '', consignee_name: S(val.consignee_name, 150), delivery_address: S(val.delivery_address, 400), delivery_city: S(val.delivery_city, 80), contact_person: S(val.contact_person, 120), contact_phone: val.contact_phone || '',
            delivery_override: dover ? 'Yes' : '', delivery_override_reason: dover ? dreason : '', original_delivery_json: JSON.stringify(df), packing_override: ovrJson.length ? 'Yes' : '', packing_override_reason: ovrJson.length ? poReason : '',
            packing_override_json: ovrJson.length ? JSON.stringify(ovrJson) : '', total_pads: pads, total_outboxes: boxes, total_pad_cbm: fix(padCbm), total_outbox_cbm: fix(boxCbm), vehicle_no: veh, transporter: S(t.transporter, 120), driver_name: S(t.driver_name, 120),
            driver_mobile: mob, lr_gr_no: S(t.lr_gr_no, 60), invoice_no: S(t.invoice_no, 60), challan_no: S(t.challan_no, 60), transport_mode: mode, remarks: S(t.remarks, 500), status: D.ST.CONFIRMED, cancel_reason: '', cancelled_by: '', cancelled_at: '',
            request_id: rid, version: 1, created_by: user.name, created_by_id: user.user_id, created_at: now };
          tH.insert([head]);
          var al = [{ action: 'DSP_CONFIRM', field: 'Dispatch', from: '', to: pads + ' pads, ' + boxes + ' outbox(es) of ' + oid + ' to ' + head.consignee_name + ', ' + head.delivery_city + ' (vehicle ' + veh + ')', reason: '' }];
          if (dover) al.push({ action: 'DSP_DELIVERY_OVERRIDE', field: 'Delivery details', from: changed.map(function (k) { return k + ': ' + df[k]; }).join('; '), to: changed.map(function (k) { return k + ': ' + val[k]; }).join('; '), reason: dreason });
          if (ovrJson.length) al.push({ action: 'DSP_PACKING_OVERRIDE', field: 'Outbox size (CBM only)', from: ovrJson.map(function (x) { return x.from.join('×'); }).join('; '), to: ovrJson.map(function (x) { return x.to.join('×'); }).join('; '), reason: poReason });
          audit(ctx, user, id, al);
          return { dispatch_id: id, order_id: oid, total_pads: pads, total_outboxes: boxes, total_pad_cbm: head.total_pad_cbm, total_outbox_cbm: head.total_outbox_cbm, entries: linked.entries, version: 1 };
        } catch (err) { PK.reverseLines(ctx, user, { dispatch_entry_id: id, reason: 'Dispatch could not be saved' }); T(ctx, 'Dispatch_Entries').purge(function (h) { return h.dispatch_id === id; }); throw err; }
      });
    });

    /** Cancel a confirmed dispatch: cartons go back into the warehouse, the order balance is restored, the record stays on file as Cancelled. */
    reg('disp.cancel', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var id = S(p.dispatch_id, 40), reason = S(p.reason, 300), tH = T(ctx, 'Dispatch_Entries'), h = tH.all().filter(function (x) { return x.dispatch_id === id; })[0];
        if (!h) throw VGS.Err('NOT_FOUND', 'Dispatch not found.'); if (h.status === D.ST.CANCELLED) throw VGS.Err('CONFLICT', 'This dispatch is already cancelled.');
        X.optimistic(h, p.expected_version, 'dispatch');
        if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter the reason for cancelling.', [{ path: 'reason', message: 'Enter the reason for cancelling, at least 3 characters.' }]);
        PK.reverseLines(ctx, user, { dispatch_entry_id: id, reason: reason });
        h.status = D.ST.CANCELLED; h.cancel_reason = reason; h.cancelled_by = user.name; h.cancelled_at = ctx.now(); h.version = h.version + 1; tH.save('dispatch_id', h);
        audit(ctx, user, id, [{ action: 'DSP_CANCEL', field: 'Dispatch', from: 'Confirmed (' + h.total_pads + ' pads, ' + h.total_outboxes + ' outbox(es))', to: 'Cancelled', reason: reason }]);
        return { dispatch_id: id, status: h.status, version: h.version };
      });
    });

    /* ---------------------------------------------------------------- Order-Wise Dispatch Status ---------------------------------------------------------------- */
    reg('disp.orders', false, function (ctx, user, p) {
      var f = { q_order: S(p.q_order, 60), q_party: S(p.q_party, 60), q_place: S(p.q_place, 60), status: S(p.status, 30), start: S(p.start, 10), end: S(p.end, 10) }, errs = [];
      if (f.status && [PEND, PART, FULL].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose Pending, Partially or Fully Dispatched.');
      if (f.start && !U().isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !U().isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.'); _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); }
      var w = world(ctx), rows = [], k = { orders: 0, pending: 0, partial: 0, full: 0 };
      w.list.forEach(function (o) {
        if (o.status === 'Cancelled') return; var c = orderCalc(ctx, w, o); if (!c.lines.length) return;
        if (f.q_order && !match(f.q_order, [o.order_id])) return; if (f.q_party && !match(f.q_party, [o.customer_name])) return; if (f.q_place && !match(f.q_place, [c.consignee_name, c.delivery_city])) return;
        if (f.start && o.order_date < f.start) return; if (f.end && o.order_date > f.end) return;
        k.orders++; if (c.status === FULL) k.full++; else if (c.status === PART) k.partial++; else k.pending++;
        if (f.status && c.status !== f.status) return;
        var ids = Object.keys(w.hl).filter(function (id) { var h = w.heads[id]; return h && h.order_id === o.order_id && h.status === D.ST.CONFIRMED; }).sort(), n = ids.length, last = '';
        ids.forEach(function (id) { if (w.heads[id].dispatch_date > last) last = w.heads[id].dispatch_date; });
        var mods = []; c.lines.forEach(function (ln) { if (ln.model_name && mods.indexOf(ln.model_name) < 0) mods.push(ln.model_name); });
        rows.push({ order_id: o.order_id, order_date: o.order_date, party_name: o.customer_name, consignee_name: c.consignee_name, delivery_city: c.delivery_city, ordered_pcs: c.ordered_pcs, packed_pcs: c.packed_pcs, dispatched_pcs: c.dispatched_pcs, pending_pcs: c.pending_pcs,
          completion: c.completion, status: c.status, dispatches: n, dispatch_ids: ids, last_dispatch: last, model_name: mods.join(' / '), packing_status: c.packing_status,
          lines: c.lines.map(function (ln) { return { model_name: ln.model_name, component: ln.component, length_mm: ln.length_mm, width_mm: ln.width_mm, thickness_mm: ln.thickness_mm, ordered_pcs: ln.ordered_pcs, packed_pcs: ln.packed_pcs, dispatched_pcs: ln.dispatched_pcs, pending_pcs: ln.pending_pcs, status: ln.status }; }) });
      });
      rows.sort(function (a, b) { return cmp(b.order_date, a.order_date) || cmp(b.order_id, a.order_id); });
      return { filters: f, kpi: k, rows: rows };
    });

    reg('disp.order.get', false, function (ctx, user, p) {
      var id = S(p.order_id, 60), w = world(ctx), o = w.orders[id]; if (!o) throw VGS.Err('NOT_FOUND', 'Sales Order not found.');
      var c = orderCalc(ctx, w, o), hist = Object.keys(w.heads).map(function (k) { return w.heads[k]; }).filter(function (h) { return h.order_id === id; }).sort(function (a, b) { return cmp(b.dispatch_date, a.dispatch_date) || cmp(b.dispatch_id, a.dispatch_id); });
      var order = Object.assign({}, c); delete order.by_key; delete order.lines;
      return { order: order, lines: c.lines, history: hist.map(function (h) { return { dispatch_id: h.dispatch_id, dispatch_date: h.dispatch_date, consignee_name: h.consignee_name, delivery_city: h.delivery_city, total_pads: h.total_pads, total_outboxes: h.total_outboxes,
        total_pad_cbm: h.total_pad_cbm, total_outbox_cbm: h.total_outbox_cbm, vehicle_no: h.vehicle_no, transporter: h.transporter, status: h.status }; }) };
    });

    /* ---------------------------------------------------------------- Register and one dispatch ---------------------------------------------------------------- */
    function lineRows(w, h) {
      var ovr = {}; parse('{"a":' + (h.packing_override_json || '[]') + '}').a.forEach(function (x) { ovr[x.packing_detail_id] = x.to; });
      return (w.hl[h.dispatch_id] || []).filter(function (l) { return l.state === 'Active' || h.status === D.ST.CANCELLED; }).map(function (l) {
        var d = w.detById[l.packing_detail_id] || {}, e = w.ents[l.packing_entry_id] || {}, ob = ovr[l.packing_detail_id] || [d.outbox_length_mm, d.outbox_width_mm, d.outbox_height_mm];
        return { dispatch_line_id: l.dispatch_line_id, packing_entry_id: l.packing_entry_id, packing_detail_id: l.packing_detail_id, source_id: e.source_id, component: d.component, length_mm: d.length_mm, width_mm: d.width_mm, thickness_mm: d.thickness_mm,
          resin: d.resin, flute: d.flute, gsm: d.gsm, pads: l.dispatched_pcs, pads_per_outbox: d.pads_per_outbox, full_cartons: l.full_cartons, partial_cartons: l.partial_cartons, partial_pads: l.partial_cartons ? d.partial_pads : 0,
          outboxes: l.full_cartons + l.partial_cartons, outbox_length_mm: ob[0], outbox_width_mm: ob[1], outbox_height_mm: ob[2], outbox_overridden: !!ovr[l.packing_detail_id], pad_cbm: fix((d.length_mm * d.width_mm * d.thickness_mm * l.dispatched_pcs) / 1e9), outbox_cbm: l.carton_cbm };
      });
    }
    function regRow(w, h) {
      var ls = lineRows(w, h);
      return { dispatch_id: h.dispatch_id, dispatch_date: h.dispatch_date, order_id: h.order_id, party_name: h.party_name, brand_name: h.brand_name, consignee_name: h.consignee_name, delivery_city: h.delivery_city, source_type: h.source_type,
        specs: ls.map(function (l) { return sizeText(l) + ' × ' + l.pads; }), dispatched_pads: h.total_pads, total_outboxes: h.total_outboxes, pad_cbm: h.total_pad_cbm, outbox_cbm: h.total_outbox_cbm, vehicle_no: h.vehicle_no, transporter: h.transporter,
        lr_gr_no: h.lr_gr_no, invoice_no: h.invoice_no, challan_no: h.challan_no, status: h.status, version: h.version, delivery_override: h.delivery_override === 'Yes', lines: ls };
    }
    function filterHeads(w, f) {
      return Object.keys(w.heads).map(function (k) { return w.heads[k]; }).filter(function (h) {
        if (f.status && h.status !== f.status) return false; if (f.start && h.dispatch_date < f.start) return false; if (f.end && h.dispatch_date > f.end) return false;
        if (f.q_dispatch && !match(f.q_dispatch, [h.dispatch_id])) return false; if (f.q_order && !match(f.q_order, [h.order_id])) return false; if (f.q_party && !match(f.q_party, [h.party_name, h.brand_name])) return false;
        if (f.q_consignee && !match(f.q_consignee, [h.consignee_name])) return false; if (f.q_city && !match(f.q_city, [h.delivery_city])) return false; if (f.q_vehicle && !match(f.q_vehicle, [h.vehicle_no]) ) return false;
        if (f.q_transporter && !match(f.q_transporter, [h.transporter])) return false; return true;
      }).sort(function (a, b) { return cmp(b.dispatch_date, a.dispatch_date) || cmp(b.dispatch_id, a.dispatch_id); });
    }
    function readFilters(p, keys) {
      var f = {}, errs = []; keys.forEach(function (k) { f[k] = S(p[k], 60); });
      if (f.status && [D.ST.CONFIRMED, D.ST.CANCELLED].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose Confirmed or Cancelled.');
      if (f.start && !U().isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !U().isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.'); _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); } return f;
    }
    reg('disp.register', false, function (ctx, user, p) {
      var f = readFilters(p, ['q_dispatch', 'q_order', 'q_party', 'q_consignee', 'q_vehicle', 'status', 'start', 'end']), w = world(ctx);
      var rows = filterHeads(w, f).map(function (h) { var r = regRow(w, h); delete r.lines; return r; }), k = { dispatches: 0, pads: 0, outboxes: 0, pad_cbm: 0, outbox_cbm: 0, cancelled: 0 };
      rows.forEach(function (r) { if (r.status === D.ST.CANCELLED) { k.cancelled++; return; } k.dispatches++; k.pads += Number(r.dispatched_pads) || 0; k.outboxes += Number(r.total_outboxes) || 0; k.pad_cbm += Number(r.pad_cbm) || 0; k.outbox_cbm += Number(r.outbox_cbm) || 0; });
      k.pad_cbm = fix(k.pad_cbm); k.outbox_cbm = fix(k.outbox_cbm);
      var pa = {}, co = {}; Object.keys(w.heads).forEach(function (id) { var h = w.heads[id]; if (h.party_name) pa[h.party_name] = 1; if (h.consignee_name) co[h.consignee_name] = 1; });
      return { filters: f, kpi: k, rows: rows, options: { parties: Object.keys(pa).sort(), consignees: Object.keys(co).sort() } };
    });
    reg('disp.get', false, function (ctx, user, p) {
      var id = S(p.dispatch_id, 40), w = world(ctx), h = w.heads[id]; if (!h) throw VGS.Err('NOT_FOUND', 'Dispatch not found.');
      var r = regRow(w, h), ls = r.lines; delete r.lines;
      var oc = w.orders[h.order_id] ? orderCalc(ctx, w, w.orders[h.order_id]) : null;
      ls.forEach(function (l) { l.model_name = ''; if (!oc) return; var k = PK.padKey(l.component, l.length_mm, l.width_mm, l.thickness_mm); oc.lines.forEach(function (ln) { if (ln.key === k && ln.model_name && !l.model_name) l.model_name = ln.model_name; }); });
      return { dispatch: h, summary: r, original_delivery: parse(h.original_delivery_json), lines: ls, order_status: (w.orders[h.order_id] ? (function () { var c = orderCalc(ctx, w, w.orders[h.order_id]); return { status: c.status, ordered_pcs: c.ordered_pcs, dispatched_pcs: c.dispatched_pcs, pending_pcs: c.pending_pcs }; })() : null),
        history: T(ctx, 'Audit_Log').all().filter(function (a) { return a.module === 'Dispatch' && a.ref_id === id; }).slice(-100).reverse() };
    });

    /* ---------------------------------------------------------------- Reports ---------------------------------------------------------------- */
    reg('disp.rpt', false, function (ctx, user, p) {
      var today = X.today(ctx), mode = S(p.mode, 10) || 'daily', errs = [], e = function (a, b) { X.err(errs, a, b); }, per = { mode: mode };
      if (['daily', 'weekly', 'monthly', 'custom', 'all'].indexOf(mode) < 0) { e('mode', 'Choose Daily, Weekly, Monthly, Custom or All Time.'); _checkErrs(errs); }
      if (mode === 'daily' || mode === 'weekly') { var d = S(p.date, 10) || today; if (!U().isDate(d)) { e('date', 'Choose a valid date.'); _checkErrs(errs); } per.date = d; per.start = mode === 'daily' ? d : weekStart(d); per.end = mode === 'daily' ? d : addDays(per.start, 6); }
      else if (mode === 'monthly') { var m = S(p.month, 7) || today.slice(0, 7); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) { e('month', 'Choose a valid month and year.'); _checkErrs(errs); } per.month = m; per.start = m + '-01'; per.end = monthEnd(m); }
      else if (mode === 'custom') { var a = S(p.start, 10), b = S(p.end, 10); if (!U().isDate(a)) e('start', 'Enter the From Date.'); if (!U().isDate(b)) e('end', 'Enter the To Date.'); _checkErrs(errs); if (a > b) { e('start', 'The From Date cannot be later than the To Date.'); _checkErrs(errs); } per.start = a; per.end = b; }
      else { per.start = ''; per.end = ''; }
      var f = readFilters(p, ['q_order', 'q_party', 'q_consignee', 'q_city', 'q_vehicle', 'q_transporter', 'status']); f.status = f.status || D.ST.CONFIRMED; f.start = per.start; f.end = per.end;
      var w = world(ctx), heads = filterHeads(w, f), rows = [], k = { dispatches: heads.length, pads: 0, outboxes: 0, pad_cbm: 0, outbox_cbm: 0, orders: 0, vehicles: 0 }, os = {}, vs = {}, oc = {}, hd = [];
      var meta = function (h, l) { if (!oc[h.order_id]) oc[h.order_id] = w.orders[h.order_id] ? orderCalc(ctx, w, w.orders[h.order_id]).lines : []; var key = PK.padKey(l.component, l.length_mm, l.width_mm, l.thickness_mm), m = { model_name: '', distributor_mm: '' }; oc[h.order_id].forEach(function (ln) { if (ln.key === key && !m.model_name) { m.model_name = ln.model_name || ''; m.distributor_mm = ln.distributor_mm == null ? '' : ln.distributor_mm; } }); return m; };
      var sc = {}, f2 = {}; Object.keys(f).forEach(function (kk) { f2[kk] = f[kk]; }); f2.status = ''; filterHeads(w, f2).forEach(function (h) { sc[h.status] = (sc[h.status] || 0) + 1; });
      heads.forEach(function (h) {
        k.pads += h.total_pads; k.outboxes += h.total_outboxes; k.pad_cbm += h.total_pad_cbm; k.outbox_cbm += h.total_outbox_cbm; os[h.order_id] = 1; vs[h.vehicle_no] = 1;
        hd.push({ dispatch_id: h.dispatch_id, dispatch_date: h.dispatch_date, order_id: h.order_id, party_name: h.party_name, consignee_name: h.consignee_name, delivery_city: h.delivery_city, vehicle_no: h.vehicle_no, transporter: h.transporter, pads: h.total_pads, outboxes: h.total_outboxes, pad_cbm: h.total_pad_cbm, outbox_cbm: h.total_outbox_cbm, status: h.status });
        lineRows(w, h).forEach(function (l) { var mt = meta(h, l); rows.push({ dispatch_id: h.dispatch_id, model_name: mt.model_name, distributor_mm: mt.distributor_mm, dispatch_date: h.dispatch_date, order_id: h.order_id, party_name: h.party_name, brand_name: h.brand_name, consignee_name: h.consignee_name, delivery_city: h.delivery_city, source_type: h.source_type,
          packing_entry_id: l.packing_entry_id, component: l.component, length_mm: l.length_mm, width_mm: l.width_mm, thickness_mm: l.thickness_mm, resin: l.resin, flute: l.flute, gsm: l.gsm, pads: l.pads, pads_per_outbox: l.pads_per_outbox,
          outboxes: l.outboxes, outbox_length_mm: l.outbox_length_mm, outbox_width_mm: l.outbox_width_mm, outbox_height_mm: l.outbox_height_mm, pad_cbm: l.pad_cbm, outbox_cbm: l.outbox_cbm, vehicle_no: h.vehicle_no, transporter: h.transporter,
          driver_name: h.driver_name, lr_gr_no: h.lr_gr_no, invoice_no: h.invoice_no, challan_no: h.challan_no, status: h.status }); });
      });
      k.pad_cbm = fix(k.pad_cbm); k.outbox_cbm = fix(k.outbox_cbm); k.orders = Object.keys(os).length; k.vehicles = Object.keys(vs).length;
      var op = { parties: {}, consignees: {}, cities: {}, transporters: {}, vehicles: {} }; Object.keys(w.heads).forEach(function (id) { var h = w.heads[id]; if (h.party_name) op.parties[h.party_name] = 1; if (h.consignee_name) op.consignees[h.consignee_name] = 1; if (h.delivery_city) op.cities[h.delivery_city] = 1; if (h.transporter) op.transporters[h.transporter] = 1; if (h.vehicle_no) op.vehicles[h.vehicle_no] = 1; });
      Object.keys(op).forEach(function (kk) { op[kk] = Object.keys(op[kk]).sort(); });
      return { today: today, period: per, filters: f, kpi: k, rows: rows, heads: hd, status_counts: sc, options: op, generated_at: ctx.now() };
    });
  });
})();
