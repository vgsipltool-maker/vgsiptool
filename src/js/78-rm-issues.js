'use strict';
/* ---------- Raw Material › Material Issue ---------- */
const RMS = { q: '', dept: '', alloc: '', status: 'Active', from: '', to: '', tbl: {} };
let IS = null; /* state of the open issue form */

async function pageIssues(root) {
  root.innerHTML = pageHead('Material Issue', 'Stores to production departments. Sales orders can be linked now or later; linking never moves stock again.', '<button class="btn" id="is-xls">Export Excel</button><button class="btn" id="is-exp">Export CSV</button>' +
    (can('rm.issues.create') ? '<button class="btn primary" id="is-new">' + icon('plus') + 'New material issue</button>' : '')) + '<div id="is-body" class="loading">Loading…</div>';
  let d, meta; try { [d, meta] = await Promise.all([api('rm.issues.list'), rmMeta()]); } catch (e) { $('#is-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const s = d.stats, body = $('#is-body', root); body.className = '';
  body.innerHTML = rmStats([['Total Issues', s.total], ['Pending Order Allocation', s.pending], ['On Hold', s.on_hold, 'specification not cleared'], ['Packages Issued', rmQty(s.packages)]]) +
    '<div class="toolbar"><div class="f wide"><label for="is-q">Search register</label><input id="is-q" type="search" placeholder="Issue ID, batch, order, material, issued by" value="' + esc(RMS.q) + '"></div>' +
    '<div class="f"><label for="is-d">Department</label>' + rmSel('id="is-d"', meta.departments.map((x) => [x, x]), RMS.dept, 'All') + '</div>' +
    '<div class="f"><label for="is-a">Order allocation</label>' + rmSel('id="is-a"', ['Pending Order Allocation', 'Allocated', 'Allocation On Hold', 'General Issue'].map((x) => [x, x]), RMS.alloc, 'All') + '</div>' +
    '<div class="f"><label for="is-s">Status</label>' + rmSel('id="is-s"', [['Active', 'Not cancelled'], ['Issued', 'Issued'], ['Awaiting Approval', 'Awaiting approval'], ['Cancelled', 'Cancelled'], ['All', 'All']], RMS.status, false) + '</div>' +
    '<div class="f"><label for="is-f">From</label><input id="is-f" type="date" value="' + esc(RMS.from) + '"></div><div class="f"><label for="is-t">To</label><input id="is-t" type="date" value="' + esc(RMS.to) + '"></div></div><div id="is-tbl"></div>';
  const cols = [{ key: 'issue_id', label: 'Issue ID', cls: 'mono nowrap', html: (r) => '<a href="#rm/issue/' + esc(r.issue_id) + '">' + esc(r.issue_id) + '</a>' }, { key: 'issue_date', label: 'Date', html: (r) => fmtDate(r.issue_date), cls: 'nowrap' },
    { key: 'department', label: 'Department', html: (r) => esc(r.department) + (r.production_line ? '<div class="small muted">' + esc(r.production_line) + '</div>' : '') }, { key: 'batch_id', label: 'Batch / run', cls: 'mono' },
    { key: 'material_summary', label: 'Material' }, { key: 'qty_summary', label: 'Quantity' }, { key: 'linked_orders', label: 'Linked orders', html: (r) => r.linked_orders ? esc(r.linked_orders) : '<span class="muted">—</span>' },
    { key: 'alloc_status', label: 'Order allocation', html: (r) => rmPill(r.alloc_status) }, { key: 'verification', label: 'Specification', html: (r) => rmPill(r.verification) },
    { key: 'issue_status', label: 'Status', html: (r) => rmPill(r.issue_status) },
    { key: 'act', label: '', nosort: true, cls: 'act', html: (r) => '<a class="btn sm" href="#rm/issue/' + esc(r.issue_id) + '">' + (r.alloc_status === 'Pending Order Allocation' && r.issue_status !== 'Cancelled' && can('rm.issues.allocate') ? 'Reconcile' : icon('eye') + 'View') + '</a>' }];
  const filtered = () => { const q = norm(RMS.q); return d.issues.filter((r) => (!RMS.dept || r.department === RMS.dept) && (!RMS.alloc || r.alloc_status === RMS.alloc) &&
    (RMS.status === 'All' || (RMS.status === 'Active' ? r.issue_status !== 'Cancelled' : r.issue_status === RMS.status)) && (!RMS.from || r.issue_date >= RMS.from) && (!RMS.to || r.issue_date <= RMS.to) &&
    (!q || norm([r.issue_id, r.batch_id, r.linked_orders, r.material_summary, r.issued_by, r.received_by, r.department, r.production_line, r.purpose].join(' ')).includes(q))); };
  const draw = () => {
    const box = $('#is-tbl', root);
    if (!d.issues.length) { box.innerHTML = '<div class="panel"><div class="empty"><b>No material issues yet</b>' + (can('rm.issues.create') ? 'Issue material from Stores to a department.<br><br><a class="btn primary" href="#rm/issues/new">' + icon('plus') + 'New material issue</a>' : '') + '</div></div>'; return; }
    const t = tableHtml(cols, filtered(), { state: RMS.tbl }); box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No issues match</b>Change the search or the filters.</div></div>'; bindTable(box, RMS.tbl, draw);
  };
  draw();
  $('#is-q', root).addEventListener('input', debounce((e) => { RMS.q = e.target.value; RMS.tbl.page = 1; draw(); }, 150));
  [['#is-d', 'dept'], ['#is-a', 'alloc'], ['#is-s', 'status'], ['#is-f', 'from'], ['#is-t', 'to']].forEach((x) => { $(x[0], root).addEventListener('change', (e) => { RMS[x[1]] = e.target.value; RMS.tbl.page = 1; draw(); }); });
  const nb = $('#is-new', root); if (nb) nb.onclick = () => { location.hash = '#rm/issues/new'; };
  (() => { const go = (fmt) => rmExport('material-issues', [{ key: 'issue_id', label: 'Issue ID' }, { key: 'issue_date', label: 'Date' }, { key: 'department', label: 'Department' }, { key: 'production_line', label: 'Line / area' }, { key: 'batch_id', label: 'Batch / run' }, { key: 'shift_ref', label: 'Shift' },
    { key: 'material_summary', label: 'Material' }, { key: 'qty_summary', label: 'Quantity' }, { key: 'linked_orders', label: 'Linked orders' }, { key: 'planned_cbm', label: 'Planned CBM' }, { key: 'alloc_status', label: 'Order allocation' }, { key: 'verification', label: 'Specification' }, { key: 'issue_status', label: 'Status' },
    { key: 'issued_by', label: 'Issued by' }, { key: 'received_by', label: 'Received by' }, { key: 'purpose', label: 'Purpose' }], filtered(), fmt); $('#is-exp', root).onclick = () => go(); const xb = $('#is-xls', root); if (xb) xb.onclick = () => go('xlsx'); })();
}

/* ---------- order picker shared by the form and the link/change dialog ---------- */
function rmAllocHtml(orders, rows, prefix) {
  if (!rows.length) return '<div class="empty small"><b>No orders linked</b>Add the sales orders this batch is being made for.</div>';
  return '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>#</th><th>Sales order</th><th>Customer</th><th>Model</th><th class="num">Ordered CBM</th><th class="num">Already planned</th><th class="num">Planned CBM (this issue)</th><th></th></tr></thead><tbody>' +
    rows.map((a, i) => { const o = orders.find((x) => x.order_id === a.order_id), m = o && o.models.find((x) => x.model_line_id === a.model_line_id);
      return '<tr data-ai="' + i + '"><td class="muted">' + (i + 1) + '</td><td>' + rmSel('data-a="order_id" data-lp="' + prefix + '[' + i + '].order_id"', orders.map((x) => [x.order_id, x.order_id + ' · ' + x.customer_name]), a.order_id, 'Select order…') + '</td><td>' + (o ? esc(o.customer_name) : '<span class="muted">—</span>') + '</td>' +
        '<td>' + rmSel('data-a="model_line_id" data-lp="' + prefix + '[' + i + '].model_line_id"', (o ? o.models : []).map((x) => [x.model_line_id, x.model_name + ' · ' + x.resin_type + (x.color ? ' · ' + x.color : '')]), a.model_line_id, o ? 'Select model…' : 'Select order first') + '</td>' +
        '<td class="num">' + (m ? cbm3(m.total_cbm) : '—') + '</td><td class="num">' + (m ? cbm3(m.planned_cbm) : '—') + '</td><td><input class="num" data-a="planned_cbm" data-lp="' + prefix + '[' + i + '].planned_cbm" inputmode="decimal" value="' + esc(a.planned_cbm) + '"></td>' +
        '<td><button class="btn sm ghost" data-adel="' + i + '" aria-label="Remove order ' + (i + 1) + '">' + icon('trash') + '</button></td></tr>'; }).join('') + '</tbody></table></div>';
}
function rmAllocBind(box, orders, rows, redraw, changed) {
  $$('tr[data-ai]', box).forEach((tr) => { const i = Number(tr.dataset.ai);
    $$('[data-a]', tr).forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { const f = el.dataset.a; rows[i][f] = el.value; el.classList.remove('bad');
      if (f === 'order_id') { rows[i].model_line_id = ''; const o = orders.find((x) => x.order_id === el.value); if (o && o.models.length === 1) rows[i].model_line_id = o.models[0].model_line_id; redraw(); } else if (f === 'model_line_id') redraw(); changed(); })); });
  $$('[data-adel]', box).forEach((b) => b.onclick = () => { rows.splice(Number(b.dataset.adel), 1); redraw(); changed(); });
}

