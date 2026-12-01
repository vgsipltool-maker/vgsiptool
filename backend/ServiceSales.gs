/**
 * VGSIPL Sales Management — ServiceSales.gs
 * The Sales module: customers, party-wise model specifications (saved automatically from the first order, reused on repeat orders),
 * sales orders with revisions, and the production handover event. All rules are enforced here, never in the browser.
 *
 * Multi-sheet saves: detail rows are written first (tagged with the new items_version) and the Sales_Orders header row LAST.
 * The header row is the commit point; readers ignore detail rows from an uncommitted attempt, and repairIntegrity() removes them.
 * Side effects that follow the commit (saving a first-time model specification, linking attachments) are idempotent and are
 * repeated if the same submission is retried, so a crash between the commit and the side effect heals itself.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.modules = VGS.modules || [];

/* =====================================================================================================
   Customers
   ===================================================================================================== */
VGS.sales = VGS.sales || {};

VGS.sales.customerView = function (c, bank) {
  return { customer_id: c.customer_id, customer_name: c.customer_name, brand_name: c.brand_name, city: c.city, contact_person: c.contact_person,
    phone: c.phone, gstin: c.gstin, email: c.email, rate_per_cbm: c.rate_per_cbm, status: c.status, version: c.version,
    has_account: !!(bank && bank.account_enc), account_masked: bank && bank.last4 ? '••••' + bank.last4 : '',
    billing_address: c.billing_address || '', delivery_address: c.delivery_address || '', payment_terms: c.payment_terms || '',
    created_at: c.created_at, created_by: c.created_by, updated_at: c.updated_at, updated_by: c.updated_by };
};
/* ---------- soft deletion (customers, party-wise specifications): nothing is erased; Super Admin restores ---------- */
VGS.sales.isDeleted = function (r) { return !!r && (r.is_deleted === 'Y' || r.is_deleted === true || r.is_deleted === 'TRUE'); };
VGS.sales.orderCounts = function (ctx) {
  var byCust = {}, bySpec = {}, seen = {};
  ctx.repo.t('Sales_Orders').all().forEach(function (o) { byCust[o.customer_id] = (byCust[o.customer_id] || 0) + 1; });
  ctx.repo.t('Sales_Order_Models').all().forEach(function (m) { if (!m.spec_id) return; var k = m.spec_id + '|' + m.order_id; if (!seen[k]) { seen[k] = 1; bySpec[m.spec_id] = (bySpec[m.spec_id] || 0) + 1; } });
  return { byCust: byCust, bySpec: bySpec };
};
VGS.sales.delInput = function (p, what) {
  var ids = Array.isArray(p.ids) ? p.ids.map(function (x) { return VGS.util.str(x, 40); }).filter(Boolean) : [], seen = {}; ids = ids.filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; });
  if (!ids.length) throw VGS.Err('VALIDATION', 'Select at least one ' + what + '.');
  if (ids.length > 200) throw VGS.Err('VALIDATION', 'Select 200 or fewer at a time.');
  var reason = VGS.util.str(p.reason, 500);
  if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter a reason.', [{ path: 'reason', message: 'A reason is required.' }]);
  if (p.confirm !== true) throw VGS.Err('VALIDATION', 'Confirm the action.');
  return { ids: ids, reason: reason };
};
VGS.sales.delLog = function (ctx, user, batch, entity, rec, label, action, prevSt, newSt, reason, linked, original) {
  ctx.repo.t('Deletion_Log').insert([{ log_id: VGS.util.shortId('DL', ctx.uuid()), batch_ref: batch, entity: entity, record_id: rec, record_label: label, action: action, prev_status: prevSt, new_status: newSt,
    reason: reason, by_email: user.email || '', by_name: user.name, at: ctx.now(), linked_orders: linked, original_json: JSON.stringify(original) }]);
};
/* ---------- duplicate detection (SAL-002) and Excel import (SAL-001) ---------- */
VGS.ADDITIVE_TABS = VGS.ADDITIVE_TABS || {}; VGS.ADDITIVE_TABS.Customers = 1; VGS.ADDITIVE_TABS.Order_Drafts = 1; VGS.ADDITIVE_TABS.Customer_Model_Specs = 1; VGS.ADDITIVE_TABS.Deletion_Log = 1;   // Customers: three columns are appended to an existing tab; Order_Drafts: a new tab. Nothing else is touched
VGS.sales.ensureCols = function (ctx) {
  if (ctx._custColsOk) return; var names = ['Customers', 'Order_Drafts', 'Customer_Model_Specs', 'Deletion_Log'], sig = 'sales.custcols.' + VGS.SCHEMA.Customers.length + '.' + VGS.SCHEMA.Order_Drafts.length + '.' + VGS.SCHEMA.Customer_Model_Specs.length + '.' + VGS.SCHEMA.Deletion_Log.length;
  try { if (ctx.kv.get(sig) === '1') { ctx._custColsOk = true; return; } } catch (e) { /* no cache: just check */ }
  if (ctx.repo.schemaGaps(names).length) ctx.lock.run(function () {
    var done = ctx.repo.addMissing(names);
    if (done.length) VGS.audit(ctx, null, done.map(function (g) { return { module: 'Customers', ref_type: 'Schema', ref_id: g.tab, action: 'SCHEMA_UPGRADE', field: g.missing_tab ? 'tab created' : 'columns added', from: '', to: g.columns.join(', '), reason: 'Additive upgrade: customer addresses / payment terms and the Sales Draft tab' }; }));
  });
  try { ctx.kv.put(sig, '1', 600); } catch (e) { /* ignore */ } ctx._custColsOk = true;
};
VGS.sales.normName = function (s) {
  var stop = { pvt: 1, private: 1, ltd: 1, limited: 1, llp: 1, co: 1, company: 1, inc: 1, the: 1, and: 1, ms: 1, m: 1 };
  return String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(function (w) { return w && !stop[w]; }).join(' ');
};
VGS.sales.lev = function (a, b) {
  var i, j, p = [], c; for (j = 0; j <= b.length; j++) p[j] = j;
  for (i = 1; i <= a.length; i++) { var prev = p[0]; p[0] = i; for (j = 1; j <= b.length; j++) { c = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)); prev = c; } }
  return p[b.length];
};
/** Similar, but not the same customer + city: same name once company words and punctuation are ignored, one name inside the other, or a one/two-letter typo. */
VGS.sales.similarName = function (a, b) {
  var x = VGS.sales.normName(a), y = VGS.sales.normName(b); if (!x || !y) return false; if (x === y) return true;
  if ((x.match(/\d+/g) || []).join('-') !== (y.match(/\d+/g) || []).join('-')) return false;   // "Unit 1" and "Unit 2" are different customers
  var nx = x.replace(/ /g, ''), ny = y.replace(/ /g, ''); if (nx === ny) return true;
  if (Math.min(nx.length, ny.length) >= 5 && (nx.indexOf(ny) >= 0 || ny.indexOf(nx) >= 0)) return true;
  return Math.min(nx.length, ny.length) >= 6 && VGS.sales.lev(nx, ny) <= (Math.max(nx.length, ny.length) >= 12 ? 2 : 1);
};
VGS.sales.phoneKey = function (s) { var d = String(s || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : d; };
VGS.sales.matchOf = function (m) { return { customer_id: m.id, customer_name: m.name, city: m.city, phone: m.phone, gstin: m.gstin, where: m.where }; };
/** One candidate against a pool of {id,name,city,phone,gstin,where}. blocks: exact GSTIN or same name + city. warns: similar name, shared phone. */
VGS.sales.dupScan = function (cand, pool, selfId) {
  var key = VGS.customerKey(cand.customer_name, cand.city), gst = String(cand.gstin || '').toUpperCase(), ph = VGS.sales.phoneKey(cand.phone), out = { blocks: [], warns: [] }, seen = {};
  pool.forEach(function (m) {
    if (selfId && m.id === selfId) return;
    var sameKey = VGS.customerKey(m.name, m.city) === key, sameGst = gst && m.gstin && String(m.gstin).toUpperCase() === gst;
    if (sameKey) out.blocks.push({ kind: 'same_name_city', field: 'customer_name', message: 'A customer named "' + m.name + '" in ' + m.city + ' already exists (' + (m.where === 'existing' ? m.id : m.where) + ').', matches: [VGS.sales.matchOf(m)] });
    if (sameGst) out.blocks.push({ kind: 'same_gstin', field: 'gstin', message: 'This GSTIN already belongs to ' + m.name + ' (' + (m.where === 'existing' ? m.id : m.where) + ').', matches: [VGS.sales.matchOf(m)] });
    if (!sameKey && VGS.sales.similarName(cand.customer_name, m.name)) out.warns.push({ kind: 'similar_name', field: 'customer_name', message: 'Similar to existing customer "' + m.name + '" (' + m.city + ', ' + (m.where === 'existing' ? m.id : m.where) + ').', matches: [VGS.sales.matchOf(m)] });
    if (ph && VGS.sales.phoneKey(m.phone) === ph && !seen[m.id + '|p']) { seen[m.id + '|p'] = 1; out.warns.push({ kind: 'shared_phone', field: 'phone', message: 'The phone number is also used by ' + m.name + ' (' + (m.where === 'existing' ? m.id : m.where) + ').', matches: [VGS.sales.matchOf(m)] }); }
  });
  return out;
};
VGS.sales.poolOf = function (ctx) { return ctx.repo.t('Customers').all().map(function (c) { return { id: c.customer_id, name: c.customer_name, city: c.city, phone: c.phone, gstin: c.gstin, where: 'existing' }; }); };
VGS.sales.IMPORT_FIELDS = ['customer_id', 'customer_name', 'brand_name', 'city', 'contact_person', 'phone', 'email', 'gstin', 'account_number', 'rate_per_cbm', 'billing_address', 'delivery_address', 'payment_terms', 'status'];
/** Checks every row of an upload. Pure read: nothing is written. Used by the preview and again, inside the lock, by the confirm step. */
VGS.sales.importCheck = function (ctx, user, rows) {
  var U = VGS.util, isAdmin = VGS.perm.isAdmin(user), pool = VGS.sales.poolOf(ctx), ids = {}, res = [];
  pool.forEach(function (m) { ids[m.id] = 1; });
  rows.forEach(function (r, i) {
    var rowNo = Number(r.row) || (i + 2), errs = [], warns = [], notes = [];
    var cand = { customer_name: U.str(r.customer_name, 200), brand_name: U.str(r.brand_name, 120), city: U.str(r.city, 100), contact_person: U.str(r.contact_person, 120), phone: U.str(r.phone, 40), gstin: U.str(r.gstin, 20).toUpperCase(),
      email: U.str(r.email, 200).toLowerCase(), rate_per_cbm: r.rate_per_cbm, billing_address: String(r.billing_address == null ? '' : r.billing_address), delivery_address: String(r.delivery_address == null ? '' : r.delivery_address), payment_terms: String(r.payment_terms == null ? '' : r.payment_terms),
      status: U.str(r.status, 20) };
    var acct = r.account_number === undefined || r.account_number === null ? '' : String(r.account_number).replace(/\s/g, ''); if (acct) cand.account_number = acct;
    VGS.validateCustomer(cand, isAdmin).forEach(function (e) { errs.push({ field: e.path, message: e.message }); });
    if (acct && !isAdmin) errs.push({ field: 'account_number', message: 'Only an administrator can import bank account numbers.' });
    if (cand.status && ['Active', 'Inactive'].indexOf(cand.status) < 0) errs.push({ field: 'status', message: 'Status must be Active or Inactive.' });
    if (cand.status === 'Inactive' && !isAdmin) errs.push({ field: 'status', message: 'Only an administrator can import an Inactive customer.' });
    var given = U.str(r.customer_id, 40); if (given) { if (ids[given]) errs.push({ field: 'customer_id', message: given + ' already exists. Import never overwrites a customer; change it from the Customer List.' }); else notes.push('The ID "' + given + '" in the file is ignored: a new ID is issued by the system.'); }
    if (!errs.some(function (e) { return e.field === 'customer_name' || e.field === 'city'; })) {
      var sc = VGS.sales.dupScan(cand, pool, ''); sc.blocks.forEach(function (b) { errs.push({ field: b.field, message: b.message, matches: b.matches, kind: b.kind }); }); sc.warns.forEach(function (w) { warns.push(w); });
    } else if (cand.gstin && !errs.some(function (e) { return e.field === 'gstin'; })) {
      pool.forEach(function (m) { if (m.gstin && String(m.gstin).toUpperCase() === cand.gstin) errs.push({ field: 'gstin', message: 'This GSTIN already belongs to ' + m.name + ' (' + (m.where === 'existing' ? m.id : m.where) + ').', matches: [VGS.sales.matchOf(m)], kind: 'same_gstin' }); });
    }
    if (!errs.length) pool.push({ id: 'file row ' + rowNo, name: cand.customer_name, city: cand.city, phone: cand.phone, gstin: cand.gstin, where: 'file row ' + rowNo });
    res.push({ row: rowNo, status: errs.length ? 'error' : warns.length ? 'review' : 'ok', errors: errs, warnings: warns, notes: notes, customer: cand });
  });
  return res;
};
VGS.sales.snapshot = function (c) {
  return JSON.stringify({ customer_id: c.customer_id, customer_name: c.customer_name, brand_name: c.brand_name, city: c.city,
    contact_person: c.contact_person, phone: c.phone, gstin: c.gstin, email: c.email, rate_per_cbm: c.rate_per_cbm });
};

/* =====================================================================================================
   Party-wise model specifications
   ===================================================================================================== */
VGS.sales.cmKey = function (customerId, modelKey) { return customerId + '|' + modelKey; };

VGS.sales.padsOf = function (ctx, specId, version) {
  return ctx.repo.t('Model_Pad_Specs').all().filter(function (p) { return p.spec_id === specId && p.spec_version === version; })
    .sort(function (a, b) { return a.pad_seq - b.pad_seq; })
    .map(function (p) { return { pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm }; });
};
VGS.sales.specByKey = function (ctx, customerId, modelKey) {
  var k = VGS.sales.cmKey(customerId, modelKey);
  return ctx.repo.t('Customer_Model_Specs').all().filter(function (s) { return s.cm_key === k; })[0] || null;
};
VGS.sales.specView = function (ctx, s, withPads) {
  var o = { spec_id: s.spec_id, customer_id: s.customer_id, customer_name: s.customer_name, model_name: s.model_name, resin_type: s.resin_type, color: s.color,
    version: s.version, status: s.status, source_order_id: s.source_order_id, created_at: s.created_at, created_by: s.created_by, updated_at: s.updated_at, updated_by: s.updated_by };
  if (withPads !== false) o.pads = VGS.sales.padsOf(ctx, s.spec_id, s.version);
  return o;
};
/** Write a specification version: pad rows first, then the spec row (the commit point), then the history row. */
VGS.sales.writeSpec = function (ctx, user, spec, content, action, reason, changes, sourceOrderId) {
  var pads = content.pads.map(function (p, i) {
    return { pad_spec_id: spec.spec_id + '/v' + spec.version + '/' + (i + 1), spec_id: spec.spec_id, spec_version: spec.version, pad_seq: i + 1, pad_type: p.pad_type,
      length_mm: Number(p.length_mm), width_mm: Number(p.width_mm), thickness_mm: Number(p.thickness_mm), distributor_mm: Number(p.distributor_mm) };
  });
  ctx.repo.t('Model_Pad_Specs').purge(function (r) { return r.spec_id === spec.spec_id && r.spec_version === spec.version; });   // leftovers of an interrupted attempt
  ctx.repo.t('Model_Pad_Specs').insert(pads);
  ctx.repo.t('Customer_Model_Specs').save('spec_id', spec);                                   // commit point
  var snap = JSON.stringify({ resin_type: content.resin_type, color: content.color, pads: content.pads.map(function (p) { return { pad_type: p.pad_type, length_mm: Number(p.length_mm), width_mm: Number(p.width_mm), thickness_mm: Number(p.thickness_mm), distributor_mm: Number(p.distributor_mm) }; }) });
  ctx.repo.t('Model_Spec_History').insert([{ history_id: VGS.util.shortId('SH', ctx.uuid()), spec_id: spec.spec_id, customer_id: spec.customer_id, model_name: spec.model_name,
    version: spec.version, action: action, timestamp: ctx.now(), user_id: user ? user.user_id : 'system', user_name: user ? user.name : 'System', reason: reason || '',
    source_order_id: sourceOrderId || '', changes_json: JSON.stringify(changes || []), snapshot_json: snap }]);
  if (action === 'DELETED' || action === 'UNDELETED') return;   // the delete / restore handlers write their own audit rows
  VGS.audit(ctx, user, [{ module: 'Model Specs', action: action === 'CREATED' ? 'SPEC_CREATE' : action === 'UPDATED' ? 'SPEC_UPDATE' : 'SPEC_STATUS', ref_type: 'ModelSpec', ref_id: spec.spec_id,
    field: spec.customer_name + ' · ' + spec.model_name + ' · v' + spec.version, from: (changes && changes.length) ? changes.map(function (c) { return c.field + ': ' + c.from; }).join('; ') : '',
    to: (changes && changes.length) ? changes.map(function (c) { return c.field + ': ' + c.to; }).join('; ') : action, reason: reason }]);
};
/**
 * Make sure every model line of a committed order has a saved specification for (customer, model). A model the customer has never ordered
 * becomes a new saved specification (version 1) taken from this order's line. An existing specification is NEVER changed here.
 * Idempotent: the unique key is customer + normalised model name, and the whole save runs under the script lock, so two people
 * saving the first order for the same model at the same moment produce exactly one record.
 */
VGS.sales.ensureSpecs = function (ctx, user, header, models) {
  var created = [];
  models.forEach(function (m) {
    var existing = VGS.sales.specByKey(ctx, header.customer_id, m.model_key);
    if (existing) return;
    var spec = { spec_id: m.spec_id || VGS.util.shortId('SPEC', ctx.uuid()), cm_key: VGS.sales.cmKey(header.customer_id, m.model_key), customer_id: header.customer_id,
      customer_name: header.customer_name, model_key: m.model_key, model_name: m.model_name, resin_type: m.resin_type, color: m.color, version: 1, status: 'Active',
      source_order_id: header.order_id, created_at: ctx.now(), created_by: user ? user.name : 'System', updated_at: ctx.now(), updated_by: user ? user.name : 'System' };
    VGS.sales.writeSpec(ctx, user, spec, VGS.spec.content(m), 'CREATED', 'Saved automatically from the first order for this model', [], header.order_id);
    created.push(spec.spec_id);
  });
  return created;
};

/* =====================================================================================================
   Orders: storage helpers
   ===================================================================================================== */
VGS.sales.loadOrder = function (ctx, id, itemsVersion) {
  var h = ctx.repo.t('Sales_Orders').all().filter(function (o) { return o.order_id === id; })[0];
  if (!h) throw VGS.Err('NOT_FOUND', 'Order ' + id + ' was not found.');
  var iv = itemsVersion || h.items_version;
  var ms = ctx.repo.t('Sales_Order_Models').all().filter(function (m) { return m.order_id === id && m.items_version === iv; }).sort(function (a, b) { return a.model_seq - b.model_seq; });
  var ps = ctx.repo.t('Sales_Order_Pads').all().filter(function (p) { return p.order_id === id && p.items_version === iv; });
  var models = ms.map(function (m) {
    var pads = ps.filter(function (p) { return p.model_line_id === m.model_line_id; }).sort(function (a, b) { return a.pad_seq - b.pad_seq; }).map(function (p) {
      return { line_id: p.pad_line_id, pad_seq: p.pad_seq, pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm,
        distributor_mm: p.distributor_mm, quantity: p.quantity, rate_per_cbm: p.rate_per_cbm, cbm: p.cbm, amount: p.amount };
    });
    return { line_id: m.model_line_id, model_seq: m.model_seq, model_name: m.model_name, model_key: m.model_key, resin_type: m.resin_type, color: m.color,
      spec_id: m.spec_id, spec_version: m.spec_version, total_qty: m.total_qty, total_cbm: m.total_cbm, total_amount: m.total_amount, pads: pads };
  });
  return { header: h, models: models };
};
VGS.sales.writeLines = function (ctx, header, models) {
  var mrows = [], prows = [];
  models.forEach(function (m) {
    mrows.push({ model_line_id: m.line_id, order_id: header.order_id, items_version: header.items_version, model_seq: m.model_seq, model_name: m.model_name, model_key: m.model_key,
      resin_type: m.resin_type, color: m.color, spec_id: m.spec_id, spec_version: m.spec_version, total_qty: m.total_qty, total_cbm: m.total_cbm, total_amount: m.total_amount });
    m.pads.forEach(function (p) {
      prows.push({ pad_line_id: p.line_id, model_line_id: m.line_id, order_id: header.order_id, items_version: header.items_version, pad_seq: p.pad_seq, pad_type: p.pad_type,
        length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm, quantity: p.quantity, rate_per_cbm: p.rate_per_cbm,
        cbm: p.cbm, amount: p.amount });
    });
  });
  // an earlier attempt that crashed before its header row was written may have left rows at this version; drop them first
  ctx.repo.t('Sales_Order_Models').purge(function (r) { return r.order_id === header.order_id && r.items_version >= header.items_version; });
  ctx.repo.t('Sales_Order_Pads').purge(function (r) { return r.order_id === header.order_id && r.items_version >= header.items_version; });
  ctx.repo.t('Sales_Order_Models').insert(mrows);
  ctx.repo.t('Sales_Order_Pads').insert(prows);
};
VGS.sales.statusEvent = function (ctx, user, h, event, from, to, note) {
  ctx.repo.t('Order_Status_History').insert([{ event_id: VGS.util.shortId('EV', ctx.uuid()), order_id: h.order_id, timestamp: ctx.now(), event: event, from_status: from, to_status: to,
    revision: h.revision, user_id: user ? user.user_id : 'system', user_name: user ? user.name : 'System', role: user ? user.role : '', note: VGS.util.str(note, 500) }]);
};
VGS.sales.parseJson = function (s, d) { try { return s ? JSON.parse(s) : d; } catch (e) { return d; } };

/** The order exactly as the screens need it. Never contains bank details. */
VGS.sales.orderView = function (ctx, user, cur) {
  var h = cur.header, st = _settings(ctx), o = VGS.util.clone(h);
  delete o.customer_snapshot_json; delete o.request_id; delete o.created_by_id;
  o.customer = VGS.sales.parseJson(h.customer_snapshot_json, {});
  o.revision_pending = h.revision_ack === 'PENDING';
  o.models = VGS.util.clone(cur.models).map(function (m) {
    var s = m.spec_id ? ctx.repo.t('Customer_Model_Specs').all().filter(function (x) { return x.spec_id === m.spec_id; })[0] : null, state = 'none', diffs = [];
    if (s) {
      var saved = { resin_type: s.resin_type, color: s.color, pads: VGS.sales.padsOf(ctx, s.spec_id, s.version) };
      diffs = VGS.spec.diff(saved, VGS.spec.content(m)); state = diffs.length ? 'differs' : 'matches';
      m.spec_current_version = s.version; m.spec_status = s.status;
    }
    m.spec_state = state; m.spec_diffs = diffs; return m;
  });
  o.attachments = ctx.repo.t('Order_Attachments').all().filter(function (a) { return a.order_id === h.order_id && a.status === 'Active'; })
    .map(function (a) { return { attachment_id: a.attachment_id, name: a.name, mime: a.mime, size: a.size, uploaded_by: a.uploaded_by, uploaded_at: a.uploaded_at }; });
  var wf = function (ev) { return VGS.workflow.check(user.role, h.status, ev) === ''; };
  var mayRevise = VGS.perm.canRevise(user, h) && (user.role === 'Admin' || st.sales_edit_others || h.created_by_id === user.user_id);
  o.can = { revise: mayRevise, send: wf('SEND_TO_PRODUCTION'), cancel: wf('CANCEL'), updateSpecs: user.role === 'Admin' || (user.role === 'Sales' && st.sales_update_specs) };
  return o;
};
VGS.sales.listRow = function (h) {
  var r = VGS.util.clone(h);
  ['customer_snapshot_json', 'request_id', 'created_by_id', 'delivery_address', 'packing_instructions', 'remarks', 'items_version', 'seq', 'year'].forEach(function (k) { delete r[k]; });
  r.revision_pending = h.revision_ack === 'PENDING';
  try { var sn = JSON.parse(h.customer_snapshot_json || '{}'); r.brand_name = String(sn.brand_name || ''); } catch (e) { r.brand_name = ''; }
  return r;
};

/** Attachments chosen on the form: each must be this user's own staged upload or already on this order. Checked before anything is written. */
VGS.sales.checkAttachmentIds = function (ctx, user, orderId, ids) {
  ids = Array.isArray(ids) ? ids.filter(function (x, i, a) { return x && a.indexOf(x) === i; }) : [];
  if (ids.length > VGS.CONST.MAX_ATTACHMENTS) throw VGS.Err('VALIDATION', 'Too many attachments.', [{ path: 'attachments', message: 'At most ' + VGS.CONST.MAX_ATTACHMENTS + ' files.' }]);
  var all = ctx.repo.t('Order_Attachments').all();
  ids.forEach(function (id) {
    var a = all.filter(function (x) { return x.attachment_id === id; })[0];
    if (!a || !((a.status === 'Staged' && a.uploaded_by_id === user.user_id) || (a.order_id === orderId && a.status === 'Active')))
      throw VGS.Err('VALIDATION', 'An attachment is not valid.', [{ path: 'attachments', message: 'Unknown attachment. Upload the file again.' }]);
  });
  return ids;
};
VGS.sales.applyAttachments = function (ctx, orderId, ids) {
  var tbl = ctx.repo.t('Order_Attachments'), now = ctx.now(), out = { added: [], removed: [] };
  tbl.all().forEach(function (a) {
    var want = ids.indexOf(a.attachment_id) >= 0;
    if (want && !(a.order_id === orderId && a.status === 'Active')) { a.order_id = orderId; a.status = 'Active'; tbl.save('attachment_id', a); out.added.push(a.name); }
    else if (!want && a.order_id === orderId && a.status === 'Active') { a.status = 'Removed'; tbl.save('attachment_id', a); out.removed.push(a.name); }
  });
  return out;
};

VGS.sales.resinsFor = function (ctx, extra) {
  var l = _settings(ctx).resin_types.slice();
  (extra || []).forEach(function (r) { if (r && l.indexOf(r) < 0) l.push(r); });
  return l;
};

/* =====================================================================================================
   Workflow: one place where an order's status changes. Sales fires SEND_TO_PRODUCTION and CANCEL; later modules fire the rest.
   ===================================================================================================== */
VGS.sales.applyEvent = function (ctx, user, orderId, event, o) {
  o = o || {};
  var ev = VGS.workflow.EVENTS[event];
  if (!ev) throw VGS.Err('VALIDATION', 'Unknown workflow event.');
  var note = VGS.util.str(o.note, 500);
  if (event === 'CANCEL' && note.length < 3) throw VGS.Err('VALIDATION', 'Enter a reason for cancelling.', [{ path: 'reason', message: 'A reason is required.' }]);
  return ctx.lock.run(function () {
    var cur = VGS.sales.loadOrder(ctx, orderId), h = cur.header;
    var why = VGS.workflow.check(user ? user.role : '', h.status, event);
    if (why) throw VGS.Err('FORBIDDEN', why);
    if (o.expected_version !== undefined && Number(o.expected_version) !== h.version)
      throw VGS.Err('CONFLICT', 'This order was changed by ' + (h.updated_by || 'someone else') + ' after you opened it. Reload it and try again.', { current_version: h.version });
    var prevStatus = h.status, now = ctx.now(), n = Object.assign({}, h);
    if (ev.to) n.status = ev.to;
    if (event === 'SEND_TO_PRODUCTION') { n.handed_over_at = now; n.handed_over_by = user.name; }
    if (event === 'CANCEL') n.cancel_reason = note;
    if (event === 'REVISION_ACKNOWLEDGED') {
      if (h.revision_ack !== 'PENDING') throw VGS.Err('VALIDATION', 'There is no revision waiting to be acknowledged.');
      n.revision_ack = 'ACKNOWLEDGED';
    }
    n.version = h.version + 1; n.updated_at = now; n.updated_by = user ? user.name : 'System';
    ctx.repo.t('Sales_Orders').save('order_id', n);                    // commit point
    VGS.sales.statusEvent(ctx, user, n, event, prevStatus, n.status, note);
    VGS.audit(ctx, user, [{ module: 'Sales Orders', action: event, ref_type: 'Order', ref_id: orderId, field: 'status', from: prevStatus, to: n.status, reason: note }]);
    return { order: VGS.sales.orderView(ctx, user || { role: '' }, { header: n, models: cur.models }) };
  });
};

/** Repair: removes detail rows that never reached a committed header, re-creates missing first-order specifications, verifies the audit chain. */
VGS.repairIntegrity = function (ctx) {
  return ctx.lock.run(function () {
    var hs = ctx.repo.t('Sales_Orders').all(), cur = {};
    hs.forEach(function (h) { cur[h.order_id] = h.items_version; });
    var bad = function (r) { return cur[r.order_id] === undefined || r.items_version > cur[r.order_id]; };
    var removed = ctx.repo.t('Sales_Order_Models').purge(bad) + ctx.repo.t('Sales_Order_Pads').purge(bad);
    var replay = 0;
    hs.forEach(function (h) {
      var c = VGS.sales.loadOrder(ctx, h.order_id), made = VGS.sales.ensureSpecs(ctx, null, h, c.models); replay += made.length;
    });
    var keys = {}, dups = 0; ctx.repo.t('Customer_Model_Specs').all().forEach(function (s) { if (keys[s.cm_key]) dups++; keys[s.cm_key] = 1; });
    var chain = VGS.auditVerify(ctx.repo.t('Audit_Log').all());
    if (removed || replay) VGS.audit(ctx, null, [{ module: 'System', action: 'REPAIR', ref_type: 'System', ref_id: 'integrity', field: 'repaired', to: removed + ' uncommitted rows removed, ' + replay + ' saved specifications re-created' }]);
    return { orders_checked: hs.length, uncommitted_rows_removed: removed, specifications_recreated: replay, duplicate_specification_keys: dups, audit_chain_ok: chain.ok, audit_message: chain.message };
  });
};

/* =====================================================================================================
   Handlers
   ===================================================================================================== */
VGS.modules.push(function (reg) {

  /* ---------- customers ---------- */
  reg('customers.list', false, function (ctx) {
    VGS.sales.ensureCols(ctx);
    var bank = {}; ctx.repo.t('Customer_Banking').all().forEach(function (b) { bank[b.customer_id] = b; });
    var oc = VGS.sales.orderCounts(ctx);
    return { customers: ctx.repo.t('Customers').all().filter(function (c) { return !VGS.sales.isDeleted(c); }).map(function (c) { var v = VGS.sales.customerView(c, bank[c.customer_id]); v.order_count = oc.byCust[c.customer_id] || 0; return v; }) };
  });

  reg('customers.save', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx);
    var c = p.customer || {}, U = VGS.util, isAdmin = VGS.perm.isAdmin(user);
    var touchesAccount = c.account_number !== undefined && c.account_number !== null;
    if (touchesAccount && !isAdmin) throw VGS.Err('FORBIDDEN', 'Only an administrator can view or change bank account numbers.');
    _checkErrs(VGS.validateCustomer(c, isAdmin));
    var name = U.str(c.customer_name, 200), city = U.str(c.city, 100), gst = U.str(c.gstin, 20).toUpperCase(), rate = U.num(c.rate_per_cbm);
    var acct = touchesAccount ? String(c.account_number).trim() : null;
    if (acct && !ctx.crypto.dataKey()) throw VGS.Err('UNAVAILABLE', 'Account numbers cannot be saved yet: the data key is missing. An administrator must run VGSIPL Sales > 1. Set up.');
    return ctx.lock.run(function () {
      var all = ctx.repo.t('Customers').all(), now = ctx.now(), prev = c.customer_id ? all.filter(function (x) { return x.customer_id === c.customer_id; })[0] : null;
      if (c.customer_id && (!prev || VGS.sales.isDeleted(prev))) throw VGS.Err('NOT_FOUND', 'Customer not found.');
      if (prev && Number(c.expected_version) !== prev.version)
        throw VGS.Err('CONFLICT', 'This customer was changed by ' + (prev.updated_by || 'someone else') + ' after you opened it. Reload and try again.', { current_version: prev.version });
      var key = VGS.customerKey(name, city), self = prev && prev.customer_id;
      var dupC = all.filter(function (x) { return x.name_key === key && x.customer_id !== self; })[0];
      if (dupC) _fieldErr('customer_name', 'A customer named "' + name + '" in ' + city + ' already exists' + (VGS.sales.isDeleted(dupC) ? ' in the deleted list; ask the Super Admin to restore it.' : '.'));
      if (gst && all.some(function (x) { return x.gstin === gst && x.customer_id !== self; })) _fieldErr('gstin', 'This GSTIN already belongs to another customer.');
      var status = c.status === 'Inactive' ? 'Inactive' : 'Active';
      if (prev && prev.status !== status) _need(isAdmin, 'Only an administrator can activate or deactivate a customer.');
      var rec = Object.assign({}, prev || {}, { customer_name: name, brand_name: U.str(c.brand_name, 120), city: city, contact_person: U.str(c.contact_person, 120),
        phone: VGS.validate.phone(U.str(c.phone, 40)), gstin: gst, email: U.str(c.email, 200).toLowerCase(), rate_per_cbm: rate, name_key: key, status: prev ? status : 'Active',
        billing_address: U.str(c.billing_address, 500), delivery_address: U.str(c.delivery_address, 500), payment_terms: U.str(c.payment_terms, 500),
        version: prev ? prev.version + 1 : 1, updated_at: now, updated_by: user.name });
      if (!prev) {
        rec.customer_id = _seqId(ctx, 'CUSTOMER', 'CUST', function (id) { return all.some(function (x) { return x.customer_id === id; }); });
        rec.created_at = now; rec.created_by = user.name;
      }
      var ent = [], labels = { customer_name: 'customer name', brand_name: 'brand', city: 'city', contact_person: 'contact person', phone: 'phone', gstin: 'GSTIN', email: 'email', rate_per_cbm: 'rate per CBM', status: 'status', billing_address: 'billing address', delivery_address: 'delivery address', payment_terms: 'payment terms' };
      if (!prev) ent.push({ module: 'Customers', action: 'CUSTOMER_CREATE', ref_type: 'Customer', ref_id: rec.customer_id, field: 'customer', to: name + ' · ' + city + ' · ₹' + rate + '/CBM' });
      else Object.keys(labels).forEach(function (f) { if (String(prev[f]) !== String(rec[f])) ent.push({ module: 'Customers', action: f === 'rate_per_cbm' ? 'RATE_CHANGE' : 'CUSTOMER_UPDATE', ref_type: 'Customer', ref_id: rec.customer_id, field: labels[f], from: prev[f], to: rec[f] }); });
      ctx.repo.t('Customers').save('customer_id', rec);
      if (touchesAccount) {
        var had = ctx.repo.t('Customer_Banking').all().filter(function (b) { return b.customer_id === rec.customer_id; })[0];
        if (acct) ctx.repo.t('Customer_Banking').save('customer_id', { customer_id: rec.customer_id, account_enc: VGS.secret.seal(ctx, acct), last4: acct.slice(-4), updated_at: now, updated_by: user.name });
        else if (had) ctx.repo.t('Customer_Banking').save('customer_id', { customer_id: rec.customer_id, account_enc: '', last4: '', updated_at: now, updated_by: user.name });
        if (acct || (had && had.account_enc)) ent.push({ module: 'Customers', action: 'ACCOUNT_CHANGE', ref_type: 'Customer', ref_id: rec.customer_id, field: 'account number', to: acct ? 'set or changed (value not recorded)' : 'removed' });
      }
      VGS.audit(ctx, user, ent);
      var b = ctx.repo.t('Customer_Banking').all().filter(function (x) { return x.customer_id === rec.customer_id; })[0];
      return { customer: VGS.sales.customerView(rec, b) };
    });
  });

  /** Duplicate check for one customer while it is being typed or saved: blocks (same GSTIN, same name + city) and warnings (similar name, shared phone), each with the matching records. */
  reg('customers.check', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var c = p.customer || {}, U = VGS.util;
    var cand = { customer_name: U.str(c.customer_name, 200), city: U.str(c.city, 100), phone: U.str(c.phone, 40), gstin: U.str(c.gstin, 20).toUpperCase() };
    if (cand.customer_name.length < 2 && !cand.gstin && !cand.phone) return { blocks: [], warns: [] };
    return VGS.sales.dupScan(cand, VGS.sales.poolOf(ctx), U.str(c.customer_id, 40));
  });

  /** All customers with every field for the Excel export. Administrators get account numbers in full (the export is recorded in the audit trail); everyone else gets the masked number. */
  reg('customers.export', false, function (ctx, user) {
    VGS.sales.ensureCols(ctx); var bank = {}, isAdmin = VGS.perm.isAdmin(user), shown = 0;
    ctx.repo.t('Customer_Banking').all().forEach(function (b) { bank[b.customer_id] = b; });
    if (isAdmin && !ctx.crypto.dataKey()) { var needKey = Object.keys(bank).some(function (k) { return bank[k].account_enc; }); if (needKey) throw VGS.Err('UNAVAILABLE', 'Account numbers cannot be read yet: the data key is missing.'); }
    var rows = ctx.repo.t('Customers').all().map(function (c) {
      var v = VGS.sales.customerView(c, bank[c.customer_id]), acct = '';
      if (v.has_account) { if (isAdmin) { var plain = VGS.secret.open(ctx, bank[c.customer_id].account_enc); if (plain === null) throw VGS.Err('INTEGRITY', 'A stored account number could not be read.'); acct = plain; shown++; } else acct = v.account_masked; }
      v.account_number = acct; return v;
    });
    ctx.lock.run(function () { VGS.audit(ctx, user, [{ module: 'Customers', action: 'CUSTOMER_EXPORT', ref_type: 'Export', ref_id: 'customers', field: 'export', to: rows.length + ' customers' + (isAdmin ? ', ' + shown + ' account numbers included' : ', account numbers masked') }]); });
    return { customers: rows, account_numbers: isAdmin ? 'full' : 'masked' };
  });

  reg('customers.import.check', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var rows = Array.isArray(p.rows) ? p.rows : [];
    if (!rows.length) throw VGS.Err('VALIDATION', 'The file has no customer rows.');
    if (rows.length > 500) throw VGS.Err('VALIDATION', 'Upload at most 500 customers at a time (this file has ' + rows.length + ').');
    var res = VGS.sales.importCheck(ctx, user, rows), n = { ok: 0, review: 0, error: 0 }; res.forEach(function (r) { n[r.status]++; });
    return { rows: res, summary: { total: res.length, ok: n.ok, review: n.review, error: n.error } };
  });

  /** Creates the customers that pass. Everything is checked again here, under the lock, against the sheet as it is now; a row with a warning is imported only if the user approved it, with a reason that goes to the audit trail. */
  reg('customers.import.confirm', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var rows = Array.isArray(p.rows) ? p.rows : [], U = VGS.util, isAdmin = VGS.perm.isAdmin(user);
    if (!rows.length) throw VGS.Err('VALIDATION', 'The file has no customer rows.'); if (rows.length > 500) throw VGS.Err('VALIDATION', 'Upload at most 500 customers at a time.');
    var allow = {}; (Array.isArray(p.allow) ? p.allow : []).forEach(function (n) { allow[Number(n)] = 1; });
    var reason = U.str(p.allow_reason, 300), fname = U.str(p.file_name, 120) || 'upload';
    if (Object.keys(allow).length && reason.length < 5) _fieldErr('allow_reason', 'Enter a reason for importing the customers you approved despite a warning.');
    if (rows.some(function (r) { return r.account_number !== undefined && r.account_number !== null && String(r.account_number).trim() !== ''; }) && !ctx.crypto.dataKey()) throw VGS.Err('UNAVAILABLE', 'Account numbers cannot be saved yet: the data key is missing. An administrator must run VGSIPL Sales > 1. Set up.');
    return ctx.lock.run(function () {
      var res = VGS.sales.importCheck(ctx, user, rows), all = ctx.repo.t('Customers').all(), now = ctx.now(), made = [], skipped = [], ent = [], exceptions = 0;
      var taken = function (id) { return all.some(function (x) { return x.customer_id === id; }); };
      res.forEach(function (r) {
        if (r.status === 'error') { skipped.push({ row: r.row, reason: r.errors.map(function (e) { return e.message; }).join(' ') }); return; }
        if (r.status === 'review' && !allow[r.row]) { skipped.push({ row: r.row, reason: 'Not imported: ' + r.warnings.map(function (w) { return w.message; }).join(' ') + ' (not approved)' }); return; }
        var c = r.customer, rec = { customer_name: c.customer_name, brand_name: c.brand_name, city: c.city, contact_person: c.contact_person, phone: VGS.validate.phone(c.phone), gstin: c.gstin, email: c.email, rate_per_cbm: U.num(c.rate_per_cbm),
          billing_address: U.str(c.billing_address, 500), delivery_address: U.str(c.delivery_address, 500), payment_terms: U.str(c.payment_terms, 500), name_key: VGS.customerKey(c.customer_name, c.city), status: c.status === 'Inactive' ? 'Inactive' : 'Active',
          version: 1, created_at: now, created_by: user.name, updated_at: now, updated_by: user.name };
        rec.customer_id = _seqId(ctx, 'CUSTOMER', 'CUST', taken); ctx.repo.t('Customers').save('customer_id', rec); all.push(rec);
        if (c.account_number && isAdmin) ctx.repo.t('Customer_Banking').save('customer_id', { customer_id: rec.customer_id, account_enc: VGS.secret.seal(ctx, c.account_number), last4: c.account_number.slice(-4), updated_at: now, updated_by: user.name });
        ent.push({ module: 'Customers', action: 'CUSTOMER_CREATE', ref_type: 'Customer', ref_id: rec.customer_id, field: 'customer', to: rec.customer_name + ' · ' + rec.city + ' · ₹' + rec.rate_per_cbm + '/CBM', reason: 'Excel import: ' + fname + ', row ' + r.row });
        if (c.account_number && isAdmin) ent.push({ module: 'Customers', action: 'ACCOUNT_CHANGE', ref_type: 'Customer', ref_id: rec.customer_id, field: 'account number', to: 'set or changed (value not recorded)', reason: 'Excel import: ' + fname + ', row ' + r.row });
        if (r.status === 'review') { exceptions++; ent.push({ module: 'Customers', action: 'CUSTOMER_DUPLICATE_EXCEPTION', ref_type: 'Customer', ref_id: rec.customer_id, field: 'duplicate warning', to: r.warnings.map(function (w) { return w.kind; }).join(', '), reason: reason }); }
        made.push({ row: r.row, customer_id: rec.customer_id, customer_name: rec.customer_name });
      });
      ent.push({ module: 'Customers', action: 'CUSTOMER_IMPORT', ref_type: 'Import', ref_id: fname, field: 'import', to: made.length + ' created, ' + skipped.length + ' not imported, ' + exceptions + ' approved despite a warning' });
      VGS.audit(ctx, user, ent);
      return { created: made, skipped: skipped, summary: { total: res.length, created: made.length, skipped: skipped.length, exceptions: exceptions } };
    });
  });

  reg('customers.revealAccount', false, function (ctx, user, p) {
    _need(VGS.perm.isAdmin(user), 'Only an administrator can view bank account numbers.');
    var c = ctx.repo.t('Customers').all().filter(function (x) { return x.customer_id === p.customer_id; })[0];
    if (!c) throw VGS.Err('NOT_FOUND', 'Customer not found.');
    var b = ctx.repo.t('Customer_Banking').all().filter(function (x) { return x.customer_id === p.customer_id; })[0];
    if (!b || !b.account_enc) return { account_number: '' };
    var plain = VGS.secret.open(ctx, b.account_enc);
    if (plain === null) throw VGS.Err('INTEGRITY', 'The stored account number could not be read (it was altered, or the data key changed).');
    ctx.lock.run(function () { VGS.audit(ctx, user, [{ module: 'Customers', action: 'ACCOUNT_VIEWED', ref_type: 'Customer', ref_id: c.customer_id, field: 'account number', to: 'shown to ' + user.name }]); });
    return { account_number: plain };
  });

  /* ---------- party-wise model specifications ---------- */
  reg('specs.list', false, function (ctx) {
    var orders = {};
    ctx.repo.t('Sales_Order_Models').all().forEach(function (m) { if (m.spec_id) (orders[m.spec_id] = orders[m.spec_id] || {})[m.order_id] = 1; });
    var padsBy = {}; ctx.repo.t('Model_Pad_Specs').all().forEach(function (p) { (padsBy[p.spec_id + '/' + p.spec_version] = padsBy[p.spec_id + '/' + p.spec_version] || []).push(p); });
    return { specs: ctx.repo.t('Customer_Model_Specs').all().filter(function (s) { return !VGS.sales.isDeleted(s); }).map(function (s) {
      var o = VGS.sales.specView(ctx, s, false);
      o.pads = (padsBy[s.spec_id + '/' + s.version] || []).sort(function (a, b) { return a.pad_seq - b.pad_seq; }).map(function (p) { return { pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm }; });
      o.order_count = Object.keys(orders[s.spec_id] || {}).length; return o;
    }) };
  });

  reg('specs.forCustomer', false, function (ctx, user, p) {
    var c = ctx.repo.t('Customers').all().filter(function (x) { return x.customer_id === p.customer_id; })[0];
    if (!c) throw VGS.Err('NOT_FOUND', 'Customer not found.');
    return { rate_per_cbm: c.rate_per_cbm, specs: ctx.repo.t('Customer_Model_Specs').all().filter(function (s) { return s.customer_id === c.customer_id && s.status === 'Active' && !VGS.sales.isDeleted(s); })
      .map(function (s) { return VGS.sales.specView(ctx, s, true); }) };
  });

  reg('specs.lookup', false, function (ctx, user, p) {
    var c = ctx.repo.t('Customers').all().filter(function (x) { return x.customer_id === p.customer_id; })[0];
    if (!c) throw VGS.Err('NOT_FOUND', 'Customer not found.');
    var s = VGS.sales.specByKey(ctx, c.customer_id, VGS.util.key(p.model_name));
    return { rate_per_cbm: c.rate_per_cbm, spec: s && s.status === 'Active' ? VGS.sales.specView(ctx, s, true) : null, archived: !!(s && s.status !== 'Active') };
  });

  reg('specs.get', false, function (ctx, user, p) {
    var s = ctx.repo.t('Customer_Model_Specs').all().filter(function (x) { return x.spec_id === p.spec_id; })[0];
    if (!s) throw VGS.Err('NOT_FOUND', 'Specification not found.');
    var hist = ctx.repo.t('Model_Spec_History').all().filter(function (h) { return h.spec_id === s.spec_id; }).sort(function (a, b) { return a.version - b.version || (a.timestamp < b.timestamp ? -1 : 1); })
      .map(function (h) { return { version: h.version, action: h.action, timestamp: h.timestamp, user_name: h.user_name, reason: h.reason, source_order_id: h.source_order_id,
        changes: VGS.sales.parseJson(h.changes_json, []), snapshot: VGS.sales.parseJson(h.snapshot_json, null) }; });
    var orders = {}; ctx.repo.t('Sales_Order_Models').all().forEach(function (m) { if (m.spec_id === s.spec_id) orders[m.order_id] = 1; });
    return { spec: VGS.sales.specView(ctx, s, true), history: hist, orders: Object.keys(orders) };
  });

  /** The only way an existing saved specification changes. Needs confirmation, a reason and permission; creates a new version and keeps the old one. */
  reg('specs.update', false, function (ctx, user, p) {
    var st = _settings(ctx);
    _need(user.role === 'Admin' || (user.role === 'Sales' && st.sales_update_specs), 'You do not have permission to update saved model specifications.');
    if (p.confirm !== true) throw VGS.Err('VALIDATION', 'Confirm that you want to update the saved specification.');
    var reason = VGS.util.str(p.reason, 500);
    if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter a reason for the change.', [{ path: 'reason', message: 'A reason is required.' }]);
    var content = p.content || {};
    _checkErrs(VGS.spec.validate(content, VGS.sales.resinsFor(ctx, [])));
    return ctx.lock.run(function () {
      var s = ctx.repo.t('Customer_Model_Specs').all().filter(function (x) { return x.spec_id === p.spec_id; })[0];
      if (!s) throw VGS.Err('NOT_FOUND', 'Specification not found.');
      if (s.status !== 'Active' || VGS.sales.isDeleted(s)) throw VGS.Err('VALIDATION', VGS.sales.isDeleted(s) ? 'This specification has been deleted.' : 'This specification is archived. Restore it first.');
      if (Number(p.expected_version) !== s.version)
        throw VGS.Err('CONFLICT', 'This specification was changed by ' + (s.updated_by || 'someone else') + ' after you opened it. Reload it and try again.', { current_version: s.version });
      var next = { resin_type: content.resin_type, color: VGS.util.str(content.color, 60), pads: content.pads.map(function (q) {
        return { pad_type: q.pad_type, length_mm: VGS.util.num(q.length_mm), width_mm: VGS.util.num(q.width_mm), thickness_mm: VGS.util.num(q.thickness_mm), distributor_mm: VGS.util.num(q.distributor_mm) }; }) };
      var cur = { resin_type: s.resin_type, color: s.color, pads: VGS.sales.padsOf(ctx, s.spec_id, s.version) };
      var changes = VGS.spec.diff(cur, next);
      if (!changes.length) return { spec: VGS.sales.specView(ctx, s, true), unchanged: true };
      var n = Object.assign({}, s, { resin_type: next.resin_type, color: next.color, version: s.version + 1, updated_at: ctx.now(), updated_by: user.name });
      VGS.sales.writeSpec(ctx, user, n, next, 'UPDATED', reason, changes, VGS.util.str(p.source_order_id, 40));
      return { spec: VGS.sales.specView(ctx, n, true), unchanged: false };
    });
  });

  reg('specs.setStatus', false, function (ctx, user, p) {
    _need(VGS.perm.isAdmin(user), 'Only an administrator can archive or restore a saved specification.');
    var status = p.status === 'Archived' ? 'Archived' : 'Active', reason = VGS.util.str(p.reason, 500);
    if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter a reason.', [{ path: 'reason', message: 'A reason is required.' }]);
    return ctx.lock.run(function () {
      var s = ctx.repo.t('Customer_Model_Specs').all().filter(function (x) { return x.spec_id === p.spec_id; })[0];
      if (!s) throw VGS.Err('NOT_FOUND', 'Specification not found.');
      if (s.status === status) return { spec: VGS.sales.specView(ctx, s, true), unchanged: true };
      var n = Object.assign({}, s, { status: status, version: s.version + 1, updated_at: ctx.now(), updated_by: user.name });
      VGS.sales.writeSpec(ctx, user, n, { resin_type: s.resin_type, color: s.color, pads: VGS.sales.padsOf(ctx, s.spec_id, s.version) }, status === 'Archived' ? 'ARCHIVED' : 'RESTORED', reason, [{ field: 'Status', from: s.status, to: status }], '');
      return { spec: VGS.sales.specView(ctx, n, true), unchanged: false };
    });
  });

  /* ---------- bulk soft deletion and restore ---------- */
  reg('customers.delete', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var inp = VGS.sales.delInput(p, 'customer');
    return ctx.lock.run(function () {
      var t = ctx.repo.t('Customers'), all = t.all(), oc = VGS.sales.orderCounts(ctx), batch = _seqId(ctx, 'DELBATCH', 'DEL', function () { return false; }), now = ctx.now(), done = [], skipped = [], bank = {};
      ctx.repo.t('Customer_Banking').all().forEach(function (b) { bank[b.customer_id] = b; });
      inp.ids.forEach(function (id) {
        var c = all.filter(function (x) { return x.customer_id === id; })[0];
        if (!c) { skipped.push({ id: id, reason: 'Not found.' }); return; }
        if (VGS.sales.isDeleted(c)) { skipped.push({ id: id, reason: 'Already deleted.' }); return; }
        var n = Object.assign({}, c, { is_deleted: 'Y', deleted_at: now, deleted_by: user.email || user.name, delete_reason: inp.reason, delete_batch: batch, version: c.version + 1, updated_at: now, updated_by: user.name });
        t.save('customer_id', n);
        VGS.sales.delLog(ctx, user, batch, 'Customer', id, c.customer_name + ' · ' + c.city, 'DELETED', c.status, 'Deleted', inp.reason, oc.byCust[id] || 0, VGS.sales.customerView(c, bank[id]));
        VGS.audit(ctx, user, [{ module: 'Customers', action: 'CUSTOMER_DELETE', ref_type: 'Customer', ref_id: id, field: c.customer_name + ' · ' + c.city + ' · batch ' + batch + ' · ' + (user.email || user.name) + ' · ' + (oc.byCust[id] || 0) + ' order(s) kept', from: c.status, to: 'Deleted', reason: inp.reason }]);
        done.push(id);
      });
      return { batch_ref: batch, deleted: done, skipped: skipped };
    });
  });

  reg('specs.delete', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var inp = VGS.sales.delInput(p, 'specification');
    return ctx.lock.run(function () {
      var t = ctx.repo.t('Customer_Model_Specs'), all = t.all(), oc = VGS.sales.orderCounts(ctx), batch = _seqId(ctx, 'DELBATCH', 'DEL', function () { return false; }), now = ctx.now(), done = [], skipped = [];
      inp.ids.forEach(function (id) {
        var s = all.filter(function (x) { return x.spec_id === id; })[0];
        if (!s) { skipped.push({ id: id, reason: 'Not found.' }); return; }
        if (VGS.sales.isDeleted(s)) { skipped.push({ id: id, reason: 'Already deleted.' }); return; }
        var orig = VGS.sales.specView(ctx, s, true), n = Object.assign({}, s, { is_deleted: 'Y', deleted_at: now, deleted_by: user.email || user.name, delete_reason: inp.reason, delete_batch: batch, version: s.version + 1, updated_at: now, updated_by: user.name });
        VGS.sales.writeSpec(ctx, user, n, { resin_type: s.resin_type, color: s.color, pads: VGS.sales.padsOf(ctx, s.spec_id, s.version) }, 'DELETED', inp.reason, [{ field: 'Status', from: s.status, to: 'Deleted' }], '');
        VGS.sales.delLog(ctx, user, batch, 'Specification', id, s.customer_name + ' · ' + s.model_name, 'DELETED', s.status, 'Deleted', inp.reason, oc.bySpec[id] || 0, orig);
        VGS.audit(ctx, user, [{ module: 'Model Specs', action: 'SPEC_DELETE', ref_type: 'ModelSpec', ref_id: id, field: s.customer_name + ' · ' + s.model_name + ' · v' + s.version + ' · batch ' + batch + ' · ' + (user.email || user.name) + ' · ' + (oc.bySpec[id] || 0) + ' order(s) keep their reference', from: s.status, to: 'Deleted', reason: inp.reason }]);
        done.push(id);
      });
      return { batch_ref: batch, deleted: done, skipped: skipped };
    });
  });

  /** Super Admin only: the deleted records of one kind, with who deleted them, when, why and in which batch. */
  reg('deleted.list', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var ent = p.entity === 'specs' ? 'specs' : 'customers', oc = VGS.sales.orderCounts(ctx);
    if (ent === 'customers') return { entity: ent, rows: ctx.repo.t('Customers').all().filter(VGS.sales.isDeleted).map(function (c) { return { id: c.customer_id, label: c.customer_name, detail: c.city, status: c.status, deleted_at: c.deleted_at, deleted_by: c.deleted_by, reason: c.delete_reason, batch: c.delete_batch, orders: oc.byCust[c.customer_id] || 0 }; }) };
    return { entity: ent, rows: ctx.repo.t('Customer_Model_Specs').all().filter(VGS.sales.isDeleted).map(function (s) { return { id: s.spec_id, label: s.customer_name, detail: s.model_name, status: s.status, deleted_at: s.deleted_at, deleted_by: s.deleted_by, reason: s.delete_reason, batch: s.delete_batch, orders: oc.bySpec[s.spec_id] || 0 }; }) };
  });

  reg('customers.restore', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var inp = VGS.sales.delInput(p, 'customer');
    return ctx.lock.run(function () {
      var t = ctx.repo.t('Customers'), all = t.all(), batch = _seqId(ctx, 'DELBATCH', 'DEL', function () { return false; }), now = ctx.now(), done = [], skipped = [];
      inp.ids.forEach(function (id) {
        var c = all.filter(function (x) { return x.customer_id === id; })[0];
        if (!c || !VGS.sales.isDeleted(c)) { skipped.push({ id: id, reason: 'Not a deleted customer.' }); return; }
        var clash = all.filter(function (x) { return x.customer_id !== id && !VGS.sales.isDeleted(x) && (x.name_key === c.name_key || (c.gstin && x.gstin === c.gstin)); })[0];
        if (clash) { skipped.push({ id: id, reason: 'Not eligible: ' + clash.customer_id + ' (' + clash.customer_name + ') now has the same name or GSTIN.' }); return; }
        t.save('customer_id', Object.assign({}, c, { is_deleted: '', version: c.version + 1, updated_at: now, updated_by: user.name }));
        VGS.sales.delLog(ctx, user, batch, 'Customer', id, c.customer_name + ' · ' + c.city, 'RESTORED', 'Deleted', c.status, inp.reason, 0, { deleted_by: c.deleted_by, deleted_at: c.deleted_at, delete_reason: c.delete_reason, delete_batch: c.delete_batch });
        VGS.audit(ctx, user, [{ module: 'Customers', action: 'CUSTOMER_RESTORE', ref_type: 'Customer', ref_id: id, field: c.customer_name + ' · ' + c.city + ' · batch ' + batch + ' (deleted in ' + c.delete_batch + ') · ' + (user.email || user.name), from: 'Deleted', to: c.status, reason: inp.reason }]);
        done.push(id);
      });
      return { batch_ref: batch, restored: done, skipped: skipped };
    });
  });

  reg('specs.restore', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var inp = VGS.sales.delInput(p, 'specification');
    return ctx.lock.run(function () {
      var t = ctx.repo.t('Customer_Model_Specs'), all = t.all(), batch = _seqId(ctx, 'DELBATCH', 'DEL', function () { return false; }), now = ctx.now(), done = [], skipped = [];
      inp.ids.forEach(function (id) {
        var s = all.filter(function (x) { return x.spec_id === id; })[0];
        if (!s || !VGS.sales.isDeleted(s)) { skipped.push({ id: id, reason: 'Not a deleted specification.' }); return; }
        var n = Object.assign({}, s, { is_deleted: '', version: s.version + 1, updated_at: now, updated_by: user.name });
        VGS.sales.writeSpec(ctx, user, n, { resin_type: s.resin_type, color: s.color, pads: VGS.sales.padsOf(ctx, s.spec_id, s.version) }, 'UNDELETED', inp.reason, [{ field: 'Status', from: 'Deleted', to: s.status }], '');
        VGS.sales.delLog(ctx, user, batch, 'Specification', id, s.customer_name + ' · ' + s.model_name, 'RESTORED', 'Deleted', s.status, inp.reason, 0, { deleted_by: s.deleted_by, deleted_at: s.deleted_at, delete_reason: s.delete_reason, delete_batch: s.delete_batch });
        VGS.audit(ctx, user, [{ module: 'Model Specs', action: 'SPEC_RESTORE', ref_type: 'ModelSpec', ref_id: id, field: s.customer_name + ' · ' + s.model_name + ' · batch ' + batch + ' (deleted in ' + s.delete_batch + ') · ' + (user.email || user.name), from: 'Deleted', to: s.status, reason: inp.reason }]);
        done.push(id);
      });
      return { batch_ref: batch, restored: done, skipped: skipped };
    });
  });

  /* ---------- orders ---------- */
  reg('orders.list', false, function (ctx) {
    return { orders: ctx.repo.t('Sales_Orders').all().map(VGS.sales.listRow) };
  });

  reg('orders.get', false, function (ctx, user, p) {
    var cur = VGS.sales.loadOrder(ctx, p.order_id), id = cur.header.order_id;
    var status = ctx.repo.t('Order_Status_History').all().filter(function (e) { return e.order_id === id; }).sort(function (a, b) { return a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0; });
    var revs = ctx.repo.t('Order_Revision_History').all().filter(function (r) { return r.order_id === id; }).sort(function (a, b) { return a.revision_no - b.revision_no; })
      .map(function (r) { return { revision_no: r.revision_no, timestamp: r.timestamp, user_name: r.user_name, reason: r.reason, post_handover: r.post_handover === 'Y', changes: VGS.sales.parseJson(r.changes_json, []) }; });
    return { order: VGS.sales.orderView(ctx, user, cur), status_history: status, revisions: revs };
  });

  /** An earlier committed state of the order (revision 0 is the original). */
  reg('orders.revision', false, function (ctx, user, p) {
    var cur = VGS.sales.loadOrder(ctx, p.order_id), rev = Number(p.revision);
    if (rev === cur.header.revision) return { header: VGS.sales.listRow(cur.header), models: cur.models, revision: rev };
    var next = ctx.repo.t('Order_Revision_History').all().filter(function (r) { return r.order_id === cur.header.order_id && r.revision_no === rev + 1; })[0];
    if (!next) throw VGS.Err('NOT_FOUND', 'That revision does not exist.');
    var old = VGS.sales.loadOrder(ctx, cur.header.order_id, next.items_version), hdr = VGS.sales.parseJson(next.previous_header_json, {});
    return { header: Object.assign({}, VGS.sales.listRow(cur.header), hdr), models: old.models, revision: rev };
  });

  /* ---------- sales drafts (SAL-011): their own tab, so no other module ever sees them ---------- */
  var draftView = function (d, withPayload) {
    var v = { draft_id: d.draft_id, status: d.status, owner_id: d.owner_id, owner_name: d.owner_name, customer_id: d.customer_id, customer_name: d.customer_name, entry_type: d.entry_type, model_names: d.model_names, total_qty: d.total_qty,
      order_id: d.order_id, version: d.version, created_at: d.created_at, updated_at: d.updated_at, updated_by: d.updated_by };
    if (withPayload) { var pl = VGS.sales.parseJson(d.payload_json, {}); v.order = pl.order || {}; v.attachments = pl.attachments || []; }
    return v;
  };
  var draftFor = function (ctx, user, id, forWrite) {
    var d = ctx.repo.t('Order_Drafts').all().filter(function (x) { return x.draft_id === id; })[0];
    if (!d) throw VGS.Err('NOT_FOUND', 'This draft was not found.');
    if (!VGS.perm.isAdmin(user) && d.owner_id !== user.user_id) throw VGS.Err('FORBIDDEN', 'This draft belongs to ' + d.owner_name + '.');
    if (forWrite && d.status !== 'Draft') throw VGS.Err('CONFLICT', d.status === 'Converted' ? 'This draft has already been saved as sales order ' + d.order_id + '.' : 'This draft was discarded.');
    return d;
  };
  reg('drafts.save', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx); var U = VGS.util, o = p.order;
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw VGS.Err('VALIDATION', 'There is nothing to save.');
    var models = Array.isArray(o.models) ? o.models : [], names = [], qty = 0;
    models.forEach(function (m) { if (m && U.str(m.model_name)) names.push(U.str(m.model_name, 120)); (m && Array.isArray(m.pads) ? m.pads : []).forEach(function (q) { var n = Number(q && q.quantity); if (n > 0 && n < 1e9) qty += Math.floor(n); }); });
    var cid = U.str(o.customer_id, 40), entered = cid || names.length || qty || U.str(o.customer_po) || U.str(o.remarks) || U.str(o.delivery_address);
    if (!entered) throw VGS.Err('VALIDATION', 'Enter something before saving a draft (a customer, a model or a quantity).');
    var json = JSON.stringify({ order: o, attachments: Array.isArray(p.attachments) ? p.attachments.slice(0, 20).map(function (a) { return { attachment_id: U.str(a && a.attachment_id, 60), name: U.str(a && a.name, 200), size: Number(a && a.size) || 0, mime: U.str(a && a.mime, 80) }; }) : [] });
    if (json.length > 200000) throw VGS.Err('VALIDATION', 'This draft is too large to save.');
    var cust = cid ? ctx.repo.t('Customers').all().filter(function (x) { return x.customer_id === cid; })[0] : null;
    return ctx.lock.run(function () {
      var tbl = ctx.repo.t('Order_Drafts'), all = tbl.all(), now = ctx.now(), rec, created = false;
      if (p.draft_id) {
        rec = draftFor(ctx, user, U.str(p.draft_id, 40), true);
        if (Number(p.expected_version) !== rec.version) throw VGS.Err('CONFLICT', 'This draft was saved from another window after you opened it. Reload it before saving.', { current_version: rec.version });
        rec = Object.assign({}, rec, { customer_id: cid, customer_name: cust ? cust.customer_name : '', entry_type: U.str(o.entry_type, 20), model_names: names.slice(0, 6).join(', ').slice(0, 300), total_qty: qty, payload_json: json, version: rec.version + 1, updated_at: now, updated_by: user.name });
      } else {
        created = true;
        rec = { draft_id: _seqId(ctx, 'DRAFT', 'DRF', function (id) { return all.some(function (x) { return x.draft_id === id; }); }), status: 'Draft', owner_id: user.user_id, owner_name: user.name, customer_id: cid, customer_name: cust ? cust.customer_name : '',
          entry_type: U.str(o.entry_type, 20), model_names: names.slice(0, 6).join(', ').slice(0, 300), total_qty: qty, payload_json: json, order_id: '', version: 1, created_at: now, updated_at: now, updated_by: user.name };
      }
      tbl.save('draft_id', rec);
      VGS.audit(ctx, user, [{ module: 'Sales Orders', action: created ? 'DRAFT_CREATE' : 'DRAFT_UPDATE', ref_type: 'Draft', ref_id: rec.draft_id, field: 'draft', to: (rec.customer_name || 'no customer yet') + ' · ' + rec.total_qty + ' pcs' }]);
      return { draft: draftView(rec, false) };
    });
  });
  reg('drafts.list', false, function (ctx, user) {
    VGS.sales.ensureCols(ctx); var admin = VGS.perm.isAdmin(user);
    return { drafts: ctx.repo.t('Order_Drafts').all().filter(function (d) { return d.status === 'Draft' && (admin || d.owner_id === user.user_id); }).map(function (d) { return draftView(d, false); }).sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; }) };
  });
  reg('drafts.get', false, function (ctx, user, p) { VGS.sales.ensureCols(ctx); return { draft: draftView(draftFor(ctx, user, VGS.util.str(p.draft_id, 40), false), true) }; });
  reg('drafts.discard', false, function (ctx, user, p) {
    VGS.sales.ensureCols(ctx);
    return ctx.lock.run(function () {
      var d = draftFor(ctx, user, VGS.util.str(p.draft_id, 40), true), now = ctx.now();
      ctx.repo.t('Order_Drafts').save('draft_id', Object.assign({}, d, { status: 'Discarded', version: d.version + 1, updated_at: now, updated_by: user.name }));
      VGS.audit(ctx, user, [{ module: 'Sales Orders', action: 'DRAFT_DISCARD', ref_type: 'Draft', ref_id: d.draft_id, field: 'draft', to: 'discarded by ' + user.name }]);
      return { discarded: d.draft_id };
    });
  });


  reg('orders.create', false, function (ctx, user, p, req) {
    var rid = VGS.util.str(p.request_id || req.request_id, 80);
    if (rid.length < 8) throw VGS.Err('VALIDATION', 'Missing submission key. Reload the page and try again.');
    if (p.draft_id) VGS.sales.ensureCols(ctx);
    var o = p.order || {};
    _checkErrs(VGS.validateOrder(o, { resins: VGS.sales.resinsFor(ctx, []) }));
    var cust = ctx.repo.t('Customers').all().filter(function (x) { return x.customer_id === o.customer_id; })[0];
    if (!cust || cust.status !== 'Active') _fieldErr('customer_id', 'Select an active customer.');
    return ctx.lock.run(function () {
      var hs = ctx.repo.t('Sales_Orders').all(), dup = hs.filter(function (x) { return x.request_id === rid; })[0];
      if (dup) {                                           // the same submission arriving again (double click, retry after a timeout)
        var d = VGS.sales.loadOrder(ctx, dup.order_id); VGS.sales.ensureSpecs(ctx, user, d.header, d.models);
        return { order: VGS.sales.orderView(ctx, user, d), duplicate: true };
      }
      var attIds = VGS.sales.checkAttachmentIds(ctx, user, '', o.attachment_ids);
      var year = Number(ctx.now().slice(0, 4)), st = _settings(ctx);
      var maxSeq = hs.reduce(function (m, x) { return x.year === year && x.seq > m ? x.seq : m; }, 0);
      var seq = ctx.repo.counters.next('ORDER_' + year, Math.max(maxSeq, st.order_start_number - 1)), id = VGS.util.orderId(year, seq), now = ctx.now();
      if (hs.some(function (x) { return x.order_id === id; })) throw VGS.Err('INTERNAL', 'Order number collision; please try again.');
      var norm = VGS.normalizeOrder(o, _newId(ctx), {}), specIds = {};
      norm.models.forEach(function (m) {                   // link every line to its saved specification (an existing one, or the one this order is about to create)
        var ex = VGS.sales.specByKey(ctx, cust.customer_id, m.model_key);
        if (ex) { m.spec_id = ex.spec_id; m.spec_version = ex.version; }
        else { specIds[m.model_key] = specIds[m.model_key] || VGS.util.shortId('SPEC', ctx.uuid()); m.spec_id = specIds[m.model_key]; m.spec_version = 1; }
      });
      var header = Object.assign({}, norm.header, { order_id: id, seq: seq, year: year, version: 1, revision: 0, items_version: 1, status: 'New', revision_ack: '',
        customer_name: cust.customer_name, customer_snapshot_json: VGS.sales.snapshot(cust), handed_over_at: '', handed_over_by: '', cancel_reason: '',
        created_at: now, created_by: user.name, created_by_id: user.user_id, updated_at: now, updated_by: user.name, request_id: rid });
      VGS.sales.writeLines(ctx, header, norm.models);
      ctx.repo.t('Sales_Orders').insert([header]);                                  // commit point
      VGS.sales.statusEvent(ctx, user, header, 'CREATED', '', 'New', '');
      VGS.audit(ctx, user, [{ module: 'Sales Orders', action: 'ORDER_CREATE', ref_type: 'Order', ref_id: id, field: 'order', to: header.entry_type + ' · ' + header.customer_name + ' · ' + header.total_qty + ' pcs · ' + header.total_cbm + ' CBM · ₹' + header.total_amount }]);
      var learned = VGS.sales.ensureSpecs(ctx, user, header, norm.models);
      var att = VGS.sales.applyAttachments(ctx, id, attIds);
      if (att.added.length) VGS.audit(ctx, user, [{ module: 'Sales Orders', action: 'ATTACHMENT_ADD', ref_type: 'Order', ref_id: id, field: 'attachments', to: att.added.join(', ') }]);
      var did = VGS.util.str(p.draft_id, 40);
      if (did) { var dr = ctx.repo.t('Order_Drafts').all().filter(function (x) { return x.draft_id === did && x.status === 'Draft' && (VGS.perm.isAdmin(user) || x.owner_id === user.user_id); })[0];
        if (dr) { ctx.repo.t('Order_Drafts').save('draft_id', Object.assign({}, dr, { status: 'Converted', order_id: id, version: dr.version + 1, updated_at: now, updated_by: user.name })); VGS.audit(ctx, user, [{ module: 'Sales Orders', action: 'DRAFT_CONVERT', ref_type: 'Draft', ref_id: did, field: 'draft', to: 'saved as ' + id }]); } }
      return { order: VGS.sales.orderView(ctx, user, VGS.sales.loadOrder(ctx, id)), duplicate: false, specs_created: learned.length };
    });
  });

  /** Revise an order. Always creates a numbered revision with the reason, who, when and every changed value. After handover it is flagged for production. */
  reg('orders.update', false, function (ctx, user, p) {
    var o = p.order || {}, reason = VGS.util.str(p.reason, 500);
    if (reason.length < 3) throw VGS.Err('VALIDATION', 'Enter the reason for this revision.', [{ path: 'reason', message: 'A reason is required.' }]);
    return ctx.lock.run(function () {
      var cur = VGS.sales.loadOrder(ctx, p.order_id), h = cur.header, st = _settings(ctx);
      if (h.status === 'Cancelled') throw VGS.Err('FORBIDDEN', 'A cancelled order cannot be revised.');
      if (h.status === 'Dispatched') throw VGS.Err('FORBIDDEN', 'A dispatched order cannot be revised.');
      if (!VGS.perm.canRevise(user, h)) throw VGS.Err('FORBIDDEN', user.role === 'Sales' ? 'Once production has started, only an administrator can revise this order.' : 'You cannot revise this order.');
      if (user.role === 'Sales' && !st.sales_edit_others && h.created_by_id !== user.user_id) throw VGS.Err('FORBIDDEN', 'You can only revise orders you created.');
      if (Number(p.expected_version) !== h.version)
        throw VGS.Err('CONFLICT', 'This order was changed by ' + (h.updated_by || 'someone else') + ' after you opened it. Reload the latest version before saving.', { current_version: h.version, updated_by: h.updated_by });
      var oldResins = cur.models.map(function (m) { return m.resin_type; });
      _checkErrs(VGS.validateOrder(o, { resins: VGS.sales.resinsFor(ctx, oldResins) }));
      if (o.customer_id !== h.customer_id && h.status !== 'New') _fieldErr('customer_id', 'The customer cannot be changed after the order was sent to production.');
      var cust = ctx.repo.t('Customers').all().filter(function (x) { return x.customer_id === o.customer_id; })[0];
      if (!cust || (cust.status !== 'Active' && cust.customer_id !== h.customer_id)) _fieldErr('customer_id', 'Select an active customer.');
      var attIds = VGS.sales.checkAttachmentIds(ctx, user, h.order_id, o.attachment_ids);
      var prevIds = {}; cur.models.forEach(function (m) { prevIds[m.line_id] = 1; m.pads.forEach(function (q) { prevIds[q.line_id] = 1; }); });
      var norm = VGS.normalizeOrder(o, _newId(ctx), prevIds), specIds = {};
      norm.models.forEach(function (m) {
        var ex = VGS.sales.specByKey(ctx, cust.customer_id, m.model_key);
        if (ex) { m.spec_id = ex.spec_id; m.spec_version = ex.version; }
        else { specIds[m.model_key] = specIds[m.model_key] || VGS.util.shortId('SPEC', ctx.uuid()); m.spec_id = specIds[m.model_key]; m.spec_version = 1; }
      });
      var changes = VGS.diffOrders({ header: h, models: cur.models }, { header: norm.header, models: norm.models });
      var oldAtt = ctx.repo.t('Order_Attachments').all().filter(function (a) { return a.order_id === h.order_id && a.status === 'Active'; }).map(function (a) { return a.attachment_id; }).sort().join(',');
      if (oldAtt !== attIds.slice().sort().join(',')) changes.push({ scope: 'order', key: 'Order', field: 'attachments', from: oldAtt ? 'files changed' : 'none', to: 'updated' });
      if (!changes.length) return { order: VGS.sales.orderView(ctx, user, cur), unchanged: true };
      var now = ctx.now(), post = h.status !== 'New', rev = h.revision + 1;
      var header = Object.assign({}, h, norm.header, { customer_name: cust.customer_name, customer_snapshot_json: o.customer_id === h.customer_id ? h.customer_snapshot_json : VGS.sales.snapshot(cust),
        version: h.version + 1, revision: rev, items_version: h.items_version + 1, revision_ack: post ? 'PENDING' : h.revision_ack, updated_at: now, updated_by: user.name });
      VGS.sales.writeLines(ctx, header, norm.models);
      ctx.repo.t('Sales_Orders').save('order_id', header);                          // commit point
      var prevHdr = VGS.util.clone(h); ['request_id', 'customer_snapshot_json'].forEach(function (k) { delete prevHdr[k]; delete prevHdr._row; });
      ctx.repo.t('Order_Revision_History').insert([{ revision_id: VGS.util.shortId('RV', ctx.uuid()), order_id: h.order_id, revision_no: rev, items_version: h.items_version, timestamp: now,
        user_id: user.user_id, user_name: user.name, reason: reason, post_handover: post ? 'Y' : 'N', changes_json: JSON.stringify(changes).slice(0, 45000), previous_header_json: JSON.stringify(prevHdr).slice(0, 45000) }]);
      VGS.sales.statusEvent(ctx, user, header, post ? 'REVISED_AFTER_HANDOVER' : 'REVISED', h.status, h.status, reason);
      var ent = changes.map(function (c) { return { module: 'Sales Orders', action: post ? 'REVISION_AFTER_HANDOVER' : 'REVISION', ref_type: 'Order', ref_id: h.order_id, field: (c.key && c.key !== 'Order' ? c.key + ' · ' : '') + (c.field === '*' ? 'line' : c.field), from: c.field === '*' ? '' : c.from, to: c.to, reason: 'R' + rev + ': ' + reason }; });
      VGS.audit(ctx, user, ent);
      var learned = VGS.sales.ensureSpecs(ctx, user, header, norm.models);
      var att = VGS.sales.applyAttachments(ctx, h.order_id, attIds);
      return { order: VGS.sales.orderView(ctx, user, VGS.sales.loadOrder(ctx, h.order_id)), unchanged: false, specs_created: learned.length, attachments: att };
    });
  });

  /* ---------- lifecycle ---------- */
  reg('orders.sendToProduction', false, function (ctx, user, p) {
    return VGS.sales.applyEvent(ctx, user, p.order_id, 'SEND_TO_PRODUCTION', { expected_version: p.expected_version, note: p.note });
  });
  reg('orders.cancel', false, function (ctx, user, p) {
    return VGS.sales.applyEvent(ctx, user, p.order_id, 'CANCEL', { expected_version: p.expected_version, note: p.reason });
  });
  /** The doorway for later modules (Planning, Production, Dispatch): validated events only, never a free status change. */
  reg('orders.workflowEvent', false, function (ctx, user, p) {
    return VGS.sales.applyEvent(ctx, user, p.order_id, VGS.util.str(p.event, 40), { expected_version: p.expected_version, note: p.note });
  });

  reg('maintenance.repair', false, function (ctx, user) { _need(VGS.perm.isAdmin(user)); return VGS.repairIntegrity(ctx); });
});
