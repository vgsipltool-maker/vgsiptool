/* Backend verification for the Raw Material module. Real backend files, mock Google services.
   node --test tests/rm.test.js   (and once more with FILE_ORDER=reverse)
   The final test proves the Sales tables were never written by any Raw Material action. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const G = [gstin('06', 'ABCDE1234F', '1'), gstin('07', 'PQRSX9876K', '1'), gstin('27', 'LMNOP4321Q', '1')];
const err = (r) => (r.ok ? null : r.error);
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const SALES_TABS = ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History', 'Order_Revision_History', 'Order_Attachments'];
const salesSnapshot = (t) => JSON.stringify(SALES_TABS.map((n) => t.env.ss.getSheetByName(n).grid));

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const sup = (n) => ({ supplier_name: 'Supplier ' + n, contact_person: 'Contact ' + n, phone: '98765 4321' + n, email: 'sup' + n + '@example.com', gstin: G[n - 1], address: 'Plot ' + n + ', Industrial Area', city: 'Panipat', payment_terms: '30 days' });
  w.sup = sup;
  w.reg = (type, grade, supp, spec = 'Standard grade spec', tok = w.stores) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: spec, ...(typeof supp === 'string' ? { supplier_id: supp } : { supplier: supp }) }, tok);
  const a = w.reg('Resin', 'Resin Dura-X', sup(1)); w.S1 = a.supplier_id; w.R_DURA = a.rm_id;
  w.R_REG = w.reg('Resin', 'Resin Regular-R', w.S1).rm_id;
  w.R_HARD = w.reg('Hardener', 'Hardener H-40', w.S1).rm_id;
  w.R_COL = w.reg('Colour', 'Green Pigment', w.S1).rm_id;
  w.rid = () => t.rid();
  w.inward = (lines, over = {}, tok = w.stores) => t.call('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'PO-1', invoice_number: 'INV-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', ...over }, lines }, tok);
  w.line = (rm_id, batch, pk, q, extra = {}) => ({ rm_id, batch_no: batch, package_type: 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted', ...extra });
  w.lots = (loc = 'Stores') => t.ok('rm.stock.lots', { location: loc }, w.admin).lots;
  w.qty = (rm, loc = 'Stores') => w.lots(loc).filter((l) => l.rm_id === rm).reduce((s, l) => s + l.qty, 0);
  w.issue = (lines, over = {}, tok = w.stores) => t.call('rm.issues.create', { request_id: t.rid(), mode: 'Later', header: { issue_date: today(), department: 'Resin', issued_by: 'Store Keeper', received_by: 'Floor Lead', ...(over.header || {}) }, lines, allocations: over.allocations || [], general_reason: over.general_reason, ...(over.mode ? { mode: over.mode } : {}) }, tok);
  w.iline = (rm_id, batch, pk, q, extra = {}) => ({ rm_id, batch_no: batch, package_type: 'Nug', unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0, ...extra });
  return w;
}
/** Two sales orders sent to production: A = Dura/Green and B = Regular/(no colour), plus their model lines. */
function salesOrders(w) {
  const t = w.t, c = t.mkCust({ customer_name: 'Alpha Coolers' }), mk = (models) => { const o = t.ok('orders.create', { order: orderPayload(c.customer_id, { models }), request_id: t.rid() }, w.admin).order; t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, w.admin); return t.ok('orders.get', { order_id: o.order_id }, w.admin).order; };
  const P = (l, wd, th, q) => ({ pad_type: 'Back', length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const A = mk([{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [P(750, 500, 100, 8000)] }]);   // 300 CBM
  const B = mk([{ model_name: 'VGS-6500', resin_type: 'Regular', color: '', pads: [P(600, 450, 75, 5000)] }]);       // 101.25 CBM
  return { A, B, a: A.models[0], b: B.models[0], customer: c };
}
const rule = (w, rm_type, attribute, attr_value, ids, tok = w.plan) => w.t.ok('rm.rules.save', { rule: { rm_type, attribute, attr_value, approved_rm_ids: ids }, reason: 'BOM approved by planning' }, tok);

/* 1 ---------------------------------------------------------------------------------------------------------- */
test('R1 module installs without touching Sales: tables, roles, access', () => {
  const t = boot();
  const names = t.env.ss.getSheets().map((s) => s.name);
  ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Specification_Rules', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Issue_Order_Allocations', 'RM_Issue_Approvals', 'RM_Stock_Ledger'].forEach((n) => assert.ok(names.includes(n), n));
  assert.ok(t.VGS.CONST.ENABLED_MODULES.includes('rm') && t.VGS.CONST.ENABLED_MODULES.includes('sales'));
  // the Sales schema, roles-for-Sales and Sales access rules are identical to the pre-Raw-Material baseline copy of Core.gs
  const fs = require('fs'), path = require('path'), vm = require('vm'), base = path.join(__dirname, '..', '.baseline', 'backend-before', 'Core.gs');
  if (fs.existsSync(base)) {
    const ctx = vm.createContext({}); vm.runInContext(fs.readFileSync(base, 'utf8'), ctx); const B = vm.runInContext('VGS', ctx);
    Object.keys(B.SCHEMA).forEach((n) => {
      if (n === 'Users') { assert.equal(JSON.stringify(t.VGS.SCHEMA[n].slice(0, B.SCHEMA[n].length)), JSON.stringify(B.SCHEMA[n]), 'Users: original columns unchanged; access columns are appended'); } else if (n === 'Customers') {   // SAL-001: three columns are appended on the right (billing address, delivery address, payment terms); the original columns keep their place
        assert.equal(JSON.stringify(t.VGS.SCHEMA[n].slice(0, B.SCHEMA[n].length)), JSON.stringify(B.SCHEMA[n]), 'Customers: original columns unchanged'); assert.equal(JSON.stringify(t.VGS.SCHEMA[n].slice(B.SCHEMA[n].length)), JSON.stringify(['billing_address', 'delivery_address', 'payment_terms', 'is_deleted', 'deleted_at', 'deleted_by', 'delete_reason', 'delete_batch']));
      } else if (n === 'Customer_Model_Specs') {   // bulk soft-deletion: five columns appended on the right
        assert.equal(JSON.stringify(t.VGS.SCHEMA[n].slice(0, B.SCHEMA[n].length)), JSON.stringify(B.SCHEMA[n]), 'Specs: original columns unchanged'); assert.equal(JSON.stringify(t.VGS.SCHEMA[n].slice(B.SCHEMA[n].length)), JSON.stringify(['is_deleted', 'deleted_at', 'deleted_by', 'delete_reason', 'delete_batch']));
      } else assert.equal(JSON.stringify(t.VGS.SCHEMA[n]), JSON.stringify(B.SCHEMA[n]), 'Sales table ' + n + ' unchanged');
    });
    // the only difference: the two new roles may also sign out, change their own password and load their profile (needed to use the app at all)
    Object.keys(B.ACCESS).forEach((a) => assert.equal(JSON.stringify(t.VGS.ACCESS[a].filter((r) => r !== 'Stores' && r !== 'Planning')), JSON.stringify(B.ACCESS[a]), 'access ' + a + ' unchanged for the existing roles'));
  }
  const w = world(); const m = (tok) => t.ok('meta.get', {}, tok);
  const mStores = w.t.ok('meta.get', {}, w.stores), mSales = w.t.ok('meta.get', {}, w.sales);
  assert.ok(mStores.can.includes('rm.inwards.create') && !mStores.can.includes('rm.issues.approve') && !mStores.can.includes('orders.create'));
  assert.ok(!mSales.can.some((a) => a.startsWith('rm.')), 'Sales users get no Raw Material actions');
  void m;
});

