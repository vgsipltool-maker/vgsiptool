/**
 * VGSIPL Raw Material — RMService.gs
 * Handlers for: RM & Supplier Master, specification rules, departments, stock lots, Material Inwards, audit view, integrity repair.
 * Material Issue is in RMIssues.gs and shares the helpers defined here (VGS.RMX).
 *
 * READ-ONLY toward Sales: this module only ever READS Sales_Orders, Sales_Order_Models and customers (see VGS.RMX.salesOrders). It never writes
 * any Sales table, and it takes no Sales function as a dependency.
 *
 * Stock rules (see RMCore.gs): every stock change is an append-only row in RM_Stock_Ledger; balances are always computed from it, never stored.
 * Commit order for a document: detail lines, then the header, then the ledger. A replay with the same request_id (a retry after a timeout)
 * finds the header and completes any missing ledger rows; ledger rows are keyed (movement_key), so a movement can never be posted twice.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};

(function () {
  var X = VGS.RMX, U = function () { return VGS.util; };
  var MOD = 'Raw Material';

  X.T = function (ctx, n) { return ctx.repo.t(n); };
  X.err = function (errs, path, msg) { errs.push({ path: path, message: msg }); };
  X.audit = function (action, type, id, field, from, to, reason) { return { module: MOD, action: action, ref_type: type, ref_id: id, field: field, from: from, to: to, reason: reason }; };
  X.today = function (ctx) { return ctx.now().slice(0, 10); };
  X.departments = function (ctx) {
    var row = X.T(ctx, 'System_Settings').all().filter(function (r) { return r.setting_key === 'rm_departments'; })[0];
    var l = row && row.setting_value ? String(row.setting_value).split('|').map(function (x) { return x.trim(); }).filter(Boolean) : [];
    return l.length ? l : VGS.RM.DEPARTMENTS.slice();
  };
  X.mats = function (ctx) { var m = {}; X.T(ctx, 'RM_Master').all().forEach(function (r) { m[r.rm_id] = r; }); return m; };
  X.sups = function (ctx) { var m = {}; X.T(ctx, 'Supplier_Master').all().forEach(function (r) { m[r.supplier_id] = r; }); return m; };
  X.ledger = function (ctx) { return X.T(ctx, 'RM_Stock_Ledger').all(); };
  X.fixSum = function (list) { return VGS.calc.fix(list.reduce(function (s, x) { return s + x; }, 0)); };
  /** Next id such as MIN-2026-0001 (year-based) or RM-0001; also returns the bare sequence number. */
  X.idn = function (ctx, key, prefix, withYear) {
    var yr = ctx.now().slice(0, 4), n = ctx.repo.counters.next(withYear ? key + ':' + yr : key, 0);
    return { id: withYear ? prefix + '-' + yr + '-' + U().pad4(n) : prefix + '-' + U().pad4(n), seq: n, year: Number(yr) };
  };
  X.id = function (ctx, key, prefix, withYear) { return X.idn(ctx, key, prefix, withYear).id; };
  X.optimistic = function (cur, expected, what) {
    if (expected !== undefined && expected !== null && Number(expected) !== cur.version) throw VGS.Err('CONFLICT', 'This ' + what + ' was changed by someone else while you were editing. Reload and try again.');
  };
  X.reason = function (v, errs) { var r = U().str(v, 500); if (r.length < 3) { errs.push({ path: 'reason', message: 'Enter a reason of at least 3 characters.' }); } return r; };
  X.nameKey = function (s) { return U().key(s); };

  /** Quantity summary such as "200 KG; 30 Litre" (different units are never added together). */
  X.qtySummary = function (lines) {
    var by = {}, order = [];
    lines.forEach(function (l) { if (by[l.unit] === undefined) { by[l.unit] = 0; order.push(l.unit); } by[l.unit] = VGS.calc.fix(by[l.unit] + l.total_qty); });
    return order.map(function (u) { return by[u] + ' ' + u; }).join('; ');
  };
  X.matSummary = function (lines) {
    var names = []; lines.forEach(function (l) { if (names.indexOf(l.grade) < 0) names.push(l.grade); });
    var s = names.join(', '); return s.length > 180 ? s.slice(0, 177) + '…' : s;
  };

  /**
   * Appends ledger rows. moves: [{movement_key, movement_type, doc_type, doc_id, line_id, rm_id, lot_key, batch_no, package_type, unit, from_loc, to_loc, packages, qty, note}].
   * Rows whose movement_key already exists are skipped (so a retry never double-posts). Refuses any move that would take a company location below zero.
   */
  X.statusOf = function (loc) { return loc === 'Stores' ? 'Usable' : loc === 'Quarantine' ? 'Quarantine' : VGS.RM.isFloor(loc) ? 'On Floor' : loc === 'Rejected' ? 'Rejected' : ''; };
  X.post = function (ctx, user, moves) {
    var tbl = X.T(ctx, 'RM_Stock_Ledger'), all = tbl.all(), have = {}, bal = VGS.RM.balances(all), last = all.length ? all[all.length - 1] : null, seq = last ? last.seq : 0, rows = [];
    all.forEach(function (r) { have[r.movement_key] = 1; });
    moves.forEach(function (m) {
      if (have[m.movement_key]) return;
      if (VGS.RM.isCompanyLoc(m.from_loc)) {
        var b = VGS.RM.at(bal, m.lot_key, m.from_loc);
        if (b.qty + 1e-9 < m.qty || b.packages + 1e-9 < m.packages) throw VGS.Err('VALIDATION', 'Not enough stock in ' + m.from_loc + ' for ' + m.rm_id + ' lot "' + m.batch_no + '": it has ' + b.packages + ' package(s) / ' + b.qty + ' ' + m.unit + ', the movement needs ' + m.packages + ' / ' + m.qty + '.');
      }
      seq++;
      var row = { ledger_id: 'LED-' + (seq < 1000000 ? ('000000' + seq).slice(-6) : String(seq)), seq: seq, timestamp: ctx.now(), movement_key: m.movement_key, movement_type: m.movement_type,
        doc_type: m.doc_type, doc_id: m.doc_id, line_id: m.line_id || '', rm_id: m.rm_id, lot_key: m.lot_key, batch_no: m.batch_no, package_type: m.package_type, unit: m.unit,
        from_loc: m.from_loc, to_loc: m.to_loc, packages: m.packages, qty: m.qty, user_id: user ? user.user_id : 'system', user_name: user ? user.name : 'System', note: U().str(m.note, 300),
        stock_status: m.stock_status || X.statusOf(m.to_loc), reversal_ref: m.reversal_ref || '', posted_by_email: user && user.email ? user.email : '', effective_date: m.effective_date || X.today(ctx) };
      rows.push(row); have[row.movement_key] = 1;
      // keep the running balance honest for the next move in this batch
      var tmp = VGS.RM.balances([row]); Object.keys(tmp).forEach(function (k) { var a = bal[k] || (bal[k] = { packages: 0, qty: 0 }); a.packages = VGS.calc.fix(a.packages + tmp[k].packages); a.qty = VGS.calc.fix(a.qty + tmp[k].qty); });
    });
    if (rows.length) tbl.insert(rows);
    return rows.length;
  };
  /** Reverses every not-yet-reversed ledger row of a document (cancellation). Refuses when the material is no longer where it was put. */
  X.reverseDoc = function (ctx, user, docId, docType, note) {
    var all = X.ledger(ctx), reversed = {}, mine;
    all.forEach(function (r) { if (r.movement_type === 'REVERSAL') reversed[r.movement_key.replace(/^REV:/, '')] = 1; });
    mine = all.filter(function (r) { return r.doc_id === docId && r.movement_type !== 'REVERSAL' && !reversed[r.movement_key]; });
    if (!mine.length) return 0;
    var moves = mine.slice().reverse().map(function (r) {
      return { movement_key: 'REV:' + r.movement_key, movement_type: 'REVERSAL', doc_type: docType, doc_id: docId, line_id: r.line_id, rm_id: r.rm_id, lot_key: r.lot_key, batch_no: r.batch_no,
        package_type: r.package_type, unit: r.unit, from_loc: r.to_loc, to_loc: r.from_loc, packages: r.packages, qty: r.qty, note: note, reversal_ref: r.ledger_id };
    });
    return X.post(ctx, user, moves);
  };

  /* ---------- read-only integration with Sales ---------- */
  /** Orders that material may be planned against, with their model lines. Reads Sales tables only; trusts only rows of the committed items_version. */
  X.salesOrders = function (ctx, excludeIssue) {
    var R = VGS.RM, heads = X.T(ctx, 'Sales_Orders').all().filter(function (o) { return R.ORDER_STATUSES.indexOf(o.status) >= 0; });
    var models = X.T(ctx, 'Sales_Order_Models').all(), planned = X.plannedByLine(ctx, excludeIssue), out = [];
    heads.forEach(function (o) {
      var ms = models.filter(function (m) { return m.order_id === o.order_id && m.items_version === o.items_version; }).sort(function (a, b) { return a.model_seq - b.model_seq; });
      out.push({ order_id: o.order_id, customer_id: o.customer_id, customer_name: o.customer_name, status: o.status, priority: o.priority, committed_dispatch_date: o.committed_dispatch_date,
        total_cbm: o.total_cbm, models: ms.map(function (m) { var pl = planned[m.model_line_id] || 0;
          return { model_line_id: m.model_line_id, model_name: m.model_name, resin_type: m.resin_type, color: m.color, total_cbm: m.total_cbm, planned_cbm: pl, balance_cbm: VGS.calc.fix(m.total_cbm - pl) }; }) });
    });
    return out.sort(function (a, b) { return a.order_id < b.order_id ? 1 : -1; });
  };
  /** CBM already planned per Sales model line across all active allocations of non-cancelled issues. */
  X.plannedByLine = function (ctx, excludeIssue) {
    var issues = {}; X.T(ctx, 'RM_Issues').all().forEach(function (i) { issues[i.issue_id] = i; });
    var by = {};
    X.T(ctx, 'RM_Issue_Order_Allocations').all().forEach(function (a) {
      if (a.status !== 'Active' || a.issue_id === excludeIssue || !issues[a.issue_id] || issues[a.issue_id].issue_status === 'Cancelled') return;
      by[a.model_line_id] = VGS.calc.fix((by[a.model_line_id] || 0) + a.planned_cbm);
    });
    return by;
  };

  /** Writes the stock for a posted inward (idempotent). */
  X.postInward = function (ctx, user, inw) {
    var R = VGS.RM, lines = X.T(ctx, 'RM_Inward_Lines').all().filter(function (l) { return l.inward_id === inw.inward_id; });
    var moves = lines.map(function (l) {
      return { effective_date: inw.inward_date, movement_key: l.line_id + ':IN', movement_type: inw.source === 'Supplier' ? 'SUPPLIER_RECEIPT' : 'PRODUCTION_RETURN', doc_type: 'Inward', doc_id: inw.inward_id, line_id: l.line_id, rm_id: l.rm_id,
        lot_key: l.lot_key, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit,
        from_loc: inw.source === 'Supplier' ? R.LOCS.SUPPLIER : R.locFloor(inw.department), to_loc: R.qcLoc(l.qc_status), packages: l.packages, qty: l.total_qty,
        note: inw.source === 'Supplier' ? (inw.invoice_number ? 'Invoice ' + inw.invoice_number : 'Supplier receipt') : (inw.issue_id ? 'Return against ' + inw.issue_id : 'Return from ' + inw.department) };
    });
    return X.post(ctx, user, moves);
  };

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    var R = VGS.RM, V = VGS.validate;
    VGS.ACCESS['rm.opening.import'] = ['Admin'];

    reg('rm.meta', false, function (ctx) {
      return { types: R.TYPES, packages: R.PACKAGES, units: R.UNITS, qc: R.QC, departments: X.departments(ctx), shifts: R.SHIFTS, attributes: R.ATTRIBUTES, order_statuses: R.ORDER_STATUSES };
    });

    reg('rm.opening.import', false, function (ctx, user, p) {
      if (!user.is_super) throw VGS.Err('FORBIDDEN', 'Only the Super Admin can import opening stock.');
      var date = U().str(p.opening_date, 10), rows = Array.isArray(p.rows) ? p.rows : [], errs = [], mats = X.mats(ctx), byCode = {}, moves = [];
      Object.keys(mats).forEach(function (k) { if (mats[k].material_code) byCode[String(mats[k].material_code).toLowerCase()] = k; });
      if (!U().isDate(date)) errs.push({ path: 'opening_date', message: 'Enter a valid opening date.' });
      if (!rows.length) errs.push({ path: 'rows', message: 'Add at least one stock row.' });
      rows.forEach(function (r, i) {
        var path = 'rows[' + i + ']', rawId = U().str(r.material_code || r.rm_id, 40), id = byCode[rawId.toLowerCase()] || rawId, m = mats[id];
        if (!m && r.material_name) { var wanted = [r.material_name, r.specification, r.gsm, r.brand].map(function (x) { return U().key(x); }).join('|'); Object.keys(mats).some(function (k) { var z = mats[k], key = [z.material_name || z.grade, z.specification, z.gsm, z.brand].map(function (x) { return U().key(x); }).join('|'); if (key === wanted) { id = k; m = z; return true; } return false; }); }
        var unit = U().str(r.unit, 20), batch = U().str(r.batch_no, 60) || R.NO_BATCH, pkg = U().str(r.package_type, 20) || R.NO_PACK, qty = Number(r.quantity), packages = Number(r.packages || 0), qpp = Number(r.qty_per_package || 0), loose = Number(r.loose_qty || 0);
        if (!m) errs.push({ path: path + '.material_code', message: 'Material does not exist: ' + id });
        if (!(qty > 0)) qty = VGS.RM.lineTotal(packages, qpp, loose);
        if (!(qty > 0) || !isFinite(qty)) errs.push({ path: path + '.quantity', message: 'Enter a positive quantity.' });
        if (R.UNITS.indexOf(unit) < 0) errs.push({ path: path + '.unit', message: 'Choose a valid unit.' });
        var ed = U().str(r.effective_date, 30), dm = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(ed), months = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' }; if (dm && months[dm[2]]) ed = dm[3] + '-' + months[dm[2]] + '-' + dm[1];
        if (m && !(errs.some(function (e) { return e.path.indexOf(path) === 0; }))) moves.push({ movement_key: 'OPENING:' + U().str(p.request_id || date, 80) + ':' + i, movement_type: 'OPENING_STOCK', doc_type: 'Opening Stock', doc_id: U().str(p.request_id || date, 80), line_id: String(i + 1), rm_id: id, lot_key: VGS.RM.lotKey(id, batch, unit, pkg), batch_no: batch, package_type: pkg, unit: unit, from_loc: R.LOCS.SUPPLIER, to_loc: U().str(r.location, 40) || R.LOCS.STORES, packages: packages, qty: qty, note: U().str(r.remarks || 'Raw Material opening stock', 300), effective_date: U().isDate(ed) ? ed : date });
      });
      _checkErrs(errs);
      return ctx.lock.run(function () { var posted = X.post(ctx, user, moves); VGS.audit(ctx, user, [X.audit('OPENING_STOCK_IMPORT', 'Stock', p.request_id || date, 'rows', '', String(posted), 'Raw Material opening stock')]); return { posted: posted }; });
    });

    /* ================= RM & SUPPLIER MASTER ================= */
    reg('rm.master.list', false, function (ctx) {
      var mats = X.T(ctx, 'RM_Master').all(), sups = X.T(ctx, 'Supplier_Master').all(), maps = X.T(ctx, 'RM_Supplier_Mapping').all(), rules = X.T(ctx, 'RM_Specification_Rules').all();
      var mm = {}, ss = {}; mats.forEach(function (m) { mm[m.rm_id] = m; }); sups.forEach(function (s) { ss[s.supplier_id] = s; });
      var directory = maps.map(function (p) {
        var m = mm[p.rm_id] || {}, s = ss[p.supplier_id] || {};
        return { map_id: p.map_id, rm_id: p.rm_id, rm_type: m.rm_type, grade: m.grade, variant: m.variant || '', supplier_id: p.supplier_id, supplier_name: s.supplier_name, city: s.city, specification: p.specification, map_status: p.status,
          material_status: m.status, supplier_status: s.status, status: (p.status === 'Active' && m.status === 'Active' && s.status === 'Active') ? 'Active' : 'Inactive', map_version: p.version,
          updated_at: p.updated_at, updated_by: p.updated_by };
      }).sort(function (a, b) { return a.rm_id < b.rm_id ? -1 : a.rm_id > b.rm_id ? 1 : a.supplier_name < b.supplier_name ? -1 : 1; });
      mats.forEach(function (m) {   // materials registered before their supplier is known still belong in the directory
        if (maps.some(function (p) { return p.rm_id === m.rm_id; })) return;
        directory.push({ map_id: 'NOSUP-' + m.rm_id, rm_id: m.rm_id, rm_type: m.rm_type, grade: m.grade, variant: m.variant || '', supplier_id: '', supplier_name: '', city: '', specification: '', map_status: '', material_status: m.status, supplier_status: '', status: m.status === 'Active' ? 'Active' : 'Inactive', map_version: 0, updated_at: m.updated_at, updated_by: m.updated_by, no_supplier: true });
      });
      var types = {}; mats.forEach(function (m) { if (m.status === 'Active') types[m.rm_type] = 1; });
      return { materials: mats.map(function (m) { m.suppliers = maps.filter(function (p) { return p.rm_id === m.rm_id && p.status === 'Active'; }).length; return m; }),
        suppliers: sups.map(function (s) { s.materials = maps.filter(function (p) { return p.supplier_id === s.supplier_id && p.status === 'Active'; }).length; return s; }),
        directory: directory, rules: rules,
        stats: { total_materials: mats.length, total_suppliers: sups.length, active_materials: mats.filter(function (m) { return m.status === 'Active'; }).length, material_types: Object.keys(types).length } };
    });

    var EXTRA = ['category', 'variant', 'base_unit', 'department', 'store_location', 'packaging', 'pack_size', 'min_stock', 'remarks'];
    /** Reads and validates the optional material details. Everything here may be left empty. */
    function readExtras(src, errs, only) {
      var S = U().str, o = {};
      EXTRA.forEach(function (k) { if (only && src[k] === undefined) return; o[k] = S(src[k], k === 'remarks' ? 1000 : 80); });
      if (o.base_unit !== undefined && o.base_unit && R.UNITS.indexOf(o.base_unit) < 0) X.err(errs, 'base_unit', 'Select a unit from the list.');
      if (o.min_stock !== undefined) { var raw = src.min_stock; if (o.min_stock === '') o.min_stock = ''; else { var n = VGS.RM.num(raw); if (!(n >= 0 && n <= R.MAX_QTY)) X.err(errs, 'min_stock', 'Enter the minimum stock as a number (0 or more).'); else o.min_stock = n; } }
      return o;
    }
    reg('rm.master.save', false, function (ctx, user, p) {
      var kind = p.kind, U2 = U(), errs = [], e = function (path, msg) { X.err(errs, path, msg); };
      if (kind === 'register') {
        var type = U2.str(p.rm_type, 40), grade = U2.str(p.grade, 120), spec = U2.str(p.specification, 2000), sid = U2.str(p.supplier_id, 30), ns = p.supplier || null, sup = null;
        if (R.TYPES.indexOf(type) < 0) e('rm_type', 'Select the raw material type.');
        if (grade.length < 2) e('grade', 'Enter the raw material grade / name.');
        var noSup = !sid && !ns, extras = readExtras(p, errs, false), variant = extras.variant;
        if (!noSup && spec.length < 3) e('specification', 'Enter the material specification for this supplier (grade, viscosity, pack size, standard …).');
        if (!sid && ns) {
          var nm = U2.str(ns.supplier_name, 200), cp = U2.str(ns.contact_person, 120), ph = U2.str(ns.phone, 40), em = U2.str(ns.email, 200), gs = U2.str(ns.gstin, 20).toUpperCase(), ad = U2.str(ns.address, 500), ci = U2.str(ns.city, 100), pt = U2.str(ns.payment_terms, 120);
          if (nm.length < 2) e('supplier_name', 'Enter the supplier name.');
          if (cp.length < 2) e('contact_person', 'Enter the contact person.');
          if (!ph) e('phone', 'Enter the phone number.'); else if (!V.phone(ph)) e('phone', 'Enter a valid 10-digit mobile number or a landline with STD code.');
          if (!em) e('email', 'Enter the email address.'); else if (!V.email(em)) e('email', 'Enter a valid email address.');
          if (!gs) e('gstin', 'Enter the GSTIN.'); else if (!V.gstin(gs)) e('gstin', 'This is not a valid GSTIN (15 characters, valid state code and check letter).');
          if (ad.length < 5) e('address', 'Enter the complete address.');
          if (ci.length < 2) e('city', 'Enter the city.');
          if (pt.length < 2) e('payment_terms', 'Enter the payment terms.');
          sup = { supplier_name: nm, contact_person: cp, phone: ph ? V.phone(ph) : '', email: em, gstin: gs, address: ad, city: ci, payment_terms: pt };
        }
        _checkErrs(errs);
        return ctx.lock.run(function () {
          var now = ctx.now(), mats = X.T(ctx, 'RM_Master').all(), sups = X.T(ctx, 'Supplier_Master').all(), maps = X.T(ctx, 'RM_Supplier_Mapping').all(), ent = [];
          var gk = X.nameKey(grade + (variant ? ' | ' + variant : '')), mat = mats.filter(function (m) { return m.rm_type === type && m.grade_key === gk; })[0], supplier;
          if (noSup) { if (mat) _fieldErr('grade', 'This material is already registered' + (mat.status === 'Active' ? '. Open it in the directory to add a supplier.' : ' but inactive. Reactivate it from the directory.')); }
          else if (sid) { supplier = sups.filter(function (s) { return s.supplier_id === sid; })[0]; if (!supplier) _fieldErr('supplier_id', 'This supplier does not exist.'); if (supplier.status !== 'Active') _fieldErr('supplier_id', 'This supplier is inactive. Reactivate it first.'); }
          else {
            var nk = X.nameKey(sup.supplier_name);
            if (sups.some(function (s) { return s.name_key === nk; })) _fieldErr('supplier_name', 'A supplier with this name already exists. Select it from the supplier list instead of adding it again.');
            if (sups.some(function (s) { return s.gstin && s.gstin === sup.gstin; })) _fieldErr('gstin', 'A supplier with this GSTIN already exists. Select it from the supplier list.');
          }
          if (mat && mat.status !== 'Active') _fieldErr('grade', 'This material is registered but inactive. Reactivate it from the directory.');
          if (mat && supplier && maps.some(function (m) { return m.rm_id === mat.rm_id && m.supplier_id === supplier.supplier_id; })) _fieldErr('supplier_id', 'This material is already registered for this supplier.');
          if (!mat) {
            mat = Object.assign({ rm_id: X.id(ctx, 'RM', 'RM', false), rm_type: type, grade: grade, grade_key: gk, status: 'Active', version: 1, created_at: now, created_by: user.name, updated_at: now, updated_by: user.name }, extras);
            X.T(ctx, 'RM_Master').insert([mat]); ent.push(X.audit('MATERIAL_CREATE', 'RM', mat.rm_id, 'material', '', type + ' · ' + grade));
          }
          if (noSup) { VGS.audit(ctx, user, ent); return { rm_id: mat.rm_id, supplier_id: '', map_id: '' }; }
          if (!supplier) {
            supplier = Object.assign({ supplier_id: X.id(ctx, 'SUP', 'SUP', false), name_key: X.nameKey(sup.supplier_name), status: 'Active', version: 1, created_at: now, created_by: user.name, updated_at: now, updated_by: user.name }, sup);
            X.T(ctx, 'Supplier_Master').insert([supplier]); ent.push(X.audit('SUPPLIER_CREATE', 'Supplier', supplier.supplier_id, 'supplier', '', supplier.supplier_name + ' · ' + supplier.city + ' · ' + supplier.gstin));
          }
          var map = { map_id: X.id(ctx, 'MAP', 'MAP', false), rm_id: mat.rm_id, supplier_id: supplier.supplier_id, pair_key: mat.rm_id + '|' + supplier.supplier_id, specification: spec, status: 'Active', version: 1,
            created_at: now, created_by: user.name, updated_at: now, updated_by: user.name };
          X.T(ctx, 'RM_Supplier_Mapping').insert([map]);
          ent.push(X.audit('MAPPING_CREATE', 'Mapping', map.map_id, 'material-supplier', '', mat.rm_id + ' (' + mat.grade + ') ← ' + supplier.supplier_id + ' (' + supplier.supplier_name + ')'));
          VGS.audit(ctx, user, ent);
          return { rm_id: mat.rm_id, supplier_id: supplier.supplier_id, map_id: map.map_id };
        });
      }
      var reasonText = X.reason(p.reason, errs);
      if (kind === 'mapping') {
        var spec2 = U2.str(p.specification, 2000), st2 = p.status === 'Inactive' ? 'Inactive' : 'Active';
        if (spec2.length < 3) e('specification', 'Enter the material specification.');
        _checkErrs(errs);
        return ctx.lock.run(function () {
          var cur = X.T(ctx, 'RM_Supplier_Mapping').all().filter(function (m) { return m.map_id === p.map_id; })[0];
          if (!cur) throw VGS.Err('NOT_FOUND', 'Material–supplier record not found.');
          X.optimistic(cur, p.expected_version, 'record');
          var next = Object.assign({}, cur, { specification: spec2, status: st2, version: cur.version + 1, updated_at: ctx.now(), updated_by: user.name }), ent = [];
          if (cur.specification !== spec2) ent.push(X.audit('MAPPING_UPDATE', 'Mapping', cur.map_id, 'specification', cur.specification, spec2, reasonText));
          if (cur.status !== st2) ent.push(X.audit('MAPPING_STATUS', 'Mapping', cur.map_id, 'status', cur.status, st2, reasonText));
          if (!ent.length) return { changed: 0 };
          X.T(ctx, 'RM_Supplier_Mapping').save('map_id', next); VGS.audit(ctx, user, ent); return { changed: ent.length };
        });
      }
      if (kind === 'supplier') {
        var s = p.supplier || {}, nm2 = U2.str(s.supplier_name, 200), cp2 = U2.str(s.contact_person, 120), ph2 = U2.str(s.phone, 40), em2 = U2.str(s.email, 200), gs2 = U2.str(s.gstin, 20).toUpperCase(), ad2 = U2.str(s.address, 500), ci2 = U2.str(s.city, 100), pt2 = U2.str(s.payment_terms, 120);
        if (nm2.length < 2) e('supplier_name', 'Enter the supplier name.');
        if (cp2.length < 2) e('contact_person', 'Enter the contact person.');
        if (!V.phone(ph2)) e('phone', 'Enter a valid phone number.');
        if (!V.email(em2)) e('email', 'Enter a valid email address.');
        if (!V.gstin(gs2)) e('gstin', 'This is not a valid GSTIN.');
        if (ad2.length < 5) e('address', 'Enter the complete address.');
        if (ci2.length < 2) e('city', 'Enter the city.');
        if (pt2.length < 2) e('payment_terms', 'Enter the payment terms.');
        _checkErrs(errs);
        return ctx.lock.run(function () {
          var all = X.T(ctx, 'Supplier_Master').all(), cur = all.filter(function (x) { return x.supplier_id === s.supplier_id; })[0];
          if (!cur) throw VGS.Err('NOT_FOUND', 'Supplier not found.');
          X.optimistic(cur, s.expected_version !== undefined ? s.expected_version : p.expected_version, 'supplier');
          var nk2 = X.nameKey(nm2); if (all.some(function (x) { return x.name_key === nk2 && x.supplier_id !== cur.supplier_id; })) _fieldErr('supplier_name', 'Another supplier already has this name.');
          if (all.some(function (x) { return x.gstin === gs2 && x.supplier_id !== cur.supplier_id; })) _fieldErr('gstin', 'Another supplier already has this GSTIN.');
          var status = s.status === 'Inactive' ? 'Inactive' : 'Active';
          var next = Object.assign({}, cur, { supplier_name: nm2, name_key: nk2, contact_person: cp2, phone: V.phone(ph2), email: em2, gstin: gs2, address: ad2, city: ci2, payment_terms: pt2, status: status, version: cur.version + 1, updated_at: ctx.now(), updated_by: user.name }), ent = [];
          ['supplier_name', 'contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms', 'status'].forEach(function (f) { if (String(cur[f]) !== String(next[f])) ent.push(X.audit('SUPPLIER_UPDATE', 'Supplier', cur.supplier_id, f, cur[f], next[f], reasonText)); });
          if (!ent.length) return { changed: 0 };
          X.T(ctx, 'Supplier_Master').save('supplier_id', next); VGS.audit(ctx, user, ent); return { changed: ent.length };
        });
      }
      if (kind === 'material') {
        var gr = U2.str(p.grade, 120), st3 = p.status === 'Inactive' ? 'Inactive' : 'Active', ex3 = readExtras(p, errs, true);
        if (gr.length < 2) e('grade', 'Enter the grade / name.');
        _checkErrs(errs);
        return ctx.lock.run(function () {
          var all = X.T(ctx, 'RM_Master').all(), cur = all.filter(function (x) { return x.rm_id === p.rm_id; })[0];
          if (!cur) throw VGS.Err('NOT_FOUND', 'Material not found.');
          X.optimistic(cur, p.expected_version, 'material');
          var gk2 = X.nameKey(gr + ((ex3.variant !== undefined ? ex3.variant : cur.variant) ? ' | ' + (ex3.variant !== undefined ? ex3.variant : cur.variant) : '')); if (all.some(function (x) { return x.rm_type === cur.rm_type && x.grade_key === gk2 && x.rm_id !== cur.rm_id; })) _fieldErr('grade', 'This grade already exists for ' + cur.rm_type + '.');
          var next = Object.assign({}, cur, ex3, { grade: gr, grade_key: gk2, status: st3, version: cur.version + 1, updated_at: ctx.now(), updated_by: user.name }), ent = [];
          EXTRA.forEach(function (k) { if (ex3[k] !== undefined && String(cur[k] === undefined ? '' : cur[k]) !== String(ex3[k])) ent.push(X.audit('MATERIAL_UPDATE', 'RM', cur.rm_id, k, cur[k], ex3[k], reasonText)); });
          if (cur.grade !== gr) ent.push(X.audit('MATERIAL_UPDATE', 'RM', cur.rm_id, 'grade', cur.grade, gr, reasonText));
          if (cur.status !== st3) ent.push(X.audit('MATERIAL_STATUS', 'RM', cur.rm_id, 'status', cur.status, st3, reasonText));
          if (!ent.length) return { changed: 0 };
          X.T(ctx, 'RM_Master').save('rm_id', next); VGS.audit(ctx, user, ent); return { changed: ent.length };
        });
      }
      throw VGS.Err('VALIDATION', 'Unknown master-data action.');
    });

    /* ---------- approved material specification rules (the BOM mapping Sales does not hold) ---------- */
    reg('rm.rules.save', false, function (ctx, user, p) {
      var r = p.rule || {}, errs = [], e = function (path, msg) { X.err(errs, path, msg); }, reason = X.reason(p.reason, errs);
      var type = U().str(r.rm_type, 40), attr = U().str(r.attribute, 20), val = U().str(r.attr_value, 60), ids = (Array.isArray(r.approved_rm_ids) ? r.approved_rm_ids : String(r.approved_rm_ids || '').split(',')).map(function (x) { return U().str(x, 20); }).filter(Boolean);
      if (R.TYPES.indexOf(type) < 0) e('rm_type', 'Select the material type.');
      if (R.ATTRIBUTES.indexOf(attr) < 0) e('attribute', 'Select what the rule depends on.');
      if (attr !== 'any' && !val) e('attr_value', 'Enter the ' + (attr === 'color' ? 'colour' : 'resin type') + ' this rule applies to.');
      if (!ids.length) e('approved_rm_ids', 'Select at least one approved material.');
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var mats = X.mats(ctx), all = X.T(ctx, 'RM_Specification_Rules').all(), cur = r.rule_id ? all.filter(function (x) { return x.rule_id === r.rule_id; })[0] : null;
        if (r.rule_id && !cur) throw VGS.Err('NOT_FOUND', 'Rule not found.');
        if (cur) X.optimistic(cur, r.expected_version, 'rule');
        ids.forEach(function (i) { if (!mats[i] || mats[i].rm_type !== type) _fieldErr('approved_rm_ids', i + ' is not a ' + type + ' material.'); });
        var status = r.status === 'Inactive' ? 'Inactive' : 'Active', av = attr === 'any' ? '' : val;
        if (status === 'Active' && all.some(function (x) { return x.status === 'Active' && x.rm_type === type && x.attribute === attr && VGS.util.key(x.attr_value) === VGS.util.key(av) && (!cur || x.rule_id !== cur.rule_id); })) _fieldErr('attr_value', 'An active rule for this material type and value already exists. Edit that one instead.');
        var now = ctx.now(), rec = Object.assign({ created_at: now, created_by: user.name }, cur || {}, { rm_type: type, attribute: attr, attr_value: av, approved_rm_ids: ids.join(','), note: U().str(r.note, 300), status: status, version: cur ? cur.version + 1 : 1, updated_at: now, updated_by: user.name });
        if (!cur) rec.rule_id = X.id(ctx, 'RULE', 'RULE', false);
        var desc = type + ' for ' + (attr === 'any' ? 'any order' : (attr === 'color' ? 'colour ' : 'resin type ') + av) + ' → ' + ids.map(function (i) { return mats[i].grade; }).join(', ');
        X.T(ctx, 'RM_Specification_Rules').save('rule_id', rec);
        VGS.audit(ctx, user, [X.audit(cur ? 'RULE_UPDATE' : 'RULE_CREATE', 'Rule', rec.rule_id, 'rule', cur ? cur.approved_rm_ids + ' / ' + cur.status : '', desc + ' / ' + status, reason)]);
        return { rule_id: rec.rule_id };
      });
    });

    reg('rm.departments.save', false, function (ctx, user, p) {
      var l = (Array.isArray(p.departments) ? p.departments : String(p.departments || '').split('\n')).map(function (x) { return U().str(x, 40); }).filter(Boolean), seen = {};
      var uniq = l.filter(function (x) { var k = VGS.util.key(x); if (seen[k]) return false; seen[k] = 1; return true; });
      var errs = [], reason = X.reason(p.reason, errs);
      if (!uniq.length) errs.push({ path: 'departments', message: 'Enter at least one department.' });
      if (uniq.length > 30) errs.push({ path: 'departments', message: 'At most 30 departments.' });
      if (uniq.some(function (x) { return x.indexOf('|') >= 0; })) errs.push({ path: 'departments', message: 'A department name cannot contain "|".' });
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var cur = X.departments(ctx);
        if (JSON.stringify(cur) === JSON.stringify(uniq)) return { departments: cur };
        X.T(ctx, 'System_Settings').save('setting_key', { setting_key: 'rm_departments', setting_value: uniq.join('|'), updated_at: ctx.now(), updated_by: user.name });
        VGS.audit(ctx, user, [X.audit('DEPARTMENTS_CHANGE', 'Setting', 'rm_departments', 'departments', cur.join(', '), uniq.join(', '), reason)]);
        return { departments: uniq };
      });
    });

    /* ================= STOCK (helper views; the full Material Stock module comes later) ================= */
    reg('rm.stock.lots', false, function (ctx, user, p) {
      var mats = X.mats(ctx), bal = VGS.RM.balances(X.ledger(ctx)), loc = U().str(p.location, 60), rmId = U().str(p.rm_id, 20), lots = [], summary = {};
      var lastQpp = {}; X.T(ctx, 'RM_Inward_Lines').all().forEach(function (l) { lastQpp[l.lot_key] = l.qty_per_package; });
      Object.keys(bal).forEach(function (k) {
        var b = bal[k]; if (b.qty <= 0 && b.packages <= 0) return;
        var m = mats[b.rm_id] || {};
        if (!loc || b.loc === loc) if (!rmId || b.rm_id === rmId) lots.push({ lot_key: b.lot_key, rm_id: b.rm_id, rm_type: m.rm_type, grade: m.grade, batch_no: b.batch_no, package_type: b.package_type, unit: b.unit, location: b.loc, packages: b.packages, qty: b.qty, qty_per_package: lastQpp[b.lot_key] || 0 });
        var sk = b.rm_id + '|' + b.unit, row = summary[sk] || (summary[sk] = { rm_id: b.rm_id, rm_type: m.rm_type, grade: m.grade, unit: b.unit, stores: 0, quarantine: 0, floor: 0, rejected: 0, company: 0, stores_packages: 0 });
        if (b.loc === 'Stores') { row.stores = VGS.calc.fix(row.stores + b.qty); row.stores_packages = VGS.calc.fix(row.stores_packages + b.packages); }
        else if (b.loc === 'Quarantine') row.quarantine = VGS.calc.fix(row.quarantine + b.qty);
        else if (b.loc === 'Rejected') row.rejected = VGS.calc.fix(row.rejected + b.qty);
        else if (VGS.RM.isFloor(b.loc)) row.floor = VGS.calc.fix(row.floor + b.qty);
        if (VGS.RM.isCompanyLoc(b.loc)) row.company = VGS.calc.fix(row.company + b.qty);
      });
      lots.sort(function (a, b) { return a.grade < b.grade ? -1 : a.grade > b.grade ? 1 : a.batch_no < b.batch_no ? -1 : 1; });
      return { lots: lots, balances: Object.keys(summary).map(function (k) { return summary[k]; }) };
    });

    reg('rm.sales.orders', false, function (ctx, user, p) { return { orders: X.salesOrders(ctx, U().str(p.exclude_issue, 30)) }; });

    /* ================= MATERIAL INWARDS ================= */
    function inwardRow(i) { return i; }
    reg('rm.inwards.list', false, function (ctx) {
      var rows = X.T(ctx, 'RM_Inwards').all().map(inwardRow).sort(function (a, b) { return a.inward_id < b.inward_id ? 1 : -1; });
      var live = rows.filter(function (r) { return r.status === 'Posted'; });
      return { inwards: rows, stats: { total: live.length, supplier: live.filter(function (r) { return r.source === 'Supplier'; }).length, returns: live.filter(function (r) { return r.source === 'Return'; }).length,
        packages: X.fixSum(live.map(function (r) { return r.total_packages; })) } };
    });

    reg('rm.inwards.get', false, function (ctx, user, p) {
      var h = X.T(ctx, 'RM_Inwards').all().filter(function (x) { return x.inward_id === p.inward_id; })[0];
      if (!h) throw VGS.Err('NOT_FOUND', 'Inward not found.');
      var lines = X.T(ctx, 'RM_Inward_Lines').all().filter(function (l) { return l.inward_id === h.inward_id; }).sort(function (a, b) { return a.line_seq - b.line_seq; });
      var led = X.ledger(ctx).filter(function (r) { return r.doc_id === h.inward_id; });
      var sup = h.supplier_id ? X.sups(ctx)[h.supplier_id] : null;
      return { inward: h, lines: lines, ledger: led, supplier: sup ? { supplier_id: sup.supplier_id, supplier_name: sup.supplier_name, city: sup.city, gstin: sup.gstin, phone: sup.phone, payment_terms: sup.payment_terms } : null };
    });

    reg('rm.inwards.create', false, function (ctx, user, p) {
      var h = p.header || {}, mode = p.mode === 'Return' ? 'Return' : 'Supplier', errs = [], e = function (path, msg) { X.err(errs, path, msg); }, S = U().str, today = X.today(ctx);
      var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
      var date = S(h.inward_date, 10), recv = S(h.received_by, 120);
      if (!U().isDate(date)) e('inward_date', 'Enter the inward date.'); else if (date > today) e('inward_date', 'The inward date cannot be in the future.');
      if (recv.length < 2) e('received_by', 'Enter who received the material.');
      var invDate = S(h.invoice_date, 10); if (invDate && !U().isDate(invDate)) e('invoice_date', 'Enter a valid invoice date.');
      var raw = Array.isArray(p.lines) ? p.lines : [];
      if (!raw.length) e('lines', 'Add at least one material line.'); else if (raw.length > R.MAX_LINES) e('lines', 'At most ' + R.MAX_LINES + ' lines in one inward.');
      if (mode === 'Supplier') {
        if (!S(h.supplier_id, 30)) e('supplier_id', 'Select the supplier.');
      } else {
        if (!S(h.department, 40)) e('department', 'Select the returning department.');
      }
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var tblH = X.T(ctx, 'RM_Inwards'), dup = tblH.all().filter(function (x) { return x.request_id === rid; })[0];
        if (dup) { X.postInward(ctx, user, dup); return { inward_id: dup.inward_id, replayed: true }; }
        var mats = X.mats(ctx), sups = X.sups(ctx), bal = VGS.RM.balances(X.ledger(ctx)), lines = [], supplier = null, issue = null, issueLines = {}, returned = {};
        if (mode === 'Supplier') {
          supplier = sups[S(h.supplier_id, 30)];
          if (!supplier) _fieldErr('supplier_id', 'This supplier does not exist.');
          if (supplier.status !== 'Active') _fieldErr('supplier_id', 'This supplier is inactive.');
          var inv = S(h.invoice_number, 60).toLowerCase();
          if (inv && tblH.all().some(function (x) { return x.status === 'Posted' && x.source === 'Supplier' && x.supplier_id === supplier.supplier_id && x.invoice_number.toLowerCase() === inv; })) _fieldErr('invoice_number', 'This invoice number was already recorded for this supplier. Open the existing inward instead of entering it twice.');
        } else {
          if (X.departments(ctx).indexOf(S(h.department, 40)) < 0) _fieldErr('department', 'Select a department from the list.');
          if (S(h.issue_id, 30)) {
          issue = X.T(ctx, 'RM_Issues').all().filter(function (x) { return x.issue_id === S(h.issue_id, 30).toUpperCase(); })[0];
          if (!issue) _fieldErr('issue_id', 'No material issue with this ID exists.');
          if (issue.issue_status !== 'Issued') _fieldErr('issue_id', 'This issue is ' + issue.issue_status + ': material was not handed to the department, so nothing can be returned against it.');
          if (issue.department !== S(h.department, 40)) _fieldErr('department', 'This issue was made to the ' + issue.department + ' department, not ' + S(h.department, 40) + '.');
          X.T(ctx, 'RM_Issue_Lines').all().forEach(function (l) { if (l.issue_id === issue.issue_id) issueLines[l.line_id] = l; });
          var posted = {}; tblH.all().forEach(function (x) { if (x.status === 'Posted') posted[x.inward_id] = 1; });
          X.T(ctx, 'RM_Inward_Lines').all().forEach(function (l) { if (l.issue_line_id && posted[l.inward_id]) { var r = returned[l.issue_line_id] || (returned[l.issue_line_id] = { qty: 0, packages: 0 }); r.qty = VGS.calc.fix(r.qty + l.total_qty); r.packages += l.packages; } });
          }
        }
        var seen = {}, need = {}, autoMaps = {}, allMaps = X.T(ctx, 'RM_Supplier_Mapping').all();
        raw.forEach(function (l, i) {
          var pth = 'lines[' + i + ']', rmId, m, pkg, qpp, loose, unit, qc = S(l.qc_status, 20), batch, ptype, iline = null;
          var floorLot = null;
          if (mode === 'Return' && issue) {
            iline = issueLines[S(l.issue_line_id, 60)];
            if (!iline) { X.err(errs, pth + '.issue_line_id', 'Select a material line from the original issue.'); return; }
            if (seen[iline.line_id]) { X.err(errs, pth + '.issue_line_id', 'This issue line is already on this return. Combine the quantities on one line.'); return; }
            seen[iline.line_id] = 1; rmId = iline.rm_id; batch = iline.batch_no; ptype = iline.package_type; unit = iline.unit;
          } else if (mode === 'Return') {
            /* return without an issue reference: the lot is picked from what the department really holds */
            var lk = S(l.lot_key, 200), fb = bal[lk + '@' + R.locFloor(S(h.department, 40))];
            if (!fb || (fb.qty <= 0 && fb.packages <= 0)) { X.err(errs, pth + '.lot_key', 'Select material that this department currently holds.'); return; }
            if (seen[lk]) { X.err(errs, pth + '.lot_key', 'This material is already on this return. Combine the quantities on one line.'); return; }
            seen[lk] = 1; floorLot = fb; rmId = fb.rm_id; batch = fb.batch_no; ptype = fb.package_type; unit = fb.unit;
          } else {
            rmId = S(l.rm_id, 20); batch = S(l.batch_no, 60) || R.NO_BATCH; ptype = S(l.package_type, 20) || R.NO_PACK; unit = S(l.unit, 20);
            if (R.PACKAGES.indexOf(ptype) < 0) X.err(errs, pth + '.package_type', 'Select the packaging type.');
            if (R.UNITS.indexOf(unit) < 0) X.err(errs, pth + '.unit', 'Select the unit.');
          }
          m = mats[rmId];
          if (!m) { X.err(errs, pth + '.rm_id', 'Select the material.'); return; }
          if (mode === 'Supplier') {
            if (m.status !== 'Active') X.err(errs, pth + '.rm_id', m.grade + ' is inactive.');
            var mp = X.T(ctx, 'RM_Supplier_Mapping').all().filter(function (x) { return x.rm_id === rmId && x.supplier_id === supplier.supplier_id; })[0];
            if (!mp && !allMaps.some(function (x) { return x.rm_id === rmId; })) autoMaps[rmId] = 1;   // supplier not known when the material was registered: the first receipt links it
            else if (!mp || mp.status !== 'Active') X.err(errs, pth + '.rm_id', m.grade + ' is not an approved material of ' + supplier.supplier_name + '. Register the combination in RM & Supplier Master first.');
          }
          pkg = (l.packages === '' || l.packages === undefined || l.packages === null) ? 0 : VGS.RM.whole(l.packages); qpp = VGS.RM.num(l.qty_per_package); loose = (l.loose_qty === '' || l.loose_qty === undefined || l.loose_qty === null) ? 0 : VGS.RM.num(l.loose_qty);
          if (mode === 'Supplier') { if (!(pkg >= 0 && pkg <= R.MAX_PACKAGES)) X.err(errs, pth + '.packages', 'Enter a whole number of packages, or leave it blank to enter the quantity directly.'); }
          else if (!(pkg >= 0 && pkg <= R.MAX_PACKAGES)) X.err(errs, pth + '.packages', 'Enter the number of packages returned (0 if only loose material comes back).');
          if (!(qpp > 0 && qpp <= R.MAX_QTY)) { if (pkg > 0) X.err(errs, pth + '.qty_per_package', 'Enter the quantity in each package.'); else qpp = 0; }
          if (!(loose >= 0 && loose <= R.MAX_QTY)) X.err(errs, pth + '.loose_qty', 'Enter a valid loose quantity.');
          if (R.QC.indexOf(qc) < 0) X.err(errs, pth + '.qc_status', 'Select the QC status.');
          if (errs.some(function (x) { return x.path.indexOf(pth) === 0; })) return;
          var total = VGS.RM.lineTotal(pkg, qpp || 0, loose);
          if (!(total > 0)) { X.err(errs, pth + '.packages', 'The total quantity must be more than zero.'); return; }
          var lotKey = VGS.RM.lotKey(rmId, batch, unit, ptype);
          if (mode === 'Return' && floorLot) {
            if (total > floorLot.qty + 1e-9) X.err(errs, pth + '.packages', 'The ' + S(h.department, 40) + ' department holds only ' + floorLot.qty + ' ' + unit + ' of this material.');
            else if (pkg > floorLot.packages + 1e-9) X.err(errs, pth + '.packages', 'The department holds only ' + floorLot.packages + ' package(s) of this lot.');
          } else if (mode === 'Return') {
            var ret = returned[iline.line_id] || { qty: 0, packages: 0 }, remQ = VGS.calc.fix(iline.total_qty - ret.qty), remP = iline.packages - ret.packages;
            var fl = VGS.RM.at(bal, iline.lot_key, VGS.RM.locFloor(issue.department));
            if (total > remQ + 1e-9) X.err(errs, pth + '.packages', 'Only ' + remQ + ' ' + unit + ' of ' + m.grade + ' is still unreturned from this issue (issued ' + iline.total_qty + ', already returned ' + ret.qty + ').');
            else if (total > fl.qty + 1e-9) X.err(errs, pth + '.packages', 'The ' + issue.department + ' department holds only ' + fl.qty + ' ' + unit + ' of this lot now. The rest is recorded as consumed or moved.');
            else if (pkg > remP || pkg > fl.packages + 1e-9) X.err(errs, pth + '.packages', 'Only ' + Math.max(0, Math.min(remP, fl.packages)) + ' package(s) of this lot can still be returned.');
            need[iline.line_id] = 1;
          }
          lines.push({ rm_id: rmId, rm_type: m.rm_type, grade: m.grade, batch_no: batch, lot_key: lotKey, package_type: ptype, packages: pkg, qty_per_package: qpp || 0, loose_qty: loose, unit: unit, total_qty: total, qc_status: qc, issue_line_id: iline ? iline.line_id : '' });
        });
        _checkErrs(errs);
        var now = ctx.now(), nid = X.idn(ctx, 'RMIN', 'MIN', true), id = nid.id, seq = nid.seq, year = nid.year;
        var lrows = lines.map(function (l, i) { return Object.assign({ line_id: id + '-' + ('0' + (i + 1)).slice(-2), inward_id: id, line_seq: i + 1 }, l); });
        var qcCount = {}; lrows.forEach(function (l) { qcCount[l.qc_status] = (qcCount[l.qc_status] || 0) + 1; });
        var qcSum = Object.keys(qcCount).length === 1 ? Object.keys(qcCount)[0] : R.QC.filter(function (q) { return qcCount[q]; }).map(function (q) { return q + ' ' + qcCount[q]; }).join(' · ');
        var head = { inward_id: id, seq: seq, year: year, source: mode, inward_date: date, supplier_id: supplier ? supplier.supplier_id : '', supplier_name: supplier ? supplier.supplier_name : '', po_number: S(h.po_number, 60), invoice_number: S(h.invoice_number, 60),
          invoice_date: invDate, vehicle_number: S(h.vehicle_number, 30), storage_location: S(h.storage_location, 80), received_by: recv, department: mode === 'Return' ? S(h.department, 40) : '', shift_ref: S(h.shift_ref, 60),
          issue_id: issue ? issue.issue_id : '', return_reason: S(h.return_reason, 300), batch_run_id: S(h.batch_run_id, 60), remarks: S(h.remarks, 1000), line_count: lrows.length,
          total_packages: X.fixSum(lrows.map(function (l) { return l.packages; })), material_summary: X.matSummary(lrows), qty_summary: X.qtySummary(lrows), qc_summary: qcSum, status: 'Posted', cancel_reason: '', version: 1, request_id: rid,
          created_at: now, created_by: user.name, created_by_id: user.user_id, updated_at: now, updated_by: user.name };
        Object.keys(autoMaps).forEach(function (rid2) {
          var mp2 = { map_id: X.id(ctx, 'MAP', 'MAP', false), rm_id: rid2, supplier_id: supplier.supplier_id, pair_key: rid2 + '|' + supplier.supplier_id, specification: 'Linked on first receipt ' + id, status: 'Active', version: 1, created_at: now, created_by: user.name, updated_at: now, updated_by: user.name };
          X.T(ctx, 'RM_Supplier_Mapping').insert([mp2]); VGS.audit(ctx, user, [X.audit('MAPPING_CREATE', 'Mapping', mp2.map_id, 'material-supplier', '', rid2 + ' ← ' + supplier.supplier_id + ' (first receipt)')]);
        });
        X.T(ctx, 'RM_Inward_Lines').insert(lrows);      // 1. detail rows
        tblH.insert([head]);                             // 2. header = commit point
        X.postInward(ctx, user, head);                   // 3. stock ledger
        VGS.audit(ctx, user, [X.audit(mode === 'Supplier' ? 'INWARD_CREATE' : 'RETURN_CREATE', 'Inward', id, 'inward', '', (mode === 'Supplier' ? supplier.supplier_name + (head.invoice_number ? ' · invoice ' + head.invoice_number : '') : 'return ' + (head.issue_id ? 'against ' + head.issue_id + ' ' : '') + 'from ' + head.department) + ' · ' + head.qty_summary)]);
        return { inward_id: id };
      });
    });

    reg('rm.inwards.update', false, function (ctx, user, p) {
      var f = p.fields || {}, errs = [], S = U().str, reason = X.reason(p.reason, errs);
      var invDate = S(f.invoice_date, 10); if (invDate && !U().isDate(invDate)) X.err(errs, 'invoice_date', 'Enter a valid invoice date.');
      if (S(f.received_by, 120).length < 2) X.err(errs, 'received_by', 'Enter who received the material.');
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var all = X.T(ctx, 'RM_Inwards').all(), cur = all.filter(function (x) { return x.inward_id === p.inward_id; })[0];
        if (!cur) throw VGS.Err('NOT_FOUND', 'Inward not found.');
        if (cur.status !== 'Posted') throw VGS.Err('VALIDATION', 'A cancelled inward cannot be edited.');
        X.optimistic(cur, p.expected_version, 'inward');
        var next = Object.assign({}, cur, { received_by: S(f.received_by, 120), remarks: S(f.remarks, 1000), version: cur.version + 1, updated_at: ctx.now(), updated_by: user.name });
        if (cur.source === 'Supplier') {
          if (S(f.invoice_number, 60) && all.some(function (x) { return x.inward_id !== cur.inward_id && x.status === 'Posted' && x.source === 'Supplier' && x.supplier_id === cur.supplier_id && x.invoice_number.toLowerCase() === S(f.invoice_number, 60).toLowerCase(); })) _fieldErr('invoice_number', 'This invoice number is already recorded for this supplier.');
          next.po_number = S(f.po_number, 60); next.invoice_number = S(f.invoice_number, 60); next.invoice_date = invDate; next.vehicle_number = S(f.vehicle_number, 30); next.storage_location = S(f.storage_location, 80);
        } else { next.batch_run_id = S(f.batch_run_id, 60); next.shift_ref = S(f.shift_ref, 60); }
        var ent = [];
        ['po_number', 'invoice_number', 'invoice_date', 'vehicle_number', 'storage_location', 'received_by', 'remarks', 'batch_run_id', 'shift_ref'].forEach(function (k) { if (String(cur[k]) !== String(next[k])) ent.push(X.audit('INWARD_UPDATE', 'Inward', cur.inward_id, k, cur[k], next[k], reason)); });
        if (!ent.length) return { changed: 0 };
        X.T(ctx, 'RM_Inwards').save('inward_id', next); VGS.audit(ctx, user, ent); return { changed: ent.length };
      });
    });

    /** Quarantine decision: release to Stores (Accepted) or reject. The only way quarantined material can ever become available for issue. */
    reg('rm.inwards.qc', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs), dec = U().str(p.decision, 20);
      if (dec !== 'Accepted' && dec !== 'Rejected') X.err(errs, 'decision', 'Choose Accept or Reject.');
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var lines = X.T(ctx, 'RM_Inward_Lines'), l = lines.all().filter(function (x) { return x.line_id === p.line_id; })[0];
        if (!l) throw VGS.Err('NOT_FOUND', 'Line not found.');
        var h = X.T(ctx, 'RM_Inwards').all().filter(function (x) { return x.inward_id === l.inward_id; })[0];
        if (h.status !== 'Posted') throw VGS.Err('VALIDATION', 'This inward is cancelled.');
        if (l.qc_status !== 'Quarantine') throw VGS.Err('VALIDATION', 'Only material in Quarantine can be released or rejected.');
        X.post(ctx, user, [{ movement_key: l.line_id + ':QC', movement_type: dec === 'Accepted' ? 'QC_RELEASE' : 'QC_REJECT', doc_type: 'Inward', doc_id: h.inward_id, line_id: l.line_id, rm_id: l.rm_id, lot_key: l.lot_key,
          batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, from_loc: 'Quarantine', to_loc: VGS.RM.qcLoc(dec), packages: l.packages, qty: l.total_qty, note: reason }]);
        lines.save('line_id', Object.assign({}, l, { qc_status: dec }));
        var all = lines.all().filter(function (x) { return x.inward_id === h.inward_id; }), cnt = {}; all.forEach(function (x) { cnt[x.qc_status] = (cnt[x.qc_status] || 0) + 1; });
        var sum = Object.keys(cnt).length === 1 ? Object.keys(cnt)[0] : R.QC.filter(function (q) { return cnt[q]; }).map(function (q) { return q + ' ' + cnt[q]; }).join(' · ');
        X.T(ctx, 'RM_Inwards').save('inward_id', Object.assign({}, h, { qc_summary: sum, version: h.version + 1, updated_at: ctx.now(), updated_by: user.name }));
        VGS.audit(ctx, user, [X.audit('QC_DECISION', 'Inward', h.inward_id, 'qc ' + l.line_id, 'Quarantine', dec, reason)]);
        return { qc_summary: sum };
      });
    });

    reg('rm.inwards.cancel', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var h = X.T(ctx, 'RM_Inwards').all().filter(function (x) { return x.inward_id === p.inward_id; })[0];
        if (!h) throw VGS.Err('NOT_FOUND', 'Inward not found.');
        if (h.status !== 'Posted') throw VGS.Err('VALIDATION', 'This inward is already cancelled.');
        var moved;
        try { moved = X.reverseDoc(ctx, user, h.inward_id, 'Inward', 'Cancelled: ' + reason); }
        catch (e) { if (e && e.code === 'VALIDATION') throw VGS.Err('VALIDATION', 'This inward cannot be cancelled because part of its material has already moved on (issued to a department or returned). ' + e.message); throw e; }
        X.T(ctx, 'RM_Inwards').save('inward_id', Object.assign({}, h, { status: 'Cancelled', cancel_reason: reason, version: h.version + 1, updated_at: ctx.now(), updated_by: user.name }));
        VGS.audit(ctx, user, [X.audit('INWARD_CANCEL', 'Inward', h.inward_id, 'status', 'Posted', 'Cancelled', reason)]);
        return { reversed: moved };
      });
    });

    /* ================= AUDIT VIEW + REPAIR ================= */
    reg('rm.audit', false, function (ctx, user, p) {
      var id = U().str(p.ref_id, 60), rows = X.T(ctx, 'Audit_Log').all().filter(function (r) { return r.module === MOD && (!id || r.ref_id === id); });
      return { rows: rows.slice(-300).reverse() };
    });

    reg('rm.repair', false, function (ctx, user) {
      return ctx.lock.run(function () {
        var fixedIn = 0, fixedIs = 0, led = X.ledger(ctx), has = {}; led.forEach(function (r) { has[r.doc_id] = 1; });
        X.T(ctx, 'RM_Inwards').all().forEach(function (h) { if (h.status === 'Posted' && !has[h.inward_id]) { fixedIn += X.postInward(ctx, user, h) ? 1 : 0; } });
        X.T(ctx, 'RM_Issues').all().forEach(function (i) { if (i.issue_status === 'Issued' && !has[i.issue_id]) { fixedIs += X.postIssue(ctx, user, i) ? 1 : 0; } });
        var bal = VGS.RM.balances(X.ledger(ctx)), neg = Object.keys(bal).filter(function (k) { return VGS.RM.isCompanyLoc(bal[k].loc) && (bal[k].qty < -1e-9 || bal[k].packages < -1e-9); });
        // detail rows whose header never committed (a crash between steps 1 and 2) are removed
        var heads = {}; X.T(ctx, 'RM_Inwards').all().forEach(function (h) { heads[h.inward_id] = 1; });
        var orphanIn = X.T(ctx, 'RM_Inward_Lines').purge(function (l) { return !heads[l.inward_id]; });
        var iheads = {}; X.T(ctx, 'RM_Issues').all().forEach(function (h) { iheads[h.issue_id] = 1; });
        var orphanIs = X.T(ctx, 'RM_Issue_Lines').purge(function (l) { return !iheads[l.issue_id]; }) + X.T(ctx, 'RM_Issue_Order_Allocations').purge(function (a) { return !iheads[a.issue_id]; });
        if (fixedIn || fixedIs || orphanIn || orphanIs) VGS.audit(ctx, user, [X.audit('RM_REPAIR', 'System', 'rm', 'repair', '', 'posted ' + fixedIn + ' inward(s), ' + fixedIs + ' issue(s); removed ' + (orphanIn + orphanIs) + ' orphan row(s)', 'Integrity check')]);
        return { inwards_posted: fixedIn, issues_posted: fixedIs, orphan_rows_removed: orphanIn + orphanIs, negative_balances: neg.length };
      });
    });
  });
})();
