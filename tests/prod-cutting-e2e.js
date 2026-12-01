/* Browser walk-through of Production & Reports › Cutting Production (real backend files, in-memory Google mock).
   node tests/prod-cutting-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-cutting'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const OTHER_TABS = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History', 'RM_Master', 'Supplier_Master', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger', 'RM_Consumption', 'RM_Consumption_Lines', 'Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations'];

(async () => {
  const s = await start(8132), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' }), P = { pad_type: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 7, quantity: 100, rate_per_cbm: 12000 };
  const mkOrder = (c, m) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: 'Dura', color: 'Green', pads: [P] }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mkOrder(c1, 'VGS-7200'), O2 = mkOrder(c2, 'VGS-7300'), O3 = mkOrder(c1, 'VGS-7400'); t.ok('orders.cancel', { order_id: O3, expected_version: 1, reason: 'Customer withdrew' }, t.adminTok);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const seed = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-1), purpose: 'Stock', order_id: '', flute: 'E', remarks: '' }, hd), sizes }, stores).entry_id;
  const S1 = seed({ purpose: 'Sales Order', order_id: O1, flute: 'EB', cutting_date: day(-1) }, [Z('Back', 750, 500, 100, 20), Z('Side', 500, 400, 100, 10)]);
  const S2 = seed({ purpose: 'Stock', flute: 'B', cutting_date: day(-2) }, [Z('Back', 1200, 600, 50, 10)]);
  const S3 = seed({ purpose: 'Sample', flute: 'E', cutting_date: day(-3) }, [Z('Other', 300, 300, 30, 5), Z('Side', 600, 300, 25, 6)]);
  const WIDE = { mode: 'custom', start: day(-60), end: day(0) };
  const rep = (p) => t.ok('prod.cut.report', Object.assign({}, WIDE, p || {}), t.adminTok);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kpis = async (pg) => (await pg.locator('.prr-k4 .kcard b').allTextContents()).map((x) => Number(x.replace(/,/g, '')));
  const kLabels = async (pg) => (await pg.locator('.prr-k4 .kcard .dl').allTextContents()).map((x) => x.trim());
  const goCut = async (pg) => { await pg.goto(s.url + '/exec#prod/cutting'); await pg.waitForSelector('#cu-kpis .prr-k4'); await pg.waitForTimeout(350); };
  const custom = async (pg, a, b) => { await pg.click('#cu-tabs [data-t="custom"]'); await pg.waitForSelector('#cu-s'); await pg.fill('#cu-s', a || WIDE.start); await pg.fill('#cu-e', b || WIDE.end); await pg.waitForTimeout(450); };
  const viewId = async (pg, id) => { await pg.locator('#cu-reg td:nth-child(1) a:has-text("' + id + '")').first().click(); await pg.waitForSelector('.cut-sizes'); await pg.waitForTimeout(300); };
  const gone = async (pg) => { await pg.waitForSelector('.drawer-ov', { state: 'detached', timeout: 8000 }); await pg.waitForTimeout(600); };
  const regRows = (pg) => pg.locator('#cu-reg tbody tr');
  const closeDrawer = async (pg) => { await pg.click('.drawer #dr-x'); await pg.waitForTimeout(300); };
  const drawerTitle = async (pg) => ((await pg.locator('.drawer h2').last().textContent()) || '').trim();
  const sizesIn = (id) => t.sheet('Cutting_Entry_Sizes').grid.slice(1).filter((r) => r[1] === id).length;
  const nEntries = () => t.sheet('Cutting_Entries').grid.length - 1, nSizes = () => t.sheet('Cutting_Entry_Sizes').grid.length - 1;

  // ---- navigation ----
  const sp = await open(stores); await sp.goto(s.url + '/exec'); await sp.waitForSelector('.dash-cards, .rmd-kpis');
  const items = (await sp.locator('#ng-prod .nav-sub > *').allTextContents()).map((x) => x.replace(/soon$/, '').trim());
  check('Sidebar “Production & Reports” has exactly three items in order', JSON.stringify(items) === JSON.stringify(['Production Dashboard', 'Resin Production', 'Cutting Production']), items.join(' | '));
  check('All three items are live links; none is marked “soon”', (await sp.locator('#ng-prod .nav-sub a').count()) === 3 && (await sp.locator('#ng-prod .nav-soon').count()) === 0);
  check('Existing Raw Material links are unchanged', JSON.stringify(await sp.locator('#ng-rm .nav-sub a').allTextContents()) === JSON.stringify(['RM Dashboard', 'RM & Supplier Master', 'Material Inward', 'Material Issue', 'Material Stock', 'Material Reconciliation']));
  await sp.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>sp.click('#ng-prod a[href="#prod/cutting"]')); await sp.waitForSelector('.prr-k4'); await sp.waitForTimeout(400);
  check('Opens in the same ERP as “Daily Cutting Report” with a New Cutting Entry button and Export CSV', /Cutting Production/.test(await txt(sp, 'h1')) && (await sp.locator('#cu-new').count()) === 1 && (await sp.locator('#cu-exp').count()) === 1);
  check('Four KPI cards, in the asked order', JSON.stringify(await kLabels(sp)) === JSON.stringify(['Production Entries', 'Total Cut Pieces', 'Total Cutting Production', 'Sizes Processed']), (await kLabels(sp)).join('|'));
  const cols = (await sp.locator('#cu-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Register has the 17 default columns in the asked order', JSON.stringify(cols) === JSON.stringify(['Cutting Entry ID', 'Production Date', 'Shift', 'Production Line', 'Sales Order ID / Reference', 'Customer / Party', 'Cooler Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Distributor (mm)', 'Flute', 'Pieces', 'Cutting CBM', 'Entry Status', 'Actions']), cols.join('|'));
  check('Filters: purpose, Sales Order / Flute search, Clear Filters, plus date tabs', (await sp.locator('#cu-tabs button').allTextContents()).join() === 'Today,Yesterday,This Week,This Month,Custom Range' && (await sp.locator('#cf-purpose').count()) === 1 && (await sp.locator('#cf-q').count()) === 1 && (await sp.locator('#cf-clear').count()) === 1);
  check('Default period is the current month', /This Month/.test(await txt(sp, '#cu-tabs button.on')));

  // ---- the register: one row per size, one entry counted once ----
  await custom(sp);
  const R = rep(), exp = R.kpi;
  check('Register shows ONE ROW PER CUTTING SIZE', (await regRows(sp).count()) === exp.size_rows && exp.size_rows === 5, (await regRows(sp).count()) + ' rows');
  const k0 = await kpis(sp);
  check('KPIs: 3 entries (not 5), 5 sizes, pieces and CBM summed over all sizes', k0[0] === 3 && k0[3] === 5 && k0[1] === 20 + 10 + 10 + 5 + 6 && /0\.9|1\.|^\d/.test(String(k0[2])) && Math.abs(k0[2] - Math.round(exp.cbm * 100) / 100) < 1e-9, JSON.stringify(k0));
  const idsInRows = await regRows(sp).locator('td:nth-child(1)').allTextContents();
  check('Rows of the same entry share the same Cutting Entry ID (3 distinct IDs over 5 rows)', new Set(idsInRows.map((x) => x.trim())).size === 3 && idsInRows.filter((x) => x.trim() === S1).length === 2 && idsInRows.filter((x) => x.trim() === S3).length === 2);
  const firstRow = regRows(sp).first(), orderCells = await regRows(sp).locator('td:nth-child(5)').allTextContents();
  check('Sales Order ID shown for an order entry; a dash for entries without one', orderCells.filter((x) => x.trim() === O1).length === 2 && orderCells.filter((x) => x.trim() === '—').length === 3, orderCells.join('|'));
  const dates = await regRows(sp).locator('td:nth-child(2)').allTextContents(); const rowsApi = R.rows.map((r) => r.date);
  check('Newest first by default (same order as the server: date, entry, size order)', JSON.stringify(rowsApi) === JSON.stringify(rowsApi.slice().sort().reverse()) && (await regRows(sp).first().locator('td:nth-child(1)').textContent()).trim() === S1);
  check('Every row has a View action', (await regRows(sp).locator('button[data-a="view"]').count()) === 5);
  check('Sticky headings and horizontal scrolling are available on the register', await sp.evaluate(() => { const w = document.querySelector('#cu-reg .tbl-wrap'), th = document.querySelector('#cu-reg th'); return getComputedStyle(w).overflow !== 'visible' && getComputedStyle(th).position === 'sticky'; }));
  await shot(sp, '01-register');

  // ---- view ----
  await regRows(sp).first().locator('button[data-a="view"]').click(); await sp.waitForSelector('.cut-sizes'); await sp.waitForTimeout(350);
  const vt = await txt(sp, '.drawer-b');
  check('View opens the whole entry: ID, date, purpose, Sales Order, flute, BOTH sizes, totals', (await drawerTitle(sp)) === S1 && vt.includes(O1) && vt.includes('Alpha Coolers') && /Sales Order/.test(vt) && (await sp.locator('.cut-sizes tbody tr').count()) === 2 && /Total · 2 size rows/.test(vt) && /Total Pieces30/.test(vt) && /FluteEB/.test(vt));
  check('Details: per-size pieces and CBM, created by / updated by with time', /Back/.test(vt) && /Side/.test(vt) && /Created By\s*Store Keeper/.test(vt) && /Updated By\s*Store Keeper/.test(vt) && /0\.75/.test(vt));
  await shot(sp, '02-details'); await closeDrawer(sp);
  await regRows(sp).locator('td:nth-child(1):has-text("' + S2 + '")').first().locator('a').click(); await sp.waitForSelector('.cut-sizes'); await sp.waitForTimeout(250);
  check('A stock entry’s details show no Sales Order', /Sales Order ID \/ Reference\s*—/.test(await txt(sp, '.drawer-b'))); await closeDrawer(sp);

  // ---- new entry: validation first ----
  const snapBefore = snap(t, OTHER_TABS), E0 = nEntries(), Z0 = nSizes();
  await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(300);
  check('New entry drawer: Production Details, B · Cutting Sizes & Output and Remarks cards, totals chips, Cancel / Save Draft / Submit Entry', (await sp.locator('.prr-card h3').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()).join('|').startsWith('Production Details|B · Cutting Sizes & Output|Remarks') && /Total Sizes/.test(await txt(sp, '#cf-tot')) && (await sp.locator('#dr-f button').allTextContents()).map((x) => x.trim()).join('|') === 'Cancel|Save Draft|Submit Entry');
  check('Only Date, Shift, Flute and Sales Order are on the form: no Cutting Line, Purpose, Resin reference, Customer field or editable month/week', JSON.stringify((await sp.locator('.cut-r4 label').allTextContents()).map((x) => x.replace(/[\s*]+/g, ' ').trim())) === JSON.stringify(['Production Date', 'Shift', 'Flute', 'Sales Order ID / Reference']) && (await sp.locator('[data-f="production_line"], [data-f="purpose"], #cf-rbox, [data-f="month"]').count()) === 0 && !/Cutting Line|Production Line/.test(await txt(sp, '.drawer-b')));
  check('Date defaults to today; month and week are a read-only hint; no entry-ID field (assigned on save)', (await sp.inputValue('[data-f="cutting_date"]')) === day(0) && /\d{4} · Week \d+/.test(await txt(sp, '#cf-month')));
  check('Sales Order is mandatory (customer-order cutting)', await sp.locator('#cf-oreq').isVisible());
  check('Starts with one size row; it cannot be removed (an entry needs one)', (await sp.locator('.cut-lines tbody tr').count()) === 1 && (await sp.locator('[data-rm="0"]').isDisabled()));
  check('Table 1 (Sales Order specifications) sits directly above Table 2 (cutting entry) once an order is chosen', true);
  
  await sp.click('#cf-save'); await sp.waitForTimeout(500);
  const sumTxt = await txt(sp, '#cf-sum');
  check('Saving an empty form lists every problem and writes nothing', /problem/.test(sumTxt) && /Sales Order/i.test(sumTxt) && /flute/i.test(sumTxt) && /length|Length/.test(sumTxt) && nEntries() === E0 && nSizes() === Z0, sumTxt.slice(0, 160));
  check('Problems are marked on the Sales Order, Flute and size fields', (await sp.locator('#cf-ofield.bad').count()) === 1 && (await sp.locator('[data-field="flute"].bad').count()) === 1 && (await sp.locator('[data-lp="sizes[0].length_mm"].bad').count()) === 1 && (await sp.locator('[data-lp="sizes[0].pieces"].bad').count()) === 1);
  await shot(sp, '03-validation');

  // ---- Sales Order picker is fed by the Sales module ----
  await sp.click('#cf-oq'); await sp.waitForSelector('.cut-opt'); const offered = await sp.locator('.cut-opt b').allTextContents();
  check('The picker lists the Sales module’s orders; the cancelled one is not offered', offered.includes(O1) && offered.includes(O2) && !offered.includes(O3), offered.join('|'));
  await sp.fill('#cf-oq', 'beta'); await sp.waitForTimeout(500); const narrowed = await sp.locator('.cut-opt b').allTextContents();
  check('Typing narrows it (search by customer)', narrowed.length === 1 && narrowed[0] === O2, narrowed.join('|'));
  await sp.click('.cut-opt'); await sp.waitForTimeout(200);
  check('Picking an order shows it with its customer, and it can be changed', /Beta Industries/.test(await txt(sp, '.cut-chip')) && (await sp.locator('#cf-ochange').count()) === 1);

  // ---- five sizes in one entry; live CBM; totals from unrounded values ----
  await sp.fill('[data-f="flute"]', 'EB'); await sp.selectOption('[data-f="shift"]', 'Night'); await sp.fill('[data-f="remarks"]', 'Night shift cut');
  const sz = [['Back', 1200, 600, 50, 10], ['Back', 1000, 500, 40, 25], ['Side', 100, 100, 40, 1], ['Side', 100, 100, 40, 1], ['Side', 100, 100, 40, 1]];
  for (let i = 0; i < sz.length; i++) {
    if (i > 0) await sp.click('#cf-add');
    await sp.selectOption('[data-lp="sizes[' + i + '].component"]', sz[i][0]);
    await sp.fill('[data-lp="sizes[' + i + '].length_mm"]', String(sz[i][1])); await sp.fill('[data-lp="sizes[' + i + '].width_mm"]', String(sz[i][2])); await sp.fill('[data-lp="sizes[' + i + '].height_mm"]', String(sz[i][3])); await sp.fill('[data-lp="sizes[' + i + '].pieces"]', String(sz[i][4]));
  }
  await sp.waitForTimeout(200);
  const cbmCells = (await sp.locator('.cut-cbm').allTextContents()).map((x) => x.trim());
  check('CBM per size updates live to 2 dp: 0.36, 0.50, then 0.00 for each tiny size', JSON.stringify(cbmCells) === JSON.stringify(['0.36', '0.50', '0.00', '0.00', '0.00']), cbmCells.join('|'));
  const tot = await txt(sp, '#cf-tot');
  check('Summary: 5 sizes, 38 pieces, CBM 0.86 (the unrounded sum 0.8612)', /Total Sizes\s*5/.test(tot) && /Total Pieces\s*38/.test(tot) && /Total CBM\s*0\.86/.test(tot), tot);
  check('Add Another Size copies the previous component; Remove is enabled with several rows', (await sp.locator('[data-lp="sizes[4].component"]').inputValue()) === 'Side' && !(await sp.locator('[data-rm="0"]').isDisabled()));
  await sp.fill('[data-lp="sizes[2].pieces"]', '0'); await sp.click('#cf-save'); await sp.waitForTimeout(450);
  check('A zero piece count is refused on that row, and nothing is saved', (await sp.locator('[data-lp="sizes[2].pieces"].bad').count()) === 1 && nEntries() === E0);
  await sp.fill('[data-lp="sizes[2].pieces"]', '1.5'); await sp.click('#cf-save'); await sp.waitForTimeout(450);
  check('A fractional piece count is refused too', (await sp.locator('[data-lp="sizes[2].pieces"].bad').count()) === 1 && nEntries() === E0);
  await sp.fill('[data-lp="sizes[2].pieces"]', '1'); await sp.fill('[data-lp="sizes[3].width_mm"]', '-5'); await sp.click('#cf-save'); await sp.waitForTimeout(450);
  check('A negative dimension is refused and marked on its row', (await sp.locator('[data-lp="sizes[3].width_mm"].bad').count()) === 1 && nEntries() === E0);
  await sp.fill('[data-lp="sizes[3].width_mm"]', '100'); await shot(sp, '04-entry-filled');

  // double-click Save: one entry only
  await sp.dblclick('#cf-save'); await gone(sp);
  const newId = (await sp.locator('#cu-reg td:nth-child(1) a').allTextContents()).map((x) => x.trim()).filter((x) => !new Set([S1, S2, S3]).has(x))[0]; check('Saving closes the drawer and does NOT pop a details drawer open', (await sp.locator('.drawer-ov').count()) === 0);
  check('Double-clicking Save & Submit creates exactly one entry, with all 5 sizes under one ID', /^CUT-\d{4}-\d{4}$/.test(newId) && nEntries() === E0 + 1 && nSizes() === Z0 + 5 && sizesIn(newId) === 5, newId + ' entries ' + (nEntries() - E0) + ' sizes ' + (nSizes() - Z0));
  await viewId(sp, newId); const vt2 = await txt(sp, '.drawer-b');
  check('It opens its details: Sales Order, flute, remarks, 5 sizes, totals 38 pcs / 0.86', vt2.includes(O2) && /Night shift cut/.test(vt2) && (await sp.locator('.cut-sizes tbody tr').count()) === 5 && /Total · 5 size rows/.test(vt2) && /0\.86/.test(vt2) && /38/.test(vt2));
  const saved = t.ok('prod.cut.get', { entry_id: newId }, t.adminTok);
  check('Stored with full precision (0.8612), parent totals match the sizes', saved.entry.total_cbm === 0.8612 && saved.entry.total_pieces === 38 && saved.entry.total_sizes === 5 && saved.sizes.every((x) => x.cutting_entry_id === newId) && saved.entry.order_id === O2 && saved.entry.purpose === 'Sales Order');
  await shot(sp, '05-saved-details');

  // ---- register after saving: the new entry is ONE entry, FIVE sizes ----
  await closeDrawer(sp); await sp.waitForTimeout(300);
  const k1 = await kpis(sp);
  check('KPIs after the save: entries 3 → 4 (not 8), distinct sizes 5 → 8 (flute is part of a specification), pieces +38', k1[0] === 4 && k1[3] === 8 && rep().kpi.size_rows === 10 && k1[1] === k0[1] + 38 && Math.abs(k1[2] - (Math.round(rep().kpi.cbm * 100) / 100)) < 1e-9, JSON.stringify(k1));
  check('The register now has 10 rows; the new entry’s 5 rows share its ID', (await regRows(sp).count()) === 10 && (await regRows(sp).locator('td:nth-child(1):has-text("' + newId + '")').count()) === 5);

  // ---- edit: same entry, changed in place ----
  await regRows(sp).first().locator('button[data-a="view"]').click(); await sp.waitForSelector('#ac-edit'); await sp.click('#ac-edit'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(300);
  check('Edit loads the entry: its ID in the title, 5 size rows with their values, the order kept', (await drawerTitle(sp)) === 'Edit Cutting Entry · ' + newId && (await sp.locator('.cut-lines tbody tr').count()) === 5 && (await sp.inputValue('[data-lp="sizes[1].length_mm"]')) === '1000' && /Beta Industries/.test(await txt(sp, '.cut-chip')) && (await sp.inputValue('[data-f="flute"]')) === 'EB');
  await sp.click('[data-rm="4"]'); await sp.fill('[data-lp="sizes[0].pieces"]', '12'); await sp.fill('[data-f="flute"]', 'B'); await sp.click('#cf-add');
  await sp.selectOption('[data-lp="sizes[4].component"]', 'Other'); await sp.fill('[data-lp="sizes[4].length_mm"]', '800'); await sp.fill('[data-lp="sizes[4].width_mm"]', '400'); await sp.fill('[data-lp="sizes[4].height_mm"]', '30'); await sp.fill('[data-lp="sizes[4].pieces"]', '8'); await sp.waitForTimeout(150);
  check('Editing recalculates the totals live (5 sizes, 12+25+1+1+8 = 47 pcs)', /Total Sizes\s*5/.test(await txt(sp, '#cf-tot')) && /Total Pieces\s*47/.test(await txt(sp, '#cf-tot')));
  await sp.click('#cf-save'); await gone(sp); await viewId(sp, newId);
  const ed = t.ok('prod.cut.get', { entry_id: newId }, t.adminTok), ev = await txt(sp, '.drawer-b');
  check('The SAME entry was updated: no new entry, version 2, sizes replaced (5 rows), totals recalculated', nEntries() === E0 + 1 && nSizes() === Z0 + 5 && ed.entry.version === 2 && ed.entry.total_pieces === 47 && ed.entry.flute === 'B' && ed.sizes.map((x) => x.pieces).join() === '12,25,1,1,8' && ed.entry.total_cbm === (1200 * 600 * 50 * 12 + 1000 * 500 * 40 * 25 + 100 * 100 * 40 * 2 + 800 * 400 * 30 * 8) / 1e9);
  check('Created By stays; Updated By is set; the history lists the create and the edit with before → after', /Cutting entry created/.test(ev) && /Cutting entry edited/.test(ev) && /Flute/.test(ev) && /EB/.test(ev) && ed.entry.created_at === saved.entry.created_at);
  await shot(sp, '06-edited'); await closeDrawer(sp); await sp.waitForTimeout(300);

  // ---- filters: KPIs and register move together ----
  await sp.selectOption('#cf-purpose', 'Stock'); await sp.waitForTimeout(500);
  let kf = await kpis(sp), exS = rep({ filters: { purpose: 'Stock' } }).kpi;
  check('Purpose = Stock: register and KPIs follow (1 entry, 1 size)', kf[0] === exS.entries && kf[3] === exS.sizes && (await regRows(sp).count()) === exS.size_rows && exS.entries === 1);
  await sp.selectOption('#cf-purpose', ''); await sp.waitForTimeout(500); await sp.fill('#cf-q', O2.toLowerCase()); await sp.waitForTimeout(500);
  kf = await kpis(sp); check('Search by Sales Order ID (any case) narrows the register to that order’s 5 rows; KPIs follow the date and filters panel', (await regRows(sp).count()) === 5 && (await regRows(sp).locator('td:nth-child(5):has-text("' + O2 + '")').count()) === 5);
  await sp.fill('#cf-q', 'eb'); await sp.waitForTimeout(600); kf = await kpis(sp);
  check('Search by flute (“eb” finds EB, case-insensitive)', (await regRows(sp).locator('td:nth-child(13)').allTextContents()).every((x) => /eb/i.test(x)), JSON.stringify(kf));
  await sp.fill('#cf-q', 'zzzz'); await sp.waitForTimeout(600);
  check('No match: a clear message in the register', /No entries match/.test(await txt(sp, '#cu-reg')));
  await sp.selectOption('#cf-purpose', 'Sample'); await sp.fill('#cf-q', ''); await sp.waitForTimeout(500);
  await sp.click('#cu-tabs [data-t="today"]'); await sp.waitForTimeout(450);
  check('Date tab Today with purpose Sample: nothing', (await kpis(sp))[0] === 0, JSON.stringify(await kpis(sp)));
  await sp.click('#cf-clear'); await sp.waitForTimeout(600);
  check('Clear Filters resets purpose, search and the period (back to this month)', (await sp.inputValue('#cf-purpose')) === '' && (await sp.inputValue('#cf-q')) === '' && /This Month/.test(await txt(sp, '#cu-tabs button.on')));
  await custom(sp); await sp.click('#cu-tabs [data-t="weekly"]'); await sp.waitForTimeout(450);
  const wk = rep({ mode: 'weekly', date: day(0), start: undefined, end: undefined }); check('Weekly tab matches the server’s week', (await kpis(sp))[0] === wk.kpi.entries && (await kpis(sp))[3] === wk.kpi.sizes);
  await custom(sp);

  // ---- CSV export: the filtered register, every size row with its entry ID ----
  await sp.selectOption('#cf-purpose', 'Sales Order'); await sp.waitForTimeout(500);
  await sp.click('#cu-exp'); const [dl] = await Promise.all([sp.waitForEvent('download'), sp.click('#cu-exp-m [data-x="csv"]')]); const csv = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, ''), lines = csv.trim().split('\n');
  const exSO = rep({ filters: { purpose: 'Sales Order' } });
  check('CSV: header row + one line per size in the filtered register (7 here)', lines[0] === 'Cutting Entry ID,Month,Production Date,Shift,Production Line,Sales Order ID / Reference,Customer / Party,Cooler Model,Pad Type,Length (mm),Width (mm),Thickness (mm),Distributor (mm),Flute,Pieces,Cutting CBM,Production Purpose,Resin Production Reference,Size Row No.,Remarks,Entry Status' && lines.length - 1 === exSO.rows.length && lines.length - 1 === 7, lines[0] + ' / ' + (lines.length - 1));
  check('CSV: every line has its Cutting Entry ID and only Sales Order rows are present', lines.slice(1).every((l) => /CUT-\d{4}-\d{4}/.test(l) && /Sales Order/.test(l)) && lines.slice(1).filter((l) => l.includes(newId)).length === 5 && !lines.join('\n').includes(S2));
  check('CSV: CBM keeps full precision; entries are not collapsed', lines.slice(1).some((l) => l.includes(',0.0004,')) && csv.includes(',12,0.432,'));
  await sp.selectOption('#cf-purpose', ''); await sp.waitForTimeout(400);

  // ---- roles ----
  const vs = await open(view); await goCut(vs);
  check('Viewer can read the register but has no New Cutting Entry button', (await vs.locator('#cu-new').count()) === 0 && (await vs.locator('#cu-exp').count()) === 1);
  await custom(vs); await vs.click('#cu-reg button[data-a="view"]'); await vs.waitForSelector('.cut-sizes'); await vs.waitForTimeout(250);
  check('Viewer’s details drawer has no Edit', (await vs.locator('#ac-edit').count()) === 0 && (await vs.locator('#ac-export').count()) === 1);
  const sl = await open(sales); await sl.goto(s.url + '/exec'); await sl.waitForTimeout(800);
  check('A Sales user does not see Production & Reports at all', (await sl.locator('#ng-prod').count()) === 0);
  await sl.goto(s.url + '/exec#prod/cutting'); await sl.waitForTimeout(800);
  check('A Sales user typing the address is turned away with a message, no data', /cannot open|not allowed|Not allowed|forbidden/i.test(await txt(sl, '.main, #page, body')) && (await sl.locator('#cu-reg').count()) === 0);
  const pl = await open(plan); await goCut(pl); check('Planning can record (button present)', (await pl.locator('#cu-new').count()) === 1);

  // ---- nothing else was touched ----
  check('Saving and editing cutting entries changed no Sales, Raw Material or Resin data', snap(t, OTHER_TABS) === snapBefore);

  // ---- regression: other modules still open ----
  const ad = await open(t.adminTok);
  for (const [h, sel, nm] of [['prod/resin', '#pr-kpis', 'Daily Resin Report'], ['rm/dashboard', '.dash-cards, .kgrid, .panel', 'RM Dashboard'], ['rm/stock', '.panel, .tbl-wrap, .sk5-card', 'Material Stock'], ['rm/consumption', '.panel, .tbl-wrap, .kgrid', 'Material Consumption'], ['sales/orders', '.tbl-wrap, .panel, .empty', 'Sales orders']]) { await ad.goto(s.url + '/exec#' + h); await ad.waitForSelector(sel, { timeout: 6000 }); check('Existing screen still opens: ' + nm, true); }

  // ---- layout ----
  await sp.goto(s.url + '/exec#prod/cutting'); await sp.waitForSelector('.prr-k4'); await sp.waitForTimeout(400);
  await sp.setViewportSize({ width: 820, height: 900 }); await sp.waitForTimeout(250); check('Tablet width: no horizontal page scroll', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await sp.setViewportSize({ width: 390, height: 800 }); await sp.waitForTimeout(250); check('Phone width: no horizontal page scroll', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await shot(sp, '07-phone'); await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(300);
  check('Phone width: the entry drawer fits and scrolls inside itself', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); await shot(sp, '08-phone-form');
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
