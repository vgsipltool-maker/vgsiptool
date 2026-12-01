/* Sales bulk soft-deletion (Customer List, Party-Wise Model Specifications): permission, soft-delete, audit, restore. */
const test = require('node:test'); const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

function world() {
  const t = boot(); const S = t.adminTok;
  const codeFrom = (email) => { const m = (t.env.state.mails || []).filter((x) => x.to === email).pop(); return /code: (\S+)/.exec(m.body)[1]; };
  const mk = (name, email, perms, role) => { t.ok('access.users.invite', { user: { name, email, role: role || 'Viewer', designation: 'Operator' }, perms }, S); return t.ok('auth.activate', { email, code: codeFrom(email), password: 'Worker123' }).token; };
  const objs = (n) => { const g = t.env.ss.getSheetByName(n).grid, h = g[0]; return g.slice(1).filter((r) => r.some((x) => x !== '')).map((r) => { const o = {}; h.forEach((k, i) => { o[k] = r[i]; }); return o; }); };
  return Object.assign(t, { S, mk, rows: objs });
}
const R = (reason) => ({ reason: reason || 'duplicate entry', confirm: true });

test('BD1 only an explicit delete grant (or the Super Admin) can delete; Admin role alone cannot', () => {
  const t = world(); const c = t.mkCust({});
  const viewer = t.mk('Vi', 'vi@vgs.test', { 'sales.customers': 'vce' }), deleter = t.mk('De', 'de@vgs.test', { 'sales.customers': 'vd', 'sales.specs': 'vd' }), legacyAdmin = t.mkUser('Ad', 'ad@vgs.test', 'Admin');
  [viewer, legacyAdmin].forEach((tok) => { assert.equal(t.call('customers.delete', Object.assign({ ids: [c.customer_id] }, R()), tok).error.code, 'FORBIDDEN'); assert.equal(t.call('specs.delete', Object.assign({ ids: ['x'] }, R()), tok).error.code, 'FORBIDDEN'); });
  assert.equal(t.ok('customers.list', {}, t.S).customers.length, 1, 'nothing deleted by refused calls');
  assert.deepEqual(t.ok('customers.delete', Object.assign({ ids: [c.customer_id] }, R()), deleter).deleted, [c.customer_id]);
  // restore and the deleted list are Super Admin only, even for a user who may delete
  assert.equal(t.call('customers.restore', Object.assign({ ids: [c.customer_id] }, R()), deleter).error.code, 'FORBIDDEN');
  assert.equal(t.call('deleted.list', { entity: 'customers' }, deleter).error.code, 'FORBIDDEN');
  assert.equal(t.call('deleted.list', { entity: 'customers' }, t.S).ok, true);
});

test('BD2 customer bulk delete: validation, soft delete, orders kept, audit, restore', () => {
  const t = world(); const a = t.mkCust({ customer_name: 'Alpha Coolers' }), b = t.mkCust({ customer_name: 'Beta Coolers' }), c = t.mkCust({ customer_name: 'Gamma Coolers' });
  t.ok('orders.create', { order: orderPayload(a.customer_id), request_id: t.rid() }, t.adminTok);
  const del = (p) => t.call('customers.delete', p, t.S);
  assert.equal(del({ ids: [], reason: 'x y z', confirm: true }).error.code, 'VALIDATION');
  assert.equal(del({ ids: [a.customer_id], reason: '', confirm: true }).error.code, 'VALIDATION', 'reason required');
  assert.equal(del({ ids: [a.customer_id], reason: 'cleanup' }).error.code, 'VALIDATION', 'confirm required');
  const lst = t.ok('customers.list', {}, t.S).customers; assert.equal(lst.find((x) => x.customer_id === a.customer_id).order_count, 1);
  const r = t.ok('customers.delete', { ids: [a.customer_id, b.customer_id, a.customer_id, 'CUST-9999'], reason: 'Duplicate parties', confirm: true }, t.S);
  assert.deepEqual(r.deleted.sort(), [a.customer_id, b.customer_id].sort()); assert.equal(r.skipped.length, 1); assert.match(r.batch_ref, /^DEL/);
  assert.deepEqual(t.ok('customers.list', {}, t.S).customers.map((x) => x.customer_id), [c.customer_id], 'deleted customers leave the list');
  assert.equal(t.rows('Customers').length, 3, 'rows are never erased'); assert.equal(t.rows('Sales_Orders').length, 1, 'orders are untouched');
  const row = t.rows('Customers').find((x) => x.customer_id === a.customer_id); assert.equal(row.is_deleted, 'Y'); assert.equal(row.delete_reason, 'Duplicate parties'); assert.equal(row.delete_batch, r.batch_ref); assert.ok(row.deleted_by); assert.ok(row.deleted_at);
  const log = t.rows('Deletion_Log').filter((x) => x.record_id === a.customer_id); assert.equal(log.length, 1); assert.equal(log[0].batch_ref, r.batch_ref); assert.equal(log[0].new_status, 'Deleted'); assert.equal(Number(log[0].linked_orders), 1); assert.ok(JSON.parse(log[0].original_json).customer_name === 'Alpha Coolers');
  const au = t.rows('Audit_Log').filter((x) => x.action === 'CUSTOMER_DELETE'); assert.equal(au.length, 2); assert.equal(au[0].new_value || au[0].to, 'Deleted'); assert.match(JSON.stringify(au[0]), /Duplicate parties/); assert.match(JSON.stringify(au[0]), new RegExp(r.batch_ref));
  assert.equal(t.ok('customers.delete', { ids: [a.customer_id], reason: 'again', confirm: true }, t.S).deleted.length, 0, 'second delete is skipped, not repeated');
  // a deleted customer cannot be edited or used for new orders
  assert.equal(t.call('customers.save', { customer: Object.assign({}, a, { customer_id: a.customer_id }) }, t.S).error.code, 'NOT_FOUND');
  // restore
  const dl = t.ok('deleted.list', { entity: 'customers' }, t.S).rows; assert.equal(dl.length, 2); assert.equal(dl.find((x) => x.id === a.customer_id).orders, 1);
  const rs = t.ok('customers.restore', { ids: [a.customer_id], reason: 'Deleted by mistake', confirm: true }, t.S); assert.deepEqual(rs.restored, [a.customer_id]);
  assert.equal(t.ok('customers.list', {}, t.S).customers.length, 2); assert.equal(t.rows('Audit_Log').filter((x) => x.action === 'CUSTOMER_RESTORE').length, 1); assert.equal(t.rows('Deletion_Log').filter((x) => x.action === 'RESTORED').length, 1);
});

