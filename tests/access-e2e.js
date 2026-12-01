/* User & Access Management in a real browser, against the real backend code running on the in-memory sheet mock.
   node tests/access-e2e.js [shots]. TEST data only. */
const { chromium } = require('playwright');
const fs = require('fs');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || '/tmp/claude-0/access-e2e'; fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const s = await start(8231), t = s.t;
  const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail('admin@vgs.test'); u.must_change_password = false; c.repo.users.save(u); });
  const br = await chromium.launch();
  const ctxA = await br.newContext({ viewport: { width: 1440, height: 900 } }), A = await ctxA.newPage();
  const errs = []; A.on('pageerror', (e) => errs.push(e.message));
  await A.goto(s.url + '/exec'); await A.fill('[data-f=email]', 'admin@vgs.test'); await A.fill('[data-f=password]', 'Adm1nPass!'); await A.click('#lg-go'); await A.waitForSelector('.sidebar');
  check('E1 Super Admin sees the User & Access Management entry', await A.evaluate(() => /User & Access Management/.test(document.querySelector('#um').textContent)));
  await A.goto(s.url + '/exec#admin/access'); await A.waitForSelector('.acc-t');
  check('E2 list shows Super Admin, status and columns', await A.evaluate(() => { const h = document.querySelector('.acc-t').textContent; return /Super Admin/.test(h) && /Employee/.test(h) && /Last login/.test(h) && /Assigned modules/.test(h); }));
  await A.screenshot({ path: SHOTS + '/list.png' });
  // add user
  await A.click('#ac-add'); await A.waitForSelector('.acc-tree'); const openAll = () => A.evaluate(() => document.querySelectorAll('.acc-mod').forEach((d) => { d.open = true; })); await openAll();
  await A.fill('[data-f=name]', 'Meera Sales'); await A.fill('[data-f=email]', 'meera@vgsipl.test'); await A.fill('[data-f=designation]', 'Sales Executive');
  await A.check('[data-k="sales.customers"][data-lv="v"]');
  check('E3 ticking a screen grants View only', await A.evaluate(() => !document.querySelector('[data-k="sales.customers"][data-lv="e"]').checked && document.querySelector('[data-k="sales.customers"][data-lv="e"]').disabled === false && document.querySelector('[data-k="sales.customers"][data-lv="x"]').checked === false));
  check('E4 action boxes are disabled until the screen is ticked', await A.evaluate(() => document.querySelector('[data-k="sales.orders"][data-lv="e"]').disabled === true));
  check('E5 read-only screens show no meaningless actions', await A.evaluate(() => { const t = document.querySelector('[data-tab="sales.dashboard"]'); return t.querySelectorAll('[data-lv]').length === 1 && /View only/.test(t.textContent); }));
  await A.check('[data-k="sales.customers"][data-lv="e"]');
  await A.check('[data-modall="pack"]');
  check('E6 module checkbox ticks every screen (View only)', await A.evaluate(() => { const v = [...document.querySelectorAll('[data-k^="pack."][data-lv="v"]')]; const a = [...document.querySelectorAll('[data-k^="pack."]:not([data-lv="v"])')]; return v.length === 5 && v.every((x) => x.checked) && a.every((x) => !x.checked); }));
  await A.screenshot({ path: SHOTS + '/editor.png' });
  await A.fill('[data-f=password]', 'Meera1234'); await A.uncheck('#ed-chg');   // the owner sets the password; no forced change here so the rest of the flow stays as it was
  await A.click('#ed-go'); await A.waitForSelector('.acc-t tr[data-u]:nth-child(2)');
  const mailsNow = (t.env.state.mails || []).filter((m) => m.to === 'meera@vgsipl.test');
  check('E7 member added directly: shown as Active, and no email or code was sent', mailsNow.length === 0 && await A.evaluate(() => /Meera Sales/.test(document.querySelector('.acc-t').textContent) && /Active/.test(document.querySelector('.acc-t').textContent) && !/Invited/.test(document.querySelector('.acc-t').textContent)));
  // uninvited cannot sign in
  const ctxB = await br.newContext({ viewport: { width: 1440, height: 900 } }), B = await ctxB.newPage(); B.on('pageerror', (e) => errs.push(e.message));
  await B.goto(s.url + '/exec'); await B.fill('[data-f=email]', 'stranger@x.test'); await B.fill('[data-f=password]', 'Whatever12'); await B.click('#lg-go'); await B.waitForSelector('#lg-e:not([hidden])');
  check('E8 an email that was never added cannot sign in', await B.evaluate(() => !document.querySelector('.sidebar')));
  // the member signs in directly with the email and password the owner set
  await B.goto(s.url + '/exec'); await B.waitForSelector('#lg'); await B.fill('[data-f=email]', 'meera@vgsipl.test'); await B.fill('[data-f=password]', 'Meera1234'); await B.click('#lg-go'); await B.waitForSelector('.sidebar');
  check('E9 the member signs in directly: no activation code, no activation screen', await B.evaluate(() => !document.querySelector('#ac')));
  const navs = await B.evaluate(() => [...document.querySelectorAll('.sidebar [data-nav]')].map((a) => a.dataset.nav));
  check('E10 sidebar shows only the permitted screens', JSON.stringify(navs.sort()) === JSON.stringify(['#pack/dashboard', '#pack/entry', '#pack/orders', '#pack/ready', '#pack/report', '#sales/customers'].sort()), navs.join(' '));
  check('E11 parent modules without access are hidden', await B.evaluate(() => [...document.querySelectorAll('.nav-group > button')].map((b) => b.textContent.trim()).join('|').match(/^Sales\|Packing/) && document.querySelectorAll('.nav-group').length === 2 && !document.querySelector('.nav-home')));
  await B.screenshot({ path: SHOTS + '/limited-sidebar.png' });
  await B.goto(s.url + '/exec#sales/orders'); await sleep(500);
  check('E12 a direct link to a forbidden screen is blocked', await B.evaluate(() => /do not have access/.test(document.querySelector('#page').textContent)));
  await B.goto(s.url + '/exec#home'); await sleep(500);
  check('E13 Home is blocked when not granted', await B.evaluate(() => /do not have access/.test(document.querySelector('#page').textContent)));
  const direct = await B.evaluate(async () => { try { await api('orders.list', {}); return 'allowed'; } catch (e) { return e.code; } });
  check('E14 the API refuses the same screen even when called directly', direct === 'FORBIDDEN', direct);
  const noUsers = await B.evaluate(async () => { try { await api('access.users.list', {}); return 'allowed'; } catch (e) { return e.code; } });
  check('E15 an employee cannot read or change access', noUsers === 'FORBIDDEN', noUsers);
  check('E16 Settings menu has no admin entries for an employee', await B.evaluate(() => !/User & Access Management|Audit trail|Company settings/.test(document.querySelector('#um').textContent)));
  await B.goto(s.url + '/exec#sales/customers'); await sleep(600);
  const dl = await B.evaluate(() => { let hit = ''; const orig = window.toast; window.toast = (m) => { hit = m; }; const a = document.createElement('a'); a.href = 'blob:x'; a.setAttribute('download', 'x.csv'); a.click(); window.toast = orig; return hit; });
  check('E17 downloads are blocked without Export on the open screen', /not enabled/.test(dl), dl);
  // Super Admin removes Edit; confirmation first; takes effect on the live session
  await A.goto(s.url + '/exec#admin/access'); await A.waitForSelector('.acc-t');
  await A.click('tr:has-text("Meera Sales") [data-a=edit]'); await A.waitForSelector('.acc-tree'); await openAll();
  await A.uncheck('[data-k="sales.customers"][data-lv="e"]'); await A.click('#ed-go'); await A.waitForSelector('.acc-gone');
  check('E18 removing access asks for confirmation and lists what goes', await A.evaluate(() => /Customer List: Edit/.test(document.querySelector('.acc-gone').textContent)));
  await A.screenshot({ path: SHOTS + '/confirm-remove.png' });
  await A.click('#cf-go'); await sleep(800);
  const ed = await B.evaluate(async () => { try { await api('customers.save', { customer: { customer_name: 'Zed', city: 'Delhi', phone: '9876543210', rate_per_cbm: '1' } }); return 'allowed'; } catch (e) { return e.code; } });
  check('E19 a permission change applies to the open session at once', ed === 'FORBIDDEN', ed);
  // deactivate
  await A.click('tr:has-text("Meera Sales") [data-a=deact]'); await A.waitForSelector('#cf-go'); await A.click('#cf-go'); await sleep(800);
  const gone = await B.evaluate(async () => { try { await api('customers.list', {}); return 'allowed'; } catch (e) { return e.code; } });
  check('E20 deactivation ends the open session', gone === 'UNAUTHENTICATED', gone);
  await A.click('tr:has-text("Meera Sales") [data-a=act]'); await A.waitForSelector('.dialog .t');
  check('E21 View Activity shows the creation and the permission changes', await A.evaluate(() => /USER_CREATE/.test(document.querySelector('.dialog').textContent) && /PERM_REMOVE|PERM_CHANGE/.test(document.querySelector('.dialog').textContent) && /USER_DEACTIVATE/.test(document.querySelector('.dialog').textContent)));
  await A.screenshot({ path: SHOTS + '/activity.png' });
  check('E22 no browser errors', errs.length === 0, errs.join(' | '));
  await br.close(); s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + (results.length - bad) + '/' + results.length + ' passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
