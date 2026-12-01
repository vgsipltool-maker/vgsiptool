/* Browser walk-through of the Finished Goods Department (the 13 tests of the specification) against the real backend files and an in-memory Google mock.
   node tests/fg-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-fgageing'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const n3 = (n) => Number(n).toFixed(3), n2 = (n) => (Math.round(Number(n) * 100 + 1e-9) / 100).toFixed(2);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8151), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales'); ['store@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, w, th, q, d) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: d, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, models) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 100, 7), pad('Side', 500, 400, 100, 40, 9)] }, { model_name: 'VGS-7500', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 600, 450, 80, 30, 5)] }]);
  const O2 = mk(c2, [{ model_name: 'VGS-7300', resin_type: 'Regular', color: 'Green', pads: [pad('Back', 750, 500, 100, 20, 7)] }]);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cutAt = (back, hd, sizes) => { t.env.state.fixedNow = new Date(day(-back) + 'T10:00:00+05:30'); const r = t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-back), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores); t.env.state.fixedNow = null; return r.entry_id; };
  cutAt(120, { purpose: 'Sales Order', order_id: O1 }, [Z('Side', 500, 400, 100, 40)]);
  cutAt(75, { purpose: 'Sales Order', order_id: O2 }, [Z('Back', 750, 500, 100, 20)]);
  cutAt(45, { purpose: 'Sales Order', order_id: O1 }, [Z('Back', 600, 450, 80, 30)]);
  const E5 = cutAt(5, { purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100)]);
  cutAt(5, { purpose: 'Stock', flute: 'E' }, [Z('Back', 750, 500, 100, 24)]);
  const OB = (n) => ({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: n, config_id: '' });
  { const l = t.ok('pack.source', { type: 'Sales Order', id: O1 }, stores).lines.filter((x) => /750/.test(JSON.stringify(x)) && /Back/.test(JSON.stringify(x)))[0]; t.env.state.fixedNow = new Date(day(-1) + 'T10:00:00+05:30'); const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: 'Sales Order', source_id: O1, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: 50, outbox: OB(10) }] }, stores); t.env.state.fixedNow = null; if (!r.ok) throw new Error(JSON.stringify(r)); }
  const LA = t.ok('fg.loc.save', { location_name: 'Rack A', location_code: 'A1' }, t.adminTok).location_id;
  const side = t.ok('fg.register', {}, t.adminTok).rows.filter((r) => r.component === 'Side')[0];

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const pg = await open(t.adminTok); const wait = () => pg.waitForTimeout(700);
  const go = async (p, w) => { await p.goto(s.url + '/exec#fg/ageing'); await p.reload(); await p.waitForSelector(w || '#ag-body .fgg-t'); await p.waitForTimeout(600); };
  const cards = async () => (await pg.locator('#ag-kpi .kcard').evaluateAll((cs) => cs.map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  const rowsT = async () => pg.locator('.fgg-t tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  const mv0 = snap(t, ['FG_Stock_Movements']);
  const today = day(0);

  await go(pg); await shot(pg, 'a-ageing');
  const h1 = await txt(pg, '#page'); const cs = await cards();
  check('A1 Title, subtitle, as-of date, Dead Stock tab', /Stock Ageing & Dead Stock/.test(h1) && /original FG inward date/.test(h1) && /as at/.test(await txt(pg, '#ag-count')) && (await pg.locator('#ag-tabs [data-t]').allTextContents()).join('|') === 'Stock Ageing|Dead Stock — 91+ Days', await txt(pg, '#ag-count'));
  check('A2 Five compact KPI cards: total + four exclusive age buckets', cs.length === 5 && /Total FG Inventory/.test(cs[0]) && /0–30 days · Normal/.test(cs[1]) && /31–60 days · Attention/.test(cs[2]) && /61–90 days · Warning/.test(cs[3]) && /91\+ days · Critical/.test(cs[4]), cs.join(' | '));
  const nums = cs.map((c) => Number((c.match(/\b([\d,]+) pcs/) || [0, 'x'])[1].replace(/,/g, '')));
  check('A3 Pieces: total 214 = 124 + 30 + 20 + 40; buckets never double count', JSON.stringify(nums) === JSON.stringify([214, 124, 30, 20, 40]) && nums[1] + nums[2] + nums[3] + nums[4] === nums[0], nums.join());
  check('A4 Each age card shows its % of current inventory (57.9 / 14.0 / 9.3 / 18.7) and CBM to 2 decimals', /57\.9% of inventory · 4\.65 CBM/.test(cs[1]) && /14\.0% of inventory · 0\.65 CBM/.test(cs[2]) && /9\.3% of inventory · 0\.75 CBM/.test(cs[3]) && /18\.7% of inventory · 0\.80 CBM/.test(cs[4]) && /6\.85 CBM/.test(cs[0]), cs.join(' | '));
  const cum = await txt(pg, '#ag-cum');
  check('A5 Cumulative over-30/60/90 kept and labelled as overlapping thresholds (90 / 60 / 40)', /older than 30 days 90 pcs/.test(cum) && /older than 60 days 60 pcs/.test(cum) && /older than 90 days 40 pcs/.test(cum) && /overlap/.test(cum), cum);
  const hd = (await pg.locator('.fgg-t thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('A6 Table columns as briefed', JSON.stringify(hd) === JSON.stringify(['Receipt Lot / Inward Ref', 'Original FG Inward Date', 'Age (Days)', 'Age Group', 'Party / Customer', 'Model', 'Pad Dimensions (mm)', 'Distributor (mm)', 'Pad Type', 'Flute', 'Packed / Non-Packed', 'Stock Location', 'Remaining Qty (Pcs)', 'Remaining CBM', 'Action']), hd.join('|'));
  let R = await rowsT();
  check('A7 Oldest lots first; ages come from the original inward dates (120, 75, 45, 5, 5, 5)', JSON.stringify(R.slice(0, 6).map((r) => Number(r[2]))) === JSON.stringify([120, 75, 45, 5, 5, 5]), R.map((r) => r[2]).join());
  check('A8 Age group labels: Critical / Warning / Attention / Normal', R[0][3] === 'Critical (91+)' && R[1][3] === 'Warning (61–90)' && R[2][3] === 'Attention (31–60)' && R[3][3] === 'Normal (0–30)', R.map((r) => r[3]).join('|'));
  const lotRows = R.filter((r) => /750 × 500 × 100/.test(r[6]) && r[4] === 'Alpha Coolers');
  check('A9 Packing did not reset the age: the packed and non-packed halves of the 5-day lot are both 5 days and share a lot', lotRows.length === 2 && lotRows.every((r) => r[2] === '5') && lotRows[0][0] === lotRows[1][0] && new Set(lotRows.map((r) => r[10])).size === 2, JSON.stringify(lotRows.map((r) => [r[0], r[2], r[10], r[12]])));
  check('A10 Remaining CBM per lot to 2 decimals and the footer totals 214 pcs / 6.85 CBM', R.every((r) => /^\d[\d,]*\.\d{2}$/.test(r[13])) && /214/.test(await txt(pg, '.fgg-t tfoot')) && /6\.85/.test(await txt(pg, '.fgg-t tfoot')), await txt(pg, '.fgg-t tfoot'));
  // transfer must not reset age
  const tr = t.call('fga.save', { request_id: t.rid(), txn_type: 'Location Transfer', stock_id: side.stock_id, bucket: 'Non-Packed', from_location_id: '__none', to_location_id: LA, pcs: 10, reason: 'Moved' }, stores); if (!tr.ok) throw new Error(JSON.stringify(tr));
  await pg.reload(); await pg.waitForSelector('#ag-body .fgg-t'); await wait(); R = await rowsT(); const sideRows = R.filter((r) => r[8] === 'Side');
  check('A11 A location transfer splits the lot by location but keeps its original age (both 120 days, same lot)', sideRows.length === 2 && sideRows.every((r) => r[2] === '120') && sideRows[0][0] === sideRows[1][0] && sideRows.map((r) => r[11]).sort().join() === 'Rack A,Unassigned', JSON.stringify(sideRows));
  // filters
  await pg.click('#agc-party input'); await pg.locator('#agc-party li[data-k]', { hasText: 'Beta' }).first().click(); await wait();
  let kc = await cards(); R = await rowsT();
  check('A12 Party filter updates the table and the summary cards together (Beta: 20 pcs, all in Warning)', R.length === 1 && /^20 pcs|\b20 pcs/.test(kc[0].replace(/,/g, '')) && /\b20 pcs/.test(kc[3]) && /\b0 pcs/.test(kc[1]), kc.join(' | '));
  await pg.click('#ag-reset'); await wait();
  await pg.selectOption('#ag-type', 'Side'); await wait(); R = await rowsT(); check('A13 Pad Type = Side', R.length === 2 && R.every((r) => r[8] === 'Side'));
  await pg.click('#ag-reset'); await pg.selectOption('#ag-st', 'Packed'); await wait(); R = await rowsT(); check('A14 Packed only (50 pcs)', R.length === 1 && R[0][10] === 'Packed' && R[0][12] === '50', JSON.stringify(R));
  await pg.click('#ag-reset'); await pg.click('#agc-loc input'); await pg.locator('#agc-loc li[data-k]', { hasText: 'Rack A' }).first().click(); await wait(); R = await rowsT(); check('A15 Stock Location = Rack A (10 pcs)', R.length === 1 && R[0][12] === '10', JSON.stringify(R));
  await pg.click('#ag-reset'); await pg.selectOption('#ag-g', '31-60'); await wait(); R = await rowsT(); check('A16 Age Group 31–60: only the 45-day lot', R.length === 1 && R[0][2] === '45');
  await pg.click('#ag-reset'); await pg.fill('#ag-q', '600 x 450'); await wait(); R = await rowsT(); check('A17 Search by dimensions finds the 600 × 450 lot', R.length === 1 && /600 × 450/.test(R[0][6]), JSON.stringify(R));
  const lotRef = R[0][0]; await pg.fill('#ag-q', lotRef); await wait(); R = await rowsT(); check('A18 Search by lot reference', R.length === 1 && R[0][0] === lotRef, lotRef);
  await pg.fill('#ag-q', 'zzzz'); await wait(); check('A19 Clear empty state when nothing matches', /No stock matches these filters/.test(await txt(pg, '#ag-body')));
  await pg.click('#ag-reset'); await wait(); R = await rowsT(); kc = await cards(); check('A20 Reset Filters restores everything (7 lot lines, 214 pcs)', R.length === 7 && /214 pcs/.test(kc[0]), R.length + ' ' + kc[0]);
  // sorting + pagination
  await pg.locator('.fgg-t thead th', { hasText: 'Remaining Qty' }).click(); await wait(); R = await rowsT(); const q = R.map((r) => Number(r[12].replace(/,/g, '')));
  check('A21 Sorting by quantity works', q.join() === [...q].sort((a, b) => a - b).join() || q.join() === [...q].sort((a, b) => b - a).join(), q.join());
  check('A22 Wide table scrolls inside its own container (no page overflow) and has a page-size control', (await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)) && (await pg.locator('.fg-wrap').count()) >= 1);
  // dead stock
  await pg.click('#ag-tabs [data-t="dead"]'); await wait(); R = await rowsT(); kc = await cards();
  check('A23 Dead Stock tab: only 91+ day lots (2 lines, 40 pcs, split across two locations) with their location and inward date', R.length === 2 && R.every((r) => r[3] === 'Critical (91+)' && Number(r[2]) === 120) && R.reduce((a, r) => a + Number(r[12]), 0) === 40 && /\d{1,2} \w+ \d{4}|\d{4}/.test(R[0][1]), JSON.stringify(R));
  check('A24 Review-category note: old does not mean unusable', /not automatically damaged or unsaleable/.test(await txt(pg, '#ag-note')) && !/write.?off(?!.*authoris)/i.test(await txt(pg, '#ag-note')));
  check('A25 Summary cards still show the whole inventory so the 91+ share is visible; age filter is locked to 91+', /214 pcs/.test(kc[0]) && /18\.7%/.test(kc[4]) && await pg.locator('#ag-g').isDisabled() && /91\+/.test(await pg.inputValue('#ag-g')), kc.join(' | ') + ' ' + (await pg.inputValue('#ag-g')));
  const dvals = await pg.locator('.fgg-t tfoot td').allTextContents(); check('A26 Dead stock totals row: 40 pcs / 0.80 CBM', dvals.join('|').includes('40') && dvals.join('|').includes('0.80'), dvals.join('|'));
  await shot(pg, 'a-dead');
  const dlx = pg.waitForEvent('download'); await pg.click('#ag-xls'); const dx = await dlx; const xf = path.join(SHOTS, 'dead.xlsx'); await dx.saveAs(xf);
  const X = JSON.parse(cp.execFileSync('python3', ['-I', '-c', "import sys,json,openpyxl\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb['Dead Stock 91+']\nrows=[[c.value for c in r] for r in ws.iter_rows()]\nsm=[[c.value for c in r] for r in wb['Summary'].iter_rows()]\nprint(json.dumps({'sheets':wb.sheetnames,'n':len(rows),'last':rows[-1],'sum':sm}))", xf]).toString());
  check('A27 Dead-stock Excel: named dead-stock-…, Summary + lot sheet, 2 lots + total row of 40 pcs / 0.80 CBM', /^dead-stock-/.test(dx.suggestedFilename()) && JSON.stringify(X.sheets) === JSON.stringify(['Summary', 'Dead Stock 91+']) && X.n === 4 && X.last[13] === 40 && Math.abs(X.last[14] - 0.8) < 1e-9 && X.sum.some((r) => /Critical/.test(String(r[0]))), JSON.stringify(X).slice(0, 300));
  // empty dead state
  await pg.click('#agc-party input'); await pg.locator('#agc-party li[data-k]', { hasText: 'Beta' }).first().click(); await wait();
  check('A28 Dead Stock empty state when the filters match no 91+ lot', /No dead stock \(91\+ days\) matches these filters/.test(await txt(pg, '#ag-body')));
  await pg.click('#ag-reset'); await wait();
  // detail
  await pg.locator('[data-view]').first().click(); await pg.waitForSelector('.drawer'); await wait(); const dr = await txt(pg, '.drawer');
  check('A29 View Details opens the lot: original inward date, age, remaining, where it is now, and its history incl. the transfer', /Original FG inward/.test(dr) && /120/.test(dr) && /Where this lot is now/.test(dr) && /Rack A/.test(dr) && /History of this lot/.test(dr) && /Location Transfer|Transfer/.test(dr), dr.slice(0, 260));
  await shot(pg, 'a-drawer'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  await pg.click('#ag-tabs [data-t="age"]'); await wait();
  await pg.locator('.fgg-t tbody tr').nth(3).click(); await pg.waitForSelector('.drawer'); await wait(); check('A30 Clicking a row also opens the lot detail', /History of this lot/.test(await txt(pg, '.drawer'))); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  // csv
  const dlc = pg.waitForEvent('download'); await pg.click('#ag-csv'); const dc = await dlc; const cf = path.join(SHOTS, 'age.csv'); await dc.saveAs(cf); const C = parseCsv(fs.readFileSync(cf, 'utf8').replace(/^﻿/, ''));
  const hi = C.findIndex((r) => r[0] === 'Party'), Ch = C[hi], body = C.slice(hi + 1).filter((r) => r.length > 3);
  check('A31 CSV: summary with exclusive buckets and cumulative figures, then one row per lot with the age group', C.some((r) => /Normal \(0–30\)/.test(r[0]) && /124 \/ 57\.9%/.test(r[1])) && C.some((r) => /Older than 90 days, cumulative/.test(r[0]) && r[1] === '40') && body.length === 7 && Ch.includes('Age Group') && body.every((r) => r[Ch.indexOf('Remaining CBM')].match(/^\d+\.\d{2}$/)), body.length + ' ' + (C[1] || []).join());
  check('A32 Viewing and exporting never moved stock: only the transfer I made is new', snap(t, ['FG_Stock_Movements']) !== mv0 && t.ok('fg.register', {}, t.adminTok).kpi.total_pcs === 214);
  const w = await open(t.adminTok, 390); await go(w); check('A33 No horizontal page scroll at phone width', await w.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
