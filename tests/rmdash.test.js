/* RM Dashboard (Phase 1): store / floor / company stock, period filters, floor reconciliation. node --test tests/rmdash.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const SALES_TABS = ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History'];
const RM_TABS = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger'];
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const PROD_TABS = ['Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations'];

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh', phone: '98765 43211', email: e, gstin: g, address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp, spec) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: spec || 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, w.stores);
  const a = reg('Resin', 'Resin Dura-X', mk('Apex Polymers', 'a@example.com', gstin('06', 'ABCDE1234F', '1'))); w.S1 = a.supplier_id; w.DURA = a.rm_id;
  w.REG = reg('Resin', 'Resin Regular-R', w.S1).rm_id; w.HARD = reg('Hardener', 'Hardener H-40', w.S1).rm_id; w.COL = reg('Colour', 'Colour Green', w.S1).rm_id; w.GLUE = reg('Glue', 'Glue G1', w.S1).rm_id;
  const b = reg('Paper', 'Kraft Paper', mk('Kraft Mills', 'k@example.com', gstin('07', 'PQRSX9876K', '1')), 'Kraft liner 120 GSM'); w.S2 = b.supplier_id; w.PAPER = b.rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, w.stores);
  const ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  inward(w.S1, [ln(w.DURA, 'D-1', 100, 25), ln(w.REG, 'R-1', 20, 25), ln(w.HARD, 'H-1', 10, 10, 'Drum'), ln(w.COL, 'C-1', 10, 5, 'Drum'), ln(w.GLUE, 'G-1', 10, 20, 'Drum')]);
  inward(w.S2, [ln(w.PAPER, 'P-1', 40, 25, 'Roll')]);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' },
    lines: [[w.DURA, 'D-1', 40, 25, 'Nug'], [w.REG, 'R-1', 10, 25, 'Nug'], [w.HARD, 'H-1', 5, 10, 'Drum'], [w.COL, 'C-1', 4, 5, 'Drum'], [w.GLUE, 'G-1', 5, 20, 'Drum'], [w.PAPER, 'P-1', 20, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, w.stores);
  // floor now holds: Dura 1000, Regular 250, Hardener 50, Colour 20, Glue 100, Paper 500
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Initial lines' }, w.plan);
  w.lot = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, w.admin).lots[0];
  w.floor = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin' }, w.admin).lots.filter((l) => !rm || l.rm_id === rm).reduce((s, l) => s + l.qty, 0);
  w.company = () => t.ok('rm.stock.lots', {}, w.admin).lots.filter((l) => /^(Stores|Quarantine|Floor:)/.test(l.location)).reduce((s, l) => s + l.qty, 0);
  w.M = (cat, rm, kg, extra = {}) => ({ category: cat, rm_id: rm, lot_key: w.lot(rm).lot_key, kg, ...extra });
  w.save = (header = {}, materials, o = {}, tok = w.stores) => t.call('prod.resin.save', { request_id: t.rid(), header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, flute: 'E', block_cbm: 10, block_qty: 4, ready_cbm: 9, purpose: 'Stock', internal_ref: '', remarks: '', ...header },
    materials: materials || [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20)], allocations: o.allocations || [], ...o.extra }, tok);
  w.mkEntry = (header, materials, o) => { const r = w.save(header, materials, o); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.verified = (header, materials, o) => { const id = w.mkEntry(header, materials, o); t.ok('prod.resin.submit', { entry_id: id }, w.stores); t.ok('prod.resin.verify', { entry_id: id }, w.plan); return id; };
  w.report = (p, tok = w.view) => t.ok('prod.resin.report', p, tok);
  return w;
}
const D = (w, p = {}, tok) => w.t.ok('rm.dash', p, tok || w.admin);
const row = (arr, rm) => arr.find((x) => x.rm_id === rm);

test('D1 stock model: issue moves Stores → floor, company total unchanged; consumption reduces floor and company; return to Stores does not add company stock', () => {
  const w = world(), t = w.t;
  const d0 = D(w, { preset: 'month' }), dura0 = row(d0.key_items, w.DURA);
  // seeded: Dura inwarded 2500, issued 1000 to Resin floor
  assert.equal(dura0.store, 1500); assert.equal(dura0.floor, 1000); assert.equal(dura0.total, 2500);
  const company0 = dura0.total;
  w.verified({}, [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20)]);
  const d1 = row(D(w, { preset: 'month' }).key_items, w.DURA);
  assert.equal(d1.floor, 900, 'consumption reduces production floor'); assert.equal(d1.store, 1500, 'store untouched'); assert.equal(d1.total, company0 - 100, 'consumption reduces company stock');
  // Material Inward (production return) increases Stores, not company stock
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Return', header: { inward_date: day(), department: 'Resin', returned_by: 'FL', received_by: 'SK', reason: 'Unused' },
    lines: [{ rm_id: w.DURA, lot_key: w.lot(w.DURA).lot_key, batch_no: 'D-1', package_type: 'Nug', packages: 2, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }] }, w.stores);
  const d2 = row(D(w, { preset: 'month' }).key_items, w.DURA);
  assert.equal(d2.store, 1550); assert.equal(d2.floor, 850); assert.equal(d2.total, company0 - 100, 'a return never adds company stock');
});

test('D2 reconciliation is a floor roll-forward: issued 8000, consumed 7980 leaves 20 on the floor, never a shortage', () => {
  const w = world(), t = w.t, r = row(D(w, { preset: 'month' }).recon, w.DURA);
  assert.equal(r.opening, 0); assert.equal(r.issued, 1000); assert.equal(r.consumed, 0); assert.equal(r.returned, 0); assert.equal(r.closing, 1000);
  assert.equal(r.status, 'Balanced'); assert.match(r.unconsumed_note, /production floor/);
  w.verified({}, [w.M('Resin', w.DURA, 980)]);
  const r2 = row(D(w, { preset: 'month' }).recon, w.DURA);
  assert.equal(r2.issued, 1000); assert.equal(r2.consumed, 980); assert.equal(r2.closing, 20); assert.equal(r2.status, 'Balanced');
  assert.equal(JSON.stringify(D(w, { preset: 'month' })).includes('Shortage'), false);
  assert.equal(D(w).physical_count_recorded, false);
  assert.ok(Object.keys(r2).includes('adjustments') && r2.adjustments === 0);
});

test('D3 opening floor stock carries earlier movements; the date filter applies to periods but not to current balances', () => {
  const w = world(), t = w.t, at = (iso) => { t.env.state.fixedNow = new Date(iso); };
  const real = new Date(); at(new Date(Date.now() - 20 * 86400000).toISOString());     // seeded movements happened 20 days ago
  const early = world(); // fresh world, seeded "now"; move the clock forward instead
  at(real.toISOString());
  const e = early.t, ate = (iso) => { e.env.state.fixedNow = new Date(iso); };
  const today = new Date(); ate(new Date(today.getTime() + 10 * 86400000).toISOString());   // 10 days later
  const ten = D(early, { preset: 'today' }), r = row(ten.recon, early.DURA);
  assert.equal(r.opening, 1000, 'issued earlier = opening floor stock today'); assert.equal(r.issued, 0); assert.equal(r.closing, 1000);
  assert.deepEqual(ten.cards.inward, [], 'no inward today'); assert.deepEqual(ten.cards.issue, []);
  const cur = row(ten.key_items, early.DURA); assert.equal(cur.store, 1500); assert.equal(cur.floor, 1000, 'current balances ignore the range');
  const month = D(early, { preset: 'custom', from: day(-1), to: day(11) }); assert.ok(month.cards.inward.length >= 1);
  // yesterday/week/custom validate
  assert.equal(D(early, { preset: 'yesterday' }).range.from, D(early, { preset: 'yesterday' }).range.to);
  assert.equal(err(early.t.call('rm.dash', { preset: 'custom', from: '2026-11-10', to: '2026-11-01' }, early.admin)).code, 'VALIDATION');
  assert.equal(err(early.t.call('rm.dash', { preset: 'custom', from: 'x', to: 'y' }, early.admin)).code, 'VALIDATION');
});

test('D4 units are never combined: KPI totals are listed per unit; a cancelled consumption reverses cleanly', () => {
  const w = world(), t = w.t;
  const c = D(w, { preset: 'month' }).cards;
  assert.ok(c.inward.every((x) => typeof x.unit === 'string' && x.unit) && c.inward.length >= 1);
  const units = new Set(c.inward.map((x) => x.unit)); assert.equal(units.size, c.inward.length, 'one figure per unit');
  const id = w.verified({}, [w.M('Resin', w.DURA, 100)]);
  const before = row(D(w, { preset: 'month' }).recon, w.DURA).consumed;
  t.ok('prod.resin.reverse', { entry_id: id, reason: 'Entered in error' }, w.admin);
  const after = D(w, { preset: 'month' }), r = row(after.recon, w.DURA);
  assert.equal(r.consumed, before - 100, 'a reversal removes the consumption once, no double deduction'); assert.equal(r.closing, 1000);
  assert.ok(after.recent.reconciliation.length >= 1, 'the reversal is listed under Reconciliation');
});

test('D5 recent transactions: per tab, newest first, with reference, party and user; read-only; permissions follow RM Dashboard access', () => {
  const w = world(), t = w.t; w.verified({}, [w.M('Resin', w.DURA, 100)]);
  const rc = D(w, { preset: 'month' }).recent;
  assert.ok(rc.inward.length && rc.issue.length && rc.consumption.length);
  assert.ok(rc.inward.some((x) => x.party === 'Apex Polymers' || x.party === 'Kraft Mills'));
  assert.ok(rc.inward[0].ledger_id && rc.inward[0].doc_id && rc.inward[0].user_name);
  const before = JSON.stringify(t.sheet('RM_Stock_Ledger').grid);
  for (const tok of [w.view, w.stores, w.plan, w.admin]) assert.ok(t.ok('rm.dash', {}, tok));
  assert.equal(err(t.call('rm.dash', {}, w.sales)).code, 'FORBIDDEN');
  assert.equal(JSON.stringify(t.sheet('RM_Stock_Ledger').grid), before, 'the dashboard writes nothing');
});

test('D6 low stock follows the minimum stock in the material base unit only', () => {
  const w = world(), t = w.t;
  t.ok('rm.master.save', { kind: 'material', rm_id: w.GLUE, grade: 'Glue G1', min_stock: 5000, status: 'Active', reason: 'Set minimum' }, w.stores);
  const d = D(w, { preset: 'month' });
  assert.equal(row(d.key_items, w.GLUE).status, 'Low'); assert.equal(d.cards.low_stock, 1);
  assert.equal(d.key_items[0].status === 'Low' || d.key_items[0].status === 'Out', true, 'problems sort first');
});
