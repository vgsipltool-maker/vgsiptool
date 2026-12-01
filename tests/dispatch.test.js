/* Backend verification for the Dispatch Department (backend/ProdDispatch.gs).  node --test tests/dispatch.test.js  (and FILE_ORDER=reverse) */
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



const OBX = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12 }, BOX = (800 * 520 * 400) / 1e9;
const ready = (w, id) => w.t.ok('pack.readiness', { entry_id: id, action: 'ready' }, w.stores);
const dids = (w, id) => w.t.ok('pack.get', { entry_id: id }, w.view).details.map((d) => d.packing_detail_id);
const TR = { vehicle_no: 'HR55 AB 1234', transporter: 'Shree Roadlines', driver_name: 'Ramesh', driver_mobile: '9876543210', lr_gr_no: 'LR-77', invoice_no: 'INV-1', challan_no: 'DC-1', transport_mode: 'Road', remarks: '' };
function setup() {
  const w = world(), t = w.t;
  const cA = w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40)]);
  const cS = w.cut({ purpose: 'Stock', flute: 'E' }, [w.Z('Back', 750, 500, 100, 24)]);
  w.A = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 0), 30, OBX)]);       // Back 30: 2 full + 6 partial = 3 cartons
  w.B = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 1), 15, OBX)]);       // Side 15: 1 full + 3 partial = 2 cartons
  w.S = w.mkp({ source_type: 'Daily Production', source_id: cS }, [w.ln(w.line(w.src('Daily Production', cS), 0), 24, OBX)]);  // stock Back 24: 2 full cartons
  w.dash = (p, tok) => t.ok('disp.dash', p || {}, tok || w.view);
  w.conf = (o, tok) => t.call('disp.confirm', Object.assign({ request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: TR, lines: [] }, o), tok || w.stores);
  w.confOk = (o, tok) => { const r = w.conf(o, tok); assert.ok(r.ok, JSON.stringify(r)); return r.data; };
  return w;
}
const L = (id, full, part, extra) => Object.assign({ packing_detail_id: id, full_cartons: full, partial_cartons: part }, extra || {});

test('D1 install: new tab, roles, empty dashboard reads nothing and writes nothing', () => {
  const w = world(), t = w.t;
  assert.ok(t.sheet('Dispatch_Entries'), 'the new tab is created by Set up'); assert.equal(rows(t, 'Dispatch_Entries'), 0);
  const d = t.ok('disp.dash', {}, w.view); assert.equal(d.kpi.entries, 0); assert.equal(d.kpi.dispatched_pcs, 0); assert.equal(d.packed.length, 0); assert.equal(d.stock.length, 0);
  assert.equal(d.kpi.open_orders, 2, 'two open orders (the cancelled one is not open)');
  assert.equal(err(t.call('disp.confirm', { request_id: t.rid() }, w.view)).code, 'FORBIDDEN'); assert.equal(err(t.call('disp.dash', {}, w.sales)).code, 'FORBIDDEN');
});

test('D2 a packed order appears on the dashboard only when Ready; party, consignee and delivery city are shown', () => {
  const w = setup(), t = w.t; let d = w.dash();
  assert.equal(d.packed.length, 0, 'Packed but not approved: not offered for dispatch'); assert.equal(d.awaiting_ready, 3);
  ready(w, w.A); ready(w, w.S); d = w.dash();
  assert.equal(d.packed.length, 1); const r = d.packed[0];
  assert.equal(r.order_id, w.O1); assert.equal(r.party_name, 'Alpha Coolers'); assert.equal(r.consignee_name, 'Alpha Coolers'); assert.ok(r.delivery_city, 'city comes from the customer'); assert.equal(r.ordered_pcs, 140); assert.equal(r.packed_pcs, 45);
  assert.equal(r.dispatched_pcs, 0); assert.equal(r.available_pcs, 30); assert.equal(r.ready_outboxes, 3); near(r.available_outbox_cbm, 3 * BOX); assert.equal(r.dispatch_status, 'Pending Dispatch'); assert.equal(r.sizes[0].component, 'Back');
  assert.equal(d.stock.length, 1); assert.equal(d.stock[0].available_pcs, 24); assert.equal(d.stock[0].reserved_for, '');
  assert.equal(d.kpi.ready_orders, 1); assert.equal(d.kpi.ready_outboxes, 5); assert.equal(d.kpi.stock_pcs, 24); assert.equal(d.kpi.pending_pcs, 140 + 20);
  const p1 = d.parties.filter((x) => x.order_id === w.O1)[0]; assert.equal(p1.pending_pcs, 140); assert.equal(p1.packing_status, 'Partially Packed'); assert.equal(p1.stock_available_pcs, 24, 'stock of the Back size could cover 24 of what O1 still needs');
  assert.equal(w.dash({ q: 'beta' }).parties.length, 1); assert.equal(w.dash({ status: 'Fully Dispatched' }).parties.length, 0);
});

