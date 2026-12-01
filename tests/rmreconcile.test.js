/* Material Reconciliation (Phase 6): expected vs physical, variance cases, append-only rectification. node --test tests/rmreconcile.test.js
   Runs on the in-memory Apps Script mock: it proves the LOGIC and the permission rules, NOT live Google Sheets persistence. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { world } = require('./rmworld');
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const err = (r) => (r.ok ? null : r.error);
let n = 0; const rid = () => 'rc-' + (++n) + '-' + Math.random().toString(36).slice(2, 8);
const SALES_TABS = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Order_Status_History'];
const snap = (t, tabs) => JSON.stringify(tabs.map((x) => t.env.ss.getSheetByName(x).grid));

/** Practical example of the specification: Flexi resin, Resin dept: opening 0, issued 500, consumed 450, returned 20 → expected 30 KG. */
function mk() {
  const w = world(), t = w.t;
  t.ok('rm.in.meta', {}, w.admin);
  w.iss = (lines, extra = {}, tok = w.stores) => t.call('rm.is.create', { request_id: rid(), header: { issue_date: day(), department: 'Resin', ...extra }, lines }, tok);
  w.inw = (header, lines, tok = w.stores) => t.call('rm.in.create', { request_id: rid(), header: { inward_date: day(), ...header }, lines }, tok);
  w.sup = (rm, q, date) => w.inw({ inward_type: 'Supplier', supplier_id: w.S1, inward_date: date || day() }, [{ material_id: rm, quantity: q }], w.admin);
  w.ret = (rm, q, reason = 'Unused Material') => w.inw({ inward_type: 'Department Return', department: 'Resin', return_reason: reason }, [{ material_id: rm, quantity: q }]);
  w.FLEX = t.ok('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Resin Flexi-F', specification: 'Flexi spec', supplier_id: w.S1 }, w.stores).rm_id;
  { const g = t.gctx(), tb = g.repo.t('RM_Master'), row = tb.all().find((r) => r.rm_id === w.FLEX); g.lock.run(() => tb.save('rm_id', { ...row, base_unit: 'KG' })); }   // the unit the Master form would set
  w.grant = (name, email, perms) => {
    t.ok('access.users.invite', { user: { name, email, role: 'Viewer', designation: 'Operator' }, perms }, t.adminTok);
    const m = (t.env.state.mails || []).filter((x) => x.to === email).pop(), code = /code: (\S+)/.exec(m.body)[1];
    return t.ok('auth.activate', { email, code, password: 'Worker123' }).token;
  };
  w.lotOf = (rm, loc = 'Floor:Resin') => t.ok('rm.stock.lots', { location: loc, rm_id: rm }, w.admin).lots[0];
  w.cons = (rm, kg, extra = {}, verify = true) => {
    const r = t.call('rm.cons.save', { request_id: rid(), header: { cons_date: day(), department: 'Resin', production_line: 'Line 1', shift: 'Shift A', production_cbm: 5, source_ref: '', run_id: '', note: '', ...extra }, lines: [{ lot_key: w.lotOf(rm).lot_key, qty: kg }] }, w.stores);
    assert.ok(r.ok, JSON.stringify(r)); const id = r.data.cons_id; t.ok('rm.cons.submit', { cons_id: id }, w.stores); if (verify) t.ok('rm.cons.verify', { cons_id: id }, w.plan); return id;
  };
  w.rc = (p = {}, tok = w.view) => t.ok('rm.rc.report', { mode: 'daily', date: day(), department: 'Resin', ...p }, tok);
  w.row = (rep, rm, loc = 'Floor:Resin') => rep.rows.find((r) => r.rm_id === rm && r.loc === loc);
  w.count = (map, o = {}) => t.call('rm.rc.ver.save', { request_id: rid(), date: o.date || day(), time: o.time || '00:00', location: o.loc || 'Floor:Resin', items: Object.entries(map).map(([rm, q]) => ({ rm_id: rm, unit: 'KG', qty: q })), submit: o.submit !== false, remarks: o.remarks || '' }, o.tok || w.stores);
  w.ledgerN = () => t.sheet('RM_Stock_Ledger').grid.length - 1;
  w.act = (name, p, tok = w.admin) => t.call(name, { request_id: rid(), ...p }, tok);
  w.flexScenario = () => { w.sup(w.FLEX, 1000); assert.ok(w.iss([{ material_id: w.FLEX, quantity: 500 }]).ok); assert.ok(w.ret(w.FLEX, 20).ok); w.consId = w.cons(w.FLEX, 450); return w; };
  return w;
}
/** The Flexi case: count 25 against an expected 30. */
function shortage(w) { w.flexScenario(); const r = w.count({ [w.FLEX]: 25 }); assert.ok(r.ok, JSON.stringify(r)); w.case = r.data.results[0].case_id; w.verId = r.data.verification_id; return w; }

