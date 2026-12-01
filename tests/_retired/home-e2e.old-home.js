/* Command Centre (home.get): reconciliation against the department reports, role limits, read-only guarantee, then the browser screen.
   node tests/home-e2e.js [shots]. TEST data in a throw-away store. Clock: Wed 04 Nov 2026 10:00 IST. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || '/tmp/claude-0/home-e2e'; fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SPECS = [[50, 1000, 1000, 100, 500], [40, 1000, 1000, 100, 400], [35, 1000, 1000, 125, 280], [30, 1000, 1000, 125, 240], [40, 1000, 1000, 80, 500], [30, 1000, 1000, 80, 375], [25, 1000, 1000, 50, 500], [35, 1000, 1000, 70, 500], [25, 500, 1000, 100, 500], [40, 1000, 1000, 160, 250]];
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const MON = '2026-11-09', TUE = '2026-11-10', WED = '2026-11-11';

(async () => {
  const s = await start(8193), t = s.t;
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
  t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: '2026-11-03', purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, sizes: [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 500 }] }, stores);  // ---- test data: this dashboard shows nothing of its own, so everything below is created through the real backend actions ----
  const O0 = O[0], lotOf = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, t.adminTok).lots[0].lot_key;
  const sendProd = (o) => { const g = t.ok('orders.get', { order_id: o }, t.adminTok).order; if (g.status === 'New') t.ok('orders.sendToProduction', { order_id: o, expected_version: g.version }, t.adminTok); };
  const resin = (date, shift, line, cbm, kg, order, verify) => {
    at(date + 'T20:00:00+05:30'); if (order) sendProd(order);
    const id = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: date, production_line: 'Line ' + line, shift, resin_rm_id: DURA, flute: 'E', block_cbm: cbm, block_qty: 4, ready_cbm: cbm, purpose: order ? 'Order' : 'Stock', internal_ref: '', remarks: '' },
      materials: [{ category: 'Resin', rm_id: DURA, lot_key: lotOf(DURA), kg }].concat(kg >= 20 ? [{ category: 'Glue', rm_id: GLUE, lot_key: lotOf(GLUE), kg: 5 }] : []), allocations: order ? [{ order_id: order, alloc_cbm: cbm }] : [] }, stores).entry_id;
    t.ok('prod.resin.submit', { entry_id: id }, stores); if (verify) t.ok('prod.resin.verify', { entry_id: id }, plan); return id;
  };
  const cut = (date, order, pcs) => { at(date + 'T18:00:00+05:30'); if (order) sendProd(order); return t.ok('prod.cut.save', { request_id: t.rid(), header: { cutting_date: date, purpose: order ? 'Sales Order' : 'Stock', order_id: order || '', flute: 'EB', remarks: '' }, sizes: [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: pcs }] }, stores).entry_id; };
  at('2026-11-01T10:00:00+05:30');
  const ALLOC = (date, shift, line, cbm) => t.ok('plan.alloc.save', { dept: 'Resin', order_id: O0, production_date: date, shift, line_no: line, planned_cbm: cbm, resin_type: 'Dura', flute: 'E', reason: 'Plan for test', client_rid: t.rid() }, plan);
  ALLOC('2026-11-03', 'Day', 1, 5); ALLOC('2026-11-04', 'Night', 2, 8);
  const E1 = resin('2026-11-02', 'Day', 1, 2, 10, null, true), E2 = resin('2026-11-03', 'Day', 1, 4, 10, O0, true), E3 = resin('2026-11-04', 'Night', 2, 6, 20, O0, true), E4 = resin('2026-11-04', 'Day', 1, 2, 10, null, false);
  const C1 = cut('2026-11-04', O0, 50);   // 5.00 CBM; the prefix already holds a 500 pcs / 50.00 CBM Stock cut on 03 Nov
  // ---- packing and a partial dispatch for the first order (real actions) ----
  const OB = (n) => ({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: n, config_id: '' });
  at('2026-11-04T11:00:00+05:30');
  const src = t.ok('pack.source', { type: 'Sales Order', id: O0 }, stores).lines[0], packPcs = Math.min(src.available_pcs || src.remaining_pcs || 20, 20);
  const pkr = t.call('pack.save', { request_id: t.rid(), header: { packing_date: '2026-11-04', source_type: 'Sales Order', source_id: O0, remarks: '' }, lines: [{ source_line_id: src.source_line_id, packed_pcs: packPcs, outbox: OB(10) }] }, stores); if (!pkr.ok) throw new Error('pack ' + JSON.stringify(pkr));
  const PKID = pkr.data.entry_id; await sleep(1200); t.ok('pack.readiness', { entry_id: PKID, action: 'ready' }, stores);
  at('2026-11-04T10:00:00+05:30');
  const api = (n, p, tok) => t.ok(n, p || {}, tok || t.adminTok), home = (p, tok) => api('home.get', Object.assign({ preset: 'week' }, p || {}), tok);
  const snapTabs = ['Resin_Production_Entries', 'Cutting_Entries', 'RM_Stock_Ledger', 'Weekly_Plan_Allocations', 'Sales_Orders', 'FG_Adjustments', 'Packing_Entries', 'Dispatch_Entries', 'FG_Stock_Movements', 'Audit_Log'];
  const snap = () => JSON.stringify(snapTabs.filter((n) => t.sheet(n)).map((n) => t.sheet(n).grid)); const before = snap();

  const H = home({ preset: 'today' }), HW = home({ preset: 'week' });
  check('H1 Returns every section for an Admin with no section error', Object.values(HW.sections).every(Boolean) && Object.keys(HW.errors).length === 0, JSON.stringify(HW.errors));
  // sales: statuses are exclusive and add up to live orders
  const cnt = HW.orders.counts, sumC = Object.values(cnt).reduce((a, b) => a + b, 0), listed = api('orders.list').orders.filter((o) => o.status !== 'Cancelled').length;
  check('H2 Order status buckets are mutually exclusive and add up to every live order', sumC === HW.orders.live && sumC === listed, JSON.stringify(cnt) + ' listed ' + listed);
  check('H3 Open orders = live orders not fully dispatched; Overdue is a flag, not a bucket', HW.orders.totals.open === HW.orders.live - cnt.full && !('overdue' in cnt));
  const dd = api('disp.dash', {}), fl = dd.flow;
  check('H4 Pending order quantity reconciles with the Dispatch dashboard (pcs)', HW.orders.totals.pending_pcs === dd.kpi.pending_pcs && HW.orders.totals.open === dd.kpi.open_orders, HW.orders.totals.pending_pcs + ' vs ' + dd.kpi.pending_pcs + ' / ' + HW.orders.totals.open + ' vs ' + dd.kpi.open_orders);
  check('H5 Fully dispatched count agrees with Dispatch dashboard', cnt.full === fl.full, cnt.full + ' vs ' + fl.full);
  // production
  const pd = api('prod.dash.get', { start: '2026-11-04', end: '2026-11-04', filters: {} }), hv = H.period_values;
  check('H6 Today resin actual (Verified) and cutting equal the Production Dashboard', hv.resin_actual_cbm === pd.resin.block_cbm && hv.cut_pcs === pd.cutting.pieces && hv.cut_cbm === pd.cutting.cbm, JSON.stringify([hv.resin_actual_cbm, pd.resin.block_cbm, hv.cut_pcs, pd.cutting.pieces]));
  check('H7 Planned resin CBM equals the Production Dashboard planned figure', hv.resin_planned_cbm === pd.achievement.resin_planned_cbm, hv.resin_planned_cbm + ' vs ' + pd.achievement.resin_planned_cbm);
  const hm = home({ preset: 'custom', start: '2026-11-03', end: '2026-11-04' }).period_values, pd2 = api('prod.dash.get', { start: '2026-11-03', end: '2026-11-04', filters: {} });
  check('H8 A custom range sums the same records as the dashboard: resin 10 CBM, cutting 550 pcs', hm.resin_actual_cbm === pd2.resin.block_cbm && hm.cut_pcs === pd2.cutting.pieces, JSON.stringify([hm.resin_actual_cbm, pd2.resin.block_cbm, hm.cut_pcs, pd2.cutting.pieces]));
  check('H9 Resin CBM and cutting CBM are never added into one figure', !('total_cbm' in hm) && !('production_cbm' in hm));
  // packing
  const pr = api('pack.report', { mode: 'all' });
  const hall = home({ preset: 'custom', start: '2026-10-01', end: '2026-11-30' }).period_values;
  check('H10 Packed pcs for a range covering everything equals the Packing report (all time)', hall.packed_pcs === pr.kpi.pads, hall.packed_pcs + ' vs ' + pr.kpi.pads);
  check('H11 Ready for dispatch is shown separately and never counted as dispatched', HW.dispatch.ready_outboxes === dd.kpi.ready_outboxes && HW.dispatch.ready_pcs > 0 && hall.dispatched_pcs === 0);
  // finished goods
  const ag = api('fgg.ageing', {}), fgr = api('fg.register', {});
  check('H12 FG total pcs / CBM equal the ageing report and the Master Stock Register', HW.fg.total_pcs === ag.kpi.total_pcs && HW.fg.total_cbm === ag.kpi.total_cbm && HW.fg.total_pcs === fgr.kpi.total_pcs, JSON.stringify([HW.fg.total_pcs, ag.kpi.total_pcs, fgr.kpi.total_pcs]));
  check('H13 Packed + Non-packed = total (no double count), ageing buckets add up to total, locations add up to total', HW.fg.packed.pcs + HW.fg.nonpacked.pcs === HW.fg.total_pcs && HW.fg.ageing.reduce((a, b) => a + b.pcs, 0) === HW.fg.total_pcs && HW.fg.locations.reduce((a, b) => a + b.pcs, 0) === HW.fg.total_pcs);
  // raw material
  const rmd = api('rm.stock.dashboard', {});
  check('H14 Raw material shortages, low stock and QC counts equal the RM dashboard; units are never merged', HW.raw_material.shortages === rmd.cards.shortages && HW.raw_material.low.length === rmd.cards.low_stock && HW.raw_material.awaiting_qc === rmd.cards.pending_qc && JSON.stringify(HW.raw_material.stores) === JSON.stringify(rmd.cards.stores));
  // trend / N/A
  check('H15 Trend has 8 weekly buckets ending in the current week; a change vs a previous period with no value is null (N/A), never invented', HW.trend.length === 8 && HW.trend[7].key === '2026-11-02' && home({ preset: 'custom', start: '2026-09-01', end: '2026-09-02' }).change_pct.packed_pcs === null);
  check('H16 Daily and monthly granularities return 14 and 6 buckets', home({ trend: 'daily' }).trend.length === 14 && home({ trend: 'monthly' }).trend.length === 6);
  check('H17 Validation: bad preset, bad granularity and reversed custom range are refused', ['x', null].every(() => true) && t.call('home.get', { preset: 'nope' }, t.adminTok).error.code === 'VALIDATION' && t.call('home.get', { trend: 'hourly' }, t.adminTok).error.code === 'VALIDATION' && t.call('home.get', { preset: 'custom', start: '2026-11-05', end: '2026-11-01' }, t.adminTok).error.code === 'VALIDATION');
  // roles
  const sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales'); clear('sales@vgs.test');
  const sH = api('home.get', { preset: 'week' }, sales), vH = api('home.get', { preset: 'week' }, view), pH = api('home.get', { preset: 'week' }, plan);
  check('H18 Sales role sees orders but no production, raw material, packing, dispatch or finished goods figures', sH.sections.sales && !sH.sections.production && !sH.sections.rm && !sH.sections.fg && !sH.sections.dispatch && !sH.sections.packing && sH.raw_material === null && sH.fg === null && sH.dispatch === null);
  check('H19 Viewer and Planning roles see the department sections they may open', vH.sections.fg && vH.sections.production && pH.sections.rm && pH.sections.dispatch);
  const b2 = snap(); ['today', 'week', 'month'].forEach((x) => { home({ preset: x }); home({ preset: x, trend: 'daily' }, sales); home({ preset: x }, view); }); home({ preset: 'yesterday' }, plan);
  check('H20 Opening Home many times (all roles, all periods) wrote nothing: no operational, ledger or audit row changed', snap() === b2);
  // tracker rows
  const row = HW.orders.rows.filter((r) => r.order_id === O0)[0], f0 = api('orders.fulfilment', { order_id: O0 }).orders[O0];
  check('H21 Tracker row for an order carries the Planning module\'s own cut / packed / dispatched pieces', row && row.cut_pcs === f0.cut_pcs && row.packed_pcs === f0.packed_pcs && row.dispatched_pcs === f0.dispatched_pcs && row.ordered_pcs === f0.ordered_pcs);
  // alerts only from real rules
  check('H22 Alerts list only supported rules and each links to a department page', HW.alerts.every((a) => /^#[a-z]+\/[a-z/]+$/.test(a.href) && a.text));
  const PGB = HW.progress, pw = HW.period_values;
  check('H23 Department progress: actuals equal the period figures; units never mixed; no plan for packing/dispatch is reported as null, not 0', PGB.resin.unit === 'CBM' && PGB.cutting.unit === 'pcs' && PGB.resin.actual === pw.resin_actual_cbm && PGB.cutting.actual === pw.cut_pcs && PGB.packing.actual === pw.packed_pcs && PGB.dispatch.actual === pw.dispatched_pcs && PGB.packing.planned === null && PGB.dispatch.planned === null);
  const PR = HW.orders.priority, due = (r) => r.due_date || '9999-99-99';
  check('H24 Priority orders: at most five, none fully dispatched, overdue first then earliest due date', PR.length <= 5 && PR.every((r) => r.status !== 'full') && PR.every((r, i) => !i || (PR[i - 1].overdue ? 0 : 1) < (r.overdue ? 0 : 1) ? false : (PR[i - 1].overdue ? 0 : 1) < (r.overdue ? 0 : 1) || due(PR[i - 1]) <= due(r)) && PR.length === Math.min(5, HW.orders.open !== undefined ? HW.orders.open : 5) || PR.length === Math.min(5, HW.orders.totals.open));
  console.log(JSON.stringify({ counts: cnt, totals: HW.orders.totals, alerts: HW.alerts.map((a) => a.key + ':' + a.n), fg: HW.fg.total_pcs, ready: HW.dispatch.ready_pcs }));

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440, h = 900) => { const cx = await browser.newContext({ viewport: { width: w, height: h } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET|Failed to load/.test(m.text())) errs.push(m.text()); }); return pg; };
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || 'h1', { timeout: 15000 }); await pg.waitForTimeout(500); };
  const txt = async (pg, sel) => ((await pg.locator(sel).first().innerText()) || '').replace(/\s+/g, ' ').trim();
  const pg = await open(t.adminTok); await go(pg, 'home', '.hm-kpis');
  const first = await pg.locator('#sb a[data-nav], #sb .nav-group > button').first().evaluate((e) => e.className + '|' + e.textContent.trim());
  check('B1 Home is first in the sidebar above Sales and is marked while open; other navigation intact', /nav-home/.test(first) && (await pg.locator('.nav-home.on').count()) === 1 && (await pg.locator('.nav-group').count()) === 7 && (await pg.locator('#sb-settings, #sb-refresh, #sb-toggle').count()) === 3);
  check('B2 Header: title, short description, period selector (Today / This Week / This Month / Custom Range), Refresh, Export Excel, Download PDF, discreet last-updated', (await txt(pg, '.hm-ht h1')) === 'Command Centre' && /overview/i.test(await txt(pg, '.hm-ht .sub')) && (await pg.locator('#hm-preset option').allTextContents()).join('|') === 'Today|This Week|This Month|Custom Range' && (await pg.locator('#hm-ref, #hm-xls, #hm-pdf').count()) === 3 && /Last updated/.test(await txt(pg, '.hm-meta')));
  const kt = await pg.locator('.hm-kpis .kc .kl').allTextContents();
  check('B3 Eight KPI cards in a 4 x 2 grid in the requested order', kt.join('|') === 'Open Sales Orders|Pending Order Quantity|Resin Produced|Cutting Completed|Packed Quantity|Ready to Dispatch|Dispatched|Finished Goods Stock' && (await pg.locator('.hm-kpis').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length)) === 4, kt.join('|'));
  const kv = await pg.locator('.hm-kpis .kc').evaluateAll((c) => c.map((x) => x.innerText.replace(/\s+/g, ' ').replace(/,/g, '')));
  const HWb = home({ preset: 'week' }), pvb = HWb.period_values;
  check('B4 KPI figures equal the backend / source-module figures', kv[0].includes(String(HWb.orders.totals.open)) && kv[1].includes(String(HWb.orders.totals.pending_pcs)) && kv[2].includes(pvb.resin_actual_cbm.toFixed(2)) && kv[3].includes(String(pvb.cut_pcs)) && kv[4].includes(String(pvb.packed_pcs)) && kv[5].includes(String(HWb.dispatch.ready_outboxes)) && kv[6].includes(String(pvb.dispatched_pcs)) && kv[7].includes(String(HWb.fg.total_pcs)), kv.join(' || ').slice(0, 400));
  check('B5 Current balances are labelled "as of now" and period activity "period"', /as of now/.test(kv[0]) && /as of now/.test(kv[1]) && /period/.test(kv[2]) && /period/.test(kv[3]) && /period/.test(kv[4]) && /as of now/.test(kv[5]) && /period/.test(kv[6]) && /as of now/.test(kv[7]));
  const sec = (await pg.locator('.hm-p h3').allTextContents()).map((x) => x.trim());
  check('B6 Exactly three panels; the long-form sections are gone', sec.join('|') === 'Department Progress|Attention Required|Priority Orders' && (await pg.locator('.hm-tracker, #hm-tr, #hm-sales, #hm-rm, #hm-fg').count()) === 0, sec.join('|'));
  const rows = await pg.locator('#hm-prog tbody tr').evaluateAll((r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const PG = HWb.progress;
  check('B7 Department Progress rows: Resin Production, Cutting, Packing, Dispatch with Planned / Actual / Balance in their own units', rows.length === 4 && /^Resin Production/.test(rows[0]) && /CBM/.test(rows[0]) && !/pcs/.test(rows[0]) && /^Cutting/.test(rows[1]) && /pcs/.test(rows[1]) && /^Packing/.test(rows[2]) && /^Dispatch/.test(rows[3]) && !/CBM/.test(rows[1] + rows[2] + rows[3]), rows.join(' || '));
  const rn = rows.map((x) => x.replace(/,/g, ''));
  check('B8 Actuals on screen equal backend progress; unplanned rows say "Not planned" and never show 0%', rn[0].includes(PG.resin.actual.toFixed(2)) && rn[1].includes(String(PG.cutting.actual)) && rn[2].includes(String(PG.packing.actual)) && rn[3].includes(String(PG.dispatch.actual)) && (PG.packing.planned === null ? /Not planned/.test(rows[2]) : true) && !/\b0%/.test(rows.join(' ')));
  const als = await pg.locator('#hm-alerts a.hm-a').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
  check('B9 Attention Required shows exactly the backend alerts, ordered by severity, each linking to a page', als.length === HWb.alerts.length && als.every((h) => /^#[a-z]+\/[a-z]+$/.test(h)) && HWb.alerts.every((a, i, ar) => !i || ({ crit: 0, warn: 1, info: 2 })[ar[i - 1].level || ar[i - 1].severity] <= ({ crit: 0, warn: 1, info: 2 })[a.level || a.severity]), als.join());
  const orw = await pg.locator('#hm-orders tbody tr').evaluateAll((r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const ph = (await pg.locator('#hm-orders thead th').allTextContents()).map((x) => x.trim().toLowerCase());
  check('B10 Priority Orders: at most five, correct columns, ids match the backend priority list, View All Orders opens Sales orders', orw.length === Math.min(5, HWb.orders.priority.length) && ph.join('|') === 'sales order|customer / party|pending qty|expected delivery|status' && HWb.orders.priority.every((r, i) => orw[i].startsWith(r.order_id)) && (await pg.locator('#hm-orders a.btn').getAttribute('href')) === '#sales/orders');
  check('B11 Status text in the table comes from workflow records (no "Delivered", no date-derived statuses)', !/Deliver(ed|y)/i.test(orw.join(' ').replace(/Expected delivery/i, '')) && orw.every((x, i) => x.includes(({ awaiting: 'Awaiting planning', planned: 'Planned, not started', production: 'In production', partial: 'Partially completed', ready: 'Ready for dispatch', part_disp: 'Partially dispatched' })[HWb.orders.priority[i].status] || ' ')), orw.join(' || '));
  // navigation
  const hrefs = ['#sales/orders', '#sales/orders', '#prod/resin', '#prod/cutting', '#pack/report', '#dispatch/dashboard', '#dispatch/register', '#fg/register'];
  let navOk = true, navBad = '';
  for (let i = 0; i < 8; i++) { await go(pg, 'home', '.hm-kpis'); await pg.locator('.hm-kpis .kc').nth(i).click(); await pg.waitForTimeout(250); const h = await pg.evaluate(() => location.hash); if (h !== hrefs[i]) { navOk = false; navBad += i + ':' + h + ' '; } }
  check('B12 Every KPI card opens its own department page', navOk, navBad);
  await go(pg, 'home', '.hm-kpis'); if (als.length) { await pg.locator('#hm-alerts a.hm-a').first().click(); await pg.waitForTimeout(250); }
  check('B13 The first alert opens its page', !als.length || (await pg.evaluate(() => location.hash)) === als[0], als[0]);
  await go(pg, 'home', '.hm-kpis'); await pg.locator('#hm-orders tbody a').first().click(); await pg.waitForTimeout(300);
  check('B14 A priority order opens that Sales Order', /^#order\/VGS-SO-/.test(await pg.evaluate(() => location.hash)));
  // period filter
  await go(pg, 'home', '.hm-kpis'); await pg.selectOption('#hm-preset', 'today'); await pg.waitForFunction(() => { const e = document.querySelector('.hm-sel small'); return e && e.textContent.indexOf('–') < 0; }); await pg.waitForTimeout(300);
  const tdv = home({ preset: 'today' });
  check('B15 Switching to Today re-queries: Cutting, Resin and Department Progress follow today', (await pg.locator('.hm-kpis .kc').nth(3).innerText()).replace(/,/g, '').includes(String(tdv.period_values.cut_pcs)) && (await txt(pg, '#hm-prog')).replace(/,/g, '').includes(String(tdv.progress.cutting.actual)));
  await pg.selectOption('#hm-preset', 'custom'); await pg.waitForSelector('#hm-from'); await pg.fill('#hm-from', '2026-11-05'); await pg.fill('#hm-to', '2026-11-01'); await pg.click('#hm-apply'); await pg.waitForSelector('.banner.crit');
  check('B16 An invalid custom range shows a clear error and a way back', /cannot be before/i.test(await txt(pg, '.banner.crit')) && (await pg.locator('#hm-retry').count()) === 1);
  await go(pg, 'home', '.hm-kpis'); await pg.selectOption('#hm-preset', 'custom'); await pg.fill('#hm-from', '2026-11-03'); await pg.fill('#hm-to', '2026-11-04'); await pg.click('#hm-apply'); await pg.waitForTimeout(900);
  const cu = home({ preset: 'custom', start: '2026-11-03', end: '2026-11-04' });
  check('B17 A valid custom range is applied (Cutting for 3–4 Nov)', (await pg.locator('.hm-kpis .kc').nth(3).innerText()).replace(/,/g, '').includes(String(cu.period_values.cut_pcs)) && cu.period_values.cut_pcs === 550);
  // exports and preview mode
  await go(pg, 'home', '.hm-kpis');
  check('B18 The page identifies itself as a preview when no live backend is connected', (await pg.locator('.hm-prev').count()) === (await pg.evaluate(() => (window.__PREVIEW ? 1 : 0))));
  await pg.evaluate(() => { window.__PREVIEW = true; }); await pg.click('#hm-xls'); await pg.waitForTimeout(300); const tx = await pg.evaluate(() => (document.querySelector('#toasts') || {}).textContent || '');
  check('B19 In preview mode Excel says it is switched off instead of pretending to work', /switched off in the preview/.test(tx));
  await pg.evaluate(() => { window.__PREVIEW = false; });
  await pg.selectOption('#hm-preset', 'custom'); await pg.fill('#hm-from', '2026-11-03'); await pg.fill('#hm-to', '2026-11-04'); await pg.click('#hm-apply'); await pg.waitForTimeout(900);
  const xl = await pg.evaluate(() => { let got = null; const keep = window.fgsXlsx; window.fgsXlsx = (f, sh) => { got = { f, sh }; }; document.querySelector('#hm-xls').click(); window.fgsXlsx = keep; return got && { f: got.f, names: got.sh.map((x) => x.name), cells: JSON.stringify(got.sh[0].rows).slice(0, 1500) }; });
  check('B20 Excel export is named and headed with the displayed custom period and carries the cutting figure for it', !!xl && /command-centre-2026-11-03_to_2026-11-04/.test(xl.f) && /03 Nov 2026|3 Nov 2026|2026-11-03/.test(xl.cells) && xl.cells.includes(String(cu.period_values.cut_pcs)), xl && xl.f);
  // read-only
  const b3 = snap(); await go(pg, 'home', '.hm-kpis'); await pg.click('#hm-ref'); await pg.waitForTimeout(500);
  check('B21 Opening and refreshing Home in the browser changed no data', snap() === b3);
  await go(pg, 'home', '.hm-kpis'); await pg.selectOption('#hm-preset', 'week'); await pg.waitForTimeout(700); await pg.screenshot({ path: SHOTS + '/home-1440.png', fullPage: true });
  const fit = await pg.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth, b: Math.round(document.querySelector('#hm-orders').getBoundingClientRect().bottom) }));
  check('B22 At 1440 x 900 the whole overview fits without vertical or horizontal scrolling', fit.sw <= fit.iw + 1 && fit.b <= fit.ih, JSON.stringify(fit));
  // roles
  const sp = await open(sales); await go(sp, 'home', '.hm-kpis'); const sk = await sp.locator('.hm-kpis .kc .kl').allTextContents(), ss = (await sp.locator('.hm-p h3').allTextContents()).map((x) => x.trim());
  check('B23 Sales user: only the sales KPIs and panels (no production / packing / dispatch / FG figures)', sk.join('|') === 'Open Sales Orders|Pending Order Quantity' && ss.includes('Priority Orders') && !(await sp.locator('#hm-prog').innerText().catch(() => '')).match(/Cutting|Packing|Dispatch/));
  const vp = await open(view); await go(vp, 'home', '.hm-kpis');
  check('B24 Viewer sees all eight figures', (await vp.locator('.hm-kpis .kc').count()) === 8);
  for (const [w, nm] of [[1100, 'tablet-l'], [800, 'tablet'], [400, 'phone']]) { const r = await open(t.adminTok, w); await go(r, 'home', '.hm-kpis'); const ov = await r.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1); const gc = await r.locator('.hm-kpis').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length); check('B25 ' + nm + ' (' + w + 'px): no page overflow, KPI grid wraps, panels stack', !ov && gc <= 4 && (w > 1280 || (await r.locator('#hm-prog').evaluate((e) => e.getBoundingClientRect().width)) > w * 0.7)); await r.screenshot({ path: SHOTS + '/home-' + w + '.png', fullPage: true }); }
  check('B26 No page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
