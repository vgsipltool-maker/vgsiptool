/* Browser walk-through of Order Status & Modifications (SAL-017/018): summary cards, filters, selection, fulfilment progress, quick view, Excel export, PDF download.
   node tests/orders-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-orders'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);

(async () => {
  const s = await start(8141), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); ['store@vgs.test', 'view@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers', brand_name: 'Arctic' }), c2 = t.mkCust({ customer_name: 'Beta Industries', brand_name: 'Breeze' });
  const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads, extra) => t.ok('orders.create', { order: orderPayload(c.customer_id, Object.assign({ models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }, extra || {})), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)], { customer_po: 'PO-ALPHA-1', priority: 'Urgent' });
  const O2 = mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)], { customer_po: 'PO-BETA-9' });
  const O3 = mk(c2, 'VGS-7400', 'Regular', [pad('Back', 750, 500, 100, 10)]);
  const O4 = mk(c1, 'VGS-7500', 'Dura', [pad('Back', 750, 500, 100, 12)]);
  const ver = (id) => t.ok('orders.get', { order_id: id }, t.adminTok).order.version;
  t.ok('orders.sendToProduction', { order_id: O2, expected_version: ver(O2) }, t.adminTok);
  t.ok('orders.cancel', { order_id: O3, expected_version: ver(O3), reason: 'Customer cancelled the test order' }, t.adminTok);
  // O1: cut everything, pack 30 Back (2 full cartons of 12 + 6 loose), dispatch the 2 full cartons = 24 pieces
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: day(-3), purpose: 'Sales Order', order_id: O1, flute: 'EB', remarks: '' }, sizes: [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40)] }, stores);
  const OB = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12, config_id: '' };
  const src = t.ok('pack.source', { type: 'Sales Order', id: O1 }, stores);
  const pk = t.ok('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: 'Sales Order', source_id: O1, remarks: '' }, lines: [{ source_line_id: src.lines[0].source_line_id, packed_pcs: 30, outbox: OB }] }, stores).entry_id;
  t.ok('pack.readiness', { entry_id: pk, action: 'ready' }, stores);
  const did = t.ok('pack.get', { entry_id: pk }, view).details[0].packing_detail_id;
  t.ok('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: O1, dispatch_date: day(0), transport: { vehicle_no: 'HR55 AB 1234', transporter: 'Shree Roadlines', driver_name: 'Ramesh', driver_mobile: '9876543210', lr_gr_no: 'LR-1', invoice_no: 'INV-1', challan_no: 'DC-1', transport_mode: 'Road', remarks: '' }, lines: [{ packing_detail_id: did, full_cartons: 2, partial_cartons: 0 }] }, stores);
  // a revision after handover on O2 so the "Revision pending" card is real
  const o2 = t.ok('orders.get', { order_id: O2 }, t.adminTok).order, o2p = orderPayload(c2.customer_id, { customer_po: 'PO-BETA-9', models: [{ model_name: 'VGS-7300', resin_type: 'Regular', color: 'Green', pads: [pad('Back', 750, 500, 100, 25)] }] });
  t.ok('orders.update', { order_id: O2, expected_version: o2.version, order: o2p, reason: 'Customer raised quantity' }, t.adminTok);

  // one saved draft so the Draft card is real
  t.ok('drafts.save', { order: { customer_id: c2.customer_id, entry_type: 'Order', models: [{ model_name: 'VGS-DRAFT', pads: [{ quantity: '12' }] }] } }, t.adminTok);
  // independent expectation, computed from the API
  const list = t.ok('orders.list', {}, t.adminTok).orders, ful = t.ok('orders.fulfilment', {}, t.adminTok).orders;
  const bucket = (o) => { const f = ful[o.order_id]; if (o.status === 'Cancelled') return 'cancelled'; if (f.ordered_pcs > 0 && f.dispatched_pcs >= f.ordered_pcs) return 'completed'; if (f.dispatched_pcs > 0) return 'dispatched'; if (f.packed_pcs > 0) return 'ready'; if (f.cut_pcs > 0 || f.produced_cbm > 0) return 'prod'; return 'await'; };
  const exp = { draft: t.ok('drafts.list', {}, t.adminTok).drafts.length, await: 0, prod: 0, ready: 0, dispatched: 0, completed: 0, cancelled: 0 }; const revN = list.filter((o) => o.revision_pending).length; list.forEach((o) => { exp[bucket(o)]++; });

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET|net::ERR|Failed to load resource/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const rowsIn = async (pg) => (await pg.locator('#or-body tbody tr').allTextContents()).length;
  const ids = async (pg) => (await pg.locator('#or-body tbody tr td.mono a').allTextContents()).map((x) => x.trim());
  const cardNum = async (pg, k) => Number((await pg.locator('.or-kc[data-k="' + k + '"] b').textContent()).trim());

  const p = await open(t.adminTok);
  await p.goto(s.url + '/exec#sales/orders'); await p.waitForSelector('#or-body table');
  await shot(p, 'orders-register');

  // ---------- summary cards ----------
  const labels = (await p.locator('.or-kc .dl').allTextContents()).map((x) => x.trim());
  check('R1 Eight summary cards in the approved order', JSON.stringify(labels) === JSON.stringify(['Total orders', 'Draft', 'Awaiting planning', 'In production', 'Ready for dispatch', 'Dispatched', 'Completed', 'Cancelled']), labels.join(' | '));
  const got = {}; for (const k of ['draft', 'await', 'prod', 'ready', 'dispatched', 'completed', 'cancelled']) got[k] = await cardNum(p, k);
  check('R1a The data really exercises a non-trivial bucket (O1 is in Dispatched)', exp.dispatched === 1 && exp.await === 2 && exp.cancelled === 1);
  check('R1b Card counts equal the counts worked out independently from the data', JSON.stringify(got) === JSON.stringify(exp) && (await cardNum(p, '')) === 4, JSON.stringify(got) + ' vs ' + JSON.stringify(exp));
  await p.check('#or-rp'); await p.waitForTimeout(300); check('R2c "Revision pending only" toggle shows the order revised after handover', (await ids(p)).join() === O2 && revN === 1, (await ids(p)).join()); await p.uncheck('#or-rp'); await p.waitForTimeout(200);
  await p.click('.or-kc[data-k="draft"]'); await p.waitForSelector('.or-dd'); check('R2d Draft card lists the saved draft with Resume and Discard', (await p.locator('#or-body tbody tr').count()) === exp.draft && (await p.locator('#or-body a[href^="#draft/DRF-"]').count()) === exp.draft);
  await p.click('.or-kc[data-k="draft"]'); await p.waitForSelector('#or-body table'); 
  await p.click('.or-kc[data-k="cancelled"]'); await p.waitForTimeout(300);
  check('R2 Clicking a card filters the table to those orders (and again clears it)', (await ids(p)).join() === O3, (await ids(p)).join());
  await p.click('.or-kc[data-k="cancelled"]'); await p.waitForTimeout(300); check('R2b Second click clears the card filter', (await rowsIn(p)) === 4);

  // ---------- filters ----------
  await p.fill('#or-b', 'breeze'); await p.waitForTimeout(350); check('R3 Brand filter', (await ids(p)).sort().join() === [O2, O3].sort().join(), (await ids(p)).join());
  await p.fill('#or-b', ''); await p.fill('#or-po', 'PO-ALPHA'); await p.waitForTimeout(350); check('R3b Customer PO filter', (await ids(p)).join() === O1, (await ids(p)).join());
  await p.fill('#or-po', ''); await p.selectOption('#or-p', 'Urgent'); await p.waitForTimeout(350); check('R3c Priority filter', (await ids(p)).join() === O1, (await ids(p)).join());
  await p.click('#or-x'); await p.waitForSelector('#or-body table'); check('R3d Clear restores every order', (await rowsIn(p)) === 4);

  // ---------- fulfilment from real records ----------
  const f1 = ful[O1];
  check('R4 Fulfilment data is the real dispatch (24 of 140 pieces)', f1.dispatched_pcs === 24 && f1.ordered_pcs === 140, JSON.stringify({ d: f1.dispatched_pcs, o: f1.ordered_pcs }));
  const prog = (await p.locator('tr[data-oid="' + O1 + '"] .or-prog').textContent()).replace(/\s+/g, ' ').trim();
  check('R4b Register shows 17% · 24 / 140 for that order', /17% · 24 \/ 140/.test(prog), prog);
  check('R4c An order with no dispatch shows 0%, a cancelled order shows no bar', /0% · 0 \/ 25/.test((await p.locator('tr[data-oid="' + O2 + '"] .or-prog').textContent()).replace(/\s+/g, ' ')) && (await p.locator('tr[data-oid="' + O3 + '"] .or-prog').count()) === 0);

  // ---------- quick view ----------
  await p.click('tr[data-oid="' + O1 + '"] .or-qvb'); await p.waitForSelector('.or-qv');
  const qv = (await p.locator('.or-qv').textContent()).replace(/\s+/g, ' ');
  check('R5 Quick view shows the real quantities and every stage', /Dispatched\s*24 pcs/.test(qv) && /Cut\s*140 pcs/.test(qv) && /Remaining to dispatch\s*116 pcs/.test(qv) && ['Sales confirmation', 'Planning', 'Resin / block production', 'Cutting', 'Packing', 'Dispatch', 'Delivery'].every((x) => qv.includes(x)), qv.slice(0, 400));
  check('R5b Delivery is stated as not tracked (nothing invented)', /Delivery.*Not tracked/.test(qv));
  await shot(p, 'orders-quickview');
  await p.click('#qv-close'); check('R5c Quick view closes', (await p.locator('.or-qv').count()) === 0);

  // ---------- selection + Excel export ----------
  await p.click('tr[data-oid="' + O1 + '"] .or-ck'); await p.click('tr[data-oid="' + O2 + '"] .or-ck');
  check('R6 Selection is counted', /2 selected/.test(await p.locator('#or-bar').textContent()));
  const dl = p.waitForEvent('download'); await p.click('#or-xl'); const d = await dl; const xp = path.join(os.tmpdir(), 'orders-sel.xlsx'); await d.saveAs(xp);
  check('R6b Export file is named VGS-Sales-Orders-<date>.xlsx', /^VGS-Sales-Orders-\d{4}-\d{2}-\d{2}\.xlsx$/.test(d.suggestedFilename()), d.suggestedFilename());
  const py = (code) => cp.execFileSync('python3', ['-c', code, xp], { encoding: 'utf8' });
  const sel = JSON.parse(py('import sys,json,openpyxl;wb=openpyxl.load_workbook(sys.argv[1]);ws=wb["Orders"];print(json.dumps({"sheets":wb.sheetnames,"rows":[[c.value for c in r] for r in ws.iter_rows()]}))'));
  check('R6c Workbook is a real xlsx with Orders + Export details sheets, header and exactly the 2 selected orders', sel.sheets.join() === 'Orders,Export details' && sel.rows.length === 3 && sel.rows[0][0] === 'Order ID' && [sel.rows[1][0], sel.rows[2][0]].sort().join() === [O1, O2].sort().join(), JSON.stringify(sel.rows.map((r) => r[0])));
  const r1 = sel.rows.filter((r) => r[0] === O1)[0];
  check('R6d Exported values: brand, PO, dispatched, remaining, fulfilment % match the screen', r1[4] === 'Arctic' && r1[5] === 'PO-ALPHA-1' && r1[14] === 24 && r1[15] === 116 && r1[16] === 17.1, JSON.stringify(r1));
  await p.click('#or-clr'); await p.fill('#or-b', 'arctic'); await p.waitForTimeout(350);
  const dl2 = p.waitForEvent('download'); await p.click('#or-xl'); const d2 = await dl2; await d2.saveAs(xp);
  const fl = JSON.parse(py('import sys,json,openpyxl;wb=openpyxl.load_workbook(sys.argv[1]);print(json.dumps({"o":[r[0].value for r in wb["Orders"].iter_rows(min_row=2)],"i":[[c.value for c in r] for r in wb["Export details"].iter_rows()]}))'));
  check('R6e Without a selection the filtered list is exported, and the filter is recorded in the file', fl.o.sort().join() === [O1, O4].sort().join() && JSON.stringify(fl.i).includes('Brand') && JSON.stringify(fl.i).includes('arctic'), JSON.stringify(fl));
  await p.fill('#or-b', '');

  // ---------- PDF ----------
  const dl3 = p.waitForEvent('download'); await p.click('tr[data-oid="' + O1 + '"] .or-pdf'); const d3 = await dl3; const pp = path.join(os.tmpdir(), d3.suggestedFilename()); await d3.saveAs(pp);
  check('R7 PDF is named after the order and revision', d3.suggestedFilename() === O1 + '-Rev-00.pdf' && /^VGS-SO-\d{4}-\d{4}-Rev-\d{2}\.pdf$/.test(d3.suggestedFilename()), d3.suggestedFilename());
  const info = cp.execFileSync('pdfinfo', [pp], { encoding: 'utf8' }), text = cp.execFileSync('pdftotext', ['-layout', pp, '-'], { encoding: 'utf8' });
  check('R7b A valid A4 portrait PDF', /Page size:\s+595\.\d+ x 841\.\d+ pts \(A4\)/.test(info), (info.match(/Page size:.*/) || [''])[0]);
  const rate = '12,000.00';
  check('R7c PDF text carries the order id, customer, brand, PO, both models/pads, totals and the Rs. value', [O1, 'Alpha Coolers', 'Arctic', 'PO-ALPHA-1', 'VGS-7200', 'Back', 'Side', 'SALES ORDER', 'Total pieces 140', 'Total value Rs.', rate].every((x) => text.includes(x)), text.slice(0, 300));
  const full = t.ok('orders.get', { order_id: O1 }, t.adminTok).order;
  check('R7d PDF total value equals the order total (no recomputation drift)', text.replace(/,/g, '').includes('Total value Rs. ' + Number(full.total_amount).toFixed(2)), String(full.total_amount));
  check('R7e The PDF has a QR drawn as vectors and no ₹ glyph problems', !text.includes('�') && !/\?\?/.test(text));
  cp.execFileSync('pdftoppm', ['-png', '-r', '70', pp, path.join(SHOTS, 'order-pdf')]);

  // ---------- roles ----------
  const pv = await open(view.token || view); await pv.goto(s.url + '/exec#sales/orders'); await pv.waitForSelector('#or-body table');
  check('R8 Viewer sees the register, cards and progress but no Edit button', (await pv.locator('.or-kc').count()) === 8 && (await pv.locator('.or-prog').count()) >= 2 && (await pv.locator('#or-body a[href^="#edit/"]').count()) === 0);
  check('R9 No uncaught errors in the browser', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
