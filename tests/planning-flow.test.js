/* Backend verification for the department plans of Planning & Schedule (backend/ProdPlanFlow.gs): Cutting, Packing, Dispatch and Quick Handover.
   node --test tests/planning-flow.test.js   (and once more with FILE_ORDER=reverse)
   The sample data (10 Sales Orders, 50 CBM of unpacked General Stock) is built HERE for testing; the ERP itself contains none of it. */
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

const SZ = (type, l, wd, th, n, extra) => Object.assign({ pad_type: type, length_mm: l, width_mm: wd, thickness_mm: th, pieces: n }, extra || {});
function dept(w) {
  const t = w.t;
  w.d = {
    cut: (src, date, sizes, extra) => w.ok('plan.alloc.save', Object.assign({ dept: 'Cutting', source_ref: src, production_date: date, shift: 'Day', sizes, client_rid: t.rid() }, extra || {})).results[0].alloc_id,
    tryCut: (src, date, sizes, extra) => w.call('plan.alloc.save', Object.assign({ dept: 'Cutting', source_ref: src, production_date: date, shift: 'Day', sizes, client_rid: t.rid() }, extra || {})),
    pack: (order, src, date, pcs, extra) => w.ok('plan.alloc.save', Object.assign({ dept: 'Packing', order_id: order, source_ref: src, production_date: date, pcs, client_rid: t.rid() }, extra || {})).results[0].alloc_id,
    tryPack: (order, src, date, pcs, extra) => w.call('plan.alloc.save', Object.assign({ dept: 'Packing', order_id: order, source_ref: src, production_date: date, pcs, client_rid: t.rid() }, extra || {})),
    disp: (order, src, date, pcs, extra) => w.ok('plan.alloc.save', Object.assign({ dept: 'Dispatch', order_id: order, source_ref: src, production_date: date, pcs, client_rid: t.rid() }, extra || {})).results[0].alloc_id,
    tryDisp: (order, src, date, pcs, extra) => w.call('plan.alloc.save', Object.assign({ dept: 'Dispatch', order_id: order, source_ref: src, production_date: date, pcs, client_rid: t.rid() }, extra || {})),
    src: (d, order, tok) => w.ok('plan.sources', { dept: d, order_id: order || '' }, tok || w.view).sources,
    wk: (d, ws, tok, ver) => w.ok('plan.week.get', { dept: d, week_start: ws || WK, version: ver }, tok || w.view),
  };
}

// real (formal) records, made by the other departments through their own screens
function formal(w) {
  const t = w.t;
  w.sendProd = (o) => { const g = t.ok('orders.get', { order_id: o }, w.admin).order; if (g.status === 'New') t.ok('orders.sendToProduction', { order_id: o, expected_version: g.version }, w.admin); };
  w.cutReal = (date, order, sizes) => { w.at(date + 'T18:00:00+05:30'); if (order) w.sendProd(order); return t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: date, purpose: order ? 'Sales Order' : 'Stock', order_id: order || '', flute: 'EB', remarks: '' }, sizes }, w.stores).entry_id; };
  w.packReal = (date, order, pcs) => {
    w.at(date + 'T19:00:00+05:30'); const l = t.ok('pack.source', { type: 'Sales Order', id: order }, w.stores).lines[0];
    const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: date, source_type: 'Sales Order', source_id: order, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 10, config_id: '' } }] }, w.stores);
    assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id;
  };
  w.fgTotals = () => { const rows = t.ok('fg.register', {}, w.view).rows; return [rows.reduce((s, r) => s + r.nonpacked_pcs, 0), rows.reduce((s, r) => s + r.packed_pcs, 0)]; };
}
const E = (r, path) => ((r.error && r.error.details) || []).some((d) => d.path === path);

test('X1 install: handover tab, new actions, roles; the existing planning roles are unchanged', () => {
  const w = world(); dept(w); const t = w.t;
  assert.ok(t.sheet('Material_Handovers'), 'Material_Handovers tab');
  for (const a of ['plan.ho.list']) { for (const tok of [w.view, w.plan, w.admin]) assert.ok(t.ok(a, {}, tok)); for (const tok of [w.stores, w.sales]) assert.equal(err(w.call(a, {}, tok)).code, 'FORBIDDEN'); }
  for (const d of ['Cutting', 'Packing', 'Dispatch']) assert.ok(w.d.src(d, '', w.view) !== null, d + ' sources readable by Viewer');
  assert.equal(err(w.call('plan.ho.save', { from_dept: 'Resin', to_dept: 'Cutting' }, w.view)).code, 'FORBIDDEN', 'Viewer cannot record a handover');
  assert.equal(err(w.call('plan.alloc.save', { dept: 'Cutting', source_ref: 'x', production_date: MON, shift: 'Day' }, w.view)).code, 'FORBIDDEN');
  assert.equal(err(w.call('plan.sources', { dept: 'Resin' })).code, 'VALIDATION', 'Resin has no upstream source');
  const m = w.d.wk('Dispatch'); assert.deepEqual(m.shifts, ['Single']); assert.equal(m.plan_id, 'WP-DSP-2026-11-09'); assert.equal(w.d.wk('Packing').plan_id, 'WP-PCK-2026-11-09'); assert.equal(w.d.wk('Cutting').plan_id, 'WP-CUT-2026-11-09'); assert.deepEqual(w.d.wk('Cutting').shifts, ['Day', 'Night']);
  assert.equal(w.t.sheet('Weekly_Plans').grid.length, 1, 'no plan row until someone plans');
});

