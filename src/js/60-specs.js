'use strict';
/* ---------- Party-Wise Model Specifications (the saved, reusable specification of each model for each customer) ---------- */
const SP = { q: '', customer: '', status: 'All', tbl: { sort: 'customer_name', dir: 'asc', per: 10 }, sel: {} };
const padLine = (p) => p.pad_type + ' ' + p.length_mm + '×' + p.width_mm + '×' + p.thickness_mm + ' D' + p.distributor_mm;
const spStatus = (s) => (s === 'Archived' ? 'Inactive' : s);
const spMm = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const spDims = (p) => spMm(p.length_mm) + ' × ' + spMm(p.width_mm) + ' × ' + spMm(p.thickness_mm) + ' mm';
/** Records that match the applied Customer, Model search and Status filters (the table and the Excel export both use this). */
function spFilter(all, f) {
  const q = norm(f.q);
  return all.filter((s) => (!f.customer || s.customer_id === f.customer) && (f.status === 'All' || spStatus(s.status) === f.status) &&
    (!q || norm([s.model_name, s.resin_type, s.color, s.pads.map((p) => [p.pad_type, p.length_mm, p.width_mm, p.thickness_mm, p.distributor_mm].join(' ')).join(' ')].join(' ')).includes(q)));
}
/** One Excel row per pad (Back and Side on separate rows). Dimensions and counts are numbers. Flute is not stored on a saved specification, so the column is left empty. */
const SP_XL_HEAD = ['Customer ID', 'Customer Name', 'Model Name', 'Resin Type', 'Colour', 'Pad Type (Back / Side)', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Distributor (mm)', 'Flute', 'Version', 'Number of Orders', 'Status', 'Last Updated Date', 'Last Updated By'];
function spExportRows(list) {
  const rows = [];
  list.forEach((s) => (s.pads.length ? s.pads : [{ pad_type: '', length_mm: '', width_mm: '', thickness_mm: '', distributor_mm: '' }]).forEach((p) => {
    const n = (v) => (v === '' || v == null ? '' : Number(v));
    rows.push([s.customer_id, s.customer_name, s.model_name, s.resin_type, s.color || '', p.pad_type, n(p.length_mm), n(p.width_mm), n(p.thickness_mm), n(p.distributor_mm), '', { v: Number(s.version), s: 3 }, { v: Number(s.order_count), s: 3 }, spStatus(s.status), s.updated_at ? fmtDate(s.updated_at) : '', s.updated_by || '']);
  }));
  return rows;
}
function spDownload(all) {
  const list = spFilter(all, SP);
  if (!list.length) { toast('There are no model specifications to export for the current filters.'); return; }
  const rows = spExportRows(list);
  fgsXlsx('VGS_FLOW_Model_Specifications_' + fgsIst(), [{ name: 'Model Specifications', rows: [SP_XL_HEAD.map((v) => ({ v, s: 1 }))].concat(rows), widths: [16, 26, 20, 14, 14, 14, 12, 12, 14, 15, 10, 10, 16, 11, 17, 20] }]);
  if (!window.__PREVIEW) toast('Excel prepared: ' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + ' for ' + list.length + ' specification' + (list.length === 1 ? '' : 's') + '.');
}

async function pageSpecs(root) {
  const canDel = can('specs.delete'), sup = isSuper();
  root.innerHTML = pageHead('Party-Wise Model Specifications', 'Saved automatically the first time a customer orders a model, and filled in on repeat orders. Changing one requires an explicit, confirmed action with a reason.', sup ? '<button class="btn" id="sp-deleted">' + icon('trash') + 'Deleted Specifications</button>' : '') + (canDel ? BD.bar() : '') + '<div id="sp-body" class="loading">Loading…</div>';
  const ph0 = $('.page-head', root); if (ph0) ph0.classList.add('cu-head');
  let all; try { all = (await api('specs.list')).specs; } catch (e) { $('#sp-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const body = $('#sp-body', root);
  if (!all.length) { body.className = ''; body.innerHTML = '<div class="panel"><div class="empty"><b>No saved model specifications yet</b>A specification is saved automatically the first time a customer\'s model is saved on a sales order.' + (can('orders.create') ? '<br><br><a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : '') + '</div></div>'; return; }
  const customers = Array.from(new Map(all.map((s) => [s.customer_id, s.customer_name])).entries()).sort((a, b) => a[1].localeCompare(b[1]));
  const active = all.filter((s) => s.status === 'Active').length, custCount = customers.length;
  body.className = '';
  body.innerHTML = '<div id="sp-kpi" class="cu-cards">' + kpiCard({ icon: 'list', label: 'Total Specifications', value: all.length, cls: 'sd-t-teal' }) + kpiCard({ icon: 'checkc', label: 'Active Models', value: active, tone: 'green', cls: 'sd-t-green' }) + kpiCard({ icon: 'users', label: 'Total Customers', value: custCount, tone: 'amber', cls: 'sd-t-amber' }) + '</div>' +
    '<form class="panel cu-filters sp-filters" id="sp-form" aria-label="Filter specifications"><div class="sp-ft">Filter Specifications</div><div class="toolbar"><div class="f"><label for="sp-c">Customer</label><select id="sp-c"><option value="">All Customers</option>' + customers.map((c) => '<option value="' + esc(c[0]) + '"' + (c[0] === SP.customer ? ' selected' : '') + '>' + esc(c[1]) + '</option>').join('') + '</select></div>' +
    '<div class="f wide"><label for="sp-q">Search Model</label><div class="cu-search">' + icon('search') + '<input id="sp-q" type="search" placeholder="Model, resin, colour, pad size" autocomplete="off" value="' + esc(SP.q) + '"></div></div>' +
    '<div class="f"><label for="sp-s">Status</label><select id="sp-s">' + ['All', 'Active', 'Inactive'].map((x) => '<option' + (x === SP.status ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
    '<div class="f sp-btns"><button type="button" class="btn" id="sp-clear">Clear Filters</button><button type="submit" class="btn primary" id="sp-apply">Apply Filters</button></div></div></form><div id="sp-tbl"></div>';
  const draw = () => {
    const list = spFilter(all, SP);
    if (canDel) { const ids = {}; list.forEach((x) => { ids[x.spec_id] = 1; }); Object.keys(SP.sel).forEach((k) => { if (!ids[k]) delete SP.sel[k]; }); }
    const cols = [
      { key: 'customer_name', label: 'Customer', sortVal: (s) => s.customer_name.toLowerCase(), html: (s) => '<span class="sp-cust">' + esc(s.customer_name) + '</span>' },
      { key: 'model_name', label: 'Model', sortVal: (s) => s.model_name.toLowerCase(), html: (s) => '<b class="sp-model">' + esc(s.model_name) + '</b>' },
      { key: 'resin_type', label: 'Resin', cls: 'nowrap' }, { key: 'color', label: 'Colour', cls: 'nowrap', html: (s) => (s.color ? esc(s.color) : '<span class="muted">—</span>') },
      { key: 'pads', label: 'Pads (Back / Side)', nosort: true, html: (s) => '<div class="sp-pads">' + s.pads.map((p) => '<div class="sp-pad"><i class="sp-pt sp-pt-' + esc(String(p.pad_type).toLowerCase()) + '">' + esc(p.pad_type) + '</i><span>' + esc(spDims(p)) + '</span></div>').join('') + '</div>' },
      { key: 'version', label: 'Version', num: true, html: (s) => '<span class="sp-ver">v' + s.version + '</span>' }, { key: 'order_count', label: 'Orders', num: true },
      { key: 'status', label: 'Status', html: (s) => '<span class="pill ' + (s.status === 'Active' ? 'ok' : 'off') + '" title="' + esc(s.status) + '">' + esc(spStatus(s.status)) + '</span>' },
      { key: 'updated_at', label: 'Updated', cls: 'nowrap', html: (s) => fmtDate(s.updated_at) + '<div class="small muted">' + esc(s.updated_by) + '</div>' },
      { key: 'act', label: 'Actions', nosort: true, cls: 'act nowrap', html: (s) => '<button class="btn sm" data-spec="' + esc(s.spec_id) + '" aria-label="Open ' + esc(s.model_name) + ' for ' + esc(s.customer_name) + '">' + icon('eye') + 'Open</button>' }
    ];
    if (canDel) cols.unshift(BD.col(SP.sel, (x) => x.spec_id, (x) => x.customer_name + ' ' + x.model_name));
    const t = tableHtml(cols, list, { state: SP.tbl, pageSize: 10, compact: true, noun: 'record', labels: true }), box = $('#sp-tbl', root);
    box.innerHTML = '<div class="panel cu-card sp-card"><div class="sp-head"><h3>Model Specifications</h3><span class="muted small" id="sp-n">' + list.length + ' of ' + all.length + ' record' + (all.length === 1 ? '' : 's') + '</span><span class="grow"></span><button class="btn primary" id="sp-xl" type="button">' + icon('download') + 'Download Excel</button></div>' +
      (t.total ? t.html : '<div class="empty"><b>No specifications match</b>Change the filters or clear them.</div>') + '</div>';
    bindTable(box, SP.tbl, draw); if (canDel) { BD.head(box); BD.bind(box, { sel: SP.sel, one: 'Specification', many: 'Specifications' }); }
    $$('[data-spec]', box).forEach((b) => b.onclick = () => specDetail(b.dataset.spec, () => pageSpecs(root)));
    $('#sp-xl', box).onclick = () => spDownload(all);
  };
  draw();
  if (canDel) {
    $('#bd-clear', root).onclick = () => { SP.sel = {}; draw(); };
    $('#bd-del', root).onclick = async () => {
      const ids = Object.keys(SP.sel); if (!ids.length) return;
      const items = ids.map((id) => all.find((x) => x.spec_id === id)).filter(Boolean).map((x) => ({ label: x.customer_name + ' · ' + x.model_name, sub: esc(x.order_count + ' linked order' + (x.order_count === 1 ? '' : 's')) }));
      const r = await BD.confirmDelete({ title: 'Delete Selected Specifications', one: 'specification', many: 'specifications', items, ids, action: 'specs.delete', note: 'They are hidden from the list, not erased: every version and the Sales Order references stay on record and the Super Admin can restore them.' });
      if (!r) return;
      SP.sel = {}; toast(r.deleted.length + ' specification' + (r.deleted.length === 1 ? '' : 's') + ' deleted (' + r.batch_ref + ')' + (r.skipped.length ? '; ' + r.skipped.length + ' skipped: ' + r.skipped.map((x) => x.reason).join(' ') : ''));
      pageSpecs(root);
    };
  }
  const dv = $('#sp-deleted', root); if (dv) dv.onclick = () => BD.deletedView('specs', () => pageSpecs(root));
  $('#sp-form', root).onsubmit = (e) => { e.preventDefault(); SP.customer = $('#sp-c', root).value; SP.q = $('#sp-q', root).value.trim(); SP.status = $('#sp-s', root).value; SP.tbl.page = 1; draw(); };
  $('#sp-clear', root).onclick = () => { SP.customer = ''; SP.q = ''; SP.status = 'All'; SP.tbl.page = 1; $('#sp-c', root).value = ''; $('#sp-q', root).value = ''; $('#sp-s', root).value = 'All'; draw(); };
}

async function specDetail(specId, refresh) {
  const r = await tryApi('specs.get', { spec_id: specId }); if (!r) return;
  const s = r.spec, canEdit = can('specs.update') && (isAdmin() || S.meta.settings.sales_update_specs) && s.status === 'Active';
  const m = openModal('<div class="dialog-h"><h2>' + esc(s.model_name) + ' <span class="muted" style="font-size:14px">· ' + esc(s.customer_name) + ' · v' + s.version + ' · ' + esc(spStatus(s.status)) + '</span></h2></div><div class="dialog-b stack">' +
    '<div class="kv">' + kvi('Customer', esc(s.customer_name)) + kvi('Model', esc(s.model_name)) + kvi('Resin type', esc(s.resin_type)) + kvi('Colour', esc(s.color)) + kvi('Status', esc(spStatus(s.status))) + kvi('Version', 'v' + s.version) + kvi('Flute', '<span class="muted">Not recorded on saved specifications</span>') + kvi('First saved from', s.source_order_id ? '<a href="#order/' + esc(s.source_order_id) + '" data-go>' + esc(s.source_order_id) + '</a>' : '') + kvi('Last updated', fmtTs(s.updated_at) + ', ' + esc(s.updated_by)) + '</div>' +
    '<div class="tbl-wrap"><table class="t"><thead><tr><th>#</th><th>Pad</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Thickness (mm)</th><th class="num">Distributor (mm)</th></tr></thead><tbody>' + s.pads.map((p, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(p.pad_type) + '</td><td class="num">' + p.length_mm + '</td><td class="num">' + p.width_mm + '</td><td class="num">' + p.thickness_mm + '</td><td class="num">' + p.distributor_mm + '</td></tr>').join('') + '</tbody></table></div>' +
    '<div class="small muted">Quantities and rates are not part of a specification: the rate always comes from the customer master when an order is punched.</div>' +
    '<h3>Version history</h3>' + r.history.slice().reverse().map((h) => '<details class="rev"' + (h === r.history[r.history.length - 1] ? ' open' : '') + '><summary>v' + h.version + ' · ' + esc(h.action.toLowerCase()) + ' · ' + fmtTs(h.timestamp) + ' · ' + esc(h.user_name) + (h.reason ? ' — ' + esc(h.reason) : '') + '</summary>' +
      (h.changes.length ? h.changes.map((c) => '<div class="chg">' + esc(c.field) + ': <del>' + esc(c.from === '' ? '(none)' : c.from) + '</del> → <ins>' + esc(c.to === '' ? '(none)' : c.to) + '</ins></div>').join('') : '') +
      (h.snapshot ? '<div class="chg muted">' + esc(h.snapshot.resin_type + (h.snapshot.color ? ', ' + h.snapshot.color : '') + ' · ' + h.snapshot.pads.map(padLine).join(' | ')) + '</div>' : '') + (h.source_order_id ? '<div class="chg muted">From order ' + esc(h.source_order_id) + '</div>' : '') + '</details>').join('') +
    '<h3>Orders using this specification (' + r.orders.length + ')</h3><div class="small">' + (r.orders.length ? r.orders.map((id) => '<a href="#order/' + esc(id) + '" data-go>' + esc(id) + '</a>').join(', ') : '<span class="muted">None yet.</span>') + '</div></div>' +
    '<div class="dialog-f">' + (isAdmin() ? '<button class="btn ' + (s.status === 'Active' ? 'danger' : '') + '" id="sd-arch">' + (s.status === 'Active' ? 'Archive' : 'Restore') + '</button>' : '') + '<span class="grow"></span>' + (canEdit ? '<button class="btn primary" id="sd-edit">' + icon('edit') + 'Update specification</button>' : '') + '<button class="btn" data-close>Close</button></div>', { wide: true });
  $$('[data-go]', m.el).forEach((a) => a.addEventListener('click', () => m.close()));
  const ed = $('#sd-edit', m.el); if (ed) ed.onclick = () => { m.close(); specEditor(s, refresh); };
  const ar = $('#sd-arch', m.el);
  if (ar) ar.onclick = async () => {
    const to = s.status === 'Active' ? 'Archived' : 'Active';
    const why = await askReason(to === 'Archived' ? 'Archive specification' : 'Restore specification', '<p>' + (to === 'Archived' ? 'An archived specification is no longer offered on new orders for this customer. Existing orders are not affected.' : 'The specification will be offered again on new orders.') + '</p>', to === 'Archived' ? 'Archive' : 'Restore', to === 'Archived');
    if (!why) return; const x = await tryApi('specs.setStatus', { spec_id: s.spec_id, status: to, reason: why }); if (x) { m.close(); toast('Specification ' + to.toLowerCase()); refresh(); }
  };
}

/** Edit dialog: changes are validated, confirmed with a reason, and saved as a new version. */
function specEditor(s, refresh) {
  const pads = s.pads.map((p) => ({ pad_type: p.pad_type, length_mm: String(p.length_mm), width_mm: String(p.width_mm), thickness_mm: String(p.thickness_mm), distributor_mm: String(p.distributor_mm) }));
  const resins = S.meta.enums.resins.slice(); if (resins.indexOf(s.resin_type) < 0) resins.push(s.resin_type);
  const m = openModal('<div class="dialog-h"><h2>Update Saved Model Specifications</h2><div class="muted">' + esc(s.model_name) + ' · ' + esc(s.customer_name) + ' · currently v' + s.version + '</div></div><div class="dialog-b stack"><div class="banner">Applies to this customer\'s future orders. Existing orders keep the specification they were punched with. The current version stays in the history.</div>' +
    '<div class="grid">' + fld('Resin type', 'resin_type', s.resin_type, { type: 'select', options: resins, blank: false }) + fld('Colour', 'color', s.color, { max: 60 }) + '</div><div class="pads-scroll"><table class="pads" id="se-pads"></table></div><button class="btn sm" id="se-add" style="align-self:flex-start">' + icon('plus') + 'Add pad</button><div class="banner crit" id="se-msg" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="se-save">Review and save</button></div>', { wide: true, locked: true });
  const root = m.el, tbl = $('#se-pads', root);
  const draw = () => {
    tbl.innerHTML = '<thead><tr><th>#</th><th>Pad type</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Thickness (mm)</th><th class="num">Distributor (mm)</th><th></th></tr></thead><tbody>' + pads.map((p, i) => '<tr data-i="' + i + '"><td class="muted">' + (i + 1) + '</td><td><select data-k="pad_type">' + S.meta.enums.padTypes.map((t) => '<option' + (t === p.pad_type ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></td>' +
      ['length_mm', 'width_mm', 'thickness_mm', 'distributor_mm'].map((k) => '<td><input class="n" data-k="' + k + '" inputmode="decimal" value="' + esc(p[k]) + '"></td>').join('') + '<td class="rm">' + (pads.length > 1 ? '<button class="btn sm ghost" data-rm="' + i + '" aria-label="Remove pad">' + icon('x') + '</button>' : '') + '</td></tr>').join('') + '</tbody>';
  };
  draw();
  tbl.oninput = (e) => { const t = e.target; if (t.dataset.k) { pads[+t.closest('tr').dataset.i][t.dataset.k] = t.value; t.classList.remove('bad'); } };
  tbl.onchange = tbl.oninput; tbl.onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { pads.splice(+b.dataset.rm, 1); draw(); } };
  $('#se-add', root).onclick = () => { pads.push({ pad_type: 'Back', length_mm: '', width_mm: '', thickness_mm: '', distributor_mm: '' }); draw(); };
  $('#se-save', root).onclick = async () => {
    const content = { resin_type: val(root, 'resin_type'), color: val(root, 'color').trim(), pads: pads.map((p) => Object.assign({}, p)) }, msg = $('#se-msg', root); msg.hidden = true;
    const errs = VGS.spec.validate(content, resins); if (errs.length) { msg.textContent = errs.slice(0, 4).map((e) => e.message).join(' '); msg.hidden = false; return; }
    const numeric = { resin_type: content.resin_type, color: content.color, pads: content.pads.map((p) => ({ pad_type: p.pad_type, length_mm: num(p.length_mm), width_mm: num(p.width_mm), thickness_mm: num(p.thickness_mm), distributor_mm: num(p.distributor_mm) })) };
    const diffs = VGS.spec.diff({ resin_type: s.resin_type, color: s.color || '', pads: s.pads }, numeric);
    if (!diffs.length) { msg.textContent = 'Nothing has been changed.'; msg.hidden = false; return; }
    const why = await askReason('Confirm specification update', '<p>Save <b>version ' + (s.version + 1) + '</b> of ' + esc(s.model_name) + ' for ' + esc(s.customer_name) + '?</p><ul class="small">' + diffs.map((d) => '<li>' + esc(d.field) + ': ' + esc(d.from) + ' → ' + esc(d.to) + '</li>').join('') + '</ul>', 'Save new version');
    if (!why) return;
    try { await api('specs.update', { spec_id: s.spec_id, expected_version: s.version, content, reason: why, confirm: true }); m.close(); toast('Specification saved as version ' + (s.version + 1)); refresh(); }
    catch (e) { msg.textContent = e.message; msg.hidden = false; }
  };
}
