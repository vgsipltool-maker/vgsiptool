/* Google Sheets -> Supabase sync. node --test server/test/sheet-sync.test.js  (embedded PostgreSQL 16; no Google involved) */
process.env.VGS_NO_ENV_FILE = '1';   // tests never read server/.env
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createEngine } = require('../src/engine');
const { createServer, loadConfig } = require('../src/index');
const ss = require('../src/sheet-sync');

const SECRET = 's'.repeat(48);
let e, tok;
const api = (action, payload) => e.handle({ token: tok, action, payload: payload || {} });
const ok = (action, payload) => { const r = api(action, payload); assert.ok(r.ok, action + ' ' + JSON.stringify(r.error)); return r.data; };
const rowsOf = (table) => e.ctx().repo.t(table).all();
const one = (table, key, id) => rowsOf(table).filter((r) => r[key] === id)[0];

/** What the Google sheet would show for a tab right now: every code column, plus one legacy column the app does not know. */
function sheet(tab) {
  const cols = e.VGS.SCHEMA[tab].concat(['legacy_note']);
  return { headers: cols, rows: rowsOf(tab).map((r) => cols.map((c) => (c === 'legacy_note' ? 'x' : r[c]))) };
}
const col = (sh, c) => sh.headers.indexOf(c);
const edit = (sh, keyCol, key, c, v) => { const r = sh.rows.filter((x) => String(x[col(sh, keyCol)]) === key)[0]; r[col(sh, c)] = v; return sh; };
const send = (tab, sh, extra) => ss.processSnapshot(e, Object.assign({ spreadsheet_id: 'SHEET-1', tab, headers: sh.headers, rows: sh.rows, edited_by: 'priya@vgsipl.com' }, extra || {}));
const logs = () => e.db.q('select * from sheet_sync_log order by id', []);
const audits = (action) => rowsOf('Audit_Log').filter((a) => a.action === action);

test.before(() => {
  e = createEngine({ db: { kind: 'pglite', schemaSql: require('../src/schema').schemaSql(), mail: { sink: true } }, dataKey: 'k'.repeat(64) });
  const u = e.VGS.bootstrapAdmin(e.ctx(), 'Sync Admin', 'sync@vgs.test', 'Adm1nPass!');
  const c = e.ctx(); c.lock.run(() => { const r = c.repo.users.byId(u.user_id); r.must_change_password = false; c.repo.users.save(r); });
  tok = e.handle({ action: 'auth.login', payload: { email: 'sync@vgs.test', password: 'Adm1nPass!' } }).data.token;
});
test.after(() => e.close());

const newCust = (name, city) => ok('customers.save', { customer: { customer_name: name, city: city || 'Sonipat', phone: '98765 41001', email: 'a@b.co', rate_per_cbm: '12000' } }).customer;

test('S1 only master-data tabs can be synced: orders, ledgers, users and the audit trail are refused', () => {
  ['Users', 'Sales_Orders', 'Audit_Log', 'RM_Stock_Ledger', 'FG_Stock_Movements', 'Customer_Banking', 'Counters', 'Nope'].forEach((t) => {
    assert.throws(() => ss.processSnapshot(e, { tab: t, headers: ['a'], rows: [['b']] }), (x) => x.status === 400, t);
  });
});

test('S2 first contact is a baseline: it is recorded, nothing is applied, differences are only reported', () => {
  const c1 = newCust('Alpha Coolers'); const sh = sheet('Customers'); edit(sh, 'customer_id', c1.customer_id, 'city', 'Panipat');   // sheet already differs
  const r = send('Customers', sh); assert.equal(r.mode, 'baseline'); assert.equal(r.summary.baseline_differences, 1); assert.equal(r.summary.updated, 0);
  assert.equal(one('Customers', 'customer_id', c1.customer_id).city, 'Sonipat', 'database untouched');
  assert.equal(logs().filter((l) => l.mode === 'baseline').length, 1);
});

test('S3 an edit in the sheet is applied THROUGH THE APP RULES, audited, and visible to the app at once', () => {
  const c = rowsOf('Customers')[0], sh = sheet('Customers'); edit(sh, 'customer_id', c.customer_id, 'phone', '9811122233'); edit(sh, 'customer_id', c.customer_id, 'rate_per_cbm', 13500);
  const before = c.version, r = send('Customers', sh);
  assert.equal(r.summary.updated, 1); assert.deepEqual(r.accepted.length, 1);
  const now = one('Customers', 'customer_id', c.customer_id); assert.equal(now.phone, '9811122233'); assert.equal(now.rate_per_cbm, 13500); assert.equal(now.version, before + 1, 'the app version moved');
  assert.ok(audits('RATE_CHANGE').length >= 1, 'the app\'s own audit entry (rate change)'); const se = audits('SHEET_EDIT').pop();
  assert.equal(se.user_name, 'Google Sheets sync'); assert.match(se.reason, /priya@vgsipl\.com/); assert.match(se.field, /phone/);
  assert.equal(ok('customers.list').customers.filter((x) => x.customer_id === c.customer_id)[0].phone, '9811122233', 'the frontend API shows it immediately');
  assert.deepEqual(e.db.q('select ok from audit_verify()', []), [{ ok: true }], 'the audit chain is intact');
});

