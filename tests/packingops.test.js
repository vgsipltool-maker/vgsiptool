/* Backend verification for Packing Phase 2 (backend/ProdPackingOps.gs): order status, readiness, dispatch links, reports.  node --test tests/packingops.test.js  (and FILE_ORDER=reverse) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const paths = (r) => (r.error && r.error.details || []).map((d) => d.path + ': ' + d.message).join(' | ');
const OTHER_TABS = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History', 'RM_Master', 'Supplier_Master', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger', 'RM_Consumption', 'RM_Consumption_Lines', 'Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations', 'Cutting_Entries', 'Cutting_Entry_Sizes'];
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const rows = (t, n) => t.sheet(n).grid.length - 1;
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-12, (m || '') + ' ' + a + ' vs ' + b);

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, wd, th, q) => ({ pad_type: type, length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: t.rid() }, w.admin).order.order_id;
  w.O1 = mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]);
  w.O2 = mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)]);
  w.O3 = mk(c1, 'VGS-7400', 'Dura', [pad('Back', 300, 300, 30, 10)]); t.ok('orders.cancel', { order_id: w.O3, expected_version: 1, reason: 'Customer withdrew' }, w.admin);
  const Z = (comp, l, wd, h, pcs) => ({ component: comp, length_mm: l, width_mm: wd, height_mm: h, pieces: pcs }); w.Z = Z;
  w.cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, w.stores).entry_id;
  w.OB = (o) => Object.assign({ length_mm: 600, width_mm: 400, height_mm: 300, pads_per_outbox: 12, config_id: '' }, o || {});
  w.save = (header, lines, o = {}, tok = w.stores) => t.call('pack.save', { request_id: o.rid || t.rid(), entry_id: o.entry_id, expected_version: o.expected_version, header: Object.assign({ packing_date: day(-1), remarks: '' }, header), lines }, tok);
  w.mkp = (header, lines, o, tok) => { const r = w.save(header, lines, o, tok); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.src = (type, id, entry_id, tok = w.stores) => t.ok('pack.source', { type, id, entry_id }, tok);
  w.line = (src, i) => src.lines[i];
  w.ln = (l, pcs, ob) => ({ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: w.OB(ob) });
  w.report = (p, tok = w.view) => t.ok('pack.report', p, tok);
  return w;
}


const OBX = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12 };
const ready = (w, id, tok) => w.t.call('pack.readiness', { entry_id: id, action: 'ready' }, tok || w.stores);
const hold = (w, id, reason, tok) => w.t.call('pack.readiness', { entry_id: id, action: 'hold', reason }, tok || w.stores);
const detailIds = (w, id) => w.t.ok('pack.get', { entry_id: id }, w.view).details.map((d) => d.packing_detail_id);
const orderRow = (w, id, extra) => w.t.ok('pack.orders', extra || {}, w.view).rows.filter((r) => r.order_id === id)[0];
const link = (w, dno, lines, o = {}) => w.t.call('pack.dispatch.link', { request_id: o.rid || w.t.rid(), dispatch_entry_id: dno, dispatch_date: o.date || day(0), lines }, o.tok || w.stores);
const rl = (w, p, tok) => w.t.ok('pack.ready.list', p || {}, tok || w.view);
const rp = (w, p, tok) => w.t.ok('pack.rpt', p || {}, tok || w.view);
const BACK = [750, 500, 100];

test('Q1 installs additively: new tabs, roles', () => {
  const w = world(), t = w.t, names = t.env.ss.getSheets().map((s) => s.name);
  ['Packing_Dispatch_Lines', 'Packing_Status_Log'].forEach((n) => assert.ok(names.includes(n), n));
  for (const a of ['pack.orders', 'pack.ready.list', 'pack.rpt']) { assert.ok(t.ok(a, {}, w.view)); assert.equal(err(t.call(a, {}, w.sales)).code, 'FORBIDDEN', a); }
  const C = w.cut({}, [w.Z('Back', ...BACK, 20)]), id = w.mkp({ source_type: 'Daily Production', source_id: C }, [w.ln(w.src('Daily Production', C).lines[0], 20)]);
  assert.equal(err(t.call('pack.readiness', { entry_id: id, action: 'ready' }, w.view)).code, 'FORBIDDEN', 'Viewer cannot change readiness');
  assert.equal(err(t.call('pack.cancel', { entry_id: id, reason: 'x y z' }, w.view)).code, 'FORBIDDEN');
  assert.equal(err(link(w, 'D-1', [], { tok: w.view })).code, 'FORBIDDEN');
  assert.equal(err(t.call('pack.dispatch.reverse', { dispatch_entry_id: 'D-1', reason: 'abc' }, w.sales)).code, 'FORBIDDEN');
});

test('Q2 order status is size-wise: a complete size never completes the order; progress is capped and automatic', () => {
  const w = world(), t = w.t, O1 = w.O1;
  const C1 = w.cut({ purpose: 'Sales Order', order_id: O1 }, [w.Z('Back', ...BACK, 60), w.Z('Side', 500, 400, 100, 40)]);
  let o = t.ok('pack.orders', {}, w.view);
  assert.equal(o.kpi.orders, 2, 'the cancelled order is not relevant'); assert.equal(o.kpi.not_started, 2); assert.equal(o.kpi.pending_pcs, 100 + 40 + 20); assert.equal(o.kpi.fully, 0);
  assert.ok(!o.rows.some((r) => r.order_id === w.O3));
  const s1 = w.src('Sales Order', O1), back = s1.lines.filter((l) => l.component === 'Back')[0], side = s1.lines.filter((l) => l.component === 'Side')[0];
  const E1 = w.mkp({ source_type: 'Sales Order', source_id: O1 }, [w.ln(back, 30)]);
  let r = orderRow(w, O1); assert.deepEqual([r.ordered_pcs, r.packed_pcs, r.pending_pcs, r.status], [140, 30, 110, 'Partially Packed']); near(r.progress, 21.43, 'progress');
  o = t.ok('pack.orders', {}, w.view); assert.deepEqual([o.kpi.partial, o.kpi.not_started, o.kpi.pending_pcs], [1, 1, 130]);
  const g = t.ok('pack.order.get', { order_id: O1 }, w.view);
  const gb = g.lines.filter((l) => l.component === 'Back')[0], gs = g.lines.filter((l) => l.component === 'Side')[0];
  assert.deepEqual([gb.ordered_pcs, gb.packed_pcs, gb.pending_pcs, gb.status, gb.entry_ids], [100, 30, 70, 'Partially Packed', [E1]]); assert.equal(gb.progress, 30);
  assert.deepEqual([gs.packed_pcs, gs.pending_pcs, gs.status, gs.entry_ids], [0, 40, 'Not Started', []]);
  assert.equal(g.order.party_name, 'Alpha Coolers'); assert.equal(gb.resin, 'Dura'); assert.equal(gb.flute, 'EB'); assert.equal(gb.gsm, '');
  // finish the Back line from a second cut: the ORDER is still not complete because the Side line is untouched
  w.cut({ purpose: 'Sales Order', order_id: O1 }, [w.Z('Back', ...BACK, 40)]);
  const s2 = w.src('Sales Order', O1), back2 = s2.lines.filter((l) => l.component === 'Back')[0]; assert.equal(back2.available_pcs, 70);
  const E2 = w.mkp({ source_type: 'Sales Order', source_id: O1 }, [w.ln(back2, 70)]);
  r = orderRow(w, O1); assert.deepEqual([r.packed_pcs, r.pending_pcs, r.status], [100, 40, 'Partially Packed']); near(r.progress, 71.43);
  assert.deepEqual(t.ok('pack.order.get', { order_id: O1 }, w.view).lines.filter((l) => l.component === 'Back')[0].entry_ids.sort(), [E1, E2].sort(), 'both partial entries are linked and counted once');
  const side3 = w.src('Sales Order', O1).lines.filter((l) => l.component === 'Side')[0];
  w.mkp({ source_type: 'Sales Order', source_id: O1 }, [w.ln(side3, 40)]);
  r = orderRow(w, O1); assert.deepEqual([r.packed_pcs, r.pending_pcs, r.status, r.progress], [140, 0, 'Fully Packed', 100]);
  assert.equal(t.ok('pack.orders', {}, w.view).kpi.fully, 1);
  assert.equal(t.ok('pack.orders', { status: 'Fully Packed' }, w.view).rows.length, 1);
  assert.equal(err(t.call('pack.orders', { status: 'Done' }, w.view)).code, 'VALIDATION');
});

test('Q3 wrong sizes, stock packing and production-linked packing never complete or inflate an order', () => {
  const w = world(), t = w.t, O1 = w.O1, O2 = w.O2;
  // (a) pieces of a size that is not on the order, cut FOR the order, packed through the production ID
  const Cx = w.cut({ purpose: 'Sales Order', order_id: O1 }, [w.Z('Back', 1000, 500, 100, 500), w.Z('Back', ...BACK, 10)]);
  const sx = w.src('Daily Production', Cx), wrong = sx.lines.filter((l) => l.length_mm === 1000)[0], right = sx.lines.filter((l) => l.length_mm === 750)[0];
  const Ew = w.mkp({ source_type: 'Daily Production', source_id: Cx }, [w.ln(wrong, 500)]);
  let r = orderRow(w, O1); assert.deepEqual([r.packed_pcs, r.status], [0, 'Not Started'], '500 pcs of the wrong size complete nothing');
  const g = t.ok('pack.order.get', { order_id: O1 }, w.view); assert.equal(g.unmatched.length, 1); assert.deepEqual([g.unmatched[0].length_mm, g.unmatched[0].packed_pcs, g.unmatched[0].entry_ids], [1000, 500, [Ew]]);
  assert.ok(g.lines.every((l) => l.packed_pcs === 0));
  // (b) stock packing has no order link: counted against no order
  const Cs = w.cut({ purpose: 'Stock' }, [w.Z('Back', ...BACK, 50)]);
  w.mkp({ source_type: 'Daily Production', source_id: Cs }, [w.ln(w.src('Daily Production', Cs).lines[0], 50)]);
  const o = t.ok('pack.orders', {}, w.view); assert.equal(o.kpi.packed_pcs, 0); assert.equal(o.rows.find((x) => x.order_id === O2).packed_pcs, 0);
  // (c) production packing of a cut made FOR the order does count, once, and the Sales Order screen then offers only the rest
  const C2 = w.cut({ purpose: 'Sales Order', order_id: O2 }, [w.Z('Back', ...BACK, 20)]);
  const E = w.mkp({ source_type: 'Daily Production', source_id: C2 }, [w.ln(w.src('Daily Production', C2).lines[0], 12)]);
  r = orderRow(w, O2); assert.deepEqual([r.packed_pcs, r.pending_pcs, r.status], [12, 8, 'Partially Packed']);
  const s = w.src('Sales Order', O2).lines[0]; assert.deepEqual([s.ordered_pcs, s.packed_before, s.available_pcs], [20, 12, 8], 'no double counting between the two sources');
  assert.ok(w.save({ source_type: 'Sales Order', source_id: O2 }, [w.ln(s, 9)]).ok === false);
  w.mkp({ source_type: 'Sales Order', source_id: O2 }, [w.ln(s, 8)]);
  r = orderRow(w, O2); assert.deepEqual([r.packed_pcs, r.pending_pcs, r.status], [20, 0, 'Fully Packed']);
  assert.equal(t.ok('pack.order.get', { order_id: O2 }, w.view).entries.length, 2);
  assert.ok(E);
});

test('Q4 cancelling an entry: stops counting everywhere, frees the pieces, keeps history; edits keep counts right', () => {
  const w = world(), t = w.t, O2 = w.O2;
  const C = w.cut({ purpose: 'Sales Order', order_id: O2 }, [w.Z('Back', ...BACK, 20)]);
  const E = w.mkp({ source_type: 'Sales Order', source_id: O2 }, [w.ln(w.src('Sales Order', O2).lines[0], 15)]);
  assert.equal(orderRow(w, O2).packed_pcs, 15); assert.equal(w.report({ mode: 'all' }).kpi.pads, 15);
  // edit 15 -> 10 : status moves with it, no double counting
  const g = t.ok('pack.get', { entry_id: E }, w.view), L = w.src('Sales Order', O2, E).lines[0];
  w.mkp({ source_type: 'Sales Order', source_id: O2 }, [w.ln(L, 10)], { entry_id: E, expected_version: g.entry.version });
  assert.equal(orderRow(w, O2).packed_pcs, 10);
  const v2 = t.ok('pack.get', { entry_id: E }, w.view).entry.version;
  assert.equal(err(t.call('pack.cancel', { entry_id: E, reason: 'x', expected_version: v2 }, w.stores)).code, 'VALIDATION', 'a reason is required');
  assert.equal(err(t.call('pack.cancel', { entry_id: E, reason: 'wrong order', expected_version: v2 - 1 }, w.stores)).code, 'CONFLICT', 'stale form');
  const c = t.ok('pack.cancel', { entry_id: E, reason: 'Packed against the wrong order', expected_version: v2 }, w.stores); assert.equal(c.status, 'Cancelled');
  assert.equal(orderRow(w, O2).packed_pcs, 0); assert.equal(orderRow(w, O2).status, 'Not Started');
  assert.equal(w.report({ mode: 'all' }).kpi.pads, 0, 'the dashboard ignores a cancelled entry'); assert.equal(w.report({ mode: 'all' }).rows.length, 0);
  assert.equal(rp(w, { mode: 'custom', start: '2020-01-01', end: day(0) }).kpi.pads, 0); assert.equal(rl(w).rows.length, 0);
  assert.equal(w.src('Sales Order', O2).lines[0].available_pcs, 20, 'the pieces are packable again');
  assert.equal(err(t.call('pack.cancel', { entry_id: E, reason: 'again please' }, w.stores)).code, 'CONFLICT');
  assert.equal(err(w.save({ source_type: 'Sales Order', source_id: O2 }, [w.ln(L, 5)], { entry_id: E })).code, 'CONFLICT', 'a cancelled entry cannot be edited');
  assert.equal(err(ready(w, E)).code, 'CONFLICT');
  const h = t.ok('pack.get', { entry_id: E }, w.view); assert.equal(h.entry.status, 'Cancelled'); assert.equal(h.details.length, 1, 'its lines stay on file');
  assert.ok(h.history.some((a) => a.action === 'PAK_CANCEL' && /wrong order/.test(a.reason)));
  assert.ok(t.sheet('Packing_Status_Log').grid.length === 2);
  assert.equal(t.sheet('Packing_Source_Allocations').grid.length - 1, 0, 'allocations are released');
  // a replacement entry works and counts once
  w.mkp({ source_type: 'Sales Order', source_id: O2 }, [w.ln(w.src('Sales Order', O2).lines[0], 20)]); assert.equal(orderRow(w, O2).status, 'Fully Packed'); assert.equal(t.ok('pack.orders', {}, w.view).kpi.packed_pcs, 20);
  void C;
});

test('Q5 a modified order keeps its packing history (matched by size, not by line id)', () => {
  const w = world(), t = w.t, O2 = w.O2;
  w.cut({ purpose: 'Sales Order', order_id: O2 }, [w.Z('Back', ...BACK, 30)]);
  const E = w.mkp({ source_type: 'Sales Order', source_id: O2 }, [w.ln(w.src('Sales Order', O2).lines[0], 12)]);
  const before = t.ok('pack.order.get', { order_id: O2 }, w.view), lineId = before.lines[0].pad_line_id;
  const cur = t.ok('orders.get', { order_id: O2 }, w.admin).order, p = JSON.parse(JSON.stringify(cur)), keep = ['order_date', 'customer_id', 'customer_po', 'entry_type', 'order_source', 'priority', 'committed_dispatch_date', 'expected_delivery_date', 'payment_terms', 'delivery_address', 'packing_instructions', 'remarks'];
  const out = {}; keep.forEach((k) => { out[k] = p[k]; });
  out.models = p.models.map((m) => ({ line_id: m.line_id, model_name: m.model_name, resin_type: m.resin_type, color: m.color, spec_id: m.spec_id, spec_version: m.spec_version, pads: m.pads.map((q) => ({ line_id: q.line_id, pad_type: q.pad_type, length_mm: q.length_mm, width_mm: q.width_mm, thickness_mm: q.thickness_mm, distributor_mm: q.distributor_mm, quantity: 30, rate_per_cbm: q.rate_per_cbm })) }));
  out.attachment_ids = [];
  t.ok('orders.update', { order_id: O2, expected_version: cur.version, order: out, reason: 'Customer asked for 30' }, w.admin);
  const after = t.ok('pack.order.get', { order_id: O2 }, w.view);
  assert.ok(after.order.items_version > before.order.items_version, 'a new order version was created');
  assert.deepEqual([after.lines[0].ordered_pcs, after.lines[0].packed_pcs, after.lines[0].pending_pcs, after.lines[0].entry_ids], [30, 12, 18, [E]], 'history kept against the new quantity');
  const s = w.src('Sales Order', O2).lines[0]; assert.deepEqual([s.ordered_pcs, s.packed_before], [30, 12], 'the packing screen agrees');
  // the size itself is changed: the old pieces were packed to the OLD size, so they are shown as such and never complete the new line
  const cur2 = t.ok('orders.get', { order_id: O2 }, w.admin).order, out2 = JSON.parse(JSON.stringify(out));
  out2.models[0].pads[0].line_id = cur2.models[0].pads[0].line_id; out2.models[0].line_id = cur2.models[0].line_id; out2.models[0].pads[0].width_mm = 510;
  t.ok('orders.update', { order_id: O2, expected_version: cur2.version, order: out2, reason: 'Width changed' }, w.admin);
  const g2 = t.ok('pack.order.get', { order_id: O2 }, w.view);
  assert.deepEqual([g2.lines[0].width_mm, g2.lines[0].packed_pcs, g2.lines[0].pending_pcs, g2.lines[0].status], [510, 0, 30, 'Not Started']);
  assert.deepEqual([g2.unmatched.length, g2.unmatched[0].width_mm, g2.unmatched[0].packed_pcs, g2.unmatched[0].entry_ids], [1, 500, 12, [E]], 'packing history is kept, not lost');
  assert.equal(orderRow(w, O2).packed_pcs, 0);
  assert.equal(t.ok('pack.get', { entry_id: E }, w.view).entry.total_pcs, 12, 'the packing entry itself is untouched');
});

test('Q6 readiness: Packed → Ready → On Hold with a reason; audit; stale status refused', () => {
  const w = world(), t = w.t, C = w.cut({}, [w.Z('Back', ...BACK, 40)]);
  const E = w.mkp({ source_type: 'Daily Production', source_id: C }, [w.ln(w.src('Daily Production', C).lines[0], 40, OBX)]);
  let k = rl(w).kpi, r = rl(w).rows[0];
  assert.equal(r.readiness_status, 'Packed'); assert.deepEqual([k.ready_entries, k.ready_outboxes, k.hold_entries], [0, 0, 0], 'a Packed entry is not dispatch-ready');
  assert.deepEqual([r.total_outboxes, r.available_outboxes, r.dispatched_outboxes], [4, 4, 0]); near(r.available_outbox_cbm, 0.6656);
  assert.equal(err(ready(w, E, w.sales)).code, 'FORBIDDEN');
  const x = ready(w, E); assert.ok(x.ok, JSON.stringify(x)); assert.equal(x.data.status, 'Ready for Dispatch'); assert.equal(x.data.readiness.status, 'Ready for Dispatch');
  k = rl(w).kpi; assert.deepEqual([k.ready_entries, k.ready_outboxes, k.hold_entries], [1, 4, 0]); near(k.ready_outbox_cbm, 0.6656);
  assert.equal(err(ready(w, E)).code, 'CONFLICT', 'already ready');
  const bad = hold(w, E, ''); assert.equal(bad.error.code, 'VALIDATION'); assert.equal(bad.error.details[0].path, 'reason');
  assert.equal(err(t.call('pack.readiness', { entry_id: E, action: 'hold', reason: 'Quality check', expected_status: 'Packed' }, w.stores)).code, 'CONFLICT', 'stale status');
  assert.ok(hold(w, E, 'Surface cracks on 6 pads').ok);
  r = rl(w).rows[0]; k = rl(w).kpi; assert.equal(r.readiness_status, 'On Hold'); assert.equal(r.hold_reason, 'Surface cracks on 6 pads');
  assert.deepEqual([k.ready_entries, k.ready_outboxes, k.ready_outbox_cbm, k.hold_entries], [0, 0, 0, 1], 'On Hold stock is excluded from the available quantities');
  assert.equal(r.available_outboxes, 4, 'the cartons are still physically there');
  assert.equal(rl(w, { status: 'On Hold' }).rows.length, 1); assert.equal(rl(w, { status: 'Ready for Dispatch' }).rows.length, 0);
  assert.equal(rl(w, { status: 'On Hold' }).kpi.hold_entries, 1, 'cards ignore the status filter');
  assert.equal(err(t.call('pack.ready.list', { status: 'Dispatched' }, w.view)).code, 'VALIDATION');
  assert.ok(ready(w, E).ok); assert.equal(rl(w).kpi.ready_entries, 1);
  const g = t.ok('pack.ready.get', { entry_id: E }, w.view);
  assert.deepEqual(g.history.map((a) => a.action).filter((a) => /PAK_(READY|HOLD)/.test(a)).sort(), ['PAK_HOLD', 'PAK_READY', 'PAK_READY']);
  assert.equal(g.status_log.length, 3); assert.equal(g.status_log[1].reason, 'Surface cracks on 6 pads'); assert.equal(g.readiness.status, 'Ready for Dispatch');
  const f = rl(w, { q: 'Alpha' }); assert.equal(f.rows.length, 0); assert.equal(rl(w, { q: E }).rows.length, 1); assert.equal(rl(w, { start: day(0), end: day(0) }).rows.length, 0, 'filters by PACKING date');
  assert.equal(err(t.call('pack.ready.list', { start: day(0), end: day(-3) }, w.view)).code, 'VALIDATION');
});

test('Q7 dispatch links: partial dispatch, true carton piece counts, no over-dispatch, reversal, hold and entry locks', () => {
  const w = world(), t = w.t, C = w.cut({}, [w.Z('Back', ...BACK, 40)]);
  const E = w.mkp({ source_type: 'Daily Production', source_id: C }, [w.ln(w.src('Daily Production', C).lines[0], 40, OBX)]); const [D] = detailIds(w, E);
  assert.equal(err(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1 }])).code, 'VALIDATION', 'an entry not yet Ready cannot be dispatched');
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1 }])), /not been marked Ready/);
  ready(w, E);
  // validations
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 4 }])), /only 3 full carton/);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 0, partial_cartons: 0 }])), /enter the cartons/);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1.5 }])), /whole number/);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, partial_cartons: 2 }])), /0 or 1/);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: 'nope', full_cartons: 1 }])), /not found/);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1 }, { packing_detail_id: D, full_cartons: 1 }])), /twice/);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1 }], { date: day(2) })), /future/);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1 }], { date: day(-5) })), /before the packing date/);
  assert.match(paths(link(w, '', [{ packing_detail_id: D, full_cartons: 1 }])), /Dispatch Entry ID/);
  assert.equal(rows(t, 'Packing_Dispatch_Lines'), 0, 'nothing written by failed attempts');
  // partial dispatch: 2 of 3 full cartons
  const rid = t.rid(), a = link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 2 }], { rid }); assert.ok(a.ok, JSON.stringify(a));
  assert.deepEqual([a.data.entries[0].cartons, a.data.entries[0].pcs, a.data.entries[0].readiness_status, a.data.entries[0].available_outboxes], [2, 24, 'Partially Dispatched', 2]);
  assert.equal(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1 }], { rid }).data.replay, true, 'same request id: no second write'); assert.equal(rows(t, 'Packing_Dispatch_Lines'), 1);
  assert.match(paths(link(w, 'DSP-1', [{ packing_detail_id: D, full_cartons: 1 }])), /already linked/);
  let r = rl(w).rows[0], k = rl(w).kpi; assert.deepEqual([r.readiness_status, r.available_outboxes, r.dispatched_outboxes], ['Partially Dispatched', 2, 2]); near(r.available_outbox_cbm, 0.3328);
  assert.deepEqual([k.ready_entries, k.ready_outboxes], [1, 2]); near(k.ready_outbox_cbm, 0.3328);
  let g = t.ok('pack.ready.get', { entry_id: E }, w.view).details[0];
  assert.deepEqual([g.dispatched_full, g.remaining_full, g.remaining_partial, g.remaining_boxes, g.remaining_pcs, g.partial_carton_pcs], [2, 1, 1, 2, 16, 4]);
  assert.match(paths(link(w, 'DSP-2', [{ packing_detail_id: D, full_cartons: 2 }])), /only 1 full carton/, 'cannot exceed what is left');
  assert.equal(err(w.save({ source_type: 'Daily Production', source_id: C }, [w.ln(w.src('Daily Production', C, E).lines[0], 30, OBX)], { entry_id: E })).code, 'CONFLICT', 'an entry with dispatched cartons cannot be edited');
  assert.equal(err(t.call('pack.cancel', { entry_id: E, reason: 'mistake' }, w.stores)).code, 'CONFLICT');
  // the partly filled carton keeps its REAL piece count (4, not 12)
  const b = link(w, 'DSP-2', [{ packing_detail_id: D, partial_cartons: 1 }]); assert.ok(b.ok, JSON.stringify(b)); assert.equal(b.data.entries[0].pcs, 4);
  assert.match(paths(link(w, 'DSP-3', [{ packing_detail_id: D, partial_cartons: 1 }])), /partial carton was already dispatched/);
  g = t.ok('pack.ready.get', { entry_id: E }, w.view).details[0]; assert.deepEqual([g.remaining_boxes, g.remaining_pcs], [1, 12]);
  // hold the rest: it cannot be dispatched while On Hold, and it leaves the ready figures
  assert.ok(hold(w, E, 'Awaiting customer approval').ok);
  assert.match(paths(link(w, 'DSP-3', [{ packing_detail_id: D, full_cartons: 1 }])), /On Hold \(Awaiting customer approval\)/);
  assert.deepEqual([rl(w).kpi.ready_entries, rl(w).kpi.hold_entries], [0, 1]); assert.ok(ready(w, E).ok);
  const c = link(w, 'DSP-3', [{ packing_detail_id: D, full_cartons: 1 }]); assert.ok(c.ok); assert.equal(c.data.entries[0].readiness_status, 'Fully Dispatched');
  r = rl(w).rows[0]; k = rl(w).kpi; assert.deepEqual([r.readiness_status, r.available_outboxes, r.available_outbox_cbm, r.available_pcs], ['Fully Dispatched', 0, 0, 0]); assert.deepEqual([k.ready_entries, k.ready_outboxes, k.ready_outbox_cbm], [0, 0, 0], 'dispatched stock is not ready stock');
  assert.equal(err(hold(w, E, 'late hold')).code, 'CONFLICT'); assert.equal(err(ready(w, E)).code, 'CONFLICT');
  assert.equal(t.sheet('Packing_Dispatch_Lines').grid.slice(1).reduce((s, x) => s + Number(x[7]), 0), 40, 'every one of the 40 packed pieces is accounted for');
  // reversal puts DSP-2 (the partial carton) back, keeping the link on file
  assert.equal(err(t.call('pack.dispatch.reverse', { dispatch_entry_id: 'DSP-2', reason: '' }, w.stores)).code, 'VALIDATION');
  assert.equal(err(t.call('pack.dispatch.reverse', { dispatch_entry_id: 'NOPE', reason: 'cancelled' }, w.stores)).code, 'NOT_FOUND');
  const rv = t.ok('pack.dispatch.reverse', { dispatch_entry_id: 'DSP-2', reason: 'Dispatch entry cancelled' }, w.stores); assert.equal(rv.entries[0].readiness_status, 'Partially Dispatched');
  r = rl(w).rows[0]; assert.deepEqual([r.available_outboxes, r.readiness_status], [1, 'Partially Dispatched']); assert.equal(rl(w).kpi.ready_outboxes, 1);
  const lines = t.ok('pack.ready.get', { entry_id: E }, w.view).dispatch_lines; assert.deepEqual(lines.map((x) => x.state).sort(), ['Active', 'Active', 'Reversed']);
  assert.ok(t.ok('pack.ready.get', { entry_id: E }, w.view).history.some((x) => x.action === 'PAK_DISPATCH_REVERSE'));
  // the dashboard still shows what was PACKED (dispatch does not shrink packing history)
  assert.equal(w.report({ mode: 'all' }).kpi.pads, 40);
  // another entry that is Packed / On Hold is refused with the reason
  const C2 = w.cut({}, [w.Z('Back', ...BACK, 12)]), E2 = w.mkp({ source_type: 'Daily Production', source_id: C2 }, [w.ln(w.src('Daily Production', C2).lines[0], 12, OBX)]), [D2] = detailIds(w, E2);
  assert.match(paths(link(w, 'DSP-9', [{ packing_detail_id: D2, full_cartons: 1 }])), /not been marked Ready/);
  const wd = t.ok('pack.ready.list', { with_details: true }, w.view); assert.deepEqual(wd.details.map((x) => x.packing_entry_id), [E], 'Dispatch fetches only entries that are Ready with cartons left');
});

test('Q8 reports: daily, Monday-Sunday weekly, monthly, custom (inclusive); filters; groups never double count', () => {
  const w = world(), t = w.t, O1 = w.O1, O2 = w.O2;
  const K1 = w.cut({ purpose: 'Stock', flute: 'B' }, [w.Z('Back', 1200, 600, 50, 100)]), K2 = w.cut({ purpose: 'Sales Order', order_id: O1, flute: 'EB' }, [w.Z('Back', ...BACK, 200)]), K3 = w.cut({ purpose: 'Sales Order', order_id: O2, flute: 'E' }, [w.Z('Back', ...BACK, 20)]);
  const OB5 = { length_mm: 1250, width_mm: 650, height_mm: 300, pads_per_outbox: 5 };
  const pk = (date, type, id, pcs, ob, pick) => { const s = w.src(type, id), l = pick ? s.lines.filter(pick)[0] : s.lines[0]; return w.mkp({ source_type: type, source_id: id, packing_date: date }, [w.ln(l, pcs, ob)]); };
  const e1 = pk('2026-10-25', 'Daily Production', K1, 10, OB5), e2 = pk('2026-10-26', 'Daily Production', K2, 20, OBX), e3 = pk('2026-11-01', 'Daily Production', K2, 12, OBX), e4 = pk('2026-11-01', 'Daily Production', K1, 5, OB5), e5 = pk('2026-11-02', 'Daily Production', K2, 24, OBX), e6 = pk('2026-10-31', 'Sales Order', O2, 20, OBX);
  const cbm = (l, wd, th, n) => (l * wd * th * n) / 1e9;
  const pads = (r) => r.kpi.pads;
  // daily
  let d = rp(w, { mode: 'daily', date: '2026-11-01' }); assert.deepEqual([d.kpi.entries, d.kpi.pads, d.kpi.outboxes], [2, 17, 2]); near(d.kpi.pad_cbm, cbm(...BACK, 12) + cbm(1200, 600, 50, 5), 'pad cbm'); near(d.kpi.outbox_cbm, 0.8 * 0.52 * 0.4 + 1.25 * 0.65 * 0.3, 'outbox cbm');
  assert.equal(d.chart.unit, 'entry'); assert.deepEqual(d.chart.buckets.map((b) => b.key).sort(), [e3, e4].sort()); assert.equal(d.rows.length, 2);
  assert.equal(rp(w, { mode: 'daily', date: '2026-11-03' }).kpi.pads, 0);
  assert.equal(rp(w, { mode: 'daily' }).period.start, day(0), 'daily defaults to today');
  // weekly: Monday 26 Oct - Sunday 1 Nov, from any day inside it
  for (const any of ['2026-10-26', '2026-10-28', '2026-11-01']) { const wk = rp(w, { mode: 'weekly', date: any }); assert.deepEqual([wk.period.start, wk.period.end], ['2026-10-26', '2026-11-01'], any); assert.equal(pads(wk), 20 + 12 + 5 + 20, 'e2, e3, e4, e6 only (not Sun 25 Oct, not Mon 2 Nov)'); }
  const wk = rp(w, { mode: 'weekly', date: '2026-10-28' }); assert.equal(wk.chart.unit, 'day'); assert.deepEqual(wk.chart.buckets.map((b) => b.key), ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']);
  assert.deepEqual(wk.chart.buckets.map((b) => b.pads), [20, 0, 0, 0, 0, 20, 17]);
  assert.deepEqual(rp(w, { mode: 'weekly', date: '2026-11-02' }).period, { mode: 'weekly', start: '2026-11-02', end: '2026-11-08', date: '2026-11-02' });
  // monthly
  const oc = rp(w, { mode: 'monthly', month: '2026-10' }), nv = rp(w, { mode: 'monthly', month: '2026-11' });
  assert.equal(pads(oc), 10 + 20 + 20); assert.equal(pads(nv), 12 + 5 + 24); assert.equal(oc.chart.buckets.length, 31); assert.equal(nv.chart.buckets.length, 30); assert.equal(oc.period.end, '2026-10-31');
  assert.equal(rp(w, { mode: 'monthly', month: '2026-02' }).period.end, '2026-02-28');
  assert.equal(err(t.call('pack.rpt', { mode: 'monthly', month: '2026-13' }, w.view)).code, 'VALIDATION');
  assert.deepEqual(oc.summaries.party.map((x) => x.label).sort(), ['Alpha Coolers', 'Beta Industries', 'Stock / no party']); assert.ok(oc.summaries.size.length === 2);
  // custom: both boundary dates included
  assert.equal(pads(rp(w, { mode: 'custom', start: '2026-10-26', end: '2026-11-01' })), 57); assert.equal(pads(rp(w, { mode: 'custom', start: '2026-10-26', end: '2026-10-31' })), 40, 'end date inclusive'); assert.equal(pads(rp(w, { mode: 'custom', start: '2026-10-27', end: '2026-11-01' })), 37, 'start excluded when later');
  assert.equal(pads(rp(w, { mode: 'custom', start: '2026-10-25', end: '2026-10-25' })), 10, 'a single day, inclusive both ends');
  const bad = t.call('pack.rpt', { mode: 'custom', start: '2026-11-02', end: '2026-11-01' }, w.view); assert.equal(bad.error.code, 'VALIDATION'); assert.equal(bad.error.details[0].path, 'start');
  assert.equal(err(t.call('pack.rpt', { mode: 'custom', start: '', end: '2026-11-01' }, w.view)).code, 'VALIDATION');
  assert.equal(rp(w, { mode: 'custom', start: '2026-01-01', end: '2026-12-31' }).chart.unit, 'week');
  // the PACKING date is used, not the creation time (all entries were created today)
  assert.equal(pads(rp(w, { mode: 'custom', start: day(0), end: day(0) })), 0);
  // filters work together
  const full = { mode: 'custom', start: '2026-10-01', end: '2026-11-30' };
  assert.equal(pads(rp(w, Object.assign({ source_type: 'Sales Order' }, full))), 20); assert.equal(pads(rp(w, Object.assign({ source_type: 'Daily Production' }, full))), 10 + 20 + 12 + 5 + 24);
  assert.equal(pads(rp(w, Object.assign({ q: 'Alpha' }, full))), 20 + 12 + 24); assert.equal(pads(rp(w, Object.assign({ q: O2 }, full))), 20); assert.equal(pads(rp(w, Object.assign({ q: K1 }, full))), 15); assert.equal(pads(rp(w, Object.assign({ q: e5 }, full))), 24);
  assert.equal(pads(rp(w, Object.assign({ q: 'Alpha', source_type: 'Sales Order' }, full))), 0, 'filters combine');
  assert.equal(err(t.call('pack.rpt', Object.assign({ source_type: 'Dispatch' }, full), w.view)).code, 'VALIDATION');
  // every grouping adds up to the same totals: no double counting, and each uses the size-level lines
  const tot = rp(w, full);
  for (const g of ['date', 'party', 'source', 'size', 'resin', 'flute', 'gsm']) {
    const r = rp(w, Object.assign({ group_by: g }, full)); const s = (k) => r.groups.reduce((a, x) => a + x[k], 0);
    assert.equal(s('pads'), tot.kpi.pads, g); near(s('pad_cbm'), tot.kpi.pad_cbm, g); assert.equal(s('outboxes'), tot.kpi.outboxes, g); near(s('outbox_cbm'), tot.kpi.outbox_cbm, g);
  }
  const G = (g, p) => rp(w, Object.assign({ group_by: g }, p || full)).groups, by = (l, k) => l.filter((x) => x.label === k)[0];
  assert.equal(by(G('size'), '750 × 500 × 100').pads, 20 + 12 + 24 + 20); assert.equal(by(G('size'), '1200 × 600 × 50').pads, 15);
  assert.equal(by(G('party'), 'Alpha Coolers').pads, 56); assert.equal(by(G('party'), 'Beta Industries').pads, 20); assert.equal(by(G('party'), 'Stock / no party').pads, 15);
  assert.equal(by(G('resin'), 'Dura').pads, 56); assert.equal(by(G('resin'), 'Regular').pads, 20); assert.equal(by(G('resin'), 'Not recorded').pads, 15);
  assert.equal(by(G('flute'), 'EB').pads, 56); assert.equal(by(G('flute'), 'B').pads, 15); assert.equal(G('gsm').length, 1); assert.equal(G('gsm')[0].label, 'Not recorded');
  assert.equal(by(G('source'), 'Sales Order · ' + O2).pads, 20); assert.equal(by(G('source'), 'Daily Production · ' + K2).pads, 56);
  assert.deepEqual(G('date').map((x) => x.label), ['2026-10-25', '2026-10-26', '2026-10-31', '2026-11-01', '2026-11-02']);
  assert.equal(by(G('date'), '2026-11-01').entries, 2);
  assert.equal(err(t.call('pack.rpt', Object.assign({ group_by: 'colour' }, full), w.view)).code, 'VALIDATION');
  // detail register: one row per size line, all columns
  assert.equal(tot.rows.length, 6); const row = tot.rows.filter((x) => x.packing_entry_id === e3)[0];
  assert.deepEqual([row.packing_date, row.source_type, row.source_id, row.order_id, row.party_name, row.component, row.length_mm, row.thickness_mm, row.resin, row.flute, row.packed_pcs, row.full_outboxes, row.partial_pads, row.total_outboxes, row.outbox_length_mm, row.status],
    ['2026-11-01', 'Daily Production', K2, O1, 'Alpha Coolers', 'Back', 750, 100, 'Dura', 'EB', 12, 1, 0, 1, 800, 'Packed']);
  // multi-size entry: each size is its own register row, the entry is counted once in KPIs
  const KM = w.cut({}, [w.Z('Back', 300, 200, 20, 10), w.Z('Side', 400, 200, 20, 10)]), sm = w.src('Daily Production', KM);
  const em = w.mkp({ source_type: 'Daily Production', source_id: KM, packing_date: '2026-10-27' }, [w.ln(sm.lines[0], 10), w.ln(sm.lines[1], 10)]);
  const day27 = rp(w, { mode: 'daily', date: '2026-10-27' }); assert.deepEqual([day27.kpi.entries, day27.rows.length, day27.kpi.pads], [1, 2, 20]); assert.deepEqual(day27.rows.map((x) => x.packing_entry_id), [em, em]);
  // reads never write
  void e1; void e2; void e4; void e6;
});

test('Q9 the new screens only read: nothing else changes, and a failed write leaves nothing behind', () => {
  const w = world(), t = w.t, C = w.cut({}, [w.Z('Back', ...BACK, 24)]);
  const E = w.mkp({ source_type: 'Daily Production', source_id: C }, [w.ln(w.src('Daily Production', C).lines[0], 24, OBX)]); ready(w, E);
  const names = t.env.ss.getSheets().map((s) => s.name).filter((n) => n !== 'Audit_Log' && n !== 'Sessions' && n !== 'Users'), s0 = snap(t, names);
  t.ok('pack.orders', {}, w.view); t.ok('pack.order.get', { order_id: w.O1 }, w.view); t.ok('pack.ready.list', { with_details: true }, w.view); t.ok('pack.ready.get', { entry_id: E }, w.view); t.ok('pack.rpt', { group_by: 'size' }, w.view);
  assert.equal(snap(t, names), s0, 'reading writes nothing');
  link(w, 'DSP-1', [{ packing_detail_id: detailIds(w, E)[0], full_cartons: 9 }]); link(w, 'DSP-1', [], {});
  assert.equal(snap(t, names), s0, 'refused dispatches write nothing');
  const other = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Cutting_Entries', 'Cutting_Entry_Sizes', 'RM_Stock_Ledger', 'Resin_Production_Entries'], o0 = snap(t, other);
  hold(w, E, 'check'); ready(w, E); link(w, 'DSP-2', [{ packing_detail_id: detailIds(w, E)[0], full_cartons: 1 }]); t.ok('pack.dispatch.reverse', { dispatch_entry_id: 'DSP-2', reason: 'undo' }, w.stores); t.ok('pack.cancel', { entry_id: E, reason: 'duplicate entry' }, w.stores);
  assert.equal(snap(t, other), o0, 'Sales, Cutting, Resin and Raw Material tables are untouched');
  assert.equal(t.ok('audit.verify', {}, w.admin).ok, true, 'the audit chain is still intact');
});

test('Q9 per-size traceability: pack.orders lists only confirmed contributing entries (date, pieces, outboxes, status, source); draft and cancelled never appear', () => {
  const w = world(), t = w.t, O1 = w.O1;
  w.cut({ purpose: 'Sales Order', order_id: O1 }, [w.Z('Back', ...BACK, 60)]);
  const back = w.src('Sales Order', O1).lines.filter((l) => l.component === 'Back')[0];
  const E1 = w.mkp({ source_type: 'Sales Order', source_id: O1 }, [w.ln(back, 20)]);
  const E2 = w.mkp({ source_type: 'Sales Order', source_id: O1 }, [w.ln(back, 10)]);
  t.ok('pack.cancel', { entry_id: E2, reason: 'counted twice', expected_version: t.ok('pack.get', { entry_id: E2 }, w.view).entry.version }, w.stores || w.admin);
  const r = orderRow(w, O1), b = r.lines_detail.filter((l) => l.component === 'Back')[0];
  assert.equal(b.packed_pcs, 20); assert.equal(b.contrib.length, 1);
  assert.deepEqual([b.contrib[0].entry_id, b.contrib[0].packed_pcs, b.contrib[0].status], [E1, 20, 'Packed']);
  assert.ok(b.contrib[0].outboxes > 0 && /×/.test(b.contrib[0].outbox) && b.contrib[0].source_id === O1 && b.contrib[0].packing_date);
});

test('Q10 pack.ready.orders: order-level roll-up reconciles with entry readiness, never double counts, history split, reads write nothing', () => {
  const w = world(), t = w.t, ro = (p) => t.ok('pack.ready.orders', p || {}, w.view);
  const C1 = w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', ...BACK, 60), w.Z('Side', 500, 400, 100, 40)]);
  const C2 = w.cut({ purpose: 'Sales Order', order_id: w.O2 }, [w.Z('Back', ...BACK, 20)]);
  const C3 = w.cut({}, [w.Z('Back', 300, 300, 30, 24)]);
  const E1 = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.src('Sales Order', w.O1).lines[0], 36, OBX)]);          // O1 entry 1 (3 boxes)
  const E1b = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.src('Sales Order', w.O1).lines[1], 24, OBX)]);         // O1 entry 2 (2 boxes), stays unapproved
  const E2 = w.mkp({ source_type: 'Sales Order', source_id: w.O2 }, [w.ln(w.src('Sales Order', w.O2).lines[0], 20, OBX)]);          // O2 -> held
  const E3 = w.mkp({ source_type: 'Daily Production', source_id: C3 }, [w.ln(w.src('Daily Production', C3).lines[0], 24, OBX)]);  // stock, no order
  let d = ro();
  assert.deepEqual(d.rows.map((r) => r.status).sort(), ['Packed', 'Packed', 'Packed'], 'nothing is Ready until approved');
  assert.equal(d.kpi.ready_outboxes, 0); assert.equal(d.rows.length, 3, 'O1 (2 entries) + O2 + one stock row');
  ready(w, E1); ready(w, E3); hold(w, E2, 'Quality check pending');
  d = ro(); const by = (id) => d.rows.filter((r) => r.order_id === id || (!r.order_id && id === 'STOCK'))[0];
  const o1 = by(w.O1), o2 = by(w.O2), st = by('STOCK');
  assert.equal(o1.status, 'Ready for Dispatch'); assert.equal(o1.entry_count, 2);
  assert.equal(o1.packed_pcs, 60); assert.equal(o1.packed_outboxes, 5); assert.equal(o1.available_outboxes, 3, 'only the approved entry is dispatchable'); assert.equal(o1.awaiting_outboxes, 2);
  assert.equal(o2.status, 'On Hold'); assert.equal(o2.available_outboxes, 0); assert.equal(o2.held_outboxes, 2); assert.match(o2.hold_reasons, /Quality/);
  assert.equal(st.kind, 'stock'); assert.equal(st.status, 'Ready for Dispatch');
  const k = d.kpi, L = rl(w).kpi; assert.equal(k.ready_outboxes, L.ready_outboxes, 'orders KPI equals the entry KPI'); near(k.ready_outbox_cbm, L.ready_outbox_cbm);
  assert.deepEqual([k.ready_orders, k.hold_orders, k.packed_orders, k.partial_orders], [2, 1, 0, 0]);
  assert.deepEqual([d.stock.outboxes, d.stock.awaiting_outboxes, d.stock.held_outboxes], [k.ready_outboxes, 2, 2]);
  assert.equal(o1.proceed_entry, E1); assert.ok(o1.entries[0].details[0].model_name === 'VGS-7200', 'model name comes from the sales order'); assert.ok(d.insights.length >= 3);
  // reading changed nothing
  const before = snap(t, ['Packing_Entries', 'Packing_Entry_Details', 'Packing_Dispatch_Lines', 'Packing_Status_Log']); ro(); ro({ q_party: 'alpha' }); assert.equal(snap(t, ['Packing_Entries', 'Packing_Entry_Details', 'Packing_Dispatch_Lines', 'Packing_Status_Log']), before);
  // filters work together
  assert.equal(ro({ q_party: 'beta' }).rows.length, 1); assert.equal(ro({ q_order: w.O1 }).rows.length, 1); assert.equal(ro({ q_entry: E1b }).rows.length, 1, 'entry filter finds its order'); assert.equal(ro({ q_entry: E1b }).rows[0].order_id, w.O1);
  assert.equal(ro({ status: 'On Hold' }).rows.length, 1); assert.equal(ro({ q_party: 'alpha', status: 'On Hold' }).rows.length, 0);
  assert.equal(ro({ start: day(0) }).rows.length, 0, 'packed yesterday: not in a window starting today'); assert.equal(err(t.call('pack.ready.orders', { status: 'Bogus' }, w.view)).code, 'VALIDATION');
  // partial dispatch keeps it in the queue; full dispatch moves it to history
  const [D1] = detailIds(w, E1); assert.ok(link(w, 'DSP-A', [{ packing_detail_id: D1, full_cartons: 2 }]).ok);
  d = ro(); let a = d.rows.filter((r) => r.order_id === w.O1)[0]; assert.equal(a.status, 'Partially Dispatched'); assert.equal(a.available_outboxes, 1); assert.equal(a.dispatched_outboxes, 2); assert.equal(a.progress, 40); assert.equal(d.kpi.partial_orders, 1);
  assert.ok(link(w, 'DSP-B', [{ packing_detail_id: D1, full_cartons: 1 }]).ok); ready(w, E1b); const [D1b] = detailIds(w, E1b); assert.ok(link(w, 'DSP-C', [{ packing_detail_id: D1b, full_cartons: 2 }]).ok);
  d = ro(); assert.equal(d.rows.filter((r) => r.order_id === w.O1).length, 0, 'fully dispatched leaves the active queue'); assert.equal(d.kpi.completed_orders, 1);
  const h = ro({ view: 'history' }); assert.equal(h.rows.length, 1); assert.equal(h.rows[0].status, 'Fully Dispatched'); assert.equal(h.rows[0].progress, 100); assert.equal(h.rows[0].available_outboxes, 0);
  assert.equal(rows(t, 'Packing_Dispatch_Lines'), 3, 'only the three confirmed links exist');
});

test('Q11 Packing Report: Customer and Model filters, Sales Order and Model grouping, one count per entry', () => {
  const w = world(), t = w.t, O4 = (() => { const pad = (type, l, wd, th, q) => ({ pad_type: type, length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 }); const c = t.mkCust({ customer_name: 'Gamma Air' }); return t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: 'GA-1', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 600, 400, 100, 24)] }, { model_name: 'GA-2', resin_type: 'Dura', color: 'Green', pads: [pad('Side', 300, 300, 30, 24)] }] }), request_id: t.rid() }, w.admin).order.order_id; })();
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40)]); w.cut({ purpose: 'Sales Order', order_id: O4 }, [w.Z('Back', 600, 400, 100, 24), w.Z('Side', 300, 300, 30, 24)]);
  const pk = (type, id, lines) => { const src = w.src(type, id); return w.mkp({ source_type: type, source_id: id, packing_date: day(0) }, lines.map((l) => w.ln(src.lines.find((x) => x.component === l[0]), l[1], OBX))); };
  const E1 = pk('Sales Order', w.O1, [['Back', 48]]), E4 = pk('Sales Order', O4, [['Back', 24], ['Side', 24]]);
  const snapB = snap(t, ['Packing_Entries', 'Packing_Entry_Details', 'Sales_Orders']);
  const all = rp(w, { mode: 'daily', date: day(0) });
  assert.deepEqual(all.options.parties, ['Alpha Coolers', 'Gamma Air']); assert.deepEqual(all.options.models, ['GA-1', 'GA-2', 'VGS-7200']);
  assert.equal(all.kpi.entries, 2); assert.equal(all.kpi.pads, 96); assert.ok(all.rows.every((r) => r.model_name), 'every line carries its model');
  const g = (p) => rp(w, Object.assign({ mode: 'daily', date: day(0) }, p));
  assert.equal(g({ party: 'Gamma Air' }).kpi.pads, 48); assert.equal(g({ party: 'Gamma Air', model: 'GA-2' }).kpi.pads, 24); assert.equal(g({ party: 'Alpha Coolers', model: 'GA-2' }).kpi.pads, 0, 'filters combine');
  assert.equal(g({ model: 'GA-2' }).kpi.entries, 1, 'one entry, two models: a model filter keeps the entry once');
  const mg = g({ group_by: 'model' }).groups; assert.equal(mg.length, 3); assert.equal(mg.reduce((a, x) => a + x.entries, 0), 4 - 1, 'the two-model entry shows in both of its model groups'); assert.equal(mg.reduce((a, x) => a + x.pads, 0), all.kpi.pads);
  const og = g({ group_by: 'order' }).groups; assert.deepEqual(og.map((x) => x.label).sort(), [O4, w.O1].sort()); assert.equal(og.reduce((a, x) => a + x.outboxes, 0), all.kpi.outboxes);
  assert.equal(snap(t, ['Packing_Entries', 'Packing_Entry_Details', 'Sales_Orders']), snapB, 'reports write nothing'); assert.ok([E1, E4].every(Boolean));
});
