/**
 * VGSIPL Packing Department — ProdPacking.gs
 * Daily Packing Entry + Packing Dashboard. Records what was ACTUALLY packed: pad pieces by size and the outer cartons (outboxes) they went into.
 *
 * Where availability comes from (the ERP has no finished-goods register, so this is the minimum linkage, stated plainly):
 *   - "Daily Production ID" = a Daily Cutting Report entry (CUT-…). It is the only record that holds pad size, pieces, flute and an order link.
 *   - Cut pieces are treated as packable as they are. Available pcs of a cut-size row = pieces cut − pieces already packed against that row.
 *   - Packing by Sales Order ID looks up that order's pad lines (Sales) and draws on the pieces cut FOR THAT ORDER with the same component and size, oldest first.
 *   - Every packed piece is recorded against the cut-size row(s) it came from (Packing_Source_Allocations), so packing by Production ID and by Sales Order
 *     draw on ONE pool and the same physical pads can never be counted twice. Ordered quantity is never treated as available stock.
 *
 * Rules: all validation (including availability, re-read from the saved records) happens inside the same lock as the write; a saved entry is "Packed" until an authorised user marks it
 * Ready for Dispatch (ProdPackingOps.gs); it is never "Dispatched" here (that belongs to Dispatch). Editing replaces the entry's own lines and allocations, so nothing is deducted twice. Reading never writes.
 * Sales, Raw Material, Resin and Cutting tables are only ever read.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};

VGS.PAK = VGS.PAK || {};
VGS.PAK.SCHEMA = {
  Packing_Entries: ['packing_entry_id', 'packing_date', 'month', 'source_type', 'source_id', 'order_id', 'customer_id', 'party_name', 'source_status', 'status', 'total_lines', 'total_pcs', 'total_pad_cbm',
    'total_outboxes', 'total_outbox_cbm', 'remarks', 'detail_seq', 'request_id', 'version', 'created_by', 'created_by_id', 'created_at', 'updated_by', 'updated_by_id', 'updated_at', 'submitted_at'],
  Packing_Entry_Details: ['packing_detail_id', 'packing_entry_id', 'detail_seq', 'row_no', 'source_line_id', 'cutting_entry_id', 'component', 'length_mm', 'width_mm', 'thickness_mm', 'resin', 'flute', 'gsm',
    'available_pcs', 'packed_pcs', 'pad_cbm', 'outbox_config_id', 'outbox_length_mm', 'outbox_width_mm', 'outbox_height_mm', 'pads_per_outbox', 'full_outboxes', 'partial_pads', 'total_outboxes', 'outbox_cbm'],
  Packing_Source_Allocations: ['alloc_id', 'packing_entry_id', 'packing_detail_id', 'cutting_size_id', 'alloc_pcs'],
  Outbox_Configuration_Master: ['config_id', 'config_name', 'pad_length_mm', 'pad_width_mm', 'pad_thickness_mm', 'outbox_length_mm', 'outbox_width_mm', 'outbox_height_mm', 'pads_per_outbox', 'active', 'notes',
    'created_by', 'created_at', 'updated_by', 'updated_at'],
  /* Phase 2. The Dispatch Department does not exist in the ERP yet, so this is the link it will write to: one row per packed detail line (pad size) shipped on a dispatch entry. */
  Packing_Dispatch_Lines: ['dispatch_line_id', 'dispatch_entry_id', 'packing_entry_id', 'packing_detail_id', 'dispatch_date', 'full_cartons', 'partial_cartons', 'dispatched_pcs', 'carton_cbm', 'state', 'request_id',
    'created_by', 'created_by_id', 'created_at', 'reversed_by', 'reversed_at', 'reverse_reason'],
  /* Every readiness change (Packed / Ready for Dispatch / On Hold / Cancelled) with its reason. Kept as its own tab so Packing_Entries keeps its columns on deployments that already ran Set up. */
  Packing_Status_Log: ['log_id', 'packing_entry_id', 'from_status', 'to_status', 'reason', 'changed_by', 'changed_by_id', 'changed_at']
};
VGS.PAK.NUMERIC = { total_lines: 1, total_pcs: 1, total_pad_cbm: 1, total_outboxes: 1, total_outbox_cbm: 1, detail_seq: 1, available_pcs: 1, packed_pcs: 1, pad_cbm: 1, outbox_length_mm: 1, outbox_width_mm: 1,
  outbox_height_mm: 1, pads_per_outbox: 1, full_outboxes: 1, partial_pads: 1, outbox_cbm: 1, alloc_pcs: 1, pad_length_mm: 1, pad_width_mm: 1, pad_thickness_mm: 1, full_cartons: 1, partial_cartons: 1, dispatched_pcs: 1, carton_cbm: 1 };
VGS.PAK.SOURCES = ['Daily Production', 'Sales Order'];
/* Entry status. A new entry is Packed; an authorised user marks it Ready for Dispatch (or On Hold with a reason). Partially / Fully Dispatched are NEVER stored: they are derived from Packing_Dispatch_Lines. */
VGS.PAK.ST = { DRAFT: 'Draft', PACKED: 'Packed', READY: 'Ready for Dispatch', HOLD: 'On Hold', CANCELLED: 'Cancelled' };
VGS.PAK.STATUS = VGS.PAK.ST.PACKED;
VGS.PAK.MAX_LINES = 200; VGS.PAK.MAX_DIM = 100000; VGS.PAK.MAX_PCS = 10000000;

