'use strict';
/* ---------- Raw Material › Material Reconciliation (Phase 6) ----------
   Four internal tabs: Reconciliation Report, Department Summary, Variance Analysis, Physical Stock Verification.
   Every figure comes from the server (RMReconcile.gs) which reads the single RM_Stock_Ledger. This screen never computes stock itself and
   never shows "success" until the server has confirmed the posting. */
Object.assign(typeof RM_ACT !== 'undefined' ? RM_ACT : {}, { RECON_REPORT_EXPORT: 'Reconciliation report exported', RECON_REPORT_PRINT: 'Reconciliation report printed' });
const RCX = { tab: 'report', mode: 'monthly', date: '', month: '', from: '', to: '', dept: '', loc: 'all', cat: '', matText: '', status: '', meta: null, rep: null, dep: null, va: null, vaStatus: '', vaDept: '', err: '',
  ver: { view: 'form', id: '', version: 0, date: '', time: '', loc: '', remarks: '', items: [], qty: {}, label: '', list: null, result: null, rid: '', recountCase: '' } };
const rcNum = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const rcDash = '<span class="sk5-z">–</span>';
const rcSigned = (v) => (v ? (v > 0 ? '+' : '−') + rcNum(Math.abs(v)) : rcDash);
const rcMat = (m) => m.material_code + ' – ' + m.material_name + (m.specification ? ' (' + m.specification + ')' : '');
const rcDate = (s) => (typeof rsnDateLong === 'function' ? rsnDateLong(s) : s || '—');
const rcRid = () => 'rc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const RC_PILL = { Matched: 'ok', Resolved: 'ok', Shortage: 'crit', Excess: 'warn', 'Not Verified': 'rc-nv', 'Pending Investigation': 'warn', 'Partially Resolved': 'warn', 'Consumption Reporting Pending': 'rc-cp', Superseded: 'rc-nv' };
const rcPill = (s) => '<span class="pill ' + (RC_PILL[s] || '') + '">' + esc(s) + '</span>';
const rcLocLabel = (v) => (v === 'Stores' ? 'Store' : String(v || '').replace(/^Floor:/, ''));

function rcParams() {
  const m = RCX.meta, mat = RCX.matText ? m.materials.find((x) => rcMat(x) === RCX.matText) : null;
  const p = { mode: RCX.mode, department: RCX.dept, location: RCX.loc, category: RCX.cat, status: RCX.status };
  if (RCX.mode === 'daily') p.date = RCX.date; else if (RCX.mode === 'monthly') p.month = RCX.month; else { p.from = RCX.from; p.to = RCX.to; }
  if (mat) p.rm_id = mat.rm_id; else if (RCX.matText) p.q = RCX.matText;
  return p;
}

async function pageMaterialReconciliation(root) {
  if (!can('rm.rc.report')) { root.innerHTML = pageHead('Material Reconciliation', '') + '<div class="banner warn">Your account cannot open Material Reconciliation.</div>'; return; }
  root.innerHTML = pageHead('Material Reconciliation', 'Compare expected department stock with physically counted stock, and resolve every difference with a recorded reason.') +
    (window.__PREVIEW ? '<div class="banner warn rmm-pv"><b>Preview mode — demo data.</b> Counts, corrections and adjustments are kept in this browser only. Nothing here is read from or saved to Google Sheets.</div>' : '') + '<div id="sk5-body" class="loading">Loading…</div>';
  const body = $('#sk5-body', root);
  try { RCX.meta = await api('rm.rc.meta'); } catch (e) { body.className = ''; body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  body.className = '';
  const M = RCX.meta; RCX.date = RCX.date || M.today; RCX.month = RCX.month || M.today.slice(0, 7); RCX.from = RCX.from || M.today.slice(0, 8) + '01'; RCX.to = RCX.to || M.today;
  RCX.ver.date = RCX.ver.date || M.today; RCX.ver.time = RCX.ver.time || M.now_time;
  const tabs = [['report', 'Reconciliation Report', 'layers'], ['dept', 'Department Summary', 'factory'], ['var', 'Variance Analysis', 'alert'], ['verify', 'Physical Stock Verification', 'list']];
  body.innerHTML = '<div class="rin sk5 rc"><div class="rmm-tabs" role="tablist">' + tabs.map((t) => '<button role="tab" data-tab="' + t[0] + '" aria-selected="' + (RCX.tab === t[0]) + '">' + icon(t[2]) + esc(t[1]) + '</button>').join('') + '</div>' +
    '<div id="rc-kpi"></div><div id="rc-filters"></div><div id="rc-res"></div></div>';
  $$('[data-tab]', body).forEach((b) => { b.onclick = () => rcGoTab(root, b.dataset.tab); });
  rcFilters(root); rcRun(root);
}
function rcGoTab(root, tab) { RCX.tab = tab; $$('[data-tab]', root).forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === tab))); rcFilters(root); rcRun(root); }

/* ---- filter bar ---- */
function rcFilters(root) {
  const M = RCX.meta, box = $('#rc-filters', root), today = M.today;
  if (RCX.tab === 'verify') { box.innerHTML = ''; return; }
  const per = '<div class="f sk5-per"><label>Report Period</label><div class="sk5-seg" role="group">' + [['daily', 'Daily'], ['monthly', 'Monthly'], ['custom', 'Custom Range']].map((x) => '<button type="button" data-mode="' + x[0] + '" aria-pressed="' + (RCX.mode === x[0]) + '">' + icon('cal') + x[1] + '</button>').join('') + '</div></div>';
  const when = RCX.mode === 'daily' ? '<div class="f"><label for="rc-d">Select Date</label><input id="rc-d" type="date" max="' + esc(today) + '" value="' + esc(RCX.date) + '"></div>'
    : RCX.mode === 'monthly' ? '<div class="f"><label for="rc-m">Month &amp; Year</label><input id="rc-m" type="month" max="' + esc(today.slice(0, 7)) + '" value="' + esc(RCX.month) + '"></div>'
    : '<div class="f"><label for="rc-f">From Date</label><input id="rc-f" type="date" max="' + esc(today) + '" value="' + esc(RCX.from) + '"></div><div class="f"><label for="rc-t">To Date</label><input id="rc-t" type="date" max="' + esc(today) + '" value="' + esc(RCX.to) + '"></div>';
  const dep = '<div class="f"><label for="rc-dp">Department</label>' + rmSel('id="rc-dp"', M.departments.map((d) => [d, d]).concat([['Store', 'Store']]), RCX.dept, 'All Departments') + '</div>';
  const loc = '<div class="f"><label for="rc-l">Stock Location</label>' + rmSel('id="rc-l"', M.locations.map((l) => [l.value, l.label]), RCX.loc === 'all' ? '' : RCX.loc, 'All Locations') + '</div>';
  const cat = '<div class="f"><label for="rc-c">Category</label>' + rmSel('id="rc-c"', M.categories.map((c) => [c, c]), RCX.cat, 'All Categories') + '</div>';
  const mat = '<div class="f"><label for="rc-mt">Raw Material / Spec / Grade</label><input id="rc-mt" list="rc-ml" placeholder="All Materials" autocomplete="off" value="' + esc(RCX.matText) + '"><datalist id="rc-ml">' + M.materials.map((m) => '<option value="' + esc(rcMat(m)) + '"></option>').join('') + '</datalist></div>';
  const st = '<div class="f"><label for="rc-s">Status</label>' + rmSel('id="rc-s"', M.statuses.map((s) => [s, s]), RCX.status, 'All Statuses') + '</div>';
  box.innerHTML = '<div class="sk5-filters">' + per + when + (RCX.tab === 'var' ? '' : dep + loc + cat + mat + st) + '<div class="f sk5-go"><label>&nbsp;</label><button class="btn primary" id="rc-gen">' + icon('undo') + 'Generate Report</button></div></div>';
  const rd = (id, key) => { const el = $(id, box); if (el) el.onchange = el.oninput = (e) => { RCX[key] = e.target.value === '' && key === 'loc' ? 'all' : e.target.value; }; };
  $$('[data-mode]', box).forEach((b) => { b.onclick = () => { RCX.mode = b.dataset.mode; rcFilters(root); }; });
  rd('#rc-d', 'date'); rd('#rc-m', 'month'); rd('#rc-f', 'from'); rd('#rc-t', 'to'); rd('#rc-dp', 'dept'); rd('#rc-l', 'loc'); rd('#rc-c', 'cat'); rd('#rc-mt', 'matText'); rd('#rc-s', 'status');
  $('#rc-gen', box).onclick = () => rcRun(root);
  box.onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); rcRun(root); } };
}

