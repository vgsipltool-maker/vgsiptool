/* Network access (Super Admin only): which networks members may sign in from. */
const test = require('node:test'); const assert = require('node:assert/strict');
const { boot } = require('./helpers');

const OFFICE = '203.0.113.0/24', HOME = '198.51.100.7';
const at = (ip) => ({ ip });
function world() {
  const t = boot(); const S = t.adminTok; const N = t.VGS.NET;
  const member = t.mkUser('Asha', 'asha@vgs.test', 'Sales');
  const save = (enforce, allowed, extra) => t.call('access.network.save', Object.assign({ enforce, allowed }, extra || {}), S, at('192.0.2.1'));
  const on = () => { const r = save(true, [{ cidr: OFFICE, label: 'Office' }, { cidr: HOME }]); assert.ok(r.ok, JSON.stringify(r.error)); };
  return Object.assign(t, { S, N, member, save, on });
}

test('N1 addresses and ranges are parsed exactly (IPv4, IPv6, mapped, nonsense)', () => {
  const { N } = world();
  const J = (x) => JSON.stringify(x);   // objects come from the backend's own context, so compare values
  assert.equal(J(N.parseIp('203.0.113.7')), J({ v: 4, b: [203, 0, 113, 7] }));
  assert.equal(J(N.parseIp('::ffff:203.0.113.7')), J({ v: 4, b: [203, 0, 113, 7] }), 'an IPv4 address in IPv6 clothing is the IPv4 address');
  assert.equal(N.parseIp('::1').v, 6); assert.equal(N.parseIp('2001:db8::1').b.length, 16);
  assert.equal(N.parseIp('2001:db8:0:0:0:0:0:1').b.join(), N.parseIp('2001:db8::1').b.join());
  ['', 'abc', '999.1.1.1', '1.2.3', '1.2.3.4.5', '2001:::1', '2001:db8::1::2', 'g::1', null, undefined].forEach((x) => assert.equal(N.parseIp(x), null, String(x)));
  assert.equal(N.parseRule('203.0.113.9/24').text, '203.0.113.0/24', 'host bits are cleared');
  assert.equal(N.parseRule('203.0.113.9').text, '203.0.113.9');
  assert.equal(N.parseRule('2001:db8::/32').text, '2001:db8::/32');
  ['203.0.113.0/33', '2001:db8::/129', '1.2.3.4/', '1.2.3.4/x', 'x/24', '/24'].forEach((x) => assert.equal(N.parseRule(x), null, x));
});

test('N2 matching: inside a range yes, outside no, exact addresses exact, versions never mix', () => {
  const { N } = world(); const m = (ip, rule) => N.matches(N.parseIp(ip), N.parseRule(rule));
  assert.ok(m('203.0.113.1', OFFICE)); assert.ok(m('203.0.113.255', OFFICE)); assert.ok(!m('203.0.114.1', OFFICE)); assert.ok(!m('203.0.112.255', OFFICE));
  assert.ok(m('198.51.100.7', HOME)); assert.ok(!m('198.51.100.8', HOME));
  assert.ok(m('10.1.2.3', '10.0.0.0/8')); assert.ok(m('1.2.3.4', '0.0.0.0/0')); assert.ok(m('10.7.200.1', '10.7.192.0/20')); assert.ok(!m('10.7.208.1', '10.7.192.0/20'));
  assert.ok(m('2001:db8:1::5', '2001:db8::/32')); assert.ok(!m('2001:db9::5', '2001:db8::/32')); assert.ok(m('::ffff:203.0.113.9', OFFICE));
  assert.ok(!m('::1', '0.0.0.0/0'), 'IPv6 is not matched by an IPv4 rule');
});

test('N3 off by default: nobody is restricted, even when the server passes an address', () => {
  const t = world();
  assert.equal(t.call('auth.login', { email: 'asha@vgs.test', password: 'Sales1234' }, undefined, at('8.8.8.8')).ok, true);
  assert.equal(t.call('access.network.get', {}, t.S, at('8.8.8.8')).data.enforce, false);
});

test('N4 only the Super Admin can see or change it', () => {
  const t = world();
  ['access.network.get', 'access.network.save'].forEach((a) => { const r = t.call(a, { enforce: true, allowed: [] }, t.member, at('203.0.113.5')); assert.equal(r.ok, false); assert.equal(r.error.code, 'FORBIDDEN', a); });
  assert.equal(t.call('access.network.get', {}, t.S, at('192.0.2.1')).data.your_ip, '192.0.2.1', 'the owner is shown the address the server sees');
});

