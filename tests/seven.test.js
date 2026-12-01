/* Seven-spreadsheet integration: routing, set-up, journal, recovery, backup/restore and the 16-step end-to-end flow.
   node --test tests/seven.test.js      (runs on the in-memory 7-workbook mock; it cannot prove behaviour on real Google Sheets) */
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { boot, orderPayload } = require('./helpers');
const { createMockEnv, MULTI_IDS } = require('./mock-gas');

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const dataRows = (sh) => (sh ? Math.max(sh.getLastRow() - 1, 0) : 0);
const book = (t, k) => t.env.state.books[k];
const rowsIn = (t, k, tab) => dataRows(book(t, k).getSheetByName(tab));
const stock = (t, tok, loc, rm) => t.ok('rm.stock.lots', Object.assign({}, loc ? { location: loc } : {}, rm ? { rm_id: rm } : {}), tok).lots.reduce((s, l) => s + l.qty, 0);
const OBX = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12 };
const TR = { vehicle_no: 'HR55 AB 1234', transporter: 'Shree Roadlines', driver_name: 'Ramesh', driver_mobile: '9876543210', lr_gr_no: 'LR-77', invoice_no: 'INV-1', challan_no: 'DC-1', transport_mode: 'Road', remarks: '' };

function world() {
  const t = boot({ multi: true });
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  return w;
}
function fullWorld() {
  const w = world(), t = w.t;
  w.cust = t.mkCust({ customer_name: 'Alpha Coolers' });
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh', phone: '98765 43211', email: e, gstin: g, address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, w.stores);
  const a = reg('Resin', 'Resin Dura-X', mk('Apex Polymers', 'a@example.com', gstin('06', 'ABCDE1234F', '1'))); w.S1 = a.supplier_id; w.DURA = a.rm_id; w.GLUE = reg('Glue', 'Glue G1', w.S1).rm_id;
  w.inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, w.stores);
  w.ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  w.issue = (dept, lines) => t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: dept, issued_by: 'SK', received_by: 'FL' }, lines: lines.map(([rm, b, pk, q, pt]) => ({ rm_id: rm, batch_no: b, package_type: pt || 'Nug', unit: 'KG', packages: pk, qty_per_package: q })) }, w.stores);
  const pad = (type, l, wd, th, q) => ({ pad_type: type, length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  w.padOf = pad;
  w.orderPayload = (over) => orderPayload(w.cust.customer_id, Object.assign({ models: [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)] }] }, over || {}));
  w.Z = (comp, l, wd, h, pcs) => ({ component: comp, length_mm: l, width_mm: wd, height_mm: h, pieces: pcs });
  w.cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, w.stores).entry_id;
  w.pack = (header, lines) => { const r = t.call('pack.save', { request_id: t.rid(), header: Object.assign({ packing_date: day(-1), remarks: '' }, header), lines }, w.stores); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.src = (type, id) => t.ok('pack.source', { type, id }, w.stores);
  w.ready = (id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, w.stores);
  w.dids = (id) => t.ok('pack.get', { entry_id: id }, w.view).details.map((d) => d.packing_detail_id);
  w.conf = (o, tok) => t.call('disp.confirm', Object.assign({ request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: TR, lines: [] }, o), tok || w.stores);
  return w;
}

/* ------------------------------------------------------------ routing ------------------------------------------------------------ */
test('R1 every schema tab is routed to exactly one department, and nothing routed is missing from the schema', () => {
  const t = boot({ multi: true }), V = t.VGS;
  Object.keys(V.SCHEMA).forEach((n) => assert.ok(V.TAB_DB[n], 'unrouted tab ' + n));
  Object.keys(V.TAB_DB).forEach((n) => assert.ok(V.SCHEMA[n], 'routed but not in schema: ' + n));
  assert.deepEqual(Object.keys(V.DATABASES).sort(), Object.keys(MULTI_IDS).sort());
  Object.keys(MULTI_IDS).forEach((k) => assert.equal(V.DATABASES[k], MULTI_IDS[k], k + ' id'));
  assert.equal(new Set(Object.values(V.DATABASES)).size, 7, 'seven distinct files');
  assert.throws(() => V.dbForTab('No_Such_Tab'), /No database is assigned/);
});
test('R2 each tab physically exists in its own workbook and in no other (no duplicate tabs)', () => {
  const t = boot({ multi: true }), V = t.VGS, books = t.env.state.books, seen = {};
  Object.keys(books).forEach((k) => books[k].getSheets().forEach((s) => { assert.ok(!seen[s.name], 'duplicate tab ' + s.name + ' in ' + k + ' and ' + seen[s.name]); seen[s.name] = k; assert.equal(V.TAB_DB[s.name], k, s.name + ' is in the wrong workbook'); }));
  assert.equal(Object.keys(seen).length, Object.keys(V.SCHEMA).length);
});
test('R3 databaseIds refuses a missing or duplicated id and a mode switch needs DATABASES_JSON', () => {
  const t = boot({ multi: true }), V = t.VGS, P = (o) => ({ getProperty: () => (o === null ? null : JSON.stringify(o)) });
  assert.equal(V.databaseIds(P(null)), null);
  const bad = Object.assign({}, V.DATABASES); delete bad.DISPATCH; assert.throws(() => V.databaseIds(P(bad)), /no spreadsheet id for DISPATCH/);
  const dup = Object.assign({}, V.DATABASES, { PACKING: V.DATABASES.SALES }); assert.throws(() => V.databaseIds(P(dup)), /Each department needs its own file/);
});
test('R4 an unreachable spreadsheet is named in one clear error (wrong id or no access)', () => {
  const t = boot({ multi: true });
  t.env.state.denyOpen = [MULTI_IDS.PACKING, MULTI_IDS.DISPATCH];
  assert.throws(() => t.VGS.gasContext(), (e) => /Packing/.test(e.message) && /Dispatch/.test(e.message) && /edit access/.test(e.message) && e.code === 'SETUP');
  const r = t.call('customers.list', {}, t.adminTok);
  assert.equal(r.ok, false); assert.equal(r.error.code, 'SETUP');
});

