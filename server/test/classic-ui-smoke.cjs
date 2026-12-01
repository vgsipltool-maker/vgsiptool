/* The ORIGINAL full interface (served at /classic by the new API server) in a real browser, on PostgreSQL: sign in, then open EVERY screen of EVERY module
   and report API errors, console errors and error banners per screen.
     node server/test/classic-ui-smoke.cjs [screenshots-dir]      needs Playwright + Chromium (NODE_PATH as in the main README)
   Proves the screens' reads work against Postgres with a few seeded records. It does not exercise every button. */
process.env.VGS_NO_ENV_FILE = '1';   // tests never read server/.env
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require('playwright');
const { createEngine } = require('../src/engine');
const { createServer, loadConfig } = require('../src/index');
const { orderPayload } = require('../../tests/helpers');
const nav = require('../../web/src/legacy/nav.json');

const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'vgs-classic-shots'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined && d !== '' ? '  — ' + d : '')); };

(async () => {
  const schemaSql = require('../src/schema').schemaSql();
  const engine = createEngine({ db: { kind: 'pglite', schemaSql, mail: { sink: true } }, dataKey: 'k'.repeat(64), appUrl: 'http://127.0.0.1:8793' });
  const api = createServer(engine, loadConfig({ PORT: '8793' })); await new Promise((r) => api.listen(8793, '127.0.0.1', r));
  const ok = (action, payload, token) => { const r = engine.handle({ token, action, payload: payload || {} }); if (!r.ok) throw new Error('seed ' + action + ': ' + JSON.stringify(r.error)); return r.data; };
  engine.VGS.bootstrapAdmin(engine.ctx(), 'Test Admin', 'admin@vgs.test', 'Adm1nPass!');
  const adm = ok('auth.login', { email: 'admin@vgs.test', password: 'Adm1nPass!' }).token; ok('auth.changePassword', { current: 'Adm1nPass!', next: 'Adm1nPass2' }, adm);
  const cu = ok('customers.save', { customer: { customer_name: 'Alpha Coolers', city: 'Sonipat', phone: '98765 41001', rate_per_cbm: '12000' } }, adm).customer;
  const ord = ok('orders.create', { order: orderPayload(cu.customer_id), request_id: 'req-classic-0001' }, adm).order;

  const browser = await chromium.launch(), page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; let apiLog = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('response', async (r) => { if (r.url().endsWith('/api')) { try { const j = await r.json(), b = JSON.parse(r.request().postData() || '{}'); if (!j.ok) apiLog.push(b.action + ' -> ' + j.error.code + ' ' + String(j.error.message).slice(0, 70)); } catch (e) { /* not json */ } } });
  const URL = 'http://127.0.0.1:8793/classic';

  try {
    await page.goto(URL); await page.waitForSelector('#lg');
    check('01 the original sign-in page is served by the new server', /VGSIPL|Manufacturing ERP/.test(await page.textContent('#lg')));
    await page.fill('[data-f="email"]', 'admin@vgs.test'); await page.fill('[data-f="password"]', 'Adm1nPass2'); await page.click('#lg-go'); await page.waitForSelector('.sidebar');
    check('02 sign-in works against Postgres and the sidebar appears', (await page.locator('.nav-group').count()) >= 4);
    await page.waitForTimeout(500);

    const pages = [['#home', 'Command Centre'], ['#sales/dashboard', 'Sales'], ['#sales/customers', 'Customer'], ['#sales/new', 'Sales'], ['#sales/orders', 'Order'], ['#sales/specs', 'Specification']]
      .concat(nav.modules.filter((m) => m.key !== 'plan').flatMap((m) => m.items.filter((i) => i[0] !== 'soon').map((i) => [i[0], i[1]])));
    for (const [hash, label] of pages) {
      apiLog = []; errors.length = 0;
      await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(900);
      const banner = await page.locator('#page .banner.crit:visible').count(), notFound = /There is no such page/.test(await page.textContent('#page')), toastErr = await page.locator('.toast.err').count();
      const bannerText = banner ? (await page.locator('#page .banner.crit:visible').first().textContent()).replace(/\s+/g, ' ').trim().slice(0, 110) : '';
      const good = !banner && !notFound && !toastErr && !errors.length && !apiLog.length;
      check('page ' + hash.padEnd(26) + label, good, good ? '' : [banner ? 'banner: ' + bannerText : '', notFound ? 'not found' : '', toastErr ? 'error toast' : '', errors[0] || '', apiLog[0] || ''].filter(Boolean).join(' | '));
    }
    apiLog = []; errors.length = 0;
    await page.evaluate((id) => { location.hash = '#order/' + id; }, ord.order_id); await page.waitForTimeout(900);
    check('order page: the seeded order opens and shows its id', (await page.textContent('#page')).includes(ord.order_id) && !apiLog.length && !errors.length, apiLog[0] || errors[0] || '');
    await page.evaluate(() => sessionStorage.clear());   // a phone that is not signed in yet
    await page.goto(URL + '?order=' + ord.order_id); await page.waitForSelector('#lg'); await page.fill('[data-f="email"]', 'admin@vgs.test'); await page.fill('[data-f="password"]', 'Adm1nPass2'); await page.click('#lg-go');
    await page.waitForFunction((id) => document.querySelector('#page') && document.querySelector('#page').textContent.includes(id), ord.order_id, { timeout: 15000 });
    check('QR link: ?order=<id> opens that order after sign-in', true);
    await page.screenshot({ path: path.join(SHOTS, 'classic-order.png'), fullPage: false });
  } catch (e) { check('run', false, e.message.split('\n')[0]); await page.screenshot({ path: path.join(SHOTS, 'classic-crash.png') }).catch(() => {}); }
  await browser.close(); api.close(); await engine.close();
  const pass = results.filter(Boolean).length; console.log('\n' + pass + '/' + results.length + ' passed'); process.exit(pass === results.length ? 0 : 1);
})();
