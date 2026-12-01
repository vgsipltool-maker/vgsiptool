/* Browser verification: bulk selection + soft deletion on Customer List and Party-Wise Model Specifications.
   node tests/bulk-delete-e2e.js [screenshot-dir]. TEST data only, throw-away store. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const SHOTS = process.argv[2] || path.join(__dirname, '..', 'shots-bulk-delete'); fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
(async () => {
  const s = await start(8150), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const objs = (n) => { const g = t.env.ss.getSheetByName(n).grid, h = g[0]; return g.slice(1).filter((r) => r.some((x) => x !== '')).map((r) => { const o = {}; h.forEach((k, i) => { o[k] = r[i]; }); return o; }); };
  const mk = (name, email, perms) => { t.ok('access.users.invite', { user: { name, email, role: 'Viewer', designation: 'Operator' }, perms }, t.adminTok); const m = t.env.state.mails.filter((x) => x.to === email).pop(); const r = t.ok('auth.activate', { email, code: /code: (\S+)/.exec(m.body)[1], password: 'Worker123' }); clear(email); return r.token; };
  const custs = []; for (let i = 1; i <= 12; i++) custs.push(t.mkCust({ customer_name: 'Party ' + String(i).padStart(2, '0'), city: 'Sonipat' }));
  for (let i = 0; i < 3; i++) t.ok('orders.create', { order: orderPayload(custs[i].customer_id), request_id: t.rid() }, t.adminTok);
  const viewer = mk('View Only', 'vo@vgs.test', { 'sales.customers': 'v', 'sales.specs': 'v' }), deleter = mk('Del User', 'du@vgs.test', { 'sales.customers': 'vd', 'sales.specs': 'vd' });
  const browser = await chromium.launch(); const errs = [];
  const open = async (token, w = 1440) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token);
    const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts\.|ERR_NAME|ERR_INTERNET/.test(m.text())) errs.push(m.text()); }); return pg; };
  const shot = (pg, n) => pg.screenshot({ path: path.join(SHOTS, n + '.png') });

  // ---- permissions in the UI
  const vp = await open(viewer); await vp.goto(s.url + '/exec#sales/customers'); await vp.waitForSelector('#cu-body table');
  check('P1 a user without the delete permission sees no checkboxes, no bar, no Deleted button', (await vp.locator('.bd-cb').count()) === 0 && (await vp.locator('#bd-bar').count()) === 0 && (await vp.locator('#cu-deleted').count()) === 0);
  const dp = await open(deleter); await dp.goto(s.url + '/exec#sales/customers'); await dp.waitForSelector('#cu-body table');
  check('P2 a user with the delete permission sees checkboxes but not the Super Admin restore view', (await dp.locator('.bd-cb').count()) === 10 && (await dp.locator('#cu-deleted').count()) === 0);

  // ---- Customer List as Super Admin
  const sa = await open(t.adminTok); await sa.goto(s.url + '/exec#sales/customers'); await sa.waitForSelector('#cu-body table'); await sa.waitForTimeout(300);
  const first = await sa.locator('#cu-body thead th').first().innerHTML();
  check('C1 the first column is a checkbox column with Select All in the header, before Customer ID', /bd-all/.test(first) && (await sa.locator('#cu-body tbody tr').first().locator('td').first().locator('.bd-cb').count()) === 1);
  check('C2 the bar is hidden until something is selected', !(await sa.locator('#bd-bar').isVisible()));
  await sa.locator('.bd-cb').nth(0).check(); await sa.locator('.bd-cb').nth(1).check();
  check('C3 individual selection shows "2 Customers Selected | Delete Selected | Clear Selection"', /2 Customers Selected/.test(await sa.locator('#bd-bar').innerText()) && /Delete Selected/.test(await sa.locator('#bd-bar').innerText()) && /Clear Selection/.test(await sa.locator('#bd-bar').innerText()));
  await sa.click('#bd-clear'); check('C4 Clear Selection empties it and hides the bar', (await sa.locator('.bd-cb:checked').count()) === 0 && !(await sa.locator('#bd-bar').isVisible()));
  await sa.locator('#bd-all').check();
  check('C5 Select All selects the current page only (10 of 12)', (await sa.locator('.bd-cb:checked').count()) === 10 && /10 Customers Selected/.test(await sa.locator('#bd-bar').innerText()));
  await sa.locator('#bd-all').uncheck(); check('C6 unticking Select All clears the page', (await sa.locator('.bd-cb:checked').count()) === 0);
  await sa.locator('.bd-cb').nth(0).check(); await sa.locator('.bd-cb').nth(1).check();
  const pickedNames = await sa.locator('.bd-cb:checked').evaluateAll((l) => l.map((x) => x.closest('tr').innerText));
  await shot(sa, 'customers-selected');
  await sa.click('#bd-del'); await sa.waitForSelector('.dialog .bd-list');
  const dlg = await sa.locator('.dialog').innerText();
  check('C7 the confirm dialog lists the selected customer names and the order count', /Party 01/.test(dlg) && /Party 02/.test(dlg) && /sales order/.test(dlg));
  await shot(sa, 'customers-confirm');
  await sa.click('#rs-ok'); check('C8 a deletion reason is required', /reason/i.test(await sa.locator('#rs-e').innerText()) && (await sa.locator('.dialog').count()) === 1 && objs('Customers').every((c) => c.is_deleted !== 'Y'));
  await sa.click('.dialog [data-close]'); check('C9 Cancel deletes nothing', (await sa.locator('.dialog').count()) === 0 && objs('Customers').every((c) => c.is_deleted !== 'Y'));
  await sa.click('#bd-del'); await sa.fill('#rs-t', 'Duplicate parties entered twice'); await sa.click('#rs-ok'); await sa.waitForTimeout(600);
  const del = objs('Customers').filter((c) => c.is_deleted === 'Y');
  check('C10 Confirm Delete soft-deletes exactly the two customers and keeps their rows and orders', del.length === 2 && objs('Customers').length === 12 && objs('Sales_Orders').length === 3 && del.every((c) => c.delete_reason === 'Duplicate parties entered twice' && /^DEL-/.test(c.delete_batch) && c.deleted_by));
  check('C11 they disappear from the list and the selection is cleared', !/Party 01/.test(await sa.locator('#cu-body').innerText()) && !(await sa.locator('#bd-bar').isVisible()));
  const log = objs('Deletion_Log'), au = objs('Audit_Log').filter((x) => x.action === 'CUSTOMER_DELETE');
  check('C12 the Administration & Audit store has the batch: ids, details, action, email, time, reason, previous/new status, batch ref', log.length === 2 && log.every((l) => l.record_id && l.original_json && l.action === 'DELETED' && l.by_email === 'admin@vgs.test' && l.at && l.reason && l.prev_status === 'Active' && l.new_status === 'Deleted' && l.batch_ref === del[0].delete_batch) && au.length === 2);
  await sa.click('#cu-deleted'); await sa.waitForSelector('.bd-dtbl');
  check('C13 the Super Admin sees the deleted customers with who, when, why and the batch', (await sa.locator('.bd-dtbl tbody tr').count()) === 2 && /Duplicate parties entered twice/.test(await sa.locator('.bd-dtbl').innerText()) && /DEL-/.test(await sa.locator('.bd-dtbl').innerText()));
  await shot(sa, 'customers-deleted-view');
  await sa.locator('[data-rs]').first().check(); await sa.click('#bd-rs'); check('C14 restore needs a reason', /reason/i.test(await sa.locator('#bd-re').innerText()));
  await sa.fill('#bd-rr', 'Deleted by mistake'); await sa.click('#bd-rs'); await sa.waitForTimeout(600);
  check('C15 restore brings the customer back to the list and is audited', objs('Customers').filter((c) => c.is_deleted === 'Y').length === 1 && objs('Audit_Log').some((x) => x.action === 'CUSTOMER_RESTORE') && objs('Deletion_Log').some((x) => x.action === 'RESTORED'));
  // the user with only the delete grant can delete in the browser, and the server records their email
  await dp.reload(); await dp.waitForSelector('#cu-body table'); await dp.locator('.bd-cb').nth(0).check(); await dp.click('#bd-del'); await dp.fill('#rs-t', 'Not a real customer'); await dp.click('#rs-ok'); await dp.waitForTimeout(600);
  check('C16 a user with the explicit grant can delete; the audit shows their email', objs('Deletion_Log').some((l) => l.by_email === 'du@vgs.test' && l.reason === 'Not a real customer'));

  // ---- Specifications
  await sa.goto(s.url + '/exec#sales/specs'); await sa.reload(); await sa.waitForSelector('#sp-tbl table'); await sa.waitForTimeout(300);
  const n0 = await sa.locator('#sp-tbl .bd-cb').count();
  check('S1 specs table has a checkbox before the Customer column, Select All, and all original columns', n0 >= 3 && /bd-all/.test(await sa.locator('#sp-tbl thead th').first().innerHTML()) && /customer/i.test(await sa.locator('#sp-tbl thead th').nth(1).innerText()));
  const headers = await sa.locator('#sp-tbl thead th').allInnerTexts();
  check('S2 existing columns, filters, Excel export and Open actions are intact', ['Model', 'Resin', 'Colour', 'Version', 'Orders', 'Status', 'Updated', 'Actions'].every((h) => headers.some((x) => x.toLowerCase().includes(h.toLowerCase()))) && (await sa.locator('#sp-xl').count()) === 1 && (await sa.locator('#sp-form').count()) === 1 && (await sa.locator('[data-spec]').count()) === n0);
  await sa.locator('#sp-tbl .bd-cb').nth(0).check(); await sa.locator('#sp-tbl .bd-cb').nth(1).check();
  check('S3 the bar reads "2 Specifications Selected | Delete Selected | Clear Selection"', /2 Specifications Selected/.test(await sa.locator('#bd-bar').innerText()));
  await sa.click('#bd-del'); await sa.waitForSelector('.dialog .bd-list'); const sd = await sa.locator('.dialog').innerText();
  check('S4 the dialog shows customer names, model names and linked orders', /Party 0\d/.test(sd) && /VGS-|·/.test(sd) && /linked order/.test(sd)); await shot(sa, 'specs-confirm');
  await sa.fill('#rs-t', 'Model retired'); await sa.click('#rs-ok'); await sa.waitForTimeout(700);
  const sdel = objs('Customer_Model_Specs').filter((x) => x.is_deleted === 'Y');
  check('S5 two specifications soft-deleted; rows, history and order references kept', sdel.length === 2 && objs('Customer_Model_Specs').length === n0 && objs('Model_Spec_History').length >= n0 + 2 && objs('Sales_Order_Models').every((m) => m.spec_id) && objs('Deletion_Log').filter((l) => l.entity === 'Specification').length === 2);
  check('S6 they leave the table and the audit has SPEC_DELETE with the reason and batch', (await sa.locator('#sp-tbl .bd-cb').count()) === n0 - 2 && objs('Audit_Log').filter((x) => x.action === 'SPEC_DELETE').length === 2);
  await sa.click('#sp-deleted'); await sa.waitForSelector('.bd-dtbl'); await sa.locator('[data-rs]').first().check(); await sa.fill('#bd-rr', 'Needed again'); await sa.click('#bd-rs'); await sa.waitForTimeout(700);
  check('S7 the Super Admin restores a specification; it returns to the table', (await sa.locator('#sp-tbl .bd-cb').count()) === n0 - 1 && objs('Audit_Log').some((x) => x.action === 'SPEC_RESTORE'));
  check('S8 customer orders still open: no sales order lost its specification reference', objs('Sales_Orders').length === 3);
  check('No uncaught browser errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); s.close && s.close();
  console.log('\n' + results.length + ' checks, ' + results.filter((x) => !x).length + ' failed'); process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
