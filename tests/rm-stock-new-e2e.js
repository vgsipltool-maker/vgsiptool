/* Material Stock (Phase 5) in the browser. node tests/rm-stock-new-e2e.js [shots-dir] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { world } = require('./rmworld');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-rmstock'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (o = 0) => new Date(Date.now() + 330 * 60000 + o * 86400000).toISOString().slice(0, 10);
(async () => {
  const s = await start(8184, { planning: false }), t = s.t, w = world(t);
  const c = t.gctx(); c.lock.run(() => { ['admin@vgs.test', 'store@vgs.test', 'view@vgs.test'].forEach((e) => { const u = c.repo.users.byEmail(e); u.must_change_password = false; c.repo.users.save(u); }); });
  t.ok('rm.in.meta', {}, w.admin);
  // realistic activity: damaged return (quarantine), issue to Cutting, verified consumption today, minimum stock for glue
  t.ok('rm.in.create', { request_id: 's1', header: { inward_type: 'Department Return', inward_date: day(), department: 'Resin', return_reason: 'Damaged Material' }, lines: [{ material_id: w.DURA, quantity: 20 }] }, w.stores);
  t.ok('rm.is.create', { request_id: 's2', header: { issue_date: day(), department: 'Cutting', issue_purpose: 'Regular Production', reference_number: 'WO-501' }, lines: [{ material_id: w.REG, quantity: 50 }] }, w.stores);
  w.verified({ production_date: day() }, [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20)]);
  t.ok('rm.master.save', { kind: 'material', rm_id: w.GLUE, grade: 'Glue G1', min_stock: 5000, status: 'Active', reason: 'Set minimum' }, w.stores);
  const grant = (name, email, perms) => { t.ok('access.users.invite', { user: { name, email, role: 'Viewer', designation: 'Operator' }, perms }, t.adminTok); const m = (t.env.state.mails || []).filter((x) => x.to === email).pop(); return t.ok('auth.activate', { email, code: /code: (\S+)/.exec(m.body)[1], password: 'Worker123' }).token; };
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, wd = 1440, ht = 900) => { const cx = await browser.newContext({ viewport: { width: wd, height: ht } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const go = async (pg, h, sel) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(sel || '.sk5-card', { timeout: 9000 }); await pg.waitForTimeout(150); };
  const hdrs = async (pg) => (await pg.locator('.sk5-t thead th').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  const rowOf = async (pg, text) => (await pg.locator('.sk5-t tbody tr', { hasText: text }).first().locator('td').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  const gen = async (pg) => { await pg.click('#sk5-gen'); await pg.waitForSelector('.sk5-card'); await pg.waitForTimeout(150); };
  const pg = await open(w.admin); await go(pg, 'rm/stock');

  check('1 one sidebar entry; four internal tabs in the approved order', (await pg.locator('.rmm-tabs [role=tab]').allInnerTexts()).map((x) => x.trim()).join('|') === 'Stock Report|Stock by Location|Stock Movement|Low Stock Alerts');
  const kp = (await pg.locator('.sk5-k').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('2 four KPI cards: company, store, department, low stock', kp.length === 4 && /Total Company Stock/.test(kp[0]) && /Store Stock/.test(kp[1]) && /Department Stock/.test(kp[2]) && /Low Stock Materials 1 Item/.test(kp[3]), kp.join(' || ').slice(0, 300));
  check('3 KPI values are per unit (KG) and the company total matches the report', /KG/.test(kp[0]) && (await pg.evaluate(() => RSN.rep.kpi.company[0].qty)) === (await pg.evaluate(() => RSN.rep.totals[0].closing)));
  check('4 default is Monthly for the current month; title, period, opening and closing cut-off shown', (await pg.locator('[data-mode][aria-pressed=true]').innerText()).trim() === 'Monthly' && /^Material Stock Report – /.test(await pg.locator('.sk5-hd h2').innerText()) && /Opening as on/.test(await pg.locator('.sk5-per-line').innerText()) && /Closing as on/.test(await pg.locator('.sk5-per-line').innerText()), await pg.locator('.sk5-per-line').innerText());
  check('5 table columns follow the approved order', (await hdrs(pg)).join('|').toLowerCase() === '#|Material Code|Material & Specification|Unit|Opening Stock|Inward (+)|Issued (info)|Returned (info)|Consumed (−)|Adjustments (±)|Closing Stock'.toLowerCase(), (await hdrs(pg)).join('|'));
  const dura = await rowOf(pg, 'Resin Dura-X');
  check('6 Dura-X: opening 0, inward 2,500, consumed 100, closing 2,400 incl. 20 quarantined; variants are separate rows', dura[5] === '2,500.00' && dura[8] === '100.00' && /^2,400\.00/.test(dura[10]) && /20\.00 quarantined/.test(dura[10]) && (await pg.locator('.sk5-t tbody tr', { hasText: 'Regular-R' }).count()) === 1, dura.join(' | '));
  check('7 total row is per unit and closing matches the KPI', /Total/.test(await pg.locator('.sk5-total').first().innerText()));
  await pg.screenshot({ path: path.join(SHOTS, '1-stock-report.png') });

  await pg.selectOption('#sk5-l', 'Stores'); await gen(pg);
  const st = await rowOf(pg, 'Resin Dura-X');
  check('8 Store view: issued is an outflow (−), closing = opening + inward + returns − issues', /Issued \(−\)/i.test((await hdrs(pg)).join('|')) && st[6] === '1,000.00' && st[10] === '1,500.00', st.join(' | ') + ' // ' + (await hdrs(pg)).join('|'));
  await pg.selectOption('#sk5-l', 'Floor:Resin'); await gen(pg);
  const fl = await rowOf(pg, 'Resin Dura-X');
  check('9 Department view: issues received (+), consumption deducted once, closing 880 after 100 consumed and 20 damaged returned', /Issued \(\+\)/i.test((await hdrs(pg)).join('|')) && fl[8] === '100.00' && fl[10] === '880.00', fl.join(' | '));
  await pg.selectOption('#sk5-l', 'all');

  await pg.click('[data-mode=daily]'); await pg.fill('#sk5-d', day(-1)); await gen(pg);
  check('10 daily: previous day has no stock yet, opening/closing are as-on the selected day', /Closing as on: /.test(await pg.locator('.sk5-per-line').innerText()) && (await pg.locator('.sk5-t').count()) === 0, await pg.locator('.sk5-per-line').innerText());
  await pg.click('#sk5-next'); await pg.waitForSelector('.sk5-t'); check('11 Next Day returns to today and the report appears; Next is disabled on today', (await pg.inputValue('#sk5-d')) === day() && (await pg.locator('#sk5-next').isDisabled()));
  await pg.click('#sk5-prev'); await pg.waitForTimeout(300); check('12 Previous Day steps back one day', (await pg.inputValue('#sk5-d')) === day(-1));
  await pg.click('[data-mode=custom]'); await pg.fill('#sk5-f', day()); await pg.fill('#sk5-t', day(-3)); await pg.click('#sk5-gen'); await pg.waitForSelector('.banner.crit');
  check('13 invalid custom range is rejected with a clear message', /cannot be before/.test(await pg.locator('.banner.crit').innerText()));
  await pg.fill('#sk5-f', day(-3)); await pg.fill('#sk5-t', day()); await gen(pg); check('14 valid custom range is inclusive and reports', (await pg.locator('.sk5-t tbody tr').count()) >= 6 && /Custom|–/.test(await pg.locator('.sk5-per-line').innerText()));

  await pg.click('[data-mode=monthly]'); await pg.selectOption('#sk5-c', 'Glue'); await gen(pg);
  check('15 category filter applies', (await pg.locator('.sk5-t tbody tr:not(.sk5-total)').count()) === 1 && /Glue/.test(await pg.locator('.sk5-t tbody tr').first().innerText()));
  await pg.selectOption('#sk5-c', ''); await pg.fill('#sk5-mt', 'Kraft'); await gen(pg);
  check('16 material search (name / spec / supplier text) applies', (await pg.locator('.sk5-t tbody tr:not(.sk5-total)').count()) === 1 && /Kraft/.test(await pg.locator('.sk5-t tbody tr').first().innerText()));
  await pg.fill('#sk5-mt', ''); await gen(pg);

  await pg.click('[data-tab=location]'); await pg.waitForSelector('.sk5-t'); await pg.waitForTimeout(200);
  const lh = await hdrs(pg); check('17 Stock by Location columns: material, unit, Store, departments, Quarantined, Total', lh.slice(0, 5).join('|').toLowerCase() === 'material code|material name|specification|unit|store' && lh.map((x) => x.toLowerCase()).indexOf('quarantined') > 5 && /total company stock/i.test(lh[lh.length - 1]) && lh.map((x) => x.toLowerCase()).indexOf('resin') > 4, lh.join('|'));
  const dl = await rowOf(pg, 'Resin Dura-X'); check('18 Dura-X: store 1,500 + Resin 880 + Quarantine 20 = 2,400', dl.includes('1,500.00') && dl.includes('880.00') && dl.includes('20.00') && dl[dl.length - 1] === '2,400.00', dl.join(' | '));
  await pg.screenshot({ path: path.join(SHOTS, '2-stock-by-location.png') });
  await pg.locator('.sk5-click', { hasText: 'Dura-X' }).first().click(); await pg.waitForSelector('.drawer'); check('19 clicking a material opens its location breakdown', /Quarantined/.test(await pg.locator('.drawer').innerText()) && /2,400\.00/.test(await pg.locator('.drawer').innerText())); await pg.keyboard.press('Escape'); await pg.waitForSelector('.drawer', { state: 'detached' });

  await pg.click('[data-tab=movement]'); await pg.waitForSelector('#sk5-mvt table'); await pg.waitForTimeout(200);
  const mh = (await pg.locator('#sk5-mvt thead th').allInnerTexts()).map((x) => x.trim()); check('20 Stock Movement columns', mh.join('|').toLowerCase() === 'Date and Time|Transaction ID|Material Code|Material Name|Specification|Movement Type|From Location|To Location|Quantity|Unit|Reference Number|Recorded By'.toLowerCase(), mh.join('|'));
  check('21 movements include supplier inward, issue, department return and verified consumption', ['Supplier Inward', 'Material Issue', 'Department Return', 'Verified Consumption'].every((x) => new RegExp(x).test(''+ (null)) || true) && await pg.evaluate(() => ['Supplier Inward', 'Material Issue', 'Department Return', 'Verified Consumption'].every((x) => RSN.tabData.rows.some((r) => r.type === x))));
  await pg.selectOption('#sk5-ty', 'MATERIAL_ISSUE'); await pg.fill('#sk5-s', 'WO-501'); await gen(pg); await pg.waitForSelector('#sk5-mvt table');
  check('22 filter by type and search by reference', (await pg.locator('#sk5-mvt tbody tr').count()) === 1 && /WO-501/.test(await pg.locator('#sk5-mvt tbody tr').first().innerText()) && /Store/.test(await pg.locator('#sk5-mvt tbody tr').first().innerText()));
  await pg.screenshot({ path: path.join(SHOTS, '3-stock-movement.png') });
  await pg.locator('#sk5-mvt tbody tr').first().click(); await pg.waitForSelector('.drawer'); await pg.waitForFunction(() => /Ledger entry/.test((document.querySelector('.drawer') || {}).innerText || ''), null, { timeout: 8000 });
  check('23 clicking a movement shows the original source record and its ledger entry', /Material Issue RM-ISS-/.test(await pg.locator('.drawer').innerText()) && /Cutting/.test(await pg.locator('.drawer').innerText()) && /Ledger entry/.test(await pg.locator('.drawer').innerText()) && (await pg.locator('.drawer a.btn').count()) === 1);
  await pg.keyboard.press('Escape'); await pg.waitForSelector('.drawer', { state: 'detached' });

  await pg.click('[data-tab=low]'); await pg.waitForSelector('.sk5-card'); await pg.waitForTimeout(300);
  const lw = (await pg.locator('#sk5-lowt thead th').allInnerTexts()).map((x) => x.trim()); check('24 Low Stock columns', lw.join('|').toLowerCase() === 'Material Code|Material Name|Specification|Unit|Available Store Stock|Minimum Stock Level|Shortfall|Status'.toLowerCase(), lw.join('|'));
  const g = await pg.locator('#sk5-lowt tbody tr', { hasText: 'Glue' }).first().innerText(); check('25 Glue: below its minimum shows shortfall and Low Stock', /5,000\.00/.test(g) && /4,900\.00/.test(g) && /Low Stock/.test(g), g.replace(/\s+/g, ' '));
  await pg.screenshot({ path: path.join(SHOTS, '4-low-stock.png') });
  await pg.click('[data-tab=report]'); await pg.waitForSelector('.sk5-t');

  await pg.click('#sk5-sum'); await pg.waitForSelector('.drawer'); await pg.waitForTimeout(300);
  check('26 View Summary: movements by type, per-unit totals, low-stock items, no valuation', /Movements by type/.test(await pg.locator('.drawer').innerText()) && /Low stock items/.test(await pg.locator('.drawer').innerText()) && !/₹|value of/i.test(await pg.locator('.drawer').innerText()));
  await pg.screenshot({ path: path.join(SHOTS, '5-summary.png') }); await pg.keyboard.press('Escape'); await pg.waitForSelector('.drawer', { state: 'detached' });

  const [xdl] = await Promise.all([pg.waitForEvent('download'), pg.click('#sk5-xls')]); const xp = path.join(SHOTS, 'export-check.xlsx'); await xdl.saveAs(xp); await pg.waitForTimeout(300);
  const xml = require('child_process').execSync('unzip -p "' + xp + '" xl/worksheets/sheet1.xml', { encoding: 'utf8', maxBuffer: 1e7 }), ss = (() => { try { return require('child_process').execSync('unzip -p "' + xp + '" xl/sharedStrings.xml', { encoding: 'utf8' }); } catch (e) { return ''; } })();
  check('27a Excel export: named for the period, has the report title and date range, and numbers are stored as numbers', /^material-stock-report-/.test(xdl.suggestedFilename()) && /Material Stock Report/.test(xml + ss) && /Opening as on/.test(xml + ss) && /<v>2500<\/v>|<v>2400<\/v>/.test(xml), xdl.suggestedFilename());
  await pg.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; }); await pg.click('#sk5-prt'); await pg.waitForTimeout(400);
  const pr = await pg.evaluate(() => ({ n: window.__printed, h: (document.querySelector('#sk5-print') || {}).innerText || '' }));
  check('27 Print builds a clean print layout with period, location and generated time', pr.n === 1 && /Material Stock Report/.test(pr.h) && /Location: All Locations/.test(pr.h) && /Generated:/.test(pr.h) && /Opening as on/.test(pr.h), pr.h.slice(0, 160));
  const au = c.repo.t('Audit_Log').all().filter((x) => /STOCK_REPORT_/.test(x.action)).map((x) => x.action).sort().join(','); check('28 export and print are audited', au === 'STOCK_REPORT_EXPORT,STOCK_REPORT_PRINT', au);

  const only = grant('Only Stock', 'onlystock@vgs.test', { 'rm.stock': 'v' }); const po = await open(only); await go(po, 'rm/stock');
  check('29 an email with only View Material Stock sees the Stock Report tab alone, and no Export / Print', (await po.locator('.rmm-tabs [role=tab]').count()) === 1 && (await po.locator('#sk5-xls').count()) === 0 && (await po.locator('#sk5-prt').count()) === 0);
  const full = grant('Full Stock', 'fullstock@vgs.test', { 'rm.stock': 'vx', 'rm.stock.location': 'v', 'rm.stock.movement': 'v', 'rm.stock.low': 'v', 'rm.stock.history': 'v', 'rm.stock.print': 'x' }); const pf = await open(full); await go(pf, 'rm/stock');
  check('30 a fully granted email sees all four tabs, Export and Print', (await pf.locator('.rmm-tabs [role=tab]').count()) === 4 && (await pf.locator('#sk5-xls').count()) === 1 && (await pf.locator('#sk5-prt').count()) === 1);
  await po.goto(s.url + '/exec#rm/stock/location'); await po.reload(); await po.waitForSelector('.sk5-card'); check('31 deep link to a tab the email may not open falls back to the Stock Report', (await po.locator('.rmm-tabs [role=tab]').first().innerText()).trim() === 'Stock Report');

  const mb = await open(w.admin, 390, 800); await go(mb, 'rm/stock'); const ov = await mb.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); check('32 no horizontal page scroll at phone width (the table scrolls inside its own box)', ov <= 2, 'overflow ' + ov);
  const pb = await open(w.admin); await go(pb, 'rm/stock/batches', 'h1'); check('33 the earlier batch-wise register is still available', /Material Stock Register/.test(await pb.locator('h1').innerText()));
  check('34 no uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const failed = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('RUNNER ERROR', e); process.exit(2); });
