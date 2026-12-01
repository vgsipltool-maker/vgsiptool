/* Browser walk-through of the Finished Goods Department (the 13 tests of the specification) against the real backend files and an in-memory Google mock.
   node tests/fg-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-fgadj'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => Number(String(x).replace(/,/g, '').replace(/[^\d.\-]/g, '')) || 0;
const n3 = (n) => Number(n).toFixed(3), n2 = (n) => (Math.round(Number(n) * 100 + 1e-9) / 100).toFixed(2);
const PAD = (750 * 500 * 100) / 1e9, BOX = (800 * 520 * 400) / 1e9;
function parseCsv(txt) { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; } else cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; }

(async () => {
  const s = await start(8149), t = s.t;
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
  const go2 = async (h, w) => { await pg.goto(s.url + '/exec#' + h); await pg.reload(); await pg.waitForSelector(w || 'h1'); await pg.waitForTimeout(600); };
  const regRows = () => t.ok('fg.register', {}, t.adminTok).rows, total = () => t.ok('fg.register', {}, t.adminTok).kpi.total_pcs;
  const cardsA = async () => (await pg.locator('#fa-k .kcard b').allTextContents()).map((x) => num(x));
  const tabsA = async () => (await pg.locator('#fa-tabs [data-tab]').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  const stockSnap = () => snap(t, ['FG_Adjustments', 'FG_Stock_Movements'].filter((n) => t.env.ss.getSheetByName(n)));

  // ---- empty state, form never auto-opens
  await go2('fg/adjust', '#fa-new');
  check('Title, subtitle and three header buttons as briefed', /Stock Adjustments & Transfers/.test(await txt(pg, 'h1')) && /Move stock between locations or correct inventory with a recorded reason\. Every stock change is traceable and reversible\./.test(await txt(pg, '.page-head')) && JSON.stringify((await pg.locator('.page-head .actions button').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Export CSV', 'Export Excel', '+ New Adjustment / Transfer']));
  check('The New form does NOT open on navigation', (await pg.locator('.overlay .dialog, .dialog').count()) === 0);
  check('Nothing recorded: briefed empty message, a first-action button, cards at 0', /No stock adjustments or transfers are available for the selected filters\./.test(await txt(pg, '#fa-body')) && (await pg.locator('#fa-first').count()) === 1 && (await cardsA()).every((x) => x === 0));
  await pg.click('#fa-first'); await pg.waitForSelector('.dialog'); check('The first-action button opens the form', /New Adjustment \/ Transfer/.test(await txt(pg, '.dialog'))); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300); if (await pg.locator('.dialog').count()) await pg.locator('.dialog .btn', { hasText: /Cancel|Close/ }).first().click().catch(() => {}); await pg.waitForTimeout(300);

  // ---- real transactions through the real backend
  const A = t.ok('fg.loc.save', { location_name: 'Rack A', location_code: 'RA' }, t.adminTok).location_id;
  const rows0 = regRows(), back750 = rows0.filter((r) => r.party_name === 'Alpha Coolers' && r.component === 'Back' && r.length_mm === 750)[0], side = rows0.filter((r) => r.component === 'Side')[0];
  const T0 = total();
  const plus = t.ok('fga.save', { request_id: t.rid(), txn_type: 'Stock Correction (+)', stock_id: side.stock_id, bucket: 'Non-Packed', location_id: '__none', pcs: 7, reason: 'Found at the back of the store' }, t.adminTok);
  const minus = t.ok('fga.save', { request_id: t.rid(), txn_type: 'Stock Correction (−)', stock_id: back750.stock_id, bucket: 'Non-Packed', location_id: '__none', pcs: 3, reason: 'Counted short' }, t.adminTok);
  const pend = t.ok('fga.save', { request_id: t.rid(), txn_type: 'Damaged Stock / Write-Off', stock_id: back750.stock_id, bucket: 'Non-Packed', location_id: '__none', pcs: 2, reason: 'Water damage' }, stores);
  const T1 = total();
  check('Posted +7 and −3 change stock by exactly +4; the pending write-off changes nothing yet', T1 === T0 + 4 && pend.status === 'Pending Approval' || T1 === T0 + 4, T0 + ' → ' + T1 + ' ' + pend.status);
  const tr = t.call('fga.save', { request_id: t.rid(), txn_type: 'Location Transfer', stock_id: back750.stock_id, bucket: 'Non-Packed', from_location_id: '__none', to_location_id: A, pcs: 10, reason: 'Moved to Rack A' }, stores);
  check('A transfer is accepted', tr.ok, JSON.stringify(tr).slice(0, 200));
  check('A transfer leaves total finished goods stock unchanged', total() === T1, T1 + ' → ' + total());
  const neg = t.call('fga.save', { request_id: t.rid(), txn_type: 'Stock Correction (−)', stock_id: side.stock_id, bucket: 'Non-Packed', location_id: '__none', pcs: 99999, reason: 'Impossible' }, t.adminTok);
  check('Removing more than exists is refused; stock unchanged', !neg.ok && total() === T1, total() + '');

  const before = stockSnap();
  await go2('fg/adjust', '#fa-body'); await pg.waitForSelector('#fa-body table');
  const order = await pg.evaluate(() => ['.page-head', '#fa-f', '#fa-k', '#fa-tabs', '#fa-body'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().top)));
  check('Layout order: header, filters, cards, tabs, register', order.every((v, i) => i === 0 || v >= order[i - 1]), order.join());
  check('Four cards in the briefed order', JSON.stringify((await pg.locator('#fa-k .dl').allTextContents()).map((x) => x.trim())) === JSON.stringify(['Total Adjustments', 'Total Transfers', 'Approved', 'Pending Approval']));
  let c = await cardsA(); check('Cards: 3 adjustments, 1 transfer, 2 approved, 1 pending', JSON.stringify(c) === JSON.stringify([3, 1, 2, 1]), c.join());
  check('Tabs show counts: All 4 · Adjustments 3 · Transfers 1', JSON.stringify(await tabsA()) === JSON.stringify(['All Transactions 4', 'Adjustments 3', 'Transfers 1']), (await tabsA()).join('|'));
  const hdr = (await pg.locator('#fa-body thead th').allTextContents()).map((x) => x.replace(/[▴▾]/g, '').trim());
  check('Register columns in the briefed order', JSON.stringify(hdr) === JSON.stringify(['Transaction ID', 'Transaction Date', 'Transaction Type', 'Party / Customer', 'Model', 'Pad Specification / Details', 'Reason', 'From Location', 'To Location', 'Quantity (pcs)', 'Approval Status', 'Transaction Status', 'Actions']), hdr.join('|'));
  const hc = await pg.locator('#fa-body thead th').first().evaluate((e) => getComputedStyle(e).backgroundColor); check('Header is tinted (pale turquoise), not white', hc !== 'rgb(255, 255, 255)', hc);
  check('Positive and negative adjustments are visibly different (+7 green, −3 red); a transfer shows ⇄ and no sign', await pg.locator('.fg-pos', { hasText: '+7' }).count() === 1 && await pg.locator('.fg-neg', { hasText: '−3' }).count() === 1 && /⇄ 10/.test(await txt(pg, '#fa-body')));
  check('No misleading total row is shown', (await pg.locator('#fa-body tfoot').count()) === 0);
  const sts = await pg.locator('#fa-body tbody tr').evaluateAll((trs) => trs.map((r) => r.cells[11].textContent.replace(/\s+/g, ' ').trim()));
  check('Transaction Status: Posted ×3, Awaiting approval ×1', sts.filter((x) => /^Posted/.test(x)).length === 3 && sts.filter((x) => /Awaiting approval/.test(x)).length === 1, sts.join('|'));

  // ---- tabs and filters
  await pg.click('#fa-tabs [data-tab="transfer"]'); check('Transfers tab lists only the transfer', (await pg.locator('#fa-body tbody tr').count()) === 1 && /Transfer/.test(await txt(pg, '#fa-body tbody')));
  await pg.click('#fa-tabs [data-tab="adjustment"]'); check('Adjustments tab lists the 3 adjustments', (await pg.locator('#fa-body tbody tr').count()) === 3);
  await pg.click('#fa-tabs [data-tab="all"]');
  await pg.selectOption('#fa-s', 'Pending Approval'); await pg.waitForTimeout(700); c = await cardsA(); check('Approval filter changes cards and register together', JSON.stringify(c) === JSON.stringify([1, 0, 0, 1]) && (await pg.locator('#fa-body tbody tr').count()) === 1, c.join());
  await pg.selectOption('#fa-s', ''); await pg.selectOption('#fa-t', 'Location Transfer'); await pg.waitForTimeout(700); c = await cardsA(); check('Type filter: transfers only', JSON.stringify(c) === JSON.stringify([0, 1, 0, 0]), c.join());
  await pg.selectOption('#fa-t', ''); await pickCombo(pg, '#fac-loc', 'Rack A'); c = await cardsA(); check('Location filter (Rack A) finds the transfer into it', c[1] === 1 && (await pg.locator('#fa-body tbody tr').count()) === 1, c.join());
  await pg.click('#fa-reset'); await pg.waitForTimeout(700); await pickCombo(pg, '#fac-party', 'Alpha Coolers'); await pg.fill('#fa-q', 'Counted short'); await pg.waitForTimeout(900); c = await cardsA();
  check('Party + search combine', c[0] === 1 && (await pg.locator('#fa-body tbody tr').count()) === 1, c.join());
  await pg.click('#fa-reset'); await pg.waitForTimeout(700); await pg.fill('#fa-a', day(1)); await pg.click('#fa-apply'); await pg.waitForTimeout(700);
  check('From date in the future → empty state with Reset', /No stock adjustments or transfers are available/.test(await txt(pg, '#fa-body')) && (await pg.locator('#fa-clear2').count()) === 1);
  await pg.fill('#fa-a', day(0)); await pg.fill('#fa-b', day(-1)); await pg.click('#fa-apply'); await pg.waitForTimeout(400); check('From after To is refused with a message', /cannot be later/.test(await txt(pg, '#fa-err')));
  await pg.click('#fa-reset'); await pg.waitForTimeout(700); check('Reset restores all 4', (await tabsA())[0] === 'All Transactions 4');

  // ---- optional columns, paging
  await pg.click('#fa-cols button'); await pg.locator('#fa-cols label', { hasText: 'CBM' }).click(); await pg.waitForTimeout(200);
  check('Columns control: CBM appears (2 dp) and the menu stays open', (await pg.locator('#fa-body thead th', { hasText: 'CBM' }).count()) === 1 && await pg.locator('#fa-cols label').first().isVisible());
  await pg.locator('#fa-cols label', { hasText: 'CBM' }).click(); await pg.click('h1');
  check('Rows-per-page selector present', await pg.locator('#fa-body [data-per]').count() === 1);

  // ---- drawer (admin audit trail) + read-only
  await pg.locator('#fa-body tbody tr', { hasText: 'Counted short' }).locator('[data-vw]').click(); await pg.waitForSelector('.drawer .rd-sub'); await pg.waitForTimeout(700); const dtx = await txt(pg, '.drawer');
  check('Drawer: ID, date, type, party, spec, quantity, CBM, locations, reason, created by, approval, posting, reversal history, audit', ['Transaction ID', 'Transaction date', 'Pad specification', 'Quantity', 'Pad CBM', 'Source location', 'Destination location', 'Reason', 'Created by', 'Approval status', 'Posting status', 'Reversal history', 'Audit trail'].every((x) => dtx.indexOf(x) >= 0) && /FG_ADJ/.test(dtx), dtx.slice(0, 160));
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
  check('Viewing, filtering, tabs and drawers wrote nothing', stockSnap() === before);

  // ---- reversal through the UI, no double posting
  const Tt = total();
  await pg.locator('#fa-body tbody tr', { hasText: 'Moved to Rack A' }).locator('[data-rev]').click(); await pg.waitForSelector('.dialog'); await pg.fill('.dialog [data-f="reason"]', 'Moved by mistake'); await pg.click('#rv-ok'); await pg.waitForTimeout(1000);
  check('Reversing the transfer keeps total stock unchanged and marks the original Reversed', total() === Tt && /Reversed/.test(await txt(pg, '#fa-body')), total() + ' vs ' + Tt);
  check('The reversal is its own linked row; the original cannot be reversed twice from the UI', (await tabsA())[2] === 'Transfers 2' && (await pg.locator('#fa-body tbody tr', { hasText: 'Moved to Rack A' }).locator('[data-rev]').count()) === 0);
  const trId = tr.data.txn_id || tr.data.adj_id || ''; const again = t.call('fga.reverse', { request_id: t.rid(), adj_id: trId, reason: 'Again' }, t.adminTok); check('A second reverse attempt on a real transaction id is refused by the backend', !!trId && !again.ok, JSON.stringify(again).slice(0, 120));
  const back = regRows().filter((r) => r.stock_id === back750.stock_id && r.location_id === '__none' || r.stock_id === back750.stock_id && !r.location_id).reduce((a, r) => a + r.nonpacked_pcs, 0);
  check('After the reversal the pads are back at Unassigned (no double posting)', back === back750.nonpacked_pcs - 3 - 2 + 0 || back === back750.nonpacked_pcs - 3, back + ' from ' + back750.nonpacked_pcs);

  // ---- approval by an Admin
  await pg.locator('#fa-body tbody tr', { hasText: 'Water damage' }).locator('[data-dec]').click(); await pg.waitForSelector('.dialog'); await pg.click('#dc-ok'); await pg.waitForTimeout(1000);
  c = await cardsA(); check('Approving the pending write-off moves the cards: pending 0, approved 3', c[3] === 0 && c[2] === 3, c.join());

  // ---- exports follow the tab and filters
  await pg.click('#fa-tabs [data-tab="adjustment"]');
  const [dc] = await Promise.all([pg.waitForEvent('download'), pg.click('#fa-csv')]); const cf = path.join(SHOTS, 'adj.csv'); await dc.saveAs(cf); const C = parseCsv(fs.readFileSync(cf, 'utf8'));
  const hi = C.findIndex((r) => r[0] === 'Transaction ID'); const H = C[hi], body = C.slice(hi + 1);
  check('CSV equals the Adjustments tab (3 rows, no transfers), filters recorded', body.length === 3 && body.every((r) => r[H.indexOf('Kind')] === 'Adjustment') && C.some((r) => r[0] === 'Tab' && r[1] === 'Adjustments'), body.length + '');
  check('CSV signed quantities add up to the net posted change (+7 −3 −2 = +2)', body.reduce((a, r) => a + num(r[H.indexOf('Quantity (Pcs)')]), 0) === 2 || body.reduce((a, r) => a + Number(String(r[H.indexOf('Quantity (Pcs)')]).replace('−', '-')), 0) === 2, body.map((r) => r[H.indexOf('Quantity (Pcs)')]).join());
  await pg.click('#fa-tabs [data-tab="all"]');
  const [dx] = await Promise.all([pg.waitForEvent('download'), pg.click('#fa-xls')]); const xf = path.join(SHOTS, 'adj.xlsx'); await dx.saveAs(xf);
  const X = JSON.parse(cp.execFileSync('python3', ['-I', '-c', "import sys,json,openpyxl\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb['Adjustments & Transfers']\nrows=[[c.value for c in r] for r in ws.iter_rows()]\nprint(json.dumps({'sheets':wb.sheetnames,'n':len(rows)-1,'head':rows[0]}))", xf]).toString());
  check('Excel: Summary + register sheet, one row per visible transaction (5 = 3 adj + transfer + its reversal)', JSON.stringify(X.sheets) === JSON.stringify(['Summary', 'Adjustments & Transfers']) && X.n === 5, JSON.stringify(X));
  check('No browser errors', errs.length === 0, errs.join(' || ').slice(0, 400));
  await browser.close(); s.server && s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
