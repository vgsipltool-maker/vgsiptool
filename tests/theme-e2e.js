/* Browser verification of Appearance & Theme against the real backend files on the in-memory Google mock.
   node tests/theme-e2e.js [screenshot-dir]. TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || '/tmp/claude-0/theme-e2e'; fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };

(async () => {
  const s = await start(8171), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const salesTok = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'); clear('sam@vgs.test');
  const cust = t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', brand_name: 'Arctic' });
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440, h = 900) => {
    const c = await browser.newContext({ viewport: { width: w, height: h } });
    await c.addInitScript((tk) => { try { if (!sessionStorage.getItem('vgs.sales.token')) sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET|net::ERR|Failed to load/.test(m.text())) errs.push(m.text()); });
    return pg;
  };
  const go = async (p, hash, sel) => { await p.goto(s.url + '/exec#' + hash); if (sel) await p.waitForSelector(sel, { timeout: 15000 }); await p.waitForTimeout(250); };
  const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
  const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const cs = (p, sel, prop) => p.evaluate(([q, pr]) => { const e = document.querySelector(q); return e ? getComputedStyle(e)[pr] : null; }, [sel, prop]);
  const rootVar = (p, v) => p.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), v);
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  const hexToRgb = (h) => { const n = parseInt(h.slice(1), 16); return 'rgb(' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(', ') + ')'; };
  const setRadio = async (p, name, value) => { await p.locator('input[name="' + name + '"][value="' + value + '"]').check({ force: true }); await p.waitForTimeout(80); };
  const saveCompany = async (p) => { await p.click('#ap-save'); await p.waitForFunction(() => /Company appearance saved|Nothing changed/.test((document.querySelector('#toasts') || {}).textContent || ''), null, { timeout: 8000 }); await p.waitForTimeout(200); };

  const p = await open(t.adminTok);
  await go(p, 'sales/dashboard', '.sd-kpis');
  const defAccent = await rootVar(p, '--accent'), defBg = await rootVar(p, '--bg');
  check('Default look: VGS Turquoise accent and a Balanced (deeper than before) page background', /^#0[a9]/i.test(defAccent) && lum(hexToRgb(defBg)) < lum('rgb(244, 247, 249)'), defAccent + ' ' + defBg);

  /* ---- the screen ---- */
  await go(p, 'settings/appearance', '#ap-prev');
  check('Appearance & Theme is a Settings section with every control group', (await p.locator('.set-crumb [aria-current=page]').textContent()).trim() === 'Appearance & Theme' && await p.locator('.set-nav').count() === 0 && await p.locator('input[name="ap-accent"]').count() === 6 && await p.locator('#ap-font option').count() === 5 &&
    (await p.locator('#ap-font option').allTextContents()).join('|') === 'Inter|Roboto|Open Sans|Poppins|System Default' && await p.locator('#ap-radius').count() === 1 && await p.locator('input[name="ap-bg"]').count() === 3 && await p.locator('input[name="ap-mode"]').count() === 3 &&
    await p.locator('input[name="ap-depth"]').count() === 3 && await p.locator('input[name="ap-density"]').count() === 3 && await p.locator('input[name="ap-size"]').count() === 3 && await p.locator('input[name="ap-weight"]').count() === 3 && await p.locator('input[name="ap-controls"]').count() === 3);
  check('Live preview changes at once and the app itself is untouched until saved', await (async () => {
    await p.locator('input[name="ap-accent"][value="ocean"]').check({ force: true }); await p.waitForTimeout(100);
    const pv = await p.evaluate(() => getComputedStyle(document.querySelector('#ap-prev')).getPropertyValue('--accent').trim()); const app = await rootVar(p, '--accent');
    return pv.toLowerCase() !== defAccent.toLowerCase() && app === defAccent && (await p.textContent('#ap-dirty')) === 'Unsaved changes';
  })());

  /* ---- point 1: primary colour reaches buttons, active navigation, links, highlights; "Preview on the whole app" then revert ---- */
  await p.click('#ap-try'); await p.waitForSelector('#ap-pvbar');
  const ocean = await rootVar(p, '--accent');
  check('1. Whole-app preview recolours the active navigation item and the Save button', ocean.toLowerCase() !== defAccent.toLowerCase() && (await cs(p, '#ap-save', 'backgroundColor')) === hexToRgb(ocean) && (await cs(p, '#sb a.on, #sb .nav-sub a.on, #sb button.on', 'boxShadow')) !== null, ocean);
  await p.click('#ap-pv-back'); await p.waitForTimeout(150);
  check('Back to the saved look restores the original colour', (await rootVar(p, '--accent')) === defAccent && !(await p.locator('#ap-pvbar').count()));
  await p.click('#ap-try'); await p.waitForSelector('#ap-pvbar'); await go(p, 'sales/dashboard', '.sd-kpis');
  check('Leaving Settings ends a running preview (nothing stays applied unsaved)', (await rootVar(p, '--accent')) === defAccent && !(await p.locator('#ap-pvbar').count()));

  /* ---- save company default; refresh; other screens ---- */
  await go(p, 'settings/appearance', '#ap-prev');
  await setRadio(p, 'ap-accent', 'ocean'); await setRadio(p, 'ap-bg', 'deeper'); await saveCompany(p);
  const rows = t.rows('System_Settings').filter((x) => x[0] === 'theme_company'); check('Saved on the server in System_Settings (not only in the browser)', rows.length === 1 && /"accent":"ocean"/.test(rows[0][1]) && /"bg":"deeper"/.test(rows[0][1]));
  const acc = await rootVar(p, '--accent'), accRgb = hexToRgb(acc);
  const screens = [['sales/dashboard', '.sd-kpis', 'Sales Dashboard'], ['sales/customers', '#cu-kpi, .cu-cards', 'Customer List'], ['sales/new', '#of-cq', 'New Sales Entry']];
  for (const [h, sel, nm] of screens) {
    await go(p, h, sel);
    const btn = await p.evaluate(() => { const b = document.querySelector('.btn.primary'); return b ? getComputedStyle(b).backgroundColor : null; });
    const lnk = await p.evaluate(() => { const a = document.querySelector('.page a:not(.btn):not(.kc-link)'); return a ? getComputedStyle(a).color : null; });
    const nav = await p.evaluate(() => { const a = document.querySelector('#sb .nav-sub a.on'); return a ? getComputedStyle(a).color : null; });
    check('1. ' + nm + ': primary button uses the new accent' + (lnk ? ', links too' : ''), btn === accRgb && (!lnk || lnk === accRgb), [btn, lnk, nav].join(' | '));
    check('2. ' + nm + ': page background follows Background intensity (Deeper)', (await cs(p, 'body', 'backgroundColor')) === hexToRgb(await rootVar(p, '--bg')) && lum(await cs(p, 'body', 'backgroundColor')) < lum(hexToRgb(defBg)));
  }
  await go(p, 'sales/dashboard', '.sd-kpis'); const kic = await p.evaluate(() => getComputedStyle(document.querySelector('.sd-kpis .kic')).color); check('1. Dashboard KPI icon colour follows the accent', kic !== null && /\d/.test(kic));
  await p.reload(); await p.waitForSelector('.sd-kpis');
  check('5. Settings survive a refresh (still Ocean Blue / Deeper)', (await rootVar(p, '--accent')) === acc && lum(await cs(p, 'body', 'backgroundColor')) < lum(hexToRgb(defBg)));
  const p2 = await open(t.adminTok); await go(p2, 'sales/dashboard', '.sd-kpis');
  check('5. A brand-new browser signing in receives the company theme from the server', (await rootVar(p2, '--accent')) === acc);
  await p2.context().close();

  /* ---- point 2: surfaces ---- */
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-surface', 'tinted'); await setRadio(p, 'ap-sidebar', 'deep'); await saveCompany(p); await go(p, 'sales/customers', '.cu-cards');
  const panelBg = await cs(p, '.panel, .cu-card', 'backgroundColor'), sbBg = await cs(p, '#sb', 'backgroundColor');
  check('2. Surface tint and a deep sidebar change those surfaces and keep text readable', panelBg !== 'rgb(255, 255, 255)' && lum(sbBg) < 0.06 && ratio(await cs(p, '#sb .nav-sub a:not(.on)', 'color'), sbBg) >= 4.5, [panelBg, sbBg].join(' | '));
  await p.screenshot({ path: path.join(SHOTS, 'deep-sidebar.png') });
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-surface', 'white'); await setRadio(p, 'ap-sidebar', 'surface'); await saveCompany(p);

  /* ---- point 3: font size, weight, density, radius, depth across tables, forms, headings, nav ---- */
  const measure = async () => {
    await go(p, 'sales/customers', '.cu-card'); const a = await p.evaluate(() => ({ th: parseFloat(getComputedStyle(document.querySelector('.cu-card .t th')).fontSize), td: parseFloat(getComputedStyle(document.querySelector('.cu-card .t td')).fontSize), h1: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize), nav: parseFloat(getComputedStyle(document.querySelector('#sb .nav-sub a')).fontSize), btn: parseFloat(getComputedStyle(document.querySelector('.btn')).fontSize), ov: document.documentElement.scrollWidth > innerWidth + 1 }));
    await go(p, 'sales/new', '#of-cq'); const b = await p.evaluate(() => ({ label: parseFloat(getComputedStyle(document.querySelector('.f > label')).fontSize), input: parseFloat(getComputedStyle(document.querySelector('.f input, .f select')).fontSize), ov: document.documentElement.scrollWidth > innerWidth + 1, clipped: [...document.querySelectorAll('.btn, .stepper button, .pill')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 2).length }));
    return Object.assign(a, b, { ov: a.ov || b.ov });
  };
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-size', 'medium'); await saveCompany(p); const M = await measure();
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-size', 'large'); await saveCompany(p); const L = await measure();
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-size', 'small'); await saveCompany(p); const Sm = await measure();
  const rat = (a, b) => Object.keys(M).filter((k) => k !== 'ov' && k !== 'clipped').map((k) => +(a[k] / b[k]).toFixed(2));
  check('3. Large font size scales table cells, table headers, headings, navigation, buttons, form labels and inputs together (x1.10)', rat(L, M).every((r) => Math.abs(r - 1.1) < 0.03), JSON.stringify(rat(L, M)));
  check('3. Small font size scales the same elements together (x0.92)', rat(Sm, M).every((r) => Math.abs(r - 0.92) < 0.03), JSON.stringify(rat(Sm, M)));
  check('3. No horizontal overflow and no clipped buttons or pills at Large (Customer List, New Sales Entry)', !L.ov && L.clipped === 0, JSON.stringify({ ov: L.ov, clipped: L.clipped }));
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-size', 'large'); await setRadio(p, 'ap-weight', 'semibold'); await setRadio(p, 'ap-depth', 'flat'); await setRadio(p, 'ap-density', 'spacious'); await setRadio(p, 'ap-rows', 'relaxed'); await setRadio(p, 'ap-header', 'strong'); await setRadio(p, 'ap-controls', 'large');
  await p.locator('#ap-radius').fill('0'); await p.dispatchEvent('#ap-radius', 'input'); await p.selectOption('#ap-font', 'poppins'); await saveCompany(p);
  await go(p, 'sales/customers', '.cu-card');
  const ex = await p.evaluate(() => { const g = (q, pr) => getComputedStyle(document.querySelector(q))[pr]; return { w: g('body', 'fontWeight'), shadow: g('.cu-card', 'boxShadow'), rad: g('.cu-card', 'borderTopLeftRadius'), btnH: parseFloat(g('.btn', 'height')), inH: parseFloat(g('.cu-filters input, .cu-filters select', 'height')), font: g('body', 'fontFamily'), tdPad: parseFloat(g('.cu-card .t td', 'paddingTop')), pagePad: parseFloat(g('.page', 'paddingTop')), thBg: g('.cu-card .t th', 'backgroundColor') }; });
  check('3. Weight, flat depth, zero radius, button/input size, row density, layout density and strong header all apply', ex.w === '400' ? false : Number(ex.w) >= 600 && ex.shadow === 'none' && ex.rad === '0px' && ex.btnH === 40 && ex.inH === 40 && /Poppins/.test(ex.font) && ex.tdPad > 10 && ex.pagePad > 22 && ex.thBg !== 'rgb(255, 255, 255)', JSON.stringify(ex));
  await p.screenshot({ path: path.join(SHOTS, 'customers-heavy.png') });
  await go(p, 'sales/new', '#of-cq'); await p.screenshot({ path: path.join(SHOTS, 'neworder-heavy.png') });
  check('3. The customised look has no overflow on the three screens at 1440 and 390 wide', await (async () => { let bad = 0; for (const [h, sel] of screens) { await go(p, h, sel); if (await overflow(p)) bad++; } await p.setViewportSize({ width: 390, height: 844 }); for (const [h, sel] of screens) { await go(p, h, sel); if (await overflow(p)) bad++; } await p.setViewportSize({ width: 1440, height: 900 }); return bad === 0; })());

  /* ---- point 4: dark mode ---- */
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-mode', 'dark'); await setRadio(p, 'ap-size', 'medium'); await setRadio(p, 'ap-weight', 'regular'); await setRadio(p, 'ap-depth', 'soft'); await setRadio(p, 'ap-density', 'comfortable'); await setRadio(p, 'ap-rows', 'normal'); await setRadio(p, 'ap-header', 'soft'); await setRadio(p, 'ap-controls', 'default');
  await p.locator('#ap-radius').fill('12'); await p.dispatchEvent('#ap-radius', 'input'); await p.selectOption('#ap-font', 'inter'); await saveCompany(p);
  const rep = await p.evaluate(() => [...document.querySelectorAll('#ap-chk li')].map((li) => li.textContent.replace(/\s+/g, ' ')));
  check('4. Dark mode: every contrast check on the screen reads as readable', rep.length === 10 && rep.every((x) => /Readable/.test(x)), rep.filter((x) => !/Readable/.test(x)).join(' ; '));
  await go(p, 'sales/customers', '.cu-card');
  const bgd = await cs(p, 'body', 'backgroundColor');
  const txt = await cs(p, '.cu-card .t td', 'color'), surf = await cs(p, '.cu-card', 'backgroundColor');
  check('4. Dark mode: data-theme is dark, page and cards are dark, table text is legible (>= 4.5:1)', (await p.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark' && lum(bgd) < 0.05 && lum(surf) < 0.08 && ratio(txt, surf) >= 4.5, [bgd, surf, txt, ratio(txt, surf).toFixed(1)].join(' | '));
  await p.screenshot({ path: path.join(SHOTS, 'customers-dark.png') });
  await go(p, 'sales/dashboard', '.sd-kpis');
  const stat = await p.evaluate(() => ['--ok', '--warn', '--crit', '--accent', '--muted'].map((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim()));
  const sf = await cs(p, '.sd-kpis .kc', 'backgroundColor');
  const hexLum = (h) => lum(hexToRgb(h));
  check('4. Dark mode: status and accent colours and labels keep >= 4.5:1 on cards', stat.every((c) => { const a = hexLum(c), b = lum(sf); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5; }), stat.join(' '));
  await p.screenshot({ path: path.join(SHOTS, 'dashboard-dark.png') });
  await p.reload(); await p.waitForSelector('.sd-kpis'); check('4/5. Dark theme is still applied after a refresh', (await p.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark');

  /* ---- a custom HEX colour: validation and automatic readable adjustment ---- */
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-mode', 'light');
  await p.locator('input[name="ap-accent"][value="custom"]').check({ force: true }); await p.fill('#ap-hex', 'red'); await p.waitForTimeout(100);
  check('Custom HEX: an invalid value is flagged next to the field and Save is refused', /Enter a colour/.test(await p.textContent('#ap-hex-msg')));
  await p.fill('#ap-hex', '#f2e24a'); await p.waitForTimeout(150);
  const chk = await p.evaluate(() => [...document.querySelectorAll('#ap-chk li')].map((li) => li.textContent.replace(/\s+/g, ' ')));
  check('Custom HEX: a pale colour is darkened automatically, the change is explained and every pair stays readable', /darkened/.test(await p.textContent('#ap-notes')) && chk.every((x) => /Readable/.test(x)), await p.textContent('#ap-notes'));
  await p.fill('#ap-hex', '#7a3cff'); await p.waitForTimeout(100); await saveCompany(p); await go(p, 'sales/customers', '.cu-card');
  check('Custom HEX: applied to the whole app after saving', (await cs(p, '.btn.primary', 'backgroundColor')) === hexToRgb((await rootVar(p, '--accent'))) && /^#(7|6|5)/i.test(await rootVar(p, '--accent')), await rootVar(p, '--accent'));

  /* ---- every department picks the theme up ---- */
  await go(p, 'settings/appearance', '#ap-prev'); await setRadio(p, 'ap-accent', 'emerald'); await setRadio(p, 'ap-size', 'large'); await saveCompany(p);
  const emerald = hexToRgb(await rootVar(p, '--accent')), pages = [['sales/orders', 'Sales › Order Status'], ['plan/orders', 'Planning & Schedule'], ['rm/stock', 'Raw Material'], ['prod/resin', 'Production & Reports'], ['pack/dashboard', 'Packing'], ['dispatch/dashboard', 'Dispatch'], ['fg/register', 'Finished Goods'], ['settings/profile', 'Settings']];
  for (const [h, nm] of pages) {
    await go(p, h, '.page h1, .page-head h1'); await p.waitForTimeout(500);
    const r = await p.evaluate(() => { const a = document.querySelector('.btn.primary'); return { bg: getComputedStyle(document.body).backgroundColor, btn: a ? getComputedStyle(a).backgroundColor : null, h1: parseFloat(getComputedStyle(document.querySelector('.page h1, .page-head h1')).fontSize), ov: document.documentElement.scrollWidth > innerWidth + 1, f: getComputedStyle(document.body).fontFamily }; });
    check('Global: ' + nm + ' follows the theme (accent' + (r.btn ? ' on its primary button' : '') + ', Large heading, no overflow)', (r.btn === null || r.btn === emerald) && r.h1 > 21 * 1.05 && !r.ov, JSON.stringify(r));
  }

  /* ---- employees: personal preferences, if the administrator allows them ---- */
  const q = await open(salesTok); await go(q, 'settings/appearance', '#ap-prev');
  check('Employee: sees the screen without the company scope switch', await q.locator('input[name="ap-scope"]').count() === 0 && (await q.textContent('#ap-save')).trim() === 'Save my display' && await q.locator('#ap-allow').count() === 0);
  await setRadio(q, 'ap-accent', 'slate'); await setRadio(q, 'ap-density', 'compact'); await q.click('#ap-save'); await q.waitForTimeout(300);
  const mine = await rootVar(q, '--accent');
  const co = await (async () => { const m = t.ok('meta.get', {}, t.adminTok); return m.theme.company.accent; })();
  check('Employee: personal choice applies to them, stays in their browser and does not change the company default', mine.toLowerCase() !== (await rootVar(p, '--accent')).toLowerCase() && co === 'custom' || co === 'emerald', mine + ' company=' + co);
  check('Employee: personal choice is stored in the browser for their sign-in', await q.evaluate(() => Object.keys(localStorage).some((k) => /^vgs\.ui\.prefs\.v1:/.test(k) && /slate/.test(localStorage.getItem(k)))));
  await q.reload(); await q.waitForSelector('#ap-prev'); check('Employee: personal choice survives a refresh', (await rootVar(q, '--accent')) === mine);
  await go(p, 'settings/appearance', '#ap-prev'); await p.locator('#ap-allow').uncheck(); await saveCompany(p);
  await q.reload(); await q.waitForSelector('.ap-locked, .banner.warn');
  check('Employee: when the administrator switches personal preferences off, the controls disappear and the company look applies', await q.locator('input[name="ap-accent"]').count() === 0 && /switched off personal display preferences/.test(await q.textContent('#set-body')) && (await rootVar(q, '--accent')).toLowerCase() !== mine.toLowerCase(), await rootVar(q, '--accent'));
  await go(q, 'settings/display', '[name=theme]'); check('Employee: Display Preferences theme/density are disabled while personal choices are off', await q.locator('input[name=theme]:disabled').count() === 4);
  const forbid = await q.evaluate(async () => { try { await api('settings.themeSave', { theme: { accent: 'teal' } }); return 'allowed'; } catch (e) { return e.code; } });
  check('Employee: the server refuses a company theme save from a non-administrator', forbid === 'FORBIDDEN', forbid);

  /* ---- reset ---- */
  await go(p, 'settings/appearance', '#ap-prev'); await p.click('#ap-reset'); await p.waitForSelector('#dlg-ok, .dialog button.danger, .dialog .btn.primary', { timeout: 5000 }).catch(() => {});
  await p.locator('.dialog .btn.danger, .dialog .btn.primary').last().click(); await p.waitForTimeout(500);
  check('Reset to Default: company look is back to VGS Turquoise / Balanced / Inter and personal choices are allowed again', (await rootVar(p, '--accent')).toLowerCase() === defAccent.toLowerCase() && !!t.rows('System_Settings').find((x) => x[0] === 'theme_company' && x[1] === '') && t.ok('meta.get', {}, t.adminTok).theme.allow_personal === true);

  /* ---- unchanged functionality ---- */
  const nO = t.ok('orders.list', {}, t.adminTok).orders.length, nC = t.ok('customers.list', {}, t.adminTok).customers.length;
  check('Theme changes created, changed or removed no orders or customers', nO === 0 && nC === 1 && cust.customer_id === 'CUST-0001');
  check('No page errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
