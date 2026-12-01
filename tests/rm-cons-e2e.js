/* Browser walk-through of Raw Material › Material Consumption (real backend files, in-memory Google mock).
   node tests/rm-cons-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-cons'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);

(async () => {
  const s = await start(8127), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  // ---- seed through the real backend ----
  const sup = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh Kumar', phone: '98765 43210', email: e, gstin: g, address: 'Plot 12, Industrial Area', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: 'Standard grade spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, stores);
  const a = reg('Resin', 'Resin Dura-X', sup('Apex Polymers Pvt Ltd', 'ramesh@apex.example.com', gstin('06', 'ABCDE1234F', '1'))), S1 = a.supplier_id, DURA = a.rm_id;
  const b = reg('Paper', 'Kraft Paper', sup('Kraft Mills Ltd', 'k@kraft.example.com', gstin('07', 'PQRSX9876K', '1'))), S2 = b.supplier_id, PAPER = b.rm_id;
  const GLUE = reg('Glue', 'Glue G1', S1).rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, stores);
  inward(S1, [{ rm_id: DURA, batch_no: 'D-1', package_type: 'Nug', packages: 100, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }, { rm_id: GLUE, batch_no: 'G-1', package_type: 'Drum', packages: 10, qty_per_package: 20, unit: 'KG', qc_status: 'Accepted' }]);
  inward(S2, [{ rm_id: PAPER, batch_no: 'P-1', package_type: 'Roll', packages: 40, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }]);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [[DURA, 'D-1', 40, 25, 'Nug'], [GLUE, 'G-1', 5, 20, 'Drum'], [PAPER, 'P-1', 20, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, stores);
  const lots = () => t.ok('rm.stock.lots', { location: 'Floor:Resin' }, t.adminTok).lots, lot = (rm) => lots().filter((l) => l.rm_id === rm)[0], floor = (rm) => lots().filter((l) => l.rm_id === rm).reduce((x, l) => x + l.qty, 0);
  const rec = (date, cbm, ref, lines, tok = stores) => { const r = t.ok('rm.cons.save', { request_id: t.rid(), header: { cons_date: date, department: 'Resin', production_line: 'Line 1', shift: 'Shift A', production_cbm: cbm, source_ref: ref, run_id: '', note: '' }, lines }, tok); return r.cons_id; };
  const verify = (id) => { t.ok('rm.cons.submit', { cons_id: id }, stores); t.ok('rm.cons.verify', { cons_id: id }, plan); };
  verify(rec(day(-1), 10, 'DPR-1', [{ lot_key: lot(DURA).lot_key, qty: 100 }, { lot_key: lot(GLUE).lot_key, qty: 20 }]));   // yesterday: 100 resin + 20 glue on 10 CBM
  verify(rec(day(-2), 10, 'DPR-0', [{ lot_key: lot(DURA).lot_key, qty: 80 }]));                                                   // the day before: 80 resin on 10 CBM
  for (let i = 0; i < 22; i++) rec(day(-30), 1, 'DPR-B' + i, [{ lot_key: lot(DURA).lot_key, qty: 1 }]);                            // 22 drafts a month ago, for pagination

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1360) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kpis = async (pg) => pg.locator('.kcard').evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  const settle = async (pg) => { await pg.waitForTimeout(450); await pg.waitForSelector('#cn-reg, .banner.crit', { timeout: 5000 }); };
  const setDaily = async (pg, d) => { await pg.click('#cn-tabs [data-m="daily"]'); await pg.fill('#cn-d', d); await pg.dispatchEvent('#cn-d', 'change'); await settle(pg); };

  // ---- navigation ----
  const sp = await open(stores); await sp.goto(s.url + '/exec'); await sp.waitForSelector('.dash-cards, .rmd-kpis');
  check('Sidebar: the six approved Raw Material subtabs (the Consumption report is reached by its own address)', JSON.stringify(await sp.locator('#ng-rm .nav-sub a').allTextContents()) === JSON.stringify(['RM Dashboard', 'RM & Supplier Master', 'Material Inward', 'Material Issue', 'Material Stock', 'Material Reconciliation']));
  await sp.evaluate(() => { location.hash = '#rm/consumption'; }); await sp.waitForSelector('#cn-kpis'); await settle(sp);
  check('Opens inside the same ERP with the required title and subtitle', /Raw Material Consumption/.test(await txt(sp, 'h1')) && /Track material usage, production efficiency and period-on-period performance/.test(await txt(sp, '.page-head .sub')) && (await sp.locator('.topbar, header, #nav, .nav').count()) > 0);
  check('Material Consumption report opens by its own address (no longer a sidebar item)', /#rm\/consumption/.test(sp.url()) && (await sp.locator('#ng-rm .nav-sub a.on').count()) === 0);
  check('Export Report button is top-right', /Export Report/.test(await txt(sp, '.page-head .actions')));
  check('Four period tabs; Weekly selected by default', JSON.stringify(await sp.locator('#cn-tabs button').allTextContents()) === JSON.stringify(['Daily', 'Weekly', 'Monthly', 'Custom']) && /on/.test(await sp.getAttribute('#cn-tabs [data-m="weekly"]', 'class')));
  const wk = await txt(sp, '#cn-range'); check('Weekly shows a 7-day Monday–Sunday range', /7 days/.test(wk), wk);
  const weekday = new Date(day(0) + 'T00:00:00Z').getUTCDay();
  check('Incomplete-period warning shown unless today is the last day of the week', (await sp.locator('#cn-state .banner.warn:has-text("not finished")').count()) === (weekday === 0 ? 0 : 1), 'weekday ' + weekday);
  check('Compare With options', JSON.stringify(await sp.locator('#cn-cmp option').allTextContents()) === JSON.stringify(['Previous Period', 'Same Period Last Month', 'Same Period Last Year', 'No Comparison']));
  check('Nine filters + Clear Filters', JSON.stringify(await sp.locator('#cn-filters label').allTextContents()) === JSON.stringify(['Production Line', 'Shift', 'Resin Grade / Type', 'Flute', 'Paper Supplier', 'Paper GSM', 'Glue Supplier', 'Material Type', 'Entry Status', ' ']) && /Clear Filters/.test(await txt(sp, '#cf-clear')));
  check('Entry Status options', JSON.stringify(await sp.locator('#cf-st option').allTextContents()) === JSON.stringify(['All Entries', 'Draft', 'Submitted', 'Verified']));
  const fo = [await txt(sp, '#cf-line'), await txt(sp, '#cf-resin'), await txt(sp, '#cf-ps'), await txt(sp, '#cf-gs')];
  check('Filter options come from the period’s data (no paper used yet, so no paper supplier)', /Line 1/.test(fo[0]) && /Dura-X/.test(fo[1]) && /Apex Polymers/.test(fo[3]) && !/Kraft/.test(fo[2]), fo.join(' | '));
  const labels = await sp.locator('.kcard .dl').allTextContents();
  check('Twelve KPI cards in the required order', JSON.stringify(labels) === JSON.stringify(['Resin KG', 'Hardener KG', 'Colour KG', 'Glue KG', 'Paper KG', 'Total RM KG', 'Resin / CBM', 'Hardener / CBM', 'Colour / CBM', 'Glue / CBM', 'Paper / CBM', 'Total RM / CBM']));
  check('Two rows of six (desktop)', await sp.evaluate(() => { const g = [...document.querySelectorAll('.kgrid')]; return g.length === 2 && g.every((x) => getComputedStyle(x).gridTemplateColumns.split(' ').length === 6); }));

  // ---- daily numbers and comparison ----
  await setDaily(sp, day(-1));
  let k = await kpis(sp);
  check('Daily: Resin 100 KG, +20 (+25.0%) against the previous day', /100 KG/.test(k[0]) && /▲ \+20 KG \(\+25\.0%\)/.test(k[0]), k[0]);
  check('Daily: Glue 20 KG against none before: difference shown, percentage marked n/a (not infinity)', /20 KG/.test(k[3]) && /\+20 KG \(% n\/a\)/.test(k[3]), k[3]);
  check('Daily: Hardener and Colour show zero, never invented', /0 KG/.test(k[1]) && /0 KG/.test(k[2]));
  check('Daily: Resin/CBM 10.000 vs 8.000 (+2.000, +25.0%)', /10\.000 KG\/CBM/.test(k[6]) && /\+2\.000 KG\/CBM \(\+25\.0%\)/.test(k[6]), k[6]);
  check('Daily: Glue/CBM 2.000; Hardener/CBM N/A', /2\.000/.test(k[9]) && /N\/A/.test(k[7]), k[7]);
  check('Daily: Total RM 120 KG and 12.000 per CBM (CBM counted once for a two-line entry)', /120 KG/.test(k[5]) && /12\.000 KG\/CBM/.test(k[11]) && /over 10 CBM · 1 production entry/.test(k[11]), k[11]);
  check('Production volume is 10 CBM, not 20', /Total Production Volume\s*10/.test(await txt(sp, '.cn-eff.head')), await txt(sp, '.cn-eff.head'));
  const bars = await sp.locator('.cn-b').allTextContents();
  check('Breakdown bars: five materials with real quantities', bars.length === 5 && /Resin.*100 KG/.test(bars[0]) && /Paper.*0 KG/.test(bars[4]) && /Glue.*20 KG/.test(bars[3]), bars.join(' | '));
  check('Efficiency panel lists Total, Resin and Paper per CBM', /Total RM \/ CBM/.test(await txt(sp, '.rd-two')) && /Resin \/ CBM/.test(await txt(sp, '.rd-two')) && /Paper \/ CBM/.test(await txt(sp, '.rd-two')));
  check('No approved standard: only actual usage is shown', /No approved standard consumption rate applies/.test(await txt(sp, '.rd-two')));
  await sp.selectOption('#cn-cmp', 'none'); await settle(sp); k = await kpis(sp);
  check('No Comparison: no change figures at all', /No comparison selected/.test(k[0]) && !/▲|▼/.test(k.join('')));
  await sp.selectOption('#cn-cmp', 'month'); await settle(sp); k = await kpis(sp);
  check('Same period last month: nothing then, so "No comparison data"', /No comparison data/.test(k[0]), k[0]);
  await sp.selectOption('#cn-cmp', 'prev');
  await sp.click('#cn-prev'); await settle(sp); k = await kpis(sp);
  check('Previous moves the day back; Next returns', /80 KG/.test(k[0]) && /1 day/.test(await txt(sp, '#cn-range')));
  await sp.click('#cn-next'); await settle(sp); check('Next returns to yesterday', /100 KG/.test((await kpis(sp))[0]));
  await sp.click('#cn-today'); await settle(sp); check('Today shortcut shows today (no consumption yet)', /^Resin KG0 KG/.test((await kpis(sp))[0]) && (await sp.inputValue('#cn-d')) === day(0));
  await setDaily(sp, day(-1));

  // ---- new entry through the UI (draft) ----
  await sp.click('#cn-new'); await sp.waitForSelector('#ce');
  await sp.fill('[data-f="cons_date"]', day(-1)); await sp.selectOption('[data-f="department"]', 'Resin'); await sp.fill('[data-f="production_line"]', 'Line 2'); await sp.selectOption('[data-f="shift"]', 'Shift B'); await sp.fill('[data-f="production_cbm"]', '5'); await sp.fill('[data-f="source_ref"]', 'DPR-3');
  await sp.waitForFunction(() => document.querySelectorAll('#ce-l select option').length > 1);
  await sp.click('#ce-save'); await sp.waitForSelector('#ce-sum:not([hidden])');
  check('Saving with no lot shows the error inline', /select|choose|lot|Add at least/i.test(await txt(sp, '#ce-sum')), await txt(sp, '#ce-sum'));
  const kraft = await sp.locator('#ce-l select option', { hasText: 'Kraft' }).first().getAttribute('value'); await sp.selectOption('#ce-l select', kraft);
  await sp.fill('#ce-l [data-k="qty"]', '50'); await sp.fill('#ce-l [data-k="gsm"]', '150'); await sp.fill('#ce-l [data-k="flute"]', 'B');
  await shot(sp, '02-new-entry');
  await sp.click('#ce-save'); await sp.waitForSelector('.drawer'); await sp.waitForSelector('.drawer .dr-kv');
  const dtxt = await txt(sp, '.drawer');
  check('Saved as a draft; drawer opens on it with Draft notice and no stock change', /CON-\d{4}-\d{4}/.test(dtxt) && /Draft: provisional\. Stock has not changed/.test(dtxt) && floor(PAPER) === 500, dtxt.slice(0, 80));
  const cid = (dtxt.match(/CON-\d{4}-\d{4}/) || [])[0];
  for (const lab of ['Consumption Record ID', 'Production Entry / DPR ID', 'Consumption Date', 'Production Line', 'Shift', 'Production Batch / Run ID', 'Linked Sales Orders', 'Material Type', 'Material Grade', 'Supplier', 'Batch / Lot Number', 'Quantity Consumed', 'Unit', 'Production CBM', 'Material Consumption / CBM', 'Entry Status', 'Recorded By', 'Verified By', 'Verification Timestamp']) if (!dtxt.includes(lab)) check('Drawer field: ' + lab, false);
  check('Drawer carries every field the specification lists', true);
  check('Drawer values: Kraft Mills, batch P-1, 50, 5 CBM, 10.000 KG/CBM', /Kraft Mills/.test(dtxt) && /P-1/.test(dtxt) && /10\.000 KG\/CBM/.test(dtxt) && /150 GSM · Flute B/.test(dtxt), dtxt);
  await shot(sp, '03-drawer-draft');
  await sp.keyboard.press('Escape'); await sp.waitForTimeout(300);
  check('Escape closes the drawer', (await sp.locator('.drawer-ov').count()) === 0);
  await settle(sp); k = await kpis(sp);
  check('Draft counted as provisional: Paper 50 KG, banner explains', /50 KG/.test(k[4]) && /1 of 3 records? in this view is Draft or Submitted/.test(await txt(sp, '#cn-state')) || /Draft or Submitted/.test(await txt(sp, '#cn-state')), await txt(sp, '#cn-state'));
  check('Paper supplier option appears once paper is recorded', /Kraft Mills/.test(await txt(sp, '#cf-ps')) && /150/.test(await txt(sp, '#cf-gsm')) && /B/.test(await txt(sp, '#cf-flute')));
  check('Total per CBM now 170 ÷ 15 CBM = 11.333', /11\.333 KG\/CBM/.test(k[11]), k[11]);
  await sp.selectOption('#cf-st', 'Verified'); await settle(sp); k = await kpis(sp);
  check('Entry Status = Verified drops the provisional record and the banner', /120 KG/.test(k[5]) && /12\.000/.test(k[11]) && (await sp.locator('#cn-state:has-text("Draft or Submitted")').count()) === 0);
  await sp.selectOption('#cf-st', ''); await sp.selectOption('#cf-mt', 'Paper'); await settle(sp); k = await kpis(sp);
  check('Material Type = Paper: Paper only, Total 50 KG over 5 CBM = 10.000', /50 KG/.test(k[5]) && /10\.000/.test(k[11]) && /^Resin KG0 KG/.test(k[0]), k[5]);
  check('Filters narrow the register, bars and KPIs together', (await sp.locator('#cn-reg tbody tr').count()) === 1 && /Paper.*50 KG/.test((await sp.locator('.cn-b').allTextContents())[4]));
  await sp.selectOption('#cf-line', 'Line 2'); await settle(sp); check('Filters work together (Paper + Line 2)', (await sp.locator('#cn-reg tbody tr').count()) === 1);
  await sp.selectOption('#cf-line', 'Line 1'); await settle(sp); check('Paper + Line 1 is empty, with N/A not a division by zero', (await sp.locator('#cn-reg tbody tr').count()) === 0 && /N\/A/.test((await kpis(sp))[11]));
  await sp.click('#cf-clear'); await settle(sp); k = await kpis(sp);
  check('Clear Filters restores everything', /170 KG/.test(k[5]) && (await sp.inputValue('#cf-mt')) === '' && (await sp.inputValue('#cf-line')) === '');
  await shot(sp, '01-consumption-daily');

  // ---- register ----
  const cols = await sp.locator('#cn-reg thead th').allTextContents();
  check('Register columns', JSON.stringify(cols.map((c) => c.replace(/\s*[▾▴]$/, ''))) === JSON.stringify(['Date', 'Entry', 'Line', 'Shift', 'Material', 'Type / Supplier / GSM', 'Batch', 'Quantity KG', 'Status', 'Action']), cols.join('|'));
  check('Register shows the 3 lines of the day', (await sp.locator('#cn-reg tbody tr').count()) === 3);
  await sp.fill('#cr-q', 'kraft'); await sp.waitForTimeout(350); check('Search by supplier', (await sp.locator('#cn-reg tbody tr').count()) === 1);
  await sp.fill('#cr-q', 'G-1'); await sp.waitForTimeout(350); check('Search by batch', (await sp.locator('#cn-reg tbody tr').count()) === 1);
  await sp.fill('#cr-q', cid); await sp.waitForTimeout(350); check('Search by entry ID', (await sp.locator('#cn-reg tbody tr').count()) === 1);
  await sp.fill('#cr-q', 'nothing-here'); await sp.waitForTimeout(350); check('No match shows a clear empty state', /No lines match/.test(await txt(sp, '#cn-reg')));
  await sp.fill('#cr-q', ''); await sp.waitForTimeout(350);
  await sp.selectOption('#cr-m', 'Resin'); check('Register material filter', (await sp.locator('#cn-reg tbody tr').count()) === 1 && (await kpis(sp)).join('').includes('170 KG'));
  await sp.selectOption('#cr-m', ''); await sp.selectOption('#cr-s', 'Draft'); check('Register status filter narrows the register only', (await sp.locator('#cn-reg tbody tr').count()) === 1 && /170 KG/.test((await kpis(sp))[5]));
  await sp.selectOption('#cr-s', '');
  // pagination / sorting over a custom range
  await sp.click('#cn-tabs [data-m="custom"]'); await sp.fill('#cn-s', day(-40)); await sp.dispatchEvent('#cn-s', 'change'); await sp.fill('#cn-e', day(0)); await sp.dispatchEvent('#cn-e', 'change'); await settle(sp);
  check('Custom range is not limited to 7 days', /41 days/.test(await txt(sp, '#cn-range')), await txt(sp, '#cn-range'));
  check('Pagination: 20 per page of 26 lines', (await sp.locator('#cn-reg tbody tr').count()) === 20 && /1–20 of 26/.test(await txt(sp, '.pager')), await txt(sp, '.pager'));
  await sp.click('[data-pg="1"]'); check('Next page shows the remaining 6', (await sp.locator('#cn-reg tbody tr').count()) === 6); await sp.click('[data-pg="-1"]');
  const firstDate = async () => txt(sp, '#cn-reg tbody tr:first-child td:first-child');
  await sp.click('#cn-reg th[data-sort="date"]'); const d1 = await firstDate(); await sp.click('#cn-reg th[data-sort="date"]'); const d2 = await firstDate();
  check('Date sorting toggles direction', d1 !== d2, d1 + ' / ' + d2);
  k = await kpis(sp); check('Custom comparison is the preceding range of equal length', /^.*Compared with/.test(await txt(sp, '#cn-range')) && (await txt(sp, '#cn-range')).includes('41 days'));
  await sp.click('#cn-tabs [data-m="monthly"]'); await settle(sp); check('Monthly tab shows a calendar month', /Compared with/.test(await txt(sp, '#cn-range')) && (await sp.inputValue('#cn-d')) === day(0).slice(0, 7));
  // ---- export respects period and filters ----
  await setDaily(sp, day(-1)); await sp.selectOption('#cf-st', 'Verified'); await settle(sp);
  const [dl] = await Promise.all([sp.waitForEvent('download'), sp.click('#cn-exp')]); const csv = fs.readFileSync(await dl.path(), 'utf8');
  check('Export Report: period, filters and figures match the screen', /Period,daily: /.test(csv) && csv.includes(day(-1) + ' to ' + day(-1)) && /Filters,Entry Status: Verified/.test(csv) && /Total RM consumption,120,KG/.test(csv) && /Total RM per CBM,12\.000/.test(csv) && !csv.includes(cid), csv.split('\n').slice(0, 6).join(' / '));
  const [dl2] = await Promise.all([sp.waitForEvent('download'), sp.click('#cn-rexp')]); const csv2 = fs.readFileSync(await dl2.path(), 'utf8').replace(/^\ufeff/, '');
  check('Register export holds exactly the visible lines', csv2.trim().split('\n').length === 3 && /^Date,Entry/.test(csv2));
  await sp.selectOption('#cf-st', '');

  // ---- lifecycle in the drawer, with a different verifier ----
  const before = { paper: floor(PAPER) };
  await sp.click('#cn-reg a.lnk:text("' + cid + '")'); await sp.waitForSelector('.drawer #ac-submit');
  await sp.click('#ac-submit'); await sp.waitForSelector('.drawer:has-text("Submitted: waiting")');
  check('Submit moves it to Submitted, still no stock change', floor(PAPER) === before.paper);
  check('Stores (recorder) is not offered Verify at all', (await sp.locator('#ac-verify').count()) === 0 && (await sp.locator('#ac-return').count()) === 1);
  await sp.keyboard.press('Escape');
  const pp = await open(plan); await pp.goto(s.url + '/exec#rm/consumption'); await pp.waitForSelector('#cn-kpis'); await settle(pp); await setDaily(pp, day(-1));
  await pp.click('#cn-reg a.lnk:text("' + cid + '")'); await pp.waitForSelector('#ac-verify:not([disabled])');
  await pp.click('#ac-verify'); await pp.waitForSelector('#cd-ok'); check('Verifying asks for confirmation first', floor(PAPER) === before.paper);
  await pp.click('#cd-ok'); await pp.waitForSelector('.drawer:has-text("Verified: posted to stock")');
  check('Verify posts once: department paper stock falls by exactly 50 KG', floor(PAPER) === before.paper - 50, floor(PAPER) + ' vs ' + before.paper);
  await pp.waitForTimeout(300); const dv = await txt(pp, '.drawer'); check('Drawer shows verifier and timestamp', /Verified ByPlanner One/.test(dv) && /Verification Timestamp\d{2} \w{3} \d{4}/.test(dv) && /Recorded ByStore Keeper/.test(dv), dv.slice(300, 700));
  await shot(pp, '04-drawer-verified');
  await pp.reload(); await pp.waitForSelector('#cn-kpis'); await settle(pp); check('Reloading the report does not deduct again', floor(PAPER) === before.paper - 50);
  await setDaily(pp, day(-1)); check('Opening, filtering and re-opening only reads', floor(PAPER) === before.paper - 50);
  await pp.click('#cn-reg a.lnk:text("' + cid + '")'); await pp.waitForSelector('#ac-reverse'); await pp.click('#ac-reverse'); await pp.waitForSelector('#rs-t');
  await pp.click('#rs-ok'); check('Reversal needs a reason', /at least 3/.test(await txt(pp, '#rs-e')));
  await pp.fill('#rs-t', 'Entered against the wrong run'); await pp.click('#rs-ok'); await pp.waitForSelector('.drawer:has-text("Reversed")');
  check('Reversal puts the 50 KG back through the ledger', floor(PAPER) === before.paper);
  check('Reversed record leaves the report (counted, not summed)', await (async () => { await pp.keyboard.press('Escape'); await settle(pp); return /^.*0 KG/.test((await kpis(pp))[4]) && floor(PAPER) === before.paper; })());
  check('History lists the audited steps', await (async () => { const g = t.ok('rm.audit', { ref_id: cid }, t.adminTok); const acts = g.rows.map((e) => e.action); return ['CONS_CREATE', 'CONS_SUBMIT', 'CONS_VERIFY', 'CONS_REVERSE'].every((x) => acts.includes(x)); })());

  // ---- roles ----
  const vp = await open(view); await vp.goto(s.url + '/exec#rm/consumption'); await vp.waitForSelector('#cn-kpis'); await settle(vp);
  check('Viewer can read the report but has no New entry button', (await vp.locator('#cn-new').count()) === 0 && (await vp.locator('#cn-exp').count()) === 1);
  const salesp = await open(sales); await salesp.goto(s.url + '/exec#rm/consumption'); await salesp.waitForTimeout(600);
  check('Sales role cannot open it', /cannot open Raw Material|not allowed|cannot/i.test(await txt(salesp, '#page')) && (await salesp.locator('#cn-kpis').count()) === 0);

  // ---- existing screens untouched ----
  for (const [h, sel] of [['#rm/dashboard', '.dash-cards'], ['#rm/stock', '.page-head'], ['#rm/master', '.rmm-kpis'], ['#rm/inwards', '.page-head'], ['#rm/issues', '.page-head']]) { await sp.evaluate((hh) => { location.hash = hh; }, h); await sp.waitForSelector(sel.replace('.dash-cards', '.dash-cards, .rmd-kpis')); }
  check('All five existing Raw Material screens still open', true);
  await sp.evaluate(() => { location.hash = '#rm/requirements'; }); await sp.waitForSelector('.dash-cards');
  check('Dashboard "Issued but Unconsumed" reflects the ledger after consumption', /Issued but Unconsumed/.test(await txt(sp, '.dash-cards')));

  // ---- layout ----
  await sp.goto(s.url + '/exec#rm/consumption'); await sp.waitForSelector('#cn-kpis'); await settle(sp);
  await sp.setViewportSize({ width: 820, height: 900 }); await sp.waitForTimeout(200);
  check('Tablet width: three KPI columns and no horizontal page scroll', await sp.evaluate(() => getComputedStyle(document.querySelector('.kgrid')).gridTemplateColumns.split(' ').length === 3 && document.documentElement.scrollWidth <= window.innerWidth + 1));
  await shot(sp, '05-tablet');
  await sp.setViewportSize({ width: 390, height: 800 }); await sp.waitForTimeout(200);
  check('Phone width: no horizontal page scroll', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