test('X2 Cutting: planned from a Resin allocation, several pad sizes from one block, reconciled against the block volume and waste', () => {
  const w = world(); dept(w); const t = w.t, so0 = t.ok('orders.get', { order_id: w.O[0] }, w.admin).order.version;
  assert.deepEqual(w.d.src('Cutting'), [], 'no Resin allocation, nothing to cut from');
  assert.equal(err(w.d.tryCut('WPA-none', TUE, [SZ('Back', 1000, 1000, 100, 10)])).code, 'VALIDATION');
  const r0 = w.add(w.O[0], MON, 'Day', 1, 50), s = w.d.src('Cutting');
  assert.equal(s.length, 1); assert.equal(s[0].source_ref, r0); near(s[0].expected, 50); near(s[0].available, 50); assert.equal(s[0].customer_name, 'Alpha Coolers'); assert.equal(s[0].resin_type, 'Dura'); assert.equal(s[0].confirmed, 0); assert.equal(s[0].confirmed_basis, 'not yet produced');
  assert.equal(s[0].order_lines[0].pad_type, 'Back', 'the planner can see the order details of the block');
  // validation
  assert.ok(E(w.d.tryCut(r0, TUE, []), 'sizes'), 'at least one size');
  assert.ok(E(w.d.tryCut(r0, TUE, [SZ('Back', 1000, 1000, 100, 0)]), 'sizes[0].pieces'));
  assert.ok(E(w.d.tryCut(r0, TUE, [SZ('Wedge', 1000, 1000, 100, 5)]), 'sizes[0].pad_type'));
  assert.ok(E(w.d.tryCut(r0, TUE, [SZ('Back', 0, 1000, 100, 5)]), 'sizes[0].length_mm'));
  // a size that is not on the order must be identified: general stock, or acknowledged for the order. The Sales Order is never changed
  const odd = w.d.tryCut(r0, TUE, [SZ('Side', 500, 500, 100, 400)]); assert.equal(err(odd).code, 'VALIDATION'); assert.ok(E(odd, 'sizes[0].ack_diff'));
  assert.ok(E(w.d.tryCut(r0, TUE, [SZ('Back', 1000, 1000, 100, 5, { target_order_id: 'VGS-SO-9999-0001' })]), 'sizes[0].target_order_id'));
  // 30 CBM for the order + 10 CBM of Side pads for general stock + 5 CBM waste = 45 of the 50 CBM block volume
  const c1 = w.d.cut(r0, TUE, [SZ('Back', 1000, 1000, 100, 300), SZ('Side', 500, 500, 100, 400, { target_order_id: '' })], { waste_cbm: 5 });
  let v = w.d.wk('Cutting'), a = v.allocations.filter((x) => x.alloc_id === c1)[0];
  near(a.planned_cbm, 40); assert.equal(a.pcs, 700); near(a.waste_cbm, 5); assert.equal(a.resin_type, 'Dura'); assert.equal(a.source_ref, r0); assert.equal(a.customer_name, 'Alpha Coolers');
  assert.deepEqual(a.spec.sizes.map((z) => [z.size_id, z.pad_type, z.pieces, z.cbm, z.target_order_id]), [['S1', 'Back', 300, 30, w.O[0]], ['S2', 'Side', 400, 10, '']]);
  near(w.d.src('Cutting')[0].available, 5, 'available to plan = 50 - 40 - 5 waste');
  const over = w.d.tryCut(r0, WED, [SZ('Back', 1000, 1000, 100, 60)]); assert.equal(err(over).code, 'VALIDATION'); assert.ok(E(over, 'sizes'), 'a 6 CBM plan does not fit in the 5 CBM that is left'); assert.match(over.error.details[0].message, /only 5 CBM/);
  const c2 = w.d.cut(r0, WED, [SZ('Back', 1000, 1000, 100, 50)]); near(w.d.src('Cutting')[0].available, 0);
  // an acknowledged difference stays on record
  w.ok('plan.alloc.save', { alloc_id: c2, dept: 'Cutting', sizes: [SZ('Back', 1000, 1000, 100, 40, { size_id: 'S1' }), SZ('Side', 500, 500, 100, 40, { ack_diff: true })], reason: 'Customer asked for a few side pads' });
  v = w.d.wk('Cutting'); a = v.allocations.filter((x) => x.alloc_id === c2)[0]; assert.equal(a.spec.sizes[1].differs, true); assert.equal(a.spec.sizes[1].ack_diff, true); assert.match(a.spec.sizes[1].note, /Differs/); assert.deepEqual(a.spec.sizes.map((z) => z.size_id), ['S1', 'S2'], 'size ids are stable when the client sends them back');
  // edit: customer / SO / source stay; reschedule whole allocation to Night of another day
  w.ok('plan.alloc.move', { dept: 'Cutting', alloc_id: c2, to_date: THU, to_shift: 'Night', reason: 'Saw is busy' });
  a = w.d.wk('Cutting').allocations.filter((x) => x.alloc_id === c2)[0]; assert.deepEqual([a.production_date, a.shift], [THU, 'Night']);
  const sp = w.call('plan.alloc.move', { dept: 'Cutting', alloc_id: c2, to_date: FRI, to_shift: 'Day', pcs: 10, reason: 'split' }); assert.equal(err(sp).code, 'VALIDATION', 'a multi-size cutting allocation moves as a whole');
  // totals by day / shift
  v = w.d.wk('Cutting'); near(v.totals.cells['Day|1|' + TUE], 40);
  // removing a cutting plan returns its volume to the block
  w.ok('plan.alloc.cancel', { dept: 'Cutting', alloc_id: c2, reason: 'Not needed' }); near(w.d.src('Cutting')[0].available, 5, 'the 5 CBM of the cancelled plan is available again');
  assert.equal(t.ok('orders.get', { order_id: w.O[0] }, w.admin).order.version, so0, 'the Sales Order is never modified');
});

test('X3 Packing: from unpacked stock or Cutting output, several sources per order, no double allocation, physical stock never moves', () => {
  const w = world(); dept(w); formal(w); const t = w.t, O0 = w.O[0], O1 = w.O[1], fgBefore = w.fgTotals();
  assert.deepEqual(fgBefore, [500, 0]);
  const r0 = w.add(O0, MON, 'Day', 1, 50), c1 = w.d.cut(r0, TUE, [SZ('Back', 1000, 1000, 100, 300), SZ('Side', 500, 500, 100, 400, { target_order_id: '' })]);
  const forO0 = w.d.src('Packing', O0), fg = forO0.filter((x) => x.source_type === 'Unpacked FG')[0], cutS1 = forO0.filter((x) => x.source_type === 'Cutting output');
  assert.equal(cutS1.length, 1, 'only cutting allocations meant for this order, not the whole register'); assert.equal(cutS1[0].source_ref, 'CUT:' + c1 + ':S1'); assert.equal(cutS1[0].available, 300); assert.equal(cutS1[0].confirmed, 0); assert.equal(cutS1[0].confirmed_basis, 'planned, not yet cut');
  assert.equal(fg.available, 500); assert.equal(fg.confirmed, 500); assert.equal(w.d.src('Packing').filter((x) => x.source_type === 'Cutting output').length, 2, 'without an order both sizes are offered');
  assert.equal(w.d.src('Packing', w.O[8]).filter((x) => x.source_type === 'Unpacked FG').length, 0, 'a 500x1000x100 order cannot use 1000x1000x100 stock');
  assert.equal(w.d.src('Packing').every((x) => x.source_type !== 'Packed FG'), true, 'packed stock is not a Packing source');
  // validation
  assert.ok(E(w.d.tryPack(O0, '', MON, 10), 'source_ref'));
  assert.ok(E(w.d.tryPack(O0, fg.source_ref, MON, 0), 'pcs'));
  assert.ok(E(w.d.tryPack(w.O[8], fg.source_ref, MON, 10), 'source_ref'), 'incompatible specification');
  assert.ok(E(w.d.tryPack(O1, cutS1[0].source_ref, MON, 10), 'source_ref'), "O1 cannot take the pieces planned for O0");
  // 400 pcs from unpacked stock; the plan holds 40 CBM and the stock ledger does not move
  const p1 = w.d.pack(O0, fg.source_ref, MON, 400); let v = w.d.wk('Packing'), a = v.allocations.filter((x) => x.alloc_id === p1)[0];
  near(a.planned_cbm, 40); assert.equal(a.pcs, 400); assert.equal(a.source_type, 'Unpacked FG'); assert.equal(a.spec.model_name, 'VGS-7000'); assert.equal(a.customer_name, 'Alpha Coolers'); assert.equal(a.line_no, 1); assert.equal(a.shift, 'Single');
  assert.deepEqual(w.fgTotals(), fgBefore, 'planning never converts unpacked into packed stock');
  assert.equal(w.d.src('Packing', O0).filter((x) => x.source_type === 'Unpacked FG')[0].available, 100);
  // a reservation made for ANOTHER order shrinks what is left; the order's own reservation does not
  const pl = w.ok('plan.order.get', { order_id: O1 }, w.view).lines[0];
  w.ok('plan.fg.allocate', { order_id: O1, pad_line_id: pl.pad_line_id, source: 'General', pcs: 60, state: 'Unpacked' });
  assert.equal(w.d.src('Packing', O0).filter((x) => x.source_type === 'Unpacked FG')[0].available, 40);
  assert.equal(w.d.src('Packing', O1).filter((x) => x.source_type === 'Unpacked FG')[0].available, 100, 'O1 sees its own 60 pieces as its own');
  const e1 = w.d.tryPack(O0, fg.source_ref, TUE, 41); assert.ok(E(e1, 'pcs')); assert.match(e1.error.details[0].message, /Only 40 pcs are available/);
  // another source for the same order on the same day is fine; the same source in the same cell is not
  const p2 = w.d.pack(O0, cutS1[0].source_ref, MON, 300); assert.ok(p2);
  assert.ok(E(w.d.tryPack(O0, fg.source_ref, MON, 5), 'order_id') || E(w.d.tryPack(O0, fg.source_ref, MON, 5), 'source_ref'), 'duplicate source in the same cell is refused');
  assert.ok(E(w.d.tryPack(O0, cutS1[0].source_ref, TUE, 1), 'pcs'), 'all 300 planned pieces are taken');
  // edit the quantity: the freed pieces return to the source
  w.ok('plan.alloc.save', { dept: 'Packing', alloc_id: p1, pcs: 350 }); assert.equal(w.d.src('Packing', O0).filter((x) => x.source_type === 'Unpacked FG')[0].available, 90, '500 - 60 reserved for O1 - 350 planned');
  // an upstream change is flagged, not hidden: the cutting plan is cut down to 200 pcs while 300 are planned for packing
  w.ok('plan.alloc.save', { alloc_id: c1, dept: 'Cutting', sizes: [SZ('Back', 1000, 1000, 100, 200, { size_id: 'S1' }), SZ('Side', 500, 500, 100, 400, { size_id: 'S2', target_order_id: '' })] });
  a = w.d.wk('Packing').allocations.filter((x) => x.alloc_id === p2)[0]; assert.equal(a.source_status, 'Source reduced'); assert.match(a.source_note, /200 pcs/);
  w.ok('plan.alloc.cancel', { dept: 'Cutting', alloc_id: c1, reason: 'Machine down' });
  a = w.d.wk('Packing').allocations.filter((x) => x.alloc_id === p2)[0]; assert.equal(a.source_status, 'Source cancelled');
  assert.deepEqual(w.fgTotals(), fgBefore);
});

