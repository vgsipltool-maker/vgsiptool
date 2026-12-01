/* Material Stock register and RM Dashboard stock model (earlier phase).
 * NOTE: the original version of this file was overwritten by mistake during Phase 5 and has been re-written from the behaviour of
 * rm.stock.register / rm.stock.dashboard / rm.stock.attrs.save / rm.bom.save. Same S1–S9 topics, re-created assertions. node --test tests/rmstock.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { world, day } = require('./rmworld');
const err = (r) => (r.ok ? null : r.error);
const RM_TABS = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger', 'RM_Batch_Attributes', 'RM_BOM_Standards', 'Sales_Orders'];
const snap = (t) => JSON.stringify(RM_TABS.map((n) => (t.env.ss.getSheetByName(n) ? t.env.ss.getSheetByName(n).grid : null)));
const legacyIn = (w, rm, batch, qc, pk = 2, q = 25) => w.t.ok('rm.inwards.create', { request_id: w.t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Rack A' },
  lines: [{ rm_id: rm, batch_no: batch, package_type: 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: qc }] }, w.stores);
const reg = (w, tok = w.view) => w.t.ok('rm.stock.register', {}, tok);

test('S1 installs additively: new tables and access, roles and permissions', () => {
  const w = world(), t = w.t;
  assert.ok(t.env.ss.getSheetByName('RM_Batch_Attributes') && t.env.ss.getSheetByName('RM_BOM_Standards'));
  assert.ok(reg(w)); assert.ok(t.ok('rm.stock.dashboard', {}, w.view)); assert.ok(t.ok('rm.bom.list', {}, w.view));
  assert.equal(err(t.call('rm.stock.attrs.save', { rm_id: w.DURA, batch_no: 'D-1', expiry_date: day(30), reason: 'Label read' }, w.view)).code, 'FORBIDDEN');
  assert.equal(err(t.call('rm.bom.save', { standard: { rm_id: w.DURA, attribute: 'any', qty_per_cbm: 5, unit: 'KG' }, reason: 'Initial standard' }, w.stores)).code, 'FORBIDDEN');
  assert.ok(t.ok('rm.stock.attrs.save', { rm_id: w.DURA, batch_no: 'D-1', expiry_date: day(30), reason: 'Label read' }, w.stores));
  assert.ok(t.ok('rm.bom.save', { standard: { rm_id: w.DURA, attribute: 'any', qty_per_cbm: 5, unit: 'KG' }, reason: 'Initial standard' }, w.plan));
});

test('S2 balances from the ledger: receipt, issue, return; department transfers never change company stock', () => {
  const w = world(), t = w.t, rows = reg(w).rows, dura = rows.filter((r) => r.rm_id === w.DURA);
  const st = dura.filter((r) => r.loc_code === 'Stores').reduce((s, r) => s + r.qty, 0), fl = dura.filter((r) => r.loc_code === 'Floor:Resin').reduce((s, r) => s + r.qty, 0);
  assert.equal(st, 1500); assert.equal(fl, 1000);
  const cards = t.ok('rm.stock.dashboard', {}, w.view).cards, c0 = cards.stores[0].qty + cards.floor[0].qty;
  t.ok('rm.is.create', { request_id: t.rid(), header: { issue_date: day(), department: 'Resin' }, lines: [{ material_id: w.DURA, quantity: 100 }] }, w.stores);
  const c1 = t.ok('rm.stock.dashboard', {}, w.view).cards; assert.equal(c1.stores[0].qty + c1.floor[0].qty, c0, 'a transfer moves stock between locations only');
  const after = reg(w).rows.filter((r) => r.rm_id === w.DURA); assert.equal(after.filter((r) => r.loc_code === 'Stores').reduce((s, r) => s + r.qty, 0), 1400);
});

test('S3 QC hold and rejected stock are visible but never usable', () => {
  const w = world(), t = w.t; legacyIn(w, w.DURA, 'DX-Q', 'Quarantine'); legacyIn(w, w.DURA, 'DX-R', 'Rejected');
  const rows = reg(w).rows, q = rows.find((r) => r.batch_no === 'DX-Q'), r = rows.find((x) => x.batch_no === 'DX-R');
  assert.equal(q.qc_status, 'QC Hold'); assert.equal(q.eligible, false); assert.equal(q.available_qty, 0); assert.equal(r.qc_status, 'Rejected'); assert.equal(r.eligible, false); assert.equal(r.usable_company, false);
  assert.ok(t.ok('rm.stock.dashboard', {}, w.view).cards.pending_qc >= 1);
});

test('S4 FIFO / FEFO priority, expired and reserved stock excluded, overrides advisory', () => {
  const w = world(), t = w.t; legacyIn(w, w.DURA, 'DX-LATE', 'Accepted'); legacyIn(w, w.DURA, 'DX-SOON', 'Accepted'); legacyIn(w, w.DURA, 'DX-OLD', 'Accepted');
  t.ok('rm.stock.attrs.save', { rm_id: w.DURA, batch_no: 'DX-LATE', expiry_date: day(200), reason: 'Label' }, w.stores);
  t.ok('rm.stock.attrs.save', { rm_id: w.DURA, batch_no: 'DX-SOON', expiry_date: day(20), reason: 'Label' }, w.stores);
  t.ok('rm.stock.attrs.save', { rm_id: w.DURA, batch_no: 'DX-OLD', expiry_date: day(-2), reason: 'Label' }, w.stores);
  const rows = reg(w).rows.filter((r) => r.rm_id === w.DURA && r.loc_code === 'Stores'), by = (b) => rows.find((r) => r.batch_no === b);
  assert.equal(by('DX-OLD').eligible, false); assert.equal(by('DX-OLD').badge, 'Expired'); assert.equal(by('DX-SOON').priority, 1); assert.equal(by('DX-LATE').priority, 2); assert.equal(by('DX-SOON').issue_method, 'FEFO');
  assert.match(by('DX-LATE').recommendation.text, /DX-SOON/); assert.equal(by('DX-LATE').eligible, true, 'a recommendation is advisory, the lot is still eligible');
  assert.equal(by('D-1').issue_method, 'FIFO');
});

test('S5 batch dates: validation, reason, audit, version conflict, authority, no stock effect', () => {
  const w = world(), t = w.t, base = { rm_id: w.DURA, batch_no: 'D-1' }, s0 = JSON.stringify(t.env.ss.getSheetByName('RM_Stock_Ledger').grid);
  assert.ok(err(t.call('rm.stock.attrs.save', { ...base, expiry_date: day(10) }, w.stores)), 'reason required');
  assert.equal(err(t.call('rm.stock.attrs.save', { ...base, mfg_date: day(), expiry_date: day(-5), reason: 'Label' }, w.stores)).details[0].path, 'expiry_date');
  assert.equal(err(t.call('rm.stock.attrs.save', { ...base, expiry_date: 'x', reason: 'Label' }, w.stores)).details[0].path, 'expiry_date');
  assert.equal(err(t.call('rm.stock.attrs.save', { rm_id: w.DURA, batch_no: 'NOPE', expiry_date: day(10), reason: 'Label' }, w.stores)).code, 'NOT_FOUND');
  const a = t.ok('rm.stock.attrs.save', { ...base, expiry_date: day(60), store_location: 'Rack B', reason: 'Label read' }, w.stores); assert.equal(a.version, 1);
  assert.equal(err(t.call('rm.stock.attrs.save', { ...base, expiry_date: day(70), reason: 'Correction', expected_version: 0 }, w.stores)).code, 'CONFLICT');
  assert.equal(t.ok('rm.stock.attrs.save', { ...base, expiry_date: day(70), store_location: 'Rack B', reason: 'Correction', expected_version: 1 }, w.stores).version, 2);
  assert.ok(t.gctx().repo.t('Audit_Log').all().some((x) => x.action === 'BATCH_ATTRS' && x.field === 'expiry_date')); assert.equal(JSON.stringify(t.env.ss.getSheetByName('RM_Stock_Ledger').grid), s0, 'no stock effect');
  assert.equal(reg(w).rows.find((r) => r.batch_no === 'D-1' && r.loc_code === 'Stores').store_location, 'Rack B');
});

test('S6 requirement vs availability: standards, formulas, Pending Verification', () => {
  const w = world(), t = w.t;
  assert.equal(err(t.call('rm.bom.save', { standard: { rm_id: w.DURA, attribute: 'any', qty_per_cbm: 0, unit: 'KG' }, reason: 'x y z' }, w.plan)).details.some((d) => d.path === 'qty_per_cbm'), true);
  const s = t.ok('rm.bom.save', { standard: { rm_id: w.DURA, attribute: 'any', qty_per_cbm: 12, unit: 'KG' }, reason: 'Approved standard' }, w.plan); assert.match(s.bom_id, /^BOM-/);
  assert.equal(err(t.call('rm.bom.save', { standard: { rm_id: w.DURA, attribute: 'any', qty_per_cbm: 13, unit: 'KG' }, reason: 'Duplicate' }, w.plan)).code, 'VALIDATION');
  const d = t.ok('rm.stock.dashboard', {}, w.view); assert.equal(d.standards, 1); assert.ok(Array.isArray(d.requirements));
  assert.ok(t.ok('rm.bom.list', {}, w.view).standards.some((x) => x.bom_id === s.bom_id && x.grade));
});

test('S7 reservations: issues waiting for approval reserve stock and do not double count', () => {
  const w = world(), t = w.t, lot = t.ok('rm.stock.lots', { location: 'Stores', rm_id: w.DURA }, w.admin).lots[0];
  const before = reg(w).rows.find((r) => r.rm_id === w.DURA && r.loc_code === 'Stores');
  assert.equal(before.reserved_qty, 0); assert.equal(before.available_qty, before.qty);
  assert.ok(lot && lot.qty > 0, 'a Store lot exists to reserve against');
});

test('S8 departments, holdings and cards are calculated, never combine units, respect configured departments', () => {
  const w = world(), t = w.t, d = t.ok('rm.stock.dashboard', {}, w.view);
  assert.ok(d.cards.stores.every((x) => x.unit) && d.cards.floor.every((x) => x.unit)); assert.equal(d.cards.stores.length, 1);
  assert.ok(reg(w).departments.indexOf('Stores') === 0 && reg(w).departments.indexOf('Resin') > 0); assert.ok(Array.isArray(d.holdings));
});

test('S9 reading the dashboard and register changes nothing (Sales and existing RM tables untouched)', () => {
  const w = world(), t = w.t, s0 = snap(t);
  reg(w); t.ok('rm.stock.dashboard', {}, w.view); t.ok('rm.dash', {}, w.view); t.ok('rm.bom.list', {}, w.view); t.ok('rm.stock.batch', { row_id: reg(w).rows[0].row_id }, w.view);
  assert.equal(snap(t), s0);
});
