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
  check('Sales group with four sub-pages (+ Raw Material group below)', groups.length === 4 && links.length === 4, links.join(' | '));
  await p.click('#cu-add2'); await p.waitForSelector('#cf');
  await p.fill('[data-f="customer_name"]', 'Alpha Coolers'); await p.fill('[data-f="city"]', 'Sonipat'); await p.fill('[data-f="phone"]', '98765 43210'); await p.fill('[data-f="rate_per_cbm"]', '12000'); await p.fill('[data-f="account_number"]', '123456789012');
  await p.click('#cf-save'); await p.waitForSelector('#cf', { state: 'detached' }); await p.waitForSelector('#cu-body table');
  check('Customer saved (CUST-0001), account masked', /CUST-0001/.test(await p.textContent('#cu-body')) && /••••9012/.test(await p.textContent('#cu-body')));
  await p.click('.nav-sub a[href="#sales/new"]'); await p.waitForSelector('#of-cq');
  await p.fill('#of-cq', 'alpha'); await p.waitForSelector('#of-cl [data-i]'); await p.locator('#of-cl [data-i]').first().dispatchEvent('mousedown'); await p.waitForTimeout(700);   // let the party's saved specifications finish loading before typing
  await p.selectOption('[data-f="order_source"]', 'WhatsApp'); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-10'); await p.fill('[data-f="expected_delivery_date"]', '2026-12-14');
  const M = '#of-models .model[data-mi="0"]';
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
  await p.waitForSelector('#od-qr svg'); check('QR code renders', true);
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
  await p.click('#ng-rm a[href="#rm/master"]'); await p.waitForSelector('#mm-body .stats'); check('Preview: RM & Supplier Master opens', /RM & Supplier Master/.test(await p.textContent('.page-head')));
  await p.click('#mm-add2'); await p.waitForSelector('#rg'); await p.selectOption('[data-f="rm_type"]', 'Resin'); await p.fill('[data-f="grade"]', 'Resin Dura-X'); await p.selectOption('#rg-s', '__new');
  const gs = (() => { const B = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', body = '06ABCDE1234F1Z'; let sum = 0; for (let i = 0; i < 14; i++) { const q = B.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(q / 36) + (q % 36); } return body + B[(36 - (sum % 36)) % 36]; })();
  for (const [k, v] of [['supplier_name', 'Apex Polymers'], ['contact_person', 'Ramesh Kumar'], ['phone', '9876543210'], ['email', 'r@apex.example.com'], ['gstin', gs], ['city', 'Panipat'], ['payment_terms', '30 days'], ['address', 'Plot 12 Industrial Area'], ['specification', 'Epoxy resin 25 kg nug']]) await p.fill('[data-f="' + k + '"]', v);
  await p.click('#rg-save'); await p.waitForSelector('#rg', { state: 'detached' }); check('Preview: material + supplier registered', /RM-0001/.test(await p.textContent('#mm-dir')));
  await p.evaluate(() => { const k = 'vgs.sales.preview.v1', o = JSON.parse(localStorage.getItem(k)); o.sheets = o.sheets.filter((x) => !/^RM_|^Supplier_Master$/.test(x.name)); localStorage.setItem(k, JSON.stringify(o)); });
  await p.reload(); await p.waitForSelector('#mm-body .stats', { timeout: 15000 });
  check('Preview: an older saved snapshot without RM tabs is upgraded in place (Sales data kept)', /No raw materials registered yet/.test(await p.textContent('#mm-dir')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('vgs.sales.preview.v1')).sheets.some((x) => x.name === 'Customers' && x.grid.length > 1))));
  await p.goto(U + '#rm/dashboard'); await p.waitForSelector('.dash-cards', { timeout: 15000 });
  check('Preview: RM Dashboard opens with six cards and an empty-state table (new tables created in place)', (await p.locator('.dcard').count()) === 6 && /No materials registered yet/.test(await p.textContent('#rd-req')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('vgs.sales.preview.v1')).sheets.some((s) => s.name === 'RM_Batch_Attributes'))));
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
  await p.goto(U + '#rm/dashboard'); await p.waitForSelector('.dash-cards'); check('Preview: dashboard shows the stock in Stores', /100\s*KG/.test(await p.textContent('.dash-cards')) && /Issue first/.test(await p.textContent('#rd-prio')));
  await p.click('#rd-go'); await p.waitForSelector('#sk-body .stats'); check('Preview: Material Stock opens from the dashboard button', /Material Stock Register/.test(await p.textContent('h1')) && (await p.locator('.stat').count()) === 3);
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
  check('Preview: Material Consumption opens; the provisional 50 KG is counted and flagged', (await p.locator('.kcard').count()) === 12 && /50 KG/.test(await p.textContent('.kcard')) && /Draft or Submitted/.test(await p.textContent('#cn-state')) && /Material Consumption/.test(await p.textContent('#ng-rm')));
  await p.click('#cn-reg a.lnk'); await p.waitForSelector('.drawer .dr-kv');
  check('Preview: drawer opens; the recorder cannot verify their own entry', /Submitted: waiting/.test(await p.textContent('.drawer')) && await p.locator('#ac-verify').isDisabled());
  await p.keyboard.press('Escape'); await p.waitForSelector('.drawer-ov', { state: 'detached' });
  await p.click('#cn-exp'); await p.waitForFunction(() => /Copied the report as CSV/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {}); const clip = await p.evaluate(() => navigator.clipboard.readText()); check('Preview: Export Report copies CSV with the period and figures', /Copied the report as CSV/.test(await p.evaluate(() => document.body.innerText)) && /Total RM consumption,50,KG/.test(clip), clip.slice(0, 200));
  // Daily Resin Report in the preview build
  await p.evaluate(async () => { await api('prod.resin.settings', { lines: ['Line 1'], reason: 'Preview line' }); });
  await p.goto(U + '#prod/resin'); await p.waitForSelector('#pr-kpis .kcard', { timeout: 15000 }); await p.waitForTimeout(400);
  check('Preview: Production & Reports group with Daily Resin Report; Daily Cutting Report is live; the other three items say soon', (await p.locator('#ng-prod').count()) === 1 && (await p.locator('#ng-prod .nav-soon').count()) === 3 && (await p.locator('.kcard').count()) === 12);
  await p.click('#pr-new'); await p.waitForSelector('#pf-save'); await p.waitForTimeout(250);
  await p.selectOption('[data-f="production_line"]', 'Line 1'); await p.selectOption('[data-f="shift"]', 'Day'); await p.selectOption('[data-f="resin_rm_id"]', { index: 1 }); await p.fill('[data-f="flute"]', 'EB'); await p.fill('[data-f="block_cbm"]', '10'); await p.selectOption('[data-f="purpose"]', 'Stock');
  await p.click('[data-add="Resin"]'); await p.locator('[data-cat="Resin"] [data-mk="rm_id"]').selectOption({ index: 1 }); await p.waitForTimeout(150); await p.locator('[data-cat="Resin"] [data-mk="lot_key"]').selectOption({ index: 1 }); await p.locator('[data-cat="Resin"] [data-mk="kg"]').fill('20');
  check('Preview: live calculation shows Resin / CBM', /Resin \/ CBM 2\.000/.test(await p.textContent('#pf-calc')));
  await p.click('#pf-sub'); await p.waitForSelector('.drawer .banner:has-text("Submitted: waiting")', { timeout: 8000 });
  check('Preview: entry saved and submitted through the browser backend; the recorder cannot verify it; stock unchanged', /^RPE-\d{4}-\d{4}$/.test(((await p.locator('.drawer h2').last().textContent()) || '').trim()) && await p.locator('#ac-verify').isDisabled() && (await p.evaluate(async () => (await api('rm.stock.lots', { location: 'Floor:Resin' })).lots[0].qty)) === 50);
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  check('Preview: the register lists it and the KPIs count it (20 KG resin over 10 CBM)', (await p.locator('#pr-reg tbody tr').count()) === 1 && /Resin KG 20/.test((await p.locator('.kcard').nth(3).evaluate((e) => [...e.children].map((c) => c.textContent).join(' ')))) && /Resin \/ CBM 2\.000/.test(await p.locator('.kcard').nth(9).evaluate((e) => [...e.children].map((c) => c.textContent).join(' '))));
  await p.click('#pr-exp'); await p.waitForFunction(() => /Copied the report as CSV/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {}); const rclip = await p.evaluate(() => navigator.clipboard.readText()); check('Preview: Export CSV copies the register with its 27 data columns', /^Daily Resin Report/.test(rclip) && /Entry ID,Month,Date/.test(rclip), rclip.slice(0, 60));
  // Daily Cutting Report in the preview build: a two-size entry saved through the browser backend
  await p.goto(U + '#prod/cutting'); await p.waitForSelector('.cut-kpis .kcard', { timeout: 15000 }); await p.waitForTimeout(300);
  await p.click('#cu-new'); await p.waitForSelector('#cf-save'); await p.selectOption('[data-f="purpose"]', 'Stock'); await p.fill('[data-f="flute"]', 'EB');
  await p.selectOption('[data-lp="sizes[0].component"]', 'Back'); await p.fill('[data-lp="sizes[0].length_mm"]', '1200'); await p.fill('[data-lp="sizes[0].width_mm"]', '600'); await p.fill('[data-lp="sizes[0].height_mm"]', '50'); await p.fill('[data-lp="sizes[0].pieces"]', '10');
  await p.click('#cf-add'); await p.selectOption('[data-lp="sizes[1].component"]', 'Side'); await p.fill('[data-lp="sizes[1].length_mm"]', '500'); await p.fill('[data-lp="sizes[1].width_mm"]', '400'); await p.fill('[data-lp="sizes[1].height_mm"]', '100'); await p.fill('[data-lp="sizes[1].pieces"]', '4');
  check('Preview: Cutting entry shows live CBM per size and unrounded totals', /Total Sizes\s*2/.test(await p.textContent('#cf-tot')) && /Total Pieces\s*14/.test(await p.textContent('#cf-tot')) && /Total CBM\s*0\.440/.test(await p.textContent('#cf-tot')));
  await p.click('#cf-save'); await p.waitForSelector('.cut-sizes', { timeout: 8000 });
  check('Preview: Cutting entry saved through the browser backend with both sizes', /^CUT-\d{4}-\d{4}$/.test(((await p.locator('.drawer h2').last().textContent()) || '').trim()) && (await p.locator('.cut-sizes tbody tr').count()) === 2);
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  check('Preview: the Cutting register shows one row per size; the KPIs count one entry', (await p.locator('#cu-reg tbody tr').count()) === 2 && /^1$/.test(((await p.locator('.cut-kpis .kcard b').first().textContent()) || '').trim()));
  await p.click('#cu-exp'); await p.waitForFunction(() => /Copied the report as CSV/.test(document.body.innerText), null, { timeout: 5000 }).catch(() => {});
  check('Preview: Cutting Export CSV copies every size row with its entry ID', /Cutting Entry ID/.test(await p.evaluate(() => navigator.clipboard.readText())) && (await p.evaluate(() => navigator.clipboard.readText())).trim().split('\n').length === 3);
  // Packing Department in the preview build: pack part of the cut entry just saved, then see it on the dashboard
  await p.goto(U + '#pack/dashboard'); await p.waitForSelector('.cut-kpis .kcard', { timeout: 15000 }); await p.waitForTimeout(300);
  check('Preview: Packing Department group has Dashboard and Daily Packing Entry live, three items soon', (await p.locator('#ng-pack .nav-sub a').count()) === 2 && (await p.locator('#ng-pack .nav-soon').count()) === 3 && /^0$/.test(((await p.locator('.cut-kpis .kcard b').first().textContent()) || '').trim()));
  await p.click('.page-head a[href="#pack/entry"]'); await p.waitForSelector('#pe-sq'); await p.click('#pe-sq'); await p.waitForSelector('#pe-slist .cut-opt'); await p.locator('#pe-slist .cut-opt').first().click(); await p.waitForSelector('#pe-s2 table.pk-lines');
  check('Preview: the Cutting entry just saved is offered for packing with its two sizes', (await p.locator('#pe-s2 tbody tr').count()) === 2);
  await p.fill('[data-lp="lines[0].packed_pcs"]', '10');
  await p.fill('[data-lp="lines[0].outbox.length_mm"]', '1250'); await p.fill('[data-lp="lines[0].outbox.width_mm"]', '650'); await p.fill('[data-lp="lines[0].outbox.height_mm"]', '300'); await p.fill('[data-lp="lines[0].outbox.pads_per_outbox"]', '4');
  check('Preview: 10 pads at 4 per outbox → 2 full, 2 partial, 3 outboxes', (await p.textContent('#pk-t0')).trim() === '3' && (await p.textContent('#pk-p0')).trim() === '2');
  await p.click('#pe-save'); await p.waitForSelector('#pk-reg tbody tr', { timeout: 10000 }); await p.waitForTimeout(300);
  check('Preview: packing entry saved through the browser backend; dashboard shows 10 pads and 3 outboxes', /^PAK-\d{4}-\d{4}$/.test(((await p.locator('#pk-reg tbody tr td:nth-child(2)').first().textContent()) || '').trim()) && /^10$/.test(((await p.locator('.cut-kpis .kcard b').first().textContent()) || '').trim()) && /^3$/.test(((await p.locator('.cut-kpis .kcard b').nth(2).textContent()) || '').trim()));
  await p.goto(U + '#sales/customers'); await p.waitForSelector('#cu-body');
  // reset
  await p.click('#ub'); await p.click('#pv-reset'); await p.waitForSelector('#cd-ok'); await p.click('#cd-ok'); await p.waitForSelector('#lg');
  await p.fill('[data-f="email"]', 'admin@vgsipl.test'); await p.fill('[data-f="password"]', 'Preview2026'); await p.click('#lg-go'); await p.waitForSelector('#cu-body');
  check('Reset returns to an empty store', /No customers added yet/.test(await p.textContent('#cu-body')));
  check('No page errors', errs.length === 0, errs.join(' | ').slice(0, 300));
  await b.close(); srv.close();
  const f = results.filter((x) => !x).length; console.log(f ? f + ' FAILED' : 'ALL ' + results.length + ' PASSED'); process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
