/* User & Access Management: invite-only accounts, default-deny grants, server-side enforcement, revalidation, audit. */
const test = require('node:test'); const assert = require('node:assert/strict');
const { boot } = require('./helpers');

function world() {
  const t = boot(); const S = t.adminTok;
  const mails = () => t.env.state.mails || [];
  const codeFrom = (email) => { const m = mails().filter((x) => x.to === email).pop(); return m && /code: (\S+)/.exec(m.body)[1]; };
  const invite = (name, email, perms, role) => t.ok('access.users.invite', { user: { name, email, role: role || 'Viewer', designation: 'Operator' }, perms: perms || {} }, S);
  const activate = (email, pw) => t.ok('auth.activate', { email, code: codeFrom(email), password: pw || 'Worker123' });
  const mk = (name, email, perms, role) => { invite(name, email, perms, role); return activate(email).token; };
  const fails = (tok, action, payload, code) => { const r = t.call(action, payload || {}, tok); assert.equal(r.ok, false, action + ' should be refused'); if (code) assert.equal(r.error.code, code, action); return r; };
  return Object.assign(t, { S, mails, codeFrom, invite, activate, mk, fails });
}

test('A1 every server action is classified; nothing is left to chance', () => {
  const t = boot(); const V = t.VGS; V._initHandlers(); const A = V.ACC;
  const loose = Object.keys(V.handlers).filter((n) => !V.handlers[n].public && !A.ALWAYS[n] && !A.SUPER_ONLY[n] && !/^access\./.test(n) && !A.classify(n));
  assert.deepEqual(loose, [], 'unclassified actions: ' + loose);
  Object.keys(A.MAP).forEach((n) => { assert.ok(V.handlers[n], 'mapped action does not exist: ' + n); const c = A.classify(n); c.tabs.forEach((k) => assert.ok(A.TABS[k], n + ' -> unknown tab ' + k)); c.levels.forEach((l) => assert.ok(c.tabs.some((k) => A.TABS[k].levels.includes(l)), n + ': level ' + l + ' not offered by its tabs')); });
});

test('A2 converting an old role never grants more than the role had', () => {
  const t = boot(); const V = t.VGS; V._initHandlers(); const A = V.ACC;
  ['Admin', 'Sales', 'Viewer', 'Stores', 'Planning'].forEach((role) => {
    const g = A.legacyGrants(role), pj = Object.assign({}, g); if (g._deny) pj._deny = g._deny; const u = { role, perms_json: JSON.stringify(pj) };
    if (role === 'Sales') { assert.ok(A.allowed(u, 'customers.save', { customer: { customer_id: 'CUS-0001' } }), 'Sales keeps editing customers'); assert.ok(!A.allowed(u, 'customers.revealAccount', {}), 'Sales still cannot reveal account numbers'); }
    const lost = Object.keys(V.ACCESS).filter((a) => V.can(role, a) && !A.SUPER_ONLY[a] && !A.allowed(u, a, {}));
    const real = lost.filter((a) => !/^access\./.test(a));     if (role === 'Admin' || role === 'Sales') assert.deepEqual(real, [], role + ' loses ' + real.join(' '));
    if (real.length) console.log('  [info] converting ' + role + ' drops ' + real.length + ' of ' + Object.keys(V.ACCESS).filter((a) => V.can(role, a)).length + ' actions (safe direction; Super Admin can re-grant)');
    Object.keys(V.ACCESS).forEach((a) => { if (!A.ALWAYS[a] && A.allowed(u, a, {})) assert.ok(V.can(role, a) && !A.SUPER_ONLY[a] && !/^access\./.test(a), role + ' would gain ' + a); });
  });
});

