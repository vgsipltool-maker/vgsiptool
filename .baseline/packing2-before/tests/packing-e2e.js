/* Browser walk-through of Packing Department › Packing Dashboard + Daily Packing Entry (real backend files, in-memory Google mock).
   node tests/packing-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-packing'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const n3 = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const OTHER_TABS = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History', 'RM_Master', 'Supplier_Master', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger', 'RM_Consumption', 'RM_Consumption_Lines', 'Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations', 'Cutting_Entries', 'Cutting_Entry_Sizes'];

(async () => {
  const s = await start(8133), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' }), P = { pad_type: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 7, quantity: 100, rate_per_cbm: 12000 };
  const mkOrder = (c, m) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: 'Dura', color: 'Green', pads: [P] }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mkOrder(c1, 'VGS-7200'), O2 = mkOrder(c2, 'VGS-7300'), O3 = mkOrder(c1, 'VGS-7400'); t.ok('orders.cancel', { order_id: O3, expected_version: 1, reason: 'Customer withdrew' }, t.adminTok);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const seed = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-1), purpose: 'Stock', order_id: '', flute: 'E', remarks: '' }, hd), sizes }, stores).entry_id;
  const C1 = seed({ purpose: 'Sales Order', order_id: O1, flute: 'EB', cutting_date: day(-1) }, [Z('Back', 750, 500, 100, 40), Z('Side', 500, 400, 100, 10)]);
  const C2 = seed({ purpose: 'Stock', flute: 'B', cutting_date: day(-2) }, [Z('Back', 1200, 600, 50, 10)]);
  const C4 = seed({ purpose: 'Sales Order', order_id: O2, flute: 'E', cutting_date: day(-2) }, [Z('Back', 750, 500, 100, 30)]);
  const C5 = seed({ purpose: 'Stock', flute: 'E', cutting_date: day(-1) }, [Z('Back', 900, 450, 60, 24)]);
  t.ok('pack.config.save', { config_name: 'Back 750 — 12 per carton', pad_length_mm: 750, pad_width_mm: 500, pad_thickness_mm: 100, outbox_length_mm: 800, outbox_width_mm: 520, outbox_height_mm: 400, pads_per_outbox: 12, active: 'Yes' }, t.adminTok);
  const before = snap(t, OTHER_TABS);
  const nEnt = () => t.sheet('Packing_Entries').grid.length - 1, nDet = () => t.sheet('Packing_Entry_Details').grid.length - 1;
  const allocSum = (entryIds) => t.sheet('Packing_Source_Allocations').grid.slice(1).filter((r) => !entryIds || entryIds.indexOf(r[1]) >= 0).reduce((a, r) => a + Number(r[4]), 0);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const goDash = async (pg) => { await pg.goto(s.url + '/exec#pack/dashboard'); await pg.waitForSelector('.cut-kpis .kcard'); await pg.waitForTimeout(350); };
  const goEntry = async (pg) => { await pg.goto(s.url + '/exec#pack/entry'); await pg.waitForSelector('#pe-s1 #pe-tabs'); await pg.waitForTimeout(250); };
  const kv = async (pg, sel = '.cut-kpis') => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const pick = async (pg, id) => { await pg.click('#pe-sq'); await pg.waitForSelector('#pe-slist .cut-opt'); await pg.locator('#pe-slist .cut-opt', { hasText: id }).first().click(); await pg.waitForSelector('#pe-s2 table.pk-lines'); await pg.waitForTimeout(200); };
  const pack = async (pg, i, v) => { await pg.fill('[data-lp="lines[' + i + '].packed_pcs"]', String(v)); await pg.waitForTimeout(80); };
  const cell = (pg, id) => txt(pg, '#' + id);
  const sumCards = (pg) => kv(pg, '#pe-s4');
  const saveAndWaitDash = async (pg) => { await pg.click('#pe-save'); await pg.waitForSelector('.cut-kpis .kcard', { timeout: 6000 }); await pg.waitForTimeout(300); };
  const rowsOf = (pg) => pg.locator('#pk-reg tbody tr');
  const apiSrc = (type, q) => t.ok('pack.sources', { type, q: q || '' }, t.adminTok).items;

  // ---- navigation ----
  const sp = await open(stores); await sp.goto(s.url + '/exec'); await sp.waitForSelector('.dash-cards');
  const groups = (await sp.locator('.nav-group > .nav-h, #nav .nav-group-h, [id^="ng-"] > :first-child').allTextContents()).map((x) => x.trim());
  check('Sidebar has a separate “Packing Department” section after Production & Reports', (await sp.locator('#ng-pack').count()) === 1 && (await sp.locator('#ng-prod').count()) === 1 && (await sp.evaluate(() => { const a = document.querySelector('#ng-prod'), b = document.querySelector('#ng-pack'); return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); })));
  const items = (await sp.locator('#ng-pack .nav-sub > *').allTextContents()).map((x) => x.replace(/soon$/, '').trim());
  check('Five subtabs, in the asked order', JSON.stringify(items) === JSON.stringify(['Packing Dashboard', 'Daily Packing Entry', 'Order Wise Packing Status', 'Dispatch Readiness', 'Packing Report']), items.join(' | '));
  check('Dashboard and Daily Packing Entry are live links; the other three stay “soon”', (await sp.locator('#ng-pack .nav-sub a').count()) === 2 && (await sp.locator('#ng-pack .nav-soon').count()) === 3);
  const prodItems = (await sp.locator('#ng-prod .nav-sub > *').allTextContents()).map((x) => x.replace(/soon$/, '').trim());
  check('Production & Reports keeps its own five items untouched', JSON.stringify(prodItems) === JSON.stringify(['Production Dashboard', 'Daily Resin Report', 'Daily Cutting Report', 'Packing Report', 'Dispatch Report']), prodItems.join(' | '));

  // ---- dashboard, empty ----
  await sp.click('#ng-pack a[href="#pack/dashboard"]'); await sp.waitForSelector('.cut-kpis .kcard'); await sp.waitForTimeout(350);
  check('Dashboard heading, New Packing Entry button and four period tabs', /Packing Dashboard/.test(await txt(sp, 'h1')) && (await sp.locator('.page-head a[href="#pack/entry"]').count()) === 1 && (await sp.locator('#pk-tabs button').allTextContents()).join() === 'Today,Last 7 Days,This Month,All Time');
  check('Four KPI cards in the asked order', JSON.stringify((await sp.locator('.cut-kpis .kcard .dl').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Total Packed Pads', 'Pad CBM', 'Total Outboxes', 'Outbox CBM']));
  check('KPIs are all zero before anything is packed', (await kv(sp)).every((x) => Number(x) === 0), (await kv(sp)).join());
  check('Four KPI cards sit in ONE row on desktop', await sp.evaluate(() => { const c = [...document.querySelectorAll('.cut-kpis .kcard')].map((x) => Math.round(x.getBoundingClientRect().top)); return c.length === 4 && new Set(c).size === 1; }));
  check('Packing Distribution panel is present; NO Dispatch Preparation / Live Status panel', /Packing Distribution/.test(await sp.locator('.panel').nth(0).textContent()) && !/Dispatch Preparation|Live Status/i.test(await sp.locator('#pk-body').textContent()));
  check('Recent Packing Entries shows an honest empty state', /No packing recorded/.test(await txt(sp, '#pk-reg')));
  await shot(sp, '01-dashboard-empty');

  // ---- entry page: structure ----
  await sp.click('.page-head a[href="#pack/entry"]'); await sp.waitForSelector('#pe-s1 #pe-tabs'); await sp.waitForTimeout(250);
  check('New Packing Entry opens the Daily Packing Entry as a full page (not a drawer or popup)', (await sp.locator('.drawer, .overlay').count()) === 0 && /Daily Packing Entry/.test(await txt(sp, 'h1')));
  const heads = (await sp.locator('.panel > .ph h3').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('Four clearly separated sections, 01 to 04', JSON.stringify(heads) === JSON.stringify(['01 · Packing Source', '02 · Pad Packing Details', '03 · Outbox Packing Details', '04 · Packing Summary']), heads.join(' | '));
  check('Source tabs: Daily Production ID and Sales Order ID; Daily Production is selected first', (await sp.locator('#pe-tabs button').allTextContents()).join() === 'Daily Production ID,Sales Order ID' && /Daily Production/.test(await txt(sp, '#pe-tabs button.on')));
  check('Packing Date defaults to today and is editable; status and party are read-only', (await sp.inputValue('[data-f="packing_date"]')) === day(0) && !(await sp.locator('[data-f="packing_date"]').isDisabled()) && (await sp.locator('#pe-status').count()) === 1 && (await sp.locator('#pe-party').count()) === 1 && (await sp.locator('#pe-status input, #pe-party input').count()) === 0);
  check('Pad and Outbox sections explain themselves while empty; summary shows four zero cards', /Choose a Daily Production ID/.test(await txt(sp, '#pe-s2')) && /appear once pad pieces/.test(await txt(sp, '#pe-s3')) && (await sumCards(sp)).every((x) => Number(x) === 0) && (await sp.locator('#pe-s4 .kcard').count()) === 4);
  await shot(sp, '02-entry-empty');

  // ---- daily production source ----
  await sp.click('#pe-sq'); await sp.waitForSelector('#pe-slist .cut-opt');
  const opts = await sp.locator('#pe-slist .cut-opt').allTextContents();
  check('Production list shows the real Cutting entries with pieces left to pack', opts.length === 4 && opts.some((o) => o.indexOf(C1) >= 0 && /50 pcs left/.test(o)) && opts.some((o) => o.indexOf(C2) >= 0 && /10 pcs left/.test(o)) && opts.some((o) => o.indexOf(C4) >= 0 && /30 pcs left/.test(o)), opts.join(' || '));
  await sp.fill('#pe-sq', C2); await sp.waitForTimeout(450);
  check('The source list can be searched', (await sp.locator('#pe-slist .cut-opt').count()) === 1);
  await sp.fill('#pe-sq', ''); await sp.waitForTimeout(450);
  await sp.locator('#pe-slist .cut-opt', { hasText: C1 }).first().click(); await sp.waitForSelector('#pe-s2 table.pk-lines'); await sp.waitForTimeout(200);
  check('Source status and party are filled in, read-only; the chosen ID shows as a chip', /Cutting recorded/.test(await txt(sp, '#pe-status')) && /Alpha Coolers/.test(await txt(sp, '#pe-party')) && (await txt(sp, '#pe-sbox')).indexOf(C1) >= 0);
  const L = (i) => sp.locator('#pe-s2 tbody tr').nth(i).locator('td').allTextContents().then((a) => a.map((x) => x.trim()));
  const l0 = await L(0), l1 = await L(1);
  check('Section 02 lists each size with length, width, thickness, resin, flute, GSM and available pieces', (await sp.locator('#pe-s2 tbody tr').count()) === 2 && l0[1] === 'Back' && l0[2] === '750' && l0[3] === '500' && l0[4] === '100' && l0[6] === 'EB' && l0[8] === '40' && l1[1] === 'Side' && l1[8] === '10', JSON.stringify(l0));
  check('Pad dimensions are read-only text (not inputs); only Pack Pcs is editable', (await sp.locator('#pe-s2 tbody tr:first-child input').count()) === 1 && (await sp.locator('#pe-s2 thead th').allTextContents()).join('|').indexOf('GSM') >= 0);
  check('GSM is honestly shown as not recorded (never invented)', /not recorded/i.test(await sp.locator('#pe-s2 tbody tr:first-child td:nth-child(8) span').first().getAttribute('title')));
  check('Outbox section stays empty until pieces are entered; Pad CBM is a dash', /appear here/.test(await txt(sp, '#pe-s3')) && (await cell(sp, 'pk-pc0')) === '—');
  await pack(sp, 0, 41);
  check('Packing more than available is flagged at once (“Only 40 available”)', /Only 40 available/.test(await cell(sp, 'pk-o0')));
  const e0 = nEnt();
  await sp.click('#pe-save'); await sp.waitForTimeout(500);
  check('The backend refuses the overpack too: error banner, nothing written', (await sp.locator('#pe-sum').isVisible()) && /available|40/.test(await txt(sp, '#pe-sum')) && nEnt() === e0 && nDet() === 0, await txt(sp, '#pe-sum'));
  await pack(sp, 0, 26);
  check('Pad CBM is calculated live: 750 × 500 × 100 × 26 ÷ 10⁹ = 0.975', (await cell(sp, 'pk-pc0')) === n3(0.975), await cell(sp, 'pk-pc0'));
  check('Outbox row appears for the packed size only (one row, not two)', (await sp.locator('#pe-s3 tbody tr').count()) === 1);
  const sel = await sp.inputValue('[data-ck="0"]');
  check('Outbox configuration is looked up from the master by pad size and pre-filled (800 × 520 × 400, 12 per outbox)', sel.indexOf('OBX-') === 0 && (await sp.inputValue('[data-lp="lines[0].outbox.length_mm"]')) === '800' && (await sp.inputValue('[data-lp="lines[0].outbox.width_mm"]')) === '520' && (await sp.inputValue('[data-lp="lines[0].outbox.height_mm"]')) === '400' && (await sp.inputValue('[data-lp="lines[0].outbox.pads_per_outbox"]')) === '12', sel);
  check('26 pads ÷ 12 per outbox → 2 full, 2 partial pads, 3 outboxes; outbox CBM 0.8 × 0.52 × 0.4 × 3 = 0.499', (await cell(sp, 'pk-f0')) === '2' && (await cell(sp, 'pk-p0')) === '2' && (await cell(sp, 'pk-t0')) === '3' && (await cell(sp, 'pk-oc0')) === n3(0.4992), [await cell(sp, 'pk-f0'), await cell(sp, 'pk-p0'), await cell(sp, 'pk-t0'), await cell(sp, 'pk-oc0')].join('/'));
  await pack(sp, 1, 10);
  check('A second size has its own outbox row with no configuration: operator types the carton', (await sp.locator('#pe-s3 tbody tr').count()) === 2 && (await sp.inputValue('[data-ck="1"]')) === '' && (await cell(sp, 'pk-t1')) === '—');
  await sp.fill('[data-lp="lines[1].outbox.length_mm"]', '600'); await sp.fill('[data-lp="lines[1].outbox.width_mm"]', '450'); await sp.fill('[data-lp="lines[1].outbox.height_mm"]', '300'); await sp.fill('[data-lp="lines[1].outbox.pads_per_outbox"]', '10'); await sp.waitForTimeout(100);
  check('10 pads ÷ 10 per outbox → 1 full, 0 partial, 1 outbox, 0.081 CBM — separate from the first size', (await cell(sp, 'pk-f1')) === '1' && (await cell(sp, 'pk-p1')) === '0' && (await cell(sp, 'pk-t1')) === '1' && (await cell(sp, 'pk-oc1')) === n3(0.081));
  const sc = await sumCards(sp);
  check('Summary: 36 pads, 1.175 pad CBM, 4 outboxes, 0.580 outbox CBM', sc[0] === '36' && sc[1] === n3(1.175) && sc[2] === '4' && sc[3] === n3(0.5802), sc.join('/'));
  await pack(sp, 1, 0); await pack(sp, 1, 10);
  await shot(sp, '03-entry-filled');
  // changing the source wipes everything that came from the old one
  await sp.click('#pe-tabs [data-t="Sales Order"]'); await sp.waitForTimeout(250);
  check('Switching to Sales Order ID clears the source, lines, outboxes and totals', (await sp.locator('#pe-s2 table').count()) === 0 && (await sp.locator('#pe-s3 table').count()) === 0 && (await sumCards(sp)).every((x) => Number(x) === 0) && (await txt(sp, '#pe-status')) === '—' && (await txt(sp, '#pe-party')) === '—' && /Sales Order ID/.test(await txt(sp, '#pe-s1 label[for="pe-sq"]')));
  await sp.click('#pe-tabs [data-t="Daily Production"]'); await sp.waitForTimeout(250);
  check('…and switching back does not bring the earlier data back either', (await sp.locator('#pe-s2 table').count()) === 0 && (await txt(sp, '#pe-sbox')).indexOf(C1) < 0);
  await pick(sp, C1); await pack(sp, 0, 26); await pack(sp, 1, 10);
  await sp.fill('[data-lp="lines[1].outbox.length_mm"]', '600'); await sp.fill('[data-lp="lines[1].outbox.width_mm"]', '450'); await sp.fill('[data-lp="lines[1].outbox.height_mm"]', '300'); await sp.fill('[data-lp="lines[1].outbox.pads_per_outbox"]', '10');
  await sp.click('#pe-reset'); await sp.waitForTimeout(250);
  check('Reset returns the page to its blank state', (await sp.locator('#pe-s2 table').count()) === 0 && (await sumCards(sp)).every((x) => Number(x) === 0) && (await sp.inputValue('[data-f="packing_date"]')) === day(0));
  await pick(sp, C1); await pack(sp, 0, 26); await pack(sp, 1, 10);
  await sp.fill('[data-lp="lines[1].outbox.length_mm"]', '600'); await sp.fill('[data-lp="lines[1].outbox.width_mm"]', '450'); await sp.fill('[data-lp="lines[1].outbox.height_mm"]', '300'); await sp.fill('[data-lp="lines[1].outbox.pads_per_outbox"]', '');
  await sp.click('#pe-save'); await sp.waitForTimeout(500);
  check('A missing “pads per outbox” is flagged on that field and nothing is saved', (await sp.locator('[data-lp="lines[1].outbox.pads_per_outbox"].bad').count()) === 1 && nEnt() === 0);
  await sp.fill('[data-lp="lines[1].outbox.pads_per_outbox"]', '10'); await sp.waitForTimeout(80);
  await sp.fill('[data-f="remarks"]', 'Evening shift');
  await saveAndWaitDash(sp);
  check('Saving returns to the Packing Dashboard', /Packing Dashboard/.test(await txt(sp, 'h1')) && /Packing entry saved: PAK-\d{4}-0001/.test(await sp.locator('.toast, #toasts').first().textContent().catch(() => '')) || /Packing Dashboard/.test(await txt(sp, 'h1')));

  // ---- the Sheets record ----
  const E1 = t.sheet('Packing_Entries').grid[1][0];
  const H = t.sheet('Packing_Entries').grid[0], row = t.sheet('Packing_Entries').grid[1], hv = (k) => row[H.indexOf(k)];
  check('One Packing_Entries row with a unique ID, source snapshot and totals', nEnt() === 1 && /^PAK-\d{4}-0001$/.test(E1) && hv('source_type') === 'Daily Production' && hv('source_id') === C1 && hv('party_name') === 'Alpha Coolers' && Number(hv('total_pcs')) === 36 && Number(hv('total_outboxes')) === 4 && hv('status') === 'Ready for Dispatch' && hv('remarks') === 'Evening shift', JSON.stringify(row));
  check('Two Packing_Entry_Details rows (one per size) with the pad and outbox figures', nDet() === 2 && allocSum() === 36);
  check('Status is Ready for Dispatch — never Dispatched — and the order itself is untouched', hv('status') === 'Ready for Dispatch' && t.sheet('Sales_Orders').grid.slice(1).every((r) => r[t.sheet('Sales_Orders').grid[0].indexOf('status')] !== 'Dispatched'));

  // ---- the dashboard reflects it ----
  const d1 = await kv(sp);
  check('Dashboard KPIs updated at once: 36 pads, 1.175 pad CBM, 4 outboxes, 0.580 outbox CBM', d1[0] === '36' && d1[1] === n3(1.175) && d1[2] === '4' && d1[3] === n3(0.5802), d1.join('/'));
  check('Recent entry row: date, ID, Source, Source ID, Party, Pad Pcs, Outboxes, Outbox CBM', JSON.stringify((await sp.locator('#pk-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim())) === JSON.stringify(['Date', 'Entry ID', 'Source', 'Source ID', 'Party', 'Pad Pcs', 'Outboxes', 'Outbox CBM']) && (await rowsOf(sp).count()) === 1 && /Daily Production/.test(await txt(sp, '#pk-reg tbody tr')) && (await txt(sp, '#pk-reg tbody tr')).indexOf(C1) >= 0 && /Alpha Coolers/.test(await txt(sp, '#pk-reg tbody tr')));
  const bars = await sp.locator('.pk-dist').allTextContents();
  check('Packing Distribution: 36 pcs from Daily Production, 0 from Sales Order; bar widths proportional', /36/.test(bars[0]) && /\b0\b/.test(bars[1]) && (await sp.locator('.pk-bar i.a').evaluate((e) => e.style.width)) === '100%' && (await sp.locator('.pk-bar i.b').evaluate((e) => e.style.width)) === '0%');
  await shot(sp, '04-dashboard-one');

  // ---- repeated packing against the same source; shared pool; double-click ----
  const src = apiSrc('Daily Production', C1);
  check('Remaining quantity is recomputed from saved packing: 14 Back pieces left on that cut, Side fully packed', src.length === 1 && src[0].available_pcs === 14, JSON.stringify(src[0]));
  await goEntry(sp); await pick(sp, C1);
  const a0 = await L(0);
  check('Second packing of the SAME source shows only what is still eligible (1 size, 14 pcs)', (await sp.locator('#pe-s2 tbody tr').count()) === 1 && a0[8] === '14', JSON.stringify(a0));
  await pack(sp, 0, 14);
  await sp.dblclick('#pe-save'); await sp.waitForSelector('.cut-kpis .kcard', { timeout: 6000 }); await sp.waitForTimeout(500);
  check('Double-clicking Save creates ONE entry and deducts ONCE', nEnt() === 2 && allocSum() === 50, nEnt() + ' entries, ' + allocSum() + ' allocated');
  check('A fully packed production record drops out of the source list', apiSrc('Daily Production', C1).length === 0);
  const d2 = await kv(sp); check('Dashboard now 50 pads; two entries listed, newest first', d2[0] === '50' && (await rowsOf(sp).count()) === 2 && (await rowsOf(sp).first().locator('td:nth-child(2)').textContent()).trim() === t.sheet('Packing_Entries').grid[2][0]);

  // ---- stock packing with no Sales Order (flute B stock cut) ----
  await goEntry(sp); await pick(sp, C2);
  check('Stock packing needs no Sales Order: party is blank, status shows cutting recorded', (await txt(sp, '#pe-party')) === '—' && /Cutting recorded/.test(await txt(sp, '#pe-status')));
  await pack(sp, 0, 4); await sp.fill('[data-lp="lines[0].outbox.length_mm"]', '1250'); await sp.fill('[data-lp="lines[0].outbox.width_mm"]', '650'); await sp.fill('[data-lp="lines[0].outbox.height_mm"]', '300'); await sp.fill('[data-lp="lines[0].outbox.pads_per_outbox"]', '5');
  check('4 pads in a carton for 5 → 0 full, 4 partial, 1 outbox (a partial carton counts as one)', (await cell(sp, 'pk-f0')) === '0' && (await cell(sp, 'pk-p0')) === '4' && (await cell(sp, 'pk-t0')) === '1' && (await cell(sp, 'pk-oc0')) === n3(0.24375));
  await saveAndWaitDash(sp);
  check('Stock entry saved without any Sales Order (order id blank)', nEnt() === 3 && t.sheet('Packing_Entries').grid[3][t.sheet('Packing_Entries').grid[0].indexOf('order_id')] === '');

  // ---- Sales Order source ----
  await goEntry(sp); await sp.click('#pe-tabs [data-t="Sales Order"]'); await sp.waitForTimeout(200); await sp.click('#pe-sq'); await sp.waitForSelector('#pe-slist .cut-opt');
  const so = await sp.locator('#pe-slist .cut-opt').allTextContents();
  check('Sales Order list: live orders only (cancelled order excluded), with customer and status', so.length === 2 && so.some((x) => x.indexOf(O1) >= 0) && so.some((x) => x.indexOf(O2) >= 0) && !so.some((x) => x.indexOf(O3) >= 0), so.join(' || '));
  await sp.locator('#pe-slist .cut-opt', { hasText: O2 }).first().click(); await sp.waitForSelector('#pe-s2 table.pk-lines'); await sp.waitForTimeout(200);
  check('Party Name and order status are filled in from the Sales Order', /Beta Industries/.test(await txt(sp, '#pe-party')) && (await txt(sp, '#pe-status')).length > 1 && (await txt(sp, '#pe-status')) !== '—');
  const so0 = await L(0);
  check('Order line shows ordered 100, packed so far 0, but only 30 AVAILABLE (cut, not ordered, quantity)', so0[8] === '100' && so0[9] === '0' && so0[10] === '30', JSON.stringify(so0));
  await pack(sp, 0, 31); check('Ordered quantity is not stock: 31 is refused (“Only 30 available”)', /Only 30 available/.test(await cell(sp, 'pk-o0')));
  await pack(sp, 0, 20); await sp.fill('[data-f="packing_date"]', day(-3));
  check('Pre-filled outbox for the same pad size (800 × 520 × 400, 12 per box): 20 pads → 1 full, 8 partial, 2 outboxes', (await cell(sp, 'pk-f0')) === '1' && (await cell(sp, 'pk-p0')) === '8' && (await cell(sp, 'pk-t0')) === '2');
  await shot(sp, '05-entry-sales-order');
  await saveAndWaitDash(sp);
  const E4 = t.sheet('Packing_Entries').grid[4][0], hr = t.sheet('Packing_Entries').grid[4];
  check('Sales Order entry saved with its order id, party and the packing date chosen', nEnt() === 4 && hr[H.indexOf('source_type')] === 'Sales Order' && hr[H.indexOf('order_id')] === O2 && hr[H.indexOf('party_name')] === 'Beta Industries' && hr[H.indexOf('packing_date')] === day(-3));
  const p2 = apiSrc('Daily Production', C4);
  check('ONE shared pool: the cut that served the Sales Order packing now shows 10 left on the Production side too (no double counting)', p2.length === 1 && p2[0].available_pcs === 10, JSON.stringify(p2[0]));

  // ---- period filter ----
  const per = async (t0) => { await sp.click('#pk-tabs [data-t="' + t0 + '"]'); await sp.waitForTimeout(400); return kv(sp); };
  check('Today: only today’s packing (50 + 4 = 54 pads)', (await per('today'))[0] === '54');
  check('Last 7 Days, This Month and All Time include the entry dated 3 days ago (74 pads)', (await per('last7'))[0] === '74' && (await per('month'))[0] === '74' && (await per('all'))[0] === '74');
  const bars2 = await sp.locator('.pk-dist').allTextContents();
  check('Distribution splits by source: 54 Daily Production vs 20 Sales Order, bars proportional', /54/.test(bars2[0]) && /20/.test(bars2[1]) && (await sp.locator('.pk-bar i.a').evaluate((e) => e.style.width)) === '73%' && (await sp.locator('.pk-bar i.b').evaluate((e) => e.style.width)) === '27%', (await sp.locator('.pk-bar i.a').evaluate((e) => e.style.width)) + '/' + (await sp.locator('.pk-bar i.b').evaluate((e) => e.style.width)));
  const reg = await sp.locator('#pk-reg tbody tr').allTextContents();
  check('Source column tells Daily Production from Sales Order', reg.filter((x) => /Sales Order/.test(x)).length === 1 && reg.filter((x) => /Daily Production/.test(x)).length === 3);
  await shot(sp, '06-dashboard-all');

  // ---- details drawer, edit, no double deduction ----
  await sp.locator('#pk-reg [data-a="view"]', { hasText: E4 }).click(); await sp.waitForSelector('.drawer table'); await sp.waitForTimeout(250);
  check('Entry ID opens a read-only details view with sizes, outbox figures, totals and history', (await txt(sp, '.drawer')).indexOf(E4) >= 0 && /Ready for Dispatch/.test(await txt(sp, '.drawer')) && /PAK_CREATE|Packing entry created|Created/.test(await txt(sp, '.drawer')));
  await shot(sp, '07-details');
  await sp.click('#ac-edit'); await sp.waitForSelector('#pe-s2 table.pk-lines'); await sp.waitForTimeout(350);
  check('Edit opens the same full page with the source locked and its own pieces available again (20 + 10 = 30)', /Edit Packing Entry/.test(await txt(sp, 'h1')) && (await sp.locator('#pe-tabs button:disabled').count()) === 2 && (await sp.locator('#pe-change').count()) === 0 && (await L(0))[10] === '30' && (await sp.inputValue('[data-lp="lines[0].packed_pcs"]')) === '20');
  await pack(sp, 0, 25);
  await saveAndWaitDash(sp);
  check('Editing 20 → 25 replaces the entry: total allocated for that order is 25, not 45', nEnt() === 4 && allocSum([E4]) === 25 && Number(t.sheet('Packing_Entries').grid[4][H.indexOf('total_pcs')]) === 25 && Number(t.sheet('Packing_Entries').grid[4][H.indexOf('version')]) === 2);
  const p3 = apiSrc('Daily Production', C4);
  check('Only 5 pieces of that cut remain after the edit', p3.length === 1 && p3[0].available_pcs === 5);
  await goEntry(sp); await sp.click('#pe-tabs [data-t="Sales Order"]'); await sp.click('#pe-sq'); await sp.waitForSelector('#pe-slist .cut-opt'); await sp.locator('#pe-slist .cut-opt', { hasText: O2 }).first().click(); await sp.waitForSelector('#pe-s2 table.pk-lines');
  const so1 = await L(0); check('Repeat packing against the same Sales Order: packed so far 25, available 5', so1[9] === '25' && so1[10] === '5', JSON.stringify(so1));
  await pack(sp, 0, 6); await sp.click('#pe-save'); await sp.waitForTimeout(500);
  check('Packing 6 when 5 remain is refused (screen and server); nothing saved', /Only 5 available/.test(await cell(sp, 'pk-o0')) && nEnt() === 4);
  await pack(sp, 0, 5); await saveAndWaitDash(sp);
  check('Packing the last 5 completes the order’s available pieces (allocated 30 of 30)', nEnt() === 5 && allocSum() === 50 + 4 + 30 && apiSrc('Daily Production', C4).length === 0);
  check('Only the two stock cuts still holding pieces (6 and 24) remain on the Production list', apiSrc('Daily Production').map((x) => x.available_pcs).sort((a, b) => a - b).join() === '6,24');

  // ---- outbox master drawer ----
  const ap = await open(t.adminTok); await ap.goto(s.url + '/exec#pack/entry'); await ap.waitForSelector('#pe-s1 #pe-tabs');
  // a cut with pieces, so that Section 03 and its master drawer are reachable
  await ap.reload(); await ap.waitForSelector('#pe-tabs'); await ap.waitForTimeout(250); await pick(ap, C5); await pack(ap, 0, 24);
  await ap.click('#pe-cfg'); await ap.waitForSelector('.drawer #oc-save'); await ap.waitForTimeout(250);
  check('Admin can open the Outbox Configuration master from Section 03 and sees the existing configuration', /OBX-0001/.test(await txt(ap, '.drawer')) && (await ap.locator('.drawer #oc-save').count()) === 1);
  await ap.fill('.drawer [data-f="pad_length_mm"]', '900'); await ap.fill('.drawer [data-f="pad_width_mm"]', '450'); await ap.fill('.drawer [data-f="pad_thickness_mm"]', '60'); await ap.fill('.drawer [data-f="pads_per_outbox"]', '8');
  await ap.fill('.drawer [data-f="outbox_length_mm"]', '950'); await ap.fill('.drawer [data-f="outbox_width_mm"]', '480'); await ap.fill('.drawer [data-f="outbox_height_mm"]', '250');
  await ap.click('.drawer #oc-save'); await ap.waitForTimeout(500);
  check('A new configuration is saved to the master', t.sheet('Outbox_Configuration_Master').grid.length === 3 && /OBX-0002/.test(await txt(ap, '.drawer')));
  await ap.click('.drawer #dr-x'); await ap.waitForTimeout(350);
  const opt = await ap.locator('[data-ck="0"] option').allTextContents();
  check('Closing the drawer refreshes the choices; the new size is offered on the entry without losing the pieces typed', opt.length === 2 && /OBX-0002/.test(opt[1]) && (await ap.inputValue('[data-lp="lines[0].packed_pcs"]')) === '24');
  await ap.selectOption('[data-ck="0"]', { index: 1 }); await ap.waitForTimeout(100);
  check('Picking it fills the carton: 24 ÷ 8 = 3 full, 0 partial, 3 outboxes', (await cell(ap, 'pk-f0')) === '3' && (await cell(ap, 'pk-p0')) === '0' && (await cell(ap, 'pk-t0')) === '3' && (await cell(ap, 'pk-oc0')) === n3(0.95 * 0.48 * 0.25 * 3));
  await ap.fill('[data-lp="lines[0].outbox.pads_per_outbox"]', '10'); await ap.waitForTimeout(80);
  check('Operator can override the looked-up value; the configuration link is dropped', (await ap.inputValue('[data-ck="0"]')) === '' && (await cell(ap, 'pk-t0')) === '3' && (await cell(ap, 'pk-p0')) === '4');
  await ap.fill('[data-lp="lines[0].packed_pcs"]', '0'); await ap.waitForTimeout(100);
  check('Zero pieces = zero outboxes: the outbox row disappears and the summary is zero', (await ap.locator('#pe-s3 tbody tr').count()) === 0 && (await sumCards(ap)).every((x) => Number(x) === 0));

  // ---- roles ----
  const vp = await open(view); await goDash(vp);
  check('Viewer can see the dashboard but has no New Packing Entry button', (await vp.locator('.page-head a[href="#pack/entry"]').count()) === 0 && (await kv(vp))[0] === '84');
  await vp.goto(s.url + '/exec#pack/entry'); await vp.waitForSelector('.banner.warn'); check('Viewer reaching the entry page is told it is view-only', /cannot record it/.test(await txt(vp, '.banner.warn')));
  const lp = await open(sales); await lp.goto(s.url + '/exec'); await lp.waitForSelector('[id^="ng-"]'); await lp.waitForTimeout(400);
  check('Sales role has no Packing Department section', (await lp.locator('#ng-pack').count()) === 0);
  await lp.goto(s.url + '/exec#pack/dashboard'); await lp.waitForSelector('.banner.warn'); check('…and is stopped politely if it types the address', /cannot open the Packing Department/.test(await txt(lp, '.banner.warn')));
  const pp = await open(plan); await goDash(pp); check('Planning can record packing (New Packing Entry visible)', (await pp.locator('.page-head a[href="#pack/entry"]').count()) === 1);

  // ---- no regression ----
  const ad = await open(t.adminTok);
  for (const [h, sel, nm] of [['prod/resin', '#pr-kpis', 'Daily Resin Report'], ['prod/cutting', '.cut-kpis', 'Daily Cutting Report'], ['rm/dashboard', '.dash-cards, .kgrid, .panel', 'RM Dashboard'], ['rm/stock', '.panel, .tbl-wrap', 'Material Stock'], ['rm/consumption', '.panel, .tbl-wrap, .kgrid', 'Material Consumption'], ['sales/orders', '.tbl-wrap, .panel, .empty', 'Sales orders']]) { await ad.goto(s.url + '/exec#' + h); await ad.waitForSelector(sel, { timeout: 6000 }); check('Existing screen still opens: ' + nm, true); }
  const afterTabs = OTHER_TABS.filter((n, i) => snap(t, [n]) !== JSON.stringify([JSON.parse(before)[i]]));
  check('Packing wrote NOTHING to Sales, Raw Material, Resin or Cutting tables', afterTabs.length === 0, afterTabs.join(','));

  // ---- layout ----
  await sp.goto(s.url + '/exec#pack/entry'); await sp.waitForSelector('#pe-tabs'); await pick(sp, C5); await pack(sp, 0, 24); await sp.waitForTimeout(200);
  await sp.setViewportSize({ width: 820, height: 900 }); await sp.waitForTimeout(250); check('Tablet width: no horizontal page scroll on the entry page', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await sp.setViewportSize({ width: 390, height: 800 }); await sp.waitForTimeout(250); check('Phone width: no horizontal page scroll on the entry page', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); await shot(sp, '08-phone-entry');
  await sp.goto(s.url + '/exec#pack/dashboard'); await sp.waitForSelector('.cut-kpis .kcard'); await sp.waitForTimeout(300);
  check('Phone width: no horizontal page scroll on the dashboard', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); await shot(sp, '09-phone-dashboard');
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
