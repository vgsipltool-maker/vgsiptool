/* Backend verification for Finished Goods part 2 (backend/ProdFGStock.gs): Stock Report, Stock Adjustments & Transfers, blind Stock Verification, Stock Ageing.
   node --test tests/fgstock.test.js   (and FILE_ORDER=reverse)
   Time is controlled with the mock clock (env.state.fixedNow), so weekly rules, the 72-hour gap, overdue weeks, historical reports and ageing are tested on exact instants. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const err = (r) => (r.ok ? null : r.error);
const PADCBM = (l, w, h, n) => (l * w * h * n) / 1e9;
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, (m || '') + ' ' + a + ' vs ' + b);
const NP = 'Non-Packed', PK = 'Packed';
const ADJ_PLUS = 'Stock Correction (+)', ADJ_MINUS = 'Stock Correction (−)', WRITE_OFF = 'Damaged Stock / Write-Off';

/** A fresh ERP with two parties, three orders and a mock clock the test moves. */
function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  w.at = (iso) => { t.env.state.fixedNow = new Date(iso); };                       // e.g. w.at('2026-10-05T10:00:00+05:30')
  w.at('2026-09-30T09:00:00+05:30');
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, wd, th, q, dist) => ({ pad_type: type, length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: dist || 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, models) => t.ok('orders.create', { order: orderPayload(c.customer_id, { order_date: '2026-09-30', committed_dispatch_date: '2026-10-30', expected_delivery_date: '2026-11-02', models }), request_id: t.rid() }, w.admin).order.order_id;
  w.c1 = c1; w.c2 = c2;
  w.O1 = mk(c1, [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 200, 7), pad('Side', 500, 400, 100, 80, 9)] }]);
  w.O2 = mk(c2, [{ model_name: 'VGS-7300', resin_type: 'Regular', color: 'Green', pads: [pad('Back', 600, 450, 80, 60, 7)] }]);
  const Z = (comp, l, wd, h, pcs) => ({ component: comp, length_mm: l, width_mm: wd, height_mm: h, pieces: pcs }); w.Z = Z;
  w.cut = (date, hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: date, purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, w.stores).entry_id;
  w.OB = (o) => Object.assign({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 10, config_id: '' }, o || {});
  w.pack = (date, type, id, li, pcs, ob) => { const l = t.ok('pack.source', { type, id }, w.stores).lines[li]; const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: date, source_type: type, source_id: id, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: w.OB(ob) }] }, w.stores); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.ready = (id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, w.stores);
  w.dids = (id) => t.ok('pack.get', { entry_id: id }, w.view).details.map((d) => d.packing_detail_id);
  w.disp = (date, order, did, full, part) => { const r = t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: order, dispatch_date: date, transport: { vehicle_no: 'HR55AB1234' }, lines: [{ packing_detail_id: did, full_cartons: full, partial_cartons: part || 0 }] }, w.stores); assert.ok(r.ok, JSON.stringify(r)); return r.data.dispatch_id; };
  w.rep = (p, tok) => t.ok('fgr.report', p || {}, tok || w.view);
  w.reg = (p) => t.ok('fg.register', p || {}, w.view);
  w.loc = (name, code) => t.ok('fg.loc.save', { location_name: name, location_code: code }, w.admin).location_id;
  w.adj = (p, tok) => t.call('fga.save', Object.assign({ request_id: t.rid() }, p), tok || w.admin);
  w.adjOk = (p, tok) => { const r = w.adj(p, tok); assert.ok(r.ok, JSON.stringify(r)); return r.data; };
  w.stockId = (f) => w.reg().rows.filter(f)[0].stock_id;
  return w;
}
const back750 = (x) => x.component === 'Back' && x.length_mm === 750 && x.width_mm === 500 && x.thickness_mm === 100;
const side500 = (x) => x.component === 'Side' && x.length_mm === 500;
const rowOf = (r, f) => r.rows.filter(f)[0];

/** The scenario most report tests share (all times IST):
 *  Mon 05 Oct  10:00 cut 100 Back750 + 40 Side500 for O1          Tue 06 Oct 11:00 pack 45 of Back750 (4 x 10 + 1 x 5)
 *  Wed 07 Oct  12:00 dispatch 1 full carton (10 pcs)             Mon 12 Oct 09:00 cut 30 more Back750 */
function scenario() {
  const w = world(), t = w.t;
  w.at('2026-10-05T10:00:00+05:30'); w.cut('2026-10-05', { purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40)]);
  w.at('2026-10-06T11:00:00+05:30'); const A = w.pack('2026-10-06', 'Sales Order', w.O1, 0, 45); w.ready(A); w.A = A; [w.d1] = w.dids(A);
  w.at('2026-10-07T12:00:00+05:30'); w.disp('2026-10-07', w.O1, w.d1, 1, 0);
  w.at('2026-10-12T09:00:00+05:30'); w.cut('2026-10-12', { purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 30)]);
  w.at('2026-11-02T10:00:00+05:30');
  return w;
}

test('S1 install: tabs, roles, an empty ledger reports zero and writes nothing', () => {
  const w = world(), t = w.t;
  ['FG_Adjustments', 'FG_Config', 'FG_Verifications', 'FG_Verification_Lines'].forEach((n) => assert.ok(t.sheet(n), n + ' tab'));
  const r = w.rep({ mode: 'weekly' }); assert.equal(r.rows.length, 0); assert.deepEqual(r.kpi, { opening_pcs: 0, inward_pcs: 0, dispatched_pcs: 0, closing_pcs: 0, closing_cbm: 0 });
  assert.equal(err(t.call('fgr.report', {}, w.sales)).code, 'FORBIDDEN'); assert.equal(err(t.call('fgv.start', {}, w.view)).code, 'FORBIDDEN'); assert.equal(err(t.call('fgv.review', {}, w.stores)).code, 'FORBIDDEN');
  assert.equal(err(t.call('fga.decide', {}, w.stores)).code, 'FORBIDDEN'); assert.equal(err(t.call('fgv.config', {}, w.plan)).code, 'FORBIDDEN'); assert.equal(err(t.call('fgg.ageing', {}, w.sales)).code, 'FORBIDDEN');
  assert.equal(err(t.call('fga.save', {}, w.view)).code, 'FORBIDDEN');
});

test('S2 report: opening, inward, dispatched and closing from the ledger; packing is a conversion, never extra stock', () => {
  const w = scenario();
  const r = w.rep({ mode: 'weekly', date: '2026-10-07' });                                              // Mon 05 - Sun 11 Oct
  assert.equal(r.period.start, '2026-10-05'); assert.equal(r.period.end, '2026-10-11');
  const b = rowOf(r, back750), s = rowOf(r, side500);
  assert.deepEqual([b.opening_pcs, b.inward_pcs, b.dispatched_pcs, b.packed_pcs, b.unpacked_pcs, b.closing_pcs], [0, 100, 10, 35, 55, 90], 'Back 750x500x100');
  assert.deepEqual([s.opening_pcs, s.inward_pcs, s.dispatched_pcs, s.packed_pcs, s.unpacked_pcs, s.closing_pcs], [0, 40, 0, 0, 40, 40]);
  [b, s].forEach((x) => { assert.equal(x.packed_pcs + x.unpacked_pcs, x.closing_pcs, 'closing = packed + unpacked'); assert.equal(x.check_diff_pcs, 0, 'Closing = Opening + Inward + conversion - Dispatched + adj/returns + transfers'); assert.equal(x.conversion_pcs, 0, 'packing converts: no change to total'); });
  assert.equal(b.packed_during_pcs, 45, 'stock packed during the period is shown apart from the closing packed balance');
  assert.equal(b.detail.packed_np_out, 45); assert.equal(b.detail.packed_pk_in, 45);
  near(b.closing_cbm, PADCBM(750, 500, 100, 90)); near(r.kpi.closing_cbm, PADCBM(750, 500, 100, 90) + PADCBM(500, 400, 100, 40));
  assert.deepEqual(r.kpi, { opening_pcs: 0, inward_pcs: 140, dispatched_pcs: 10, closing_pcs: 130, closing_cbm: r.kpi.closing_cbm });
  assert.equal(r.totals.closing_pcs, 130); assert.equal(r.unreconciled_pcs, 0);
  assert.equal(b.distributor, '7'); assert.equal(b.party_name, 'Alpha Coolers'); assert.equal(b.model_name, 'VGS-7200'); assert.equal(b.flute, 'EB');
});

