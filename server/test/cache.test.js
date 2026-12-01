/* The table cache (version numbers + shared memory). node --test server/test/cache.test.js */
process.env.VGS_NO_ENV_FILE = '1';   // tests never read server/.env
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine');
const { orderPayload } = require('../../tests/helpers');

let e, tok;
const call = (action, payload) => e.handle({ token: tok, action, payload: payload || {} });
const ok = (action, payload) => { const r = call(action, payload); assert.ok(r.ok, action + ' ' + JSON.stringify(r.error)); return r.data; };
const cost = (fn) => { const b = e.db.calls; const out = fn(); return { n: e.db.calls - b, out }; };

test.before(() => {
  e = createEngine({ db: { kind: 'pglite', schemaSql: require('../src/schema').schemaSql(), mail: { sink: true } }, dataKey: 'k'.repeat(64) });
  const u = e.VGS.bootstrapAdmin(e.ctx(), 'Cache Admin', 'cache@vgs.test', 'Adm1nPass!');
  const c = e.ctx(); c.lock.run(() => { const r = c.repo.users.byId(u.user_id); r.must_change_password = false; c.repo.users.save(r); });
  tok = e.handle({ action: 'auth.login', payload: { email: 'cache@vgs.test', password: 'Adm1nPass!' } }).data.token;
});
test.after(() => e.close());

test('C1 the version table exists, covers every table, and a change bumps exactly that table', () => {
  assert.equal(e.db.q('select count(*)::int n from table_versions', [])[0].n, 68);
  const v = () => Object.fromEntries(e.db.q('select "name", v::int v from table_versions', []).map((r) => [r.name, r.v]));
  const a = v(); ok('customers.save', { customer: { customer_name: 'Alpha', city: 'Sonipat', phone: '98765 41001', rate_per_cbm: '12000' } }); const b = v();
  assert.ok(b.customers > a.customers, 'customers was bumped'); assert.equal(b.rm_master, a.rm_master, 'an unrelated table was not');
});

test('C2 a repeat request costs a handful of queries instead of one per table', () => {
  const first = cost(() => ok('home.month')).n, again = cost(() => ok('home.month')).n;
  assert.ok(first > 10, 'cold: reads many tables (' + first + ')'); assert.ok(again <= 5, 'warm: ' + again + ' round trips (was ' + first + ')');
});

test('C3 a write is visible to the very next read (no stale cache)', () => {
  const before = ok('customers.list').customers.length;
  ok('customers.save', { customer: { customer_name: 'Beta', city: 'Delhi', phone: '98765 41002', rate_per_cbm: '12000' } });
  assert.equal(ok('customers.list').customers.length, before + 1);
});

test('C4 a write that fails and rolls back leaves no trace in the cache', () => {
  ok('customers.list');                                          // warm
  const c = e.ctx();
  assert.throws(() => c.lock.run(() => { c.repo.t('Customers').insert([{ customer_id: 'CUST-9999', customer_name: 'Ghost', name_key: 'ghost|x', status: 'Active' }]); assert.equal(c.repo.t('Customers').all().some((x) => x.customer_id === 'CUST-9999'), true); throw new Error('boom'); }), /boom/);
  assert.equal(ok('customers.list').customers.some((x) => x.customer_id === 'CUST-9999'), false, 'the rolled-back row never appears');
  const c2 = e.ctx(); c2.lock.run(() => { c2.repo.t('Customers').all(); });   // a later locked read after the rollback is also clean
  assert.equal(e.ctx().repo.t('Customers').all().some((x) => x.customer_id === 'CUST-9999'), false);
});

test('C5 a change made OUTSIDE the app (the Supabase dashboard, a script) is picked up: the trigger bumps the version', () => {
  const n = ok('customers.list').customers.length;
  e.db.q("update customers set city = 'Edited by hand' where customer_id in (select customer_id from customers limit 1)", []);
  const cs = ok('customers.list').customers; assert.equal(cs.length, n); assert.ok(cs.some((x) => x.city === 'Edited by hand'), 'the hand edit is visible on the next request');
  e.db.q("insert into customers (customer_id, customer_name, name_key, status) values ('CUST-HAND', 'Typed in dashboard', 'hand|x', 'Active')", []);
  assert.equal(ok('customers.list').customers.length, n + 1);
});

test('C6 a full order flow gives the same answers with and without the cache', () => {
  const cust = ok('customers.list').customers[0];
  const o = ok('orders.create', { order: orderPayload(cust.customer_id), request_id: 'req-cache-0001' }).order;
  const cached = JSON.stringify([ok('orders.list'), ok('orders.get', { order_id: o.order_id }), ok('home.month').kpi]);
  const plain = createEngine({ db: e.db, dataKey: 'k'.repeat(64), noCache: true }), h = (a, p) => plain.handle({ token: tok, action: a, payload: p || {} }).data;
  assert.equal(JSON.stringify([h('orders.list'), h('orders.get', { order_id: o.order_id }), h('home.month').kpi]), cached);
});

test('C7 read-your-writes inside one save: rows inserted into a table are visible to a later read of that table in the same transaction', () => {
  ok('customers.list');                                            // warm the shared memory for this table first: the bug needed a warm entry
  const c = e.ctx();
  c.lock.run(() => {
    c.repo.t('Order_Status_History').all();                      // takes the version snapshot for this transaction
    c.repo.t('RM_Categories').all();
    c.repo.t('Customers').insert([{ customer_id: 'CUST-RYW', customer_name: 'Read Your Writes', name_key: 'ryw|x', status: 'Active' }]);
    assert.equal(c.repo.t('Customers').all().some((x) => x.customer_id === 'CUST-RYW'), true, 'this request sees its own insert');
  });
  assert.equal(e.ctx().repo.t('Customers').all().some((x) => x.customer_id === 'CUST-RYW'), true, 'committed');
});
