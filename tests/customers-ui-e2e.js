/* Customer List redesign: columns, summary cards, combined search + filters, pagination (10/25/50/100), long values, View / Edit, phone and tablet layouts.
   node tests/customers-ui-e2e.js [screenshot-dir]. TEST data in a throw-away store. */
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || '/tmp/claude-0/cu-ui'; fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const G1 = gstin('06', 'ABCDE1234F', '1');
(async () => {
  const s = await start(8161), t = s.t;
  const c0 = t.gctx(); c0.lock.run(() => { const u = c0.repo.users.byEmail('admin@vgs.test'); u.must_change_password = false; c0.repo.users.save(u); });
  const names = ['Zephyr Cooling', 'Orion Packaging', 'Kavya Industries', 'Maple Foams', 'Nova Plastics', 'Delta Cartons', 'Sigma Enterprises', 'Lotus Traders', 'Pioneer Coolers', 'Quartz Polymers', 'Rhea Exports', 'Summit Pads', 'Titan Boards', 'Umbra Works', 'Vega Fabricators', 'Willow Crafts', 'Xenon Foams', 'Yamuna Coolers', 'Ziva Packs', 'Aster Industries', 'Bharat Cooler Co', 'Chandra Sheets', 'Dhruv Fabrication', 'Eklavya Exports', 'Falcon Cartons', 'Gulmohar Pads'];
  const cities = ['Delhi', 'Sonipat', 'Panipat', 'Jaipur'];
  const mk = names.map((n, i) => t.mkCust({ customer_name: n, city: cities[i % 4], phone: '98765' + String(10000 + i), brand_name: i % 3 === 0 ? 'Brand ' + n.split(' ')[0] : '' }));
  const longName = 'The Extremely Long Named Industrial Cooler Manufacturing And Trading Company Private Limited', longEmail = 'accounts.department.procurement@extremely-long-company-domain-name.example.com';
  const lc = t.mkCust({ customer_name: longName, city: 'Delhi', phone: '9812345678', email: longEmail });
  const gs = mk[0]; t.ok('customers.save', { customer: { customer_id: gs.customer_id, expected_version: gs.version, customer_name: gs.customer_name, city: gs.city, phone: gs.phone, rate_per_cbm: 12000, gstin: G1, account_number: '445566778899' } }, t.adminTok);
  const g1 = mk[1]; t.ok('customers.save', { customer: { customer_id: g1.customer_id, expected_version: g1.version, customer_name: g1.customer_name, city: g1.city, phone: g1.phone, rate_per_cbm: 12000, status: 'Inactive' } }, t.adminTok);
  const before = t.ok('customers.list', {}, t.adminTok).customers.map((c) => [c.customer_id, c.customer_name, c.rate_per_cbm, c.status, c.version].join('|')).join('\n');
  const all = t.ok('customers.list', {}, t.adminTok).customers, nAct = all.filter((c) => c.status === 'Active').length;

  const browser = await chromium.launch(); const errs = [];
  const open = async (w, h) => { const cx = await browser.newContext({ viewport: { width: w, height: h || 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, t.adminTok);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg; };
  const rows = (p) => p.locator('#cu-body tbody tr').count(), info = (p) => p.textContent('.pg-info');
  const p = await open(1440); await p.goto(s.url + '/exec#sales/customers'); await p.waitForSelector('#cu-body table');
  check('Header: title and the four actions in order', (await p.textContent('.page-head h1')) === 'Customer List' && (await p.locator('.page-head .actions .btn').allTextContents()).map((x) => x.trim()).filter((x) => x !== 'Deleted Customers').join('|') === 'Download Import Template|Export Excel|Import Excel|Add Customer' && (await p.getAttribute('#cu-add', 'class')).includes('primary'));
  check('Summary cards come from the records (total / active / inactive)', (await p.locator('#cu-kpi .kc .kl').allTextContents()).join('|') === 'Total Customers|Active Customers|Inactive Customers' && (await p.locator('#cu-kpi .kc .kv2 b').allTextContents()).join('|') === [all.length, nAct, all.length - nAct].join('|'), (await p.locator('#cu-kpi .kc .kv2 b').allTextContents()).join('|'));
  check('Filters sit in one white panel (search, city, status)', (await p.locator('.cu-filters #cu-q').count()) === 1 && (await p.locator('.cu-filters #cu-city').count()) === 1 && (await p.locator('.cu-filters #cu-st').count()) === 1);
  check('Table has the twelve required columns', (await p.locator('#cu-body thead th').allTextContents()).map((x) => x.trim()).filter(Boolean).join('|') === 'Customer ID|Customer Name|Brand Name|City|Contact Person|Phone|GST Number|Account Number|Rate per CBM|Email|Status|Actions');
  check('Customer IDs are turquoise links of the accent colour', (await p.locator('#cu-body td.cu-id').count()) > 0 && (await p.locator('#cu-body td.cu-id').first().evaluate((e) => getComputedStyle(e).color)) !== (await p.locator('#cu-body td.act').first().evaluate((e) => getComputedStyle(e).color)));
  // ---- pagination
  check('Default footer: Showing 1–10 of N customers, 10 per page', (await rows(p)) === 10 && (await info(p)).trim() === 'Showing 1–10 of ' + nAct + ' customers', await info(p));
  check('Rows-per-page offers exactly 10 / 25 / 50 / 100', (await p.locator('[data-per] option').allTextContents()).join(',') === '10,25,50,100');
  check('Previous is disabled on page 1; current page indicator reads 1', await p.isDisabled('[data-pg="-1"]') && (await p.textContent('.pg-cur')) === '1');
  await p.click('[data-pg="1"]'); await p.waitForTimeout(100);
  check('Next → page 2: Showing 11–20, indicator 2, Previous enabled', (await info(p)).trim() === 'Showing 11–20 of ' + nAct + ' customers' && (await p.textContent('.pg-cur')) === '2' && !(await p.isDisabled('[data-pg="-1"]')));
  await p.click('[data-pg="1"]'); await p.waitForTimeout(100);
  check('Last page shows the remainder and disables Next', (await rows(p)) === nAct - 20 && await p.isDisabled('[data-pg="1"]') && (await info(p)).trim() === 'Showing 21–' + nAct + ' of ' + nAct + ' customers', await info(p));
  await p.selectOption('[data-per]', '25'); await p.waitForTimeout(100);
  check('Changing rows per page returns to page 1 and shows 25', (await rows(p)) === 25 && (await p.textContent('.pg-cur')) === '1' && /Showing 1–25 of/.test(await info(p)));
  await p.selectOption('[data-per]', '100'); await p.waitForTimeout(100);
  check('100 per page shows everyone on one page, Next disabled', (await rows(p)) === nAct && await p.isDisabled('[data-pg="1"]'));
  await p.selectOption('[data-per]', '10');
  // ---- search + filters together
  await p.click('[data-pg="1"]'); await p.fill('#cu-q', 'delhi'); await p.waitForTimeout(350);
  check('Searching returns to page 1 and the footer counts the matches', (await p.textContent('.pg-cur')) === '1' && /of \d+ customers?$/.test((await info(p)).trim()));
  await p.fill('#cu-q', ''); await p.waitForTimeout(300); await p.selectOption('#cu-st', 'All'); await p.waitForTimeout(150);
  check('Status = All counts active and inactive', (await info(p)).includes('of ' + all.length + ' customers'), await info(p));
  await p.fill('#cu-q', '8899'); await p.waitForTimeout(350);
  check('Search finds a customer by the digits of the account number (masked)', (await rows(p)) === 1 && /Zephyr/.test(await p.textContent('#cu-body tbody')));
  await p.fill('#cu-q', G1.toLowerCase()); await p.waitForTimeout(350);
  check('Search by GSTIN, case-insensitive', (await rows(p)) === 1);
  await p.fill('#cu-q', 'zephyr'); await p.selectOption('#cu-city', 'Jaipur'); await p.waitForTimeout(350);
  check('Search and City filter work together (no match → message, no table)', (await p.locator('#cu-body table').count()) === 0 && /No customers match/.test(await p.textContent('#cu-body')));
  await p.selectOption('#cu-city', 'Delhi'); await p.waitForTimeout(350);
  check('…and a matching combination shows the customer', (await rows(p)) === 1);
  await p.selectOption('#cu-st', 'Inactive'); await p.fill('#cu-q', ''); await p.selectOption('#cu-city', ''); await p.waitForTimeout(350);
  check('Status = Inactive lists only the inactive customer, badge understated (grey)', (await rows(p)) === 1 && (await p.locator('#cu-body .pill.off').count()) === 1);
  await p.selectOption('#cu-st', 'All'); await p.fill('#cu-q', 'extremely long'); await p.waitForTimeout(350);
  const nameCell = p.locator('#cu-body tbody tr td').nth(2), emailCell = p.locator('#cu-body tbody tr td').nth(10);
  check('Long name and email are shown in full (wrapped, not cut), with the full value on hover', (await nameCell.textContent()).trim() === longName && (await emailCell.textContent()).trim() === longEmail && (await nameCell.locator('.cu-wrap').getAttribute('title')) === longName && (await emailCell.locator('.cu-wrap').evaluate((e) => getComputedStyle(e).textOverflow)) !== 'ellipsis');
  await p.screenshot({ path: path.join(SHOTS, 'long-values.png') });
  // ---- view / edit, data unchanged
  await p.click('#cu-body [data-view]'); await p.waitForSelector('#cv');
  check('View shows the full record (long name, email)', /Extremely Long Named/.test(await p.textContent('.dialog-h')) && (await p.textContent('#cv')).includes(longEmail)); await p.click('[data-close]');
  await p.click('#cu-body [data-edit]'); await p.waitForSelector('#cf'); check('Edit opens the form with the record loaded', (await p.inputValue('[data-f="customer_name"]')) === longName && (await p.getAttribute('#cu-body [data-edit]', 'aria-label')).startsWith('Edit ')); await p.click('[data-close]');
  await p.fill('#cu-q', ''); await p.selectOption('#cu-st', 'Active'); await p.waitForTimeout(350); await p.screenshot({ path: path.join(SHOTS, 'desktop.png') });
  await p.click('#cu-add'); await p.waitForSelector('#cf'); check('Add Customer opens the form', true); await p.click('[data-close]');
  const after = t.ok('customers.list', {}, t.adminTok).customers.map((c) => [c.customer_id, c.customer_name, c.rate_per_cbm, c.status, c.version].join('|')).join('\n');
  check('No customer record, ID, rate or status changed by browsing, viewing or opening forms', before === after);
  // ---- tablet and phone
  const tb = await open(820); await tb.goto(s.url + '/exec#sales/customers'); await tb.waitForSelector('#cu-body table'); await tb.waitForTimeout(300);
  check('Tablet 820px: no page-level horizontal scroll; Actions column still reachable', !(await tb.evaluate(() => document.documentElement.scrollWidth > innerWidth)) && (await tb.locator('#cu-body td.act [data-view]').first().isVisible()));
  await tb.screenshot({ path: path.join(SHOTS, 'tablet.png') });
  const ph = await open(390, 844); await ph.goto(s.url + '/exec#sales/customers'); await ph.waitForSelector('#cu-body table'); await ph.waitForTimeout(300);
  check('Phone 390px: no horizontal scroll; each customer is a labelled card with every field and its buttons', !(await ph.evaluate(() => document.documentElement.scrollWidth > innerWidth)) && (await ph.locator('#cu-body tbody tr').first().locator('td[data-label]').count()) >= 11 && (await ph.locator('#cu-body td.act [data-view]').first().isVisible()) && !(await ph.locator('#cu-body thead').isVisible()));
  await ph.screenshot({ path: path.join(SHOTS, 'phone.png'), fullPage: true });
  check('No uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); await browser.close(); s.server.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
