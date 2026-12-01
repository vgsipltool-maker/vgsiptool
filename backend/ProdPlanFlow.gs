/**
 * VGSIPL Manufacturing ERP: Planning & Schedule, part 2: the Cutting, Packing and Dispatch weekly plans, their material sources, and Quick Handover.
 *
 *   Sources         Cutting plans from a Resin allocation; Packing from unpacked finished goods or a Cutting plan; Dispatch from packed finished goods or a Packing plan.
 *                   Available to Plan = eligible source quantity - active allocations already taken from it. Expected (planned) and confirmed (physically seen) quantities are shown apart.
 *   Quick Handover  Material can move between departments the same day, before any formal report exists. A handover is a provisional movement record. It never changes finished goods stock.
 *                   Later formal reports are compared with the handovers; differences are shown for review and nothing is overwritten. Confirmed quantity = the larger of
 *                   (formal report, received handover), never their sum, so a late report cannot double-count the material.
 *
 * Everything here only READS Sales, Finished Goods, Resin, Cutting, Packing and Dispatch data. The only tab written besides the planning tabs is Material_Handovers.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.PLN = VGS.PLN || {};
VGS.PLN.FL = VGS.PLN.FL || {};

VGS.PLN.HO_SCHEMA = {
  Material_Handovers: ['handover_id', 'from_dept', 'to_dept', 'order_id', 'customer_name', 'stock_ref', 'source_alloc_id', 'material_ref', 'spec_text', 'spec_json', 'qty', 'unit', 'received_qty', 'handover_at',
    'issued_by', 'received_by', 'receipt_at', 'receipt_note', 'status', 'cancel_reason', 'remarks', 'version', 'client_rid', 'created_at', 'created_by', 'created_by_id', 'updated_at', 'updated_by']
};
VGS.PLN.HO_PAIRS = [['Resin', 'Cutting'], ['Cutting', 'Packing'], ['Packing', 'Dispatch'], ['Finished Goods', 'Packing'], ['Finished Goods', 'Dispatch']];
VGS.PLN.HO_UNITS = ['pcs', 'CBM', 'blocks', 'cartons'];

(function () {
  function install() {
    if (VGS._plnFlowInstalled) return; VGS._plnFlowInstalled = true;
    var k, A = 'Admin', P = 'Planning', V = 'Viewer', read = [A, P, V], write = [A, P];
    VGS.ADDITIVE_TABS = VGS.ADDITIVE_TABS || {};
    for (k in VGS.PLN.HO_SCHEMA) { VGS.SCHEMA[k] = VGS.PLN.HO_SCHEMA[k]; VGS.ADDITIVE_TABS[k] = 1; }
    VGS.NUMERIC_COLS.qty = 1; VGS.NUMERIC_COLS.received_qty = 1;
    VGS.ACCESS['plan.sources'] = read; VGS.ACCESS['plan.ho.list'] = read; VGS.ACCESS['plan.ho.save'] = write; VGS.ACCESS['plan.ho.receive'] = write; VGS.ACCESS['plan.ho.cancel'] = write;
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, PL = VGS.PLN, FL = PL.FL;
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function isInt(n) { return isFinite(n) && Math.floor(n) === n; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function cbmOf(l, w, t, n) { return fix((Number(l) * Number(w) * Number(t) * Number(n)) / 1e9); }
  function parseJ(j, d) { try { var v = JSON.parse(j || ''); return v === null || v === undefined ? d : v; } catch (e) { return d; } }
  function ordLive(st) { return st !== 'Cancelled'; }
  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')); }
  function audit(ctx, user, type, id, list) { VGS.audit(ctx, user, list.map(function (a) { a.module = 'Planning'; a.ref_type = type; a.ref_id = id; return a; })); }
  function specKey(order, c, l, w, t) { return [order || '', c, l, w, t].join('|'); }
  function specOf(x) { return { pad_type: x.pad_type, length_mm: x.length_mm, width_mm: x.width_mm, thickness_mm: x.thickness_mm }; }
  function specText(sp) { return sp.pad_type + ' ' + sp.length_mm + ' × ' + sp.width_mm + ' × ' + sp.thickness_mm; }
  function sameSpec(a, b) { return a.pad_type === b.pad_type && Number(a.length_mm) === Number(b.length_mm) && Number(a.width_mm) === Number(b.width_mm) && Number(a.thickness_mm) === Number(b.thickness_mm); }
  function addTo(map, k, pcs, cbm) { var m = map[k] = map[k] || { pcs: 0, cbm: 0 }; m.pcs += pcs; m.cbm = fix(m.cbm + (cbm || 0)); }

  /* ================================================================ FORMAL REPORTS (read only) ================================================================ */
  /** What the Cutting, Packing and Dispatch departments have actually recorded: per order and day, and per order and pad specification. */
  function actuals(ctx) {
    var out = { cutDay: {}, cutSpec: {}, packDay: {}, packSpec: {}, dispDay: {}, dispSpec: {}, cutOrder: {}, packOrder: {}, dispOrder: {} }, heads = {};
    T(ctx, 'Cutting_Entries').all().forEach(function (h) { if (h.status !== 'Draft') heads[h.cutting_entry_id] = h; });
    T(ctx, 'Cutting_Entry_Sizes').all().forEach(function (s) {
      var h = heads[s.cutting_entry_id]; if (!h) return; var o = h.order_id || '';
      addTo(out.cutDay, o + '|' + h.cutting_date, Number(s.pieces) || 0, Number(s.cbm) || 0); addTo(out.cutSpec, specKey(o, s.component, s.length_mm, s.width_mm, s.height_mm), Number(s.pieces) || 0, 0); addTo(out.cutOrder, o, Number(s.pieces) || 0, Number(s.cbm) || 0);
    });
    var pheads = {}, pdet = {};
    T(ctx, 'Packing_Entries').all().forEach(function (h) { if (h.status !== 'Cancelled' && h.status !== 'Draft') pheads[h.packing_entry_id] = h; });
    T(ctx, 'Packing_Entry_Details').all().forEach(function (d) {
      var h = pheads[d.packing_entry_id]; pdet[d.packing_detail_id] = d; if (!h) return; var o = h.order_id || '', n = Number(d.packed_pcs) || 0;
      addTo(out.packDay, o + '|' + h.packing_date, n, Number(d.pad_cbm) || 0); addTo(out.packSpec, specKey(o, d.component, d.length_mm, d.width_mm, d.thickness_mm), n, 0); addTo(out.packOrder, o, n, Number(d.pad_cbm) || 0);
    });
    var dh = {}; T(ctx, 'Dispatch_Entries').all().forEach(function (h) { if (h.status !== 'Cancelled') dh[h.dispatch_id] = h; });
    T(ctx, 'Packing_Dispatch_Lines').all().forEach(function (l) {
      if (l.state !== 'Active') return; var h = dh[l.dispatch_entry_id]; if (!h) return; var o = h.order_id || '', d = pdet[l.packing_detail_id], n = Number(l.dispatched_pcs) || 0;
      addTo(out.dispDay, o + '|' + l.dispatch_date, n, 0); addTo(out.dispOrder, o, n, 0); if (d) addTo(out.dispSpec, specKey(o, d.component, d.length_mm, d.width_mm, d.thickness_mm), n, 0);
    });
    return out;
  }

  /* ================================================================ HANDOVERS ================================================================ */
  function hoRows(ctx) { return T(ctx, 'Material_Handovers').all().slice().sort(function (a, b) { return cmp(b.handover_at, a.handover_at) || cmp(b.handover_id, a.handover_id); }); }
  function physStatus(h) { return h.status === 'Cancelled' ? 'Cancelled' : h.received_qty <= 0 ? 'Issued, not yet received' : h.received_qty + 1e-9 < h.qty ? 'Partially received' : 'Received'; }

  /** Formal report quantity of the handing-over department for the same order (or stock), in the unit of the handover. Returns null when the two cannot be compared. */
  function formalFor(M, act, h) {
    var o = h.order_id || '';
    if (h.from_dept === 'Resin') { if (h.unit !== 'CBM') return null; return o ? (M.act.byOrder[o] || 0) : Object.keys(M.act.stockCells).reduce(function (t, k) { return t + M.act.stockCells[k]; }, 0); }
    if (h.from_dept === 'Cutting') { if (h.unit !== 'pcs') return null; return (act.cutOrder[o] || { pcs: 0 }).pcs; }
    if (h.from_dept === 'Packing') { if (h.unit !== 'pcs') return null; return (act.packOrder[o] || { pcs: 0 }).pcs; }
    return null;
  }
  /** Adds physical status, formal-report status and the difference to every handover. A difference is information for review; no record is changed. */
  function annotate(M, act, rows) {
    var groups = {}; rows.forEach(function (h) { if (h.status === 'Cancelled') return; var k = [h.from_dept, h.order_id || ('stock:' + h.stock_ref), h.unit].join('|'); groups[k] = fix((groups[k] || 0) + h.qty); });
    return rows.map(function (h) {
      var k = [h.from_dept, h.order_id || ('stock:' + h.stock_ref), h.unit].join('|'), formal = h.status === 'Cancelled' ? null : formalFor(M, act, h), issued = groups[k] || 0, fs, diff = 0;
      if (h.status === 'Cancelled') fs = 'Cancelled';
      else if (h.from_dept === 'Finished Goods') fs = 'Stock ledger (no report)';
      else if (formal === null) fs = 'Not comparable (different unit)';
      else if (formal <= 1e-9) fs = 'Report pending';
      else if (issued <= formal + 1e-6) fs = 'Reported';
      else { fs = 'Discrepancy'; diff = fix(issued - formal); }
      return Object.assign({}, h, { physical_status: physStatus(h), formal_status: fs, formal_qty: formal === null ? null : fix(formal), group_issued_qty: issued, discrepancy_qty: diff, handover_date: String(h.handover_at || '').slice(0, 10) });
    });
  }

  /* ================================================================ THE MODEL (called by the planning module on every read) ================================================================ */
  FL.model = function (ctx, M) {
    var act = actuals(ctx), ho = hoRows(ctx), out = { act: act, ho: ho, floor: {}, bySrc: {}, byId: {}, cutConf: {}, hoRecv: {} };
    ['Cutting', 'Packing', 'Dispatch'].forEach(function (d) {
      var groups = {};
      M.allocs.forEach(function (a) { if (a.dept === d) (groups[(a.order_id || '') + '|' + a.production_date] = groups[(a.order_id || '') + '|' + a.production_date] || []).push(a); });
      Object.keys(groups).forEach(function (k) {
        var day = (d === 'Cutting' ? act.cutDay : d === 'Packing' ? act.packDay : act.dispDay)[k], left = day ? day.pcs : 0;
        groups[k].sort(function (a, b) { return cmp(a.created_at, b.created_at) || cmp(a.alloc_id, b.alloc_id); }).forEach(function (a) { var t = Math.min(a.pcs || 0, left); a._exec_pcs = t; left -= t; a._executed = a.pcs ? fix(a.planned_cbm * t / a.pcs) : 0; a._remaining = fix(a.planned_cbm - a._executed); });
      });
    });
    [['Cutting', act.cutDay], ['Packing', act.packDay], ['Dispatch', act.dispDay]].forEach(function (p) { Object.keys(p[1]).forEach(function (k) { out.floor[p[0] + '|' + k] = p[1][k].pcs; }); });
    ho.forEach(function (h) {
      if (h.status === 'Cancelled') return;
      if ((h.from_dept === 'Cutting' || h.from_dept === 'Packing') && h.unit === 'pcs') { var fk = h.from_dept + '|' + (h.order_id || '') + '|' + String(h.handover_at).slice(0, 10); out.floor[fk] = Math.max(out.floor[fk] || 0, 0) + 0; out.floor['__ho|' + fk] = (out.floor['__ho|' + fk] || 0) + h.qty; }
      if (h.source_alloc_id) out.hoRecv[h.source_alloc_id] = fix((out.hoRecv[h.source_alloc_id] || 0) + h.received_qty);
    });
    Object.keys(out.floor).forEach(function (k) { if (k.indexOf('__ho|') === 0) { var fk = k.slice(5); out.floor[fk] = Math.max(out.floor[fk] || 0, out.floor[k]); delete out.floor[k]; } });
    M.allocs.forEach(function (a) { out.byId[a.alloc_id] = a; if (a.source_ref) (out.bySrc[a.source_ref] = out.bySrc[a.source_ref] || []).push(a); });
    // confirmed cutting output per size: formal cutting entries, shared first-come first-served between the planned sizes of the same order and specification
    var pool = {}; Object.keys(act.cutSpec).forEach(function (k) { pool[k] = act.cutSpec[k].pcs; });
    M.allocs.filter(function (a) { return a.dept === 'Cutting'; }).sort(function (a, b) { return cmp(a.production_date, b.production_date) || cmp(a.created_at, b.created_at) || cmp(a.alloc_id, b.alloc_id); }).forEach(function (a) {
      (parseJ(a.spec_json, {}).sizes || []).forEach(function (z) { var k = specKey(z.target_order_id, z.pad_type, z.length_mm, z.width_mm, z.thickness_mm), t = Math.min(z.pieces, pool[k] || 0); pool[k] = (pool[k] || 0) - t; out.cutConf[a.alloc_id + ':' + z.size_id] = t; });
    });
    out.rows = annotate(M, act, ho);
    return out;
  };

  /* ================================================================ SOURCES ================================================================ */
  function committed(M, ref, exceptId, kind) {
    var t = 0; (M.fl.bySrc[ref] || []).forEach(function (a) {
      if (a.alloc_id === exceptId) return;
      if (a.dept === 'Cutting') t = fix(t + a.planned_cbm + (a.waste_cbm || 0));
      else if (kind === 'ledger') t += Math.max(0, (a.pcs || 0) - (a._exec_pcs || 0));   // what has already been packed / dispatched has left the stock ledger, so it is not counted again
      else t += (a.pcs || 0);
    });
    return t;
  }
  function recvOf(M, ref) { return M.fl.hoRecv[ref] || 0; }
  function orderLinesOf(M, oid) { var r = M.O.byId[oid]; return r ? r.lines.map(function (l) { return { pad_type: l.pad_type, length_mm: l.length_mm, width_mm: l.width_mm, thickness_mm: l.thickness_mm, ordered_pcs: l.ordered_pcs, model_name: l.model_name }; }) : []; }
  function poolSpec(info) { return { pad_type: info.pad_type, length_mm: info.length_mm, width_mm: info.width_mm, thickness_mm: info.thickness_mm }; }

  /** The eligible sources of one department's plan. opt: {order_id (only sources usable for that order), except (alloc id being edited: its own take is not counted)}. */
  FL.sources = function (M, dept, opt) {
    opt = opt || {}; var out = [], oid = opt.order_id || '', except = opt.except || '', ord = oid ? M.O.byId[oid] : null;
    function compatPool(info) {
      if (!ord) return true; var party = ord.party_key; if (info.party_key !== '__general' && info.party_key !== party) return false;
      return ord.lines.some(function (l) { return sameSpec(specOf(l), poolSpec(info)); });
    }
    if (dept === 'Cutting') {
      M.allocs.filter(function (a) { return a.dept === 'Resin'; }).forEach(function (a) {
        if (oid && a.order_id && a.order_id !== oid) return;
        var ref = a.alloc_id, com = committed(M, ref, except), exp = a.planned_cbm, conf = Math.min(exp, Math.max(a._executed || 0, recvOf(M, ref)));
        out.push({ dept: 'Cutting', source_type: 'Resin allocation', source_ref: ref, label: 'Resin ' + ref + ' · ' + (a.order_id ? a.customer_name + ' · ' + a.order_id : 'Stock production') + ' · ' + a.production_date + ' ' + a.shift + ' L' + a.line_no, order_id: a.order_id, customer_name: a.customer_name, resin_type: a.resin_type || '', flute: a.flute || '',
          unit: 'CBM', expected: exp, committed: com, available: Math.max(0, fix(exp - com)), confirmed: fix(conf), confirmed_basis: conf > 0 ? (recvOf(M, ref) > (a._executed || 0) ? 'received handover' : 'formal Resin report') : 'not yet produced', date: a.production_date, shift: a.shift, line_no: a.line_no, order_lines: orderLinesOf(M, a.order_id) });
      });
    } else if (dept === 'Packing') {
      Object.keys(M.poolInfo).forEach(function (k) {
        var info = M.poolInfo[k], np = M.np[k] || 0; if (np <= 0 || !compatPool(info)) return;
        var ref = 'FG:' + k, res = (M.reservedS[k + '|Unpacked'] || 0) + (M.unver[k] || 0); if (oid) M.fga.forEach(function (a) { var q = (M.fgS[a.fga_id] || {}).state; if (a.order_id === oid && a.pool_key === k && (q === 'Unpacked' || !q)) res -= a.pcs; });
        var com = committed(M, ref, except, 'ledger');
        out.push({ dept: 'Packing', source_type: 'Unpacked FG', source_ref: ref, label: 'Unpacked stock · ' + info.party_name + ' · ' + specText(poolSpec(info)), order_id: '', customer_name: info.party_name, party_key: info.party_key, resin_type: info.resin, flute: info.flute, spec: poolSpec(info), unit: 'pcs', expected: np, reserved_other: Math.max(0, res), committed: com,
          available: Math.max(0, np - Math.max(0, res) - com), confirmed: np, confirmed_basis: 'Finished Goods stock ledger' });
      });
      M.allocs.filter(function (a) { return a.dept === 'Cutting'; }).forEach(function (a) {
        (parseJ(a.spec_json, {}).sizes || []).forEach(function (z) {
          var to = z.target_order_id || ''; if (oid ? to !== oid : false) return; var ref = 'CUT:' + a.alloc_id + ':' + z.size_id, com = committed(M, ref, except), conf = Math.min(z.pieces, Math.max(M.fl.cutConf[a.alloc_id + ':' + z.size_id] || 0, recvOf(M, ref)));
          out.push({ dept: 'Packing', source_type: 'Cutting output', source_ref: ref, label: 'Cutting ' + a.alloc_id + ' · ' + (to ? a.customer_name : 'General stock') + ' · ' + specText(z) + ' · ' + a.production_date, order_id: to, customer_name: to ? (M.O.byId[to] ? M.O.byId[to].o.customer_name : a.customer_name) : 'Stock', spec: specOf(z), resin_type: a.resin_type || '', flute: a.flute || '', unit: 'pcs',
            expected: z.pieces, committed: com, available: Math.max(0, z.pieces - com), confirmed: conf, confirmed_basis: conf > 0 ? 'formal Cutting report / received handover' : 'planned, not yet cut', date: a.production_date });
        });
      });
    } else if (dept === 'Dispatch') {
      Object.keys(M.poolInfo).forEach(function (k) {
        var info = M.poolInfo[k], pa = M.pa[k] || 0; if (pa <= 0 || !compatPool(info)) return;
        var ref = 'FGP:' + k, res = (M.reservedS[k + '|Packed'] || 0) + (M.unver[k] || 0); if (oid) M.fga.forEach(function (a) { var q = (M.fgS[a.fga_id] || {}).state; if (a.order_id === oid && a.pool_key === k && (q === 'Packed' || !q)) res -= a.pcs; });
        var com = committed(M, ref, except, 'ledger');
        out.push({ dept: 'Dispatch', source_type: 'Packed FG', source_ref: ref, label: 'Packed stock · ' + info.party_name + ' · ' + specText(poolSpec(info)), order_id: '', customer_name: info.party_name, party_key: info.party_key, resin_type: info.resin, flute: info.flute, spec: poolSpec(info), unit: 'pcs', expected: pa, reserved_other: Math.max(0, res), committed: com,
          available: Math.max(0, pa - Math.max(0, res) - com), confirmed: pa, confirmed_basis: 'Finished Goods stock ledger' });
      });
      M.allocs.filter(function (a) { return a.dept === 'Packing'; }).forEach(function (a) {
        if (oid ? a.order_id !== oid : false) return; var ref = 'PCK:' + a.alloc_id, com = committed(M, ref, except), conf = Math.min(a.pcs || 0, Math.max(a._exec_pcs || 0, recvOf(M, ref))), sp = parseJ(a.spec_json, {});
        out.push({ dept: 'Dispatch', source_type: 'Packing output', source_ref: ref, label: 'Packing ' + a.alloc_id + ' · ' + (a.order_id ? a.customer_name : 'Stock') + ' · ' + (sp.pad_type ? specText(sp) : '') + ' · ' + a.production_date, order_id: a.order_id, customer_name: a.customer_name, spec: sp, resin_type: a.resin_type || '', flute: a.flute || '', unit: 'pcs',
          expected: a.pcs || 0, committed: com, available: Math.max(0, (a.pcs || 0) - com), confirmed: conf, confirmed_basis: conf > 0 ? 'formal Packing report / received handover' : 'planned, not yet packed', date: a.production_date });
      });
    }
    out.sort(function (a, b) { return cmp(a.date || '9999', b.date || '9999') || cmp(a.label, b.label); });
    return out;
  };

  /** Flags on one allocation: its source was cancelled or reduced, or the stock it relies on is no longer there. */
  FL.viewExtra = function (M, a) {
    var d = a.dept || 'Resin', r = { source_status: 'OK', source_note: '', exec_basis: '' }; if (d === 'Resin' || !M.fl) return r;
    var ref = a.source_ref, src = null;
    if (d === 'Cutting') { src = M.fl.byId[ref]; if (!src || src.dept !== 'Resin') { r.source_status = 'Source cancelled'; r.source_note = 'The Resin allocation this was cut from has been cancelled or removed.'; }
      else { var com = committed(M, ref, ''); if (com > src.planned_cbm + 1e-6) { r.source_status = 'Source reduced'; r.source_note = 'The Resin allocation now plans ' + src.planned_cbm + ' CBM but ' + com + ' CBM (incl. waste) is planned to be cut from it.'; } } }
    else if (ref.indexOf('CUT:') === 0 || ref.indexOf('PCK:') === 0) {
      var parts = ref.slice(4).split(':'), up = M.fl.byId[parts[0]], have = 0;
      if (!up) { r.source_status = 'Source cancelled'; r.source_note = 'The ' + (ref.indexOf('CUT:') === 0 ? 'Cutting' : 'Packing') + ' allocation this relies on has been cancelled or removed.'; }
      else {
        if (ref.indexOf('CUT:') === 0) { var z = (parseJ(up.spec_json, {}).sizes || []).filter(function (x) { return x.size_id === parts[1]; })[0]; have = z ? z.pieces : 0; } else have = up.pcs || 0;
        var c2 = committed(M, ref, '');
        if (!have) { r.source_status = 'Source cancelled'; r.source_note = 'That size is no longer planned.'; } else if (c2 > have) { r.source_status = 'Source reduced'; r.source_note = 'The upstream plan now has ' + have + ' pcs but ' + c2 + ' pcs are planned from it.'; }
      }
    } else if (ref.indexOf('FG:') === 0 || ref.indexOf('FGP:') === 0) {
      var key = ref.slice(ref.indexOf(':') + 1), isP = ref.indexOf('FGP:') === 0, have2 = (isP ? M.pa[key] : M.np[key]) || 0, c3 = committed(M, ref, '', 'ledger');
      if (c3 > have2) { r.source_status = 'Stock short'; r.source_note = 'Only ' + have2 + ' ' + (isP ? 'packed' : 'unpacked') + ' pcs are in stock but ' + c3 + ' pcs are planned from it.'; }
    }
    return r;
  };
  FL.shortfalls = function (M) { var n = { Cutting: 0, Packing: 0, Dispatch: 0 }; M.allocs.forEach(function (a) { if (n[a.dept] !== undefined && FL.viewExtra(M, a).source_status !== 'OK') n[a.dept] += 1; }); return n; };

  /* ================================================================ FIELDS OF A CUTTING / PACKING / DISPATCH ALLOCATION ================================================================ */
  function findSource(M, dept, ref, oid, except) { return FL.sources(M, dept, { order_id: oid, except: except }).filter(function (x) { return x.source_ref === ref; })[0] || null; }
  function er(errs, path, msg) { errs.push({ path: path, message: msg }); }

  FL.fields = function (s, dept, op, cur, errs, pth) {
    var M = s.M, ref = op.source_ref !== undefined ? S(op.source_ref, 80) : (cur ? cur.source_ref : ''), except = cur ? cur.alloc_id : '', f;
    if (dept === 'Cutting') {
      var src = ref ? findSource(M, 'Cutting', ref, '', except) : null;
      if (!ref) er(errs, pth + 'source_ref', 'Choose the Resin allocation to cut from.'); else if (!src) er(errs, pth + 'source_ref', 'That Resin allocation is not in the plan (it may have been cancelled). Choose another source.');
      var rawSizes = op.sizes !== undefined ? op.sizes : (cur ? parseJ(cur.spec_json, {}).sizes : []), sizes = [], total = 0, pcsT = 0, maxId = 0;
      if (!Array.isArray(rawSizes) || !rawSizes.length) er(errs, pth + 'sizes', 'Add at least one pad size to cut.');
      else {
        var oldIds = cur ? (parseJ(cur.spec_json, {}).sizes || []) : []; oldIds.forEach(function (z) { var n = Number(String(z.size_id).replace(/\D/g, '')) || 0; if (n > maxId) maxId = n; }); rawSizes.forEach(function (z) { var n = Number(String(z.size_id || '').replace(/\D/g, '')) || 0; if (n > maxId) maxId = n; });
        rawSizes.forEach(function (z, i) {
          var p0 = pth + 'sizes[' + i + '].', type = S(z.pad_type, 10), l = num(z.length_mm), w = num(z.width_mm), t = num(z.thickness_mm), n = num(z.pieces), bad = false;
          if (['Back', 'Side', 'Other'].indexOf(type) < 0) { er(errs, p0 + 'pad_type', 'Choose Back, Side or Other.'); bad = true; }
          [['length_mm', l, 'length'], ['width_mm', w, 'width'], ['thickness_mm', t, 'thickness']].forEach(function (x) { if (!(x[1] > 0) || x[1] > 10000) { er(errs, p0 + x[0], 'Enter the ' + x[2] + ' in mm.'); bad = true; } });
          if (!isInt(n) || n < 1 || n > 1000000) { er(errs, p0 + 'pieces', 'Enter whole pieces (at least 1).'); bad = true; }
          if (bad) return;
          var tgt = z.target_order_id !== undefined ? S(z.target_order_id, 40) : (src ? src.order_id : ''), differs = false, note = '';
          if (tgt) {
            var tr = M.O.byId[tgt]; if (!tr) { er(errs, p0 + 'target_order_id', 'This Sales Order was not found.'); return; } if (!ordLive(tr.o.status)) { er(errs, p0 + 'target_order_id', 'This Sales Order is cancelled.'); return; }
            differs = !tr.lines.some(function (ol) { return sameSpec(specOf(ol), { pad_type: type, length_mm: l, width_mm: w, thickness_mm: t }); });
            if (differs) { note = 'Differs from every pad line of ' + tgt; if (!(z.ack_diff === true || z.ack_diff === 'true')) er(errs, p0 + 'ack_diff', 'This size is not on Sales Order ' + tgt + '. Allocate it to General stock, or tick "Confirm" to cut it for this order anyway. The Sales Order itself is not changed.'); }
          }
          var cbm = cbmOf(l, w, t, n); total = fix(total + cbm); pcsT += n;
          sizes.push({ size_id: S(z.size_id, 10) || 'S' + (++maxId), pad_type: type, length_mm: l, width_mm: w, thickness_mm: t, pieces: n, cbm: cbm, target_order_id: tgt, differs: differs, ack_diff: differs && (z.ack_diff === true || z.ack_diff === 'true'), note: note });
        });
      }
      var waste = op.waste_cbm !== undefined ? (S(op.waste_cbm, 20) === '' ? 0 : num(op.waste_cbm)) : (cur ? (cur.waste_cbm || 0) : 0);
      if (!(waste >= 0) || waste > 100000) er(errs, pth + 'waste_cbm', 'Enter the expected cutting waste in CBM (0 or more).');
      if (src && !errs.length && total + waste > src.available + 1e-9) er(errs, pth + 'sizes', 'These sizes need ' + fix(total + waste) + ' CBM (' + total + ' CBM of pads + ' + fix(waste) + ' CBM waste) but only ' + src.available + ' CBM of this Resin allocation is still available to plan (' + src.expected + ' CBM planned, ' + src.committed + ' CBM already taken by other cutting plans).');
      if (errs.length) return null;
      var sr = src.order_id ? M.O.byId[src.order_id] : null;
      return { order_id: src.order_id, customer_name: src.order_id ? src.customer_name : 'Stock', planned_cbm: fix(total), pcs: pcsT, spec_json: JSON.stringify({ sizes: sizes }), source_type: 'Resin allocation', source_ref: ref, source_label: src.label, resin_type: src.resin_type, flute: src.flute, waste_cbm: fix(waste), vehicle: '',
        priority: op.priority !== undefined ? S(op.priority, 20) : (cur ? cur.priority : (sr ? sr.o.priority : '')) };
    }
    // Packing and Dispatch
    var oid = op.order_id !== undefined ? S(op.order_id, 40) : (cur ? cur.order_id : ''), r = oid ? M.O.byId[oid] : null, pcs = op.pcs !== undefined ? num(op.pcs) : (cur ? cur.pcs : NaN), srcP = null;
    if (oid && !r) er(errs, pth + 'order_id', 'This Sales Order was not found.'); else if (r && !ordLive(r.o.status)) er(errs, pth + 'order_id', 'This Sales Order is cancelled. Nothing can be planned for it.');
    if (dept === 'Dispatch' && !oid) er(errs, pth + 'order_id', 'Choose the Sales Order to dispatch against.');
    if (!ref) er(errs, pth + 'source_ref', dept === 'Packing' ? 'Choose where the pieces come from: unpacked stock or a Cutting plan.' : 'Choose where the pieces come from: packed stock or a Packing plan.');
    else { srcP = findSource(M, dept, ref, oid, except); if (!srcP) er(errs, pth + 'source_ref', 'This source is not available' + (oid ? ' for this order (the pad specification or customer does not match)' : '') + '. Choose another source.'); }
    if (!isInt(pcs) || pcs < 1 || pcs > 10000000) er(errs, pth + 'pcs', 'Enter the planned pieces (a whole number, at least 1).');
    if (srcP && isInt(pcs) && pcs >= 1) {
      if (srcP.source_type === 'Cutting output' || srcP.source_type === 'Packing output') { if ((srcP.order_id || '') !== oid) er(errs, pth + 'source_ref', 'This plan is for ' + (srcP.order_id || 'general stock') + ', not for ' + (oid || 'general stock') + '.'); }
      if (pcs > srcP.available) er(errs, pth + 'pcs', 'Only ' + srcP.available + ' pcs are available to plan from this source (' + srcP.expected + ' ' + (srcP.source_type.indexOf('FG') >= 0 ? 'in stock' : 'planned') + (srcP.reserved_other ? ', ' + srcP.reserved_other + ' reserved for other orders' : '') + ', ' + srcP.committed + ' already planned elsewhere).');
    }
    if (errs.length || !srcP) return null;
    var sp = srcP.spec, cbm = cbmOf(sp.length_mm, sp.width_mm, sp.thickness_mm, pcs);
    return { order_id: oid, customer_name: oid ? r.o.customer_name : 'Stock', planned_cbm: cbm, pcs: pcs, spec_json: JSON.stringify(Object.assign({}, sp, { model_name: oid && r ? ((r.lines.filter(function (l) { return sameSpec(specOf(l), sp); })[0] || {}).model_name || '') : '' })), source_type: srcP.source_type, source_ref: ref, source_label: srcP.label, resin_type: srcP.resin_type || '', flute: srcP.flute || '', waste_cbm: 0,
      vehicle: dept === 'Dispatch' ? (op.vehicle !== undefined ? S(op.vehicle, 120) : (cur ? cur.vehicle : '')) : '', priority: op.priority !== undefined ? S(op.priority, 20) : (cur ? cur.priority : (r ? r.o.priority : '')) };
  };

  /* ================================================================ ACTIONS ================================================================ */
  function revIns(ctx, user, change, summary, reason, o) {
    T(ctx, 'Planning_Revisions').insert([Object.assign({ revision_id: X.id(ctx, 'PRV', 'PRV', true), ref_type: 'Handover', plan_id: '', plan_version: 0, request_ref: '', order_id: '', alloc_id: '', change_type: change, orig_date: '', new_date: '', orig_shift: '', new_shift: '', orig_line: '', new_line: '', orig_cbm: 0, new_cbm: 0,
      summary: summary, reason: reason || '', modified_by: user.name, modified_by_id: user.user_id, modified_at: ctx.now() }, o || {})]);
  }
  function pairOk(a, b) { return PL.HO_PAIRS.some(function (p) { return p[0] === a && p[1] === b; }); }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg0) {
    var reg = function (name, flag, fn) { return reg0(name, flag, function (ctx, user, p) { VGS.PLN.ensure(ctx); return fn(ctx, user, p); }); };
    reg('plan.sources', false, function (ctx, user, p) {
      var dept = S(p.dept, 12); if (['Cutting', 'Packing', 'Dispatch'].indexOf(dept) < 0) throw VGS.Err('VALIDATION', 'Sources exist for Cutting, Packing and Dispatch.');
      var M = PL._e.build(ctx, user); return { dept: dept, sources: FL.sources(M, dept, { order_id: S(p.order_id, 40), except: S(p.except, 40) }) };
    });

    reg('plan.ho.list', false, function (ctx, user, p) {
      var M = PL._e.build(ctx, user), rows = M.fl.rows.slice(), dept = S(p.dept, 20), st = S(p.status, 40), oid = S(p.order_id, 40), q = VGS.util.key(S(p.q, 60));
      rows = rows.filter(function (h) { return (!dept || h.from_dept === dept || h.to_dept === dept) && (!st || h.physical_status === st || h.formal_status === st) && (!oid || h.order_id === oid) && (!q || VGS.util.key([h.handover_id, h.order_id, h.customer_name, h.spec_text, h.material_ref, h.stock_ref].join(' ')).indexOf(q) >= 0); });
      var seen = {}, disc = []; M.fl.rows.forEach(function (h) { if (h.formal_status === 'Discrepancy') { var k = [h.from_dept, h.order_id || h.stock_ref, h.unit].join('|'); if (!seen[k]) { seen[k] = 1; disc.push({ from_dept: h.from_dept, to_dept: h.to_dept, order_id: h.order_id, customer_name: h.customer_name, stock_ref: h.stock_ref, unit: h.unit, handed_over: h.group_issued_qty, reported: h.formal_qty, difference: h.discrepancy_qty }); } } });
      var open = M.fl.rows.filter(function (h) { return h.status !== 'Cancelled' && h.status !== 'Received'; }).length;
      return { rows: rows, discrepancies: disc, pairs: PL.HO_PAIRS, units: PL.HO_UNITS, open_count: open, today: M.today };
    });

    reg('plan.ho.save', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var M = PL._e.build(ctx, user), errs = [], e = function (path, msg) { er(errs, path, msg); }, t = T(ctx, 'Material_Handovers'), now = ctx.now(), rid = S(p.client_rid, 80);
        if (rid) { var dup = t.all().filter(function (h) { return h.client_rid === rid; })[0]; if (dup) return { handover_id: dup.handover_id, replay: true }; }
        var from = S(p.from_dept, 20), to = S(p.to_dept, 20), oid = S(p.order_id, 40), r = oid ? M.O.byId[oid] : null, unit = S(p.unit, 10) || (from === 'Resin' ? 'CBM' : 'pcs'), qty = num(p.qty), at = S(p.handover_at, 30) || now;
        if (!pairOk(from, to)) e('to_dept', 'Material moves Resin → Cutting → Packing → Dispatch, or from Finished Goods to Packing or Dispatch. Choose a valid pair.');
        if (oid && !r) e('order_id', 'This Sales Order was not found.'); if (!oid && S(p.stock_ref, 80).length < 3) e('stock_ref', 'Enter the Sales Order, or a stock reference (for example "General stock, 1000×1000×100").');
        if (S(p.spec_text, 200).length < 3) e('spec_text', 'Enter the exact specification (type, dimensions, resin / flute) of the material.');
        if (PL.HO_UNITS.indexOf(unit) < 0) e('unit', 'Choose the unit.'); if (!(qty > 0) || qty > 10000000) e('qty', 'Enter the quantity handed over (more than 0).'); else if ((unit === 'pcs' || unit === 'blocks' || unit === 'cartons') && !isInt(qty)) e('qty', 'Enter whole numbers for ' + unit + '.');
        if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/.test(at) || isNaN(Date.parse(at.slice(0, 10) + 'T00:00:00Z'))) e('handover_at', 'Enter the date and time of the handover.'); else if (at.slice(0, 10) > now.slice(0, 10)) e('handover_at', 'The handover cannot be in the future.');
        if (S(p.issued_by, 80).length < 2) e('issued_by', 'Enter who issued the material.');
        var sa = S(p.source_alloc_id, 80); if (sa && !M.fl.byId[sa.split(':')[0]] && sa.indexOf('FG') !== 0) e('source_alloc_id', 'That planned allocation was not found.');
        if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
        var id = X.id(ctx, 'HND', 'HND', true), at2 = at.length === 10 ? at + 'T00:00:00' : at.replace(' ', 'T');
        t.insert([{ handover_id: id, from_dept: from, to_dept: to, order_id: oid, customer_name: r ? r.o.customer_name : 'Stock', stock_ref: S(p.stock_ref, 80), source_alloc_id: sa, material_ref: S(p.material_ref, 120), spec_text: S(p.spec_text, 200), spec_json: p.spec ? JSON.stringify(p.spec) : '', qty: fix(qty), unit: unit, received_qty: 0, handover_at: at2,
          issued_by: S(p.issued_by, 80), received_by: '', receipt_at: '', receipt_note: '', status: 'Issued', cancel_reason: '', remarks: S(p.remarks, 300), version: 1, client_rid: rid, created_at: now, created_by: user.name, created_by_id: user.user_id, updated_at: now, updated_by: user.name }]);
        revIns(ctx, user, 'Handover issued', from + ' → ' + to + ': ' + fix(qty) + ' ' + unit + ' of ' + S(p.spec_text, 80) + (oid ? ' for ' + oid : ''), '', { order_id: oid, alloc_id: id, new_cbm: unit === 'CBM' ? fix(qty) : 0 });
        audit(ctx, user, 'Handover', id, [{ action: 'HANDOVER_ISSUE', field: from + ' → ' + to, from: '', to: fix(qty) + ' ' + unit, reason: '' }]);
        return { handover_id: id };
      });
    });

    reg('plan.ho.receive', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var t = T(ctx, 'Material_Handovers'), id = S(p.handover_id, 40), h = t.all().filter(function (x) { return x.handover_id === id; })[0], errs = [], now = ctx.now();
        if (!h) throw VGS.Err('NOT_FOUND', 'This handover was not found.'); if (h.status === 'Cancelled') throw VGS.Err('CONFLICT', 'This handover was cancelled.');
        if (p.expected_version !== undefined && p.expected_version !== null && Number(p.expected_version) !== h.version) throw VGS.Err('CONFLICT', 'This handover was changed by someone else. Reload and try again.');
        var q = num(p.received_qty), left = fix(h.qty - h.received_qty);
        if (!(q > 0)) er(errs, 'received_qty', 'Enter the quantity received (more than 0).'); else if (q > left + 1e-9) er(errs, 'received_qty', 'Only ' + left + ' ' + h.unit + ' is still to be received.'); else if ((h.unit === 'pcs' || h.unit === 'blocks' || h.unit === 'cartons') && !isInt(q)) er(errs, 'received_qty', 'Enter whole numbers.');
        if (S(p.received_by, 80).length < 2) er(errs, 'received_by', 'Enter who received the material.');
        if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
        var total = fix(h.received_qty + q), status = total + 1e-9 >= h.qty ? 'Received' : 'Partially Received';
        t.save('handover_id', Object.assign({}, h, { received_qty: total, status: status, received_by: S(p.received_by, 80), receipt_at: now, receipt_note: S(p.receipt_note, 300) || h.receipt_note, version: h.version + 1, updated_at: now, updated_by: user.name }));
        revIns(ctx, user, 'Handover received', h.to_dept + ' received ' + fix(q) + ' ' + h.unit + ' (' + total + ' of ' + h.qty + ') from ' + h.from_dept, S(p.receipt_note, 300), { order_id: h.order_id, alloc_id: id });
        audit(ctx, user, 'Handover', id, [{ action: 'HANDOVER_RECEIVE', field: 'Received', from: String(h.received_qty), to: String(total), reason: S(p.receipt_note, 300) }]);
        return { handover_id: id, status: status, received_qty: total };
      });
    });

    reg('plan.ho.cancel', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var t = T(ctx, 'Material_Handovers'), id = S(p.handover_id, 40), h = t.all().filter(function (x) { return x.handover_id === id; })[0], reason = S(p.reason, 300);
        if (!h) throw VGS.Err('NOT_FOUND', 'This handover was not found.'); if (h.status === 'Cancelled') throw VGS.Err('CONFLICT', 'This handover is already cancelled.');
        if (h.received_qty > 0) throw VGS.Err('CONFLICT', 'Part of this handover has been received, so it cannot be cancelled. Record a new handover in the other direction for any material that went back.');
        if (p.expected_version !== undefined && p.expected_version !== null && Number(p.expected_version) !== h.version) throw VGS.Err('CONFLICT', 'This handover was changed by someone else. Reload and try again.');
        if (reason.length < 3) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', [{ path: 'reason', message: 'Enter the reason for cancelling (at least 3 characters).' }]);
        t.save('handover_id', Object.assign({}, h, { status: 'Cancelled', cancel_reason: reason, version: h.version + 1, updated_at: ctx.now(), updated_by: user.name }));
        revIns(ctx, user, 'Handover cancelled', h.from_dept + ' → ' + h.to_dept + ' handover cancelled', reason, { order_id: h.order_id, alloc_id: id });
        audit(ctx, user, 'Handover', id, [{ action: 'HANDOVER_CANCEL', field: 'Status', from: h.status, to: 'Cancelled', reason: reason }]);
        return { handover_id: id };
      });
    });
  });
})();
