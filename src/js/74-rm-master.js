'use strict';
/* ---------- Raw Material › RM & Supplier Master (Phase 2) ----------
   One screen, two internal tabs (Raw Materials / Suppliers). Right-side drawers for Add / Edit, bulk actions, Excel import / export.
   Every rule (codes, duplicates, permissions, stock locks) is enforced by the backend (RMMaster.gs); this file only shows and collects. */
Object.assign(ICONS, {
  pausec: '<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>', playc: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l5 3.5-5 3.5z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5M3 17.5l9 5 9-5" opacity=".6"/>'
});
const RMM = { tab: 'materials', mq: '', mcat: '', mst: '', sq: '', smat: '', sst: '', msel: {}, ssel: {}, mtbl: {}, stbl: {}, data: null };
const rmUid = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const rmCatChip = (n) => { let h = 0; String(n).split('').forEach((c) => { h = (h * 31 + c.charCodeAt(0)) % 6; }); return '<span class="rmm-cat c' + h + '">' + esc(n) + '</span>'; };
const rmIconBtn = (ic, label, attrs, cls) => '<button type="button" class="rmm-ib ' + (cls || '') + '" title="' + esc(label) + '" aria-label="' + esc(label) + '" ' + attrs + '>' + icon(ic) + '</button>';
const rmKpis = (items) => '<div class="rmm-kpis">' + items.map((x) => '<div class="rmm-k"><span class="rmm-ki ' + x[2] + '">' + icon(x[3]) + '</span><div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div></div>').join('') + '</div>';

