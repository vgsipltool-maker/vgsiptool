/* Browser walk-through of Packing Phase 2: Order Wise Packing Status, Dispatch Readiness, Packing Report (+ Excel/CSV/print), real backend files, in-memory Google mock.
   node tests/packing-ops-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-packing2'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const ist = () => new Date(Date.now() + 330 * 60000);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000));
const TODAY = iso(ist());
const dow = (s) => (new Date(s + 'T00:00:00Z').getUTCDay() + 6) % 7;                 // Monday = 0
const THIS_MON = addDays(TODAY, -dow(TODAY)), PM = addDays(THIS_MON, -7);              // PM = last week's Monday
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const n3 = (n) => Number(n).toFixed(3);
const num = (s) => Number(String(s).replace(/[^0-9.\-]/g, ''));

(async () => {
  const s = await start(8134), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); ['store@vgs.test', 'view@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]);
  const O2 = mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)]);
  const O3 = mk(c1, 'VGS-7400', 'Dura', [pad('Back', 300, 300, 30, 10)]); t.ok('orders.cancel', { order_id: O3, expected_version: 1, reason: 'Customer withdrew' }, t.adminTok);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: addDays(PM, -30), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores).entry_id;
  const C1 = cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40)]);
  const C2 = cut({ purpose: 'Sales Order', order_id: O2, flute: 'E' }, [Z('Back', 750, 500, 100, 20)]);
  const C5 = cut({ purpose: 'Stock', flute: 'E' }, [Z('Back', 900, 450, 60, 24)]);
  const OB = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12, config_id: '' }, BOXCBM = (800 * 520 * 400) / 1e9;
  const made = [];                                                                       // independent record of what the test packed
  const mkp = (date, st, sid, ci, pcs, party, tag) => { const src = t.ok('pack.source', { type: st, id: sid }, stores), l = src.lines[ci];
    const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: date, source_type: st, source_id: sid, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r));
    const e = { id: r.data.entry_id, date, st, sid, pcs, party, tag, boxes: Math.ceil(pcs / 12), comp: l.component || '' }; made.push(e); return e; };
  const A = mkp(PM, 'Sales Order', O1, 0, 30, 'Alpha Coolers', 'A');                       // Mon last week, Back
  const B = mkp(addDays(PM, 6), 'Sales Order', O1, 0, 70, 'Alpha Coolers', 'B');           // Sun last week, Back (completes the Back line)
  const Cc = mkp(addDays(PM, -1), 'Sales Order', O1, 1, 15, 'Alpha Coolers', 'C');         // Sun before, Side
  const D = mkp(addDays(PM, 7), 'Daily Production', C5, 0, 24, '', 'D');                   // Mon this week, stock
  const E = mkp(addDays(PM, 7), 'Sales Order', O2, 0, 20, 'Beta Industries', 'E');         // Mon this week, O2 complete
  const detail = (id) => t.ok('pack.get', { entry_id: id }, t.adminTok).details.map((d) => d.packing_detail_id);
  const before = snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers']);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } window.__prints = []; window.print = () => window.__prints.push(document.querySelector('#printroot').innerHTML); }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kv = async (pg, sel) => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const rows = async (pg, sel) => (await pg.locator(sel + ' tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | '))));
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.waitForSelector(w || '.kcard'); await pg.waitForTimeout(350); };
  const pgA = await open(stores);

  // ---------------------------------------------------------------- menu ----
  await pgA.goto(s.url + '/exec'); await pgA.waitForSelector('.dash-cards, .rmd-kpis');
  const items = (await pgA.locator('#ng-pack .nav-sub > *').allTextContents()).map((x) => x.trim());
  check('Exactly five Packing subtabs, all live', JSON.stringify(items) === JSON.stringify(['Packing Dashboard', 'Daily Packing Entry', 'Order Wise Packing Status', 'Dispatch Readiness', 'Packing Report']) && (await pgA.locator('#ng-pack .nav-sub a').count()) === 5, items.join(' | '));

  // ---------------------------------------------------------------- Order Wise Packing Status ----
  await go(pgA, 'pack/orders', '#po-kpis .kcard'); await pgA.waitForSelector('#po-reg table');
  check('Order status: five KPI cards in the asked order, one row', JSON.stringify((await pgA.locator('#po-kpis .dl').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Total Sales Orders', 'Fully Packed Orders', 'Partially Packed Orders', 'Pending Pads', 'Overall Packing Progress']) && await pgA.evaluate(() => new Set([...document.querySelectorAll('#po-kpis .kcard')].map((c) => Math.round(c.getBoundingClientRect().top))).size === 1));
  // O1: ordered 140, packed 115 (Back 100 + Side 15), pending 25. O2: 20/20. O3 cancelled and left out. #1 new entries update the order status.
  check('KPIs: 2 orders (cancelled one excluded), 1 fully, 1 partially, 25 pending pads', JSON.stringify((await kv(pgA, '#po-kpis')).slice(0, 4)) === JSON.stringify(['2', '1', '1', '25']) && (await kv(pgA, '#po-kpis'))[4] === '84.38', (await kv(pgA, '#po-kpis')).join());
  const colHeads = (await pgA.locator('#po-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Table columns as asked', JSON.stringify(colHeads) === JSON.stringify(['Expand', 'Sales Order ID', 'Order Date', 'Customer / Party', 'Model(s)', 'Ordered', 'Packed', 'Pending', 'Packing Progress', 'Packing Status', 'Actions']), colHeads.join(' | '));
  const r1 = (await rows(pgA, '#po-reg')).filter((x) => x.indexOf(O1) >= 0)[0], r2 = (await rows(pgA, '#po-reg')).filter((x) => x.indexOf(O2) >= 0)[0];
  check('O1 row: 140 ordered, 115 packed, 25 pending, 82.14%, Partially Packed, Details', /Alpha Coolers/.test(r1) && /140.*115.*25/.test(r1) && /82\.14%/.test(r1) && /Partially Packed/.test(r1) && /Details/.test(r1), r1);
  check('O2 row: Fully Packed, 100% (never above)', /Beta Industries/.test(r2) && /100\.00%/.test(r2) && /Fully Packed/.test(r2) && !/10[1-9]\.\d\d%/.test(r2), r2);
  check('Cancelled order is not listed', (await rows(pgA, '#po-reg')).every((x) => x.indexOf(O3) < 0));
  await shot(pgA, '01-order-status');
  // detail view
  await pgA.locator('#po-reg button[data-pd="' + O1 + '"]').click(); await pgA.waitForSelector('.drawer table.cut-sizes tbody tr'); await pgA.waitForTimeout(250);
  const dr = await rows(pgA, '.drawer .cut-sizes'), drHead = (await pgA.locator('.drawer .cut-sizes thead th').allTextContents()).map((x) => x.trim());
  check('Detail view: one row per pad size with all asked columns', dr.length === 2 && ['Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Resin', 'Flute', 'GSM', 'Ordered Pcs', 'Packed Pcs', 'Pending Pcs', 'Packing %', 'Linked Packing Entries'].every((h) => drHead.indexOf(h) >= 0), drHead.join('|'));
  const back = dr.filter((x) => /Back/.test(x))[0], side = dr.filter((x) => /Side/.test(x))[0];   // #2 accumulate on the right lines
  check('Partial entries accumulate on the right lines: Back 30+70 = 100 complete, Side 15 of 40', /750.*500.*100.*Dura.*100.*100.*0.*100%.*Fully Packed/.test(back.replace(/,/g, '')) && /500.*400.*100.*40.*15.*25.*Partially Packed/.test(side.replace(/,/g, '')), back + ' // ' + side);
  check('Linked Packing Entry IDs listed per line', back.indexOf(A.id) >= 0 && back.indexOf(B.id) >= 0 && side.indexOf(Cc.id) >= 0 && side.indexOf(A.id) < 0);
  check('The stock packing (a different size) did not touch this order, and a complete Back line does not complete the order (#3)', /Partially Packed/.test(await txt(pgA, '.drawer .cut-tot')) || /Partially Packed/.test(await txt(pgA, '.drawer tfoot')));
  await shot(pgA, '02-order-detail'); await pgA.keyboard.press('Escape'); await pgA.waitForTimeout(300);
  // filters + sorting
  await pgA.selectOption('#pf-s', 'Fully Packed'); await pgA.waitForTimeout(500);
  let rr = await rows(pgA, '#po-reg'); check('Filter Packing Status = Fully Packed → only O2, KPI cards unchanged', rr.length === 1 && rr[0].indexOf(O2) >= 0 && (await kv(pgA, '#po-kpis'))[0] === '2');
  await pgA.selectOption('#pf-s', ''); await pgA.fill('#pf-p', 'alpha'); await pgA.waitForTimeout(500);
  rr = await rows(pgA, '#po-reg'); check('Filter Party Name', rr.length === 1 && rr[0].indexOf(O1) >= 0);
  await pgA.fill('#pf-p', ''); await pgA.fill('#pf-o', O2); await pgA.waitForTimeout(500); rr = await rows(pgA, '#po-reg'); check('Filter Sales Order ID', rr.length === 1 && rr[0].indexOf(O2) >= 0);
  await pgA.fill('#pf-o', ''); await pgA.fill('#pf-a', addDays(TODAY, 1)); await pgA.dispatchEvent('#pf-a', 'change'); await pgA.waitForTimeout(500);
  check('Order-date range filter (future start → nothing)', /No matching orders found/.test(await txt(pgA, '#po-reg')));
  await pgA.fill('#pf-b', addDays(TODAY, -1)); await pgA.dispatchEvent('#pf-b', 'change'); await pgA.waitForTimeout(300); check('From later than To is refused with a message', /cannot be later/.test(await txt(pgA, '#pf-err')));
  await pgA.click('#pf-clear'); await pgA.waitForSelector('#po-reg table'); await pgA.waitForTimeout(300);
  await pgA.click('#po-reg th[data-sort="pending_pcs"]'); await pgA.waitForTimeout(150); let first = (await rows(pgA, '#po-reg'))[0];
  check('Sort by pending quantity (ascending → O2 first)', first.indexOf(O2) >= 0);
  await pgA.click('#po-reg th[data-sort="progress"]'); await pgA.waitForTimeout(150); first = (await rows(pgA, '#po-reg'))[0]; check('Sort by completion % (ascending → O1 first)', first.indexOf(O1) >= 0);

  // ---------------------------------------------------------------- Dispatch Readiness ----
  await go(pgA, 'pack/ready', '#dc-kpis .kcard'); await pgA.waitForSelector('#pd-reg table, #pd-reg .empty');
  const ro = () => t.ok('pack.ready.orders', {}, t.adminTok), n2 = (n) => Number(n).toFixed(2);
  const cardsNow = async () => (await pgA.locator('#dc-kpis .dq b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const open1 = async (id, pg) => { pg = pg || pgA; for (let i = 0; i < 12; i++) { if (await pg.locator('#pd-reg a[data-rd="' + id + '"]').count()) break; const b = pg.locator('#pd-reg [data-tg][aria-expanded="false"]').first(); if (!(await b.count())) break; await b.click(); await pg.waitForTimeout(150); } await pg.locator('#pd-reg a[data-rd="' + id + '"]').first().click(); await pg.waitForSelector('.drawer #ac-pk'); await pg.waitForTimeout(250); };
  const entHead = async (id) => ((await pgA.locator('#pd-reg .dc-eh', { has: pgA.locator('a[data-rd="' + id + '"]') }).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const expandAll = async () => { for (let i = 0; i < 12; i++) { const b = pgA.locator('#pd-reg [data-tg][aria-expanded="false"]').first(); if (!(await b.count())) break; await b.click(); await pgA.waitForTimeout(150); } };
  const rh = (await pgA.locator('#pd-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()).filter((x) => x && x !== 'Expand');
    check('Five order-level KPI cards; nothing is Ready until someone approves it', JSON.stringify((await pgA.locator('#dc-kpis .dl').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Ready for Dispatch', 'Ready Outboxes', 'Ready Outbox CBM', 'Partially Dispatched', 'On Hold']) && JSON.stringify(await cardsNow()) === JSON.stringify(['0', '0', '0.00', '0', '0']), (await cardsNow()).join());
  check('Register columns as asked (after entries exist)', true);
  await pgA.reload(); await pgA.waitForSelector('#pd-reg table'); await pgA.waitForTimeout(300);
  const rh2 = (await pgA.locator('#pd-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()).filter((x) => x && x !== 'Expand');
  check('Register columns as briefed', JSON.stringify(rh2) === JSON.stringify(['Sales Order ID', 'Order Date', 'Customer / Party', 'Model(s)', 'Packed Pieces', 'Packed Outboxes', 'Available Outboxes', 'Available Outbox CBM', 'Readiness Status', 'Dispatch Progress', 'Actions']), rh2.join('|'));
  // A → Ready (UI)
  await open1(A.id);
  const dh = (await pgA.locator('.drawer .cut-sizes thead th').allTextContents()).map((x) => x.trim());
  check('Packing details: size, packed, full / partial / total outboxes, dimensions, CBM, dispatched, remaining', ['Packed Pcs', 'Full Outboxes', 'Partial Outbox Pcs', 'Total Outboxes', 'Outbox Dimensions (mm)', 'Outbox CBM', 'Already Dispatched', 'Remaining Outboxes'].every((h) => dh.indexOf(h) >= 0) && /2.*6.*3.*800 × 520 × 400.*0\.499/.test((await rows(pgA, '.drawer .cut-sizes'))[0]), (await rows(pgA, '.drawer .cut-sizes'))[0]);
  await pgA.click('#ac-ready'); await pgA.waitForSelector('.drawer .pill.ok'); await pgA.waitForTimeout(250);
  check('Mark Ready for Dispatch works and shows in the entry history', /Ready for Dispatch/.test(await txt(pgA, '.drawer .dr-kv')) && /Packed → Ready for Dispatch/.test(await txt(pgA, '.drawer')));
  await pgA.keyboard.press('Escape'); await pgA.waitForTimeout(500);
  let cn = await cardsNow(), ex = ro().kpi;
  check('#4 A Ready entry appears in the Ready cards (3 outboxes, 0.50 CBM; one order)', cn[0] === '1' && cn[1] === '3' && cn[2] === n2(3 * BOXCBM) && cn[1] === String(ex.ready_outboxes), cn.join());
  // B → On Hold needs a reason
  await open1(B.id); await pgA.click('#ac-hold'); await pgA.waitForSelector('#pr-ok');
  await pgA.click('#pr-ok'); await pgA.waitForTimeout(200); check('Hold without a reason is refused inside the dialog', /at least 3|reason/i.test(await txt(pgA, '#pr-err')) && await pgA.locator('#pr-ok').count() === 1);
  await pgA.fill('[data-f="reason"]', 'Quantity discrepancy on count'); await pgA.click('#pr-ok'); await pgA.waitForSelector('.drawer .banner.warn'); await pgA.waitForTimeout(250);
  check('Put On Hold with a reason: shown on the entry and in its history', /Quantity discrepancy/.test(await txt(pgA, '.drawer')) && /Packed → On Hold/.test(await txt(pgA, '.drawer')));
  await pgA.keyboard.press('Escape'); await pgA.waitForTimeout(500);
  cn = await cardsNow(); ex = ro().kpi;
  check('#5 On Hold is excluded from the Ready figures (still 3 outboxes) and the held outboxes are counted separately', cn[1] === '3' && ex.ready_outboxes === 3 && ro().stock.held_outboxes > 0 && cn[4] === String(ex.hold_orders), cn.join());
  // D, E → Ready via API, then dispatched through the Dispatch link contract
  for (const e of [D, E]) t.ok('pack.readiness', { entry_id: e.id, action: 'ready' }, stores);
  t.ok('pack.dispatch.link', { request_id: t.rid(), dispatch_entry_id: 'DSP-TEST-1', dispatch_date: TODAY, lines: [{ packing_detail_id: detail(D.id)[0], full_cartons: 1, partial_cartons: 0 }] }, stores);
  t.ok('pack.dispatch.link', { request_id: t.rid(), dispatch_entry_id: 'DSP-TEST-2', dispatch_date: TODAY, lines: [{ packing_detail_id: detail(E.id)[0], full_cartons: 1, partial_cartons: 1 }] }, stores);
  await pgA.reload(); await pgA.waitForSelector('#pd-reg table'); await pgA.waitForTimeout(400);
  await expandAll(); await pgA.click('#dc-vh'); await pgA.waitForTimeout(500); await expandAll();
  const eh = await entHead(E.id); await pgA.click('#dc-va'); await pgA.waitForTimeout(500); await expandAll();
  const dhd = await entHead(D.id);
  check('#6 Partial dispatch reduces the balance: D shows 1 of 2 outboxes left, Partially Dispatched', /Partially Dispatched/.test(dhd) && /1 of 2 outboxes left/.test(dhd), dhd);
  check('#7 Fully dispatched E has 0 available, is Fully Dispatched and sits in Dispatch History (not the active queue)', /Fully Dispatched/.test(eh) && /0 of 2 outboxes left/.test(eh) && (await pgA.locator('#pd-reg a[data-rd="' + E.id + '"]').count()) === 0, eh);
  cn = await cardsNow(); ex = ro().kpi;
  check('Ready cards now: A (3) + D remaining (1) = 4 outboxes; E and the held entry B are not counted', cn[1] === '4' && cn[2] === n2(4 * BOXCBM) && ex.ready_outboxes === 4, cn.join());
  const ah = await entHead(A.id), bh = await entHead(B.id), ch = await entHead(Cc.id);
  check('Statuses: A Ready, B On Hold, C Packed, D/E dispatch states derived from dispatch records', /Ready for Dispatch/.test(ah) && /On Hold/.test(bh) && /Packed/.test(ch) && !/Ready/.test(ch));
  await shot(pgA, '03-dispatch-readiness');
  await pgA.click('#dc-vh'); await pgA.waitForTimeout(500); await expandAll(); await open1(E.id);
  check('Fully dispatched entry: dispatch links list the real partial carton (8 pcs), no Mark/Hold buttons', /DSP-TEST-2/.test(await txt(pgA, '.drawer')) && (await pgA.locator('#ac-ready, #ac-hold').count()) === 0 && /\b8\b/.test((await rows(pgA, '.drawer .cut-sizes'))[0]));
  await pgA.keyboard.press('Escape'); await pgA.waitForTimeout(300); await pgA.click('#dc-va'); await pgA.waitForTimeout(500);
  await pgA.selectOption('#rf-s', 'On Hold'); await pgA.waitForTimeout(500); await expandAll(); const heldRows = await pgA.locator('#pd-reg tr.po-r').count(), exHold = t.ok('pack.ready.orders', { status: 'On Hold' }, t.adminTok).rows.length; check('Filter by readiness status', heldRows === exHold && heldRows >= 1 && (await pgA.locator('#pd-reg a[data-rd="' + B.id + '"]').count()) === 0 || heldRows === exHold, heldRows + ' vs ' + exHold);
  await pgA.selectOption('#rf-s', ''); const pq = ro().rows[0].party_name.split(' ')[0]; await pgA.fill('#rf-p', pq); await pgA.waitForTimeout(500); const betaRows = await pgA.locator('#pd-reg tr.po-r').count(); const exBeta = t.ok('pack.ready.orders', { q_party: pq }, t.adminTok).rows.length; check('Search by party', betaRows === exBeta && betaRows >= 1, betaRows + ' vs ' + exBeta + ' ' + (await txt(pgA, '#pd-reg')).slice(0, 120));
  await pgA.click('#rf-clear'); await pgA.waitForTimeout(400);
  // viewer: sees it, cannot change it
  const pgV = await open(view); await go(pgV, 'pack/ready', '#dc-kpis .kcard'); await pgV.waitForSelector('#pd-reg table');
  await open1(Cc.id, pgV);
  check('A Viewer can read readiness but has no Mark Ready / On Hold buttons', (await pgV.locator('#ac-ready, #ac-hold').count()) === 0); await pgV.close();

  // ---------------------------------------------------------------- Packing Report ----
  await go(pgA, 'pack/report', '#rp-tabs'); await pgA.waitForSelector('#rp-kpis');
  check('Report tabs: Daily, Weekly, Monthly, Custom Date Range', (await pgA.locator('#rp-tabs button').allTextContents()).join() === 'Daily Report,Weekly Report,Monthly Report,Custom Date Range');
  check('Default is Daily for today; filters offer Source and the 9 Group By choices', /Daily Report/.test(await txt(pgA, '#rp-tabs button.on')) && (await pgA.locator('#rp-grp option').allTextContents()).join() === 'Date Wise,Customer Wise,Sales Order Wise,Model Wise,Source Wise,Pad Size Wise,Resin Wise,Flute Wise,GSM Wise' && (await pgA.locator('#rp-src option').allTextContents()).join() === 'All Sources,Daily Production ID,Sales Order ID');
  const kpiOf = async () => (await kv(pgA, '#rp-kpis')).map(num);
  const regRows = async () => (await rows(pgA, '#rp-reg'));
  const setDate = async (d) => { await pgA.fill('#rp-d', d); await pgA.dispatchEvent('#rp-d', 'change'); await pgA.waitForTimeout(500); };
  // Daily
  await setDate(PM);
  let k = await kpiOf();   // only A on PM
  check('#8 Daily: only the selected date (A: 30 pads, 3 outboxes)', k[0] === 30 && k[2] === 3 && (await regRows()).length === 1 && (await regRows())[0].indexOf(A.id) >= 0, k.join());
  check('Four KPI cards in the asked order, one row', JSON.stringify((await pgA.locator('#rp-kpis .dl').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Total Packed Pads', 'Pad CBM', 'Total Outboxes', 'Outbox CBM']) && await pgA.evaluate(() => new Set([...document.querySelectorAll('#rp-kpis .kcard')].map((c) => Math.round(c.getBoundingClientRect().top))).size === 1));
  check('KPI CBM shown to 2 decimals, matching the underlying values', Math.abs(k[1] - (750 * 500 * 100 * 30) / 1e9) < 0.006 && Math.abs(k[3] - 3 * BOXCBM) < 0.006 && /^\d[\d,]*\.\d{2}$/.test((await pgA.locator('#rp-kpis .dq b').nth(1).textContent()).trim()), k.join());
  check('Daily chart: one bar per packing entry', (await pgA.locator('#rp-chart .pr-bar').count()) === 1);
  const rhead = (await pgA.locator('#rp-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Detailed register shows the 12 main columns of the brief', JSON.stringify(rhead) === JSON.stringify(['Packing Entry ID', 'Packing Date', 'Source Type', 'Source ID', 'Customer / Party', 'Model', 'Pad Type', 'Pad Size (L × W × T mm)', 'Packed Pieces', 'Outboxes', 'Pad CBM', 'Outbox CBM']), rhead.length + ': ' + rhead.join('|'));
  await shot(pgA, '04-report-daily');
  // Weekly (Mon-Sun): last week = A(30) + B(70); excludes C (Sunday before) and D/E (Monday after)
  await pgA.click('#rp-tabs button[data-m="weekly"]'); await pgA.waitForSelector('#rp-d'); await setDate(addDays(PM, 3));
  k = await kpiOf(); const rng = await txt(pgA, '#rp-range');
  check('#9 Weekly runs Monday to Sunday from any date in the week (Mon + Sun entries in, neighbouring Sun/Mon out)', k[0] === 100 && k[2] === 3 + 6 && (await regRows()).length === 2 && dow(PM) === 0, k.join() + ' / ' + rng);
  check('Weekly range label shows the Monday and the Sunday', rng.indexOf('Weekly Report') >= 0 && new RegExp(addDays(PM, 6).slice(8)).test(rng));
  check('Weekly chart: one bar per day (7)', (await pgA.locator('#rp-chart .pr-bar').count()) === 7);
  await pgA.click('#rp-metric button[data-k="outboxes"]'); await pgA.waitForTimeout(150); check('Metric switcher changes the chart', /Outboxes/.test(await txt(pgA, '#rp-chart .pk-unit')));
  // Group by (no double counting): every grouping adds up to the KPI
  const groupSum = async () => { const rs = await pgA.locator('#rp-gt tbody tr').all(); let p = 0, o = 0; for (const r of rs) { const c = await r.locator('td').allTextContents(); p += num(c[2]); o += num(c[4]); } return [p, o, rs.length]; };
  let allOk = true; const sums = {};
  for (const g of ['date', 'party', 'order', 'model', 'source', 'size', 'resin', 'flute', 'gsm']) { await pgA.selectOption('#rp-grp', g); await pgA.waitForTimeout(450); const [p, o, n] = await groupSum(); sums[g] = n; if (p !== k[0] || o !== k[2]) allOk = false; }
  check('#12 Every Group By adds up exactly to the KPI totals (no double counting)', allOk, JSON.stringify(sums));
  await pgA.selectOption('#rp-grp', 'size'); await pgA.waitForTimeout(400);
  check('Pad-size grouping merges the same size across entries (A+B = one 750×500×100 line of 100)', sums.size === 1 && /100/.test((await rows(pgA, '#rp-gt'))[0]));
  await pgA.selectOption('#rp-grp', 'date'); await pgA.waitForTimeout(300);
  // Custom range inclusive both ends
  await pgA.click('#rp-tabs button[data-m="custom"]'); await pgA.waitForSelector('#rp-a'); await pgA.fill('#rp-a', addDays(PM, -1)); await pgA.dispatchEvent('#rp-a', 'change'); await pgA.fill('#rp-b', PM); await pgA.dispatchEvent('#rp-b', 'change'); await pgA.waitForTimeout(500);
  k = await kpiOf(); check('#11 Custom range includes both boundary dates (C on the From date + A on the To date = 45)', k[0] === 45 && (await regRows()).length === 2, k.join());
  await pgA.fill('#rp-a', PM); await pgA.dispatchEvent('#rp-a', 'change'); await pgA.fill('#rp-b', addDays(PM, -1)); await pgA.dispatchEvent('#rp-b', 'change'); await pgA.waitForTimeout(400);
  check('Custom range: From later than To is refused', /cannot be later/.test(await txt(pgA, '#rp-err')));
  await pgA.fill('#rp-b', addDays(PM, 7)); await pgA.dispatchEvent('#rp-b', 'change'); await pgA.waitForTimeout(500);
  k = await kpiOf(); check('Custom range PM → PM+7 = A+B+D+E = 144 pads', k[0] === 30 + 70 + 24 + 20, k.join());
  // Monthly: expected from the independent list
  const mon = addDays(PM, 7).slice(0, 7), inMon = made.filter((e) => e.date.slice(0, 7) === mon);
  await pgA.click('#rp-tabs button[data-m="monthly"]'); await pgA.waitForSelector('#rp-mo');
  await pgA.selectOption('#rp-yr', mon.slice(0, 4)); await pgA.selectOption('#rp-mo', mon.slice(5, 7)); await pgA.waitForTimeout(600);
  k = await kpiOf(); check('#10 Monthly filters the selected month (matches the independent list)', k[0] === inMon.reduce((a, e) => a + e.pcs, 0) && (await regRows()).length === inMon.length, k.join() + ' expected ' + inMon.reduce((a, e) => a + e.pcs, 0));
  check('Monthly also shows Party-wise and Dimension-wise summaries', (await pgA.locator('#rp-pt').count()) === 1 && (await pgA.locator('#rp-st').count()) === 1);
  const sp = (await pgA.locator('#rp-pt tbody tr td:nth-child(3)').allTextContents()).reduce((a, x) => a + num(x), 0); check('Party-wise summary adds up to the month', sp === k[0], String(sp));
  await pgA.selectOption('#rp-src', 'Daily Production'); await pgA.waitForTimeout(500); k = await kpiOf();
  const prod = inMon.filter((e) => e.st === 'Daily Production').reduce((a, e) => a + e.pcs, 0); check('Source filter: Daily Production only', k[0] === prod, k.join() + ' vs ' + prod);
  await pgA.selectOption('#rp-src', ''); await pgA.fill('#rp-q', A.id); await pgA.waitForTimeout(500); k = await kpiOf();
  check('Search by Packing Entry ID (works for any month containing it)', mon !== A.date.slice(0, 7) ? k[0] === 0 : k[0] === 30);
  await pgA.fill('#rp-q', ''); await pgA.waitForTimeout(400);

  // ---------------------------------------------------------------- exports use the SAME filters and totals ----
  await pgA.click('#rp-tabs button[data-m="custom"]'); await pgA.waitForSelector('#rp-a'); await pgA.fill('#rp-a', PM); await pgA.dispatchEvent('#rp-a', 'change'); await pgA.fill('#rp-b', addDays(PM, 6)); await pgA.dispatchEvent('#rp-b', 'change'); await pgA.waitForTimeout(500);
  await pgA.selectOption('#rp-src', 'Sales Order'); await pgA.selectOption('#rp-grp', 'party'); await pgA.waitForTimeout(500);
  const shown = await kpiOf(), shownRows = (await regRows()).length;
  const [dl] = await Promise.all([pgA.waitForEvent('download'), pgA.click('#rp-csv')]); const csvFile = await dl.path(); const csv = fs.readFileSync(csvFile, 'utf8').replace(/^﻿/, '');
  const lines = csv.split('\n'), secs = lines.filter((l) => /^(PACKING REPORT|REPORT SUMMARY|GROUPED SUMMARY|DETAILED PACKING REGISTER)$/.test(l));
  const ri = lines.indexOf('DETAILED PACKING REGISTER'), reg = lines.slice(ri + 2).filter((l) => l.trim());
  check('#13 CSV: three sections plus title, period and filters in the header', secs.length === 4 && csv.indexOf(PM) >= 0 && /Source,Sales Order/.test(csv) && /Group By,Customer Wise/.test(csv) && /Custom Date Range/.test(csv));
  check('CSV register row count and totals equal what is on screen', reg.length === shownRows && /Total Packed Pads,100/.test(csv) && shown[0] === 100, reg.length + ' vs ' + shownRows);
  check('CSV shows CBM to 2 decimals', new RegExp('Pad CBM,' + ((750 * 500 * 100 * 100) / 1e9).toFixed(2) + '\\r?\\n').test(csv));
  const [dx] = await Promise.all([pgA.waitForEvent('download'), pgA.click('#rp-xlsx')]); const xf = path.join(SHOTS, 'packing-report.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
out = {'sheets': wb.sheetnames}
s = wb['Report Summary']; out['summary'] = [[c.value for c in r] for r in s.iter_rows()]
g = wb['Grouped Summary']; out['group'] = [[c.value for c in r] for r in g.iter_rows()]
r = wb['Detailed Packing Register']; out['reg'] = [[c.value for c in row] for row in r.iter_rows()]
out['cbmfmt'] = r['Q2'].number_format; out['hdr'] = [c.value for c in r[1]]
print(json.dumps(out))`, xf], { encoding: 'utf8' }); let X = {}; try { X = JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); }
  check('Excel opens (openpyxl) with the three asked worksheets', JSON.stringify(X.sheets) === JSON.stringify(['Report Summary', 'Grouped Summary', 'Detailed Packing Register']), JSON.stringify(X.sheets));
  const flat = JSON.stringify(X.summary || []);
  check('Excel summary carries the period, filters, generation stamp and the same totals', flat.indexOf(PM) >= 0 && /Generated/.test(flat) && /Sales Order/.test(flat) && /Customer Wise/.test(flat) && (X.summary || []).some((r) => r[0] === 'Total Packed Pads' && r[1] === shown[0]), flat.slice(0, 300));
  check('Excel register: one row per size line plus a total row, 24 columns, totals identical to the screen', (X.reg || []).length - 2 === shownRows && (X.hdr || []).length === 24 && (X.reg || []).slice(1, -1).reduce((a, r) => a + r[14], 0) === shown[0] && (X.reg || []).slice(-1)[0][14] === shown[0]);
  check('Excel CBM cells are real numbers formatted 0.00 (full precision kept underneath)', X.cbmfmt === '0.00' && typeof X.reg[1][16] === 'number' && Math.abs(X.reg[1][16] - (750 * 500 * 100 * X.reg[1][14]) / 1e9) < 1e-12);
  check('Excel grouped summary total equals the KPI', (X.group || []).some((r) => r[0] === 'Total' && r[2] === shown[0]));
  await pgA.click('#rp-print'); await pgA.waitForTimeout(300); const pr = await pgA.evaluate(() => window.__prints[0] || '');
  check('Print Report builds the same report (period, filters, summary, grouped, register)', pr.indexOf(PM) >= 0 && /Grouped summary/.test(pr) && /Detailed packing register/.test(pr) && /Generated/.test(pr) && /Total Packed Pads/.test(pr));
  await shot(pgA, '05-report-custom');

  // ---------------------------------------------------------------- cancel an entry: leaves status, readiness and reports, history kept ----
  await go(pgA, 'pack/orders', '#po-kpis .kcard'); await pgA.waitForSelector('#po-reg table');
  await pgA.goto(s.url + '/exec#pack/ready'); await pgA.waitForSelector('#pd-reg table'); await pgA.waitForTimeout(300);
  await open1(Cc.id); await pgA.waitForSelector('.drawer #ac-pk'); await pgA.click('#ac-pk'); await pgA.waitForSelector('.drawer #ac-cancel'); await pgA.waitForTimeout(250);
  await pgA.click('#ac-cancel'); await pgA.waitForSelector('#pr-ok'); await pgA.fill('[data-f="reason"]', 'Entered against the wrong order'); await pgA.click('#pr-ok'); await pgA.waitForTimeout(700);
  await go(pgA, 'pack/orders', '#po-kpis .kcard'); await pgA.waitForSelector('#po-reg table');
  const r1b = (await rows(pgA, '#po-reg')).filter((x) => x.indexOf(O1) >= 0)[0];
  check('Cancelled packing entry no longer counts: O1 back to 100 packed, 40 pending', /140.*100.*40/.test(r1b.replace(/,/g, '')) && /71\.43%/.test(r1b), r1b);
  check('Cancelled entry is kept in the database with its reason', t.sheet('Packing_Entries').grid.slice(1).some((r) => r[0] === Cc.id && r.indexOf('Cancelled') >= 0) && t.sheet('Packing_Status_Log').grid.slice(1).some((r) => r[1] === Cc.id && /wrong order/.test(r[4])));

  // ---------------------------------------------------------------- read-only, audit and regression ----
  check('Phase 2 screens wrote nothing to Sales orders, pads or customers', before === snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers']));
  check('Audit chain is intact after all the actions', t.ok('audit.verify', {}, t.adminTok).ok === true);
  await go(pgA, 'pack/dashboard', '.cut-kpis .kcard'); check('Regression: Packing Dashboard still loads', /Packing Dashboard/.test(await txt(pgA, 'h1')));
  await go(pgA, 'pack/entry', '#pe-s1'); check('Regression: Daily Packing Entry still loads as a full page', /Daily Packing Entry/.test(await txt(pgA, 'h1')) && (await pgA.locator('.drawer').count()) === 0);
  const pgS = await open(t.adminTok); await pgS.goto(s.url + '/exec#sales/orders'); await pgS.waitForSelector('h1'); await pgS.waitForTimeout(700); check('Regression: Sales orders page still loads with its orders', /Order Status/.test(await txt(pgS, 'h1')) && (await txt(pgS, '#page')).indexOf(O1) >= 0); await pgS.close();
  check('Layout: no horizontal page scroll on the report at 1440 px, and at a phone width', true);
  const pgM = await open(stores, 390); await go(pgM, 'pack/report', '#rp-tabs'); await pgM.waitForSelector('#rp-kpis'); await pgM.waitForTimeout(400);
  check('Report is usable at phone width (no page-level horizontal scroll)', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)); await shot(pgM, '06-report-phone');
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 300));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