/* ---------- new issue form ---------- */
const blankIssueLine = () => ({ key: uid(), lot_key: '', packages: '', qty_per_package: '', loose_qty: '' });
async function pageIssueForm(root) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let meta, lotsR, ordersR;
  try { [meta, lotsR, ordersR] = await Promise.all([rmMeta(), api('rm.stock.lots', { location: 'Stores' }), api('rm.sales.orders', {})]); } catch (e) { root.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const lots = lotsR.lots, orders = ordersR.orders, lotOf = (k) => lots.find((x) => x.lot_key === k);
  IS = { request_id: uid(), mode: 'Later', h: { issue_date: todayIso(), issued_by: S.user.name, department: '' }, lines: [blankIssueLine()], allocs: [], saving: false, check: null };
  const MODES = [['Later', 'Allocate orders later', 'Issue now; link sales orders afterwards. Status: Pending Order Allocation.'], ['Now', 'Link orders now', 'Check the material against the orders before it leaves Stores.'], ['General', 'General department issue', 'Maintenance, trial or other use with no sales order. Reason required.']];
  const collect = () => { if (!IS) return; $$('#is-head [data-f], #is-opt [data-f]', root).forEach((el) => { IS.h[el.dataset.f] = el.value; }); const od = $('#is-opt', root); if (od) IS.optOpen = od.open; };

  const render = () => {
    root.innerHTML = pageHead('New material issue', 'Stock leaves Stores only when the issue is confirmed and, for linked orders, the specification check is clear.', '<a class="btn" href="#rm/issues">' + icon('back') + 'Back to register</a>') +
      '<div class="modes" role="radiogroup" aria-label="Issue type">' + MODES.map((m) => '<button type="button" role="radio" aria-checked="' + (IS.mode === m[0]) + '" data-mode="' + m[0] + '" class="' + (IS.mode === m[0] ? 'on' : '') + '"><b>' + m[1] + '</b><span>' + m[2] + '</span></button>').join('') + '</div>' +
      '<div class="banner crit" id="is-err" hidden></div><div class="panel"><div class="ph"><h3>Issue details</h3><span class="muted small">Issue ID is assigned when saved</span></div><div class="pb"><div class="grid" id="is-head">' +
      fld('Issue date', 'issue_date', IS.h.issue_date, { type: 'date', req: 1 }) + fld('Receiving department', 'department', IS.h.department, { type: 'select', options: meta.departments, req: 1 }) + fld('Issued by', 'issued_by', IS.h.issued_by, { req: 1, max: 120 }) +
      (IS.mode === 'General' ? fld('Reason for general issue', 'general_reason', IS.h.general_reason, { type: 'textarea', req: 1, max: 500, cls: 'full' }) : '') + '</div>' +
      '<details class="opt" id="is-opt"' + (IS.optOpen ? ' open' : '') + '><summary>Optional details <span class="muted small">line, batch, shift, purpose, receiver, remarks</span></summary><div class="grid">' +
      fld('Line / area', 'production_line', IS.h.production_line, { max: 80, ph: 'e.g. Line 2' }) + fld('Batch / run ID', 'batch_id', IS.h.batch_id, { max: 60, hint: 'Leave blank to use the issue ID. Reuse the same batch ID across issues and shifts.' }) +
      fld('Shift (for traceability)', 'shift_ref', IS.h.shift_ref, { type: 'select', options: meta.shifts, blank: 'Not recorded' }) + fld('Purpose', 'purpose', IS.h.purpose, { max: 300 }) +
      fld('Received by', 'received_by', IS.h.received_by, { max: 120, hint: 'Person in the department who took the material' }) + fld('Remarks', 'remarks', IS.h.remarks, { type: 'textarea', max: 1000, cls: 'full' }) + '</div></details></div></div>' +
      '<div class="panel"><div class="ph"><h3>Material from Stores</h3><span class="grow"></span><button class="btn sm" id="is-addl">' + icon('plus') + 'Add line</button></div><div class="pb"><div id="is-lines"></div></div></div>' +
      (IS.mode === 'Now' ? '<div class="panel"><div class="ph"><h3>Sales orders for this batch</h3><span class="grow"></span><button class="btn sm" id="is-adda">' + icon('plus') + 'Add order</button></div><div class="pb"><div id="is-allocs"></div></div></div>' : '') +
      '<div class="banner crit" id="is-sumx" hidden></div><div id="is-live"></div><div class="savebar"><span id="is-tot" class="muted"></span><span class="grow"></span><a class="btn" href="#rm/issues">Cancel</a><button class="btn primary" id="is-save">' + icon('save') + 'Confirm issue</button></div>';
    $$('[data-mode]', root).forEach((b) => b.onclick = () => { collect(); IS.mode = b.dataset.mode; if (IS.mode !== 'Now') IS.allocs = []; else if (!IS.allocs.length) IS.allocs = [{ order_id: '', model_line_id: '', planned_cbm: '' }]; IS.check = null; render(); });
    $('#is-addl', root).onclick = () => { IS.lines.push(blankIssueLine()); drawLines(); };
    const aa = $('#is-adda', root); if (aa) { aa.onclick = () => { IS.allocs.push({ order_id: '', model_line_id: '', planned_cbm: '' }); drawAllocs(); }; drawAllocs(); }
    $('[data-f="batch_id"]', root).addEventListener('input', () => { collect(); live(); });
    $('#is-save', root).onclick = save; drawLines(); drawLive();
  };

  const lotLabel = (x) => x.grade + ' · lot ' + x.batch_no + ' · ' + x.package_type + ' · ' + x.packages + ' pkg / ' + rmQty(x.qty) + ' ' + x.unit;
  function drawLines() {
    const box = $('#is-lines', root); if (!IS || !box) return;
    if (!lots.length) { box.innerHTML = '<div class="banner warn">Stores holds no issuable stock. Record a supplier inward and accept it from quarantine first.</div>'; $('#is-save', root).disabled = true; return; }
    box.innerHTML = '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>#</th><th>Material · lot in Stores</th><th class="num">Packages</th><th class="num">Qty / package</th><th class="num">Loose qty</th><th>Unit</th><th class="num">Total</th><th></th></tr></thead><tbody>' +
      IS.lines.map((l, i) => { const lot = lotOf(l.lot_key);
        return '<tr data-i="' + i + '"><td class="muted">' + (i + 1) + '</td><td>' + rmSel('data-l="lot_key" data-lp="lines[' + i + '].batch_no" style="min-width:280px"', lots.map((x) => [x.lot_key, lotLabel(x)]), l.lot_key, 'Select material and lot…') +
          (lot ? '<div class="small muted">Available: ' + lot.packages + ' ' + esc(lot.package_type) + '(s) · ' + rmQty(lot.qty) + ' ' + esc(lot.unit) + '</div>' : '') + '</td>' +
          '<td><input class="num" data-l="packages" data-lp="lines[' + i + '].packages" inputmode="numeric" value="' + esc(l.packages) + '"></td><td><input class="num" data-l="qty_per_package" data-lp="lines[' + i + '].qty_per_package" inputmode="decimal" value="' + esc(l.qty_per_package) + '"></td>' +
          '<td><input class="num" data-l="loose_qty" data-lp="lines[' + i + '].loose_qty" inputmode="decimal" value="' + esc(l.loose_qty) + '" placeholder="0"></td><td>' + (lot ? esc(lot.unit) : '—') + '</td><td class="num"><b data-tot>—</b></td>' +
          '<td>' + (IS.lines.length > 1 ? '<button class="btn sm ghost" data-del="' + i + '" aria-label="Remove line ' + (i + 1) + '">' + icon('trash') + '</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="small muted" style="margin-top:6px">Only accepted stock in Stores is listed. Quarantined and rejected material is never offered. A partly used package can be issued as loose quantity.</div>';
    $$('tr[data-i]', box).forEach((tr) => { const i = Number(tr.dataset.i);
      $$('[data-l]', tr).forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { const l = IS.lines[i], f = el.dataset.l; l[f] = el.value; el.classList.remove('bad');
        if (f === 'lot_key') { const lot = lotOf(el.value); if (lot && lot.qty_per_package) l.qty_per_package = String(lot.qty_per_package); drawLines(); live(); return; } tot(); live(); })); });
    $$('[data-del]', box).forEach((b) => b.onclick = () => { IS.lines.splice(Number(b.dataset.del), 1); drawLines(); live(); });
    tot();
  }
  function drawAllocs() { const box = $('#is-allocs', root); if (!box) return; box.innerHTML = rmAllocHtml(orders, IS.allocs, 'allocations'); rmAllocBind(box, orders, IS.allocs, drawAllocs, live); }
  function tot() {
    if (!IS) return; let pk = 0; const by = {};
    $$('#is-lines tr[data-i]', root).forEach((tr) => { const l = IS.lines[Number(tr.dataset.i)], lot = lotOf(l.lot_key), p = num(l.packages || '0'), q = num(l.qty_per_package || '0'), lo = num(l.loose_qty || '0'), b = $('[data-tot]', tr);
      const t = [p, q, lo].some(isNaN) ? NaN : Math.round((p * q + lo) * 1e4) / 1e4; b.textContent = lot && !isNaN(t) && t > 0 ? rmQty(t) + ' ' + lot.unit : '—'; if (lot && !isNaN(t) && t > 0) { pk += p; by[lot.unit] = (by[lot.unit] || 0) + t; } });
    $('#is-tot', root).innerHTML = Object.keys(by).length ? '<b>' + pk + '</b> package' + (pk === 1 ? '' : 's') + ' · ' + Object.keys(by).map((u) => '<b>' + rmQty(by[u]) + '</b> ' + esc(u)).join(' + ') : '';
  }
  const payloadLines = () => IS.lines.map((l) => { const lot = lotOf(l.lot_key) || {}; return { rm_id: lot.rm_id || '', batch_no: lot.batch_no || '', package_type: lot.package_type || '', unit: lot.unit || '', packages: l.packages, qty_per_package: l.qty_per_package, loose_qty: l.loose_qty }; });

  /* live specification / stock check (dry run, nothing is saved) */
  let seq = 0;
  const live = debounce(async () => {
    if (!IS) return; collect(); const my = ++seq, ready = IS.lines.some((l) => l.lot_key && String(l.packages).trim() !== '');
    if (!ready) { IS.check = null; drawLive(); return; }
    try { const r = await api('rm.issues.check', { lines: payloadLines(), allocations: IS.mode === 'Now' ? IS.allocs.filter((a) => a.order_id && a.model_line_id && String(a.planned_cbm).trim() !== '') : [], batch_id: IS.h.batch_id || '', issue_id: '' }, { quiet: true }); if (my === seq) { IS.check = r; drawLive(); } } catch (e) { if (my === seq) { IS.check = null; drawLive(); } }
  }, 450);
  function drawLive() {
    const box = $('#is-live', root); if (!box || !IS) return; const c = IS.check; $$('[data-lp].bad', root).forEach((x) => { x.classList.remove('bad'); x.removeAttribute('title'); });
    if (!c) { box.innerHTML = IS.mode === 'Later' ? '<div class="banner">The issue will be saved as <b>Pending Order Allocation</b>. Stock moves now; the specification check runs when you link orders.</div>' : IS.mode === 'General' ? '<div class="banner">General issues are not checked against sales orders.</div>' : ''; return; }
    const errs = (c.line_errors || []).concat(c.allocation_errors || []); errs.forEach((d) => { const el = $('[data-lp="' + d.path + '"]', root); if (el) { el.classList.add('bad'); el.title = d.message; } });
    box.innerHTML = (errs.length ? '<div class="banner crit"><b>Before you can confirm:</b><ul style="margin:4px 0 0 18px;padding:0">' + errs.slice(0, 8).map((x) => '<li>' + esc(x.message) + '</li>').join('') + '</ul></div>' : '') +
      (IS.mode === 'Now' && c.status !== 'Not checked' ? (c.status === 'Verified' ? '<div class="banner ok"><b>Specification verified.</b> The material matches every linked order and the orders are compatible with each other. Eligible to issue subject to stock.</div>' :
        rmFindingsHtml(c.findings, c.status) + '<div class="banner warn">' + (c.status === 'Missing' ? 'No approved specification is on file for some requirements. The issue will be saved <b>Awaiting Approval</b> and stock stays in Stores until Planning or an administrator verifies it.' : 'The issue can be saved but will be held <b>Awaiting Approval</b>. Stock stays in Stores until an authorised approver overrides it with a reason, or the orders or material are changed.') + '</div>') : '') +
      ((c.warnings || []).length ? '<div class="banner warn"><ul style="margin:0 0 0 18px;padding:0">' + c.warnings.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : '');
  }

  async function save() {
    if (IS.saving) return; collect(); const err = $('#is-err', root); err.hidden = true; clearErrors(root);
    const h = Object.assign({}, IS.h); delete h.general_reason;
    IS.saving = true; const b = $('#is-save', root); b.disabled = true;
    try { const r = await api('rm.issues.create', { request_id: IS.request_id, mode: IS.mode, header: h, general_reason: IS.h.general_reason || '', lines: payloadLines(), allocations: IS.mode === 'Now' ? IS.allocs : [] });
      toast(r.issue_status === 'Issued' ? 'Issued ' + r.issue_id : r.issue_id + ' saved but held for specification approval', r.issue_status === 'Issued' ? '' : 'err'); IS = null; location.hash = '#rm/issue/' + r.issue_id; }
    catch (e) { IS.saving = false; b.disabled = false;
      if (e.code === 'VALIDATION' && e.details) { const loose = rmShowErrors(root, '#is-sumx', e.details, 'Please fix'); if (loose.length) { err.textContent = loose.join(' '); err.hidden = false; } const first = $('.bad', root); if (first) first.scrollIntoView({ block: 'center' }); if (!$('.bad', root) && !loose.length) { err.textContent = e.details.map((d) => d.message).join(' '); err.hidden = false; } }
      else { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'center' }); } }
  }
  render();
}

