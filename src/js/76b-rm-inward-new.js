'use strict';
/* ---------- Raw Material › Material Inward (Phase 3) ----------
   Two internal tabs: New Inward Entry and Inward Register. Supplier receipt or Department Return on ONE form (no separate return screen).
   Every rule (stock movement, return limits, damaged -> quarantine, reasons, back-dating, permissions) is enforced by the backend (RMInward.gs). */
Object.assign(ICONS, { cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/>', saveb: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>', undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h11a5 5 0 010 10h-3"/>', stack: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5M3 17.5l9 5 9-5" opacity=".6"/>' });
Object.assign(typeof RM_ACT !== 'undefined' ? RM_ACT : {}, { INWARD_SUPPLIER: 'Supplier receipt posted', INWARD_RETURN: 'Department return posted', INWARD_REVERSE: 'Inward reversed', INWARD_EXPORT: 'Register exported' });
const RIN = { tab: 'new', q: '', from: '', to: '', type: '', party: '', mat: '', tbl: {}, meta: null };
const rinToday = () => (RIN.meta && RIN.meta.today) || todayIso();

/** Small searchable dropdown. items: [{id,label,sub,group}]. Returns { get, set, setItems }. */
function rinCombo(host, o) {
  let items = o.items || [], val = o.value || '', open = false, hi = -1;
  host.classList.add('rin-cmb');
  host.innerHTML = '<input type="text" class="rin-ci" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off" placeholder="' + esc(o.ph || 'Select…') + '"><span class="rin-caret" aria-hidden="true">▾</span><div class="rin-cl" role="listbox" hidden></div>';
  const inp = $('.rin-ci', host), list = $('.rin-cl', host); list.remove();
  const byId = (id) => items.find((x) => x.id === id);
  const shown = () => { const t = norm(inp.dataset.typing === '1' ? inp.value : ''); return items.filter((x) => !t || norm(x.label + ' ' + (x.sub || '')).includes(t)); };
  const paintInput = () => { const it = byId(val); inp.value = it ? it.label : ''; inp.dataset.typing = '0'; };
  const paintList = () => {
    const rows = shown(); let g = null, h = '';
    rows.forEach((x, i) => { if (x.group && x.group !== g) { g = x.group; h += '<div class="rin-cg">' + esc(g) + '</div>'; } h += '<div class="rin-co' + (x.id === val ? ' sel' : '') + (i === hi ? ' hi' : '') + '" role="option" data-id="' + esc(x.id) + '"><span>' + esc(x.label) + '</span>' + (x.sub ? '<small>' + esc(x.sub) + '</small>' : '') + '</div>'; });
    list.innerHTML = h || '<div class="rin-cn">' + esc(o.empty || 'Nothing matches') + '</div>'; if (open) place();
    $$('.rin-co', list).forEach((el) => { el.onmousedown = (e) => { e.preventDefault(); pick(el.dataset.id); }; });
  };
  /* the list is rendered in a portal on <body> (fixed position) so no card, table wrapper or scroll area can clip it; it opens upward when there is not enough room below */
  const place = () => {
    const r = inp.getBoundingClientRect(), vh = window.innerHeight, gap = 4, want = Math.min(260, list.scrollHeight + 2), below = vh - r.bottom - gap - 8, above = r.top - gap - 8, up = below < want && above > below, room = Math.max(120, up ? above : below);
    list.style.left = Math.max(4, Math.min(r.left, window.innerWidth - Math.max(r.width, 260) - 4)) + 'px'; list.style.width = Math.max(r.width, 260) + 'px'; list.style.maxHeight = Math.min(260, room) + 'px';
    if (up) { list.style.top = 'auto'; list.style.bottom = (vh - r.top + gap) + 'px'; } else { list.style.bottom = 'auto'; list.style.top = (r.bottom + gap) + 'px'; }
    list.classList.toggle('up', up);
  };
  const onMove = () => { if (open) place(); };
  const show = (v) => {
    open = v; inp.setAttribute('aria-expanded', String(v));
    if (v) { $$('.rin-cl.rin-portal').forEach((x) => { if (x !== list) x.remove(); }); hi = -1; list.classList.add('rin-portal'); document.body.appendChild(list); list.hidden = false; paintList(); place(); window.addEventListener('scroll', onMove, true); window.addEventListener('resize', onMove); }
    else { list.hidden = true; list.remove(); window.removeEventListener('scroll', onMove, true); window.removeEventListener('resize', onMove); paintInput(); }
  };
  const pick = (id) => { val = id; show(false); if (o.onChange) o.onChange(id); };
  inp.onfocus = () => { inp.select(); show(true); };
  inp.onclick = () => { if (!open) show(true); };
  inp.oninput = () => { inp.dataset.typing = '1'; hi = -1; if (!open) show(true); else paintList(); };
  inp.onblur = () => { setTimeout(() => { if (open) show(false); }, 120); };
  inp.onkeydown = (e) => {
    const rows = shown();
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(true); hi = Math.min(rows.length - 1, hi + 1); paintList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); hi = Math.max(0, hi - 1); paintList(); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); const r = rows[hi >= 0 ? hi : 0]; if (r) pick(r.id); }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); show(false); }
  };
  paintInput();
  return { get: () => val, set: (v) => { val = v || ''; paintInput(); }, setItems: (it) => { items = it; if (val && !byId(val)) val = ''; paintInput(); if (open) paintList(); }, input: inp };
}