/* ------------------------------------------------------------ set-up against workbooks that already have content ------------------------------------------------------------ */
function rawWorld(prepare) {
  const env = createMockEnv({ multi: true });
  const sandbox = vm.createContext(Object.assign({ console }, env.globals));
  const { ALL_FILES } = require('./helpers');
  const BACKEND = path.join(__dirname, '..', 'backend');
  (ALL_FILES || []).forEach((f) => vm.runInContext(fs.readFileSync(path.join(BACKEND, f), 'utf8'), sandbox, { filename: f }));
  if (prepare) prepare(env, sandbox);
  return { env, sandbox, VGS: vm.runInContext('VGS', sandbox) };
}
const putHeader = (sh, cols) => { cols.forEach((c, i) => sh.set(1, i + 1, c)); };
test('U1 set-up is idempotent: a second run adds no tab, no protection, no row, and keeps data', () => {
  const t = boot({ multi: true }); const c = t.mkCust({});
  const books = t.env.state.books, sig = () => JSON.stringify(Object.keys(books).map((k) => books[k].sheets.map((s) => [s.name, s.grid.length, (s.protections || []).length])));
  const before = sig(), sv = rowsIn(t, 'ADMIN', 'Schema_Versions');
  const r = t.sandbox.setupAllSeven();
  assert.equal(r.ready, true);
  assert.equal(sig().replace(/\["Posting_Journal",\d+/, ''), before.replace(/\["Posting_Journal",\d+/, ''), 'tabs and protections unchanged');
  assert.equal(rowsIn(t, 'ADMIN', 'Schema_Versions'), sv, 'schema versions are updated in place');
  assert.equal(rowsIn(t, 'SALES', 'Customers'), 1); assert.ok(c.customer_id);
  assert.equal(t.env.state.props.DATABASES_JSON, JSON.stringify(t.VGS.DATABASES));
});
test('U2 existing workbooks: matching header kept, short header gets only the missing columns, empty tab gets its header, data preserved', () => {
  const w = rawWorld((env, sb) => {
    const V = vm.runInContext('VGS', sb), S = env.state.books.SALES, cols = V.SCHEMA.Customers;
    const cust = S.insertSheet('Customers'); putHeader(cust, cols.slice(0, cols.length - 3)); cust.set(2, 1, 'CUST-0099');   // older/shorter header with a data row
    const ord = S.insertSheet('Sales_Orders'); putHeader(ord, V.SCHEMA.Sales_Orders.slice().reverse());                   // same columns, different order
    S.insertSheet('Customer_Banking');                                                                                    // empty tab, no header
    S.insertSheet('Scratch Notes').set(1, 1, 'my notes');                                                                 // not an app tab
    env.state.books.PACKING.insertSheet('Customers');                                                                     // misplaced
  });
  const r = w.sandbox.setupAllSeven(), V = w.VGS, S = w.env.state.books.SALES;
  assert.equal(r.ready, true, JSON.stringify(r.report.map((x) => x.conflicts)));
  const sales = r.report.find((x) => x.key === 'SALES');
  assert.ok(sales.appended.some((a) => a.tab === 'Customers' && a.columns.length === 3), 'three columns appended to the short header');
  assert.ok(sales.initialised.includes('Customer_Banking')); assert.ok(sales.ok.includes('Sales_Orders'), 'reordered header is accepted as is');
  assert.equal(JSON.stringify(sales.unrecognised), JSON.stringify(['Scratch Notes'])); assert.equal(S.getSheetByName('Scratch Notes').cell(1, 1), 'my notes');
  assert.equal(S.getSheetByName('Customers').cell(2, 1), 'CUST-0099', 'data row untouched');
  assert.equal(S.getSheetByName('Sales_Orders').cell(1, 1), V.SCHEMA.Sales_Orders[V.SCHEMA.Sales_Orders.length - 1], 'header order not rewritten');
  assert.equal(S.getSheets().filter((s) => s.name === 'Customers').length, 1, 'no duplicate Customers tab');
  assert.ok(r.report.find((x) => x.key === 'PACKING').misplaced.some((m) => m.tab === 'Customers' && m.belongs_in === 'Sales'));
  assert.equal(S.getSheetByName('Sheet1'), null, 'the empty default sheet is removed');
});
test('U3 a header that conflicts with the schema is NEVER overwritten; set-up reports it and is not ready', () => {
  const w = rawWorld((env, sb) => {
    const S = env.state.books.SALES; const c = S.insertSheet('Customers'); ['Customer Name', 'City', 'Phone'].forEach((h, i) => c.set(1, i + 1, h)); c.set(2, 1, 'Real customer');
    const o = S.insertSheet('Sales_Orders'); const V = vm.runInContext('VGS', sb); V.SCHEMA.Sales_Orders.forEach((h, i) => o.set(1, i + 1, h === 'order_id' ? 'Order ID' : h));   // near-miss rename
  });
  const r = w.sandbox.setupAllSeven(), S = w.env.state.books.SALES;
  assert.equal(r.ready, false);
  const rep = r.report.find((x) => x.key === 'SALES');
  assert.ok(rep.conflicts.some((c) => c.tab === 'Customers' && /does not match/.test(c.note)));
  assert.ok(rep.conflicts.some((c) => c.tab === 'Sales_Orders' && /renamed/.test(c.note) && /Order ID ≈ order_id/.test(c.note)));
  assert.equal(S.getSheetByName('Customers').cell(1, 1), 'Customer Name'); assert.equal(S.getSheetByName('Customers').cell(2, 1), 'Real customer'); assert.equal(S.getSheetByName('Customers').getLastColumn(), 3);
  assert.equal(rep.status, 'CONFLICTS');
});
test('U4 inspectSeven changes nothing', () => {
  const w = rawWorld(); const books = w.env.state.books;
  const snap = () => JSON.stringify(Object.keys(books).map((k) => books[k].sheets.map((s) => [s.name, s.grid])));
  const before = snap(), rep = w.sandbox.inspectSeven();
  assert.equal(snap(), before); assert.ok(rep.every((r) => r.status === 'NEEDS_SETUP'));
  assert.equal(w.env.state.props.DATABASES_JSON, undefined);
});
test('U5 compareHeader: pure rules', () => {
  const t = boot({ multi: true }), V = t.VGS, cols = ['a', 'b', 'c'];
  assert.equal(V.compareHeader([], cols, false).status, 'EMPTY'); assert.equal(V.compareHeader([], cols, true).status, 'CONFLICT');
  assert.equal(V.compareHeader(['c', 'a', 'b', 'x'], cols, true).status, 'OK'); assert.deepEqual(V.compareHeader(['a', 'b'], cols, true).missing, ['c']);
  assert.equal(V.compareHeader(['x', 'y'], cols, true).status, 'CONFLICT'); assert.equal(V.compareHeader(['a', 'B C', 'b'], ['a', 'b', 'b_c'], true).status, 'CONFLICT');
});

/* ------------------------------------------------------------ journal ------------------------------------------------------------ */
test('J1 a write that spans workbooks leaves one Completed journal row naming them, with action and request id', () => {
  const w = world(), t = w.t, rid = t.rid();
  const c = t.mkCust({});
  t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: rid }, w.sales);
  const j = t.rows('Posting_Journal').map((r) => ({ id: r[0], req: r[1], action: r[2], status: r[4], dbs: r[7], writes: r[8] })).filter((x) => x.action === 'orders.create')[0];
  assert.ok(j, 'journal row'); assert.equal(j.status, 'Completed'); assert.equal(j.req, rid); assert.ok(/SALES/.test(j.dbs) && /ADMIN/.test(j.dbs));
  assert.ok(/SALES\/Sales_Orders:insert:1/.test(j.writes) && /ADMIN\/Counters/.test(j.writes) && /ADMIN\/Audit_Log/.test(j.writes), j.writes);
  assert.ok(t.rows('Posting_Journal').every((r) => r[4] !== 'Pending'), 'nothing is left Pending after normal use');
});
test('J2 reads and refused requests do not create journal rows', () => {
  const w = world(), t = w.t; const before = rowsIn(t, 'ADMIN', 'Posting_Journal');
  t.ok('customers.list', {}, w.admin); t.ok('orders.list', {}, w.admin); t.call('customers.save', { customer: {} }, w.view);
  assert.equal(rowsIn(t, 'ADMIN', 'Posting_Journal'), before);
});
test('J3 a request that fails part-way is journalled Failed with the error', () => {
  const w = fullWorld(), t = w.t;
  t.env.state.failOn = { sheet: 'Sales_Order_Pads' };
  const r = t.call('orders.create', { order: w.orderPayload(), request_id: t.rid() }, w.sales);
  assert.equal(r.ok, false);
  const j = t.rows('Posting_Journal').filter((x) => x[2] === 'orders.create').pop();
  assert.equal(j[4], 'Failed'); assert.ok(j[9] || j[10], 'error recorded');
  assert.equal(rowsIn(t, 'SALES', 'Sales_Orders'), 0, 'the header row (commit point) was never written');
});
test('J4 a request killed before the journal closes stays Pending, then review marks it Interrupted; Super Admin only', () => {
  const w = fullWorld(), t = w.t;
  // simulate a hard stop: the process dies before the journal row can be closed
  const G = t.VGS; const real = G.Journal.attach;
  G.Journal.attach = function (ctx, repo, ss) { const api = real(ctx, repo, ss); const s = api.settle; api.settle = function () { /* process killed: never closes */ }; return api; };
  t.ok('customers.save', { customer: { customer_name: 'Killed Co', city: 'Sonipat', phone: '9876500000', rate_per_cbm: '100' } }, w.admin);
  G.Journal.attach = real; t.env.state.failOn = null;
  assert.ok(t.rows('Posting_Journal').some((r) => r[4] === 'Pending'), 'row left Pending');
  const fresh = t.ok('system.journal', {}, w.admin); assert.equal(fresh.counts.Pending >= 1, true, 'recent Pending is still just in flight');
  t.env.state.fixedNow = new Date(Date.now() + 11 * 60000);
  const later = t.ok('system.journal', {}, w.admin); assert.ok(later.newly_interrupted.length >= 1); assert.equal(later.counts.Pending, 0); assert.ok(later.counts.Interrupted >= 1);
  assert.equal(err(t.call('system.journal', {}, w.sales)).code, 'FORBIDDEN'); assert.equal(err(t.call('system.crosscheck', {}, w.stores)).code, 'FORBIDDEN');
});
test('J5 duplicate submission (same request id) is answered from the first result and writes no second record', () => {
  const w = fullWorld(), t = w.t, rid = t.rid(), p = { order: w.orderPayload(), request_id: rid };
  const a = t.ok('orders.create', p, w.sales), n = rowsIn(t, 'SALES', 'Sales_Orders');
  const b = t.ok('orders.create', p, w.sales);
  assert.equal(b.order.order_id, a.order.order_id); assert.equal(rowsIn(t, 'SALES', 'Sales_Orders'), n);
});

