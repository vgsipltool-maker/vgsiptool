/**
 * VGSIPL Raw Material — RMCore.gs
 * Pure logic for the Raw Material module (no Google services): constants, sheet schema, line maths, stock-balance maths from the
 * ledger, and the material-specification check. The same file runs in Apps Script, in the Node tests and in the browser.
 *
 * This file ADDS to the shared tables (schema, access, roles, module list) through an installer, so Core.gs (and the Sales module) do not
 * need to know about it. Apps Script load order is not guaranteed: if Core.gs has already loaded the installer runs now, otherwise Core.gs
 * runs it when it finishes (its last line drains VGS._ext).
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

VGS.RM = {
  TYPES: ['Resin', 'Hardener', 'Glue', 'Paper', 'Colour', 'Packing Material', 'Other'],
  PACKAGES: ['Nug', 'Tank', 'Box', 'Bag', 'Drum', 'Roll', 'Other', 'Loose'],
  NO_BATCH: 'Unbatched', NO_PACK: 'Loose',
  UNITS: ['KG', 'Litre', 'Metre', 'Piece', 'Sheet', 'Rolls', 'Boxes', 'Bags', 'Tanks'],
  QC: ['Accepted', 'Quarantine', 'Rejected'],
  DEPARTMENTS: ['Resin', 'Oven', 'Maintenance', 'Scrap', 'Cutting', 'Packing', 'Other'],
  SHIFTS: ['Shift A', 'Shift B', 'Shift C', 'General'],
  ATTRIBUTES: ['resin_type', 'color', 'any'],
  /** Sales orders whose material may be planned against: handed to production and not yet dispatched or cancelled. */
  ORDER_STATUSES: ['Sent to Production', 'Production Planned', 'In Production', 'Partially Ready'],
  LOCS: { STORES: 'Stores', QUARANTINE: 'Quarantine', REJECTED: 'Rejected', SUPPLIER: 'Supplier', CONSUMED: 'Consumed', ADJUST: 'Adjustment' },
  MAX_LINES: 40, MAX_ALLOCS: 60, MAX_PACKAGES: 1000000, MAX_QTY: 1e9
};

/* ---------- number helpers (strict, like the Sales rules: no "1e3", no negatives) ---------- */
VGS.RM.num = function (v) { return VGS.util.num(v); };
VGS.RM.whole = function (v) { var n = VGS.util.num(v); return (n === n && Math.floor(n) === n) ? n : NaN; };
/** packages x quantity-per-package (+ loose quantity from an opened container). Full precision, floating-point noise removed. */
VGS.RM.lineTotal = function (packages, perPackage, loose) { return VGS.calc.fix(packages * perPackage + (loose || 0)); };
VGS.RM.locFloor = function (dept) { return 'Floor:' + dept; };
VGS.RM.isFloor = function (loc) { return String(loc).indexOf('Floor:') === 0; };
VGS.RM.qcLoc = function (qc) { return qc === 'Accepted' ? 'Stores' : qc === 'Quarantine' ? 'Quarantine' : 'Rejected'; };
/** One lot = one material + batch + unit + package type. Two different package types of the same batch are counted separately. */
VGS.RM.lotKey = function (rmId, batchNo, unit, pkg) { return [rmId, VGS.util.key(batchNo), unit, pkg].join('|'); };

/* ---------- stock from the immutable ledger ---------- */
/**
 * Builds balances from ledger rows: { 'lotKey@location': {lot_key, rm_id, batch_no, package_type, unit, loc, packages, qty} }.
 * Locations outside the company (Supplier, Consumed) are ignored. Company inventory = Stores + Quarantine + every Floor:<department>;
 * 'Rejected' material is recorded but is not company inventory (it goes back to the supplier).
 */
VGS.RM.balances = function (ledger) {
  var out = {}, EXT = { 'Supplier': 1, 'Consumed': 1, 'Adjustment': 1 };
  function bump(r, loc, sign) {
    if (EXT[loc]) return;
    var k = r.lot_key + '@' + loc, b = out[k];
    if (!b) b = out[k] = { lot_key: r.lot_key, rm_id: r.rm_id, batch_no: r.batch_no, package_type: r.package_type, unit: r.unit, loc: loc, packages: 0, qty: 0 };
    b.packages = VGS.calc.fix(b.packages + sign * r.packages); b.qty = VGS.calc.fix(b.qty + sign * r.qty);
  }
  ledger.forEach(function (r) { bump(r, r.from_loc, -1); bump(r, r.to_loc, +1); });
  return out;
};
VGS.RM.at = function (bal, lotKey, loc) { return bal[lotKey + '@' + loc] || { packages: 0, qty: 0 }; };
VGS.RM.isCompanyLoc = function (loc) { return loc === 'Stores' || loc === 'Quarantine' || VGS.RM.isFloor(loc); };

