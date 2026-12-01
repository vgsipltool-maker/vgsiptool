/* Preview build: data saved by the first Planning version (older sheet layout) must open without the missing-column error. node tests/preview-upgrade.js [shots] */
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const SHOTS = process.argv[2] || '/tmp/pvshots'; fs.mkdirSync(SHOTS, { recursive: true });
const body = fs.readFileSync(path.join(__dirname, '..', 'preview', 'index.html'), 'utf8');
const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style>' + body + '</head><body></body></html>';
// the viewer puts our <title>/<style> in head and our markup in body; mimic that split
const m = /^(<title>[\s\S]*?<\/style>)\n([\s\S]*)$/.exec(body);
const doc = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light}body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style>' + m[1] + '</head><body>' + m[2] + '</body></html>';
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(doc); }); await new Promise((r) => srv.listen(8133, '127.0.0.1', r));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1300, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 3).join(' '))); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); });
  const U = 'http://127.0.0.1:8133/', KEY = 'vgs.sales.preview.v1';
  const login = async () => { await Promise.race([p.waitForSelector('#lg'), p.waitForSelector('.topbar')]); if (await p.locator('#lg').count()) { await p.fill('[data-f="email"]', 'admin@vgsipl.test'); await p.fill('[data-f="password"]', 'Preview2026'); await p.click('#lg-go'); await p.waitForSelector('.topbar'); } };
  await p.goto(U); await login();
  await p.click('#ub'); await p.click('#pv-demo'); await p.waitForSelector('#cd-ok'); await p.click('#cd-ok'); await p.waitForTimeout(6000); await p.waitForSelector('.toast', { timeout: 30000 }).catch(() => {});
  // a reservation made the way the first version made them, and a weekly plan
  const made = await p.evaluate(async () => {
    await api('modules.set', { module: 'planning', enabled: true, reason: 'test', confirm: true });
    const ords = (await api('plan.orders', {})).rows, o = ords.filter((r) => r.unpacked_available_pcs >= 10)[0], d = await api('plan.order.get', { order_id: o.order_id }), l = d.lines[0];
    await api('plan.fg.allocate', { order_id: o.order_id, pad_line_id: l.pad_line_id, source: 'General', pcs: 10, state: 'Unpacked' });
    return { orders: ords.length, order: o.order_id };
  });
  check('Demo data loaded (10 orders) and one reservation made', made.orders === 10, JSON.stringify(made));
  // rewrite the saved preview data exactly as the first version left it
  const info = await p.evaluate((KEY) => {
    const V2 = { Planning_FG_Alloc: ['stock_state'], Weekly_Plans: ['dept'], Weekly_Plan_Allocations: ['dept', 'priority', 'resin_type', 'flute', 'source_type', 'source_ref', 'source_label', 'spec_json', 'pcs', 'waste_cbm', 'vehicle'] };
    const snap = JSON.parse(localStorage.getItem(KEY)); let dropped = 0;
    snap.sheets.forEach((s) => { const cols = V2[s.name]; if (!cols) return; const h = s.grid[0].map(String), idx = cols.map((c) => h.indexOf(c)).filter((i) => i >= 0).sort((a, b) => b - a); idx.forEach((i) => s.grid.forEach((r) => r.splice(i, 1))); dropped += idx.length; });
    snap.sheets = snap.sheets.filter((s) => s.name !== 'Material_Handovers'); snap.cache = (snap.cache || []).filter((e) => String(e[0]).indexOf('pln.schema.') !== 0);
    const fga = snap.sheets.filter((s) => s.name === 'Planning_FG_Alloc')[0];
    localStorage.setItem(KEY, JSON.stringify(snap)); return { dropped, fgaHeader: fga.grid[0].join(','), rows: fga.grid.length - 1 };
  }, KEY);
  check('Saved preview data now has the old layout (no stock_state, no handover tab)', info.dropped >= 3 && !/stock_state/.test(info.fgaHeader) && info.rows >= 1, JSON.stringify(info));
  errs.length = 0; await p.goto(U); await p.reload(); await login();
  await p.goto(U + '#plan/orders'); await p.waitForSelector('#po-list .pow-card', { timeout: 15000 });
  check('Order Planning opens: 10 orders and no error toast', (await p.locator('#po-list .pow-card').count()) === 10 && (await p.locator('.toast.err').count()) === 0);
  check('The reservation is listed for review rather than assumed', /no recorded stock state/.test(await p.textContent('#po-recon')) && /confirmed from the ledger/.test(await p.textContent('#po-recon')), await p.textContent('#po-recon'));
  await p.screenshot({ path: SHOTS + '/upgrade-orders.png' });
  await p.click('#po-recon-go'); await p.waitForSelector('#rc-all'); await p.click('#rc-all'); await p.waitForTimeout(900); await p.waitForSelector('.dialog');
  check('Confirmed from the ledger', /Nothing to reconcile/.test(await p.textContent('.dialog'))); await p.click('.dialog [data-close]'); await p.waitForTimeout(500);
  check('Banner gone after confirming', (await p.locator('#po-recon').count()) === 0);
  await p.goto(U + '#plan/week'); await p.waitForSelector('.pln-cal');
  for (const d of ['Resin Production', 'Cutting', 'Packing', 'Dispatch']) { await p.click('.pln-dtabs button:has-text("' + d + '")'); await p.waitForTimeout(700); check(d + ' tab loads', (await p.locator('#wk-grid .pln-cal').count()) === 1 && (await p.locator('.toast.err').count()) === 0); }
  await p.screenshot({ path: SHOTS + '/upgrade-dispatch.png' });
  await p.click('#wk-ho'); await p.waitForSelector('#ho-ok'); check('Quick Handover opens (its tab was created by the upgrade)', true); await p.click('.dialog [data-close]');
  // refresh: nothing comes back
  await p.reload(); await login(); await p.goto(U + '#plan/orders'); await p.waitForSelector('#po-list .pow-card'); await p.waitForTimeout(600);
  check('After a refresh: orders load, no banner, no error', (await p.locator('#po-list .pow-card').count()) === 10 && (await p.locator('#po-recon, .toast.err').count()) === 0);
  check('No page errors', errs.length === 0, errs.join(' | ').slice(0, 400));
  await b.close(); srv.close();
  const f = results.filter((x) => !x).length; console.log(f ? f + ' FAILED' : 'ALL ' + results.length + ' PASSED'); process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
