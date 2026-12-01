/* Settings redesign: landing grid, no secondary sidebar, all 11 pages, saved preferences, role limits.
   node tests/settings-e2e.js [shots]. Throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || '/tmp/claude-0/settings-e2e'; fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8172), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test'); const salesTok = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'); clear('sam@vgs.test');
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440, h = 900) => {
    const c = await browser.newContext({ viewport: { width: w, height: h } });
    await c.addInitScript((tk) => { try { if (!sessionStorage.getItem('vgs.sales.token')) sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg;
  };
  const go = async (p, hash, sel) => { await p.goto(s.url + '/exec#' + hash); if (sel) await p.waitForSelector(sel, { timeout: 15000 }); await p.waitForTimeout(200); };
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  const cols = (p, sel) => p.evaluate((q) => getComputedStyle(document.querySelector(q)).gridTemplateColumns.split(' ').length, sel);
  const SECS = [['profile', 'User Profile', '#pf-name'], ['access', 'My Access', '#set-body .panel'], ['display', 'Display Preferences', 'input[name=theme]'], ['appearance', 'Appearance & Theme', '#ap-prev'], ['formats', 'Date & Number Format', 'input[name=dateFmt]'], ['sidebar', 'Sidebar Preferences', 'input[name=sidebar]'], ['notifications', 'Notifications', '#set-body .panel'], ['account', 'Account & Session', '#ac-out'], ['master', 'Master Data', '#set-body .panel'], ['connection', 'Backend Connection', '.set-kv']];

  const p = await open(t.adminTok);
  await go(p, 'settings', '.set-home');
  check('1 Landing: title, subtitle and both section headings', (await p.locator('h1').first().textContent()).trim() === 'Settings' && /Manage your account, access, preferences and system configuration\./.test(await p.textContent('body')) && (await p.locator('.set-h').allTextContents()).join('|') === 'User Settings|Administration');
  check('2 Thirteen cards: eight User Settings, five Administration (incl. Masters & Dropdowns, Modules and User & Access Management), each with icon, heading, description and arrow', (await p.locator('.set-grid.g3 .set-card').count()) === 8 && (await p.locator('.set-grid.g2 .set-card').count()) === 5 && (await p.locator('.set-card').evaluateAll((els) => els.every((e) => e.querySelector('.set-ic svg') && e.querySelector('b').textContent.trim() && e.querySelector('.set-tx span').textContent.trim() && e.querySelector('.set-go svg')))));
  check('3 No secondary Settings sidebar anywhere on the landing page', (await p.locator('.set-nav, .set-wrap').count()) === 0);
  check('4 Main sidebar still has Refresh, Settings (marked) and Collapse', (await p.locator('#sb-refresh').count()) === 1 && (await p.locator('#sb-settings.on').count()) === 1 && (await p.locator('#sb-toggle').count()) === 1);
  check('5 Desktop grid is 3 columns / 2 columns', (await cols(p, '.set-grid.g3')) === 3 && (await cols(p, '.set-grid.g2')) === 2);
  await p.screenshot({ path: SHOTS + '/landing.png' });
  // sidebar button and user-menu link open the landing
  await go(p, 'sales/dashboard', '.sd-kpis'); await p.click('#sb-settings'); await p.waitForSelector('.set-home');
  check('6 Sidebar Settings button opens the landing grid', /#settings$/.test(await p.evaluate(() => location.hash)));

  for (const [sec, label, sel] of SECS) {
    await go(p, 'settings', '.set-home'); await p.click('.set-card[data-sec="' + sec + '"]'); await p.waitForSelector(sel, { timeout: 15000 });
    const ok = (await p.evaluate(() => location.hash)) === '#settings/' + sec && (await p.locator('.set-crumb').textContent()).replace(/\s+/g, '') === 'Settings/' + label.replace(/\s+/g, '') && (await p.locator('h1').first().textContent()).trim() === label && (await p.locator('#set-back').count()) === 1 && (await p.locator('.set-nav, .set-wrap, .set-card').count()) === 0 && (await p.textContent('#crumb')).includes(label);
    check('7.' + sec + ' ' + label + ': breadcrumb, title, Back to Settings, no second navigation', ok);
    check('7.' + sec + 'b no horizontal overflow at 1440', !(await overflow(p)));
    await p.screenshot({ path: SHOTS + '/' + sec + '.png', fullPage: true });
    await p.click('#set-back'); await p.waitForSelector('.set-home');
  }

  // preferences still save
  await go(p, 'settings/profile', '#pf-name'); await p.fill('#pf-name', 'Test Admin Two'); await p.click('#pf-save'); await p.waitForFunction(() => /Name saved/.test((document.querySelector('#toasts') || {}).textContent || ''));
  await p.reload(); await p.waitForSelector('#pf-name');
  check('8 Profile name saves through the existing backend call and survives reload', (await p.inputValue('#pf-name')) === 'Test Admin Two');
  await go(p, 'settings/formats', 'input[name=dateFmt]'); await p.check('input[name=dateFmt][value=iso]'); await p.reload(); await p.waitForSelector('input[name=dateFmt]');
  check('9 Date format choice persists after reload', await p.locator('input[name=dateFmt][value=iso]').isChecked());
  await p.check('input[name=dateFmt][value=dmy-mon]');
  await go(p, 'settings/notifications', '[data-n]'); const n0 = await p.locator('[data-n]').first().isChecked(); await p.locator('[data-n]').first().click(); await p.reload(); await p.waitForSelector('[data-n]');
  check('10 Notification toggle persists after reload', (await p.locator('[data-n]').first().isChecked()) !== n0);
  await p.locator('[data-n]').first().click();
  await go(p, 'settings/master', '#set-body .panel');
  const links = await p.locator('#set-body a').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
  check('11 Master Data keeps links to company settings, users, and audit trail', ['#admin/settings', '#admin/users', '#admin/audit'].every((h) => links.includes(h)), links.join(','));
  await go(p, 'settings/fg-locations', '#lc-new');
  check('12 Existing Finished Goods Store Locations sub-route still opens', (await p.locator('#lc-new').count()) === 1);

  // sales user
  const q = await open(salesTok); await go(q, 'settings', '.set-home');
  check('13 Sales user: eight cards, no Administration section', (await q.locator('.set-card').count()) === 8 && (await q.locator('#sh-a').count()) === 0);
  await go(q, 'settings/connection', '#pf-name');
  check('14 Sales user opening an admin-only address lands on User Profile', (await q.locator('.set-crumb').textContent()).includes('User Profile'));
  await go(q, 'settings/access', '#set-body .panel');
  check('15 Sales user sees only what their own account can use', /What your account can use/.test(await q.textContent('#set-body')) && !/Admin,Viewer/.test(await q.textContent('#set-body')));
  check('16 Server still refuses the connection status to a Sales token', t.call('system.status', {}, salesTok).error.code === 'FORBIDDEN');

  // responsive
  for (const [w, c3, c2, name] of [[1100, 2, 2, 'tablet landscape'], [800, 2, 2, 'tablet'], [400, 1, 1, 'phone']]) {
    const r = await open(t.adminTok, w, 900); await go(r, 'settings', '.set-home');
    check('17 ' + name + ' (' + w + 'px): ' + c3 + '-column user grid, ' + c2 + '-column admin grid, no overflow', (await cols(r, '.set-grid.g3')) === c3 && (await cols(r, '.set-grid.g2')) === c2 && !(await overflow(r)));
    await r.screenshot({ path: SHOTS + '/landing-' + w + '.png', fullPage: true });
    await go(r, 'settings/access', '#set-body .panel'); check('18 ' + name + ': My Access has no page overflow', !(await overflow(r)));
    await go(r, 'settings/appearance', '#ap-prev'); check('19 ' + name + ': Appearance & Theme has no page overflow', !(await overflow(r)));
  }
  check('20 No page errors during the run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
