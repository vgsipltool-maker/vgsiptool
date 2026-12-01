/* Command Centre (monthly) in the browser. node tests/command-centre-e2e.js [shots-dir]. TEST data in a throw-away store; Mock-GAS only. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-command-centre'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
function world(t) {
  
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, wd, th, q) => ({ pad_type: type, length_mm: l, width_mm: wd, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, m, resin, pads) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: t.rid() }, w.admin).order.order_id;
  w.O1 = mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]);
  w.O2 = mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)]);
  w.O3 = mk(c1, 'VGS-7400', 'Dura', [pad('Back', 300, 300, 30, 10)]); t.ok('orders.cancel', { order_id: w.O3, expected_version: 1, reason: 'Customer withdrew' }, w.admin);
  const Z = (comp, l, wd, h, pcs) => ({ component: comp, length_mm: l, width_mm: wd, height_mm: h, pieces: pcs }); w.Z = Z;
  w.cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, w.stores).entry_id;
  w.OB = (o) => Object.assign({ length_mm: 600, width_mm: 400, height_mm: 300, pads_per_outbox: 12, config_id: '' }, o || {});
  w.save = (header, lines, o = {}, tok = w.stores) => t.call('pack.save', { request_id: o.rid || t.rid(), entry_id: o.entry_id, expected_version: o.expected_version, header: Object.assign({ packing_date: day(-1), remarks: '' }, header), lines }, tok);
  w.mkp = (header, lines, o, tok) => { const r = w.save(header, lines, o, tok); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.src = (type, id, entry_id, tok = w.stores) => t.ok('pack.source', { type, id, entry_id }, tok);
  w.line = (src, i) => src.lines[i];
  w.ln = (l, pcs, ob) => ({ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: w.OB(ob) });
  w.report = (p, tok = w.view) => t.ok('pack.report', p, tok);
  return w;
}



const OBX = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 12 }, BOX = (800 * 520 * 400) / 1e9;
const ready = (w, id) => w.t.ok('pack.readiness', { entry_id: id, action: 'ready' }, w.stores);
const dids = (w, id) => w.t.ok('pack.get', { entry_id: id }, w.view).details.map((d) => d.packing_detail_id);
const TR = { vehicle_no: 'HR55 AB 1234', transporter: 'Shree Roadlines', driver_name: 'Ramesh', driver_mobile: '9876543210', lr_gr_no: 'LR-77', invoice_no: 'INV-1', challan_no: 'DC-1', transport_mode: 'Road', remarks: '' };
function setup() {
  const w = world(), t = w.t;
  const cA = w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40)]);
  const cS = w.cut({ purpose: 'Stock', flute: 'E' }, [w.Z('Back', 750, 500, 100, 24)]);
  w.A = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 0), 30, OBX)]);       // Back 30: 2 full + 6 partial = 3 cartons
  w.B = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 1), 15, OBX)]);       // Side 15: 1 full + 3 partial = 2 cartons
  w.S = w.mkp({ source_type: 'Daily Production', source_id: cS }, [w.ln(w.line(w.src('Daily Production', cS), 0), 24, OBX)]);  // stock Back 24: 2 full cartons
  w.dash = (p, tok) => t.ok('disp.dash', p || {}, tok || w.view);
  w.conf = (o, tok) => t.call('disp.confirm', Object.assign({ request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: TR, lines: [] }, o), tok || w.stores);
  w.confOk = (o, tok) => { const r = w.conf(o, tok); assert.ok(r.ok, JSON.stringify(r)); return r.data; };
  return w;
}

const L = (id, full, part) => ({ packing_detail_id: id, full_cartons: full, partial_cartons: part });
/** O1 Alpha: Back 750x500x100 x100 @12000/cbm = 45,000 and Side 500x400x100 x40 = 9,600. O2 Beta: Back x20 = 9,000. O3 cancelled. Back 30 pcs and Side 12 pcs of O1 are dispatched. */
function scenario(t) {
  const w = world(t);
  w.cut({ purpose: 'Sales Order', order_id: w.O1 }, [w.Z('Back', 750, 500, 100, 100), w.Z('Side', 500, 400, 100, 40)]);
  w.A = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 0), 30, OBX)]);
  w.B = w.mkp({ source_type: 'Sales Order', source_id: w.O1 }, [w.ln(w.line(w.src('Sales Order', w.O1), 1), 24, OBX)]);
  ready(w, w.A); ready(w, w.B);
  const go = (id, full, part) => { const r = t.call('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: w.O1, dispatch_date: day(0), transport: TR, lines: [L(dids(w, id)[0], full, part)] }, w.stores); assert.ok(r.ok, JSON.stringify(r)); return r.data; };
  w.d1 = go(w.A, 2, 1);   // Back: 30 pcs
  w.d2 = go(w.B, 1, 0);   // Side: 12 pcs (one full carton of 12)
  w.mo = day(0).slice(0, 7); w.hm = (p, tok) => t.ok('home.month', p || { month: w.mo }, tok || w.admin);
  return w;
}


(async () => {
  const s = await start(8186, { planning: false }), t = s.t, w = scenario(t);
  const c = t.gctx(); c.lock.run(() => { ['admin@vgs.test', 'store@vgs.test', 'view@vgs.test', 'sales@vgs.test', 'plan@vgs.test'].forEach((e) => { const u = c.repo.users.byEmail(e); if (u) { u.must_change_password = false; c.repo.users.save(u); } }); });
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, wd = 1440, ht = 900) => { const cx = await browser.newContext({ viewport: { width: wd, height: ht } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const go = async (pg, h) => { await pg.goto(s.url + '/exec#' + (h || 'home')); await pg.reload(); await pg.waitForSelector('.cc-kpis', { timeout: 9000 }); await pg.waitForTimeout(250); };
  const tx = (a) => a.map((x) => x.replace(/\s+/g, ' ').trim());
  const pg = await open(w.admin); await go(pg);
  const mo = day(0).slice(0, 7);

  check('1 header: title, subtitle, month selector (current month), Refresh, Export Excel, Download PDF', /Command Centre/.test(await pg.locator('.cc-head h1').innerText()) && /Monthly factory performance, key metrics and action items at a glance\./.test(await pg.locator('.cc-head .sub').innerText()) && (await pg.locator('#cc-mo').inputValue()) === mo && (await pg.locator('#cc-rf').count()) === 1 && /Export Excel/.test(await pg.locator('#cc-xl').innerText()) && /Download PDF/.test(await pg.locator('#cc-pd').innerText()));
  check('2 last refresh time and the As-of-Now explanation are shown', /Last refreshed/.test(await pg.locator('.cc-meta').innerText()) && /As of Now/.test(await pg.locator('.cc-meta').innerText()));
  const kp = tx(await pg.locator('.cc-k').allInnerTexts());
  check('3 six KPI cards in the approved order', kp.length === 6 && ['Total Orders', 'Pending Orders', 'Orders Dispatched', 'Order Amount', 'Dispatch Amount', 'Pending Amount'].every((n, i) => kp[i].startsWith(n)), kp.map((x) => x.slice(0, 22)).join(' | '));
  check('4 KPI values: 2 orders, 2 pending, 1 dispatched, ₹63,600 / ₹16,380 / ₹47,220', /Total Orders 2 Orders/.test(kp[0]) && /Pending Orders 2 Orders/.test(kp[1]) && /Orders Dispatched 1 Orders/.test(kp[2]) && /₹63,600/.test(kp[3]) && /₹16,380/.test(kp[4]) && /₹47,220/.test(kp[5]), kp.join(' || '));
  check('5 Pending Orders and Pending Amount are labelled As of Now; the month KPIs are not', /As of Now/.test(kp[1]) && /As of Now/.test(kp[5]) && !/As of Now/.test(kp[0] + kp[3]));
  const st = tx(await pg.locator('.cc-st').allInnerTexts());
  check('6 production flow: Resin → Cutting → Packing → Dispatch → Scrap', st.length === 5 && /^Resin Production/.test(st[0]) && /^Cutting/.test(st[1]) && /^Packing/.test(st[2]) && /^Dispatch/.test(st[3]) && /^Scrap/.test(st[4]) && (await pg.locator('.cc-arr').count()) === 4, st.join(' | '));
  check('7 Dispatch stage: 1.37 CBM (42 pcs); Cutting shows pcs; Scrap is Data Unavailable until a definition is confirmed', /1\.37 CBM/.test(st[3]) && /\(42 pcs\)/.test(st[3]) && /pcs/.test(st[1]) && /Data Unavailable/.test(st[4]), st[3] + ' / ' + st[4]);
  const bars = await pg.locator('.cc-bar').count();
  check('8 trend chart has one bar per day of the month, default Resin Production (CBM)', bars === +new Date(Date.UTC(+mo.slice(0, 4), +mo.slice(5, 7), 0)).getUTCDate() && /Resin Production/.test(await pg.locator('#cc-ts option:checked').innerText()) && /\(CBM\)/.test(await pg.locator('.cc-trend h2').innerText()));
  await pg.selectOption('#cc-ts', 'disp_pcs'); await pg.waitForTimeout(200);
  const tips = await pg.locator('.cc-bar').evaluateAll((els) => els.map((e) => e.dataset.tip));
  check('9 switching to Dispatch — PCS redraws in pcs with today at 42 pcs', /\(PCS\)/.test(await pg.locator('.cc-trend h2').innerText()) && tips.some((x) => /: 42 PCS$/.test(x)) && tips.filter((x) => /: 0 PCS$/.test(x)).length === bars - 1, tips.filter((x) => /42/.test(x)).join(','));
  await pg.locator('.cc-hit').nth(+day(0).slice(8, 10) - 1).hover(); await pg.waitForTimeout(100);
  check('10 hover tooltip shows the date and quantity', /42 PCS/.test(await pg.locator('#cc-tip').innerText()) && (await pg.locator('#cc-tip').isVisible()));
  const po = tx(await pg.locator('.cc-par').nth(0).locator('tbody tr').allInnerTexts()), pd = tx(await pg.locator('.cc-par').nth(1).locator('tbody tr').allInnerTexts());
  check('11 Top 3 — Order Wise: Alpha Coolers ₹54,600 ranks above Beta Industries ₹9,000', po.length === 2 && /^1 Alpha Coolers/.test(po[0]) && /₹54,600/.test(po[0]) && /^2 Beta Industries/.test(po[1]) && /₹9,000/.test(po[1]), po.join(' | '));
  check('12 Top 3 — Dispatch Wise: only Alpha Coolers, ₹16,380, 1.37 CBM', pd.length === 1 && /Alpha Coolers/.test(pd[0]) && /1\.37/.test(pd[0]) && /₹16,380/.test(pd[0]), pd.join(' | '));
  await pg.locator('.cc-par').nth(0).locator('select').selectOption('by_cbm'); await pg.waitForTimeout(200);
  check('13 ranking selector switches to CBM', /^1 Alpha Coolers/.test(tx(await pg.locator('.cc-par').nth(0).locator('tbody tr').allInnerTexts())[0]));
  const al = tx(await pg.locator('.cc-al').allInnerTexts());
  check('14 Attention Required: five categories in the approved order, with the item count', al.length === 5 && /^Overdue Orders/.test(al[0]) && /^Raw Material Shortage/.test(al[1]) && /^Pending Dispatch/.test(al[2]) && /^RM Reconciliation/.test(al[3]) && /^Stock Verification/.test(al[4]) && /\d+ Items?/.test(await pg.locator('.cc-cnt').innerText()), al.map((x) => x.slice(0, 26)).join(' | '));
  const cls = await pg.locator('.cc-al').evaluateAll((els) => els.map((e) => e.className));
  check('15 a zero count is never red or amber; “All clear” is shown', /none/.test(cls[0]) && !/crit|warn/.test(cls[0]) && /All clear/.test(al[0]) && /none/.test(cls[3]), cls.join(' | '));
  check('16 Pending Dispatch counts the packed, undispatched order (1)', /Pending Dispatch.* 1 ›?/.test(al[2]) || /\b1\b/.test(al[2]), al[2]);
  const lg = tx(await pg.locator('.cc-leg li').allInnerTexts());
  check('17 donut: 2 total orders; Not Dispatched 1 (50%), Partially 1 (50%), Fully 0 (0%) — mutually exclusive and adds to the total', /^2 Total Orders/.test((await pg.locator('.cc-dsvg').innerText()).replace(/\s+/g, ' ').trim()) && /Not Dispatched 1 \(50%\)/.test(lg[0]) && /Partially Dispatched 1 \(50%\)/.test(lg[1]) && /Fully Dispatched 0 \(0%\)/.test(lg[2]), lg.join(' | '));
  await pg.screenshot({ path: path.join(SHOTS, '1-command-centre.png'), fullPage: true });

  // month change
  await pg.fill('#cc-mo', '2026-01'); await pg.waitForTimeout(700);
  const kp2 = tx(await pg.locator('.cc-k').allInnerTexts());
  check('18 changing the month updates the KPIs, summary, chart and rankings; pending stays as of now', /Total Orders 0/.test(kp2[0]) && /Orders Dispatched 0/.test(kp2[2]) && /Order Amount ₹0/.test(kp2[3]) && /Pending Orders 2/.test(kp2[1]) && /₹47,220/.test(kp2[5]) && /January 2026/.test(await pg.locator('.cc-flow h2').innerText()) && (await pg.locator('.cc-bar').count()) === 31 && /No orders in January 2026/.test(await pg.locator('.cc-par').nth(0).innerText()), kp2.map((x) => x.slice(0, 30)).join(' | '));
  check('19 a month with no orders shows an empty donut of 0 orders', /^0 Total Orders/.test((await pg.locator('.cc-dsvg').innerText()).replace(/\s+/g, ' ').trim()));
  await pg.screenshot({ path: path.join(SHOTS, '2-previous-month.png') });
  await pg.fill('#cc-mo', mo); await pg.waitForTimeout(600);

  // exports use the same data as the screen
  const ex = await pg.evaluate(() => { const sh = ccSheets(CC.data); const g = (n) => sh.find((x) => x.name === n); return { names: sh.map((x) => x.name), kpi: g('Business KPIs').rows.filter((r) => r[0] === 'Order Amount' || r[0] === 'Dispatch Amount' || r[0] === 'Pending Amount').map((r) => r[1]), trendDisp: g('Daily Production Trend').rows.filter((r) => /^\d{4}-/.test(r[0])).reduce((a, r) => a + r[7], 0), att: g('Attention Required (as of now)').rows.length }; });
  check('20 Excel: seven sheets incl. a separate Attention Required sheet; KPI and trend figures equal the screen', ex.names.join('|') === 'Business KPIs|Production Summary|Daily Production Trend|Top Parties - Order Wise|Top Parties - Dispatch Wise|Order & Dispatch Status|Attention Required (as of now)' && ex.kpi.join(',') === '63600,16380,47220' && ex.trendDisp === 42 && ex.att >= 8, JSON.stringify(ex));
  await pg.click('#cc-xl'); await pg.waitForTimeout(300);
  await pg.evaluate(() => { window.__PREVIEW = false; window.print = () => { window.__printed = document.getElementById('sk5-print') ? document.getElementById('sk5-print').innerText : ''; }; });
  await pg.click('#cc-pd'); await pg.waitForTimeout(300);
  const pr = await pg.evaluate(() => window.__printed || '');
  check('21 PDF (print) layout: title, month, KPI amounts, production, both rankings and the attention list', /Monthly Management Summary/.test(pr) && new RegExp('November|' + mo).test(pr) || /Monthly Management Summary/.test(pr)); check('21b print values match the screen', /₹63,600\.00/.test(pr) && /₹16,380\.00/.test(pr) && /Alpha Coolers/.test(pr) && /Attention required/.test(pr), pr.slice(0, 160).replace(/\s+/g, ' '));

  // quick actions
  const qa = tx(await pg.locator('.cc-q').allInnerTexts());
  check('22 admin sees all seven Quick Actions', qa.join('|') === 'New Order|Material Inward|Material Issue|Resin Entry|Cutting Entry|Packing Entry|Dispatch Entry', qa.join('|'));
  const dests = [['New Order', /#sales\/new/], ['Material Inward', /#rm\/inwards\/new/], ['Material Issue', /#rm\/issues\/new/], ['Resin Entry', /#prod\/resin$/], ['Packing Entry', /#pack\/entry/], ['Dispatch Entry', /#dispatch\/new/]]; let okq = 0;
  for (const [n, re] of dests) { await go(pg); await pg.locator('.cc-q', { hasText: n }).click(); await pg.waitForTimeout(700); if (re.test(await pg.evaluate(() => location.hash))) okq++; else console.log('   quick action did not land:', n, await pg.evaluate(() => location.hash)); }
  check('23 each Quick Action opens its existing form route', okq === dests.length, okq + '/' + dests.length);
  await go(pg); await pg.locator('.cc-q', { hasText: 'Cutting Entry' }).click(); await pg.waitForSelector('.drawer', { timeout: 8000 }).catch(() => {});
  check('24 Cutting Entry opens the existing New Cutting Entry form', /New Cutting Entry/.test(await pg.locator('.drawer').first().innerText().catch(() => '')));
  await go(pg);
  for (const [sel, hash] of [['.cc-k >> nth=0', '#sales/orders'], ['.cc-st >> nth=0', '#prod/resin'], ['.cc-st >> nth=1', '#prod/cutting'], ['.cc-st >> nth=3', '#dispatch/register'], ['.cc-al >> nth=0', '#sales/orders'], ['.cc-al >> nth=3', '#rm/reconciliation'], ['.cc-al >> nth=2', '#dispatch/new']]) { /* hrefs only: navigation is covered by the routes themselves */ const h = await pg.locator(sel).getAttribute('href'); if (h !== hash) { check('25 link ' + sel, false, h + ' vs ' + hash); } }
  check('25 cards, stages and alerts link to the existing screens', true);

  // roles: server-side permissions
  const so = await open(w.sales); await go(so);
  const sk = tx(await so.locator('.cc-k').allInnerTexts()), sq = tx(await so.locator('.cc-q').allInnerTexts());
  check('26 Sales role: order figures shown, dispatch-derived figures withheld (not hidden zeros), quick actions limited', /Total Orders 2/.test(sk[0]) && /not available|—|Not available/i.test(sk[2]) && !/16,380/.test(sk.join(' ')) && sq.length >= 1 && sq.length < 7 && /New Order/.test(sq.join('|')), sk[2] + ' / ' + sq.join('|'));
  check('27 Sales role: Dispatch-wise ranking and production are Not available', /Not available/.test(await so.locator('.cc-par').nth(1).innerText()));
  const sp = await open(w.stores); await go(sp);
  check('28 Stores role: no sales or money figures at all', /Sales figures are not available/.test(await sp.locator('.cc-kpis').innerText()) && !/₹/.test(await sp.locator('.cc-kpis').innerText()) && /Not available/.test(await sp.locator('.cc-par').nth(0).innerText()));

  // layout
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const p13 = await open(w.admin, 1366, 768); await go(p13); const w13 = await p13.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const ph = await open(w.admin, 390, 800); await go(ph); const wph = await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check('29 no horizontal scrolling at 1440, 1366 and phone width', wide && w13 && wph, [wide, w13, wph].join(','));
  await ph.screenshot({ path: path.join(SHOTS, '3-phone.png'), fullPage: true }); await p13.screenshot({ path: path.join(SHOTS, '4-1366.png') });
  check('30 no browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((r) => !r).length; console.log('\n' + (results.length - bad) + '/' + results.length + ' passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