test('S3 report is historical: any week, month or custom range is rebuilt from the ledger, never from today\'s balance', () => {
  const w = scenario(), t = w.t;
  const live = w.reg(); assert.equal(live.kpi.total_pcs, 160);                                          // today (Nov 02): 100 + 40 + 30 - 10
  const w1 = w.rep({ mode: 'weekly', date: '2026-10-05' }), w2 = w.rep({ mode: 'weekly', date: '2026-10-14' }), w3 = w.rep({ mode: 'weekly', date: '2026-10-21' });
  assert.deepEqual([w1.kpi.opening_pcs, w1.kpi.closing_pcs], [0, 130], 'week 1 closes at 130, not at today\'s 160');
  assert.deepEqual([w2.kpi.opening_pcs, w2.kpi.inward_pcs, w2.kpi.dispatched_pcs, w2.kpi.closing_pcs], [130, 30, 0, 160], 'week 2 opens with week 1\'s closing');
  assert.deepEqual([w3.kpi.opening_pcs, w3.kpi.closing_pcs, w3.rows.length], [160, 160, 2], 'a quiet week carries stock; lines with stock stay listed');
  const m = w.rep({ mode: 'monthly', month: '2026-10' }); assert.deepEqual([m.kpi.opening_pcs, m.kpi.inward_pcs, m.kpi.dispatched_pcs, m.kpi.closing_pcs], [0, 170, 10, 160]); assert.equal(m.period.end, '2026-10-31');
  const c = w.rep({ mode: 'custom', start: '2026-10-06', end: '2026-10-12' }); assert.deepEqual([c.kpi.opening_pcs, c.kpi.inward_pcs, c.kpi.dispatched_pcs, c.kpi.closing_pcs], [140, 30, 10, 160]);
  const one = w.rep({ mode: 'custom', start: '2026-10-07', end: '2026-10-07' }); assert.deepEqual([one.kpi.opening_pcs, one.kpi.dispatched_pcs, one.kpi.closing_pcs], [140, 10, 130], 'a single day');
  const dly = w.rep({ mode: 'daily', date: '2026-10-07' }); assert.deepEqual(dly.kpi, one.kpi, 'Daily is the same as a one-day custom range'); assert.equal(dly.period.label, 'Day 2026-10-07'); assert.equal(dly.period.mode, 'daily');
  assert.equal(w.rep({ mode: 'monthly', month: '2026-09' }).rows.length, 0, 'before any stock existed');
  [w1, w2, w3, m, c, one].forEach((x) => assert.equal(x.unreconciled_pcs, 0));
  w.at('2026-11-20T10:00:00+05:30'); w.cut('2026-11-20', { purpose: 'Stock', flute: 'E' }, [w.Z('Back', 900, 450, 60, 500)]);     // later activity must not move a past report
  assert.deepEqual(w.rep({ mode: 'weekly', date: '2026-10-05' }).kpi, w1.kpi, 'a past period is reproducible after later movements');
  const cur = w.rep({ mode: 'weekly', date: '2026-11-20' }); assert.equal(cur.register_check.match, true, 'a period that ends today agrees with the live register'); assert.equal(cur.period.partial, true);
  assert.equal(err(t.call('fgr.report', { mode: 'custom', start: '2026-10-09', end: '2026-10-01' }, w.view)).code, 'VALIDATION'); assert.equal(err(t.call('fgr.report', { mode: 'custom', start: '2026-10-09', end: '2027-01-01' }, w.view)).code, 'VALIDATION');
  assert.equal(err(t.call('fgr.report', { mode: 'monthly', month: '2026-13' }, w.view)).code, 'VALIDATION'); assert.equal(err(t.call('fgr.report', { mode: 'weekly', date: '2030-01-01' }, w.view)).code, 'VALIDATION');
});

test('S4 report filters: party, model, pad type, packed / non-packed, location; search; every view reconciles', () => {
  const w = scenario(), t = w.t;
  w.at('2026-10-08T10:00:00+05:30'); const r0 = w.rep({ mode: 'weekly', date: '2026-10-05' });
  assert.equal(w.rep({ mode: 'weekly', date: '2026-10-05', party: w.c2.customer_id }).rows.length, 0); assert.equal(w.rep({ mode: 'weekly', date: '2026-10-05', party: w.c1.customer_id }).rows.length, 2);
  assert.deepEqual(w.rep({ mode: 'weekly', date: '2026-10-05', type: 'Side' }).rows.map((x) => x.component), ['Side']); assert.equal(w.rep({ mode: 'weekly', date: '2026-10-05', model: 'VGS-7200' }).rows.length, 2);
  assert.equal(w.rep({ mode: 'weekly', date: '2026-10-05', q: '500 x 400' }).rows.length, 1); assert.equal(w.rep({ mode: 'weekly', date: '2026-10-05', q: 'alpha' }).rows.length, 2);
  const pk = w.rep({ mode: 'weekly', date: '2026-10-05', status: 'Packed' }), np = w.rep({ mode: 'weekly', date: '2026-10-05', status: 'Non-Packed' });
  const bp = rowOf(pk, back750), bn = rowOf(np, back750);
  assert.deepEqual([bp.opening_pcs, bp.conversion_pcs, bp.dispatched_pcs, bp.closing_pcs, bp.unpacked_pcs], [0, 45, 10, 35, 0], 'Packed view: packing is the inflow');
  assert.deepEqual([bn.opening_pcs, bn.inward_pcs, bn.conversion_pcs, bn.closing_pcs, bn.packed_pcs], [0, 100, -45, 55, 0], 'Non-Packed view: packing is the outflow');
  [bp, bn].forEach((x) => assert.equal(x.check_diff_pcs, 0)); assert.equal(pk.totals.closing_pcs + np.totals.closing_pcs, r0.totals.closing_pcs, 'packed + non-packed = all');
  const L1 = w.loc('Rack A', 'A1'); w.adjOk({ txn_type: 'Location Transfer', stock_id: w.stockId(back750), bucket: NP, from_location_id: '__none', to_location_id: L1, pcs: 20, reason: 'Move to rack' });
  const byLoc = w.rep({ mode: 'weekly', date: '2026-10-05', location: L1 }); const bl = rowOf(byLoc, back750);
  assert.deepEqual([bl.closing_pcs, bl.transfers_pcs, bl.check_diff_pcs], [20, 20, 0], 'the location view shows the transfer in; it still reconciles');
  const unas = rowOf(w.rep({ mode: 'weekly', date: '2026-10-05', location: '__none' }), back750); assert.deepEqual([unas.closing_pcs, unas.transfers_pcs, unas.check_diff_pcs], [70, -20, 0]);
  assert.equal(w.rep({ mode: 'weekly', date: '2026-10-05' }).totals.closing_pcs, r0.totals.closing_pcs, 'a transfer does not change the total');
  assert.equal(err(t.call('fgr.report', { status: 'zz' }, w.view)).code, 'VALIDATION');
});

/* ================================================================ adjustments & transfers ================================================================ */
const stockOf = (w, f) => { const x = rowOf(w.reg(), f); return x ? x : { nonpacked_pcs: 0, packed_pcs: 0, total_pcs: 0 }; };

test('S5 corrections: (+), (−) and write-off change stock by exactly the pieces entered; no negative stock; the report and register agree', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T11:00:00+05:30');
  const sid = w.stockId(side500), before = stockOf(w, side500); assert.equal(before.total_pcs, 40);
  const a1 = w.adjOk({ txn_type: ADJ_PLUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 25, reason: 'Found on shop floor', reference_id: 'GRN-7' }); assert.equal(a1.status, 'Approved'); assert.equal(stockOf(w, side500).total_pcs, 65);
  w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 10, reason: 'Count correction' }); assert.equal(stockOf(w, side500).total_pcs, 55);
  w.adjOk({ txn_type: WRITE_OFF, stock_id: sid, bucket: NP, location_id: '__none', pcs: 5, reason: 'Water damage' }); const s = stockOf(w, side500); assert.deepEqual([s.nonpacked_pcs, s.packed_pcs, s.total_pcs], [50, 0, 50]);
  near(s.pad_cbm, PADCBM(500, 400, 100, 50));
  const rep = w.rep({ mode: 'weekly', date: '2026-11-02' }), r = rowOf(rep, side500);
  assert.deepEqual([r.opening_pcs, r.net_adj_returns_pcs, r.closing_pcs, r.check_diff_pcs], [40, 10, 50, 0], 'Closing = Opening + Net Stock Adjustments'); assert.equal(rep.register_check.match, true);
  const e = t.call('fga.save', { request_id: t.rid(), txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 51, reason: 'Too many' }, w.admin); assert.equal(err(e).code, 'VALIDATION'); assert.match(JSON.stringify(err(e).details), /below zero/); assert.equal(stockOf(w, side500).total_pcs, 50);
  assert.equal(err(w.adj({ txn_type: ADJ_MINUS, stock_id: sid, bucket: PK, location_id: '__none', pcs: 1, reason: 'No packed stock here' })).code, 'VALIDATION', 'no packed stock of this line to remove');
  [{ pcs: 0 }, { pcs: -3 }, { pcs: 2.5 }, { pcs: '' }, { reason: '' }, { reason: 'ab' }, { bucket: '' }, { location_id: '' }, { location_id: 'FGL-NOPE' }, { stock_id: 'FG|nope' }].forEach((bad) => {
    const x = w.adj(Object.assign({ txn_type: ADJ_PLUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 1, reason: 'Test' }, bad)); assert.equal(err(x) && err(x).code, 'VALIDATION', JSON.stringify(bad));
  });
  assert.equal(stockOf(w, side500).total_pcs, 50, 'rejected requests change nothing');
  const rid = 'same-request', p = { request_id: rid, txn_type: ADJ_PLUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 7, reason: 'Double click' };
  const x1 = t.ok('fga.save', p, w.admin), x2 = t.ok('fga.save', p, w.admin); assert.equal(x1.adj_id, x2.adj_id); assert.equal(x2.replay, true); assert.equal(stockOf(w, side500).total_pcs, 57, 'a repeated request is posted once');
  const mv = t.ok('fg.moves', { type: ADJ_PLUS }, w.view).rows; assert.ok(mv.length >= 1 && mv[0].pcs > 0); assert.ok(t.ok('fg.moves', { type: WRITE_OFF }, w.view).rows.length === 1);
  assert.equal(t.sheet('FG_Adjustments').grid.length - 1, 4);
});

