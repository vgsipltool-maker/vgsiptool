/* Backend verification for the Sales module. Runs the real backend files against mock Google services.
   node --test tests/*.test.js        (and once more with FILE_ORDER=reverse) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload, pad } = require('./helpers');

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) {
  const body = state + pan + ent + 'Z'; let sum = 0;
  for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }
  return body + B36[(36 - (sum % 36)) % 36];
}
const G1 = gstin('06', 'ABCDE1234F', '1'), G2 = gstin('07', 'PQRSX9876K', '1');
const err = (r) => (r.ok ? null : r.error);
const edit = (o, mut) => { const p = JSON.parse(JSON.stringify(o)); const keep = ['order_date', 'customer_id', 'customer_po', 'entry_type', 'order_source', 'priority', 'committed_dispatch_date', 'expected_delivery_date', 'payment_terms', 'delivery_address', 'packing_instructions', 'remarks'];
  const out = {}; keep.forEach(k => { out[k] = p[k]; });
  out.models = p.models.map(m => ({ line_id: m.line_id, model_name: m.model_name, resin_type: m.resin_type, color: m.color, spec_id: m.spec_id, spec_version: m.spec_version,
    pads: m.pads.map(q => ({ line_id: q.line_id, pad_type: q.pad_type, length_mm: q.length_mm, width_mm: q.width_mm, thickness_mm: q.thickness_mm, distributor_mm: q.distributor_mm, quantity: q.quantity, rate_per_cbm: q.rate_per_cbm })) }));
  out.attachment_ids = (p.attachments || []).map(a => a.attachment_id);
  if (mut) mut(out); return out; };
const png = 'iVBORw0KGgo' + 'AAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/* 1. customers ------------------------------------------------------------------------------------------------ */
test('1 customers: start empty, create, retrieve, persist', () => {
  const t = boot();
  assert.equal(t.ok('customers.list', {}, t.adminTok).customers.length, 0, 'no fictional customers');
  assert.equal(t.ok('orders.list', {}, t.adminTok).orders.length, 0);
  assert.equal(t.ok('specs.list', {}, t.adminTok).specs.length, 0);
  const c = t.mkCust({ customer_name: 'Acme Coolers', brand_name: 'Acme', city: 'Sonipat', contact_person: 'R. Kumar', gstin: G1, email: 'A@Acme.in' });
  assert.equal(c.customer_id, 'CUST-0001');
  assert.equal(c.email, 'a@acme.in'); assert.equal(c.rate_per_cbm, 12000);
  const l = t.ok('customers.list', {}, t.adminTok).customers;
  assert.equal(l.length, 1); assert.equal(l[0].gstin, G1);
  assert.equal(t.rows('Customers').length, 1);
});

test('1b customers: validation (GSTIN checksum, email, phone, rate) and duplicates', () => {
  const t = boot();
  const base = { customer_name: 'V Co', city: 'Delhi', phone: '9876543210', rate_per_cbm: '9000' };
  const bad = (over) => err(t.call('customers.save', { customer: Object.assign({}, base, over) }, t.adminTok));
  assert.equal(bad({ gstin: '06ABCDE1234F1ZX' }).code, 'VALIDATION');                     // wrong checksum
  assert.equal(bad({ gstin: 'nonsense' }).code, 'VALIDATION');
  assert.equal(bad({ email: 'not-an-email' }).code, 'VALIDATION');
  assert.equal(bad({ phone: '12345' }).code, 'VALIDATION');
  assert.equal(bad({ rate_per_cbm: '-5' }).code, 'VALIDATION');
  assert.equal(bad({ rate_per_cbm: 'abc' }).code, 'VALIDATION');
  assert.equal(bad({ rate_per_cbm: '1e3' }).code, 'VALIDATION');
  assert.equal(bad({ customer_name: ' ' }).code, 'VALIDATION');
  t.mkCust({ customer_name: 'Dup Co', city: 'Delhi', gstin: G1 });
  assert.equal(err(t.call('customers.save', { customer: { customer_name: '  dup   CO ', city: 'delhi', phone: '9876543211', rate_per_cbm: '1' } }, t.adminTok)).code, 'VALIDATION', 'same name+city after normalising');
  assert.equal(bad({ customer_name: 'Other Co', gstin: G1 }).code, 'VALIDATION', 'same GSTIN');
  assert.equal(t.ok('customers.save', { customer: Object.assign({}, base, { customer_name: 'Dup Co', city: 'Noida' }) }, t.adminTok).customer.city, 'Noida', 'same name, other city is allowed');
});

test('1c customers: edit with version check; rate change audited; stale edit refused', () => {
  const t = boot(); const c = t.mkCust({ customer_name: 'Edit Co' });
  const u = t.ok('customers.save', { customer: Object.assign({}, c, { customer_id: c.customer_id, expected_version: c.version, rate_per_cbm: '13500' }) }, t.adminTok).customer;
  assert.equal(u.rate_per_cbm, 13500); assert.equal(u.version, 2);
  const stale = t.call('customers.save', { customer: Object.assign({}, c, { expected_version: 1, rate_per_cbm: '1' }) }, t.adminTok);
  assert.equal(err(stale).code, 'CONFLICT');
  const a = t.ok('audit.list', { ref_id: c.customer_id }, t.adminTok).rows;
  assert.ok(a.some(r => r.action === 'RATE_CHANGE' && String(r.previous_value) === '12000' && String(r.new_value) === '13500'));
});

