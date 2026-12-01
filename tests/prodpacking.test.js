/* Backend verification for the Packing Department (backend/ProdPacking.gs).  node --test tests/prodpacking.test.js  (and FILE_ORDER=reverse) */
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

test('P1 installs additively; tables; roles; meta', () => {
  const w = world(), t = w.t, names = t.env.ss.getSheets().map((s) => s.name);
  ['Packing_Entries', 'Packing_Entry_Details', 'Packing_Source_Allocations', 'Outbox_Configuration_Master', 'Packing_Dispatch_Lines', 'Packing_Status_Log'].forEach((n) => assert.ok(names.includes(n), n));
  assert.deepEqual(t.sheet('Packing_Entry_Details').grid[0].slice(0, 2), ['packing_detail_id', 'packing_entry_id']);
  for (const tok of [w.view, w.stores, w.plan, w.admin]) { assert.ok(t.ok('pack.report', {}, tok)); assert.ok(t.ok('pack.meta', {}, tok)); }
  assert.equal(err(t.call('pack.report', {}, w.sales)).code, 'FORBIDDEN');
  assert.equal(err(t.call('pack.sources', { type: 'Sales Order' }, w.view)).code, 'FORBIDDEN', 'Viewer cannot start an entry');
  assert.equal(err(w.save({ source_type: 'Daily Production', source_id: 'x' }, [], {}, w.view)).code, 'FORBIDDEN');
  assert.equal(err(t.call('pack.config.save', {}, w.stores)).code, 'FORBIDDEN', 'outbox master is Admin / Planning');
  const m = t.ok('pack.meta', {}, w.stores); assert.deepEqual(m.sources, ['Daily Production', 'Sales Order']); assert.equal(m.status, 'Packed'); assert.deepEqual(m.configs, []);
});

test('P2 pack by Daily Production ID: specs, availability, outbox maths, rows saved, stock reduced', () => {
  const w = world(), t = w.t, CE = w.cut({ flute: 'EB' }, [w.Z('Back', 1200, 600, 50, 100), w.Z('Side', 500, 500, 20, 60)]);
  const list = t.ok('pack.sources', { type: 'Daily Production' }, w.stores); const it = list.items.filter((x) => x.id === CE)[0];
  assert.ok(it); assert.equal(it.available_pcs, 160); assert.equal(it.sizes, 2); assert.equal(it.order_id, '');
  const s = w.src('Daily Production', CE); assert.equal(s.source.order_id, ''); assert.equal(s.source.party_name, ''); assert.equal(s.source.status, 'Cutting recorded'); assert.equal(s.lines.length, 2);
  const b = s.lines[0]; assert.deepEqual([b.component, b.length_mm, b.width_mm, b.thickness_mm, b.flute, b.cut_pcs, b.available_pcs, b.gsm, b.resin], ['Back', 1200, 600, 50, 'EB', 100, 100, '', '']);
  const id = w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(b, 40, { length_mm: 600, width_mm: 400, height_mm: 300, pads_per_outbox: 12 })]);
  assert.match(id, /^PAK-\d{4}-\d{4}$/);
  const g = t.ok('pack.get', { entry_id: id }, w.view), d = g.details[0];
  assert.equal(g.entry.status, 'Packed'); assert.equal(g.entry.source_type, 'Daily Production'); assert.equal(g.entry.source_id, CE); assert.equal(g.entry.order_id, ''); assert.equal(g.entry.total_pcs, 40);
  assert.equal(d.packed_pcs, 40); assert.equal(d.available_pcs, 100); near(d.pad_cbm, 1200 * 600 * 50 * 40 / 1e9, 'pad cbm'); assert.deepEqual([d.full_outboxes, d.partial_pads, d.total_outboxes], [3, 4, 4]); near(d.outbox_cbm, 600 * 400 * 300 * 4 / 1e9, 'outbox cbm');
  assert.equal(d.source_line_id, b.source_line_id); assert.equal(d.cutting_entry_id, CE); assert.equal(d.flute, 'EB');
  near(g.entry.total_pad_cbm, d.pad_cbm); assert.equal(g.entry.total_outboxes, 4); near(g.entry.total_outbox_cbm, d.outbox_cbm);
  assert.equal(rows(t, 'Packing_Entries'), 1); assert.equal(rows(t, 'Packing_Entry_Details'), 1); assert.equal(rows(t, 'Packing_Source_Allocations'), 1);
  const s2 = w.src('Daily Production', CE); assert.equal(s2.lines[0].available_pcs, 60); assert.equal(s2.lines[0].packed_before, 40); assert.equal(s2.lines[1].available_pcs, 60);
  assert.equal(t.ok('pack.sources', { type: 'Daily Production' }, w.stores).items.filter((x) => x.id === CE)[0].available_pcs, 120);
});