test('X4 Dispatch: from packed stock or Packing output, partial quantities, packed / unpacked kept apart', () => {
  const w = world(); dept(w); formal(w); const t = w.t, O0 = w.O[0], O1 = w.O[1];
  assert.deepEqual(w.d.src('Dispatch', O0), [], 'nothing packed, nothing to dispatch');
  w.cutReal('2026-11-04', O0, [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 200 }]); w.packReal('2026-11-04', O0, 120); w.at('2026-11-04T21:00:00+05:30');
  const before = w.fgTotals(); assert.equal(before[1], 120, '120 packed pieces are in stock'); assert.equal(before[0], 500 + 80);
  const s = w.d.src('Dispatch', O0), pk = s.filter((x) => x.source_type === 'Packed FG')[0];
  assert.equal(pk.available, 120); assert.equal(pk.confirmed, 120); assert.equal(pk.source_ref.indexOf('FGP:'), 0); assert.equal(s.some((x) => x.source_type === 'Unpacked FG'), false, 'unpacked stock is never a dispatch source');
  assert.equal(w.d.src('Dispatch', O1).filter((x) => x.source_type === 'Packed FG').length, 0, "another customer's packed stock is not offered");
  assert.ok(E(w.d.tryDisp('', pk.source_ref, MON, 10), 'order_id'), 'dispatch is always against a Sales Order');
  assert.ok(E(w.d.tryDisp(O1, pk.source_ref, MON, 10), 'source_ref'));
  const d1 = w.d.disp(O0, pk.source_ref, MON, 70, { vehicle: 'HR55AB1234' }); let v = w.d.wk('Dispatch'), a = v.allocations.filter((x) => x.alloc_id === d1)[0];
  near(a.planned_cbm, 7); assert.equal(a.vehicle, 'HR55AB1234'); assert.equal(a.source_type, 'Packed FG'); assert.equal(a.executed_pcs, 0, 'a plan is not a dispatch');
  assert.equal(w.d.src('Dispatch', O0).filter((x) => x.source_type === 'Packed FG')[0].available, 50, 'partial dispatch: 50 still to plan');
  assert.ok(E(w.d.tryDisp(O0, pk.source_ref, TUE, 51), 'pcs'));
  assert.ok(w.d.disp(O0, pk.source_ref, TUE, 50)); assert.equal(w.d.src('Dispatch', O0).filter((x) => x.source_type === 'Packed FG')[0].available, 0);
  // Packing output as a source: unconfirmed until the packing department reports it
  const fgs = w.d.src('Packing', O0).filter((x) => x.source_type === 'Unpacked FG'); assert.equal(fgs.length, 2, "the customer's own 80 unpacked pieces and the 500 of general stock"); const fg = fgs.filter((x) => x.party_key === '__general')[0], pp = w.d.pack(O0, fg.source_ref, WED, 100);
  const po = w.d.src('Dispatch', O0).filter((x) => x.source_type === 'Packing output')[0]; assert.equal(po.source_ref, 'PCK:' + pp); assert.equal(po.expected, 100); assert.equal(po.confirmed, 0); assert.equal(po.confirmed_basis, 'planned, not yet packed');
  const d3 = w.d.disp(O0, po.source_ref, THU, 60); assert.equal(w.d.src('Dispatch', O0).filter((x) => x.source_type === 'Packing output')[0].available, 40);
  assert.ok(E(w.d.tryDisp(O0, po.source_ref, FRI, 41), 'pcs'), 'no double allocation of one packing plan');
  // the packing plan is cut down below what dispatch relies on: flagged
  w.ok('plan.alloc.save', { dept: 'Packing', alloc_id: pp, pcs: 50 });
  a = w.d.wk('Dispatch').allocations.filter((x) => x.alloc_id === d3)[0]; assert.equal(a.source_status, 'Source reduced');
  // authorised correction lowers the packed stock below what is planned: flagged "Stock short", plans untouched
  const row = t.ok('fg.register', {}, w.view).rows.filter((r) => r.packed_pcs > 0)[0];
  t.ok('fga.save', { request_id: t.rid(), txn_type: 'Stock Correction (\u2212)', stock_id: row.stock_id, bucket: 'Packed', location_id: '__none', pcs: 100, reason: 'Count correction' }, w.admin);
  v = w.d.wk('Dispatch'); a = v.allocations.filter((x) => x.alloc_id === d1)[0]; assert.equal(a.source_status, 'Stock short'); assert.match(a.source_note, /Only 20 packed pcs/);
  assert.equal(w.fgTotals()[1], 20, 'the ledger moved only because of the authorised correction, not because of any plan');
});