/* ---------- material specification check ---------- */
/** Order lines allowed for planning: required material per Sales model = its resin type and colour (read from Sales, never changed). */
VGS.RM.rulesFor = function (rules, rmType, alloc) {
  var specific = [], any = [], rt = VGS.util.key(alloc.resin_type), col = VGS.util.key(alloc.color);
  rules.forEach(function (r) {
    if (r.status !== 'Active' || r.rm_type !== rmType) return;
    if (r.attribute === 'any') any.push(r);
    else if (r.attribute === 'resin_type' && rt && VGS.util.key(r.attr_value) === rt) specific.push(r);
    else if (r.attribute === 'color' && col && VGS.util.key(r.attr_value) === col) specific.push(r);
  });
  return specific.length ? specific : any;
};
VGS.RM.ids = function (rule) { return String(rule.approved_rm_ids || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); };

/**
 * allocs: this issue's active allocations; peers: other issues' active allocations in the same production batch;
 * lines: material lines; rules: RM_Specification_Rules; mats: { rm_id: material }.
 * Returns { findings:[...], status:'Verified'|'Mismatch'|'Missing'|'Conflict', sig }.
 * Nothing is inferred: a material type with no approved rule for an order is reported as MISSING, never silently accepted.
 */
VGS.RM.evaluate = function (allocs, peers, lines, rules, mats) {
  var findings = [], approvedBy = {};   // approvedBy[type] = [{alloc, ids}]
  var types = {};
  lines.forEach(function (l) { types[l.rm_type] = 1; });
  function label(a) { return a.order_id + ' · ' + a.model_name; }
  function need(a) { return [a.resin_type ? 'resin type ' + a.resin_type : '', a.color ? 'colour ' + a.color : ''].filter(Boolean).join(', ') || 'no resin type or colour recorded'; }
  allocs.concat(peers).forEach(function (a) {
    Object.keys(types).forEach(function (t) {
      var rs = VGS.RM.rulesFor(rules, t, a), ids = [];
      rs.forEach(function (r) { VGS.RM.ids(r).forEach(function (i) { if (ids.indexOf(i) < 0) ids.push(i); }); });
      (approvedBy[t] = approvedBy[t] || []).push({ alloc: a, ids: ids, rules: rs.length, mine: allocs.indexOf(a) >= 0 });
    });
  });
  allocs.forEach(function (a) {
    lines.forEach(function (l) {
      var info = (approvedBy[l.rm_type] || []).filter(function (x) { return x.alloc === a; })[0];
      var approvedNames = info ? info.ids.map(function (i) { return mats[i] ? mats[i].grade : i; }) : [];
      var base = { order_id: a.order_id, customer: a.customer_name, model: a.model_name, rm_type: l.rm_type, requested: l.grade, requested_rm_id: l.rm_id,
        sales_requirement: need(a), approved: approvedNames };
      if (!info || !info.rules || !info.ids.length) {
        findings.push(Object.assign(base, { kind: 'MISSING', reason: 'No approved ' + l.rm_type + ' specification is on file for ' + label(a) + ' (' + need(a) + '). Sales does not record it, so it cannot be assumed.',
          approval: 'Manual verification by Planning or an administrator, or add an approved specification rule.' }));
      } else if (info.ids.indexOf(l.rm_id) < 0) {
        findings.push(Object.assign(base, { kind: 'MISMATCH', reason: label(a) + ' (' + need(a) + ') is approved for ' + l.rm_type + ': ' + approvedNames.join(', ') + '. Requested: ' + l.grade + '.',
          approval: 'Planning or administrator override with a reason.' }));
      }
    });
  });
  // orders grouped in one production batch must agree on the material they need
  Object.keys(approvedBy).forEach(function (t) {
    var list = approvedBy[t].filter(function (x) { return x.ids.length; });
    for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
      if (!list[i].mine && !list[j].mine) continue;
      var common = list[i].ids.filter(function (id) { return list[j].ids.indexOf(id) >= 0; });
      if (!common.length) {
        findings.push({ kind: 'CONFLICT', order_id: list[i].alloc.order_id + ' + ' + list[j].alloc.order_id, customer: list[i].alloc.customer_name + ' / ' + list[j].alloc.customer_name,
          model: list[i].alloc.model_name + ' / ' + list[j].alloc.model_name, rm_type: t, requested: '', approved: [], sales_requirement: need(list[i].alloc) + ' vs ' + need(list[j].alloc),
          reason: label(list[i].alloc) + ' (' + need(list[i].alloc) + ') and ' + label(list[j].alloc) + ' (' + need(list[j].alloc) + ') need different approved ' + t + ' grades, so they cannot be produced in the same batch.',
          approval: 'Split the batch, or Planning / administrator override with a reason.' });
      }
    }
  });
  var has = function (k) { return findings.some(function (f) { return f.kind === k; }); };
  var status = has('MISMATCH') ? 'Mismatch' : has('CONFLICT') ? 'Conflict' : has('MISSING') ? 'Missing' : 'Verified';
  var sig = VGS.sha256(findings.map(function (f) { return [f.kind, f.order_id, f.model, f.rm_type, f.requested_rm_id || ''].join('~'); }).sort().join('|')).slice(0, 24);
  return { findings: findings, status: status, sig: sig };
};