test('A3 an invited email activates once, securely; an uninvited email cannot get in', () => {
  const t = world(); const r = t.invite('Asha Verma', 'asha@vgs.test', { 'sales.customers': 'v' });
  assert.equal(r.user.status, 'Invited'); assert.equal(r.email_sent, true);
  assert.equal(t.mails().length, 1); assert.ok(/asha@vgs.test/.test(t.mails()[0].to)); assert.ok(t.codeFrom('asha@vgs.test').length >= 20);
  assert.ok(!JSON.stringify(r).includes(t.codeFrom('asha@vgs.test')), 'the code is never shown in the app');
  assert.equal(t.call('auth.login', { email: 'asha@vgs.test', password: '' }).ok, false);
  assert.equal(t.call('auth.login', { email: 'stranger@x.test', password: 'Whatever12' }).ok, false);
  assert.equal(t.call('auth.activate', { email: 'stranger@x.test', code: 'abc', password: 'Worker123' }).ok, false);
  assert.equal(t.call('auth.activate', { email: 'asha@vgs.test', code: 'wrongwrongwrongwrongwr', password: 'Worker123' }).ok, false);
  assert.equal(t.call('auth.activate', { email: 'asha@vgs.test', code: t.codeFrom('asha@vgs.test'), password: 'short' }).error.code, 'VALIDATION');
  const ok = t.activate('asha@vgs.test'); assert.ok(ok.token); assert.equal(ok.user.status, 'Active');
  assert.equal(t.call('auth.activate', { email: 'asha@vgs.test', code: t.codeFrom('asha@vgs.test'), password: 'Another123' }).ok, false, 'a code works once');
  assert.equal(t.login('asha@vgs.test', 'Worker123').length > 10, true);
  assert.equal(t.call('access.users.invite', { user: { name: 'Dup', email: 'ASHA@vgs.test' } }, t.S).ok, false, 'emails are unique');
  assert.ok(!JSON.stringify(t.rows('Users')).includes('Worker123'));
});

test('A3b activation codes expire and lock after repeated wrong tries; a failed email leaves the account Invited', () => {
  const t = world(); t.invite('Ben', 'ben@vgs.test', {});
  for (let i = 0; i < 5; i++) t.call('auth.activate', { email: 'ben@vgs.test', code: 'nope' + i + 'nopenopenopenopeno', password: 'Worker123' });
  assert.equal(t.call('auth.activate', { email: 'ben@vgs.test', code: t.codeFrom('ben@vgs.test'), password: 'Worker123' }).error.code, 'RATE_LIMIT');
  const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail('ben@vgs.test'); u.invite_expires = '2020-01-01T00:00:00+05:30'; c.repo.users.save(u); });
  t.env.state.cache.clear(); t.S = t.login('admin@vgs.test', 'Adm1nPass!');
  assert.equal(t.call('auth.activate', { email: 'ben@vgs.test', code: t.codeFrom('ben@vgs.test'), password: 'Worker123' }).ok, false, 'expired');
  t.env.state.mailFail = true; const r = t.ok('access.users.invite', { user: { name: 'Cy', email: 'cy@vgs.test' } }, t.S);
  assert.equal(r.email_sent, false); assert.equal(r.user.status, 'Invited'); assert.ok(/Resend/.test(r.warning));
  t.env.state.mailFail = false; assert.equal(t.ok('access.users.resend', { user_id: r.user.user_id }, t.S).email_sent, true);
});

test('A4 one permitted subtab opens nothing else; default is deny', () => {
  const t = world(); const tok = t.mk('One Tab', 'one@vgs.test', { 'sales.customers': 'v' });
  assert.ok(t.ok('customers.list', {}, tok)); t.fails(tok, 'orders.list', {}, 'FORBIDDEN'); t.fails(tok, 'pack.report', {}, 'FORBIDDEN'); t.fails(tok, 'home.get', {}, 'FORBIDDEN');
  t.fails(tok, 'fg.register', {}, 'FORBIDDEN'); t.fails(tok, 'rm.stock.register', {}, 'FORBIDDEN');
  const none = t.mk('No Access', 'none@vgs.test', {}); ['customers.list', 'orders.list', 'home.get', 'disp.dash', 'prod.resin.report'].forEach((a) => t.fails(none, a, {}, 'FORBIDDEN'));
  assert.ok(t.ok('meta.get', {}, none).can.every((a) => ['auth.logout', 'auth.changePassword', 'meta.get', 'profile.save', 'access.me', 'access.overview'].includes(a)), 'a user with no grants can only manage their own profile');
});

test('A5 view-only users cannot create, edit, export or cancel', () => {
  const t = world(); const c = t.mkCust(); const tok = t.mk('Viewer One', 'v1@vgs.test', { 'sales.customers': 'v', 'sales.orders': 'v', 'disp.register': 'v' });
  t.fails(tok, 'customers.save', { customer: { customer_name: 'New Party', city: 'X', phone: '9876543210' } }, 'FORBIDDEN');
  t.fails(tok, 'customers.save', { customer: { customer_id: c.customer_id, customer_name: 'Renamed' } }, 'FORBIDDEN');
  t.fails(tok, 'customers.export', {}, 'FORBIDDEN'); t.fails(tok, 'orders.cancel', { order_id: 'VGS-SO-2026-0001' }, 'FORBIDDEN'); t.fails(tok, 'disp.cancel', { dispatch_entry_id: 'x' }, 'FORBIDDEN');
  t.fails(tok, 'orders.create', {}, 'FORBIDDEN'); t.fails(tok, 'orders.update', {}, 'FORBIDDEN');
});