test('X5 executed packing is protected; committed quantities do not count pieces the ledger has already lost', () => {
  const w = world(); dept(w); formal(w); const t = w.t, O0 = w.O[0];
  w.cutReal('2026-11-04', O0, [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 300 }]); w.at('2026-11-04T10:00:00+05:30');
  const own = w.d.src('Packing', O0).filter((x) => x.source_type === 'Unpacked FG' && x.party_key !== '__general')[0]; assert.equal(own.available, 300);
  const p = w.d.pack(O0, own.source_ref, MON, 100); w.ok('plan.week.submit', { dept: 'Packing', week_start: WK });
  assert.equal(w.d.src('Packing', O0).filter((x) => x.source_ref === own.source_ref)[0].available, 200);
  w.packReal(MON, O0, 60); w.at('2026-11-10T09:00:00+05:30');
  const a = w.d.wk('Packing').allocations.filter((x) => x.alloc_id === p)[0]; assert.equal(a.executed_pcs, 60); near(a.executed_cbm, 6); near(a.remaining_cbm, 4);
  assert.equal(w.d.src('Packing', O0).filter((x) => x.source_ref === own.source_ref)[0].available, 200, 'ledger 240 left; 40 of the plan is still to come; 240 - 40');
  const e1 = w.call('plan.alloc.save', { dept: 'Packing', alloc_id: p, pcs: 50, reason: 'Trim' }); assert.equal(err(e1).code, 'VALIDATION'); assert.match(JSON.stringify(e1.error.details), /already/);
  assert.equal(err(w.call('plan.alloc.cancel', { dept: 'Packing', alloc_id: p, reason: 'drop' })).code, 'VALIDATION');
  assert.equal(err(w.call('plan.alloc.move', { dept: 'Packing', alloc_id: p, to_date: WED, pcs: 41, reason: 'too many' })).code, 'VALIDATION', 'only the 40 pieces not yet packed can move');
  w.ok('plan.alloc.move', { dept: 'Packing', alloc_id: p, to_date: WED, pcs: 40, reason: 'Finish on Wednesday' });
  const v = w.d.wk('Packing'), src = v.allocations.filter((x) => x.alloc_id === p)[0], dest = v.allocations.filter((x) => x.production_date === WED)[0];
  assert.equal(src.pcs, 60); assert.equal(src.executed_pcs, 60); assert.equal(dest.pcs, 40); assert.equal(dest.executed_pcs, 0); assert.equal(dest.source_ref, own.source_ref);
  w.ok('plan.alloc.save', { dept: 'Packing', alloc_id: dest.alloc_id, pcs: 30, reason: 'Trim' });
});

test('X6 Quick Handover: provisional movement, partial receipt, reconciliation with the formal reports, nothing double-counted', () => {
  const w = world(); dept(w); formal(w); const t = w.t, O0 = w.O[0];
  const r0 = w.add(O0, MON, 'Day', 1, 50), snapTabs = ['Cutting_Entries', 'Cutting_Entry_Sizes', 'Packing_Entries', 'Packing_Entry_Details', 'Dispatch_Entries', 'FG_Adjustments'], tabsBefore = snap(t, snapTabs), fgBefore = w.fgTotals();
  const H = (o) => Object.assign({ client_rid: t.rid(), from_dept: 'Resin', to_dept: 'Cutting', order_id: O0, spec_text: 'Block Dura 1000 × 1000 × 500, flute E', qty: 20, unit: 'CBM', handover_at: '2026-11-04T09:30', issued_by: 'Resin Supervisor', source_alloc_id: r0 }, o || {});
  // validation
  for (const [bad, path] of [[{ to_dept: 'Resin' }, 'to_dept'], [{ qty: 0 }, 'qty'], [{ issued_by: '' }, 'issued_by'], [{ spec_text: '' }, 'spec_text'], [{ handover_at: '2026-12-31T09:00' }, 'handover_at'], [{ order_id: '', stock_ref: '' }, 'stock_ref'], [{ order_id: 'VGS-SO-9999-0001' }, 'order_id'], [{ unit: 'pcs', qty: 2.5 }, 'qty']]) { const r = w.call('plan.ho.save', H(bad)); assert.equal(err(r).code, 'VALIDATION', path); assert.ok(E(r, path), path + ' ' + JSON.stringify(r.error)); }
  const h1 = w.ok('plan.ho.save', H()).handover_id; assert.match(h1, /^HND-2026-\d+/);
  const replay = w.ok('plan.ho.save', H({ client_rid: 'same' })); const again = w.ok('plan.ho.save', H({ client_rid: 'same' })); assert.equal(replay.handover_id, again.handover_id, 'a double click does not create a second handover'); assert.equal(again.replay, true);
  w.ok('plan.ho.cancel', { handover_id: replay.handover_id, reason: 'Entered twice' });
  let l = w.ok('plan.ho.list', {}, w.view), h = l.rows.filter((x) => x.handover_id === h1)[0];
  assert.equal(h.status, 'Issued'); assert.equal(h.physical_status, 'Issued, not yet received'); assert.equal(h.formal_status, 'Report pending'); assert.equal(h.customer_name, 'Alpha Coolers'); assert.equal(l.open_count, 1);
  // receipt: partial, then complete; never more than was issued
  assert.ok(E(w.call('plan.ho.receive', { handover_id: h1, received_qty: 25, received_by: 'Cutting Supervisor' }), 'received_qty'));
  assert.ok(E(w.call('plan.ho.receive', { handover_id: h1, received_qty: 5, received_by: '' }), 'received_by'));
  w.ok('plan.ho.receive', { handover_id: h1, received_qty: 12, received_by: 'Cutting Supervisor', receipt_note: 'One block cracked' });
  h = w.ok('plan.ho.list', {}, w.view).rows.filter((x) => x.handover_id === h1)[0]; assert.equal(h.physical_status, 'Partially received'); near(h.received_qty, 12);
  assert.equal(err(w.call('plan.ho.cancel', { handover_id: h1, reason: 'oops' })).code, 'CONFLICT', 'a handover that has been received (even in part) is not cancelled; hand it back instead');
  // expected vs physically confirmed upstream output
  let cs = w.d.src('Cutting')[0]; near(cs.expected, 50); near(cs.confirmed, 12); assert.equal(cs.confirmed_basis, 'received handover');
  // formal report for the same order arrives later and is SMALLER than what moved: discrepancy shown, nothing overwritten
  w.resin(MON, 'Day', 1, O0, 8); w.at('2026-11-10T20:00:00+05:30');
  l = w.ok('plan.ho.list', {}, w.view); h = l.rows.filter((x) => x.handover_id === h1)[0]; assert.equal(h.formal_status, 'Discrepancy'); near(h.formal_qty, 8); near(h.discrepancy_qty, 12); assert.equal(l.discrepancies.length, 1); near(l.discrepancies[0].handed_over, 20); near(l.discrepancies[0].reported, 8);
  cs = w.d.src('Cutting')[0]; near(cs.confirmed, 12, 'the larger of formal report (8) and received handover (12), never their sum (20)');
  // a second handover that the formal report does cover
  const h2 = w.ok('plan.ho.save', H({ qty: 4, source_alloc_id: r0, handover_at: '2026-11-10T08:00' })).handover_id, rows = w.ok('plan.ho.list', {}, w.view).rows;
  assert.equal(rows.filter((x) => x.handover_id === h2)[0].formal_status, 'Discrepancy', 'the 24 CBM handed over for this order exceed the 8 CBM reported');
  // everything above touched only Material_Handovers (+ revision / audit logs): no other department's records or the ledger moved
  assert.equal(snap(t, snapTabs), tabsBefore, 'Cutting, Packing, Dispatch and stock records are untouched by handovers');
  assert.deepEqual(w.fgTotals(), fgBefore, 'a handover never changes finished goods');
  // formal quantities are not summed with the handover: filters and a stock handover
  const hs = w.ok('plan.ho.save', { client_rid: t.rid(), from_dept: 'Finished Goods', to_dept: 'Dispatch', order_id: '', stock_ref: 'General stock 1000x1000x100', spec_text: 'Back 1000 × 1000 × 100', qty: 40, unit: 'pcs', handover_at: '2026-11-10T10:00', issued_by: 'Store' }).handover_id;
  assert.equal(w.ok('plan.ho.list', { dept: 'Finished Goods' }, w.view).rows.length, 1); assert.equal(w.ok('plan.ho.list', { order_id: O0 }, w.view).rows.filter((x) => x.status !== 'Cancelled').length, 2);
  assert.equal(w.ok('plan.ho.list', { dept: 'Cutting' }, w.view).rows.length, 3, 'filter by either end of the movement (two live handovers and the cancelled duplicate)'); assert.equal(w.ok('plan.ho.list', {}, w.view).rows.filter((x) => x.handover_id === hs)[0].formal_status, 'Stock ledger (no report)');
  assert.equal(err(w.call('plan.ho.cancel', { handover_id: h2, reason: '' })).code, 'VALIDATION'); w.ok('plan.ho.cancel', { handover_id: h2, reason: 'Wrong order' });
  assert.equal(w.ok('plan.ho.list', {}, w.view).rows.filter((x) => x.handover_id === h2)[0].physical_status, 'Cancelled');
  assert.ok(t.sheet('Planning_Revisions').grid.some((r) => r.indexOf('Handover issued') >= 0) && t.sheet('Planning_Revisions').grid.some((r) => r.indexOf('Handover received') >= 0 || r.indexOf('Handover cancelled') >= 0), 'every handover step is on record');
});

