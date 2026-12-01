/**
 * VGSIPL Finished Goods Department — ProdFinishedGoods.gs
 * Finished Goods Stock Register, Stock Movement, Finished Goods Store Locations (Settings).
 *
 * There is NO stored stock total. Every quantity is worked out, on every read, from the records the other departments already keep:
 *   Production inward  = pieces on Cutting_Entry_Sizes (a saved cutting entry is accepted finished pads; the ERP has no QC / reject state, so nothing is excluded)
 *   Packing transfer   = live (not cancelled) Packing_Entry_Details: pieces move from Non-Packed to Packed, the total does not change. Pieces still unpacked = cut pieces - Packing_Source_Allocations
 *   Dispatch outward   = Packing_Dispatch_Lines in state Active (cartons leave Packed). A reversed line returns its cartons (Stock Return).
 *   Location transfer  = FG_Stock_Movements (the one thing this module stores): moves existing stock between locations, never creates or destroys it.
 * Two new tabs only: FG_Store_Locations (master) and FG_Stock_Movements. Nothing in Sales, Cutting, Packing or Dispatch is written.
 *
 * Location tracking replays the history in time order, per product line: new production is Unassigned; packing and dispatch take stock from assigned locations first (earliest assigned first),
 * then from Unassigned, and packed cartons keep the location of the pieces they were packed from; a stock return goes back to Unassigned; a location transfer moves exactly what it says.
 * After replay the result is reconciled to the true quantity from the source records, so location figures can never add up to more or less than the real stock.
 * A product line = party + model + type + pad size + distributor + resin (+ flute for stock made without a party). Stock for the same party and product from different orders is one line.
 * Two models of the same order that share an identical pad size share one line, labelled with both model names (the ERP does not record which model a cut pad belongs to).
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.PAK = VGS.PAK || {};
VGS.FG = VGS.FG || {};

VGS.FG.SCHEMA = {
  FG_Store_Locations: ['location_id', 'location_name', 'location_code', 'warehouse', 'zone', 'rack', 'description', 'status', 'version', 'created_by', 'created_by_id', 'created_at', 'updated_by', 'updated_by_id', 'updated_at'],
  FG_Stock_Movements: ['txn_id', 'ts', 'movement_type', 'bucket', 'stock_id', 'detail_id', 'party_name', 'model_name', 'component', 'length_mm', 'width_mm', 'thickness_mm', 'distributor_mm', 'pcs', 'full_cartons',
    'partial_cartons', 'outboxes', 'pad_cbm', 'from_location_id', 'to_location_id', 'dept', 'reference_id', 'remarks', 'status', 'request_id', 'created_by', 'created_by_id', 'created_at'],
  /* Stock corrections, damaged stock write-offs and their reversals. A record is never edited after its decision and never deleted: a mistake is reversed by a new record. Only Approved records move stock, from decided_at. */
  FG_Adjustments: ['adj_id', 'created_at', 'created_by', 'created_by_id', 'txn_type', 'reverses_adj_id', 'stock_id', 'party_key', 'party_name', 'model_name', 'component', 'length_mm', 'width_mm', 'thickness_mm', 'distributor', 'flute', 'resin', 'bucket',
    'location_id', 'pcs', 'delta_pcs', 'pad_cbm', 'reason', 'reference_id', 'verification_id', 'verification_line_id', 'status', 'decided_by', 'decided_by_id', 'decided_at', 'decision_note', 'request_id', 'version']
};
VGS.FG.NUMERIC = { length_mm: 1, width_mm: 1, thickness_mm: 1, pcs: 1, full_cartons: 1, partial_cartons: 1, outboxes: 1, pad_cbm: 1, version: 1, delta_pcs: 1 };
VGS.FG.TYPES = ['Production Inward', 'Packing Transfer', 'Dispatch Outward', 'Stock Return', 'Location Transfer', 'Stock Correction (+)', 'Stock Correction (−)', 'Damaged Stock / Write-Off', 'Adjustment Reversal'];
VGS.FG.GENERAL = 'General Stock / Unallocated';

