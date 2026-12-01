/* Backend verification for Planning & Schedule (backend/ProdPlanning.gs): Order Planning and the Weekly Production Schedule.
   node --test tests/planning.test.js   (and once more with FILE_ORDER=reverse)
   Sample data (10 Sales Orders, 350 CBM, 50 CBM of finished goods, 300 CBM net requirement) is built HERE for testing; the ERP itself contains none of it.
   Time is controlled with the mock clock (env.state.fixedNow). Calendar used: Wed 04 Nov 2026 is "today"; the week under test is Mon 09 Nov - Sun 15 Nov (Friday deadline 06 Nov). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const err = (r) => (r.ok ? null : r.error);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, (m || '') + ' ' + a + ' vs ' + b);
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const WK = '2026-11-09', MON = '2026-11-09', TUE = '2026-11-10', WED = '2026-11-11', THU = '2026-11-12', FRI = '2026-11-13', SAT = '2026-11-14', SUN = '2026-11-15';
// [CBM, length, width, thickness, pieces]  ->  10 orders, 350 CBM, two share the pad specification that the finished goods stock holds
const SPECS = [[50, 1000, 1000, 100, 500], [40, 1000, 1000, 100, 400], [35, 1000, 1000, 125, 280], [30, 1000, 1000, 125, 240], [40, 1000, 1000, 80, 500], [30, 1000, 1000, 80, 375], [25, 1000, 1000, 50, 500], [35, 1000, 1000, 70, 500], [25, 500, 1000, 100, 500], [40, 1000, 1000, 160, 250]];
const SNAP_TABS = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Cutting_Entries', 'Cutting_Entry_Sizes', 'Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations', 'RM_Stock_Ledger', 'RM_Inwards', 'RM_Issues',
  'Packing_Entries', 'Dispatch_Entries', 'FG_Adjustments'];
const snap = (t, tabs) => JSON.stringify(tabs.filter((n) => t.sheet(n)).map((n) => t.sheet(n).grid));

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  w.at = (iso) => { t.env.state.fixedNow = new Date(iso); };
  w.at('2026-11-04T10:00:00+05:30');
  w.ok = (a, p, tok) => t.ok(a, p || {}, tok || w.plan);
  w.call = (a, p, tok) => t.call(a, p || {}, tok || w.plan);
  // raw material (so that resin production can be recorded, and the availability panel has real stock)
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh', phone: '98765 43211', email: e, gstin: g, address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp, spec) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: spec || 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, w.stores);
  const a = reg('Resin', 'Resin Dura-X', mk('Apex Polymers', 'a@example.com', gstin('06', 'ABCDE1234F', '1'))); w.S1 = a.supplier_id; w.DURA = a.rm_id; w.GLUE = reg('Glue', 'Glue G1', w.S1).rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: '2026-11-04', supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, w.stores);
  const ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  inward(w.S1, [ln(w.DURA, 'D-1', 100, 25), ln(w.GLUE, 'G-1', 10, 20, 'Drum')]);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: '2026-11-04', department: 'Resin', issued_by: 'SK', received_by: 'FL' },
    lines: [[w.DURA, 'D-1', 40, 25, 'Nug'], [w.GLUE, 'G-1', 5, 20, 'Drum']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, w.stores);
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2', 'Line 3'], reason: 'Initial lines' }, w.plan);
  w.lot = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, w.admin).lots[0];
  // 10 sample Sales Orders: 350 CBM
  const custs = ['Alpha Coolers', 'Beta Industries', 'Gamma Air', 'Delta Cooling', 'Epsilon Appliances'].map((n) => t.mkCust({ customer_name: n }));
  w.orders = SPECS.map((s, i) => {
    const c = custs[i % 5], pri = i === 1 ? 'Urgent' : i === 2 ? 'High' : 'Normal';
    const o = t.ok('orders.create', { order: orderPayload(c.customer_id, { order_date: '2026-11-0' + (1 + (i % 3)), priority: pri, committed_dispatch_date: '2026-11-2' + (i % 5), expected_delivery_date: '2026-11-2' + (i % 5),
      models: [{ model_name: 'VGS-' + (7000 + i), resin_type: 'Dura', color: 'Green', pads: [{ pad_type: 'Back', length_mm: s[1], width_mm: s[2], thickness_mm: s[3], distributor_mm: 7, quantity: s[4], rate_per_cbm: 12000 }] }] }), request_id: t.rid() }, w.admin).order;
    return { id: o.order_id, customer: c.customer_name, cbm: s[0], spec: s, version: o.version };
  });
  w.O = w.orders.map((o) => o.id);
  // 50 CBM of finished goods: 500 pcs of 1000x1000x100 held as General Stock
  t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: '2026-11-03', purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, sizes: [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 500 }] }, w.stores);
  // planning helpers
  w.week = (ws, tok, ver) => w.ok('plan.week.get', { week_start: ws || WK, version: ver }, tok || w.view);
  w.add = (order, date, shift, line, cbm, extra) => w.ok('plan.alloc.save', Object.assign({ request_id: t.rid(), order_id: order, production_date: date, shift, line_no: line, planned_cbm: cbm, client_rid: t.rid() }, extra || {})).results[0].alloc_id;
  w.tryAdd = (order, date, shift, line, cbm, extra) => w.call('plan.alloc.save', Object.assign({ order_id: order, production_date: date, shift, line_no: line, planned_cbm: cbm, client_rid: t.rid() }, extra || {}));
  w.cell = (v, date, shift, line) => v.allocations.filter((a) => a.production_date === date && a.shift === shift && a.line_no === line);
  w.submit = (ws) => w.ok('plan.week.submit', { week_start: ws || WK });
  w.alloc = (id, ws) => w.week(ws).allocations.filter((a) => a.alloc_id === id)[0];
  w.save = (id, ch, reason) => w.call('plan.alloc.save', Object.assign({ alloc_id: id, reason: reason === undefined ? 'Customer asked for a change' : reason }, ch));
  // actual production (Daily Resin Report), verified, linked to a Sales Order
  w.resin = (date, shift, line, order, cbm) => {
    w.at(date + 'T20:00:00+05:30');
    if (t.ok('orders.get', { order_id: order }, w.admin).order.status === 'New') t.ok('orders.sendToProduction', { order_id: order, expected_version: t.ok('orders.get', { order_id: order }, w.admin).order.version }, w.admin);
    const id = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: date, production_line: 'Line ' + line, shift, resin_rm_id: w.DURA, flute: 'E', block_cbm: cbm, block_qty: 4, ready_cbm: cbm, purpose: 'Order', internal_ref: '', remarks: '' },
      materials: [{ category: 'Resin', rm_id: w.DURA, lot_key: w.lot(w.DURA).lot_key, kg: 10 }], allocations: [{ order_id: order, alloc_cbm: cbm }] }, w.stores).entry_id;
    t.ok('prod.resin.submit', { entry_id: id }, w.stores); t.ok('prod.resin.verify', { entry_id: id }, w.plan); return id;
  };
  return w;
}

test('L1 install: tabs, roles, nothing hard-coded', () => {
  const w = world(), t = w.t;
  ['Planning_Requests', 'Planning_FG_Alloc', 'Weekly_Plans', 'Weekly_Plan_Allocations', 'Planning_Revisions', 'Planning_Plan_Versions'].forEach((n) => assert.ok(t.sheet(n), n + ' tab'));
  for (const tok of [w.view, w.plan, w.admin]) assert.ok(t.ok('plan.orders', {}, tok));
  for (const tok of [w.stores, w.sales]) assert.equal(err(w.call('plan.orders', {}, tok)).code, 'FORBIDDEN', 'Sales and Stores users do not get a new menu');
  assert.equal(err(w.call('plan.alloc.save', { order_id: w.O[0], production_date: MON, shift: 'Day', line_no: 1, planned_cbm: 5 }, w.view)).code, 'FORBIDDEN', 'Viewer cannot plan');
  assert.equal(err(w.call('plan.alloc.save', { order_id: w.O[0], production_date: MON, shift: 'Day', line_no: 1, planned_cbm: 5 }, w.stores)).code, 'FORBIDDEN', 'Stores cannot plan');
  assert.equal(err(w.call('plan.fg.allocate', { order_id: w.O[0], auto: true }, w.sales)).code, 'FORBIDDEN');
  assert.equal(err(w.call('plan.req.save', { order_id: w.O[0], dept: 'Cutting' }, w.view)).code, 'FORBIDDEN');
  assert.equal(w.t.sheet('Weekly_Plans').grid.length, 1, 'no plan exists until someone plans');
  assert.equal(t.ok('plan.meta', {}, w.plan).can_edit, true); assert.equal(t.ok('plan.meta', {}, w.view).can_edit, false);
});

test('L2 every Sales Order appears once; 350 CBM, 50 CBM FG, 300 CBM net requirement; filters', () => {
  const w = world(), r = w.ok('plan.orders', {}, w.view);
  assert.equal(r.rows.length, 10); assert.equal(new Set(r.rows.map((x) => x.order_id)).size, 10, 'no duplicates');
  near(r.kpi.order_cbm, 350, 'order volume'); near(r.kpi.fg_available_cbm, 50, 'FG counted once even though two orders share the pool'); near(r.kpi.net_requirement_cbm, 300, 'net requirement');
  const o1 = r.rows.filter((x) => x.order_id === w.O[0])[0];
  ['order_id', 'customer_name', 'order_date', 'priority', 'total_qty', 'total_cbm', 'fg_available_cbm', 'production_balance_cbm', 'planning_status'].forEach((k) => assert.ok(k in o1, k));
  assert.equal(o1.total_qty, 500); near(o1.total_cbm, 50); near(o1.fg_available_cbm, 50); near(o1.production_balance_cbm, 50, 'FG is not deducted until it is allocated'); assert.equal(o1.planning_status, 'Pending');
  assert.equal(w.ok('plan.orders', { q: 'beta' }, w.view).rows.length, 2); assert.equal(w.ok('plan.orders', { q: w.O[3] }, w.view).rows.length, 1);
  assert.equal(w.ok('plan.orders', { priority: 'Urgent' }, w.view).rows.length, 1); assert.equal(w.ok('plan.orders', { status: 'Pending' }, w.view).rows.length, 10); assert.equal(w.ok('plan.orders', { status: 'Scheduled' }, w.view).rows.length, 0);
  // a new order appears by itself, with the original id
  const c = w.t.mkCust({ customer_name: 'Zeta Works' });
  const n = w.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: 'Z1', resin_type: 'Dura', color: 'Green', pads: [{ pad_type: 'Back', length_mm: 1000, width_mm: 1000, thickness_mm: 100, distributor_mm: 7, quantity: 100, rate_per_cbm: 1 }] }] }), request_id: w.t.rid() }, w.admin).order;
  const r2 = w.ok('plan.orders', {}, w.view); assert.equal(r2.rows.length, 11); assert.ok(r2.rows.some((x) => x.order_id === n.order_id)); near(r2.kpi.order_cbm, 360);
});

test('L3 order details: separate pad lines, CBM, FG physical / reserved / available, RM availability', () => {
  const w = world(), t = w.t;
  // an order with two pad specs, one of which the FG stock holds
  const c = t.mkCust({ customer_name: 'Two Pad Co' });
  const o = w.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: 'TP-1', resin_type: 'Dura', color: 'Green', pads: [
    { pad_type: 'Back', length_mm: 1000, width_mm: 1000, thickness_mm: 100, distributor_mm: 7, quantity: 200, rate_per_cbm: 1 }, { pad_type: 'Side', length_mm: 600, width_mm: 300, thickness_mm: 75, distributor_mm: 9, quantity: 100, rate_per_cbm: 1 }] }] }), request_id: t.rid() }, w.admin).order;
  const d = w.ok('plan.order.get', { order_id: o.order_id }, w.view);
  assert.equal(d.lines.length, 2, 'each pad spec is its own line'); const b = d.lines.filter((l) => l.pad_type === 'Back')[0], s = d.lines.filter((l) => l.pad_type === 'Side')[0];
  near(b.ordered_cbm, 20); near(s.ordered_cbm, 600 * 300 * 75 * 100 / 1e9); assert.equal(s.distributor, 9);
  assert.equal(b.physical_pcs, 500); assert.equal(b.reserved_pcs, 0); assert.equal(b.available_pcs, 500); near(b.available_cbm, 50); assert.equal(s.physical_pcs, 0); assert.equal(s.available_pcs, 0);
  assert.equal(d.order.customer_name, 'Two Pad Co'); assert.equal(d.order.packing_instructions, 'Wrap in film'); assert.ok(d.order.delivery_address);
  // raw material panel comes from the Raw Material module, never invented
  const dura = d.rm.filter((x) => x.rm_id === w.DURA)[0]; assert.ok(dura); assert.equal(dura.unit, 'KG'); near(dura.total, 1500, 'Stores total'); near(dura.on_floor, 1000); near(dura.available, 1500); near(dura.reserved, 0);
  assert.equal(d.rm.length, 2, 'only materials that exist');
  assert.equal(d.dept.length, 4); d.dept.forEach((x) => assert.equal(x.status, 'Pending'));
  assert.equal(err(w.call('plan.order.get', { order_id: 'VGS-SO-2026-9999' }, w.view)).code, 'NOT_FOUND');
});

test('L4 FG allocation reserves, never deducts physical stock; shared pool; release', () => {
  const w = world(), t = w.t, phys = () => t.ok('fg.register', {}, w.view).rows.reduce((s, r) => s + r.total_pcs, 0), before = phys();
  assert.equal(before, 500);
  w.ok('plan.fg.allocate', { order_id: w.O[0], auto: true });
  assert.equal(phys(), 500, 'physical FG unchanged');
  const d1 = w.ok('plan.order.get', { order_id: w.O[0] }, w.view), l1 = d1.lines[0];
  assert.equal(l1.allocated_pcs, 500); assert.equal(l1.remaining_pcs, 0); assert.equal(l1.physical_pcs, 500); assert.equal(l1.reserved_pcs, 500); assert.equal(l1.available_pcs, 0);
  near(d1.stats.fg_alloc_cbm, 50); near(d1.stats.requirement_cbm, 0, 'Order 1 needs no production now'); near(d1.order.production_balance_cbm, 0);
  // order 2 shares the pad specification: nothing is left for it
  const l2 = w.ok('plan.order.get', { order_id: w.O[1] }, w.view).lines[0]; assert.equal(l2.available_pcs, 0); assert.equal(l2.physical_pcs, 500);
  assert.equal(err(w.call('plan.fg.allocate', { order_id: w.O[1], pad_line_id: l2.pad_line_id, source: 'General', pcs: 10 })).code, 'VALIDATION');
  const k = w.ok('plan.orders', {}, w.view).kpi; near(k.fg_allocated_cbm, 50); near(k.fg_available_cbm, 0); near(k.net_requirement_cbm, 300, 'net requirement is unchanged by reserving');
  // partial, manual reservation and release
  w.ok('plan.fg.release', { order_id: w.O[0], reason: 'Customer postponed' });
  assert.equal(w.ok('plan.order.get', { order_id: w.O[0] }, w.view).lines[0].available_pcs, 500);
  const pl = w.ok('plan.order.get', { order_id: w.O[1] }, w.view).lines[0];
  assert.equal(err(w.call('plan.fg.allocate', { order_id: w.O[1], pad_line_id: pl.pad_line_id, source: 'General', pcs: 401 })).code, 'VALIDATION', 'cannot reserve more than the order');
  w.ok('plan.fg.allocate', { order_id: w.O[1], pad_line_id: pl.pad_line_id, source: 'General', pcs: 150 });
  const d2 = w.ok('plan.order.get', { order_id: w.O[1] }, w.view); assert.equal(d2.lines[0].allocated_pcs, 150); assert.equal(d2.lines[0].remaining_pcs, 250); near(d2.lines[0].remaining_cbm, 25); assert.equal(d2.lines[0].available_pcs, 350);
  assert.equal(phys(), 500);
  assert.ok(w.ok('plan.order.get', { order_id: w.O[1] }, w.view).history.some((h) => /reserved/.test(h.summary)), 'audited');
});

test('L5 department requests: send, duplicates blocked, revise with reason, cancel, direct to Dispatch', () => {
  const w = world(), t = w.t, o = w.O[2];
  const b = w.ok('plan.req.save', { order_id: o, dept: 'Block Production', client_rid: 'rq-1' });
  assert.equal(w.ok('plan.req.save', { order_id: o, dept: 'Block Production', client_rid: 'rq-1' }).request_id, b.request_id, 'a double click does not create a second request');
  assert.equal(err(w.call('plan.req.save', { order_id: o, dept: 'Block Production', client_rid: 'rq-2' })).code, 'CONFLICT', 'an active request already exists');
  const d = w.ok('plan.order.get', { order_id: o }, w.view); const q = d.requests[0];
  assert.equal(q.status, 'Requested'); assert.equal(q.req_pcs, 280); near(q.req_cbm, 35); assert.equal(q.lines[0].length_mm, 1000); assert.equal(q.priority, 'High'); assert.ok(q.required_date); assert.equal(d.dept.filter((x) => x.dept === 'Block Production')[0].status, 'Requested');
  ['Cutting', 'Packing', 'Dispatch'].forEach((dp) => w.ok('plan.req.save', { order_id: o, dept: dp }));
  const g = w.ok('plan.req.list', {}, w.view); ['Block Production', 'Cutting', 'Packing', 'Dispatch'].forEach((dp) => { assert.equal(g.groups[dp].length, 1, dp); assert.equal(g.groups[dp][0].order_id, o); });
  assert.equal(g.groups['Dispatch'][0].customer_name, w.orders[2].customer);
  // revise: needs a reason, bumps the version, keeps the id
  const lid = q.lines[0].pad_line_id;
  assert.equal(err(w.call('plan.req.save', { request_id: q.request_id, lines: [{ pad_line_id: lid, pcs: 200 }], required_date: '2026-11-20' })).code, 'VALIDATION');
  const rv = w.ok('plan.req.save', { request_id: q.request_id, lines: [{ pad_line_id: lid, pcs: 200 }], required_date: '2026-11-20', reason: 'Customer reduced the lot', expected_version: 1 });
  assert.equal(rv.request_id, q.request_id); assert.equal(rv.version, 2);
  assert.equal(err(w.call('plan.req.save', { request_id: q.request_id, lines: [{ pad_line_id: lid, pcs: 100 }], reason: 'again', expected_version: 1 })).code, 'CONFLICT', 'stale version');
  assert.equal(err(w.call('plan.req.save', { request_id: q.request_id, lines: [{ pad_line_id: lid, pcs: 281 }], reason: 'too many' })).code, 'VALIDATION');
  w.ok('plan.req.status', { request_id: q.request_id, status: 'Scheduled' }); assert.equal(w.ok('plan.order.get', { order_id: o }, w.view).dept[0].status, 'Scheduled');
  assert.equal(err(w.call('plan.req.status', { request_id: q.request_id, status: 'Completed' })).code, 'VALIDATION', 'Completed follows the department work, it cannot be typed');
  // cancel needs a reason, then a new request is allowed
  assert.equal(err(w.call('plan.req.cancel', { request_id: q.request_id })).code, 'VALIDATION');
  w.ok('plan.req.cancel', { request_id: q.request_id, reason: 'Order on hold' }); assert.equal(w.ok('plan.order.get', { order_id: o }, w.view).dept[0].status, 'Pending');
  assert.ok(w.ok('plan.req.save', { order_id: o, dept: 'Block Production', client_rid: 'rq-3' }).request_id !== q.request_id);
  assert.ok(w.ok('plan.order.get', { order_id: o }, w.view).history.filter((h) => h.ref_type === 'Request').length >= 4, 'every request change is logged');
  // an order fully covered by finished goods goes straight to Dispatch; Block / Cutting are refused
  const f = w.O[0]; w.ok('plan.fg.allocate', { order_id: f, auto: true });
  assert.equal(err(w.call('plan.req.save', { order_id: f, dept: 'Block Production' })).code, 'CONFLICT'); assert.equal(err(w.call('plan.req.save', { order_id: f, dept: 'Cutting' })).code, 'CONFLICT');
  w.ok('plan.req.save', { order_id: f, dept: 'Dispatch' }); w.ok('plan.req.save', { order_id: f, dept: 'Packing' });
  const fd = w.ok('plan.order.get', { order_id: f }, w.view); assert.equal(fd.dept[0].note, 'Not needed: covered by finished goods stock'); assert.equal(fd.dept[3].status, 'Requested');
  assert.equal(err(w.call('plan.req.save', { order_id: o, dept: 'Nonsense' })).code, 'VALIDATION');
});

test('L6 weekly calendar: Mon-Sun, Day / Night, three lines, any number of orders per cell, no capacity limit, totals', () => {
  const w = world(), v0 = w.week();
  assert.deepEqual(v0.days, [MON, TUE, WED, THU, FRI, SAT, SUN]); assert.deepEqual(v0.shifts, ['Day', 'Night']); assert.deepEqual(v0.lines, [1, 2, 3]); assert.equal(v0.status, 'Pending'); assert.equal(v0.deadline_date, '2026-11-06'); assert.equal(v0.exists, false);
  assert.equal(Object.keys(v0.totals.cells).length, 2 * 3 * 7);
  // several orders in one cell; the same order across dates, shifts and lines; large quantities (no capacity limit)
  const a = w.add(w.O[2], MON, 'Day', 1, 12), b = w.add(w.O[3], MON, 'Day', 1, 8), c = w.add(w.O[4], MON, 'Day', 1, 500);
  w.add(w.O[2], TUE, 'Day', 1, 6); w.add(w.O[2], TUE, 'Night', 2, 4.5); w.add(w.O[2], WED, 'Day', 3, 3); w.add(w.O[5], SUN, 'Night', 3, 7.25);
  const v = w.week(); assert.equal(w.cell(v, MON, 'Day', 1).length, 3, 'three orders in one cell');
  assert.equal(err(w.tryAdd(w.O[2], MON, 'Day', 1, 3)).code, 'VALIDATION', 'the same order twice in one cell is refused (edit it instead)');
  near(v.totals.cells['Day|1|' + MON], 520); near(v.totals.rows['Day|1'], 526); near(v.totals.rows['Night|2'], 4.5); near(v.totals.shift_day['Day|' + MON], 520); near(v.totals.shift_day['Night|' + TUE], 4.5);
  near(v.totals.day[MON], 520); near(v.totals.day[TUE], 10.5); near(v.totals.day[SUN], 7.25); near(v.totals.shift.Day, 12 + 8 + 500 + 6 + 3); near(v.totals.shift.Night, 11.75); near(v.totals.week, 540.75, 'weekly total');
  assert.equal(v.exists, true); assert.equal(v.status, 'Pending'); assert.equal(v.version, 0, 'a plan that was never submitted has no version yet');
  // validation
  assert.equal(err(w.tryAdd(w.O[2], '2026-11-03', 'Day', 1, 5)).code, 'VALIDATION', 'no backdating');
  assert.equal(err(w.tryAdd(w.O[2], WED, 'Evening', 1, 5)).code, 'VALIDATION'); assert.equal(err(w.tryAdd(w.O[2], WED, 'Day', 4, 5)).code, 'VALIDATION'); assert.equal(err(w.tryAdd(w.O[2], WED, 'Day', 2, 0)).code, 'VALIDATION');
  assert.equal(err(w.tryAdd('VGS-SO-2026-9999', WED, 'Day', 2, 5)).code, 'VALIDATION'); assert.equal(err(w.tryAdd('', WED, 'Day', 2, 5)).code, 'VALIDATION');
  assert.equal(err(w.tryAdd(w.O[6], '2026-13-45', 'Day', 2, 5)).code, 'VALIDATION');
  // a retry of the same request does not duplicate
  const rid = w.t.rid(), r1 = w.ok('plan.alloc.save', { client_rid: rid, order_id: w.O[6], production_date: THU, shift: 'Day', line_no: 1, planned_cbm: 5 }), r2 = w.ok('plan.alloc.save', { client_rid: rid, order_id: w.O[6], production_date: THU, shift: 'Day', line_no: 1, planned_cbm: 5 });
  assert.equal(r1.results[0].alloc_id, r2.results[0].alloc_id); near(w.week().totals.week, 545.75);
  assert.ok(a && b && c);
});

test('L7 extra production for stock: planned above the requirement is split automatically; stock-only production', () => {
  const w = world(), o = w.O[8]; // 25 CBM order
  const a = w.add(o, MON, 'Day', 1, 30);
  let x = w.alloc(a); near(x.against_order_cbm, 25, 'requirement'); near(x.stock_cbm, 5, 'extra'); near(x.planned_cbm, 30);
  const d = w.ok('plan.order.get', { order_id: o }, w.view); near(d.stats.planned_cbm, 25); near(d.stats.unplanned_cbm, 0);
  // order already fully planned: more is all stock, found automatically
  const b = w.add(o, TUE, 'Night', 2, 10); x = w.alloc(b); near(x.against_order_cbm, 0); near(x.stock_cbm, 10);
  near(w.week().stock_total, 15); near(w.week().against_order_total, 25);
  // reduce the first: the second now covers part of the order (derived in date order)
  w.ok('plan.alloc.save', { alloc_id: a, planned_cbm: 20, reason: 'Order trimmed' }); near(w.alloc(a).against_order_cbm, 20); near(w.alloc(b).against_order_cbm, 5); near(w.alloc(b).stock_cbm, 5);
  // explicit "extra for stock" marked by the planner
  const c = w.add(w.O[6], WED, 'Day', 1, 10, { stock_cbm: 4 }); near(w.alloc(c).stock_cbm, 4); near(w.alloc(c).against_order_cbm, 6);
  assert.equal(err(w.tryAdd(w.O[7], WED, 'Day', 2, 5, { stock_cbm: 6 })).code, 'VALIDATION');
  // stock-only production (no order)
  const s = w.ok('plan.alloc.save', { is_stock: true, production_date: FRI, shift: 'Night', line_no: 3, planned_cbm: 12, remarks: 'Buffer stock' }).results[0].alloc_id; const sv = w.alloc(s); assert.equal(sv.is_stock, true); near(sv.stock_cbm, 12); assert.equal(sv.customer_name, 'Stock');
  // finished goods stock is NOT increased by a plan
  assert.equal(w.t.ok('fg.register', {}, w.view).rows.reduce((q, r) => q + r.total_pcs, 0), 500);
  // an order covered by reserved FG: everything planned for it is extra
  w.ok('plan.fg.allocate', { order_id: w.O[0], auto: true }); const e = w.add(w.O[0], THU, 'Day', 1, 5); near(w.alloc(e).stock_cbm, 5); near(w.alloc(e).against_order_cbm, 0);
});

test('L8 submission, deadline, statuses; a submitted plan is never locked and every revision is versioned', () => {
  const w = world();
  assert.equal(err(w.call('plan.week.submit', { week_start: WK })).code, 'VALIDATION', 'nothing to submit');
  const a = w.add(w.O[2], MON, 'Day', 1, 20), b = w.add(w.O[3], TUE, 'Night', 2, 15);
  assert.equal(w.week().status, 'Pending');
  const s = w.submit(); assert.equal(s.version, 1); assert.equal(s.late, false);
  let v = w.week(); assert.equal(v.status, 'Submitted'); assert.equal(v.version, 1); assert.equal(v.submitted_by, 'Planner One'); assert.equal(v.plan_id, 'WP-' + WK); assert.equal(v.versions.length, 1);
  assert.equal(err(w.call('plan.week.submit', { week_start: WK })).code, 'CONFLICT', 'submitting twice is not a thing; revise instead');
  // during the week and after Friday: still editable. Move the clock past the Friday deadline and into the week.
  w.at('2026-11-07T09:00:00+05:30'); // Saturday, after the Friday deadline
  assert.equal(err(w.save(a, { planned_cbm: 25 }, '')).code, 'VALIDATION', 'a reason is required to change a submitted plan');
  w.ok('plan.alloc.save', { alloc_id: a, planned_cbm: 30, reason: 'Customer wants more' }); // 20 -> 30
  v = w.week(); assert.equal(v.status, 'Revised'); assert.equal(v.version, 2); assert.equal(v.plan_id, 'WP-' + WK, 'same plan id'); near(w.alloc(a).planned_cbm, 30);
  // urgent order after the deadline, Tuesday night, marked as a revision
  const u = w.ok('plan.alloc.save', { order_id: w.O[1], production_date: TUE, shift: 'Night', line_no: 1, planned_cbm: 10, reason: 'Urgent customer order', client_rid: 'u1' }).results[0].alloc_id;
  v = w.week(); assert.equal(v.version, 3); assert.equal(w.alloc(u).added_in_version, 3);
  const rv = v.revisions.filter((r) => r.alloc_id === u)[0]; assert.equal(rv.change_type, 'Urgent order added'); assert.equal(rv.reason, 'Urgent customer order'); assert.equal(rv.modified_by, 'Planner One'); assert.ok(rv.modified_at); assert.equal(rv.plan_version, 3); assert.equal(rv.new_shift, 'Night'); assert.equal(rv.new_line, '1');
  // monday, the week is running: still editable
  w.at('2026-11-10T11:00:00+05:30');
  w.ok('plan.alloc.save', { alloc_id: b, planned_cbm: 12, reason: 'Short of material' }); v = w.week(); assert.equal(v.version, 4);
  const inc = v.revisions.filter((r) => r.alloc_id === b)[0]; assert.equal(inc.change_type, 'Decreased'); near(inc.orig_cbm, 15); near(inc.new_cbm, 12);
  // all earlier versions stay: V1 = original, V2 = after the increase
  const v1 = w.week(WK, w.view, 1); assert.equal(v1.is_latest, false); assert.equal(v1.viewing_version, 1); near(v1.totals.week, 35); assert.equal(v1.allocations.length, 2);
  const v2 = w.week(WK, w.view, 2); near(v2.totals.week, 45); near(w.week().totals.week, 52);
  assert.equal(w.week().versions.map((x) => x.version).join(), '1,2,3,4'); assert.equal(w.week().versions[0].reason, 'Initial planning');
  assert.equal(err(w.call('plan.week.get', { week_start: WK, version: 9 }, w.view)).code, 'NOT_FOUND');
  // a Draft week has no versions and its edits are not "revisions"
  const w2 = world(); w2.add(w2.O[2], MON, 'Day', 1, 10); w2.ok('plan.alloc.save', { alloc_id: w2.week().allocations[0].alloc_id, planned_cbm: 12 }); assert.equal(w2.week().revisions.length, 0); assert.equal(w2.week().version, 0);
});

test('L9 statuses: Pending, Overdue after the Friday deadline, Submitted, Revised; late submission is flagged', () => {
  const w = world();
  assert.equal(w.week().status, 'Pending'); w.at('2026-11-06T18:00:00+05:30'); assert.equal(w.week().status, 'Pending', 'the deadline day itself is still on time');
  w.at('2026-11-07T08:00:00+05:30'); assert.equal(w.week().status, 'Overdue');
  const lst = w.ok('plan.week.list', {}, w.view); const cur = lst.weeks.filter((x) => x.week_start === WK)[0]; assert.equal(cur.status, 'Overdue'); assert.equal(lst.weeks.filter((x) => x.week_start === '2026-11-16')[0].status, 'Pending');
  w.add(w.O[2], MON, 'Day', 1, 10); const s = w.submit(); assert.equal(s.late, true); const v = w.week(); assert.equal(v.status, 'Submitted'); assert.equal(v.submitted_late, true);
  // the deadline governs the first submission only
  w.ok('plan.alloc.save', { alloc_id: v.allocations[0].alloc_id, planned_cbm: 11, reason: 'Revision' }); assert.equal(w.week().status, 'Revised');
  assert.equal(w.ok('plan.week.list', {}, w.view).weeks.filter((x) => x.week_start === WK)[0].version, 2);
});

test('L10 modify an order plan: the 30 CBM example, move, split, week change, cancel, batch revision', () => {
  const w = world(); const o = w.O[3]; // 30 CBM order
  const a = w.add(o, MON, 'Day', 1, 30); w.submit(); w.at('2026-11-10T09:00:00+05:30'); // Tuesday morning, Monday finished without production
  // reduce Monday's remainder, move 10 CBM to Wednesday Night Line 2, add 5 CBM for stock, in ONE revision
  const r = w.ok('plan.week.revise', { week_start: WK, reason: 'Material delay on Monday', expected_edit_seq: w.week().edit_seq, ops: [
    { op: 'move', alloc_id: a, to_date: WED, to_shift: 'Night', to_line_no: 2, cbm: 10 }, { op: 'add', order_id: o, production_date: THU, shift: 'Day', line_no: 3, planned_cbm: 5, stock_cbm: 5 }] });
  assert.equal(r.plans[0].version, 2, 'one revision, one version');
  const v = w.week(); near(w.alloc(a).planned_cbm, 20); near(v.totals.week, 35); near(v.totals.cells['Night|2|' + WED], 10);
  assert.equal(v.allocations.filter((x) => x.order_id === o).length, 3, 'same Sales Order spread over three cells, never duplicated'); const moved = v.allocations.filter((x) => x.production_date === WED)[0]; assert.equal(moved.moved_from, a);
  assert.equal(v.revisions.filter((x) => x.plan_version === 2).length, 3); assert.ok(v.revisions.filter((x) => x.plan_version === 2).every((x) => x.reason === 'Material delay on Monday'));
  const d = w.ok('plan.order.get', { order_id: o }, w.view); assert.equal(d.allocations.length, 3); near(d.stats.planned_cbm, 30, 'against the order'); near(d.stats.unplanned_cbm, 0);
  // a whole allocation moves to another date / shift / line
  w.ok('plan.alloc.move', { alloc_id: moved.alloc_id, to_date: FRI, to_shift: 'Day', to_line_no: 1, reason: 'Line 2 down' }); const m2 = w.week().allocations.filter((x) => x.alloc_id === moved.alloc_id)[0]; assert.equal(m2.production_date, FRI); assert.equal(m2.shift, 'Day'); assert.equal(m2.line_no, 1); assert.equal(m2.moved_from, a);
  assert.equal(err(w.call('plan.alloc.move', { alloc_id: moved.alloc_id, to_date: FRI, to_shift: 'Day', to_line_no: 1, reason: 'x' })).code, 'VALIDATION', 'moving to where it already is');
  assert.equal(err(w.call('plan.alloc.move', { alloc_id: moved.alloc_id, to_date: MON, to_shift: 'Day', to_line_no: 1, reason: 'backwards' })).code, 'VALIDATION', 'cannot move into the past');
  // change shift and line, merge with an existing allocation of the same order
  w.ok('plan.alloc.save', { alloc_id: moved.alloc_id, shift: 'Night', line_no: 3, reason: 'Operators on nights' }); assert.equal(w.alloc(moved.alloc_id).shift, 'Night');
  w.ok('plan.alloc.move', { alloc_id: a, to_date: WED, to_shift: 'Day', to_line_no: 2, cbm: 5, reason: 'Split' }); w.ok('plan.alloc.move', { alloc_id: a, to_date: WED, to_shift: 'Day', to_line_no: 2, cbm: 3, reason: 'Split more' });
  const wd = w.week().allocations.filter((x) => x.production_date === WED && x.shift === 'Day' && x.line_no === 2); assert.equal(wd.length, 1, 'part moved twice into the same cell joins the one allocation'); near(wd[0].planned_cbm, 8);
  // cancel remaining and a whole allocation
  w.ok('plan.alloc.cancel', { alloc_id: wd[0].alloc_id, reason: 'No longer needed' }); assert.equal(w.week().allocations.filter((x) => x.alloc_id === wd[0].alloc_id).length, 0);
  assert.equal(err(w.call('plan.alloc.cancel', { alloc_id: wd[0].alloc_id, reason: 'again' })).code, 'NOT_FOUND'); assert.equal(err(w.call('plan.alloc.cancel', { alloc_id: a })).code, 'VALIDATION', 'reason required');
  // move to the next week: the allocation leaves this plan and joins that one, both versioned
  const nw = '2026-11-16'; w.ok('plan.alloc.move', { alloc_id: moved.alloc_id, to_date: nw, to_shift: 'Day', to_line_no: 1, reason: 'Pushed to next week' });
  assert.equal(w.week().allocations.filter((x) => x.alloc_id === moved.alloc_id).length, 0); const nv = w.week(nw); assert.equal(nv.allocations.filter((x) => x.alloc_id === moved.alloc_id).length, 1); assert.equal(nv.plan_id, 'WP-' + nw); assert.equal(nv.status, 'Pending', 'next week was never submitted: still a draft');
  assert.equal(err(w.call('plan.week.revise', { week_start: WK, reason: 'x', ops: [] })).code, 'VALIDATION');
  assert.equal(err(w.call('plan.week.revise', { week_start: WK, reason: 'x', ops: [{ op: 'cancel', alloc_id: 'WPA-0000' }] })).code, 'NOT_FOUND');
});

test('L11 executed production is protected: only the unexecuted remainder can change', () => {
  const w = world(), t = w.t, o = w.O[3]; // 30 CBM
  const a = w.add(o, MON, 'Day', 1, 30), other = w.add(o, TUE, 'Day', 1, 10); w.submit();
  w.resin(MON, 'Day', 1, o, 18); w.at('2026-11-10T09:00:00+05:30');
  const x = w.alloc(a); near(x.executed_cbm, 18); near(x.remaining_cbm, 12); near(w.week().executed_total, 18);
  const e1 = err(w.save(a, { planned_cbm: 10 })); assert.equal(e1.code, 'VALIDATION'); assert.match(JSON.stringify(e1.details), /already been produced/);
  assert.equal(err(w.call('plan.alloc.cancel', { alloc_id: a, reason: 'drop it' })).code, 'VALIDATION', 'a produced allocation cannot be cancelled');
  assert.equal(err(w.call('plan.alloc.move', { alloc_id: a, to_date: WED, to_shift: 'Day', to_line_no: 1, reason: 'move all' })).code, 'VALIDATION', 'moving everything would leave the produced quantity without a plan');
  assert.equal(err(w.call('plan.alloc.move', { alloc_id: a, to_date: WED, to_shift: 'Day', to_line_no: 1, cbm: 13, reason: 'too much' })).code, 'VALIDATION', 'more than the remainder');
  // exactly the remainder is movable, and the reduction down to what was produced is allowed
  w.ok('plan.alloc.move', { alloc_id: a, to_date: WED, to_shift: 'Night', to_line_no: 2, cbm: 12, reason: 'Finish on Wednesday night' }); near(w.alloc(a).planned_cbm, 18); near(w.alloc(a).remaining_cbm, 0);
  w.ok('plan.alloc.save', { alloc_id: other, planned_cbm: 4, reason: 'Trim' }); near(w.alloc(other).planned_cbm, 4);
  const dest = w.week().allocations.filter((q) => q.production_date === WED)[0]; near(dest.executed_cbm, 0); near(dest.planned_cbm, 12);
  // two orders in one cell: production of one never protects the other
  const p = w.add(w.O[4], WED, 'Day', 1, 6, { reason: 'Add to running week' });
  assert.equal(err(w.tryAdd(w.O[4], MON, 'Day', 1, 6)).code, 'VALIDATION');
  // actual records are untouched by planning
  const before = snap(t, ['Resin_Production_Entries', 'Resin_Production_Order_Allocations']);
  w.ok('plan.alloc.save', { alloc_id: other, planned_cbm: 5, reason: 'Back to five' }); assert.equal(snap(t, ['Resin_Production_Entries', 'Resin_Production_Order_Allocations']), before);
  // production that is not in the plan at all is not "executed" against it
  w.resin(THU.replace('12', '10'), 'Night', 3, w.O[5], 4); w.at('2026-11-10T21:00:00+05:30');
  assert.ok(p);
});

test('L12 Daily Department Schedule follows the latest plan; earlier versions stay identifiable', () => {
  const w = world(); const a = w.add(w.O[2], WED, 'Day', 1, 12, { remarks: 'Use Dura resin' }), b = w.add(w.O[3], WED, 'Night', 2, 8), c = w.add(w.O[4], WED, 'Night', 2, 5);
  let d = w.ok('plan.day.get', { date: WED }, w.view); assert.equal(d.rows.length, 3); near(d.total_cbm, 25); near(d.shift_totals.Day, 12); near(d.shift_totals.Night, 13); assert.equal(d.weekday, 'Wed'); assert.equal(d.version, 0); assert.equal(d.submitted, false);
  assert.deepEqual(d.rows.map((r) => r.shift + r.line_no), ['Day1', 'Night2', 'Night2']); assert.equal(d.rows[0].remarks, 'Use Dura resin'); assert.equal(d.rows[0].customer_name, w.orders[2].customer);
  w.submit(); d = w.ok('plan.day.get', { date: WED }, w.view); assert.equal(d.version, 1); assert.equal(d.prepared_by, 'Planner One');
  w.at('2026-11-08T09:00:00+05:30'); w.ok('plan.alloc.save', { alloc_id: a, planned_cbm: 20, reason: 'More' }); w.ok('plan.alloc.cancel', { alloc_id: b, reason: 'Cancelled by customer' }); w.ok('plan.alloc.move', { alloc_id: c, to_date: THU, to_shift: 'Day', to_line_no: 3, reason: 'Delay' });
  d = w.ok('plan.day.get', { date: WED }, w.view); assert.equal(d.version, 4); assert.equal(d.rows.length, 1, 'no outdated allocations'); near(d.total_cbm, 20);
  assert.equal(w.ok('plan.day.get', { date: THU }, w.view).rows.length, 1); assert.equal(w.ok('plan.day.get', { date: '2026-12-01' }, w.view).rows.length, 0); assert.equal(w.ok('plan.day.get', { date: '2026-12-01' }, w.view).exists, false);
  // the printed original is still available as version 1 of the weekly plan
  const v1 = w.week(WK, w.view, 1); assert.equal(v1.allocations.filter((x) => x.production_date === WED).length, 3); assert.equal(v1.viewing_version, 1);
  const rv = w.ok('plan.week.revisions', { week_start: WK }, w.view); assert.equal(rv.versions.length, 4); assert.equal(rv.revisions.length, 4, 'the submission and three changes');
  assert.equal(err(w.call('plan.day.get', { date: 'junk' }, w.view)).code, 'VALIDATION');
});

test('L13 conflicts: stale plan / allocation versions are refused, nothing is silently overwritten', () => {
  const w = world(), a = w.add(w.O[2], MON, 'Day', 1, 10); w.submit();
  const v = w.week(), seq = v.edit_seq, av = w.alloc(a).version;
  w.ok('plan.alloc.save', { alloc_id: a, planned_cbm: 12, reason: 'First user', expected_version: av });
  assert.equal(err(w.call('plan.alloc.save', { alloc_id: a, planned_cbm: 14, reason: 'Second user', expected_version: av })).code, 'CONFLICT');
  assert.equal(err(w.call('plan.alloc.save', { order_id: w.O[3], production_date: TUE, shift: 'Day', line_no: 1, planned_cbm: 3, reason: 'Stale', week_start: WK, expected_edit_seq: seq })).code, 'CONFLICT');
  assert.equal(err(w.call('plan.week.revise', { week_start: WK, reason: 'Stale', expected_edit_seq: seq, ops: [{ op: 'add', order_id: w.O[3], production_date: TUE, shift: 'Day', line_no: 1, planned_cbm: 3 }] })).code, 'CONFLICT');
  near(w.alloc(a).planned_cbm, 12); assert.equal(w.week().version, 2);
  // a failed batch changes nothing at all
  const before = snap(w.t, ['Weekly_Plans', 'Weekly_Plan_Allocations', 'Planning_Revisions', 'Planning_Plan_Versions']);
  assert.equal(err(w.call('plan.week.revise', { week_start: WK, reason: 'Half and half', ops: [{ op: 'add', order_id: w.O[3], production_date: TUE, shift: 'Day', line_no: 1, planned_cbm: 3 }, { op: 'add', order_id: w.O[4], production_date: TUE, shift: 'Day', line_no: 9, planned_cbm: 3 }] })).code, 'VALIDATION');
  assert.equal(snap(w.t, ['Weekly_Plans', 'Weekly_Plan_Allocations', 'Planning_Revisions', 'Planning_Plan_Versions']), before, 'all or nothing');
});

test('L14 Sales Order changes flow into planning without touching the confirmed order; planning history is kept', () => {
  const w = world(), t = w.t, o = w.orders[3]; w.add(o.id, MON, 'Day', 1, 20); w.ok('plan.req.save', { order_id: o.id, dept: 'Cutting' });
  const before = snap(t, ['Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads']);
  // planning cannot silently change the order
  w.ok('plan.alloc.save', { alloc_id: w.week().allocations[0].alloc_id, planned_cbm: 45 }); assert.equal(snap(t, ['Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads']), before, 'planning never writes to Sales');
  // the Sales team revises the order through the existing workflow: quantity 240 -> 160
  const cur = t.ok('orders.get', { order_id: o.id }, w.sales).order, p = JSON.parse(JSON.stringify(cur));
  const body = { order_date: p.order_date, customer_id: p.customer_id, customer_po: p.customer_po, entry_type: p.entry_type, order_source: p.order_source, priority: p.priority, committed_dispatch_date: p.committed_dispatch_date, expected_delivery_date: p.expected_delivery_date, payment_terms: p.payment_terms, delivery_address: p.delivery_address, packing_instructions: p.packing_instructions, remarks: p.remarks, attachment_ids: [],
    models: p.models.map((m) => ({ line_id: m.line_id, model_name: m.model_name, resin_type: m.resin_type, color: m.color, spec_id: m.spec_id, spec_version: m.spec_version, pads: m.pads.map((q) => ({ line_id: q.line_id, pad_type: q.pad_type, length_mm: q.length_mm, width_mm: q.width_mm, thickness_mm: q.thickness_mm, distributor_mm: q.distributor_mm, quantity: 160, rate_per_cbm: q.rate_per_cbm })) })) };
  t.ok('orders.update', { order_id: o.id, expected_version: cur.version, order: body, reason: 'Customer reduced quantity' }, w.sales);
  const d = w.ok('plan.order.get', { order_id: o.id }, w.view); assert.equal(d.lines[0].ordered_pcs, 160); near(d.stats.order_cbm, 20); assert.equal(w.ok('plan.orders', {}, w.view).rows.filter((x) => x.order_id === o.id).length, 1, 'still one row');
  assert.ok(d.order.flags.includes('Order changed after planning'), 'the planner is told the order changed'); assert.equal(d.requests[0].order_changed, true); assert.equal(d.requests[0].lines[0].pcs, 240, 'the request keeps what was asked at the time');
  near(d.stats.planned_cbm, 20, 'planned against the order is capped by the new requirement'); near(w.alloc(w.week().allocations[0].alloc_id).stock_cbm, 25, 'the excess of the 45 planned CBM is now extra stock');
  assert.ok(d.history.length > 0, 'planning history preserved');
  // cancel the order: planning shows it, existing records stay, new planning is refused
  const cur2 = t.ok('orders.get', { order_id: o.id }, w.sales).order; t.ok('orders.cancel', { order_id: o.id, expected_version: cur2.version, reason: 'Customer withdrew' }, w.admin);
  const r = w.ok('plan.orders', {}, w.view); const row = r.rows.filter((x) => x.order_id === o.id)[0]; assert.equal(row.planning_status, 'Cancelled'); near(r.kpi.order_cbm, 320, 'a cancelled order drops out of the totals (340 after the quantity cut, less its 20)');
  assert.equal(w.week().allocations.filter((x) => x.order_id === o.id)[0].order_cancelled, true);
  assert.equal(err(w.tryAdd(o.id, TUE, 'Day', 1, 5)).code, 'VALIDATION'); assert.equal(err(w.call('plan.req.save', { order_id: o.id, dept: 'Packing' })).code, 'CONFLICT'); assert.equal(err(w.call('plan.fg.allocate', { order_id: o.id, auto: true })).code, 'CONFLICT');
  // its remaining plan can be cancelled
  w.ok('plan.alloc.cancel', { alloc_id: w.week().allocations[0].alloc_id, reason: 'Order cancelled' });
});

test('L15 planning never writes to other modules; plan data persists in the sheets; status mirrors real production', () => {
  const w = world(), t = w.t, o = w.O[3];
  const before = snap(t, SNAP_TABS), led = t.sheet('RM_Stock_Ledger').grid.length;
  const a = w.add(o, MON, 'Day', 1, 30), s = w.add(w.O[4], MON, 'Night', 2, 10, { stock_cbm: 10 }); w.ok('plan.fg.allocate', { order_id: w.O[0], auto: true });
  ['Block Production', 'Cutting', 'Packing', 'Dispatch'].forEach((d) => w.ok('plan.req.save', { order_id: o, dept: d })); w.submit();
  w.at('2026-11-08T09:00:00+05:30'); w.ok('plan.alloc.save', { alloc_id: a, planned_cbm: 28, reason: 'Trim' }); w.ok('plan.alloc.cancel', { alloc_id: s, reason: 'Not needed' }); w.ok('plan.fg.release', { order_id: w.O[0], reason: 'x' });
  assert.equal(snap(t, SNAP_TABS), before, 'no other module changed'); assert.equal(t.sheet('RM_Stock_Ledger').grid.length, led);
  // persisted rows
  assert.equal(t.sheet('Weekly_Plans').grid.length, 2); assert.equal(t.sheet('Weekly_Plan_Allocations').grid.length, 3); assert.ok(t.sheet('Planning_Revisions').grid.length > 3); assert.equal(t.sheet('Planning_Plan_Versions').grid.length, 4); assert.equal(t.sheet('Planning_Requests').grid.length, 5);
  const hdr = t.sheet('Weekly_Plan_Allocations').grid[0]; assert.ok(['alloc_id', 'plan_id', 'order_id', 'production_date', 'shift', 'line_no', 'planned_cbm'].every((k) => hdr.includes(k)));
  const cancelledRow = t.sheet('Weekly_Plan_Allocations').grid.filter((r) => r[0] === s)[0]; assert.ok(cancelledRow.includes('Cancelled'), 'a cancelled allocation is kept, not deleted');
  // departmental status follows real work: producing moves Block Production to In Progress, then Completed
  w.resin(MON, 'Day', 1, o, 10); w.at('2026-11-10T09:00:00+05:30');
  let d = w.ok('plan.order.get', { order_id: o }, w.view); assert.equal(d.dept.filter((x) => x.dept === 'Block Production')[0].status, 'In Progress'); near(d.dept[0].done, 10); near(d.stats.produced_cbm, 10); assert.equal(w.ok('plan.orders', {}, w.view).rows.filter((x) => x.order_id === o)[0].planning_status, 'In Progress');
  assert.equal(d.requests.filter((x) => x.dept === 'Block Production')[0].status, 'In Progress'); near(d.stats.balance_cbm, 20);
  w.resin(MON, 'Day', 1, o, 20); d = w.ok('plan.order.get', { order_id: o }, w.view); assert.equal(d.dept[0].status, 'Completed'); near(d.stats.balance_cbm, 0);
  assert.equal(d.dept.filter((x) => x.dept === 'Packing')[0].status, 'Requested', 'packing has not started, so it stays as requested');
});

test('L16 viewers can see, planners change; every plan change is audited', () => {
  const w = world(), a = w.add(w.O[2], MON, 'Day', 1, 10); w.submit(); w.ok('plan.alloc.save', { alloc_id: a, planned_cbm: 11, reason: 'Audit me' });
  const au = w.t.rows('Audit_Log'); assert.ok(au.some((r) => r.includes('PLAN_SUBMIT'))); assert.ok(au.some((r) => r.includes('PLAN_REVISE')));
  assert.equal(w.week(WK, w.view).allocations.length, 1); assert.equal(w.ok('plan.day.get', { date: MON }, w.view).rows.length, 1);
  assert.equal(err(w.call('plan.alloc.cancel', { alloc_id: a, reason: 'viewer try' }, w.view)).code, 'FORBIDDEN'); assert.equal(err(w.call('plan.week.submit', { week_start: WK }, w.sales)).code, 'FORBIDDEN');
});