test('R1 the 5 KG resin shortage, end to end: Resolve Variance → Incorrect Consumption Entry → 450 corrected to 455 → variance 0, history kept', () => {
  const w = mk(), t = w.t;
  // before any count: expected is 30, nothing is flagged, and the 30 KG left on the floor is NOT a discrepancy
  assert.equal(w.row(w.rc(), w.FLEX), undefined, 'nothing has happened to this material yet');
  w.flexScenario(); let rep = w.rc({ rm_id: w.FLEX }), row = w.row(rep, w.FLEX);
  assert.deepEqual([row.opening, row.issued, row.consumed, row.returned, row.adjustments, row.expected], [0, 500, 450, 20, 0, 30]);
  assert.equal(row.physical, null); assert.equal(row.variance, null, 'no count → no invented variance'); assert.equal(row.status, 'Not Verified'); assert.equal(rep.kpi.unresolved, 0);
  // count 25 KG
  const c = w.count({ [w.FLEX]: 25 }); assert.ok(c.ok, JSON.stringify(c)); const res = c.data.results[0];
  assert.deepEqual([res.expected, res.physical, res.variance, res.status], [30, 25, -5, 'Shortage']);
  rep = w.rc(); row = w.row(rep, w.FLEX); assert.deepEqual([row.expected, row.physical, row.variance, row.status], [30, 25, -5, 'Shortage']); assert.equal(rep.kpi.unresolved, 1);
  const caseId = res.case_id, g = t.ok('rm.rc.case.get', { case_id: caseId }, w.stores);
  const doc = g.correctable.find((d) => d.doc_id === w.consId); assert.ok(doc, 'the consumption is offered as the original transaction'); assert.equal(doc.qty, 450);
  // validation: reason, remarks, "Other"
  assert.equal(err(w.act('rm.rc.correct', { case_id: caseId, txn_key: doc.key, correct_qty: 455, remarks: 'x'.repeat(5) })).details[0].path, 'reason');
  assert.equal(err(w.act('rm.rc.correct', { case_id: caseId, txn_key: doc.key, correct_qty: 455, reason: 'Incorrect Consumption Entry' })).details[0].path, 'remarks');
  assert.equal(err(w.act('rm.rc.correct', { case_id: caseId, txn_key: doc.key, correct_qty: 455, reason: 'Other', remarks: 'ab' + 'c' })).details[0].path, 'remarks');
  // preview shows before / after and posts nothing
  const led0 = w.ledgerN(), pv = t.ok('rm.rc.preview', { case_id: caseId, method: 'CORRECT', txn_key: doc.key, correct_qty: 455 }, w.view);
  assert.deepEqual([pv.original_qty, pv.corrected_qty, pv.difference, pv.expected_before, pv.expected_after, pv.remaining_after], [450, 455, 5, 30, 25, 0]); assert.match(pv.outcome, /^Resolved/); assert.equal(w.ledgerN(), led0);
  // only an authorized user can post
  assert.equal(err(w.act('rm.rc.correct', { case_id: caseId, txn_key: doc.key, correct_qty: 455, reason: 'Incorrect Consumption Entry', remarks: 'Production confirmed 455 kg' }, w.stores)).code, 'FORBIDDEN');
  const post = w.act('rm.rc.correct', { case_id: caseId, txn_key: doc.key, correct_qty: 455, reason: 'Incorrect Consumption Entry', remarks: 'Production confirmed 455 kg, not 450' }); assert.ok(post.ok, JSON.stringify(post));
  assert.equal(post.data.status, 'Posted'); assert.equal(post.data.kase.status, 'Resolved'); assert.equal(w.ledgerN(), led0 + 1, 'exactly one new ledger row');
  rep = w.rc(); row = w.row(rep, w.FLEX);
  assert.deepEqual([row.consumed, row.expected, row.physical, row.variance, row.status], [455, 25, 25, 0, 'Resolved']); assert.match(row.resolution, /Consumption Corrected/);
  // the original consumption record and its ledger row are untouched; the correction is a separate linked row
  const led = t.sheet('RM_Stock_Ledger').grid, H = led[0], rows = led.slice(1).map((r) => Object.fromEntries(H.map((k, i) => [k, r[i]]))).filter((r) => r.doc_id === w.consId);
  assert.equal(rows.length, 2); assert.equal(rows[0].qty, 450); assert.equal(rows[1].qty, 5); assert.match(rows[1].movement_key, /^RCA-\d{4}-\d{4}:COR:1$/); assert.equal(rows[1].effective_date, rows[0].effective_date);
  // Material Stock reflects it: floor 25, consumed 455
  const st = t.ok('rm.st.report', { mode: 'daily', date: day(), location: 'Floor:Resin' }, w.view), sr = st.rows.find((r) => r.rm_id === w.FLEX); assert.deepEqual([sr.consumed, sr.closing], [455, 25]);
  // the correction cannot be applied twice
  assert.equal(err(w.act('rm.rc.correct', { case_id: caseId, txn_key: doc.key, correct_qty: 455, reason: 'Incorrect Consumption Entry', remarks: 'again' })).code, 'VALIDATION');
  assert.equal(w.ledgerN(), led0 + 1);
  // permanent audit
  const aud = t.sheet('Audit_Log').grid, AH = aud[0], logs = aud.slice(1).map((r) => Object.fromEntries(AH.map((k, i) => [k, r[i]]))).filter((r) => r.ref_type === 'Reconciliation');
  assert.ok(logs.some((l) => l.action === 'RECON_CASE_OPEN') && logs.some((l) => l.action === 'RECON_CORRECT') && logs.some((l) => l.action === 'PV_SUBMIT'));
  const lc = logs.find((l) => l.action === 'RECON_CORRECT'); assert.match(lc.reason, /Incorrect Consumption Entry/); assert.match(lc.reason, /admin|@/i); assert.match(lc.previous_value, /expected 30/); assert.match(lc.previous_value, /variance -5/);
  const full = t.ok('rm.rc.case.get', { case_id: caseId }, w.admin); assert.equal(full.actions.length, 1); assert.equal(full.actions[0].original_qty, 450); assert.equal(full.actions[0].corrected_qty, 455); assert.equal(full.actions[0].original_txn_ref, w.consId);
  assert.ok(full.audit.length >= 3); assert.equal(full.kase.original_variance, -5, 'the original discrepancy is kept');
});

