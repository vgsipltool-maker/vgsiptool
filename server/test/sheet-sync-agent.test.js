/* The Apps Script agent (sheets-sync/SheetSync.gs) run against a mock of Google's services, wired to the REAL sync engine and database.
   node --test server/test/sheet-sync-agent.test.js   Proves agent + signature + server + rules + Postgres together. It does not prove Google itself
   (real triggers, quotas, permissions): see sheets-sync/README.md for the live check. */
process.env.VGS_NO_ENV_FILE = '1';   // tests never read server/.env
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs'), path = require('path'), vm = require('vm');
const { createEngine } = require('../src/engine');
const ss = require('../src/sheet-sync');

const SECRET = 'a'.repeat(48), URL = 'https://flow.example.com/sync/sheets';
const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'sheets-sync', 'SheetSync.gs'), 'utf8');
let e, tok, G, sandbox;

/* ------------------------------------------------------------------ a mock of the Google services the agent uses */
function makeGoogle() {
  const g = { books: {}, triggers: [], props: {}, cache: {}, mails: [], calls: [], serverDown: false, serverStatus: 0, lockBusy: false, onRequest: null, effective: 'owner@vgsipl.com' };
  const sheetObj = (book, name, grid) => {
    const sh = { name, grid, notes: {}, bg: {}, protections: 0 };
    sh.getName = () => name; sh.getDataRange = () => ({ getValues: () => sh.grid.map((r) => r.slice()) }); sh.getLastColumn = () => sh.grid[0].length; sh.getMaxRows = () => 1000;
    sh.getRange = (r, c, nr, nc) => ({
      getSheet: () => sh, getRow: () => r, getColumn: () => c,
      getValues: () => { const out = []; for (let i = 0; i < (nr || 1); i++) { const row = []; for (let j = 0; j < (nc || 1); j++) row.push((sh.grid[r - 1 + i] || [])[c - 1 + j] === undefined ? '' : sh.grid[r - 1 + i][c - 1 + j]); out.push(row); } return out; },
      setValue: (v) => { while (sh.grid.length < r) sh.grid.push(sh.grid[0].map(() => '')); sh.grid[r - 1][c - 1] = v; },
      setBackground: (v) => { sh.bg[r + ',' + c] = v; }, setNote: (v) => { sh.notes[r + ',' + c] = v; },
      protect: () => { sh.protections++; return { setDescription() {}, setWarningOnly() {} }; }
    });
    return sh;
  };
  g.addBook = (id, tabs) => { const book = { id, sheets: {} }; book.getId = () => id; book.getSheetByName = (n) => book.sheets[n] || null; Object.keys(tabs).forEach((n) => { book.sheets[n] = sheetObj(book, n, tabs[n]); }); g.books[id] = book; return book; };
  g.globals = {
    console, JSON, Date, Object, Array, String, Number, Math,
    SpreadsheetApp: { openById: (id) => { if (!g.books[id]) throw new Error('No access to ' + id); return g.books[id]; } },
    Utilities: {
      computeHmacSha256Signature: (v, k) => Array.from(crypto.createHmac('sha256', Buffer.from(String(k), 'utf8')).update(Buffer.from(String(v), 'utf8')).digest()).map((b) => (b > 127 ? b - 256 : b)),   // Google returns SIGNED bytes
      formatDate: (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 19) + '+05:30'
    },
    UrlFetchApp: {
      fetch: (url, o) => {
        g.calls.push({ url, body: o.payload, headers: o.headers });
        if (g.serverDown) throw new Error('DNS error: server unreachable');
        if (g.onRequest) g.onRequest();
        if (g.serverStatus) return { getResponseCode: () => g.serverStatus, getContentText: () => '<html>Bad gateway</html>' };
        let status = 200, out;
        try { ss.verify(SECRET, o.headers['X-Sync-Timestamp'], o.headers['X-Sync-Signature'], o.payload); out = ss.processSnapshot(e, JSON.parse(o.payload)); }
        catch (x) { status = x.status || 500; out = { ok: false, error: { message: x.message } }; }
        return { getResponseCode: () => status, getContentText: () => JSON.stringify(out) };
      }
    },
    ScriptApp: {
      getProjectTriggers: () => g.triggers.map((t) => ({ getHandlerFunction: () => t.fn, t })),
      deleteTrigger: (h) => { g.triggers = g.triggers.filter((t) => t !== h.t); },
      newTrigger: (fn) => { const b = { fn, kind: '', ss: null }; const api = { forSpreadsheet: (s) => { b.ss = s.getId(); return api; }, onEdit: () => { b.kind = 'edit'; return api; }, onChange: () => { b.kind = 'change'; return api; }, timeBased: () => { b.kind = 'time'; return api; }, everyMinutes: () => api, create: () => { g.triggers.push(b); } }; return api; }
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in g.props ? g.props[k] : null), setProperty: (k, v) => { g.props[k] = String(v); }, deleteProperty: (k) => { delete g.props[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in g.cache ? g.cache[k] : null), put: (k, v) => { g.cache[k] = v; }, remove: (k) => { delete g.cache[k]; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => !g.lockBusy, releaseLock() {} }) },
    MailApp: { sendEmail: (to, subject, body) => { g.mails.push({ to, subject, body }); } },
    Session: { getEffectiveUser: () => ({ getEmail: () => g.effective }), getActiveUser: () => ({ getEmail: () => 'editor@vgsipl.com' }) }
  };
  return g;
}

