/* Backend verification for the Daily Cutting Report (backend/ProdCutting.gs).
   node --test tests/prodcutting.test.js   (and once more with FILE_ORDER=reverse) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const SALES_TABS = ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History'];
const OTHER_TABS = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger', 'RM_Consumption', 'RM_Consumption_Lines', 'Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations'];
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const rows = (t, n) => t.sheet(n).grid.length - 1;
const paths = (r) => (r.error && r.error.details || []).map((d) => d.path + ': ' + d.message).join(' | ');

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' }), P = { pad_type: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 7, quantity: 100, rate_per_cbm: 12000 };
  const mkOrder = (c, m) => { const o = t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: 'Dura', color: 'Green', pads: [P] }] }), request_id: t.rid() }, w.admin).order; return o.order_id; };
  w.O1 = mkOrder(c1, 'VGS-7200'); w.O2 = mkOrder(c2, 'VGS-7300'); w.O3 = mkOrder(c1, 'VGS-7400');
  t.ok('orders.cancel', { order_id: w.O3, expected_version: 1, reason: 'Customer withdrew' }, w.admin);
  const S = (comp, l, wd, h, pcs) => ({ component: comp, length_mm: l, width_mm: wd, height_mm: h, pieces: pcs });
  w.S = S;
  w.save = (header = {}, sizes, o = {}, tok = w.stores) => t.call('prod.cut.save', { request_id: o.rid || t.rid(), entry_id: o.entry_id, expected_version: o.expected_version, header: { cutting_date: day(-1), purpose: 'Stock', order_id: '', flute: 'E', remarks: '', ...header }, sizes: sizes || [S('Back', 1200, 600, 50, 10)] }, tok);
  w.mk = (header, sizes, o, tok) => { const r = w.save(header, sizes, o, tok); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.report = (p, tok = w.view) => t.ok('prod.cut.report', p, tok);
  return w;
}

test('C1 installs additively; tables; roles; meta', () => {
  const w = world(), t = w.t, names = t.env.ss.getSheets().map((s) => s.name);
  ['Cutting_Entries', 'Cutting_Entry_Sizes'].forEach((n) => assert.ok(names.includes(n), n));
  assert.deepEqual(t.sheet('Cutting_Entries').grid[0].slice(0, 9), ['cutting_entry_id', 'cutting_date', 'month', 'purpose', 'order_id', 'flute', 'total_sizes', 'total_pieces', 'total_cbm']);
  assert.deepEqual(t.sheet('Cutting_Entry_Sizes').grid[0].slice(0, 2), ['cutting_size_id', 'cutting_entry_id']);
  for (const tok of [w.view, w.stores, w.plan, w.admin]) assert.ok(t.ok('prod.cut.report', {}, tok));
  assert.equal(err(t.call('prod.cut.report', {}, w.sales)).code, 'FORBIDDEN');
  assert.equal(err(w.save({}, null, {}, w.view)).code, 'FORBIDDEN', 'Viewer cannot record');
  assert.equal(err(t.call('prod.cut.orders', {}, w.view)).code, 'FORBIDDEN');
  const m = t.ok('prod.cut.meta', {}, w.stores);
  assert.deepEqual(m.purposes, ['Sales Order', 'Stock', 'Sample', 'Trial / R&D', 'Replacement / Rework', 'Other']); assert.deepEqual(m.components, ['Back', 'Side', 'Other']);
});

test('C2 stock entry without a Sales Order; system id; totals; stored raw', () => {
  const w = world(), t = w.t, id = w.mk({ flute: 'EB', remarks: 'night run' }, [w.S('Back', 1200, 600, 50, 10)]);
  assert.match(id, /^CUT-\d{4}-\d{4}$/);
  const g = t.ok('prod.cut.get', { entry_id: id }, w.view);
  assert.equal(g.entry.purpose, 'Stock'); assert.equal(g.entry.order_id, ''); assert.equal(g.order, null); assert.equal(g.entry.flute, 'EB'); assert.equal(g.entry.month, day(-1).slice(0, 7));
  assert.equal(g.entry.total_sizes, 1); assert.equal(g.entry.total_pieces, 10); assert.equal(g.entry.total_cbm, 0.36); assert.equal(g.sizes[0].cbm, 0.36);
  assert.equal(g.entry.created_by, 'Store Keeper'); assert.ok(g.entry.created_at); assert.equal(g.entry.updated_by, 'Store Keeper'); assert.equal(g.entry.version, 1);
  const sh = t.sheet('Cutting_Entries').grid; assert.equal(sh[sh.length - 1][sh[0].indexOf('total_cbm')], 0.36);
});

test('C3 Sales Order entries: fetched from Sales, validated against it', () => {
  const w = world(), t = w.t, list = t.ok('prod.cut.orders', {}, w.stores).orders.map((o) => o.order_id);
  assert.ok(list.includes(w.O1) && list.includes(w.O2)); assert.ok(!list.includes(w.O3), 'a cancelled order is not offered');
  const o1 = t.ok('prod.cut.orders', {}, w.stores).orders.filter((o) => o.order_id === w.O1)[0]; assert.equal(o1.customer_name, 'Alpha Coolers'); assert.deepEqual(o1.models, ['VGS-7200']);
  assert.deepEqual(t.ok('prod.cut.orders', { q: 'beta' }, w.stores).orders.map((o) => o.order_id), [w.O2], 'search by customer');
  assert.deepEqual(t.ok('prod.cut.orders', { q: 'vgs-7200' }, w.stores).orders.map((o) => o.order_id), [w.O1], 'search by model');
  assert.deepEqual(t.ok('prod.cut.orders', { q: w.O2.toLowerCase() }, w.stores).orders.map((o) => o.order_id), [w.O2], 'search by order id');
  const id = w.mk({ purpose: 'Sales Order', order_id: w.O1 }); const g = t.ok('prod.cut.get', { entry_id: id }, w.view);
  assert.equal(g.entry.order_id, w.O1); assert.equal(g.order.customer_name, 'Alpha Coolers');
  assert.match(paths(w.save({ purpose: 'Sales Order', order_id: '' })), /order_id.*Select the Sales Order/);
  assert.match(paths(w.save({ purpose: 'Sales Order', order_id: 'VGS-SO-2026-9999' })), /order_id.*not found in the Sales module/);
  assert.match(paths(w.save({ purpose: 'Sales Order', order_id: w.O3 })), /order_id.*cancelled/);
  const st = w.mk({ purpose: 'Sample', order_id: w.O1 }); assert.equal(t.ok('prod.cut.get', { entry_id: st }, w.view).entry.order_id, '', 'a hidden Sales Order is not kept for other purposes');
  assert.equal(w.mk({ purpose: 'Trial / R&D' }) !== undefined, true);
});

test('C4 one entry, many Back and Side sizes; CBM and totals exact; all under one id', () => {
  const w = world(), t = w.t, sizes = [w.S('Back', 1200, 600, 50, 10), w.S('Back', 1000, 500, 40, 25), w.S('Side', 333, 333, 333, 1), w.S('Side', 333, 333, 333, 2), w.S('Other', 1500, 250, 20, 7)];
  const before = [rows(t, 'Cutting_Entries'), rows(t, 'Cutting_Entry_Sizes')], id = w.mk({ purpose: 'Sales Order', order_id: w.O1 }, sizes);
  assert.equal(rows(t, 'Cutting_Entries'), before[0] + 1); assert.equal(rows(t, 'Cutting_Entry_Sizes'), before[1] + 5);
  const g = t.ok('prod.cut.get', { entry_id: id }, w.view);
  assert.equal(g.sizes.length, 5); assert.ok(g.sizes.every((s) => s.cutting_entry_id === id)); assert.deepEqual(g.sizes.map((s) => s.row_no), [1, 2, 3, 4, 5]); assert.equal(new Set(g.sizes.map((s) => s.cutting_size_id)).size, 5);
  assert.deepEqual(g.sizes.map((s) => s.component), ['Back', 'Back', 'Side', 'Side', 'Other']);
  const exact = sizes.reduce((a, s) => a + s.length_mm * s.width_mm * s.height_mm * s.pieces, 0) / 1e9;   // integer numerator: exact until the final division
  assert.equal(g.entry.total_cbm, exact, 'the total is the sum of unrounded CBMs'); assert.equal(g.entry.total_pieces, 10 + 25 + 1 + 2 + 7); assert.equal(g.entry.total_sizes, 5);
  assert.equal(g.sizes[0].cbm, 0.36); assert.equal(g.sizes[1].cbm, 0.5); assert.equal(g.sizes[2].cbm, 0.036926037); assert.equal(g.sizes[3].cbm, 0.073852074);
  // rounding each size to 3 dp first would give a different total; this one must not
  const rounded = sizes.reduce((a, s) => a + Math.round(s.length_mm * s.width_mm * s.height_mm * s.pieces / 1e6) / 1000, 0);
  assert.notEqual(Math.round(g.entry.total_cbm * 1e6) / 1e6, rounded);
  // decimals in a dimension are fine
  const d = w.mk({}, [w.S('Back', 1200.5, 600, 50, 3)]); assert.equal(t.ok('prod.cut.get', { entry_id: d }, w.view).sizes[0].cbm, 1200.5 * 600 * 50 * 3 / 1e9);
});

test('C5 validation: every rule, all problems at once, nothing half-saved', () => {
  const w = world(), t = w.t, E = rows(t, 'Cutting_Entries'), Z = rows(t, 'Cutting_Entry_Sizes'), S = w.S;
  const bad = (h, sz, re) => { const r = w.save(h, sz); assert.equal(err(r).code, 'VALIDATION'); assert.match(paths(r), re); };
  bad({ cutting_date: '' }, null, /cutting_date.*Enter the cutting date/); bad({ cutting_date: day(1) }, null, /cutting_date.*future/); bad({ purpose: '' }, null, /purpose/); bad({ purpose: 'Planning' }, null, /purpose/); bad({ flute: '' }, null, /flute.*Enter the flute/); bad({ flute: '   ' }, null, /flute/);
  bad({}, [], /sizes.*at least one/);
  bad({}, [S('Front', 1, 1, 1, 1)], /sizes\[0\]\.component/);
  for (const k of ['length_mm', 'width_mm', 'height_mm']) { for (const v of [0, -5, '', 'abc']) { const row = { ...S('Back', 100, 100, 100, 1), [k]: v }; bad({}, [row], new RegExp('sizes\\[0\\]\\.' + k)); } }
  for (const v of [0, -1, 1.5, '', 'x']) bad({}, [{ ...S('Back', 100, 100, 100, 1), pieces: v }], /sizes\[0\]\.pieces.*whole number/);
  const r = w.save({ flute: '', purpose: '' }, [S('Back', 0, 100, 100, 0), S('Side', 100, 100, 100, 5), S('Side', 100, -1, 100, 2)]); const p = paths(r);
  assert.ok(/flute/.test(p) && /purpose/.test(p) && /sizes\[0\]\.length_mm/.test(p) && /sizes\[0\]\.pieces/.test(p) && /sizes\[2\]\.width_mm/.test(p) && !/sizes\[1\]/.test(p), p);
  assert.equal(rows(t, 'Cutting_Entries'), E); assert.equal(rows(t, 'Cutting_Entry_Sizes'), Z, 'a refused save writes nothing: no entry, no stray sizes');
  // a bad row in an EDIT leaves the stored entry exactly as it was
  const id = w.mk({}, [S('Back', 1200, 600, 50, 10), S('Side', 500, 500, 20, 4)]), before = snap(t, ['Cutting_Entries', 'Cutting_Entry_Sizes']);
  assert.equal(err(w.save({}, [S('Back', 1200, 600, 50, 10), S('Side', 500, 500, 20, 0)], { entry_id: id, expected_version: 1 })).code, 'VALIDATION');
  assert.equal(snap(t, ['Cutting_Entries', 'Cutting_Entry_Sizes']), before);
});

test('C6 repeated Save with the same request id creates one entry', () => {
  const w = world(), t = w.t, rid = t.rid(), a = w.save({}, null, { rid }), b = w.save({}, null, { rid }), c = w.save({}, null, { rid });
  assert.ok(a.ok && b.ok && c.ok); assert.equal(a.data.entry_id, b.data.entry_id); assert.equal(b.data.entry_id, c.data.entry_id); assert.equal(b.data.replay, true);
  assert.equal(rows(t, 'Cutting_Entries'), 1); assert.equal(rows(t, 'Cutting_Entry_Sizes'), 1);
  const d = w.save({}, null, {}); assert.notEqual(d.data.entry_id, a.data.entry_id, 'a new request id is a new entry');
});

test('C7 editing updates the same entry: add, change, remove sizes; ids; audit; conflicts', () => {
  const w = world(), t = w.t, S = w.S, id = w.mk({ flute: 'E', remarks: 'first' }, [S('Back', 1200, 600, 50, 10), S('Side', 500, 500, 20, 4), S('Side', 400, 400, 20, 2)]);
  const g1 = t.ok('prod.cut.get', { entry_id: id }, w.view), ids = g1.sizes.map((s) => s.cutting_size_id), created = g1.entry.created_at;
  // change row 1, remove row 2, keep row 3, add a new Back
  const edit = [{ ...S('Back', 1200, 600, 50, 12), cutting_size_id: ids[0] }, { ...S('Side', 400, 400, 20, 2), cutting_size_id: ids[2] }, S('Back', 900, 450, 30, 8)];
  const r = t.ok('prod.cut.save', { request_id: t.rid(), entry_id: id, expected_version: 1, header: { cutting_date: day(-2), purpose: 'Sales Order', order_id: w.O2, flute: 'B', remarks: 'edited' }, sizes: edit }, w.plan);
  assert.equal(r.entry_id, id); assert.equal(r.version, 2); assert.equal(rows(t, 'Cutting_Entries'), 1, 'no second entry'); assert.equal(rows(t, 'Cutting_Entry_Sizes'), 3, 'sizes replaced, not accumulated');
  const g2 = t.ok('prod.cut.get', { entry_id: id }, w.view), e = g2.entry;
  assert.deepEqual(g2.sizes.map((s) => s.pieces), [12, 2, 8]); assert.deepEqual(g2.sizes.map((s) => s.row_no), [1, 2, 3]);
  assert.equal(g2.sizes[0].cutting_size_id, ids[0]); assert.equal(g2.sizes[1].cutting_size_id, ids[2]); assert.ok(!ids.includes(g2.sizes[2].cutting_size_id), 'a new row gets a new id; the removed id is not reused');
  assert.equal(e.cutting_date, day(-2)); assert.equal(e.month, day(-2).slice(0, 7)); assert.equal(e.purpose, 'Sales Order'); assert.equal(e.order_id, w.O2); assert.equal(e.flute, 'B'); assert.equal(e.remarks, 'edited');
  assert.equal(e.total_sizes, 3); assert.equal(e.total_pieces, 22); assert.equal(e.total_cbm, (1200 * 600 * 50 * 12 + 400 * 400 * 20 * 2 + 900 * 450 * 30 * 8) / 1e9, 'totals recalculated');
  assert.equal(e.created_by, 'Store Keeper'); assert.equal(e.created_at, created); assert.equal(e.updated_by, 'Planner One'); assert.equal(e.version, 2);
  const h = g2.history; assert.ok(h.some((x) => x.action === 'CUT_CREATE')); const up = h.filter((x) => x.action === 'CUT_UPDATE');
  assert.ok(up.some((x) => x.field === 'Flute' && x.previous_value === 'E' && x.new_value === 'B')); assert.ok(up.some((x) => x.field === 'Sales Order ID' && x.new_value === w.O2)); assert.ok(up.some((x) => /^Cutting sizes \(3 → 3\)/.test(x.field)));
  assert.ok(up.every((x) => x.user_name === 'Planner One'), 'who changed it is kept');
  // stale version
  assert.equal(err(t.call('prod.cut.save', { request_id: t.rid(), entry_id: id, expected_version: 1, header: { cutting_date: day(-1), purpose: 'Stock', flute: 'E' }, sizes: [S('Back', 1, 1, 1, 1)] }, w.stores)).code, 'CONFLICT');
  assert.equal(err(t.call('prod.cut.save', { request_id: t.rid(), entry_id: 'CUT-2026-9999', header: { cutting_date: day(-1), purpose: 'Stock', flute: 'E' }, sizes: [S('Back', 1, 1, 1, 1)] }, w.stores)).code, 'NOT_FOUND');
  // switching away from Sales Order clears the link
  t.ok('prod.cut.save', { request_id: t.rid(), entry_id: id, expected_version: 2, header: { cutting_date: day(-2), purpose: 'Stock', order_id: w.O2, flute: 'B' }, sizes: edit.slice(0, 1) }, w.stores);
  const g3 = t.ok('prod.cut.get', { entry_id: id }, w.view); assert.equal(g3.entry.order_id, ''); assert.equal(g3.sizes.length, 1); assert.equal(g3.entry.version, 3);
  // an order cancelled AFTER the entry was made does not block editing that entry
  const so = w.mk({ purpose: 'Sales Order', order_id: w.O1 }); t.ok('orders.cancel', { order_id: w.O1, expected_version: 1, reason: 'Customer withdrew' }, w.admin);
  t.ok('prod.cut.save', { request_id: t.rid(), entry_id: so, expected_version: 1, header: { cutting_date: day(-1), purpose: 'Sales Order', order_id: w.O1, flute: 'E', remarks: 'late fix' }, sizes: [S('Back', 10, 10, 10, 1)] }, w.stores);
});

test('C8 report: one row per size; entries counted once; filters, search, periods; KPIs follow the filters', () => {
  const w = world(), t = w.t, S = w.S;
  const A = w.mk({ cutting_date: day(-1), purpose: 'Sales Order', order_id: w.O1, flute: 'EB' }, [S('Back', 1200, 600, 50, 10), S('Back', 1000, 500, 40, 25), S('Side', 333, 333, 333, 3), S('Side', 500, 400, 20, 5), S('Other', 100, 100, 100, 1)]);
  const B = w.mk({ cutting_date: day(-1), purpose: 'Stock', flute: 'B' }, [S('Side', 800, 400, 30, 20)]);
  const C = w.mk({ cutting_date: day(-3), purpose: 'Sample', flute: 'E' }, [S('Back', 600, 300, 25, 6), S('Side', 600, 300, 25, 6)]);
  const D = w.mk({ cutting_date: day(-40), purpose: 'Sales Order', order_id: w.O2, flute: 'EB' }, [S('Back', 700, 700, 70, 3)]);
  const rangeAll = { mode: 'custom', start: day(-60), end: day(0) }, rep = w.report(rangeAll);
  assert.equal(rep.rows.length, 9, 'one register row per cutting size'); assert.equal(rep.kpi.entries, 4, 'Total Entries counts unique entry ids'); assert.equal(rep.kpi.sizes, 9);
  const manual = (ids) => rep.rows.filter((r) => ids.includes(r.entry_id));
  const pcs = (rs) => rs.reduce((a, r) => a + r.pieces, 0), cbm = (rs) => rs.reduce((a, r) => a + r.length_mm * r.width_mm * r.height_mm * r.pieces, 0) / 1e9;
  assert.equal(rep.kpi.pieces, pcs(rep.rows)); assert.ok(Math.abs(rep.kpi.cbm - cbm(rep.rows)) < 1e-12);
  assert.equal(rep.rows.filter((r) => r.entry_id === A).length, 5, 'all five sizes of one entry share its id'); assert.ok(rep.rows.filter((r) => r.entry_id === A).every((r) => r.order_id === w.O1 && r.flute === 'EB' && r.purpose === 'Sales Order' && r.month === day(-1).slice(0, 7)));
  // reverse chronological, sizes in entry order
  const dates = rep.rows.map((r) => r.date); assert.deepEqual(dates, dates.slice().sort().reverse()); assert.deepEqual(rep.rows.filter((r) => r.entry_id === A).map((r) => r.row_no), [1, 2, 3, 4, 5]);
  // purpose filter
  let f = w.report({ ...rangeAll, filters: { purpose: 'Sales Order' } }); assert.equal(f.kpi.entries, 2); assert.equal(f.kpi.sizes, 6); assert.equal(f.rows.length, 6); assert.equal(f.kpi.pieces, pcs(manual([A, D])));
  f = w.report({ ...rangeAll, filters: { purpose: 'Stock' } }); assert.equal(f.kpi.entries, 1); assert.equal(f.kpi.sizes, 1);
  // search by Sales Order id and by flute (case-insensitive), and by entry id
  f = w.report({ ...rangeAll, filters: { q: w.O2.toLowerCase() } }); assert.deepEqual([...new Set(f.rows.map((r) => r.entry_id))], [D]);
  f = w.report({ ...rangeAll, filters: { q: 'eb' } }); assert.equal(f.kpi.entries, 2); assert.ok(f.rows.every((r) => r.flute === 'EB'));
  f = w.report({ ...rangeAll, filters: { q: 'b' } }); assert.ok(f.rows.every((r) => /b/i.test(r.flute + r.order_id + r.entry_id)));
  f = w.report({ ...rangeAll, filters: { q: C.toLowerCase() } }); assert.equal(f.kpi.entries, 1);
  f = w.report({ ...rangeAll, filters: { q: 'zzz' } }); assert.equal(f.kpi.entries, 0); assert.equal(f.kpi.cbm, 0); assert.equal(f.rows.length, 0);
  f = w.report({ ...rangeAll, filters: { purpose: 'Sales Order', q: 'eb' } }); assert.equal(f.kpi.entries, 2);
  // periods
  assert.equal(w.report({ mode: 'daily', date: day(-1) }).kpi.entries, 2); assert.equal(w.report({ mode: 'daily', date: day(-1) }).kpi.sizes, 6); assert.equal(w.report({ mode: 'daily', date: day(-2) }).kpi.entries, 0);
  const wk = w.report({ mode: 'weekly', date: day(-1) }), mo = w.report({ mode: 'monthly', date: day(-1) }); assert.equal(wk.period.days, 7); assert.ok(mo.period.start.endsWith('-01'));
  assert.ok(wk.kpi.entries >= 1 && mo.kpi.entries >= wk.kpi.entries);
  const days = []; for (let i = 0; i < wk.period.days; i++) days.push(w.report({ mode: 'daily', date: new Date(Date.parse(wk.period.start + 'T00:00:00Z') + i * 86400000).toISOString().slice(0, 10) }).kpi);
  assert.equal(days.reduce((a, k) => a + k.entries, 0), wk.kpi.entries); assert.equal(days.reduce((a, k) => a + k.sizes, 0), wk.kpi.sizes); assert.equal(days.reduce((a, k) => a + k.pieces, 0), wk.kpi.pieces);
  assert.equal(w.report({ mode: 'custom', start: day(-3), end: day(-3) }).kpi.entries, 1);
  assert.equal(err(t.call('prod.cut.report', { mode: 'custom', start: day(0), end: day(-1) }, w.view)).code, 'VALIDATION');
  assert.equal(w.report({ mode: 'daily', date: day(-200) }).kpi.entries, 0);
  assert.ok(B);
});

test('C9 reading never writes; saving a cutting entry changes nothing outside the two cutting tables (and the audit/counter tables)', () => {
  const w = world(), t = w.t, id = w.mk({}, [w.S('Back', 1200, 600, 50, 10)]), tabs = SALES_TABS.concat(OTHER_TABS), before = snap(t, tabs), cuts = snap(t, ['Cutting_Entries', 'Cutting_Entry_Sizes']), audit = rows(t, 'Audit_Log');
  for (const p of [{ mode: 'daily' }, { mode: 'weekly' }, { mode: 'monthly' }, { mode: 'custom', start: day(-30), end: day(0) }]) w.report(p);
  t.ok('prod.cut.get', { entry_id: id }, w.view); t.ok('prod.cut.meta', {}, w.view); t.ok('prod.cut.orders', { q: 'a' }, w.stores);
  assert.equal(snap(t, ['Cutting_Entries', 'Cutting_Entry_Sizes']), cuts); assert.equal(rows(t, 'Audit_Log'), audit);
  w.mk({ purpose: 'Sales Order', order_id: w.O1 }, [w.S('Side', 500, 500, 20, 4), w.S('Side', 400, 400, 20, 2)]);
  assert.equal(snap(t, tabs), before, 'Sales, Raw Material and Resin tables are untouched by a cutting save');
});