/* ---- KPI cards ---- */
function rcKpiHtml(k) {
  const lines = (a) => (a && a.length ? a.slice(0, 2).map((x) => '<b>' + rcNum(x.qty) + ' ' + esc(x.unit) + '</b>').join('') + (a.length > 2 ? '<small>+' + (a.length - 2) + ' more unit' + (a.length - 2 === 1 ? '' : 's') + ' (see table)</small>' : '') : '<b>0.00</b>');
  return '<div class="sk5-kpis"><div class="sk5-k"><span class="sk5-ic">' + icon('arrow') + '</span><div><span>Total Issued</span>' + lines(k.issued) + '<small>To departments in this period</small></div></div>' +
    '<div class="sk5-k"><span class="sk5-ic">' + icon('factory') + '</span><div><span>Total Consumed</span>' + lines(k.consumed) + '<small>Verified consumption only' + (k.pending_consumption ? ' · ' + k.pending_consumption + ' row(s) await consumption reports' : '') + '</small></div></div>' +
    '<div class="sk5-k"><span class="sk5-ic">' + icon('undo') + '</span><div><span>Total Returned</span>' + lines(k.returned) + '<small>Returned to the store</small></div></div>' +
    '<div class="sk5-k ' + (k.unresolved ? 'warn' : '') + '"><span class="sk5-ic">' + icon('alert') + '</span><div><span>Unresolved Variances</span><b>' + k.unresolved + ' Item' + (k.unresolved === 1 ? '' : 's') + '</b><small>' + k.verified + ' of ' + k.tracked + ' rows physically verified</small></div></div></div>';
}

/* ---- run the current tab ---- */
async function rcRun(root) {
  const res = $('#rc-res', root); if (!res) return;
  if (RCX.tab === 'verify') { $('#rc-kpi', root).innerHTML = ''; return rcVerify(res, root); }
  RCX.err = ''; res.innerHTML = '<div class="loading">Generating report…</div>';
  try {
    if (RCX.tab === 'var') { RCX.va = await api('rm.rc.variances', { department: RCX.dept, status: RCX.vaStatus || RCX.status }); if (!$('#rc-res', root)) return; $('#rc-kpi', root).innerHTML = ''; return rcVariance(res, root); }
    const p = rcParams(), calls = [api('rm.rc.report', p)];
    if (RCX.tab === 'dept') calls.push(api('rm.rc.dept', p));
    const out = await Promise.all(calls); if (!$('#rc-res', root)) return;
    RCX.rep = out[0]; RCX.dep = out[1] || null;
  } catch (e) { if (!$('#rc-res', root)) return; $('#rc-kpi', root).innerHTML = ''; res.innerHTML = '<div class="banner crit" role="alert">' + esc(e.message) + '</div>'; return; }
  $('#rc-kpi', root).innerHTML = rcKpiHtml(RCX.rep.kpi);
  (RCX.tab === 'dept' ? rcDeptTab : rcReport)(res, root);
}
function rcPeriodLine(per) {
  const range = per.mode === 'daily' ? rcDate(per.from) : rcDate(per.from) + ' – ' + rcDate(per.to);
  return 'Period: ' + range + (per.in_progress ? ' (in progress, reported up to ' + rcDate(per.end) + ')' : '') + ' | Opening as on: ' + rcDate(per.opening_as_on) + ' | Closing as on: ' + rcDate(per.closing_as_on);
}
function rcHead(title, sub, tools) { return '<div class="sk5-hd"><div><h2>' + esc(title) + '</h2><div class="sk5-per-line">' + esc(sub) + '</div></div><div class="sk5-tools">' + tools + '</div></div>'; }
function rcTools(summary) {
  return '<button class="btn" id="rc-xls">' + icon('inbox') + 'Export to Excel</button><button class="btn" id="rc-prt">' + icon('list') + 'Print</button>' + (summary ? '<button class="btn" id="rc-sum">' + icon('bars') + 'View Summary</button>' : '');
}