/* ------------------------------------------------------------ cross-workbook recovery ------------------------------------------------------------ */
function dispatchWorld() {
  const w = fullWorld(), t = w.t;
  w.O1 = t.ok('orders.create', { order: w.orderPayload(), request_id: t.rid() }, w.admin).order.order_id;
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40)]);
  w.A = w.pack({ source_type: 'Sales Order', source_id: w.O1 }, [{ source_line_id: w.src('Sales Order', w.O1).lines[0].source_line_id, packed_pcs: 60, outbox: Object.assign({ config_id: '' }, OBX) }]);
  w.ready(w.A); [w.d1] = w.dids(w.A);
  return w;
}
test('X1 a dispatch that fails after the carton links were written in Packing is rolled back by the module, journalled Failed, and the check is clean', () => {
  const w = dispatchWorld(), t = w.t;
  t.env.state.failOn = { sheet: 'Dispatch_Entries' };
  const r = w.conf({ lines: [{ packing_detail_id: w.d1, full_cartons: 2, partial_cartons: 0 }] });
  assert.equal(r.ok, false);
  assert.equal(t.rows('Packing_Dispatch_Lines').filter((l) => l[9] === 'Active').length, 0, 'no active carton link remains');
  assert.equal(rowsIn(t, 'DISPATCH', 'Dispatch_Entries'), 0);
  assert.equal(t.rows('Posting_Journal').filter((x) => x[2] === 'disp.confirm').pop()[4], 'Failed');
  assert.equal(t.ok('system.crosscheck', {}, w.admin).clean, true);
  const ok = w.conf({ lines: [{ packing_detail_id: w.d1, full_cartons: 2, partial_cartons: 0 }] }); assert.ok(ok.ok, JSON.stringify(ok));
});
test('X2 a hard kill that leaves carton links in Packing with no dispatch record in Dispatch is detected and repaired', () => {
  const w = dispatchWorld(), t = w.t;
  const ctx = t.gctx();   // simulate the orphan: link the cartons directly (as the first half of a dispatch would), without the Dispatch_Entries header
  const rid = t.rid();
  ctx.lock.run(() => t.VGS.PAK.linkLines(ctx, { name: 'Store Keeper', user_id: 'U' }, { request_id: rid, dispatch_entry_id: 'DSP-2026-9999', dispatch_date: day(0), lines: [{ packing_detail_id: w.d1, full_cartons: 2, partial_cartons: 0 }] }));
  assert.equal(t.rows('Packing_Dispatch_Lines').filter((l) => l[9] === 'Active').length, 1);
  const found = t.ok('system.crosscheck', {}, w.admin);
  assert.equal(found.clean, false); assert.equal(found.findings[0].check, 'dispatch_lines_without_header'); assert.equal(found.findings[0].repaired, false, 'detect-only unless asked to repair');
  const fixed = t.ok('system.crosscheck', { repair: true }, w.admin);
  assert.equal(fixed.repaired, 1); assert.equal(t.rows('Packing_Dispatch_Lines').filter((l) => l[9] === 'Active').length, 0);
  assert.equal(t.ok('system.crosscheck', {}, w.admin).clean, true);
  const re = w.conf({ lines: [{ packing_detail_id: w.d1, full_cartons: 2, partial_cartons: 0 }] }); assert.ok(re.ok, 'the cartons are available to dispatch again');
});