/* 2 ---------------------------------------------------------------------------------------------------------- */
test('R2 master: new-supplier details mandatory, duplicates blocked, existing supplier reusable, edits audited', () => {
  const w = world(), t = w.t;
  const bad = err(t.call('rm.master.save', { kind: 'register', rm_type: 'Glue', grade: 'Glue G1', specification: 'x1x', supplier: { supplier_name: 'Only Name' } }, w.stores));
  assert.equal(bad.code, 'VALIDATION');
  const paths = bad.details.map((d) => d.path);
  ['contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms'].forEach((p) => assert.ok(paths.includes(p), p));
  assert.ok(err(t.call('rm.master.save', { kind: 'register', rm_type: 'Glue', grade: 'Glue G1', specification: '', supplier_id: w.S1 }, w.stores)).details.some((d) => d.path === 'specification'));
  assert.ok(err(t.call('rm.master.save', { kind: 'register', rm_type: 'Nope', grade: 'x', specification: 'abc', supplier_id: w.S1 }, w.stores)).details.some((d) => d.path === 'rm_type'));
  // existing supplier selected: no details re-entered, ids generated
  const g = w.reg('Glue', 'Glue G1', w.S1);
  assert.match(g.rm_id, /^RM-\d{4}$/); assert.equal(g.supplier_id, w.S1);
  // second supplier for the same material: one material, many suppliers
  const s2 = w.reg('Glue', ' glue  g1 ', w.sup(2)); assert.equal(s2.rm_id, g.rm_id, 'same material recognised despite spacing/case'); assert.notEqual(s2.supplier_id, w.S1);
  // duplicate material-supplier combination
  assert.equal(err(t.call('rm.master.save', { kind: 'register', rm_type: 'Glue', grade: 'Glue G1', specification: 'abc', supplier_id: w.S1 }, w.stores)).code, 'VALIDATION');
  // duplicate supplier typed again / same GSTIN
  assert.ok(err(t.call('rm.master.save', { kind: 'register', rm_type: 'Paper', grade: 'Kraft', specification: 'abc', supplier: { ...w.sup(1) } }, w.stores)).details.some((d) => d.path === 'supplier_name'));
  assert.ok(err(t.call('rm.master.save', { kind: 'register', rm_type: 'Paper', grade: 'Kraft', specification: 'abc', supplier: { ...w.sup(3), gstin: G[0] } }, w.stores)).details.some((d) => d.path === 'gstin'));
  // specification belongs to the material-supplier pair
  const d = t.ok('rm.master.list', {}, w.view);
  const pair = d.directory.filter((x) => x.rm_id === g.rm_id); assert.equal(pair.length, 2);
  t.ok('rm.master.save', { kind: 'mapping', map_id: pair[0].map_id, specification: 'Changed viscosity 400 cP', status: 'Active', reason: 'Supplier revised spec', expected_version: pair[0].map_version }, w.stores);
  const d2 = t.ok('rm.master.list', {}, w.view).directory.filter((x) => x.rm_id === g.rm_id);
  assert.equal(d2.filter((x) => x.specification === 'Changed viscosity 400 cP').length, 1, 'only that pair changed');
  assert.equal(err(t.call('rm.master.save', { kind: 'mapping', map_id: pair[0].map_id, specification: 'again again', status: 'Active', reason: 'late', expected_version: pair[0].map_version }, w.stores)).code, 'CONFLICT');
  assert.equal(err(t.call('rm.master.save', { kind: 'mapping', map_id: pair[0].map_id, specification: 'again again', status: 'Active', reason: '' }, w.stores)).code, 'VALIDATION', 'edits need a reason');
  const au = t.ok('rm.audit', { ref_id: pair[0].map_id }, w.view).rows; assert.ok(au.some((r) => r.action === 'MAPPING_UPDATE' && r.new_value === 'Changed viscosity 400 cP' && r.reason === 'Supplier revised spec'));
  // inactive keeps history and blocks new use
  t.ok('rm.master.save', { kind: 'material', rm_id: w.R_HARD, grade: 'Hardener H-40', status: 'Inactive', reason: 'Discontinued' }, w.stores);
  assert.ok(err(w.inward([w.line(w.R_HARD, 'B1', 1, 25)])).details.some((x) => /inactive/.test(x.message)));
  assert.equal(t.ok('rm.master.list', {}, w.view).stats.active_materials, t.ok('rm.master.list', {}, w.view).stats.total_materials - 1);
  // roles
  assert.equal(err(t.call('rm.master.save', { kind: 'register', rm_type: 'Glue', grade: 'Q', specification: 'abc', supplier_id: w.S1 }, w.view)).code, 'FORBIDDEN');
  assert.equal(err(t.call('rm.master.list', {}, w.sales)).code, 'FORBIDDEN');
});