/* ---- A. Reconciliation Report ---- */
function rcRowHtml(r, i, forPrint) {
  const nv = r.physical === null, cp = r.status === 'Consumption Reporting Pending';
  const consCell = cp && !r.consumed ? '<span class="rc-cpn" title="Production consumption has been entered but not yet verified. It is never estimated or deducted.">Consumption Reporting Pending</span>' : (r.consumed ? rcNum(r.consumed) : rcDash);
  const vcls = nv ? '' : r.variance < 0 ? 'neg' : r.variance > 0 ? 'pos' : '';
  const act = forPrint ? '' : '<td class="rc-act">' + (r.can_resolve && can('rm.rc.case.open') ? '<button class="btn sm primary" data-res="' + esc(r.key) + '">Resolve Variance</button>' : (r.case_id ? '<button class="btn sm" data-case="' + esc(r.case_id) + '">View Case</button>' : '<span class="muted">—</span>')) + '</td>';
  return '<tr><td>' + (i + 1) + '</td><td class="mono nowrap">' + esc(r.material_code) + '</td><td>' + esc(r.material_name) + (r.specification ? '<div class="small muted">' + esc(r.specification) + '</div>' : '') + '</td><td><span class="sk5-unit">' + esc(r.unit) + '</span></td>' +
    '<td class="num">' + (r.opening ? rcNum(r.opening) : rcDash) + '</td><td class="num">' + (r.issued ? rcNum(r.issued) : rcDash) + '</td><td class="num">' + consCell + '</td><td class="num">' + (r.returned ? rcNum(r.returned) : rcDash) + '</td>' +
    '<td class="num">' + rcSigned(r.adjustments + (r.other || 0)) + '</td><td class="num sk5-close"><b>' + rcNum(r.expected) + '</b></td>' +
    '<td class="num">' + (nv ? '<span class="rc-nvt">Not Verified</span>' : '<b>' + rcNum(r.physical) + '</b>') + (r.counted_on ? '<div class="small muted">' + esc(rcDate(r.counted_on)) + '</div>' : '') + '</td>' +
    '<td class="num ' + vcls + '">' + (nv ? rcDash : r.variance === 0 ? '<b>0.00</b>' : '<b>' + (r.variance > 0 ? '+' : '−') + rcNum(Math.abs(r.variance)) + '</b>') + '</td>' +
    '<td>' + rcPill(r.status) + (r.resolution ? '<div class="small muted">' + esc(r.resolution) + '</div>' : '') + '</td>' + act + '</tr>';
}
function rcGroupTable(g, forPrint) {
  const th = ['#', 'Material Code', 'Material Name &amp; Specification', 'Unit', 'Opening<br>Floor Stock', 'Material<br>Issued', 'Actual<br>Consumption', 'Material<br>Returned', 'Adjustments', 'Expected<br>Closing', 'Physical<br>Stock', 'Variance', 'Status'].concat(forPrint ? [] : ['Action']);
  const tot = g.totals.map((t) => '<tr class="sk5-total"><td colspan="4">Total' + (g.totals.length > 1 ? ' (' + esc(t.unit) + ')' : ' (' + esc(t.unit) + ')') + '</td><td class="num">' + rcNum(t.opening) + '</td><td class="num">' + rcNum(t.issued) + '</td><td class="num">' + rcNum(t.consumed) + '</td><td class="num">' + rcNum(t.returned) + '</td><td class="num">' + rcSigned(t.adjustments) + '</td><td class="num sk5-close">' + rcNum(t.expected) +
    '</td><td class="num">' + (t.counted ? rcNum(t.physical) : '<span class="rc-nvt">Not Verified</span>') + '</td><td class="num">' + (t.counted ? rcSigned(t.variance) : rcDash) + '</td><td colspan="' + (forPrint ? 1 : 2) + '"></td></tr>').join('');
  return '<div class="tbl-wrap"><table class="t sk5-t rc-t' + (forPrint ? ' sk5-pt' : '') + '"><thead><tr>' + th.map((h, i) => '<th class="' + (i >= 4 && i <= 11 ? 'num' : '') + '">' + h + '</th>').join('') + '</tr></thead><tbody>' + g.rows.map((r, i) => rcRowHtml(r, i, forPrint)).join('') + tot + '</tbody></table></div>';
}
function rcReport(res, root) {
  const rep = RCX.rep, groups = rep.groups.filter((g) => g.rows.length);
  res.innerHTML = '<div class="rin-card sk5-card">' + rcHead(rep.title, rcPeriodLine(rep.period), rcTools(true)) + (rep.warnings.length ? '<div class="banner warn">' + esc(rep.warnings[0]) + '</div>' : '') +
    (groups.length ? groups.map((g) => '<div class="rc-grp"><h3>' + esc(g.label) + ' <small>' + (g.kind === 'dept' ? 'Department floor stock' : 'Main store') + '</small></h3>' + rcGroupTable(g, false) + '<div class="sk5-note">' + esc(g.formula) + '</div></div>').join('')
      : '<div class="empty"><b>No stock or movements for this selection.</b>Change the period, department or filters and generate again.</div>') +
    '<div class="rc-foot"><div class="rc-sum"><h4>Reconciliation Summary</h4>' + rcSummaryHtml(rep) + '</div><div class="rc-sum"><h4>Physical Stock Verification</h4><p>Only a submitted physical count confirms a shortage or excess. Rows without a count show <b>Not Verified</b>: no variance is invented, and unused floor stock is not a discrepancy.</p>' +
    (can('rm.rc.ver.save') ? '<button class="btn primary" id="rc-startv">' + icon('list') + 'Start Physical Verification</button>' : '') + '</div></div>' +
    '<div class="sk5-note">Expected Closing = Opening + Issued − Verified Consumption − Returned ± Adjustments (for a department). Variance = Physical − Expected: negative is a shortage, positive an excess. Different units are never added; totals are per unit.</div></div>';
  rcBindReport(res, root); rcBindTools(root, 'report');
}
function rcSummaryHtml(rep) {
  const c = { Matched: 0, Shortage: 0, Excess: 0, 'Not Verified': 0, 'Pending Investigation': 0, 'Partially Resolved': 0, Resolved: 0, 'Consumption Reporting Pending': 0 }; rep.rows.forEach((r) => { c[r.status] = (c[r.status] || 0) + 1; });
  return '<ul class="sk5-ul">' + Object.keys(c).filter((k) => c[k]).map((k) => '<li><b>' + c[k] + '</b> ' + rcPill(k) + '</li>').join('') + '</ul>' + (rep.rows.length ? '' : '<div class="muted small">Nothing to summarise.</div>');
}
function rcBindReport(res, root) {
  $$('[data-res]', res).forEach((b) => { b.onclick = () => { const r = RCX.rep.rows.find((x) => x.key === b.dataset.res); if (r) rcResolve(r, root); }; });
  $$('[data-case]', res).forEach((b) => { b.onclick = () => rcCaseView(b.dataset.case, root); });
  const sv = $('#rc-startv', res); if (sv) sv.onclick = () => rcGoTab(root, 'verify');
  const sm = $('#rc-sum', res); if (sm) sm.onclick = () => rcSummaryDrawer();
}

/* ---- B. Department Summary ---- */
function rcDeptTab(res, root) {
  const d = RCX.dep;
  const body = d.rows.map((r) => '<tr class="sk5-click" data-dept="' + esc(r.dept) + '" tabindex="0"><td><b>' + esc(r.label) + '</b></td><td class="num">' + r.tracked + '</td><td class="num">' + r.verified + '</td><td class="num">' + r.matched + '</td><td class="num ' + (r.shortages ? 'neg' : '') + '">' + r.shortages + '</td><td class="num ' + (r.excesses ? 'pos' : '') + '">' + r.excesses + '</td><td class="num">' + r.pending + '</td><td class="num">' + r.consumption_pending + '</td><td>' + (r.last_verification ? esc(rcDate(r.last_verification)) : '<span class="muted">Never</span>') + '</td></tr>').join('');
  res.innerHTML = '<div class="rin-card sk5-card">' + rcHead(d.title, rcPeriodLine(d.period), rcTools(false)) + '<div class="tbl-wrap"><table class="t sk5-t"><thead><tr><th>Department</th><th class="num">Materials Tracked</th><th class="num">Physically Verified</th><th class="num">Matched / Resolved</th><th class="num">Shortages</th><th class="num">Excesses</th><th class="num">Under Investigation</th><th class="num">Consumption Pending</th><th>Last Verification</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
    '<div class="sk5-note">Click a department to open its Reconciliation Report.</div></div>';
  $$('.sk5-click', res).forEach((tr) => { const go = () => { RCX.dept = tr.dataset.dept; rcGoTab(root, 'report'); }; tr.onclick = go; tr.onkeydown = (e) => { if (e.key === 'Enter') go(); }; });
  rcBindTools(root, 'dept');
}

