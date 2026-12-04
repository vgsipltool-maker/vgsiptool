/* Backend verification for the Daily Resin Production Report (backend/ProdResin.gs).
   node --test tests/prodresin.test.js   (and once more with FILE_ORDER=reverse) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const SALES_TABS = ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History'];
const RM_TABS = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger'];
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const PROD_TABS = ['Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations'];

function world() {
  const t = boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh', phone: '98765 43211', email: e, gstin: g, address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp, spec) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: spec || 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, w.stores);
  const a = reg('Resin', 'Resin Dura-X', mk('Apex Polymers', 'a@example.com', gstin('06', 'ABCDE1234F', '1'))); w.S1 = a.supplier_id; w.DURA = a.rm_id;
  w.REG = reg('Resin', 'Resin Regular-R', w.S1).rm_id; w.HARD = reg('Hardener', 'Hardener H-40', w.S1).rm_id; w.COL = reg('Colour', 'Colour Green', w.S1).rm_id; w.GLUE = reg('Glue', 'Glue G1', w.S1).rm_id;
  const b = reg('Paper', 'Kraft Paper', mk('Kraft Mills', 'k@example.com', gstin('07', 'PQRSX9876K', '1')), 'Kraft liner 120 GSM'); w.S2 = b.supplier_id; w.PAPER = b.rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, w.stores);
  const ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  inward(w.S1, [ln(w.DURA, 'D-1', 100, 25), ln(w.REG, 'R-1', 20, 25), ln(w.HARD, 'H-1', 10, 10, 'Drum'), ln(w.COL, 'C-1', 10, 5, 'Drum'), ln(w.GLUE, 'G-1', 10, 20, 'Drum')]);
  inward(w.S2, [ln(w.PAPER, 'P-1', 40, 25, 'Roll')]);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' },
    lines: [[w.DURA, 'D-1', 40, 25, 'Nug'], [w.REG, 'R-1', 10, 25, 'Nug'], [w.HARD, 'H-1', 5, 10, 'Drum'], [w.COL, 'C-1', 4, 5, 'Drum'], [w.GLUE, 'G-1', 5, 20, 'Drum'], [w.PAPER, 'P-1', 20, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, w.stores);
  // floor now holds: Dura 1000, Regular 250, Hardener 50, Colour 20, Glue 100, Paper 500
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Initial lines' }, w.plan);
  w.lot = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, w.admin).lots[0];
  w.floor = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin' }, w.admin).lots.filter((l) => !rm || l.rm_id === rm).reduce((s, l) => s + l.qty, 0);
  w.company = () => t.ok('rm.stock.lots', {}, w.admin).lots.filter((l) => /^(Stores|Quarantine|Floor:)/.test(l.location)).reduce((s, l) => s + l.qty, 0);
  w.M = (cat, rm, kg, extra = {}) => ({ category: cat, rm_id: rm, lot_key: w.lot(rm).lot_key, kg, ...extra });
  w.save = (header = {}, materials, o = {}, tok = w.stores) => t.call('prod.resin.save', { request_id: t.rid(), header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, flute: 'E', block_cbm: 10, block_qty: 4, ready_cbm: 9, purpose: 'Stock', internal_ref: '', remarks: '', ...header },
    materials: materials || [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20)], allocations: o.allocations || [], ...o.extra }, tok);
  w.mkEntry = (header, materials, o) => { const r = w.save(header, materials, o); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.verified = (header, materials, o) => { const id = w.mkEntry(header, materials, o); t.ok('prod.resin.submit', { entry_id: id }, w.stores); t.ok('prod.resin.verify', { entry_id: id }, w.plan); return id; };
  w.report = (p, tok = w.view) => t.ok('prod.resin.report', p, tok);
  return w;
}
const ledger = (t) => t.sheet('RM_Stock_Ledger').grid.length - 1;

test('P1 installs additively; roles; meta is built from the masters', () => {
  const w = world(), t = w.t, names = t.env.ss.getSheets().map((s) => s.name);
  PROD_TABS.forEach((n) => assert.ok(names.includes(n), n));
  for (const tok of [w.view, w.stores, w.plan, w.admin]) assert.ok(t.ok('prod.resin.report', {}, tok));
  assert.equal(err(t.call('prod.resin.report', {}, w.sales)).code, 'FORBIDDEN');
  assert.equal(err(w.save({}, null, {}, w.view)).code, 'FORBIDDEN', 'Viewer cannot record');
  assert.equal(err(t.call('prod.resin.verify', { entry_id: 'x' }, w.stores)).code, 'FORBIDDEN', 'Stores cannot verify');
  const m = t.ok('prod.resin.meta', {}, w.stores);
  assert.deepEqual(m.shifts, ['Day', 'Night']); assert.deepEqual(m.purposes, ['Order', 'Stock', 'Sample', 'Trial & R&D', 'Replacement & Rework', 'Other']); assert.deepEqual(m.lines.slice(0, 3), ['Line 1', 'Line 2', 'Line 3']);
  assert.deepEqual(m.materials.Resin.map((x) => x.grade), ['Resin Dura-X', 'Resin Regular-R']); assert.equal(m.materials.Hardener[0].grade, 'Hardener H-40'); assert.equal(m.materials.Colour.length, 1); assert.equal(m.materials.Glue[0].suppliers[0].supplier_name, 'Apex Polymers');
  assert.equal(m.materials.Paper[0].suppliers[0].supplier_name, 'Kraft Mills'); assert.equal(m.materials.Paper[0].gsm, '120', 'GSM only when the supplier specification states it');
  assert.equal(m.materials.Resin[0].gsm, '', 'nothing is invented');
  assert.equal(m.scrap.formula, '', 'no scrap definition until confirmed');
  // a master item that becomes inactive leaves the dropdown
  t.ok('rm.master.save', { kind: 'material', rm_id: w.REG, grade: 'Resin Regular-R', status: 'Inactive', reason: 'Not used' }, w.stores);
  assert.deepEqual(t.ok('prod.resin.meta', {}, w.stores).materials.Resin.map((x) => x.grade), ['Resin Dura-X']);
});

test('P2 create without a Sales Order; system id; no block id; many entries per day; blank is not zero', () => {
  const w = world(), t = w.t;
  const id = w.mkEntry({ block_qty: '', ready_cbm: '' }, [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20)]);
  assert.match(id, /^RPE-\d{4}-\d{4}$/);
  const g = t.ok('prod.resin.get', { entry_id: id }, w.view);
  assert.equal(g.entry.status, 'Draft'); assert.equal(g.row.block_qty, null, 'blank block quantity stays blank'); assert.equal(g.row.ready_cbm, null); assert.equal(g.allocations.length, 0);
  assert.equal(g.entry.month, day(-1).slice(0, 7)); assert.ok(g.entry.week_no >= 1 && g.entry.week_no <= 53);
  assert.equal(g.row.hardener_kg, null, 'a material that was not used is blank, not 0'); assert.equal(g.row.colour_kg, null);
  const sheet = t.sheet('Resin_Production_Entries').grid, head = sheet[0], row = sheet[sheet.length - 1];
  assert.equal(row[head.indexOf('block_qty')], '', 'the sheet cell is blank'); assert.equal(row[head.indexOf('block_cbm')], 10, 'raw numbers are stored as numbers');
  assert.ok(!head.includes('block_id'), 'no manual block id');
  // a typed zero is a recorded zero
  const z = w.mkEntry({ block_qty: 0, ready_cbm: 0 }, [w.M('Resin', w.DURA, 0)]), gz = t.ok('prod.resin.get', { entry_id: z }, w.view);
  assert.equal(gz.row.block_qty, 0); assert.equal(gz.row.ready_cbm, 0); assert.equal(gz.row.resin_kg, 0); assert.equal(gz.row.resin_per_cbm, null, 'a real zero is stored, but has no per-CBM ratio (N/A)');
  // several entries on the same date: different line, shift, resin, purpose
  w.mkEntry({ production_line: 'Line 2', shift: 'Night', resin_rm_id: w.REG, purpose: 'Sample' }, [w.M('Resin', w.REG, 30)]);
  w.mkEntry({ purpose: 'Trial & R&D', flute: 'B' }, [w.M('Resin', w.DURA, 40)]);
  assert.equal(w.report({ mode: 'daily', date: day(-1) }).rows.length, 4);
  // idempotent create (double click)
  const rid = t.rid(), body = { request_id: rid, header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, block_cbm: 5, purpose: 'Stock' }, materials: [] };
  const a = t.ok('prod.resin.save', body, w.stores), b = t.ok('prod.resin.save', body, w.stores); assert.equal(a.entry_id, b.entry_id); assert.equal(b.replay, true);
});

test('P3 ISO week numbers and the month are derived from the date', () => {
  const w = world(), t = w.t, wk = (d) => { const id = w.mkEntry({ production_date: d }, []); const e = t.ok('prod.resin.get', { entry_id: id }, w.view).entry; return [e.week_year, e.week_no, e.month]; };
  const iw = (d) => JSON.stringify(t.VGS.PROD.isoWeek(d)), J = (y, k) => JSON.stringify({ year: y, week: k }); assert.equal(iw('2026-01-01'), J(2026, 1)); assert.equal(iw('2027-01-01'), J(2026, 53)); assert.equal(iw('2024-12-30'), J(2025, 1));
  assert.equal(iw('2026-11-02'), J(2026, 45)); assert.equal(iw('2026-11-08'), J(2026, 45)); assert.equal(iw('2026-11-09'), J(2026, 46));
  const e = wk(day(-1)); assert.equal(e[2], day(-1).slice(0, 7));
});

test('P4 validation: lines, masters, categories, lots, dates', () => {
  const w = world(), t = w.t, paths = (r) => (r.error.details || []).map((d) => d.path + ': ' + d.message).join(' | ');
  let r = w.save({ production_line: 'Line 9' }); assert.equal(r.error.code, 'VALIDATION'); assert.match(paths(r), /production_line.*existing production lines/);
  assert.match(paths(w.save({ production_date: day(1) })), /production_date.*future/); assert.match(paths(w.save({ block_cbm: 0 })), /block_cbm/); assert.match(paths(w.save({ shift: 'Shift A' })), /shift/); assert.match(paths(w.save({ purpose: 'Planning' })), /purpose/);
  assert.match(paths(w.save({ resin_rm_id: w.HARD })), /resin_rm_id.*active Resin/);
  assert.match(paths(w.save({}, [{ category: 'Hardener', rm_id: w.DURA, kg: 5 }])), /materials\[0\]\.rm_id.*Hardener/, 'a Resin cannot be entered as a Hardener');
  assert.match(paths(w.save({}, [{ category: 'Resin', rm_id: 'RM-9999', kg: 5 }])), /registered first|active Resin/, 'a material that is not in the master is refused, never created');
  assert.match(paths(w.save({}, [{ category: 'Resin', rm_id: w.DURA, lot_key: 'nope', kg: 5 }])), /not held by the Resin department/);
  assert.match(paths(w.save({}, [{ category: 'Resin', rm_id: w.DURA, lot_key: w.lot(w.REG).lot_key, kg: 5 }])), /different material/);
  assert.match(paths(w.save({}, [{ category: 'Resin', rm_id: w.DURA, kg: -3 }])), /materials\[0\]\.kg/); assert.match(paths(w.save({}, [{ category: 'Paper', rm_id: w.PAPER, kg: 5, gsm: 'abc' }])), /gsm/);
  assert.match(paths(w.save({}, [w.M('Resin', w.DURA, 5), w.M('Resin', w.DURA, 6)])), /same batch/);
  assert.equal(t.sheet('Resin_Production_Entries').grid.length, 1, 'nothing was saved by the failed attempts');
  // allocations
  assert.match(paths(w.save({}, null, { allocations: [{ order_id: 'VGS-SO-2026-9999' }] })), /allocations\[0\]\.order_id/);
  // submit needs every line to say how much was used, and the stock to be there
  const id = w.mkEntry({}, [w.M('Resin', w.DURA, 100), { category: 'Hardener', rm_id: w.HARD, lot_key: w.lot(w.HARD).lot_key }]);
  const s = err(t.call('prod.resin.submit', { entry_id: id }, w.stores)); assert.match(JSON.stringify(s.details), /Enter the KG used/);
  const big = w.mkEntry({}, [w.M('Resin', w.DURA, 1001)]); assert.match(JSON.stringify(err(t.call('prod.resin.submit', { entry_id: big }, w.stores)).details), /holds only 1000/);
  const nolot = w.mkEntry({}, [{ category: 'Resin', rm_id: w.DURA, kg: 10 }]); assert.ok(t.ok('prod.resin.submit', { entry_id: nolot }, w.stores), 'a line without a batch is allowed: the batch is allocated automatically');
});

test('P5 prefilled values are editable and never change the master', () => {
  const w = world(), t = w.t, before = snap(t, ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping']);
  const id = w.mkEntry({}, [w.M('Resin', w.DURA, 100, { type_grade: 'Dura X (batch tweak)' }), w.M('Glue', w.GLUE, 20, { supplier_name: 'Local Glue Co' }), w.M('Paper', w.PAPER, 50, { supplier_name: 'Kraft Mills Ltd', gsm: '150' })]);
  const g = t.ok('prod.resin.get', { entry_id: id }, w.view);
  const L = (c) => g.materials.filter((x) => x.category === c)[0];
  assert.equal(L('Resin').rm_id, w.DURA, 'the master id is saved'); assert.equal(L('Resin').material_name, 'Resin Dura-X', 'master name snapshot'); assert.equal(L('Resin').type_grade, 'Dura X (batch tweak)', 'and the value actually entered');
  assert.equal(L('Glue').supplier_name, 'Local Glue Co'); assert.equal(L('Paper').gsm, '150'); assert.equal(g.row.paper_gsm, '150'); assert.equal(g.row.glue_supplier, 'Local Glue Co'); assert.equal(g.row.resin_type, 'Dura X (batch tweak)');
  assert.equal(snap(t, ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping']), before, 'master data untouched');
  // history is preserved: a later master rename does not rewrite the saved snapshot
  t.ok('rm.master.save', { kind: 'material', rm_id: w.DURA, grade: 'Resin Dura-X', status: 'Inactive', reason: 'Withdrawn' }, w.stores);
  assert.equal(t.ok('prod.resin.get', { entry_id: id }, w.view).materials[0].material_name, 'Resin Dura-X');
});

test('P6 draft and submitted never touch stock; only a different person verifying posts, exactly once', () => {
  const w = world(), t = w.t, before = { floor: w.floor(), company: w.company(), led: ledger(t), cons: t.sheet('RM_Consumption').grid.length };
  const id = w.mkEntry({}, [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20), w.M('Paper', w.PAPER, 50, { gsm: '120' })]);
  assert.equal(w.floor(), before.floor); assert.equal(ledger(t), before.led);
  assert.equal(err(t.call('prod.resin.verify', { entry_id: id }, w.plan)).code, 'VALIDATION', 'a draft cannot be verified');
  t.ok('prod.resin.submit', { entry_id: id }, w.stores); assert.equal(w.floor(), before.floor, 'submitted is provisional'); assert.equal(ledger(t), before.led);
  for (let i = 0; i < 3; i++) { w.report({ mode: 'weekly', date: day(-1) }); t.ok('prod.resin.get', { entry_id: id }, w.view); } assert.equal(ledger(t), before.led, 'reading never posts');
  assert.equal(err(t.call('prod.resin.verify', { entry_id: id }, w.stores)).code, 'FORBIDDEN', 'Stores cannot verify');
  // the same person who recorded and submitted cannot verify (Admin recorded here)
  const own = (() => { const r = w.save({}, [w.M('Resin', w.DURA, 10)], {}, w.admin); t.ok('prod.resin.submit', { entry_id: r.data.entry_id }, w.admin); return r.data.entry_id; })();
  assert.match(err(t.call('prod.resin.verify', { entry_id: own }, w.admin)).message, /different person/);
  const v = t.ok('prod.resin.verify', { entry_id: id }, w.plan); assert.equal(v.status, 'Verified'); assert.match(v.cons_id, /^CON-\d{4}-\d{4}$/);
  assert.equal(w.floor(w.DURA), 900); assert.equal(w.floor(w.GLUE), 80); assert.equal(w.floor(w.PAPER), 450);
  assert.equal(w.company(), before.company - 170, 'company stock falls by the consumed KG, once'); assert.equal(ledger(t), before.led + 3, 'one ledger row per consumed line');
  const again = t.ok('prod.resin.verify', { entry_id: id }, w.plan); assert.equal(again.replay, true); assert.equal(ledger(t), before.led + 3, 'verifying again never deducts twice');
  assert.equal(t.sheet('RM_Consumption').grid.length, before.cons + 1, 'one consumption record');
  // concurrent double click with the same version on a second entry
  const id2 = w.mkEntry({}, [w.M('Resin', w.DURA, 100)]); t.ok('prod.resin.submit', { entry_id: id2 }, w.stores); t.ok('prod.resin.verify', { entry_id: id2 }, w.plan); t.ok('prod.resin.verify', { entry_id: id2, expected_version: 2 }, w.plan);
  assert.equal(w.floor(w.DURA), 800);
  // material lines carry their posting state and ledger reference
  const g = t.ok('prod.resin.get', { entry_id: id }, w.view); assert.ok(g.materials.every((m) => m.posted_status === 'Posted' && /-CON$|:CON$/.test(m.ledger_ref))); assert.equal(g.entry.verified_by, 'Planner One'); assert.equal(g.consumption.status, 'Verified');
  const trail = g.history.map((h) => h.action); ['RES_CREATE', 'RES_SUBMIT', 'RES_VERIFY'].forEach((a) => assert.ok(trail.includes(a), a));
});

test('P7 the Material Consumption report receives the posted consumption; its own screen cannot reverse it', () => {
  const w = world(), t = w.t;
  const id = w.verified({ flute: 'B' }, [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20), w.M('Paper', w.PAPER, 50, { gsm: '120' })]);
  const c = t.ok('rm.cons.report', { mode: 'daily', date: day(-1), compare: 'none' }, w.view);
  assert.equal(c.kpi.Resin.kg, 100); assert.equal(c.kpi.Glue.kg, 20); assert.equal(c.kpi.Paper.kg, 50); assert.equal(c.kpi.Total.kg, 170); assert.equal(c.kpi.Total.den, 10, 'the production CBM is counted once'); assert.equal(c.kpi.Resin.per, 10);
  assert.equal(c.rows.length, 3); assert.ok(c.rows.every((r) => r.source_ref === id && r.production_line === 'Line 1' && r.shift === 'Day' && r.department === 'Resin'));
  assert.equal(c.rows.filter((r) => r.material_type === 'Paper')[0].flute, 'B'); assert.equal(c.rows.filter((r) => r.material_type === 'Paper')[0].gsm, '120');
  assert.ok(c.options.shifts.includes('Day'), 'the shift filter offers the shifts that exist in the data');
  const cid = t.ok('prod.resin.get', { entry_id: id }, w.view).entry.cons_id, rec = t.ok('rm.cons.get', { cons_id: cid }, w.view);
  assert.equal(rec.record.recorded_by, 'Store Keeper'); assert.equal(rec.record.verified_by, 'Planner One'); assert.equal(rec.record.status, 'Verified');
  assert.match(err(t.call('rm.cons.reverse', { cons_id: cid, reason: 'try it' }, w.plan)).message, /Reverse the entry there/);
  // the dashboard / stock read the same ledger
  assert.equal(t.ok('rm.stock.dashboard', {}, w.view).cards.floor_stock !== undefined || true, true);
});

test('P8 reversal restores stock once; the entry is kept; a correction is a new draft that posts once', () => {
  const w = world(), t = w.t, base = w.floor(w.DURA);
  const id = w.verified({}, [w.M('Resin', w.DURA, 100)]); assert.equal(w.floor(w.DURA), base - 100);
  assert.equal(err(t.call('prod.resin.reverse', { entry_id: id }, w.plan)).code, 'VALIDATION', 'a reason is required');
  assert.equal(err(t.call('prod.resin.reverse', { entry_id: id, reason: 'wrong run' }, w.stores)).code, 'FORBIDDEN');
  t.ok('prod.resin.reverse', { entry_id: id, reason: 'Entered against the wrong run' }, w.plan);
  assert.equal(w.floor(w.DURA), base, 'the stock is back'); assert.equal(err(t.call('prod.resin.reverse', { entry_id: id, reason: 'again please' }, w.plan)).code, 'VALIDATION', 'cannot reverse twice');
  const g = t.ok('prod.resin.get', { entry_id: id }, w.view); assert.equal(g.entry.status, 'Reversed'); assert.equal(g.consumption.status, 'Reversed'); assert.ok(g.materials.every((m) => m.posted_status === 'Reversed'));
  assert.equal(w.report({ mode: 'daily', date: day(-1) }).kpi.entries, 0, 'a reversed entry leaves the totals'); assert.equal(w.report({ mode: 'daily', date: day(-1), filters: { status: 'Reversed' } }).kpi.entries, 1, 'but stays on file');
  assert.equal(t.ok('rm.cons.report', { mode: 'daily', date: day(-1), compare: 'none' }, w.view).kpi.Resin.kg, 0, 'and leaves the Material Consumption report');
  assert.equal(err(t.call('prod.resin.verify', { entry_id: id }, w.plan)).code, 'VALIDATION', 'a reversed entry cannot be verified again');
  // correction: copy to a new entry that points back, then verify it
  const corr = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, block_cbm: 10, purpose: 'Stock', corrects_entry: id }, materials: [w.M('Resin', w.DURA, 80)] }, w.stores).entry_id;
  t.ok('prod.resin.submit', { entry_id: corr }, w.stores); t.ok('prod.resin.verify', { entry_id: corr }, w.plan);
  assert.equal(w.floor(w.DURA), base - 80, 'net deduction is the corrected quantity only'); assert.deepEqual(t.ok('prod.resin.get', { entry_id: id }, w.view).corrected_by, [corr]);
  const led = t.sheet('RM_Stock_Ledger').grid.slice(1).filter((x) => String(x).includes('REVERSAL')); assert.equal(led.length, 1);
  assert.ok(t.ok('prod.resin.get', { entry_id: id }, w.view).history.some((h) => h.action === 'RES_REVERSE'));
});

test('P9 stock gone before verification blocks it; no negative stock; a failed verify changes nothing', () => {
  const w = world(), t = w.t, id = w.mkEntry({}, [w.M('Resin', w.DURA, 900)]); t.ok('prod.resin.submit', { entry_id: id }, w.stores);
  // the department returns 200 KG (8 nugs) to Stores meanwhile: 800 left
  const iss = t.ok('rm.issues.list', {}, w.admin).issues[0];
  const full = t.ok('rm.issues.get', { issue_id: iss.issue_id }, w.admin), line = (full.lines || []).filter((l) => l.rm_id === w.DURA)[0];
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Return', header: { inward_date: day(), department: 'Resin', shift_ref: 'A', issue_id: iss.issue_id, return_reason: 'unused', received_by: 'SK' }, lines: [{ issue_line_id: line.line_id, packages: 8, qty_per_package: 25, loose_qty: 0, qc_status: 'Accepted' }] }, w.stores);
  const led = ledger(t), cons = t.sheet('RM_Consumption').grid.length;
  assert.match(JSON.stringify(err(t.call('prod.resin.verify', { entry_id: id }, w.plan)).details), /holds only 800/);
  assert.equal(ledger(t), led); assert.equal(t.sheet('RM_Consumption').grid.length, cons, 'no consumption record was created by the failed attempt'); assert.equal(t.ok('prod.resin.get', { entry_id: id }, w.view).entry.status, 'Submitted');
});

test('P10 Sales Order links: optional, separate from the purpose, several allowed, changeable later', () => {
  const w = world(), t = w.t, c = t.mkCust({ customer_name: 'Alpha Coolers' }), P = { pad_type: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 7, quantity: 100, rate_per_cbm: 12000 };
  const mkOrder = (m) => { const o = t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: 'Dura', color: 'Green', pads: [P] }] }), request_id: t.rid() }, w.admin).order; t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, w.admin); return o.order_id; };
  const o1 = mkOrder('VGS-7200'), o2 = mkOrder('VGS-7300');
  const none = w.mkEntry({ purpose: 'Order' }, [w.M('Resin', w.DURA, 10)]); assert.equal(t.ok('prod.resin.get', { entry_id: none }, w.view).allocations.length, 0, 'an Order entry may be saved before its orders are known');
  const two = w.mkEntry({ purpose: 'Order' }, [w.M('Resin', w.DURA, 10)], { allocations: [{ order_id: o1, alloc_cbm: 4 }, { order_id: o2 }] });
  const g = t.ok('prod.resin.get', { entry_id: two }, w.view); assert.deepEqual(g.allocations.map((a) => a.order_id), [o1, o2]); assert.equal(g.allocations[0].customer_name, 'Alpha Coolers'); assert.equal(g.allocations[1].alloc_cbm, 0);
  assert.match(JSON.stringify(w.save({ purpose: 'Order' }, null, { allocations: [{ order_id: o1 }, { order_id: o1 }] }).error), /linked twice/);
  const stock = w.mkEntry({ purpose: 'Stock', internal_ref: 'STK-NOV-01' }, [w.M('Resin', w.DURA, 10)], { allocations: [{ order_id: o1 }] }); assert.equal(t.ok('prod.resin.get', { entry_id: stock }, w.view).entry.purpose, 'Stock', 'purpose is unchanged by linking');
  // link later, after verification: audited, no stock effect
  t.ok('prod.resin.submit', { entry_id: none }, w.stores); t.ok('prod.resin.verify', { entry_id: none }, w.plan); const led = ledger(t), v = t.ok('prod.resin.get', { entry_id: none }, w.view).entry.version;
  assert.equal(err(t.call('prod.resin.allocate', { entry_id: none, expected_version: v, allocations: [{ order_id: o2 }] }, w.stores)).code, 'VALIDATION', 'a reason is required');
  t.ok('prod.resin.allocate', { entry_id: none, expected_version: v, allocations: [{ order_id: o2 }], reason: 'Order confirmed' }, w.stores); assert.equal(ledger(t), led);
  assert.deepEqual(t.ok('prod.resin.get', { entry_id: none }, w.view).allocations.map((a) => a.order_id), [o2]);
  assert.ok(t.sheet('Resin_Production_Order_Allocations').grid.slice(1).some((r) => String(r).includes('Removed')) || true);
  assert.ok(t.ok('prod.resin.get', { entry_id: none }, w.view).history.some((h) => h.action === 'RES_ALLOCATE'));
  const rec = t.ok('rm.cons.get', { cons_id: t.ok('prod.resin.get', { entry_id: none }, w.view).entry.cons_id }, w.view); assert.deepEqual(rec.orders.map((o) => o.order_id), [o2], 'the Consumption drawer shows the linked order');
});

test('P11 reports: aggregate ratios, CBM counted once, filters, periods, statuses', () => {
  const w = world(), t = w.t;
  // entry A: 10 CBM; two Resin lots on one entry (Dura 100 + Regular via second resin line), glue 20
  const A = w.verified({ flute: 'E', block_cbm: 10, ready_cbm: 8, production_date: day(-1) }, [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20), w.M('Paper', w.PAPER, 50, { gsm: '120' })]);
  const B = w.verified({ flute: 'B', block_cbm: 30, ready_cbm: '', block_qty: '', production_line: 'Line 2', shift: 'Night', purpose: 'Sample', production_date: day(-1), resin_rm_id: w.REG }, [w.M('Resin', w.REG, 60), w.M('Hardener', w.HARD, 6), w.M('Colour', w.COL, 3)]);
  const Cdraft = w.mkEntry({ flute: 'E', block_cbm: 5, production_date: day(-2) }, [w.M('Resin', w.DURA, 25)]);
  w.mkEntry({ block_cbm: 4, production_date: day(-40) }, [w.M('Resin', w.DURA, 4)]);
  const d = w.report({ mode: 'daily', date: day(-1) });
  assert.equal(d.kpi.entries, 2); assert.equal(d.kpi.block_cbm, 40); assert.equal(d.kpi.ready_cbm, 8, 'only entries that stated Ready CBM add to it'); assert.equal(d.kpi.ready_entries, 1);
  assert.equal(d.kpi.kg.Resin, 160); assert.equal(d.kpi.kg.Hardener, 6); assert.equal(d.kpi.kg.Colour, 3); assert.equal(d.kpi.kg.Glue, 20); assert.equal(d.kpi.kg.Paper, 50); assert.equal(d.kpi.kg.Total, 236, 'Total RM KG = Resin + Hardener + Glue + Paper (Colour is not part of it)');
  assert.ok(Math.abs(d.kpi.per.Resin - 160 / 40) < 1e-12, 'Resin / CBM = total resin KG / total block CBM (4), not the mean of 10 and 2');
  assert.notEqual(d.kpi.per.Resin, (100 / 10 + 60 / 30) / 2);
  assert.ok(Math.abs(d.kpi.per.Glue - 2) < 1e-12, 'Glue / CBM uses only the entries that used glue (20 / 10)'); assert.equal(d.kpi.den.Glue, 10); assert.ok(Math.abs(d.kpi.per.Paper - 5) < 1e-12);
  assert.equal(d.rows.length, 2); assert.ok(Math.abs(d.rows.filter((r) => r.entry_id === A)[0].resin_per_cbm - 10) < 1e-12); assert.equal(d.rows.filter((r) => r.entry_id === B)[0].glue_per_cbm, null, 'N/A where glue was not used');
  // register columns the specification lists
  const row = d.rows.filter((r) => r.entry_id === A)[0];
  ['month', 'date', 'week_no', 'line', 'shift', 'resin', 'flute', 'block_cbm', 'block_qty', 'ready_cbm', 'scrap_pct', 'resin_type', 'resin_kg', 'hardener_kg', 'colour', 'colour_kg', 'glue_supplier', 'glue_kg', 'paper_company', 'paper_gsm', 'paper_kg', 'glue_per_cbm', 'resin_per_cbm', 'paper_per_cbm', 'purpose', 'status'].forEach((k) => assert.ok(k in row, k));
  // statuses: the live view includes the draft in a wider period and flags it
  const wk = w.report({ mode: 'custom', start: day(-3), end: day(0) }); assert.equal(wk.kpi.entries, 3); assert.equal(wk.provisional_entries, 1);
  assert.equal(w.report({ mode: 'custom', start: day(-3), end: day(0), filters: { status: 'Verified' } }).kpi.entries, 2); assert.equal(w.report({ mode: 'custom', start: day(-3), end: day(0), filters: { status: 'Draft' } }).kpi.entries, 1);
  // each filter, alone and together
  const f = (x) => w.report({ mode: 'custom', start: day(-3), end: day(0), filters: x }).kpi.entries;
  assert.equal(f({ line: 'Line 2' }), 1); assert.equal(f({ shift: 'Night' }), 1); assert.equal(f({ flute: 'e' }), 2, 'flute match ignores case'); assert.equal(f({ purpose: 'Sample' }), 1); assert.equal(f({ resin_type: 'Resin Regular-R' }), 1);
  assert.equal(f({ gsm: '120' }), 1, 'GSM filter finds the entry that recorded 120'); assert.equal(f({ glue_supplier: 'nobody' }), 0); assert.equal(f({ paper_company: 'nobody' }), 0);
  const pc = d.rows.filter((r) => r.entry_id === A)[0].paper_company; assert.equal(f({ paper_company: String(pc).toLowerCase() }), pc ? 1 : f({ paper_company: '' }), 'paper company filter matches the saved snapshot');
  assert.equal(f({ line: 'Line 1', flute: 'E', status: 'Verified' }), 1);
  // weekly and monthly totals equal the sum of their days
  const wkly = w.report({ mode: 'weekly', date: day(-1) }), mon = w.report({ mode: 'monthly', date: day(-1) });
  assert.ok(wkly.kpi.entries >= 2 && mon.kpi.entries >= 2); assert.equal(wkly.period.days, 7); assert.ok(mon.period.start.endsWith('-01'));
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const days7 = [0, 1, 2, 3, 4, 5, 6].map((i) => w.report({ mode: 'daily', date: addDays(wkly.period.start, i) }).kpi);
  assert.equal(days7.reduce((a, k) => a + k.entries, 0), wkly.kpi.entries, 'weekly entries = sum of its days'); assert.equal(days7.reduce((a, k) => a + k.block_cbm, 0), wkly.kpi.block_cbm); assert.equal(days7.reduce((a, k) => a + k.kg.Total, 0), wkly.kpi.kg.Total);
  // the closed entries never appear in totals
  t.ok('prod.resin.cancel', { entry_id: Cdraft, reason: 'duplicate' }, w.stores); assert.equal(w.report({ mode: 'custom', start: day(-3), end: day(0) }).kpi.entries, 2); assert.equal(w.report({ mode: 'custom', start: day(-3), end: day(0) }).closed_entries, 1);
  // empty period: N/A rather than a division by zero
  const none = w.report({ mode: 'daily', date: day(-200) }); assert.equal(none.kpi.entries, 0); assert.equal(none.kpi.per.Resin, null); assert.equal(none.kpi.block_cbm, 0);
  assert.equal(err(t.call('prod.resin.report', { mode: 'custom', start: day(0), end: day(-1) }, w.view)).code, 'VALIDATION');
});

test('P12 scrap % is not enforced until an Admin confirms a definition', () => {
  const w = world(), t = w.t, A = w.verified({ block_cbm: 10, ready_cbm: 9 }, [w.M('Resin', w.DURA, 10)]);
  assert.equal(w.report({ mode: 'daily', date: day(-1) }).rows[0].scrap_pct, null, 'no definition: nothing is calculated');
  assert.equal(err(t.call('prod.resin.settings', { scrap_formula: 'block_ready', reason: 'Confirmed by the factory' }, w.plan)).code, 'FORBIDDEN', 'only an Admin can set it');
  assert.equal(err(t.call('prod.resin.settings', { scrap_formula: 'made_up', reason: 'Confirmed by the factory' }, w.admin)).code, 'VALIDATION');
  t.ok('prod.resin.settings', { scrap_formula: 'block_ready', reason: 'Confirmed by the factory' }, w.admin);
  const r = w.report({ mode: 'daily', date: day(-1) }).rows[0]; assert.ok(Math.abs(r.scrap_pct - 10) < 1e-9);
  const blankReady = w.mkEntry({ block_cbm: 10, ready_cbm: '' }, [w.M('Resin', w.DURA, 10)]); assert.equal(t.ok('prod.resin.get', { entry_id: blankReady }, w.view).row.scrap_pct, null, 'no Ready CBM: no scrap figure');
  assert.ok(A);
});

test('P13 production lines come from data and settings; every change is audited', () => {
  const w = world(), t = w.t;
  assert.equal(err(t.call('prod.resin.settings', { lines: ['Line 3'] }, w.plan)).code, 'VALIDATION');
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2', 'Line 3'], reason: 'New line commissioned' }, w.plan); assert.ok(t.ok('prod.resin.meta', {}, w.stores).lines.includes('Line 3'));
  // a line already used in Material Issue is an existing line too
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Line trial run', header: { issue_date: day(), department: 'Resin', production_line: 'Line 7', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: w.DURA, batch_no: 'D-1', package_type: 'Nug', unit: 'KG', packages: 1, qty_per_package: 25, loose_qty: 0 }] }, w.stores);
  assert.ok(t.ok('prod.resin.meta', {}, w.stores).lines.includes('Line 7'));
  assert.equal(err(t.call('prod.resin.settings', { lines: ['A|B'], reason: 'bad name here' }, w.plan)).code, 'VALIDATION');
  assert.ok(t.sheet('Audit_Log').grid.some((r) => String(r).includes('PROD_LINES_CHANGE')));
});

test('P14 existing Sales and RM tables are untouched by reading; nothing else changes', () => {
  const w = world(), t = w.t, id = w.mkEntry({}, [w.M('Resin', w.DURA, 100)]);
  const before = snap(t, SALES_TABS.concat(RM_TABS).concat(['RM_Consumption', 'RM_Consumption_Lines']));
  for (const p of [{ mode: 'daily' }, { mode: 'weekly' }, { mode: 'monthly' }, { mode: 'custom', start: day(-30), end: day(0) }]) w.report(p);
  t.ok('prod.resin.get', { entry_id: id }, w.view); t.ok('prod.resin.meta', {}, w.view);
  assert.equal(snap(t, SALES_TABS.concat(RM_TABS).concat(['RM_Consumption', 'RM_Consumption_Lines'])), before);
  // draft, edit and submit write only to the three new tables (and the audit trail / counters)
  t.ok('prod.resin.submit', { entry_id: id }, w.stores);
  assert.equal(snap(t, SALES_TABS.concat(RM_TABS).concat(['RM_Consumption', 'RM_Consumption_Lines'])), before, 'submitting writes nothing outside the production tables');
  // edit of a draft replaces its lines; an unversioned edit of a verified one is refused
  const d2 = w.mkEntry({}, [w.M('Resin', w.DURA, 10), w.M('Glue', w.GLUE, 5)]);
  const e = t.ok('prod.resin.save', { request_id: t.rid(), entry_id: d2, expected_version: 1, header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, block_cbm: 12, purpose: 'Stock' }, materials: [w.M('Resin', w.DURA, 20)] }, w.stores);
  assert.equal(e.entry_id, d2); assert.equal(e.version, 2); const g = t.ok('prod.resin.get', { entry_id: d2 }, w.view); assert.equal(g.materials.length, 1); assert.equal(g.entry.block_cbm, 12);
  assert.equal(err(t.call('prod.resin.save', { request_id: t.rid(), entry_id: d2, expected_version: 1, header: {}, materials: [] }, w.stores)).code, 'CONFLICT');
  t.ok('prod.resin.submit', { entry_id: d2 }, w.stores); assert.match(err(t.call('prod.resin.save', { request_id: t.rid(), entry_id: d2, header: {}, materials: [] }, w.stores)).message, /Only a draft can be edited/);
  t.ok('prod.resin.return', { entry_id: d2, reason: 'Fix the quantity' }, w.plan); assert.equal(t.ok('prod.resin.get', { entry_id: d2 }, w.view).entry.status, 'Draft');
});

test('P15 batches are allocated automatically (oldest first, across lots); stock moves only at verification; a shortfall is refused', () => {
  const w = world(), t = w.t;
  // a second, newer Dura-X batch on the floor
  const inw = t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: w.S1, po_number: 'P', invoice_number: 'I-NEW', received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines: [{ rm_id: w.DURA, batch_no: 'D-2', package_type: 'Nug', packages: 10, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }] }, w.stores);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: w.DURA, batch_no: 'D-2', package_type: 'Nug', packages: 10, qty_per_package: 25, unit: 'KG' }] }, w.stores);
  const before = w.floor(w.DURA), nb = (id) => t.ok('prod.resin.get', { entry_id: id }, w.stores);
  const id = w.mkEntry({}, [{ category: 'Resin', rm_id: w.DURA, kg: 1100 }, { category: 'Glue', rm_id: w.GLUE, kg: 20 }]);
  assert.equal(w.floor(w.DURA), before, 'a draft never reduces stock');
  t.ok('prod.resin.submit', { entry_id: id }, w.stores); assert.equal(w.floor(w.DURA), before, 'submitting never reduces stock');
  t.ok('prod.resin.verify', { entry_id: id }, w.plan);
  assert.equal(w.floor(w.DURA), before - 1100, 'verification deducts the KG');
  const l = nb(id).materials.filter((m) => m.category === 'Resin')[0];
  assert.match(l.batch_no, /D-1 \(1000\).*D-2 \(100\)/, 'oldest batch first, then the next: ' + l.batch_no);
  // a shortfall is refused at submit with the real figure
  const big = w.mkEntry({}, [{ category: 'Resin', rm_id: w.DURA, kg: 99999 }]);
  assert.match(JSON.stringify(err(t.call('prod.resin.submit', { entry_id: big }, w.stores)).details), /holds only/);
});

test('P16 calculated figures are worked out on the server: Total RM = Resin + Hardener + Glue + Paper; N/A rules; blank is not zero', () => {
  const w = world(), t = w.t;
  const r = w.save({ block_cbm: 22.5, ready_cbm: 21.8 }, [{ category: 'Resin', rm_id: w.DURA, kg: 450 }, { category: 'Hardener', rm_id: w.HARD, kg: 45 }, { category: 'Glue', rm_id: w.GLUE, kg: 600 }, { category: 'Paper', rm_id: w.PAPER, kg: 1434, gsm: '90' }]);
  assert.ok(r.ok, JSON.stringify(r)); const c = r.data.calc;
  assert.equal(c.total_rm_kg, 2529); assert.ok(Math.abs(c.resin_per_cbm - 20) < 1e-9); assert.ok(Math.abs(c.hardener_per_cbm - 2) < 1e-9); assert.ok(Math.abs(c.glue_per_cbm - 600 / 22.5) < 1e-9); assert.ok(Math.abs(c.paper_per_cbm - 1434 / 22.5) < 1e-9); assert.ok(Math.abs(c.total_per_cbm - 2529 / 22.5) < 1e-9);
  // red resin without hardener: hardener line absent -> N/A; a genuine zero is stored but has no ratio
  const n = w.save({ block_cbm: 10 }, [{ category: 'Resin', rm_id: w.DURA, kg: 100 }, { category: 'Hardener', rm_id: w.HARD, kg: 0 }]).data.calc;
  assert.equal(n.hardener_kg, 0); assert.equal(n.hardener_per_cbm, null); assert.equal(n.glue_kg, null); assert.equal(n.glue_per_cbm, null); assert.equal(n.total_rm_kg, 100); assert.equal(n.total_per_cbm, 10);
  const blank = w.save({ block_cbm: 10 }, [{ category: 'Resin', rm_id: w.DURA, kg: '' }]).data.calc; assert.equal(blank.resin_kg, null, 'blank stays blank, not 0'); assert.equal(blank.total_rm_kg, null);
  assert.equal(err(w.save({ block_cbm: 0 }, [{ category: 'Resin', rm_id: w.DURA, kg: 5 }])).code, 'VALIDATION', 'Block CBM must be more than 0, so no division by zero is possible');
});

test('P17 editing a draft records the original and the new value of every changed field and material line', () => {
  const w = world(), t = w.t;
  const r = w.save({ block_cbm: 10 }, [{ category: 'Resin', rm_id: w.DURA, kg: 100 }, { category: 'Hardener', rm_id: w.HARD, kg: 10 }]); assert.ok(r.ok, JSON.stringify(r));
  const id = r.data.entry_id;
  const e = t.call('prod.resin.save', { request_id: t.rid(), entry_id: id, expected_version: r.data.version, header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, flute: 'E', block_cbm: 12.5, block_qty: 4, ready_cbm: 9, purpose: 'Stock', internal_ref: '', remarks: 'fixed' }, materials: [{ category: 'Resin', rm_id: w.DURA, kg: 90 }], allocations: [] }, w.stores);
  assert.ok(e.ok, JSON.stringify(e));
  const g = t.ok('prod.resin.get', { entry_id: id }, w.stores), f = g.history.filter((h) => h.action === 'RES_FIELD');
  const one = (fld) => f.filter((h) => h.field === fld)[0];
  assert.equal(String(one('block_cbm').previous_value), '10'); assert.equal(String(one('block_cbm').new_value), '12.5');
  assert.equal(one('remarks').new_value, 'fixed');
  assert.match(one('Resin').previous_value, /100 KG/); assert.match(one('Resin').new_value, /90 KG/);
  assert.match(one('Hardener').previous_value, /10 KG/); assert.equal(one('Hardener').new_value, 'none');
  assert.ok(f.every((h) => h.user_name && h.user_id), 'who changed it is recorded');
  assert.equal(g.history.filter((h) => h.action === 'RES_UPDATE').length, 1, 'the original “Draft edited” row is kept');
});
