/* Material Issue (Phase 4): Store -> department transfer, availability, duplicates, reversal, permissions, audit. node --test tests/rmissue.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { world } = require('./rmworld');
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const err = (r) => (r.ok ? null : r.error);
let n = 0; const rid = () => 'is-' + (++n) + '-' + Math.random().toString(36).slice(2, 8);

function mk() {
  const w = world(), t = w.t;
  t.ok('rm.in.meta', {}, w.admin);
  w.iss = (lines, extra = {}, tok = w.stores) => t.call('rm.is.create', { request_id: rid(), header: { issue_date: day(), department: 'Resin', ...extra }, lines }, tok);
  const lots = (loc) => t.ok('rm.stock.lots', loc ? { location: loc } : {}, w.admin).lots;
  w.qty = (loc, rm) => lots(loc).filter((l) => (!rm || l.rm_id === rm) && (loc || /^(Stores|Quarantine|Floor:)/.test(l.location))).reduce((s, l) => s + l.qty, 0);
  w.st = (rm) => w.qty('Stores', rm); w.fl = (d, rm) => w.qty('Floor:' + d, rm); w.co = (rm) => w.qty(null, rm);
  w.ledger = () => t.env.ss.getSheetByName('RM_Stock_Ledger').grid;
  return w;
}

test('I1 issue one material to Resin: Store down, floor up, company unchanged; RM-ISS number; purpose optional', () => {
  const w = mk(), t = w.t, s0 = w.st(w.DURA), f0 = w.fl('Resin', w.DURA), c0 = w.co(w.DURA), led0 = w.ledger().length;
  const r = w.iss([{ material_id: w.DURA, quantity: 200 }]); assert.ok(r.ok, JSON.stringify(r));
  assert.match(r.data.issue_number, /^RM-ISS-\d{4}-0001$/);
  assert.equal(w.st(w.DURA), s0 - 200); assert.equal(w.fl('Resin', w.DURA), f0 + 200); assert.equal(w.co(w.DURA), c0, 'a transfer never changes company stock'); assert.equal(w.ledger().length, led0 + 1);
  const g = t.ok('rm.is.get', { issue_number: r.data.issue_number }, w.admin);
  assert.equal(g.issue.issue_purpose, ''); assert.equal(g.issue.status, 'Posted'); assert.equal(g.ledger[0].from_loc, 'Stores'); assert.equal(g.ledger[0].to_loc, 'Floor:Resin'); assert.equal(g.ledger[0].movement_type, 'ISSUE'); assert.match(g.items[0].ledger_ref, /^LED-/);
});

test('I2 several materials in one issue share one ID; Cutting and Maintenance work; purpose and Other text stored', () => {
  const w = mk(), t = w.t;
  const r = w.iss([{ material_id: w.REG, quantity: 5 }, { material_id: w.HARD, quantity: 2.5 }, { material_id: w.GLUE, quantity: 10 }], { issue_purpose: 'Other', other_purpose_text: 'Trial batch', department: 'Cutting', reference_number: 'WO-12' }); assert.ok(r.ok, JSON.stringify(r));
  const g = t.ok('rm.is.get', { issue_number: r.data.issue_number }, w.admin); assert.equal(g.issue.total_items, 3); assert.equal(g.items.length, 3); assert.equal(g.issue.other_purpose_text, 'Trial batch'); assert.equal(g.issue.reference_number, 'WO-12');
  assert.equal(w.fl('Cutting', w.HARD), 2.5);
  const m = w.iss([{ material_id: w.GLUE, quantity: 1 }], { department: 'Maintenance', issue_purpose: 'Maintenance' }); assert.ok(m.ok); assert.equal(w.fl('Maintenance', w.GLUE), 1);
  const x = w.iss([{ material_id: w.GLUE, quantity: 1 }], { issue_purpose: 'Regular Production', other_purpose_text: 'ignored' }); assert.equal(t.ok('rm.is.get', { issue_number: x.data.issue_number }, w.admin).issue.other_purpose_text, '', 'text only kept for Other');
});

test('I3 validation: missing department, missing material, bad quantities, bad purpose, future date', () => {
  const w = mk(), led0 = w.ledger().length;
  assert.equal(err(w.iss([{ material_id: w.DURA, quantity: 1 }], { department: '' })).details[0].path, 'department');
  assert.equal(err(w.iss([{ material_id: w.DURA, quantity: 1 }], { department: 'Nowhere' })).details[0].path, 'department');
  assert.equal(err(w.iss([{ material_id: '', quantity: 1 }])).details[0].path, 'lines[0].material_id');
  for (const q of [0, -5, '', 'x', null, 0.0004]) assert.equal(err(w.iss([{ material_id: w.DURA, quantity: q }])).code, 'VALIDATION', 'qty ' + q);
  assert.equal(err(w.iss([{ material_id: w.DURA, quantity: 1 }], { issue_purpose: 'Whatever' })).details[0].path, 'issue_purpose');
  assert.match(err(w.iss([{ material_id: w.DURA, quantity: 1 }], { issue_date: day(1) })).details[0].message, /future/);
  assert.equal(err(w.iss([])).details[0].path, 'lines'); assert.equal(w.ledger().length, led0);
});

test('I4 cannot exceed usable Store stock; quarantine never counts; duplicate rows are aggregated', () => {
  const w = mk(), t = w.t, s0 = w.st(w.DURA), led0 = w.ledger().length;
  let r = w.iss([{ material_id: w.DURA, quantity: s0 + 1 }]); assert.match(err(r).details[0].message, /Only .* available in Store/);
  r = w.iss([{ material_id: w.DURA, quantity: s0 - 10 }, { material_id: w.DURA, quantity: 11 }]); assert.match(err(r).details[0].message, /after the earlier rows/); assert.equal(err(r).details[0].path, 'lines[1].quantity');
  assert.equal(w.ledger().length, led0, 'nothing posted'); assert.equal(w.st(w.DURA), s0);
  // damaged return sits in Quarantine: not issuable
  t.ok('rm.in.create', { request_id: rid(), header: { inward_type: 'Department Return', inward_date: day(), department: 'Resin', return_reason: 'Damaged Material' }, lines: [{ material_id: w.DURA, quantity: 50 }] }, w.stores);
  assert.equal(w.st(w.DURA), s0); r = w.iss([{ material_id: w.DURA, quantity: s0 + 1 }]); assert.ok(err(r), 'quarantined 50 KG is not usable');
  r = w.iss([{ material_id: w.DURA, quantity: s0 - 10 }, { material_id: w.DURA, quantity: 10 }]); assert.ok(r.ok, JSON.stringify(r)); assert.equal(w.st(w.DURA), 0, 'exactly everything usable can be issued'); assert.ok(w.st(w.DURA) >= 0);
  assert.ok(err(w.iss([{ material_id: w.DURA, quantity: 1 }])), 'and then nothing is left');
});

test('I5 duplicate submission (same request id) posts once; sequential numbers', () => {
  const w = mk(), t = w.t, s0 = w.st(w.HARD), id = rid(), body = { request_id: id, header: { issue_date: day(), department: 'Resin' }, lines: [{ material_id: w.HARD, quantity: 3 }] };
  const a = t.ok('rm.is.create', body, w.stores), b = t.ok('rm.is.create', body, w.stores); assert.equal(a.issue_number, b.issue_number); assert.equal(b.replayed, true); assert.equal(w.st(w.HARD), s0 - 3);
  const c = w.iss([{ material_id: w.HARD, quantity: 1 }]); assert.match(c.data.issue_number, /-0002$/);
});

test('I6 register lists new and legacy issues; legacy marked; legacy tables untouched', () => {
  const w = mk(), t = w.t, before = JSON.stringify([t.env.ss.getSheetByName('RM_Issues').grid, t.env.ss.getSheetByName('RM_Issue_Lines').grid]);
  w.iss([{ material_id: w.HARD, quantity: 1 }]);
  const l = t.ok('rm.is.list', {}, w.admin).issues; assert.equal(l.filter((x) => x.legacy).length, 1); assert.equal(l.filter((x) => !x.legacy).length, 1);
  assert.equal(JSON.stringify([t.env.ss.getSheetByName('RM_Issues').grid, t.env.ss.getSheetByName('RM_Issue_Lines').grid]), before);
});

test('I7 permissions: viewer cannot create; stores cannot reverse or back-date; super admin can', () => {
  const w = mk(), t = w.t;
  assert.equal(err(w.iss([{ material_id: w.HARD, quantity: 1 }], {}, w.view)).code, 'FORBIDDEN');
  assert.equal(err(t.call('rm.is.reverse', { issue_number: 'RM-ISS-2026-0001', reason: 'a b c' }, w.stores)).code, 'FORBIDDEN');
  assert.match(err(w.iss([{ material_id: w.HARD, quantity: 1 }], { issue_date: day(-30) })).details[0].message, /Authorized Corrections/);
  assert.ok(w.iss([{ material_id: w.HARD, quantity: 1 }], { issue_date: day(-30) }, w.admin).ok);
  assert.ok(t.ok('rm.is.list', {}, w.view)); assert.ok(t.ok('rm.is.meta', {}, w.view));
});

test('I8 inactive material is neither offered nor issuable', () => {
  const w = mk(), t = w.t;
  t.ok('rm.mat.status', { ids: [w.HARD], status: 'Inactive', reason: 'test', confirm: true }, w.admin);
  assert.match(err(w.iss([{ material_id: w.HARD, quantity: 1 }])).details[0].message, /not active/);
  assert.ok(!t.ok('rm.is.meta', {}, w.admin).materials.some((m) => m.rm_id === w.HARD));
});

test('I9 reversal restores Store and floor exactly; refused once the department no longer holds it; reason needed; second reversal refused', () => {
  const w = mk(), t = w.t, s0 = w.st(w.GLUE), f0 = w.fl('Maintenance', w.GLUE);
  const a = w.iss([{ material_id: w.GLUE, quantity: 12 }], { department: 'Maintenance' }).data.issue_number;
  assert.equal(err(t.call('rm.is.reverse', { issue_number: a, reason: '' }, w.admin)).code, 'VALIDATION');
  t.ok('rm.is.reverse', { issue_number: a, reason: 'Issued to wrong department' }, w.admin);
  assert.equal(w.st(w.GLUE), s0); assert.equal(w.fl('Maintenance', w.GLUE), f0);
  const g = t.ok('rm.is.get', { issue_number: a }, w.admin); assert.equal(g.issue.status, 'Reversed'); assert.ok(g.ledger.some((x) => /^LED-/.test(x.reversal_ref)));
  assert.match(err(t.call('rm.is.reverse', { issue_number: a, reason: 'twice please' }, w.admin)).message, /already reversed/);
  const b = w.iss([{ material_id: w.GLUE, quantity: 20 }], { department: 'Cutting' }).data.issue_number;
  t.ok('rm.in.create', { request_id: rid(), header: { inward_type: 'Department Return', inward_date: day(), department: 'Cutting', return_reason: 'Unused Material' }, lines: [{ material_id: w.GLUE, quantity: 15 }] }, w.stores);
  const r = t.call('rm.is.reverse', { issue_number: b, reason: 'Mistake in quantity' }, w.admin);
  assert.equal(err(r).code, 'VALIDATION'); assert.match(err(r).message, /no longer holds/); assert.equal(t.ok('rm.is.get', { issue_number: b }, w.admin).issue.status, 'Posted');
});

test('I10 audit records email, materials, quantities, source and destination; ledger exists; nothing else changed', () => {
  const w = mk(), t = w.t;
  const sales0 = JSON.stringify(['Customers', 'Sales_Orders'].map((n) => t.env.ss.getSheetByName(n).grid));
  const a = w.iss([{ material_id: w.DURA, quantity: 5 }], { issue_purpose: 'Sample Production', reference_number: 'SMP-1' }).data.issue_number;
  t.ok('rm.is.reverse', { issue_number: a, reason: 'Typed wrong quantity' }, w.admin);
  const g = t.ok('rm.is.get', { issue_number: a }, w.admin), c = g.audit.find((x) => x.action === 'ISSUE_POST');
  assert.ok(g.audit.some((x) => x.action === 'ISSUE_REVERSE')); assert.match(c.new_value, /Store → Resin/); assert.match(c.new_value, /Sample Production/); assert.match(c.new_value, /@/); assert.match(c.new_value, /5 KG/);
  assert.equal(JSON.stringify(['Customers', 'Sales_Orders'].map((n) => t.env.ss.getSheetByName(n).grid)), sales0);
  assert.ok(t.env.ss.getSheetByName('RM_Issue_Header').grid.length === 2 && t.env.ss.getSheetByName('RM_Issue_Items').grid.length === 2);
});

test('I11 meta: active materials with code, spec, unit and USABLE store availability; departments; purposes', () => {
  const w = mk(), t = w.t, m = t.ok('rm.is.meta', {}, w.stores);
  assert.deepEqual(m.purposes, ['Regular Production', 'Sample Production', 'Replacement', 'Maintenance', 'Other']);
  ['Resin', 'Cutting', 'Packing', 'Maintenance'].forEach((d) => assert.ok(m.departments.indexOf(d) >= 0));
  const d = m.materials.find((x) => x.rm_id === w.DURA); assert.match(d.code, /^RM-RES-/); assert.equal(d.unit, 'KG'); assert.equal(d.available, w.st(w.DURA));
});

test('I12 an issue never changes company stock (consumption happens only through verified Resin Production entries)', () => {
  const w = mk(), t = w.t, c0 = w.co(w.DURA);
  w.iss([{ material_id: w.DURA, quantity: 100 }]); assert.equal(w.co(w.DURA), c0);
});