test('D3 New Dispatch Entry data: order, delivery defaults and the cartons that exist', () => {
  const w = setup(), t = w.t; ready(w, w.A); ready(w, w.S);
  const s = t.ok('disp.source', { source_type: 'Packed Orders', order_id: w.O1 }, w.stores);
  assert.equal(s.order.consignee_name, 'Alpha Coolers'); assert.equal(s.order.party_name, 'Alpha Coolers'); assert.ok('delivery_address' in s.order && 'contact_person' in s.order && 'customer_po' in s.order && 'brand_name' in s.order);
  assert.equal(s.lines.length, 1); const l = s.lines[0]; assert.equal(l.remaining_full, 2); assert.equal(l.remaining_partial, 1); assert.equal(l.partial_pads, 6); assert.equal(l.pads_per_outbox, 12); assert.equal(l.order_pending_pcs, 100);
  const st = t.ok('disp.source', { source_type: 'Finished Goods Stock', order_id: w.O1 }, w.stores); assert.equal(st.lines.length, 1); assert.equal(st.lines[0].packing_entry_id, w.S);
  const st2 = t.ok('disp.source', { source_type: 'Finished Goods Stock', order_id: w.O2 }, w.stores); assert.equal(st2.lines.length, 1, 'O2 also needs Back 750×500×100');
  assert.equal(err(t.call('disp.source', { source_type: 'Packed Orders', order_id: 'NOPE' }, w.stores)).code, 'NOT_FOUND');
});

