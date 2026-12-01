/* The production database path: node-postgres (pg) pool, real transactions, advisory lock, type handling, over the Postgres WIRE PROTOCOL.
   The server on the other end is the embedded PostgreSQL 16 (PGlite) exposed on a TCP port, so this exercises server/src/drivers.js exactly as it will
   run against Supabase, minus Supabase itself (TLS, pooler, network latency). node --test server/test/pgdriver.test.js */
process.env.VGS_NO_ENV_FILE = '1';   // tests never read server/.env
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { createEngine } = require('../src/engine');
const { orderPayload } = require('../../tests/helpers');

const schemaSql = require('../src/schema').schemaSql();
let engine;
const freePort = () => new Promise((res) => { const s = require('net').createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

let child;
test.before(async () => {
  const port = await freePort();
  child = require('child_process').spawn(process.execPath, [path.join(__dirname, 'pg-wire-server.cjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { child.stdout.on('data', (d) => { if (String(d).indexOf('ready') >= 0) res(); }); child.on('exit', () => rej(new Error('database stand-in exited'))); setTimeout(() => rej(new Error('database stand-in did not start')), 60000); });
  engine = createEngine({ db: { kind: 'pg', url: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`, ssl: false, max: 1, kvViaTx: true, mail: { sink: true } }, dataKey: 'k'.repeat(64) });
});
test.after(async () => { try { await engine.close(); } catch (e) { /* closing */ } if (child) child.kill('SIGTERM'); });

test('P1 pg driver: administrator, sign-in and a full order over the wire protocol', () => {
  const u = engine.VGS.bootstrapAdmin(engine.ctx(), 'Wire Admin', 'wire@vgs.test', 'Adm1nPass!');
  const c = engine.ctx(); c.lock.run(() => { const r = c.repo.users.byId(u.user_id); r.must_change_password = false; c.repo.users.save(r); });
  const login = engine.handle({ action: 'auth.login', payload: { email: 'wire@vgs.test', password: 'Adm1nPass!' } }); assert.ok(login.ok, JSON.stringify(login.error));
  const tok = login.data.token, ok = (a, p) => { const r = engine.handle({ token: tok, action: a, payload: p || {} }); assert.ok(r.ok, a + ' ' + JSON.stringify(r.error)); return r.data; };
  const cust = ok('customers.save', { customer: { customer_name: 'Wire Coolers', city: 'Sonipat', phone: '98765 41002', rate_per_cbm: '12000' } }).customer;
  const o = ok('orders.create', { order: orderPayload(cust.customer_id), request_id: 'req-wire-0001' }).order;
  assert.equal(ok('orders.get', { order_id: o.order_id }).order.order_id, o.order_id);
  assert.equal(ok('home.month').kpi.total_orders, 1);
  assert.deepEqual(engine.db.q('select ok from audit_verify()', []), [{ ok: true }]);
});

test('P2 numbers, dates, times and order come back in the shapes the rules expect (through pg)', () => {
  const c = engine.ctx(); const o = c.repo.t('Sales_Orders').all()[0];
  assert.equal(typeof o.total_cbm, 'number'); assert.ok(o.total_cbm > 0);
  assert.match(o.order_date, /^\d{4}-\d\d-\d\d$/, 'a date column is a plain YYYY-MM-DD string');
  assert.match(o.created_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+05:30$/, 'a time column is an IST ISO string');
  assert.equal(typeof o.version, 'number'); assert.equal(o.cancel_reason, '', 'a blank column reads as an empty string');
  const ledgerOrder = c.repo.t('Audit_Log').all().map((r) => r.seq); assert.deepEqual(ledgerOrder, ledgerOrder.slice().sort((a, b) => a - b), 'rows come back in the order they were written');
});

test('P3 a failed save rolls back everything it wrote (one transaction), and the lock is released', () => {
  const before = engine.db.q('select count(*)::int n from customers', [])[0].n;
  const c = engine.ctx();
  assert.throws(() => c.lock.run(() => { c.repo.t('Customers').insert([{ customer_id: 'CUST-9001', customer_name: 'Half Saved', name_key: 'half|x', status: 'Active' }]); throw new Error('boom after one write'); }), /boom/);
  assert.equal(engine.db.q('select count(*)::int n from customers', [])[0].n, before, 'nothing was kept');
  const c2 = engine.ctx(); c2.lock.run(() => c2.repo.t('Customers').insert([{ customer_id: 'CUST-9002', customer_name: 'Saved', name_key: 'saved|x', status: 'Active' }]));
  assert.equal(engine.db.q('select count(*)::int n from customers', [])[0].n, before + 1, 'the next save works: the lock was released');
});

test('P4 the database refuses what the rules never meant to allow: duplicate customer, editing the audit trail', () => {
  const c = engine.ctx();
  assert.throws(() => c.lock.run(() => c.repo.t('Customers').insert([{ customer_id: 'CUST-9003', customer_name: 'Saved', name_key: 'saved|x', status: 'Active' }])), /duplicate key|unique/i);
  assert.throws(() => engine.db.q("update audit_log set module = 'x'", []), /append-only/);
});

test('P5 a bank account number is sealed with the data key, stored unreadable, and revealed only on request (data key comes from the server environment)', () => {
  const adm = engine.handle({ action: 'auth.login', payload: { email: 'wire@vgs.test', password: 'Adm1nPass!' } }).data.token;
  const saved = engine.handle({ token: adm, action: 'customers.save', payload: { customer: { customer_name: 'Bank Co', city: 'Delhi', phone: '98765 41003', rate_per_cbm: '12000', account_number: '123456789012' } } });
  assert.ok(saved.ok, JSON.stringify(saved.error)); assert.equal(saved.data.customer.account_masked, '••••9012');
  const raw = engine.db.q('select account_enc, last4 from customer_banking', [])[0]; assert.ok(raw && raw.account_enc && raw.account_enc.indexOf('123456789012') < 0, 'stored sealed, not in clear'); assert.equal(raw.last4, '9012');
  const rev = engine.handle({ token: adm, action: 'customers.revealAccount', payload: { customer_id: saved.data.customer.customer_id } });
  assert.equal(rev.data.account_number, '123456789012', 'the same data key opens it');
});
