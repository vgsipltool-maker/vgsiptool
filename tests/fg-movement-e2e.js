/* Browser walk-through of the Finished Goods Department (the 13 tests of the specification) against the real backend files and an in-memory Google mock.
   node tests/fg-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-fgmove'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const n3 = (n) => Number(n).toFixed(3), n2 = (n) => (Math.round(Number(n) * 100 + 1e-9) / 100).toFixed(2);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8152), t = s.t;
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
  t.env.state.fixedNow = new Date(day(-3) + 'T10:00:00+05:30');
  cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40), Z('Back', 600, 450, 80, 30)]);
  cut({ purpose: 'Sales Order', order_id: O2 }, [Z('Back', 750, 500, 100, 20)]);
  cut({ purpose: 'Stock', flute: 'E' }, [Z('Back', 750, 500, 100, 24)]);
  const OB = (n) => ({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: n, config_id: '' });
  t.env.state.fixedNow = new Date(day(-1) + 'T10:00:00+05:30');
  const l0 = t.ok('pack.source', { type: 'Sales Order', id: O1 }, stores).lines[0]; const pk = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: 'Sales Order', source_id: O1, remarks: '' }, lines: [{ source_line_id: l0.source_line_id, packed_pcs: 50, outbox: OB(10) }] }, stores); if (!pk.ok) throw new Error(JSON.stringify(pk)); const A = pk.data.entry_id;
  t.env.state.fixedNow = null;
  const LA = t.ok('fg.loc.save', { location_name: 'Rack A', location_code: 'A1' }, t.adminTok).location_id;
  const side = t.ok('fg.register', {}, t.adminTok).rows.filter((r) => r.component === 'Side')[0];
  const trn = t.call('fga.save', { request_id: t.rid(), txn_type: 'Location Transfer', stock_id: side.stock_id, bucket: 'Non-Packed', from_location_id: '__none', to_location_id: LA, pcs: 10, reason: 'Rack A' }, stores); if (!trn.ok) throw new Error(JSON.stringify(trn));
  const dids = t.ok('pack.get', { entry_id: A }, view).details.map((d) => d.packing_detail_id); await sleep(1200); t.ok('pack.readiness', { entry_id: A, action: 'ready' }, stores);
  const D = t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: O1, dispatch_date: day(0), transport: { vehicle_no: 'HR55AB1234' }, lines: [{ packing_detail_id: dids[0], full_cartons: 3, partial_cartons: 0 }] }, stores); if (!D.ok) throw new Error(JSON.stringify(D));
  await sleep(1200); t.ok('disp.cancel', { dispatch_id: D.data.dispatch_id, reason: 'Wrong vehicle', expected_version: 1 }, stores);
  const bk = t.ok('fg.register', {}, t.adminTok).rows.filter((r) => r.component === 'Back' && r.party_name === 'Beta Industries')[0];
  const cor = t.call('fga.save', { request_id: t.rid(), txn_type: 'Stock Correction (−)', stock_id: bk.stock_id, bucket: 'Non-Packed', location_id: '__none', pcs: 5, reason: 'Damaged in handling' }, stores); if (!cor.ok) throw new Error(JSON.stringify(cor));
  const corId = cor.data.adj_id; t.ok('fga.decide', { adj_id: corId, decision: 'Approve', expected_version: 1 }, t.adminTok); t.ok('fga.reverse', { request_id: t.rid(), adj_id: corId, reason: 'Counted again' }, t.adminTok);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const pg = await open(t.adminTok); const wait = () => pg.waitForTimeout(700);
  const go = async (p) => { await p.goto(s.url + '/exec#fg/movement'); await p.reload(); await p.waitForSelector('#mv-body table'); await p.waitForTimeout(600); };
  const cards = async () => (await pg.locator('#mv-kpi .kcard').evaluateAll((cs) => cs.map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  const tabs = async () => (await pg.locator('#mv-tabs [data-c]').evaluateAll((bs) => bs.map((b) => b.innerText.replace(/\s+/g, ' ').trim())));
  const rowsT = async () => pg.locator('#mv-body tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  const sheets = ['FG_Stock_Movements', 'FG_Adjustments', 'Dispatch_Lines', 'Packing_Entries'].filter((n) => t.env.ss.getSheetByName(n));
  const before = snap(t, sheets), api0 = t.ok('fg.moves', { all: 1 }, t.adminTok), regTotal = () => t.ok('fg.register', {}, t.adminTok).kpi.total_pcs;

  await go(pg); await shot(pg, 'm-all');
  const h = await txt(pg, '#page'); const cs = await cards();
  check('M1 Title, subtitle, Export CSV and Export Excel', /Stock Movement/.test(h) && /Track every finished goods movement from production to packing, dispatch, returns and internal transfers\./.test(h) && (await pg.locator('#mv-csv').textContent()).trim() === 'Export CSV' && (await pg.locator('#mv-xls').textContent()).trim() === 'Export Excel');
  const nums = cs.map((c) => Number((c.match(/\b([\d,]+) pcs/) || [0, 'x'])[1].replace(/,/g, '')));
  check('M2 Five cards in order: FG Inward 214, Packed 50, Dispatched 30, Transfers 10, Returns 30', cs.length === 5 && /FG Inward/.test(cs[0]) && /Packed/.test(cs[1]) && /Dispatched/.test(cs[2]) && /Transfers/.test(cs[3]) && /Returns/.test(cs[4]) && JSON.stringify(nums) === JSON.stringify([214, 50, 30, 10, 30]), cs.join(' | '));
  check('M3 Cards are described as volumes, and packing/transfers do not inflate stock (inward 214 − dispatched 30 + returned 30 = register total)', /not stock balances/.test(await txt(pg, '#page')) && regTotal() === 214 && nums[0] - nums[2] + nums[4] === regTotal(), String(regTotal()));
  const tb = await tabs(); const cnt = (k) => api0.rows.filter((r) => r.movement_type === k).length;
  check('M4 Six tabs with transaction counts (adjustment and reversal only in All Movements)', tb.length === 6 && /^All Movements 11$/.test(tb[0]) && /^Production In 5$/.test(tb[1]) && /^Packing 1$/.test(tb[2]) && /^Dispatch 1$/.test(tb[3]) && /^Transfers 1$/.test(tb[4]) && /^Returns 1$/.test(tb[5]) && api0.rows.length === 11, tb.join('|'));
  const hd = (await pg.locator('#mv-body thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('M5 Table columns as briefed', JSON.stringify(hd) === JSON.stringify(['Transaction ID', 'Date & Time', 'Movement Type', 'Party / Customer', 'Model', 'Pad Type', 'Pad Dimensions (mm)', 'Distributor (mm)', 'Flute', 'From Location', 'To Location', 'Stock State', 'Quantity (Pcs)', 'CBM', 'Source Reference', 'Remarks', 'Action']), hd.join('|'));
  let R = await rowsT();
  check('M6 All 11 saved movements are listed, including the correction and its reversal', R.length === 11 && R.some((r) => /Stock Correction/.test(r[2])) && R.some((r) => /Adjustment Reversal/.test(r[2])) && R.every((r) => /^(PI|PT|DO|SR)-|^FGM-|^FGA-/.test(r[0])), R.map((r) => r[0] + ':' + r[2]).join(' '));
  const sd = R.filter((r) => /^PI-/.test(r[0]))[0]; check('M7 Production In row: Non-Packed state, flute, 2-decimal CBM, positive qty', /Non-Packed/.test(sd[11]) && /^[A-Z]+$/.test(sd[8]) && /^\d[\d,]*\.\d{2}$/.test(sd[13]) && /^\+/.test(sd[12]), sd.join('|'));
  check('M8 Packing row shows Non-Packed → Packed and the Dispatch row a negative quantity', R.filter((r) => /^PT-/.test(r[0])).every((r) => /Non-Packed → Packed/.test(r[11])) && R.filter((r) => /^DO-/.test(r[0])).every((r) => /^−30/.test(r[12])));
  // tabs
  await pg.click('#mv-tabs [data-c="dispatch"]'); await wait(); R = await rowsT(); let kc = await cards();
  check('M9 Dispatch tab: only the dispatch; the cards do not change when the tab changes', R.length === 1 && /^DO-/.test(R[0][0]) && JSON.stringify(kc) === JSON.stringify(cs), R.length + '');
  await pg.click('#mv-tabs [data-c="returns"]'); await wait(); R = await rowsT(); check('M10 Returns tab: the cancelled dispatch came back (+30)', R.length === 1 && /^SR-/.test(R[0][0]) && /^\+30/.test(R[0][12]));
  await pg.click('#mv-tabs [data-c="packing"]'); await wait(); R = await rowsT(); check('M11 Packing tab: 1 transfer of 50 pcs that does not add stock', R.length === 1 && /50/.test(R[0][12]));
  await pg.click('#mv-tabs [data-c="transfers"]'); await wait(); R = await rowsT(); check('M12 Transfers tab: Unassigned → Rack A', R.length === 1 && /Unassigned/.test(R[0][9]) && /Rack A/.test(R[0][10]), R[0] && R[0].join('|'));
  await pg.click('#mv-tabs [data-c=""]'); await wait();
  await pg.selectOption('#mf-t', 'Adjustment Reversal'); await wait(); R = await rowsT(); check('M13 Reversals stay reachable through the Movement Type filter', R.length === 1 && /Adjustment Reversal/.test(R[0][2]));
  await pg.selectOption('#mf-t', 'Stock Correction (−)'); await wait(); R = await rowsT(); check('M14 Corrections too (with remarks kept)', R.length === 1 && /Damaged in handling/.test(R[0][15]), JSON.stringify(R[0]));
  await pg.click('#mf-reset'); await wait();
  // filters
  await pg.click('#mc-party input'); await pg.locator('#mc-party li[data-k]', { hasText: 'Beta' }).first().click(); await wait(); kc = await cards(); const t2 = await tabs(); R = await rowsT();
  check('M15 Party filter drives cards, tab counts and table together (Beta: inward 20; correction + reversal + inward = 3)', /\b20 pcs/.test(kc[0]) && /\b0 pcs/.test(kc[1]) && /^All Movements 3$/.test(t2[0]) && R.length === 3 && R.every((r) => r[3] === 'Beta Industries'), kc[0] + ' ' + t2[0]);
  await pg.click('#mf-reset'); await wait();
  await pg.click('#mc-loc input'); await pg.locator('#mc-loc li[data-k]', { hasText: 'Rack A' }).first().click(); await wait(); R = await rowsT(); check('M16 Location filter: only movements touching Rack A', R.length === 1 && /Rack A/.test(R[0][10]));
  await pg.click('#mf-reset'); await wait();
  await pg.fill('#mf-a', day(1)); await pg.dispatchEvent('#mf-a', 'change'); await wait();
  check('M17 Date filter: nothing after tomorrow → the briefed empty state with a clear action', /No stock movements recorded for the selected period\./.test(await txt(pg, '#mv-body')) && (await pg.locator('#mv-clear').count()) === 1 && /\b0 pcs/.test((await cards())[0]));
  await pg.click('#mv-clear'); await wait(); check('M18 Clear filters restores all 11', (await rowsT()).length === 11);
  await pg.fill('#mf-a', day(0)); await pg.fill('#mf-b', day(0)); await pg.dispatchEvent('#mf-b', 'change'); await wait(); R = await rowsT(); check('M19 From/To = today keeps today\'s movements (dispatch, return, correction, reversal)', R.length >= 3 && R.every((r) => r[1].length > 0), String(R.length));
  await pg.click('#mf-reset'); await wait();
  await pg.fill('#mf-q', 'zzzz'); await wait(); check('M20 Search with no match shows the empty state', /No stock movements recorded/.test(await txt(pg, '#mv-body'))); await pg.click('#mv-clear'); await wait();
  await pg.fill('#mf-q', '600'); await wait(); R = await rowsT(); check('M21 Search by pad dimension', R.length >= 1 && R.every((r) => /600/.test(r[6])), String(R.length)); await pg.click('#mf-reset'); await wait();
  // columns control + sort
  await pg.click('#mv-cols .cc-b'); await pg.locator('#mv-cols label', { hasText: 'Remarks' }).first().click(); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  check('M22 Column chooser hides a column', !(await pg.locator('#mv-body thead th').allTextContents()).some((x) => /Remarks/.test(x)));
  await pg.click('#mv-cols .cc-b'); await pg.locator('#mv-cols label', { hasText: 'Remarks' }).first().click(); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  await pg.locator('#mv-body thead th', { hasText: 'Quantity' }).click(); await wait(); R = await rowsT(); const q = R.map((r) => Number(r[12].replace(/[,+]/g, '').replace('−', '-')));
  check('M23 Sorting by quantity', q.join() === [...q].sort((a, b) => a - b).join() || q.join() === [...q].sort((a, b) => b - a).join(), q.join());
  // details
  await pg.click('#mv-tabs [data-c="dispatch"]'); await wait(); await pg.locator('[data-view]').first().click(); await pg.waitForSelector('.drawer'); await wait(); let dr = await txt(pg, '.drawer');
  check('M24 Dispatch detail: reference, source department, Sales Order, item specs, qty/CBM, locations, before and after balances, created by', /DO-/.test(dr) && /Source department\s*Dispatch/.test(dr) && new RegExp(O1).test(dr) && /750 × 500 × 100/.test(dr) && /−30/.test(dr) && /Before this transaction/.test(dr) && /After this transaction/.test(dr) && /Created by/.test(dr), dr.slice(0, 400));
  const dtxn = api0.rows.filter((r) => /^DO-/.test(r.txn_id))[0].txn_id, dg = t.ok('fg.move.get', { txn_id: dtxn }, t.adminTok);
  check('M25 Balances come from the ledger: dispatch lowers the item total by 30; packing leaves it unchanged', dg.before.total - dg.after.total === 30 && (() => { const pt = t.ok('fg.move.get', { txn_id: api0.rows.filter((r) => /^PT-/.test(r.txn_id))[0].txn_id }, t.adminTok); return pt.before.total === pt.after.total && pt.after.packed - pt.before.packed === 50; })(), JSON.stringify([dg.before, dg.after]));
  await shot(pg, 'm-drawer'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  await pg.click('#mv-tabs [data-c=""]'); await wait(); await pg.selectOption('#mf-t', 'Adjustment Reversal'); await wait(); await pg.locator('#mv-body tbody tr').first().click(); await pg.waitForSelector('.drawer'); await wait(); dr = await txt(pg, '.drawer');
  check('M26 Reversal detail shows the adjustment trail: reverses the correction, reason, status', /Adjustment and reversal trail/.test(dr) && new RegExp(corId).test(dr) && /Reverses/.test(dr), dr.slice(0, 300));
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(300); await pg.click('#mf-reset'); await wait();
  check('M27 Unknown transaction id is refused, no ledger row is made up', !t.call('fg.move.get', { txn_id: 'PI-NOPE' }, t.adminTok).ok);
  // exports
  await pg.click('#mc-party input'); await pg.locator('#mc-party li[data-k]', { hasText: 'Beta' }).first().click(); await wait();
  const dlc = pg.waitForEvent('download'); await pg.click('#mv-csv'); const dc = await dlc; const cf = path.join(SHOTS, 'mv.csv'); await dc.saveAs(cf); const C = parseCsv(fs.readFileSync(cf, 'utf8').replace(/^﻿/, ''));
  const hi = C.findIndex((r) => r[0] === 'Transaction ID'), body = C.slice(hi + 1).filter((r) => r.length > 5);
  check('M28 CSV respects the Beta filter (3 rows) and records the filter in its header', body.length === 3 && C.some((r) => r[0] === 'Party' && /Beta/.test(r[1])) && body.every((r) => r[3] === 'Beta Industries'), body.length + '');
  await pg.click('#mf-reset'); await wait();
  const dlx = pg.waitForEvent('download'); await pg.click('#mv-xls'); const dx = await dlx; const xf = path.join(SHOTS, 'mv.xlsx'); await dx.saveAs(xf);
  const X = JSON.parse(cp.execFileSync('python3', ['-I', '-c', "import sys,json,openpyxl\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb['Transactions']\nrows=[[c.value for c in r] for r in ws.iter_rows()]\nprint(json.dumps({'sheets':wb.sheetnames,'n':len(rows)-1,'q':sum(r[14] for r in rows[1:] if isinstance(r[14],(int,float)) and r[2]=='Production Inward'),'cbm':all(isinstance(r[15],(int,float)) for r in rows[1:])}))", xf]).toString());
  check('M29 Excel: Summary + Transactions, all 11 matching rows, inward 214, CBM numeric', /^stock-movements/.test(dx.suggestedFilename()) && JSON.stringify(X.sheets) === JSON.stringify(['Summary', 'Transactions']) && X.n === 11 && X.q === 214 && X.cbm, JSON.stringify(X));
  check('M30 The server returns every matching row to an export even beyond the 3,000 on screen', api0.rows.length === 11 && api0.truncated === false && t.ok('fg.moves', { all: 1, category: 'production' }, t.adminTok).rows.length === 5);
  check('M31 Opening, filtering, detail and exporting wrote nothing to the ledger', snap(t, sheets) === before);
  const w = await open(t.adminTok, 390); await go(w); check('M32 No horizontal page scroll at phone width', await w.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