test('A5b create and edit are separate on shared save endpoints', () => {
  const t = world(); const c = t.mkCust(); const mkc = (n, e, lv) => t.mk(n, e, { 'sales.customers': lv });
  const creator = mkc('Creator', 'cr@vgs.test', 'vc'), editor = mkc('Editor', 'ed@vgs.test', 've');
  const body = (id) => ({ customer: Object.assign({ customer_name: id ? c.customer_name : 'Fresh Party ' + Math.random().toString(36).slice(2, 6), city: 'Sonipat', phone: '98765 4' + String(Math.floor(1000 + Math.random() * 8999)) }, id ? { customer_id: id } : {}) });
  t.fails(creator, 'customers.save', body(c.customer_id), 'FORBIDDEN');
  assert.ok(t.call('customers.save', body(null), creator).ok || t.call('customers.save', body(null), creator).error.code !== 'FORBIDDEN');
  assert.notEqual(t.call('customers.save', body(null), editor).error && t.call('customers.save', body(null), editor).error.code, undefined);
  t.fails(editor, 'customers.save', body(null), 'FORBIDDEN');
});

test('A6 direct API calls cannot bypass: ordinary Admins, other users and unknown actions are refused', () => {
  const t = world(); const adm = t.mkUser('Plain Admin', 'padmin@vgs.test', 'Admin');
  ['access.users.list', 'access.users.invite', 'access.users.setPerms', 'access.templates.save', 'access.migrate', 'users.save', 'users.list', 'system.status', 'maintenance.repair'].forEach((a) => t.fails(adm, a, {}, 'FORBIDDEN'));
  const u = t.mk('Low', 'low@vgs.test', { 'sales.customers': 'v' });
  t.fails(u, 'access.users.setPerms', { user_id: 'USR-0001', perms: { home: 'v' } }, 'FORBIDDEN'); t.fails(u, 'users.save', { user: { name: 'X', email: 'x@x.test', role: 'Admin', password: 'Abcdefg1' } }, 'FORBIDDEN');
  assert.equal(t.call('does.not.exist', {}, u).error.code, 'NOT_FOUND'); assert.equal(t.call('customers.list', {}, 'forged-token').error.code, 'UNAUTHENTICATED'); assert.equal(t.call('customers.list', {}, '').error.code, 'UNAUTHENTICATED');
  const q = t.ok('access.users.list', {}, t.S); assert.ok(q.users.find((x) => x.is_super));
});

test('A7 deactivated or suspended users lose access immediately, even on a live session', () => {
  const t = world(); const a = t.invite('Dee', 'dee@vgs.test', { 'sales.customers': 'v' }); const tok = t.activate('dee@vgs.test').token;
  assert.ok(t.ok('customers.list', {}, tok));
  t.ok('access.users.setStatus', { user_id: a.user.user_id, status: 'Suspended' }, t.S); assert.equal(t.call('customers.list', {}, tok).error.code, 'UNAUTHENTICATED');
  assert.equal(t.call('auth.login', { email: 'dee@vgs.test', password: 'Worker123' }).ok, false);
  t.ok('access.users.setStatus', { user_id: a.user.user_id, status: 'Active' }, t.S); const t2 = t.login('dee@vgs.test', 'Worker123'); assert.ok(t.ok('customers.list', {}, t2));
  t.ok('access.users.setStatus', { user_id: a.user.user_id, status: 'Deactivated' }, t.S); assert.equal(t.call('customers.list', {}, t2).error.code, 'UNAUTHENTICATED');
  assert.equal(t.call('access.users.setStatus', { user_id: a.user.user_id, status: 'Active' }, t.S).ok, true, 'reactivation works');
});

