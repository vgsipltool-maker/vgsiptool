'use strict';
/* ---------- Party-Wise Model Specifications (the saved, reusable specification of each model for each customer) ---------- */
const SP = { q: '', customer: '', status: 'Active', tbl: { sort: 'customer_name', dir: 'asc' } };
const padLine = (p) => p.pad_type + ' ' + p.length_mm + '×' + p.width_mm + '×' + p.thickness_mm + ' D' + p.distributor_mm;

async function pageSpecs(root) {
  root.innerHTML = pageHead('Party-Wise Model Specifications', 'Saved automatically the first time a customer orders a model, and filled in on repeat orders. Changing one is always an explicit, confirmed action with a reason.') + '<div id="sp-body" class="loading">Loading…</div>';
  let all; try { all = (await api('specs.list')).specs; } catch (e) { $('#sp-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const body = $('#sp-body', root);
  if (!all.length) { body.className = ''; body.innerHTML = '<div class="panel"><div class="empty"><b>No saved model specifications yet</b>A specification is saved automatically the first time a customer\'s model is saved on a sales order.' + (can('orders.create') ? '<br><br><a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : '') + '</div></div>'; return; }
  const customers = Array.from(new Map(all.map((s) => [s.customer_id, s.customer_name])).entries()).sort((a, b) => a[1].localeCompare(b[1]));
  body.className = '';
  body.innerHTML = '<div class="toolbar"><div class="f"><label for="sp-c">Customer</label><select id="sp-c"><option value="">All customers</option>' + customers.map((c) => '<option value="' + esc(c[0]) + '"' + (c[0] === SP.customer ? ' selected' : '') + '>' + esc(c[1]) + '</option>').join('') + '</select></div>' +
    '<div class="f wide"><label for="sp-q">Search model</label><input id="sp-q" type="search" placeholder="Model name, colour, resin" value="' + esc(SP.q) + '"></div>' +
    '<div class="f"><label for="sp-s">Status</label><select id="sp-s">' + ['Active', 'Archived', 'All'].map((x) => '<option' + (x === SP.status ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div></div><div id="sp-tbl"></div>';
  const draw = () => {
    const q = norm(SP.q), list = all.filter((s) => (!SP.customer || s.customer_id === SP.customer) && (SP.status === 'All' || s.status === SP.status) && (!q || norm(s.model_name + ' ' + s.color + ' ' + s.resin_type).includes(q)));
    const cols = [
      { key: 'customer_name', label: 'Customer' }, { key: 'model_name', label: 'Model', html: (s) => '<b>' + esc(s.model_name) + '</b>' }, { key: 'resin_type', label: 'Resin' }, { key: 'color', label: 'Colour' },
      { key: 'pads', label: 'Pads', nosort: true, html: (s) => '<div class="small">' + s.pads.map((p) => esc(padLine(p))).join('<br>') + '</div>' },
      { key: 'version', label: 'Version', num: true, html: (s) => 'v' + s.version }, { key: 'order_count', label: 'Orders', num: true }, { key: 'status', label: 'Status', html: (s) => '<span class="pill ' + (s.status === 'Active' ? 'ok' : 'warn') + '">' + esc(s.status) + '</span>' },
      { key: 'updated_at', label: 'Updated', cls: 'nowrap', html: (s) => fmtDate(s.updated_at) + '<div class="small muted">' + esc(s.updated_by) + '</div>' },
      { key: 'act', label: '', nosort: true, cls: 'act', html: (s) => '<button class="btn sm" data-spec="' + esc(s.spec_id) + '">' + icon('eye') + 'Open</button>' }
    ];
    const t = tableHtml(cols, list, { state: SP.tbl, pageSize: 30 }), box = $('#sp-tbl', root);
    box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No specifications match</b>Change the filters.</div></div>';
    bindTable(box, SP.tbl, draw); $$('[data-spec]', box).forEach((b) => b.onclick = () => specDetail(b.dataset.spec, () => pageSpecs(root)));
  };
  draw();
  $('#sp-c', root).onchange = (e) => { SP.customer = e.target.value; SP.tbl.page = 1; draw(); };
  $('#sp-q', root).oninput = debounce((e) => { SP.q = e.target.value; SP.tbl.page = 1; draw(); }, 150);
  $('#sp-s', root).onchange = (e) => { SP.status = e.target.value; SP.tbl.page = 1; draw(); };
}

async function specDetail(specId, refresh) {
  const r = await tryApi('specs.get', { spec_id: specId }); if (!r) return;
  const s = r.spec, canEdit = can('specs.update') && (isAdmin() || S.meta.settings.sales_update_specs) && s.status === 'Active';
  const m = openModal('<div class="dialog-h"><h2>' + esc(s.model_name) + ' <span class="muted" style="font-size:14px">· ' + esc(s.customer_name) + ' · v' + s.version + ' · ' + esc(s.status) + '</span></h2></div><div class="dialog-b stack">' +
    '<div class="kv">' + kvi('Resin type', esc(s.resin_type)) + kvi('Colour', esc(s.color)) + kvi('First saved from', s.source_order_id ? '<a href="#order/' + esc(s.source_order_id) + '" data-go>' + esc(s.source_order_id) + '</a>' : '') + kvi('Last updated', fmtTs(s.updated_at) + ', ' + esc(s.updated_by)) + '</div>' +
    '<div class="tbl-wrap"><table class="t"><thead><tr><th>#</th><th>Pad</th><th class="num">Length</th><th class="num">Width</th><th class="num">Thickness</th><th class="num">Distributor</th></tr></thead><tbody>' + s.pads.map((p, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(p.pad_type) + '</td><td class="num">' + p.length_mm + '</td><td class="num">' + p.width_mm + '</td><td class="num">' + p.thickness_mm + '</td><td class="num">' + p.distributor_mm + '</td></tr>').join('') + '</tbody></table></div>' +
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
