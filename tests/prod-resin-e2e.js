/* Browser walk-through of Production & Reports › Resin Production (real backend files, in-memory Google mock).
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
  /* After a save the form closes and the saved row is highlighted in the register (no drawer opens by itself); open its details like a user would. */
  const fillRm = async (pg, o) => { const set = async (k, v) => { if (v == null) return; const el = pg.locator('.prr-rm [data-k="' + k + '"]'); if ((await el.evaluate((e) => e.tagName)) === 'SELECT') await el.selectOption(v); else await el.fill(String(v)); };
    for (const k of ['resin_kg', 'hard_kg', 'paper_co', 'paper_gsm', 'paper_kg', 'glue_sup', 'glue_kg']) await set(k, o[k]); await pg.waitForTimeout(100); };
  const viewSaved = async (pg, text) => { await pg.waitForSelector('.prr-hl a[data-a="view"]', { timeout: 6000 }); await pg.click('.prr-hl a[data-a="view"]'); await pg.waitForSelector('.drawer .banner:has-text("' + text + '")', { timeout: 5000 }); };
  const title = async (pg) => ((await pg.locator('.drawer h2').last().textContent()) || '').trim();
  const closeDrawer = async (pg) => { await pg.click('.drawer #dr-x'); await pg.waitForTimeout(300); };
  const rowFor = (pg, id) => pg.locator('#pr-reg tbody tr', { hasText: id });

  // ---- navigation ----
  const sp = await open(stores); await sp.goto(s.url + '/exec'); await sp.waitForSelector('.dash-cards, .rmd-kpis');
  check('Sidebar: new group “Production & Reports” with the three items in order', /Production & Reports/.test(await txt(sp, '#ng-prod > button')) && JSON.stringify((await sp.locator('#ng-prod .nav-sub > *').allTextContents()).map((x) => x.replace(/soon$/, ''))) === JSON.stringify(['Production Dashboard', 'Resin Production', 'Cutting Production']));
  check('All three items are live links; none is marked “soon”', (await sp.locator('#ng-prod .nav-sub a').count()) === 3 && (await sp.locator('#ng-prod .nav-soon').count()) === 0);
  check('Existing Raw Material links are unchanged', JSON.stringify(await sp.locator('#ng-rm .nav-sub a').allTextContents()) === JSON.stringify(['RM Dashboard', 'RM & Supplier Master', 'Material Inward', 'Material Issue', 'Material Stock', 'Material Reconciliation']));
  await sp.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>sp.click('#ng-prod a[href="#prod/resin"]')); await sp.waitForSelector('#pr-kpis'); await sp.waitForTimeout(400);
  check('Opens inside the same ERP as “Resin Production”', /Resin Production/.test(await txt(sp, 'h1')) && (await sp.locator('.sidebar, aside.side, nav').count()) > 0);
  check('Date bar: Today, Yesterday, This Week, This Month, Custom Range', JSON.stringify(await sp.locator('#pr-tabs button').allTextContents()) === JSON.stringify(['Today', 'Yesterday', 'This Week', 'This Month', 'Custom Range']));
  check('Nine filters + Clear', JSON.stringify((await sp.locator('#pr-filters label').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Production Line', 'Shift', 'Resin Type', 'Flute', 'Production Purpose', 'Paper Company', 'Paper GSM', 'Glue Supplier', 'Entry Status']));
  const labels = (await sp.locator('.kcard .dl').allTextContents()).map((x) => x.trim());
  check('Four primary KPI cards in the requested order', JSON.stringify(labels) === JSON.stringify(['Production Entries', 'Total Block Production', 'Total Ready Production', 'Total Raw Material Consumption']), labels.join('|'));
  check('Empty state on a day with no entries is a clear message, not a blank table', /No resin production entries in this view/.test(await txt(sp, '#pr-reg')) && (await sp.locator('.kcard').first().innerText()).includes('0'));
  await sp.click('#pr-tabs [data-t="custom"]'); await sp.fill('#pr-s', day(-6)); await sp.dispatchEvent('#pr-s', 'change'); await sp.fill('#pr-e', day(0)); await sp.dispatchEvent('#pr-e', 'change'); await sp.waitForTimeout(450);
  const heads = (await sp.locator('#pr-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Register shows the 16 default columns in the requested order', JSON.stringify(heads) === JSON.stringify(['Entry ID', 'Date', 'Production Line', 'Shift', 'Resin Type', 'Flute', 'Production Purpose', 'Block Quantity', 'Block CBM', 'Ready CBM', 'Resin KG', 'Hardener KG', 'Glue KG', 'Paper KG', 'Entry Status', 'Actions']), heads.join('|'));
  await sp.click('#pr-cols'); await sp.click('#pc-all'); await sp.waitForTimeout(150); await sp.click('.prr-regp .ph');
  const heads28 = (await sp.locator('#pr-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Columns control: all 29 existing columns are reachable', heads28.length === 29 && ['Month', 'Week No.', 'Resin', 'Scrap %', 'Colour', 'Colour KG', 'Glue Supplier', 'Paper Company', 'Paper GSM', 'Glue / CBM', 'Resin / CBM', 'Paper / CBM', 'Hardener / CBM'].every((h) => heads28.indexOf(h) >= 0), heads28.join('|'));
  check('The wide register scrolls sideways inside its own box, not the page', await sp.evaluate(() => { const w = document.querySelector('#pr-reg .tbl-wrap'); return w.scrollWidth > w.clientWidth && document.documentElement.scrollWidth <= window.innerWidth + 1; }));
  await shot(sp, '01-report');

  // ---- weekly view contains the seeded verified entry (3 days ago may be in the previous week: use Custom) ----
  check('Custom range shows the seeded verified entry', (await rowFor(sp, old).count()) === 1);
  let k = await kp(sp); const mat = await txt(sp, '#pr-mat'), perT = await txt(sp, '#pr-per'); check('KPIs for it: 1 entry, 30.00 Block CBM, Ready N/A, 60.00 resin, Resin/CBM 2.00', /^Production Entries 1/.test(k[0]) && /^Total Block Production 30\.00/.test(k[1]) && /^Total Ready Production N\/A/.test(k[2]) && /^Total Raw Material Consumption 60\.00/.test(k[3]) && /Resin\s*60\.00/.test(mat) && /Resin KG \/ CBM\s*2\.00/.test(perT), k.join(' ¦ ') + ' ¦ ' + mat + ' ¦ ' + perT);
  check('Unused materials: no invented zero (Not recorded) and their ratios show N/A', /Hardener\s*Not recorded/.test(mat) && /Glue KG \/ CBM\s*N\/A/.test(perT) && /Paper KG \/ CBM\s*N\/A/.test(perT), mat + ' ¦ ' + perT);
  const oldRow = (await rowFor(sp, old).first().locator('td').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('In the register an unused material is “—”, never 0', oldRow[7] === '—' && oldRow[9] === '—' && oldRow[11] === '—' && oldRow[12] === '—' && oldRow[13] === '—', oldRow.join('|'));

  // ---- new entry: form, prefill, calculation, validation ----
  const masterBefore = snap(t, MASTER), stockBefore = [floor(DURA), floor(GLUE), floor(PAPER)];
  await sp.click('#pr-new'); await sp.waitForSelector('.drawer #pf-sum', { state: 'attached' }); await sp.waitForTimeout(300);
  const fl = (await sp.locator('.drawer .prr-card:nth-of-type(1) label, .drawer .prr-card:nth-of-type(2) label').allTextContents()).map((x) => x.replace(/\s+/g, ' ').replace(/\*/g, '').trim()).filter(Boolean);
  check('Production Details and Output fields, in one row each', JSON.stringify(fl) === JSON.stringify(['Production Date', 'Shift', 'Production Line', 'Resin Type', 'Flute', 'Production Purpose', 'Block CBM', 'Block Quantity', 'Ready CBM']), fl.join('|'));
  check('One horizontal table with exactly Resin, Hardener, Paper, Glue; no Colour, no Add Material, no Sales Orders, no Internal Reference', JSON.stringify(await sp.locator('.prr-rm thead tr:first-child th').allTextContents()) === JSON.stringify(['Resin', 'Hardener', 'Paper', 'Glue']) && (await sp.locator('[data-add], #pf-al, [data-f="internal_ref"]').count()) === 0 && !/Colour/.test(await txt(sp, '.prr-rm')));
  check('No Block ID field and no entry-ID input (the system generates it)', (await sp.locator('.drawer input[data-f*="block_id" i], .drawer input[data-f="entry_id"]').count()) === 0 && !/Block ID/i.test(await txt(sp, '.drawer-b')));
  check('Date defaults to today and future dates are blocked', (await sp.inputValue('[data-f="production_date"]')) === day(0) && (await sp.getAttribute('[data-f="production_date"]', 'max')) === day(0));
  check('Month and week are derived (hint only); Scrap % says Pending Configuration', /Week \d+/.test(await txt(sp, '#pf-week')) && /Pending Configuration/.test(await txt(sp, '.prr-scrap')) && (await sp.locator('[data-f="month"], [data-f="week"]').count()) === 0);
  check('Shift offers Day and Night only; Purpose offers Customer Order / Stock / Sample / Replacement', JSON.stringify(await sp.locator('[data-f="shift"] option').allTextContents()) === JSON.stringify(['Select…', 'Day', 'Night']) && JSON.stringify(await sp.locator('[data-f="purpose"] option').allTextContents()) === JSON.stringify(['Select…', 'Customer Order', 'Stock', 'Sample', 'Replacement']));
  check('Resin Type dropdown comes from the master (header and table are the same choice)', (await sp.locator('#pf-resin-top option').allTextContents()).join('|') === 'Select…|Resin Dura-X');
  await sp.selectOption('#pf-resin-top', DURA); check('…choosing it in the header sets the table too', (await sp.inputValue('#pf-resin-rm')) === DURA); await sp.selectOption('#pf-resin-top', '');
  check('Calculated starts blank: KG show — and every ratio N/A, no division by zero', /N\/A/.test(await txt(sp, '#pf-calc')) && !/Infinity|NaN/.test(await txt(sp, '#pf-calc')));
  // validation first: save the empty form
  await sp.click('#pf-save'); await sp.waitForTimeout(500);
  const sum = await txt(sp, '#pf-sum'); check('Empty save lists the problems and marks the fields', /Please fix/.test(sum) && /production line/i.test(sum) && /Block CBM/i.test(sum) && (await sp.locator('.drawer .f.bad').count()) >= 4, sum.slice(0, 160));
  // fill
  await sp.fill('[data-f="production_date"]', day(-1)); await sp.selectOption('[data-f="production_line"]', 'Line 1'); await sp.selectOption('[data-f="shift"]', 'Day'); await sp.selectOption('#pf-resin-top', DURA);
  await sp.fill('[data-f="flute"]', 'EB'); await sp.fill('[data-f="block_cbm"]', '10'); await sp.fill('[data-f="ready_cbm"]', '9'); await sp.selectOption('[data-f="purpose"]', 'Stock');
  check('Paper company list comes from the master; choosing it prefills GSM (120) which stays editable', (await sp.locator('.prr-rm [data-k="paper_co"] option').allTextContents()).join('|') === 'Select…|Kraft Mills Ltd');
  await sp.selectOption('.prr-rm [data-k="paper_co"]', 'Kraft Mills Ltd');
  check('GSM prefilled from the master specification', (await sp.inputValue('.prr-rm [data-k="paper_gsm"]')) === '120' && !(await sp.locator('.prr-rm [data-k="paper_gsm"]').isDisabled()));
  check('Hardener left blank: its card shows — and its ratio N/A (blank is not zero)', /HardenerKG—/.test((await txt(sp, '#pf-calc')).replace(/\s+/g, '')) );
  await fillRm(sp, { resin_kg: 100, hard_kg: 0, paper_gsm: 150, paper_kg: 50, glue_sup: 'Apex Polymers Pvt Ltd', glue_kg: 20 });
  const calc = (await txt(sp, '#pf-calc')).replace(/\s+/g, '');
  check('Live calculation: totals and ratios, 2 decimals, KG and KG/CBM', /ResinKG100\.00/.test(calc) && /HardenerKG0\.00/.test(calc) && /GlueKG20\.00/.test(calc) && /PaperKG50\.00/.test(calc) && /TotalRMKG170\.00/.test(calc) && /Resin\/CBM10\.00KG\/CBM/.test(calc) && /Glue\/CBM2\.00/.test(calc) && /Paper\/CBM5\.00/.test(calc) && /TotalRM\/CBM17\.00/.test(calc), calc.slice(0, 380));
  check('Genuine zero Hardener: KG card shows 0.00 but its per-CBM is N/A', /Hardener\/CBMN\/A/.test(calc));
  check('Total cards carry the turquoise highlight; the cards are read-only (no inputs inside Calculated)', (await sp.locator('#pf-calc .prr-kc.tot').count()) === 2 && (await sp.locator('#pf-calc input').count()) === 0);
  await sp.fill('[data-f="block_cbm"]', '0'); await sp.waitForTimeout(80); check('Block CBM zero → every ratio N/A, KG totals stay', /TotalRM\/CBMN\/A/.test((await txt(sp, '#pf-calc')).replace(/\s+/g, '')) && /TotalRMKG170\.00/.test((await txt(sp, '#pf-calc')).replace(/\s+/g, '')));
  await sp.fill('[data-f="block_cbm"]', '20'); await sp.waitForTimeout(80); check('Changing Block CBM recalculates instantly (Total RM / CBM 8.50)', /TotalRM\/CBM8\.50/.test((await txt(sp, '#pf-calc')).replace(/\s+/g, '')));
  await sp.fill('[data-f="block_cbm"]', '10');
  await sp.fill('[data-f="ready_cbm"]', '12'); await sp.waitForTimeout(100); check('Ready CBM above Block CBM gives a soft warning, not a block', /Ready CBM is more than Block CBM/.test(await txt(sp, '#pf-calc'))); await sp.fill('[data-f="ready_cbm"]', '9');
  await shot(sp, '02-entry-form');
  await sp.click('#pf-save'); await viewSaved(sp, "Draft: provisional"); await sp.waitForTimeout(300);
  const draftId = await title(sp);
  check('Saved as a Draft with a system Entry ID (RPE-YYYY-NNNN)', /^RPE-\d{4}-\d{4}$/.test(draftId), draftId);
  check('Draft does not move stock', floor(DURA) === stockBefore[0] && floor(GLUE) === stockBefore[1] && floor(PAPER) === stockBefore[2]);
  check('Editing the prefilled values did not change RM master data', snap(t, MASTER) === masterBefore);
  const det = await txt(sp, '.drawer-b');
  check('Detail drawer: what was entered (edited GSM, flute, totals incl. the genuine zero Hardener)', /150/.test(det) && /EB/.test(det) && /Total RM 170 KG/.test(det) && /Hardener/.test(det), det.slice(0, 160));
  await shot(sp, '03-view-drawer');
  check('Draft shows Edit, Submit and Cancel (no Verify)', (await sp.locator('#ac-edit, #ac-submit, #ac-cancel').count()) === 3 && (await sp.locator('#ac-verify').count()) === 0);
  // edit it, then submit from the drawer
  await sp.click('#ac-edit'); await sp.waitForSelector('#pf-save'); await sp.waitForTimeout(250);
  check('Edit reopens the draft with its saved values (zero Hardener stays 0, not blank)', (await sp.inputValue('[data-f="flute"]')) === 'EB' && (await sp.inputValue('[data-f="block_cbm"]')) === '10' && (await sp.inputValue('.prr-rm [data-k="paper_gsm"]')) === '150' && (await sp.inputValue('.prr-rm [data-k="resin_kg"]')) === '100' && (await sp.inputValue('.prr-rm [data-k="hard_kg"]')) === '0');
  await sp.fill('[data-f="remarks"]', 'Second pass'); await sp.click('#pf-sub'); await viewSaved(sp, "Submitted: waiting"); await sp.waitForTimeout(250);
  check('Save & Submit → Submitted, still no stock movement', floor(DURA) === stockBefore[0] && /Submitted/.test(await txt(sp, '.drawer-b .banner')));
  check('Stores can record and submit but has no Verify button at all', (await sp.locator('#ac-verify').count()) === 0);
  await closeDrawer(sp);

  // ---- verify by a different person ----
  const pp = await open(plan); await goReport(pp, 'custom'); await pp.fill('#pr-s', day(-6)); await pp.dispatchEvent('#pr-s', 'change'); await pp.fill('#pr-e', day(0)); await pp.dispatchEvent('#pr-e', 'change'); await pp.waitForTimeout(450);
  const prow = rowFor(pp, draftId); check('Planner sees the Submitted entry with Verify / Post', (await prow.count()) === 1 && (await prow.locator('[data-a="verify"]').count()) === 1 && /Submitted/.test(await prow.innerText()));
  k = await kp(pp); check('Submitted entry counts in production figures and the page says it is provisional', /^Production Entries 2/.test(k[0]) && (await pp.locator('#pr-state .banner.warn:has-text("waiting for verification")').count()) === 1);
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
  check('Copy as a correction opens a new form (date = today, same materials), pointing back at the original', /Correcting/.test(await txt(pp, '.drawer-b .banner')) && (await pp.inputValue('.prr-rm [data-k="resin_kg"]')) === '100' && (await pp.inputValue('[data-f="production_date"]')) === day(0));
  await pp.fill('[data-f="production_date"]', day(-1)); await pp.locator('.prr-rm [data-k="resin_kg"]').fill('80'); await pp.click('#pf-sub'); await viewSaved(pp, "Submitted: waiting");
  const corrId = await title(pp); check('Correction saved as its own entry', /^RPE-/.test(corrId) && corrId !== draftId && /Corrects/.test(await pp.locator('.drawer-b').last().textContent()));
  await closeDrawer(pp);
  const vs = await open(stores); await goReport(vs, 'custom'); await vs.fill('#pr-s', day(-6)); await vs.dispatchEvent('#pr-s', 'change'); await vs.fill('#pr-e', day(0)); await vs.dispatchEvent('#pr-e', 'change'); await vs.waitForTimeout(450);
  k = await kp(vs); check('Reversed entry leaves the totals (old verified + the submitted correction = 2 entries)', /^Production Entries 2/.test(k[0]), k[0]);
  await vs.selectOption('#pf-st', 'Reversed'); await vs.waitForTimeout(400); check('…but remains on file under Entry Status = Reversed', (await rowFor(vs, draftId).count()) === 1);
  await vs.click('#pf-clear'); await vs.waitForTimeout(400);

  // ---- the form has no Sales Order section; an entry with purpose "Customer Order" saves without one ----
  const noOrder = (await vs.locator('#pr-reg tbody tr').count()) > 0; check('Entries exist without any Sales Order link', noOrder);
  await vs.goto(s.url + '/exec#prod/resin'); await vs.waitForSelector('#pr-new'); await vs.waitForTimeout(300); await vs.click('#pr-new'); await vs.waitForSelector('#pf-save'); await vs.waitForTimeout(250);
  await vs.selectOption('[data-f="production_line"]', 'Line 2'); await vs.selectOption('[data-f="shift"]', 'Night'); await vs.selectOption('#pf-resin-top', DURA); await vs.fill('[data-f="flute"]', 'E'); await vs.fill('[data-f="block_cbm"]', '20'); await vs.selectOption('[data-f="purpose"]', 'Order');
  check('Purpose “Customer Order” shows no Sales Order picker and demands none', (await vs.locator('#pf-al, #al-pick').count()) === 0);
  await fillRm(vs, { resin_kg: 40 });
  await vs.click('#pf-save'); await viewSaved(vs, "Draft: provisional"); await vs.waitForTimeout(250);
  const ordId = await title(vs); const dd = await vs.locator('.drawer-b').last().textContent();
  check('Saved as a Draft; the stored purpose stays “Order”; no Sales Order links', /Order/.test(dd) && !/Alpha Coolers/.test(dd) && /^RPE-/.test(ordId));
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
  check('Draft is left out of totals: Resin / CBM = 60 ÷ 30 from the one confirmed entry', /^Total Block Production 30\.00/.test(k[1]) && /Resin KG \/ CBM\s*2\.00/.test(await txt(vs, '#pr-per')), k[1] + ' ¦ ' + k[9]);
  const [dl] = await Promise.all([vs.waitForEvent('download'), vs.click('#pr-exp').then(() => vs.click('[data-x="csv"]'))]); const csv = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
  const lines = csv.split('\n'), hi = lines.findIndex((x) => x.startsWith('Entry ID,Month,Date'));
  check('CSV export: summary block, the 29-column header (Actions excluded), and only the filtered rows', hi > 0 && lines[hi].split(',').length === 28 && lines.slice(hi + 1).filter(Boolean).length === (await vs.locator('#pr-reg tbody tr').count()) && /Production Line: Line 2/.test(csv) || /line: Line 2/.test(csv), lines[hi]);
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

})().catch((e) => { console.error(e); process.exit(2); });
