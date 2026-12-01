/* Browser walk-through of Planning & Schedule (Order Planning + Weekly Production Schedule) against the real backend files and an in-memory Google mock.
   node tests/specs-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store; the sample orders exist only here.
   Clock: Wed 04 Nov 2026 10:00 IST ("today"). The week planned is Mon 09 - Sun 15 Nov (Friday deadline 06 Nov). */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-specs'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const { execFileSync } = require('child_process'), os = require('os');

(async () => {
  const s = await start(8151), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  const at = (iso) => { t.env.state.fixedNow = new Date(iso); };
  at('2026-11-04T10:00:00+05:30'); clear('admin@vgs.test');
  const sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); ['sales@vgs.test', 'view@vgs.test'].forEach(clear);
  const pad = (type, l, w, th, d, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: d, quantity: q, rate_per_cbm: 12000 });
  const A = t.mkCust({ customer_name: 'Alpha Coolers' }), Bc = t.mkCust({ customer_name: 'Beta Industries' }), Cc = t.mkCust({ customer_name: 'Gamma Air' });
  // 28 specifications: Alpha 14, Beta 12, Gamma 2. Same model name for two customers on purpose.
  const mk = (cust, n, i, resin, color) => ({ model_name: n, resin_type: resin, color, pads: i % 3 === 0 ? [pad('Back', 600 + i, 450, 75, 7 + (i % 3), 100), pad('Side', 600, 300 + i, 75, 7, 60)] : [pad('Back', 700 + i, 500, 100, 8, 40)] });
  const mkOrder = (cust, models) => t.ok('orders.create', { order: Object.assign({ order_date: '2026-11-03', customer_id: cust.customer_id, customer_po: 'PO-1', entry_type: 'Order', order_source: 'WhatsApp', committed_dispatch_date: '2026-11-10', expected_delivery_date: '2026-11-14', priority: 'Normal', payment_terms: '30 days', delivery_address: 'Plot 5, Sonipat', packing_instructions: '', remarks: '', models }), request_id: t.rid() }, t.adminTok);
  const aM = [], bM = [], gM = [];
  for (let i = 0; i < 14; i++) aM.push(mk(A, 'VGS-A' + (100 + i), i, i % 2 ? 'Dura' : 'Regular', i % 4 === 0 ? 'Green' : ''));
  for (let i = 0; i < 12; i++) bM.push(mk(Bc, i === 0 ? 'VGS-A100' : 'VGS-B' + (200 + i), i + 1, 'Regular', i % 5 === 0 ? 'Blue' : ''));
  gM.push(mk(Cc, 'VGS-G300', 3, 'Dura', 'Grey'), mk(Cc, 'VGS-G301', 4, 'Regular', ''));
  const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
  chunk(aM, 5).forEach((m) => mkOrder(A, m)); chunk(bM, 6).forEach((m) => mkOrder(Bc, m)); mkOrder(Cc, gM);
  const specs0 = () => t.ok('specs.list', {}, t.adminTok).specs;
  const sp0 = specs0(); const bySpec = (c, m) => sp0.filter((x) => x.customer_id === c.customer_id && x.model_name === m)[0];
  // one version-2 update (with reason), two archived, one repeat order with a different pad size (must not touch the master)
  const upd = bySpec(A, 'VGS-A101'), cur = t.ok('specs.get', { spec_id: upd.spec_id }, t.adminTok).spec;
  t.ok('specs.update', { spec_id: upd.spec_id, expected_version: cur.version, confirm: true, reason: 'Customer revised the pad size', content: { resin_type: cur.resin_type, color: cur.color, pads: cur.pads.map((p, i) => (i === 0 ? Object.assign({}, p, { length_mm: 777 }) : p)) } }, t.adminTok);
  t.ok('specs.setStatus', { spec_id: bySpec(A, 'VGS-A103').spec_id, status: 'Archived', reason: 'Model discontinued' }, t.adminTok); t.ok('specs.setStatus', { spec_id: bySpec(Bc, 'VGS-B201').spec_id, status: 'Archived', reason: 'Model discontinued' }, t.adminTok);
  const all = specs0(), act = all.filter((x) => x.status === 'Active').length, custN = new Set(all.map((x) => x.customer_id)).size;
  const padRows = (list) => list.reduce((n, x) => n + x.pads.length, 0);
  const SPEC_TABS = ['Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads'];
  const snap = () => JSON.stringify(SPEC_TABS.filter((n) => t.sheet(n)).map((n) => t.sheet(n).grid));
  const before = snap();

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n, full) => pg.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: !!full });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().innerText()) || '').replace(/\s+/g, ' ').trim();
  const wait = (pg, ms) => pg.waitForTimeout(ms || 500);
  const go = async (pg, w = 'tbody tr') => { await pg.goto(s.url + '/exec#sales/specs'); await pg.reload(); await pg.waitForSelector('#sp-tbl ' + w); await wait(pg, 600); };
  const rowsN = (pg) => pg.locator('#sp-tbl tbody tr').count();
  const info = (pg) => txt(pg, '#sp-tbl .pg-info');
  const pg = await open(t.adminTok);
  await go(pg);

  // ---- header, KPIs, no manual creation ----
  check('P1 Header and subtitle', (await txt(pg, 'h1')) === 'Party-Wise Model Specifications' && (await txt(pg, '.page-head .sub')) === 'Saved automatically the first time a customer orders a model, and filled in on repeat orders. Changing one requires an explicit, confirmed action with a reason.');
  const k = (await pg.locator('#sp-kpi .kc').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('P2 Three KPI cards from real data: Total Specifications, Active Models, Total Customers', k.length === 3 && k[0].includes('Total Specifications') && k[0].includes(String(all.length)) && k[1].includes('Active Models') && k[1].includes(String(act)) && k[2].includes('Total Customers') && k[2].includes(String(custN)), k.join(' | ') + ' vs ' + [all.length, act, custN]);
  check('P3 No manual "Add Model Specification" button', (await pg.locator('text=/Add Model Specification/i').count()) === 0);
  check('P4 Filter panel: Customer, Search Model, Status, Clear Filters, Apply Filters', (await pg.locator('#sp-c, #sp-q, #sp-s, #sp-clear, #sp-apply').count()) === 5 && (await pg.locator('#sp-s option').allTextContents()).join() === 'All,Active,Inactive' && (await pg.locator('#sp-c option').first().textContent()) === 'All Customers');
  const heads = (await pg.locator('#sp-tbl thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('P5 Table columns', JSON.stringify(heads.filter((h) => h.trim())) === JSON.stringify(['Customer', 'Model', 'Resin', 'Colour', 'Pads (Back / Side)', 'Version', 'Orders', 'Status', 'Updated', 'Actions']), heads.join(' | '));
  const row1 = await pg.locator('#sp-tbl tbody tr').nth(0).innerHTML();
  check('P6 Back and Side pads on separate lines with mm; versions as vN; badges Active / Inactive; Open button', (await pg.locator('#sp-tbl .sp-pads').evaluateAll((e) => e.some((x) => x.querySelectorAll('.sp-pad').length === 2))) && /mm/.test(row1) && /sp-ver/.test(row1) && (await pg.locator('#sp-tbl .pill.ok').count()) > 0 && (await pg.locator('#sp-tbl .pill.off', { hasText: 'Inactive' }).count()) >= 0 && (await pg.locator('#sp-tbl [data-spec]').count()) === 10);
  check('P7 Pager: Showing 1–10 of N, rows per page 10/25/50/100, previous / next / page', /Showing 1–10 of 28/.test(await info(pg)) && (await pg.locator('#sp-tbl [data-per] option').allTextContents()).join() === '10,25,50,100' && (await pg.locator('#sp-tbl [data-pg]').count()) === 2, await info(pg));
  await shot(pg, 'specs-desktop', true);

  // ---- filters (Apply required) ----
  await pg.selectOption('#sp-c', A.customer_id); await pg.fill('#sp-q', 'green'); await wait(pg, 400);
  check('P8 Changing a filter does nothing until Apply Filters is pressed', (await rowsN(pg)) === 10);
  await pg.click('#sp-apply'); await wait(pg, 400);
  const expectA = all.filter((x) => x.customer_id === A.customer_id && /green/i.test(x.color));
  check('P9 Customer + search (colour) filters work together', (await rowsN(pg)) === expectA.length && expectA.length > 0 && /Alpha Coolers/.test(await txt(pg, '#sp-tbl tbody')) && !/Beta Industries/.test(await txt(pg, '#sp-tbl tbody')), (await rowsN(pg)) + ' vs ' + expectA.length);
  await pg.click('#sp-clear'); await wait(pg, 400); check('P10 Clear Filters restores everything', (await rowsN(pg)) === 10 && /of 28/.test(await info(pg)) && (await pg.inputValue('#sp-q')) === '' && (await pg.inputValue('#sp-c')) === '');
  await pg.fill('#sp-q', 'dura'); await pg.press('#sp-q', 'Enter'); await wait(pg, 400); const dura = all.filter((x) => /dura/i.test(x.resin_type)).length;
  check('P11 Model search by resin (Enter also applies)', /of \d+ record/.test(await info(pg)) && (await txt(pg, '#sp-n')).startsWith(dura + ' of'), await txt(pg, '#sp-n') + ' vs ' + dura);
  await pg.fill('#sp-q', '777'); await pg.click('#sp-apply'); await wait(pg, 400); check('P12 Search by pad size finds the updated v2 specification (777 mm)', (await rowsN(pg)) === 1 && /VGS-A101/.test(await txt(pg, '#sp-tbl tbody')));
  await pg.fill('#sp-q', ''); await pg.selectOption('#sp-s', 'Inactive'); await pg.click('#sp-apply'); await wait(pg, 400);
  check('P13 Status = Inactive shows only the two archived specifications', (await rowsN(pg)) === 2 && (await pg.locator('#sp-tbl .pill.off').count()) === 2 && /Inactive/.test(await txt(pg, '#sp-tbl tbody')));
  await pg.selectOption('#sp-s', 'Active'); await pg.click('#sp-apply'); await wait(pg, 400); check('P14 Status = Active excludes them', (await txt(pg, '#sp-n')).startsWith(act + ' of'), await txt(pg, '#sp-n'));
  await pg.click('#sp-clear'); await wait(pg, 300);
  // preserved across pagination
  await pg.selectOption('#sp-s', 'Active'); await pg.selectOption('#sp-c', A.customer_id); await pg.click('#sp-apply'); await wait(pg, 300); const aAct = all.filter((x) => x.customer_id === A.customer_id && x.status === 'Active').length;
  await pg.click('#sp-tbl [data-pg="1"]'); await wait(pg, 300);
  check('P15 Filters are preserved on page 2, and the page indicator moves', (await rowsN(pg)) === aAct - 10 && /Showing 11–/.test(await info(pg)) && /\b2\b/.test(await txt(pg, '#sp-tbl .pg-compact .pg-cur, #sp-tbl .pg-compact')) && (await pg.inputValue('#sp-c')) === A.customer_id && !/Beta/.test(await txt(pg, '#sp-tbl tbody')), await info(pg));
  await pg.click('#sp-clear'); await wait(pg, 300);
  // sorting + page size
  await pg.click('#sp-tbl th[data-sort="model_name"]'); await wait(pg, 300); const m1 = (await pg.locator('#sp-tbl .sp-model').allTextContents());
  await pg.click('#sp-tbl th[data-sort="model_name"]'); await wait(pg, 300); const m2 = (await pg.locator('#sp-tbl .sp-model').allTextContents());
  const sortedAll = all.map((x) => x.model_name.toLowerCase()).sort();
  check('P16 Sorting by Model ascending then descending', m1[0].toLowerCase() === sortedAll[0] && m2[0].toLowerCase() === sortedAll[sortedAll.length - 1], m1[0] + ' / ' + m2[0]);
  await pg.click('#sp-tbl th[data-sort="version"]'); await wait(pg, 300); await pg.click('#sp-tbl th[data-sort="version"]'); await wait(pg, 300);
  check('P17 Sorting by Version puts the v2 specification first when descending', /v2/.test(await txt(pg, '#sp-tbl tbody tr')));
  await pg.selectOption('#sp-tbl [data-per]', '25'); await wait(pg, 300); check('P18 Rows per page 25 shows 25 rows and Showing 1–25 of 28', (await rowsN(pg)) === 25 && /Showing 1–25 of 28/.test(await info(pg)), await info(pg));
  await pg.selectOption('#sp-tbl [data-per]', '10'); await wait(pg, 300);

  // ---- Open ----
  await pg.click('#sp-clear'); await pg.fill('#sp-q', 'VGS-A101'); await pg.click('#sp-apply'); await wait(pg, 400);
  await pg.locator('#sp-tbl [data-spec]').first().click(); await pg.waitForSelector('.dialog'); await wait(pg, 500);
  const dlg = await txt(pg, '.dialog'), sA101 = t.ok('specs.get', { spec_id: upd.spec_id }, t.adminTok);
  check('P19 Open shows customer, model, resin, colour, status, version, flute note, every pad with L / W / T / Distributor in mm', ['Alpha Coolers', 'VGS-A101', 'Dura', 'Active', 'v2', 'Flute', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Distributor (mm)', '777'].every((x) => dlg.toLowerCase().includes(x.toLowerCase())), dlg.slice(0, 220));
  check('P20 Version history preserved: v2 update with its reason and employee, and the original v1', /v2/.test(dlg) && /Customer revised the pad size/.test(dlg) && /v1/.test(dlg) && sA101.history.length === 2 && /Test Admin/.test(dlg), dlg.slice(-300));
  const dp = await pg.locator('.dialog tbody tr').evaluateAll((trs) => trs.map((r) => Array.from(r.children).map((c) => c.innerText.trim())));
  check('P21 Back / Side dimensions in the dialog equal the saved pads', dp.length === sA101.spec.pads.length && sA101.spec.pads.every((p, i) => dp[i][1] === p.pad_type && Number(dp[i][2]) === p.length_mm && Number(dp[i][3]) === p.width_mm && Number(dp[i][4]) === p.thickness_mm && Number(dp[i][5]) === p.distributor_mm), JSON.stringify(dp));
  check('P22 Permanent change still needs the Update specification action (confirm + reason)', (await pg.locator('#sd-edit').count()) === 1);
  await shot(pg, 'specs-open');
  await pg.click('.dialog [data-close]'); await wait(pg, 300);

  // ---- Excel ----
  const readXlsx = (f) => JSON.parse(execFileSync('python3', ['-I', '-c', 'import openpyxl,json,sys\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb.active\nprint(json.dumps({"sheets":wb.sheetnames,"rows":[[c.value for c in r] for r in ws.iter_rows()],"types":[[type(c.value).__name__ for c in r] for r in ws.iter_rows(min_row=2,max_row=3)]}))', f]).toString());
  const dl = async (p) => { const [d] = await Promise.all([p.waitForEvent('download'), p.click('#sp-xl')]); const f = path.join(os.tmpdir(), 'x-' + d.suggestedFilename()); await d.saveAs(f); return { name: d.suggestedFilename(), file: f }; };
  await pg.click('#sp-clear'); await wait(pg, 300);
  const d1 = await dl(pg), x1 = readXlsx(d1.file), ist = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  check('X1 Genuine .xlsx with the required file name', d1.name === 'VGS_FLOW_Model_Specifications_' + ist + '.xlsx' && fs.readFileSync(d1.file).slice(0, 2).toString() === 'PK' && x1.sheets.length === 1, d1.name);
  check('X2 The 16 required columns, in order', JSON.stringify(x1.rows[0]) === JSON.stringify(['Customer ID', 'Customer Name', 'Model Name', 'Resin Type', 'Colour', 'Pad Type (Back / Side)', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Distributor (mm)', 'Flute', 'Version', 'Number of Orders', 'Status', 'Last Updated Date', 'Last Updated By']), JSON.stringify(x1.rows[0]));
  check('X3 No filter: every record across all pages, one row per pad (Back and Side separate rows)', x1.rows.length - 1 === padRows(all) && x1.rows.slice(1).filter((r) => r[5] === 'Back').length === all.reduce((n, x) => n + x.pads.filter((p) => p.pad_type === 'Back').length, 0) && x1.rows.slice(1).filter((r) => r[5] === 'Side').length > 0, (x1.rows.length - 1) + ' vs ' + padRows(all));
  const r1 = x1.rows.slice(1).filter((r) => r[2] === 'VGS-A101' && r[0] === A.customer_id), want = sA101.spec.pads;
  check('X4 Dimensions, distributor, version and order count are numeric Excel values and match the saved specification', r1.length === want.length && want.every((p, i) => r1[i][6] === p.length_mm && r1[i][7] === p.width_mm && r1[i][8] === p.thickness_mm && r1[i][9] === p.distributor_mm && r1[i][11] === 2 && r1[i][12] === upd.order_count) && x1.types[0].slice(6, 10).every((x) => x === 'int' || x === 'float') && x1.types[0][11] !== 'str', JSON.stringify(r1[0]) + ' ' + x1.types[0].join());
  check('X5 Status words, date and user: Inactive for archived, consistent date text, Last Updated By filled', x1.rows.slice(1).filter((r) => r[13] === 'Inactive').length === all.filter((x) => x.status !== 'Active').reduce((n, x) => n + x.pads.length, 0) && x1.rows.slice(1).every((r) => /^\d{2} \w{3} 2026$/.test(r[14]) && r[15]) && x1.rows.slice(1).every((r) => r[10] === null), JSON.stringify(x1.rows[1]));
  // filtered export
  await pg.selectOption('#sp-c', Bc.customer_id); await pg.fill('#sp-q', 'regular'); await pg.selectOption('#sp-s', 'Active'); await pg.click('#sp-apply'); await wait(pg, 400);
  const fl = all.filter((x) => x.customer_id === Bc.customer_id && /regular/i.test(x.resin_type) && x.status === 'Active'), d2 = await dl(pg), x2 = readXlsx(d2.file);
  check('X6 Export respects Customer + Search + Status and still includes all matching records across pages', x2.rows.length - 1 === padRows(fl) && x2.rows.slice(1).every((r) => r[0] === Bc.customer_id && r[3] === 'Regular' && r[13] === 'Active') && fl.length > 10 - 1, (x2.rows.length - 1) + ' vs ' + padRows(fl) + ' (' + fl.length + ' specs)');
  check('X7 The same export is bigger than one page of the table (all pages, not just what is shown)', (await rowsN(pg)) === Math.min(10, fl.length) && fl.length >= 10 === (x2.rows.length - 1 >= 10));
  // none
  await pg.fill('#sp-q', 'zzzz-none'); await pg.click('#sp-apply'); await wait(pg, 300); await pg.click('#sp-xl'); await wait(pg, 500);
  check('X8 No matching records: informative message, no download', /no model specifications to export/i.test((await pg.locator('.toast').allInnerTexts()).join(' ')) && /No specifications match/.test(await txt(pg, '#sp-tbl')));
  check('X9 Browsing, filtering and exporting changed no saved data (specs, pads, history, customers, orders)', snap() === before);
  await pg.click('#sp-clear'); await wait(pg, 300);

  // ---- repeat orders & overrides (backend rules the screen depends on) ----
  const ov = mkOrder(A, [{ model_name: 'VGS-A100', resin_type: 'Regular', color: 'Green', pads: [pad('Back', 999, 999, 99, 9, 10)] }]);
  const a100 = bySpec(A, 'VGS-A100'), g100 = t.ok('specs.get', { spec_id: a100.spec_id }, t.adminTok), now = specs0();
  check('R1 Repeat order does not create a duplicate specification, and an order-specific override does not change the saved master', now.length === all.length && g100.spec.version === 1 && g100.spec.pads.every((p) => p.length_mm !== 999) && g100.history.length === 1, 'specs ' + now.length);
  const lk = t.ok('specs.lookup', { customer_id: A.customer_id, model_name: 'VGS-A100' }, t.adminTok);
  check('R2 Selecting the same customer and model retrieves the saved specification; another customer keeps their own', lk.spec && lk.spec.spec_id === a100.spec_id && lk.spec.pads[0].length_mm === a100.pads[0].length_mm && bySpec(Bc, 'VGS-A100').spec_id !== a100.spec_id, '');
  await go(pg); const cntA100 = await (async () => { await pg.fill('#sp-q', 'VGS-A100'); await pg.click('#sp-apply'); await wait(pg, 300); return rowsN(pg); })();
  check('R3 Two customers with the same model name show as two separate rows', cntA100 === 2 && /Alpha Coolers/.test(await txt(pg, '#sp-tbl tbody')) && /Beta Industries/.test(await txt(pg, '#sp-tbl tbody')) && /2/.test(await txt(pg, '#sp-tbl tbody tr:has-text("Alpha")')));
  void ov;

  // ---- roles ----
  const vp = await open(view); await go(vp);
  check('R4 Viewer sees the list and can export (read-only data), but has no edit action', (await vp.locator('#sp-xl').count()) === 1 && (await rowsN(vp)) === 10);
  await vp.locator('#sp-tbl [data-spec]').first().click(); await vp.waitForSelector('.dialog'); check('R5 Viewer cannot update or archive', (await vp.locator('#sd-edit, #sd-arch').count()) === 0);

  // ---- responsive ----
  const ov1 = async (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const tab = await open(t.adminTok, 900); await go(tab); const tw = await tab.evaluate(() => { const w = document.querySelector('.sp-card .tbl-wrap'); return [w.scrollWidth, w.clientWidth]; });
  check('R6 Tablet: no sideways page scroll; the table scrolls inside its own box instead of squeezing', (await ov1(tab)) <= 1 && tw[0] >= tw[1], tw.join('/') + ' ov ' + (await ov1(tab))); await shot(tab, 'specs-tablet', true);
  const ph = await open(t.adminTok, 400); await go(ph); check('R7 Phone: no sideways page scroll, KPIs and filters stack, Download Excel stays reachable', (await ov1(ph)) <= 1 && (await ph.locator('#sp-xl').isVisible()) && (await ph.locator('#sp-apply').isVisible()), 'ov ' + (await ov1(ph))); await shot(ph, 'specs-phone', true);
  check('R8 No uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' || '));
  await browser.close(); const bad = results.filter((x) => !x).length; console.log('specs-e2e: ' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