test('X7 every department keeps its own plan versions, daily plan, history and deadline; Resin is untouched', () => {
  const w = world(); dept(w); const t = w.t, O0 = w.O[0];
  const r0 = w.add(O0, MON, 'Day', 1, 50), c1 = w.d.cut(r0, TUE, [SZ('Back', 1000, 1000, 100, 100)]);
  assert.equal(w.d.wk('Cutting').status, 'Pending'); assert.equal(w.d.wk('Resin').status, 'Pending');
  assert.equal(err(w.call('plan.week.submit', { dept: 'Packing', week_start: WK })).code, 'VALIDATION', 'nothing planned in Packing yet');
  const s = w.ok('plan.week.submit', { dept: 'Cutting', week_start: WK }); assert.equal(s.version, 1);
  assert.equal(w.d.wk('Cutting').status, 'Submitted'); assert.equal(w.d.wk('Resin').status, 'Pending', "submitting Cutting does not submit Resin");
  w.at('2026-11-07T09:00:00+05:30'); // after the Friday deadline
  assert.equal(err(w.call('plan.alloc.save', { dept: 'Cutting', alloc_id: c1, sizes: [SZ('Back', 1000, 1000, 100, 120, { size_id: 'S1' })] })).code, 'VALIDATION', 'revising a submitted plan needs a reason');
  w.ok('plan.alloc.save', { dept: 'Cutting', alloc_id: c1, sizes: [SZ('Back', 1000, 1000, 100, 120, { size_id: 'S1' })], reason: 'Customer asked for more' });
  const c2 = w.ok('plan.alloc.save', { dept: 'Cutting', source_ref: r0, production_date: WED, shift: 'Night', sizes: [SZ('Back', 1000, 1000, 100, 50)], reason: 'Urgent order', client_rid: 'u2' }).results[0].alloc_id;
  let v = w.d.wk('Cutting'); assert.equal(v.status, 'Revised'); assert.equal(v.version, 3); assert.deepEqual(v.versions.map((x) => x.version), [1, 2, 3]); assert.equal(v.allocations.filter((x) => x.alloc_id === c2)[0].added_in_version, 3);
  const rv = v.revisions.filter((r) => r.alloc_id === c2)[0]; assert.equal(rv.change_type, 'Urgent order added'); assert.equal(rv.reason, 'Urgent order'); assert.equal(rv.modified_by, 'Planner One'); assert.equal(rv.new_shift, 'Night');
  const inc = v.revisions.filter((r) => r.alloc_id === c1 && r.plan_version === 2)[0]; assert.equal(inc.change_type, 'Increased'); assert.equal(inc.reason, 'Customer asked for more'); near(inc.orig_cbm, 10); near(inc.new_cbm, 12);
  assert.equal(w.d.wk('Cutting', WK, w.view, 1).allocations.length, 1, 'V1 is retained'); near(w.d.wk('Cutting', WK, w.view, 1).totals.week, 10);
  assert.equal(w.d.wk('Resin').version, 0, 'the Resin plan has its own versions'); assert.equal(w.d.wk('Resin').revisions.length, 0);
  // daily plan from the latest saved weekly plan; historical version selectable
  let d = w.ok('plan.day.get', { dept: 'Cutting', date: TUE }, w.view); assert.equal(d.rows.length, 1); assert.equal(d.version, 3); assert.equal(d.sign, 'Cutting In-charge'); assert.deepEqual(d.shifts, ['Day', 'Night']); assert.equal(d.dept_title, 'Cutting'); assert.equal(d.rows[0].spec.sizes[0].pieces, 120);
  d = w.ok('plan.day.get', { dept: 'Cutting', date: TUE, version: 1 }, w.view); assert.equal(d.historical, true); assert.equal(d.rows[0].spec.sizes[0].pieces, 100);
  assert.equal(w.ok('plan.day.get', { dept: 'Cutting', date: WED }, w.view).rows[0].shift, 'Night'); assert.equal(w.ok('plan.day.get', { dept: 'Packing', date: TUE }, w.view).exists, false);
  // Packing / Dispatch weekly lists and status lines come per department
  const l = w.ok('plan.week.list', { dept: 'Cutting' }, w.view); assert.equal(l.dept, 'Cutting'); assert.equal(l.weeks.filter((x) => x.week_start === WK)[0].version, 3);
  // order register: packed and unpacked stock compatible with the order, and the remaining production requirement
  const row = w.ok('plan.orders', {}, w.view).rows.filter((r) => r.order_id === O0)[0]; assert.equal(row.unpacked_available_pcs, 500); assert.equal(row.packed_available_pcs, 0); near(row.requirement_cbm, 50); near(row.net_requirement_cbm, 0, 'the 500 compatible unpacked pieces cover the order; only packing is left'); assert.equal(row.planning_status, 'Scheduled');
  // order detail: each pad line with packed / unpacked availability and allocation by state
  const ol = w.ok('plan.order.get', { order_id: O0 }, w.view).lines[0]; assert.equal(ol.available_unpacked_pcs, 500); assert.equal(ol.available_packed_pcs, 0);
  w.ok('plan.fg.allocate', { order_id: O0, pad_line_id: ol.pad_line_id, source: 'General', pcs: 150, state: 'Unpacked' });
  const ol2 = w.ok('plan.order.get', { order_id: O0 }, w.view).lines[0]; assert.equal(ol2.allocated_unpacked_pcs, 150); assert.equal(ol2.allocated_packed_pcs, 0); assert.equal(ol2.available_unpacked_pcs, 350);
  assert.equal(err(w.call('plan.fg.allocate', { order_id: O0, pad_line_id: ol.pad_line_id, source: 'General', pcs: 5, state: 'Packed' })).code, 'VALIDATION', 'there is no packed stock to reserve');
  void c2; void t;
});