test('A8 permission changes apply to sessions that are already open', () => {
  const t = world(); const a = t.invite('Eve', 'eve@vgs.test', { 'sales.specs': 'v' }); const tok = t.activate('eve@vgs.test').token;
  assert.notEqual((t.call('specs.list', {}, tok).error || {}).code, 'FORBIDDEN'); t.fails(tok, 'orders.cancel', {}, 'FORBIDDEN'); t.fails(tok, 'orders.get', {}, 'FORBIDDEN');
  t.ok('access.users.setPerms', { user_id: a.user.user_id, perms: { 'sales.specs': 'v', 'sales.orders': 'v' } }, t.S); assert.ok(t.ok('orders.list', {}, tok));
  t.ok('access.users.setPerms', { user_id: a.user.user_id, perms: { 'sales.orders': 'v' } }, t.S); t.fails(tok, 'specs.get', {}, 'FORBIDDEN'); assert.ok(t.ok('orders.list', {}, tok));
  assert.ok(!t.ok('meta.get', {}, tok).can.includes('specs.get')); assert.deepEqual(t.ok('access.me', {}, tok).grants, { 'sales.orders': 'v' });
});

test('A9 the Super Admin cannot be deleted, demoted, suspended or re-granted by anyone', () => {
  const t = world(); const row = t.ok('access.users.list', {}, t.S).users.find((x) => x.is_super);
  const adm = t.mkUser('Plain Admin', 'padmin@vgs.test', 'Admin');
  ['access.users.setStatus', 'access.users.update', 'access.users.setPerms'].forEach((a) => t.fails(adm, a, { user_id: row.user_id, status: 'Deactivated', perms: {}, user: { role: 'Viewer' } }, 'FORBIDDEN'));
  t.fails(t.S, 'access.users.setStatus', { user_id: row.user_id, status: 'Suspended' }, 'FORBIDDEN'); t.fails(t.S, 'access.users.update', { user_id: row.user_id, user: { role: 'Viewer' } }, 'FORBIDDEN');
  t.fails(t.S, 'users.save', { user: { user_id: row.user_id, name: 'Test Admin', email: 'admin@vgs.test', role: 'Sales', status: 'Active' } }, 'VALIDATION');
  t.fails(t.S, 'users.save', { user: { user_id: row.user_id, name: 'Test Admin', email: 'admin@vgs.test', role: 'Admin', status: 'Inactive' } }, 'VALIDATION');
  t.fails(t.S, 'access.users.invite', { user: { name: 'Second Boss', email: 'boss2@vgs.test', role: 'Admin' } }, 'VALIDATION');
  assert.equal(t.ok('access.users.list', {}, t.S).users.filter((x) => x.is_super).length, 1);
  { const hd = t.sheet('Users').grid[0], ix = hd.indexOf('is_super'); assert.equal(t.rows('Users').filter((r) => r[ix] === 'TRUE' || r[ix] === true).length, 1); }
});

test('A10 employees working at the same time never see each other\'s permissions', () => {
  const t = world(); const c = t.mkCust();
  const a = t.mk('Sales Only', 'sa@vgs.test', { 'sales.customers': 'v' }), b = t.mk('Packer', 'pk@vgs.test', { 'pack.dashboard': 'v', 'pack.report': 'v' }), c3 = t.mk('Nobody', 'nb@vgs.test', {});
  for (let i = 0; i < 25; i++) {
    assert.ok(t.call('customers.list', {}, a).ok); assert.equal(t.call('pack.report', {}, a).ok, false);
    assert.ok(t.call('pack.report', {}, b).ok); assert.equal(t.call('customers.list', {}, b).ok, false);
    assert.equal(t.call('customers.list', {}, c3).ok, false); assert.equal(t.call('pack.report', {}, c3).ok, false);
  }
  void c;
});

test('A11 every access change and refusal is audited, with who, whom, before and after', () => {
  const t = world(); const a = t.invite('Fay', 'fay@vgs.test', { 'sales.customers': 'v' }); const tok = t.activate('fay@vgs.test').token;
  t.ok('access.users.setPerms', { user_id: a.user.user_id, perms: { 'sales.customers': 'vc', 'sales.orders': 'v' } }, t.S);
  t.ok('access.users.setPerms', { user_id: a.user.user_id, perms: { 'sales.orders': 'v' } }, t.S);
  t.ok('access.users.setStatus', { user_id: a.user.user_id, status: 'Suspended', reason: 'left' }, t.S);
  t.ok('access.templates.save', { name: 'Sales Operator', perms: { 'sales.customers': 'vce' } }, t.S);
  t.fails(tok, 'orders.cancel', {});   // suspended now -> UNAUTHENTICATED, so use a live user for the refusal record
  const live = t.mk('Gus', 'gus@vgs.test', { 'sales.customers': 'v' }); t.fails(live, 'customers.export', {}, 'FORBIDDEN');
  const au = t.ok('audit.list', {}, t.S); const rows = au.rows || au.entries || au;
  const acts = JSON.stringify(rows);
  ['USER_INVITE', 'USER_ACTIVATED', 'PERM_ADD', 'PERM_REMOVE', 'PERM_CHANGE', 'USER_SUSPEND', 'TEMPLATE_SAVE', 'UNAUTHORIZED_ATTEMPT'].forEach((x) => assert.ok(acts.includes(x), 'audit is missing ' + x));
  const rem = (Array.isArray(rows) ? rows : []).find((r) => r.action === 'PERM_REMOVE'); assert.ok(rem && rem.previous_value === 'vc' && rem.new_value === '' && rem.user_name === 'Test Admin');
  assert.equal(t.VGS.auditVerify(t.rows('Audit_Log').length ? t.gctx().repo.t('Audit_Log').all() : []).ok, true, 'the audit chain is intact');
  const act = t.ok('access.users.activity', { user_id: a.user.user_id }, t.S); assert.ok(act.rows.length >= 4);
});

