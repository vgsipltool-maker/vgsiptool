/* Final verification of the redesigned New Cutting Entry form (real backend files, in-memory Google mock).
   node tests/cutting-entry-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-cutting-entry'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const OTHER_TABS = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History', 'RM_Master', 'Supplier_Master', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger', 'RM_Consumption', 'RM_Consumption_Lines', 'Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations'];

(async () => {
  const s = await start(8140), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);

  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' });
  const pad = (l, w, q) => ({ pad_type: 'Back', length_mm: l, width_mm: w, thickness_mm: 75, distributor_mm: 40, quantity: q, rate_per_cbm: 12000 });
  const O1 = t.ok('orders.create', { order: orderPayload(c1.customer_id, { models: [{ model_name: '1', resin_type: 'Dura', color: 'Green', pads: [pad(1727, 838, 95)] }, { model_name: '2', resin_type: 'Dura', color: 'Green', pads: [pad(1346, 838, 95)] }, { model_name: '3', resin_type: 'Dura', color: 'Green', pads: [pad(1346, 483, 260)] }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const SALES_TABS = ['Customers', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads'];
  const salesBefore = snap(t, SALES_TABS);
  const fgPcs = () => t.ok('fg.register', {}, t.adminTok).kpi.total_pcs;
  const cuts = () => t.sheet('Cutting_Entries').grid.slice(1);
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const flat = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/[\s,]+/g, '');
  const sp = await open(stores);
  await sp.goto(s.url + '/exec#prod/cutting'); await sp.waitForSelector('#cu-new'); await sp.waitForTimeout(300); await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(250);

  // 1 + 2. choose a Sales Order: customer and every pad specification load
  await sp.click('#cf-oq'); await sp.waitForSelector('.cut-opt'); await sp.locator('.cut-opt', { hasText: O1 }).click(); await sp.waitForSelector('.cut-topt tbody tr'); await sp.waitForTimeout(250);
  check('1 Selecting the Sales Order shows it with its customer; the customer is not a separate input', /Customer: Alpha Coolers/.test(await sp.locator('#cf-obox').innerText()) && (await sp.locator('#cf-cust').count()) === 0);
  const specRows = (await sp.locator('.cut-topt tbody tr').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('2 All three pad specifications load: model, type, L×W×T, Ordered, Cut so far, Pending, Add', specRows.length === 3 && /^1 Back 1,727 × 838 × 75 95 0 95 Add$/.test(specRows[0]) && /^2 Back 1,346 × 838 × 75 95 0 95 Add$/.test(specRows[1]) && /^3 Back 1,346 × 483 × 75 260 0 260 Add$/.test(specRows[2]), specRows.join(' | '));
  const yS = await sp.locator('.cut-specs').boundingBox(), yT = await sp.locator('.cut-lines').boundingBox();
  check('Table 1 is directly above Table 2, same width', yS.y < yT.y && yT.y - (yS.y + yS.height) < 40 && Math.abs(yS.width - yT.width) < 6);
  // 3. Add copies the spec into the entry table; the order is not touched
  await sp.locator('[data-sp="0"]').click(); await sp.waitForTimeout(150);
  const r1 = async (i) => sp.evaluate((n) => Array.from(document.querySelectorAll('.cut-lines tbody tr')[n].querySelectorAll('input,select')).map((e) => e.value), i);
  check('3 Add copies model, pad type, L, W, T, distributor and the pending pieces into the first row (replacing the empty one)', JSON.stringify(await r1(0)) === JSON.stringify(['1', 'Back', '1727', '838', '75', '40', '95']) && (await sp.locator('.cut-lines tbody tr').count()) === 1);
  check('7 CBM = L × W × T × Pieces ÷ 1,000,000,000 with the distributor NOT added again: 10.31', (await flat(sp, '#cf-c0')) === '10.31' && /TotalCBM10\.31/.test(await flat(sp, '#cf-tot')));
  // 4. edit
  await sp.locator('.cut-lines tbody tr').nth(0).locator('[data-k="pieces"]').fill('50'); await sp.locator('.cut-lines tbody tr').nth(0).locator('[data-k="distributor_mm"]').fill('999'); await sp.waitForTimeout(80);
  check('4 Editing pieces updates CBM instantly (5.43); the distributor does not change it', (await flat(sp, '#cf-c0')) === '5.43' && /TotalPieces50/.test(await flat(sp, '#cf-tot')));
  await sp.locator('.cut-lines tbody tr').nth(0).locator('[data-k="length_mm"]').fill('1700'); await sp.waitForTimeout(80);
  check('4 Editing a dimension updates CBM (1700×838×75×50 → 5.34)', (await flat(sp, '#cf-c0')) === '5.34');
  check('3 The Sales Order is not modified by editing the cutting row', snap(t, SALES_TABS) === salesBefore);
  // 5. multiple sizes, same size twice, other type
  await sp.locator('[data-sp="1"]').click(); await sp.locator('[data-sp="1"]').click(); await sp.waitForTimeout(150);
  check('5 Add can be used again and the same size may be entered twice (3 rows)', (await sp.locator('.cut-lines tbody tr').count()) === 3 && JSON.stringify(await r1(1)) === JSON.stringify(await r1(2)));
  await sp.click('#cf-add'); await sp.waitForTimeout(100); await sp.locator('.cut-lines tbody tr').nth(3).locator('[data-k="model_name"]').fill('7'); await sp.locator('.cut-lines tbody tr').nth(3).locator('select').selectOption('Other');
  for (const [k, v] of [['length_mm', '300'], ['width_mm', '300'], ['height_mm', '30'], ['pieces', '10']]) await sp.locator('.cut-lines tbody tr').nth(3).locator('[data-k="' + k + '"]').fill(v);
  await sp.waitForTimeout(100);
  check('5 + Add Size adds a row for another model / pad type (Back, Side, Other allowed)', (await sp.locator('.cut-lines tbody tr').count()) === 4 && (await sp.locator('.cut-lines tbody tr').nth(3).locator('select option').allTextContents()).join('|') === 'Back|Side|Other');
  const exp = (1700 * 838 * 75 * 50 + 2 * 1346 * 838 * 75 * 95 + 300 * 300 * 30 * 10) / 1e9;
  check('7 Totals: 4 sizes, 50+95+95+10 = 250 pieces, Total CBM is the sum of the rows', /TotalSizes4/.test(await flat(sp, '#cf-tot')) && /TotalPieces250/.test(await flat(sp, '#cf-tot')) && (await flat(sp, '#cf-tot')).includes('TotalCBM' + exp.toFixed(2)), await flat(sp, '#cf-tot'));
  // 6. remove
  await sp.locator('[data-rm="3"]').click(); await sp.waitForTimeout(100);
  check('6 Remove deletes the row; totals update at once (3 sizes, 240 pieces)', (await sp.locator('.cut-lines tbody tr').count()) === 3 && /TotalSizes3/.test(await flat(sp, '#cf-tot')) && /TotalPieces240/.test(await flat(sp, '#cf-tot')));
  await sp.locator('[data-rm="2"]').click(); await sp.waitForTimeout(100); check('6 …and again (2 sizes)', /TotalSizes2/.test(await flat(sp, '#cf-tot')));
  await shot(sp, '01-form');
  // validation: shift and flute
  await sp.click('#cf-save'); await sp.waitForTimeout(450);
  check('Submit with Shift and Flute empty is refused and marks both; nothing is saved', (await sp.locator('[data-field="shift"].bad').count()) === 1 && (await sp.locator('[data-field="flute"].bad').count()) === 1 && cuts().length === 0);
  // 8. save draft
  const fg0 = fgPcs(); await sp.selectOption('[data-f="shift"]', 'Day'); await sp.fill('[data-f="flute"]', 'B'); await sp.fill('[data-f="remarks"]', 'first run');
  await sp.click('#cf-draft'); const tt = sp.locator('.toast', { hasText: /CUT-|Draft saved/ }).last(); await tt.waitFor({ timeout: 6000 }); const idD = (/[A-Z]{2,4}-[\dA-Z-]+/.exec(await tt.textContent().then((x) => x.replace('Draft saved: ', ''))) || [''])[0];
  const hd = cuts()[0];
  check('8 Save Draft stores the entry as a Draft with a system-generated ID, the Sales Order and the user', cuts().length === 1 && hd[0] === idD && hd[hd.length - 3 + 0] !== undefined && /Draft/.test(JSON.stringify(hd)) && hd.includes(O1) && hd.includes('Day') && hd.includes('B'), JSON.stringify(hd).slice(0, 200));
  check('8 A draft adds no Finished Goods stock and does not count in "Cut so far"', fgPcs() === fg0 && t.ok('prod.cut.orders', { order_id: O1, q: O1, specs: true }, stores).orders[0].specs.every((x) => x.cut === 0));
  const g = t.ok('prod.cut.get', { entry_id: idD }, stores);
  check('8 Stored rows: 2 sizes, CBM recalculated by the server (not trusted from the screen), the distributor is saved but not added', g.sizes.length === 2 && Math.abs(g.entry.total_cbm - (1700 * 838 * 75 * 50 + 1346 * 838 * 75 * 95) / 1e9) < 1e-6 && g.sizes[0].distributor_mm === 999 && g.sizes[0].model_name === '1');
  // 9. reopen the draft, edit, submit
  await sp.goto(s.url + '/exec#prod/cutting'); await sp.waitForSelector('#cu-reg'); await sp.click('#cu-tabs [data-t="custom"]'); await sp.fill('#cu-s', day(-3)); await sp.fill('#cu-e', day(0)); await sp.waitForTimeout(450);
  await sp.locator('#cu-reg tr', { hasText: idD }).first().locator('[data-a="edit"]').click(); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(300);
  check('Edit reopens the draft with order, specs, both rows and remarks restored', (await sp.locator('.cut-lines tbody tr').count()) === 2 && (await sp.locator('.cut-topt tbody tr').count()) === 3 && (await sp.inputValue('[data-f="remarks"]')) === 'first run' && /Alpha Coolers/.test(await sp.locator('#cf-obox').innerText()));
  await sp.locator('.cut-lines tbody tr').nth(0).locator('[data-k="length_mm"]').fill('1727'); await sp.locator('.cut-lines tbody tr').nth(0).locator('[data-k="pieces"]').fill('95'); await sp.locator('.cut-lines tbody tr').nth(1).locator('[data-k="pieces"]').fill('90');
  await sp.click('#cf-save'); await sp.waitForTimeout(1500);
  const h2 = t.ok('prod.cut.get', { entry_id: idD }, stores);
  check('9 Submit Entry changes the same entry to Submitted (no second entry), with the corrected figures', cuts().length === 1 && h2.entry.status === 'Submitted' && h2.entry.total_pieces === 185 && Math.abs(h2.entry.total_cbm - (1727 * 838 * 75 * 95 + 1346 * 838 * 75 * 90) / 1e9) < 1e-6);
  // 10. Finished Goods inward once; Cut so far and Pending
  check('10 Finished Goods stock rises by exactly the submitted pieces (185), once', fgPcs() === fg0 + 185, fg0 + ' → ' + fgPcs());
  const sp2 = t.ok('prod.cut.orders', { order_id: O1, q: O1, specs: true }, stores).orders[0].specs;
  check('10 Cut so far / Pending reflect the submitted entry: 95/0, 90/5, 0/260', sp2[0].cut === 95 && sp2[0].pending === 0 && sp2[1].cut === 90 && sp2[1].pending === 5 && sp2[2].cut === 0 && sp2[2].pending === 260, JSON.stringify(sp2.map((x) => [x.cut, x.pending])));
  // editing the submitted entry must not double count
  const idEdit = idD; t.ok('prod.cut.save', { request_id: t.rid(), entry_id: idEdit, expected_version: h2.entry.version, submit: true, header: { cutting_date: h2.entry.cutting_date, purpose: 'Sales Order', order_id: O1, flute: 'B', shift: 'Day', remarks: 'again' }, sizes: h2.sizes.map((z) => ({ cutting_size_id: z.cutting_size_id, model_name: z.model_name, component: z.component, length_mm: z.length_mm, width_mm: z.width_mm, height_mm: z.height_mm, distributor_mm: z.distributor_mm, pieces: z.pieces })) }, stores);
  const sp3 = t.ok('prod.cut.orders', { order_id: O1, q: O1, specs: true }, stores).orders[0].specs;
  check('10 Re-saving the submitted entry does not add stock or double count (still +185, cut so far unchanged)', fgPcs() === fg0 + 185 && sp3[0].cut === 95 && sp3[1].cut === 90);
  let dup = null; try { dup = t.ok('prod.cut.save', { request_id: 'same-request-id', header: { cutting_date: day(-1), purpose: 'Sales Order', order_id: O1, flute: 'B', shift: 'Day' }, sizes: [{ component: 'Back', length_mm: 100, width_mm: 100, height_mm: 10, pieces: 1 }], submit: true }, stores); t.ok('prod.cut.save', { request_id: 'same-request-id', header: { cutting_date: day(-1), purpose: 'Sales Order', order_id: O1, flute: 'B', shift: 'Day' }, sizes: [{ component: 'Back', length_mm: 100, width_mm: 100, height_mm: 10, pieces: 1 }], submit: true }, stores); } catch (e) { dup = e; }
  check('Duplicate prevention: the same request sent twice creates one entry and adds the pieces once', cuts().length === 2 && fgPcs() === fg0 + 186, cuts().length + ' / ' + fgPcs());
  // 11. audit
  const hist = t.ok('prod.cut.get', { entry_id: idD }, stores).history || [];
  check('11 Every change is in the audit trail with user and time: create, field edits (old → new), submit', hist.some((h) => /CUT_CREATE/.test(h.action)) && hist.some((h) => /CUT_/.test(h.action) && h.previous_value !== undefined) && hist.every((h) => h.user_name && h.timestamp) && hist.length >= 3, JSON.stringify(hist.map((h) => [h.action, h.field, h.previous_value, h.new_value])).slice(0, 500));
  check('Production Details has no Cutting Line anywhere in the saved or shown form', !/Cutting Line/.test(await sp.locator('body').innerText()));
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