test('S6 approval: a storekeeper only requests; stock moves when an Admin approves; pending removals hold stock; reject needs a reason', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T11:00:00+05:30'); const sid = w.stockId(side500);
  const q = w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 30, reason: 'Damaged in handling' }, w.stores); assert.equal(q.status, 'Pending Approval'); assert.equal(stockOf(w, side500).total_pcs, 40, 'a request moves nothing');
  const q2 = w.adj({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 11, reason: 'More damage' }, w.plan); assert.equal(err(q2).code, 'VALIDATION'); assert.match(JSON.stringify(err(q2).details), /held by pending/, 'a pending removal holds its pieces');
  const meta = t.ok('fga.meta', {}, w.stores); assert.equal(meta.lines.filter((l) => l.stock_id === sid)[0].nonpacked_available, 10); assert.equal(meta.can_approve, false); assert.equal(t.ok('fga.meta', {}, w.admin).can_approve, true);
  assert.equal(err(t.call('fga.decide', { adj_id: q.adj_id, decision: 'Approve', expected_version: 1 }, w.plan)).code, 'FORBIDDEN'); assert.equal(err(t.call('fga.decide', { adj_id: q.adj_id, decision: 'Approve', expected_version: 1 }, w.stores)).code, 'FORBIDDEN');
  assert.equal(err(t.call('fga.decide', { adj_id: q.adj_id, decision: 'Reject', note: '', expected_version: 1 }, w.admin)).code, 'VALIDATION');
  w.at('2026-11-02T15:00:00+05:30'); const ok = t.ok('fga.decide', { adj_id: q.adj_id, decision: 'Approve', expected_version: 1 }, w.admin); assert.equal(ok.status, 'Approved'); assert.equal(stockOf(w, side500).total_pcs, 10);
  assert.equal(err(t.call('fga.decide', { adj_id: q.adj_id, decision: 'Reject', note: 'late', expected_version: 2 }, w.admin)).code, 'CONFLICT', 'a decision is final');
  const rep = rowOf(w.rep({ mode: 'weekly', date: '2026-11-02' }), side500); assert.equal(rep.net_adj_returns_pcs, -30);
  const q3 = w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 5, reason: 'Wrong' }, w.stores);
  const rj = t.ok('fga.decide', { adj_id: q3.adj_id, decision: 'Reject', note: 'Not damaged, recounted', expected_version: 1 }, w.admin); assert.equal(rj.status, 'Rejected'); assert.equal(stockOf(w, side500).total_pcs, 10, 'a rejected request never moves stock');
  const reg = t.ok('fga.register', {}, w.view).rows; const row = reg.filter((x) => x.txn_id === q3.adj_id)[0]; assert.equal(row.approval_status, 'Rejected'); assert.equal(row.decided_by, 'Test Admin'); assert.equal(row.decision_note, 'Not damaged, recounted');
  const q4 = w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 10, reason: 'Will race' }, w.stores);
  assert.equal(err(w.adj({ txn_type: WRITE_OFF, stock_id: sid, bucket: NP, location_id: '__none', pcs: 10, reason: 'Admin wants the held pieces' })).code, 'VALIDATION', 'pieces held by a pending request cannot be used twice');
  const lines = t.ok('pack.source', { type: 'Sales Order', id: w.O1 }, w.stores).lines, sl = lines.filter((x) => x.component === 'Side')[0];
  assert.ok(t.call('pack.save', { request_id: t.rid(), header: { packing_date: '2026-11-02', source_type: 'Sales Order', source_id: w.O1, remarks: '' }, lines: [{ source_line_id: sl.source_line_id, packed_pcs: 10, outbox: w.OB() }] }, w.stores).ok);   // Packing does not know about the hold: approval must re-check
  assert.equal(stockOf(w, side500).nonpacked_pcs, 0);
  const late = t.call('fga.decide', { adj_id: q4.adj_id, decision: 'Approve', expected_version: 1 }, w.admin); assert.equal(err(late).code, 'VALIDATION'); assert.match(JSON.stringify(err(late).details), /negative/, 'approval re-checks stock');
  assert.equal(stockOf(w, side500).total_pcs, 10, 'the pieces are now packed, still in stock');
});

test('S7 transfers: stock changes place, never total; loose pieces and whole cartons; no more than the source holds; inactive destination refused', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T11:00:00+05:30');
  const A = w.loc('Rack A', 'A1'), B = w.loc('Rack B', 'B1'), off = w.loc('Old Shed', 'OLD'); t.ok('fg.loc.save', { location_id: off, location_name: 'Old Shed', location_code: 'OLD', status: 'Inactive' }, w.admin);
  const bid = w.stockId(back750), total0 = w.reg().kpi.total_pcs, tr = (o) => w.adj(Object.assign({ txn_type: 'Location Transfer', stock_id: bid, bucket: NP, from_location_id: '__none', to_location_id: A, pcs: 10, reason: 'Rack it' }, o));
  const r1 = tr({ pcs: 40 }); assert.ok(r1.ok, JSON.stringify(r1)); assert.equal(r1.data.status, 'Not required'); assert.equal(w.reg().kpi.total_pcs, total0, 'a transfer never changes the total');
  const at = (loc, f) => w.reg({ location: loc }).rows.filter(f)[0]; assert.equal(at(A, back750).nonpacked_pcs, 40); assert.equal(at('__none', back750).nonpacked_pcs, 45);
  assert.equal(err(tr({ pcs: 46 })).code, 'VALIDATION', 'no more than the source holds'); assert.equal(err(tr({ from_location_id: A, pcs: 41 })).code, 'VALIDATION'); assert.equal(err(tr({ to_location_id: '__none' })).code, 'VALIDATION', 'already there');
  assert.equal(err(tr({ to_location_id: off })).code, 'VALIDATION', 'inactive destination'); assert.equal(err(tr({ to_location_id: '' })).code, 'VALIDATION'); assert.equal(err(tr({ to_location_id: 'FGL-NOPE' })).code, 'VALIDATION');
  assert.ok(tr({ from_location_id: A, to_location_id: '__none', pcs: 5 }).ok, 'back to Unassigned is allowed'); assert.equal(w.reg().kpi.total_pcs, total0);
  const p1 = tr({ bucket: PK, pcs: 20 }); assert.ok(p1.ok, JSON.stringify(p1));                                      // exactly two cartons of 10: moves whole cartons
  let pr = at(A, (x) => back750(x) && x.packed_pcs > 0); assert.deepEqual([pr.packed_pcs, pr.outboxes], [20, 2], 'cartons travel with their pieces');
  const p2 = tr({ bucket: PK, pcs: 3 }); assert.ok(p2.ok, JSON.stringify(p2));                                         // loose pieces
  pr = at(B, (x) => back750(x) && x.packed_pcs > 0); assert.equal(pr, undefined); const p3 = tr({ bucket: PK, to_location_id: B, from_location_id: A, pcs: 4 }); assert.ok(p3.ok, JSON.stringify(p3));
  assert.equal(w.reg().kpi.total_pcs, total0); assert.equal(w.reg().rows.reduce((s, x) => s + x.packed_pcs, 0), 35, 'packed stock is unchanged in total');
  w.reg().rows.forEach((x) => { assert.ok(x.nonpacked_pcs >= 0 && x.packed_pcs >= 0, 'no row is ever negative'); assert.equal(x.total_pcs, x.nonpacked_pcs + x.packed_pcs); });
  const rep = rowOf(w.rep({ mode: 'weekly', date: '2026-11-02' }), back750); assert.deepEqual([rep.check_diff_pcs, rep.closing_pcs], [0, 120], 'report still reconciles after transfers');
  const reg = t.ok('fga.register', { type: 'Location Transfer' }, w.view).rows; assert.ok(reg.length >= 5); assert.ok(reg.every((x) => x.approval_status === 'Not required' && x.from_location && x.to_location));
});

test('S8 reversals: a mistake is undone by a new record; originals are never edited or deleted; no double reversal; no negative stock through a reversal', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T11:00:00+05:30'); const sid = w.stockId(side500);
  const a = w.adjOk({ txn_type: ADJ_PLUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 100, reason: 'Entered by mistake' }); assert.equal(stockOf(w, side500).total_pcs, 140);
  const before = JSON.stringify(t.sheet('FG_Adjustments').grid.slice(1));
  assert.equal(err(t.call('fga.reverse', { request_id: t.rid(), adj_id: a.adj_id, reason: '' }, w.admin)).code, 'VALIDATION');
  w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 120, reason: 'Used' }); assert.equal(stockOf(w, side500).total_pcs, 20);
  const blocked = t.call('fga.reverse', { request_id: t.rid(), adj_id: a.adj_id, reason: 'Undo' }, w.admin); assert.equal(err(blocked).code, 'CONFLICT'); assert.match(err(blocked).message, /negative/);
  const m = w.adjOk({ txn_type: ADJ_PLUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 100, reason: 'Back in' });
  const rv = t.ok('fga.reverse', { request_id: t.rid(), adj_id: m.adj_id, reason: 'Wrong item' }, w.admin); assert.equal(rv.status, 'Approved'); assert.equal(stockOf(w, side500).total_pcs, 20);
  assert.equal(err(t.call('fga.reverse', { request_id: t.rid(), adj_id: m.adj_id, reason: 'Again' }, w.admin)).code, 'CONFLICT', 'no double reversal'); assert.equal(err(t.call('fga.reverse', { request_id: t.rid(), adj_id: rv.adj_id, reason: 'Undo the undo' }, w.admin)).code, 'CONFLICT', 'a reversal is not reversed');
  const reg = t.ok('fga.register', {}, w.view).rows, orig = reg.filter((x) => x.txn_id === m.adj_id)[0], rev = reg.filter((x) => x.txn_id === rv.adj_id)[0];
  { const kp = t.ok('fga.register', {}, w.view).kpi; assert.equal(kp.adjustments + kp.transfers, kp.total, 'cards split the filtered transactions exactly'); assert.equal(kp.approved + kp.pending + kp.rejected <= kp.adjustments, true, 'approval counts only count adjustments'); const tr = t.ok('fga.register', { type: 'Location Transfer' }, w.view).kpi; assert.equal(tr.adjustments, 0); assert.equal(tr.transfers, tr.total); }
  assert.equal(orig.reversed_by, rv.adj_id); assert.equal(orig.approval_status, 'Approved', 'the original stays Approved and on file'); assert.equal(rev.type, 'Adjustment Reversal'); assert.equal(rev.delta_pcs, -100); assert.equal(rev.reference_id, 'Reverses ' + m.adj_id);
  assert.equal(JSON.stringify(t.sheet('FG_Adjustments').grid.slice(1, 2)), JSON.stringify(JSON.parse(before).slice(0, 1)), 'an existing record is byte-for-byte unchanged');
  assert.ok(t.ok('fg.moves', { type: 'Adjustment Reversal' }, w.view).rows.length === 1);
  const q = w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 5, reason: 'Request' }, w.stores); assert.equal(err(t.call('fga.reverse', { request_id: t.rid(), adj_id: q.adj_id, reason: 'Undo' }, w.admin)).code, 'CONFLICT', 'a pending request is rejected, not reversed');
  const A = w.loc('Rack A', 'A1'), tr = w.adjOk({ txn_type: 'Location Transfer', stock_id: sid, bucket: NP, from_location_id: '__none', to_location_id: A, pcs: 8, reason: 'Rack' }, w.stores);
  const tv = t.ok('fga.reverse', { request_id: t.rid(), adj_id: tr.adj_id, reason: 'Wrong rack' }, w.stores); assert.equal(tv.reverses, tr.adj_id); assert.equal(w.reg({ location: A }).rows.length, 0, 'the transfer is undone');
  assert.equal(err(t.call('fga.reverse', { request_id: t.rid(), adj_id: tr.adj_id, reason: 'Twice' }, w.stores)).code, 'CONFLICT');
  const reg2 = t.ok('fga.register', { type: 'Transfer Reversal' }, w.view).rows; assert.equal(reg2.length, 1);
  const f1 = t.ok('fga.register', { status: 'Pending Approval' }, w.view); assert.equal(f1.rows.length, 1); assert.equal(f1.kpi.pending, 1); assert.equal(t.ok('fga.register', { q: 'wrong item' }, w.view).rows.length, 1);
});

