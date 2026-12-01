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
    created_at: c.created_at, created_by: c.created_by, updated_at: c.updated_at, updated_by: c.updated_by };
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
  r.revision_pending = h.revision_ack === 'PENDING'; return r;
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
    var bank = {}; ctx.repo.t('Customer_Banking').all().forEach(function (b) { bank[b.customer_id] = b; });
    return { customers: ctx.repo.t('Customers').all().map(function (c) { return VGS.sales.customerView(c, bank[c.customer_id]); }) };
  });

  reg('customers.save', false, function (ctx, user, p) {
    var c = p.customer || {}, U = VGS.util, isAdmin = VGS.perm.isAdmin(user);
    var touchesAccount = c.account_number !== undefined && c.account_number !== null;
    if (touchesAccount && !isAdmin) throw VGS.Err('FORBIDDEN', 'Only an administrator can view or change bank account numbers.');
    _checkErrs(VGS.validateCustomer(c, isAdmin));
    var name = U.str(c.customer_name, 200), city = U.str(c.city, 100), gst = U.str(c.gstin, 20).toUpperCase(), rate = U.num(c.rate_per_cbm);
    var acct = touchesAccount ? String(c.account_number).trim() : null;
    if (acct && !ctx.crypto.dataKey()) throw VGS.Err('UNAVAILABLE', 'Account numbers cannot be saved yet: the data key is missing. An administrator must run VGSIPL Sales > 1. Set up.');
    return ctx.lock.run(function () {
      var all = ctx.repo.t('Customers').all(), now = ctx.now(), prev = c.customer_id ? all.filter(function (x) { return x.customer_id === c.customer_id; })[0] : null;
      if (c.customer_id && !prev) throw VGS.Err('NOT_FOUND', 'Customer not found.');
      if (prev && Number(c.expected_version) !== prev.version)
        throw VGS.Err('CONFLICT', 'This customer was changed by ' + (prev.updated_by || 'someone else') + ' after you opened it. Reload and try again.', { current_version: prev.version });
      var key = VGS.customerKey(name, city), self = prev && prev.customer_id;
      if (all.some(function (x) { return x.name_key === key && x.customer_id !== self; })) _fieldErr('customer_name', 'A customer named "' + name + '" in ' + city + ' already exists.');
      if (gst && all.some(function (x) { return x.gstin === gst && x.customer_id !== self; })) _fieldErr('gstin', 'This GSTIN already belongs to another customer.');
      var status = c.status === 'Inactive' ? 'Inactive' : 'Active';
      if (prev && prev.status !== status) _need(isAdmin, 'Only an administrator can activate or deactivate a customer.');
      var rec = Object.assign({}, prev || {}, { customer_name: name, brand_name: U.str(c.brand_name, 120), city: city, contact_person: U.str(c.contact_person, 120),
        phone: VGS.validate.phone(U.str(c.phone, 40)), gstin: gst, email: U.str(c.email, 200).toLowerCase(), rate_per_cbm: rate, name_key: key, status: prev ? status : 'Active',
        version: prev ? prev.version + 1 : 1, updated_at: now, updated_by: user.name });
      if (!prev) {
        rec.customer_id = _seqId(ctx, 'CUSTOMER', 'CUST', function (id) { return all.some(function (x) { return x.customer_id === id; }); });
        rec.created_at = now; rec.created_by = user.name;
      }
      var ent = [], labels = { customer_name: 'customer name', brand_name: 'brand', city: 'city', contact_person: 'contact person', phone: 'phone', gstin: 'GSTIN', email: 'email', rate_per_cbm: 'rate per CBM', status: 'status' };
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
    return { specs: ctx.repo.t('Customer_Model_Specs').all().map(function (s) {
      var o = VGS.sales.specView(ctx, s, false);
      o.pads = (padsBy[s.spec_id + '/' + s.version] || []).sort(function (a, b) { return a.pad_seq - b.pad_seq; }).map(function (p) { return { pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm }; });
      o.order_count = Object.keys(orders[s.spec_id] || {}).length; return o;
    }) };
  });

  reg('specs.forCustomer', false, function (ctx, user, p) {
    var c = ctx.repo.t('Customers').all().filter(function (x) { return x.customer_id === p.customer_id; })[0];
    if (!c) throw VGS.Err('NOT_FOUND', 'Customer not found.');
    return { rate_per_cbm: c.rate_per_cbm, specs: ctx.repo.t('Customer_Model_Specs').all().filter(function (s) { return s.customer_id === c.customer_id && s.status === 'Active'; })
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
      if (s.status !== 'Active') throw VGS.Err('VALIDATION', 'This specification is archived. Restore it first.');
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

  reg('orders.create', false, function (ctx, user, p, req) {
    var rid = VGS.util.str(p.request_id || req.request_id, 80);
    if (rid.length < 8) throw VGS.Err('VALIDATION', 'Missing submission key. Reload the page and try again.');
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
