/* Browser walk-through of the global shell (UI-001, NAV-001, sidebar states, Refresh, Settings, notifications) against the real backend files on the in-memory Google mock.
   node tests/shell-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-shell'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };

(async () => {
  const s = await start(8131), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const sales = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'); clear('sam@vgs.test');
  const cust = t.mkCust({ customer_name: 'Shell Test Party' });
  /* a big order (amount above one lakh, so Indian and international grouping differ) handed over and then revised: a pending revision for the bell */
  const big = orderPayload(cust.customer_id); big.models[0].pads[0].quantity = 1000;
  const o = t.ok('orders.create', { order: big, request_id: t.rid() }, t.adminTok).order;
  t.ok('orders.sendToProduction', { order_id: o.order_id, expected_version: 1 }, t.adminTok);
  const rev = JSON.parse(JSON.stringify(big)); rev.models[1].pads[0].quantity = 55;
  t.ok('orders.update', { order_id: o.order_id, expected_version: 2, order: rev, reason: 'Qty change after handover' }, t.adminTok);

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1360, h = 900) => {
    const c = await browser.newContext({ viewport: { width: w, height: h } });
    await c.addInitScript((tk) => { try { if (!sessionStorage.getItem('vgs.sales.token')) sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET|net::ERR|Failed to load resource/.test(m.text())) errs.push(m.text()); });
    return pg;
  };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const toastText = async (pg) => (await pg.locator('.toast').last().textContent({ timeout: 5000 }).catch(() => '')) || '';
  const luminance = (rgb) => { const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(rgb); return m ? (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) : 0; };

  const p = await open(t.adminTok);
  await p.goto(s.url + '/exec'); await p.waitForSelector('#cu-body');

  // ---------- navigation and look ----------
  const groups = (await p.locator('.nav-group > button').allTextContents()).map((x) => x.trim());
  check('S1 Sidebar order: Sales, Planning & Schedule, Raw Material, Production & Reports, Packing, Dispatch, Finished Goods', JSON.stringify(groups) === JSON.stringify(['Sales', 'Planning & Schedule', 'Raw Material', 'Production & Reports', 'Packing Department', 'Dispatch Department', 'Finished Goods Department']), groups.join(' | '));
  const rm = (await p.locator('#ng-rm .nav-sub a').allTextContents()).map((x) => x.trim());
  check('S1b Raw Material submenu in the approved order', JSON.stringify(rm) === JSON.stringify(['RM Dashboard', 'RM & Supplier Master', 'Material Inward', 'Material Issue', 'Material Stock', 'Material Reconciliation']), rm.join(' | '));
  const sbBg = await p.evaluate(() => getComputedStyle(document.querySelector('#sb')).backgroundColor), pageBg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('S2 Sidebar and page are light (no dark navy panel)', luminance(sbBg) > 225 && luminance(pageBg) > 225, sbBg + ' / ' + pageBg);
  const acc = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  check('S2b Accent is turquoise, not saturated blue', /^#0a8[0-9a-f]{3}$/i.test(acc), acc);
  check('S3 VGSIPL logo image is in the sidebar', (await p.locator('#sb img.logo').count()) === 1 && (await p.evaluate(() => document.querySelector('#sb img.logo').naturalWidth)) > 50);
  check('S4 Expanded by default with Refresh, Settings and Collapse in the utility area', (await p.locator('#app').getAttribute('data-sb')) === 'expanded' && (await p.locator('.side-util .su:visible').count()) === 3 && /Refresh/.test(await p.textContent('#sb-refresh')) && /Settings/.test(await p.textContent('#sb-settings')));
  const wExp = await p.evaluate(() => document.querySelector('#sb').getBoundingClientRect().width);
  await shot(p, 'expanded');

  // ---------- collapse ----------
  await p.fill('#cu-q', 'Shell'); const hashBefore = await p.evaluate(() => location.hash);
  await p.click('#sb-toggle'); await p.waitForTimeout(350);
  const wCol = await p.evaluate(() => document.querySelector('#sb').getBoundingClientRect().width);
  check('S5 Collapse gives a slim icon-only rail', (await p.locator('#app').getAttribute('data-sb')) === 'collapsed' && wCol <= 72 && wExp > 200, wExp + ' -> ' + wCol);
  check('S5b Labels are hidden but every department keeps an accessible name', (await p.locator('.nav-group > button .t:visible').count()) === 0 && (await p.locator('.nav-group > button[aria-label]').count()) === 7 && (await p.locator('.nav-group > button:visible').count()) === 7);
  check('S5c Collapsing keeps the screen, the typed filter and the address', (await p.inputValue('#cu-q')) === 'Shell' && (await p.evaluate(() => location.hash)) === hashBefore);
  await p.hover('#ng-plan > button'); await p.waitForSelector('#flyout');
  const fly = (await p.locator('#flyout a').allTextContents()).map((x) => x.trim());
  check('S6 Hovering a department opens a flyout with its pages', JSON.stringify(fly) === JSON.stringify(['Order Planning', 'Weekly Production Schedule']) && /Planning & Schedule/.test(await p.textContent('#flyout h4')), fly.join(' | '));
  await shot(p, 'collapsed-flyout');
  await p.click('#flyout a >> text=Weekly Production Schedule'); await p.waitForSelector('#wk-grid, #wk-kpi, .page-head'); await p.waitForSelector('#ng-plan.has-on', { timeout: 5000 }).catch(() => {});
  check('S6b Choosing a page from the flyout opens it and closes the flyout', /#plan\/week/.test(await p.evaluate(() => location.hash)) && (await p.locator('#flyout').count()) === 0);
  check('S7 The department of the open page is marked in the rail', (await p.locator('#ng-plan.has-on').count()) === 1 && (await p.locator('#ng-rm.has-on').count()) === 0);
  await p.hover('#sb-refresh'); await p.waitForTimeout(150);
  const tip = await p.evaluate(() => getComputedStyle(document.querySelector('#sb-refresh'), '::after').content);
  check('S7b Rail buttons show a tooltip', /Refresh data/.test(tip), tip);
  await p.focus('#ng-rm > button'); await p.waitForSelector('#flyout'); await p.keyboard.press('Escape');
  check('S7c Keyboard: focus opens the flyout, Escape closes it', (await p.locator('#flyout').count()) === 0);
  await p.reload(); await p.waitForSelector('.page-head');
  check('S8 The collapsed state is remembered after a reload', (await p.locator('#app').getAttribute('data-sb')) === 'collapsed');
  await p.click('#sb-toggle'); await p.waitForTimeout(300);
  check('S8b Expand again restores labels', (await p.locator('#app').getAttribute('data-sb')) === 'expanded' && (await p.locator('.nav-group > button .t:visible').count()) === 7);

  // ---------- Refresh ----------
  await p.goto(s.url + '/exec#sales/customers'); await p.waitForSelector('#cu-body table, #cu-body .empty');
  await p.evaluate(() => { window.__marker = 'same-page'; });
  const late = t.mkCust({ customer_name: 'Added After Load Ltd' });
  check('S9 A record added elsewhere is not on screen yet', !/Added After Load/.test(await p.textContent('#cu-body')));
  const calls = []; p.on('request', (r) => { if (r.url().endsWith('/api') && r.method() === 'POST') { try { calls.push(JSON.parse(r.postData()).action); } catch (e) { /* ignore */ } } });
  await p.dblclick('#sb-refresh'); await p.waitForFunction(() => /Added After Load/.test(document.querySelector('#cu-body').textContent), null, { timeout: 8000 });
  await p.waitForTimeout(400);
  check('S9b Refresh brings the new record in without reloading the application', (await p.evaluate(() => window.__marker)) === 'same-page' && /Screen refreshed/.test(await toastText(p)));
  check('S9c A double click sends only one refresh (no duplicate requests)', calls.filter((a) => a === 'meta.get').length === 1, calls.join(','));
  check('S9d The button shows the time of the last refresh and is usable again', /\d\d:\d\d/.test(await p.textContent('#rf-note')) && !(await p.isDisabled('#sb-refresh')));
  // loading indicator
  await p.route('**/api', async (r) => { if (/"meta\.get"/.test(r.request().postData() || '')) await new Promise((res) => setTimeout(res, 500)); r.continue(); });
  await p.click('#sb-refresh'); await p.waitForTimeout(150);
  check('S9e A loading indicator shows while refreshing', (await p.getAttribute('#sb-refresh', 'aria-busy')) === 'true' && /Refreshing/.test(await p.textContent('#rf-note')));
  await p.waitForFunction(() => !document.querySelector('#sb-refresh').disabled); await p.unroute('**/api');

  // unsaved form kept
  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('[data-f="customer_po"]');
  await p.fill('[data-f="customer_po"]', 'PO-KEEP-ME-1'); await p.click('#sb-refresh'); await p.waitForFunction(() => !document.querySelector('#sb-refresh').disabled); await p.waitForTimeout(300);
  check('S10 Refresh on a form does not wipe what was typed', (await p.inputValue('[data-f="customer_po"]')) === 'PO-KEEP-ME-1' && /safe/.test(await toastText(p)));
  // leaving the dirty order form now asks first (SAL-016): choose Discard
  await p.goto(s.url + '/exec#sales/customers'); await p.waitForSelector('#lv-disc'); check('S10b Leaving a form with typed data asks first', true); await p.click('#lv-disc'); await p.waitForSelector('#cu-body table');
  // dirty edit on a non-order form: Material Inward

  // failure 1: server unreachable
  await p.route('**/api', (r) => r.abort());
  await p.click('#sb-refresh'); await p.waitForFunction(() => /Failed/.test(document.querySelector('#rf-note').textContent), null, { timeout: 8000 });
  check('S11 Server unreachable: clear error, last data stays on screen', /Could not refresh/.test(await toastText(p)) && /Added After Load/.test(await p.textContent('#cu-body')) && (await p.evaluate(() => window.__marker)) === 'same-page');
  await p.unroute('**/api');
  // failure 2: the check works, then the list itself fails
  await p.route('**/api', (r) => { if (/"customers\.list"/.test(r.request().postData() || '')) r.abort(); else r.continue(); });
  await p.click('#sb-refresh'); await p.waitForFunction(() => /Failed/.test(document.querySelector('#rf-note').textContent), null, { timeout: 12000 });
  const keptRows = await p.locator('#cu-body table tbody tr').count();
  check('S11b The list failing mid-refresh puts the previous table back', keptRows >= 2 && /Added After Load/.test(await p.textContent('#cu-body')) && /Showing the data from before/.test(await toastText(p)), 'rows ' + keptRows);
  await p.unroute('**/api');
  await p.click('#sb-refresh'); await p.waitForFunction(() => /\d\d:\d\d/.test(document.querySelector('#rf-note').textContent), null, { timeout: 8000 });
  check('S11c Refresh works again once the server is back', !/Failed/.test(await p.textContent('#rf-note')));

  // ---------- notifications ----------
  await p.waitForFunction(() => { const b = document.querySelector('#nt-n'); return b && !b.hidden; }, null, { timeout: 8000 });
  check('S12 Bell shows a count for the order revised after handover', parseInt(await p.textContent('#nt-n'), 10) >= 1);
  await p.click('#nt-b'); await p.waitForSelector('#nt-m:not([hidden])');
  const nt = await p.textContent('#nt-m');
  check('S12b Bell lists what needs attention with a link', /revised after handover/.test(nt) && (await p.locator('#nt-m a[href="#sales/orders"]').count()) === 1, nt.slice(0, 120));
  await shot(p, 'bell');

  // ---------- Settings ----------
  await p.keyboard.press('Escape'); await p.click('body', { position: { x: 600, y: 700 } });
  await p.click('#sb-settings'); await p.waitForSelector('.set-home');
  const secs = (await p.locator('.set-card b').allTextContents()).map((x) => x.trim());
  check('S13 Settings landing has the nine personal cards (now including Appearance & Theme) plus the administrator ones', JSON.stringify(secs) === JSON.stringify(['User Profile', 'My Access', 'Display Preferences', 'Appearance & Theme', 'Date & Number Format', 'Sidebar Preferences', 'Notifications', 'Account & Session', 'Modules', 'User & Access Management', 'Masters & Dropdowns', 'Master Data', 'Backend Connection']), secs.join(' | '));
  check('S13b The gear is marked while Settings is open', (await p.locator('#sb-settings.on').count()) === 1);
  // profile
  await p.click('.set-card[data-sec="profile"]'); await p.waitForSelector('#pf-name');
  await p.fill('#pf-name', 'Test Admin Renamed'); await p.click('#pf-save'); await p.waitForTimeout(500);
  check('S14 Profile: name saved on the server and in the top bar', /Test Admin Renamed/.test(await p.textContent('#ub')) && t.ok('meta.get', {}, t.adminTok).user.name === 'Test Admin Renamed');
  await p.fill('#pf-name', 'A'); await p.click('#pf-save'); await p.waitForTimeout(400);
  check('S14b Profile: a one-letter name is refused with a message', /at least 2/.test(await p.textContent('#pf-err')));
  await p.fill('#pf-name', 'Test Admin'); await p.click('#pf-save'); await p.waitForTimeout(400);
  const aud = t.ok('audit.list', { limit: 30 }, t.adminTok).rows;
  check('S14c The name change is in the audit trail', aud.some((r) => r.action === 'PROFILE_CHANGE'));
  // my access (the old role matrix was replaced by individual access)
  await p.evaluate(() => { location.hash = '#settings/access'; }); await p.waitForSelector('#set-body .panel');
  check('S15 My Access: the Super Admin sees full access and the link to User & Access Management', /full access/i.test(await p.textContent('#set-body')) && (await p.locator('#set-body a[href="#admin/access"]').count()) === 1);
  // display
  await p.evaluate(() => { location.hash = '#settings/display'; }); await p.check('input[name=theme][value=dark]');
  check('S17 Dark theme applies at once and the sidebar follows', (await p.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark' && luminance(await p.evaluate(() => getComputedStyle(document.querySelector('#sb')).backgroundColor)) < 80);
  await shot(p, 'settings-dark');
  await p.reload(); await p.waitForSelector('#set-body');
  check('S17b Theme is remembered after a reload', (await p.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark');
  await p.check('input[name=theme][value=light]'); await p.check('input[name=density][value=compact]');
  check('S17c Compact rows apply', await p.evaluate(() => document.body.classList.contains('dense')));
  await p.check('input[name=density][value=comfortable]');
  // formats
  await p.evaluate(() => { location.hash = '#settings/formats'; }); await p.waitForSelector('input[name=dateFmt]');
  await p.check('input[name=dateFmt][value=iso]'); await p.check('input[name=numFmt][value=intl]');
  await p.goto(s.url + '/exec#sales/orders'); await p.waitForSelector('#or-body table');
  const row = await p.locator('#or-body tbody tr').first().textContent();
  check('S18 International numbers and ISO dates are used on the order register', /2026-11-03/.test(row) && /277,470\.00/.test(row) && !/2,77,470/.test(row), row.replace(/\s+/g, ' ').slice(0, 200));
  await p.goto(s.url + '/exec#settings/formats'); await p.waitForSelector('input[name=dateFmt]');
  await p.check('input[name=dateFmt][value=dmy-mon]'); await p.check('input[name=numFmt][value=indian]');
  await p.goto(s.url + '/exec#sales/orders'); await p.waitForSelector('#or-body table');
  const row2 = await p.locator('#or-body tbody tr').first().textContent();
  check('S18b Back to Indian grouping and "03 Nov 2026"', /03 Nov 2026/.test(row2) && /2,77,470\.00/.test(row2), row2.replace(/\s+/g, ' ').slice(0, 200));
  // sidebar preferences
  await p.goto(s.url + '/exec#settings/sidebar'); await p.waitForSelector('input[name=sidebar]');
  await p.uncheck('#sb-rem'); await p.check('input[name=sidebar][value=collapsed]');
  await p.reload(); await p.waitForSelector('#set-body');
  check('S19 Sidebar preference: opens collapsed when "remember" is off and collapsed is the default', (await p.locator('#app').getAttribute('data-sb')) === 'collapsed');
  await p.check('input[name=sidebar][value=expanded]'); await p.check('#sb-rem'); await p.reload(); await p.waitForSelector('#set-body');
  check('S19b Back to expanded', (await p.locator('#app').getAttribute('data-sb')) === 'expanded');
  const closed = !(await p.locator('#ng-rm.open').count());   // departments are collapsed unless the page you are on belongs to one
  await p.goto(s.url + '/exec#rm/stock'); await p.waitForSelector('.page-head'); await p.waitForTimeout(300);
  check('S19c The department of the page you open is expanded for you', closed && (await p.locator('#ng-rm.open').count()) === 1 && (await p.locator('#ng-rm a.on').count()) === 1);
  // notifications prefs
  await p.goto(s.url + '/exec#settings/notifications'); await p.waitForSelector('[data-n]');
  await p.uncheck('[data-n="revisions"]'); await p.waitForTimeout(700);
  check('S20 Switching the revision alert off removes it from the bell', (await p.locator('#nt-n[hidden]').count()) === 1 || !/revised after handover/.test(await p.textContent('#nt-m')));
  await p.check('[data-n="revisions"]'); await p.waitForTimeout(500);
  // connection
  await p.goto(s.url + '/exec#settings/connection'); await p.waitForSelector('.set-kv');
  const cn = await p.textContent('#set-body');
  check('S21 Backend Connection: reports the real server answer, intact audit chain, and no secrets', /Deployed/.test(cn) && /Intact/.test(cn) && /Round trip/.test(cn) && !/password_hash|ATTACHMENT_FOLDER|spreadsheets\/d\//.test(cn));
  // account
  await p.goto(s.url + '/exec#settings/account'); await p.waitForSelector('#ac-out');
  check('S22 Account & Session: shows the role, change password and sign out', /Admin/.test(await p.textContent('#set-body')) && (await p.locator('a[href="#account/password"]').count()) >= 1);
  await shot(p, 'settings-account');

  // ---------- phone: slide-out drawer ----------
  const ph = await open(t.adminTok, 390, 800);
  await ph.goto(s.url + '/exec#sales/customers'); await ph.waitForSelector('.page-head');
  await ph.evaluate(() => { try { localStorage.setItem('vgs.ui.sb:' + 'x', 'collapsed'); } catch (e) { /* none */ } });
  const off = await ph.evaluate(() => document.querySelector('#sb').getBoundingClientRect().right);
  check('S23 On a phone the sidebar is hidden and a menu button opens it', off <= 1 && (await ph.isVisible('#mb')));
  await ph.click('#mb'); await ph.waitForTimeout(300);
  check('S23b The drawer slides out with full labels', (await ph.locator('#sb.open').count()) === 1 && (await ph.locator('.nav-group > button .t:visible').count()) === 7 && (await ph.locator('#scrim').isVisible()));
  await shot(ph, 'mobile-drawer');
  await ph.click('#scrim', { position: { x: 360, y: 400 } }); await ph.waitForTimeout(300);
  check('S23c Tapping outside closes the drawer', (await ph.locator('#sb.open').count()) === 0);
  await ph.click('#mb'); if (!(await ph.locator('#ng-rm.open').count())) await ph.click('[data-ngb="rm"]'); await ph.click('#ng-rm a >> text=Material Stock'); await ph.waitForTimeout(400);
  check('S23d Choosing a page closes the drawer and opens the page', /#rm\/stock/.test(await ph.evaluate(() => location.hash)) && (await ph.locator('#sb.open').count()) === 0);
  check('S23e No horizontal scroll on the phone', await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await ph.click('#mb'); await ph.keyboard.press('Escape'); await ph.waitForTimeout(250);
  check('S23f Escape closes the drawer', (await ph.locator('#sb.open').count()) === 0);

  // ---------- Sales user: no administrator parts, server refuses ----------
  const sp = await open(sales, 1360);
  await sp.goto(s.url + '/exec'); await sp.waitForSelector('#cu-body');
  await sp.goto(s.url + '/exec#settings/connection'); await sp.waitForSelector('#set-body #pf-name');
  check('S24 An admin-only address falls back to User Profile for a Sales user', /User profile/i.test(await sp.textContent('#set-body')));
  await sp.goto(s.url + '/exec#settings'); await sp.waitForSelector('.set-home');
  const ssecs = (await sp.locator('.set-card b').allTextContents()).map((x) => x.trim());
  check('S24a Sales user sees only the nine personal cards and no Administration section', ssecs.length === 8 && !ssecs.includes('Backend Connection') && (await sp.locator('#sh-a').count()) === 0, ssecs.join(' | '));
  check('S24b Server refuses the connection status to a Sales token', t.call('system.status', {}, sales).error.code === 'FORBIDDEN');
  await sp.click('.set-card[data-sec="access"]'); await sp.waitForSelector('#set-body .panel');
  check('S24c Sales user sees only what their own account can use', /What your account can use/.test(await sp.textContent('#set-body')));
  check('S24d Sales user has no Master Data or Connection entries and no Company settings link in the menu', (await sp.locator('[data-sec="master"], [data-sec="connection"]').count()) === 0);
  const sgroups = (await sp.locator('.nav-group > button').allTextContents()).map((x) => x.trim());
  check('S24e Sales role keeps only the departments it may open', sgroups[0] === 'Sales' && !sgroups.includes('Raw Material'), sgroups.join(' | '));

  // sign out through Settings clears the screen
  await p.click('#sb-settings'); await p.waitForSelector('.set-home'); await p.goto(s.url + '/exec#settings/account'); await p.waitForSelector('#ac-out'); await p.click('#ac-out');
  await p.waitForSelector('#lg');
  check('S25 Sign out from Settings returns to the sign-in page (with the logo)', (await p.locator('.login img.logo').count()) === 1);

  check('S26 No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' || '));
  await browser.close(); s.server.close();
  const failed = results.filter((x) => !x).length;
  console.log('\n' + results.length + ' checks, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
