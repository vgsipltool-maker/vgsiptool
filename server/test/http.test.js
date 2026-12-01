/* The API server over real HTTP (embedded PostgreSQL 16 behind it). node --test server/test/http.test.js */
process.env.VGS_NO_ENV_FILE = '1';   // tests never read server/.env
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { createEngine } = require('../src/engine');
const { createServer, loadConfig } = require('../src/index');
const { orderPayload } = require('../../tests/helpers');

const schemaSql = require('../src/schema').schemaSql();
let engine, server, base;

test.before(async () => {
  engine = createEngine({ db: { kind: 'pglite', schemaSql, mail: { sink: true } }, dataKey: 'k'.repeat(64), appUrl: 'https://app.example' });
  const u = engine.VGS.bootstrapAdmin(engine.ctx(), 'Test Admin', 'admin@vgs.test', 'Adm1nPass!');
  const c = engine.ctx(); c.lock.run(() => { const r = c.repo.users.byId(u.user_id); r.must_change_password = false; c.repo.users.save(r); });
  server = createServer(engine, loadConfig({ CORS_ORIGIN: 'https://app.example' }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => { server.close(); await engine.close(); });

const post = async (body, headers) => { const r = await fetch(base + '/api', { method: 'POST', headers: headers || { 'Content-Type': 'text/plain;charset=utf-8' }, body: typeof body === 'string' ? body : JSON.stringify(body) }); return { status: r.status, headers: r.headers, json: await r.json() }; };
const call = async (action, payload, token) => (await post({ token, action, payload: payload || {} })).json;
const ok = async (action, payload, token) => { const r = await call(action, payload, token); assert.ok(r.ok, action + ' -> ' + JSON.stringify(r.error)); return r.data; };

test('H1 health answers, and reports the database', async () => { const r = await fetch(base + '/health'); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true }); });

test('H2 CORS: preflight and answers carry the allowed origin only', async () => {
  const pre = await fetch(base + '/api', { method: 'OPTIONS', headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'https://app.example');
  const r = await fetch(base + '/api', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'auth.login', payload: {} }) });
  assert.equal(r.headers.get('access-control-allow-origin'), null, 'an unlisted web page gets no CORS permission');
});

test('H3 bad input never crashes the server: not JSON, unknown action, no token', async () => {
  assert.equal((await post('not json')).status, 400);
  const u = await call('nope.nothing', {}, 'x'); assert.equal(u.ok, false);
  const n = await call('meta.get', {}); assert.equal(n.ok, false); assert.equal(n.error.code, 'UNAUTHENTICATED');
  assert.equal((await fetch(base + '/health')).status, 200, 'still alive');
});

test('H4 a full business flow over HTTP: sign in, customer, order, read back, and it is really in Postgres', async () => {
  const { token } = await ok('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' });
  assert.equal(token.length, 64);
  const meta = await ok('meta.get', {}, token); assert.ok(meta.can.indexOf('orders.create') >= 0);
  const cust = (await ok('customers.save', { customer: { customer_name: 'Alpha Coolers', city: 'Sonipat', phone: '98765 41001', rate_per_cbm: '12000' } }, token)).customer;
  const rid = 'req-http-1';
  const created = await ok('orders.create', { order: orderPayload(cust.customer_id), request_id: rid }, token);
  const id = created.order.order_id; assert.match(id, /^VGS-SO-\d{4}-0001$/);
  const again = await ok('orders.create', { order: orderPayload(cust.customer_id), request_id: rid }, token);
  assert.equal(again.order.order_id, id, 'the same request id returns the same order (double click)');
  const list = await ok('orders.list', {}, token); assert.equal(list.orders.length, 1);
  const rows = engine.db.q('select order_id, customer_id, total_cbm::text, status from sales_orders', []);
  assert.equal(rows.length, 1); assert.equal(rows[0].order_id, id); assert.equal(rows[0].status, 'New');
  assert.equal(engine.db.q('select count(*)::int n from sales_order_pads', [])[0].n, 3, 'pad lines stored');
  const home = await ok('home.month', {}, token); assert.equal(home.kpi.total_orders, 1);
  assert.deepEqual(engine.db.q('select ok from audit_verify()', []), [{ ok: true }], 'the audit chain verifies in SQL');
});

