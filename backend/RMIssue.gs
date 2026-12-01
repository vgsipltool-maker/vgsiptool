/**
 * VGSIPL Raw Material — RMIssue.gs   (Phase 4: Material Issue)
 * New Material Issue: one header (RM_Issue_Header) + simple material rows (RM_Issue_Items), posted to the SAME append-only RM_Stock_Ledger that
 * Inward, Stock, Consumption and the Dashboard read. No second ledger.
 *
 * Issue      Stores -> Floor:<department>   (a transfer: company stock is unchanged; only USABLE Store stock can be issued — Quarantine / Rejected never)
 * Reversal   every ledger row is counter-posted (Floor -> Stores, reversal_ref = original ledger id). Refused when the department no longer holds the
 *            material (consumed, returned or moved). Nothing is edited or deleted.
 * Consumption stays with verified Resin Production entries; unused material comes back through Material Inward > Department Return.
 * The earlier MIS-… issues (RM_Issues) are untouched and still readable. ES5 only.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMIS = VGS.RMIS || {};
VGS.RMIS.PURPOSES = ['Regular Production', 'Sample Production', 'Replacement', 'Maintenance', 'Other'];
VGS.RMIS.MAX_ROWS = 40;
VGS.RMIS.BACKDATE_DAYS = 7;

VGS.modules = VGS.modules || [];
VGS.modules.push(function (reg) {
  var N = VGS.RMIS, I = VGS.RMIN, X = VGS.RMX, R = VGS.RM;
  var U = function () { return VGS.util; };
  var T = function (ctx, n) { return ctx.repo.t(n); };
  var S = function (v, n) { return U().str(v, n); };
  var fix = function (n) { return VGS.calc.fix(n); };
  var nz = function (v) { var n = Number(v); return n === n ? n : 0; };
  function ev(action, id, field, from, to, reason) { return X.audit(action, 'Issue', id, field, from, to, reason); }
  function ensureTabs(ctx) { if (VGS.sales && VGS.sales.ensureCols) VGS.sales.ensureCols(ctx); }
  function canCorrect(user) { return !!(VGS.ACC && VGS.ACC.allowed(user, 'rm.is.correct')); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  function unitOf(m, ledger) { if (m.base_unit) return m.base_unit; var i; for (i = ledger.length - 1; i >= 0; i--) if (ledger[i].rm_id === m.rm_id && ledger[i].unit) return ledger[i].unit; return ''; }
  function specOf(m) { var s = S(m.specification || m.grade || '', 160), g = nz(m.gsm); if (g > 0 && !/gsm/i.test(s)) s = (s ? s + ' · ' : '') + g + ' GSM'; return s; }
  function nameOf(m) { return m.material_name || m.rm_type || m.grade || m.rm_id; }
  function codeOf(m) { return m.material_code || m.rm_id; }
  function qtySum(items) { var by = {}, order = [], i; for (i = 0; i < items.length; i++) { var u = items[i].unit; if (by[u] === undefined) { by[u] = 0; order.push(u); } by[u] = fix(by[u] + nz(items[i].quantity)); } return order.map(function (u) { return by[u] + ' ' + u; }).join('; '); }
  function summary(items) { var names = []; items.forEach(function (i) { var n = i.material_name + (i.specification ? ' (' + i.specification + ')' : ''); if (names.indexOf(n) < 0) names.push(n); }); var s = names.join(', '); return s.length > 180 ? s.slice(0, 177) + '…' : s; }

  /** Usable Store lots of one material and unit (Stores only, never Quarantine), oldest first. Copies, so callers may consume them. */
  function storeLots(bal, rmId, unit) {
    var out = [];
    Object.keys(bal).forEach(function (k) { var b = bal[k]; if (b.loc === R.LOCS.STORES && b.rm_id === rmId && b.unit === unit && b.qty > 1e-9) out.push({ lot_key: b.lot_key, batch_no: b.batch_no, package_type: b.package_type, qty: b.qty, packages: b.packages }); });
    out.sort(function (a, b) { return a.lot_key < b.lot_key ? -1 : a.lot_key > b.lot_key ? 1 : 0; });
    return out;
  }

  /** Writes the ledger rows from the allocation stored on each item. Idempotent by movement_key. */
  function post(ctx, user, h) {
    var items = T(ctx, 'RM_Issue_Items').all().filter(function (i) { return i.issue_internal_id === h.issue_internal_id; }), moves = [];
    items.forEach(function (i) {
      var alloc = []; try { alloc = JSON.parse(i.alloc_json || '[]'); } catch (e) { alloc = []; }
      alloc.forEach(function (a, n) {
        moves.push({ effective_date: h.issue_date, movement_key: i.issue_item_id + ':' + (n + 1), movement_type: 'ISSUE', doc_type: 'Material Issue', doc_id: h.issue_number, line_id: i.issue_item_id, rm_id: i.material_id, lot_key: a.lot_key, batch_no: a.batch_no,
          package_type: a.package_type, unit: i.unit, from_loc: R.LOCS.STORES, to_loc: R.locFloor(h.department_id), packages: a.packages || 0, qty: a.qty, stock_status: 'On Floor',
          note: 'Issued to ' + h.department_id + (h.issue_purpose ? ' · ' + h.issue_purpose : '') + (h.reference_number ? ' · ref ' + h.reference_number : '') });
      });
    });
    var n = X.post(ctx, user, moves), led = X.ledger(ctx), tbl = T(ctx, 'RM_Issue_Items');
    items.forEach(function (i) {
      var ids = led.filter(function (r) { return r.line_id === i.issue_item_id && r.movement_type !== 'REVERSAL'; }).map(function (r) { return r.ledger_id; }).join(', ');
      if (ids && ids !== i.ledger_ref) tbl.save('issue_item_id', Object.assign({}, i, { ledger_ref: ids }));
    });
    return n;
  }

  function view(h, items) {
    return { issue_internal_id: h.issue_internal_id, issue_number: h.issue_number, issue_date: h.issue_date, department_id: h.department_id, issue_purpose: h.issue_purpose, other_purpose_text: h.other_purpose_text,
      reference_number: h.reference_number, status: h.status, created_by: h.created_by, created_by_email: h.created_by_email, created_at: h.created_at, reversed_by: h.reversed_by, reversed_at: h.reversed_at, reversal_reason: h.reversal_reason,
      total_items: nz(h.total_items), material_summary: h.material_summary, qty_summary: h.qty_summary, legacy: false, material_ids: items.map(function (i) { return i.material_id; }) };
  }

  reg('rm.is.meta', false, function (ctx, user) {
    ensureTabs(ctx); if (VGS.RMM && VGS.RMM.ensure) VGS.RMM.ensure(ctx);
    var led = X.ledger(ctx), bal = R.balances(led), avail = {};
    Object.keys(bal).forEach(function (k) { var b = bal[k]; if (b.loc === R.LOCS.STORES && b.qty > 1e-9) avail[b.rm_id] = fix((avail[b.rm_id] || 0) + b.qty); });
    var mats = T(ctx, 'RM_Master').all().filter(function (m) { return m.status === 'Active'; }).map(function (m) {
      var u = unitOf(m, led); return { rm_id: m.rm_id, code: codeOf(m), name: nameOf(m), category: m.rm_type, specification: specOf(m), unit: u, whole: I.WHOLE_UNITS.indexOf(u) >= 0, available: avail[m.rm_id] || 0 };
    }).sort(function (a, b) { return a.code < b.code ? -1 : 1; });
    return { today: X.today(ctx), departments: X.departments(ctx), purposes: N.PURPOSES, materials: mats, can_correct: canCorrect(user), backdate_days: N.BACKDATE_DAYS };
  });

  reg('rm.is.create', false, function (ctx, user, p) {
    ensureTabs(ctx); if (VGS.RMM && VGS.RMM.ensure) VGS.RMM.ensure(ctx);
    var h = p.header || {}, errs = [], e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx);
    var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
    var date = S(h.issue_date, 10), dept = S(h.department, 40), purpose = S(h.issue_purpose, 40), other = S(h.other_purpose_text, 120), ref = S(h.reference_number, 60), raw = Array.isArray(p.lines) ? p.lines : [];
    if (!U().isDate(date)) e('issue_date', 'Enter the issue date.');
    else if (date > today) e('issue_date', 'The issue date cannot be in the future.');
    else if (daysBetween(date, today) > N.BACKDATE_DAYS && !canCorrect(user)) e('issue_date', 'Dates older than ' + N.BACKDATE_DAYS + ' days need the Authorized Corrections permission.');
    if (!dept) e('department', 'Select the department.');
    if (purpose && N.PURPOSES.indexOf(purpose) < 0) e('issue_purpose', 'Select a purpose from the list, or leave it blank.');
    if (purpose !== 'Other') other = '';
    if (!raw.length) e('lines', 'Add at least one material.'); else if (raw.length > N.MAX_ROWS) e('lines', 'At most ' + N.MAX_ROWS + ' rows in one issue.');
    _checkErrs(errs);
    return ctx.lock.run(function () {
      var hdr = T(ctx, 'RM_Issue_Header'), dup = hdr.all().filter(function (x) { return x.request_id === rid; })[0];
      if (dup) { post(ctx, user, dup); return { issue_number: dup.issue_number, replayed: true }; }
      if (X.departments(ctx).indexOf(dept) < 0) _fieldErr('department', 'Select a department from the list.');
      var mats = X.mats(ctx), led = X.ledger(ctx), bal = R.balances(led), pools = {}, rows = [];
      raw.forEach(function (l, i) {
        var pth = 'lines[' + i + ']', id = S(l.material_id, 20), m = mats[id], q, unit;
        if (!m) { e(pth + '.material_id', 'Select the material.'); return; }
        if (m.status !== 'Active') { e(pth + '.material_id', nameOf(m) + ' is not active, so it cannot be issued.'); return; }
        unit = unitOf(m, led); if (!unit) { e(pth + '.material_id', 'The unit of ' + nameOf(m) + ' is not set. Set it in RM & Supplier Master first.'); return; }
        q = Number(l.quantity);
        if (l.quantity === '' || l.quantity === null || l.quantity === undefined || q !== q) { e(pth + '.quantity', 'Enter the quantity.'); return; }
        if (!(q > 0)) { e(pth + '.quantity', 'Quantity must be more than zero.'); return; }
        if (q > R.MAX_QTY) { e(pth + '.quantity', 'That quantity is too large.'); return; }
        if (I.WHOLE_UNITS.indexOf(unit) >= 0 ? Math.floor(q) !== q : Math.abs(q * 1000 - Math.round(q * 1000)) > 1e-6) { e(pth + '.quantity', I.WHOLE_UNITS.indexOf(unit) >= 0 ? unit + ' is counted in whole numbers.' : 'At most 3 decimal places.'); return; }
        q = fix(q);
        // repeated rows of one material draw from the same pool, so the total over all rows is what is checked against usable Store stock
        var key = id + '|' + unit, pool = pools[key] || (pools[key] = storeLots(bal, id, unit)), have = fix(pool.reduce(function (s, b) { return s + b.qty; }, 0));
        if (q > have + 1e-9) { e(pth + '.quantity', 'Only ' + have + ' ' + unit + ' is available in Store' + (raw.some(function (o, j) { return j < i && S(o.material_id, 20) === id; }) ? ' after the earlier rows of this material' : '') + '.'); return; }
        var left = q, alloc = [];
        pool.forEach(function (b) { if (left <= 1e-9 || b.qty <= 1e-9) return; var take = Math.min(left, b.qty), whole = take >= b.qty - 1e-9; left = fix(left - take); alloc.push({ lot_key: b.lot_key, batch_no: b.batch_no, package_type: b.package_type, qty: fix(take), packages: whole ? b.packages : 0 }); b.qty = fix(b.qty - take); b.packages = 0; });
        rows.push({ m: m, unit: unit, qty: q, alloc: alloc });
      });
      _checkErrs(errs);
      var now = ctx.now(), nid = X.idn(ctx, 'RMISSV', 'RM-ISS', true), number = nid.id, internal = 'ISS-' + nid.year + '-' + U().pad4(nid.seq);
      var items = rows.map(function (r, i) { return { issue_item_id: number + '-' + ('0' + (i + 1)).slice(-2), issue_internal_id: internal, issue_number: number, line_seq: i + 1, material_id: r.m.rm_id, variant_id: r.m.rm_id, material_code: codeOf(r.m),
        material_name: nameOf(r.m), specification: specOf(r.m), quantity: r.qty, unit: r.unit, ledger_ref: '', alloc_json: JSON.stringify(r.alloc) }; });
      var head = { issue_internal_id: internal, issue_number: number, seq: nid.seq, year: nid.year, issue_date: date, department_id: dept, issue_purpose: purpose, other_purpose_text: other, reference_number: ref, status: 'Posted',
        created_by_email: user.email || '', created_by: user.name, created_at: now, reversed_by: '', reversed_at: '', reversal_reason: '', line_count: items.length, total_items: items.length, material_summary: summary(items), qty_summary: qtySum(items), version: 1, request_id: rid };
      T(ctx, 'RM_Issue_Items').insert(items);   // 1. detail rows
      hdr.insert([head]);                        // 2. header = commit point
      post(ctx, user, head);                     // 3. stock ledger (idempotent; replayed by request id on retry)
      VGS.audit(ctx, user, [ev('ISSUE_POST', number, 'issue', '', 'Store → ' + dept + (purpose ? ' · ' + purpose + (other ? ' (' + other + ')' : '') : '') + ' · ' + items.map(function (i) { return i.material_code + ' ' + i.quantity + ' ' + i.unit; }).join('; ') + ' · by ' + (user.email || user.name) + (ref ? ' · ref ' + ref : '') + ' · dated ' + date, '')]);
      return { issue_number: number };
    });
  });

  reg('rm.is.list', false, function (ctx) {
    var by = {}; T(ctx, 'RM_Issue_Items').all().forEach(function (i) { (by[i.issue_internal_id] = by[i.issue_internal_id] || []).push(i); });
    var rows = T(ctx, 'RM_Issue_Header').all().map(function (h) { return view(h, by[h.issue_internal_id] || []); });
    var lines = {}; T(ctx, 'RM_Issue_Lines').all().forEach(function (l) { (lines[l.issue_id] = lines[l.issue_id] || []).push(l.rm_id); });
    T(ctx, 'RM_Issues').all().forEach(function (o) {
      rows.push({ issue_internal_id: o.issue_id, issue_number: o.issue_id, issue_date: o.issue_date, department_id: o.department, issue_purpose: o.purpose || '', other_purpose_text: '', reference_number: o.batch_id || '', status: o.issue_status === 'Cancelled' ? 'Cancelled' : (o.issue_status === 'Issued' ? 'Posted' : o.issue_status),
        created_by: o.created_by, created_by_email: '', created_at: o.created_at, reversed_by: '', reversed_at: '', reversal_reason: o.cancel_reason || '', total_items: nz(o.line_count), material_summary: o.material_summary, qty_summary: o.qty_summary, legacy: true, material_ids: lines[o.issue_id] || [] });
    });
    rows.sort(function (a, b) { return a.issue_date < b.issue_date ? 1 : a.issue_date > b.issue_date ? -1 : (a.created_at < b.created_at ? 1 : -1); });
    return { issues: rows };
  });

  reg('rm.is.get', false, function (ctx, user, p) {
    var h = T(ctx, 'RM_Issue_Header').all().filter(function (x) { return x.issue_number === S(p.issue_number, 40); })[0];
    if (!h) throw VGS.Err('NOT_FOUND', 'Issue not found.');
    var items = T(ctx, 'RM_Issue_Items').all().filter(function (i) { return i.issue_internal_id === h.issue_internal_id; }).sort(function (a, b) { return a.line_seq - b.line_seq; });
    var led = X.ledger(ctx).filter(function (r) { return r.doc_id === h.issue_number; }), aud = T(ctx, 'Audit_Log').all().filter(function (r) { return r.ref_id === h.issue_number; }).slice(-100).reverse();
    return { issue: view(h, items), items: items.map(function (i) { return { issue_item_id: i.issue_item_id, material_code: i.material_code, material_name: i.material_name, specification: i.specification, quantity: nz(i.quantity), unit: i.unit, ledger_ref: i.ledger_ref }; }),
      ledger: led.map(function (r) { return { ledger_id: r.ledger_id, timestamp: r.timestamp, movement_type: r.movement_type, from_loc: r.from_loc, to_loc: r.to_loc, qty: nz(r.qty), unit: r.unit, user_name: r.user_name, reversal_ref: r.reversal_ref }; }), audit: aud };
  });

  reg('rm.is.reverse', false, function (ctx, user, p) {
    var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
    return ctx.lock.run(function () {
      var tbl = T(ctx, 'RM_Issue_Header'), h = tbl.all().filter(function (x) { return x.issue_number === S(p.issue_number, 40); })[0];
      if (!h) throw VGS.Err('NOT_FOUND', 'Issue not found.');
      if (h.status !== 'Posted') throw VGS.Err('VALIDATION', 'This issue is already reversed.');
      post(ctx, user, h);
      var n;
      try { n = X.reverseDoc(ctx, user, h.issue_number, 'Material Issue', 'Reversed: ' + reason); }
      catch (err) { if (err && err.code === 'VALIDATION') throw VGS.Err('VALIDATION', 'This issue cannot be reversed because the ' + h.department_id + ' department no longer holds all of it (consumed, returned or moved). ' + err.message); throw err; }
      tbl.save('issue_internal_id', Object.assign({}, h, { status: 'Reversed', reversed_by: user.email || user.name, reversed_at: ctx.now(), reversal_reason: reason, version: nz(h.version) + 1 }));
      VGS.audit(ctx, user, [ev('ISSUE_REVERSE', h.issue_number, 'status', 'Posted', 'Reversed', reason + ' · ' + n + ' ledger row(s) counter-posted · by ' + (user.email || user.name))]);
      return { reversed_rows: n };
    });
  });

  reg('rm.is.export', false, function (ctx, user, p) {
    return ctx.lock.run(function () { VGS.audit(ctx, user, [ev('ISSUE_EXPORT', 'register', 'export', '', S(p.summary, 200) || 'Issue Register', '')]); return { ok: true }; });
  });
  reg('rm.is.correct', false, function () { return { ok: true }; });
});