test('P3 partial and repeated packing; overpacking refused; stale second save refused', () => {
  const w = world(), t = w.t, CE = w.cut({}, [w.Z('Back', 1200, 600, 50, 100)]), L = () => w.src('Daily Production', CE).lines[0];
  w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(L(), 30)]); w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(L(), 30)]);
  assert.equal(L().available_pcs, 40); assert.equal(rows(t, 'Packing_Entries'), 2);
  const stale = L(); w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(stale, 30)]);
  const r = w.save({ source_type: 'Daily Production', source_id: CE }, [w.ln(stale, 30)]);            // a second screen still showing 40 available
  assert.equal(err(r).code, 'VALIDATION'); assert.match(paths(r), /lines\[0\]\.packed_pcs.*only 10 pcs are available/);
  assert.equal(err(w.save({ source_type: 'Daily Production', source_id: CE }, [w.ln(stale, 11)])).code, 'VALIDATION');
  w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(stale, 10)]); assert.equal(w.src('Daily Production', CE).lines.length, 0);
  assert.equal(t.ok('pack.sources', { type: 'Daily Production' }, w.stores).items.filter((x) => x.id === CE).length, 0, 'a fully packed entry is no longer offered');
  assert.equal(rows(t, 'Packing_Entries'), 4);
  const full = t.call('pack.source', { type: 'Daily Production', id: CE }, w.stores); assert.ok(full.ok); assert.equal(full.data.lines.length, 0);
});