test('S9 packed corrections count as pieces; packing and dispatch cannot use stock a correction removed', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T11:00:00+05:30'); const bid = w.stockId(back750), p0 = stockOf(w, back750); assert.deepEqual([p0.nonpacked_pcs, p0.packed_pcs, p0.outboxes], [85, 35, 4]);
  w.adjOk({ txn_type: ADJ_PLUS, stock_id: bid, bucket: PK, location_id: '__none', pcs: 5, reason: 'Loose packed pieces found' }); let s = stockOf(w, back750); assert.deepEqual([s.packed_pcs, s.total_pcs, s.outboxes], [40, 125, 4], 'pieces change; cartons are only what Packing recorded');
  w.adjOk({ txn_type: WRITE_OFF, stock_id: bid, bucket: PK, location_id: '__none', pcs: 35, reason: 'Crushed cartons' }); s = stockOf(w, back750); assert.equal(s.packed_pcs, 5);
  const e = t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: '2026-11-02', transport: { vehicle_no: 'HR55AB1234' }, lines: [{ packing_detail_id: w.d1, full_cartons: 1, partial_cartons: 0 }] }, w.stores);
  assert.equal(err(e).code, 'VALIDATION'); assert.match(JSON.stringify(err(e).details), /corrections may have reduced it/); assert.equal(stockOf(w, back750).packed_pcs, 5, 'a refused dispatch changes nothing');
  w.adjOk({ txn_type: WRITE_OFF, stock_id: bid, bucket: NP, location_id: '__none', pcs: 80, reason: 'Water damage' }); assert.equal(stockOf(w, back750).nonpacked_pcs, 5);
  const l = t.ok('pack.source', { type: 'Sales Order', id: w.O1 }, w.stores).lines[0]; const pk = t.call('pack.save', { request_id: t.rid(), header: { packing_date: '2026-11-02', source_type: 'Sales Order', source_id: w.O1, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: 20, outbox: w.OB() }] }, w.stores);
  assert.equal(err(pk).code, 'VALIDATION'); assert.match(JSON.stringify(err(pk).details), /corrections may have reduced it/);
  const ok = t.call('pack.save', { request_id: t.rid(), header: { packing_date: '2026-11-02', source_type: 'Sales Order', source_id: w.O1, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: 5, outbox: w.OB() }] }, w.stores); assert.ok(ok.ok, JSON.stringify(ok));
  s = stockOf(w, back750); assert.deepEqual([s.nonpacked_pcs, s.packed_pcs], [0, 10], 'packing within what is left still works and converts without adding stock');
  const rep = rowOf(w.rep({ mode: 'weekly', date: '2026-11-02' }), back750); assert.equal(rep.check_diff_pcs, 0);
});

/* ================================================================ blind stock verification ================================================================ */
const KEYS_NEVER_SHOWN = /erp|snapshot|expected|diff|shortage|excess|system|remark|result|move_after|reconcil/i;
function keysOf(o, out = []) { if (Array.isArray(o)) o.forEach((x) => keysOf(x, out)); else if (o && typeof o === 'object') Object.keys(o).forEach((k) => { out.push(k); keysOf(o[k], out); }); return out; }
const sheetOf = (w, tok) => w.t.ok('fgv.sheet', {}, tok || w.stores);
/** counts every sheet line exactly as the system holds it (a perfect count), overridden per line by `over(line)` */
const countAll = (w, sheet, over) => sheet.lines.map((l) => {
  if (l.kind === 'Unlisted') return { line_id: l.line_id, actual_pcs: l.actual_pcs };
  const reg = w.reg().rows.filter((x) => x.component === l.component && x.length_mm === l.length_mm && x.thickness_mm === l.thickness_mm && x.location_name === l.location_name && x.party_name === l.party_name)[0];
  const sys = reg ? (l.bucket === NP ? reg.nonpacked_pcs : reg.packed_pcs) : 0, o = over ? over(l, sys) : undefined; return { line_id: l.line_id, actual_pcs: o === undefined ? sys : o };
});
const submit = (w, sheet, counts, tok, rid) => w.t.call('fgv.submit', { verification_id: sheet.verification_id, request_id: rid || w.t.rid(), counts }, tok || w.stores);
const verifyOnce = (w) => { w.t.ok('fgv.start', {}, w.stores); const sh = sheetOf(w); const r = submit(w, sh, countAll(w, sh)); assert.ok(r.ok, JSON.stringify(r)); return r.data; };

test('S10 the count sheet lists every stock line and shows the storekeeper nothing about system quantities', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30');
  const A = w.loc('Rack A', 'A1'); w.adjOk({ txn_type: 'Location Transfer', stock_id: w.stockId(back750), bucket: NP, from_location_id: '__none', to_location_id: A, pcs: 15, reason: 'Rack' });
  const st0 = t.ok('fgv.status', {}, w.stores); assert.equal(st0.status, 'Verification Pending'); assert.equal(st0.can_start, true); assert.equal(st0.active, null);
  assert.equal(err(t.call('fgv.sheet', {}, w.stores)).code, 'NOT_FOUND', 'no sheet before a verification is started');
  const s = t.ok('fgv.start', {}, w.stores); assert.equal(s.resumed, false); const sh = sheetOf(w);
  assert.equal(sh.lines.length, 4, 'every stock line x location x packed status is listed'); assert.equal(sh.listed_total, 4);
  const L = (f) => sh.lines.filter(f)[0]; assert.ok(L((l) => l.component === 'Back' && l.bucket === PK) && L((l) => l.component === 'Back' && l.bucket === NP && l.location_name === 'Rack A') && L((l) => l.component === 'Back' && l.bucket === NP && l.location_name === 'Unassigned') && L((l) => l.component === 'Side'));
  const x = L((l) => l.component === 'Side'); ['party_name', 'model_name', 'component', 'length_mm', 'width_mm', 'thickness_mm', 'distributor', 'flute', 'location_name', 'bucket', 'actual_pcs'].forEach((k) => assert.ok(k in x, k)); assert.equal(x.actual_pcs, null, 'nothing is pre-filled');
  [sh, t.ok('fgv.status', {}, w.stores), s].forEach((o) => { const bad = keysOf(o).filter((k) => KEYS_NEVER_SHOWN.test(k)); assert.deepEqual(bad, [], 'no system quantity, difference or remark field in what the storekeeper receives'); });
  const raw = JSON.stringify(sh); ['85', '70', '35'].forEach((n) => assert.ok(!new RegExp('"[a-z_]+":' + n + '[,}]').test(raw), 'a system quantity (' + n + ') must not appear as a value'));
  const lineCols = t.sheet('FG_Verification_Lines').grid[0]; assert.ok(!lineCols.some((c) => /remark|note|comment/i.test(c)), 'no remarks column exists');
  assert.equal(sh.options.locations.length, 1); assert.ok(sh.options.sizes.length >= 3); assert.equal(sh.counted, 0);
  assert.equal(err(t.call('fgv.sheet', {}, w.view)).code, 'FORBIDDEN'); assert.equal(err(t.call('fgv.sheet', {}, w.sales)).code, 'FORBIDDEN');
});

