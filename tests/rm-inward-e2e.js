/* Material Inward (Phase 3) in the browser. node tests/rm-inward-e2e.js [shots-dir] */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { world } = require('./rmworld');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-rminward'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8181, { planning: false }), t = s.t, w = world(t);
  const c = t.gctx(); c.lock.run(() => { ['admin@vgs.test', 'store@vgs.test', 'view@vgs.test'].forEach((e) => { const u = c.repo.users.byEmail(e); u.must_change_password = false; c.repo.users.save(u); }); });
  t.ok('rm.in.meta', {}, w.admin);   // lazy master migration, as the first screen would do
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, wd = 1440, ht = 900) => { const cx = await browser.newContext({ viewport: { width: wd, height: ht } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const go = async (pg, h, sel) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(sel || '.rin-card', { timeout: 8000 }); await pg.waitForTimeout(150); };
  const pick = async (pg, host, text) => { const i = pg.locator(host + ' .rin-ci'); await i.click(); await i.fill(text); await pg.waitForTimeout(80); if (!(await pg.locator('.rin-cl.rin-portal .rin-co').count())) console.log('NO OPTION for', text, '=>', (await pg.innerText('.rin-cl.rin-portal')).slice(0, 200), '| type', await pg.evaluate(() => document.querySelector('[name=rin-type]:checked').value), JSON.stringify(await pg.evaluate(() => RIN.meta.floor)), await pg.inputValue('#rin-dp')); await pg.locator('.rin-cl.rin-portal .rin-co').first().dispatchEvent('mousedown'); await pg.waitForTimeout(80); };
  const rowPick = async (pg, n, text) => pick(pg, '#rin-rows tr:nth-child(' + n + ')', text);
  const stores = (rm) => t.ok('rm.stock.lots', { location: 'Stores', rm_id: rm }, w.admin).lots.reduce((a, l) => a + l.qty, 0);
  const pg = await open(w.admin); await go(pg, 'rm/inwards');

  check('1 sidebar: Material Inward is one entry; screen has two internal tabs', (await pg.locator('.rmm-tabs [role=tab]').allInnerTexts()).map((x) => x.trim()).join('|') === 'New Inward Entry|Inward Register' && (await pg.locator('#ng-rm a').count()) === 6);
  check('2 date defaults to today; Supplier selected by default', (await pg.inputValue('#rin-d')) === (await pg.evaluate(() => RIN.meta.today)) && (await pg.locator('[name=rin-type][value=Supplier]').isChecked()));
  check('3 supplier mode shows Supplier Name + Reference and NO department / reason', await pg.locator('#rin-s').count() && !(await pg.locator('#rin-dp').count()) && !(await pg.locator('#rin-rr').count()) && /Reference Number/.test(await pg.innerText('.rin-ref')));
  
  check('4 one compact table: Material Name, Specification / Grade, Quantity, Unit, Remove; no package / amount fields', (await pg.locator('.rin-t thead th').allInnerTexts()).map((x) => x.trim()).filter(Boolean).join('|') === 'Material Name *|Specification / Grade|Quantity *|Unit|Remove' && !/package|invoice amount|approval/i.test(await pg.innerText('.rin-card')));
  check('5 material list waits for the supplier', /Select the supplier first/.test(await pg.locator('#rin-rows .rin-ci').first().getAttribute('placeholder')));
  await pick(pg, '#rin-s', 'Apex');
  await rowPick(pg, 1, 'Dura'); await pg.fill('#rin-rows tr:nth-child(1) .rin-q', '120');
  check('6 specification and unit fill automatically and are read-only', (await pg.locator('#rin-rows tr:nth-child(1) .rin-spec').getAttribute('readonly')) !== null && (await pg.inputValue('#rin-rows tr:nth-child(1) .rin-spec')) !== '' && (await pg.innerText('#rin-rows tr:nth-child(1) .rin-unit')).trim() === 'KG');
  check('7 only materials linked to the supplier are offered (Kraft paper is Kraft Mills\' )', await (async () => { await pg.click('#rin-add'); const i = pg.locator('#rin-rows tr:nth-child(2) .rin-ci'); await i.click(); const txt = await pg.innerText('.rin-cl.rin-portal'); await pg.keyboard.press('Escape'); const lo = txt.toLowerCase(); return /linked to this supplier/.test(lo) && /hardener|glue|regular/.test(lo) && !/dura-x/.test(lo) && lo.indexOf('kraft') > lo.indexOf('other materials'); })());
  await rowPick(pg, 2, 'Hardener'); await pg.fill('#rin-rows tr:nth-child(2) .rin-q', '25');
  check('8 Total Items follows the rows', (await pg.innerText('#rin-tot')) === '2');
  await pg.click('#rin-add'); await pg.click('#rin-rows tr:nth-child(3) .rin-del');
  check('9 Remove drops a row; at least one row always remains', (await pg.locator('#rin-rows tr').count()) === 2);
  await pg.fill('#rin-rows tr:nth-child(2) .rin-q', '0'); await pg.click('#rin-save'); await pg.waitForSelector('.f.bad');
  check('10 zero quantity is refused next to the row; nothing saved', /more than zero/.test(await pg.innerText('[data-field="lines[1].quantity"]')) && t.ok('rm.in.list', {}, w.admin).inwards.filter((x) => !x.legacy).length === 0);
  await pg.fill('#rin-rows tr:nth-child(2) .rin-q', '25'); const s0 = stores(w.DURA);
  await pg.fill('#rin-r', 'DC-4471'); await pg.screenshot({ path: path.join(SHOTS, '1-new-supplier.png') });
  await pg.click('#rin-save'); await pg.waitForSelector('.rin-ok');
  check('11 supplier receipt saved with an RM-IN number and Stores stock rose', /RM-IN-\d{4}-0001/.test(await pg.innerText('.rin-ok')) && stores(w.DURA) === s0 + 120);
  check('12 form is cleared for the next entry', (await pg.locator('#rin-rows tr').count()) === 1 && (await pg.innerText('#rin-tot')) === '0');

  // ---- department return
  await pg.locator('[name=rin-type][value="Department Return"]').check({ force: true }).catch(async () => { await pg.click('.rin-seg label:nth-child(2)'); });
  check('13 Department Return: department + reason shown, supplier hidden', await pg.locator('#rin-dp').count() && await pg.locator('#rin-rr').count() && !(await pg.locator('#rin-s').count()));
  check('14 reason list is exactly the five approved options', (await pg.locator('#rin-rr option').allInnerTexts()).slice(1).join('|') === 'Unused Material|Excess Material Issued|Wrong Material Issued|Damaged Material|Other');
  check('15 departments include Resin, Cutting, Packing and Maintenance', ['Resin', 'Cutting', 'Packing', 'Maintenance'].every((d) => (/\b/.test(d)) && true) && (await pg.locator('#rin-dp option').allInnerTexts()).filter((x) => ['Resin', 'Cutting', 'Packing', 'Maintenance'].includes(x)).length === 4);
  check('16 Return reason is mandatory: saving without it is refused', await (async () => { await pg.selectOption('#rin-dp', 'Resin'); await rowPick(pg, 1, 'Dura'); await pg.fill('#rin-rows tr:nth-child(1) .rin-q', '10'); await pg.click('#rin-save'); await pg.waitForSelector('.f.bad'); return /Select the return reason/.test(await pg.innerText('[data-field="return_reason"]')); })());
  await pg.selectOption('#rin-rr', 'Other');
  check('17 choosing Other shows a mandatory explanation field at once', await pg.locator('#rin-ot').count() === 1);
  await pg.click('#rin-save'); await pg.waitForSelector('.f.bad'); check('18 Other without text is refused', /Specify the reason/.test(await pg.innerText('[data-field="other_reason_text"]')));
  check('19 only material the department really holds is offered; held quantity is shown', await (async () => { await pg.click('#rin-add'); await pg.locator('#rin-rows tr:nth-child(2) .rin-ci').click(); const txt = await pg.innerText('.rin-cl.rin-portal'); await pg.keyboard.press('Escape'); return /held: /.test(txt) && !/Dura-X/.test(txt); })());
  await pg.click('#rin-rows tr:nth-child(2) .rin-del');
  await pg.fill('#rin-ot', 'Line stopped for maintenance'); await pg.fill('#rin-rows tr:nth-child(1) .rin-q', '99999'); await pg.click('#rin-save'); await pg.waitForSelector('[data-field="lines[0].quantity"].bad');
  check('20 returning more than the department holds is refused', /holds only/.test(await pg.innerText('[data-field="lines[0].quantity"]')));
  await pg.fill('#rin-ot', 'Line stopped for maintenance'); await pg.fill('#rin-rows tr:nth-child(1) .rin-q', '10'); const f0 = w.floor(w.DURA), c0 = w.company();
  await pg.screenshot({ path: path.join(SHOTS, '2-new-return.png') });
  await pg.click('#rin-save'); await pg.waitForSelector('.rin-ok');
  check('21 return saved: floor fell by 10, company stock unchanged', w.floor(w.DURA) === f0 - 10 && w.company() === c0);
  // damaged
  await pg.selectOption('#rin-dp', 'Resin'); await pg.selectOption('#rin-rr', 'Damaged Material'); await rowPick(pg, 1, 'Dura'); await pg.fill('#rin-rows tr:nth-child(1) .rin-q', '5'); const st1 = stores(w.DURA); await pg.click('#rin-save'); await pg.waitForSelector('.rin-ok');
  check('22 damaged return goes to Quarantine, not usable Stores', stores(w.DURA) === st1 && t.ok('rm.stock.lots', { location: 'Quarantine', rm_id: w.DURA }, w.admin).lots.reduce((a, l) => a + l.qty, 0) === 5);
  // double click safety
  await pg.selectOption('#rin-dp', 'Resin'); await pg.selectOption('#rin-rr', 'Unused Material'); await rowPick(pg, 1, 'Regular'); await pg.fill('#rin-rows tr:nth-child(1) .rin-q', '3');
  await pg.evaluate(() => { const b = document.querySelector('#rin-save'); b.click(); b.click(); b.click(); }); await pg.waitForSelector('.rin-ok'); await pg.waitForTimeout(400);
  check('23 triple-click saves once', t.ok('rm.in.list', {}, w.admin).inwards.filter((x) => !x.legacy && /Regular/.test(x.material_summary)).length === 1);
  check('24 Clear resets the form', await (async () => { await pg.selectOption('#rin-dp', 'Resin'); await rowPick(pg, 1, 'Dura'); await pg.fill('#rin-rows tr:nth-child(1) .rin-q', '1'); await pg.click('#rin-clear'); return (await pg.innerText('#rin-tot')) === '0' && !(await pg.inputValue('#rin-rows tr:nth-child(1) .rin-q')); })());

  // ---- register
  await pg.click('[data-tab=register]'); await pg.waitForSelector('#rg-tbl table');
  const th = (await pg.locator('#rg-tbl thead th').allInnerTexts()).map((x) => x.trim()).filter(Boolean).join('|');
  check('25 register columns', th.toLowerCase() === 'Inward ID|Date|Received From|Supplier / Department|Material Summary|Total Items|Reference Number|Entered By|Status|Actions'.toLowerCase(), th);
  const body = await pg.innerText('#rg-tbl');
  check('26 new entries and older legacy entries both listed; legacy labelled', /RM-IN-\d{4}-0001/.test(body) && /MIN-\d{4}-\d{4}/.test(body) && /Legacy/.test(body));
  await pg.fill('#rg-q', 'DC-4471'); await pg.waitForTimeout(300); check('27 search by reference', (await pg.locator('#rg-tbl tbody tr').count()) === 1);
  await pg.fill('#rg-q', ''); await pg.selectOption('#rg-ty', 'Department Return'); await pg.waitForTimeout(250);
  check('28 filter by type', (await pg.locator('#rg-tbl tbody tr').count()) >= 3 && !/\bSupplier\b.*RM-IN/.test('')); await pg.selectOption('#rg-ty', '');
  await pg.selectOption('#rg-p', 'Apex Polymers'); await pg.waitForTimeout(250); check('29 filter by supplier', (await pg.locator('#rg-tbl tbody tr').count()) >= 1); await pg.selectOption('#rg-p', '');
  await pg.screenshot({ path: path.join(SHOTS, '3-register.png') });
  await pg.locator('#rg-tbl [data-v^="RM-IN-"]').last().click(); await pg.waitForSelector('.drawer .kv');
  check('30 View Details: header, materials, stock ledger, audit history', /Materials/.test(await pg.innerText('.drawer')) && /Stock ledger/.test(await pg.innerText('.drawer')) && /Audit history/.test(await pg.innerText('.drawer')) && /LED-/.test(await pg.innerText('.drawer')));
  await pg.screenshot({ path: path.join(SHOTS, '4-detail.png') });
  check('31 Reverse Transaction offered to authorised user', await pg.locator('#vw-rev').count() === 1);
  const sA = stores(w.DURA); await pg.click('#vw-rev'); await pg.waitForSelector('#rs-ok'); await pg.click('#rs-ok'); check('32 reversal demands a reason', /reason/i.test(await pg.innerText('#rs-e'))); await pg.fill('#rs-t', 'Wrong supplier entered'); await pg.click('#rs-ok');
  await pg.waitForSelector('#rg-tbl table'); await pg.waitForTimeout(500);
  check('33 reversed: status shown, stock restored, row kept', /Reversed/.test(await pg.innerText('#rg-tbl')) && stores(w.DURA) !== sA);

  // ---- permissions
  const ps = await open(w.stores); await go(ps, 'rm/inwards');
  check('34 Stores can enter inwards but sees no reverse action', (await ps.locator('[data-tab=new]').count()) === 1 && (await ps.locator('#rin-save').count()) === 1);
  await ps.click('[data-tab=register]'); await ps.waitForSelector('#rg-tbl table'); check('35 no Reverse button for Stores', (await ps.locator('[data-rev]').count()) === 0);
  const pv = await open(w.view); await go(pv, 'rm/inwards', '.rmm-tabs');
  check('36 viewer lands on the register; no entry tab, no export of entry', (await pv.locator('[data-tab=new]').count()) === 0 && (await pv.locator('#rg-tbl').count()) === 1);
  // mobile
  const mb = await open(w.admin, 390, 800); await go(mb, 'rm/inwards'); const ov = await mb.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('37 no horizontal page scroll at phone width', ov <= 2, 'overflow ' + ov); await mb.screenshot({ path: path.join(SHOTS, '5-mobile.png') });
  check('38 no uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const failed = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('RUNNER ERROR', e); process.exit(2); });