test('P4 pack by Sales Order: order specs, resin, party, availability from cut pieces only, FIFO allocation, one pool with Production ID', () => {
  const w = world(), t = w.t;
  const noCut = w.src('Sales Order', w.O1); assert.equal(noCut.source.party_name, 'Alpha Coolers'); assert.equal(noCut.lines.length, 2);
  assert.deepEqual([noCut.lines[0].ordered_pcs, noCut.lines[0].available_pcs, noCut.lines[0].resin, noCut.lines[0].model_name], [100, 0, 'Dura', 'VGS-7200']);
  assert.match(paths(w.save({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(noCut.lines[0], 5)])), /only 0 pcs are available/, 'ordered quantity is never treated as stock');
  const A = w.cut({ purpose: 'Sales Order', order_id: w.O1, cutting_date: day(-5), flute: 'E' }, [w.Z('Back', 750, 500, 100, 60), w.Z('Side', 500, 400, 100, 40)]);
  const B = w.cut({ purpose: 'Sales Order', order_id: w.O1, cutting_date: day(-2), flute: 'B' }, [w.Z('Back', 750, 500, 100, 30)]);
  w.cut({ purpose: 'Sales Order', order_id: w.O2, cutting_date: day(-2) }, [w.Z('Back', 750, 500, 100, 500)]);           // another order's pieces never count for O1
  w.cut({ purpose: 'Stock', cutting_date: day(-2) }, [w.Z('Back', 750, 500, 100, 500)]);                                  // nor do stock pieces
  const s = w.src('Sales Order', w.O1), back = s.lines[0], side = s.lines[1];
  assert.deepEqual([back.available_pcs, back.cut_pcs, back.flute], [90, 90, 'E / B']); assert.equal(side.available_pcs, 40);
  const id = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(back, 70)]);
  const g = t.ok('pack.get', { entry_id: id }, w.view); assert.equal(g.entry.order_id, w.O1); assert.equal(g.entry.party_name, 'Alpha Coolers'); assert.equal(g.details[0].resin, 'Dura'); assert.equal(g.details[0].source_line_id, back.source_line_id);
  const al = t.sheet('Packing_Source_Allocations').grid.slice(1).map((r) => [r[3], r[4]]); const rowsA = t.sheet('Cutting_Entry_Sizes').grid.slice(1);
  const idOf = (ce, comp) => rowsA.filter((r) => r[1] === ce && r[4] === comp)[0][0];
  assert.deepEqual(al, [[idOf(A, 'Back'), 60], [idOf(B, 'Back'), 10]], 'oldest cut pieces first');
  const afterSo = w.src('Sales Order', w.O1); assert.equal(afterSo.lines[0].available_pcs, 20); assert.equal(afterSo.lines[0].packed_before, 70);
  const prod = w.src('Daily Production', B); assert.equal(prod.lines[0].available_pcs, 20, 'the Production ID view sees the same deduction');
  assert.equal(w.src('Daily Production', A).lines.length, 1, 'only the Side row of A has pieces left'); assert.equal(w.src('Daily Production', A).lines[0].component, 'Side');
  w.mkp({ source_type: 'Daily Production', source_id: B }, [w.ln(prod.lines[0], 20)]);
  assert.equal(w.src('Sales Order', w.O1).lines[0].available_pcs, 0, 'packing the same pads by Production ID leaves nothing to pack by Sales Order');
  assert.match(paths(w.save({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(afterSo.lines[0], 1)])), /only 0 pcs/);
  assert.match(paths(w.save({ source_type: 'Sales Order', source_id: w.O3 }, [])), /source_id.*cancelled/i);
  assert.match(paths(w.save({ source_type: 'Sales Order', source_id: 'VGS-SO-2026-9999' }, [])), /not found in the Sales module/);
  assert.equal(w.src('Daily Production', B, '', w.plan).source.order_id, w.O1); assert.equal(w.src('Daily Production', B).source.party_name, 'Alpha Coolers');
});

test('P4b the ordered quantity caps Sales Order packing even when more has been cut', () => {
  const w = world(), t = w.t; w.cut({ purpose: 'Sales Order', order_id: w.O2, cutting_date: day(-4) }, [w.Z('Back', 750, 500, 100, 50)]);
  const l = w.src('Sales Order', w.O2).lines[0]; assert.deepEqual([l.ordered_pcs, l.cut_pcs, l.available_pcs], [20, 50, 20]);
  assert.match(paths(w.save({ source_type: 'Sales Order', source_id: w.O2 }, [w.ln(l, 21)])), /only 20 pcs/);
  w.mkp({ source_type: 'Sales Order', source_id: w.O2 }, [w.ln(l, 15)]); const l2 = w.src('Sales Order', w.O2).lines[0]; assert.deepEqual([l2.available_pcs, l2.packed_before], [5, 15]);
  assert.ok(t);
});