(function () {
  function install() {
    if (VGS._fgInstalled) return; VGS._fgInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer';
    for (k in VGS.FG.SCHEMA) VGS.SCHEMA[k] = VGS.FG.SCHEMA[k];
    for (k in VGS.FG.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = { 'fg.meta': [A, ST, P, V], 'fg.register': [A, ST, P, V], 'fg.get': [A, ST, P, V], 'fg.moves': [A, ST, P, V], 'fg.move.get': [A, ST, P, V], 'fg.loc.list': [A, ST, P, V], 'fg.loc.save': [A], 'fg.assign': [A, ST, P] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, PK = VGS.PAK, F = VGS.FG, U = function () { return VGS.util; };
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function isInt(n) { return isFinite(n) && Math.floor(n) === n; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function uniq(list) { var o = {}, out = []; list.forEach(function (v) { if (v !== '' && v !== null && v !== undefined && !o[v]) { o[v] = 1; out.push(v); } }); return out; }
  function audit(ctx, user, type, id, list) { VGS.audit(ctx, user, list.map(function (a) { a.module = 'Finished Goods'; a.ref_type = type; a.ref_id = id; return a; })); }
  function clean(s) { return String(s === null || s === undefined ? '' : s).replace(/\|/g, '/'); }
  var GENERAL_KEY = '';

  /* ---------------------------------------------------------------- location maps: how many units sit at which location ('' = Unassigned) ---------------------------------------------------------------- */
  function LM() { return { m: {}, ord: [] }; }
  function lmAdd(x, loc, n) { if (!(n > 0)) return; if (!(loc in x.m)) { x.m[loc] = 0; if (loc !== '') x.ord.push(loc); } x.m[loc] += n; }
  function lmTotal(x) { var t = 0; for (var k in x.m) t += x.m[k]; return t; }
  /** Takes n units: assigned locations first (earliest assigned first), then Unassigned. Returns the chunks taken. */
  function lmTake(x, n) {
    var out = [], order = x.ord.concat(['']);
    for (var i = 0; i < order.length && n > 0; i++) { var loc = order[i], have = x.m[loc] || 0; if (have <= 0) continue; var t = Math.min(have, n); x.m[loc] = have - t; n -= t; out.push([loc, t]); }
    return out;
  }
  function lmMove(x, from, to, n) { var have = x.m[from] || 0, t = Math.min(have, n); if (t <= 0) return 0; x.m[from] = have - t; lmAdd(x, to, t); return t; }
  /** Brings the replayed map back to the true quantity from the source records. */
  function lmFit(x, truth) { var tot = lmTotal(x); if (tot > truth) lmTake(x, tot - truth); else if (tot < truth) lmAdd(x, '', truth - tot); }

  /* ---------------------------------------------------------------- one read of everything ---------------------------------------------------------------- */
  /** opt.asOf (an ISO timestamp with the usual +05:30) replays only what had happened by then, with no reconciling to today's records: that is how a historical balance is rebuilt. */
  function world(ctx, opt) {
    var asOf = (opt && opt.asOf) || '';
    var w = { locs: {}, locList: [], orders: {}, slots: {}, idents: {}, events: [], moves: [], details: {}, adjs: [], asOf: asOf };
    T(ctx, 'FG_Store_Locations').all().forEach(function (l) { w.locs[l.location_id] = l; w.locList.push(l); });
    var orders = {}; T(ctx, 'Sales_Orders').all().forEach(function (o) { orders[o.order_id] = o; });
    var models = {}; T(ctx, 'Sales_Order_Models').all().forEach(function (m) { (models[m.order_id] = models[m.order_id] || []).push(m); });
    var pads = {}; T(ctx, 'Sales_Order_Pads').all().forEach(function (p) { (pads[p.order_id] = pads[p.order_id] || []).push(p); });
    function slotsOf(oid, key) {
      var o = orders[oid]; if (!o) return [];
      if (!w.slots[oid]) {
        var mm = {}; (models[oid] || []).forEach(function (m) { if (m.items_version === o.items_version) mm[m.model_line_id] = m; });
        var list = (pads[oid] || []).filter(function (p) { return p.items_version === o.items_version; }).map(function (p) { var m = mm[p.model_line_id] || {}; return { p: p, m: m }; })
          .sort(function (a, b) { return ((a.m.model_seq || 0) - (b.m.model_seq || 0)) || (a.p.pad_seq - b.p.pad_seq); }), by = {};
        list.forEach(function (x) { var k = PK.padKey(x.p.pad_type, x.p.length_mm, x.p.width_mm, x.p.thickness_mm); (by[k] = by[k] || []).push(x); });
        w.slots[oid] = by;
      }
      return w.slots[oid][key] || [];
    }
    /** The product line a piece of stock belongs to. */
    function identOf(orderId, comp, l, wd, t, flute, fallbackParty) {
      var o = orderId ? orders[orderId] : null, party = o ? o.customer_name : (orderId ? fallbackParty : ''), pkey = o ? (o.customer_id || U().key(o.customer_name)) : (orderId ? U().key(fallbackParty) : GENERAL_KEY);
      var sl = o ? slotsOf(orderId, PK.padKey(comp, l, wd, t)) : [], model = uniq(sl.map(function (x) { return x.m.model_name; })).join(' / '), dist = uniq(sl.map(function (x) { return x.p.distributor_mm; })).join(' / '),
        resin = uniq(sl.map(function (x) { return x.m.resin_type; })).join(' / ');
      var fl = pkey === GENERAL_KEY ? (flute || '') : '';
      var id = ['FG', clean(pkey), clean(model), comp, l, wd, t, clean(dist), clean(resin), clean(fl)].join('|');
      var it = w.idents[id];
      if (!it) it = w.idents[id] = { stock_id: id, party_key: pkey, party_name: pkey === GENERAL_KEY ? F.GENERAL : party, model_name: model, component: comp, length_mm: l, width_mm: wd, thickness_mm: t, distributor: dist, resin: resin, flute: fl,
        flutes: [], np_truth: 0, np: LM(), pa: LM(), ev: [], packs: [], cuts: [], orders: [] };
      return it;
    }
    w.identOf = identOf;
    var heads = {}; T(ctx, 'Cutting_Entries').all().forEach(function (h) { if (h.status !== 'Draft') heads[h.cutting_entry_id] = h; });   // a Draft cutting entry is not finished stock
    var alloc = {}; T(ctx, 'Packing_Source_Allocations').all().forEach(function (a) { alloc[a.cutting_size_id] = (alloc[a.cutting_size_id] || 0) + a.alloc_pcs; });
    T(ctx, 'Cutting_Entry_Sizes').all().forEach(function (s) {
      var h = heads[s.cutting_entry_id]; if (!h || !(s.pieces > 0)) return;
      var it = identOf(h.order_id || '', s.component, s.length_mm, s.width_mm, s.height_mm, h.flute, ''), left = Math.max(0, s.pieces - (alloc[s.cutting_size_id] || 0));
      it.np_truth += left; if (h.flute && it.flutes.indexOf(h.flute) < 0) it.flutes.push(h.flute); if (h.order_id && it.orders.indexOf(h.order_id) < 0) it.orders.push(h.order_id);
      it.cuts.push({ cutting_entry_id: h.cutting_entry_id, cutting_date: h.cutting_date, order_id: h.order_id || '', purpose: h.purpose, flute: h.flute, pieces: s.pieces, remaining: left });
      it.ev.push({ o: 0, kind: 'in', t: h.created_at || (h.cutting_date + 'T00:00:00'), size_id: s.cutting_size_id, cdate: h.cutting_date, pcs: s.pieces, ref: h.cutting_entry_id, order_id: h.order_id || '', user: h.created_by || '',
        remarks: h.order_id ? 'Cutting for ' + h.order_id : 'Cutting: ' + (h.purpose || 'Stock') });
    });
    var disp = PK.dispatched(ctx), ents = {}; T(ctx, 'Packing_Entries').all().forEach(function (e) { if (PK.live(e)) ents[e.packing_entry_id] = e; });
    T(ctx, 'Packing_Entry_Details').all().forEach(function (d) {
      var e = ents[d.packing_entry_id]; if (!e) return;
      var it = identOf(e.order_id || '', d.component, d.length_mm, d.width_mm, d.thickness_mm, d.flute, e.party_name), bal = PK.detailBalance(d, disp.byDetail), per = d.total_outboxes > 0 ? d.outbox_cbm / d.total_outboxes : 0;
      var rec = { d: d, e: e, it: it, bal: bal, per: per, ppb: d.pads_per_outbox, partial_pads: d.partial_pads > 0 ? d.partial_pads : 0, f: LM(), p: LM() };
      w.details[d.packing_detail_id] = rec; it.packs.push(rec); if (d.flute && it.flutes.indexOf(d.flute) < 0) it.flutes.push(d.flute); if (e.order_id && it.orders.indexOf(e.order_id) < 0) it.orders.push(e.order_id);
      it.ev.push({ o: 1, kind: 'pack', t: e.created_at || (e.packing_date + 'T00:00:00'), rec: rec, pcs: d.packed_pcs, ref: e.packing_entry_id, order_id: e.order_id || '', user: e.created_by || '',
        remarks: d.total_outboxes + ' outbox(es): ' + d.full_outboxes + ' x ' + d.pads_per_outbox + (rec.partial_pads ? ' + 1 x ' + rec.partial_pads : '') + (e.order_id ? ' for ' + e.order_id : '') });
    });
    T(ctx, 'Packing_Dispatch_Lines').all().forEach(function (l) {
      var rec = w.details[l.packing_detail_id]; if (!rec) return;
      var mk = function (o, kind, t, user, remarks) { return { o: o, kind: kind, t: t, rec: rec, line: l, pcs: l.dispatched_pcs, ref: l.dispatch_entry_id, order_id: rec.e.order_id || '', user: user, remarks: remarks }; };
      if (l.state === 'Active' || l.state === 'Reversed') rec.it.ev.push(mk(3, 'out', l.created_at, l.created_by, (l.full_cartons + l.partial_cartons) + ' carton(s) on ' + l.dispatch_entry_id));
      if (l.state === 'Reversed') rec.it.ev.push(mk(4, 'ret', l.reversed_at || l.created_at, l.reversed_by || '', (l.reverse_reason || 'Dispatch cancelled') + ' (' + l.dispatch_entry_id + ')'));
    });
    T(ctx, 'FG_Stock_Movements').all().forEach(function (m) {
      if (m.status !== 'Posted') return; w.moves.push(m);
      var it = w.idents[m.stock_id]; if (!it) return;
      it.ev.push({ o: 2, kind: 'mv', t: m.ts, m: m, pcs: m.pcs, ref: m.txn_id, order_id: '', user: m.created_by, remarks: m.remarks });
    });
    T(ctx, 'FG_Adjustments').all().forEach(function (a) {
      if (a.status !== 'Approved') return; w.adjs.push(a);
      var it = w.idents[a.stock_id];
      if (!it) { var gen = a.party_key === GENERAL_KEY; it = w.idents[a.stock_id] = { stock_id: a.stock_id, party_key: a.party_key, party_name: gen ? F.GENERAL : a.party_name, model_name: a.model_name || '', component: a.component, length_mm: a.length_mm, width_mm: a.width_mm, thickness_mm: a.thickness_mm,
        distributor: String(a.distributor === null || a.distributor === undefined ? '' : a.distributor), resin: a.resin || '', flute: gen ? (a.flute || '') : '', flutes: [], np_truth: 0, np: LM(), pa: LM(), ev: [], packs: [], cuts: [], orders: [] }; }
      if (a.flute && it.flutes.indexOf(a.flute) < 0) it.flutes.push(a.flute);
      if (a.bucket === 'Non-Packed') it.np_truth += a.delta_pcs;
      it.adjNet = it.adjNet || { np: 0, pk: 0 }; it.adjNet[a.bucket === 'Non-Packed' ? 'np' : 'pk'] += a.delta_pcs;
      it.ev.push({ o: 2, kind: 'adj', t: a.decided_at, a: a, pcs: a.delta_pcs, ref: a.adj_id, order_id: '', user: a.created_by, remarks: a.reason });
    });
    /* ---- replay per product line ---- */
    Object.keys(w.idents).forEach(function (id) {
      var it = w.idents[id]; it.ev.sort(function (a, b) { return cmp(a.t, b.t) || (a.o - b.o) || cmp(String(a.ref), String(b.ref)); });
      it.ev.forEach(function (ev) {
        var rec = ev.rec; if (asOf && ev.t > asOf) return;
        if (ev.kind === 'in') { lmAdd(it.np, '', ev.pcs); ev.from = []; ev.to = ['']; ev.fromP = []; ev.toP = [['', ev.pcs]]; }
        else if (ev.kind === 'pack') {
          var chunks = lmTake(it.np, ev.pcs), got = chunks.reduce(function (s, c) { return s + c[1]; }, 0); if (got < ev.pcs) chunks.push(['', ev.pcs - got]);
          var q = chunks.map(function (c) { return [c[0], c[1]]; }), qi = 0, pull = function (n) { var first = null; while (n > 0 && qi < q.length) { if (q[qi][1] === 0) { qi++; continue; } if (first === null) first = q[qi][0]; var t = Math.min(n, q[qi][1]); n -= t; q[qi][1] -= t; } return first === null ? '' : first; };
          var tp = [], cl; for (var i = 0; i < rec.d.full_outboxes; i++) { cl = pull(rec.ppb); lmAdd(rec.f, cl, 1); tp.push([cl, rec.ppb]); }
          if (rec.partial_pads) { cl = pull(rec.partial_pads); lmAdd(rec.p, cl, 1); tp.push([cl, rec.partial_pads]); }
          ev.from = chunks.map(function (c) { return c[0]; }); ev.to = Object.keys(rec.f.m).concat(Object.keys(rec.p.m)); ev.fromP = chunks.map(function (c) { return [c[0], c[1]]; }); ev.toP = tp;
        } else if (ev.kind === 'out') { var c1 = lmTake(rec.f, ev.line.full_cartons), c2 = lmTake(rec.p, ev.line.partial_cartons); ev.from = c1.concat(c2).map(function (c) { return c[0]; }); ev.to = [];
          ev.fromP = c1.map(function (c) { return [c[0], c[1] * rec.ppb]; }).concat(c2.map(function (c) { return [c[0], c[1] * rec.partial_pads]; })); ev.toP = []; }
        else if (ev.kind === 'ret') { lmAdd(rec.f, '', ev.line.full_cartons); lmAdd(rec.p, '', ev.line.partial_cartons); ev.from = []; ev.to = ['']; ev.fromP = []; ev.toP = [['', ev.line.full_cartons * rec.ppb + ev.line.partial_cartons * rec.partial_pads]]; }
        else if (ev.kind === 'mv') {
          var m = ev.m;
          var moved = 0;
          if (m.bucket === 'Non-Packed') moved = lmMove(it.np, m.from_location_id, m.to_location_id, m.pcs);
          else if (m.detail_id) { var r2 = w.details[m.detail_id]; if (r2) { moved = lmMove(r2.f, m.from_location_id, m.to_location_id, m.full_cartons) * r2.ppb + lmMove(r2.p, m.from_location_id, m.to_location_id, m.partial_cartons) * r2.partial_pads; } }
          else { moved = m.pcs; it.pa.m[m.from_location_id] = (it.pa.m[m.from_location_id] || 0) - moved; it.pa.m[m.to_location_id] = (it.pa.m[m.to_location_id] || 0) + moved; }   // loose pieces of packed stock: moved as pieces
          ev.from = [m.from_location_id]; ev.to = [m.to_location_id]; ev.fromP = [[m.from_location_id, moved]]; ev.toP = [[m.to_location_id, moved]];
        } else if (ev.kind === 'adj') {
          var a = ev.a, loc = a.location_id, n = Math.abs(ev.pcs);
          if (a.bucket === 'Non-Packed') { if (ev.pcs > 0) lmAdd(it.np, loc, n); else { n = Math.min(n, it.np.m[loc] || 0); it.np.m[loc] = (it.np.m[loc] || 0) - n; } }
          else it.pa.m[loc] = (it.pa.m[loc] || 0) + ev.pcs;
          ev.from = ev.pcs < 0 ? [loc] : []; ev.to = ev.pcs > 0 ? [loc] : []; ev.fromP = ev.pcs < 0 ? [[loc, n]] : []; ev.toP = ev.pcs > 0 ? [[loc, n]] : [];
        }
      });
      if (asOf) return;   // a historical position is the replay itself; only today's position is reconciled to the source records
      lmFit(it.np, Math.max(0, it.np_truth));
      it.packs.forEach(function (rec) { lmFit(rec.f, Math.max(0, rec.bal.remaining_full)); lmFit(rec.p, Math.max(0, rec.bal.remaining_partial)); });
    });
    return w;
  }

  function locName(w, id) { if (!id) return 'Unassigned'; var l = w.locs[id]; return l ? l.location_name : id; }
  function locCode(w, id) { if (!id) return ''; var l = w.locs[id]; return l ? l.location_code : ''; }
  function locNames(w, ids) { return uniq(ids.map(function (i) { return locName(w, i); })).join(', '); }
  function padCbm(it, pcs) { return fix((it.length_mm * it.width_mm * it.thickness_mm * pcs) / 1e9); }

  /** One row per product line per location. */
  function buildRows(w) {
    var rows = {};
    function row(it, loc) {
      var k = it.stock_id + '@' + loc, r = rows[k];
      if (!r) r = rows[k] = { row_id: k, stock_id: it.stock_id, party_key: it.party_key, party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm,
        distributor: it.distributor, resin: it.resin, flute: it.flutes.join(' / '), location_id: loc, location_name: locName(w, loc), location_code: locCode(w, loc), location_active: loc ? (w.locs[loc] ? w.locs[loc].status === 'Active' : false) : true,
        nonpacked_pcs: 0, packed_pcs: 0, total_pcs: 0, outboxes: 0, pads_per_outbox: null, outbox_size: '', outbox_cbm: 0, pad_cbm: 0, orders: it.orders.slice(), configs: {}, sizes: {} };
      return r;
    }
    Object.keys(w.idents).forEach(function (id) {
      var it = w.idents[id];
      Object.keys(it.np.m).forEach(function (loc) { if (it.np.m[loc] > 0) row(it, loc).nonpacked_pcs += it.np.m[loc]; });
      Object.keys(it.pa.m).forEach(function (loc) { if (it.pa.m[loc]) row(it, loc).packed_pcs += it.pa.m[loc]; });   // loose adjustments / transfers of packed pieces (no outboxes)
      it.packs.forEach(function (rec) {
        var locs = uniq(Object.keys(rec.f.m).concat(Object.keys(rec.p.m)).concat(rec.f.m[''] ? [''] : [])); Object.keys(rec.f.m).concat(Object.keys(rec.p.m)).forEach(function (l) { if (locs.indexOf(l) < 0) locs.push(l); });
        locs.forEach(function (loc) {
          var f = rec.f.m[loc] || 0, p = rec.p.m[loc] || 0; if (f + p <= 0) return;
          var r = row(it, loc), pcs = f * rec.ppb + p * rec.partial_pads; r.packed_pcs += pcs; r.outboxes += f + p; r.outbox_cbm += rec.per * (f + p);
          if (f) r.configs[rec.ppb] = 1; if (p) r.configs['p' + rec.partial_pads] = 1; r.sizes[rec.d.outbox_length_mm + ' × ' + rec.d.outbox_width_mm + ' × ' + rec.d.outbox_height_mm] = 1;
        });
      });
    });
    var by = {}; Object.keys(rows).forEach(function (k) { (by[rows[k].stock_id] = by[rows[k].stock_id] || []).push(rows[k]); });
    Object.keys(by).forEach(function (sid) {   // a negative adjustment can never leave a location below zero: the shortfall is taken from the line's other locations
      var list = by[sid]; list.forEach(function (r) { if (r.packed_pcs < 0) { var need = -r.packed_pcs; r.packed_pcs = 0; list.slice().sort(function (a, b) { return b.packed_pcs - a.packed_pcs; }).forEach(function (o) { if (need > 0 && o !== r && o.packed_pcs > 0) { var t = Math.min(need, o.packed_pcs); o.packed_pcs -= t; need -= t; } }); } });
    });
    return Object.keys(rows).map(function (k) {
      var r = rows[k], cfg = Object.keys(r.configs), sz = Object.keys(r.sizes);
      r.total_pcs = r.nonpacked_pcs + r.packed_pcs; r.pad_cbm = fix((r.length_mm * r.width_mm * r.thickness_mm * r.total_pcs) / 1e9); r.outbox_cbm = fix(r.outbox_cbm);
      r.pads_per_outbox = !cfg.length ? null : (cfg.length === 1 && cfg[0].charAt(0) !== 'p' ? Number(cfg[0]) : 'Mixed'); r.outbox_size = !sz.length ? '' : sz.length === 1 ? sz[0] : 'Mixed';
      r.configs = cfg.length; r.sizes = sz.length; r.orders.sort(); return r;
    }).filter(function (r) { return r.total_pcs > 0; });
  }
  function typeRank(c) { return c === 'Back' ? 0 : c === 'Side' ? 1 : 2; }
  function sortRows(rows) {
    rows.sort(function (a, b) { return cmp(a.party_key === GENERAL_KEY ? 'zzz' : a.party_name.toLowerCase(), b.party_key === GENERAL_KEY ? 'zzz' : b.party_name.toLowerCase()) || cmp(a.model_name.toLowerCase(), b.model_name.toLowerCase()) || (typeRank(a.component) - typeRank(b.component)) ||
      (a.length_mm - b.length_mm) || (a.width_mm - b.width_mm) || (a.thickness_mm - b.thickness_mm) || cmp(a.location_name.toLowerCase(), b.location_name.toLowerCase()); });
    return rows;
  }
  function hay(r) {
    var d = [r.length_mm, r.width_mm, r.thickness_mm];
    return U().key([r.party_name, r.model_name, r.component, r.length_mm, r.width_mm, r.thickness_mm, d.join('x'), d.join(' x '), d.join('×'), r.distributor, 'dist ' + r.distributor, r.location_name, r.location_code, r.resin, r.flute, r.orders.join(' ')].join(' '));
  }
  function filterRows(rows, f) {
    var toks = U().key(f.q).split(' ').filter(Boolean);
    return rows.filter(function (r) {
      if (f.party && r.party_key !== (f.party === '__general' ? GENERAL_KEY : f.party)) return false;
      if (f.model && r.model_name !== f.model) return false;
      if (f.type && r.component !== f.type) return false;
      if (f.location && (f.location === '__none' ? r.location_id !== '' : r.location_id !== f.location)) return false;
      if (f.status === 'Packed Only' && !(r.packed_pcs > 0)) return false;
      if (f.status === 'Non-Packed Only' && !(r.nonpacked_pcs > 0)) return false;
      if (toks.length) { var h = hay(r); for (var i = 0; i < toks.length; i++) if (h.indexOf(toks[i]) < 0) return false; }
      return true;
    });
  }
  /** "Packed Only" / "Non-Packed Only" show just that part of each line, so the cards, the total row and the export all agree with what is on screen. */
  function mask(r, status) {
    var x = Object.assign({}, r);
    if (status === 'Packed Only') { x.nonpacked_pcs = 0; } else if (status === 'Non-Packed Only') { x.packed_pcs = 0; x.outboxes = 0; x.outbox_cbm = 0; x.pads_per_outbox = null; x.outbox_size = ''; }
    x.total_pcs = x.nonpacked_pcs + x.packed_pcs; x.pad_cbm = fix((x.length_mm * x.width_mm * x.thickness_mm * x.total_pcs) / 1e9); return x;
  }
  function totals(rows) {
    var t = { nonpacked_pcs: 0, packed_pcs: 0, total_pcs: 0, outboxes: 0, pad_cbm: 0, outbox_cbm: 0 };
    rows.forEach(function (r) { t.nonpacked_pcs += r.nonpacked_pcs; t.packed_pcs += r.packed_pcs; t.total_pcs += r.total_pcs; t.outboxes += r.outboxes; t.pad_cbm += r.pad_cbm; t.outbox_cbm += r.outbox_cbm; });
    t.pad_cbm = fix(t.pad_cbm); t.outbox_cbm = fix(t.outbox_cbm); return t;
  }
  function locRows(w) { return w.locList.slice().sort(function (a, b) { return cmp(a.location_id, b.location_id); }); }
  function activeLocs(w) { return locRows(w).filter(function (l) { return l.status === 'Active'; }).map(function (l) { return { location_id: l.location_id, location_name: l.location_name, location_code: l.location_code }; }); }
  function adjType(a) { return a.txn_type === 'Reversal' ? 'Adjustment Reversal' : a.txn_type; }
  function movementRows(w) {
    var out = [];
    Object.keys(w.idents).forEach(function (id) {
      var it = w.idents[id];
      it.ev.forEach(function (ev) {
        var base = { stock_id: it.stock_id, party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm, distributor: it.distributor, flute: it.flutes.join(' / '), order_id: ev.order_id || '',
          user: ev.user, remarks: ev.remarks || '', ts: ev.t, reference_id: ev.ref, from_ids: ev.from || [], to_ids: ev.to || [] }, r = Object.assign({}, base);
        if (ev.kind === 'in') Object.assign(r, { txn_id: 'PI-' + ev.size_id, movement_type: 'Production Inward', flow: 'Production → Non-Packed', pcs: ev.pcs, dept: 'Production (Cutting)', from_location: '—', to_location: 'Unassigned' });
        else if (ev.kind === 'pack') Object.assign(r, { txn_id: 'PT-' + ev.rec.d.packing_detail_id, movement_type: 'Packing Transfer', flow: 'Non-Packed → Packed', pcs: ev.pcs, dept: 'Packing', from_location: locNames(w, ev.from), to_location: locNames(w, ev.to) });
        else if (ev.kind === 'out') Object.assign(r, { txn_id: 'DO-' + ev.line.dispatch_line_id, movement_type: 'Dispatch Outward', flow: 'Packed → Dispatched', pcs: -ev.pcs, dept: 'Dispatch', from_location: locNames(w, ev.from), to_location: '—' });
        else if (ev.kind === 'ret') Object.assign(r, { txn_id: 'SR-' + ev.line.dispatch_line_id, movement_type: 'Stock Return', flow: 'Dispatched → Packed', pcs: ev.pcs, dept: 'Dispatch', from_location: '—', to_location: 'Unassigned' });
        else if (ev.kind === 'adj') { var a = ev.a; Object.assign(r, { txn_id: a.adj_id, movement_type: adjType(a), flow: a.bucket, pcs: ev.pcs, dept: 'Finished Goods', from_location: ev.pcs < 0 ? locName(w, a.location_id) : '—', to_location: ev.pcs > 0 ? locName(w, a.location_id) : '—', outboxes: 0, reference_id: a.adj_id, remarks: a.reason }); }
        else { var m = ev.m; Object.assign(r, { txn_id: m.txn_id, movement_type: m.movement_type, flow: m.bucket, pcs: m.pcs, dept: m.dept || 'Finished Goods', from_location: locName(w, m.from_location_id), to_location: locName(w, m.to_location_id), outboxes: m.outboxes }); }
        r.state = ev.kind === 'in' ? 'Non-Packed' : ev.kind === 'pack' ? 'Non-Packed → Packed' : (ev.kind === 'out' || ev.kind === 'ret') ? 'Packed' : (r.flow || '');
        r.pad_cbm = fix((it.length_mm * it.width_mm * it.thickness_mm * Math.abs(r.pcs)) / 1e9) * (r.pcs < 0 ? -1 : 1);
        if (ev.kind === 'pack') r.outboxes = ev.rec.d.total_outboxes; else if (ev.kind === 'out' || ev.kind === 'ret') r.outboxes = (ev.kind === 'out' ? -1 : 1) * (ev.line.full_cartons + ev.line.partial_cartons); else if (ev.kind === 'in') r.outboxes = 0;
        out.push(r);
      });
    });
    out.sort(function (a, b) { return cmp(b.ts, a.ts) || cmp(b.txn_id, a.txn_id); });
    return out;
  }

  /* ================================================================ handlers ================================================================ */
  function register(reg) {
    reg('fg.meta', false, function (ctx) { var w = world(ctx); return { today: X.today(ctx), types: F.TYPES, locations: activeLocs(w), all_locations: locRows(w).map(function (l) { return { location_id: l.location_id, location_name: l.location_name, location_code: l.location_code, status: l.status }; }) }; });

    reg('fg.register', false, function (ctx, user, p) {
      var f = { party: S(p.party, 160), model: S(p.model, 120), type: S(p.type, 20), location: S(p.location, 60), status: S(p.status, 20) || 'All Stock', q: S(p.q, 80) }, errs = [];
      if (['All Stock', 'Packed Only', 'Non-Packed Only'].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose All Stock, Packed Only or Non-Packed Only.');
      if (f.type && ['Back', 'Side'].indexOf(f.type) < 0) X.err(errs, 'type', 'Choose Back or Side.'); _checkErrs(errs);
      var w = world(ctx), all = sortRows(buildRows(w)), parties = {}, models = {}, locs = {};
      all.forEach(function (r) { parties[r.party_key === GENERAL_KEY ? '__general' : r.party_key] = r.party_name; if (!f.party || r.party_key === (f.party === '__general' ? GENERAL_KEY : f.party)) if (r.model_name) models[r.model_name] = 1; locs[r.location_id || '__none'] = 1; });
      var shown = filterRows(all, f).map(function (r) { return f.status === 'All Stock' ? r : mask(r, f.status); }).filter(function (r) { return r.total_pcs > 0; });
      var t = totals(shown);
      return { today: X.today(ctx), filters: f, generated_at: ctx.now(), kpi: { nonpacked_pcs: t.nonpacked_pcs, packed_pcs: t.packed_pcs, total_pcs: t.total_pcs, pad_cbm: t.pad_cbm }, totals: t, rows: shown, total_rows: all.length,
        options: { parties: Object.keys(parties).map(function (k) { return { key: k, name: parties[k] }; }).sort(function (a, b) { return a.key === '__general' ? 1 : b.key === '__general' ? -1 : cmp(a.name.toLowerCase(), b.name.toLowerCase()); }),
          models: Object.keys(models).sort(function (a, b) { return cmp(a.toLowerCase(), b.toLowerCase()); }), locations: activeLocs(w).concat(locRows(w).filter(function (l) { return l.status !== 'Active' && locs[l.location_id]; }).map(function (l) { return { location_id: l.location_id, location_name: l.location_name + ' (inactive)', location_code: l.location_code }; })), has_unassigned: !!locs['__none'] } };
    });

    reg('fg.get', false, function (ctx, user, p) {
      var id = S(p.stock_id, 600), loc = S(p.location_id, 60), w = world(ctx), it = w.idents[id];
      if (!it) throw VGS.Err('NOT_FOUND', 'That stock line no longer exists.');
      var rows = buildRows(w).filter(function (r) { return r.stock_id === id; }), row = rows.filter(function (r) { return r.location_id === loc; })[0];
      if (!row) throw VGS.Err('NOT_FOUND', 'There is no stock at that location any more. Reload the register.');
      var packed = [];
      it.packs.forEach(function (rec) {
        var f = rec.f.m[loc] || 0, pp = rec.p.m[loc] || 0; if (f + pp <= 0) return;
        packed.push({ packing_entry_id: rec.e.packing_entry_id, packing_detail_id: rec.d.packing_detail_id, packing_date: rec.e.packing_date, entry_status: rec.e.status, order_id: rec.e.order_id || '', pads_per_outbox: rec.ppb, full_cartons: f, partial_cartons: pp, partial_pads: rec.partial_pads,
          outboxes: f + pp, pcs: f * rec.ppb + pp * rec.partial_pads, outbox_length_mm: rec.d.outbox_length_mm, outbox_width_mm: rec.d.outbox_width_mm, outbox_height_mm: rec.d.outbox_height_mm, outbox_cbm: fix(rec.per * (f + pp)), pad_cbm: padCbm(it, f * rec.ppb + pp * rec.partial_pads) });
      });
      packed.sort(function (a, b) { return cmp(a.packing_date, b.packing_date) || cmp(a.packing_entry_id, b.packing_entry_id); });
      var byLoc = {}; rows.forEach(function (r) { byLoc[r.location_id] = { location_id: r.location_id, location_name: r.location_name, location_code: r.location_code, nonpacked_pcs: r.nonpacked_pcs, packed_pcs: r.packed_pcs, outboxes: r.outboxes, total_pcs: r.total_pcs }; });
      var mv = movementRows(w).filter(function (m) { return m.stock_id === id; }).slice(0, 25);
      return { row: row, nonpacked_sources: it.cuts.filter(function (c) { return c.remaining > 0; }), packed: packed, locations: Object.keys(byLoc).map(function (k) { return byLoc[k]; }), movements: mv, orders: it.orders.slice().sort(),
        note: it.model_name.indexOf(' / ') >= 0 ? 'Two models of an order share this pad size; the ERP does not record which model a cut pad belongs to, so they are kept on one line.' : '', active_locations: activeLocs(w) };
    });

    reg('fg.moves', false, function (ctx, user, p) {
      var CAT = { production: 'Production Inward', packing: 'Packing Transfer', dispatch: 'Dispatch Outward', transfers: 'Location Transfer', returns: 'Stock Return' };
      var f = { q: S(p.q, 80), type: S(p.type, 40), party: S(p.party, 160), location: S(p.location, 60), start: S(p.start, 10), end: S(p.end, 10), category: S(p.category, 20) }, errs = [];
      if (f.category && !CAT[f.category]) X.err(errs, 'category', 'Choose a movement category from the list.');
      if (f.type && F.TYPES.indexOf(f.type) < 0) X.err(errs, 'type', 'Choose a movement type from the list.');
      if (f.start && !U().isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !U().isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.'); _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); }
      var w = world(ctx), toks = U().key(f.q).split(' ').filter(Boolean), all = movementRows(w), parties = {}, used = {};   // used: locations that appear in the history, so a deactivated one can still be filtered on
      all.forEach(function (m) { parties[m.stock_id.split('|')[1] || '__general'] = m.party_name; m.from_ids.concat(m.to_ids).forEach(function (id) { if (id) used[id] = true; }); });
      var rows = all.filter(function (m) {
        if (f.type && m.movement_type !== f.type) return false; if (f.party && (m.stock_id.split('|')[1] || '__general') !== f.party) return false;
        if (f.location && (m.from_ids.indexOf(f.location === '__none' ? '' : f.location) < 0 && m.to_ids.indexOf(f.location === '__none' ? '' : f.location) < 0)) return false;
        var d = m.ts.slice(0, 10); if (f.start && d < f.start) return false; if (f.end && d > f.end) return false;
        if (toks.length) { var h = U().key([m.txn_id, m.party_name, m.model_name, m.component, m.length_mm + 'x' + m.width_mm + 'x' + m.thickness_mm, m.length_mm, m.width_mm, m.thickness_mm, m.distributor, m.movement_type, m.from_location, m.to_location, m.dept, m.reference_id, m.order_id, m.user, m.remarks].join(' ')); for (var i = 0; i < toks.length; i++) if (h.indexOf(toks[i]) < 0) return false; }
        return true;
      });
      /* the cards and the tab counts describe every filter except the tab itself; they are movement volumes, so packing and transfers are never added to the inward total */
      var cut = p.all ? 1e9 : 3000, k = { transactions: 0, in_pcs: 0, out_pcs: 0, inward_pcs: 0, packed_pcs: 0, dispatched_pcs: 0, transfer_pcs: 0, returns_pcs: 0 }, counts = { all: rows.length, production: 0, packing: 0, dispatch: 0, transfers: 0, returns: 0 };
      rows.forEach(function (m) {
        var a = Math.abs(m.pcs); if (m.movement_type === 'Production Inward') { k.in_pcs += m.pcs; k.inward_pcs += a; counts.production++; } else if (m.movement_type === 'Packing Transfer') { k.packed_pcs += a; counts.packing++; }
        else if (m.movement_type === 'Dispatch Outward') { k.out_pcs += -m.pcs; k.dispatched_pcs += a; counts.dispatch++; } else if (m.movement_type === 'Location Transfer') { k.transfer_pcs += a; counts.transfers++; } else if (m.movement_type === 'Stock Return') { k.returns_pcs += a; counts.returns++; }
      });
      if (f.category) rows = rows.filter(function (m) { return m.movement_type === CAT[f.category]; });
      k.transactions = rows.length;
      return { filters: f, kpi: k, counts: counts, truncated: rows.length > cut, rows: rows.slice(0, cut).map(function (m) { var o = Object.assign({}, m); delete o.from_ids; delete o.to_ids; return o; }), types: F.TYPES,
        parties: Object.keys(parties).map(function (k2) { return { key: k2, name: parties[k2] }; }).sort(function (a, b) { return cmp(a.name.toLowerCase(), b.name.toLowerCase()); }),
        locations: locRows(w).filter(function (l) { return l.status === 'Active' || used[l.location_id]; }).map(function (l) { return { location_id: l.location_id, location_name: l.location_name + (l.status === 'Active' ? '' : ' (inactive)'), location_code: l.location_code }; }) };
    });

    /** One saved transaction with what the ledger holds about it, including the item's balance before and after it (from the item's own saved events, in order). */
    reg('fg.move.get', false, function (ctx, user, p) {
      var id = S(p.txn_id, 80), w = world(ctx), m = movementRows(w).filter(function (x) { return x.txn_id === id; })[0];
      if (!m) throw VGS.Err('NOT_FOUND', 'That transaction was not found.');
      var it = w.idents[m.stock_id], evs = it.ev.slice().sort(function (a, b) { return cmp(a.t, b.t) || (a.o - b.o); }), np = 0, pk = 0, before = null, after = null, hit = false;
      evs.forEach(function (ev) {
        var b0 = { np: np, pk: pk };
        if (ev.kind === 'in') np += ev.pcs; else if (ev.kind === 'pack') { np -= ev.pcs; pk += ev.pcs; } else if (ev.kind === 'out') pk -= ev.pcs; else if (ev.kind === 'ret') pk += ev.pcs;
        else if (ev.kind === 'adj') { if (ev.a.bucket === 'Packed') pk += ev.pcs; else np += ev.pcs; }
        var tid = ev.kind === 'in' ? 'PI-' + ev.size_id : ev.kind === 'pack' ? 'PT-' + ev.rec.d.packing_detail_id : ev.kind === 'out' ? 'DO-' + ev.line.dispatch_line_id : ev.kind === 'ret' ? 'SR-' + ev.line.dispatch_line_id : ev.kind === 'adj' ? ev.a.adj_id : ev.m.txn_id;
        if (tid === id && !hit) { hit = true; before = b0; after = { np: np, pk: pk }; }
      });
      var adj = null; if (/^FGA/.test(id) || m.reference_id === id) { var all = T(ctx, 'FG_Adjustments').all(), a = all.filter(function (x) { return x.adj_id === id; })[0]; if (a) { var rv = all.filter(function (x) { return x.reverses_adj_id === a.adj_id; })[0]; adj = { adj_id: a.adj_id, txn_type: a.txn_type, status: a.status, reason: a.reason, reverses: a.reverses_adj_id || '', reversed_by: rv ? rv.adj_id : '', verification_line_id: a.verification_line_id || '', approved_by: a.decided_by || '', decided_at: a.decided_at || '' }; } }
      var out = Object.assign({}, m); delete out.from_ids; delete out.to_ids;
      return { row: out, before: before ? { nonpacked: before.np, packed: before.pk, total: before.np + before.pk } : null, after: after ? { nonpacked: after.np, packed: after.pk, total: after.np + after.pk } : null, adjustment: adj, created_at: m.ts, created_by: m.user };
    });

    /* ---------------------------------------------------------------- Store Locations (Settings) ---------------------------------------------------------------- */
    reg('fg.loc.list', false, function (ctx, user, p) {
      var q = U().key(S(p.q, 60)), st = S(p.status, 10), w = world(ctx), rows = buildRows(w), held = {};
      rows.forEach(function (r) { var h = held[r.location_id] = held[r.location_id] || { pcs: 0, outboxes: 0, lines: 0 }; h.pcs += r.total_pcs; h.outboxes += r.outboxes; h.lines++; });
      var list = locRows(w).filter(function (l) { return (!st || l.status === st) && (!q || U().key([l.location_id, l.location_name, l.location_code, l.warehouse, l.zone, l.rack, l.description].join(' ')).indexOf(q) >= 0); })
        .map(function (l) { var h = held[l.location_id] || { pcs: 0, outboxes: 0, lines: 0 }; return Object.assign({}, l, { stock_pcs: h.pcs, stock_outboxes: h.outboxes, stock_lines: h.lines }); });
      var un = held[''] || { pcs: 0, outboxes: 0, lines: 0 };
      return { rows: list, unassigned: { stock_pcs: un.pcs, stock_outboxes: un.outboxes, stock_lines: un.lines }, kpi: { total: w.locList.length, active: w.locList.filter(function (l) { return l.status === 'Active'; }).length } };
    });

    reg('fg.loc.save', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var t = T(ctx, 'FG_Store_Locations'), all = t.all(), errs = [], e = function (path, msg) { X.err(errs, path, msg); }, id = S(p.location_id, 40), cur = id ? all.filter(function (x) { return x.location_id === id; })[0] : null;
        if (id && !cur) throw VGS.Err('NOT_FOUND', 'Location not found.');
        var name = S(p.location_name, 80), code = S(p.location_code, 20).toUpperCase(), status = S(p.status, 10) || (cur ? cur.status : 'Active');
        if (name.length < 2) e('location_name', 'Enter the location name, at least 2 characters.');
        if (!code) e('location_code', 'Enter a unique location code.'); else if (!/^[A-Z0-9][A-Z0-9._\-\/ ]{0,19}$/.test(code)) e('location_code', 'Use letters, digits and . _ - / only (up to 20 characters).');
        else if (all.some(function (x) { return x.location_id !== id && String(x.location_code).toUpperCase() === code; })) e('location_code', 'This code is already used by another location.');
        if (['Active', 'Inactive'].indexOf(status) < 0) e('status', 'Choose Active or Inactive.');
        ['warehouse', 'zone', 'rack', 'description'].forEach(function (k) { if (S(p[k], 300).length > (k === 'description' ? 300 : 80)) e(k, 'Too long.'); }); _checkErrs(errs);
        if (cur) X.optimistic(cur, p.expected_version, 'location');
        var now = ctx.now(), rec = Object.assign({}, cur || { created_by: user.name, created_by_id: user.user_id, created_at: now }, { location_name: name, location_code: code, warehouse: S(p.warehouse, 80), zone: S(p.zone, 80), rack: S(p.rack, 80), description: S(p.description, 300), status: status,
          updated_by: user.name, updated_by_id: user.user_id, updated_at: now });
        if (!cur) { rec.location_id = X.id(ctx, 'FGL', 'FGL', false); rec.version = 1; } else { rec.version = cur.version + 1; }
        if (cur) t.save('location_id', rec); else t.insert([rec]);
        var ch = []; if (!cur) ch.push({ action: 'FG_LOC_CREATE', field: 'Location', from: '', to: name + ' (' + code + ')' }); else { ['location_name', 'location_code', 'warehouse', 'zone', 'rack', 'description'].forEach(function (k) { if (String(cur[k] || '') !== String(rec[k] || '')) ch.push({ action: 'FG_LOC_EDIT', field: k, from: cur[k], to: rec[k] }); }); if (cur.status !== status) ch.push({ action: status === 'Active' ? 'FG_LOC_ACTIVATE' : 'FG_LOC_DEACTIVATE', field: 'status', from: cur.status, to: status }); }
        audit(ctx, user, 'FGLocation', rec.location_id, ch);
        return { location_id: rec.location_id, version: rec.version, status: rec.status, changed: !cur || ch.length > 0 };
      });
    });

    /* ---------------------------------------------------------------- assigning stock to a location (a Location Transfer: moves stock, never creates or destroys it) ---------------------------------------------------------------- */
    reg('fg.assign', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var errs = [], e = function (path, msg) { X.err(errs, path, msg); }, rid = S(p.request_id, 80), tM = T(ctx, 'FG_Stock_Movements');
        if (rid) { var dup = tM.all().filter(function (m) { return m.request_id === rid; })[0]; if (dup) return { txn_id: dup.txn_id, replay: true }; }
        var bucket = S(p.bucket, 12), sid = S(p.stock_id, 600), did = S(p.detail_id, 60), from = S(p.from_location_id, 60), to = S(p.to_location_id, 60), remarks = S(p.remarks, 300), w = world(ctx), it = w.idents[sid];
        if (!rid) e('request_id', 'Missing request id.');
        if (['Non-Packed', 'Packed'].indexOf(bucket) < 0) e('bucket', 'Choose Non-Packed or Packed stock.'); if (!it) e('stock_id', 'That stock line no longer exists. Reload the register.');
        if (!to) e('to_location_id', 'Choose the location to move the stock to.'); else if (!w.locs[to]) e('to_location_id', 'That location does not exist.'); else if (w.locs[to].status !== 'Active') e('to_location_id', 'That location is inactive. Choose an active location.');
        if (from && !w.locs[from]) e('from_location_id', 'That location does not exist.'); if (from === to) e('to_location_id', 'The stock is already at that location.'); _checkErrs(errs);
        var pcs = 0, full = 0, part = 0, boxes = 0, rec = null;
        if (bucket === 'Non-Packed') {
          pcs = num(p.pcs); if (!isInt(pcs) || pcs < 1) e('pcs', 'Enter the number of pieces to move (a whole number, at least 1).'); else if (pcs > (it.np.m[from] || 0)) e('pcs', 'Only ' + (it.np.m[from] || 0) + ' non-packed pieces are at ' + locName(w, from) + '.');
        } else {
          rec = w.details[did]; if (!rec || rec.it !== it) e('detail_id', 'That packing line is not part of this stock.');
          else { full = num(p.full_cartons); part = num(p.partial_cartons || 0); if (!isInt(full) || full < 0) e('full_cartons', 'Enter the number of full cartons (0 or more).'); if (!isInt(part) || part < 0 || part > 1) e('partial_cartons', 'The partial carton is 0 or 1.');
            if (!errs.length) { if (full + part < 1) e('full_cartons', 'Enter at least one carton to move.'); if (full > (rec.f.m[from] || 0)) e('full_cartons', 'Only ' + (rec.f.m[from] || 0) + ' full carton(s) are at ' + locName(w, from) + '.'); if (part > (rec.p.m[from] || 0)) e('partial_cartons', 'The partial carton is not at ' + locName(w, from) + '.'); }
            pcs = full * rec.ppb + part * rec.partial_pads; boxes = full + part; }
        }
        _checkErrs(errs);
        var now = ctx.now(), id = X.id(ctx, 'FGM', 'FGM', true);
        tM.insert([{ txn_id: id, ts: now, movement_type: 'Location Transfer', bucket: bucket, stock_id: sid, detail_id: bucket === 'Packed' ? did : '', party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm,
          distributor_mm: it.distributor, pcs: pcs, full_cartons: full, partial_cartons: part, outboxes: boxes, pad_cbm: padCbm(it, pcs), from_location_id: from, to_location_id: to, dept: 'Finished Goods', reference_id: bucket === 'Packed' ? rec.e.packing_entry_id : '', remarks: remarks, status: 'Posted', request_id: rid,
          created_by: user.name, created_by_id: user.user_id, created_at: now }]);
        audit(ctx, user, 'FGMovement', id, [{ action: 'FG_LOC_TRANSFER', field: bucket + ' ' + it.component + ' ' + it.length_mm + 'x' + it.width_mm + 'x' + it.thickness_mm, from: locName(w, from) + ': ' + pcs + ' pcs', to: locName(w, to), reason: remarks }]);
        return { txn_id: id, pcs: pcs, outboxes: boxes };
      });
    });
  }
  /* ---- internals shared with ProdFGStock.gs (report, adjustments, verification, ageing). Used lazily at call time: files load in either order. ---- */
  F._e = { world: world, buildRows: buildRows, sortRows: sortRows, filterRows: filterRows, movementRows: movementRows, locName: locName, locCode: locCode, activeLocs: activeLocs, locRows: locRows, padCbm: padCbm, hay: hay, GENERAL_KEY: GENERAL_KEY,
    uniq: uniq, cmp: cmp, S: S, num: num, isInt: isInt, audit: audit, fix: fix, clean: clean, lmTotal: lmTotal };

  /** Packing may not use pieces an approved correction removed: a NEW packing entry is checked against the non-packed balance of each product line (cut less packed, plus corrections). */
  F.guardPack = function (ctx, header, lines, e) {
    var w = world(ctx), need = {}, lab = {};
    lines.forEach(function (ln, i) { var it = w.identOf(header.order_id || '', ln.L.component, ln.L.length_mm, ln.L.width_mm, ln.L.thickness_mm, ln.L.flute, header.party_name);
      need[it.stock_id] = (need[it.stock_id] || 0) + ln.pcs; lab[it.stock_id] = lab[it.stock_id] || { i: i, t: ln.L.component + ' ' + ln.L.length_mm + '×' + ln.L.width_mm + '×' + ln.L.thickness_mm, it: it }; });
    Object.keys(need).forEach(function (id) { var have = Math.max(0, lab[id].it.np_truth); if (need[id] > have && lab[id].it.adjNet && lab[id].it.adjNet.np < 0) e('lines[' + lab[id].i + '].packed_pcs', lab[id].t + ': only ' + have + ' non-packed pcs are in Finished Goods stock (stock corrections may have reduced it); you entered ' + need[id] + '.'); });
  };
  /** Dispatch may not ship pieces an approved correction removed: pieces per product line against the packed stock of that line. */
  F.guardDispatch = function (ctx, raw, e) {
    var w = world(ctx), rows = buildRows(w), packed = {}, need = {}, lab = {};
    rows.forEach(function (r) { packed[r.stock_id] = (packed[r.stock_id] || 0) + r.packed_pcs; });
    raw.forEach(function (r, i) {
      var rec = w.details[S(r.packing_detail_id, 60)]; if (!rec) return; var full = num(r.full_cartons === undefined || r.full_cartons === '' ? 0 : r.full_cartons), part = num(r.partial_cartons === undefined || r.partial_cartons === '' ? 0 : r.partial_cartons);
      if (!isInt(full) || !isInt(part) || full < 0 || part < 0) return; var pcs = full * rec.ppb + part * rec.partial_pads, id = rec.it.stock_id;
      need[id] = (need[id] || 0) + pcs; lab[id] = lab[id] || { i: i, t: rec.it.component + ' ' + rec.it.length_mm + '×' + rec.it.width_mm + '×' + rec.it.thickness_mm };
    });
    Object.keys(need).forEach(function (id) { var have = packed[id] || 0, adj = w.idents[id].adjNet; if (need[id] > have && adj && adj.pk < 0) e('lines[' + lab[id].i + '].full_cartons', lab[id].t + ': only ' + have + ' packed pcs are in Finished Goods stock (stock corrections may have reduced it); these cartons hold ' + need[id] + '.'); });
  };
  VGS.modules = VGS.modules || [];
  VGS.modules.push(register);
})();
