/* Screenshots of the three New Sales Entry steps with a customer and a model filled in. node tests/sales-entry-shots.js [dir] [width] */
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const DIR = process.argv[2] || '/tmp/claude-0/se'; const W = Number(process.argv[3] || 1440); fs.mkdirSync(DIR, { recursive: true });
(async () => {
  const s = await start(8162), t = s.t;
  const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail('admin@vgs.test'); u.must_change_password = false; c.repo.users.save(u); });
  t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', brand_name: 'Arctic' });
  const b = await chromium.launch(); const cx = await b.newContext({ viewport: { width: W, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, t.adminTok);
  const p = await cx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const shot = async (n, full) => { await p.waitForTimeout(350); await p.screenshot({ path: path.join(DIR, n + '.png'), fullPage: !!full }); };
  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-cq'); await shot('1a-empty', true);
  await p.fill('#of-cq', 'alpha'); await p.waitForSelector('#of-cl [data-i]'); await p.locator('#of-cl [data-i]').first().dispatchEvent('mousedown'); await p.waitForTimeout(400);
  await p.selectOption('[data-f="order_source"]', { index: 1 }); await p.fill('[data-f="committed_dispatch_date"]', '2026-11-30'); await p.fill('[data-f="customer_po"]', 'PO-7781'); await shot('1b-filled', true);
  await p.click('#of-next'); await p.waitForSelector('[data-m="model_name"]', { state: 'visible' });
  await p.fill('[data-m="model_name"]', 'VGS-7200'); await p.selectOption('.model [data-m="resin_type"]', { index: 1 }).catch(() => {}); await p.fill('.model [data-p="length_mm"]', '750'); await p.fill('.model [data-p="width_mm"]', '500'); await p.fill('.model [data-p="thickness_mm"]', '100'); await p.fill('.model [data-p="distributor_mm"]', '25'); await p.fill('.model [data-p="quantity"]', '400'); await shot('2-models', true);
  await p.click('#of-next'); await p.waitForSelector('#of-review', { state: 'visible' }); await shot('3-review', true);
  console.log('overflowX', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), 'errors', errs.length, errs.slice(0, 3)); await b.close(); s.server.close();
})().catch((e) => { console.error(e); process.exit(2); });
