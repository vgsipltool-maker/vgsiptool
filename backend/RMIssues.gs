/**
 * VGSIPL Raw Material — RMIssues.gs
 * Material Issue: Stores -> department, with flexible Sales-order allocation and the specification check.
 *
 *   Material Issue -> Department -> Production Batch -> many Sales Orders
 *
 * Stock moves ONCE, when the issue is confirmed (Stores -> Floor:<department>). Linking, changing or removing Sales orders later only changes
 * allocation records and the verification state; it never touches stock. Issued is not consumed: consumption will come from the future DPR.
 *
 * Issue status:   Issued (stock moved) | Awaiting Approval (specification hold, stock NOT moved yet) | Cancelled (stock reversed)
 * Allocation:     Pending Order Allocation | Allocated | Allocation On Hold | General Issue
 * Verification:   Not yet checked | Verified | Overridden by <name> | Mismatch – on hold | Manual verification required | Batch conflict – on hold | Not applicable
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};

(function () {
  var X = VGS.RMX, U = function () { return VGS.util; };

  X.issueLines = function (ctx, id) { return X.T(ctx, 'RM_Issue_Lines').all().filter(function (l) { return l.issue_id === id; }).sort(function (a, b) { return a.line_seq - b.line_seq; }); };
  X.issueAllocs = function (ctx, id, activeOnly) { return X.T(ctx, 'RM_Issue_Order_Allocations').all().filter(function (a) { return a.issue_id === id && (!activeOnly || a.status === 'Active'); }); };

  /** Stock moves for a confirmed issue (Stores -> department floor). Idempotent by movement_key. */
  X.postIssue = function (ctx, user, issue) {
    var R = VGS.RM, moves = X.issueLines(ctx, issue.issue_id).map(function (l) {
      return { effective_date: issue.issue_date, movement_key: l.line_id + ':OUT', movement_type: 'ISSUE', doc_type: 'Issue', doc_id: issue.issue_id, line_id: l.line_id, rm_id: l.rm_id, lot_key: l.lot_key, batch_no: l.batch_no, package_type: l.package_type,
        unit: l.unit, from_loc: R.LOCS.STORES, to_loc: R.locFloor(issue.department), packages: l.packages, qty: l.total_qty, note: 'Issued to ' + issue.department + (issue.batch_id ? ' · batch ' + issue.batch_id : '') };
    });
    return X.post(ctx, user, moves);
  };

  /** Validates and prices raw issue lines against what Stores really holds. Pushes problems to errs; returns the clean lines. */
  X.resolveIssueLines = function (ctx, raw, errs, ignoreStock) {
    var R = VGS.RM, mats = X.mats(ctx), bal = VGS.RM.balances(X.ledger(ctx)), lines = [], need = {}, S = U().str;
    if (!raw.length) X.err(errs, 'lines', 'Add at least one material line.');
    else if (raw.length > R.MAX_LINES) X.err(errs, 'lines', 'At most ' + R.MAX_LINES + ' lines in one issue.');
    raw.forEach(function (l, i) {
      var pth = 'lines[' + i + ']', m = mats[S(l.rm_id, 20)], batch = S(l.batch_no, 60), ptype = S(l.package_type, 20), unit = S(l.unit, 20), n0 = errs.length;
      if (!m) { X.err(errs, pth + '.rm_id', 'Select the material.'); return; }
      if (m.status !== 'Active') X.err(errs, pth + '.rm_id', m.grade + ' is inactive and cannot be issued.');
      if (!batch) X.err(errs, pth + '.batch_no', 'Select the batch / lot.');
      if (R.PACKAGES.indexOf(ptype) < 0) X.err(errs, pth + '.package_type', 'Select the packaging type.');
      if (R.UNITS.indexOf(unit) < 0) X.err(errs, pth + '.unit', 'Select the unit.');
      var pkg = VGS.RM.whole(l.packages), qpp = VGS.RM.num(l.qty_per_package), loose = (l.loose_qty === '' || l.loose_qty === undefined || l.loose_qty === null) ? 0 : VGS.RM.num(l.loose_qty);
      if (!(pkg >= 0 && pkg <= R.MAX_PACKAGES)) X.err(errs, pth + '.packages', 'Enter the number of packages (0 if you are issuing only loose material).');
      else if (pkg > 0 && !(qpp > 0 && qpp <= R.MAX_QTY)) X.err(errs, pth + '.qty_per_package', 'Enter the quantity in each package.');
      if (!(loose >= 0 && loose <= R.MAX_QTY)) X.err(errs, pth + '.loose_qty', 'Enter a valid loose quantity.');
      if (errs.length > n0) return;
      if (!(pkg > 0)) qpp = 0;
      var total = VGS.RM.lineTotal(pkg, qpp, loose);
      if (!(total > 0)) { X.err(errs, pth + '.packages', 'The total quantity must be more than zero.'); return; }
      var lotKey = VGS.RM.lotKey(m.rm_id, batch, unit, ptype), stores = VGS.RM.at(bal, lotKey, R.LOCS.STORES), q = need[lotKey] || (need[lotKey] = { qty: 0, packages: 0 });
      q.qty = VGS.calc.fix(q.qty + total); q.packages += pkg;
      if (!ignoreStock) {
        if (stores.qty <= 0 && stores.packages <= 0) X.err(errs, pth + '.batch_no', 'There is no accepted stock of ' + m.grade + ' lot "' + batch + '" (' + ptype + ', ' + unit + ') in Stores. Quarantined or rejected material cannot be issued.');
        else if (q.qty > stores.qty + 1e-9) X.err(errs, pth + '.packages', 'Stores holds only ' + stores.qty + ' ' + unit + ' of ' + m.grade + ' lot "' + batch + '"; this issue needs ' + q.qty + '.');
        else if (q.packages > stores.packages + 1e-9) X.err(errs, pth + '.packages', 'Stores holds only ' + stores.packages + ' ' + ptype + '(s) of this lot; this issue needs ' + q.packages + '.');
      }
      lines.push({ rm_id: m.rm_id, rm_type: m.rm_type, grade: m.grade, batch_no: batch, lot_key: lotKey, package_type: ptype, packages: pkg, qty_per_package: qpp, loose_qty: loose, unit: unit, total_qty: total });
    });
    return lines;
  };

  /** Validates raw allocation inputs against live Sales data (read-only). Returns clean rows (no ids yet) and non-blocking warnings. */
  X.resolveAllocs = function (ctx, raw, errs, excludeIssue, warnings) {
    var R = VGS.RM, orders = X.salesOrders(ctx, excludeIssue), byId = {}, seen = {}, out = [], S = U().str;
    orders.forEach(function (o) { byId[o.order_id] = o; });
    if (raw.length > R.MAX_ALLOCS) X.err(errs, 'allocations', 'At most ' + R.MAX_ALLOCS + ' order lines per issue.');
    raw.forEach(function (a, i) {
      var pth = 'allocations[' + i + ']', o = byId[S(a.order_id, 40)], n0 = errs.length;
      if (!o) {
        var head = X.T(ctx, 'Sales_Orders').all().filter(function (x) { return x.order_id === S(a.order_id, 40); })[0];
        X.err(errs, pth + '.order_id', head ? head.order_id + ' is ' + head.status + '. Material can be planned only for orders that have been sent to production and are not dispatched or cancelled.' : 'Select a sales order.'); return;
      }
      var m = o.models.filter(function (x) { return x.model_line_id === S(a.model_line_id, 60); })[0];
      if (!m) { X.err(errs, pth + '.model_line_id', 'Select the model of ' + o.order_id + '.'); return; }
      if (seen[m.model_line_id]) { X.err(errs, pth + '.model_line_id', o.order_id + ' · ' + m.model_name + ' is already on this issue.'); return; }
      seen[m.model_line_id] = 1;
      var cbm = VGS.RM.num(a.planned_cbm);
      if (!(cbm > 0 && cbm <= 1e7)) { X.err(errs, pth + '.planned_cbm', 'Enter the planned production quantity in CBM.'); return; }
      if (errs.length > n0) return;
      if (warnings && cbm > m.balance_cbm + 1e-9) warnings.push(o.order_id + ' · ' + m.model_name + ': ' + cbm + ' CBM planned here plus ' + m.planned_cbm + ' CBM already planned exceeds the ' + m.total_cbm + ' CBM ordered.');
      out.push({ order_id: o.order_id, model_line_id: m.model_line_id, customer_id: o.customer_id, customer_name: o.customer_name, model_name: m.model_name, resin_type: m.resin_type, color: m.color, planned_cbm: cbm, ordered_cbm: m.total_cbm });
    });
    return out;
  };

  /** Runs the specification check for an issue's lines and allocations, including the other issues of the same production batch. */
  X.evaluate = function (ctx, issueId, batchId, lines, allocs) {
    var peers = [];
    if (batchId) {
      var live = {}; X.T(ctx, 'RM_Issues').all().forEach(function (i) { if (i.issue_status !== 'Cancelled') live[i.issue_id] = 1; });
      peers = X.T(ctx, 'RM_Issue_Order_Allocations').all().filter(function (a) { return a.status === 'Active' && a.batch_id === batchId && a.issue_id !== issueId && live[a.issue_id]; });
    }
    return VGS.RM.evaluate(allocs, peers, lines, X.T(ctx, 'RM_Specification_Rules').all(), X.mats(ctx));
  };

  /** Verification and allocation status from the current facts (never stored independently of them). */
  X.stateOf = function (ctx, issue, lines, allocs) {
    if (issue.alloc_mode === 'General') return { verification: 'Not applicable', alloc_status: 'General Issue', clean: true, ev: null, approval: null };
    if (!allocs.length) return { verification: 'Not yet checked', alloc_status: 'Pending Order Allocation', clean: true, ev: null, approval: null };
    var ev = X.evaluate(ctx, issue.issue_id, issue.batch_id, lines, allocs);
    if (ev.status === 'Verified') return { verification: 'Verified', alloc_status: 'Allocated', clean: true, ev: ev, approval: null };
    var appr = X.T(ctx, 'RM_Issue_Approvals').all().filter(function (a) { return a.issue_id === issue.issue_id && a.status === 'Active' && a.findings_sig === ev.sig; })[0];
    if (appr) return { verification: 'Overridden by ' + appr.approver_name, alloc_status: 'Allocated', clean: true, ev: ev, approval: appr };
    return { verification: { Mismatch: 'Mismatch – on hold', Missing: 'Manual verification required', Conflict: 'Batch conflict – on hold' }[ev.status], alloc_status: 'Allocation On Hold', clean: false, ev: ev, approval: null };
  };
  X.findingsText = function (ev) { return ev.findings.map(function (f) { return f.kind + ': ' + f.reason; }).join(' | ').slice(0, 900); };
  X.applyState = function (issue, st, allocs) {
    issue.verification = st.verification; issue.alloc_status = st.alloc_status; issue.findings_sig = st.ev ? st.ev.sig : '';
    var orders = []; allocs.forEach(function (a) { if (orders.indexOf(a.order_id) < 0) orders.push(a.order_id); });
    issue.linked_orders = orders.join(', '); issue.planned_cbm = X.fixSum(allocs.map(function (a) { return a.planned_cbm; }));
    return issue;
  };
  X.issueSummary = function (lines) { return { line_count: lines.length, total_packages: X.fixSum(lines.map(function (l) { return l.packages; })), material_summary: X.matSummary(lines), qty_summary: X.qtySummary(lines) }; };
  X.getIssue = function (ctx, id) { var i = X.T(ctx, 'RM_Issues').all().filter(function (x) { return x.issue_id === id; })[0]; if (!i) throw VGS.Err('NOT_FOUND', 'Material issue not found.'); return i; };
  X.stockErrors = function (ctx, lines) { var errs = []; var raw = lines.map(function (l) { return { rm_id: l.rm_id, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, packages: l.packages, qty_per_package: l.qty_per_package, loose_qty: l.loose_qty }; }); X.resolveIssueLines(ctx, raw, errs); return errs; };

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    var R = VGS.RM, S = function (v, n) { return U().str(v, n); };

    function parseHeader(h, ctx, errs) {
      var e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx);
      var date = S(h.issue_date, 10);
      if (!U().isDate(date)) e('issue_date', 'Enter the issue date.'); else if (date > today) e('issue_date', 'The issue date cannot be in the future.');
      if (!S(h.department, 40)) e('department', 'Select the receiving department.');
      if (S(h.issued_by, 120).length < 2) e('issued_by', 'Enter who issued the material.');
      if (S(h.received_by, 120) && S(h.received_by, 120).length < 2) e('received_by', 'Enter the name of the person who received the material, or leave it empty.');
      return { issue_date: date, department: S(h.department, 40), production_line: S(h.production_line, 80), batch_id: S(h.batch_id, 60), shift_ref: S(h.shift_ref, 60), purpose: S(h.purpose, 300),
        issued_by: S(h.issued_by, 120), received_by: S(h.received_by, 120), remarks: S(h.remarks, 1000) };
    }

    reg('rm.issues.list', false, function (ctx) {
      var rows = X.T(ctx, 'RM_Issues').all().sort(function (a, b) { return a.issue_id < b.issue_id ? 1 : -1; });
      var live = rows.filter(function (r) { return r.issue_status !== 'Cancelled'; });
      return { issues: rows, stats: { total: live.length, pending: live.filter(function (r) { return r.alloc_status === 'Pending Order Allocation'; }).length,
        on_hold: live.filter(function (r) { return r.issue_status === 'Awaiting Approval' || r.alloc_status === 'Allocation On Hold'; }).length,
        packages: X.fixSum(live.filter(function (r) { return r.issue_status === 'Issued'; }).map(function (r) { return r.total_packages; })) } };
    });

    reg('rm.issues.get', false, function (ctx, user, p) {
      var i = X.getIssue(ctx, p.issue_id), lines = X.issueLines(ctx, i.issue_id), all = X.issueAllocs(ctx, i.issue_id), act = all.filter(function (a) { return a.status === 'Active'; });
      var st = i.issue_status === 'Cancelled' ? { ev: null, approval: null, clean: true } : X.stateOf(ctx, i, lines, act);
      var posted = {}; X.T(ctx, 'RM_Inwards').all().forEach(function (h) { if (h.status === 'Posted' && h.source === 'Return' && h.issue_id === i.issue_id) posted[h.inward_id] = h; });
      var returns = X.T(ctx, 'RM_Inward_Lines').all().filter(function (l) { return posted[l.inward_id]; });
      var bal = VGS.RM.balances(X.ledger(ctx)), lot = {};
      var lineRows = lines.map(function (l) {
        var r = returns.filter(function (x) { return x.issue_line_id === l.line_id; }), rq = X.fixSum(r.map(function (x) { return x.total_qty; })), rp = X.fixSum(r.map(function (x) { return x.packages; }));
        var fl = VGS.RM.at(bal, l.lot_key, VGS.RM.locFloor(i.department));
        return Object.assign({}, l, { returned_qty: rq, returned_packages: rp, remaining_qty: VGS.calc.fix(l.total_qty - rq), remaining_packages: l.packages - rp, floor_qty: fl.qty, floor_packages: fl.packages });
      });
      // the production batch this issue belongs to: every issue and every order planned under the same batch id
      var batchIssues = X.T(ctx, 'RM_Issues').all().filter(function (x) { return x.batch_id === i.batch_id && x.issue_status !== 'Cancelled'; });
      var live = {}; batchIssues.forEach(function (x) { live[x.issue_id] = 1; });
      var bAllocs = X.T(ctx, 'RM_Issue_Order_Allocations').all().filter(function (a) { return a.status === 'Active' && live[a.issue_id]; }).filter(function (a) { return a.batch_id === i.batch_id; });
      var grouped = {}; bAllocs.forEach(function (a) { var g = grouped[a.model_line_id] || (grouped[a.model_line_id] = { order_id: a.order_id, customer_name: a.customer_name, model_name: a.model_name, ordered_cbm: a.ordered_cbm, planned_cbm: 0, issues: [] });
        g.planned_cbm = VGS.calc.fix(g.planned_cbm + a.planned_cbm); if (g.issues.indexOf(a.issue_id) < 0) g.issues.push(a.issue_id); });
      var approvals = X.T(ctx, 'RM_Issue_Approvals').all().filter(function (a) { return a.issue_id === i.issue_id; });
      return { issue: i, lines: lineRows, allocations: all, findings: st.ev ? st.ev.findings : [], findings_sig: st.ev ? st.ev.sig : '', clean: st.clean, approvals: approvals, ledger: X.ledger(ctx).filter(function (r) { return r.doc_id === i.issue_id; }),
        returns: Object.keys(posted).map(function (k) { return posted[k]; }),
        batch: { batch_id: i.batch_id, issues: batchIssues.map(function (x) { return { issue_id: x.issue_id, department: x.department, shift_ref: x.shift_ref, issue_date: x.issue_date, issue_status: x.issue_status, qty_summary: x.qty_summary }; }),
          orders: Object.keys(grouped).map(function (k) { var g = grouped[k]; g.produced_cbm = 0; g.balance_cbm = g.planned_cbm; return g; }), total_planned_cbm: X.fixSum(bAllocs.map(function (a) { return a.planned_cbm; })) } };
    });

    reg('rm.issues.returnable', false, function (ctx, user, p) {
      var i = X.getIssue(ctx, S(p.issue_id, 30).toUpperCase());
      if (i.issue_status !== 'Issued') throw VGS.Err('VALIDATION', 'This issue is ' + i.issue_status + '. Material was not handed to the department, so nothing can be returned against it.');
      var lines = X.issueLines(ctx, i.issue_id), posted = {}; X.T(ctx, 'RM_Inwards').all().forEach(function (h) { if (h.status === 'Posted' && h.source === 'Return' && h.issue_id === i.issue_id) posted[h.inward_id] = 1; });
      var returns = X.T(ctx, 'RM_Inward_Lines').all().filter(function (l) { return posted[l.inward_id]; }), bal = VGS.RM.balances(X.ledger(ctx));
      return { issue: { issue_id: i.issue_id, department: i.department, batch_id: i.batch_id, issue_date: i.issue_date }, lines: lines.map(function (l) {
        var r = returns.filter(function (x) { return x.issue_line_id === l.line_id; }), rq = X.fixSum(r.map(function (x) { return x.total_qty; })), rp = X.fixSum(r.map(function (x) { return x.packages; })), fl = VGS.RM.at(bal, l.lot_key, VGS.RM.locFloor(i.department));
        return { line_id: l.line_id, rm_id: l.rm_id, rm_type: l.rm_type, grade: l.grade, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, qty_per_package: l.qty_per_package,
          issued_packages: l.packages, issued_qty: l.total_qty, returned_packages: rp, returned_qty: rq, floor_packages: fl.packages, floor_qty: fl.qty,
          remaining_qty: Math.max(0, Math.min(VGS.calc.fix(l.total_qty - rq), fl.qty)), remaining_packages: Math.max(0, Math.min(l.packages - rp, fl.packages)) };
      }) };
    });

    /** Dry run used by the form: what the check would say now, without saving anything. */
    reg('rm.issues.check', false, function (ctx, user, p) {
      var errs = [], warnings = [], lines = X.resolveIssueLines(ctx, Array.isArray(p.lines) ? p.lines : [], errs, p.ignore_stock);
      var aerrs = [], allocs = X.resolveAllocs(ctx, Array.isArray(p.allocations) ? p.allocations : [], aerrs, S(p.issue_id, 30), warnings);
      var ev = lines.length && allocs.length ? X.evaluate(ctx, S(p.issue_id, 30), S(p.batch_id, 60), lines, allocs) : null;
      return { findings: ev ? ev.findings : [], status: ev ? ev.status : 'Not checked', sig: ev ? ev.sig : '', line_errors: errs, allocation_errors: aerrs, warnings: warnings };
    });

    reg('rm.issues.create', false, function (ctx, user, p) {
      var errs = [], h = parseHeader(p.header || {}, ctx, errs), mode = p.mode === 'Now' ? 'Now' : p.mode === 'General' ? 'General' : 'Later', rid = S(p.request_id, 80), reason = S(p.general_reason, 500);
      if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
      if (mode === 'General' && reason.length < 3) X.err(errs, 'general_reason', 'A reason is mandatory for a general department issue (maintenance, trial, other).');
      var rawAllocs = Array.isArray(p.allocations) ? p.allocations : [];
      if (mode === 'Now' && !rawAllocs.length) X.err(errs, 'allocations', 'Link at least one sales order, or choose "Allocate orders later".');
      if (mode !== 'Now' && rawAllocs.length) X.err(errs, 'allocations', 'Sales orders are linked only in the "Link orders now" mode.');
      _checkErrs(errs);
      return ctx.lock.run(function () {
        var tblH = X.T(ctx, 'RM_Issues'), dup = tblH.all().filter(function (x) { return x.request_id === rid; })[0];
        if (dup) { if (dup.issue_status === 'Issued') X.postIssue(ctx, user, dup); return { issue_id: dup.issue_id, issue_status: dup.issue_status, verification: dup.verification, replayed: true }; }
        if (X.departments(ctx).indexOf(h.department) < 0) _fieldErr('department', 'Select a department from the list.');
        var warnings = [], lines = X.resolveIssueLines(ctx, Array.isArray(p.lines) ? p.lines : [], errs), allocs = mode === 'Now' ? X.resolveAllocs(ctx, rawAllocs, errs, '', warnings) : [];
        _checkErrs(errs);
        var now = ctx.now(), nid = X.idn(ctx, 'RMIS', 'MIS', true), id = nid.id, batch = h.batch_id || id;
        var lrows = lines.map(function (l, i) { return Object.assign({ line_id: id + '-' + ('0' + (i + 1)).slice(-2), issue_id: id, line_seq: i + 1 }, l); });
        var arows = allocs.map(function (a, i) { return Object.assign({ alloc_id: id + '-A' + ('0' + (i + 1)).slice(-2), issue_id: id, batch_id: batch, status: 'Active', added_at: now, added_by: user.name, removed_at: '', removed_by: '', remove_reason: '' }, a); });
        var head = Object.assign({ issue_id: id, seq: nid.seq, year: nid.year, alloc_mode: mode, general_reason: mode === 'General' ? reason : '', issue_status: 'Issued', alloc_status: '', verification: '', findings_sig: '', linked_orders: '', planned_cbm: 0,
          cancel_reason: '', version: 1, request_id: rid, created_at: now, created_by: user.name, created_by_id: user.user_id, updated_at: now, updated_by: user.name }, h, X.issueSummary(lrows));
        head.batch_id = batch;
        var st = X.stateOf(ctx, head, lrows, arows.length ? arows : []);
        // the allocation rows are not written yet, so evaluate them directly
        if (arows.length) { var ev = X.evaluate(ctx, id, batch, lrows, arows); st = ev.status === 'Verified' ? { verification: 'Verified', alloc_status: 'Allocated', clean: true, ev: ev } : { verification: { Mismatch: 'Mismatch – on hold', Missing: 'Manual verification required', Conflict: 'Batch conflict – on hold' }[ev.status], alloc_status: 'Allocation On Hold', clean: false, ev: ev }; }
        X.applyState(head, st, arows);
        if (!st.clean) head.issue_status = 'Awaiting Approval';
        X.T(ctx, 'RM_Issue_Lines').insert(lrows);                    // 1. detail rows
        if (arows.length) X.T(ctx, 'RM_Issue_Order_Allocations').insert(arows);
        tblH.insert([head]);                                         // 2. header = commit point
        if (head.issue_status === 'Issued') X.postIssue(ctx, user, head);   // 3. stock ledger
        var ent = [X.audit('ISSUE_CREATE', 'Issue', id, 'issue', '', head.department + ' · ' + head.qty_summary + ' · ' + mode + (batch ? ' · batch ' + batch : '') + ' · ' + head.issue_status)];
        arows.forEach(function (a) { ent.push(X.audit('ALLOCATION_ADD', 'Issue', id, 'allocation', '', a.order_id + ' · ' + a.model_name + ' · ' + a.planned_cbm + ' CBM')); });
        if (!st.clean) ent.push(X.audit('SPEC_HOLD', 'Issue', id, 'verification', '', head.verification + ' — ' + X.findingsText(st.ev)));
        VGS.audit(ctx, user, ent);
        return { issue_id: id, issue_status: head.issue_status, alloc_status: head.alloc_status, verification: head.verification, findings: st.ev ? st.ev.findings : [], warnings: warnings };
      });
    });

    reg('rm.issues.allocate', false, function (ctx, user, p) {
      var errs = [], reason = S(p.reason, 500), raw = Array.isArray(p.allocations) ? p.allocations : [];
      return ctx.lock.run(function () {
        var i = X.getIssue(ctx, p.issue_id);
        if (i.issue_status === 'Cancelled') throw VGS.Err('VALIDATION', 'A cancelled issue cannot be changed.');
        if (i.alloc_mode === 'General') throw VGS.Err('VALIDATION', 'This is a general department issue without a sales order.');
        X.optimistic(i, p.expected_version, 'issue');
        var cur = X.issueAllocs(ctx, i.issue_id, true), lines = X.issueLines(ctx, i.issue_id), warnings = [];
        var next = X.resolveAllocs(ctx, raw, errs, i.issue_id, warnings); _checkErrs(errs);
        var key = function (a) { return a.model_line_id; }, curBy = {}, nextBy = {}; cur.forEach(function (a) { curBy[key(a)] = a; }); next.forEach(function (a) { nextBy[key(a)] = a; });
        var removed = cur.filter(function (a) { return !nextBy[key(a)] || nextBy[key(a)].planned_cbm !== a.planned_cbm; });
        var added = next.filter(function (a) { return !curBy[key(a)] || curBy[key(a)].planned_cbm !== a.planned_cbm; });
        if (!removed.length && !added.length) return { changed: 0, warnings: warnings };
        if (cur.length && S(reason, 500).length < 3) _fieldErr('reason', 'Enter the reason for changing the order allocation.');
        var now = ctx.now(), tbl = X.T(ctx, 'RM_Issue_Order_Allocations'), all = X.issueAllocs(ctx, i.issue_id), ent = [], n = all.length;
        removed.forEach(function (a) { tbl.save('alloc_id', Object.assign({}, a, { status: 'Removed', removed_at: now, removed_by: user.name, remove_reason: reason })); ent.push(X.audit('ALLOCATION_REMOVE', 'Issue', i.issue_id, 'allocation', a.order_id + ' · ' + a.model_name + ' · ' + a.planned_cbm + ' CBM', '', reason)); });
        var arows = added.map(function (a) { n++; return Object.assign({ alloc_id: i.issue_id + '-A' + ('0' + n).slice(-2), issue_id: i.issue_id, batch_id: i.batch_id, status: 'Active', added_at: now, added_by: user.name, removed_at: '', removed_by: '', remove_reason: '' }, a); });
        if (arows.length) tbl.insert(arows);
        arows.forEach(function (a) { ent.push(X.audit('ALLOCATION_ADD', 'Issue', i.issue_id, 'allocation', '', a.order_id + ' · ' + a.model_name + ' · ' + a.planned_cbm + ' CBM', reason)); });
        var active = X.issueAllocs(ctx, i.issue_id, true), prevStatus = i.alloc_status, prevIssue = i.issue_status;
        var st = X.stateOf(ctx, i, lines, active), upd = X.applyState(Object.assign({}, i), st, active);
        if (st.clean && upd.issue_status === 'Awaiting Approval') {
          var serr = []; X.resolveIssueLines(ctx, lines.map(function (l) { return { rm_id: l.rm_id, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, packages: l.packages, qty_per_package: l.qty_per_package, loose_qty: l.loose_qty }; }), serr);
          _checkErrs(serr);
          upd.issue_status = 'Issued';
        }
        upd.version = i.version + 1; upd.updated_at = now; upd.updated_by = user.name;
        X.T(ctx, 'RM_Issues').save('issue_id', upd);
        if (upd.issue_status === 'Issued' && prevIssue !== 'Issued') X.postIssue(ctx, user, upd);
        if (prevStatus !== upd.alloc_status) ent.push(X.audit('ALLOCATION_STATUS', 'Issue', i.issue_id, 'allocation status', prevStatus, upd.alloc_status, reason));
        if (!st.clean) ent.push(X.audit('SPEC_HOLD', 'Issue', i.issue_id, 'verification', i.verification, upd.verification + ' — ' + X.findingsText(st.ev)));
        else if (st.ev) ent.push(X.audit('SPEC_VERIFIED', 'Issue', i.issue_id, 'verification', i.verification, upd.verification, reason));
        if (prevIssue !== upd.issue_status) ent.push(X.audit('ISSUE_RELEASED', 'Issue', i.issue_id, 'issue status', prevIssue, upd.issue_status, 'Specification verified; stock moved to ' + upd.department));
        VGS.audit(ctx, user, ent);
        return { changed: removed.length + added.length, issue_status: upd.issue_status, alloc_status: upd.alloc_status, verification: upd.verification, findings: st.ev ? st.ev.findings : [], warnings: warnings };
      });
    });

    /** Authorised override of a specification finding. Planning or an administrator only; Stores cannot. Bound to the exact findings the approver saw. */
    reg('rm.issues.approve', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var i = X.getIssue(ctx, p.issue_id);
        if (i.issue_status === 'Cancelled') throw VGS.Err('VALIDATION', 'A cancelled issue cannot be approved.');
        X.optimistic(i, p.expected_version, 'issue');
        var lines = X.issueLines(ctx, i.issue_id), active = X.issueAllocs(ctx, i.issue_id, true), st = X.stateOf(ctx, i, lines, active);
        if (!st.ev || st.ev.status === 'Verified') throw VGS.Err('VALIDATION', 'There is nothing to approve: the specification check has no open findings.');
        if (st.clean) throw VGS.Err('VALIDATION', 'This issue has already been approved for these findings.');
        if (p.findings_sig && p.findings_sig !== st.ev.sig) throw VGS.Err('CONFLICT', 'The findings changed while you were reviewing them. Reload the issue and review again.');
        var now = ctx.now(), tbl = X.T(ctx, 'RM_Issue_Approvals');
        tbl.saveMany('approval_id', X.T(ctx, 'RM_Issue_Approvals').all().filter(function (a) { return a.issue_id === i.issue_id && a.status === 'Active'; }).map(function (a) { return Object.assign({}, a, { status: 'Superseded' }); }));
        var ap = { approval_id: i.issue_id + '-P' + ('0' + (tbl.all().filter(function (a) { return a.issue_id === i.issue_id; }).length + 1)).slice(-2), issue_id: i.issue_id, findings_sig: st.ev.sig, findings_text: X.findingsText(st.ev), approver_id: user.user_id,
          approver_name: user.name, approver_role: user.role, reason: reason, timestamp: now, status: 'Active' };
        tbl.insert([ap]);
        var st2 = X.stateOf(ctx, i, lines, active), upd = X.applyState(Object.assign({}, i), st2, active), prevIssue = i.issue_status;
        if (upd.issue_status === 'Awaiting Approval') {
          var serr = []; X.resolveIssueLines(ctx, lines.map(function (l) { return { rm_id: l.rm_id, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, packages: l.packages, qty_per_package: l.qty_per_package, loose_qty: l.loose_qty }; }), serr);
          _checkErrs(serr);
          upd.issue_status = 'Issued';
        }
        upd.version = i.version + 1; upd.updated_at = now; upd.updated_by = user.name;
        X.T(ctx, 'RM_Issues').save('issue_id', upd);
        if (upd.issue_status === 'Issued' && prevIssue !== 'Issued') X.postIssue(ctx, user, upd);
        VGS.audit(ctx, user, [X.audit('SPEC_OVERRIDE', 'Issue', i.issue_id, 'verification', i.verification, upd.verification + ' — ' + ap.findings_text, reason)].concat(prevIssue !== upd.issue_status ? [X.audit('ISSUE_RELEASED', 'Issue', i.issue_id, 'issue status', prevIssue, upd.issue_status, 'Approved by ' + user.name)] : []));
        return { issue_status: upd.issue_status, verification: upd.verification };
      });
    });

    reg('rm.issues.cancel', false, function (ctx, user, p) {
      var errs = [], reason = X.reason(p.reason, errs); _checkErrs(errs);
      return ctx.lock.run(function () {
        var i = X.getIssue(ctx, p.issue_id);
        if (i.issue_status === 'Cancelled') throw VGS.Err('VALIDATION', 'This issue is already cancelled.');
        X.optimistic(i, p.expected_version, 'issue');
        var moved = 0;
        if (i.issue_status === 'Issued') {
          if (X.T(ctx, 'RM_Inwards').all().some(function (h) { return h.status === 'Posted' && h.source === 'Return' && h.issue_id === i.issue_id; })) throw VGS.Err('VALIDATION', 'Material has already been returned against this issue. Cancel those returns first.');
          try { moved = X.reverseDoc(ctx, user, i.issue_id, 'Issue', 'Cancelled: ' + reason); }
          catch (e) { if (e && e.code === 'VALIDATION') throw VGS.Err('VALIDATION', 'This issue cannot be cancelled because the department no longer holds all of its material. ' + e.message); throw e; }
        }
        var now = ctx.now(), tbl = X.T(ctx, 'RM_Issue_Order_Allocations');
        tbl.saveMany('alloc_id', X.issueAllocs(ctx, i.issue_id, true).map(function (a) { return Object.assign({}, a, { status: 'Removed', removed_at: now, removed_by: user.name, remove_reason: 'Issue cancelled' }); }));
        X.T(ctx, 'RM_Issues').save('issue_id', Object.assign({}, i, { issue_status: 'Cancelled', alloc_status: 'Cancelled', cancel_reason: reason, linked_orders: '', planned_cbm: 0, version: i.version + 1, updated_at: now, updated_by: user.name }));
        VGS.audit(ctx, user, [X.audit('ISSUE_CANCEL', 'Issue', i.issue_id, 'issue status', i.issue_status, 'Cancelled', reason)]);
        return { reversed: moved };
      });
    });
  });
})();