async function pageRmMaster(root) {
  const NO = (m) => { root.innerHTML = pageHead('RM & Supplier Master', '') + '<div class="banner warn">' + esc(m) + '</div>'; };
  if (!can('rm.mst.list')) return NO('Your account cannot open the RM & Supplier Master.');
  root.innerHTML = pageHead('RM & Supplier Master', 'Manage raw materials, suppliers and their specifications in one place.', (can('rm.rules.save') ? '<a class="btn" href="#rm/rules" id="rmm-rules">Specification rules &amp; departments</a>' : '')) +
    (window.__PREVIEW ? '<div class="banner warn rmm-pv"><b>Preview mode.</b> Records you add here are kept in this browser only. Nothing is saved to Google Sheets.</div>' : '') + '<div id="rmm-body" class="loading">Loading…</div>';
  let d; try { d = await api('rm.mst.list'); } catch (e) { const b = $('#rmm-body', root); if (b) b.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  RMM.data = d; const body = $('#rmm-body', root); if (!body) return; body.className = '';
  const reload = async () => { try { RMM.data = d = await api('rm.mst.list'); } catch (e) { toast(e.message, 'err'); return; } paint(); };
  const paint = () => {
    body.innerHTML = '<div class="rmm" id="rmm"><div class="rmm-tabs" role="tablist"><button role="tab" id="rmm-t-materials" aria-selected="' + (RMM.tab === 'materials') + '" data-tab="materials">' + icon('layers') + 'Raw Materials</button>' +
      '<button role="tab" id="rmm-t-suppliers" aria-selected="' + (RMM.tab === 'suppliers') + '" data-tab="suppliers">' + icon('users') + 'Suppliers</button></div><div id="rmm-pane" role="tabpanel"></div></div>';
    $$('[data-tab]', body).forEach((b) => { b.onclick = () => { RMM.tab = b.dataset.tab; paint(); }; });
    (RMM.tab === 'materials' ? drawMaterials : drawSuppliers)($('#rmm-pane', body));
  };

  /* ---------------------------------------------------------------- Raw Materials ---------------------------------------------------------------- */
  function matRows() {
    const q = norm(RMM.mq);
    return d.materials.filter((m) => (!RMM.mcat || m.category_id === RMM.mcat) && (!RMM.mst || m.status === RMM.mst) &&
      (!q || norm([m.material_code, m.material_name, m.category_name, m.specification, m.label, m.brand, m.gsm].join(' ')).includes(q)));
  }
  function drawMaterials(pane) {
    const s = d.stats, canAdd = can('rm.mat.save'), canSt = can('rm.mat.status'), canDel = can('rm.mat.delete');
    pane.innerHTML = rmKpis([['Total Materials', s.total_materials, 'k1', 'layers'], ['Active Materials', s.active_materials, 'k2', 'flask'], ['Inactive Materials', s.inactive_materials, 'k3', 'pausec']]) +
      '<div class="rmm-bar"><div class="rmm-f grow"><input id="mm-q" type="search" placeholder="Search by material name, code, category or specification" aria-label="Search materials" value="' + esc(RMM.mq) + '"></div>' +
      rmSel('id="mm-cat" aria-label="Category filter"', d.categories.map((c) => [c.category_id, c.category_name]), RMM.mcat, 'All Categories') + rmSel('id="mm-st" aria-label="Status filter"', [['Active', 'Active'], ['Inactive', 'Inactive']], RMM.mst, 'All Status') +
      (canAdd ? '<button class="btn primary" id="mm-add">' + icon('plus') + 'Add Material</button>' : '') + '</div>' +
      '<div class="rmm-bar sub"><button class="btn sm" id="mm-tpl">' + icon('download') + 'Download Import Template</button>' + (can('rm.mst.import.commit') ? '<button class="btn sm" id="mm-imp">Import Excel</button>' : '') +
      (can('rm.mst.export') ? '<button class="btn sm" id="mm-exp">Export Excel</button>' : '') + '<span class="grow"></span></div>' + bulkBar('mm') + '<div id="mm-tbl"></div>';
    const cols = [BD.col(RMM.msel, (r) => r.rm_id, (r) => r.material_code),
      { key: 'material_code', label: 'Material Code', cls: 'mono nowrap' }, { key: 'material_name', label: 'Material Name', html: (r) => '<b class="rmm-ell">' + esc(r.material_name) + '</b>' },
      { key: 'category_name', label: 'Category', html: (r) => rmCatChip(r.category_name) }, { key: 'specification', label: 'Specification / Grade', html: (r) => esc(r.specification || '—') + (r.gsm !== '' ? ' <span class="muted small">' + esc(r.gsm) + ' GSM</span>' : '') + (r.brand ? '<div class="muted small">' + esc(r.brand) + '</div>' : '') },
      { key: 'base_unit', label: 'Unit' }, { key: 'min_stock', label: 'Min. Stock', num: true, html: (r) => r.min_stock === '' ? '<span class="muted">—</span>' : rmQty(r.min_stock) },
      { key: 'suppliers', label: 'Linked Suppliers', sortVal: (r) => r.suppliers.length, html: (r) => r.suppliers.length ? '<button type="button" class="rmm-lk" data-view="' + esc(r.rm_id) + '" title="' + esc(r.suppliers.map((x) => x.supplier_name).join(', ')) + '">' + r.suppliers.length + (r.suppliers.length === 1 ? ' Supplier' : ' Suppliers') + '</button>' : '<span class="muted">None</span>' },
      { key: 'status', label: 'Status', html: (r) => rmPill(r.status) },
      { key: 'act', label: 'Actions', nosort: true, cls: 'rmm-act', html: (r) => rmIconBtn('eye', 'View ' + r.material_code, 'data-view="' + esc(r.rm_id) + '"') + (canAdd ? rmIconBtn('edit', 'Edit ' + r.material_code, 'data-edit="' + esc(r.rm_id) + '"') : '') +
        (canSt ? rmIconBtn(r.status === 'Active' ? 'pausec' : 'playc', (r.status === 'Active' ? 'Deactivate ' : 'Activate ') + r.material_code, 'data-tog="' + esc(r.rm_id) + '"') : '') + (canDel ? rmIconBtn('trash', 'Delete ' + r.material_code, 'data-del="' + esc(r.rm_id) + '"', 'dng') : '') }];
    const draw = () => {
      const list = matRows(), box = $('#mm-tbl', pane);
      const t = tableHtml(cols, list, { state: RMM.mtbl, compact: true, noun: 'material', perOptions: [10, 25, 50, 100], pageSize: 10 });
      box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>' + (d.materials.length ? 'No materials match' : 'No raw materials yet') + '</b>' + (d.materials.length ? 'Change the search or the filters.' : (canAdd ? 'Add the first material, or import a list from Excel.' : 'Ask an administrator to add materials.')) + '</div></div>';
      bindTable(box, RMM.mtbl, draw); BD.head(box); BD.bind(box, { sel: RMM.msel, one: 'Material', many: 'Materials' }); box.onchange = () => syncBar('mm', RMM.msel); syncBar('mm', RMM.msel);
      $$('[data-view]', box).forEach((b) => b.onclick = () => rmMatView(d.materials.find((x) => x.rm_id === b.dataset.view), reload));
      $$('[data-edit]', box).forEach((b) => b.onclick = () => rmMatDrawer(d, d.materials.find((x) => x.rm_id === b.dataset.edit), reload));
      $$('[data-tog]', box).forEach((b) => b.onclick = () => rmStatusFlow('rm.mat.status', 'material', [d.materials.find((x) => x.rm_id === b.dataset.tog)], null, reload));
      $$('[data-del]', box).forEach((b) => b.onclick = () => rmDeleteFlow('rm.mat.delete', 'material', [d.materials.find((x) => x.rm_id === b.dataset.del)], reload));
    };
    draw();
    $('#mm-q', pane).addEventListener('input', debounce((e) => { RMM.mq = e.target.value; RMM.mtbl.page = 1; draw(); }, 150));
    $('#mm-cat', pane).onchange = (e) => { RMM.mcat = e.target.value; RMM.mtbl.page = 1; draw(); }; $('#mm-st', pane).onchange = (e) => { RMM.mst = e.target.value; RMM.mtbl.page = 1; draw(); };
    const add = $('#mm-add', pane); if (add) add.onclick = () => rmMatDrawer(d, null, reload);
    $('#mm-tpl', pane).onclick = () => rmTemplate('materials', d);
    const imp = $('#mm-imp', pane); if (imp) imp.onclick = () => rmImport('materials', reload);
    const ex = $('#mm-exp', pane); if (ex) ex.onclick = () => rmExportKind('materials', Object.keys(RMM.msel).length ? Object.keys(RMM.msel) : matRows().map((x) => x.rm_id));
    bulkWire('mm', RMM.msel, 'material', () => d.materials, 'rm.mat.status', 'rm.mat.delete', reload, draw);
  }

  /* ---------------------------------------------------------------- Suppliers ---------------------------------------------------------------- */
  function supRows() {
    const q = norm(RMM.sq);
    return d.suppliers.filter((s) => (!RMM.smat || s.materials.some((m) => m.rm_id === RMM.smat)) && (!RMM.sst || s.status === RMM.sst) &&
      (!q || norm([s.supplier_code, s.supplier_name, s.gstin, s.contact_person, s.phone, s.city].join(' ')).includes(q)));
  }
  function drawSuppliers(pane) {
    const s = d.stats, canAdd = can('rm.sup.save'), canSt = can('rm.sup.status'), canDel = can('rm.sup.delete');
    pane.innerHTML = rmKpis([['Total Suppliers', s.total_suppliers, 'k1', 'users'], ['Active Suppliers', s.active_suppliers, 'k2', 'factory'], ['Inactive Suppliers', s.inactive_suppliers, 'k3', 'pausec']]) +
      '<div class="rmm-bar"><div class="rmm-f grow"><input id="sp-q" type="search" placeholder="Search by supplier name, code, GSTIN, contact or phone" aria-label="Search suppliers" value="' + esc(RMM.sq) + '"></div>' +
      rmSel('id="sp-mat" aria-label="Material filter"', d.materials.map((m) => [m.rm_id, m.material_code + ' · ' + m.label]), RMM.smat, 'All Materials') + rmSel('id="sp-st" aria-label="Status filter"', [['Active', 'Active'], ['Inactive', 'Inactive']], RMM.sst, 'All Status') +
      (canAdd ? '<button class="btn primary" id="sp-add">' + icon('plus') + 'Add Supplier</button>' : '') + '</div>' +
      '<div class="rmm-bar sub"><button class="btn sm" id="sp-tpl">' + icon('download') + 'Download Import Template</button>' + (can('rm.mst.import.commit') ? '<button class="btn sm" id="sp-imp">Import Excel</button>' : '') +
      (can('rm.mst.export') ? '<button class="btn sm" id="sp-exp">Export Excel</button>' : '') + '<span class="grow"></span></div>' + bulkBar('sp') + '<div id="sp-tbl"></div>';
    const cols = [BD.col(RMM.ssel, (r) => r.supplier_id, (r) => r.supplier_code), { key: 'supplier_code', label: 'Supplier Code', cls: 'mono nowrap' }, { key: 'supplier_name', label: 'Supplier Name', html: (r) => '<b class="rmm-ell">' + esc(r.supplier_name) + '</b>' },
      { key: 'materials', label: 'Materials Supplied', sortVal: (r) => r.materials.length, html: (r) => { const cats = Array.from(new Set(r.materials.map((m) => m.category_name))); return r.materials.length ? '<span title="' + esc(r.materials.map((m) => m.material_code + ' ' + m.label).join('\n')) + '">' + cats.slice(0, 3).map(rmCatChip).join(' ') + (cats.length > 3 ? ' <span class="muted small">+' + (cats.length - 3) + '</span>' : '') + ' <span class="muted small">(' + r.materials.length + ')</span></span>' : '<span class="muted">None linked</span>'; } },
      { key: 'contact_person', label: 'Contact Person', html: (r) => esc(r.contact_person || '—') }, { key: 'phone', label: 'Phone', cls: 'nowrap', html: (r) => esc(r.phone || '—') }, { key: 'gstin', label: 'GSTIN', cls: 'mono nowrap', html: (r) => esc(r.gstin || '—') }, { key: 'city', label: 'City', html: (r) => esc(r.city || '—') },
      { key: 'status', label: 'Status', html: (r) => rmPill(r.status) },
      { key: 'act', label: 'Actions', nosort: true, cls: 'rmm-act', html: (r) => rmIconBtn('eye', 'View ' + r.supplier_code, 'data-view="' + esc(r.supplier_id) + '"') + (canAdd ? rmIconBtn('edit', 'Edit ' + r.supplier_code, 'data-edit="' + esc(r.supplier_id) + '"') : '') +
        (canSt ? rmIconBtn(r.status === 'Active' ? 'pausec' : 'playc', (r.status === 'Active' ? 'Deactivate ' : 'Activate ') + r.supplier_code, 'data-tog="' + esc(r.supplier_id) + '"') : '') + (canDel ? rmIconBtn('trash', 'Delete ' + r.supplier_code, 'data-del="' + esc(r.supplier_id) + '"', 'dng') : '') }];
    const draw = () => {
      const list = supRows(), box = $('#sp-tbl', pane);
      const t = tableHtml(cols, list, { state: RMM.stbl, compact: true, noun: 'supplier', perOptions: [10, 25, 50, 100], pageSize: 10 });
      box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>' + (d.suppliers.length ? 'No suppliers match' : 'No suppliers yet') + '</b>' + (d.suppliers.length ? 'Change the search or the filters.' : (canAdd ? 'Add the first supplier, or import a list from Excel.' : 'Ask an administrator to add suppliers.')) + '</div></div>';
      bindTable(box, RMM.stbl, draw); BD.head(box); BD.bind(box, { sel: RMM.ssel, one: 'Supplier', many: 'Suppliers' }); box.onchange = () => syncBar('sp', RMM.ssel); syncBar('sp', RMM.ssel);
      $$('[data-view]', box).forEach((b) => b.onclick = () => rmSupView(d.suppliers.find((x) => x.supplier_id === b.dataset.view)));
      $$('[data-edit]', box).forEach((b) => b.onclick = () => rmSupDrawer(d, d.suppliers.find((x) => x.supplier_id === b.dataset.edit), reload));
      $$('[data-tog]', box).forEach((b) => b.onclick = () => rmStatusFlow('rm.sup.status', 'supplier', [d.suppliers.find((x) => x.supplier_id === b.dataset.tog)], null, reload));
      $$('[data-del]', box).forEach((b) => b.onclick = () => rmDeleteFlow('rm.sup.delete', 'supplier', [d.suppliers.find((x) => x.supplier_id === b.dataset.del)], reload));
    };
    draw();
    $('#sp-q', pane).addEventListener('input', debounce((e) => { RMM.sq = e.target.value; RMM.stbl.page = 1; draw(); }, 150));
    $('#sp-mat', pane).onchange = (e) => { RMM.smat = e.target.value; RMM.stbl.page = 1; draw(); }; $('#sp-st', pane).onchange = (e) => { RMM.sst = e.target.value; RMM.stbl.page = 1; draw(); };
    const add = $('#sp-add', pane); if (add) add.onclick = () => rmSupDrawer(d, null, reload);
    $('#sp-tpl', pane).onclick = () => rmTemplate('suppliers', d);
    const imp = $('#sp-imp', pane); if (imp) imp.onclick = () => rmImport('suppliers', reload);
    const ex = $('#sp-exp', pane); if (ex) ex.onclick = () => rmExportKind('suppliers', Object.keys(RMM.ssel).length ? Object.keys(RMM.ssel) : supRows().map((x) => x.supplier_id));
    bulkWire('sp', RMM.ssel, 'supplier', () => d.suppliers, 'rm.sup.status', 'rm.sup.delete', reload, draw);
  }
  paint();
}

/* ---------- bulk action bar (Raw Materials and Suppliers share it) ---------- */
const bulkBar = (p) => '<div class="bd-bar" id="' + p + '-bar" role="region" aria-label="Bulk actions" hidden><span class="bd-n" aria-live="polite"></span><span class="bd-sep" aria-hidden="true">|</span>' +
  (can(p === 'mm' ? 'rm.mat.status' : 'rm.sup.status') ? '<button type="button" class="btn sm" id="' + p + '-bdeact">Deactivate Selected</button><span class="bd-sep" aria-hidden="true">|</span>' : '') +
  (can(p === 'mm' ? 'rm.mat.delete' : 'rm.sup.delete') ? '<button type="button" class="btn danger sm" id="' + p + '-bdel">' + icon('trash') + 'Delete Selected</button><span class="bd-sep" aria-hidden="true">|</span>' : '') + '<button type="button" class="btn sm" id="' + p + '-bclear">Clear Selection</button></div>';
function syncBar(p, sel) { const bar = $('#' + p + '-bar'); if (!bar) return; const n = Object.keys(sel).length; bar.hidden = !n; const el = $('.bd-n', bar); if (el) el.textContent = n + ' ' + (p === 'mm' ? (n === 1 ? 'Material' : 'Materials') : (n === 1 ? 'Supplier' : 'Suppliers')) + ' Selected'; }
function bulkWire(p, sel, kind, rows, statusAct, delAct, reload, redraw) {
  const pick = () => Object.keys(sel).map((id) => rows().find((r) => (kind === 'material' ? r.rm_id : r.supplier_id) === id)).filter(Boolean);
  const clear = $('#' + p + '-bclear'); if (clear) clear.onclick = () => { Object.keys(sel).forEach((k) => delete sel[k]); redraw(); };
  const de = $('#' + p + '-bdeact'); if (de) de.onclick = () => { const r = pick(); if (r.length) rmStatusFlow(statusAct, kind, r, 'Inactive', () => { Object.keys(sel).forEach((k) => delete sel[k]); reload(); }); };
  const dl = $('#' + p + '-bdel'); if (dl) dl.onclick = () => { const r = pick(); if (r.length) rmDeleteFlow(delAct, kind, r, () => { Object.keys(sel).forEach((k) => delete sel[k]); reload(); }); };
}
const rmItemLabel = (kind, r) => kind === 'material' ? { label: r.material_code + ' · ' + r.label, sub: esc(r.category_name) + ' · ' + rmPill(r.status) } : { label: r.supplier_code + ' · ' + r.supplier_name, sub: esc(r.city || '') + ' · ' + rmPill(r.status) };
const rmIdOf = (kind, r) => kind === 'material' ? r.rm_id : r.supplier_id;
function rmResultToast(res, verb) {
  const sk = res.skipped || [];
  toast(res.done.length + ' ' + verb + (sk.length ? '; ' + sk.length + ' not changed: ' + sk.map((x) => (x.label || x.id) + ' — ' + x.reason).join(' ') : '') + ' (' + res.batch_ref + ')', sk.length ? 'err' : undefined);
}
/** Activate / deactivate: shows what will change, asks for a reason, then calls the backend. */
async function rmStatusFlow(action, kind, items, force, onDone) {
  const to = force || (items.every((x) => x.status === 'Active') ? 'Inactive' : 'Active'), nm = kind === 'material' ? 'material' : 'supplier';
  const list = '<div class="bd-list" role="list">' + items.map((r) => { const i = rmItemLabel(kind, r); return '<div class="bd-li" role="listitem"><b>' + esc(i.label) + '</b><span>' + i.sub + '</span></div>'; }).join('') + '</div>';
  const reason = await askReason((to === 'Inactive' ? 'Deactivate ' : 'Activate ') + items.length + ' ' + nm + (items.length === 1 ? '' : 's'), '<p>' + (to === 'Inactive' ? 'Inactive records stay in the history but cannot be selected for new transactions.' : 'Active records can be selected for new transactions again.') + '</p>' + list, to === 'Inactive' ? 'Deactivate' : 'Activate', to === 'Inactive');
  if (reason == null) return;
  const res = await tryApi(action, { ids: items.map((r) => rmIdOf(kind, r)), status: to, reason, confirm: true }); if (!res) return;
  rmResultToast(res, to === 'Inactive' ? 'deactivated' : 'activated'); onDone();
}
async function rmDeleteFlow(action, kind, items, onDone) {
  const nm = kind === 'material' ? 'material' : 'supplier';
  const res = await BD.confirmDelete({ title: 'Delete ' + items.length + ' ' + nm + (items.length === 1 ? '' : 's'), one: nm, many: nm + 's', ids: items.map((r) => rmIdOf(kind, r)), action,
    items: items.map((r) => rmItemLabel(kind, r)), note: 'This is a soft delete: the record is hidden and cannot be used for new transactions, but its history stays and a Super Admin can restore it. A material with stock on hand cannot be deleted.' });
  if (!res) return; rmResultToast(res, 'deleted'); onDone();
}

/* ---------- multi-select with chips, search and an optional "+ Add new" entry ---------- */
function rmMulti(host, o) {
  const sel = new Set(o.sel || []), items = o.items.slice();
  host.classList.add('rmm-ms');
  host.innerHTML = '<button type="button" class="rmm-ms-b" aria-haspopup="listbox" aria-expanded="false"><span class="rmm-chips"></span><span class="rmm-caret" aria-hidden="true">▾</span></button><div class="rmm-ms-p" hidden><input type="search" class="rmm-ms-q" placeholder="Search…" aria-label="Search list"><div class="rmm-ms-l" role="listbox" aria-multiselectable="true"></div>' +
    (o.onAdd ? '<button type="button" class="rmm-ms-add">+ ' + esc(o.addLabel) + '</button>' : '') + '</div>';
  const btn = $('.rmm-ms-b', host), pan = $('.rmm-ms-p', host), q = $('.rmm-ms-q', host), list = $('.rmm-ms-l', host), chips = $('.rmm-chips', host);
  const byId = (id) => items.find((x) => x.id === id);
  const drawChips = () => { chips.innerHTML = sel.size ? Array.from(sel).map((id) => { const it = byId(id); return '<span class="rmm-chip">' + esc(it ? it.label : id) + '<i role="button" tabindex="0" data-rm="' + esc(id) + '" aria-label="Remove ' + esc(it ? it.label : id) + '">×</i></span>'; }).join('') : '<span class="rmm-ph">' + esc(o.ph) + '</span>';
    $$('[data-rm]', chips).forEach((x) => { x.onclick = (e) => { e.stopPropagation(); sel.delete(x.dataset.rm); drawChips(); drawList(); if (o.onChange) o.onChange(); }; }); };
  const drawList = () => { const t = norm(q.value); list.innerHTML = items.filter((x) => !t || norm(x.label + ' ' + (x.sub || '')).includes(t)).map((x) => '<label class="rmm-opt"><input type="checkbox" value="' + esc(x.id) + '"' + (sel.has(x.id) ? ' checked' : '') + '><span>' + esc(x.label) + (x.sub ? '<small>' + esc(x.sub) + '</small>' : '') + '</span></label>').join('') || '<div class="muted small" style="padding:8px">' + esc(o.empty || 'Nothing to choose yet.') + '</div>';
    $$('input', list).forEach((c) => { c.onchange = () => { if (c.checked) sel.add(c.value); else sel.delete(c.value); drawChips(); if (o.onChange) o.onChange(); }; }); };
  const toggle = (open) => { pan.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) { q.value = ''; drawList(); q.focus(); } };
  btn.onclick = () => toggle(pan.hidden); q.oninput = drawList;
  const off = (e) => { if (!document.body.contains(host)) { document.removeEventListener('mousedown', off); return; } if (!host.contains(e.target)) toggle(false); }; document.addEventListener('mousedown', off);
  host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pan.hidden) { e.stopPropagation(); toggle(false); btn.focus(); } });
  const add = $('.rmm-ms-add', host); if (add) add.onclick = () => { toggle(false); o.onAdd((it) => { items.push(it); sel.add(it.id); drawChips(); if (o.onChange) o.onChange(); }); };
  drawChips();
  return { get: () => Array.from(sel), el: host };
}

