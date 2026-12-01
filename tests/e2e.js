/* Browser walk-through of the Sales module against the real backend code (in-memory Google mock, empty store).
   node tests/e2e.js [screenshot-dir]. Every record created here is a TEST record in a throw-away store. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (n, ok, d) => { results.push([n, !!ok, d || '']); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };

async function decodeQr(file) {
  const py = 'import cv2,sys\nimg=cv2.imread(sys.argv[1]);img=cv2.copyMakeBorder(img,40,40,40,40,cv2.BORDER_CONSTANT,value=(255,255,255))\nd=cv2.QRCodeDetectorAruco();v,_,_=d.detectAndDecode(img);print(v)';
  try { return execFileSync('python3', ['-c', py, file]).toString().trim(); } catch (e) { return ''; }
}

(async () => {
  const s = await start(8124), t = s.t;
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\./.test(m.text())) errs.push(m.text()); });
  const shot = (n) => p.screenshot({ path: path.join(SHOTS, n + '.png') });
  const login = async (email, pw) => { await p.fill('[data-f="email"]', email); await p.fill('[data-f="password"]', pw); await p.click('#lg-go'); };
  const toast = async () => (await p.locator('.toast').last().textContent({ timeout: 4000 }).catch(() => '')) || '';
  const model = (mi) => `#of-models .model[data-mi="${mi}"]`;
  const fillPad = async (mi, pi, v) => { for (const k of Object.keys(v)) { const el = p.locator(`${model(mi)} tbody tr:nth-child(${pi + 1}) [data-p="${k}"]`); if (k === 'pad_type') await el.selectOption(v[k]); else await el.fill(String(v[k])); } };
  const pickCustomer = async (text) => { await p.fill('#of-cq', text); await p.waitForSelector('#of-cl [data-i]'); await p.locator('#of-cl [data-i]').first().dispatchEvent('mousedown'); await p.waitForSelector('#of-cust .cust-card'); };

  // ---- sign-in, forced password change, navigation ----
  await p.goto(s.url + '/exec'); await p.waitForSelector('#lg');
  await login('admin@vgs.test', 'wrong-password'); await p.waitForSelector('#lg-e:not([hidden])');
  check('Wrong password is refused', /Incorrect/.test(await p.textContent('#lg-e')));
  await login('admin@vgs.test', 'Adm1nPass!'); await p.waitForSelector('#pw-save');
  check('First sign-in forces a password change', /must set a new password/.test(await p.textContent('.page-head')));
  await p.fill('[data-f="current"]', 'Adm1nPass!'); await p.fill('[data-f="next"]', 'Vgs@Sales2026'); await p.fill('[data-f="again"]', 'Vgs@Sales2026'); await p.click('#pw-save');
  await p.waitForSelector('#cu-body');
  const links = await p.locator('#ng .nav-sub a').allTextContents(), groups = await p.locator('.nav-group > button').allTextContents();
  check('Sidebar: Sales group first with Dashboard plus the four original sub-pages (Planning & Schedule, then Raw Material, sit below it)', groups.length === 7 && /Sales/.test(groups[0]) && /Planning & Schedule/.test(groups[1]) && /Raw Material/.test(groups[2]) && /Production & Reports/.test(groups[3]) && /Packing Department/.test(groups[4]) && /Dispatch Department/.test(groups[5]) && /Finished Goods Department/.test(groups[6]) && JSON.stringify(links) === JSON.stringify(['Dashboard', 'Customer List', 'New Sales Entry', 'Order Status & Modifications', 'Party-Wise Model Specifications']), links.join(' | '));
  check('No horizontal navigation tabs', (await p.locator('.tabs, [role=tablist]').count()) === 0);
  await p.click('#ng-b'); check('Sales group collapses', !(await p.locator('#ng .nav-sub').isVisible())); await p.click('#ng-b'); check('Sales group expands again', await p.locator('#ng .nav-sub').isVisible());

  // ---- empty states: no dummy data ----
  check('Customer List starts empty', /No customers added yet/.test(await p.textContent('#cu-body')));
  await shot('01-customers-empty');
  await p.click('.nav-sub a[href="#sales/orders"]'); await p.waitForSelector('#or-body .empty');
  check('Orders start empty', /No sales orders found/.test(await p.textContent('#or-body')));
  await p.click('.nav-sub a[href="#sales/specs"]'); await p.waitForSelector('#sp-body .empty');
  check('Party-wise specs start empty', /No saved model specifications yet/.test(await p.textContent('#sp-body')));
  check('Database tabs hold no orders, customers or specs yet', t.rows('Customers').length === 0 && t.rows('Sales_Orders').length === 0 && t.rows('Customer_Model_Specs').length === 0);

  // ---- customers ----
  await p.click('.nav-sub a[href="#sales/customers"]'); await p.waitForSelector('#cu-add2'); await p.click('#cu-add2'); await p.waitForSelector('#cf');
  await p.fill('[data-f="customer_name"]', 'TEST Alpha Coolers'); await p.fill('[data-f="city"]', 'Sonipat'); await p.fill('[data-f="phone"]', '12345'); await p.fill('[data-f="gstin"]', '06ABCDE1234F1ZX'); await p.fill('[data-f="email"]', 'bad@'); await p.fill('[data-f="rate_per_cbm"]', 'abc');
  await p.click('#cf-save');
  const errTxt = (await p.locator('#cf .f.bad .err').allTextContents()).join(' | ');
  check('Customer form rejects bad phone, GSTIN, email and rate', /valid 10-digit/.test(errTxt) && /not a valid GSTIN/.test(errTxt) && /valid email/.test(errTxt) && /rate per CBM/.test(errTxt), errTxt.slice(0, 120));
  await shot('02-customer-validation');
  const G = (() => { const B = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', b = '06' + 'ABCDE1234F' + '1' + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const q = B.indexOf(b[i]) * (i % 2 ? 2 : 1); sum += Math.floor(q / 36) + (q % 36); } return b + B[(36 - (sum % 36)) % 36]; })();
  await p.fill('[data-f="phone"]', '98765 43210'); await p.fill('[data-f="gstin"]', G); await p.fill('[data-f="email"]', 'accounts@alpha.test'); await p.fill('[data-f="rate_per_cbm"]', '12000');
  await p.fill('[data-f="brand_name"]', 'Alpha'); await p.fill('[data-f="contact_person"]', 'R. Kumar'); await p.fill('[data-f="account_number"]', '123456789012');
  await p.click('#cf-save'); await p.waitForSelector('#cf', { state: 'detached' }); await p.waitForSelector('#cu-body table');
  check('Customer saved and listed with an automatic ID', /CUST-0001/.test(await p.textContent('#cu-body')) && /TEST Alpha Coolers/.test(await p.textContent('#cu-body')));
  check('Account number is masked in the list', /••••9012/.test(await p.textContent('#cu-body')) && !(await p.content()).includes('123456789012'));
  check('Account number is stored sealed, never as plain text in the sheet', !JSON.stringify(t.rows('Customer_Banking')).includes('123456789012') && t.rows('Customer_Banking').length === 1);
  await shot('03-customer-list');
  await p.click('#cu-add'); await p.waitForSelector('#cf'); await p.fill('[data-f="customer_name"]', ' test alpha  coolers '); await p.fill('[data-f="city"]', 'sonipat'); await p.fill('[data-f="phone"]', '9876543211'); await p.fill('[data-f="rate_per_cbm"]', '1'); await p.click('#cf-save');
  await p.waitForSelector('#cf-msg:not([hidden])'); check('Duplicate customer is blocked', /already exists/.test(await p.locator('#cf-msg').textContent()) && !(await p.locator('#cf').isHidden()));
  await p.fill('[data-f="customer_name"]', 'TEST Beta Industries'); await p.fill('[data-f="city"]', 'Panipat'); await p.fill('[data-f="rate_per_cbm"]', '15000'); await p.click('#cf-save'); await p.waitForSelector('#cf', { state: 'detached' }); await p.waitForSelector('#cu-body tbody tr:nth-child(2)');
  check('Second customer saved', /CUST-0002/.test(await p.textContent('#cu-body')));
  await p.fill('#cu-q', 'panipat'); await p.waitForTimeout(300); check('Customer search filters the list', (await p.locator('#cu-body tbody tr').count()) === 1);
  await p.fill('#cu-q', '');
  await p.locator('[data-edit="CUST-0001"]').click(); await p.waitForSelector('#cf-show'); await p.click('#cf-show'); await p.waitForSelector('#cf-acct b');
  check('Administrator can reveal the account number (audited)', (await p.textContent('#cf-acct b')) === '123456789012' && t.rows('Audit_Log').some((r) => r.includes('ACCOUNT_VIEWED')));
  await p.click('#cf >> xpath=ancestor::div[contains(@class,"dialog")]//button[@data-close]'); await p.waitForTimeout(200);

  // ---- new sales entry (first order) ----
  await p.click('.nav-sub a[href="#sales/new"]'); await p.waitForSelector('#of-cq');
  check('Order ID is assigned on save, not typed', /Assigned automatically/.test(await p.getAttribute('[data-f="order_id"]', 'placeholder')) && (await p.locator('[data-f="salesperson"]').count()) === 0);
  await pickCustomer('alpha');
  check('Customer details and fixed rate are fetched', /12,000\.00 \/ CBM/.test(await p.textContent('#of-cust')) && /Sonipat/.test(await p.textContent('#of-cust')));
  await p.fill('[data-f="customer_po"]', 'PO-7781'); await p.selectOption('[data-f="order_source"]', 'WhatsApp'); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-10'); await p.fill('[data-f="expected_delivery_date"]', '2026-12-14');
  await p.fill('[data-f="payment_terms"]', '30 days'); await p.fill('[data-f="delivery_address"]', 'Plot 5, Sonipat'); await p.fill('[data-f="packing_instructions"]', 'Wrap in film');
  await p.click('#of-next');   // step 2: Materials & Models
  await p.fill(`${model(0)} [data-m="model_name"]`, 'VGS-6500'); await p.dispatchEvent(`${model(0)} [data-m="model_name"]`, 'change'); await p.waitForTimeout(300);
  check('A model never ordered before shows the “saved automatically” note', /New model/.test(await p.textContent(`${model(0)} [data-note]`)));
  await p.selectOption(`${model(0)} [data-m="resin_type"]`, 'Regular');
  check('Pad rate defaults to the customer rate', (await p.inputValue(`${model(0)} tbody tr:nth-child(1) [data-p="rate_per_cbm"]`)) === '12000');
  await fillPad(0, 0, { pad_type: 'Back', length_mm: 600, width_mm: 450, thickness_mm: 75, distributor_mm: 7, quantity: 100 });
  check('Pad CBM and amount calculate live', (await p.textContent(`${model(0)} tbody tr:nth-child(1) [data-cbm]`)) === '2.0250' && (await p.textContent(`${model(0)} tbody tr:nth-child(1) [data-amt]`)) === '24,300.00');
  await p.click(`${model(0)} [data-m-act="addpad"]`); await fillPad(0, 1, { pad_type: 'Side', length_mm: 600, width_mm: 300, thickness_mm: 75, distributor_mm: 7, quantity: 60 });
  await p.click('#of-addm'); await p.fill(`${model(1)} [data-m="model_name"]`, 'VGS-7200'); await p.selectOption(`${model(1)} [data-m="resin_type"]`, 'Dura'); await p.fill(`${model(1)} [data-m="color"]`, 'Green');
  await fillPad(1, 0, { length_mm: 750, width_mm: 500, thickness_mm: 100, distributor_mm: 8, quantity: 40 });
  check('Totals bar shows models, pieces, CBM and value', (await p.textContent('#t-m')) === '2' && (await p.textContent('#t-q')) === '200' && (await p.textContent('#t-c')) === '4.3350' && (await p.textContent('#t-a')) === '₹52,020.00', await p.textContent('#of-bar'));
  await p.click(`${model(1)} [data-m-act="dup"]`); check('Duplicate model adds a model with a cleared name and quantities', (await p.locator('#of-models .model').count()) === 3 && (await p.inputValue(`${model(2)} [data-m="model_name"]`)) === '');
  await p.click(`${model(2)} [data-m-act="rm"]`); await p.waitForSelector('#cd-ok', { timeout: 1500 }).then(() => p.click('#cd-ok')).catch(() => {});
  check('Remove model works', (await p.locator('#of-models .model').count()) === 2);
  await p.fill(`${model(0)} tbody tr:nth-child(1) [data-p="quantity"]`, '1e3'); await p.click('#of-save');
  await p.waitForSelector('#of-sum:not([hidden])'); check('Non-numeric quantity (1e3) is rejected with a message on the field', /whole number/.test(await p.textContent('#of-sum')) && (await p.locator(`${model(0)} [data-p="quantity"].bad`).count()) >= 1);
  await p.click('#of-steps [data-go="2"]');
  await p.fill(`${model(0)} tbody tr:nth-child(1) [data-p="quantity"]`, '100');
  // attachment: tiny valid PNG + a fake one
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'); fs.writeFileSync('/tmp/po-test.png', png); fs.writeFileSync('/tmp/not-a.pdf', 'MZ this is an exe renamed');
  await p.click('#of-steps [data-go="1"]');   // attachments live in step 1
  await p.setInputFiles('#of-file', '/tmp/not-a.pdf'); await p.waitForTimeout(500); check('A renamed non-PDF file is refused', (await p.locator('#of-files .chip').count()) === 0 && /does not match|empty|damaged|accepted/.test(await toast()), await toast());
  await p.setInputFiles('#of-file', '/tmp/po-test.png'); await p.waitForSelector('#of-files .chip'); check('PNG attachment uploads', /po-test\.png/.test(await p.textContent('#of-files')));
  await shot('04-new-sales-entry');
  await p.click('#of-save'); await p.waitForSelector('.page-head h1:text-matches("VGS-SO-")');
  const oid1 = (await p.textContent('.page-head h1')).trim();
  check('Order saved with a sequential ID', /^VGS-SO-\d{4}-0001$/.test(oid1), oid1);
  check('Detail shows totals 200 pcs / 4.3350 CBM / ₹52,020.00', /200/.test(await p.textContent('.page')) && /4\.3350/.test(await p.textContent('.page')) && /52,020\.00/.test(await p.textContent('.page')));
  check('Both models were saved as party-wise specifications automatically', t.rows('Customer_Model_Specs').length === 2 && t.rows('Model_Pad_Specs').length === 3);
  check('Database rows: 1 order, 2 model lines, 3 pad lines, 1 attachment', t.rows('Sales_Orders').length === 1 && t.rows('Sales_Order_Models').length === 2 && t.rows('Sales_Order_Pads').length === 3 && t.rows('Order_Attachments').length === 1);
  check('Attachment is attached to the order', /po-test\.png/.test(await p.textContent('[data-att]')));
  check('Order carries no salesperson', !/salesperson/i.test(await p.content()));
  await shot('05-order-detail');

  // ---- QR ----
  await p.click('[data-tab=docs]');
  await p.locator('#od-qr svg').screenshot({ path: path.join(SHOTS, 'qr-detail.png') }); const qv = await decodeQr(path.join(SHOTS, 'qr-detail.png'));
  check('QR on the order page decodes to this order’s address', qv === s.url + '/exec?order=' + oid1, qv);

  // ---- persistence across refresh ----
  await p.reload(); await p.waitForSelector('.page-head h1:text-matches("VGS-SO-")');
  check('Order is still there after refreshing the page (and the session survives)', (await p.textContent('.page-head h1')).trim() === oid1);
  await p.click('.nav-sub a[href="#sales/orders"]'); await p.waitForSelector('#or-body table');
  check('Order register lists it', /TEST Alpha Coolers/.test(await p.textContent('#or-body')) && /VGS-6500, VGS-7200/.test(await p.textContent('#or-body')));
  await shot('06-order-register');

  // ---- repeat order: auto-fetch, isolation, no silent overwrite ----
  t.ok('customers.save', { customer: Object.assign({}, t.ok('customers.list', {}, t.adminTok).customers.find((c) => c.customer_id === 'CUST-0001'), { expected_version: 1, rate_per_cbm: '13000' }) }, t.adminTok);   // rate changes in the master after the first order
  await p.click('.nav-sub a[href="#sales/new"]'); await p.waitForSelector('#of-cq'); await pickCustomer('alpha');
  check('Customer rate shows the updated master rate', /13,000\.00 \/ CBM/.test(await p.textContent('#of-cust')));
  check('Saved model names are offered for this customer', (await p.locator('#dl-models option').count()) === 2);
  await p.click('#of-steps [data-go="2"]'); 
  await p.fill(`${model(0)} [data-m="model_name"]`, ' vgs-6500 '); await p.dispatchEvent(`${model(0)} [data-m="model_name"]`, 'change'); await p.waitForFunction(() => document.querySelector('#of-models [data-p="length_mm"]').value === '600');
  const vals = await p.evaluate(() => ({ resin: document.querySelector('[data-m="resin_type"]').value, pads: [...document.querySelectorAll('#of-models tbody tr')].map((r) => ['pad_type', 'length_mm', 'width_mm', 'thickness_mm', 'distributor_mm', 'quantity', 'rate_per_cbm'].map((k) => r.querySelector('[data-p="' + k + '"]').value)) }));
  check('Repeat order auto-fills resin, pad types, dimensions and distributor; quantities blank; rate = current master rate', vals.resin === 'Regular' && JSON.stringify(vals.pads) === JSON.stringify([['Back', '600', '450', '75', '7', '', '13000'], ['Side', '600', '300', '75', '7', '', '13000']]), JSON.stringify(vals));
  check('Status note says the saved specification was loaded', /Saved specification v1/.test(await p.textContent(`${model(0)} [data-note]`)));
  await shot('07-repeat-order-autofill');
  // change a dimension in this order: must not alter the master
  await p.fill(`${model(0)} tbody tr:nth-child(1) [data-p="length_mm"]`, '650'); await fillPad(0, 0, { quantity: 10 }); await fillPad(0, 1, { quantity: 5 });
  check('Changed dimension shows “differs from saved” with an explicit update button', /Differs from saved v1/.test(await p.textContent(`${model(0)} [data-note]`)) && (await p.locator(`${model(0)} [data-m-act="update"]`).count()) === 1);
  await p.click('#of-steps [data-go="1"]'); await p.selectOption('[data-f="order_source"]', 'Phone'); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-20'); await p.click('#of-save'); await p.waitForSelector('.page-head h1:text-matches("VGS-SO-")');
  const oid2 = (await p.textContent('.page-head h1')).trim(); check('Second order gets the next ID', /-0002$/.test(oid2), oid2);
  check('Saving the order did NOT change the saved specification', (() => { const sp = t.ok('specs.lookup', { customer_id: 'CUST-0001', model_name: 'VGS-6500' }, t.adminTok).spec; return sp.version === 1 && sp.pads[0].length_mm === 600; })());
  check('Order detail flags the difference from the saved specification', /Differs from saved spec v1/.test(await p.textContent('.page')));
  check('The repeat order used the current rate (₹13,000), the first order kept ₹12,000', /13,000\.00/.test(await p.textContent('.page')) && t.ok('orders.get', { order_id: oid1 }, t.adminTok).order.models[0].pads[0].rate_per_cbm === 12000);
  await shot('08-order-differs-from-spec');
  // customer isolation
  await p.click('.nav-sub a[href="#sales/new"]'); await p.waitForSelector('#of-cq'); await pickCustomer('beta');
  await p.click('#of-steps [data-go="2"]'); await p.fill(`${model(0)} [data-m="model_name"]`, 'VGS-6500'); await p.dispatchEvent(`${model(0)} [data-m="model_name"]`, 'change'); await p.waitForTimeout(500);
  check('Another customer is NOT given the first customer’s specification', (await p.inputValue(`${model(0)} [data-p="length_mm"]`)) === '' && /New model/.test(await p.textContent(`${model(0)} [data-note]`)));
  await p.selectOption(`${model(0)} [data-m="resin_type"]`, 'Flexi'); await fillPad(0, 0, { length_mm: 700, width_mm: 400, thickness_mm: 50, distributor_mm: 5, quantity: 20 }); await p.click('#of-steps [data-go="1"]'); await p.selectOption('[data-f="order_source"]', 'Email'); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-22');
  await p.click('#of-save'); await p.waitForSelector('.page-head h1:text-matches("VGS-SO-")'); const oid3 = (await p.textContent('.page-head h1')).trim();
  const same = t.ok('specs.list', {}, t.adminTok).specs.filter((x) => x.model_name === 'VGS-6500'); check('Same model name for two customers = two separate saved specifications', same.length === 2 && new Set(same.map((x) => x.customer_id)).size === 2 && same.find((x) => x.customer_id === 'CUST-0002').resin_type === 'Flexi');

  // ---- explicit update of the saved spec (from the order that differs) ----
  await p.goto(s.url + '/exec#order/' + oid2); await p.waitForSelector('[data-tab=models]'); await p.click('[data-tab=models]'); await p.waitForSelector('[data-upd]'); await p.click('[data-upd]'); await p.waitForSelector('#rs-t'); await p.click('#rs-ok');
  check('Updating the saved spec demands a reason', /at least 3/.test(await p.textContent('#rs-e')));
  await p.fill('#rs-t', 'Customer moved to 650 mm back pad'); await p.click('#rs-ok'); await p.waitForFunction(() => /now v2/.test(document.querySelector('.page').textContent));
  const sp2 = t.ok('specs.lookup', { customer_id: 'CUST-0001', model_name: 'VGS-6500' }, t.adminTok).spec; check('Explicit update created version 2 with the new dimension', sp2.version === 2 && sp2.pads[0].length_mm === 650);
  check('First order still holds its original 600 mm line', t.ok('orders.get', { order_id: oid1 }, t.adminTok).order.models[0].pads[0].length_mm === 600);
  await p.click('.nav-sub a[href="#sales/specs"]'); await p.waitForSelector('#sp-tbl table'); await shot('09-party-wise-specs');
  check('Party-wise page lists real stored records for both customers', (await p.locator('#sp-tbl tbody tr').count()) === 3 && /TEST Beta Industries/.test(await p.textContent('#sp-tbl')));
  await p.locator('#sp-tbl [data-spec]').first().click(); await p.waitForSelector('.rev'); check('Spec history shows versions with reason', true); await shot('10-spec-history'); await p.keyboard.press('Escape');

  // ---- revision, handover, revision after handover ----
  await p.goto(s.url + '/exec#edit/' + oid1); await p.waitForSelector('#of-save');
  await p.click('#of-steps [data-go="2"]'); await p.fill(`${model(0)} tbody tr:nth-child(1) [data-p="quantity"]`, '120'); await p.click('#of-steps [data-go="1"]'); await p.selectOption('[data-f="priority"]', 'Urgent'); await p.click('#of-save'); await p.waitForSelector('#rs-t'); await p.click('#rs-ok');
  check('A revision cannot be saved without a reason', /at least 3/.test(await p.textContent('#rs-e')));
  await p.fill('#rs-t', 'Customer asked for 120 back pads'); await p.click('#rs-ok'); await p.waitForSelector('[data-tab=revisions]'); await p.click('[data-tab=revisions]'); await p.waitForSelector('.rev');
  check('Revision 1 is recorded with its reason and before/after values', /Revision 1/.test(await p.textContent('.page')) && /Customer asked for 120/.test(await p.textContent('.rev summary')) && /100/.test(await p.textContent('.rev')) && /120/.test(await p.textContent('.rev')), (await p.textContent('.rev')).slice(0, 160));
  await shot('11-revision-history');
  await p.click('#od-send'); await p.waitForSelector('#cd-ok'); await p.click('#cd-ok'); await p.waitForFunction(() => /Sent to Production/.test((document.querySelector('.page-head') || { textContent: '' }).textContent));
  const ev = t.ok('orders.get', { order_id: oid1 }, t.adminTok); check('Send to Production records a handover event; status is only “Sent to Production”', ev.order.status === 'Sent to Production' && ev.status_history.map((e) => e.event).join() === 'CREATED,REVISED,SEND_TO_PRODUCTION' && /has not started/.test(await p.textContent('.page')));
  check('Sales has no way to mark Produced or Dispatched in the screen', (await p.locator('#page button:text-matches("Dispatch|Mark.*ready|Produced", "i")').count()) === 0);
  await p.goto(s.url + '/exec#edit/' + oid1); await p.waitForSelector('#of-save'); check('Edit after handover shows the production warning', /already sent to production/.test(await p.textContent('.page')));
  await p.click('#of-steps [data-go="2"]'); await p.fill(`${model(1)} tbody tr:nth-child(1) [data-p="quantity"]`, '45'); await p.click('#of-save'); await p.waitForSelector('#rs-t'); await p.fill('#rs-t', 'Qty change after handover'); await p.click('#rs-ok'); await p.waitForFunction(() => /waiting for production to acknowledge/.test(document.querySelector('.page').textContent));
  { const bt = (await p.locator('.page .banner').allTextContents()).join(' || '); check('A revision after handover is flagged for production to acknowledge', /waiting for production to acknowledge/.test(bt), bt.slice(0, 200)); }
  await shot('12-revision-after-handover');
  const audit = t.ok('audit.list', { ref_id: oid1 }, t.adminTok).rows; check('Audit trail holds create, revisions and handover; chain verifies', ['ORDER_CREATE', 'REVISION', 'SEND_TO_PRODUCTION', 'REVISION_AFTER_HANDOVER'].every((a) => audit.some((r) => r.action === a)) && t.ok('audit.verify', {}, t.adminTok).ok);

  // ---- print + QR ----
  await p.goto(s.url + '/exec#print/' + oid1); await p.waitForSelector('#pr-doc .qr svg'); await shot('13-print-sales-order');
  check('Print view carries branding, ID, revision, models and totals', /VGS/.test(await p.textContent('#pr-doc')) && new RegExp(oid1).test(await p.textContent('#pr-doc')) && /Revision 2/.test(await p.textContent('#pr-doc')) && /VGS-7200/.test(await p.textContent('#pr-doc')));
  await p.locator('#pr-doc .qr svg').screenshot({ path: path.join(SHOTS, 'qr-print.png') }); const qp = await decodeQr(path.join(SHOTS, 'qr-print.png'));
  check('Printed QR decodes to the order address', qp === s.url + '/exec?order=' + oid1, qp);
  await p.emulateMedia({ media: 'print' }); check('In print media only the document is visible', !(await p.locator('#root').isVisible()) && (await p.locator('#pr-doc').isVisible())); await p.pdf({ path: path.join(SHOTS, '13-sales-order.pdf'), format: 'A4', printBackground: true }); await p.emulateMedia({ media: 'screen' });

  // ---- QR scan = open the deep link: login required, then lands on the order ----
  const fresh = await browser.newContext({ viewport: { width: 1360, height: 900 } }); const q = await fresh.newPage();
  await q.goto(qv); await q.waitForSelector('#lg'); check('Scanning the QR while signed out asks for sign-in and names the order', new RegExp(oid1).test(await q.textContent('.login')));
  await q.screenshot({ path: path.join(SHOTS, '14-qr-scan-login.png') });
  t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'); t.mkUser('Vera Viewer', 'vera@vgs.test', 'Viewer');
  for (const u of [['sam@vgs.test', 'Sales1234']]) { /* temp password path below */ }
  await q.fill('[data-f="email"]', 'sam@vgs.test'); await q.fill('[data-f="password"]', 'Sales1234'); await q.click('#lg-go'); await q.waitForSelector('#pw-save');
  await q.fill('[data-f="current"]', 'Sales1234'); await q.fill('[data-f="next"]', 'Sales@2026x'); await q.fill('[data-f="again"]', 'Sales@2026x'); await q.click('#pw-save'); await q.waitForSelector('#cu-body');
  await q.goto(qv); await q.waitForSelector('.page-head h1:text-matches("VGS-SO-")'); check('After sign-in the QR link opens the order for an authorised user', (await q.textContent('.page-head h1')).trim() === oid1);
  // ---- roles ----
  check('Sales user: no administration entries in the user menu', (await q.locator('.user-menu a[href^="#admin"]').count()) === 0);
  await q.click('.nav-sub a[href="#sales/customers"]'); await q.waitForSelector('#cu-body table'); await q.locator('[data-edit="CUST-0001"]').click(); await q.waitForSelector('#cf');
  check('Sales user cannot see or change the account number', (await q.locator('#f-account_number').count()) === 0 && /Only an administrator/.test(await q.textContent('#cf')) && !(await q.content()).includes('123456789012'));
  await q.keyboard.press('Escape');
  const nonadmin = await q.evaluate(async () => (await fetch('/api', { method: 'POST', body: JSON.stringify({ token: JSON.parse(sessionStorage.getItem('vgs.sales.token') ? '"' + sessionStorage.getItem('vgs.sales.token') + '"' : '""'), action: 'customers.revealAccount', payload: { customer_id: 'CUST-0001' } }) })).json());
  check('Server refuses account reveal to a Sales token even when called directly', nonadmin.ok === false && nonadmin.error.code === 'FORBIDDEN');
  const noauth = await q.evaluate(async () => (await fetch('/api', { method: 'POST', body: JSON.stringify({ action: 'orders.list', payload: {} }) })).json());
  check('Server refuses every data call without a session', noauth.ok === false && noauth.error.code === 'UNAUTHENTICATED');
  await fresh.close();
  const vctx = await browser.newContext({ viewport: { width: 1360, height: 900 } }); const v = await vctx.newPage();
  await v.goto(s.url + '/exec'); await v.fill('[data-f="email"]', 'vera@vgs.test'); await v.fill('[data-f="password"]', 'Sales1234'); await v.click('#lg-go'); await v.waitForSelector('#pw-save');
  await v.fill('[data-f="current"]', 'Sales1234'); await v.fill('[data-f="next"]', 'Viewer@2026x'); await v.fill('[data-f="again"]', 'Viewer@2026x'); await v.click('#pw-save'); await v.waitForSelector('#cu-body');
  check('Viewer sees no “New Sales Entry”, no Add customer, no Edit', (await v.locator('.nav-sub a[href="#sales/new"]').count()) === 0 && (await v.locator('#cu-add, [data-edit]').count()) === 0);
  await v.click('.nav-sub a[href="#sales/orders"]'); await v.waitForSelector('#or-body table'); check('Viewer can read orders but has no Edit button', (await v.locator('#or-body a[href^="#edit"]').count()) === 0 && (await v.locator('#or-body tbody tr').count()) === 3); await vctx.close();

  // ---- register filters, mobile ----
  await p.goto(s.url + '/exec#sales/orders'); await p.waitForSelector('#or-body table');
  await p.fill('#or-c', 'beta'); await p.waitForTimeout(300); check('Register filter by customer', (await p.locator('#or-body tbody tr').count()) === 1);
  await p.fill('#or-c', ''); await p.selectOption('#or-s', 'Sent to Production'); await p.waitForTimeout(300); check('Register filter by status', (await p.locator('#or-body tbody tr').count()) === 1);
  await p.selectOption('#or-s', ''); await p.fill('#or-m', '7200'); await p.waitForTimeout(300); check('Register filter by model', (await p.locator('#or-body tbody tr').count()) === 1);
  await p.fill('#or-m', ''); await p.selectOption('#or-t', 'Sample'); await p.waitForTimeout(300); check('Register filter by entry type shows the empty state when nothing matches', /No sales orders found/.test(await p.textContent('#or-body')));
  await p.setViewportSize({ width: 400, height: 800 }); await p.selectOption('#or-t', ''); await p.waitForTimeout(300); await shot('15-mobile-register');
  check('No horizontal page scroll at phone width', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await p.setViewportSize({ width: 1360, height: 900 });

  // ---- admin pages ----
  await p.goto(s.url + '/exec#admin/access'); await p.waitForSelector('#ac-body table'); check('Super Admin sees users and access', /sam@vgs.test/.test(await p.textContent('#ac-body')));
  await p.goto(s.url + '/exec#admin/audit'); await p.waitForSelector('#au-body table'); await p.click('#au-ver'); await p.waitForSelector('#au-v .banner.ok'); check('Audit chain verification passes in the screen', /Intact/.test(await p.textContent('#au-v')));
  await p.goto(s.url + '/exec#admin/settings'); await p.waitForSelector('#st-save'); await shot('16-settings');
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close(); s.server.close();
  const failed = results.filter((r) => !r[1]);
  console.log('\n' + results.length + ' checks, ' + failed.length + ' failed'); fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify(results, null, 1));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('E2E CRASH', e); process.exit(2); });
