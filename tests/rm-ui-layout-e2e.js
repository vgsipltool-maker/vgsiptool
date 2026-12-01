/* RM Dashboard + Material Inward layout rectification: no header overlap, equal KPI cards, no clipped dropdowns, natural row growth, at five desktop sizes.
   node tests/rm-ui-layout-e2e.js [shots-dir] */
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const { start } = require('./devserver'); const { world } = require('./rmworld');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-rmui', 'after'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const SIZES = [[1920, 1080], [1600, 900], [1440, 900], [1366, 768], [1000, 600]];
(async () => {
  const s = await start(8192, { planning: false }), t = s.t, w = world(t);
  const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail('admin@vgs.test'); u.must_change_password = false; c.repo.users.save(u); });
  w.verified({}, [w.M('Resin', w.DURA, 980), w.M('Hardener', w.HARD, 8), w.M('Glue', w.GLUE, 20)]);
  const b = await chromium.launch(); const errs = [];
  const open = async (wd, ht) => { const cx = await b.newContext({ viewport: { width: wd, height: ht } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, w.admin);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg; };
  const go = async (pg, h, sel) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(sel, { timeout: 9000 }); await pg.waitForTimeout(300); };
  const noHScroll = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const bad = { head: [], kpi: [], hs: [], tbar: [], tw: [], dd: [], vs: [] };
  for (const [wd, ht] of SIZES) {
    const tag = wd + 'x' + ht, pg = await open(wd, ht);
    await go(pg, 'rm/dashboard', '.rmd-kpis');
    const g = await pg.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); const k = [...document.querySelectorAll('.rmd-k')].map((e) => Math.round(e.getBoundingClientRect().height)), tb = r('.topbar');
      return { h1top: r('.rmd h1').top, tbBottom: tb.bottom, tbH: Math.round(tb.height), k, kn: k.length, kw: [...document.querySelectorAll('.rmd-k')].map((e) => e.scrollWidth <= e.clientWidth + 1), tw: [...document.querySelectorAll('.rmd .tbl-wrap')].map((e) => [e.scrollWidth > e.clientWidth + 1, e.scrollHeight > e.clientHeight + 1]) }; });
    if (!(g.h1top >= g.tbBottom)) bad.head.push(tag + ' h1 ' + g.h1top + ' < topbar ' + g.tbBottom);
    if (!(g.kn === 5 && Math.max.apply(null, g.k) - Math.min.apply(null, g.k) <= 1 && g.kw.every(Boolean))) bad.kpi.push(tag + ' ' + g.k.join(','));
    if (!(await noHScroll(pg))) bad.hs.push(tag + ' dashboard');
    if (g.tbH !== 56) bad.tbar.push(tag + ' ' + g.tbH);
    if (wd >= 1366 && g.tw.some((x) => x[0])) bad.tw.push(tag + ' sideways scroll in a table card');
    if (g.tw.some((x) => x[1])) bad.tw.push(tag + ' nested vertical scroll');
    if (wd === 1440 || wd === 1000) await pg.screenshot({ path: path.join(SHOTS, 'dash-' + wd + '-full.png'), fullPage: true });
    // Material Inward
    await go(pg, 'rm/inwards/new', '.rin-card');
    const tb2 = await pg.evaluate(() => Math.round(document.querySelector('.topbar').getBoundingClientRect().height)); if (tb2 !== 56) bad.tbar.push(tag + ' inward ' + tb2);
    if (!(await noHScroll(pg))) bad.hs.push(tag + ' inward');
    const sc = pg.locator('#rin-s .rin-ci'); await sc.click(); await sc.fill('Apex'); await pg.waitForTimeout(100); await pg.locator('.rin-cl.rin-portal .rin-co').first().dispatchEvent('mousedown'); await pg.waitForTimeout(100);
    for (let i = 0; i < 4; i++) { await pg.click('#rin-add'); await pg.waitForTimeout(60); }
    const rowsN = await pg.locator('#rin-rows tr').count();
    const nat = await pg.evaluate(() => { const e = document.querySelector('.rin-tw .tbl-wrap'), cs = getComputedStyle(e); return { v: e.scrollHeight <= e.clientHeight + 1, ov: cs.overflowY, mh: cs.maxHeight, h: Math.round(document.querySelector('.rin-tw').getBoundingClientRect().height) }; });
    if (!(rowsN === 5 && nat.v && nat.ov !== 'auto' && nat.ov !== 'scroll' && nat.mh === 'none')) bad.tw.push(tag + ' inward table not natural ' + JSON.stringify(nat));
    // open the dropdown in the LAST row, with that row scrolled near the bottom of the window
    await pg.evaluate(() => { const r = document.querySelector('#rin-rows tr:last-child'); r.scrollIntoView({ block: 'end' }); window.scrollBy(0, 0); });
    const inp = pg.locator('#rin-rows tr:last-child .rin-ci'); await inp.click(); await pg.waitForTimeout(250);
    const dd = await pg.evaluate(() => { const l = document.querySelector('.rin-cl.rin-portal'); if (!l) return null; const r = l.getBoundingClientRect(), i = document.querySelector('#rin-rows tr:last-child .rin-ci').getBoundingClientRect(), mid = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(20, r.height / 2));
      return { inView: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth, top: !!mid && l.contains(mid), up: l.classList.contains('up'), noOverlapInput: r.bottom <= i.top + 1 || r.top >= i.bottom - 1, n: l.querySelectorAll('.rin-co').length, inBody: l.parentElement === document.body }; });
    if (!(dd && dd.inView && dd.top && dd.noOverlapInput && dd.n >= 3 && dd.inBody)) bad.dd.push(tag + ' ' + JSON.stringify(dd));
    if (wd === 1440 || wd === 1000) await pg.screenshot({ path: path.join(SHOTS, 'inward-dropdown-' + wd + '.png') });
    await pg.keyboard.press('Escape');
    check('size ' + tag + ': header clear, KPI cards equal, no sideways page scroll, dropdown fully visible', !bad.head.concat(bad.kpi, bad.hs, bad.dd).some((x) => x.indexOf(tag) === 0), '');
    await pg.context().close();
  }
  check('1 dashboard heading is fully below the top navigation at every size', !bad.head.length, bad.head.join(' | '));
  check('2 top navigation has the same height (56px) on both screens at every size', !bad.tbar.length, bad.tbar.join(' | '));
  check('3 all five KPI cards are the same height and nothing overflows its card', !bad.kpi.length, bad.kpi.join(' | '));
  check('4 no horizontal page scrolling; tables need no sideways scroll from 1366px; no nested vertical scrollbars', !bad.hs.length && !bad.tw.filter((x) => !/inward table/.test(x)).length, bad.hs.concat(bad.tw).join(' | '));
  check('5 Material Inward table grows with its rows (no fixed height, no inner scrollbar)', !bad.tw.some((x) => /inward table/.test(x)), bad.tw.join(' | '));
  check('6 material dropdown renders above all cards, stays inside the window and does not cover its own input (opens upward when needed)', !bad.dd.length, bad.dd.join(' | '));

  const pg = await open(1440, 900); await go(pg, 'rm/dashboard', '.rmd-kpis');
  const kl = await pg.locator('.rmd-kl').allInnerTexts();
  check('7 five KPI cards keep their titles', JSON.stringify(kl) === JSON.stringify(['Total RM Items', 'Material Inward', 'Material Issue', 'Actual Consumption', 'Low Stock Items']));
  const ky = await pg.evaluate(() => [...document.querySelectorAll('.rmd-u b')].map((e) => { const u = e.parentElement.getBoundingClientRect(), b = e.getBoundingClientRect(); return b.right <= u.right + 1; }));
  check('8 KPI values and units do not overlap', ky.every(Boolean));
  const th = (await pg.locator('.rmd-t').first().locator('thead th').allInnerTexts()).map((x) => x.trim().toLowerCase());
  check('9 Key Items keeps its five columns; numbers right-aligned with units', th.join('|') === 'material|available store stock|on production floor|total company stock|status' && (await pg.locator('.rmd-t').first().locator('td.num').first().evaluate((e) => getComputedStyle(e).textAlign)) === 'right' && /KG/.test(await pg.locator('.rmd-t').first().locator('td.num').first().innerText()));
  const nm = await pg.locator('.rmd-t').first().locator('td:first-child b').evaluateAll((els) => els.every((e) => e.getBoundingClientRect().height < 22));
  check('10 material names stay on one line (no awkward wrapping)', nm);
  const wb = await pg.evaluate(() => { const c = [...document.querySelectorAll('.rmd-w')].map((e) => e.getBoundingClientRect()); return { n: c.length, ar: document.querySelectorAll('.rmd-ar').length, same: Math.max.apply(null, c.map((x) => x.width)) - Math.min.apply(null, c.map((x) => x.width)) <= 1, hs: Math.max.apply(null, c.map((x) => x.height)) - Math.min.apply(null, c.map((x) => x.height)) <= 2, clip: [...document.querySelectorAll('.rmd-w')].every((e) => e.scrollWidth <= e.clientWidth + 1) }; });
  check('11 workflow: five equal cards, four arrows, nothing clipped', wb.n === 5 && wb.ar === 4 && wb.same && wb.hs && wb.clip, JSON.stringify(wb));
  await pg.click('.rmd-tab[data-tab=issue]'); await pg.waitForTimeout(150);
  check('12 Recent Transactions filters switch the table', /^to$/i.test((await pg.locator('#rmd-rec thead th').nth(2).innerText())) && (await pg.locator('#rmd-va').getAttribute('href')) === '#rm/issues');
  await pg.click('.rmd-tab[data-tab=inward]'); await pg.waitForTimeout(150);
  const rh = (await pg.locator('section.rmd-p', { hasText: 'Issue vs Consumption' }).locator('thead th').allInnerTexts()).map((x) => x.trim().toLowerCase());
  check('13 reconciliation table keeps its seven columns and the closing-stock formula wording', rh.length === 7 && /Closing Floor Stock = Opening \+ Issued − Consumed − Returned ± authorised adjustments/.test(await pg.locator('.rmd-f').last().innerText()) && /not a shortage/.test(await pg.locator('.rmd-f').last().innerText()));
  const qa = await pg.locator('.rmd-q').evaluateAll((els) => els.map((e) => [e.getAttribute('href'), Math.round(e.getBoundingClientRect().height)]));
  check('14 five equal Quick Action cards open their existing destinations', qa.length === 5 && qa.map((x) => x[0]).join('|') === '#rm/inwards/new|#rm/issues/new|#prod/resin/new|#rm/stock|#rm/master' && new Set(qa.map((x) => x[1])).size === 1, JSON.stringify(qa));
  await pg.context().close();

  // inward form
  const p2 = await open(1440, 900); await go(p2, 'rm/inwards/new', '.rin-card');
  const pos = async (a, b2) => p2.evaluate(([x, y]) => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return [Math.abs(r(x).top - r(y).top) < 3, r(x).left < r(y).left]; }, [a, b2]);
  const r1 = await pos('[data-field=inward_date]', '[data-field=inward_type]'), r2 = await pos('[data-field=supplier_id]', '[data-field=reference_number]');
  check('15 two-column layout — Row 1: Inward Date | Received From; Row 2: Supplier Name | Reference Number', r1[0] && r1[1] && r2[0] && r2[1]);
  const cols = (await p2.locator('.rin-t thead th').allInnerTexts()).map((x) => x.trim());
  check('16 table columns: Material Name | Specification / Grade | Quantity | Unit | Remove', cols.join('|') === 'Material Name *|Specification / Grade|Quantity *|Unit|Remove', cols.join('|'));
  await p2.locator('#rin-s .rin-ci').click(); await p2.locator('#rin-s .rin-ci').fill('Apex'); await p2.waitForTimeout(80); await p2.locator('.rin-cl.rin-portal .rin-co').first().dispatchEvent('mousedown'); await p2.waitForTimeout(80);
  await p2.locator('#rin-rows tr:nth-child(1) .rin-ci').click(); await p2.waitForTimeout(150);
  const opt = await p2.locator('.rin-cl.rin-portal .rin-co').first().innerText();
  check('17 dropdown shows material code, name and specification', /–/.test(opt) && opt.split('\n').length >= 2, opt.replace(/\n/g, ' | '));
  await p2.locator('.rin-cl.rin-portal .rin-co').first().dispatchEvent('mousedown'); await p2.waitForTimeout(100);
  check('18 choosing a material fills specification and unit from the master', (await p2.inputValue('#rin-rows tr:nth-child(1) .rin-spec')) !== '' && /KG|kg/.test(await p2.locator('#rin-rows tr:nth-child(1) .rin-unit').innerText()));
  await p2.locator('[name=rin-type][value="Department Return"]').check({ force: true }); await p2.waitForTimeout(150);
  const rr = await p2.evaluate(() => !!document.querySelector('#rin-dp') && !!document.querySelector('#rin-rr') && !document.querySelector('#rin-s'));
  const r3 = await pos('[data-field=department]', '[data-field=reference_number]');
  await p2.selectOption('#rin-rr', 'Other'); await p2.waitForTimeout(150);
  check('19 Department Return: Returning Department | Reference on one row, mandatory Return Reason, and Specify Reason for “Other”', rr && r3[0] && r3[1] && (await p2.locator('#rin-ot').count()) === 1);
  await p2.click('#rin-save'); await p2.waitForTimeout(300);
  check('20 Save Inward keeps its validation (empty form is refused with field messages)', (await p2.locator('.f.bad, .err:not(:empty)').count()) > 0);
  const foot = await p2.evaluate(() => { const f = document.querySelector('.rin-foot').getBoundingClientRect(), t = document.querySelector('.rin-tw').getBoundingClientRect(); return f.top >= t.bottom - 1 && getComputedStyle(document.querySelector('.rin-foot')).position === 'static'; });
  check('21 footer (Total Items, Clear, Save Inward) sits below the materials table', foot && /Total Items/.test(await p2.locator('.rin-tot').innerText()) && (await p2.locator('#rin-clear').count()) === 1 && (await p2.locator('#rin-save').count()) === 1);
  await p2.screenshot({ path: path.join(SHOTS, 'inward-return.png') });
  check('22 no browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close(); s.server && s.server.close();
  const nb = results.filter((r) => !r).length; console.log('\n' + (results.length - nb) + '/' + results.length + ' passed'); process.exit(nb ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