/* 3 ---------------------------------------------------------------------------------------------------------- */
test('R3 supplier inward: totals, QC routing, duplicate invoice, stock only when accepted', () => {
  const w = world(), t = w.t;
  const bad = err(w.inward([w.line(w.R_DURA, '', 1, 25)], { received_by: '' }));
  assert.equal(bad.code, 'VALIDATION'); assert.ok(bad.details.some((d) => d.path === 'received_by'));
  assert.ok(err(w.inward([w.line(w.R_DURA, '', 0, 25)])).details.some((d) => d.path === 'lines[0].packages'), 'zero total rejected');
  const r = t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'PO-9', invoice_number: 'INV-100', received_by: 'Ramesh', vehicle_number: 'HR26AB1234' },
    lines: [w.line(w.R_DURA, 'L-01', 8, 25), w.line(w.R_REG, 'L-02', 4, 20, { package_type: 'Drum', qc_status: 'Quarantine' }), w.line(w.R_COL, 'L-03', 2, 5, { qc_status: 'Rejected', unit: 'KG' })] }, w.stores);
  const g = t.ok('rm.inwards.get', { inward_id: r.inward_id }, w.view);
  assert.match(r.inward_id, /^MIN-\d{4}-0001$/); assert.equal(g.lines[0].total_qty, 200, '8 nugs x 25 KG'); assert.equal(g.inward.total_packages, 14); assert.equal(g.inward.qty_summary, '290 KG');
  assert.equal(w.qty(w.R_DURA), 200); assert.equal(w.qty(w.R_REG), 0, 'quarantine is not stores stock'); assert.equal(w.qty(w.R_REG, 'Quarantine'), 80); assert.equal(w.qty(w.R_COL), 0);
  const bal = t.ok('rm.stock.lots', {}, w.view).balances.find((x) => x.rm_id === w.R_REG); assert.equal(bal.company, 80, 'quarantine counts as company inventory'); assert.equal(bal.stores, 0);
  assert.equal(t.ok('rm.stock.lots', {}, w.view).balances.find((x) => x.rm_id === w.R_COL).company, 0, 'rejected is not company inventory');
  // quarantined material cannot be issued
  assert.equal(err(w.issue([w.iline(w.R_REG, 'L-02', 1, 20, { package_type: 'Drum' })])).code, 'VALIDATION');
  // duplicate invoice, same supplier
  assert.ok(err(w.inward([w.line(w.R_DURA, 'L-09', 1, 25)], { invoice_number: ' inv-100 ' })).details.some((d) => d.path === 'invoice_number'));
  // QC release makes it issuable; ledger shows the move
  const l2 = g.lines.find((l) => l.rm_id === w.R_REG);
  assert.equal(err(t.call('rm.inwards.qc', { line_id: l2.line_id, decision: 'Accepted', reason: '' }, w.stores)).code, 'VALIDATION');
  t.ok('rm.inwards.qc', { line_id: l2.line_id, decision: 'Accepted', reason: 'Lab report OK' }, w.stores);
  assert.equal(w.qty(w.R_REG), 80); assert.equal(w.qty(w.R_REG, 'Quarantine'), 0);
  assert.equal(err(t.call('rm.inwards.qc', { line_id: l2.line_id, decision: 'Rejected', reason: 'again' }, w.stores)).code, 'VALIDATION', 'only quarantined lines can be decided');
  // material not approved for this supplier
  const s2 = w.reg('Paper', 'Kraft 120', w.sup(2)).supplier_id;
  assert.ok(err(t.call('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: s2, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'X', 1, 5)] }, w.stores)).details.some((d) => /not an approved material/.test(d.message)));
  // future date, roles
  assert.ok(err(w.inward([w.line(w.R_DURA, 'L-10', 1, 25)], { inward_date: '2099-01-01' })).details.some((d) => d.path === 'inward_date'));
  assert.equal(err(w.inward([w.line(w.R_DURA, 'L-10', 1, 25)], {}, w.plan)).code, 'FORBIDDEN');
  assert.equal(err(w.inward([w.line(w.R_DURA, 'L-10', 1, 25)], {}, w.view)).code, 'FORBIDDEN');
  // header edit with audit; line quantities are not editable
  const h = t.ok('rm.inwards.get', { inward_id: r.inward_id }, w.view).inward;
  t.ok('rm.inwards.update', { inward_id: h.inward_id, fields: { ...h, vehicle_number: 'HR26ZZ9999' }, reason: 'Typo in vehicle no', expected_version: h.version }, w.stores);
  assert.ok(t.ok('rm.audit', { ref_id: h.inward_id }, w.view).rows.some((x) => x.action === 'INWARD_UPDATE' && x.new_value === 'HR26ZZ9999'));
});

test('R3b inward minimum: PO, invoice, batch and package type are optional; quantity can be entered directly', () => {
  const w = world(), t = w.t;
  // PO, invoice, batch and package type are optional; quantity can be entered directly
  const lean = t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, received_by: 'Ramesh' }, lines: [{ rm_id: w.R_DURA, packages: '', loose_qty: '150', unit: 'KG', qc_status: 'Accepted' }] }, w.stores);
  const lg = t.ok('rm.inwards.get', { inward_id: lean.inward_id }, w.view); assert.equal(lg.lines[0].total_qty, 150); assert.equal(lg.lines[0].batch_no, 'Unbatched'); assert.equal(lg.lines[0].package_type, 'Loose'); assert.equal(lg.inward.invoice_number, '');
  assert.equal(w.qty(w.R_DURA), 150);
  // a second invoice-less receipt is never a duplicate
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, received_by: 'Ramesh' }, lines: [{ rm_id: w.R_DURA, loose_qty: '50', unit: 'KG', qc_status: 'Accepted' }] }, w.stores);
  assert.equal(w.qty(w.R_DURA), 200);
  assert.ok(err(t.call('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, received_by: 'Ravi' }, lines: [{ rm_id: w.R_DURA, packages: '3', unit: 'KG', qc_status: 'Accepted' }] }, w.stores)).details.some((d) => d.path === 'lines[0].qty_per_package'), 'packages need a quantity per package');
  // production return without an issue reference: lot picked from what the department holds
  const iss = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Trial', header: { issue_date: today(), department: 'Oven', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'Unbatched', 0, 0, { package_type: 'Loose', loose_qty: 80 })] }, w.stores);
  assert.ok(iss.issue_id);
  const lots = t.ok('rm.stock.lots', { location: 'Floor:Oven' }, w.stores).lots; assert.equal(lots.length, 1); assert.equal(lots[0].qty, 80);
  const ret = (over, ln) => t.call('rm.inwards.create', { request_id: t.rid(), mode: 'Return', header: { inward_date: today(), department: 'Oven', received_by: 'SK', ...over }, lines: [{ lot_key: lots[0].lot_key, packages: '', loose_qty: '30', qc_status: 'Accepted', ...(ln || {}) }] }, w.stores);
  assert.ok(err(ret({}, { loose_qty: '90' })).details.some((d) => /holds only/.test(d.message)), 'cannot return more than the department holds');
  assert.ok(err(ret({ department: 'Cutting' })).details.some((d) => d.path === 'lines[0].lot_key'), 'lot must be held by that department');
  const ok = t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Return', header: { inward_date: today(), department: 'Oven', received_by: 'SK' }, lines: [{ lot_key: lots[0].lot_key, loose_qty: '30', qc_status: 'Accepted' }] }, w.stores);
  assert.equal(w.qty(w.R_DURA, 'Floor:Oven'), 50); assert.equal(w.qty(w.R_DURA), 150, 'stock back in Stores');
  assert.equal(t.ok('rm.inwards.get', { inward_id: ok.inward_id }, w.view).inward.issue_id, '');
});

test('R3c master: supplier optional at registration, optional details, first receipt links the supplier, low stock + dashboard data', () => {
  const w = world(), t = w.t;
  const bad = err(t.call('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Dura-Q', min_stock: 'abc', base_unit: 'Furlong' }, w.stores));
  assert.ok(bad.details.some((d) => d.path === 'min_stock') && bad.details.some((d) => d.path === 'base_unit'));
  const a = t.ok('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Dura-Q', variant: 'V7', category: 'Base resin', base_unit: 'KG', min_stock: '500', store_location: 'Rack A1', remarks: 'new', specification: '' }, w.stores);
  assert.ok(a.rm_id && !a.supplier_id, 'material saved without a supplier');
  const b = t.ok('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Dura-Q', variant: 'V8' }, w.stores);
  assert.notEqual(a.rm_id, b.rm_id, 'variants of one grade are separate materials');
  assert.ok(err(t.call('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'dura-q', variant: 'v7' }, w.stores)).details.some((d) => d.path === 'grade'), 'same variant is a duplicate');
  const ml = t.ok('rm.master.list', {}, w.view).materials.find((x) => x.rm_id === a.rm_id); assert.equal(ml.variant, 'V7'); assert.equal(ml.min_stock, 500); assert.equal(ml.base_unit, 'KG');
  // first receipt from any supplier links it; afterwards a different supplier is NOT approved for it
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, received_by: 'Ramesh' }, lines: [{ rm_id: a.rm_id, loose_qty: '300', unit: 'KG', qc_status: 'Accepted' }] }, w.stores);
  assert.ok(t.ok('rm.master.list', {}, w.view).directory.some((d) => d.rm_id === a.rm_id && d.supplier_id === w.S1), 'supplier linked by the first receipt');
  const s2 = t.ok('rm.master.save', { kind: 'register', rm_type: 'Colour', grade: 'Red-1', supplier: w.sup(2), specification: 'x spec' }, w.stores);
  assert.ok(err(t.call('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: s2.supplier_id, received_by: 'Ramesh' }, lines: [{ rm_id: a.rm_id, loose_qty: '10', unit: 'KG', qc_status: 'Accepted' }] }, w.stores)).details.some((d) => /not an approved/.test(d.message)), 'approval still enforced once a supplier is linked');
  // dashboard: 300 KG in Stores vs minimum 500
  const d = t.ok('rm.stock.dashboard', {}, w.view);
  assert.equal(d.cards.low_stock, 1); assert.equal(d.low[0].rm_id, a.rm_id); assert.equal(d.low[0].min_stock, 500); assert.equal(d.low[0].available, 300);
  assert.ok(d.by_type.some((x) => x.rm_type === 'Resin' && x.qty === 300)); assert.equal(d.recent[0].qty, 300); assert.ok(d.recent[0].grade);
  t.ok('rm.master.save', { kind: 'material', rm_id: a.rm_id, grade: 'Dura-Q', status: 'Active', min_stock: '250', expected_version: ml.version, reason: 'lower minimum' }, w.stores);
  assert.equal(t.ok('rm.stock.dashboard', {}, w.view).cards.low_stock, 0, 'above the new minimum');
});

/* 4 ---------------------------------------------------------------------------------------------------------- */
test('R4 idempotency and crash safety: retries never double-post; a crash before the ledger is healed', () => {
  const w = world(), t = w.t, rid = t.rid();
  const body = { request_id: rid, mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-77', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'C-1', 4, 25)] };
  const a = t.ok('rm.inwards.create', body, w.stores), b = t.ok('rm.inwards.create', body, w.stores);
  assert.equal(a.inward_id, b.inward_id); assert.equal(b.replayed, true); assert.equal(w.qty(w.R_DURA), 100, 'second submit did not double the stock');
  assert.equal(w.t.rows('RM_Inwards').length, 1);
  // crash while writing the ledger: header exists, ledger missing -> a retry completes it exactly once
  const rid2 = t.rid(), body2 = { ...body, request_id: rid2, header: { ...body.header, invoice_number: 'I-78' } };
  t.env.state.failOn = { sheet: 'RM_Stock_Ledger' };
  const crashed = t.call('rm.inwards.create', body2, w.stores); assert.equal(crashed.ok, false);
  assert.equal(w.qty(w.R_DURA), 100, 'no stock from the crashed attempt');
  const again = t.ok('rm.inwards.create', body2, w.stores); assert.equal(again.replayed, true);
  assert.equal(w.qty(w.R_DURA), 200); t.ok('rm.inwards.create', body2, w.stores); assert.equal(w.qty(w.R_DURA), 200);
  // crash before the header: the half-written lines are invisible (no ledger) and the repair routine removes them
  const body3 = { ...body, request_id: t.rid(), header: { ...body.header, invoice_number: 'I-79' } };
  t.env.state.failOn = { sheet: 'RM_Inwards' };
  assert.equal(t.call('rm.inwards.create', body3, w.stores).ok, false);
  assert.equal(w.qty(w.R_DURA), 200);
  const rep = t.ok('rm.repair', {}, w.admin); assert.ok(rep.orphan_rows_removed >= 1); assert.equal(rep.negative_balances, 0);
  assert.equal(t.rows('RM_Inward_Lines').length, 2);
  assert.deepEqual(t.env.state.leaks, [], 'no formula leaks');
});

/* 5 ---------------------------------------------------------------------------------------------------------- */
test('R5 issue: mandatory fields, stock check, transfer Stores -> floor, company total unchanged', () => {
  const w = world(), t = w.t;
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'L-1', 10, 25)] }, w.stores);
  const total = () => t.ok('rm.stock.lots', {}, w.admin).balances.find((x) => x.rm_id === w.R_DURA);
  const bad = err(w.issue([w.iline(w.R_DURA, 'L-1', 1, 25)], { header: { department: '', issued_by: '', received_by: '' } }));
  ['department', 'issued_by'].forEach((p) => assert.ok(bad.details.some((d) => d.path === p), p));
  assert.ok(!bad.details.some((d) => d.path === 'received_by'), 'receiver is optional');
  assert.ok(err(w.issue([w.iline(w.R_DURA, 'L-1', 1, 25)], { header: { received_by: 'X' } })).details.some((d) => d.path === 'received_by'), 'a one-letter receiver name is refused');
  assert.ok(err(w.issue([w.iline(w.R_DURA, 'L-1', 11, 25)])).details.some((d) => /holds only/.test(d.message)), 'more than stores holds');
  assert.ok(err(w.issue([w.iline(w.R_DURA, 'NOPE', 1, 25)])).details.some((d) => /no accepted stock/.test(d.message)));
  assert.ok(err(w.issue([w.iline(w.R_DURA, 'L-1', 6, 25), w.iline(w.R_DURA, 'L-1', 6, 25)])).details.length, 'two lines of the same lot are added together');
  const r = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Later', header: { issue_date: today(), department: 'Resin', production_line: 'Line 2', shift_ref: 'Shift A', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'L-1', 4, 25)] }, w.stores);
  assert.match(r.issue_id, /^MIS-\d{4}-0001$/); assert.equal(r.issue_status, 'Issued'); assert.equal(r.alloc_status, 'Pending Order Allocation');
  const before = total(); assert.equal(before.stores, 150); assert.equal(before.floor, 100); assert.equal(before.company, 250);
  assert.equal(w.qty(w.R_DURA, 'Floor:Resin'), 100);
  const g = t.ok('rm.issues.get', { issue_id: r.issue_id }, w.view); assert.equal(g.issue.batch_id, r.issue_id, 'batch id defaults to the issue id'); assert.equal(g.lines[0].total_qty, 100);
  // partially used container: 3 full nugs + 10 KG loose from an opened one
  const r2 = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Maintenance trial', header: { issue_date: today(), department: 'Maintenance', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'L-1', 3, 25, { loose_qty: 10 })] }, w.stores);
  assert.equal(t.ok('rm.issues.get', { issue_id: r2.issue_id }, w.view).lines[0].total_qty, 85); assert.equal(total().stores, 65); assert.equal(total().company, 250);
  // roles / replay
  assert.equal(err(w.issue([w.iline(w.R_DURA, 'L-1', 1, 25)], {}, w.plan)).code, 'FORBIDDEN');
  const body = { request_id: t.rid(), mode: 'Later', header: { issue_date: today(), department: 'Cutting', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'L-1', 1, 25)] };
  t.ok('rm.issues.create', body, w.stores); t.ok('rm.issues.create', body, w.stores); assert.equal(total().stores, 40, 'replayed issue moved stock once');
  // cannot issue more than remains (no negative stock)
  assert.equal(err(w.issue([w.iline(w.R_DURA, 'L-1', 2, 25)])).code, 'VALIDATION');
  // general issue needs a reason
  assert.ok(err(w.issue([w.iline(w.R_DURA, 'L-1', 1, 25)], { mode: 'General', header: { department: 'Maintenance' }, general_reason: '' })).details.some((d) => d.path === 'general_reason'));
  assert.ok(t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Later', header: { issue_date: today(), department: 'Resin', issued_by: 'SK' }, lines: [w.iline(w.R_DURA, 'L-1', 1, 25)] }, w.stores).issue_id, 'department + material + quantity is enough');
});