test('D4 confirm: vehicle mandatory, pad CBM and outbox CBM kept apart, balances move, Sales untouched', () => {
  const w = setup(), t = w.t; ready(w, w.A); const sales0 = snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers']), line = L(dids(w, w.A)[0], 2, 1);
  let r = w.conf({ lines: [line], transport: Object.assign({}, TR, { vehicle_no: '' }) }); assert.equal(err(r).code, 'VALIDATION'); assert.ok(/transport.vehicle_no/.test(paths(r)));
  r = w.conf({ lines: [line], dispatch_date: day(2) }); assert.ok(/dispatch_date/.test(paths(r)));
  r = w.conf({ lines: [line], transport: Object.assign({}, TR, { driver_mobile: '123' }) }); assert.ok(/driver_mobile/.test(paths(r)));
  assert.equal(rows(t, 'Dispatch_Entries'), 0, 'refused requests leave nothing behind'); assert.equal(rows(t, 'Packing_Dispatch_Lines'), 0);
  const ok = w.confOk({ lines: [line] }); assert.match(ok.dispatch_id, /^DSP-\d{4}-\d{4}$/);
  assert.equal(ok.total_pads, 30); assert.equal(ok.total_outboxes, 3); near(ok.total_pad_cbm, (750 * 500 * 100 * 30) / 1e9); near(ok.total_outbox_cbm, 3 * BOX); assert.notEqual(ok.total_pad_cbm, ok.total_outbox_cbm);
  const g = t.ok('disp.get', { dispatch_id: ok.dispatch_id }, w.view); assert.equal(g.dispatch.vehicle_no, 'HR55 AB 1234'); assert.equal(g.dispatch.consignee_name, 'Alpha Coolers'); assert.equal(g.dispatch.status, 'Confirmed'); assert.equal(g.lines.length, 1); assert.equal(g.lines[0].partial_pads, 6);
  const a = t.ok('pack.ready.get', { entry_id: w.A }, w.view); assert.equal(a.readiness.status, 'Fully Dispatched', 'the Packing Department sees the same ledger'); assert.equal(a.dispatch_lines[0].dispatch_entry_id, ok.dispatch_id);
  const o = t.ok('disp.orders', {}, w.view).rows.filter((x) => x.order_id === w.O1)[0]; assert.equal(o.dispatched_pcs, 30); assert.equal(o.pending_pcs, 110); assert.equal(o.status, 'Partially Dispatched'); assert.equal(o.dispatches, 1);
  const k = w.dash().kpi; assert.equal(k.entries, 1); assert.equal(k.dispatched_pcs, 30); near(k.dispatched_cbm, ok.total_pad_cbm); near(k.dispatched_outbox_cbm, ok.total_outbox_cbm); assert.equal(w.dash().packed.length, 0, 'nothing left to dispatch from A');
  assert.equal(sales0, snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers']), 'dispatching never edits Sales');
});

test('D5 delivery override: needs a reason, applies to this dispatch only, original kept, audited', () => {
  const w = setup(), t = w.t; ready(w, w.A); const line = L(dids(w, w.A)[0], 2, 0), ord0 = snap(t, ['Sales_Orders', 'Customers']);
  const dl = { consignee_name: 'Alpha Coolers - Jaipur Warehouse', delivery_address: 'Plot 9, RIICO, Jaipur', delivery_city: 'Jaipur', contact_person: 'Mr Sharma', contact_phone: '9811122233' };
  let r = w.conf({ lines: [line], delivery: dl }); assert.ok(/delivery.override/.test(paths(r)), 'a changed consignee without the override switch is refused');
  r = w.conf({ lines: [line], delivery: Object.assign({ override: true, reason: '' }, dl) }); assert.ok(/delivery.reason/.test(paths(r)));
  const ok = w.confOk({ lines: [line], delivery: Object.assign({ override: true, reason: 'Goods go to the Jaipur godown' }, dl) });
  const g = t.ok('disp.get', { dispatch_id: ok.dispatch_id }, w.view); assert.equal(g.dispatch.consignee_name, 'Alpha Coolers - Jaipur Warehouse'); assert.equal(g.dispatch.delivery_city, 'Jaipur'); assert.equal(g.dispatch.party_name, 'Alpha Coolers', 'the ordering party is recorded separately');
  assert.equal(g.dispatch.delivery_override, 'Yes'); assert.equal(g.original_delivery.consignee_name, 'Alpha Coolers'); assert.ok(g.history.some((h) => h.action === 'DSP_DELIVERY_OVERRIDE' && /Jaipur godown/.test(h.reason)));
  assert.equal(ord0, snap(t, ['Sales_Orders', 'Customers']), 'the Sales Order and the Customer master are unchanged');
  const next = t.ok('disp.source', { source_type: 'Packed Orders', order_id: w.O1 }, w.stores); assert.equal(next.order.consignee_name, 'Alpha Coolers', 'the next dispatch starts from the Sales Order again');
});

test('D6 partial dispatch, a second dispatch, and no over-dispatch', () => {
  const w = setup(), t = w.t; ready(w, w.A); ready(w, w.B); const a = dids(w, w.A)[0], b = dids(w, w.B)[0];
  let r = w.conf({ lines: [L(a, 3, 0)] }); assert.ok(/only 2 full carton/.test(paths(r)), paths(r));
  r = w.conf({ lines: [L(a, 0, 0)] }); assert.equal(err(r).code, 'VALIDATION');
  const d1 = w.confOk({ lines: [L(a, 1, 0)] }); assert.equal(d1.total_pads, 12); assert.equal(t.ok('pack.ready.get', { entry_id: w.A }, w.view).readiness.status, 'Partially Dispatched');
  let o = t.ok('disp.orders', {}, w.view).rows.filter((x) => x.order_id === w.O1)[0]; assert.equal(o.dispatched_pcs, 12); assert.equal(o.pending_pcs, 128);
  const d2 = w.confOk({ lines: [L(a, 1, 1), L(b, 1, 1)] }); assert.equal(d2.total_pads, 12 + 6 + 12 + 3, 'a partial carton keeps its real pieces'); assert.equal(d2.total_outboxes, 4);
  o = t.ok('disp.orders', {}, w.view).rows.filter((x) => x.order_id === w.O1)[0]; assert.equal(o.dispatched_pcs, 12 + 33); assert.equal(o.pending_pcs, 140 - 45); assert.equal(o.status, 'Partially Dispatched'); assert.equal(o.dispatches, 2); assert.equal(o.completion, Math.round((45 / 140) * 10000) / 100);
  assert.ok(/no more|only|already/.test(paths(w.conf({ lines: [L(a, 1, 0)] }))), 'the cartons are gone');
  const og = t.ok('disp.order.get', { order_id: w.O1 }, w.view); assert.equal(og.history.length, 2); assert.equal(og.lines.filter((x) => x.component === 'Back')[0].dispatched_pcs, 30);
});

test('D7 an order is Fully Dispatched only when every size is, and cannot be over-shipped', () => {
  const w = setup(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O2, flute: 'E' }, [w.Z('Back', 750, 500, 100, 20)]);
  const e2 = w.mkp({ source_type: 'Sales Order', source_id: w.O2 }, [w.ln(w.line(w.src('Sales Order', w.O2), 0), 20, OBX)]); ready(w, e2);
  assert.equal(w.confOk({ order_id: w.O2, lines: [L(dids(w, e2)[0], 1, 1)] }).total_pads, 20);
  const o2 = t.ok('disp.orders', {}, w.view).rows.filter((x) => x.order_id === w.O2)[0]; assert.equal(o2.status, 'Fully Dispatched'); assert.equal(o2.pending_pcs, 0); assert.equal(o2.completion, 100);
  const k = w.dash().kpi; assert.equal(k.open_orders, 1, 'a fully dispatched order is no longer open');
  ready(w, w.S); const r = w.conf({ source_type: 'Finished Goods Stock', order_id: w.O2, lines: [L(dids(w, w.S)[0], 1, 0)] });
  assert.ok(/needs only 0 more/.test(paths(r)), paths(r));
});