test('S4 sending the same sheet again changes nothing (idempotent)', () => {
  const c = rowsOf('Customers')[0], v = c.version, n = rowsOf('Audit_Log').length; const r = send('Customers', sheet('Customers'));
  assert.equal(r.summary.updated + r.summary.created + r.summary.rejected, 0); assert.equal(one('Customers', 'customer_id', c.customer_id).version, v); assert.equal(rowsOf('Audit_Log').length, n);
});

test('S5 a stale sheet can NEVER overwrite a change made in the app', () => {
  const c = rowsOf('Customers')[0], staleSheet = sheet('Customers');                       // the sheet as it is now
  const full = ok('customers.list').customers.filter((x) => x.customer_id === c.customer_id)[0];
  ok('customers.save', { customer: Object.assign({}, full, { city: 'Delhi', expected_version: full.version }) });   // somebody edits the city IN THE APP
  assert.equal(one('Customers', 'customer_id', c.customer_id).city, 'Delhi');
  const r = send('Customers', staleSheet);                                                  // the sheet still shows the old city
  assert.equal(r.summary.updated, 0); assert.equal(one('Customers', 'customer_id', c.customer_id).city, 'Delhi', 'the app change survived');
  const sh = staleSheet; edit(sh, 'customer_id', c.customer_id, 'brand_name', 'AlphaBrand');   // now the sheet edits a DIFFERENT field
  assert.equal(send('Customers', sh).summary.updated, 1);
  const now = one('Customers', 'customer_id', c.customer_id); assert.equal(now.brand_name, 'AlphaBrand'); assert.equal(now.city, 'Delhi', 'the other field was not reverted either');
});

test('S6 the same field changed in the app AND in the sheet is a conflict: nothing applied, reported, resolvable', () => {
  const c = rowsOf('Customers')[0], sh = sheet('Customers');
  const full = ok('customers.list').customers.filter((x) => x.customer_id === c.customer_id)[0];
  ok('customers.save', { customer: Object.assign({}, full, { contact_person: 'App Person', expected_version: full.version }) });
  edit(sh, 'customer_id', c.customer_id, 'contact_person', 'Sheet Person');
  const r = send('Customers', sh); assert.equal(r.summary.conflicts, 1); assert.equal(r.rejected[0].kind, 'conflict'); assert.equal(r.rejected[0].column, 'contact_person'); assert.match(r.rejected[0].message, /Changed in the app/);
  assert.equal(one('Customers', 'customer_id', c.customer_id).contact_person, 'App Person', 'the app value stays');
  edit(sh, 'customer_id', c.customer_id, 'contact_person', 'App Person');                  // the person sets the cell to what the app has
  assert.equal(send('Customers', sh).summary.rejected, 0, 'resolved');
});

test('S7 an invalid edit is rejected with the app\'s own message and the cell it belongs to; the database is unchanged', () => {
  const c = rowsOf('Customers')[0], sh = sheet('Customers'), v = c.version; edit(sh, 'customer_id', c.customer_id, 'email', 'not-an-email');
  const r = send('Customers', sh); assert.equal(r.summary.rejected, 1); assert.equal(r.rejected[0].kind, 'invalid'); assert.equal(r.rejected[0].column, 'email'); assert.match(r.rejected[0].message, /email/i);
  assert.equal(one('Customers', 'customer_id', c.customer_id).version, v); assert.notEqual(one('Customers', 'customer_id', c.customer_id).email, 'not-an-email');
  edit(sh, 'customer_id', c.customer_id, 'email', 'good@vgsipl.com'); assert.equal(send('Customers', sh).summary.updated, 1, 'fixing the cell applies it');
});

test('S8 a new row (no id) creates the record, returns the assigned id, and is not duplicated on retry', () => {
  const sh = sheet('Customers'), blank = sh.headers.map(() => ''); blank[col(sh, 'customer_name')] = 'Beta Industries'; blank[col(sh, 'city')] = 'Delhi'; blank[col(sh, 'phone')] = '9822233344'; blank[col(sh, 'rate_per_cbm')] = 11000; sh.rows.push(blank);
  const r = send('Customers', sh); assert.equal(r.summary.created, 1); assert.equal(r.assigned.length, 1); assert.match(r.assigned[0].id, /^CUST-\d{4}$/);
  const made = one('Customers', 'customer_id', r.assigned[0].id); assert.equal(made.customer_name, 'Beta Industries'); assert.equal(made.created_by, 'Google Sheets sync');
  assert.equal(audits('SHEET_ADD').length >= 1, true);
  blank[col(sh, 'customer_id')] = r.assigned[0].id;                                        // the agent wrote the id back
  assert.equal(send('Customers', sh).summary.created, 0); assert.equal(rowsOf('Customers').filter((x) => x.customer_name === 'Beta Industries').length, 1);
});

