/* Browser walk-through of RM Dashboard and Material Stock (real backend files, in-memory Google mock).
   node tests/rm-stock-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-stock'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);

(async () => {
  const s = await start(8126), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  // ---- seed through the real backend ----
  const sup = { supplier_name: 'Apex Polymers Pvt Ltd', contact_person: 'Ramesh Kumar', phone: '98765 43210', email: 'ramesh@apex.example.com', gstin: gstin('06', 'ABCDE1234F', '1'), address: 'Plot 12, Industrial Area', city: 'Panipat', payment_terms: '30 days' };
  const reg = (type, grade, sp) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: 'Standard grade spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, stores);
  const a = reg('Resin', 'Resin Dura-X', sup), S1 = a.supplier_id, DURA = a.rm_id, REG = reg('Resin', 'Resin Regular-R', S1).rm_id, HARD = reg('Hardener', 'Hardener H-40', S1).rm_id;
  const inward = (lines, over = {}) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: S1, po_number: 'PO-1', invoice_number: 'INV-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store', ...over }, lines }, stores);
  const ln = (rm_id, batch, pk, q, extra = {}) => ({ rm_id, batch_no: batch, package_type: 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted', ...extra });
  inward([ln(DURA, 'D-1', 30, 25)], { inward_date: day(-20) });          // 750 KG
  inward([ln(DURA, 'D-2', 4, 25)], { inward_date: day(-3) });            // 100 KG
  inward([ln(HARD, 'H-1', 2, 10, { package_type: 'Drum', qc_status: 'Quarantine' })]);
  inward([ln(REG, 'R-1', 4, 25)], { inward_date: day(-8) });
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Trial run', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: DURA, batch_no: 'D-1', package_type: 'Nug', unit: 'KG', packages: 18, qty_per_package: 25, loose_qty: 0 }] }, stores);   // 450 KG to Resin
  t.ok('rm.stock.attrs.save', { rm_id: DURA, batch_no: 'D-2', mfg_date: day(-60), expiry_date: day(20), retest_date: '', store_location: 'Rack A1', note: '', reason: 'From supplier certificate' }, stores);
  const c = t.mkCust({ customer_name: 'Alpha Coolers' }), P = (l, wd, th, q) => ({ pad_type: 'Back', length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [P(750, 500, 100, 8000)] }] }), request_id: t.rid() }, t.adminTok).order; t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, t.adminTok);
  t.ok('rm.rules.save', { rule: { rm_type: 'Resin', attribute: 'resin_type', attr_value: 'Dura', approved_rm_ids: DURA }, reason: 'BOM approved' }, plan);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1360) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const toastText = async (pg) => (await pg.locator('.toast').last().textContent({ timeout: 2000 }).catch(() => '')) || '';
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();

  // ---- landing and navigation ----
  const sp = await open(stores); await sp.goto(s.url + '/exec'); await sp.waitForSelector('.dash-cards, .rmd-kpis');
  check('Raw Material user lands on RM Dashboard', /#rm\/dashboard$/.test(sp.url()) && /Raw Material Dashboard/.test(await txt(sp, 'h1')));
  check('Sidebar shows the six approved Raw Material subtabs', JSON.stringify(await sp.locator('#ng-rm .nav-sub a').allTextContents()) === JSON.stringify(['RM Dashboard', 'RM & Supplier Master', 'Material Inward', 'Material Issue', 'Material Stock', 'Material Reconciliation']));
  check('Active sidebar item is highlighted', /RM Dashboard/.test(await txt(sp, '#ng-rm .nav-sub a.on, #ng-rm .nav-sub a.active, #ng-rm .nav-sub a[aria-current]')));
  const p = await open(t.adminTok); await p.goto(s.url + '/exec'); await p.waitForSelector('#cu-body');
  check('Admin still lands on Sales › Customer List', /#sales\/customers/.test(p.url()));
  await p.click('[data-ngb="rm"]'); await p.click('[data-ngb="rm"]');   // close, reopen
  await p.waitForSelector('.dash-cards, .rmd-kpis');
  check('Selecting Raw Material opens the RM Dashboard', /#rm\/dashboard/.test(p.url()));
  check('Sales sub-pages: Dashboard plus the original four', JSON.stringify(await p.locator('#ng .nav-sub a').allTextContents()) === JSON.stringify(['Dashboard', 'Customer List', 'New Sales Entry', 'Order Status & Modifications', 'Party-Wise Model Specifications']));

  // ---- the earlier requirements / issue-priority view (no longer the dashboard; kept at #rm/requirements) ----
  await p.evaluate(() => { location.hash = '#rm/requirements'; }); await p.waitForSelector('.dash-cards'); await p.waitForTimeout(400);
  check('Subtitle and quick actions: Receive Material, Issue Material, View Stock, View Shortages', /requirements against availability/i.test(await txt(p, '.page-head .sub')) && /Receive Material/.test(await txt(p, '.page-head .actions')) && /Issue Material/.test(await txt(p, '.page-head .actions')) && /View Stock/.test(await txt(p, '.page-head .actions')) && /View Shortages/.test(await txt(p, '.page-head .actions')));
  const labels = await p.locator('.kc .kl').allTextContents();
  check('Five KPI cards in the order the prompt gives', JSON.stringify(labels.map((x) => x.trim())) === JSON.stringify(['Available Stock', 'Low Stock', 'Material Shortages', 'Pending QC', 'Issued but Unconsumed']), labels.join('|'));
  const cv = await p.locator('.kc').evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  check('Available Stock = 500 KG (300 Dura D-1 + 100 Dura D-2 + 100 Regular R-1; QC hold excluded)', /500\s*KG/.test(cv[0]), cv[0]);
  check('Low Stock = 0 (no material has a minimum set in this data)', /Low Stock\s*0/.test(cv[1]), cv[1]);
  check('Issued but Unconsumed = 450 KG (issued stock is not assumed consumed)', /450\s*KG/.test(cv[4]), cv[4]);
  check('Pending QC = 1', /Pending QC\s*1/.test(cv[3]), cv[3]);
  check('Alerts list the lot that expires within 30 days', /expire within 30 days/.test(await txt(p, '.rd-alert').catch(() => '') + (await p.locator('.rd-alert').allTextContents()).join(' ')));
  check('Stock by Material Type bars, Alerts and Recent Transactions are on the page', /Stock by Material Type/.test(await txt(p, '.page')) && /Alerts/.test(await txt(p, '.page')) && /Recent Transactions/.test(await txt(p, '.page')));
  await p.click('#rd-more summary');
  const reqTxt = await txt(p, '#rd-req');
  check('No standards on file: requirement table says Pending Verification and invents nothing', /Pending Verification/.test(reqTxt) && /No approved consumption standards/.test(reqTxt) && !/Shortage\s+\d/.test(reqTxt));
  const rh = await p.locator('#rd-req th').allTextContents();
  check('Requirement table columns', JSON.stringify(rh) === JSON.stringify(['Material Details', 'Available Stock', 'Raw Material Required', 'Shortage', 'Status']), rh.join('|'));
  const prio = await p.locator('#rd-prio tbody tr').allTextContents();
  check('FEFO card lists D-2 (expiring) before D-1; QC-hold and department stock are absent', /D-2/.test(prio[0]) && /Issue first/.test(prio[0]) && /D-1/.test(prio[1]) && !prio.some((r) => /H-1/.test(r)) && (await p.locator('#rd-prio th').allTextContents()).join('|') === 'Material|Batch / Lot|Store Location|Expiry|Issue Priority', prio.join(' // '));
  const rows = await p.locator('.hrow').allTextContents();
  check('Department holdings show Stores 500 and Resin 450 with bars', rows.some((r) => /Stores.*500/.test(r)) && rows.some((r) => /Resin.*450/.test(r)) && (await p.locator('.hbar i').count()) >= 3);
  // standards: add one, requirement becomes calculable
  await p.click('#rd-std'); await p.waitForSelector('#sd-save');
  await p.click('#sd-save'); await p.waitForSelector('#sd-e:not([hidden]), .f.bad');
  check('Standard cannot be saved without material, quantity and reason', (await p.locator('.f.bad').count()) >= 2);
  await p.selectOption('#f-rm_id', DURA); await p.selectOption('[data-f="attribute"]', 'resin_type'); await p.fill('[data-f="attr_value"]', 'Dura'); await p.fill('[data-f="qty_per_cbm"]', '2'); await p.fill('[data-f="reason"]', 'Approved BOM sheet 2026');
  await p.click('#sd-save'); await p.waitForSelector('#sd-save:not([disabled])'); await p.waitForSelector('text=Standard saved').catch(() => {});
  await p.keyboard.press('Escape'); await p.waitForSelector('.overlay', { state: 'detached' }); await p.waitForSelector('.dash-cards, .rmd-kpis');
  const dr = await p.locator('#rd-req tbody tr').filter({ hasText: 'Resin Dura-X' }).first().textContent();
  check('After an approved standard: Dura needs 600 KG (300 CBM x 2), 400 available, 200 short', /600/.test(dr) && /200/.test(dr) && /Shortage/.test(dr), dr.replace(/\s+/g, ' '));
  check('Other materials without a standard stay Pending Verification', /Pending Verification/.test(await p.locator('#rd-req tbody tr').filter({ hasText: 'Hardener H-40' }).first().textContent()));
  check('Shortage card counts the new shortage', (await p.locator('.kc .kv2 b').nth(2).textContent()) === '1');
  await shot(p, '01-dashboard');

  // ---- stock register ----
  await p.evaluate(() => { location.hash = '#rm/stock/batches'; }); await p.waitForSelector('#sk-tbl table');
  check('Navigates to Material Stock Register', /#rm\/stock\/batches/.test(p.url()) && /Material Stock Register/.test(await txt(p, 'h1')) && /Batch-wise availability, supplier, store location and department/.test(await txt(p, '.page-head .sub')));
  const sl = await p.locator('.stat > span').allTextContents(); const sv = await p.locator('.stat > b').allTextContents();
  check('Three summary cards from real data', JSON.stringify(sl) === JSON.stringify(['Material Batches', 'Physical Locations', 'QC Hold Batches']) && JSON.stringify(sv) === JSON.stringify(['4', '4', '1']), sv.join(','));
  check('Table columns as specified', (await p.locator('#sk-tbl th').allTextContents()).map((x) => x.replace(/[▴▾ ]+$/, '')).join('|') === 'Material Details|Supplier|Batch / Lot|Store Location|Department|Pending Stock|QC / Expiry|Action');
  const all = await p.locator('#sk-tbl tbody tr').allTextContents();
  check('Same material appears separately: Dura D-1 300 KG in Stores and 450 KG in Resin Department', all.some((r) => /D-1/.test(r) && /Main RM Store/.test(r) && /300 KG/.test(r)) && all.some((r) => /D-1/.test(r) && /Resin Department/.test(r) && /450 KG/.test(r)), all.join(' // '));
  check('Count reflects all rows', /5 of 5 matching records/.test(await txt(p, '#sk-count')), await txt(p, '#sk-count'));
  await p.fill('#sk-q', 'apex'); await p.waitForFunction(() => /matching/.test(document.querySelector('#sk-count').textContent));
  check('Search by supplier name', (await p.locator('#sk-tbl tbody tr').count()) === 5);
  await p.fill('#sk-q', 'd-2'); await p.waitForTimeout(300);
  check('Search by batch narrows to one row', (await p.locator('#sk-tbl tbody tr').count()) === 1 && /1 of 5/.test(await txt(p, '#sk-count')));
  await p.fill('#sk-q', 'hardener'); await p.waitForTimeout(300); check('Search by material', (await p.locator('#sk-tbl tbody tr').count()) === 1);
  await p.fill('#sk-q', ''); await p.waitForTimeout(300);
  await p.selectOption('#sk-d', 'Resin'); check('Department filter', (await p.locator('#sk-tbl tbody tr').count()) === 1 && /Resin Department/.test(await txt(p, '#sk-tbl tbody')));
  await p.selectOption('#sk-d', ''); await p.selectOption('#sk-s', 'hold'); check('Stock status QC Hold shows the quarantined drum only', (await p.locator('#sk-tbl tbody tr').count()) === 1 && /QC Hold/.test(await txt(p, '#sk-tbl tbody')));
  await p.selectOption('#sk-s', 'soon'); check('Stock status Expiring Soon shows D-2', (await p.locator('#sk-tbl tbody tr').count()) === 1 && /D-2/.test(await txt(p, '#sk-tbl tbody')));
  await p.selectOption('#sk-s', 'ok'); check('Stock status Approved excludes QC hold and expiring', (await p.locator('#sk-tbl tbody tr').count()) === 3);
  await p.selectOption('#sk-s', 'ok'); await p.selectOption('#sk-d', 'Stores'); await p.fill('#sk-q', 'dura'); await p.waitForTimeout(300);
  check('Search, department and status work together', (await p.locator('#sk-tbl tbody tr').count()) === 1 && /D-1/.test(await txt(p, '#sk-tbl tbody')));
  await p.selectOption('#sk-l', 'Rack A1'); await p.waitForTimeout(200); check('Store location filter combines too (D-1 is not in Rack A1)', /No records match/.test(await txt(p, '#sk-tbl')));
  await p.click('#sk-reset');
  check('Reset Filters restores everything', (await p.locator('#sk-tbl tbody tr').count()) === 5 && (await p.inputValue('#sk-q')) === '' && (await p.inputValue('#sk-s')) === '' && /5 of 5/.test(await txt(p, '#sk-count')));
  // export
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#sk-exp')]); const csv = fs.readFileSync(await dl.path(), 'utf8');
  check('Export CSV downloads one line per row with the headers', /Material ID,Type,Material \/ Grade,Supplier,Batch \/ Lot,Store Location,Department,Pending Stock,Unit/.test(csv) && csv.trim().split('\n').length === 6 && /Resin Department/.test(csv));
  await p.selectOption('#sk-d', 'Resin'); const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#sk-exp')]); check('CSV exports only the filtered rows', fs.readFileSync(await dl2.path(), 'utf8').trim().split('\n').length === 2); await p.click('#sk-reset');
  await shot(p, '02-stock');

  // ---- drawer ----
  await p.locator('#sk-tbl tbody tr').filter({ hasText: 'D-2' }).locator('[data-view]').click(); await p.waitForSelector('.drawer .dr-kv');
  const dk = (await txt(p, '.drawer'));
  for (const f of ['Material ID', 'Material Type', 'Material Name / Grade', 'Supplier', 'Batch / Lot Number', 'Store Location', 'Department', 'Pending Stock', 'Unit', 'Inward Date', 'Manufacturing Date', 'Expiry / Retest Date', 'Issue Method', 'QC Status']) check('Drawer shows ' + f, dk.includes(f));
  check('Drawer: FEFO, eligible, recommendation', /FEFO/.test(dk) && /Eligible for issue/.test(dk) && /Issue first/.test(dk) && /Rack A1/.test(dk));
  await p.waitForTimeout(350); await shot(p, '03-drawer');
  await p.keyboard.press('Escape'); await p.waitForSelector('.drawer-ov', { state: 'detached' });
  check('Drawer closes with Escape', true);
  await p.locator('#sk-tbl tbody tr').filter({ hasText: 'H-1' }).locator('[data-view]').click(); await p.waitForSelector('.drawer .dr-kv');
  check('Quarantined batch drawer says not eligible', /Not eligible for issue/.test(await txt(p, '.drawer')) && /quarantine/i.test(await txt(p, '.drawer .dr-elig')));
  await p.click('#dr-x'); await p.waitForSelector('.drawer-ov', { state: 'detached' }); check('Drawer closes with the X button', true);
  await p.locator('#sk-tbl tbody tr').filter({ hasText: 'R-1' }).locator('[data-view]').click(); await p.waitForSelector('.drawer .dr-kv');
  await p.mouse.click(40, 400); await p.waitForSelector('.drawer-ov', { state: 'detached' }); check('Drawer closes by clicking outside', true);

  // ---- editing batch dates, as Stores ----
  await sp.goto(s.url + '/exec#rm/stock/batches'); await sp.waitForSelector('#sk-tbl table');
  await sp.locator('#sk-tbl tbody tr').filter({ hasText: 'R-1' }).locator('[data-view]').click(); await sp.waitForSelector('#dr-ed');
  await sp.click('#dr-ed'); await sp.waitForSelector('[data-f="expiry_date"]'); await sp.fill('[data-f="mfg_date"]', day(-30)); await sp.fill('[data-f="expiry_date"]', day(-40));
  await sp.fill('[data-f="reason"]', 'Per certificate'); await sp.click('#bd-save'); await sp.waitForSelector('.f.bad');
  check('Expiry before manufacturing is refused with a message on the field', /before the manufacturing/.test(await txt(sp, '[data-field="expiry_date"] .err')));
  await sp.fill('[data-f="expiry_date"]', day(-1)); await sp.click('#bd-save'); await sp.waitForSelector('.overlay', { state: 'detached' }); await sp.waitForFunction(() => document.querySelectorAll('.drawer-ov').length === 1 && /expired/i.test((document.querySelector('.drawer-ov .dr-elig') || {}).textContent || ''), null, { timeout: 6000 }).catch(async () => { console.log('DEBUG drawers=' + (await sp.locator('.drawer-ov').count()) + ' elig=' + (await sp.locator('.dr-elig').allTextContents()).join('|') + ' toast=' + (await toastText(sp)) + ' err=' + (await sp.locator('#bd-e').textContent().catch(() => '')) + ' ' + (await sp.locator('.f.bad .err').allTextContents()).join('|')); });
  check('Dates saved; batch now Expired and not eligible', /Expired/.test(await txt(sp, '.drawer')) && /Do not issue/.test(await txt(sp, '.drawer .dr-elig')));
  await sp.keyboard.press('Escape'); await sp.waitForSelector('.drawer-ov', { state: 'detached' });
  check('Register badge updated to Expired', /Expired/.test(await txt(sp, '#sk-tbl tbody tr:has-text("R-1")')));
  await sp.goto(s.url + '/exec#rm/requirements'); await sp.waitForSelector('.dash-cards, .rmd-kpis');
  check('Dashboard never recommends the expired lot', !(await sp.locator('#rd-prio').textContent()).includes('R-1'));

  // ---- roles ----
  const vp = await open(view); await vp.goto(s.url + '/exec#rm/stock/batches'); await vp.waitForSelector('#sk-tbl table');
  await vp.locator('#sk-tbl tbody tr').first().locator('[data-view]').click(); await vp.waitForSelector('.drawer .dr-kv');
  check('Viewer can open the drawer but has no edit button', (await vp.locator('#dr-ed').count()) === 0);
  await vp.goto(s.url + '/exec#rm/requirements'); await vp.waitForSelector('.dash-cards, .rmd-kpis'); check('Viewer sees no "Consumption standards" button', (await vp.locator('#rd-std').count()) === 0);
  const pp = await open(plan); await pp.goto(s.url + '/exec#rm/requirements'); await pp.waitForSelector('.dash-cards, .rmd-kpis'); check('Planning can manage consumption standards', (await pp.locator('#rd-std').count()) === 1);
  const salesp = await open(sales); await salesp.goto(s.url + '/exec'); await salesp.waitForSelector('#cu-body');
  check('Sales role sees no Raw Material menu', (await salesp.locator('#ng-rm').count()) === 0); await salesp.goto(s.url + '/exec#rm/requirements'); await salesp.waitForTimeout(500);
  check('Sales role opening the dashboard link directly is told its role cannot', /cannot open Raw Material/.test(await txt(salesp, '#page')));

  // ---- existing screens still open from the same menu ----
  for (const [h, sel] of [['#rm/master', '.rmm-kpis'], ['#rm/inwards', '.page-head'], ['#rm/issues', '.page-head']]) { await p.click('#ng-rm a[href="' + h + '"]'); await p.waitForSelector(sel); }
  check('Master, Inwards and Issue still open from the menu', true);
  await p.setViewportSize({ width: 820, height: 900 }); await p.goto(s.url + '/exec#rm/requirements'); await p.waitForSelector('.dash-cards, .rmd-kpis');
  check('Tablet width: no horizontal page scroll', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
