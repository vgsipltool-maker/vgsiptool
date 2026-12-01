/* Backend verification for Appearance & Theme: company default stored in System_Settings, admin only, validated, audited, delivered with meta.get. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

const mk = () => { const t = boot(); const sales = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'); return { t, sales: sales.token || t.login('sam@vgs.test', 'Sales1234') }; };

test('T1 theme: nothing saved -> meta.get reports the built-in default and personal preferences allowed', () => {
  const { t } = mk(); const m = t.ok('meta.get', {}, t.adminTok);
  assert.equal(m.theme.company, null); assert.equal(m.theme.allow_personal, true);
});

test('T2 theme: administrator saves a company theme; every user receives it; the rows are in System_Settings and audited', () => {
  const { t, sales } = mk();
  const r = t.ok('settings.themeSave', { theme: { accent: 'ocean', bg: 'deeper', mode: 'dark', font: 'poppins', size: 'large', weight: 'medium', depth: 'elevated', radius: 16, density: 'spacious', rows: 'relaxed', header: 'strong', controls: 'large', sidebar: 'deep', surface: 'tinted' }, allow_personal: false }, t.adminTok);
  assert.ok(r.changed >= 1); assert.equal(r.theme.company.accent, 'ocean'); assert.equal(r.theme.company.radius, 16); assert.equal(r.theme.allow_personal, false);
  const m = t.ok('meta.get', {}, sales); assert.equal(m.theme.company.font, 'poppins'); assert.equal(m.theme.allow_personal, false);
  const rows = t.rows('System_Settings').filter((x) => /^theme_/.test(x[0])); assert.deepEqual(rows.map((x) => x[0]).sort(), ['theme_allow_personal', 'theme_company']);
  const aud = t.ok('audit.list', { limit: 200 }, t.adminTok).rows.filter((a) => a.action === 'SETTING_CHANGE' && /^theme_/.test(a.ref_id)); assert.ok(aud.length >= 2, 'both changes audited');
  assert.equal(t.ok('settings.themeSave', { theme: m.theme.company, allow_personal: false }, t.adminTok).changed, 0, 'saving the same theme again changes nothing');
});

test('T3 theme: only an administrator may save or reset it', () => {
  const { t, sales } = mk();
  for (const [a, p] of [['settings.themeSave', { theme: { accent: 'teal' } }], ['settings.themeReset', {}]]) { const r = t.call(a, p, sales); assert.equal(r.ok, false); assert.equal(r.error.code, 'FORBIDDEN'); }
  assert.equal(t.ok('meta.get', {}, sales).theme.company, null);
});

test('T4 theme: unknown values are dropped and replaced by defaults; radius is limited; a bad custom colour is refused', () => {
  const { t } = mk();
  const r = t.ok('settings.themeSave', { theme: { accent: 'neon', font: 'comic', size: 'huge', radius: 99, evil: '<script>', bg: 'deeper' } }, t.adminTok);
  const c = r.theme.company; assert.equal(c.accent, 'turquoise'); assert.equal(c.font, 'inter'); assert.equal(c.size, 'medium'); assert.equal(c.radius, 12); assert.equal(c.bg, 'deeper'); assert.equal(c.evil, undefined);
  const bad = t.call('settings.themeSave', { theme: { accent: 'custom', custom: 'red' } }, t.adminTok); assert.equal(bad.ok, false); assert.equal(bad.error.code, 'VALIDATION');
  const good = t.ok('settings.themeSave', { theme: { accent: 'custom', custom: '#ABC' } }, t.adminTok); assert.equal(good.theme.company.custom, '#aabbcc');
});

test('T5 theme: reset returns everyone to the built-in default and re-enables personal preferences', () => {
  const { t, sales } = mk();
  t.ok('settings.themeSave', { theme: { accent: 'emerald' }, allow_personal: false }, t.adminTok);
  const r = t.ok('settings.themeReset', {}, t.adminTok); assert.equal(r.theme.company, null); assert.equal(r.theme.allow_personal, true);
  const m = t.ok('meta.get', {}, sales); assert.equal(m.theme.company, null);
  assert.equal(t.ok('settings.themeReset', {}, t.adminTok).changed, 0);
});

test('T6 theme: saving an appearance never touches company settings, orders or customers', () => {
  const { t } = mk(); const c = t.mkCust({}); const before = JSON.stringify({ s: t.ok('meta.get', {}, t.adminTok).settings, c: t.rows('Customers'), o: t.rows('Sales_Orders') });
  t.ok('settings.themeSave', { theme: { accent: 'slate', radius: 4 } }, t.adminTok);
  assert.equal(JSON.stringify({ s: t.ok('meta.get', {}, t.adminTok).settings, c: t.rows('Customers'), o: t.rows('Sales_Orders') }), before); assert.ok(c.customer_id);
});
