/* Network access over real HTTP: the server decides the address, never the browser. node --test server/test/network.test.js */
process.env.VGS_NO_ENV_FILE = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine');
const { createServer, loadConfig } = require('../src/index');

const schemaSql = require('../src/schema').schemaSql();
let engine, direct, proxied, dBase, pBase, ownerTok;
const listen = async (srv) => { await new Promise((r) => srv.listen(0, '127.0.0.1', r)); return 'http://127.0.0.1:' + srv.address().port; };
const call = async (base, action, payload, token, headers, extra) => (await (await fetch(base + '/api', { method: 'POST', headers: Object.assign({ 'Content-Type': 'text/plain;charset=utf-8' }, headers || {}), body: JSON.stringify(Object.assign({ token, action, payload: payload || {} }, extra || {})) })).json());

test.before(async () => {
  engine = createEngine({ db: { kind: 'pglite', schemaSql, mail: { sink: true } }, dataKey: 'k'.repeat(64) });
  const u = engine.VGS.bootstrapAdmin(engine.ctx(), 'Owner', 'owner@vgs.test', 'Adm1nPass!'); const c = engine.ctx(); c.lock.run(() => { const r = c.repo.users.byId(u.user_id); r.must_change_password = false; c.repo.users.save(r); });
  direct = createServer(engine, loadConfig({ TRUSTED_PROXY_HOPS: '0' })); proxied = createServer(engine, loadConfig({ TRUSTED_PROXY_HOPS: '1' }));
  dBase = await listen(direct); pBase = await listen(proxied);
  ownerTok = (await call(dBase, 'auth.login', { email: 'owner@vgs.test', password: 'Adm1nPass!' })).data.token;
  assert.ok((await call(dBase, 'users.save', { user: { name: 'Asha', email: 'asha@vgs.test', role: 'Sales', status: 'Active', password: 'Sales1234' } }, ownerTok)).ok);
});
test.after(async () => { direct.close(); proxied.close(); await engine.close(); });

const setRules = async (allowed, enforce = true) => { const r = await call(dBase, 'access.network.save', { enforce, allowed }, ownerTok); assert.ok(r.ok, JSON.stringify(r.error)); };
const asha = (base, headers, extra) => call(base, 'auth.login', { email: 'asha@vgs.test', password: 'Sales1234' }, undefined, headers, extra);

test('S1 configuration: one proxy on Railway/Fly by default, none otherwise, overridable', () => {
  assert.equal(loadConfig({}).trustProxyHops, 0); assert.equal(loadConfig({ RAILWAY_PROJECT_ID: 'x' }).trustProxyHops, 1); assert.equal(loadConfig({ FLY_APP_NAME: 'x' }).trustProxyHops, 1);
  assert.equal(loadConfig({ RAILWAY_PROJECT_ID: 'x', TRUSTED_PROXY_HOPS: '0' }).trustProxyHops, 0); assert.equal(loadConfig({ TRUSTED_PROXY_HOPS: '2' }).trustProxyHops, 2); assert.equal(loadConfig({ TRUSTED_PROXY_HOPS: '99' }).trustProxyHops, 5);
});

test('S2 a direct connection: the socket address counts and a forged X-Forwarded-For is ignored', async () => {
  await setRules([{ cidr: '203.0.113.0/24' }]);
  const forged = await asha(dBase, { 'X-Forwarded-For': '203.0.113.5' }); assert.equal(forged.ok, false); assert.equal(forged.error.code, 'NETWORK_BLOCKED', 'claiming to be in the office does nothing');
  await setRules([{ cidr: '127.0.0.1' }]); assert.equal((await asha(dBase)).ok, true, 'the real (loopback) address is what is matched, ::ffff:127.0.0.1 included');
  assert.equal((await call(dBase, 'access.network.get', {}, ownerTok)).data.your_ip.replace('::ffff:', ''), '127.0.0.1');
});

test('S3 behind one proxy: the entry the proxy added (rightmost) counts; anything the browser prepended does not', async () => {
  await setRules([{ cidr: '203.0.113.0/24' }]);
  assert.equal((await asha(pBase, { 'X-Forwarded-For': '203.0.113.5' })).ok, true, 'the proxy saw the office address');
  assert.equal((await asha(pBase, { 'X-Forwarded-For': '8.8.8.8, 203.0.113.5' })).ok, true, 'an extra, forged left entry changes nothing');
  assert.equal((await asha(pBase, { 'X-Forwarded-For': '203.0.113.5, 8.8.8.8' })).error.code, 'NETWORK_BLOCKED', 'forging the office address on the left does not help: the proxy appended the real one');
  assert.equal((await asha(pBase)).error.code, 'NETWORK_BLOCKED', 'no proxy entry at all: refused, not guessed');
  assert.equal((await call(pBase, 'access.network.get', {}, ownerTok, { 'X-Forwarded-For': '8.8.8.8' })).data.your_ip, '8.8.8.8', 'the owner sees what the server sees');
});

test('S4 a "net" field in the request body is thrown away, the server always sets its own', async () => {
  await setRules([{ cidr: '203.0.113.0/24' }]);
  const r = await asha(pBase, { 'X-Forwarded-For': '8.8.8.8' }, { net: { ip: '203.0.113.5' } }); assert.equal(r.ok, false); assert.equal(r.error.code, 'NETWORK_BLOCKED');
  const ok = await asha(pBase, { 'X-Forwarded-For': '203.0.113.5' }, { net: { ip: '8.8.8.8' } }); assert.equal(ok.ok, true, 'and a forged "bad" address does not lock a valid user out either');
});

test('S5 the owner is never restricted, and switching it off lets everyone back in', async () => {
  await setRules([{ cidr: '203.0.113.0/24' }]);
  assert.equal((await call(pBase, 'auth.login', { email: 'owner@vgs.test', password: 'Adm1nPass!' }, undefined, { 'X-Forwarded-For': '8.8.8.8' })).ok, true);
  await setRules([], false); assert.equal((await asha(pBase, { 'X-Forwarded-For': '8.8.8.8' })).ok, true);
});
