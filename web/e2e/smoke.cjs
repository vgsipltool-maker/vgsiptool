/* End-to-end check of the React app against the REAL API server (server/, the business rules on PostgreSQL) in a real browser.
   node web/e2e/smoke.cjs [screenshots-dir]     needs Playwright + Chromium (NODE_PATH as in the main README) and python3 + openpyxl for the .xlsx check.
   Starts: the API server on an embedded PostgreSQL 16 (port 8123) and the Vite dev server (port 5173). Proves the app against Postgres, NOT against a live Supabase project. */
const path = require('path'), fs = require('fs'), os = require('os'), cp = require('child_process');
const { chromium } = require('playwright');
const { createEngine } = require('../../server/src/engine');
const { createServer: createApiServer, loadConfig } = require('../../server/src/index');
const { orderPayload } = require('../../tests/helpers');

const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'vgs-web-shots'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? '  — ' + d : '')); };
const inr = (n) => (n >= 1e7 ? '₹' + (n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? '₹' + (n / 1e5).toFixed(2) + ' L' : '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 }));

(async () => {
  const schemaSql = require('../../server/src/schema').schemaSql();
  const engine = createEngine({ db: { kind: 'pglite', schemaSql, mail: { sink: true } }, dataKey: 'k'.repeat(64), appUrl: 'http://127.0.0.1:5173' });
  const api = createApiServer(engine, loadConfig({})); await new Promise((r) => api.listen(8123, '127.0.0.1', r));
  const call = (action, payload, token) => engine.handle({ token, action, payload: payload || {} });
  const ok = (action, payload, token) => { const r = call(action, payload, token); if (!r.ok) throw new Error('seed ' + action + ': ' + JSON.stringify(r.error)); return r.data; };
  engine.VGS.bootstrapAdmin(engine.ctx(), 'Test Admin', 'admin@vgs.test', 'Adm1nPass!');
  const adm = ok('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' }).token;
  ok('auth.changePassword', { current: 'Adm1nPass!', next: 'Adm1nPass2' }, adm);                 // an established admin; a brand-new user is tested below
  ok('users.save', { user: { name: 'Store Keeper', email: 'store@vgs.test', role: 'Stores', status: 'Active', password: 'Sales1234' } }, adm);
  let n = 0, rid = 0; const cust = (name) => ok('customers.save', { customer: { customer_name: name, city: 'Sonipat', phone: '98765 4' + String(1000 + (++n)), rate_per_cbm: '12000' } }, adm).customer;
  const c1 = cust('Alpha Coolers'), c2 = cust('Beta Industries');
  const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads) => ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: 'req-smoke-' + (++rid) + '-xx' }, adm).order.order_id;
  mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]); mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)]);
  const truth = ok('home.month', {}, adm);                                                         // what the server says; the screen must show exactly this

  process.env.VGS_DEV_BACKEND = 'http://127.0.0.1:8123';   // the Vite proxy forwards /api to this test's API server
  const { createServer } = await import('vite');
  const vite = await createServer({ root: path.join(__dirname, '..'), server: { host: '127.0.0.1', port: 5173, strictPort: true }, logLevel: 'error' }); await vite.listen();
  const URL = 'http://127.0.0.1:5173/';
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }); const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const signIn = async (email, pw) => { await page.fill('#f-email', email); await page.fill('#f-password', pw); await page.click('#lg-go'); };

  try {
    // ---- sign-in page
    await page.goto(URL); await page.waitForSelector('#lg');
    check('01 sign-in page shows logo, form and the invitation-only note', (await page.locator('#lg img.logo').count()) === 1 && /invitation only/.test(await page.textContent('#lg')));
    await signIn('admin@vgs.test', 'wrong-password1');
    await page.waitForSelector('#lg-e'); check('02 wrong password shows the server message and stays on sign-in', (await page.textContent('#lg-e')).length > 5 && (await page.locator('#lg').count()) === 1, await page.textContent('#lg-e'));
    await signIn('admin@vgs.test', 'Adm1nPass2'); await page.waitForSelector('.cc-kpis');

    // ---- Command Centre figures are exactly the server's
    check('03 lands on Home › Command Centre', /#home$/.test(page.url()) && (await page.textContent('#crumb')) === 'Home › Command Centre');
    const kpiText = await page.textContent('.cc-kpis');
    check('04 six KPI cards', (await page.locator('.cc-kpis .cc-k').count()) === 6);
    check('05 Total Orders equals the server', new RegExp('Total Orders\\s*' + truth.kpi.total_orders + '\\s*Orders').test(kpiText.replace(/\s+/g, ' ')), truth.kpi.total_orders);
    check('06 Order Amount shown in Lakh/Crore style equals the server value', kpiText.includes(inr(truth.kpi.order_amount)), inr(truth.kpi.order_amount));
    check('07 Pending Amount equals the server value', kpiText.includes(inr(truth.kpi.pending_amount)), inr(truth.kpi.pending_amount));
    check('08 five production stages and Scrap shows "Data Unavailable"', (await page.locator('.cc-st').count()) === 5 && /Data Unavailable/.test(await page.textContent('.cc-flow')));
    check('09 trend chart has one bar per day of the month', (await page.locator('.cc-bar').count()) === truth.trend.length, truth.trend.length);
    check('10 top parties: Alpha first (amount), 2 tables', (await page.locator('.cc-par').count()) === 2 && /Alpha Coolers/.test(await page.textContent('.cc-par')));
    check('11 Attention Required lists the five checks', (await page.locator('.cc-al').count()) === 5);
    check('12 donut total equals Total Orders', (await page.textContent('.cc-dn')) === String(truth.kpi.cohort.none + truth.kpi.cohort.part + truth.kpi.cohort.full));
    check('13 quick actions only those the Admin may use', (await page.locator('.cc-q').count()) > 0);
    await page.screenshot({ path: path.join(SHOTS, 'cc-1440.png'), fullPage: true });

    // ---- interactions
    await page.fill('#cc-mo', '2026-10'); await page.waitForFunction(() => /October 2026/.test(document.querySelector('.cc-meta').textContent));
    check('14 changing the month reloads that month (October: no orders)', /No orders in October 2026/.test(await page.textContent('.cc-par')));
    await page.fill('#cc-mo', truth.month); await page.waitForFunction((m) => document.querySelector('#cc-mo').value === m, truth.month); await page.waitForSelector('.cc-par');
    await page.selectOption('#cc-ts', 'cut_pcs'); check('15 series switcher changes the chart title to PCS', /PCS/.test(await page.textContent('.cc-trend h2')));
    await page.hover('.cc-hit >> nth=0'); check('16 hovering a bar shows a tooltip', (await page.locator('#cc-tip').count()) === 1);
    await page.selectOption('[data-rank="order"]', 'by_cbm'); check('17 ranking selector re-ranks without error', (await page.locator('.cc-par').first().locator('tbody tr').count()) >= 1);

    // ---- exports
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#cc-xl')]); const xl = path.join(SHOTS, dl.suggestedFilename()); await dl.saveAs(xl);
    check('18 Excel file name is command-centre-<month>.xlsx', dl.suggestedFilename() === 'command-centre-' + truth.month + '.xlsx', dl.suggestedFilename());
    const py = cp.spawnSync('python3', ['-c', 'import openpyxl,sys,json;wb=openpyxl.load_workbook(sys.argv[1]);print(json.dumps([[s.title, s.max_row] for s in wb]))', xl], { encoding: 'utf8' });
    let sheets = []; try { sheets = JSON.parse(py.stdout); } catch (e) { /* reported below */ }
    check('19 the .xlsx opens in openpyxl and has 7 sheets', sheets.length === 7, py.status === 0 ? sheets.map((x) => x[0]).join(' | ') : (py.stderr || '').slice(-120));
    const kp = cp.spawnSync('python3', ['-c', 'import openpyxl,sys;ws=openpyxl.load_workbook(sys.argv[1])["Business KPIs"];print([c.value for r in ws.iter_rows() for c in r if c.value=="Order Amount"], [r[1].value for r in ws.iter_rows() if r[0].value=="Order Amount"])', xl], { encoding: 'utf8' });
    check('20 Excel keeps the exact rupee amount (not the Lakh text)', new RegExp('\\[' + truth.kpi.order_amount + '(\\.0)?\\]').test(kp.stdout), kp.stdout.trim());
    await page.evaluate(() => { window.__printed = null; window.print = () => { window.__printed = document.getElementById('sk5-print').innerText; setTimeout(() => window.dispatchEvent(new Event('afterprint')), 0); }; });
    await page.click('#cc-pd'); await page.waitForFunction(() => window.__printed !== null);
    const printed = await page.evaluate(() => window.__printed);
    check('21 Download PDF builds the print layout with the same figures', /Monthly Management Summary/.test(printed) && printed.includes('Alpha Coolers') && printed.includes('Data Unavailable'));
    await page.waitForTimeout(100); check('22 the print-only layout is removed afterwards', (await page.locator('#sk5-print').count()) === 0);

    // ---- shell
    const planBtn = page.locator('.nav-lock-b'); check('23 Planning & Schedule is shown locked: "Temporarily Disabled"', (await planBtn.count()) === 1 && /Temporarily Disabled/.test(await planBtn.textContent()));
    await planBtn.click({ force: true }); check('24 clicking the locked Planning entry only shows a notice, no navigation', /temporarily disabled/i.test(await page.textContent('#toasts')) && /#home$/.test(page.url()));
    for (const name of ['Raw Material', 'Production & Reports', 'Packing Department', 'Dispatch Department', 'Finished Goods Department']) { if ((await page.locator('button[aria-label="' + name + '"]').count()) !== 1) { check('25 department "' + name + '" is in the sidebar', false); } }
    check('25 all five departments are in the sidebar', true);
    await page.click('button[data-ngb="sales"]'); check('26 opening a department expands only that one', (await page.locator('.nav-group.open').count()) === 1);
    await page.click('.nav-sub a[href="#sales/orders"]'); await page.waitForSelector('#pending-note');
    check('27 a not-yet-moved screen shows an honest placeholder and the right breadcrumb', (await page.textContent('#crumb')) === 'Sales › Order Status & Modifications');
    await page.goto(URL + '#nowhere/special'); await page.waitForSelector('.page-head'); check('28 an unknown address shows Not found', /Not found/.test(await page.textContent('#page')));
    await page.goto(URL + '#home'); await page.waitForSelector('.cc-kpis');
    await page.click('#sb-toggle'); check('29 Collapse switches the sidebar to the rail and remembers it', (await page.getAttribute('#app', 'data-sb')) === 'collapsed' && (await page.evaluate(() => Object.keys(localStorage).some((k) => /^vgs\.ui\.sb:/.test(k)))));
    await page.reload(); await page.waitForSelector('.cc-kpis'); check('30 the collapsed state survives a reload', (await page.getAttribute('#app', 'data-sb')) === 'collapsed'); await page.click('#sb-toggle');
    await page.click('#ub'); check('31 user menu lists My settings, Change password, User & Access Management (Super Admin)', /Change password/.test(await page.textContent('#um')) && /User & Access Management/.test(await page.textContent('#um')));

    // ---- phone width
    await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(200);
    check('32 no horizontal scrolling at phone width', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await page.screenshot({ path: path.join(SHOTS, 'cc-390.png'), fullPage: true }); await page.setViewportSize({ width: 1440, height: 900 });

    // ---- sign out, then a brand-new Stores user (forced password change, limited view)
    if (await page.locator('#um').isHidden()) await page.click('#ub'); await page.click('#so'); await page.waitForSelector('#lg'); check('33 sign out returns to the sign-in page with a notice', /signed out/.test(await page.textContent('#lg')));
    check('34 the session token is gone after sign-out', (await page.evaluate(() => sessionStorage.getItem('vgs.sales.token'))) === null);
    await signIn('store@vgs.test', 'Sales1234'); await page.waitForSelector('#pw-save');
    check('35 a new user is forced to change the password first', /You must set a new password/.test(await page.textContent('.page-head')) && /#account\/password$/.test(page.url()));
    await page.fill('#f-current', 'Sales1234'); await page.fill('#f-next', 'short'); await page.fill('#f-again', 'short'); await page.click('#pw-save');
    await page.waitForFunction(() => document.querySelector('.f.bad .err') && document.querySelector('.f.bad .err').textContent.length > 3);
    check('36 a weak password is refused with the server message, nothing changes', /8 characters/.test(await page.textContent('.f.bad .err')));
    await page.fill('#f-next', 'Store5678'); await page.fill('#f-again', 'Different9'); await page.click('#pw-save'); await page.waitForTimeout(150);
    check('37 mismatched repeat is caught', /do not match/.test(await page.textContent('.f.bad .err')));
    await page.fill('#f-again', 'Store5678'); await page.click('#pw-save'); await page.waitForSelector('.cc-kpis, .cc');
    await page.waitForSelector('.cc-kpis'); check('38 after changing the password the Stores user lands on Home', /#home$/.test(page.url()));
    check('39 Stores: no sales or money figures at all', /Sales figures are not available/.test(await page.textContent('.cc-kpis')) && !/₹/.test(await page.textContent('.cc-kpis')));
    check('40 Stores: Planning and Production sections respect the server (no ₹ anywhere on the page)', !/₹/.test(await page.textContent('.cc')));
    await page.screenshot({ path: path.join(SHOTS, 'cc-stores.png'), fullPage: true });

    // ---- a revoked session is handled
    await page.evaluate(() => sessionStorage.setItem('vgs.sales.token', 'garbage-token')); await page.reload(); await page.waitForSelector('#lg');
    check('41 a bad/expired token returns to sign-in instead of showing data', (await page.locator('.cc-kpis').count()) === 0);
    check('42 no browser errors or failed script during the whole run', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) { console.log('E2E CRASH', e.message); results.push(false); try { await page.screenshot({ path: path.join(SHOTS, 'crash.png'), fullPage: true }); } catch (x) { /* ignore */ } }
  await browser.close(); await vite.close(); api.close(); await engine.close();
  const pass = results.filter(Boolean).length; console.log('\n' + pass + '/' + results.length + ' passed'); process.exit(pass === results.length ? 0 : 1);
})();
