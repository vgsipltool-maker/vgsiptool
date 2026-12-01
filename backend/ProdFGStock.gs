/**
 * VGSIPL Manufacturing ERP: Finished Goods Department, part 2.
 * Stock Report (historical, ledger replay) · Stock Adjustments & Transfers · Blind Stock Verification · Stock Ageing & Dead Stock.
 *
 * Every figure here comes from the same Finished Goods ledger as the Master Stock Register (ProdFinishedGoods.gs): cutting adds Non-Packed stock, packing converts it to Packed
 * without changing the total, a confirmed dispatch removes Packed stock, a transfer moves stock between locations, an APPROVED correction changes it, and a verification never does.
 * Nothing is stored as a balance: positions are rebuilt by replaying events up to a moment (world(ctx, {asOf})), so any past date can be reproduced.
 * All rules (twice-weekly verification, the 72-hour gap, snapshots, locking, approval, no negative stock) are enforced here, never in the browser.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};
VGS.FG = VGS.FG || {};
VGS.FGS = VGS.FGS || {};

VGS.FGS.SCHEMA = {
  /** Small key/value settings of this module (the date weekly verification tracking starts from). */
  FG_Config: ['key', 'cfg_value', 'updated_by', 'updated_at'],
  /** One row per physical verification (a count session). Completed rows are locked and never changed. */
  FG_Verifications: ['verification_id', 'status', 'week_start', 'week_label', 'started_at', 'started_by', 'started_by_id', 'completed_at', 'completed_by', 'completed_by_id', 'locked', 'submit_request_id',
    'lines_total', 'lines_matched', 'lines_short', 'lines_excess', 'lines_unlisted', 'shortage_pcs', 'excess_pcs', 'diff_pcs', 'diff_cbm', 'abandoned_note', 'version'],
  /** One row per counted line (stock line x location x Packed/Non-Packed) and per unlisted entry. snapshot_pcs is the ERP quantity at the start; it is never shown to the person counting. */
  FG_Verification_Lines: ['line_id', 'verification_id', 'vline_seq', 'kind', 'stock_id', 'party_key', 'party_name', 'model_name', 'component', 'length_mm', 'width_mm', 'thickness_mm', 'distributor', 'flute', 'bucket', 'location_id', 'location_name',
    'snapshot_pcs', 'counted', 'actual_pcs', 'erp_pcs', 'move_after', 'diff_pcs', 'diff_cbm', 'result', 'possible_match', 'created_by', 'created_at', 'updated_at']
};
VGS.FGS.NUMERIC = { lines_total: 1, lines_matched: 1, lines_short: 1, lines_excess: 1, lines_unlisted: 1, shortage_pcs: 1, excess_pcs: 1, diff_pcs: 1, diff_cbm: 1, vline_seq: 1, snapshot_pcs: 1, actual_pcs: 1, erp_pcs: 1, move_after: 1 };
VGS.FGS.ADJ_TYPES = ['Location Transfer', 'Stock Correction (+)', 'Stock Correction (−)', 'Damaged Stock / Write-Off'];
VGS.FGS.WEEK_REQUIRED = 2;          // verifications per Monday-Sunday week
VGS.FGS.GAP_HOURS = 72;             // minimum gap between the two completed verifications of a week
VGS.FGS.STALE_HOURS = 12;           // an unfinished count older than this is closed as Abandoned when the next one starts

