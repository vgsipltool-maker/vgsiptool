'use strict';
/* ---------- Raw Material › Material Issue (Phase 4) ----------
   Two internal tabs: New Material Issue and Issue Register. Same visual pattern as Material Inward. Store -> department transfer only;
   stock rules (usable Store stock only, aggregation over repeated rows, reversal limits, permissions) are enforced by the backend (RMIssue.gs). */
Object.assign(typeof RM_ACT !== 'undefined' ? RM_ACT : {}, { ISSUE_POST: 'Material issued', ISSUE_REVERSE: 'Issue reversed', ISSUE_EXPORT: 'Register exported' });
const RIS = { tab: 'new', q: '', from: '', to: '', dept: '', mat: '', purpose: '', status: '', tbl: {}, meta: null };

async function pageIssueNew(root, startTab) {
  if (!can('rm.is.list')) { root.innerHTML = pageHead('Material Issue', '') + '<div class="banner warn">Your account cannot open Material Issue.</div>'; return; }
  RIS.tab = startTab || RIS.tab;
  if (RIS.tab === 'new' && !can('rm.is.create')) RIS.tab = 'register';
  root.innerHTML = pageHead('Material Issue', 'Issue raw materials from store to department for production, maintenance or other use.') +
    (window.__PREVIEW ? '<div class="banner warn rmm-pv"><b>Preview mode — demo data.</b> Entries are kept in this browser only. Nothing is saved to Google Sheets and no live stock is changed.</div>' : '') + '<div id="ris-body" class="loading">Loading…</div>';
  const body = $('#ris-body', root);
  try { RIS.meta = await api('rm.is.meta'); } catch (e) { body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  body.className = '';
  const paint = () => {
    body.innerHTML = '<div class="rin"><div class="rmm-tabs" role="tablist">' + (can('rm.is.create') ? '<button role="tab" data-tab="new" aria-selected="' + (RIS.tab === 'new') + '">' + icon('plus') + 'New Material Issue</button>' : '') +
      '<button role="tab" data-tab="register" aria-selected="' + (RIS.tab === 'register') + '">' + icon('stack') + 'Issue Register</button></div><div id="ris-pane" role="tabpanel"></div></div>';
    $$('[data-tab]', body).forEach((b) => { b.onclick = () => { RIS.tab = b.dataset.tab; paint(); }; });
    (RIS.tab === 'new' ? risNewEntry : risRegister)($('#ris-pane', body), () => { RIS.tab = 'register'; paint(); });
  };
  paint();
}

function risNewEntry(pane, goRegister) {
  const M = RIS.meta, blank = () => ({ id: uid(), mat: '', qty: '' });
  let F = { request_id: uid(), date: M.today, dept: '', purpose: '', other: '', ref: '', rows: [blank()] }, busy = false;
  const matById = (id) => M.materials.find((m) => m.rm_id === id);
  const minDate = () => { if (M.can_correct) return ''; const d = new Date(M.today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - M.backdate_days); return d.toISOString().slice(0, 10); };
  const requested = (rmId, upTo) => F.rows.slice(0, upTo == null ? F.rows.length : upTo + 1).filter((r) => r.mat === rmId).reduce((s, r) => s + (Number(r.qty) || 0), 0);
  const options = () => M.materials.map((m) => ({ id: m.rm_id, label: m.code + ' – ' + m.name, sub: (m.specification ? m.specification + ' · ' : '') + 'in Store: ' + rmQty(m.available) + ' ' + m.unit }));

  const draw = () => {
    pane.innerHTML = '<div class="rin-card"><div class="rin-grid">' +
      '<div class="f rin-date" data-field="issue_date"><label for="ris-d">Issue Date <span class="req">*</span></label><div class="rin-dw">' + icon('cal') + '<input id="ris-d" type="date" value="' + esc(F.date) + '" max="' + esc(M.today) + '"' + (minDate() ? ' min="' + esc(minDate()) + '"' : '') + '></div><div class="err"></div></div>' +
      '<div class="f" data-field="department"><label for="ris-dp">Issue To Department <span class="req">*</span></label><div id="ris-dp"></div><div class="err"></div></div>' +
      '<div class="f" data-field="issue_purpose"><label for="ris-p">Issue Purpose <span class="muted">(Optional)</span></label>' + rmSel('id="ris-p"', M.purposes.map((d) => [d, d]), F.purpose, 'Not specified') + '<div class="err"></div></div>' +
      '<div class="f" data-field="reference_number"><label for="ris-r">Reference Number <span class="muted">(Optional)</span></label><input id="ris-r" maxlength="60" value="' + esc(F.ref) + '" placeholder="e.g. Issue Note / WO No. / Reference" autocomplete="off"><div class="err"></div></div>' +
      (F.purpose === 'Other' ? '<div class="f rin-wide" data-field="other_purpose_text"><label for="ris-o">Short Description <span class="muted">(Optional)</span></label><input id="ris-o" maxlength="120" value="' + esc(F.other) + '" placeholder="What is the material for?" autocomplete="off"><div class="err"></div></div>' : '') +
      '</div><div class="rin-tw"><div class="rin-th"><h3>Materials to be Issued</h3><button type="button" class="btn rin-addrow" id="ris-add">' + icon('plus') + 'Add Row</button></div>' +
      '<div class="tbl-wrap"><table class="rin-t"><thead><tr><th class="n">#</th><th>Material <span class="req">*</span></th><th>Specification / Grade</th><th class="q">Quantity <span class="req">*</span></th><th>Unit</th><th class="x"><span class="sr">Remove</span></th></tr></thead><tbody id="ris-rows"></tbody></table></div>' +
      '<div class="err rin-lerr" data-field="lines"><div class="err"></div></div></div><div class="banner crit" id="ris-e" hidden></div>' +
      '<div class="rin-foot"><div class="rin-tot">Total Items: <b id="ris-tot">0</b></div><span class="grow"></span><button type="button" class="btn rin-clear" id="ris-clear">Clear</button><button type="button" class="btn primary rin-save" id="ris-save">' + icon('saveb') + 'Save Issue</button></div></div>';
    F._dc = rinCombo($('#ris-dp', pane), { items: M.departments.map((d) => ({ id: d, label: d })), value: F.dept, ph: 'Select department', empty: 'No department matches', onChange: (id) => { F.dept = id; } });
    $('#ris-d', pane).onchange = (e) => { F.date = e.target.value; };
    const p = $('#ris-p', pane); p.onchange = () => { F.purpose = p.value; draw(); const o = $('#ris-o', pane); if (o && F.purpose === 'Other') o.focus(); };
    const o = $('#ris-o', pane); if (o) o.oninput = () => { F.other = o.value; };
    $('#ris-r', pane).oninput = (e) => { F.ref = e.target.value; };
    $('#ris-add', pane).onclick = () => { if (F.rows.length >= 40) { toast('At most 40 rows in one issue.', 'err'); return; } F.rows.push(blank()); drawRows(); const l = $$('#ris-rows .rin-ci', pane); if (l.length) l[l.length - 1].focus(); };
    $('#ris-clear', pane).onclick = () => { F = { request_id: uid(), date: M.today, dept: '', purpose: '', other: '', ref: '', rows: [blank()] }; draw(); };
    $('#ris-save', pane).onclick = save; drawRows();
  };
  const drawRows = () => {
    const tb = $('#ris-rows', pane);
    tb.innerHTML = F.rows.map((r, i) => '<tr data-r="' + r.id + '"><td class="n">' + (i + 1) + '</td><td><div class="f" data-field="lines[' + i + '].material_id"><div class="rin-mc"></div><div class="err"></div></div></td>' +
      '<td><input class="rin-spec" readonly tabindex="-1" value="" aria-label="Specification / Grade" placeholder="—"></td>' +
      '<td class="q"><div class="f" data-field="lines[' + i + '].quantity"><input class="rin-q" inputmode="decimal" autocomplete="off" value="' + esc(r.qty) + '" aria-label="Quantity" placeholder="0"><div class="err"></div></div><div class="rin-held muted small"></div></td>' +
      '<td><span class="rin-unit">—</span></td><td class="x"><button type="button" class="rmm-ib dng rin-del" title="Remove row ' + (i + 1) + '" aria-label="Remove row ' + (i + 1) + '">' + icon('trash') + '</button></td></tr>').join('');
    F.rows.forEach((r, i) => {
      const tr = $('[data-r="' + r.id + '"]', tb);
      rinCombo($('.rin-mc', tr), { items: options(), value: r.mat, ph: 'Select material', empty: 'No active material', onChange: (id) => { r.mat = id; fill(tr, r, i); F.rows.forEach((x, j) => { const t2 = $('[data-r="' + x.id + '"]', tb); if (t2 && x !== r) hint(t2, x, j); }); } });
      fill(tr, r, i);
      $('.rin-q', tr).oninput = (e) => { r.qty = e.target.value; const fw = e.target.closest('.f'); fw.classList.remove('bad'); const er = $('.err', fw); if (er) er.textContent = ''; F.rows.forEach((x, j) => { const t2 = $('[data-r="' + x.id + '"]', tb); if (t2) hint(t2, x, j); }); };
      $('.rin-del', tr).onclick = () => { F.rows = F.rows.filter((x) => x.id !== r.id); if (!F.rows.length) F.rows.push(blank()); drawRows(); };
    });
    $('#ris-tot', pane).textContent = F.rows.filter((r) => r.mat).length;
  };
  const fill = (tr, r, i) => { const m = matById(r.mat); $('.rin-spec', tr).value = m ? m.specification : ''; const u = $('.rin-unit', tr); u.textContent = m ? m.unit : '—'; u.classList.toggle('on', !!m); $('.rin-q', tr).setAttribute('inputmode', m && m.whole ? 'numeric' : 'decimal'); hint(tr, r, i); $('#ris-tot', pane).textContent = F.rows.filter((x) => x.mat).length; };
  const hint = (tr, r, i) => { const el = $('.rin-held', tr), m = matById(r.mat); if (!m) { el.textContent = ''; return; } const need = requested(r.mat, i); el.textContent = 'Available in Store: ' + rmQty(m.available) + ' ' + m.unit; el.classList.toggle('warn', need > m.available + 1e-9); };
  const save = async () => {
    if (busy) return; const e = $('#ris-e', pane); e.hidden = true; clearErrors(pane);
    const idx = []; F.rows.forEach((r, i) => { if (r.mat || String(r.qty).trim() !== '') idx.push(i); });
    const lines = idx.map((i) => ({ material_id: F.rows[i].mat, quantity: String(F.rows[i].qty).trim() }));
    busy = true; const btn = $('#ris-save', pane); btn.disabled = true;
    try {
      const r = await api('rm.is.create', { request_id: F.request_id, header: { issue_date: F.date, department: F.dept, issue_purpose: F.purpose, other_purpose_text: F.other, reference_number: F.ref }, lines });
      toast('Issue saved as ' + r.issue_number);
      F = { request_id: uid(), date: M.today, dept: '', purpose: '', other: '', ref: '', rows: [blank()] };
      try { RIS.meta = await api('rm.is.meta'); Object.assign(M, RIS.meta); } catch (x) { /* refreshed on next load */ }
      draw(); const b = document.createElement('div'); b.className = 'banner ok rin-ok'; b.innerHTML = '<b>' + esc(r.issue_number) + '</b> was posted. <a href="#rm/issues" id="ris-vr">View in Issue Register</a>'; pane.insertBefore(b, pane.firstChild);
      $('#ris-vr', pane).onclick = (ev) => { ev.preventDefault(); goRegister(); };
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

async function risRegister(pane) {
  pane.innerHTML = '<div class="loading">Loading…</div>';
  let d; try { d = await api('rm.is.list'); } catch (e) { pane.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const M = RIS.meta, matName = {}; M.materials.forEach((m) => { matName[m.rm_id] = m.code + ' – ' + m.name; });
  const depts = Array.from(new Set(d.issues.map((r) => r.department_id).filter(Boolean))).sort(), purposes = Array.from(new Set(d.issues.map((r) => r.issue_purpose).filter(Boolean))).sort();
  const mats = Array.from(new Set([].concat.apply([], d.issues.map((r) => r.material_ids)))).filter((id) => matName[id]);
  pane.innerHTML = '<div class="rmm-bar rin-bar"><div class="rmm-f grow"><input id="rg-q" type="search" placeholder="Search Issue ID, department, material or reference" aria-label="Search register" value="' + esc(RIS.q) + '"></div>' +
    '<label class="rin-fl">From<input id="rg-f" type="date" value="' + esc(RIS.from) + '"></label><label class="rin-fl">To<input id="rg-t" type="date" value="' + esc(RIS.to) + '"></label>' +
    rmSel('id="rg-d" aria-label="Department"', depts.map((x) => [x, x]), RIS.dept, 'All Departments') + rmSel('id="rg-m" aria-label="Material"', mats.map((x) => [x, matName[x]]), RIS.mat, 'All Materials') +
    rmSel('id="rg-p" aria-label="Issue purpose"', purposes.map((x) => [x, x]), RIS.purpose, 'All Purposes') + rmSel('id="rg-s" aria-label="Status"', [['Posted', 'Posted'], ['Reversed', 'Reversed'], ['Cancelled', 'Cancelled']], RIS.status, 'All Status') +
    (can('rm.is.export') ? '<button class="btn" id="rg-x">' + icon('download') + 'Export Excel</button>' : '') + '</div><div id="rg-tbl"></div>';
  const rows = () => { const q = norm(RIS.q); return d.issues.filter((r) => (!RIS.from || r.issue_date >= RIS.from) && (!RIS.to || r.issue_date <= RIS.to) && (!RIS.dept || r.department_id === RIS.dept) && (!RIS.purpose || r.issue_purpose === RIS.purpose) &&
    (!RIS.status || r.status === RIS.status) && (!RIS.mat || r.material_ids.indexOf(RIS.mat) >= 0) && (!q || norm([r.issue_number, r.department_id, r.material_summary, r.reference_number, r.created_by, r.issue_purpose].join(' ')).includes(q))); };
  const reload = () => risRegister(pane);
  const cols = [{ key: 'issue_number', label: 'Issue ID', cls: 'mono nowrap', html: (r) => '<button type="button" class="rmm-lk" data-v="' + esc(r.issue_number) + '">' + esc(r.issue_number) + '</button>' + (r.legacy ? ' <span class="pill">Legacy</span>' : '') },
    { key: 'issue_date', label: 'Issue Date', cls: 'nowrap', html: (r) => esc(fmtDate(r.issue_date)) }, { key: 'department_id', label: 'Department' }, { key: 'issue_purpose', label: 'Issue Purpose', html: (r) => r.issue_purpose ? esc(r.issue_purpose) : '<span class="muted">—</span>' },
    { key: 'material_summary', label: 'Material Summary', html: (r) => '<span class="rmm-ell">' + esc(r.material_summary || '—') + '</span>' }, { key: 'total_items', label: 'Total Items', num: true },
    { key: 'reference_number', label: 'Reference Number', html: (r) => esc(r.reference_number || '—') }, { key: 'created_by', label: 'Issued By' }, { key: 'status', label: 'Status', html: (r) => rmPill(r.status) },
    { key: 'act', label: 'Actions', nosort: true, cls: 'rmm-act', html: (r) => rmIconBtn('eye', 'View ' + r.issue_number, 'data-v="' + esc(r.issue_number) + '"') + (!r.legacy && r.status === 'Posted' && can('rm.is.reverse') ? rmIconBtn('undo', 'Reverse ' + r.issue_number, 'data-rev="' + esc(r.issue_number) + '"', 'dng') : '') }];
  const xc = [['issue_number', 'Issue ID'], ['issue_date', 'Issue Date'], ['department_id', 'Department'], ['issue_purpose', 'Issue Purpose'], ['material_summary', 'Material Summary'], ['qty_summary', 'Quantity'], ['total_items', 'Total Items'], ['reference_number', 'Reference Number'], ['created_by', 'Issued By'], ['status', 'Status']].map((c) => ({ key: c[0], label: c[1] }));
  const draw = () => {
    const box = $('#rg-tbl', pane), t = tableHtml(cols, rows(), { state: RIS.tbl, compact: true, noun: 'issue', perOptions: [10, 25, 50, 100], pageSize: 10 });
    box.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>' + (d.issues.length ? 'No issues match' : 'No issues recorded yet') + '</b>' + (d.issues.length ? 'Change the search or the filters.' : (can('rm.is.create') ? 'Use New Material Issue to issue the first material.' : '')) + '</div></div>';
    bindTable(box, RIS.tbl, draw);
    $$('[data-v]', box).forEach((b) => b.onclick = () => risView(d.issues.find((x) => x.issue_number === b.dataset.v), reload));
    $$('[data-rev]', box).forEach((b) => b.onclick = () => risReverse(b.dataset.rev, reload));
  };
  draw();
  const bind = (id, k) => { $(id, pane).addEventListener('change', (e) => { RIS[k] = e.target.value; RIS.tbl.page = 1; draw(); }); };
  $('#rg-q', pane).addEventListener('input', debounce((e) => { RIS.q = e.target.value; RIS.tbl.page = 1; draw(); }, 150));
  bind('#rg-f', 'from'); bind('#rg-t', 'to'); bind('#rg-d', 'dept'); bind('#rg-m', 'mat'); bind('#rg-p', 'purpose'); bind('#rg-s', 'status');
  const x = $('#rg-x', pane); if (x) x.onclick = async () => { const list = rows(); if (!list.length) { toast('Nothing to export.', 'err'); return; } try { await api('rm.is.export', { summary: 'Issue Register · ' + list.length + ' row(s)' }); } catch (e) { toast(e.message, 'err'); return; } rmExport('issue-register', xc, list, 'xlsx'); };
}

async function risReverse(number, onDone) {
  const reason = await askReason('Reverse ' + number, '<p class="small">This returns the material from the department floor to Store with opposite ledger entries and marks the issue <b>Reversed</b>. It is refused if the department no longer holds the material. Nothing is edited or deleted.</p>', 'Reverse issue', true);
  if (!reason) return;
  try { const r = await api('rm.is.reverse', { issue_number: number, reason }); toast(number + ' reversed (' + r.reversed_rows + ' stock movement' + (r.reversed_rows === 1 ? '' : 's') + ' undone)'); onDone(); } catch (e) { toast(e.message, 'err'); }
}

async function risView(r, onDone) {
  if (r.legacy) { location.hash = '#rm/issue/' + r.issue_number; return; }
  const dr = prrDrawerShell(r.issue_number, 'Material issue — Store to ' + r.department_id, true), ov = dr.el;
  let g; try { g = await api('rm.is.get', { issue_number: r.issue_number }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = g.issue;
  $('#dr-b', ov).innerHTML = '<div class="kv">' + rmKv('Issue ID', '<span class="mono">' + esc(h.issue_number) + '</span>') + rmKv('Status', rmPill(h.status)) + rmKv('Issue Date', esc(fmtDate(h.issue_date))) + rmKv('Issued To', esc(h.department_id)) +
    rmKv('Issue Purpose', esc(h.issue_purpose) + (h.other_purpose_text ? ' — ' + esc(h.other_purpose_text) : '')) + rmKv('Reference Number', esc(h.reference_number)) +
    rmKv('Issued By', esc(h.created_by) + (h.created_by_email ? ' <span class="muted small">' + esc(h.created_by_email) + '</span>' : '') + ', ' + fmtTs(h.created_at)) +
    (h.status === 'Reversed' ? rmKv('Reversed', esc(h.reversed_by) + ', ' + fmtTs(h.reversed_at) + '<div class="small muted">Reason: ' + esc(h.reversal_reason) + '</div>') : '') + '</div>' +
    '<div><div class="lbl">Materials</div><div class="tbl-wrap"><table class="t"><thead><tr><th>#</th><th>Material</th><th>Specification / Grade</th><th class="num">Quantity</th><th>Unit</th></tr></thead><tbody>' +
    g.items.map((i, n) => '<tr><td>' + (n + 1) + '</td><td><span class="mono">' + esc(i.material_code) + '</span> ' + esc(i.material_name) + '</td><td>' + esc(i.specification || '—') + '</td><td class="num">' + esc(rmQty(i.quantity)) + '</td><td>' + esc(i.unit) + '</td></tr>').join('') + '</tbody></table></div></div>' +
    '<div><div class="lbl">Stock ledger</div><div class="tbl-wrap"><table class="t"><thead><tr><th>Transaction</th><th>When</th><th>From</th><th>To</th><th class="num">Qty</th><th>Reversal of</th></tr></thead><tbody>' +
    g.ledger.map((l) => '<tr><td class="mono nowrap">' + esc(l.ledger_id) + '</td><td class="nowrap small">' + fmtTs(l.timestamp) + '</td><td>' + esc(l.from_loc) + '</td><td>' + esc(l.to_loc) + '</td><td class="num">' + esc(rmQty(l.qty)) + ' ' + esc(l.unit) + '</td><td class="mono small">' + esc(l.reversal_ref || '') + '</td></tr>').join('') + '</tbody></table></div></div>' +
    '<div><div class="lbl">Audit history</div>' + rmAuditHtml(g.audit) + '</div>';
  const f = $('#dr-f', ov); if (h.status === 'Posted' && can('rm.is.reverse')) { f.hidden = false; f.innerHTML = '<span class="grow"></span><button class="btn danger" id="vw-rev">' + icon('undo') + 'Reverse Issue</button>'; $('#vw-rev', ov).onclick = async () => { await risReverse(h.issue_number, () => { dr.close(); onDone(); }); }; }
}