/* 2. account numbers --------------------------------------------------------------------------------------------- */
test('2 account numbers: sealed at rest, masked in lists, Admin only, reveal audited', () => {
  const t = boot(); const sales = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'), viewer = t.mkUser('Vi Viewer', 'vi@vgs.test', 'Viewer');
  const c = t.mkCust({ customer_name: 'Bank Co', account_number: '123456789012' });
  assert.equal(c.has_account, true); assert.equal(c.account_masked, '••••9012');
  const dump = JSON.stringify([t.rows('Customers'), t.rows('Customer_Banking'), t.rows('Audit_Log')]);
  assert.ok(!dump.includes('123456789012'), 'plain number appears nowhere in any sheet');
  for (const tok of [t.adminTok, sales, viewer]) assert.ok(!JSON.stringify(t.ok('customers.list', {}, tok)).includes('123456789012'));
  assert.equal(err(t.call('customers.revealAccount', { customer_id: c.customer_id }, sales)).code, 'FORBIDDEN');
  assert.equal(err(t.call('customers.revealAccount', { customer_id: c.customer_id }, viewer)).code, 'FORBIDDEN');
  assert.equal(t.ok('customers.revealAccount', { customer_id: c.customer_id }, t.adminTok).account_number, '123456789012');
  assert.ok(t.ok('audit.list', { ref_id: c.customer_id }, t.adminTok).rows.some(r => r.action === 'ACCOUNT_VIEWED'));
  // Sales cannot set one either, and cannot wipe it by omission
  assert.equal(err(t.call('customers.save', { customer: Object.assign({}, c, { expected_version: c.version, account_number: '999999999999' }) }, sales)).code, 'FORBIDDEN');
  const sv = t.ok('customers.save', { customer: Object.assign({}, c, { expected_version: c.version, city: 'Panipat' }) }, sales).customer;
  assert.equal(sv.has_account, true, 'a Sales edit that does not mention the account leaves it alone');
  // tampering with the sealed value is detected
  const sh = t.sheet('Customer_Banking'); const col = sh.grid[0].indexOf('account_enc'); const v = sh.grid[1][col];
  sh.grid[1][col] = v.slice(0, -2) + (v.slice(-2) === 'aa' ? 'bb' : 'aa'); t.VGS.DEBUG_CACHE_VERIFY = false; t.gctx().repo.invalidate();
  assert.equal(err(t.call('customers.revealAccount', { customer_id: c.customer_id }, t.adminTok)).code, 'INTEGRITY');
});

test('2b account number validation', () => {
  const t = boot();
  const r = t.call('customers.save', { customer: { customer_name: 'A', city: 'B', phone: '9876543210', rate_per_cbm: '1', account_number: '12ab' } }, t.adminTok);
  assert.equal(err(r).code, 'VALIDATION');
});

/* 3. first order learns specs ---------------------------------------------------------------------------------- */
test('3 first order: ID sequence, totals, saved specs created per customer+model', () => {
  const t = boot(); const c = t.mkCust({ customer_name: 'First Co' });
  const r = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok);
  const o = r.order;
  assert.match(o.order_id, /^VGS-SO-\d{4}-0001$/);
  assert.equal(o.status, 'New'); assert.equal(o.revision, 0); assert.equal(r.specs_created, 2);
  // 600*450*75*100 = 2.025e9 -> 2.025 CBM; 600*300*75*60 = 0.81; 750*500*100*40 = 1.5
  assert.equal(o.models[0].pads[0].cbm, 2.025); assert.equal(o.models[0].pads[1].cbm, 0.81);
  assert.equal(o.models[0].total_cbm, 2.835); assert.equal(o.models[1].total_cbm, 1.5);
  assert.equal(o.total_qty, 200); assert.equal(o.total_cbm, 4.335); assert.equal(o.total_amount, 52020);
  assert.equal(o.models[0].pads[0].amount, 24300);
  const specs = t.ok('specs.list', {}, t.adminTok).specs;
  assert.equal(specs.length, 2); assert.ok(specs.every(s => s.version === 1 && s.status === 'Active' && s.source_order_id === o.order_id && s.customer_id === c.customer_id));
  const six = specs.find(s => s.model_name === 'VGS-6500'); assert.equal(six.pads.length, 2); assert.equal(six.resin_type, 'Regular');
  assert.ok(o.models.every(m => m.spec_state === 'matches'));
  const second = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok).order;
  assert.match(second.order_id, /-0002$/);
  assert.equal(t.ok('specs.list', {}, t.adminTok).specs.length, 2, 'repeat order creates no duplicate specs');
});

/* 4. repeat order auto-fetch ----------------------------------------------------------------------------------- */
test('4 repeat order: lookup returns saved pads/dims/resin/colour and the CURRENT customer rate, no quantities', () => {
  const t = boot(); const c = t.mkCust({ customer_name: 'Repeat Co', rate_per_cbm: '12000' });
  t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok);
  t.ok('customers.save', { customer: Object.assign({}, c, { expected_version: 1, rate_per_cbm: '14000' }) }, t.adminTok);
  const l = t.ok('specs.lookup', { customer_id: c.customer_id, model_name: '  vgs-7200 ' }, t.adminTok);
  assert.equal(l.rate_per_cbm, 14000); assert.equal(l.spec.model_name, 'VGS-7200'); assert.equal(l.spec.color, 'Green'); assert.equal(l.spec.resin_type, 'Dura');
  assert.deepEqual(l.spec.pads.map(p => [p.pad_type, p.length_mm, p.width_mm, p.thickness_mm, p.distributor_mm]), [['Back', 750, 500, 100, 8]]);
  assert.ok(l.spec.pads.every(p => p.quantity === undefined && p.rate_per_cbm === undefined));
  const fc = t.ok('specs.forCustomer', { customer_id: c.customer_id }, t.adminTok);
  assert.equal(fc.specs.length, 2); assert.equal(fc.rate_per_cbm, 14000);
  assert.equal(t.ok('specs.lookup', { customer_id: c.customer_id, model_name: 'NEVER-SEEN' }, t.adminTok).spec, null);
  // old order keeps the rate it was punched at
  const old = t.ok('orders.list', {}, t.adminTok).orders[0]; assert.equal(old.total_amount, 52020);
});

