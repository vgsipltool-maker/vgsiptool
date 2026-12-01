/* Backend verification for Material Consumption (backend/RMConsumption.gs).
   node --test tests/rmcons.test.js   (and once more with FILE_ORDER=reverse) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const SALES_TABS = ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History', 'Order_Revision_History', 'Order_Attachments'];
const RM_TABS = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Specification_Rules', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Issue_Order_Allocations', 'RM_Issue_Approvals', 'RM_Batch_Attributes', 'RM_BOM_Standards'];
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const sup = { supplier_name: 'Apex Polymers', contact_person: 'Ramesh', phone: '98765 43211', email: 'a@example.com', gstin: gstin('06', 'ABCDE1234F', '1'), address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' };
  const reg = (type, grade, sp) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, w.stores);
  const a = reg('Resin', 'Resin Dura-X', sup); w.S1 = a.supplier_id; w.DURA = a.rm_id;
  const sup2 = { ...sup, supplier_name: 'Kraft Mills', email: 'k@example.com', gstin: gstin('07', 'PQRSX9876K', '1') };
  const pm = reg('Paper', 'Kraft Paper', sup2); w.S2 = pm.supplier_id; w.PAPER = pm.rm_id;
  w.GLUE = reg('Glue', 'Glue G1', w.S1).rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, w.stores);
  inward(w.S1, [{ rm_id: w.DURA, batch_no: 'D-1', package_type: 'Nug', packages: 100, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }, { rm_id: w.GLUE, batch_no: 'G-1', package_type: 'Drum', packages: 10, qty_per_package: 20, unit: 'KG', qc_status: 'Accepted' }]);
  inward(w.S2, [{ rm_id: w.PAPER, batch_no: 'P-1', package_type: 'Roll', packages: 40, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }]);
  w.issue = (dept, lines) => t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: dept, issued_by: 'SK', received_by: 'FL' }, lines: lines.map(([rm, b, pk, q, pt]) => ({ rm_id: rm, batch_no: b, package_type: pt || 'Nug', unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, w.stores);
  w.issue('Resin', [[w.DURA, 'D-1', 40, 25], [w.GLUE, 'G-1', 5, 20, 'Drum'], [w.PAPER, 'P-1', 20, 25, 'Roll']]);   // 1000 KG Dura, 100 KG glue, 500 KG paper to the Resin department
  w.lot = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, w.admin).lots[0];
  w.floor = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin' }, w.admin).lots.filter((l) => !rm || l.rm_id === rm).reduce((s, l) => s + l.qty, 0);
  w.company = () => t.ok('rm.stock.lots', {}, w.admin).lots.filter((l) => /^(Stores|Quarantine|Floor:)/.test(l.location)).reduce((s, l) => s + l.qty, 0);
  w.save = (header, lines, o = {}, tok = w.stores) => t.call('rm.cons.save', { request_id: t.rid(), header: { cons_date: day(-1), department: 'Resin', production_line: 'Line 1', shift: 'Shift A', production_cbm: 10, source_ref: '', run_id: '', note: '', ...header }, lines, ...o }, tok);
  w.L = (rm, qty, extra = {}) => ({ lot_key: w.lot(rm).lot_key, qty, ...extra });
  w.verified = (header, lines) => { const r = w.save(header, lines); assert.ok(r.ok, JSON.stringify(r)); const id = r.data.cons_id; t.ok('rm.cons.submit', { cons_id: id }, w.stores); t.ok('rm.cons.verify', { cons_id: id }, w.plan); return id; };
  w.report = (p, tok = w.view) => t.ok('rm.cons.report', p, tok);
  return w;
}
const ledger = (t) => t.sheet('RM_Stock_Ledger').grid.length - 1;

test('K1 installs additively; roles and permissions', () => {
  const w = world(), t = w.t, names = t.env.ss.getSheets().map((s) => s.name);
  ['RM_Consumption', 'RM_Consumption_Lines'].forEach((n) => assert.ok(names.includes(n), n));
  for (const tok of [w.view, w.stores, w.plan, w.admin]) assert.ok(t.ok('rm.cons.report', {}, tok));
  assert.equal(err(t.call('rm.cons.report', {}, w.sales)).code, 'FORBIDDEN');
  assert.equal(err(w.save({}, [w.L(w.DURA, 10)], {}, w.view)).code, 'FORBIDDEN', 'Viewer cannot record');
  assert.equal(err(t.call('rm.cons.verify', { cons_id: 'x' }, w.stores)).code, 'FORBIDDEN', 'Stores cannot verify');
  assert.equal(err(t.call('rm.cons.reverse', { cons_id: 'x', reason: 'abc' }, w.stores)).code, 'FORBIDDEN');
  const empty = w.report({ mode: 'weekly' }); assert.equal(empty.rows.length, 0); assert.equal(empty.kpi.Total.kg, 0); assert.equal(empty.kpi.Total.per, null, 'no production volume: N/A, never a division by zero');
});

test('K2 only verification moves stock; once; different verifier; over-consumption refused', () => {
  const w = world(), t = w.t, before = { floor: w.floor(w.DURA), company: w.company(), led: ledger(t) };
  const r = w.save({}, [w.L(w.DURA, 420)]); assert.ok(r.ok); const id = r.data.cons_id; assert.match(id, /^CON-\d{4}-\d{4}$/);
  assert.equal(w.floor(w.DURA), before.floor, 'draft does not touch stock'); assert.equal(ledger(t), before.led);
  assert.equal(err(t.call('rm.cons.verify', { cons_id: id }, w.plan)).code, 'VALIDATION', 'a draft cannot be verified');
  t.ok('rm.cons.submit', { cons_id: id }, w.stores); assert.equal(w.floor(w.DURA), before.floor, 'submitted is still provisional');
  assert.equal(err(t.call('rm.cons.verify', { cons_id: id }, w.stores)).code, 'FORBIDDEN');
  // report and export-style reads never post
  for (let i = 0; i < 3; i++) w.report({ mode: 'weekly', date: day(-1) }); assert.equal(ledger(t), before.led);
  const v = t.ok('rm.cons.verify', { cons_id: id }, w.plan); assert.equal(v.status, 'Verified');
  assert.equal(w.floor(w.DURA), before.floor - 420); assert.equal(w.company(), before.company - 420, 'consumption reduces company stock');
  assert.equal(ledger(t), before.led + 1);
  const again = t.ok('rm.cons.verify', { cons_id: id }, w.plan); assert.equal(again.replay, true); assert.equal(ledger(t), before.led + 1, 'verifying again never deducts twice'); assert.equal(w.floor(w.DURA), before.floor - 420);
  // concurrent double click with the same version
  const id2 = (() => { const x = w.save({}, [w.L(w.DURA, 100)]); t.ok('rm.cons.submit', { cons_id: x.data.cons_id }, w.stores); return x.data.cons_id; })();
  t.ok('rm.cons.verify', { cons_id: id2 }, w.plan); t.ok('rm.cons.verify', { cons_id: id2, expected_version: 2 }, w.plan);
  assert.equal(w.floor(w.DURA), before.floor - 520);
  // not more than the department holds
  const over = err(w.save({}, [w.L(w.DURA, 481)])); assert.ok(over.details.some((d) => /holds only 480/.test(d.message)), JSON.stringify(over.details));
  assert.ok(w.save({}, [w.L(w.DURA, 480)]).ok);
  // the audit trail records every transition
  const trail = JSON.stringify(t.ok('rm.audit', { ref_id: id }, w.admin)); ['CONS_CREATE', 'CONS_SUBMIT', 'CONS_VERIFY'].forEach((a) => assert.ok(trail.includes(a), a));
  // the ledger row is a Floor -> Consumed movement with packages reduced in proportion, and balances stay consistent
  const lrow = t.sheet('RM_Stock_Ledger').grid.slice(1).filter((x) => String(x).includes('CONSUMPTION'));
  assert.equal(lrow.length, 2);
});

test('K3 stock moved away before verification blocks it; return after consumption cannot exceed what is held', () => {
  const w = world(), t = w.t, r = w.save({}, [w.L(w.DURA, 900)]), id = r.data.cons_id; t.ok('rm.cons.submit', { cons_id: id }, w.stores);
  // department returns 200 KG (8 nugs) to Stores in the meantime: 800 left, 900 can no longer be verified
  const iss = t.ok('rm.issues.list', {}, w.admin).issues[0], ret = t.ok('rm.issues.returnable', { issue_id: iss.issue_id }, w.stores).lines.find((l) => l.rm_id === w.DURA);
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Return', header: { inward_date: day(), department: 'Resin', shift_ref: 'A', issue_id: iss.issue_id, return_reason: 'unused', received_by: 'SK' }, lines: [{ issue_line_id: ret.line_id, packages: 8, qty_per_package: 25, loose_qty: 0, qc_status: 'Accepted' }] }, w.stores);
  const e = err(t.call('rm.cons.verify', { cons_id: id }, w.plan)); assert.equal(e.code, 'VALIDATION'); assert.ok(e.details.some((d) => /holds only 800/.test(d.message)));
  assert.equal(w.floor(w.DURA), 800); assert.equal(t.ok('rm.cons.return', { cons_id: id, reason: 'Quantity to be corrected' }, w.plan).status, 'Draft');
  const fixed = t.ok('rm.cons.save', { request_id: t.rid(), cons_id: id, expected_version: 3, header: { cons_date: day(-1), department: 'Resin', production_line: 'Line 1', shift: 'Shift A', production_cbm: 10 }, lines: [w.L(w.DURA, 700)], submit: true }, w.stores);
  assert.equal(fixed.status, 'Submitted'); t.ok('rm.cons.verify', { cons_id: id }, w.plan); assert.equal(w.floor(w.DURA), 100);
  // the 100 KG left cannot be returned beyond what the department holds
  const back = err(t.call('rm.inwards.create', { request_id: t.rid(), mode: 'Return', header: { inward_date: day(), department: 'Resin', shift_ref: 'A', issue_id: iss.issue_id, return_reason: 'again', received_by: 'SK' }, lines: [{ issue_line_id: ret.line_id, packages: 8, qty_per_package: 25, loose_qty: 0, qc_status: 'Accepted' }] }, w.stores));
  assert.ok(back && back.code === 'VALIDATION', 'returns cannot exceed what the department still holds');
});

test('K4 correction by reversal: auditable, once, stock restored, report excludes it', () => {
  const w = world(), t = w.t, id = w.verified({}, [w.L(w.DURA, 300)]); assert.equal(w.floor(w.DURA), 700);
  assert.equal(err(t.call('rm.cons.reverse', { cons_id: id, reason: '' }, w.plan)).code, 'VALIDATION');
  assert.equal(err(t.call('rm.cons.cancel', { cons_id: id, reason: 'oops' }, w.plan)).code, 'VALIDATION', 'a verified record is reversed, not cancelled');
  assert.equal(err(t.call('rm.cons.save', { request_id: t.rid(), cons_id: id, header: {}, lines: [] }, w.stores)).code, 'VALIDATION', 'a verified record cannot be edited in place');
  const led = ledger(t); t.ok('rm.cons.reverse', { cons_id: id, reason: 'Wrong lot recorded' }, w.plan);
  assert.equal(w.floor(w.DURA), 1000); assert.equal(ledger(t), led + 1, 'one appended reversing row, nothing edited');
  assert.ok(t.sheet('RM_Stock_Ledger').grid.slice(1).some((r) => String(r).includes('REVERSAL')));
  assert.equal(err(t.call('rm.cons.reverse', { cons_id: id, reason: 'again' }, w.plan)).code, 'VALIDATION'); assert.equal(w.floor(w.DURA), 1000, 'reversing twice never adds stock twice');
  const rep = w.report({ mode: 'weekly', date: day(-1) }); assert.equal(rep.rows.length, 0); assert.equal(rep.kpi.Resin.kg, 0); assert.equal(rep.closed_records, 1);
  assert.ok(JSON.stringify(t.ok('rm.audit', { ref_id: id }, w.admin)).includes('CONS_REVERSE'));
  const id2 = w.verified({}, [w.L(w.DURA, 300)]); assert.notEqual(id2, id); assert.equal(w.floor(w.DURA), 700);
  // a draft or submitted record can be cancelled
  const d = w.save({}, [w.L(w.DURA, 10)]).data.cons_id; t.ok('rm.cons.cancel', { cons_id: d, reason: 'Entered by mistake' }, w.stores); assert.equal(w.report({ mode: 'weekly', date: day(-1) }).records, 1);
});

test('K5 validation: dates, department, lot, quantities, duplicate lots, one volume per production entry, idempotent create, version conflicts', () => {
  const w = world(), t = w.t, paths = (r) => err(r).details.map((d) => d.path);
  assert.ok(paths(w.save({ cons_date: day(2) }, [w.L(w.DURA, 5)])).includes('cons_date'), 'no future dates');
  assert.ok(paths(w.save({ department: 'Nowhere' }, [w.L(w.DURA, 5)])).includes('department'));
  assert.ok(paths(w.save({ production_line: '' }, [w.L(w.DURA, 5)])).includes('production_line'));
  assert.ok(paths(w.save({ shift: 'Midnight' }, [w.L(w.DURA, 5)])).includes('shift'));
  assert.ok(paths(w.save({ production_cbm: '-3' }, [w.L(w.DURA, 5)])).includes('production_cbm'));
  assert.ok(paths(w.save({}, [])).includes('lines'));
  assert.ok(paths(w.save({}, [{ lot_key: 'nope', qty: 5 }])).includes('lines[0].lot_key'));
  assert.ok(paths(w.save({}, [w.L(w.DURA, 0)])).includes('lines[0].qty')); assert.ok(paths(w.save({}, [w.L(w.DURA, '1e3')])).includes('lines[0].qty'));
  assert.ok(paths(w.save({}, [w.L(w.DURA, 5), w.L(w.DURA, 6)])).includes('lines[1].lot_key'), 'same lot twice');
  assert.ok(paths(w.save({}, [w.L(w.PAPER, 5, { gsm: 'abc' })])).includes('lines[0].gsm'));
  assert.ok(paths(w.save({ department: 'Oven' }, [w.L(w.DURA, 5)])).includes('lines[0].lot_key'), 'a lot the Oven department does not hold');
  // idempotent create
  const body = { request_id: 'same-1', header: { cons_date: day(-1), department: 'Resin', production_line: 'Line 1', shift: 'Shift A', production_cbm: 4, source_ref: 'DPR-7' }, lines: [w.L(w.DURA, 40)] };
  const a = t.ok('rm.cons.save', body, w.stores), b = t.ok('rm.cons.save', body, w.stores); assert.equal(a.cons_id, b.cons_id); assert.equal(b.replay, true); assert.equal(t.sheet('RM_Consumption').grid.length, 2);
  // the same production entry must carry the same volume (so CBM is counted once)
  assert.ok(paths(w.save({ source_ref: 'dpr-7', production_cbm: 9 }, [w.L(w.PAPER, 5)])).includes('production_cbm'));
  assert.ok(w.save({ source_ref: 'DPR-7', production_cbm: 4 }, [w.L(w.PAPER, 5)]).ok);
  // version conflict and edit-only-draft
  const id = a.cons_id; assert.equal(err(t.call('rm.cons.submit', { cons_id: id, expected_version: 9 }, w.stores)).code, 'CONFLICT');
  assert.equal(t.ok('rm.cons.save', { request_id: t.rid(), cons_id: id, expected_version: 1, header: body.header, lines: [w.L(w.DURA, 41)] }, w.stores).version, 2);
  assert.equal(w.t.ok('rm.cons.get', { cons_id: id }, w.view).lines[0].qty, 41);
  t.ok('rm.cons.submit', { cons_id: id }, w.stores); assert.equal(err(t.call('rm.cons.save', { request_id: t.rid(), cons_id: id, header: body.header, lines: [w.L(w.DURA, 40)] }, w.stores)).code, 'VALIDATION', 'a submitted record must be returned to draft to edit');
});

test('K6 periods: daily, weekly (Mon-Sun), monthly, custom; the same record appears in each; stock reduced once', () => {
  const w = world(), t = w.t;
  w.verified({ cons_date: '2025-03-10', source_ref: 'DPR-1', production_cbm: 10, shift: 'Shift A' }, [w.L(w.DURA, 100), w.L(w.PAPER, 200, { gsm: '120', flute: 'B' })]);   // Monday
  w.verified({ cons_date: '2025-03-12', production_line: 'Line 2', shift: 'Shift B', production_cbm: 5 }, [w.L(w.DURA, 60)]);
  w.verified({ cons_date: '2025-03-04', production_cbm: 5 }, [w.L(w.DURA, 50)]);
  const st = w.save({ cons_date: '2025-03-11', production_cbm: 2 }, [w.L(w.DURA, 20)]).data.cons_id; t.ok('rm.cons.submit', { cons_id: st }, w.stores);   // provisional
  assert.equal(w.floor(w.DURA), 1000 - 210, 'three verified records reduced stock once each; the submitted one did not');
  const d = w.report({ mode: 'daily', date: '2025-03-10', compare: 'none' }); assert.equal(d.kpi.Resin.kg, 100); assert.equal(d.kpi.Paper.kg, 200); assert.equal(d.kpi.Total.kg, 300);
  const wk = w.report({ mode: 'weekly', date: '2025-03-12', compare: 'none' }); assert.deepEqual([wk.period.start, wk.period.end, wk.period.days], ['2025-03-10', '2025-03-16', 7]);
  assert.equal(wk.kpi.Resin.kg, 180, '100 + 60 + 20 (submitted, provisional)'); assert.equal(wk.kpi.Total.kg, 380); assert.equal(wk.provisional_records, 1);
  assert.equal(wk.efficiency.volume_cbm, 17, 'production CBM counted once per production entry: 10 + 5 + 2, not 10 twice for the two lines of DPR-1');
  assert.equal(wk.kpi.Total.den, 17); assert.ok(Math.abs(wk.kpi.Total.per - 380 / 17) < 1e-9); assert.equal(wk.kpi.Paper.den, 10); assert.equal(wk.kpi.Paper.per, 20); assert.ok(Math.abs(wk.kpi.Resin.per - 180 / 17) < 1e-9);
  assert.equal(wk.rows.length, 4);
  const mo = w.report({ mode: 'monthly', date: '2025-03-20', compare: 'none' }); assert.deepEqual([mo.period.start, mo.period.end], ['2025-03-01', '2025-03-31']); assert.equal(mo.kpi.Resin.kg, 230);
  const cu = w.report({ mode: 'custom', start: '2025-03-04', end: '2025-03-10', compare: 'none' }); assert.equal(cu.kpi.Resin.kg, 150); assert.equal(cu.period.days, 7);
  const long = w.report({ mode: 'custom', start: '2025-01-01', end: '2025-03-31', compare: 'none' }); assert.equal(long.period.days, 90, 'custom is not limited to seven days'); assert.equal(long.kpi.Resin.kg, 230);
  assert.equal(err(t.call('rm.cons.report', { mode: 'custom', start: '2025-03-10', end: '2025-03-01' }, w.view)).code, 'VALIDATION'); assert.equal(err(t.call('rm.cons.report', { mode: 'custom', start: '', end: '' }, w.view)).code, 'VALIDATION');
  // Verified-only view
  const vf = w.report({ mode: 'weekly', date: '2025-03-12', compare: 'none', filters: { status: 'Verified' } }); assert.equal(vf.kpi.Resin.kg, 160); assert.equal(vf.kpi.Resin.den, 15); assert.equal(vf.provisional_records, 0);
  const dr = w.report({ mode: 'weekly', date: '2025-03-12', compare: 'none', filters: { status: 'Submitted' } }); assert.equal(dr.kpi.Resin.kg, 20);
});

test('K7 comparison: previous period, last month, last year, none, no data, elapsed portion, custom equal length', () => {
  const w = world(), t = w.t;
  w.verified({ cons_date: '2025-03-10', source_ref: 'DPR-1', production_cbm: 10 }, [w.L(w.DURA, 100), w.L(w.PAPER, 200)]);
  w.verified({ cons_date: '2025-03-04', production_cbm: 5 }, [w.L(w.DURA, 50)]);
  w.verified({ cons_date: '2025-02-12', production_cbm: 5 }, [w.L(w.DURA, 40)]);
  w.verified({ cons_date: '2024-03-12', production_cbm: 4 }, [w.L(w.DURA, 30)]);
  const prev = w.report({ mode: 'weekly', date: '2025-03-10', compare: 'prev' }); assert.deepEqual([prev.compare.start, prev.compare.end], ['2025-03-03', '2025-03-09']);
  assert.equal(prev.kpi.Resin.kg_delta.previous, 50); assert.equal(prev.kpi.Resin.kg_delta.diff, 50); assert.equal(prev.kpi.Resin.kg_delta.pct, 100); assert.equal(prev.kpi.Resin.kg_delta.direction, 'up');
  assert.ok(Math.abs(prev.kpi.Resin.per_delta.diff - (10 - 10)) < 1e-9, 'resin per CBM: 100/10 vs 50/5'); assert.equal(prev.kpi.Resin.per_delta.direction, 'flat');
  assert.equal(prev.kpi.Paper.kg_delta.available, true); assert.equal(prev.kpi.Paper.kg_delta.pct, null, 'comparison quantity is 0: no misleading percentage'); assert.equal(prev.kpi.Paper.per_delta.available, false, 'no per-CBM figure last period: not comparable');
  const none = w.report({ mode: 'weekly', date: '2025-03-10', compare: 'none' }); assert.equal(none.compare.kind, 'none'); assert.equal(none.kpi.Resin.kg_delta.available, false);
  const mon = w.report({ mode: 'weekly', date: '2025-03-12', compare: 'month' }); assert.deepEqual([mon.compare.start, mon.compare.end], ['2025-02-10', '2025-02-16']); assert.equal(mon.kpi.Resin.kg_delta.previous, 40);
  const yr = w.report({ mode: 'weekly', date: '2025-03-12', compare: 'year' }); assert.deepEqual([yr.compare.start, yr.compare.end], ['2024-03-10', '2024-03-16']); assert.equal(yr.kpi.Resin.kg_delta.previous, 30);
  const mm = w.report({ mode: 'monthly', date: '2025-03-15', compare: 'prev' }); assert.deepEqual([mm.compare.start, mm.compare.end], ['2025-02-01', '2025-02-28']);
  const mm2 = w.report({ mode: 'monthly', date: '2025-03-15', compare: 'month' }); assert.deepEqual([mm2.compare.start, mm2.compare.end], ['2025-02-01', '2025-02-28']);
  w.verified({ cons_date: '2025-03-24', production_cbm: 6 }, [w.L(w.DURA, 12)]);
  const nodata = w.report({ mode: 'weekly', date: '2025-03-24', compare: 'prev' }); assert.equal(nodata.compare.has_data, false); assert.equal(nodata.kpi.Resin.kg_delta.available, false, 'no data to compare with: no change shown');
  const c = w.report({ mode: 'custom', start: '2025-03-04', end: '2025-03-12', compare: 'prev' }); assert.deepEqual([c.compare.start, c.compare.end, c.compare.days], ['2025-02-23', '2025-03-03', 9], 'immediately preceding range of equal length');
  assert.equal(w.report({ mode: 'daily', date: '2025-03-10', compare: 'prev' }).compare.start, '2025-03-09');
  // an incomplete period compares like with like when asked
  const t0 = day(0), o = w.report({ mode: 'custom', start: day(-2), end: day(4), compare: 'prev' }), oe = w.report({ mode: 'custom', start: day(-2), end: day(4), compare: 'prev', elapsed_only: true });
  assert.equal(o.period.incomplete, true); assert.equal(o.period.elapsed_days, 3); assert.equal(o.compare.days, 7); assert.equal(oe.compare.days, 3); assert.equal(oe.compare.elapsed_applied, true);
  assert.deepEqual([oe.compare.start, oe.compare.end], [day(-9), day(-7)], 'only the first three days of the previous range'); void t0;
  assert.equal(w.report({ mode: 'weekly', date: '2025-03-10', compare: 'prev' }).period.incomplete, false);
});

test('K8 filters work together; options come from data; Production CBM and zero-volume rules', () => {
  const w = world(), t = w.t;
  w.verified({ cons_date: '2025-03-10', source_ref: 'DPR-1', production_cbm: 10, shift: 'Shift A' }, [w.L(w.DURA, 100), w.L(w.PAPER, 200, { gsm: '120', flute: 'B' }), w.L(w.GLUE, 20)]);
  w.verified({ cons_date: '2025-03-11', production_line: 'Line 2', shift: 'Shift B', production_cbm: 5 }, [w.L(w.DURA, 60), w.L(w.PAPER, 90, { gsm: '150', flute: 'C' })]);
  w.verified({ cons_date: '2025-03-12', production_cbm: 0, shift: 'Shift A' }, [w.L(w.DURA, 10)]);
  const base = { mode: 'weekly', date: '2025-03-12', compare: 'none' };
  const r = w.report(base); const o = r.options;
  assert.deepEqual(o.lines.map((x) => x.value), ['Line 1', 'Line 2']); assert.deepEqual(o.flutes.map((x) => x.value), ['B', 'C']); assert.deepEqual(o.gsms.map((x) => x.value), ['120', '150']);
  assert.deepEqual(o.paper_suppliers.map((x) => x.label), ['Kraft Mills']); assert.deepEqual(o.glue_suppliers.map((x) => x.label), ['Apex Polymers']); assert.ok(o.resin_grades.some((x) => x.label === 'Resin Dura-X')); assert.deepEqual(o.shifts, ['Shift A', 'Shift B', 'Shift C', 'General']);
  assert.equal(r.kpi.Total.kg, 480); assert.equal(r.kpi.Resin.den, 15, 'the zero-volume entry adds nothing to the denominator'); assert.equal(r.kpi.Resin.kg, 170);
  const f = (filters) => w.report({ ...base, filters });
  assert.equal(f({ line: 'Line 2' }).kpi.Total.kg, 150); assert.equal(f({ shift: 'Shift A' }).kpi.Total.kg, 330);
  const fl = f({ flute: 'B' }); assert.equal(fl.kpi.Paper.kg, 200); assert.equal(fl.kpi.Resin.kg, 100, 'resin of the entries that used B-flute paper'); assert.equal(fl.kpi.Glue.kg, 20);
  assert.equal(f({ gsm: '150' }).kpi.Paper.kg, 90); assert.equal(f({ gsm: '150', flute: 'B' }).records, 0, 'filters combine with AND');
  assert.equal(f({ paper_supplier: w.S2 }).kpi.Paper.kg, 290); assert.equal(f({ glue_supplier: w.S1 }).kpi.Glue.kg, 20); assert.equal(f({ glue_supplier: w.S2 }).records, 0);
  assert.equal(f({ material_type: 'Paper' }).kpi.Resin.kg, 0); assert.equal(f({ material_type: 'Paper' }).kpi.Paper.kg, 290); assert.equal(f({ resin_grade: w.DURA, line: 'Line 1', shift: 'Shift A' }).kpi.Resin.kg, 110);
  assert.equal(f({ line: 'Line 1', status: 'Draft' }).records, 0);
  const only0 = w.report({ mode: 'daily', date: '2025-03-12', compare: 'none' }); assert.equal(only0.kpi.Resin.kg, 10); assert.equal(only0.kpi.Resin.per, null, 'zero production volume: N/A'); assert.equal(only0.kpi.Total.per, null);
  assert.equal(w.report({ ...base, filters: { status: 'Bogus' } }).records, 3, 'unknown status ignored');
  // a record in another unit is shown separately and never added to KG
  const hardener = t.ok('rm.master.save', { kind: 'register', rm_type: 'Hardener', grade: 'Hardener H-40', specification: 'Std', supplier_id: w.S1 }, w.stores).rm_id;
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: w.S1, po_number: 'P', invoice_number: 'IH-1', received_by: 'Ramesh' }, lines: [{ rm_id: hardener, batch_no: 'H-1', package_type: 'Drum', packages: 4, qty_per_package: 5, unit: 'Litre', qc_status: 'Accepted' }] }, w.stores);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Run', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: hardener, batch_no: 'H-1', package_type: 'Drum', unit: 'Litre', packages: 4, qty_per_package: 5, loose_qty: 0 }] }, w.stores);
  w.verified({ cons_date: '2025-03-12', production_cbm: 5, source_ref: 'DPR-3' }, [w.L(hardener, 12)]);
  const hr = w.report(base); assert.equal(hr.kpi.Hardener.kg, 0, 'litres are never added to KG'); assert.equal(hr.kpi.Total.kg, 480); assert.deepEqual(hr.other_units, { Litre: 12 });
  assert.equal(w.floor(hardener), 8);
});

test('K9 variance against approved standards only; nothing invented', () => {
  const w = world(), t = w.t;
  w.verified({ cons_date: '2025-03-10', source_ref: 'DPR-1', production_cbm: 10 }, [w.L(w.DURA, 100), w.L(w.PAPER, 200)]);
  let r = w.report({ mode: 'weekly', date: '2025-03-10', compare: 'none' }); assert.ok(r.efficiency.variance.every((v) => v.standard === undefined), 'no approved standard: actual usage only');
  t.ok('rm.bom.save', { standard: { rm_id: w.DURA, attribute: 'any', attr_value: '', qty_per_cbm: 8, unit: 'KG' }, reason: 'Approved BOM' }, w.plan);
  r = w.report({ mode: 'weekly', date: '2025-03-10', compare: 'none' }); const d = r.efficiency.variance.find((v) => v.rm_id === w.DURA), p = r.efficiency.variance.find((v) => v.rm_id === w.PAPER);
  assert.equal(d.standard, 80); assert.equal(d.actual_covered, 100); assert.equal(d.variance, 20); assert.equal(d.variance_pct, 25); assert.equal(p.standard, undefined);
  // a different, unlinked entry without standard coverage is reported as partial, not guessed
  w.verified({ cons_date: '2025-03-11', production_cbm: 0 }, [w.L(w.DURA, 30)]);
  r = w.report({ mode: 'weekly', date: '2025-03-10', compare: 'none' }); const d2 = r.efficiency.variance.find((v) => v.rm_id === w.DURA); assert.equal(d2.entries, 2); assert.equal(d2.entries_with_standard, 1); assert.equal(d2.actual, 130); assert.equal(d2.variance, 20);
});

test('K10 integration: stock screens and a production run link; Sales and existing RM tables untouched by reads', () => {
  const w = world(), t = w.t;
  const c = t.mkCust({ customer_name: 'Alpha Coolers' }), P = { pad_type: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 7, quantity: 8000, rate_per_cbm: 12000 };
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [P] }] }), request_id: t.rid() }, w.admin).order; t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, w.admin);
  const so = t.ok('orders.get', { order_id: o.order_id }, w.admin).order;
  t.ok('rm.rules.save', { rule: { rm_type: 'Resin', attribute: 'resin_type', attr_value: 'Dura', approved_rm_ids: w.DURA }, reason: 'BOM approved' }, w.plan);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'Now', header: { issue_date: day(), department: 'Resin', batch_id: 'PB-7', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: w.DURA, batch_no: 'D-1', package_type: 'Nug', unit: 'KG', packages: 4, qty_per_package: 25, loose_qty: 0 }], allocations: [{ order_id: so.order_id, model_line_id: so.models[0].line_id, planned_cbm: 60 }] }, w.stores);
  const id = w.verified({ cons_date: day(-1), run_id: 'PB-7', production_cbm: 12 }, [w.L(w.DURA, 50)]);
  const g = t.ok('rm.cons.get', { cons_id: id }, w.view); assert.deepEqual(g.orders.map((x) => x.order_id), [so.order_id]); assert.equal(g.record.status, 'Verified'); assert.equal(g.record.verified_by, 'Planner One'); assert.ok(g.record.verified_at); assert.equal(g.record.recorded_by, 'Store Keeper');
  assert.ok(Math.abs(g.lines[0].per_cbm - 50 / 12) < 1e-9); assert.equal(g.lines[0].supplier_name, 'Apex Polymers'); assert.equal(g.lines[0].batch_no, 'D-1');
  // Material Stock and the dashboard are derived from the same ledger: the floor holds 1050 - 50 ... (1000 + 100 issued, 50 consumed)
  const reg = t.ok('rm.stock.register', {}, w.view).rows.filter((r) => r.department === 'Resin' && r.rm_id === w.DURA); assert.equal(reg[0].qty, 1050);
  assert.ok(t.ok('rm.stock.dashboard', {}, w.view).cards.floor.some((x) => x.unit === 'KG'));
  const s0 = snap(t, SALES_TABS), r0 = snap(t, RM_TABS), l0 = ledger(t);
  for (let i = 0; i < 3; i++) { w.report({ mode: 'monthly', date: day(-1), compare: 'year' }); t.ok('rm.cons.get', { cons_id: id }, w.view); }
  assert.equal(snap(t, SALES_TABS), s0); assert.equal(snap(t, RM_TABS), r0); assert.equal(ledger(t), l0);
  // an unknown run id is accepted (the DPR may come from elsewhere) and simply has no linked orders
  const id2 = w.verified({ run_id: 'DPR-RUN-9', production_cbm: 3 }, [w.L(w.DURA, 5)]); assert.deepEqual(t.ok('rm.cons.get', { cons_id: id2 }, w.view).orders, []);
});