/* ---------------------------------------------------------------- upgrade from the first Planning version (sheets created without the newer columns) ---------------------------------------------------------------- */
const V2_ONLY = { Planning_FG_Alloc: ['stock_state'], Weekly_Plans: ['dept'], Weekly_Plan_Allocations: ['dept', 'priority', 'resin_type', 'flute', 'source_type', 'source_ref', 'source_label', 'spec_json', 'pcs', 'waste_cbm', 'vehicle'] };
const PLAN_TABS = ['Planning_Requests', 'Planning_FG_Alloc', 'Weekly_Plans', 'Weekly_Plan_Allocations', 'Planning_Revisions', 'Planning_Plan_Versions'];
/** Rewrites the planning tabs exactly as the first version created them: the newer header columns and their cells are removed, the Material_Handovers tab does not exist. Everything else stays. */
function downgrade(t) {
  Object.keys(V2_ONLY).forEach((tab) => {
    const sh = t.sheet(tab), head = sh.grid[0].map(String), drop = V2_ONLY[tab].map((c) => head.indexOf(c)).filter((i) => i >= 0).sort((a, b) => b - a);
    sh.grid.forEach((row) => drop.forEach((i) => row.splice(i, 1)));
  });
  t.env.ss.deleteSheet(t.sheet('Material_Handovers'));
}
const forget = (t) => [...t.env.state.cache.keys()].filter((k) => k.indexOf('pln.schema.') === 0).forEach((k) => t.env.state.cache.delete(k));   // what a fresh deployment of the new code sees: nothing remembered
const setup = (t) => { t.env.state.enforceLock = false; try { t.sandbox.setupAll(); } finally { t.env.state.enforceLock = true; } };   // the menu command is run by the owner, outside the web app's lock
const hdr = (t, tab) => t.sheet(tab).grid[0].map(String);
const dataOf = (t, tab, cols) => { const sh = t.sheet(tab), h = hdr(t, tab); return sh.grid.slice(1).filter((r) => r.some((x) => x !== '')).map((r) => cols.map((c) => r[h.indexOf(c)])); };

test('X8 an older deployment: missing header columns / tab are added on the right, no data row changes, nothing is renamed, and it does not repeat', () => {
  const w = world(); dept(w); const t = w.t, O0 = w.O[0], O1 = w.O[1];
  const r0 = w.add(O0, MON, 'Day', 1, 20); w.submit();
  const pl = w.ok('plan.order.get', { order_id: O0 }, w.view).lines[0]; w.ok('plan.fg.allocate', { order_id: O1, pad_line_id: w.ok('plan.order.get', { order_id: O1 }, w.view).lines[0].pad_line_id, source: 'General', pcs: 120, state: 'Unpacked' }); void pl; void r0;
  downgrade(t); forget(t);
  const before = {}; PLAN_TABS.forEach((n) => { before[n] = JSON.stringify(t.sheet(n).grid.map((r) => r.slice())); });
  const w0 = hdr(t, 'Planning_FG_Alloc').length; assert.equal(hdr(t, 'Planning_FG_Alloc').indexOf('stock_state'), -1, 'the old layout really lacks the column');
  // the first planning request upgrades the sheets (a read by a Viewer, exactly what the screen does on load)
  const r = t.call('plan.orders', {}, w.view); assert.ok(r.ok, JSON.stringify(r.error));
  assert.equal(hdr(t, 'Planning_FG_Alloc').length, w0 + 1); assert.equal(hdr(t, 'Planning_FG_Alloc')[w0], 'stock_state', 'appended at the right');
  assert.ok(t.sheet('Material_Handovers') && hdr(t, 'Material_Handovers')[0] === 'handover_id', 'the missing handover tab is created');
  PLAN_TABS.forEach((n) => { const old = JSON.parse(before[n]), now = t.sheet(n).grid; old.forEach((row, ri) => row.forEach((v, ci) => assert.equal(now[ri][ci], v, n + ' row ' + (ri + 1) + ' col ' + (ci + 1) + ' is unchanged'))); assert.equal(now.length, old.length, n + ': no row added or removed'); });
  const audits = t.rows('Audit_Log').filter((x) => x.includes('SCHEMA_UPGRADE')); assert.ok(audits.length >= 3, 'the upgrade is audited');
  // every screen's data loads
  ['Resin', 'Cutting', 'Packing', 'Dispatch'].forEach((d) => { const v = t.call('plan.week.get', { dept: d, week_start: WK }, w.view); assert.ok(v.ok, d + ' ' + JSON.stringify(v.error)); });
  assert.ok(t.call('plan.sources', { dept: 'Dispatch' }, w.view).ok); assert.ok(t.call('plan.ho.list', {}, w.view).ok); assert.ok(t.call('plan.order.get', { order_id: O0 }, w.view).ok);
  // the earlier Resin plan is still there and is still a Resin plan
  const v = w.ok('plan.week.get', { dept: 'Resin', week_start: WK }, w.view); assert.equal(v.allocations.length, 1); assert.equal(v.allocations[0].dept, 'Resin'); assert.equal(v.status, 'Submitted');
  // no recurrence: the next requests (new execution) change nothing in the sheets
  const snapAll = () => JSON.stringify(PLAN_TABS.concat(['Material_Handovers']).map((n) => t.sheet(n).grid));
  const s1 = snapAll(); for (let i = 0; i < 3; i++) assert.ok(t.call('plan.week.get', { dept: 'Cutting', week_start: WK }, w.view).ok); assert.equal(snapAll(), s1, 'a healthy sheet is never rewritten');
  // Set up (menu) is safe to run again and leaves the data and the column order alone
  const h1 = hdr(t, 'Planning_FG_Alloc').join('|'); setup(t); assert.equal(hdr(t, 'Planning_FG_Alloc').join('|'), h1); assert.equal(snapAll(), s1);
  // after a cache loss the check repeats and still finds nothing to do
  forget(t); assert.ok(t.call('plan.orders', {}, w.view).ok); assert.equal(snapAll(), s1);
});

test('X9 Set up on an older deployment upgrades the planning tabs by header name and keeps the data', () => {
  const w = world(); dept(w); const t = w.t, O1 = w.O[1];
  w.add(w.O[0], MON, 'Day', 1, 20); w.ok('plan.fg.allocate', { order_id: O1, pad_line_id: w.ok('plan.order.get', { order_id: O1 }, w.view).lines[0].pad_line_id, source: 'General', pcs: 60, state: 'Unpacked' });
  downgrade(t); const rowsBefore = dataOf(t, 'Planning_FG_Alloc', ['fga_id', 'order_id', 'pcs', 'status']), allocBefore = dataOf(t, 'Weekly_Plan_Allocations', ['alloc_id', 'order_id', 'planned_cbm', 'production_date']);
  setup(t);
  assert.ok(hdr(t, 'Planning_FG_Alloc').indexOf('stock_state') >= 0 && hdr(t, 'Weekly_Plans').indexOf('dept') >= 0 && hdr(t, 'Weekly_Plan_Allocations').indexOf('vehicle') >= 0 && !!t.sheet('Material_Handovers'));
  assert.deepEqual(dataOf(t, 'Planning_FG_Alloc', ['fga_id', 'order_id', 'pcs', 'status']), rowsBefore); assert.deepEqual(dataOf(t, 'Weekly_Plan_Allocations', ['alloc_id', 'order_id', 'planned_cbm', 'production_date']), allocBefore);
  assert.ok(t.call('plan.week.get', { dept: 'Packing', week_start: WK }, w.view).ok);
  // new writes after the upgrade land in the right columns, by name
  w.ok('plan.fg.allocate', { order_id: w.O[0], pad_line_id: w.ok('plan.order.get', { order_id: w.O[0] }, w.view).lines[0].pad_line_id, source: 'General', pcs: 5, state: 'Unpacked' });
  const rows = dataOf(t, 'Planning_FG_Alloc', ['order_id', 'pcs', 'stock_state']); assert.deepEqual(rows[rows.length - 1], [w.O[0], 5, 'Unpacked']);
});

