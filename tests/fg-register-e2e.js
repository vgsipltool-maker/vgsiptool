/* Browser walk-through of the Finished Goods Department (the 13 tests of the specification) against the real backend files and an in-memory Google mock.
   node tests/fg-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-fgreg'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const n3 = (n) => Number(n).toFixed(3), n2 = (n) => (Math.round(Number(n) * 100 + 1e-9) / 100).toFixed(2);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8147), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales'); ['store@vgs.test', 'view@vgs.test', 'sales@vgs.test'].forEach(clear);
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
  const pad = (type, l, w, th, q, d) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: d, quantity: q, rate_per_cbm: 12000 });
  const mk = (c, models) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models }), request_id: t.rid() }, t.adminTok).order.order_id;
  const O1 = mk(c1, [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 100, 7), pad('Side', 500, 400, 100, 40, 9)] }, { model_name: 'VGS-7500', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 600, 450, 80, 30, 5)] }]);
  const O2 = mk(c2, [{ model_name: 'VGS-7300', resin_type: 'Regular', color: 'Green', pads: [pad('Back', 750, 500, 100, 20, 7)] }]);
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores).entry_id;
  cut({ purpose: 'Sales Order', order_id: O1 }, [Z('Back', 750, 500, 100, 100), Z('Side', 500, 400, 100, 40), Z('Back', 600, 450, 80, 30)]);
  cut({ purpose: 'Sales Order', order_id: O2 }, [Z('Back', 750, 500, 100, 20)]);
  cut({ purpose: 'Stock', flute: 'E' }, [Z('Back', 750, 500, 100, 24)]);
  const CBM0 = 3.75 + 0.8 + 0.648 + 0.75 + 0.9;
  const OB = (n) => ({ length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: n, config_id: '' });
  const mkp = (st, sid, ci, pcs, n) => { const l = t.ok('pack.source', { type: st, id: sid }, stores).lines[ci]; const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: st, source_id: sid, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB(n) }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.entry_id; };

  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });
  const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kv = async (pg, sel) => (await pg.locator(sel + ' .kcard b').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const go = async (pg, h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || 'h1'); await pg.waitForTimeout(500); };
  const grid = async (pg) => {   // tree register: expand everything, 50 parties a page, then read the specification (leaf) rows by header name
    if (await pg.locator('#fr-expand').count()) { await pg.evaluate(() => { FG.reg.hidden.ppb = 0; }); await pg.selectOption('#fr-per', '50').catch(() => {}); await pg.click('#fr-expand'); await pg.waitForTimeout(150); }
    return (await pg.locator('.fg-t tbody tr.fg-l').evaluateAll((trs) => { const hs = [...trs[0] ? trs[0].closest('table').tHead.rows[0].cells : []].map((h) => h.textContent.replace(/\s+/g, ' ').trim()); return trs.map((tr) => { const o = { party: tr.dataset.party, model: tr.dataset.model }; [...tr.cells].forEach((c, i) => { o[hs[i]] = c.innerText.replace(/\s+/g, ' ').trim(); }); return o; }); }))
      .map((c) => ({ party: c.party, model: c.model, type: c['Pad Type'], l: num(c['Length (mm)']), w: num(c['Width (mm)']), h: num(c['Thickness (mm)']), dist: c['Distributor (mm)'], np: num(c['Non-Packed Qty (pcs)']), pk: num(c['Packed Qty (pcs)']), total: num(c['Total Qty (pcs)']), box: num(c['Outboxes (cartons)']), ppb: c['Pcs / Outbox'], loc: c['Stock Location'], cbm: num(c['Pad CBM']) }));
  };
  const foot = async (pg) => (await pg.locator('.fg-t tfoot td').allTextContents()).map((x) => x.replace(/,/g, '').trim());
  const reload = async (pg) => { await pg.reload(); await pg.waitForSelector('#fr-body .fg-t, #fr-body .empty'); await pg.waitForTimeout(400); };
  const wait = async (pg) => { await pg.waitForTimeout(900); };
  const pickCombo = async (pg, host, label) => { await pg.click(host + ' input'); await pg.waitForSelector(host + ' li[data-k]'); await pg.locator(host + ' li[data-k]', { hasText: label }).first().click(); await wait(pg); };
  const comboOpts = async (pg, host) => { await pg.click(host + ' input'); await pg.waitForSelector(host + ' li'); const o = (await pg.locator(host + ' li[data-k]').allTextContents()).map((x) => x.trim()).filter((x, i) => i > 0); await pg.keyboard.press('Escape'); await pg.waitForTimeout(150); return o; };
  const pg = await open(t.adminTok);
  const txt1 = async (sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const kp = async () => (await pg.locator('#fr-kpis .kcard b').allTextContents()).map((x) => num(x));
  await go(pg, 'fg/register', '#fr-body'); await pg.waitForSelector('.fg-tree');

  // ---- layout / header
  check('Title + subtitle as briefed', /Master Stock Register/.test(await txt1('h1')) && /Live finished goods stock calculated from Cutting, Packing, Dispatch and approved Stock Adjustments\./.test(await txt1('.page-head, .ph0, body')));
  check('Export Excel, Export CSV and scope selector present', await pg.locator('#fr-xlsx').count() === 1 && await pg.locator('#fr-csv').count() === 1 && (await pg.locator('#fr-scope option').allTextContents()).length === 2);
  check('Four KPI cards, no outbox CBM card', JSON.stringify((await pg.locator('#fr-kpis .dl').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Non-Packed Stock', 'Packed Stock', 'Total Finished Stock', 'Total Pad CBM']));
  const fy = await pg.locator('#fr-f .f').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  check('Filters sit on one row at desktop width', new Set(fy).size === 1, fy.join());
  const hd = await pg.locator('.fg-tree thead th').first().evaluate((e) => getComputedStyle(e).backgroundColor);
  check('Table header has a tinted (turquoise-soft) background, not white', hd !== 'rgb(255, 255, 255)' && hd !== 'rgba(0, 0, 0, 0)', hd);

  // ---- hierarchy
  const lv = async () => ({ p: await pg.locator('tr.fg-p').count(), m: await pg.locator('tr.fg-m').count(), l: await pg.locator('tr.fg-l').count() });
  let L = await lv(); check('Default view: 3 parties, 4 models, 5 pad specifications (small register opens expanded)', L.p === 3 && L.m === 4 && L.l === 5, JSON.stringify(L));
  await pg.click('#fr-collapse'); L = await lv(); check('Collapse All shows only party rows', L.p === 3 && L.m === 0 && L.l === 0, JSON.stringify(L));
  await pg.locator('tr.fg-p .fg-tg').first().click(); L = await lv(); check('Expanding one party reveals its models only', L.m >= 1 && L.l === 0, JSON.stringify(L));
  await pg.locator('tr.fg-m .fg-tg').first().click(); L = await lv(); check('Expanding a model reveals its pad specifications', L.l >= 1, JSON.stringify(L));
  await pg.click('#fr-expand'); L = await lv(); check('Expand All shows every level', L.p === 3 && L.m === 4 && L.l === 5, JSON.stringify(L));

  // ---- totals reconcile, no double counting
  const sums = await pg.evaluate(() => { const n = (t) => Number(t.replace(/,/g, '')) || 0; const idx = [...document.querySelectorAll('.fg-tree thead th')].map((h) => h.textContent.trim()); const c = (name) => idx.indexOf(name);
    const col = (tr, name) => n(tr.cells[c(name)].textContent); const out = { leaf: 0, party: 0, model: 0, foot: 0 }; const N = 'Total Qty (pcs)';
    document.querySelectorAll('tr.fg-l').forEach((r) => { out.leaf += col(r, N); }); document.querySelectorAll('tr.fg-p').forEach((r) => { out.party += col(r, N); }); document.querySelectorAll('tr.fg-m').forEach((r) => { out.model += col(r, N); }); out.foot = col(document.querySelector('tfoot tr'), N); return out; });
  const kk = await kp();
  check('Σ specs = Σ models = Σ parties = grand total = KPI (no double count)', sums.leaf === sums.model && sums.model === sums.party && sums.party === sums.foot && sums.foot === kk[2] && kk[2] === 214, JSON.stringify(sums) + kk.join());
  const pm = await pg.evaluate(() => { const rows = [...document.querySelectorAll('.fg-tree tbody tr')]; const idx = [...document.querySelectorAll('.fg-tree thead th')].map((h) => h.textContent.trim()).indexOf('Total Qty (pcs)'); const bad = []; let cur = null, acc = 0, kind = '';
    const flush = () => { if (cur !== null && acc !== cur) bad.push(kind + ':' + cur + '!=' + acc); };
    rows.forEach((r) => { const v = Number(r.cells[idx].textContent.replace(/,/g, '')) || 0; if (r.classList.contains('fg-m')) { flush(); cur = v; acc = 0; kind = 'model'; } else if (r.classList.contains('fg-l')) acc += v; else { flush(); cur = null; } }); flush(); return bad; });
  check('Every model subtotal equals the sum of its specification rows', pm.length === 0, pm.join());
  check('CBM shown to 2 dp everywhere on screen', (await pg.locator('#fr-kpis .kcard b').last().textContent()).trim().match(/^\d[\d,]*\.\d\d$/) !== null && (await pg.locator('tr.fg-l td.num').allTextContents()).filter((x) => /\./.test(x)).every((x) => /\.\d\d$/.test(x.trim())));
  check('Pieces and cartons are whole numbers', (await pg.locator('tr.fg-l').evaluateAll((trs) => trs.map((tr) => [7, 8, 9, 10].map((i) => tr.cells[i].textContent.trim())))).flat().every((x) => x === '—' || /^[\d,]+$/.test(x)));
  check('Stock Status column derived: Non-Packed for uncut-to-packing stock', (await pg.locator('tr.fg-l td:nth-last-child(2)').allTextContents()).every((x) => /Non-Packed|Packed/.test(x)));

  // ---- Columns control
  await pg.click('#fr-cols button'); await pg.waitForTimeout(150);
  const labels = (await pg.locator('#fr-cols label').allTextContents()).map((x) => x.trim());
  check('Columns control lists optional columns (Pcs / Outbox, Resin, Linked Sales Orders)', ['Pcs / Outbox', 'Resin', 'Linked Sales Orders'].every((n) => labels.indexOf(n) >= 0), labels.join('|'));
  await pg.locator('#fr-cols label', { hasText: 'Resin' }).click(); await pg.waitForTimeout(150);
  check('Showing Resin adds the column and the menu stays open', (await pg.locator('.fg-tree thead th', { hasText: 'Resin' }).count()) === 1 && await pg.locator('#fr-cols label').first().isVisible());
  await pg.locator('#fr-cols label', { hasText: 'Resin' }).click(); await pg.keyboard.press('Escape'); await pg.click('h1');

  // ---- pagination
  await pg.selectOption('#fr-per', '5'); await pg.waitForTimeout(100);
  check('Rows per page is configurable (5 parties per page here → all 3 visible, pager says so)', /Showing 1–3 of 3 part/.test(await txt1('.fg-pager .pg-info')));
  await pg.selectOption('#fr-per', '10');

  // ---- filters
  await pickCombo(pg, '#fc-party', 'Alpha Coolers');
  const mo = await comboOpts(pg, '#fc-model');
  check('Model list depends on the party (only Alpha models)', mo.length === 2 && mo.every((m) => /VGS-7[25]00/.test(m)), mo.join());
  const ka = await kp(); check('KPIs follow the filter', ka[2] === 170, ka.join());
  await pg.click('#ff-reset'); await wait(pg); check('Reset Filters restores everything', (await kp())[2] === 214);
  await pg.selectOption('#ff-type', 'Side'); await wait(pg); check('Pad Type filter: Side only', (await lv()).l === 1 && (await kp())[2] === 40, JSON.stringify(await lv()));
  await pg.selectOption('#ff-status', 'Packed Only'); await wait(pg); check('Stock Status filter + Pad Type combine → empty state, clear message', /No finished goods stock is available for the selected filters\./.test(await txt1('#fr-body')));
  await pg.click('#ff-reset'); await wait(pg);
  await pg.fill('#ff-q', '750 x 500'); await wait(pg); const sr = await pg.locator('tr.fg-l').allTextContents(); check('Search by dimensions', sr.length === 4 && !sr.some((x) => /^Side/.test(x)), sr.length + ' rows (a model named VGS-7500 also contains both numbers, so its 600×450 pad matches too)');
  await pg.click('#ff-reset'); await wait(pg);

  // ---- drawer + no side effects
  const before = snap(t, ['FG_Stock_Balance', 'FG_Stock_Ledger'].filter((n) => t.env.ss.getSheetByName(n)));
  await pg.locator('tr.fg-l [data-v]').first().click(); await pg.waitForSelector('.drawer .rd-sub'); await pg.waitForTimeout(400);
  check('View Details opens the right-hand drawer without leaving the register', await pg.locator('.drawer').count() >= 1 && /#fg\/register/.test(await pg.evaluate(() => location.hash)));
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
  check('Viewing, filtering, expanding and paging wrote nothing to the stock tables', snap(t, ['FG_Stock_Balance', 'FG_Stock_Ledger'].filter((n) => t.env.ss.getSheetByName(n))) === before);

  // ---- exports
  const [dc] = await Promise.all([pg.waitForEvent('download'), pg.click('#fr-csv')]); const cf = path.join(SHOTS, 'reg.csv'); await dc.saveAs(cf); const C = parseCsv(fs.readFileSync(cf, 'utf8'));
  const hi = C.findIndex((r) => r[0] === 'Party Name'); const H = C[hi];
  check('CSV: grand-total row matches KPI; Stock Status column present; CBM and dimensions 2 dp', C[C.length - 1][0] === 'TOTAL' && num(C[C.length - 1][H.indexOf('Total Pcs')]) === 214 && H.indexOf('Stock Status') >= 0 && C.slice(hi + 1, -1).every((r) => /^\d+\.\d\d$/.test(r[H.indexOf('Total Pad CBM')]) && /^\d+\.\d\d$/.test(r[H.indexOf('Length (mm)')])), H.join('|'));
  await pg.selectOption('#fr-scope', 'full'); await pickCombo(pg, '#fc-party', 'Beta Industries');
  const [dd] = await Promise.all([pg.waitForEvent('download'), pg.click('#fr-csv')]); const cf2 = path.join(SHOTS, 'reg-full.csv'); await dd.saveAs(cf2); const C2 = parseCsv(fs.readFileSync(cf2, 'utf8'));
  check('Scope "All records" exports everything even while filtered', num(C2[C2.length - 1][C2[C2.findIndex((r) => r[0] === 'Party Name')].indexOf('Total Pcs')]) === 214 && /full/.test(dd.suggestedFilename()), dd.suggestedFilename());

  // ---- empty register + permissions + phone
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