test('P5 outbox arithmetic per pad size: full, partial, total, CBM; zero stays zero; sizes are never mixed', () => {
  const w = world(), t = w.t, CE = w.cut({}, [w.Z('Back', 1000, 500, 50, 5000), w.Z('Side', 400, 300, 40, 1000), w.Z('Other', 200, 100, 20, 1000)]), s = w.src('Daily Production', CE);
  const cases = [[24, 12, 2, 0, 2], [25, 12, 2, 1, 3], [1, 12, 0, 1, 1], [11, 12, 0, 11, 1], [12, 12, 1, 0, 1], [7, 1, 7, 0, 7], [999, 50, 19, 49, 20]];
  cases.forEach((c, i) => {
    const id = w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(s.lines[0], c[0], { pads_per_outbox: c[1], length_mm: 550, width_mm: 450, height_mm: 250 })]), d = t.ok('pack.get', { entry_id: id }, w.view).details[0];
    assert.deepEqual([d.full_outboxes, d.partial_pads, d.total_outboxes], [c[2], c[3], c[4]], 'case ' + i); near(d.outbox_cbm, 550 * 450 * 250 * c[4] / 1e9, 'case ' + i);
    if (i === 0) assert.equal(c[2] * c[1] + c[3], c[0]);
  });
  const id = w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(s.lines[0], 30, { pads_per_outbox: 12, length_mm: 600, width_mm: 400, height_mm: 300 }), w.ln(s.lines[1], 30, { pads_per_outbox: 20, length_mm: 500, width_mm: 300, height_mm: 200 }), w.ln(s.lines[2], 5, { pads_per_outbox: 100, length_mm: 300, width_mm: 200, height_mm: 100 })]);
  const g = t.ok('pack.get', { entry_id: id }, w.view); assert.deepEqual(g.details.map((d) => d.total_outboxes), [3, 2, 1], 'each size has its own outboxes');
  assert.equal(g.entry.total_outboxes, 6); assert.equal(g.entry.total_pcs, 65);
  near(g.entry.total_outbox_cbm, (600 * 400 * 300 * 3 + 500 * 300 * 200 * 2 + 300 * 200 * 100 * 1) / 1e9, 'sum of unrounded'); near(g.entry.total_pad_cbm, (1000 * 500 * 50 * 30 + 400 * 300 * 40 * 30 + 200 * 100 * 20 * 5) / 1e9);
  assert.equal(PK_outbox(t, 0, 12), 0);
});
function PK_outbox(t, pcs, per) { return t.VGS.PAK.outbox(pcs, per, 600, 400, 300).total; }

test('P6 validation: every rule, all problems together, nothing half-saved', () => {
  const w = world(), t = w.t, CE = w.cut({}, [w.Z('Back', 1200, 600, 50, 100), w.Z('Side', 500, 500, 20, 50)]), s = w.src('Daily Production', CE), a = s.lines[0], b = s.lines[1];
  const E = rows(t, 'Packing_Entries'), D = rows(t, 'Packing_Entry_Details'), A = rows(t, 'Packing_Source_Allocations'), hd = { source_type: 'Daily Production', source_id: CE };
  const bad = (h, lines, re) => { const r = w.save(Object.assign({}, hd, h), lines); assert.equal(err(r).code, 'VALIDATION'); assert.match(paths(r), re); };
  bad({ packing_date: '' }, [w.ln(a, 1)], /packing_date.*Enter the packing date/); bad({ packing_date: day(1) }, [w.ln(a, 1)], /packing_date.*future/);
  bad({ source_type: '' }, [], /source_type/); bad({ source_id: '' }, [], /source_id.*Select the Daily Production ID/); bad({ source_id: 'CUT-2026-9999' }, [], /source_id.*not found/);
  bad({}, [], /lines.*at least one pad size/); bad({}, [{ source_line_id: a.source_line_id, packed_pcs: '', outbox: w.OB() }], /lines.*at least one/); bad({}, [{ source_line_id: a.source_line_id, packed_pcs: 0, outbox: w.OB() }], /lines.*at least one/);
  for (const v of [-5, 1.5, 'x', 101]) { const r = w.save(hd, [w.ln(a, v)]); assert.equal(err(r).code, 'VALIDATION'); assert.match(paths(r), /lines\[0\]\.packed_pcs/); }
  bad({}, [{ source_line_id: 'nope', packed_pcs: 5, outbox: w.OB() }], /does not belong to this source/);
  bad({}, [w.ln(a, 60), w.ln(a, 60)], /lines\[1\]\.packed_pcs.*only 40 pcs are left after your other outbox groups/);   // groups of one size share the same available pieces
  for (const k of ['length_mm', 'width_mm', 'height_mm']) for (const v of [0, -3, '', 'abc']) bad({}, [w.ln(a, 5, { [k]: v })], new RegExp('lines\\[0\\]\\.outbox\\.' + k));
  for (const v of [0, -1, 2.5, '', 'x']) bad({}, [w.ln(a, 5, { pads_per_outbox: v })], /outbox\.pads_per_outbox.*whole number/);
  bad({}, [w.ln(a, 5, { config_id: 'OBX-9999' })], /outbox\.config_id.*no longer exists/);
  const r = w.save(hd, [w.ln(a, 500, { length_mm: 0 }), w.ln(b, 5), w.ln(b, 3)]); const p = paths(r);
  assert.ok(/lines\[0\]\.packed_pcs/.test(p), p);
  assert.equal(rows(t, 'Packing_Entries'), E); assert.equal(rows(t, 'Packing_Entry_Details'), D); assert.equal(rows(t, 'Packing_Source_Allocations'), A);
  const ok = w.mkp(hd, [w.ln(a, 5), w.ln(b, 0)]); assert.equal(t.ok('pack.get', { entry_id: ok }, w.view).details.length, 1, 'a size with nothing packed is not part of the entry');
});

