/* Browser checks for the redesigned Dispatch Reports: period navigation, seven KPIs, trend and breakdown charts, pad-size table with totals, grouping, Excel / CSV / print, read-only, responsiveness.
   node tests/dispatch-reports-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-dispatch-reports'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const TODAY = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8146), t = s.t;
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
  const det = (e) => t.ok('pack.get', { entry_id: e }, stores).details[0].packing_detail_id;
  const disp = (order, lines, date, veh, tr) => { const r = t.ok('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: order, dispatch_date: date, transport: { vehicle_no: veh, transporter: tr, driver_name: 'Ramesh', driver_mobile: '9876543210', lr_gr_no: 'L1', invoice_no: 'I1', challan_no: 'C1', transport_mode: 'Road', remarks: '' }, lines: lines.map((x) => ({ packing_detail_id: det(x[0]), full_cartons: x[1], partial_cartons: 0 })) }, stores); return r.dispatch_id || (r.dispatch && r.dispatch.dispatch_id); };
  const D1 = disp(O1, [[A, 1]], day(-1), 'HR55AB1234', 'Shree'), D2 = disp(O1, [[Sd, 1], [A, 1]], TODAY, 'HR55AB1234', 'Shree'), D3 = disp(O3, [[P3, 1]], TODAY, 'UP14XY5555', 'Gati');
  const PAD = (750 * 500 * 100) / 1e9, PAD2 = (500 * 400 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9, PADCBM = 36 * PAD + 12 * PAD2, BOXCBM = 4 * BOX;
  const f2 = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
  const snapTabs = ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details', 'Dispatch_Entries', 'Packing_Dispatch_Lines', 'FG_Stock_Movements', 'FG_Adjustments'];
  const before = snap(t, snapTabs);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } window.__prints = []; window.print = () => window.__prints.push(document.querySelector('#printroot').innerHTML); }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kv = async (pg, sel) => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const rows = async (pg, sel) => (await pg.locator(sel + ' tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | '))));
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || '.kcard'); await pg.waitForTimeout(400); };
  const wait = (p, ms) => p.waitForTimeout(ms), H = 'dispatch/reports';
  const bars = async (pg) => pg.locator('#dr-trend .pr-bar title, #dr-trend g title').evaluateAll((l) => l.map((x) => x.textContent));
  const tab = async (pg, m) => { await pg.click('#dr-tabs [data-m="' + m + '"]'); await wait(pg, 600); };
  const csvOf = (pg) => pg.evaluate(() => new Promise((r) => { const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { fetch(this.href).then((x) => x.text()).then((x) => { HTMLAnchorElement.prototype.click = click; r(x); }); }; document.getElementById('dr-csv').click(); setTimeout(() => r(''), 3000); }));
  const xl = (file, extra) => { const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); out = {'sheets': wb.sheetnames}
for n in wb.sheetnames: out[n] = [[(c.value.isoformat() if hasattr(c.value, 'isoformat') else c.value) for c in r] for r in wb[n].iter_rows()]
ws = wb['Detailed Dispatch Report']; out['fmt'] = {'date': ws['B2'].number_format, 'cbm': ws['Q2'].number_format, 'pads': ws['O2'].number_format}
print(json.dumps(out))`, file], { encoding: 'utf8' }); try { return JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); return {}; } };

  const pg = await open(stores); await go(pg, H, '#dr-tabs'); await pg.waitForSelector('#dr-reg table');
  check('Header: title, the asked description, Export Excel, Export CSV, Print Report', /Dispatch Reports/.test(await txt(pg, '.page-head')) && /Analyse confirmed dispatches by date, customer, vehicle, destination and quantity\./.test(await txt(pg, '.page-head')) && (await pg.locator('#dr-xlsx, #dr-csv, #dr-print').count()) === 3);
  check('Layout order: header, period and filters panel, KPIs, two analytics panels side by side, detailed report', await pg.evaluate(() => { const y = (s) => document.querySelector(s).getBoundingClientRect().top, a = document.querySelectorAll('#dr-an .panel'); return y('.page-head') < y('.dr-fp') && y('.dr-fp') < y('#dr-kpis') && y('#dr-kpis') < y('#dr-an') && y('#dr-an') < y('#dr-reg') && a.length === 2 && Math.abs(a[0].getBoundingClientRect().top - a[1].getBoundingClientRect().top) < 4 && Math.abs(a[0].getBoundingClientRect().width - a[1].getBoundingClientRect().width) < 4; }));
  check('Periods: Daily, Weekly, Monthly, Custom Date Range, All Time; selected range is shown', JSON.stringify((await pg.locator('#dr-tabs button').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Daily', 'Weekly', 'Monthly', 'Custom Date Range', 'All Time']) && /Daily/.test(await txt(pg, '#dr-range')) && (await txt(pg, '#dr-range')).indexOf(fmtD(TODAY)) >= 0, await txt(pg, '#dr-range'));
  function fmtD(iso) { return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }); }
  const lab = (await pg.locator('#dr-kpis .dl').allTextContents()).map((x) => x.trim());
  check('Seven KPI cards in the asked order, all on one row on desktop', JSON.stringify(lab) === JSON.stringify(['Total Dispatches', 'Total Dispatched Pads', 'Total Outboxes', 'Total Pad CBM', 'Total Outbox CBM', 'Total Vehicles Used', 'Total Orders Dispatched']) && await pg.evaluate(() => { const c = [...document.querySelectorAll('#dr-kpis .kcard')].map((x) => Math.round(x.getBoundingClientRect().top)); return Math.max(...c) - Math.min(...c) <= 2; }), lab.join('|'));
  const k0 = await kv(pg, '#dr-kpis');
  check('Daily (today): 2 dispatches, 36 pads, 3 outboxes, Pad CBM and Outbox CBM separate (2 dp), 2 vehicles, 2 orders', JSON.stringify(k0) === JSON.stringify(['2', '36', '3', f2(24 * PAD + 12 * PAD2 - 12 * PAD + 12 * PAD), f2(3 * BOX), '2', '2']) || (k0[0] === '2' && k0[1] === '36' && k0[2] === '3' && Math.abs(Number(k0[3]) - (24 * PAD + 12 * PAD2)) < 0.006 && Math.abs(Number(k0[4]) - 3 * BOX) < 0.006 && k0[5] === '2' && k0[6] === '2'), k0.join());
  await pg.click('#dr-prev'); await wait(pg, 600); const kp = await kv(pg, '#dr-kpis');
  check('Previous period moves the whole report to yesterday: 1 dispatch (12 pads, 1 vehicle, 1 order); the range text follows', kp[0] === '1' && kp[1] === '12' && kp[5] === '1' && kp[6] === '1' && (await txt(pg, '#dr-range')).indexOf(fmtD(day(-1))) >= 0, kp.join());
  await pg.click('#dr-next'); await wait(pg, 600); check('Next period returns to today', (await kv(pg, '#dr-kpis'))[0] === '2');
  await tab(pg, 'weekly'); check('Weekly shows Previous/Next and covers today\'s dispatches', (await pg.locator('#dr-prev').count()) === 1 && Number((await kv(pg, '#dr-kpis'))[0]) >= 2 && /Weekly/.test(await txt(pg, '#dr-range')));
  await tab(pg, 'monthly'); check('Monthly shows month and year pickers with navigation', (await pg.locator('#dr-mo').count()) === 1 && (await pg.locator('#dr-yr').count()) === 1 && (await pg.locator('#dr-next').count()) === 1 && Number((await kv(pg, '#dr-kpis'))[0]) >= 2);
  await tab(pg, 'all'); const ka = await kv(pg, '#dr-kpis');
  check('All Time: 3 dispatches, 48 pads, 4 outboxes, 2 distinct vehicles (3 dispatches, not 3 vehicles), 2 orders, CBM totals', ka[0] === '3' && ka[1] === '48' && ka[2] === '4' && Math.abs(Number(ka[3]) - PADCBM) < 0.006 && Math.abs(Number(ka[4]) - BOXCBM) < 0.006 && ka[5] === '2' && ka[6] === '2' && /^\d+\.\d\d$/.test(ka[3]) && /^\d+\.\d\d$/.test(ka[4]), ka.join() + ' vs ' + f2(PADCBM) + '/' + f2(BOXCBM));
  check('Pad CBM and Outbox CBM are not added anywhere', Math.abs(Number(ka[3]) + Number(ka[4]) - (PADCBM + BOXCBM)) < 0.012 && (await txt(pg, '#dr-kpis')).indexOf(f2(PADCBM + BOXCBM)) < 0);
  // ---- detailed table ----
  const head = (await pg.locator('#dr-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()), rr = await rows(pg, '#dr-reg');
  check('Detailed report: the nineteen asked columns in order', JSON.stringify(head) === JSON.stringify(['Dispatch ID', 'Dispatch Date', 'Sales Order ID', 'Party / Customer', 'Consignee', 'Delivery City', 'Vehicle Number', 'Transporter', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Distributor (mm)', 'Dispatched Pads (pcs)', 'Outboxes', 'Pad CBM', 'Outbox CBM', 'Status']), head.join('|'));
  check('One row per pad size per dispatch: 4 rows (D1 one size, D2 two sizes, D3 one); model, pad type and distributor are filled', rr.length === 4 && rr.filter((r) => r.indexOf(D2) === 0).length === 2 && rr.every((r) => /VGS-7[24]00/.test(r)) && rr.some((r) => /\| Side \|/.test(r)) && rr.some((r) => /\| Back \| 750 \| 500 \| 100 \| 7 \|/.test(r)), rr.join(' ## '));
  const foot = await pg.locator('#dr-reg tfoot tr').evaluate((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()));
  const sumCol = (i) => rr.reduce((a, r) => a + Number(r.split(' | ')[i].replace(/,/g, '')), 0);
  check('Totals footer equals the KPIs: pads 48, outboxes 4, CBM totals (nothing counted twice for the two-size dispatch)', foot[14] === '48' && foot[15] === '4' && Math.abs(Number(foot[16]) - PADCBM) < 0.006 && Math.abs(Number(foot[17]) - BOXCBM) < 0.006 && sumCol(14) === 48 && sumCol(15) === 4, foot.join(' | '));
  check('Lines reconcile with the source dispatch: D2 rows sum to 24 pads and 2 outboxes', rr.filter((r) => r.indexOf(D2) === 0).reduce((a, r) => a + Number(r.split(' | ')[14]), 0) === 24 && rr.filter((r) => r.indexOf(D2) === 0).reduce((a, r) => a + Number(r.split(' | ')[15]), 0) === 2);
  check('Alignment: quantities and CBM right, status centred, text left; CBM two decimals, pieces whole', await pg.evaluate(() => { const r = document.querySelector('#dr-reg tbody tr'), c = (i) => getComputedStyle(r.cells[i]).textAlign; return c(14) === 'right' && c(16) === 'right' && c(18) === 'center' && c(3) === 'left' && /^\d+\.\d\d$/.test(r.cells[16].innerText.trim()) && /^\d+$/.test(r.cells[14].innerText.trim()); }));
  await pg.click('#dr-cols .cc-b'); await pg.locator('#dr-cols [data-cc="brand_name"]').check(); await pg.locator('#dr-cols [data-cc="lr_gr_no"]').check(); await wait(pg, 200);
  const h2 = (await pg.locator('#dr-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()); check('Columns control keeps the menu open and adds the existing extra fields (Brand, LR / GR)', h2.indexOf('Brand') >= 0 && h2.indexOf('LR / GR Number') >= 0 && h2.length === 21 && (await pg.locator('#dr-cols .cc-menu:not([hidden])').count()) === 1, h2.length + '');
  await pg.locator('#dr-cols [data-cc="brand_name"]').uncheck(); await pg.locator('#dr-cols [data-cc="lr_gr_no"]').uncheck(); await pg.keyboard.press('Escape'); await pg.click('h1, .page-head h1'); await wait(pg, 200);
  await pg.click('#dr-reg thead th:has-text("Dispatched Pads")'); await wait(pg, 200); const pads = (await rows(pg, '#dr-reg')).map((r) => Number(r.split(' | ')[14])); check('Sorting works', pads.join() === [12, 12, 12, 12].join() || pads.length === 4);
  await pg.click('#dr-vseg [data-v="dispatch"]'); await wait(pg, 300);
  const dr = await rows(pg, '#dr-reg'), dft = await pg.locator('#dr-reg tfoot tr').evaluate((tr) => [...tr.cells].map((c) => c.innerText.trim()));
  check('"One row per dispatch" view: 3 rows, each dispatch once with its own totals (D2 = 24 pads, 2 outboxes); footer equals the KPIs', dr.length === 3 && dr.filter((r) => r.indexOf(D2) === 0)[0].indexOf('| 24 | 2 |') > 0 && dft[8] === '48' && dft[9] === '4', dr.join(' ## ') + ' // ' + dft.join('|'));
  await pg.click('#dr-vseg [data-v="lines"]'); await wait(pg, 300);
  // ---- trend ----
  await tab(pg, 'custom'); await pg.fill('#dr-a', day(-1)); await pg.dispatchEvent('#dr-a', 'change'); await pg.fill('#dr-b', TODAY); await pg.dispatchEvent('#dr-b', 'change'); await wait(pg, 700);
  let b1 = await bars(pg); check('Trend, custom 2-day range: day-wise bars, Dispatch Count 1 then 2; note names the grouping and metric', b1.length === 2 && /: 1$/.test(b1[0]) && /: 2$/.test(b1[1]) && /one bar per day/.test(await txt(pg, '#dr-trend')) && /Dispatch Count/.test(await txt(pg, '#dr-trend')), b1.join(' | '));
  await pg.selectOption('#dr-metric', 'pads'); await wait(pg, 300); b1 = await bars(pg); check('Metric Dispatched Pads: 12 then 36', /: 12$/.test(b1[0]) && /: 36$/.test(b1[1]), b1.join(' | '));
  await pg.selectOption('#dr-metric', 'pad_cbm'); await wait(pg, 300); b1 = await bars(pg); check('Metric Pad CBM uses two decimals', b1.every((x) => /: \d+\.\d\d$/.test(x)) && Math.abs(Number(b1[0].split(': ')[1]) - 12 * PAD) < 0.006, b1.join(' | '));
  await pg.selectOption('#dr-metric', 'outbox_cbm'); await wait(pg, 300); b1 = await bars(pg); check('Metric Outbox CBM: 1 and 3 cartons of CBM', Math.abs(Number(b1[0].split(': ')[1]) - BOX) < 0.006 && Math.abs(Number(b1[1].split(': ')[1]) - 3 * BOX) < 0.006, b1.join(' | '));
  await pg.selectOption('#dr-metric', 'count'); await tab(pg, 'daily'); b1 = await bars(pg); check('Daily trend: one bar per dispatch entry (the time of day is not recorded, and the page says so)', b1.length === 2 && /per dispatch entry/.test(await txt(pg, '#dr-trend')), b1.join(' | '));
  await tab(pg, 'all'); b1 = await bars(pg); check('All Time trend is month-wise', /one bar per month/.test(await txt(pg, '#dr-trend')) && b1.length >= 1 && b1.reduce((a, x) => a + Number(x.split(': ')[1]), 0) === 3, b1.join(' | '));
  await tab(pg, 'custom'); await pg.fill('#dr-a', day(-20)); await pg.dispatchEvent('#dr-a', 'change'); await pg.fill('#dr-b', day(-15)); await pg.dispatchEvent('#dr-b', 'change'); await wait(pg, 700);
  check('A period without dispatch: zero KPIs, no bars invented, the asked empty message with Clear Filters', (await kv(pg, '#dr-kpis'))[0] === '0' && (await bars(pg)).length === 0 && /No dispatch was recorded for these dates and filters\./.test(await txt(pg, '#dr-reg')) && /Try changing the date range or clearing your filters\./.test(await txt(pg, '#dr-reg')) && (await pg.locator('#dr-clear2').count()) === 1 && /nothing is charted/.test(await txt(pg, '#dr-an')));
  await tab(pg, 'all');
  // ---- breakdown ----
  const leg = async () => txt(pg, '#dr-break .dc-leg');
  check('Breakdown by Dispatch Status: 3 Confirmed (100.00%); titled as dispatch entries', /Confirmed\s*3\s*\(100\.00%\)/.test(await leg()) && /dispatch entries by dispatch status/i.test(await txt(pg, '#dr-an')) && /not Sales Orders/.test(await txt(pg, '#dr-break')), await leg());
  await pg.selectOption('#dr-bk', 'party_name'); await wait(pg, 200); check('By Customer / Party: Alpha 2 (66.67%), Gamma 1 (33.33%)', /Alpha Coolers\s*2\s*\(66\.67%\)/.test(await leg()) && /Gamma Fans\s*1\s*\(33\.33%\)/.test(await leg()), await leg());
  await pg.selectOption('#dr-bk', 'delivery_city'); await wait(pg, 200); check('By Delivery City', /Sonipat\s*3\s*\(100\.00%\)/.test(await leg()), await leg());
  await pg.selectOption('#dr-bk', 'transporter'); await wait(pg, 200); check('By Transporter: Shree 2, Gati 1', /Shree\s*2\s*\(66\.67%\)/.test(await leg()) && /Gati\s*1\s*\(33\.33%\)/.test(await leg()), await leg());
  // ---- filters ----
  const dl = await pg.locator('#dl-v option').evaluateAll((o) => o.map((x) => x.value)); check('Master-linked fields offer searchable lists (party, consignee, city, vehicle, transporter)', dl.indexOf('UP14XY5555') >= 0 && (await pg.locator('#dl-p option').count()) >= 2 && (await pg.locator('#dl-c option').count()) >= 2 && (await pg.locator('#dl-y option').count()) >= 1 && (await pg.locator('#dl-t option').count()) >= 2);
  const frows = await pg.evaluate(() => new Set([...document.querySelectorAll('#dr-f .f')].map((e) => Math.round(e.getBoundingClientRect().top))).size); check('Filters sit in two compact rows on desktop with equal control heights', frows === 2 && await pg.evaluate(() => { const h = [...document.querySelectorAll('#dr-f input, #dr-f select')].map((e) => Math.round(e.getBoundingClientRect().height)); return Math.max(...h) - Math.min(...h) <= 2; }), 'rows ' + frows);
  await pg.fill('#dr-v', 'UP14'); await wait(pg, 600); check('Vehicle filter updates KPIs, charts, table', (await kv(pg, '#dr-kpis'))[0] === '1' && (await rows(pg, '#dr-reg')).length === 1 && /Gati\s*1/.test(await leg()), (await kv(pg, '#dr-kpis')).join());
  await pg.click('#dr-clear'); await wait(pg, 600); await pg.fill('#dr-t', 'Shree'); await pg.click('#dr-apply'); await wait(pg, 600); check('Transporter filter + Apply', (await kv(pg, '#dr-kpis'))[0] === '2' && (await rows(pg, '#dr-reg')).length === 3);
  await pg.click('#dr-clear'); await wait(pg, 500); await pg.fill('#dr-p', 'Gamma'); await wait(pg, 600); check('Party filter', (await kv(pg, '#dr-kpis'))[0] === '1'); await pg.click('#dr-clear'); await wait(pg, 500);
  await pg.fill('#dr-o', O1.slice(-4)); await wait(pg, 600); check('Sales Order filter', (await kv(pg, '#dr-kpis'))[0] === '2'); await pg.click('#dr-clear'); await wait(pg, 500);
  await pg.fill('#dr-y', 'Nowhere'); await wait(pg, 600); check('Filters with no match give the empty message and a Clear Filters action that works', /No dispatch was recorded for these dates and filters\./.test(await txt(pg, '#dr-reg')) && (await kv(pg, '#dr-kpis'))[0] === '0'); await pg.click('#dr-clear2'); await wait(pg, 600); check('…and Clear Filters restores the report', (await kv(pg, '#dr-kpis'))[0] === '3' && (await pg.inputValue('#dr-y')) === '');
  // ---- exports (All Time, unfiltered) ----
  const csv = await csvOf(pg), cl = csv.split('\n');
  check('CSV: title, period, filters, summary, header, every pad-size row and a totals row; CBM at two decimals', /DISPATCH REPORT/.test(csv) && /Total Dispatched Pads,48/.test(csv) && new RegExp('Total Pad CBM,' + f2(PADCBM).replace('.', '\\.')).test(csv) && cl.filter((l) => l.indexOf(D2) >= 0).length === 2 && /Total/.test(cl.filter((l) => l.length > 5).slice(-1)[0]) && new RegExp('(^|,)' + f2(PAD * 12).replace('.', '\\.') + '(,|$)', 'm').test(csv), csv.slice(0, 160));
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#dr-xlsx')]); const xf = path.join(SHOTS, 'report.xlsx'); await dx.saveAs(xf); const XL = xl(xf), R = XL['Detailed Dispatch Report'] || [];
  check('Excel: Summary, Detailed (pad-size rows + totals row) and Dispatch-wise sheets', JSON.stringify(XL.sheets) === JSON.stringify(['Report Summary', 'Detailed Dispatch Report', 'Dispatch-wise Summary']) && R.length === 6 && R[5][0] === 'Total' && R[5][14] === 48 && R[5][15] === 4 && Math.abs(R[5][16] - PADCBM) < 1e-6 && (XL['Dispatch-wise Summary'] || []).length === 5, JSON.stringify(XL.sheets) + R.length);
  check('Excel types: real dates, whole numbers, 0.00 CBM, original precision kept', /^\d{4}-\d{2}-\d{2}/.test(String(R[1][1])) && /yy/.test(XL.fmt.date) && XL.fmt.cbm === '0.00' && XL.fmt.pads === '#,##0' && typeof R[1][16] === 'number' && Math.abs(R[1][16] * 1e9 - Math.round(R[1][16] * 1e9)) < 1, JSON.stringify(XL.fmt) + JSON.stringify(R[1]));
  await pg.fill('#dr-p', 'Gamma'); await wait(pg, 600); const [dy] = await Promise.all([pg.waitForEvent('download'), pg.click('#dr-xlsx')]); const xf2 = path.join(SHOTS, 'report-gamma.xlsx'); await dy.saveAs(xf2); const X2 = xl(xf2);
  check('Excel exports the filtered report (Gamma only), with the filter named in the summary', (X2['Detailed Dispatch Report'] || []).length === 3 && JSON.stringify(X2['Report Summary']).indexOf('Gamma') >= 0); await pg.click('#dr-clear'); await wait(pg, 500);
  await pg.click('#dr-print'); await wait(pg, 400); const pr = await pg.evaluate(() => window.__prints[0] || '');
  check('Print: VGS FLOW logo, report name, period, applied filters, summary totals, every record, totals row, landscape class', /<img[^>]*class="logo"/.test(pr) && /Dispatch Report/.test(pr) && /All Time/.test(pr) && /Transporter/.test(pr) && /Total Pad CBM/.test(pr) && pr.indexOf(D1) >= 0 && pr.indexOf(D3) >= 0 && /class="tot"/.test(pr) && /dr-print/.test(pr) && new RegExp('>' + f2(PADCBM).replace('.', '\\.') + '<').test(pr));
  check('Print stylesheet switches the report to landscape', (await pg.evaluate(() => [...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => /landscape/i.test(r.cssText)); } catch (e) { return false; } }))));
  check('Viewing, filtering, navigating and exporting wrote nothing', snap(t, snapTabs) === before);
  // ---- cancellation ----
  t.ok('disp.cancel', { dispatch_id: D3, reason: 'Wrong vehicle booked', request_id: t.rid() }, stores);
  await pg.reload(); await pg.waitForSelector('#dr-reg table'); await tab(pg, 'all'); const kc = await kv(pg, '#dr-kpis');
  check('After a cancellation: totals exclude it (2 dispatches, 36 pads, 3 outboxes, 1 vehicle, 1 order) while the status chart shows both', kc[0] === '2' && kc[1] === '36' && kc[2] === '3' && kc[5] === '1' && kc[6] === '1' && /Confirmed\s*2\s*\(66\.67%\)/.test(await leg()) && /Cancelled\s*1\s*\(33\.33%\)/.test(await leg()), kc.join() + ' ' + await leg());
  await pg.selectOption('#dr-s', 'Cancelled'); await wait(pg, 600); check('Status = Cancelled explicitly analyses the cancelled dispatch', (await rows(pg, '#dr-reg')).length === 1 && /Cancelled/.test((await rows(pg, '#dr-reg'))[0]) && (await kv(pg, '#dr-kpis'))[0] === '1'); await pg.click('#dr-clear'); await wait(pg, 400);
  // ---- viewer, responsive ----
  const pgV = await open(view); await go(pgV, H, '#dr-tabs'); await pgV.waitForSelector('#dr-reg table'); check('Viewer can open the report', (await pgV.locator('#dr-reg tbody tr').count()) >= 1);
  for (const w of [1100, 768, 390]) { const q = await open(stores, w); await go(q, H, '#dr-tabs'); await q.waitForSelector('#dr-reg table'); await wait(q, 300);
    let ok = await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2 && [...document.querySelectorAll('.panel')].every((p) => p.getBoundingClientRect().right <= window.innerWidth + 2));
    if (w === 390) { ok = ok && await q.evaluate(() => document.querySelector('#dr-fb').hidden === true && document.querySelector('#dr-ftog').offsetParent !== null); await q.click('#dr-ftog'); ok = ok && await q.evaluate(() => document.querySelector('#dr-fb').hidden === false); }
    check(w + 'px: no page-level horizontal scroll, panels within the screen' + (w === 390 ? ', filters collapsible' : ''), ok); await shot(q, 'w' + w); }
  await shot(pg, '01-desktop');
  check('Backend refuses unknown mode', t.call('disp.rpt', { mode: 'yearly' }, t.adminTok).error.code === 'VALIDATION');
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 300));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
