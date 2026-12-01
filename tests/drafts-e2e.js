/* Browser walk-through of Sales drafts (SAL-011) and unsaved-changes protection (SAL-016).
   node tests/drafts-e2e.js [screenshot-dir]. All data is TEST data in a throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-drafts'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };

(async () => {
  const s = await start(8143), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const sam = t.mkUser('Sam Sales', 'sam@vgs.test', 'Sales'); clear('sam@vgs.test');
  const cust = t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', brand_name: 'Arctic' });
  const browser = await chromium.launch(); const errs = [];
  const cx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, sam);
  const p = await cx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET|net::ERR|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const shot = (n) => p.screenshot({ path: path.join(SHOTS, n + '.png') });
  const dialog = async () => { await p.waitForSelector('#lv-cont', { timeout: 3000 }); return true; };
  const hash = () => p.evaluate(() => location.hash);
  const pickCustomer = async () => { await p.click('#of-cq'); await p.waitForSelector('#of-cl [data-i]'); await p.click('#of-cl [data-i]'); await p.waitForFunction(() => !document.querySelector('#of-cl') || document.querySelector('#of-cl').hidden); };

  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-draft');

  // ---- nothing entered: leaving is free ----
  await p.click('a[data-nav="#sales/orders"]'); await p.waitForSelector('#or-body');
  check('G1 A pristine form can be left without any question', (await hash()) === '#sales/orders' && !(await p.$('#lv-cont')));

  // ---- entered data: leaving asks, Continue keeps everything ----
  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-draft');
  await pickCustomer(); await p.fill('[data-f="customer_po"]', 'PO-DRAFT-1');
  await p.click('#of-steps [data-go="2"]'); await p.fill('.model [data-m="model_name"]', 'VGS-DRAFT-1'); await p.fill('.model [data-p="quantity"]', '30');
  await p.click('a[data-nav="#sales/orders"]'); await dialog(); await shot('leave-dialog');
  const txt = (await p.textContent('.modal, [role=dialog], .dialog-b')).replace(/\s+/g, ' ');
  check('G2 Leaving a form with entries opens the unsaved-changes dialog with all three choices', (await p.$('#lv-cont')) && (await p.$('#lv-disc')) && (await p.$('#lv-save')) && /unsaved/i.test(await p.textContent('.dialog-h')), txt.slice(0, 120));
  check('G2b The address bar stays on the form while the question is open', (await hash()) === '#sales/new', await hash());
  await p.click('#lv-cont'); await p.waitForTimeout(300);
  check('G3 Continue editing: still on the form and nothing typed is lost', (await hash()) === '#sales/new' && (await p.inputValue('[data-f="customer_po"]')) === 'PO-DRAFT-1' && (await p.inputValue('.model [data-m="model_name"]')) === 'VGS-DRAFT-1' && (await p.inputValue('.model [data-p="quantity"]')) === '30');
  await p.click('#of-cancel'); await dialog(); await p.click('#lv-cont'); await p.waitForTimeout(200);
  check('G3b The Cancel button is guarded the same way', (await hash()) === '#sales/new');

  // ---- Save draft from the dialog ----
  await p.click('a[data-nav="#sales/orders"]'); await dialog(); await p.click('#lv-save'); await p.waitForSelector('#or-body', { timeout: 5000 });
  const drafts = t.ok('drafts.list', {}, sam).drafts;
  check('G4 "Save draft" in the dialog keeps the entry as a draft and then leaves', drafts.length === 1 && (await hash()) === '#sales/orders' && drafts[0].customer_id === cust.customer_id && drafts[0].total_qty === 30 && drafts[0].model_names === 'VGS-DRAFT-1', JSON.stringify(drafts.map((d) => [d.draft_id, d.total_qty, d.model_names])));
  const D1 = drafts[0].draft_id;
  check('G4b A draft creates no sales order', t.ok('orders.list', {}, sam).orders.length === 0);

  // ---- Draft card + resume ----
  await p.waitForSelector('.or-kc[data-k="draft"]'); check('G5 Draft card shows 1', (await p.textContent('.or-kc[data-k="draft"] b')).trim() === '1');
  await p.click('.or-kc[data-k="draft"]'); await p.waitForSelector('.or-dd'); await shot('drafts-list');
  check('G5b Draft list shows the draft with customer, model, pieces, Resume and Discard', /Alpha Coolers/.test(await p.textContent('#or-body')) && /VGS-DRAFT-1/.test(await p.textContent('#or-body')) && (await p.$('#or-body a[href="#draft/' + D1 + '"]')) && (await p.$('.or-dd')));
  await p.click('#or-body a[href="#draft/' + D1 + '"]'); await p.waitForSelector('#of-draftnote');
  check('G6 Resume restores customer, PO, model and quantity', (await p.inputValue('#of-cq')).includes('Alpha Coolers') && (await p.inputValue('[data-f="customer_po"]')) === 'PO-DRAFT-1' && (await p.inputValue('.model [data-m="model_name"]')) === 'VGS-DRAFT-1' && (await p.inputValue('.model [data-p="quantity"]')) === '30');
  check('G6b A just-resumed draft is not "changed": leaving it asks nothing', await (async () => { await p.click('a[data-nav="#sales/orders"]'); await p.waitForSelector('#or-body'); return !(await p.$('#lv-cont')); })());

  // ---- edit the draft and save again: same draft id, version moves on ----
  await p.goto(s.url + '/exec#draft/' + D1); await p.waitForSelector('#of-draftnote');
  await p.click('#of-steps [data-go="2"]'); await p.fill('.model [data-p="quantity"]', '45'); await p.click('#of-draft'); await p.waitForFunction(() => /saved/i.test((document.querySelector('.toast, #toasts') || {}).textContent || ''), null, { timeout: 4000 }).catch(() => {});
  const d1 = t.ok('drafts.get', { draft_id: D1 }, sam).draft;
  check('G7 Saving a resumed draft updates the same draft (no second draft)', t.ok('drafts.list', {}, sam).drafts.length === 1 && d1.total_qty === 45 && d1.version === 2, 'v' + d1.version + ' qty ' + d1.total_qty);
  await p.click('a[data-nav="#sales/orders"]'); await p.waitForSelector('#or-body'); check('G7b After saving, leaving asks nothing', !(await p.$('#lv-cont')));

  // ---- Discard choice drops the entry but not the earlier saved draft ----
  await p.goto(s.url + '/exec#draft/' + D1); await p.waitForSelector('#of-draftnote');
  await p.click('#of-steps [data-go="2"]'); await p.fill('.model [data-p="quantity"]', '99'); await p.click('a[data-nav="#sales/orders"]'); await dialog(); await p.click('#lv-disc'); await p.waitForSelector('#or-body');
  check('G8 Discard changes leaves without saving; the saved draft keeps its last saved quantity', t.ok('drafts.get', { draft_id: D1 }, sam).draft.total_qty === 45 && (await hash()) === '#sales/orders');

  // ---- converting: Save the sales order from the draft ----
  await p.goto(s.url + '/exec#draft/' + D1); await p.waitForSelector('#of-draftnote');
  await p.click('#of-steps [data-go="2"]'); await p.fill('.model [data-p="length_mm"]', '750'); await p.fill('.model [data-p="width_mm"]', '500'); await p.fill('.model [data-p="thickness_mm"]', '100');
  await p.fill('.model [data-p="distributor_mm"]', '25'); await p.click('#of-steps [data-go="1"]'); await p.selectOption('[data-f="order_source"]', { index: 1 }); await p.fill('[data-f="committed_dispatch_date"]', '2026-12-31');
  await p.click('#of-steps [data-go="2"]'); const resin = await p.$('.model [data-m="resin_type"]'); if (resin) await p.selectOption('.model [data-m="resin_type"]', { index: 1 });
  await p.click('#of-save'); await p.waitForTimeout(1500);
  const lst = t.ok('orders.list', {}, sam).orders, dd = t.ok('drafts.get', { draft_id: D1 }, sam).draft;
  if (lst.length === 0) { const m = await p.textContent('#of-sum').catch(() => ''); console.log('NOTE save refused:', (m || '').replace(/\s+/g, ' ').slice(0, 300)); await shot('convert-refused'); }
  check('G9 Saving the sales order from a draft creates the order and marks the draft Converted', lst.length === 1 && dd.status === 'Converted' && dd.order_id === lst[0].order_id, JSON.stringify({ n: lst.length, st: dd.status }));
  await p.goto(s.url + '/exec#sales/orders'); await p.waitForSelector('#or-body');
  check('G9b Converted draft no longer counted as a draft', (await p.textContent('.or-kc[data-k="draft"] b')).trim() === '0');

  // ---- discard from the list ----
  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-draft'); await pickCustomer(); await p.click('#of-draft'); await p.waitForTimeout(800);
  const live = t.ok('drafts.list', {}, sam).drafts; check('G10 A draft with only a customer can be saved', live.length === 1, String(live.length));
  await p.goto(s.url + '/exec#sales/orders'); await p.waitForSelector('#or-body'); await p.waitForSelector('.or-kc[data-k="draft"]'); await p.waitForTimeout(500); if (!(await p.$('.or-dd'))) await p.click('.or-kc[data-k="draft"]'); await p.waitForSelector('.or-dd', { timeout: 5000 }).catch(async () => { console.log('DEBUG', (await p.textContent('#or-body')).replace(/\s+/g, ' ').slice(0, 300), await p.textContent('.or-kc[data-k="draft"]')); }); await p.click('.or-dd');
  await p.waitForSelector('.dialog-f .btn.danger, .dialog-f .btn.primary'); await p.click('.dialog-f .btn.danger, .dialog-f .btn.primary:last-child'); await p.waitForTimeout(800);
  check('G11 Discard from the list asks, then removes the draft', t.ok('drafts.list', {}, sam).drafts.length === 0 && /No drafts/.test(await p.textContent('#or-body')));

  // ---- browser tab close ----
  await p.goto(s.url + '/exec#sales/new'); await p.waitForSelector('#of-draft'); await p.fill('[data-f="customer_po"]', 'X');
  check('G12 Closing/reloading a dirty form is protected by the browser prompt', await p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }));
  await p.fill('[data-f="customer_po"]', ''); check('G12b Undoing the edit clears the protection', await p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }));

  // ---- edit-mode (revision) guard ----
  const oid = (() => { const c = t.ok('orders.list', {}, sam).orders[0].order_id; return c; })();
  await p.goto(s.url + '/exec#edit/' + oid); await p.waitForSelector('#of-save'); await p.fill('[data-f="customer_po"]', 'PO-CHANGED');
  await p.click('a[data-nav="#sales/orders"]'); await dialog();
  check('G13 Editing an existing order is guarded too, and the third button says "Save revision"', (await p.textContent('#lv-save')).trim() === 'Save revision' && (await hash()) === '#edit/' + oid, await p.textContent('#lv-save'));
  await p.click('#lv-disc'); await p.waitForSelector('#or-body');
  check('G13b Discarding the revision changes nothing on the order', t.ok('orders.get', { order_id: oid }, sam).order.revision === 0 && t.ok('orders.get', { order_id: oid }, sam).order.customer_po !== 'PO-CHANGED');
  await p.goto(s.url + '/exec#edit/' + oid); await p.waitForSelector('#of-save'); await p.fill('[data-f="customer_po"]', 'PO-CHANGED2'); await p.click('a[data-nav="#sales/orders"]'); await dialog();
  check('G14 Browser Back from a dirty form is guarded as well', await (async () => { await p.click('#lv-cont'); await p.goBack().catch(() => {}); await p.waitForTimeout(500); return !!(await p.$('#lv-cont')) || (await hash()).startsWith('#edit/'); })());

  check('G15 No uncaught browser errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.server.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + results.length + ' checks, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
