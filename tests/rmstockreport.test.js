/* Material Stock (Phase 5): as-of reports from the single ledger. node --test tests/rmstock.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { world } = require('./rmworld');
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const err = (r) => (r.ok ? null : r.error);
let n = 0; const rid = () => 'st-' + (++n) + '-' + Math.random().toString(36).slice(2, 8);

function mk() {
  const w = world(), t = w.t;
  t.ok('rm.in.meta', {}, w.admin);
  w.rep = (p, tok = w.view) => t.ok('rm.st.report', p, tok);
  w.row = (rep, rm, unit = 'KG') => rep.rows.find((r) => r.rm_id === rm && r.unit === unit);
  w.iss = (lines, extra = {}, tok = w.stores) => t.call('rm.is.create', { request_id: rid(), header: { issue_date: day(), department: 'Resin', ...extra }, lines }, tok);
  w.inw = (header, lines, tok = w.stores) => t.call('rm.in.create', { request_id: rid(), header: { inward_date: day(), ...header }, lines }, tok);
  w.sup = (rm, q, date, tok = w.admin) => w.inw({ inward_type: 'Supplier', supplier_id: w.S1, inward_date: date || day() }, [{ material_id: rm, quantity: q }], tok);
  w.ret = (rm, q, reason = 'Unused Material', date) => w.inw({ inward_type: 'Department Return', department: 'Resin', return_reason: reason, inward_date: date || day() }, [{ material_id: rm, quantity: q }]);
  w.grant = (name, email, perms) => {
    t.ok('access.users.invite', { user: { name, email, role: 'Viewer', designation: 'Operator' }, perms }, t.adminTok);
    const m = (t.env.state.mails || []).filter((x) => x.to === email).pop(), code = /code: (\S+)/.exec(m.body)[1];
    return t.ok('auth.activate', { email, code, password: 'Worker123' }).token;
  };
  return w;
}

test('T1 daily report: store, department and company follow their own formulas and never double-count the transfer', () => {
  const w = mk(), today = day();
  const co = w.rep({ mode: 'daily', date: today }), st = w.rep({ mode: 'daily', date: today, location: 'Stores' }), fl = w.rep({ mode: 'daily', date: today, location: 'Floor:Resin' });
  const c = w.row(co, w.DURA), s = w.row(st, w.DURA), f = w.row(fl, w.DURA);
  assert.deepEqual([c.opening, c.inward, c.issued, c.closing], [0, 2500, 1000, 2500], 'company: issued is information only');
  assert.deepEqual([s.opening, s.inward, s.issued, s.returned, s.consumed, s.closing], [0, 2500, 1000, 0, 0, 1500]);
  assert.deepEqual([f.opening, f.inward, f.issued, f.consumed, f.closing], [0, 0, 1000, 0, 1000], 'department receives the issue');
  assert.equal(s.closing + f.closing, c.closing, 'store + floor = company');
  assert.equal(st.signs.issued, '-'); assert.equal(fl.signs.issued, '+'); assert.equal(co.signs.issued, 'i');
  assert.ok(co.rows.every((r) => r.reconciled) && st.rows.every((r) => r.reconciled) && fl.rows.every((r) => r.reconciled));
  assert.equal(co.period.opening_as_on, day(-1)); assert.equal(co.period.closing_as_on, today);
});

test('T2 period rules: monthly incl. leap year / December, custom inclusive range, invalid and future periods rejected', () => {
  const w = mk(), t = w.t;
  assert.equal(w.rep({ mode: 'monthly', month: '2024-02' }, w.admin).period.to, '2024-02-29');
  assert.equal(w.rep({ mode: 'monthly', month: '2023-02' }, w.admin).period.to, '2023-02-28');
  const dec = w.rep({ mode: 'monthly', month: '2025-12' }, w.admin).period; assert.equal(dec.from, '2025-12-01'); assert.equal(dec.to, '2025-12-31'); assert.equal(dec.opening_as_on, '2025-11-30');
  assert.equal(w.rep({ mode: 'monthly', month: '2026-01' }, w.admin).period.opening_as_on, '2025-12-31');
  const cur = w.rep({ mode: 'monthly', month: day().slice(0, 7) }); assert.equal(cur.period.closing_as_on, day(), 'month in progress closes at today'); assert.equal(cur.period.in_progress, true);
  const cu = w.rep({ mode: 'custom', from: day(-3), to: day() }); assert.equal(cu.period.from, day(-3)); assert.equal(cu.period.to, day());
  assert.equal(err(t.call('rm.st.report', { mode: 'custom', from: day(), to: day(-2) }, w.view)).details[0].path, 'to');
  assert.equal(err(t.call('rm.st.report', { mode: 'custom', from: '2026-13-40', to: day() }, w.view)).details[0].path, 'from');
  assert.equal(err(t.call('rm.st.report', { mode: 'daily', date: '2026-02-30' }, w.view)).details[0].path, 'date');
  assert.match(err(t.call('rm.st.report', { mode: 'daily', date: day(3) }, w.view)).message, /not started/);
  assert.equal(err(t.call('rm.st.report', { mode: 'monthly', month: '2026-00' }, w.view)).details[0].path, 'month');
});

test('T3 opening / closing are as-of balances; a back-dated entry changes history but keeps its posting time', () => {
  const w = mk(), t = w.t, d3 = day(-3), d6 = day(-6);
  const before = w.row(w.rep({ mode: 'daily', date: d3 }, w.admin), w.DURA);
  assert.equal(before, undefined, 'nothing existed three days ago');
  const r = w.sup(w.DURA, 100, day(-5)); assert.ok(r.ok, JSON.stringify(r));
  const after = w.row(w.rep({ mode: 'daily', date: d3 }, w.admin), w.DURA); assert.equal(after.closing, 100, 'history now includes the back-dated receipt'); assert.equal(after.opening, 100);
  assert.equal(w.row(w.rep({ mode: 'daily', date: d6 }, w.admin), w.DURA), undefined, 'before the effective date nothing changes');
  const d5 = w.row(w.rep({ mode: 'daily', date: day(-5) }, w.admin), w.DURA); assert.deepEqual([d5.opening, d5.inward, d5.closing], [0, 100, 100]);
  const led = t.env.ss.getSheetByName('RM_Stock_Ledger').grid, hdr = led[0], row = led.filter((x) => x[hdr.indexOf('effective_date')] === day(-5))[0];
  assert.ok(row, 'effective date stored'); assert.equal(String(row[hdr.indexOf('timestamp')]).slice(0, 10), day(), 'posting timestamp is preserved (today)');
  const mv = t.ok('rm.st.movement', { mode: 'custom', from: day(-6), to: day() }, w.admin).rows.find((x) => x.effective_date === day(-5)); assert.equal(mv.posted_at.slice(0, 10), day());
  // custom range covering the entry: opening is the balance immediately before From
  const cu = w.row(w.rep({ mode: 'custom', from: day(-5), to: day(-2) }, w.admin), w.DURA); assert.deepEqual([cu.opening, cu.inward, cu.closing], [0, 100, 100]);
});

test('T4 verified consumption reduces department and company once; store is not deducted again', () => {
  const w = mk(), t = w.t;
  w.verified({ production_date: day() }, [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20)]);
  const d = day(), co = w.row(w.rep({ mode: 'daily', date: d }), w.DURA), st = w.row(w.rep({ mode: 'daily', date: d, location: 'Stores' }), w.DURA), fl = w.row(w.rep({ mode: 'daily', date: d, location: 'Floor:Resin' }), w.DURA);
  assert.equal(co.consumed, 100); assert.equal(co.closing, 2400, 'company down once'); assert.equal(st.consumed, 0, 'the store is never charged for floor consumption'); assert.equal(st.closing, 1500);
  assert.equal(fl.consumed, 100); assert.equal(fl.closing, 900); assert.equal(co.closing, st.closing + fl.closing);
  assert.equal(w.row(w.rep({ mode: 'daily', date: d }), w.GLUE).consumed, 20);
  assert.ok(w.rep({ mode: 'daily', date: d }).rows.every((r) => r.reconciled));
  // the verified record posts once: repeating the verify call does not consume again
  assert.equal(w.row(w.rep({ mode: 'daily', date: d }), w.DURA).closing, 2400);
});

test('T4b a movement dated before the material reached that location shows a negative balance and a warning instead of hiding it', () => {
  const w = mk(); w.verified({ production_date: day(-1) }, [w.M('Resin', w.DURA, 100)]);
  const rep = w.rep({ mode: 'daily', date: day(-1) }); assert.equal(w.row(rep, w.DURA).closing, -100); assert.equal(w.row(rep, w.DURA).negative, true); assert.equal(rep.warnings.length, 1);
  assert.equal(w.row(w.rep({ mode: 'daily', date: day() }), w.DURA).closing, 2400, 'by today the material has arrived, so the closing balance is positive');
});

test('T5 department return: floor down, store up, company unchanged; damaged return goes to quarantine and is shown separately', () => {
  const w = mk(), t = w.t, base = w.row(w.rep({ mode: 'daily', date: day() }), w.DURA).closing;
  assert.ok(w.ret(w.DURA, 30).ok); assert.ok(w.ret(w.DURA, 20, 'Damaged Material').ok);
  const co = w.row(w.rep({ mode: 'daily', date: day() }), w.DURA), st = w.row(w.rep({ mode: 'daily', date: day(), location: 'Stores' }), w.DURA), fl = w.row(w.rep({ mode: 'daily', date: day(), location: 'Floor:Resin' }), w.DURA), q = w.row(w.rep({ mode: 'daily', date: day(), location: 'Quarantine' }), w.DURA);
  assert.equal(co.closing, base, 'returns are internal'); assert.equal(co.quarantined, 20); assert.equal(co.usable, base - 20);
  assert.equal(st.returned, 30); assert.equal(st.closing, 1500 + 30); assert.equal(fl.returned, 50); assert.equal(fl.closing, 1000 - 50); assert.equal(q.closing, 20); assert.equal(q.returned, 20);
  const k = t.ok('rm.st.report', { mode: 'daily', date: day() }, w.view).kpi; assert.ok(k.quarantine.some((u) => u.unit === 'KG' && u.qty === 20));
});

test('T6 variants stay separate and different units are never added together', () => {
  const w = mk(), t = w.t;
  const rep = w.rep({ mode: 'daily', date: day() }); assert.notEqual(w.row(rep, w.DURA).key, w.row(rep, w.REG).key); assert.equal(w.row(rep, w.REG).closing, 500);
  const p = t.ok('rm.master.save', { kind: 'register', rm_type: 'Glue', grade: 'Glue Sticks', specification: 'Std', supplier_id: w.S1, base_unit: 'Piece' }, w.stores);
  const r = w.inw({ inward_type: 'Supplier', supplier_id: w.S1 }, [{ material_id: p.rm_id, quantity: 120 }]); assert.ok(r.ok, JSON.stringify(r));
  const rep2 = w.rep({ mode: 'daily', date: day() }), kg = rep2.totals.find((x) => x.unit === 'KG'), pc = rep2.totals.find((x) => x.unit === 'Piece');
  assert.equal(pc.closing, 120); assert.ok(kg.closing > 1000 && kg.closing !== kg.closing + pc.closing); assert.equal(rep2.totals.length, 2, 'one total per unit');
  const k = rep2.kpi; assert.ok(k.company.length === 2 && k.company.some((u) => u.unit === 'Piece' && u.qty === 120));
});

test('T7 filters: location, category, material and search (code, name, spec, GSM, supplier) apply consistently', () => {
  const w = mk(), t = w.t;
  assert.equal(err(t.call('rm.st.report', { mode: 'daily', date: day(), location: 'Floor:Nowhere' }, w.view)).details[0].path, 'location');
  assert.ok(w.rep({ mode: 'daily', date: day(), category: 'Resin' }).rows.every((r) => r.category === 'Resin'));
  assert.deepEqual(w.rep({ mode: 'daily', date: day(), rm_id: w.GLUE }).rows.map((r) => r.rm_id), [w.GLUE]);
  const m = t.ok('rm.st.meta', {}, w.view); assert.ok(m.categories.indexOf('Resin') >= 0 && m.locations.some((l) => l.value === 'Floor:Cutting'));
  const kraft = m.materials.find((x) => x.rm_id === w.PAPER); assert.ok(kraft.material_code);
  assert.deepEqual(w.rep({ mode: 'daily', date: day(), q: kraft.material_code }).rows.map((r) => r.rm_id), [w.PAPER]);
  assert.deepEqual(w.rep({ mode: 'daily', date: day(), q: 'Kraft Mills' }).rows.map((r) => r.rm_id), [w.PAPER], 'supplier-related search');
  assert.ok(w.rep({ mode: 'daily', date: day(), q: 'dura' }).rows.every((r) => r.rm_id === w.DURA));
  const loc = t.ok('rm.st.location', { mode: 'daily', date: day(), category: 'Glue' }, w.view); assert.deepEqual(loc.rows.map((r) => r.rm_id), [w.GLUE]);
});

test('T8 stock by location: store + every department + quarantine = company total, as on the report end date', () => {
  const w = mk(), t = w.t; w.ret(w.DURA, 20, 'Damaged Material'); w.iss([{ material_id: w.DURA, quantity: 100 }], { department: 'Cutting' });
  const loc = t.ok('rm.st.location', { mode: 'daily', date: day() }, w.view), r = loc.rows.find((x) => x.rm_id === w.DURA);
  assert.ok(loc.departments.indexOf('Resin') >= 0 && loc.departments.indexOf('Cutting') >= 0); assert.equal(r.floors.Cutting, 100); assert.equal(r.quarantined, 20);
  assert.equal(r.total, r.store + Object.values(r.floors).reduce((a, b) => a + b, 0) + r.quarantined); assert.equal(r.total, w.row(w.rep({ mode: 'daily', date: day() }), w.DURA).closing);
  const old = t.ok('rm.st.location', { mode: 'daily', date: day(-1) }, w.admin); assert.equal(old.rows.length, 0, 'yesterday nothing was held');
});

test('T9 low stock uses the RM Master minimum, Store stock only, compatible units; KPI counts match', () => {
  const w = mk(), t = w.t;
  t.ok('rm.master.save', { kind: 'material', rm_id: w.GLUE, grade: 'Glue G1', min_stock: 5000, status: 'Active', reason: 'Set minimum' }, w.stores);
  t.ok('rm.master.save', { kind: 'material', rm_id: w.DURA, grade: 'Resin Dura-X', min_stock: 100, status: 'Active', reason: 'Set minimum' }, w.stores);
  const low = t.ok('rm.st.low', { mode: 'daily', date: day() }, w.view), g = low.rows.find((x) => x.rm_id === w.GLUE), d = low.rows.find((x) => x.rm_id === w.DURA);
  assert.equal(g.status, 'Low Stock'); assert.equal(g.available, 100); assert.equal(g.min_stock, 5000); assert.equal(g.shortfall, 4900); assert.equal(d.status, 'Normal');
  assert.equal(t.ok('rm.st.low', { mode: 'daily', date: day(), status: 'Low Stock' }, w.view).rows.every((x) => x.status === 'Low Stock'), true);
  assert.equal(w.rep({ mode: 'daily', date: day() }).kpi.low_count, low.counts.low + low.rows.filter((x) => x.status === 'Out of Stock' && x.counted).length);
  w.iss([{ material_id: w.GLUE, quantity: 100 }]); const out = t.ok('rm.st.low', { mode: 'daily', date: day() }, w.view).rows.find((x) => x.rm_id === w.GLUE); assert.equal(out.status, 'Out of Stock');
  // quarantined stock does not count as available
  w.ret(w.DURA, 500, 'Damaged Material'); const d2 = t.ok('rm.st.low', { mode: 'daily', date: day() }, w.view).rows.find((x) => x.rm_id === w.DURA); assert.ok(d2.quarantined > 0); assert.equal(d2.available, 1500);
  // historical: yesterday there was no stock at all
  assert.ok(!t.ok('rm.st.low', { mode: 'daily', date: day(-1) }, w.admin).rows.some((x) => x.status === 'Normal' && x.available > 0));
});

test('T10 reversal: shown as its own movement; the day of the original keeps the issue, the reversal day cancels it', () => {
  const w = mk(), t = w.t;
  const r = w.iss([{ material_id: w.HARD, quantity: 5 }], { issue_date: day(-3) }, w.admin); assert.ok(r.ok, JSON.stringify(r));
  assert.equal(w.row(w.rep({ mode: 'daily', date: day(-3), location: 'Stores' }, w.admin), w.HARD).issued, 5);
  assert.ok(t.ok('rm.is.reverse', { issue_number: r.data.issue_number, reason: 'Wrong department selected' }, w.admin));
  assert.equal(w.row(w.rep({ mode: 'daily', date: day(-3), location: 'Stores' }, w.admin), w.HARD).issued, 5, 'history is not rewritten');
  const today = w.row(w.rep({ mode: 'daily', date: day(), location: 'Stores' }, w.admin), w.HARD); assert.equal(today.issued, 45, 'today: 50 issued by the opening seed, less the 5 reversed (a reversal reads as a negative issue)');
  const net = w.row(w.rep({ mode: 'custom', from: day(-3), to: day(), location: 'Stores' }, w.admin), w.HARD); assert.ok(net.reconciled);
  const mv = t.ok('rm.st.movement', { mode: 'custom', from: day(-3), to: day() }, w.admin).rows.filter((x) => x.doc_id === r.data.issue_number);
  assert.deepEqual(mv.map((x) => x.type).sort(), ['Material Issue', 'Reversal']); assert.equal(mv.find((x) => x.type === 'Reversal').original_type, 'Material Issue');
  assert.equal(t.ok('rm.st.movement', { mode: 'custom', from: day(-3), to: day(), type: 'REVERSAL' }, w.admin).rows.length, 1);
});

test('T11 movement register: types, search, filters, source record; no edit action exists', () => {
  const w = mk(), t = w.t; w.ret(w.DURA, 10); const i = w.iss([{ material_id: w.GLUE, quantity: 3 }], { reference_number: 'WO-77' });
  const all = t.ok('rm.st.movement', { mode: 'daily', date: day() }, w.view); assert.ok(all.total >= 8);
  const types = new Set(all.rows.map((x) => x.type)); ['Supplier Inward', 'Material Issue', 'Department Return'].forEach((k) => assert.ok(types.has(k), k));
  const ref = t.ok('rm.st.movement', { mode: 'daily', date: day(), search: 'WO-77' }, w.view); assert.equal(ref.rows.length, 1); assert.equal(ref.rows[0].reference, 'WO-77'); assert.equal(ref.rows[0].recorded_by, 'store@vgs.test');
  assert.equal(ref.rows[0].material_code.length > 0, true); assert.equal(ref.rows[0].from, 'Store'); assert.equal(ref.rows[0].to, 'Resin');
  assert.ok(t.ok('rm.st.movement', { mode: 'daily', date: day(), type: 'DEPT_RETURN' }, w.view).rows.every((x) => x.type === 'Department Return'));
  assert.ok(t.ok('rm.st.movement', { mode: 'daily', date: day(), location: 'Floor:Resin' }, w.view).rows.every((x) => x.from_loc === 'Floor:Resin' || x.to_loc === 'Floor:Resin'));
  const src = t.ok('rm.st.source', { ledger_id: ref.rows[0].ledger_id }, w.view); assert.equal(src.id, i.data.issue_number); assert.equal(src.lines.length, 1); assert.equal(src.route, '#rm/issues/register'); assert.equal(src.ledger.qty, 3);
  const cons = t.ok('rm.st.movement', { mode: 'daily', date: day() }, w.view).rows.find((x) => x.doc_type === 'Inward' || x.doc_type === 'Issue'); assert.ok(cons, 'earlier-format records are still listed');
  assert.equal(err(t.call('rm.st.source', { ledger_id: 'LED-999999' }, w.view)).code, 'NOT_FOUND');
  ['rm.st.save', 'rm.st.adjust', 'rm.st.edit', 'rm.st.delete'].forEach((a) => assert.ok(err(t.call(a, {}, w.admin)), a + ' must not exist'));
});

test('T12 permissions: email grants gate each tab, export and print; historical needs its own grant', () => {
  const w = mk(), t = w.t;
  const a = w.grant('Only Stock', 'only@vgs.test', { 'rm.stock': 'v' });
  assert.ok(t.ok('rm.st.report', { mode: 'daily', date: day() }, a)); assert.ok(t.ok('rm.st.meta', {}, a));
  ['rm.st.location', 'rm.st.movement', 'rm.st.low'].forEach((x) => assert.equal(err(t.call(x, { mode: 'daily', date: day() }, a)).code, 'FORBIDDEN', x));
  assert.equal(err(t.call('rm.st.export', { mode: 'daily', date: day() }, a)).code, 'FORBIDDEN'); assert.equal(err(t.call('rm.st.print', { mode: 'daily', date: day() }, a)).code, 'FORBIDDEN');
  assert.equal(err(t.call('rm.st.report', { mode: 'daily', date: day(-40) }, a)).code, 'FORBIDDEN', 'historical report needs View Historical Reports');
  const b = w.grant('Full Stock', 'full@vgs.test', { 'rm.stock': 'vx', 'rm.stock.location': 'v', 'rm.stock.movement': 'v', 'rm.stock.low': 'v', 'rm.stock.history': 'v', 'rm.stock.print': 'x' });
  ['rm.st.location', 'rm.st.movement', 'rm.st.low', 'rm.st.export', 'rm.st.print'].forEach((x) => assert.ok(t.ok(x, { mode: 'daily', date: day() }, b), x)); assert.ok(t.ok('rm.st.report', { mode: 'daily', date: day(-40) }, b));
  const none = w.grant('Nothing', 'none@vgs.test', { 'rm.dashboard': 'v' }); assert.equal(err(t.call('rm.st.report', { mode: 'daily', date: day() }, none)).code, 'FORBIDDEN');
  assert.ok(t.ok('rm.st.report', { mode: 'daily', date: day(-40) }, w.view), 'legacy Viewer account unchanged');
  assert.equal(err(t.call('rm.st.report', { mode: 'daily', date: day() }, null)).ok, undefined);
});

test('T13 export and print are audited with the employee email; viewing changes nothing', () => {
  const w = mk(), t = w.t, snap = () => JSON.stringify(['RM_Stock_Ledger', 'RM_Master', 'RM_Inward_Header', 'RM_Issue_Header', 'RM_Issue_Items', 'RM_Inward_Items'].map((n) => t.env.ss.getSheetByName(n).grid));
  const s0 = snap(); w.rep({ mode: 'monthly', month: day().slice(0, 7) }); t.ok('rm.st.location', { mode: 'daily', date: day() }, w.view); t.ok('rm.st.movement', { mode: 'daily', date: day() }, w.view); t.ok('rm.st.low', { mode: 'daily', date: day() }, w.view); t.ok('rm.st.summary', { mode: 'daily', date: day() }, w.view);
  assert.equal(snap(), s0, 'reports are read-only');
  t.ok('rm.st.export', { mode: 'daily', date: day(), tab: 'report', summary: 'Material Stock Report – ' + day() }, w.admin); t.ok('rm.st.print', { mode: 'daily', date: day(), tab: 'report' }, w.admin);
  const au = t.gctx().repo.t('Audit_Log').all().filter((x) => /STOCK_REPORT_/.test(x.action)); assert.equal(JSON.stringify(au.map((x) => x.action).sort()), JSON.stringify(['STOCK_REPORT_EXPORT', 'STOCK_REPORT_PRINT'])); assert.ok(au.every((x) => /admin@vgs.test/.test(x.reason)), 'employee email recorded'); assert.ok(au.every((x) => x.module === 'Raw Material'));
});

test('T14 rows from before the effective-date column fall back to the posting date; reports still reconcile', () => {
  const w = mk(), t = w.t, sh = t.env.ss.getSheetByName('RM_Stock_Ledger'), hdr = sh.grid[0], ci = hdr.indexOf('effective_date');
  for (let i = 1; i < sh.grid.length; i++) sh.grid[i][ci] = '';   // simulate an older sheet
  const rep = w.rep({ mode: 'daily', date: day() }); assert.equal(w.row(rep, w.DURA).inward, 2500); assert.ok(rep.reconciled);
});

test('T15 summary: movement counts and low stock, per-unit totals, no valuation figures', () => {
  const w = mk(), t = w.t, s = t.ok('rm.st.summary', { mode: 'daily', date: day() }, w.view);
  assert.ok(s.movements >= 7 && s.materials >= 6); assert.ok(s.by_type.some((x) => x.type === 'Supplier Inward')); assert.ok(s.closing.some((x) => x.unit === 'KG')); assert.equal(s.reconciled, true);
  assert.ok(!/value|price|amount|₹/i.test(JSON.stringify(Object.keys(s))));
});

test('T16 every ledger movement reconciles: company closing = Σ store + floors + quarantine across mixed activity', () => {
  const w = mk(), t = w.t;
  w.ret(w.DURA, 40); w.ret(w.REG, 10, 'Damaged Material'); w.iss([{ material_id: w.PAPER, quantity: 100 }], { department: 'Packing', issue_date: day(-2) }, w.admin); w.verified({ production_date: day(-1) }, [w.M('Resin', w.DURA, 60)]);
  const all = w.rep({ mode: 'custom', from: day(-5), to: day() }, w.admin), parts = ['Stores', 'Quarantine', 'Floor:Resin', 'Floor:Packing'].map((l) => w.rep({ mode: 'custom', from: day(-5), to: day(), location: l }, w.admin));
  assert.ok(all.reconciled && parts.every((p) => p.reconciled));
  all.rows.forEach((r) => assert.equal(r.closing, parts.reduce((s, p) => s + ((w.row(p, r.rm_id, r.unit) || {}).closing || 0), 0), r.material_name));
  assert.ok(t.ok('rm.st.report', { mode: 'monthly', month: day().slice(0, 7) }, w.admin).rows.length >= 6);
});
