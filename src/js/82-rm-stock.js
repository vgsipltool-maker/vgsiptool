'use strict';
/* ---------- Raw Material › Material Stock register (balances are derived from the ledger on the server; this screen never edits stock) ---------- */
const RSK = { q: '', dept: '', loc: '', status: '', tbl: {}, data: null };
const RSK_STATUS = [['', 'All Stock'], ['soon', 'Expiring Soon'], ['hold', 'QC Hold'], ['ok', 'Approved']];
const RSK_PILL = { Approved: 'ok', 'QC Hold': 'warn', 'Expiring Soon': 'warn', Expired: 'crit', Rejected: 'crit' };
const rskBadge = (r) => '<span class="pill ' + (RSK_PILL[r.badge] || '') + '">' + esc(r.badge) + '</span>';
function rskMatch(r) {
  const q = norm(RSK.q);
  if (q && norm([r.grade, r.rm_id, r.rm_type, r.supplier_name, r.batch_no].join(' ')).indexOf(q) < 0) return false;
  if (RSK.dept && r.department !== RSK.dept) return false;
  if (RSK.loc && r.store_location !== RSK.loc) return false;
  if (RSK.status === 'soon') return r.badge === 'Expiring Soon';
  if (RSK.status === 'hold') return r.qc_status !== 'Approved';
  if (RSK.status === 'ok') return r.badge === 'Approved';
  return true;
}

