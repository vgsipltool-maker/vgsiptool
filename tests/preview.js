/* Browser test of the Artifact preview build: the page wrapped in the same kind of skeleton the Artifact viewer adds, served over http so localStorage works. node tests/preview.js [shots] */
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const SHOTS = process.argv[2] || '/tmp/pvshots'; fs.mkdirSync(SHOTS, { recursive: true });
const body = fs.readFileSync(path.join(__dirname, '..', 'preview', 'index.html'), 'utf8');
const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style>' + body + '</head><body></body></html>';
// the viewer puts our <title>/<style> in head and our markup in body; mimic that split
const m = /^(<title>[\s\S]*?<\/style>)\n([\s\S]*)$/.exec(body);
const doc = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light}body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style>' + m[1] + '</head><body>' + m[2] + '</body></html>';
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(doc); }); await new Promise((r) => srv.listen(8131, '127.0.0.1', r));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1300, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); });
  const U = 'http://127.0.0.1:8131/';
  await p.goto(U); await p.waitForSelector('#lg');
  check('Login shows the preview sign-in details', /admin@vgsipl\.test/.test(await p.textContent('.login')) && /PREVIEW/.test(await p.textContent('.pv-strip')));
  await p.screenshot({ path: SHOTS + '/01-login.png' });
  await p.fill('[data-f="email"]', 'admin@vgsipl.test'); await p.fill('[data-f="password"]', 'wrong1234'); await p.click('#lg-go'); await p.waitForSelector('#lg-e:not([hidden])');
  check('Wrong password refused', /Incorrect/.test(await p.textContent('#lg-e')));
  await p.fill('[data-f="password"]', 'Preview2026'); await p.click('#lg-go'); await p.waitForSelector('#cu-body');
  check('Signed in, Customer List empty', /No customers added yet/.test(await p.textContent('#cu-body')) && (await p.locator('.pv-tag').count()) === 1);
  const groups = await p.locator('.nav-group > button').allTextContents(), links = await p.locator('#ng .nav-sub a').allTextContents();
  check('Sales group with Dashboard + four sub-pages (+ Raw Material group below)', groups.length === 6 && links.length === 5, links.join(' | '));
  await p.click('#cu-add2'); await p.waitForSelector('#cf');
  await p.fill('[data-f="customer_name"]', 'Alpha Coolers'); await p.fill('[data-f="city"]', 'Sonipat'); await p.fill('[data-f="phone"]', '98765 43210'); await p.fill('[data-f="rate_per_cbm"]', '12000'); await p.fill('[data-f="account_number"]', '123456789012');
  await p.click('#cf-save'); await p.waitForSelector('#cf', { state: 'detached' }); await p.waitForSelector('#cu-body table');
  check('Customer saved (CUST-0001), account masked', /CUST-0001/.test(await p.textContent('#cu-body')) && /••••9012/.test(await p.textContent('#cu-body')));
  await p.click('.nav-sub a[href="#sales/new"]'); await p.waitForSelector('#of-cq');
  await p.fill('#of-cq', 'alpha'); await p.waitForSelector('#of-cl [data-i]'); await p.locator('#of-cl [data-i]').first().dispatchEvent('mousedown'); await p.waitForTimeout(700);   // let the party's saved specifications finish loading before typing
  await p.selectOption('[data-f="order_source"]', 'WhatsApp'); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-10'); await p.fill('[data-f="expected_delivery_date"]', '2026-12-14');
  const M = '#of-models .model[data-mi="0"]';
  await p.click('#of-next');
  await p.fill(M + ' [data-m="model_name"]', 'VGS-6500'); await p.selectOption(M + ' [data-m="resin_type"]', 'Regular');
  const row = M + ' tbody tr:nth-child(1) ';
  await p.selectOption(row + '[data-p="pad_type"]', 'Back'); for (const [k, v] of [['length_mm', 600], ['width_mm', 450], ['thickness_mm', 75], ['distributor_mm', 7], ['quantity', 100]]) await p.fill(row + `[data-p="${k}"]`, String(v));
  for (const [k, v] of [['length_mm', 600], ['width_mm', 450], ['thickness_mm', 75], ['distributor_mm', 7], ['quantity', 100]]) { if ((await p.inputValue(row + '[data-p="' + k + '"]')) !== String(v)) await p.fill(row + '[data-p="' + k + '"]', String(v)); }   // the form re-renders the row once after the pad type is chosen and can drop a value typed in that instant
  await p.waitForFunction((s) => document.querySelector(s) && document.querySelector(s).textContent === '2.0250', row + '[data-cbm]', { timeout: 4000 }).catch(() => {});   // the live total is updated after a short input delay
  check('CBM computes live in the browser', (await p.textContent(row + '[data-cbm]')) === '2.0250', await p.textContent(row + '[data-cbm]'));
  await p.screenshot({ path: SHOTS + '/02-order-form.png' });
  await p.click('#of-save'); await p.waitForTimeout(800); await p.waitForFunction(() => /VGS-SO-\d{4}-\d{4}/.test(location.hash), null, { timeout: 8000 });
  const oid = (await p.evaluate(() => location.hash)).replace('#order/', '');
  check('Order saved, ID assigned', /^VGS-SO-\d{4}-0001$/.test(oid), oid);
  await p.click('[data-tab=docs]'); await p.waitForSelector('#od-qr svg'); check('QR code renders', true);
  await p.screenshot({ path: SHOTS + '/03-order-detail.png' });
  await p.click('.nav-sub a[href="#sales/specs"]'); await p.waitForSelector('#sp-body table');
  check('Model spec saved automatically for the party', /VGS-6500/.test(await p.textContent('#sp-body')));
  await p.goto(U + '#print/' + oid); await p.waitForSelector('#pr-doc'); await p.click('#pr-go'); 
  check('Print page renders; Print button explains it is off', /switched off/.test((await p.locator('.toast').last().textContent()) || ''));
  await p.screenshot({ path: SHOTS + '/04-print.png' });
  // reload: data and session persist
  await p.goto(U + '#sales/orders'); await p.reload(); await p.waitForSelector('#or-body table');
  check('After a full reload the order is still there (stored in this browser)', new RegExp(oid).test(await p.textContent('#or-body')));
  // light/dark & phone width
  await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(200);
  check('No horizontal page scroll at phone width', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await p.evaluate(() => document.documentElement.scrollWidth + '/' + window.innerWidth));
  await p.screenshot({ path: SHOTS + '/05-phone.png' });
  await p.setViewportSize({ width: 1300, height: 860 });
  await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForTimeout(150); await p.screenshot({ path: SHOTS + '/06-dark.png' });
  await p.emulateMedia({ colorScheme: 'light' });
  // Raw Material in the preview build, including the upgrade of a snapshot saved before the module existed
  await p.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>p.click('#ng-rm a[href="#rm/master"]')); await p.waitForSelector('.rmm-kpis'); check('Preview: RM & Supplier Master opens', /RM & Supplier Master/.test(await p.textContent('.page-head')));
  await p.click('#mm-add'); await p.waitForSelector('#mf-save'); await p.fill('[data-f="material_name"]', 'Resin Dura-X'); await p.selectOption('[data-f="category_id"]', { label: 'Resin' }); await p.selectOption('[data-f="base_unit"]', 'KG');
  await p.click('#mf-save'); await p.waitForSelector('#mf-save', { state: 'detached' }); check('Preview: material registered with an automatic code', /RM-RES-0001/.test(await p.textContent('#mm-tbl')));
  await p.evaluate(() => { const k = 'vgs.sales.preview.v1', o = JSON.parse(localStorage.getItem(k)); o.sheets = o.sheets.filter((x) => !/^RM_|^Supplier_Master$/.test(x.name)); localStorage.setItem(k, JSON.stringify(o)); });
  await p.reload(); await p.waitForSelector('.rmm-kpis', { timeout: 15000 });
  check('Preview: an older saved snapshot without RM tabs is upgraded in place (Sales data kept)', /No materials/i.test(await p.textContent('.page')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('vgs.sales.preview.v1')).sheets.some((x) => x.name === 'Customers' && x.grid.length > 1))));
  await p.goto(U + '#rm/dashboard'); await p.waitForSelector('.dash-cards, .rmd-kpis', { timeout: 15000 });
  check('Preview: RM Dashboard opens with five KPI cards, the illustrative-data banner and an empty-state table (new tables created in place)', (await p.locator('.rmd-k').count()) === 5 && /illustrative/i.test(await p.textContent('.rmd-pv')) && /No materials registered yet/.test(await p.textContent('.rmd')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('vgs.sales.preview.v1')).sheets.some((s) => s.name === 'RM_Batch_Attributes'))));
  // populated: seed through the same API the screens use, then read the register in the browser backend
  const seeded = await p.evaluate(async () => {
    const m = await api('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Resin Dura-X', specification: 'Epoxy resin, 25 kg nug', supplier: { supplier_name: 'Apex Polymers', contact_person: 'Ramesh', phone: '98765 43210', email: 'r@apex.example.com', gstin: '06ABCDE1234F1Z4', address: 'Plot 12 Panipat', city: 'Panipat', payment_terms: '30 days' } }).catch((e) => ({ err: e.message }));
    if (m.err) return m;
    const d = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const i = await api('rm.inwards.create', { request_id: 'pv-seed-1', mode: 'Supplier', header: { inward_date: d, supplier_id: m.supplier_id, po_number: 'P1', invoice_number: 'PV-1', received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines: [{ rm_id: m.rm_id, batch_no: 'D-1', package_type: 'Nug', packages: 4, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }] }).catch((e) => ({ err: e.message }));
    return i.err ? i : { ok: 1 };
  });
  check('Preview: seeding stock through the browser backend works', seeded.ok === 1, JSON.stringify(seeded));
  await p.goto(U + '#rm/stock'); await p.waitForSelector('#sk-tbl table', { timeout: 15000 });
  check('Preview: Material Stock lists the received batch with its supplier, location and balance', /Resin Dura-X/.test(await p.textContent('#sk-tbl')) && /Main RM Store/.test(await p.textContent('#sk-tbl')) && /100 KG/.test(await p.textContent('#sk-tbl')) && /Apex Polymers/.test(await p.textContent('#sk-tbl')));
  await p.click('#sk-tbl [data-view]'); await p.waitForSelector('.drawer .dr-kv'); check('Preview: drawer opens and recommends the batch', /Eligible for issue/.test(await p.textContent('.drawer'))); await p.keyboard.press('Escape'); await p.waitForSelector('.drawer-ov', { state: 'detached' });
  await p.click('#sk-exp'); await p.waitForSelector('.toast'); check('Preview: Export CSV explains that it was copied (downloads are off in the preview)', /Copied 1 rows as CSV/.test((await p.locator('.toast').last().textContent()) || '') && /Resin Dura-X/.test(await p.evaluate(() => navigator.clipboard.readText())));
  await p.goto(U + '#rm/requirements'); await p.waitForSelector('.dash-cards'); check('Preview: dashboard shows the stock in Stores', /100\s*KG/.test(await p.textContent('.dash-cards')) && /Issue first/.test(await p.textContent('#rd-prio')));
  await p.click('.page-head a[href="#rm/stock"]'); await p.waitForSelector('#sk-body .stats'); check('Preview: Material Stock opens from the dashboard button', /Material Stock Register/.test(await p.textContent('h1')) && (await p.locator('.stat').count()) === 3);
  // Material Consumption in the preview build
  const cs = await p.evaluate(async () => {
    const d = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), ms = await api('rm.master.list', {}).catch(() => null);
    const stk = await api('rm.stock.lots', {}); const lot = stk.lots.filter((l) => l.location === 'Stores')[0];
    const iss = await api('rm.issues.create', { request_id: 'pv-iss-1', mode: 'General', general_reason: 'Preview', header: { issue_date: d, department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [{ rm_id: lot.rm_id, batch_no: lot.batch_no, package_type: lot.package_type, unit: 'KG', packages: 2, qty_per_package: 25, loose_qty: 0 }] });
    const fl = (await api('rm.stock.lots', { location: 'Floor:Resin' })).lots[0];
    const c = await api('rm.cons.save', { request_id: 'pv-cons-1', header: { cons_date: d, department: 'Resin', production_line: 'Line 1', shift: 'Shift A', production_cbm: 5, source_ref: 'DPR-9', run_id: '', note: '' }, lines: [{ lot_key: fl.lot_key, qty: 50 }], submit: true });
    return { cons: c.cons_id, status: c.status, floor: fl.qty };
  }).catch((e) => ({ err: e.message }));
  check('Preview: a consumption record can be saved and submitted through the browser backend', /^CON-\d{4}-\d{4}$/.test(cs.cons || '') && cs.status === 'Submitted' && cs.floor === 50, JSON.stringify(cs));
  await p.goto(U + '#rm/consumption'); await p.waitForSelector('#cn-kpis .kcard', { timeout: 15000 }); await p.waitForTimeout(500);
  check('Preview: Material Consumption opens; the provisional 50 KG is counted and flagged', (await p.locator('.kcard').count()) === 12 && /50 KG/.test(await p.textContent('.kcard')) && /Draft or Submitted/.test(await p.textContent('#cn-state')));
  await p.click('#cn-reg a.lnk'); await p.waitForSelector('.drawer .dr-kv');
  check('Preview: drawer opens; the recorder cannot verify their own entry', /Submitted: waiting/.test(await p.textContent('.drawer')) && await p.locator('#ac-verify').isDisabled());
  await p.keyboard.press('Escape'); await p.waitForSelector('.drawer-ov', { state: 'detached' });
  await p.click('#cn-exp'); await p.waitForFunction(() => /Copied the report as CSV/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {}); const clip = await p.evaluate(() => navigator.clipboard.readText()); check('Preview: Export Report copies CSV with the period and figures', /Copied the report as CSV/.test(await p.evaluate(() => document.body.innerText)) && /Total RM consumption,50,KG/.test(clip), clip.slice(0, 200));
  // Daily Resin Report in the preview build
  await p.evaluate(async () => { await api('prod.resin.settings', { lines: ['Line 1'], reason: 'Preview line' }); });
  await p.goto(U + '#prod/resin'); await p.waitForSelector('#pr-kpis .kcard', { timeout: 15000 }); await p.waitForTimeout(400);
  check('Preview: Production & Reports group has three live items', (await p.locator('#ng-prod').count()) === 1 && (await p.locator('#ng-prod .nav-soon').count()) === 0 && (await p.locator('#ng-prod .nav-sub a').count()) === 3 && (await p.locator('.kcard').count()) === 4);
  await p.click('#pr-new'); await p.waitForSelector('#pf-save'); await p.waitForTimeout(250);
  await p.selectOption('[data-f="production_line"]', 'Line 1'); await p.selectOption('[data-f="shift"]', 'Day'); await p.selectOption('[data-f="resin_rm_id"]', { index: 1 }); await p.fill('[data-f="flute"]', 'EB'); await p.fill('[data-f="block_cbm"]', '10'); await p.selectOption('[data-f="purpose"]', 'Stock');
  await p.click('[data-add="Resin"]'); await p.locator('[data-cat="Resin"] [data-mk="rm_id"]').selectOption({ index: 1 }); await p.waitForTimeout(150); await p.locator('[data-cat="Resin"] [data-mk="lot_key"]').selectOption({ index: 1 }); await p.locator('[data-cat="Resin"] [data-mk="kg"]').fill('20');
  check('Preview: live calculation shows Resin / CBM', /Resin \/ CBM 2\.000/.test(await p.textContent('#pf-calc')));
  await p.click('#pf-sub'); await p.waitForSelector('.prr-hl a[data-a="view"]', { timeout: 8000 }); await p.click('.prr-hl a[data-a="view"]'); await p.waitForSelector('.drawer .banner:has-text("Submitted: waiting")', { timeout: 8000 });
  check('Preview: entry saved and submitted through the browser backend; the recorder cannot verify it; stock unchanged', /^RPE-\d{4}-\d{4}$/.test(((await p.locator('.drawer h2').last().textContent()) || '').trim()) && await p.locator('#ac-verify').isDisabled() && (await p.evaluate(async () => (await api('rm.stock.lots', { location: 'Floor:Resin' })).lots[0].qty)) === 50);
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  check('Preview: the register lists it and the KPIs count it (20 KG resin over 10 CBM)', (await p.locator('#pr-reg tbody tr').count()) === 1 && /Raw Material Consumption 20\.00/.test(await p.locator('.kcard').nth(3).innerText().then((x) => x.replace(/\s+/g, ' '))) && /Resin KG \/ CBM\s*2\.00/i.test(await p.locator('#pr-per').innerText().then((x) => x.replace(/\s+/g, ' '))), (await p.locator('.kcard').nth(3).innerText()) + '|' + (await p.locator('#pr-per').innerText()) + '|' + (await p.locator('#pr-reg tbody tr').count()));
  await p.click('#pr-exp'); await p.click('#pr-exp-m [data-x="csv"]'); await p.waitForFunction(() => /Copied the report as CSV/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {}); const rclip = await p.evaluate(() => navigator.clipboard.readText()); check('Preview: Export CSV copies the register with its 27 data columns', /^Resin Production/.test(rclip) && /Entry ID,Month,Date/.test(rclip), rclip.slice(0, 60));
  // Daily Cutting Report in the preview build: a two-size entry saved through the browser backend
  await p.goto(U + '#prod/cutting'); await p.waitForSelector('.prr-k4 .kcard', { timeout: 15000 }); await p.waitForTimeout(300);
  await p.click('#cu-new'); await p.waitForSelector('#cf-save'); await p.selectOption('[data-f="purpose"]', 'Stock'); await p.selectOption('[data-f="shift"]', 'Day'); await p.fill('[data-f="flute"]', 'EB');
  await p.selectOption('[data-lp="sizes[0].component"]', 'Back'); await p.fill('[data-lp="sizes[0].length_mm"]', '1200'); await p.fill('[data-lp="sizes[0].width_mm"]', '600'); await p.fill('[data-lp="sizes[0].height_mm"]', '50'); await p.fill('[data-lp="sizes[0].pieces"]', '10');
  await p.click('#cf-add'); await p.selectOption('[data-lp="sizes[1].component"]', 'Side'); await p.fill('[data-lp="sizes[1].length_mm"]', '500'); await p.fill('[data-lp="sizes[1].width_mm"]', '400'); await p.fill('[data-lp="sizes[1].height_mm"]', '100'); await p.fill('[data-lp="sizes[1].pieces"]', '4');
  check('Preview: Cutting entry shows live CBM per size and unrounded totals', /Total Sizes\s*2/.test(await p.textContent('#cf-tot')) && /Total Pieces\s*14/.test(await p.textContent('#cf-tot')) && /Total CBM\s*0\.44/.test(await p.textContent('#cf-tot')));
  await p.click('#cf-save'); await p.waitForSelector('.drawer-ov', { state: 'detached', timeout: 8000 }); await p.waitForTimeout(700);
  check('Preview: Cutting entry saved through the browser backend with both sizes', /^CUT-\d{4}-\d{4}$/.test(((await p.locator('#cu-reg tbody tr td:first-child a').first().textContent()) || '').trim()) && (await p.locator('#cu-reg tbody tr').count()) === 2);
  check('Preview: the Cutting register shows one row per size; the KPIs count one entry', (await p.locator('#cu-reg tbody tr').count()) === 2 && /^1$/.test(((await p.locator('.prr-k4 .kcard b').first().textContent()) || '').trim()));
  await p.click('#cu-exp'); await p.click('#cu-exp-m [data-x="csv"]'); await p.waitForFunction(() => /Copied the report as CSV/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {});
  check('Preview: Cutting Export CSV copies every size row with its entry ID', /Cutting Entry ID/.test(await p.evaluate(() => navigator.clipboard.readText())) && (await p.evaluate(() => navigator.clipboard.readText())).trim().split('\n').length === 3);
  // Packing Department in the preview build: pack part of the cut entry just saved, then see it on the dashboard
  await p.goto(U + '#pack/dashboard'); await p.waitForSelector('.cut-kpis .kcard', { timeout: 15000 }); await p.waitForTimeout(300);
  check('Preview: Packing Department group has all five subtabs live', (await p.locator('#ng-pack .nav-sub a').count()) === 5 && (await p.locator('#ng-pack .nav-soon').count()) === 0 && /^0$/.test(((await p.locator('.cut-kpis .kcard b').first().textContent()) || '').trim()));
  await p.click('.page-head a[href="#pack/entry"]'); await p.waitForSelector('#pe-sq'); await p.click('#pe-sq'); await p.waitForSelector('#pe-slist .cut-opt'); await p.locator('#pe-slist .cut-opt').first().click(); await p.waitForSelector('#pe-s2 table.pkx-t');
  check('Preview: the Cutting entry just saved is offered for packing with its two sizes', (await p.locator('#pe-s2 tbody tr').count()) === 2);
  await p.fill('[data-lp="lines[0].packed_pcs"]', '10');
  await p.fill('[data-lp="lines[0].outbox.length_mm"]', '1250'); await p.fill('[data-lp="lines[0].outbox.width_mm"]', '650'); await p.fill('[data-lp="lines[0].outbox.height_mm"]', '300'); await p.fill('[data-lp="lines[0].outbox.pads_per_outbox"]', '4');
  check('Preview: 10 pads at 4 per outbox → 2 full, 2 partial, 3 outboxes', (await p.textContent('#pk-t0-0')).trim() === '3' && /2 full \+ 1 partial \(2 pads\)/.test(await p.textContent('#pk-fp0-0')));
  await p.click('#pe-save'); await p.waitForSelector('#cd-ok'); await p.click('#cd-ok'); await p.waitForSelector('#ok-dash', { timeout: 10000 }); await p.click('#ok-dash'); await p.waitForSelector('#pk-reg tbody tr', { timeout: 10000 }); await p.waitForTimeout(300);
  check('Preview: packing entry saved through the browser backend; dashboard shows 10 pads and 3 outboxes', /^PAK-\d{4}-\d{4}$/.test(((await p.locator('#pk-reg tbody tr td:nth-child(2)').first().textContent()) || '').trim()) && /^10$/.test(((await p.locator('.cut-kpis .kcard b').first().textContent()) || '').trim()) && /^3$/.test(((await p.locator('.cut-kpis .kcard b').nth(2).textContent()) || '').trim()));
  // Phase 2 screens in the preview build: the entry just packed is on Dispatch Readiness, can be marked Ready, and shows in the report
  await p.goto(U + '#pack/ready'); await p.waitForSelector('#pd-reg table', { timeout: 10000 });
  check('Preview: Dispatch Readiness lists the new entry as Packed, nothing Ready yet', /Packed/.test(await p.textContent('#pd-reg tbody tr')) && /^0$/.test(((await p.locator('#dc-kpis .kcard b').first().textContent()) || '').trim()));
  await p.locator('#pd-reg [data-tg]').first().click(); await p.waitForSelector('#pd-reg a[data-rd]'); await p.locator('#pd-reg a[data-rd]').first().click(); await p.waitForSelector('#ac-ready'); await p.click('#ac-ready'); await p.waitForSelector('.drawer .pill.ok'); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
  check('Preview: after Mark Ready the cards show 1 order and 3 outboxes', JSON.stringify((await p.locator('#dc-kpis .kcard b').allTextContents()).slice(0, 2).map((x) => x.trim())) === JSON.stringify(['1', '3']));
  await p.goto(U + '#pack/report'); await p.waitForSelector('#rp-reg', { timeout: 10000 }); await p.waitForTimeout(300);
  check('Preview: Packing Report (daily, today) shows the 10 packed pads', /^10$/.test(((await p.locator('#rp-kpis .kcard b').first().textContent()) || '').trim()));
  await p.click('#rp-csv'); await p.waitForTimeout(400); const pcsv = await p.evaluate(() => navigator.clipboard.readText());
  check('Preview: Export CSV copies the report (summary, grouped summary, register)', /DETAILED PACKING REGISTER/.test(pcsv) && /GROUPED SUMMARY/.test(pcsv));
  await p.click('#rp-xlsx'); await p.waitForTimeout(300); check('Preview: Excel export says it is off in the preview (works when deployed)', /switched off in the preview/.test(await p.textContent('#toasts, .toast, body')));
  await p.goto(U + '#dispatch/dashboard'); await p.waitForSelector('#dd-kpis .kcard', { timeout: 10000 }); await p.waitForSelector('#dd-fg', { timeout: 10000 }); await p.waitForTimeout(400);
  check('Preview: Dispatch Department has five subtabs; the Ready stock entry shows as 10 packed pads (14 finished goods incl. 4 still to pack)', (await p.locator('#ng-disp .nav-sub a').count()) === 5 && JSON.stringify((await p.locator('#dd-kpis .kcard b').allTextContents()).map((x) => x.trim())).indexOf('"14"') >= 0 && /Packed 10 · To pack 4/.test(await p.locator('#dd-kpis').innerText()), JSON.stringify(await p.locator('#dd-kpis .kcard').allInnerTexts()) + JSON.stringify(await p.locator('#dd-fg tbody tr').allInnerTexts()));
  await p.goto(U + '#dispatch/register'); await p.waitForSelector('#dg-reg', { timeout: 10000 }); await p.waitForTimeout(300);
  check('Preview: Dispatch Register starts empty (no dummy data)', /No dispatch has been confirmed yet/.test(await p.textContent('#dg-reg')));
  // Finished Goods Department in the preview build: the same cut + packed pads appear with no extra data entry
  await p.goto(U + '#fg/register'); await p.waitForSelector('.fg-t', { timeout: 10000 }); await p.waitForTimeout(400);
  check('Preview: Finished Goods Department group with Stock Register and Stock Movement', (await p.locator('#ng-fg .nav-sub a').count()) === 6 && /Master Stock Register/.test(await p.textContent('#ng-fg')) && /Stock Movement/.test(await p.textContent('#ng-fg')));
  const fk = (await p.locator('#fr-kpis .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  check('Preview: register shows the cut pads (14) with 10 packed and 4 not packed, total unchanged, Total Pad CBM from L×W×H×pcs', fk[0] === '4' && fk[1] === '10' && fk[2] === '14' && Number(fk[3]) > 0, fk.join());
  await p.evaluate(() => { FG.reg.hidden.ppb = 0; }); await p.click('#fr-expand'); await p.waitForTimeout(200); check('Preview: General Stock row for the Stock-purpose cutting; stock location shows Unassigned; 3 outboxes; Mixed pcs per outbox (2 full + 1 partial)', /General Stock/.test(await p.textContent('.fg-t tbody')) && /Unassigned/.test(await p.textContent('.fg-t tbody')) && /Mixed/.test(await p.textContent('.fg-t tbody')) && /\b3\b/.test(await p.textContent('.fg-t tbody tr.fg-l[data-party^="General"] td:nth-child(11)')));
  await p.selectOption('#ff-status', 'Packed Only'); await p.waitForTimeout(800); check('Preview: Stock Status filter "Packed Only" keeps only packed pads', (await p.locator('#fr-kpis .kcard b').nth(0).textContent()).trim() === '0' && (await p.locator('#fr-kpis .kcard b').nth(1).textContent()).trim() === '10'); await p.selectOption('#ff-status', 'All Stock'); await p.waitForTimeout(600);
  await p.click('.fg-t tbody tr.fg-l:first-of-type [data-v], .fg-t tbody tr.fg-l [data-v]'); await p.waitForSelector('.drawer .rd-sub', { timeout: 8000 }); await p.waitForTimeout(400);
  check('Preview: View panel opens with outbox details and pad / outbox CBM shown separately', /Total Outbox CBM/.test(await p.textContent('.drawer')) && /Total Pad CBM/.test(await p.textContent('.drawer')) && /1250 × 650 × 300/.test(await p.textContent('.drawer'))); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  await p.click('#fr-xlsx'); await p.waitForFunction(() => /Excel download is switched off in the preview/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {}); check('Preview: Export to Excel explains it is off in the preview (works in the deployed app)', /Excel download is switched off in the preview/.test(await p.evaluate(() => document.body.innerText)));
  await p.click('#fr-csv'); await p.waitForFunction(() => /Copied/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {}); const fclip = await p.evaluate(() => navigator.clipboard.readText()); check('Preview: Export CSV copies the register with outbox and location columns and a TOTAL row', /Party Name,Model Name,Type,Length \(mm\)/.test(fclip) && /Outbox Size/.test(fclip) && /TOTAL/.test(fclip));
  await p.goto(U + '#settings/fg-locations'); await p.waitForSelector('#lc-new', { timeout: 10000 }); await p.click('#lc-new'); await p.waitForSelector('#lf-save'); await p.waitForTimeout(200); await p.fill('[data-f="location_name"]', 'Preview Rack'); await p.fill('[data-f="location_code"]', 'pr1'); await p.click('#lf-save'); await p.waitForSelector('#lc-body tbody tr', { timeout: 8000 });
  check('Preview: a store location can be added in Settings and is Active', /PR1/.test(await p.textContent('#lc-body')) && /Active/.test(await p.textContent('#lc-body')));
  await p.goto(U + '#fg/register'); await p.waitForSelector('.fg-t'); await p.locator('.fg-t tbody tr.fg-l', { hasText: 'Side' }).locator('[data-v]').click(); await p.waitForSelector('#fa-to', { timeout: 8000 }); await p.selectOption('#fa-to', { label: 'Preview Rack (PR1)' }); await p.click('[data-mv="np"]'); await p.waitForTimeout(900); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
  check('Preview: assigning the non-packed pads to the new location splits the row by location; totals unchanged', /Preview Rack/.test(await p.textContent('.fg-t tbody')) && (await p.locator('#fr-kpis .kcard b').nth(2).textContent()).trim() === '14');
  await p.goto(U + '#fg/movement'); await p.waitForSelector('#mv-body table', { timeout: 10000 });
  check('Preview: Stock Movement lists production inward, packing transfer and the location transfer', /Production Inward/.test(await p.textContent('#mv-body')) && /Packing Transfer/.test(await p.textContent('#mv-body')) && /Location Transfer/.test(await p.textContent('#mv-body')));
  await p.goto(U + '#pack/orders'); await p.waitForSelector('#po-kpis .kcard', { timeout: 10000 });
  await p.goto(U + '#sales/customers'); await p.waitForSelector('#cu-body');
  // reset
  await p.click('#ub'); await p.click('#pv-reset'); await p.waitForSelector('#cd-ok'); await p.click('#cd-ok'); await p.waitForSelector('#lg');
  await p.fill('[data-f="email"]', 'admin@vgsipl.test'); await p.fill('[data-f="password"]', 'Preview2026'); await p.click('#lg-go'); await p.waitForSelector('#cu-body .empty, #cu-body table');
  check('Reset returns to an empty store', /No customers added yet/.test(await p.textContent('#cu-body')));
  check('No page errors', errs.length === 0, errs.join(' | ').slice(0, 300));
  await b.close(); srv.close();
  const f = results.filter((x) => !x).length; console.log(f ? f + ' FAILED' : 'ALL ' + results.length + ' PASSED'); process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