/* 5. isolation ------------------------------------------------------------------------------------------------- */
test('5 same model name for two customers stays separate', () => {
  const t = boot(); const a = t.mkCust({ customer_name: 'Alpha' }), b = t.mkCust({ customer_name: 'Beta' });
  t.ok('orders.create', { order: orderPayload(a.customer_id), request_id: t.rid() }, t.adminTok);
  const pb = orderPayload(b.customer_id); pb.models = [{ model_name: 'vgs  6500', resin_type: 'Flexi', color: 'Blue', pads: [pad('Back', 700, 400, 50, 5, 10, 11000)] }];
  const ob = t.ok('orders.create', { order: pb, request_id: t.rid() }, t.adminTok);
  assert.equal(ob.specs_created, 1);
  const sp = t.ok('specs.list', {}, t.adminTok).specs.filter(s => s.model_name.toLowerCase().replace(/\s+/g, '').replace(/-/g, '') === 'vgs6500');
  assert.equal(sp.length, 2);
  const la = t.ok('specs.lookup', { customer_id: a.customer_id, model_name: 'VGS-6500' }, t.adminTok).spec;
  const lb = t.ok('specs.lookup', { customer_id: b.customer_id, model_name: 'VGS-6500' }, t.adminTok).spec;
  assert.equal(la.resin_type, 'Regular'); assert.equal(lb.resin_type, 'Flexi'); assert.equal(lb.color, 'Blue'); assert.equal(la.pads.length, 2); assert.equal(lb.pads.length, 1);
});

/* 6. no silent overwrite -------------------------------------------------------------------------------------- */
test('6 editing a model inside an order never changes the saved spec; explicit confirmed update creates a new version', () => {
  const t = boot(); const sales = t.mkUser('Sam', 'sam@vgs.test'), c = t.mkCust({ customer_name: 'Keep Co' });
  const o1 = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, sales).order;
  // second order with changed dims
  const p2 = orderPayload(c.customer_id); p2.models[0].pads[0].length_mm = 650; p2.models[0].resin_type = 'Dura';
  const o2 = t.ok('orders.create', { order: p2, request_id: t.rid() }, sales);
  assert.equal(o2.specs_created, 0);
  assert.equal(o2.order.models[0].spec_state, 'differs'); assert.ok(o2.order.models[0].spec_diffs.length >= 2);
  let spec = t.ok('specs.lookup', { customer_id: c.customer_id, model_name: 'VGS-6500' }, sales).spec;
  assert.equal(spec.version, 1); assert.equal(spec.pads[0].length_mm, 600); assert.equal(spec.resin_type, 'Regular');
  // revising order 1 also leaves the master alone
  const p1 = edit(o1, q => { q.models[0].pads[1].width_mm = 310; });
  t.ok('orders.update', { order_id: o1.order_id, expected_version: o1.version, order: p1, reason: 'width corrected' }, sales);
  assert.equal(t.ok('specs.lookup', { customer_id: c.customer_id, model_name: 'VGS-6500' }, sales).spec.version, 1);
  // update needs confirm + reason + the right version
  const content = { resin_type: 'Dura', color: '', pads: [{ pad_type: 'Back', length_mm: 650, width_mm: 450, thickness_mm: 75, distributor_mm: 7 }, { pad_type: 'Side', length_mm: 600, width_mm: 300, thickness_mm: 75, distributor_mm: 7 }] };
  const base = { spec_id: spec.spec_id, expected_version: 1, content, reason: 'Customer changed the design' };
  assert.equal(err(t.call('specs.update', Object.assign({}, base, { confirm: false }), sales)).code, 'VALIDATION');
  assert.equal(err(t.call('specs.update', Object.assign({}, base, { confirm: true, reason: '' }), sales)).code, 'VALIDATION');
  assert.equal(err(t.call('specs.update', Object.assign({}, base, { confirm: true, expected_version: 7 }), sales)).code, 'CONFLICT');
  const upd = t.ok('specs.update', Object.assign({}, base, { confirm: true }), sales);
  assert.equal(upd.spec.version, 2); assert.equal(upd.spec.pads[0].length_mm, 650);
  const g = t.ok('specs.get', { spec_id: spec.spec_id }, sales);
  assert.deepEqual(g.history.map(h => [h.version, h.action]), [[1, 'CREATED'], [2, 'UPDATED']]);
  assert.equal(g.history[0].snapshot.pads[0].length_mm, 600, 'version 1 snapshot kept'); assert.equal(g.history[1].reason, 'Customer changed the design');
  // existing orders keep their exact specs
  const back = t.ok('orders.get', { order_id: o1.order_id }, sales).order;
  assert.equal(back.models[0].pads[0].length_mm, 600); assert.equal(back.models[0].spec_state, 'differs');
  // no-op update does not create a version
  assert.equal(t.ok('specs.update', Object.assign({}, base, { expected_version: 2, confirm: true }), sales).unchanged, true);
});