test('R2 a count is blind: no expected quantity is sent while counting; it appears only after submission; blank is never zero', () => {
  const w = mk(), t = w.t; w.flexScenario();
  const items = t.ok('rm.rc.ver.items', { location: 'Floor:Resin' }, w.stores); assert.ok(items.items.some((i) => i.rm_id === w.FLEX)); assert.ok(items.items.every((i) => !('expected' in i) && !('balance' in i) && !('qty' in i)), 'no system quantity in the list');
  const d = t.call('rm.rc.ver.save', { request_id: rid(), date: day(), time: '00:00', location: 'Floor:Resin', items: [{ rm_id: w.FLEX, unit: 'KG', qty: 30 }, { rm_id: w.DURA, unit: 'KG', qty: '' }], submit: false }, w.stores); assert.ok(d.ok, JSON.stringify(d));
  const g = t.ok('rm.rc.ver.get', { verification_id: d.data.verification_id }, w.stores); assert.equal(g.items.length, 1, 'a blank is not counted, so it is not stored as zero'); assert.ok(!('expected' in g.items[0]) && !('variance' in g.items[0]), 'draft shows no expected');
  assert.equal(w.row(w.rc(), w.FLEX).status, 'Not Verified', 'a draft is never used to confirm a variance');
  const s = t.ok('rm.rc.ver.submit', { verification_id: d.data.verification_id }, w.stores); assert.equal(s.results[0].status, 'Matched');
  const g2 = t.ok('rm.rc.ver.get', { verification_id: d.data.verification_id }, w.stores); assert.equal(g2.items[0].expected, 30); assert.equal(g2.items[0].variance, 0);
  assert.equal(w.row(w.rc(), w.FLEX).status, 'Matched');
  assert.equal(err(t.call('rm.rc.ver.save', { request_id: rid(), verification_id: d.data.verification_id, date: day(), time: '00:00', location: 'Floor:Resin', items: [] }, w.stores)).code, 'VALIDATION', 'a submitted count is permanent');
});

test('R3 issued minus consumed is not a shortage; unused floor stock is expected stock', () => {
  const w = mk(); w.flexScenario(); const rep = w.rc({ rm_id: w.FLEX }), row = w.row(rep, w.FLEX);
  assert.equal(row.expected, 30); assert.equal(row.status, 'Not Verified'); assert.equal(rep.kpi.unresolved, 0, 'the 30 KG left on the floor is not flagged');
  assert.deepEqual(rep.kpi.issued, [{ unit: 'KG', qty: 500 }]); assert.deepEqual(rep.kpi.consumed, [{ unit: 'KG', qty: 450 }]); assert.deepEqual(rep.kpi.returned, [{ unit: 'KG', qty: 20 }]);
});

test('R4 consumption not yet verified is shown as "Consumption Reporting Pending", never estimated or deducted', () => {
  const w = mk(), t = w.t; w.sup(w.FLEX, 1000); w.iss([{ material_id: w.FLEX, quantity: 500 }]); w.ret(w.FLEX, 20); w.cons(w.FLEX, 400);
  w.cons(w.FLEX, 50, {}, false);   // submitted, awaiting verification
  let row = w.row(w.rc(), w.FLEX); assert.equal(row.consumed, 400, 'unverified consumption is not deducted'); assert.equal(row.expected, 80); assert.equal(row.pending_cons, 1);
  const r = w.count({ [w.FLEX]: 30 }); assert.equal(r.data.results[0].variance, -50);
  row = w.row(w.rc(), w.FLEX); assert.equal(row.status, 'Consumption Reporting Pending'); assert.equal(w.rc().kpi.unresolved, 0, 'not counted as a confirmed variance');
  const cid = r.data.results[0].case_id; const e = w.act('rm.rc.adjust', { case_id: cid, quantity: 50, reason: 'Material Wastage / Loss', remarks: 'try to write off' }); assert.equal(err(e).code, 'VALIDATION'); assert.match(err(e).message, /waiting for verification/);
  // once verified, the shortage disappears by itself (the count then matches)
  const pend = t.sheet('RM_Consumption').grid.slice(1).map((x) => x[0]).pop(); t.ok('rm.cons.verify', { cons_id: pend }, w.plan);
  row = w.row(w.rc(), w.FLEX); assert.deepEqual([row.expected, row.variance, row.status, row.pending_cons], [30, 0, 'Resolved', 0], 'the late report explained the difference, so the case closes itself with history kept');
});

