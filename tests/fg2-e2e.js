/* Browser walk-through of the Finished Goods Department part 2 (Stock Report, Adjustments & Transfers, blind Stock Verification, Ageing) against the real backend files and an in-memory Google mock.
   node tests/fg2-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-fg'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const n3 = (n) => Number(n).toFixed(3);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8137), t = s.t;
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
  const E1 = cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40), Z('Back', 600, 450, 80, 30)]);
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
  const grid = async (pg) => (await pg.locator('.fg-t tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())))).map((c) => ({ party: c[0], model: c[1], type: c[2], l: num(c[3]), w: num(c[4]), h: num(c[5]), dist: c[6], np: num(c[7]), pk: num(c[8]), total: num(c[9]), box: num(c[10]), ppb: c[11], loc: c[12], cbm: num(c[13]) }));
  const foot = async (pg) => (await pg.locator('.fg-t tfoot td').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const reload = async (pg) => { await pg.reload(); await pg.waitForSelector('#fr-body .fg-t, #fr-body .empty'); await pg.waitForTimeout(400); };
  const wait = async (pg) => { await pg.waitForTimeout(900); };
  const pickCombo = async (pg, host, label) => { await pg.click(host + ' input'); await pg.waitForSelector(host + ' li[data-k]'); await pg.locator(host + ' li[data-k]', { hasText: label }).first().click(); await wait(pg); };
  const comboOpts = async (pg, host) => { await pg.click(host + ' input'); await pg.waitForSelector(host + ' li'); const o = (await pg.locator(host + ' li[data-k]').allTextContents()).map((x) => x.trim()).filter((x, i) => i > 0); await pg.keyboard.press('Escape'); await pg.waitForTimeout(150); return o; };

  // an extra planning user, plus two store locations
  const plan = t.mkUser('Planner', 'plan@vgs.test', 'Planning'); clear('plan@vgs.test');
  const LA = t.ok('fg.loc.save', { location_name: 'Rack A', location_code: 'A1' }, t.adminTok).location_id, LB = t.ok('fg.loc.save', { location_name: 'Rack B', location_code: 'B1' }, t.adminTok).location_id;
  const pg = await open(t.adminTok);
  const FWORDS = /ERP|system stock|difference|shortage|excess|expected|variance/i;

  // ---------------------------------------------------------------- sidebar ----
  await pg.goto(s.url + '/exec'); await pg.waitForSelector('.nav-group'); await pg.waitForTimeout(500);
  const items = (await pg.locator('#ng-fg .nav-sub > *').allTextContents()).map((x) => x.trim());
  check('U1 Sidebar order: Master Stock Register, Stock Report, Adjustments & Transfers, Verification, Ageing (+ Stock Movement kept)', JSON.stringify(items) === JSON.stringify(['Master Stock Register', 'Stock Report', 'Stock Adjustments & Transfers', 'Stock Verification', 'Stock Ageing & Dead Stock', 'Stock Movement']), items.join());

  // ---------------------------------------------------------------- Stock Report ----
  await go(pg, 'fg/report', '#fr-go'); await pg.waitForSelector('#fr-body .kcard');
  check('U2 Report page: filters Period, Party, Model, Pad Type, Packed/Non-Packed, Location + Generate / Reset / Export', (await pg.locator('#fr-seg [data-m]').allTextContents()).join('|') === 'Daily|Weekly|Monthly|Custom Date Range' && (await pg.locator('#fr-f label').allTextContents()).map((x) => x.trim()).filter(Boolean).join('|').replace(/\*/g, '') === 'Party|Model|Pad Type|Packed / Non-Packed|Stock Location|Search' && await pg.locator('#fr-go').isVisible() && await pg.locator('#fr-reset').isVisible() && /Excel/.test(await txt(pg, '#fr-xls')));
  await pg.click('#fr-seg [data-m="custom"]'); await pg.fill('#fr-a', day(-10)); await pg.fill('#fr-b', day(0)); await pg.click('#fr-go'); await wait(pg);
  const heads = (await pg.locator('#fr-body thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('U3 Report columns in the requested order', JSON.stringify(heads) === JSON.stringify(['Party / Model / Pad Specification', 'Pad Type', 'Flute', 'Opening Qty (pcs)', 'Inward Qty (pcs)', 'Packed Qty (pcs)', 'Unpacked Qty (pcs)', 'Dispatched Qty (pcs)', 'Net Adjustments & Returns (pcs)', 'Closing Qty (pcs)', 'Closing CBM']), heads.join('|'));
  const kp = await kv(pg, '#fr-body'); const CB = Number(CBM0).toFixed(2);
  check('U4 Dashboard: Opening 0, Inward 214, Dispatched 0, Closing 214 pcs and its CBM', JSON.stringify(kp.slice(0, 4)) === JSON.stringify(['0', '214', '0', '214']) && kp[4] === CB, kp.join());
  const rowsR = await pg.locator('#fr-body tbody tr.fg-l').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => Number(c.innerText.replace(/,/g, '').replace(/−/g, '-').split('\n')[0].replace(/[^\d.\-]/g, '')))));
  check('U5 Each line: Closing = Opening + Inward − Dispatched + adj, and Packed + Unpacked = Closing', rowsR.length >= 4 && rowsR.every((c) => c[9] === c[3] + c[4] - c[7] + (c[8] || 0) && c[5] + c[6] === c[9]), JSON.stringify(rowsR).slice(0, 200));
  const ft = (await pg.locator('#fr-body tfoot td').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  check('U6 Totals row matches (214 pcs, CBM)', ft[9] === '214' && ft[10] === CB, ft.join('|'));
  await pg.selectOption('#fr-type', 'Side'); await pg.click('#fr-go'); await wait(pg); check('U7 Pad Type filter: Side only (40 pcs)', (await kv(pg, '#fr-body'))[3] === '40');
  await pg.click('#fr-reset'); await wait(pg); check('U8 Reset Filters returns to the weekly view with nothing filtered', (await pg.inputValue('#fr-mode')) === 'weekly' && (await pg.inputValue('#fr-type')) === '');
  await pg.click('#fr-seg [data-m="custom"]'); await pg.fill('#fr-a', day(-10)); await pg.fill('#fr-b', day(0)); await pg.click('#fr-go'); await wait(pg);
  await pg.locator('#fr-body tbody tr.fg-l').first().click(); await pg.waitForSelector('.drawer'); check('U9 A report line opens its opening→closing breakdown (with packed-during-period)', /Packed during period/.test(await txt(pg, '.drawer')) && /Closing stock/.test(await txt(pg, '.drawer'))); await pg.keyboard.press('Escape'); await wait(pg);
  const dl = pg.waitForEvent('download'); await pg.click('#fr-xls'); const d1 = await dl; check('U10 Export to Excel downloads a named .xlsx', /^stock-report-.*\.xlsx$/.test(d1.suggestedFilename()), d1.suggestedFilename());
  await shot(pg, 'u-report');

  // ---------------------------------------------------------------- Adjustments ----
  const pgS = await open(stores); await go(pgS, 'fg/adjust', '#fa-new'); await pgS.waitForTimeout(500);
  check('U11 Adjustments: empty register at first, with the New button', /No stock adjustments or transfers are available for the selected filters\./.test(await txt(pgS, '#fa-body')) && (await pgS.locator('#fa-first').count()) === 1);
  await pgS.click('#fa-new'); await pgS.waitForSelector('.overlay .dialog');
  await pgS.selectOption('.dialog [data-f="txn_type"]', 'Stock Correction (−)'); await pgS.click('#fm-line input'); await pgS.locator('#fm-line li[data-k]', { hasText: 'VGS-7300' }).first().click();
  check('U12 Picking a stock line fills its specification read-only from the Master Stock Register', /Beta Industries/.test(await txt(pgS, '#fm-spec')) && /750/.test(await txt(pgS, '#fm-spec')) && /Non-Packed/.test(await txt(pgS, '#fm-avail')));
  await pgS.selectOption('.dialog [data-f="bucket"]', 'Non-Packed'); await pgS.fill('.dialog [data-f="pcs"]', '9999'); await pgS.fill('.dialog [data-f="reason"]', 'Damaged in handling'); await pgS.click('#fm-ok'); await wait(pgS);
  check('U13 Removing more than exists is refused (no negative stock)', /Only \d+ non-packed pieces are available/.test(await txt(pgS, '.dialog')) || /never go below zero/.test(await txt(pgS, '.dialog')), (await txt(pgS, '.dialog')).slice(0, 200));
  await pgS.fill('.dialog [data-f="pcs"]', '5'); await pgS.click('#fm-ok'); await wait(pgS);
  check('U14 A Stores correction is saved as Pending Approval', /Pending Approval/.test(await txt(pgS, '#fa-body')) && /−5/.test(await txt(pgS, '#fa-body')));
  const regBefore = t.ok('fg.register', {}, t.adminTok).kpi; await pg.goto(s.url + '/exec#fg/adjust'); await pg.reload(); await pg.waitForSelector('#fa-body'); await wait(pg);
  await pg.click('[data-dec]'); await pg.waitForSelector('.dialog'); await pg.click('#dc-ok'); await wait(pg);
  check('U15 Admin approves: status Approved and the Master Stock Register drops by 5', /Approved/.test(await txt(pg, '#fa-body')) && t.ok('fg.register', {}, t.adminTok).kpi.total_pcs === regBefore.total_pcs - 5, JSON.stringify(regBefore));
  await pg.click('#fa-new'); await pg.waitForSelector('.dialog'); await pg.selectOption('.dialog [data-f="txn_type"]', 'Location Transfer'); await pg.click('#fm-line input'); await pg.locator('#fm-line li[data-k]', { hasText: 'VGS-7300' }).first().click();
  await pg.selectOption('.dialog [data-f="bucket"]', 'Non-Packed'); await pg.selectOption('#fm-to', LA); await pg.fill('.dialog [data-f="pcs"]', '4'); await pg.fill('.dialog [data-f="reason"]', 'Shift to rack A'); await pg.click('#fm-ok'); await wait(pg);
  check('U16 Location transfer posts immediately: Unassigned → Rack A, 4 pcs', /Location Transfer/.test(await txt(pg, '#fa-body')) && /Rack A/.test(await txt(pg, '#fa-body')));
  await pg.locator('[data-rev]').first().click(); await pg.waitForSelector('.dialog'); await pg.fill('.dialog [data-f="reason"]', 'Moved by mistake'); await pg.click('#rv-ok'); await wait(pg);
  check('U17 A transfer is reversed by a mirrored transfer (original stays)', /Reversed/.test(await txt(pg, '#fa-body')) && (await pg.locator('#fa-body tbody tr').count()) >= 3);
  const cols = (await pg.locator('#fa-body thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()).filter(Boolean);
  check('U18 Register columns (Excel-style)', JSON.stringify(cols) === JSON.stringify(['Transaction ID', 'Transaction Date', 'Transaction Type', 'Party / Customer', 'Model', 'Pad Specification / Details', 'Reason', 'From Location', 'To Location', 'Quantity (pcs)', 'Approval Status', 'Transaction Status', 'Actions']), cols.join('|'));
  await shot(pg, 'u-adjust');

  // ---------------------------------------------------------------- Verification (blind) ----
  await go(pgS, 'fg/verify', '#fv-body'); await pgS.waitForSelector('#fv-start'); const vtxt = await txt(pgS, '#page');
  check('U19 Verification home: one status strip, no KPI cards, no tabs for the storekeeper', /Pending/.test(vtxt) && (await pgS.locator('#fv-strip').count()) === 1 && (await pgS.locator('#page .kcard').count()) === 0 && !/Weekly Requirement|Completed This Week|Stock Lines Checked|Discrepancy Lines/i.test(vtxt) && (await pgS.locator('#fv-tabs').count()) === 0, vtxt.slice(0, 200));
  await pgS.click('#fv-start'); await pgS.waitForSelector('#fv-loc'); await pgS.selectOption('#fv-loc', '__all'); await pgS.waitForSelector('.fgv-in');
  const vh = (await pgS.locator('.fgv-t thead th').allTextContents()).map((x) => x.trim()).filter(Boolean);
  check('U20 Count sheet columns: spec + location + status + Actual Physical Stock (Pcs); no ERP/difference columns, no remarks', JSON.stringify(vh) === JSON.stringify(['Party', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Height (mm)', 'Distributor (mm)', 'Flute', 'Stock Location', 'Stock Status', 'Actual Physical Stock (Pcs)']) && (await pgS.locator('#page textarea').count()) === 0 && !/remark/i.test(await txt(pgS, '#page')), vh.join('|'));
  check('U21 Blind: nothing on the count page mentions ERP stock, difference, shortage or excess', !FWORDS.test(await txt(pgS, '#page')), (await txt(pgS, '#page')).match(FWORDS) + '');
  const nIn = await pgS.locator('.fgv-in').count(); check('U22 Every Master Stock line is listed automatically', nIn >= 5, String(nIn));
  await pgS.click('#fv-sub'); await wait(pgS); check('U23 Submitting with uncounted lines is refused (blank is not zero)', /not counted yet/.test(await txt(pgS, '#fv-sum')) && (await pgS.locator('.fgv-miss').count()) === nIn);
  await pgS.locator('.fgv-in').first().fill('-3'); check('U24 A negative entry is flagged', await pgS.locator('.fgv-in').first().evaluate((e) => e.classList.contains('bad')));
  // the true quantities (from the register) so that one line can be made short, one excess and one zero
  const truth = await pgS.locator('.fgv-t tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.trim())));
  const reg = t.ok('fg.register', {}, t.adminTok).rows; const find = (c) => reg.filter((r) => r.party_name === c[0] && r.component === c[2] && Number(r.length_mm) === Number(c[3].replace(/,/g, '')) && Number(r.width_mm) === Number(c[4].replace(/,/g, '')) && (r.location_id ? r.location_name : 'Unassigned') === c[8])[0];
  const ins = pgS.locator('.fgv-in'); let shortIdx = -1, exIdx = -1, zeroIdx = -1;
  for (let i = 0; i < nIn; i++) { const r = find(truth[i]), q = truth[i][9] === 'Packed' ? r.packed_pcs : r.nonpacked_pcs; let v = q; if (i === 0) { v = Math.max(0, q - 3); shortIdx = i; } else if (i === 1) { v = q + 2; exIdx = i; } else if (i === 2 && q > 0) { v = 0; zeroIdx = i; } await ins.nth(i).fill(String(v)); await ins.nth(i).blur(); }
  await wait(pgS);
  await pgS.click('#fv-add'); await pgS.waitForSelector('.dialog'); await pgS.selectOption('#ul-party', '__general'); await pgS.selectOption('.dialog [data-f="component"]', 'Back'); await pgS.fill('.dialog [data-f="length_mm"]', '333'); await pgS.fill('.dialog [data-f="width_mm"]', '222'); await pgS.fill('.dialog [data-f="thickness_mm"]', '44');
  await pgS.selectOption('.dialog [data-f="flute"]', { index: 1 }); await pgS.selectOption('.dialog [data-f="bucket"]', 'Non-Packed'); await pgS.selectOption('#ul-loc', LA); await pgS.fill('.dialog [data-f="actual_pcs"]', '7'); await pgS.click('#ul-ok'); await wait(pgS);
  check('U25 + Add Unlisted Stock adds a flagged "Unlisted Physical Stock" line', /Unlisted Physical Stock/.test(await txt(pgS, '.fgv-t')) && (await pgS.locator('.fgv-in').count()) === nIn + 1);
  const regAfterAdd = t.ok('fg.register', {}, t.adminTok).kpi.total_pcs; check('U26 The unlisted entry did not change Master Stock', regAfterAdd === t.ok('fg.register', {}, t.adminTok).kpi.total_pcs && regAfterAdd === regBefore.total_pcs - 5);
  await shot(pgS, 'u-count');
  await pgS.click('#fv-sub'); await pgS.waitForSelector('.dialog'); await pgS.click('#cf-ok'); await pgS.waitForSelector('.fgv-done');
  const dtxt = await txt(pgS, '#page'); check('U27 Submit gives a simple confirmation, locked, with no numbers or differences', /Physical verification submitted/.test(dtxt) && !FWORDS.test(dtxt) && /Partially Completed|Completed/.test(dtxt), dtxt.slice(0, 200));
  await pgS.click('#fv-back'); await wait(pgS); check('U28 After submitting the storekeeper still sees only the status (72-hour wait shown), no results', !FWORDS.test((await txt(pgS, '#page')).replace(/72 hours after the first/, '')) && /after .* \(72 hours/.test(await txt(pgS, '#page')), (await txt(pgS, '#page')).slice(0, 220));
  const pageText = await pgS.evaluate(() => document.body.innerText); check('U29 Storekeeper cannot reach the discrepancy report', (await pgS.locator('#fv-tabs').count()) === 0 && !/Discrepancy Report/.test(pageText));

  // supervisor
  await go(pg, 'fg/verify', '#fv-tabs'); await pg.click('#fv-tabs [data-t="review"]'); await pg.waitForSelector('.fgv-rt'); await wait(pg);
  const rh = (await pg.locator('.fgv-rt thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()).filter(Boolean);
  check('U30 Discrepancy report columns incl. ERP Stock, Actual, Difference (Pcs & CBM), Result', ['System Qty (Pcs)', 'Physical Qty (Pcs)', 'Difference (Pcs)', 'Difference (CBM)', 'Discrepancy Status', 'Packed / Non-Packed'].every((c) => rh.indexOf(c) >= 0), rh.join('|'));
  const cl = (k) => pg.locator('.fgv-rt tbody tr.' + k).count();
  check('U31 Colours: green matched, red shortage, amber excess, distinct unlisted', (await cl('fgv-ok')) >= 1 && (await cl('fgv-short')) >= 1 && (await cl('fgv-excess')) >= 1 && (await cl('fgv-unl')) === 1, [await cl('fgv-ok'), await cl('fgv-short'), await cl('fgv-excess'), await cl('fgv-unl')].join());
  const rev = await pg.locator('.fgv-rt tbody tr.fgv-short').first().innerText(); check('U32 A shortage shows its negative difference', /−3/.test(rev), rev.replace(/\s+/g, ' ').slice(0, 160));
  await pg.click('#rv-chips [data-f="Excess"]'); await wait(pg); check('U33 Filter chip narrows to excess lines only', (await pg.locator('.fgv-rt tbody tr').count()) === (await cl('fgv-excess')) && (await cl('fgv-excess')) >= 1); await pg.click('#rv-chips [data-f="All"]'); await wait(pg);
  const stockBefore = t.ok('fg.register', {}, t.adminTok).kpi.total_pcs; await pg.locator('[data-adj]').first().click(); await pg.waitForSelector('.dialog'); await wait(pg);
  check('U34 "Adjust stock" opens a linked correction with the type and status fixed', /Verification line/.test(await txt(pg, '.dialog')) && await pg.locator('.dialog [data-f="bucket"]').isDisabled());
  await pg.fill('.dialog [data-f="reason"]', 'Verification result'); await pg.click('#fm-ok'); await wait(pg);
  check('U35 Stock changes only after the supervisor posts it; the line then shows its adjustment', /Adjusted|Pending approval/.test(await txt(pg, '.fgv-rt')) && t.ok('fg.register', {}, t.adminTok).kpi.total_pcs !== stockBefore, String(stockBefore));
  await shot(pg, 'u-review');
  await pg.click('#fv-tabs [data-t="history"]'); await pg.waitForSelector('#hv-tbl'); await wait(pg); const hh = await txt(pg, '#hv-tbl');
  check('U36 History: permanent list with week, completion time, verified by, line counts and reconciliation', /FGV-/.test(hh) && /Verification ID/.test(hh) && /Reconciliation Status/.test(hh) && /Store Keeper/.test(hh), hh.slice(0, 200));
  await shot(pg, 'u-history');
  const pgP = await open(plan); await go(pgP, 'fg/verify', '#fv-tabs'); check('U37 Planning sees the discrepancy report and history, not the count', (await pgP.locator('#fv-tabs [data-t]').allTextContents()).join() === 'Discrepancy Report,History');
  await pgS.goto(s.url + '/exec#fg/verify'); await pgS.reload(); await pgS.waitForSelector('#fv-body'); await wait(pgS); check('U38 A second verification inside 72 hours cannot be started', (await pgS.locator('#fv-start').isDisabled()) && /72 hours/.test(await txt(pgS, '#page')));

  // ---------------------------------------------------------------- Ageing ----
  await go(pg, 'fg/ageing', '#ag-csv'); await pg.waitForSelector('#ag-body .fgg-t'); await wait(pg);
  const ak = await kv(pg, '#ag-kpi'); const totNow = t.ok('fg.register', {}, t.adminTok).kpi.total_pcs;
  check('U39 Ageing KPIs: Total FG inventory equals the Master Stock Register; 30/60/90-day stock (3-day-old stock = 0)', ak[0] === String(totNow) && ak[1] === String(totNow) && ak[2] === '0' && ak[3] === '0' && ak[4] === '0', ak.join());
  const ah = (await pg.locator('.fgg-t thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim()); check('U40 Ageing columns incl. Original FG Inward Date, Age, Available Pcs/CBM, Ageing Category', ['Receipt Lot / Inward Ref', 'Original FG Inward Date', 'Age (Days)', 'Age Group', 'Party / Customer', 'Pad Dimensions (mm)', 'Remaining Qty (Pcs)', 'Remaining CBM', 'Action', 'Stock Location', 'Packed / Non-Packed'].every((c) => ah.indexOf(c) >= 0), ah.join('|'));
  check('U41 Age counted from the cutting date (3 days) and rows are Normal', /^3$/.test((await pg.locator('.fgg-t tbody tr').first().locator('td').nth(2).innerText()).trim()) && (await pg.locator('.fgg-t tbody tr.fgg-n').count()) >= 1);
  await pg.selectOption('#ag-g', '91+'); await wait(pg); check('U42 Age group filter 91+ shows nothing for fresh stock', /No stock matches/.test(await txt(pg, '#ag-body'))); await pg.selectOption('#ag-g', '');
  await pg.selectOption('#ag-st', 'Packed'); await wait(pg); check('U43 Packed/Non-Packed filter works', (await pg.locator('.fgg-t tbody tr').count()) === 0 || (await pg.locator('.fgg-t tbody tr td:nth-child(11)').allTextContents()).every((x) => x.trim() === 'Packed')); await pg.selectOption('#ag-st', ''); await wait(pg);
  await pg.locator('.fgg-t tbody tr').first().click(); await pg.waitForSelector('.drawer'); await wait(pg); check('U44 A lot opens its batch detail with its history', /History of this lot/.test(await txt(pg, '.drawer')) && /Original FG inward/.test(await txt(pg, '.drawer'))); await pg.keyboard.press('Escape');
  const dl2 = pg.waitForEvent('download'); await pg.click('#ag-xls'); const d2 = await dl2; check('U45 Ageing exports to Excel', /^stock-ageing-.*\.xlsx$/.test(d2.suggestedFilename()));
  await shot(pg, 'u-ageing');

  // ---------------------------------------------------------------- roles + regression ----
  const gv = await open(t.mkUser('View Three', 'v3@vgs.test', 'Viewer')); clear('v3@vgs.test'); await gv.goto(s.url + '/exec'); await gv.waitForSelector('.nav-group'); await gv.waitForTimeout(500);
  const vi = (await gv.locator('#ng-fg .nav-sub > *').allTextContents()).map((x) => x.trim()); check('U46 Viewer sees the reports but not Stock Verification', vi.indexOf('Stock Report') >= 0 && vi.indexOf('Stock Verification') < 0, vi.join());
  await go(gv, 'fg/verify', 'h1'); check('U47 Viewer opening Verification directly is refused', /cannot open/.test(await txt(gv, '#page')));
  for (const h of ['fg/register', 'fg/movement', 'rm/stock', 'sales/orders']) { await go(pg, h, 'h1'); check('U48 Regression: ' + h + ' still loads', (await txt(pg, 'h1')).length > 0 && !/cannot open|Not found/.test(await txt(pg, '#page'))); }
  const pgM = await open(stores, 390); for (const h of ['fg/report', 'fg/adjust', 'fg/verify', 'fg/ageing']) { await go(pgM, h, 'h1'); await pgM.waitForTimeout(600); check('U49 Phone width ' + h + ': no page-level horizontal scroll', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)); }
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 500));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
