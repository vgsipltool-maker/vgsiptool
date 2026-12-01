/**
 * VGSIPL Raw Material — RMInward.gs   (Phase 3: Material Inward)
 * New Material Inward: one header (RM_Inward_Header) + simple material rows (RM_Inward_Items), posted to the SAME append-only RM_Stock_Ledger that
 * Stock, Issue and the Dashboard already read, so every balance stays consistent. The earlier MIN-… inwards (RM_Inwards / RM_Inward_Lines) are untouched
 * and still readable; the register shows them as "Legacy".
 *
 * Supplier receipt      Supplier -> Stores                       (company stock +qty)
 * Department return     Floor:<dept> -> Stores                   (company stock unchanged: the material was already company stock)
 *   reason = Damaged    Floor:<dept> -> Quarantine              (non-usable; still company stock until a separately authorised disposal)
 * Reversal              every ledger row of the inward is counter-posted with reversal_ref; nothing is edited or deleted.
 * A return can never create stock: it is limited to what the department's floor balance (from the ledger) really holds.
 * ES5 only. The allocation of a return across floor lots is stored on the item (alloc_json) so a retry or repair re-posts exactly the same rows.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMIN = VGS.RMIN || {};
VGS.RMIN.RETURN_REASONS = ['Unused Material', 'Excess Material Issued', 'Wrong Material Issued', 'Damaged Material', 'Other'];
VGS.RMIN.WHOLE_UNITS = ['Piece', 'Sheet', 'Rolls', 'Boxes', 'Bags', 'Tanks'];
VGS.RMIN.MAX_ROWS = 40;
VGS.RMIN.BACKDATE_DAYS = 7;

VGS.modules = VGS.modules || [];
VGS.modules.push(function (reg) {
  var N = VGS.RMIN, X = VGS.RMX, R = VGS.RM, MOD = 'Raw Material';
  var U = function () { return VGS.util; };
  var T = function (ctx, n) { return ctx.repo.t(n); };
  var S = function (v, n) { return U().str(v, n); };
  var fix = function (n) { return VGS.calc.fix(n); };
  var nz = function (v) { var n = Number(v); return n === n ? n : 0; };
  function ev(action, id, field, from, to, reason) { return X.audit(action, 'Inward', id, field, from, to, reason); }
  function ensureTabs(ctx) { if (VGS.sales && VGS.sales.ensureCols) VGS.sales.ensureCols(ctx); }
  function canCorrect(user) { return !!(VGS.ACC && VGS.ACC.allowed(user, 'rm.in.correct')); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }

  function unitOf(ctx, m, ledger) {
    if (m.base_unit) return m.base_unit;
    var i; for (i = ledger.length - 1; i >= 0; i--) if (ledger[i].rm_id === m.rm_id && ledger[i].unit) return ledger[i].unit;
    return '';
  }
  function specOf(m) {
    var s = S(m.specification || m.grade || '', 160), g = nz(m.gsm);
    if (g > 0 && !/gsm/i.test(s)) s = (s ? s + ' · ' : '') + g + ' GSM';
    return s;
  }
  function nameOf(m) { return m.material_name || m.rm_type || m.grade || m.rm_id; }
  function codeOf(m) { return m.material_code || m.rm_id; }
  function labelQty(items) {
    var by = {}, order = [];
    items.forEach(function (i) { if (by[i.unit] === undefined) { by[i.unit] = 0; order.push(i.unit); } by[i.unit] = fix(by[i.unit] + nz(i.quantity)); });
    return order.map(function (u) { return by[u] + ' ' + u; }).join('; ');
  }
  function summary(items) { var names = []; items.forEach(function (i) { var n = i.material_name + (i.specification ? ' (' + i.specification + ')' : ''); if (names.indexOf(n) < 0) names.push(n); }); var s = names.join(', '); return s.length > 180 ? s.slice(0, 177) + '…' : s; }

  /** Floor balance of a material in a department (all lots, one unit): [{lot_key, batch_no, package_type, qty, packages}] oldest first. */
  function floorLots(bal, dept, rmId, unit) {
    var loc = R.locFloor(dept), out = [];
    Object.keys(bal).forEach(function (k) { var b = bal[k]; if (b.loc === loc && b.rm_id === rmId && b.unit === unit && b.qty > 1e-9) out.push(b); });
    out.sort(function (a, b) { return a.lot_key < b.lot_key ? -1 : a.lot_key > b.lot_key ? 1 : 0; });
    return out;
  }

  /** Writes the ledger rows of a posted inward from the allocation stored on each item. Idempotent by movement_key. */
  function post(ctx, user, h) {
    var items = T(ctx, 'RM_Inward_Items').all().filter(function (i) { return i.inward_internal_id === h.inward_internal_id; }), moves = [];
    var sup = h.inward_type === 'Supplier';
    items.forEach(function (i) {
      var alloc = []; try { alloc = JSON.parse(i.alloc_json || '[]'); } catch (e) { alloc = []; }
      alloc.forEach(function (a, n) {
        moves.push({ effective_date: h.inward_date, movement_key: i.item_id + ':' + (n + 1), movement_type: sup ? 'SUPPLIER_RECEIPT' : 'PRODUCTION_RETURN', doc_type: 'Material Inward', doc_id: h.inward_number, line_id: i.item_id, rm_id: i.material_id,
          lot_key: a.lot_key, batch_no: a.batch_no, package_type: a.package_type, unit: i.unit, from_loc: sup ? R.LOCS.SUPPLIER : R.locFloor(h.party_id),
          to_loc: i.stock_status === 'Quarantine' ? R.LOCS.QUARANTINE : R.LOCS.STORES, packages: a.packages || 0, qty: a.qty, stock_status: i.stock_status === 'Quarantine' ? 'Quarantine' : 'Usable',
          note: sup ? (h.reference_number ? 'Ref ' + h.reference_number : 'Supplier receipt') : 'Return from ' + h.party_name + ' · ' + h.return_reason });
      });
    });
    var n = X.post(ctx, user, moves);
    // ledger transaction ids back onto the items
    var led = X.ledger(ctx), tbl = T(ctx, 'RM_Inward_Items');
    items.forEach(function (i) {
      var ids = led.filter(function (r) { return r.line_id === i.item_id && r.movement_type !== 'REVERSAL'; }).map(function (r) { return r.ledger_id; }).join(', ');
      if (ids && ids !== i.ledger_txn_id) tbl.save('item_id', Object.assign({}, i, { ledger_txn_id: ids }));
    });
    return n;
  }

  function view(h, items) {
    return { inward_internal_id: h.inward_internal_id, inward_number: h.inward_number, inward_date: h.inward_date, inward_type: h.inward_type, party_id: h.party_id, party_name: h.party_name,
      return_reason: h.return_reason, other_reason_text: h.other_reason_text, reference_number: h.reference_number, status: h.status, created_by: h.created_by, created_by_email: h.created_by_email, created_at: h.created_at,
      reversed_by: h.reversed_by, reversed_at: h.reversed_at, reversal_reason: h.reversal_reason, total_items: nz(h.total_items), material_summary: h.material_summary, qty_summary: h.qty_summary, legacy: false,
      material_ids: items.map(function (i) { return i.material_id; }) };
  }

  /* ================= meta: what the form needs ================= */
  reg('rm.in.meta', false, function (ctx, user) {
    ensureTabs(ctx); if (VGS.RMM && VGS.RMM.ensure) VGS.RMM.ensure(ctx);   // legacy materials get their permanent code and category the first time any screen needs them
    var led = X.ledger(ctx), maps = T(ctx, 'RM_Supplier_Mapping').all().filter(function (m) { return m.status === 'Active'; }), links = {};
    maps.forEach(function (m) { (links[m.rm_id] = links[m.rm_id] || []).push(m.supplier_id); });
    var mats = T(ctx, 'RM_Master').all().filter(function (m) { return m.status === 'Active'; }).map(function (m) {
      return { rm_id: m.rm_id, code: codeOf(m), name: nameOf(m), category: m.rm_type, specification: specOf(m), unit: unitOf(ctx, m, led), whole: N.WHOLE_UNITS.indexOf(unitOf(ctx, m, led)) >= 0, supplier_ids: links[m.rm_id] || [] };
    }).sort(function (a, b) { return a.code < b.code ? -1 : 1; });
    var sups = T(ctx, 'Supplier_Master').all().filter(function (s) { return s.status === 'Active'; }).map(function (s) { return { supplier_id: s.supplier_id, code: s.supplier_code || s.supplier_id, name: s.supplier_name }; })
      .sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    var bal = VGS.RM.balances(led), floor = {};   // department -> material -> qty (drives the live "department holds" hint)
    Object.keys(bal).forEach(function (k) { var b = bal[k]; if (R.isFloor(b.loc) && b.qty > 1e-9) { var d = b.loc.replace(/^Floor:/, ''); floor[d] = floor[d] || {}; floor[d][b.rm_id] = fix((floor[d][b.rm_id] || 0) + b.qty); } });
    return { today: X.today(ctx), departments: X.departments(ctx), reasons: N.RETURN_REASONS, materials: mats, suppliers: sups, floor: floor, can_correct: canCorrect(user), backdate_days: N.BACKDATE_DAYS };
  });

  /* ================= create ================= */
  reg('rm.in.create', false, function (ctx, user, p) {
    ensureTabs(ctx); if (VGS.RMM && VGS.RMM.ensure) VGS.RMM.ensure(ctx);
    var h = p.header || {}, errs = [], e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx);
    var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
    var type = h.inward_type === 'Department Return' ? 'Department Return' : h.inward_type === 'Supplier' ? 'Supplier' : '';
    var date = S(h.inward_date, 10), ref = S(h.reference_number, 60), reason = S(h.return_reason, 40), other = S(h.other_reason_text, 200), raw = Array.isArray(p.lines) ? p.lines : [];
    if (!type) e('inward_type', 'Select where the material was received from.');
    if (!U().isDate(date)) e('inward_date', 'Enter the inward date.');
    else if (date > today) e('inward_date', 'The inward date cannot be in the future.');
    else if (daysBetween(date, today) > N.BACKDATE_DAYS && !canCorrect(user)) e('inward_date', 'Dates older than ' + N.BACKDATE_DAYS + ' days need the Authorized Stock Corrections permission.');
    if (type === 'Supplier' && !S(h.supplier_id, 30)) e('supplier_id', 'Select the supplier.');
    if (type === 'Department Return') {
      if (!S(h.department, 40)) e('department', 'Select the returning department.');
      if (N.RETURN_REASONS.indexOf(reason) < 0) e('return_reason', 'Select the return reason.');
      else if (reason === 'Other' && other.length < 3) e('other_reason_text', 'Specify the reason.');
    }
    if (!raw.length) e('lines', 'Add at least one material.'); else if (raw.length > N.MAX_ROWS) e('lines', 'At most ' + N.MAX_ROWS + ' materials in one inward.');
    _checkErrs(errs);
    return ctx.lock.run(function () {
      var hdr = T(ctx, 'RM_Inward_Header'), dup = hdr.all().filter(function (x) { return x.request_id === rid; })[0];
      if (dup) { post(ctx, user, dup); return { inward_number: dup.inward_number, replayed: true }; }
      var mats = X.mats(ctx), led = X.ledger(ctx), bal = VGS.RM.balances(led), supplier = null, dept = '', links = {}, seen = {}, rows = [], need = {};
      if (type === 'Supplier') {
        supplier = X.sups(ctx)[S(h.supplier_id, 30)];
        if (!supplier) _fieldErr('supplier_id', 'This supplier does not exist.');
        if (supplier.status !== 'Active') _fieldErr('supplier_id', 'This supplier is inactive.');
        T(ctx, 'RM_Supplier_Mapping').all().forEach(function (m) { if (m.supplier_id === supplier.supplier_id && m.status === 'Active') links[m.rm_id] = 1; });
      } else {
        dept = S(h.department, 40);
        if (X.departments(ctx).indexOf(dept) < 0) _fieldErr('department', 'Select a department from the list.');
      }
      raw.forEach(function (l, i) {
        var pth = 'lines[' + i + ']', id = S(l.material_id, 20), m = mats[id], q, unit;
        if (!m) { e(pth + '.material_id', 'Select the material.'); return; }
        if (m.status !== 'Active') { e(pth + '.material_id', nameOf(m) + ' is not active, so it cannot be received.'); return; }
        if (seen[id]) { e(pth + '.material_id', 'This material is already on another row. Combine the quantities on one row.'); return; }
        seen[id] = 1; unit = unitOf(ctx, m, led);
        if (!unit) { e(pth + '.material_id', 'The unit of ' + nameOf(m) + ' is not set. Set it in RM & Supplier Master first.'); return; }
        q = Number(l.quantity);
        if (l.quantity === '' || l.quantity === null || l.quantity === undefined || q !== q) { e(pth + '.quantity', 'Enter the quantity.'); return; }
        if (!(q > 0)) { e(pth + '.quantity', 'Quantity must be more than zero.'); return; }
        if (q > R.MAX_QTY) { e(pth + '.quantity', 'That quantity is too large.'); return; }
        if (N.WHOLE_UNITS.indexOf(unit) >= 0 ? Math.floor(q) !== q : Math.abs(q * 1000 - Math.round(q * 1000)) > 1e-6) { e(pth + '.quantity', N.WHOLE_UNITS.indexOf(unit) >= 0 ? unit + ' is counted in whole numbers.' : 'At most 3 decimal places.'); return; }
        q = fix(q);
        var row = { m: m, unit: unit, qty: q, alloc: [], unlinked: '' };
        if (type === 'Supplier') {
          if (!links[id]) { if (!canCorrect(user)) { e(pth + '.material_id', nameOf(m) + ' is not linked to ' + supplier.supplier_name + '. Link it in RM & Supplier Master, or ask an authorised user.'); return; } row.unlinked = 'yes'; }
          row.alloc = [{ lot_key: R.lotKey(id, R.NO_BATCH, unit, R.NO_PACK), batch_no: R.NO_BATCH, package_type: R.NO_PACK, qty: q, packages: 0 }];
        } else {
          var lots = floorLots(bal, dept, id, unit), have = fix(lots.reduce(function (s, b) { return s + b.qty; }, 0));
          if (q > have + 1e-9) { e(pth + '.quantity', dept + ' holds only ' + have + ' ' + unit + '. A return cannot create stock.'); return; }
          var left = q;
          lots.forEach(function (b) {
            if (left <= 1e-9) return; var take = Math.min(left, b.qty); left = fix(left - take);
            row.alloc.push({ lot_key: b.lot_key, batch_no: b.batch_no, package_type: b.package_type, qty: fix(take), packages: take >= b.qty - 1e-9 ? b.packages : 0 });
          });
        }
        rows.push(row);
      });
      _checkErrs(errs);
      var now = ctx.now(), nid = X.idn(ctx, 'RMINV', 'RM-IN', true), number = nid.id, internal = 'INW-' + nid.year + '-' + U().pad4(nid.seq), damaged = type === 'Department Return' && reason === 'Damaged Material';
      var items = rows.map(function (r, i) {
        return { item_id: number + '-' + ('0' + (i + 1)).slice(-2), inward_internal_id: internal, inward_number: number, line_seq: i + 1, material_id: r.m.rm_id, variant_id: r.m.rm_id, material_code: codeOf(r.m), material_name: nameOf(r.m),
          specification: specOf(r.m), quantity: r.qty, unit: r.unit, stock_status: damaged ? 'Quarantine' : 'Usable', ledger_txn_id: '', alloc_json: JSON.stringify(r.alloc), unlinked_override: r.unlinked };
      });
      var head = { inward_internal_id: internal, inward_number: number, seq: nid.seq, year: nid.year, inward_date: date, inward_type: type, party_id: type === 'Supplier' ? supplier.supplier_id : dept,
        party_name: type === 'Supplier' ? supplier.supplier_name : dept, return_reason: type === 'Department Return' ? reason : '', other_reason_text: type === 'Department Return' && reason === 'Other' ? other : '', reference_number: ref,
        status: 'Posted', created_by_email: user.email || '', created_by: user.name, created_at: now, reversed_by: '', reversed_at: '', reversal_reason: '', line_count: items.length, total_items: items.length,
        material_summary: summary(items), qty_summary: labelQty(items), version: 1, request_id: rid };
      T(ctx, 'RM_Inward_Items').insert(items);   // 1. detail rows
      hdr.insert([head]);                         // 2. header = commit point
      post(ctx, user, head);                      // 3. stock ledger (idempotent; replayed by request id if the call is retried)
      var lines = items.map(function (i) { return i.material_code + ' ' + i.quantity + ' ' + i.unit + (i.unlinked_override ? ' [not linked to supplier]' : ''); }).join('; ');
      VGS.audit(ctx, user, [ev(type === 'Supplier' ? 'INWARD_SUPPLIER' : 'INWARD_RETURN', number, 'inward', '',
        (type === 'Supplier' ? 'From ' + head.party_name : 'Return from ' + dept + ' · ' + reason + (other ? ' (' + other + ')' : '') + (damaged ? ' → Quarantine' : '')) + ' · ' + lines + ' · by ' + (user.email || user.name) + (ref ? ' · ref ' + ref : '') + ' · dated ' + date, '')]);
      return { inward_number: number };
    });
  });

  /* ================= read ================= */
  reg('rm.in.list', false, function (ctx) {
    var itemsBy = {}; T(ctx, 'RM_Inward_Items').all().forEach(function (i) { (itemsBy[i.inward_internal_id] = itemsBy[i.inward_internal_id] || []).push(i); });
    var rows = T(ctx, 'RM_Inward_Header').all().map(function (h) { return view(h, itemsBy[h.inward_internal_id] || []); });
    var lines = {}; T(ctx, 'RM_Inward_Lines').all().forEach(function (l) { (lines[l.inward_id] = lines[l.inward_id] || []).push(l.rm_id); });
    T(ctx, 'RM_Inwards').all().forEach(function (o) {
      rows.push({ inward_internal_id: o.inward_id, inward_number: o.inward_id, inward_date: o.inward_date, inward_type: o.source === 'Supplier' ? 'Supplier' : 'Department Return', party_id: o.supplier_id || o.department,
        party_name: o.source === 'Supplier' ? o.supplier_name : o.department, return_reason: o.return_reason || '', other_reason_text: '', reference_number: o.source === 'Supplier' ? [o.po_number, o.invoice_number].filter(Boolean).join(' · ') : o.issue_id,
        status: o.status === 'Cancelled' ? 'Cancelled' : 'Posted', created_by: o.created_by, created_by_email: '', created_at: o.created_at, reversed_by: '', reversed_at: '', reversal_reason: o.cancel_reason || '',
        total_items: nz(o.line_count), material_summary: o.material_summary, qty_summary: o.qty_summary, legacy: true, material_ids: lines[o.inward_id] || [] });
    });
    rows.sort(function (a, b) { return a.inward_date < b.inward_date ? 1 : a.inward_date > b.inward_date ? -1 : (a.created_at < b.created_at ? 1 : -1); });
    return { inwards: rows };
  });

  reg('rm.in.get', false, function (ctx, user, p) {
    var h = T(ctx, 'RM_Inward_Header').all().filter(function (x) { return x.inward_number === S(p.inward_number, 40); })[0];
    if (!h) throw VGS.Err('NOT_FOUND', 'Inward not found.');
    var items = T(ctx, 'RM_Inward_Items').all().filter(function (i) { return i.inward_internal_id === h.inward_internal_id; }).sort(function (a, b) { return a.line_seq - b.line_seq; });
    var led = X.ledger(ctx).filter(function (r) { return r.doc_id === h.inward_number; });
    var aud = T(ctx, 'Audit_Log').all().filter(function (r) { return r.ref_id === h.inward_number; }).slice(-100).reverse();
    return { inward: view(h, items), items: items.map(function (i) { return { item_id: i.item_id, material_code: i.material_code, material_name: i.material_name, specification: i.specification, quantity: nz(i.quantity), unit: i.unit, stock_status: i.stock_status, ledger_txn_id: i.ledger_txn_id, unlinked_override: i.unlinked_override }; }),
      ledger: led.map(function (r) { return { ledger_id: r.ledger_id, timestamp: r.timestamp, movement_type: r.movement_type, from_loc: r.from_loc, to_loc: r.to_loc, qty: nz(r.qty), unit: r.unit, stock_status: r.stock_status, user_name: r.user_name, reversal_ref: r.reversal_ref }; }), audit: aud };
  });

  /* ================= reverse (controlled correction; nothing is edited or deleted) ================= */
  reg('rm.in.reverse', false, function (ctx, user, p) {
    var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
    return ctx.lock.run(function () {
      var tbl = T(ctx, 'RM_Inward_Header'), h = tbl.all().filter(function (x) { return x.inward_number === S(p.inward_number, 40); })[0];
      if (!h) throw VGS.Err('NOT_FOUND', 'Inward not found.');
      if (h.status !== 'Posted') throw VGS.Err('VALIDATION', 'This inward is already reversed.');
      post(ctx, user, h);   // make sure every original row exists before counter-posting
      var n;
      try { n = X.reverseDoc(ctx, user, h.inward_number, 'Material Inward', 'Reversed: ' + reason); }
      catch (err) { if (err && err.code === 'VALIDATION') throw VGS.Err('VALIDATION', 'This inward cannot be reversed because part of its material has already moved on (issued, consumed or returned). ' + err.message); throw err; }
      var now = ctx.now();
      tbl.save('inward_internal_id', Object.assign({}, h, { status: 'Reversed', reversed_by: user.email || user.name, reversed_at: now, reversal_reason: reason, version: nz(h.version) + 1 }));
      var it = T(ctx, 'RM_Inward_Items'); it.all().forEach(function (i) { if (i.inward_internal_id === h.inward_internal_id) it.save('item_id', Object.assign({}, i, { stock_status: 'Reversed' })); });
      VGS.audit(ctx, user, [ev('INWARD_REVERSE', h.inward_number, 'status', 'Posted', 'Reversed', reason + ' · ' + n + ' ledger row(s) counter-posted · by ' + (user.email || user.name))]);
      return { reversed_rows: n };
    });
  });

  reg('rm.in.export', false, function (ctx, user, p) {
    return ctx.lock.run(function () { VGS.audit(ctx, user, [ev('INWARD_EXPORT', 'register', 'export', '', S(p.summary, 200) || 'Inward Register', '')]); return { ok: true }; });
  });
  reg('rm.in.correct', false, function () { return { ok: true }; });   // permission probe only: holders of Authorized Stock Corrections
});
