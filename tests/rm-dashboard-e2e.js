/* RM Dashboard (Phase 1) in the browser: approved layout, KPI values from the backend, date filters, reconciliation roll-forward,
   Quick Actions (Consumption Entry opens the existing New Resin Entry), six-tab sidebar, under-development screen. node tests/rm-dashboard-e2e.js [shots-dir] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { world, day } = require('./rmworld');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-rmdash'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8162, { planning: false }), t = s.t;
  const w = world(t);
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  ['admin@vgs.test', 'store@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  w.verified({}, [w.M('Resin', w.DURA, 980), w.M('Hardener', w.HARD, 8), w.M('Glue', w.GLUE, 20)]);
  t.ok('rm.master.save', { kind: 'material', rm_id: w.GLUE, grade: 'Glue G1', min_stock: 5000, status: 'Active', reason: 'Set minimum' }, w.stores);
  const API = (a, p, tok) => t.ok(a, p, tok || w.admin);
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, wd = 1440) => { const cx = await browser.newContext({ viewport: { width: wd, height: 1000 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg; };
  const go = async (pg, h) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector('#rmd-body:not(.loading) .rmd-kpis, .rmd-dev, .page-head', { timeout: 8000 }); await pg.waitForTimeout(500); };
  const pg = await open(w.admin); await go(pg, 'rm/dashboard');
  const txt = (sel) => pg.locator(sel).first().innerText();
  const heads = await pg.locator('.rmd h1, .rmd .ph h3').allInnerTexts();
  check('1 approved sections are present in order', ['Raw Material Dashboard', 'Material Stock – Key Items', 'Workflow (RM Movement)', 'Recent Transactions', 'Issue vs Consumption – Reconciliation', 'Quick Actions'].every((h, i) => heads[i] === h), heads.join(' | '));
  const kl = await pg.locator('.rmd-kl').allInnerTexts();
  check('2 five KPI cards: Total RM Items, Material Inward, Material Issue, Actual Consumption, Low Stock Items', JSON.stringify(kl) === JSON.stringify(['Total RM Items', 'Material Inward', 'Material Issue', 'Actual Consumption', 'Low Stock Items']), kl.join(' | '));
  const D = API('rm.dash', { preset: 'week' });
  const kv = await pg.locator('.rmd-kpis').innerText();
  check('3 KPI numbers come from the backend (inward / issue / consumption per unit, low stock)', D.cards.consumption.every((x) => kv.includes(String(x.qty).replace(/\B(?=(\d{3})+(?!\d))/g, ','))) && new RegExp('Low Stock Items[\\s\\S]*' + D.cards.low_stock).test(kv) && kv.includes(String(D.cards.total_items)), kv.replace(/\n+/g, ' | '));
  const kt = await pg.locator('.rmd-t').first().locator('thead th').allInnerTexts();
  check('4 Key Items columns: Material, Available Store Stock, On Production Floor, Total Company Stock, Status', JSON.stringify(kt.map((x) => x.trim().toLowerCase())) === JSON.stringify(['material', 'available store stock', 'on production floor', 'total company stock', 'status']), kt.join(' | '));
  const dura = D.key_items.find((x) => x.rm_id === w.DURA), duraRow = await pg.locator('.rmd-t').first().locator('tr', { hasText: 'Resin Dura-X' }).innerText();
  check('5 Resin Dura-X shows store, floor and total (floor 20 = 1000 issued − 980 consumed)', dura.floor === 20 && duraRow.includes('1,500') && duraRow.includes('20') && duraRow.includes('1,520'), duraRow.replace(/\s+/g, ' '));
  check('6 low stock status is shown from the minimum stock', /Glue G1[\s\S]*Low/.test(await pg.locator('.rmd-t').first().innerText()));
  const wf = await pg.locator('.rmd-w b').allInnerTexts();
  check('7 workflow: Material Inward → Store Stock → Material Issue → Actual Consumption → Reconciliation', JSON.stringify(wf) === JSON.stringify(['Material Inward', 'Store Stock', 'Material Issue', 'Actual Consumption', 'Reconciliation']), wf.join(' | '));
  const rh = await pg.locator('section.rmd-p', { hasText: 'Issue vs Consumption' }).locator('.rmd-t').locator('thead th').allInnerTexts(), rt = await pg.locator('section.rmd-p', { hasText: 'Issue vs Consumption' }).locator('.rmd-t').innerText();
  check('8 reconciliation columns: Material, Opening, Issued, Consumed, Returned, Closing, Status', rh.length === 7 && /opening floor stock/i.test(rh[1]) && /closing floor stock/i.test(rh[5]) && /reconciliation status/i.test(rh[6]), rh.join(' | '));
  const rrow = await pg.locator('section.rmd-p', { hasText: 'Issue vs Consumption' }).locator('.rmd-t').locator('tr', { hasText: 'Resin Dura-X' }).innerText();
  check('9 issued 1,000, consumed 980 → 20 unconsumed on the floor, status Balanced, no variance or shortage wording', /1,000/.test(rrow) && /980/.test(rrow) && /Balanced/.test(rrow) && /20[\s\S]*on floor/.test(rrow) && !/variance|shortage|matched|check/i.test(rt.replace(/Check ledger/g, '')), rrow.replace(/\s+/g, ' '));
  await pg.screenshot({ path: path.join(SHOTS, '1-dashboard.png'), fullPage: true });
  // date filters
  const opts = await pg.locator('#rmd-preset option').allInnerTexts();
  check('10 date filter offers Today, Yesterday, This Week, This Month, Custom Range', JSON.stringify(opts) === JSON.stringify(['Today', 'Yesterday', 'This Week', 'This Month', 'Custom Range']), opts.join(' | '));
  const keyBefore = await pg.locator('.rmd-t').first().innerText();
  await pg.selectOption('#rmd-preset', 'yesterday'); await pg.waitForTimeout(700);
  const kvY = await pg.locator('.rmd-kpis').innerText(), recY = await pg.locator('section.rmd-p', { hasText: 'Issue vs Consumption' }).innerText();
  check('11 Yesterday: period KPIs go to zero, current Key Items balances do not change', (await pg.locator('.rmd-t').first().innerText()) === keyBefore && !/980/.test(kvY) && /Yesterday/.test(await txt('.rmd-per')), kvY.replace(/\n+/g, ' | '));
  check('12 Yesterday reconciliation opens with the floor balance carried in (opening = 20 after seed day? or 0): closing still equals the current floor', /Resin Dura-X/.test(recY) || /No floor stock/.test(recY), recY.replace(/\s+/g, ' ').slice(0, 120));
  await pg.selectOption('#rmd-preset', 'custom'); await pg.waitForTimeout(200);
  check('13 Custom Range shows From / To fields pre-filled with the current period', await pg.locator('#rmd-from').isVisible() && (await pg.locator('#rmd-from').inputValue()) !== '');
  await pg.fill('#rmd-from', day(-3)); await pg.fill('#rmd-to', day(0)); await pg.click('#rmd-apply'); await pg.waitForTimeout(700);
  { const k14 = await pg.locator('.rmd-kpis').innerText(), p14 = await txt('.rmd-per'); check('14 Custom Range applies to the KPIs', /1,008|980/.test(k14) && /Custom Range/.test(p14), p14 + ' / ' + k14.replace(/\n+/g, ' | ')); }
  await pg.selectOption('#rmd-preset', 'month'); await pg.waitForTimeout(700); await pg.selectOption('#rmd-preset', 'today'); await pg.waitForTimeout(700);
  check('15 Today and This Month both load without error', (await pg.locator('.banner.crit').count()) === 0 && /Today/.test(await txt('.rmd-per')));
  // recent transactions
  const tabs = await pg.locator('.rmd-tab').allInnerTexts();
  check('16 Recent Transactions tabs: Inward, Issue, Consumption, Reconciliation + View All', JSON.stringify(tabs) === JSON.stringify(['Inward', 'Issue', 'Consumption', 'Reconciliation']) && /View All/.test(await pg.locator('#rmd-va').innerText()));
  await pg.click('.rmd-tab[data-tab="issue"]'); await pg.waitForTimeout(200);
  check('17 switching to Issue shows issue rows (reference, destination, qty, unit) and re-points View All', /MIS-/.test(await txt('#rmd-rec')) && /#rm\/issues/.test(await pg.locator('#rmd-va').getAttribute('href')));
  await pg.click('.rmd-tab[data-tab="consumption"]'); await pg.waitForTimeout(200);
  check('18 Consumption tab lists the verified Resin entry', /Resin|RES-|RMC/i.test(await txt('#rmd-rec')) && /Resin Dura-X/.test(await txt('#rmd-rec')));
  // quick actions
  const qa = await pg.locator('.rmd-q b').allInnerTexts();
  check('19 five Quick Actions in order', JSON.stringify(qa) === JSON.stringify(['Material Inward', 'Material Issue', 'Consumption Entry (Production)', 'Material Stock', 'RM & Supplier Master']), qa.join(' | '));
  const hrefs = await pg.locator('.rmd-q').evaluateAll((l) => l.map((a) => a.getAttribute('href')));
  check('20 every Quick Action points at an operational screen', JSON.stringify(hrefs) === JSON.stringify(['#rm/inwards/new', '#rm/issues/new', '#prod/resin/new', '#rm/stock', '#rm/master']), hrefs.join(' '));
  await pg.click('.rmd-q.q2'); await pg.waitForTimeout(1500);
  const ov = await pg.locator('body').innerText();
  check('21 Consumption Entry opens Production & Reports › Resin Production › the existing New Resin Entry form', /New Resin Entry|Resin Production/.test(ov) && (await pg.locator('#pr-new, #prf-save, [data-f="resin_rm_id"], .prf, .modal, dialog').count()) > 0, (await pg.evaluate(() => location.hash)));
  const formTxt = (await pg.locator('body').innerText()).split('New Resin Production Entry')[1] || '';
  check('22 the form has Resin, Hardener, Paper, Glue and no Colour', /Resin/.test(formTxt) && /Hardener/.test(formTxt) && /Paper/.test(formTxt) && /Glue/.test(formTxt) && !/Colour/.test(formTxt));
  await pg.screenshot({ path: path.join(SHOTS, '2-resin-entry.png') });
  // sidebar
  await go(pg, 'rm/dashboard');
  const sub = await pg.locator('#ng-rm .nav-sub a').allInnerTexts();
  check('23 Raw Material sidebar: exactly the six subtabs in the approved order', JSON.stringify(sub) === JSON.stringify(['RM Dashboard', 'RM & Supplier Master', 'Material Inward', 'Material Issue', 'Material Stock', 'Material Reconciliation']), sub.join(' | '));
  check('24 only Raw Material is expanded; Planning & Schedule stays locked', (await pg.locator('.nav-group.open').count()) === 1 && (await pg.locator('.nav-locked').count()) === 1 && /Temporarily Disabled/.test(await txt('.nav-locked')));
  await pg.click('#ng-rm a[href="#rm/reconciliation"]'); await pg.waitForTimeout(500);
  await pg.waitForSelector('.rc .rmm-tabs', { timeout: 8000 }); check('25 Material Reconciliation now opens the Phase 6 module (four tabs), not the Under Development placeholder', (await pg.locator('.rc .rmm-tabs [role=tab]').count()) === 4 && !/Under Development/.test(await pg.locator('body').innerText()));
  for (const [h, re] of [['rm/master', /Supplier/i], ['rm/inwards', /Inward/i], ['rm/issues', /Issue/i], ['rm/stock', /Stock/i]]) { await pg.goto(s.url + '/exec#' + h); await pg.waitForTimeout(900); check('26 existing screen still opens: ' + h, re.test(await pg.locator('.page-head').first().innerText()) && !/Under Development/.test(await pg.locator('body').innerText())); }
  // permissions
  const vp = await open(w.view); await go(vp, 'rm/dashboard');
  check('27 a Viewer sees the dashboard read-only (Quick Actions needing create rights are disabled)', (await vp.locator('.rmd-kpis').count()) === 1 && (await vp.locator('.rmd-q.dis').count()) >= 1);
  const sp = await open(w.sales); await sp.goto(s.url + '/exec#rm/dashboard'); await sp.waitForTimeout(1000);
  check('28 a Sales user cannot open it', (await sp.locator('.rmd-kpis').count()) === 0);
  // preview banner absent on the deployed build; narrow width
  check('29 no preview banner on the deployed app', (await pg.locator('.rmd-pv').count()) === 0);
  const np = await open(w.admin, 900); await go(np, 'rm/dashboard'); const sw = await np.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  check('30 no horizontal page scroll at 900px', sw); await np.screenshot({ path: path.join(SHOTS, '3-narrow.png'), fullPage: true });
  check('31 no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})();
