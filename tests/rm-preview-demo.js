/* Browser test of the Artifact preview build: the page wrapped in the same kind of skeleton the Artifact viewer adds, served over http so localStorage works. node tests/preview.js [shots] */
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const SHOTS = process.argv[2] || '/tmp/pvshots'; fs.mkdirSync(SHOTS, { recursive: true });
const body = fs.readFileSync(path.join(__dirname, '..', 'preview', 'index.html'), 'utf8');
const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style>' + body + '</head><body></body></html>';
// the viewer puts our <title>/<style> in head and our markup in body; mimic that split
const m = /^(<title>[\s\S]*?<\/style>)\n([\s\S]*)$/.exec(body);
const doc = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light}body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style>' + m[1] + '</head><body>' + m[2] + '</body></html>';
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(doc); }); await new Promise((r) => srv.listen(8164, '127.0.0.1', r));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1300, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); });
  const U = 'http://127.0.0.1:8164/';
  await p.goto(U); await p.waitForSelector('#lg');
  await p.fill('[data-f="email"]', 'admin@vgsipl.test'); await p.fill('[data-f="password"]', 'Preview2026'); await p.click('#lg-go'); await p.waitForSelector('#cu-body');
  check('preview shows the PREVIEW tag', (await p.locator('.pv-tag').count()) === 1);
  await p.evaluate(() => document.getElementById('pv-rmdemo').click()); await p.waitForSelector('.dialog-h, .modal button.primary, .btn.primary', { timeout: 5000 });
  await p.getByRole('button', { name: 'Load', exact: true }).click(); await p.waitForTimeout(6000);
  await p.goto(U + '#rm/dashboard'); await p.waitForSelector('#rmd-body .rmd-kpis', { timeout: 20000 }); await p.waitForTimeout(500);
  const key = await p.locator('.rmd-t').first().innerText();
  check('preview banner marks the figures as illustrative', /illustrative/i.test(await p.locator('.rmd-pv').innerText()));
  check('demo data: Resin 12,700 store / 2,200 floor / 14,900 total; Glue is Low', /Resin \(Demo\)[\s\S]*12,700 KG[\s\S]*2,200 KG[\s\S]*14,900 KG/.test(key) && /Glue \(Demo\)[\s\S]*Low/.test(key), key.replace(/\s+/g, ' '));
  const rec = await p.locator('section.rmd-p', { hasText: 'Issue vs Consumption' }).innerText();
  check('reconciliation: Resin issued 8,000, consumed 5,800, closing 2,200 (no variance wording)', /Resin \(Demo\)[\s\S]*8,000[\s\S]*5,800[\s\S]*2,200/.test(rec) && !/variance|shortage\b(?! or)/i.test(rec.replace(/not a shortage/g, '')));
  await p.screenshot({ path: path.join(SHOTS, 'rm-dashboard-preview.png'), fullPage: true });
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close(); srv.close(); console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})();