test('R5 excess → authorized adjustment is partial then complete; over-adjusting and duplicates are refused', () => {
  const w = mk(), t = w.t; shortage(w);   // expected 30, counted 25
  const c2 = w.count({ [w.FLEX]: 40 }, { time: '00:01' }); const exCase = c2.data.results[0].case_id; assert.equal(c2.data.results[0].status, 'Excess');
  assert.equal(w.row(w.rc(), w.FLEX).physical, 40, 'the latest submitted count at the same cutoff date is used');
  const led = w.ledgerN(), body = { case_id: exCase, quantity: 4, reason: 'Unrecorded Material Return', remarks: 'Returned bag found' }, rq = rid();
  const a1 = t.call('rm.rc.adjust', { request_id: rq, ...body }, w.admin); assert.ok(a1.ok, JSON.stringify(a1)); assert.equal(a1.data.kase.status, 'Partially Resolved'); assert.equal(a1.data.kase.remaining, 6);
  const rp = t.call('rm.rc.adjust', { request_id: rq, ...body }, w.admin); assert.ok(rp.ok); assert.equal(rp.data.replay, true); assert.equal(w.ledgerN(), led + 1, 'the same request never posts twice');
  assert.equal(err(w.act('rm.rc.adjust', { ...body, quantity: 7 })).details[0].path, 'quantity');
  assert.equal(err(w.act('rm.rc.adjust', { ...body, quantity: 0 })).details[0].path, 'quantity');
  assert.equal(w.row(w.rc(), w.FLEX).status, 'Partially Resolved');
  const a2 = w.act('rm.rc.adjust', { ...body, quantity: 6 }); assert.ok(a2.ok); assert.equal(a2.data.kase.status, 'Resolved');
  const row = w.row(w.rc(), w.FLEX); assert.deepEqual([row.adjustments, row.expected, row.variance, row.status], [10, 40, 0, 'Resolved']);
  const H = t.sheet('RM_Stock_Ledger').grid[0], l = t.sheet('RM_Stock_Ledger').grid.slice(1).map((r) => Object.fromEntries(H.map((k, i) => [k, r[i]]))).filter((r) => r.movement_type === 'ADJUSTMENT');
  assert.equal(l.length, 2); assert.ok(l.every((x) => x.from_loc === 'Adjustment' && x.to_loc === 'Floor:Resin' && x.doc_type === 'Reconciliation'));
  assert.equal(w.company(), w.company(), 'sanity'); assert.equal(err(w.act('rm.rc.adjust', { ...body, quantity: 1 })).code, 'VALIDATION', 'a resolved case accepts nothing more');
  // the superseded 25 KG case is still on file
  assert.equal(t.ok('rm.rc.case.get', { case_id: w.case }, w.admin).kase.original_variance, -5);
});

test('R6 shortage adjustment removes stock from the location only, company stock falls, nothing else moves', () => {
  const w = mk(), t = w.t; shortage(w); const store0 = w.row(w.rc({ department: 'Store', location: 'Stores' }), w.FLEX, 'Stores');
  const company0 = t.ok('rm.st.report', { mode: 'daily', date: day() }, w.view).rows.find((r) => r.rm_id === w.FLEX).closing;
  const a = w.act('rm.rc.adjust', { case_id: w.case, quantity: 5, reason: 'Material Wastage / Loss', remarks: 'Spillage confirmed' }); assert.ok(a.ok, JSON.stringify(a)); assert.equal(a.data.kase.status, 'Resolved');
  const row = w.row(w.rc(), w.FLEX); assert.deepEqual([row.adjustments, row.expected], [-5, 25]);
  assert.equal(t.ok('rm.st.report', { mode: 'daily', date: day() }, w.view).rows.find((r) => r.rm_id === w.FLEX).closing, company0 - 5);
  assert.equal(w.row(w.rc({ department: 'Store', location: 'Stores' }), w.FLEX, 'Stores').expected, store0.expected, 'store untouched');
});

test('R7 incorrect issue: correcting 500 → 495 returns 5 KG to the store, issued reads 495, and the case resolves', () => {
  const w = mk(), t = w.t; shortage(w);
  const g = t.ok('rm.rc.case.get', { case_id: w.case }, w.admin), iss = g.correctable.find((d) => d.movement_type === 'ISSUE'); assert.ok(iss); assert.equal(iss.qty, 500);
  const storeBefore = w.row(w.rc({ department: 'Store' }), w.FLEX, 'Stores').expected;
  const r = w.act('rm.rc.correct', { case_id: w.case, txn_key: iss.key, correct_qty: 495, reason: 'Incorrect Material Issue', remarks: 'Only 495 kg was handed over' }); assert.ok(r.ok, JSON.stringify(r)); assert.equal(r.data.kase.status, 'Resolved');
  const row = w.row(w.rc(), w.FLEX); assert.deepEqual([row.issued, row.consumed, row.returned, row.expected, row.variance], [495, 450, 20, 25, 0]);
  assert.equal(w.row(w.rc({ department: 'Store' }), w.FLEX, 'Stores').expected, storeBefore + 5, 'the 5 KG is back in the store');
  const co = t.ok('rm.st.report', { mode: 'daily', date: day() }, w.view).rows.find((x) => x.rm_id === w.FLEX); assert.equal(co.closing, 1000 - 450, 'an internal issue correction never changes company stock');
  assert.ok(t.ok('rm.st.report', { mode: 'daily', date: day() }, w.view).rows.every((x) => x.reconciled));
});

