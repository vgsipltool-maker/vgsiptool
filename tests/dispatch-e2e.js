/* Browser walk-through of the Dispatch Department (the 12 workflows of the specification) against the real backend files and an in-memory Google mock.
   node tests/dispatch-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-dispatch'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const TODAY = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const diffTabs = (t, tabs, before) => { const b = JSON.parse(before); return tabs.filter((n, i) => JSON.stringify(t.env.ss.getSheetByName(n).grid) !== JSON.stringify(b[i])); };
const n3 = (n) => Number(n).toFixed(3);

(async () => {
  const s = await start(8135), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); ['store@vgs.test', 'view@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]);
  const O2 = mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)]);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores).entry_id;
  cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40)]);
  const cS = cut({ purpose: 'Stock', flute: 'E' }, [Z('Back', 750, 500, 100, 24)]);
  const OB = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12, config_id: '' }, BOX = (800 * 520 * 400) / 1e9, PAD = (750 * 500 * 100) / 1e9;
  const mkp = (st, sid, ci, pcs) => { const src = t.ok('pack.source', { type: st, id: sid }, stores), l = src.lines[ci];
    const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: st, source_id: sid, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.entry_id; };
  const A = mkp('Sales Order', O1, 0, 30), Bp = mkp('Sales Order', O1, 1, 15), S = mkp('Daily Production', cS, 0, 24);
  let before = snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details']);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } window.__prints = []; window.print = () => window.__prints.push(document.querySelector('#printroot').innerHTML); }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kv = async (pg, sel) => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const rows = async (pg, sel) => (await pg.locator(sel + ' tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | '))));
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || '.kcard'); await pg.waitForTimeout(400); };
  const pg = await open(stores);

  // ---------------------------------------------------------------- menu ----
  await pg.goto(s.url + '/exec'); await pg.waitForSelector('.dash-cards, .rmd-kpis');
  const items = (await pg.locator('#ng-disp .nav-sub > *').allTextContents()).map((x) => x.trim());
  check('Dispatch Department menu: exactly the five asked subtabs, all live', JSON.stringify(items) === JSON.stringify(['Dispatch Dashboard', 'New Dispatch Entry', 'Order-Wise Dispatch Status', 'Dispatch Register', 'Dispatch Reports']) && (await pg.locator('#ng-disp .nav-sub a').count()) === 5, items.join(' | '));

  // ---------------------------------------------------------------- #1 packed order appears on the dashboard ----
  await go(pg, 'dispatch/dashboard', '#dd-kpis .kcard'); await pg.waitForSelector('#dd-fg');
  check('Before Ready: packed order is NOT on the dashboard (packing must be approved first) and a notice says why', (await rows(pg, '#dd-packed')).length === 0 && /not yet marked Ready/.test(await txt(pg, '#dd-awaiting')));
  [A, Bp, S].forEach((id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, stores));
  before = snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details']);   // readiness is Packing's own action; Dispatch must leave all of this untouched
  await go(pg, 'dispatch/dashboard', '#dd-kpis .kcard'); await pg.waitForSelector('#dd-packed table');
  const labels = (await pg.locator('#dd-kpis .dl').allTextContents()).map((x) => x.trim());
  check('#1 Six KPI cards in the asked order (dispatched qty / CBM moved to the summary strip)', JSON.stringify(labels) === JSON.stringify(['Open Sales Orders', 'Ready for Dispatch', 'Ready Outboxes', 'Finished Goods Stock', 'Pending Dispatch Quantity', 'Total Dispatch Entries']), labels.join('|'));
  const k0 = await kv(pg, '#dd-kpis');
  check('#1 KPI values come from the data: 2 open orders, 1 packed order ready, 7 outboxes, 164 FG pcs (69 packed + 95 to pack), 160 pending, nothing dispatched', JSON.stringify(k0) === JSON.stringify(['2', '1', '7', '164', '160', '0']) && /0 pcs dispatched/.test(await txt(pg, '#dd-sum')), k0.join());
  const pk = await rows(pg, '#dd-packed'), pkHead = (await pg.locator('#dd-packed thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('#1 Packed order is listed with every asked column and a Dispatch button', pk.length === 2 && ['Sales Order ID', 'Customer / Party', 'Delivery Party / Consignee', 'Destination City', 'Model', 'Packed Pieces Available', 'Available Outboxes', 'Outbox CBM', 'Readiness Status', 'Actions'].every((h) => pkHead.indexOf(h) >= 0) && /Ready for Dispatch/.test(pk[0]), pkHead.join('|'));
  // #2 correct party and consignee
  const rA = pk.filter((x) => x.indexOf(A) >= 0)[0];
  check('#2 Correct party and consignee (the order\'s own) are shown, with model, readiness and a View + Dispatch action', /Alpha Coolers/.test(rA) && (rA.match(/Alpha Coolers/g) || []).length >= 2 && /VGS-7200/.test(rA) && /Ready for Dispatch/.test(rA) && /View Dispatch$/.test(rA), rA);
  check('Pad size, available pieces and outboxes of the entry; CBM at two decimals', /Back 750 × 500 × 100/.test(rA) && /\| 30 \| 3 \| 0\.\d\d \|/.test(rA.replace(/,/g, '')), rA);
  await pg.click('#dd-tseg button[data-t="stock"]'); const party = await rows(pg, '#dd-parties'), stock = await rows(pg, '#dd-stock');
  check('Party-wise pending orders: both open orders, pending = ordered, packing status, stock availability', party.length === 2 && /Alpha Coolers/.test(party.join()) && /140 \| 0 \| 140/.test(party.join().replace(/,/g, '')) && /Partially Packed/.test(party.join()) && /24 pcs/.test(party.join()), party.join(' // '));
  check('Ready cartons without a Sales Order: unreserved stock, no GSM/location invented', stock.length === 1 && /Back 750 × 500 × 100/.test(stock[0]) && /\| 24/.test(stock[0].replace(/,/g, '')) && /none \(unreserved\)/.test(stock[0]), stock.join());
  await pg.fill('#df-q', 'Beta'); await pg.waitForTimeout(700); check('Search by party filters the party table', (await rows(pg, '#dd-parties')).length === 1 && /Beta Industries/.test((await rows(pg, '#dd-parties'))[0]));
  await pg.fill('#df-q', ''); await pg.waitForTimeout(700); await pg.selectOption('#df-s', 'Fully Dispatched'); await pg.waitForTimeout(500);
  check('Status filter works (no fully-dispatched order yet)', (await rows(pg, '#dd-parties')).length === 0 || /No Sales Order/.test(await txt(pg, '#dd-parties')));
  await pg.click('#df-clear'); await pg.waitForTimeout(600); await shot(pg, '01-dashboard');

  // ---------------------------------------------------------------- #3 Dispatch click auto-fills ----
  await pg.locator('#dd-packed a.btn', { hasText: 'Dispatch' }).first().click(); await pg.waitForSelector('#de-s3 tr[data-i]'); await pg.waitForTimeout(400);
  check('#3 Dispatch opens the entry page with the Sales Order selected', (await pg.inputValue('#de-o')) === O1 && /New Dispatch Entry/.test(await txt(pg, 'h1')) && (await pg.locator('.drawer').count()) === 0);
  const s2 = await txt(pg, '#de-s2');
  check('#3 Order, customer and delivery details filled automatically', s2.indexOf(O1) >= 0 && /Alpha Coolers/.test(s2) && /Customer PO Number/.test(s2) && /Delivery Party/.test(s2) && (await pg.inputValue('[data-f="delivery.consignee_name"]')) === 'Alpha Coolers' && (await pg.locator('[data-f="delivery.consignee_name"][readonly]').count()) === 1, s2.slice(0, 200));
  const lr = await rows(pg, '#de-s3'); check('#3 Packing details of the clicked entry are filled (30 Back pads pre-set, Side line left empty)', lr.length >= 1 && (await pg.inputValue('tr[data-i="0"] [data-p]')) === '30', lr.join(' // '));
  check('Source tabs: Packed Orders / Finished Goods Stock', JSON.stringify((await pg.locator('#de-tabs button').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Packed Orders', 'Finished Goods Stock']));

  // ---------------------------------------------------------------- #4 delivery override, #5 vehicle info, #6 CBM, #7 partial ----
  await pg.fill('tr[data-i="0"] [data-p]', '24'); await pg.waitForTimeout(200);
  const tr0 = await rows(pg, '#de-s3'); check('#6 Live CBM per row: 24 pads = 2 outboxes, Pad CBM and Outbox CBM separate', tr0[0].indexOf(Number(PAD * 24).toFixed(2)) >= 0 && tr0[0].indexOf(Number(BOX * 2).toFixed(2)) >= 0, tr0[0]);
  const tot = (await pg.locator('#de-ind .de-i b').allTextContents()).map((x) => x.trim().replace(/,/g, '')); check('#6 Totals recalculate live (summary indicators): pads, outboxes, pad CBM, outbox CBM, two decimals', JSON.stringify(tot) === JSON.stringify(['24', '2', Number(PAD * 24).toFixed(2), Number(BOX * 2).toFixed(2)]) && /0\.90|\d+\.\d\d CBM/.test(await txt(pg, '#de-s4')), tot.join());
  await pg.fill('tr[data-i="0"] [data-p]', '25'); await pg.waitForTimeout(150);
  check('Cartons cannot be split: 25 pads is refused live with the allowed counts', /Cartons cannot be split/.test(await txt(pg, 'tr[data-i="0"] [data-msg]')));
  await pg.fill('tr[data-i="0"] [data-p]', '24');
  await pg.fill('[data-f="transport.transporter"]', 'Shree Roadlines');
  check('Vehicle number is mandatory: Confirm Dispatch stays disabled and says what is missing', (await pg.locator('#de-save').isDisabled()) && (await pg.locator('#de-save-h').isDisabled()) && /vehicle number/.test(await txt(pg, '#de-fm')), await txt(pg, '#de-fm'));
  await pg.check('#de-ovd'); await pg.fill('[data-f="delivery.consignee_name"]', 'Gamma Traders'); await pg.fill('[data-f="delivery.delivery_city"]', 'Jaipur'); await pg.fill('[data-f="transport.vehicle_no"]', 'HR55AB1234'); await pg.waitForTimeout(200);
  check('#4 Delivery override needs a reason (Confirm stays disabled until given)', (await pg.locator('#de-save').isDisabled()) && /reason for the delivery override/.test(await txt(pg, '#de-fm')));
  await pg.fill('[data-f="delivery.reason"]', 'Customer asked to deliver to its Jaipur depot');
  await pg.fill('[data-f="transport.vehicle_no"]', 'HR55AB1234'); await pg.fill('[data-f="transport.driver_name"]', 'Ramesh'); await pg.fill('[data-f="transport.driver_mobile"]', '9876543210'); await pg.fill('[data-f="transport.lr_gr_no"]', 'LR-77'); await pg.fill('[data-f="transport.invoice_no"]', 'INV-1'); await pg.fill('[data-f="transport.challan_no"]', 'DC-1');
  await shot(pg, '02-entry');
  const rid0 = await pg.evaluate(() => 1); await pg.dblclick('#de-save'); await pg.waitForSelector('#dg-reg table, #dg-reg .empty', { timeout: 8000 }); await pg.waitForSelector('.drawer .kv', { timeout: 8000 }); await pg.waitForTimeout(400);
  const dsp = t.sheet('Dispatch_Entries').grid; const hdr = dsp[0]; const dRows = dsp.slice(1).map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]])));
  check('#11 Double-click on Confirm creates exactly one dispatch (and one ledger line set)', dRows.length === 1 && t.sheet('Packing_Dispatch_Lines').grid.length - 1 === 1, 'headers ' + dRows.length);
  const D1 = dRows[0].dispatch_id;
  check('Dispatch ID follows the ERP convention (DSP-YYYY-NNNN) and the register opens on it', /^DSP-\d{4}-\d{4}$/.test(D1) && (await txt(pg, '.drawer')).indexOf(D1) >= 0, D1);
  const drw = await txt(pg, '.drawer');
  check('#5 Vehicle and transport info are recorded and shown', /HR55AB1234/.test(drw) && /Shree Roadlines/.test(drw) && /Ramesh/.test(drw) && /9876543210/.test(drw) && /LR-77/.test(drw) && /INV-1/.test(drw) && /DC-1/.test(drw), drw.slice(0, 200));
  check('#6 Pad CBM and Outbox CBM stored correctly and kept separate', Math.abs(dRows[0].total_pad_cbm - PAD * 24) < 1e-9 && Math.abs(dRows[0].total_outbox_cbm - BOX * 2) < 1e-9 && dRows[0].total_pads == 24 && dRows[0].total_outboxes == 2 && drw.indexOf(Number(PAD * 24).toFixed(2)) >= 0 && drw.indexOf(Number(BOX * 2).toFixed(2)) >= 0);
  check('#4 Delivery override recorded with reason and the original kept', dRows[0].consignee_name === 'Gamma Traders' && dRows[0].delivery_override === 'Yes' && /Jaipur depot/.test(dRows[0].delivery_override_reason) && /Alpha Coolers/.test(dRows[0].original_delivery_json) && /overridden/.test(drw) && /Sales Order values/.test(drw));
  check('#4 Override changed nothing in Sales or Customers; packing records untouched', before === snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details']));
  await shot(pg, '03-dispatch-drawer'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300); if (await pg.locator('.drawer').count()) await pg.click('.drawer .x, .drawer [data-close]');

  // ---------------------------------------------------------------- #7 partial dispatch reduces availability + order balance ----
  await go(pg, 'dispatch/dashboard', '#dd-kpis .kcard'); await pg.waitForSelector('#dd-packed table');
  const k1 = await kv(pg, '#dd-kpis');
  const sm1 = await txt(pg, '#dd-sum'); check('#7 Partial dispatch: dispatched 24, pending 136, one entry, CBM shown (2 dp), outboxes 5, FG stock 140', /(^|\D)24 pcs dispatched/.test(sm1) && k1[4] === '136' && k1[5] === '1' && sm1.indexOf(Number(PAD * 24).toFixed(2) + ' pad CBM dispatched') >= 0 && k1[2] === '5' && k1[3] === '140', k1.join() + ' / ' + sm1);
  const pk1 = (await rows(pg, '#dd-packed')).filter((x) => x.indexOf(A) >= 0)[0];
  check('#7 Packed row now shows 6 available (1 outbox), Partially Dispatched', /\| 6 \| 1 \| 0\.\d\d \|/.test(pk1.replace(/,/g, '')) && /Partially Dispatched/.test(pk1), pk1);
  await go(pg, 'dispatch/orders', '#do-kpis .kcard'); await pg.waitForSelector('#do-reg table');
  const orow = (await rows(pg, '#do-reg')).filter((x) => x.indexOf(O1) >= 0)[0], ohead = (await pg.locator('#do-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Order-wise status columns as asked', ['Sales Order ID', 'Ordered By / Party', 'Deliver To / Consignee', 'Delivery City', 'Ordered Qty', 'Packed Qty', 'Dispatched Qty', 'Balance Pending', 'Dispatch Completion %', 'Current Status'].every((h) => ohead.indexOf(h) >= 0), ohead.join('|'));
  check('#7 Order balance reduced: 140 ordered, 45 packed, 24 dispatched, 116 balance, 17.1%, Partially Dispatched', /Alpha Coolers/.test(orow) && /140 \| 45 \| 24 \| 116/.test(orow.replace(/,/g, '')) && /17\.1%/.test(orow) && /Partially Dispatched/.test(orow), orow);
  await pg.locator('#do-reg button[data-so="' + O1 + '"]').click(); await pg.waitForSelector('.drawer .cut-sizes tbody tr'); await pg.waitForTimeout(300);
  const od = await txt(pg, '.drawer'); check('Dispatch history of the order lists the dispatch with vehicle', od.indexOf(D1) >= 0 && /HR55AB1234/.test(od) && /Dispatch history \(1\)/.test(od)); await shot(pg, '04-order-status');
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);

  // ---------------------------------------------------------------- #8 second dispatch calculates the remainder ----
  await go(pg, 'dispatch/new/packed/' + O1 + '/' + A, '#de-s3 tr[data-i]');
  const pre = await pg.inputValue('tr[data-i="0"] [data-p]'); check('#8 Second dispatch pre-fills only the remainder (6 pads = the partial carton)', pre === '6', pre);
  const rem = await rows(pg, '#de-s3'); check('#8 Row shows ordered, still needed, packed and available', /100/.test(rem[0]) && /\| 76 \|/.test(rem[0]) && /\| 6 \|/.test(rem[0]), rem[0]);
  await pg.fill('[data-f="transport.vehicle_no"]', 'HR55CD9999'); await pg.click('#de-save'); await pg.waitForSelector('.drawer .kv'); await pg.waitForTimeout(300);
  const D2 = t.sheet('Dispatch_Entries').grid[2][0]; check('#8 Second dispatch confirmed with its own ID and the default (non-overridden) consignee', D2 !== D1 && /Alpha Coolers/.test(await txt(pg, '.drawer')) && !/overridden/.test(await txt(pg, '.drawer')), D2);
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
  const left = t.ok('disp.dash', {}, t.adminTok).packed.filter((r) => r.packing_entry_id === A);
  check('Entry A fully dispatched: gone from the ready list (nothing available), not dispatchable again', left.length === 0, JSON.stringify(left.map((r) => r.available_pcs)));
  const over = t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: O1, dispatch_date: TODAY, transport: { vehicle_no: 'X1' }, lines: [{ packing_detail_id: t.ok('pack.get', { entry_id: A }, t.adminTok).details[0].packing_detail_id, full_cartons: 1, partial_cartons: 0 }] }, stores);
  check('Cannot exceed what is packed: a third dispatch of entry A is refused', !over.ok);

  // ---------------------------------------------------------------- #9 stock dispatch ----
  await go(pg, 'dispatch/dashboard', '#dd-kpis .kcard'); await pg.click('#dd-tseg button[data-t="stock"]'); await pg.waitForSelector('#dd-stock table');
  const stRow = (await rows(pg, '#dd-stock'))[0]; check('#9 Unreserved FG stock (24) still listed; entries linked to an order are not offered as stock', /\| 24/.test(stRow.replace(/,/g, '')) && (await rows(pg, '#dd-stock')).length === 1, stRow);
  await pg.locator('#dd-stock a.btn', { hasText: 'Dispatch' }).first().click(); await pg.waitForSelector('#de-o'); await pg.waitForTimeout(300);
  check('Stock source is selected', /Finished Goods Stock/.test(await txt(pg, '#de-tabs .on')));
  const oo = await pg.locator('#de-o option').allTextContents(); check('Stock can only go to an open order that needs the same size (Beta\'s 750x500x100 Back counts too)', oo.some((x) => x.indexOf(O1) >= 0) && oo.some((x) => x.indexOf(O2) >= 0), oo.join(' | '));
  await pg.selectOption('#de-o', O2); await pg.waitForSelector('#de-s3 tr[data-i]'); await pg.waitForTimeout(300);
  const need = await rows(pg, '#de-s3'); check('#9 Stock line limited to what the order still needs (20), 24 available', /\| 20 \|/.test(need[0]) && /\| 24 \|/.test(need[0]), need[0]);
  await pg.fill('tr[data-i="0"] [data-p]', '24'); await pg.fill('[data-f="transport.vehicle_no"]', 'DL1CA5555'); await pg.waitForTimeout(150);
  check('#9 Entering more than the order needs is flagged live', /needs only 20/.test(await txt(pg, 'tr[data-i="0"] [data-msg]')));
  await pg.waitForTimeout(300); check('#9 ...and Confirm stays disabled (nothing can be saved)', t.sheet('Dispatch_Entries').grid.length - 1 === 2 && (await pg.locator('#de-save').isDisabled()) && /exceeds what the order needs/.test(await txt(pg, '#de-fm')), await txt(pg, '#de-fm'));
  await pg.fill('tr[data-i="0"] [data-p]', '12'); await pg.click('#de-save'); await pg.waitForSelector('.drawer .kv'); await pg.waitForTimeout(300);
  const D3 = t.sheet('Dispatch_Entries').grid[3][0]; const sd = await txt(pg, '.drawer'); check('#9 Stock dispatch (12 pads) confirmed against Beta\'s order, source recorded', /Finished Goods Stock/.test(sd) && sd.indexOf(O2) >= 0 && /Beta Industries/.test(sd), D3);
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
  const stk = t.ok('disp.dash', {}, t.adminTok).stock; check('#9 Only the available unreserved FG was deducted: 12 left', stk.length === 1 && stk[0].available_pcs === 12, JSON.stringify(stk.map((x) => x.available_pcs)));

  // ---------------------------------------------------------------- #10 everything updated: dashboard, order status, register, reports ----
  await go(pg, 'dispatch/dashboard', '#dd-kpis .kcard'); const k2 = await kv(pg, '#dd-kpis');
  const sm2 = await txt(pg, '#dd-sum'); check('#10 Dashboard: 30+12=42 dispatched, 3 entries, 12 unreserved packed pcs left, FG stock 122', /(^|\D)42 pcs dispatched/.test(sm2) && k2[5] === '3' && k2[3] === '122' && /(^|\D)12 unreserved packed pcs/.test(sm2), k2.join() + ' / ' + sm2);
  await go(pg, 'dispatch/orders', '#do-kpis .kcard'); const r2 = (await rows(pg, '#do-reg')).filter((x) => x.indexOf(O2) >= 0)[0];
  check('#10 Order status: Beta order 12 of 20 dispatched from stock, 8 balance, Partially Dispatched', /20 \| 0 \| 12 \| 8/.test(r2.replace(/,/g, '')) && /Partially Dispatched/.test(r2), r2);
  await go(pg, 'dispatch/register', '#dg-reg'); await pg.waitForSelector('#dg-reg table');
  const rh0 = (await pg.locator('#dg-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Register shows the twelve primary columns by default; extra fields sit behind the Columns menu', JSON.stringify(rh0) === JSON.stringify(['Dispatch ID', 'Sales Order ID', 'Party / Customer', 'Consignee', 'Vehicle Number', 'Dispatch Date', 'Pads (pcs)', 'Outboxes', 'Pad CBM', 'Outbox CBM', 'Status', 'Action']), rh0.join('|'));
  await pg.click('#dg-cols .cc-b'); await pg.click('#dg-cols .cc-all'); await pg.waitForTimeout(200);
  const reg = await rows(pg, '#dg-reg'), rh = (await pg.locator('#dg-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('#10 Register: 3 dispatches, newest first, all asked columns', reg.length === 3 && ['Dispatch ID', 'Dispatch Date', 'Sales Order ID', 'Party / Customer', 'Brand Name', 'Consignee', 'Delivery City', 'Pad Specifications', 'Pads (pcs)', 'Outboxes', 'Pad CBM', 'Outbox CBM', 'Vehicle Number', 'Transporter', 'LR / GR Number', 'Invoice / Challan', 'Status'].every((h) => rh.indexOf(h) >= 0) && reg[0].indexOf(D3) >= 0, rh.join('|'));
  check('Register row: override flag, vehicle, transporter, LR, invoice/challan', (reg.filter((x) => x.indexOf(D1) >= 0)[0] || '').match(/override.*HR55AB1234.*Shree Roadlines.*LR-77.*INV-1 \/ DC-1/) !== null, reg.filter((x) => x.indexOf(D1) >= 0)[0]);
  await pg.fill('#rg-v', 'DL1CA'); await pg.waitForTimeout(600); check('Register filters: by vehicle', (await rows(pg, '#dg-reg')).length === 1);
  await pg.fill('#rg-v', ''); await pg.fill('#rg-c', 'Gamma'); await pg.waitForTimeout(600); check('Register filters: by consignee', (await rows(pg, '#dg-reg')).length === 1 && /Gamma/.test((await rows(pg, '#dg-reg'))[0]));
  await pg.fill('#rg-c', ''); await pg.fill('#rg-d', D2); await pg.waitForTimeout(600); check('Register filters: by Dispatch ID', (await rows(pg, '#dg-reg')).length === 1);
  await pg.click('#rg-clear'); await pg.waitForTimeout(600); await shot(pg, '05-register');
  await go(pg, 'dispatch/reports', '#dr-tabs'); await pg.waitForSelector('#dr-reg table'); await pg.waitForTimeout(300);
  const rk = await kv(pg, '#dr-body'), rl = (await pg.locator('#dr-body .dl').allTextContents()).map((x) => x.trim());
  check('#10 Report KPIs (Daily, today): 3 dispatches, 42 pads, outboxes 4, CBM, 2 orders, 3 vehicles', JSON.stringify(rl) === JSON.stringify(['Total Dispatches', 'Total Dispatched Pads', 'Total Outboxes', 'Total Pad CBM', 'Total Outbox CBM', 'Total Vehicles Used', 'Total Orders Dispatched']) && rk[0] === '3' && rk[1] === '42' && rk[2] === '4' && Math.abs(Number(rk[3]) - PAD * 42) < 0.006 && /^\d+\.\d\d$/.test(rk[3]) && Math.abs(Number(rk[4]) - BOX * 4) < 0.006 && /^\d+\.\d\d$/.test(rk[4]) && rk[5] === '3' && rk[6] === '2', rk.join() + ' | ' + rl.join(',') + ' | ' + Number(PAD * 42).toFixed(2));
  const periods = (await pg.locator('#dr-tabs button').allTextContents()).map((x) => x.trim()); check('Report periods: Daily, Weekly, Monthly, Custom, All Time', JSON.stringify(periods) === JSON.stringify(['Daily', 'Weekly', 'Monthly', 'Custom Date Range', 'All Time']));
  await pg.click('#dr-tabs [data-m="all"]'); await pg.waitForTimeout(700); check('All Time shows the same three dispatches', (await kv(pg, '#dr-body'))[0] === '3');
  await pg.fill('#dr-p', 'Beta'); await pg.waitForTimeout(700); const bk = await kv(pg, '#dr-body'); check('Report party filter: Beta only (1 dispatch, 12 pads)', bk[0] === '1' && bk[1] === '12', bk.join()); await pg.fill('#dr-p', ''); await pg.waitForTimeout(500);
  await pg.click('#dr-tabs [data-m="daily"]'); await pg.fill('#dr-d', day(-5)); await pg.dispatchEvent('#dr-d', 'change'); await pg.waitForTimeout(600); check('Daily for another date: nothing, empty message', (await kv(pg, '#dr-body'))[0] === '0' && /No dispatch was recorded/.test(await txt(pg, '#dr-body')));
  await pg.click('#dr-tabs [data-m="all"]'); await pg.waitForTimeout(700); await shot(pg, '06-report');
  const csvTxt = await pg.evaluate(() => { let out = ''; const old = navigator.clipboard; try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: (x) => { out = x; return Promise.resolve(); } }, configurable: true }); } catch (e) { /* none */ } return new Promise((r) => { const orig = document.createElement; const b = document.getElementById('dr-csv'); const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { fetch(this.href).then((x) => x.text()).then((x) => { HTMLAnchorElement.prototype.click = click; r(x); }); }; b.click(); setTimeout(() => r(out), 2500); }); });
  check('CSV: title, period, summary and the detailed rows', /DISPATCH REPORT/.test(csvTxt) && /Total Dispatched Pads,42/.test(csvTxt) && csvTxt.indexOf(D1) >= 0 && csvTxt.indexOf(D3) >= 0 && /Total Pad CBM,1\.58\b/.test(csvTxt), csvTxt.slice(0, 120));
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#dr-xlsx')]); const xf = path.join(SHOTS, 'dispatch-report.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
out = {'sheets': wb.sheetnames}
s = wb['Report Summary']; out['summary'] = [[c.value for c in r] for r in s.iter_rows()]
r = wb['Detailed Dispatch Report']; out['reg'] = [[c.value for c in row] for row in r.iter_rows()]
print(json.dumps(out, default=str))`, xf], { encoding: 'utf8' }); let X = {}; try { X = JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); }
  check('Excel opens (openpyxl) with Report Summary + Detailed Dispatch Report', JSON.stringify(X.sheets) === JSON.stringify(['Report Summary', 'Detailed Dispatch Report', 'Dispatch-wise Summary']), JSON.stringify(X.sheets));
  check('Excel totals and rows equal the screen', (X.summary || []).some((r) => r[0] === 'Total Dispatched Pads' && r[1] === 42) && (X.reg || []).length === 5 && X.reg[4][0] === 'Total' && JSON.stringify(X.reg).indexOf(D2) >= 0, JSON.stringify((X.summary || []).slice(-8)));
  await pg.click('#dr-print'); await pg.waitForTimeout(500); const pr = await pg.evaluate(() => window.__prints[0] || ''); check('Print layout carries the report and the dispatches', /Dispatch Report/.test(pr) && pr.indexOf(D1) >= 0);

  // ---------------------------------------------------------------- cancel keeps history and restores balances ----
  await go(pg, 'dispatch/register', '#dg-reg'); await pg.waitForSelector('#dg-reg table'); await pg.locator('#dg-reg a[data-dv="' + D3 + '"]').click(); await pg.waitForSelector('#dv-cancel'); await pg.click('#dv-cancel'); await pg.fill('[data-f="reason"]', 'Wrong consignee'); await pg.click('#pr-ok'); await pg.waitForTimeout(700);
  check('Cancelling keeps the record (marked Cancelled with reason) and restores stock', /Cancelled by/.test(await txt(pg, '.drawer')) && t.ok('disp.dash', {}, t.adminTok).stock[0].available_pcs === 24);
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);

  // ---------------------------------------------------------------- roles ----
  const pgV = await open(view); await go(pgV, 'dispatch/dashboard', '#dd-kpis .kcard'); await pgV.waitForSelector('#dd-packed');
  check('Viewer can read the dashboard but sees no Dispatch buttons / New entry', (await pgV.locator('#dd-packed a.btn').count()) === 0 && (await pgV.locator('a[href="#dispatch/new"].btn').count()) === 0);
  await pgV.goto(s.url + '/exec#dispatch/new'); await pgV.waitForTimeout(800); check('Viewer cannot open New Dispatch Entry', /cannot open/.test(await txt(pgV, '#page')));
  await pgV.close();

  // ---------------------------------------------------------------- #12 existing modules ----
  check('Audit chain is intact after all the actions', t.ok('audit.verify', {}, t.adminTok).ok === true);
  check('Sales orders, pads, customers and packing records never changed (except through Dispatch\'s own ledger lines)', before === snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details']));
  const REG = { 'pack/dashboard': 'Packing Dashboard', 'pack/orders': 'Order-Wise Packing Status', 'pack/ready': 'Dispatch Readiness', 'pack/report': 'Packing Report' };
  for (const h of Object.keys(REG)) { await go(pg, h, 'h1'); check('#12 Regression: ' + REG[h] + ' still loads', new RegExp(REG[h]).test(await txt(pg, 'h1'))); }
  await go(pg, 'pack/entry', '#pe-s1'); check('#12 Regression: Daily Packing Entry still loads', /Daily Packing Entry/.test(await txt(pg, 'h1')));
  const pgS = await open(t.adminTok); await pgS.goto(s.url + '/exec#sales/orders'); await pgS.waitForSelector('h1'); await pgS.waitForTimeout(700); check('#12 Regression: Sales orders page loads with its orders', (await txt(pgS, '#page')).indexOf(O1) >= 0);
  await pgS.goto(s.url + '/exec#cutting/dashboard'); await pgS.waitForTimeout(900); check('#12 Regression: Cutting module still loads', (await pgS.locator('h1').count()) > 0 && !/cannot open/.test(await txt(pgS, '#page'))); await pgS.close();
  const pgM = await open(stores, 390); await go(pgM, 'dispatch/register', '#dg-reg'); await pgM.waitForTimeout(400);
  check('Register is usable at phone width (no page-level horizontal scroll)', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)); await shot(pgM, '07-register-phone');
  await go(pgM, 'dispatch/new', '#de-s1'); check('New Dispatch Entry at phone width: no page-level horizontal scroll', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
