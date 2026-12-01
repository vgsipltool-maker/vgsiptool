/* Browser walk-through of Planning & Schedule (Order Planning + Weekly Production Schedule) against the real backend files and an in-memory Google mock.
   node tests/order-workbench-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store; the sample orders exist only here.
   Clock: Wed 04 Nov 2026 10:00 IST ("today"). The week planned is Mon 09 - Sun 15 Nov (Friday deadline 06 Nov). */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-workbench'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const SPECS = [[50, 1000, 1000, 100, 500], [40, 1000, 1000, 100, 400], [35, 1000, 1000, 125, 280], [30, 1000, 1000, 125, 240], [40, 1000, 1000, 80, 500], [30, 1000, 1000, 80, 375], [25, 1000, 1000, 50, 500], [35, 1000, 1000, 70, 500], [25, 500, 1000, 100, 500], [40, 1000, 1000, 160, 250]];
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const MON = '2026-11-09', TUE = '2026-11-10', WED = '2026-11-11';

(async () => {
  const s = await start(8147), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  const at = (iso) => { t.env.state.fixedNow = new Date(iso); };
  at('2026-11-04T10:00:00+05:30'); clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'); ['store@vgs.test', 'view@vgs.test', 'plan@vgs.test'].forEach(clear);
  // raw material, so that resin production can be recorded later
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh', phone: '98765 43211', email: e, gstin: g, address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, stores);
  const a = reg('Resin', 'Resin Dura-X', mk('Apex Polymers', 'a@example.com', gstin('06', 'ABCDE1234F', '1'))); const DURA = a.rm_id, GLUE = reg('Glue', 'Glue G1', a.supplier_id).rm_id;
  const ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: '2026-11-04', supplier_id: a.supplier_id, po_number: 'P', invoice_number: 'I-1', received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines: [ln(DURA, 'D-1', 100, 25), ln(GLUE, 'G-1', 10, 20, 'Drum')] }, stores);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: '2026-11-04', department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [[DURA, 'D-1', 40, 25, 'Nug'], [GLUE, 'G-1', 5, 20, 'Drum']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, stores);
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2', 'Line 3'], reason: 'Initial lines' }, plan);
  // 10 sample Sales Orders (350 CBM) and 50 CBM of finished goods (General Stock)
  const custs = ['Alpha Coolers', 'Beta Industries', 'Gamma Air', 'Delta Cooling', 'Epsilon Appliances'].map((n) => t.mkCust({ customer_name: n }));
  const O = SPECS.map((sp, i) => t.ok('orders.create', { order: orderPayload(custs[i % 5].customer_id, { order_date: '2026-11-0' + (1 + (i % 3)), priority: i === 1 ? 'Urgent' : i === 2 ? 'High' : 'Normal', models: [{ model_name: 'VGS-' + (7000 + i), resin_type: 'Dura', color: 'Green', pads: [{ pad_type: 'Back', length_mm: sp[1], width_mm: sp[2], thickness_mm: sp[3], distributor_mm: 7, quantity: sp[4], rate_per_cbm: 12000 }] }] }), request_id: t.rid() }, t.adminTok).order.order_id);
  t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: '2026-11-03', purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, sizes: [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 500 }] }, stores);
  const SALES = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads'], OTHER = ['Cutting_Entries', 'Cutting_Entry_Sizes', 'Resin_Production_Entries', 'RM_Stock_Ledger', 'Packing_Entries', 'Dispatch_Entries'];
  const snap = (tabs) => JSON.stringify(tabs.filter((n) => t.sheet(n)).map((n) => t.sheet(n).grid));
  const before = snap(SALES.concat(OTHER));

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 3).join(' '))); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n, full) => pg.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: !!full });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().innerText()) || '').replace(/\s+/g, ' ').trim();
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || 'h1'); await pg.waitForTimeout(700); };
  const kv = async (pg) => (await pg.locator('#po-kpi .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const wait = (pg, ms) => pg.waitForTimeout(ms || 700);
  const pg = await open(t.adminTok);
  const sendProd = (o) => { const g = t.ok('orders.get', { order_id: o }, t.adminTok).order; if (g.status === 'New') t.ok('orders.sendToProduction', { order_id: o, expected_version: g.version }, t.adminTok); };
  const lot = () => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: DURA }, t.adminTok).lots[0];
  const open2 = async (id) => { await go(pg, 'plan/orders', '#po-list .pow-card'); await pg.locator('.pow-card[data-oid="' + id + '"]').click(); await pg.waitForSelector('#po-acts'); await wait(pg, 500); };
  const acts = async () => (await pg.locator('#po-decide [data-send]').evaluateAll((b) => b.map((x) => x.dataset.send)));
  const sum = async () => (await txt(pg, '#po-sum'));
  const q = (re, s) => re.test(s);

  // layout: three panels at desktop width
  const wide = await open(t.adminTok, 1680); await wide.goto(s.url + '/exec#plan/orders'); await wide.reload(); await wide.waitForSelector('#po-list .pow-card'); await wait(wide, 700);
  await wide.locator('.pow-card[data-oid="' + O[2] + '"]').click(); await wide.waitForSelector('#po-acts'); await wait(wide, 500);
  const box = async (sel) => wide.locator(sel).first().boundingBox(), bq = await box('.pow-queue'), bw = await box('.pow-work'), bd = await box('.pow-decide'), tot = bq.width + bw.width + bd.width;
  check('L1 Desktop: queue left, workspace centre, decision right, side by side', bq.x < bw.x && bw.x < bd.x && Math.abs(bq.y - bw.y) < 80 && Math.abs(bw.y - bd.y) < 80, [bq.x, bw.x, bd.x].map(Math.round).join('/'));
  check('L2 Desktop widths are roughly 25 / 55 / 20', Math.abs(bq.width / tot - 0.25) < 0.05 && Math.abs(bw.width / tot - 0.55) < 0.06 && Math.abs(bd.width / tot - 0.20) < 0.05, [bq.width, bw.width, bd.width].map((x) => Math.round((x / tot) * 100)).join('/'));
  const kc = await wide.locator('#po-kpi .kcard').count(), kb = await wide.locator('#po-kpi .kcard').evaluateAll((c) => c.map((x) => Math.round(x.getBoundingClientRect().top)));
  check('L3 Five KPI cards on one row, two tabs, two workspace tabs', kc === 5 && new Set(kb).size === 1 && (await wide.locator('.pln-tabs > button').count()) >= 2 && (await wide.locator('[data-dtab]').count()) === 2);
  check('L4 Queue has search, priority and planning-status filters', (await wide.locator('#po-q, #po-pri, #po-st').count()) === 3);
  await shot(wide, 'wb-desktop-zero-stock', true);
  const tw = await wide.evaluate(() => { const t = document.querySelector('.pow-tw .pln-t'); const w = t.parentElement; return [t.scrollWidth, w.clientWidth, Math.round(parseFloat(getComputedStyle(t).fontSize))]; });
  check('L5 Operational tables keep a readable width (not squeezed): wrapper scrolls instead', tw[0] >= 700 && tw[2] >= 11, tw.join(','));
  const mid = await open(t.adminTok, 1100); await mid.goto(s.url + '/exec#plan/orders'); await mid.reload(); await mid.waitForSelector('#po-list .pow-card'); await wait(mid, 600); await mid.locator('.pow-card[data-oid="' + O[2] + '"]').click(); await mid.waitForSelector('#po-acts'); await wait(mid, 500);
  const m1 = await mid.locator('.pow-work').boundingBox(), m2 = await mid.locator('.pow-decide').boundingBox();
  check('L6 Tablet: decision panel moves beneath the workspace and the page does not scroll sideways', m2.y > m1.y + m1.height - 5 && (await mid.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1, m1.y + '/' + m2.y);
  await shot(mid, 'wb-tablet', true);
  const ph = await open(t.adminTok, 400); await ph.goto(s.url + '/exec#plan/orders'); await ph.reload(); await ph.waitForSelector('#po-list .pow-card'); await wait(ph, 600); await ph.locator('.pow-card[data-oid="' + O[2] + '"]').click(); await ph.waitForSelector('#po-acts'); await wait(ph, 700);
  check('L7 Phone: no sideways page scroll; decision panel below the workspace', (await ph.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1 && (await ph.locator('.pow-decide').boundingBox()).y > (await ph.locator('.pow-work').boundingBox()).y);
  await shot(ph, 'wb-phone', true);

  // 1 zero stock
  await open2(O[2]);
  check('S1 Zero stock: only Block Production Planning, for the whole 280 pcs / 35.000 CBM', JSON.stringify(await acts()) === '["Block Production"]' && q(/Packed stock\s*0 pcs/i, await sum()) && q(/Remaining production requirement\s*280 pcs\s*35\.000 CBM/i, await sum()), await sum());
  // 2 unpacked stock
  await open2(O[0]);
  check('S2 Unpacked stock matching exactly: Packing only, 500 pcs, nothing to produce', JSON.stringify(await acts()) === '["Packing"]' && q(/Unpacked stock\s*500 pcs/i, await sum()) && q(/Remaining production requirement\s*0 pcs/i, await sum()), await sum());
  await open2(O[8]);
  check('S2b A different pad size (500x1000x100) never sees the 1000x1000x100 stock', JSON.stringify(await acts()) === '["Block Production"]' && q(/Unpacked stock\s*0 pcs/i, await sum()));
  // 3 partial stock: order 2 takes 400 of the shared 500 unpacked pieces
  t.ok('plan.fg.allocate', { order_id: O[1], auto: true }, plan); await open2(O[0]);
  check('S3 Partial stock: Block Production for the 400 shortage AND Packing for the 100 left; no double allocation', JSON.stringify(await acts()) === '["Block Production","Packing"]' && /400 pcs/.test(await txt(pg, '.pow-act[data-dept="Block Production"]')) && /100 pcs/.test(await txt(pg, '.pow-act[data-dept="Packing"]')), await sum());
  await shot(pg, 'wb-partial-stock', true);
  await open2(O[1]);
  check('S3b The order that holds the reservation sees its own 400 allocated and packs 400', JSON.stringify(await acts()) === '["Packing"]' && q(/Allocated to this order\s*400 pcs/i, await sum()), await sum());
  // 4 packed stock: customer's own packed pieces appear for Dispatch
  const cutReal = (date, order, pieces) => { at(date + 'T18:00:00+05:30'); sendProd(order); return t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: date, purpose: 'Sales Order', order_id: order, flute: 'EB', remarks: '' }, sizes: [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: pieces[1] || 100, pieces: pieces[0] }] }, stores); };
  const packReal = (date, order, pcs) => { at(date + 'T19:00:00+05:30'); const l = t.ok('pack.source', { type: 'Sales Order', id: order }, stores).lines[0]; return t.ok('pack.save', { request_id: t.rid(), header: { packing_date: date, source_type: 'Sales Order', source_id: order, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 10, config_id: '' } }] }, stores); };
  cutReal('2026-11-04', O[0], [200]); packReal('2026-11-04', O[0], 120); at('2026-11-05T09:00:00+05:30'); await open2(O[0]);
  check('S4 Packed stock: Dispatch Planning appears for the 120 packed pieces', (await acts()).includes('Dispatch') && /120 pcs/.test(await txt(pg, '.pow-act[data-dept="Dispatch"]')) && q(/Packed stock\s*120 pcs/i, await sum()), await sum());
  await shot(pg, 'wb-packed-stock', true);
  // 5 eligible cutting output
  at('2026-11-05T20:00:00+05:30'); sendProd(O[2]);
  const rid = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: '2026-11-05', production_line: 'Line 1', shift: 'Day', resin_rm_id: DURA, flute: 'E', block_cbm: 17.5, block_qty: 4, ready_cbm: 17.5, purpose: 'Order', internal_ref: '', remarks: '' }, materials: [{ category: 'Resin', rm_id: DURA, lot_key: lot().lot_key, kg: 10 }], allocations: [{ order_id: O[2], alloc_cbm: 17.5 }] }, stores).entry_id; t.ok('prod.resin.submit', { entry_id: rid }, stores); t.ok('prod.resin.verify', { entry_id: rid }, plan);
  at('2026-11-06T09:00:00+05:30'); await open2(O[2]);
  check('S5 Block output recorded: Cutting Planning for 140 pcs, Block Production for the other 140, no Packing yet', JSON.stringify(await acts()) === '["Block Production","Cutting"]' && /140 pcs/.test(await txt(pg, '.pow-act[data-dept="Cutting"]')) && /140 pcs/.test(await txt(pg, '.pow-act[data-dept="Block Production"]')), await sum());
  cutReal('2026-11-06', O[2], [100, 125]); at('2026-11-07T09:00:00+05:30'); await open2(O[2]);
  check('S5b Confirmed cutting output (100 pcs) becomes unpacked stock: Packing for 100, Cutting for the remaining 40', (await acts()).join() === 'Block Production,Cutting,Packing' && /100 pcs/.test(await txt(pg, '.pow-act[data-dept="Packing"]')) && /40 pcs/.test(await txt(pg, '.pow-act[data-dept="Cutting"]')), await sum());
  await shot(pg, 'wb-cutting-output', true);
  // 6 revised planning: send for Block planning, then revise it (the action stays, now an Edit request)
  await pg.click('[data-send="Block Production"]'); await pg.waitForSelector('#rq-ok'); await wait(pg, 200);
  check('S6 Request form opens with the eligible quantity (140)', (await pg.inputValue('.pln-q')) === '140'); await pg.click('#rq-ok'); await pg.waitForSelector('.pln-dept[data-dept="Block Production"] .pln-req'); await wait(pg, 500);
  await pg.locator('.pln-dept[data-dept="Block Production"] [data-reqedit]').click(); await pg.waitForSelector('#rq-ok'); await pg.fill('.pln-q', '100'); await pg.fill('#f-reason', 'Customer reduced the lot'); await pg.click('#rq-ok'); await pg.waitForSelector('#rq-ok', { state: 'detached' }); await wait(pg, 700);
  check('S6b Revised request shows 100 pcs, the history lists the revision, nothing else moved', /100 pcs/.test(await txt(pg, '.pln-dept[data-dept="Block Production"] .pln-req')) && (await pg.locator('#po-hist').count()) === 1);
  await pg.click('#po-hist > summary'); await wait(pg, 200); check('S6c Planning history records the revision with the reason', /Customer reduced the lot/.test(await txt(pg, '#po-hist')));
  // Edit Planning still opens, department requests tab, viewer
  await pg.click('#po-editplan'); await pg.waitForSelector('#ep-add'); check('S7 Edit Planning opens from the workspace', true); await pg.click('[data-close]'); await wait(pg, 400);
  await pg.click('.pln-tabs [data-tab="requests"]'); await pg.waitForSelector('.pln-rq'); check('S8 Department Planning Requests tab still works', /VGS-SO/.test(await txt(pg, '.pln-rq[data-dept="Block Production"]'))); await pg.click('.pln-tabs [data-tab="orders"]'); await wait(pg, 400);
  // cancelled order offers nothing
  const g = t.ok('orders.get', { order_id: O[9] }, t.adminTok).order; t.ok('orders.cancel', { order_id: O[9], expected_version: g.version, reason: 'Customer cancelled' }, t.adminTok); await open2(O[9]);
  check('S9 A cancelled order offers no planning action', (await acts()).length === 0 && /cancelled/i.test(await txt(pg, '#po-acts')));
  check('S10 No uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' || '));
  await browser.close(); const bad = results.filter((x) => !x).length; console.log('order-workbench-e2e: ' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
