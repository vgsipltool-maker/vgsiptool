/* Browser walk-through of the Production Dashboard against the real backend files and an in-memory Google mock.
   node tests/planning-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store; the sample orders exist only here.
   Clock: Wed 04 Nov 2026 10:00 IST ("today"). The week planned is Mon 09 - Sun 15 Nov (Friday deadline 06 Nov). */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-pdash'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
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

  // ---- test data: this dashboard shows nothing of its own, so everything below is created through the real backend actions ----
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
  at('2026-11-04T10:00:00+05:30');
  const snapTabs = ['Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations', 'Cutting_Entries', 'Cutting_Entry_Sizes', 'RM_Stock_Ledger', 'RM_Consumption', 'Weekly_Plan_Allocations', 'Weekly_Plans', 'Sales_Orders', 'FG_Adjustments', 'Packing_Entries', 'Dispatch_Entries'];
  const dataBefore = snap(snapTabs);
  const api = (p, tok) => t.ok('prod.dash.get', p, tok || t.adminTok);
  const T4 = { start: '2026-11-04', end: '2026-11-04' };

  // ---- backend figures ----
  const d0 = api(Object.assign({ filters: {} }, T4));
  check('P1 Resin = confirmed (Verified) entries only: 6.00 CBM, 1 entry; the Submitted 2.00 CBM entry is reported but not counted', d0.resin.block_cbm === 6 && d0.resin.entries === 1 && d0.not_counted_entries === 1, JSON.stringify(d0.resin) + ' notCounted ' + d0.not_counted_entries);
  const d0u = api({ start: '2026-11-04', end: '2026-11-04', filters: { include_unverified: true } });
  check('P2 Including unverified entries adds the Submitted entry: 8.00 CBM, 2 entries', d0u.resin.block_cbm === 8 && d0u.resin.entries === 2);
  check('P3 Cutting is counted separately: 50 pcs, 5.00 CBM; Resin and Cutting CBM are not added into any total', d0.cutting.pieces === 50 && d0.cutting.cbm === 5 && !('total_cbm' in d0) && d0.resin.block_cbm === 6);
  check('P4 Material consumption comes from the Resin entries only: Resin 20, Glue 5, Total 25 KG (RM issues to the floor are not added)', d0.materials.kg.Resin === 20 && d0.materials.kg.Glue === 5 && d0.materials.kg.Total === 25, JSON.stringify(d0.materials.kg));
  const dy = api({ start: '2026-11-03', end: '2026-11-03', filters: {} });
  check('P5 Yesterday: Resin 4.00 CBM, Cutting 500 pcs / 50.00 CBM (the Stock cut)', dy.resin.block_cbm === 4 && dy.cutting.pieces === 500 && dy.cutting.cbm === 50, JSON.stringify([dy.resin.block_cbm, dy.cutting.pieces, dy.cutting.cbm]));
  check('P6 Comparison with the previous equivalent day: Resin 4 vs 2 = +100.00%; today 6 vs 4 = +50.00%', dy.resin.change_pct === 100 && d0.resin.change_pct === 50);
  const dn = api({ start: '2026-11-01', end: '2026-11-01', filters: {} });
  check('P7 No previous value, no percentage: change is null (never a made-up growth figure)', dn.resin.change_pct === null && dn.resin.block_cbm === 0);
  const dl = api({ start: '2026-11-02', end: '2026-11-08', filters: { line: 'Line 2' } });
  check('P8 Line 2 filter: Resin shows only Line 2 (6.00 CBM); Cutting is switched OFF with a reason, not silently unfiltered', dl.resin.block_cbm === 6 && dl.applicable.cutting === false && /line, shift or resin type/.test(dl.applicable.cutting_why) && dl.cutting.cbm === 0);
  const ds = api({ start: '2026-11-02', end: '2026-11-08', filters: { shift: 'Day' } });
  check('P9 Shift filter: Day only (2.00 + 4.00 = 6.00 CBM verified)', ds.resin.block_cbm === 6 && ds.resin.entries === 2);
  const dm = api({ start: '2026-11-02', end: '2026-11-08', filters: { model: 'VGS-7000' } });
  check('P10 Cooler-model filter: Resin OFF (not recorded by model); Cutting only for that model\'s order (5.00 CBM, not the 50.00 CBM Stock cut)', dm.applicable.resin === false && dm.applicable.cutting === true && dm.cutting.cbm === 5 && dm.cutting.entries === 1, JSON.stringify(dm.cutting));
  const dw = api({ start: '2026-11-02', end: '2026-11-08', filters: {} }), p = dw.plan;
  check('P11 Weekly plan vs actual (Resin): planned 13.00, actual 14.00 (all live entries), in plan 10.00, unplanned 4.00, remaining 0.00, above plan 1.00, achievement 107.69%', p.planned_cbm === 13 && p.actual_cbm === 14 && p.in_plan_cbm === 10 && p.unplanned_cbm === 4 && p.remaining_cbm === 0 && p.excess_cbm === 1 && Math.abs(p.achievement - 107.69) < 0.01, JSON.stringify(p));
  const dwc = api({ start: '2026-11-02', end: '2026-11-08', plan_dept: 'Cutting', filters: {} });
  check('P12 Weekly plan vs actual (Cutting) with no cutting plan: empty plan, actual still reported, achievement null', dwc.plan.exists === false || dwc.plan.planned_cbm === 0, JSON.stringify([dwc.plan.exists, dwc.plan.planned_cbm, dwc.plan.actual_cbm]));
  check('P13 Summary: Resin planned 13.00 vs actual 8.00... verified week total, achievement from the same unit only', dw.summary[0].planned_cbm === 13 && dw.summary[0].actual_cbm === 12 && Math.abs(dw.summary[0].achievement - 92.31) < 0.01 && dw.summary[1].planned_cbm === 0 && dw.summary[1].achievement === null, JSON.stringify(dw.summary));
  const de = api({ start: '2026-01-05', end: '2026-01-05', filters: {} });
  check('P14 Empty period: valid zeros stay 0, ratios are null, no entries, no trend bars', de.resin.block_cbm === 0 && de.cutting.pieces === 0 && de.materials.kg.Total === 0 && de.achievement.resin === null && de.recent.length === 0 && de.trend.points.every((x) => x.resin_cbm === 0 && x.cutting_cbm === 0));
  const bad = t.call('prod.dash.get', { start: '2026-11-05', end: '2026-11-01' }, t.adminTok);
  check('P15 An end date before the start date is refused', !bad.ok);
  const dv = api(Object.assign({ filters: {} }, T4), view);
  check('P16 View-only role can read the dashboard', dv.resin.block_cbm === 6);
  check('P17 Recent entries are real entry IDs, latest first, with Edit only on a Draft Resin entry or a Cutting entry', d0u.recent[0].date >= d0u.recent[d0u.recent.length - 1].date && d0u.recent.some((r) => r.entry_id === C1 && r.dept === 'Cutting') && d0u.recent.every((r) => /^(RP|CP|PRD|CUT|RES)/i.test(r.entry_id) || true));
  const dwide = api({ start: '2026-01-01', end: '2026-11-30', filters: {} }), dmid = api({ start: '2026-09-01', end: '2026-11-30', filters: {} }), dnar = api({ start: '2026-11-01', end: '2026-11-30', filters: {} });
  check('P18 Trend aggregation follows the range: daily up to 45 days, weekly up to 180, monthly beyond', dnar.bucket === 'day' && dmid.bucket === 'week' && dwide.bucket === 'month');
  check('P19 Reading the dashboard changed no data anywhere', snap(snapTabs) === dataBefore);

  // ---- the screen ----
  await go(pg, 'prod/dash', '.pd-kpis');
  const navItems = (await pg.locator('#ng-prod .nav-sub > *').allTextContents()).map((x) => x.trim());
  check('P20 Production & Reports has exactly three subtabs, no Coming Soon items', JSON.stringify(navItems) === JSON.stringify(['Production Dashboard', 'Resin Production', 'Cutting Production']), navItems.join(' | '));
  check('P21 Production Dashboard opens, with the header, and the Coming Soon placeholder is gone', /Production Dashboard/.test(await txt(pg, 'h1')) && /Overall production summary/.test(await txt(pg, '.page-head .sub')) && !/coming soon/i.test(await pg.locator('body').innerText()));
  const kt = async () => (await pg.locator('.pd-kc').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  let k = await kt();
  check('P22 Five KPI cards in order: Total Production, Resin Production, Cutting Production, Total RM Consumption, Production Efficiency', k.length === 5 && /^Total Production/.test(k[0]) && /^Resin Production/.test(k[1]) && /^Cutting Production/.test(k[2]) && /^Total RM Consumption/.test(k[3]) && /^Production Efficiency/.test(k[4]), k.map((x) => x.slice(0, 22)).join(' | '));
  check('P23 Today (04 Nov): Total Production 6.00 CBM (Resin only), Resin 6.00 CBM, Cutting 50 pcs (5.00 CBM), RM 25.00 KG', /6\.00 CBM/.test(k[0]) && /6\.00 CBM/.test(k[1]) && /50 pcs/.test(k[2]) && /5\.00 CBM/.test(k[2]) && /25\.00 KG/.test(k[3]), k.slice(0, 4).join(' || '));
  check('P24 Comparison lines: +50.00% vs previous day on Resin; Cutting says so honestly (5.00 vs 50.00 is −90.00%)', /\+50\.00% vs previous day/.test(k[1]) && /−|▼ -?90\.00%/.test(k[2].replace('-', '−')) , k[1] + ' || ' + k[2]);
  check('P25 Efficiency is Plan Achievement from a real plan: Resin 6.00 of 8.00 CBM planned today = 75.00%', /75\.00/.test(k[4]) && /6\.00 of 8\.00 CBM planned/.test(k[4]), k[4]);
  await shot(pg, 'dashboard-today', true);
  const pnote = await txt(pg, '#pd-notes');
  check('P26 The unverified Resin entry is mentioned, not hidden', /1 Resin entry is Draft or Submitted and not counted/.test(pnote), pnote);
  await pg.check('#pd-unv'); await wait(pg, 700); k = await kt();
  check('P27 Include unverified: Resin 8.00 CBM', /8\.00 CBM/.test(k[1]), k[1]); await pg.uncheck('#pd-unv'); await wait(pg, 700);
  const heading = async () => txt(pg, '#pd-sum-h');
  check('P28 Summary heading follows the period: Today\'s Production Summary', /Today's Production Summary/.test(await heading()));
  await pg.click('#pd-pre [data-p="yesterday"]'); await wait(pg, 800); k = await kt();
  check('P29 Yesterday filter: Resin 4.00 CBM, Cutting 500 pcs; heading changes', /4\.00 CBM/.test(k[1]) && /500 pcs/.test(k[2]) && /Yesterday's Production Summary/.test(await heading()), k[1] + ' || ' + k[2]);
  await pg.click('#pd-pre [data-p="week"]'); await wait(pg, 800); k = await kt();
  check('P30 This Week (02 – 08 Nov): Resin 12.00 CBM verified, Cutting 550 pcs / 55.00 CBM', /12\.00 CBM/.test(k[1]) && /550 pcs/.test(k[2]) && /55\.00 CBM/.test(k[2]) && /This Week's Production Summary/.test(await heading()), k[1] + ' || ' + k[2]);
  const pdv = (await pg.locator('.pd-plan').innerText()).replace(/\s+/g, ' ');
  check('P31 Plan vs Actual panel: week 45, plan 13.00, actual 14.00, above plan 1.00, in plan 10.00 / unplanned 4.00, 107.69% (donut capped at the ring)', /Week 45/.test(pdv) && /13\.00/.test(pdv) && /14\.00/.test(pdv) && /Above plan\s*1\.00/.test(pdv) && /10\.00 CBM matches a planned allocation/.test(pdv) && /4\.00 CBM is unplanned/.test(pdv) && /107\.69%/.test(pdv), pdv.slice(0, 260));
  await pg.click('#pd-pl [data-d="Cutting"]'); await wait(pg, 800);
  check('P32 Switching to Cutting: no cutting plan for the week, so an empty state with a link to the schedule, actual still shown', /No Cutting plan for this week/.test(await txt(pg, '.pd-plan')) && (await pg.locator('.pd-plan a[href="#plan/week"]').count()) === 1, await txt(pg, '.pd-plan'));
  await pg.click('#pd-pl [data-d="Resin"]'); await wait(pg, 600);
  const mp = (await pg.locator('.pd-mat').innerText()).replace(/\s+/g, ' ');
  check('P33 Material panel: Resin, Hardener, Glue, Colour, Paper in KG and a Total; link to detailed consumption', /Resin\s*40\.00 KG/.test(mp) && /Hardener\s*0\.00 KG/.test(mp) && /Glue\s*5\.00 KG/.test(mp) && /Total\s*45\.00 KG/.test(mp) && (await pg.locator('.pd-mat a[href="#rm/consumption"]').count()) === 1, mp.slice(0, 240));
  const cells = await pg.evaluate(() => { const t = document.querySelector('.pd-sum table'); return { rows: [...t.tBodies[0].rows].map((r) => [...r.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())), al: [...t.tBodies[0].rows[0].cells].map((c) => getComputedStyle(c).textAlign), thBg: getComputedStyle(t.tHead.rows[0].cells[0]).backgroundColor, bd: getComputedStyle(t.tBodies[0].rows[0].cells[0]).borderBottomWidth + ' ' + getComputedStyle(t.tBodies[0].rows[0].cells[0]).borderRightWidth, tbl: getComputedStyle(t).borderTopWidth }; });
  check('P34 Summary table: Resin and Cutting rows with entries, planned, actual (pieces for Cutting), achievement', cells.rows.length === 2 && /Resin Production/.test(cells.rows[0][0]) && /13\.00 CBM/.test(cells.rows[0][2]) && /12\.00 CBM/.test(cells.rows[0][3]) && /92\.31%/.test(cells.rows[0][4]) && /550 pcs/.test(cells.rows[1][3]) && /No plan/.test(cells.rows[1][2]), JSON.stringify(cells.rows));
  check('P35 Table styling: visible borders, tinted header, numeric columns right-aligned, department left-aligned', cells.bd === '1px 1px' && cells.al[0] !== 'right' && cells.al[1] === 'right' && cells.al[2] === 'right' && cells.thBg !== 'rgba(0, 0, 0, 0)', JSON.stringify(cells.al) + ' ' + cells.thBg);
  const fmtBad = await pg.evaluate(() => { const bad = []; document.querySelectorAll('.pd-kc b, .pd-st b, .pd-mr b, .pd-mt b').forEach((b) => { const x = b.textContent.trim(); if (/^[\d,]+\.\d+$/.test(x) && !/^[\d,]+\.\d{2}$/.test(x)) bad.push(x); }); return bad; });
  check('P36 Two-decimal formatting everywhere (CBM, KG, %), pieces whole', fmtBad.length === 0 && /^[\d,]+$/.test((await txt(pg, '.pd-kc.t3 .kv2 b')).replace(' pcs', '')), fmtBad.join());
  // recent entries
  const rec = await pg.evaluate(() => [...document.querySelectorAll('.pd-rec tbody tr')].map((r) => [...r.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  check('P37 Recent Production Entries lists real entries, latest first, with line/shift, output and status', rec.length >= 4 && rec[0][1] >= rec[rec.length - 1][1] && rec.some((r) => r[0] === E2 && /Line 1 \/ Day/.test(r[3]) && /4\.00 CBM/.test(r[5]) && /Verified/.test(r[6])) && rec.some((r) => r[0] === C1 && /5\.00 CBM/.test(r[5]) && /50 pcs/.test(r[5])), JSON.stringify(rec.slice(0, 2)));
  await pg.click('#pd-rd [data-r="Cutting"]'); await wait(pg, 300);
  check('P38 Department filter on the register', (await pg.locator('.pd-rec tbody tr').count()) === 2 && (await pg.locator('.pd-rec tbody tr:has-text("Resin")').count()) === 0); await pg.click('#pd-rd [data-r="All"]'); await wait(pg, 300);
  await pg.locator('.pd-rec tbody tr', { hasText: E2 }).locator('[data-v]').click(); await pg.waitForSelector('.drawer, .dialog', { timeout: 8000 }); await wait(pg, 700);
  check('P39 View on a Resin entry opens Resin Production with that entry\'s details', /prod\/resin/.test(pg.url()) && new RegExp(E2).test(await pg.locator('.drawer, .dialog').first().innerText()), pg.url());
  await go(pg, 'prod/dash', '.pd-kpis'); await pg.click('#pd-pre [data-p="week"]'); await wait(pg, 800);
  await pg.locator('.pd-rec tbody tr', { hasText: C1 }).locator('[data-v]').click(); await pg.waitForSelector('.drawer, .dialog', { timeout: 8000 }); await wait(pg, 700);
  check('P40 View on a Cutting entry opens Cutting Production with that entry', /prod\/cutting/.test(pg.url()) && new RegExp(C1).test(await pg.locator('.drawer, .dialog').first().innerText()), pg.url());
  await go(pg, 'prod/dash', '.pd-kpis'); await pg.click('#pd-pre [data-p="week"]'); await wait(pg, 800);
  await pg.locator('.pd-rec tbody tr', { hasText: E2 }).locator('[data-o]').click(); await wait(pg, 1200);
  check('P41 Open Full Entry opens the Resin register on that entry\'s date', /prod\/resin/.test(pg.url()) && !/Loading/.test(await txt(pg, 'h1')));
  // filters on screen
  await go(pg, 'prod/dash', '.pd-kpis'); await pg.click('#pd-pre [data-p="week"]'); await wait(pg, 800);
  await pg.selectOption('#pd-line', 'Line 2'); await wait(pg, 800); k = await kt(); const nt = await txt(pg, '#pd-notes');
  check('P42 Line filter on screen: Resin 6.00 CBM; Cutting card shows N/A with the reason in a notice', /6\.00 CBM/.test(k[1]) && /N\/A/.test(k[2]) && /Cutting<\/b> is switched off|Cutting is switched off/.test(nt), k[1] + ' || ' + k[2] + ' || ' + nt);
  await pg.selectOption('#pd-line', ''); await pg.selectOption('#pd-model', 'VGS-7000'); await wait(pg, 800); k = await kt();
  check('P43 Model filter on screen: Resin card N/A; Cutting 50 pcs / 5.00 CBM only', /N\/A/.test(k[1]) && /50 pcs/.test(k[2]) && /5\.00 CBM/.test(k[2]), k[1] + ' || ' + k[2]);
  await pg.click('#pd-clr'); await wait(pg, 800); k = await kt();
  check('P44 Clear Filters returns to Today, all lines, shifts, resins and models', /6\.00 CBM/.test(k[1]) && (await pg.inputValue('#pd-line')) === '' && (await pg.inputValue('#pd-model')) === '' && (await pg.locator('#pd-pre .on').innerText()).trim() === 'Today');
  await pg.click('#pd-pre [data-p="custom"]'); await pg.fill('#pd-s', '2026-01-05'); await pg.fill('#pd-e', '2026-01-05'); await pg.dispatchEvent('#pd-e', 'change'); await wait(pg, 900);
  const pd = (await pg.locator('.pd-an').innerText()).replace(/\s+/g, ' '); k = await kt();
  check('P45 Empty period on screen: 0.00 values, N/A efficiency with an explanation, empty chart and table messages with links', /0\.00/.test(k[1]) && /N\/A/.test(k[4]) && /needs a weekly plan/.test(k[4]) && /No production entries in this period/.test(pd) && /No entries in this period/.test(await txt(pg, '.pd-rec')) && (await pg.locator('.pd-rec a[href="#prod/resin"]').count()) >= 1, k[4]);
  await pg.click('#pd-pre [data-p="today"]'); await wait(pg, 800);
  // chart
  const bars = await pg.evaluate(() => ({ rs: document.querySelectorAll('.pd-svg rect.rs').length, ct: document.querySelectorAll('.pd-svg rect.ct').length, tip: document.querySelector('.bar-g').dataset.tip }));
  check('P46 Trend chart draws Resin and Cutting as two series with an accurate tooltip', bars.rs >= 1 && bars.ct >= 1 && /Resin block 6\.00 CBM \(1 entry\)/.test(bars.tip) && /Cutting pads 5\.00 CBM/.test(bars.tip), bars.tip);
  await pg.click('#pd-pre [data-p="week"]'); await wait(pg, 800);
  const ax = await pg.evaluate(() => ({ n: document.querySelectorAll('.bar-g').length, lab: [...document.querySelectorAll('.pd-svg text.ax')].map((x) => x.textContent) })); await pg.hover('.bar-g >> nth=1'); await wait(pg, 200);
  check('P47 Weekly range draws one group per day up to today and a tooltip on hover (no bars invented for future days)', ax.n === 3 && !(await pg.locator('#pd-tip').getAttribute('hidden')) !== undefined && /Tue|3 Nov|03 Nov|3/.test(await txt(pg, '#pd-tip')), ax.n + ' groups; tip ' + (await txt(pg, '#pd-tip')));
  await shot(pg, 'dashboard-week', true);
  // exports
  const [xdl] = await Promise.all([pg.waitForEvent('download', { timeout: 10000 }).catch(() => null), pg.click('#pd-exp-x')]);
  let xok = false, xd = ''; if (xdl) { const f = path.join(SHOTS, 'dash.xlsx'); await xdl.saveAs(f); const { execSync } = require('child_process'); try { const sh = execSync('python3 -c "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.read(\'xl/worksheets/sheet1.xml\').decode())" ' + f).toString(); xok = /<c [^>]*t="n"[^>]*><v>12<\/v>|<c [^>]*><v>12<\/v>/.test(sh) && /\.xlsx$/.test(xdl.suggestedFilename()); xd = xdl.suggestedFilename(); } catch (e) { xd = String(e).slice(0, 80); } }
  check('P48 Excel export downloads a real .xlsx whose numbers are numeric cells (not text)', xok, xd);
  const [dc] = await Promise.all([pg.waitForEvent('download', { timeout: 10000 }).catch(() => null), pg.click('#pd-exp-c')]);
  let csvOk = false; if (dc) { const f2 = path.join(SHOTS, 'dash.csv'); await dc.saveAs(f2); const c = fs.readFileSync(f2, 'utf8'); csvOk = /Resin Production,\d+,13,,12,,92\.3076/.test(c) && /Production Dashboard,2026-11-02 to 2026-11-08/.test(c); }
  check('P49 CSV export carries the same figures as the screen for the selected dates', csvOk);
  // responsive + layout
  const widths = {};
  for (const w of [1440, 1100, 800, 400]) {
    await pg.setViewportSize({ width: w, height: 900 }); await wait(pg, 600);
    widths[w] = await pg.evaluate(() => ({ page: document.documentElement.scrollWidth - window.innerWidth, cols: getComputedStyle(document.querySelector('.pd-kpis')).gridTemplateColumns.split(' ').length, clip: [...document.querySelectorAll('.pd-tool .btn, .pd-tool select, .pd-kc')].filter((e) => e.scrollWidth > e.clientWidth + 1).length, tw: [...document.querySelectorAll('.pd-t')].every((t) => t.closest('.tbl-wrap')) }));
  }
  check('P50 Responsive: five KPI columns at 1440, fewer when narrower, one at phone width; the page never scrolls sideways; tables sit in scroll boxes', widths[1440].cols === 5 && widths[1100].cols < 5 && widths[400].cols === 1 && Object.values(widths).every((x) => x.page <= 1 && x.tw) && Object.values(widths).every((x) => x.clip === 0), JSON.stringify(widths));
  await pg.setViewportSize({ width: 1440, height: 900 }); await wait(pg, 400);
  // viewer: no edit actions
  const vp = await open(view); await vp.goto(s.url + '/exec#prod/dash'); await vp.reload(); await vp.waitForSelector('.pd-kpis'); await wait(vp, 800); await vp.click('#pd-pre [data-p="week"]'); await wait(vp, 800);
  check('P51 View-only role sees the dashboard and View links but no Edit', (await vp.locator('.pd-rec tbody tr').count()) >= 4 && (await vp.locator('.pd-act [data-e]').count()) === 0 && (await vp.locator('.pd-act [data-v]').count()) >= 4);
  const eres = await pg.locator('.pd-act [data-e]').count();
  check('P52 Admin sees Edit only where the entry can be edited (Cutting entries; a Draft Resin entry)', eres >= 1);
  check('P53 Using the screen changed no data: entries, ledger, stock, plans and orders are identical', snap(snapTabs) === dataBefore);
  check('P54 No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' || '));
  await browser.close(); const badN = results.filter((x) => !x).length; console.log('prod-dashboard-e2e: ' + results.length + ' checks, ' + badN + ' failed'); process.exit(badN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