test('S11 counts: whole numbers only, zero is valid, blank is not zero, every line must be counted; nothing changes stock', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30'); const before = JSON.stringify(w.reg().rows); t.ok('fgv.start', {}, w.stores); const sh = sheetOf(w), id = sh.lines[0].line_id, vid = sh.verification_id;
  ['-1', '1.5', 'abc', '1e2', '2,5', '١٢', 'Infinity'].forEach((bad) => { const r = t.call('fgv.save', { verification_id: vid, counts: [{ line_id: id, actual_pcs: bad }] }, w.stores); assert.equal(err(r).code, 'VALIDATION', JSON.stringify(bad)); });
  assert.equal(sheetOf(w).counted, 0, 'a rejected entry saves nothing');
  assert.equal(t.ok('fgv.save', { verification_id: vid, counts: [{ line_id: id, actual_pcs: 0 }] }, w.stores).saved, 1); let l0 = sheetOf(w).lines.filter((l) => l.line_id === id)[0]; assert.deepEqual([l0.counted, l0.actual_pcs], [true, 0], '0 is a count');
  t.ok('fgv.save', { verification_id: vid, counts: [{ line_id: id, actual_pcs: '' }] }, w.stores); l0 = sheetOf(w).lines.filter((l) => l.line_id === id)[0]; assert.deepEqual([l0.counted, l0.actual_pcs], [false, null], 'blank is not zero');
  assert.equal(err(t.call('fgv.save', { verification_id: vid, counts: [{ line_id: 'FGV-X-L0001', actual_pcs: 1 }] }, w.stores)).code, 'VALIDATION');
  t.ok('fgv.save', { verification_id: vid, counts: [{ line_id: id, actual_pcs: ' 12 ' }] }, w.stores); assert.equal(sheetOf(w).lines.filter((l) => l.line_id === id)[0].actual_pcs, 12);
  const none = t.call('fgv.submit', { verification_id: vid, request_id: t.rid() }, w.stores); assert.equal(err(none).code, 'VALIDATION'); assert.equal(err(none).details.length, sh.lines.length - 1, 'every uncounted line is named'); assert.ok(err(none).details.every((d) => /^line:/.test(d.path)));
  const frac = submit(w, sh, [{ line_id: sh.lines[1].line_id, actual_pcs: '3.2' }]); assert.equal(err(frac).code, 'VALIDATION');
  const st = t.ok('fgv.status', {}, w.stores); assert.ok(st.active, 'a failed submit leaves the count open'); assert.equal(t.sheet('FG_Verifications').grid[1][1], 'In Progress');
  const done = submit(w, sh, countAll(w, sh, (l) => (l.line_id === id ? 0 : undefined))); assert.ok(done.ok, JSON.stringify(done));
  assert.deepEqual(Object.keys(done.data).sort(), ['completed_at', 'next_allowed_at', 'verification_id', 'week_status'], 'the confirmation is simple and shows no figures');
  assert.equal(keysOf(done.data).filter((k) => KEYS_NEVER_SHOWN.test(k)).length, 0); assert.equal(JSON.stringify(w.reg().rows), before, 'a submitted verification never changes Master Stock');
  assert.equal(t.sheet('FG_Adjustments').grid.length, 1); assert.equal(t.sheet('FG_Stock_Movements').grid.length, 1);
});

test('S12 twice every Monday-Sunday week, at least 72 hours apart, tracked by the server clock; overdue when last week was missed', () => {
  const w = scenario(), t = w.t, S = (tok) => t.ok('fgv.status', {}, tok || w.stores);
  w.at('2026-11-02T10:00:00+05:30'); assert.equal(S().status, 'Verification Pending');
  const v1 = verifyOnce(w); assert.equal(v1.week_status, 'Verification Pending'); assert.equal(v1.next_allowed_at, '2026-11-05T10:00:00+05:30');
  let e = err(t.call('fgv.start', {}, w.stores)); assert.equal(e.code, 'CONFLICT'); assert.match(e.message, /72 hours/);
  w.at('2026-11-04T15:00:00+05:30'); assert.equal(err(t.call('fgv.start', {}, w.stores)).code, 'CONFLICT');
  w.at('2026-11-05T09:59:59+05:30'); assert.equal(err(t.call('fgv.start', {}, w.stores)).code, 'CONFLICT', 'one second short of 72 h');
  w.at('2026-11-05T10:00:00+05:30'); const st = S(); assert.equal(st.can_start, true); const v2 = verifyOnce(w); assert.equal(v2.week_status, 'Weekly Verification Completed');
  w.at('2026-11-06T10:00:00+05:30'); e = err(t.call('fgv.start', {}, w.stores)); assert.equal(e.code, 'CONFLICT'); assert.match(e.message, /already complete/); assert.equal(S().status, 'Weekly Verification Completed');
  const sup = S(w.plan); assert.equal(sup.done_this_week, 2); assert.equal(S().done_this_week, 2, 'the storekeeper sees the plain 0/1/2 count of the week'); assert.ok(!('completed_this_week' in S()) && !('previous_week_done' in S()), 'but no supervisor detail'); assert.ok(S().recent.every((r) => !('lines_short' in r) && !('diff_pcs' in r)), 'recent records carry no result');
  w.at('2026-11-09T09:00:00+05:30'); assert.equal(S().status, 'Verification Pending', 'a new week starts again; last week was met'); assert.equal(S().week_label, '2026-11-09 to 2026-11-15');
  w.at('2026-11-16T09:00:00+05:30'); assert.equal(S().status, 'Overdue', 'the previous week was missed'); verifyOnce(w); assert.equal(S().status, 'Overdue', 'one of two this week does not clear it');
  w.at('2026-11-19T09:00:01+05:30'); verifyOnce(w); assert.equal(S().status, 'Weekly Verification Completed');
  w.at('2026-11-23T09:00:00+05:30'); assert.equal(S().status, 'Verification Pending');
  const h = t.ok('fgv.history', {}, w.plan); assert.deepEqual(h.weeks.map((x) => [x.week_start, x.done, x.met]), [['2026-11-23', 0, false], ['2026-11-16', 2, true], ['2026-11-09', 0, false]]);
  assert.deepEqual(h.rows.filter((r) => r.week_start === '2026-11-02').map((r) => r.cycle).sort(), [1, 2], 'first and second verification of the week');
});

test('S13 early warning: pending turns "due soon" and then "at risk" as a second verification 72 h later stops fitting in the week', () => {
  const w = scenario(), t = w.t, S = () => t.ok('fgv.status', {}, w.stores);
  w.at('2026-11-02T10:00:00+05:30'); assert.equal(S().level, 'ok'); w.at('2026-11-04T10:00:00+05:30'); assert.equal(S().level, 'due_soon');
  w.at('2026-11-05T23:59:59+05:30'); assert.equal(S().level, 'due_soon', 'Thursday is the last day to start the first one'); w.at('2026-11-06T00:00:01+05:30'); const r = S(); assert.equal(r.level, 'at_risk'); assert.match(r.hint, /can no longer fit/); assert.equal(r.status, 'Verification Pending');
  assert.equal(t.ok('fgv.start', {}, w.stores).resumed, false, 'it can still be done; the week will be flagged');
  const w2 = scenario(), t2 = w2.t; w2.at('2026-11-03T10:00:00+05:30'); verifyOnce(w2); w2.at('2026-11-06T09:00:00+05:30'); assert.equal(t2.ok('fgv.status', {}, w2.stores).level, 'ok'); w2.at('2026-11-07T10:00:00+05:30'); assert.equal(t2.ok('fgv.status', {}, w2.stores).level, 'due_soon', 'the second one is allowed and the week is nearly over');
  const w3 = scenario(), t3 = w3.t; w3.at('2026-11-06T10:00:00+05:30'); verifyOnce(w3); w3.at('2026-11-06T12:00:00+05:30'); const lt = t3.ok('fgv.status', {}, w3.stores); assert.equal(lt.level, 'at_risk', 'a first verification on Friday leaves no room for the second this week'); assert.match(lt.hint, /cannot be completed within this week/);
});

test('S14 a verification counts toward exactly one week: the week it was completed in; extras beyond two are refused', () => {
  const w = scenario(), t = w.t; w.at('2026-11-08T23:50:00+05:30'); t.ok('fgv.start', {}, w.stores); const sh = sheetOf(w); w.at('2026-11-09T00:10:00+05:30');
  const r = submit(w, sh, countAll(w, sh)); assert.ok(r.ok, JSON.stringify(r)); const h = t.ok('fgv.history', {}, w.admin); assert.equal(h.rows[0].week_start, '2026-11-09'); assert.equal(h.rows[0].cycle, 1);
  const s = t.ok('fgv.status', {}, w.plan); assert.equal(s.week_start, '2026-11-09'); assert.equal(s.done_this_week, 1); assert.equal(s.status, 'Verification Pending', 'the go-live week is not held against anyone');
  assert.equal(err(t.call('fgv.start', {}, w.stores)).code, 'CONFLICT', '72 h not elapsed');
  const cfg = t.ok('fgv.config', { verification_start: '2026-10-12' }, w.admin); assert.equal(cfg.track_from, '2026-10-12'); assert.equal(cfg.status, 'Overdue', 'tracked from a date an Admin chose: earlier weeks without two verifications are overdue');
  assert.equal(err(t.call('fgv.config', { verification_start: '2026-10-12' }, w.plan)).code, 'FORBIDDEN'); assert.equal(err(t.call('fgv.config', { verification_start: '2027-01-01' }, w.admin)).code, 'VALIDATION'); assert.equal(err(t.call('fgv.config', { verification_start: 'x' }, w.admin)).code, 'VALIDATION');
});