/* ------------------------------------------------------------ backups ------------------------------------------------------------ */
test('B1 backupAllSeven copies all seven files into a private folder, logs each, and keeps only the newest 14 per file', () => {
  const w = world(), t = w.t; t.mkCust({});
  const r = t.sandbox.backupAllSeven();
  assert.equal(r.ok, true); assert.equal(r.backups.length, 7); assert.ok(r.backups.every((b) => b.status === 'Completed' && b.file_id));
  assert.equal(t.rows('Backup_Log').length, 7);
  const copy = t.env.state.byId[r.backups.find((b) => b.database === 'SALES').file_id];
  assert.equal(dataRows(copy.getSheetByName('Customers')), 1, 'the copy holds the customer');
  assert.ok(/^OK /.test(t.env.state.props.LAST_BACKUP_STATUS));
  for (let i = 0; i < 16; i++) { t.env.state.fixedNow = new Date(Date.now() + (i + 1) * 3600000); t.sandbox.backupAllSeven(); }
  const folder = t.sandbox.DriveApp.getFolderById(t.env.state.props.BACKUP_FOLDER_ID), names = []; for (const it = folder.getFiles(); it.hasNext();) names.push(it.next().getName());
  assert.equal(names.filter((n) => n.indexOf('Sales — backup') === 0).length, 14, 'retention');
});
test('B2 one file failing does not stop the others; it is logged, shown in status, and e-mailed', () => {
  const w = world(), t = w.t;
  t.env.state.copyFail = [MULTI_IDS.DISPATCH];
  const r = t.sandbox.backupAllSeven();
  assert.equal(r.ok, false); assert.equal(r.backups.filter((b) => b.status === 'Completed').length, 6); assert.equal(r.backups.find((b) => b.database === 'DISPATCH').status, 'Failed');
  assert.ok(/^FAILED /.test(t.env.state.props.LAST_BACKUP_STATUS)); assert.ok((t.env.state.mails || []).some((m) => /backup problem/.test(m.subject) && /Dispatch/.test(m.body)));
  assert.equal(t.rows('Backup_Log').filter((x) => x[3] === 'Failed').length, 1);
});
test('B3 the daily trigger is installed once', () => {
  const t = boot({ multi: true });
  assert.equal(t.sandbox.installBackupTrigger(), true); assert.equal(t.sandbox.installBackupTrigger(), false); assert.equal(t.env.state.triggers.length, 1);
});
test('B4 restore test: damage a tab, restore it from the backup, data returns and the damaged state is kept aside', () => {
  const w = world(), t = w.t;
  const a = t.mkCust({ customer_name: 'Keep One' }), b = t.mkCust({ customer_name: 'Keep Two' });
  const bk = t.sandbox.backupAllSeven(), fid = bk.backups.find((x) => x.database === 'SALES').file_id;
  assert.equal(t.VGS.verifyBackupFile('SALES', fid).ok, true);
  t.env.state.enforceLock = false; const sh = book(t, 'SALES').getSheetByName('Customers'); sh.deleteRows(2, 2); sh.set(2, 1, 'JUNK'); t.env.state.enforceLock = true;
  assert.throws(() => t.sandbox.restoreTabFromBackup('SALES', 'Customers', fid, 'yes'), /Type the confirmation exactly/);
  assert.throws(() => t.sandbox.restoreTabFromBackup('SALES', 'Users', fid, 'RESTORE Users'), /does not belong/);
  const r = t.sandbox.restoreTabFromBackup('SALES', 'Customers', fid, 'RESTORE Customers');
  assert.equal(r.restored_rows, 2); assert.ok(/before restore/.test(r.previous_state_kept_in));
  const names = t.ok('customers.list', {}, w.admin).customers.map((c) => c.customer_name).sort(); assert.deepEqual(names, ['Keep One', 'Keep Two']);
  assert.ok(book(t, 'SALES').getSheetByName(r.previous_state_kept_in), 'the damaged tab was saved before it was replaced');
  assert.ok(a.customer_id && b.customer_id);
  assert.ok(t.rows('Backup_Log').some((x) => x[4] === 'SALES' && x[3] === 'Restored'));
});
test('B5 a damaged backup (missing column) is refused for restore and fails verification', () => {
  const w = world(), t = w.t; t.mkCust({});
  const fid = t.sandbox.backupAllSeven().backups.find((x) => x.database === 'SALES').file_id, cp = t.env.state.byId[fid].getSheetByName('Customers');
  cp.set(1, 2, 'broken');
  assert.equal(t.VGS.verifyBackupFile('SALES', fid).ok, false);
  assert.throws(() => t.sandbox.restoreTabFromBackup('SALES', 'Customers', fid, 'RESTORE Customers'), /lacks columns/);
});
test('B6 migration: dry run writes nothing; a real run copies rows by column name; a destination with data is refused', () => {
  const env = createMockEnv({ multi: true });
  const w = rawWorld(); const V = w.VGS;
  w.sandbox.setupAllSeven();
  const src = new (w.env.state.books.SALES.constructor)('OLDSS', 'Old'); w.env.state.byId.OLDSS = src;
  const sh = src.insertSheet('Customers'); const cols = V.SCHEMA.Customers; putHeader(sh, cols.slice().reverse()); cols.slice().reverse().forEach((c, i) => sh.set(2, i + 1, c === 'customer_id' ? 'CUST-0001' : c === 'customer_name' ? 'Old Co' : ''));
  const dry = w.sandbox.migrateSingleToSeven('OLDSS', false); assert.equal(dry.ran, false); assert.equal(dry.rows, 1); assert.equal(dataRows(w.env.state.books.SALES.getSheetByName('Customers')), 0);
  w.env.state.enforceLock = false;
  const run = w.sandbox.migrateSingleToSeven('OLDSS', true); assert.equal(run.ran, true);
  const dest = w.env.state.books.SALES.getSheetByName('Customers'), head = dest.getRange(1, 1, 1, dest.getLastColumn()).getValues()[0];
  assert.equal(dest.cell(2, head.indexOf('customer_name') + 1), 'Old Co'); assert.equal(dest.cell(2, head.indexOf('customer_id') + 1), 'CUST-0001');
  const again = w.sandbox.migrateSingleToSeven('OLDSS', true); assert.equal(again.ran, false); assert.ok(/already has data/.test(again.blocked[0]));
  assert.ok(env);
});

