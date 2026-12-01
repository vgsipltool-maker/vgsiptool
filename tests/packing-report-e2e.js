/* Browser checks for the redesigned Packing Report: layout, KPIs, Customer/Model filters, Group By (no double counting), trend chart, Columns control, table search, empty state, exports, read-only. node tests/packing-report-e2e.js [shots] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-packing-report'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const num = (s) => Number(String(s).replace(/[^0-9.\-]/g, ''));

(async () => {
  const s = await start(8197), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'); clear('store@vgs.test');
  const ca = t.mkCust({ customer_name: 'Alpha Coolers' }), cb = t.mkCust({ customer_name: 'Beta Industries' });
  const P = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (cust, models) => t.ok('orders.create', { order: orderPayload(cust.customer_id, { models: models.map((m) => ({ model_name: m[0], resin_type: 'Dura', color: 'Green', pads: m[1] })) }), request_id: t.rid() }, t.adminTok).order.order_id;
  const OA = mk(ca, [['CT-500', [P('Back', 750, 500, 100, 120), P('Side', 500, 400, 100, 60)]]]);
  const OB = mk(cb, [['AB-750', [P('Back', 1000, 500, 100, 24)]]]);
  const OD = mk(ca, [['CT-500', [P('Back', 600, 400, 100, 24)]], ['CT-900', [P('Side', 300, 300, 30, 24)]]]);       // ONE packing entry will carry two models
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (order, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: day(-1), purpose: order ? 'Sales Order' : 'Stock', order_id: order || '', flute: 'EB', remarks: '' }, sizes }, stores).entry_id;
  cut(OA, [Z('Back', 750, 500, 100, 120), Z('Side', 500, 400, 100, 60)]); cut(OB, [Z('Back', 1000, 500, 100, 24)]); cut(OD, [Z('Back', 600, 400, 100, 24), Z('Side', 300, 300, 30, 24)]); const CS = cut('', [Z('Back', 300, 300, 30, 24)]);
  const OBX = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12 };
  const pk = (type, id, lines, date) => { const src = t.ok('pack.source', { type, id }, stores); return t.ok('pack.save', { request_id: t.rid(), header: { packing_date: date || day(0), source_type: type, source_id: id, remarks: lines.rem || '' }, submit: true, lines: lines.map((l) => ({ source_line_id: src.lines.find((x) => x.component === l[0]).source_line_id, packed_pcs: l[1], outbox: OBX })) }, stores).entry_id; };
  const E1 = pk('Sales Order', OA, [['Back', 120]]), E2 = pk('Sales Order', OA, [['Side', 36]]), EB = pk('Sales Order', OB, [['Back', 24]]), ED = pk('Sales Order', OD, [['Back', 24], ['Side', 24]]), ES = pk('Daily Production', CS, [['Back', 24]]);
  const snap = () => JSON.stringify(['Packing_Entries', 'Packing_Entry_Details', 'Packing_Dispatch_Lines', 'Sales_Orders', 'Customers'].map((n) => t.sheet(n).grid));
  const before = snap();

  const browser = await chromium.launch(); const errs = [];
  const open = async (w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, t.adminTok);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const kv = async (pg) => (await pg.locator('#rp-kpis .dq b').allTextContents()).map(num);
  const rows = async (pg, sel) => pg.locator(sel + ' tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | ')));
  const go = async (pg) => { await pg.goto(s.url + '/exec#pack/report'); await pg.waitForSelector('#rp-kpis'); await pg.waitForTimeout(300); };
  const wait = (pg, ms = 500) => pg.waitForTimeout(ms);
  const api = (p) => t.ok('pack.rpt', p, t.adminTok);
  const W = { mode: 'weekly', date: day(0) };

  const pg = await open(); await go(pg);
  // today's packing entries are all dated today → Daily is the default period
  const D = api({ mode: 'daily', date: day(0) });
  const lay = await pg.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), h1 = r('.page-head h1'), ac = r('.page-head .actions'), cards = [...document.querySelectorAll('#rp-kpis .kcard')].map((x) => x.getBoundingClientRect().top), two = [...document.querySelectorAll('.pr-two > .panel')].map((x) => x.getBoundingClientRect()), fl = [...document.querySelectorAll('#rp-f input, #rp-f select')].map((x) => Math.round(x.getBoundingClientRect().top)), reg = r('.pr-regp'), pgw = r('.pr-top');
    return { head: ac.top < h1.bottom + 40 && ac.left > h1.right, cards: new Set(cards.map(Math.round)).size === 1 && cards.length === 4, two: two.length === 2 && Math.abs(two[0].top - two[1].top) < 4 && two[0].right <= two[1].left + 1, fl: new Set(fl).size === 1, regFull: reg.width >= pgw.width - 2, pageFit: document.documentElement.scrollWidth <= window.innerWidth + 1 }; });
  check('Header: title with Export Excel, Export CSV and Print Report in one band', lay.head && (await pg.locator('.page-head .actions button').allTextContents()).map((x) => x.trim()).join('|') === 'Export Excel|Export CSV|Print Report');
  check('Period tabs and the filter row (Source, Group By, Customer / Party, Model, Search, Clear, Apply) on one baseline', (await pg.locator('#rp-tabs button').count()) === 4 && lay.fl && (await pg.locator('#rp-f label').allTextContents()).map((x) => x.trim()).filter(Boolean).join('|') === 'Source|Group By|Customer / Party|Model|Search' && (await pg.locator('#rp-clear, #rp-apply').allTextContents()).join('|') === 'Clear Filters|Apply Filters');
  check('Four KPI cards in one row; trend and grouped summary side by side; register full width; page never overflows', lay.cards && lay.two && lay.regFull && lay.pageFit && (await pg.locator('#rp-kpis .po-ic').count()) === 4, JSON.stringify(lay));
  // ---- numbers: all five packing entries are today's ----
  let k = await kv(pg);
  check('KPIs equal the backend and the entry list (pads, pad CBM, outboxes, outbox CBM)', k[0] === D.kpi.pads && k[2] === D.kpi.outboxes && Math.abs(k[1] - D.kpi.pad_cbm) < 0.006 && Math.abs(k[3] - D.kpi.outbox_cbm) < 0.006 && D.kpi.pads === 120 + 36 + 24 + 48 + 24 && D.kpi.entries === 5, k.join() + ' ' + JSON.stringify(D.kpi));
  check('Unique packing entries shown under the pads card (the 2-model entry counts once)', /5 packing entries/.test(await txt(pg, '#rp-kpis .kcard')) && /5 packing entries/.test(await txt(pg, '#rp-range')));
  check('CBM everywhere is two decimals; pieces and cartons whole numbers', (await pg.locator('#rp-kpis .dq b').nth(1).textContent()).trim().split('.')[1].length === 2 && (await pg.locator('#rp-reg td.num').allTextContents()).every((x) => /^[\d,]+(\.\d{2})?$/.test(x.trim())));
  const rhead = (await pg.locator('#rp-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Register: the 12 main columns of the brief, one line per pad size (6 lines for 5 entries)', JSON.stringify(rhead) === JSON.stringify(['Packing Entry ID', 'Packing Date', 'Source Type', 'Source ID', 'Customer / Party', 'Model', 'Pad Type', 'Pad Size (L × W × T mm)', 'Packed Pieces', 'Outboxes', 'Pad CBM', 'Outbox CBM']) && (await rows(pg, '#rp-reg')).length === 6, rhead.join('|') + ' / ' + (await rows(pg, '#rp-reg')).length);
  const r1 = (await rows(pg, '#rp-reg')).filter((x) => x.indexOf(E1) >= 0)[0] || '';
  check('A register line carries entry, date, source, customer, MODEL and pad type', new RegExp(E1).test(r1) && /Sales Order/.test(r1) && /Alpha Coolers/.test(r1) && /CT-500/.test(r1) && /Back/.test(r1) && /750 × 500 × 100/.test(r1), r1);
  const tot = await txt(pg, '#rp-reg tfoot'); check('Register total row equals the KPI cards', new RegExp('Total').test(tot) && tot.indexOf('252') >= 0 && num(await txt(pg, '#rp-reg tfoot td:nth-last-child(2)')) > 0, tot);
  await shot(pg, '01-daily'); await pg.locator('.pr-two').screenshot({ path: path.join(SHOTS, '01b-trend-summary.png') });
  // ---- trend chart ----
  check('Trend: one bar per packing entry in a daily report, with a labelled y-axis and value labels', (await pg.locator('#rp-chart .pr-bar').count()) === 5 && (await pg.locator('#rp-chart .pr-yl').count()) === 5 && (await pg.locator('#rp-chart .pr-vl').count()) === 5);
  const tall = Math.max(...(D.chart.buckets.map((b) => b.pads))); check('Tallest bar value equals the biggest entry (120 pads)', tall === 120 && (await pg.locator('#rp-chart .pr-vl').allTextContents()).map(num).includes(120));
  await pg.click('#rp-metric button[data-k="outbox_cbm"]'); await wait(pg, 150);
  check('Metric switch to Outbox CBM redraws with two-decimal axis labels and the right caption', /Outbox CBM/.test(await txt(pg, '#rp-chart .pk-unit')) && (await pg.locator('#rp-chart .pr-yl').allTextContents()).every((x) => /\.\d{2}$/.test(x.trim())));
  await pg.click('#rp-metric button[data-k="pads"]');
  // ---- grouped summary never double counts ----
  const grp = async () => { const rs = await pg.locator('#rp-gt tbody tr').all(); let p = 0, o = 0, e = 0; for (const r of rs) { const c = await r.locator('td').allTextContents(); e += num(c[1]); p += num(c[2]); o += num(c[4]); } const ft = (await pg.locator('#rp-gt tfoot td').allTextContents()).map(num); return { p, o, e, n: rs.length, ft }; };
  const sums = {}; let ok = true;
  for (const g of ['date', 'party', 'order', 'model', 'source', 'size']) { await pg.selectOption('#rp-grp', g); await wait(pg, 400); const r = await grp(); sums[g] = r; if (r.p !== k[0] || r.o !== k[2] || r.ft[1] !== 5 || r.ft[2] !== k[0]) ok = false; }
  check('Every Group By adds to the KPI totals, and the total row counts each packing entry once', ok, JSON.stringify(sums));
  check('Customer Wise: Alpha and Beta; Model Wise: CT-500, CT-900, AB-750 and the stock packing has no model', sums.party.n === 3 && sums.model.n === 4, JSON.stringify([sums.party.n, sums.model.n]));
  check('Model Wise: the entry holding two models appears in both groups (entries column sums to 6), yet the total shows 5', sums.model.e === 6 && sums.model.ft[1] === 5);
  await pg.selectOption('#rp-grp', 'model'); await wait(pg, 300); check('The note explaining multi-group entries is shown when groups overlap', /counts every entry once/.test(await txt(pg, '.pr-note')));
  await pg.selectOption('#rp-grp', 'order'); await wait(pg, 300); const ord = (await rows(pg, '#rp-gt')).join('~'); check('Sales Order Wise lists each order plus "Stock / no order"', ord.indexOf(OA) >= 0 && ord.indexOf(OB) >= 0 && ord.indexOf(OD) >= 0 && /Stock \/ no order/.test(ord));
  await pg.selectOption('#rp-grp', 'date'); await wait(pg, 300);
  // ---- Customer / Model filters work together and drive KPIs, chart, groups, register ----
  check('Customer and Model dropdowns list the real customers and models', (await pg.locator('#rp-party option').allTextContents()).join('|') === 'All Customers|Alpha Coolers|Beta Industries' && (await pg.locator('#rp-model option').allTextContents()).join('|') === 'All Models|AB-750|CT-500|CT-900');
  await pg.selectOption('#rp-party', 'Alpha Coolers'); await wait(pg); k = await kv(pg); let X = api({ mode: 'daily', date: day(0), party: 'Alpha Coolers' });
  check('Customer filter: Alpha only (E1, E2 and the 2-model entry = 204 pads), register and chart follow', k[0] === 204 && X.kpi.pads === 204 && (await rows(pg, '#rp-reg')).length === 4 && (await pg.locator('#rp-chart .pr-bar').count()) === 3, k.join());
  await pg.selectOption('#rp-model', 'CT-900'); await wait(pg); k = await kv(pg); X = api({ mode: 'daily', date: day(0), party: 'Alpha Coolers', model: 'CT-900' });
  check('Customer + Model together: only the CT-900 line of the 2-model entry (24 pads, 2 outboxes), entry counted once', k[0] === 24 && k[2] === 2 && X.kpi.entries === 1 && (await rows(pg, '#rp-reg')).length === 1 && /1 packing entry/.test(await txt(pg, '#rp-range')), k.join());
  await pg.selectOption('#rp-party', 'Beta Industries'); await wait(pg);
  check('A customer + model combination with no packing shows the empty state, not a blank chart', /No packing was recorded for the selected period/.test(await txt(pg, '#rp-body .empty')) && (await pg.locator('#rp-chart').count()) === 0 && (await pg.locator('#rp-xlsx').isDisabled()) && (await pg.locator('#rp-e-clear').count()) === 1);
  await shot(pg, '02-empty');
  await pg.click('#rp-e-clear'); await wait(pg); k = await kv(pg);
  check('Clear Filters from the empty state restores everything (customer, model, search, grouping)', k[0] === D.kpi.pads && (await pg.locator('#rp-party').inputValue()) === '' && (await pg.locator('#rp-model').inputValue()) === '' && (await pg.locator('#rp-grp').inputValue()) === 'date');
  // ---- search + Apply Filters ----
  await pg.fill('#rp-q', EB); await pg.click('#rp-apply'); await wait(pg); k = await kv(pg);
  check('Apply Filters applies the search (Packing Entry ID)', k[0] === 24 && (await rows(pg, '#rp-reg')).length === 1);
  await pg.fill('#rp-q', OD); await pg.press('#rp-q', 'Enter'); await wait(pg); k = await kv(pg);
  check('Enter applies a Sales Order ID search (2 lines, 48 pads)', k[0] === 48 && (await rows(pg, '#rp-reg')).length === 2);
  await pg.click('#rp-clear'); await wait(pg);
  // ---- table-only search ----
  await pg.fill('#rp-rq', 'CT-500'); await wait(pg, 400); k = await kv(pg);
  check('Search in the table narrows only the table (count "n of m lines"); cards and totals stay the whole report', /of 6 lines/.test(await txt(pg, '#rp-count')) && (await rows(pg, '#rp-reg')).length === 3 && k[0] === D.kpi.pads && /filtered lines/.test(await txt(pg, '#rp-reg tfoot')));
  await pg.fill('#rp-rq', 'zzz'); await wait(pg, 400); check('Table search with no match says so, without hiding the report', /No lines match the table search/.test(await txt(pg, '#rp-reg')) && (await pg.locator('#rp-kpis').count()) === 1);
  await pg.fill('#rp-rq', ''); await wait(pg, 400);
  // ---- Columns control ----
  await pg.click('#rp-cols .cc-b'); const menu = (await pg.locator('#rp-cols .cc-i').allTextContents()).map((x) => x.trim());
  check('Columns menu lists every register column (including the optional Resin, Flute, Outbox Size, Pads per Outbox, Remarks)', menu.length === 25 && ['Sales Order ID', 'Resin', 'Flute', 'Outbox Size (L × W × H mm)', 'Pads per Outbox', 'Remarks', 'Packing Status'].every((x) => menu.indexOf(x) >= 0), menu.length + '');
  await pg.uncheck('[data-cc="source_type"]'); await pg.check('[data-cc="flute"]'); await pg.check('[data-cc="outbox_dims"]'); await wait(pg, 200);
  const h2 = (await pg.locator('#rp-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Hiding and showing columns redraws the register (menu stays open, totals keep their columns)', h2.indexOf('Source Type') < 0 && h2.indexOf('Flute') >= 0 && h2.indexOf('Outbox Size (L × W × H mm)') >= 0 && (await pg.locator('#rp-cols .cc-menu').isVisible()) && /\d/.test(await txt(pg, '#rp-reg tfoot')));
  await pg.locator('#rp-cols .cc-i input').evaluateAll((els) => els.forEach((e) => { if (e.checked) e.click(); })); await wait(pg, 200);
  check('At least one column always stays visible', (await pg.locator('#rp-reg thead th').count()) === 1);
  await pg.click('#rp-cols .cc-all'); await wait(pg, 200); check('Show all columns brings back all 25', (await pg.locator('#rp-reg thead th').count()) === 25);
  await pg.click('h1'); check('Clicking elsewhere closes the menu', !(await pg.locator('#rp-cols .cc-menu').isVisible()));
  // restore defaults for the next checks
  await pg.click('#rp-cols .cc-b'); await pg.uncheck('[data-cc="order_id"]'); for (const key of ['length_mm', 'width_mm', 'thickness_mm', 'resin', 'flute', 'gsm', 'outbox_dims', 'pads_per_outbox', 'full_outboxes', 'partial_pads', 'remarks', 'status']) await pg.uncheck('[data-cc="' + key + '"]'); await pg.click('h1'); await wait(pg, 200);
  // ---- pagination ----
  await pg.selectOption('#rp-reg [data-per]', '10'); check('Pagination and rows per page', /Showing 1–6 of 6 lines/.test(await txt(pg, '#rp-reg .pager')) && (await pg.locator('#rp-reg [data-per] option').allTextContents()).join() === '10,25,50,100');
  // ---- weekly / sticky header / grouping persistence ----
  await pg.click('#rp-tabs button[data-m="weekly"]'); await pg.waitForSelector('#rp-d'); await wait(pg); const Wk = api(W);
  check('Weekly: Monday–Sunday range text and totals match the backend', /Weekly Report/.test(await txt(pg, '#rp-range')) && (await kv(pg))[0] === Wk.kpi.pads);
  check('Register header is sticky and the table scrolls inside its own panel', await pg.evaluate(() => getComputedStyle(document.querySelector('#rp-reg thead th')).position === 'sticky' && document.documentElement.scrollWidth <= window.innerWidth + 1));
  await pg.click('#rp-tabs button[data-m="daily"]'); await pg.waitForSelector('#rp-d'); await wait(pg);

  // ---- exports reconcile with the screen ----
  await pg.selectOption('#rp-party', 'Alpha Coolers'); await pg.selectOption('#rp-grp', 'model'); await wait(pg); k = await kv(pg); const nrows = (await rows(pg, '#rp-reg')).length;
  const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#rp-csv')]); const csv = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, ''), lines = csv.split('\n'), ri = lines.indexOf('DETAILED PACKING REGISTER'), reg = lines.slice(ri + 2).filter((l) => l.trim());
  check('CSV: carries period and filters (Customer, Model, Group By), the same totals, every register line, CBM to 2 decimals', /Customer \/ Party,Alpha Coolers/.test(csv) && /Group By,Model Wise/.test(csv) && reg.length === nrows && new RegExp('Total Packed Pads,' + k[0] + '\\b').test(csv) && /Pad CBM,\d+\.\d{2}\r?\n/.test(csv) && /^Packing Entry ID,Packing Date,Source Type,Source ID,Sales Order ID,Customer \/ Party,Model,Pad Type,Pad Length/.test(lines[ri + 1]), lines[ri + 1]);
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#rp-xlsx')]); const xf = path.join(SHOTS, 'packing-report.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); out = {'sheets': wb.sheetnames}
out['summary'] = [[c.value for c in r] for r in wb['Report Summary'].iter_rows()]
out['group'] = [[c.value for c in r] for r in wb['Grouped Summary'].iter_rows()]
r = wb['Detailed Packing Register']; out['reg'] = [[c.value for c in row] for row in r.iter_rows()]; out['fmt'] = r['Q2'].number_format; out['gfmt'] = wb['Grouped Summary']['D2'].number_format
print(json.dumps(out))`, xf], { encoding: 'utf8' }); let XL = {}; try { XL = JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); }
  const hdr = (XL.reg || [[]])[0];
  check('Excel: Summary, Grouped and Register sheets; filters and totals in the summary; 0.00 number format', JSON.stringify(XL.sheets) === JSON.stringify(['Report Summary', 'Grouped Summary', 'Detailed Packing Register']) && JSON.stringify(XL.summary).indexOf('Alpha Coolers') >= 0 && (XL.summary || []).some((r) => r[0] === 'Total Packed Pads' && r[1] === k[0]) && XL.fmt === '0.00' && XL.gfmt === '0.00');
  check('Excel register has the Model and Pad Type columns, one row per line, a Total row equal to the screen', hdr.indexOf('Model') === 6 && hdr.indexOf('Pad Type') === 7 && (XL.reg || []).length - 2 === nrows && (XL.reg || []).slice(-1)[0][14] === k[0] && (XL.reg || []).slice(1, -1).every((r) => typeof r[16] === 'number'));
  check('Excel grouped total counts each entry once and equals the KPI totals', (XL.group || []).some((r) => r[0] === 'Total' && r[1] === 3 && r[2] === k[0]) && (XL.group || []).slice(1, -1).reduce((a, r) => a + r[1], 0) >= 3);
  await pg.evaluate(() => { window.__prints = []; window.print = () => { window.__prints.push(document.querySelector('#printroot').innerText); }; }); await pg.click('#rp-print'); await wait(pg, 300);
  const pr = await pg.evaluate(() => window.__prints[0] || ''); check('Print Report: company, period, applied filters, KPI summary, grouped results and register', /Packing Report/.test(pr) && /Alpha Coolers/.test(pr) && /Model Wise/.test(pr) && /Total Packed Pads/.test(pr) && /Grouped summary/i.test(pr) && /Detailed packing register/i.test(pr));
  check('Viewing, filtering and exporting wrote nothing (packing, sales and customer sheets are unchanged)', before === snap());
  check('Backend refuses an unknown Group By and an unknown source', t.call('pack.rpt', { mode: 'daily', group_by: 'colour' }, t.adminTok).error.code === 'VALIDATION' && t.call('pack.rpt', { mode: 'daily', source_type: 'Dispatch' }, t.adminTok).error.code === 'VALIDATION');
  // ---- phone ----
  const pgM = await open(390); await go(pgM); await wait(pgM, 400);
  check('Phone: no page-level horizontal scroll; filters collapsed behind a toggle; KPI cards stack', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2 && document.querySelector('#rp-fb').hidden && new Set([...document.querySelectorAll('#rp-kpis .kcard')].map((c) => Math.round(c.getBoundingClientRect().left))).size === 1)); await shot(pgM, '03-phone');
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 300));
  await browser.close(); s.close && s.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