/* ---------- category dialog (used inside Add Material and in Settings → Masters & Dropdowns) ---------- */
function rmCatDialog(cat, onSaved) {
  const edit = !!cat, reqId = rmUid();
  const m = openModal('<div class="dialog-h"><h2>' + (edit ? 'Edit category' : 'Add New Category') + '</h2><div class="small muted">' + (edit ? 'Renaming never changes the Material Codes already issued.' : 'The short code becomes part of every new Material Code, e.g. RM-<b>RES</b>-0001.') + '</div></div><div class="dialog-b stack" id="cd">' +
    fld('Category Name', 'category_name', edit ? cat.category_name : '', { req: 1, max: 60, ph: 'e.g. Packing Material' }) + fld('Category Short Code', 'short_code', edit ? cat.short_code : '', { max: 5, attrs: 'style="text-transform:uppercase"', hint: edit ? 'Changing it affects only materials created from now on; existing codes stay as they are.' : 'Suggested automatically; you can edit it.' }) +
    fld('Status', 'status', edit ? cat.status : 'Active', { type: 'select', options: ['Active', 'Inactive'], blank: false }) + (edit ? '<div class="f" data-field="reason"><label for="f-reason">Reason for the change</label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div>' : '') +
    '<div class="banner crit" id="cd-e" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cd-save">' + (edit ? 'Save category' : 'Save category') + '</button></div>');
  const root = m.el; let touched = edit;
  const sc = $('[data-f="short_code"]', root); sc.oninput = () => { touched = true; sc.value = sc.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  const nm = $('[data-f="category_name"]', root); if (!edit) nm.addEventListener('input', debounce(async () => { if (touched || nm.value.trim().length < 2) return; try { const r = await api('rm.mst.suggestCode', { category_name: nm.value }); if (!touched) sc.value = r.short_code; } catch (e) { /* suggestion only */ } }, 250));
  $('#cd-save', root).onclick = async () => {
    clearErrors(root); const e = $('#cd-e', root); e.hidden = true; const b = $('#cd-save', root); b.disabled = true;
    try { const r = await api('rm.cat.save', { request_id: reqId, category_id: edit ? cat.category_id : undefined, expected_version: edit ? cat.version : undefined, category_name: val(root, 'category_name'), short_code: val(root, 'short_code'), status: val(root, 'status'), reason: val(root, 'reason') }); m.close(); toast((edit ? 'Category saved' : 'Category added') + ' (' + (r.short_code || '') + ')'); onSaved(r); }
    catch (err) { b.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(root, err.details); if (loose.length) { e.textContent = loose.join(' '); e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}

/* ---------- Add / Edit Material drawer ---------- */
async function rmMatDrawer(d, mat, onDone) {
  const edit = !!mat, reqId = rmUid(), dr = prrDrawerShell(edit ? 'Edit Material' : 'Add Material', edit ? mat.material_code : 'Register a raw material or a stock-keeping variant', false);
  const ov = dr.el, bodyEl = $('#dr-b', ov), foot = $('#dr-f', ov); foot.hidden = false;
  const cats = d.categories.filter((c) => c.status === 'Active' || (edit && c.category_id === mat.category_id)), canCat = can('rm.cat.save'), canSup = can('rm.sup.save');
  const unitLocked = edit && mat.has_movements && mat.base_unit;
  bodyEl.innerHTML = '<div class="rmm-form" id="mf">' + fld('Material Name', 'material_name', edit ? mat.material_name : '', { req: 1, max: 120, ph: 'e.g. YY Wet Curtain Paper' }) +
    '<div class="f" data-field="category_id"><label for="f-category_id">Material Category <span class="req">*</span></label><select id="f-category_id" data-f="category_id"><option value="">Select Category</option>' + cats.map((c) => '<option value="' + esc(c.category_id) + '"' + (edit && mat.category_id === c.category_id ? ' selected' : '') + '>' + esc(c.category_name) + '</option>').join('') + (canCat ? '<option value="__new">+ Add New Category</option>' : '') + '</select><div class="err"></div></div>' +
    '<div class="rmm-two"><div class="f"><label for="f-code">Material Code</label><input id="f-code" readonly value="' + esc(edit ? mat.material_code : 'RM-XXX-0001') + '" aria-describedby="code-h"><div class="hint" id="code-h">' + (edit ? 'Permanent. It does not change if the name or category changes.' : 'Automatically generated. Provisional until saved.') + '</div></div>' +
    '<div data-field="specification" class="f"><label for="f-specification" id="spec-l">Specification / Grade</label><input id="f-specification" data-f="specification" maxlength="120" placeholder="e.g. Regular, Dura, Flexi, 93 GSM" value="' + esc(edit ? mat.specification : '') + '" autocomplete="off"><div class="err"></div></div></div>' +
    '<div class="rmm-two" id="paper-x" hidden>' + fld('Paper Company / Brand', 'brand', edit ? mat.brand : '', { max: 80, ph: 'e.g. YY' }) + fld('GSM', 'gsm', edit ? mat.gsm : '', { max: 6, inputmode: 'decimal', ph: 'e.g. 93' }) + '</div>' +
    '<div class="rmm-two">' + fld('Unit', 'base_unit', edit ? mat.base_unit : '', { type: 'select', options: d.units, req: 1, blank: 'Select Unit', ro: false, hint: unitLocked ? 'Locked: stock movements already exist for this material.' : '' }) + fld('Minimum Stock Level', 'min_stock', edit ? mat.min_stock : '', { max: 14, inputmode: 'decimal', ph: 'e.g. 500' }) + '</div>' +
    fld('Status', 'status', edit ? mat.status : 'Active', { type: 'select', options: ['Active', 'Inactive'], blank: false }) +
    '<div class="f" data-field="supplier_ids"><label>Linked Suppliers</label><div id="ms-sup"></div><div class="hint">One material can have several suppliers. Linking does not create stock.</div><div class="err"></div></div>' +
    (edit ? '<div class="f" data-field="reason"><label for="f-reason">Reason for the change (optional)</label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div>' : '') + '<div class="banner crit" id="mf-e" hidden></div></div>';
  foot.innerHTML = '<button class="btn" id="mf-cancel" type="button">Cancel</button><span class="grow"></span><button class="btn primary" id="mf-save" type="button">' + icon('check') + 'Save Material</button>';
  if (unitLocked) $('[data-f="base_unit"]', ov).disabled = true;
  const activeSup = d.suppliers.filter((s) => s.status === 'Active');
  const supItems = (list) => list.map((s) => ({ id: s.supplier_id, label: s.supplier_name, sub: s.supplier_code + (s.city ? ' · ' + s.city : '') }));
  const ms = rmMulti($('#ms-sup', ov), { items: supItems(activeSup), sel: edit ? mat.suppliers.map((s) => s.supplier_id) : [], ph: 'Select supplier(s)', empty: 'No active suppliers registered yet.', addLabel: 'Add New Supplier', onChange: () => { dr.touched = true; },
    onAdd: canSup ? (cb) => rmSupDrawer(d, null, async (r) => { const fresh = await api('rm.mst.list').catch(() => null); if (fresh) { RMM.data = fresh; Object.assign(d, { suppliers: fresh.suppliers, stats: fresh.stats }); const s = fresh.suppliers.find((x) => x.supplier_id === r.supplier_id); if (s) cb(supItems([s])[0]); } }, true) : null });
  const catSel = $('[data-f="category_id"]', ov), curCat = () => d.categories.find((c) => c.category_id === catSel.value);
  const refreshCat = async () => {
    const c = curCat(), core = c ? c.core_type || c.category_name : '';
    const labels = { Resin: 'Resin Grade / Type', Hardener: 'Hardener Type / Grade', Glue: 'Glue Grade / Type', Paper: 'Grade / Specification' };
    $('#spec-l', ov).textContent = labels[core] || 'Specification / Grade'; $('#paper-x', ov).hidden = core !== 'Paper';
    if (!edit) { const code = $('#f-code', ov); if (!c) code.value = 'RM-XXX-0001'; else { code.value = c.next_code; try { const r = await api('rm.mst.codePreview', { category_id: c.category_id }); if (catSel.value === c.category_id) code.value = r.code; } catch (e) { /* preview only */ } } }
  };
  let prev = catSel.value;
  catSel.onchange = () => { if (catSel.value === '__new') { catSel.value = prev; rmCatDialog(null, async (r) => { const fresh = await api('rm.mst.list').catch(() => null); if (!fresh) return; RMM.data = fresh; d.categories = fresh.categories; const o = document.createElement('option'); o.value = r.category_id; o.textContent = r.category_name; catSel.insertBefore(o, catSel.querySelector('[value="__new"]')); catSel.value = r.category_id; prev = catSel.value; dr.touched = true; refreshCat(); }); return; } prev = catSel.value; refreshCat(); };
  refreshCat();
  ov.addEventListener('input', () => { dr.touched = true; }); ov.addEventListener('change', () => { dr.touched = true; }); dr.dirty = () => !!dr.touched;
  $('#mf-cancel', ov).onclick = dr.tryClose;
  const save = $('#mf-save', ov);
  save.onclick = async () => {
    clearErrors(ov); const e = $('#mf-e', ov); e.hidden = true; save.disabled = true;
    const payload = { request_id: reqId, reason: val(ov, 'reason'), supplier_ids: ms.get(), material: { rm_id: edit ? mat.rm_id : undefined, expected_version: edit ? mat.version : undefined, material_name: val(ov, 'material_name'), category_id: catSel.value === '__new' ? '' : catSel.value,
      specification: val(ov, 'specification'), brand: $('#paper-x', ov).hidden ? '' : val(ov, 'brand'), gsm: $('#paper-x', ov).hidden ? '' : val(ov, 'gsm'), base_unit: val(ov, 'base_unit'), min_stock: val(ov, 'min_stock'), status: val(ov, 'status') } };
    try { const r = await api('rm.mat.save', payload); dr.dirty = null; dr.close(); toast(edit ? (r.changed ? 'Material saved' : 'No changes to save') : 'Material saved as ' + r.material_code); onDone(); }
    catch (err) { save.disabled = false; if (err.code === 'VALIDATION') { const loose = showErrors(ov, err.details); if (loose.length || !err.details) { e.textContent = loose.join(' ') || err.message; e.hidden = false; } } else { e.textContent = err.message; e.hidden = false; } }
  };
}

/* ---------- Add / Edit Supplier drawer ---------- */
async function rmSupDrawer(d, sup, onDone, nested) {
  const edit = !!sup, reqId = rmUid(), dr = prrDrawerShell(edit ? 'Edit Supplier' : 'Add Supplier', edit ? sup.supplier_code : 'Register a supplier', false);
  const ov = dr.el, bodyEl = $('#dr-b', ov), foot = $('#dr-f', ov); foot.hidden = false; if (nested) ov.style.zIndex = 95;
  const nextCode = (() => { let mx = 0; d.suppliers.forEach((s) => { const g = /(\d+)$/.exec(s.supplier_code || ''); if (g) mx = Math.max(mx, Number(g[1])); }); return 'SUP-' + String(mx + 1).padStart(4, '0'); })();
  const matItems = d.materials.filter((m) => m.status === 'Active').map((m) => ({ id: m.rm_id, label: m.material_code + ' · ' + m.label, sub: m.category_name }));
  const v = (k) => edit ? sup[k] || '' : '';
  bodyEl.innerHTML = '<div class="rmm-form" id="sf"><div class="rmm-two">' + fld('Supplier Name', 'supplier_name', v('supplier_name'), { req: 1, max: 200, ph: 'Enter supplier name' }) +
    '<div class="f"><label for="f-scode">Supplier Code</label><input id="f-scode" readonly value="' + esc(edit ? sup.supplier_code : nextCode) + '"><div class="hint">' + (edit ? 'Permanent.' : 'Automatically generated. Provisional until saved.') + '</div></div></div>' +
    '<div class="rmm-two"><div class="f" data-field="material_ids"><label>Materials Supplied</label><div id="ms-mat"></div><div class="err"></div></div>' + fld('Status', 'status', edit ? sup.status : 'Active', { type: 'select', options: ['Active', 'Inactive'], blank: false }) + '</div>' +
    '<details class="rmm-more" id="sf-more"' + (edit ? ' open' : '') + '><summary>Additional Details</summary><div class="rmm-more-b"><div class="rmm-two">' + fld('Contact Person', 'contact_person', v('contact_person'), { max: 120, ph: 'Enter contact person' }) +
    '<div class="f" data-field="phone"><label for="f-phone">Phone Number</label><div class="rmm-ph"><span>+91</span><input id="f-phone" data-f="phone" maxlength="40" inputmode="tel" placeholder="Enter phone number" value="' + esc(v('phone')) + '" autocomplete="off"></div><div class="err"></div></div></div>' +
    '<div class="rmm-two">' + fld('Email', 'email', v('email'), { max: 200, type: 'email', ph: 'Enter email address' }) + fld('GSTIN', 'gstin', v('gstin'), { max: 15, ph: 'Enter GSTIN', attrs: 'style="text-transform:uppercase"', hint: 'Format is checked only. The registration is not verified.' }) + '</div>' +
    fld('Complete Address', 'address', v('address'), { type: 'textarea', rows: 3, max: 500, ph: 'Enter complete address' }) +
    '<div class="rmm-two">' + fld('City', 'city', v('city'), { max: 100, ph: 'Enter city' }) + fld('Payment Terms', 'payment_terms', v('payment_terms'), { type: 'select', options: d.payment_terms.concat(v('payment_terms') && d.payment_terms.indexOf(v('payment_terms')) < 0 ? [v('payment_terms')] : []), blank: 'Select payment terms' }) + '</div>' +
    fld('Material Specifications / Remarks', 'remarks', v('remarks'), { type: 'textarea', rows: 3, max: 1000, ph: 'Enter material specifications, grade, or other relevant details' }) + '</div></details>' +
    (edit ? '<div class="f" data-field="reason"><label for="f-reason">Reason for the change (optional)</label><textarea id="f-reason" data-f="reason" rows="2" maxlength="500"></textarea><div class="err"></div></div>' : '') + '<div class="banner crit" id="sf-e" hidden></div></div>';
  foot.innerHTML = '<button class="btn" id="sf-cancel" type="button">Cancel</button><span class="grow"></span><button class="btn primary" id="sf-save" type="button">' + icon('check') + 'Save Supplier</button>';
  const ms = rmMulti($('#ms-mat', ov), { items: matItems, sel: edit ? sup.materials.map((m) => m.rm_id) : [], ph: 'Select material(s)', empty: 'No active materials registered yet. You can link them later.', addLabel: '', onChange: () => { dr.touched = true; } });
  ov.addEventListener('input', () => { dr.touched = true; }); ov.addEventListener('change', () => { dr.touched = true; }); dr.dirty = () => !!dr.touched;
  $('#sf-cancel', ov).onclick = dr.tryClose;
  const save = $('#sf-save', ov);
  const send = async (allowSame) => {
    clearErrors(ov); const e = $('#sf-e', ov); e.hidden = true; save.disabled = true;
    const s = { supplier_id: edit ? sup.supplier_id : undefined, expected_version: edit ? sup.version : undefined }; ['supplier_name', 'status', 'contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms', 'remarks'].forEach((k) => { s[k] = val(ov, k); });
    try { const r = await api('rm.sup.save', { request_id: reqId, reason: val(ov, 'reason'), allow_same_gstin: allowSame === true, material_ids: ms.get(), supplier: s }); dr.dirty = null; dr.close(); toast(edit ? (r.changed ? 'Supplier saved' : 'No changes to save') : 'Supplier saved as ' + r.supplier_code); onDone(r); }
    catch (err) {
      save.disabled = false;
      if (err.code === 'VALIDATION') {
        const dup = (err.details || []).find((x) => x.dup_gstin);
        if (dup && (err.details || []).length === 1) { $('#sf-more', ov).open = true; showErrors(ov, err.details); if (await confirmDialog('GSTIN already registered', '<p>' + esc(dup.message) + '</p>', 'Yes, different branch', false)) send(true); return; }
        if ((err.details || []).some((x) => ['contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms', 'remarks'].indexOf(x.path) >= 0)) $('#sf-more', ov).open = true;
        const loose = showErrors(ov, err.details); if (loose.length || !err.details) { e.textContent = loose.join(' ') || err.message; e.hidden = false; }
      } else { e.textContent = err.message; e.hidden = false; }
    }
  };
  save.onclick = () => send(false);
}

/* ---------- read-only views ---------- */
async function rmMatView(r, onDone) {
  const dr = prrDrawerShell(r.material_code, r.label, true), ov = dr.el, can2 = can('rm.mat.save');
  $('#dr-b', ov).innerHTML = '<div class="kv">' + rmKv('Material Code', '<span class="mono">' + esc(r.material_code) + '</span>') + rmKv('Material Name', esc(r.material_name)) + rmKv('Category', rmCatChip(r.category_name)) + rmKv('Specification / Grade', esc(r.specification)) + rmKv('GSM', esc(r.gsm)) + rmKv('Brand / Company', esc(r.brand)) +
    rmKv('Unit', esc(r.base_unit)) + rmKv('Minimum Stock', r.min_stock === '' ? '' : rmQty(r.min_stock)) + rmKv('Status', rmPill(r.status)) + rmKv('Created', esc(r.created_by) + ', ' + fmtTs(r.created_at)) + rmKv('Last updated', esc(r.updated_by) + ', ' + fmtTs(r.updated_at)) + rmKv('Material ID', '<span class="mono">' + esc(r.rm_id) + '</span>') + '</div>' +
    '<div><div class="lbl">Linked suppliers</div><div class="row">' + (r.suppliers.length ? r.suppliers.map((s) => '<span class="chip">' + esc(s.supplier_name) + ' <span class="mono muted small">' + esc(s.supplier_code) + '</span></span>').join('') : '<span class="muted small">None linked yet</span>') + '</div></div>' +
    '<div><div class="lbl">Change history</div><div id="vw-h" class="muted small">Loading…</div></div>';
  const f = $('#dr-f', ov); if (can2) { f.hidden = false; f.innerHTML = '<span class="grow"></span><button class="btn primary" id="vw-edit">' + icon('edit') + 'Edit</button>'; $('#vw-edit', ov).onclick = () => { dr.close(); rmMatDrawer(RMM.data, r, onDone); }; }
  const h = await rmAudit([r.rm_id]); const el = $('#vw-h', ov); if (el) el.innerHTML = rmAuditHtml(h);
}
async function rmSupView(r) {
  const dr = prrDrawerShell(r.supplier_code, r.supplier_name, true), ov = dr.el;
  $('#dr-b', ov).innerHTML = '<div class="kv">' + rmKv('Supplier Code', '<span class="mono">' + esc(r.supplier_code) + '</span>') + rmKv('Supplier Name', esc(r.supplier_name)) + rmKv('Status', rmPill(r.status)) + rmKv('Contact Person', esc(r.contact_person)) + rmKv('Phone', esc(r.phone)) + rmKv('Email', esc(r.email)) +
    rmKv('GSTIN', r.gstin ? '<span class="mono">' + esc(r.gstin) + '</span> <span class="muted small">(format checked, not verified)</span>' : '') + rmKv('City', esc(r.city)) + rmKv('Address', esc(r.address)) + rmKv('Payment Terms', esc(r.payment_terms)) + rmKv('Last updated', esc(r.updated_by) + ', ' + fmtTs(r.updated_at)) + '</div>' +
    (r.remarks ? '<div><div class="lbl">Material specifications / remarks</div><div class="specbox">' + esc(r.remarks) + '</div></div>' : '') +
    '<div><div class="lbl">Materials supplied</div><div class="row">' + (r.materials.length ? r.materials.map((m) => '<span class="chip">' + esc(m.label) + ' <span class="mono muted small">' + esc(m.material_code) + '</span></span>').join('') : '<span class="muted small">None linked yet</span>') + '</div></div>' +
    '<div><div class="lbl">Change history</div><div id="vw-h" class="muted small">Loading…</div></div>';
  const h = await rmAudit([r.supplier_id]); const el = $('#vw-h', ov); if (el) el.innerHTML = rmAuditHtml(h);
}

/* ---------- Excel: template, import, export ---------- */
const RMM_COLS = {
  materials: [['Material Name', 'material_name', ['materialname', 'name', 'material']], ['Category', 'category', ['category', 'materialcategory']], ['Specification / Grade', 'specification', ['specificationgrade', 'specification', 'grade', 'spec']], ['GSM', 'gsm', ['gsm']], ['Brand / Company', 'brand', ['brandcompany', 'brand', 'company', 'papercompanybrand']],
    ['Unit', 'unit', ['unit', 'uom']], ['Minimum Stock', 'min_stock', ['minimumstock', 'minstock', 'minimumstocklevel']], ['Status', 'status', ['status']], ['Linked Suppliers (codes or names, separated by ;)', 'suppliers', ['linkedsuppliers', 'suppliers', 'linkedsupplierscodesornamesseparatedby']], ['Material Code (ignored)', 'material_code', ['materialcode', 'materialcodeignored', 'code']]],
  suppliers: [['Supplier Name', 'supplier_name', ['suppliername', 'name']], ['Contact Person', 'contact_person', ['contactperson', 'contact']], ['Phone', 'phone', ['phone', 'phonenumber', 'mobile']], ['Email', 'email', ['email']], ['GSTIN', 'gstin', ['gstin', 'gst']], ['Address', 'address', ['address', 'completeaddress']], ['City', 'city', ['city']],
    ['Payment Terms', 'payment_terms', ['paymentterms']], ['Material Specifications / Remarks', 'remarks', ['materialspecificationsremarks', 'remarks', 'materialspecifications']], ['Status', 'status', ['status']], ['Materials Supplied (material codes, separated by ;)', 'materials', ['materialssupplied', 'materials', 'materialssuppliedmaterialcodesseparatedby']], ['Supplier Code (ignored)', 'supplier_code', ['suppliercode', 'suppliercodeignored', 'code']]]
};
const rmmStamp = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
function rmTemplate(kind, d) {
  const H = (a) => a.map((v) => ({ v, s: 1 })), B = (v) => ({ v, s: 4 }), cols = RMM_COLS[kind];
  const help = kind === 'materials' ? [[B('How to fill the Materials sheet')], ['1', 'One material or stock-keeping variant per row. Required: Material Name, Category, Unit. Paper also needs GSM or a Specification.'], ['2', 'Category must already exist (see the Lists sheet). New categories are added in Settings → Masters & Dropdowns.'],
    ['3', 'Material Code: leave blank. The system issues the code (RM-RES-0001 …); any code typed in the file is ignored.'], ['4', 'Linked Suppliers: supplier codes (SUP-0001) or exact names, separated by semicolons. Suppliers must already exist and be active.'], ['5', 'A material that already exists (same category, name, specification, GSM and brand) is reported as a duplicate and skipped. Up to 500 rows per file.']]
    : [[B('How to fill the Suppliers sheet')], ['1', 'One supplier per row. Required: Supplier Name. Everything else is optional.'], ['2', 'Supplier Code: leave blank. The system issues the code (SUP-0001 …); any code typed in the file is ignored.'], ['3', 'GSTIN is checked for format only. A GSTIN already used by another supplier is reported for review.'], ['4', 'Materials Supplied: material codes (RM-RES-0001), separated by semicolons. Materials must already exist and be active.'], ['5', 'A supplier with the same name is a duplicate and is skipped. Up to 500 rows per file.']];
  const sheets = [{ name: kind === 'materials' ? 'Materials' : 'Suppliers', rows: [H(cols.map((c) => c[0]))], widths: cols.map((c) => Math.max(16, Math.min(44, c[0].length + 4))) }, { name: 'Instructions', rows: help, widths: [5, 120] }];
  if (kind === 'materials') sheets.push({ name: 'Lists', rows: [H(['Categories', 'Units'])].concat(Array.from({ length: Math.max(d.categories.length, d.units.length) }, (_, i) => [d.categories[i] ? d.categories[i].category_name : '', d.units[i] || ''])), widths: [28, 14] });
  fgsXlsx('VGS-RM-' + (kind === 'materials' ? 'Material' : 'Supplier') + '-Import-Template', sheets);
}
async function rmExportKind(kind, ids) {
  const r = await tryApi('rm.mst.export', { kind, ids }); if (!r) return;
  const H = (a) => a.map((v) => ({ v, s: 1 })), cols = RMM_COLS[kind].filter((c) => c[1] !== 'material_code' && c[1] !== 'supplier_code'), codeCol = kind === 'materials' ? ['Material Code', 'material_code'] : ['Supplier Code', 'supplier_code'];
  const all = [codeCol].concat(cols.map((c) => [c[0].replace(/ \(.*\)$/, ''), c[1]]));
  fgsXlsx('VGS-RM-' + (kind === 'materials' ? 'Materials' : 'Suppliers') + '-' + rmmStamp(), [{ name: kind === 'materials' ? 'Materials' : 'Suppliers', rows: [H(all.map((c) => c[0]))].concat(r.rows.map((x) => all.map((c) => { const v = x[c[1]]; return v === undefined || v === null ? '' : (c[1] === 'gsm' || c[1] === 'min_stock') && v !== '' ? Number(v) : String(v); }))), widths: all.map((c) => Math.max(14, Math.min(40, c[0].length + 6))) },
    { name: 'Export details', rows: [[{ v: 'VGS RM master export', s: 4 }], ['Records', r.rows.length], ['Exported by', S.user.name], ['Exported on', rmmStamp()], ['Batch', r.batch_ref]], widths: [20, 50] }]);
  if (!window.__PREVIEW) toast(r.rows.length + ' record(s) exported');
}
function rmImport(kind, onDone) {
  const nm = kind === 'materials' ? 'materials' : 'suppliers', cols = RMM_COLS[kind];
  const m = openModal('<div class="dialog-h"><h2>Import ' + nm + ' from Excel</h2></div><div class="dialog-b" id="ri-body"></div><div class="dialog-f" id="ri-foot"></div>', { wide: true, locked: true });
  const body = $('#ri-body', m.el), foot = $('#ri-foot', m.el); let file = '';
  const step1 = (msg) => {
    body.innerHTML = '<p>Choose an Excel (.xlsx) or CSV file. Nothing is saved until you have seen the preview and confirmed.</p><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><input type="file" id="ri-file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"></div>' + (msg ? '<div class="banner crit" style="margin-top:10px">' + esc(msg) + '</div>' : '') +
      '<div class="small muted" style="margin-top:10px">IDs and codes are always issued by the system. Existing records are never overwritten. Up to 500 rows per file.</div>';
    foot.innerHTML = '<button class="btn" data-close>Cancel</button>'; $$('[data-close]', foot).forEach((b) => b.onclick = m.close); $('#ri-file', body).onchange = (e) => { const f = e.target.files[0]; if (f) load(f); };
  };
  const parse = (table) => {
    const idx = table.findIndex((r) => r.filter((c) => c !== '').length >= 2 && cols.some((c) => c[2].indexOf(cuxKey(r.find((x) => cuxKey(x) && c[2].indexOf(cuxKey(x)) >= 0) || '')) >= 0 && r.some((x) => c[2].indexOf(cuxKey(x)) >= 0)));
    if (idx < 0) return { noHeader: true };
    const head = table[idx].map(cuxKey), map = {}; cols.forEach((c) => { const i = head.findIndex((h) => c[2].indexOf(h) >= 0); if (i >= 0) map[c[1]] = i; });
    const req = kind === 'materials' ? ['material_name', 'category', 'unit'] : ['supplier_name'], missing = req.filter((k) => map[k] === undefined).map((k) => cols.find((c) => c[1] === k)[0]);
    const rows = []; table.slice(idx + 1).forEach((r, i) => { if (!r.some((c) => String(c).trim() !== '')) return; const o = { row: idx + i + 2 }; cols.forEach((c) => { o[c[1]] = map[c[1]] === undefined ? '' : String(r[map[c[1]]] == null ? '' : r[map[c[1]]]).trim(); }); rows.push(o); });
    return { rows, missing };
  };
  const load = async (f) => {
    file = f.name; body.innerHTML = '<div class="loading">Reading ' + esc(f.name) + '…</div>'; foot.innerHTML = '';
    let table; try { table = /\.csv$/i.test(f.name) ? csvRead(await f.text()).rows : (await xlsxRead(await f.arrayBuffer(), new RegExp(kind === 'materials' ? 'material' : 'supplier', 'i'))).rows; } catch (e) { step1(e.message); return; }
    const p = parse(table);
    if (p.noHeader || p.missing.length) { step1(p.noHeader ? 'No header row was found. Download the template to see the layout.' : 'These required columns are missing: ' + p.missing.join(', ') + '.'); return; }
    if (!p.rows.length) { step1('The file has a header but no data rows.'); return; }
    if (p.rows.length > 500) { step1('This file has ' + p.rows.length + ' rows. Upload at most 500 at a time.'); return; }
    let r; try { r = await api('rm.mst.import.check', { kind, rows: p.rows }); } catch (e) { step1(e.message); return; }
    preview(p.rows, r);
  };
  const tbl = (rows, res) => '<div class="tbl-wrap" style="max-height:340px"><table class="t"><thead><tr><th>Row</th><th>' + (kind === 'materials' ? 'Material' : 'Supplier') + '</th><th>Result</th><th>Details</th></tr></thead><tbody>' +
    res.map((x) => '<tr><td class="mono">' + x.row + '</td><td>' + esc(x.label || '—') + (x.code ? ' <span class="mono muted small">' + esc(x.code) + '</span>' : '') + '</td><td><span class="pill ' + (x.status === 'valid' ? 'ok' : x.status === 'duplicate' ? 'warn' : 'crit') + '">' + (x.status === 'valid' ? 'Valid' : x.status === 'duplicate' ? 'Duplicate' : 'Invalid') + '</span></td><td class="small">' + esc(x.errors.concat(x.notes).join(' ')) + '</td></tr>').join('') + '</tbody></table></div>';
  const preview = (rows, r) => {
    body.innerHTML = '<div class="row" style="gap:8px;margin-bottom:8px"><span class="pill ok">' + r.counts.valid + ' valid</span><span class="pill warn">' + r.counts.duplicate + ' duplicate</span><span class="pill crit">' + r.counts.invalid + ' invalid</span><span class="muted small">' + esc(file) + '</span></div>' + tbl(rows, r.rows) +
      '<div class="small muted" style="margin-top:8px">' + (r.counts.valid ? 'Only the valid rows will be imported. Duplicate and invalid rows are skipped and listed again after the import.' : 'Nothing can be imported from this file.') + '</div>';
    foot.innerHTML = '<button class="btn" data-close>Cancel</button><span class="grow"></span><button class="btn" id="ri-back">Choose another file</button>' + (r.counts.valid ? '<button class="btn primary" id="ri-go">Import ' + r.counts.valid + ' ' + nm + '</button>' : '');
    $$('[data-close]', foot).forEach((b) => b.onclick = m.close); $('#ri-back', foot).onclick = () => step1();
    const go = $('#ri-go', foot); if (go) go.onclick = async () => { go.disabled = true; let res; try { res = await api('rm.mst.import.commit', { kind, rows }); } catch (e) { go.disabled = false; toast(e.message, 'err'); return; } done(res); };
  };
  const done = (res) => {
    const bad = res.rows.filter((x) => x.status !== 'valid');
    body.innerHTML = '<div class="banner ok"><b>' + res.imported + ' ' + nm + ' imported</b> (' + esc(res.batch_ref) + '). ' + (bad.length ? bad.length + ' row(s) were not imported.' : 'Every row was imported.') + '</div>' + (bad.length ? tbl(rows0(res), bad) : '');
    foot.innerHTML = (bad.length ? '<button class="btn" id="ri-err">Download not-imported rows</button>' : '') + '<span class="grow"></span><button class="btn primary" id="ri-ok">Done</button>';
    $('#ri-ok', foot).onclick = () => { m.close(); onDone(); };
    const eb = $('#ri-err', foot); if (eb) eb.onclick = () => fgsXlsx('VGS-RM-Import-Errors-' + rmmStamp(), [{ name: 'Rows not imported', rows: [[{ v: 'Row', s: 1 }, { v: 'Record', s: 1 }, { v: 'Result', s: 1 }, { v: 'Reason', s: 1 }]].concat(bad.map((x) => [x.row, x.label, x.status, x.errors.join(' ')])), widths: [8, 36, 14, 100] }]);
  };
  const rows0 = (res) => res.rows;
  step1();
}

/* ---------- Specification rules & departments (kept from the earlier master; reachable from the master screen) ---------- */
async function pageRmRules(root) {
  root.innerHTML = pageHead('Specification Rules & Departments', 'Which approved materials satisfy a sales order, and the departments offered in Material Issue and Return.', '<a class="btn" href="#rm/master">' + icon('back') + 'Back to RM & Supplier Master</a>') + '<div id="mm-body" class="loading">Loading…</div>';
  let meta, d; try { [meta, d] = await Promise.all([rmMeta(), api('rm.master.list')]); } catch (e) { const b = $('#mm-body', root); if (b) b.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const reload = () => pageRmRules(root), canRule = can('rm.rules.save'), body = $('#mm-body', root); if (!body) return; body.className = '';
  body.innerHTML = '<div class="panel"><div class="ph"><h3>Approved specification rules</h3><span class="grow"></span>' + (canRule ? '<button class="btn sm" id="mm-radd">' + icon('plus') + 'Add rule</button>' : '') + '</div><div class="pb"><div class="small muted" style="margin-bottom:8px">Sales records only a resin type and colour per model. These rules say which approved materials satisfy them. Where no rule exists the system asks for manual verification; it never assumes.</div><div id="mm-rules"></div></div></div>' +
    '<div class="panel"><div class="ph"><h3>Departments</h3><span class="muted small">Shown in the Material Issue and Return forms</span></div><div class="pb" id="mm-dep"></div></div>';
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

/* ---------- Settings → Masters & Dropdowns: material categories ---------- */
async function setMasters(body) {
  if (!can('rm.cat.save')) { body.innerHTML = setPanel('Masters & Dropdowns', '', '<div class="banner warn">Your account cannot manage categories. Ask the Super Admin for the Categories permission.</div>'); return; }
  body.innerHTML = '<div class="loading">Loading…</div>'; let d;
  const load = async () => { try { d = await api('rm.mst.list'); } catch (e) { body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return false; } return true; };
  if (!(await load())) return;
  const paint = () => {
    body.innerHTML = setPanel('Material categories', 'Used by RM & Supplier Master. Categories are never deleted; deactivate one to stop new materials using it.', '<div class="row" style="margin-bottom:10px"><span class="grow"></span><button class="btn primary" id="mc-add">' + icon('plus') + 'Add Category</button></div>' +
      tableHtml([{ key: 'category_name', label: 'Category', html: (r) => '<b>' + esc(r.category_name) + '</b>' + (r.core_type ? ' <span class="muted small" title="Used by Resin Production">core</span>' : '') }, { key: 'short_code', label: 'Short Code', cls: 'mono' }, { key: 'next_code', label: 'Next Material Code', cls: 'mono nowrap' }, { key: 'materials', label: 'Linked Materials', num: true },
        { key: 'status', label: 'Status', html: (r) => rmPill(r.status) }, { key: 'act', label: 'Actions', nosort: true, cls: 'rmm-act', html: (r) => rmIconBtn('eye', 'Review materials in ' + r.category_name, 'data-rv="' + esc(r.category_id) + '"') + rmIconBtn('edit', 'Edit ' + r.category_name, 'data-ce="' + esc(r.category_id) + '"') +
          rmIconBtn(r.status === 'Active' ? 'pausec' : 'playc', (r.status === 'Active' ? 'Deactivate ' : 'Activate ') + r.category_name, 'data-ct="' + esc(r.category_id) + '"') }], d.categories, { state: {} }).html);
    $('#mc-add', body).onclick = () => rmCatDialog(null, async () => { if (await load()) paint(); });
    $$('[data-ce]', body).forEach((b) => b.onclick = () => rmCatDialog(d.categories.find((c) => c.category_id === b.dataset.ce), async () => { if (await load()) paint(); }));
    $$('[data-ct]', body).forEach((b) => b.onclick = async () => {
      const c = d.categories.find((x) => x.category_id === b.dataset.ct), to = c.status === 'Active' ? 'Inactive' : 'Active';
      const reason = await askReason((to === 'Inactive' ? 'Deactivate ' : 'Activate ') + c.category_name, '<p>' + (to === 'Inactive' ? 'New materials can no longer use this category. Existing materials, codes and history are not changed.' : 'New materials can use this category again.') + '</p>', to === 'Inactive' ? 'Deactivate' : 'Activate', to === 'Inactive'); if (reason == null) return;
      const r = await tryApi('rm.cat.save', { category_id: c.category_id, expected_version: c.version, category_name: c.category_name, short_code: c.short_code, status: to, reason }); if (!r) return; toast('Category ' + to.toLowerCase()); if (await load()) paint();
    });
    $$('[data-rv]', body).forEach((b) => b.onclick = () => { const c = d.categories.find((x) => x.category_id === b.dataset.rv), list = d.materials.filter((m) => m.category_id === c.category_id);
      openModal('<div class="dialog-h"><h2>' + esc(c.category_name) + ' — linked materials</h2><div class="small muted">' + list.length + ' material(s). Codes keep the prefix they were issued with.</div></div><div class="dialog-b">' + (list.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>Code</th><th>Material</th><th>Status</th></tr></thead><tbody>' + list.map((m) => '<tr><td class="mono">' + esc(m.material_code) + '</td><td>' + esc(m.label) + '</td><td>' + rmPill(m.status) + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('No materials in this category')) + '</div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true }); });
  };
  paint();
}

/* ---------- rules / departments dialogs (unchanged behaviour) ---------- */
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