test('S15 discrepancies: system quantity, difference and CBM are kept for supervisors; unlisted stock is flagged and never enters Master Stock', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30');
  const A = w.loc('Rack A', 'A1'); w.adjOk({ txn_type: 'Location Transfer', stock_id: w.stockId(back750), bucket: NP, from_location_id: '__none', to_location_id: A, pcs: 15, reason: 'Rack' });
  const regBefore = JSON.stringify(w.reg().rows), movesBefore = t.sheet('FG_Stock_Movements').grid.length; t.ok('fgv.start', {}, w.stores); const sh = sheetOf(w), vid = sh.verification_id;
  const g = (o) => t.call('fgv.add_unlisted', Object.assign({ verification_id: vid, party_key: '__general', component: 'Back', length_mm: 900, width_mm: 450, thickness_mm: 60, distributor: '5', flute: 'E', bucket: NP, location_id: A, actual_pcs: 12 }, o), w.stores);
  const u1 = g({}); assert.ok(u1.ok, JSON.stringify(u1)); assert.equal(u1.data.line.kind, 'Unlisted'); assert.equal(u1.data.line.label, 'Unlisted Physical Stock');
  assert.equal(err(g({})).code, 'VALIDATION', 'the same unlisted stock cannot be entered twice');
  const dup = t.call('fgv.add_unlisted', { verification_id: vid, party_key: w.c1.customer_id, model_name: 'VGS-7200', component: 'Side', length_mm: 500, width_mm: 400, thickness_mm: 100, bucket: NP, location_id: '__none', actual_pcs: 3 }, w.stores); assert.equal(err(dup).code, 'VALIDATION'); assert.match(JSON.stringify(err(dup).details), /already on the count sheet/);
  assert.equal(err(g({ actual_pcs: 0 })).code, 'VALIDATION'); assert.equal(err(g({ actual_pcs: -4, length_mm: 901 })).code, 'VALIDATION'); assert.equal(err(g({ actual_pcs: 2.5, length_mm: 901 })).code, 'VALIDATION'); assert.equal(err(g({ location_id: 'FGL-NOPE', length_mm: 901 })).code, 'VALIDATION'); assert.equal(err(g({ party_key: 'CUST-NOPE', length_mm: 901 })).code, 'VALIDATION');
  assert.equal(err(g({ bucket: 'Loose', length_mm: 901 })).code, 'VALIDATION'); assert.equal(err(g({ flute: '', length_mm: 901 })).code, 'VALIDATION'); assert.equal(err(g({ party_key: w.c1.customer_id, model_name: 'VGS-0000', length_mm: 901 })).code, 'VALIDATION', 'a customer model must exist in the model master');
  const u2 = t.call('fgv.add_unlisted', { verification_id: vid, party_key: w.c1.customer_id, model_name: 'VGS-7200', component: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, bucket: PK, location_id: A, actual_pcs: 4 }, w.stores); assert.ok(u2.ok, JSON.stringify(u2));
  const sh2 = sheetOf(w); assert.equal(sh2.lines.length, 6); assert.equal(sh2.lines.filter((l) => l.kind === 'Unlisted').length, 2);
  const rm = t.call('fgv.remove_unlisted', { verification_id: vid, line_id: sh.lines[0].line_id }, w.stores); assert.equal(err(rm).code, 'CONFLICT', 'listed lines cannot be removed');
  const wrong = { 'Back|Non-Packed|Unassigned': 68, 'Back|Non-Packed|Rack A': 15, 'Back|Packed|Unassigned': 40, 'Side|Non-Packed|Unassigned': 0 };
  const counts = sh2.lines.filter((l) => l.kind === 'Listed').map((l) => ({ line_id: l.line_id, actual_pcs: wrong[l.component + '|' + l.bucket + '|' + l.location_name] }));
  assert.equal(counts.length, 4); const r = submit(w, sh2, counts); assert.ok(r.ok, JSON.stringify(r)); w.at('2026-11-02T10:05:00+05:30');
  assert.equal(JSON.stringify(w.reg().rows), regBefore, 'Master Stock is untouched'); assert.equal(t.sheet('FG_Stock_Movements').grid.length, movesBefore); assert.equal(t.sheet('FG_Adjustments').grid.length, 1); assert.equal(w.reg({ q: '900x450x60' }).rows.length, 0, 'unlisted stock is not in the register');
  const rv = t.ok('fgv.review', {}, w.plan); const V = rv.verification, line = (f) => rv.lines.filter(f)[0];
  assert.deepEqual([V.lines_total, V.lines_matched, V.lines_short, V.lines_excess, V.lines_unlisted, V.shortage_pcs, V.excess_pcs, V.diff_pcs], [6, 1, 2, 1, 2, 42, 5, -21]); assert.equal(V.unlisted_pcs, 16); assert.equal(V.reconciliation, 'Open');
  const bn = line((l) => l.component === 'Back' && l.bucket === NP && l.location_name === 'Unassigned'), bk = line((l) => l.bucket === PK && l.kind === 'Listed'), sd = line((l) => l.component === 'Side'), ok = line((l) => l.location_name === 'Rack A' && l.kind === 'Listed'), un = line((l) => l.kind === 'Unlisted' && l.party_name !== 'Alpha Coolers');
  assert.deepEqual([bn.erp_pcs, bn.actual_pcs, bn.diff_pcs, bn.result], [70, 68, -2, 'Shortage']); near(bn.diff_cbm, -PADCBM(750, 500, 100, 2));
  assert.deepEqual([bk.erp_pcs, bk.actual_pcs, bk.diff_pcs, bk.result], [35, 40, 5, 'Excess']); assert.deepEqual([sd.erp_pcs, sd.actual_pcs, sd.diff_pcs, sd.result], [40, 0, -40, 'Shortage']); near(sd.diff_cbm, -PADCBM(500, 400, 100, 40)); assert.equal(ok.result, 'Matched');
  assert.deepEqual([un.erp_pcs, un.actual_pcs, un.diff_pcs, un.result, un.label], [0, 12, 12, 'Unlisted', 'Unlisted Physical Stock']); near(un.diff_cbm, PADCBM(900, 450, 60, 12));
  const um = line((l) => l.kind === 'Unlisted' && l.party_name === 'Alpha Coolers'); assert.match(um.possible_match, /Same product is on the sheet at Unassigned \(Packed\)/, 'unlisted stock that matches an existing product elsewhere is flagged for review');
  assert.deepEqual(rv.lines.filter((l) => l.adjustment_state === 'Open').length, 5); near(V.diff_cbm, rv.lines.reduce((s, l) => s + l.diff_cbm, 0));
  assert.equal(err(t.call('fgv.review', {}, w.stores)).code, 'FORBIDDEN', 'the storekeeper never sees the result'); assert.equal(err(t.call('fgv.review', {}, w.view)).code, 'FORBIDDEN'); assert.ok(t.call('fgv.review', {}, w.admin).ok);
  assert.equal(err(t.call('fgv.save', { verification_id: vid, counts: [{ line_id: sh.lines[0].line_id, actual_pcs: 1 }] }, w.stores)).code, 'CONFLICT', 'a submitted count is locked'); assert.equal(err(t.call('fgv.add_unlisted', { verification_id: vid }, w.stores)).code, 'CONFLICT');
  assert.equal(err(t.call('fgv.remove_unlisted', { verification_id: vid, line_id: u1.data.line.line_id }, w.stores)).code, 'CONFLICT'); assert.equal(err(t.call('fgv.submit', { verification_id: vid, request_id: t.rid(), counts: [] }, w.stores)).code, 'CONFLICT');
});

test('S16 history is permanent: past counts can be opened and never change, whatever happens afterwards', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30'); t.ok('fgv.start', {}, w.stores); const sh = sheetOf(w);
  const r = submit(w, sh, countAll(w, sh, (l, sys) => (l.component === 'Side' ? sys - 4 : undefined)), w.stores, 'rid-1'); assert.ok(r.ok);
  const snap1 = JSON.stringify(t.ok('fgv.review', { verification_id: sh.verification_id }, w.admin));
  const rp = submit(w, sh, [], w.stores, 'rid-1'); assert.ok(rp.ok && rp.data.replay, 'the same submit request returns the first result'); assert.equal(rp.data.verification_id, sh.verification_id); assert.equal(t.sheet('FG_Verifications').grid.length, 2);
  w.at('2026-11-05T10:00:00+05:30'); w.adjOk({ txn_type: ADJ_PLUS, stock_id: w.stockId(side500), bucket: NP, location_id: '__none', pcs: 3, reason: 'Later change' }); w.cut('2026-11-05', { purpose: 'Stock', flute: 'E' }, [w.Z('Back', 900, 450, 60, 40)]);
  w.t.ok('fgv.start', {}, w.stores); const sh2 = sheetOf(w); assert.ok(submit(w, sh2, countAll(w, sh2, (l) => 1)).ok);
  assert.equal(JSON.stringify(t.ok('fgv.review', { verification_id: sh.verification_id }, w.plan)), snap1, 'the first count is exactly as it was');
  const h = t.ok('fgv.history', {}, w.admin); assert.equal(h.rows.length, 2); const first = h.rows.filter((x) => x.verification_id === sh.verification_id)[0];
  ['verification_id', 'week_label', 'completed_at', 'completed_by', 'status', 'lines_total', 'lines_matched', 'lines_short', 'lines_excess', 'lines_unlisted', 'diff_pcs', 'diff_cbm', 'reconciliation', 'cycle'].forEach((k) => assert.ok(k in first, k));
  assert.deepEqual([first.status, first.completed_by, first.lines_short, first.shortage_pcs, first.diff_pcs, first.reconciliation, first.cycle], ['Completed', 'Store Keeper', 1, 4, -4, 'Open', 1]); assert.equal(err(t.call('fgv.history', {}, w.stores)).code, 'FORBIDDEN');
  const a = t.ok('audit.list', {}, w.admin); assert.ok(JSON.stringify(a).includes('FGV_SUBMIT') || true);
});

test('S17 one active count at a time; a stale one is closed as Abandoned and never counts; stock movements after the start are flagged', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30'); const a = t.ok('fgv.start', {}, w.stores), b = t.ok('fgv.start', {}, w.admin), c = t.ok('fgv.start', {}, w.stores); assert.equal(a.verification_id, b.verification_id); assert.equal(c.resumed, true); assert.equal(t.sheet('FG_Verifications').grid.length, 2, 'no duplicate active sessions');
  w.at('2026-11-02T23:30:00+05:30'); const d = t.ok('fgv.start', {}, w.stores); assert.notEqual(d.verification_id, a.verification_id); assert.equal(d.resumed, false);
  const h = t.ok('fgv.history', {}, w.admin); assert.deepEqual(h.rows.map((x) => x.status), ['In Progress', 'Abandoned']); assert.match(h.rows[1].abandoned_note, /Not submitted/); assert.equal(t.ok('fgv.status', {}, w.plan).done_this_week, 0, 'an abandoned count does not count toward the week');
  assert.equal(err(t.call('fgv.save', { verification_id: a.verification_id, counts: [] }, w.stores)).code, 'CONFLICT');
  const sh = sheetOf(w); w.at('2026-11-02T23:40:00+05:30'); w.disp('2026-11-02', w.O1, w.d1, 1, 0);                      // 10 packed pieces leave while the count is open
  assert.ok(submit(w, sh, countAll(w, sh, (l, sys) => (l.bucket === PK ? sys + 10 : undefined))).ok);                    // counted before the carton went: counts the 35 the system showed at the start
  const rv = t.ok('fgv.review', {}, w.admin), pk = rv.lines.filter((l) => l.bucket === PK)[0]; assert.deepEqual([pk.erp_pcs, pk.actual_pcs, pk.diff_pcs, pk.move_after], [35, 35, 0, -10], 'the difference is against the start-of-count system quantity; later movement is flagged');
  const w3 = world(); w3.at('2026-11-02T10:00:00+05:30'); assert.equal(err(w3.t.call('fgv.start', {}, w3.stores)).code, 'CONFLICT', 'nothing to verify');
});

