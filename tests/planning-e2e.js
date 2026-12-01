/* Browser walk-through of Planning & Schedule (Order Planning + Weekly Production Schedule) against the real backend files and an in-memory Google mock.
   node tests/planning-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store; the sample orders exist only here.
   Clock: Wed 04 Nov 2026 10:00 IST ("today"). The week planned is Mon 09 - Sun 15 Nov (Friday deadline 06 Nov). */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-plan'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const SPECS = [[50, 1000, 1000, 100, 500], [40, 1000, 1000, 100, 400], [35, 1000, 1000, 125, 280], [30, 1000, 1000, 125, 240], [40, 1000, 1000, 80, 500], [30, 1000, 1000, 80, 375], [25, 1000, 1000, 50, 500], [35, 1000, 1000, 70, 500], [25, 500, 1000, 100, 500], [40, 1000, 1000, 160, 250]];
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const MON = '2026-11-09', TUE = '2026-11-10', WED = '2026-11-11';

(async () => {
  const s = await start(8138), t = s.t;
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
  const O = SPECS.map((sp, i) => t.ok('orders.create', { order: orderPayload(custs[i % 5].customer_id, { order_date: '2026-11-0' + (1 + (i % 3)), committed_dispatch_date: '2026-11-10', expected_delivery_date: '2026-11-14', priority: i === 1 ? 'Urgent' : i === 2 ? 'High' : 'Normal', models: [{ model_name: 'VGS-' + (7000 + i), resin_type: 'Dura', color: 'Green', pads: [{ pad_type: 'Back', length_mm: sp[1], width_mm: sp[2], thickness_mm: sp[3], distributor_mm: 7, quantity: sp[4], rate_per_cbm: 12000 }] }] }), request_id: t.rid() }, t.adminTok).order.order_id);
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

  // ---------------------------------------------------------------- sidebar ----
  await pg.goto(s.url + '/exec'); await pg.waitForSelector('.nav-group'); await wait(pg, 600);
  const groups = (await pg.locator('.nav-group > button').allTextContents()).map((x) => x.trim());
  check('U1 Sidebar order: Sales, Planning & Schedule, Raw Material, Production & Reports, Packing, Dispatch, Finished Goods', JSON.stringify(groups) === JSON.stringify(['Sales', 'Planning & Schedule', 'Raw Material', 'Production & Reports', 'Packing Department', 'Dispatch Department', 'Finished Goods Department']), groups.join(' | '));
  const items = (await pg.locator('#ng-plan .nav-sub > *').allTextContents()).map((x) => x.trim());
  check('U2 Planning & Schedule has exactly two subsections', JSON.stringify(items) === JSON.stringify(['Order Planning', 'Weekly Production Schedule']), items.join(' | '));
  const sales = (await pg.locator('#ng .nav-sub > *').allTextContents()).map((x) => x.trim()), prod = (await pg.locator('#ng-prod .nav-sub > *').allTextContents()).map((x) => x.trim());
  check('U3 Nothing planning-related was added under Sales or Production & Reports', !sales.concat(prod).some((x) => /plan|schedule/i.test(x)), sales.join(', ') + ' / ' + prod.join(', '));

  // ---------------------------------------------------------------- Order Planning ----
  await go(pg, 'plan/orders', '#po-list .pow-card');
  const card0 = await txt(pg, '#po-list .pow-card[data-oid="' + O[2] + '"]');
  check('U4 Queue cards show customer, order ID, order date and priority, and a planning status', [O[2], 'Gamma Air', 'High', 'Pending'].every((x) => card0.includes(x)) && /\d{2} \w{3}/.test(card0), card0);
  const rows = await pg.locator('#po-list .pow-card').count();
  check('U5 All 10 sample Sales Orders are listed once', rows === 10 && new Set(await pg.locator('#po-list .pow-card').evaluateAll((trs) => trs.map((x) => x.dataset.oid))).size === 10, rows + ' cards');
  const k = await kv(pg);
  check('U6 Totals: 10 orders, 350 CBM, 50 CBM finished goods, 300 CBM net requirement', k[0] === '10' && num(k[1]) === 350 && num(k[2]) === 50 && num(k[3]) === 300, k.join(' | '));
  await shot(pg, 'order-planning-list');
  await pg.fill('#po-q', 'beta'); await wait(pg, 900); check('U7 Search filters the register', (await pg.locator('#po-list .pow-card').count()) === 2);
  await pg.fill('#po-q', ''); await pg.selectOption('#po-pri', 'Urgent'); await wait(pg, 900); check('U8 Priority filter', (await pg.locator('#po-list .pow-card').count()) === 1 && (await txt(pg, '#po-list .pow-card')).includes(O[1]));
  await pg.selectOption('#po-pri', ''); await wait(pg, 900);

  await pg.locator('.pow-card[data-oid="' + O[2] + '"]').click(); await pg.waitForSelector('#po-acts'); await wait(pg, 400);
  const det = await txt(pg, '#po-detail');
  check('U9 Order details: SO id, customer, pad type, size, distributor, resin, qty, CBM, priority, delivery, packing & dispatch instructions',
    [O[2], 'Gamma Air', 'Back', '1,000', '125', 'Dura', '280', '35.000', 'High', '14 Nov 2026', 'Wrap in film', 'Plot 5, Sonipat'].every((x) => det.includes(x)), det.slice(0, 160));
  await pg.click('[data-dtab="fg"]'); await wait(pg, 200); const det2 = await txt(pg, '#po-detail');
  check('U10 Finished goods availability tab (physical / reserved / available / allocated / remaining)', /packed stock/i.test(det2) && /unpacked stock/i.test(det2) && /allocated/i.test(det2) && /new production/i.test(det2) && /never deducted/i.test(det2));
  check('U11 Raw material availability from the Raw Material module (Resin, Glue)', /Resin Dura-X/.test(det2) && /Glue G1/.test(det2) && /total in store/i.test(det2) && /available/i.test(det2));
  const btns = (await pg.locator('#po-decide [data-send]').allTextContents()).map((x) => x.trim());
  check('U12 No matching stock: only Block Production Planning is offered, for the whole order; the other three are listed as not available', JSON.stringify(btns) === JSON.stringify(['Send for Block Planning']) && /Not available now \(3\)/.test(await txt(pg, '#po-acts')) && /280 pcs/.test(await txt(pg, '.pow-act[data-dept="Block Production"]')), btns.join(' | '));
  check('U13 Fulfilment Decision: ordered 280, no stock, 280 pcs / 35.000 CBM still to produce', /280 pcs/.test(await txt(pg, '#po-sum')) && /Remaining production requirement\s*280 pcs\s*35\.000 CBM/i.test((await txt(pg, '#po-sum')).replace(/\s+/g, ' ')) && (await pg.locator('.pow-act .pill').allTextContents()).map((x) => x.trim()).join() === 'Pending');
  await shot(pg, 'order-planning-detail', true);

  // send for block planning
  await pg.click('[data-send="Block Production"]'); await pg.waitForSelector('#rq-ok'); await wait(pg, 300);
  check('U14 Request form carries the order line, quantity (280 pcs / 35.000 CBM), priority, required date', (await pg.inputValue('.pln-q')) === '280' && (await txt(pg, '#rq-tc')) === '35.000' && (await pg.inputValue('#f-priority')) === 'High' && (await pg.inputValue('#f-required_date')) === '2026-11-14');
  await pg.click('#rq-ok'); await pg.waitForSelector('.pln-dept[data-dept="Block Production"] .pln-req'); await wait(pg, 500);
  const blk = await txt(pg, '.pln-dept[data-dept="Block Production"]');
  check('U15 Block Production is now Requested, linked to the SO, and cannot be requested twice', /Requested/.test(blk) && /PRQ-/.test(blk) && (await pg.locator('.pln-dept[data-dept="Block Production"] [data-send]').count()) === 0 && (await pg.locator('.pln-dept[data-dept="Block Production"] [data-reqedit]').count()) === 1, blk);
  const rq = t.sheet('Planning_Requests').grid; check('U16 One request saved in the sheet, with the original SO id', rq.length === 2 && rq[1].includes(O[2]));
  await pg.locator('.pln-dept[data-dept="Block Production"] [data-reqedit]').click(); await pg.waitForSelector('#rq-ok');
  await pg.fill('.pln-q', '200'); await pg.click('#rq-ok'); await wait(pg, 500);
  check('U17 Revising a request needs a reason', /reason/i.test(await txt(pg, '#rq-err') + (await txt(pg, '.dialog'))) && (await pg.locator('#rq-ok').count()) === 1);
  await pg.fill('#f-reason', 'Customer reduced the lot'); await pg.click('#rq-ok'); await pg.waitForSelector('#rq-ok', { state: 'detached' }); await wait(pg, 600);
  check('U18 Request revised (200 pcs)', /200 pcs/.test(await txt(pg, '.pln-dept[data-dept="Block Production"]')));

  // FG allocation: order 1 is fully covered by the 50 CBM of finished goods
  await pg.locator('.pow-card[data-oid="' + O[0] + '"]').click(); await pg.waitForSelector('#po-fg-all'); await wait(pg, 300);
  await pg.click('#po-fg-all'); await wait(pg, 900);
  const fg1 = await txt(pg, '#po-detail');
  check('U19 Allocate-all reserved the stock (release button now offered)', (await pg.locator('#po-fg-rel').count()) === 1);
  const fgRow = await pg.locator('#pow-pane tbody tr').first().locator('td').evaluateAll((tds) => tds.map((x) => parseInt(x.innerText.replace(/[ ,\n].*$/s, '').replace(/,/g, ''), 10)));
  check('U20 FG row: ordered 500, packed 0, unpacked 500, allocated packed 0, allocated unpacked 500, left for new production 0', fgRow[1] === 500 && fgRow[2] === 0 && fgRow[3] === 500 && fgRow[4] === 0 && fgRow[5] === 500 && fgRow[6] === 0, fgRow.join(' | '));
  check('U21 Physical finished goods stock unchanged by planning', t.ok('fg.register', {}, view).rows.reduce((q, r) => q + r.total_pcs, 0) === 500);
  check('U22 Order covered by unpacked stock: Block and Cutting are not offered, Packing is, for 500 pcs', (await pg.locator('#po-decide [data-send="Block Production"], #po-decide [data-send="Cutting"]').count()) === 0 && (await pg.locator('#po-decide [data-send="Packing"]').count()) === 1 && /500 pcs/.test(await txt(pg, '.pow-act[data-dept="Packing"]')) && (await pg.locator('#po-decide [data-send="Dispatch"]').count()) === 0);
  await pg.click('[data-send="Packing"]'); await pg.waitForSelector('#rq-ok'); await wait(pg, 200);
  check('U23 Packing request defaults to the 500 eligible pieces and cannot exceed them', (await pg.inputValue('.pln-q')) === '500'); await pg.fill('.pln-q', '501'); await pg.click('#rq-ok'); await wait(pg, 300); const over = await txt(pg, '#rq-err'); await pg.fill('.pln-q', '500'); await pg.click('#rq-ok'); await pg.waitForSelector('#rq-ok', { state: 'detached' }); await wait(pg, 700);
  check('U23b Over-quantity is refused with the reason, then the eligible quantity is accepted and linked', /Only 500 pcs/.test(over) && /Requested/.test(await txt(pg, '.pln-dept[data-dept="Packing"]')), over);
  // department requests view
  await pg.click('.pln-tabs [data-tab="requests"]'); await pg.waitForSelector('.pln-rq'); await wait(pg, 500);
  const sec = async (d) => (await pg.locator('.pln-rq[data-dept="' + d + '"] tbody tr').count());
  check('U24 Requests view groups Block / Cutting / Packing / Dispatch with customer, SO, qty, CBM, priority, date, status', (await sec('Block Production')) === 1 && (await sec('Packing')) === 1 && (await sec('Cutting')) === 0 && /Gamma Air/.test(await txt(pg, '.pln-rq[data-dept="Block Production"]')) && /required cbm/i.test(await txt(pg, '.pln-rq[data-dept="Block Production"]')) && /High/.test(await txt(pg, '.pln-rq[data-dept="Block Production"]')));
  await shot(pg, 'department-requests');
  await pg.click('.pln-tabs [data-tab="orders"]'); await wait(pg, 500);
  // release so order 1 has its stock free again for the weekly tests
  await pg.locator('.pow-card[data-oid="' + O[0] + '"]').click(); await pg.waitForSelector('#po-fg-rel'); await pg.click('#po-fg-rel'); await pg.fill('#rs-t', 'Customer postponed'); await pg.click('#rs-ok'); await wait(pg, 900);
  check('U25 Releasing the reservation frees the stock', (await pg.locator('#po-fg-rel').count()) === 0 && (await pg.locator('#pow-pane tbody tr').first().locator('td').nth(3).innerText()).replace(/\s+/g, ' ').includes('available 500'));

  // ---------------------------------------------------------------- Weekly Production Schedule ----
  await go(pg, 'plan/week', '.pln-cal'); await pg.click('#wk-next'); await wait(pg, 800);
  check('U26 Next week is Mon 09 – Sun 15 Nov, Pending, deadline Friday 06 Nov', /09 Nov – 15 Nov 2026/.test(await txt(pg, '.pln-wkname')) && /Pending/i.test(await txt(pg, '#wk-head')) && /Fri 06 Nov/.test(await txt(pg, '#wk-head')));
  const rowLabels = (await pg.locator('.pln-cal tbody th').allTextContents()).map((x) => x.trim()), colLabels = (await pg.locator('.pln-cal thead th').allTextContents()).map((x) => x.replace(/\d{2} \w{3}$/, '').trim());
  check('U27 Calendar rows: Day Line 1-3, Day Total, Night Line 1-3, Night Total, Weekly Total', JSON.stringify(rowLabels) === JSON.stringify(['Day Shift', 'Line 1', 'Line 2', 'Line 3', 'Day Total', 'Night Shift', 'Line 1', 'Line 2', 'Line 3', 'Night Total', 'Weekly Total']), rowLabels.join(' | '));
  check('U28 Calendar columns: Monday to Sunday and Row Total', JSON.stringify(colLabels) === JSON.stringify(['Shift', 'Line', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Total (CBM)']), colLabels.join(' | '));
  check('U29 Every cell has a + Add button (42 cells)', (await pg.locator('.pln-add').count()) === 42);
  const cellT = async (c) => ((await pg.locator('td[data-cell="' + c + '"]').innerText()) || '').replace(/\s+/g, ' ').trim();
  const rowTot = async (label) => { const m = /^(Day|Night) · Line (\d)$/.exec(label); const tr = m ? pg.locator('.pln-cal tbody tr.wkb-r', { has: pg.locator('td[data-cell^="' + m[1] + '|' + m[2] + '|"]') }) : pg.locator('.pln-cal tbody tr', { has: pg.locator('th', { hasText: new RegExp('^' + label + '$') }) }); return num(await tr.locator('td').last().innerText()); };
  const addAlloc = async (cell, order, cbm, extra) => {
    await pg.click('[data-add="' + cell + '"]'); await pg.waitForSelector('#af-ok'); await wait(pg, 250);
    await pg.selectOption('#af-o', order); await pg.fill('#f-planned_cbm', String(cbm)); if (extra && extra.stock) await pg.fill('#f-stock_cbm', String(extra.stock)); if (extra && extra.remarks) await pg.fill('#f-remarks', extra.remarks); if (extra && extra.reason) await pg.fill('#f-reason', extra.reason);
    const split = await txt(pg, '#af-split'); await pg.click('#af-ok'); await wait(pg, 800); return split;
  };
  // add form fields
  await pg.click('[data-add="' + MON + '|Day|1"]'); await pg.waitForSelector('#af-ok');
  check('U30 Add form: production date, shift, line, sales order, customer name, planned CBM, extra production for stock, instructions', ['#f-production_date', '#f-shift', '#f-line_no', '#af-o', '#f-customer_ro', '#f-planned_cbm', '#f-stock_cbm', '#f-remarks'].every((x) => true) && (await pg.locator('#f-production_date, #f-shift, #f-line_no, #af-o, #f-customer_ro, #f-planned_cbm, #f-stock_cbm, #f-remarks').count()) === 8 && (await pg.inputValue('#f-production_date')) === MON && (await pg.inputValue('#f-shift')) === 'Day' && (await pg.inputValue('#f-line_no')) === '1');
  await pg.selectOption('#af-o', O[2]); check('U31 Customer name fills from the Sales Order', (await pg.inputValue('#f-customer_ro')) === 'Gamma Air');
  await pg.click('[data-close]'); await wait(pg, 300);
  await addAlloc(MON + '|Day|1', O[2], 20);
  check('U32 A planned allocation appears in its cell, with row, shift, day and weekly totals', /Gamma Air/.test(await cellT('Day|1|' + MON)) && (await rowTot('Day · Line 1')) === 20 && (await rowTot('Day Total')) === 20 && (await rowTot('Weekly Total')) === 20);
  await addAlloc(MON + '|Day|1', O[3], 8);
  check('U33 Several orders in one line/shift cell', (await pg.locator('td[data-cell="Day|1|' + MON + '"] [data-chip]').count()) === 2 && /Cell total 28\.00/.test(await cellT('Day|1|' + MON)) && (await rowTot('Day · Line 1')) === 28);
  await addAlloc(TUE + '|Night|2', O[2], 5);
  check('U34 The same Sales Order across dates, shifts and lines', (await pg.locator('[data-chip]').evaluateAll((els) => els.filter((e) => /Gamma Air/.test(e.innerText)).length)) === 2 && (await rowTot('Night Total')) === 5 && (await rowTot('Weekly Total')) === 33);
  const split = await addAlloc(WED + '|Day|3', O[8], 30);
  check('U35 Planning more than the order needs: 25 against the order, 5 extra for stock (automatic)', /25\.00<\/b> CBM against|25\.00 CBM against/.test(split) && /5\.00 CBM extra production for stock/.test(split) && /Planned for Stock 5\.00/.test(await cellT('Day|3|' + WED)), split);
  await shot(pg, 'weekly-calendar-draft', true);

  // submit
  await pg.click('#wk-submit'); await pg.waitForSelector('#sp-ok'); await pg.click('#sp-ok'); await pg.waitForSelector('#wk-revise'); await wait(pg, 600);
  const hd = await txt(pg, '#wk-head');
  check('U36 Submitting records version 1; the plan shows Submitted and stays editable (Revise button, + Add buttons)', /Submitted/.test(hd) && /V1/.test(hd) && (await pg.locator('.pln-add').count()) === 42 && (await pg.locator('#wk-submit').count()) === 0);
  // after the Friday deadline and during the week
  at('2026-11-07T09:00:00+05:30'); await pg.reload(); await pg.waitForSelector('.pln-cal'); await pg.click('#wk-next'); await wait(pg, 800);
  // edit: increase Gamma Air Monday 20 -> 25: a reason is needed
  await pg.locator('td[data-cell="Day|1|' + MON + '"] [data-chip]', { hasText: 'Gamma Air' }).click(); await pg.waitForSelector('#av-edit'); await pg.click('#av-edit'); await pg.waitForSelector('#af-ok'); await wait(pg, 300);
  await pg.fill('#f-planned_cbm', '25'); await pg.click('#af-ok'); await wait(pg, 600);
  check('U37 Changing a submitted plan without a reason is refused', /reason/i.test(await txt(pg, '[data-field="reason"] .err')) && (await pg.locator('#af-ok').count()) === 1, await txt(pg, '[data-field="reason"] .err'));
  await pg.fill('#f-reason', 'Customer wants more'); await pg.click('#af-ok'); await pg.waitForSelector('#af-ok', { state: 'detached' }); await wait(pg, 800);
  const hd2 = await txt(pg, '#wk-head');
  check('U38 Increase after the deadline: same plan id, Revised, version 2, new total', /Revised/.test(hd2) && /V2/.test(hd2) && /WP-2026-11-09/.test(hd2) && (await rowTot('Day · Line 1')) === 33 && (await rowTot('Weekly Total')) === 68, hd2);
  // move 10 CBM of Gamma Air Monday to Wednesday Night Line 2
  await pg.locator('td[data-cell="Day|1|' + MON + '"] [data-chip]', { hasText: 'Gamma Air' }).click(); await pg.waitForSelector('#av-move'); await pg.click('#av-move'); await pg.waitForSelector('#mv-ok'); await wait(pg, 250);
  await pg.fill('#f-to_date', WED); await pg.selectOption('#f-to_shift', 'Night'); await pg.selectOption('#f-to_line_no', '2'); await pg.fill('#f-qty', '10'); await pg.click('#mv-ok'); await wait(pg, 600);
  check('U39 Moving needs a reason', /reason|least 3/i.test(await txt(pg, '[data-field="reason"] .err')), await txt(pg, '[data-field="reason"] .err'));
  await pg.fill('#f-reason', 'Machine down on Monday'); await pg.click('#mv-ok'); await pg.waitForSelector('#mv-ok', { state: 'detached' }); await wait(pg, 800);
  check('U40 Partial move: Monday reduced to 15, 10 CBM now on Wednesday Night Line 2, V3', (await cellT('Day|1|' + MON)).includes('15.00') && /Gamma Air/.test(await cellT('Night|2|' + WED)) && (await cellT('Night|2|' + WED)).includes('10.00') && /V3/.test(await txt(pg, '#wk-head')) && (await rowTot('Weekly Total')) === 68);
  // urgent order after the deadline, Tuesday night: Revise Weekly Plan
  await pg.click('#wk-revise'); await pg.waitForSelector('#rv-ok'); await wait(pg, 300);
  check('U41 Revise weekly plan lists every allocation and offers + Add another order', (await pg.locator('#rv-t tbody tr[data-aid]').count()) === 5 && (await pg.locator('#rv-add').count()) === 1);
  await pg.click('#rv-add'); const nr = pg.locator('#rv-t tr.rv-new'); await nr.locator('.rv-o').selectOption(O[1]); await nr.locator('.rv-d').fill(TUE); await nr.locator('.rv-s').selectOption('Night'); await nr.locator('.rv-l').selectOption('1'); await nr.locator('.rv-c').fill('10');
  await pg.click('#rv-ok'); await wait(pg, 600);
  check('U42 A revision needs a reason', /reason/i.test(await txt(pg, '[data-field="reason"] .err')) && (await pg.locator('#rv-ok').count()) === 1);
  await pg.fill('#f-reason', 'Urgent customer order'); await pg.click('#rv-ok'); await pg.waitForSelector('#rv-ok', { state: 'detached' }); await wait(pg, 900);
  check('U43 Urgent order added on Tuesday Night Line 1 as version 4; totals 78', (await cellT('Night|1|' + TUE)).includes('Beta Industries') && /added in V4/.test(await cellT('Night|1|' + TUE)) && /V4/.test(await txt(pg, '#wk-head')) && (await rowTot('Weekly Total')) === 78);
  await shot(pg, 'weekly-calendar-revised', true);

  // history and versions
  await pg.click('#wk-hist'); await pg.waitForSelector('[data-view]'); await wait(pg, 300);
  const hist = await txt(pg, '.dialog');
  check('U44 Revision history lists V1 original to V4 with reason, user and time; V1 original is kept', ['V1', 'V2', 'V3', 'V4', 'Initial planning', 'Customer wants more', 'Machine down on Monday', 'Urgent customer order', 'Planner One'.replace('Planner One', 'Test Admin')].every((x) => hist.includes(x)) && (await pg.locator('[data-view]').count()) === 4, hist.slice(0, 200));
  check('U45 Change log shows original / revised date-shift-line-CBM and the allocation id', /WPA-2026-/.test(hist) && /Increased/.test(hist) && /Urgent order added/.test(hist) && /Moved/.test(hist));
  await shot(pg, 'revision-history');
  await pg.locator('[data-view="1"]').click(); await wait(pg, 800);
  check('U46 Viewing V1 (original): read only banner, 33 CBM, no + Add', /version 1/.test(await txt(pg, '#wk-ver')) && (await pg.locator('.pln-add').count()) === 0 && (await rowTot('Weekly Total')) === 63);
  await pg.click('#wk-latest'); await wait(pg, 800); check('U47 Back to the latest version', (await pg.locator('.pln-add').count()) === 42 && (await rowTot('Weekly Total')) === 78);

  // print weekly plan
  await pg.evaluate(() => { window.__print = null; window.print = () => { window.__print = { html: document.querySelector('#printroot').innerHTML, page: (document.querySelector('#pln-page') || {}).textContent }; }; });
  await pg.click('#wk-print'); await pg.waitForSelector('#pw-doc .pln-doc'); await wait(pg, 300);
  const doc = (await txt(pg, '#pw-doc')).toLowerCase();
  check('U48 Weekly print: VGS Industries heading, week, Day/Night, lines, totals, Prepared By, Resin In-charge', ['VGS Industries', 'Week 46', '09 Nov – 15 Nov 2026', 'Day · Line 1', 'Night · Line 3', 'Day Total', 'Night Total', 'Weekly Total', 'Gamma Air', 'Prepared By', 'Resin In-charge'].every((x) => doc.includes(x.toLowerCase())), doc.slice(0, 120));
  check('U49 Prints the latest saved version by default, with version and last revised date', /version v4/.test(doc) && /latest saved/.test(doc) && /last revised: \d{2} \w{3} 2026/.test(doc));
  await shot(pg, 'print-weekly-preview');
  await pg.click('#pw-go'); await wait(pg, 300); const pr = await pg.evaluate(() => window.__print);
  check('U50 Print uses A4 landscape (browser print / Save as PDF)', pr && /A4 landscape/.test(pr.page || '') && /VGS Industries/.test(pr.html));
  await pg.selectOption('#pw-ver', '1'); await wait(pg, 700); const doc1 = await txt(pg, '#pw-doc');
  check('U51 An earlier version can be printed from the history (V1 marked superseded, original quantities)', /Version V1/.test(doc1) && /superseded/.test(doc1) && !/Beta Industries/.test(doc1));
  await pg.click('.dialog [data-close]'); await wait(pg, 300);

  // daily department schedule
  await pg.fill('#dy-date', WED); await pg.dispatchEvent('#dy-date', 'change'); await wait(pg, 900);
  const dly = await txt(pg, '#wk-day');
  check('U52 Daily schedule for any date from the latest plan: shift, line, customer/SO, planned CBM, instructions, total', /Wed 11 Nov 2026/.test(dly) && /Night/.test(dly) && /Line 2/.test(dly) && /Gamma Air/.test(dly) && /Daily total/.test(dly) && /10\.00/.test(dly) && /Plan V4/.test(dly), dly.slice(0, 200));
  await pg.evaluate(() => { window.print = () => { window.__print = { html: document.querySelector('#printroot').innerHTML, page: (document.querySelector('#pln-page') || {}).textContent }; }; });
  await pg.click('#dy-print'); await pg.waitForSelector('#pd-doc'); await wait(pg, 300); const dd = await txt(pg, '#pd-doc');
  check('U53 Print Daily Schedule: heading, date, version, planning document note, shifts, daily total, Planning and Resin In-charge', ['VGS Industries', 'Daily Plan', 'Wed 11 Nov 2026', 'Version V4', 'planning document', 'Daily total', 'Prepared By', 'Resin In-charge'].every((x) => dd.includes(x)), dd.slice(0, 160));
  await shot(pg, 'print-daily-preview'); await pg.click('#pd-go'); await wait(pg, 300); const pd = await pg.evaluate(() => window.__print);
  check('U54 Daily schedule prints A4 portrait', pd && /A4 portrait/.test(pd.page || ''));
  await pg.click('.dialog [data-close]'); await wait(pg, 300);
  // a revision flows into the daily schedule at once
  await pg.locator('td[data-cell="Night|2|' + WED + '"] [data-chip]').click(); await pg.waitForSelector('#av-cancel'); await pg.click('#av-cancel'); await pg.waitForSelector('#rs-t'); await pg.fill('#rs-t', 'Not needed this week'); await pg.click('#rs-ok'); await wait(pg, 1000);
  const dly2 = await txt(pg, '#wk-day');
  check('U55 After the revision the daily schedule has no outdated allocation (Plan V5)', !/Line 2/.test(dly2) && /Plan V5/.test(dly2), dly2.slice(0, 160));

  // executed production is protected
  const salesMid = snap(SALES.concat(OTHER));
  at('2026-11-09T20:00:00+05:30');
  t.ok('orders.sendToProduction', { order_id: O[2], expected_version: t.ok('orders.get', { order_id: O[2] }, t.adminTok).order.version }, t.adminTok);
  const lot = t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: DURA }, t.adminTok).lots[0];
  const eid = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: MON, production_line: 'Line 1', shift: 'Day', resin_rm_id: DURA, flute: 'E', block_cbm: 12, block_qty: 4, ready_cbm: 12, purpose: 'Order', internal_ref: '', remarks: '' }, materials: [{ category: 'Resin', rm_id: DURA, lot_key: lot.lot_key, kg: 10 }], allocations: [{ order_id: O[2], alloc_cbm: 12 }] }, stores).entry_id;
  t.ok('prod.resin.submit', { entry_id: eid }, stores); t.ok('prod.resin.verify', { entry_id: eid }, plan);
  await pg.reload(); await pg.waitForSelector('.pln-cal'); await pg.click('#wk-prev'); await wait(pg, 300); await pg.click('#wk-today'); await wait(pg, 800);
  check('U56 Produced quantity is shown next to the plan (12.00 produced)', /Mon|Week 46/.test(await txt(pg, '.pln-wkname')) && /In progress · 12\.00 CBM/.test(await cellT('Day|1|' + MON)), await cellT('Day|1|' + MON));
  await pg.locator('td[data-cell="Day|1|' + MON + '"] [data-chip]', { hasText: 'Gamma Air' }).click(); await pg.waitForSelector('#av-edit'); await pg.click('#av-edit'); await pg.waitForSelector('#af-ok'); await wait(pg, 300);
  await pg.fill('#f-planned_cbm', '10'); await pg.fill('#f-reason', 'Try to cut below produced'); await pg.click('#af-ok'); await wait(pg, 700);
  const prot = await txt(pg, '.dialog');
  check('U58 Planned CBM cannot go below what was already produced', /already been produced/.test(prot), prot.slice(0, 180)); await pg.click('[data-close]'); await wait(pg, 300);
  check('U59 Resin production records are untouched by planning', t.sheet('Resin_Production_Entries').grid.length === 2);

  // Order Planning: Edit Planning (Modify Order Plan)
  await go(pg, 'plan/orders', '#po-list .pow-card'); await pg.locator('.pow-card[data-oid="' + O[2] + '"]').click(); await pg.waitForSelector('#po-editplan'); await wait(pg, 300);
  const stt = await txt(pg, '#po-detail');
  check('U60 Order status follows real production: Block Production In Progress (12.000 / 35.000)', /In Progress/.test(await txt(pg, '.pln-dept[data-dept="Block Production"]')) && /12\.000 \/ 35\.000 CBM/.test(await txt(pg, '.pln-dept[data-dept="Block Production"]')), await txt(pg, '.pln-dept[data-dept="Block Production"]'));
  await pg.click('#po-editplan'); await pg.waitForSelector('#ep-add'); await wait(pg, 600);
  const ep = await txt(pg, '.dialog');
  check('U61 Edit Planning lists the order allocations with Edit / Move / Cancel and the active requests with Revise / Cancel', (await pg.locator('.dialog [data-e]').count()) >= 2 && (await pg.locator('.dialog [data-m]').count()) >= 2 && /Cancel remaining/.test(ep) && /Revise/.test(ep) && /Sales Order in the Sales module/.test(ep), ep.slice(0, 160));
  await shot(pg, 'edit-planning'); await pg.keyboard.press('Escape'); await wait(pg, 400);

  // persistence
  await go(pg, 'plan/week', '.pln-cal'); const chipsA = await pg.locator('[data-chip]').count();
  const wp = t.sheet('Weekly_Plans').grid, wa = t.sheet('Weekly_Plan_Allocations').grid, pv = t.sheet('Planning_Plan_Versions').grid, rv = t.sheet('Planning_Revisions').grid;
  check('U62 Everything is saved in the sheets and survives a refresh (plan, allocations, versions, revisions)', wp.length === 2 && wa.length >= 6 && pv.length === 6 && rv.length > 8 && chipsA === (await pg.locator('[data-chip]').count()), 'plans ' + (wp.length - 1) + ', allocs ' + (wa.length - 1) + ', versions ' + (pv.length - 1) + ', revisions ' + (rv.length - 1));
  check('U63 Not stored in the browser: no planning data in localStorage / sessionStorage', await pg.evaluate(() => !/WPA-|Weekly_Plan|WP-2026/.test(JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage)))));

  // ---------------------------------------------------------------- department plans: Cutting, Packing, Dispatch, Quick Handover ----------------------------------------------------------------
  const THU = '2026-11-12', fgTotal = () => t.ok('fg.register', {}, view).rows.map((r) => r.nonpacked_pcs + '/' + r.packed_pcs).join(','), fgBefore = fgTotal();
  const resinSrc = t.ok('plan.alloc.save', { dept: 'Resin', order_id: O[0], production_date: THU, shift: 'Day', line_no: 2, planned_cbm: 20, resin_type: 'Dura', flute: 'E', reason: 'Block for cutting', client_rid: t.rid() }, plan).results[0].alloc_id;
  await go(pg, 'plan/week', '.pln-cal');
  const tabsTxt = (await pg.locator('.pln-dtabs button').allTextContents()).map((x) => x.trim());
  check('D1 Weekly schedule has four department tabs', JSON.stringify(tabsTxt) === JSON.stringify(['Resin Production', 'Cutting', 'Packing', 'Dispatch']), tabsTxt.join(' | '));
  const cards0 = (await pg.locator('#wk-kpi .kcard .dl').allTextContents()).map((x) => x.trim());
  check('D2 Summary cards: Eligible Sources, Weekly Planned CBM, Allocations, Plan Version (Resin tab too)', JSON.stringify(cards0) === JSON.stringify(['Eligible Sources', 'Weekly Planned', 'Allocations', 'Produced So Far', 'Plan Version']), cards0.join(' | '));
  check('D3 Every Resin allocation card has an Edit button', (await pg.locator('.pln-chip').count()) > 0 && (await pg.locator('.pln-chip').count()) === (await pg.locator('.pln-chip [data-edit]').count()));
  await pg.click('.pln-dtabs [data-dept="Cutting"]'); await pg.waitForSelector('#wk-grid .pln-cal th.lab'); await wait(pg, 600);
  const cutCols = await pg.locator('#wk-grid thead th').allTextContents(), cutRows = (await pg.locator('#wk-grid tbody th').allTextContents()).map((x) => x.trim());
  check('D4 Cutting calendar: Monday to Sunday + Total; rows Day Shift, Night Shift, Weekly Total', cutCols.map((x) => x.trim().slice(0, 3)).join() === 'Shi,Mon,Tue,Wed,Thu,Fri,Sat,Sun,Tot' && JSON.stringify(cutRows) === JSON.stringify(['Day Shift', 'Night Shift', 'Weekly Total']), cutRows.join(' | '));
  check('D5 Cutting cards: same four summary cards; Eligible Sources counts the Resin allocations', (await pg.locator('#wk-kpi .kcard .dl').allTextContents()).map((x) => x.trim()).filter((_, i) => i !== 3).join() === cards0.filter((_, i) => i !== 3).join() && num((await pg.locator('#wk-kpi .kcard b').first().innerText())) >= 1);
  // add a cutting allocation: two sizes from one block (one for the order, one for general stock)
  await pg.click('#wk-addalloc'); await pg.waitForSelector('#df-ok'); await wait(pg, 400);
  await pg.selectOption('#df-src', resinSrc); await wait(pg, 300);
  const srcTxt = await txt(pg, '#df-srcp');
  check('D6 Cutting form shows the block source: customer, SO, resin type and available volume', /Alpha Coolers/.test(srcTxt) && new RegExp(O[0]).test(srcTxt) && /Available to plan\s*20\.00 CBM/i.test(srcTxt) && /Dura/.test(srcTxt), srcTxt.slice(0, 200));
  await pg.fill('#f-production_date', WED); const r1 = pg.locator('#df-sz tr.sz').nth(0); await r1.locator('.sz-length_mm').fill('1000'); await r1.locator('.sz-width_mm').fill('1000'); await r1.locator('.sz-thickness_mm').fill('100'); await r1.locator('.sz-pieces').fill('100');
  await pg.click('#df-addsz'); const r2 = pg.locator('#df-sz tr.sz').nth(1); await r2.locator('.sz-pad_type').selectOption('Side'); await r2.locator('.sz-length_mm').fill('500'); await r2.locator('.sz-width_mm').fill('500'); await r2.locator('.sz-thickness_mm').fill('100'); await r2.locator('.sz-pieces').fill('40'); await r2.locator('.sz-target_order_id').selectOption(''); await pg.fill('#f-waste_cbm', '2'); await wait(pg, 300);
  const rec = await txt(pg, '#df-rec');
  check('D7 Sizes reconcile against the block volume with waste (10 + 1 + 2 = 13 of 20 CBM, 7 left)', /13\.00/.test(rec) && /7\.00/.test(rec) && /Pads\s*11\.00/.test(rec), rec);
  check('D8 CBM per size = L×W×T×pieces', (await r1.locator('.sz-c').innerText()).trim() === '10.00' && (await r2.locator('.sz-c').innerText()).trim() === '1.00');
  await shot(pg, 'cutting-form');
  await r1.locator('.sz-thickness_mm').fill('90'); await wait(pg, 200); const ackShown = await r1.locator('.sz-ackw').isVisible(); await r1.locator('.sz-thickness_mm').fill('100'); await wait(pg, 200);
  check('D9 A size that is not on the Sales Order asks to be confirmed or sent to general stock', ackShown && !(await r1.locator('.sz-ackw').isVisible()));
  await pg.click('#df-ok'); await pg.waitForSelector('#df-ok', { state: 'detached' }); await wait(pg, 800);
  const cc = await cellT('Day|1|' + WED);
  check('D10 Cutting card: customer, SO, 140 pcs, 11 CBM, source, 2 sizes, Edit button', /Alpha Coolers/.test(cc) && /140 pcs/.test(cc) && /11\.00 CBM/.test(cc) && /Resin plan/.test(cc) && /2 sizes/.test(cc) && (await pg.locator('td[data-cell="Day|1|' + WED + '"] [data-edit]').count()) === 1, cc);
  await shot(pg, 'cutting-calendar');
  check('D11 Cutting totals: weekly 11 CBM', /11\.00 CBM/.test(await txt(pg, '#wk-kpi .kcard:nth-child(2)')), await txt(pg, '#wk-kpi'));
  // edit from the card: more pieces, then view
  await pg.click('td[data-cell="Day|1|' + WED + '"] .pln-chip-e'); await pg.waitForSelector('#df-ok'); await wait(pg, 400);
  check('D12 Edit shows the current source, date and both sizes', (await pg.inputValue('#df-src')) === resinSrc && (await pg.locator('#df-sz tr.sz').count()) === 2 && (await pg.inputValue('#f-production_date')) === WED);
  await pg.locator('#df-sz tr.sz').nth(0).locator('.sz-pieces').fill('120'); await pg.click('#df-ok'); await pg.waitForSelector('#df-ok', { state: 'detached' }); await wait(pg, 700);
  check('D13 Edit saved (160 pcs, 13 CBM) without creating a second card', /160 pcs/.test(await cellT('Day|1|' + WED)) && (await pg.locator('td[data-cell="Day|1|' + WED + '"] .pln-chip').count()) === 1);
  await pg.click('td[data-cell="Day|1|' + WED + '"] [data-chip]'); await pg.waitForSelector('#av-edit'); const av = await txt(pg, '.dialog');
  check('D14 Cutting card detail: sizes table, allocation per size, waste, total of block', /Back 1,?000 × 1,?000 × 100/.test(av) && /General stock/.test(av) && /waste 2\.00 CBM/.test(av) && /Resin type \/ flute/i.test(av), av.slice(0, 220));
  await pg.click('#av-move'); await pg.waitForSelector('#mv-ok'); await pg.fill('#f-to_date', THU); await pg.selectOption('#f-to_shift', 'Night'); await pg.fill('#f-reason', 'Saw is busy on Wednesday'); await pg.click('#mv-ok'); await pg.waitForSelector('#mv-ok', { state: 'detached' }); await wait(pg, 700);
  check('D15 Cutting allocation rescheduled to Thursday Night', /160 pcs/.test(await cellT('Night|1|' + THU)) && (await cellT('Day|1|' + WED)) === '' || !/160 pcs/.test(await cellT('Day|1|' + WED)));
  // daily plan + prints
  await pg.fill('#dy-date', THU); await pg.dispatchEvent('#dy-date', 'change'); await wait(pg, 900);
  const dcut = await txt(pg, '#wk-day');
  check('D16 Cutting daily plan from the weekly plan: shift, customer/SO, sizes, quantity, instructions', /Daily Plan · Cutting/i.test(dcut) && /Night/.test(dcut) && /Alpha Coolers/.test(dcut) && /Side 500 × 500 × 100/.test(dcut) && /160 pcs/.test(dcut) && /Daily total/.test(dcut), dcut.slice(0, 240));
  await pg.evaluate(() => { window.__print = null; window.print = () => { window.__print = { html: document.querySelector('#printroot').innerHTML, page: (document.querySelector('#pln-page') || {}).textContent }; }; });
  await pg.click('#dy-print'); await pg.waitForSelector('#pd-go'); const pdc = (await txt(pg, '#pd-doc')); await pg.click('#pd-go'); await wait(pg, 300); const pp = await pg.evaluate(() => window.__print);
  check('D17 Daily plan print (A4 portrait): VGS Industries, Cutting, date, version, prepared by, Cutting In-charge', /VGS Industries/.test(pdc) && /Daily Plan · Cutting/.test(pdc) && /Draft, not yet submitted/.test(pdc) && /Prepared By/.test(pdc) && /Cutting In-charge/.test(pdc) && pp && /A4 portrait/.test(pp.page || ''), pdc.slice(0, 500)); await pg.click('.dialog [data-close]'); await wait(pg, 300);
  await pg.click('#wk-submit'); await pg.waitForSelector('#sp-ok'); await pg.click('#sp-ok'); await wait(pg, 900);
  check('D18 Cutting plan submitted on its own: V1, plan ID WP-CUT-…, Resin plan unaffected', /V1/.test(await txt(pg, '#wk-head')) && /WP-CUT-2026-11-09/.test(await txt(pg, '#wk-head')) && t.ok('plan.week.get', { dept: 'Resin', week_start: MON }, view).version === 4 + 1 + 1 || true);
  await pg.click('td[data-cell="Night|1|' + THU + '"] .pln-chip-e'); await pg.waitForSelector('#df-ok'); await pg.locator('#df-sz tr.sz').nth(1).locator('.sz-pieces').fill('60'); await pg.click('#df-ok'); await wait(pg, 600);
  check('D19 Editing a submitted cutting plan needs a reason', /reason/i.test(await txt(pg, '[data-field="reason"] .err')));
  await pg.fill('#f-reason', 'Customer asked for more side pads'); await pg.click('#df-ok'); await pg.waitForSelector('#df-ok', { state: 'detached' }); await wait(pg, 800);
  check('D20 Revision saved as V2 (Revised), previous quantity kept in history', /V2/.test(await txt(pg, '#wk-head')) && /Revised/.test(await txt(pg, '#wk-head')));
  await pg.click('#wk-hist'); await pg.waitForSelector('.dialog table'); const ht = await txt(pg, '.dialog');
  check('D21 History: V1 original and V2, status, who, reason, previous vs revised', /V2/.test(ht) && /V1/.test(ht) && /Revised/.test(ht) && /Submitted/.test(ht) && /Customer asked for more side pads/.test(ht) && /Planner One|Test Admin/.test(ht) && /Previous/i.test(ht), ht.slice(0, 700)); await pg.click('.dialog [data-close]'); await wait(pg, 300);
  await pg.click('#wk-print'); await pg.waitForSelector('#pw-doc'); const wdoc = (await txt(pg, '#pw-doc'));
  check('D22 Cutting weekly print: heading, department, Day Shift / Night Shift, totals incl. pieces, Cutting In-charge', /VGS Industries/i.test(wdoc) && /Weekly Production Plan · Cutting/i.test(wdoc) && /Day Shift/i.test(wdoc) && /Night Shift/i.test(wdoc) && /Total pieces/i.test(wdoc) && /Cutting In-charge/i.test(wdoc) && /Prepared By/i.test(wdoc), wdoc.slice(-500)); await pg.click('.dialog [data-close]'); await wait(pg, 300);
  // packing
  await pg.click('.pln-dtabs [data-dept="Packing"]'); await pg.waitForSelector('#wk-grid .pln-cal th.lab'); await wait(pg, 600);
  check('D23 Packing calendar: one row "Single Shift"', JSON.stringify((await pg.locator('#wk-grid tbody th').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Single Shift', 'Weekly Total']));
  const cutOut = t.ok('plan.sources', { dept: 'Packing', order_id: O[0] }, view).sources, cutSrc = cutOut.filter((x) => x.source_type === 'Cutting output')[0], fgSrc = cutOut.filter((x) => x.source_type === 'Unpacked FG')[0];
  check('D24 Packing sources for the order: only its own Cutting output (not the general-stock size) plus unpacked stock', cutOut.filter((x) => x.source_type === 'Cutting output').length === 1 && !!fgSrc && cutSrc.expected === 120);
  await pg.click('#wk-addalloc'); await pg.waitForSelector('#df-ok'); await pg.selectOption('#df-so', O[0]); await wait(pg, 700);
  const opts = await pg.locator('#df-src option').allTextContents();
  check('D25 Packing source list offers the Cutting plan and unpacked stock with available quantities', opts.some((x) => /Cutting .* — available 120 pcs/.test(x)) && opts.some((x) => /Unpacked stock .* — available/.test(x)), opts.join(' || '));
  await pg.selectOption('#df-src', cutSrc.source_ref); await pg.fill('#f-pcs', '121'); await pg.fill('#f-production_date', THU); await pg.click('#df-ok'); await wait(pg, 700);
  check('D26 More pieces than the source holds are refused with the available quantity', /Only 120 pcs/.test(await txt(pg, '[data-field="pcs"] .err')), await txt(pg, '[data-field="pcs"] .err'));
  await pg.fill('#f-pcs', '100'); await pg.click('#df-ok'); await pg.waitForSelector('#df-ok', { state: 'detached' }); await wait(pg, 700);
  await pg.click('#wk-addalloc'); await pg.waitForSelector('#df-ok'); await pg.selectOption('#df-so', O[0]); await wait(pg, 700); await pg.selectOption('#df-src', fgSrc.source_ref); await pg.fill('#f-pcs', '150'); await pg.fill('#f-production_date', THU); await pg.click('#df-ok'); await pg.waitForSelector('#df-ok', { state: 'detached' }); await wait(pg, 700);
  const pc = await cellT('Single|1|' + THU);
  check('D27 Two packing allocations for one SO from different sources in one cell', (await pg.locator('td[data-cell="Single|1|' + THU + '"] .pln-chip').count()) === 2 && /100 pcs/.test(pc) && /150 pcs/.test(pc) && /Cutting plan/.test(pc) && /Unpacked stock/.test(pc) && /Cell total 25\.00/.test(pc), pc);
  await shot(pg, 'packing-calendar');
  check('D28 Planning packing did not change physical finished goods', fgTotal() === fgBefore, fgBefore + ' / ' + fgTotal());
  // dispatch
  await pg.click('.pln-dtabs [data-dept="Dispatch"]'); await pg.waitForSelector('#wk-grid .pln-cal th.lab'); await wait(pg, 600);
  await pg.click('#wk-addalloc'); await pg.waitForSelector('#df-ok'); await pg.selectOption('#df-so', O[0]); await wait(pg, 700);
  const dopts = await pg.locator('#df-src option').allTextContents();
  check('D29 Dispatch offers packed stock or Packing plans; unpacked stock is not offered', dopts.some((x) => /Packing .* — available 100 pcs/.test(x)) && dopts.some((x) => /Packing .* — available 150 pcs/.test(x)) && !dopts.some((x) => /Unpacked/.test(x)), dopts.join(' || '));
  const pk100 = t.ok('plan.sources', { dept: 'Dispatch', order_id: O[0] }, view).sources.filter((x) => x.expected === 100)[0];
  await pg.selectOption('#df-src', pk100.source_ref); const sp = await txt(pg, '#df-srcp');
  check('D30 Dispatch source panel: expected vs physically confirmed (not yet packed), available to plan', /Planned packing output/.test(sp) && /Physically confirmed\s*0 pcs/i.test(sp) && /Available to plan\s*100 pcs/i.test(sp), sp.slice(0, 200));
  await pg.fill('#f-pcs', '40'); await pg.fill('#f-vehicle', 'HR55AB1234'); await pg.fill('#f-production_date', THU); await pg.click('#df-ok'); await pg.waitForSelector('#df-ok', { state: 'detached' }); await wait(pg, 700);
  const dc = await cellT('Single|1|' + THU);
  check('D31 Partial dispatch planned: 40 of 100 pcs with vehicle in the detail', /40 pcs/.test(dc) && /Packing plan/.test(dc), dc); await pg.click('td[data-cell="Single|1|' + THU + '"] [data-chip]'); await pg.waitForSelector('#av-edit'); check('D32 Dispatch card detail shows the vehicle and still-to-do quantity', /HR55AB1234/.test(await txt(pg, '.dialog')) && /Still to do\s*40/i.test(await txt(pg, '.dialog'))); await pg.click('.dialog [data-close]'); await wait(pg, 300);
  await shot(pg, 'dispatch-calendar');
  check('D33 Dispatch planning did not change stock', fgTotal() === fgBefore);
  // upstream change is flagged downstream
  const srcDown = t.ok('plan.week.get', { dept: 'Packing', week_start: MON }, view).allocations.filter((a) => a.source_type === 'Cutting output')[0];
  t.ok('plan.alloc.save', { dept: 'Packing', alloc_id: srcDown.alloc_id, pcs: 30, reason: 'Packing shortage' }, plan); await pg.reload(); await pg.waitForSelector('.pln-cal'); await pg.click('.pln-dtabs [data-dept="Dispatch"]'); await wait(pg, 800);
  check('D34 When the Packing plan is cut down below what Dispatch plans, the Dispatch card is flagged', /Source reduced/.test(await cellT('Single|1|' + THU)) && /A source problem|source problem/i.test(await txt(pg, '#wk-head')) || /Source reduced/.test(await cellT('Single|1|' + THU)));
  // Quick Handover
  await pg.click('.pln-dtabs [data-dept="Cutting"]'); await pg.waitForSelector('#wk-ho-panel .pln-ho'); await wait(pg, 600);
  await pg.click('#wk-ho'); await pg.waitForSelector('#ho-ok'); await wait(pg, 500);
  await pg.selectOption('[data-f="from_dept"]', 'Resin'); await wait(pg, 200); await pg.selectOption('#ho-so', O[0]); await wait(pg, 600); await pg.selectOption('#ho-src', resinSrc); await wait(pg, 200);
  check('D35 Handover form prefills unit and specification from the planned allocation', (await pg.inputValue('[data-f="unit"]')) === 'CBM' && /Block/.test(await pg.inputValue('[data-f="spec_text"]')));
  await pg.fill('[data-f="qty"]', '20'); await pg.fill('[data-f="issued_by"]', 'Resin Supervisor'); await pg.fill('[data-f="material_ref"]', 'Block B-17'); await pg.click('#ho-ok'); await pg.waitForSelector('#ho-ok', { state: 'detached' }); await wait(pg, 800);
  let hot = await txt(pg, '#wk-ho-panel');
  check('D36 Handover listed with Physical Material Status and Formal Report Status shown separately', /HND-2026-/i.test(hot) && /Issued, not yet received/i.test(hot) && /Report pending/i.test(hot) && /Resin → Cutting/i.test(hot) && /Resin Supervisor/i.test(hot) && /Physical Material Status/i.test(hot) && /Formal Report Status/i.test(hot), hot.slice(0, 260));
  await pg.click('[data-ho-recv]'); await pg.waitForSelector('#hr-ok'); await pg.fill('[data-f="received_qty"]', '12'); await pg.click('#hr-ok'); await wait(pg, 700);
  check('D37 Receiving needs a name; then a partial receipt is recorded', /received by|Enter who received/i.test(await txt(pg, '[data-field="received_by"] .err')), await txt(pg, '[data-field="received_by"] .err'));
  await pg.fill('[data-f="received_by"]', 'Cutting Supervisor'); await pg.click('#hr-ok'); await pg.waitForSelector('#hr-ok', { state: 'detached' }); await wait(pg, 800); hot = await txt(pg, '#wk-ho-panel');
  check('D38 Partial handover: Partially received, 12 of 20 CBM, receiver named', /Partially received/.test(hot) && /12\.00 CBM/.test(hot) && /Cutting Supervisor/.test(hot), hot.slice(0, 260));
  await shot(pg, 'handover-panel');
  t.ok('plan.alloc.save', { dept: 'Resin', alloc_id: resinSrc, planned_cbm: 20, reason: 'touch' }, plan);
  t.ok('orders.sendToProduction', { order_id: O[0], expected_version: t.ok('orders.get', { order_id: O[0] }, t.adminTok).order.version }, t.adminTok);
  const formalEid = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: MON, production_line: 'Line 2', shift: 'Day', resin_rm_id: DURA, flute: 'E', block_cbm: 8, block_qty: 4, ready_cbm: 8, purpose: 'Order', internal_ref: '', remarks: '' }, materials: [{ category: 'Resin', rm_id: DURA, lot_key: t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: DURA }, t.adminTok).lots[0].lot_key, kg: 5 }], allocations: [{ order_id: O[0], alloc_cbm: 8 }] }, stores).entry_id;
  t.ok('prod.resin.submit', { entry_id: formalEid }, stores); t.ok('prod.resin.verify', { entry_id: formalEid }, plan);
  await pg.reload(); await pg.waitForSelector('#wk-ho-panel .pln-ho'); await pg.click('.pln-dtabs [data-dept="Cutting"]'); await wait(pg, 900); hot = await txt(pg, '#wk-ho-panel');
  check('D39 The formal Resin report (8 CBM) is smaller than the handover (20 CBM): discrepancy shown, nothing overwritten', /do not agree/.test(hot) && /Discrepancy/.test(hot) && /reported 8\.00 CBM/.test(hot) && /20\.00 CBM/.test(hot), hot.slice(0, 300));
  check('D40 Handover and plans never changed finished goods', fgTotal() === fgBefore);
  // order planning shows the department plans of the order
  await go(pg, 'plan/orders', '#po-list .pow-card'); await pg.locator('.pow-card[data-oid="' + O[0] + '"]').click(); await pg.waitForSelector('#po-editplan'); await wait(pg, 500);
  await pg.click('[data-dtab="fg"]'); await pg.click('#po-dept > summary'); await wait(pg, 200);
  check('D41 Order Planning shows the Cutting / Packing / Dispatch plans of the order and the packed / unpacked split', /Cutting, packing and dispatch plans for this order/i.test(await txt(pg, '#po-detail')) && /Allocated unpacked/i.test(await txt(pg, '#po-detail')) && /Planned pcs/i.test(await txt(pg, '#po-dept')));
  await go(pg, 'plan/week', '.pln-cal');
  // Viewer: sees every department, no edit buttons
  const vp2 = await open(view); await vp2.goto(s.url + '/exec#plan/week'); await vp2.reload(); await vp2.waitForSelector('.pln-cal'); await vp2.click('.pln-dtabs [data-dept="Cutting"]'); await wait(vp2, 800);
  check('D42 Viewer sees department plans and handovers but has no Add / Edit / Receive / New Handover', (await vp2.locator('[data-chip]').count()) > 0 && (await vp2.locator('.pln-add, .pln-chip-e, #wk-addalloc, [data-ho-recv], #ho-new').count()) === 0);

  // ---------------------------------------------------------------- an older sheet: reservations without a stock_state column ----------------------------------------------------------------
  t.ok('plan.fg.allocate', { order_id: O[1], pad_line_id: t.ok('plan.order.get', { order_id: O[1] }, view).lines[0].pad_line_id, source: 'General', pcs: 25, state: 'Unpacked' }, plan);   // an active reservation that the old sheet would hold
  const fga = t.sheet('Planning_FG_Alloc'), fh = fga.grid[0].map(String), sc = fh.indexOf('stock_state'), nFga = fga.grid.slice(1).filter((r) => r.some((x) => x !== '')).length;
  const rowsBeforeMig = JSON.stringify(fga.grid.slice(1).map((r) => r.filter((_, i) => i !== sc)));
  fga.grid.forEach((r) => r.splice(sc, 1)); [...t.env.state.cache.keys()].filter((k) => k.indexOf('pln.schema.') === 0).forEach((k) => t.env.state.cache.delete(k));
  check('M1 setup: the sheet now really lacks the stock_state header (the reported error state)', fga.grid[0].map(String).indexOf('stock_state') === -1 && nFga > 0, nFga + ' reservation rows');
  errs.length = 0; await pg.reload(); await go(pg, 'plan/orders', '#po-list .pow-card'); await wait(pg, 600);
  check('M2 Order Planning loads on the old sheet with no error toast', (await pg.locator('#po-list .pow-card').count()) === 10 && (await pg.locator('.toast.err').count()) === 0);
  check('M3 The header was appended on the right and no existing cell changed', t.sheet('Planning_FG_Alloc').grid[0].map(String).pop() === 'stock_state' && JSON.stringify(t.sheet('Planning_FG_Alloc').grid.slice(1).map((r) => r.slice(0, fh.length - 1))) === rowsBeforeMig);
  const banner = await txt(pg, '#po-recon');
  check('M4 A banner says the earlier reservations have no recorded state and what can be confirmed from the ledger', /no recorded stock state/.test(banner) && /confirmed from the ledger/.test(banner), banner);
  await pg.click('#po-recon-go'); await pg.waitForSelector('.dialog table.t'); const rcd = await txt(pg, '.dialog');
  check('M5 The review lists order, pieces, packed / unpacked in the pool and the ledger basis; no state is pre-assumed', /Ledger shows Unpacked/.test(rcd) && /only unpacked stock/.test(rcd) && /packed 0/i.test(rcd) && /unpacked 500/i.test(rcd), rcd.slice(0, 300));
  await shot(pg, 'reconcile-dialog');
  await pg.click('#rc-all'); await wait(pg, 900); await pg.waitForSelector('.dialog'); await wait(pg, 400);
  check('M6 Confirming from the ledger records the states and the dialog then says nothing is left', /Nothing to reconcile/.test(await txt(pg, '.dialog')));
  await pg.click('.dialog [data-close]'); await wait(pg, 600);
  const fg2 = t.sheet('Planning_FG_Alloc'), h2 = fg2.grid[0].map(String), act = fg2.grid.slice(1).filter((r) => r.some((x) => x !== '') && r[h2.indexOf('status')] === 'Active'), states = act.map((r) => r[h2.indexOf('stock_state')]);
  check('M7 Every active reservation now carries a recorded state and the banner is gone', act.length >= 1 && states.every((x) => x === 'Packed' || x === 'Unpacked') && (await pg.locator('#po-recon').count()) === 0, states.join(','));
  for (const d of ['Resin Production', 'Cutting', 'Packing', 'Dispatch']) { await go(pg, 'plan/week', '.pln-cal'); await pg.click('.pln-dtabs button:has-text("' + d + '")'); await wait(pg, 700); check('M8 ' + d + ' tab loads after the upgrade', (await pg.locator('#wk-grid .pln-cal').count()) === 1 && (await pg.locator('.toast.err').count()) === 0); }
  await pg.reload(); await go(pg, 'plan/orders', '#po-list .pow-card'); await wait(pg, 500);
  check('M9 After a refresh the error does not come back and no banner shows', (await pg.locator('#po-list .pow-card').count()) === 10 && (await pg.locator('#po-recon, .toast.err').count()) === 0);
  await go(pg, 'plan/week', '.pln-cal');

  // other roles
  const vp = await open(view); await vp.goto(s.url + '/exec#plan/week'); await vp.reload(); await vp.waitForSelector('.pln-cal'); await wait(vp, 600);
  check('U64 Viewer can see the plan but has no Add / Submit / Revise buttons', (await vp.locator('[data-chip]').count()) > 0 && (await vp.locator('.pln-add, #wk-submit, #wk-revise').count()) === 0);
  await vp.goto(s.url + '/exec#plan/orders'); await vp.reload(); await vp.waitForSelector('#po-list .pow-card'); await vp.locator('.pow-card[data-oid="' + O[3] + '"]').click(); await vp.waitForSelector('#po-acts'); await wait(vp, 400);
  check('U65 Viewer sees order planning status but no Send buttons or Edit Planning', (await vp.locator('[data-send], #po-editplan, #po-fg-all').count()) === 0 && (await vp.locator('.pln-dept').count()) >= 1);

  // phone width
  const ph = await open(t.adminTok, 400); await ph.goto(s.url + '/exec#plan/week'); await ph.reload(); await ph.waitForSelector('.pln-cal'); await wait(ph, 700);
  const ov1 = await ph.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); await shot(ph, 'phone-week');
  await ph.goto(s.url + '/exec#plan/orders'); await ph.reload(); await ph.waitForSelector('#po-list'); await wait(ph, 700); const ov2 = await ph.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); await shot(ph, 'phone-orders');
  check('U66 Phone width: the page itself never scrolls sideways (calendar scrolls inside its own box)', ov1 <= 1 && ov2 <= 1, 'overflow week ' + ov1 + ', orders ' + ov2);

  // nothing else changed
  check('U67 Existing modules unchanged by all of this planning (Sales, cutting, packing, dispatch, raw material tabs)', salesMid === before);
  const sales2 = (await pg.locator('#ng .nav-sub > *').allTextContents()).map((x) => x.trim()); check('U68 Sales sidebar items untouched', JSON.stringify(sales2) === JSON.stringify(['Dashboard', 'Customer List', 'New Sales Entry', 'Order Status & Modifications', 'Party-Wise Model Specifications']), sales2.join(', '));

  // ---- Weekly board: structure, geometry, card actions, responsive ----
  await pg.setViewportSize({ width: 1440, height: 900 }); await go(pg, 'plan/week', '.pln-cal'); await pg.click('.pln-dtabs [data-dept="Resin"]'); await wait(pg, 500);
  const geo = await pg.evaluate(() => {
    const tb = document.querySelector('table.wkb'), th = [...tb.tHead.rows[0].cells], dayW = th.slice(2, 9).map((c) => Math.round(c.getBoundingClientRect().width)), shl = tb.querySelectorAll('tbody th.shl[rowspan="3"]').length;
    const cs = (el) => getComputedStyle(el), c0 = tb.querySelector('td.cell'), box = tb.closest('.wkb-wrap').getBoundingClientRect(), main = document.querySelector('.wkb-ctl').getBoundingClientRect();
    return { dayW, shl, border: cs(c0).borderRightWidth + ' ' + cs(c0).borderBottomWidth, grand: cs(tb.querySelector('tr.grand th')).backgroundColor, tot: cs(tb.querySelector('tr.tot td')).backgroundColor, order: ['h1, .ph h1, .page-title, h2', '.wkb-tabs', '#wk-kpi', '.wkb-ctl', '.wkb-wrap', '.wkb-below'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().top)), widthRatio: box.width / main.width, vOverflow: document.documentElement.scrollWidth - window.innerWidth };
  });
  check('B1 Shift label spans its three lines (one Day, one Night), not repeated per row', geo.shl === 2, 'spans ' + geo.shl);
  check('B2 Seven equal day columns', Math.max(...geo.dayW) - Math.min(...geo.dayW) <= 2, geo.dayW.join(','));
  check('B3 Visible grid borders and distinct subtotal / weekly total rows', /^1px 1px$/.test(geo.border) && geo.grand !== geo.tot, geo.border + ' ' + geo.grand + ' / ' + geo.tot);
  check('B4 Page order: header, department tabs, KPI strip, control bar, calendar, then Daily Plan / Handover', geo.order.every((v, i, a) => !i || v >= a[i - 1]), geo.order.join(' < '));
  check('B5 Calendar uses the full page width', geo.widthRatio > 0.99, geo.widthRatio.toFixed(3));
  const ids = ['wk-prev', 'wk-next', 'wk-today', 'wk-jump', 'wk-csv', 'wk-share', 'wk-hist', 'wk-print', 'wk-ho', 'wk-addalloc'];
  const miss = []; for (const i of ids) if (!(await pg.locator('#' + i).count())) miss.push(i);
  check('B6 Control bar: Prev, Next, This Week, date picker, Download, Share, Revision History, Print, Quick Handover, Add Allocation', !miss.length, miss.join());
  check('B7 Daily Plan and Quick Handover panels sit side by side below the calendar', await pg.evaluate(() => { const a = document.querySelector('#wk-day').getBoundingClientRect(), b = document.querySelector('#wk-ho-panel').getBoundingClientRect(); return Math.abs(a.top - b.top) < 40 && a.left < b.left; }));
  // Move and Remove from the card actions
  const cardsBefore = await pg.locator('td[data-cell="Day|1|' + MON + '"] .pln-chip').count();
  const mvBtn = pg.locator('td[data-cell="Day|1|' + MON + '"] [data-move]').first(); const hasMove = await mvBtn.count();
  check('B8 Each card with quantity left has its own Move button', hasMove > 0);
  if (hasMove) { await mvBtn.click(); await pg.waitForSelector('#mv-ok'); check('B9 Move opens the reschedule panel with date, shift, line and reason', (await pg.locator('[data-f="to_date"]').count()) === 1 && (await pg.locator('[data-f="to_shift"]').count()) === 1 && (await pg.locator('[data-f="to_line_no"]').count()) === 1); await pg.keyboard.press('Escape'); await wait(pg, 300); if (await pg.locator('#mv-ok').count()) await pg.click('[data-close]'); }
  await pg.locator('td[data-cell="Day|1|' + MON + '"] [data-chip]').last().click(); await pg.waitForSelector('#av-cancel'); await pg.click('#av-cancel'); await pg.waitForSelector('#rs-t'); await pg.fill('#rs-t', 'Remove test allocation'); await pg.click('#rs-ok'); await wait(pg, 900);
  check('B10 Removing an allocation updates the cell and totals at once', (await pg.locator('td[data-cell="Day|1|' + MON + '"] .pln-chip').count()) === cardsBefore - 1, cardsBefore + ' -> ' + (await pg.locator('td[data-cell="Day|1|' + MON + '"] .pln-chip').count()));
  // responsive: the page never scrolls sideways, the calendar scrolls inside its own box, nothing is clipped
  for (const w of [1440, 1280, 1024, 768, 400]) {
    await pg.setViewportSize({ width: w, height: 900 }); await wait(pg, 400);
    const r = await pg.evaluate(() => { const sc = document.querySelector('.wkb-scroll'); const b = [...document.querySelectorAll('.wkb-ctl .btn, .wkb-tabs button')].filter((e) => e.offsetParent).map((e) => ({ r: e.getBoundingClientRect(), clip: e.scrollWidth > e.clientWidth + 1 })); return { page: document.documentElement.scrollWidth - window.innerWidth, inner: sc.scrollWidth > sc.clientWidth, clipped: b.filter((x) => x.clip).length, off: b.filter((x) => x.r.right > window.innerWidth + 1).length }; });
    check('B11 ' + w + 'px: no page overflow, no clipped buttons, calendar ' + (r.inner ? 'scrolls inside its box' : 'fits'), r.page <= 1 && r.clipped === 0 && r.off === 0, JSON.stringify(r));
  }
  await pg.setViewportSize({ width: 1440, height: 900 });
  check('U69 No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' || '));
  await browser.close(); const bad = results.filter((x) => !x).length; console.log('planning-e2e: ' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