test('S9 an unknown id, and an id that appears twice, are rejected', () => {
  const sh = sheet('Customers'), r0 = sh.rows[0].slice(); r0[col(sh, 'customer_id')] = 'CUST-9999'; sh.rows.push(r0);
  const r = send('Customers', sh); assert.ok(r.rejected.some((x) => x.kind === 'unknown' && x.key === 'CUST-9999'));
  const sh2 = sheet('Customers'); sh2.rows.push(sh2.rows[0].slice()); const r2 = send('Customers', sh2); assert.equal(r2.rejected.filter((x) => x.kind === 'duplicate').length, 2);
});

test('S10 a row removed from the sheet is NEVER deleted in the database; it is only counted', () => {
  const sh = sheet('Customers'), n = rowsOf('Customers').length; sh.rows.pop(); const r = send('Customers', sh);
  assert.equal(r.summary.missing, 1); assert.equal(rowsOf('Customers').length, n);
});

test('S11 a record deleted in the app cannot be edited from the sheet', () => {
  const sh0 = sheet('Customers'), victim = rowsOf('Customers').filter((x) => x.customer_name === 'Beta Industries')[0];
  const del = api('customers.delete', { ids: [victim.customer_id], reason: 'duplicate entry', confirm: true }); assert.ok(del.ok, JSON.stringify(del.error));
  edit(sh0, 'customer_id', victim.customer_id, 'phone', '9000000000'); const r = send('Customers', sh0); assert.ok(r.rejected.some((x) => x.kind === 'deleted'));
});

test('S12 suppliers, categories, store locations and outbox sizes sync through their own handlers', () => {
  const sup = ok('rm.sup.save', { supplier: { supplier_name: 'Resin House', phone: '9811100022', city: 'Gurgaon' }, request_id: 'req-sup-0001' });
  const cat = ok('rm.cat.save', { category_name: 'Test Chemicals', request_id: 'req-cat-0001' });
  const loc = ok('fg.loc.save', { location_name: 'Rack A', location_code: 'RACK-A' }), locId = loc.location_id || loc.location.location_id;
  const obx = ok('pack.config.save', { config_name: 'Std', pad_length_mm: 600, pad_width_mm: 450, pad_thickness_mm: 75, outbox_length_mm: 650, outbox_width_mm: 500, outbox_height_mm: 400, pads_per_outbox: 12, active: 'Yes' }), obxId = obx.config.config_id;
  const cases = [['Supplier_Master', 'supplier_id', sup.supplier_id, 'city', 'Noida', 'Supplier_Master'], ['RM_Categories', 'category_id', cat.category_id, 'category_name', 'Test Chemicals Renamed', 'RM_Categories'],
    ['FG_Store_Locations', 'location_id', locId, 'zone', 'Zone 9', 'FG_Store_Locations'], ['Outbox_Configuration_Master', 'config_id', obxId, 'pads_per_outbox', 20, 'Outbox_Configuration_Master']];
  cases.forEach(([tab, key, id, c, v]) => { assert.equal(send(tab, sheet(tab)).mode, 'baseline'); });
  cases.forEach(([tab, key, id, c, v]) => { const r = send(tab, edit(sheet(tab), key, id, c, v)); assert.equal(r.summary.updated, 1, tab + ' ' + JSON.stringify(r.rejected)); assert.equal(String(one(tab, key, id)[c]), String(v), tab + '.' + c); });
  assert.ok(rowsOf('Audit_Log').some((a) => a.ref_type === 'Supplier_Master' && a.action === 'SHEET_EDIT'));
});

test('S13 dry mode reports what would happen and writes nothing at all', () => {
  const c = rowsOf('Customers')[0], sh = sheet('Customers'); edit(sh, 'customer_id', c.customer_id, 'gstin', ''); edit(sh, 'customer_id', c.customer_id, 'payment_terms', 'DRY RUN TERMS');
  const nLog = logs().length, nState = e.db.q('select count(*)::int n from sheet_sync_state', [])[0].n, v = c.version; const r = send('Customers', sh, { mode: 'dry' });
  assert.equal(r.mode, 'dry'); assert.ok(r.summary.updated >= 1); assert.equal(logs().length, nLog); assert.equal(e.db.q('select count(*)::int n from sheet_sync_state', [])[0].n, nState); assert.equal(one('Customers', 'customer_id', c.customer_id).version, v);
});

