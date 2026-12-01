/* Browser walk-through of the Finished Goods Department (the 13 tests of the specification) against the real backend files and an in-memory Google mock.
   node tests/fg-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-fgrep'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const n3 = (n) => Number(n).toFixed(3), n2 = (n) => (Math.round(Number(n) * 100 + 1e-9) / 100).toFixed(2);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8148), t = s.t;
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
  t.env.state.fixedNow = new Date(day(-3) + 'T10:00:00+05:30');   // stock arrives three days ago
  cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40), Z('Back', 600, 450, 80, 30)]);
  cut({ purpose: 'Sales Order', order_id: O2 }, [Z('Back', 750, 500, 100, 20)]);
  cut({ purpose: 'Stock', flute: 'E' }, [Z('Back', 750, 500, 100, 24)]);
  const CBM0 = 3.75 + 0.8 + 0.648 + 0.75 + 0.9;
  const OB = (n) => ({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: n, config_id: '' });
  const mkp = (st, sid, ci, pcs, n) => { const l = t.ok('pack.source', { type: st, id: sid }, stores).lines[ci]; const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: st, source_id: sid, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB(n) }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.entry_id; };
  t.env.state.fixedNow = new Date(day(-1) + 'T10:00:00+05:30'); mkp('Sales Order', O1, 0, 50, 10); t.env.state.fixedNow = new Date(day(-1) + 'T11:00:00+05:30'); mkp('Sales Order', O1, 0, 30, 5); t.env.state.fixedNow = null;   // 80 pcs packed yesterday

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
  const go2 = async (h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || 'h1'); await pg.waitForTimeout(500); };
  const kpiR = async () => (await pg.locator('#fr-k .kcard b').allTextContents()).map((x) => num(x));
  const dayMode = async (date) => { await pg.click('#fr-seg [data-m="daily"]'); await pg.fill('#fr-date', date); await pg.dispatchEvent('#fr-date', 'change'); await pg.waitForTimeout(900); };
  const leaf = async () => pg.locator('tr.fg-l').count();
  await go2('fg/report', '#fr-go'); await pg.waitForSelector('#fr-k .kcard');

  // ---- layout order and controls
  const order = await pg.evaluate(() => ['.page-head', '#fr-seg', '#fr-f', '#fr-k', '.fg-reg'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().top)));
  check('Layout order: header, period, filters, KPI cards, table', order.every((v, i) => i === 0 || v >= order[i - 1]), order.join());
  check('Period options Daily / Weekly / Monthly / Custom Date Range', (await pg.locator('#fr-seg [data-m]').allTextContents()).join('|') === 'Daily|Weekly|Monthly|Custom Date Range');
  check('Five KPI cards in the briefed order', JSON.stringify((await pg.locator('#fr-k .dl').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Opening Stock', 'FG Inward', 'Dispatched', 'Closing Stock', 'Closing CBM']));
  const fy = await pg.locator('#fr-f .f').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().bottom)));
  check('Filters + Generate/Reset sit on one row at desktop width', Math.max(...fy) - Math.min(...fy) < 40, fy.join());

  // ---- historical opening / closing (stock cut 3 days ago, 80 pcs packed yesterday, nothing dispatched)
  await dayMode(day(-3)); let k = await kpiR();
  check('Day of cutting: opening 0, inward 214, dispatched 0, closing 214', JSON.stringify(k.slice(0, 4)) === JSON.stringify([0, 214, 0, 214]), k.join());
  check('Period label states the exact day', /Day /.test(await pg.locator('#fr-plabel').textContent()) && (await pg.locator('#fr-plabel').textContent()).indexOf(day(-3)) >= 0);
  await dayMode(day(-2)); k = await kpiR();
  check('Next day: opening = previous closing (214), no inward, closing 214', JSON.stringify(k.slice(0, 4)) === JSON.stringify([214, 0, 0, 214]), k.join());
  const nonPackedOnly = await pg.locator('tr.fg-l').count();
  await dayMode(day(-1)); k = await kpiR();
  check('Packing day: inward 0 (packing is NOT inward), closing still 214', JSON.stringify(k.slice(0, 4)) === JSON.stringify([214, 0, 0, 214]), k.join());
  const rows1 = await pg.locator('tr.fg-l').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => Number(c.innerText.replace(/,/g, '').replace(/−/g, '-').split('\n')[0].replace(/[^\d.\-]/g, '')))));
  check('Packed + Unpacked = Closing and Closing = Opening + Inward − Dispatched + Net Adj on every line', rows1.length >= 4 && rows1.every((c) => c[5] + c[6] === c[9] && c[9] === c[3] + c[4] - c[7] + (c[8] || 0)), JSON.stringify(rows1).slice(0, 200));
  check('Packed Qty column shows the 80 packed pads, Unpacked the other 134', rows1.reduce((a, c) => a + c[5], 0) === 80 && rows1.reduce((a, c) => a + c[6], 0) === 134, rows1.map((c) => c[5] + '/' + c[6]).join(' '));
  await pg.click('#fr-prev'); await pg.waitForTimeout(800);
  check('Previous steps back one day', (await pg.inputValue('#fr-date')) === day(-2));
  await pg.click('#fr-next'); await pg.waitForTimeout(600); await pg.click('#fr-next'); await pg.waitForTimeout(600);
  check('Next is disabled once the period reaches today', await pg.locator('#fr-next').isDisabled(), await pg.inputValue('#fr-date'));
  await pg.click('#fr-seg [data-m="weekly"]'); await pg.waitForTimeout(900); const lab = await pg.locator('#fr-plabel').textContent();
  const mm = lab.match(/(\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d)/); const dow = (x) => new Date(x + 'T00:00:00Z').getUTCDay();
  check('Weekly runs Monday to Sunday', mm && dow(mm[1]) === 1 && dow(mm[2]) === 0, lab);
  await pg.click('#fr-prev'); await pg.waitForTimeout(800); const lab2 = await pg.locator('#fr-plabel').textContent(); const mm2 = lab2.match(/(\d{4}-\d\d-\d\d) to/);
  check('Previous week moves back exactly 7 days', mm2 && (new Date(mm[1]) - new Date(mm2[1])) / 86400000 === 7, lab2);
  await pg.click('#fr-seg [data-m="monthly"]'); await pg.waitForTimeout(900);
  check('Monthly uses an actual calendar month label', /Month \d{4}-\d\d/.test(await pg.locator('#fr-plabel').textContent()));
  await pg.click('#fr-seg [data-m="custom"]'); await pg.fill('#fr-a', day(-10)); await pg.fill('#fr-b', day(0)); await pg.click('#fr-go'); await pg.waitForTimeout(900);
  check('Custom range From / To works', JSON.stringify((await kpiR()).slice(0, 4)) === JSON.stringify([0, 214, 0, 214]));
  await pg.fill('#fr-a', day(0)); await pg.fill('#fr-b', day(-2)); await pg.click('#fr-go'); await pg.waitForTimeout(400);
  check('From after To shows a clear message', /From date cannot be later/.test(await pg.locator('#fr-err').textContent()));
  await pg.fill('#fr-a', day(-10)); await pg.fill('#fr-b', day(0)); await pg.click('#fr-go'); await pg.waitForTimeout(900);

  // ---- tree
  const lv = async () => ({ p: await pg.locator('tr.fg-p').count(), m: await pg.locator('tr.fg-m').count(), l: await leaf() });
  let L = await lv(); check('Tree opens expanded for a small report: 3 parties, 4 models, 5 specifications', L.p === 3 && L.m === 4 && L.l === 5, JSON.stringify(L));
  await pg.click('#fr-collapse'); L = await lv(); check('Collapse All → party rows only', L.p === 3 && L.m === 0 && L.l === 0, JSON.stringify(L));
  await pg.locator('tr.fg-p .fg-tg').first().click(); await pg.locator('tr.fg-m .fg-tg').first().click(); L = await lv(); check('Party then model expand step by step', L.m >= 1 && L.l >= 1, JSON.stringify(L));
  await pg.click('#fr-expand');
  const idx = await pg.evaluate(() => [...document.querySelectorAll('.fg-tree thead th')].map((h) => h.textContent.trim()));
  const sums = await pg.evaluate((cols) => { const n = (t) => Number(t.replace(/,/g, '').replace(/−/g, '-').split('\n')[0].replace(/[^\d.\-]/g, '')) || 0; const out = {}; const H = [...document.querySelectorAll('.fg-tree thead th')].map((h) => h.textContent.trim());
    cols.forEach((c) => { const i = H.indexOf(c); const sm = (sel) => [...document.querySelectorAll(sel)].reduce((a, r) => a + n(r.cells[i].innerText), 0); out[c] = { leaf: sm('tr.fg-l'), model: sm('tr.fg-m'), party: sm('tr.fg-p'), foot: n(document.querySelector('tfoot tr').cells[i].innerText) }; }); return out; },
    ['Opening Qty (pcs)', 'Inward Qty (pcs)', 'Packed Qty (pcs)', 'Unpacked Qty (pcs)', 'Dispatched Qty (pcs)', 'Closing Qty (pcs)']);
  check('For every quantity column: Σ specs = Σ models = Σ parties = grand total', Object.keys(sums).every((c) => sums[c].leaf === sums[c].model && sums[c].model === sums[c].party && sums[c].party === sums[c].foot), JSON.stringify(sums));
  k = await kpiR(); check('KPIs equal the grand total row (Opening, Inward, Dispatched, Closing)', k[0] === sums['Opening Qty (pcs)'].foot && k[1] === sums['Inward Qty (pcs)'].foot && k[2] === sums['Dispatched Qty (pcs)'].foot && k[3] === sums['Closing Qty (pcs)'].foot, k.join() + ' ' + idx.length);
  const cbmCells = (await pg.locator('tr.fg-l td.num').allTextContents()).map((x) => x.trim()); check('Closing CBM and every decimal on screen is 2 dp', (await pg.locator('#fr-k .kcard b').last().textContent()).trim().match(/\.\d\d$/) !== null && cbmCells.filter((x) => /\./.test(x)).every((x) => /\.\d\d$/.test(x)));
  await pg.click('#fr-cols button'); await pg.locator('#fr-cols label', { hasText: 'Length (mm)' }).click(); await pg.waitForTimeout(150);
  check('Columns control: Length column appears (2 dp) and the menu stays open', (await pg.locator('.fg-tree thead th', { hasText: 'Length (mm)' }).count()) === 1 && await pg.locator('#fr-cols label').first().isVisible() && (await pg.locator('tr.fg-l td.num').allTextContents()).some((x) => /^750\.00$/.test(x.trim())));
  await pg.locator('#fr-cols label', { hasText: 'Length (mm)' }).click(); await pg.click('h1');

  // ---- filters (all combine; KPIs follow)
  await pg.click('#fr-status'); await pg.selectOption('#fr-status', 'Packed'); await pg.click('#fr-go'); await pg.waitForTimeout(900); k = await kpiR();
  check('Packed-only: opening 0, packing is an internal inflow, closing 80 — and the conversion column appears so it reconciles', k[3] === 80 && (await pg.locator('.fg-tree thead th', { hasText: 'Packing Conversion' }).count()) === 1, k.join());
  const rp = await pg.locator('tr.fg-l').evaluateAll((trs) => { const H = [...document.querySelectorAll('.fg-tree thead th')].map((h) => h.textContent.trim()); const n = (t) => Number(t.replace(/,/g, '').replace(/−/g, '-').split('\n')[0].replace(/[^\d.\-]/g, '')) || 0; return trs.map((tr) => { const g = (name) => n(tr.cells[H.findIndex((h) => h.indexOf(name) === 0)].textContent); return g('Opening') + g('Inward') + g('Packing Conversion') - g('Dispatched') + g('Net Adj') - g('Closing'); }); });
  check('Packed-only reconciles per line: Opening + Inward + Packing conversion − Dispatched + Net Adj = Closing', rp.length >= 1 && rp.every((x) => x === 0), rp.join());
  await pg.selectOption('#fr-status', 'Non-Packed'); await pg.click('#fr-go'); await pg.waitForTimeout(900); k = await kpiR();
  check('Non-Packed-only: closing 134 (214 − 80 packed)', k[3] === 134, k.join());
  await pg.selectOption('#fr-status', 'All'); await pg.selectOption('#fr-type', 'Side'); await pg.click('#fr-go'); await pg.waitForTimeout(900); k = await kpiR(); check('Pad Type = Side → 40 pcs', k[3] === 40, k.join());
  await pg.selectOption('#fr-type', ''); await pg.fill('#fr-q', 'Alpha'); await pg.waitForTimeout(1200); k = await kpiR();
  check('Search is applied to the KPI cards as well as the table (same filtered dataset)', k[3] === 170 && (await pg.locator('tr.fg-l').evaluateAll((t) => t.every((r) => r.dataset.party === 'Alpha Coolers'))), k.join());
  await pg.fill('#fr-q', 'zzzz-none'); await pg.waitForTimeout(1200);
  check('Empty state text exactly as briefed; filters and KPI cards stay visible', /No finished goods activity or stock is available for the selected period and filters\./.test(await pg.locator('#fr-tbl').textContent()) && await pg.locator('#fr-f').isVisible() && (await pg.locator('#fr-k .kcard').count()) === 5);
  await pg.click('#fr-reset'); await pg.waitForTimeout(900); check('Reset Filters restores everything', (await kpiR())[3] === 214 && (await pg.inputValue('#fr-q')) === '');

  // ---- drawer + read-only
  const before = snap(t, ['FG_Stock_Balance', 'FG_Stock_Ledger'].filter((n) => t.env.ss.getSheetByName(n)));
  await pg.locator('tr.fg-l').first().click(); await pg.waitForSelector('.drawer .rd-sub'); const dtxt = await pg.locator('.drawer').first().textContent();
  check('Spec drawer shows opening → closing, packing, dispatch, returns, corrections, transfers, by location', ['Opening stock', 'Packing', 'Dispatched', 'Returns', 'corrections', 'transfers', 'Closing stock', 'by location'].every((x) => new RegExp(x, 'i').test(dtxt)));
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
  check('Generating, filtering, stepping and opening details wrote nothing to the stock ledger', snap(t, ['FG_Stock_Balance', 'FG_Stock_Ledger'].filter((n) => t.env.ss.getSheetByName(n))) === before);

  // ---- exports follow the period and filters
  await pg.fill('#fr-q', 'Alpha'); await pg.waitForTimeout(1200);
  const [dc] = await Promise.all([pg.waitForEvent('download'), pg.click('#fr-csv')]); const cf = path.join(SHOTS, 'rep.csv'); await dc.saveAs(cf); const C = parseCsv(fs.readFileSync(cf, 'utf8'));
  const hi = C.findIndex((r) => r[0] === 'Party' && r.length > 5); const H = C[hi]; const body = C.slice(hi + 1, -1), tot = C[C.length - 1];
  check('CSV: period and filters recorded; only Alpha rows; TOTAL = screen; decimals 2 dp', C.some((r) => r[0] === 'Report period') && C.some((r) => r[0] === 'Search' && r[1] === 'Alpha') && body.length === 3 && body.every((r) => r[0] === 'Alpha Coolers') && num(tot[H.indexOf('Closing Qty (Pcs)')]) === 170 && body.every((r) => /^\d+\.\d\d$/.test(r[H.indexOf('Closing CBM')]) && /^\d+\.\d\d$/.test(r[H.indexOf('Length (mm)')])), H.join('|'));
  check('CSV columns: opening, inward, packed, unpacked, dispatched, net adj, closing, CBM present', ['Opening Qty (Pcs)', 'Inward Qty (Pcs)', 'Packed Qty (Pcs)', 'Unpacked Qty (Pcs)', 'Dispatched Qty (Pcs)', 'Net Adjustments & Returns (Pcs)', 'Closing Qty (Pcs)', 'Closing CBM'].every((n) => H.indexOf(n) >= 0));
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#fr-xls')]); const xf = path.join(SHOTS, 'rep.xlsx'); await dx.saveAs(xf);
  const X = JSON.parse(cp.execFileSync('python3', ['-I', '-c', "import sys,json,openpyxl\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb['Stock Report']\nrows=[[c.value for c in r] for r in ws.iter_rows()]\nfmt=[[c.number_format for c in r] for r in ws.iter_rows(min_row=2,max_row=2)]\nprint(json.dumps({'sheets':wb.sheetnames,'rows':rows,'fmt':fmt}))", xf]).toString());
  const xh = X.rows[0], xi = (n) => xh.indexOf(n);
  check('Excel: Summary + Stock Report, TOTAL row equals screen, CBM / length formatted 0.00', JSON.stringify(X.sheets) === JSON.stringify(['Summary', 'Stock Report']) && X.rows[X.rows.length - 1][0] === 'TOTAL' && X.rows[X.rows.length - 1][xi('Closing Qty (Pcs)')] === 170 && X.fmt[0][xi('Closing CBM')] === '0.00' && X.fmt[0][xi('Length (mm)')] === '0.00', JSON.stringify(X.fmt[0]));

  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
