/* Backend verification for customer duplicate prevention (SAL-002) and Excel import / export (SAL-001): customers.check, customers.export, customers.import.check / confirm.
   node --test tests/customers-import.test.js   (and once more with FILE_ORDER=reverse). Test data only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
const err = (r) => (r.ok ? null : r.error);
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const G1 = gstin('06', 'ABCDE1234F', '1'), G2 = gstin('07', 'PQRST5678K', '1'), G3 = gstin('09', 'LMNOP9012Q', '1');
const row = (n, over) => Object.assign({ row: n, customer_name: 'Import Party ' + n, city: 'Panipat', phone: '9811' + String(100000 + n), rate_per_cbm: 12000 }, over || {});
function world() {
  const t = boot(), sales = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer');
  const a = t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', gstin: G1, brand_name: 'Arctic' }), b = t.mkCust({ customer_name: 'Beta Industries', city: 'Delhi', phone: '9876500002' });
  return { t, sales, view, a, b, chk: (rows, tok) => t.call('customers.import.check', { rows }, tok || sales), ok: (act, p, tok) => t.ok(act, p, tok || sales), conf: (p, tok) => t.call('customers.import.confirm', p, tok || sales) };
}
const byRow = (r, n) => r.rows.filter((x) => x.row === n)[0];

test('I1 check: clean rows pass; every field rule is reported with the row and field; nothing is written', () => {
  const w = world(), before = JSON.stringify(w.t.sheet('Customers').grid);
  const r = w.ok('customers.import.check', { rows: [row(2), row(3, { phone: '12' }), row(4, { gstin: 'BADGSTIN' }), row(5, { rate_per_cbm: 'abc' }), row(6, { email: 'x@' }), row(7, { city: '' }), row(8, { status: 'Maybe' })] });
  assert.equal(byRow(r, 2).status, 'ok'); assert.deepEqual(r.summary, { total: 7, ok: 1, review: 0, error: 6 });
  const f = (n) => byRow(r, n).errors.map((e) => e.field);
  assert.ok(f(3).includes('phone')); assert.ok(f(4).includes('gstin')); assert.ok(f(5).includes('rate_per_cbm')); assert.ok(f(6).includes('email')); assert.ok(f(7).includes('city')); assert.ok(f(8).includes('status'));
  assert.equal(JSON.stringify(w.t.sheet('Customers').grid), before, 'a preview writes nothing');
  assert.equal(err(w.chk([])).code, 'VALIDATION'); assert.equal(err(w.chk(Array.from({ length: 501 }, (_, i) => row(i + 2)))).code, 'VALIDATION');
  assert.equal(err(w.chk([row(2)], w.view)).code, 'FORBIDDEN');
});

test('I2 duplicates against existing customers: GSTIN and same name + city block; similar names and shared phones need a decision; matches are shown', () => {
  const w = world();
  const r = w.ok('customers.import.check', { rows: [
    row(2, { customer_name: 'Gamma One', gstin: G1 }),                                   // GSTIN of Alpha → block
    row(3, { customer_name: 'beta  industries', city: 'DELHI' }),                         // same name + city as Beta → block
    row(4, { customer_name: 'Alpha Coolers Private Limited', city: 'Panipat' }),          // similar to Alpha (company words ignored) → review
    row(5, { customer_name: 'Delta Fans', phone: '+91 98765-00002' }),                    // phone of Beta → review
    row(6, { customer_name: 'Betta Industries', city: 'Gurgaon' }),                       // one-letter typo of Beta → review
    row(7, { customer_name: 'Zenith Plastics', gstin: G3 })] });                          // clean
  assert.equal(byRow(r, 2).status, 'error'); assert.equal(byRow(r, 2).errors[0].kind, 'same_gstin'); assert.equal(byRow(r, 2).errors[0].matches[0].customer_id, w.a.customer_id);
  assert.equal(byRow(r, 3).status, 'error'); assert.equal(byRow(r, 3).errors[0].kind, 'same_name_city');
  assert.equal(byRow(r, 4).status, 'review'); assert.equal(byRow(r, 4).warnings[0].kind, 'similar_name'); assert.equal(byRow(r, 4).warnings[0].matches[0].customer_name, 'Alpha Coolers Pvt Ltd');
  assert.equal(byRow(r, 5).status, 'review'); assert.equal(byRow(r, 5).warnings[0].kind, 'shared_phone'); assert.equal(byRow(r, 5).warnings[0].matches[0].customer_id, w.b.customer_id);
  assert.equal(byRow(r, 6).status, 'review'); assert.equal(byRow(r, 6).warnings[0].kind, 'similar_name');
  assert.equal(byRow(r, 7).status, 'ok');
});

test('I3 duplicates inside the file: the second occurrence is flagged against the first; rows that fail are not used as a reference', () => {
  const w = world();
  const r = w.ok('customers.import.check', { rows: [row(2, { customer_name: 'Omega Foams', gstin: G2 }), row(3, { customer_name: 'OMEGA foams', city: 'panipat' }), row(4, { customer_name: 'Sigma', gstin: G2 }), row(5, { customer_name: 'Omega Foam', city: 'Rohtak', phone: '9811100002' }),
    row(6, { customer_name: 'Bad One', phone: '1' }), row(7, { customer_name: 'Bad One', city: 'Panipat' })] });
  assert.equal(byRow(r, 2).status, 'ok');
  assert.equal(byRow(r, 3).status, 'error'); assert.match(byRow(r, 3).errors[0].message, /file row 2/); assert.equal(byRow(r, 4).errors[0].kind, 'same_gstin');
  assert.equal(byRow(r, 5).status, 'review', 'similar to the first row'); assert.ok(byRow(r, 5).warnings.some((x) => /file row 2/.test(x.message)));
  assert.equal(byRow(r, 6).status, 'error'); assert.notEqual(byRow(r, 7).status, 'error', 'a row that is itself invalid does not make the next one a duplicate');
});

test('I4 import never overwrites: an existing Customer ID is refused, an unknown one is ignored and a new one issued; Sales cannot import bank accounts or Inactive customers', () => {
  const w = world();
  const r = w.ok('customers.import.check', { rows: [row(2, { customer_id: w.a.customer_id, customer_name: 'Renamed Alpha' }), row(3, { customer_id: 'CUST-9999' }), row(4, { account_number: '123456789012' }), row(5, { status: 'Inactive' })] });
  assert.equal(byRow(r, 2).status, 'error'); assert.equal(byRow(r, 2).errors[0].field, 'customer_id');
  assert.equal(byRow(r, 3).status, 'ok'); assert.match(byRow(r, 3).notes[0], /ignored/);
  assert.ok(byRow(r, 4).errors.some((e) => e.field === 'account_number')); assert.ok(byRow(r, 5).errors.some((e) => e.field === 'status'));
  const ra = w.t.ok('customers.import.check', { rows: [row(4, { account_number: '123456789012' }), row(5, { status: 'Inactive' })] }, w.t.adminTok); assert.equal(ra.summary.ok, 2, 'an administrator may');
});

test('I5 confirm: clean rows are created with new unique backend IDs; errors and unapproved warnings are skipped; approval needs a reason; everything is audited', () => {
  const w = world(), n0 = w.t.rows('Customers').length;
  const rows = [row(2, { customer_name: 'Omega Foams', gstin: G2, billing_address: '1 Mill Road', delivery_address: 'Plot 9', payment_terms: '45 days', brand_name: 'Omega' }), row(3, { customer_name: 'Omega Foams' }), row(4, { customer_name: 'Alpha Coolers Private Limited' }), row(5, { customer_name: 'Zenith Plastics' }), row(6, { phone: 'x' })];
  const none = w.ok('customers.import.confirm', { rows, file_name: 'customers.xlsx' });
  assert.deepEqual(none.created.map((x) => x.row), [2, 3, 5].filter((x) => x !== 3), 'row 3 repeats row 2 (error), row 4 needs approval, row 6 is invalid'); assert.equal(none.summary.skipped, 3);
  assert.match(none.skipped.filter((x) => x.row === 4)[0].reason, /not approved/);
  const ids = none.created.map((x) => x.customer_id); assert.equal(new Set(ids).size, 2); ids.forEach((id) => assert.match(id, /^CUST-/)); assert.equal(w.t.rows('Customers').length, n0 + 2);
  const c = w.ok('customers.list', {}).customers.filter((x) => x.customer_id === ids[0])[0]; assert.equal(c.billing_address, '1 Mill Road'); assert.equal(c.delivery_address, 'Plot 9'); assert.equal(c.payment_terms, '45 days'); assert.equal(c.status, 'Active'); assert.equal(c.version, 1);
  const bad = w.conf({ rows, allow: [4] }); assert.equal(err(bad).code, 'VALIDATION'); assert.ok((err(bad).details || []).some((d) => d.path === 'allow_reason'), 'an exception needs a reason');
  const yes = w.ok('customers.import.confirm', { rows: [rows[2]], allow: [4], allow_reason: 'Different legal entity, same group', file_name: 'customers.xlsx' }); assert.equal(yes.summary.created, 1); assert.equal(yes.summary.exceptions, 1);
  const audit = w.t.rows('Audit_Log').map((r) => r.join(' | ')); assert.ok(audit.filter((x) => x.includes('CUSTOMER_CREATE') && x.includes('Excel import: customers.xlsx')).length >= 3);
  assert.ok(audit.some((x) => x.includes('CUSTOMER_DUPLICATE_EXCEPTION') && x.includes('Different legal entity'))); assert.ok(audit.some((x) => x.includes('CUSTOMER_IMPORT')));
  assert.equal(w.t.call('audit.verify', {}, w.t.adminTok).data.ok !== false, true);
});

test('I6 confirm re-checks against the sheet as it is now, and running it twice creates nothing twice', () => {
  const w = world(), rows = [row(2, { customer_name: 'Omega Foams' }), row(3, { customer_name: 'Zenith Plastics' })];
  const pre = w.ok('customers.import.check', { rows }); assert.equal(pre.summary.ok, 2);
  w.t.mkCust({ customer_name: 'Omega Foams', city: 'Panipat', phone: '9000000099' });                  // someone adds it while the preview is open
  const r = w.ok('customers.import.confirm', { rows }); assert.deepEqual(r.created.map((x) => x.row), [3]); assert.match(r.skipped[0].reason, /already exists/);
  const again = w.ok('customers.import.confirm', { rows }); assert.equal(again.created.length, 0, 'a double click or a retry creates nothing'); assert.equal(again.skipped.length, 2);
});

test('I7 account numbers: only an administrator imports them; they are stored encrypted and never echoed', () => {
  const w = world(); const rows = [row(2, { customer_name: 'Omega Foams', account_number: '123456789012' })];
  const s = w.conf({ rows }); assert.equal(err(s), null); assert.equal(s.data.created.length, 0, 'Sales: the row is refused');
  const a = w.t.ok('customers.import.confirm', { rows }, w.t.adminTok); assert.equal(a.created.length, 1);
  assert.ok(!JSON.stringify(w.t.sheet('Customer_Banking').grid).includes('123456789012'), 'stored encrypted'); assert.ok(!JSON.stringify(a).includes('123456789012'));
  assert.equal(w.t.ok('customers.revealAccount', { customer_id: a.created[0].customer_id }, w.t.adminTok).account_number, '123456789012');
});

test('I8 export: every field; administrators get full account numbers (audited), everyone else the masked ones', () => {
  const w = world(); w.t.ok('customers.save', { customer: { customer_id: w.a.customer_id, expected_version: w.a.version, customer_name: w.a.customer_name, city: w.a.city, phone: w.a.phone, rate_per_cbm: 12000, gstin: G1, account_number: '998877665544', billing_address: 'B-1', delivery_address: 'D-2', payment_terms: '30 days' } }, w.t.adminTok);
  const ad = w.t.ok('customers.export', {}, w.t.adminTok), sa = w.ok('customers.export', {});
  const pick = (r) => r.customers.filter((x) => x.customer_id === w.a.customer_id)[0];
  assert.equal(ad.account_numbers, 'full'); assert.equal(pick(ad).account_number, '998877665544'); assert.equal(sa.account_numbers, 'masked'); assert.equal(pick(sa).account_number, '••••5544'); assert.ok(!JSON.stringify(sa).includes('998877665544'));
  ['customer_id', 'customer_name', 'brand_name', 'city', 'contact_person', 'phone', 'email', 'gstin', 'rate_per_cbm', 'billing_address', 'delivery_address', 'payment_terms', 'status'].forEach((k) => assert.ok(k in pick(ad), k));
  assert.equal(pick(ad).billing_address, 'B-1'); assert.equal(sa.customers.length, 2);
  assert.ok(w.t.rows('Audit_Log').some((r) => r.join('|').includes('CUSTOMER_EXPORT') && r.join('|').includes('1 account numbers included'))); assert.equal(err(w.t.call('customers.export', {}, w.view)).code, 'FORBIDDEN');
});

test('I9 customers.check: the same engine for one customer typed by hand; the customer being edited is not its own duplicate', () => {
  const w = world();
  const r = w.ok('customers.check', { customer: { customer_name: 'Alpha Coolers', city: 'Sonipat', phone: '98765 00002', gstin: '' } });
  assert.equal(r.blocks.length, 0, 'the same name without the company words is a warning, not a block'); assert.deepEqual(r.warns.map((x) => x.kind).sort(), ['shared_phone', 'similar_name']);
  assert.equal(w.ok('customers.check', { customer: { customer_name: 'Unit 1 Traders', city: 'Sonipat' } }).warns.length, 0); assert.equal(w.ok('customers.check', { customer: { customer_name: 'Unit 2 Traders', city: 'Delhi' } }).warns.length, 0);
  w.t.mkCust({ customer_name: 'Unit 1 Traders', city: 'Sonipat', phone: '9000012345' }); assert.equal(w.ok('customers.check', { customer: { customer_name: 'Unit 2 Traders', city: 'Delhi' } }).warns.length, 0, 'numbered units are different customers');
  const x = w.ok('customers.check', { customer: { customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat' } }); assert.equal(x.blocks[0].kind, 'same_name_city');
  const own = w.ok('customers.check', { customer: { customer_id: w.a.customer_id, customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', gstin: G1, phone: '9876500001' } }); assert.deepEqual(own, { blocks: [], warns: [] });
  const g = w.ok('customers.check', { customer: { customer_name: 'Brand New', city: 'X', gstin: G1 } }); assert.equal(g.blocks[0].kind, 'same_gstin');
  const e = w.ok('customers.check', { customer: {} }); assert.deepEqual(e, { blocks: [], warns: [] });
});

test('I10 an older Customers tab without the three new columns is upgraded on the right by the first customer request; no row changes', () => {
  const w = world(), t = w.t; const sh = t.sheet('Customers'); const keep = sh.grid.map((r) => r.slice(0, 16));
  sh.grid.forEach((r) => r.splice(16)); [...t.env.state.cache.keys()].filter((k) => k.indexOf('sales.custcols.') === 0).forEach((k) => t.env.state.cache.delete(k));
  assert.equal(sh.grid[0].length, 16);
  const r = w.ok('customers.list', {}, w.view ? w.sales : w.sales); assert.equal(r.customers.length, 2);
  assert.deepEqual(sh.grid[0].slice(16, 19), ['billing_address', 'delivery_address', 'payment_terms']); keep.forEach((row, i) => row.forEach((v, j) => assert.equal(sh.grid[i][j], v)));
  const s = w.ok('customers.import.confirm', { rows: [row(2)] }); assert.equal(s.created.length, 1);
  assert.ok(t.rows('Audit_Log').some((r) => r.join('|').includes('SCHEMA_UPGRADE') && r.join('|').includes('billing_address')));
});
