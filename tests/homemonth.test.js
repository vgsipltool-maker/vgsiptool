/* Command Centre monthly view (backend/HomeMonth.gs, action home.month). node --test tests/homemonth.test.js
   Runs on the in-memory Apps Script mock: it proves the LOGIC and the permission rules, NOT live Google Sheets. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');
const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, (m || '') + ' ' + a + ' vs ' + b);
const snapAll = (t) => JSON.stringify(t.env.ss.getSheets().map((sh) => [sh.name, t.sheet(sh.name).grid]));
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

const L = (id, full, part) => ({ packing_detail_id: id, full_cartons: full, partial_cartons: part });
/** O1 Alpha: Back 750x500x100 x100 @12000/cbm = 45,000 and Side 500x400x100 x40 = 9,600. O2 Beta: Back x20 = 9,000. O3 cancelled. Back 30 pcs and Side 12 pcs of O1 are dispatched. */
function scenario() {
  const w = world(), t = w.t;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40)]);
  w.A = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 0), 30, OBX)]);
  w.B = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 1), 24, OBX)]);
  ready(w, w.A); ready(w, w.B);
  const go = (id, full, part) => { const r = t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: TR, lines: [L(dids(w, id)[0], full, part)] }, w.stores); assert.ok(r.ok, JSON.stringify(r)); return r.data; };
  w.d1 = go(w.A, 2, 1);   // Back: 30 pcs
  w.d2 = go(w.B, 1, 0);   // Side: 12 pcs (one full carton of 12)
  w.mo = day(0).slice(0, 7); w.hm = (p, tok) => t.ok('home.month', p || { month: w.mo }, tok || w.admin);
  return w;
}