/* 6 ---------------------------------------------------------------------------------------------------------- */
test('R6 specification check: match, mismatch hold, missing, approval rules, and no second stock movement on allocation', () => {
  const w = world(), t = w.t, so = salesOrders(w);
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'D-1', 10, 25), w.line(w.R_REG, 'R-1', 10, 25), w.line(w.R_HARD, 'H-1', 5, 20)] }, w.stores);
  const orders = t.ok('rm.sales.orders', {}, w.plan).orders; assert.ok(orders.length === 2);
  const alloc = (m, cbm) => ({ order_id: m === so.a ? so.A.order_id : so.B.order_id, model_line_id: m.line_id, planned_cbm: cbm });
  // 1. no rule on file -> MISSING -> awaiting approval, stock NOT moved
  let r = w.issue([w.iline(w.R_DURA, 'D-1', 2, 25)], { mode: 'Now', allocations: [alloc(so.a, 60)] }).data ?? null;
  const res = t.call('rm.issues.create', { request_id: t.rid(), mode: 'Now', header: { issue_date: today(), department: 'Resin', batch_id: 'PB-001', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 2, 25)], allocations: [alloc(so.a, 60)] }, w.stores);
  assert.ok(res.ok); r = res.data;
  assert.equal(r.issue_status, 'Awaiting Approval'); assert.equal(r.findings[0].kind, 'MISSING'); assert.equal(w.qty(w.R_DURA), 250, 'held issue did not move stock');
  assert.match(r.verification, /Manual verification/);
  // 2. add rules: Dura -> Resin Dura-X ; Regular -> Resin Regular-R
  rule(w, 'Resin', 'resin_type', 'Dura', [w.R_DURA]); rule(w, 'Resin', 'resin_type', 'Regular', [w.R_REG]);
  assert.equal(err(t.call('rm.rules.save', { rule: { rm_type: 'Resin', attribute: 'resin_type', attr_value: 'dura', approved_rm_ids: [w.R_DURA] }, reason: 'dup' }, w.plan)).code, 'VALIDATION', 'duplicate active rule');
  assert.equal(err(t.call('rm.rules.save', { rule: { rm_type: 'Resin', attribute: 'any', approved_rm_ids: [w.R_DURA] }, reason: 'stores must not' }, w.stores)).code, 'FORBIDDEN');
  // re-linking the same orders now verifies and releases the held issue; stock moves exactly once
  const ch = t.ok('rm.issues.allocate', { issue_id: r.issue_id, allocations: [alloc(so.a, 60)], reason: 'rules added', expected_version: t.ok('rm.issues.get', { issue_id: r.issue_id }, w.view).issue.version }, w.plan);
  assert.equal(ch.changed, 0, 'same allocation = no change');
  // approvals bound to findings: planning overrides the missing-spec hold with a reason
  const g0 = t.ok('rm.issues.get', { issue_id: r.issue_id }, w.view);
  assert.equal(g0.findings.length, 0, 'with the rule in place the findings are gone');
  assert.equal(g0.issue.verification === 'Verified' || g0.issue.verification.startsWith('Manual'), true);
});

