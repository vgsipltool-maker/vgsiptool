/**
 * VGSIPL Sales Management — Core.gs
 * Pure logic only (no Google services): constants, sheet schema, validation, calculation, workflow rules,
 * role access, hashing. The same file runs in Apps Script, in the Node test suite and in the browser, so the
 * maths and the permission rules cannot drift apart between the client and the server.
 * Nothing here may read another file's variables at load time (Apps Script load order is not guaranteed).
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

VGS.CONST = {
  COMPANY: 'VGSIPL',
  TZ: 'Asia/Kolkata',
  ORDER_PREFIX: 'VGS-SO',
  ENABLED_MODULES: ['sales'],                 // Phase 1. A future module is switched on here and registers its own handlers.
  STATUSES: ['New', 'Sent to Production', 'Production Planned', 'In Production', 'Partially Ready', 'Ready', 'Dispatched', 'Cancelled'],
  ENTRY_TYPES: ['Order', 'Replacement', 'Sample', 'Stock'],
  PRIORITIES: ['Normal', 'High', 'Urgent'],
  SOURCES: ['WhatsApp', 'Phone', 'Email', 'Purchase Order', 'Other'],
  PAD_TYPES: ['Back', 'Side', 'Other'],
  ROLES: ['Admin', 'Sales', 'Viewer'],
  MAX_MODELS: 50, MAX_PADS_PER_MODEL: 30, MAX_DIM_MM: 10000, MAX_QTY: 10000000, MAX_RATE: 10000000, MAX_TEXT: 2000,
  MAX_ATTACHMENTS: 10, MAX_ATTACHMENT_BYTES: 5 * 1024 * 1024,
  ATTACHMENT_TYPES: { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }
};

/* ---------- Sheet schema (single source of truth; Setup.gs builds the tabs from it) ---------- */
VGS.SCHEMA = {
  Customers: ['customer_id', 'customer_name', 'brand_name', 'city', 'contact_person', 'phone', 'gstin', 'email', 'rate_per_cbm',
    'name_key', 'status', 'version', 'created_at', 'created_by', 'updated_at', 'updated_by', 'billing_address', 'delivery_address', 'payment_terms', 'is_deleted', 'deleted_at', 'deleted_by', 'delete_reason', 'delete_batch'],
  Customer_Banking: ['customer_id', 'account_enc', 'last4', 'updated_at', 'updated_by'],
  Customer_Model_Specs: ['spec_id', 'cm_key', 'customer_id', 'customer_name', 'model_key', 'model_name', 'resin_type', 'color', 'version', 'status',
    'source_order_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'is_deleted', 'deleted_at', 'deleted_by', 'delete_reason', 'delete_batch'],
  Model_Pad_Specs: ['pad_spec_id', 'spec_id', 'spec_version', 'pad_seq', 'pad_type', 'length_mm', 'width_mm', 'thickness_mm', 'distributor_mm'],
  Model_Spec_History: ['history_id', 'spec_id', 'customer_id', 'model_name', 'version', 'action', 'timestamp', 'user_id', 'user_name', 'reason',
    'source_order_id', 'changes_json', 'snapshot_json'],
  Sales_Orders: ['order_id', 'seq', 'year', 'version', 'revision', 'items_version', 'status', 'revision_ack', 'entry_type', 'order_date', 'customer_id',
    'customer_name', 'customer_snapshot_json', 'customer_po', 'order_source', 'priority', 'committed_dispatch_date', 'expected_delivery_date',
    'payment_terms', 'delivery_address', 'packing_instructions', 'remarks', 'model_names', 'model_count', 'total_qty', 'total_cbm', 'total_amount',
    'handed_over_at', 'handed_over_by', 'cancel_reason', 'created_at', 'created_by', 'created_by_id', 'updated_at', 'updated_by', 'request_id'],
  Sales_Order_Models: ['model_line_id', 'order_id', 'items_version', 'model_seq', 'model_name', 'model_key', 'resin_type', 'color', 'spec_id',
    'spec_version', 'total_qty', 'total_cbm', 'total_amount'],
  Sales_Order_Pads: ['pad_line_id', 'model_line_id', 'order_id', 'items_version', 'pad_seq', 'pad_type', 'length_mm', 'width_mm', 'thickness_mm',
    'distributor_mm', 'quantity', 'rate_per_cbm', 'cbm', 'amount'],
  Order_Status_History: ['event_id', 'order_id', 'timestamp', 'event', 'from_status', 'to_status', 'revision', 'user_id', 'user_name', 'role', 'note'],
  Order_Revision_History: ['revision_id', 'order_id', 'revision_no', 'items_version', 'timestamp', 'user_id', 'user_name', 'reason', 'post_handover',
    'changes_json', 'previous_header_json'],
  Deletion_Log: ['log_id', 'batch_ref', 'entity', 'record_id', 'record_label', 'action', 'prev_status', 'new_status', 'reason', 'by_email', 'by_name', 'at', 'linked_orders', 'original_json'],
  Order_Drafts: ['draft_id', 'status', 'owner_id', 'owner_name', 'customer_id', 'customer_name', 'entry_type', 'model_names', 'total_qty', 'payload_json', 'order_id', 'version', 'created_at', 'updated_at', 'updated_by'],
  Order_Attachments: ['attachment_id', 'order_id', 'file_id', 'name', 'mime', 'size', 'status', 'uploaded_by_id', 'uploaded_by', 'uploaded_at'],
  Users: ['user_id', 'name', 'email', 'role', 'status', 'password_hash', 'salt', 'created_at', 'last_login', 'must_change_password',
    'designation', 'perms_json', 'is_super', 'invite_hash', 'invite_salt', 'invite_expires', 'invited_by'],
  Access_Templates: ['template_id', 'name', 'perms_json', 'status', 'created_at', 'updated_at', 'updated_by'],
  System_Settings: ['setting_key', 'setting_value', 'updated_at', 'updated_by'],
  Audit_Log: ['audit_id', 'seq', 'timestamp', 'user_id', 'user_name', 'role', 'module', 'action', 'ref_type', 'ref_id', 'field',
    'previous_value', 'new_value', 'reason', 'session_info', 'prev_hash', 'row_hash'],
  Counters: ['key', 'value', 'updated_at'],
  /* durable posting journal: one row per request that changed data (see Journal.gs). Lives in the ADMIN workbook. */
  Posting_Journal: ['journal_id', 'request_id', 'action', 'user_id', 'status', 'started_at', 'finished_at', 'workbooks', 'writes', 'error_code', 'error_message', 'recovery_note'],
  Schema_Versions: ['database', 'tab', 'schema_version', 'columns', 'checked_at', 'note'],
  Backup_Log: ['backup_id', 'started_at', 'finished_at', 'status', 'database', 'file_id', 'file_name', 'message']
};

/** Columns that hold numbers; every other column is treated as text (and written as text, so "=..." never runs as a formula). */
VGS.NUMERIC_COLS = {
  seq: 1, year: 1, version: 1, revision: 1, items_version: 1, spec_version: 1, revision_no: 1, model_count: 1, model_seq: 1, pad_seq: 1,
  total_qty: 1, total_cbm: 1, total_amount: 1, length_mm: 1, width_mm: 1, thickness_mm: 1, distributor_mm: 1, quantity: 1,
  rate_per_cbm: 1, cbm: 1, amount: 1, size: 1, value: 1
};

/* ---------- Calculation: full precision. Nothing is rounded for storage; fix() only removes binary floating-point noise. ---------- */
VGS.calc = {
  fix: function (n) { return Number(Number(n).toPrecision(14)); },
  /** CBM = (L x W x T x Qty) / 1,000,000,000, all dimensions in mm. Distributor is intentionally NOT used. */
  cbm: function (l, w, t, q) { return VGS.calc.fix((l * w * t * q) / 1e9); },
  amount: function (cbm, rate) { return VGS.calc.fix(cbm * rate); },
  sum: function (list) { var s = 0; list.forEach(function (x) { s += x; }); return VGS.calc.fix(s); },
  /** Display only. Indian digit grouping, e.g. 1234567.5 -> 12,34,567.50 */
  inr: function (n, dp) {
    dp = dp === undefined ? 2 : dp;
    var neg = n < 0, s = Math.abs(n).toFixed(dp), parts = s.split('.'), x = parts[0], out;
    if (x.length > 3) { var last3 = x.slice(-3), rest = x.slice(0, -3); out = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3; } else out = x;
    return (neg ? '-' : '') + out + (parts[1] ? '.' + parts[1] : '');
  }
};

/* ---------- Small helpers ---------- */
VGS.util = {
  isDate: function (s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  },
  str: function (v, max) {
    var s = (v === undefined || v === null) ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    return max && s.length > max ? s.slice(0, max) : s;
  },
  /** Strict number: only digits with an optional decimal part. Rejects '', '1e3', '0x10', '-5', 'NaN', ' 12 abc'. Returns NaN when invalid. */
  num: function (v) {
    if (typeof v === 'number') return isFinite(v) && v >= 0 ? v : NaN;
    if (typeof v !== 'string') return NaN;
    var s = v.trim();
    return /^\d{1,12}(\.\d{1,6})?$/.test(s) ? Number(s) : NaN;
  },
  clone: function (o) { return JSON.parse(JSON.stringify(o)); },
  pad4: function (n) { var s = String(n); return s.length >= 4 ? s : ('0000' + s).slice(-4); },
  orderId: function (year, seq) { return VGS.CONST.ORDER_PREFIX + '-' + year + '-' + VGS.util.pad4(seq); },
  parseOrderId: function (id) { var m = /^VGS-SO-(\d{4})-(\d{4,})$/.exec(String(id || '')); return m ? { year: Number(m[1]), seq: Number(m[2]) } : null; },
  shortId: function (prefix, rnd) { return prefix + '-' + String(rnd).replace(/-/g, '').slice(0, 10).toUpperCase(); },
  /** Key used to recognise the same name typed differently: case, spaces, dashes and underscores are ignored. */
  key: function (s) {
    var t = (s === undefined || s === null) ? '' : String(s);
    if (t.normalize) t = t.normalize('NFKC');
    return t.toLowerCase().replace(/[\s_\-\u2010-\u2015]+/g, ' ').trim();
  }
};

/* ---------- Field validators ---------- */
VGS.validate = {
  email: function (s) { return /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$/.test(s) && s.length <= 200; },
  /** Returns the canonical number (10-digit Indian mobile, or a landline with its STD code and leading 0) or '' when invalid. */
  phone: function (s) {
    var d = String(s || '').replace(/[\s\-().]/g, '');
    if (/^\+91/.test(d)) d = d.slice(3); else if (/^0091/.test(d)) d = d.slice(4); else if (/^91\d{10}$/.test(d)) d = d.slice(2);
    if (/^0?[6-9]\d{9}$/.test(d)) return d.slice(-10);
    if (/^0[1-9]\d{8,10}$/.test(d)) return d;
    return '';
  },
  /** GSTIN: format, valid state code and the mod-36 check character. */
  gstin: function (s) {
    s = String(s || '').toUpperCase();
    if (!/^(0[1-9]|[1-2]\d|3[0-8]|97|99)[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s)) return false;
    var cs = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', sum = 0, i;
    for (i = 0; i < 14; i++) { var p = cs.indexOf(s.charAt(i)) * (i % 2 === 0 ? 1 : 2); sum += Math.floor(p / 36) + (p % 36); }
    return cs.charAt((36 - (sum % 36)) % 36) === s.charAt(14);
  },
  account: function (s) { return /^\d{8,20}$/.test(s); }
};

/* ---------- Customers ---------- */
VGS.validateCustomer = function (c, isAdmin) {
  var U = VGS.util, V = VGS.validate, errs = [];
  function e(path, msg) { errs.push({ path: path, message: msg }); }
  c = c || {};
  if (U.str(c.customer_name, 200).length < 2) e('customer_name', 'Enter the customer name.');
  if (U.str(c.city, 100).length < 2) e('city', 'Enter the city.');
  if (!U.str(c.phone)) e('phone', 'Enter the phone number.'); else if (!V.phone(U.str(c.phone, 40))) e('phone', 'Enter a valid 10-digit mobile number or a landline with STD code.');
  var g = U.str(c.gstin, 20).toUpperCase(); if (g && !V.gstin(g)) e('gstin', 'This is not a valid GSTIN (15 characters, valid state code and check letter).');
  var m = U.str(c.email, 200); if (m && !V.email(m)) e('email', 'Enter a valid email address.');
  ['billing_address', 'delivery_address', 'payment_terms'].forEach(function (k) { if (c[k] !== undefined && c[k] !== null && String(c[k]).length > 500) e(k, 'Too long (max 500 characters).'); });
  var r = U.num(c.rate_per_cbm); if (!(r >= 0) || r > VGS.CONST.MAX_RATE) e('rate_per_cbm', 'Enter the fixed rate per CBM in rupees (0 or more).');
  if (c.account_number !== undefined && c.account_number !== null && String(c.account_number).trim() !== '' && !V.account(String(c.account_number).trim()))
    e('account_number', 'Account number must be 8 to 20 digits.');
  return errs;
};
VGS.customerKey = function (name, city) { return VGS.util.key(name) + '|' + VGS.util.key(city); };

/* ---------- Order validation ---------- */
VGS.validateOrder = function (o, opts) {
  var C = VGS.CONST, U = VGS.util, errs = [], resins = (opts && opts.resins) || [];
  function e(path, msg) { errs.push({ path: path, message: msg }); }
  if (!o || typeof o !== 'object') { e('order', 'Order data is missing.'); return errs; }
  if (!U.isDate(o.order_date)) e('order_date', 'Order date is required.');
  if (!U.str(o.customer_id)) e('customer_id', 'Select a customer.');
  if (C.ENTRY_TYPES.indexOf(o.entry_type) < 0) e('entry_type', 'Select the sales entry type.');
  if (C.SOURCES.indexOf(o.order_source) < 0) e('order_source', 'Select how the order was received.');
  if (C.PRIORITIES.indexOf(o.priority) < 0) e('priority', 'Select a priority.');
  if (!U.isDate(o.committed_dispatch_date)) e('committed_dispatch_date', 'Committed dispatch date is required.');
  else if (U.isDate(o.order_date) && o.committed_dispatch_date < o.order_date) e('committed_dispatch_date', 'Dispatch date cannot be before the order date.');
  if (o.expected_delivery_date) {
    if (!U.isDate(o.expected_delivery_date)) e('expected_delivery_date', 'Invalid delivery date.');
    else if (U.isDate(o.committed_dispatch_date) && o.expected_delivery_date < o.committed_dispatch_date) e('expected_delivery_date', 'Delivery date cannot be before the dispatch date.');
  }
  ['customer_po', 'payment_terms', 'delivery_address', 'packing_instructions', 'remarks'].forEach(function (k) {
    if (o[k] !== undefined && o[k] !== null && String(o[k]).length > C.MAX_TEXT) e(k, 'Too long (max ' + C.MAX_TEXT + ' characters).');
  });
  var models = o.models;
  if (!Array.isArray(models) || models.length === 0) { e('models', 'Add at least one cooler model.'); return errs; }
  if (models.length > C.MAX_MODELS) e('models', 'Too many models (max ' + C.MAX_MODELS + ').');
  var seenKeys = {};
  models.forEach(function (m, mi) {
    var mp = 'models[' + mi + ']', ml = 'Model ' + (mi + 1) + ': ';
    if (!m || typeof m !== 'object') { e(mp, 'Invalid model.'); return; }
    if (!U.str(m.model_name)) e(mp + '.model_name', ml + 'enter the model name.');
    else if (U.str(m.model_name).length > 120) e(mp + '.model_name', ml + 'model name is too long.');
    else {   // one saved specification per customer + model, so a model may appear only once per order (add more pads to it instead)
      var mk = U.key(m.model_name);
      if (seenKeys[mk]) e(mp + '.model_name', ml + '"' + U.str(m.model_name) + '" is already on this order. Add more pads to that model instead.');
      seenKeys[mk] = 1;
    }
    if (resins.indexOf(m.resin_type) < 0) e(mp + '.resin_type', ml + 'select the resin type.');
    if (U.str(m.color).length > 60) e(mp + '.color', ml + 'colour is too long.');
    if (!Array.isArray(m.pads) || m.pads.length === 0) { e(mp + '.pads', ml + 'add at least one pad.'); return; }
    if (m.pads.length > C.MAX_PADS_PER_MODEL) e(mp + '.pads', ml + 'too many pads (max ' + C.MAX_PADS_PER_MODEL + ').');
    m.pads.forEach(function (p, pi) {
      var pp = mp + '.pads[' + pi + ']', lab = 'Model ' + (mi + 1) + ', pad ' + (pi + 1) + ': ';
      if (!p || typeof p !== 'object') { e(pp, lab + 'invalid pad.'); return; }
      if (C.PAD_TYPES.indexOf(p.pad_type) < 0) e(pp + '.pad_type', lab + 'select a pad type.');
      [['length_mm', 'length'], ['width_mm', 'width'], ['thickness_mm', 'thickness']].forEach(function (f) {
        var n = U.num(p[f[0]]);
        if (!(n > 0) || n > C.MAX_DIM_MM) e(pp + '.' + f[0], lab + f[1] + ' must be a number above 0 and up to ' + C.MAX_DIM_MM + ' mm.');
      });
      var d = U.num(p.distributor_mm);
      if (!(d >= 0) || d > C.MAX_DIM_MM) e(pp + '.distributor_mm', lab + 'distributor (mm) must be a number, 0 or more.');
      var q = U.num(p.quantity);
      if (!(q >= 1) || q > C.MAX_QTY || Math.floor(q) !== q) e(pp + '.quantity', lab + 'quantity must be a whole number of pieces (1 or more).');
      var r = U.num(p.rate_per_cbm);
      if (!(r >= 0) || r > C.MAX_RATE) e(pp + '.rate_per_cbm', lab + 'rate per CBM must be a number, 0 or more.');
      else if (o.entry_type === 'Order' && !(r > 0)) e(pp + '.rate_per_cbm', lab + 'rate per CBM is required for an Order. Set the customer rate or enter it here.');
    });
  });
  return errs;
};

/**
 * Canonical stored shape from a validated payload. Every derived number is recomputed here; totals sent by a client are never trusted.
 * `prevLineIds` is the set of line ids that already exist on this order; any other id is replaced by a fresh one.
 */
VGS.normalizeOrder = function (o, newId, prevLineIds) {
  var U = VGS.util, calc = VGS.calc, seen = {};
  prevLineIds = prevLineIds || {};
  function lineId(given, prefix) {
    if (given && prevLineIds[given] && !seen[given]) { seen[given] = 1; return given; }
    var id; do { id = newId(prefix); } while (seen[id] || prevLineIds[id]);
    seen[id] = 1; return id;
  }
  var models = o.models.map(function (m, mi) {
    var pads = m.pads.map(function (p, pi) {
      var L = U.num(p.length_mm), W = U.num(p.width_mm), T = U.num(p.thickness_mm), D = U.num(p.distributor_mm), Q = U.num(p.quantity), R = U.num(p.rate_per_cbm);
      var cbm = calc.cbm(L, W, T, Q);
      return { line_id: lineId(p.line_id, 'P'), pad_seq: pi + 1, pad_type: p.pad_type, length_mm: L, width_mm: W, thickness_mm: T, distributor_mm: D,
        quantity: Q, rate_per_cbm: R, cbm: cbm, amount: calc.amount(cbm, R) };
    });
    return { line_id: lineId(m.line_id, 'M'), model_seq: mi + 1, model_name: U.str(m.model_name, 120), model_key: U.key(m.model_name),
      resin_type: m.resin_type, color: U.str(m.color, 60), spec_id: U.str(m.spec_id, 40), spec_version: Number(m.spec_version) || 0, pads: pads,
      total_qty: calc.sum(pads.map(function (p) { return p.quantity; })), total_cbm: calc.sum(pads.map(function (p) { return p.cbm; })),
      total_amount: calc.sum(pads.map(function (p) { return p.amount; })) };
  });
  var names = []; models.forEach(function (m) { if (names.indexOf(m.model_name) < 0) names.push(m.model_name); });
  return {
    header: {
      entry_type: o.entry_type, order_date: o.order_date, customer_id: U.str(o.customer_id, 60), customer_po: U.str(o.customer_po, 200),
      order_source: o.order_source, priority: o.priority, committed_dispatch_date: o.committed_dispatch_date,
      expected_delivery_date: o.expected_delivery_date || '', payment_terms: U.str(o.payment_terms, 200),
      delivery_address: U.str(o.delivery_address, VGS.CONST.MAX_TEXT), packing_instructions: U.str(o.packing_instructions, VGS.CONST.MAX_TEXT),
      remarks: U.str(o.remarks, VGS.CONST.MAX_TEXT), model_names: names.join(', ').slice(0, 1000), model_count: models.length,
      total_qty: calc.sum(models.map(function (m) { return m.total_qty; })), total_cbm: calc.sum(models.map(function (m) { return m.total_cbm; })),
      total_amount: calc.sum(models.map(function (m) { return m.total_amount; }))
    },
    models: models
  };
};

/* ---------- Saved model specification (party-wise memory) ---------- */
VGS.spec = {
  /** The reusable part of a model line: resin, colour and the pad geometry. Quantities and rates are never part of it. */
  content: function (m) {
    return { resin_type: m.resin_type, color: VGS.util.str(m.color, 60), pads: (m.pads || []).map(function (p) {
      return { pad_type: p.pad_type, length_mm: Number(p.length_mm), width_mm: Number(p.width_mm), thickness_mm: Number(p.thickness_mm), distributor_mm: Number(p.distributor_mm) };
    }) };
  },
  /** Human-readable list of differences between two spec contents (empty when identical). */
  diff: function (a, b) {
    var out = [];
    if (a.resin_type !== b.resin_type) out.push({ field: 'Resin type', from: a.resin_type, to: b.resin_type });
    if (VGS.util.key(a.color) !== VGS.util.key(b.color)) out.push({ field: 'Colour', from: a.color, to: b.color });
    var n = Math.max(a.pads.length, b.pads.length), i, f;
    for (i = 0; i < n; i++) {
      var x = a.pads[i], y = b.pads[i], lab = 'Pad ' + (i + 1);
      if (!x) { out.push({ field: lab, from: '', to: y.pad_type + ' ' + y.length_mm + '×' + y.width_mm + '×' + y.thickness_mm + ' D' + y.distributor_mm }); continue; }
      if (!y) { out.push({ field: lab, from: x.pad_type + ' ' + x.length_mm + '×' + x.width_mm + '×' + x.thickness_mm + ' D' + x.distributor_mm, to: '' }); continue; }
      ['pad_type', 'length_mm', 'width_mm', 'thickness_mm', 'distributor_mm'].forEach(function (k) {
        if (String(x[k]) !== String(y[k])) out.push({ field: lab + ' ' + k.replace('_mm', '').replace('_', ' '), from: x[k], to: y[k] });
      });
    }
    return out;
  },
  same: function (a, b) { return VGS.spec.diff(a, b).length === 0; },
  /** Validate a spec payload (used by the explicit "Update saved model specifications" action). */
  validate: function (s, resins) {
    var C = VGS.CONST, U = VGS.util, errs = [];
    function e(path, msg) { errs.push({ path: path, message: msg }); }
    if (resins.indexOf(s.resin_type) < 0) e('resin_type', 'Select the resin type.');
    if (U.str(s.color).length > 60) e('color', 'Colour is too long.');
    if (!Array.isArray(s.pads) || !s.pads.length) { e('pads', 'A specification needs at least one pad.'); return errs; }
    if (s.pads.length > C.MAX_PADS_PER_MODEL) e('pads', 'Too many pads.');
    s.pads.forEach(function (p, i) {
      var pp = 'pads[' + i + ']', lab = 'Pad ' + (i + 1) + ': ';
      if (C.PAD_TYPES.indexOf(p.pad_type) < 0) e(pp + '.pad_type', lab + 'select a pad type.');
      ['length_mm', 'width_mm', 'thickness_mm'].forEach(function (k) { var n = U.num(p[k]); if (!(n > 0) || n > C.MAX_DIM_MM) e(pp + '.' + k, lab + k.replace('_mm', '') + ' must be above 0 and up to ' + C.MAX_DIM_MM + ' mm.'); });
      var d = U.num(p.distributor_mm); if (!(d >= 0) || d > C.MAX_DIM_MM) e(pp + '.distributor_mm', lab + 'distributor must be a number, 0 or more.');
    });
    return errs;
  }
};

/* ---------- Diff of two order versions, for the revision record and the audit trail ---------- */
VGS.HEADER_DIFF_FIELDS = ['entry_type', 'customer_id', 'customer_po', 'order_source', 'order_date', 'committed_dispatch_date', 'expected_delivery_date',
  'priority', 'payment_terms', 'delivery_address', 'packing_instructions', 'remarks'];
VGS.MODEL_DIFF_FIELDS = ['model_name', 'resin_type', 'color'];
VGS.PAD_DIFF_FIELDS = ['pad_type', 'length_mm', 'width_mm', 'thickness_mm', 'distributor_mm', 'quantity', 'rate_per_cbm'];
VGS.diffOrders = function (prev, next) {
  var out = [];
  function cmp(scope, key, fields, a, b) {
    fields.forEach(function (f) {
      var x = a[f] === undefined ? '' : a[f], y = b[f] === undefined ? '' : b[f];
      if (String(x) !== String(y)) out.push({ scope: scope, key: key, field: f, from: x, to: y });
    });
  }
  cmp('order', 'Order', VGS.HEADER_DIFF_FIELDS, prev.header, next.header);
  var pm = {}, nm = {};
  prev.models.forEach(function (m) { pm[m.line_id] = m; });
  next.models.forEach(function (m) { nm[m.line_id] = m; });
  function mlabel(m) { return 'Model ' + m.model_seq + ' (' + m.model_name + ')'; }
  prev.models.forEach(function (m) { if (!nm[m.line_id]) out.push({ scope: 'model', key: mlabel(m), field: '*', from: 'present', to: 'removed' }); });
  next.models.forEach(function (m) {
    var o = pm[m.line_id];
    if (!o) { out.push({ scope: 'model', key: mlabel(m), field: '*', from: 'absent', to: 'added' }); return; }
    cmp('model', mlabel(m), VGS.MODEL_DIFF_FIELDS, o, m);
    var pp = {}, np = {};
    o.pads.forEach(function (p) { pp[p.line_id] = p; });
    m.pads.forEach(function (p) { np[p.line_id] = p; });
    function plabel(p) { return mlabel(m) + ' / ' + p.pad_type + ' #' + p.pad_seq; }
    o.pads.forEach(function (p) { if (!np[p.line_id]) out.push({ scope: 'pad', key: mlabel(m) + ' / ' + p.pad_type + ' #' + p.pad_seq, field: '*', from: 'present', to: 'removed' }); });
    m.pads.forEach(function (p) {
      var q = pp[p.line_id];
      if (!q) out.push({ scope: 'pad', key: plabel(p), field: '*', from: 'absent', to: 'added' });
      else cmp('pad', plabel(p), VGS.PAD_DIFF_FIELDS, q, p);
    });
  });
  var a = prev.header, b = next.header;
  ['model_count', 'total_qty', 'total_cbm', 'total_amount'].forEach(function (f) { if (String(a[f]) !== String(b[f])) out.push({ scope: 'totals', key: 'Totals', field: f, from: a[f], to: b[f] }); });
  return out;
};

/* ---------- Order lifecycle: every status change is a validated event, so a later module can drive its own steps without touching Sales ---------- */
VGS.workflow = {
  /** from: statuses the event may start from; roles: who may fire it. 'Planning', 'Production' and 'Dispatch' are the roles future modules will add. */
  EVENTS: {
    SEND_TO_PRODUCTION: { from: ['New'], to: 'Sent to Production', roles: ['Admin', 'Sales'] },
    PRODUCTION_PLANNED: { from: ['Sent to Production'], to: 'Production Planned', roles: ['Planning'] },
    PRODUCTION_STARTED: { from: ['Sent to Production', 'Production Planned'], to: 'In Production', roles: ['Production', 'Planning'] },
    PARTIALLY_READY: { from: ['In Production'], to: 'Partially Ready', roles: ['Production'] },
    READY: { from: ['In Production', 'Partially Ready'], to: 'Ready', roles: ['Production'] },
    DISPATCHED: { from: ['Ready', 'Partially Ready'], to: 'Dispatched', roles: ['Dispatch'] },
    REVISION_ACKNOWLEDGED: { from: ['Sent to Production', 'Production Planned', 'In Production', 'Partially Ready', 'Ready'], to: null, roles: ['Planning', 'Production'] },
    CANCEL: { from: ['New', 'Sent to Production', 'Production Planned'], to: 'Cancelled', roles: ['Admin', 'Sales'], adminFrom: ['Sent to Production', 'Production Planned'] }
  },
  /** Returns '' when allowed, otherwise the reason it is not. */
  check: function (role, status, event) {
    var ev = VGS.workflow.EVENTS[event];
    if (!ev) return 'Unknown event.';
    if (ev.roles.indexOf(role) < 0) return 'Your role (' + role + ') cannot do this. It is done by the ' + ev.roles.join(' or ') + ' team.';
    if (ev.from.indexOf(status) < 0) return 'This order is "' + status + '", so this step is not available.';
    if (ev.adminFrom && ev.adminFrom.indexOf(status) >= 0 && role !== 'Admin') return 'Only an administrator can cancel an order that has been sent to production.';
    return '';
  }
};

/* ---------- Permissions (enforced server-side in Service files; the UI uses the same functions only to hide buttons) ---------- */
VGS.POLICY = { SALES_EDITABLE: ['New', 'Sent to Production', 'Production Planned'], ADMIN_EDITABLE: ['New', 'Sent to Production', 'Production Planned', 'In Production', 'Partially Ready', 'Ready'] };
VGS.perm = {
  isAdmin: function (u) { return !!u && u.role === 'Admin'; },
  /** Edit = create a new revision of the order. */
  canRevise: function (u, order) {
    if (!u || (u.role !== 'Admin' && u.role !== 'Sales')) return false;
    return (u.role === 'Admin' ? VGS.POLICY.ADMIN_EDITABLE : VGS.POLICY.SALES_EDITABLE).indexOf(order.status) >= 0;
  },
  canManageUsers: function (u) { return VGS.perm.isAdmin(u); }
};

/* ---------- Role access: which roles may call which action (enforced in VGS.handle before any handler runs) ---------- */
(function () {
  var A = 'Admin', S = 'Sales', V = 'Viewer', ALL = [A, S, V];
  VGS.ACCESS = {
    'auth.logout': ALL, 'auth.changePassword': ALL, 'meta.get': ALL,
    'customers.list': ALL, 'customers.save': [A, S], 'customers.revealAccount': [A], 'customers.check': [A, S], 'customers.export': [A, S], 'customers.import.check': [A, S], 'customers.import.confirm': [A, S], 'drafts.save': [A, S], 'drafts.list': [A, S], 'drafts.get': [A, S], 'drafts.discard': [A, S],
    'specs.list': ALL, 'specs.forCustomer': ALL, 'specs.lookup': [A, S], 'specs.get': ALL, 'specs.update': [A, S], 'specs.setStatus': [A], 'specs.delete': [], 'specs.restore': [], 'customers.delete': [], 'customers.restore': [], 'deleted.list': [],
    'orders.list': ALL, 'orders.get': ALL, 'orders.revision': ALL, 'orders.create': [A, S], 'orders.update': [A, S],
    'orders.sendToProduction': [A, S], 'orders.cancel': [A, S], 'orders.workflowEvent': [A, S],
    'attachments.upload': [A, S], 'attachments.download': ALL,
    'users.list': [A], 'users.save': [A], 'settings.save': [A], 'audit.list': [A], 'audit.verify': [A], 'maintenance.repair': [A],
    'settings.themeSave': [A], 'settings.themeReset': [A], 'profile.save': ALL, 'access.overview': ALL, 'system.status': [A], 'orders.fulfilment': ALL
  };
  /** Which module an action belongs to; an action of a module that is not enabled is refused even for an administrator. */
  VGS.ACTION_MODULE = { customers: 'sales', specs: 'sales', orders: 'sales', attachments: 'sales' };
  VGS.ROLE_DESCRIPTIONS = {
    Admin: 'Everything: users, company settings, account numbers, saved specifications, and revisions up to dispatch.',
    Sales: 'Adds customers (without account numbers), punches and revises orders until production planning, sends orders to production, updates saved model specifications.',
    Viewer: 'Read-only access to customers, orders and saved specifications.'
  };
})();
VGS.can = function (role, action) { var r = VGS.ACCESS[action]; return !!r && r.indexOf(role) >= 0; };
VGS.moduleOf = function (action) { return VGS.ACTION_MODULE[String(action).split('.')[0]] || ''; };
VGS.moduleEnabled = function (action) { var m = VGS.moduleOf(action); return !m || VGS.CONST.ENABLED_MODULES.indexOf(m) >= 0; };

/* ---------- Settings (stored as text in System_Settings; typed here) ---------- */
VGS.SETTING_DEFS = [
  { key: 'company_name', type: 'text', def: 'VGSIPL', label: 'Company name' },
  { key: 'company_legal_name', type: 'text', def: '', label: 'Legal name (printed on the sales order)' },
  { key: 'company_address', type: 'text', def: '', label: 'Address (printed on the sales order)' },
  { key: 'company_gstin', type: 'text', def: '', label: 'Company GSTIN' },
  { key: 'company_phone', type: 'text', def: '', label: 'Company phone' },
  { key: 'company_email', type: 'text', def: '', label: 'Company email' },
  { key: 'resin_types', type: 'list', def: ['Regular', 'Dura', 'Flexi'], label: 'Resin types offered on the order form' },
  { key: 'order_start_number', type: 'int', def: 1, label: 'First sales order number of a year (the sequence never goes backwards)' },
  { key: 'sales_update_specs', type: 'bool', def: true, label: 'Sales users may update saved model specifications' },
  { key: 'sales_edit_others', type: 'bool', def: true, label: 'Sales users may revise orders created by other sales users' }
];
VGS.settings = {
  parse: function (rows) {
    var raw = {}; (rows || []).forEach(function (r) { raw[r.setting_key] = r.setting_value; });
    var out = {};
    VGS.SETTING_DEFS.forEach(function (d) {
      var v = raw[d.key];
      if (v === undefined || v === '') out[d.key] = d.def;
      else if (d.type === 'bool') out[d.key] = (v === true || v === 'true' || v === 'TRUE');
      else if (d.type === 'int') out[d.key] = Math.max(1, Math.round(Number(v)) || d.def);
      else if (d.type === 'list') { var l = String(v).split('|').map(function (x) { return x.trim(); }).filter(Boolean); out[d.key] = l.length ? l : d.def; }
      else out[d.key] = String(v);
    });
    return out;
  },
  serialize: function (def, v) { return def.type === 'list' ? v.join('|') : String(v); }
};


/* ---------- Appearance & Theme: the one list of allowed choices, shared by the server (validation) and the browser (theme engine) ---------- */
VGS.theme = (function () {
  var OPT = {
    accent: ['turquoise', 'teal', 'ocean', 'slate', 'emerald', 'custom'], mode: ['system', 'light', 'dark'], bg: ['light', 'balanced', 'deeper'],
    surface: ['white', 'tinted'], sidebar: ['surface', 'tinted', 'deep'], font: ['inter', 'roboto', 'opensans', 'poppins', 'system'],
    size: ['small', 'medium', 'large'], weight: ['regular', 'medium', 'semibold'], depth: ['flat', 'soft', 'elevated'],
    density: ['compact', 'comfortable', 'spacious'], rows: ['compact', 'normal', 'relaxed'], header: ['soft', 'strong'], controls: ['compact', 'default', 'large']
  };
  var DEF = { accent: 'turquoise', custom: '#0a8590', mode: 'system', bg: 'balanced', surface: 'white', sidebar: 'surface', font: 'inter', size: 'medium', weight: 'regular',
    depth: 'soft', radius: 12, density: 'comfortable', rows: 'normal', header: 'soft', controls: 'default' };
  function hex(v) {
    var s = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
    if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
    return /^#[0-9a-f]{6}$/.test(s) ? s : '';
  }
  /** Keeps only valid keys. partial=true returns just what was given (personal overrides); otherwise every key is filled from the defaults. */
  function sanitize(o, partial) {
    var out = {}, k; o = (o && typeof o === 'object') ? o : {};
    Object.keys(OPT).forEach(function (key) { if (OPT[key].indexOf(o[key]) >= 0) out[key] = o[key]; });
    var h = hex(o.custom); if (h) out.custom = h;
    if (o.radius !== undefined && o.radius !== null && o.radius !== '') { var r = Math.round(Number(o.radius)); if (r >= 0 && r <= 20) out.radius = r; }
    if (partial) return out;
    for (k in DEF) if (out[k] === undefined) out[k] = DEF[k];
    return out;
  }
  return { OPT: OPT, DEF: DEF, sanitize: sanitize, hex: hex };
})();

/* ---------- SHA-256 (pure JS; used for the tamper-evident audit chain) ---------- */
VGS.sha256 = function (str) {
  function rr(n, x) { return (x >>> n) | (x << (32 - n)); }
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var b = [], i, j, s = unescape(encodeURIComponent(String(str)));
  for (i = 0; i < s.length; i++) b.push(s.charCodeAt(i));
  var bitLen = b.length * 8; b.push(0x80);
  while (b.length % 64 !== 56) b.push(0);
  b.push(0, 0, 0, 0, (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
  for (i = 0; i < b.length; i += 64) {
    var w = [];
    for (j = 0; j < 16; j++) w[j] = (b[i + 4 * j] << 24) | (b[i + 4 * j + 1] << 16) | (b[i + 4 * j + 2] << 8) | b[i + 4 * j + 3];
    for (j = 16; j < 64; j++) {
      var s0 = rr(7, w[j - 15]) ^ rr(18, w[j - 15]) ^ (w[j - 15] >>> 3), s1 = rr(17, w[j - 2]) ^ rr(19, w[j - 2]) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    var a = H[0], bb = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (j = 0; j < 64; j++) {
      var S1 = rr(6, e) ^ rr(11, e) ^ rr(25, e), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[j] + w[j]) | 0;
      var S0 = rr(2, a) ^ rr(13, a) ^ rr(22, a), mj = (a & bb) ^ (a & c) ^ (bb & c), t2 = (S0 + mj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + bb) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
};

/* ---------- Audit chain: every row carries the hash of the previous row ---------- */
VGS.auditHash = function (prevHash, r) {
  return VGS.sha256([prevHash || '', r.audit_id, r.seq, r.timestamp, r.user_id, r.module, r.action, r.ref_type, r.ref_id, r.field, r.previous_value, r.new_value, r.reason].join('\u001f'));
};
VGS.auditVerify = function (rows) {
  var prev = '', seq = 0;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i]; seq++;
    if (r.seq !== seq) return { ok: false, message: 'Audit row ' + (i + 2) + ': sequence jumps from ' + (seq - 1) + ' to ' + r.seq + ' (a row was removed or inserted).' };
    if (r.prev_hash !== prev) return { ok: false, message: 'Audit row ' + (i + 2) + ' (' + r.audit_id + '): chain link broken.' };
    if (VGS.auditHash(prev, r) !== r.row_hash) return { ok: false, message: 'Audit row ' + (i + 2) + ' (' + r.audit_id + '): contents were changed after they were written.' };
    prev = r.row_hash;
  }
  return { ok: true, message: rows.length ? 'Intact: ' + rows.length + ' entries, chain verified.' : 'No entries yet.' };
};

/* ---------- Sealing sensitive values (customer bank account numbers) ----------
 * HMAC-SHA256 in counter mode produces a keystream that is XORed with the value; a second HMAC authenticates it.
 * The key lives in Script Properties (DATA_KEY), never in the spreadsheet or in browser code. Someone who can open the
 * Sheet but not the Apps Script project sees only ciphertext. Values are restricted to ASCII digits, so bytes = characters. */
VGS.secret = {
  _hex: function (bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); },
  _stream: function (ctx, nonce, n) {
    var out = [], i = 0, key = ctx.crypto.dataKey();
    while (out.length < n) { out = out.concat(ctx.crypto.hmacBytes(key, 'enc|' + nonce + '|' + i)); i++; }
    return out.slice(0, n);
  },
  _mac: function (ctx, nonce, hex) { return VGS.secret._hex(ctx.crypto.hmacBytes(ctx.crypto.dataKey(), 'mac|' + nonce + '|' + hex).slice(0, 12)); },
  seal: function (ctx, plain) {
    plain = String(plain); var nonce = ctx.crypto.salt().slice(0, 24), ks = VGS.secret._stream(ctx, nonce, plain.length), ct = [];
    for (var i = 0; i < plain.length; i++) ct.push(plain.charCodeAt(i) ^ ks[i]);
    var hex = VGS.secret._hex(ct);
    return 'v1.' + nonce + '.' + hex + '.' + VGS.secret._mac(ctx, nonce, hex);
  },
  /** Returns the plain value, or null if the text is not a sealed value or has been tampered with. */
  open: function (ctx, sealed) {
    var p = String(sealed || '').split('.');
    if (p.length !== 4 || p[0] !== 'v1' || !/^[0-9a-f]*$/.test(p[2])) return null;
    if (VGS.secret._mac(ctx, p[1], p[2]) !== p[3]) return null;
    var ks = VGS.secret._stream(ctx, p[1], p[2].length / 2), out = '';
    for (var i = 0; i < p[2].length / 2; i++) out += String.fromCharCode(parseInt(p[2].substr(i * 2, 2), 16) ^ ks[i]);
    return out;
  }
};

/* Module extension point: other module files (e.g. RMCore.gs) register an installer in VGS._ext; it runs here if this file loaded last, or at once if this file loaded first. */
(VGS._ext || []).forEach(function (f) { f(); });
VGS._coreReady = true;
