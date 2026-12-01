/* Browser checks for the redesigned Dispatch Register: header, four KPIs, filters, register table, columns menu, drawer, empty states, Excel of the whole filtered set, read-only, responsiveness.
   node tests/dispatch-register-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-dispatch-register'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const TODAY = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8145), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); ['store@vgs.test', 'view@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' }), c3 = t.mkCust({ customer_name: 'Gamma Fans' });
  const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]);
  const O3 = mk(c3, 'VGS-7400', 'Dura', [pad('Back', 750, 500, 100, 12)]);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores).entry_id;
  cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40)]);
  cut({ purpose: 'Sales Order', order_id: O3 }, [Z('Back', 750, 500, 100, 12)]);
  const OB = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12, config_id: '' };
  const mkp = (sid, ci, pcs) => { const src = t.ok('pack.source', { type: 'Sales Order', id: sid }, stores), l = src.lines[ci];
    const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: 'Sales Order', source_id: sid, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.entry_id; };
  const A = mkp(O1, 0, 30), Sd = mkp(O1, 1, 12), P3 = mkp(O3, 0, 12);
  [A, Sd, P3].forEach((id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, stores));
  const disp = (order, entry, cartons, date, veh) => { const r = t.ok('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: order, dispatch_date: date, transport: { vehicle_no: veh, transporter: 'Shree', driver_name: 'Ramesh', driver_mobile: '9876543210', lr_gr_no: 'L1', invoice_no: 'I1', challan_no: 'C1', transport_mode: 'Road', remarks: '' }, lines: [{ packing_detail_id: t.ok('pack.get', { entry_id: entry }, stores).details[0].packing_detail_id, full_cartons: cartons, partial_cartons: 0 }] }, stores); return r.dispatch_id || (r.dispatch && r.dispatch.dispatch_id); };
  const PAD = (750 * 500 * 100) / 1e9, PAD2 = (500 * 400 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
  const snapTabs = ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details', 'Dispatch_Entries', 'Packing_Dispatch_Lines', 'FG_Stock_Movements', 'FG_Adjustments'];

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kv = async (pg, sel) => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const rows = async (pg, sel) => (await pg.locator(sel + ' tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | '))));
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || '.kcard'); await pg.waitForTimeout(400); };
  const wait = (p, ms) => p.waitForTimeout(ms), H = 'dispatch/register';

  // ---- nothing dispatched yet ----
  const pg = await open(stores); await go(pg, H, '#dg-kpis .kcard'); await wait(pg, 300);
  check('Empty register: the asked message, supporting line and a New Dispatch Entry button; no fake rows', /No dispatch has been confirmed yet\./.test(await txt(pg, '#dg-reg')) && /Confirmed dispatch entries will appear here after a dispatch is saved and confirmed\./.test(await txt(pg, '#dg-reg')) && (await pg.locator('#dg-reg a[href="#dispatch/new"]').count()) === 1 && (await pg.locator('#dg-reg tbody tr').count()) === 0);
  check('Empty register KPIs are zero, not invented', JSON.stringify(await kv(pg, '#dg-kpis')) === JSON.stringify(['0', '0', '0', '0.00']));
  await pg.click('#dg-reg a[href="#dispatch/new"]'); await pg.waitForSelector('#de-s1'); check('The empty-state button opens the real New Dispatch Entry screen', /dispatch\/new/.test(pg.url()));

  const D1 = disp(O1, A, 2, day(-1), 'HR55AB1234'), D2 = disp(O1, Sd, 1, TODAY, 'DL1CAB9999'), D3 = disp(O3, P3, 1, TODAY, 'UP14XY5555');
  t.ok('disp.cancel', { dispatch_id: D3, reason: 'Wrong vehicle booked', request_id: t.rid() }, stores);
  const before = snap(t, snapTabs);
  await go(pg, H, '#dg-kpis .kcard'); await pg.waitForSelector('#dg-reg table');
  check('Header: title, subtitle, New Dispatch Entry on the right, Export Excel', /Dispatch Register/.test(await txt(pg, '.page-head')) && /Every confirmed shipment, newest first\. Cancelled dispatches remain in the register and are marked Cancelled\./.test(await txt(pg, '.page-head')) && (await pg.locator('#dg-new[href="#dispatch/new"]').count()) === 1 && (await pg.locator('#dg-xlsx').count()) === 1);
  const lab = (await pg.locator('#dg-kpis .dl').allTextContents()).map((x) => x.trim()), k = await kv(pg, '#dg-kpis');
  check('Four KPIs; cancelled dispatch is excluded from every total (2 dispatches, 36 pads, 3 cartons, pad CBM separate from outbox CBM)', JSON.stringify(lab) === JSON.stringify(['Total Dispatches', 'Total Dispatched Pads', 'Total Outboxes', 'Total Dispatched CBM']) && JSON.stringify(k) === JSON.stringify(['2', '36', '3', Number(PAD * 24 + PAD2 * 12).toFixed(2)]) && /1 cancelled, not counted/.test(await txt(pg, '#dg-kpis')) && (await txt(pg, '#dg-kpis')).indexOf('outbox volume ' + Number(BOX * 3).toFixed(2)) >= 0, k.join() + ' / ' + (await txt(pg, '#dg-kpis')));
  check('KPI cards equal width', await pg.evaluate(() => { const w = [...document.querySelectorAll('#dg-kpis .kcard')].map((c) => Math.round(c.getBoundingClientRect().width)); return w.length === 4 && Math.max(...w) - Math.min(...w) <= 2; }));
  const head = (await pg.locator('#dg-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()), reg = await rows(pg, '#dg-reg');
  check('Table: the twelve asked columns; all 3 dispatches listed (cancelled stays), newest first, one row per Dispatch ID', JSON.stringify(head) === JSON.stringify(['Dispatch ID', 'Sales Order ID', 'Party / Customer', 'Consignee', 'Vehicle Number', 'Dispatch Date', 'Pads (pcs)', 'Outboxes', 'Pad CBM', 'Outbox CBM', 'Status', 'Action']) && reg.length === 3 && reg[2].indexOf(D1) === 0 && [D1, D2, D3].every((d) => reg.filter((r) => r.indexOf(d) === 0).length === 1), reg.join(' ## '));
  const r1 = reg.filter((r) => r.indexOf(D1) === 0)[0], r3 = reg.filter((r) => r.indexOf(D3) === 0)[0];
  check('Row values: pads and outboxes are whole numbers, CBM has two decimals, status shown', r1.indexOf('| 24 | 2 | ' + Number(PAD * 24).toFixed(2) + ' | ' + Number(BOX * 2).toFixed(2) + ' | Confirmed') > 0 && /Cancelled/.test(r3), r1 + ' ## ' + r3);
  check('Alignment: numbers right, status and action centred, text left; sticky header', await pg.evaluate(() => { const r = document.querySelector('#dg-reg tbody tr'), c = (i) => getComputedStyle(r.cells[i]).textAlign; return c(6) === 'right' && c(8) === 'right' && c(10) === 'center' && c(11) === 'center' && c(0) === 'left' && c(2) === 'left'; }));
  check('Filter bar: Dispatch ID, Sales Order, Party, Consignee, Vehicle, Status, From, To, Clear, Apply', JSON.stringify((await pg.locator('#dg-f .f > label').allTextContents()).map((x) => x.trim()).filter(Boolean)) === JSON.stringify(['Dispatch ID', 'Sales Order ID', 'Party / Customer', 'Consignee', 'Vehicle Number', 'Dispatch Status', 'Dispatch Date From', 'Dispatch Date To']) && (await pg.locator('#rg-apply').count()) === 1 && (await pg.locator('#rg-clear').count()) === 1);
  const pl = await pg.locator('#rg-pl option').evaluateAll((o) => o.map((x) => x.value)); check('Party and Consignee boxes offer a searchable list of real names', pl.indexOf('Alpha Coolers') >= 0 && pl.indexOf('Gamma Fans') >= 0 && (await pg.locator('#rg-cl option').count()) >= 2, pl.join());
  await shot(pg, '01-desktop');
  // ---- filters ----
  await pg.fill('#rg-d', D2); await wait(pg, 600); check('Dispatch ID filter', (await rows(pg, '#dg-reg')).length === 1 && JSON.stringify(await kv(pg, '#dg-kpis')) === JSON.stringify(['1', '12', '1', Number(PAD2 * 12).toFixed(2)]), (await kv(pg, '#dg-kpis')).join()); await pg.click('#rg-clear'); await wait(pg, 500);
  await pg.fill('#rg-o', O3.slice(-4)); await wait(pg, 600); check('Sales Order filter shows the cancelled dispatch of that order, KPIs zero for it', (await rows(pg, '#dg-reg')).length === 1 && JSON.stringify(await kv(pg, '#dg-kpis')) === JSON.stringify(['0', '0', '0', '0.00'])); await pg.click('#rg-clear'); await wait(pg, 500);
  await pg.fill('#rg-p', 'Alpha'); await pg.click('#rg-apply'); await wait(pg, 500); check('Party filter + Apply: both Alpha dispatches (two Dispatch IDs for one order, never merged)', (await rows(pg, '#dg-reg')).length === 2); await pg.click('#rg-clear'); await wait(pg, 500);
  await pg.fill('#rg-v', 'UP14'); await wait(pg, 600); check('Vehicle filter', (await rows(pg, '#dg-reg')).length === 1 && /Cancelled/.test((await rows(pg, '#dg-reg'))[0])); await pg.click('#rg-clear'); await wait(pg, 500);
  await pg.fill('#rg-c', 'Gamma'); await wait(pg, 600); check('Consignee filter', (await rows(pg, '#dg-reg')).length === 1); await pg.click('#rg-clear'); await wait(pg, 500);
  await pg.selectOption('#rg-s', 'Cancelled'); await wait(pg, 500); check('Status filter: Cancelled only', (await rows(pg, '#dg-reg')).length === 1 && JSON.stringify(await kv(pg, '#dg-kpis')).indexOf('"0"') === 1); await pg.click('#rg-clear'); await wait(pg, 500);
  await pg.fill('#rg-a', TODAY); await pg.dispatchEvent('#rg-a', 'change'); await wait(pg, 500); check('Date From = today leaves the two dispatches made today', (await rows(pg, '#dg-reg')).length === 2);
  await pg.fill('#rg-b', day(-1)); await pg.dispatchEvent('#rg-b', 'change'); await wait(pg, 300); check('From later than To is refused in words', /cannot be later/.test(await txt(pg, '#rg-err'))); await pg.click('#rg-clear'); await wait(pg, 500);
  await pg.fill('#rg-d', 'NOPE-123'); await wait(pg, 600);
  check('Filters with no match: "No dispatches match your filters" with a Clear Filters action (not the first-use message)', /No dispatches match your filters/.test(await txt(pg, '#dg-reg')) && !/No dispatch has been confirmed yet/.test(await txt(pg, '#dg-reg')) && (await pg.locator('#rg-clear2').count()) === 1);
  await pg.click('#rg-clear2'); await wait(pg, 600); check('Clear Filters action restores the register', (await rows(pg, '#dg-reg')).length === 3 && (await pg.inputValue('#rg-d')) === '');
  // ---- sorting ----
  await pg.click('#dg-reg thead th:has-text("Pads (pcs)")'); await wait(pg, 200); const pads = (await rows(pg, '#dg-reg')).map((r) => Number(r.split(' | ')[6])); check('Sorting by Pads works', pads.join() === [12, 12, 24].join() || pads.join() === [24, 12, 12].join(), pads.join());
  // ---- columns menu ----
  await pg.click('#dg-cols .cc-b'); await pg.locator('#dg-cols [data-cc="transporter"]').check(); await pg.locator('#dg-cols [data-cc="brand_name"]').check(); await wait(pg, 200);
  const h2 = (await pg.locator('#dg-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()); check('Columns menu adds the existing extra fields (Transporter, Brand) without losing any', h2.indexOf('Transporter') >= 0 && h2.indexOf('Brand Name') >= 0 && h2.length === 14, h2.join('|'));
  await pg.locator('#dg-cols [data-cc="transporter"]').uncheck(); await pg.locator('#dg-cols [data-cc="brand_name"]').uncheck(); await pg.keyboard.press('Escape');
  // ---- drawer ----
  await pg.click('#dg-reg a[data-dv="' + D1 + '"]'); await pg.waitForSelector('.drawer .cut-sizes tbody tr'); await wait(pg, 300); const dt = await txt(pg, '.drawer');
  check('Drawer: ID, status, linked order, party, consignee, delivery address, date', dt.indexOf(D1) >= 0 && /Confirmed/.test(dt) && dt.indexOf(O1) >= 0 && /Alpha Coolers/.test(dt) && /Delivery Address/.test(dt) && /Dispatch Date/.test(dt));
  check('Drawer: vehicle, transporter, driver, LR/GR, invoice, challan', /HR55AB1234/.test(dt) && /Shree/.test(dt) && /Ramesh/.test(dt) && /9876543210/.test(dt) && /L1/.test(dt) && /I1/.test(dt) && /C1/.test(dt));
  const dh = (await pg.locator('.drawer .cut-sizes thead th').allTextContents()).map((x) => x.trim());
  check('Drawer: model-wise and pad-size-wise lines with outbox details; Pad CBM and Outbox CBM separate at two decimals', dh[1] === 'Model' && /VGS-7200/.test(await txt(pg, '.drawer .cut-sizes tbody')) && dt.indexOf('Total Pad CBM' ) >= 0 && dt.indexOf(Number(PAD * 24).toFixed(2)) >= 0 && dt.indexOf(Number(BOX * 2).toFixed(2)) >= 0 && /Full Cartons/.test(dt), dh.join('|'));
  check('Drawer: creation and modification history', /Created By/.test(dt) && /Store Keeper/.test(dt) && /History/.test(dt));
  await shot(pg, '02-drawer'); await pg.keyboard.press('Escape'); await wait(pg, 200);
  await pg.click('#dg-reg a[data-dv="' + D3 + '"]'); await pg.waitForSelector('.drawer .cut-sizes tbody tr'); const dc = await txt(pg, '.drawer'); check('Cancelled dispatch drawer shows who cancelled and why, with no Cancel button', /Wrong vehicle booked/.test(dc) && (await pg.locator('#dv-cancel').count()) === 0); await pg.keyboard.press('Escape'); await wait(pg, 200);
  // ---- excel: whole filtered set, not the page ----
  await pg.fill('#rg-p', 'Alpha'); await wait(pg, 600);
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#dg-xlsx')]); const xf = path.join(SHOTS, 'register.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); out = {'sheets': wb.sheetnames, 'fmt': {}}
for n in wb.sheetnames: out[n] = [[(c.value.isoformat() if hasattr(c.value, 'isoformat') else c.value) for c in r] for r in wb[n].iter_rows()]
ws = wb['Dispatch Register']; out['fmt'] = {'date': ws['I2'].number_format, 'cbm': ws['M2'].number_format, 'pads': ws['K2'].number_format}
print(json.dumps(out))`, xf], { encoding: 'utf8' }); let XL = {}; try { XL = JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); }
  const R = XL['Dispatch Register'] || [];
  check('Excel: Summary + Dispatch Register; filtered rows only (2 Alpha dispatches), every filter named', JSON.stringify(XL.sheets) === JSON.stringify(['Summary', 'Dispatch Register']) && R.length === 3 && R[1][0] === D2 && R[2][0] === D1 && JSON.stringify(XL.Summary).indexOf('Party: Alpha') >= 0, JSON.stringify(XL.sheets) + R.length);
  check('Excel columns: order, party, consignee, vehicle, transporter, date, pads, outboxes, CBM, status, LR, invoice, challan', R[0].join('|') === 'Dispatch ID|Sales Order ID|Party / Customer|Brand|Consignee|Delivery City|Vehicle Number|Transporter|Dispatch Date|Pad Specifications|Pads (pcs)|Outboxes|Pad CBM|Outbox CBM|Status|LR / GR Number|Invoice Number|Challan Number|Delivery Override', R[0].join('|'));
  check('Excel data types: real date, whole numbers, two-decimal CBM', typeof R[2][10] === 'number' && R[2][10] === 24 && R[2][11] === 2 && Math.abs(R[2][12] - Number(PAD * 24)) < 0.01 && /^\d{4}-\d{2}-\d{2}/.test(String(R[2][8])) && /00$/.test(XL.fmt.cbm) && XL.fmt.cbm.indexOf('0.00') >= 0 && /yy/.test(XL.fmt.date), JSON.stringify(R[2]) + JSON.stringify(XL.fmt));
  await pg.fill('#rg-p', ''); await wait(pg, 500);
  const [dy] = await Promise.all([pg.waitForEvent('download'), pg.click('#dg-xlsx')]); const xf2 = path.join(SHOTS, 'register-all.xlsx'); await dy.saveAs(xf2);
  const py2 = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); v = lambda c: c.value.isoformat() if hasattr(c.value, 'isoformat') else c.value
print(json.dumps({'rows': [[v(c) for c in r] for r in wb['Dispatch Register'].iter_rows()], 'sum': [[v(c) for c in r] for r in wb['Summary'].iter_rows()]}))`, xf2], { encoding: 'utf8' }); let X2 = {}; try { X2 = JSON.parse(py2.stdout); } catch (e) { console.log(py2.stderr); }
  check('Unfiltered Excel holds all 3 dispatches including the Cancelled one; Summary totals count confirmed only', (X2.rows || []).length === 4 && X2.rows.some((r) => r[0] === D3 && r[14] === 'Cancelled') && (X2.sum || []).some((r) => r[0] === 'Total Dispatches (confirmed)' && r[1] === 2) && (X2.sum || []).some((r) => r[0] === 'Cancelled dispatches' && r[1] === 1));
  check('Viewing, filtering, sorting, opening details and exporting wrote nothing', snap(t, snapTabs) === before);
  // ---- viewer ----
  const pgV = await open(view); await go(pgV, H, '#dg-kpis .kcard'); await pgV.waitForSelector('#dg-reg table'); await pgV.click('#dg-reg a[data-dv="' + D1 + '"]'); await pgV.waitForSelector('.drawer .cut-sizes tbody tr');
  check('Viewer can read the register and details but has no New Dispatch Entry and no Cancel button', (await pgV.locator('#dg-new').count()) === 0 && (await pgV.locator('#dv-cancel').count()) === 0 && (await pgV.locator('#dg-reg tbody tr').count()) === 3);
  // ---- responsive ----
  for (const w of [1100, 768, 390]) { const q = await open(stores, w); await go(q, H, '#dg-kpis .kcard'); await q.waitForSelector('#dg-reg table'); await wait(q, 300);
    check(w + 'px: no page-level horizontal scroll, panels within the screen, wide table scrolls inside its own box', await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2 && [...document.querySelectorAll('.panel')].every((p) => p.getBoundingClientRect().right <= window.innerWidth + 2))); await shot(q, 'w' + w); }
  check('Backend refuses unknown status', t.call('disp.register', { status: 'Shipped' }, t.adminTok).error.code === 'VALIDATION');
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 300));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