test('X10 reservations from before states were recorded: derived only when the ledger proves it, otherwise flagged and held back; reconciliation is checked against the ledger and never moves stock', () => {
  const w = world(); dept(w); formal(w); const t = w.t, O0 = w.O[0], O1 = w.O[1], line = (o) => w.ok('plan.order.get', { order_id: o }, w.view).lines[0].pad_line_id;
  // Alpha Coolers' own pool holds 100 packed + 100 unpacked pcs of 1000x1000x100 (a mixed pool); the General pool holds 500 unpacked and no packed pieces
  w.cutReal('2026-11-03', O0, [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 200 }]); w.packReal('2026-11-03', O0, 100); w.at('2026-11-04T10:00:00+05:30');
  const phys = w.fgTotals(); assert.deepEqual(phys, [600, 100]);
  w.ok('plan.fg.allocate', { order_id: O0, pad_line_id: line(O0), source: 'Party', pcs: 100, state: 'Packed' });
  w.ok('plan.fg.allocate', { order_id: O0, pad_line_id: line(O0), source: 'Party', pcs: 100, state: 'Unpacked' });
  w.ok('plan.fg.allocate', { order_id: O1, pad_line_id: line(O1), source: 'General', pcs: 120, state: 'Unpacked' });
  downgrade(t); forget(t);                                                  // the sheet as the first version left it: reservations without a state
  const recon = w.ok('plan.fg.recon', {}, w.view); assert.equal(recon.rows.length, 3); assert.equal(recon.open, 2, 'the mixed pool cannot be derived'); assert.equal(recon.derived, 1, 'the General pool holds only unpacked stock');
  const byOrder = (o) => recon.rows.filter((r) => r.order_id === o);
  assert.equal(byOrder(O1)[0].suggested_state, 'Unpacked'); assert.match(byOrder(O1)[0].basis, /only unpacked stock/);
  byOrder(O0).forEach((r) => { assert.equal(r.suggested_state, ''); assert.equal(r.status, 'Needs reconciliation'); assert.match(r.basis, /both packed \(100\) and unpacked \(100\)/); });
  assert.deepEqual(w.ok('plan.orders', {}, w.view).fg_recon, { open: 2, derived: 1 });
  // nothing is assumed: the two flagged reservations are neither packed nor unpacked, and the derived one is shown as unpacked
  let l0 = w.ok('plan.order.get', { order_id: O0 }, w.view).lines[0], l1 = w.ok('plan.order.get', { order_id: O1 }, w.view).lines[0];
  assert.equal(l0.allocated_unverified_pcs, 200); assert.equal(l0.allocated_packed_pcs, 0); assert.equal(l0.allocated_unpacked_pcs, 0); assert.equal(l1.allocated_unpacked_pcs, 120); assert.equal(l1.allocated_unverified_pcs, 0);
  // Dispatch offers packed stock only, Packing offers unpacked stock only, and the unresolved 200 pcs are held back from both so nothing can be over-planned
  const dsp = w.d.src('Dispatch').filter((x) => x.source_type === 'Packed FG'), pck = w.d.src('Packing').filter((x) => x.source_type === 'Unpacked FG');
  assert.ok(dsp.length >= 1 && w.d.src('Dispatch').every((x) => x.source_type !== 'Unpacked FG'), 'Dispatch never offers unpacked stock'); assert.ok(w.d.src('Packing').every((x) => x.source_type !== 'Packed FG'), 'Packing never offers packed stock');
  const alphaP = dsp.filter((x) => /Alpha/.test(x.customer_name))[0], alphaU = pck.filter((x) => /Alpha/.test(x.customer_name))[0]; assert.equal(alphaP.available, 0); assert.equal(alphaU.available, 0);
  const genU = pck.filter((x) => x.party_key === '__general')[0]; assert.equal(genU.available, 500 - 120, 'the derived General reservation reduces unpacked availability');
  // reconciliation is validated against the ledger and needs a reason; roles
  const idB = byOrder(O0).filter((r) => r.pcs === 100)[0].fga_id, idA = byOrder(O0).filter((r) => r.pcs === 100)[1].fga_id;
  assert.ok(E(w.call('plan.fg.reconcile', { fga_id: idB, state: 'Packed' }), 'reason'));
  assert.equal(err(w.call('plan.fg.reconcile', { fga_id: idB, state: 'Packed', reason: 'x' }, w.view)).code, 'FORBIDDEN');
  assert.ok(E(w.call('plan.fg.reconcile', { fga_id: idB, state: 'Sideways', reason: 'count' }), 'state'));
  assert.equal(w.ok('plan.fg.reconcile', { fga_id: idB, state: 'Packed', reason: 'Counted 100 packed cartons at the FG store' }).reconciled, 1);
  const refused = w.call('plan.fg.reconcile', { fga_id: idA, state: 'Packed', reason: 'Counted' }); assert.equal(err(refused).code, 'VALIDATION'); assert.match(refused.error.details[0].message, /only 0 packed pcs free/);
  assert.equal(err(w.call('plan.fg.reconcile', { fga_id: idB, state: 'Unpacked', reason: 'again' })).code, 'CONFLICT', 'a recorded state is not changed through this action');
  assert.equal(w.ok('plan.fg.reconcile', { fga_id: idA, state: 'Unpacked', reason: 'Remaining 100 pcs are loose pads' }).reconciled, 1);
  assert.equal(w.ok('plan.fg.reconcile', { confirm_derived: true }).reconciled, 1, 'the ledger-derived General reservation is saved on confirmation');
  const after = w.ok('plan.fg.recon', {}, w.view); assert.equal(after.rows.length, 0); assert.deepEqual(w.ok('plan.orders', {}, w.view).fg_recon, { open: 0, derived: 0 });
  l0 = w.ok('plan.order.get', { order_id: O0 }, w.view).lines[0]; assert.equal(l0.allocated_packed_pcs, 100); assert.equal(l0.allocated_unpacked_pcs, 100); assert.equal(l0.allocated_unverified_pcs, 0);
  assert.deepEqual(dataOf(t, 'Planning_FG_Alloc', ['order_id', 'pcs', 'stock_state', 'status']).sort().map((r) => r.join('/')), [O0 + '/100/Packed/Active', O0 + '/100/Unpacked/Active', O1 + '/120/Unpacked/Active'].sort());
  assert.deepEqual(w.fgTotals(), phys, 'reconciling a reservation never moves physical stock');
  assert.ok(t.rows('Planning_Revisions').filter((r) => r.includes('FG state verified')).length === 3); assert.ok(t.rows('Audit_Log').filter((r) => r.includes('PLAN_FG_STATE')).length === 3);
  // after the upgrade the four plan screens and the register keep loading
  ['Resin', 'Cutting', 'Packing', 'Dispatch'].forEach((d) => assert.ok(t.call('plan.week.get', { dept: d, week_start: WK }, w.view).ok));
});