test('N5 saving validates, normalises, de-duplicates and asks before locking everyone out', () => {
  const t = world();
  const bad = t.save(true, [{ cidr: 'not-an-address' }, { cidr: OFFICE }]); assert.equal(bad.ok, false); assert.equal(bad.error.code, 'VALIDATION'); assert.match(bad.error.details[0].path, /allowed\.0\.cidr/);
  assert.equal(t.call('access.network.get', {}, t.S, at('1.1.1.1')).data.enforce, false, 'a refused save changes nothing');
  const r = t.save(true, [{ cidr: '203.0.113.9/24', label: 'Office' }, { cidr: '203.0.113.0/24', label: 'dup' }, { cidr: HOME, label: 'x'.repeat(200) }]); assert.ok(r.ok);
  assert.equal(JSON.stringify(r.data.allowed.map((x) => x.cidr)), JSON.stringify([OFFICE, HOME])); assert.equal(r.data.allowed[1].label.length, 60); assert.ok(r.data.allowed[0].added_by);
  const empty = t.save(true, []); assert.equal(empty.ok, false); assert.equal(empty.error.code, 'CONFIRM_REQUIRED');
  assert.ok(t.save(true, [], { confirm_empty: true }).ok); assert.ok(t.save(false, []).ok, 'switching it off needs no confirmation');
  assert.equal(t.save(true, Array.from({ length: 51 }, (_, i) => ({ cidr: '10.0.0.' + i }))).ok, false, 'at most 50 networks');
});

test('N6 enforcement: members only from allowed networks, on sign-in AND on every later call; the owner never', () => {
  const t = world(); t.on();
  const login = (email, pw, ip) => t.call('auth.login', { email, password: pw }, undefined, ip === undefined ? undefined : at(ip));
  assert.equal(login('asha@vgs.test', 'Sales1234', '203.0.113.50').ok, true, 'inside the office range');
  assert.equal(login('asha@vgs.test', 'Sales1234', '198.51.100.7').ok, true, 'the single allowed address');
  const out = login('asha@vgs.test', 'Sales1234', '8.8.8.8'); assert.equal(out.ok, false); assert.equal(out.error.code, 'NETWORK_BLOCKED');
  assert.equal(login('asha@vgs.test', 'wrong-password', '8.8.8.8').error.code, 'NETWORK_BLOCKED', 'refused before the password is even checked');
  assert.equal(login('nobody@vgs.test', 'x', '8.8.8.8').error.code, 'NETWORK_BLOCKED', 'an unknown email gets the same answer');
  assert.equal(login('asha@vgs.test', 'Sales1234', '').error.code, 'NETWORK_BLOCKED', 'an address the server could not determine is blocked, not waved through');
  assert.equal(t.call('meta.get', {}, t.member, at('203.0.113.9')).ok, true, 'a session works from the office');
  const moved = t.call('meta.get', {}, t.member, at('8.8.8.8')); assert.equal(moved.ok, false); assert.equal(moved.error.code, 'NETWORK_BLOCKED', 'the same session carried to another network is refused');
  assert.equal(login('admin@vgs.test', 'Adm1nPass!', '8.8.8.8').ok, true, 'the Super Admin can sign in from anywhere');
  assert.equal(t.call('access.network.get', {}, t.S, at('8.8.8.8')).ok, true, 'and keep managing it from anywhere');
  assert.equal(t.call('auth.login', { email: 'asha@vgs.test', password: 'Sales1234' }).ok, true, 'internal calls with no address (the Sheets sync) are not checked');
});

test('N7 turning it off restores access at once; blocked attempts are listed; every change is audited', () => {
  const t = world(); t.on();
  t.call('auth.login', { email: 'asha@vgs.test', password: 'Sales1234' }, undefined, at('8.8.8.8')); t.call('auth.login', { email: 'asha@vgs.test', password: 'Sales1234' }, undefined, at('8.8.8.8')); t.call('meta.get', {}, t.member, at('9.9.9.9'));
  const g = t.call('access.network.get', {}, t.S, at('192.0.2.1')).data; assert.equal(g.enforce, true); assert.equal(g.recent_blocked.length, 2, 'one line per address and person');
  const row = g.recent_blocked.find((x) => x.ip === '8.8.8.8'); assert.equal(row.count, 2); assert.equal(row.who, 'asha@vgs.test');
  assert.ok(t.save(false, g.allowed).ok);
  assert.equal(t.call('meta.get', {}, t.member, at('8.8.8.8')).ok, true, 'back to normal at once');
  const audit = t.call('audit.list', { module: 'Users' }, t.S); const log = JSON.stringify(audit);
  assert.match(log, /NETWORK_POLICY/); assert.match(log, /203\.0\.113\.0\/24/);
  assert.equal(t.call('access.network.get', {}, t.S, at('192.0.2.1')).data.allowed.length, 2, 'the list is kept while enforcement is off');
});