const rowsOf = (t) => e.ctx().repo.t(t).all();
const api = (action, payload) => e.handle({ token: tok, action, payload: payload || {} });
const ok = (action, payload) => { const r = api(action, payload); assert.ok(r.ok, action + ' ' + JSON.stringify(r.error)); return r.data; };
const grid = (tab) => { const cols = e.VGS.SCHEMA[tab].concat(['legacy_note']); return [cols].concat(rowsOf(tab).map((r) => cols.map((c) => (c === 'legacy_note' ? 'x' : r[c])))); };
const IDS = { SALES: 'ID-SALES', RAW_MATERIAL: 'ID-RM', PACKING: 'ID-PACK', FINISHED_GOODS: 'ID-FG' };
const sh = (tab) => G.books[IDS[sandbox.SHEETSYNC.TABS[tab].sheet]].sheets[tab];
const cell = (tab, key, c) => { const s = sh(tab), r = s.grid.findIndex((x, i) => i > 0 && x[s.grid[0].indexOf(sandbox.SHEETSYNC.TABS[tab].key)] === key); return { r: r + 1, c: s.grid[0].indexOf(c) + 1, s }; };
const setCell = (tab, key, c, v) => { const x = cell(tab, key, c); x.s.grid[x.r - 1][x.c - 1] = v; return x; };
const editEvent = (x) => ({ range: x.s.getRange(x.r, x.c), source: G.books[IDS[sandbox.SHEETSYNC.TABS[x.s.name].sheet]], user: { getEmail: () => 'priya@vgsipl.com' } });