/* ------------------------------------------------------------ the 16-step end-to-end flow ------------------------------------------------------------ */
test('E2E 16-step ERP flow across the seven spreadsheets', () => {
  const w = fullWorld(), t = w.t, S = (n) => rowsIn(t, 'SALES', n);
  // 1 create customer
  assert.equal(S('Customers'), 1); assert.equal(rowsIn(t, 'RAW_MATERIAL', 'RM_Master'), 2); const custRow = book(t, 'SALES').getSheetByName('Customers').cell(2, 1); assert.equal(custRow, w.cust.customer_id);
  // 2 sales order and its lines
  const o = t.ok('orders.create', { order: w.orderPayload(), request_id: t.rid() }, w.admin).order; w.O1 = o.order_id;
  assert.equal(S('Sales_Orders'), 1); assert.equal(S('Sales_Order_Models'), 1); assert.equal(S('Sales_Order_Pads'), 2);
  const g = t.ok('orders.get', { order_id: w.O1 }, w.admin).order; assert.equal(g.models[0].pads.length, 2); assert.equal(g.models[0].pads[0].quantity, 100);
  // 3 modify the order (new revision; lines replaced consistently)
  const p2 = w.orderPayload(); p2.models[0].pads[0].quantity = 120;
  const u = t.ok('orders.update', { order_id: w.O1, expected_version: o.version, order: p2, reason: 'Customer asked for 120' }, w.admin).order;
  assert.equal(u.version, o.version + 1); assert.equal(t.ok('orders.get', { order_id: w.O1 }, w.admin).order.models[0].pads[0].quantity, 120); assert.ok(S('Order_Revision_History') >= 1);
  // 4 supplier + raw material (done in fullWorld) are in Raw Material only
  assert.equal(rowsIn(t, 'RAW_MATERIAL', 'Supplier_Master'), 1); assert.equal(S('Customers'), 1);
  // 5 material inward raises Store stock
  const s0 = stock(t, w.admin, 'Stores', w.DURA);
  w.inward(w.S1, [w.ln(w.DURA, 'D-1', 100, 25), w.ln(w.GLUE, 'G-1', 10, 20, 'Drum')]);
  assert.equal(stock(t, w.admin, 'Stores', w.DURA) - s0, 2500); assert.equal(rowsIn(t, 'RAW_MATERIAL', 'RM_Inwards'), 1); assert.ok(rowsIn(t, 'RAW_MATERIAL', 'RM_Stock_Ledger') >= 2);
  // 6 issue lowers Store and raises department stock
  const st1 = stock(t, w.admin, 'Stores', w.DURA), fl1 = stock(t, w.admin, 'Floor:Resin', w.DURA);
  w.issue('Resin', [[w.DURA, 'D-1', 40, 25], [w.GLUE, 'G-1', 5, 20, 'Drum']]);
  assert.equal(st1 - stock(t, w.admin, 'Stores', w.DURA), 1000); assert.equal(stock(t, w.admin, 'Floor:Resin', w.DURA) - fl1, 1000);
  // 7 verified consumption lowers company stock; a draft does not; over-consumption is refused
  const company = () => ['Stores', 'Quarantine', 'Floor:Resin'].reduce((s, l) => s + stock(t, w.admin, l, w.DURA), 0);
  const lot = t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: w.DURA }, w.admin).lots[0], c0 = company();
  const hdr = { cons_date: day(-1), department: 'Resin', production_line: 'Line 1', shift: 'Shift A', production_cbm: 10, source_ref: '', run_id: '', note: '' };
  const sv = t.ok('rm.cons.save', { request_id: t.rid(), header: hdr, lines: [{ lot_key: lot.lot_key, qty: 300 }] }, w.stores); assert.equal(company(), c0, 'draft does not move stock');
  t.ok('rm.cons.submit', { cons_id: sv.cons_id }, w.stores); t.ok('rm.cons.verify', { cons_id: sv.cons_id }, w.plan);
  assert.equal(c0 - company(), 300); assert.equal(rowsIn(t, 'RAW_MATERIAL', 'RM_Consumption'), 1);
  assert.equal(err(t.call('rm.cons.save', { request_id: t.rid(), header: hdr, lines: [{ lot_key: lot.lot_key, qty: 999999 }] }, w.stores)).code, 'VALIDATION', 'no negative stock');
  // 8 resin entry (verified, consumes material) + cutting entry (adds finished-goods stock)
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Initial lines' }, w.plan);
  const lotD = t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: w.DURA }, w.admin).lots[0], rc0 = company();
  const re = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, flute: 'E', block_cbm: 10, block_qty: 4, ready_cbm: 9, purpose: 'Stock', internal_ref: '' }, materials: [{ category: 'Resin', rm_id: w.DURA, lot_key: lotD.lot_key, kg: 100 }], allocations: [] }, w.stores).entry_id;
  t.ok('prod.resin.submit', { entry_id: re }, w.stores); t.ok('prod.resin.verify', { entry_id: re }, w.plan);
  assert.equal(rc0 - company(), 100); assert.equal(rowsIn(t, 'PRODUCTION', 'Resin_Production_Entries'), 1);
  const fg0 = t.ok('fg.register', {}, w.view).rows.reduce((s, r) => s + r.total_pcs, 0);
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 120), w.Z('Side', 500, 400, 100, 40)]);
  assert.equal(rowsIn(t, 'PRODUCTION', 'Cutting_Entries'), 1); assert.equal(t.ok('fg.register', {}, w.view).rows.reduce((s, r) => s + r.total_pcs, 0) - fg0, 160);
  // 9 packing entries and movements
  const src = w.src('Sales Order', w.O1); w.A = w.pack({ source_type: 'Sales Order', source_id: w.O1 }, [{ source_line_id: src.lines[0].source_line_id, packed_pcs: 60, outbox: Object.assign({ config_id: '' }, OBX) }]);
  assert.equal(rowsIn(t, 'PACKING', 'Packing_Entries'), 1); assert.ok(rowsIn(t, 'PACKING', 'Packing_Entry_Details') >= 1); w.ready(w.A); [w.d1] = w.dids(w.A);
  // 10 partial dispatch and outstanding order quantity
  const ful0 = t.ok('orders.fulfilment', { order_ids: [w.O1] }, w.admin);
  const d = w.conf({ lines: [{ packing_detail_id: w.d1, full_cartons: 2, partial_cartons: 0 }] }); assert.ok(d.ok, JSON.stringify(d));
  assert.equal(d.data.total_pads, 24); assert.equal(rowsIn(t, 'DISPATCH', 'Dispatch_Entries'), 1); assert.ok(rowsIn(t, 'PACKING', 'Packing_Dispatch_Lines') >= 1);
  const disp = t.ok('disp.dash', {}, w.view), party = disp.parties.find((x) => x.order_id === w.O1);
  assert.equal(party.pending_pcs, 160 - 24, 'outstanding = ordered 160 - dispatched 24');
  const over = w.conf({ lines: [{ packing_detail_id: w.d1, full_cartons: 50, partial_cartons: 0 }] }); assert.equal(err(over).code, 'VALIDATION', 'over-dispatch refused');
  assert.ok(ful0);
  // 11 finished goods stock decreases by what was dispatched
  const fg1 = t.ok('fg.register', {}, w.view).rows.reduce((s, r) => s + r.total_pcs, 0); assert.equal(fg1, fg0 + 160 - 24);
  // 12 home dashboard reads the real data
  const hm = t.ok('home.month', {}, w.admin);
  assert.deepEqual(hm.errors, {}, 'every Command Centre section read its workbooks'); assert.equal(hm.kpi.total_orders, 1); assert.equal(hm.production.dispatch.pcs, 24); assert.equal(hm.production.cutting.pcs, 160); assert.equal(hm.production.packing.pcs, 60);
  assert.ok(hm.production.resin.entries === 1 && hm.production.resin.cbm > 0, 'resin entry shows'); assert.ok(hm.kpi.dispatch_amount > 0 && hm.kpi.pending_amount > 0, 'money comes from the order lines');
  assert.ok(t.ok('home.get', {}, w.admin));
  // 13 persistence: a brand-new script execution (new context, no caches) sees everything
  const ctx2 = t.VGS.gasContext();
  assert.equal(ctx2.repo.t('Sales_Orders').all().length, 1); assert.equal(ctx2.repo.t('Dispatch_Entries').all().length, 1); assert.equal(ctx2.repo.t('RM_Consumption').all().length, 2, 'manual consumption + the one a verified resin entry creates');
  assert.equal(t.ok('orders.get', { order_id: w.O1 }, w.admin).order.models[0].pads[0].quantity, 120);
  // 14 duplicate submission, invalid input, unauthorised
  const dupRid = t.rid(), dl = [{ packing_detail_id: w.d1, full_cartons: 1, partial_cartons: 0 }];
  const d1 = w.conf({ request_id: dupRid, lines: dl }), d2 = w.conf({ request_id: dupRid, lines: dl }); assert.ok(d1.ok && d2.ok); assert.equal(d2.data.dispatch_id, d1.data.dispatch_id); assert.equal(rowsIn(t, 'DISPATCH', 'Dispatch_Entries'), 2);
  assert.equal(err(w.conf({ transport: Object.assign({}, TR, { vehicle_no: '' }), lines: dl })).code, 'VALIDATION');
  assert.equal(err(t.call('disp.confirm', { request_id: t.rid() }, w.view)).code, 'FORBIDDEN'); assert.equal(err(t.call('customers.list', {}, 'bad-token')).code, 'UNAUTHENTICATED');
  assert.equal(err(t.call('system.crosscheck', {}, w.stores)).code, 'FORBIDDEN');
  // 15 interrupted cross-spreadsheet posting is recoverable (see X1/X2): nothing is left behind here
  assert.equal(t.ok('system.crosscheck', {}, w.admin).clean, true);
  // 16 backup and restore of a department file
  const bk = t.sandbox.backupAllSeven(); assert.equal(bk.ok, true);
  const dfid = bk.backups.find((x) => x.database === 'DISPATCH').file_id; t.env.state.enforceLock = false; book(t, 'DISPATCH').getSheetByName('Dispatch_Entries').deleteRows(2, 2); t.env.state.enforceLock = true;
  assert.equal(rowsIn(t, 'DISPATCH', 'Dispatch_Entries'), 0);
  assert.equal(t.sandbox.restoreTabFromBackup('DISPATCH', 'Dispatch_Entries', dfid, 'RESTORE Dispatch_Entries').restored_rows, 2); assert.equal(rowsIn(t, 'DISPATCH', 'Dispatch_Entries'), 2);
  // no request in this whole flow left the journal Pending or Failed
  const states = t.rows('Posting_Journal').map((r) => r[4]); assert.ok(!states.includes('Pending'), 'pending left'); 
});

test('F1 the live page bundle carries no preview flag or demo backend; the preview bundle does', () => {
  const live = fs.readFileSync(path.join(__dirname, '..', 'backend', 'Index.html'), 'utf8'), pv = fs.readFileSync(path.join(__dirname, '..', 'preview', 'index.html'), 'utf8');
  assert.ok(!/PV_BACKEND/.test(live) && !/window\.__PREVIEW\s*=\s*true/.test(live) && !/gas-browser/.test(live), 'live page must not contain the demo backend');
  assert.ok(/window\.__PREVIEW\s*=\s*true/.test(pv));
  assert.ok(/google\.script\.run/.test(live), 'live page talks to Apps Script');
});
test('F2 the manifest asks for every permission the new code uses', () => {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'backend', 'appsscript.json'), 'utf8'));
  ['spreadsheets', 'drive', 'script.send_mail', 'script.scriptapp'].forEach((x) => assert.ok(m.oauthScopes.some((s) => s.endsWith('/' + x)), x));
});
