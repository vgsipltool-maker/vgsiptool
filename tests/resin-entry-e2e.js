/* Final verification of the redesigned New Resin Production Entry form (real backend files, in-memory Google mock).
   node tests/resin-entry-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-resin-entry'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8139), t = s.t;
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


  // ---- extra master data: a red resin, a second paper company (180 GSM) and a second glue supplier ----
  const RED = reg('Resin', 'Resin Red-R', S1).rm_id;
  const p2 = reg('Paper', 'Duplex Paper', sup('Duplex Board Co', 'd@duplex.example.com', gstin('08', 'LMNOP4321Q', '1')), 'Duplex liner 180 GSM'), PAPER2 = p2.rm_id, S3 = p2.supplier_id;
  const g2 = reg('Glue', 'Glue G2', sup('Binder Chem Ltd', 'b@binder.example.com', gstin('09', 'QRSTU5678V', '1'))), GLUE2 = g2.rm_id;
  inward(S1, [ln(RED, 'R-1', 20, 25), ln(GLUE, 'G-2', 40, 20, 'Drum')]); inward(g2.supplier_id, [ln(GLUE2, 'GB-1', 10, 20, 'Drum')]);
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: S3, po_number: 'P', invoice_number: 'I-D', received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines: [ln(PAPER2, 'DP-1', 10, 25, 'Roll')] }, stores);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [[RED, 'R-1', 10, 25, 'Nug'], [GLUE, 'G-2', 10, 20, 'Drum'], [GLUE2, 'GB-1', 5, 20, 'Drum'], [PAPER2, 'DP-1', 8, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, stores);

  const masterBefore = snap(t, MASTER);
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const flat = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/[\s,]+/g, '');
  const fillRm = async (pg, o) => { const set = async (k, v) => { if (v == null) return; const el = pg.locator('.prr-rm [data-k="' + k + '"]'); if ((await el.evaluate((e) => e.tagName)) === 'SELECT') await el.selectOption(v); else await el.fill(String(v)); };
    for (const k of ['resin_kg', 'hard_kg', 'paper_co', 'paper_gsm', 'paper_kg', 'glue_sup', 'glue_kg']) await set(k, o[k]); await pg.waitForTimeout(100); };
  const newForm = async (pg) => { await pg.goto(s.url + '/exec#prod/resin'); await pg.waitForSelector('#pr-new'); await pg.waitForTimeout(250); await pg.click('#pr-new'); await pg.waitForSelector('#pf-save'); await pg.waitForTimeout(200); };
  const head = async (pg, o) => { await pg.fill('[data-f="production_date"]', o.date || day(-1)); await pg.selectOption('[data-f="production_line"]', o.line || 'Line 1'); await pg.selectOption('[data-f="shift"]', o.shift || 'Day'); await pg.selectOption('#pf-resin-top', o.resin); await pg.fill('[data-f="flute"]', o.flute || 'B'); await pg.fill('[data-f="block_cbm"]', String(o.block)); if (o.ready) await pg.fill('[data-f="ready_cbm"]', String(o.ready)); await pg.selectOption('[data-f="purpose"]', o.purpose || 'Stock'); };
  const saveAndId = async (pg, btn) => { await pg.click(btn); const h = pg.locator('.toast', { hasText: /RPE-\d{4}-\d{4}/ }).last(); await h.waitFor({ timeout: 6000 }); await pg.waitForTimeout(250); return (/RPE-\d{4}-\d{4}/.exec(await h.textContent()) || [''])[0]; };
  const mat = (g, cat) => g.materials.filter((m) => m.category === cat);
  const sp = await open(stores);

  // ---- 9. calculation accuracy: the reference figures from the design brief ----
  await newForm(sp);
  await sp.fill('[data-f="block_cbm"]', '22.5'); await fillRm(sp, { resin_kg: 450, hard_kg: 45, glue_kg: 600, paper_kg: 1434 });
  const ref = await flat(sp, '#pf-calc');
  check('9 Calculation accuracy (reference figures): KG row 450 / 45 / 600 / 1,434 → Total 2,529.00', /ResinKG450\.00/.test(ref) && /HardenerKG45\.00/.test(ref) && /GlueKG600\.00/.test(ref) && /PaperKG1434\.00/.test(ref) && /TotalRMKG2529\.00/.test(ref), ref.slice(0, 160));
  check('9 …per CBM: 20.00 / 2.00 / 26.67 / 63.73 and Total 112.40 KG/CBM', /Resin\/CBM20\.00KG\/CBM/.test(ref) && /Hardener\/CBM2\.00/.test(ref) && /Glue\/CBM26\.67/.test(ref) && /Paper\/CBM63\.73/.test(ref) && /TotalRM\/CBM112\.40KG\/CBM/.test(ref), ref.slice(160, 400));
  check('Footnote explains N/A', /Per CBM = KG used ÷ Block CBM/.test(await txt(sp, '#pf-calc')));
  check('Calculated is read-only: no inputs, no Calculate button', (await sp.locator('#pf-calc input, #pf-calc textarea, #pf-calc select').count()) === 0 && !/Calculate$/m.test(await sp.locator('#pf-calc button').allTextContents().then((a) => a.join('\n'))));
  await shot(sp, '01-form-filled');
  await sp.fill('[data-f="block_cbm"]', ''); await sp.waitForTimeout(80); const nb = await flat(sp, '#pf-calc');
  check('6 Block CBM blank → every ratio N/A, KG totals unchanged, nothing divided by zero', /Resin\/CBMN\/AHardener\/CBMN\/AGlue\/CBMN\/APaper\/CBMN\/ATotalRM\/CBMN\/A/.test(nb) && /TotalRMKG2529\.00/.test(nb) && !/Infinity|NaN/.test(nb), nb.slice(0,260));
  await sp.fill('[data-f="block_cbm"]', '45'); await sp.waitForTimeout(80); check('6 Block CBM doubled → ratios halve (Total 56.20)', /TotalRM\/CBM56\.20/.test(await flat(sp, '#pf-calc')));
  await sp.fill('.prr-rm [data-k="glue_kg"]', ''); await sp.waitForTimeout(80); const gb = await flat(sp, '#pf-calc');
  check('5 Blank Glue is not zero: card shows —, ratio N/A, and it adds nothing to the total (1,929.00)', /GlueKG—/.test(gb) && /Glue\/CBMN\/A/.test(gb) && /TotalRMKG1929\.00/.test(gb));
  await sp.fill('.prr-rm [data-k="glue_kg"]', '0'); await sp.waitForTimeout(80); const gz = await flat(sp, '#pf-calc');
  check('5 A typed 0 is a real zero: card shows 0.00, ratio still N/A (nothing was consumed), total unchanged', /GlueKG0\.00/.test(gz) && /Glue\/CBMN\/A/.test(gz) && /TotalRMKG1929\.00/.test(gz));
  await sp.click('#pf-cancel'); await sp.waitForTimeout(200); if (await sp.locator('#cd-ok').count()) await sp.click('#cd-ok'); await sp.waitForTimeout(300);

  // ---- 1. regular resin with hardener, Kraft paper 120 GSM, Apex glue → draft → submit → verify ----
  const before = { dura: floor(DURA), hard: floor(HARD), glue: floor(GLUE), paper: floor(PAPER) };
  await newForm(sp); await head(sp, { resin: DURA, block: 10, ready: 9, purpose: 'Order' });
  await sp.selectOption('.prr-rm [data-k="paper_co"]', 'Kraft Mills Ltd');
  await fillRm(sp, { resin_kg: 100, hard_kg: 10, paper_kg: 50, glue_sup: 'Apex Polymers Pvt Ltd', glue_kg: 20 });
  const idA = await saveAndId(sp, '#pf-save');
  check('7 Save Draft creates an RPE entry id; status Draft', /^RPE-\d{4}-\d{4}$/.test(idA) && t.ok('prod.resin.get', { entry_id: idA }, stores).entry.status === 'Draft', idA);
  check('7 Draft reduces no stock', floor(DURA) === before.dura && floor(HARD) === before.hard && floor(GLUE) === before.glue && floor(PAPER) === before.paper);
  let gA = t.ok('prod.resin.get', { entry_id: idA }, stores);
  check('1 Stored lines: Resin 100, Hardener 10, Glue 20 (Apex), Paper 50 (Kraft, 120 GSM); recorded against the creating user', mat(gA, 'Resin')[0].kg === 100 && mat(gA, 'Hardener')[0].kg === 10 && mat(gA, 'Glue')[0].kg === 20 && mat(gA, 'Glue')[0].supplier_name === 'Apex Polymers Pvt Ltd' && mat(gA, 'Paper')[0].kg === 50 && String(mat(gA, 'Paper')[0].gsm) === '120' && !!gA.entry.created_by_id, JSON.stringify(gA.materials.map((m) => m.category + ':' + m.kg)));
  check('1 Server totals agree with the screen: Total 180, Total/CBM 18.00, Hardener/CBM 1.00', gA.row.total_rm_kg === 180 && gA.row.total_per_cbm === 18 && gA.row.hardener_per_cbm === 1, JSON.stringify([gA.row.total_rm_kg, gA.row.total_per_cbm, gA.row.hardener_per_cbm]));
  // edit the draft: change Block CBM (history keeps original and modified), then submit with the footer button
  await sp.goto(s.url + '/exec#prod/resin'); await sp.waitForSelector('#pr-reg'); await sp.click('#pr-tabs [data-t="custom"]'); await sp.fill('#pr-s', day(-6)); await sp.dispatchEvent('#pr-s', 'change'); await sp.fill('#pr-e', day(0)); await sp.dispatchEvent('#pr-e', 'change'); await sp.waitForTimeout(450);
  await sp.click('#pr-reg tr:has-text("' + idA + '") [data-a="edit"]'); await sp.waitForSelector('#pf-save'); await sp.waitForTimeout(200);
  check('Edit reopens with every saved value, including the Paper company and GSM', (await sp.inputValue('[data-f="block_cbm"]')) === '10' && (await sp.inputValue('.prr-rm [data-k="paper_co"]')) === 'Kraft Mills Ltd' && (await sp.inputValue('.prr-rm [data-k="hard_kg"]')) === '10' && (await sp.inputValue('.prr-rm [data-k="glue_sup"]')) === 'Apex Polymers Pvt Ltd');
  await sp.fill('[data-f="block_cbm"]', '12.5'); await sp.fill('[data-f="remarks"]', 'Block count corrected');
  await sp.click('#pf-sub'); await sp.waitForTimeout(1600);
  gA = t.ok('prod.resin.get', { entry_id: idA }, stores);
  check('Submit Entry saves the change and submits (status Submitted), still no stock movement', gA.entry.status === 'Submitted' && gA.entry.block_cbm === 12.5 && floor(DURA) === before.dura && floor(HARD) === before.hard);
  const histTxt = JSON.stringify(gA.history || gA.audit || gA.events || []);
  check('Modification history keeps the original (10) and the new value (12.5) and who changed it', (gA.history || []).some((h) => h.action === 'RES_FIELD' && h.field === 'block_cbm' && String(h.previous_value) === '10' && String(h.new_value) === '12.5' && h.user_name), JSON.stringify((gA.history || []).map((h) => [h.action, h.field, h.previous_value, h.new_value])).slice(0, 700));
  const vf = t.ok('prod.resin.verify', { entry_id: idA }, plan);
  check('8 Verification by a different user deducts exactly what was entered, once', floor(DURA) === before.dura - 100 && floor(HARD) === before.hard - 10 && floor(GLUE) === before.glue - 20 && floor(PAPER) === before.paper - 50, [floor(DURA), floor(HARD), floor(GLUE), floor(PAPER)].join(','));
  let rv = null; try { rv = t.ok('prod.resin.verify', { entry_id: idA }, plan); } catch (e) { rv = e; }
  check('8 A second verify (double click / retry) does not deduct again', ((rv instanceof Error) || (rv && rv.replay === true)) && floor(DURA) === before.dura - 100 && floor(HARD) === before.hard - 10, String(rv && rv.message || JSON.stringify(rv)).slice(0, 200));

  // ---- 2 + 3 + 4. red resin, NO hardener, a different paper company/GSM and a different glue supplier ----
  const b2 = { red: floor(RED), hard: floor(HARD), glue2: floor(GLUE2), paper2: floor(PAPER2) };
  await newForm(sp); await head(sp, { resin: RED, block: 8, flute: 'C', line: 'Line 2', shift: 'Night', purpose: 'Sample' });
  check('4 Glue supplier list contains both suppliers; Paper company list both companies', (await sp.locator('.prr-rm [data-k="glue_sup"] option').allTextContents()).join('|') === 'Select…|Apex Polymers Pvt Ltd|Binder Chem Ltd' && (await sp.locator('.prr-rm [data-k="paper_co"] option').allTextContents()).join('|') === 'Select…|Duplex Board Co|Kraft Mills Ltd');
  await sp.selectOption('.prr-rm [data-k="paper_co"]', 'Duplex Board Co');
  check('3 Choosing Duplex Board Co prefills 180 GSM from the master', (await sp.inputValue('.prr-rm [data-k="paper_gsm"]')) === '180');
  await sp.selectOption('.prr-rm [data-k="paper_co"]', 'Kraft Mills Ltd'); const g120 = await sp.inputValue('.prr-rm [data-k="paper_gsm"]'); await sp.selectOption('.prr-rm [data-k="paper_co"]', 'Duplex Board Co');
  check('3 …and switching company refreshes it (Kraft 120 ↔ Duplex 180)', g120 === '120' && (await sp.inputValue('.prr-rm [data-k="paper_gsm"]')) === '180');
  await fillRm(sp, { resin_kg: 80, paper_gsm: 190, paper_kg: 40, glue_sup: 'Binder Chem Ltd', glue_kg: 15 });
  const rc = await flat(sp, '#pf-calc');
  check('2 Red resin with no hardener: Hardener KG —, Hardener/CBM N/A, Total 135.00 (80+15+40), Total/CBM 16.88', /HardenerKG—/.test(rc) && /Hardener\/CBMN\/A/.test(rc) && /TotalRMKG135\.00/.test(rc) && /TotalRM\/CBM16\.88/.test(rc), rc.slice(0, 300));
  const idB = await saveAndId(sp, '#pf-save'); const gB = t.ok('prod.resin.get', { entry_id: idB }, stores);
  check('2 Stored without any Hardener line; resin is the Red grade', mat(gB, 'Hardener').length === 0 && mat(gB, 'Resin')[0].rm_id === RED && gB.row.hardener_per_cbm == null && gB.row.total_rm_kg === 135);
  check('3 Paper stored as Duplex Board Co with the edited GSM 190 (the master is unchanged)', mat(gB, 'Paper')[0].supplier_name === 'Duplex Board Co' && String(mat(gB, 'Paper')[0].gsm) === '190' && snap(t, MASTER) === masterBefore);
  check('4 Glue stored against Binder Chem Ltd (Glue G2)', mat(gB, 'Glue')[0].supplier_name === 'Binder Chem Ltd' && mat(gB, 'Glue')[0].rm_id === GLUE2);
  t.ok('prod.resin.submit', { entry_id: idB }, stores); t.ok('prod.resin.verify', { entry_id: idB }, plan);
  check('2 + 8 Verified: Red resin, Duplex paper and Binder glue deducted; Hardener stock untouched', floor(RED) === b2.red - 80 && floor(PAPER2) === b2.paper2 - 40 && floor(GLUE2) === b2.glue2 - 15 && floor(HARD) === b2.hard, [floor(RED), floor(PAPER2), floor(GLUE2), floor(HARD)].join(','));

  // ---- 5. a genuine zero Hardener is stored as zero; a blank one is not stored at all ----
  await newForm(sp); await head(sp, { resin: DURA, block: 10, flute: 'E' }); await fillRm(sp, { resin_kg: 30, hard_kg: 0 });
  const idZ = await saveAndId(sp, '#pf-save'); const gZ = t.ok('prod.resin.get', { entry_id: idZ }, stores);
  check('5 Typed 0 Hardener is kept as a real zero line (kg_set) in the database', mat(gZ, 'Hardener').length === 1 && mat(gZ, 'Hardener')[0].kg === 0 && !!mat(gZ, 'Hardener')[0].kg_set, JSON.stringify(mat(gZ, 'Hardener')));
  check('5 …and the register shows 0.00 for it, Hardener / CBM N/A', gZ.row.hardener_kg === 0 && gZ.row.hardener_per_cbm == null && gZ.row.total_rm_kg === 30);
  t.ok('prod.resin.submit', { entry_id: idZ }, stores); const hs = floor(HARD); t.ok('prod.resin.verify', { entry_id: idZ }, plan);
  check('5 Verifying a zero line deducts nothing for it', floor(HARD) === hs && floor(DURA) === before.dura - 100 - 30);
  await sp.goto(s.url + '/exec#prod/resin'); await sp.waitForSelector('#pr-reg');
  // ---- negative value is refused with the field marked ----
  await newForm(sp); await head(sp, { resin: DURA, block: 10 }); await fillRm(sp, { resin_kg: -5 }); await sp.click('#pf-save'); await sp.waitForTimeout(500);
  check('Negative KG is refused by the server and the table cell is marked', (await sp.locator('.prr-rm .bad').count()) >= 1 && !(await sp.locator('#pf-sum').isHidden()));
  await sp.fill('.prr-rm [data-k="resin_kg"]', '5'); await sp.fill('[data-f="block_cbm"]', '0'); await sp.click('#pf-save'); await sp.waitForTimeout(500);
  check('Block CBM 0 is refused (must be more than 0)', (await sp.locator('.f.bad[data-field="block_cbm"]').count()) === 1);
  await sp.click('#pf-cancel'); await sp.waitForTimeout(200); if (await sp.locator('#cd-ok').count()) await sp.click('#cd-ok'); await sp.waitForTimeout(300);

  // ---- reports and exports carry the new metrics ----
  const rep = t.ok('prod.resin.report', { mode: 'custom', start: day(-6), end: day(0) }, stores);
  const rows = rep.rows || rep.entries || []; const rA = rows.filter((r) => r.entry_id === idA)[0];
  check('Report rows carry Hardener KG, Hardener/CBM, Total RM and Total/CBM', rA && rA.hardener_kg === 10 && rA.hardener_per_cbm === 0.8 && rA.total_rm_kg === 180 && rA.total_per_cbm === 14.4, JSON.stringify(rA && [rA.hardener_kg, rA.hardener_per_cbm, rA.total_rm_kg, rA.total_per_cbm]));
  await sp.goto(s.url + '/exec#prod/resin'); await sp.waitForSelector('#pr-reg'); await sp.click('#pr-tabs [data-t="custom"]'); await sp.fill('#pr-s', day(-6)); await sp.dispatchEvent('#pr-s', 'change'); await sp.fill('#pr-e', day(0)); await sp.dispatchEvent('#pr-e', 'change'); await sp.waitForTimeout(500);
  const [dl] = await Promise.all([sp.waitForEvent('download'), sp.click('#pr-exp').then(() => sp.click('[data-x="csv"]'))]); const csv = fs.readFileSync(await dl.path(), 'utf8');
  check('CSV export includes the Hardener / CBM column and the verified figures', /Hardener \/ CBM/.test(csv) && /Total RM/.test(csv) && csv.indexOf(idA) > 0);
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