test('X11 orders.fulfilment: Sales sees real linked progress per order, read-only, derived from the same figures Planning shows', () => {
  const w = world(); dept(w); formal(w); const t = w.t, O0 = w.O[0], O1 = w.O[1];
  const f0 = (tok, id) => t.ok('orders.fulfilment', id ? { order_id: id } : {}, tok).orders;
  let all = f0(w.sales); assert.equal(Object.keys(all).length, 10, 'every order is reported');
  assert.equal(all[O0].cut_pcs, 0); assert.equal(all[O0].packed_pcs, 0); assert.equal(all[O0].dispatched_pcs, 0); assert.equal(all[O0].planned, false);
  assert.equal(all[O0].ordered_pcs, 500); assert.equal(all[O0].remaining_pcs, 500);
  w.cutReal('2026-11-04', O0, [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 200 }]); w.packReal('2026-11-04', O0, 120);
  all = f0(w.sales); const a = all[O0], pl = t.ok('plan.order.get', { order_id: O0 }, w.view);
  assert.equal(a.cut_pcs, 200); assert.equal(a.packed_pcs, 120); assert.equal(a.dispatched_pcs, 0); assert.equal(a.remaining_pcs, 500);
  assert.equal(a.dept.length, 4); assert.deepEqual(a.dept.map((d) => d.dept), ['Block Production', 'Cutting', 'Packing', 'Dispatch']);
  assert.equal(a.dept.filter((d) => d.dept === 'Packing')[0].done, 120);
  assert.equal(all[O1].cut_pcs, 0, 'another order is untouched');
  assert.deepEqual(f0(w.view, O0), { [O0]: a }, 'a single-order query returns the same record, and Viewer may read it');
  assert.equal(Object.keys(f0(w.sales, 'VGS-SO-2099-9999')).length, 0, 'unknown order → nothing, no error');
  assert.ok(pl.ok !== false);
  const before = JSON.stringify(['Sales_Orders', 'Planning_Revisions', 'Audit_Log'].map((n) => t.sheet(n).grid)); f0(w.sales); assert.equal(JSON.stringify(['Sales_Orders', 'Planning_Revisions', 'Audit_Log'].map((n) => t.sheet(n).grid)), before, 'reading changes nothing');
  assert.equal(t.call('orders.fulfilment', {}, 'bad-token').ok, false);
});

test('X12 decision: which departments an order can be planned for right now, from exact-specification stock and confirmed output', () => {
  const w = world(); dept(w); formal(w); const t = w.t, [O0, O1, O2] = w.O;
  const dec = (o) => w.ok('plan.order.get', { order_id: o }, w.view).decision, act = (d, dp) => d.actions.filter((a) => a.dept === dp)[0];
  const shown = (d) => d.actions.filter((a) => a.show).map((a) => a.dept);
  // 1 zero stock: 1000x1000x125 has no stock at all -> only Block Production, for everything
  let d = dec(O2); assert.deepEqual(shown(d), ['Block Production']); assert.equal(act(d, 'Block Production').eligible_pcs, 280); assert.equal(d.summary.packed_stock_pcs + d.summary.unpacked_stock_pcs, 0); assert.equal(d.summary.production_pcs, 280); near(d.summary.production_cbm, 35);
  // 2 unpacked stock: O0 (500 pcs) is fully covered by the 500 unpacked general pieces -> Packing only, nothing to produce
  d = dec(O0); assert.deepEqual(shown(d), ['Packing']); assert.equal(act(d, 'Packing').eligible_pcs, 500); assert.equal(d.summary.production_pcs, 0); assert.equal(d.summary.unpacked_stock_pcs, 500);
  // exact specification: a 500x1000x100 order does not see the 1000x1000x100 stock
  d = dec(w.O[8]); assert.deepEqual(shown(d), ['Block Production']); assert.equal(d.summary.unpacked_stock_pcs, 0);
  // 3 partial stock: O1 (400 pcs, same spec) reserves 400 of the shared pool; O0 now sees only 100 -> Packing 100 + Block 400
  const l1 = w.ok('plan.order.get', { order_id: O1 }, w.view).lines[0]; w.ok('plan.fg.allocate', { order_id: O1, pad_line_id: l1.pad_line_id, source: 'General', pcs: 400, state: 'Unpacked' });
  d = dec(O0); assert.deepEqual(shown(d), ['Block Production', 'Packing']); assert.equal(act(d, 'Packing').eligible_pcs, 100); assert.equal(act(d, 'Block Production').eligible_pcs, 400); assert.equal(d.summary.allocated_pcs, 0);
  d = dec(O1); assert.equal(act(d, 'Packing').eligible_pcs, 400, 'the reserved pieces are O1’s own'); assert.equal(act(d, 'Block Production').show, false); assert.equal(d.summary.allocated_unpacked_pcs, 400);
  // no double allocation: the pieces O1 holds are not offered to O0 again
  assert.equal(dec(O0).summary.unpacked_stock_pcs, 100);
  // 4 packed stock: 120 packed pieces for this customer -> Dispatch for 120
  w.cutReal('2026-11-04', O0, [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 200 }]); w.packReal('2026-11-04', O0, 120); w.at('2026-11-05T09:00:00+05:30');
  d = dec(O0); assert.ok(shown(d).indexOf('Dispatch') >= 0, 'Dispatch appears once packed stock exists'); assert.equal(act(d, 'Dispatch').eligible_pcs, 120); assert.equal(d.summary.packed_stock_pcs, 120);
  // 5 eligible cutting output: O2 produced half of its blocks -> Cutting for half; once 100 pcs are cut they become packable
  w.resin('2026-11-05', 'Day', 1, O2, 17.5); w.at('2026-11-06T09:00:00+05:30');
  d = dec(O2); assert.equal(act(d, 'Cutting').eligible_pcs, 140); assert.equal(act(d, 'Packing').show, false);
  w.cutReal('2026-11-06', O2, [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 125, pieces: 100 }]); w.at('2026-11-07T09:00:00+05:30');
  d = dec(O2); assert.equal(act(d, 'Cutting').eligible_pcs, 40); assert.equal(act(d, 'Packing').eligible_pcs, 100); assert.equal(act(d, 'Dispatch').show, false);
  // 6 revised planning: a request keeps its action visible and linked; revising it does not change the eligible quantity
  const rq = w.ok('plan.req.save', { order_id: O2, dept: 'Block Production', lines: [{ pad_line_id: w.ok('plan.order.get', { order_id: O2 }, w.view).lines[0].pad_line_id, pcs: 280 }], priority: 'Normal', required_date: '2026-11-20', instructions: '', client_rid: t.rid() });
  d = dec(O2); assert.ok(act(d, 'Block Production').request_id); const rid = act(d, 'Block Production').request_id;
  const cur = w.ok('plan.req.list', { active: true }, w.view).groups['Block Production'].filter((x) => x.request_id === rid)[0];
  w.ok('plan.req.save', { request_id: rid, order_id: O2, dept: 'Block Production', lines: [{ pad_line_id: cur.lines[0].pad_line_id, pcs: 200 }], priority: 'High', required_date: '2026-11-18', instructions: '', reason: 'Customer moved the date', expected_version: cur.version });
  d = dec(O2); assert.equal(act(d, 'Block Production').request_id, rid); void rq;
  // viewing never changes data
  const s0 = snap(t, SNAP_TABS); dec(O0); dec(O1); dec(O2); assert.equal(snap(t, SNAP_TABS), s0);
  // cancelled orders offer nothing
  const g = t.ok('orders.get', { order_id: w.O[9] }, w.admin).order; t.ok('orders.cancel', { order_id: w.O[9], expected_version: g.version, reason: 'Customer cancelled' }, w.admin);
  assert.deepEqual(shown(dec(w.O[9])), []);
});
