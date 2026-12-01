/**
 * VGSIPL Packing Department, Phase 2 — ProdPackingOps.gs
 * Order Wise Packing Status, Dispatch Readiness, Packing Reports, plus cancelling a packing entry.
 *
 * Everything here is DERIVED from saved records; there is no manual status entry:
 *   - Order progress  = Sales order pad lines (current version) versus live Packing_Entry_Details, matched by component and size (so a modified order keeps its packing history).
 *                       Production-linked packing counts toward an order only when its cutting record was explicitly made for that order; stock / sample packing never does.
 *   - Dispatch state  = Packing_Dispatch_Lines. The ERP has no Dispatch Department yet: pack.dispatch.link / pack.dispatch.reverse are the contract it will call.
 *                       Partially / Fully Dispatched are never stored and never chosen by hand.
 *   - Reports         = size-level Packing_Entry_Details joined to their entry, filtered on the packing date. Cancelled entries never count.
 * Reads never write. Sales, Raw Material, Resin and Cutting tables are only ever read.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.PAK = VGS.PAK || {};

(function () {
  var X = VGS.RMX, PK = VGS.PAK, U = function () { return VGS.util; };
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function isInt(n) { return isFinite(n) && Math.floor(n) === n; }
  function auditEntry(ctx, user, id, list) { VGS.audit(ctx, user, list.map(function (a) { a.module = 'Packing'; a.ref_type = 'PackEntry'; a.ref_id = id; return a; })); }
  function addDays(s, n) { return new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10); }
  function weekStart(s) { var dow = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay(); return addDays(s, -((dow + 6) % 7)); }   // Monday
  function monthEnd(m) { var y = +m.slice(0, 4), mo = +m.slice(5, 7); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); }
  function uniq(list) { var o = {}, out = []; list.forEach(function (v) { if (v && !o[v]) { o[v] = 1; out.push(v); } }); return out; }
  function pct(a, b) { return b > 0 ? Math.round(Math.min(100, Math.max(0, (a / b) * 100)) * 100) / 100 : 0; }
  function n0(v) { return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  var NOT = 'Not Started', PART = 'Partially Packed', FULL = 'Fully Packed';
  var READY_STATES = ['Packed', 'Ready for Dispatch', 'On Hold', 'Partially Dispatched', 'Fully Dispatched'];

  /* ================================================================ Order Wise Packing Status ================================================================ */
  /** Everything needed for every order, read once (batch), then computed in memory. */
  function orderWorld(ctx) {
    var live = {}, byOrder = {};
    T(ctx, 'Packing_Entries').all().forEach(function (e) { if (e.order_id && PK.live(e)) live[e.packing_entry_id] = e; });
    T(ctx, 'Packing_Entry_Details').all().forEach(function (d) {
      var e = live[d.packing_entry_id]; if (!e) return;
      var o = byOrder[e.order_id] = byOrder[e.order_id] || {}, k = PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm), b = o[k] = o[k] || { pcs: 0, ids: [], parts: [] };
      b.pcs += d.packed_pcs; if (b.ids.indexOf(d.packing_entry_id) < 0) b.ids.push(d.packing_entry_id); b.parts.push({ entry_id: d.packing_entry_id, pcs: d.packed_pcs, flute: d.flute, boxes: d.total_outboxes || 0, box: d.outbox_length_mm ? d.outbox_length_mm + ' × ' + d.outbox_width_mm + ' × ' + d.outbox_height_mm : '', date: e.packing_date, source_id: e.source_id, status: e.status });
    });
    var models = {}, pads = {};
    T(ctx, 'Sales_Order_Models').all().forEach(function (m) { models[m.model_line_id] = m; });
    T(ctx, 'Sales_Order_Pads').all().forEach(function (p) { (pads[p.order_id] = pads[p.order_id] || []).push(p); });
    return { live: live, packed: byOrder, models: models, pads: pads };
  }
  function orderBalances(w, o) {
    var list = (w.pads[o.order_id] || []).filter(function (p) { return p.items_version === o.items_version; }).map(function (p) { var m = w.models[p.model_line_id] || {}; return { pad: p, model_name: m.model_name || '', resin: m.resin_type || '', model_seq: m.model_seq || 0 }; })
      .sort(function (a, b) { return (a.model_seq - b.model_seq) || (a.pad.pad_seq - b.pad.pad_seq); });
    return PK.lineBalances(list, w.packed[o.order_id] || {});
  }
  /** Flute of each cut size, by pad key and order: a pad nobody has packed yet still shows the flute it was cut in. Draft cutting never counts. */
  function cutFlutes(ctx) {
    var head = {}, out = {};
    T(ctx, 'Cutting_Entries').all().forEach(function (e) { if (e.status !== 'Draft' && e.order_id) head[e.cutting_entry_id] = e; });
    T(ctx, 'Cutting_Entry_Sizes').all().forEach(function (z) { var e = head[z.cutting_entry_id]; if (!e || !e.flute) return; var k = e.order_id + '#' + PK.padKey(z.component, z.length_mm, z.width_mm, z.height_mm); (out[k] = out[k] || {})[e.flute] = 1; });
    return out;
  }
  function specRows(o, bal, w, cf) {
    return bal.map(function (b, i) {
      var p0 = b.pm.pad, bk = (w.packed[o.order_id] || {})[b.key] || { ids: [], parts: [] }, fl = {};
      bk.parts.forEach(function (x) { if (x.flute) fl[x.flute] = 1; }); Object.keys(cf[o.order_id + '#' + b.key] || {}).forEach(function (f) { fl[f] = 1; });
      return { row_no: i + 1, pad_line_id: p0.pad_line_id, model_name: b.pm.model_name, component: p0.pad_type, length_mm: p0.length_mm, width_mm: p0.width_mm, thickness_mm: p0.thickness_mm, distributor_mm: p0.distributor_mm, resin: b.pm.resin, flute: Object.keys(fl).sort().join(' / '),
        ordered_pcs: b.ordered, packed_pcs: b.packed, pending_pcs: Math.max(0, b.ordered - b.packed), excess_pcs: Math.max(0, b.packed - b.ordered), progress: pct(Math.min(b.packed, b.ordered), b.ordered), status: lineStatus(b.ordered, b.packed), entry_ids: bk.ids.slice().sort(),
        contrib: bk.parts.map(function (x) { return { entry_id: x.entry_id, packing_date: x.date, packed_pcs: x.pcs, outboxes: x.boxes, outbox: x.box, source_id: x.source_id, status: x.status }; }).sort(function (a, b) { return cmp(b.packing_date, a.packing_date) || cmp(b.entry_id, a.entry_id); }) };
    });
  }
  function lineStatus(ordered, packed) { return packed <= 0 ? NOT : packed >= ordered ? FULL : PART; }
  function orderSummary(o, bal) {
    var ordered = 0, packed = 0, pending = 0;
    bal.forEach(function (b) { ordered += b.ordered; packed += b.packed; pending += Math.max(0, b.ordered - b.packed); });
    var done = ordered - pending;
    return { order_id: o.order_id, order_date: o.order_date, customer_id: o.customer_id, party_name: o.customer_name, order_status: o.status, lines: bal.length, ordered_pcs: ordered, packed_pcs: packed, pending_pcs: pending,
      progress: pct(done, ordered), status: bal.length === 0 || packed <= 0 ? NOT : pending === 0 ? FULL : PART };
  }

  /* ================================================================ Dispatch Readiness ================================================================ */
  function entryWorld(ctx) {
    var ents = T(ctx, 'Packing_Entries').all().filter(function (e) { return PK.live(e); }), by = {};
    T(ctx, 'Packing_Entry_Details').all().forEach(function (d) { (by[d.packing_entry_id] = by[d.packing_entry_id] || []).push(d); });
    var holds = {}; T(ctx, 'Packing_Status_Log').all().forEach(function (l) { if (l.to_status === PK.ST.HOLD) holds[l.packing_entry_id] = l.reason; });
    return { ents: ents, details: by, disp: PK.dispatched(ctx), holds: holds };
  }
  function readyRow(w, e) {
    var det = (w.details[e.packing_entry_id] || []).sort(function (a, b) { return a.row_no - b.row_no; }), r = PK.readiness(e, det, w.disp, w.holds[e.packing_entry_id] || '');
    return { packing_entry_id: e.packing_entry_id, packing_date: e.packing_date, source_type: e.source_type, source_id: e.source_id, order_id: e.order_id, party_name: e.party_name, status: e.status, version: e.version,
      readiness_status: r.status, total_pcs: e.total_pcs, total_outboxes: r.total_boxes, dispatched_outboxes: r.dispatched_boxes, available_outboxes: r.available_boxes, available_outbox_cbm: r.available_cbm, available_pcs: r.available_pcs,
      hold_reason: r.hold_reason, dispatchable: r.dispatchable, total_outbox_cbm: e.total_outbox_cbm };
  }
  function detailView(d, disp) {
    var b = PK.detailBalance(d, disp);
    return Object.assign({}, d, b, { partial_carton_pcs: d.partial_pads, has_partial_carton: d.partial_pads > 0 });
  }
  function entryPatterns(ctx, ex) { return T(ctx, 'Packing_Status_Log').all().filter(function (l) { return l.packing_entry_id === ex; }); }

  /* ================================================================ Packing Reports ================================================================ */
  var GROUPS = ['date', 'party', 'order', 'model', 'source', 'size', 'resin', 'flute', 'gsm'];
  var NONE_PARTY = 'Stock / no party', NOT_REC = 'Not recorded';
  function sizeLabel(r) { return r.length_mm + ' × ' + r.width_mm + ' × ' + r.thickness_mm; }
  function groupKey(g, r) {
    if (g === 'date') return { key: r.packing_date, label: r.packing_date };
    if (g === 'party') { var n = r.party_name || NONE_PARTY; return { key: n, label: n }; }
    if (g === 'order') { var o = r.order_id || ''; return { key: o, label: o || 'Stock / no order' }; }
    if (g === 'model') { var mn = r.model_name || ''; return { key: mn, label: mn || NOT_REC }; }
    if (g === 'source') return { key: r.source_type + '|' + r.source_id, label: r.source_type + ' · ' + r.source_id };
    if (g === 'size') return { key: sizeLabel(r), label: sizeLabel(r) };
    if (g === 'resin') return { key: r.resin || '', label: r.resin || NOT_REC };
    if (g === 'flute') return { key: r.flute || '', label: r.flute || NOT_REC };
    return { key: r.gsm || '', label: r.gsm || NOT_REC };
  }
  function addTo(o, r) { o.pads += r.packed_pcs; o.pad_cbm += r.pad_cbm; o.outboxes += r.total_outboxes; o.outbox_cbm += r.outbox_cbm; }
  function fin(o) { o.pad_cbm = fix(o.pad_cbm); o.outbox_cbm = fix(o.outbox_cbm); return o; }
  function grouped(rows, g) {
    var m = {}, order = [];
    rows.forEach(function (r) {
      var k = groupKey(g, r), o = m[k.key];
      if (!o) { o = m[k.key] = { key: k.key, label: k.label, pads: 0, pad_cbm: 0, outboxes: 0, outbox_cbm: 0, ids: {}, specs: {} }; order.push(k.key); }
      addTo(o, r); o.ids[r.packing_entry_id] = 1;
      if (g === 'size') o.specs[(r.resin || '—') + ' · ' + (r.flute || '—')] = 1;
    });
    var out = order.map(function (k) { var o = m[k]; return fin({ key: o.key, label: o.label, sub: g === 'size' ? Object.keys(o.specs).join(', ') : '', entries: Object.keys(o.ids).length, pads: o.pads, pad_cbm: o.pad_cbm, outboxes: o.outboxes, outbox_cbm: o.outbox_cbm }); });
    out.sort(g === 'date' ? function (a, b) { return cmp(a.key, b.key); } : function (a, b) { return (b.pads - a.pads) || cmp(a.label, b.label); });
    return out;
  }
  function buckets(rows, per) {
    var unit, list = [], idx = {};
    function mk(key, label) { var b = { key: key, label: label, pads: 0, pad_cbm: 0, outboxes: 0, outbox_cbm: 0 }; idx[key] = b; list.push(b); return b; }
    if (per.mode === 'daily') {
      unit = 'entry'; var ids = uniq(rows.map(function (r) { return r.packing_entry_id; })).sort(); ids.forEach(function (id) { mk(id, id); });
      rows.forEach(function (r) { addTo(idx[r.packing_entry_id], r); });
    } else {
      var days = Math.round((Date.parse(per.end) - Date.parse(per.start)) / 86400000) + 1;
      if (per.mode === 'custom' && days > 62) {
        unit = 'week'; var ws = weekStart(per.start); while (ws <= per.end) { mk(ws, ws); ws = addDays(ws, 7); }
        rows.forEach(function (r) { addTo(idx[weekStart(r.packing_date)], r); });
      } else {
        unit = 'day'; for (var d = per.start; d <= per.end; d = addDays(d, 1)) mk(d, d);
        rows.forEach(function (r) { addTo(idx[r.packing_date], r); });
      }
    }
    list.forEach(fin); return { unit: unit, buckets: list };
  }
  function periodFor(ctx, p) {
    var mode = S(p.mode, 10) || 'daily', today = X.today(ctx), errs = [], e = function (path, msg) { X.err(errs, path, msg); }, per = { mode: mode, start: '', end: '' };
    if (['daily', 'weekly', 'monthly', 'custom'].indexOf(mode) < 0) throw VGS.Err('VALIDATION', 'Choose Daily, Weekly, Monthly or Custom Date Range.');
    if (mode === 'daily' || mode === 'weekly') {
      var d = S(p.date, 10) || today; if (!U().isDate(d)) { e('date', 'Choose a valid date.'); _checkErrs(errs); }
      if (mode === 'daily') { per.start = d; per.end = d; } else { per.start = weekStart(d); per.end = addDays(per.start, 6); }
      per.date = d;
    } else if (mode === 'monthly') {
      var m = S(p.month, 7) || today.slice(0, 7); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) { e('month', 'Choose a valid month and year.'); _checkErrs(errs); }
      per.start = m + '-01'; per.end = monthEnd(m); per.month = m;
    } else {
      var a = S(p.start, 10), b = S(p.end, 10);
      if (!U().isDate(a)) e('start', 'Enter the From Date.'); if (!U().isDate(b)) e('end', 'Enter the To Date.');
      _checkErrs(errs);
      if (a > b) { e('start', 'The From Date cannot be later than the To Date.'); _checkErrs(errs); }
      per.start = a; per.end = b;
    }
    return per;
  }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    /* ---------------------------------------------------------------- Order Wise Packing Status ---------------------------------------------------------------- */
    reg('pack.orders', false, function (ctx, user, p) {
      var f = { q_order: S(p.q_order, 60), q_party: S(p.q_party, 60), q_model: S(p.q_model, 60), status: S(p.status, 20), start: S(p.start, 10), end: S(p.end, 10) }, errs = [];
      if (f.status && [NOT, PART, FULL].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose Not Started, Partially Packed or Fully Packed.');
      if (f.start && !U().isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !U().isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.');
      _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); }
      var w = orderWorld(ctx), cf = cutFlutes(ctx), qo = U().key(f.q_order), qp = U().key(f.q_party), qm = U().key(f.q_model), sort = S(p.sort, 12) || 'date', dir = S(p.dir, 4) === 'asc' ? 1 : -1;
      var rows = T(ctx, 'Sales_Orders').all().filter(function (o) {
        if (o.status === 'Cancelled') return false;
        if (qo && U().key(o.order_id).indexOf(qo) < 0) return false; if (qp && U().key(o.customer_name).indexOf(qp) < 0) return false;
        if (f.start && o.order_date < f.start) return false; if (f.end && o.order_date > f.end) return false; return true;
      }).map(function (o) { var bal = orderBalances(w, o), r = orderSummary(o, bal), ms = uniq(bal.map(function (b) { return b.pm.model_name; })); r.models = ms.join(', '); r.lines_detail = specRows(o, bal, w, cf); return r; })
        .filter(function (r) { return !qm || U().key(r.models).indexOf(qm) >= 0; });
      var k = { orders: rows.length, fully: 0, partial: 0, not_started: 0, pending_pcs: 0, ordered_pcs: 0, packed_pcs: 0 };   // the cards ignore the status filter so they still show the whole picture
      rows.forEach(function (r) { if (r.status === FULL) k.fully++; else if (r.status === PART) k.partial++; else k.not_started++; k.pending_pcs += r.pending_pcs; k.ordered_pcs += r.ordered_pcs; k.packed_pcs += r.packed_pcs; });
      if (f.status) rows = rows.filter(function (r) { return r.status === f.status; });
      var key = { pending: 'pending_pcs', progress: 'progress', date: 'order_date', order: 'order_id', party: 'party_name' }[sort] || 'order_date';
      rows.sort(function (a, b) { return (cmp(a[key], b[key]) * dir) || cmp(b.order_id, a.order_id); });
      k.progress = pct(k.ordered_pcs - k.pending_pcs, k.ordered_pcs);
      return { filters: f, sort: sort, kpi: k, rows: rows };
    });

    reg('pack.order.get', false, function (ctx, user, p) {
      var id = S(p.order_id, 60), o = T(ctx, 'Sales_Orders').all().filter(function (x) { return x.order_id === id; })[0];
      if (!o) throw VGS.Err('NOT_FOUND', 'Sales Order not found.');
      var w = orderWorld(ctx), bal = orderBalances(w, o), packed = w.packed[id] || {}, seen = {}, sum = orderSummary(o, bal);
      var lines = bal.map(function (b) {
        var p0 = b.pm.pad, bk = packed[b.key] || { ids: [], parts: [] }; seen[b.key] = 1;
        return { pad_line_id: p0.pad_line_id, model_name: b.pm.model_name, component: p0.pad_type, length_mm: p0.length_mm, width_mm: p0.width_mm, thickness_mm: p0.thickness_mm, resin: b.pm.resin, flute: uniq(bk.parts.map(function (x) { return x.flute; })).join(' / '), gsm: '',
          ordered_pcs: b.ordered, packed_pcs: b.packed, pending_pcs: Math.max(0, b.ordered - b.packed), excess_pcs: Math.max(0, b.packed - b.ordered), progress: pct(Math.min(b.packed, b.ordered), b.ordered), status: lineStatus(b.ordered, b.packed), entry_ids: bk.ids.slice().sort() };
      });
      var unmatched = Object.keys(packed).filter(function (k) { return !seen[k]; }).map(function (k) { var q = k.split('|'); return { component: q[0], length_mm: +q[1], width_mm: +q[2], thickness_mm: +q[3], packed_pcs: packed[k].pcs, entry_ids: packed[k].ids.slice().sort() }; });
      var ew = entryWorld(ctx), entries = ew.ents.filter(function (e) { return e.order_id === id; }).map(function (e) { return readyRow(ew, e); }).sort(function (a, b) { return cmp(b.packing_date, a.packing_date) || cmp(b.packing_entry_id, a.packing_entry_id); });
      return { order: Object.assign({}, sum, { items_version: o.items_version, version: o.version, customer_po: o.customer_po }), lines: lines, unmatched: unmatched, entries: entries };
    });

    /* ---------------------------------------------------------------- Dispatch Readiness ---------------------------------------------------------------- */
    reg('pack.ready.list', false, function (ctx, user, p) {
      var f = { status: S(p.status, 30), q: S(p.q, 60), start: S(p.start, 10), end: S(p.end, 10) }, errs = [];
      if (f.status && READY_STATES.indexOf(f.status) < 0) X.err(errs, 'status', 'Choose a readiness status from the list.');
      if (f.start && !U().isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !U().isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.');
      _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); }
      var w = entryWorld(ctx), q = U().key(f.q), rows = w.ents.filter(function (e) {
        if (f.start && e.packing_date < f.start) return false; if (f.end && e.packing_date > f.end) return false;
        if (q && U().key(e.packing_entry_id).indexOf(q) < 0 && U().key(e.source_id).indexOf(q) < 0 && U().key(e.order_id).indexOf(q) < 0 && U().key(e.party_name).indexOf(q) < 0) return false; return true;
      }).map(function (e) { return readyRow(w, e); });
      var k = { ready_entries: 0, ready_outboxes: 0, ready_outbox_cbm: 0, hold_entries: 0 };   // cartons already dispatched are never ready; On Hold and Packed are not ready
      rows.forEach(function (r) { if (r.dispatchable) { k.ready_entries++; k.ready_outboxes += r.available_outboxes; k.ready_outbox_cbm += r.available_outbox_cbm; } if (r.readiness_status === 'On Hold') k.hold_entries++; });
      k.ready_outbox_cbm = fix(k.ready_outbox_cbm);
      if (f.status) rows = rows.filter(function (r) { return r.readiness_status === f.status; });
      rows.sort(function (a, b) { return cmp(b.packing_date, a.packing_date) || cmp(b.packing_entry_id, a.packing_entry_id); });
      var out = { filters: f, kpi: k, rows: rows };
      if (p.with_details) out.details = rows.filter(function (r) { return r.dispatchable; }).map(function (r) { return { packing_entry_id: r.packing_entry_id, details: (w.details[r.packing_entry_id] || []).sort(function (a, b) { return a.row_no - b.row_no; }).map(function (d) { return detailView(d, w.disp.byDetail); }) }; });
      return out;
    });

    /* ---------------------------------------------------------------- Dispatch Readiness, order level (Dispatch Control Centre) ----------------------------------------------------------------
     * A read-only roll-up of the same entry rows pack.ready.list uses: no stock is written here, ever. Nothing is Ready until someone approves the packing entry (pack.readiness);
     * held and unapproved cartons are shown but never counted as dispatchable. Dispatch progress comes from the live Packing_Dispatch_Lines. */
    reg('pack.ready.orders', false, function (ctx, user, p) {
      var f = { q_order: S(p.q_order, 60), q_party: S(p.q_party, 60), q_entry: S(p.q_entry, 40), status: S(p.status, 30), start: S(p.start, 10), end: S(p.end, 10), view: S(p.view, 10) === 'history' ? 'history' : 'active' }, errs = [];
      if (f.status && ['Packed', 'Ready for Dispatch', 'On Hold', 'Partially Dispatched'].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose a readiness status from the list.');
      if (f.start && !U().isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !U().isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.');
      _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); }
      var w = entryWorld(ctx), today = X.today(ctx), orders = {}, models = {}, mline = {}, soDate = {}, soParty = {};
      T(ctx, 'Sales_Order_Models').all().forEach(function (m) { mline[m.model_line_id] = m; });
      T(ctx, 'Sales_Order_Pads').all().forEach(function (pd) { var m = mline[pd.model_line_id]; if (m && m.model_name) models[pd.order_id + '#' + PK.padKey(pd.pad_type, pd.length_mm, pd.width_mm, pd.thickness_mm)] = m.model_name; });
      T(ctx, 'Sales_Orders').all().forEach(function (o) { soDate[o.order_id] = o.order_date; soParty[o.order_id] = o.customer_name; });
      var cuts = {}; T(ctx, 'Cutting_Entries').all().forEach(function (c) { cuts[c.cutting_entry_id] = c; });
      var order = [];
      w.ents.forEach(function (e) {
        var key = e.order_id ? e.order_id : 'STOCK|' + e.source_type + '|' + e.source_id, o = orders[key];
        if (!o) { o = orders[key] = { key: key, kind: e.order_id ? 'order' : 'stock', order_id: e.order_id || '', source_id: e.source_id, order_date: soDate[e.order_id] || '', party_name: soParty[e.order_id] || e.party_name || '', entries: [], _m: [], _hold: [], _match: false }; order.push(o); }
        var r = readyRow(w, e), det = (w.details[e.packing_entry_id] || []).slice().sort(function (a, b) { return a.row_no - b.row_no; });
        r.details = det.map(function (d) {
          var v = detailView(d, w.disp.byDetail), mn = (e.order_id && models[e.order_id + '#' + PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm)]) || '';
          return { packing_detail_id: d.packing_detail_id, row_no: d.row_no, model_name: mn, component: d.component, length_mm: d.length_mm, width_mm: d.width_mm, thickness_mm: d.thickness_mm, flute: d.flute, resin: d.resin,
            packed_pcs: d.packed_pcs, pads_per_outbox: d.pads_per_outbox, full_outboxes: d.full_outboxes, partial_pads: d.partial_pads, total_outboxes: d.total_outboxes, outbox_length_mm: d.outbox_length_mm, outbox_width_mm: d.outbox_width_mm, outbox_height_mm: d.outbox_height_mm,
            outbox_cbm: d.outbox_cbm, dispatched_boxes: v.dispatched_boxes, dispatched_pcs: v.dispatched_pcs, remaining_boxes: v.remaining_boxes, remaining_pcs: v.remaining_pcs, remaining_cbm: v.remaining_cbm };
        });
        r.details.forEach(function (d) { if (d.model_name && o._m.indexOf(d.model_name) < 0) o._m.push(d.model_name); });
        if (r.hold_reason && o._hold.indexOf(r.hold_reason) < 0) o._hold.push(r.hold_reason);
        r.matched = !(f.q_entry && U().key(r.packing_entry_id).indexOf(U().key(f.q_entry)) < 0) && !(f.start && r.packing_date < f.start) && !(f.end && r.packing_date > f.end);
        if (r.matched) o._match = true;
        o.entries.push(r);
      });
      var qo = U().key(f.q_order), qp = U().key(f.q_party), all = [];
      order.forEach(function (o) {
        var t = { packed_pcs: 0, packed_outboxes: 0, dispatched_outboxes: 0, dispatched_pcs: 0, available_outboxes: 0, available_cbm: 0, available_pcs: 0, awaiting_outboxes: 0, awaiting_pcs: 0, held_outboxes: 0, held_pcs: 0, ready_entries: 0, held_entries: 0 }, dis = 0, first = '', firstDet = '', oldest = '';
        o.entries.sort(function (a, b) { return cmp(a.packing_date, b.packing_date) || cmp(a.packing_entry_id, b.packing_entry_id); });
        o.entries.forEach(function (r) {
          t.packed_pcs += r.total_pcs; t.packed_outboxes += r.total_outboxes; t.dispatched_outboxes += r.dispatched_outboxes; r.details.forEach(function (d) { t.dispatched_pcs += d.dispatched_pcs; });
          if (r.dispatchable) { t.available_outboxes += r.available_outboxes; t.available_cbm += r.available_outbox_cbm; t.available_pcs += r.available_pcs; t.ready_entries++; if (!first) first = r.packing_entry_id; if (!oldest) oldest = r.packing_date;
            if (!firstDet) r.details.forEach(function (d) { if (!firstDet && d.remaining_boxes > 0) firstDet = d.packing_detail_id; }); }
          else if (r.readiness_status === 'On Hold') { t.held_outboxes += r.available_outboxes; t.held_pcs += r.available_pcs; t.held_entries++; }
          else if (r.readiness_status !== 'Fully Dispatched' && r.available_outboxes > 0) { t.awaiting_outboxes += r.available_outboxes; t.awaiting_pcs += r.available_pcs; }
        });
        var left = t.packed_outboxes - t.dispatched_outboxes, st;
        if (t.packed_outboxes > 0 && left === 0 && t.dispatched_outboxes > 0) st = 'Fully Dispatched';
        else if (t.available_outboxes > 0) st = t.dispatched_outboxes > 0 ? 'Partially Dispatched' : 'Ready for Dispatch';
        else if (t.held_outboxes > 0) st = 'On Hold';
        else st = 'Packed';
        var dates = o.entries.map(function (r) { return r.packing_date; });
        Object.assign(o, t, { available_cbm: fix(t.available_cbm), status: st, progress: pct(t.dispatched_outboxes, t.packed_outboxes), remaining_outboxes: left, models: o._m.join(', '), hold_reasons: o._hold.join('; '), entry_count: o.entries.length,
          first_packed: dates[0], last_packed: dates[dates.length - 1], oldest_ready_date: oldest, proceed_entry: first, proceed_detail: firstDet });
        delete o._m; delete o._hold;
        var match = o._match; delete o._match;
        if (qo && U().key(o.order_id).indexOf(qo) < 0 && !(o.kind === 'stock' && U().key(o.source_id).indexOf(qo) >= 0)) return;
        if (qp && U().key(o.party_name).indexOf(qp) < 0) return;
        if ((f.q_entry || f.start || f.end) && !match) return;
        all.push(o);
      });
      var live = all.filter(function (o) { return o.status !== 'Fully Dispatched'; }), done = all.filter(function (o) { return o.status === 'Fully Dispatched'; });
      var k = { ready_orders: 0, ready_outboxes: 0, ready_outbox_cbm: 0, partial_orders: 0, hold_orders: 0, packed_orders: 0, completed_orders: done.length, active_orders: live.length };
      var s = { pads: 0, outboxes: 0, cbm: 0, awaiting_orders: 0, awaiting_outboxes: 0, awaiting_pads: 0, held_outboxes: 0, held_pads: 0 };
      live.forEach(function (o) {
        k.ready_outboxes += o.available_outboxes; k.ready_outbox_cbm += o.available_cbm; s.pads += o.available_pcs; s.outboxes += o.available_outboxes; s.cbm += o.available_cbm;
        s.awaiting_outboxes += o.awaiting_outboxes; s.awaiting_pads += o.awaiting_pcs; s.held_outboxes += o.held_outboxes; s.held_pads += o.held_pcs; if (o.awaiting_outboxes > 0) s.awaiting_orders++;
        if (o.status === 'Ready for Dispatch') k.ready_orders++; else if (o.status === 'Partially Dispatched') k.partial_orders++; else if (o.status === 'On Hold') k.hold_orders++; else k.packed_orders++;
      });
      k.ready_outbox_cbm = fix(k.ready_outbox_cbm); s.cbm = fix(s.cbm);
      // insights: every line is computed from the rows above, nothing is typed in
      var ins = [], ready = live.filter(function (o) { return o.available_outboxes > 0; });
      if (ready.length) {
        var big = ready.slice().sort(function (a, b) { return (b.available_outboxes - a.available_outboxes) || cmp(a.order_id, b.order_id); })[0];
        ins.push({ tone: 'ok', text: n0(ready.length) + (ready.length === 1 ? ' order has' : ' orders have') + ' ' + n0(s.outboxes) + ' outboxes (' + fix(s.cbm).toFixed(2) + ' CBM) that can be dispatched now.' });
        ins.push({ tone: 'info', text: 'Largest ready balance: ' + (big.order_id || big.source_id) + ' with ' + n0(big.available_outboxes) + ' outboxes.' });
        var old = ready.filter(function (o) { return o.oldest_ready_date; }).sort(function (a, b) { return cmp(a.oldest_ready_date, b.oldest_ready_date); })[0];
        if (old) { var days = Math.max(0, Math.round((Date.parse(today) - Date.parse(old.oldest_ready_date)) / 86400000)); ins.push({ tone: days >= 7 ? 'warn' : 'info', text: 'Oldest ready stock: ' + (old.order_id || old.source_id) + ', packed ' + old.oldest_ready_date + (days > 0 ? ' (' + days + ' day' + (days === 1 ? '' : 's') + ' ago).' : ' (today).') }); }
      }
      if (k.partial_orders) ins.push({ tone: 'info', text: n0(k.partial_orders) + (k.partial_orders === 1 ? ' order is' : ' orders are') + ' partly dispatched and still ' + (k.partial_orders === 1 ? 'has' : 'have') + ' cartons to go.' });
      if (s.awaiting_outboxes) ins.push({ tone: 'warn', text: n0(s.awaiting_outboxes) + ' packed outboxes in ' + n0(s.awaiting_orders) + (s.awaiting_orders === 1 ? ' order are' : ' orders are') + ' waiting to be marked Ready for Dispatch.' });
      if (s.held_outboxes) ins.push({ tone: 'crit', text: n0(s.held_outboxes) + ' outboxes are on hold and cannot be dispatched until released.' });
      if (!ins.length && !live.length) ins.push({ tone: 'info', text: 'No packed goods are waiting for dispatch.' });
      var st = f.status; var shown = (f.view === 'history' ? done : live).filter(function (o) { return !st || o.status === st; });
      shown.sort(function (a, b) { return cmp(b.last_packed, a.last_packed) || cmp(b.key, a.key); });
      return { filters: f, today: today, kpi: k, stock: s, insights: ins, counts: { ready: k.ready_orders, partial: k.partial_orders, hold: k.hold_orders, packed: k.packed_orders, completed: done.length }, rows: shown };
    });

    reg('pack.ready.get', false, function (ctx, user, p) {
      var r = PK.loadEntry(ctx, S(p.entry_id, 40)), id = r.h.packing_entry_id, disp = PK.dispatched(ctx), hold = PK.lastHoldReason(ctx, id), rd = PK.readiness(r.h, r.details, disp, hold);
      return { entry: r.h, readiness: rd, details: r.details.map(function (d) { return detailView(d, disp.byDetail); }),
        dispatch_lines: T(ctx, 'Packing_Dispatch_Lines').all().filter(function (l) { return l.packing_entry_id === id; }).sort(function (a, b) { return cmp(a.created_at, b.created_at); }),
        status_log: entryPatterns(ctx, id).reverse(), history: T(ctx, 'Audit_Log').all().filter(function (a) { return a.module === 'Packing' && a.ref_id === id; }).slice(-100).reverse() };
    });

    /** Mark an entry Ready for Dispatch, or put it On Hold with a reason. Dispatch states are not selectable: they come from dispatch links. */
    reg('pack.readiness', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var r = PK.loadEntry(ctx, S(p.entry_id, 40)), h = r.h, action = S(p.action, 10), reason = S(p.reason, 300), st = PK.ST, now = ctx.now(), rd = PK.readiness(h, r.details, PK.dispatched(ctx), '');
        if (h.status === st.CANCELLED) throw VGS.Err('CONFLICT', 'This packing entry was cancelled.');
        if (h.status === st.DRAFT) throw VGS.Err('CONFLICT', 'This packing entry is still a draft. Submit it before marking it Ready for Dispatch.');
        if (rd.status === 'Fully Dispatched') throw VGS.Err('CONFLICT', 'All cartons of this entry have been dispatched.');
        if (p.expected_status && p.expected_status !== h.status) throw VGS.Err('CONFLICT', 'The status of this entry was changed by someone else. Reload and try again.');
        var to;
        if (action === 'ready') { if (h.status === st.READY) throw VGS.Err('CONFLICT', 'This entry is already Ready for Dispatch.'); to = st.READY; }
        else if (action === 'hold') {
          if (h.status === st.HOLD) throw VGS.Err('CONFLICT', 'This entry is already On Hold.');
          if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter the reason for the hold.', [{ path: 'reason', message: 'Enter the hold reason (quality issue, quantity discrepancy, documentation issue…), at least 3 characters.' }]);
          to = st.HOLD;
        } else throw VGS.Err('VALIDATION', 'Choose Ready for Dispatch or On Hold.');
        var from = h.status; h.status = to; h.updated_by = user.name; h.updated_by_id = user.user_id; h.updated_at = now;
        T(ctx, 'Packing_Entries').save('packing_entry_id', h);
        T(ctx, 'Packing_Status_Log').insert([{ log_id: X.id(ctx, 'PSL', 'PSL', false), packing_entry_id: h.packing_entry_id, from_status: from, to_status: to, reason: reason, changed_by: user.name, changed_by_id: user.user_id, changed_at: now }]);
        auditEntry(ctx, user, h.packing_entry_id, [{ action: to === st.HOLD ? 'PAK_HOLD' : 'PAK_READY', field: 'Readiness', from: from, to: to, reason: reason }]);
        var after = PK.readiness(h, r.details, PK.dispatched(ctx), to === st.HOLD ? reason : '');
        return { entry_id: h.packing_entry_id, status: to, readiness: after };
      });
    });

    /** Cancel an entry: it stops counting everywhere and its pieces become packable again. The entry, its lines and its history stay on file. Blocked once any carton was dispatched. */
    reg('pack.cancel', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var r = PK.loadEntry(ctx, S(p.entry_id, 40)), h = r.h, reason = S(p.reason, 300), st = PK.ST, now = ctx.now();
        if (h.status === st.CANCELLED) throw VGS.Err('CONFLICT', 'This packing entry is already cancelled.');
        require_version(h, p.expected_version);
        if (PK.dispatched(ctx).byEntry[h.packing_entry_id]) throw VGS.Err('CONFLICT', 'Cartons of this entry have already been dispatched. Reverse the dispatch before cancelling.');
        if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter the reason for cancelling.', [{ path: 'reason', message: 'Enter the reason for cancelling, at least 3 characters.' }]);
        var from = h.status;
        T(ctx, 'Packing_Source_Allocations').purge(function (a) { return a.packing_entry_id === h.packing_entry_id; });
        h.status = st.CANCELLED; h.version = h.version + 1; h.updated_by = user.name; h.updated_by_id = user.user_id; h.updated_at = now;
        T(ctx, 'Packing_Entries').save('packing_entry_id', h);
        T(ctx, 'Packing_Status_Log').insert([{ log_id: X.id(ctx, 'PSL', 'PSL', false), packing_entry_id: h.packing_entry_id, from_status: from, to_status: st.CANCELLED, reason: reason, changed_by: user.name, changed_by_id: user.user_id, changed_at: now }]);
        auditEntry(ctx, user, h.packing_entry_id, [{ action: 'PAK_CANCEL', field: 'Packing entry', from: from + ' (' + h.total_pcs + ' pcs, ' + h.total_outboxes + ' outbox(es))', to: 'Cancelled', reason: reason }]);
        return { entry_id: h.packing_entry_id, status: st.CANCELLED, version: h.version };
      });
    });
    function require_version(h, expected) { X.optimistic(h, expected, 'packing entry'); }

    /* ---------------------------------------------------------------- the Dispatch Department link ---------------------------------------------------------------- */
    /** Records that cartons of packing detail lines were dispatched on a dispatch entry. Only cartons of entries that are Ready for Dispatch can go; never more than remain.
     *  A partial carton keeps its real piece count (`partial_cartons` 0 or 1 per pad size). Repacking / carton splitting is not supported and is refused rather than guessed. */
    PK.linkLines = function (ctx, user, p) {
      var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id.');
      return ctx.lock.run(function () {
        var tL = T(ctx, 'Packing_Dispatch_Lines'), all = tL.all(), dup = all.filter(function (l) { return l.request_id === rid; })[0];
        if (dup) return { dispatch_entry_id: dup.dispatch_entry_id, replay: true };
        var errs = [], e = function (path, msg) { X.err(errs, path, msg); }, dno = S(p.dispatch_entry_id, 40), date = S(p.dispatch_date, 10), today = X.today(ctx), now = ctx.now(), st = PK.ST;
        if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,39}$/.test(dno)) e('dispatch_entry_id', 'Enter the Dispatch Entry ID (letters, digits, - _ . / only).');
        else if (all.some(function (l) { return l.dispatch_entry_id === dno && l.state === 'Active'; })) e('dispatch_entry_id', 'Dispatch entry ' + dno + ' is already linked to packed cartons.');
        if (!U().isDate(date)) e('dispatch_date', 'Enter the dispatch date.'); else if (date > today) e('dispatch_date', 'The dispatch date cannot be in the future.');
        var raw = Array.isArray(p.lines) ? p.lines : []; if (!raw.length) e('lines', 'Add at least one packed pad size to dispatch.'); if (raw.length > 200) e('lines', 'Too many lines in one dispatch.');
        _checkErrs(errs);
        var det = {}, ents = {}, disp = PK.dispatched(ctx), seen = {}, out = [], touched = {};
        T(ctx, 'Packing_Entry_Details').all().forEach(function (d) { det[d.packing_detail_id] = d; });
        T(ctx, 'Packing_Entries').all().forEach(function (x) { ents[x.packing_entry_id] = x; });
        raw.forEach(function (r, i) {
          var pth = 'lines[' + i + '].', id = S(r.packing_detail_id, 60), d = det[id];
          if (!d) { e(pth + 'packing_detail_id', 'Line ' + (i + 1) + ': this packed line was not found.'); return; }
          if (seen[id]) { e(pth + 'packing_detail_id', 'Line ' + (i + 1) + ': the same packed line is listed twice.'); return; } seen[id] = 1;
          var en = ents[d.packing_entry_id], lab = d.packing_entry_id + ' ' + d.component + ' ' + d.length_mm + '×' + d.width_mm + '×' + d.thickness_mm + ': ';
          if (en.status === st.CANCELLED) { e(pth + 'packing_detail_id', lab + 'the packing entry was cancelled.'); return; }
          if (en.status === st.HOLD) { e(pth + 'packing_detail_id', lab + 'the packing entry is On Hold (' + (PK.lastHoldReason(ctx, en.packing_entry_id) || 'no reason recorded') + ').'); return; }
          if (en.status !== st.READY) { e(pth + 'packing_detail_id', lab + 'the packing entry has not been marked Ready for Dispatch.'); return; }
          if (date < en.packing_date) { e('dispatch_date', 'The dispatch date cannot be before the packing date (' + en.packing_date + ') of ' + en.packing_entry_id + '.'); return; }
          var full = r.full_cartons === undefined || r.full_cartons === '' ? 0 : num(r.full_cartons), part = r.partial_cartons === undefined || r.partial_cartons === '' ? 0 : num(r.partial_cartons);
          if (!isInt(full) || full < 0) { e(pth + 'full_cartons', lab + 'full cartons must be a whole number, 0 or more.'); return; }
          if (!isInt(part) || part < 0 || part > 1) { e(pth + 'partial_cartons', lab + 'partial cartons must be 0 or 1 (a size has at most one partly filled carton).'); return; }
          if (full + part === 0) { e(pth + 'full_cartons', lab + 'enter the cartons dispatched.'); return; }
          var b = PK.detailBalance(d, disp.byDetail);
          if (full > b.remaining_full) { e(pth + 'full_cartons', lab + 'only ' + b.remaining_full + ' full carton(s) remain (you entered ' + full + ').'); return; }
          if (part > b.remaining_partial) { e(pth + 'partial_cartons', lab + (d.partial_pads > 0 ? 'the partial carton was already dispatched.' : 'there is no partly filled carton for this size.')); return; }
          var ol = r.outbox_length_mm, ow = r.outbox_width_mm, oh = r.outbox_height_mm, ovr = !(ol === undefined && ow === undefined && oh === undefined) && !(ol === '' && ow === '' && oh === ''), perCbm;
          if (ovr) {   // carton size override (CBM only): the Dispatch Department supplies it after checking authority and reason; the pieces and cartons are still limited to what was packed
            ol = num(ol); ow = num(ow); oh = num(oh);
            if (![ol, ow, oh].every(function (v) { return isFinite(v) && v > 0 && v <= PK.MAX_DIM; })) { e(pth + 'outbox_length_mm', lab + 'enter all three outbox dimensions as numbers above 0.'); return; }
            perCbm = (ol * ow * oh) / 1e9;
          } else perCbm = (d.outbox_length_mm * d.outbox_width_mm * d.outbox_height_mm) / 1e9;
          out.push({ d: d, en: en, full: full, part: part, pcs: full * d.pads_per_outbox + part * d.partial_pads, cbm: fix(perCbm * (full + part)) });
        });
        _checkErrs(errs);
        var lines = out.map(function (o) { touched[o.en.packing_entry_id] = (touched[o.en.packing_entry_id] || []).concat([o]); return { dispatch_line_id: X.id(ctx, 'DPL', 'DPL', false), dispatch_entry_id: dno, packing_entry_id: o.en.packing_entry_id, packing_detail_id: o.d.packing_detail_id, dispatch_date: date,
          full_cartons: o.full, partial_cartons: o.part, dispatched_pcs: o.pcs, carton_cbm: o.cbm, state: 'Active', request_id: rid, created_by: user.name, created_by_id: user.user_id, created_at: now, reversed_by: '', reversed_at: '', reverse_reason: '' }; });
        tL.insert(lines);
        var after = PK.dispatched(ctx), res = [];
        Object.keys(touched).forEach(function (id) {
          var L = PK.loadEntry(ctx, id), rd = PK.readiness(L.h, L.details, after, ''), pcs = 0, boxes = 0; touched[id].forEach(function (o) { pcs += o.pcs; boxes += o.full + o.part; });
          auditEntry(ctx, user, id, [{ action: 'PAK_DISPATCH', field: 'Dispatch ' + dno, from: '', to: boxes + ' carton(s), ' + pcs + ' pcs dispatched; ' + rd.available_boxes + ' left (' + rd.status + ')', reason: '' }]);
          res.push({ entry_id: id, cartons: boxes, pcs: pcs, readiness_status: rd.status, available_outboxes: rd.available_boxes });
        });
        return { dispatch_entry_id: dno, lines: lines.length, entries: res };
      });
    };
    reg('pack.dispatch.link', false, function (ctx, user, p) { return PK.linkLines(ctx, user, p); });

    /** Takes a dispatch entry's cartons back into packed stock (e.g. a dispatch entry was cancelled). The links are kept, marked Reversed, with who/when/why. */
    PK.reverseLines = function (ctx, user, p) {
      return ctx.lock.run(function () {
        var dno = S(p.dispatch_entry_id, 40), reason = S(p.reason, 300), now = ctx.now(), tL = T(ctx, 'Packing_Dispatch_Lines'), mine = tL.all().filter(function (l) { return l.dispatch_entry_id === dno && l.state === 'Active'; });
        if (!mine.length) throw VGS.Err('NOT_FOUND', 'No active dispatch links were found for ' + (dno || 'that dispatch entry') + '.');
        if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter the reason for reversing.', [{ path: 'reason', message: 'Enter the reason, at least 3 characters.' }]);
        var by = {}; mine.forEach(function (l) { l.state = 'Reversed'; l.reversed_by = user.name; l.reversed_at = now; l.reverse_reason = reason; tL.save('dispatch_line_id', l); var b = by[l.packing_entry_id] = by[l.packing_entry_id] || { boxes: 0, pcs: 0 }; b.boxes += l.full_cartons + l.partial_cartons; b.pcs += l.dispatched_pcs; });
        var after = PK.dispatched(ctx), res = [];
        Object.keys(by).forEach(function (id) {
          var L = PK.loadEntry(ctx, id), rd = PK.readiness(L.h, L.details, after, PK.lastHoldReason(ctx, id));
          auditEntry(ctx, user, id, [{ action: 'PAK_DISPATCH_REVERSE', field: 'Dispatch ' + dno, from: by[id].boxes + ' carton(s), ' + by[id].pcs + ' pcs', to: 'back in packed stock (' + rd.status + ')', reason: reason }]);
          res.push({ entry_id: id, cartons: by[id].boxes, readiness_status: rd.status, available_outboxes: rd.available_boxes });
        });
        return { dispatch_entry_id: dno, entries: res };
      });
    };
    reg('pack.dispatch.reverse', false, function (ctx, user, p) { return PK.reverseLines(ctx, user, p); });

    /* ---------------------------------------------------------------- Packing Reports ---------------------------------------------------------------- */
    reg('pack.rpt', false, function (ctx, user, p) {
      var per = periodFor(ctx, p), src = S(p.source_type, 20), g = S(p.group_by, 10) || 'date', q = U().key(S(p.q, 60)), errs = [];
      if (src && PK.SOURCES.indexOf(src) < 0) X.err(errs, 'source_type', 'Choose All Sources, Sales Order or Daily Production.');
      if (GROUPS.indexOf(g) < 0) X.err(errs, 'group_by', 'Choose a Group By option from the list.');
      _checkErrs(errs);
      var w = entryWorld(ctx), ents = {}, rows = [], entrySet = {}, fParty = S(p.party, 120), fModel = S(p.model, 120), mline = {}, models = {}, optP = {}, optM = {};
      T(ctx, 'Sales_Order_Models').all().forEach(function (m) { mline[m.model_line_id] = m; });
      T(ctx, 'Sales_Order_Pads').all().forEach(function (pd) { var m = mline[pd.model_line_id]; if (m && m.model_name) models[pd.order_id + '#' + PK.padKey(pd.pad_type, pd.length_mm, pd.width_mm, pd.thickness_mm)] = m.model_name; });
      w.ents.forEach(function (e) {
        if (!PK.live(e)) return;
        if (e.party_name) optP[e.party_name] = 1;
        (w.details[e.packing_entry_id] || []).forEach(function (d) { var mn = e.order_id && models[e.order_id + '#' + PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm)]; if (mn) optM[mn] = 1; });
      });
      w.ents.forEach(function (e) {
        if (e.packing_date < per.start || e.packing_date > per.end) return;           // the PACKING date, not the time the record was created
        if (src && e.source_type !== src) return;
        if (fParty && e.party_name !== fParty) return;
        if (q && U().key(e.packing_entry_id).indexOf(q) < 0 && U().key(e.order_id).indexOf(q) < 0 && U().key(e.source_id).indexOf(q) < 0 && U().key(e.party_name).indexOf(q) < 0) return;
        ents[e.packing_entry_id] = e;
      });
      Object.keys(ents).forEach(function (id) {
        var e = ents[id], rd = PK.readiness(e, w.details[id] || [], w.disp, '').status;
        (w.details[id] || []).forEach(function (d) {
          var mnm = (e.order_id && models[e.order_id + '#' + PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm)]) || '';
          if (fModel && mnm !== fModel) return;
          rows.push({ model_name: mnm, remarks: e.remarks || '', packing_date: e.packing_date, packing_entry_id: id, source_type: e.source_type, source_id: e.source_id, order_id: e.order_id, party_name: e.party_name, component: d.component, length_mm: d.length_mm, width_mm: d.width_mm, thickness_mm: d.thickness_mm,
            resin: d.resin, flute: d.flute, gsm: d.gsm, packed_pcs: d.packed_pcs, pad_cbm: d.pad_cbm, outbox_length_mm: d.outbox_length_mm, outbox_width_mm: d.outbox_width_mm, outbox_height_mm: d.outbox_height_mm, pads_per_outbox: d.pads_per_outbox,
            full_outboxes: d.full_outboxes, partial_pads: d.partial_pads, total_outboxes: d.total_outboxes, outbox_cbm: d.outbox_cbm, status: rd, row_no: d.row_no }); entrySet[id] = 1;
        });
      });
      rows.sort(function (a, b) { return cmp(b.packing_date, a.packing_date) || cmp(b.packing_entry_id, a.packing_entry_id) || (a.row_no - b.row_no); });
      var k = fin(rows.reduce(function (o, r) { addTo(o, r); return o; }, { entries: Object.keys(entrySet).length, pads: 0, pad_cbm: 0, outboxes: 0, outbox_cbm: 0 }));
      var ch = buckets(rows, per);
      return { today: X.today(ctx), period: per, filters: { source_type: src, q: S(p.q, 60), party: fParty, model: fModel }, options: { parties: Object.keys(optP).sort(), models: Object.keys(optM).sort() }, group_by: g, kpi: k, chart: ch, groups: grouped(rows, g), summaries: { party: grouped(rows, 'party'), size: grouped(rows, 'size') }, rows: rows, generated_at: ctx.now() };
    });
  });
})();
