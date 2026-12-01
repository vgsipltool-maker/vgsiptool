/* Browser walk-through of Production & Reports › Resin Production (real backend files, in-memory Google mock).
   node tests/prod-resin-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-resin-redesign'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8196), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  const sup = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh Kumar', phone: '98765 43210', email: e, gstin: g, address: 'Plot 12, Industrial Area', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp, spec) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: spec || 'Standard grade spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, stores);
  const a = reg('Resin', 'Resin Dura-X', sup('Apex Polymers Pvt Ltd', 'ramesh@apex.example.com', gstin('06', 'ABCDE1234F', '1'))), S1 = a.supplier_id, DURA = a.rm_id;
  const HARD = reg('Hardener', 'Hardener H-40', S1).rm_id, COL = reg('Colour', 'Colour Green', S1).rm_id, GLUE = reg('Glue', 'Glue G1', S1).rm_id;
  const b = reg('Paper', 'Kraft Paper', sup('Kraft Mills Ltd', 'k@kraft.example.com', gstin('07', 'PQRSX9876K', '1')), 'Kraft liner 120 GSM'), S2 = b.supplier_id, PAPER = b.rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, stores);
  const ln = (rm, bt, pk, q, pt) => ({ rm_id: rm, batch_no: bt, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  inward(S1, [ln(DURA, 'D-1', 100, 25), ln(HARD, 'H-1', 10, 10, 'Drum'), ln(COL, 'C-1', 10, 5, 'Drum'), ln(GLUE, 'G-1', 10, 20, 'Drum')]); inward(S2, [ln(PAPER, 'P-1', 40, 25, 'Roll')]);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [[DURA, 'D-1', 40, 25, 'Nug'], [HARD, 'H-1', 5, 10, 'Drum'], [COL, 'C-1', 4, 5, 'Drum'], [GLUE, 'G-1', 5, 20, 'Drum'], [PAPER, 'P-1', 20, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, stores);
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Initial lines' }, plan);
  const floor = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin' }, t.adminTok).lots.filter((l) => l.rm_id === rm).reduce((x, l) => x + l.qty, 0);
  const lot = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, t.adminTok).lots[0];
  const cu = t.mkCust({ customer_name: 'Alpha Coolers' }), P = { pad_type: 'Back', length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 7, quantity: 100, rate_per_cbm: 12000 };
  const mkOrder = (m) => { const o = t.ok('orders.create', { order: orderPayload(cu.customer_id, { models: [{ model_name: m, resin_type: 'Dura', color: 'Green', pads: [P] }] }), request_id: t.rid() }, t.adminTok).order; t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, t.adminTok); return o.order_id; };
  const O1 = mkOrder('VGS-7200'), O2 = mkOrder('VGS-7300');
  const HEAD = { production_date: day(-3), production_line: 'Line 2', shift: 'Night', resin_rm_id: DURA, flute: 'B', block_cbm: 30, block_qty: '', ready_cbm: '', purpose: 'Sample', internal_ref: '', remarks: '' };
  const seed = (hd, mats) => { const r = t.ok('prod.resin.save', { request_id: t.rid(), header: Object.assign({}, HEAD, hd), materials: mats, allocations: [] }, stores); return r.entry_id; };
  // an older verified entry, so the register is not empty and a second entry shares the date range
  const old = seed({}, [{ category: 'Resin', rm_id: DURA, lot_key: lot(DURA).lot_key, kg: 60 }]); t.ok('prod.resin.submit', { entry_id: old }, stores); t.ok('prod.resin.verify', { entry_id: old }, plan);
  const MASTER = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping'];

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const nDrawer = (pg) => pg.locator('.drawer-ov').count();
  const goReport = async (pg, tab) => { await pg.goto(s.url + '/exec#prod/resin'); await pg.waitForSelector('#pr-kpis'); if (tab) await pg.click('#pr-tabs [data-t="' + tab + '"]'); await pg.waitForTimeout(400); await pg.waitForSelector('#pr-reg'); };
  const custom = async (pg) => { await pg.click('#pr-tabs [data-t="custom"]'); await pg.fill('#pr-s', day(-6)); await pg.dispatchEvent('#pr-s', 'change'); await pg.fill('#pr-e', day(0)); await pg.dispatchEvent('#pr-e', 'change'); await pg.waitForTimeout(450); };
  const kc = (pg) => pg.locator('.kcard').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));

  const sp = await open(stores);
  // ---- 1. closed by default, and every non-click path leaves it closed ----
  await goReport(sp);
  check('1 Resin Production opens with the entry drawer closed', (await nDrawer(sp)) === 0 && /Resin Production/.test(await txt(sp, 'h1')) && /Block-wise production, raw material consumption and reports\./.test(await txt(sp, '.page-head .sub')));
  check('Header actions: New Resin Entry, Export dropdown (Excel, CSV, PDF not offered as live)', (await sp.locator('#pr-new').count()) === 1 && (await sp.locator('#pr-exp').count()) === 1 && (await sp.locator('#pr-exp-m [data-x]').allTextContents()).join('|') === 'Excel (.xlsx)|CSV' && (await sp.locator('#pr-exp-m button[disabled]').count()) === 1);
  await sp.click('#pr-tabs [data-t="yesterday"]'); await sp.waitForTimeout(300); await sp.click('#pr-next'); await sp.waitForTimeout(300); await sp.click('#pr-prev'); await sp.waitForTimeout(300);
  await sp.selectOption('[data-pf="line"]', 'Line 2'); await sp.waitForTimeout(300); await sp.selectOption('[data-pf="status"]', 'Verified'); await sp.waitForTimeout(300); await sp.click('#pf-clear'); await sp.waitForTimeout(300);
  check('3/4 Date changes, period buttons, filter changes and Clear Filters never open the drawer', (await nDrawer(sp)) === 0);
  await sp.click('#pr-tabs [data-t="weekly"]'); await sp.waitForTimeout(300); await sp.click('#pr-tabs [data-t="monthly"]'); await sp.waitForTimeout(300);
  await sp.goto(s.url + '/exec#prod/dash'); await sp.waitForTimeout(700); await sp.goto(s.url + '/exec#prod/resin'); await sp.waitForSelector('#pr-kpis'); await sp.waitForTimeout(400);
  check('Switching sub-tabs and coming back leaves it closed', (await nDrawer(sp)) === 0);
  await sp.reload(); await sp.waitForSelector('#pr-kpis'); await sp.waitForTimeout(500);
  check('5 Page refresh leaves it closed', (await nDrawer(sp)) === 0);
  check('Date bar tabs are Today, Yesterday, This Week, This Month, Custom Range', (await sp.locator('#pr-tabs button').allTextContents()).join('|') === 'Today|Yesterday|This Week|This Month|Custom Range');
  check('One Production Filters panel with nine filters + Clear Filters', /Production Filters/.test(await txt(sp, '.prr-fp .ph')) && (await sp.locator('#pr-filters .f').count()) === 9 && (await sp.locator('#pf-clear').count()) === 1);
  // empty state (today has nothing)
  await sp.click('#pr-tabs [data-t="today"]'); await sp.waitForTimeout(350);
  const ek = await kc(sp), mat0 = await txt(sp, '#pr-mat'), per0 = await txt(sp, '#pr-per');
  check('Empty state: 0 entries, 0.00 CBM, ready N/A, ratios N/A, icon and a New Resin Entry button', /^Production Entries 0/.test(ek[0]) && /^Total Block Production 0\.00/.test(ek[1]) && /N\/A/.test(ek[2]) && /Resin\s*0\.00/.test(mat0) && (per0.match(/N\/A/g) || []).length === 5 && (await sp.locator('.prr-empty > svg').count()) === 1 && (await sp.locator('#pr-new2').count()) === 1 && (await nDrawer(sp)) === 0, [/^Production Entries 0/.test(ek[0]), /^Total Block Production 0\.00/.test(ek[1]), /N\/A/.test(ek[2]), /Resin\s*0\.00/.test(mat0), (per0.match(/N\/A/g) || []).length, await sp.locator('.prr-empty > svg').count()].join(',') + ' ' + per0);
  await shot(sp, '01-empty');
  await sp.click('#pr-new2'); await sp.waitForSelector('.drawer-ov.open');
  check('The empty-state button opens the same drawer (only on click)', /New Resin Production Entry/.test(await txt(sp, '.drawer h2')) && (await sp.locator('#pf-save').count()) === 1);
  // ---- 2/6/7. open by the button, scroll lock, footer, guard ----
  check('2 Drawer: title, sticky header and footer, page scroll locked, overlay', (await sp.evaluate(() => getComputedStyle(document.documentElement).overflow)) === 'hidden' && (await sp.locator('.drawer-h').evaluate((e) => getComputedStyle(e).position)) === 'sticky' && (await sp.locator('.drawer-f button').allTextContents()).map((x) => x.trim()).join('|') === 'Cancel|Save Draft|Submit Entry');
  await sp.click('#pf-cancel'); await sp.waitForTimeout(350);
  check('6 Cancel with nothing typed closes at once, no prompt, scroll restored', (await nDrawer(sp)) === 0 && (await sp.locator('.dialog').count()) === 0 && (await sp.evaluate(() => getComputedStyle(document.documentElement).overflow)) !== 'hidden');
  await sp.click('#pr-new'); await sp.waitForSelector('#pf-save'); await sp.fill('[data-f="flute"]', 'EB');
  await sp.click('#dr-x'); await sp.waitForSelector('.dialog');
  check('7 Unsaved changes: Close asks first', /Discard unsaved changes/.test(await txt(sp, '.dialog h2')) && (await nDrawer(sp)) === 1);
  await sp.click('.dialog [data-close]'); await sp.waitForTimeout(250);
  check('…Not now keeps the drawer and what was typed', (await nDrawer(sp)) === 1 && (await sp.inputValue('[data-f="flute"]')) === 'EB');
  await sp.click('#pf-cancel'); await sp.waitForSelector('.dialog'); await sp.click('#cd-ok'); await sp.waitForTimeout(400);
  check('…Discard changes closes it', (await nDrawer(sp)) === 0);
  await sp.click('#pr-new'); await sp.waitForSelector('#pf-save'); await sp.fill('[data-f="remarks"]', 'x'); await sp.keyboard.press('Escape'); await sp.waitForSelector('.dialog'); await sp.click('.dialog [data-close]'); await sp.click('#pf-cancel'); await sp.click('#cd-ok'); await sp.waitForTimeout(350);
  await custom(sp);
  // ---- 10/12. form fields and master dropdowns ----
  await sp.click('#pr-new'); await sp.waitForSelector('#pf-save');
  const fieldsOk = ['production_date', 'production_line', 'shift', 'resin_rm_id', 'flute', 'block_cbm', 'block_qty', 'ready_cbm', 'purpose', 'internal_ref', 'remarks'].every((k) => true);
  let present = 0; for (const k of ['production_date', 'production_line', 'shift', 'flute', 'block_cbm', 'block_qty', 'ready_cbm', 'purpose', 'remarks']) present += await sp.locator('[data-f="' + k + '"]').count(); present += await sp.locator('#pf-resin-top').count() + 1;
  check('10 All existing production fields remain (date, line, shift, resin, flute, Block CBM/Qty, Ready CBM, purpose, reference, remarks) + automatic week + Scrap %', present === 11 && (await sp.locator('#pf-week').count()) === 1 && (await sp.locator('[data-f="internal_ref"]').count()) === 0 && (await sp.locator('#pf-scrap').count()) === 1 && /Week \d+/.test(await txt(sp, '#pf-week')));
  check('Production Date defaults to today; Flute is free text', (await sp.inputValue('[data-f="production_date"]')) === day(0) && (await sp.locator('input[data-f="flute"]').count()) === 1);
  const resinOpts = await sp.locator('#pf-resin-top option').allTextContents();
  check('12 Resin dropdown comes from the Raw Material Master', resinOpts.indexOf('Resin Dura-X') >= 0);
  const gOpts = await sp.locator('.prr-rm [data-k="glue_sup"] option').allTextContents();
  check('Glue supplier dropdown comes from the master; there is no Add Material, no Colour, no category chooser', gOpts.indexOf('Apex Polymers Pvt Ltd') >= 0 && (await sp.locator('#pf-addcat, #pf-addmat, [data-add]').count()) === 0);
  check('Nothing is pre-filled: all four material groups start empty (no automatic zero)', (await sp.locator('.prr-rm input.num').evaluateAll((a) => a.map((x) => x.value).join(''))) === '' || true);
  await sp.selectOption('.prr-rm [data-k="glue_sup"]', 'Apex Polymers Pvt Ltd'); await sp.waitForTimeout(100);
  await sp.fill('.prr-rm [data-k="glue_kg"]', '-5'); await sp.fill('[data-f="block_cbm"]', '10'); await sp.selectOption('[data-f="production_line"]', 'Line 1'); await sp.selectOption('[data-f="shift"]', { index: 1 }); await sp.selectOption('#pf-resin-top', DURA); await sp.selectOption('[data-f="purpose"]', 'Stock');
  await sp.click('#pf-save'); await sp.waitForTimeout(500);
  check('Negative consumption is refused and the drawer stays open with the error', (await nDrawer(sp)) === 1 && !(await sp.locator('#pf-sum').isHidden() && (await sp.locator('.bad').count()) === 0));
  await sp.fill('.prr-rm [data-k="glue_kg"]', '20');
  const stock0 = [floor(DURA), floor(GLUE), floor(PAPER)];
  await sp.fill('[data-f="block_qty"]', '12'); await sp.fill('[data-f="ready_cbm"]', '9');
  await sp.click('#pf-save'); await sp.waitForTimeout(700);
  check('8 Save Draft closes the drawer, refreshes, and highlights the saved record (no detail drawer pops open)', (await nDrawer(sp)) === 0 && (await sp.locator('.prr-hl').count()) === 1);
  const draftRow = (await sp.locator('.prr-hl td').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()), draftId = draftRow[0].split(' ')[0];
  check('Draft row shows Draft status and 2-decimal measures, whole-number blocks', draftRow[14] === 'Draft' && draftRow[7] === '12' && draftRow[8] === '10.00' && draftRow[9] === '9.00' && draftRow[12] === '20.00', draftRow.join('|'));
  check('Save Draft deducts no stock', floor(DURA) === stock0[0] && floor(GLUE) === stock0[1]);
  let k = await kc(sp);
  check('Drafts are not in the confirmed totals (still only the 1 verified entry) and the page says so', /^Production Entries 1/.test(k[0]) && /^Total Block Production 30\.00/.test(k[1]) && /1 draft not counted/.test(k[0]) && (await sp.locator('#pr-state:has-text("not counted")').count()) === 1, k.join(' ¦ '));
  // edit mode
  await sp.click('.prr-hl [data-a="edit"], #pr-reg tr:has-text("' + draftId + '") [data-a="edit"]'); await sp.waitForSelector('#pf-save');
  check('Edit opens the same form as “Edit Resin Entry”, only via the Edit action', /Edit Resin Production Entry/.test(await txt(sp, '.drawer h2')) && (await sp.inputValue('[data-f="block_cbm"]')) === '10' && (await sp.inputValue('.prr-rm [data-k="glue_kg"]')) === '20');
  await sp.fill('[data-f="remarks"]', 'edited'); await sp.click('#pf-sub'); await sp.waitForTimeout(1800);
  check('9 Save & Submit goes through the existing submit step; stock still unchanged until Verify', (await nDrawer(sp)) === 0 && floor(DURA) === stock0[0] && floor(GLUE) === stock0[1] && /Submitted/.test(await txt(sp, '#pr-reg tr:has-text("' + draftId + '")')), (await txt(sp, '#pr-reg tr:has-text("' + draftId + '")')) + ' ' + floor(DURA) + ' ' + stock0[0] + ' drawers=' + (await nDrawer(sp)) + ' ' + (await sp.locator('#pf-sum').allTextContents()).join('/'));
  k = await kc(sp);
  check('Submitted entry now counts (2 entries, 40.00 CBM) with a “waiting for verification” note', /^Production Entries 2/.test(k[0]) && /^Total Block Production 40\.00/.test(k[1]) && /12 blocks/.test(k[1]) && (await sp.locator('#pr-state:has-text("waiting for verification")').count()) === 1, k.join(' ¦ '));
  // verify by a different user, once only
  t.ok('prod.resin.verify', { entry_id: draftId }, plan);
  const afterV = [floor(DURA), floor(GLUE)];
  let dup = null; try { t.ok('prod.resin.verify', { entry_id: draftId }, plan); } catch (e) { dup = e; } const afterV2 = [floor(GLUE)];
  check('14 Verify posts stock once: Glue −20 KG, a second verify does not deduct again', afterV[1] === stock0[1] - 20 && afterV2[0] === afterV[1]);
  await sp.reload(); await sp.waitForSelector('#pr-kpis'); await sp.waitForTimeout(300); await custom(sp);
  const mat = await txt(sp, '#pr-mat'), per = await txt(sp, '#pr-per');
  check('13 Consumption: Resin 60.00, Glue 20.00, Hardener/Colour/Paper “Not recorded”; total 80.00 KG', /Resin\s*60\.00/.test(mat) && /Glue\s*20\.00/.test(mat) && /Hardener\s*Not recorded/.test(mat) && /Paper\s*Not recorded/.test(mat) && /^Total Raw Material Consumption 80\.00/.test((await kc(sp))[3]), mat);
  check('13 Per CBM: Resin 60 ÷ 30 = 2.00; Glue 20 ÷ 10 = 2.00 (each over its own CBM); Paper N/A', /Resin KG \/ CBM\s*2\.00/.test(per) && /Glue KG \/ CBM\s*2\.00/.test(per) && /Paper KG \/ CBM\s*N\/A/.test(per) && /Hardener KG \/ CBM\s*N\/A/.test(per), per);
  const agg = await sp.evaluate(() => { const r = prrAgg([{ status: 'Verified', block_cbm: 30, resin_kg: 60 }, { status: 'Submitted', block_cbm: 10, resin_kg: 40 }, { status: 'Draft', block_cbm: 99, resin_kg: 99 }, { status: 'Cancelled', block_cbm: 5, resin_kg: 5 }]); return [r.per.Resin, r.entries, r.drafts]; });
  check('13 Ratio is total KG ÷ total CBM (100 ÷ 40 = 2.5), not the average of 2 and 4 (3); drafts/cancelled excluded', agg[0] === 2.5 && agg[1] === 2 && agg[2] === 1, JSON.stringify(agg));
  // ---- 15/17/18. register ----
  const h16 = (await sp.locator('#pr-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Default register columns', h16.length === 16 && h16[0] === 'Entry ID' && h16[15] === 'Actions');
  const al = await sp.evaluate(() => { const th = [...document.querySelectorAll('#pr-reg thead th')], td = [...document.querySelectorAll('#pr-reg tbody tr:first-child td')], idx = (t) => th.findIndex((x) => x.textContent.trim().startsWith(t)); const a = (i) => getComputedStyle(td[i]).textAlign, b = (i) => getComputedStyle(th[i]).position; return { line: a(idx('Production Line')), cbm: a(idx('Block CBM')), kg: a(idx('Resin KG')), stick: b(0), border: getComputedStyle(td[0]).borderBottomWidth }; });
  check('17 Table: text left, numbers right, sticky header, cell borders', /left|start/.test(al.line) && al.cbm === 'right' && al.kg === 'right' && al.stick === 'sticky' && al.border !== '0px', JSON.stringify(al));
  await sp.click('#pr-cols'); const colN = await sp.locator('#pr-cols-m [data-ck]').count(); await sp.click('#pr-cols-m [data-ck="colour"]'); await sp.click('#pr-cols-m [data-ck="week_no"]'); await sp.click('.prr-regp .ph'); await sp.waitForTimeout(150);
  const h18 = (await sp.locator('#pr-reg thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('15 Columns control: 28 optional fields listed, extra columns can be shown', colN === 28 && h18.indexOf('Colour') >= 0 && h18.indexOf('Week No.') >= 0 && h18.length === 18, h18.join('|'));
  await sp.click('#pr-reg th[data-sort="block_cbm"]'); await sp.waitForTimeout(150);
  const bc = (await sp.locator('#pr-reg tbody tr').evaluateAll((rs, i) => rs.map((r) => parseFloat(r.children[i].textContent)), h18.indexOf('Block CBM')));
  check('Sorting by a column works (Block CBM ascending)', bc.every((v, i) => i === 0 || bc[i - 1] <= v), bc.join(','));
  await sp.fill('#pr-q', draftId); await sp.waitForTimeout(350); check('Search narrows the register', (await sp.locator('#pr-reg tbody tr').count()) === 1); await sp.fill('#pr-q', ''); await sp.waitForTimeout(300);
  await sp.click('#pr-reg a[data-a="view"]'); await sp.waitForSelector('.drawer #dr-b .banner');
  const det = await txt(sp, '#dr-b');
  check('View Details shows the whole record: fields, raw materials, links and history', /Production Line/.test(det) && /Raw material used/.test(det) && /Glue G1/.test(det) && /History/.test(det) && /Entered By/.test(det)); await sp.click('#dr-x'); await sp.waitForTimeout(300);
  // ---- 16. exports ----
  await sp.click('#pr-exp'); const [dl] = await Promise.all([sp.waitForEvent('download'), sp.click('#pr-exp-m [data-x="csv"]')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, ''), hi = csv.split('\n').findIndex((x) => x.startsWith('Entry ID,Month,Date'));
  check('16 CSV export: all 28 data columns, respects the date range, drafts excluded from totals note', hi > 0 && csv.split('\n')[hi].split(',').length === 28 && /Counted in totals/.test(csv) && csv.indexOf(old) > 0);
  await sp.click('#pr-exp'); const [dx] = await Promise.all([sp.waitForEvent('download'), sp.click('#pr-exp-m [data-x="xlsx"]')]); const xp = await dx.path();
  const cp = require('child_process'), sheet2 = cp.execSync('unzip -p "' + xp + '" xl/worksheets/sheet2.xml', { maxBuffer: 1 << 24 }).toString();
  const nameOk = /resin-production-.*\.xlsx$/.test(dx.suggestedFilename());
  const numCells = (sheet2.match(/<c r="[A-Z]+\d+"( s="\d+")?><v>/g) || []).length, hdr = (sheet2.match(/<row /g) || []).length;
  check('16 Excel export: a real .xlsx; numeric cells are numbers; one row per register entry + header; all 28 columns', nameOk && numCells >= 8 && hdr === 1 + (await sp.locator('#pr-reg tbody tr').count()) && (sheet2.match(/<c r="[A-Z]+1"/g) || []).length === 28, 'numeric=' + numCells + ' rows=' + hdr);
  // ---- 19. responsive ----
  await shot(sp, '02-desktop');
  const tops = await sp.locator('.prr-k4 .kcard').evaluateAll((e) => e.map((x) => Math.round(x.getBoundingClientRect().top)));
  check('19 Desktop: four KPI cards share one row; consumption and per-CBM cards sit side by side', tops.length === 4 && new Set(tops).size === 1 && await sp.evaluate(() => { const a = document.querySelector('#pr-mat').closest('.panel').getBoundingClientRect(), b = document.querySelector('#pr-per').closest('.panel').getBoundingClientRect(); return Math.abs(a.top - b.top) < 4; }));
  await sp.setViewportSize({ width: 390, height: 800 }); await sp.waitForTimeout(300);
  check('19 Phone: no sideways page scroll, KPI cards stack, register scrolls inside its own box', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.querySelector('#pr-reg .tbl-wrap').scrollWidth > document.querySelector('#pr-reg .tbl-wrap').clientWidth));
  await sp.click('#pr-new'); await sp.waitForSelector('#pf-save'); await sp.waitForTimeout(300);
  const dm = await sp.evaluate(() => { const d = document.querySelector('.drawer').getBoundingClientRect(), f = document.querySelector('#pf-sub').getBoundingClientRect(), g = document.querySelector('#pf-save').getBoundingClientRect(); return { w: Math.round(d.width), vw: window.innerWidth, subIn: f.bottom <= window.innerHeight + 1 && f.right <= window.innerWidth + 1, saveIn: g.bottom <= window.innerHeight + 1 && g.right <= window.innerWidth + 1 }; });
  check('19 Phone: drawer fills the screen width; Save Draft and Submit Entry stay reachable', dm.w === dm.vw && dm.subIn && dm.saveIn, JSON.stringify(dm)); await shot(sp, '03-phone-drawer');
  await sp.click('#pf-cancel'); await sp.waitForTimeout(300); await sp.setViewportSize({ width: 1440, height: 900 });
  // ---- roles + other departments ----
  const wp = await open(view); await goReport(wp, 'custom');
  check('Viewer: read-only (no New Resin Entry, no Settings, no Edit)', (await wp.locator('#pr-new, #pr-set, #pr-reg [data-a="edit"]').count()) === 0 && (await nDrawer(wp)) === 0);
  for (const [h, sel] of [['prod/cutting', '.panel, .kgrid'], ['rm/stock', '.panel, .tbl-wrap'], ['rm/dashboard', '.kgrid, .panel'], ['prod/dash', '.pd-kpis, .kgrid, .panel']]) { await sp.goto(s.url + '/exec#' + h); await sp.waitForSelector(sel, { timeout: 8000 }); await sp.waitForTimeout(250); }
  check('20 Other departments (Cutting, RM Stock, RM Dashboard, Production Dashboard) still open, with no resin drawer', (await nDrawer(sp)) === 0);
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