/* ---- C. Variance Analysis ---- */
function rcVariance(res, root) {
  const d = RCX.va, c = d.counts;
  const cols = [{ key: 'case_id', label: 'Case', cls: 'mono nowrap' }, { key: 'cutoff_date', label: 'Count Date', html: (r) => esc(rcDate(r.cutoff_date)) }, { key: 'department', label: 'Department', html: (r) => esc(rcLocLabel(r.department)) },
    { key: 'material_name', label: 'Material', html: (r) => esc(r.material_name) + (r.specification ? '<div class="small muted">' + esc(r.specification) + '</div>' : '') }, { key: 'unit', label: 'Unit' },
    { key: 'expected', label: 'Expected', num: 1, html: (r) => rcNum(r.expected) }, { key: 'physical', label: 'Physical', num: 1, html: (r) => rcNum(r.physical) },
    { key: 'original_variance', label: 'Original Variance', num: 1, html: (r) => rcSigned(r.original_variance) }, { key: 'remaining', label: 'Remaining Variance', num: 1, html: (r) => '<b class="' + (r.remaining < 0 ? 'neg' : r.remaining > 0 ? 'pos' : '') + '">' + (r.remaining ? rcSigned(r.remaining) : '0.00') + '</b>' },
    { key: 'status', label: 'Status', html: (r) => rcPill(r.status) + (r.resolution ? '<div class="small muted">' + esc(r.resolution) + '</div>' : '') },
    { key: 'reasons', label: 'Reason', html: (r) => (r.reasons.length ? esc(r.reasons.join(', ')) : '<span class="muted">—</span>') }];
  RCX.vaT = RCX.vaT || {};
  const t = tableHtml(cols, d.rows, { state: RCX.vaT, pageSize: 25, rowAttr: (r) => 'class="sk5-click" tabindex="0" data-case="' + esc(r.case_id) + '"' });
  res.innerHTML = '<div class="rin-card sk5-card">' + rcHead('Variance Analysis', c.shortages + ' shortage' + (c.shortages === 1 ? '' : 's') + ' · ' + c.excesses + ' excess' + (c.excesses === 1 ? '' : 'es') + ' · ' + c.pending + ' pending investigation · ' + c.partial + ' partly resolved · ' + c.resolved + ' resolved', rcTools(false)) +
    '<div class="sk5-filters rc-vf"><div class="f"><label for="rc-vs">Status</label>' + rmSel('id="rc-vs"', RCX.meta.statuses.map((s) => [s, s]), RCX.vaStatus, 'All Statuses') + '</div></div>' +
    '<div id="rc-vat">' + (d.rows.length ? t.html : '<div class="empty"><b>No variances recorded.</b>A case is opened when a submitted physical count differs from the expected stock.</div>') + '</div></div>';
  $('#rc-vs', res).onchange = (e) => { RCX.vaStatus = e.target.value; rcRun(root); };
  const draw = () => rcVariance(res, root);
  bindTable($('#rc-vat', res), RCX.vaT, draw);
  $$('.sk5-click', res).forEach((tr) => { const go = () => rcCaseView(tr.dataset.case, root); tr.onclick = go; tr.onkeydown = (e) => { if (e.key === 'Enter') go(); }; });
  rcBindTools(root, 'var');
}