test('R8 missing transaction is recorded in the normal workflow and then linked; it cannot be linked twice or when it does not help', () => {
  const w = mk(), t = w.t; shortage(w);   // 5 KG short
  assert.equal(err(w.act('rm.rc.link', { case_id: w.case, txn_ref: w.consId, reason: 'Incorrect Consumption Entry', remarks: 'link old record' }, w.stores)).details[0].path, 'txn_ref', 'a transaction that was already on file is not a missing one');
  const miss = w.cons(w.FLEX, 5);   // the forgotten consumption, recorded now through the normal verified workflow
  assert.equal(w.row(w.rc(), w.FLEX).status, 'Resolved', 'recording it in the normal workflow already brings expected stock to the count');
  const bad = w.act('rm.rc.link', { case_id: w.case, txn_ref: 'NOPE-1', reason: 'Incorrect Consumption Entry', remarks: 'unknown ref' }, w.stores); assert.equal(err(bad).details[0].path, 'txn_ref');
  const ok = w.act('rm.rc.link', { case_id: w.case, txn_ref: miss, reason: 'Incorrect Consumption Entry', remarks: 'Forgotten report entered' }, w.stores); assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(ok.data.kase.status, 'Resolved'); assert.equal(w.ledgerN() > 0, true);
  const act = t.ok('rm.rc.case.get', { case_id: w.case }, w.admin).actions[0]; assert.equal(act.method, 'Record Missing Transaction'); assert.equal(act.correcting_txn_ref, miss); assert.equal(act.posted_qty, 5);
  const row = w.row(w.rc(), w.FLEX); assert.deepEqual([row.consumed, row.expected, row.status], [455, 25, 'Resolved']);
  const c2 = w.count({ [w.FLEX]: 20 }, { time: '00:02' }).data.results[0].case_id; assert.equal(err(w.act('rm.rc.link', { case_id: c2, txn_ref: miss, reason: 'Incorrect Consumption Entry', remarks: 'again' }, w.stores)).details[0].path, 'txn_ref');
});

test('R9 physical recount: no stock change; a matching recount resolves, a differing one supersedes with a new case', () => {
  const w = mk(), t = w.t; shortage(w); const led = w.ledgerN();
  const rc = w.act('rm.rc.recount', { case_id: w.case, remarks: 'Counter thinks the drum was miscounted' }, w.stores); assert.ok(rc.ok, JSON.stringify(rc)); assert.equal(w.ledgerN(), led, 'a recount request changes no stock');
  assert.equal(w.act('rm.rc.recount', { case_id: w.case, remarks: 'again please' }, w.stores).data.verification_id, rc.data.verification_id, 'one open recount per case');
  const g = t.ok('rm.rc.ver.get', { verification_id: rc.data.verification_id }, w.stores); assert.equal(g.header.recount_of, w.verId); assert.equal(g.header.status, 'Draft');
  const sv = t.call('rm.rc.ver.save', { request_id: rid(), verification_id: rc.data.verification_id, date: day(), time: '00:03', location: 'Floor:Resin', items: [{ rm_id: w.FLEX, unit: 'KG', qty: 30 }], submit: true }, w.stores); assert.ok(sv.ok, JSON.stringify(sv)); assert.equal(sv.data.results[0].status, 'Matched');
  const c = t.ok('rm.rc.case.get', { case_id: w.case }, w.admin).kase; assert.equal(c.status, 'Resolved'); assert.match(c.resolution, /Recount Matched/); assert.equal(c.original_variance, -5);
  // a recount that still differs
  const w2 = mk(); shortage(w2); const r2 = w2.act('rm.rc.recount', { case_id: w2.case, remarks: 'Please recount the drums' }, w2.stores);
  const s2 = w2.t.call('rm.rc.ver.save', { request_id: rid(), verification_id: r2.data.verification_id, date: day(), time: '00:03', location: 'Floor:Resin', items: [{ rm_id: w2.FLEX, unit: 'KG', qty: 27 }], submit: true }, w2.stores);
  assert.equal(s2.data.results[0].variance, -3); const nc = s2.data.results[0].case_id; assert.ok(nc && nc !== w2.case);
  const old = w2.t.ok('rm.rc.case.get', { case_id: w2.case }, w2.admin).kase; assert.equal(old.status, 'Superseded'); assert.equal(old.superseded_by, nc); assert.equal(w2.t.ok('rm.rc.case.get', { case_id: nc }, w2.admin).kase.parent_case, w2.case);
});

test('R10 duplicates and atomicity: the same correction posts once; an impossible one posts nothing and leaves balances unchanged', () => {
  const w = mk(), t = w.t; shortage(w); const doc = t.ok('rm.rc.case.get', { case_id: w.case }, w.admin).correctable.find((d) => d.doc_id === w.consId);
  const body = { case_id: w.case, txn_key: doc.key, correct_qty: 455, reason: 'Incorrect Consumption Entry', remarks: 'confirmed' }, rq = rid(), led = w.ledgerN();
  assert.ok(t.call('rm.rc.correct', { request_id: rq, ...body }, w.admin).ok); const rp = t.call('rm.rc.correct', { request_id: rq, ...body }, w.admin); assert.equal(rp.data.replay, true); assert.equal(w.ledgerN(), led + 1);
  // an impossible correction: consume 5000 KG more than the floor holds
  const w2 = mk(); shortage(w2); const d2 = w2.t.ok('rm.rc.case.get', { case_id: w2.case }, w2.admin).correctable.find((d) => d.doc_id === w2.consId), l2 = w2.ledgerN(), before = JSON.stringify(w2.rc().rows);
  const e = w2.act('rm.rc.correct', { case_id: w2.case, txn_key: d2.key, correct_qty: 9000, reason: 'Incorrect Consumption Entry', remarks: 'too much' }); assert.equal(err(e).code, 'VALIDATION');
  assert.equal(w2.ledgerN(), l2); assert.equal(JSON.stringify(w2.rc().rows), before, 'balances unchanged');
  const acts = w2.t.ok('rm.rc.case.get', { case_id: w2.case }, w2.admin).actions; assert.ok(acts.every((a) => a.status !== 'Posted'), 'no action is recorded as posted');
  assert.equal(err(w2.act('rm.rc.correct', { case_id: w2.case, txn_key: d2.key, correct_qty: -4, reason: 'Incorrect Consumption Entry', remarks: 'neg' })).details[0].path, 'correct_qty');
  assert.equal(err(w2.act('rm.rc.correct', { case_id: w2.case, txn_key: 'x|y', correct_qty: 455, reason: 'Incorrect Consumption Entry', remarks: 'nokey' })).details[0].path, 'txn_key');
});

