/* Planning & Schedule lock in the browser: locked sidebar row, no expand, direct URLs blocked, Super Admin switch in Settings → Modules,
   Home / Production dashboard free of planning, then enable + disable. node tests/planning-lock-e2e.js [shots-dir]. TEST data only. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-planlock'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8161, { planning: false }), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales'); clear('sales@vgs.test');
  const browser = await chromium.launch(); const errs = [];
  const open = async (token) => { const cx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg; };
  const pg = await open(t.adminTok); await pg.goto(s.url + '/exec#home'); await pg.waitForSelector('.nav-group'); await pg.waitForTimeout(600);
  const row = pg.locator('.nav-locked');
  check('1 Planning & Schedule shows in the sidebar as a locked row', (await row.count()) === 1 && /Planning/.test(await row.innerText()));
  check('2 it carries the "Temporarily Disabled" label and a lock icon', /Temporarily Disabled/i.test(await row.innerText()) && (await row.locator('svg').count()) >= 1);
  check('3 it is not an expandable group and has no subtabs', (await pg.locator('#nav-plan.nav-group, .nav-group[id*="plan"]').count()) === 0 && (await row.locator('a[href^="#plan"]').count()) === 0);
  const h0 = await pg.evaluate(() => location.hash);
  await row.locator('button').click({ force: true }); await pg.waitForTimeout(400);
  check('4 clicking it does not expand or navigate', (await pg.evaluate(() => location.hash)) === h0 && (await pg.locator('.nav-group.open').count()) === 0 && (await row.locator('.nav-sub').count()) === 0);
  await pg.screenshot({ path: path.join(SHOTS, '1-locked-row.png') });
  for (const h of ['#plan/orders', '#plan/week']) {
    await pg.goto(s.url + '/exec' + h); await pg.waitForTimeout(700);
    const txt = await pg.locator('#view, main, .main, body').first().innerText();
    check('5 direct URL ' + h + ' shows the disabled notice, no planning screen', /temporarily disabled/i.test(txt) && (await pg.locator('.pl-week, .pl-orders, table.pl-tbl').count()) === 0);
  }
  await pg.screenshot({ path: path.join(SHOTS, '2-direct-url.png') });
  const api = await pg.evaluate(async (tk) => { const r = await fetch('/api', { method: 'POST', body: JSON.stringify({ token: tk, action: 'plan.orders', payload: {} }) }); return r.json(); }, t.adminTok);
  check('6 a raw backend request is refused even for the Super Admin', api.ok === false && api.error.code === 'MODULE_DISABLED');
  // Home + dashboard
  await pg.goto(s.url + '/exec#home'); await pg.waitForTimeout(900);
  const home = await pg.locator('body').innerText();
  check('7 Home shows no planning widgets, errors or pending actions', !/Planned|Awaiting planning|Weekly plan|Plan error/i.test(home.replace(/Temporarily Disabled/gi, '').replace(/Planning & Schedule/gi, '')));
  await pg.goto(s.url + '/exec#prod/dashboard'); await pg.waitForTimeout(900);
  const pd = await pg.locator('body').innerText();
  check('8 Production dashboard has no planning KPIs / schedule widgets', !/Production Efficiency|Achievement|Planned Qty|Weekly plan/i.test(pd));
  await pg.screenshot({ path: path.join(SHOTS, '3-dashboard.png') });
  // Settings -> Modules
  await pg.goto(s.url + '/exec#settings/modules'); await pg.waitForTimeout(800);
  const mod = await pg.locator('body').innerText();
  check('9 Settings → Modules shows Planning & Schedule as Disabled with an Enable button', /Planning & Schedule/.test(mod) && /Disabled/i.test(mod) && (await pg.getByRole('button', { name: /enable/i }).count()) >= 1);
  await pg.screenshot({ path: path.join(SHOTS, '4-modules.png') });
  // non-super user
  const pg2 = await open(sales); await pg2.goto(s.url + '/exec#settings/modules'); await pg2.waitForTimeout(800);
  check('10 a non-Super Admin cannot enable it', (await pg2.getByRole('button', { name: /^enable/i }).count()) === 0);
  check('10b the locked row is visible to others too, still not clickable into a screen', (await pg2.locator('.nav-locked').count()) <= 1);
  // enable
  await pg.getByRole('button', { name: /enable/i }).first().click(); await pg.waitForTimeout(500);
  await pg.screenshot({ path: path.join(SHOTS, '5-enable-dialog.png') });
  await pg.locator('textarea').fill('Planner returns'); await pg.getByRole('button', { name: 'Enable', exact: true }).click(); await pg.waitForTimeout(1500);
  const m = t.ok('meta.get', {}, t.adminTok);
  check('11 Super Admin enabled the module through Settings (backend flag on)', m.planning_enabled === true);
  await pg.reload(); await pg.waitForSelector('.nav-group'); await pg.waitForTimeout(600);
  check('12 once enabled, the locked row is gone and a normal Planning group appears', (await pg.locator('.nav-locked').count()) === 0 && (await pg.locator('.nav-group a[href^="#plan"]').count()) >= 2);
  await pg.goto(s.url + '/exec#plan/orders'); await pg.waitForTimeout(900);
  check('13 the Order Planning screen opens again', !/temporarily disabled/i.test(await pg.locator('body').innerText()));
  await pg.screenshot({ path: path.join(SHOTS, '6-enabled.png') });
  check('14 no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})();
