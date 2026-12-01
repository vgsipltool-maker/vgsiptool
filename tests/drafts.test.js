/* Backend verification for Sales drafts (SAL-011): drafts.save / list / get / discard and conversion by orders.create.
   node --test tests/drafts.test.js. Test data only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');
const err = (r) => (r.ok ? null : r.error);
function world() {
  const t = boot(), s1 = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'), s2 = t.mkUser('Sita Sales', 'sita@vgs.test', 'Sales'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), plan = t.mkUser('Plan One', 'plan@vgs.test', 'Planning');
  const c = t.mkCust({ customer_name: 'Alpha Coolers' });
  return { t, s1, s2, view, plan, c };
}
const tabs = (t, names) => JSON.stringify(names.filter((n) => t.sheet(n)).map((n) => t.sheet(n).grid));

test('D1 an incomplete order can be saved as a draft; an empty form cannot; it is searchable data (customer, models, pieces)', () => {
  const w = world(), t = w.t;
  assert.equal(err(t.call('drafts.save', { order: {} }, w.s1)).code, 'VALIDATION');
  assert.equal(err(t.call('drafts.save', { order: { models: [{ model_name: '', pads: [{ quantity: '' }] }] } }, w.s1)).code, 'VALIDATION');
  const d = t.ok('drafts.save', { order: { customer_id: w.c.customer_id, entry_type: 'Order', customer_po: 'PO-1', models: [{ model_name: 'VGS-9000', pads: [{ length_mm: '700', quantity: '40' }, { quantity: '10' }] }, { model_name: 'VGS-9100', pads: [] }] } }, w.s1).draft;
  assert.match(d.draft_id, /^DRF-\d{4}$/); assert.equal(d.status, 'Draft'); assert.equal(d.customer_name, 'Alpha Coolers'); assert.equal(d.model_names, 'VGS-9000, VGS-9100'); assert.equal(d.total_qty, 50); assert.equal(d.version, 1);
  const g = t.ok('drafts.get', { draft_id: d.draft_id }, w.s1).draft; assert.equal(g.order.customer_po, 'PO-1'); assert.equal(g.order.models[0].pads[0].length_mm, '700', 'the incomplete entry is kept exactly as typed');
  assert.deepEqual(t.ok('drafts.list', {}, w.s1).drafts.map((x) => x.draft_id), [d.draft_id]);
  assert.ok(t.rows('Audit_Log').some((r) => r.join('|').includes('DRAFT_CREATE')));
});

test('D2 a draft is not an order: nothing reaches Sales Orders, Planning, Finished Goods or stock; only owner and Administrator can open it', () => {
  const w = world(), t = w.t, watch = ['Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Planning_Requests', 'Planning_Allocations', 'Planning_FG_Alloc', 'FG_Stock', 'FG_Adjustments', 'RM_Stock_Ledger', 'Customers'];
  const before = tabs(t, watch);
  const d = t.ok('drafts.save', { order: { customer_id: w.c.customer_id, models: [{ model_name: 'VGS-9000', pads: [{ length_mm: '700', width_mm: '500', thickness_mm: '100', quantity: '40' }] }] } }, w.s1).draft;
  assert.equal(tabs(t, watch), before, 'saving a draft touches none of them');
  assert.equal(t.ok('orders.list', {}, w.s1).orders.length, 0); assert.equal(Object.keys(t.ok('orders.fulfilment', {}, w.s1).orders).length, 0);
  assert.equal(t.ok('plan.orders', {}, w.plan).rows.length, 0, 'Planning does not see it');
  assert.equal(err(t.call('drafts.get', { draft_id: d.draft_id }, w.s2)).code, 'FORBIDDEN'); assert.deepEqual(t.ok('drafts.list', {}, w.s2).drafts, []);
  assert.equal(err(t.call('drafts.save', { draft_id: d.draft_id, expected_version: 1, order: { customer_id: w.c.customer_id } }, w.s2)).code, 'FORBIDDEN');
  assert.equal(t.ok('drafts.list', {}, t.adminTok).drafts.length, 1, 'an administrator sees every draft'); assert.ok(t.ok('drafts.get', { draft_id: d.draft_id }, t.adminTok).draft);
  assert.equal(err(t.call('drafts.list', {}, w.view)).code, 'FORBIDDEN'); assert.equal(err(t.call('drafts.list', {}, w.plan)).code, 'FORBIDDEN');
});

test('D3 editing a draft: version checked, entered data retained, a stale window is refused', () => {
  const w = world(), t = w.t; const d = t.ok('drafts.save', { order: { customer_id: w.c.customer_id, models: [{ model_name: 'A', pads: [{ quantity: '5' }] }] } }, w.s1).draft;
  const d2 = t.ok('drafts.save', { draft_id: d.draft_id, expected_version: 1, order: { customer_id: w.c.customer_id, models: [{ model_name: 'A', pads: [{ quantity: '8' }] }, { model_name: 'B', pads: [] }] } }, w.s1).draft;
  assert.equal(d2.version, 2); assert.equal(d2.total_qty, 8); assert.equal(d2.model_names, 'A, B'); assert.equal(t.rows('Order_Drafts').length, 1, 'updated in place');
  const stale = t.call('drafts.save', { draft_id: d.draft_id, expected_version: 1, order: { customer_id: w.c.customer_id } }, w.s1); assert.equal(err(stale).code, 'CONFLICT');
  assert.equal(t.ok('drafts.get', { draft_id: d.draft_id }, w.s1).draft.order.models.length, 2, 'the refused save changed nothing');
});

test('D4 confirming: orders.create with draft_id validates everything as usual and then marks the draft Converted; a converted or discarded draft cannot be saved again', () => {
  const w = world(), t = w.t; const d = t.ok('drafts.save', { order: { customer_id: w.c.customer_id, models: [{ model_name: 'VGS-9000', pads: [] }] } }, w.s1).draft;
  const bad = t.call('orders.create', { request_id: t.rid(), draft_id: d.draft_id, order: { customer_id: w.c.customer_id, models: [] } }, w.s1); assert.equal(err(bad).code, 'VALIDATION');
  assert.equal(t.ok('drafts.list', {}, w.s1).drafts.length, 1, 'a failed confirmation keeps the draft');
  const o = t.ok('orders.create', { request_id: t.rid(), draft_id: d.draft_id, order: orderPayload(w.c.customer_id) }, w.s1).order;
  assert.equal(t.ok('drafts.list', {}, w.s1).drafts.length, 0); const row = t.rows('Order_Drafts')[0].join('|'); assert.ok(row.includes('Converted') && row.includes(o.order_id));
  assert.equal(err(t.call('drafts.save', { draft_id: d.draft_id, expected_version: 2, order: { customer_id: w.c.customer_id } }, w.s1)).code, 'CONFLICT');
  assert.equal(err(t.call('drafts.discard', { draft_id: d.draft_id }, w.s1)).code, 'CONFLICT');
  assert.ok(t.rows('Audit_Log').some((r) => r.join('|').includes('DRAFT_CONVERT') && r.join('|').includes(o.order_id)));
  const d3 = t.ok('drafts.save', { order: { customer_id: w.c.customer_id } }, w.s1).draft; t.ok('drafts.discard', { draft_id: d3.draft_id }, w.s1);
  assert.equal(t.ok('drafts.list', {}, w.s1).drafts.length, 0); assert.equal(t.rows('Order_Drafts').length, 2, 'a discarded draft is kept in the sheet, marked Discarded'); assert.equal(err(t.call('drafts.save', { draft_id: d3.draft_id, expected_version: 2, order: { customer_id: w.c.customer_id } }, w.s1)).code, 'CONFLICT');
  assert.equal(t.ok('orders.create', { request_id: t.rid(), draft_id: 'DRF-9999', order: orderPayload(w.c.customer_id) }, w.s1).order.status, 'New', 'an unknown draft id does not stop an order');
});

test('D5 an older deployment without the draft tab: the first Sales request creates it (additive), nothing else changes', () => {
  const w = world(), t = w.t; const keep = tabs(t, ['Customers', 'Sales_Orders']);
  t.env.ss.deleteSheet(t.env.ss.getSheetByName('Order_Drafts')); [...t.env.state.cache.keys()].filter((k) => k.indexOf('sales.custcols.') === 0).forEach((k) => t.env.state.cache.delete(k));
  assert.ok(!t.sheet('Order_Drafts'));
  assert.deepEqual(t.ok('drafts.list', {}, w.s1).drafts, []); assert.ok(t.sheet('Order_Drafts') && t.sheet('Order_Drafts').grid[0][0] === 'draft_id');
  assert.equal(tabs(t, ['Customers', 'Sales_Orders']), keep); assert.ok(t.rows('Audit_Log').some((r) => r.join('|').includes('SCHEMA_UPGRADE') && r.join('|').includes('Order_Drafts')));
});