test('P7 repeated Save with the same request id changes nothing; a new id packs again', () => {
  const w = world(), t = w.t, CE = w.cut({}, [w.Z('Back', 1200, 600, 50, 100)]), l = w.src('Daily Production', CE).lines[0], rid = t.rid(), hd = { source_type: 'Daily Production', source_id: CE };
  const a = w.save(hd, [w.ln(l, 40)], { rid }), b = w.save(hd, [w.ln(l, 40)], { rid }), c = w.save(hd, [w.ln(l, 40)], { rid });
  assert.ok(a.ok && b.ok && c.ok); assert.equal(a.data.entry_id, c.data.entry_id); assert.equal(b.data.replay, true);
  assert.equal(rows(t, 'Packing_Entries'), 1); assert.equal(rows(t, 'Packing_Source_Allocations'), 1); assert.equal(w.src('Daily Production', CE).lines[0].available_pcs, 60, 'deducted once');
});

test('P8 editing: same entry, own pieces released, no double deduction, ids stable, audit, conflicts', () => {
  const w = world(), t = w.t, CE = w.cut({}, [w.Z('Back', 1200, 600, 50, 100), w.Z('Side', 500, 500, 20, 60)]), s = w.src('Daily Production', CE), hd = { source_type: 'Daily Production', source_id: CE };
  const id = w.mkp(hd, [w.ln(s.lines[0], 60), w.ln(s.lines[1], 20)]), g1 = t.ok('pack.get', { entry_id: id }, w.view), ids = g1.details.map((d) => d.packing_detail_id), created = g1.entry.created_at;
  const es = w.src('Daily Production', CE, id); assert.equal(es.lines[0].available_pcs, 100, 'while editing, its own 60 are available to it again'); assert.equal(es.lines[0].packed_before, 0); assert.equal(es.lines[1].available_pcs, 60);
  assert.equal(w.src('Daily Production', CE).lines[0].available_pcs, 40, 'other users still see 40');
  assert.match(paths(w.save({}, [w.ln(es.lines[0], 101)], { entry_id: id, expected_version: 1 })), /only 100 pcs/);
  const r = t.ok('pack.save', { request_id: t.rid(), entry_id: id, expected_version: 1, header: { packing_date: day(-2), remarks: 'corrected' }, lines: [w.ln(es.lines[0], 90, { pads_per_outbox: 10 }), w.ln(es.lines[1], 0)] }, w.plan);
  assert.equal(r.entry_id, id); assert.equal(r.version, 2); assert.equal(rows(t, 'Packing_Entries'), 1);
  const g2 = t.ok('pack.get', { entry_id: id }, w.view); assert.equal(g2.details.length, 1); assert.equal(g2.details[0].packing_detail_id, ids[0]); assert.equal(g2.details[0].packed_pcs, 90); assert.deepEqual([g2.details[0].full_outboxes, g2.details[0].partial_pads, g2.details[0].total_outboxes], [9, 0, 9]);
  assert.equal(rows(t, 'Packing_Source_Allocations'), 1); assert.equal(t.sheet('Packing_Source_Allocations').grid[1][4], 90, 'allocation replaced, not added to');
  assert.equal(w.src('Daily Production', CE).lines[0].available_pcs, 10); assert.equal(w.src('Daily Production', CE).lines[1].available_pcs, 60, 'the removed line released its pieces');
  const e = g2.entry; assert.equal(e.total_pcs, 90); assert.equal(e.packing_date, day(-2)); assert.equal(e.remarks, 'corrected'); assert.equal(e.created_by, 'Store Keeper'); assert.equal(e.created_at, created); assert.equal(e.updated_by, 'Planner One'); assert.equal(e.version, 2); assert.equal(e.source_id, CE);
  const up = g2.history.filter((x) => x.action === 'PAK_UPDATE'); assert.ok(g2.history.some((x) => x.action === 'PAK_CREATE')); assert.ok(up.some((x) => x.field === 'Packing date' && x.new_value === day(-2))); assert.ok(up.some((x) => /^Packed lines \(2 → 1\)/.test(x.field)));
  assert.equal(err(w.save({}, [w.ln(es.lines[0], 5)], { entry_id: id, expected_version: 1 })).code, 'CONFLICT'); assert.equal(err(w.save({}, [w.ln(es.lines[0], 5)], { entry_id: 'PAK-2026-9999', expected_version: 1 })).code, 'NOT_FOUND');
  const other = w.mkp({ source_type: 'Sales Order', source_id: w.O2 }.source_id ? hd : hd, [w.ln(w.src('Daily Production', CE).lines[0], 10)]); assert.ok(other);
  t.ok('pack.save', { request_id: t.rid(), entry_id: id, expected_version: 2, header: { packing_date: day(-2), source_type: 'Sales Order', source_id: w.O1 }, lines: [w.ln(w.src('Daily Production', CE, id).lines[0], 5)] }, w.stores);
  assert.equal(t.ok('pack.get', { entry_id: id }, w.view).entry.source_id, CE, 'the source of a saved entry cannot be switched by an edit');
});