test('S14 the sync user cannot sign in and is named in the audit trail', () => {
  const r = e.handle({ action: 'auth.login', payload: { email: 'sheets-sync@system.local', password: 'anything-at-all-1' } }); assert.equal(r.ok, false);
  assert.equal(e.ctx().repo.users.byEmail('sheets-sync@system.local').password_hash, '');
});

test('S15 signatures: only the holder of the secret can sync; old or forged requests are refused', () => {
  const body = '{"a":1}', ts = Date.now(), good = ss.sign(SECRET, ts, body);
  assert.doesNotThrow(() => ss.verify(SECRET, ts, good, body));
  assert.throws(() => ss.verify(SECRET, ts, good, body + ' '), (x) => x.status === 401, 'body changed');
  assert.throws(() => ss.verify(SECRET, ts, ss.sign('x'.repeat(48), ts, body), body), (x) => x.status === 401, 'wrong secret');
  assert.throws(() => ss.verify(SECRET, ts - 10 * 60 * 1000, ss.sign(SECRET, ts - 10 * 60 * 1000, body), body), (x) => x.status === 401, 'too old');
  assert.throws(() => ss.verify('short', ts, good, body), (x) => x.status === 404, 'no real secret = sync is off');
  assert.throws(() => ss.verify(SECRET, ts, 'zz', body), (x) => x.status === 401, 'garbage signature');
});

test('S16 over HTTP: signed request works; unsigned, forged, wrong tab, oversized and secret-less all fail safely', async () => {
  const server = createServer(e, loadConfig({ SYNC_SECRET: SECRET })), off = createServer(e, loadConfig({}));
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); await new Promise((r) => off.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port, baseOff = 'http://127.0.0.1:' + off.address().port;
  const post = (b, body, hdr) => fetch(b + '/sync/sheets', { method: 'POST', headers: hdr || {}, body });
  const signed = (body, ts) => { ts = ts || Date.now(); return { 'X-Sync-Timestamp': String(ts), 'X-Sync-Signature': ss.sign(SECRET, ts, body) }; };
  try {
    const sh = sheet('Customers'), body = JSON.stringify({ spreadsheet_id: 'S', tab: 'Customers', headers: sh.headers, rows: sh.rows, edited_by: 'h@vgsipl.com' });
    const good = await post(base, body, signed(body)); assert.equal(good.status, 200); assert.equal((await good.json()).ok, true);
    assert.equal((await post(base, body, {})).status, 401, 'unsigned'); assert.equal((await post(base, body, { 'X-Sync-Timestamp': String(Date.now()), 'X-Sync-Signature': 'ab'.repeat(32) })).status, 401, 'forged');
    const bad = JSON.stringify({ tab: 'Users', headers: ['a'], rows: [] }); assert.equal((await post(base, bad, signed(bad))).status, 400, 'tab not allowed');
    assert.equal((await post(baseOff, body, signed(body))).status, 404, 'sync is invisible while SYNC_SECRET is not set');
    const big = JSON.stringify({ tab: 'Customers', headers: [], rows: [], pad: 'a'.repeat(6 * 1024 * 1024) }); let st = 0; try { st = (await post(base, big, signed(big))).status; } catch (x) { st = -1; } assert.ok(st === 413 || st === -1);
    const ts = Date.now(), s = await fetch(base + '/sync/status', { headers: { 'X-Sync-Timestamp': String(ts), 'X-Sync-Signature': ss.sign(SECRET, ts, '') } }); const j = await s.json(); assert.equal(s.status, 200); assert.ok(j.runs.length > 0);
    assert.equal((await fetch(base + '/sync/status')).status, 401, 'status needs the signature too');
  } finally { server.close(); off.close(); }
});

test('S17 the signed status route also reports the Google Sheets mirror when it is on', async () => {
  const { SheetMirror } = require('../src/sheet-mirror');
  e.mirror = new SheetMirror(e, { url: 'https://script.google.com/macros/s/TEST/exec', secret: 'z'.repeat(40), fetch: async () => { throw new Error('offline'); } });
  const server = createServer(e, loadConfig({ SYNC_SECRET: SECRET })); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { const ts = Date.now(), r = await fetch('http://127.0.0.1:' + server.address().port + '/sync/status', { headers: { 'X-Sync-Timestamp': String(ts), 'X-Sync-Signature': ss.sign(SECRET, ts, '') } }); const j = await r.json();
    assert.equal(r.status, 200); assert.ok(Array.isArray(j.mirror) && j.mirror.length > 60); assert.ok(j.mirror[0].tab && 'up_to_date' in j.mirror[0]); } finally { server.close(); e.mirror = null; }
});