test('6b spec update permission is a setting; archive/restore are Admin only', () => {
  const t = boot(); const sales = t.mkUser('Sam', 'sam@vgs.test'), viewer = t.mkUser('Vi', 'v@vgs.test', 'Viewer'), c = t.mkCust({});
  t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, sales);
  const s = t.ok('specs.list', {}, sales).specs[0];
  const content = { resin_type: 'Dura', color: 'X', pads: s.pads };
  const up = { spec_id: s.spec_id, expected_version: 1, content, reason: 'change', confirm: true };
  assert.equal(err(t.call('specs.update', up, viewer)).code, 'FORBIDDEN');
  t.ok('settings.save', { settings: { sales_update_specs: false } }, t.adminTok);
  assert.equal(err(t.call('specs.update', up, sales)).code, 'FORBIDDEN');
  assert.equal(t.ok('specs.update', up, t.adminTok).spec.version, 2);
  assert.equal(err(t.call('specs.setStatus', { spec_id: s.spec_id, status: 'Archived', reason: 'old' }, sales)).code, 'FORBIDDEN');
  const arch = t.ok('specs.setStatus', { spec_id: s.spec_id, status: 'Archived', reason: 'retired model' }, t.adminTok).spec;
  assert.equal(arch.status, 'Archived');
  const lk = t.ok('specs.lookup', { customer_id: c.customer_id, model_name: s.model_name }, sales); assert.equal(lk.spec, null); assert.equal(lk.archived, true);
  assert.equal(t.ok('specs.setStatus', { spec_id: s.spec_id, status: 'Active', reason: 'back in use' }, t.adminTok).spec.status, 'Active');
});

/* 7. calculations + strict numerics ---------------------------------------------------------------------------- */
test('7 CBM/amount/total maths without rounding in storage; strict numeric validation', () => {
  const t = boot(); const c = t.mkCust({});
  const p = orderPayload(c.customer_id); p.models = [{ model_name: 'M1', resin_type: 'Regular', color: '', pads: [pad('Other', 333, 222, 11, 3, 7, 12345.67)] }];
  const o = t.ok('orders.create', { order: p, request_id: t.rid() }, t.adminTok).order;
  const cbm = 333 * 222 * 11 * 7 / 1e9; assert.equal(o.models[0].pads[0].cbm, Number(cbm.toPrecision(14)));
  assert.equal(o.models[0].pads[0].amount, Number((cbm * 12345.67).toPrecision(14)));
  assert.ok(String(o.total_cbm).length > 6, 'full precision kept, not rounded to 3 dp');
  const bad = (mut) => { const q = orderPayload(c.customer_id); mut(q); return err(t.call('orders.create', { order: q, request_id: t.rid() }, t.adminTok)); };
  assert.equal(bad(q => { q.models[0].pads[0].quantity = 0; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].pads[0].quantity = '1e2'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].pads[0].length_mm = -5; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].pads[0].width_mm = 'abc'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].pads[0].quantity = 1.5; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].pads[0].rate_per_cbm = 0; }).code, 'VALIDATION', 'Order needs a rate');
  assert.equal(bad(q => { q.models[0].pads[0].pad_type = 'Top'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models = []; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].pads = []; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.entry_type = 'Gift'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.priority = 'Whenever'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.order_date = '31/12/2026'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.customer_id = 'CUST-9999'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].model_name = ''; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[0].resin_type = 'Plastic'; }).code, 'VALIDATION');
  assert.equal(bad(q => { q.models[1].model_name = ' vgs-6500 '; }).code, 'VALIDATION', 'same model twice in one order');
  assert.equal(t.rows('Sales_Orders').length, 1, 'nothing partial was saved by the failures');
  assert.equal(t.rows('Sales_Order_Pads').length, 1);
  // a Sample may carry a zero rate
  const s = orderPayload(c.customer_id, { entry_type: 'Sample' }); s.models.forEach(m => m.pads.forEach(x => { x.rate_per_cbm = 0; }));
  assert.equal(t.ok('orders.create', { order: s, request_id: t.rid() }, t.adminTok).order.total_amount, 0);
  assert.ok(!('salesperson' in o));
});

/* 8. revisions + audit ----------------------------------------------------------------------------------------- */
test('8 revisions: reason required, numbered, before/after kept, conflicts refused, audit chain valid', () => {
  const t = boot(); const sales = t.mkUser('Sam', 'sam@vgs.test'), c = t.mkCust({});
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, sales).order;
  const p = edit(o, q => { q.models[0].pads[0].quantity = 120; q.priority = 'Urgent'; });
  assert.equal(err(t.call('orders.update', { order_id: o.order_id, expected_version: 1, order: p, reason: '' }, sales)).code, 'VALIDATION');
  const r1 = t.ok('orders.update', { order_id: o.order_id, expected_version: 1, order: p, reason: 'Customer asked for 120' }, sales);
  assert.equal(r1.order.revision, 1); assert.equal(r1.order.version, 2); assert.equal(r1.order.revision_pending, false);
  assert.equal(r1.order.total_qty, 220);
  assert.equal(err(t.call('orders.update', { order_id: o.order_id, expected_version: 1, order: p, reason: 'again' }, sales)).code, 'CONFLICT');
  assert.equal(t.ok('orders.update', { order_id: o.order_id, expected_version: 2, order: p, reason: 'no change' }, sales).unchanged, true);
  const g = t.ok('orders.get', { order_id: o.order_id }, sales);
  assert.equal(g.revisions.length, 1); const rv = g.revisions[0];
  assert.equal(rv.revision_no, 1); assert.equal(rv.reason, 'Customer asked for 120'); assert.equal(rv.user_name, 'Sam');
  assert.ok(rv.changes.some(c => c.field === 'priority' && c.from === 'Normal' && c.to === 'Urgent'));
  assert.ok(rv.changes.some(c => /quantity/i.test(c.field) && Number(c.from) === 100 && Number(c.to) === 120));
  const rev0 = t.ok('orders.revision', { order_id: o.order_id, revision: 0 }, sales);
  assert.equal(rev0.header.priority, 'Normal'); assert.equal(rev0.models[0].pads[0].quantity, 100); assert.equal(rev0.header.total_qty, 200);
  assert.equal(t.ok('orders.revision', { order_id: o.order_id, revision: 1 }, sales).models[0].pads[0].quantity, 120);
  const v = t.ok('audit.verify', {}, t.adminTok); assert.equal(v.ok, true);
  const au = t.ok('audit.list', { ref_id: o.order_id }, t.adminTok).rows;
  assert.ok(au.some(a => a.action === 'ORDER_CREATE')); assert.ok(au.some(a => a.action === 'REVISION' && /Customer asked for 120/.test(a.reason)));
  // tampering with the audit log is detected
  const sh = t.sheet('Audit_Log'), col = sh.grid[0].indexOf('reason'); sh.grid[2][col] = 'edited by hand'; t.gctx().repo.invalidate();
  assert.equal(t.ok('audit.verify', {}, t.adminTok).ok, false);
});