test('R11 server-side permissions: Stores counts but cannot post stock; Viewer only reads; grants are per action; audit is Admin only', () => {
  const w = mk(), t = w.t; shortage(w);
  assert.ok(t.ok('rm.rc.report', { mode: 'daily', date: day() }, w.view)); assert.equal(err(t.call('rm.rc.ver.save', { request_id: rid(), date: day(), time: '00:00', location: 'Floor:Resin', items: [] }, w.view)).code, 'FORBIDDEN');
  for (const a of ['rm.rc.correct', 'rm.rc.adjust']) assert.equal(err(t.call(a, { request_id: rid(), case_id: w.case }, w.stores)).code, 'FORBIDDEN', a);
  assert.equal(err(t.call('rm.rc.audit', {}, w.stores)).code, 'FORBIDDEN'); assert.ok(t.ok('rm.rc.audit', {}, w.admin).rows.length >= 2);
  assert.equal(err(t.call('rm.rc.report', { mode: 'daily', date: day() }, w.sales)).code, 'FORBIDDEN', 'Sales role cannot open reconciliation');
  const viewer = w.grant('Rec Viewer', 'rv@vgs.test', { 'rm.recon': 'v' }); assert.ok(t.ok('rm.rc.report', { mode: 'daily', date: day() }, viewer));
  assert.equal(err(t.call('rm.rc.export', {}, viewer)).code, 'FORBIDDEN', 'export needs its own grant'); assert.equal(err(t.call('rm.rc.ver.save', { request_id: rid() }, viewer)).code, 'FORBIDDEN');
  const adj = w.grant('Rec Adjuster', 'ra@vgs.test', { 'rm.recon': 'v', 'rm.recon.adjust': 'e' });
  assert.equal(err(t.call('rm.rc.correct', { request_id: rid(), case_id: w.case }, adj)).code, 'FORBIDDEN', 'adjust grant does not allow correcting transactions');
  const ok = t.call('rm.rc.adjust', { request_id: rid(), case_id: w.case, quantity: 5, reason: 'Material Wastage / Loss', remarks: 'authorized loss' }, adj); assert.ok(ok.ok, JSON.stringify(ok));
  const maker = w.grant('Rec Counter', 'rk@vgs.test', { 'rm.recon': 'v', 'rm.recon.verify': 'ce' }); assert.ok(t.call('rm.rc.ver.save', { request_id: rid(), date: day(), time: '00:00', location: 'Floor:Resin', items: [{ rm_id: w.FLEX, unit: 'KG', qty: 25 }], submit: true }, maker).ok);
  const onlyV = w.grant('Rec Drafter', 'rd@vgs.test', { 'rm.recon': 'v', 'rm.recon.verify': 'c' }); const dr = t.call('rm.rc.ver.save', { request_id: rid(), date: day(), time: '00:00', location: 'Floor:Resin', items: [{ rm_id: w.FLEX, unit: 'KG', qty: 25 }], submit: true }, onlyV);
  assert.ok(dr.ok); assert.equal(dr.data.status, 'Draft', 'create-only users can save a draft but cannot submit it');
  assert.equal(err(t.call('rm.rc.ver.submit', { verification_id: dr.data.verification_id }, onlyV)).code, 'FORBIDDEN');
});

test('R12 periods: daily / monthly / custom; only a count at the report cutoff window is used; historical count is compared with the balance of ITS OWN cutoff', () => {
  const w = mk(), t = w.t; w.sup(w.FLEX, 100, day(-6)); w.iss([{ material_id: w.FLEX, quantity: 60 }], { issue_date: day(-5) }, w.admin);   // floor 60 since day-5
  const hc = w.count({ [w.FLEX]: 55 }, { date: day(-4) }); assert.equal(hc.data.results[0].variance, -5);
  w.cons(w.FLEX, 10);   // today: floor now 50, so today's balance differs from the historical one
  const oldRep = w.rc({ date: day(-4) }), r0 = w.row(oldRep, w.FLEX); assert.deepEqual([r0.expected, r0.physical, r0.variance, r0.status], [60, 55, -5, 'Shortage']);
  const today = w.row(w.rc(), w.FLEX); assert.equal(today.physical, null, 'a count from four days ago is not compared with today\'s balance'); assert.equal(today.status, 'Not Verified');
  const cu = w.rc({ mode: 'custom', from: day(-6), to: day() }), r1 = w.row(cu, w.FLEX); assert.equal(r1.physical, 55); assert.equal(r1.expected, 50, 'custom range closes today'); assert.equal(r1.expected_at_count, 60); assert.equal(r1.variance, -5, 'variance is against the balance at the count cutoff');
  const mo = w.rc({ mode: 'monthly', month: day().slice(0, 7) }); assert.ok(mo.period.in_progress); assert.equal(w.row(mo, w.FLEX).expected, 50);
  assert.equal(err(t.call('rm.rc.report', { mode: 'custom', from: day(), to: day(-2) }, w.view)).details[0].path, 'to'); assert.equal(err(t.call('rm.rc.report', { mode: 'daily', date: day(2) }, w.view)).code, 'VALIDATION');
  assert.equal(err(t.call('rm.rc.report', { mode: 'daily', date: day(), department: 'Resin', location: 'Stores' }, w.view)).details[0].path, 'location', 'a department and a location that do not belong together');
  assert.equal(w.row(w.rc({ date: day(-5) }), w.FLEX).status, 'Not Verified', 'before the count date');
});