async function pageInwardNew(root, startTab) {
  if (!can('rm.in.list')) { root.innerHTML = pageHead('Material Inward', '') + '<div class="banner warn">Your account cannot open Material Inward.</div>'; return; }
  RIN.tab = startTab || (can('rm.in.create') ? RIN.tab : 'register');
  if (RIN.tab === 'new' && !can('rm.in.create')) RIN.tab = 'register';
  root.innerHTML = pageHead('Material Inward', 'Record materials received in store from supplier or department return.') +
    (window.__PREVIEW ? '<div class="banner warn rmm-pv"><b>Preview mode — demo data.</b> Entries are kept in this browser only. Nothing is saved to Google Sheets and no live stock is changed.</div>' : '') + '<div id="rin-body" class="loading">Loading…</div>';
  const body = $('#rin-body', root);
  try { RIN.meta = await api('rm.in.meta'); } catch (e) { body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  body.className = '';
  const paint = () => {
    body.innerHTML = '<div class="rin"><div class="rmm-tabs" role="tablist">' + (can('rm.in.create') ? '<button role="tab" data-tab="new" aria-selected="' + (RIN.tab === 'new') + '">' + icon('plus') + 'New Inward Entry</button>' : '') +
      '<button role="tab" data-tab="register" aria-selected="' + (RIN.tab === 'register') + '">' + icon('stack') + 'Inward Register</button></div><div id="rin-pane" role="tabpanel"></div></div>';
    $$('[data-tab]', body).forEach((b) => { b.onclick = () => { RIN.tab = b.dataset.tab; paint(); }; });
    (RIN.tab === 'new' ? rinNewEntry : rinRegister)($('#rin-pane', body), () => { RIN.tab = 'register'; paint(); });
  };
  paint();
}

/* ------------------------------------------------------------------ New Inward Entry ------------------------------------------------------------------ */
function rinNewEntry(pane, goRegister) {
  const M = RIN.meta, pre = RMUI.prefillIssue; RMUI.prefillIssue = '';
  const blank = () => ({ id: uid(), mat: '', qty: '' });
  let F = { request_id: uid(), type: pre ? 'Department Return' : 'Supplier', date: M.today, supplier: '', dept: '', reason: '', other: '', ref: pre || '', rows: [blank()] }, busy = false;
  const matById = (id) => M.materials.find((m) => m.rm_id === id);
  const held = (rmId) => ((M.floor[F.dept] || {})[rmId]) || 0;
  const minDate = () => { if (M.can_correct) return ''; const d = new Date(M.today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - M.backdate_days); return d.toISOString().slice(0, 10); };

  /* materials the current choice may receive */
  const options = (rowId) => {
    const used = new Set(F.rows.filter((r) => r.id !== rowId && r.mat).map((r) => r.mat)), out = [];
    if (F.type === 'Supplier') {
      if (!F.supplier) return [];
      M.materials.forEach((m) => { if (used.has(m.rm_id)) return; const linked = m.supplier_ids.indexOf(F.supplier) >= 0; if (!linked && !M.can_correct) return;
        out.push({ id: m.rm_id, label: m.code + ' – ' + m.name, sub: m.specification, group: linked ? 'Linked to this supplier' : 'Other materials (authorised correction)', _l: linked ? 0 : 1 }); });
      out.sort((a, b) => a._l - b._l);
    } else {
      if (!F.dept) return [];
      M.materials.forEach((m) => { const h = held(m.rm_id); if (used.has(m.rm_id) || h <= 0) return; out.push({ id: m.rm_id, label: m.code + ' – ' + m.name, sub: (m.specification ? m.specification + ' · ' : '') + 'held: ' + rmQty(h) + ' ' + m.unit }); });
    }
    return out;
  };

  const draw = () => {
    $$('.rin-cl.rin-portal').forEach((x) => x.remove());
    const sup = F.type === 'Supplier', ret = !sup;
    pane.innerHTML = '<div class="rin-card"><div class="rin-grid">' +
      '<div class="f rin-date" data-field="inward_date"><label for="rin-d">Inward Date <span class="req">*</span></label><div class="rin-dw">' + icon('cal') + '<input id="rin-d" type="date" value="' + esc(F.date) + '" max="' + esc(M.today) + '"' + (minDate() ? ' min="' + esc(minDate()) + '"' : '') + '></div><div class="err"></div></div>' +
      '<div class="f" data-field="inward_type"><label id="rin-tl">Received From <span class="req">*</span></label><div class="rin-seg" role="radiogroup" aria-labelledby="rin-tl">' +
        ['Supplier', 'Department Return'].map((t) => '<label class="' + (F.type === t ? 'on' : '') + '"><input type="radio" name="rin-type" value="' + t + '"' + (F.type === t ? ' checked' : '') + '><i></i>' + t + '</label>').join('') + '</div><div class="err"></div></div>' +
      (sup ? '<div class="f" data-field="supplier_id"><label for="rin-s">Supplier Name <span class="req">*</span></label><div id="rin-s"></div><div class="err"></div></div>' : '<div class="f" data-field="department"><label for="rin-dp">Returning Department <span class="req">*</span></label>' + rmSel('id="rin-dp"', M.departments.map((d) => [d, d]), F.dept, 'Select department') + '<div class="err"></div></div>') +
      '<div class="f rin-ref rin-refw" data-field="reference_number"><label for="rin-r">Reference Number <span class="muted">(Optional)</span></label><input id="rin-r" maxlength="60" value="' + esc(F.ref) + '" placeholder="' + (sup ? 'e.g. PO / Invoice / Delivery Challan No.' : 'e.g. GRN / Return No. / Reference') + '" autocomplete="off"><div class="err"></div></div>' +
      (sup ? '' : '<div class="f" data-field="return_reason"><label for="rin-rr">Return Reason <span class="req">*</span></label>' + rmSel('id="rin-rr"', M.reasons.map((d) => [d, d]), F.reason, 'Select reason') + '<div class="err"></div></div>' +
        (F.reason === 'Other' ? '<div class="f rin-wide" data-field="other_reason_text"><label for="rin-ot">Specify Reason <span class="req">*</span></label><input id="rin-ot" maxlength="200" value="' + esc(F.other) + '" placeholder="Describe the reason" autocomplete="off"><div class="err"></div></div>' : '')) +
      '</div>' +
      '<div class="rin-tw"><div class="rin-th"><h3>' + (sup ? 'Materials Received' : 'Materials Returned') + '</h3><button type="button" class="btn rin-addrow" id="rin-add">' + icon('plus') + 'Add Row</button></div>' +
      '<div class="rin-note" id="rin-note"></div>' +
      '<div class="tbl-wrap"><table class="rin-t"><thead><tr><th class="m">Material Name <span class="req">*</span></th><th class="s">Specification / Grade</th><th class="q">Quantity <span class="req">*</span></th><th class="u">Unit</th><th class="x">Remove</th></tr></thead><tbody id="rin-rows"></tbody></table></div>' +
      '<div class="err rin-lerr" data-field="lines"><div class="err"></div></div></div>' +
      '<div class="banner crit" id="rin-e" hidden></div>' +
      '<div class="rin-foot"><div class="rin-tot">Total Items: <b id="rin-tot">0</b></div><span class="grow"></span><button type="button" class="btn rin-clear" id="rin-clear">Clear</button><button type="button" class="btn primary rin-save" id="rin-save">' + icon('save') + 'Save Inward</button></div></div>';
    if (sup) { F._sc = rinCombo($('#rin-s', pane), { items: M.suppliers.map((s) => ({ id: s.supplier_id, label: s.name, sub: s.code })), value: F.supplier, ph: 'Select supplier', empty: 'No active supplier matches', onChange: (id) => { F.supplier = id; revalidate(); } }); }
    $('#rin-d', pane).onchange = (e) => { F.date = e.target.value; };
    $$('[name="rin-type"]', pane).forEach((r) => { r.onchange = () => { F.type = r.value; F.rows = F.rows.map((x) => ({ id: x.id, mat: '', qty: x.qty })); draw(); }; });
    const dp = $('#rin-dp', pane); if (dp) dp.onchange = () => { F.dept = dp.value; revalidate(); };
    const rr = $('#rin-rr', pane); if (rr) rr.onchange = () => { F.reason = rr.value; draw(); const o = $('#rin-ot', pane); if (o && F.reason === 'Other') o.focus(); };
    const ot = $('#rin-ot', pane); if (ot) ot.oninput = () => { F.other = ot.value; };
    $('#rin-r', pane).oninput = (e) => { F.ref = e.target.value; };
    $('#rin-add', pane).onclick = () => { if (F.rows.length >= 40) { toast('At most 40 materials in one inward.', 'err'); return; } F.rows.push(blank()); drawRows(); const l = $$('.rin-ci', pane); if (l.length) l[l.length - 1].focus(); };
    $('#rin-clear', pane).onclick = () => { F = { request_id: uid(), type: F.type, date: M.today, supplier: '', dept: '', reason: '', other: '', ref: '', rows: [blank()] }; draw(); };
    $('#rin-save', pane).onclick = save;
    drawRows();
  };

  /* material rows (redrawn alone so typing in the other fields is never disturbed) */
  const combos = {};
  const drawRows = () => {
    const tb = $('#rin-rows', pane), sup = F.type === 'Supplier';
    tb.innerHTML = F.rows.map((r, i) => '<tr data-r="' + r.id + '"><td class="m"><div class="f" data-field="lines[' + i + '].material_id"><div class="rin-mc"></div><div class="err"></div></div></td>' +
      '<td class="s"><input class="rin-spec" readonly tabindex="-1" value="" aria-label="Specification / Grade" placeholder="—"></td>' +
      '<td class="q"><div class="f" data-field="lines[' + i + '].quantity"><input class="rin-q" inputmode="decimal" autocomplete="off" value="' + esc(r.qty) + '" aria-label="Quantity" placeholder="0"><div class="err"></div></div><div class="rin-held muted small"></div></td>' +
      '<td class="u"><span class="rin-unit">—</span></td><td class="x"><button type="button" class="rmm-ib dng rin-del" title="Remove row ' + (i + 1) + '" aria-label="Remove row ' + (i + 1) + '">' + icon('trash') + '</button></td></tr>').join('');
    F.rows.forEach((r, i) => {
      const tr = $('[data-r="' + r.id + '"]', tb), mat = matById(r.mat);
      const cb = combos[r.id] = rinCombo($('.rin-mc', tr), { items: options(r.id), value: r.mat, ph: F.type === 'Supplier' ? (F.supplier ? 'Select material' : 'Select the supplier first') : (F.dept ? 'Select material' : 'Select the department first'),
        empty: F.type === 'Supplier' ? 'No linked material. Link it in RM & Supplier Master.' : 'This department holds no material.', onChange: (id) => { r.mat = id; fillRow(tr, r); refreshOptions(); } });
      fillRow(tr, r);
      $('.rin-q', tr).oninput = (e) => { r.qty = e.target.value; const fw = e.target.closest('.f'); fw.classList.remove('bad'); const er = $('.err', fw); if (er) er.textContent = ''; hint(tr, r); };
      $('.rin-del', tr).onclick = () => { F.rows = F.rows.filter((x) => x.id !== r.id); if (!F.rows.length) F.rows.push(blank()); drawRows(); };
    });
    $('#rin-tot', pane).textContent = F.rows.filter((r) => r.mat).length;
    note();
  };
  const fillRow = (tr, r) => {
    const m = matById(r.mat); $('.rin-spec', tr).value = m ? m.specification : ''; $('.rin-unit', tr).textContent = m ? m.unit : '—'; $('.rin-unit', tr).classList.toggle('on', !!m);
    const q = $('.rin-q', tr); if (m && m.whole) q.setAttribute('inputmode', 'numeric'); else q.setAttribute('inputmode', 'decimal');
    hint(tr, r); $('#rin-tot', pane).textContent = F.rows.filter((x) => x.mat).length;
  };
  const hint = (tr, r) => { const el = $('.rin-held', tr), m = matById(r.mat); if (!m || F.type === 'Supplier') { el.textContent = ''; return; } const h = held(r.mat); const q = Number(r.qty); el.textContent = 'Department holds ' + rmQty(h) + ' ' + m.unit; el.classList.toggle('warn', q > h); };
  const refreshOptions = () => { F.rows.forEach((r) => combos[r.id] && combos[r.id].setItems(options(r.id))); };
  const revalidate = () => {   /* supplier / department changed: rows whose material no longer qualifies are cleared, never silently kept */
    let cleared = 0; F.rows.forEach((r) => { if (r.mat && !options(r.id).concat(r.mat ? [{ id: r.mat, _self: 1 }] : []).some((o) => o.id === r.mat && !o._self)) { r.mat = ''; cleared++; } });
    F._cleared = cleared; drawRows();
  };
  const note = () => { const el = $('#rin-note', pane); if (!el) return; const sup = F.type === 'Supplier';
    el.hidden = false; el.textContent = F._cleared ? F._cleared + ' row(s) were cleared because that material is not available for this ' + (sup ? 'supplier.' : 'department.') : (sup ? (F.supplier ? '' : 'Select the supplier to choose from its linked materials.') : (F.dept ? '' : 'Select the department to see the material it currently holds.')); el.hidden = !el.textContent; F._cleared = 0; };

  const save = async () => {
    if (busy) return; const e = $('#rin-e', pane); e.hidden = true; clearErrors(pane);
    const lines = F.rows.filter((r) => r.mat || String(r.qty).trim() !== '').map((r) => ({ material_id: r.mat, quantity: String(r.qty).trim() }));
    const header = { inward_type: F.type, inward_date: F.date, reference_number: F.ref, supplier_id: F.type === 'Supplier' ? F.supplier : undefined, department: F.type === 'Department Return' ? F.dept : undefined, return_reason: F.type === 'Department Return' ? F.reason : undefined, other_reason_text: F.type === 'Department Return' && F.reason === 'Other' ? F.other : undefined };
    /* the row numbers the server reports refer to the rows sent: map them back to the table rows */
    const idx = []; F.rows.forEach((r, i) => { if (r.mat || String(r.qty).trim() !== '') idx.push(i); });
    busy = true; const btn = $('#rin-save', pane); btn.disabled = true;
    try {
      const r = await api('rm.in.create', { request_id: F.request_id, header, lines });
      toast('Inward saved as ' + r.inward_number);
      const done = F.type; F = { request_id: uid(), type: done, date: M.today, supplier: '', dept: '', reason: '', other: '', ref: '', rows: [blank()] };
      try { RIN.meta = await api('rm.in.meta'); Object.assign(M, RIN.meta); } catch (x) { /* the next load refreshes it */ }
      draw(); const b = document.createElement('div'); b.className = 'banner ok rin-ok'; b.innerHTML = '<b>' + esc(r.inward_number) + '</b> was posted. <a href="#rm/inwards" id="rin-vr">View in Inward Register</a>'; pane.insertBefore(b, pane.firstChild);
      $('#rin-vr', pane).onclick = (ev) => { ev.preventDefault(); goRegister(); };
    } catch (err) {
      btn.disabled = false;
      if (err.code === 'VALIDATION' && err.details) {
        const d = err.details.map((x) => { const m = /^lines\[(\d+)\](.*)$/.exec(x.path); return m ? { path: 'lines[' + idx[Number(m[1])] + ']' + m[2], message: x.message } : x; });
        const loose = showErrors(pane, d); if (loose.length) { e.textContent = loose.join(' '); e.hidden = false; }
        const first = $('.f.bad', pane); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else { e.textContent = err.message; e.hidden = false; }
    } finally { busy = false; }
  };
  draw();
}

/* ------------------------------------------------------------------ Inward Register ------------------------------------------------------------------ */
async function rinRegister(pane) {
  pane.innerHTML = '<div class="loading">Loading…</div>';
  let d; try { d = await api('rm.in.list'); } catch (e) { pane.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const M = RIN.meta, matName = {}; M.materials.forEach((m) => { matName[m.rm_id] = m.code + ' – ' + m.name; });
  const parties = Array.from(new Set(d.inwards.map((r) => r.party_name).filter(Boolean))).sort();
  const mats = Array.from(new Set([].concat.apply([], d.inwards.map((r) => r.material_ids)))).filter((id) => matName[id]);
  pane.innerHTML = '<div class="rmm-bar rin-bar"><div class="rmm-f grow"><input id="rg-q" type="search" placeholder="Search Inward ID, supplier, department, material or reference" aria-label="Search register" value="' + esc(RIN.q) + '"></div>' +
    '<label class="rin-fl">From<input id="rg-f" type="date" value="' + esc(RIN.from) + '"></label><label class="rin-fl">To<input id="rg-t" type="date" value="' + esc(RIN.to) + '"></label>' +
    rmSel('id="rg-ty" aria-label="Inward type"', [['Supplier', 'Supplier'], ['Department Return', 'Department Return']], RIN.type, 'All Types') + rmSel('id="rg-p" aria-label="Supplier or department"', parties.map((x) => [x, x]), RIN.party, 'All Suppliers / Departments') +
    rmSel('id="rg-m" aria-label="Material"', mats.map((x) => [x, matName[x]]), RIN.mat, 'All Materials') + (can('rm.in.export') ? '<button class="btn" id="rg-x">' + icon('download') + 'Export Excel</button>' : '') + '</div><div id="rg-tbl"></div>';
  const rows = () => { const q = norm(RIN.q); return d.inwards.filter((r) => (!RIN.from || r.inward_date >= RIN.from) && (!RIN.to || r.inward_date <= RIN.to) && (!RIN.type || r.inward_type === RIN.type) && (!RIN.party || r.party_name === RIN.party) &&
    (!RIN.mat || r.material_ids.indexOf(RIN.mat) >= 0) && (!q || norm([r.inward_number, r.party_name, r.material_summary, r.reference_number, r.created_by, r.return_reason].join(' ')).includes(q))); };
  const reload = () => rinRegister(pane);
  const cols = [{ key: 'inward_number', label: 'Inward ID', cls: 'mono nowrap', html: (r) => '<button type="button" class="rmm-lk" data-v="' + esc(r.inward_number) + '">' + esc(r.inward_number) + '</button>' + (r.legacy ? ' <span class="pill">Legacy</span>' : '') },
    { key: 'inward_date', label: 'Date', cls: 'nowrap', html: (r) => esc(fmtDate(r.inward_date)) }, { key: 'inward_type', label: 'Received From', html: (r) => '<span class="pill ' + (r.inward_type === 'Supplier' ? 'ok' : 'warn') + '">' + esc(r.inward_type) + '</span>' },
    { key: 'party_name', label: 'Supplier / Department' }, { key: 'material_summary', label: 'Material Summary', html: (r) => '<span class="rmm-ell">' + esc(r.material_summary || '—') + '</span>' },
    { key: 'total_items', label: 'Total Items', num: true }, { key: 'reference_number', label: 'Reference Number', html: (r) => esc(r.reference_number || '—') }, { key: 'created_by', label: 'Entered By' },
    { key: 'status', label: 'Status', html: (r) => rmPill(r.status) },
    { key: 'act', label: 'Actions', nosort: true, cls: 'rmm-act', html: (r) => rmIconBtn('eye', 'View ' + r.inward_number, 'data-v="' + esc(r.inward_number) + '"') +
      (!r.legacy && r.status === 'Posted' && can('rm.in.reverse') ? rmIconBtn('undo', 'Reverse ' + r.inward_number, 'data-rev="' + esc(r.inward_number) + '"', 'dng') : '') }];
  const exportCols = [['inward_number', 'Inward ID'], ['inward_date', 'Date'], ['inward_type', 'Received From'], ['party_name', 'Supplier / Department'], ['return_reason', 'Return Reason'], ['material_summary', 'Material Summary'], ['qty_summary', 'Quantity'], ['total_items', 'Total Items'], ['reference_number', 'Reference Number'], ['created_by', 'Entered By'], ['status', 'Status']].map((c) => ({ key: c[0], label: c[1] }));
  const draw = () => {
    const box = $('#rg-tbl', pane), list = rows(), t = tableHtml(cols, list, { state: RIN.tbl, compact: true, noun: 'inward', perOptions: [10, 25, 50, 100], pageSize: 10 });
    box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>' + (d.inwards.length ? 'No inwards match' : 'No inwards recorded yet') + '</b>' + (d.inwards.length ? 'Change the search or the filters.' : (can('rm.in.create') ? 'Use New Inward Entry to record the first receipt.' : '')) + '</div></div>';
    bindTable(box, RIN.tbl, draw);
    $$('[data-v]', box).forEach((b) => b.onclick = () => rinView(d.inwards.find((x) => x.inward_number === b.dataset.v), reload));
    $$('[data-rev]', box).forEach((b) => b.onclick = () => rinReverse(b.dataset.rev, reload));
  };
  draw();
  const bind = (id, k, ev) => { $(id, pane).addEventListener(ev || 'change', (e) => { RIN[k] = e.target.value; RIN.tbl.page = 1; draw(); }); };
  $('#rg-q', pane).addEventListener('input', debounce((e) => { RIN.q = e.target.value; RIN.tbl.page = 1; draw(); }, 150));
  bind('#rg-f', 'from'); bind('#rg-t', 'to'); bind('#rg-ty', 'type'); bind('#rg-p', 'party'); bind('#rg-m', 'mat');
  const x = $('#rg-x', pane); if (x) x.onclick = async () => { const list = rows(); if (!list.length) { toast('Nothing to export.', 'err'); return; } try { await api('rm.in.export', { summary: 'Inward Register · ' + list.length + ' row(s)' }); } catch (e) { toast(e.message, 'err'); return; } rmExport('inward-register', exportCols, list, 'xlsx'); };
}

async function rinReverse(number, onDone) {
  const reason = await askReason('Reverse ' + number, '<p class="small">This posts opposite stock movements and marks the inward <b>Reversed</b>. Nothing is edited or deleted, and the reversal is audited. To correct a mistake, reverse it and enter the inward again.</p>', 'Reverse inward', true);
  if (!reason) return;
  try { const r = await api('rm.in.reverse', { inward_number: number, reason }); toast(number + ' reversed (' + r.reversed_rows + ' stock movement' + (r.reversed_rows === 1 ? '' : 's') + ' undone)'); onDone(); } catch (e) { toast(e.message, 'err'); }
}

async function rinView(r, onDone) {
  if (r.legacy) { location.hash = '#rm/inward/' + r.inward_number; return; }
  const dr = prrDrawerShell(r.inward_number, r.inward_type === 'Supplier' ? 'Supplier receipt' : 'Department return', true), ov = dr.el;
  let g; try { g = await api('rm.in.get', { inward_number: r.inward_number }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = g.inward, sup = h.inward_type === 'Supplier';
  $('#dr-b', ov).innerHTML = '<div class="kv">' + rmKv('Inward ID', '<span class="mono">' + esc(h.inward_number) + '</span>') + rmKv('Status', rmPill(h.status)) + rmKv('Date', esc(fmtDate(h.inward_date))) + rmKv('Received From', esc(h.inward_type)) +
    rmKv(sup ? 'Supplier' : 'Returning Department', esc(h.party_name)) + (sup ? '' : rmKv('Return Reason', esc(h.return_reason) + (h.other_reason_text ? ' — ' + esc(h.other_reason_text) : ''))) + rmKv('Reference Number', esc(h.reference_number)) +
    rmKv('Entered By', esc(h.created_by) + (h.created_by_email ? ' <span class="muted small">' + esc(h.created_by_email) + '</span>' : '') + ', ' + fmtTs(h.created_at)) +
    (h.status === 'Reversed' ? rmKv('Reversed', esc(h.reversed_by) + ', ' + fmtTs(h.reversed_at) + '<div class="small muted">Reason: ' + esc(h.reversal_reason) + '</div>') : '') + '</div>' +
    '<div><div class="lbl">Materials</div><div class="tbl-wrap"><table class="t"><thead><tr><th>#</th><th>Material</th><th>Specification / Grade</th><th class="num">Quantity</th><th>Unit</th><th>Stock status</th></tr></thead><tbody>' +
    g.items.map((i, n) => '<tr><td>' + (n + 1) + '</td><td><span class="mono">' + esc(i.material_code) + '</span> ' + esc(i.material_name) + (i.unlinked_override ? ' <span class="pill warn" title="Received without a supplier link, by an authorised user">not linked</span>' : '') + '</td><td>' + esc(i.specification || '—') + '</td><td class="num">' + esc(rmQty(i.quantity)) + '</td><td>' + esc(i.unit) + '</td><td>' + rmPill(i.stock_status === 'Quarantine' ? 'Quarantine' : i.stock_status === 'Usable' ? 'Accepted' : i.stock_status) + '</td></tr>').join('') + '</tbody></table></div></div>' +
    '<div><div class="lbl">Stock ledger</div><div class="tbl-wrap"><table class="t"><thead><tr><th>Transaction</th><th>When</th><th>From</th><th>To</th><th class="num">Qty</th><th>Reversal of</th></tr></thead><tbody>' +
    g.ledger.map((l) => '<tr><td class="mono nowrap">' + esc(l.ledger_id) + '</td><td class="nowrap small">' + fmtTs(l.timestamp) + '</td><td>' + esc(l.from_loc) + '</td><td>' + esc(l.to_loc) + '</td><td class="num">' + esc(rmQty(l.qty)) + ' ' + esc(l.unit) + '</td><td class="mono small">' + esc(l.reversal_ref || '') + '</td></tr>').join('') + '</tbody></table></div></div>' +
    '<div><div class="lbl">Audit history</div>' + rmAuditHtml(g.audit) + '</div>';
  const f = $('#dr-f', ov); if (h.status === 'Posted' && can('rm.in.reverse')) { f.hidden = false; f.innerHTML = '<span class="grow"></span><button class="btn danger" id="vw-rev">' + icon('undo') + 'Reverse Transaction</button>'; $('#vw-rev', ov).onclick = async () => { await rinReverse(h.inward_number, () => { dr.close(); onDone(); }); }; }
}