test.before(() => {
  e = createEngine({ db: { kind: 'pglite', schemaSql: require('../src/schema').schemaSql(), mail: { sink: true } }, dataKey: 'k'.repeat(64) });
  const u = e.VGS.bootstrapAdmin(e.ctx(), 'Agent Admin', 'agent@vgs.test', 'Adm1nPass!'); const c = e.ctx(); c.lock.run(() => { const r = c.repo.users.byId(u.user_id); r.must_change_password = false; c.repo.users.save(r); });
  tok = e.handle({ action: 'auth.login', payload: { email: 'agent@vgs.test', password: 'Adm1nPass!' } }).data.token;
  ok('customers.save', { customer: { customer_name: 'Alpha Coolers', city: 'Sonipat', phone: '98765 41001', email: 'a@b.co', rate_per_cbm: '12000' } });
  ok('customers.save', { customer: { customer_name: 'Beta Industries', city: 'Delhi', phone: '98765 41002', email: 'b@b.co', rate_per_cbm: '11000' } });
  ok('rm.sup.save', { supplier: { supplier_name: 'Resin House', phone: '9811100022', city: 'Gurgaon' }, request_id: 'req-sup-agent1' });
  G = makeGoogle();
  G.addBook(IDS.SALES, { Customers: grid('Customers'), Users: [['user_id', 'password_hash'], ['USR-1', 'secret-hash']] });
  G.addBook(IDS.RAW_MATERIAL, { Supplier_Master: grid('Supplier_Master'), RM_Categories: grid('RM_Categories') });
  G.addBook(IDS.PACKING, { Outbox_Configuration_Master: grid('Outbox_Configuration_Master') }); G.addBook(IDS.FINISHED_GOODS, { FG_Store_Locations: grid('FG_Store_Locations') });
  G.props.SYNC_URL = URL; G.props.SYNC_SECRET = SECRET; G.props.SYNC_SHEETS = JSON.stringify(IDS);
  sandbox = vm.createContext(Object.assign({}, G.globals)); vm.runInContext(SRC, sandbox, { filename: 'SheetSync.gs' });
});
test.after(() => e.close());

test('A1 the agent file is plain Apps Script with its own namespace (nothing collides with your existing project)', () => {
  const names = (SRC.match(/^function (\w+)/gm) || []).map((x) => x.replace('function ', ''));
  assert.ok(names.length > 10); names.forEach((n) => assert.match(n, /^sheetSync/, n + ' must start with sheetSync'));
  assert.doesNotMatch(SRC, /\b(let|const)\s|=>|\bclass\s/, 'ES5 only, like the rest of the backend');
  assert.doesNotMatch(SRC, /function (onOpen|doGet|doPost|onEdit)\b/, 'no reserved trigger names');
});

test('A2 the tabs, keys and editable columns in the agent equal the ones the server accepts (no drift)', () => {
  const agent = JSON.parse(JSON.stringify(sandbox.SHEETSYNC.TABS));
  assert.deepEqual(Object.keys(agent).sort(), Object.keys(ss.TABS).sort());
  Object.keys(agent).forEach((t) => { assert.equal(agent[t].key, ss.TABS[t].key, t); assert.deepEqual(agent[t].editable, ss.TABS[t].editable, t); });
});

test('A3 install creates edit + change triggers for each of the four spreadsheets and one minute tick; running it again does not duplicate', () => {
  vm.runInContext('sheetSyncInstall()', sandbox); assert.equal(G.triggers.length, 9);
  assert.equal(G.triggers.filter((t) => t.kind === 'edit').length, 4); assert.equal(G.triggers.filter((t) => t.kind === 'change').length, 4); assert.equal(G.triggers.filter((t) => t.kind === 'time').length, 1);
  vm.runInContext('sheetSyncInstall()', sandbox); assert.equal(G.triggers.length, 9);
});

test('A4 the first run is a baseline; only the key and editable columns leave Google, and every request is signed', () => {
  G.calls.length = 0; const out = vm.runInContext('sheetSyncNow()', sandbox);
  assert.match(out, /Customers: baseline/); assert.equal(G.calls.length, 5);
  G.calls.forEach((c) => { const b = JSON.parse(c.body); assert.deepEqual(b.headers, [ss.TABS[b.tab].key].concat(ss.TABS[b.tab].editable), 'no other columns are sent'); assert.match(c.headers['X-Sync-Signature'], /^[0-9a-f]{64}$/); });
  const cust = JSON.parse(G.calls.filter((c) => JSON.parse(c.body).tab === 'Customers')[0].body); assert.equal(cust.rows.length, 2, 'the empty formatted rows are not sent'); assert.doesNotMatch(G.calls.map((c) => c.body).join(), /password|legacy_note/);
});