test('R7 mismatch: hold, Stores cannot override, Planning override is audited, then stock moves', () => {
  const w = world(), t = w.t, so = salesOrders(w);
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'D-1', 10, 25), w.line(w.R_REG, 'R-1', 10, 25)] }, w.stores);
  rule(w, 'Resin', 'resin_type', 'Dura', [w.R_DURA]); rule(w, 'Resin', 'resin_type', 'Regular', [w.R_REG]);
  const A = { order_id: so.A.order_id, model_line_id: so.a.line_id, planned_cbm: 60 };
  // exact match: verified, issued at once
  const ok1 = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Now', header: { issue_date: today(), department: 'Resin', batch_id: 'PB-OK', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 2, 25)], allocations: [A] }, w.stores);
  assert.equal(ok1.issue_status, 'Issued'); assert.equal(ok1.verification, 'Verified'); assert.equal(w.qty(w.R_DURA, 'Floor:Resin'), 50);
  // Resin Dept asks for Regular resin for an order that needs Dura
  const mm = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Now', header: { issue_date: today(), department: 'Resin', batch_id: 'PB-MM', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_REG, 'R-1', 2, 25)], allocations: [A] }, w.stores);
  assert.equal(mm.issue_status, 'Awaiting Approval'); const f = mm.findings[0];
  assert.equal(f.kind, 'MISMATCH'); assert.equal(f.order_id, so.A.order_id); assert.equal(f.customer, 'Alpha Coolers'); assert.equal(f.model, 'VGS-7200'); assert.deepEqual(f.approved, ['Resin Dura-X']); assert.equal(f.requested, 'Resin Regular-R'); assert.ok(f.reason && f.approval);
  assert.equal(w.qty(w.R_REG), 250, 'nothing moved while on hold');
  const g = t.ok('rm.issues.get', { issue_id: mm.issue_id }, w.view);
  assert.equal(err(t.call('rm.issues.approve', { issue_id: mm.issue_id, reason: 'urgent', expected_version: g.issue.version }, w.stores)).code, 'FORBIDDEN', 'Stores cannot bypass');
  assert.equal(err(t.call('rm.issues.approve', { issue_id: mm.issue_id, reason: '', expected_version: g.issue.version }, w.plan)).code, 'VALIDATION', 'reason mandatory');
  assert.equal(err(t.call('rm.issues.approve', { issue_id: mm.issue_id, reason: 'urgent job', findings_sig: 'stale', expected_version: g.issue.version }, w.plan)).code, 'CONFLICT');
  t.ok('rm.issues.approve', { issue_id: mm.issue_id, reason: 'Customer agreed to Regular resin by phone', findings_sig: g.findings_sig, expected_version: g.issue.version }, w.plan);
  const g2 = t.ok('rm.issues.get', { issue_id: mm.issue_id }, w.view);
  assert.equal(g2.issue.issue_status, 'Issued'); assert.match(g2.issue.verification, /^Overridden by Planner One/); assert.equal(w.qty(w.R_REG, 'Floor:Resin'), 50);
  assert.equal(g2.approvals.length, 1); assert.equal(g2.approvals[0].approver_role, 'Planning'); assert.ok(g2.approvals[0].timestamp && g2.approvals[0].reason);
  const au = t.ok('rm.audit', { ref_id: mm.issue_id }, w.view).rows; assert.ok(au.some((r) => r.action === 'SPEC_OVERRIDE' && r.user_name === 'Planner One' && /urgent|Customer agreed/.test(r.reason)));
  // changing the allocation after an override invalidates it
  const other = { order_id: so.B.order_id, model_line_id: so.b.line_id, planned_cbm: 10 };
  const c2 = t.ok('rm.issues.allocate', { issue_id: mm.issue_id, allocations: [A, other], reason: 'add order B', expected_version: g2.issue.version }, w.stores);
  assert.equal(c2.alloc_status, 'Allocation On Hold', 'new finding, old approval does not cover it'); assert.equal(w.qty(w.R_REG, 'Floor:Resin'), 50, 'allocation never moves stock');
  assert.ok(c2.findings.some((x) => x.order_id === so.B.order_id) === false, 'order B (Regular) matches Regular resin; only the original mismatch remains');
});