test('D8 stock dispatch: unreserved stock only, size must match, never more than the order needs', () => {
  const w = setup(), t = w.t; ready(w, w.S); ready(w, w.A); const s = dids(w, w.S)[0], a = dids(w, w.A)[0];
  let r = w.conf({ source_type: 'Finished Goods Stock', lines: [L(a, 1, 0)] }); assert.ok(/reserved for/.test(paths(r)), 'packing made for an order is reserved');
  r = w.conf({ source_type: 'Packed Orders', lines: [L(s, 1, 0)] }); assert.ok(/stock, dispatch it as Finished Goods Stock/.test(paths(r)));
  w.cut({ purpose: 'Stock', flute: 'E' }, [w.Z('Back', 900, 450, 60, 12)]);
  const odd = w.mkp({ source_type: 'Daily Production', source_id: t.sheet('Cutting_Entries').grid[3][0] }, [w.ln(w.line(w.src('Daily Production', t.sheet('Cutting_Entries').grid[3][0]), 0), 12, OBX)]); ready(w, odd);
  r = w.conf({ source_type: 'Finished Goods Stock', lines: [L(dids(w, odd)[0], 1, 0)] }); assert.ok(/not on Sales Order/.test(paths(r)), paths(r));
  const ok = w.confOk({ source_type: 'Finished Goods Stock', order_id: w.O2, lines: [L(s, 1, 0)] });
  assert.equal(ok.total_pads, 12); assert.equal(t.ok('pack.ready.get', { entry_id: w.S }, w.view).readiness.available_pcs, 12); assert.equal(w.dash().stock.filter((x) => x.packing_entry_id === w.S)[0].available_pcs, 12);
  r = w.conf({ source_type: 'Finished Goods Stock', order_id: w.O2, lines: [L(s, 1, 0)] }); assert.ok(/needs only 8 more/.test(paths(r)), 'O2 ordered 20, 12 gone, a 12-pad carton would be over-shipping: ' + paths(r));
  const o2 = t.ok('disp.orders', {}, w.view).rows.filter((x) => x.order_id === w.O2)[0]; assert.equal(o2.dispatched_pcs, 12); assert.equal(o2.packed_pcs, 0, 'stock is not counted as packed for the order');
});

