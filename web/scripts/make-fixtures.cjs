/* Writes REAL backend answers of home.month to src/test/fixtures/, so the React tests render what the server actually returns
   (not hand-made data). Run from web/:  node scripts/make-fixtures.cjs
   Uses the in-memory mock of Google Sheets (tests/helpers.js): proves the screen against the backend's shape, not live Google. */
const fs = require('fs'), path = require('path');
const { boot, orderPayload } = require('../../tests/helpers');

const t = boot({ planning: false });   // the product default: Planning and Schedule is switched OFF
const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores');
const sales = t.mkUser('Sales One', 'sales@vgs.test', 'Sales');
const c1 = t.mkCust({ customer_name: 'Alpha Coolers' }), c2 = t.mkCust({ customer_name: 'Beta Industries' });
const pad = (type, l, w, th, q) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: th, distributor_mm: 7, quantity: q, rate_per_cbm: 12000 });
const mk = (c, m, resin, pads) => t.ok('orders.create', { order: orderPayload(c.customer_id, { models: [{ model_name: m, resin_type: resin, color: 'Green', pads }] }), request_id: t.rid() }, t.adminTok).order.order_id;
/* New accounts must change their password on first sign-in (the app forces it). Fixtures show established users, so do that step first. */
t.ok('auth.changePassword', { current: 'Adm1nPass!', next: 'Adm1nPass2' }, t.adminTok);
[stores, sales].forEach((tok) => t.ok('auth.changePassword', { current: 'Sales1234', next: 'Sales5678' }, tok));
mk(c1, 'VGS-7200', 'Dura', [pad('Back', 750, 500, 100, 100), pad('Side', 500, 400, 100, 40)]);
mk(c2, 'VGS-7300', 'Regular', [pad('Back', 750, 500, 100, 20)]);

const out = path.join(__dirname, '..', 'src', 'test', 'fixtures'); fs.mkdirSync(out, { recursive: true });
const save = (name, tok) => { const d = t.ok('home.month', {}, tok); fs.writeFileSync(path.join(out, name), JSON.stringify(d, null, 1)); return d; };
const a = save('home-month-admin.json', t.adminTok), s = save('home-month-stores.json', stores), sl = save('home-month-sales.json', sales);
const meta = (tok, name) => fs.writeFileSync(path.join(out, name), JSON.stringify(t.ok('meta.get', {}, tok), null, 1));
meta(t.adminTok, 'meta-admin.json'); meta(stores, 'meta-stores.json'); meta(sales, 'meta-sales.json');
console.log('admin kpi', JSON.stringify(a.kpi && { total: a.kpi.total_orders, amount: a.kpi.order_amount }), '| stores kpi', s.kpi, '| sales dispatch_amount', sl.kpi && sl.kpi.dispatch_amount);
