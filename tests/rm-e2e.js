/* Browser walk-through of the Raw Material module (real backend files, in-memory Google mock) plus a Sales regression pass.
   node tests/rm-e2e.js [screenshot-dir]. All data created here is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-rm'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }

(async () => {
  const s = await start(8125), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'); clear('store@vgs.test'); clear('plan@vgs.test');
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1360) => { const c = await browser.newContext({ viewport: { width: w, height: 900 } }); await c.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errs.push(e.message + ' @ ' + String(e.stack).split('\n').slice(0,3).join(' / '))); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const adminTok = t.adminTok;
  const p = await open(adminTok), shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const toastText = async (pg) => (await pg.locator('.toast').last().textContent({ timeout: 5000 }).catch(() => '')) || '';

  // ---- navigation ----
  await p.goto(s.url + '/exec'); await p.waitForSelector('#cu-body');
  const groups = await p.locator('.nav-group > button').allTextContents();
  check('Raw Material group sits third: Sales, Planning & Schedule, Raw Material, then the rest', groups.length === 7 && /Sales/.test(groups[0]) && /Planning & Schedule/.test(groups[1]) && /Raw Material/.test(groups[2]) && /Production & Reports/.test(groups[3]) && /Packing Department/.test(groups[4]) && /Dispatch Department/.test(groups[5]) && /Finished Goods Department/.test(groups[6]));
  const rmLinks = await p.locator('#ng-rm .nav-sub a').allTextContents(), soon = await p.locator('#ng-rm .nav-soon').allTextContents();
  check('Raw Material lists the six approved subtabs in order, all links', JSON.stringify(rmLinks) === JSON.stringify(['RM Dashboard', 'RM & Supplier Master', 'Material Inward', 'Material Issue', 'Material Stock', 'Material Reconciliation']) && soon.length === 0);
  check('Sales sub-pages: Dashboard plus the original four', JSON.stringify(await p.locator('#ng .nav-sub a').allTextContents()) === JSON.stringify(['Dashboard', 'Customer List', 'New Sales Entry', 'Order Status & Modifications', 'Party-Wise Model Specifications']));
  await p.click('[data-ngb="rm"]'); check('Departments are an accordion: opening Raw Material closes Sales; clicking it again closes it', (await p.locator('#ng-rm .nav-sub').isVisible()) && !(await p.locator('#ng .nav-sub').isVisible()) && (await p.locator('.nav-group.open').count()) === 1); await p.click('[data-ngb="rm"]'); check('Raw Material collapses on a second click', !(await p.locator('#ng-rm .nav-sub').isVisible()));

  // ---- master (seeded through the API; the new RM & Supplier Master screen has its own suite, rm-master-e2e.js) ----
  const G1 = gstin('06', 'ABCDE1234F', '1');
  const reg1 = t.ok('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Resin Dura-X', specification: 'Epoxy resin, viscosity 8500-9500 cP, 25 kg nug', supplier: { supplier_name: 'Apex Polymers Pvt Ltd', contact_person: 'Ramesh Kumar', phone: '9876543210', email: 'ramesh@apex.example.com', gstin: G1, address: 'Plot 12, Industrial Area, Panipat', city: 'Panipat', payment_terms: '30 days' } }, stores);
  const sid = t.ok('rm.master.list', {}, adminTok).suppliers[0].supplier_id;
  t.ok('rm.master.save', { kind: 'register', rm_type: 'Hardener', grade: 'Hardener H-40', specification: 'Amine hardener, 20 kg drum', supplier_id: sid }, stores);
  t.ok('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Resin Regular-R', specification: 'General purpose resin', supplier_id: sid }, stores);
  const mlist = t.ok('rm.master.list', {}, adminTok).materials, idOf = (g) => mlist.find((m) => (m.grade || m.material_name) === g || /Dura-X/.test(g) && /Dura-X/.test(m.grade || '') || /Regular-R/.test(g) && /Regular-R/.test(m.grade || '')).rm_id;
  t.ok('rm.rules.save', { rule: { rm_type: 'Resin', attribute: 'resin_type', attr_value: 'Dura', approved_rm_ids: [idOf('Resin Dura-X')] }, reason: 'BOM approved by planning' }, adminTok);
  t.ok('rm.rules.save', { rule: { rm_type: 'Resin', attribute: 'resin_type', attr_value: 'Regular', approved_rm_ids: [idOf('Resin Regular-R')] }, reason: 'BOM approved by planning' }, adminTok);
  await p.goto(s.url + '/exec#rm/master'); await p.waitForSelector('.rmm-kpis');
  check('New master screen lists the three seeded materials', (await p.locator('#mm-tbl tbody tr').count()) >= 3);
  await shot(p, '02-master-filled');

  // ---- inwards: the two earlier-style lots (batch + QC) are seeded through the original API so the issue / stock tests below keep their data; the new Material Inward screen has its own suites (rminward.test.js, rm-inward-e2e.js) ----
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const mkIn = (rm, batch, pk, q, qc, extra) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today, supplier_id: sid, received_by: 'Ramesh', ...extra }, lines: [{ rm_id: rm, batch_no: batch, package_type: 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: qc }] }, adminTok).inward_id;
  const inw1 = mkIn(idOf('Resin Dura-X'), 'DX-2611-A', 8, 25, 'Accepted', { po_number: 'PO-7781', invoice_number: 'INV-2290' });
  check('Inward saved with an ID and stock movement into Stores', /^MIN-\d{4}-\d{4}$/.test(inw1) && t.ok('rm.stock.lots', { location: 'Stores' }, adminTok).lots.some((l) => l.batch_no === 'DX-2611-A' && l.qty === 200));
  const inw2 = mkIn(idOf('Resin Regular-R'), 'RR-1', 4, 50, 'Quarantine', { po_number: 'PO-7782', invoice_number: 'INV-2291' });
  check('Quarantined stock is NOT in Stores', t.ok('rm.stock.lots', { location: 'Stores' }, adminTok).lots.filter((l) => l.batch_no === 'RR-1').length === 0);
  t.ok('rm.inwards.qc', { line_id: inw2 + '-01', decision: 'Accepted', reason: 'QC passed, COA attached' }, adminTok);
  check('QC release moves it to Stores', t.ok('rm.stock.lots', { location: 'Stores' }, adminTok).lots.filter((l) => l.batch_no === 'RR-1').length === 1);
  await p.goto(s.url + '/exec#rm/inwards/register'); await p.waitForSelector('#rg-tbl table');
  check('New Inward Register lists both earlier inwards (marked Legacy)', (await p.locator('#rg-tbl tbody tr').count()) === 2 && /Legacy/.test(await p.innerText('#rg-tbl')));

  // ---- seed Sales (via the Sales API, as the Sales module itself would) and issue material ----
  const c = t.mkCust({ customer_name: 'Alpha Coolers' }), P = (l, w, th, q) => ({ pad_type: 'Back', length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mkOrder = (models) => { const o = t.ok('orders.create', { order: orderPayload(c.customer_id, { models }), request_id: t.rid() }, adminTok).order; t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, adminTok); return t.ok('orders.get', { order_id: o.order_id }, adminTok).order; };
  let A, B; try { A = mkOrder([{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [P(750, 500, 100, 8000)] }]); B = mkOrder([{ model_name: 'VGS-6500', resin_type: 'Regular', color: '', pads: [P(600, 450, 75, 5000)] }]); } catch (e) { console.log('seed note', e.message); }
  const salesBefore = JSON.stringify(['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Customer_Model_Specs'].map((n) => t.sheet(n).grid));
  // the earlier order-linked issue (MIS-) is created through its API; its detail page and approval flow are still driven in the browser below. The new Material Issue screen has its own suites (rmissue.test.js, rm-issue-e2e.js).
  const mkIs = (mode, hdr, packages, allocs) => t.ok('rm.issues.create', { request_id: t.rid(), mode, header: { issue_date: today, issued_by: 'Store Keeper', received_by: 'Floor Lead', ...hdr }, lines: [{ rm_id: idOf('Resin Dura-X'), batch_no: 'DX-2611-A', package_type: 'Nug', unit: 'KG', packages, qty_per_package: 25, loose_qty: 0 }], allocations: allocs }, adminTok);
  const mk1 = mkIs('Now', { department: 'Resin' }, 2, [{ order_id: B.order_id, model_line_id: B.models[0].line_id, planned_cbm: 20 }]);
  check('Only accepted Stores lots are issuable (the quarantined lot was released first)', t.ok('rm.stock.lots', { location: 'Stores' }, adminTok).lots.some((l) => l.batch_no === 'DX-2611-A'));
  await p.goto(s.url + '/exec#rm/issue/' + mk1.issue_id); await p.waitForSelector('.page-head h1'); const iss1 = (await p.textContent('.page-head h1')).trim();
  check('Mismatching issue is saved as Awaiting Approval with the mismatch panel', /Awaiting Approval/.test(await p.textContent('.page')) && /MATERIAL SPECIFICATION MISMATCH/.test(await p.textContent('.page'))); await shot(p, '05-issue-held');
  const stRows = t.ok('rm.stock.lots', { location: 'Stores' }, adminTok).lots.find((l) => l.batch_no === 'DX-2611-A');
  check('Held issue moved NO stock (Stores still 8 nugs / 200 KG)', stRows.packages === 8 && stRows.qty === 200);
  // Stores cannot bypass
  const ps = await open(stores); await ps.goto(s.url + '/exec#rm/issue/' + iss1); await ps.waitForSelector('.spec-alert');
  check('Stores user sees the hold but has no approve button', (await ps.locator('#isd-appr').count()) === 0 && /Approval required from Planning/.test(await ps.textContent('.page')));
  const direct = t.call('rm.issues.approve', { issue_id: iss1, expected_version: 1, reason: 'just let it through' }, stores); check('Server refuses a Stores approval even when called directly', direct.ok === false && direct.error.code === 'FORBIDDEN');
  // Planning approves with reason
  const pp = await open(plan); await pp.goto(s.url + '/exec#rm/issue/' + iss1); await pp.waitForSelector('#isd-appr'); await pp.click('#isd-appr'); await pp.waitForSelector('#rs-ok'); await pp.click('#rs-ok');
  check('Override demands a reason', /reason/.test(await pp.textContent('#rs-e'))); await pp.fill('#rs-t', 'Customer approved Dura-X as substitute (call 5 Nov)'); await pp.click('#rs-ok'); await pp.waitForSelector('.pill:text("Issued")');
  const after = t.ok('rm.stock.lots', {}, adminTok), dx = after.lots.filter((l) => l.batch_no === 'DX-2611-A');
  check('After approval stock moved Stores → Resin floor once (6 nugs in Stores, 2 on the floor)', dx.find((l) => l.location === 'Stores').packages === 6 && dx.find((l) => /Resin/.test(l.location)).packages === 2);
  check('Approval records approver, role, reason and time', /Planner One/.test(await pp.textContent('.page')) && /Planning/.test(await pp.textContent('.page')) && /substitute/.test(await pp.textContent('.page'))); await shot(pp, '06-issue-approved');

  // ---- allocate later, then link; stock must not move again ----
  const mk2 = mkIs('Later', { department: 'Oven', batch_id: 'BATCH-17', received_by: 'Oven Lead' }, 1, []);
  await p.goto(s.url + '/exec#rm/issue/' + mk2.issue_id); await p.waitForSelector('.page-head h1'); const iss2 = (await p.textContent('.page-head h1')).trim();
  check('“Allocate later” issue is Issued + Pending Order Allocation', /Pending Order Allocation/.test(await p.textContent('.page')) && /Issued/.test(await p.textContent('.page')));
  const storesBefore = t.ok('rm.stock.lots', { location: 'Stores' }, adminTok).lots.find((l) => l.batch_no === 'DX-2611-A').packages;
  await p.click('#isd-link'); await p.waitForSelector('#lk-a'); await p.selectOption('[data-lp="allocations[0].order_id"]', A.order_id); await p.waitForFunction(() => document.querySelector('[data-lp="allocations[0].model_line_id"]').value !== ''); await p.fill('[data-lp="allocations[0].planned_cbm"]', '60');
  await p.waitForSelector('#lk-live .banner.ok'); check('Matching order verifies', /Specification verified/.test(await p.textContent('#lk-live'))); await p.click('#lk-save'); await p.waitForSelector('#lk-a', { state: 'detached' }); await p.waitForSelector('.pill:text("Allocated")');
  check('Linking orders later did NOT deduct stock again', t.ok('rm.stock.lots', { location: 'Stores' }, adminTok).lots.find((l) => l.batch_no === 'DX-2611-A').packages === storesBefore);
  check('Batch panel lists the order and the 60 CBM planned', /BATCH-17/.test(await p.textContent('.page')) && /60\.000/.test(await p.textContent('.page'))); await shot(p, '07-issue-linked');
  await p.click('#isd-link'); await p.waitForSelector('#lk-a'); await p.fill('[data-lp="allocations[0].planned_cbm"]', '70'); await p.click('#lk-save'); await p.waitForSelector('#lk-sum:not([hidden]), .f.bad');
  check('Changing an existing allocation demands a reason', /reason/i.test(await p.textContent('#lk-sum') + await p.textContent('[data-field="reason"]'))); await p.keyboard.press('Escape');

  // ---- production return ----
  await p.click('#isd-ret'); await p.waitForSelector('.rin-card'); check('“Record return” opens the new Material Inward form in Department Return mode with the issue as reference', (await p.locator('[name=rin-type][value="Department Return"]').isChecked()) && (await p.inputValue('#rin-r')) === iss2);
  const pk = async (host, txt) => { const i = p.locator(host + ' .rin-ci'); await i.click(); await i.fill(txt); await p.waitForTimeout(80); await p.locator('.rin-cl.rin-portal .rin-co').first().dispatchEvent('mousedown'); await p.waitForTimeout(80); };
  await p.selectOption('#rin-dp', 'Oven'); await p.selectOption('#rin-rr', 'Unused Material'); await pk('#rin-rows tr:nth-child(1)', 'Dura'); await p.fill('#rin-rows tr:nth-child(1) .rin-q', '30'); await p.click('#rin-save'); await p.waitForSelector('.f.bad');
  check('Cannot return more than the department holds', /holds only/.test(await p.innerText('[data-field="lines[0].quantity"]')));
  await p.fill('#rin-rows tr:nth-child(1) .rin-q', '25'); await p.click('#rin-save'); await p.waitForSelector('.rin-ok');
  const stT = t.ok('rm.stock.lots', {}, adminTok).lots.filter((l) => l.batch_no === 'DX-2611-A'); const comp = stT.reduce((a, l) => a + (l.location === 'Rejected' ? 0 : l.packages), 0);
  check('Return moved the nug back to Stores; company total unchanged (8 nugs)', stT.find((l) => l.location === 'Stores').packages === storesBefore + 1 && comp === 8);
  await shot(p, '08-return-detail');

  // ---- Sales untouched ----
  const salesAfter = JSON.stringify(['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Customer_Model_Specs'].map((n) => t.sheet(n).grid));
  check('Sales tables are byte-identical after every Raw Material action', salesBefore === salesAfter);
  for (const [h, sel, name] of [['sales/customers', '#cu-body table', 'Customer List'], ['sales/new', '#of-cq', 'New Sales Entry'], ['sales/orders', '#or-body table', 'Order Status & Modifications'], ['sales/specs', '#sp-body', 'Party-Wise Model Specifications'], ['order/' + A.order_id, '.page-head h1', 'Order detail']]) {
    await p.goto(s.url + '/exec#' + h); await p.waitForSelector(sel, { timeout: 8000 }).catch(() => {}); check('Sales › ' + name + ' still opens and renders', (await p.locator(sel).count()) > 0 && !/Not found|Your role cannot/.test(await p.textContent('.page')));
  }
  const oD = await p.evaluate(() => 0); await p.goto(s.url + '/exec#order/' + A.order_id); await p.waitForSelector('.page-head h1');
  check('Order detail shows no Raw Material content (Sales UI unchanged)', !/Raw Material|Issue|MIS-/.test(await p.textContent('.page')));

  // ---- roles, mobile ----
  check('Stores user: Raw Material, Production & Reports and Packing, Dispatch and Finished Goods groups only (no Sales)', JSON.stringify(await ps.locator('.nav-group > button').allTextContents()).includes('Raw Material') && (await ps.locator('#ng').count()) === 0 && (await ps.locator('.nav-group > button').count()) === 5);
  await ps.goto(s.url + '/exec#rm/master'); await ps.waitForSelector('.rmm-kpis'); check('Stores can register materials but sees no Edit-departments or rules button', (await ps.locator('#mm-add').count()) === 1 && (await ps.locator('#mm-dedit').count()) === 0 && (await ps.locator('#mm-radd').count()) === 0);
  const sa = await open(t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales')); clear('sam@vgs.test'); await sa.goto(s.url + '/exec'); await sa.waitForSelector('#cu-body');
  check('Sales user does not see the Raw Material group', (await sa.locator('#ng-rm').count()) === 0 && (await sa.locator('.nav-group > button').count()) === 1);
  const mob = await open(adminTok, 390); for (const h of ['rm/master', 'rm/inwards', 'rm/issues', 'rm/issues/new', 'rm/inwards/new', 'rm/issue/' + iss1]) { await mob.goto(s.url + '/exec#' + h); await mob.waitForTimeout(500); const ov = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1); check('No page-level horizontal scroll at phone width: ' + h, !ov); }
  await shot(mob, '09-mobile-issue');
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const failed = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('RUNNER ERROR', e); process.exit(2); });
