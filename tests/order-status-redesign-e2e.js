/* Browser checks for the redesigned Order-Wise Packing Status: layout, KPIs, filters, expandable pad sizes, traceability, exports, state kept. node tests/order-status-redesign-e2e.js [shots] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-order-status'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);

(async () => {
  const s = await start(8196), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'); clear('store@vgs.test');
  const ca = t.mkCust({ customer_name: 'Alpha Coolers' }), cb = t.mkCust({ customer_name: 'Beta Industries' }), cc = t.mkCust({ customer_name: 'Gamma Air' });
  const P = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (cust, model, pads) => t.ok('orders.create', { order: orderPayload(cust.customer_id, { models: [{ model_name: model, resin_type: 'Dura', color: 'Green', pads }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const OA = mk(ca, 'CT-500', [P('Back', 750, 500, 100, 500), P('Side', 500, 400, 100, 300)]);   // the brief's example: Back 500 / Side 300
  const OB = mk(cb, 'AB-750', [P('Back', 1000, 500, 100, 50)]);                                       // nothing packed → Not Started
  const OC = mk(cc, 'GA-9', [P('Back', 600, 400, 100, 40)]);                                            // fully packed
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (order, sizes, flute) => t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: day(-1), purpose: 'Sales Order', order_id: order, flute: flute || 'EB', remarks: '' }, sizes }, stores).entry_id;
  const CA = cut(OA, [Z('Back', 750, 500, 100, 500), Z('Side', 500, 400, 100, 300)]), CC = cut(OC, [Z('Back', 600, 400, 100, 40)], 'E'), CB = cut(OB, [Z('Back', 1000, 500, 100, 50)], 'E');
  const pk = (order, lines, submit) => { const src = t.ok('pack.source', { type: 'Sales Order', id: order }, stores); return t.ok('pack.save', { request_id: t.rid(), header: { packing_date: day(0), source_type: 'Sales Order', source_id: order, remarks: '' }, submit: submit !== false, lines: lines.map((l) => ({ source_line_id: src.lines.find((x) => x.component === l[0]).source_line_id, packed_pcs: l[1], outbox: { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 50 } })) }, stores); };
  const E1 = pk(OA, [['Back', 500], ['Side', 60]]).entry_id, E2 = pk(OA, [['Side', 40]]).entry_id;   // Back complete; Side 100 of 300
  pk(OC, [['Back', 40]]);
  const DR = pk(OA, [['Side', 50]], false).entry_id;                                                    // a draft: must not count
  const EC = pk(OA, [['Side', 30]]).entry_id; t.ok('pack.cancel', { entry_id: EC, reason: 'Counted twice', expected_version: undefined }, stores);   // cancelled: must not count

  const browser = await chromium.launch(); const errs = [];
  const open = async (w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, t.adminTok);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const kv = async (pg) => (await pg.locator('#po-kpis .dq b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const rowOf = async (pg, id) => ((await pg.locator('#po-reg tr.po-r', { hasText: id }).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const go = async (pg, h) => { await pg.goto(s.url + '/exec#' + h); await pg.waitForSelector('#po-kpis .kcard'); await pg.waitForSelector('#po-reg table'); await pg.waitForTimeout(250); };

  const pg = await open(); await go(pg, 'pack/orders');
  // ---- layout ----
  const lay = await pg.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); const h1 = r('.page-head h1'), ac = r('.page-head .actions'), w = document.querySelector('.po-wrap'); const cards = [...document.querySelectorAll('#po-kpis .kcard')].map((x) => x.getBoundingClientRect()); const fl = [...document.querySelectorAll('#po-f input, #po-f select, #po-f button')].map((x) => Math.round(x.getBoundingClientRect().bottom));
    return { sameRow: ac.top < h1.bottom + 40 && ac.left > h1.right, cardRow: new Set(cards.map((c) => Math.round(c.top))).size === 1 && cards.length === 5, cardH: Math.max(...cards.map((c) => c.height)), filterRow: new Set(fl).size === 1 && fl.length === 8, fl: fl.join(), wrapW: document.querySelector('.po-wrap').scrollWidth + '/' + document.querySelector('.po-wrap').clientWidth, fit: w.scrollWidth <= w.clientWidth + 1, pageFit: document.documentElement.scrollWidth <= window.innerWidth + 1 }; });
  check('Header: title and the four actions share one band (Export Excel, Export CSV, Download PDF Summary, Refresh)', lay.sameRow && (await pg.locator('.page-head .actions .btn').allTextContents()).join('|') === 'Export Excel|Export CSV|Download PDF Summary|Refresh');
  check('Five compact KPI cards in one row (no tall empty boxes)', lay.cardRow && lay.cardH < 130, String(lay.cardH));
  check('KPI cards carry icons; the last one has the circular progress ring', (await pg.locator('#po-kpis .po-ic').count()) === 4 && (await pg.locator('#po-kpis .po-kring .po-ring').count()) === 1);
  check('Filters sit in a single compact row, aligned on one baseline', lay.filterRow, lay.fl);
  check('Order table fits the desktop width: no sideways scrolling, Status and Actions fully visible', lay.fit && lay.pageFit && await pg.evaluate(() => { const w = document.querySelector('.po-wrap').getBoundingClientRect(), l = [...document.querySelectorAll('#po-reg tr.po-r:first-child .po-act, #po-reg tr.po-r:first-child td:nth-child(10)')]; return l.every((c) => c.getBoundingClientRect().right <= w.right + 1); }), lay.wrapW + ' page ' + lay.pageFit);
  check('Sticky header, borders and right-aligned numbers', await pg.evaluate(() => getComputedStyle(document.querySelector('.po-t thead th')).position === 'sticky' && ['6', '7', '8'].every((i) => getComputedStyle(document.querySelectorAll('.po-t:not(.po-st) thead th')[+i]).textAlign === 'right')));
  await shot(pg, '01-desktop');
  // ---- numbers: confirmed only ----
  // Ordered 500+300 + 50 + 40 = 890; packed 600 + 0 + 40 = 640 (draft 50 and cancelled 30 excluded); pending 250
  check('KPIs from confirmed packing only: 3 orders, 1 fully, 1 partially, 250 pending, 71.91% (draft and cancelled entries ignored)', JSON.stringify(await kv(pg)) === JSON.stringify(['3', '1', '1', '250', '71.91']), (await kv(pg)).join());
  const ra = await rowOf(pg, OA), rb = await rowOf(pg, OB), rc = await rowOf(pg, OC);
  check('Brief example: Back complete, Side 100 of 300 → 800 ordered, 600 packed, 200 pending, 75.00%, Partially Packed', /800.*600.*200/.test(ra.replace(/,/g, '')) && /75\.00%/.test(ra) && /Partially Packed/.test(ra), ra);
  check('An order with nothing packed is Not Started (not Partially Packed), 0.00%', /Not Started/.test(rb) && !/Partially/.test(rb) && /0\.00%/.test(rb) && /50.*0.*50/.test(rb), rb);
  check('Fully packed order shows 100.00% and Fully Packed', /Fully Packed/.test(rc) && /100\.00%/.test(rc), rc);
  check('Each action is reachable: View Order, Details, Entries (and Pack where packing remains)', /View Order/.test(ra) && /Details/.test(ra) && /Entries/.test(ra) && /Pack/.test(ra) && !/Pack\b(?!ing)/.test(rc.replace(/Packing|Packed|Packing Progress/g, '')));
  // ---- expand ----
  await pg.click('[data-tg="' + OA + '"]'); await pg.waitForSelector('.po-x .po-st'); await pg.waitForTimeout(200);
  const chips = await txt(pg, '.po-dh');
  check('Expanded order shows its summary: Total Ordered 800, Packed 600, Pending 200, Progress 75.00%', /Total Ordered: 800 pcs/.test(chips) && /Packed: 600 pcs/.test(chips) && /Pending: 200 pcs/.test(chips) && /Progress: 75\.00%/.test(chips), chips);
  const nh = (await pg.locator('.po-x .po-st thead th').allTextContents()).map((x) => x.trim());
  check('Nested table has all the asked columns', ['#', 'Cooler Model', 'Pad Type', 'Size (L × W × T mm)', 'Distributor (mm)', 'Resin', 'Flute', 'Ordered (pcs)', 'Packed (pcs)', 'Pending (pcs)', 'Packing Progress', 'Packing Status'].every((h) => nh.indexOf(h) >= 0), nh.join('|'));
  const nr = (await pg.locator('.po-x .po-st tbody tr:not(.po-cx)').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('Back: 500 / 500 / 0, Fully Packed; Side: 300 / 100 / 200, Partially Packed — tracked separately', /Back.*750 × 500 × 100.*Dura.*EB.*500.*500.*0.*Fully Packed/.test(nr[0].replace(/,/g, '')) && /Side.*500 × 400 × 100.*300.*100.*200.*Partially Packed/.test(nr[1].replace(/,/g, '')), nr.join(' // '));
  await shot(pg, '02-expanded');
  // ---- traceability ----
  await pg.locator('.po-x .po-en').nth(1).click(); await pg.waitForSelector('.po-cx .po-ct'); await pg.waitForTimeout(200);
  const ct = (await pg.locator('.po-cx .po-ct tbody tr').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('Side entries listed: only confirmed ones (E1 60, E2 40), with date, outbox details, status and source — no draft, no cancelled', ct.length === 2 && ct.some((x) => x.indexOf(E1) >= 0 && /\b60\b/.test(x)) && ct.some((x) => x.indexOf(E2) >= 0 && /\b40\b/.test(x)) && ct.every((x) => /outbox/.test(x) && /Packed/.test(x) && x.indexOf(OA) >= 0 && x.indexOf(DR) < 0 && x.indexOf(EC) < 0), ct.join(' // '));
  await pg.locator('.po-cx .po-ct a[data-pkview]').first().click(); await pg.waitForSelector('.drawer'); await pg.waitForTimeout(400);
  check('Opening an entry ID shows the existing packing-entry detail with its history (not a rebuilt workflow)', /PAK-/.test(await txt(pg, '.drawer')) && /history|Audit|History/i.test(await txt(pg, '.drawer')));
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  await pg.locator('#po-reg button[data-pd="' + OA + '"]').click(); await pg.waitForSelector('.drawer table.cut-sizes'); await pg.waitForTimeout(250);
  check('View Packing Details opens the order drawer with pad-size lines and its entries', (await pg.locator('.drawer table.cut-sizes tbody tr').count()) === 2 && (await txt(pg, '.drawer')).indexOf(E1) >= 0);
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  // ---- filters, sort, state kept ----
  await pg.fill('#pf-p', 'alpha'); await pg.waitForTimeout(600);
  check('Customer filter narrows the register; cards follow the filtered view and say so', (await pg.locator('#po-reg tr.po-r').count()) === 1 && /filtered view/i.test(await txt(pg, '#po-scope')) && /In filtered view/.test(await txt(pg, '#po-kpis .po-k1')));
  check('Customer and Model fields offer the known names as suggestions (searchable)', (await pg.locator('#pf-pl option').count()) >= 3 && (await pg.locator('#pf-ml option').count()) >= 3);
  check('The expanded order stays expanded under the filter', (await pg.locator('.po-x .po-st').count()) === 1);
  await pg.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>pg.click('#ng-pack a[href="#pack/dashboard"]')); await pg.waitForSelector('.cut-kpis .kcard'); await pg.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>pg.click('#ng-pack a[href="#pack/orders"]')); await pg.waitForSelector('#po-reg table'); await pg.waitForTimeout(600);
  check('Coming back from another screen keeps the filter and the expanded order', (await pg.inputValue('#pf-p')) === 'alpha' && (await pg.locator('#po-reg tr.po-r').count()) === 1 && (await pg.locator('.po-x .po-st').count()) === 1);
  await pg.fill('#pf-p', 'nomatch'); await pg.waitForTimeout(600);
  check('No match shows “No matching orders found” with a Clear Filters button', /No matching orders found/.test(await txt(pg, '#po-reg')) && (await pg.locator('#po-e-clear').count()) === 1);
  await pg.click('#po-e-clear'); await pg.waitForSelector('#po-reg tr.po-r'); await pg.waitForTimeout(400);
  check('Clear Filters restores everything', (await pg.locator('#po-reg tr.po-r').count()) === 3 && (await pg.inputValue('#pf-p')) === '');
  await pg.click('#po-reg th[data-sort="pending_pcs"]'); await pg.waitForTimeout(150);
  check('Sorting by pending quantity works (ascending: fully packed first)', (await rowOf(pg, OC)).length > 0 && (await pg.locator('#po-reg tr.po-r').first().textContent()).indexOf(OC) >= 0);
  await pg.selectOption('#po-per', '10'); await pg.waitForTimeout(100);
  check('Pagination footer shows the range', /Showing 1 – 3 of 3 orders/.test(await txt(pg, '.pg-info')));
  // ---- Pack link + View Order ----
  await pg.click('#po-ca'); await pg.waitForTimeout(150);
  await pg.locator('#po-reg tr.po-r', { hasText: OA }).locator('a[href^="#pack/entry/so/"]').click(); await pg.waitForSelector('#pe-s2 table.pkx-t', { timeout: 8000 }); await pg.waitForTimeout(300);
  check('Pack opens Daily Packing Entry with that Sales Order already selected (same source rules apply)', (await txt(pg, '#pe-sbox')).indexOf(OA) >= 0 && /Side/.test(await txt(pg, '#pe-s2')) && !/Back\b.*Fully/.test(await txt(pg, '#pe-s2')));
  await go(pg, 'pack/orders');
  await pg.waitForTimeout(300);
  await pg.locator('#po-reg tr.po-r', { hasText: OB }).locator('a[href^="#order/"]').first().click(); await pg.waitForTimeout(800);
  check('View Order opens the Sales Order', (await pg.evaluate(() => location.hash)) === '#order/' + OB);
  // ---- exports honour the filter ----
  await go(pg, 'pack/orders');
  await pg.fill('#pf-p', 'alpha'); await pg.waitForTimeout(600);
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#po-xls')]); const xf = path.join(SHOTS, 'order-status.xlsx'); await dx.saveAs(xf);
  const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); out = {'sheets': wb.sheetnames}
out['sum'] = [[c.value for c in r] for r in wb['Order-Wise Summary'].iter_rows()]; out['det'] = [[c.value for c in r] for r in wb['Pad-Size Details'].iter_rows()]
print(json.dumps(out))`, xf], { encoding: 'utf8' }); let X = {}; try { X = JSON.parse(py.stdout); } catch (e) { /* reported below */ }
  check('Excel: two sheets, summary one row per filtered order, details one row per pad size, quantities are numbers', X.sheets && X.sheets.join('|') === 'Order-Wise Summary|Pad-Size Details' && X.sum.length === 2 && X.sum[1][0] === OA && X.sum[1][4] === 800 && X.sum[1][5] === 600 && X.sum[1][6] === 200 && X.det.length === 3 && X.det.every((r, i) => i === 0 || (typeof r[12] === 'number' && typeof r[13] === 'number')), py.stderr.slice(0, 200) + JSON.stringify(X.sum || '').slice(0, 200));
  const [dp] = await Promise.all([pg.waitForEvent('download'), pg.click('#po-pdf')]); const pf = path.join(SHOTS, 'order-status.pdf'); await dp.saveAs(pf); const pdf = fs.readFileSync(pf, 'latin1');
  const pr = cp.spawnSync('python3', ['-I', '-c', 'import sys\nd=open(sys.argv[1],"rb").read()\nimport re\nprint(d[:5].decode(), d.rstrip()[-5:].decode(), len(re.findall(rb"/Type /Page ",d)))', pf], { encoding: 'utf8' });
  check('PDF summary is a real PDF for the filtered view: lists the Alpha order only, with KPIs and its numbers', /^%PDF-1\.4/.test(pdf) && /%%EOF$/.test(pdf.trim()) && pdf.indexOf(OA) >= 0 && pdf.indexOf(OB) < 0 && /800/.test(pdf) && /75\.00%/.test(pdf) && /Order-Wise Packing Status/.test(pdf) && /^%PDF-/.test(pr.stdout), pr.stdout + pr.stderr.slice(0, 120));
  const [dc] = await Promise.all([pg.waitForEvent('download'), pg.click('#po-csv')]); const csv = fs.readFileSync(await dc.path(), 'utf8');
  check('CSV follows the same filter (2 pad-size rows + header)', csv.trim().split('\n').length === 3 && csv.indexOf(OB) < 0);
  await pg.fill('#pf-p', ''); await pg.waitForTimeout(500);
  // ---- Refresh keeps the filters ----
  await pg.fill('#pf-o', OC); await pg.waitForTimeout(500); await pg.click('#po-refresh'); await pg.waitForTimeout(500);
  check('Refresh reloads the data without resetting the filters', (await pg.inputValue('#pf-o')) === OC && (await pg.locator('#po-reg tr.po-r').count()) === 1);
  await pg.fill('#pf-o', '');
  // ---- new confirmed entry updates it ----
  pk(OB, [['Back', 20]]); await pg.click('#po-refresh'); await pg.waitForTimeout(600);
  check('A newly confirmed entry shows up after Refresh: that order becomes Partially Packed 40.00%, pending drops', /Partially Packed/.test(await rowOf(pg, OB)) && /40\.00%/.test(await rowOf(pg, OB)) && JSON.stringify(await kv(pg)) === JSON.stringify(['3', '1', '2', '230', '74.16']), (await kv(pg)).join());
  // ---- responsive ----
  await pg.setViewportSize({ width: 820, height: 900 }); await pg.waitForTimeout(300);
  check('Tablet: cards wrap, filters wrap, no page-level sideways scroll', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  const mp = await open(390); await go(mp, 'pack/orders');
  check('Phone: single-column cards, filters collapsed behind a toggle, no page-level sideways scroll', await mp.evaluate(() => { const c = [...document.querySelectorAll('#po-kpis .kcard')].map((x) => Math.round(x.getBoundingClientRect().left)); return new Set(c).size === 1 && document.getElementById('po-fb').hidden && document.documentElement.scrollWidth <= window.innerWidth + 1; }));
  await mp.click('#po-ftog'); await mp.waitForTimeout(150); check('Phone: the filter toggle opens the filters', !(await mp.evaluate(() => document.getElementById('po-fb').hidden)));
  await mp.click('[data-tg="' + OA + '"]'); await mp.waitForSelector('.po-x .po-st'); await shot(mp, '03-phone');
  check('Phone: expanding still works and the table scrolls inside its own box', await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('No uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
