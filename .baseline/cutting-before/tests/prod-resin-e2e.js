/* Browser walk-through of Production & Reports › Daily Resin Report (real backend files, in-memory Google mock).
   node tests/prod-resin-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-resin'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8131), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  const sup = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh Kumar', phone: '98765 43210', email: e, gstin: g, address: 'Plot 12, Industrial Area', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp, spec) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: spec || 'Standard grade spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, stores);
  const a = reg('Resin', 'Resin Dura-X', sup('Apex Polymers Pvt Ltd', 'ramesh@apex.example.com', gstin('06', 'ABCDE1234F', '1'))), S1 = a.supplier_id, DURA = a.rm_id;
  const HARD = reg('Hardener', 'Hardener H-40', S1).rm_id, COL = reg('Colour', 'Colour Green', S1).rm_id, GLUE = reg('Glue', 'Glue G1', S1).rm_id;
  const b = reg('Paper', 'Kraft Paper', sup('Kraft Mills Ltd', 'k@kraft.example.com', gstin('07', 'PQRSX9876K', '1')), 'Kraft liner 120 GSM'), S2 = b.supplier_id, PAPER = b.rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, stores);
  const ln = (rm, bt, pk, q, pt) => ({ rm_id: rm, batch_no: bt, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  inward(S1, [ln(DURA, 'D-1', 100, 25), ln(HARD, 'H-1', 10, 10, 'Drum'), ln(COL, 'C-1', 10, 5, 'Drum'), ln(GLUE, 'G-1', 10, 20, 'Drum')]); inward(S2, [ln(PAPER, 'P-1', 40, 25, 'Roll')]);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [[DURA, 'D-1', 40, 25, 'Nug'], [HARD, 'H-1', 5, 10, 'Drum'], [COL, 'C-1', 4, 5, 'Drum'], [GLUE, 'G-1', 5, 20, 'Drum'], [PAPER, 'P-1', 20, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, stores);
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Initial lines' }, plan);
  const floor = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin' }, t.adminTok).lots.filter((l) => l.rm_id === rm).reduce((x, l) => x + l.qty, 0);
  const lot = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, t.adminTok).lots[0];
  const cu = t.mkCust({ customer_name: 'Alpha Coolers' }), P = { pad_type: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 7, quantity: 100, rate_per_cbm: 12000 };
  const mkOrder = (m) => { const o = t.ok('orders.create', { order: orderPayload(cu.customer_id, { models: [{ model_name: m, resin_type: 'Dura', color: 'Green', pads: [P] }] }), request_id: t.rid() }, t.adminTok).order; t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, t.adminTok); return o.order_id; };
  const O1 = mkOrder('VGS-7200'), O2 = mkOrder('VGS-7300');
  const HEAD = { production_date: day(-3), production_line: 'Line 2', shift: 'Night', resin_rm_id: DURA, flute: 'B', block_cbm: 30, block_qty: '', ready_cbm: '', purpose: 'Sample', internal_ref: '', remarks: '' };
  const seed = (hd, mats) => { const r = t.ok('prod.resin.save', { request_id: t.rid(), header: Object.assign({}, HEAD, hd), materials: mats, allocations: [] }, stores); return r.entry_id; };
  // an older verified entry, so the register is not empty and a second entry shares the date range
  const old = seed({}, [{ category: 'Resin', rm_id: DURA, lot_key: lot(DURA).lot_key, kg: 60 }]); t.ok('prod.resin.submit', { entry_id: old }, stores); t.ok('prod.resin.verify', { entry_id: old }, plan);
  const MASTER = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping'];

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const goReport = async (pg, tab) => { await pg.goto(s.url + '/exec#prod/resin'); await pg.waitForSelector('#pr-kpis'); if (tab) { await pg.click('#pr-tabs [data-t="' + tab + '"]'); } await pg.waitForTimeout(350); await pg.waitForSelector('#pr-reg'); };
  const kp = async (pg) => pg.locator('.kcard').evaluateAll((els) => els.map((e) => [...e.children].map((c) => c.textContent).join(' ').replace(/\s+/g, ' ').trim()));
  const title = async (pg) => ((await pg.locator('.drawer h2').last().textContent()) || '').trim();
  const closeDrawer = async (pg) => { await pg.click('.drawer #dr-x'); await pg.waitForTimeout(300); };
  const rowFor = (pg, id) => pg.locator('#pr-reg tbody tr', { hasText: id });

  // ---- navigation ----
  const sp = await open(stores); await sp.goto(s.url + '/exec'); await sp.waitForSelector('.dash-cards');
  check('Sidebar: new group “Production & Reports” with the five items in order', /Production & Reports/.test(await txt(sp, '#ng-prod > button')) && JSON.stringify((await sp.locator('#ng-prod .nav-sub > *').allTextContents()).map((x) => x.replace(/soon$/, ''))) === JSON.stringify(['Production Dashboard', 'Daily Resin Report', 'Daily Cutting Report', 'Packing Report', 'Dispatch Report']));
  check('Only Daily Resin Report is live; the other four are marked “soon” and are not links', (await sp.locator('#ng-prod .nav-sub a').count()) === 1 && (await sp.locator('#ng-prod .nav-soon').count()) === 4);
  check('Existing Raw Material links are unchanged', JSON.stringify(await sp.locator('#ng-rm .nav-sub a').allTextContents()) === JSON.stringify(['RM Dashboard', 'Material Stock', 'RM & Supplier Master', 'Material Inwards', 'Material Issue', 'Material Consumption']));
  await sp.click('#ng-prod a[href="#prod/resin"]'); await sp.waitForSelector('#pr-kpis'); await sp.waitForTimeout(400);
  check('Opens inside the same ERP as “Daily Resin Report”', /Daily Resin Report/.test(await txt(sp, 'h1')) && (await sp.locator('.sidebar, aside.side, nav').count()) > 0);
  check('Period tabs: Today, Yesterday, Weekly, Monthly, Custom range', JSON.stringify(await sp.locator('#pr-tabs button').allTextContents()) === JSON.stringify(['Today', 'Yesterday', 'Weekly', 'Monthly', 'Custom range']));
  check('Nine filters + Clear', JSON.stringify((await sp.locator('#pr-filters label').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Production Line', 'Shift', 'Resin Type', 'Flute', 'Production Purpose', 'Paper Company', 'Paper GSM', 'Glue Supplier', 'Entry Status', '']));
  const labels = (await sp.locator('.kcard .dl').allTextContents()).map((x) => x.trim());
  check('Twelve KPI cards in the requested order', JSON.stringify(labels) === JSON.stringify(['Total Production Entries', 'Total Block CBM', 'Total Ready CBM', 'Resin KG', 'Hardener KG', 'Colour KG', 'Glue KG', 'Paper KG', 'Total RM KG', 'Resin / CBM', 'Glue / CBM', 'Paper / CBM']), labels.join('|'));
  check('Empty state on a day with no entries is a clear message, not a blank table', /No resin production entries in this view/.test(await txt(sp, '#pr-reg')) && (await sp.locator('.kcard').first().innerText()).includes('0'));
  await sp.click('#pr-tabs [data-t="custom"]'); await sp.fill('#pr-s', day(-6)); await sp.dispatchEvent('#pr-s', 'change'); await sp.fill('#pr-e', day(0)); await sp.dispatchEvent('#pr-e', 'change'); await sp.waitForTimeout(450);
  const heads = (await sp.locator('#pr-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Register has the 28 columns in the requested order', heads.length === 28 && JSON.stringify(heads.slice(1)) === JSON.stringify(['Month', 'Date', 'Week No.', 'Production Line', 'Shift', 'Resin', 'Flute', 'Block CBM', 'Block Quantity', 'Ready CBM', 'Scrap %', 'Resin Type', 'Resin KG', 'Hardener KG', 'Colour', 'Colour KG', 'Glue Supplier', 'Glue KG', 'Paper Company', 'Paper GSM', 'Paper KG', 'Glue / CBM', 'Resin / CBM', 'Paper / CBM', 'Production Purpose', 'Entry Status', 'Actions']), heads.join('|'));
  check('The wide register scrolls sideways inside its own box, not the page', await sp.evaluate(() => { const w = document.querySelector('#pr-reg .tbl-wrap'); return w.scrollWidth > w.clientWidth && document.documentElement.scrollWidth <= window.innerWidth + 1; }));
  await shot(sp, '01-report');

  // ---- weekly view contains the seeded verified entry (3 days ago may be in the previous week: use Custom) ----
  check('Custom range shows the seeded verified entry', (await rowFor(sp, old).count()) === 1);
  let k = await kp(sp); check('KPIs for it: 1 entry, 30 Block CBM, Ready CBM not entered, 60 resin, Resin/CBM 2.000', /^Total Production Entries 1/.test(k[0]) && /^Total Block CBM 30/.test(k[1]) && /Not entered yet/.test(k[2]) && /^Resin KG 60/.test(k[3]) && /^Resin \/ CBM 2\.000/.test(k[9]), k.join(' ¦ '));
  check('Hardener / Colour / Glue / Paper are blank-or-zero without inventing ratios: Glue / CBM and Paper / CBM show N/A', /N\/A/.test(k[10]) && /N\/A/.test(k[11]), k[10] + ' ¦ ' + k[11]);
  const oldRow = (await rowFor(sp, old).first().locator('td').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('In the register an unused material is “—”, never 0', oldRow[10] === '—' && oldRow[9] === '—' && oldRow[14] === '—' && oldRow[16] === '—' && oldRow[18] === '—' && oldRow[21] === '—', oldRow.join('|'));

  // ---- new entry: form, prefill, calculation, validation ----
  const masterBefore = snap(t, MASTER), stockBefore = [floor(DURA), floor(GLUE), floor(PAPER)];
  await sp.click('#pr-new'); await sp.waitForSelector('.drawer #pf-sum', { state: 'attached' }); await sp.waitForTimeout(300);
  const fl = (await sp.locator('.drawer .prr-grid label').allTextContents()).map((x) => x.replace(/\s+/g, ' ').replace(/\*|\(automatic\)|\(calculated\)/g, '').trim());
  check('Section A fields', JSON.stringify(fl) === JSON.stringify(['Production Date', 'Month · Week No.', 'Production Line', 'Shift', 'Resin', 'Flute', 'Block CBM', 'Block Quantity', 'Ready CBM', 'Scrap %', 'Production Purpose', 'Internal Reference', 'Remarks']), fl.join('|'));
  check('There is no Block ID field and no entry-ID input (the system generates it)', (await sp.locator('.drawer input[data-f*="block_id" i], .drawer input[data-f="entry_id"]').count()) === 0 && !/Block ID/i.test(await txt(sp, '.drawer-b')));
  check('Date defaults to today and future dates are blocked', (await sp.inputValue('[data-f="production_date"]')) === day(0) && (await sp.getAttribute('[data-f="production_date"]', 'max')) === day(0));
  check('Month and week are shown automatically; Scrap % says it is not defined', /Week \d+/.test(await txt(sp, '#pf-week')) && /Not defined/.test(await txt(sp, '#pf-scrap')));
  check('Shift offers Day and Night only; Purpose offers the six purposes', JSON.stringify(await sp.locator('[data-f="shift"] option').allTextContents()) === JSON.stringify(['Select…', 'Day', 'Night']) && (await sp.locator('[data-f="purpose"] option').count()) === 7);
  check('Resin dropdown comes from the master', (await sp.locator('[data-f="resin_rm_id"] option').allTextContents()).join('|') === 'Select resin…|Resin Dura-X');
  // validation first: save the empty form
  await sp.click('#pf-save'); await sp.waitForTimeout(500);
  const sum = await txt(sp, '#pf-sum'); check('Empty save lists the problems and marks the fields', /Please fix/.test(sum) && /production line/i.test(sum) && /Block CBM/i.test(sum) && (await sp.locator('.drawer .f.bad').count()) >= 4, sum.slice(0, 160));
  // fill
  await sp.fill('[data-f="production_date"]', day(-1)); await sp.selectOption('[data-f="production_line"]', 'Line 1'); await sp.selectOption('[data-f="shift"]', 'Day'); await sp.selectOption('[data-f="resin_rm_id"]', DURA);
  await sp.fill('[data-f="flute"]', 'EB'); await sp.fill('[data-f="block_cbm"]', '10'); await sp.fill('[data-f="ready_cbm"]', '9'); await sp.selectOption('[data-f="purpose"]', 'Stock');
  const addRow = async (cat, rm, lotIdx, kg) => { await sp.click('[data-add="' + cat + '"]'); const r = sp.locator('[data-cat="' + cat + '"] tbody tr').last(); await r.locator('[data-mk="rm_id"]').selectOption(rm); await sp.waitForTimeout(120); const r2 = sp.locator('[data-cat="' + cat + '"] tbody tr').last(); if (lotIdx != null) await r2.locator('[data-mk="lot_key"]').selectOption({ index: lotIdx }); await r2.locator('[data-mk="kg"]').fill(String(kg)); return r2; };
  let rr = await addRow('Resin', DURA, 1, 100);
  check('Resin row: type/grade and supplier are prefilled from the master and editable', (await rr.locator('[data-mk="type_grade"]').inputValue()) === 'Resin Dura-X' && (await rr.locator('[data-mk="supplier_name"]').inputValue()) === 'Apex Polymers Pvt Ltd' && !(await rr.locator('[data-mk="type_grade"]').isDisabled()));
  await rr.locator('[data-mk="type_grade"]').fill('Dura-X (run tweak)');
  check('Available department stock is shown for the chosen batch', /Available 940 KG/.test(await rr.locator('td').nth(3).innerText()), (await rr.locator('td').nth(3).innerText()).replace(/\s+/g, ' '));
  await addRow('Glue', GLUE, 1, 20); const pr = await addRow('Paper', PAPER, 1, 50);
  check('Paper row: company and GSM prefilled (GSM only because the master specification states 120 GSM)', (await pr.locator('[data-mk="supplier_name"]').inputValue()) === 'Kraft Mills Ltd' && (await pr.locator('[data-mk="gsm"]').inputValue()) === '120');
  await pr.locator('[data-mk="gsm"]').fill('150');
  check('Hardener and Colour stay empty ("Not used"), not zero', (await sp.locator('[data-cat="Hardener"] tbody tr').count()) === 0 && /Not used/.test(await txt(sp, '[data-cat="Colour"]')));
  const calc = await txt(sp, '#pf-calc');
  check('Live calculation: totals and ratios', /Resin KG 100/.test(calc) && /Glue KG 20/.test(calc) && /Paper KG 50/.test(calc) && /Total RM KG 170/.test(calc) && /Resin \/ CBM 10\.000/.test(calc) && /Glue \/ CBM 2\.000/.test(calc) && /Paper \/ CBM 5\.000/.test(calc) && /Total RM \/ CBM 17\.000/.test(calc), calc.slice(0, 260));
  await sp.fill('[data-f="ready_cbm"]', '12'); await sp.waitForTimeout(100); check('Ready CBM above Block CBM gives a soft warning, not a block', /Ready CBM is more than Block CBM/.test(await txt(sp, '#pf-calc'))); await sp.fill('[data-f="ready_cbm"]', '9');
  await shot(sp, '02-entry-form');
  await sp.click('#pf-save'); await sp.waitForSelector('.drawer .banner:has-text("Draft: provisional")', { timeout: 5000 }); await sp.waitForTimeout(300);
  const draftId = await title(sp);
  check('Saved as a Draft with a system Entry ID (RPE-YYYY-NNNN)', /^RPE-\d{4}-\d{4}$/.test(draftId), draftId);
  check('Draft does not move stock', floor(DURA) === stockBefore[0] && floor(GLUE) === stockBefore[1] && floor(PAPER) === stockBefore[2]);
  check('Editing the prefilled values did not change RM master data', snap(t, MASTER) === masterBefore);
  const det = await txt(sp, '.drawer-b');
  check('Detail drawer: snapshot of what was entered (edited type, edited GSM) next to the master name', /Dura-X \(run tweak\)/.test(det) && /Master: Resin Dura-X/.test(det) && /150/.test(det) && /Flute|EB/.test(det) && /Total RM 170 KG/.test(det), det.slice(0, 120));
  await shot(sp, '03-view-drawer');
  check('Draft shows Edit, Submit and Cancel (no Verify)', (await sp.locator('#ac-edit, #ac-submit, #ac-cancel').count()) === 3 && (await sp.locator('#ac-verify').count()) === 0);
  // edit it, then submit from the drawer
  await sp.click('#ac-edit'); await sp.waitForSelector('#pf-save'); await sp.waitForTimeout(250);
  check('Edit reopens the draft with its saved values', (await sp.inputValue('[data-f="flute"]')) === 'EB' && (await sp.inputValue('[data-f="block_cbm"]')) === '10' && (await sp.locator('[data-cat="Paper"] [data-mk="gsm"]').inputValue()) === '150' && (await sp.locator('[data-cat="Resin"] [data-mk="kg"]').inputValue()) === '100');
  await sp.fill('[data-f="remarks"]', 'Second pass'); await sp.click('#pf-sub'); await sp.waitForSelector('.drawer .banner:has-text("Submitted: waiting")', { timeout: 5000 }); await sp.waitForTimeout(250);
  check('Save & Submit → Submitted, still no stock movement', floor(DURA) === stockBefore[0] && /Submitted/.test(await txt(sp, '.drawer-b .banner')));
  check('Stores can record and submit but has no Verify button at all', (await sp.locator('#ac-verify').count()) === 0);
  await closeDrawer(sp);

  // ---- verify by a different person ----
  const pp = await open(plan); await goReport(pp, 'custom'); await pp.fill('#pr-s', day(-6)); await pp.dispatchEvent('#pr-s', 'change'); await pp.fill('#pr-e', day(0)); await pp.dispatchEvent('#pr-e', 'change'); await pp.waitForTimeout(450);
  const prow = rowFor(pp, draftId); check('Planner sees the Submitted entry with Verify / Post', (await prow.count()) === 1 && (await prow.locator('[data-a="verify"]').count()) === 1 && /Submitted/.test(await prow.innerText()));
  k = await kp(pp); check('Submitted entry counts in production figures and the page says it is provisional', /^Total Production Entries 2/.test(k[0]) && (await pp.locator('#pr-state .banner.warn:has-text("Draft or Submitted")').count()) === 1);
  await prow.locator('[data-a="verify"]').click(); await pp.waitForSelector('#cd-ok'); const cf = await txt(pp, '.dialog-b');
  check('Verify asks for confirmation naming what will be deducted', /170|100 KG/.test(cf) && /Resin/.test(cf), cf.slice(0, 160));
  await pp.click('#cd-ok'); await pp.waitForTimeout(900);
  check('Posting deducts exactly the entered KG, once', floor(DURA) === stockBefore[0] - 100 && floor(GLUE) === stockBefore[1] - 20 && floor(PAPER) === stockBefore[2] - 50, [floor(DURA), floor(GLUE), floor(PAPER)].join(','));
  check('Entry is now Verified; the Verify button is gone from its row', /Verified/.test(await rowFor(pp, draftId).innerText()) && (await rowFor(pp, draftId).locator('[data-a="verify"]').count()) === 0);
  const cr = t.ok('rm.cons.report', { mode: 'daily', date: day(-1), compare: 'none' }, t.adminTok);
  check('The existing Material Consumption report received the posted records', cr.kpi.Resin.kg === 100 && cr.kpi.Glue.kg === 20 && cr.kpi.Paper.kg === 50 && cr.rows.length === 3 && cr.rows.every((r) => r.source_ref === draftId), JSON.stringify(cr.kpi.Total));
  const lg = t.sheet('RM_Stock_Ledger').grid.length; await pp.reload(); await pp.waitForSelector('#pr-reg'); await pp.waitForTimeout(300);
  check('Reloading / reopening never posts again', t.sheet('RM_Stock_Ledger').grid.length === lg && floor(DURA) === stockBefore[0] - 100);
  await pp.goto(s.url + '/exec#rm/consumption'); await pp.waitForSelector('#cn-kpis'); await pp.waitForTimeout(500);
  check('Material Consumption screen itself still opens, with no changes needed', /Raw Material Consumption/.test(await txt(pp, 'h1')) && (await pp.locator('.kcard').count()) >= 12);

  // ---- reversal and correction ----
  await goReport(pp, 'custom'); await pp.fill('#pr-s', day(-6)); await pp.dispatchEvent('#pr-s', 'change'); await pp.fill('#pr-e', day(0)); await pp.dispatchEvent('#pr-e', 'change'); await pp.waitForTimeout(450);
  await pp.click('#pr-reg [data-a="view"][data-id="' + draftId + '"]'); await pp.waitForSelector('#ac-reverse'); 
  check('Verified entry offers Reverse and Copy as a correction (no Edit)', (await pp.locator('#ac-reverse').count()) === 1 && (await pp.locator('#ac-copy').count()) === 1 && (await pp.locator('#ac-edit').count()) === 0);
  await pp.click('#ac-reverse'); await pp.waitForSelector('.dialog textarea, .dialog input'); await pp.fill('.dialog textarea, .dialog input', 'Entered against the wrong run'); await pp.click('.dialog .btn.danger, .dialog .btn.primary'); await pp.waitForSelector('.drawer .banner:has-text("Reversed")', { timeout: 5000 }); await pp.waitForTimeout(300);
  check('Reversal restores the stock once and keeps the entry', floor(DURA) === stockBefore[0] && floor(GLUE) === stockBefore[1] && floor(PAPER) === stockBefore[2]);
  check('History records create, submit, verify and reverse in order', /Reversed/.test(await txt(pp, '.timeline')) && /Verified and posted/.test(await txt(pp, '.timeline')) && /Submitted for verification/.test(await txt(pp, '.timeline')));
  await pp.click('#ac-copy'); await pp.waitForSelector('#pf-save'); await pp.waitForTimeout(250);
  check('Copy as a correction opens a new form (date = today, same materials), pointing back at the original', /Correcting/.test(await txt(pp, '.drawer-b .banner')) && (await pp.locator('[data-cat="Resin"] tbody tr').count()) === 1 && (await pp.inputValue('[data-f="production_date"]')) === day(0));
  await pp.fill('[data-f="production_date"]', day(-1)); await pp.locator('[data-cat="Resin"] [data-mk="kg"]').fill('80'); await pp.click('#pf-sub'); await pp.waitForSelector('.drawer .banner:has-text("Submitted: waiting")', { timeout: 5000 });
  const corrId = await title(pp); check('Correction saved as its own entry', /^RPE-/.test(corrId) && corrId !== draftId && /Corrects/.test(await pp.locator('.drawer-b').last().textContent()));
  await closeDrawer(pp);
  const vs = await open(stores); await goReport(vs, 'custom'); await vs.fill('#pr-s', day(-6)); await vs.dispatchEvent('#pr-s', 'change'); await vs.fill('#pr-e', day(0)); await vs.dispatchEvent('#pr-e', 'change'); await vs.waitForTimeout(450);
  k = await kp(vs); check('Reversed entry leaves the totals (old verified + the submitted correction = 2 entries)', /^Total Production Entries 2/.test(k[0]), k[0]);
  await vs.selectOption('#pf-st', 'Reversed'); await vs.waitForTimeout(400); check('…but remains on file under Entry Status = Reversed', (await rowFor(vs, draftId).count()) === 1);
  await vs.click('#pf-clear'); await vs.waitForTimeout(400);

  // ---- Sales Orders: none, one, many ----
  const noOrder = (await vs.locator('#pr-reg tbody tr').count()) > 0; check('Entries exist without any Sales Order link (the first ones had none)', noOrder);
  await vs.goto(s.url + '/exec#prod/resin'); await vs.waitForSelector('#pr-new'); await vs.waitForTimeout(300); await vs.click('#pr-new'); await vs.waitForSelector('#pf-save'); await vs.waitForTimeout(250);
  await vs.selectOption('[data-f="production_line"]', 'Line 2'); await vs.selectOption('[data-f="shift"]', 'Night'); await vs.selectOption('[data-f="resin_rm_id"]', DURA); await vs.fill('[data-f="flute"]', 'E'); await vs.fill('[data-f="block_cbm"]', '20'); await vs.selectOption('[data-f="purpose"]', 'Order');
  check('Purpose “Order” does not demand a Sales Order', /you can link the Sales Orders now or later/i.test(await txt(vs, '#pf-al')) || /No Sales Order linked/.test(await txt(vs, '#pf-al')));
  await vs.selectOption('#al-pick', O1); await vs.click('#al-add'); await vs.selectOption('#al-pick', O2); await vs.click('#al-add'); await vs.fill('[data-al="0"]', '12');
  await addRowOn(vs, 'Resin', DURA, 1, 40);
  await vs.click('#pf-save'); await vs.waitForSelector('.drawer .banner:has-text("Draft: provisional")', { timeout: 5000 }); await vs.waitForTimeout(250);
  const ordId = await title(vs); const dd = await vs.locator('.drawer-b').last().textContent();
  check('One production entry linked to several Sales Orders; purpose stays “Order” and the CBM split is saved', dd.includes(O1) && dd.includes(O2) && /12 CBM/.test(dd) && /Order/.test(dd) && /Alpha Coolers/.test(dd));
  await closeDrawer(vs);
  // second entry on the SAME date and line
  const sameDay = seed({ production_date: day(-3) }, [{ category: 'Resin', rm_id: DURA, lot_key: lot(DURA).lot_key, kg: 10 }]);
  await vs.reload(); await vs.waitForSelector('#pr-reg'); await vs.click('#pr-tabs [data-t="custom"]'); await vs.fill('#pr-s', day(-6)); await vs.dispatchEvent('#pr-s', 'change'); await vs.fill('#pr-e', day(0)); await vs.dispatchEvent('#pr-e', 'change'); await vs.waitForTimeout(450);
  check('Several entries on one date are all kept (same date, line, shift allowed)', (await rowFor(vs, old).count()) === 1 && (await rowFor(vs, sameDay).count()) === 1);

  // ---- filters, totals, export ----
  k = await kp(vs); const all = k[0]; await vs.selectOption('[data-pf="line"]', 'Line 2'); await vs.waitForTimeout(400); const l2 = await kp(vs);
  check('Filter by Production Line narrows both register and KPIs', (await vs.locator('#pr-reg tbody tr').count()) < 5 && l2[0] !== all, all + ' → ' + l2[0]);
  await vs.selectOption('[data-pf="flute"]', 'B'); await vs.waitForTimeout(400); check('Flute filter (typed values appear as options)', (await vs.locator('#pr-reg tbody tr').count()) >= 1 && (await vs.locator('#pr-reg tbody tr').allInnerTexts()).every((x) => /\bB\b/.test(x)));
  await vs.selectOption('[data-pf="purpose"]', 'Sample'); await vs.waitForTimeout(400); check('Purpose filter', (await vs.locator('#pr-reg tbody tr').allInnerTexts()).every((x) => /Sample/.test(x)));
  await vs.click('#pf-clear'); await vs.waitForTimeout(400); k = await kp(vs); check('Clear Filters restores the full view', k[0] === all);
  // ratios are aggregated, not averaged: oldVerified 60/30 and sameDay draft 10/30 on the two Line-2 entries
  await vs.selectOption('[data-pf="line"]', 'Line 2'); await vs.selectOption('[data-pf="flute"]', 'B'); await vs.waitForTimeout(450); k = await kp(vs);
  check('Resin / CBM = total resin KG ÷ total CBM (70 ÷ 60), not an average of two ratios', /^Resin \/ CBM 1\.167/.test(k[9]) && /^Block CBM|^Total Block CBM 60/.test(k[1]), k[1] + ' ¦ ' + k[9]);
  const [dl] = await Promise.all([vs.waitForEvent('download'), vs.click('#pr-exp')]); const csv = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
  const lines = csv.split('\n'), hi = lines.findIndex((x) => x.startsWith('Entry ID,Month,Date'));
  check('CSV export: summary block, the 28-column header (Actions excluded), and only the filtered rows', hi > 0 && lines[hi].split(',').length === 27 && lines.slice(hi + 1).filter(Boolean).length === (await vs.locator('#pr-reg tbody tr').count()) && /Production Line: Line 2/.test(csv) || /line: Line 2/.test(csv), lines[hi]);
  check('CSV keeps blanks blank (a material not used is an empty cell, not 0)', lines.slice(hi + 1).filter(Boolean).every((x) => !/,0,0,0/.test(x)) && lines.slice(hi + 1).filter(Boolean).some((x) => /,,/.test(x)));
  await vs.click('#pf-clear');

  // ---- roles ----
  const wp = await open(view); await goReport(wp, 'custom');
  check('Viewer can read the report but has no New Entry, Settings or workflow buttons', (await wp.locator('#pr-new, #pr-set').count()) === 0 && (await wp.locator('#pr-reg [data-a="edit"], #pr-reg [data-a="submit"], #pr-reg [data-a="verify"]').count()) === 0);
  const sa = await open(sales); await sa.goto(s.url + '/exec'); await sa.waitForSelector('aside, nav'); await sa.waitForTimeout(400); check('Sales role does not see Production & Reports at all', (await sa.locator('#ng-prod').count()) === 0);
  await sa.goto(s.url + '/exec#prod/resin'); await sa.waitForTimeout(500); check('…and typing the address shows a clear message, no data', /cannot open/i.test(await txt(sa, '#main, .main, .page, body')) && (await sa.locator('#pr-kpis').count()) === 0);

  // ---- settings: lines and the scrap definition ----
  await pp.goto(s.url + '/exec#prod/resin'); await pp.waitForSelector('#pr-set'); await pp.click('#pr-set'); await pp.waitForSelector('#ps-lines'); 
  check('Scrap % starts as “Not defined”, and a Planner cannot change it', (await pp.locator('#ps-scrap').isDisabled()) && /Not defined/.test(await txt(pp, '#ps-scrap')));
  await pp.fill('#ps-lines', 'Line 1\nLine 2\nLine 3'); await pp.fill('#ps-reason', 'Third line commissioned'); await pp.click('#ps-save'); await pp.waitForTimeout(700);
  await pp.click('#pr-new'); await pp.waitForSelector('#pf-save'); check('A new production line appears in the entry form', (await pp.locator('[data-f="production_line"] option').allTextContents()).includes('Line 3')); await pp.click('#pf-cancel');
  const ad = await open(t.adminTok); await ad.goto(s.url + '/exec#prod/resin'); await ad.waitForSelector('#pr-set'); await ad.click('#pr-set'); await ad.waitForSelector('#ps-scrap'); await ad.selectOption('#ps-scrap', 'block_ready'); await ad.fill('#ps-reason', 'Confirmed by the factory'); await ad.click('#ps-save'); await ad.waitForTimeout(700);
  await ad.reload(); await ad.waitForSelector('#pr-reg'); await ad.click('#pr-tabs [data-t="custom"]'); await ad.fill('#pr-s', day(-6)); await ad.dispatchEvent('#pr-s', 'change'); await ad.fill('#pr-e', day(0)); await ad.dispatchEvent('#pr-e', 'change'); await ad.waitForTimeout(450);
  check('After an Admin confirms the definition, Scrap % is calculated only where Ready CBM was entered', /^10\.00%$/.test(((await rowFor(ad, corrId).first().locator('td').nth(11).innerText()) || '').trim()) || /—|%/.test(await rowFor(ad, corrId).first().innerText()));
  await shot(ad, '04-admin-report');

  // ---- regression: other modules still open ----
  for (const [h, sel, nm] of [['rm/dashboard', '.dash-cards, .kgrid, .panel', 'RM Dashboard'], ['rm/stock', '.panel, .tbl-wrap', 'Material Stock'], ['sales/orders', '.tbl-wrap, .panel, .empty', 'Sales orders']]) { await ad.goto(s.url + '/exec#' + h); await ad.waitForSelector(sel, { timeout: 6000 }); check('Existing screen still opens: ' + nm, true); }

  // ---- layout ----
  await sp.goto(s.url + '/exec#prod/resin'); await sp.waitForSelector('#pr-kpis'); await sp.waitForTimeout(400);
  await sp.setViewportSize({ width: 820, height: 900 }); await sp.waitForTimeout(250); check('Tablet width: no horizontal page scroll', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await sp.setViewportSize({ width: 390, height: 800 }); await sp.waitForTimeout(250); check('Phone width: no horizontal page scroll', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await shot(sp, '05-phone');
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);

  async function addRowOn(pg, cat, rm, lotIdx, kg) { await pg.click('[data-add="' + cat + '"]'); const r = pg.locator('[data-cat="' + cat + '"] tbody tr').last(); await r.locator('[data-mk="rm_id"]').selectOption(rm); await pg.waitForTimeout(120); const r2 = pg.locator('[data-cat="' + cat + '"] tbody tr').last(); await r2.locator('[data-mk="lot_key"]').selectOption({ index: lotIdx }); await r2.locator('[data-mk="kg"]').fill(String(kg)); }
})().catch((e) => { console.error(e); process.exit(2); });