test('H5 permissions are enforced by the server: a Viewer cannot create orders; no token, no data', async () => {
  const adm = (await ok('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' })).token;
  await ok('users.save', { user: { name: 'View Only', email: 'view@vgs.test', role: 'Viewer', status: 'Active', password: 'Sales1234' } }, adm);
  const v = (await ok('auth.login', { email: 'view@vgs.test', password: 'Sales1234' })).token;
  const r = await call('orders.create', { order: orderPayload('X'), request_id: 'r' }, v); assert.equal(r.ok, false); assert.notEqual(r.error.code, 'INTERNAL');
  assert.equal((await call('orders.list', {}, undefined)).ok, false);
});

test('H6 sign-in lock-out: 5 wrong passwords lock the address, even for the right password', async () => {
  for (let i = 0; i < 5; i++) { const r = await call('auth.login', { email: 'view@vgs.test', password: 'wrong-pass-' + i }); assert.equal(r.ok, false); }
  const r = await call('auth.login', { email: 'view@vgs.test', password: 'Sales1234' }); assert.equal(r.ok, false, 'locked');
});

test('H7 sign out ends the session', async () => {
  const t = (await ok('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' })).token;
  await ok('meta.get', {}, t); await ok('auth.logout', {}, t);
  assert.equal((await call('meta.get', {}, t)).error.code, 'UNAUTHENTICATED');
});

test('H8 an oversized request is refused, the server stays up', async () => {
  const big = JSON.stringify({ action: 'x', payload: { pad: 'a'.repeat(10 * 1024 * 1024) } });
  let status = 0; try { status = (await post(big)).status; } catch (e) { status = -1; }   // the connection may be cut after the 413
  assert.ok(status === 413 || status === -1);
  assert.equal((await fetch(base + '/health')).status, 200);
});

test('H9 invitations send mail through the server (a sink here); a mail failure is reported, not hidden', async () => {
  const adm = (await ok('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' })).token;
  const inv = await call('access.users.invite', { user: { name: 'New Person', email: 'new@vgs.test', role: 'Sales' } }, adm);
  assert.ok(inv.ok, JSON.stringify(inv.error)); const sent = engine.db.call('mailSent');
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'new@vgs.test'); assert.match(sent[0].body, /https:\/\/app\.example/);
  engine.db.call('mailMode', [true]);
  const bad = await call('access.users.invite', { user: { name: 'Other Person', email: 'other@vgs.test', role: 'Sales' } }, adm);
  assert.ok(bad.ok, 'the account is still created (status Invited); the answer says the email was not sent');
  assert.equal(bad.data.email_sent, false); assert.match(bad.data.warning, /could not be sent/); engine.db.call('mailMode', [false]);
});

test('H10 the full original interface is served with its boot data: QR order link and invitation link are validated like doGet() did', async () => {
  const r = await fetch(base + '/classic?order=VGS-SO-2026-0001'); const html = await r.text();
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(html, /window\.__DEV_API=true;window\.__BOOT=/); assert.match(html, /"order":"VGS-SO-2026-0001"/);
  const bad = await (await fetch(base + '/classic?order=%3Cscript%3E&activate=zz&e=' + encodeURIComponent('<b>x</b>'))).text();
  assert.doesNotMatch(bad, /"order":"<script>/); assert.match(bad, /"order":""/); assert.match(bad, /"activate":""/); assert.doesNotMatch(bad, /<b>x<\/b>/, 'markup in the e-mail parameter is neutralised');
  const ok = await (await fetch(base + '/classic?activate=AbCd1234EfGh&e=a%40b.co')).text(); assert.match(ok, /"activate":"AbCd1234EfGh"/);
});