test('P9 dashboard report: periods, KPIs, distribution by source, filters', () => {
  const w = world(), t = w.t, CE = w.cut({}, [w.Z('Back', 1200, 600, 50, 500)]), SO = w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100)]);
  const p = w.src('Daily Production', CE).lines[0], q = w.src('Sales Order', w.O1).lines[0];
  const e1 = w.mkp({ source_type: 'Daily Production', source_id: CE, packing_date: day(0) }, [w.ln(p, 100, { pads_per_outbox: 10 })]);
  const e2 = w.mkp({ source_type: 'Daily Production', source_id: CE, packing_date: day(-3) }, [w.ln(p, 50, { pads_per_outbox: 20 })]);
  const e3 = w.mkp({ source_type: 'Sales Order', source_id: w.O1, packing_date: day(-1) }, [w.ln(q, 30, { pads_per_outbox: 7 })]);
  const e4 = w.mkp({ source_type: 'Daily Production', source_id: CE, packing_date: day(-40) }, [w.ln(p, 20, { pads_per_outbox: 10 })]);
  const all = w.report({ mode: 'all' }); assert.equal(all.kpi.entries, 4); assert.equal(all.kpi.pads, 200); assert.equal(all.kpi.outboxes, 10 + 3 + 5 + 2);
  near(all.kpi.pad_cbm, (1200 * 600 * 50 * 170 + 750 * 500 * 100 * 30) / 1e9, 'pad cbm'); near(all.kpi.outbox_cbm, 600 * 400 * 300 * 20 / 1e9);
  assert.deepEqual(all.distribution, { production: { pcs: 170, entries: 3 }, sales: { pcs: 30, entries: 1 } });
  assert.equal(w.report({ mode: 'today' }).kpi.pads, 100); assert.equal(w.report({ mode: 'last7' }).kpi.entries, 3); assert.equal(w.report({ mode: 'last7' }).kpi.pads, 180);
  const mo = w.report({ mode: 'month' }); assert.ok(mo.kpi.entries >= 1 && mo.kpi.entries <= 4 && mo.period.start.endsWith('-01'));
  assert.deepEqual(all.rows.map((r) => r.packing_entry_id), [e1, e3, e2, e4], 'newest first'); assert.equal(all.rows[1].party_name, 'Alpha Coolers'); assert.equal(all.rows[0].party_name, '');
  assert.equal(w.report({ mode: 'all', filters: { source_type: 'Sales Order' } }).kpi.entries, 1); assert.equal(w.report({ mode: 'all', filters: { q: w.O1.toLowerCase() } }).rows.length, 1); assert.equal(w.report({ mode: 'all', filters: { q: 'ALPHA' } }).rows.length, 1);
  assert.equal(err(t.call('pack.report', { mode: 'year' }, w.view)).code, 'VALIDATION');
  const fresh = boot(); assert.deepEqual(fresh.ok('pack.report', { mode: 'all' }, fresh.adminTok).kpi, { entries: 0, pads: 0, pad_cbm: 0, outboxes: 0, outbox_cbm: 0 });
  assert.ok(SO);
});

