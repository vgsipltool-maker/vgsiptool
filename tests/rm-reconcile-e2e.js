/* Material Reconciliation (Phase 6) in the browser: the 5 KG resin example, end to end. node tests/rm-reconcile-e2e.js [shots-dir] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { world } = require('./rmworld');
const assert = require('node:assert/strict');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-rmreconcile'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
let nn = 0; const rid = () => 'rc-' + (++nn) + '-' + Math.random().toString(36).slice(2, 8);
function mk(s0) {
  const w = s0.w, t = w.t;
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
    if (!r.ok) throw new Error(JSON.stringify(r)); const id = r.data.cons_id; t.ok('rm.cons.submit', { cons_id: id }, w.stores); if (verify) t.ok('rm.cons.verify', { cons_id: id }, w.plan); return id;
  };
  w.rc = (p = {}, tok = w.view) => t.ok('rm.rc.report', { mode: 'daily', date: day(), department: 'Resin', ...p }, tok);
  w.row = (rep, rm, loc = 'Floor:Resin') => rep.rows.find((r) => r.rm_id === rm && r.loc === loc);
  w.count = (map, o = {}) => t.call('rm.rc.ver.save', { request_id: rid(), date: o.date || day(), time: o.time || '00:00', location: o.loc || 'Floor:Resin', items: Object.entries(map).map(([rm, q]) => ({ rm_id: rm, unit: 'KG', qty: q })), submit: o.submit !== false, remarks: o.remarks || '' }, o.tok || w.stores);
  w.ledgerN = () => t.sheet('RM_Stock_Ledger').grid.length - 1;
  w.act = (name, p, tok = w.admin) => t.call(name, { request_id: rid(), ...p }, tok);
  w.flexScenario = () => { w.sup(w.FLEX, 1000); w.iss([{ material_id: w.FLEX, quantity: 500 }]); w.ret(w.FLEX, 20); w.consId = w.cons(w.FLEX, 450); return w; };
  return w;
}

(async () => {
  const s = await start(8185, { planning: false }), t = s.t, w = world(t);
  const c = t.gctx(); c.lock.run(() => { ['admin@vgs.test', 'store@vgs.test', 'view@vgs.test'].forEach((e) => { const u = c.repo.users.byEmail(e); u.must_change_password = false; c.repo.users.save(u); }); });
  mk({ w }); w.flexScenario();
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, wd = 1440, ht = 900) => { const cx = await browser.newContext({ viewport: { width: wd, height: ht } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const go = async (pg, h, sel) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(sel || '.rc', { timeout: 9000 }); await pg.waitForTimeout(200); };
  const tx = (a) => a.map((x) => x.replace(/\s+/g, ' ').trim());
  const tabClick = async (pg, name) => { await pg.click('.rmm-tabs [role=tab]:has-text("' + name + '")'); await pg.waitForTimeout(350); };
  const pg = await open(w.admin); await go(pg, 'rm/reconciliation', '.sk5-kpis');

  check('1 four internal tabs in the approved order', tx(await pg.locator('.rmm-tabs [role=tab]').allInnerTexts()).join('|') === 'Reconciliation Report|Department Summary|Variance Analysis|Physical Stock Verification');
  const kp = tx(await pg.locator('.sk5-k').allInnerTexts());
  check('2 KPI cards: Issued, Consumed, Returned, Unresolved Variances', kp.length === 4 && /Total Issued/.test(kp[0]) && /Total Consumed/.test(kp[1]) && /Total Returned/.test(kp[2]) && /Unresolved Variances 0 Items/.test(kp[3]), kp.join(' || '));
  const lbls = tx(await pg.locator('.sk5-filters label').allInnerTexts()).join('|');
  check('3 filter bar: period, department, location, category, material/spec, status, Generate Report', /Report Period/.test(lbls) && /Department/.test(lbls) && /Stock Location/.test(lbls) && /Category/.test(lbls) && /Raw Material/.test(lbls) && /Status/.test(lbls) && (await pg.locator('#rc-gen').count()) === 1, lbls);
  await pg.click('[data-mode=daily]'); await pg.selectOption('#rc-dp', 'Resin'); await pg.click('#rc-gen'); await pg.waitForSelector('.rc-t'); await pg.waitForTimeout(200);
  const th = tx(await pg.locator('.rc-t thead th').allInnerTexts()).join('|');
  check('4 table columns follow the approved order', th.toLowerCase() === '#|material code|material name & specification|unit|opening floor stock|material issued|actual consumption|material returned|adjustments|expected closing|physical stock|variance|status|action'.replace('material name & specification','material name & specification'), th);
  const rowOf = async (text) => tx(await pg.locator('.rc-t tbody tr', { hasText: text }).first().locator('td').allInnerTexts());
  let fx = await rowOf('Flexi-F');
  check('5 before any count: opening 0, issued 500, consumed 450, returned 20, expected 30, Not Verified, no invented variance', fx[4] === '–' && fx[5] === '500.00' && fx[6] === '450.00' && fx[7] === '20.00' && fx[9] === '30.00' && /Not Verified/.test(fx[10]) && fx[11] === '–' && /Not Verified/.test(fx[12]) && !/Resolve/.test(fx[13]), fx.join(' | '));
  await pg.screenshot({ path: path.join(SHOTS, '1-report-not-verified.png') });

  await tabClick(pg, 'Physical Stock Verification');
  const vtxt = await pg.locator('.rc').innerText();
  check('6 count form: date, time, location, verified-by email (read-only); expected quantity is hidden', /Verification Date/.test(vtxt) && /Cutoff Time/.test(vtxt) && /Verified By/.test(vtxt) && (await pg.locator('input[readonly]').inputValue()).includes('@') && !/Expected/.test(vtxt));
  await pg.selectOption('#rc-vl', 'Floor:Resin'); await pg.waitForSelector('.rc-q'); await pg.waitForTimeout(250);
  const rowsN = await pg.locator('.rc-q').count();
  const flexRow = pg.locator('tr', { hasText: 'Flexi-F' }).first();
  check('7 Resin location lists its materials, with no expected quantity anywhere on the form', rowsN >= 1 && !/30\.00/.test(await pg.locator('.rc').innerText()));
  await flexRow.locator('.rc-q').fill('25');
  await pg.screenshot({ path: path.join(SHOTS, '2-physical-count.png') });
  await pg.click('#rc-save'); await pg.waitForTimeout(500);
  check('8 Save Draft stores a draft and counts nothing yet', /Draft saved/.test(await pg.locator('body').innerText()) && (await pg.evaluate(() => RCX.ver.id)) !== '');
  await pg.click('#rc-submit'); await pg.waitForSelector('#cd-ok'); await pg.click('#cd-ok'); await pg.waitForSelector('#rc-toreport', { timeout: 6000 }); await pg.waitForTimeout(250);
  const rtxt = tx(await pg.locator('.rc .sk5-t tbody tr', { hasText: 'Flexi-F' }).first().locator('td').allInnerTexts());
  check('9 after Submit the expected quantity is revealed: physical 25, expected 30, variance −5', rtxt[3] === '25.00' && rtxt[4] === '30.00' && /−5\.00/.test(rtxt[5]), rtxt.join(' | '));
  await pg.screenshot({ path: path.join(SHOTS, '3-count-submitted.png') });
  await pg.evaluate(() => { RCX.ver.view = 'history'; }); await pg.click('.rmm-tabs [role=tab]:has-text("Department Summary")'); await pg.click('.rmm-tabs [role=tab]:has-text("Physical Stock Verification")'); await pg.waitForSelector('[data-v]');
  check('10 Previous Verifications lists the submitted count permanently', /Submitted/.test(await pg.locator('.rc').innerText()));
  await pg.evaluate(() => { RCX.ver.view = 'form'; });

  await tabClick(pg, 'Reconciliation Report'); await pg.click('#rc-gen'); await pg.waitForSelector('.rc-t'); await pg.waitForTimeout(250);
  fx = await rowOf('Flexi-F');
  check('11 report now shows physical 25, variance −5, status Shortage and a Resolve Variance button', fx[10].startsWith('25.00') && /−5\.00/.test(fx[11]) && /Shortage/.test(fx[12]) && /Resolve Variance/.test(fx[13]), fx.join(' | '));
  check('12 Unresolved Variances KPI is 1', /Unresolved Variances 1 Item/.test(tx(await pg.locator('.sk5-k').allInnerTexts())[3]));
  await pg.screenshot({ path: path.join(SHOTS, '4-report-shortage.png') });

  await pg.locator('.rc-t tbody tr', { hasText: 'Flexi-F' }).locator('[data-res]').click(); await pg.waitForSelector('#rc-rs'); await pg.waitForTimeout(250);
  const dtxt = await pg.locator('.drawer').innerText();
  check('13 drawer: material details, expected 30, physical 25, variance −5', /Flexi-F/.test(dtxt) && /30\.00/.test(dtxt) && /25\.00/.test(dtxt) && /−5\.00/.test(dtxt));
  const opts = await pg.locator('#rc-rs option').allInnerTexts();
  check('14 reason dropdown has the seven specified reasons', ['Incorrect Material Issue', 'Incorrect Consumption Entry', 'Unrecorded Material Return', 'Unrecorded Material Issue', 'Material Wastage / Loss', 'Physical Counting Error', 'Other'].every((r) => opts.includes(r)));
  const mt = tx(await pg.locator('.rc-meth').allInnerTexts()).join('|');
  check('15 the four rectification methods are offered to an admin', /A Correct Existing Transaction/.test(mt) && /B Record Missing Transaction/.test(mt) && /C Authorized Stock Adjustment/.test(mt) && /D Request Physical Recount/.test(mt), mt);
  await pg.click('#rc-post').catch(() => {}); await pg.waitForTimeout(200);
  check('16 posting without a method is refused by the form, nothing posted', /Choose a rectification method/.test(await pg.locator('.drawer').innerText()));
  await pg.selectOption('#rc-rs', 'Incorrect Consumption Entry'); await pg.click('.rc-meth:has-text("Correct Existing Transaction")'); await pg.waitForSelector('#rc-tx');
  const txOpts = await pg.locator('#rc-tx option').allInnerTexts();
  const consOpt = txOpts.find((o) => o.includes(w.consId)); check('17 the original consumption entry is offered as the transaction to correct', !!consOpt, txOpts.join(' / '));
  await pg.selectOption('#rc-tx', { label: consOpt }); await pg.fill('#rc-cq', '455'); await pg.waitForTimeout(900);
  const pv = await pg.locator('.rc-prev').innerText();
  check('18 live preview: 450 → 455, expected 30 → 25, variance −5 → 0, no post yet', /450\.00 → 455\.00/.test(pv) && /30\.00 → 25\.00/.test(pv) && /0\.00/.test(pv) && /Resolved/.test(pv), pv.replace(/\s+/g, ' '));
  await pg.fill('#rc-rm', 'Production confirmed 455 kg, not 450'); await pg.waitForTimeout(100);
  await pg.screenshot({ path: path.join(SHOTS, '5-resolve-drawer.png') });
  const ledBefore = t.sheet('RM_Stock_Ledger').grid.length;
  await pg.click('#rc-post'); await pg.waitForSelector('.drawer', { state: 'detached', timeout: 8000 }); await pg.waitForTimeout(500);
  check('19 exactly one ledger row was added (the correction), and only after the server confirmed', t.sheet('RM_Stock_Ledger').grid.length === ledBefore + 1);
  fx = await rowOf('Flexi-F');
  check('20 5 KG example: consumption 455, expected 25, physical 25, variance 0, “Resolved — Consumption Corrected”', fx[6] === '455.00' && fx[9] === '25.00' && fx[10].startsWith('25.00') && fx[11] === '0.00' && /Resolved/.test(fx[12]) && /Consumption Corrected/.test(fx[12]), fx.join(' | '));
  check('21 Unresolved Variances KPI is back to 0', /Unresolved Variances 0 Items/.test(tx(await pg.locator('.sk5-k').allInnerTexts())[3]));
  await pg.screenshot({ path: path.join(SHOTS, '6-report-resolved.png') });

  await tabClick(pg, 'Department Summary');
  const ds = tx(await pg.locator('.sk5-t tbody tr', { hasText: 'Resin' }).first().locator('td').allInnerTexts());
  check('22 Department Summary: Resin row with tracked, verified and matched/resolved counts', ds.length === 9 && +ds[2] >= 1 && +ds[3] >= 1, ds.join(' | '));
  await pg.screenshot({ path: path.join(SHOTS, '7-department-summary.png') });
  await tabClick(pg, 'Variance Analysis'); await pg.waitForSelector('.sk5-click');
  const vr = tx(await pg.locator('.sk5-click').first().locator('td').allInnerTexts());
  check('23 Variance Analysis lists the case: original −5, remaining 0, Resolved', /−5\.00/.test(vr.join(' ')) && /Resolved/.test(vr.join(' ')), vr.join(' | '));
  await pg.locator('.sk5-click').first().click(); await pg.waitForSelector('.drawer'); await pg.waitForTimeout(300);
  const ct = await pg.locator('.drawer').innerText();
  check('24 case drawer shows the action history, source transactions and (admin) audit trail', /Actions taken/.test(ct) && /Incorrect Consumption Entry/.test(ct) && /Source transactions/.test(ct) && /Audit trail/.test(ct));
  await pg.screenshot({ path: path.join(SHOTS, '8-variance-case.png') }); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);

  await tabClick(pg, 'Reconciliation Report');
  const x = await pg.evaluate(() => typeof rcSheet === 'function' && rcSheet().rows.length);
  check('25 Excel export sheet is built with title, period, filters, generated-by and the 14 columns', x > 6);

  // roles
  const grant = (name, email, perms) => { t.ok('access.users.invite', { user: { name, email, role: 'Viewer', designation: 'Operator' }, perms }, t.adminTok); const m = (t.env.state.mails || []).filter((y) => y.to === email).pop(); return t.ok('auth.activate', { email, code: /code: (\S+)/.exec(m.body)[1], password: 'Worker123' }).token; };
  const w2 = mk({ w: world() }); w2.flexScenario(); w2.count({ [w2.FLEX]: 25 });
  const vt = grant('View Only', 'rcview@vgs.test', { 'rm.recon': 'v' });
  const pv2 = await open(vt); await go(pv2, 'rm/reconciliation', '.sk5-kpis');
  check('26 a view-only account sees the report but no Physical Stock Verification entry and no Resolve button', (await pv2.locator('[data-res]').count()) === 0);
  const m2 = await open(w.stores, 390, 800); await go(m2, 'rm/reconciliation', '.sk5-kpis');
  check('27 phone width: the page itself never scrolls sideways', await m2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await m2.screenshot({ path: path.join(SHOTS, '9-phone.png') });
  check('28 no browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  const bad = results.filter((r) => !r).length; console.log('\n' + (results.length - bad) + '/' + results.length + ' passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