test('A5 an edit in Google reaches the database through the app rules and the frontend API shows it', () => {
  const alpha = rowsOf('Customers')[0]; setCell('Customers', alpha.customer_id, 'phone', '9811122233'); const x = cell('Customers', alpha.customer_id, 'phone');
  vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x));
  assert.equal(rowsOf('Customers').filter((r) => r.customer_id === alpha.customer_id)[0].phone, '9811122233');
  assert.equal(ok('customers.list').customers.filter((r) => r.customer_id === alpha.customer_id)[0].phone, '9811122233', 'what the frontend reads');
  assert.ok(rowsOf('Audit_Log').some((a) => a.action === 'SHEET_EDIT' && /priya@vgsipl\.com/.test(a.reason)), 'the editor is named in the audit trail');
  assert.equal(x.s.bg[x.r + ',' + x.c], undefined, 'an accepted cell is not marked');
});

test('A6 a rejected edit turns the cell red with the reason; fixing it clears the mark', () => {
  const beta = rowsOf('Customers')[1], v = beta.version, x = setCell('Customers', beta.customer_id, 'email', 'not-an-email');
  vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x));
  assert.equal(x.s.bg[x.r + ',' + x.c], '#fde2e2'); assert.match(x.s.notes[x.r + ',' + x.c], /did not apply[\s\S]*email/i);
  assert.equal(rowsOf('Customers')[1].version, v, 'database unchanged');
  setCell('Customers', beta.customer_id, 'email', 'beta@vgsipl.com'); vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x));
  assert.equal(x.s.bg[x.r + ',' + x.c], null, 'cleared'); assert.equal(x.s.notes[x.r + ',' + x.c], ''); assert.equal(rowsOf('Customers')[1].email, 'beta@vgsipl.com');
});

test('A7 a new row gets its id written back into the sheet, even if the person inserted a row above while the sync ran', () => {
  const s = sh('Customers'), head = s.grid[0], row = head.map(() => ''); row[head.indexOf('customer_name')] = 'Gamma Pads'; row[head.indexOf('city')] = 'Jaipur'; row[head.indexOf('phone')] = '9833344455'; row[head.indexOf('rate_per_cbm')] = 9000; s.grid.push(row);
  const mine = s.grid.length - 1;
  G.onRequest = () => { s.grid.splice(1, 0, head.map(() => '')); G.onRequest = null; };       // someone inserts an empty row at the top DURING the request
  vm.runInContext('sheetSyncOnEdit', sandbox)({ range: s.getRange(s.grid.length - 1, 2), source: G.books[IDS.SALES], user: { getEmail: () => 'priya@vgsipl.com' } });
  const made = rowsOf('Customers').filter((r) => r.customer_name === 'Gamma Pads'); assert.equal(made.length, 1);
  const where = s.grid.findIndex((r) => r[head.indexOf('customer_name')] === 'Gamma Pads'); assert.equal(s.grid[where][0], made[0].customer_id, 'the id landed on the row that holds Gamma Pads');
  assert.equal(s.grid.filter((r, i) => i > 0 && r[0] === made[0].customer_id).length, 1, 'and nowhere else');
  vm.runInContext('sheetSyncNow()', sandbox); assert.equal(rowsOf('Customers').filter((r) => r.customer_name === 'Gamma Pads').length, 1, 'a later sweep does not create it again');
});

test('A8 edits on tabs that are not synced send nothing at all', () => {
  const before = G.calls.length, users = G.books[IDS.SALES].sheets.Users; users.grid[1][1] = 'tampered';
  vm.runInContext('sheetSyncOnEdit', sandbox)({ range: users.getRange(2, 2), source: G.books[IDS.SALES], user: { getEmail: () => 'x@y.z' } });
  assert.equal(G.calls.length, before);
});

test('A9 server down or broken: no error reaches the person editing, failures are counted, ONE alert email after 5, and success resets it', () => {
  const c = rowsOf('Customers')[0], x = cell('Customers', c.customer_id, 'brand_name'); G.mails.length = 0; G.props.SYNC_FAILS = '0';
  G.serverDown = true; for (let i = 0; i < 6; i++) { setCell('Customers', c.customer_id, 'brand_name', 'B' + i); assert.doesNotThrow(() => vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x))); }
  assert.ok(Number(G.props.SYNC_FAILS) >= 6); assert.match(G.props.SYNC_LAST_ERROR, /unreachable/); assert.equal(G.mails.length, 1, 'one alert, not six'); assert.equal(G.mails[0].to, 'owner@vgsipl.com');
  G.serverDown = false; G.serverStatus = 502; vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x)); assert.match(G.props.SYNC_LAST_ERROR, /502/);
  G.serverStatus = 0; vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x)); assert.equal(G.props.SYNC_FAILS, '0', 'healthy again'); assert.equal(rowsOf('Customers').filter((r) => r.customer_id === c.customer_id)[0].brand_name, 'B5', 'the pending edit arrived');
});

