/* Browser checks for the Daily Packing Entry redesign (3 stages, outbox groups, drafts, revalidation, stock conversion once, leave guard, layout).
   node tests/packing-redesign-e2e.js [screenshot-dir]. TEST data in a throw-away store; real backend files. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-packing-redesign'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));

(async () => {
  const s = await start(8199), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer');
  ['store@vgs.test', 'view@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' });
  const P = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const O1 = t.ok('orders.create', { order: orderPayload(c1.customer_id, { models: [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [P('Back', 750, 500, 100, 100), P('Side', 500, 400, 100, 40)] }] }), request_id: t.rid() }, t.adminTok).order.order_id;
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const seed = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-1), purpose: 'Stock', order_id: '', flute: 'E', remarks: '' }, hd), sizes }, stores).entry_id;
  const C1 = seed({ purpose: 'Sales Order', order_id: O1, flute: 'EB' }, [Z('Back', 750, 500, 100, 40), Z('Side', 500, 400, 100, 10)]);
  const C2 = seed({ purpose: 'Stock', flute: 'B', cutting_date: day(-2) }, [Z('Back', 1200, 600, 50, 10)]);
  const OTHER = ['Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Resin_Production_Entries', 'Cutting_Entries', 'Cutting_Entry_Sizes'].filter((n) => { try { t.sheet(n); return true; } catch (e) { return false; } });
  const nEnt = () => t.sheet('Packing_Entries').grid.length - 1;
  const H = () => t.sheet('Packing_Entries').grid[0];
  const ent = (id) => { const g = t.sheet('Packing_Entries').grid, r = g.slice(1).find((x) => x[0] === id); return r ? Object.fromEntries(g[0].map((h, i) => [h, r[i]])) : null; };
  const alloc = (id) => t.sheet('Packing_Source_Allocations').grid.slice(1).filter((r) => !id || r[1] === id).reduce((a, r) => a + Number(r[4]), 0);
  const api = (m, p, tok) => t.ok(m, p, tok || stores);
  const avail = (type, id) => api('pack.source', { type, id }).lines.reduce((n, l) => n + l.available_pcs, 0);
  const rep = () => api('pack.report', { mode: 'all' }).kpi;

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const goEntry = async (pg, hash) => { await pg.goto(s.url + '/exec#' + (hash || 'pack/entry')); await pg.reload(); await pg.waitForSelector('#pe-s1 #pe-tabs'); await pg.waitForTimeout(300); };
  const pick = async (pg, id) => { await pg.click('#pe-sq'); await pg.waitForSelector('#pe-slist .cut-opt'); await pg.locator('#pe-slist .cut-opt', { hasText: id }).first().click(); await pg.waitForSelector('#pe-s2 table.pkx-t'); await pg.waitForTimeout(200); };
  const fillRow = async (pg, k, v) => { for (const [f, x] of Object.entries(v)) { await pg.fill('[data-lp="lines[' + k + '].' + f + '"]', String(x)); } await pg.waitForTimeout(100); };
  const cards = async (pg) => (await pg.locator('#pe-s3 .pkx-k4 .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());

  const sp = await open(stores);
  const beforeOther = snap(t, OTHER);

  // ---- the form does not open by itself ----
  await sp.goto(s.url + '/exec#pack/dashboard'); await sp.waitForSelector('.cut-kpis .kcard'); await sp.waitForTimeout(300);
  check('Opening the Packing Dashboard never opens the entry form', (await sp.locator('#pe-s1').count()) === 0 && (await sp.locator('.drawer').count()) === 0);
  await sp.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>sp.click('#ng-pack a[href="#pack/entry"]')); await sp.waitForSelector('#pe-s1'); await sp.waitForTimeout(200);
  await sp.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>sp.click('#ng-pack a[href="#pack/dashboard"]')); await sp.waitForSelector('.cut-kpis .kcard'); await sp.waitForTimeout(200);
  check('Going back to the dashboard from the sidebar shows the dashboard, not the form', /Packing Dashboard/.test(await txt(sp, 'h1')) && (await sp.locator('#pe-s1').count()) === 0);

  // ---- Sales Order source, groups, draft ----
  await goEntry(sp); await sp.click('#pe-tabs [data-t="Sales Order"]'); await sp.waitForTimeout(150);
  await pick(sp, O1);
  const auto = (await sp.locator('#pe-s1 .prr-auto').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('Sales Order source auto-fills party, model, pad types and available quantity (only cut pieces: 50, not the 140 ordered)', /Alpha Coolers/.test(auto[0]) && /VGS-7200/.test(auto[1]) && /Back/.test(auto[3]) && /Side/.test(auto[3]) && /\b50\b/.test(auto[5]), auto.join(' | '));
  const r0 = await sp.locator('#pe-s2 tbody tr').nth(0).locator('td').allTextContents();
  check('Row shows ordered 100 beside only 40 available for the Back pad', /^40/.test(r0[4].replace(/\s+/g, ' ').trim()) && /ordered 100/.test(r0[4].replace(/\s+/g, ' ')), r0[4].replace(/\s+/g, ' '));
  await sp.click('[data-addg="0"]'); await sp.waitForTimeout(150);
  await fillRow(sp, 0, { packed_pcs: 20, 'outbox.length_mm': 800, 'outbox.width_mm': 520, 'outbox.height_mm': 400, 'outbox.pads_per_outbox': 12 });
  await fillRow(sp, 1, { packed_pcs: 10, 'outbox.length_mm': 500, 'outbox.width_mm': 400, 'outbox.height_mm': 300, 'outbox.pads_per_outbox': 5 });
  const g0 = await sp.locator('#pe-s2 tbody tr').count();
  check('One pad size split over two carton sizes: two outbox groups on the same spec, 30 of 40 pieces (partial packing)', g0 === 3);
  const c = await cards(sp);
  check('Cards: 30 pads; pad CBM 1.13 (0.75×0.5×0.1×30); outboxes 4 (2+2); outbox CBM 0.45 (0.8×0.52×0.4×2 + 0.5×0.4×0.3×2)', c[0] === '30' && c[1] === '1.13' && c[2] === '4' && c[3] === '0.45', c.join('/'));
  check('Pad CBM and outbox CBM are independent per group (group 1 pad 0.75 / outbox 0.33; group 2 pad 0.38 / outbox 0.12)', (await txt(sp, '#pk-pc0-0')) === '0.75' && (await txt(sp, '#pk-oc0-0')) === '0.33' && (await txt(sp, '#pk-pc0-1')) === '0.38' && (await txt(sp, '#pk-oc0-1')) === '0.12', [await txt(sp, '#pk-pc0-0'), await txt(sp, '#pk-oc0-0'), await txt(sp, '#pk-pc0-1'), await txt(sp, '#pk-oc0-1')].join('/'));
  const imp = (await sp.locator('.pkx-impt tr').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  check('Stock Impact: before 50, packing 30, after 20, packed +30 / 4 cartons', /50/.test(imp[0]) && /30/.test(imp[1]) && /20/.test(imp[2]) && /30/.test(imp[3]) && /4 cartons/.test(imp[3]), imp.join(' | '));
  await fillRow(sp, 1, { packed_pcs: 25 });
  check('Groups share one pool: 20 + 25 > 40 is flagged on the group (“Only 20 left”)', /Only 20 left/.test(await txt(sp, '#pk-o0-1')));
  await fillRow(sp, 1, { packed_pcs: 10 });
  await sp.fill('#f-remarks', 'Draft check');
  const pre = snap(t, OTHER);
  await sp.click('#pe-draft'); await sp.waitForTimeout(700);
  const D = t.sheet('Packing_Entries').grid[1][0];
  check('Save Draft stores a Draft with 30 pieces and keeps the page open', nEnt() === 1 && ent(D).status === 'Draft' && Number(ent(D).total_pcs) === 30 && (await sp.locator('#pe-s2 table.pkx-t').count()) === 1);
  check('Draft changes no stock anywhere: no allocation, source still 40+10, dashboard, order status and readiness unchanged', alloc() === 0 && avail('Sales Order', O1) === 50 && rep().pads === 0 && api('pack.orders', {}).rows.every((r) => r.packed_pcs === 0) && api('pack.ready.list', {}).rows.length === 0 && snap(t, OTHER) === pre, [alloc(), avail('Sales Order', O1), rep().pads, api('pack.orders', {}).rows.map((r) => r.packed_pcs).join(), api('pack.ready.list', {}).rows.length, snap(t, OTHER) === pre].join('/'));
  // reopen from the Drafts menu
  await goEntry(sp); await sp.click('#pe-drafts'); await sp.waitForSelector('#pe-drafts-m a');
  check('Drafts menu lists the saved draft', (await txt(sp, '#pe-drafts-m')).indexOf(D) >= 0);
  await sp.click('#pe-drafts-m a'); await sp.waitForSelector('#pe-s2 table.pkx-t'); await sp.waitForTimeout(400);
  check('Opening the draft restores both groups with their carton sizes and the remarks', (await sp.locator('#pe-s2 tbody tr').count()) === 3 && (await sp.inputValue('[data-lp="lines[1].outbox.pads_per_outbox"]')) === '5' && (await sp.inputValue('#f-remarks')) === 'Draft check');
  await shot(sp, '01-draft-open');
  // ---- revalidation at submit: someone else takes the pieces first ----
  const src = api('pack.source', { type: 'Sales Order', id: O1 });
  const back = src.lines.find((l) => l.component === 'Back');
  const other = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(0), source_type: 'Sales Order', source_id: O1, remarks: 'Other operator' }, lines: [{ source_line_id: back.source_line_id, packed_pcs: 30, outbox: { length_mm: 600, width_mm: 400, height_mm: 300, pads_per_outbox: 10 } }] }, stores);
  check('(set-up) another operator packs 30 of the Back pieces first', other.ok && alloc() === 30, JSON.stringify(other.error || ''));
  await sp.click('#pe-save'); await sp.waitForSelector('#cd-ok'); await sp.click('#cd-ok'); await sp.waitForTimeout(800);
  check('Submit revalidates: refused with a clear message, the draft stays a draft, nothing is deducted for it', ent(D).status === 'Draft' && alloc(D) === 0 && alloc() === 30 && (await sp.locator('#pe-newid').count()) === 0 && (/available|left|only/i.test(await txt(sp, '#pe-sum, .err, .pkx-e'))), await txt(sp, '#pe-sum'));
  await shot(sp, '02-revalidation');
  await fillRow(sp, 0, { packed_pcs: 5 }); await fillRow(sp, 1, { packed_pcs: 5 });
  await sp.click('#pe-save'); await sp.waitForSelector('#cd-ok'); await sp.waitForTimeout(100);
  const sumTxt = await txt(sp, '.modal, .dialog, #cd-ok');
  await sp.click('#cd-ok'); await sp.waitForSelector('#pe-newid', { timeout: 6000 }); await sp.waitForTimeout(300);
  check('The same draft is submitted (same Entry ID, no new row), exactly once: allocations 30 + 10 = 40', nEnt() === 2 && ent(D).status === 'Packed' && alloc(D) === 10 && alloc() === 40 && ent(D).submitted_at, 'alloc ' + alloc());
  check('Success screen shows that Entry ID with View and Back to Dashboard', (await txt(sp, '#pe-newid')) === D && (await sp.locator('#ok-view').count()) === 1 && (await sp.locator('#ok-dash').count()) === 1);
  await shot(sp, '03-success');
  await sp.click('#ok-view'); await sp.waitForSelector('.drawer table'); await sp.waitForTimeout(250);
  check('View opens the saved entry with its audit history (draft saved, then submitted)', (await txt(sp, '.drawer')).indexOf(D) >= 0 && /Draft|PAK_DRAFT/.test(await txt(sp, '.drawer')) && /Submit|PAK_SUBMIT|Packed/.test(await txt(sp, '.drawer')));
  await sp.keyboard.press('Escape'); await sp.waitForTimeout(300);
  // refresh / reopen of a submitted entry never double-deducts
  await goEntry(sp, 'pack/entry/' + D);
  check('Reopening the submitted entry shows it locked to its source with “Save Changes”, not a second submit', /Save Changes/.test(await txt(sp, '#pe-save')) && (await sp.locator('#pe-draft').count()) === 0);
  await sp.click('#pe-save'); await sp.waitForTimeout(500); if (await sp.locator('#cd-ok').count()) { await sp.click('#cd-ok'); await sp.waitForTimeout(700); }
  check('Saving it again unchanged keeps the stock at 40 (no double reduction)', alloc() === 40 && alloc(D) === 10 && nEnt() === 2);
  check('Dashboard, order-wise status and readiness now include the submitted entry (and only it)', rep().pads === 40 && api('pack.orders', {}).rows.find((r) => r.order_id === O1).packed_pcs === 40 && api('pack.ready.list', {}).rows.length === 2 && avail('Sales Order', O1) === 10);
  check('Nothing else was touched: orders, resin and cutting records are identical', snap(t, OTHER) === beforeOther);

  // ---- leave guard ----
  await goEntry(sp); await pick(sp, C2); await fillRow(sp, 0, { packed_pcs: 3 });
  await sp.evaluate(()=>document.querySelectorAll('.nav-group').forEach(g=>g.classList.add('open'))).then(()=>sp.click('#ng-pack a[href="#pack/dashboard"]')); await sp.waitForSelector('#cd-ok'); await sp.waitForTimeout(150);
  check('Leaving with unsaved pieces asks first and stays on the form', (await sp.locator('#pe-s1').count()) === 1 && /Packing Entry|Daily Packing/.test(await txt(sp, 'h1')));
  await sp.click('[data-close]'); await sp.waitForTimeout(250);
  check('Choosing to stay keeps the typed pieces', (await sp.inputValue('[data-lp="lines[0].packed_pcs"]')) === '3' && (await sp.locator('#cd-ok').count()) === 0);
  await sp.click('#pe-cancel'); await sp.waitForSelector('#cd-ok'); await sp.click('#cd-ok'); await sp.waitForSelector('.cut-kpis .kcard'); await sp.waitForTimeout(250);
  check('Cancel asks first, then returns to the dashboard; nothing saved', /Packing Dashboard/.test(await txt(sp, 'h1')) && nEnt() === 2);

  // ---- daily production, several sizes, partial ----
  await goEntry(sp); await pick(sp, C1);
  check('Daily Production source lists only what is still left: Back is fully packed and gone, Side has 10', (await sp.locator('#pe-s2 tbody tr').count()) === 1 && (await txt(sp, '#pe-s2 tbody tr td:nth-child(2)')) === 'Side');
  await fillRow(sp, 0, { packed_pcs: 7, 'outbox.length_mm': 500, 'outbox.width_mm': 300, 'outbox.height_mm': 200, 'outbox.pads_per_outbox': 3 });
  const c2 = await cards(sp);
  check('Partial packing of one size: 7 of 10 pads, 3 outboxes (2 full + 1 partial)', c2[0] === '7' && c2[2] === '3' && /2 full \+ 1 partial \(1 pads\)/.test(await txt(sp, '#pk-fp0-0')), c2.join('/') + ' ' + await txt(sp, '#pk-fp0-0'));
  await sp.click('#pe-save'); await sp.waitForSelector('#cd-ok'); await sp.click('#cd-ok'); await sp.waitForSelector('#pe-newid', { timeout: 6000 });
  check('Submitted straight from a fresh form (no draft step): new Packed entry, allocations 47', nEnt() === 3 && alloc() === 47);
  await sp.click('#ok-dash'); await sp.waitForSelector('.cut-kpis .kcard');

  // ---- viewer ----
  const vp = await open(view); await vp.goto(s.url + '/exec#pack/entry'); await vp.waitForSelector('.banner.warn');
  check('A view-only user cannot record packing', /cannot record it/.test(await txt(vp, '.banner.warn')) && (await vp.locator('#pe-save').count()) === 0);

  // ---- layout: alignment, desktop, mobile ----
  await goEntry(sp); await pick(sp, C2); await fillRow(sp, 0, { packed_pcs: 6 });
  const al = await sp.evaluate(() => { const ths = [...document.querySelectorAll('#pe-s2 thead th')]; const tds = [...document.querySelectorAll('#pe-s2 tbody tr:first-child td')]; return ths.map((th, i) => { const a = th.getBoundingClientRect(), b = tds[i].getBoundingClientRect(); return Math.abs(a.left - b.left) < 2 && Math.abs(a.right - b.right) < 2; }); });
  check('Every header cell lines up with its column cells', al.length === 15 && al.every(Boolean), JSON.stringify(al));
  const inb = await sp.evaluate(() => [...document.querySelectorAll('#pe-s2 tbody tr:first-child input')].every((i) => { const a = i.getBoundingClientRect(), b = i.closest('td').getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1; }));
  check('Inputs stay inside their cells (nothing clipped or overlapping)', inb);
  check('Numeric columns are right-aligned', await sp.evaluate(() => ['4', '5', '7', '8', '12', '13'].every((i) => getComputedStyle(document.querySelectorAll('#pe-s2 thead th')[+i]).textAlign === 'right')));
  check('Action bar stays visible at the bottom of the screen', await sp.evaluate(() => { const b = document.querySelector('#pe-bar').getBoundingClientRect(); return b.bottom <= window.innerHeight + 1 && b.top > window.innerHeight - 140; }));
  await shot(sp, '04-desktop');
  await sp.setViewportSize({ width: 820, height: 900 }); await sp.waitForTimeout(250);
  check('Tablet: no horizontal page scroll', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await sp.setViewportSize({ width: 390, height: 800 }); await sp.waitForTimeout(300);
  check('Phone: no horizontal page scroll', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('Phone: each pad row is a labelled card (cells carry their column name; the header row is hidden)', await sp.evaluate(() => { const td = document.querySelector('#pe-s2 tbody tr td[data-label="Pack Quantity"]'); return !!td && getComputedStyle(document.querySelector('#pe-s2 thead')).display === 'none' || getComputedStyle(document.querySelector('#pe-s2 thead')).position === 'absolute'; }));
  check('Phone: steps, cards and action bar fit the screen width', await sp.evaluate(() => ['#pk-steps', '#pe-s3', '#pe-bar'].every((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.left >= -1; })));
  await shot(sp, '05-phone');
  check('No uncaught browser errors during the run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
  function shot(pg, n) { return pg.screenshot({ path: path.join(SHOTS, n + '.png') }); }
})().catch((e) => { console.error(e); process.exit(2); });
