/* Browser checks for the redesigned Dispatch Dashboard: six KPIs, filters, status overview, trend, the three tables, finished-goods allocation, Excel export, responsiveness, read-only.
   node tests/dispatch-dashboard-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-dispatch-dashboard'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const TODAY = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const diffTabs = (t, tabs, before) => { const b = JSON.parse(before); return tabs.filter((n, i) => JSON.stringify(t.env.ss.getSheetByName(n).grid) !== JSON.stringify(b[i])); };
const n3 = (n) => Number(n).toFixed(3);

(async () => {
  const s = await start(8143), t = s.t;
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

  const D = 'dispatch/dashboard', wait = (p, ms) => p.waitForTimeout(ms);
  const pg = await open(stores); await go(pg, D, '#dd-kpis .kcard'); await pg.waitForSelector('#dd-fg');
  // ---- before anything is Ready ----
  check('Header: breadcrumb/title, New Dispatch Entry, Export Excel and Refresh are all present and live', (await txt(pg, '.page-head h1, .page-head h2')).indexOf('Dispatch Dashboard') >= 0 && (await pg.locator('a#dd-new[href="#dispatch/new"]').count()) === 1 && (await pg.locator('#dd-xlsx').count()) === 1 && (await pg.locator('#dd-refresh').count()) === 1);
  check('With nothing Ready, the ready table shows an informative empty state while pending Sales Orders (never packed or partly packed) stay listed', /No packed order is ready for dispatch/.test(await txt(pg, '#dd-packed')) && (await rows(pg, '#dd-parties')).length === 2);
  [A, Bp, S].forEach((id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, stores));
  before = snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details', 'Dispatch_Entries', 'Packing_Dispatch_Lines', 'FG_Stock_Movements', 'FG_Adjustments']);
  await pg.click('#dd-refresh'); await pg.waitForSelector('#dd-packed table'); await wait(pg, 300);
  const lab = (await pg.locator('#dd-kpis .dl').allTextContents()).map((x) => x.trim()), k = await kv(pg, '#dd-kpis');
  check('Exactly six KPI cards in the asked order', JSON.stringify(lab) === JSON.stringify(['Open Sales Orders', 'Ready for Dispatch', 'Ready Outboxes', 'Finished Goods Stock', 'Pending Dispatch Quantity', 'Total Dispatch Entries']), lab.join('|'));
  check('KPI values: 2 open orders, 1 order ready, 7 outboxes, 164 FG pcs (69 packed + 95 to pack), 160 pending, 0 entries', JSON.stringify(k) === JSON.stringify(['2', '1', '7', '164', '160', '0']) && /Packed 69 · To pack 95/.test(await txt(pg, '#dd-kpis')), k.join());
  const sum0 = await txt(pg, '#dd-sum'); check('Dispatched quantity and CBM are kept in a secondary summary strip, not removed', /0 pcs dispatched/.test(sum0) && /0\.00 pad CBM dispatched/.test(sum0) && /0\.00 outbox CBM dispatched/.test(sum0) && /24 unreserved packed pcs/.test(sum0), sum0);
  check('Layout order: KPIs, filters, analytics (two columns), ready queue, pending orders, finished goods', await pg.evaluate(() => { const y = (s) => document.querySelector(s).getBoundingClientRect().top; return y('#dd-kpis') < y('.po-fp') && y('.po-fp') < y('#dd-an') && y('#dd-an') < y('#dd-packed') && y('#dd-packed') < y('#dd-parties') && y('#dd-parties') < y('#dd-fg'); }) && await pg.evaluate(() => { const a = document.querySelectorAll('#dd-an > .panel'); return a.length === 2 && Math.abs(a[0].getBoundingClientRect().top - a[1].getBoundingClientRect().top) < 4; }));
  // ---- ready table ----
  const pk = await rows(pg, '#dd-packed'), head = (await pg.locator('#dd-packed thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Ready table: asked columns, only eligible Ready entries (2 for the order, none of the stock entry), View + Dispatch actions, total row', JSON.stringify(head) === JSON.stringify(['Sales Order ID', 'Customer / Party', 'Delivery Party / Consignee', 'Destination City', 'Model', 'Packed Pieces Available', 'Available Outboxes', 'Outbox CBM', 'Readiness Status', 'Actions']) && pk.length === 2 && pk.every((r) => /VGS-7200/.test(r) && /Ready for Dispatch/.test(r) && /View Dispatch$/.test(r)) && /Total/.test(await txt(pg, '#dd-packed tfoot')) && /45/.test(await txt(pg, '#dd-packed tfoot')) && /5/.test(await txt(pg, '#dd-packed tfoot')), pk.join(' // '));
  check('Ready table alignment: numbers right, status centred, text left; CBM has two decimals', await pg.evaluate(() => { const t = document.querySelector('#dd-packed table'), c = (i) => getComputedStyle(t.querySelector('tbody tr').cells[i]).textAlign; return c(5) === 'right' && c(6) === 'right' && c(7) === 'right' && c(8) === 'center' && c(0) === 'left' && /^\d+\.\d\d$/.test(t.querySelector('tbody tr').cells[7].innerText.trim()); }));
  // ---- status overview + trend with no dispatch ----
  check('Status overview: 2 pending orders; legend counts add up', /Pending Dispatch\s*2/.test(await txt(pg, '.dc-leg')) && (await pg.locator('.dc-donut').count()) === 1 && /2\s*Orders/.test(await txt(pg, '.dc-donut')));
  check('Trend with no confirmed dispatch: no chart bars are invented, an explanatory empty state is shown', (await pg.locator('#dt-chart .pr-bar').count()) === 0 && /Nothing is charted until a dispatch is confirmed/.test(await txt(pg, '#dt-chart')));
  // ---- filters ----
  const cities = await pg.locator('#df-c option').allTextContents(); check('Destination filter lists the real delivery cities', cities.length >= 2 && cities.indexOf('Sonipat') >= 0, cities.join());
  await pg.fill('#df-q', 'Beta'); await wait(pg, 700);
  check('Search narrows the pending-order table and the status overview (1 order), ready table empties', (await rows(pg, '#dd-parties')).length === 1 && /Beta Industries/.test((await rows(pg, '#dd-parties'))[0]) && /1\s*Order/.test(await txt(pg, '.dc-donut')) && /No packed order matches/.test(await txt(pg, '#dd-packed')));
  await pg.fill('#df-q', 'VGS-7200'); await pg.click('#df-apply'); await wait(pg, 600); check('Apply Filters with a model name finds the model\'s rows', (await rows(pg, '#dd-packed')).length === 2);
  await pg.click('#df-clear'); await wait(pg, 600); check('Clear Filters restores everything', (await rows(pg, '#dd-packed')).length === 2 && (await rows(pg, '#dd-parties')).length === 2 && (await pg.inputValue('#df-q')) === '');
  await pg.selectOption('#df-s', 'Fully Dispatched'); await wait(pg, 500); check('Dispatch status filter (none fully dispatched yet)', (await rows(pg, '#dd-parties')).length === 0 && /No Sales Order matches/.test(await txt(pg, '#dd-parties')));
  await pg.click('#df-clear'); await wait(pg, 500);
  await pg.selectOption('#df-c', 'Sonipat'); await wait(pg, 500); const sonN = (await rows(pg, '#dd-parties')).length; check('Destination filter works', sonN >= 1 && sonN <= 2); await pg.click('#df-clear'); await wait(pg, 500);
  await pg.fill('#df-a', day(5)); await pg.dispatchEvent('#df-a', 'change'); await wait(pg, 600); check('Order date range: a future From date leaves nothing, with a clear message', (await rows(pg, '#dd-parties')).length === 0 && (await rows(pg, '#dd-packed')).length === 0);
  await pg.fill('#df-b', day(-9)); await pg.dispatchEvent('#df-b', 'change'); await wait(pg, 300); check('From later than To is refused in words', /cannot be later/.test(await txt(pg, '#dd-err')));
  await pg.click('#df-clear'); await wait(pg, 600);
  // ---- party grouping ----
  await pg.click('#dd-gseg button[data-g="party"]'); await wait(pg, 300);
  let gp = await rows(pg, '#dd-parties'); check('By party: one row per party with order counts and totals; orders hidden until expanded', gp.length === 2 && /Alpha Coolers \| 1 \| 140 \| 0 \| 140/.test(gp.join().replace(/,/g, '')) && (await pg.locator('#dd-parties .dd-ol').count()) === 0, gp.join(' // '));
  await pg.locator('#dd-parties .dd-tg', { hasText: 'Alpha Coolers' }).click(); await wait(pg, 300);
  check('Expanding a party lists its orders (including the not-yet-packed ones) with a link that opens the order view', (await pg.locator('#dd-parties .dd-ol li').count()) === 1 && /pending\s*140/.test(await txt(pg, '#dd-parties .dd-ol')));
  await pg.locator('#dd-parties .dd-ol a[data-so]').click(); await pg.waitForSelector('.drawer'); check('View opens the real order view', /VGS-SO-/.test(await txt(pg, '.drawer'))); await pg.keyboard.press('Escape'); await wait(pg, 300); if (await pg.locator('.drawer').count()) await pg.locator('.drawer .x, .drawer [data-close]').first().click().catch(() => {});
  await pg.click('#dd-gseg button[data-g="order"]'); await wait(pg, 300);
  // ---- finished goods ----
  const fg = await rows(pg, '#dd-fg'), fh = (await pg.locator('#dd-fg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Finished goods table: asked columns', JSON.stringify(fh) === JSON.stringify(['Party / Customer', 'Model', 'Pad Type', 'L × W × Thickness (mm)', 'Packed / Unpacked', 'Total Stock', 'Allocated Stock', 'Available Stock', 'Available CBM', 'Stock Location', 'Stock Detail']), fh.join('|'));
  const num = (r, i) => Number(r.split(' | ')[i].replace(/,/g, '')), tot = fg.reduce((a, r) => a + num(r, 5), 0), alloc = fg.reduce((a, r) => a + num(r, 6), 0), avail = fg.reduce((a, r) => a + num(r, 7), 0);
  check('Finished goods reconcile with the KPI: total 164, allocated 45 (packed for Sales Orders), available 24 (unreserved packed); unpacked rows never available', tot === 164 && alloc === 45 && avail === 24 && fg.filter((r) => /Unpacked/.test(r)).every((r) => num(r, 7) === 0 && num(r, 6) === 0) && fg.filter((r) => /Unpacked/.test(r)).reduce((a, r) => a + num(r, 5), 0) === 95, fg.join(' // '));
  check('Finished goods total row equals the rows and CBM is two decimals', /164/.test(await txt(pg, '#dd-fg tfoot')) && /45/.test(await txt(pg, '#dd-fg tfoot')) && /0\.90/.test(await txt(pg, '#dd-fg tfoot')));
  check('Stock Detail goes to the Finished Goods register', (await pg.locator('#dd-fg a[href="#fg/register"]').count()) === fg.length);
  await pg.click('#dd-tseg button[data-t="stock"]'); await wait(pg, 300); check('Second tab keeps the unreserved Ready cartons with a working Dispatch button', (await rows(pg, '#dd-stock')).length === 1 && (await pg.locator('#dd-stock a.btn[href^="#dispatch/new/stock//"]').count()) === 1);
  await pg.click('#dd-tseg button[data-t="fg"]'); await wait(pg, 200);
  // ---- Dispatch prefills the real entry form ----
  await pg.locator('#dd-packed a.btn', { hasText: 'Dispatch' }).first().click(); await pg.waitForSelector('#de-s3 tr[data-i]'); await wait(pg, 300);
  check('Dispatch opens the real New Dispatch Entry form with the order and packing entry prefilled', /dispatch\/new\/packed\//.test(pg.url()) && (await pg.locator('#de-s3 tr[data-i]').count()) >= 1);
  check('Nothing was written by viewing, filtering, planning or opening Dispatch', snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details', 'Dispatch_Entries', 'Packing_Dispatch_Lines', 'FG_Stock_Movements', 'FG_Adjustments']) === before);
  // ---- real dispatch: charts and numbers follow ----
  const d1 = t.ok('pack.get', { entry_id: A }, stores).details[0].packing_detail_id;
  const cf = t.ok('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: O1, dispatch_date: TODAY, transport: { vehicle_no: 'HR55 AB 1234', transporter: 'Shree', driver_name: 'R', driver_mobile: '9876543210', lr_gr_no: 'L1', invoice_no: 'I1', challan_no: 'C1', transport_mode: 'Road', remarks: '' }, lines: [{ packing_detail_id: d1, full_cartons: 2, partial_cartons: 0 }] }, stores);
  await go(pg, D, '#dd-kpis .kcard'); await pg.waitForSelector('#dd-packed table'); await wait(pg, 400);
  const k1 = await kv(pg, '#dd-kpis'), s1 = await txt(pg, '#dd-sum');
  check('After a confirmed dispatch of 24 pads: entries 1, pending 136, FG 140, ready outboxes 5; summary shows 24 pcs', k1[5] === '1' && k1[4] === '136' && k1[3] === '140' && k1[2] === '5' && /(^|\D)24 pcs dispatched/.test(s1), k1.join());
  check('Status overview: 1 pending + 1 partially dispatched', /Partially Dispatched\s*1/.test(await txt(pg, '.dc-leg')) && /Pending Dispatch\s*1/.test(await txt(pg, '.dc-leg')));
  check('Trend now draws a real bar for this month only (12 monthly slots, 1 with value 24)', (await pg.locator('#dt-chart .pr-bar').count()) === 12 && (await pg.locator('#dt-chart .pr-vl').allTextContents()).join() === '24');
  await pg.selectOption('#dt-metric', 'outboxes'); await wait(pg, 500); check('Metric switch to outboxes shows 2', (await pg.locator('#dt-chart .pr-vl').allTextContents()).join() === '2');
  await pg.selectOption('#dt-metric', 'cbm'); await wait(pg, 500); check('CBM metric uses two decimals', (await pg.locator('#dt-chart .pr-vl').allTextContents()).join() === '0.90');
  await pg.selectOption('#dt-metric', 'pads'); await pg.click('#dt-seg button[data-m="daily"]'); await wait(pg, 500); check('Daily view: one bar per day of the month with today\'s 24', (await pg.locator('#dt-chart .pr-bar').count()) >= 28 && /24/.test((await pg.locator('#dt-chart .pr-bar').count()) ? await txt(pg, '#dt-chart') : ''));
  await pg.click('#dt-seg button[data-m="weekly"]'); await wait(pg, 500); check('Weekly view charts the same 24', /total 24/.test(await txt(pg, '#dt-chart')));
  await pg.click('#dt-seg button[data-m="custom"]'); await wait(pg, 600); check('Custom view: date pickers appear and the last 30 days contain the dispatch', (await pg.locator('#dt-a').count()) === 1 && /total 24/.test(await txt(pg, '#dt-chart')));
  await pg.fill('#dt-b', day(-40)); await pg.dispatchEvent('#dt-b', 'change'); await wait(pg, 400); check('Custom range with To before From is refused in words', /cannot be later/.test(await txt(pg, '#dt-err')));
  await pg.fill('#dt-a', day(-90)); await pg.dispatchEvent('#dt-a', 'change'); await pg.fill('#dt-b', day(-60)); await pg.dispatchEvent('#dt-b', 'change'); await wait(pg, 500); check('A custom range with no dispatch shows the empty state, not zero bars', /No confirmed dispatch between/.test(await txt(pg, '#dt-chart')) && (await pg.locator('#dt-chart .pr-bar').count()) === 0);
  await pg.click('#dt-seg button[data-m="monthly"]'); await wait(pg, 400);
  await shot(pg, '01-dashboard-1440');
  // ---- Excel ----
  await pg.locator('#df-q').fill('Alpha'); await wait(pg, 600);
  const scrFg = (await rows(pg, '#dd-fg')).reduce((a, r) => a + Number(r.split(' | ')[5].replace(/,/g, '')), 0), scrReady = (await rows(pg, '#dd-packed')).length, scrOrd = (await rows(pg, '#dd-parties')).length;
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#dd-xlsx')]); const xf = path.join(SHOTS, 'dispatch-dashboard.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); out = {'sheets': wb.sheetnames}
for n in wb.sheetnames: out[n] = [[c.value for c in r] for r in wb[n].iter_rows()]
print(json.dumps(out))`, xf], { encoding: 'utf8' }); let XL = {}; try { XL = JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); }
  check('Excel: seven worksheets', JSON.stringify(XL.sheets) === JSON.stringify(['Summary', 'Ready for Dispatch', 'Pending Orders', 'Party Summary', 'Finished Goods', 'Status Overview', 'Dispatch Trend']), JSON.stringify(XL.sheets));
  check('Excel Summary carries the filter and the KPIs', JSON.stringify(XL.Summary).indexOf('Search: Alpha') >= 0 && (XL.Summary || []).some((r) => r[0] === 'Finished Goods Stock (pcs)' && r[1] === 140) && (XL.Summary || []).some((r) => r[0] === 'Dispatched Quantity (pcs)' && r[1] === 24));
  check('Excel Ready and Pending sheets follow the filter (same row counts as the screen) and end in total rows', (XL['Ready for Dispatch'] || []).length === scrReady + 2 && (XL['Ready for Dispatch'] || []).slice(-1)[0][0] === 'Total' && (XL['Pending Orders'] || []).length === scrOrd + 2 && (XL['Pending Orders'] || []).slice(-1)[0][0] === 'Total', scrReady + '/' + scrOrd);
  check('Excel Finished Goods sheet total equals the screen total for the same filter', scrFg > 0 && (XL['Finished Goods'] || []).slice(-1)[0][7] === scrFg, scrFg + ' vs ' + JSON.stringify((XL['Finished Goods'] || []).slice(-1)[0]));
  check('Excel Dispatch Trend lists real buckets with 24 pads in this month', (XL['Dispatch Trend'] || []).some((r) => r[1] === 24 && r[2] === 2) && (XL['Status Overview'] || []).slice(-1)[0][1] >= 1);
  await pg.click('#df-clear'); await wait(pg, 500);
  // ---- layout ----
  for (const w of [1440, 1280, 1024, 800]) { await pg.setViewportSize({ width: w, height: 900 }); await wait(pg, 300); const m = await pg.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); check('No page-level horizontal scroll at ' + w + 'px', m.sw <= m.iw + 2, JSON.stringify(m)); if (w === 1280 || w === 1024) await shot(pg, '02-dashboard-' + w); }
  await pg.setViewportSize({ width: 1440, height: 900 });
  // ---- viewer ----
  const pgV = await open(view); await go(pgV, D, '#dd-kpis .kcard'); await pgV.waitForSelector('#dd-packed');
  check('Viewer can read the dashboard but sees no Dispatch buttons or New Dispatch Entry', (await pgV.locator('#dd-packed a.btn').count()) === 0 && (await pgV.locator('#dd-new').count()) === 0 && (await pgV.locator('#dd-parties a.btn').count()) === 0);
  // ---- phone ----
  const pgM = await open(stores, 390); await go(pgM, D, '#dd-kpis .kcard'); await pgM.waitForSelector('#dd-packed'); await wait(pgM, 400);
  check('Phone: no page-level horizontal scroll, KPI cards stack, filters collapse behind a toggle', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2 && new Set([...document.querySelectorAll('#dd-kpis .kcard')].map((c) => Math.round(c.getBoundingClientRect().left))).size === 1) && await pgM.evaluate(() => document.querySelector('#dd-fb').hidden === true));
  check('Backend refuses unknown status / trend values', t.call('disp.dash', { status: 'Shipped' }, t.adminTok).error.code === 'VALIDATION' && t.call('disp.dash', { tmetric: 'weight' }, t.adminTok).error.code === 'VALIDATION');
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 300));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
