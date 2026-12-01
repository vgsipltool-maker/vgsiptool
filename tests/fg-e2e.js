/* Browser walk-through of the Finished Goods Department (the 13 tests of the specification) against the real backend files and an in-memory Google mock.
   node tests/fg-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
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
const n3 = (n) => Number(n).toFixed(3), n2 = (n) => (Math.round(Number(n) * 100 + 1e-9) / 100).toFixed(2);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8136), t = s.t;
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

  // ---------------------------------------------------------------- menu + settings entry ----
  await pg.goto(s.url + '/exec'); await pg.waitForSelector('.nav-group'); await pg.waitForTimeout(500);
  const groups = (await pg.locator('.nav-group > button').allTextContents()).map((x) => x.trim());
  check('Sidebar has the new group "Finished Goods Department" after the existing ones', /Finished Goods Department/.test(groups.join('|')) && groups.indexOf('Finished Goods Department') === groups.length - 1, groups.join(' | '));
  const items = (await pg.locator('#ng-fg .nav-sub > *').allTextContents()).map((x) => x.trim());
  check('Its six sub-items', JSON.stringify(items) === JSON.stringify(['Master Stock Register', 'Stock Report', 'Stock Adjustments & Transfers', 'Stock Verification', 'Stock Ageing & Dead Stock', 'Stock Movement']), items.join());
  await pg.click('#ub'); const menu = (await pg.locator('#um a').allTextContents()).map((x) => x.trim());
  check('Settings menu keeps Company settings and gains Finished Goods Store Locations', menu.indexOf('Company settings') >= 0 && menu.indexOf('Finished Goods Store Locations') === menu.indexOf('Company settings') + 1, menu.join(' | '));
  await pg.keyboard.press('Escape'); await pg.click('h1, .crumb');

  // ---------------------------------------------------------------- register: layout, KPIs, totals ----
  await go(pg, 'fg/register', '#fr-body'); await pg.waitForSelector('.fg-t');
  const head = (await pg.locator('.fg-t thead th').allTextContents()).map((x) => x.trim());
  check('Register columns exactly as asked (no Opening / Closing)', JSON.stringify(head) === JSON.stringify(['Party / Model / Pad Specification', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Distributor (mm)', 'Flute', 'Non-Packed Qty (pcs)', 'Packed Qty (pcs)', 'Total Qty (pcs)', 'Outboxes (cartons)', 'Pad CBM', 'Stock Location', 'Stock Status', 'Action']), head.join('|'));
  const lab = (await pg.locator('#fr-kpis .dl').allTextContents()).map((x) => x.trim());
  check('Four KPI cards: Non-Packed, Packed, Total Finished Stock, Total Pad CBM', JSON.stringify(lab) === JSON.stringify(['Non-Packed Stock', 'Packed Stock', 'Total Finished Stock', 'Total Pad CBM']), lab.join());
  let g = await grid(pg), k = await kv(pg, '#fr-kpis');
  check('Cutting acceptance: all 214 cut pads are Non-Packed stock, nothing packed', JSON.stringify(k) === JSON.stringify(['214', '0', '214', n2(CBM0)]) && g.length === 5, k.join() + ' rows=' + g.length);
  check('No stock locations exist yet: stock shows Unassigned and a notice says so (test 9)', g.every((r) => /Unassigned/.test(r.loc)) && /No finished goods store locations/.test(await txt(pg, '#fr-note')));
  const gen = g.filter((r) => /General Stock/.test(r.party));
  check('General Stock / Unallocated is its own row, not merged with Alpha or Beta', gen.length === 1 && gen[0].np === 24 && g.filter((r) => r.party === 'Alpha Coolers' && r.l === 750).length === 1);
  check('Distributor is the pad specification in mm (7 / 9 / 5), not a dealer', g.filter((r) => r.type === 'Side')[0].dist === '9.00' && g.filter((r) => r.model.indexOf('VGS-7500') === 0)[0].dist === '5.00' && g.filter((r) => r.model.indexOf('VGS-7300') === 0)[0].dist === '7.00');
  await shot(pg, '01-register');

  // ---------------------------------------------------------------- test 1 + 2: party / model / type filters ----
  await pickCombo(pg, '#fc-party', 'Alpha Coolers'); g = await grid(pg); k = await kv(pg, '#fr-kpis');
  check('T1 Party filter shows only that party\'s models; every Back and Side spec with qty and CBM', g.length === 3 && g.every((r) => r.party === 'Alpha Coolers') && g.map((r) => r.type + r.l + ':' + r.np).sort().join() === 'Back600:30,Back750:100,Side500:40' && JSON.stringify(k) === JSON.stringify(['170', '0', '170', n2(3.75 + 0.8 + 0.648)]), g.map((r) => r.type + r.l).join() + ' ' + k.join());
  const mo = await comboOpts(pg, '#fc-model');
  check('T1 Model list is dynamic: only Alpha\'s models', JSON.stringify(mo) === JSON.stringify(['VGS-7200', 'VGS-7500']), mo.join());
  await pickCombo(pg, '#fc-model', 'VGS-7200'); g = await grid(pg); k = await kv(pg, '#fr-kpis');
  check('T2 Model filter shows all its Back and Side specs', g.length === 2 && g.map((r) => r.type).sort().join() === 'Back,Side' && k[2] === '140', g.map((r) => r.type).join() + ' ' + k.join());
  await pickCombo(pg, '#fc-party', 'All parties'); const mo2 = await comboOpts(pg, '#fc-model');
  check('Clearing the party restores every model in the list and keeps nothing stale', mo2.length === 3 && (await grid(pg)).length === 5, mo2.join());
  await pg.selectOption('#ff-type', 'Side'); await wait(pg); g = await grid(pg);
  check('Pad Type filter: Side only', g.length === 1 && g[0].type === 'Side' && g[0].np === 40);
  await pg.selectOption('#ff-type', ''); await wait(pg);
  await pg.fill('#ff-q', '600 x 450'); await wait(pg); g = await grid(pg);
  check('Universal search by dimensions ("600 x 450")', g.length === 1 && g[0].model.indexOf('VGS-7500') === 0);
  await pg.fill('#ff-q', 'dura'); await wait(pg); const dr = await grid(pg); await pg.fill('#ff-q', 'zzz'); await wait(pg);
  check('Search matches model/resin text; unknown text gives a clear empty state', dr.length >= 2 && /No finished goods stock is available for the selected filters/.test(await txt(pg, '#fr-body')));
  await pg.click('#ff-reset'); await wait(pg); check('Reset Filters restores everything', (await grid(pg)).length === 5 && (await pg.inputValue('#ff-q')) === '');

  // ---------------------------------------------------------------- test 10: locations created in Settings appear everywhere ----
  await go(pg, 'settings/fg-locations', '#lc-new'); await pg.waitForSelector('#lc-body');
  check('Settings › Finished Goods Store Locations opens; empty state, KPI shows unassigned stock', /No locations yet/.test(await txt(pg, '#lc-body')) && (await kv(pg, '#lc-kpis'))[2] === '214');
  const addLoc = async (name, code, wh, zone, rack) => { await pg.click('#lc-new'); await pg.waitForSelector('#lf-save'); await pg.waitForTimeout(150); await pg.fill('[data-f="location_name"]', name); await pg.fill('[data-f="location_code"]', code); await pg.fill('[data-f="warehouse"]', wh); await pg.fill('[data-f="zone"]', zone); await pg.fill('[data-f="rack"]', rack); await pg.click('#lf-save'); await wait(pg); };
  await pg.click('#lc-new'); await pg.waitForSelector('#lf-save'); await pg.click('#lf-save'); await pg.waitForTimeout(700);
  check('Name and code are required', /Enter the location name/.test(await txt(pg, '#lf-sum')) && (await pg.locator('.f.bad').count()) === 2); await pg.click('.dialog [data-close]'); await pg.waitForTimeout(300);
  await addLoc('Rack A', 'ra', 'Main Store', 'Zone 1', 'A-1'); await addLoc('Rack B', 'RB', 'Main Store', 'Zone 2', 'B-1');
  let lr = await pg.locator('#lc-body tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  check('Two locations added: IDs auto-generated, codes unique and upper-cased, Active', lr.length === 2 && lr.every((r) => /^FGL-\d{4}$/.test(r[0]) && r[8] === 'Active') && lr.map((r) => r[2]).sort().join() === 'RA,RB', JSON.stringify(lr[0]));
  await pg.click('#lc-new'); await pg.waitForSelector('#lf-save'); await pg.fill('[data-f="location_name"]', 'Another'); await pg.fill('[data-f="location_code"]', 'RA'); await pg.click('#lf-save'); await wait(pg);
  check('Duplicate location code is refused', /already|unique|exists|in use/i.test(await txt(pg, '.dialog')) && (await pg.locator('#lf-save').count()) === 1); await pg.click('.dialog [data-close]'); await pg.waitForTimeout(300);
  await pg.fill('#lf-q', 'zone 2'); await wait(pg); check('Location search works (zone)', (await pg.locator('#lc-body tbody tr').count()) === 1); await pg.click('#lf-reset'); await wait(pg);
  await go(pg, 'fg/register', '#fr-body'); await pg.waitForSelector('.fg-t');
  const lo = await comboOpts(pg, '#fc-loc');
  check('T10 New Settings locations appear in the Stock Location selector (plus Unassigned)', lo.some((x) => /^Rack A/.test(x)) && lo.some((x) => /^Rack B/.test(x)) && lo.indexOf('Unassigned') >= 0, lo.join());
  check('The "no locations" notice is gone once locations exist', (await pg.locator('#fr-note .banner').count()) === 0);

  // ---------------------------------------------------------------- assigning stock to locations (one product in several locations) ----
  const viewRow = async (match) => { const i = (await grid(pg)).findIndex(match); await pg.locator('.fg-t tbody tr.fg-l').nth(i).locator('[data-v]').click(); await pg.waitForSelector('.drawer #fa-to, .drawer .rd-sub'); await pg.waitForTimeout(500); return i; };
  await viewRow((r) => r.party === 'Alpha Coolers' && r.type === 'Back' && r.l === 750);
  const dopts = (await pg.locator('#fa-to option').allTextContents()).map((x) => x.trim());
  check('T10 New locations also appear in the drawer\'s "Move to" selector', dopts.some((x) => /Rack A/.test(x)) && dopts.some((x) => /Rack B/.test(x)), dopts.join());
  await pg.selectOption('#fa-to', { label: 'Rack A (RA)' }); await pg.click('[data-mv="np"]'); await pg.waitForTimeout(900);
  await pg.waitForTimeout(900); check('Moving all 100 Back pads to Rack A: the panel follows the stock to its new location', /Rack A/.test(await txt(pg, '.drawer .dr-kv')) && (await kv(pg, '.drawer'))[2] === '100'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(400);
  await viewRow((r) => r.party === 'Alpha Coolers' && r.type === 'Side'); await pg.selectOption('#fa-to', { label: 'Rack B (RB)' }); await pg.fill('[data-q="pcs"]', '25'); await pg.click('[data-mv="np"]'); await pg.waitForTimeout(900); await pg.keyboard.press('Escape'); await pg.waitForTimeout(500);
  g = await grid(pg); k = await kv(pg, '#fr-kpis');
  const side = g.filter((r) => r.type === 'Side');
  check('Same product in two locations: Side 25 in Rack B and 15 Unassigned, as separate rows', side.length === 2 && side.some((r) => /Rack B/.test(r.loc) && r.np === 25) && side.some((r) => /Unassigned/.test(r.loc) && r.np === 15), side.map((r) => r.loc + ':' + r.np).join());
  check('Moving between locations never creates or destroys stock', k[2] === '214' && k[3] === n2(CBM0), k.join());
  await pickCombo(pg, '#fc-loc', 'Rack A'); g = await grid(pg);
  check('T3 Location filter: Rack A shows only the stock held there', g.length === 1 && g[0].np === 100 && /Rack A/.test(g[0].loc) && (await kv(pg, '#fr-kpis'))[2] === '100');
  await pickCombo(pg, '#fc-loc', 'Unassigned'); g = await grid(pg);
  check('T9 Unassigned filter shows exactly the stock that has no location', g.length === 4 && g.every((r) => /Unassigned/.test(r.loc)) && (await kv(pg, '#fr-kpis'))[2] === '89'.replace('89', String(214 - 100 - 25)), g.length + ' ' + (await kv(pg, '#fr-kpis')).join());
  await pg.click('#ff-reset'); await wait(pg);

  // ---------------------------------------------------------------- packing: Non-Packed → Packed, mixed configurations ----
  await sleep(1200);
  const A = mkp('Sales Order', O1, 0, 50, 10); await sleep(1200); const B = mkp('Sales Order', O1, 0, 30, 5);
  [A, B].forEach((id) => t.ok('pack.readiness', { entry_id: id, action: 'ready' }, stores));
  await reload(pg); g = await grid(pg); k = await kv(pg, '#fr-kpis');
  check('T6 Packing moves pads Non-Packed → Packed and the total does NOT change (214 / CBM same)', JSON.stringify(k) === JSON.stringify(['134', '80', '214', n2(CBM0)]), k.join());
  const bk = g.filter((r) => r.party === 'Alpha Coolers' && r.type === 'Back' && r.l === 750);
  check('Packed stock keeps the location of the pads packed (Rack A); the row is NOT split by packing', bk.length === 1 && /Rack A/.test(bk[0].loc) && bk[0].np === 20 && bk[0].pk === 80 && bk[0].total === 100, JSON.stringify(bk));
  check('T8 Two packing configurations (5×10 + 6×5) = 80 pcs in 11 outboxes, shown as Mixed', bk[0].box === 11 && bk[0].ppb === 'Mixed', bk[0].box + ' ' + bk[0].ppb);
  check('T4 Packed + Non-Packed = Total on every row and in the KPIs', (await grid(pg)).every((r) => r.np + r.pk === r.total) && num(k[0]) + num(k[1]) === num(k[2]));
  const rowsSum = (await grid(pg)).reduce((a, r) => a + r.cbm, 0);
  check('T5 Total Pad CBM = sum of L×W×H×pcs over the displayed rows (and equals the card and footer)', Math.abs(rowsSum - CBM0) < 0.03 && k[3] === n2(CBM0) && num((await foot(pg))[11]) === num(n2(CBM0)), n2(rowsSum));
  const ft = await foot(pg); check('Total row is visible and sums pcs and outboxes', ft[7] === '134' && ft[8] === '80' && ft[9] === '214' && ft[10] === '11', ft.join('|'));
  await pg.selectOption('#ff-status', 'Packed Only'); await wait(pg); g = await grid(pg); k = await kv(pg, '#fr-kpis');
  check('Stock Status "Packed Only": only packed pads, KPIs follow the screen', g.length === 1 && g[0].pk === 80 && g[0].np === 0 && JSON.stringify(k.slice(0, 3)) === JSON.stringify(['0', '80', '80']), k.join());
  await pg.selectOption('#ff-status', 'Non-Packed Only'); await wait(pg); g = await grid(pg); k = await kv(pg, '#fr-kpis');
  check('Stock Status "Non-Packed Only": only unpacked pads', g.every((r) => r.pk === 0 && r.box === 0) && k[1] === '0' && k[0] === '134', k.join());
  await pg.selectOption('#ff-status', 'All Stock'); await wait(pg);

  // ---------------------------------------------------------------- View panel ----
  await viewRow((r) => r.party === 'Alpha Coolers' && r.type === 'Back' && r.l === 750); const dw = await txt(pg, '.drawer');
  check('View panel: party, model, type, dimensions, distributor, location, linked SO', /Alpha Coolers/.test(dw) && /VGS-7200/.test(dw) && /Back/.test(dw) && /750 × 500 × 100/.test(dw) && /Distributor specification \(mm\)\s*7/.test(dw) && /Rack A/.test(dw) && dw.indexOf(O1) >= 0);
  const kd = await kv(pg, '.drawer');
  check('View panel: non-packed 20, packed 80, total 100, 11 outboxes; Pad CBM and Outbox CBM shown separately, never added', kd[0] === '20' && kd[1] === '80' && kd[2] === '100' && kd[3] === '11' && kd[4] === n3(PAD * 100) && kd[5] === n3(BOX * 11) && kd[6] === 'Mixed', kd.join());
  const prow = await pg.locator('.drawer table').nth(0).locator('tbody tr').evaluateAll((trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()));
  check('View panel traces each packing configuration back to its Packing Entry and Sales Order', prow.length === 3 && prow[0].indexOf(A) >= 0 && prow[1].indexOf(B) >= 0 && prow[0].indexOf(O1) >= 0 && /800 × 520 × 400/.test(prow[0]) && /Total packed/.test(prow[2]) && /\b10\b/.test(prow[0]) && /\b5\b/.test(prow[1]), prow.join(' // '));
  check('View panel lists the Cutting Entry the non-packed pads came from', (await pg.locator('.drawer a[data-cut]').count()) >= 1);
  await shot(pg, '02-view'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(400);

  // ---------------------------------------------------------------- test 7: dispatch ----
  const dids = t.ok('pack.get', { entry_id: A }, view).details.map((d) => d.packing_detail_id); await sleep(1200);
  const conf = (full) => t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: O1, dispatch_date: day(0), transport: { vehicle_no: 'HR55AB1234' }, lines: [{ packing_detail_id: dids[0], full_cartons: full, partial_cartons: 0 }] }, stores);
  const D = conf(3); if (!D.ok) throw new Error(JSON.stringify(D));
  await reload(pg); g = await grid(pg); k = await kv(pg, '#fr-kpis'); const bd = g.filter((r) => r.party === 'Alpha Coolers' && r.type === 'Back' && r.l === 750);
  check('T7 Confirmed dispatch of 3 cartons (30 pcs) deducts exactly those pcs and 3 outboxes', JSON.stringify(k.slice(0, 3)) === JSON.stringify(['134', '50', '184']) && bd[0].pk === 50 && bd[0].box === 8, k.join() + ' ' + JSON.stringify(bd[0]));
  check('T7 Dispatch cannot take more than is packed (no negative stock)', conf(9).ok === false && (await kv(pg, '#fr-kpis'))[1] === '50');
  t.ok('disp.cancel', { dispatch_id: D.data.dispatch_id, reason: 'Wrong vehicle', expected_version: 1 }, stores);
  await reload(pg); k = await kv(pg, '#fr-kpis');
  check('T7 A cancelled dispatch deducts nothing: stock is back (214)', JSON.stringify(k.slice(0, 3)) === JSON.stringify(['134', '80', '214']), k.join());
  const before = snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Cutting_Entries', 'Cutting_Entry_Sizes', 'Packing_Entries', 'Packing_Entry_Details', 'Packing_Source_Allocations', 'Packing_Dispatch_Lines']);

  // ---------------------------------------------------------------- Stock Movement ----
  await go(pg, 'fg/movement', '#mv-body'); await pg.waitForSelector('#mv-body table');
  const mh = (await pg.locator('#mv-body thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Stock Movement columns: date/time, ID, party, model, pad spec, type, qty, CBM, from/to, department, reference, user, remarks', JSON.stringify(mh) === JSON.stringify(['Transaction ID', 'Date & Time', 'Movement Type', 'Party / Customer', 'Model', 'Pad Type', 'Pad Dimensions (mm)', 'Distributor (mm)', 'Flute', 'From Location', 'To Location', 'Stock State', 'Quantity (Pcs)', 'CBM', 'Source Reference', 'Remarks', 'Action']), mh.join('|'));
  const mrows = async () => await pg.locator('#mv-body tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  let mr = await mrows(); const types = new Set(mr.map((r) => r[2].replace(/\s*(Cutting|Packing|Dispatch|Finished Goods|Stores).*$/i, '')));
  check('History holds production inward, packing transfer, dispatch outward, stock return and location transfers', ['Production Inward', 'Packing Transfer', 'Dispatch Outward', 'Stock Return', 'Location Transfer'].every((x) => mr.some((r) => r[2].indexOf(x) === 0)), [...types].join());
  check('Dispatch Outward shows a negative quantity; the return a positive one; every row has a transaction ID', mr.filter((r) => r[2].indexOf('Dispatch Outward') === 0).every((r) => /^−/.test(r[12])) && mr.filter((r) => r[2].indexOf('Stock Return') === 0).every((r) => /^\+/.test(r[12])) && mr.every((r) => /^(PI|PT|DO|SR)-|^FGM-/.test(r[0])));
  await pg.selectOption('#mf-t', 'Location Transfer'); await wait(pg); mr = await mrows();
  check('Movement type filter: only Location Transfers (3: 100 Back, 25 Side + earlier)', mr.length === 2 && mr.every((r) => r[2].indexOf('Location Transfer') === 0), mr.length + '');
  await pg.fill('#mf-q', 'rack b'); await wait(pg); check('Search finds by location name', (await mrows()).some((r) => /Rack B/.test(r[9] + r[10])));
  await pg.fill('#mf-q', 'zzzz'); await wait(pg); check('Movement search: clear empty state', /No stock movements recorded for the selected period/.test(await txt(pg, '#mv-body')));
  await pg.click('#mf-reset'); await wait(pg); await shot(pg, '03-movement');

  // ---------------------------------------------------------------- test 11: deactivation keeps history; no delete ----
  await go(pg, 'settings/fg-locations', '#lc-body'); await pg.waitForSelector('#lc-body table');
  check('No Delete action exists on locations (only Edit / Deactivate)', (await pg.locator('#lc-body button', { hasText: /delete|remove/i }).count()) === 0);
  const rb = pg.locator('#lc-body tbody tr', { hasText: 'Rack B' }); check('Stock held is shown per location (Rack B holds 25 pcs)', /25 pcs/.test(await rb.innerText()));
  await rb.locator('[data-t]').click(); await pg.waitForSelector('#lt-ok'); const warn = await txt(pg, '.dialog');
  check('T11 Deactivating a location that holds stock warns that the stock stays and history is kept', /25 pcs/.test(warn) && /stay here/.test(warn) && /never deleted/.test(warn));
  await pg.click('#lt-ok'); await wait(pg); check('Rack B is now Inactive', /Inactive/.test(await pg.locator('#lc-body tbody tr', { hasText: 'Rack B' }).innerText()));
  await go(pg, 'fg/register', '#fr-body'); await pg.waitForSelector('.fg-t'); g = await grid(pg);
  check('T11 Stock at the deactivated location is still listed, marked (inactive), totals unchanged', g.some((r) => /Rack B/.test(r.loc) && /inactive/.test(r.loc) && r.np === 25) && (await kv(pg, '#fr-kpis'))[2] === '214');
  const lo2 = await comboOpts(pg, '#fc-loc'); check('T11 Inactive location with stock stays filterable and is labelled', lo2.some((x) => /Rack B.*inactive/.test(x)), lo2.join());
  await viewRow((r) => r.party === 'Alpha Coolers' && r.type === 'Side' && /Unassigned/.test(r.loc)); const dopt2 = (await pg.locator('#fa-to option').allTextContents()).join();
  check('T11 An inactive location is no longer offered for new stock', /Rack A/.test(dopt2) && !/Rack B/.test(dopt2), dopt2); await pg.keyboard.press('Escape'); await pg.waitForTimeout(400);
  await go(pg, 'fg/movement', '#mv-body'); await pg.waitForSelector('#mv-body table'); await pickCombo(pg, '#mc-loc', 'Rack B');
  check('T11 Movement history for the deactivated location is preserved and filterable (labelled inactive)', (await mrows()).length === 1 && /Rack B/.test((await mrows())[0][10]) && (await comboOpts(pg, '#mc-loc')).some((x) => /Rack B \(inactive\)/.test(x)));

  // ---------------------------------------------------------------- test 12: exports match the screen ----
  await go(pg, 'fg/register', '#fr-body'); await pg.waitForSelector('.fg-t');
  const readXlsx = (file) => { const py = cp.spawnSync('python3', ['-I', '-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
out = {'sheets': wb.sheetnames}
out['summary'] = [[c.value for c in r] for r in wb['Summary'].iter_rows()]
out['reg'] = [[c.value for c in row] for row in wb['Stock Register'].iter_rows()]
print(json.dumps(out))`, file], { encoding: 'utf8' }); try { return JSON.parse(py.stdout); } catch (e) { console.log(py.stderr); return {}; } };
  await pickCombo(pg, '#fc-party', 'Alpha Coolers'); const gF = await grid(pg), kF = await kv(pg, '#fr-kpis'), fF = await foot(pg);
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#fr-xlsx')]); const xf = path.join(SHOTS, 'fg-filtered.xlsx'); await dx.saveAs(xf); const X = readXlsx(xf);
  check('T12 Excel opens with Summary + Stock Register sheets and a clear file name', JSON.stringify(X.sheets) === JSON.stringify(['Summary', 'Stock Register']) && /^finished-goods-stock-filtered-/.test(dx.suggestedFilename()) && /\.xlsx$/.test(dx.suggestedFilename()), JSON.stringify(X.sheets) + dx.suggestedFilename());
  const H = (X.reg || [[]])[0], body = (X.reg || []).slice(1, -1), tot = (X.reg || []).slice(-1)[0] || [], ix = (n) => H.indexOf(n);
  check('T12 Excel has the register columns plus outbox size, outbox CBM and location code', ['Party Name', 'Model Name', 'Type', 'Length (mm)', 'Width (mm)', 'H (mm)', 'Distributor (mm)', 'Non-Packed Pcs', 'Packed Pcs', 'Total Pcs', 'No. of Outboxes', 'Pcs / Outbox', 'Outbox Size L × W × H (mm)', 'Stock Location', 'Location Code', 'Total Pad CBM', 'Total Outbox CBM', 'Linked Sales Orders'].every((n) => ix(n) >= 0), H.join('|'));
  check('T12 Excel rows equal the displayed (filtered) rows: count, quantities, CBM', body.length === gF.length && JSON.stringify(body.map((r) => [r[ix('Non-Packed Pcs')], r[ix('Packed Pcs')], r[ix('Total Pcs')]]).sort()) === JSON.stringify(gF.map((r) => [r.np, r.pk, r.total]).sort()) && Math.abs(body.reduce((a, r) => a + r[ix('Total Pad CBM')], 0) - num(kF[3])) < 0.006, body.length + ' vs ' + gF.length);
  check('T12 Excel total row equals the on-screen footer and KPI cards', tot[ix('Non-Packed Pcs')] === num(fF[7]) && tot[ix('Packed Pcs')] === num(fF[8]) && tot[ix('Total Pcs')] === num(fF[9]) && tot[ix('No. of Outboxes')] === num(fF[10]) && Math.abs(tot[ix('Total Pad CBM')] - num(fF[11])) < 0.006, JSON.stringify(tot));
  check('T12 Excel summary names the filter that was applied', JSON.stringify(X.summary).indexOf('Alpha Coolers') >= 0 && JSON.stringify(X.summary).indexOf('Filtered records') >= 0);
  const outboxCol = body.map((r) => r[ix('Outbox Size L × W × H (mm)')]).filter(Boolean); check('T12 Outbox size / location fields are filled for packed lines', outboxCol.length === 2 && outboxCol.every((x) => /800/.test(x)) && body.some((r) => r[ix('Location Code')] === 'RA') && body.some((r) => r[ix('Location Code')] == null || r[ix('Location Code')] === ''), JSON.stringify(body.map((r) => [r[ix('Outbox Size L × W × H (mm)')], r[ix('Location Code')], r[ix('Stock Location')]])));
  const [dc] = await Promise.all([pg.waitForEvent('download'), pg.click('#fr-csv')]); const cf = path.join(SHOTS, 'fg-filtered.csv'); await dc.saveAs(cf); const C = parseCsv(fs.readFileSync(cf, 'utf8'));
  const ci = C.findIndex((r) => r[0] === 'Party Name'); check('T12 CSV matches the screen (rows and total)', C.slice(ci + 1).filter((r) => r[0] === 'Alpha Coolers').length === gF.length && C[C.length - 1][0] === 'TOTAL' && num(C[C.length - 1][C[ci].indexOf('Total Pcs')]) === num(fF[9]));
  await pg.selectOption('#fr-scope', 'full'); const [dxf] = await Promise.all([pg.waitForEvent('download'), pg.click('#fr-xlsx')]); const xf2 = path.join(SHOTS, 'fg-full.xlsx'); await dxf.saveAs(xf2); const X2 = readXlsx(xf2);
  const b2 = (X2.reg || []).slice(1, -1), H2 = (X2.reg || [[]])[0];
  check('T12 "Full register" export ignores the filters and holds every line; file named accordingly', b2.length === 7 && /full-register/.test(dxf.suggestedFilename()) && (X2.reg || []).slice(-1)[0][H2.indexOf('Total Pcs')] === 214 && b2.some((r) => r[0] === 'Beta Industries'), b2.length + ' ' + dxf.suggestedFilename());
  await pg.selectOption('#fr-scope', 'filtered'); await pg.click('#ff-reset'); await wait(pg);

  // ---------------------------------------------------------------- roles ----
  const pgV = await open(view); await go(pgV, 'fg/register', '#fr-body'); await pgV.waitForSelector('.fg-t');
  await pgV.locator('.fg-t tbody tr.fg-l').first().locator('[data-v]').click(); await pgV.waitForSelector('.drawer .rd-sub'); await pgV.waitForTimeout(500);
  check('Viewer can read the register and open details but cannot move stock', (await pgV.locator('.drawer .rd-sub').count()) > 0 && (await pgV.locator('[data-mv]').count()) === 0); await pgV.keyboard.press('Escape');
  await go(pgV, 'settings/fg-locations', '#lc-body'); await pgV.waitForSelector('#lc-body table');
  check('Viewer sees the locations list read-only (no Add / Edit / Deactivate)', (await pgV.locator('#lc-new').count()) === 0 && (await pgV.locator('#lc-body button').count()) === 0);
  await pgV.click('#ub'); check('Viewer\'s settings menu has no Finished Goods Store Locations entry', (await pgV.locator('#um a', { hasText: 'Finished Goods Store Locations' }).count()) === 0); await pgV.close();
  const pgSa = await open(sales); await pgSa.goto(s.url + '/exec'); await pgSa.waitForSelector('.nav'); check('Sales role does not see the Finished Goods group', (await pgSa.locator('#ng-fg').count()) === 0);
  await pgSa.goto(s.url + '/exec#fg/register'); await pgSa.waitForTimeout(900); check('Sales role cannot open the Stock Register directly', /cannot open/.test(await txt(pgSa, '#page'))); await pgSa.close();
  const pgSt = await open(stores); await go(pgSt, 'fg/register', '#fr-body'); await pgSt.waitForSelector('.fg-t');
  await pgSt.locator('.fg-t tbody tr.fg-l').first().locator('[data-v]').click(); await pgSt.waitForSelector('.drawer .rd-sub'); await pgSt.waitForTimeout(500);
  check('Stores user can move stock between locations, but cannot manage the locations master', (await pgSt.locator('.drawer .rd-sub', { hasText: 'Assign / move' }).count()) === 1 && (await pgSt.locator('#fa-go').count()) === 0); await pgSt.close();

  // ---------------------------------------------------------------- test 13: nothing in the other modules changed ----
  check('T13 Sales, Customers, Cutting, Packing and Dispatch records were not touched by any Finished Goods action', before === snap(t, ['Sales_Orders', 'Sales_Order_Pads', 'Customers', 'Cutting_Entries', 'Cutting_Entry_Sizes', 'Packing_Entries', 'Packing_Entry_Details', 'Packing_Source_Allocations', 'Packing_Dispatch_Lines']));
  check('Audit chain is intact after all the actions', t.ok('audit.verify', {}, t.adminTok).ok === true);
  const REG = { 'sales/orders': 'Sales Orders', 'pack/dashboard': 'Packing Dashboard', 'pack/orders': 'Order-Wise Packing Status', 'dispatch/dashboard': 'Dispatch Dashboard', 'dispatch/register': 'Dispatch Register', 'prod/cutting': 'Daily Cutting Report' };
  for (const h of Object.keys(REG)) { await go(pg, h, 'h1'); const h1 = await txt(pg, 'h1'); check('T13 Regression: ' + h + ' still loads', h1.length > 0 && !/cannot open|Not found/.test(h1 + (await txt(pg, '#page')).slice(0, 80)), h1); }
  await go(pg, 'sales/orders', 'h1'); await pg.waitForTimeout(500); check('T13 Regression: Sales orders list shows the orders', (await pg.locator('#page table tbody tr').count()) >= 2);
  await go(pg, 'rm/stock', 'h1'); check('T13 Regression: Raw Material stock page still loads', (await txt(pg, 'h1')).length > 0);

  // ---------------------------------------------------------------- phone width ----
  const pgM = await open(stores, 390); await go(pgM, 'fg/register', '#fr-body'); await pgM.waitForSelector('.fg-t'); await pgM.waitForTimeout(400);
  check('Register is usable at phone width (page does not scroll sideways; the table scrolls inside its box)', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2 && document.querySelector('.fg-wrap').scrollWidth > document.querySelector('.fg-wrap').clientWidth)); await shot(pgM, '04-register-phone');
  await go(pgM, 'fg/movement', '#mv-body'); await pgM.waitForTimeout(500); check('Stock Movement at phone width: no page-level horizontal scroll', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
  await go(pgM, 'settings/fg-locations', '#lc-body'); await pgM.waitForTimeout(400); check('Locations page at phone width: no page-level horizontal scroll', await pgM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)); await pgM.close();
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
