/* Browser checks for the redesigned Order-Wise Dispatch Status: header, four KPIs, filter bar, status doughnut, progress by order, table with totals footer, drawer history, Excel, read-only, responsiveness.
   node tests/dispatch-orders-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-dispatch-orders'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const TODAY = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8144), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); ['store@vgs.test', 'view@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' }), c3 = t.mkCust({ customer_name: 'Gamma Fans' });
  const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]);
  const O2 = mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)]);
  const O3 = mk(c3, 'VGS-7400', 'Dura', [pad('Back', 750, 500, 100, 12)]);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores).entry_id;
  cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40)]);
  cut({ purpose: 'Sales Order', order_id: O3 }, [Z('Back', 750, 500, 100, 12)]);
  const OB = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12, config_id: '' };
  const mkp = (sid, ci, pcs) => { const src = t.ok('pack.source', { type: 'Sales Order', id: sid }, stores), l = src.lines[ci];
    const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: 'Sales Order', source_id: sid, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.entry_id; };
  const A = mkp(O1, 0, 30), P3 = mkp(O3, 0, 12);
  [A, P3].forEach((id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, stores));
  const disp = (order, entry, cartons) => t.ok('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: order, dispatch_date: TODAY, transport: { vehicle_no: 'HR55 AB 1234', transporter: 'Shree', driver_name: 'R', driver_mobile: '9876543210', lr_gr_no: 'L1', invoice_no: 'I1', challan_no: 'C1', transport_mode: 'Road', remarks: '' }, lines: [{ packing_detail_id: t.ok('pack.get', { entry_id: entry }, stores).details[0].packing_detail_id, full_cartons: cartons, partial_cartons: 0 }] }, stores);
  const dsp1 = disp(O1, A, 2), dsp3 = disp(O3, P3, 1);
  const D1 = dsp1.dispatch_id || (dsp1.dispatch && dsp1.dispatch.dispatch_id);
  const before = snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details', 'Dispatch_Entries', 'Packing_Dispatch_Lines', 'FG_Stock_Movements', 'FG_Adjustments']);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kv = async (pg, sel) => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const rows = async (pg, sel) => (await pg.locator(sel + ' tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | '))));
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || '.kcard'); await pg.waitForTimeout(400); };
  const wait = (p, ms) => p.waitForTimeout(ms), H = 'dispatch/orders';

  const pg = await open(stores); await go(pg, H, '#do-kpis .kcard'); await pg.waitForSelector('#do-reg table');
  check('Header: title, subtitle, Export Excel and Refresh', /Order-Wise Dispatch Status/.test(await txt(pg, '.page-head')) && /Track dispatch progress of every Sales Order/.test(await txt(pg, '.page-head')) && (await pg.locator('#do-xlsx').count()) === 1 && (await pg.locator('#do-refresh').count()) === 1);
  const lab = (await pg.locator('#do-kpis .dl').allTextContents()).map((x) => x.trim()), k = await kv(pg, '#do-kpis');
  check('Four KPI cards: 3 orders, 1 pending, 1 partial, 1 full', JSON.stringify(lab) === JSON.stringify(['Sales Orders', 'Pending Dispatch', 'Partially Dispatched', 'Fully Dispatched']) && JSON.stringify(k) === JSON.stringify(['3', '1', '1', '1']), lab.join('|') + ' ' + k.join());
  check('Four KPI cards are equal width', await pg.evaluate(() => { const w = [...document.querySelectorAll('#do-kpis .kcard')].map((c) => Math.round(c.getBoundingClientRect().width)); return w.length === 4 && Math.max(...w) - Math.min(...w) <= 2; }));
  check('Layout order: KPIs, one filter row, two-column overview, table', await pg.evaluate(() => { const y = (s) => document.querySelector(s).getBoundingClientRect().top, a = document.querySelectorAll('#do-an .panel'); return y('#do-kpis') < y('#do-f') && y('#do-f') < y('#do-an') && y('#do-an') < y('#do-reg') && a.length === 2 && Math.abs(a[0].getBoundingClientRect().top - a[1].getBoundingClientRect().top) < 4; }));
  check('Filter bar is one row on desktop with Clear and Apply', await pg.evaluate(() => { const f = [...document.querySelectorAll('#do-f .f')].map((e) => Math.round(e.getBoundingClientRect().top)); return f.length === 7 && Math.max(...f) - Math.min(...f) <= 4; }) && (await pg.locator('#of-apply').count()) === 1 && (await pg.locator('#of-clear').count()) === 1);
  const leg = await txt(pg, '.dc-leg');
  check('Doughnut: total 3 in the centre, counts and percentages in the legend', /3\s*Orders/.test(await txt(pg, '.dc-donut')) && /Pending Dispatch\s*1\s*\(33\.33%\)/.test(leg) && /Partially Dispatched\s*1\s*\(33\.33%\)/.test(leg) && /Fully Dispatched\s*1\s*\(33\.33%\)/.test(leg), leg);
  const prog = await pg.locator('#do-prog li').evaluateAll((l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  check('Progress by order lists only open orders, most pending first, with %, dispatched and remaining', prog.length === 2 && prog[0].indexOf(O1) === 0 && /17\.1%/.test(prog[0]) && /24 dispatched/.test(prog[0]) && /116 remaining/.test(prog[0]) && prog[1].indexOf(O2) === 0 && /0% /.test(prog[1] + ' ') && /20 remaining/.test(prog[1]), prog.join(' || '));
  check('No View All button while there are 8 or fewer open orders', (await pg.locator('#do-all').count()) === 0);
  const head = (await pg.locator('#do-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Table has the asked columns, SO IDs clickable, View Details action', JSON.stringify(head) === JSON.stringify(['Sales Order ID', 'Ordered By / Party', 'Deliver To / Consignee', 'Delivery City', 'Ordered Qty', 'Packed Qty', 'Dispatched Qty', 'Balance Pending', 'Dispatch Completion %', 'Current Status', 'Action']) && (await pg.locator('#do-reg tbody a[data-so]').count()) === 3 && /View Details/.test(await txt(pg, '#do-reg tbody button')), head.join('|'));
  const rO1 = (await rows(pg, '#do-reg')).filter((x) => x.indexOf(O1) >= 0)[0], rO3 = (await rows(pg, '#do-reg')).filter((x) => x.indexOf(O3) >= 0)[0];
  check('Multi-size order: 140 ordered, 30 packed, 24 dispatched, 116 pending, Partially Dispatched', /140 \| 30 \| 24 \| 116/.test(rO1.replace(/,/g, '')) && /Partially Dispatched/.test(rO1), rO1);
  check('Single-size order fully dispatched: 12/12, 100%', /12 \| 12 \| 12 \| 0/.test(rO3.replace(/,/g, '')) && /Fully Dispatched/.test(rO3) && /100%/.test(rO3), rO3);
  const foot = await pg.locator('#do-reg tfoot tr').evaluate((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()));
  check('Totals footer adds the quantities (172 / 42 / 36 / 136) and calculates the percentage from them (20.93%), not by adding percentages', foot[4] === '172' && foot[5] === '42' && foot[6] === '36' && foot[7] === '136' && /20\.93% overall/.test(foot[8]), foot.join(' | '));
  check('Alignment: numbers right, status centred, text left', await pg.evaluate(() => { const r = document.querySelector('#do-reg tbody tr'), c = (i) => getComputedStyle(r.cells[i]).textAlign; return c(4) === 'right' && c(7) === 'right' && c(9) === 'center' && c(0) === 'left'; }));
  await shot(pg, '01-desktop');
  // sorting
  await pg.click('#do-reg thead th:has-text("Ordered Qty")'); await wait(pg, 200); const asc = (await rows(pg, '#do-reg')).map((r) => Number(r.split(' | ')[4].replace(/,/g, '')));
  check('Sorting by Ordered Qty orders the table', asc.join() === [12, 20, 140].join() || asc.join() === [140, 20, 12].join(), asc.join());
  // filters
  await pg.selectOption('#of-s', 'Fully Dispatched'); await wait(pg, 500);
  check('Status filter narrows the table to 1, KPIs and doughnut keep showing the whole picture', (await rows(pg, '#do-reg')).length === 1 && JSON.stringify(await kv(pg, '#do-kpis')) === JSON.stringify(['3', '1', '1', '1']) && /Fully Dispatched/.test((await rows(pg, '#do-reg'))[0]));
  await pg.click('#of-clear'); await wait(pg, 500); check('Clear Filters restores every order', (await rows(pg, '#do-reg')).length === 3 && (await pg.inputValue('#of-o')) === '');
  await pg.fill('#of-p', 'Beta'); await pg.click('#of-apply'); await wait(pg, 500);
  const kb = await kv(pg, '#do-kpis'); check('Party search + Apply: only Beta; KPIs and doughnut follow the filtered set (1 order, 1 pending)', (await rows(pg, '#do-reg')).length === 1 && JSON.stringify(kb) === JSON.stringify(['1', '1', '0', '0']) && /1\s*Order/.test(await txt(pg, '.dc-donut')), kb.join());
  await pg.click('#of-clear'); await wait(pg, 400);
  await pg.fill('#of-o', O1.slice(-4)); await wait(pg, 600); check('Sales Order ID search', (await rows(pg, '#do-reg')).length === 1); await pg.click('#of-clear'); await wait(pg, 400);
  await pg.fill('#of-l', 'Sonipat'); await wait(pg, 600); check('Consignee / City search matches the city', (await rows(pg, '#do-reg')).length >= 1); await pg.click('#of-clear'); await wait(pg, 400);
  await pg.fill('#of-a', day(5)); await pg.dispatchEvent('#of-a', 'change'); await wait(pg, 500);
  check('Future From date: no order, informative empty table, zero doughnut', (await rows(pg, '#do-reg')).length === 0 && /No order matches these filters/.test(await txt(pg, '#do-reg')) && /0\s*Orders/.test(await txt(pg, '.dc-donut')) && /Nothing to show|No Sales Order to show/.test(await txt(pg, '#do-an')));
  await pg.fill('#of-b', day(-9)); await pg.dispatchEvent('#of-b', 'change'); await wait(pg, 300); check('From later than To is refused in words', /cannot be later/.test(await txt(pg, '#of-err')));
  await pg.click('#of-clear'); await wait(pg, 500);
  // drawer
  await pg.locator('#do-reg button[data-so="' + O1 + '"]').click(); await pg.waitForSelector('.drawer .cut-sizes tbody tr'); await wait(pg, 300);
  const dh = (await pg.locator('.drawer .cut-sizes thead th').allTextContents()).map((x) => x.trim()), dr = await pg.locator('.drawer .cut-sizes tbody tr').evaluateAll((trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ').trim())), dt = await txt(pg, '.drawer');
  check('Drawer: model-wise and size-wise ordered / packed / dispatched / pending', dh[0] === 'Model' && dr.length === 2 && dr.every((r) => /VGS-7200/.test(r)) && /100 30 24 76/.test(dr.join(' ').replace(/,/g, '')) && /40 0 0 40/.test(dr.join(' ').replace(/,/g, '')), dh.join('|') + ' / ' + dr.join(' ## '));
  check('Drawer: customer, delivery, dispatch history with ID, date and vehicle', /Alpha Coolers/.test(dt) && dt.indexOf(D1) >= 0 && /HR55AB1234|HR55 AB 1234/.test(dt) && /Dispatch history \(1\)/.test(dt), dt.slice(0, 300));
  await shot(pg, '02-drawer'); await pg.keyboard.press('Escape'); await wait(pg, 200);
  await pg.locator('#do-prog a[data-so="' + O2 + '"]').click(); await pg.waitForSelector('.drawer .cut-sizes tbody tr'); check('Progress-chart order IDs open the same detail drawer', /No dispatch|Dispatch history \(0\)/.test(await txt(pg, '.drawer'))); await pg.keyboard.press('Escape'); await wait(pg, 200);
  // excel
  await pg.fill('#of-p', 'Alpha'); await wait(pg, 600);
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#do-xlsx')]); const xf = path.join(SHOTS, 'order-wise.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); out = {'sheets': wb.sheetnames}
for n in wb.sheetnames: out[n] = [[c.value for c in r] for r in wb[n].iter_rows()]
print(json.dumps(out))`, xf], { encoding: 'utf8' }); let XL = {}; try { XL = JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); }
  check('Excel: Summary, Orders, Size-wise sheets', JSON.stringify(XL.sheets) === JSON.stringify(['Summary', 'Orders', 'Size-wise']), JSON.stringify(XL.sheets));
  check('Excel Orders sheet holds only the filtered order (Alpha) plus a total row, with its dispatch ID', (XL.Orders || []).length === 3 && XL.Orders[1][0] === O1 && XL.Orders[1][7] === 24 && XL.Orders[1][12].indexOf(D1) >= 0 && XL.Orders[2][0] === 'Total' && XL.Orders[2][8] === 116, JSON.stringify(XL.Orders));
  check('Excel Size-wise sheet has one row per pad size of that order; Summary shows the filter', (XL['Size-wise'] || []).length === 3 && JSON.stringify(XL.Summary).indexOf('Party: Alpha') >= 0);
  await pg.click('#of-clear'); await wait(pg, 400);
  check('Viewing, filtering, sorting, opening details and exporting wrote nothing', snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Packing_Entries', 'Packing_Entry_Details', 'Dispatch_Entries', 'Packing_Dispatch_Lines', 'FG_Stock_Movements', 'FG_Adjustments']) === before);
  // live update: another dispatch of the remaining Side lines is not possible (none packed); cancel dsp3 -> order drops back
  t.ok('disp.cancel', { dispatch_id: dsp3.dispatch_id || (dsp3.dispatch && dsp3.dispatch.dispatch_id), reason: 'Test reversal', request_id: t.rid() }, stores);
  await pg.click('#do-refresh'); await wait(pg, 600); const k2 = await kv(pg, '#do-kpis'), r3 = (await rows(pg, '#do-reg')).filter((x) => x.indexOf(O3) >= 0)[0];
  check('After the dispatch is cancelled, Refresh puts the order back to Pending (cancelled dispatch no longer counts)', JSON.stringify(k2) === JSON.stringify(['3', '2', '1', '0']) && /Pending Dispatch/.test(r3) && /12 \| 12 \| 0 \| 12/.test(r3.replace(/,/g, '')), k2.join() + ' ' + r3);
  // viewer
  const pgV = await open(view); await go(pgV, H, '#do-kpis .kcard'); await pgV.waitForSelector('#do-reg table'); await pgV.locator('#do-reg button[data-so="' + O1 + '"]').click(); await pgV.waitForSelector('.drawer .cut-sizes tbody tr');
  check('Viewer can read the screen and the drawer but gets no dispatch buttons', (await pgV.locator('.drawer .dr-act-row').count()) === 0 && (await pgV.locator('#do-reg tbody tr').count()) === 3);
  // responsive
  for (const w of [1024, 768, 390]) { const q = await open(stores, w); await go(q, H, '#do-kpis .kcard'); await q.waitForSelector('#do-reg table'); await wait(q, 300);
    check(w + 'px: no page-level horizontal scroll, panels not clipped', await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2 && [...document.querySelectorAll('.panel')].every((p) => p.getBoundingClientRect().right <= window.innerWidth + 2))); await shot(q, 'w' + w); }
  check('Backend refuses unknown status', t.call('disp.orders', { status: 'Shipped' }, t.adminTok).error.code === 'VALIDATION');
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 300));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
