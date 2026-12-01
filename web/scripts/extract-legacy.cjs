/* Regenerates src/legacy/{nav,icons,logo}.json from the ORIGINAL page (backend/Index.html) so the React sidebar, icons and logo cannot drift from it.
   Run from web/ after `node ../build.js`:  node scripts/extract-legacy.cjs      (needs Playwright + Chromium, NODE_PATH as in the main README)
   Starts the local harness itself; reads window.NAV_MODULES, ICONS and LOGO_URI from the running page. */
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { start } = require('../../tests/devserver');

(async () => {
  const s = await start(8124, { planning: false });
  const b = await chromium.launch(), p = await b.newPage();
  await p.goto('http://127.0.0.1:8124/'); await p.waitForSelector('#lg');
  const d = await p.evaluate(() => ({ nav: (window.NAV_MODULES || []).map((m) => ({ key: m.key, label: m.label, icon: m.icon, requires: m.requires, home: m.home || null, items: m.items })), icons: ICONS, logo: LOGO_URI, navIcon: NAV_ICON }));
  const out = path.join(__dirname, '..', 'src', 'legacy'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'nav.json'), JSON.stringify({ modules: d.nav, navIcon: d.navIcon }, null, 1));
  fs.writeFileSync(path.join(out, 'icons.json'), JSON.stringify(d.icons, null, 1));
  fs.writeFileSync(path.join(out, 'logo.json'), JSON.stringify({ uri: d.logo }));
  console.log('modules', d.nav.map((m) => m.key + ':' + m.items.length).join(' '), '| icons', Object.keys(d.icons).length);
  await b.close(); s.server.close();
})();
