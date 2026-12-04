process.env.VGS_NO_ENV_FILE = '1';
/* Account ownership and role access. node --test server/test/admin.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine');
const { designateSuperAdmin } = require('../src/admin');

let e;
const login = (email, password) => e.handle({ action: 'auth.login', payload: { email, password } });
const as = (tok, action, payload) => e.handle({ token: tok, action, payload: payload || {} });
const users = () => e.ctx().repo.users.all();
const byMail = (m) => users().filter((u) => u.email === m)[0];

test.before(() => {
  e = createEngine({ db: { kind: 'pglite', schemaSql: require('../src/schema').schemaSql(), mail: { sink: true } }, dataKey: 'k'.repeat(64) });
  e.VGS.bootstrapAdmin(e.ctx(), 'First Owner', 'first@vgs.test', 'Adm1nPass!');                     // the first administrator is the Super Admin
  const c = e.ctx(); c.lock.run(() => { const u = c.repo.users.byEmail('first@vgs.test'); u.must_change_password = false; c.repo.users.save(u); });
});
test.after(() => e.close());

test('AD1 the first administrator is the Super Admin; a second account created the same way is NOT', () => {
  e.VGS.bootstrapAdmin(e.ctx(), 'VGSIPL Admin', 'new-owner@vgs.test', 'Own3rTestPass1');
  assert.equal(byMail('first@vgs.test').is_super, 'TRUE'); assert.notEqual(byMail('new-owner@vgs.test').is_super, 'TRUE'); assert.equal(byMail('new-owner@vgs.test').must_change_password, 'TRUE');
});

test('AD2 ownership cannot be taken silently: without --move it is refused, and an inactive or unknown account is refused', () => {
  assert.throws(() => designateSuperAdmin(e, 'new-owner@vgs.test', ''), /already exists/); assert.throws(() => designateSuperAdmin(e, 'nobody@vgs.test', 'MOVE'), /No user/);
  const c = e.ctx(); c.lock.run(() => { c.repo.users.save({ user_id: 'USR-9990', name: 'Invited Only', email: 'invited@vgs.test', role: 'Viewer', status: 'Invited', password_hash: '', salt: '', created_at: c.now() }); });
  assert.throws(() => designateSuperAdmin(e, 'invited@vgs.test', 'MOVE'), /not been activated/); assert.equal(byMail('first@vgs.test').is_super, 'TRUE', 'nothing changed');
});

test('AD3 moving ownership: the new account owns access management, the old one becomes an ordinary Admin, and it is audited', () => {
  const r = designateSuperAdmin(e, 'new-owner@vgs.test', 'MOVE'); assert.equal(r.previous_owner, 'first@vgs.test');
  assert.equal(users().filter((u) => u.is_super === 'TRUE').length, 1, 'exactly one owner'); assert.equal(byMail('new-owner@vgs.test').is_super, 'TRUE'); assert.equal(byMail('first@vgs.test').is_super, '');
  assert.equal(byMail('first@vgs.test').role, 'Admin'); assert.equal(byMail('first@vgs.test').status, 'Active');
  const a = e.ctx().repo.t('Audit_Log').all().filter((x) => x.action === 'SUPER_ADMIN_MOVED').pop(); assert.equal(a.from_value === undefined ? a.previous_value : a.from_value, 'first@vgs.test'); assert.deepEqual(e.db.q('select ok from audit_verify()', []), [{ ok: true }]);
});

test('AD3b adding a Super Admin preserves all existing Super Admins', () => {
  e.VGS.bootstrapAdmin(e.ctx(), 'Third Owner', 'third-owner@vgs.test', 'Th1rdOwnerPass!');
  const r = designateSuperAdmin(e, 'third-owner@vgs.test', 'ADD');
  assert.equal(r.previous_owner, '');
  assert.deepEqual(users().filter((u) => u.is_super === 'TRUE').map((u) => u.email).sort(), ['new-owner@vgs.test', 'third-owner@vgs.test']);
  assert.equal(e.ctx().repo.t('Audit_Log').all().filter((x) => x.action === 'SUPER_ADMIN_ADDED').length, 1);
  const c = e.ctx(); c.lock.run(() => { const third = c.repo.users.byEmail('third-owner@vgs.test'); third.is_super = ''; c.repo.users.save(third); });
});

test('AD4 only the Super Admin can add members and set roles; an ordinary Admin cannot; a member sees only what they were given', () => {
  const c = e.ctx(); c.lock.run(() => { const u = c.repo.users.byEmail('new-owner@vgs.test'); u.must_change_password = false; c.repo.users.save(u); });
  const owner = login('new-owner@vgs.test', 'Own3rTestPass1'); assert.ok(owner.ok, JSON.stringify(owner.error)); const oldAdmin = login('first@vgs.test', 'Adm1nPass!'); assert.ok(oldAdmin.ok);
  assert.equal(as(oldAdmin.data.token, 'access.users.list').ok, false, 'an ordinary Admin cannot manage access'); assert.equal(as(oldAdmin.data.token, 'access.users.list').error.code, 'FORBIDDEN');
  assert.ok(as(owner.data.token, 'access.users.list').ok, 'the owner can');
  const inv = as(owner.data.token, 'access.users.invite', { user: { name: 'Sales Person', email: 'sales@vgs.test', role: 'Sales' } }); assert.ok(inv.ok, JSON.stringify(inv.error));
  assert.equal(inv.data.email_sent, true); const code = /code: (\w+)/.exec(e.db.call('mailSent')[0].body)[1];
  const act = e.handle({ action: 'auth.activate', payload: { email: 'sales@vgs.test', code, password: 'Sales1234' } }); assert.ok(act.ok, JSON.stringify(act.error));
  const sales = login('sales@vgs.test', 'Sales1234'); assert.ok(sales.ok);
  assert.equal(as(sales.data.token, 'access.users.list').ok, false, 'a member cannot add members'); assert.equal(as(sales.data.token, 'rm.master.list').ok, false, 'and cannot open a department they were not given');
  assert.equal(as(sales.data.token, 'customers.list').ok, false, 'a new member has NO access until the owner grants screens (default deny)');
  const uid = byMail('sales@vgs.test').user_id; assert.ok(as(owner.data.token, 'access.users.setPerms', { user_id: uid, perms: { 'sales.customers': 'v' } }).ok);
  assert.ok(as(sales.data.token, 'customers.list').ok, 'View on Customer List now works, on the very next request');
  assert.equal(as(sales.data.token, 'customers.save', { customer: { customer_name: 'X Co', city: 'Delhi', phone: '9876543210', rate_per_cbm: '1' } }).ok, false, 'but View does not allow creating');
  assert.equal(as(sales.data.token, 'orders.list').ok, false, 'nor any other screen');
});

test('AD5 an existing Super Admin can create another Super Admin through the access API', () => {
  const owner = login('new-owner@vgs.test', 'Own3rTestPass1'); assert.ok(owner.ok);
  const r = as(owner.data.token, 'access.users.create', { user: { name: 'Additional Owner', email: 'additional-owner@vgs.test', password: 'AddOwner1234', is_super: true }, perms: {} });
  assert.ok(r.ok, JSON.stringify(r.error));
  assert.equal(byMail('additional-owner@vgs.test').is_super, 'TRUE');
  const other = login('additional-owner@vgs.test', 'AddOwner1234'); assert.ok(other.ok);
  assert.ok(as(other.data.token, 'access.users.list').ok);
});
