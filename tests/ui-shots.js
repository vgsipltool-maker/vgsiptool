/* Seeds a realistic TEST dataset and screenshots the main screens, for visual review against the approved UI reference.
   node tests/ui-shots.js [dir] [width] */
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const { start } = require('./devserver'); const { orderPayload } = require('./helpers');
const DIR = process.argv[2] || '/tmp/claude-0/ui'; const W = Number(process.argv[3] || 1440); fs.mkdirSync(DIR, { recursive: true });
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const today = () => new Date().toISOString().slice(0, 10);
(async () => {
  const s = await start(8150), t = s.t;
  const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail('admin@vgs.test'); u.must_change_password = false; c.repo.users.save(u); });
  const A = t.adminTok, P = (l, w, h, q, ty) => ({ pad_type: ty || 'Back', length_mm: l, width_mm: w, thickness_mm: h, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
  const c1 = t.mkCust({ customer_name: 'Alpha Coolers Pvt Ltd', city: 'Sonipat', phone: '9876500001', brand_name: 'Arctic' }), c2 = t.mkCust({ customer_name: 'Beta Industries', city: 'Delhi', phone: '9876500002', brand_name: 'Breeze' });
  const mk = (cu, models, extra) => t.ok('orders.create', { order: orderPayload(cu.customer_id, Object.assign({ models }, extra || {})), request_id: t.rid() }, A).order;
  const o1 = mk(c1, [{ model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [P(750, 500, 100, 400), P(500, 400, 100, 200, 'Side')] }, { model_name: 'VGS-6500', resin_type: 'Regular', pads: [P(600, 450, 75, 300)] }], { priority: 'Urgent' });
  const o2 = mk(c2, [{ model_name: 'VGS-7300', resin_type: 'Regular', pads: [P(750, 500, 100, 250)] }]); mk(c1, [{ model_name: 'VGS-7500', resin_type: 'Regular', pads: [P(700, 500, 100, 120)] }]);
  t.ok('orders.sendToProduction', { order_id: o1.order_id, expected_version: 1 }, A);
  t.ok('drafts.save', { order: { customer_id: c2.customer_id, entry_type: 'Order', models: [{ model_name: 'VGS-DRAFT', pads: [{ quantity: '12' }] }] } }, A);
  const sup = { supplier_name: 'Apex Polymers Pvt Ltd', contact_person: 'Ramesh Kumar', phone: '9876543210', email: 'ramesh@apex.example.com', gstin: '', address: 'Plot 12, Industrial Area', city: 'Panipat', payment_terms: '30 days' };
  const r1 = t.ok('rm.master.save', { kind: 'register', rm_type: 'Resin', grade: 'Resin Dura-X', min_stock: '2000', base_unit: 'KG', specification: 'Dura grade resin', supplier: Object.assign({}, sup, { gstin: gstin('06', 'ABCDE1234F', '1') }) }, A);
  const r2 = t.ok('rm.master.save', { kind: 'register', rm_type: 'Colour', grade: 'Green Pigment', specification: 'Green', supplier_id: r1.supplier_id }, A);
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: today(), supplier_id: r1.supplier_id, po_number: 'PO-1', invoice_number: 'INV-77', received_by: 'Ramesh' }, lines: [{ rm_id: r1.rm_id, batch_no: 'DX-1', package_type: 'Nug', packages: 20, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }, { rm_id: r2.rm_id, batch_no: 'GP-1', package_type: 'Bag', packages: 2, qty_per_package: 25, unit: 'KG', qc_status: 'Accepted' }] }, A);
  const b = await chromium.launch(); const cx = await b.newContext({ viewport: { width: W, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, A);
  const p = await cx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const go = async (h, name, sel, full) => { await p.goto(s.url + '/exec#' + h); if (sel) await p.waitForSelector(sel, { timeout: 8000 }).catch(() => console.log('NOSEL', h)); await p.waitForTimeout(500); await p.screenshot({ path: path.join(DIR, name + '.png'), fullPage: !!full }); };
  await go('sales/dashboard', '00-sales-dashboard', '.page');
  await go('sales/customers', '01-customers', '#cu-body table');
  await go('sales/new', '02-new-entry', '#of-cq', true);
  await go('sales/orders', '03-orders', '#or-body table');
  await go('order/' + o1.order_id, '04-order-detail', '.page', true);
  await go('sales/specs', '05-specs', '.page');
  await go('order/' + o1.order_id, '04b-order-progress', '.page'); await p.click('[data-tab=progress]'); await p.waitForTimeout(300); await p.screenshot({ path: path.join(DIR, '04b-order-progress.png') });
  await go('rm/dashboard', '06-rm-dashboard', '.page', true);
  await go('rm/stock', '07-rm-stock', '.page', true);
  await go('rm/master', '08-rm-master', '.page', true);
  await go('rm/inwards/new', '09-rm-inward-new', '.page', true);
  await go('rm/issues/new', '10-rm-issue-new', '.page', true);
  await go('rm/inwards', '11-rm-inwards', '.page', true);
  await go('rm/issues', '12-rm-issues', '.page', true);
  console.log('errors', errs.length, errs.slice(0, 3)); await b.close(); s.server.close();
})().catch((e) => { console.error(e); process.exit(2); });