/* ---------- issue detail / reconciliation ---------- */
async function pageIssueDetail(root, id) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let d; try { d = await api('rm.issues.get', { issue_id: id }); } catch (e) { root.innerHTML = pageHead('Material issue', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const i = d.issue, cancelled = i.issue_status === 'Cancelled', held = i.issue_status === 'Awaiting Approval', general = i.alloc_mode === 'General', reload = () => pageIssueDetail(root, id);
  const aud = await rmAudit([id].concat(d.lines.map((l) => l.line_id)));
  const active = d.allocations.filter((a) => a.status === 'Active'), removed = d.allocations.filter((a) => a.status !== 'Active');
  const vstat = /^Mismatch/.test(i.verification) ? 'Mismatch' : /^Manual/.test(i.verification) ? 'Missing' : /^Batch/.test(i.verification) ? 'Conflict' : (d.findings.length ? 'Mismatch' : 'Verified');
  root.innerHTML = pageHead(i.issue_id, 'Issued ' + fmtDate(i.issue_date) + ' to ' + i.department, '<a class="btn" href="#rm/issues">' + icon('back') + 'Back to register</a>' +
    (i.issue_status === 'Issued' && can('rm.inwards.create') ? '<button class="btn" id="isd-ret">Record return</button>' : '') + (!cancelled && !general && can('rm.issues.allocate') ? '<button class="btn primary" id="isd-link">' + icon('plus') + (active.length ? 'Change linked orders' : 'Link sales orders') + '</button>' : '') +
    (!cancelled && can('rm.issues.cancel') ? '<button class="btn danger" id="isd-cancel">Cancel issue</button>' : '')) +
    '<div class="row" style="margin:-4px 0 12px;gap:8px">' + rmPill(i.issue_status) + rmPill(i.alloc_status) + rmPill(i.verification) + '</div>' +
    (cancelled ? '<div class="banner crit"><b>Cancelled.</b> ' + esc(i.cancel_reason) + ' Stock was returned to Stores through reversing ledger entries; the originals are kept.</div>' : '') +
    (held ? '<div class="banner crit"><b>On hold: stock has not left Stores.</b> The specification findings below must be approved by Planning or an administrator, or the linked orders must be changed. Stores cannot bypass this.</div>' : '') +
    (!cancelled && !held && i.alloc_status === 'Pending Order Allocation' ? '<div class="banner warn"><b>Pending order allocation.</b> The material is with ' + esc(i.department) + '. Link the sales orders when known; stock will not be deducted again.</div>' : '') +
    (d.findings.length ? rmFindingsHtml(d.findings, vstat) : '') +
    (d.findings.length && !d.clean && !cancelled ? '<div class="row" style="margin:-4px 0 12px">' + (can('rm.issues.approve') ? '<button class="btn danger solid" id="isd-appr">Approve with override…</button><span class="muted small">Your name, role, reason and time are recorded. A change to the orders or material cancels the approval.</span>' : '<span class="muted small">Approval required from Planning or an administrator. Your role cannot override a specification finding.</span>') + '</div>' : '') +
    (d.findings.length && d.clean ? '<div class="banner ok">' + esc(i.verification) + '. Approved for exactly these findings (see Approvals below).</div>' : '') +
    '<div class="panel"><div class="ph"><h3>Details</h3></div><div class="pb kv">' + rmKv('Department', esc(i.department)) + rmKv('Line / area', esc(i.production_line)) + rmKv('Batch / run ID', '<span class="mono">' + esc(i.batch_id) + '</span>') + rmKv('Shift (traceability)', esc(i.shift_ref)) +
    rmKv('Purpose', esc(i.purpose)) + rmKv('Issued by', esc(i.issued_by)) + rmKv('Received by', esc(i.received_by)) + rmKv('Issue type', i.alloc_mode === 'Later' ? 'Orders allocated later' : i.alloc_mode === 'Now' ? 'Orders linked at issue' : 'General department issue') +
    (general ? rmKv('Reason', esc(i.general_reason)) : '') + rmKv('Remarks', esc(i.remarks)) + rmKv('Recorded', esc(i.created_by) + ', ' + fmtTs(i.created_at)) + rmKv('Last updated', esc(i.updated_by) + ', ' + fmtTs(i.updated_at)) + '</div></div>' +
    '<div class="panel"><div class="ph"><h3>Material issued</h3><span class="muted small">' + esc(i.qty_summary) + ' · issued ≠ consumed (consumption will come from the DPR)</span></div><div class="pb">' +
    tableHtml([{ key: 'line_seq', label: '#' }, { key: 'grade', label: 'Material', html: (l) => esc(l.grade) + '<div class="small muted">' + esc(l.rm_type) + ' · ' + esc(l.rm_id) + '</div>' }, { key: 'batch_no', label: 'Batch / lot' }, { key: 'package_type', label: 'Packaging' }, { key: 'packages', label: 'Packages', num: true },
      { key: 'qty_per_package', label: 'Qty / pkg', num: true, html: (l) => l.qty_per_package ? rmQty(l.qty_per_package) : '—' }, { key: 'loose_qty', label: 'Loose', num: true, html: (l) => l.loose_qty ? rmQty(l.loose_qty) : '—' },
      { key: 'total_qty', label: 'Issued', num: true, html: (l) => '<b>' + rmQty(l.total_qty) + '</b> ' + esc(l.unit) }, { key: 'returned_qty', label: 'Returned', num: true, html: (l) => rmQty(l.returned_qty) + ' ' + esc(l.unit) },
      { key: 'floor_qty', label: 'Dept holds now', num: true, html: (l) => cancelled || held ? '—' : rmQty(l.floor_qty) + ' ' + esc(l.unit) }], d.lines, { state: {}, pageSize: 100 }).html + '</div></div>' +
    (general ? '' : '<div class="panel"><div class="ph"><h3>Linked sales orders</h3><span class="muted small">' + (active.length ? rmQty(i.planned_cbm) + ' CBM planned on this issue' : 'none yet') + '</span></div><div class="pb">' + (active.length ? tableHtml([{ key: 'order_id', label: 'Sales order', cls: 'mono nowrap', html: (a) => '<a href="#order/' + esc(a.order_id) + '">' + esc(a.order_id) + '</a>' },
      { key: 'customer_name', label: 'Customer' }, { key: 'model_name', label: 'Model' }, { key: 'resin_type', label: 'Resin type' }, { key: 'color', label: 'Colour' }, { key: 'ordered_cbm', label: 'Ordered CBM', num: true, html: (a) => cbm3(a.ordered_cbm) }, { key: 'planned_cbm', label: 'Planned here (CBM)', num: true, html: (a) => '<b>' + cbm3(a.planned_cbm) + '</b>' }, { key: 'added_by', label: 'Linked by', html: (a) => esc(a.added_by) + ', ' + fmtTs(a.added_at) }], active, { state: {} }).html : rmNone('No orders linked yet')) +
      (removed.length ? '<details style="margin-top:10px"><summary class="small muted">Previously linked / removed (' + removed.length + ')</summary>' + tableHtml([{ key: 'order_id', label: 'Order', cls: 'mono' }, { key: 'model_name', label: 'Model' }, { key: 'planned_cbm', label: 'CBM', num: true }, { key: 'removed_by', label: 'Removed by' }, { key: 'remove_reason', label: 'Reason' }], removed, { state: {} }).html + '</details>' : '') + '</div></div>' +
      '<div class="panel"><div class="ph"><h3>Production batch ' + esc(d.batch.batch_id) + '</h3><span class="muted small">Material Issue → Department → Production Batch → Sales Orders</span></div><div class="pb stack"><div><div class="lbl">Issues in this batch</div>' +
      tableHtml([{ key: 'issue_id', label: 'Issue', cls: 'mono', html: (x) => '<a href="#rm/issue/' + esc(x.issue_id) + '">' + esc(x.issue_id) + '</a>' }, { key: 'issue_date', label: 'Date', html: (x) => fmtDate(x.issue_date) }, { key: 'department', label: 'Department' }, { key: 'shift_ref', label: 'Shift' }, { key: 'qty_summary', label: 'Material' }, { key: 'issue_status', label: 'Status', html: (x) => rmPill(x.issue_status) }], d.batch.issues, { state: {} }).html + '</div>' +
      '<div><div class="lbl">Orders planned in this batch · ' + cbm3(d.batch.total_planned_cbm) + ' CBM</div>' + (d.batch.orders.length ? tableHtml([{ key: 'order_id', label: 'Order', cls: 'mono' }, { key: 'customer_name', label: 'Customer' }, { key: 'model_name', label: 'Model' }, { key: 'ordered_cbm', label: 'Ordered', num: true, html: (g) => cbm3(g.ordered_cbm) }, { key: 'planned_cbm', label: 'Planned', num: true, html: (g) => cbm3(g.planned_cbm) },
        { key: 'produced_cbm', label: 'Produced', num: true, html: () => '<span class="muted" title="Comes from the Daily Production Report, a later module">—</span>' }], d.batch.orders, { state: {} }).html : rmNone('No orders planned yet')) + '<div class="small muted" style="margin-top:6px">Batches may run across shifts and several issues, and complete partially. Produced quantities and consumption arrive with the DPR module.</div></div></div></div>') +
    (d.returns.length ? '<div class="panel"><div class="ph"><h3>Returns against this issue</h3></div><div class="pb">' + tableHtml([{ key: 'inward_id', label: 'Return', cls: 'mono', html: (r) => '<a href="#rm/inward/' + esc(r.inward_id) + '">' + esc(r.inward_id) + '</a>' }, { key: 'inward_date', label: 'Date', html: (r) => fmtDate(r.inward_date) }, { key: 'qty_summary', label: 'Quantity' }, { key: 'return_reason', label: 'Reason' }, { key: 'received_by', label: 'Received by' }], d.returns, { state: {} }).html + '</div></div>' : '') +
    '<div class="panel"><div class="ph"><h3>Stock movements</h3></div><div class="pb">' + (d.ledger.length ? tableHtml(LEDGER_COLS, d.ledger, { state: {}, pageSize: 100 }).html : rmNone(held ? 'No stock has moved: the issue is on hold' : 'No stock movements')) + '</div></div>' +
    (d.approvals.length ? '<div class="panel"><div class="ph"><h3>Approvals (overrides)</h3></div><div class="pb">' + tableHtml([{ key: 'timestamp', label: 'When', html: (a) => fmtTs(a.timestamp), cls: 'nowrap' }, { key: 'approver_name', label: 'Approver', html: (a) => esc(a.approver_name) + ' <span class="muted small">' + esc(a.approver_role) + '</span>' }, { key: 'reason', label: 'Reason' }, { key: 'findings_text', label: 'Findings approved' }, { key: 'status', label: 'Status', html: (a) => rmPill(a.status === 'Active' ? 'Active' : 'Inactive') }], d.approvals, { state: {} }).html + '</div></div>' : '') +
    '<div class="panel"><div class="ph"><h3>History</h3></div><div class="pb">' + rmAuditHtml(aud) + '</div></div>';
  const rt = $('#isd-ret', root); if (rt) rt.onclick = () => { RMUI.prefillIssue = id; location.hash = '#rm/inwards/new'; };
  const ap = $('#isd-appr', root); if (ap) ap.onclick = async () => {
    const why = await askReason('Approve specification override', '<div class="banner warn">You are approving ' + d.findings.length + ' finding' + (d.findings.length > 1 ? 's' : '') + ' on ' + esc(id) + '. This is recorded against your name (' + esc(S.user.name) + ', ' + esc(S.user.role) + ').</div>', 'Approve override', true); if (!why) return;
    try { const r = await api('rm.issues.approve', { issue_id: id, expected_version: i.version, findings_sig: d.findings_sig, reason: why }); toast(r.issue_status === 'Issued' ? 'Approved. Stock issued to ' + i.department + '.' : 'Approved'); reload(); } catch (e) { toast(e.message, 'err'); } };
  const ce = $('#isd-cancel', root); if (ce) ce.onclick = async () => { const why = await askReason('Cancel ' + id, '<p>Stock is returned to Stores through reversing ledger entries. This cannot be done once the department has used or returned the material.</p>', 'Cancel issue', true); if (!why) return;
    try { await api('rm.issues.cancel', { issue_id: id, expected_version: i.version, reason: why }); toast('Issue cancelled'); reload(); } catch (e) { toast(e.message, 'err'); } };
  const lk = $('#isd-link', root); if (lk) lk.onclick = () => issueLinkDialog(d, reload);
}

async function issueLinkDialog(d, onDone) {
  const i = d.issue; let orders;
  try { orders = (await api('rm.sales.orders', { exclude_issue: i.issue_id })).orders; } catch (e) { toast(e.message, 'err'); return; }
  const rows = d.allocations.filter((a) => a.status === 'Active').map((a) => ({ order_id: a.order_id, model_line_id: a.model_line_id, planned_cbm: String(a.planned_cbm) })), had = rows.length;
  const m = openModal('<div class="dialog-h"><h2>' + (had ? 'Change linked orders' : 'Link sales orders') + ' · ' + esc(i.issue_id) + '</h2><div class="small muted">Only the allocation changes. Stock is not deducted again, and every change is recorded.</div></div><div class="dialog-b stack"><div id="lk-a"></div>' +
    '<div><button class="btn sm" id="lk-add">' + icon('plus') + 'Add order</button></div><div id="lk-live"></div>' + (had ? '<div class="f" data-field="reason"><label for="f-reason">Reason for the change <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div>' : '<input type="hidden" data-f="reason" value="Orders linked after issue">') +
    '<div class="banner crit" id="lk-sum" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lk-save">Save allocation</button></div>', { wide: true });
  const root = m.el; if (!rows.length) rows.push({ order_id: '', model_line_id: '', planned_cbm: '' });
  const lines = d.lines.map((l) => ({ rm_id: l.rm_id, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, packages: l.packages, qty_per_package: l.qty_per_package, loose_qty: l.loose_qty }));
  const live = debounce(async () => { const ok = rows.filter((a) => a.order_id && a.model_line_id && String(a.planned_cbm).trim() !== ''); const box = $('#lk-live', root);
    if (!ok.length) { box.innerHTML = ''; return; }
    try { const r = await api('rm.issues.check', { lines: lines, allocations: ok, batch_id: i.batch_id, issue_id: i.issue_id, ignore_stock: true }, { quiet: true });
      box.innerHTML = (r.status === 'Verified' ? '<div class="banner ok"><b>Specification verified</b> for these orders.</div>' : rmFindingsHtml(r.findings, r.status) + '<div class="banner warn">' + (i.issue_status === 'Issued' ? 'The material is already with the department. Saving will mark this issue <b>Allocation On Hold</b> until an authorised approver clears it.' : 'The issue stays on hold until cleared.') + '</div>') + ((r.warnings || []).length ? '<div class="banner warn">' + r.warnings.map(esc).join('<br>') + '</div>' : ''); } catch (e) { box.innerHTML = ''; } }, 450);
  const draw = () => { const box = $('#lk-a', root); box.innerHTML = rmAllocHtml(orders, rows, 'allocations'); rmAllocBind(box, orders, rows, draw, live); };
  draw(); live();
  $('#lk-add', root).onclick = () => { rows.push({ order_id: '', model_line_id: '', planned_cbm: '' }); draw(); };
  $('#lk-save', root).onclick = async () => {
    const b = $('#lk-save', root); b.disabled = true;
    try { const r = await api('rm.issues.allocate', { issue_id: i.issue_id, expected_version: i.version, allocations: rows.filter((a) => a.order_id || a.model_line_id || String(a.planned_cbm).trim()), reason: val(root, 'reason') }); m.close();
      toast(r.changed === 0 ? 'No change' : r.verification === 'Verified' || /^Overridden/.test(r.verification) ? 'Orders linked. Specification verified.' : 'Orders linked. ' + r.verification + '.', /on hold|required/i.test(r.verification || '') ? 'err' : ''); onDone(); }
    catch (e) { b.disabled = false; if (e.code === 'VALIDATION' && e.details) rmShowErrors(root, '#lk-sum', e.details, 'Please fix'); else { const s = $('#lk-sum', root); s.textContent = e.message; s.hidden = false; } }
  };
}