test('A12 templates are starting points only; each email is customised separately', () => {
  const t = world(); const tpls = t.ok('access.users.list', {}, t.S).templates; ['Sales Operator', 'Production Operator', 'Storekeeper', 'Packing Operator', 'Dispatch Operator'].forEach((n) => assert.ok(tpls.find((x) => x.name === n), n));
  const so = tpls.find((x) => x.name === 'Sales Operator'); const u1 = t.invite('S1', 's1@vgs.test', so.perms).user, u2 = t.invite('S2', 's2@vgs.test', so.perms).user;
  t.ok('access.users.setPerms', { user_id: u2.user_id, perms: { 'sales.customers': 'v' } }, t.S);
  const list = t.ok('access.users.list', {}, t.S).users; assert.deepEqual(list.find((x) => x.user_id === u1.user_id).perms, so.perms); assert.deepEqual(list.find((x) => x.user_id === u2.user_id).perms, { 'sales.customers': 'v' });
  t.ok('access.templates.save', { name: 'Sales Operator', perms: { 'sales.customers': 'v' } }, t.S);
  assert.deepEqual(t.ok('access.users.list', {}, t.S).users.find((x) => x.user_id === u1.user_id).perms, so.perms, 'editing a template never changes people already assigned');
  assert.equal(t.ok('access.users.invite', { user: { name: 'Titled', email: 'ti@vgs.test', designation: 'Production Manager' }, perms: {} }, t.S).user.modules.length, 0, 'a job title grants nothing');
});

test('A13 actions need View: granting an action level also grants View, nothing else', () => {
  const t = world(); const a = t.invite('Hal', 'hal@vgs.test', {}).user; const r = t.ok('access.users.setPerms', { user_id: a.user_id, perms: { 'sales.customers': 'c', 'bogus.tab': 'vcexr', 'home': 'cexr' } }, t.S);
  assert.deepEqual(r.user.perms, { 'sales.customers': 'vc' }); assert.ok(!('bogus.tab' in r.user.perms));
});

test('A14 existing role-based users keep exactly their access until converted, and conversion does not widen it', () => {
  const t = world(); const sales = t.mkUser('Old Sales', 'old@vgs.test', 'Sales'); const before = t.ok('meta.get', {}, sales).can.slice().sort();
  const row = t.ok('access.users.list', {}, t.S).users.find((x) => x.email === 'old@vgs.test'); assert.equal(row.legacy, true);
  assert.ok(before.includes('orders.create') && !before.includes('users.save'));
  assert.ok(t.ok('access.migrate', {}, t.S).converted >= 1);
  const after = t.ok('meta.get', {}, sales).can.slice().sort(); after.forEach((a) => assert.ok(before.includes(a), 'gained ' + a)); assert.ok(after.includes('orders.create'));
  assert.equal(t.ok('access.users.list', {}, t.S).users.find((x) => x.email === 'old@vgs.test').legacy, false);
});

