/* Browser walk-through of the Finished Goods Department (the 13 tests of the specification) against the real backend files and an in-memory Google mock.
   node tests/fg-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-fgverify'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const n3 = (n) => Number(n).toFixed(3), n2 = (n) => (Math.round(Number(n) * 100 + 1e-9) / 100).toFixed(2);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8149), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales'); ['store@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, w, th, q, d) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: d, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, models) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 100, 7), pad('Side', 500, 400, 100, 40, 9)] }, { model_name: 'VGS-7500', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 600, 450, 80, 30, 5)] }]);
  const O2 = mk(c2, [{ model_name: 'VGS-7300', resin_type: 'Regular', color: 'Green', pads: [pad('Back', 750, 500, 100, 20, 7)] }]);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores).entry_id;
  cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40), Z('Back', 600, 450, 80, 30)]);
  cut({ purpose: 'Sales Order', order_id: O2 }, [Z('Back', 750, 500, 100, 20)]);
  cut({ purpose: 'Stock', flute: 'E' }, [Z('Back', 750, 500, 100, 24)]);
  const CBM0 = 3.75 + 0.8 + 0.648 + 0.75 + 0.9;
  const OB = (n) => ({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: n, config_id: '' });
  const mkp = (st, sid, ci, pcs, n) => { const l = t.ok('pack.source', { type: st, id: sid }, stores).lines[ci]; const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: st, source_id: sid, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB(n) }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.entry_id; };

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kv = async (pg, sel) => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || 'h1'); await pg.waitForTimeout(500); };
  const grid = async (pg) => {   // tree register: expand everything, 50 parties a page, then read the specification (leaf) rows by header name
    if (await pg.locator('#fr-expand').count()) { await pg.evaluate(() => { FG.reg.hidden.ppb = 0; }); await pg.selectOption('#fr-per', '50').catch(() => {}); await pg.click('#fr-expand'); await pg.waitForTimeout(150); }
    return (await pg.locator('.fg-t tbody tr.fg-l').evaluateAll((trs) => { const hs = [...trs[0] ? trs[0].closest('table').tHead.rows[0].cells : []].map((h) => h.textContent.replace(/\s+/g, ' ').trim()); return trs.map((tr) => { const o = { party: tr.dataset.party, model: tr.dataset.model }; [...tr.cells].forEach((c, i) => { o[hs[i]] = c.innerText.replace(/\s+/g, ' ').trim(); }); return o; }); }))
      .map((c) => ({ party: c.party, model: c.model, type: c['Pad Type'], l: num(c['Length (mm)']), w: num(c['Width (mm)']), h: num(c['Thickness (mm)']), dist: c['Distributor (mm)'], np: num(c['Non-Packed Qty (pcs)']), pk: num(c['Packed Qty (pcs)']), total: num(c['Total Qty (pcs)']), box: num(c['Outboxes (cartons)']), ppb: c['Pcs / Outbox'], loc: c['Stock Location'], cbm: num(c['Pad CBM']) }));
  };
  const foot = async (pg) => (await pg.locator('.fg-t tfoot td').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const reload = async (pg) => { await pg.reload(); await pg.waitForSelector('#fr-body .fg-t, #fr-body .empty'); await pg.waitForTimeout(400); };
  const wait = async (pg) => { await pg.waitForTimeout(900); };
  const pickCombo = async (pg, host, label) => { await pg.click(host + ' input'); await pg.waitForSelector(host + ' li[data-k]'); await pg.locator(host + ' li[data-k]', { hasText: label }).first().click(); await wait(pg); };
  const comboOpts = async (pg, host) => { await pg.click(host + ' input'); await pg.waitForSelector(host + ' li'); const o = (await pg.locator(host + ' li[data-k]').allTextContents()).map((x) => x.trim()).filter((x, i) => i > 0); await pg.keyboard.press('Escape'); await pg.waitForTimeout(150); return o; };
  const pg = await open(t.adminTok);
  const go2 = async (h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || 'h1'); await pg.waitForTimeout(600); };
  const regRows = () => t.ok('fg.register', {}, t.adminTok).rows, total = () => t.ok('fg.register', {}, t.adminTok).kpi.total_pcs;
  const cardsA = async () => (await pg.locator('#fa-k .kcard b').allTextContents()).map((x) => num(x));
  const tabsA = async () => (await pg.locator('#fa-tabs [data-tab]').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  const stockSnap = () => snap(t, ['FG_Adjustments', 'FG_Stock_Movements'].filter((n) => t.env.ss.getSheetByName(n)));


  const LA = t.ok('fg.loc.save', { location_name: 'Rack A', location_code: 'A1' }, t.adminTok).location_id;
  const plan = t.mkUser('Plan One', 'plan@vgs.test', 'Planning'); clear('plan@vgs.test');
  const sk = await open(stores), sup = await open(t.adminTok), FW = /ERP|system stock|difference|shortage|excess|expected|variance/i;
  const gv = async (p, w) => { await p.goto(s.url + '/exec#fg/verify'); await p.reload(); await p.waitForSelector(w || '#fv-body'); await p.waitForTimeout(700); };
  const snapAll = () => snap(t, ['FG_Stock_Movements', 'FG_Adjustments'].filter((n) => t.env.ss.getSheetByName(n)));
  const stk = regRows().filter((r) => r.nonpacked_pcs > 0)[0];
  t.ok('fga.save', { request_id: t.rid(), txn_type: 'Location Transfer', stock_id: stk.stock_id, bucket: 'Non-Packed', from_location_id: '__none', to_location_id: LA, pcs: 10, reason: 'Rack A' }, stores);

  // ---- 1 header / strip
  await gv(sk); const h0 = await txt(sk, '#page');
  check('V1 Title, subtitle and primary action as briefed; storekeeper has no tabs', /Stock Verification/.test(h0) && /Record the physical stock found in the store\. The system compares quantities after submission\./.test(h0) && (await sk.locator('#fv-start').textContent()).trim() === 'Start Physical Verification' && (await sk.locator('#fv-tabs').count()) === 0);
  const strip = await txt(sk, '#fv-strip');
  check('V2 One status strip: week, 0/2, Pending, next eligible "Available now"; no KPI cards', /Current week\s*\d{4}-\d\d-\d\d to/.test(strip) && /0\/2/.test(strip) && /Pending/.test(strip) && /Available now/.test(strip) && (await sk.locator('#page .kcard').count()) === 0, strip);
  check('V3 No recent records yet', !/Recent verification records/.test(h0));
  // ---- 2 location first
  const before = snapAll(), totalBefore = total();
  await sk.click('#fv-start'); await sk.waitForSelector('#fv-loc'); await sk.waitForTimeout(500);
  check('V4 Counting interface asks for the location first: no lines until one is chosen', (await sk.locator('.fgv-in').count()) === 0 && /Choose the stock location/.test(await txt(sk, '#fv-tbl')));
  const lopts = (await sk.locator('#fv-loc option').allTextContents()).map((x) => x.trim());
  check('V5 Location choices: Rack A, Unassigned and All locations', lopts.includes('Rack A') && lopts.includes('Unassigned') && lopts.includes('All locations'), lopts.join('|'));
  await sk.selectOption('#fv-loc', '__all'); await sk.waitForSelector('.fgv-in'); const nAll = await sk.locator('.fgv-in').count();
  await sk.selectOption('#fv-loc', { label: 'Rack A' }); await sk.waitForTimeout(200); const nA = await sk.locator('.fgv-in').count(); const locCells = await sk.locator('.fgv-t tbody tr td:nth-child(9)').allTextContents();
  check('V6 Choosing Rack A shows only Rack A lines', nA >= 1 && nA < nAll && locCells.every((x) => x.trim() === 'Rack A'), nA + '/' + nAll);
  const heads = (await sk.locator('.fgv-t thead th').allTextContents()).map((x) => x.trim());
  check('V7 Count columns: party, model, pad type, L/W/H, distributor, flute, location, status, physical qty', JSON.stringify(heads) === JSON.stringify(['Party', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Height (mm)', 'Distributor (mm)', 'Flute', 'Stock Location', 'Stock Status', 'Actual Physical Stock (Pcs)']), heads.join('|'));
  const sheetJson = JSON.stringify(t.ok('fgv.sheet', {}, stores));
  check('V8 Blind: no ERP words on the page and no system quantity in the sheet the server returns', !FW.test(await txt(sk, '#page')) && !/erp_pcs|expected|snapshot_pcs|system_pcs/i.test(sheetJson), (await txt(sk, '#page')).match(FW) + '');
  // ---- 3 summary tiles
  let tiles = (await sk.locator('#fv-stats .fgv-stat').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim().replace(/(\D)(\d+)$/, '$1 $2'));
  check('V9 Summary tiles: items counted / remaining / locations / packed / non-packed, all start at 0 counted', tiles.length === 5 && /^Items counted 0$/.test(tiles[0]) && new RegExp('^Items remaining ' + nAll + '$').test(tiles[1]) && /^Locations covered 0$/.test(tiles[2]), tiles.join('|'));
  await sk.locator('.fgv-in').first().fill('5'); await sk.locator('.fgv-in').first().blur(); await sk.waitForTimeout(500);
  tiles = (await sk.locator('#fv-stats .fgv-stat').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim().replace(/(\D)(\d+)$/, '$1 $2'));
  check('V10 Entering a quantity updates the tiles (1 counted, 1 location, packed+non-packed = 1)', /Items counted 1$/.test(tiles[0]) && /Locations covered 1$/.test(tiles[2]) && Number(tiles[3].replace(/\D/g, '')) + Number(tiles[4].replace(/\D/g, '')) === 1, tiles.join('|'));
  // ---- 4 draft
  await sk.locator('.fgv-in').first().fill('5'); await sk.click('#fv-draft'); await sk.waitForTimeout(700);
  check('V11 Save Draft changes no stock and no ledger', total() === totalBefore && snapAll() === before);
  await sk.reload(); await sk.waitForSelector('#fv-loc'); await sk.waitForTimeout(600); await sk.selectOption('#fv-loc', { label: 'Rack A' }); await sk.waitForTimeout(200);
  check('V12 The draft is still there after reloading (first value 5)', (await sk.locator('.fgv-in').first().inputValue()) === '5');
  // ---- 5 refusal with blanks
  await sk.click('#fv-sub'); await sk.waitForTimeout(500);
  check('V13 Submit with uncounted lines is refused and the lines are flagged (all locations shown)', /not counted yet/.test(await txt(sk, '#fv-sum')) && (await sk.locator('.fgv-miss').count()) >= 1);
  // ---- 6 count everything from the register truth
  await sk.selectOption('#fv-loc', '__all'); await sk.waitForTimeout(300);
  const truth = await sk.locator('.fgv-t tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.trim())));
  const reg = regRows(); const find = (c) => reg.filter((r) => r.party_name === c[0] && r.component === c[2] && Number(r.length_mm) === Number(c[3].replace(/,/g, '')) && Number(r.width_mm) === Number(c[4].replace(/,/g, '')) && (r.location_id ? r.location_name : 'Unassigned') === c[8])[0];
  const ins = sk.locator('.fgv-in'); const nIn = await ins.count(); let nPk = 0, nNp = 0;
  for (let i = 0; i < nIn; i++) { const r = find(truth[i]), q = truth[i][9] === 'Packed' ? r.packed_pcs : r.nonpacked_pcs; let v = q; if (i === 0) v = Math.max(0, q - 3); else if (i === 1) v = q + 2; await ins.nth(i).fill(String(v)); await ins.nth(i).blur(); truth[i][9] === 'Packed' ? nPk++ : nNp++; }
  await sk.waitForTimeout(700);
  tiles = (await sk.locator('#fv-stats .fgv-stat').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim().replace(/(\D)(\d+)$/, '$1 $2'));
  check('V14 Packed and non-packed counted separately in the tiles', new RegExp('Items counted ' + nIn + '$').test(tiles[0]) && /Items remaining 0$/.test(tiles[1]) && new RegExp('Packed items counted ' + nPk + '$').test(tiles[3]) && new RegExp('Non-packed items counted ' + nNp + '$').test(tiles[4]), tiles.join('|') + ' / ' + nPk + ',' + nNp);
  // unlisted
  await sk.click('#fv-add'); await sk.waitForSelector('.dialog'); await sk.selectOption('#ul-party', '__general'); await sk.selectOption('.dialog [data-f="component"]', 'Back'); await sk.fill('.dialog [data-f="length_mm"]', '333'); await sk.fill('.dialog [data-f="width_mm"]', '222'); await sk.fill('.dialog [data-f="thickness_mm"]', '44');
  await sk.selectOption('.dialog [data-f="flute"]', { index: 1 }); await sk.selectOption('.dialog [data-f="bucket"]', 'Non-Packed'); await sk.selectOption('#ul-loc', LA); await sk.fill('.dialog [data-f="actual_pcs"]', '7'); await sk.click('#ul-ok'); await sk.waitForTimeout(800);
  check('V15 Unlisted physical stock can be added; it is flagged and the stock register does not move', /Unlisted Physical Stock/.test(await txt(sk, '.fgv-t')) && total() === totalBefore);
  await shot(sk, 'v-count');
  // confirmation
  await sk.click('#fv-sub'); await sk.waitForSelector('.dialog'); const cf = await txt(sk, '.dialog');
  check('V16 Confirmation modal shows the summary (items, locations, packed, non-packed) and no ERP figures', /Items counted/.test(cf) && /Items remaining/.test(cf) && /Locations covered/.test(cf) && /Packed items/.test(cf) && /Non-packed items/.test(cf) && !FW.test(cf), cf.slice(0, 200));
  await shot(sk, 'v-confirm');
  const clock = new Date(); t.env.state.fixedNow = new Date(clock.getTime());
  await sk.click('#cf-ok'); await sk.waitForSelector('.fgv-done'); const dt = await txt(sk, '#page');
  check('V17 Submitted: simple confirmation, no numbers about differences', /Physical verification submitted/.test(dt) && !FW.test(dt.replace(/compares/, '')), dt.slice(0, 200));
  await sk.click('#fv-back'); await sk.waitForSelector('#fv-strip'); await sk.waitForTimeout(500);
  const st1 = await txt(sk, '#fv-strip'), pg1 = await txt(sk, '#page');
  check('V18 Strip now shows 1/2, Partially Completed and a dated next-eligible time (72 h)', /1\/2/.test(st1) && /Partially Completed/.test(st1) && !/Available now/.test(st1) && /Next eligible verification\s*\d{1,2}[ \-\/][A-Za-z0-9]/.test(st1), st1);
  check('V19 Recent verification records lists it with items counted; no discrepancy info', /Recent verification records/.test(pg1) && /FGV-/.test(pg1) && (await sk.locator('.fgv-t2 tbody tr td:nth-child(4)').first().innerText()).trim() === String(nIn + 1) && !FW.test(pg1.replace(/72 hours after the first/, '')), (pg1.match(FW) || '') + '|' + (await txt(sk, '.fgv-t2')));
  check('V20 Start is disabled inside the 72 hours; the server refuses too', await sk.locator('#fv-start').isDisabled() && !t.call('fgv.start', {}, stores).ok);
  const pgTxt = await sk.evaluate(() => document.body.innerText);
  check('V21 Storekeeper cannot see the discrepancy report', (await sk.locator('#fv-tabs').count()) === 0 && !/Discrepancy Report/.test(pgTxt));
  // ---- supervisor
  await gv(sup, '#fv-tabs'); const tabs = (await sup.locator('#fv-tabs [data-t]').allTextContents()).map((x) => x.trim());
  check('V22 Supervisor tabs include Discrepancy Report and History', tabs.includes('Discrepancy Report') && tabs.includes('History'), tabs.join('|'));
  check('V23 Strip is shown above the tabs for the supervisor too', /Verifications completed/.test(await txt(sup, '#fv-strip')));
  await sup.click('#fv-tabs [data-t="review"]'); await sup.waitForSelector('.fgv-rt'); await sup.waitForTimeout(500);
  const rh = (await sup.locator('.fgv-rt thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()).filter(Boolean);
  check('V24 Report columns: party, model, specs, location, packed/non-packed, system qty, physical qty, differences, status', ['Party', 'Model', 'Pad Type', 'Length (mm)', 'Stock Location', 'Packed / Non-Packed', 'System Qty (Pcs)', 'Physical Qty (Pcs)', 'Difference (Pcs)', 'Difference (CBM)', 'Discrepancy Status'].every((c) => rh.includes(c)), rh.join('|'));
  const cbms = await sup.locator('.fgv-rt tbody tr').evaluateAll((trs) => trs.map((tr) => tr.cells[13].innerText.trim()));
  check('V25 Difference (CBM) is shown to 2 decimals', cbms.length >= 3 && cbms.every((x) => /^[+−]?\d[\d,]*\.\d{2}$/.test(x)), cbms.join(','));
  const nAllRows = await sup.locator('.fgv-rt tbody tr').count();
  const partyOpts = await sup.locator('#rv-party option').allTextContents();
  await sup.selectOption('#rv-party', { index: 1 }); await sup.waitForTimeout(500); const nP = await sup.locator('.fgv-rt tbody tr').count();
  check('V26 Party filter narrows the lines', partyOpts.length >= 3 && nP >= 1 && nP < nAllRows, nP + '/' + nAllRows);
  await sup.click('#rv-reset'); await sup.waitForTimeout(500);
  await sup.selectOption('#rv-loc', { label: 'Rack A' }); await sup.waitForTimeout(500); const locs2 = await sup.locator('.fgv-rt tbody tr').evaluateAll((trs) => trs.map((tr) => tr.cells[8].innerText.trim()));
  check('V27 Location filter works', locs2.length >= 1 && locs2.every((x) => x === 'Rack A'), locs2.join());
  await sup.click('#rv-reset'); await sup.waitForTimeout(500);
  await sup.fill('#rv-from', day(5)); await sup.dispatchEvent('#rv-from', 'change'); await sup.waitForTimeout(500);
  check('V28 Date filter excludes a verification outside the range', /No verification was completed in this date range/.test(await txt(sup, '#page')));
  await sup.click('#rv-reset'); await sup.waitForTimeout(500);
  await sup.click('#rv-chips [data-f="Shortage"]'); await sup.waitForTimeout(400); const nS = await sup.locator('.fgv-rt tbody tr').count();
  check('V29 Status chip: shortage only', nS >= 1 && (await sup.locator('.fgv-rt tbody tr.fgv-short').count()) === nS); await sup.click('#rv-chips [data-f="All"]'); await sup.waitForTimeout(300);
  const [dl] = await Promise.all([sup.waitForEvent('download'), sup.click('#rv-xls')]); const xf = path.join(SHOTS, 'ver.xlsx'); await dl.saveAs(xf);
  const X = JSON.parse(cp.execFileSync('python3', ['-I', '-c', "import sys,json,openpyxl\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb.active\nrows=[[c.value for c in r] for r in ws.iter_rows()]\nh=[i for i,r in enumerate(rows) if r and r[0]=='Party'][0]\nprint(json.dumps({'n':len(rows)-h-1,'head':rows[h]}))", xf]).toString());
  check('V30 Excel download: one row per line with System/Physical/Difference columns', X.n === nAllRows && X.head.includes('System Qty (Pcs)') && X.head.includes('Difference (CBM)'), JSON.stringify(X).slice(0, 200));
  await sup.evaluate(() => { window.__printed = ''; window.print = () => { window.__printed = document.getElementById('printroot').innerHTML; }; }); await sup.click('#rv-pdf'); await sup.waitForTimeout(300);
  const pr = await sup.evaluate(() => window.__printed);
  check('V31 PDF button builds a print document of the same lines (with title and verification id)', /Discrepancy Report/.test(pr) && /FGV-/.test(pr) && (pr.match(/<tr>/g) || []).length >= nAllRows, String(pr.length));
  await shot(sup, 'v-review');
  // adjustment, linked and not twice
  const stockBefore = total(); await sup.locator('[data-adj]').first().click(); await sup.waitForSelector('.dialog'); await sup.fill('.dialog [data-f="reason"]', 'Verification result'); await sup.click('#fm-ok'); await sup.waitForTimeout(900);
  const adjN = t.ok('fga.register', {}, t.adminTok).rows.filter((r) => r.verification_line_id).length;
  check('V32 Correcting a line makes one adjustment linked to the verification; the button is replaced by its ID', adjN === 1 && /Adjusted|Pending approval/.test(await txt(sup, '.fgv-rt')) && (await sup.locator('[data-adj]').count()) < (await sup.locator('.fgv-rt tbody tr').count()), String(adjN));
  check('V33 Stock moved only through that adjustment', total() !== stockBefore || /Pending approval/.test(await txt(sup, '.fgv-rt')));
  // ---- second verification after 72h
  t.env.state.fixedNow = new Date(clock.getTime() + 73 * 3600000);
  check('V34 After 72 hours the second verification can start', t.call('fgv.start', {}, stores).ok);
  const sh2 = t.ok('fgv.sheet', {}, stores); t.ok('fgv.submit', { verification_id: sh2.verification_id, request_id: t.rid(), counts: sh2.lines.map((l) => ({ line_id: l.line_id, actual_pcs: 0 })) }, stores);
  t.env.state.fixedNow = null;
  // ---- history
  await sup.click('#fv-tabs [data-t="history"]'); await sup.waitForSelector('#hv-tbl table.fg-t'); await sup.waitForTimeout(500);
  const hh = (await sup.locator('#hv-tbl thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()).filter(Boolean);
  check('V35 History columns as briefed', JSON.stringify(hh) === JSON.stringify(['Verification ID', 'Date & Time', 'Verified By', 'Location', 'Items Counted', 'Discrepancies Found', 'Reconciliation Status']), hh.join('|'));
  const hr = await sup.locator('#hv-tbl tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  check('V36 Both verifications are kept; location lists Rack A / Unassigned; first shows its counted items and discrepancies', hr.length === 2 && /Rack A/.test(hr[hr.length - 1][3]) && Number(hr[hr.length - 1][4].replace(/,/g, '')) === nIn + 1 && Number(hr[hr.length - 1][5]) >= 3, JSON.stringify(hr));
  await sup.locator('[data-open]').last().click(); await sup.waitForSelector('.fgv-rt'); check('V37 View Details opens that verification\'s report', /Discrepancy Report/.test(await txt(sup, '#page')) && (await sup.locator('#rv-sel').inputValue()) === hr[hr.length - 1][0]);
  await gv(sk); const st2 = await txt(sk, '#fv-strip');
  check('V38 Storekeeper: 2/2 Completed and next verification next week', /2\/2/.test(st2) && /Completed/.test(st2) && /Next week, from/.test(st2) && await sk.locator('#fv-start').isDisabled(), st2);
  const pp = await open(plan); await gv(pp, '#fv-tabs'); check('V39 Planning sees Discrepancy Report and History only', (await pp.locator('#fv-tabs [data-t]').allTextContents()).join() === 'Discrepancy Report,History');
  const w = await open(stores, 390); await gv(w); check('V40 No horizontal page scroll at phone width', await w.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
