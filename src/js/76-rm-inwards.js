'use strict';
/* ---------- Raw Material › Material Inwards ---------- */
const RMI = { q: '', source: '', status: 'Posted', qc: '', from: '', to: '', tbl: {} };
let IF = null; /* state of the open inward form */
const todayIso = () => { const d = new Date(), z = (n) => ('0' + n).slice(-2); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); };
const LEDGER_COLS = [{ key: 'timestamp', label: 'When', html: (r) => fmtTs(r.timestamp), cls: 'nowrap' }, { key: 'movement_type', label: 'Movement' }, { key: 'batch_no', label: 'Batch / lot' },
  { key: 'from_loc', label: 'From' }, { key: 'to_loc', label: 'To' }, { key: 'packages', label: 'Packages', num: true }, { key: 'qty', label: 'Quantity', num: true, html: (r) => rmQty(r.qty) + ' ' + esc(r.unit) }, { key: 'user_name', label: 'By' }, { key: 'note', label: 'Note' }];

async function pageInwards(root) {
  root.innerHTML = pageHead('Material Inwards', 'Supplier receipts and material returned from the production floor.', '<button class="btn" id="mi-xls">Export Excel</button><button class="btn" id="mi-exp">Export CSV</button>' +
    (can('rm.inwards.create') ? '<button class="btn primary" id="mi-new">' + icon('plus') + 'New inward</button>' : '')) + '<div id="mi-body" class="loading">Loading…</div>';
  let d, meta; try { [d, meta] = await Promise.all([api('rm.inwards.list'), rmMeta()]); } catch (e) { $('#mi-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const s = d.stats, body = $('#mi-body', root); body.className = '';
  body.innerHTML = rmStats([['Total Inwards', s.total], ['Supplier Receipts', s.supplier], ['Production Returns', s.returns], ['Packages Received', rmQty(s.packages), 'across all posted inwards']]) +
    '<div class="toolbar"><div class="f wide"><label for="mi-q">Search register</label><input id="mi-q" type="search" placeholder="Inward ID, supplier, PO, invoice, material, issue ID" value="' + esc(RMI.q) + '"></div>' +
    '<div class="f"><label for="mi-s">Source</label>' + rmSel('id="mi-s"', [['Supplier', 'Supplier receipt'], ['Return', 'Production return']], RMI.source, 'All') + '</div>' +
    '<div class="f"><label for="mi-st">Status</label>' + rmSel('id="mi-st"', [['Posted', 'Posted'], ['Cancelled', 'Cancelled'], ['All', 'All']], RMI.status, false) + '</div>' +
    '<div class="f"><label for="mi-qc">QC</label>' + rmSel('id="mi-qc"', [['Quarantine', 'Has quarantine'], ['Rejected', 'Has rejected']], RMI.qc, 'All') + '</div>' +
    '<div class="f"><label for="mi-f">From</label><input id="mi-f" type="date" value="' + esc(RMI.from) + '"></div><div class="f"><label for="mi-t">To</label><input id="mi-t" type="date" value="' + esc(RMI.to) + '"></div></div><div id="mi-tbl"></div>';
  const cols = [{ key: 'inward_id', label: 'Inward ID', cls: 'mono nowrap', html: (r) => '<a href="#rm/inward/' + esc(r.inward_id) + '">' + esc(r.inward_id) + '</a>' }, { key: 'inward_date', label: 'Date', html: (r) => fmtDate(r.inward_date), cls: 'nowrap' },
    { key: 'source', label: 'Source', html: (r) => r.source === 'Supplier' ? 'Supplier' : 'Return' }, { key: 'party', label: 'Supplier / department', get: (r) => r.source === 'Supplier' ? r.supplier_name : r.department },
    { key: 'ref', label: 'PO · Invoice / Issue', get: (r) => r.source === 'Supplier' ? r.po_number + ' · ' + r.invoice_number : r.issue_id }, { key: 'material_summary', label: 'Material' },
    { key: 'total_packages', label: 'Packages', num: true }, { key: 'qty_summary', label: 'Quantity' }, { key: 'qc_summary', label: 'QC', html: (r) => rmPill(r.qc_summary) }, { key: 'received_by', label: 'Received by' },
    { key: 'status', label: 'Status', html: (r) => rmPill(r.status === 'Posted' ? 'Posted' : 'Cancelled') }, { key: 'act', label: '', nosort: true, cls: 'act', html: (r) => '<a class="btn sm" href="#rm/inward/' + esc(r.inward_id) + '">' + icon('eye') + 'View</a>' }];
  const filtered = () => { const q = norm(RMI.q); return d.inwards.filter((r) => (!RMI.source || r.source === RMI.source) && (RMI.status === 'All' || r.status === RMI.status) && (!RMI.qc || String(r.qc_summary).indexOf(RMI.qc) >= 0) &&
    (!RMI.from || r.inward_date >= RMI.from) && (!RMI.to || r.inward_date <= RMI.to) && (!q || norm([r.inward_id, r.supplier_name, r.department, r.po_number, r.invoice_number, r.issue_id, r.material_summary, r.received_by, r.batch_run_id].join(' ')).includes(q))); };
  const draw = () => {
    const box = $('#mi-tbl', root);
    if (!d.inwards.length) { box.innerHTML = '<div class="panel"><div class="empty"><b>No inwards recorded yet</b>' + (can('rm.inwards.create') ? 'Record the first supplier receipt.<br><br><a class="btn primary" href="#rm/inwards/new">' + icon('plus') + 'New inward</a>' : '') + '</div></div>'; return; }
    const t = tableHtml(cols, filtered(), { state: RMI.tbl }); box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No inwards match</b>Change the search or the filters.</div></div>'; bindTable(box, RMI.tbl, draw);
  };
  draw();
  const bind = (id, k, ev) => { $(id, root).addEventListener(ev || 'change', (e) => { RMI[k] = e.target.value; RMI.tbl.page = 1; draw(); }); };
  $('#mi-q', root).addEventListener('input', debounce((e) => { RMI.q = e.target.value; RMI.tbl.page = 1; draw(); }, 150));
  bind('#mi-s', 'source'); bind('#mi-st', 'status'); bind('#mi-qc', 'qc'); bind('#mi-f', 'from'); bind('#mi-t', 'to');
  const nb = $('#mi-new', root); if (nb) nb.onclick = () => { location.hash = '#rm/inwards/new'; };
  (() => { const go = (fmt) => rmExport('material-inwards', [{ key: 'inward_id', label: 'Inward ID' }, { key: 'inward_date', label: 'Date' }, { key: 'source', label: 'Source' }, { key: 'supplier_name', label: 'Supplier' }, { key: 'department', label: 'Department' }, { key: 'po_number', label: 'PO' },
    { key: 'invoice_number', label: 'Invoice' }, { key: 'issue_id', label: 'Issue ID' }, { key: 'material_summary', label: 'Material' }, { key: 'total_packages', label: 'Packages' }, { key: 'qty_summary', label: 'Quantity' }, { key: 'qc_summary', label: 'QC' }, { key: 'received_by', label: 'Received by' }, { key: 'status', label: 'Status' }], filtered(), fmt); $('#mi-exp', root).onclick = () => go(); const xb = $('#mi-xls', root); if (xb) xb.onclick = () => go('xlsx'); })();
}

/* ---------- new inward form ---------- */
const blankInLine = () => ({ key: uid(), rm_type: '', rm_id: '', batch_no: '', package_type: '', packages: '', qty_per_package: '', unit: 'KG', qc_status: 'Accepted', issue_line_id: '', loose_qty: '' });
async function pageInwardForm(root) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let meta, md, issue = null;
  try { [meta, md] = await Promise.all([rmMeta(), api('rm.master.list')]); } catch (e) { root.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const pre = RMUI.prefillIssue; RMUI.prefillIssue = '';
  IF = { request_id: uid(), fromFloor: !pre, optOpen: !!pre, mode: pre ? 'Return' : 'Supplier', h: { inward_date: todayIso(), received_by: S.user.name, department: '', issue_id: pre || '' }, lines: [blankInLine()], rl: [], md: md, meta: meta, saving: false };
  const mats = md.materials.filter((m) => m.status === 'Active'), active = md.suppliers.filter((x) => x.status === 'Active');
  const approved = () => md.directory.filter((r) => (r.supplier_id === IF.h.supplier_id || r.no_supplier) && r.status === 'Active');   /* materials with no supplier yet can be received from anyone; the first receipt links them */

  const render = () => {
    const sup = IF.mode === 'Supplier';
    root.innerHTML = pageHead('New inward', 'Record what came in. Only the supplier, material and quantity are needed; everything else is optional.', '<a class="btn" href="#rm/inwards">' + icon('back') + 'Back to register</a>') +
      '<div class="seg" role="tablist" aria-label="Inward type"><button role="tab" data-mode="Supplier" class="' + (sup ? 'on' : '') + '" aria-selected="' + sup + '">Supplier receipt</button><button role="tab" data-mode="Return" class="' + (!sup ? 'on' : '') + '" aria-selected="' + !sup + '">Production return</button></div>' +
      '<div class="banner crit" id="in-err" hidden></div><div class="panel"><div class="ph"><h3>' + (sup ? 'Receipt details' : 'Return details') + '</h3></div><div class="pb"><div class="grid" id="in-head">' + (sup ?
        fld('Inward date', 'inward_date', IF.h.inward_date, { type: 'date', req: 1 }) + '<div class="f" data-field="supplier_id"><label for="in-sup">Supplier <span class="req">*</span></label>' + rmSel('id="in-sup" data-f="supplier_id"', active.map((x) => [x.supplier_id, x.supplier_name + ' · ' + x.city]), IF.h.supplier_id, 'Select supplier…') + '<div class="err"></div></div>' +
        fld('Received by', 'received_by', IF.h.received_by, { req: 1, max: 120 }) :
        fld('Return date', 'inward_date', IF.h.inward_date, { type: 'date', req: 1 }) + fld('Returning department / line', 'department', IF.h.department, { type: 'select', options: meta.departments, req: 1 }) + fld('Received by', 'received_by', IF.h.received_by, { req: 1, max: 120 })) +
      '</div><details class="opt" id="in-opt"' + (IF.optOpen ? ' open' : '') + '><summary>Optional details <span class="muted small">' + (sup ? 'PO, invoice, vehicle, storage location' : 'original issue, shift, reason') + '</span></summary><div class="grid">' + (sup ?
        fld('PO number', 'po_number', IF.h.po_number, { max: 60 }) + fld('Invoice number', 'invoice_number', IF.h.invoice_number, { max: 60 }) + fld('Invoice date', 'invoice_date', IF.h.invoice_date, { type: 'date' }) + fld('Vehicle number', 'vehicle_number', IF.h.vehicle_number, { max: 30 }) + fld('Storage location', 'storage_location', IF.h.storage_location, { max: 80, ph: 'e.g. Rack B2' }) :
        '<div class="f" data-field="issue_id"><label for="f-issue_id">Original issue ID</label><div class="row"><input id="f-issue_id" data-f="issue_id" value="' + esc(IF.h.issue_id) + '" placeholder="MIS-2026-0001 (optional)" style="text-transform:uppercase"><button class="btn" id="in-load" type="button">Load issue</button></div><div class="err"></div></div>' +
        fld('Shift / timing reference', 'shift_ref', IF.h.shift_ref, { max: 60, ph: 'e.g. Shift B, 14:30' }) + fld('Return reason', 'return_reason', IF.h.return_reason, { max: 300 }) + fld('Batch / run ID', 'batch_run_id', IF.h.batch_run_id, { max: 60 })) +
      '</div></details><div class="grid" style="margin-top:12px">' + fld('Remarks', 'remarks', IF.h.remarks, { type: 'textarea', max: 1000, cls: 'full' }) + '</div></div></div>' +
      '<div class="panel"><div class="ph"><h3>Material lines</h3><span class="grow"></span>' + (sup ? '<button class="btn sm" id="in-add">' + icon('plus') + 'Add line</button>' : '') + '</div><div class="pb"><div class="banner crit" id="in-sum" hidden></div><div id="in-lines"></div></div></div>' +
      '<div class="savebar"><span id="in-tot" class="muted"></span><span class="grow"></span><a class="btn" href="#rm/inwards">Cancel</a><button class="btn primary" id="in-save">' + icon('save') + 'Save inward</button></div>';
    $$('[data-mode]', root).forEach((b) => b.onclick = () => { collect(); if (IF.mode !== b.dataset.mode) { IF.mode = b.dataset.mode; IF.lines = [blankInLine()]; IF.rl = []; render(); if (IF.mode === 'Return') { if (IF.h.issue_id) loadIssue(); else loadFloor(); } } });
    const hs = $('#in-sup', root); if (hs) hs.onchange = () => { collect(); IF.lines.forEach((l) => { l.rm_id = ''; l.rm_type = ''; }); drawLines(); };
    const hd = $('[data-f="department"]', root); if (hd) hd.onchange = () => { collect(); if (!String(IF.h.issue_id || '').trim()) loadFloor(); };
    const ld = $('#in-load', root); if (ld) { ld.onclick = loadIssue; $('#f-issue_id', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); loadIssue(); } }); }
    const ad = $('#in-add', root); if (ad) ad.onclick = () => { collect(); IF.lines.push(blankInLine()); drawLines(); };
    $('#in-save', root).onclick = save; drawLines();
  };
  const collect = () => { if (!IF) return; $$('#in-head [data-f], #in-opt [data-f]', root).forEach((el) => { IF.h[el.dataset.f] = el.value; }); const od = $('#in-opt', root); if (od) IF.optOpen = od.open; const r = $('[data-f="remarks"]', root); if (r) IF.h.remarks = r.value; };

  async function loadIssue() {
    collect(); const id = String(IF.h.issue_id || '').trim().toUpperCase(); IF.h.issue_id = id; const err = $('#in-err', root); err.hidden = true;
    if (!id) { loadFloor(); return; }
    try { const r = await api('rm.issues.returnable', { issue_id: id }); issue = r.issue; IF.h.department = r.issue.department; IF.fromFloor = false; IF.optOpen = true; if (r.issue.batch_id && !IF.h.batch_run_id) IF.h.batch_run_id = r.issue.batch_id;
      IF.rl = r.lines.map((l) => Object.assign({}, l, { packages: '', loose_qty: '', qty_per_package: l.qty_per_package || '', qc_status: 'Accepted' })); render(); $('[data-f="department"]', root).value = r.issue.department; $('[data-f="issue_id"]', root).value = id; toast('Loaded ' + id + ' (' + r.issue.department + ')'); }
    catch (e) { IF.rl = []; drawLines(); showErrors(root, [{ path: 'issue_id', message: e.message }]); }
  }

  async function loadFloor() {
    collect(); IF.fromFloor = true; const dep = String(IF.h.department || '').trim();
    if (!dep) { IF.rl = []; drawLines(); return; }
    try { const r = await api('rm.stock.lots', { location: 'Floor:' + dep });
      IF.rl = r.lots.map((l) => ({ lot_key: l.lot_key, line_id: '', grade: l.grade, rm_type: l.rm_type, batch_no: l.batch_no, package_type: l.package_type, unit: l.unit, floor_qty: l.qty, floor_packages: l.packages, remaining_qty: l.qty, qty_per_package: l.qty_per_package || '', packages: '', loose_qty: '', qc_status: 'Accepted' }));
      drawLines(); }
    catch (e) { IF.rl = []; drawLines(); }
  }

  function drawLines() {
    const box = $('#in-lines', root); if (!box || !IF) return;
    if (IF.mode === 'Supplier') {
      const ap = approved(), types = Array.from(new Set(ap.map((r) => r.rm_type)));
      if (!IF.h.supplier_id) { box.innerHTML = '<div class="empty small"><b>Select the supplier first</b>Materials approved for that supplier, and materials with no supplier linked yet, can be received.</div>'; $('#in-tot', root).textContent = ''; return; }
      if (!ap.length) { box.innerHTML = '<div class="banner warn">No active materials are registered for this supplier. Register them in RM &amp; Supplier Master first.</div>'; return; }
      box.innerHTML = '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>#</th><th>RM type</th><th>Grade / name</th><th>Batch / lot <span class="muted small">optional</span></th><th>Packaging <span class="muted small">optional</span></th><th class="num">Packages <span class="muted small">optional</span></th><th class="num">Qty / package</th><th class="num">Quantity <span class="req">*</span></th><th>Unit</th><th class="num">Total</th><th>QC status</th><th></th></tr></thead><tbody>' +
        IF.lines.map((l, i) => '<tr data-i="' + i + '"><td class="muted">' + (i + 1) + '</td><td>' + rmSel('data-l="rm_type" data-lp="lines[' + i + '].rm_type"', types.map((x) => [x, x]), l.rm_type) + '</td><td>' +
          rmSel('data-l="rm_id" data-lp="lines[' + i + '].rm_id"', ap.filter((r) => !l.rm_type || r.rm_type === l.rm_type).map((r) => [r.rm_id, r.grade + (r.variant ? ' · ' + r.variant : '')]), l.rm_id) + '</td>' +
          '<td><input data-l="batch_no" data-lp="lines[' + i + '].batch_no" value="' + esc(l.batch_no) + '" maxlength="60" placeholder="Batch / lot no."></td><td>' + rmSel('data-l="package_type" data-lp="lines[' + i + '].package_type"', meta.packages.map((x) => [x, x]), l.package_type, 'Optional') + '</td>' +
          '<td><input class="num" data-l="packages" data-lp="lines[' + i + '].packages" inputmode="numeric" value="' + esc(l.packages) + '"></td><td><input class="num" data-l="qty_per_package" data-lp="lines[' + i + '].qty_per_package" inputmode="decimal" value="' + esc(l.qty_per_package) + '"></td>' +
          '<td><input class="num" data-l="loose_qty" data-lp="lines[' + i + '].loose_qty" inputmode="decimal" value="' + esc(l.loose_qty) + '" placeholder="Total qty"></td>' +
          '<td>' + rmSel('data-l="unit" data-lp="lines[' + i + '].unit"', meta.units.map((x) => [x, x]), l.unit, false) + '</td><td class="num"><b data-tot>—</b></td><td>' + rmSel('data-l="qc_status" data-lp="lines[' + i + '].qc_status"', meta.qc.map((x) => [x, x]), l.qc_status, false) + '</td>' +
          '<td>' + (IF.lines.length > 1 ? '<button class="btn sm ghost" data-del="' + i + '" aria-label="Remove line ' + (i + 1) + '">' + icon('trash') + '</button>' : '') + '</td></tr>').join('') + '</tbody></table></div><div class="small muted" style="margin-top:6px">Enter the quantity directly, or packages × quantity per package (8 nugs × 25 KG = 200 KG); both add up if you give both. Quarantine keeps the material out of Stores until QC releases it.</div>';
    } else {
      if (IF.fromFloor && !IF.rl.length) { box.innerHTML = '<div class="empty small"><b>' + (IF.h.department ? 'This department holds no material' : 'Select the returning department') + '</b>Material appears here once it has been issued to the department. Or enter an original issue ID under Optional details to return against a specific issue.</div>'; $('#in-tot', root).textContent = ''; return; }
      if (IF.fromFloor) {
        box.innerHTML = '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>Material</th><th>Batch / lot</th><th>Packaging</th><th class="num">Dept holds</th><th class="num">Packages back</th><th class="num">Qty / package</th><th class="num">Quantity back</th><th class="num">Total back</th><th>QC status</th></tr></thead><tbody>' +
          IF.rl.map((l, i) => '<tr data-i="' + i + '"><td>' + esc(l.grade) + '<div class="small muted">' + esc(l.rm_type) + '</div></td><td>' + esc(l.batch_no) + '</td><td>' + esc(l.package_type) + '</td><td class="num"><b>' + rmQty(l.floor_qty) + ' ' + esc(l.unit) + '</b></td>' +
            '<td><input class="num" data-l="packages" data-lp="lines[' + i + '].packages" inputmode="numeric" value="' + esc(l.packages) + '"></td><td><input class="num" data-l="qty_per_package" data-lp="lines[' + i + '].qty_per_package" inputmode="decimal" value="' + esc(l.qty_per_package) + '"></td>' +
            '<td><input class="num" data-l="loose_qty" data-lp="lines[' + i + '].loose_qty" inputmode="decimal" value="' + esc(l.loose_qty) + '" placeholder="0"></td><td class="num"><b data-tot>—</b></td>' +
            '<td>' + rmSel('data-l="qc_status" data-lp="lines[' + i + '].qc_status"', meta.qc.map((x) => [x, x]), l.qc_status, false) + '</td></tr>').join('') + '</tbody></table></div><div class="small muted" style="margin-top:6px">Enter a quantity only on the lines being returned; leave the rest blank. A return moves material from the department back to Stores; the company total does not change.</div>';
      } else {
      if (!IF.rl.length) { box.innerHTML = '<div class="empty small"><b>Load the original issue</b>Enter the issue ID above. Only material issued on it can be returned, and never more than the department still holds.</div>'; $('#in-tot', root).textContent = ''; return; }
      box.innerHTML = '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>Material</th><th>Batch / lot</th><th>Packaging</th><th class="num">Issued</th><th class="num">Returned so far</th><th class="num">Dept holds</th><th class="num">Can return</th><th class="num">Packages back</th><th class="num">Qty / package</th><th class="num">Loose qty</th><th class="num">Total back</th><th>QC status</th></tr></thead><tbody>' +
        IF.rl.map((l, i) => '<tr data-i="' + i + '"><td>' + esc(l.grade) + '<div class="small muted">' + esc(l.rm_type) + '</div></td><td>' + esc(l.batch_no) + '</td><td>' + esc(l.package_type) + '</td><td class="num">' + l.issued_packages + ' pkg<div class="small muted">' + rmQty(l.issued_qty) + ' ' + esc(l.unit) + '</div></td>' +
          '<td class="num">' + rmQty(l.returned_qty) + ' ' + esc(l.unit) + '</td><td class="num">' + rmQty(l.floor_qty) + ' ' + esc(l.unit) + '</td><td class="num"><b>' + rmQty(l.remaining_qty) + ' ' + esc(l.unit) + '</b></td>' +
          '<td><input class="num" data-l="packages" data-lp="lines[' + i + '].packages" inputmode="numeric" value="' + esc(l.packages) + '" ' + (l.remaining_qty <= 0 ? 'disabled' : '') + '></td><td><input class="num" data-l="qty_per_package" data-lp="lines[' + i + '].qty_per_package" inputmode="decimal" value="' + esc(l.qty_per_package) + '" ' + (l.remaining_qty <= 0 ? 'disabled' : '') + '></td>' +
          '<td><input class="num" data-l="loose_qty" data-lp="lines[' + i + '].loose_qty" inputmode="decimal" value="' + esc(l.loose_qty) + '" placeholder="0" ' + (l.remaining_qty <= 0 ? 'disabled' : '') + '></td><td class="num"><b data-tot>—</b></td>' +
          '<td>' + rmSel('data-l="qc_status" data-lp="lines[' + i + '].qc_status"', meta.qc.map((x) => [x, x]), l.qc_status, false) + '</td></tr>').join('') + '</tbody></table></div><div class="small muted" style="margin-top:6px">Leave a line blank to return nothing of it. A return moves material from the department back to Stores; the company total does not change.</div>';
      }
    }
    const arr = () => (IF.mode === 'Supplier' ? IF.lines : IF.rl);
    $$('tr[data-i]', box).forEach((tr) => {
      const i = Number(tr.dataset.i);
      $$('[data-l]', tr).forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
        const l = arr()[i], f = el.dataset.l; l[f] = el.value; el.classList.remove('bad');
        if (f === 'rm_type') { l.rm_id = ''; drawLines(); return; }
        if (f === 'rm_id') { const r = md.directory.find((x) => x.rm_id === el.value); if (r) l.rm_type = r.rm_type; drawLines(); return; }
        tot();
      }));
    });
    $$('[data-del]', box).forEach((b) => b.onclick = () => { IF.lines.splice(Number(b.dataset.del), 1); drawLines(); });
    tot();
  }
  const lineTotal = (l) => { const p = num(l.packages || '0'), q = num(l.qty_per_package || '0'), lo = num(l.loose_qty || '0'); if ([p, q, lo].some(isNaN)) return NaN; return Math.round((p * q + lo) * 1e4) / 1e4; };
  function tot() {
    if (!IF) return; const rows = IF.mode === 'Supplier' ? IF.lines : IF.rl; let pk = 0, by = {};
    $$('#in-lines tr[data-i]', root).forEach((tr) => { const l = rows[Number(tr.dataset.i)], t = lineTotal(l), b = $('[data-tot]', tr); b.textContent = !isNaN(t) && t > 0 ? rmQty(t) + ' ' + l.unit : '—'; if (!isNaN(t) && t > 0) { pk += num(l.packages || '0') || 0; by[l.unit] = (by[l.unit] || 0) + t; } });
    $('#in-tot', root).innerHTML = pk || Object.keys(by).length ? '<b>' + pk + '</b> package' + (pk === 1 ? '' : 's') + ' · ' + Object.keys(by).map((u) => '<b>' + rmQty(by[u]) + '</b> ' + esc(u)).join(' + ') : '';
  }

  async function save() {
    if (IF.saving) return; collect(); const err = $('#in-err', root); err.hidden = true;
    const rows = IF.mode === 'Supplier' ? IF.lines : IF.rl, map = [], lines = [];
    rows.forEach((l, i) => { if (IF.mode === 'Return' && !String(l.packages).trim() && !String(l.loose_qty).trim()) return; map.push(i);
      lines.push(IF.mode === 'Supplier' ? { rm_id: l.rm_id, batch_no: l.batch_no, package_type: l.package_type, packages: l.packages, qty_per_package: l.qty_per_package, loose_qty: l.loose_qty, unit: l.unit, qc_status: l.qc_status } :
        { issue_line_id: IF.fromFloor ? '' : l.line_id, lot_key: IF.fromFloor ? l.lot_key : '', packages: String(l.packages).trim() || '0', qty_per_package: l.qty_per_package, loose_qty: l.loose_qty, qc_status: l.qc_status }); });
    const h = Object.assign({}, IF.h); if (IF.mode === 'Return') h.issue_id = IF.fromFloor ? '' : String(h.issue_id || '').toUpperCase();
    IF.saving = true; const b = $('#in-save', root); b.disabled = true;
    try { const r = await api('rm.inwards.create', { request_id: IF.request_id, mode: IF.mode, header: h, lines: lines }); toast('Saved ' + r.inward_id); IF = null; location.hash = '#rm/inward/' + r.inward_id; }
    catch (e) { IF.saving = false; b.disabled = false;
      if (e.code === 'VALIDATION' && e.details) { const det = e.details.map((d) => ({ path: d.path.replace(/^lines\[(\d+)\]/, (m, k) => 'lines[' + (map[Number(k)] !== undefined ? map[Number(k)] : k) + ']'), message: d.message })); const loose = rmShowErrors(root, '#in-sum', det, 'Please fix'); if (loose.length) { err.textContent = loose.join(' '); err.hidden = false; } }
      else { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'center' }); } }
  }
  render(); if (IF.mode === 'Return') { if (IF.h.issue_id) loadIssue(); else loadFloor(); }
}

