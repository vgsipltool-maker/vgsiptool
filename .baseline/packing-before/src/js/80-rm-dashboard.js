'use strict';
/* ---------- Raw Material › RM Dashboard (read-only view of the ledger, issues, master and Sales; nothing here moves stock) ---------- */
const RMD = { tblPrio: {}, tblReq: {}, data: null };
const rmQtyU = (list, none) => (list && list.length ? list.map((x) => '<div class="dq"><b>' + rmQty(x.qty) + '</b> <span>' + esc(x.unit) + '</span></div>').join('') : '<div class="dq"><b>' + (none || '0') + '</b></div>');
const RMD_PILL = { Sufficient: 'ok', Shortage: 'crit', 'Pending Verification': 'warn' };

async function pageRmDashboard(root) {
  root.innerHTML = pageHead('Raw Material Dashboard', 'Inventory overview, material requirements and stock control', '<a class="btn primary" href="#rm/stock" id="rd-go">View Stock Register →</a>') + '<div id="rd-body" class="loading">Loading…</div>';
  let d;
  try { d = await api('rm.stock.dashboard'); } catch (e) { $('#rd-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  RMD.data = d; const c = d.cards, body = $('#rd-body', root); body.className = '';
  const card = (label, inner, sub, cls) => '<div class="dcard' + (cls ? ' ' + cls : '') + '"><span class="dl">' + esc(label) + '</span>' + inner + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';
  const big = (n) => '<div class="dq"><b>' + rmQty(n) + '</b></div>';
  const cards = '<div class="dash-cards">' +
    card('Material Grades', big(c.grades), c.active_grades + ' active') +
    card('Material Shortages', big(c.shortages), c.pending ? c.pending + ' more pending verification' : 'against planned requirements', c.shortages ? 'crit' : '') +
    card('Expiring Within 30 Days', big(c.expiring), c.expiring_7 ? c.expiring_7 + ' within 7 days' : 'eligible batches', c.expiring ? 'warn' : '') +
    card('Stock in Stores', rmQtyU(c.stores), 'approved, physically in Stores') +
    card('Production Floor Stock', rmQtyU(c.floor), 'issued, not yet consumed') +
    card('Pending Quality Check', big(c.pending_qc), 'inward batches awaiting QC', c.pending_qc ? 'warn' : '') + '</div>';

  const canStd = can('rm.bom.save');
  const reqCols = [
    { key: 'grade', label: 'Material Details', html: (r) => '<b>' + esc(r.grade) + '</b><div class="small muted"><span class="mono">' + esc(r.rm_id) + '</span> · ' + esc(r.rm_type) + '</div>' },
    { key: 'available', label: 'Available Stock', num: 1, html: (r) => r.unit ? '<b>' + rmQty(r.available) + '</b> ' + esc(r.unit) + (r.reserved ? '<div class="small muted">' + rmQty(r.reserved) + ' reserved</div>' : '') : '<span class="muted">No stock</span>' },
    { key: 'required', label: 'Raw Material Required', num: 1, html: (r) => r.status === 'Pending Verification' && !r.required ? '<span class="muted">—</span>' : '<b>' + rmQty(r.required) + '</b> ' + esc(r.unit) },
    { key: 'shortage', label: 'Shortage', num: 1, html: (r) => r.shortage > 0 ? '<b class="crit-t">' + rmQty(r.shortage) + '</b> ' + esc(r.unit) : '<span class="muted">—</span>' },
    { key: 'status', label: 'Status', html: (r) => '<span class="pill ' + RMD_PILL[r.status] + '">' + esc(r.status) + '</span>' + (r.reason ? '<div class="small muted rd-why">' + esc(r.reason) + '</div>' : '') }
  ];
  const prioCols = [
    { key: 'grade', label: 'Material', html: (r) => '<b>' + esc(r.grade) + '</b><div class="small muted mono">' + esc(r.rm_id) + '</div>' },
    { key: 'batch_no', label: 'Batch / Lot', cls: 'mono' },
    { key: 'store_location', label: 'Store Location' },
    { key: 'expiry_date', label: 'Expiry', html: (r) => r.expiry_date ? fmtDate(r.expiry_date) + (r.expiry_key === 'w7' || r.expiry_key === 'w30' ? '<div class="small"><span class="pill warn">' + esc(r.days_to_expiry) + ' d left</span></div>' : '') : '<span class="muted">N/A</span>' },
    { key: 'priority', label: 'Issue Priority', html: (r) => (r.priority === 1 ? '<span class="pill ok">Issue first</span>' : '<span class="pill">Next · ' + r.priority + ' of ' + r.priority_of + '</span>') + '<div class="small muted">' + r.issue_method + (r.issue_method === 'FEFO' ? ' · earliest expiry' : ' · oldest received') + '</div>' }
  ];
  const holdings = d.holdings.length ? d.holdings.map((h) => '<div class="hold"><div class="lbl">Quantities in ' + esc(h.unit) + '</div>' + h.rows.map((x) => '<div class="hrow"><span class="hn">' + esc(x.department) + '</span><span class="hbar"><i style="width:' + (h.max ? Math.max(x.qty ? 2 : 0, Math.round(x.qty / h.max * 100)) : 0) + '%"></i></span><span class="hv">' + rmQty(x.qty) + '</span></div>').join('') + '</div>').join('') : rmNone('No stock held yet');

  body.innerHTML = cards +
    '<div class="panel"><div class="ph"><h3>Material Requirement vs Availability</h3><span class="muted small">' + d.open_order_lines + ' open order line' + (d.open_order_lines === 1 ? '' : 's') + ' · ' + d.standards + ' approved consumption standard' + (d.standards === 1 ? '' : 's') + '</span><span class="grow"></span>' + (canStd ? '<button class="btn sm" id="rd-std">Consumption standards</button>' : '') + '</div><div class="pb" id="rd-req"></div></div>' +
    '<div class="rd-two"><div class="panel"><div class="ph"><h3>FIFO / FEFO Issue Priority</h3><span class="muted small">Eligible Stores stock only</span></div><div class="pb" id="rd-prio"></div></div>' +
    '<div class="panel"><div class="ph"><h3>Department-Wise Material Holdings</h3><span class="muted small">Issued stock stays company stock until consumed</span></div><div class="pb">' + holdings + '</div></div></div>';

  const drawReq = () => {
    const box = $('#rd-req', root), t = tableHtml(reqCols, d.requirements, { state: RMD.tblReq, pageSize: 15 });
    const note = !d.standards ? '<div class="banner warn">No approved consumption standards are on file yet, so required quantities cannot be established and every material with open orders shows <b>Pending Verification</b>. ' + (canStd ? 'Use <b>Consumption standards</b> to add them.' : 'Planning or an administrator can add them.') + '</div>' : '';
    box.innerHTML = note + (t.total ? t.html : rmNone('No materials registered yet')) +
      '<div class="small muted rd-form">Required = planned material − already allocated to the production batch · Available = approved Stores stock − reservations · Shortage = MAX(0, required − available). Compared per grade and unit only.</div>';
    bindTable(box, RMD.tblReq, drawReq);
  };
  const drawPrio = () => {
    const box = $('#rd-prio', root), t = tableHtml(prioCols, d.priority, { state: RMD.tblPrio, pageSize: 8 });
    box.innerHTML = t.total ? t.html + '<div class="small muted rd-form">Expired, quarantined, rejected, reserved and department-held stock is never listed. Lots with an expiry date are issued earliest-expiry first (FEFO); the rest oldest-received first (FIFO).</div>' : rmNone('No eligible stock in Stores');
    bindTable(box, RMD.tblPrio, drawPrio);
  };
  drawReq(); drawPrio();
  if ($('#rd-std', root)) $('#rd-std', root).onclick = () => rmStandardsDialog(() => pageRmDashboard(root));
}

/** Approved consumption standards (kg or litres of a material per CBM of finished product). Without them, requirements stay Pending Verification. */
async function rmStandardsDialog(onDone) {
  let L; try { L = await api('rm.bom.list'); } catch (e) { toast(e.message, 'err'); return; }
  let changed = false, editing = null;
  const mats = L.materials.filter((m) => m.status === 'Active');
  const m = openModal('<div class="dialog-h"><h2>Approved consumption standards</h2><div class="small muted">How much of each material one CBM of finished product needs. Nothing is assumed: a material with no standard stays <b>Pending Verification</b>. Every change is audited.</div></div><div class="dialog-b stack" id="sd-b"></div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true, onClose: () => { if (changed) onDone(); } });
  const root = m.el;
  const label = (s) => (s.attribute === 'any' ? 'Every order' : (s.attribute === 'color' ? 'Colour ' : 'Resin type ') + s.attr_value);
  const draw = () => {
    const s = editing || {};
    $('#sd-b', root).innerHTML = (L.standards.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>Material</th><th>Applies to</th><th class="num">Per CBM</th><th>Status</th><th></th></tr></thead><tbody>' +
      L.standards.map((x) => '<tr><td><b>' + esc(x.grade) + '</b> <span class="muted mono small">' + esc(x.rm_id) + '</span></td><td>' + esc(label(x)) + '</td><td class="num">' + rmQty(x.qty_per_cbm) + ' ' + esc(x.unit) + '</td><td>' + rmPill(x.status) + '</td><td class="act"><button class="btn sm" data-ed="' + esc(x.bom_id) + '">' + icon('edit') + 'Edit</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="banner warn">No standards yet.</div>') +
      '<h3 class="rd-sub">' + (s.bom_id ? 'Edit ' + esc(s.bom_id) : 'Add a standard') + '</h3><div class="grid">' +
      '<div class="f" data-field="rm_id"><label for="f-rm_id">Material <span class="req">*</span></label>' + rmSel('id="f-rm_id" data-f="rm_id"' + (s.bom_id ? ' disabled' : ''), mats.map((x) => [x.rm_id, x.grade + ' (' + x.rm_type + ')']), s.rm_id || '', 'Select material…') + '<div class="err"></div></div>' +
      fld('Applies to', 'attribute', s.attribute || 'any', { type: 'select', options: L.attributes, blank: false, hint: 'any = every order · resin_type / color = only matching orders' }) +
      fld('Resin type or colour', 'attr_value', s.attr_value || '', { max: 60, ph: 'e.g. Dura or Green' }) +
      fld('Quantity per CBM', 'qty_per_cbm', s.qty_per_cbm || '', { req: 1, inputmode: 'decimal', ph: 'e.g. 1.25' }) +
      fld('Unit', 'unit', s.unit || 'KG', { type: 'select', options: L.units, blank: false }) +
      fld('Status', 'status', s.status || 'Active', { type: 'select', options: ['Active', 'Inactive'], blank: false }) +
      fld('Note', 'note', s.note || '', { max: 300, cls: 'span2' }) + '</div>' +
      '<div class="f" data-field="reason"><label for="f-reason">Reason <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500" placeholder="Source of the standard, e.g. approved BOM sheet"></textarea><div class="err"></div></div>' +
      '<div class="banner crit" id="sd-e" hidden></div><div><button class="btn primary" id="sd-save">' + icon('save') + (s.bom_id ? 'Save changes' : 'Add standard') + '</button>' + (s.bom_id ? ' <button class="btn" id="sd-new">Cancel edit</button>' : '') + '</div>';
    $$('[data-ed]', root).forEach((b) => b.onclick = () => { editing = L.standards.find((x) => x.bom_id === b.dataset.ed); draw(); });
    if ($('#sd-new', root)) $('#sd-new', root).onclick = () => { editing = null; draw(); };
    $('#sd-save', root).onclick = async () => {
      clearErrors(root); const e = $('#sd-e', root), b = $('#sd-save', root); e.hidden = true; b.disabled = true;
      const std = { bom_id: s.bom_id, expected_version: s.version, rm_id: s.bom_id ? s.rm_id : val(root, 'rm_id'), attribute: val(root, 'attribute'), attr_value: val(root, 'attribute') === 'any' ? '' : val(root, 'attr_value'),
        qty_per_cbm: val(root, 'qty_per_cbm'), unit: val(root, 'unit'), status: val(root, 'status'), note: val(root, 'note') };
      try { await api('rm.bom.save', { standard: std, reason: val(root, 'reason') }); changed = true; toast('Standard saved'); L = await api('rm.bom.list'); editing = null; draw(); }
      catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details); if (loose.length) { e.textContent = loose.join(' '); e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
    };
  };
  draw();
}