(function () {
  function install() {
    if (VGS._fgsInstalled) return; VGS._fgsInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer';
    for (k in VGS.FGS.SCHEMA) VGS.SCHEMA[k] = VGS.FGS.SCHEMA[k];
    for (k in VGS.FGS.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = {
      'fgr.report': [A, ST, P, V],
      'fga.meta': [A, ST, P, V], 'fga.register': [A, ST, P, V], 'fga.save': [A, ST, P], 'fga.decide': [A], 'fga.reverse': [A, ST, P],
      'fgv.status': [A, ST, P], 'fgv.start': [A, ST], 'fgv.sheet': [A, ST], 'fgv.save': [A, ST], 'fgv.add_unlisted': [A, ST], 'fgv.remove_unlisted': [A, ST], 'fgv.submit': [A, ST],
      'fgv.review': [A, P], 'fgv.history': [A, P], 'fgv.config': [A],
      'fgg.ageing': [A, ST, P, V], 'fgg.batch': [A, ST, P, V]
    };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, F = VGS.FG, G = VGS.FGS;
  function E() { return F._e; }                                   // finished-goods internals, read lazily: files may load in any order
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function isInt(n) { return isFinite(n) && Math.floor(n) === n; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function audit(ctx, user, type, id, list) { E().audit(ctx, user, type, id, list); }
  var NONE = '__none', GEN = '__general';

  /* ---------------------------------------------------------------- dates (all calendar dates are IST, written yyyy-mm-dd) ---------------------------------------------------------------- */
  function addDays(d, n) { var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function dow(d) { return (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; }          // Monday = 0
  function weekStart(d) { return addDays(d, -dow(d)); }
  function monthEnd(m) { return new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  function ms(iso) { return Date.parse(iso); }
  function plusHours(iso, h) { var t = new Date(ms(iso) + h * 3600000 + 330 * 60000); return t.toISOString().slice(0, 19) + '+05:30'; }   // shifts the instant, prints it in IST
  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s; }
  function dayOf(iso) { return String(iso || '').slice(0, 10); }

  /* ================================================================ STOCK REPORT ================================================================ */
  /**
   * Opening and closing are two replays of the ledger (as at the end of the day before the period, and at the end of its last day); the movements in between are read from the events themselves.
   * Closing = Opening + FG Inward + Packing conversion - Dispatched + Returns + Net adjustments + Net transfers, by construction, and each row carries the check.
   */
  function ledger(ctx, start, endEff) {
    var e = E(), openT = addDays(start, -1) + 'T23:59:59+05:30', closeT = endEff + 'T23:59:59+05:30';
    var wO = e.world(ctx, { asOf: openT }), wC = e.world(ctx, { asOf: closeT }), acc = {};
    function A(sid, loc) { var k = sid + '@' + loc; return acc[k] || (acc[k] = { stock_id: sid, loc: loc, o_np: 0, o_pk: 0, c_np: 0, c_pk: 0, inw: 0, po: 0, pi: 0, dsp: 0, ret: 0, a_np: 0, a_pk: 0, t_np: 0, t_pk: 0 }); }
    e.buildRows(wO).forEach(function (r) { var a = A(r.stock_id, r.location_id); a.o_np += r.nonpacked_pcs; a.o_pk += r.packed_pcs; });
    e.buildRows(wC).forEach(function (r) { var a = A(r.stock_id, r.location_id); a.c_np += r.nonpacked_pcs; a.c_pk += r.packed_pcs; });
    function sum(list, f) { (list || []).forEach(function (x) { f(A, x[0], x[1]); }); }
    Object.keys(wC.idents).forEach(function (id) {
      var it = wC.idents[id];
      it.ev.forEach(function (ev) {
        if (ev.t <= openT || ev.t > closeT || !ev.fromP) return;
        var sid = it.stock_id, k = ev.kind;
        function add(list, field, sign) { (list || []).forEach(function (x) { A(sid, x[0])[field] += sign * x[1]; }); }
        if (k === 'in') add(ev.toP, 'inw', 1);
        else if (k === 'pack') { add(ev.fromP, 'po', 1); add(ev.toP, 'pi', 1); }
        else if (k === 'out') add(ev.fromP, 'dsp', 1);
        else if (k === 'ret') add(ev.toP, 'ret', 1);
        else if (k === 'mv') { var f = ev.m.bucket === 'Non-Packed' ? 't_np' : 't_pk'; add(ev.fromP, f, -1); add(ev.toP, f, 1); }
        else if (k === 'adj') { var g = ev.a.bucket === 'Non-Packed' ? 'a_np' : 'a_pk'; add(ev.fromP, g, -1); add(ev.toP, g, 1); }
      });
    });
    return { wO: wO, wC: wC, acc: acc, openT: openT, closeT: closeT };
  }

  function reportPeriod(p, today, errs) {
    var mode = S(p.mode, 10) || 'weekly', start = '', end = '', label = '', e = function (path, msg) { X.err(errs, path, msg); };
    if (['daily', 'weekly', 'monthly', 'custom'].indexOf(mode) < 0) { e('mode', 'Choose Daily, Weekly, Monthly or Custom Date Range.'); return null; }
    if (mode === 'daily') { var dd = S(p.date, 10) || today; if (!isDate(dd)) { e('date', 'Choose a valid date.'); return null; } start = dd; end = dd; label = 'Day ' + dd; }
    else if (mode === 'weekly') { var d = S(p.date, 10) || today; if (!isDate(d)) { e('date', 'Choose a valid date.'); return null; } start = weekStart(d); end = addDays(start, 6); label = 'Week ' + start + ' to ' + end; }
    else if (mode === 'monthly') { var m = S(p.month, 7) || today.slice(0, 7); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) { e('month', 'Choose a valid month.'); return null; } start = m + '-01'; end = monthEnd(m); label = 'Month ' + m; }
    else {
      start = S(p.start, 10); end = S(p.end, 10);
      if (!isDate(start)) e('start', 'Enter the From date.'); if (!isDate(end)) e('end', 'Enter the To date.'); if (errs.length) return null;
      if (start > end) { e('start', 'The From date cannot be later than the To date.'); return null; }
      if (end > today) { e('end', 'The To date cannot be in the future.'); return null; }
      label = start + ' to ' + end;
    }
    if (start > today) { e(mode === 'monthly' ? 'month' : mode === 'weekly' ? 'date' : 'start', 'This period has not started yet.'); return null; }
    return { mode: mode, start: start, end: end, end_effective: end > today ? today : end, label: label, partial: end > today };
  }

  function register(reg) {
    reg('fgr.report', false, function (ctx, user, p) {
      var e = E(), errs = [], today = X.today(ctx), per = reportPeriod(p, today, errs);
      var f = { party: S(p.party, 160), model: S(p.model, 120), type: S(p.type, 20), status: S(p.status, 20) || 'All', location: S(p.location, 60), q: S(p.q, 80) };
      if (['All', 'Packed', 'Non-Packed'].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose All, Packed or Non-Packed.');
      if (f.type && ['Back', 'Side'].indexOf(f.type) < 0) X.err(errs, 'type', 'Choose Back or Side.');
      _checkErrs(errs);
      var L = ledger(ctx, per.start, per.end_effective), wC = L.wC, incNp = f.status !== 'Packed', incPk = f.status !== 'Non-Packed', by = {};
      var toks = VGS.util.key(f.q).split(' ').filter(Boolean);
      Object.keys(L.acc).forEach(function (k) {
        var a = L.acc[k], it = wC.idents[a.stock_id]; if (!it) return;
        if (f.party && it.party_key !== (f.party === GEN ? e.GENERAL_KEY : f.party)) return;
        if (f.model && it.model_name !== f.model) return;
        if (f.type && it.component !== f.type) return;
        if (f.location && (f.location === NONE ? a.loc !== '' : a.loc !== f.location)) return;
        var r = by[a.stock_id];
        if (!r) r = by[a.stock_id] = { stock_id: it.stock_id, party_key: it.party_key, party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm, distributor: it.distributor,
          flute: it.flutes.join(' / '), location_name: '', opening_pcs: 0, inward_pcs: 0, conversion_pcs: 0, dispatched_pcs: 0, returns_pcs: 0, adjustments_pcs: 0, net_adj_returns_pcs: 0, transfers_pcs: 0, packed_pcs: 0, unpacked_pcs: 0, closing_pcs: 0, closing_cbm: 0,
          packed_during_pcs: 0, check_diff_pcs: 0, detail: { opening_np: 0, opening_pk: 0, inward: 0, packed_np_out: 0, packed_pk_in: 0, dispatched: 0, returns: 0, adj_np: 0, adj_pk: 0, transfer_np: 0, transfer_pk: 0, closing_np: 0, closing_pk: 0, by_loc: [] } };
        var d = r.detail;
        r.opening_pcs += (incNp ? a.o_np : 0) + (incPk ? a.o_pk : 0);
        r.inward_pcs += incNp ? a.inw : 0;
        r.conversion_pcs += (incPk ? a.pi : 0) - (incNp ? a.po : 0);
        r.dispatched_pcs += incPk ? a.dsp : 0;
        r.returns_pcs += incPk ? a.ret : 0;
        r.adjustments_pcs += (incNp ? a.a_np : 0) + (incPk ? a.a_pk : 0);
        r.transfers_pcs += (incNp ? a.t_np : 0) + (incPk ? a.t_pk : 0);
        r.unpacked_pcs += incNp ? a.c_np : 0; r.packed_pcs += incPk ? a.c_pk : 0;
        r.packed_during_pcs += a.pi;
        d.opening_np += a.o_np; d.opening_pk += a.o_pk; d.inward += a.inw; d.packed_np_out += a.po; d.packed_pk_in += a.pi; d.dispatched += a.dsp; d.returns += a.ret; d.adj_np += a.a_np; d.adj_pk += a.a_pk; d.transfer_np += a.t_np; d.transfer_pk += a.t_pk; d.closing_np += a.c_np; d.closing_pk += a.c_pk;
        if (a.o_np + a.o_pk + a.c_np + a.c_pk + a.inw + a.po + a.pi + a.dsp + a.ret + a.a_np + a.a_pk + a.t_np + a.t_pk !== 0) d.by_loc.push({ location_id: a.loc, location_name: e.locName(wC, a.loc), opening_pcs: a.o_np + a.o_pk, closing_np: a.c_np, closing_pk: a.c_pk, closing_pcs: a.c_np + a.c_pk });
      });
      var rows = Object.keys(by).map(function (k) { return by[k]; }).filter(function (r) {
        r.closing_pcs = r.packed_pcs + r.unpacked_pcs; r.net_adj_returns_pcs = r.adjustments_pcs + r.returns_pcs;
        r.check_diff_pcs = r.closing_pcs - (r.opening_pcs + r.inward_pcs + r.conversion_pcs - r.dispatched_pcs + r.net_adj_returns_pcs + r.transfers_pcs);
        r.closing_cbm = fix((r.length_mm * r.width_mm * r.thickness_mm * r.closing_pcs) / 1e9);
        return r.opening_pcs || r.inward_pcs || r.conversion_pcs || r.dispatched_pcs || r.returns_pcs || r.adjustments_pcs || r.transfers_pcs || r.closing_pcs;
      });
      if (toks.length) rows = rows.filter(function (r) { var h = e.hay(Object.assign({ orders: [], location_name: '', location_code: '', resin: '' }, r)); for (var i = 0; i < toks.length; i++) if (h.indexOf(toks[i]) < 0) return false; return true; });
      rows.forEach(function (r) { r.sort_party = r.party_key === e.GENERAL_KEY ? 'zzz' : r.party_name.toLowerCase(); });
      e.sortRows(rows);
      var t = { opening_pcs: 0, inward_pcs: 0, conversion_pcs: 0, dispatched_pcs: 0, returns_pcs: 0, net_adj_returns_pcs: 0, transfers_pcs: 0, packed_pcs: 0, unpacked_pcs: 0, closing_pcs: 0, closing_cbm: 0, packed_during_pcs: 0, check_diff_pcs: 0 };
      rows.forEach(function (r) { Object.keys(t).forEach(function (k) { t[k] += r[k]; }); }); t.closing_cbm = fix(t.closing_cbm);
      var chk = null;
      if (per.end_effective === today) {   // a period that ends today must agree with the live Master Stock Register
        var live = e.buildRows(e.world(ctx)), lt = 0, rt = 0; live.forEach(function (r) { lt += r.total_pcs; }); e.buildRows(wC).forEach(function (r) { rt += r.total_pcs; });
        chk = { register_pcs: lt, report_pcs: rt, match: lt === rt };
      }
      var all = Object.keys(wC.idents).map(function (id) { return wC.idents[id]; }), parties = {}, models = {}, locs = {};
      all.forEach(function (it) { parties[it.party_key === e.GENERAL_KEY ? GEN : it.party_key] = it.party_name; if (!f.party || it.party_key === (f.party === GEN ? e.GENERAL_KEY : f.party)) if (it.model_name) models[it.model_name] = 1; });
      Object.keys(L.acc).forEach(function (k) { locs[L.acc[k].loc || NONE] = 1; });
      return { filters: f, period: per, today: today, generated_at: ctx.now(), opening_as_at: L.openT, closing_as_at: L.closeT,
        kpi: { opening_pcs: t.opening_pcs, inward_pcs: t.inward_pcs, dispatched_pcs: t.dispatched_pcs, closing_pcs: t.closing_pcs, closing_cbm: t.closing_cbm }, totals: t, rows: rows, register_check: chk,
        unreconciled_pcs: t.check_diff_pcs,
        options: { parties: Object.keys(parties).map(function (k) { return { key: k, name: parties[k] }; }).sort(function (a, b) { return a.key === GEN ? 1 : b.key === GEN ? -1 : cmp(a.name.toLowerCase(), b.name.toLowerCase()); }),
          models: Object.keys(models).sort(function (a, b) { return cmp(a.toLowerCase(), b.toLowerCase()); }), locations: e.activeLocs(wC).concat(e.locRows(wC).filter(function (l) { return l.status !== 'Active' && locs[l.location_id]; }).map(function (l) { return { location_id: l.location_id, location_name: l.location_name + ' (inactive)', location_code: l.location_code }; })), has_unassigned: !!locs[NONE] } };
    });

    /* ================================================================ STOCK ADJUSTMENTS & TRANSFERS ================================================================ */
    function rowMap(rows) { var m = {}; rows.forEach(function (r) { m[r.stock_id + '@' + r.location_id] = r; }); return m; }
    function qtyAt(rmap, sid, loc, bucket) { var r = rmap[sid + '@' + loc]; return r ? (bucket === 'Non-Packed' ? r.nonpacked_pcs : r.packed_pcs) : 0; }
    function reservedAt(ctx, sid, loc, bucket, exclude) {
      var n = 0; T(ctx, 'FG_Adjustments').all().forEach(function (a) { if (a.status === 'Pending Approval' && a.delta_pcs < 0 && a.stock_id === sid && a.location_id === loc && a.bucket === bucket && a.adj_id !== exclude) n += -a.delta_pcs; }); return n;
    }
    function locOf(w, v, mustBeActive, path, label, er) {
      v = S(v, 60); if (v === '') { er(path, 'Choose the ' + label + '.'); return null; } if (v === NONE) return '';
      var l = w.locs[v]; if (!l) { er(path, 'That location does not exist.'); return null; }
      if (mustBeActive && l.status !== 'Active') { er(path, 'That location is inactive. Choose an active location.'); return null; } return v;
    }
    function adjLabel(a) { return a.txn_type === 'Reversal' ? 'Adjustment Reversal' : a.txn_type; }
    function liveReversal(all, adjId) { return all.filter(function (x) { return x.reverses_adj_id === adjId && (x.status === 'Pending Approval' || x.status === 'Approved'); })[0]; }
    function isLiveAdj(all, a) { return (a.status === 'Pending Approval' || a.status === 'Approved') && a.txn_type !== 'Reversal' && !liveReversal(all, a.adj_id); }
    function specText(it) { return it.component + ' ' + it.length_mm + '×' + it.width_mm + '×' + it.thickness_mm; }

    /** Posts a Location Transfer: whole cartons of one packing line when the quantity is exactly cartons, loose pieces otherwise. It moves stock and never changes the total. */
    function postTransfer(ctx, user, w, it, bucket, from, to, pcs, reason, ref, rid, reverses) {
      var e = E(), tM = T(ctx, 'FG_Stock_Movements'), did = '', full = 0, part = 0;
      if (bucket === 'Packed') {
        it.packs.some(function (rec) {
          var f = rec.f.m[from] || 0, q = rec.p.m[from] || 0;
          if (pcs % rec.ppb === 0 && pcs / rec.ppb <= f) { did = rec.d.packing_detail_id; full = pcs / rec.ppb; part = 0; return true; }
          if (rec.partial_pads && q >= 1 && pcs >= rec.partial_pads && (pcs - rec.partial_pads) % rec.ppb === 0 && (pcs - rec.partial_pads) / rec.ppb <= f) { did = rec.d.packing_detail_id; full = (pcs - rec.partial_pads) / rec.ppb; part = 1; return true; }
          return false;
        });
      }
      var now = ctx.now(), id = X.id(ctx, 'FGM', 'FGM', true);
      tM.insert([{ txn_id: id, ts: now, movement_type: 'Location Transfer', bucket: bucket, stock_id: it.stock_id, detail_id: did, party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm,
        distributor_mm: it.distributor, pcs: pcs, full_cartons: full, partial_cartons: part, outboxes: full + part, pad_cbm: e.padCbm(it, pcs), from_location_id: from, to_location_id: to, dept: 'Finished Goods', reference_id: reverses ? 'REV ' + reverses : ref, remarks: reason, status: 'Posted', request_id: rid,
        created_by: user.name, created_by_id: user.user_id, created_at: now }]);
      audit(ctx, user, 'FGMovement', id, [{ action: reverses ? 'FG_TRANSFER_REVERSE' : 'FG_LOC_TRANSFER', field: bucket + ' ' + specText(it), from: e.locName(w, from) + ': ' + pcs + ' pcs', to: e.locName(w, to), reason: reason }]);
      return id;
    }

    reg('fga.meta', false, function (ctx, user) {
      var e = E(), w = e.world(ctx), rows = e.sortRows(e.buildRows(w));
      return { today: X.today(ctx), types: G.ADJ_TYPES, locations: e.activeLocs(w), can_approve: user.role === 'Admin', can_link_verification: user.role === 'Admin' || user.role === 'Planning',
        lines: rows.map(function (r) { var rs = function (b) { return reservedAt(ctx, r.stock_id, r.location_id, b, ''); };
          return { row_id: r.row_id, stock_id: r.stock_id, party_key: r.party_key, party_name: r.party_name, model_name: r.model_name, component: r.component, length_mm: r.length_mm, width_mm: r.width_mm, thickness_mm: r.thickness_mm, distributor: r.distributor, flute: r.flute,
            location_id: r.location_id, location_name: r.location_name, nonpacked_pcs: r.nonpacked_pcs, packed_pcs: r.packed_pcs, nonpacked_available: Math.max(0, r.nonpacked_pcs - rs('Non-Packed')), packed_available: Math.max(0, r.packed_pcs - rs('Packed')) }; }) };
    });

    reg('fga.save', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var e = E(), errs = [], er = function (path, msg) { X.err(errs, path, msg); }, rid = S(p.request_id, 80);
        if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
        var tA = T(ctx, 'FG_Adjustments'), tM = T(ctx, 'FG_Stock_Movements'), all = tA.all();
        var d1 = all.filter(function (x) { return x.request_id === rid; })[0]; if (d1) return { adj_id: d1.adj_id, status: d1.status, replay: true };
        var d2 = tM.all().filter(function (x) { return x.request_id === rid; })[0]; if (d2) return { adj_id: d2.txn_id, status: 'Not required', replay: true };
        var type = S(p.txn_type, 40); if (G.ADJ_TYPES.indexOf(type) < 0) { er('txn_type', 'Choose the type of stock adjustment.'); _checkErrs(errs); }
        var w = e.world(ctx), rmap = rowMap(e.buildRows(w)), now = ctx.now(), vlineId = S(p.verification_line_id, 80), vl = null, vh = null, it = null, sid = S(p.stock_id, 600), bucket = S(p.bucket, 12), pcs = num(p.pcs);
        var linked = !!vlineId, spec = null;
        if (linked) {
          if (user.role !== 'Admin' && user.role !== 'Planning') throw VGS.Err('FORBIDDEN', 'Only a supervisor can adjust stock from a verification result.');
          vl = T(ctx, 'FG_Verification_Lines').all().filter(function (x) { return x.line_id === vlineId; })[0]; if (!vl) throw VGS.Err('NOT_FOUND', 'That verification line was not found.');
          vh = T(ctx, 'FG_Verifications').all().filter(function (x) { return x.verification_id === vl.verification_id; })[0];
          if (!vh || vh.status !== 'Completed') throw VGS.Err('CONFLICT', 'Only a completed verification can be reconciled.');
          if (type === 'Location Transfer') er('txn_type', 'A verification difference is corrected with a stock correction or write-off, not a transfer.');
          if (vl.result === 'Matched') er('verification_line_id', 'This line matched the system stock: there is nothing to adjust.');
          var live = all.filter(function (x) { return x.verification_line_id === vlineId && isLiveAdj(all, x); })[0];
          if (live) er('verification_line_id', 'This difference already has an adjustment (' + live.adj_id + ', ' + live.status + '). Reverse it first if it was wrong.');
          sid = vl.stock_id; bucket = vl.bucket; it = w.idents[sid];
          spec = it || { stock_id: vl.stock_id, party_key: vl.party_key, party_name: vl.party_name, model_name: vl.model_name, component: vl.component, length_mm: vl.length_mm, width_mm: vl.width_mm, thickness_mm: vl.thickness_mm, distributor: vl.distributor, flutes: vl.flute ? [vl.flute] : [], flute: vl.flute, resin: '' };
          if (!errs.length) {
            var diff = vl.diff_pcs;
            if (diff < 0 && type === 'Stock Correction (+)') er('txn_type', 'Stock was short on this line: choose Stock Correction (−) or Damaged Stock / Write-Off.');
            if (diff > 0 && type !== 'Stock Correction (+)') er('txn_type', 'More stock was found on this line: choose Stock Correction (+).');
            if (!isInt(pcs) || pcs < 1) er('pcs', 'Enter the number of pieces (a whole number, at least 1).'); else if (pcs > Math.abs(diff)) er('pcs', 'The difference on this line is ' + Math.abs(diff) + ' pcs; you cannot adjust more than that.');
          }
        } else {
          it = w.idents[sid]; spec = it; if (!it) er('stock_id', 'That stock line no longer exists. Reload the page.');
        }
        if (['Packed', 'Non-Packed'].indexOf(bucket) < 0) er('bucket', 'Choose Packed or Non-Packed stock.');
        var reason = S(p.reason, 300); if (reason.length < 3) er('reason', 'Enter the reason, at least 3 characters.');
        if (S(p.reference_id, 80).length > 60) er('reference_id', 'Keep the reference under 60 characters.');
        if (!isInt(pcs) || pcs < 1) er('pcs', 'Enter the number of pieces (a whole number, at least 1).'); else if (pcs > 10000000) er('pcs', 'That quantity looks too large.');
        var from = null, to = null, loc = null;
        if (type === 'Location Transfer') {
          from = locOf(w, p.from_location_id, false, 'from_location_id', 'location to move the stock from', er); to = locOf(w, p.to_location_id, true, 'to_location_id', 'location to move the stock to', er);
          if (from !== null && to !== null && from === to) er('to_location_id', 'The stock is already at that location.'); loc = from;
        } else if (linked) { loc = vl.location_id; if (type === 'Stock Correction (+)' && loc && w.locs[loc] && w.locs[loc].status !== 'Active') er('verification_line_id', 'The counted location is inactive. Reactivate it in Settings first.'); }
        else loc = locOf(w, p.location_id, type === 'Stock Correction (+)', 'location_id', 'stock location', er);
        _checkErrs(errs);
        var removing = type !== 'Stock Correction (+)', avail = 0;
        if (removing) {
          avail = qtyAt(rmap, sid, loc, bucket); var held = reservedAt(ctx, sid, loc, bucket, '');
          if (pcs > avail - held) { er('pcs', 'Only ' + Math.max(0, avail - held) + ' ' + bucket.toLowerCase() + ' pieces are available at ' + e.locName(w, loc) + (held ? ' (' + held + ' more are held by pending corrections)' : '') + '. Stock can never go below zero.'); _checkErrs(errs); }
        }
        if (type === 'Location Transfer') {
          var id0 = postTransfer(ctx, user, w, it, bucket, from, to, pcs, reason, S(p.reference_id, 60), rid, '');
          return { adj_id: id0, kind: 'transfer', status: 'Not required', pcs: pcs };
        }
        var auto = user.role === 'Admin', id = X.id(ctx, 'FGA', 'FGA', true), sign = removing ? -1 : 1;
        var rec = { adj_id: id, created_at: now, created_by: user.name, created_by_id: user.user_id, txn_type: type, reverses_adj_id: '', stock_id: sid, party_key: spec.party_key, party_name: spec.party_name, model_name: spec.model_name, component: spec.component, length_mm: spec.length_mm, width_mm: spec.width_mm, thickness_mm: spec.thickness_mm,
          distributor: spec.distributor, flute: spec.flutes.join(' / '), resin: spec.resin || '', bucket: bucket, location_id: loc, pcs: pcs, delta_pcs: sign * pcs, pad_cbm: e.padCbm(spec, pcs), reason: reason, reference_id: S(p.reference_id, 60), verification_id: linked ? vl.verification_id : '', verification_line_id: linked ? vlineId : '',
          status: auto ? 'Approved' : 'Pending Approval', decided_by: auto ? user.name : '', decided_by_id: auto ? user.user_id : '', decided_at: auto ? now : '', decision_note: auto ? 'Entered by an Admin' : '', request_id: rid, version: 1 };
        tA.insert([rec]);
        audit(ctx, user, 'FGAdjustment', id, [{ action: auto ? 'FG_ADJ_POST' : 'FG_ADJ_REQUEST', field: type + ' · ' + bucket + ' ' + specText(spec), from: e.locName(w, loc), to: (sign > 0 ? '+' : '−') + pcs + ' pcs', reason: reason + (linked ? ' [' + vl.verification_id + ']' : '') }]);
        return { adj_id: id, kind: 'adjustment', status: rec.status, pcs: pcs, delta_pcs: rec.delta_pcs };
      });
    });

    reg('fga.decide', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var e = E(), errs = [], er = function (path, msg) { X.err(errs, path, msg); }, t = T(ctx, 'FG_Adjustments'), id = S(p.adj_id, 60), cur = t.all().filter(function (x) { return x.adj_id === id; })[0];
        if (!cur) throw VGS.Err('NOT_FOUND', 'That adjustment was not found.');
        if (cur.status !== 'Pending Approval') throw VGS.Err('CONFLICT', 'This adjustment was already ' + cur.status.toLowerCase() + '.');
        X.optimistic(cur, p.expected_version, 'adjustment');
        var dec = S(p.decision, 10), note = S(p.note, 300); if (['Approve', 'Reject'].indexOf(dec) < 0) er('decision', 'Choose Approve or Reject.'); if (dec === 'Reject' && note.length < 3) er('note', 'Enter the reason for rejecting, at least 3 characters.'); _checkErrs(errs);
        var w = e.world(ctx), rmap = rowMap(e.buildRows(w)), now = ctx.now();
        if (dec === 'Approve') {
          if (cur.delta_pcs < 0 && cur.pcs > qtyAt(rmap, cur.stock_id, cur.location_id, cur.bucket)) { er('pcs', 'Only ' + qtyAt(rmap, cur.stock_id, cur.location_id, cur.bucket) + ' ' + cur.bucket.toLowerCase() + ' pieces are at ' + e.locName(w, cur.location_id) + ' now. Approving would make stock negative.'); _checkErrs(errs); }
          if (cur.delta_pcs > 0 && cur.location_id && w.locs[cur.location_id] && w.locs[cur.location_id].status !== 'Active') { er('location_id', 'The location is inactive now. Reactivate it in Settings before approving.'); _checkErrs(errs); }
        }
        var rec = Object.assign({}, cur, { status: dec === 'Approve' ? 'Approved' : 'Rejected', decided_by: user.name, decided_by_id: user.user_id, decided_at: now, decision_note: note, version: cur.version + 1 });
        t.save('adj_id', rec);
        audit(ctx, user, 'FGAdjustment', id, [{ action: dec === 'Approve' ? 'FG_ADJ_APPROVE' : 'FG_ADJ_REJECT', field: adjLabel(cur), from: 'Pending Approval', to: rec.status, reason: note }]);
        return { adj_id: id, status: rec.status, version: rec.version };
      });
    });

    reg('fga.reverse', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var e = E(), errs = [], er = function (path, msg) { X.err(errs, path, msg); }, rid = S(p.request_id, 80), id = S(p.adj_id, 60), reason = S(p.reason, 300);
        if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
        var tA = T(ctx, 'FG_Adjustments'), tM = T(ctx, 'FG_Stock_Movements'), all = tA.all(), moves = tM.all();
        var d1 = all.filter(function (x) { return x.request_id === rid; })[0]; if (d1) return { adj_id: d1.adj_id, status: d1.status, replay: true };
        var d2 = moves.filter(function (x) { return x.request_id === rid; })[0]; if (d2) return { adj_id: d2.txn_id, status: 'Not required', replay: true };
        if (reason.length < 3) { er('reason', 'Enter the reason for the reversal, at least 3 characters.'); _checkErrs(errs); }
        var w = e.world(ctx), rmap = rowMap(e.buildRows(w)), now = ctx.now();
        if (/^FGM-/.test(id)) {                                  // a location transfer: put the stock back with a mirrored transfer
          var m = moves.filter(function (x) { return x.txn_id === id; })[0]; if (!m || m.movement_type !== 'Location Transfer' || m.status !== 'Posted') throw VGS.Err('NOT_FOUND', 'That transfer was not found.');
          if (/^REV /.test(m.reference_id)) throw VGS.Err('CONFLICT', 'A reversal cannot be reversed. Make a new transfer instead.');
          if (moves.some(function (x) { return x.reference_id === 'REV ' + id; })) throw VGS.Err('CONFLICT', 'This transfer was already reversed.');
          var it = w.idents[m.stock_id]; if (!it) throw VGS.Err('NOT_FOUND', 'The stock line of this transfer no longer exists.');
          var back = m.from_location_id; if (back && w.locs[back] && w.locs[back].status !== 'Active') throw VGS.Err('CONFLICT', 'The original location is inactive. Reactivate it in Settings first.');
          var have = qtyAt(rmap, m.stock_id, m.to_location_id, m.bucket) - reservedAt(ctx, m.stock_id, m.to_location_id, m.bucket, '');
          if (m.pcs > have) throw VGS.Err('CONFLICT', 'Only ' + Math.max(0, have) + ' pieces are still at ' + e.locName(w, m.to_location_id) + ', so the transfer of ' + m.pcs + ' cannot be reversed.');
          var nid = postTransfer(ctx, user, w, it, m.bucket, m.to_location_id, back, m.pcs, reason, '', rid, id);
          return { adj_id: nid, kind: 'transfer', status: 'Not required', reverses: id };
        }
        var cur = all.filter(function (x) { return x.adj_id === id; })[0]; if (!cur) throw VGS.Err('NOT_FOUND', 'That adjustment was not found.');
        if (cur.txn_type === 'Reversal') throw VGS.Err('CONFLICT', 'A reversal cannot be reversed. Post a new correction instead.');
        if (cur.status !== 'Approved') throw VGS.Err('CONFLICT', cur.status === 'Pending Approval' ? 'This adjustment is still waiting for approval. Reject it instead of reversing it.' : 'Only an approved adjustment can be reversed.');
        var lv = liveReversal(all, id); if (lv) throw VGS.Err('CONFLICT', 'This adjustment already has a reversal (' + lv.adj_id + ', ' + lv.status + ').');
        var delta = -cur.delta_pcs;
        if (delta < 0) { var av = qtyAt(rmap, cur.stock_id, cur.location_id, cur.bucket) - reservedAt(ctx, cur.stock_id, cur.location_id, cur.bucket, ''); if (cur.pcs > av) throw VGS.Err('CONFLICT', 'Only ' + Math.max(0, av) + ' pieces are at ' + e.locName(w, cur.location_id) + ' now, so the correction of +' + cur.pcs + ' cannot be reversed without making stock negative.'); }
        else if (cur.location_id && w.locs[cur.location_id] && w.locs[cur.location_id].status !== 'Active') throw VGS.Err('CONFLICT', 'The location is inactive. Reactivate it in Settings first.');
        var auto = user.role === 'Admin', nid2 = X.id(ctx, 'FGA', 'FGA', true);
        var rec = Object.assign({}, cur, { adj_id: nid2, created_at: now, created_by: user.name, created_by_id: user.user_id, txn_type: 'Reversal', reverses_adj_id: id, delta_pcs: delta, reason: reason, verification_id: '', verification_line_id: '', reference_id: id,
          status: auto ? 'Approved' : 'Pending Approval', decided_by: auto ? user.name : '', decided_by_id: auto ? user.user_id : '', decided_at: auto ? now : '', decision_note: auto ? 'Entered by an Admin' : '', request_id: rid, version: 1 });
        tA.insert([rec]);
        audit(ctx, user, 'FGAdjustment', nid2, [{ action: 'FG_ADJ_REVERSE', field: 'Reversal of ' + id, from: (cur.delta_pcs > 0 ? '+' : '−') + cur.pcs + ' pcs', to: (delta > 0 ? '+' : '−') + cur.pcs + ' pcs', reason: reason }]);
        return { adj_id: nid2, kind: 'adjustment', status: rec.status, reverses: id };
      });
    });

    reg('fga.register', false, function (ctx, user, p) {
      var e = E(), errs = [], f = { type: S(p.type, 40), status: S(p.status, 20), party: S(p.party, 160), location: S(p.location, 60), start: S(p.start, 10), end: S(p.end, 10), q: S(p.q, 80) };
      if (f.start && !isDate(f.start)) X.err(errs, 'start', 'Enter a valid From date.'); if (f.end && !isDate(f.end)) X.err(errs, 'end', 'Enter a valid To date.'); _checkErrs(errs);
      if (f.start && f.end && f.start > f.end) { X.err(errs, 'start', 'The From date cannot be later than the To date.'); _checkErrs(errs); }
      var w = e.world(ctx), adjs = T(ctx, 'FG_Adjustments').all(), moves = T(ctx, 'FG_Stock_Movements').all().filter(function (m) { return m.movement_type === 'Location Transfer' && m.status === 'Posted'; }), revBy = {}, out = [];
      adjs.forEach(function (a) { if (a.txn_type === 'Reversal' && (a.status === 'Pending Approval' || a.status === 'Approved')) revBy[a.reverses_adj_id] = a.adj_id; });
      moves.forEach(function (m) { if (/^REV /.test(m.reference_id)) revBy[m.reference_id.slice(4)] = m.txn_id; });
      function base(sid, fb) { var it = w.idents[sid]; return it ? { party_key: it.party_key, party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm, distributor: it.distributor, flute: it.flutes.join(' / ') } : { party_key: fb.party_key || '', party_name: fb.party_name, model_name: fb.model_name, component: fb.component, length_mm: fb.length_mm, width_mm: fb.width_mm, thickness_mm: fb.thickness_mm, distributor: fb.distributor === undefined ? fb.distributor_mm : fb.distributor, flute: fb.flute || '' }; }
      adjs.forEach(function (a) {
        var b = base(a.stock_id, a), L = e.locName(w, a.location_id), rev = revBy[a.adj_id];
        out.push(Object.assign(b, { txn_id: a.adj_id, kind: 'adjustment', ts: a.created_at, type: adjLabel(a), bucket: a.bucket, from_location: a.delta_pcs < 0 ? L : '—', to_location: a.delta_pcs > 0 ? L : '—', location_ids: [a.location_id], pcs: a.pcs, delta_pcs: a.delta_pcs, pad_cbm: a.pad_cbm,
          reason: a.reason, reference_id: a.txn_type === 'Reversal' ? 'Reverses ' + a.reverses_adj_id : a.reference_id, created_by: a.created_by, approval_status: a.status, decided_by: a.decided_by, decided_at: a.decided_at, decision_note: a.decision_note, verification_id: a.verification_id, verification_line_id: a.verification_line_id,
          reversed_by: rev || '', version: a.version, can_reverse: a.status === 'Approved' && a.txn_type !== 'Reversal' && !rev, can_decide: a.status === 'Pending Approval' && user.role === 'Admin' }));
      });
      moves.forEach(function (m) {
        var b = base(m.stock_id, m), rev = revBy[m.txn_id], isRev = /^REV /.test(m.reference_id);
        out.push(Object.assign(b, { txn_id: m.txn_id, kind: 'transfer', ts: m.ts, type: isRev ? 'Transfer Reversal' : 'Location Transfer', bucket: m.bucket, from_location: e.locName(w, m.from_location_id), to_location: e.locName(w, m.to_location_id), location_ids: [m.from_location_id, m.to_location_id], pcs: m.pcs, delta_pcs: 0, pad_cbm: m.pad_cbm,
          reason: m.remarks, reference_id: isRev ? 'Reverses ' + m.reference_id.slice(4) : m.reference_id, created_by: m.created_by, approval_status: 'Not required', decided_by: '', decided_at: '', decision_note: '', verification_id: '', verification_line_id: '', reversed_by: rev || '', version: 1, can_reverse: !isRev && !rev, can_decide: false }));
      });
      var toks = VGS.util.key(f.q).split(' ').filter(Boolean);
      var rows = out.filter(function (r) {
        if (f.type && r.type !== f.type) return false; if (f.status && r.approval_status !== f.status) return false;
        if (f.party && r.party_key !== (f.party === GEN ? e.GENERAL_KEY : f.party)) return false;
        if (f.location && (f.location === NONE ? r.location_ids.indexOf('') < 0 : r.location_ids.indexOf(f.location) < 0)) return false;
        if (f.start && dayOf(r.ts) < f.start) return false; if (f.end && dayOf(r.ts) > f.end) return false;
        if (toks.length) { var h = VGS.util.key([r.txn_id, r.type, r.party_name, r.model_name, r.component, r.length_mm, r.width_mm, r.thickness_mm, r.distributor, r.flute, r.bucket, r.from_location, r.to_location, r.reason, r.reference_id, r.created_by, r.approval_status, r.verification_id].join(' ')); for (var i = 0; i < toks.length; i++) if (h.indexOf(toks[i]) < 0) return false; }
        return true;
      }).sort(function (a, b) { return cmp(b.ts, a.ts) || cmp(b.txn_id, a.txn_id); });
      var parties = {}; Object.keys(w.idents).forEach(function (id) { var it = w.idents[id]; parties[it.party_key === e.GENERAL_KEY ? GEN : it.party_key] = it.party_name; });
      return { filters: f, rows: rows, today: X.today(ctx), kpi: { total: rows.length, pending: rows.filter(function (r) { return r.approval_status === 'Pending Approval'; }).length,
          adjustments: rows.filter(function (r) { return r.kind === 'adjustment'; }).length, transfers: rows.filter(function (r) { return r.kind === 'transfer'; }).length,
          approved: rows.filter(function (r) { return r.approval_status === 'Approved'; }).length, rejected: rows.filter(function (r) { return r.approval_status === 'Rejected'; }).length },
        types: G.ADJ_TYPES.concat(['Adjustment Reversal', 'Transfer Reversal']), locations: e.activeLocs(w),
        parties: Object.keys(parties).map(function (k) { return { key: k, name: parties[k] }; }).sort(function (a, b) { return a.key === GEN ? 1 : b.key === GEN ? -1 : cmp(a.name.toLowerCase(), b.name.toLowerCase()); }) };
    });

    /* ================================================================ STOCK AGEING & DEAD STOCK ================================================================ */
    /**
     * Stock is tracked in lots (one per production inward line, one per approved correction that adds stock). A lot keeps its original inward date for life:
     * packing, location transfers and re-allocation move pieces of the lot, they never re-date them. Pieces leave a lot first-in-first-out (oldest lot first) at the location they are taken from.
     * The lot positions are checked against the Master Stock Register line by line (unreconciled_pcs must be 0).
     */
    function lotWorld(ctx) {
      var e = E(), w = e.world(ctx), today = X.today(ctx), pools = {}, hist = [], taken = {}, untraced = 0;
      function byAge(a, b) { return cmp(a.date, b.date) || cmp(a.batch, b.batch); }
      function pool(sid, b) { var P = pools[sid] = pools[sid] || { 'Non-Packed': {}, 'Packed': {} }; return P[b]; }
      function put(pl, loc, seg) { var arr = pl[loc] = pl[loc] || [], m = arr.filter(function (x) { return x.batch === seg.batch; })[0]; if (m) m.n += seg.n; else arr.push({ batch: seg.batch, date: seg.date, n: seg.n, src: seg.src, ref: seg.ref }); }
      function take(pl, loc, n, fallbackDate, only) {
        var arr = (pl[loc] || []).sort(byAge), out = [], i = 0;
        if (only) { var o = arr.filter(function (x) { return x.batch === only; })[0]; if (o) { var t0 = Math.min(n, o.n); if (t0 > 0) { out.push({ batch: o.batch, date: o.date, n: t0, src: o.src, ref: o.ref }); o.n -= t0; n -= t0; } } arr = (pl[loc] = arr.filter(function (x) { return x.n > 0; })); }
        while (n > 0 && i < arr.length) { var s = arr[i], t = Math.min(n, s.n); out.push({ batch: s.batch, date: s.date, n: t, src: s.src, ref: s.ref }); s.n -= t; n -= t; if (s.n === 0) i++; }
        pl[loc] = arr.filter(function (x) { return x.n > 0; });
        if (n > 0) { untraced += n; out.push({ batch: 'UNTRACED', date: fallbackDate, n: n, src: 'Untraced', ref: '' }); }
        return out;
      }
      function log(sid, seg, ev, type, bucket, from, to) { hist.push({ stock_id: sid, batch: seg.batch, ts: ev.t, type: type, ref: ev.ref, pcs: seg.n, bucket: bucket, from_location: from === null ? '' : e.locName(w, from), to_location: to === null ? '' : e.locName(w, to), user: ev.user || '' }); }
      Object.keys(w.idents).forEach(function (sid) {
        var it = w.idents[sid];
        it.ev.forEach(function (ev) {
          if (!ev.fromP) return; var k = ev.kind, fd = dayOf(ev.t) || today, np = pool(sid, 'Non-Packed'), pk = pool(sid, 'Packed');
          if (k === 'in') { var s0 = { batch: ev.size_id, date: ev.cdate || dayOf(ev.t), n: ev.pcs, src: 'Production (Cutting)', ref: ev.ref }; put(np, '', s0); log(sid, s0, ev, 'Production Inward', 'Non-Packed', null, ''); }
          else if (k === 'pack') {
            var q = []; ev.fromP.forEach(function (c) { take(np, c[0], c[1], fd).forEach(function (s) { q.push(s); log(sid, s, ev, 'Packing (Non-Packed → Packed)', 'Packed', c[0], c[0]); }); });
            ev.toP.forEach(function (c) { var need = c[1]; while (need > 0 && q.length) { var s = q[0], t = Math.min(need, s.n); put(pk, c[0], { batch: s.batch, date: s.date, n: t, src: s.src, ref: s.ref }); s.n -= t; need -= t; if (s.n === 0) q.shift(); } });
          } else if (k === 'out') {
            var got = []; ev.fromP.forEach(function (c) { take(pk, c[0], c[1], fd).forEach(function (s) { got.push(s); log(sid, s, ev, 'Dispatch', 'Packed', c[0], null); }); }); taken['D' + ev.line.dispatch_line_id] = got;
          } else if (k === 'ret') {
            var back = taken['D' + ev.line.dispatch_line_id] || [{ batch: 'UNTRACED', date: fd, n: ev.toP[0] ? ev.toP[0][1] : 0, src: 'Untraced', ref: '' }];
            back.forEach(function (s) { put(pk, '', s); log(sid, s, ev, 'Stock Return (dispatch cancelled)', 'Packed', null, ''); });
          } else if (k === 'mv') {
            var pl = ev.m.bucket === 'Non-Packed' ? np : pk, fr = ev.fromP[0], tt = ev.toP[0];
            if (fr && fr[1] > 0) take(pl, fr[0], fr[1], fd).forEach(function (s) { put(pl, tt[0], s); log(sid, s, ev, 'Location Transfer', ev.m.bucket, fr[0], tt[0]); });
          } else if (k === 'adj') {
            var a = ev.a, pl2 = a.bucket === 'Non-Packed' ? np : pk, loc = a.location_id, n = ev.pcs > 0 ? ev.pcs : -ev.pcs;
            if (ev.pcs > 0) {
              var restore = a.txn_type === 'Reversal' ? taken['A' + a.reverses_adj_id] : null;
              if (restore) restore.forEach(function (s) { put(pl2, loc, s); log(sid, s, ev, 'Adjustment Reversal (stock restored)', a.bucket, null, loc); });
              else { var s1 = { batch: a.adj_id, date: dayOf(a.decided_at) || fd, n: n, src: 'Stock correction', ref: a.adj_id }; put(pl2, loc, s1); log(sid, s1, ev, 'Stock Correction (+)', a.bucket, null, loc); }
            } else {
              var gone = take(pl2, loc, n, fd, a.txn_type === 'Reversal' ? a.reverses_adj_id : ''); taken['A' + a.adj_id] = gone;
              gone.forEach(function (s) { log(sid, s, ev, a.txn_type === 'Reversal' ? 'Adjustment Reversal (stock removed)' : a.txn_type, a.bucket, loc, null); });
            }
          }
        });
      });
      /* the lots must add up to the Master Stock Register, location by location */
      var rows = e.buildRows(w), want = {}, off = 0;
      rows.forEach(function (r) { want[r.stock_id + '|' + r.location_id + '|Non-Packed'] = r.nonpacked_pcs; want[r.stock_id + '|' + r.location_id + '|Packed'] = r.packed_pcs; });
      Object.keys(pools).forEach(function (sid) { ['Non-Packed', 'Packed'].forEach(function (b) { var pl = pools[sid][b]; Object.keys(pl).forEach(function (loc) { var key = sid + '|' + loc + '|' + b, have = pl[loc].reduce(function (s, x) { return s + x.n; }, 0), w0 = want[key] || 0; delete want[key];
        if (have > w0) { off += have - w0; var arr = pl[loc].sort(byAge), ex = have - w0; for (var i = arr.length - 1; i >= 0 && ex > 0; i--) { var t = Math.min(ex, arr[i].n); arr[i].n -= t; ex -= t; } pl[loc] = arr.filter(function (x) { return x.n > 0; }); }
        else if (have < w0) { off += w0 - have; var first = (w.idents[sid].ev[0] || {}).t; put(pl, loc, { batch: 'UNTRACED', date: dayOf(first) || today, n: w0 - have, src: 'Untraced', ref: '' }); } }); }); });
      Object.keys(want).forEach(function (key) { if (want[key] > 0) { var x = key.split('|'), first = (w.idents[x[0]].ev[0] || {}).t; off += want[key]; put(pool(x[0], x[2]), x[1], { batch: 'UNTRACED', date: dayOf(first) || today, n: want[key], src: 'Untraced', ref: '' }); } });
      return { w: w, pools: pools, hist: hist, today: today, unreconciled: off };
    }
    function ageCat(d) { return d <= 30 ? 'Normal' : d <= 60 ? 'Attention' : d <= 90 ? 'Warning' : 'Critical'; }
    function ageGroup(d) { return d <= 15 ? '0-15' : d <= 30 ? '16-30' : d <= 60 ? '31-60' : d <= 90 ? '61-90' : '91+'; }

    reg('fgg.ageing', false, function (ctx, user, p) {
      var e = E(), f = { party: S(p.party, 160), model: S(p.model, 120), type: S(p.type, 20), status: S(p.status, 20), location: S(p.location, 60), age_group: S(p.age_group, 10), q: S(p.q, 80) }, errs = [];
      if (f.status && ['Packed', 'Non-Packed'].indexOf(f.status) < 0) X.err(errs, 'status', 'Choose Packed or Non-Packed.');
      if (f.type && ['Back', 'Side'].indexOf(f.type) < 0) X.err(errs, 'type', 'Choose Back or Side.');
      if (f.age_group && ['0-30', '0-15', '16-30', '31-60', '61-90', '91+'].indexOf(f.age_group) < 0) X.err(errs, 'age_group', 'Choose an age group from the list.'); _checkErrs(errs);
      var L = lotWorld(ctx), w = L.w, all = [], parties = {}, models = {}, locs = {};
      Object.keys(L.pools).forEach(function (sid) {
        var it = w.idents[sid];
        ['Non-Packed', 'Packed'].forEach(function (b) { var pl = L.pools[sid][b]; Object.keys(pl).forEach(function (loc) { pl[loc].forEach(function (s) {
          if (!(s.n > 0)) return; var age = Math.max(0, daysBetween(s.date, L.today));
          all.push({ row_id: sid + '|' + loc + '|' + b + '|' + s.batch, stock_id: sid, batch_ref: s.batch, batch_source: s.src, batch_origin: s.ref, party_key: it.party_key, party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm,
            distributor: it.distributor, flute: it.flutes.join(' / '), bucket: b, location_id: loc, location_name: e.locName(w, loc), inward_date: s.date, age_days: age, pcs: s.n, cbm: fix((it.length_mm * it.width_mm * it.thickness_mm * s.n) / 1e9), category: ageCat(age), age_group: ageGroup(age), location_code: e.locCode(w, loc), orders: [], resin: '' });
        }); }); });
      });
      all.forEach(function (r) { parties[r.party_key === e.GENERAL_KEY ? GEN : r.party_key] = r.party_name; if (!f.party || r.party_key === (f.party === GEN ? e.GENERAL_KEY : f.party)) if (r.model_name) models[r.model_name] = 1; locs[r.location_id || NONE] = 1; });
      var toks = VGS.util.key(f.q).split(' ').filter(Boolean);
      var rows = all.filter(function (r) {
        if (f.party && r.party_key !== (f.party === GEN ? e.GENERAL_KEY : f.party)) return false; if (f.model && r.model_name !== f.model) return false; if (f.type && r.component !== f.type) return false; if (f.status && r.bucket !== f.status) return false;
        if (f.location && (f.location === NONE ? r.location_id !== '' : r.location_id !== f.location)) return false; if (f.age_group && (f.age_group === '0-30' ? r.age_days > 30 : r.age_group !== f.age_group)) return false;
        if (toks.length) { var h = e.hay(r) + ' ' + VGS.util.key(r.batch_ref + ' ' + r.bucket + ' ' + r.category + ' ' + r.inward_date); for (var i = 0; i < toks.length; i++) if (h.indexOf(toks[i]) < 0) return false; } return true;
      });
      e.sortRows(rows);
      rows = rows.map(function (r, i) { r._i = i; return r; }).sort(function (a, b) { return (b.age_days - a.age_days) || (a._i - b._i); });   // oldest lots first, otherwise the register order
      var k = { total_pcs: 0, total_cbm: 0, over30_pcs: 0, over60_pcs: 0, over90_pcs: 0, buckets: { Normal: { pcs: 0, cbm: 0 }, Attention: { pcs: 0, cbm: 0 }, Warning: { pcs: 0, cbm: 0 }, Critical: { pcs: 0, cbm: 0 } } };   // buckets are mutually exclusive; the over-30/60/90 figures are cumulative thresholds
      rows.forEach(function (r) { k.total_pcs += r.pcs; k.total_cbm += r.cbm; k.buckets[r.category].pcs += r.pcs; k.buckets[r.category].cbm += r.cbm; if (r.age_days > 30) k.over30_pcs += r.pcs; if (r.age_days > 60) k.over60_pcs += r.pcs; if (r.age_days > 90) k.over90_pcs += r.pcs; }); k.total_cbm = fix(k.total_cbm); Object.keys(k.buckets).forEach(function (c) { k.buckets[c].cbm = fix(k.buckets[c].cbm); });
      return { today: L.today, filters: f, kpi: k, rows: rows, unreconciled_pcs: L.unreconciled, generated_at: ctx.now(),
        options: { parties: Object.keys(parties).map(function (x) { return { key: x, name: parties[x] }; }).sort(function (a, b) { return a.key === GEN ? 1 : b.key === GEN ? -1 : cmp(a.name.toLowerCase(), b.name.toLowerCase()); }), models: Object.keys(models).sort(function (a, b) { return cmp(a.toLowerCase(), b.toLowerCase()); }),
          locations: e.activeLocs(w).concat(e.locRows(w).filter(function (l) { return l.status !== 'Active' && locs[l.location_id]; }).map(function (l) { return { location_id: l.location_id, location_name: l.location_name + ' (inactive)', location_code: l.location_code }; })), has_unassigned: !!locs[NONE] } };
    });

    /** One lot: where it came from, where its pieces are now, and everything that has happened to it. */
    reg('fgg.batch', false, function (ctx, user, p) {
      var e = E(), sid = S(p.stock_id, 600), batch = S(p.batch_ref, 120), L = lotWorld(ctx), it = L.w.idents[sid];
      if (!it || !L.pools[sid]) throw VGS.Err('NOT_FOUND', 'That stock line was not found.');
      var now = [], date = '', src = '', origin = '';
      ['Non-Packed', 'Packed'].forEach(function (b) { var pl = L.pools[sid][b]; Object.keys(pl).forEach(function (loc) { pl[loc].forEach(function (s) { if (s.batch === batch && s.n > 0) { now.push({ bucket: b, location_id: loc, location_name: e.locName(L.w, loc), pcs: s.n }); date = s.date; src = s.src; origin = s.ref; } }); }); });
      var h = L.hist.filter(function (x) { return x.stock_id === sid && x.batch === batch; });
      if (!h.length && !now.length) throw VGS.Err('NOT_FOUND', 'That lot was not found.');
      if (!date && h.length) { date = dayOf(h[0].ts); }
      h.sort(function (a, b) { return cmp(a.ts, b.ts); });
      var rem = now.reduce(function (s, x) { return s + x.pcs; }, 0), age = date ? Math.max(0, daysBetween(date, L.today)) : 0;
      return { stock_id: sid, batch_ref: batch, party_name: it.party_name, model_name: it.model_name, component: it.component, length_mm: it.length_mm, width_mm: it.width_mm, thickness_mm: it.thickness_mm, distributor: it.distributor, flute: it.flutes.join(' / '),
        inward_date: date, age_days: age, category: ageCat(age), source: src, origin_ref: origin, remaining_pcs: rem, remaining_cbm: fix((it.length_mm * it.width_mm * it.thickness_mm * rem) / 1e9), positions: now, history: h, today: L.today };
    });

    /* ================================================================ BLIND STOCK VERIFICATION ================================================================ */
    /** The week's position: how many verifications are complete (counted by completion time, Monday-Sunday IST), when the next one may start, and whether last week was missed. */
    function cfgGet(ctx, key) { var r = T(ctx, 'FG_Config').all().filter(function (x) { return x.key === key; })[0]; return r ? String(r.cfg_value) : ''; }
    function vstate(ctx, forWho) {
      var now = ctx.now(), today = dayOf(now), ws = weekStart(today), we = addDays(ws, 6), vs = T(ctx, 'FG_Verifications').all();
      var done = vs.filter(function (v) { return v.status === 'Completed'; }).sort(function (a, b) { return cmp(a.completed_at, b.completed_at); });
      function inWeek(w0) { return done.filter(function (v) { return weekStart(dayOf(v.completed_at)) === w0; }); }
      var cur = inWeek(ws), prevWs = addDays(ws, -7), prev = inWeek(prevWs), startCfg = cfgGet(ctx, 'verification_start'), first = vs.slice().sort(function (a, b) { return cmp(a.started_at, b.started_at); })[0];
      var trackFrom = startCfg && isDate(startCfg) ? weekStart(startCfg) : (first ? addDays(weekStart(dayOf(first.started_at)), 7) : '');   // by default the go-live week itself is not held against anyone
      var overdue = !!trackFrom && trackFrom <= prevWs && prev.length < G.WEEK_REQUIRED;
      var status = cur.length >= G.WEEK_REQUIRED ? 'Weekly Verification Completed' : overdue ? 'Overdue' : 'Verification Pending';
      var next = cur.length === 1 ? plusHours(cur[0].completed_at, G.GAP_HOURS) : '', weekEnd = we + 'T23:59:59+05:30', latestFirst = plusHours(weekEnd, -G.GAP_HOURS), block = '', atRisk = false, level = 'ok';
      if (cur.length >= G.WEEK_REQUIRED) block = 'Both verifications for this week are already complete.';
      else if (cur.length === 1 && ms(now) < ms(next)) block = 'The second verification can start after ' + next.slice(0, 10) + ' ' + next.slice(11, 16) + ' (72 hours after the first).';
      if (cur.length === 0) { atRisk = ms(now) > ms(latestFirst); if (!atRisk && dow(today) >= 2) level = 'due_soon'; }
      else if (cur.length === 1) { atRisk = ms(next) > ms(weekEnd); if (!atRisk && ms(now) >= ms(next) && dow(today) >= 5) level = 'due_soon'; }
      if (atRisk) level = 'at_risk';
      var hint = status === 'Weekly Verification Completed' ? '' : cur.length === 0
        ? (atRisk ? 'Two verifications 72 hours apart can no longer fit in this week.' : 'Complete the first verification by Thursday ' + latestFirst.slice(0, 10) + ' so the second can follow 72 hours later this week.')
        : (atRisk ? 'The second verification cannot be completed within this week.' : (block ? block : 'The second verification can be started now.'));
      var out = { today: today, week_start: ws, week_end: we, week_label: ws + ' to ' + we, status: status, level: level, hint: hint, can_start: !block, block_reason: block, next_allowed_at: next, track_from: trackFrom };
      out.done_this_week = cur.length; out.required = G.WEEK_REQUIRED;   // a plain count, safe for the storekeeper: it says nothing about stock
      if (forWho === 'supervisor') { out.previous_week_done = prev.length; out.completed_this_week = cur.map(function (v) { return { verification_id: v.verification_id, completed_at: v.completed_at }; }); out.configured_start = startCfg; }
      return out;
    }
    function activeSession(ctx) { return T(ctx, 'FG_Verifications').all().filter(function (v) { return v.status === 'In Progress'; })[0] || null; }
    function linesOf(ctx, vid) { return T(ctx, 'FG_Verification_Lines').all().filter(function (l) { return l.verification_id === vid; }).sort(function (a, b) { return a.vline_seq - b.vline_seq; }); }
    function writeLines(ctx, vid, changed) {   // few changes: row by row; many: the session's lines are rewritten in one go
      var t = T(ctx, 'FG_Verification_Lines'), ids = Object.keys(changed);
      if (ids.length <= 12) ids.forEach(function (id) { t.save('line_id', changed[id]); });
      else { var keep = linesOf(ctx, vid).map(function (l) { return changed[l.line_id] || l; }); t.purge(function (l) { return l.verification_id === vid; }); t.insert(keep); }
    }
    function parseCount(v) { if (v === null || v === undefined) return null; if (typeof v === 'number') return isInt(v) && v >= 0 ? v : NaN; var s = String(v).trim(); if (s === '') return null; return /^\d{1,9}$/.test(s) ? Number(s) : NaN; }
    function needActive(ctx, vid) {
      var v = vid ? T(ctx, 'FG_Verifications').all().filter(function (x) { return x.verification_id === vid; })[0] : activeSession(ctx);
      if (!v) throw VGS.Err('NOT_FOUND', vid ? 'That verification was not found.' : 'No verification is in progress. Start a verification first.');
      if (v.status !== 'In Progress') throw VGS.Err('CONFLICT', 'This verification is ' + v.status.toLowerCase() + ' and its count is locked.');
      return v;
    }
    function cbmOf(spec, pcs) { return fix((spec.length_mm * spec.width_mm * spec.thickness_mm * pcs) / 1e9); }
    /** The sizes a new, unlisted count may be entered against: the customer / model masters (and any size for General Stock). */
    function masters(ctx) {
      var cust = {}; T(ctx, 'Customers').all().forEach(function (c) { if (c.status !== 'Inactive') cust[c.customer_id] = c; });
      var pads = {}; T(ctx, 'Model_Pad_Specs').all().forEach(function (p) { (pads[p.spec_id + '#' + p.spec_version] = pads[p.spec_id + '#' + p.spec_version] || []).push(p); });
      var sizes = []; T(ctx, 'Customer_Model_Specs').all().forEach(function (s) {
        if (s.status !== 'Active' || !cust[s.customer_id]) return;
        (pads[s.spec_id + '#' + s.version] || []).forEach(function (p) { sizes.push({ party_key: s.customer_id, party_name: cust[s.customer_id].customer_name, model_name: s.model_name, resin: s.resin_type || '', component: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor: String(p.distributor_mm) }); });
      });
      var fl = {}; T(ctx, 'Cutting_Entries').all().forEach(function (h) { if (h.flute) fl[h.flute] = 1; });
      return { parties: Object.keys(cust).map(function (k) { return { key: k, name: cust[k].customer_name }; }).sort(function (a, b) { return cmp(a.name.toLowerCase(), b.name.toLowerCase()); }), sizes: sizes, flutes: Object.keys(fl).sort() };
    }

    reg('fgv.status', false, function (ctx, user) {
      var sup = user.role === 'Admin' || user.role === 'Planning', st = vstate(ctx, sup ? 'supervisor' : ''), a = activeSession(ctx);
      st.active = a ? { verification_id: a.verification_id, started_at: a.started_at, started_by: a.started_by, stale: ms(ctx.now()) - ms(a.started_at) > G.STALE_HOURS * 3600000 } : null;
      st.can_review = sup; st.can_configure = user.role === 'Admin';
      st.recent = T(ctx, 'FG_Verifications').all().sort(function (a, b) { return cmp(b.started_at, a.started_at); }).slice(0, 5).map(function (v) { return { verification_id: v.verification_id, status: v.status, started_at: v.started_at, started_by: v.started_by, completed_at: v.completed_at, completed_by: v.completed_by, lines_total: v.lines_total }; });   // no counts of differences, ever
      return st;
    });

    reg('fgv.start', false, function (ctx, user) {
      return ctx.lock.run(function () {
        var e = E(), tV = T(ctx, 'FG_Verifications'), a = activeSession(ctx), now = ctx.now();
        if (a) {
          if (ms(now) - ms(a.started_at) <= G.STALE_HOURS * 3600000) return { verification_id: a.verification_id, resumed: true };
          tV.save('verification_id', Object.assign({}, a, { status: 'Abandoned', abandoned_note: 'Not submitted within ' + G.STALE_HOURS + ' hours; replaced by a new count on ' + now, version: a.version + 1 }));
          audit(ctx, user, 'FGVerification', a.verification_id, [{ action: 'FGV_ABANDON', field: 'Verification', from: 'In Progress', to: 'Abandoned', reason: 'Not submitted within ' + G.STALE_HOURS + ' hours' }]);
        }
        var st = vstate(ctx, ''); if (!st.can_start) throw VGS.Err('CONFLICT', st.block_reason);
        var w = e.world(ctx), rows = e.sortRows(e.buildRows(w)), id = X.id(ctx, 'FGV', 'FGV', true), lines = [], seq = 0;
        rows.forEach(function (r) {
          [['Non-Packed', r.nonpacked_pcs], ['Packed', r.packed_pcs]].forEach(function (b) {
            if (!(b[1] > 0)) return; seq++;
            lines.push({ line_id: id + '-L' + ('000' + seq).slice(-4), verification_id: id, vline_seq: seq, kind: 'Listed', stock_id: r.stock_id, party_key: r.party_key, party_name: r.party_name, model_name: r.model_name, component: r.component, length_mm: r.length_mm, width_mm: r.width_mm, thickness_mm: r.thickness_mm,
              distributor: r.distributor, flute: r.flute, bucket: b[0], location_id: r.location_id, location_name: r.location_name, snapshot_pcs: b[1], counted: '', actual_pcs: 0, erp_pcs: 0, move_after: 0, diff_pcs: 0, diff_cbm: 0, result: '', possible_match: '', created_by: user.name, created_at: now, updated_at: now });
          });
        });
        if (!lines.length) throw VGS.Err('CONFLICT', 'There is no Finished Goods stock in the system to verify. Stock that exists physically is entered with Add Unlisted Stock once a verification has started — but there is nothing listed, so record it as a stock correction first.');
        var ws = st.week_start;
        tV.insert([{ verification_id: id, status: 'In Progress', week_start: ws, week_label: st.week_label, started_at: now, started_by: user.name, started_by_id: user.user_id, completed_at: '', completed_by: '', completed_by_id: '', locked: '', submit_request_id: '', lines_total: lines.length, lines_matched: 0, lines_short: 0, lines_excess: 0,
          lines_unlisted: 0, shortage_pcs: 0, excess_pcs: 0, diff_pcs: 0, diff_cbm: 0, abandoned_note: '', version: 1 }]);
        T(ctx, 'FG_Verification_Lines').insert(lines);
        audit(ctx, user, 'FGVerification', id, [{ action: 'FGV_START', field: 'Verification', from: '', to: 'In Progress, ' + lines.length + ' stock lines, system snapshot taken ' + now, reason: '' }]);
        return { verification_id: id, resumed: false, lines: lines.length };
      });
    });

    /** What the storekeeper sees: the stock lines to count and nothing else. The system quantity, the snapshot and every difference stay on the server. */
    function sheetLine(l) { return { line_id: l.line_id, seq: l.vline_seq, kind: l.kind, label: l.kind === 'Unlisted' ? 'Unlisted Physical Stock' : '', party_name: l.party_name, model_name: l.model_name, component: l.component, length_mm: l.length_mm, width_mm: l.width_mm, thickness_mm: l.thickness_mm,
      distributor: l.distributor, flute: l.flute, location_id: l.location_id, location_name: l.location_name, bucket: l.bucket, counted: l.counted === 'Yes', actual_pcs: l.counted === 'Yes' ? l.actual_pcs : null }; }
    reg('fgv.sheet', false, function (ctx, user, p) {
      var e = E(), v = needActive(ctx, S(p.verification_id, 60)), w = e.world(ctx), lines = linesOf(ctx, v.verification_id).map(sheetLine), m = masters(ctx);
      var listed = lines.filter(function (l) { return l.kind === 'Listed'; }), counted = lines.filter(function (l) { return l.counted; }).length;
      return { verification_id: v.verification_id, started_at: v.started_at, lines: lines, total: lines.length, counted: counted, remaining: lines.length - counted, listed_total: listed.length,
        options: { parties: m.parties, sizes: m.sizes, flutes: m.flutes, locations: e.activeLocs(w), buckets: ['Non-Packed', 'Packed'] } };
    });

    reg('fgv.save', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var v = needActive(ctx, S(p.verification_id, 60)), errs = [], list = Array.isArray(p.counts) ? p.counts : [], byId = {}, changed = {}, now = ctx.now();
        linesOf(ctx, v.verification_id).forEach(function (l) { byId[l.line_id] = l; });
        list.forEach(function (c, i) {
          var l = byId[S(c.line_id, 80)]; if (!l) { X.err(errs, 'counts[' + i + '].line_id', 'That line is not part of this verification.'); return; }
          var n = parseCount(c.actual_pcs); if (n !== null && isNaN(n)) { X.err(errs, 'line:' + l.line_id, 'Enter a whole number of pieces, 0 or more (no fractions, no minus).'); return; }
          changed[l.line_id] = Object.assign({}, l, n === null ? { counted: '', actual_pcs: 0, updated_at: now } : { counted: 'Yes', actual_pcs: n, updated_at: now });
        });
        _checkErrs(errs); writeLines(ctx, v.verification_id, changed);
        return { saved: Object.keys(changed).length };
      });
    });

    reg('fgv.add_unlisted', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var e = E(), v = needActive(ctx, S(p.verification_id, 60)), errs = [], er = function (path, msg) { X.err(errs, path, msg); }, w = e.world(ctx), now = ctx.now(), m = masters(ctx);
        var pkey = S(p.party_key, 160), general = pkey === GEN, comp = S(p.component, 10), L = num(p.length_mm), W = num(p.width_mm), H = num(p.thickness_mm), bucket = S(p.bucket, 12), model = S(p.model_name, 120), flute = S(p.flute, 40), dist = S(p.distributor, 20), res = '';
        if (!pkey) er('party_key', 'Choose the party (or General Stock / Unallocated).');
        var party = general ? null : m.parties.filter(function (x) { return x.key === pkey; })[0]; if (pkey && !general && !party) er('party_key', 'That party is not in the customer master.');
        if (['Back', 'Side'].indexOf(comp) < 0) er('component', 'Choose Back or Side.');
        [['length_mm', L], ['width_mm', W], ['thickness_mm', H]].forEach(function (d) { if (!(d[1] > 0) || d[1] > 100000) er(d[0], 'Enter the size in mm (more than 0).'); });
        if (['Packed', 'Non-Packed'].indexOf(bucket) < 0) er('bucket', 'Choose Packed or Non-Packed.');
        var n = parseCount(p.actual_pcs); if (n === null || isNaN(n) || n < 1) er('actual_pcs', 'Enter the physical pieces found (a whole number, at least 1).');
        var loc = locOf(w, p.location_id, true, 'location_id', 'stock location', er);
        if (!general && party && !errs.length) {
          if (!model) er('model_name', 'Choose the model.');
          else { var hit = m.sizes.filter(function (s) { return s.party_key === pkey && s.model_name === model && s.component === comp && s.length_mm === L && s.width_mm === W && s.thickness_mm === H; })[0];
            if (!hit) er('model_name', 'This model and size are not in the customer master for ' + party.name + '. Pick the size from the list, or use General Stock / Unallocated.'); else { dist = hit.distributor; res = hit.resin; } }
        } else if (general) { model = ''; if (dist !== '' && !(num(dist) >= 0)) er('distributor', 'Distributor must be a number of mm, 0 or more.'); if (!flute) er('flute', 'Enter the flute for General Stock.'); }
        _checkErrs(errs);
        var pk = general ? e.GENERAL_KEY : pkey, found = Object.keys(w.idents).map(function (k) { return w.idents[k]; }).filter(function (it) {
          return it.party_key === pk && it.component === comp && it.length_mm === L && it.width_mm === W && it.thickness_mm === H && (general ? (it.flute === flute && String(it.distributor) === String(dist)) : (it.model_name.split(' / ').indexOf(model) >= 0)); })[0];
        var sid = found ? found.stock_id : ['FG', e.clean(pk), e.clean(model), comp, L, W, H, e.clean(dist), e.clean(res), e.clean(general ? flute : '')].join('|');
        var spec = found || { stock_id: sid, party_key: pk, party_name: general ? F.GENERAL : party.name, model_name: model, component: comp, length_mm: L, width_mm: W, thickness_mm: H, distributor: dist, flutes: flute ? [flute] : [] };
        var mine = linesOf(ctx, v.verification_id), same = mine.filter(function (l) { return l.stock_id === sid && l.location_id === loc && l.bucket === bucket; })[0];
        if (same) { er('location_id', same.kind === 'Unlisted' ? 'This unlisted stock is already entered below. Edit its count there.' : 'This stock line is already on the count sheet at ' + same.location_name + ' (' + bucket + '). Enter the pieces on that line instead.'); _checkErrs(errs); }
        var notes = [], rmap = rowMap(e.buildRows(w));
        mine.forEach(function (l) { if (l.kind === 'Listed' && l.stock_id === sid) notes.push('Same product is on the sheet at ' + l.location_name + ' (' + l.bucket + ')'); });
        Object.keys(rmap).forEach(function (k) { var r = rmap[k]; if (r.stock_id !== sid) return; if (r.nonpacked_pcs > 0 && !(r.location_id === loc && bucket === 'Non-Packed') && !mine.some(function (l) { return l.stock_id === sid && l.location_id === r.location_id && l.bucket === 'Non-Packed'; })) notes.push('System shows this product Non-Packed at ' + r.location_name);
          if (r.packed_pcs > 0 && !(r.location_id === loc && bucket === 'Packed') && !mine.some(function (l) { return l.stock_id === sid && l.location_id === r.location_id && l.bucket === 'Packed'; })) notes.push('System shows this product Packed at ' + r.location_name); });
        var seq = mine.reduce(function (s, l) { return Math.max(s, l.vline_seq); }, 0) + 1, lid = v.verification_id + '-L' + ('000' + seq).slice(-4);
        T(ctx, 'FG_Verification_Lines').insert([{ line_id: lid, verification_id: v.verification_id, vline_seq: seq, kind: 'Unlisted', stock_id: sid, party_key: pk, party_name: spec.party_name, model_name: spec.model_name, component: comp, length_mm: L, width_mm: W, thickness_mm: H, distributor: String(spec.distributor), flute: flute || (spec.flutes || []).join(' / '),
          bucket: bucket, location_id: loc, location_name: e.locName(w, loc), snapshot_pcs: 0, counted: 'Yes', actual_pcs: n, erp_pcs: 0, move_after: 0, diff_pcs: 0, diff_cbm: 0, result: '', possible_match: notes.join('; '), created_by: user.name, created_at: now, updated_at: now }]);
        audit(ctx, user, 'FGVerification', v.verification_id, [{ action: 'FGV_UNLISTED_ADD', field: 'Unlisted Physical Stock', from: '', to: bucket + ' ' + specText(spec) + ' at ' + e.locName(w, loc), reason: '' }]);
        return { line: sheetLine({ line_id: lid, vline_seq: seq, kind: 'Unlisted', party_name: spec.party_name, model_name: spec.model_name, component: comp, length_mm: L, width_mm: W, thickness_mm: H, distributor: String(spec.distributor), flute: flute, location_id: loc, location_name: e.locName(w, loc), bucket: bucket, counted: 'Yes', actual_pcs: n }) };
      });
    });

    reg('fgv.remove_unlisted', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var v = needActive(ctx, S(p.verification_id, 60)), id = S(p.line_id, 80), l = linesOf(ctx, v.verification_id).filter(function (x) { return x.line_id === id; })[0];
        if (!l) throw VGS.Err('NOT_FOUND', 'That line was not found.'); if (l.kind !== 'Unlisted') throw VGS.Err('CONFLICT', 'Only unlisted stock entries can be removed. Listed lines must be counted.');
        T(ctx, 'FG_Verification_Lines').purge(function (x) { return x.line_id === id; });
        audit(ctx, user, 'FGVerification', v.verification_id, [{ action: 'FGV_UNLISTED_REMOVE', field: 'Unlisted Physical Stock', from: l.bucket + ' ' + l.component + ' ' + l.length_mm + '×' + l.width_mm + '×' + l.thickness_mm, to: '', reason: 'Removed before submitting' }]);
        return { removed: id };
      });
    });

    reg('fgv.submit', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var e = E(), rid = S(p.request_id, 80), tV = T(ctx, 'FG_Verifications'), errs = [];
        if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
        var dup = tV.all().filter(function (x) { return x.submit_request_id === rid; })[0];
        if (dup) { var s0 = vstate(ctx, ''); return { verification_id: dup.verification_id, completed_at: dup.completed_at, week_status: s0.status, next_allowed_at: s0.next_allowed_at, replay: true }; }
        var v = needActive(ctx, S(p.verification_id, 60)), now = ctx.now(), byId = {}, lines = linesOf(ctx, v.verification_id);
        lines.forEach(function (l) { byId[l.line_id] = Object.assign({}, l); });
        (Array.isArray(p.counts) ? p.counts : []).forEach(function (c, i) {
          var l = byId[S(c.line_id, 80)]; if (!l) { X.err(errs, 'counts[' + i + '].line_id', 'That line is not part of this verification.'); return; }
          var n = parseCount(c.actual_pcs); if (n !== null && isNaN(n)) { X.err(errs, 'line:' + l.line_id, 'Enter a whole number of pieces, 0 or more (no fractions, no minus).'); return; }
          if (n === null) { l.counted = ''; l.actual_pcs = 0; } else { l.counted = 'Yes'; l.actual_pcs = n; }
        });
        _checkErrs(errs);
        var open = lines.filter(function (l) { return byId[l.line_id].counted !== 'Yes'; });
        if (open.length) { open.slice(0, 500).forEach(function (l) { X.err(errs, 'line:' + l.line_id, 'Enter the physical count for this line (type 0 if there is none).'); }); throw VGS.Err('VALIDATION', open.length + ' stock line' + (open.length === 1 ? ' has' : 's have') + ' not been counted. Every line must have a count; 0 is a valid count.', errs); }
        var st = vstate(ctx, ''); if (!st.can_start) throw VGS.Err('CONFLICT', st.block_reason);
        var w = e.world(ctx), rmap = rowMap(e.buildRows(w)), agg = { lines_total: lines.length, lines_matched: 0, lines_short: 0, lines_excess: 0, lines_unlisted: 0, shortage_pcs: 0, excess_pcs: 0, diff_pcs: 0, diff_cbm: 0 }, out = [];
        lines.forEach(function (l0) {
          var l = byId[l0.line_id], erp = l.kind === 'Unlisted' ? 0 : l.snapshot_pcs, live = qtyAt(rmap, l.stock_id, l.location_id, l.bucket), diff = l.actual_pcs - erp;
          l.erp_pcs = erp; l.move_after = live - l.snapshot_pcs; l.diff_pcs = diff; l.diff_cbm = cbmOf(l, diff); l.updated_at = now;
          if (l.kind === 'Unlisted') { l.result = 'Unlisted'; agg.lines_unlisted++; } else if (diff === 0) { l.result = 'Matched'; agg.lines_matched++; } else if (diff < 0) { l.result = 'Shortage'; agg.lines_short++; agg.shortage_pcs += -diff; } else { l.result = 'Excess'; agg.lines_excess++; agg.excess_pcs += diff; }
          agg.diff_pcs += diff; agg.diff_cbm += l.diff_cbm; out.push(l);
        });
        agg.diff_cbm = fix(agg.diff_cbm);
        var all = linesOf(ctx, v.verification_id), map = {}; out.forEach(function (l) { map[l.line_id] = l; }); T(ctx, 'FG_Verification_Lines').purge(function (l) { return l.verification_id === v.verification_id; }); T(ctx, 'FG_Verification_Lines').insert(all.map(function (l) { return map[l.line_id]; }));
        var rec = Object.assign({}, v, agg, { status: 'Completed', completed_at: now, completed_by: user.name, completed_by_id: user.user_id, locked: 'Yes', submit_request_id: rid, week_start: weekStart(dayOf(now)), week_label: weekStart(dayOf(now)) + ' to ' + addDays(weekStart(dayOf(now)), 6), version: v.version + 1 });
        tV.save('verification_id', rec);
        audit(ctx, user, 'FGVerification', v.verification_id, [{ action: 'FGV_SUBMIT', field: 'Verification', from: 'In Progress', to: 'Completed, ' + lines.length + ' lines counted and locked', reason: '' }]);
        var s1 = vstate(ctx, '');
        return { verification_id: v.verification_id, completed_at: now, week_status: s1.status, next_allowed_at: s1.next_allowed_at };
      });
    });

    /* ---- supervisor side: results, discrepancies, history ---- */
    function reconOf(lines, adjs) {
      var disc = lines.filter(function (l) { return l.result && l.result !== 'Matched'; });
      if (!disc.length) return { status: 'No discrepancy', open: 0, pending: 0, adjusted: 0 };
      var n = { open: 0, pending: 0, adjusted: 0 };
      disc.forEach(function (l) { var a = adjs.filter(function (x) { return x.verification_line_id === l.line_id && isLiveAdj(adjs, x); })[0]; if (!a) n.open++; else if (a.status === 'Approved') n.adjusted++; else n.pending++; });
      var s = n.open === disc.length ? 'Open' : (n.open === 0 && n.pending === 0) ? 'Reconciled' : (n.open === 0 ? 'Pending approval' : 'Partially reconciled');
      return { status: s, open: n.open, pending: n.pending, adjusted: n.adjusted };
    }
    function headView(v, rec) { return { verification_id: v.verification_id, status: v.status, week_start: v.week_start, week_label: v.week_label, started_at: v.started_at, started_by: v.started_by, completed_at: v.completed_at, completed_by: v.completed_by, lines_total: v.lines_total, lines_matched: v.lines_matched, lines_short: v.lines_short,
      lines_excess: v.lines_excess, lines_unlisted: v.lines_unlisted, shortage_pcs: v.shortage_pcs, excess_pcs: v.excess_pcs, diff_pcs: v.diff_pcs, diff_cbm: v.diff_cbm, locked: v.locked === 'Yes', reconciliation: rec ? rec.status : '', abandoned_note: v.abandoned_note }; }

    reg('fgv.review', false, function (ctx, user, p) {
      var vs = T(ctx, 'FG_Verifications').all(), id = S(p.verification_id, 60), v = id ? vs.filter(function (x) { return x.verification_id === id; })[0] : vs.filter(function (x) { return x.status === 'Completed'; }).sort(function (a, b) { return cmp(b.completed_at, a.completed_at); })[0];
      if (!v) { if (id) throw VGS.Err('NOT_FOUND', 'That verification was not found.'); return { verification: null, lines: [] }; }
      var adjs = T(ctx, 'FG_Adjustments').all(), lines = linesOf(ctx, v.verification_id), done = v.status === 'Completed';
      var rows = lines.map(function (l) {
        var a = adjs.filter(function (x) { return x.verification_line_id === l.line_id && isLiveAdj(adjs, x); })[0], disc = done && l.result && l.result !== 'Matched';
        return { line_id: l.line_id, stock_id: l.stock_id, location_id: l.location_id, kind: l.kind, label: l.kind === 'Unlisted' ? 'Unlisted Physical Stock' : '', party_name: l.party_name, model_name: l.model_name, component: l.component, length_mm: l.length_mm, width_mm: l.width_mm, thickness_mm: l.thickness_mm, distributor: l.distributor, flute: l.flute,
          location_name: l.location_name, bucket: l.bucket, erp_pcs: done ? l.erp_pcs : null, actual_pcs: l.counted === 'Yes' ? l.actual_pcs : null, diff_pcs: done ? l.diff_pcs : null, diff_cbm: done ? l.diff_cbm : null, result: l.result || (done ? '' : 'In progress'), move_after: done ? l.move_after : null,
          possible_match: l.possible_match, adjustment: a ? { adj_id: a.adj_id, status: a.status, type: a.txn_type, pcs: a.pcs } : null, adjustment_state: !disc ? '' : a ? (a.status === 'Approved' ? 'Adjusted' : 'Pending approval') : 'Open' };
      });
      var rec = done ? reconOf(lines, adjs) : null, unl = 0; lines.forEach(function (l) { if (l.kind === 'Unlisted') unl += l.actual_pcs; });
      return { verification: Object.assign(headView(v, rec), { snapshot_at: v.started_at, unlisted_pcs: unl, open_lines: rec ? rec.open : 0, can_adjust: user.role === 'Admin' || user.role === 'Planning' }), lines: rows };
    });

    reg('fgv.history', false, function (ctx) {
      var vs = T(ctx, 'FG_Verifications').all(), adjs = T(ctx, 'FG_Adjustments').all(), allLines = T(ctx, 'FG_Verification_Lines').all(), st = vstate(ctx, 'supervisor'), byWeek = {};
      var done = vs.filter(function (v) { return v.status === 'Completed'; }).sort(function (a, b) { return cmp(a.completed_at, b.completed_at); }), cyc = {};
      done.forEach(function (v) { var wk = weekStart(dayOf(v.completed_at)); cyc[v.verification_id] = (byWeek[wk] = (byWeek[wk] || 0) + 1); });
      var rows = vs.slice().sort(function (a, b) { return cmp(b.started_at, a.started_at); }).map(function (v) {
        var rec = v.status === 'Completed' ? reconOf(allLines.filter(function (l) { return l.verification_id === v.verification_id; }), adjs) : null;
        var locs = {}; allLines.forEach(function (l) { if (l.verification_id === v.verification_id) locs[l.location_id ? l.location_name : 'Unassigned'] = 1; });
        return Object.assign(headView(v, rec), { cycle: cyc[v.verification_id] || 0, locations: Object.keys(locs).sort() });
      });
      var weeks = [], cur = st.track_from;
      while (cur && cur <= st.week_start) { var n = byWeek[cur] || 0; weeks.push({ week_start: cur, week_label: cur + ' to ' + addDays(cur, 6), done: n, met: n >= G.WEEK_REQUIRED, current: cur === st.week_start }); cur = addDays(cur, 7); }
      return { rows: rows, weeks: weeks.reverse(), status: st };
    });

    reg('fgv.config', false, function (ctx, user, p) {
      return ctx.lock.run(function () {
        var d = S(p.verification_start, 10), today = X.today(ctx), errs = [];
        if (!isDate(d)) X.err(errs, 'verification_start', 'Enter the date weekly verification tracking starts from.'); else if (d > today) X.err(errs, 'verification_start', 'The start date cannot be in the future.'); _checkErrs(errs);
        var t = T(ctx, 'FG_Config'), cur = t.all().filter(function (x) { return x.key === 'verification_start'; })[0], rec = { key: 'verification_start', cfg_value: d, updated_by: user.name, updated_at: ctx.now() };
        if (cur) t.save('key', rec); else t.insert([rec]);
        audit(ctx, user, 'FGConfig', 'verification_start', [{ action: 'FGV_CONFIG', field: 'Verification tracking starts', from: cur ? cur.cfg_value : '', to: d, reason: '' }]);
        return vstate(ctx, 'supervisor');
      });
    });
  }
  VGS.modules = VGS.modules || [];
  VGS.modules.push(register);
})();
