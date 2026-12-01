/* RM & Supplier Master (Phase 2) in the browser. node tests/rm-master-e2e.js [shots-dir] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { world } = require('./rmworld');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-rmmaster'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8173, { planning: false }), t = s.t, w = world(t);
  const c = t.gctx(); c.lock.run(() => { ['admin@vgs.test', 'store@vgs.test', 'view@vgs.test'].forEach((e) => { const u = c.repo.users.byEmail(e); u.must_change_password = false; c.repo.users.save(u); }); });
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, wd = 1440, ht = 900) => { const cx = await browser.newContext({ viewport: { width: wd, height: ht } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg; };
  const go = async (pg, h, sel) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(sel || '.rmm-kpis', { timeout: 8000 }); await pg.waitForTimeout(150); };
  const API = (a, p, tok) => t.ok(a, p, tok || w.admin);
  const pg = await open(w.admin); await go(pg, 'rm/master');

  // ---- main screen
  check('1 one screen, two internal tabs (not sidebar items)', (await pg.locator('.rmm-tabs [role=tab]').allInnerTexts()).map((x) => x.trim()).join('|') === 'Raw Materials|Suppliers' && (await pg.locator('#ng-rm a').count()) === 6);
  check('2 Raw Materials KPIs: Total / Active / Inactive', (await pg.locator('.rmm-k span:not(.rmm-ki)').allInnerTexts()).join('|') === 'Total Materials|Active Materials|Inactive Materials');
  const th = (await pg.locator('#mm-tbl thead th').allInnerTexts()).map((x) => x.trim().toLowerCase()).filter(Boolean);
  check('3 register columns', th.join('|') === 'material code|material name|category|specification / grade|unit|min. stock|linked suppliers|status|actions', th.join('|'));
  check('4 toolbar: search, category + status filter, Add Material, template, import, export', await pg.locator('#mm-q').count() && await pg.locator('#mm-cat').count() && await pg.locator('#mm-st').count() && await pg.locator('#mm-add').count() && await pg.locator('#mm-tpl').count() && await pg.locator('#mm-imp').count() && await pg.locator('#mm-exp').count());
  check('5 each row has View / Edit / Deactivate / Delete', (await pg.locator('#mm-tbl tbody tr').first().locator('.rmm-ib').count()) === 4);
  check('6 existing materials show a permanent code and keep their link counts', /RM-RES-0001/.test(await pg.locator('#mm-tbl').innerText()) && /1 Supplier/.test(await pg.locator('#mm-tbl').innerText()));
  await pg.fill('#mm-q', 'kraft'); await pg.waitForTimeout(300); check('7 search narrows the register', (await pg.locator('#mm-tbl tbody tr').count()) === 1);
  await pg.fill('#mm-q', ''); await pg.waitForTimeout(300);
  await pg.screenshot({ path: path.join(SHOTS, '1-materials.png') });

  // ---- add category from inside the drawer, then a paper variant
  await pg.click('#mm-add'); await pg.waitForSelector('.drawer');
  check('8 drawer: name, category, read-only code, spec, unit, min stock, status, suppliers', await pg.locator('.drawer [data-f=material_name]').count() && (await pg.locator('.drawer #f-code').getAttribute('readonly')) !== null && await pg.locator('.drawer [data-f=base_unit]').count() && await pg.locator('.drawer #ms-sup').count());
  const opts = await pg.locator('.drawer [data-f=category_id] option').allInnerTexts();
  check('9 category dropdown is dynamic and ends with "+ Add New Category"', opts.includes('Resin') && opts.includes('Chemicals & Additives') && opts[opts.length - 1] === '+ Add New Category', opts.join('|'));
  await pg.selectOption('.drawer [data-f=category_id]', '__new'); await pg.waitForSelector('.overlay .dialog'); await pg.fill('.overlay [data-f=category_name]', 'Safety Gear'); await pg.waitForTimeout(500);
  check('10 short code is suggested automatically', (await pg.inputValue('.overlay [data-f=short_code]')) === 'SAF');
  await pg.click('#cd-save'); await pg.waitForSelector('.overlay', { state: 'detached' }); await pg.waitForTimeout(700);
  check('11 new category is auto-selected and the code preview follows it', (await pg.locator('.drawer [data-f=category_id] option:checked').innerText()) === 'Safety Gear' && (await pg.inputValue('.drawer #f-code')) === 'RM-SAF-0001');
  await pg.selectOption('.drawer [data-f=category_id]', { label: 'Paper' }); await pg.waitForTimeout(300);
  check('12 Paper shows Brand + GSM and a Grade label; code preview = next paper code', !(await pg.locator('#paper-x').isHidden()) && /RM-PAP-0002/.test(await pg.inputValue('.drawer #f-code')));
  await pg.fill('.drawer [data-f=material_name]', 'YY Wet Curtain Paper'); await pg.fill('.drawer [data-f=brand]', 'YY'); await pg.fill('.drawer [data-f=gsm]', '93'); await pg.selectOption('.drawer [data-f=base_unit]', 'KG'); await pg.fill('.drawer [data-f=min_stock]', '500');
  await pg.click('.drawer .rmm-ms-b'); await pg.click('.drawer .rmm-opt >> nth=0'); await pg.click('.drawer .rmm-ms-b');
  await pg.screenshot({ path: path.join(SHOTS, '2-add-material.png') });
  const before = (await t.rows('RM_Master')).length;
  await pg.dblclick('#mf-save'); await pg.waitForSelector('.drawer', { state: 'detached' }); await pg.waitForTimeout(400);
  check('13 double-click on Save created exactly one material', (await t.rows('RM_Master')).length === before + 1);
  check('14 saved with backend-issued code, GSM in the label, linked supplier', /RM-PAP-0002/.test(await pg.locator('#mm-tbl').innerText()) && /93 GSM/.test(await pg.locator('#mm-tbl').innerText()));
  // second variant + duplicate refusal
  await pg.click('#mm-add'); await pg.waitForSelector('.drawer'); await pg.selectOption('.drawer [data-f=category_id]', { label: 'Paper' });
  await pg.fill('.drawer [data-f=material_name]', 'yy wet curtain paper'); await pg.fill('.drawer [data-f=brand]', 'yy'); await pg.fill('.drawer [data-f=gsm]', '93'); await pg.selectOption('.drawer [data-f=base_unit]', 'KG'); await pg.click('#mf-save'); await pg.waitForTimeout(400);
  check('15 identical variant is refused with the existing code named', /already exists as RM-PAP-0002/.test(await pg.locator('.drawer [data-field=material_name] .err').innerText()));
  await pg.fill('.drawer [data-f=gsm]', '90'); await pg.click('#mf-save'); await pg.waitForSelector('.drawer', { state: 'detached' }); await pg.waitForTimeout(300);
  check('16 90 GSM is a separate stock-keeping variant with its own code', /RM-PAP-0003/.test(await pg.locator('#mm-tbl').innerText()));

  // ---- edit / view / status / delete
  await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0003' }).locator('[data-edit]').click(); await pg.waitForSelector('.drawer');
  check('17 edit shows the permanent code (read-only)', (await pg.inputValue('.drawer #f-code')) === 'RM-PAP-0003');
  await pg.fill('.drawer [data-f=min_stock]', '750'); await pg.fill('.drawer [data-f=reason]', 'Raised minimum'); await pg.click('#mf-save'); await pg.waitForSelector('.drawer', { state: 'detached' }); await pg.waitForTimeout(300);
  check('18 edit saved (min stock 750)', /750/.test(await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0003' }).innerText()));
  await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0003' }).locator('[data-view]').first().click(); await pg.waitForSelector('.drawer #vw-h:not(:has-text("Loading"))', { timeout: 5000 });
  check('19 view drawer shows change history with the reason', /Raised minimum/.test(await pg.locator('.drawer').innerText()));
  await pg.click('#dr-x'); await pg.waitForTimeout(300);
  await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0003' }).locator('[data-tog]').click(); await pg.waitForSelector('.overlay'); await pg.fill('#rs-t', 'Season over'); await pg.click('#rs-ok'); await pg.waitForTimeout(500);
  check('20 deactivate asks for a reason and flips the status', /Inactive/.test(await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0003' }).innerText()));
  await pg.selectOption('#mm-st', 'Inactive'); await pg.waitForTimeout(250); check('21 status filter works', (await pg.locator('#mm-tbl tbody tr').count()) === 1); await pg.selectOption('#mm-st', ''); await pg.waitForTimeout(250);
  // bulk
  await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0003' }).locator('.bd-cb').check(); await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0002' }).locator('.bd-cb').check();
  check('22 bulk bar appears with count, Deactivate, Delete, Clear', /2 Materials Selected/.test(await pg.locator('#mm-bar').innerText()) && await pg.locator('#mm-bdeact').count() && await pg.locator('#mm-bdel').count() && await pg.locator('#mm-bclear').count());
  await pg.click('#mm-bdel'); await pg.waitForSelector('.overlay'); check('23 delete lists the selected records and needs a reason', (await pg.locator('.overlay .bd-li').count()) === 2 && /RM-PAP-0002/.test(await pg.locator('.overlay').innerText()));
  await pg.click('.overlay [data-close]'); await pg.click('#mm-bclear'); check('24 Clear Selection empties the selection', await pg.locator('#mm-bar').isHidden());
  await pg.locator('#mm-tbl tr', { hasText: 'RM-PAP-0003' }).locator('[data-del]').click(); await pg.waitForSelector('.overlay'); await pg.fill('#rs-t', 'Entered twice'); await pg.click('#rs-ok'); await pg.waitForTimeout(600);
  check('25 soft delete removes it from the register but the row is kept in the sheet', !/RM-PAP-0003/.test(await pg.locator('#mm-tbl').innerText()) && t.rows('RM_Master').some((r) => r.includes('RM-PAP-0003')));
  await pg.locator('#mm-tbl tr', { hasText: 'RM-RES-0001' }).locator('[data-del]').click(); await pg.waitForSelector('.overlay'); await pg.fill('#rs-t', 'Try delete with stock'); await pg.click('#rs-ok'); await pg.waitForTimeout(600);
  check('26 a material with stock on hand cannot be deleted', /RM-RES-0001/.test(await pg.locator('#mm-tbl').innerText()));

  // ---- suppliers
  await pg.click('#rmm-t-suppliers'); await pg.waitForSelector('#sp-add');
  check('27 Suppliers KPIs + columns', (await pg.locator('.rmm-k span:not(.rmm-ki)').allInnerTexts()).join('|') === 'Total Suppliers|Active Suppliers|Inactive Suppliers' && (await pg.locator('#sp-tbl thead th').allInnerTexts()).map((x) => x.trim().toLowerCase()).filter(Boolean).join('|') === 'supplier code|supplier name|materials supplied|contact person|phone|gstin|city|status|actions');
  await pg.click('#sp-add'); await pg.waitForSelector('.drawer'); check('28 Additional Details is collapsed by default', !(await pg.locator('#sf-more').evaluate((e) => e.open)));
  await pg.fill('.drawer [data-f=supplier_name]', 'Bondex Adhesives'); await pg.click('#sf-more summary'); await pg.fill('.drawer [data-f=phone]', '12'); await pg.fill('.drawer [data-f=email]', 'bad'); await pg.click('#sf-save'); await pg.waitForTimeout(400);
  check('29 bad phone / email are refused next to the fields', /valid/i.test(await pg.locator('.drawer [data-field=phone] .err').innerText()) && /valid/i.test(await pg.locator('.drawer [data-field=email] .err').innerText()));
  await pg.fill('.drawer [data-f=phone]', '98980 55667'); await pg.fill('.drawer [data-f=email]', 'sales@bondex.example'); await pg.fill('.drawer [data-f=gstin]', '27AAPFU0939F1ZV'); await pg.fill('.drawer [data-f=city]', 'Surat'); await pg.selectOption('.drawer [data-f=payment_terms]', '30 days');
  await pg.click('.drawer .rmm-ms-b'); await pg.locator('.drawer .rmm-opt', { hasText: 'RM-GLU-0001' }).click(); await pg.locator('.drawer .rmm-opt', { hasText: 'RM-RES-0001' }).click(); await pg.click('.drawer .rmm-ms-b');
  await pg.screenshot({ path: path.join(SHOTS, '3-add-supplier.png') });
  await pg.click('#sf-save'); await pg.waitForSelector('.drawer', { state: 'detached' }); await pg.waitForTimeout(400);
  check('30 supplier saved with auto code and two linked materials', /SUP-0003/.test(await pg.locator('#sp-tbl').innerText()) && /\(2\)/.test(await pg.locator('#sp-tbl tr', { hasText: 'SUP-0003' }).innerText()));
  await pg.click('#sp-add'); await pg.waitForSelector('.drawer'); await pg.fill('.drawer [data-f=supplier_name]', 'Bondex Two'); await pg.click('#sf-more summary'); await pg.fill('.drawer [data-f=gstin]', '27AAPFU0939F1ZV'); await pg.click('#sf-save'); await pg.waitForSelector('.overlay');
  check('31 same GSTIN asks whether it is a different branch (no silent duplicate)', /different branch/i.test(await pg.locator('.overlay').innerText()));
  await pg.click('.overlay [data-close]'); await pg.click('#dr-x'); await pg.waitForTimeout(300); if (await pg.locator('.overlay').count()) { await pg.locator('.overlay button', { hasText: /Discard/ }).click().catch(() => {}); }
  await pg.waitForTimeout(300);
  await pg.selectOption('#sp-mat', { index: 1 }); await pg.waitForTimeout(250); check('32 material filter narrows suppliers', (await pg.locator('#sp-tbl tbody tr').count()) >= 1); await pg.selectOption('#sp-mat', '');

  // ---- export (Excel download is captured, not saved) + import through the file chooser
  await pg.evaluate(() => { window.__xl = []; window.fgsXlsx = (name, sheets) => { window.__xl.push({ name, sheets }); }; });
  await pg.click('#sp-exp'); await pg.waitForTimeout(500);
  const ex = await pg.evaluate(() => window.__xl[0]);
  check('33 Export Excel sends the filtered register with the right columns', ex && ex.sheets[0].rows[0].map((x) => x.v).join('|').startsWith('Supplier Code|Supplier Name') && ex.sheets[0].rows.length >= 3, ex && ex.sheets[0].rows[0].map((x) => x.v).join('|'));
  await pg.click('#sp-tpl'); const tp = await pg.evaluate(() => window.__xl[1]); check('34 template has headers + instructions', tp && tp.sheets[0].rows[0].length >= 10 && tp.sheets[1].name === 'Instructions');
  await pg.click('#rmm-t-materials'); await pg.waitForSelector('#mm-imp'); await pg.click('#mm-imp'); await pg.waitForSelector('#ri-file');
  const csv = 'Material Name,Category,Specification / Grade,GSM,Unit,Minimum Stock,Material Code (ignored)\nCartons 5-ply,Packing Material,Std,,Boxes,100,RM-HACK-1\nCartons 5-ply,Packing Material,Std,,Boxes,100,\nMystery,Nope,,,KG,,\nResin Flexi,Resin,Flexi,,KG,200,\n';
  await pg.setInputFiles('#ri-file', { name: 'mats.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }); await pg.waitForSelector('#ri-go', { timeout: 6000 });
  const pv = await pg.locator('.overlay .row').first().innerText();
  check('35 import preview counts valid / duplicate / invalid before anything is saved', /2 valid/.test(pv) && /1 duplicate/.test(pv) && /1 invalid/.test(pv), pv.replace(/\s+/g, ' '));
  check('36 nothing saved before confirm', !t.rows('RM_Master').some((r) => r.includes('Cartons 5-ply')));
  await pg.click('#ri-go'); await pg.waitForSelector('#ri-ok'); check('37 import result reports imported + skipped', /2 materials imported/.test(await pg.locator('.overlay .banner').innerText()) && (await pg.locator('#ri-err').count()) === 1);
  await pg.click('#ri-ok'); await pg.waitForTimeout(500);
  const imp = t.rows('RM_Master').find((r) => r.includes('Cartons 5-ply')); check('38 imported row got a server-issued code (file code ignored)', imp && !imp.includes('RM-HACK-1') && imp.some((x) => /^RM-PAC-0001$/.test(x)));

  // ---- Settings → Masters & Dropdowns
  await go(pg, 'settings', '.set-home'); check('39 Settings has Masters & Dropdowns', /Masters & Dropdowns/.test(await pg.locator('.set-home').innerText()));
  await go(pg, 'settings/masters', '#mc-add');
  const crow = await pg.locator('table.t tbody tr').allInnerTexts(); check('40 category table lists defaults + the new one with next code', crow.length >= 10 && crow.some((x) => /Safety Gear/.test(x) && /RM-SAF-0001/.test(x)));
  await pg.locator('table.t tr', { hasText: 'Packing Material' }).locator('[data-ce]').click(); await pg.waitForSelector('.overlay');
  await pg.fill('.overlay [data-f=category_name]', 'Packaging Items'); await pg.fill('.overlay [data-f=reason]', 'Naming'); await pg.click('#cd-save'); await pg.waitForTimeout(600);
  check('41 rename keeps short code and existing codes', /Packaging Items/.test(await pg.locator('table.t').innerText()) && /RM-PAC-0002/.test(await pg.locator('table.t tr', { hasText: 'Packaging Items' }).innerText()));
  await pg.locator('table.t tr', { hasText: 'Packaging Items' }).locator('[data-rv]').click(); await pg.waitForSelector('.overlay'); check('42 review linked materials shows the old code', /RM-PAC-0001/.test(await pg.locator('.overlay').innerText())); await pg.click('.overlay [data-close]');
  await pg.screenshot({ path: path.join(SHOTS, '4-categories.png') });

  // ---- Resin Production offers the master options
  API('rm.mst.list'); const g = API('rm.mat.save', { request_id: 'rg1', material: { material_name: 'Glue', specification: 'Ultra Bond', category_id: API('rm.mst.list').categories.find((x) => x.category_name === 'Glue').category_id, base_unit: 'KG' }, supplier_ids: [API('rm.sup.save', { request_id: 'rgs1', supplier: { supplier_name: 'Ultra Glue Co' } }).supplier_id] });
  await go(pg, 'prod/resin', '#pr-new'); await pg.click('#pr-new'); await pg.waitForSelector('.drawer');
  check('43 Resin entry form offers the new master Glue (via its linked supplier) (no Colour field, form unchanged)', /Ultra Glue Co/.test(await pg.locator('.drawer').innerHTML()) && !/data-grp="Colour"/.test(await pg.locator('.drawer').innerHTML()));
  API('rm.mat.status', { ids: [g.rm_id], status: 'Inactive', reason: 'not used', confirm: true }); await go(pg, 'prod/resin', '#pr-new');
  await pg.click('#pr-new'); await pg.waitForSelector('.drawer'); check('44 deactivated Glue disappears from the Resin form', !/Ultra Glue Co/.test(await pg.locator('.drawer').innerHTML()));

  // ---- permissions: view-only user sees the data, no write controls; backend still refuses
  const vp = await open(w.view); await go(vp, 'rm/master');
  check('45 view-only user: no Add / Import / row Edit / Delete', (await vp.locator('#mm-add').count()) === 0 && (await vp.locator('#mm-imp').count()) === 0 && (await vp.locator('#mm-tbl [data-edit]').count()) === 0 && (await vp.locator('#mm-tbl [data-del]').count()) === 0 && (await vp.locator('#mm-exp').count()) === 1);
  const sp = await open(w.stores); await go(sp, 'rm/master'); check('46 Stores user: can add materials, cannot delete', (await sp.locator('#mm-add').count()) === 1 && (await sp.locator('#mm-tbl [data-del]').count()) === 0);
  const nm = await open(w.view); await go(nm, 'settings/masters', '.set-body'); check('47 a user without the Categories permission cannot open the category page', (await nm.locator('#mc-add').count()) === 0);
  await go(pg, 'rm/master'); await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(300);
  check('48 phone width: no horizontal page scroll', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
  check('49 no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  const pass = results.filter(Boolean).length; console.log('\n' + pass + ' pass, ' + (results.length - pass) + ' fail');
  await browser.close(); s.close && s.close(); process.exit(pass === results.length ? 0 : 2);
})();