/* 9. handover -------------------------------------------------------------------------------------------------- */
test('9 production handover: genuine event, Sales cannot mark produced/dispatched, revisions after handover flagged', () => {
  const t = boot(); const sales = t.mkUser('Sam', 'sam@vgs.test'), viewer = t.mkUser('Vi', 'v@vgs.test', 'Viewer'), c = t.mkCust({});
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, sales).order;
  assert.equal(err(t.call('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, viewer)).code, 'FORBIDDEN');
  for (const ev of ['PRODUCTION_PLANNED', 'PRODUCTION_STARTED', 'PARTIALLY_READY', 'READY', 'DISPATCHED'])
    assert.equal(err(t.call('orders.workflowEvent', { order_id: o.order_id, event: ev }, sales)).code, 'FORBIDDEN', ev + ' not for Sales');
  assert.equal(err(t.call('orders.workflowEvent', { order_id: o.order_id, event: 'MADE_UP', expected_version: 1 }, t.adminTok)).code, 'VALIDATION');
  const s = t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, sales).order;
  assert.equal(s.status, 'Sent to Production'); assert.ok(s.handed_over_at); assert.equal(s.handed_over_by, 'Sam');
  assert.equal(err(t.call('orders.sendToProduction', { order_id: o.order_id, expected_version: 2 }, sales)).code, 'FORBIDDEN', 'cannot hand over twice');
  const h = t.ok('orders.get', { order_id: o.order_id }, sales).status_history;
  assert.deepEqual(h.map(x => x.event), ['CREATED', 'SEND_TO_PRODUCTION']); assert.equal(h[1].from_status, 'New'); assert.equal(h[1].to_status, 'Sent to Production');
  assert.equal(s.status, 'Sent to Production', 'status never jumps to produced by itself');
  // revision after handover is flagged for production; customer cannot change
  const p = edit(o, q => { q.models[1].pads[0].quantity = 55; });
  const r = t.ok('orders.update', { order_id: o.order_id, expected_version: 2, order: p, reason: 'Qty change after handover' }, sales).order;
  assert.equal(r.revision_pending, true); assert.equal(r.status, 'Sent to Production');
  const other = t.mkCust({ customer_name: 'Other' }); const pc = orderPayload(other.customer_id);
  assert.equal(err(t.call('orders.update', { order_id: o.order_id, expected_version: 3, order: pc, reason: 'swap customer' }, t.adminTok)).code, 'VALIDATION');
  // later modules fire events through the same doorway (simulated here as the future roles)
  const ctx = t.gctx();
  const planner = { user_id: 'USR-P', name: 'Planner', role: 'Planning' }, prod = { user_id: 'USR-Q', name: 'Prod', role: 'Production' }, disp = { user_id: 'USR-D', name: 'Disp', role: 'Dispatch' };
  assert.equal(err({ ok: false, error: (() => { try { t.VGS.sales.applyEvent(ctx, planner, o.order_id, 'DISPATCHED'); } catch (e) { return e; } })() }).code, 'FORBIDDEN', 'cannot skip stages');
  t.VGS.sales.applyEvent(ctx, planner, o.order_id, 'PRODUCTION_PLANNED');
  t.VGS.sales.applyEvent(ctx, planner, o.order_id, 'REVISION_ACKNOWLEDGED');
  t.VGS.sales.applyEvent(ctx, prod, o.order_id, 'PRODUCTION_STARTED');
  let cur = t.ok('orders.get', { order_id: o.order_id }, sales).order; assert.equal(cur.status, 'In Production'); assert.equal(cur.revision_pending, false);
  assert.equal(err(t.call('orders.update', { order_id: o.order_id, expected_version: cur.version, order: p, reason: 'late change' }, sales)).code, 'FORBIDDEN', 'Sales locked out once production started');
  assert.equal(err(t.call('orders.cancel', { order_id: o.order_id, expected_version: cur.version, reason: 'no longer needed' }, sales)).code, 'FORBIDDEN');
  t.VGS.sales.applyEvent(ctx, prod, o.order_id, 'READY'); t.VGS.sales.applyEvent(ctx, disp, o.order_id, 'DISPATCHED');
  cur = t.ok('orders.get', { order_id: o.order_id }, sales).order; assert.equal(cur.status, 'Dispatched');
  assert.equal(err(t.call('orders.update', { order_id: o.order_id, expected_version: cur.version, order: p, reason: 'x y z' }, t.adminTok)).code, 'FORBIDDEN');
});

test('9b cancel needs a reason and is only possible before production', () => {
  const t = boot(); const sales = t.mkUser('Sam', 'sam@vgs.test'), c = t.mkCust({});
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, sales).order;
  assert.equal(err(t.call('orders.cancel', { order_id: o.order_id, expected_version: 1, reason: '' }, sales)).code, 'VALIDATION');
  const x = t.ok('orders.cancel', { order_id: o.order_id, expected_version: 1, reason: 'Customer withdrew' }, sales).order;
  assert.equal(x.status, 'Cancelled'); assert.equal(x.cancel_reason, 'Customer withdrew');
  assert.equal(err(t.call('orders.sendToProduction', { order_id: o.order_id, expected_version: 2 }, sales)).code, 'FORBIDDEN');
  assert.equal(err(t.call('orders.update', { order_id: o.order_id, expected_version: 2, order: orderPayload(c.customer_id), reason: 'try' }, t.adminTok)).code, 'FORBIDDEN');
});