test('H1 the six business KPIs: unique live orders, line-level dispatch value, pending value, none double counted', () => {
  const w = scenario(), k = w.hm().kpi;
  assert.equal(k.total_orders, 2, 'O1 and O2; the cancelled O3 is excluded');
  near(k.order_amount, 45000 + 9600 + 9000, 'order amount = stored line amounts');
  assert.equal(k.orders_dispatched, 1, 'two dispatch entries on one order = one order');
  near(k.dispatch_amount, 30 * 0.0375 * 12000 + 12 * 0.02 * 12000, 'each dispatched piece at its own line rate');
  assert.equal(k.pending_orders, 2, 'O1 partly dispatched and O2 not started are both pending');
  near(k.pending_amount, 70 * 450 + 28 * 240 + 9000, 'pending value per order line');
  near(k.order_amount - k.dispatch_amount, k.pending_amount, 'consistent when every order is in the month');
  assert.deepEqual(w.hm().kpi.cohort, { none: 1, part: 1, full: 0 });
});
test('H2 monthly filtering: an earlier month has no new orders or dispatch, but pending and alerts stay as of now', () => {
  const w = scenario(), d = w.hm({ month: '2026-01' });
  assert.equal(d.kpi.total_orders, 0); assert.equal(d.kpi.orders_dispatched, 0); assert.equal(d.kpi.order_amount, 0); assert.equal(d.kpi.dispatch_amount, 0);
  assert.equal(d.kpi.pending_orders, 2, 'pending orders are a current balance'); near(d.kpi.pending_amount, w.hm().kpi.pending_amount);
  assert.equal(d.trend.length, 31); assert.ok(d.trend.every((x) => x.disp_pcs === 0)); assert.equal(d.is_current, false);
  assert.equal(err(w.t.call('home.month', { month: '2026-13' }, w.admin)).code, 'VALIDATION');
});
test('H3 production summary and daily trend: independent monthly outputs, CBM and pcs separate', () => {
  const w = scenario(), d = w.hm();
  assert.equal(d.production.dispatch.pcs, 42); near(d.production.dispatch.cbm, 30 * 0.0375 + 12 * 0.02);
  const today = d.trend.find((x) => x.date === day(0)); assert.equal(today.disp_pcs, 42);
  assert.equal(d.production.packing.pcs, 54); assert.ok(d.production.cutting.pcs >= 140);
  near(d.trend.reduce((s, x) => s + x.disp_cbm, 0), d.production.dispatch.cbm, 'the chart adds up to the card');
  assert.equal(d.production.resin.cbm, 0);
});
test('H4 scrap %: Data Unavailable until an Admin confirms the definition, then a weighted figure over Verified entries with Ready CBM', () => {
  const w = scenario(), t = w.t, g = t.gctx(); let s = w.hm().production.scrap; assert.equal(s.available, false); assert.equal(s.pct, null);
  const row = (id, blk, rdy, set, st) => ({ entry_id: id, production_date: day(0), month: w.mo, production_line: 'Line 1', shift: 'Day', block_cbm: blk, ready_cbm: rdy, ready_cbm_set: set, status: st, department: 'Resin', version: 1 });
  g.lock.run(() => { const tb = g.repo.t('Resin_Production_Entries'); tb.insert([row('RP-T1', 10, 9, '1', 'Verified'), row('RP-T2', 30, 27, '1', 'Verified'), row('RP-T3', 50, '', '', 'Verified'), row('RP-T4', 40, 0, '1', 'Submitted')]); });
  s = w.hm().production.scrap; assert.equal(s.available, false, 'a definition is still required');
  g.lock.run(() => g.repo.t('System_Settings').insert([{ setting_key: 'resin_scrap_formula', setting_value: 'block_ready' }]));
  s = w.hm().production.scrap; assert.equal(s.available, true);
  near(s.pct, (1 + 3) / 40 * 100, 'weighted: 4 scrap CBM over 40 block CBM, NOT the mean of 10% and 10%'); assert.equal(s.entries, 2); near(s.block_cbm, 40);
  assert.equal(w.hm().production.resin.entries >= 0, true);
});
test('H5 attention required counts real conditions only; nothing is red when there is no problem', () => {
  const w = scenario(), a = Object.fromEntries(w.hm().alerts.map((x) => [x.key, x]));
  assert.deepEqual(Object.keys(a), ['overdue', 'rm_short', 'pend_dispatch', 'rm_rec', 'verify']);
  assert.equal(a.overdue.n, 0); assert.equal(a.overdue.level, 'none'); assert.equal(a.rm_rec.n, 0); assert.equal(a.rm_rec.level, 'none');
  assert.ok(a.pend_dispatch.n >= 0); assert.equal(w.hm().attention_items, Object.values(a).filter((x) => x.n > 0).length);
});
test('H6 overdue: expected delivery date passed and not fully dispatched', () => {
  const w = scenario(), t = w.t, o = t.gctx().repo.t('Sales_Orders'); const g = t.gctx();
  g.lock.run(() => { const r = g.repo.t('Sales_Orders').all().find((x) => x.order_id === w.O2); g.repo.t('Sales_Orders').save('order_id', { ...r, expected_delivery_date: day(-5) }); });
  const a = w.hm().alerts.find((x) => x.key === 'overdue'); assert.equal(a.n, 1); assert.equal(a.level, 'crit'); void o;
});
test('H7 top 3 parties: grouped by customer id, both rankings, dispatch only from confirmed entries', () => {
  const w = scenario(), top = w.hm().top;
  assert.equal(top.order.by_amount[0].name, 'Alpha Coolers'); near(top.order.by_amount[0].amount, 54600); assert.equal(top.order.by_amount[1].name, 'Beta Industries');
  near(top.order.by_cbm[0].cbm, 100 * 0.0375 + 40 * 0.02); assert.equal(top.order.by_amount.length, 2);
  assert.equal(top.dispatch.by_amount.length, 1); assert.equal(top.dispatch.by_amount[0].name, 'Alpha Coolers'); near(top.dispatch.by_amount[0].amount, 16380); near(top.dispatch.by_cbm[0].cbm, 30 * 0.0375 + 12 * 0.02);
});
test('H8 permissions are enforced on the server: a section the role cannot use is null, never hidden', () => {
  const w = scenario(), t = w.t;
  const s = t.ok('home.month', { month: w.mo }, w.sales); assert.ok(s.kpi, 'sales sees order figures'); assert.equal(s.kpi.dispatch_amount, null); assert.equal(s.kpi.orders_dispatched, null); assert.equal(s.top.dispatch, null);
  const st = t.ok('home.month', { month: w.mo }, w.stores); assert.equal(st.kpi, null); assert.equal(st.top.order, null); assert.ok(st.production.dispatch);
  const a = st.alerts.find((x) => x.key === 'overdue'); assert.equal(a.available, false); assert.equal(a.n, null);
});
test('H9 read-only: the monthly summary changes no table', () => {
  const w = scenario(), t = w.t, before = snapAll(t); w.hm(); w.hm({ month: '2026-01' }); w.hm(null, w.view);
  assert.equal(snapAll(t), before);
});
test('H10 the dispatch value agrees with Order-Wise figures: ordered − dispatched pieces per line', () => {
  const w = scenario(), f = w.t.ok('orders.fulfilment', {}, w.admin).orders[w.O1];
  assert.equal(f.dispatched_pcs, 42); assert.equal(f.remaining_pcs, 140 - 42);
});

test('H11 Raw Material alerts: shortage below minimum (usable store stock) and unresolved verified variances; uncounted stock is not a variance', () => {
  const { world: rw } = require('./rmworld'), w = rw(), t = w.t;
  let a = Object.fromEntries(t.ok('home.month', {}, w.admin).alerts.map((x) => [x.key, x])); assert.equal(a.rm_short.n, 0); assert.equal(a.rm_rec.n, 0, 'issued but uncounted stock is Not Verified, never a variance');
  t.ok('rm.master.save', { kind: 'material', rm_id: w.GLUE, grade: 'Glue G1', min_stock: 99999, status: 'Active', reason: 'Set minimum' }, w.stores);
  a = Object.fromEntries(t.ok('home.month', {}, w.admin).alerts.map((x) => [x.key, x])); assert.equal(a.rm_short.n, 1); assert.equal(a.rm_short.level, 'warn');
  const r = t.call('rm.rc.ver.save', { request_id: t.rid(), date: day(0), time: '00:00', location: 'Floor:Resin', items: [{ rm_id: w.DURA, unit: 'KG', qty: 1 }], submit: true, remarks: '' }, w.stores); assert.ok(r.ok, JSON.stringify(r));
  a = Object.fromEntries(t.ok('home.month', {}, w.admin).alerts.map((x) => [x.key, x])); assert.equal(a.rm_rec.n, 1); assert.equal(a.rm_rec.level, 'warn');
});