/* ---------- sheet schema ---------- */
VGS.RM.SCHEMA = {
  RM_Master: ['rm_id', 'rm_type', 'grade', 'grade_key', 'status', 'version', 'created_at', 'created_by', 'updated_at', 'updated_by', 'category', 'variant', 'base_unit', 'department', 'store_location', 'packaging', 'pack_size', 'min_stock', 'remarks',
    'material_code', 'material_name', 'category_id', 'specification', 'gsm', 'brand', 'identity_key', 'request_id', 'deleted_at', 'deleted_by', 'delete_reason', 'delete_batch'],
  RM_Categories: ['category_id', 'category_name', 'name_key', 'short_code', 'code_key', 'core_type', 'status', 'version', 'request_id', 'created_by', 'created_at', 'updated_by', 'updated_at'],
  RM_Code_Sequences: ['seq_key', 'seq_type', 'category_id', 'last_number', 'updated_at', 'updated_by'],
  Supplier_Master: ['supplier_id', 'supplier_name', 'name_key', 'contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms', 'status', 'version',
    'created_at', 'created_by', 'updated_at', 'updated_by', 'supplier_code', 'remarks', 'request_id', 'deleted_at', 'deleted_by', 'delete_reason', 'delete_batch'],
  RM_Supplier_Mapping: ['map_id', 'rm_id', 'supplier_id', 'pair_key', 'specification', 'status', 'version', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  RM_Specification_Rules: ['rule_id', 'rm_type', 'attribute', 'attr_value', 'approved_rm_ids', 'note', 'status', 'version', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  RM_Inwards: ['inward_id', 'seq', 'year', 'source', 'inward_date', 'supplier_id', 'supplier_name', 'po_number', 'invoice_number', 'invoice_date', 'vehicle_number',
    'storage_location', 'received_by', 'department', 'shift_ref', 'issue_id', 'return_reason', 'batch_run_id', 'remarks', 'line_count', 'total_packages', 'material_summary',
    'qty_summary', 'qc_summary', 'status', 'cancel_reason', 'version', 'request_id', 'created_at', 'created_by', 'created_by_id', 'updated_at', 'updated_by'],
  RM_Inward_Lines: ['line_id', 'inward_id', 'line_seq', 'rm_id', 'rm_type', 'grade', 'batch_no', 'lot_key', 'package_type', 'packages', 'qty_per_package', 'loose_qty', 'unit',
    'total_qty', 'qc_status', 'issue_line_id'],
  RM_Issues: ['issue_id', 'seq', 'year', 'issue_date', 'department', 'production_line', 'batch_id', 'shift_ref', 'purpose', 'issued_by', 'received_by', 'remarks', 'alloc_mode',
    'general_reason', 'issue_status', 'alloc_status', 'verification', 'findings_sig', 'line_count', 'total_packages', 'material_summary', 'qty_summary', 'linked_orders',
    'planned_cbm', 'cancel_reason', 'version', 'request_id', 'created_at', 'created_by', 'created_by_id', 'updated_at', 'updated_by'],
  RM_Issue_Lines: ['line_id', 'issue_id', 'line_seq', 'rm_id', 'rm_type', 'grade', 'batch_no', 'lot_key', 'package_type', 'packages', 'qty_per_package', 'loose_qty', 'unit', 'total_qty'],
  RM_Issue_Order_Allocations: ['alloc_id', 'issue_id', 'batch_id', 'order_id', 'model_line_id', 'customer_id', 'customer_name', 'model_name', 'resin_type', 'color', 'planned_cbm',
    'ordered_cbm', 'status', 'added_at', 'added_by', 'removed_at', 'removed_by', 'remove_reason'],
  RM_Issue_Approvals: ['approval_id', 'issue_id', 'findings_sig', 'findings_text', 'approver_id', 'approver_name', 'approver_role', 'reason', 'timestamp', 'status'],
  RM_Stock_Ledger: ['ledger_id', 'seq', 'timestamp', 'movement_key', 'movement_type', 'doc_type', 'doc_id', 'line_id', 'rm_id', 'lot_key', 'batch_no', 'package_type', 'unit',
    'from_loc', 'to_loc', 'packages', 'qty', 'user_id', 'user_name', 'note', 'stock_status', 'reversal_ref', 'posted_by_email', 'effective_date'],
  RM_Physical_Verification_Header: ['verification_id', 'verification_date', 'cutoff_ts', 'department_id', 'location_id', 'status', 'verified_by_email', 'created_at', 'submitted_at', 'recount_of', 'recount_case', 'remarks', 'item_count', 'version', 'request_id', 'updated_at'],
  RM_Physical_Verification_Items: ['item_id', 'verification_id', 'material_id', 'variant_id', 'material_code', 'physical_qty', 'unit', 'count_status'],
  RM_Reconciliation_Cases: ['case_id', 'verification_item_id', 'verification_id', 'material_id', 'variant_id', 'material_code', 'department_id', 'location_id', 'unit', 'cutoff_date', 'expected_qty', 'physical_qty', 'original_variance', 'remaining_variance',
    'investigation_status', 'resolution_status', 'resolution_label', 'parent_case', 'superseded_by', 'last_reason', 'investigation_note', 'created_at', 'created_by_email', 'closed_at', 'version', 'request_id', 'updated_at', 'ledger_mark'],
  RM_Reconciliation_Actions: ['action_id', 'case_id', 'rectification_method', 'reason', 'remarks', 'original_txn_ref', 'correcting_txn_ref', 'proposed_qty', 'posted_qty', 'action_status', 'performed_by_email', 'timestamp', 'request_id', 'material_code', 'department_id',
    'original_qty', 'corrected_qty', 'expected_before', 'expected_after', 'remaining_after', 'ledger_refs', 'moves_json', 'final_status', 'effective_date'],
  RM_Inward_Header: ['inward_internal_id', 'inward_number', 'seq', 'year', 'inward_date', 'inward_type', 'party_id', 'party_name', 'return_reason', 'other_reason_text', 'reference_number', 'status',
    'created_by_email', 'created_by', 'created_at', 'reversed_by', 'reversed_at', 'reversal_reason', 'line_count', 'total_items', 'material_summary', 'qty_summary', 'version', 'request_id'],
  RM_Issue_Header: ['issue_internal_id', 'issue_number', 'seq', 'year', 'issue_date', 'department_id', 'issue_purpose', 'other_purpose_text', 'reference_number', 'status', 'created_by_email', 'created_by', 'created_at',
    'reversed_by', 'reversed_at', 'reversal_reason', 'line_count', 'total_items', 'material_summary', 'qty_summary', 'version', 'request_id'],
  RM_Issue_Items: ['issue_item_id', 'issue_internal_id', 'issue_number', 'line_seq', 'material_id', 'variant_id', 'material_code', 'material_name', 'specification', 'quantity', 'unit', 'ledger_ref', 'alloc_json'],
  RM_Inward_Items: ['item_id', 'inward_internal_id', 'inward_number', 'line_seq', 'material_id', 'variant_id', 'material_code', 'material_name', 'specification', 'quantity', 'unit', 'stock_status', 'ledger_txn_id', 'alloc_json', 'unlinked_override']
};
VGS.RM.NUMERIC = { ledger_mark: 1, physical_qty: 1, expected_qty: 1, original_variance: 1, remaining_variance: 1, proposed_qty: 1, posted_qty: 1, original_qty: 1, corrected_qty: 1, expected_before: 1, expected_after: 1, remaining_after: 1, item_count: 1, packages: 1, qty_per_package: 1, loose_qty: 1, qty: 1, line_count: 1, total_packages: 1, min_stock: 1, last_number: 1, planned_cbm: 1, ordered_cbm: 1, line_seq: 1 };

/* ---------- installer: adds the module's tables, permissions, roles and module switch to the shared Core tables ---------- */
(function () {
  function install() {
    if (VGS._rmInstalled) return;
    VGS._rmInstalled = true;
    var R = VGS.RM, k;
    for (k in R.SCHEMA) VGS.SCHEMA[k] = R.SCHEMA[k];
    for (k in R.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    VGS.ADDITIVE_TABS = VGS.ADDITIVE_TABS || {}; VGS.ADDITIVE_TABS.RM_Master = 1; VGS.ADDITIVE_TABS.Supplier_Master = 1; VGS.ADDITIVE_TABS.RM_Stock_Ledger = 1;   // optional columns are appended to existing RM_Master / Supplier_Master tabs; nothing is rewritten
    ['Stores', 'Planning'].forEach(function (r) { if (VGS.CONST.ROLES.indexOf(r) < 0) VGS.CONST.ROLES.push(r); });
    if (VGS.CONST.ENABLED_MODULES.indexOf('rm') < 0) VGS.CONST.ENABLED_MODULES.push('rm');
    VGS.ACTION_MODULE.rm = 'rm';
    var A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer', RO = [A, ST, P, V];
    var acc = {
      'rm.meta': RO, 'rm.master.list': RO, 'rm.master.save': [A, ST], 'rm.rules.save': [A, P], 'rm.departments.save': [A],
      'rm.inwards.list': RO, 'rm.inwards.get': RO, 'rm.inwards.create': [A, ST], 'rm.inwards.update': [A, ST], 'rm.inwards.qc': [A, ST], 'rm.inwards.cancel': [A],
      'rm.issues.list': RO, 'rm.issues.get': RO, 'rm.issues.check': [A, ST, P], 'rm.issues.create': [A, ST], 'rm.issues.allocate': [A, ST, P], 'rm.issues.approve': [A, P],
      'rm.issues.cancel': [A], 'rm.issues.returnable': [A, ST], 'rm.sales.orders': [A, ST, P], 'rm.stock.lots': RO, 'rm.audit': RO, 'rm.repair': [A],
      'rm.mst.list': RO, 'rm.mst.codePreview': [A, ST], 'rm.mst.suggestCode': [A], 'rm.cat.save': [A], 'rm.mat.save': [A, ST], 'rm.mat.status': [A], 'rm.mat.delete': [A], 'rm.mat.restore': [], 'rm.sup.save': [A, ST], 'rm.sup.status': [A], 'rm.sup.delete': [A], 'rm.sup.restore': [],
      'rm.mst.deleted': [], 'rm.in.meta': RO, 'rm.in.list': RO, 'rm.in.get': RO, 'rm.in.create': [A, ST], 'rm.in.reverse': [A], 'rm.in.export': RO, 'rm.in.correct': [A], 'rm.is.meta': RO, 'rm.is.list': RO, 'rm.is.get': RO, 'rm.is.create': [A, ST], 'rm.is.reverse': [A], 'rm.is.export': RO, 'rm.is.correct': [A], 'rm.mst.import.check': [A, ST], 'rm.mst.import.commit': [A, ST], 'rm.mst.export': RO
    };
    for (k in acc) VGS.ACCESS[k] = acc[k];
    // every signed-in role may sign out, change its own password and load its profile
    ['auth.logout', 'auth.changePassword', 'meta.get'].forEach(function (a) { [ST, P].forEach(function (r) { if (VGS.ACCESS[a].indexOf(r) < 0) VGS.ACCESS[a] = VGS.ACCESS[a].concat([r]); }); });
    VGS.ROLE_DESCRIPTIONS.Stores = 'Raw Material: maintains the RM & supplier master, records inwards and returns, issues material to departments. Cannot approve specification mismatches.';
    VGS.ROLE_DESCRIPTIONS.Planning = 'Raw Material: links sales orders to material issues, resolves specification mismatches (override with reason), maintains specification rules. Cannot record stock movements.';
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();