test('P10 Cutting is protected once pieces are packed (and stays editable otherwise)', () => {
  const w = world(), t = w.t, CE = w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 60), w.Z('Side', 500, 400, 100, 40)]), g = t.ok('prod.cut.get', { entry_id: CE }, w.view), ids = g.sizes.map((s) => s.cutting_size_id);
  w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.src('Sales Order', w.O1).lines[0], 50)]);
  const edit = (sizes, hdr) => t.call('prod.cut.save', { request_id: t.rid(), entry_id: CE, expected_version: t.ok('prod.cut.get', { entry_id: CE }, w.view).entry.version, header: Object.assign({ cutting_date: day(-3), purpose: 'Sales Order', order_id: w.O1, flute: 'EB' }, hdr), sizes }, w.stores);
  const B = (pcs, o) => Object.assign({ cutting_size_id: ids[0], component: 'Back', length_mm: 750, width_mm: 500, height_mm: 100, pieces: pcs }, o), Sd = { cutting_size_id: ids[1], component: 'Side', length_mm: 500, width_mm: 400, height_mm: 100, pieces: 40 };
  assert.match(paths(edit([B(49), Sd])), /50 pcs are already packed/); assert.match(paths(edit([Sd])), /already packed and cannot be removed/); assert.match(paths(edit([B(60, { length_mm: 751 }), Sd])), /cannot be changed/); assert.match(paths(edit([B(60), Sd], { order_id: w.O2 })), /Sales Order cannot be changed/);
  assert.ok(edit([B(80), Sd]).ok, 'more pieces is fine'); assert.ok(edit([B(80), Object.assign({}, Sd, { pieces: 10 })]).ok, 'an unpacked size can still be reduced'); assert.ok(edit([B(80)]).ok, 'or removed');
  assert.equal(w.src('Sales Order', w.O1).lines[0].available_pcs, 30);
});

test('P11 reading never writes; packing changes nothing in Sales, Raw Material, Resin or Cutting', () => {
  const w = world(), t = w.t, CE = w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 60)]), before = snap(t, OTHER_TABS), pk = snap(t, ['Packing_Entries', 'Packing_Entry_Details', 'Packing_Source_Allocations']), audit = rows(t, 'Audit_Log');
  for (const p of [{ mode: 'today' }, { mode: 'last7' }, { mode: 'month' }, { mode: 'all' }]) w.report(p);
  t.ok('pack.meta', {}, w.view); t.ok('pack.sources', { type: 'Sales Order' }, w.stores); t.ok('pack.sources', { type: 'Daily Production' }, w.stores); w.src('Sales Order', w.O1); w.src('Daily Production', CE);
  assert.equal(snap(t, ['Packing_Entries', 'Packing_Entry_Details', 'Packing_Source_Allocations']), pk); assert.equal(rows(t, 'Audit_Log'), audit);
  w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.src('Sales Order', w.O1).lines[0], 25)]); w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(w.src('Daily Production', CE).lines[0], 10)]);
  assert.equal(snap(t, OTHER_TABS), before);
});

