'use strict';
/* ---------- Raw Material › RM & Supplier Master ---------- */
const RMM = { q: '', type: '', status: 'Active', tbl: {}, data: null };
const SUP_FIELDS = [['supplier_name', 'Supplier name', { max: 200, cls: 'span2' }], ['contact_person', 'Contact person', { max: 120 }], ['phone', 'Phone number', { max: 40, inputmode: 'tel' }],
  ['email', 'Email address', { max: 200, type: 'email' }], ['gstin', 'GSTIN', { max: 15, attrs: 'style="text-transform:uppercase"' }], ['city', 'City', { max: 100 }],
  ['payment_terms', 'Payment terms', { max: 120, ph: 'e.g. 30 days from invoice' }], ['address', 'Complete address', { max: 500, type: 'textarea', cls: 'span2' }]];

async function pageRmMaster(root) {
  root.innerHTML = pageHead('RM & Supplier Master', 'Approved raw materials, their suppliers and the specification agreed for each material–supplier pair.',
    '<button class="btn" id="mm-exp">Export CSV</button>' + (can('rm.master.save') ? '<button class="btn primary" id="mm-add">' + icon('plus') + 'Register material / supplier</button>' : '')) + '<div id="mm-body" class="loading">Loading…</div>';
  let meta, d;
  try { [meta, d] = await Promise.all([rmMeta(), api('rm.master.list')]); } catch (e) { $('#mm-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  RMM.data = d; const reload = () => pageRmMaster(root);
  const s = d.stats, canSave = can('rm.master.save'), canRule = can('rm.rules.save');
  const body = $('#mm-body', root); body.className = '';
  body.innerHTML = rmStats([['Total Raw Materials', s.total_materials], ['Total Suppliers', s.total_suppliers], ['Active Materials', s.active_materials], ['Material Types', s.material_types, 'in use']]) +
    '<div class="toolbar"><div class="f wide"><label for="mm-q">Search directory</label><input id="mm-q" type="search" placeholder="RM ID, grade, supplier, specification" value="' + esc(RMM.q) + '"></div>' +
    '<div class="f"><label for="mm-t">Type</label>' + rmSel('id="mm-t"', meta.types.map((x) => [x, x]), RMM.type, 'All types') + '</div>' +
    '<div class="f"><label for="mm-s">Status</label>' + rmSel('id="mm-s"', ['Active', 'Inactive', 'All'].map((x) => [x, x]), RMM.status, false) + '</div></div>' +
    '<div id="mm-dir"></div>' +
    '<div class="panel"><div class="ph"><h3>Suppliers</h3><span class="muted small">One supplier can supply many materials</span></div><div class="pb" id="mm-sup"></div></div>' +
    '<div class="panel"><div class="ph"><h3>Approved specification rules</h3><span class="grow"></span>' + (canRule ? '<button class="btn sm" id="mm-radd">' + icon('plus') + 'Add rule</button>' : '') + '</div><div class="pb"><div class="small muted" style="margin-bottom:8px">Sales records only a resin type and colour per model. These rules say which approved materials satisfy them. Where no rule exists the system asks for manual verification; it never assumes.</div><div id="mm-rules"></div></div></div>' +
    '<div class="panel"><div class="ph"><h3>Departments</h3><span class="muted small">Shown in the Material Issue and Return forms</span></div><div class="pb" id="mm-dep"></div></div>';

  const dirCols = [{ key: 'rm_id', label: 'RM ID', cls: 'mono nowrap' }, { key: 'rm_type', label: 'Type' }, { key: 'grade', label: 'Grade / name' },
    { key: 'supplier_name', label: 'Supplier', html: (r) => esc(r.supplier_name) + ' <span class="muted mono small">' + esc(r.supplier_id) + '</span>' },
    { key: 'specification', label: 'Specifications', html: (r) => '<span title="' + esc(r.specification) + '">' + esc(r.specification.length > 60 ? r.specification.slice(0, 57) + '…' : r.specification) + '</span>' },
    { key: 'status', label: 'Status', html: (r) => rmPill(r.status) },
    { key: 'act', label: '', nosort: true, cls: 'act', html: (r) => '<button class="btn sm" data-view="' + esc(r.map_id) + '">' + icon('eye') + 'View</button>' + (canSave ? '<button class="btn sm" data-edit="' + esc(r.map_id) + '">' + icon('edit') + 'Edit</button>' : '') }];
  const filtered = () => { const q = norm(RMM.q); return d.directory.filter((r) => (!RMM.type || r.rm_type === RMM.type) && (RMM.status === 'All' || r.status === RMM.status) && (!q || norm([r.rm_id, r.rm_type, r.grade, r.supplier_name, r.supplier_id, r.specification].join(' ')).includes(q))); };
  const draw = () => {
    const box = $('#mm-dir', root), list = filtered();
    if (!d.directory.length) { box.innerHTML = '<div class="panel"><div class="empty"><b>No raw materials registered yet</b>' + (canSave ? 'Register the first material with its supplier.<br><br><button class="btn primary" id="mm-add2">' + icon('plus') + 'Register material / supplier</button>' : 'Ask Stores or an administrator to register materials.') + '</div></div>'; const b = $('#mm-add2', box); if (b) b.onclick = () => rmRegisterDialog(reload); return; }
    const t = tableHtml(dirCols, list, { state: RMM.tbl });
    box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No records match</b>Change the search or the filters.</div></div>';
    bindTable(box, RMM.tbl, draw);
    $$('[data-view]', box).forEach((b) => b.onclick = () => rmViewDialog(d.directory.find((x) => x.map_id === b.dataset.view)));
    $$('[data-edit]', box).forEach((b) => b.onclick = () => rmEditDialog(d, d.directory.find((x) => x.map_id === b.dataset.edit), reload));
  };
  draw();
  $('#mm-q', root).addEventListener('input', debounce((e) => { RMM.q = e.target.value; RMM.tbl.page = 1; draw(); }, 150));
  $('#mm-t', root).onchange = (e) => { RMM.type = e.target.value; RMM.tbl.page = 1; draw(); };
  $('#mm-s', root).onchange = (e) => { RMM.status = e.target.value; RMM.tbl.page = 1; draw(); };
  const add = $('#mm-add', root); if (add) add.onclick = () => rmRegisterDialog(reload);
  $('#mm-exp', root).onclick = () => rmExport('rm-supplier-directory', [{ key: 'rm_id', label: 'RM ID' }, { key: 'rm_type', label: 'Type' }, { key: 'grade', label: 'Grade' }, { key: 'supplier_id', label: 'Supplier ID' }, { key: 'supplier_name', label: 'Supplier' }, { key: 'city', label: 'City' }, { key: 'specification', label: 'Specification' }, { key: 'status', label: 'Status' }], filtered());

  $('#mm-sup', root).innerHTML = d.suppliers.length ? tableHtml([{ key: 'supplier_id', label: 'ID', cls: 'mono nowrap' }, { key: 'supplier_name', label: 'Supplier' }, { key: 'contact_person', label: 'Contact' }, { key: 'phone', label: 'Phone', cls: 'nowrap' }, { key: 'city', label: 'City' },
    { key: 'gstin', label: 'GSTIN', cls: 'mono nowrap' }, { key: 'payment_terms', label: 'Payment terms' }, { key: 'materials', label: 'Materials', num: true }, { key: 'status', label: 'Status', html: (r) => rmPill(r.status) },
    { key: 'act', label: '', nosort: true, cls: 'act', html: (r) => canSave ? '<button class="btn sm" data-sedit="' + esc(r.supplier_id) + '">' + icon('edit') + 'Edit</button>' : '' }], d.suppliers, { state: {} }).html : rmNone('No suppliers yet');
  $$('[data-sedit]', root).forEach((b) => b.onclick = () => rmSupplierDialog(d.suppliers.find((x) => x.supplier_id === b.dataset.sedit), reload));

  const mats = {}; d.materials.forEach((m) => { mats[m.rm_id] = m; });
  $('#mm-rules', root).innerHTML = d.rules.length ? tableHtml([{ key: 'rule_id', label: 'Rule', cls: 'mono nowrap' }, { key: 'rm_type', label: 'Material type' },
    { key: 'attribute', label: 'Applies when', html: (r) => r.attribute === 'any' ? 'Any order' : (r.attribute === 'color' ? 'Colour is ' : 'Resin type is ') + '<b>' + esc(r.attr_value) + '</b>' },
    { key: 'approved_rm_ids', label: 'Approved materials', html: (r) => esc(r.approved_rm_ids.split(',').map((i) => (mats[i] ? mats[i].grade : i)).join(', ')) }, { key: 'status', label: 'Status', html: (r) => rmPill(r.status) },
    { key: 'act', label: '', nosort: true, cls: 'act', html: (r) => canRule ? '<button class="btn sm" data-redit="' + esc(r.rule_id) + '">' + icon('edit') + 'Edit</button>' : '' }], d.rules, { state: {} }).html : rmNone('No rules yet. Every material line against a sales order will need manual verification until rules are added.');
  $$('[data-redit]', root).forEach((b) => b.onclick = () => rmRuleDialog(d, d.rules.find((x) => x.rule_id === b.dataset.redit), meta, reload));
  const radd = $('#mm-radd', root); if (radd) radd.onclick = () => rmRuleDialog(d, null, meta, reload);
  $('#mm-dep', root).innerHTML = '<div class="row">' + meta.departments.map((x) => '<span class="chip">' + esc(x) + '</span>').join('') + (isAdmin() ? '<button class="btn sm" id="mm-dedit">' + icon('edit') + 'Edit departments</button>' : '') + '</div>';
  const de = $('#mm-dedit', root); if (de) de.onclick = () => rmDeptDialog(meta, async () => { await rmMeta(true); reload(); });
}

function rmSupFields(vals, ro) { return SUP_FIELDS.map((f) => fld(f[1], f[0], vals ? vals[f[0]] : '', Object.assign({ req: 1, ro: ro }, f[2]))).join(''); }

async function rmRegisterDialog(onDone) {
  const meta = await rmMeta(), d = RMM.data || await api('rm.master.list');
  const sups = d.suppliers.filter((x) => x.status === 'Active');
  const m = openModal('<div class="dialog-h"><h2>Register raw material</h2><div class="small muted">A supplier is entered once; after that pick it from the list.</div></div><div class="dialog-b stack" id="rg"><div class="grid">' +
    fld('Raw material type', 'rm_type', '', { type: 'select', options: meta.types, req: 1 }) + fld('Raw material grade / name', 'grade', '', { req: 1, max: 120, list: 'rg-grades' }) +
    '<div class="f span2" data-field="supplier_id"><label for="rg-s">Supplier name <span class="req">*</span></label>' + rmSel('id="rg-s" data-f="supplier_id"', [['__new', '+ Add a new supplier']].concat(sups.map((x) => [x.supplier_id, x.supplier_name + ' · ' + x.city])), '', 'Select supplier…') + '<div class="err"></div></div></div>' +
    '<datalist id="rg-grades">' + d.materials.map((x) => '<option value="' + esc(x.grade) + '">').join('') + '</datalist>' +
    '<details open class="more"><summary>Additional supplier details &amp; material specifications</summary><div class="grid" id="rg-sup" style="margin-top:10px">' + rmSupFields(null, false) +
    fld('Material specifications for this supplier', 'specification', '', { type: 'textarea', rows: 3, req: 1, max: 2000, cls: 'full', hint: 'Grade, viscosity, pack size, standard — whatever Stores and QC check the material against. Saved against this material–supplier pair only.' }) + '</div></details>' +
    '<div class="banner crit" id="rg-e" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rg-save">Register</button></div>', { wide: true });
  const root = m.el, supSel = $('#rg-s', root);
  const fillSup = () => {
    const sid = supSel.value, s = d.suppliers.find((x) => x.supplier_id === sid);
    SUP_FIELDS.forEach((f) => { const el = $('[data-f="' + f[0] + '"]', root); el.value = s ? s[f[0]] : ''; el.readOnly = !!s; });
    $('#rg-sup', root).classList.toggle('locked', !!s);
  };
  supSel.onchange = fillSup; fillSup();
  $('#rg-save', root).onclick = async () => {
    clearErrors(root); const e = $('#rg-e', root); e.hidden = true;
    const sid = supSel.value, payload = { kind: 'register', rm_type: val(root, 'rm_type'), grade: val(root, 'grade'), specification: val(root, 'specification') };
    if (sid === '__new') payload.supplier = SUP_FIELDS.reduce((o, f) => { o[f[0]] = val(root, f[0]); return o; }, {}); else payload.supplier_id = sid;
    const b = $('#rg-save', root); b.disabled = true;
    try { const r = await api('rm.master.save', payload); m.close(); toast('Registered ' + r.rm_id + ' with ' + r.supplier_id); onDone(); }
    catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details); if (loose.length || !err.details) { e.textContent = loose.join(' ') || err.message; e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}

async function rmViewDialog(r) {
  const m = openModal('<div class="dialog-h"><h2>' + esc(r.rm_id) + ' · ' + esc(r.grade) + '</h2><div>' + rmPill(r.status) + ' <span class="muted">' + esc(r.rm_type) + ' from ' + esc(r.supplier_name) + '</span></div></div><div class="dialog-b stack" id="vw">' +
    '<div class="kv">' + rmKv('RM ID', '<span class="mono">' + esc(r.rm_id) + '</span>') + rmKv('Type', esc(r.rm_type)) + rmKv('Grade / name', esc(r.grade)) + rmKv('Material status', rmPill(r.material_status)) + rmKv('Supplier', esc(r.supplier_name) + ' <span class="mono muted">' + esc(r.supplier_id) + '</span>') +
    rmKv('Supplier status', rmPill(r.supplier_status)) + rmKv('This pair', rmPill(r.map_status)) + rmKv('Last updated', esc(r.updated_by) + ', ' + fmtTs(r.updated_at)) + '</div>' +
    '<div><div class="lbl">Material specification (this supplier)</div><div class="specbox">' + esc(r.specification) + '</div></div>' +
    '<div><div class="lbl">Approved suppliers of this material</div><div id="vw-o" class="muted small">Loading…</div></div><div><div class="lbl">Change history</div><div id="vw-h" class="muted small">Loading…</div></div></div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true });
  const d = RMM.data;
  $('#vw-o', m.el).innerHTML = '<div class="row">' + d.directory.filter((x) => x.rm_id === r.rm_id).map((x) => '<span class="chip">' + esc(x.supplier_name) + ' ' + rmPill(x.status) + '</span>').join('') + '</div>';
  const h = await rmAudit([r.map_id, r.rm_id, r.supplier_id]); $('#vw-h', m.el).innerHTML = rmAuditHtml(h);
}

function rmEditDialog(d, r, onDone) {
  const mat = d.materials.find((x) => x.rm_id === r.rm_id), map = r;
  const m = openModal('<div class="dialog-h"><h2>Edit ' + esc(r.rm_id) + ' · ' + esc(r.grade) + '</h2><div class="small muted">Every change is recorded with your name and reason. Nothing is deleted: mark records Inactive instead.</div></div><div class="dialog-b stack" id="ed"><div class="grid">' +
    fld('Grade / name', 'grade', mat.grade, { req: 1, max: 120 }) + fld('Material status', 'material_status', mat.status, { type: 'select', options: ['Active', 'Inactive'], blank: false }) +
    fld('Specification (' + r.supplier_name + ')', 'specification', r.specification, { type: 'textarea', rows: 3, req: 1, max: 2000, cls: 'full' }) + fld('Status with this supplier', 'map_status', r.map_status, { type: 'select', options: ['Active', 'Inactive'], blank: false }) + '</div>' +
    '<div class="f" data-field="reason"><label for="f-reason">Reason for the change <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div><div class="banner crit" id="ed-e" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ed-save">Save changes</button></div>', { wide: true });
  const root = m.el;
  $('#ed-save', root).onclick = async () => {
    clearErrors(root); const e = $('#ed-e', root); e.hidden = true; const reason = val(root, 'reason'), calls = [];
    if (val(root, 'grade') !== mat.grade || val(root, 'material_status') !== mat.status) calls.push(['rm.master.save', { kind: 'material', rm_id: mat.rm_id, grade: val(root, 'grade'), status: val(root, 'material_status'), reason: reason, expected_version: mat.version }]);
    if (val(root, 'specification') !== map.specification || val(root, 'map_status') !== map.map_status) calls.push(['rm.master.save', { kind: 'mapping', map_id: map.map_id, specification: val(root, 'specification'), status: val(root, 'map_status'), reason: reason, expected_version: map.map_version }]);
    if (!calls.length) { m.close(); return; }
    const b = $('#ed-save', root); b.disabled = true;
    try { for (const c of calls) await api(c[0], c[1]); m.close(); toast('Saved'); onDone(); }
    catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details); if (loose.length) { e.textContent = loose.join(' '); e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}

function rmSupplierDialog(s, onDone) {
  const m = openModal('<div class="dialog-h"><h2>Edit supplier ' + esc(s.supplier_id) + '</h2></div><div class="dialog-b stack"><div class="grid" id="se">' + rmSupFields(s, false) + fld('Status', 'status', s.status, { type: 'select', options: ['Active', 'Inactive'], blank: false }) + '</div>' +
    '<div class="f" data-field="reason"><label for="f-reason">Reason for the change <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div><div class="banner crit" id="se-e" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="se-save">Save changes</button></div>', { wide: true });
  const root = m.el;
  $('#se-save', root).onclick = async () => {
    clearErrors(root); const e = $('#se-e', root), b = $('#se-save', root); e.hidden = true; b.disabled = true;
    const sup = SUP_FIELDS.reduce((o, f) => { o[f[0]] = val(root, f[0]); return o; }, { supplier_id: s.supplier_id, status: val(root, 'status'), expected_version: s.version });
    try { await api('rm.master.save', { kind: 'supplier', supplier: sup, reason: val(root, 'reason'), expected_version: s.version }); m.close(); toast('Supplier saved'); onDone(); }
    catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details); if (loose.length) { e.textContent = loose.join(' '); e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}

function rmRuleDialog(d, rule, meta, onDone) {
  rule = rule || {}; const edit = !!rule.rule_id, mats = d.materials.filter((x) => x.status === 'Active');
  const m = openModal('<div class="dialog-h"><h2>' + (edit ? 'Edit rule ' + esc(rule.rule_id) : 'Add specification rule') + '</h2><div class="small muted">Which approved materials satisfy what a sales order requires.</div></div><div class="dialog-b stack" id="ru"><div class="grid">' +
    fld('Material type', 'rm_type', rule.rm_type, { type: 'select', options: meta.types, req: 1 }) +
    fld('Applies when', 'attribute', rule.attribute, { type: 'select', options: ['resin_type', 'color', 'any'], req: 1, blank: false, hint: 'resin_type / color come from the sales order model; “any” applies to every order.' }) +
    fld('Resin type or colour', 'attr_value', rule.attr_value, { max: 60, list: 'ru-vals', hint: 'Exactly as typed in the sales order, e.g. Dura or Green.' }) + (edit ? fld('Status', 'status', rule.status, { type: 'select', options: ['Active', 'Inactive'], blank: false }) : '') + '</div>' +
    '<datalist id="ru-vals">' + (S.meta.enums.resins || []).map((x) => '<option value="' + esc(x) + '">').join('') + '</datalist>' +
    '<div class="f" data-field="approved_rm_ids"><label>Approved materials <span class="req">*</span></label><div id="ru-mats" class="checks"></div><div class="err"></div></div>' + fld('Note', 'note', rule.note, { max: 300 }) +
    '<div class="f" data-field="reason"><label for="f-reason">Reason <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div><div class="banner crit" id="ru-e" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ru-save">Save rule</button></div>', { wide: true });
  const root = m.el, chosen = new Set(String(rule.approved_rm_ids || '').split(',').filter(Boolean));
  const drawMats = () => { const t = val(root, 'rm_type'); $('#ru-mats', root).innerHTML = t ? (mats.filter((x) => x.rm_type === t).map((x) => '<label class="chk"><input type="checkbox" value="' + esc(x.rm_id) + '"' + (chosen.has(x.rm_id) ? ' checked' : '') + '> ' + esc(x.grade) + ' <span class="muted mono small">' + esc(x.rm_id) + '</span></label>').join('') || '<span class="muted small">No active ' + esc(t) + ' materials registered.</span>') : '<span class="muted small">Select the material type first.</span>'; };
  drawMats(); $('[data-f="rm_type"]', root).onchange = () => { chosen.clear(); drawMats(); };
  $('#ru-mats', root).addEventListener('change', (ev) => { if (ev.target.checked) chosen.add(ev.target.value); else chosen.delete(ev.target.value); });
  const toggle = () => { const any = val(root, 'attribute') === 'any'; $('[data-f="attr_value"]', root).disabled = any; if (any) $('[data-f="attr_value"]', root).value = ''; }; toggle(); $('[data-f="attribute"]', root).onchange = toggle;
  $('#ru-save', root).onclick = async () => {
    clearErrors(root); const e = $('#ru-e', root); e.hidden = true; const b = $('#ru-save', root); b.disabled = true;
    const r = { rule_id: rule.rule_id, expected_version: rule.version, rm_type: val(root, 'rm_type'), attribute: val(root, 'attribute'), attr_value: val(root, 'attr_value'), approved_rm_ids: Array.from(chosen), note: val(root, 'note'), status: edit ? val(root, 'status') : 'Active' };
    try { await api('rm.rules.save', { rule: r, reason: val(root, 'reason') }); m.close(); toast('Rule saved'); onDone(); }
    catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details); if (loose.length) { e.textContent = loose.join(' '); e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}

function rmDeptDialog(meta, onDone) {
  const m = openModal('<div class="dialog-h"><h2>Departments</h2><div class="small muted">One per line. Existing issues keep the department they were made to.</div></div><div class="dialog-b stack">' + fld('Departments', 'departments', meta.departments.join('\n'), { type: 'textarea', rows: 9 }) +
    '<div class="f" data-field="reason"><label for="f-reason">Reason <span class="req">*</span></label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="dp-save">Save</button></div>');
  $('#dp-save', m.el).onclick = async () => { clearErrors(m.el); try { await api('rm.departments.save', { departments: val(m.el, 'departments'), reason: val(m.el, 'reason') }); m.close(); toast('Departments saved'); onDone(); } catch (err) { showErrors(m.el, err.details || [{ path: 'departments', message: err.message }]); } };
}