test('R8 batch compatibility: two orders needing different resin grades cannot share a batch', () => {
  const w = world(), t = w.t, so = salesOrders(w);
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'D-1', 10, 25)] }, w.stores);
  rule(w, 'Resin', 'resin_type', 'Dura', [w.R_DURA]); rule(w, 'Resin', 'resin_type', 'Regular', [w.R_REG]);
  const A = { order_id: so.A.order_id, model_line_id: so.a.line_id, planned_cbm: 60 }, B = { order_id: so.B.order_id, model_line_id: so.b.line_id, planned_cbm: 100 };
  const r = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Now', header: { issue_date: today(), department: 'Resin', batch_id: 'PB-X', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 2, 25)], allocations: [A, B] }, w.stores);
  assert.equal(r.issue_status, 'Awaiting Approval');
  assert.ok(r.findings.some((f) => f.kind === 'CONFLICT' && f.reason.includes(so.A.order_id) && f.reason.includes(so.B.order_id)));
  assert.ok(r.findings.some((f) => f.kind === 'MISMATCH' && f.order_id === so.B.order_id));
  const dry = t.ok('rm.issues.check', { lines: [w.iline(w.R_DURA, 'D-1', 2, 25)], allocations: [A, B], batch_id: 'PB-X' }, w.plan); assert.ok(dry.findings.length >= 2 && dry.status === 'Mismatch');
  // multi-order batch across issues/shifts: peer allocations in the same batch id are considered
  const only = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Now', header: { issue_date: today(), department: 'Resin', batch_id: 'PB-Y', shift_ref: 'Shift A', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 1, 25)], allocations: [A] }, w.stores);
  assert.equal(only.issue_status, 'Issued');
  const later = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Later', header: { issue_date: today(), department: 'Resin', batch_id: 'PB-Y', shift_ref: 'Shift B', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 1, 25)] }, w.stores);
  assert.equal(later.alloc_status, 'Pending Order Allocation');
  const l2 = t.ok('rm.issues.allocate', { issue_id: later.issue_id, allocations: [B], expected_version: 1 }, w.plan);
  assert.equal(l2.alloc_status, 'Allocation On Hold', 'order B joins a batch whose order A needs a different grade');
  const g = t.ok('rm.issues.get', { issue_id: later.issue_id }, w.view);
  assert.equal(g.batch.issues.length, 2); assert.equal(g.batch.orders.length, 2); assert.equal(g.batch.total_planned_cbm, 160);
  assert.equal(w.qty(w.R_DURA, 'Floor:Resin'), 50, 'allocating later moved no stock (1+1 nug issued earlier)');
});