test('D9 duplicate submissions create one dispatch and deduct once', () => {
  const w = setup(), t = w.t; ready(w, w.A); const a = dids(w, w.A)[0], rid = t.rid();
  const first = w.confOk({ request_id: rid, lines: [L(a, 1, 0)] }), again = w.confOk({ request_id: rid, lines: [L(a, 1, 0)] });
  assert.equal(again.dispatch_id, first.dispatch_id); assert.equal(again.replay, true); assert.equal(rows(t, 'Dispatch_Entries'), 1); assert.equal(rows(t, 'Packing_Dispatch_Lines'), 1);
  assert.equal(t.ok('pack.ready.get', { entry_id: w.A }, w.view).readiness.available_pcs, 18, 'deducted once');
  const clash = w.conf({ lines: [L(a, 2, 0)] }); assert.equal(err(clash).code, 'VALIDATION', 'a second request for cartons that no longer exist is refused');
});

test('D10 carton override: needs authority and a reason, changes CBM only', () => {
  const w = setup(), t = w.t; ready(w, w.A); const a = dids(w, w.A)[0], big = { outbox_length_mm: 1000, outbox_width_mm: 600, outbox_height_mm: 500 };
  let r = w.conf({ lines: [L(a, 2, 0, big)] }); assert.ok(/packing_override.enabled/.test(paths(r)));
  r = w.conf({ lines: [L(a, 2, 0, big)], packing_override: { enabled: true, reason: '' } }); assert.ok(/packing_override.reason/.test(paths(r)));
  r = w.conf({ lines: [L(a, 2, 0, { outbox_length_mm: 1000, outbox_width_mm: 0, outbox_height_mm: 500 })], packing_override: { enabled: true, reason: 'Re-boxed' } }); assert.equal(err(r).code, 'VALIDATION');
  r = w.conf({ lines: [L(a, 5, 0, big)], packing_override: { enabled: true, reason: 'Re-boxed' } }); assert.ok(/only 2 full carton/.test(paths(r)), 'an override cannot create cartons that do not exist');
  const ok = w.confOk({ lines: [L(a, 2, 0, big)], packing_override: { enabled: true, reason: 'Re-boxed in larger cartons' } });
  assert.equal(ok.total_pads, 24); assert.equal(ok.total_outboxes, 2); near(ok.total_outbox_cbm, 2 * (1000 * 600 * 500) / 1e9); near(ok.total_pad_cbm, (750 * 500 * 100 * 24) / 1e9);
  const g = t.ok('disp.get', { dispatch_id: ok.dispatch_id }, w.view); assert.equal(g.lines[0].outbox_overridden, true); assert.equal(g.lines[0].outbox_length_mm, 1000); assert.ok(g.history.some((h) => h.action === 'DSP_PACKING_OVERRIDE' && /larger cartons/.test(h.reason)));
  assert.equal(t.ok('pack.get', { entry_id: w.A }, w.view).details[0].outbox_length_mm, 800, 'the packed record keeps the original carton size');
});

test('D11 cancel a dispatch: cartons and balance come back, the record stays', () => {
  const w = setup(), t = w.t; ready(w, w.A); const a = dids(w, w.A)[0], d = w.confOk({ lines: [L(a, 2, 1)] });
  assert.equal(err(t.call('disp.cancel', { dispatch_id: d.dispatch_id, reason: '' }, w.stores)).code, 'VALIDATION'); assert.equal(err(t.call('disp.cancel', { dispatch_id: d.dispatch_id, reason: 'Vehicle did not arrive' }, w.view)).code, 'FORBIDDEN');
  assert.equal(t.ok('disp.cancel', { dispatch_id: d.dispatch_id, reason: 'Vehicle did not arrive', expected_version: 1 }, w.stores).status, 'Cancelled');
  assert.equal(err(t.call('disp.cancel', { dispatch_id: d.dispatch_id, reason: 'again' }, w.stores)).code, 'CONFLICT');
  assert.equal(t.ok('pack.ready.get', { entry_id: w.A }, w.view).readiness.available_pcs, 30); assert.equal(w.dash().packed.length, 1);
  assert.equal(t.ok('disp.orders', {}, w.view).rows.filter((x) => x.order_id === w.O1)[0].dispatched_pcs, 0); assert.equal(w.dash().kpi.entries, 0);
  const reg = t.ok('disp.register', {}, w.view).rows; assert.equal(reg.length, 1); assert.equal(reg[0].status, 'Cancelled');
  assert.equal(t.ok('disp.rpt', { mode: 'all' }, w.view).kpi.dispatches, 0, 'reports count confirmed dispatches only'); assert.equal(t.ok('disp.rpt', { mode: 'all', status: 'Cancelled' }, w.view).kpi.dispatches, 1);
  w.confOk({ lines: [L(a, 2, 1)] });   // the cartons can be dispatched again
});

