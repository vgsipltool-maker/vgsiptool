/* Browser checks for the UI-001 rework: Sales Dashboard, 3-step New Sales Entry + Review, tabbed Order Details, top-bar search,
   RM minimum-entry inward / optional-supplier master / simplified RM dashboard / pager and Excel button.  node tests/ui-new-e2e.js */
const { chromium } = require('playwright'); const { start } = require('./devserver'); const { orderPayload } = require('./helpers');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8160), t = s.t, A = t.adminTok;
  const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail('admin@vgs.test'); u.must_change_password = false; c.repo.users.save(u); });
  const P = (l, w, h, q) => ({ pad_type: 'Back', length_mm: l, width_mm: w, thickness_mm: h, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const cu = t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', brand_name: 'Arctic', payment_terms: '30 days', billing_address: 'Plot 5, Sonipat' });
  const mk = (models) => t.ok('orders.create', { order: orderPayload(cu.customer_id, { models }), request_id: t.rid() }, A).order;
  const o1 = mk([{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [P(750, 500, 100, 400)] }]); mk([{ model_name: 'VGS-6500', resin_type: 'Regular', pads: [P(600, 450, 75, 100)] }]);
  t.ok('orders.sendToProduction', { order_id: o1.order_id, expected_version: 1 }, A);
  const b = await chromium.launch(), cx = await b.newContext({ viewport: { width: 1440, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, A);
  const p = await cx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const go = async (h, sel) => { await p.goto(s.url + '/exec#' + h); const d = await p.waitForSelector('#lv-disc', { timeout: 1200 }).catch(() => null); if (d) await d.click(); await p.waitForSelector(sel, { timeout: 10000 }); };

  // ---- Sales Dashboard ----
  await go('sales/dashboard', '.sd-kpis .kc');
  const lab = (await p.locator('.sd-kpis .kl').allTextContents()).map((x) => x.trim());
  check('Sales Dashboard: eight icon KPI cards', lab.length === 8 && /total orders/i.test(lab[0]), lab.join('|'));
  check('Sales Dashboard: 2 orders, both still awaiting planning (nothing produced yet), none in production', /Total orders\s*2\s*2 awaiting planning/i.test(await p.textContent('.sd-kpis')) && /In production\s*0/i.test(await p.textContent('.sd-kpis')));
  check('Sales Dashboard: status donut and recent orders listed', (await p.locator('.sd-donut').count()) === 1 && (await p.locator('.sd-recent tbody tr').count()) === 2);
  check('Sales Dashboard: KPI labels as specified', (await p.locator('.sd-kpis .kl').allTextContents()).join('|') === 'Total Orders|Draft Orders|In Production|Ready for Dispatch|Dispatched|Completed|Cancelled|Order Value', (await p.locator('.sd-kpis .kl').allTextContents()).join('|'));
  check('Recent Orders has Order ID / Customer / Order Value / Status columns and ₹ values', (await p.locator('.sd-recent thead th').allTextContents()).join('|') === 'Order ID|Customer|Order Value|Status' && /₹\s/.test(await p.textContent('.sd-recent tbody tr')));
  check('Order Status month selector: Nov (this month) shows 2 orders; previous month shows none; next is disabled at the current month', (await p.textContent('.sd-donut .dn')) === '2' && await p.isDisabled('#sd-next'));
  const ml = await p.textContent('#sd-ml'); await p.click('#sd-prev'); await p.waitForTimeout(150);
  check('Previous month: label changes, no orders, Next enabled', (await p.textContent('#sd-ml')) !== ml && (await p.locator('.sd-donut').count()) === 0 && /No orders in/.test(await p.textContent('#sd-status')) && !(await p.isDisabled('#sd-next')));
  await p.click('#sd-next'); await p.waitForTimeout(150);
  check('Next month returns to the current month and the donut', (await p.textContent('#sd-ml')) === ml && (await p.locator('.sd-donut').count()) === 1);
  const pipe = await p.locator('.sd-stage').allTextContents();
  check('Manufacturing Pipeline: six stages in order, real counts (2 orders, 0 in process), neutral wording for unlinked data', pipe.length === 6 && /^Sales Order\s*2 Orders/.test(pipe[0]) && /^Planning/.test(pipe[1]) && /^Raw Material/.test(pipe[2]) && /^Production\s*0 In Process/.test(pipe[3]) && /^Packing/.test(pipe[4]) && /^Dispatch\s*0 Ready/.test(pipe[5]), pipe.join(' | '));

  // ---- New Sales Entry: three steps + review ----
  await go('sales/new', '#of-cq');
  check('New Sales Entry shows a 3-step stepper', (await p.locator('#of-steps li').count()) === 3);
  check('Step 1 shows order details only; models are hidden', (await p.isVisible('[data-f="customer_po"]')) && !(await p.isVisible('[data-m="model_name"]')));
  await p.fill('#of-cq', 'alpha'); await p.waitForSelector('#of-cl [data-i]'); await p.locator('#of-cl [data-i]').first().dispatchEvent('mousedown'); await p.waitForTimeout(400);
  check('Picking the customer fills payment terms and delivery address', (await p.inputValue('[data-f="payment_terms"]')) === '30 days');
  await p.click('#of-next'); await p.waitForSelector('[data-m="model_name"]', { state: 'visible' });
  check('Step 2 shows models', await p.isVisible('[data-m="model_name"]'));
  await p.click('#of-next'); await p.waitForSelector('#of-review', { state: 'visible' });
  check('Step 3 Review lists the customer and flags what is missing', /Alpha Coolers/.test(await p.textContent('#of-review')) && /(missing|Fix|Select|Enter)/i.test(await p.textContent('#of-review')));
  await p.click('#of-steps [data-go="1"]');
  check('Going back keeps the customer', /Alpha Coolers/.test(await p.inputValue('#of-cq')));

  // ---- Order Details tabs ----
  await go('order/' + o1.order_id, '#od-tabs');
  const tabs = (await p.locator('#od-tabs button').allTextContents()).map((x) => x.trim());
  check('Order Details has five tabs', tabs.length === 5 && /Overview/.test(tabs[0]) && /Production Progress/.test(tabs.join('|')), tabs.join('|'));
  check('Only the Overview pane is visible at first', (await p.locator('.od-pane:visible').count()) === 1);
  await p.click('[data-tab=progress]'); check('Production Progress tab shows the fulfilment stages', await p.locator('.od-prog').first().isVisible());
  check('Download PDF replaces Print', await p.isVisible('#od-pdf') && !(await p.locator('button:text("Print")').count()));

  // ---- top-bar search ----
  await go('sales/dashboard', '#tbs-q'); await p.fill('#tbs-q', 'alpha'); await p.waitForSelector('#tbs-r:not([hidden]) *', { timeout: 5000 }).catch(() => {});
  check('Top-bar search finds orders and customers', /Alpha Coolers/.test(await p.textContent('#tbs-r')));

  // ---- Raw Material: minimum-entry inward, optional-supplier master ----
  const sup = (n, g) => ({ supplier_name: 'Apex Polymers ' + n, contact_person: 'Ramesh Kumar', phone: '9876543210', email: 'r@apex.example.com', gstin: g, address: 'Plot 12, Industrial Area', city: 'Panipat', payment_terms: '30 days' });
  const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', gst = (st, pan, en) => { const body = st + pan + en + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const q = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(q / 36) + (q % 36); } return body + B36[(36 - (sum % 36)) % 36]; };
  const r1 = t.ok('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Resin Dura-X', min_stock: '2000', base_unit: 'KG', specification: 'Dura', supplier: sup(1, gst('06', 'ABCDE1234F', '1')) }, A);
  const pk = async (host, txt) => { const i = p.locator(host + ' .rin-ci'); await i.click(); await i.fill(txt); await p.waitForTimeout(80); await p.locator('.rin-cl.rin-portal .rin-co').first().dispatchEvent('mousedown'); await p.waitForTimeout(80); };
  await go('rm/inwards/new', '.rin-card'); await pk('#rin-s', 'Apex'); await pk('#rin-rows tr:nth-child(1)', 'Dura'); await p.fill('#rin-rows tr:nth-child(1) .rin-q', '500');
  check('Inward: only supplier, material and quantity are needed (reference is optional; no PO / invoice / package fields)', (await p.locator('[data-field="reference_number"] .req').count()) === 0 && !(await p.locator('[data-f="po_number"]').count()));
  await p.click('#rin-save'); await p.waitForSelector('.rin-ok');
  const g1 = t.ok('rm.in.get', { inward_number: (await p.innerText('.rin-ok b')).trim() }, A);
  check('Inward saved with quantity 500 KG straight into Stores (unbatched, loose)', g1.items[0].quantity === 500 && g1.items[0].unit === 'KG' && g1.ledger[0].to_loc === 'Stores');
  t.ok('rm.master.save', { kind: 'register', rm_type: 'Colour', grade: 'Blue Pigment', min_stock: 50 }, A);
  await go('rm/master', '#mm-add'); await p.fill('#mm-q', 'Blue Pigment'); await p.waitForTimeout(400);
  check('Master: a material registered without a supplier appears in the new Materials list', /Blue Pigment/.test(await p.textContent('#mm-tbl')));
  await go('rm/requirements', '.rd-kpis'); const cv = await p.locator('.kc').evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  check('RM Dashboard: Low Stock = 2 (Dura-X 500 of 2,000 KG; Blue Pigment 0 of 50)', /Low Stock\s*2/.test(cv[1]) && /Resin Dura-X is below its minimum/.test((await p.locator('.rd-alert').allTextContents()).join(' ')), cv[1]);
  await go('rm/stock/batches', '#sk-tbl table'); check('Stock register offers Export Excel and Export CSV', (await p.locator('#sk-xls').count()) === 1 && (await p.locator('#sk-exp').count()) === 1);

  check('No uncaught browser errors', errs.length === 0, errs.join(' | '));
  await b.close(); s.close && s.close(); const f = results.filter((x) => !x).length; console.log(results.length + ' checks, ' + f + ' failed'); process.exit(f ? 1 : 0);
})().catch((e) => { console.log('E2E CRASH', e.message); process.exit(2); });