/* ---- case drawer (read-only history) ---- */
async function rcCaseView(id, root) {
  const dr = prrDrawerShell('Case ' + id, 'Reconciliation case history', true);
  let g; try { g = await api('rm.rc.case.get', { case_id: id }); } catch (e) { $('#dr-b', dr.el).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  $('#dr-b', dr.el).innerHTML = rcCaseBody(g);
  const row = Object.assign({}, g.kase, { case_id: id, can_resolve: !g.closed });
  if (!g.closed && (can('rm.rc.correct') || can('rm.rc.adjust') || can('rm.rc.link') || can('rm.rc.recount'))) { const f = $('#dr-f', dr.el); f.hidden = false; f.innerHTML = '<span class="grow"></span><button class="btn primary" id="rc-open-res">Resolve Variance</button>'; $('#rc-open-res', dr.el).onclick = () => { dr.close(); rcResolve(row, root, id); }; }
}
function rcCaseBody(g) {
  const k = g.kase;
  return '<div class="kv">' + rmKv('Material', esc(k.material_name) + (k.specification ? ' · ' + esc(k.specification) : '') + ' <span class="mono">' + esc(k.material_code) + '</span>') + rmKv('Department / Location', esc(rcLocLabel(k.loc))) + rmKv('Unit', esc(k.unit)) +
    rmKv('Count cutoff', esc(rcDate(k.cutoff_date)) + (g.verification.cutoff_ts ? ' · ' + esc(String(g.verification.cutoff_ts).slice(11, 16)) : '')) + rmKv('Expected at cutoff', rcNum(k.expected)) + rmKv('Physical count', rcNum(k.physical)) + rmKv('Original variance', rcSigned(k.original_variance)) + rmKv('Remaining variance', '<b>' + (k.remaining ? rcSigned(k.remaining) : '0.00') + '</b>') +
    rmKv('Status', rcPill(k.status) + (k.resolution ? ' ' + esc(k.resolution) : '')) + rmKv('Counted by', esc(g.verification.verified_by || '—')) + '</div>' +
    (g.pending_cons ? '<div class="banner warn">' + g.pending_cons + ' production consumption report(s) for this department are still waiting for verification. The shortage may not be real until they are verified.</div>' : '') +
    '<div><div class="lbl">Actions taken</div>' + (g.actions.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>When</th><th>By</th><th>Method</th><th>Reason</th><th class="num">Before → After</th><th>Result</th></tr></thead><tbody>' + g.actions.map((a) => '<tr><td class="nowrap">' + esc(fmtTs(a.at)) + '</td><td>' + esc(a.by) + '</td><td>' + esc(a.method) + '</td><td>' + esc(a.reason || '—') + '<div class="small muted">' + esc(a.remarks || '') + '</div></td><td class="num">' + (a.status === 'Posted' ? rcNum(a.expected_before) + ' → ' + rcNum(a.expected_after) : '—') + '</td><td>' + esc(a.status) + (a.final_status ? '<div class="small muted">' + esc(a.final_status) + '</div>' : '') + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">No action has been taken on this case.</div>') + '</div>' +
    '<div><div class="lbl">Source transactions at this location</div>' + (g.sources.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>Document</th><th>Movement</th><th>Date</th><th class="num">Quantity</th></tr></thead><tbody>' + g.sources.map((s) => '<tr><td class="mono">' + esc(s.doc_id) + '</td><td>' + esc(s.movement_type) + '</td><td>' + esc(rcDate(s.date)) + '</td><td class="num">' + rcNum(s.qty) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">No source transactions.</div>') + '</div>' +
    (g.audit ? '<div><div class="lbl">Audit trail</div>' + (g.audit.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>When</th><th>By</th><th>Action</th><th>Detail</th></tr></thead><tbody>' + g.audit.map((a) => '<tr><td class="nowrap">' + esc(fmtTs(a.at)) + '</td><td>' + esc(a.by) + '</td><td>' + esc(a.action) + '</td><td class="small">' + esc([a.from, a.to, a.reason].filter(Boolean).join(' · ')) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">No audit rows.</div>') + '</div>' : '');
}

/* ---- Resolve Variance drawer ---- */
async function rcResolve(row, root, caseId) {
  const dr = prrDrawerShell('Resolve Variance', 'Record why the physical count differs and how it is being corrected', true), body = $('#dr-b', dr.el), foot = $('#dr-f', dr.el);
  body.innerHTML = '<div class="loading">Opening case…</div>';
  let id = caseId || row.case_id, g;
  try {
    if (!id) { const o = await api('rm.rc.case.open', { item_id: row.item_id }); id = o.case_id; }
    g = await api('rm.rc.case.get', { case_id: id });
  } catch (e) { body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const S = { method: '', reason: '', remarks: '', txn: '', qty: '', adj: '', link: '', rid: rcRid(), busy: false, prev: null, err: '' };
  const allow = [['CORRECT', 'A', 'Correct Existing Transaction', 'rm.rc.correct'], ['MISSING', 'B', 'Record Missing Transaction', 'rm.rc.link'], ['ADJUST', 'C', 'Authorized Stock Adjustment', 'rm.rc.adjust'], ['RECOUNT', 'D', 'Request Physical Recount', 'rm.rc.recount']].filter((m) => can(m[3]));
  const k = g.kase, needQ = g.kase.remaining;
  const paint = () => {
    const m = S.method;
    const methodHtml = allow.map((x) => '<label class="rc-meth ' + (m === x[0] ? 'on' : '') + '"><input type="radio" name="rc-m" value="' + x[0] + '"' + (m === x[0] ? ' checked' : '') + '><b>' + x[1] + '</b> ' + esc(x[2]) + '</label>').join('') || '<div class="muted small">Your account can view this case but cannot post a correction.</div>';
    let det = '';
    if (m === 'CORRECT') det = g.correctable.length ? '<div class="f"><label for="rc-tx">Transaction to correct</label>' + rmSel('id="rc-tx"', g.correctable.map((c) => [c.key, c.doc_id + ' · ' + c.movement_type + ' · ' + rcDate(c.date) + ' · ' + rcNum(c.qty) + ' ' + k.unit]), S.txn, 'Choose a transaction') + '</div><div class="f"><label for="rc-cq">Correct quantity (' + esc(k.unit) + ')</label><input id="rc-cq" inputmode="decimal" value="' + esc(S.qty) + '" placeholder="e.g. 455"></div>' : '<div class="banner warn">No posted issue, receipt or consumption dated on or before the count is available to correct here.</div>';
    else if (m === 'ADJUST') det = '<div class="f"><label for="rc-aq">Adjustment quantity (' + esc(k.unit) + ')</label><input id="rc-aq" inputmode="decimal" value="' + esc(S.adj) + '" placeholder="' + esc(rcNum(Math.abs(needQ))) + '"></div><div class="small muted">Posts ' + (needQ < 0 ? 'a write-off of the shortage' : 'a gain for the excess') + ' dated on the count date. Enter the amount that closes the variance, or less to close it only partly.</div>';
    else if (m === 'MISSING') det = '<div class="small muted">Record the missing transaction in its normal screen (Material Issue, Production Return or Resin Production), dated on or before ' + esc(rcDate(k.cutoff_date)) + ', then link its document number here. This screen never posts it for you.</div><div class="row gap"><a class="btn sm" href="#rm/issues">Open Material Issue</a><a class="btn sm" href="#prod/resin">Open Resin Production</a></div><div class="f"><label for="rc-lk">Recorded transaction number</label><input id="rc-lk" value="' + esc(S.link) + '" placeholder="Document number"></div>';
    else if (m === 'RECOUNT') det = '<div class="small muted">Opens a new draft physical count for ' + esc(rcLocLabel(k.loc)) + '. The original count stays on file; a matching recount closes this case.</div>';
    const p = S.prev, pv = p ? '<div class="rc-prev"><div class="lbl">Before and after</div><div class="kv">' + (p.original_ref ? rmKv('Transaction', '<span class="mono">' + esc(p.original_ref) + '</span>') : '') + (p.original_qty || p.corrected_qty ? rmKv('Quantity', rcNum(p.original_qty) + ' → ' + rcNum(p.corrected_qty) + ' ' + esc(p.unit || k.unit)) : '') +
      rmKv('Expected closing', rcNum(p.expected_before) + ' → <b>' + rcNum(p.expected_after) + '</b>') + rmKv('Physical count', rcNum(p.physical)) + rmKv('Variance', rcSigned(p.remaining_before) + ' → <b>' + (p.remaining_after ? rcSigned(p.remaining_after) : '0.00') + '</b>') + rmKv('Outcome', esc(p.outcome || p.label || '')) + '</div></div>' : '';
    body.innerHTML = '<div class="kv">' + rmKv('Material', esc(k.material_name) + (k.specification ? ' · ' + esc(k.specification) : '')) + rmKv('Code', '<span class="mono">' + esc(k.material_code) + '</span>') + rmKv('Department', esc(rcLocLabel(k.loc))) + rmKv('Expected at ' + rcDate(k.cutoff_date), rcNum(k.expected) + ' ' + esc(k.unit)) + rmKv('Physical count', rcNum(k.physical) + ' ' + esc(k.unit)) + rmKv('Variance', '<b class="' + (k.remaining < 0 ? 'neg' : 'pos') + '">' + rcSigned(k.remaining) + ' ' + esc(k.unit) + '</b> ' + rcPill(k.status)) + '</div>' +
      (g.pending_cons ? '<div class="banner warn">' + g.pending_cons + ' production consumption report(s) are still unverified. Consumption is never estimated, so this may not be a real shortage.</div>' : '') +
      '<div class="f"><label for="rc-rs">Reason for variance <span class="req">*</span></label>' + rmSel('id="rc-rs"', g.reasons.map((r) => [r, r]), S.reason, 'Select reason') + '</div>' +
      '<div><div class="lbl">Rectification method <span class="req">*</span></div><div class="rc-meths">' + methodHtml + '</div></div>' + det +
      '<div class="f"><label for="rc-rm">Remarks <span class="req">*</span></label><textarea id="rc-rm" rows="3" placeholder="' + (S.reason === 'Other' ? 'Describe the reason (required for Other)' : 'Why is this correction being made?') + '">' + esc(S.remarks) + '</textarea></div>' + pv + (S.err ? '<div class="banner crit" role="alert">' + esc(S.err) + '</div>' : '');
    foot.hidden = false; foot.innerHTML = '<span class="grow"></span><button class="btn" id="rc-cancel">Cancel</button>' + (allow.length ? '<button class="btn primary" id="rc-post"' + (S.busy ? ' disabled' : '') + '>' + (S.busy ? 'Posting…' : m === 'RECOUNT' ? 'Request Recount' : m === 'MISSING' ? 'Link Transaction' : 'Post Correction') + '</button>' : '');
    $('#rc-cancel', foot).onclick = dr.close; const pb = $('#rc-post', foot); if (pb) pb.onclick = submit;
    const on = (sel, key, fn) => { const el = $(sel, body); if (el) el.oninput = el.onchange = (e) => { S[key] = e.target.value; if (fn) fn(); }; };
    on('#rc-rs', 'reason', null); on('#rc-rm', 'remarks', null); on('#rc-tx', 'txn', preview); on('#rc-cq', 'qty', previewSoon); on('#rc-aq', 'adj', previewSoon); on('#rc-lk', 'link', previewSoon);
    $$('[name="rc-m"]', body).forEach((r) => { r.onchange = () => { S.method = r.value; S.prev = null; S.err = ''; paint(); }; });
    const rsEl = $('#rc-rs', body); if (rsEl) rsEl.onchange = (e) => { S.reason = e.target.value; paint(); };
  };
  let tmr = null; const previewSoon = () => { clearTimeout(tmr); tmr = setTimeout(preview, 350); };
  const preview = async () => {
    const m = S.method; S.prev = null; let p = null;
    if (m === 'CORRECT' && S.txn && S.qty !== '') p = { method: 'CORRECT', txn_key: S.txn, correct_qty: S.qty };
    else if (m === 'ADJUST' && S.adj !== '') p = { method: 'ADJUST', quantity: S.adj };
    else if (m === 'MISSING' && S.link) p = { method: 'MISSING', txn_ref: S.link };
    if (!p) return;
    try { S.prev = await api('rm.rc.preview', Object.assign({ case_id: id }, p)); S.err = ''; } catch (e) { S.err = e.message; }
    const keep = document.activeElement && document.activeElement.id, pos = document.activeElement && document.activeElement.selectionStart; paint();
    if (keep) { const el = $('#' + keep, body); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (x) { /* not a text input */ } } }
  };
  const submit = async () => {
    if (S.busy) return; S.err = '';
    if (!S.method) { S.err = 'Choose a rectification method.'; return paint(); }
    if (!S.reason) { S.err = 'Select the reason for the variance.'; return paint(); }
    S.busy = true; paint();
    try {
      if (S.method === 'RECOUNT') { const o = await api('rm.rc.recount', { case_id: id, remarks: S.remarks }); toast('Recount requested. A draft count is ready.', 'ok'); dr.close(); RCX.ver = Object.assign(RCX.ver, { view: 'form', id: o.verification_id, recountCase: id }); rcGoTab(root, 'verify'); return; }
      const act = S.method === 'CORRECT' ? 'rm.rc.correct' : S.method === 'ADJUST' ? 'rm.rc.adjust' : 'rm.rc.link', pl = { case_id: id, reason: S.reason, remarks: S.remarks, request_id: S.rid };
      if (S.method === 'CORRECT') { pl.txn_key = S.txn; pl.correct_qty = S.qty; } else if (S.method === 'ADJUST') pl.quantity = S.adj; else pl.txn_ref = S.link;
      const o = await api(act, pl);
      toast('Posted: ' + (o.kase && o.kase.resolution ? o.kase.resolution : o.kase ? o.kase.status : 'done'), 'ok'); dr.close(); rcRun(root);
    } catch (e) { S.busy = false; S.err = e.message || 'The correction was not posted.'; paint(); }
  };
  foot.hidden = false; paint();
}

/* ---- D. Physical Stock Verification ---- */
function rcSummaryDrawer() {
  const rep = RCX.rep, dr = prrDrawerShell('Reconciliation Summary', rcPeriodLine(rep.period), false);
  $('#dr-b', dr.el).innerHTML = rcSummaryHtml(rep) + '<div class="small muted">' + rep.kpi.verified + ' of ' + rep.kpi.tracked + ' rows have a submitted physical count.</div>';
}
async function rcVerify(res, root) {
  const V = RCX.ver, M = RCX.meta;
  if (V.view === 'history') return rcVerHistory(res, root);
  if (V.view === 'result') return rcVerResult(res, root);
  if (!can('rm.rc.ver.save')) { res.innerHTML = '<div class="rin-card sk5-card"><h2>Physical Stock Verification</h2><div class="banner warn">Your account can view counts but cannot record one.</div><button class="btn" id="rc-hist">View Previous Verifications</button></div>'; $('#rc-hist', res).onclick = () => { V.view = 'history'; rcVerify(res, root); }; return; }
  if (!V.loc) V.loc = M.locations[0] ? M.locations[0].value : 'Stores';
  const load = async () => {
    try { const it = await api('rm.rc.ver.items', { location: V.loc }); V.items = it.items; V.label = it.label; } catch (e) { V.items = []; V.err = e.message; }
    if (V.id && !V.loaded) { try { const g = await api('rm.rc.ver.get', { verification_id: V.id }); V.version = g.header.version; V.date = g.header.date; V.time = g.header.time; V.loc = g.header.loc; V.remarks = g.header.remarks; g.items.forEach((i) => { V.qty[i.rm_id + '|' + i.unit] = String(i.qty); }); V.loaded = true; const it2 = await api('rm.rc.ver.items', { location: V.loc }); V.items = it2.items; V.label = it2.label; } catch (e) { V.err = e.message; } }
  };
  res.innerHTML = '<div class="loading">Loading…</div>'; await load(); if (!$('#rc-res', root)) return;
  const draw = () => {
    const email = (S.user && S.user.email) || 'Recorded automatically';
    res.innerHTML = '<div class="rin-card sk5-card"><div class="sk5-hd"><div><h2>Physical Stock Verification</h2><div class="sk5-per-line">Count what is physically on the floor. The expected quantity is hidden while you count and is shown only after you submit.</div></div><div class="sk5-tools"><button class="btn" id="rc-hist">View Previous Verifications</button></div></div>' +
      (V.recountCase ? '<div class="banner">This count is a recount for case <b>' + esc(V.recountCase) + '</b>.</div>' : '') + (V.err ? '<div class="banner crit" role="alert">' + esc(V.err) + '</div>' : '') +
      '<div class="sk5-filters"><div class="f"><label for="rc-vd">Verification Date</label><input id="rc-vd" type="date" max="' + esc(M.today) + '" value="' + esc(V.date) + '"></div><div class="f"><label for="rc-vt">Cutoff Time</label><input id="rc-vt" type="time" value="' + esc(V.time) + '"></div>' +
      '<div class="f"><label for="rc-vl">Department / Location</label>' + rmSel('id="rc-vl"', M.locations.map((l) => [l.value, l.label]), V.loc, false) + '</div><div class="f"><label>Verified By</label><input value="' + esc(email) + '" readonly aria-readonly="true"></div></div>' +
      (V.items.length ? '<div class="tbl-wrap"><table class="t sk5-t"><thead><tr><th>#</th><th>Material Code</th><th>Material Name</th><th>Specification</th><th>Unit</th><th class="num">Physical Quantity</th></tr></thead><tbody>' + V.items.map((m, i) => '<tr><td>' + (i + 1) + '</td><td class="mono nowrap">' + esc(m.material_code) + '</td><td>' + esc(m.material_name) + '</td><td>' + (m.specification ? esc(m.specification) : '<span class="muted">—</span>') + '</td><td><span class="sk5-unit">' + esc(m.unit) + '</span></td><td class="num"><input class="rc-q" data-k="' + esc(m.rm_id + '|' + m.unit) + '" inputmode="decimal" aria-label="Physical quantity of ' + esc(m.material_name) + '" value="' + esc(V.qty[m.rm_id + '|' + m.unit] || '') + '"></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty"><b>No materials have moved through ' + esc(V.label || 'this location') + ' yet.</b>There is nothing to count here.</div>') +
      '<div class="f"><label for="rc-vr">Remarks</label><textarea id="rc-vr" rows="2">' + esc(V.remarks) + '</textarea></div><div class="small muted">Leave a quantity blank for a material you did not count. Blank is "not counted", never zero. Each count is stored permanently with its date and time.</div>' +
      '<div class="rc-vfoot"><button class="btn" id="rc-save">Save Draft</button><button class="btn primary" id="rc-submit">Submit Verification</button></div></div>';
    const bind = (id, key) => { const el = $(id, res); if (el) el.oninput = el.onchange = (e) => { V[key] = e.target.value; }; };
    bind('#rc-vd', 'date'); bind('#rc-vt', 'time'); bind('#rc-vr', 'remarks');
    $('#rc-vl', res).onchange = async (e) => { V.loc = e.target.value; V.qty = {}; V.id = ''; V.loaded = false; V.recountCase = ''; res.innerHTML = '<div class="loading">Loading…</div>'; await load(); draw(); };
    $$('.rc-q', res).forEach((i) => { i.oninput = () => { V.qty[i.dataset.k] = i.value; }; });
    $('#rc-hist', res).onclick = () => { V.view = 'history'; rcVerify(res, root); };
    const send = async (submit) => {
      const items = V.items.map((m) => ({ rm_id: m.rm_id, unit: m.unit, qty: V.qty[m.rm_id + '|' + m.unit] === undefined ? '' : V.qty[m.rm_id + '|' + m.unit] }));
      if (submit && !items.some((i) => i.qty !== '')) { V.err = 'Enter at least one counted quantity before submitting.'; return draw(); }
      if (submit && !(await confirmDialog('Submit this verification?', 'A submitted count is permanent and cannot be edited. Variances will be calculated against the expected stock at the count date.', 'Submit', false))) return;
      V.rid = V.rid || rcRid(); $$('#rc-save,#rc-submit', res).forEach((b) => { b.disabled = true; });
      try {
        const o = await api('rm.rc.ver.save', { request_id: V.rid, verification_id: V.id || undefined, date: V.date, time: V.time, location: V.loc, items, remarks: V.remarks, submit: !!submit, version: V.version || undefined });
        V.rid = ''; V.id = o.verification_id; V.version = o.version; V.err = '';
        if (submit) { V.result = o; V.view = 'result'; return rcVerify(res, root); }
        toast('Draft saved.', 'ok'); draw();
      } catch (e) { V.err = e.message; draw(); }
    };
    $('#rc-save', res).onclick = () => send(false); $('#rc-submit', res).onclick = () => send(true);
  };
  draw();
}
async function rcVerResult(res, root) {
  const V = RCX.ver; res.innerHTML = '<div class="loading">Loading result…</div>';
  let g; try { g = await api('rm.rc.ver.get', { verification_id: V.id }); } catch (e) { res.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const diffs = g.items.filter((i) => i.variance), h = g.header;
  res.innerHTML = '<div class="rin-card sk5-card"><div class="sk5-hd"><div><h2>Verification ' + esc(h.verification_id) + ' submitted</h2><div class="sk5-per-line">' + esc(rcDate(h.date)) + ' · ' + esc(h.time) + ' · ' + esc(rcLocLabel(h.loc)) + ' · by ' + esc(h.verified_by) + '</div></div></div>' +
    '<div class="banner ' + (diffs.length ? 'warn' : '') + '">' + (diffs.length ? diffs.length + ' material(s) differ from the expected stock. Open the Reconciliation Report to resolve them.' : 'Every counted material matches the expected stock.') + '</div>' +
    '<div class="tbl-wrap"><table class="t sk5-t"><thead><tr><th>Material Code</th><th>Material</th><th>Unit</th><th class="num">Physical</th><th class="num">Expected</th><th class="num">Variance</th></tr></thead><tbody>' + g.items.map((i) => '<tr><td class="mono">' + esc(i.material_code) + '</td><td>' + esc(i.material_name) + (i.specification ? '<div class="small muted">' + esc(i.specification) + '</div>' : '') + '</td><td>' + esc(i.unit) + '</td><td class="num">' + rcNum(i.qty) + '</td><td class="num">' + rcNum(i.expected) + '</td><td class="num ' + (i.variance < 0 ? 'neg' : i.variance > 0 ? 'pos' : '') + '"><b>' + (i.variance ? rcSigned(i.variance) : '0.00') + '</b></td></tr>').join('') + '</tbody></table></div>' +
    '<div class="rc-vfoot"><button class="btn" id="rc-new">New Verification</button><button class="btn primary" id="rc-toreport">Open Reconciliation Report</button></div></div>';
  $('#rc-new', res).onclick = () => { RCX.ver = Object.assign(RCX.ver, { view: 'form', id: '', version: 0, qty: {}, remarks: '', loaded: false, recountCase: '', result: null, err: '' }); rcVerify(res, root); };
  $('#rc-toreport', res).onclick = () => { RCX.mode = 'daily'; RCX.date = h.date; RCX.dept = ''; RCX.loc = h.loc; rcGoTab(root, 'report'); };
}
async function rcVerHistory(res, root) {
  const V = RCX.ver; res.innerHTML = '<div class="loading">Loading…</div>';
  let d; try { d = await api('rm.rc.ver.list', {}); } catch (e) { res.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  res.innerHTML = '<div class="rin-card sk5-card"><div class="sk5-hd"><div><h2>Previous Verifications</h2><div class="sk5-per-line">Submitted counts are permanent. Drafts can still be continued.</div></div><div class="sk5-tools"><button class="btn" id="rc-back">Back to count</button></div></div>' +
    (d.rows.length ? '<div class="tbl-wrap"><table class="t sk5-t"><thead><tr><th>Verification</th><th>Date</th><th>Cutoff</th><th>Location</th><th>Status</th><th class="num">Materials</th><th class="num">Differences</th><th>Verified By</th><th></th></tr></thead><tbody>' + d.rows.map((r) => '<tr><td class="mono">' + esc(r.verification_id) + (r.recount_of ? '<div class="small muted">recount</div>' : '') + '</td><td>' + esc(rcDate(r.date)) + '</td><td>' + esc(String(r.cutoff_ts).slice(11, 16)) + '</td><td>' + esc(rcLocLabel(r.loc)) + '</td><td>' + esc(r.status) + '</td><td class="num">' + r.counted + '</td><td class="num">' + (r.differences === null ? '—' : r.differences) + '</td><td>' + esc(r.verified_by) + '</td><td><button class="btn sm" data-v="' + esc(r.verification_id) + '" data-s="' + esc(r.status) + '">' + (r.status === 'Draft' ? 'Continue' : 'View') + '</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="empty"><b>No verifications yet.</b></div>') + '</div>';
  $('#rc-back', res).onclick = () => { V.view = 'form'; rcVerify(res, root); };
  $$('[data-v]', res).forEach((b) => { b.onclick = () => { V.id = b.dataset.v; V.loaded = false; V.qty = {}; V.view = b.dataset.s === 'Draft' ? 'form' : 'result'; rcVerify(res, root); }; });
}

/* ---- export / print ---- */
function rcSheet() {
  const tab = RCX.tab, gen = new Date().toLocaleString('en-GB'), N = (v) => (v === '' || v == null ? '' : Number(v)), head = (a) => a.map((v) => ({ v, s: 1 }));
  const top = (title, sub, rep) => [[{ v: title, s: 4 }], [sub], ['Department: ' + (RCX.dept || 'All') + (RCX.cat ? ' | Category: ' + RCX.cat : '') + (RCX.matText ? ' | Material: ' + RCX.matText : '') + (RCX.status ? ' | Status: ' + RCX.status : '')], ['Generated: ' + gen + (rep && rep.generated_by ? ' by ' + rep.generated_by : '')], []];
  if (tab === 'dept') { const d = RCX.dep; return { name: 'Department Summary', title: d.title, rows: top(d.title, rcPeriodLine(d.period), d).concat([head(['Department', 'Materials Tracked', 'Physically Verified', 'Matched / Resolved', 'Shortages', 'Excesses', 'Under Investigation', 'Consumption Pending', 'Last Verification'])]).concat(d.rows.map((r) => [r.label, r.tracked, r.verified, r.matched, r.shortages, r.excesses, r.pending, r.consumption_pending, r.last_verification])) }; }
  if (tab === 'var') { const d = RCX.va; return { name: 'Variance Analysis', title: 'Variance Analysis', rows: top('Variance Analysis', 'Generated from reconciliation cases', d).concat([head(['Case', 'Count Date', 'Department', 'Material Code', 'Material', 'Specification', 'Unit', 'Expected', 'Physical', 'Original Variance', 'Remaining Variance', 'Status', 'Reasons'])]).concat(d.rows.map((r) => [r.case_id, r.cutoff_date, rcLocLabel(r.department), r.material_code, r.material_name, r.specification, r.unit, N(r.expected), N(r.physical), N(r.original_variance), N(r.remaining), r.status, r.reasons.join(', ')])) }; }
  const rep = RCX.rep, rows = top(rep.title, rcPeriodLine(rep.period), rep).concat([head(['Department / Location', 'Material Code', 'Material', 'Specification', 'Unit', 'Opening Floor Stock', 'Material Issued', 'Actual Consumption', 'Material Returned', 'Adjustments', 'Expected Closing', 'Physical Stock', 'Variance', 'Status'])]);
  rep.groups.forEach((g) => { g.rows.forEach((r) => rows.push([g.label, r.material_code, r.material_name, r.specification, r.unit, N(r.opening), N(r.issued), r.status === 'Consumption Reporting Pending' && !r.consumed ? 'Consumption Reporting Pending' : N(r.consumed), N(r.returned), N(r.adjustments + (r.other || 0)), N(r.expected), r.physical === null ? 'Not Verified' : N(r.physical), r.physical === null ? '' : N(r.variance), r.status])); });
  return { name: 'Reconciliation Report', title: rep.title, rows };
}
function rcBindTools(root, tab) {
  const per = (RCX.rep && RCX.rep.period) || (RCX.dep && RCX.dep.period) || { from: '', end: '' }, audit = (kind) => api('rm.rc.export', { kind, tab, summary: tab === 'var' ? 'Variance Analysis' : (RCX.dep && tab === 'dept' ? RCX.dep.title : RCX.rep.title) }).catch(() => {});
  const x = $('#rc-xls', root); if (x) x.onclick = async () => { const sh = rcSheet(); await audit('export'); fgsXlsx('material-reconciliation-' + tab + '-' + (per.from || 'all'), [{ name: sh.name, rows: sh.rows, widths: [20, 16, 30, 24, 8, 14, 14, 18, 14, 14, 14, 14, 14, 22] }]); };
  const p = $('#rc-prt', root); if (p) p.onclick = async () => { await audit('print'); rcPrint(tab); };
}
function rcPrint(tab) {
  const sh = rcSheet(), old = $('#sk5-print'); if (old) old.remove();
  const el = document.createElement('div'); el.id = 'sk5-print';
  const tbl = tab === 'report' ? RCX.rep.groups.filter((g) => g.rows.length).map((g) => '<h3>' + esc(g.label) + '</h3>' + rcGroupTable(g, true)).join('') : '<table class="t sk5-pt"><tbody>' + sh.rows.slice(5).map((r, i) => '<tr>' + r.map((c) => (i === 0 ? '<th>' : '<td>') + esc(typeof c === 'object' ? c.v : c) + (i === 0 ? '</th>' : '</td>')).join('') + '</tr>').join('') + '</tbody></table>';
  el.innerHTML = '<h1>' + esc(sh.title) + '</h1>' + sh.rows.slice(1, 4).map((r) => '<div class="sk5-pm">' + esc(r[0]) + '</div>').join('') + tbl;
  document.body.appendChild(el); document.documentElement.classList.add('sk5-printing');
  const done = () => { document.documentElement.classList.remove('sk5-printing'); el.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  try { window.print(); } catch (e) { done(); toast('Printing is not available in this window.', 'err'); return; }
  if (window.__PREVIEW) setTimeout(done, 1500);
}
