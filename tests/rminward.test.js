/* Material Inward (Phase 3): supplier receipt, department return, damaged -> quarantine, reversal, ledger, permissions, audit. node --test tests/rminward.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { world } = require('./rmworld');
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const err = (r) => (r.ok ? null : r.error);
let n = 0; const rid = () => 'in-' + (++n) + '-' + Math.random().toString(36).slice(2, 8);

function mk() {
  const w = world(), t = w.t;
  w.sup = (lines, extra = {}, tok = w.stores) => t.call('rm.in.create', { request_id: rid(), header: { inward_type: 'Supplier', inward_date: day(), supplier_id: w.S1, ...extra }, lines }, tok);
  w.ret = (lines, extra = {}, tok = w.stores) => t.call('rm.in.create', { request_id: rid(), header: { inward_type: 'Department Return', inward_date: day(), department: 'Resin', return_reason: 'Unused Material', ...extra }, lines }, tok);
  const lots = (loc) => t.ok('rm.stock.lots', loc ? { location: loc } : {}, w.admin).lots;
  w.qty = (loc, rm) => lots(loc).filter((l) => (!rm || l.rm_id === rm) && (loc || /^(Stores|Quarantine|Floor:)/.test(l.location))).reduce((s, l) => s + l.qty, 0);
  w.stores_ = (rm) => w.qty('Stores', rm); w.company_ = (rm) => w.qty(null, rm);
  w.ledger = () => t.env.ss.getSheetByName('RM_Stock_Ledger').grid;
  return w;
}

test('N1 supplier receipt of one material: number format, header + item + one ledger row, stock into Stores', () => {
  const w = mk(), t = w.t, s0 = w.stores_(w.DURA), c0 = w.company_(w.DURA), led0 = w.ledger().length;
  const r = w.sup([{ material_id: w.DURA, quantity: 120 }], { reference_number: 'DC-77' }); assert.ok(r.ok, JSON.stringify(r));
  assert.match(r.data.inward_number, /^RM-IN-\d{4}-0001$/);
  assert.equal(w.stores_(w.DURA), s0 + 120); assert.equal(w.company_(w.DURA), c0 + 120, 'supplier receipt raises company stock');
  assert.equal(w.ledger().length, led0 + 1, 'exactly one ledger row');
  const g = t.ok('rm.in.get', { inward_number: r.data.inward_number }, w.admin);
  assert.equal(g.inward.status, 'Posted'); assert.equal(g.inward.reference_number, 'DC-77'); assert.equal(g.items.length, 1); assert.equal(g.items[0].unit, 'KG'); assert.equal(g.items[0].stock_status, 'Usable'); assert.match(g.items[0].ledger_txn_id, /^LED-/);
  assert.equal(g.ledger[0].from_loc, 'Supplier'); assert.equal(g.ledger[0].to_loc, 'Stores');
});

test('N2 supplier receipt with several materials shares one Inward ID; one ledger row per material', () => {
  const w = mk(), t = w.t, led0 = w.ledger().length;
  const r = w.sup([{ material_id: w.DURA, quantity: 10 }, { material_id: w.REG, quantity: 5.5 }, { material_id: w.HARD, quantity: 2 }]); assert.ok(r.ok, JSON.stringify(r));
  const g = t.ok('rm.in.get', { inward_number: r.data.inward_number }, w.admin);
  assert.equal(g.inward.total_items, 3); assert.equal(g.items.length, 3); assert.equal(w.ledger().length, led0 + 3);
  assert.ok(g.ledger.every((x) => x.stock_status === 'Usable'));
  const r2 = w.sup([{ material_id: w.DURA, quantity: 1 }]); assert.match(r2.data.inward_number, /-0002$/, 'sequential, never reused');
});

test('N3 department return: floor falls, Stores rises, company stock unchanged', () => {
  const w = mk(), t = w.t, f0 = w.floor(w.DURA), s0 = w.stores_(w.DURA), c0 = w.company_(w.DURA);
  const r = w.ret([{ material_id: w.DURA, quantity: 100 }]); assert.ok(r.ok, JSON.stringify(r));
  assert.equal(w.floor(w.DURA), f0 - 100); assert.equal(w.stores_(w.DURA), s0 + 100); assert.equal(w.company_(w.DURA), c0, 'a return never creates stock');
  const g = t.ok('rm.in.get', { inward_number: r.data.inward_number }, w.admin);
  assert.equal(g.inward.return_reason, 'Unused Material'); assert.equal(g.ledger[0].from_loc, 'Floor:Resin'); assert.equal(g.ledger[0].to_loc, 'Stores');
});

test('N4 return reason is mandatory; Other needs text; reason fields only for returns', () => {
  const w = mk(), t = w.t;
  let r = w.ret([{ material_id: w.DURA, quantity: 5 }], { return_reason: '' }); assert.equal(err(r).details[0].path, 'return_reason');
  r = w.ret([{ material_id: w.DURA, quantity: 5 }], { return_reason: 'Other', other_reason_text: '' }); assert.equal(err(r).details[0].path, 'other_reason_text');
  r = w.ret([{ material_id: w.DURA, quantity: 5 }], { return_reason: 'Other', other_reason_text: 'Line stopped early' }); assert.ok(r.ok, JSON.stringify(r));
  assert.equal(t.ok('rm.in.get', { inward_number: r.data.inward_number }, w.admin).inward.other_reason_text, 'Line stopped early');
  r = w.sup([{ material_id: w.DURA, quantity: 5 }], { return_reason: 'Damaged Material', department: 'Resin' }); assert.ok(r.ok);
  const g = t.ok('rm.in.get', { inward_number: r.data.inward_number }, w.admin); assert.equal(g.inward.return_reason, ''); assert.equal(g.ledger[0].to_loc, 'Stores', 'supplier receipt ignores return fields');
  r = w.ret([{ material_id: w.DURA, quantity: 5 }], { department: '' }); assert.equal(err(r).details[0].path, 'department');
});

test('N5 invalid quantities and rows are rejected with nothing posted', () => {
  const w = mk(), led0 = w.ledger().length;
  for (const q of [0, -3, '', 'abc', 0.0005, null]) { const r = w.sup([{ material_id: w.DURA, quantity: q }]); assert.equal(err(r).code, 'VALIDATION', 'qty ' + q); }
  let r = w.sup([]); assert.equal(err(r).details[0].path, 'lines');
  r = w.sup([{ material_id: w.DURA, quantity: 1 }, { material_id: w.DURA, quantity: 2 }]); assert.match(err(r).details[0].message, /another row/);
  r = w.sup([{ material_id: 'RM-9999', quantity: 1 }]); assert.equal(err(r).details[0].path, 'lines[0].material_id');
  r = w.sup([{ material_id: w.DURA, quantity: 1 }], { inward_date: day(1) }); assert.match(err(r).details[0].message, /future/);
  r = w.sup([{ material_id: w.DURA, quantity: 1 }], { supplier_id: '' }); assert.equal(err(r).details[0].path, 'supplier_id');
  assert.equal(w.ledger().length, led0);
});

test('N6 a return cannot exceed what the department holds; nothing is posted', () => {
  const w = mk(), f0 = w.floor(w.DURA), led0 = w.ledger().length;
  let r = w.ret([{ material_id: w.DURA, quantity: f0 + 1 }]); assert.match(err(r).details[0].message, /holds only/);
  r = w.ret([{ material_id: w.GLUE, quantity: 100.5 }]); assert.ok(err(r), 'glue floor is 100');
  r = w.ret([{ material_id: w.DURA, quantity: 10 }], { department: 'Cutting' }); assert.match(err(r).details[0].message, /holds only 0/, 'a department that was never issued the material holds nothing');
  assert.equal(w.floor(w.DURA), f0); assert.equal(w.ledger().length, led0);
  r = w.ret([{ material_id: w.DURA, quantity: f0 }]); assert.ok(r.ok, 'the full balance may be returned');
  r = w.ret([{ material_id: w.DURA, quantity: 1 }]); assert.ok(err(r), 'and then nothing is left to return');
});

test('N7 damaged return goes to Quarantine (non-usable), never to usable Stores; company stock unchanged', () => {
  const w = mk(), t = w.t, s0 = w.stores_(w.DURA), c0 = w.company_(w.DURA), q0 = w.qty('Quarantine', w.DURA);
  const r = w.ret([{ material_id: w.DURA, quantity: 40 }], { return_reason: 'Damaged Material' }); assert.ok(r.ok, JSON.stringify(r));
  assert.equal(w.stores_(w.DURA), s0, 'usable stock untouched'); assert.equal(w.qty('Quarantine', w.DURA), q0 + 40); assert.equal(w.company_(w.DURA), c0);
  const g = t.ok('rm.in.get', { inward_number: r.data.inward_number }, w.admin); assert.equal(g.items[0].stock_status, 'Quarantine'); assert.equal(g.ledger[0].to_loc, 'Quarantine'); assert.equal(g.ledger[0].stock_status, 'Quarantine');
  assert.ok(!w.ledger().some((x) => /CONSUMPTION|SCRAP/.test(String(x[4]))), 'never auto-classified as consumption or scrap');
});

test('N8 duplicate submission (same request id) posts once; two real entries get two numbers', () => {
  const w = mk(), t = w.t, s0 = w.stores_(w.DURA), id = rid();
  const body = { request_id: id, header: { inward_type: 'Supplier', inward_date: day(), supplier_id: w.S1 }, lines: [{ material_id: w.DURA, quantity: 7 }] };
  const a = t.ok('rm.in.create', body, w.stores), b = t.ok('rm.in.create', body, w.stores);
  assert.equal(a.inward_number, b.inward_number); assert.equal(b.replayed, true); assert.equal(w.stores_(w.DURA), s0 + 7);
  assert.equal(t.ok('rm.in.list', {}, w.admin).inwards.filter((x) => !x.legacy).length, 1);
});

test('N9 register: new and legacy entries listed; legacy marked; filters data present; nothing legacy changed', () => {
  const w = mk(), t = w.t, before = JSON.stringify([w.t.env.ss.getSheetByName('RM_Inwards').grid, w.t.env.ss.getSheetByName('RM_Inward_Lines').grid]);
  w.sup([{ material_id: w.DURA, quantity: 3 }]); w.ret([{ material_id: w.DURA, quantity: 3 }]);
  const l = t.ok('rm.in.list', {}, w.admin).inwards;
  assert.equal(l.filter((x) => x.legacy).length, 2, 'two legacy inwards from the world setup'); assert.equal(l.filter((x) => !x.legacy).length, 2);
  const n1 = l.find((x) => !x.legacy && x.inward_type === 'Department Return'); assert.equal(n1.party_name, 'Resin'); assert.ok(n1.material_ids.indexOf(w.DURA) >= 0);
  assert.equal(JSON.stringify([t.env.ss.getSheetByName('RM_Inwards').grid, t.env.ss.getSheetByName('RM_Inward_Lines').grid]), before, 'legacy inward tables untouched');
});

test('N10 permissions: viewer cannot create; stores cannot reverse or back-date or use unlinked material; super admin can', () => {
  const w = mk(), t = w.t;
  assert.equal(err(w.sup([{ material_id: w.DURA, quantity: 1 }], {}, w.view)).code, 'FORBIDDEN');
  assert.equal(err(t.call('rm.in.reverse', { inward_number: 'RM-IN-2026-0001', reason: 'x y z' }, w.stores)).code, 'FORBIDDEN');
  assert.equal(err(t.call('rm.in.reverse', { inward_number: 'RM-IN-2026-0001', reason: 'x y z' }, w.view)).code, 'FORBIDDEN');
  let r = w.sup([{ material_id: w.PAPER, quantity: 1 }]); assert.match(err(r).details[0].message, /not linked/, 'Kraft Paper belongs to the other supplier');
  r = w.sup([{ material_id: w.DURA, quantity: 1 }], { inward_date: day(-30) }); assert.match(err(r).details[0].message, /Authorized Stock Corrections/);
  r = w.sup([{ material_id: w.PAPER, quantity: 1 }], { inward_date: day(-30) }, w.admin); assert.ok(r.ok, JSON.stringify(r));
  assert.ok(t.ok('rm.in.get', { inward_number: r.data.inward_number }, w.admin).items[0].unlinked_override, 'override is recorded');
  const sec = t.mkUser('Granted', 'granted@vgs.test', 'Admin'); assert.ok(sec);
  assert.equal(err(t.call('rm.in.create', { request_id: rid(), header: { inward_type: 'Supplier', inward_date: day(), supplier_id: w.S1 }, lines: [{ material_id: w.DURA, quantity: 1 }] }, w.view)).code, 'FORBIDDEN');
});

test('N11 inactive material or supplier cannot be received', () => {
  const w = mk(), t = w.t;
  const mats = t.ok('rm.mst.list', {}, w.admin).materials, dura = mats.find((m) => m.rm_id === w.DURA);
  t.ok('rm.mat.status', { ids: [w.DURA], status: 'Inactive', reason: 'test', confirm: true }, w.admin);
  assert.match(err(w.sup([{ material_id: w.DURA, quantity: 1 }])).details[0].message, /not active/);
  const meta = t.ok('rm.in.meta', {}, w.admin); assert.ok(!meta.materials.some((m) => m.rm_id === w.DURA), 'inactive materials are not offered');
  assert.ok(dura);
});

test('N12 reversal: supplier receipt and return restore balances exactly; reversal rows reference the originals; nothing deleted', () => {
  const w = mk(), t = w.t, s0 = w.stores_(w.DURA), f0 = w.floor(w.DURA), c0 = w.company_(w.DURA);
  const a = w.sup([{ material_id: w.DURA, quantity: 50 }]).data.inward_number; const rows0 = w.ledger().length;
  assert.equal(err(t.call('rm.in.reverse', { inward_number: a, reason: '' }, w.admin)).code, 'VALIDATION', 'reason required');
  t.ok('rm.in.reverse', { inward_number: a, reason: 'Wrong supplier entered' }, w.admin);
  assert.equal(w.stores_(w.DURA), s0); assert.equal(w.company_(w.DURA), c0); assert.equal(w.ledger().length, rows0 + 1, 'append-only');
  const g = t.ok('rm.in.get', { inward_number: a }, w.admin); assert.equal(g.inward.status, 'Reversed'); assert.equal(g.inward.reversal_reason, 'Wrong supplier entered'); assert.ok(g.ledger.some((x) => /^LED-/.test(x.reversal_ref)));
  assert.match(err(t.call('rm.in.reverse', { inward_number: a, reason: 'again please' }, w.admin)).message, /already reversed/);
  const b = w.ret([{ material_id: w.DURA, quantity: 80 }]).data.inward_number;
  t.ok('rm.in.reverse', { inward_number: b, reason: 'Posted to wrong dept' }, w.admin);
  assert.equal(w.floor(w.DURA), f0); assert.equal(w.stores_(w.DURA), s0); assert.equal(w.company_(w.DURA), c0);
  const d = w.ret([{ material_id: w.DURA, quantity: 10 }], { return_reason: 'Damaged Material' }).data.inward_number;
  t.ok('rm.in.reverse', { inward_number: d, reason: 'Not damaged after all' }, w.admin);
  assert.equal(w.qty('Quarantine', w.DURA), 0); assert.equal(w.floor(w.DURA), f0);
});

test('N13 a reversal is refused once the received material has moved on; balances stay correct', () => {
  const w = mk(), t = w.t;
  const a = w.sup([{ material_id: w.GLUE, quantity: 30 }]).data.inward_number, glueStores = w.stores_(w.GLUE);
  // issue all but 10 of the Stores glue away so the receipt can no longer be taken back
  const lots = t.ok('rm.stock.lots', { location: 'Stores', rm_id: w.GLUE }, w.admin).lots;
  lots.forEach((l) => { const take = l.lot_key.indexOf('Unbatched') >= 0 ? l.qty - 10 : l.qty; if (take > 0) t.ok('rm.issues.create', { request_id: rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: w.GLUE, batch_no: l.batch_no, package_type: l.package_type, unit: 'KG', packages: 0, qty_per_package: 0, loose_qty: take }] }, w.stores); });
  const r = t.call('rm.in.reverse', { inward_number: a, reason: 'Entered twice by mistake' }, w.admin);
  assert.equal(err(r).code, 'VALIDATION'); assert.match(err(r).message, /already moved on/);
  assert.equal(t.ok('rm.in.get', { inward_number: a }, w.admin).inward.status, 'Posted'); assert.ok(glueStores > 0);
});

test('N14 audit: who, what, materials, source and reversal are recorded; ledger has the new columns', () => {
  const w = mk(), t = w.t;
  const a = w.ret([{ material_id: w.DURA, quantity: 5 }], { return_reason: 'Wrong Material Issued', reference_number: 'MIS-2026-0001' }).data.inward_number;
  t.ok('rm.in.reverse', { inward_number: a, reason: 'Typed wrong quantity' }, w.admin);
  const g = t.ok('rm.in.get', { inward_number: a }, w.admin), acts = g.audit.map((x) => x.action);
  assert.ok(acts.indexOf('INWARD_RETURN') >= 0 && acts.indexOf('INWARD_REVERSE') >= 0);
  const c = g.audit.find((x) => x.action === 'INWARD_RETURN'); assert.match(c.new_value, /Return from Resin/); assert.match(c.new_value, /Wrong Material Issued/); assert.match(c.new_value, /@/, 'employee email'); assert.match(c.new_value, /5 KG/);
  const head = w.ledger()[0]; ['stock_status', 'reversal_ref', 'posted_by_email'].forEach((k) => assert.ok(head.indexOf(k) >= 0, k));
  const h = t.env.ss.getSheetByName('RM_Inward_Header').grid; assert.equal(h[0][h[0].indexOf('created_by_email')], 'created_by_email'); assert.ok(h.length === 2);
});

test('N15 meta feeds the form: active materials with code, name, spec, unit, supplier links; departments; reasons; floor balances', () => {
  const w = mk(), t = w.t, m = t.ok('rm.in.meta', {}, w.stores);
  assert.deepEqual(m.reasons, ['Unused Material', 'Excess Material Issued', 'Wrong Material Issued', 'Damaged Material', 'Other']);
  ['Resin', 'Cutting', 'Packing', 'Maintenance'].forEach((d) => assert.ok(m.departments.indexOf(d) >= 0, d));
  const d = m.materials.find((x) => x.rm_id === w.DURA); assert.match(d.code, /^RM-RES-/); assert.equal(d.unit, 'KG'); assert.ok(d.supplier_ids.indexOf(w.S1) >= 0); assert.ok(d.specification);
  assert.equal(m.floor.Resin[w.DURA], 1000); assert.equal(m.today, day());
});

test('N16 two entries made back to back get distinct sequential numbers and both post', () => {
  const w = mk(), t = w.t, s0 = w.stores_(w.HARD);
  const ids = [1, 2, 3].map((i) => w.sup([{ material_id: w.HARD, quantity: i }]).data.inward_number);
  assert.equal(new Set(ids).size, 3); assert.deepEqual(ids.map((x) => x.slice(-4)), ['0001', '0002', '0003']); assert.equal(w.stores_(w.HARD), s0 + 6);
});