test('BD3 a deleted customer still reserves its name until the Super Admin restores it', () => {
  const t = world(); const a = t.mkCust({ customer_name: 'Same Name Co', city: 'Delhi' });
  t.ok('customers.delete', { ids: [a.customer_id], reason: 'wrong entry', confirm: true }, t.S);
  const r = t.call('customers.save', { customer: { customer_name: 'Same Name Co', city: 'Delhi', phone: '9876543210', rate_per_cbm: '9000' } }, t.S);
  assert.equal(r.ok, false); assert.match(JSON.stringify(r.error), /deleted list/);
});

test('BD4 specification bulk delete: soft, versions and order references kept, audit, restore', () => {
  const t = world(); const c = t.mkCust({ customer_name: 'Spec Party' });
  t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.S);
  const all0 = t.ok('specs.list', {}, t.S).specs, s = all0[0]; assert.ok(s);
  const before = t.rows('Model_Spec_History').length, pads = t.rows('Model_Pad_Specs').length;
  assert.equal(t.call('specs.delete', { ids: [s.spec_id], reason: '', confirm: true }, t.S).error.code, 'VALIDATION');
  const r = t.ok('specs.delete', { ids: [s.spec_id], reason: 'Model discontinued', confirm: true }, t.S); assert.deepEqual(r.deleted, [s.spec_id]);
  assert.equal(t.ok('specs.list', {}, t.S).specs.length, all0.length - 1, 'leaves the list');
  assert.equal(t.rows('Customer_Model_Specs').length, all0.length); assert.ok(t.rows('Model_Spec_History').length > before, 'history kept and extended'); assert.ok(t.rows('Model_Pad_Specs').length >= pads);
  assert.equal(t.rows('Sales_Orders').length, 1); assert.ok(t.rows('Sales_Order_Models').some((m) => m.spec_id === s.spec_id), 'order keeps its spec reference');
  const log = t.rows('Deletion_Log').find((x) => x.record_id === s.spec_id); assert.equal(log.entity, 'Specification'); assert.equal(Number(log.linked_orders), 1); assert.equal(log.batch_ref, r.batch_ref);
  const au = t.rows('Audit_Log').filter((x) => x.action === 'SPEC_DELETE'); assert.equal(au.length, 1); assert.match(JSON.stringify(au[0]), /Model discontinued/);
  assert.equal(t.ok('deleted.list', { entity: 'specs' }, t.S).rows.length, 1);
  t.ok('specs.restore', { ids: [s.spec_id], reason: 'needed again', confirm: true }, t.S);
  assert.equal(t.ok('specs.list', {}, t.S).specs.length, all0.length); assert.equal(t.rows('Audit_Log').filter((x) => x.action === 'SPEC_RESTORE').length, 1);
});