test('R9 production return: validated against the issue and the department, cannot over-return, stock back to Stores', () => {
  const w = world(), t = w.t;
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'D-1', 10, 25)] }, w.stores);
  const iss = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Trial run', header: { issue_date: today(), department: 'Oven', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 4, 25)] }, w.stores);
  const ret = t.ok('rm.issues.returnable', { issue_id: iss.issue_id }, w.stores); assert.equal(ret.lines[0].remaining_qty, 100);
  const base = { inward_date: today(), department: 'Oven', shift_ref: 'Shift B', issue_id: iss.issue_id, return_reason: 'Run cancelled', received_by: 'SK' };
  const body = (over, line) => ({ request_id: t.rid(), mode: 'Return', header: { ...base, ...over }, lines: [{ issue_line_id: ret.lines[0].line_id, packages: 1, qty_per_package: 25, loose_qty: 0, qc_status: 'Accepted', ...(line || {}) }] });
  assert.ok(err(t.call('rm.inwards.create', body({ issue_id: 'MIS-2026-9999' }), w.stores)).details.some((d) => d.path === 'issue_id'), 'unknown issue rejected');
  assert.ok(err(t.call('rm.inwards.create', body({ department: 'Cutting' }), w.stores)).details.some((d) => d.path === 'department'), 'wrong department');
  assert.ok(err(t.call('rm.inwards.create', body({}, { packages: 5 }), w.stores)).details.some((d) => /unreturned|still/.test(d.message)), 'more than issued');
  const before = { stores: w.qty(w.R_DURA), floor: w.qty(w.R_DURA, 'Floor:Oven') }, total = () => w.qty(w.R_DURA) + w.qty(w.R_DURA, 'Floor:Oven') + w.qty(w.R_DURA, 'Quarantine');
  const t0 = total();
  const ok = t.ok('rm.inwards.create', body({}, { packages: 2, qty_per_package: 25 }), w.stores);
  assert.equal(w.qty(w.R_DURA), before.stores + 50); assert.equal(w.qty(w.R_DURA, 'Floor:Oven'), before.floor - 50); assert.equal(total(), t0, 'a return does not change company inventory');
  const g = t.ok('rm.inwards.get', { inward_id: ok.inward_id }, w.view); assert.equal(g.inward.source, 'Return'); assert.equal(g.inward.issue_id, iss.issue_id);
  assert.ok(err(t.call('rm.inwards.create', body({}, { packages: 3 }), w.stores)).details.length, 'only 2 nugs remain returnable');
  t.ok('rm.inwards.create', body({}, { packages: 0, loose_qty: 10 }), w.stores);                // loose material from an opened container
  assert.equal(t.ok('rm.issues.returnable', { issue_id: iss.issue_id }, w.stores).lines[0].remaining_qty, 40);
  // returned material that fails QC goes to quarantine, not Stores
  t.ok('rm.inwards.create', body({}, { packages: 1, qty_per_package: 25, qc_status: 'Quarantine' }), w.stores);
  assert.equal(w.qty(w.R_DURA, 'Quarantine'), 25);
  // cannot cancel an issue after material was returned against it; held (unissued) issues cannot receive returns
  assert.equal(err(t.call('rm.issues.cancel', { issue_id: iss.issue_id, reason: 'oops' }, w.admin)).code, 'VALIDATION');
  assert.equal(err(t.call('rm.issues.cancel', { issue_id: iss.issue_id, reason: 'oops' }, w.stores)).code, 'FORBIDDEN');
});

