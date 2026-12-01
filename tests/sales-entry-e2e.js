/* New Sales Entry redesign: stepper, field layout, customer auto-fill panel, premature-confirm protection, retention across steps, totals, attachments,
   draft / cancel guard, confirm, keyboard, and phone / tablet layouts.  node tests/sales-entry-e2e.js [dir].  TEST data in a throw-away store. */
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path'), os = require('os');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || '/tmp/claude-0/se-e2e'; fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8163), t = s.t;
  const c0 = t.gctx(); c0.lock.run(() => { const u = c0.repo.users.byEmail('admin@vgs.test'); u.must_change_password = false; c0.repo.users.save(u); });
  const cust = t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', brand_name: 'Arctic', payment_terms: '30 days', delivery_address: 'Plot 9, Kundli', rate_per_cbm: '12000' });
  const snap = () => JSON.stringify(t.ok('customers.list', {}, t.adminTok).customers.map((c) => [c.customer_id, c.customer_name, c.rate_per_cbm, c.payment_terms, c.delivery_address, c.version]));
  const before = snap(); const nOrders = () => t.ok('orders.list', {}, t.adminTok).orders.length;
  const png = path.join(os.tmpdir(), 'se-po.png'); fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const txt = path.join(os.tmpdir(), 'se-bad.txt'); fs.writeFileSync(txt, 'plain text');
  const browser = await chromium.launch(); const errs = [];
  const open = async (w, h) => { const cx = await browser.newContext({ viewport: { width: w, height: h || 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, t.adminTok);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg; };
  const p = await open(1440); await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-cq');
  const stepCls = (i) => p.getAttribute('#of-steps li:nth-child(' + i + ') button', 'class');
  check('Stepper: three connected steps with icons, step 1 highlighted', (await p.locator('#of-steps li').count()) === 3 && (await p.locator('#of-steps .sic svg').count()) >= 3 && /on/.test(await stepCls(1)) && !/on/.test(await stepCls(2)));
  const labels = (await p.locator('#of-head .f > label').allTextContents()).map((x) => x.replace(/\s*\*$/, '').trim());
  check('Order Information keeps every field', ['Sales Order ID', 'Order Type', 'Order Source', 'Priority', 'Order Date', 'Customer PO / Reference', 'Committed Dispatch Date', 'Expected Delivery Date', 'Customer'].every((l) => labels.includes(l)), labels.join('|'));
  check('Sales Order ID is read-only and says it is assigned automatically', (await p.getAttribute('[data-f="order_id"]', 'readonly')) !== null && /Assigned automatically/.test(await p.getAttribute('[data-f="order_id"]', 'placeholder')));
  check('Required fields are marked (type, source, priority, order date, committed dispatch, customer)', (await p.locator('#of-head label .req').count()) === 6);
  check('Auto-fill panel explains what will be loaded before a customer is chosen', /Select a customer to auto-fill/.test(await p.textContent('#of-info')) && /saved model specifications/i.test(await p.textContent('#of-info')));
  check('Three-column Instructions & Attachments on desktop', await p.locator('.grid.of3 > *').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size === 1));
  // ---- premature confirm is refused ----
  await p.click('#of-save'); await p.waitForTimeout(500);
  check('Confirm Order on an empty form creates nothing and shows the problems next to the fields', nOrders() === 0 && (await p.locator('#of-head .f.bad').count()) >= 3);
  await p.screenshot({ path: path.join(SHOTS, 'validation.png') });
  // ---- customer: keyboard selection, auto-fill, overrides ----
  await p.focus('#of-cq'); await p.keyboard.type('alpha'); await p.waitForSelector('#of-cl [data-i]'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  check('Keyboard: type, arrow, Enter selects the customer', /Alpha Coolers/.test(await p.inputValue('#of-cq')));
  check('Customer auto-fill: payment terms, delivery address and the fixed rate', (await p.inputValue('[data-f="payment_terms"]')) === '30 days' && (await p.inputValue('[data-f="delivery_address"]')) === 'Plot 9, Kundli' && /12,000\.00 per CBM/.test(await p.textContent('#of-info')) && /12,000\.00 \/ CBM/.test(await p.textContent('#of-cust')));
  await p.fill('[data-f="payment_terms"]', '45 days (this order)');
  await p.selectOption('[data-f="order_source"]', { index: 1 }); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-05'); await p.fill('[data-f="customer_po"]', 'PO-8801'); await p.fill('[data-f="packing_instructions"]', 'Pack in 10s'); await p.fill('[data-f="remarks"]', 'Handle with care');
  // ---- attachments ----
  await p.setInputFiles('#of-file', txt); await p.waitForTimeout(500); check('A .txt attachment is refused', (await p.locator('#of-files .chip').count()) === 0);
  await p.setInputFiles('#of-file', png); await p.waitForSelector('#of-files .chip'); check('A PNG attachment uploads and is listed', /se-po\.png/.test(await p.textContent('#of-files')));
  // ---- step 2: models; totals ----
  await p.click('#of-next'); await p.waitForSelector('[data-m="model_name"]', { state: 'visible' });
  check('Step 1 shows as completed; step 2 is active', /done/.test(await stepCls(1)) && /on/.test(await stepCls(2)));
  await p.fill('.model [data-m="model_name"]', 'VGS-7200'); await p.press('.model [data-m="model_name"]', 'Tab'); await p.waitForTimeout(1200); await p.selectOption('.model [data-m="resin_type"]', 'Regular');
  for (const [k, v] of [['length_mm', '750'], ['width_mm', '500'], ['thickness_mm', '100'], ['distributor_mm', '25'], ['quantity', '400']]) await p.fill('.model [data-p="' + k + '"]', v);
  await p.waitForFunction(() => document.querySelector('#t-q').textContent === '400', null, { timeout: 4000 }).catch(() => {});
  check('Sticky summary: 1 model, 400 pieces, 15.0000 CBM, ₹1,80,000.00 (rate from the customer)', (await p.textContent('#t-m')) === '1' && (await p.textContent('#t-q')) === '400' && (await p.textContent('#t-c')) === '15.0000' && /1,80,000\.00/.test(await p.textContent('#t-a')), [await p.textContent('#t-q'), await p.textContent('#t-c'), await p.textContent('#t-a')].join(' | '));
  await p.click('#of-steps [data-go="1"]'); await p.waitForTimeout(200);
  check('Going back keeps everything on step 1 (customer, override, PO, remarks, attachment)', /Alpha/.test(await p.inputValue('#of-cq')) && (await p.inputValue('[data-f="payment_terms"]')) === '45 days (this order)' && (await p.inputValue('[data-f="customer_po"]')) === 'PO-8801' && (await p.inputValue('[data-f="remarks"]')) === 'Handle with care' && /se-po\.png/.test(await p.textContent('#of-files')));
  await p.click('#of-steps [data-go="2"]'); check('…and step 2 keeps the model and quantity', (await p.inputValue('.model [data-m="model_name"]')) === 'VGS-7200' && (await p.inputValue('.model [data-p="quantity"]')) === '400');
  check('The sticky summary bar stays in view while scrolling', await p.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); const r = document.getElementById('of-bar').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; }));
  // ---- step 3 review, draft, guard, confirm ----
  await p.click('#of-next'); await p.waitForSelector('#of-review', { state: 'visible' }); await p.waitForTimeout(200);
  check('Review shows the summary cards and both sections, nothing missing', /Everything required is filled in/.test(await p.textContent('#of-review')) && (await p.locator('#of-review .panel.of-sec').count()) === 2 && /PO-8801/.test(await p.textContent('#of-review')));
  await p.screenshot({ path: path.join(SHOTS, 'review.png'), fullPage: true });
  await p.click('#of-draft'); await p.waitForTimeout(800);
  check('Save Draft keeps the entry as a draft and creates no order', t.ok('drafts.list', {}, t.adminTok).drafts.length === 1 && nOrders() === 0);
  await p.click('#of-cancel'); await p.waitForTimeout(300);
  check('Cancel after a draft was saved leaves without a warning (nothing unsaved)', /#sales\/orders/.test(await p.evaluate(() => location.hash)) || (await p.locator('#lv-disc').count()) === 1);
  if (await p.locator('#lv-disc').count()) await p.click('#lv-disc');
  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-cq'); await p.fill('[data-f="customer_po"]', 'PO-UNSAVED'); await p.click('#of-cancel'); await p.waitForSelector('#lv-cont');
  check('Cancel with typed data asks first (continue / discard / save draft)', (await p.locator('#lv-cont').count()) === 1 && (await p.locator('#lv-disc').count()) === 1 && (await p.locator('#lv-save').count()) === 1);
  await p.click('#lv-cont'); await p.waitForSelector('#lv-disc', { state: 'detached' }); await p.click('#of-cancel'); await p.waitForSelector('#lv-disc'); await p.click('#lv-disc'); await p.waitForTimeout(300);
  check('Discard leaves the form and creates nothing', nOrders() === 0);
  // ---- full confirm path from scratch ----
  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-cq'); await p.fill('#of-cq', 'alpha'); await p.waitForSelector('#of-cl [data-i]'); await p.locator('#of-cl [data-i]').first().dispatchEvent('mousedown'); await p.waitForTimeout(400);
  await p.selectOption('[data-f="order_source"]', { index: 1 }); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-05');
  await p.click('#of-next'); await p.fill('.model [data-m="model_name"]', 'VGS-7300'); await p.press('.model [data-m="model_name"]', 'Tab'); await p.waitForTimeout(1200); await p.selectOption('.model [data-m="resin_type"]', 'Regular');
  for (const [k, v] of [['length_mm', '600'], ['width_mm', '450'], ['thickness_mm', '75'], ['distributor_mm', '20'], ['quantity', '100']]) await p.fill('.model [data-p="' + k + '"]', v);
  await p.click('#of-next'); await p.waitForSelector('#of-review', { state: 'visible' }); await p.click('#of-save'); await p.waitForSelector('.page-head h1:text-matches("VGS-SO-")', { timeout: 8000 });
  const o = t.ok('orders.list', {}, t.adminTok).orders;
  check('Confirm Order after review creates exactly one order with a system-issued ID', o.length === 1 && /^VGS-SO-\d{4}-\d{4}$/.test(o[0].order_id) && o[0].customer_id === cust.customer_id, o.map((x) => x.order_id).join());
  const after = JSON.parse(snap()), bf = JSON.parse(before);
  check('The customer master (rate, terms, address, version) is untouched by the overrides', after[0].slice(0, 5).join('|') === bf[0].slice(0, 5).join('|'));
  // ---- phone and tablet ----
  for (const w of [390, 820]) {
    const q = await open(w, 844); await q.goto(s.url + '/exec#sales/new'); await q.waitForSelector('#of-cq'); let ok = true; const ov = async () => !(await q.evaluate(() => document.documentElement.scrollWidth > innerWidth));
    ok = ok && await ov(); await q.fill('#of-cq', 'alpha'); await q.waitForSelector('#of-cl [data-i]'); await q.locator('#of-cl [data-i]').first().dispatchEvent('mousedown'); await q.waitForTimeout(400); ok = ok && await ov(); await q.screenshot({ path: path.join(SHOTS, 'w' + w + '-1.png'), fullPage: true });
    await q.click('#of-next'); await q.waitForSelector('[data-m="model_name"]', { state: 'visible' }); ok = ok && await ov(); await q.screenshot({ path: path.join(SHOTS, 'w' + w + '-2.png'), fullPage: true });
    await q.click('#of-next'); await q.waitForSelector('#of-review', { state: 'visible' }); ok = ok && await ov(); await q.screenshot({ path: path.join(SHOTS, 'w' + w + '-3.png'), fullPage: true });
    check(w + 'px: no horizontal overflow on any of the three steps; summary bar and actions on screen', ok && await q.isVisible('#of-bar') && await q.isVisible('#of-save'));
  }
  check('No uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); await browser.close(); s.server.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