(function () {
  function install() {
    if (VGS._pakInstalled) return; VGS._pakInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer';
    VGS.ADDITIVE_TABS = VGS.ADDITIVE_TABS || {}; VGS.ADDITIVE_TABS.Packing_Entries = 1;   // 'submitted_at' is appended to an existing tab; nothing existing is touched
    for (k in VGS.PAK.SCHEMA) VGS.SCHEMA[k] = VGS.PAK.SCHEMA[k];
    for (k in VGS.PAK.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = { 'pack.meta': [A, ST, P, V], 'pack.report': [A, ST, P, V], 'pack.get': [A, ST, P, V], 'pack.sources': [A, ST, P], 'pack.source': [A, ST, P], 'pack.save': [A, ST, P], 'pack.drafts': [A, ST, P], 'pack.config.save': [A, P],
      'pack.orders': [A, ST, P, V], 'pack.order.get': [A, ST, P, V], 'pack.ready.list': [A, ST, P, V], 'pack.ready.orders': [A, ST, P, V], 'pack.ready.get': [A, ST, P, V], 'pack.readiness': [A, ST, P], 'pack.cancel': [A, ST, P],
      'pack.dispatch.link': [A, ST, P], 'pack.dispatch.reverse': [A, ST, P], 'pack.rpt': [A, ST, P, V] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, PK = VGS.PAK, U = function () { return VGS.util; };
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function pad2(n) { return ('0' + n).slice(-2); }
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function whole(n) { return isFinite(n) && n >= 1 && Math.floor(n) === n; }
  function audit(ctx, user, id, list) { VGS.audit(ctx, user, list.map(function (a) { a.module = 'Packing'; a.ref_type = 'PackEntry'; a.ref_id = id; return a; })); }
  function dateKey(s) { return String(s || ''); }

  /** Pad CBM = L x W x T x pcs / 1e9 (mm). Outbox arithmetic per pad size: full = floor, partial = mod, total = ceil; a partial carton is one physical carton. Zero pcs = zero outboxes. */
  /** A Draft packing entry is saved information only: it holds no stock, is not a packed record, and every reader ignores it. */
  PK.live = function (e) { return e.status !== PK.ST.CANCELLED && e.status !== PK.ST.DRAFT; };
  PK.padCbm = function (l, w, t, pcs) { return fix((l * w * t * pcs) / 1e9); };
  PK.outbox = function (pcs, per, ol, ow, oh) {
    if (!(pcs > 0) || !(per > 0)) return { full: 0, partial: 0, total: 0, cbm: 0 };
    var full = Math.floor(pcs / per), partial = pcs % per, total = Math.ceil(pcs / per);
    return { full: full, partial: partial, total: total, cbm: fix((ol * ow * oh * total) / 1e9) };
  };

  /* ------------------------------------------------ reading the sources (all read-only) ------------------------------------------------ */
  function cutRows(ctx) {
    var heads = {}; T(ctx, 'Cutting_Entries').all().forEach(function (h) { if (h.status !== 'Draft') heads[h.cutting_entry_id] = h; });   // Draft cutting entries cannot be packed
    return T(ctx, 'Cutting_Entry_Sizes').all().filter(function (s) { return heads[s.cutting_entry_id]; }).map(function (s) { return { size: s, head: heads[s.cutting_entry_id] }; });
  }
  /** pieces already packed against each cut-size row, ignoring the entry being edited (so an edit never counts its own pieces twice). */
  function allocMap(ctx, ex) {
    var m = {}; T(ctx, 'Packing_Source_Allocations').all().forEach(function (a) { if (a.packing_entry_id !== ex) m[a.cutting_size_id] = (m[a.cutting_size_id] || 0) + a.alloc_pcs; });
    return m;
  }
  PK.packedBySize = function (ctx) { return allocMap(ctx, ''); };   // used by Cutting to protect pieces that are already packed
  function avail(r, alloc) { return Math.max(0, r.size.pieces - (alloc[r.size.cutting_size_id] || 0)); }
  function orderById(ctx, id) { return T(ctx, 'Sales_Orders').all().filter(function (o) { return o.order_id === id; })[0] || null; }
  function salesPads(ctx, o) {
    var models = {}; T(ctx, 'Sales_Order_Models').all().forEach(function (m) { if (m.order_id === o.order_id && m.items_version === o.items_version) models[m.model_line_id] = m; });
    return T(ctx, 'Sales_Order_Pads').all().filter(function (p) { return p.order_id === o.order_id && p.items_version === o.items_version; })
      .sort(function (a, b) { var ma = models[a.model_line_id] || {}, mb = models[b.model_line_id] || {}; return (ma.model_seq - mb.model_seq) || (a.pad_seq - b.pad_seq); })
      .map(function (p) { var m = models[p.model_line_id] || {}; return { pad: p, model_name: m.model_name || '', resin: m.resin_type || '' }; });
  }
  function poolOf(rows, orderId, pad) {
    return rows.filter(function (r) { var s = r.size; return r.head.order_id === orderId && s.component === pad.pad_type && s.length_mm === pad.length_mm && s.width_mm === pad.width_mm && s.height_mm === pad.thickness_mm; })
      .sort(function (a, b) { return a.head.cutting_date < b.head.cutting_date ? -1 : a.head.cutting_date > b.head.cutting_date ? 1 : a.head.cutting_entry_id < b.head.cutting_entry_id ? -1 : a.head.cutting_entry_id > b.head.cutting_entry_id ? 1 : a.size.row_no - b.size.row_no; });
  }
  function uniq(list) { var o = {}, out = []; list.forEach(function (v) { if (v && !o[v]) { o[v] = 1; out.push(v); } }); return out; }
  function orderOk(o) { return o && o.status !== 'Cancelled' && o.status !== 'Dispatched'; }

  /** Lines (one per pad size) a source offers, with what can be packed. `ex` = entry being edited (its own pieces are available to it again). */
  function sourceLines(ctx, type, id, ex) {
    var rows = cutRows(ctx), alloc = allocMap(ctx, ex), out = { source: null, lines: [] };
    if (type === 'Daily Production') {
      var mine = rows.filter(function (r) { return r.head.cutting_entry_id === id; });
      if (!mine.length) return null;
      var h = mine[0].head, o = h.order_id ? orderById(ctx, h.order_id) : null, pads = o ? salesPads(ctx, o) : [];
      out.source = { type: type, id: id, date: h.cutting_date, purpose: h.purpose, order_id: h.order_id || '', customer_id: o ? o.customer_id : '', party_name: o ? o.customer_name : '', status: 'Cutting recorded', flute: h.flute };
      mine.sort(function (a, b) { return a.size.row_no - b.size.row_no; }).forEach(function (r) {
        var s = r.size, pm = pads.filter(function (p) { return p.pad.pad_type === s.component && p.pad.length_mm === s.length_mm && p.pad.width_mm === s.width_mm && p.pad.thickness_mm === s.height_mm; })[0];
        var a = avail(r, alloc);
        out.lines.push({ source_line_id: s.cutting_size_id, cutting_entry_id: h.cutting_entry_id, component: s.component, length_mm: s.length_mm, width_mm: s.width_mm, thickness_mm: s.height_mm,
          resin: pm ? pm.resin : '', flute: h.flute, gsm: '', ordered_pcs: null, cut_pcs: s.pieces, packed_before: s.pieces - a, available_pcs: a, model_name: pm ? pm.model_name : '' });
      });
      return out;
    }
    var ord = orderById(ctx, id); if (!ord) return null;
    out.source = { type: type, id: id, date: ord.order_date, purpose: '', order_id: ord.order_id, customer_id: ord.customer_id, party_name: ord.customer_name, status: ord.status, flute: '', eligible_order: orderOk(ord) };
    var packed = PK.packedByKey(ctx, id, ex), bal = PK.lineBalances(salesPads(ctx, ord), packed);
    var used = {};   // a pool shared by two pad lines of identical size is handed out once
    bal.forEach(function (b) {
      var pm = b.pm, p = pm.pad, pool = poolOf(rows, id, p), key = b.key, poolAvail = 0;
      pool.forEach(function (r) { poolAvail += avail(r, alloc); }); poolAvail = Math.max(0, poolAvail - (used[key] || 0));
      var before = b.packed, remain = Math.max(0, p.quantity - before), el = Math.min(remain, poolAvail);
      used[key] = (used[key] || 0) + el;
      out.lines.push({ source_line_id: p.pad_line_id, cutting_entry_id: '', component: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, resin: pm.resin,
        flute: uniq(pool.map(function (r) { return r.head.flute; })).join(' / '), gsm: '', ordered_pcs: p.quantity, cut_pcs: poolAvail + 0, packed_before: before, available_pcs: el, model_name: pm.model_name, pool_pcs: poolAvail });
    });
    return out;
  }

  /* ------------------------------------------------ shared with ProdPackingOps.gs: order balances, dispatch balances, readiness ------------------------------------------------ */
  PK.padKey = function (comp, l, w, t) { return [comp, l, w, t].join('|'); };
  /** Pieces packed FOR an order, by pad size. Counts every live (not cancelled) entry whose order link is this order: a Sales Order entry, or a Daily Production entry whose cutting record
   *  was explicitly made for this order. Stock/sample production packing has no order link and is never counted. Matching is by component and size (not by line id), so an order that was
   *  modified keeps its packing history. `ex` = an entry to leave out (the one being edited). */
  PK.packedByKey = function (ctx, orderId, ex) {
    var ents = {}, m = {};
    T(ctx, 'Packing_Entries').all().forEach(function (e) { if (e.order_id === orderId && PK.live(e) && e.packing_entry_id !== ex) ents[e.packing_entry_id] = e; });
    T(ctx, 'Packing_Entry_Details').all().forEach(function (d) {
      if (!ents[d.packing_entry_id]) return;
      var k = PK.padKey(d.component, d.length_mm, d.width_mm, d.thickness_mm), b = m[k] = m[k] || { pcs: 0, ids: [], parts: [] };
      b.pcs += d.packed_pcs; if (b.ids.indexOf(d.packing_entry_id) < 0) b.ids.push(d.packing_entry_id); b.parts.push({ entry_id: d.packing_entry_id, pcs: d.packed_pcs, flute: d.flute });
    });
    return m;
  };
  /** Gives each order pad line its share of what was packed for its size: lines of the same size are filled in order; any excess stays on the last one so it is visible, never lost. */
  PK.lineBalances = function (pads, packed) {
    var left = {}, count = {}, seen = {};
    Object.keys(packed).forEach(function (k) { left[k] = packed[k].pcs; });
    pads.forEach(function (pm) { var p = pm.pad, k = PK.padKey(p.pad_type, p.length_mm, p.width_mm, p.thickness_mm); count[k] = (count[k] || 0) + 1; });
    return pads.map(function (pm) {
      var p = pm.pad, k = PK.padKey(p.pad_type, p.length_mm, p.width_mm, p.thickness_mm), q = p.quantity; seen[k] = (seen[k] || 0) + 1;
      var take = seen[k] === count[k] ? (left[k] || 0) : Math.min(q, left[k] || 0); left[k] = (left[k] || 0) - take;
      return { pm: pm, key: k, ordered: q, packed: take };
    });
  };
  PK.orderPads = function (ctx, o) { return salesPads(ctx, o); };
  /** Cartons already dispatched, from the live (not reversed) dispatch links. */
  PK.dispatched = function (ctx) {
    var byDetail = {}, byEntry = {};
    T(ctx, 'Packing_Dispatch_Lines').all().forEach(function (l) {
      if (l.state !== 'Active') return;
      var d = byDetail[l.packing_detail_id] = byDetail[l.packing_detail_id] || { full: 0, partial: 0, pcs: 0, cbm: 0 };
      d.full += l.full_cartons; d.partial += l.partial_cartons; d.pcs += l.dispatched_pcs; d.cbm += l.carton_cbm;
      var e = byEntry[l.packing_entry_id] = byEntry[l.packing_entry_id] || { boxes: 0, pcs: 0, cbm: 0 }; e.boxes += l.full_cartons + l.partial_cartons; e.pcs += l.dispatched_pcs; e.cbm += l.carton_cbm;
    });
    return { byDetail: byDetail, byEntry: byEntry };
  };
  /** What is still in the warehouse for one packing detail line (a pad size): cartons, the pieces in them and their volume. A partial carton keeps its real piece count. */
  PK.detailBalance = function (d, disp) {
    var x = disp[d.packing_detail_id] || { full: 0, partial: 0, pcs: 0, cbm: 0 }, hasPartial = d.partial_pads > 0 ? 1 : 0, per = d.total_outboxes > 0 ? d.outbox_cbm / d.total_outboxes : 0;
    var boxes = d.total_outboxes - x.full - x.partial;
    return { dispatched_full: x.full, dispatched_partial: x.partial, dispatched_boxes: x.full + x.partial, dispatched_pcs: x.pcs, remaining_full: d.full_outboxes - x.full, remaining_partial: hasPartial - x.partial,
      remaining_boxes: boxes, remaining_pcs: d.packed_pcs - x.pcs, remaining_cbm: fix(per * boxes) };
  };
  /** Readiness of an entry. Dispatch states are derived from dispatch links, never stored or selected by hand. */
  PK.readiness = function (h, details, disp, holdReason) {
    var tot = 0, gone = 0, cbm = 0, pcs = 0;
    details.forEach(function (d) { var b = PK.detailBalance(d, disp.byDetail); tot += d.total_outboxes; gone += b.dispatched_boxes; cbm += b.remaining_cbm; pcs += b.remaining_pcs; });
    var st = PK.ST, status;
    if (h.status === st.CANCELLED) status = 'Cancelled';
    else if (h.status === st.DRAFT) status = 'Draft';
    else if (gone > 0 && tot - gone === 0) status = 'Fully Dispatched';
    else if (h.status === st.HOLD) status = 'On Hold';
    else if (gone > 0) status = 'Partially Dispatched';
    else status = h.status === st.READY ? st.READY : st.PACKED;
    return { status: status, total_boxes: tot, dispatched_boxes: gone, available_boxes: tot - gone, available_cbm: fix(cbm), available_pcs: pcs, hold_reason: h.status === st.HOLD ? (holdReason || '') : '', dispatchable: h.status === st.READY && tot - gone > 0 };
  };
  PK.lastHoldReason = function (ctx, id) { var r = ''; T(ctx, 'Packing_Status_Log').all().forEach(function (l) { if (l.packing_entry_id === id && l.to_status === PK.ST.HOLD) r = l.reason; }); return r; };
  PK.loadEntry = function (ctx, id) { return loadEntry(ctx, id); };
  PK.cutRowsOf = function (ctx) { return cutRows(ctx); };

  /** Outbox configurations that suit a pad size (active, same pad L x W x thickness). */
  function configsFor(ctx, l, w, t) {
    return T(ctx, 'Outbox_Configuration_Master').all().filter(function (c) { return c.active === 'Yes' && c.pad_length_mm === l && c.pad_width_mm === w && c.pad_thickness_mm === t; });
  }

  /* ------------------------------------------------ validation + calculation (nothing written here) ------------------------------------------------ */
  function resolve(ctx, p, cur, draft) {
    var errs = [], h = p.header || {}, e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx);
    var date = S(h.packing_date, 10), remarks = S(h.remarks, 500), type = cur ? cur.h.source_type : S(h.source_type, 20), sid = cur ? cur.h.source_id : S(h.source_id, 60);
    if (!U().isDate(date)) e('packing_date', 'Enter the packing date.'); else if (date > today) e('packing_date', 'The packing date cannot be in the future.');
    if (PK.SOURCES.indexOf(type) < 0) e('source_type', 'Choose Daily Production ID or Sales Order ID.');
    var src = null;
    if (PK.SOURCES.indexOf(type) >= 0) {
      if (!sid) e('source_id', type === 'Sales Order' ? 'Select the Sales Order ID.' : 'Select the Daily Production ID.');
      else {
        src = sourceLines(ctx, type, sid, cur ? cur.h.packing_entry_id : '');
        if (!src) e('source_id', type === 'Sales Order' ? 'This Sales Order ID was not found in the Sales module.' : 'This Daily Production ID was not found.');
        else if (type === 'Sales Order' && !src.source.eligible_order && !cur) e('source_id', 'This Sales Order is ' + src.source.status.toLowerCase() + ' and cannot be packed.');
      }
    }
    _checkErrs(errs);
    var raw = Array.isArray(p.lines) ? p.lines : [], byId = {}, lines = [], used = {};   // one pad size may appear on several lines: one per outbox group, each with its own carton
    src.lines.forEach(function (l) { byId[l.source_line_id] = l; });
    if (raw.length > PK.MAX_LINES) e('lines', 'Too many lines in one entry.');
    raw.slice(0, PK.MAX_LINES).forEach(function (r, i) {
      var pth = 'lines[' + i + '].', id = S(r.source_line_id, 60), L = byId[id], pcs = num(r.packed_pcs);
      if (!L) { e(pth + 'packed_pcs', 'Line ' + (i + 1) + ' does not belong to this source. Reload the page.'); return; }
      if (r.packed_pcs === '' || r.packed_pcs === null || r.packed_pcs === undefined || pcs === 0) return;          // nothing packed on this size: not part of the entry
      var lab = L.component + ' ' + L.length_mm + '×' + L.width_mm + '×' + L.thickness_mm + ': ';
      if (!isFinite(pcs) || pcs < 0) { e(pth + 'packed_pcs', lab + 'packed pieces must be a whole number, 1 or more.'); return; }
      if (!whole(pcs)) { e(pth + 'packed_pcs', lab + 'packed pieces must be a whole number.'); return; }
      if (pcs > PK.MAX_PCS) { e(pth + 'packed_pcs', lab + 'packed pieces looks too large.'); return; }
      var room = L.available_pcs - (used[id] || 0);
      if (pcs > room) { e(pth + 'packed_pcs', lab + (used[id] ? 'only ' + room + ' pcs are left after your other outbox groups of this size (you entered ' + pcs + ').' : 'only ' + L.available_pcs + ' pcs are available to pack (you entered ' + pcs + ').')); return; }
      used[id] = (used[id] || 0) + pcs;
      var ob = r.outbox || {}, ol = num(ob.length_mm), ow = num(ob.width_mm), oh = num(ob.height_mm), per = num(ob.pads_per_outbox), ok = true;
      if (draft && isNaN(ol) && isNaN(ow) && isNaN(oh) && isNaN(per)) { lines.push({ L: L, pcs: pcs, cfg: '', ol: '', ow: '', oh: '', per: '', ob: { full: 0, partial: 0, total: 0, cbm: 0 }, pad_cbm: PK.padCbm(L.length_mm, L.width_mm, L.thickness_mm, pcs) }); return; }   // a draft may be saved before the cartons are known
      [['length_mm', ol, 'length'], ['width_mm', ow, 'width'], ['height_mm', oh, 'height']].forEach(function (d) {
        if (!(d[1] > 0) || !isFinite(d[1])) { e(pth + 'outbox.' + d[0], lab + 'enter the outbox ' + d[2] + ' in mm (more than 0).'); ok = false; } else if (d[1] > PK.MAX_DIM) { e(pth + 'outbox.' + d[0], lab + 'the outbox ' + d[2] + ' looks too large. Enter millimetres.'); ok = false; }
      });
      if (!whole(per)) { e(pth + 'outbox.pads_per_outbox', lab + 'pads per outbox must be a whole number, 1 or more.'); ok = false; }
      var cfg = S(ob.config_id, 40), cfgRow = null;
      if (cfg) { cfgRow = T(ctx, 'Outbox_Configuration_Master').all().filter(function (c) { return c.config_id === cfg; })[0]; if (!cfgRow) { e(pth + 'outbox.config_id', lab + 'this outbox configuration no longer exists.'); ok = false; } }
      if (!ok) return;
      var same = cfgRow && cfgRow.outbox_length_mm === ol && cfgRow.outbox_width_mm === ow && cfgRow.outbox_height_mm === oh && cfgRow.pads_per_outbox === per;
      var o = PK.outbox(pcs, per, ol, ow, oh);
      lines.push({ L: L, pcs: pcs, cfg: same ? cfg : '', ol: fix(ol), ow: fix(ow), oh: fix(oh), per: per, ob: o, pad_cbm: PK.padCbm(L.length_mm, L.width_mm, L.thickness_mm, pcs) });
    });
    if (!lines.length && !errs.length) e('lines', 'Enter the packed pieces for at least one pad size.');
    _checkErrs(errs);
    /* allocation of each line to the cut-size rows it comes from (production: its own row; sales order: oldest cut pieces of that order and size first) */
    var rows = cutRows(ctx), alloc = allocMap(ctx, cur ? cur.h.packing_entry_id : ''), left = {}, allocs = [];
    if (draft) lines.forEach(function (ln) { ln.allocs = []; });          // a draft reserves nothing
    rows.forEach(function (r) { left[r.size.cutting_size_id] = avail(r, alloc); });
    if (!draft) lines.forEach(function (ln) {
      var need = ln.pcs, got = [];
      if (type === 'Daily Production') { var id = ln.L.source_line_id; if (left[id] < need) { e('lines', 'Not enough pieces left for ' + ln.L.component + ' ' + ln.L.length_mm + '×' + ln.L.width_mm + '×' + ln.L.thickness_mm + '.'); return; } left[id] -= need; got.push({ cutting_size_id: id, pcs: need }); }
      else {
        var pad = T(ctx, 'Sales_Order_Pads').all().filter(function (x) { return x.pad_line_id === ln.L.source_line_id; })[0];
        poolOf(rows, sid, pad).forEach(function (r) { if (need <= 0) return; var take = Math.min(need, left[r.size.cutting_size_id]); if (take > 0) { left[r.size.cutting_size_id] -= take; need -= take; got.push({ cutting_size_id: r.size.cutting_size_id, pcs: take }); } });
        if (need > 0) { e('lines', 'Not enough cut pieces left for ' + ln.L.component + ' ' + ln.L.length_mm + '×' + ln.L.width_mm + '×' + ln.L.thickness_mm + '.'); return; }
      }
      ln.allocs = got;
    });
    _checkErrs(errs);
    var tp = 0, tpc = 0, to = 0, toc = 0; lines.forEach(function (l) { tp += l.pcs; tpc += l.pad_cbm; to += l.ob.total; toc += l.ob.cbm; });
    var header = { packing_date: date, month: date.slice(0, 7), source_type: type, source_id: sid, order_id: src.source.order_id, customer_id: src.source.customer_id, party_name: src.source.party_name, source_status: src.source.status,
      status: draft ? PK.ST.DRAFT : PK.STATUS, total_lines: lines.length, total_pcs: tp, total_pad_cbm: fix(tpc), total_outboxes: to, total_outbox_cbm: fix(toc), remarks: remarks };
    return { header: header, lines: lines, source: src, draft: !!draft };
  }

  /* ------------------------------------------------ reports ------------------------------------------------ */
  function addDays(s, n) { var d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 86400000); return d.toISOString().slice(0, 10); }
  function periodOf(mode, today) {
    if (mode === 'today') return { start: today, end: today };
    if (mode === 'last7') return { start: addDays(today, -6), end: today };
    if (mode === 'month') return { start: today.slice(0, 8) + '01', end: today };
    return { start: '0000-01-01', end: '9999-12-31' };
  }
  function sumRows(rows) { var t = { entries: rows.length, pads: 0, pad_cbm: 0, outboxes: 0, outbox_cbm: 0 }; rows.forEach(function (r) { t.pads += r.total_pcs; t.pad_cbm += r.total_pad_cbm; t.outboxes += r.total_outboxes; t.outbox_cbm += r.total_outbox_cbm; }); t.pad_cbm = fix(t.pad_cbm); t.outbox_cbm = fix(t.outbox_cbm); return t; }

  function loadEntry(ctx, id) {
    var h = T(ctx, 'Packing_Entries').all().filter(function (e) { return e.packing_entry_id === id; })[0];
    if (!h) throw VGS.Err('NOT_FOUND', 'Packing entry not found.');
    return { h: h, details: T(ctx, 'Packing_Entry_Details').all().filter(function (d) { return d.packing_entry_id === id; }).sort(function (a, b) { return a.row_no - b.row_no; }) };
  }
  function cfgView(c) { return { config_id: c.config_id, config_name: c.config_name, pad_length_mm: c.pad_length_mm, pad_width_mm: c.pad_width_mm, pad_thickness_mm: c.pad_thickness_mm, outbox_length_mm: c.outbox_length_mm, outbox_width_mm: c.outbox_width_mm, outbox_height_mm: c.outbox_height_mm, pads_per_outbox: c.pads_per_outbox, active: c.active, notes: c.notes }; }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('pack.meta', false, function (ctx) { return { today: X.today(ctx), sources: PK.SOURCES, status: PK.STATUS, statuses: PK.ST, configs: T(ctx, 'Outbox_Configuration_Master').all().map(cfgView) }; });

    /** Searchable source list. Production: cutting entries that still have pieces to pack. Sales Order: orders that can still be packed. */
    reg('pack.sources', false, function (ctx, user, p) {
      var type = S(p.type, 20), q = U().key(S(p.q, 60)), want = S(p.id, 60), rows = cutRows(ctx), alloc = allocMap(ctx, S(p.entry_id, 40)), list = [];
      if (PK.SOURCES.indexOf(type) < 0) throw VGS.Err('VALIDATION', 'Choose Daily Production ID or Sales Order ID.');
      if (type === 'Daily Production') {
        var by = {}; rows.forEach(function (r) { var k = r.head.cutting_entry_id, b = by[k] = by[k] || { head: r.head, sizes: 0, left: 0 }; b.sizes++; b.left += avail(r, alloc); });
        var orders = {}; T(ctx, 'Sales_Orders').all().forEach(function (o) { orders[o.order_id] = o; });
        Object.keys(by).forEach(function (k) {
          var b = by[k], h = b.head, o = orders[h.order_id] || {};
          if (b.left <= 0 && k !== want) return;
          var row = { id: k, date: h.cutting_date, purpose: h.purpose, order_id: h.order_id || '', party_name: o.customer_name || '', flute: h.flute, total_pieces: h.total_pieces, available_pcs: b.left, sizes: b.sizes };
          if (!q || U().key(k).indexOf(q) >= 0 || U().key(row.order_id).indexOf(q) >= 0 || U().key(row.party_name).indexOf(q) >= 0 || U().key(row.flute).indexOf(q) >= 0) list.push(row);
        });
        list.sort(function (a, b) { return dateKey(b.date) < dateKey(a.date) ? -1 : dateKey(b.date) > dateKey(a.date) ? 1 : a.id < b.id ? 1 : -1; });
      } else {
        T(ctx, 'Sales_Orders').all().forEach(function (o) {
          if (!orderOk(o) && o.order_id !== want) return;
          var row = { id: o.order_id, date: o.order_date, status: o.status, party_name: o.customer_name, models: o.model_names, total_qty: o.total_qty };
          if (!q || U().key(o.order_id).indexOf(q) >= 0 || U().key(o.customer_name).indexOf(q) >= 0 || U().key(o.model_names).indexOf(q) >= 0) list.push(row);
        });
        list.sort(function (a, b) { return a.id < b.id ? 1 : -1; });
      }
      return { type: type, items: list.slice(0, 30), total: list.length };
    });

    /** Everything the entry page needs about one source: header facts and the size-wise lines with what is available. Source details are read fresh, never from a previous selection. */
    reg('pack.source', false, function (ctx, user, p) {
      var type = S(p.type, 20), id = S(p.id, 60);
      if (PK.SOURCES.indexOf(type) < 0) throw VGS.Err('VALIDATION', 'Choose Daily Production ID or Sales Order ID.');
      var r = sourceLines(ctx, type, id, S(p.entry_id, 40));
      if (!r) throw VGS.Err('NOT_FOUND', type === 'Sales Order' ? 'This Sales Order ID was not found in the Sales module.' : 'This Daily Production ID was not found.');
      if (type === 'Daily Production') r.lines = r.lines.filter(function (l) { return l.available_pcs > 0 || S(p.entry_id, 40); });
      r.lines.forEach(function (l) { l.configs = configsFor(ctx, l.length_mm, l.width_mm, l.thickness_mm).map(cfgView); });
      return r;
    });

    reg('pack.report', false, function (ctx, user, p) {
      var mode = S(p.mode, 10) || 'month', today = X.today(ctx);
      if (['today', 'last7', 'month', 'all'].indexOf(mode) < 0) throw VGS.Err('VALIDATION', 'Choose Today, Last 7 Days, This Month or All Time.');
      var per = periodOf(mode, today), f = { source_type: S((p.filters || {}).source_type, 20), q: S((p.filters || {}).q, 60) }, q = U().key(f.q);
      var rows = T(ctx, 'Packing_Entries').all().filter(function (e) {
        if (!PK.live(e)) return false;                       // a cancelled entry and a draft never count
        if (e.packing_date < per.start || e.packing_date > per.end) return false;
        if (f.source_type && e.source_type !== f.source_type) return false;
        if (q && U().key(e.packing_entry_id).indexOf(q) < 0 && U().key(e.source_id).indexOf(q) < 0 && U().key(e.party_name).indexOf(q) < 0) return false;
        return true;
      });
      rows.sort(function (a, b) { return a.packing_date < b.packing_date ? 1 : a.packing_date > b.packing_date ? -1 : a.packing_entry_id < b.packing_entry_id ? 1 : -1; });
      var dp = rows.filter(function (r) { return r.source_type === 'Daily Production'; }), so = rows.filter(function (r) { return r.source_type === 'Sales Order'; });
      return { today: today, period: { mode: mode, start: per.start, end: per.end }, filters: f, kpi: sumRows(rows),
        distribution: { production: { pcs: sumRows(dp).pads, entries: dp.length }, sales: { pcs: sumRows(so).pads, entries: so.length } },
        rows: rows.map(function (e) { return { packing_entry_id: e.packing_entry_id, packing_date: e.packing_date, month: e.month, source_type: e.source_type, source_id: e.source_id, order_id: e.order_id, party_name: e.party_name, status: e.status, total_lines: e.total_lines, total_pcs: e.total_pcs, total_pad_cbm: e.total_pad_cbm, total_outboxes: e.total_outboxes, total_outbox_cbm: e.total_outbox_cbm, version: e.version }; }) };
    });

    /** The caller's saved drafts, newest first, so a half-entered packing can be resumed. */
    reg('pack.drafts', false, function (ctx, user) {
      var rows = T(ctx, 'Packing_Entries').all().filter(function (e) { return e.status === PK.ST.DRAFT; }).sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; });
      return { drafts: rows.map(function (e) { return { packing_entry_id: e.packing_entry_id, packing_date: e.packing_date, source_type: e.source_type, source_id: e.source_id, party_name: e.party_name, total_pcs: e.total_pcs, updated_by: e.updated_by, updated_at: e.updated_at, version: e.version }; }) };
    });

    reg('pack.get', false, function (ctx, user, p) {
      var r = loadEntry(ctx, S(p.entry_id, 40)), id = r.h.packing_entry_id;
      return { entry: r.h, details: r.details, readiness: PK.readiness(r.h, r.details, PK.dispatched(ctx), PK.lastHoldReason(ctx, id)), history: T(ctx, 'Audit_Log').all().filter(function (a) { return a.module === 'Packing' && a.ref_id === id; }).slice(-100).reverse() };
    });

    /** Outbox Configuration Master: create or change one configuration (a pad size and the carton it ships in). */
    reg('pack.config.save', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var t = T(ctx, 'Outbox_Configuration_Master'), errs = [], e = function (path, msg) { X.err(errs, path, msg); }, id = S(p.config_id, 40), cur = null, now = ctx.now();
        if (id) { cur = t.all().filter(function (c) { return c.config_id === id; })[0]; if (!cur) throw VGS.Err('NOT_FOUND', 'Outbox configuration not found.'); }
        var d = {}; [['pad_length_mm', 'pad length'], ['pad_width_mm', 'pad width'], ['pad_thickness_mm', 'pad thickness'], ['outbox_length_mm', 'outbox length'], ['outbox_width_mm', 'outbox width'], ['outbox_height_mm', 'outbox height']].forEach(function (f) {
          var v = num(p[f[0]]); if (!(v > 0) || !isFinite(v) || v > PK.MAX_DIM) e(f[0], 'Enter the ' + f[1] + ' in mm (more than 0).'); d[f[0]] = fix(v);
        });
        var per = num(p.pads_per_outbox); if (!whole(per)) e('pads_per_outbox', 'Pads per outbox must be a whole number, 1 or more.');
        var active = p.active === 'No' || p.active === false ? 'No' : 'Yes';
        _checkErrs(errs);
        var dup = t.all().filter(function (c) { return c.config_id !== id && c.active === 'Yes' && active === 'Yes' && c.pad_length_mm === d.pad_length_mm && c.pad_width_mm === d.pad_width_mm && c.pad_thickness_mm === d.pad_thickness_mm && c.outbox_length_mm === d.outbox_length_mm && c.outbox_width_mm === d.outbox_width_mm && c.outbox_height_mm === d.outbox_height_mm && c.pads_per_outbox === per; })[0];
        if (dup) { e('pads_per_outbox', 'This pad size already has the same outbox configuration (' + dup.config_id + ').'); _checkErrs(errs); }
        var rec = Object.assign({}, cur || { created_by: user.name, created_at: now }, d, { config_id: id || X.id(ctx, 'OBX', 'OBX', false), config_name: S(p.config_name, 80), pads_per_outbox: per, active: active, notes: S(p.notes, 200), updated_by: user.name, updated_at: now });
        t.save('config_id', rec);
        VGS.audit(ctx, user, [{ module: 'Packing', action: cur ? 'PAK_CONFIG_UPDATE' : 'PAK_CONFIG_CREATE', ref_type: 'OutboxConfig', ref_id: rec.config_id, field: 'Outbox configuration', from: cur ? cur.outbox_length_mm + '×' + cur.outbox_width_mm + '×' + cur.outbox_height_mm + ' / ' + cur.pads_per_outbox : '',
          to: rec.outbox_length_mm + '×' + rec.outbox_width_mm + '×' + rec.outbox_height_mm + ' / ' + rec.pads_per_outbox + ' pads, ' + rec.active, reason: '' }]);
        return { config: cfgView(rec) };
      });
    });

    /** Create (no entry_id) or edit (entry_id + expected_version) a packing entry with ALL its lines. A repeated request id returns the first result and writes nothing. */
    reg('pack.save', false, function (ctx, user, p) {
      var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
      return ctx.lock.run(function () {
        var tE = T(ctx, 'Packing_Entries'), tD = T(ctx, 'Packing_Entry_Details'), tA = T(ctx, 'Packing_Source_Allocations'), dup = tE.all().filter(function (x) { return x.request_id === rid; })[0];
        if (dup) return { entry_id: dup.packing_entry_id, version: dup.version, total_pcs: dup.total_pcs, total_pad_cbm: dup.total_pad_cbm, total_outboxes: dup.total_outboxes, total_outbox_cbm: dup.total_outbox_cbm, replay: true };
        var cur = null, now = ctx.now();
        if (p.entry_id) {
          var L = loadEntry(ctx, S(p.entry_id, 40)); X.optimistic(L.h, p.expected_version, 'packing entry'); cur = L;
          if (L.h.status === PK.ST.CANCELLED) throw VGS.Err('CONFLICT', 'This packing entry was cancelled and cannot be edited.');
          if (PK.dispatched(ctx).byEntry[L.h.packing_entry_id]) throw VGS.Err('CONFLICT', 'Cartons of this packing entry have already been dispatched, so it cannot be edited. Reverse the dispatch first.');
        }
        var submit = p.submit === undefined ? true : !!p.submit;   // callers written before drafts existed save a finished entry, exactly as they always did
        if (cur && !submit && cur.h.status !== PK.ST.DRAFT) throw VGS.Err('CONFLICT', 'A packed entry cannot go back to draft. Save it as packed, or leave it as it is.');
        var v = resolve(ctx, p, cur, !submit), promote = !!cur && cur.h.status === PK.ST.DRAFT && submit;
        if (submit && (!cur || promote) && VGS.FG && VGS.FG.guardPack) { var gerrs = []; VGS.FG.guardPack(ctx, v.header, v.lines, function (path, msg) { X.err(gerrs, path, msg); }); _checkErrs(gerrs); }   // stock removed by an approved Finished Goods correction cannot be packed
        var id = cur ? cur.h.packing_entry_id : X.id(ctx, 'PAK', 'PAK', true), seq = cur ? Number(cur.h.detail_seq) || 0 : 0;
        cur && cur.details.forEach(function (d) { if (d.detail_seq > seq) seq = d.detail_seq; });
        var prev = {}, pcnt = {}, ncnt = {}; cur && cur.details.forEach(function (d) { pcnt[d.source_line_id] = (pcnt[d.source_line_id] || 0) + 1; prev[d.source_line_id + '#' + pcnt[d.source_line_id]] = d; });
        var details = [], allocs = [];
        v.lines.forEach(function (ln, i) {
          ncnt[ln.L.source_line_id] = (ncnt[ln.L.source_line_id] || 0) + 1; var keep = prev[ln.L.source_line_id + '#' + ncnt[ln.L.source_line_id]], sq = keep ? keep.detail_seq : ++seq, did = id + '-D' + pad2(sq);
          details.push({ packing_detail_id: did, packing_entry_id: id, detail_seq: sq, row_no: i + 1, source_line_id: ln.L.source_line_id, cutting_entry_id: ln.L.cutting_entry_id, component: ln.L.component, length_mm: ln.L.length_mm, width_mm: ln.L.width_mm, thickness_mm: ln.L.thickness_mm,
            resin: ln.L.resin, flute: ln.L.flute, gsm: ln.L.gsm, available_pcs: ln.L.available_pcs, packed_pcs: ln.pcs, pad_cbm: ln.pad_cbm, outbox_config_id: ln.cfg, outbox_length_mm: ln.ol, outbox_width_mm: ln.ow, outbox_height_mm: ln.oh, pads_per_outbox: ln.per,
            full_outboxes: ln.ob.full, partial_pads: ln.ob.partial, total_outboxes: ln.ob.total, outbox_cbm: ln.ob.cbm });
          ln.allocs.forEach(function (a, j) { allocs.push({ alloc_id: did + '-A' + (j + 1), packing_entry_id: id, packing_detail_id: did, cutting_size_id: a.cutting_size_id, alloc_pcs: a.pcs }); });
        });
        /* validation is complete and availability was re-read from the saved records inside this lock; from here only writes. New entry: lines first, parent last. */
        if (cur) { tA.purge(function (a) { return a.packing_entry_id === id; }); tD.purge(function (d) { return d.packing_entry_id === id; }); }
        tD.insert(details); tA.insert(allocs);
        var rec = Object.assign({}, cur ? cur.h : { created_by: user.name, created_by_id: user.user_id, created_at: now }, v.header, { packing_entry_id: id, status: cur && !promote && cur.h.status !== PK.ST.DRAFT ? cur.h.status : (submit ? PK.STATUS : PK.ST.DRAFT), submitted_at: submit ? (promote || !cur ? now : (cur.h.submitted_at || '')) : '', detail_seq: seq, request_id: rid, version: cur ? cur.h.version + 1 : 1, updated_by: user.name, updated_by_id: user.user_id, updated_at: now });
        tE.save('packing_entry_id', rec);
        var txt = function (list) { var s = list.map(function (d) { return d.component + ' ' + d.length_mm + '×' + d.width_mm + '×' + d.thickness_mm + ' ' + d.packed_pcs + ' pcs / ' + d.total_outboxes + ' box'; }).join('; '); return s.length > 480 ? s.slice(0, 477) + '…' : s; };
        if (!cur && !submit) audit(ctx, user, id, [{ action: 'PAK_DRAFT', field: 'Packing draft', from: '', to: v.header.source_type + ' ' + v.header.source_id + ': ' + v.header.total_pcs + ' pcs (draft, no stock moved)', reason: '' }]);
        else if (promote) audit(ctx, user, id, [{ action: 'PAK_SUBMIT', field: 'Packing entry', from: 'Draft', to: 'Packed: ' + v.header.total_pcs + ' pcs, ' + v.header.total_outboxes + ' outbox(es)', reason: '' }]);
        else if (!cur) audit(ctx, user, id, [{ action: 'PAK_CREATE', field: 'Packing entry', from: '', to: v.header.source_type + ' ' + v.header.source_id + ': ' + v.header.total_pcs + ' pcs, ' + v.header.total_outboxes + ' outbox(es)', reason: '' }]);
        else {
          var o = cur.h, list = [];
          [['packing_date', 'Packing date'], ['remarks', 'Remarks']].forEach(function (f) { if (String(o[f[0]] || '') !== String(v.header[f[0]] || '')) list.push({ action: 'PAK_UPDATE', field: f[1], from: String(o[f[0]] || ''), to: String(v.header[f[0]] || ''), reason: '' }); });
          var before = txt(cur.details), after = txt(details);
          if (before !== after) list.push({ action: 'PAK_UPDATE', field: 'Packed lines (' + cur.details.length + ' → ' + details.length + ')', from: before, to: after, reason: 'Total ' + o.total_pcs + ' → ' + v.header.total_pcs + ' pcs; ' + o.total_outboxes + ' → ' + v.header.total_outboxes + ' outboxes' });
          if (!list.length) list.push({ action: 'PAK_UPDATE', field: 'entry', from: '', to: 'saved without changes', reason: '' });
          audit(ctx, user, id, list);
        }
        return { entry_id: id, status: rec.status, version: rec.version, total_pcs: rec.total_pcs, total_pad_cbm: rec.total_pad_cbm, total_outboxes: rec.total_outboxes, total_outbox_cbm: rec.total_outbox_cbm };
      });
    });
  });
})();