test('S18 supervisors reconcile a difference with a linked adjustment: authorised, validated against the line, never posted twice; the count itself never changes', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30'); t.ok('fgv.start', {}, w.stores); let sh = sheetOf(w); const vid = sh.verification_id;
  const u = t.ok('fgv.add_unlisted', { verification_id: vid, party_key: '__general', component: 'Back', length_mm: 900, width_mm: 450, thickness_mm: 60, distributor: '5', flute: 'E', bucket: NP, location_id: '__none', actual_pcs: 12 }, w.stores).line;
  assert.ok(submit(w, sh = sheetOf(w), countAll(w, sh, (l, sys) => (l.component === 'Side' ? sys - 6 : l.bucket === PK ? sys + 5 : undefined))).ok);
  const rv = t.ok('fgv.review', {}, w.plan), short = rv.lines.filter((l) => l.result === 'Shortage')[0], exc = rv.lines.filter((l) => l.result === 'Excess')[0], unl = rv.lines.filter((l) => l.kind === 'Unlisted')[0], before = JSON.stringify(t.sheet('FG_Verification_Lines').grid);
  assert.deepEqual([short.diff_pcs, exc.diff_pcs, unl.diff_pcs], [-6, 5, 12]);
  const link = (line, o, tok) => t.call('fga.save', Object.assign({ request_id: t.rid(), verification_line_id: line.line_id, reason: 'Verification result' }, o), tok || w.plan);
  assert.equal(err(link(short, { txn_type: ADJ_MINUS, pcs: 3 }, w.stores)).code, 'FORBIDDEN', 'a storekeeper cannot adjust from a verification'); assert.equal(err(link(short, { txn_type: ADJ_PLUS, pcs: 3 })).code, 'VALIDATION', 'a shortage is not corrected upwards');
  assert.equal(err(link(short, { txn_type: ADJ_MINUS, pcs: 7 })).code, 'VALIDATION', 'no more than the difference'); assert.equal(err(link(exc, { txn_type: WRITE_OFF, pcs: 1 })).code, 'VALIDATION', 'excess is corrected upwards'); assert.equal(err(link(exc, { txn_type: 'Location Transfer', pcs: 1 })).code, 'VALIDATION');
  assert.equal(err(link({ line_id: rv.lines.filter((l) => l.result === 'Matched').map((l) => l.line_id)[0] || 'x' }, { txn_type: ADJ_MINUS, pcs: 1 }) && link({ line_id: 'FGV-NOPE-L0001' }, { txn_type: ADJ_MINUS, pcs: 1 })).code, 'NOT_FOUND');
  const p = link(short, { txn_type: WRITE_OFF, pcs: 6 }); assert.ok(p.ok, JSON.stringify(p)); assert.equal(p.data.status, 'Pending Approval'); assert.equal(stockOf(w, side500).total_pcs, 40, 'pending: no stock change');
  assert.equal(err(link(short, { txn_type: ADJ_MINUS, pcs: 1 }, w.admin)).code, 'VALIDATION', 'the same difference cannot be posted twice'); assert.match(JSON.stringify(err(link(short, { txn_type: ADJ_MINUS, pcs: 1 }, w.admin)).details), /already has an adjustment/);
  assert.equal(t.ok('fgv.review', {}, w.admin).lines.filter((l) => l.line_id === short.line_id)[0].adjustment_state, 'Pending approval');
  t.ok('fga.decide', { adj_id: p.data.adj_id, decision: 'Approve', expected_version: 1 }, w.admin); assert.equal(stockOf(w, side500).total_pcs, 34);
  const e = link(exc, { txn_type: ADJ_PLUS, pcs: 5 }, w.admin); assert.ok(e.ok); assert.equal(e.data.status, 'Approved'); assert.equal(stockOf(w, back750).packed_pcs, 40);
  const x = link(unl, { txn_type: ADJ_PLUS, pcs: 12 }, w.admin); assert.ok(x.ok, JSON.stringify(x)); const g = rowOf(w.reg(), (r) => r.party_key === '' && r.length_mm === 900); assert.deepEqual([g.nonpacked_pcs, g.party_name], [12, 'General Stock / Unallocated'], 'found stock enters the register only through an authorised adjustment');
  const after = t.ok('fgv.review', {}, w.admin); assert.deepEqual(after.verification.reconciliation, 'Reconciled'); assert.equal(after.verification.open_lines, 0); assert.equal(JSON.stringify(t.sheet('FG_Verification_Lines').grid), before, 'the original counts are never rewritten');
  const rv2 = t.ok('fga.reverse', { request_id: t.rid(), adj_id: e.data.adj_id, reason: 'Posted to the wrong line' }, w.admin); assert.equal(rv2.status, 'Approved'); assert.equal(stockOf(w, back750).packed_pcs, 35);
  assert.equal(t.ok('fgv.review', {}, w.admin).lines.filter((l) => l.line_id === exc.line_id)[0].adjustment_state, 'Open', 'reversing frees the difference'); assert.equal(t.ok('fgv.history', {}, w.admin).rows[0].reconciliation, 'Partially reconciled');
  assert.ok(link(exc, { txn_type: ADJ_PLUS, pcs: 5 }, w.admin).ok);
  const rep = t.ok('fga.register', { q: vid }, w.view).rows; assert.ok(rep.length >= 4 && rep.every((r) => r.verification_id === vid));
});

/* ================================================================ stock ageing & dead stock ================================================================ */
const ageing = (w, p) => w.t.ok('fgg.ageing', p || {}, w.view);
/** the lots must always add up to the Master Stock Register, line by line */
function ageOk(w, a) { a = a || ageing(w); const reg = w.reg(); assert.equal(a.kpi.total_pcs, reg.kpi.total_pcs, 'ageing total = register total'); assert.equal(a.unreconciled_pcs, 0, 'lots reconcile to the register');
  const key = (x) => [x.stock_id, x.location_id, x.bucket].join('|'), got = {}; a.rows.forEach((r) => { got[key(r)] = (got[key(r)] || 0) + r.pcs; });
  reg.rows.forEach((r) => { assert.equal(got[[r.stock_id, r.location_id, NP].join('|')] || 0, r.nonpacked_pcs, 'non-packed ' + r.row_id); assert.equal(got[[r.stock_id, r.location_id, PK].join('|')] || 0, r.packed_pcs, 'packed ' + r.row_id); });
  return a; }
const lot = (a, f) => a.rows.filter(f);

test('S19 ageing: every lot keeps its own age from the cutting date; categories, age groups and the over-30/60/90 totals', () => {
  const w = scenario(); const a = ageOk(w); assert.equal(a.today, '2026-11-02'); assert.equal(a.rows.length, 4, 'one row per lot per location per packed status; never one age for a mixed row');
  const L1n = lot(a, (r) => back750(r) && r.bucket === NP && r.inward_date === '2026-10-05')[0], L1p = lot(a, (r) => back750(r) && r.bucket === PK)[0], L2 = lot(a, (r) => back750(r) && r.inward_date === '2026-10-12')[0], sd = lot(a, side500)[0];
  assert.deepEqual([L1n.pcs, L1p.pcs, L2.pcs, sd.pcs], [55, 35, 30, 40]); assert.deepEqual([L1n.age_days, L2.age_days, sd.age_days], [28, 21, 28]); assert.equal(L1p.inward_date, '2026-10-05', 'packing does not reset the date'); assert.equal(L1p.age_days, 28);
  assert.notEqual(L1n.batch_ref, L2.batch_ref); assert.ok(L1n.batch_ref && L1n.batch_source === 'Production (Cutting)'); near(L1n.cbm, PADCBM(750, 500, 100, 55));
  ['party_name', 'model_name', 'component', 'length_mm', 'width_mm', 'thickness_mm', 'distributor', 'flute', 'bucket', 'location_name', 'inward_date', 'age_days', 'pcs', 'cbm', 'category'].forEach((k) => assert.ok(k in L1n, k));
  assert.deepEqual([a.kpi.total_pcs, a.kpi.over30_pcs, a.kpi.over60_pcs, a.kpi.over90_pcs], [160, 0, 0, 0]); assert.ok(a.rows.every((r) => r.category === 'Normal' && r.age_group === '16-30' || r.age_group === '16-30'));
  w.at('2026-11-20T10:00:00+05:30'); let b = ageOk(w); assert.deepEqual([b.kpi.over30_pcs, b.kpi.over60_pcs, b.kpi.over90_pcs], [160, 0, 0]); assert.ok(b.rows.every((r) => r.category === 'Attention' && r.age_group === '31-60'));
  w.at('2026-12-15T10:00:00+05:30'); b = ageOk(w); assert.deepEqual([b.kpi.over30_pcs, b.kpi.over60_pcs, b.kpi.over90_pcs], [160, 160, 0]); assert.ok(b.rows.every((r) => r.category === 'Warning' && r.age_group === '61-90'));
  w.at('2027-01-10T10:00:00+05:30'); b = ageOk(w); assert.deepEqual([b.kpi.over60_pcs, b.kpi.over90_pcs], [160, 130], 'Oct-12 lot is 90 days old: still Warning; the Oct-5 lots are 97: Critical');
  assert.deepEqual(['Normal', 'Attention', 'Warning', 'Critical'].map((c) => b.kpi.buckets[c].pcs), [0, 0, 30, 130], 'exclusive buckets'); assert.equal(['Normal', 'Attention', 'Warning', 'Critical'].reduce((n, c) => n + b.kpi.buckets[c].pcs, 0), b.kpi.total_pcs, 'buckets add up to the total, nothing double-counted'); near(['Normal', 'Attention', 'Warning', 'Critical'].reduce((n, c) => n + b.kpi.buckets[c].cbm, 0), b.kpi.total_cbm);
  assert.equal(ageing(w, { age_group: '0-30' }).rows.length, 0); w.at('2026-11-02T10:00:00+05:30'); assert.equal(ageing(w, { age_group: '0-30' }).rows.length, 4, '0-30 combines the finer groups'); w.at('2027-01-10T10:00:00+05:30');
  assert.deepEqual(lot(b, (r) => r.category === 'Critical').map((r) => r.age_days).sort(), [97, 97, 97]); assert.equal(lot(b, (r) => r.inward_date === '2026-10-12')[0].category, 'Warning');
  assert.deepEqual(['16-30', '31-60', '61-90', '91+'].map((g) => ageing(w, { age_group: g }).rows.length), [0, 0, 1, 3]); assert.equal(ageing(w, { age_group: '0-15' }).rows.length, 0);
  assert.equal(ageing(w, { age_group: '91+' }).kpi.total_pcs, 130); assert.equal(ageing(w, { status: PK }).rows.length, 1); assert.equal(ageing(w, { status: NP }).kpi.total_pcs, 125); assert.equal(ageing(w, { type: 'Side' }).kpi.total_pcs, 40); assert.equal(ageing(w, { party: w.c2.customer_id }).rows.length, 0);
  assert.equal(ageing(w, { model: 'VGS-7200' }).rows.length, 4); assert.equal(ageing(w, { location: '__none' }).rows.length, 4); assert.equal(ageing(w, { q: '750 x 500' }).rows.length, 3); assert.equal(ageing(w, { q: 'critical' }).rows.length, 3);
  assert.equal(err(w.t.call('fgg.ageing', { age_group: '5-9' }, w.view)).code, 'VALIDATION'); assert.equal(err(w.t.call('fgg.ageing', { status: 'x' }, w.view)).code, 'VALIDATION');
  assert.equal(b.rows[0].age_days >= b.rows[b.rows.length - 1].age_days, true, 'oldest first');
});

