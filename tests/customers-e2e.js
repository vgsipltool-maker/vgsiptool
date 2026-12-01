/* Browser walk-through of the Customer List (SAL-005), customer Excel import / export (SAL-001) and duplicate prevention (SAL-002).
   node tests/customers-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-customers'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const G1 = gstin('06', 'ABCDE1234F', '1'), G2 = gstin('07', 'PQRST5678K', '1'), G3 = gstin('09', 'LMNOP9012Q', '1');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cuxe-'));
const py = (code, ...args) => cp.execFileSync('python3', ['-W', 'ignore', '-c', code, ...args], { encoding: 'utf8' });

(async () => {
  const s = await start(8142), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test'); const sales = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); ['sam@vgs.test', 'view@vgs.test'].forEach(clear);
  const a = t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', gstin: G1, brand_name: 'Arctic' });
  t.mkCust({ customer_name: 'Beta Industries', city: 'Delhi', phone: '9876500002' }); const c3 = t.mkCust({ customer_name: 'Gamma Air', city: 'Delhi', phone: '9876500003' });
  t.ok('customers.save', { customer: { customer_id: c3.customer_id, expected_version: c3.version, customer_name: 'Gamma Air', city: 'Delhi', phone: '9876500003', rate_per_cbm: 12000, status: 'Inactive' } }, t.adminTok);
  t.ok('customers.save', { customer: { customer_id: a.customer_id, expected_version: a.version, customer_name: a.customer_name, city: a.city, phone: a.phone, rate_per_cbm: 12000, gstin: G1, account_number: '998877665544', billing_address: 'B-1 Sector 4', delivery_address: 'Plot 9 Kundli', payment_terms: '30 days' } }, t.adminTok);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET|net::ERR|Failed to load resource/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const dl = async (pg, sel, name) => { const w = pg.waitForEvent('download'); await pg.click(sel); const d = await w; const f = path.join(tmp, name || d.suggestedFilename()); await d.saveAs(f); return { f, name: d.suggestedFilename() }; };
  const sheetJson = (f, sheet) => JSON.parse(py('import sys,json,openpyxl;wb=openpyxl.load_workbook(sys.argv[1]);ws=wb[sys.argv[2]];print(json.dumps([[c.value for c in r] for r in ws.iter_rows()]))', f, sheet));
  const kcards = async (pg) => (await pg.locator('#cu-kpi .kc .kv2 b').allTextContents()).map((x) => x.trim());

  const p = await open(t.adminTok); await p.goto(s.url + '/exec'); await p.waitForSelector('#cu-body table'); await shot(p, 'customer-list');
  // ---------- list ----------
  check('C1 Summary cards: total, active, inactive', JSON.stringify(await kcards(p)) === JSON.stringify(['3', '2', '1']), (await kcards(p)).join());
  await p.selectOption('#cu-st', 'All'); await p.selectOption('#cu-city', 'Delhi'); await p.waitForTimeout(250); check('C2 City filter', (await p.locator('#cu-body tbody tr').count()) === 2);
  await p.selectOption('#cu-city', ''); await p.fill('#cu-q', a.customer_id); await p.waitForTimeout(300); check('C2b Search by customer ID', (await p.locator('#cu-body tbody tr').count()) === 1);
  await p.click('[data-view]'); await p.waitForSelector('#cv'); const vt = (await p.locator('#cv').textContent()).replace(/\s+/g, ' ');
  check('C3 View shows every field incl. addresses and payment terms, account masked', /B-1 Sector 4/.test(vt) && /Plot 9 Kundli/.test(vt) && /30 days/.test(vt) && /••••5544/.test(vt) && !/998877665544/.test(vt), vt.slice(0, 200)); await p.keyboard.press('Escape'); await p.fill('#cu-q', ''); await p.selectOption('#cu-st', 'Active');

  // ---------- export + template ----------
  const ex = await dl(p, '#cu-exp'); const exr = sheetJson(ex.f, 'Customers');
  check('C4 Export is a real xlsx named VGS-Customers-<date>', /^VGS-Customers-\d{4}-\d{2}-\d{2}\.xlsx$/.test(ex.name), ex.name);
  check('C4b Export columns are exactly the specified ones, in order', JSON.stringify(exr[0]) === JSON.stringify(['Customer ID', 'Customer Name', 'Brand Name', 'City', 'Contact Person', 'Phone', 'Email', 'GSTIN', 'Account Number', 'Rate per CBM', 'Billing Address', 'Delivery Address', 'Payment Terms', 'Status']), JSON.stringify(exr[0]));
  const ar = exr.filter((r) => r[0] === a.customer_id)[0];
  check('C4c Export carries all customers (incl. inactive) and the full values; admin gets the account number', exr.length === 4 && ar[7] === G1 && ar[8] === '998877665544' && ar[10] === 'B-1 Sector 4' && ar[11] === 'Plot 9 Kundli' && ar[12] === '30 days' && ar[9] === 12000 && exr.some((r) => r[13] === 'Inactive'), JSON.stringify(ar));
  const tp = await dl(p, '#cu-tpl'); const th = sheetJson(tp.f, 'Customers'), ti = sheetJson(tp.f, 'Instructions');
  check('C5 Template: header-only Customers sheet with the same columns, plus an Instructions sheet', th.length === 1 && JSON.stringify(th[0]) === JSON.stringify(exr[0]) && ti.length >= 6, tp.name);

  // ---------- import: a real Excel file (deflate-compressed, made by openpyxl) ----------
  const xl = path.join(tmp, 'customers-upload.xlsx');
  py(`import sys,openpyxl
wb=openpyxl.Workbook();ws=wb.active;ws.title='Customers'
ws.append(['Customer Name','Brand','City','Contact','Phone Number','GST No','Rate','Delivery Address','Payment Terms','Notes'])
rows=[['Omega Foams','Omega','Panipat','Rakesh',9811100001,'${G2}',11800,'Plot 1','45 days','x'],
['Zenith Plastics','','Rohtak','',9811100002,'',12500,'','',''],
['Fresh Dup','','Delhi','',9811100003,'${G1}',12000,'','',''],
['Alpha Coolers Private Limited','','Panipat','',9811100004,'',12000,'','',''],
['Sigma Traders','','Hisar','',9876500002,'',12000,'','',''],
['Bad Phone Co','','Hisar','','12','',12000,'','',''],
['omega foams','','PANIPAT','',9811100005,'',12000,'','',''],
['Lambda Works','','Ambala','',9811100006,'${G3}',13000,'Gate 3','60 days','']]
[ws.append(r) for r in rows]
wb.save(sys.argv[1])`, xl);
  await p.click('#cu-imp'); await p.waitForSelector('#ci-file'); await shot(p, 'import-step1');
  await p.setInputFiles('#ci-file', xl); await p.waitForSelector('.ci-t');
  const sm = (await p.locator('.ci-kpis .kcard b').allTextContents()).map((x) => x.trim());
  check('C6 Preview summary: 8 rows, 3 ready, 2 need review, 3 errors', JSON.stringify(sm) === JSON.stringify(['8', '3', '2', '3']), sm.join());
  const rowTxt = async (n) => (await p.locator('.ci-t tr[data-r="' + n + '"]').textContent()).replace(/\s+/g, ' ');
  check('C6b GSTIN duplicate is an error that names the existing customer', /Error/.test(await rowTxt(4)) && new RegExp('already belongs to Alpha Coolers Pvt Ltd \\(' + a.customer_id).test(await rowTxt(4)), await rowTxt(4));
  check('C6c Similar name and shared phone are reviews with the matching records shown', /Review/.test(await rowTxt(5)) && /Similar to existing customer "Alpha Coolers Pvt Ltd"/.test(await rowTxt(5)) && /Review/.test(await rowTxt(6)) && /also used by Beta Industries/.test(await rowTxt(6)));
  check('C6d Invalid phone and a duplicate inside the file are errors', /Error/.test(await rowTxt(7)) && /valid 10-digit/.test(await rowTxt(7)) && /Error/.test(await rowTxt(8)) && /file row 2/.test(await rowTxt(8)), await rowTxt(8));
  check('C6e The unknown extra column is reported as not used', /Columns not used: Notes/.test(await p.locator('#ci-body').textContent()));
  await shot(p, 'import-preview');
  const er = await dl(p, '#ci-err'); const erj = sheetJson(er.f, 'Rows not imported');
  check('C7 Error report downloads as xlsx with every flagged row and its reason', er.name.startsWith('VGS-Customer-Import-Errors-') && erj.length === 6 && erj.some((r) => r[0] === 4 && /already belongs/.test(r[6])) && erj.some((r) => r[0] === 5 && r[5] === 'Needs review'), JSON.stringify(erj.map((r) => r[0] + ':' + r[5])));
  check('C8 Nothing is saved yet', t.rows('Customers').length === 3);
  // approve row 5 only, without a reason first
  await p.check('.ci-ck[data-row="5"]'); check('C9 Approving a review row asks for a reason and the button counts it', (await p.locator('#ci-reason').isVisible()) && /Import 4 customers/.test(await p.locator('#ci-go').textContent()));
  await p.click('#ci-go'); await p.waitForTimeout(250); check('C9b Import is refused without a reason', t.rows('Customers').length === 3 && /Enter a reason/.test(await p.locator('#ci-why').textContent()));
  await p.fill('#ci-reason', 'Different legal entity of the same group'); await p.click('#ci-go'); await p.waitForSelector('#ci-close');
  const done = (await p.locator('#ci-body').textContent()).replace(/\s+/g, ' ');
  check('C10 Result: 4 imported (3 ready + 1 approved), 4 not imported, exception recorded', /4 customers imported/.test(done) && /4 rows not imported/.test(done) && /1 approved despite a warning/.test(done), done.slice(0, 160));
  await shot(p, 'import-done'); await p.click('#ci-close'); await p.waitForSelector('#cu-body table'); await p.selectOption('#cu-st', 'All'); await p.waitForTimeout(250);
  const list = t.ok('customers.list', {}, t.adminTok).customers, news = list.filter((c) => ['Omega Foams', 'Zenith Plastics', 'Alpha Coolers Private Limited', 'Lambda Works'].includes(c.customer_name));
  check('C11 The new customers exist with unique system-issued IDs and all mapped fields (aliases, numeric phone)', news.length === 4 && new Set(news.map((c) => c.customer_id)).size === 4 && news.every((c) => /^CUST-/.test(c.customer_id)) && news.filter((c) => c.customer_name === 'Omega Foams')[0].phone && news.filter((c) => c.customer_name === 'Omega Foams')[0].delivery_address === 'Plot 1' && news.filter((c) => c.customer_name === 'Omega Foams')[0].gstin === G2 && news.filter((c) => c.customer_name === 'Lambda Works')[0].payment_terms === '60 days', JSON.stringify(news.map((c) => c.customer_id)));
  check('C11b The skipped rows were not created and existing customers are untouched', !list.some((c) => ['Fresh Dup', 'Sigma Traders', 'Bad Phone Co'].includes(c.customer_name)) && list.filter((c) => c.customer_name === 'Omega Foams').length === 1 && list.length === 7 && list.filter((c) => c.customer_id === a.customer_id)[0].version === 2);
  check('C11c The list and cards refreshed after the import', JSON.stringify(await kcards(p)) === JSON.stringify(['7', '6', '1']), (await kcards(p)).join());
  check('C12 Audit trail: creations from the import, the exception with its reason, the import summary', (() => { const au = t.rows('Audit_Log').map((r) => r.join('|')); return au.filter((x) => /CUSTOMER_CREATE/.test(x) && /Excel import: customers-upload.xlsx/.test(x)).length === 4 && au.some((x) => /CUSTOMER_DUPLICATE_EXCEPTION/.test(x) && /Different legal entity/.test(x)) && au.some((x) => /CUSTOMER_IMPORT/.test(x)); })());

  // ---------- CSV, bad files ----------
  await p.click('#cu-imp'); await p.waitForSelector('#ci-file');
  const csv = path.join(tmp, 'c.csv'); fs.writeFileSync(csv, 'Customer Name,City,Phone,Rate per CBM,Delivery Address\n"Kappa, Foams",Sonipat,9811100077,12100,"12 ""Main"" Road, Kundli"\n');
  await p.setInputFiles('#ci-file', csv); await p.waitForSelector('.ci-t'); check('C13 CSV files work too (quotes and commas handled)', (await p.locator('.ci-kpis .kcard b').allTextContents()).map((x) => x.trim()).join() === '1,1,0,0'); await p.click('#ci-go'); await p.waitForSelector('#ci-close');
  const kappa = t.ok('customers.list', {}, t.adminTok).customers.filter((c) => c.customer_name === 'Kappa, Foams')[0]; check('C13b CSV values saved exactly', kappa && kappa.delivery_address === '12 "Main" Road, Kundli', JSON.stringify(kappa && kappa.delivery_address)); await p.click('#ci-close'); await p.waitForSelector('#cu-body table');
  await p.click('#cu-imp'); await p.waitForSelector('#ci-file'); const junk = path.join(tmp, 'x.xlsx'); fs.writeFileSync(junk, 'not a zip'); await p.setInputFiles('#ci-file', junk); await p.waitForSelector('#ci-body .banner.crit');
  check('C14 A file that is not Excel gets a plain message', /not an Excel/.test(await p.locator('#ci-body .banner').textContent()));
  const nocol = path.join(tmp, 'nc.csv'); fs.writeFileSync(nocol, 'Customer Name,City\nX Co,Delhi\n'); await p.setInputFiles('#ci-file', nocol); await p.waitForSelector('#ci-body .banner.crit');
  check('C14b Missing required columns are named', /Phone, Rate per CBM/.test(await p.locator('#ci-body .banner').textContent())); await p.click('[data-close]'); 

  // ---------- manual entry: duplicate prevention (SAL-002) ----------
  await p.click('#cu-add'); await p.waitForSelector('#cf');
  const fill = async (o) => { for (const [k, v] of Object.entries(o)) await p.fill('[data-f="' + k + '"]', v); };
  await fill({ customer_name: 'Alpha Coolers', city: 'Rohtak', phone: '9811188888', rate_per_cbm: '12000' }); await p.click('#cf-save'); await p.waitForSelector('#cf-msg:not([hidden])');
  const w1 = (await p.locator('#cf-msg').textContent()).replace(/\s+/g, ' ');
  check('C15 Similar name: warns with the matching record, offers Save anyway, saves nothing yet', /Possible duplicate/.test(w1) && /Alpha Coolers Pvt Ltd/.test(w1) && /Save anyway/.test(await p.locator('#cf-save').textContent()) && !t.ok('customers.list', {}, t.adminTok).customers.some((c) => c.phone === '98111 88888' || c.customer_name === 'Alpha Coolers'), w1.slice(0, 120));
  await shot(p, 'manual-dup-warning'); await p.click('#cf-save'); await p.waitForSelector('#cf', { state: 'detached' }); check('C15b Save anyway saves it (a legitimate exception)', t.ok('customers.list', {}, t.adminTok).customers.some((c) => c.customer_name === 'Alpha Coolers'));
  await p.click('#cu-add'); await p.waitForSelector('#cf'); await fill({ customer_name: 'Brand New Co', city: 'Hisar', phone: '9811177777', rate_per_cbm: '12000', gstin: G1 }); await p.click('#cf-save'); await p.waitForSelector('#cf-msg:not([hidden])');
  check('C16 Same GSTIN is blocked outright with the owner named', /Cannot save/.test(await p.locator('#cf-msg').textContent()) && /Alpha Coolers Pvt Ltd/.test(await p.locator('#cf-msg').textContent()) && (await p.locator('#cf-save').textContent()).includes('Add customer'));
  await p.click('[data-close]');

  // ---------- roles ----------
  const ps = await open(sales); await ps.goto(s.url + '/exec'); await ps.waitForSelector('#cu-body table');
  const se = await dl(ps, '#cu-exp'); const sj = sheetJson(se.f, 'Customers'), sa = sj.filter((r) => r[0] === a.customer_id)[0], sd = sheetJson(se.f, 'Export details');
  check('C17 Sales can export and import; account numbers are masked in a Sales export', sa[8] === '••••5544' && !JSON.stringify(sj).includes('998877665544') && /Masked/.test(JSON.stringify(sd)) && (await ps.locator('#cu-imp').count()) === 1);
  const pv = await open(view); await pv.goto(s.url + '/exec'); await pv.waitForSelector('#cu-body table');
  check('C18 Viewer: list, view and export buttons only (no import, add or edit)', (await pv.locator('#cu-imp').count()) === 0 && (await pv.locator('#cu-add').count()) === 0 && (await pv.locator('[data-edit]').count()) === 0 && (await pv.locator('[data-view]').count()) > 0);
  check('C19 No uncaught errors in the browser', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