test('A10 when another sync holds the lock the tab is remembered and the one-minute tick sends it', () => {
  const c = rowsOf('Customers')[0], x = setCell('Customers', c.customer_id, 'payment_terms', '45 days'); G.lockBusy = true; const before = G.calls.length;
  vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x)); assert.equal(G.calls.length, before, 'nothing sent while busy'); assert.ok(G.cache.SYNC_DIRTY.indexOf('Customers') >= 0);
  G.lockBusy = false; vm.runInContext('sheetSyncTick()', sandbox); assert.equal(rowsOf('Customers').filter((r) => r.customer_id === c.customer_id)[0].payment_terms, '45 days');
});

test('A11 inserting or removing rows (an onChange event) re-sends every synced tab of that spreadsheet', () => {
  const before = G.calls.length; vm.runInContext('sheetSyncOnChange', sandbox)({ source: G.books[IDS.RAW_MATERIAL], changeType: 'INSERT_ROW' });
  const tabs = G.calls.slice(before).map((c) => JSON.parse(c.body).tab).sort(); assert.deepEqual(tabs, ['RM_Categories', 'Supplier_Master']);
});

test('A12 a bad set-up is reported, never thrown at the person editing: missing secret, non-https address, renamed header', () => {
  const keep = Object.assign({}, G.props), c = rowsOf('Customers')[0], x = cell('Customers', c.customer_id, 'city');
  G.props.SYNC_URL = 'http://insecure.example.com/sync/sheets'; assert.doesNotThrow(() => vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x))); assert.match(G.props.SYNC_LAST_ERROR, /https/);
  G.props.SYNC_URL = URL; G.props.SYNC_SECRET = 'short'; assert.doesNotThrow(() => vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x))); assert.match(G.props.SYNC_LAST_ERROR, /SYNC_SECRET/);
  Object.assign(G.props, keep); const s = sh('Customers'), old = s.grid[0][s.grid[0].indexOf('city')]; s.grid[0][s.grid[0].indexOf('city')] = 'Town'; const n = G.calls.length;
  vm.runInContext('sheetSyncOnEdit', sandbox)(editEvent(x)); assert.equal(G.calls.length, n, 'nothing sent'); assert.match(G.props.SYNC_LAST_ERROR, /missing the column/); s.grid[0][s.grid[0].indexOf('Town')] = old;
});

test('A13 a dry run asks the server what would happen and changes nothing in Google or in the database', () => {
  const c = rowsOf('Customers')[0], v = c.version, x = setCell('Customers', c.customer_id, 'gstin', ''); setCell('Customers', c.customer_id, 'billing_address', 'Dry Street 1'); const logs = e.db.q('select count(*)::int n from sheet_sync_log', [])[0].n;
  const out = vm.runInContext('sheetSyncDryRun()', sandbox); assert.match(out, /Customers: \{"received":\d+,"created":0,"updated":1/);
  assert.equal(rowsOf('Customers').filter((r) => r.customer_id === c.customer_id)[0].version, v); assert.equal(e.db.q('select count(*)::int n from sheet_sync_log', [])[0].n, logs);
});

test('A14 uninstall removes every trigger it made, and only those', () => {
  G.triggers.push({ fn: 'someOtherFunction', kind: 'time', ss: null }); const msg = vm.runInContext('sheetSyncUninstall()', sandbox);
  assert.match(msg, /Removed 9/); assert.deepEqual(G.triggers.map((t) => t.fn), ['someOtherFunction']);
});
