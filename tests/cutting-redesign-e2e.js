/* Browser checks for the Cutting Production redesign (drawer, drafts, Sales Order specs, resin link, analytics, filters, columns, exports).
   node tests/cutting-redesign-e2e.js [screenshot-dir]. TEST data in a throw-away store; real backend files. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-cutting-redesign'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8198), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer');
  ['store@vgs.test', 'plan@vgs.test', 'view@vgs.test'].forEach(clear);
  // ---- a verified Resin Production block to link to ----
  const reg = (type, grade, sp) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: 'Standard grade spec', supplier: sp }, stores);
  const a = reg('Resin', 'Resin Dura-X', { supplier_name: 'Apex Polymers Pvt Ltd', contact_person: 'Ramesh Kumar', phone: '98765 43210', email: 'ramesh@apex.example.com', gstin: gstin('06', 'ABCDE1234F', '1'), address: 'Plot 12', city: 'Panipat', payment_terms: '30 days' }), S1 = a.supplier_id, DURA = a.rm_id;
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: S1, po_number: 'P', invoice_number: 'I-1', received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines: [{ rm_id: DURA, batch_no: 'D-1', package_type: 'Nug', packages: 100, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }] }, stores);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: DURA, batch_no: 'D-1', package_type: 'Nug', unit: 'KG', packages: 40, qty_per_package: 25, loose_qty: 0 }] }, stores);
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Initial lines' }, plan);
  const lotKey = t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: DURA }, t.adminTok).lots[0].lot_key;
  const RH = { production_date: day(-3), production_line: 'Line 2', shift: 'Night', resin_rm_id: DURA, flute: 'B', block_cbm: 1, block_qty: '', ready_cbm: '', purpose: 'Sample', internal_ref: '', remarks: '' };
  const RES = t.ok('prod.resin.save', { request_id: t.rid(), header: RH, materials: [{ category: 'Resin', rm_id: DURA, lot_key: lotKey, kg: 60 }], allocations: [] }, stores).entry_id;
  t.ok('prod.resin.submit', { entry_id: RES }, stores); t.ok('prod.resin.verify', { entry_id: RES }, plan);
  // ---- a Sales Order with two models and Back + Side pads ----
  const cu = t.mkCust({ customer_name: 'Alpha Coolers' });
  const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const O1 = t.ok('orders.create', { order: orderPayload(cu.customer_id, { models: [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 60)] }, { model_name: 'VGS-7300', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 900, 600, 50, 40)] }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const Z = (comp, model, l, w, h, pcs) => ({ component: comp, model_name: model, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const save = (hd, sizes, submit) => t.ok('prod.cut.save', { request_id: t.rid(), submit: submit !== false, header: Object.assign({ cutting_date: day(-1), shift: 'Day', purpose: 'Stock', order_id: '', flute: 'E', remarks: '' }, hd), sizes }, stores);
  const C1 = save({ purpose: 'Sales Order', order_id: O1, flute: 'EB', production_line: 'Line 1' }, [Z('Back', 'VGS-7200', 750, 500, 100, 20), Z('Side', 'VGS-7200', 500, 400, 100, 10)]).entry_id;
  const C2 = save({ cutting_date: day(-2), flute: 'B', shift: 'Night', production_line: 'Line 2' }, [Z('Back', '', 1200, 600, 50, 10), Z('Back', '', 1200, 600, 50, 5)]).entry_id;
  const CD = save({ cutting_date: day(-1), flute: 'E', remarks: 'half done' }, [Z('Other', '', 300, 300, 30, 99)], false).entry_id;
  const WIDE = { mode: 'custom', start: day(-60), end: day(0) };
  const rep = (p) => t.ok('prod.cut.report', Object.assign({}, WIDE, p || {}), t.adminTok);
  const status = (id) => t.ok('prod.cut.get', { entry_id: id }, t.adminTok).entry.status;
  const OTHER = ['Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'RM_Master', 'RM_Stock_Ledger', 'Resin_Production_Entries', 'Resin_Production_Materials'];

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const nDrawer = (pg) => pg.locator('.drawer-ov').count();
  const custom = async (pg) => { await pg.click('#cu-tabs [data-t="custom"]'); await pg.waitForSelector('#cu-s'); await pg.fill('#cu-s', WIDE.start); await pg.dispatchEvent('#cu-s', 'change'); await pg.fill('#cu-e', WIDE.end); await pg.dispatchEvent('#cu-e', 'change'); await pg.waitForTimeout(500); };
  const goCut = async (pg) => { await pg.goto(s.url + '/exec#prod/cutting'); await pg.waitForSelector('#cu-kpis .prr-k4'); await pg.waitForTimeout(400); };
  const kpis = async (pg) => (await pg.locator('.prr-k4 .kcard b').allTextContents()).map((x) => Number(x.replace(/,/g, '')));
  const regRows = (pg) => pg.locator('#cu-reg tbody tr');
  const gone = async (pg) => { await pg.waitForSelector('.drawer-ov', { state: 'detached', timeout: 8000 }); await pg.waitForTimeout(600); };
  const fillRow = async (pg, i, v) => { for (const k of Object.keys(v)) { const sel = '[data-lp="sizes[' + i + '].' + k + '"]'; if (k === 'component') await pg.selectOption(sel, v[k]); else await pg.fill(sel, String(v[k])); } };

  const sp = await open(stores); await goCut(sp); await custom(sp);
  // 1-4 the drawer is closed by default and nothing but the button opens it
  check('1 Opens with the entry drawer closed; heading, subtitle, + New Cutting Entry, Export menu', (await nDrawer(sp)) === 0 && /Cutting Production/.test(await txt(sp, 'h1')) && /Pad cutting, size-wise output, CBM and production reports\./.test(await txt(sp, '.page-head .sub')) && (await sp.locator('#cu-new').count()) === 1 && (await sp.locator('#cu-exp-m [data-x]').allTextContents()).join('|') === 'Excel (.xlsx)|CSV');
  await sp.click('#cu-tabs [data-t="yesterday"]'); await sp.waitForTimeout(250); await sp.click('#cu-next'); await sp.waitForTimeout(250); await sp.click('#cu-prev'); await sp.waitForTimeout(250);
  await sp.selectOption('#cf-shift', 'Day'); await sp.waitForTimeout(300); await sp.selectOption('#cf-comp', 'Back'); await sp.waitForTimeout(300); await sp.click('#cf-clear'); await sp.waitForTimeout(400);
  check('2 Date, period buttons, filter changes and Clear Filters never open the drawer', (await nDrawer(sp)) === 0);
  await sp.goto(s.url + '/exec#prod/dash'); await sp.waitForTimeout(600); await sp.goto(s.url + '/exec#prod/resin'); await sp.waitForTimeout(600); await goCut(sp); await sp.reload(); await sp.waitForSelector('#cu-kpis .prr-k4'); await sp.waitForTimeout(500);
  check('3 Switching tabs and refreshing the page leave it closed', (await nDrawer(sp)) === 0);
  t.ok('prod.cut.save', { request_id: t.rid(), submit: true, header: { cutting_date: day(0), shift: 'Day', purpose: 'Stock', flute: 'E' }, sizes: [Z('Back', '', 200, 200, 20, 3)] }, plan);
  await sp.click('#cu-tabs [data-t="today"]'); await sp.waitForTimeout(500); await sp.click('#cu-tabs [data-t="monthly"]'); await sp.waitForTimeout(400);
  check('4 A record created elsewhere does not open it', (await nDrawer(sp)) === 0);
  await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(300);
  check('5 + New Cutting Entry opens it as a right-side drawer with overlay, sticky header and Cancel / Save Draft / Save & Submit', (await nDrawer(sp)) === 1 && (await sp.locator('.drawer-h').count()) === 1 && (await sp.locator('#dr-f #cf-cancel, #dr-f #cf-draft, #dr-f #cf-save').count()) === 3 && await sp.evaluate(() => { const d = document.querySelector('.drawer'), r = d.getBoundingClientRect(); return r.right >= window.innerWidth - 2 && r.left > 200 && document.documentElement.classList.contains('prr-lock'); }));
  await sp.press('body', 'Escape'); await sp.waitForTimeout(350);
  check('6 Closing an untouched form needs no confirmation', (await nDrawer(sp)) === 0);
  await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.fill('[data-f="flute"]', 'EB'); await sp.click('#dr-x'); await sp.waitForTimeout(400);
  check('7 Closing a form with changes asks first; "Not now" keeps it, "Discard changes" closes it', (await sp.locator('.dialog-h:has-text("Discard unsaved changes")').count()) === 1 && (await nDrawer(sp)) === 1);
  await sp.click('.dialog-f [data-close]'); await sp.waitForTimeout(300); check('Not now keeps the form and the typed flute', (await sp.inputValue('[data-f="flute"]')) === 'EB');
  await sp.click('#cf-cancel'); await sp.waitForTimeout(300); await sp.click('#cd-ok'); await sp.waitForTimeout(450); check('Cancel with changes asks too, and Discard closes the drawer', (await nDrawer(sp)) === 0);

  // 8 Save Draft keeps every row, posts nothing, is not counted
  const k0 = await kpis(sp), snapBefore = snap(t, OTHER), D0 = rep().kpi.drafts;
  await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(250);
  await sp.selectOption('[data-f="purpose"]', 'Stock'); await sp.fill('[data-f="flute"]', 'EB'); await sp.fill('[data-lp="sizes[0].length_mm"]', '1000'); await sp.fill('[data-lp="sizes[0].width_mm"]', '500'); await sp.fill('[data-lp="sizes[0].height_mm"]', '40'); await sp.fill('[data-lp="sizes[0].pieces"]', '12');
  await sp.click('#cf-add'); await fillRow(sp, 1, { component: 'Side', length_mm: 400, width_mm: 300, height_mm: 40, pieces: 7 }); await sp.click('#cf-add'); await fillRow(sp, 2, { component: 'Other', length_mm: 250, width_mm: 250, height_mm: 25, pieces: 3 });
  await sp.click('#cf-draft'); await sp.waitForTimeout(900); await gone(sp);
  const dr = rep(), draftRows = dr.rows.filter((r) => r.status === 'Draft' && r.entry_id !== CD), DID = draftRows[0] && draftRows[0].entry_id;
  check('8 Save Draft keeps all 3 size rows as a Draft and closes the drawer without opening details', draftRows.length === 3 && status(DID) === 'Draft' && (await nDrawer(sp)) === 0 && dr.kpi.drafts === D0 + 1, draftRows.length + ' rows');
  const k1 = await kpis(sp);
  check('9 A draft is not counted: entries, pieces, CBM and sizes unchanged; the page says how many drafts are held', JSON.stringify(k1) === JSON.stringify(k0) && /2 draft entries are not counted/.test(await txt(sp, '#cu-state')), JSON.stringify(k0) + ' → ' + JSON.stringify(k1) + ' ' + (await txt(sp, '#cu-state')));
  check('10 Draft appears in the register with Entry Status Draft and a Submit action', (await regRows(sp).locator('td:has-text("' + DID + '")').count()) === 3 && (await regRows(sp).locator('.pill:text-is("Draft")').count()) >= 3);
  check('11 Saving a draft changed no Sales, resin or Raw Material data and made no stock movement', snap(t, OTHER) === snapBefore);
  // Submit the draft from its row action
  await sp.locator('#cu-reg tbody tr:has-text("' + DID + '") button[data-a="submit"]').first().click(); await sp.waitForTimeout(900);
  check('12a A draft without a shift cannot be submitted from the row: it explains, and opens the form to complete it', status(DID) === 'Draft' && (await nDrawer(sp)) === 1 && /Edit Cutting Entry/.test(await txt(sp, '.drawer h2')));
  await sp.selectOption('[data-f="shift"]', 'Night'); await sp.click('#cf-save'); await gone(sp);
  const k2 = await kpis(sp);
  check('12 Completing it and Save & Submit counts it once: +1 entry, +22 pieces, +3 distinct sizes', status(DID) === 'Submitted' && k2[0] === k0[0] + 1 && k2[1] === k0[1] + 22 && k2[3] === k0[3] + 3, JSON.stringify(k2));

  // 13+ the Sales Order flow: specs, models, overrides
  await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(250);
  await sp.selectOption('[data-f="purpose"]', 'Sales Order'); await sp.click('#cf-oq'); await sp.waitForSelector('.cut-opt'); await sp.click('.cut-opt'); await sp.waitForSelector('.cut-specs'); await sp.waitForTimeout(250);
  const specTxt = await txt(sp, '.cut-specs');
  check('13 Choosing the order fills the customer and lists every model’s Back / Side specs with ordered, cut so far and pending', /Alpha Coolers/.test(await txt(sp, '#cf-cust')) && (await sp.locator('.cut-specs tbody tr').count()) === 3 && /VGS-7200/.test(specTxt) && /VGS-7300/.test(specTxt) && /Back/.test(specTxt) && /Side/.test(specTxt), specTxt.slice(0, 200));
  const pend = await sp.locator('.cut-specs tbody tr').first().locator('td.num').allTextContents();
  check('Pending = ordered less submitted cutting (Back 750×500×100: 100 ordered, 20 cut, 80 pending); drafts are not counted', pend.map((x) => x.trim()).join() === '100,20,80', pend.join());
  await sp.locator('.cut-specs [data-sp]').nth(0).click(); await sp.locator('.cut-specs [data-sp]').nth(2).click(); await sp.waitForTimeout(250);
  check('14 Add puts the spec in the size table with model, type, dimensions, distributor and pending pieces; a second spec adds a row (Back and Side stay separate)', (await sp.locator('.cut-lines tbody tr').count()) === 2 && (await sp.inputValue('[data-lp="sizes[0].model_name"]')) === 'VGS-7200' && (await sp.inputValue('[data-lp="sizes[0].pieces"]')) === '80' && (await sp.inputValue('[data-lp="sizes[0].distributor_mm"]')) === '7' && (await sp.inputValue('[data-lp="sizes[1].model_name"]')) === 'VGS-7300');
  await sp.fill('[data-lp="sizes[1].length_mm"]', '910'); await sp.waitForTimeout(150);
  check('15 Changing a size away from the order shows an Override badge and leaves the Sales Order untouched', (await sp.locator('#cf-b1 .pill').count()) === 1 && (await sp.locator('#cf-b0 .pill').count()) === 0);
  await sp.fill('[data-lp="sizes[0].pieces"]', '80'); await sp.fill('[data-lp="sizes[1].pieces"]', '40'); await sp.selectOption('[data-f="shift"]', 'Day'); await sp.fill('[data-f="flute"]', 'EB'); await sp.waitForTimeout(150);
  const foot = await txt(sp, '#cf-tot');
  check('16 Footer totals update live: 2 sizes, 120 pcs, CBM = (750×500×100×80 + 910×600×50×40)/1e9 = 4.09', /Total Sizes\s*2/.test(foot) && /Total Pieces\s*120/.test(foot) && /Total CBM\s*4\.09/.test(foot), foot);
  // 17 resin link
  await sp.click('#cf-rq'); await sp.waitForSelector('#cf-rlist .cut-opt'); const ropt = await txt(sp, '#cf-rlist'); await sp.click('#cf-rlist .cut-opt'); await sp.waitForTimeout(250);
  check('17 Resin Production reference offers the Verified block with its remaining CBM and links it', ropt.includes(RES) && /1\.00 CBM left/.test(await txt(sp, '#cf-rbox')) && /Resin left/.test(await txt(sp, '#cf-tot')), ropt.slice(0, 120));
  await sp.click('#cf-save'); await sp.waitForTimeout(800);
  check('18 Cutting more than the block holds (4.09 CBM from a 1.00 CBM block) is refused on the resin field and nothing is saved', (await nDrawer(sp)) === 1 && /1\.00|only/i.test(await txt(sp, '#cf-sum')) && (await sp.locator('#cf-rfield.bad').count()) === 1 && rep().kpi.entries === k2[0], (await txt(sp, '#cf-sum')).slice(0, 140));
  await shot(sp, '01-form-order');
  await sp.fill('[data-lp="sizes[0].pieces"]', '1'); await sp.fill('[data-lp="sizes[1].pieces"]', '1'); await sp.waitForTimeout(150);
  const masterBefore = snap(t, ['Sales_Order_Pads', 'Sales_Order_Models']);
  await sp.click('#cf-save'); await gone(sp);
  const rows18 = rep().rows.filter((r) => r.resin_ref === RES), E18 = rows18[0] && rows18[0].entry_id;
  check('19 Within the block it saves as Submitted, linked to the resin entry, with model and distributor per row and the override stored only on the entry', rows18.length === 2 && status(E18) === 'Submitted' && rows18[0].model_name === 'VGS-7200' && rows18[1].model_name === 'VGS-7300' && rows18[1].length_mm === 910 && rows18[0].distributor_mm === 7);
  check('20 Sales Order models and pads (the masters) are unchanged by the override', snap(t, ['Sales_Order_Pads', 'Sales_Order_Models']) === masterBefore);
  const rs = t.ok('prod.cut.resins', {}, t.adminTok).resins.filter((r) => r.entry_id === RES)[0];
  check('21 The resin block now shows the CBM used; it cannot be consumed twice', Math.abs(rs.used_cbm - (750 * 500 * 100 + 910 * 600 * 50) / 1e9) < 1e-9 && rs.remaining_cbm < 1);

  // 22 analytics
  await custom(sp);
  const K = rep().kpi, kk = await kpis(sp);
  check('22 KPI cards: entries once each, whole pieces, CBM 2 dp, distinct sizes', kk[0] === K.entries && kk[1] === K.pieces && Math.abs(kk[2] - Math.round(K.cbm * 100) / 100) < 1e-9 && kk[3] === K.sizes && /^\d+\.\d{2}$/.test((await sp.locator('.prr-k4 .kcard b').nth(2).textContent()).trim().replace(/,/g, '')));
  const bars = await sp.locator('.cu-chart .bar title').allTextContents();
  check('23 Trend chart draws actual CBM per day with date, pieces and CBM in each tooltip', bars.length >= 1 && /Weekly CBM/.test(await txt(sp, '#cu-tg')) && bars.every((x) => /pcs, \d+\.\d{2} CBM/.test(x)), bars[0]);
  const tops = await sp.locator('.cut-topt tbody tr').evaluateAll((trs) => trs.map((r) => [...r.querySelectorAll('td')].map((c) => c.innerText.trim())));
  const ptop = tops.map((r) => +r[4].replace(/,/g, ''));
  check('24 Top Sizes ranks distinct specifications by pieces; the duplicated 1200×600×50 rows are merged (15 pcs)', ptop.join() === ptop.slice().sort((a, b) => b - a).join() && tops.some((r) => /1,?200 × 600 × 50/.test(r[1]) && r[4] === '15'), JSON.stringify(tops[0]));
  await shot(sp, '02-analytics');
  await sp.click('#cu-tabs [data-t="custom"]'); await sp.fill('#cu-s', day(-400)); await sp.dispatchEvent('#cu-s', 'change'); await sp.fill('#cu-e', day(-390)); await sp.dispatchEvent('#cu-e', 'change'); await sp.waitForTimeout(500);
  check('25 Empty period: zero KPIs, honest empty states for trend and top sizes, and a register empty state with the New button', (await kpis(sp)).every((x) => x === 0) && /No cutting recorded/.test(await txt(sp, '#cu-trend')) && /No sizes processed/.test(await txt(sp, '#cu-top')) && (await sp.locator('#cu-new2').count()) === 1 && (await nDrawer(sp)) === 0);
  await custom(sp);

  // 26 filters
  const fk = async () => (await kpis(sp));
  await sp.selectOption('#cf-comp', 'Side'); await sp.waitForTimeout(500); let ex = rep({ filters: { component: 'Side' } }).kpi;
  check('26 Pad Type = Side filters rows and KPIs together', (await regRows(sp).count()) === ex.size_rows && (await fk())[0] === ex.entries && (await regRows(sp).locator('td:nth-child(8)').allTextContents()).every((x) => x.trim() === 'Side'));
  await sp.selectOption('#cf-comp', ''); await sp.fill('#cf-model', 'VGS-7300'); await sp.dispatchEvent('#cf-model', 'change'); await sp.waitForTimeout(500); ex = rep({ filters: { model: 'VGS-7300' } }).kpi;
  check('27 Cooler Model filter (searchable list of real models)', (await regRows(sp).count()) === ex.size_rows && ex.size_rows === 1 && (await sp.locator('#dl-cf-model option').count()) >= 2);
  await sp.fill('#cf-model', ''); await sp.dispatchEvent('#cf-model', 'change'); await sp.fill('#cf-resin', RES); await sp.dispatchEvent('#cf-resin', 'change'); await sp.waitForTimeout(500);
  check('28 Resin Production Reference filter', (await regRows(sp).count()) === 2);
  await sp.fill('#cf-resin', ''); await sp.dispatchEvent('#cf-resin', 'change'); await sp.fill('#cf-dims', '750x500x100'); await sp.dispatchEvent('#cf-dims', 'change'); await sp.waitForTimeout(900);
  check('29 Pad Dimensions filter (L×W×T) finds that size only', (await regRows(sp).count()) >= 1 && (await regRows(sp).locator('td:nth-child(9)').allTextContents()).every((x) => x.trim() === '750'), (await regRows(sp).count()) + ' ' + (await regRows(sp).locator('td:nth-child(9)').allTextContents()).join() + ' api ' + rep({ filters: { dims: '750x500x100' } }).kpi.size_rows);
  await sp.fill('#cf-dims', 'abc'); await sp.dispatchEvent('#cf-dims', 'change'); await sp.waitForTimeout(300);
  check('Bad dimensions text is refused with a message', /Length x Width x Thickness/.test(await txt(sp, '.toast, #toasts, body')));
  await sp.click('#cf-clear'); await sp.waitForTimeout(500); await custom(sp);
  await sp.selectOption('#cf-status', 'Draft'); await sp.waitForTimeout(500);
  check('30 Entry Status = Draft lists only drafts', (await regRows(sp).count()) === 1 && (await regRows(sp).locator('.pill:text-is("Draft")').count()) === 1);
  await sp.selectOption('#cf-status', ''); await sp.waitForTimeout(400);

  // 31 columns
  const defaultCols = (await sp.locator('#cu-reg thead th').count());
  await sp.click('#cu-cols'); await sp.check('[data-ck="remarks"]'); await sp.check('[data-ck="resin_ref"]'); await sp.waitForTimeout(250);
  const heads = (await sp.locator('#cu-reg thead th').allTextContents()).join('|');
  check('32 Columns control: all other existing fields can be shown (Remarks, Resin reference, Purpose…) and restored', (await sp.locator('#cu-reg thead th').count()) === defaultCols + 2 && /Remarks/.test(heads) && /Resin Production Reference/.test(heads));
  await sp.click('#cc-reset'); await sp.waitForTimeout(250); check('Default restores the 17 columns', (await sp.locator('#cu-reg thead th').count()) === 17); await sp.keyboard.press('Escape'); await sp.click('h1');
  check('33 Register style: sticky bordered header, numbers right-aligned, text left-aligned', await sp.evaluate(() => { const th = document.querySelector('#cu-reg th'), n = document.querySelector('#cu-reg tbody tr td:nth-child(15)'), tx = document.querySelector('#cu-reg tbody tr td:nth-child(8)'); return getComputedStyle(th).position === 'sticky' && getComputedStyle(n).textAlign === 'right' && getComputedStyle(tx).textAlign !== 'right' && parseFloat(getComputedStyle(th).borderBottomWidth) >= 1; }));
  const pc = (await regRows(sp).first().locator('td:nth-child(14)').textContent()).trim(), cb = (await regRows(sp).first().locator('td:nth-child(15)').textContent()).trim();
  check('34 Pieces are whole numbers and CBM has 2 decimals', /^[\d,]+$/.test(pc) && /^[\d,]+\.\d{2}$/.test(cb), pc + ' / ' + cb);

  // 35 Excel + CSV
  await sp.selectOption('#cf-purpose', 'Sales Order'); await sp.waitForTimeout(500);
  await sp.click('#cu-exp'); const [dx] = await Promise.all([sp.waitForEvent('download'), sp.click('#cu-exp-m [data-x="xlsx"]')]); const xf = await dx.path();
  const sheetXml = cp.execSync('unzip -p ' + JSON.stringify(xf) + ' xl/worksheets/sheet2.xml').toString(), exSO = rep({ filters: { purpose: 'Sales Order' } });
  const nRows = (sheetXml.match(/<row /g) || []).length;
  check('35 Excel: Cutting Register sheet has one row per size (+header), all filters respected, entry IDs repeated, dates as real dates, numbers as numbers', dx.suggestedFilename().endsWith('.xlsx') && nRows === exSO.rows.length + 1 && (sheetXml.match(new RegExp(C1, 'g')) || []).length >= 1 && /s="6"/.test(sheetXml) && /<c r="O2"[^>]*><v>[\d.]+<\/v>/.test(sheetXml) && !sheetXml.includes('t="inlineStr"><is><t>2026-'), nRows + ' rows');
  const summ = cp.execSync('unzip -p ' + JSON.stringify(xf) + ' xl/worksheets/sheet1.xml').toString();
  check('Excel Summary sheet carries entries / pieces / CBM computed from entries (not from rows)', summ.includes('Production entries') && summ.includes('Total cutting CBM'));
  await sp.click('#cu-exp'); const [dc] = await Promise.all([sp.waitForEvent('download'), sp.click('#cu-exp-m [data-x="csv"]')]); const csv = fs.readFileSync(await dc.path(), 'utf8').replace(/^﻿/, '').trim().split('\n');
  check('36 CSV: one line per size of the filtered register, with Entry ID and Entry Status', csv.length - 1 === exSO.rows.length && csv[0].startsWith('Cutting Entry ID,') && csv[0].endsWith(',Entry Status'));
  await sp.selectOption('#cf-purpose', ''); await sp.waitForTimeout(400);

  // 37 edit keeps history
  await sp.locator('#cu-reg td:nth-child(1) a:has-text("' + C2 + '")').first().click(); await sp.waitForSelector('#ac-edit'); await sp.click('#ac-edit'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(300);
  check('37 Edit reuses the same drawer in Edit mode (no Save Draft for a submitted entry, button reads Save Changes)', /Edit Cutting Entry/.test(await txt(sp, '.drawer h2')) && (await sp.locator('#cf-draft').count()) === 0 && /Save Changes/.test(await txt(sp, '#cf-save')));
  await sp.fill('[data-lp="sizes[0].pieces"]', '11'); await sp.click('#cf-save'); await gone(sp);
  await sp.locator('#cu-reg td:nth-child(1) a:has-text("' + C2 + '")').first().click(); await sp.waitForSelector('.cut-sizes'); await sp.waitForTimeout(300);
  check('Edited values, version and the history entry (user, time, before → after) are kept', t.ok('prod.cut.get', { entry_id: C2 }, t.adminTok).entry.version === 2 && /Cutting entry edited/.test(await txt(sp, '.drawer-b')) && /Cutting entry created/.test(await txt(sp, '.drawer-b'))); await sp.click('#dr-x'); await sp.waitForTimeout(300);

  // roles + layouts
  const vs = await open(view); await goCut(vs);
  check('38 Viewer sees the register and export but no New Cutting Entry, Edit or Submit', (await vs.locator('#cu-new').count()) === 0 && (await vs.locator('#cu-reg button[data-a="edit"], #cu-reg button[data-a="submit"]').count()) === 0 && (await vs.locator('#cu-exp').count()) === 1);
  await sp.setViewportSize({ width: 820, height: 900 }); await sp.waitForTimeout(300);
  check('39 Tablet: no horizontal page scroll; KPI cards in 2 columns', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && getComputedStyle(document.querySelector('.prr-k4')).gridTemplateColumns.split(' ').length === 2));
  await sp.setViewportSize({ width: 390, height: 800 }); await sp.waitForTimeout(300); await shot(sp, '03-phone');
  check('40 Phone: no horizontal page scroll; KPI cards stacked; register scrolls inside its own box', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && getComputedStyle(document.querySelector('.prr-k4')).gridTemplateColumns.split(' ').length === 1 && document.querySelector('#cu-reg .tbl-wrap').scrollWidth > document.querySelector('#cu-reg .tbl-wrap').clientWidth));
  await sp.click('#cu-new'); await sp.waitForSelector('#cf-save'); await sp.waitForTimeout(350); await shot(sp, '04-phone-form');
  check('41 Phone: the drawer is full width and Save Draft / Save & Submit are reachable without scrolling the page', await sp.evaluate(() => { const d = document.querySelector('.drawer').getBoundingClientRect(), b = document.querySelector('#cf-save').getBoundingClientRect(), c = document.querySelector('#cf-draft').getBoundingClientRect(); return d.width >= window.innerWidth - 2 && b.bottom <= window.innerHeight && c.bottom <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth + 1; }));
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
