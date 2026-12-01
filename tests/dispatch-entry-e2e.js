/* Browser checks for the redesigned New Dispatch Entry: compact layout, indicators, disabled-until-valid Confirm, local draft (no stock impact), unsaved-changes guard, source retention, exactly-once stock deduction.
   node tests/dispatch-entry-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-dispatch-entry'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const TODAY = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const diffTabs = (t, tabs, before) => { const b = JSON.parse(before); return tabs.filter((n, i) => JSON.stringify(t.env.ss.getSheetByName(n).grid) !== JSON.stringify(b[i])); };
const n3 = (n) => Number(n).toFixed(3);

(async () => {
  const s = await start(8147), t = s.t;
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

  const wait = (p, ms) => p.waitForTimeout(ms), snapAll = () => snap(t, ['Dispatch_Entries', 'Packing_Dispatch_Lines', 'FG_Stock_Movements', 'FG_Adjustments', 'Sales_Orders', 'Packing_Entries']);
  [A, Bp, S].forEach((id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, stores));
  const pg = await open(stores);
  await go(pg, 'dispatch/dashboard', '#dd-kpis .kcard'); await wait(pg, 500);
  check('Opening the Dispatch Dashboard does not open New Dispatch Entry', /dispatch\/dashboard/.test(pg.url()) && (await pg.locator('#de-s1').count()) === 0);
  await go(pg, 'dispatch/new', '#de-s1'); await wait(pg, 400);
  check('Empty form is compact: header with Back to Dashboard / Save Draft / Confirm Dispatch, Confirm disabled', (await pg.locator('#de-back').count()) === 1 && (await pg.locator('#de-draft-h').count()) === 1 && (await pg.locator('#de-save-h').isDisabled()) && (await pg.locator('#de-save').isDisabled()));
  check('Four indicators (pads, outboxes, pad CBM, outbox CBM), all zero, not editable', JSON.stringify((await pg.locator('#de-ind .de-i span').allTextContents())) === JSON.stringify(['Total Dispatch Pads', 'Total Outboxes', 'Total Pad CBM', 'Total Outbox CBM']) && (await pg.locator('#de-ind input').count()) === 0 && (await pg.locator('#de-ind .de-i b').allTextContents()).join() === '0,0,0.00,0.00');
  check('Empty state is concise: no large empty panels, the product table shows one hint row; availability message present', /Select a Sales Order above/.test(await txt(pg, '#de-s3')) && /order/.test(await txt(pg, '#de-av')) && (await pg.locator('#de-s3 tbody tr').count()) === 1 && (await txt(pg, '#de-s2')).length < 200);
  check('Source and Customer details sit side by side; product table uses the full width; vehicle and quantity side by side', await pg.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), a = r('#de-s1'), b = r('#de-s2'), c = r('#de-s3'), d = r('#de-s4'), e = r('#de-s5'); return Math.abs(a.top - b.top) < 4 && b.left > a.left + a.width - 4 && c.width > a.width + b.width - 4 && Math.abs(d.top - e.top) < 4 && c.top > a.top; }));
  const ofocus = await pg.locator('#de-o option').allTextContents(); check('Only eligible sources are offered (the order with Ready packing)', ofocus.length === 2 && ofocus[1].indexOf(O1) >= 0 && ofocus[1].indexOf('pads ready') > 0, ofocus.join('|'));
  await pg.selectOption('#de-o', O1); await pg.waitForSelector('#de-s3 tr[data-i]'); await wait(pg, 300);
  const av = await txt(pg, '#de-av'); check('Selecting a source loads its details and a concise availability message', /eligible pads in \d+ outbox/.test(av) && /Alpha Coolers/.test(await txt(pg, '#de-s2')) && /03 Nov|Nov 2026|\d{4}/.test(await txt(pg, '#de-s2')) && /VGS-7200/.test(await txt(pg, '#de-s2')) && /140 pcs/.test(await txt(pg, '#de-s2')), av);
  const th = (await pg.locator('#de-s3 thead th').allTextContents()).map((x) => x.trim());
  check('Product table keeps every asked column plus the existing ones', ['Model', 'Pad Type', 'Pad Dimensions (mm)', 'Flute', 'Eligible Packed Qty', 'Dispatch Qty (pads)', 'Pads / Outbox', 'Outbox Qty', 'Outbox Dimensions (mm)', 'Pad CBM', 'Outbox CBM', 'Actions', 'Resin', 'Packing ID', 'Ordered', 'Order Still Needs'].every((h) => th.indexOf(h) >= 0), th.join('|'));
  const before0 = snapAll();
  // every packed line pre-filled; clear all, then enter by hand
  for (const b of await pg.locator('#de-s3 [data-clr]').all()) await b.click(); await wait(pg, 150);
  check('Clear empties a line; with nothing to dispatch Confirm stays disabled and the footer says why', (await pg.locator('#de-save').isDisabled()) && /enter pads to dispatch/.test(await txt(pg, '#de-fm')));
  await pg.fill('tr[data-i="0"] [data-p]', '31'); await wait(pg, 150);
  check('Cartons cannot be split / quantity above eligible is flagged beside the row and blocks Confirm', /Cartons cannot be split/.test(await txt(pg, 'tr[data-i="0"] [data-msg]')) && (await pg.locator('#de-save').isDisabled()));
  await pg.fill('tr[data-i="0"] [data-p]', '24'); await wait(pg, 150);
  const ind = (await pg.locator('#de-ind .de-i b').allTextContents()).map((x) => x.trim()), foot = await txt(pg, '#de-s3 tfoot');
  check('Indicators, the summary card and the table total row agree (24 pads, 2 outboxes, CBM to two decimals)', ind[0] === '24' && ind[1] === '2' && ind[2] === Number(PAD * 24).toFixed(2) && ind[3] === Number(BOX * 2).toFixed(2) && foot.indexOf('24') >= 0 && foot.indexOf(ind[2]) >= 0 && /after this dispatch\s*116 pcs/.test(await txt(pg, '#de-s4')), ind.join());
  check('Confirm still disabled: vehicle number missing (field-level reason shown)', (await pg.locator('#de-save').isDisabled()) && /vehicle number/.test(await txt(pg, '#de-fm')));
  const bar = await pg.evaluate(() => { const f = document.querySelector('#de-foot').getBoundingClientRect(); return { bottom: f.bottom, vh: window.innerHeight }; });
  await pg.evaluate(() => window.scrollTo(0, 0)); await wait(pg, 150); const b2 = await pg.evaluate(() => document.querySelector('#de-foot').getBoundingClientRect().bottom <= window.innerHeight + 1);
  check('Sticky action footer stays visible without scrolling', b2 && bar.bottom <= bar.vh + 1);
  // ---- Save Draft: no stock, no records ----
  await pg.fill('[data-f="transport.vehicle_no"]', 'HR55AB1234'); await pg.fill('[data-f="transport.transporter"]', 'Shree Roadlines'); await wait(pg, 150);
  check('With vehicle entered, Confirm Dispatch becomes enabled (header and footer)', !(await pg.locator('#de-save').isDisabled()) && !(await pg.locator('#de-save-h').isDisabled()) && /Ready/.test(await txt(pg, '#de-fm')));
  await pg.click('#de-draft'); await wait(pg, 300);
  check('Save Draft says it is stored on this device and writes no dispatch, ledger line, stock movement or order change', /Draft saved on this device/.test(await txt(pg, '.toast, #toasts, body')) && snapAll() === before0 && /Draft on this device/.test(await txt(pg, '#de-dr')));
  // ---- unsaved-change guard ----
  await pg.fill('[data-f="transport.driver_name"]', 'Ramesh'); await wait(pg, 150);
  await pg.click('#de-back'); await wait(pg, 500);
  check('Leaving with unsaved changes asks first and stays on the form when declined', /Leave without saving/.test(await txt(pg, '.dialog, .modal, body')) && /dispatch\/new/.test(pg.url()));
  await pg.locator('.dialog button, .modal button').filter({ hasText: /Cancel|Stay|Keep/ }).first().click().catch(() => pg.keyboard.press('Escape')); await wait(pg, 400);
  check('Still on the form with the typed values intact', /dispatch\/new/.test(pg.url()) && (await pg.inputValue('[data-f="transport.driver_name"]')) === 'Ramesh');
  await pg.click('#de-draft'); await wait(pg, 300);
  await pg.click('#de-back'); await wait(pg, 600);
  check('After Save Draft there is nothing unsaved, so leaving is immediate', /dispatch\/dashboard/.test(pg.url()));
  // ---- retention + resume ----
  await pg.goto(s.url + '/exec#dispatch/new'); await pg.waitForSelector('#de-s1'); await wait(pg, 600);
  check('Reopening New Dispatch Entry offers the device draft', /Draft on this device/.test(await txt(pg, '#de-dr')) && (await pg.locator('#de-dres').count()) === 1);
  await pg.click('#de-dres'); await pg.waitForSelector('tr[data-i]'); await wait(pg, 500);
  check('Resume restores source, quantities and transport details', (await pg.inputValue('#de-o')) === O1 && (await pg.inputValue('tr[data-i="0"] [data-p]')) === '24' && (await pg.inputValue('[data-f="transport.vehicle_no"]')) === 'HR55AB1234' && (await pg.inputValue('[data-f="transport.driver_name"]')) === 'Ramesh');
  // ---- confirm: exactly once ----
  await pg.fill('[data-f="transport.invoice_no"]', 'INV-9'); await wait(pg, 100);
  const stockBefore = t.ok('disp.dash', {}, t.adminTok).kpi.fg_pcs, nBefore = t.sheet('Dispatch_Entries').grid.length - 1;
  await pg.dblclick('#de-save'); await pg.waitForSelector('#dg-reg table, #dg-reg .empty', { timeout: 8000 }); await wait(pg, 600);
  check('Confirm creates exactly one dispatch even on a double click, and stock falls once (24 pads)', t.sheet('Dispatch_Entries').grid.length - 1 === nBefore + 1 && t.ok('disp.dash', {}, t.adminTok).kpi.fg_pcs === stockBefore - 24 && t.sheet('Packing_Dispatch_Lines').grid.length - 1 === 1);
  check('The device draft for that order is cleared after confirming', await pg.evaluate(() => !Object.keys(localStorage).some((k) => /vgs\.dispatch\.draft/.test(k))));
  // ---- other source type, override rules, over-dispatch ----
  await go(pg, 'dispatch/new/stock', '#de-s1'); await wait(pg, 400);
  const o2 = await pg.locator('#de-o option').allTextContents(); await pg.selectOption('#de-o', O2); await pg.waitForSelector('tr[data-i]'); await wait(pg, 300);
  await pg.fill('tr[data-i="0"] [data-p]', '24'); await pg.fill('[data-f="transport.vehicle_no"]', 'DL1CA5555'); await wait(pg, 200);
  check('Stock source: more than the order needs is flagged and Confirm stays disabled', /needs only 20/.test(await txt(pg, 'tr[data-i="0"] [data-msg]')) && (await pg.locator('#de-save').isDisabled()), o2.join('|'));
  await pg.fill('tr[data-i="0"] [data-p]', '12'); await pg.check('#de-ovp'); await wait(pg, 200);
  check('Carton override needs a reason before Confirm enables', (await pg.locator('#de-save').isDisabled()) && /reason for the carton override/.test(await txt(pg, '#de-fm')));
  await pg.fill('[data-f="packing_override.reason"]', 'Customer prefers bigger cartons'); await wait(pg, 150); check('...and enables once given', !(await pg.locator('#de-save').isDisabled()));
  await pg.uncheck('#de-ovp'); await wait(pg, 150);
  // ---- source retained across sections ----
  await pg.click('#de-back'); await wait(pg, 400); await pg.locator('button', { hasText: 'Leave and discard' }).click(); await pg.waitForSelector('#dd-kpis .kcard'); await wait(pg, 300);
  check('Discarding leaves for the dashboard, which does not open the entry form', /dispatch\/dashboard/.test(pg.url()) && (await pg.locator('#de-s1').count()) === 0);
  await pg.locator('a[href="#dispatch/new"]').first().click(); await pg.waitForSelector('#de-s1'); await wait(pg, 700);
  check('The selected source (Finished Goods Stock + order) is retained when coming back from another section; quantities are not', /Finished Goods Stock/.test(await txt(pg, '#de-tabs .on')) && (await pg.inputValue('#de-o')) === O2 && (await pg.inputValue('tr[data-i="0"] [data-p]')) === '');
  await shot(pg, '01-entry-stock');
  // ---- viewer cannot reach it ----
  const pgV = await open(view); await go(pgV, 'dispatch/new', '.page-head, .banner'); await wait(pgV, 400);
  check('A view-only user cannot use the entry form', /cannot open the Dispatch Department/.test(await txt(pgV, '#page')));
  // ---- layout at widths ----
  const pgL = await open(stores); await go(pgL, 'dispatch/new/packed/' + O1, '#de-s1'); await pgL.waitForSelector('tr[data-i]'); await wait(pgL, 400);
  for (const w of [1440, 1280, 1024, 800, 390]) { await pgL.setViewportSize({ width: w, height: 900 }); await wait(pgL, 300); const m = await pgL.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); check('No page-level horizontal scroll at ' + w + 'px', m.sw <= m.iw + 2, JSON.stringify(m)); if (w === 1440 || w === 390) await shot(pgL, '02-entry-' + w); }
  check('Backend refuses over-dispatch itself (not just the form)', t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: O1, dispatch_date: TODAY, transport: { vehicle_no: 'HR1', transport_mode: 'Road' }, lines: [{ packing_detail_id: t.ok('pack.get', { entry_id: A }, stores).details[0].packing_detail_id, full_cartons: 9, partial_cartons: 0 }] }, stores).ok === false);
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 300));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