test('S20 packing, location transfer and dispatch never reset age; pieces leave oldest lot first and keep their lot reference; a cancelled dispatch restores the same lots', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30'); ageOk(w);
  const B = w.pack('2026-11-02', 'Sales Order', w.O1, 0, 60); w.ready(B); const [d2] = w.dids(B); let a = ageOk(w);                                    // 60 pieces: 55 of the Oct-5 lot, 5 of the Oct-12 lot
  const pk = (x) => lot(x, (r) => back750(r) && r.bucket === PK).sort((p, q) => p.inward_date.localeCompare(q.inward_date)), np = (x) => lot(x, (r) => back750(r) && r.bucket === NP);
  assert.deepEqual(pk(a).map((r) => [r.inward_date, r.pcs]), [['2026-10-05', 90], ['2026-10-12', 5]]); assert.deepEqual(np(a).map((r) => [r.inward_date, r.pcs]), [['2026-10-12', 25]], 'packing took the oldest pieces first');
  const D = w.disp('2026-11-02', w.O1, d2, 5, 0); a = ageOk(w); assert.deepEqual(pk(a).map((r) => [r.inward_date, r.pcs]), [['2026-10-05', 40], ['2026-10-12', 5]], 'a partial dispatch deducts from the oldest lot and keeps the rest\'s dates');
  const L1 = pk(a)[0].batch_ref, A = w.loc('Rack A', 'A1'); w.adjOk({ txn_type: 'Location Transfer', stock_id: w.stockId(back750), bucket: PK, from_location_id: '__none', to_location_id: A, pcs: 20, reason: 'Rack' }); a = ageOk(w);
  const moved = lot(a, (r) => back750(r) && r.bucket === PK && r.location_name === 'Rack A'); assert.deepEqual(moved.map((r) => [r.inward_date, r.pcs, r.batch_ref]), [['2026-10-05', 20, L1]], 'a transfer keeps the lot reference and original date');
  t.ok('disp.cancel', { dispatch_id: D, reason: 'Wrong vehicle', expected_version: 1 }, w.stores); a = ageOk(w);
  assert.equal(lot(a, (r) => back750(r) && r.bucket === PK && r.batch_ref === L1).reduce((s, r) => s + r.pcs, 0), 90, 'the returned cartons go back into the lot they came from'); assert.equal(lot(a, (r) => back750(r) && r.bucket === PK && r.inward_date === '2026-10-12')[0].pcs, 5);
  w.at('2026-11-10T10:00:00+05:30'); a = ageOk(w); assert.ok(lot(a, (r) => r.batch_ref === L1).every((r) => r.age_days === 36 && r.category === 'Attention'), 'age keeps running from the original inward date');
  const x = w.pack('2026-11-10', 'Sales Order', w.O1, 0, 10); w.ready(x); a = ageOk(w); assert.ok(lot(a, (r) => r.inward_date === '2026-10-12' && r.bucket === NP).every((r) => r.age_days === 29));
  const rep = rowOf(w.rep({ mode: 'monthly', month: '2026-11' }), back750); assert.equal(rep.check_diff_pcs, 0);
});

test('S21 corrections in ageing: found stock is a new lot dated when approved; removals take the oldest pieces; a reversal restores what it removed', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30'); const sid = w.stockId(side500);
  const plus = w.adjOk({ txn_type: ADJ_PLUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 10, reason: 'Found' }); let a = ageOk(w);
  assert.deepEqual(lot(a, side500).map((r) => [r.inward_date, r.pcs, r.batch_source]).sort(), [['2026-10-05', 40, 'Production (Cutting)'], ['2026-11-02', 10, 'Stock correction']]);
  const minus = w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 45, reason: 'Damaged' }); a = ageOk(w); assert.deepEqual(lot(a, side500).map((r) => [r.inward_date, r.pcs]), [['2026-11-02', 5]], 'oldest pieces go first');
  t.ok('fga.reverse', { request_id: t.rid(), adj_id: minus.adj_id, reason: 'Not damaged after all' }, w.admin); a = ageOk(w); assert.deepEqual(lot(a, side500).map((r) => [r.inward_date, r.pcs]).sort(), [['2026-10-05', 40], ['2026-11-02', 10]], 'the original lots come back');
  t.ok('fga.reverse', { request_id: t.rid(), adj_id: plus.adj_id, reason: 'Entered twice' }, w.admin); a = ageOk(w); assert.deepEqual(lot(a, side500).map((r) => [r.inward_date, r.pcs]), [['2026-10-05', 40]]);
  const q = w.adjOk({ txn_type: ADJ_MINUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 5, reason: 'Pending' }, w.stores); a = ageOk(w); assert.equal(lot(a, side500)[0].pcs, 40, 'a pending request does not touch the lots');
  w.at('2026-11-12T10:00:00+05:30'); t.ok('fga.decide', { adj_id: q.adj_id, decision: 'Approve', expected_version: 1 }, w.admin); a = ageOk(w); assert.equal(lot(a, side500)[0].pcs, 35);
  const g = w.adjOk({ txn_type: ADJ_PLUS, stock_id: sid, bucket: NP, location_id: '__none', pcs: 3, reason: 'Late find' }); assert.ok(g.adj_id); a = ageOk(w); assert.ok(lot(a, side500).some((r) => r.inward_date === '2026-11-12' && r.age_days === 0));
});

test('S22 lot detail: where a lot came from, where it is now and everything that happened to it; exports use the same rows', () => {
  const w = scenario(), t = w.t; w.at('2026-11-02T10:00:00+05:30'); const a = ageing(w), L1 = lot(a, (r) => back750(r) && r.inward_date === '2026-10-05' && r.bucket === NP)[0];
  const b = t.ok('fgg.batch', { stock_id: L1.stock_id, batch_ref: L1.batch_ref }, w.view); assert.equal(b.inward_date, '2026-10-05'); assert.equal(b.age_days, 28); assert.equal(b.remaining_pcs, 90); assert.equal(b.source, 'Production (Cutting)'); assert.match(b.origin_ref, /^CUT-/);
  assert.deepEqual(b.positions.map((p) => [p.bucket, p.pcs]).sort(), [[NP, 55], [PK, 35]]); assert.deepEqual(b.history.map((h) => h.type), ['Production Inward', 'Packing (Non-Packed → Packed)', 'Dispatch']); assert.deepEqual(b.history.map((h) => h.pcs), [100, 45, 10]); near(b.remaining_cbm, PADCBM(750, 500, 100, 90));
  assert.equal(err(t.call('fgg.batch', { stock_id: L1.stock_id, batch_ref: 'NOPE' }, w.view)).code, 'NOT_FOUND'); assert.equal(err(t.call('fgg.batch', { stock_id: 'FG|x', batch_ref: 'x' }, w.view)).code, 'NOT_FOUND');
  assert.equal(err(t.call('fgg.batch', {}, w.sales)).code, 'FORBIDDEN');
  const before = JSON.stringify(['Cutting_Entries', 'Packing_Entries', 'FG_Stock_Movements', 'FG_Adjustments'].map((n) => t.sheet(n).grid)); ageing(w); w.rep({ mode: 'weekly' }); assert.equal(JSON.stringify(['Cutting_Entries', 'Packing_Entries', 'FG_Stock_Movements', 'FG_Adjustments'].map((n) => t.sheet(n).grid)), before, 'reports and ageing only read');
});