/* A15/A16: the owner adds members DIRECTLY (role + permissions + password), no email and no activation code; the owner can reset a password. */
test('A15 direct add: the Super Admin creates a member with a password; they sign in at once and see only what was ticked; no email is sent', () => {
  const t = boot(), own = t.adminTok, mails = () => (t.env.state.mails || []).length, before = mails();
  const r = t.call('access.users.create', { user: { name: 'Direct Member', email: 'Direct@VGS.test', role: 'Sales', password: 'Member1234', must_change_password: false }, perms: { 'sales.customers': 'v' } }, own);
  assert.ok(r.ok, JSON.stringify(r.error)); assert.equal(r.data.user.status, 'Active'); assert.equal(mails(), before, 'nothing was emailed');
  const l = t.call('auth.login', { email: 'direct@vgs.test', password: 'Member1234' }); assert.ok(l.ok, 'signs in straight away, email is case-insensitive'); const tok = l.data.token;
  assert.ok(t.call('customers.list', {}, tok).ok, 'the ticked screen opens'); assert.equal(t.call('orders.list', {}, tok).ok, false, 'an unticked screen is refused by the server');
  assert.equal(t.call('customers.save', { customer: { customer_name: 'No Create', city: 'Delhi', phone: '9876543210', rate_per_cbm: '1' } }, tok).ok, false, 'View does not allow Create');
  assert.equal(t.call('access.users.create', { user: { name: 'Another', email: 'a@b.co', password: 'Member1234' } }, tok).ok, false, 'a member cannot add members');
  const row = t.rows('Users').filter((u) => u.includes('direct@vgs.test'))[0]; assert.ok(row && !JSON.stringify(row).includes('Member1234'), 'the password is stored only as a hash');
  const au = t.rows('Audit_Log').filter((a) => a.includes('USER_CREATE')); assert.equal(au.length, 1); assert.ok(!JSON.stringify(t.rows('Audit_Log')).includes('Member1234'), 'and never in the audit trail');
});
test('A15b direct add: duplicate email, weak password, Admin role and a bad email are refused; must_change_password defaults to on', () => {
  const t = boot(), own = t.adminTok, mk = (u) => t.call('access.users.create', { user: Object.assign({ name: 'Some Person', email: 'p@vgs.test', role: 'Viewer', password: 'Member1234' }, u), perms: {} }, own);
  assert.ok(mk({}).ok); const e = (r) => (r.ok ? '' : (r.error.details || []).map((d) => d.path).join());
  assert.equal(e(mk({})), 'email', 'duplicate'); assert.equal(e(mk({ email: 'q@vgs.test', password: 'abc' })), 'password'); assert.equal(e(mk({ email: 'q@vgs.test', password: 'allletters' })), 'password'); assert.equal(e(mk({ email: 'nope' })), 'email');
  assert.equal(e(mk({ email: 'r@vgs.test', role: 'Admin' })), 'role', 'admin accounts cannot be created here');
  const l = t.call('auth.login', { email: 'p@vgs.test', password: 'Member1234' }); assert.ok(l.ok); assert.equal(t.call('meta.get', {}, l.data.token).data.user.must_change_password, true, 'asked to change the password at first sign-in unless the owner turns it off');
});
test('A16 the Super Admin resets a member\'s password; the old one stops working, a lock-out is cleared, and nobody else may do it', () => {
  const t = boot(), own = t.adminTok; const m = t.call('access.users.create', { user: { name: 'Reset Me', email: 'reset@vgs.test', role: 'Viewer', password: 'Member1234' }, perms: {} }, own).data.user;
  for (let i = 0; i < 5; i++) t.call('auth.login', { email: 'reset@vgs.test', password: 'wrong' + i + 'xx' }); assert.equal(t.call('auth.login', { email: 'reset@vgs.test', password: 'Member1234' }).ok, false, 'locked out');
  const bad = t.call('access.users.setPassword', { user_id: m.user_id, password: 'short' }, own); assert.equal(bad.ok, false);
  const r = t.call('access.users.setPassword', { user_id: m.user_id, password: 'Fresh5678pw', must_change_password: false }, own); assert.ok(r.ok, JSON.stringify(r.error));
  assert.equal(t.call('auth.login', { email: 'reset@vgs.test', password: 'Member1234' }).ok, false, 'old password dead'); assert.ok(t.call('auth.login', { email: 'reset@vgs.test', password: 'Fresh5678pw' }).ok, 'new password works and the lock-out is cleared');
  const tok = t.call('auth.login', { email: 'reset@vgs.test', password: 'Fresh5678pw' }).data.token; assert.equal(t.call('access.users.setPassword', { user_id: m.user_id, password: 'Other5678pw' }, tok).ok, false, 'a member cannot reset passwords');
  assert.equal(t.call('access.users.setPassword', { user_id: t.admin.user_id, password: 'Owner5678pw' }, own).ok, false, 'the owner changes their own password from the user menu');
  assert.ok(t.rows('Audit_Log').some((a) => a.includes('USER_PASSWORD_SET')) && !JSON.stringify(t.rows('Audit_Log')).includes('Fresh5678pw'));
});