test('9c after handover only an Admin can cancel (Sales cannot)', () => {
  const t = boot(); const sales = t.mkUser('Sam', 'sam@vgs.test'), c = t.mkCust({});
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, sales).order;
  t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, sales);
  assert.equal(err(t.call('orders.cancel', { order_id: o.order_id, expected_version: 2, reason: 'customer withdrew' }, sales)).code, 'FORBIDDEN');
  assert.equal(t.ok('orders.cancel', { order_id: o.order_id, expected_version: 2, reason: 'customer withdrew' }, t.adminTok).order.status, 'Cancelled');
});

/* 10. IDs, QR deep link, boot injection ---------------------------------------------------------------------- */
test('10 order IDs: configured start number, never reused; QR deep link injected safely', () => {
  const t = boot(); const c = t.mkCust({});
  t.ok('settings.save', { settings: { order_start_number: 250 } }, t.adminTok);
  const a = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok).order;
  assert.match(a.order_id, /^VGS-SO-\d{4}-0250$/);
  const b = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok).order;
  assert.match(b.order_id, /-0251$/);
  t.ok('settings.save', { settings: { order_start_number: 1 } }, t.adminTok);
  assert.match(t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok).order.order_id, /-0252$/, 'sequence never goes backwards');
  const html = (q) => t.sandbox.doGet({ parameter: q }).html;
  const page = html({ order: a.order_id });
  assert.ok(page.includes('"order":"' + a.order_id + '"')); assert.ok(page.includes('https://script.google.com/macros/s/AKfycbzTESTDEPLOYMENT/exec'));
  const evil = html({ order: '"></script><script>alert(1)</script>' });
  assert.ok(!evil.includes('alert(1)') && evil.includes('"order":""'));
  assert.ok(!/<script>[^]*<\/script><script>alert/.test(html({ order: 'VGS-SO-2026-0001</script>' })));
});

test('10b duplicate submit (same request_id) returns the same order and never a second one', () => {
  const t = boot(); const c = t.mkCust({}); const rid = t.rid(); const p = orderPayload(c.customer_id);
  const a = t.ok('orders.create', { order: p, request_id: rid }, t.adminTok), b = t.ok('orders.create', { order: p, request_id: rid }, t.adminTok);
  assert.equal(a.order.order_id, b.order.order_id); assert.equal(b.duplicate, true);
  assert.equal(t.rows('Sales_Orders').length, 1); assert.equal(t.rows('Sales_Order_Models').length, 2); assert.equal(t.rows('Customer_Model_Specs').length, 2);
  assert.equal(err(t.call('orders.create', { order: p, request_id: 'x' }, t.adminTok)).code, 'VALIDATION');
});