test('D12 register and reports: filters, periods, totals; reads write nothing; audit chain intact', () => {
  const w = setup(), t = w.t; ready(w, w.A); ready(w, w.B); ready(w, w.S); const a = dids(w, w.A)[0], b = dids(w, w.B)[0], s = dids(w, w.S)[0];
  const d1 = w.confOk({ lines: [L(a, 2, 1)], dispatch_date: day(0), transport: Object.assign({}, TR, { vehicle_no: 'HR55AB1234' }) });
  const d2 = w.confOk({ lines: [L(b, 1, 1)], dispatch_date: day(0), transport: Object.assign({}, TR, { vehicle_no: 'DL1CX9999', transporter: 'Blue Dart' }) });
  const d3 = w.confOk({ source_type: 'Finished Goods Stock', order_id: w.O2, lines: [L(s, 1, 0)], dispatch_date: day(0), transport: Object.assign({}, TR, { vehicle_no: 'HR55AB1234' }) });
  const before = snap(t, ['Dispatch_Entries', 'Packing_Dispatch_Lines', 'Sales_Orders', 'Audit_Log']);
  const reg = t.ok('disp.register', {}, w.view).rows; assert.equal(reg.length, 3);
  assert.equal(t.ok('disp.register', { q_vehicle: 'dl1' }, w.view).rows.length, 1); assert.equal(t.ok('disp.register', { q_order: w.O2 }, w.view).rows[0].dispatch_id, d3.dispatch_id); assert.equal(t.ok('disp.register', { q_dispatch: d1.dispatch_id }, w.view).rows.length, 1);
  assert.equal(t.ok('disp.register', { q_party: 'alpha' }, w.view).rows.length, 2); assert.equal(t.ok('disp.register', { q_consignee: 'beta' }, w.view).rows.length, 1); assert.equal(t.ok('disp.register', { start: day(1) }, w.view).rows.length, 0);
  assert.ok(err(t.call('disp.register', { start: day(1), end: day(0) }, w.view)));
  const all = t.ok('disp.rpt', { mode: 'all' }, w.view); assert.equal(all.kpi.dispatches, 3); assert.equal(all.kpi.pads, 30 + 15 + 12); assert.equal(all.kpi.outboxes, 3 + 2 + 1); assert.equal(all.kpi.orders, 2); assert.equal(all.kpi.vehicles, 2);
  near(all.kpi.pad_cbm, ((750 * 500 * 100 * 30) + (500 * 400 * 100 * 15) + (750 * 500 * 100 * 12)) / 1e9); near(all.kpi.outbox_cbm, 6 * BOX); assert.equal(all.rows.length, 3);
  assert.equal(t.ok('disp.rpt', { mode: 'daily', date: day(0) }, w.view).kpi.dispatches, 3); assert.equal(t.ok('disp.rpt', { mode: 'daily', date: day(-1) }, w.view).kpi.dispatches, 0);
  assert.equal(t.ok('disp.rpt', { mode: 'weekly', date: day(0) }, w.view).period.start <= day(0), true); assert.equal(t.ok('disp.rpt', { mode: 'monthly', month: day(0).slice(0, 7) }, w.view).kpi.dispatches, 3);
  assert.equal(t.ok('disp.rpt', { mode: 'custom', start: day(0), end: day(0) }, w.view).kpi.dispatches, 3, 'both dates are included'); assert.ok(err(t.call('disp.rpt', { mode: 'custom', start: day(0), end: day(-1) }, w.view)));
  assert.equal(t.ok('disp.rpt', { mode: 'all', q_vehicle: 'HR55' }, w.view).kpi.dispatches, 2); assert.equal(t.ok('disp.rpt', { mode: 'all', q_transporter: 'blue' }, w.view).kpi.pads, 15); assert.equal(t.ok('disp.rpt', { mode: 'all', q_city: 'zzz' }, w.view).kpi.dispatches, 0);
  assert.equal(before, snap(t, ['Dispatch_Entries', 'Packing_Dispatch_Lines', 'Sales_Orders', 'Audit_Log']), 'reads change nothing');
  assert.equal(t.ok('audit.verify', {}, w.admin).ok, true);
});