test('R13 a back-dated correction recalculates the historical report; the posting timestamp is kept', () => {
  const w = mk(), t = w.t; w.sup(w.FLEX, 100, day(-6)); w.iss([{ material_id: w.FLEX, quantity: 60 }], { issue_date: day(-5) }, w.admin);
  w.cons(w.FLEX, 20, { cons_date: day(-4) });   // floor 40 at day-4
  const c = w.count({ [w.FLEX]: 35 }, { date: day(-3) }).data.results[0]; assert.equal(c.variance, -5);
  const doc = t.ok('rm.rc.case.get', { case_id: c.case_id }, w.admin).correctable.find((d) => d.doc_type === 'Consumption');
  assert.equal(w.row(w.rc({ date: day(-3) }), w.FLEX).expected, 40);
  assert.ok(w.act('rm.rc.correct', { case_id: c.case_id, txn_key: doc.key, correct_qty: 25, reason: 'Incorrect Consumption Entry', remarks: 'Report corrected' }).ok);
  const rep = w.rc({ date: day(-3) }), row = w.row(rep, w.FLEX); assert.deepEqual([row.expected, row.variance, row.status], [35, 0, 'Resolved'], 'history was recalculated');
  const H = t.sheet('RM_Stock_Ledger').grid[0], last = Object.fromEntries(H.map((k, i) => [k, t.sheet('RM_Stock_Ledger').grid.slice(-1)[0][i]]));
  assert.equal(last.effective_date, day(-4), 'dated as the original'); assert.equal(String(last.timestamp).slice(0, 10), day(), 'posted today');
});

test('R14 specifications stay separate; units are never added; location and category filters', () => {
  const w = mk(), t = w.t; w.sup(w.FLEX, 100); w.iss([{ material_id: w.FLEX, quantity: 50 }]);
  const rep = w.rc({ department: 'Resin' }), ids = rep.rows.map((r) => r.rm_id); assert.ok(ids.includes(w.DURA) && ids.includes(w.REG) && ids.includes(w.FLEX), 'one row per variant');
  assert.notEqual(w.row(rep, w.DURA).expected, w.row(rep, w.REG).expected);
  assert.ok(rep.kpi.issued.every((x) => x.unit && typeof x.qty === 'number') && rep.kpi.issued.length === 1, 'single unit here');
  const only = w.rc({ rm_id: w.REG }); assert.deepEqual(only.rows.map((r) => r.rm_id), [w.REG]);
  const cat = w.rc({ category: 'Glue' }); assert.ok(cat.rows.length >= 1 && cat.rows.every((r) => r.rm_id === w.GLUE || r.category === 'Glue'));
  const all = t.ok('rm.rc.report', { mode: 'daily', date: day() }, w.view); assert.ok(all.groups.length >= 2 && all.groups.every((g) => g.loc), 'All locations lists each location separately'); assert.equal(all.groups.find((g) => g.dept === 'Store').kind, 'store');
  assert.equal(err(t.call('rm.rc.report', { mode: 'daily', date: day(), department: 'Nope' }, w.view)).details[0].path, 'department');
  const q = w.rc({ q: 'Flexi' }); assert.deepEqual(q.rows.map((r) => r.rm_id), [w.FLEX], 'search by name / specification');
});

test('R15 Department Summary and Variance Analysis', () => {
  const w = mk(), t = w.t; shortage(w); w.count({ [w.DURA]: 1000 }, { time: '00:01' });   // matched
  const sum = t.ok('rm.rc.dept', { mode: 'daily', date: day() }, w.view), r = sum.rows.find((x) => x.dept === 'Resin'); assert.equal(r.verified, 2); assert.equal(r.matched, 1); assert.equal(r.shortages, 1); assert.equal(r.last_verification, day()); assert.ok(sum.rows.find((x) => x.dept === 'Cutting'));
  const va = t.ok('rm.rc.variances', {}, w.view); assert.equal(va.counts.shortages, 1); assert.equal(va.rows.length, 1);
  assert.ok(w.act('rm.rc.investigate', { case_id: w.case, remarks: 'Production lead is checking batch sheets' }, w.stores).ok);
  const va2 = t.ok('rm.rc.variances', {}, w.view); assert.equal(va2.counts.pending, 1); assert.equal(va2.counts.shortages, 0); assert.equal(w.row(w.rc(), w.FLEX).status, 'Pending Investigation');
  assert.equal(t.ok('rm.rc.variances', { status: 'Pending Investigation' }, w.view).rows.length, 1); assert.equal(t.ok('rm.rc.variances', { department: 'Cutting' }, w.view).rows.length, 0);
  assert.ok(w.act('rm.rc.adjust', { case_id: w.case, quantity: 5, reason: 'Material Wastage / Loss', remarks: 'confirmed loss' }).ok);
  const va3 = t.ok('rm.rc.variances', { reason: 'Material Wastage / Loss' }, w.view); assert.equal(va3.counts.resolved, 1); assert.equal(va3.rows.length, 1);
  assert.equal(err(t.call('rm.rc.variances', { from: day(), to: day(-3) }, w.view)).details[0].path, 'to');
  assert.equal(err(w.act('rm.rc.investigate', { case_id: w.case, remarks: 'late' }, w.stores)).code, 'VALIDATION', 'a resolved case cannot be reopened');
});