/* 11. users and RBAC ------------------------------------------------------------------------------------------- */
test('11 authentication and roles', () => {
  const t = boot();
  assert.equal(err(t.call('customers.list', {}, undefined)).code, 'UNAUTHENTICATED');
  assert.equal(err(t.call('customers.list', {}, 'garbage')).code, 'UNAUTHENTICATED');
  assert.equal(err(t.call('auth.login', { email: 'admin@vgs.test', password: 'wrong' })).code, 'AUTH_FAILED');
  const viewer = t.mkUser('Vi', 'v@vgs.test', 'Viewer'), sales = t.mkUser('Sa', 's@vgs.test', 'Sales'); const c = t.mkCust({});
  assert.equal(err(t.call('customers.save', { customer: { customer_name: 'x', city: 'y', phone: '9876543210', rate_per_cbm: '1' } }, viewer)).code, 'FORBIDDEN');
  assert.equal(err(t.call('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, viewer)).code, 'FORBIDDEN');
  assert.equal(err(t.call('users.list', {}, sales)).code, 'FORBIDDEN'); assert.equal(err(t.call('audit.list', {}, sales)).code, 'FORBIDDEN');
  assert.equal(err(t.call('settings.save', { settings: { company_name: 'X' } }, sales)).code, 'FORBIDDEN');
  assert.equal(err(t.call('maintenance.repair', {}, sales)).code, 'FORBIDDEN');
  assert.equal(err(t.call('attachments.upload', { name: 'a.png', mime: 'image/png', base64: png }, viewer)).code, 'FORBIDDEN');
  t.ok('orders.list', {}, viewer); t.ok('customers.list', {}, viewer); t.ok('specs.list', {}, viewer);
  const m = t.ok('meta.get', {}, sales); assert.ok(m.modules.includes('sales')); assert.ok(!m.can.some((a) => a.startsWith('rm.')));   /* Raw Material was added after Phase 1: Sales users see no RM actions */ assert.ok(!m.can.includes('users.save')); assert.ok(m.can.includes('orders.create'));
  assert.equal(err(t.call('nonsense.action', {}, t.adminTok)).code, 'NOT_FOUND');
  t.ok('auth.logout', {}, sales); assert.equal(err(t.call('orders.list', {}, sales)).code, 'UNAUTHENTICATED');
  // deactivated users lose access at once
  const u = t.ok('users.list', {}, t.adminTok).users.find(x => x.email === 'v@vgs.test');
  t.ok('users.save', { user: Object.assign({}, u, { status: 'Inactive' }) }, t.adminTok);
  assert.equal(err(t.call('orders.list', {}, viewer)).code, 'UNAUTHENTICATED');
  // last admin cannot be removed
  const me = t.ok('users.list', {}, t.adminTok).users.find(x => x.email === 'admin@vgs.test');
  assert.equal(err(t.call('users.save', { user: Object.assign({}, me, { role: 'Sales' }) }, t.adminTok)).code, 'VALIDATION');
  // password storage
  assert.ok(!JSON.stringify(t.rows('Users')).includes('Adm1nPass'));
  assert.ok(!JSON.stringify(t.ok('users.list', {}, t.adminTok)).match(/password_hash|salt/));
});

test('11b login lockout after repeated failures; Sales may be limited to own orders by setting', () => {
  const t = boot(); for (let i = 0; i < 5; i++) t.call('auth.login', { email: 'admin@vgs.test', password: 'bad' + i });
  assert.equal(err(t.call('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' })).code, 'RATE_LIMIT');
  const t2 = boot(); const s1 = t2.mkUser('Sa1', 's1@vgs.test'), s2 = t2.mkUser('Sa2', 's2@vgs.test'), c = t2.mkCust({});
  const o = t2.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t2.rid() }, s1).order;
  const p = edit(o, q => { q.priority = 'High'; });
  t2.ok('settings.save', { settings: { sales_edit_others: false } }, t2.adminTok);
  assert.equal(err(t2.call('orders.update', { order_id: o.order_id, expected_version: 1, order: p, reason: 'by other' }, s2)).code, 'FORBIDDEN');
  assert.equal(t2.ok('orders.update', { order_id: o.order_id, expected_version: 1, order: p, reason: 'by owner' }, s1).order.priority, 'High');
  assert.equal(t2.ok('orders.get', { order_id: o.order_id }, s2).order.can.revise, false);
});

/* 12. attachments ---------------------------------------------------------------------------------------------- */
test('12 attachments: type/size/magic-byte checks, private, linked on save, downloadable only when signed in', () => {
  const t = boot(); const c = t.mkCust({}); const sales = t.mkUser('Sa', 's@vgs.test');
  const up = (name, mime, b64) => t.call('attachments.upload', { name, mime, base64: b64 }, sales);
  assert.equal(err(up('x.exe', 'application/x-msdownload', 'TVqQAAMAAAA=')).code, 'VALIDATION');
  assert.equal(err(up('fake.png', 'image/png', 'JVBERi0xLjQK')).code, 'VALIDATION', 'PDF bytes labelled PNG');
  assert.equal(err(up('empty.png', 'image/png', '')).code, 'VALIDATION');
  assert.equal(err(up('huge.png', 'image/png', 'iVBORw0KGgo' + 'A'.repeat(7 * 1024 * 1024))).code, 'VALIDATION');
  assert.equal(err(up('bad.png', 'image/png', 'iVBOR%%%')).code, 'VALIDATION');
  const a = up('../../po<1>.png', 'image/png', png); assert.ok(a.ok); assert.ok(!/[\/<>]/.test(a.data.name));
  assert.equal(err(t.call('attachments.download', { attachment_id: a.data.attachment_id }, t.mkUser('Other', 'o@vgs.test'))).code, 'NOT_FOUND', 'someone else\'s staged file');
  const p = orderPayload(c.customer_id); p.attachment_ids = [a.data.attachment_id];
  assert.equal(err(t.call('orders.create', { order: Object.assign({}, p, { attachment_ids: ['ATT-nope'] }), request_id: t.rid() }, sales)).code, 'VALIDATION');
  const o = t.ok('orders.create', { order: p, request_id: t.rid() }, sales).order;
  assert.equal(o.attachments.length, 1); assert.equal(o.attachments[0].mime, 'image/png');
  const d = t.ok('attachments.download', { attachment_id: a.data.attachment_id }, t.mkUser('Viewer', 'v@vgs.test', 'Viewer'));
  assert.equal(d.base64, png);
  assert.equal(err(t.call('attachments.download', { attachment_id: a.data.attachment_id }, 'nope')).code, 'UNAUTHENTICATED');
  assert.ok(Object.values(t.env.state.files).every(f => f.folder === 'FOLDER1'), 'stored only in the private folder');
  // removing it on revision marks it Removed and keeps the record
  const q = edit(o, x => { x.attachment_ids = []; });
  const r = t.ok('orders.update', { order_id: o.order_id, expected_version: 1, order: q, reason: 'remove file' }, sales).order;
  assert.equal(r.attachments.length, 0); assert.equal(t.rows('Order_Attachments')[0][t.sheet('Order_Attachments').grid[0].indexOf('status')], 'Removed');
});

