/* Browser checks for the redesigned Dispatch Readiness (Dispatch Control Centre): KPIs reconcile, overview, filters, expansion, actions, Proceed prefill without stock movement, Excel. node tests/dispatch-readiness-e2e.js [shots] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-dispatch-readiness'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);

(async () => {
  const s = await start(8198), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'); clear('store@vgs.test');
  const ca = t.mkCust({ customer_name: 'Alpha Coolers' }), cb = t.mkCust({ customer_name: 'Beta Industries' }), cc = t.mkCust({ customer_name: 'Gamma Air' });
  const P = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (cust, model, pads) => t.ok('orders.create', { order: orderPayload(cust.customer_id, { models: [{ model_name: model, resin_type: 'Dura', color: 'Green', pads }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const OA = mk(ca, 'CT-500', [P('Back', 750, 500, 100, 120), P('Side', 500, 400, 100, 60)]), OB = mk(cb, 'AB-750', [P('Back', 1000, 500, 100, 24)]), OC = mk(cc, 'GA-9', [P('Back', 600, 400, 100, 24)]);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (order, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: day(-1), purpose: order ? 'Sales Order' : 'Stock', order_id: order || '', flute: 'EB', remarks: '' }, sizes }, stores).entry_id;
  cut(OA, [Z('Back', 750, 500, 100, 120), Z('Side', 500, 400, 100, 60)]); cut(OB, [Z('Back', 1000, 500, 100, 24)]); cut(OC, [Z('Back', 600, 400, 100, 24)]); const CS = cut('', [Z('Back', 300, 300, 30, 24)]);
  const OBX = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12 };
  const pk = (type, id, lines) => { const src = t.ok('pack.source', { type, id }, stores); return t.ok('pack.save', { request_id: t.rid(), header: { packing_date: day(0), source_type: type, source_id: id, remarks: '' }, submit: true, lines: lines.map((l) => ({ source_line_id: src.lines.find((x) => x.component === l[0]).source_line_id, packed_pcs: l[1], outbox: OBX })) }, stores).entry_id; };
  const detail = (e) => t.ok('pack.get', { entry_id: e }, stores).details.map((d) => d.packing_detail_id);
  const rdy = (e) => t.ok('pack.readiness', { entry_id: e, action: 'ready' }, stores);
  const E1 = pk('Sales Order', OA, [['Back', 120]]), E2 = pk('Sales Order', OA, [['Side', 36]]), EB = pk('Sales Order', OB, [['Back', 24]]), EC = pk('Sales Order', OC, [['Back', 24]]), ES = pk('Daily Production', CS, [['Back', 24]]);
  rdy(E1); rdy(EB); t.ok('pack.readiness', { entry_id: EB, action: 'hold', reason: 'Quality check pending' }, stores); rdy(EC); rdy(ES);       // E2 stays Packed (awaiting release)
  const [DC1] = detail(EC); t.ok('pack.dispatch.link', { request_id: t.rid(), dispatch_entry_id: 'DSP-T1', dispatch_date: day(0), lines: [{ packing_detail_id: DC1, full_cartons: 2 }] }, stores);   // Gamma fully dispatched → history
  const [DA] = detail(E1); t.ok('pack.dispatch.link', { request_id: t.rid(), dispatch_entry_id: 'DSP-T2', dispatch_date: day(0), lines: [{ packing_detail_id: DA, full_cartons: 4 }] }, stores);          // Alpha 4 of 10 boxes → partially dispatched
  const snap = () => JSON.stringify(['Packing_Entries', 'Packing_Entry_Details', 'Packing_Dispatch_Lines'].map((n) => t.sheet(n).grid));
  const before = snap();

  const browser = await chromium.launch(); const errs = [];
  const open = async (w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, t.adminTok);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const kv = async (pg) => (await pg.locator('#dc-kpis .dq b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const rowOf = async (pg, id) => ((await pg.locator('#pd-reg tr.po-r', { hasText: id }).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const go = async (pg, h) => { await pg.goto(s.url + '/exec#' + h); await pg.waitForSelector('#dc-kpis .kcard'); await pg.waitForSelector('#pd-reg table, #pd-reg .empty'); await pg.waitForTimeout(250); };

  const pg = await open(); await go(pg, 'pack/ready');
  const api = (a, p) => t.ok(a, p || {}, t.adminTok), D = api('pack.ready.orders'), L = api('pack.ready.list');
  // ---- layout ----
  const lay = await pg.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); const h1 = r('.page-head h1'), ac = r('.page-head .actions'), cards = [...document.querySelectorAll('#dc-kpis .kcard')].map((x) => x.getBoundingClientRect()), pn = [...document.querySelectorAll('.dc-ov .dc-p')].map((x) => Math.round(x.getBoundingClientRect().top)), fl = [...document.querySelectorAll('#dc-f input, #dc-f select')].map((x) => Math.round(x.getBoundingClientRect().top));
    const w = document.querySelector('.po-wrap'); return { sameRow: ac.top < h1.bottom + 40 && ac.left > h1.right, cardRow: new Set(cards.map((c) => Math.round(c.top))).size === 1 && cards.length === 5, panels: new Set(pn).size === 1 && pn.length === 3, fl: new Set(fl).size === 1, fit: w.scrollWidth <= w.clientWidth + 2, fw: w.scrollWidth + '/' + w.clientWidth + ' cols ' + [...document.querySelectorAll('.dc-t thead th')].map((x) => Math.round(x.getBoundingClientRect().width)).join(','), sticky: getComputedStyle(document.querySelector('.dc-t thead th')).position, actVisible: (() => { const a = document.querySelector('.dc-t tbody tr td.po-act').getBoundingClientRect(), b = document.querySelector('.po-wrap').getBoundingClientRect(); return a.right <= b.right + 1 && a.left >= b.left; })(), oneLine: [...document.querySelectorAll('.dc-t thead th')].every((x) => x.getBoundingClientRect().height < 60), tw: getComputedStyle(document.querySelector('.dc-t')).minWidth + ' ' + getComputedStyle(document.querySelector('.dc-t')).tableLayout + ' ' + [...document.querySelectorAll('.dc-t tbody tr:first-child td')].map((x) => Math.round(x.scrollWidth)).join(','), al: [5, 6, 7, 8].map((i) => getComputedStyle(document.querySelectorAll('.dc-t thead th')[i]).textAlign).join(), pageFit: document.documentElement.scrollWidth <= window.innerWidth + 1 }; });
  check('Header: title with New Dispatch Entry, Export Excel dropdown and Refresh in one band', lay.sameRow && (await pg.locator('.page-head .actions > *').count()) === 3 && /New Dispatch Entry/.test(await txt(pg, '.page-head .actions')) && /Export Excel/.test(await txt(pg, '#dc-x')) && /Refresh/.test(await txt(pg, '#dc-refresh')));
  check('Five KPI cards in one row, each with an icon; three overview panels side by side', lay.cardRow && (await pg.locator('#dc-kpis .po-ic').count()) === 5 && lay.panels);
  check('Filter bar: Sales Order ID, Customer, Packing Entry ID, Readiness Status, Packed Date From/To, Apply, Clear on one baseline', lay.fl && (await pg.locator('#dc-f label').allTextContents()).map((x) => x.trim()).filter(Boolean).join('|') === 'Sales Order ID|Customer / Party|Packing Entry ID|Readiness Status|Packed Date From|Packed Date To' && (await pg.locator('#rf-apply, #rf-clear').count()) === 2);
  check('Register scrolls sideways inside its own panel (never the page); headings single-line; sticky header; numbers right-aligned; Actions pinned and fully visible', lay.pageFit && lay.actVisible && lay.oneLine && lay.sticky === 'sticky' && lay.al === 'right,right,right,right', JSON.stringify(lay));
  check('Twelve register columns in the briefed order', (await pg.locator('.dc-t thead th').count()) === 12 && (await pg.locator('.dc-t thead th').allTextContents()).slice(1).map((x) => x.replace(/[▾▴]/g, '').trim()).join('|') === 'Sales Order ID|Order Date|Customer / Party|Model(s)|Packed Pieces|Packed Outboxes|Available Outboxes|Available Outbox CBM|Readiness Status|Dispatch Progress|Actions');
  await shot(pg, '01-desktop'); await pg.locator('.po-reg-p').screenshot({ path: path.join(SHOTS, '01b-register.png') });
  // ---- numbers reconcile ----
  // Alpha: E1 120 pcs = 10 boxes (4 dispatched, Ready) + E2 36 pcs = 3 boxes (Packed, awaiting release). Beta held. Gamma fully dispatched (history). Stock row ready.
  const k = await kv(pg);
  check('KPIs: ready orders (stock row), ready outboxes, ready CBM, partial orders, on-hold orders match the backend and the entry-level readiness', k[0] === String(D.kpi.ready_orders) && k[1] === String(D.kpi.ready_outboxes) && D.kpi.ready_outboxes === L.kpi.ready_outboxes && k[2] === D.kpi.ready_outbox_cbm.toFixed(2) && k[3] === String(D.kpi.partial_orders) && k[4] === String(D.kpi.hold_orders) && D.kpi.ready_orders === 1 && D.kpi.partial_orders === 1 && D.kpi.hold_orders === 1, k.join());
  const ra = await rowOf(pg, OA), rb = await rowOf(pg, OB), rs = await rowOf(pg, 'Stock');
  const ca2 = (await pg.locator('#pd-reg tr.po-r', { hasText: OA }).first().locator('td').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('Alpha: 156 pcs packed, 13 outboxes, only the approved 6 left available (1.00 CBM), Partially Dispatched, 4 of 13 outboxes dispatched (30.77%)', ca2[5] === '156' && ca2[6] === '13' && ca2[7] === '6' && ca2[8] === '1.00' && /Partially Dispatched/.test(ca2[9]) && /30\.77%/.test(ca2[10]) && /4 of 13/.test(ca2[10]), ca2.join(' | '));
  check('Awaiting-release outboxes are not counted as available (E2 stays Packed until approved)', D.rows.find((r) => r.order_id === OA).awaiting_outboxes === 3 && D.rows.find((r) => r.order_id === OA).available_outboxes === 6);
  check('Beta is On Hold with its reason and nothing available; Gamma (fully dispatched) is not in the active queue', /On Hold/.test(rb) && /Quality check pending/.test(rb) && !/Gamma/.test(await txt(pg, '#pd-reg')) && /Stock/.test(rs) && /Ready for Dispatch/.test(rs));
  check('Overview panels: donut total equals the active orders; legend counts are the exclusive statuses', (await txt(pg, '.dc-dn')) === '3' && /Ready for Dispatch\s*1/.test(await txt(pg, '.dc-leg')) && /Partially Dispatched\s*1/.test(await txt(pg, '.dc-leg')) && /On Hold\s*1/.test(await txt(pg, '.dc-leg')) && /1 fully dispatched order/.test(await txt(pg, '.dc-note')));
  check('Dispatchable stock panel shows pads, outboxes, CBM (approved only) and separates awaiting release and on hold', /Packed pads/.test(await txt(pg, '.dc-ds')) && /Awaiting release: 3 outboxes/.test(await txt(pg, '.dc-p:nth-child(2)')) && /On hold: 2 outboxes/.test(await txt(pg, '.dc-p:nth-child(2)')));
  check('Quick insights are computed messages (no placeholder text)', (await pg.locator('.dc-ins li').count()) >= 3 && /can be dispatched now/.test(await txt(pg, '.dc-ins')) && /waiting to be marked Ready/.test(await txt(pg, '.dc-ins')));
  // ---- expansion ----
  await pg.evaluate(() => { const w = document.querySelector('.po-wrap'); window.__sw0 = w.scrollWidth; }); await pg.click('[data-tg="' + OA + '"]'); await pg.waitForSelector('.po-x .dc-ct'); await pg.waitForTimeout(200);
  const heads = (await pg.locator('.dc-ct thead').first().locator('th').allTextContents()).map((x) => x.trim());
  check('Expanded panel: its own header, one block per packing entry, all sixteen briefed columns', heads.length === 16 && heads[1] === 'Packing Entry ID' && heads[13] === 'Remaining Dispatchable' && (await pg.locator('.dc-eh').count()) === 2 && /Carton and Outbox Details/.test(await txt(pg, '.po-dh')));
  const x1c = (await pg.locator('.dc-ct tbody tr', { hasText: E1 }).first().locator('td').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()), x1 = x1c.join(' | ');
  check('Entry E1 row: model, Back, size, 120 pcs, 12 pads per outbox, 10 outboxes, 4 dispatched, 6 remaining', x1c[3] === 'CT-500' && x1c[4] === 'Back' && x1c[5] === '750 × 500 × 100' && x1c[7] === '120' && x1c[8] === '12' && x1c[9] === '10' && /^4 ?48 pcs$/.test(x1c[12]) && /^6 ?72 pcs$/.test(x1c[13]), x1);
  const x2 = ((await pg.locator('.dc-ct tbody tr', { hasText: E2 }).first().textContent()) || '').replace(/\s+/g, ' ');
  check('Unapproved entry E2 shows 0 remaining dispatchable and its Packed status', /Packed/.test(x2) && !/Ready for Dispatch/.test(x2) && /0 pcs0/.test(x2), x2);
  check('Expanding an order does not widen the register or the page (the carton table scrolls inside its own panel)', await pg.evaluate(() => { const w = document.querySelector('.po-wrap'); return w.scrollWidth === window.__sw0 && document.documentElement.scrollWidth <= window.innerWidth + 1; }));
  await shot(pg, '02-expanded');
  // ---- filters work together and survive expansion ----
  await pg.fill('#rf-p', 'alpha'); await pg.waitForTimeout(500); check('Customer filter narrows to Alpha; the expansion is kept', (await pg.locator('#pd-reg tr.po-r').count()) === 1 && (await pg.locator('.po-x').count()) === 1);
  await pg.fill('#rf-e', E2); await pg.waitForTimeout(500); check('Packing Entry ID filter finds the order that holds that entry', (await pg.locator('#pd-reg tr.po-r').count()) === 1);
  await pg.fill('#rf-e', 'PAK-NOPE'); await pg.waitForTimeout(500); check('No match: explains and offers Clear Filters', /No matching records found/.test(await txt(pg, '#pd-reg')) && (await pg.locator('#po-e-clear').count()) === 1);
  await pg.click('#po-e-clear'); await pg.waitForTimeout(500); check('Clear Filters restores the register', (await pg.locator('#pd-reg tr.po-r').count()) === 3);
  await pg.selectOption('#rf-s', 'On Hold'); await pg.waitForTimeout(500); check('Status filter: On Hold shows Beta only while the cards keep the whole picture', (await pg.locator('#pd-reg tr.po-r').count()) === 1 && (await kv(pg))[0] === '1');
  await pg.selectOption('#rf-s', ''); await pg.fill('#rf-a', day(1)); await pg.dispatchEvent('#rf-a', 'change'); await pg.waitForTimeout(500); check('Packed Date From in the future finds nothing', /No matching records found/.test(await txt(pg, '#pd-reg')));
  await pg.click('#rf-clear'); await pg.waitForTimeout(500);
  // filters kept when leaving and returning
  await pg.fill('#rf-p', 'beta'); await pg.waitForTimeout(500); await pg.goto(s.url + '/exec#pack/dashboard'); await pg.waitForTimeout(800); await go(pg, 'pack/ready');
  check('Filters are kept when you leave the screen and come back', (await pg.inputValue('#rf-p')) === 'beta' && (await pg.locator('#pd-reg tr.po-r').count()) === 1); await pg.click('#rf-clear'); await pg.waitForTimeout(500);
  // ---- history ----
  await pg.click('#dc-vh'); await pg.waitForTimeout(600);
  check('Dispatch History lists the fully dispatched Gamma order at 100.00% with nothing available', (await pg.locator('#pd-reg tr.po-r').count()) === 1 && /Gamma/.test(await txt(pg, '#pd-reg')) && /100\.00%/.test(await txt(pg, '#pd-reg')) && /Fully Dispatched/.test(await txt(pg, '#pd-reg')));
  await pg.click('#dc-va'); await pg.waitForTimeout(500);
  // ---- actions ----
  const rowA = pg.locator('#pd-reg tr.po-r', { hasText: OA }).first();
  check('Actions: View Packing Details, View Sales Order, View Dispatch History, Proceed to Dispatch', (await rowA.locator('.po-act .po-ib').count()) === 4 && (await rowA.locator('.po-act [href="#order/' + OA + '"]').count()) === 1 && /#dispatch\/new\/packed\/VGS-SO/.test(await rowA.locator('.dc-go').getAttribute('href')));
  check('No Proceed to Dispatch on the held order', (await pg.locator('#pd-reg tr.po-r', { hasText: OB }).first().locator('.dc-go').count()) === 0);
  await rowA.locator('[data-pd]').click(); await pg.waitForSelector('.drawer, [role=dialog]'); await pg.waitForTimeout(400); check('View Packing Details opens the order packing drawer', /VGS-SO/.test(await txt(pg, '.drawer, [role=dialog]'))); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  await rowA.locator('[data-dh]').click(); await pg.waitForSelector('#dg-reg'); await pg.waitForTimeout(500); check('View Dispatch History opens the Dispatch Register filtered to this order', (await pg.inputValue('#rg-o')) === OA);
  await go(pg, 'pack/ready');
  await pg.locator('#pd-reg tr.po-r', { hasText: OA }).first().locator('.dc-go').click(); await pg.waitForSelector('#page'); await pg.waitForTimeout(900);
  check('Proceed to Dispatch opens the existing New Dispatch Entry form with the order preselected', /New Dispatch Entry/.test(await txt(pg, 'h1')) && /Packed Orders/.test(await txt(pg, '#page')) && (await txt(pg, '#page')).indexOf(OA) >= 0, await txt(pg, 'h1'));
  check('Opening and leaving the dispatch form changed no packing or dispatch data (no stock movement)', snap() === before);
  await go(pg, 'pack/ready'); check('Revisiting does not create dispatch records', t.sheet('Packing_Dispatch_Lines').grid.length - 1 === 2);
  // ---- Excel ----
  await pg.click('#dc-x'); await pg.waitForTimeout(150); check('Export Excel opens a small menu (Excel, CSV)', (await pg.locator('#dc-xm .dc-mi').count()) === 2);
  await pg.fill('#rf-p', 'alpha'); await pg.waitForTimeout(600);
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#dc-xls')]); const xf = path.join(SHOTS, 'readiness.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); out = {'sheets': wb.sheetnames}
for n in wb.sheetnames: out[n] = [[c.value for c in r] for r in wb[n].iter_rows()]
print(json.dumps(out, default=str))`, xf], { encoding: 'utf8' }); let X = {}; try { X = JSON.parse(py.stdout); } catch (e) { /* reported below */ }
  const ol = X['Order Level'] || [], cl = X['Carton Level'] || [], sm = X.Summary || [];
  check('Excel: Summary (with export date and filters), Order Level and Carton Level; filtered to Alpha only; numbers are numbers', X.sheets && X.sheets.join('|') === 'Summary|Order Level|Carton Level' && sm.some((r) => r[0] === 'Export date' && /^\d{4}-\d{2}-\d{2}$/.test(r[1])) && sm.some((r) => r[0] === 'Filters' && /alpha/.test(r[1])) && ol.length === 2 && ol[1][0] === OA && ol[1][5] === 156 && ol[1][8] === 6 && typeof ol[1][9] === 'number' && cl.length === 3 && typeof cl[1][9] === 'number' && typeof cl[1][15] === 'number', JSON.stringify(ol[1]));
  // ---- empty state ----
  const pg2 = await open(); const emptyS = await start(8199); // fresh world with no packing
  { const et = emptyS.t, cl2 = (email) => { const c = et.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); }; cl2('admin@vgs.test');
    const cx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, et.adminTok); const pe = await cx.newPage();
    await pe.goto(emptyS.url + '/exec#pack/ready'); await pe.waitForSelector('#pd-reg .empty'); check('Empty state: "No packed goods are currently available for dispatch." with a link to Daily Packing Entry; KPIs are zero, not invented', /No packed goods are currently available for dispatch\./.test(await txt(pe, '#pd-reg')) && (await pe.locator('#pd-reg a[href="#pack/entry"]').count()) === 1 && (await kv(pe)).join() === '0,0,0.00,0,0'); emptyS.close && emptyS.close(); }
  // ---- phone ----
  const pm = await open(390); await go(pm, 'pack/ready'); check('Phone: no sideways page scroll and the register stays usable', await pm.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); await shot(pm, '03-phone');
  check('No browser errors', errs.length === 0, errs.join(' | ').slice(0, 300));
  await browser.close(); s.close && s.close(); console.log('\n' + results.length + ' checks, ' + results.filter((r) => !r).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