test('R16 verification validation: future date/time, duplicate material, bad unit, bad quantity', () => {
  const w = mk(), t = w.t; w.flexScenario();
  const sv = (items, o = {}) => t.call('rm.rc.ver.save', { request_id: rid(), date: day(), time: '00:00', location: 'Floor:Resin', items, ...o }, w.stores);
  assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'KG', qty: 1 }], { date: day(1) })).details[0].path, 'date');
  assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'KG', qty: 1 }], { time: '25:99' })).details[0].path, 'time');
  assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'KG', qty: 1 }], { time: '23:59', date: day() })).details[0].path, 'time', 'cutoff cannot be later than now');
  assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'KG', qty: 1 }, { rm_id: w.FLEX, unit: 'KG', qty: 2 }])).code, 'VALIDATION');
  assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'Litre', qty: 1 }])).code, 'VALIDATION');
  assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'KG', qty: -3 }])).code, 'VALIDATION'); assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'KG', qty: 'abc' }])).code, 'VALIDATION'); assert.equal(err(sv([{ rm_id: 'RM-NOPE', unit: 'KG', qty: 1 }])).code, 'VALIDATION');
  assert.equal(err(sv([{ rm_id: w.FLEX, unit: 'KG', qty: 1 }], { location: 'Floor:Nowhere' })).details[0].path, 'location');
  const empty = sv([]); assert.ok(empty.ok); assert.equal(err(t.call('rm.rc.ver.submit', { verification_id: empty.data.verification_id }, w.stores)).details[0].path, 'items');
  assert.ok(sv([{ rm_id: w.FLEX, unit: 'KG', qty: 0 }]).ok, 'zero is a valid count');
  const rq = rid(), a = t.call('rm.rc.ver.save', { request_id: rq, date: day(), time: '00:00', location: 'Floor:Resin', items: [] }, w.stores), b = t.call('rm.rc.ver.save', { request_id: rq, date: day(), time: '00:00', location: 'Floor:Resin', items: [] }, w.stores); assert.equal(a.data.verification_id, b.data.verification_id);
});

test('R17 store location: a store count reconciles with the store formula; zero physical stock is a shortage, not "not verified"', () => {
  const w = mk(), t = w.t; w.sup(w.FLEX, 100); const stores = w.row(w.rc({ department: 'Store' }), w.FLEX, 'Stores'); assert.equal(stores.expected, 100);
  const r = w.count({ [w.FLEX]: 0 }, { loc: 'Stores' }); assert.equal(r.data.results[0].variance, -100); assert.equal(r.data.results[0].status, 'Shortage');
  const row = w.row(w.rc({ department: 'Store' }), w.FLEX, 'Stores'); assert.deepEqual([row.physical, row.variance, row.status], [0, -100, 'Shortage']);
  assert.ok(w.act('rm.rc.adjust', { case_id: r.data.results[0].case_id, quantity: 100, reason: 'Material Wastage / Loss', remarks: 'store write-off approved' }).ok);
  assert.equal(w.row(w.rc({ department: 'Store' }), w.FLEX, 'Stores').status, 'Resolved');
});

test('R18 reconciliation never touches Sales, and reporting reads never write', () => {
  const w = mk(), t = w.t; w.flexScenario(); const before = snap(t, SALES_TABS), led = w.ledgerN();
  for (let i = 0; i < 3; i++) { w.rc(); t.ok('rm.rc.dept', { mode: 'daily', date: day() }, w.view); t.ok('rm.rc.variances', {}, w.view); }
  assert.equal(w.ledgerN(), led); const r = w.count({ [w.FLEX]: 25 }); w.act('rm.rc.adjust', { case_id: r.data.results[0].case_id, quantity: 5, reason: 'Material Wastage / Loss', remarks: 'loss' });
  assert.equal(snap(t, SALES_TABS), before, 'Sales tables unchanged'); assert.equal(t.ok('rm.rc.export', { kind: 'export', tab: 'report', summary: 'x' }, w.view).ok, true);
});

test('R19 the Phase 5 stock report and reconciliation always agree (one ledger, one engine)', () => {
  const w = mk(), t = w.t; shortage(w); w.act('rm.rc.adjust', { case_id: w.case, quantity: 5, reason: 'Material Wastage / Loss', remarks: 'loss' });
  for (const loc of ['Floor:Resin', 'Stores']) {
    const st = t.ok('rm.st.report', { mode: 'daily', date: day(), location: loc }, w.view), rc = t.ok('rm.rc.report', { mode: 'daily', date: day(), location: loc }, w.view);
    for (const r of rc.rows) { const s = st.rows.find((x) => x.rm_id === r.rm_id && x.unit === r.unit); assert.ok(s, r.rm_id); assert.deepEqual([r.opening, r.issued, r.consumed, r.returned, r.adjustments, r.expected], [s.opening, s.issued, s.consumed, s.returned, s.adjustments, s.closing], loc + ' ' + r.rm_id); }
  }
});
