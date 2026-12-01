const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMockEnv } = require('./mock-gas');

const BACKEND = process.env.BACKEND_DIR || path.join(__dirname, '..', 'backend');
const ALL_FILES = ['Core.gs', 'RMCore.gs', 'Service.gs', 'Access.gs', 'ServiceSales.gs', 'RMService.gs', 'RMMaster.gs', 'RMInward.gs', 'RMIssue.gs', 'RMIssues.gs', 'RMStock.gs', 'RMStockReport.gs', 'RMReconcile.gs', 'RMConsumption.gs', 'ProdResin.gs', 'ProdCutting.gs', 'ProdPacking.gs', 'ProdPackingOps.gs', 'ProdDispatch.gs', 'ProdFinishedGoods.gs', 'ProdFGStock.gs', 'ProdPlanning.gs', 'ProdPlanFlow.gs', 'ProdDashboard.gs', 'ProdCommand.gs', 'HomeMonth.gs', 'DatabaseRouting.gs', 'Journal.gs', 'SheetsRepo.gs', 'Code.gs', 'Setup.gs', 'Setup7.gs'];
// Apps Script loads files in project order, which the owner can change. FILE_ORDER=reverse proves the code does not depend on it.
const filesFor = (reverse) => (reverse || process.env.FILE_ORDER === 'reverse') ? ALL_FILES.slice().reverse() : ALL_FILES;

/** Fresh Apps Script world: the real backend files + mock Google services, set up with the real setupAll() routine. */
function boot(opts = {}) {
  const multi = opts.multi !== undefined ? opts.multi : process.env.VGS_MULTI === '1';
  const env = createMockEnv({ multi });
  const sandbox = vm.createContext(Object.assign({ console }, env.globals));
  filesFor(opts.reverse).forEach(f => vm.runInContext(fs.readFileSync(path.join(BACKEND, f), 'utf8'), sandbox, { filename: f }));
  if (opts.folder === false) env.state.skipFolder = true;
  if (multi) { const r = vm.runInContext('setupAllSeven()', sandbox); if (!r.ready) throw new Error('setupAllSeven not ready: ' + JSON.stringify(r.report.map(x => [x.name, x.conflicts, x.errors]))); }
  else vm.runInContext('setupAll()', sandbox);                      // the real set-up routine: tabs, private folder, data key
  if (opts.folder === false) { delete env.state.props.ATTACHMENT_FOLDER_ID; }
  env.state.enforceLock = true;                                     // from here on, unlocked writes throw
  const VGS = vm.runInContext('VGS', sandbox);
  VGS.DEBUG_CACHE_VERIFY = true;                                    // every write re-reads the sheet and compares it with the read cache
  const gctx = () => VGS.gasContext();

  const call = (action, payload, token, net) => JSON.parse(sandbox.apiCall(JSON.stringify({ token, action, payload: payload || {}, net })));   // net: only the HTTP server sets it (network access tests)
  const ok = (action, payload, token) => {
    const r = call(action, payload, token);
    if (!r.ok) throw new Error(action + ' failed: ' + r.error.code + ' ' + r.error.message + ' ' + JSON.stringify(r.error.details));
    return r.data;
  };
  const admin = VGS.bootstrapAdmin(gctx(), 'Test Admin', 'admin@vgs.test', 'Adm1nPass!');
  if (opts.planning !== false && process.env.VGS_PLAN !== 'off') {   // legacy suites exercise Planning: switch the module on (the product default is OFF)
    const w = () => gctx().repo.t('System_Settings').save('setting_key', { setting_key: 'module_planning', setting_value: 'on', updated_at: gctx().now(), updated_by: 'test' });
    const lk = gctx().lock; if (lk && lk.run) lk.run(w); else w();
  }
  const login = (email, pw) => ok('auth.login', { email, password: pw }).token;
  const adminTok = login('admin@vgs.test', 'Adm1nPass!');
  const mkUser = (name, email, role = 'Sales') => {
    ok('users.save', { user: { name, email, role, status: 'Active', password: 'Sales1234' } }, adminTok);
    return login(email, 'Sales1234');
  };
  let n = 0;
  const mkCust = (over = {}, tok = adminTok) => ok('customers.save', { customer: Object.assign({ customer_name: 'Test Party ' + (++n), city: 'Sonipat', phone: '98765 4' + String(1000 + n), rate_per_cbm: '12000' }, over) }, tok).customer;
  return { env, sandbox, VGS, call, ok, login, adminTok, mkUser, mkCust, admin, gctx,
    sheet: (name) => env.ss.getSheetByName(name),
    rows: (name) => env.ss.getSheetByName(name).grid.slice(1).filter(r => r.some(x => x !== '')),
    rid: () => 'req-' + Math.random().toString(36).slice(2, 12) };
}

/** Dates relative to today so the default order never turns overdue as the calendar moves on. */
const ahead = (n) => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);
const pad = (type, l, w, t, d, q, r) => ({ pad_type: type, length_mm: l, width_mm: w, thickness_mm: t, distributor_mm: d, quantity: q, rate_per_cbm: r });
function orderPayload(custId, over = {}) {
  return Object.assign({
    order_date: '2026-11-03', customer_id: custId, customer_po: 'PO-7781', entry_type: 'Order', order_source: 'WhatsApp',
    committed_dispatch_date: ahead(7), expected_delivery_date: ahead(10), priority: 'Normal',
    payment_terms: '30 days', delivery_address: 'Plot 5, Sonipat', packing_instructions: 'Wrap in film', remarks: '',
    models: [
      { model_name: 'VGS-6500', resin_type: 'Regular', color: '', pads: [pad('Back', 600, 450, 75, 7, 100, 12000), pad('Side', 600, 300, 75, 7, 60, 12000)] },
      { model_name: 'VGS-7200', resin_type: 'Dura', color: 'Green', pads: [pad('Back', 750, 500, 100, 8, 40, 12000)] }
    ]
  }, over);
}
module.exports = { boot, orderPayload, pad, ALL_FILES };
