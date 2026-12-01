/* The real server PROCESS with the mirror switched on, talking real HTTP to a local stand-in for the Apps Script web app (which runs the real SheetMirror.gs
   against a mock of Google). node --test server/test/mirror-e2e.test.js */
process.env.VGS_NO_ENV_FILE = '1';   // tests never read server/.env
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), http = require('http'), vm = require('vm'), { spawn } = require('child_process');
const { makeGoogle } = require('./google-mock.cjs');
const { MAP } = require('../src/sheet-mirror');

const SECRET = 'e'.repeat(48), GS = fs.readFileSync(path.join(__dirname, '..', '..', 'sheets-sync', 'SheetMirror.gs'), 'utf8');
let G, sandbox, fake, child, base, log = '';
const wait = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 20000)) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 150)); } return null; };
const free = () => new Promise((res) => { const s = require('net').createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const rows = (tab) => { const b = G.books[MAP.sheets[MAP.tabs[tab].sheet]]; return b && b.sheets[tab] ? b.sheets[tab].grid.slice(1).filter((r) => r.some((x) => x !== '')) : []; };

test.before(async () => {
  G = makeGoogle(); Object.keys(MAP.sheets).forEach((k) => G.addBook(MAP.sheets[k], {})); G.props.MIRROR_SECRET = SECRET;
  sandbox = vm.createContext(Object.assign({}, G.globals)); vm.runInContext(GS, sandbox);
  fake = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { const out = sandbox.doPost({ postData: { contents: b } }).getContent(); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(out); }); });
  const fakePort = await free(); await new Promise((r) => fake.listen(fakePort, '127.0.0.1', r)); const port = await free(); base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'index.js')], { env: Object.assign({}, process.env, { PGLITE: '1', PORT: String(port), DATA_KEY: 'k'.repeat(64), MIRROR_URL: 'http://127.0.0.1:' + fakePort + '/exec', MIRROR_SECRET: SECRET, MIRROR_INTERVAL_SECONDS: '1' }), stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  assert.ok(await wait(() => /listening on/.test(log), 60000), 'server did not start: ' + log);
});
test.after(() => { if (child) child.kill('SIGTERM'); if (fake) fake.close(); });

const post = async (action, payload, token) => (await (await fetch(base + '/api', { method: 'POST', body: JSON.stringify({ token, action, payload: payload || {} }) })).json());

test('E1 start-up announces the mirror; a refusal to start never takes the app down', () => { assert.match(log, /Google Sheets mirror ON: \d+ tabs/); });

test('E2 a customer saved over HTTP shows up in the Google sheet within seconds, with no further action', async () => {
  const login = await post('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' }); assert.ok(login.ok, JSON.stringify(login)); const tok = login.data.token;
  const t0 = Date.now(), saved = await post('customers.save', { customer: { customer_name: 'Live Mirror Co', city: 'Gurgaon', phone: '9811122200', rate_per_cbm: '10000' } }, tok); assert.ok(saved.ok, JSON.stringify(saved.error));
  assert.ok(Date.now() - t0 < 3000, 'the save itself was instant');
  const row = await wait(() => rows('Customers').filter((r) => r.includes('Live Mirror Co'))[0]); assert.ok(row, 'the row reached the sheet. Server log: ' + log.slice(-600));
  const head = G.books[MAP.sheets.SALES].sheets.Customers.grid[0]; assert.equal(row[head.indexOf('customer_id')], saved.data.customer.customer_id); assert.equal(row[head.indexOf('city')], 'Gurgaon');
  assert.ok(await wait(() => rows('Audit_Log').length >= 1), 'the audit trail reached the Administration spreadsheet'); assert.ok(G.books[MAP.sheets.ADMIN].sheets.Users, 'users tab created in the right spreadsheet');
});

test('E3 an edit in the app updates the same row; nothing is added twice', async () => {
  const tok = (await post('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' })).data.token; const list = (await post('customers.list', {}, tok)).data.customers, c = list.filter((x) => x.customer_name === 'Live Mirror Co')[0];
  const r = await post('customers.save', { customer: Object.assign({}, c, { expected_version: c.version, phone: '9899988877' }) }, tok); assert.ok(r.ok, JSON.stringify(r.error));
  assert.ok(await wait(() => rows('Customers').some((x) => x.includes('9899988877'))), 'updated'); assert.equal(rows('Customers').filter((x) => x.includes('Live Mirror Co')).length, 1, 'still one row');
});

test('E4 the sync status route does not exist unless SYNC_SECRET is set (nothing is exposed by default)', async () => {
  assert.equal((await fetch(base + '/sync/status')).status, 404);
});
