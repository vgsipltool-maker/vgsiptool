/* Sidebar accordion verification: collapsed on load, one department at a time, toggle, Home/Settings collapse all,
   refresh opens at most the active department, active highlight, permissions, collapsed rail, every department reachable.
   node tests/sidebar-e2e.js [screenshot-dir]. TEST data only. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-sidebar'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8160), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  t.ok('access.users.invite', { user: { name: 'Sales Only', email: 'so@vgs.test', role: 'Viewer', designation: 'Operator' }, perms: { 'sales.customers': 'v', 'sales.dashboard': 'v' } }, t.adminTok);
  const m = t.env.state.mails.filter((x) => x.to === 'so@vgs.test').pop(); const lim = t.ok('auth.activate', { email: 'so@vgs.test', code: /code: (\S+)/.exec(m.body)[1], password: 'Worker123' }).token; clear('so@vgs.test');
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m2) => { if (m2.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m2.text())) errs.push(m2.text()); }); return pg; };
  const openIds = (pg) => pg.locator('.nav-group.open').evaluateAll((l) => l.map((x) => x.id));
  const groupIds = (pg) => pg.locator('.nav-group').evaluateAll((l) => l.map((x) => x.id));
  const aria = (pg) => pg.locator('.nav-group > button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-expanded')));
  const pg = await open(t.adminTok); await pg.goto(s.url + '/exec#home'); await pg.waitForSelector('.nav-group'); await pg.waitForTimeout(500);
  const ids = await groupIds(pg);
  check('1 all departments are collapsed when the app opens on Home (' + ids.length + ' departments)', ids.length >= 7 && (await openIds(pg)).length === 0 && (await aria(pg)).every((x) => x === 'false'), ids.join(','));
  check('1b collapsed departments hide their subtabs', (await pg.locator('.nav-group .nav-sub a:visible').count()) === 0);
  await pg.screenshot({ path: path.join(SHOTS, '1-collapsed.png') });
  const btns = pg.locator('.nav-group > button');
  await btns.nth(0).click(); await pg.waitForTimeout(250);
  check('2 clicking a department heading opens only that department', JSON.stringify(await openIds(pg)) === JSON.stringify([ids[0]]));
  await pg.screenshot({ path: path.join(SHOTS, '2-sales-open.png') });
  await btns.nth(1).click(); await pg.waitForTimeout(250);
  check('3 opening another department closes the previous one', JSON.stringify(await openIds(pg)) === JSON.stringify([ids[1]]) && (await aria(pg))[0] === 'false' && (await aria(pg))[1] === 'true');
  await btns.nth(1).click(); await pg.waitForTimeout(250);
  check('4 clicking the open department collapses it', (await openIds(pg)).length === 0);
  // subtab keeps its department open and opens nothing else
  await btns.nth(0).click(); await pg.waitForTimeout(200);
  const sub = pg.locator('#' + ids[0] + ' .nav-sub a').nth(1), subHref = await sub.getAttribute('href'); await sub.click(); await pg.waitForTimeout(500);
  check('5 choosing a subtab keeps its department open and opens no other', JSON.stringify(await openIds(pg)) === JSON.stringify([ids[0]]) && (await pg.evaluate(() => location.hash)) === subHref);
  check('5b the chosen subtab and its department are highlighted', (await pg.locator('.nav-sub a.on').count()) === 1 && (await pg.locator('#' + ids[0] + ' .nav-sub a.on').count()) === 1 && (await pg.locator('.nav-group.has-on').count()) === 1);
  await pg.screenshot({ path: path.join(SHOTS, '5-subtab.png') });
  // refresh keeps the page, opens only the active department
  await pg.reload(); await pg.waitForSelector('.nav-group'); await pg.waitForTimeout(600);
  check('6 after a refresh the page is kept and only the active department is expanded', JSON.stringify(await openIds(pg)) === JSON.stringify([ids[0]]) && (await pg.evaluate(() => location.hash)) === subHref);
  // another department's subtab while Sales is open: switch
  await btns.nth(2).click(); await pg.waitForTimeout(250); check('7 opening a third department leaves exactly one open', JSON.stringify(await openIds(pg)) === JSON.stringify([ids[2]]));
  // Home and Settings collapse everything
  await pg.locator('.nav-home').click(); await pg.waitForTimeout(500);
  check('8 Home collapses every department', (await openIds(pg)).length === 0 && /#home/.test(await pg.evaluate(() => location.hash)));
  await btns.nth(0).click(); await pg.waitForTimeout(200); await pg.click('#sb-settings'); await pg.waitForTimeout(600);
  check('9 Settings collapses every department', (await openIds(pg)).length === 0 && /#settings/.test(await pg.evaluate(() => location.hash)));
  await pg.reload(); await pg.waitForSelector('.nav-group'); await pg.waitForTimeout(500);
  check('9b refreshing on Settings does not expand any department', (await openIds(pg)).length === 0);
  check('10 Refresh, Settings and Collapse stay in the bottom bar; there is a single sidebar', (await pg.locator('.side-util #sb-refresh').isVisible()) && (await pg.locator('.side-util #sb-settings').isVisible()) && (await pg.locator('.side-util #sb-toggle').isVisible()) && (await pg.locator('aside.sidebar').count()) === 1);
  // collapsed rail
  await pg.click('#sb-toggle'); await pg.waitForTimeout(400);
  check('11 the Collapse / Expand sidebar function still works', (await pg.locator('#app').getAttribute('data-sb')) === 'collapsed');
  await pg.screenshot({ path: path.join(SHOTS, '11-rail.png') });
  await pg.click('#sb-toggle'); await pg.waitForTimeout(400); check('11b and expands again, with all departments still collapsed', (await pg.locator('#app').getAttribute('data-sb')) === 'expanded' && (await openIds(pg)).length === 0);
  // every department: open it, open every subtab, one department open at a time, no errors
  let navOk = true, visited = 0, why = '';
  for (let i = 0; i < ids.length; i++) {
    await pg.locator('.nav-group > button').nth(i).click(); await pg.waitForTimeout(150);
    let o = await openIds(pg); if (o.length !== 1 || o[0] !== ids[i]) { navOk = false; why += ' open:' + ids[i] + '→' + o; }
    const hrefs = await pg.locator('#' + ids[i] + ' .nav-sub a').evaluateAll((l) => l.map((a) => a.getAttribute('href')));
    for (const h of hrefs) {
      if (!(await pg.locator('#' + ids[i] + ' .nav-sub a[href="' + h + '"]').isVisible())) { await pg.locator('.nav-group > button').nth(i).click(); await pg.waitForTimeout(150); }
      await pg.locator('#' + ids[i] + ' .nav-sub a[href="' + h + '"]').click(); await pg.waitForTimeout(250); visited++;
      o = await openIds(pg); const hash = await pg.evaluate(() => location.hash);
      if (o.length !== 1 || o[0] !== ids[i] || hash !== h || (await pg.locator('.nav-sub a.on').count()) !== 1) { navOk = false; why += ' ' + h + ' open=' + o + ' hash=' + hash; }
    }
  }
  check('12 every subtab of every department opens its page, keeps only its own department open and is highlighted (' + visited + ' pages)', navOk && visited > 15, why);
  // permissions
  const lp = await open(lim); await lp.goto(s.url + '/exec#sales/customers'); await lp.waitForSelector('.nav-group'); await lp.waitForTimeout(500);
  const lids = await groupIds(lp), lsub = await lp.locator('.nav-sub a').evaluateAll((l) => l.map((a) => a.getAttribute('href')));
  check('13 a restricted user sees only the authorised department and subtabs', lids.length === 1 && lids[0] === 'ng' && lsub.length <= 3 && lsub.includes('#sales/customers') && !lsub.some((h) => /prod|rm\/|plan|dispatch|fg/.test(h)), lids + ' / ' + lsub);
  check('13b with a single department the page still opens only its own department', JSON.stringify(await openIds(lp)) === JSON.stringify(['ng']));
  await lp.locator('.nav-home').count().then(async (n) => { if (n) { await lp.locator('.nav-home').click(); await lp.waitForTimeout(400); check('13c Home collapses it for the restricted user too', (await openIds(lp)).length === 0); } });
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