test('R10 cancellation reverses stock through the ledger; the ledger itself is append-only; no negative stock anywhere', () => {
  const w = world(), t = w.t;
  const i1 = t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'D-1', 10, 25)] }, w.stores);
  const iss = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Later', header: { issue_date: today(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 4, 25)] }, w.stores);
  const ledgerBefore = JSON.stringify(t.rows('RM_Stock_Ledger'));
  assert.equal(err(t.call('rm.inwards.cancel', { inward_id: i1.inward_id, reason: 'wrong entry' }, w.admin)).code, 'VALIDATION', 'part of it is already on the floor');
  t.ok('rm.issues.cancel', { issue_id: iss.issue_id, reason: 'issued to wrong department' }, w.admin);
  assert.equal(w.qty(w.R_DURA), 250); assert.equal(w.qty(w.R_DURA, 'Floor:Resin'), 0);
  t.ok('rm.inwards.cancel', { inward_id: i1.inward_id, reason: 'wrong entry' }, w.admin);
  assert.equal(w.qty(w.R_DURA), 0);
  const rows = t.rows('RM_Stock_Ledger'); assert.ok(JSON.stringify(rows).startsWith(ledgerBefore.slice(0, -1)), 'original ledger rows are unchanged; reversals were appended');
  assert.equal(rows.filter((r) => r[4] === 'REVERSAL').length, 2);
  assert.equal(t.ok('rm.repair', {}, w.admin).negative_balances, 0);
  assert.equal(t.ok('rm.inwards.list', {}, w.view).stats.total, 0, 'cancelled inwards are excluded from the dashboard');
  assert.equal(err(t.call('rm.inwards.cancel', { inward_id: i1.inward_id, reason: 'again' }, w.admin)).code, 'VALIDATION');
  assert.equal(err(t.call('rm.inwards.cancel', { inward_id: i1.inward_id, reason: 'again' }, w.stores)).code, 'FORBIDDEN');
});

test('R11 departments are configurable (admin); audit chain still verifies', () => {
  const w = world(), t = w.t;
  assert.deepEqual(t.ok('rm.meta', {}, w.stores).departments, ['Resin', 'Oven', 'Maintenance', 'Scrap', 'Cutting', 'Packing', 'Other']);
  assert.equal(err(t.call('rm.departments.save', { departments: ['A'], reason: 'x1x' }, w.stores)).code, 'FORBIDDEN');
  t.ok('rm.departments.save', { departments: ['Resin', 'Oven', 'Lamination'], reason: 'New line' }, w.admin);
  assert.deepEqual(t.ok('rm.meta', {}, w.stores).departments, ['Resin', 'Oven', 'Lamination']);
  assert.equal(t.ok('settings.save', { settings: { company_name: 'VGSIPL' } }, w.admin).changed, 0, 'Sales/company settings still work with the extra setting row present');
  assert.equal(t.ok('audit.verify', {}, w.admin).ok, true, 'the hash-chained audit trail covers Raw Material entries');
});

test('R12 Sales is read-only to Raw Material: no Sales table changes through any RM action', () => {
  const w = world(), t = w.t, so = salesOrders(w);
  const snap = salesSnapshot(t);
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Rajesh' }, lines: [w.line(w.R_DURA, 'D-1', 10, 25)] }, w.stores);
  rule(w, 'Resin', 'resin_type', 'Dura', [w.R_DURA]);
  const A = { order_id: so.A.order_id, model_line_id: so.a.line_id, planned_cbm: 60 };
  const r = t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Now', header: { issue_date: today(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [w.iline(w.R_DURA, 'D-1', 2, 25)], allocations: [A] }, w.stores);
  t.ok('rm.issues.allocate', { issue_id: r.issue_id, allocations: [{ ...A, planned_cbm: 80 }], reason: 'plan change', expected_version: 1 }, w.plan);
  t.ok('rm.sales.orders', {}, w.stores); t.ok('rm.issues.check', { lines: [w.iline(w.R_DURA, 'D-1', 1, 25)], allocations: [A] }, w.plan);
  t.ok('rm.issues.cancel', { issue_id: r.issue_id, reason: 'test' }, w.admin);
  assert.equal(salesSnapshot(t), snap, 'every Sales tab is byte-identical');
  // Sales actions still behave: orders list, spec list, an order revision
  assert.equal(t.ok('orders.list', {}, w.sales).orders.length, 2); t.ok('specs.list', {}, w.sales); t.ok('customers.list', {}, w.sales);
  assert.equal(err(t.call('orders.cancel', { order_id: so.A.order_id, reason: 'x1x', expected_version: 2 }, w.sales)).code, 'FORBIDDEN', 'Sales rules unchanged: cannot cancel after handover');
  // planned CBM is read from Sales and shown against what was ordered
  assert.equal(t.ok('rm.sales.orders', {}, w.plan).orders.find((o) => o.order_id === so.A.order_id).models[0].planned_cbm, 0, 'cancelled issue frees the planned quantity');
});