/* ---------------- Dispatch Dashboard redesign: finished goods panel, status overview, trend, filters ---------------- */
test('DD1 dashboard: finished-goods panel reconciles (packed + unpacked, allocated vs available); packed table carries model and readiness', () => {
  const w = setup(), t = w.t; [w.A, w.B, w.S].forEach((id) => ready(w, id));
  const before = snap(t, OTHER_TABS.concat(['Dispatch_Entries', 'Packing_Dispatch_Lines']));
  const d = w.dash(), k = d.kpi;
  assert.equal(k.fg_pcs, 164); assert.equal(k.fg_packed_pcs, 69); assert.equal(k.fg_unpacked_pcs, 95); assert.equal(k.fg_allocated_pcs, 45); assert.equal(k.fg_available_pcs, 24);
  assert.equal(k.fg_packed_pcs + k.fg_unpacked_pcs, k.fg_pcs); assert.equal(k.fg_allocated_pcs + k.fg_available_pcs, k.fg_packed_pcs);
  const sum = (key) => d.fg.reduce((s, r) => s + r[key], 0);
  assert.equal(sum('total_pcs'), 164); assert.equal(sum('allocated_pcs'), 45); assert.equal(sum('available_pcs'), 24);
  d.fg.forEach((r) => { assert.ok(['Packed', 'Unpacked'].includes(r.state)); assert.equal(r.allocated_pcs + r.available_pcs <= r.total_pcs, true); if (r.state === 'Unpacked') assert.equal(r.available_pcs, 0, 'stock that still needs packing is never available'); });
  const gen = d.fg.filter((r) => r.state === 'Packed' && r.available_pcs > 0); assert.equal(gen.length, 1); assert.equal(gen[0].party_name, 'General Stock / Unallocated'); near(gen[0].available_cbm, (750 * 500 * 100 * 24) / 1e9, 'available CBM');
  assert.equal(d.packed.length, 2); d.packed.forEach((r) => { assert.equal(r.model_name, 'VGS-7200'); assert.equal(r.readiness_status, 'Ready for Dispatch'); });
  assert.equal(k.ready_orders, 1); assert.equal(k.ready_outboxes, 7); assert.equal(k.open_orders, 2); assert.equal(k.pending_pcs, 160);
  assert.deepEqual(d.flow, { pending: 2, partial: 0, full: 0 }); assert.deepEqual(d.options.cities.length >= 0, true);
  assert.equal(snap(t, OTHER_TABS.concat(['Dispatch_Entries', 'Packing_Dispatch_Lines'])), before, 'viewing the dashboard writes nothing and deducts no stock');
});
test('DD2 dashboard: status overview and trend count confirmed dispatch only; cancelled dispatch leaves the charts', () => {
  const w = setup(), t = w.t; [w.A, w.B, w.S].forEach((id) => ready(w, id)); const a = dids(w, w.A)[0], mon = day(0).slice(0, 7);
  let d = w.dash({ tmode: 'monthly', tmetric: 'pads' }); assert.equal(d.trend.has_data, false, 'no dispatch: no chart values'); assert.equal(d.trend.total, 0); assert.equal(d.trend.buckets.length, 12);
  const dp = w.confOk({ lines: [L(a, 2, 0)] });   // 24 pads, 2 cartons
  d = w.dash({ tmode: 'monthly', tmetric: 'pads' }); assert.deepEqual(d.flow, { pending: 1, partial: 1, full: 0 }); assert.equal(d.trend.has_data, true); assert.equal(d.trend.total, 24);
  assert.equal(d.trend.buckets[d.trend.buckets.length - 1].key, mon); assert.equal(d.trend.buckets[d.trend.buckets.length - 1].pads, 24);
  assert.equal(w.dash({ tmode: 'monthly', tmetric: 'outboxes' }).trend.total, 2); assert.equal(w.dash({ tmode: 'monthly', tmetric: 'entries' }).trend.total, 1);
  near(w.dash({ tmode: 'monthly', tmetric: 'cbm' }).trend.total, (750 * 500 * 100 * 24) / 1e9, 'cbm');
  const dd = w.dash({ tmode: 'daily', tmonth: mon, tmetric: 'pads' }); assert.equal(dd.trend.step, 'day'); assert.equal(dd.trend.buckets.filter((b) => b.pads > 0).length, 1); assert.equal(dd.trend.buckets.find((b) => b.key === day(0)).pads, 24);
  const wk = w.dash({ tmode: 'weekly', tmonth: mon }); assert.equal(wk.trend.step, 'week'); assert.equal(wk.trend.total, 24);
  const cu = w.dash({ tmode: 'custom', tstart: day(-10), tend: day(0) }); assert.equal(cu.trend.total, 24); assert.equal(w.dash({ tmode: 'custom', tstart: day(-10), tend: day(-5) }).trend.has_data, false);
  assert.equal(w.dash({ q: 'Beta' }).trend.has_data, false, 'a filter on another party removes this dispatch from the charts'); assert.deepEqual(w.dash({ q: 'Beta' }).flow, { pending: 1, partial: 0, full: 0 });
  assert.equal(w.dash({ q: 'Alpha' }).trend.total, 24);
  assert.equal(d.kpi.stock_pcs, 24); assert.equal(d.kpi.fg_pcs, 140);
  t.ok('disp.cancel', { dispatch_id: dp.dispatch_id, reason: 'Vehicle did not arrive', expected_version: 1 }, w.stores);
  d = w.dash({ tmode: 'monthly' }); assert.equal(d.trend.has_data, false); assert.deepEqual(d.flow, { pending: 2, partial: 0, full: 0 }); assert.equal(d.kpi.entries, 0); assert.equal(d.kpi.fg_pcs, 164, 'cancelling restores stock');
});
test('DD3 dashboard filters: order-date range, destination, status; validation', () => {
  const w = setup(); [w.A, w.B, w.S].forEach((id) => ready(w, id));
  const od = w.dash().parties.map((p) => p.order_date).sort(); assert.equal(od.length, 2);
  assert.equal(w.dash({ start: day(5) }).parties.length, 0); assert.equal(w.dash({ start: day(5) }).packed.length, 0); assert.equal(w.dash({ end: day(-30) }).parties.length, 0);
  assert.equal(w.dash({ start: od[0], end: od[1] }).parties.length, 2); assert.equal(w.dash({ status: 'Fully Dispatched' }).parties.length, 0);
  assert.equal(w.dash({ q: 'VGS-7200' }).packed.length, 2, 'a model name finds its packing rows'); assert.equal(w.dash({ city: 'Nowhere-City' }).parties.length, 0);
  assert.equal(w.dash({ q: 'Beta' }).fg.length, 0, 'search narrows the stock rows too (Beta has none)');
  assert.equal(err(w.t.call('disp.dash', { start: day(0), end: day(-1) }, w.view)).code, 'VALIDATION'); assert.equal(err(w.t.call('disp.dash', { tmode: 'yearly' }, w.view)).code, 'VALIDATION');
  assert.equal(err(w.t.call('disp.dash', { tmetric: 'weight' }, w.view)).code, 'VALIDATION'); assert.equal(err(w.t.call('disp.dash', { start: 'x' }, w.view)).code, 'VALIDATION');
  assert.equal(err(w.t.call('disp.dash', { tmode: 'custom', tstart: day(-3), tend: day(-9) }, w.view)).code, 'VALIDATION'); assert.equal(err(w.t.call('disp.dash', { tmode: 'custom', tstart: day(-800), tend: day(0) }, w.view)).code, 'VALIDATION');
});