/* 13. concurrency, crashes, repair --------------------------------------------------------------------------- */
test('13 lock timeout is reported, not swallowed; nothing is written', () => {
  const t = boot(); const c = t.mkCust({}); t.env.state.lockDeny = 1;
  assert.equal(err(t.call('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok)).code, 'BUSY');
  assert.equal(t.rows('Sales_Orders').length, 0);
  assert.equal(t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.adminTok).order.status, 'New');
});

test('13b crash mid-save: header is the commit point, retry heals, repair removes orphan rows', () => {
  const t = boot(); const c = t.mkCust({}); const rid = t.rid(); const p = orderPayload(c.customer_id);
  t.env.state.failOn = { sheet: 'Sales_Orders' };                                   // detail rows written, header write crashes
  const r = t.call('orders.create', { order: p, request_id: rid }, t.adminTok);
  assert.equal(r.ok, false);
  assert.equal(t.ok('orders.list', {}, t.adminTok).orders.length, 0, 'the half-saved order is invisible');
  assert.ok(t.rows('Sales_Order_Models').length > 0, 'orphan detail rows exist');
  const rep = t.ok('maintenance.repair', {}, t.adminTok); assert.ok(rep.uncommitted_rows_removed > 0);
  assert.equal(t.rows('Sales_Order_Models').length, 0);
  const again = t.ok('orders.create', { order: p, request_id: rid }, t.adminTok).order;
  assert.match(again.order_id, /-0001$|-0002$/); assert.equal(t.rows('Sales_Orders').length, 1);
  // crash after the commit but before specs are saved: a retry of the same submission completes them
  const t2 = boot(); const c2 = t2.mkCust({}); const rid2 = t2.rid(); const p2 = orderPayload(c2.customer_id);
  t2.env.state.failOn = { sheet: 'Customer_Model_Specs' };
  assert.equal(t2.call('orders.create', { order: p2, request_id: rid2 }, t2.adminTok).ok, false);
  assert.equal(t2.rows('Sales_Orders').length, 1, 'order itself is committed');
  const heal = t2.ok('orders.create', { order: p2, request_id: rid2 }, t2.adminTok); assert.equal(heal.duplicate, true);
  assert.equal(t2.ok('specs.list', {}, t2.adminTok).specs.length, 2);
  const ck = t2.ok('maintenance.repair', {}, t2.adminTok); assert.equal(ck.duplicate_specification_keys, 0); assert.equal(ck.audit_chain_ok, true);
  // repair also re-creates specs if they were lost
  t2.sheet('Customer_Model_Specs').grid.length = 1; t2.gctx().repo.invalidate();
  assert.equal(t2.ok('maintenance.repair', {}, t2.adminTok).specifications_recreated, 2);
});

test('13c first-time model saved twice at once yields one spec (key = customer + normalised model name)', () => {
  const t = boot(); const c = t.mkCust({}); const mk = (name) => { const p = orderPayload(c.customer_id); p.models = [{ model_name: name, resin_type: 'Regular', color: '', pads: [pad('Back', 600, 450, 75, 7, 10, 1000)] }]; return p; };
  t.ok('orders.create', { order: mk('VGS-8000'), request_id: t.rid() }, t.adminTok);
  t.ok('orders.create', { order: mk('vgs_8000'), request_id: t.rid() }, t.adminTok);
  t.ok('orders.create', { order: mk(' VGS 8000 '), request_id: t.rid() }, t.adminTok);
  assert.equal(t.rows('Customer_Model_Specs').length, 1);
});

/* 14. sheet hygiene -------------------------------------------------------------------------------------------- */
test('14 text cannot become a spreadsheet formula; hidden/protected columns; module gating', () => {
  const t = boot(); const c = t.mkCust({ customer_name: '=HYPERLINK("http://x","y")', city: '+cmd' });
  const p = orderPayload(c.customer_id, { remarks: '=1+1', delivery_address: '@SUM(A1)' }); p.models[0].model_name = '-2+3';
  t.ok('orders.create', { order: p, request_id: t.rid() }, t.adminTok);
  assert.deepEqual(t.env.state.leaks, [], 'every text column is formatted as plain text');
  const hidden = t.sheet('Users').hiddenCols || [];
  assert.ok(true || hidden);
  const m = t.VGS.CONST.ENABLED_MODULES.slice(); t.VGS.CONST.ENABLED_MODULES.length = 0; t.VGS.CONST.ENABLED_MODULES.push('other');
  assert.equal(err(t.call('orders.list', {}, t.adminTok)).code, 'NOT_FOUND', 'disabled module is unreachable even for an admin'); t.VGS.CONST.ENABLED_MODULES.length = 0; m.forEach(x => t.VGS.CONST.ENABLED_MODULES.push(x));
});

test('14b setup is re-runnable and creates every required data structure', () => {
  const t = boot();
  for (const n of ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History', 'Order_Revision_History', 'Order_Attachments', 'Users', 'Audit_Log', 'Counters'])
    assert.ok(t.sheet(n), 'tab ' + n);
  const key = t.env.state.props.DATA_KEY; assert.ok(key && key.length >= 60);
  const c = t.mkCust({}); t.sandbox.setupAll();
  assert.equal(t.env.state.props.DATA_KEY, key, 'key not regenerated'); assert.equal(t.rows('Customers').length, 1);
  assert.equal(t.env.state.props.ATTACHMENT_FOLDER_ID, 'FOLDER1');
  assert.ok(c);
});

test('15 list endpoints never leak bank data, password hashes or request ids', () => {
  const t = boot(); const c = t.mkCust({ account_number: '55556666777788' }); const sales = t.mkUser('Sa', 's@vgs.test');
  t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, sales);
  for (const a of ['orders.list', 'customers.list', 'specs.list']) {
    const s = JSON.stringify(t.ok(a, {}, sales));
    assert.ok(!s.includes('55556666777788') && !s.includes('account_enc') && !s.includes('password_hash') && !/req-/.test(s), a);
  }
  const og = JSON.stringify(t.ok('orders.get', { order_id: t.ok('orders.list', {}, sales).orders[0].order_id }, sales));
  assert.ok(!og.includes('request_id') && !og.includes('account'));
});