async function pageRmStock(root) {
  root.innerHTML = pageHead('Material Stock Register', 'Batch-wise availability, supplier, store location and department', '<button class="btn" id="sk-xls">Export Excel</button><button class="btn" id="sk-exp">Export CSV</button>') + '<div id="sk-body" class="loading">Loading…</div>';
  let d;
  try { d = await api('rm.stock.register'); } catch (e) { if (!$('#sk-body', root)) return; $('#sk-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  RSK.data = d; const body = $('#sk-body', root); if (!body) return; /* the user already moved to another screen */ body.className = '';
  body.innerHTML = rmStats([['Material Batches', d.stats.batches], ['Physical Locations', d.stats.locations], ['QC Hold Batches', d.stats.qc_hold]]) +
    '<div class="toolbar"><div class="f wide"><label for="sk-q">Search</label><input id="sk-q" type="search" placeholder="Material / Supplier / Batch" value="' + esc(RSK.q) + '"></div>' +
    '<div class="f"><label for="sk-d">Department</label>' + rmSel('id="sk-d"', d.departments.map((x) => [x, x]), RSK.dept, 'All departments') + '</div>' +
    '<div class="f"><label for="sk-l">Store Location</label>' + rmSel('id="sk-l"', d.locations.map((x) => [x, x]), RSK.loc, 'All locations') + '</div>' +
    '<div class="f"><label for="sk-s">Stock Status</label>' + rmSel('id="sk-s"', RSK_STATUS, RSK.status, false) + '</div>' +
    '<div class="f"><label>&nbsp;</label><button class="btn" id="sk-reset">Reset Filters</button></div><span class="grow"></span><span class="muted small" id="sk-count" aria-live="polite"></span></div><div id="sk-tbl"></div>';

  const cols = [
    { key: 'grade', label: 'Material Details', html: (r) => '<b>' + esc(r.grade) + '</b><div class="small muted">' + esc(r.rm_type) + ' · <span class="mono">' + esc(r.rm_id) + '</span></div>' },
    { key: 'supplier_name', label: 'Supplier', html: (r) => r.supplier_name ? esc(r.supplier_name) : '<span class="muted">—</span>' },
    { key: 'batch_no', label: 'Batch / Lot', cls: 'mono' },
    { key: 'store_location', label: 'Store Location' },
    { key: 'department', label: 'Department' },
    { key: 'qty', label: 'Pending Stock', num: 1, html: (r) => '<b>' + rmQty(r.qty) + '</b> ' + esc(r.unit) + '<div class="small muted">' + rmQty(r.packages) + ' ' + esc(r.package_type.toLowerCase()) + (r.packages === 1 ? '' : 's') + '</div>' },
    { key: 'badge', label: 'QC / Expiry', html: (r) => rskBadge(r) + (r.expiry_date ? '<div class="small muted">Exp ' + fmtDate(r.expiry_date) + '</div>' : '') },
    { key: 'act', label: 'Action', nosort: true, cls: 'act', html: (r) => '<button class="btn sm" data-view="' + esc(r.row_id) + '">' + icon('eye') + 'View</button>' }
  ];
  const list = () => d.rows.filter(rskMatch);
  const draw = () => {
    const rows = list(), box = $('#sk-tbl', root);
    $('#sk-count', root).textContent = rows.length + ' of ' + d.rows.length + ' matching record' + (rows.length === 1 ? '' : 's');
    if (!d.rows.length) { box.innerHTML = '<div class="panel">' + rmNone('No stock yet. Stock appears here automatically when material is received in Material Inwards.') + '</div>'; return; }
    const t = tableHtml(cols, rows, { state: RSK.tbl, pageSize: 25 });
    box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No records match</b>Change the search or the filters, or use Reset Filters.</div></div>';
    bindTable(box, RSK.tbl, draw);
    $$('[data-view]', box).forEach((b) => b.onclick = () => rmStockDrawer(d.rows.find((x) => x.row_id === b.dataset.view), () => pageRmStock(root)));
  };
  const set = (k) => (e) => { RSK[k] = e.target.value; RSK.tbl.page = 1; draw(); };
  $('#sk-q', root).oninput = debounce(set('q'), 150); $('#sk-d', root).onchange = set('dept'); $('#sk-l', root).onchange = set('loc'); $('#sk-s', root).onchange = set('status');
  $('#sk-reset', root).onclick = () => { RSK.q = RSK.dept = RSK.loc = RSK.status = ''; RSK.tbl.page = 1; $('#sk-q', root).value = ''; $('#sk-d', root).value = ''; $('#sk-l', root).value = ''; $('#sk-s', root).value = ''; draw(); };
  (() => { const go = (fmt) => rmExport('material-stock', [
    { label: 'Material ID', key: 'rm_id' }, { label: 'Type', key: 'rm_type' }, { label: 'Material / Grade', key: 'grade' }, { label: 'Supplier', key: 'supplier_name' }, { label: 'Batch / Lot', key: 'batch_no' },
    { label: 'Store Location', key: 'store_location' }, { label: 'Department', key: 'department' }, { label: 'Pending Stock', key: 'qty' }, { label: 'Unit', key: 'unit' }, { label: 'QC / Expiry', key: 'badge' },
    { label: 'Inward Date', key: 'inward_date' }, { label: 'Manufacturing Date', key: 'mfg_date' }, { label: 'Expiry Date', key: 'expiry_date' }, { label: 'Issue Method', key: 'issue_method' }, { label: 'Eligible for Issue', get: (r) => (r.eligible ? 'Yes' : 'No') }], list(), fmt); $('#sk-exp', root).onclick = () => go(); const xb = $('#sk-xls', root); if (xb) xb.onclick = () => go('xlsx'); })();
  draw();
  if (RSK.open) { const r = d.rows.find((x) => x.row_id === RSK.open); RSK.open = ''; if (r) rmStockDrawer(r, () => pageRmStock(root)); }
}

/** Right-side slide-out with the full record of one stock row. */
async function rmStockDrawer(r, onChanged) {
  if (!r) return;
  const ov = document.createElement('div'); ov.className = 'drawer-ov';
  ov.innerHTML = '<aside class="drawer" role="dialog" aria-modal="true" aria-label="Material details"><div class="drawer-h"><div><h2>' + esc(r.grade) + '</h2><div class="small muted"><span class="mono">' + esc(r.rm_id) + '</span> · batch <span class="mono">' + esc(r.batch_no) + '</span></div></div>' +
    '<button class="btn sm" id="dr-x" aria-label="Close">' + icon('x') + '</button></div><div class="drawer-b" id="dr-b"><div class="loading">Loading…</div></div></aside>';
  document.body.appendChild(ov); requestAnimationFrame(() => ov.classList.add('open'));
  const close = () => { document.removeEventListener('keydown', key); ov.classList.remove('open'); setTimeout(() => ov.remove(), 180); };
  const key = (e) => { if (e.key === 'Escape' && !$('.overlay')) close(); };
  document.addEventListener('keydown', key); $('#dr-x', ov).onclick = close; ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  let det; try { det = await api('rm.stock.batch', { row_id: r.row_id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const x = det.row, rec = x.recommendation, ageing = x.expiry_date ? '' : (x.age_days == null ? '' : x.age_days + ' days since receipt (' + x.age_band + ')');
  const dt = (v) => (v ? fmtDate(v) : '');
  $('#dr-b', ov).innerHTML = '<div class="banner ' + (rec.eligible ? 'ok' : 'crit') + ' dr-elig"><b>' + (rec.eligible ? 'Eligible for issue' : 'Not eligible for issue') + '</b><div>' + esc(rec.text) + '</div></div>' +
    '<div class="kv dr-kv">' + [
      rmKv('Material ID', '<span class="mono">' + esc(x.rm_id) + '</span>'), rmKv('Material Type', esc(x.rm_type)), rmKv('Material Name / Grade', esc(x.grade)), rmKv('Supplier', esc(x.supplier_name)),
      rmKv('Batch / Lot Number', '<span class="mono">' + esc(x.batch_no) + '</span>'), rmKv('Store Location', esc(x.store_location)), rmKv('Department', esc(x.department)),
      rmKv('Pending Stock', '<b>' + rmQty(x.qty) + '</b>' + (x.reserved_qty ? ' <span class="muted small">(' + rmQty(x.reserved_qty) + ' reserved)</span>' : '')), rmKv('Unit', esc(x.unit)),
      rmKv('Inward Date', esc(dt(x.inward_date)) + (x.inward_id ? ' <a href="#rm/inward/' + esc(x.inward_id) + '" class="small">' + esc(x.inward_id) + '</a>' : '')),
      rmKv('Manufacturing Date', esc(dt(x.mfg_date))), rmKv('Expiry / Retest Date', x.expiry_date || x.retest_date ? esc([x.expiry_date ? 'Expiry ' + dt(x.expiry_date) : '', x.retest_date ? 'Retest ' + dt(x.retest_date) : ''].filter(Boolean).join(' · ')) + (x.retest_overdue ? ' <span class="pill warn">retest overdue</span>' : '') : '<span class="muted">Not applicable</span>'),
      rmKv('Expiry Status', esc(x.expiry_class)), rmKv('Shelf Life', x.shelf_life_days == null ? '' : x.shelf_life_days + ' days'),
      rmKv('Issue Method', '<b>' + x.issue_method + '</b> <span class="muted small">' + (x.issue_method === 'FEFO' ? 'first expiry, first out' : 'first in, first out') + '</span>'), rmKv('QC Status', rskBadge(x)),
      ageing ? rmKv('Stock Ageing', esc(ageing)) : '', rmKv('Packaging', rmQty(x.packages) + ' ' + esc(x.package_type)) ].join('') + '</div>' +
    (can('rm.stock.attrs.save') ? '<div class="dr-act"><button class="btn" id="dr-ed">' + icon('edit') + 'Edit batch dates &amp; location</button><div class="small muted">Manufacturing, expiry and retest dates are not captured at inward. Enter them from the supplier certificate; they are never guessed.</div></div>' : '') +
    (det.same_lot_elsewhere.length ? '<h3 class="rd-sub">Same batch elsewhere</h3><ul class="plain">' + det.same_lot_elsewhere.map((o) => '<li>' + esc(o.department) + ' · ' + esc(o.store_location) + ': <b>' + rmQty(o.qty) + '</b> ' + esc(o.unit) + ' ' + rmPill(o.qc_status) + '</li>').join('') + '</ul>' : '') +
    '<h3 class="rd-sub">Movement history of this batch</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>When</th><th>Movement</th><th>From → To</th><th class="num">Qty</th><th>Ref</th></tr></thead><tbody>' +
    det.movements.map((m) => '<tr><td class="nowrap small">' + fmtTs(m.timestamp) + '</td><td>' + esc(m.movement_type.replace(/_/g, ' ').toLowerCase()) + '</td><td class="small">' + esc(m.from_loc) + ' → ' + esc(m.to_loc) + '</td><td class="num">' + rmQty(m.qty) + ' ' + esc(m.unit) + '</td><td class="mono small">' + esc(m.doc_id) + '</td></tr>').join('') + '</tbody></table></div>';
  if ($('#dr-ed', ov)) $('#dr-ed', ov).onclick = () => rmBatchDatesDialog(x, () => { close(); RSK.open = x.row_id; onChanged(); });
}

function rmBatchDatesDialog(x, onDone) {
  const m = openModal('<div class="dialog-h"><h2>Batch dates · ' + esc(x.grade) + ' · ' + esc(x.batch_no) + '</h2><div class="small muted">Applies to every location holding this batch. Recorded with your name and reason; stock is not affected.</div></div><div class="dialog-b stack"><div class="grid">' +
    fld('Manufacturing date', 'mfg_date', x.mfg_date, { type: 'date' }) + fld('Expiry date', 'expiry_date', x.expiry_date, { type: 'date', hint: 'Leave empty if the material does not expire (FIFO applies).' }) + fld('Retest date', 'retest_date', x.retest_date, { type: 'date' }) +
    fld('Store location (while in Stores)', 'store_location', x.loc_code === 'Stores' ? x.store_location : '', { max: 80, ph: 'e.g. Rack A1, Main RM Store' }) + fld('Note', 'note', '', { max: 300, cls: 'span2' }) + '</div>' +
    '<div class="f" data-field="reason"><label for="f-reason">Reason <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500" placeholder="e.g. Taken from supplier certificate of analysis"></textarea><div class="err"></div></div><div class="banner crit" id="bd-e" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="bd-save">Save</button></div>', { wide: true });
  const root = m.el;
  $('#bd-save', root).onclick = async () => {
    clearErrors(root); const e = $('#bd-e', root), b = $('#bd-save', root); e.hidden = true; b.disabled = true;
    try {
      const r = await api('rm.stock.attrs.save', { rm_id: x.rm_id, batch_no: x.batch_no, mfg_date: val(root, 'mfg_date'), expiry_date: val(root, 'expiry_date'), retest_date: val(root, 'retest_date'), store_location: val(root, 'store_location'), note: val(root, 'note'), reason: val(root, 'reason'), expected_version: x.attrs_version || undefined });
      m.close(); toast(r.changed ? 'Batch dates saved' : 'Nothing changed'); onDone();
    } catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details); if (loose.length) { e.textContent = loose.join(' '); e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}