/* ---------- inward detail ---------- */
async function pageInwardDetail(root, id) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let d; try { d = await api('rm.inwards.get', { inward_id: id }); } catch (e) { root.innerHTML = pageHead('Inward', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = d.inward, sup = h.source === 'Supplier', posted = h.status === 'Posted', reload = () => pageInwardDetail(root, id);
  const aud = await rmAudit([id, ...d.lines.map((l) => l.line_id)]);
  root.innerHTML = pageHead(h.inward_id, (sup ? 'Supplier inward' : 'Production floor return') + ' · ' + fmtDate(h.inward_date), '<a class="btn" href="#rm/inwards">' + icon('back') + 'Back to register</a>' +
    (posted && can('rm.inwards.update') ? '<button class="btn" id="ind-edit">' + icon('edit') + 'Edit details</button>' : '') + (posted && can('rm.inwards.cancel') ? '<button class="btn danger" id="ind-cancel">Cancel inward</button>' : '')) +
    (!posted ? '<div class="banner crit"><b>Cancelled.</b> ' + esc(h.cancel_reason) + ' The stock effect has been reversed in the ledger; the original entries are kept.</div>' : '') +
    '<div class="panel"><div class="ph"><h3>Details</h3>' + rmPill(posted ? 'Posted' : 'Cancelled') + '</div><div class="pb kv">' +
    (sup ? rmKv('Supplier', esc(h.supplier_name) + ' <span class="mono muted">' + esc(h.supplier_id) + '</span>') + rmKv('PO number', esc(h.po_number)) + rmKv('Invoice number', esc(h.invoice_number)) + rmKv('Invoice date', h.invoice_date ? fmtDate(h.invoice_date) : '') + rmKv('Vehicle', esc(h.vehicle_number)) + rmKv('Storage location', esc(h.storage_location)) :
      rmKv('Original issue', '<a class="mono" href="#rm/issue/' + esc(h.issue_id) + '">' + esc(h.issue_id) + '</a>') + rmKv('Returning department', esc(h.department)) + rmKv('Shift / timing', esc(h.shift_ref)) + rmKv('Return reason', esc(h.return_reason)) + rmKv('Batch / run ID', esc(h.batch_run_id))) +
    rmKv('Received by', esc(h.received_by)) + rmKv('Recorded', esc(h.created_by) + ', ' + fmtTs(h.created_at)) + rmKv('Last updated', esc(h.updated_by) + ', ' + fmtTs(h.updated_at)) + rmKv('Remarks', esc(h.remarks)) + '</div></div>' +
    '<div class="panel"><div class="ph"><h3>Material received</h3><span class="muted small">' + esc(h.qty_summary) + ' · ' + h.total_packages + ' package' + (h.total_packages === 1 ? '' : 's') + '</span></div><div class="pb">' +
    tableHtml([{ key: 'line_seq', label: '#' }, { key: 'rm_id', label: 'RM ID', cls: 'mono' }, { key: 'rm_type', label: 'Type' }, { key: 'grade', label: 'Grade / name' }, { key: 'batch_no', label: 'Batch / lot' }, { key: 'package_type', label: 'Packaging' },
      { key: 'packages', label: 'Packages', num: true }, { key: 'qty_per_package', label: 'Qty / pkg', num: true, html: (l) => l.qty_per_package ? rmQty(l.qty_per_package) : '—' }, { key: 'loose_qty', label: 'Loose', num: true, html: (l) => l.loose_qty ? rmQty(l.loose_qty) : '—' },
      { key: 'total_qty', label: 'Total', num: true, html: (l) => '<b>' + rmQty(l.total_qty) + '</b> ' + esc(l.unit) }, { key: 'qc_status', label: 'QC', html: (l) => rmPill(l.qc_status) },
      { key: 'act', label: '', nosort: true, cls: 'act', html: (l) => posted && l.qc_status === 'Quarantine' && can('rm.inwards.qc') ? '<button class="btn sm" data-qc="' + esc(l.line_id) + '" data-d="Accepted">Accept to Stores</button><button class="btn sm danger" data-qc="' + esc(l.line_id) + '" data-d="Rejected">Reject</button>' : '' }], d.lines, { state: {}, pageSize: 100 }).html + '</div></div>' +
    '<div class="panel"><div class="ph"><h3>Stock movements</h3></div><div class="pb">' + (d.ledger.length ? tableHtml(LEDGER_COLS, d.ledger, { state: {}, pageSize: 100 }).html : rmNone('No stock movements')) + '</div></div>' +
    '<div class="panel"><div class="ph"><h3>History</h3></div><div class="pb">' + rmAuditHtml(aud) + '</div></div>';
  $$('[data-qc]', root).forEach((b) => b.onclick = async () => {
    const acc = b.dataset.d === 'Accepted', why = await askReason(acc ? 'Accept into Stores' : 'Reject material', '<p>' + (acc ? 'This material becomes available for issue.' : 'This material will never be issuable. It stays visible in the ledger as Rejected.') + '</p>', acc ? 'Accept' : 'Reject', !acc);
    if (!why) return; try { await api('rm.inwards.qc', { line_id: b.dataset.qc, decision: b.dataset.d, reason: why }); toast(acc ? 'Moved to Stores' : 'Marked rejected'); reload(); } catch (e) { toast(e.message, 'err'); }
  });
  const ce = $('#ind-cancel', root); if (ce) ce.onclick = async () => { const why = await askReason('Cancel ' + id, '<p>The stock this inward added is reversed. This cannot be done if any of it has already been issued.</p>', 'Cancel inward', true); if (!why) return;
    try { await api('rm.inwards.cancel', { inward_id: id, reason: why }); toast('Inward cancelled'); reload(); } catch (e) { toast(e.message, 'err'); } };
  const ed = $('#ind-edit', root); if (ed) ed.onclick = () => inwardEditDialog(h, reload);
}

function inwardEditDialog(h, onDone) {
  const sup = h.source === 'Supplier';
  const m = openModal('<div class="dialog-h"><h2>Edit ' + esc(h.inward_id) + '</h2><div class="small muted">Quantities and materials are not editable: cancel and re-enter instead, so stock stays traceable.</div></div><div class="dialog-b stack"><div class="grid">' +
    (sup ? fld('PO number', 'po_number', h.po_number, { max: 60 }) + fld('Invoice number', 'invoice_number', h.invoice_number, { max: 60 }) + fld('Invoice date', 'invoice_date', h.invoice_date, { type: 'date' }) + fld('Vehicle number', 'vehicle_number', h.vehicle_number, { max: 30 }) + fld('Storage location', 'storage_location', h.storage_location, { max: 80 }) :
      fld('Shift / timing reference', 'shift_ref', h.shift_ref, { max: 60 }) + fld('Batch / run ID', 'batch_run_id', h.batch_run_id, { max: 60 })) + fld('Received by', 'received_by', h.received_by, { req: 1, max: 120 }) +
    fld('Remarks', 'remarks', h.remarks, { type: 'textarea', max: 1000, cls: 'full' }) + '</div><div class="f" data-field="reason"><label for="f-reason">Reason for the change <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div><div class="banner crit" id="ie-e" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ie-save">Save changes</button></div>', { wide: true });
  const root = m.el;
  $('#ie-save', root).onclick = async () => {
    const e = $('#ie-e', root); e.hidden = true; clearErrors(root); const f = {}; $$('[data-f]', root).forEach((el) => { if (el.dataset.f !== 'reason') f[el.dataset.f] = el.value; });
    const b = $('#ie-save', root); b.disabled = true;
    try { await api('rm.inwards.update', { inward_id: h.inward_id, expected_version: h.version, fields: f, reason: val(root, 'reason') }); m.close(); toast('Saved'); onDone(); }
    catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details || []); if (loose.length || !err.details) { e.textContent = (loose.join(' ') || err.message); e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}