test('P12 Outbox Configuration Master: create, validate, suggest by pad size, change, deactivate; operator may override', () => {
  const w = world(), t = w.t, CE = w.cut({}, [w.Z('Back', 1200, 600, 50, 100), w.Z('Side', 500, 500, 20, 60)]);
  const cfg = (o) => t.call('pack.config.save', Object.assign({ config_name: 'Back 1200 carton', pad_length_mm: 1200, pad_width_mm: 600, pad_thickness_mm: 50, outbox_length_mm: 650, outbox_width_mm: 450, outbox_height_mm: 320, pads_per_outbox: 8, active: 'Yes' }, o), w.plan);
  const r = cfg({}); assert.ok(r.ok, JSON.stringify(r)); assert.match(r.data.config.config_id, /^OBX-\d{4}$/);
  for (const k of ['pad_length_mm', 'pad_width_mm', 'pad_thickness_mm', 'outbox_length_mm', 'outbox_width_mm', 'outbox_height_mm']) for (const v of [0, -1, '', 'x']) { const e = cfg({ [k]: v }); assert.equal(err(e).code, 'VALIDATION'); assert.match(paths(e), new RegExp(k)); }
  for (const v of [0, 1.5, '', -2]) assert.match(paths(cfg({ pads_per_outbox: v })), /pads_per_outbox/);
  assert.match(paths(cfg({})), /already has the same outbox configuration/); assert.equal(rows(t, 'Outbox_Configuration_Master'), 1);
  const s = w.src('Daily Production', CE); assert.equal(s.lines[0].configs.length, 1); assert.equal(s.lines[0].configs[0].pads_per_outbox, 8); assert.equal(s.lines[1].configs.length, 0, 'no configuration for the Side size yet');
  const c = s.lines[0].configs[0], same = { config_id: c.config_id, length_mm: 650, width_mm: 450, height_mm: 320, pads_per_outbox: 8 };
  const a = w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(s.lines[0], 20, same)]); assert.equal(t.ok('pack.get', { entry_id: a }, w.view).details[0].outbox_config_id, c.config_id);
  const b = w.mkp({ source_type: 'Daily Production', source_id: CE }, [w.ln(s.lines[0], 20, Object.assign({}, same, { pads_per_outbox: 10 }))]); const d = t.ok('pack.get', { entry_id: b }, w.view).details[0];
  assert.equal(d.outbox_config_id, ''); assert.equal(d.pads_per_outbox, 10); assert.equal(d.total_outboxes, 2, 'an edited carton is saved as typed, not forced to the master');
  const up = t.ok('pack.config.save', { config_id: c.config_id, config_name: 'x', pad_length_mm: 1200, pad_width_mm: 600, pad_thickness_mm: 50, outbox_length_mm: 700, outbox_width_mm: 450, outbox_height_mm: 320, pads_per_outbox: 6, active: 'Yes' }, w.admin);
  assert.equal(up.config.outbox_length_mm, 700); assert.equal(rows(t, 'Outbox_Configuration_Master'), 1);
  assert.equal(t.ok('pack.get', { entry_id: a }, w.view).details[0].pads_per_outbox, 8, 'a saved entry keeps the carton it was packed in');
  t.ok('pack.config.save', { config_id: c.config_id, config_name: 'x', pad_length_mm: 1200, pad_width_mm: 600, pad_thickness_mm: 50, outbox_length_mm: 700, outbox_width_mm: 450, outbox_height_mm: 320, pads_per_outbox: 6, active: 'No' }, w.admin);
  assert.equal(w.src('Daily Production', CE).lines[0].configs.length, 0, 'an inactive configuration is no longer suggested');
  assert.equal(err(t.call('pack.config.save', { config_id: 'OBX-9999' }, w.admin)).code, 'NOT_FOUND'); assert.ok(t.ok('pack.meta', {}, w.stores).configs.length === 1);
});
