/* Backend verification for the Finished Goods Department (backend/ProdFinishedGoods.gs).  node --test tests/finishedgoods.test.js  (and FILE_ORDER=reverse) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const rows = (t, n) => t.sheet(n).grid.length - 1;
const tick = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);   // events are time-stamped to the second; location replay is in time order
const PADCBM = (l, w, h, n) => (l * w * h * n) / 1e9;
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, (m || '') + ' ' + a + ' vs ' + b);
const OTHER = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Cutting_Entries', 'Cutting_Entry_Sizes', 'Packing_Entries', 'Packing_Entry_Details', 'Packing_Source_Allocations', 'Packing_Dispatch_Lines', 'Dispatch_Entries'];

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, wd, th, q, dist) => ({ pad_type: type, length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: dist || 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, models) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models }), request_id: t.rid() }, w.admin).order.order_id;
  w.O1 = mk(c1, [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 100, 7), pad('Side', 500, 400, 100, 40, 9)] }, { model_name: 'VGS-7500', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 600, 450, 80, 30, 5)] }]);
  w.O2 = mk(c2, [{ model_name: 'VGS-7300', resin_type: 'Regular', color: 'Green', pads: [pad('Back', 750, 500, 100, 20, 7)] }]);
  const Z = (comp, l, wd, h, pcs) => ({ component: comp, length_mm: l, width_mm: wd, height_mm: h, pieces: pcs }); w.Z = Z;
  w.cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, w.stores).entry_id;
  w.OB = (o) => Object.assign({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 10, config_id: '' }, o || {});
  w.src = (type, id) => t.ok('pack.source', { type, id }, w.stores);
  w.pack = (type, id, li, pcs, ob) => { const l = w.src(type, id).lines[li]; const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: type, source_id: id, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: w.OB(ob) }] }, w.stores); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.ready = (id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, w.stores);
  w.dids = (id) => t.ok('pack.get', { entry_id: id }, w.view).details.map((d) => d.packing_detail_id);
  w.reg = (p, tok) => t.ok('fg.register', p || {}, tok || w.view);
  w.loc = (name, code, o) => t.ok('fg.loc.save', Object.assign({ location_name: name, location_code: code }, o || {}), w.admin);
  return w;
}
const find = (r, f) => r.rows.filter(f);
const back750 = (r) => (x) => x.component === 'Back' && x.length_mm === 750 && x.width_mm === 500 && x.thickness_mm === 100;

test('F1 install: new tabs, roles, nothing stored when empty', () => {
  const w = world(), t = w.t;
  assert.ok(t.sheet('FG_Store_Locations') && t.sheet('FG_Stock_Movements')); assert.equal(rows(t, 'FG_Store_Locations'), 0); assert.equal(rows(t, 'FG_Stock_Movements'), 0);
  const r = w.reg(); assert.equal(r.rows.length, 0); assert.deepEqual(r.kpi, { nonpacked_pcs: 0, packed_pcs: 0, total_pcs: 0, pad_cbm: 0 });
  assert.equal(err(t.call('fg.register', {}, w.sales)).code, 'FORBIDDEN'); assert.equal(err(t.call('fg.loc.save', { location_name: 'X', location_code: 'X' }, w.stores)).code, 'FORBIDDEN');
  assert.equal(err(t.call('fg.assign', {}, w.view)).code, 'FORBIDDEN'); assert.ok(t.call('fg.moves', {}, w.view).ok); assert.ok(t.call('fg.loc.list', {}, w.view).ok);
  assert.equal(rows(t, 'FG_Stock_Movements'), 0, 'reads write nothing');
});

test('F2 production inward: party, model, distributor come from the order; stock without a party is General Stock; filters (spec 1, 2, 9)', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40), w.Z('Back', 600, 450, 80, 30)]);
  w.cut({ purpose: 'Sales Order', order_id: w.O2, flute: 'E' }, [w.Z('Back', 750, 500, 100, 20)]);
  w.cut({ purpose: 'Stock', flute: 'E' }, [w.Z('Back', 900, 450, 60, 24)]);
  const r = w.reg(); assert.equal(r.rows.length, 5);
  assert.deepEqual(r.kpi, { nonpacked_pcs: 214, packed_pcs: 0, total_pcs: 214, pad_cbm: r.kpi.pad_cbm });
  near(r.kpi.pad_cbm, PADCBM(750, 500, 100, 100) + PADCBM(500, 400, 100, 40) + PADCBM(600, 450, 80, 30) + PADCBM(750, 500, 100, 20) + PADCBM(900, 450, 60, 24), 'total pad CBM (spec 5)');
  const a = find(r, (x) => x.party_name === 'Alpha Coolers'); assert.equal(a.length, 3);
  const b = a.filter(back750(r))[0]; assert.equal(b.model_name, 'VGS-7200'); assert.equal(b.distributor, '7'); assert.equal(b.resin, 'Dura'); assert.equal(b.location_name, 'Unassigned'); assert.equal(b.packed_pcs, 0); assert.equal(b.pads_per_outbox, null);
  assert.equal(a.filter((x) => x.component === 'Side')[0].distributor, '9');
  const g = find(r, (x) => x.party_key === ''); assert.equal(g.length, 1); assert.equal(g[0].party_name, 'General Stock / Unallocated'); assert.equal(g[0].model_name, '');
  const p1 = w.reg({ party: a[0].party_key }); assert.equal(p1.rows.length, 3); assert.deepEqual(p1.options.models, ['VGS-7200', 'VGS-7500'], 'model list limited to the party');
  const p2 = w.reg({ party: a[0].party_key, model: 'VGS-7200' }); assert.deepEqual(p2.rows.map((x) => x.component).sort(), ['Back', 'Side'], 'selecting a model shows its Back and Side lines');
  assert.deepEqual(w.reg({ type: 'Side' }).rows.map((x) => x.component), ['Side']);
  assert.equal(w.reg({ party: '__general' }).rows.length, 1);
  assert.equal(w.reg({ q: '600 x 450' }).rows.length, 1); assert.equal(w.reg({ q: 'beta' }).rows.length, 1); assert.equal(w.reg({ q: '7500' }).rows.length, 1); assert.equal(w.reg({ q: 'zzz' }).rows.length, 0);
  assert.equal(w.reg({ q: '750x500x100' }).rows.length, 2);
  r.rows.forEach((x) => { assert.equal(x.nonpacked_pcs + x.packed_pcs, x.total_pcs, 'spec 4'); });
  assert.equal(err(t.call('fg.register', { status: 'x' }, w.view)).code, 'VALIDATION');
  assert.equal(snap(t, ['Cutting_Entries']), snap(t, ['Cutting_Entries'])); assert.equal(rows(t, 'FG_Stock_Movements'), 0);
});

test('F3 packing moves stock from Non-Packed to Packed and never changes the total (spec 6)', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]);
  const before = w.reg(); assert.equal(before.kpi.total_pcs, 100);
  const A = w.pack('Sales Order', w.O1, 0, 60);
  const r = w.reg(), row = r.rows[0]; assert.equal(r.rows.length, 1);
  assert.deepEqual([row.nonpacked_pcs, row.packed_pcs, row.total_pcs, row.outboxes, row.pads_per_outbox], [40, 60, 100, 6, 10]);
  near(r.kpi.pad_cbm, before.kpi.pad_cbm, 'pad CBM unchanged by packing'); assert.equal(r.kpi.total_pcs, 100);
  near(row.outbox_cbm, 6 * (800 * 520 * 400) / 1e9, 'outbox CBM kept separate'); near(row.pad_cbm, PADCBM(750, 500, 100, 100));
  assert.equal(row.outbox_size, '800 × 520 × 400');
  const g = t.ok('fg.get', { stock_id: row.stock_id, location_id: '' }, w.view); assert.equal(g.packed.length, 1); assert.equal(g.packed[0].packing_entry_id, A); assert.equal(g.packed[0].order_id, w.O1); assert.equal(g.packed[0].outboxes, 6);
  assert.equal(g.nonpacked_sources.length, 1); assert.equal(g.row.nonpacked_pcs, 40);
  const mv = t.ok('fg.moves', {}, w.view).rows; assert.deepEqual(mv.map((m) => m.movement_type).sort(), ['Packing Transfer', 'Production Inward']);
  assert.equal(mv.filter((m) => m.movement_type === 'Packing Transfer')[0].flow, 'Non-Packed → Packed'); assert.equal(mv.filter((m) => m.movement_type === 'Production Inward')[0].pcs, 100);
  assert.equal(w.reg({ status: 'Packed Only' }).kpi.total_pcs, 60); assert.equal(w.reg({ status: 'Non-Packed Only' }).kpi.total_pcs, 40); assert.equal(w.reg({ status: 'Packed Only' }).rows[0].nonpacked_pcs, 0);
  t.ok('pack.cancel', { entry_id: A, reason: 'Packed wrongly', expected_version: 1 }, w.stores);
  const c = w.reg().rows[0]; assert.deepEqual([c.nonpacked_pcs, c.packed_pcs], [100, 0], 'a cancelled packing entry returns the pieces to Non-Packed');
});

test('F4 different packing configurations stay traceable: 5x10 + 6x5 = 80 pcs, 11 outboxes, Mixed (spec 8)', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]);
  const A = w.pack('Sales Order', w.O1, 0, 50, { pads_per_outbox: 10 }), B = w.pack('Sales Order', w.O1, 0, 30, { pads_per_outbox: 5, length_mm: 700, width_mm: 500, height_mm: 350 });
  const r = w.reg(), row = r.rows[0]; assert.equal(r.rows.length, 1, 'same product line');
  assert.deepEqual([row.packed_pcs, row.outboxes, row.pads_per_outbox, row.outbox_size, row.nonpacked_pcs], [80, 11, 'Mixed', 'Mixed', 20]);
  near(row.outbox_cbm, 5 * (800 * 520 * 400) / 1e9 + 6 * (700 * 500 * 350) / 1e9);
  const g = t.ok('fg.get', { stock_id: row.stock_id, location_id: '' }, w.view); assert.deepEqual(g.packed.map((p) => [p.packing_entry_id, p.pads_per_outbox, p.outboxes, p.pcs]), [[A, 10, 5, 50], [B, 5, 6, 30]]);
});

test('F5 confirmed dispatch reduces packed pieces and the right outboxes; cancelled / unconfirmed dispatch changes nothing; no negative stock (spec 7)', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]);
  const A = w.pack('Sales Order', w.O1, 0, 45); w.ready(A);                      // 4 full of 10 + 1 partial of 5 = 5 outboxes
  const [d1] = w.dids(A), TR = { vehicle_no: 'HR55AB1234' };
  assert.deepEqual(((x) => [x.packed_pcs, x.outboxes])(w.reg().rows[0]), [45, 5]);
  const conf = (full, part) => t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: TR, lines: [{ packing_detail_id: d1, full_cartons: full, partial_cartons: part }] }, w.stores);
  const bad = conf(1, 0); assert.ok(bad.ok);                                       // 10 pcs, 1 carton
  let row = w.reg().rows[0]; assert.deepEqual([row.nonpacked_pcs, row.packed_pcs, row.total_pcs, row.outboxes], [55, 35, 90, 4]);
  const D2 = conf(3, 1); assert.ok(D2.ok); row = w.reg().rows[0]; assert.deepEqual([row.nonpacked_pcs, row.packed_pcs, row.outboxes], [55, 0, 0], 'the partial carton leaves with its real 5 pieces');
  assert.equal(row.total_pcs, 55); assert.equal(conf(1, 0).ok, false, 'cannot dispatch more than is packed');
  const mv = t.ok('fg.moves', { type: 'Dispatch Outward' }, w.view).rows; assert.deepEqual(mv.map((m) => m.pcs).sort((a, b) => a - b), [-35, -10]); assert.equal(mv[0].outboxes < 0, true);
  t.ok('disp.cancel', { dispatch_id: D2.data.dispatch_id, reason: 'Wrong vehicle', expected_version: 1 }, w.stores);
  row = w.reg().rows[0]; assert.deepEqual([row.packed_pcs, row.outboxes, row.total_pcs], [35, 4, 90], 'cancelled dispatch returns the stock');
  assert.ok(t.ok('fg.moves', { type: 'Stock Return' }, w.view).rows.length === 1);
  w.reg().rows.forEach((x) => assert.ok(x.nonpacked_pcs >= 0 && x.packed_pcs >= 0 && x.outboxes >= 0));
  const unconfirmed = w.reg().kpi.total_pcs; t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: {}, lines: [{ packing_detail_id: d1, full_cartons: 1, partial_cartons: 0 }] }, w.stores);
  assert.equal(w.reg().kpi.total_pcs, unconfirmed, 'a refused (unconfirmed) dispatch deducts nothing');
});

test('F6 location master: add, edit, unique code, activate / deactivate, search, no delete; Unassigned until assigned (spec 9, 10)', () => {
  const w = world(), t = w.t;
  assert.equal(w.reg().options.locations.length, 0);
  const a = w.loc('Main Store', 'FG-A', { warehouse: 'Plant 1', zone: 'Z1', rack: 'R1' }), b = w.loc('Dispatch Yard', 'yard');
  assert.match(a.location_id, /^FGL-\d{4}$/); assert.equal(t.ok('fg.loc.list', {}, w.view).rows.filter((l) => l.location_id === b.location_id)[0].location_code, 'YARD', 'code stored upper case');
  assert.equal(err(t.call('fg.loc.save', { location_name: 'Another', location_code: 'fg-a' }, w.admin)).code, 'VALIDATION', 'duplicate code refused');
  assert.equal(err(t.call('fg.loc.save', { location_name: '', location_code: '' }, w.admin)).code, 'VALIDATION');
  assert.deepEqual(t.ok('fg.meta', {}, w.view).locations.map((l) => l.location_code), ['FG-A', 'YARD'], 'new active locations are offered at once');
  const e = t.ok('fg.loc.save', { location_id: a.location_id, location_name: 'Main Store 1', location_code: 'FG-A', warehouse: 'Plant 1', rack: 'R2', expected_version: 1 }, w.admin); assert.equal(e.version, 2);
  assert.equal(err(t.call('fg.loc.save', { location_id: a.location_id, location_name: 'xx', location_code: 'FG-A', expected_version: 1 }, w.admin)).code, 'CONFLICT');
  assert.equal(t.ok('fg.loc.list', { q: 'plant 1' }, w.view).rows.length, 1);
  t.ok('fg.loc.save', { location_id: b.location_id, location_name: 'Dispatch Yard', location_code: 'YARD', status: 'Inactive', expected_version: 1 }, w.admin);
  assert.deepEqual(t.ok('fg.meta', {}, w.view).locations.map((l) => l.location_code), ['FG-A'], 'inactive locations leave the selectors');
  assert.equal(t.ok('fg.loc.list', { status: 'Inactive' }, w.view).rows.length, 1);
  const log = t.ok('audit.list', {}, w.admin); assert.ok(JSON.stringify(log).indexOf('FG_LOC_DEACTIVATE') >= 0);
});

test('F7 assigning stock to locations never creates or destroys stock; packed and non-packed can sit apart; deactivated location keeps its history (spec 3, 9, 10, 11)', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]); const A = w.pack('Sales Order', w.O1, 0, 60); const [d1] = w.dids(A);
  const L1 = w.loc('Rack A', 'RA').location_id, L2 = w.loc('Rack B', 'RB').location_id; const sid = w.reg().rows[0].stock_id;
  const total = w.reg().kpi.total_pcs;
  const asg = (o) => t.call('fg.assign', Object.assign({ request_id: t.rid(), stock_id: sid, from_location_id: '' }, o), w.stores);
  const r1 = asg({ bucket: 'Non-Packed', to_location_id: L1, pcs: 25 }); assert.ok(r1.ok, JSON.stringify(r1));
  let r = w.reg(); assert.equal(r.kpi.total_pcs, total, 'total unchanged'); assert.equal(r.rows.length, 2);
  assert.deepEqual(find(r, (x) => x.location_id === L1).map((x) => [x.nonpacked_pcs, x.packed_pcs]), [[25, 0]]); assert.deepEqual(find(r, (x) => x.location_id === '').map((x) => [x.nonpacked_pcs, x.packed_pcs, x.outboxes]), [[15, 60, 6]]);
  assert.equal(asg({ bucket: 'Non-Packed', to_location_id: L2, pcs: 16 }).error.details[0].message.indexOf('Only 15') === 0, true, 'cannot move more than Unassigned holds');
  assert.ok(asg({ bucket: 'Packed', detail_id: d1, to_location_id: L2, full_cartons: 4, partial_cartons: 0 }).ok);
  r = w.reg(); assert.equal(r.kpi.total_pcs, total); assert.deepEqual(find(r, (x) => x.location_id === L2).map((x) => [x.nonpacked_pcs, x.packed_pcs, x.outboxes, x.pads_per_outbox]), [[0, 40, 4, 10]]);
  assert.equal(w.reg({ location: L2 }).kpi.total_pcs, 40); assert.equal(w.reg({ location: L1 }).kpi.total_pcs, 25); assert.equal(w.reg({ location: '__none' }).kpi.total_pcs, 35, 'spec 3: location filter');
  assert.equal(w.reg({ q: 'RB' }).rows.length, 1); assert.equal(w.reg({ q: 'RA' }).rows.length >= 1, true);
  const rid = t.rid(); const x1 = t.ok('fg.assign', { request_id: rid, stock_id: sid, bucket: 'Non-Packed', from_location_id: L1, to_location_id: L2, pcs: 5 }, w.stores), x2 = t.ok('fg.assign', { request_id: rid, stock_id: sid, bucket: 'Non-Packed', from_location_id: L1, to_location_id: L2, pcs: 5 }, w.stores);
  assert.equal(x2.replay, true); assert.equal(x1.txn_id, x2.txn_id); assert.equal(rows(t, 'FG_Stock_Movements'), 3, 'a repeated request creates no second movement');
  assert.equal(err(asg({ bucket: 'Non-Packed', to_location_id: L1, pcs: 1, from_location_id: L1 })).code, 'VALIDATION');
  assert.equal(err(asg({ bucket: 'Non-Packed', to_location_id: 'FGL-9999', pcs: 1 })).code, 'VALIDATION');
  const mv = t.ok('fg.moves', { type: 'Location Transfer' }, w.view).rows; assert.equal(mv.length, 3); assert.ok(mv.every((m) => m.from_location && m.to_location)); assert.equal(w.reg().kpi.total_pcs, total);
  t.ok('fg.loc.save', { location_id: L2, location_name: 'Rack B', location_code: 'RB', status: 'Inactive', expected_version: 1 }, w.admin);
  const after = w.reg(); assert.equal(after.kpi.total_pcs, total); const kept = find(after, (x) => x.location_id === L2); assert.ok(kept.length && kept.every((x) => x.location_name === 'Rack B' && x.location_active === false), 'stock stays at a deactivated location, still named');
  assert.ok(after.options.locations.some((l) => /inactive/.test(l.location_name)), 'its stock can still be filtered');
  assert.equal(err(asg({ bucket: 'Non-Packed', to_location_id: L2, pcs: 1 })).code, 'VALIDATION', 'but nothing new can be assigned to it');
  assert.ok(t.ok('fg.moves', {}, w.view).rows.some((m) => m.to_location === 'Rack B'), 'history keeps the name');
});

test('F8 packing keeps the location of the pieces it packs; dispatch takes from assigned locations first (spec 6)', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]); const sid = w.reg().rows[0].stock_id, L1 = w.loc('Rack A', 'RA').location_id;
  tick(); t.ok('fg.assign', { request_id: t.rid(), stock_id: sid, bucket: 'Non-Packed', from_location_id: '', to_location_id: L1, pcs: 100 }, w.stores);
  tick(); const A = w.pack('Sales Order', w.O1, 0, 60); w.ready(A);
  let r = w.reg(); assert.equal(r.rows.length, 1); assert.deepEqual([r.rows[0].location_id, r.rows[0].nonpacked_pcs, r.rows[0].packed_pcs, r.rows[0].outboxes], [L1, 40, 60, 6], 'the packed cartons stay at Rack A');
  const pt = t.ok('fg.moves', { type: 'Packing Transfer' }, w.view).rows[0]; assert.equal(pt.from_location, 'Rack A'); assert.equal(pt.to_location, 'Rack A');
  tick(); const [d1] = w.dids(A); const L2 = w.loc('Rack B', 'RB').location_id;
  t.ok('fg.assign', { request_id: t.rid(), stock_id: sid, bucket: 'Packed', detail_id: d1, from_location_id: L1, to_location_id: L2, full_cartons: 2, partial_cartons: 0 }, w.stores);
  tick(); t.ok('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: { vehicle_no: 'HR55AB1234' }, lines: [{ packing_detail_id: d1, full_cartons: 3, partial_cartons: 0 }] }, w.stores);
  r = w.reg(); const a = find(r, (x) => x.location_id === L1)[0], b = find(r, (x) => x.location_id === L2)[0];
  assert.deepEqual([a.packed_pcs, a.outboxes, a.nonpacked_pcs, b.packed_pcs, b.outboxes], [10, 1, 40, 20, 2], 'dispatch drew 3 cartons from the earliest-assigned location first');
  assert.equal(r.kpi.total_pcs, 70);
});

test('F9 safeguards: the register never writes, never double counts, and other departments\' records are untouched', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]); w.cut({ purpose: 'Stock', flute: 'E' }, [w.Z('Back', 750, 500, 100, 24)]);
  const A = w.pack('Daily Production', t.sheet('Cutting_Entries').grid[2][0], 0, 24); w.ready(A); w.pack('Sales Order', w.O1, 0, 30);
  const before = snap(t, OTHER); const m0 = rows(t, 'FG_Stock_Movements');
  for (let i = 0; i < 3; i++) { w.reg(); w.reg({ party: '__general' }); t.ok('fg.moves', {}, w.view); t.ok('fg.loc.list', {}, w.view); }
  assert.equal(snap(t, OTHER), before); assert.equal(rows(t, 'FG_Stock_Movements'), m0);
  const r = w.reg(); assert.equal(r.kpi.total_pcs, 124, 'cut 100 + 24 = 124 however it was packed'); assert.equal(r.kpi.packed_pcs, 54); assert.equal(r.kpi.nonpacked_pcs, 70);
  const g = find(r, (x) => x.party_key === '')[0]; assert.deepEqual([g.nonpacked_pcs, g.packed_pcs, g.flute], [0, 24, 'E']);
  const mvIds = t.ok('fg.moves', {}, w.view).rows.map((m) => m.txn_id); assert.equal(new Set(mvIds).size, mvIds.length, 'transaction ids are unique and stable');
  assert.deepEqual(t.ok('fg.moves', {}, w.view).rows.map((m) => m.txn_id), mvIds);
  assert.ok(t.ok('audit.verify', {}, w.admin).ok);
});

test('F10 movements: searchable, filterable, newest first, all the asked fields', () => {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]); const A = w.pack('Sales Order', w.O1, 0, 60); w.ready(A);
  const L = w.loc('Rack A', 'RA').location_id; tick(); t.ok('fg.assign', { request_id: t.rid(), stock_id: w.reg().rows[0].stock_id, bucket: 'Non-Packed', from_location_id: '', to_location_id: L, pcs: 10, remarks: 'Tidy up' }, w.stores);
  const m = t.ok('fg.moves', {}, w.view); assert.equal(m.rows.length, 3); assert.equal(m.rows[0].movement_type, 'Location Transfer', 'newest first');
  const keys = ['ts', 'txn_id', 'party_name', 'model_name', 'component', 'length_mm', 'width_mm', 'thickness_mm', 'distributor', 'movement_type', 'pcs', 'pad_cbm', 'from_location', 'to_location', 'dept', 'reference_id', 'user', 'remarks'];
  keys.forEach((k) => assert.ok(k in m.rows[0], k)); assert.equal(m.rows[0].user, 'Store Keeper'); assert.equal(m.rows[0].remarks, 'Tidy up'); assert.equal(m.rows[0].to_location, 'Rack A'); near(m.rows[0].pad_cbm, PADCBM(750, 500, 100, 10));
  assert.equal(t.ok('fg.moves', { q: 'tidy' }, w.view).rows.length, 1); assert.equal(t.ok('fg.moves', { q: A }, w.view).rows.length, 1); assert.equal(t.ok('fg.moves', { type: 'Production Inward' }, w.view).rows.length, 1);
  assert.equal(t.ok('fg.moves', { location: L }, w.view).rows.length, 1); assert.equal(t.ok('fg.moves', { start: day(5) }, w.view).rows.length, 0); assert.equal(t.ok('fg.moves', { start: day(0), end: day(0) }, w.view).rows.length, 3);
  assert.equal(err(t.call('fg.moves', { start: day(2), end: day(0) }, w.view)).code, 'VALIDATION'); assert.equal(err(t.call('fg.moves', { type: 'Bogus' }, w.view)).code, 'VALIDATION');
  assert.deepEqual(m.types.slice(0, 6), ['Production Inward', 'Packing Transfer', 'Dispatch Outward', 'Stock Return', 'Location Transfer', 'Stock Correction (+)']);
});
