'use strict';
/* ---------- Raw Material › Material Stock (Phase 5) ----------
   Four internal tabs: Stock Report, Stock by Location, Stock Movement, Low Stock Alerts. REPORTING ONLY: nothing on this screen can create,
   edit or delete stock. Every figure is an as-of balance rebuilt by the server from the single stock ledger (RMStockReport.gs). */
Object.assign(typeof RM_ACT !== 'undefined' ? RM_ACT : {}, { STOCK_REPORT_EXPORT: 'Stock report exported', STOCK_REPORT_PRINT: 'Stock report printed' });
const RSN = { tab: 'report', mode: 'monthly', date: '', month: '', from: '', to: '', loc: 'all', cat: '', matText: '', type: '', search: '', lowStatus: '', meta: null, rep: null, tabData: null, err: '', busy: false };
const rsnN = (v) => (v === 0 || v === '' || v == null ? '' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 }));
const rsnNum = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const rsnDash = '<span class="sk5-z">–</span>';
const rsnSigned = (v) => (v ? (v > 0 ? '+' : '−') + rsnNum(Math.abs(v)) : rsnDash);
const rsnMatLabel = (m) => m.material_code + ' – ' + m.material_name + (m.specification ? ' (' + m.specification + ')' : '');
const rsnDateLong = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—'; };
const rsnAddDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

function rsnParams() {
  const m = RSN.meta, mat = RSN.matText ? m.materials.find((x) => rsnMatLabel(x) === RSN.matText) : null;
  const p = { mode: RSN.mode, location: RSN.loc, category: RSN.cat };
  if (RSN.mode === 'daily') p.date = RSN.date; else if (RSN.mode === 'monthly') p.month = RSN.month; else { p.from = RSN.from; p.to = RSN.to; }
  if (mat) p.rm_id = mat.rm_id; else if (RSN.matText) p.q = RSN.matText;
  return p;
}

async function pageMaterialStock(root, startTab) {
  if (!can('rm.st.report')) { root.innerHTML = pageHead('Material Stock', '') + '<div class="banner warn">Your account cannot open Material Stock.</div>'; return; }
  if (startTab) RSN.tab = startTab;
  root.innerHTML = pageHead('Material Stock', 'View opening, inward, issue, return, consumption and closing stock for any day, month or custom date range.',
    can('rm.stock.register') ? '<a class="btn" href="#rm/stock/batches">Batch-wise Register</a>' : '') +
    (window.__PREVIEW ? '<div class="banner warn rmm-pv"><b>Preview mode — demo data.</b> Figures come from sample transactions kept in this browser. Nothing here is read from or saved to Google Sheets.</div>' : '') + '<div id="sk5-body" class="loading">Loading…</div>';
  const body = $('#sk5-body', root);
  try { RSN.meta = await api('rm.st.meta'); } catch (e) { body.className = ''; body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  body.className = '';
  const M = RSN.meta; RSN.date = RSN.date || M.today; RSN.month = RSN.month || M.today.slice(0, 7); RSN.from = RSN.from || M.today.slice(0, 8) + '01'; RSN.to = RSN.to || M.today;
  const tabs = [['report', 'Stock Report', 'layers', true], ['location', 'Stock by Location', 'layers', M.can.location], ['movement', 'Stock Movement', 'arrow', M.can.movement], ['low', 'Low Stock Alerts', 'alert', M.can.low]].filter((t) => t[3]);
  if (!tabs.some((t) => t[0] === RSN.tab)) RSN.tab = 'report';
  body.innerHTML = '<div class="rin sk5"><div class="rmm-tabs" role="tablist">' + tabs.map((t) => '<button role="tab" data-tab="' + t[0] + '" aria-selected="' + (RSN.tab === t[0]) + '">' + icon(t[2]) + esc(t[1]) + '</button>').join('') + '</div>' +
    '<div id="sk5-kpi"></div><div id="sk5-filters"></div><div id="sk5-res"></div></div>';
  $$('[data-tab]', body).forEach((b) => { b.onclick = () => { RSN.tab = b.dataset.tab; $$('[data-tab]', body).forEach((x) => x.setAttribute('aria-selected', String(x === b))); rsnFilters(root); generate(root); }; });
  rsnFilters(root); generate(root);
}

/* ---- filter bar ---- */
function rsnFilters(root) {
  const M = RSN.meta, box = $('#sk5-filters', root), today = M.today;
  const per = '<div class="f sk5-per"><label>Report Period</label><div class="sk5-seg" role="group">' + [['daily', 'Daily', 'cal'], ['monthly', 'Monthly', 'cal'], ['custom', 'Custom Range', 'cal']].map((x) => '<button type="button" data-mode="' + x[0] + '" aria-pressed="' + (RSN.mode === x[0]) + '">' + icon('calendar') + x[1] + '</button>').join('') + '</div></div>';
  const when = RSN.mode === 'daily' ? '<div class="f sk5-when"><label for="sk5-d">Select Date</label><div class="sk5-nav"><button type="button" class="btn sm" id="sk5-prev" aria-label="Previous day">‹</button><input id="sk5-d" type="date" max="' + esc(today) + '" value="' + esc(RSN.date) + '"><button type="button" class="btn sm" id="sk5-next" aria-label="Next day"' + (RSN.date >= today ? ' disabled' : '') + '>›</button></div></div>'
    : RSN.mode === 'monthly' ? '<div class="f sk5-when"><label for="sk5-m">Month &amp; Year</label><input id="sk5-m" type="month" max="' + esc(today.slice(0, 7)) + '" value="' + esc(RSN.month) + '"></div>'
    : '<div class="f sk5-when"><label for="sk5-f">From Date</label><input id="sk5-f" type="date" max="' + esc(today) + '" value="' + esc(RSN.from) + '"></div><div class="f sk5-when"><label for="sk5-t">To Date</label><input id="sk5-t" type="date" max="' + esc(today) + '" value="' + esc(RSN.to) + '"></div>';
  const loc = '<div class="f"><label for="sk5-l">Location</label>' + rmSel('id="sk5-l"', M.locations.map((l) => [l.value, l.label]), RSN.loc, false) + '</div>';
  const cat = '<div class="f"><label for="sk5-c">Category</label>' + rmSel('id="sk5-c"', M.categories.map((c) => [c, c]), RSN.cat, 'All Categories') + '</div>';
  const mat = '<div class="f"><label for="sk5-mt">Material</label><input id="sk5-mt" list="sk5-ml" placeholder="All Materials" autocomplete="off" value="' + esc(RSN.matText) + '"><datalist id="sk5-ml">' + M.materials.map((m) => '<option value="' + esc(rsnMatLabel(m)) + '"></option>').join('') + '</datalist></div>';
  const extra = RSN.tab === 'movement' ? '<div class="f"><label for="sk5-ty">Movement Type</label>' + rmSel('id="sk5-ty"', M.types.map((t) => [t.value, t.label]), RSN.type, 'All Types') + '</div><div class="f wide"><label for="sk5-s">Search</label><input id="sk5-s" type="search" placeholder="Transaction, reference, user…" value="' + esc(RSN.search) + '"></div>'
    : RSN.tab === 'low' ? '<div class="f"><label for="sk5-ls">Status</label>' + rmSel('id="sk5-ls"', [['Low Stock', 'Low Stock'], ['Out of Stock', 'Out of Stock'], ['Normal', 'Normal']], RSN.lowStatus, 'All Statuses') + '</div>' : '';
  box.innerHTML = '<div class="sk5-filters">' + per + when + (RSN.tab === 'low' ? '' : loc) + cat + mat + extra + '<div class="f sk5-go"><label>&nbsp;</label><button class="btn primary" id="sk5-gen">' + icon('undo') + 'Generate Report</button></div></div>';
  const rd = (id, key, tr) => { const el = $(id, box); if (el) el.onchange = el.oninput = (e) => { RSN[key] = tr ? tr(e.target.value) : e.target.value; }; };
  $$('[data-mode]', box).forEach((b) => { b.onclick = () => { RSN.mode = b.dataset.mode; rsnFilters(root); }; });
  rd('#sk5-d', 'date'); if ($('#sk5-d', box)) $('#sk5-d', box).addEventListener('change', (e) => { const nx = $('#sk5-next', box); if (nx) nx.disabled = !e.target.value || e.target.value >= today; });
  rd('#sk5-m', 'month'); rd('#sk5-f', 'from'); rd('#sk5-t', 'to'); rd('#sk5-l', 'loc'); rd('#sk5-c', 'cat'); rd('#sk5-mt', 'matText'); rd('#sk5-ty', 'type'); rd('#sk5-s', 'search'); rd('#sk5-ls', 'lowStatus');
  const step = (n) => { RSN.date = rsnAddDays(RSN.date, n); if (RSN.date > today) RSN.date = today; rsnFilters(root); generate(root); };
  if ($('#sk5-prev', box)) { $('#sk5-prev', box).onclick = () => step(-1); $('#sk5-next', box).onclick = () => step(1); }
  $('#sk5-gen', box).onclick = () => generate(root);
  box.onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); generate(root); } };
}

/* ---- KPI cards ---- */
function rsnKpiHtml(k) {
  const lines = (a) => (a && a.length ? a.slice(0, 2).map((x) => '<b>' + rsnNum(x.qty) + ' ' + esc(x.unit) + '</b>').join('') + (a.length > 2 ? '<small>+' + (a.length - 2) + ' more unit' + (a.length - 2 === 1 ? '' : 's') + ' (see table)</small>' : '') : '<b>0.00</b>');
  const trend = k.trend_pct === null || k.trend_pct === undefined ? '<small>' + k.skus + ' stock item' + (k.skus === 1 ? '' : 's') + ' · different units are never added</small>' : '<small class="' + (k.trend_pct >= 0 ? 'up' : 'down') + '">' + (k.trend_pct >= 0 ? '↑ +' : '↓ ') + k.trend_pct + '% vs start of period</small>';
  return '<div class="sk5-kpis"><div class="sk5-k"><span class="sk5-ic">' + icon('layers') + '</span><div><span>Total Company Stock</span>' + lines(k.company) + trend + '</div></div>' +
    '<div class="sk5-k"><span class="sk5-ic">' + icon('home') + '</span><div><span>Store Stock</span>' + lines(k.store) + '<small>Usable, in the store</small></div></div>' +
    '<div class="sk5-k"><span class="sk5-ic">' + icon('factory') + '</span><div><span>Department Stock</span>' + lines(k.dept) + '<small>Issued, not yet consumed or returned</small></div></div>' +
    '<button class="sk5-k warn" id="sk5-lowk" ' + (RSN.meta.can.low ? '' : 'disabled ') + 'type="button"><span class="sk5-ic">' + icon('alert') + '</span><div><span>Low Stock Materials</span><b>' + k.low_count + ' Item' + (k.low_count === 1 ? '' : 's') + '</b><small>Below the minimum in RM Master</small></div></button></div>';
}

/* ---- generate ---- */
async function generate(root) {
  const res = $('#sk5-res', root); if (!res) return;
  RSN.err = ''; res.innerHTML = '<div class="loading">Generating report…</div>';
  const p = rsnParams(), tab = RSN.tab;
  try {
    const calls = [api('rm.st.report', p)];
    if (tab === 'location') calls.push(api('rm.st.location', p)); else if (tab === 'movement') calls.push(api('rm.st.movement', Object.assign({ type: RSN.type, search: RSN.search }, p))); else if (tab === 'low') calls.push(api('rm.st.low', Object.assign({ status: RSN.lowStatus }, p)));
    const out = await Promise.all(calls); if (!$('#sk5-res', root)) return;
    RSN.rep = out[0]; RSN.tabData = out[1] || null;
  } catch (e) { if (!$('#sk5-res', root)) return; $('#sk5-kpi', root).innerHTML = ''; res.innerHTML = '<div class="banner crit" role="alert">' + esc(e.message) + '</div>'; return; }
  $('#sk5-kpi', root).innerHTML = rsnKpiHtml(RSN.rep.kpi);
  if ($('#sk5-lowk', root)) $('#sk5-lowk', root).onclick = () => { RSN.tab = 'low'; $$('[data-tab]', root).forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === 'low'))); rsnFilters(root); generate(root); };
  (tab === 'report' ? rsnReport : tab === 'location' ? rsnLocation : tab === 'movement' ? rsnMovement : rsnLow)(res, root);
}

function rsnPeriodLine(per) {
  const range = per.mode === 'daily' ? rsnDateLong(per.from) : rsnDateLong(per.from) + ' – ' + rsnDateLong(per.to);
  return 'Period: ' + range + (per.in_progress ? ' (in progress, reported up to ' + rsnDateLong(per.end) + ')' : '') + ' | Opening as on: ' + rsnDateLong(per.opening_as_on) + ' | Closing as on: ' + rsnDateLong(per.closing_as_on);
}
function rsnHead(title, per, extra, tools) {
  return '<div class="sk5-hd"><div><h2>' + esc(title) + '</h2><div class="sk5-per-line">' + esc(extra || rsnPeriodLine(per)) + '</div></div><div class="sk5-tools">' + tools + '</div></div>';
}
function rsnTools(opts) {
  return (RSN.meta.can.export ? '<button class="btn" id="sk5-xls">' + icon('inbox') + 'Export to Excel</button>' : '') + (RSN.meta.can.print ? '<button class="btn" id="sk5-prt">' + icon('list') + 'Print</button>' : '') + (opts && opts.summary ? '<button class="btn" id="sk5-sum">' + icon('bars') + 'View Summary</button>' : '');
}

/* ---- Stock Report ---- */
function rsnReportTable(rep, forPrint) {
  const sg = rep.signs, hasOther = rep.rows.some((r) => r.other) || rep.totals.some((t) => t.other);
  const sgn = (s) => (s === 'i' ? ' <small class="muted">(info)</small>' : s ? ' <small>(' + (s === '-' ? '−' : '+') + ')</small>' : '');
  const th = ['#', 'Material Code', 'Material &amp; Specification', 'Unit', 'Opening<br>Stock', 'Inward<br><small>(+)</small>', 'Issued' + sgn(sg.issued), 'Returned' + sgn(sg.returned), 'Consumed<br><small>(−)</small>', 'Adjustments<br><small>(±)</small>'].concat(hasOther ? ['QC / Other<br><small>(±)</small>'] : []).concat(['Closing<br>Stock']);
  const cell = (v, cls) => '<td class="num ' + (cls || '') + '">' + (v ? rsnNum(v) : rsnDash) + '</td>';
  const issCls = sg.issued === '-' ? 'neg' : sg.issued === '+' ? 'pos' : 'info', retCls = sg.returned === '-' ? 'neg' : sg.returned === '+' ? 'pos' : 'info';
  const body = rep.rows.map((r, i) => '<tr class="' + (r.negative ? 'sk5-bad' : '') + '"><td>' + (i + 1) + '</td><td class="mono nowrap">' + esc(r.material_code) + '</td><td>' + esc(r.material_name) + (r.specification ? ' – ' + esc(r.specification) : '') + '</td><td><span class="sk5-unit">' + esc(r.unit) + '</span></td>' +
    cell(r.opening) + cell(r.inward, 'pos') + cell(r.issued, issCls) + cell(r.returned, retCls) + cell(r.consumed, 'neg') + '<td class="num">' + rsnSigned(r.adjustments) + '</td>' + (hasOther ? '<td class="num">' + rsnSigned(r.other) + '</td>' : '') +
    '<td class="num sk5-close"><b>' + rsnNum(r.closing) + '</b>' + (r.quarantined && rep.scope.kind === 'all' ? '<small>incl. ' + rsnNum(r.quarantined) + ' quarantined</small>' : '') + '</td></tr>').join('');
  const tot = rep.totals.map((t) => '<tr class="sk5-total"><td colspan="4">Total' + (rep.totals.length > 1 ? ' (' + esc(t.unit) + ')' : '') + '</td><td class="num">' + rsnNum(t.opening) + '</td><td class="num pos">' + rsnNum(t.inward) + '</td><td class="num ' + issCls + '">' + rsnNum(t.issued) + '</td><td class="num ' + retCls + '">' + rsnNum(t.returned) + '</td><td class="num neg">' + rsnNum(t.consumed) + '</td><td class="num">' + (t.adjustments ? rsnSigned(t.adjustments) : rsnNum(0)) + '</td>' + (hasOther ? '<td class="num">' + rsnSigned(t.other) + '</td>' : '') + '<td class="num sk5-close"><b>' + rsnNum(t.closing) + '</b></td></tr>').join('');
  return '<div class="tbl-wrap"><table class="t sk5-t' + (forPrint ? ' sk5-pt' : '') + '"><thead><tr>' + th.map((h, i) => '<th class="' + (i >= 4 ? 'num' : '') + (i === th.length - 1 ? ' sk5-close' : '') + '">' + h + '</th>').join('') + '</tr></thead><tbody>' + body + tot + '</tbody></table></div>';
}
function rsnReport(res, root) {
  const rep = RSN.rep;
  res.innerHTML = '<div class="rin-card sk5-card">' + rsnHead(rep.title, rep.period, null, rsnTools({ summary: true })) +
    (rep.warnings.length ? '<div class="banner warn">' + esc(rep.warnings[0]) + '</div>' : '') +
    (rep.rows.length ? rsnReportTable(rep) : '<div class="empty"><b>No stock or movements for this selection.</b>Change the period, location or filters and generate again.</div>') +
    '<div class="sk5-note">' + esc(rep.formula) + (rep.scope.kind === 'all' ? '' : '.') + '<br>Different units are never added together: totals are shown per unit. Figures come from posted ledger transactions by their effective date.</div></div>';
  rsnBindTools(root, 'report');
}

/* ---- Stock by Location ---- */
function rsnLocation(res, root) {
  const d = RSN.tabData, rank = {}; d.rows.forEach((r) => Object.keys(r.floors).forEach((k) => { rank[k] = (rank[k] || 0) + Math.abs(r.floors[k]); }));
  const depts = d.departments.slice().sort((a, b) => (rank[b] || 0) - (rank[a] || 0)), shown = depts.slice(0, 4), rest = depts.slice(4);
  const other = (r) => rest.reduce((s, k) => s + (r.floors[k] || 0), 0), cell = (v) => '<td class="num">' + (v ? rsnNum(v) : rsnDash) + '</td>';
  const th = ['Material Code', 'Material Name', 'Specification', 'Unit', 'Store'].concat(shown).concat(rest.length ? ['Other Locations'] : []).concat(['Quarantined', 'Total Company Stock']);
  const body = d.rows.map((r) => '<tr class="sk5-click" data-k="' + esc(r.key) + '" tabindex="0"><td class="mono nowrap">' + esc(r.material_code) + '</td><td>' + esc(r.material_name) + '</td><td>' + (r.specification ? esc(r.specification) : '<span class="muted">—</span>') + '</td><td><span class="sk5-unit">' + esc(r.unit) + '</span></td>' +
    cell(r.store) + shown.map((k) => cell(r.floors[k])).join('') + (rest.length ? cell(other(r)) : '') + cell(r.quarantined) + '<td class="num sk5-close"><b>' + rsnNum(r.total) + '</b></td></tr>').join('');
  const foot = d.totals.map((t) => '<tr class="sk5-total"><td colspan="4">Total (' + esc(t.unit) + ')</td><td class="num">' + rsnNum(t.store) + '</td>' + shown.map((k) => cell(d.rows.filter((r) => r.unit === t.unit).reduce((a, r) => a + (r.floors[k] || 0), 0))).join('') + (rest.length ? cell(d.rows.filter((r) => r.unit === t.unit).reduce((a, r) => a + other(r), 0)) : '') + '<td class="num">' + rsnNum(t.quarantined) + '</td><td class="num sk5-close"><b>' + rsnNum(t.total) + '</b></td></tr>').join('');
  res.innerHTML = '<div class="rin-card sk5-card">' + rsnHead(d.title, d.period, 'Balances as on ' + rsnDateLong(d.as_on) + ' (end of the selected period). Click a material for its full location breakdown.', rsnTools()) +
    (d.rows.length ? '<div class="tbl-wrap"><table class="t sk5-t"><thead><tr>' + th.map((h, i) => '<th class="' + (i >= 4 ? 'num' : '') + (i === th.length - 1 ? ' sk5-close' : '') + '">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + body + foot + '</tbody></table></div>' : '<div class="empty"><b>No stock held on this date.</b></div>') +
    '<div class="sk5-note">Quarantined stock is held by the company but is not available to issue. Total = Store + every department + Quarantined.</div></div>';
  $$('.sk5-click', res).forEach((tr) => { const open = () => rsnLocDrawer(d.rows.find((x) => x.key === tr.dataset.k), d); tr.onclick = open; tr.onkeydown = (e) => { if (e.key === 'Enter') open(); }; });
  rsnBindTools(root, 'location');
}
function rsnLocDrawer(r, d) {
  const dr = prrDrawerShell(r.material_name, (r.specification ? r.specification + ' · ' : '') + r.material_code + ' — stock by location as on ' + rsnDateLong(d.as_on), false);
  const rows = [['Store', r.store]].concat(Object.keys(r.floors).sort().map((k) => [k + ' (department)', r.floors[k]])).concat([['Quarantined', r.quarantined]]);
  $('#dr-b', dr.el).innerHTML = '<div class="tbl-wrap"><table class="t"><thead><tr><th>Location</th><th class="num">Quantity</th></tr></thead><tbody>' + rows.map((x) => '<tr><td>' + esc(x[0]) + '</td><td class="num">' + (x[1] ? rsnNum(x[1]) + ' ' + esc(r.unit) : rsnDash) + '</td></tr>').join('') +
    '<tr class="sk5-total"><td>Total company stock</td><td class="num"><b>' + rsnNum(r.total) + ' ' + esc(r.unit) + '</b></td></tr></tbody></table></div><div class="small muted">Usable (available to issue) = Store only. Department stock is material already issued and not yet consumed or returned.</div>';
}

/* ---- Stock Movement ---- */
function rsnMovement(res, root) {
  const d = RSN.tabData;
  const cols = [
    { key: 'effective_date', label: 'Date and Time', html: (r) => '<div class="nowrap">' + esc(fmtDate(r.effective_date)) + '</div><div class="small muted nowrap">posted ' + esc(fmtTs(r.posted_at)) + '</div>' },
    { key: 'ledger_id', label: 'Transaction ID', cls: 'mono nowrap' },
    { key: 'material_code', label: 'Material Code', cls: 'mono nowrap' },
    { key: 'material_name', label: 'Material Name' },
    { key: 'specification', label: 'Specification', html: (r) => (r.specification ? esc(r.specification) : '<span class="muted">—</span>') },
    { key: 'type', label: 'Movement Type', html: (r) => '<span class="pill ' + (r.type_key === 'REVERSAL' ? 'crit' : r.type_key === 'SUPPLIER_INWARD' ? 'ok' : r.type_key === 'QUARANTINE' ? 'warn' : '') + '">' + esc(r.type) + '</span>' + (r.original_type ? '<div class="small muted">of ' + esc(r.original_type) + '</div>' : '') },
    { key: 'from', label: 'From Location' }, { key: 'to', label: 'To Location' },
    { key: 'qty', label: 'Quantity', num: 1, html: (r) => '<b>' + rsnNum(r.qty) + '</b>' }, { key: 'unit', label: 'Unit', html: (r) => '<span class="sk5-unit">' + esc(r.unit) + '</span>' },
    { key: 'reference', label: 'Reference Number', html: (r) => (r.reference ? esc(r.reference) : '<span class="muted">—</span>') },
    { key: 'recorded_by', label: 'Recorded By', html: (r) => (r.recorded_by ? esc(r.recorded_by) : '<span class="muted">—</span>') }
  ];
  const draw = () => {
    const box = $('#sk5-mvt', res), t = tableHtml(cols, d.rows, { state: RSN.mvt || (RSN.mvt = {}), pageSize: 25, rowAttr: (r) => 'class="sk5-click" tabindex="0" data-id="' + esc(r.ledger_id) + '"' });
    box.innerHTML = d.rows.length ? t.html : '<div class="empty"><b>No movements match.</b>Change the period or filters.</div>'; bindTable(box, RSN.mvt, draw);
    $$('.sk5-click', box).forEach((tr) => { const open = () => rsnSource(tr.dataset.id); tr.onclick = open; tr.onkeydown = (e) => { if (e.key === 'Enter') open(); }; });
  };
  res.innerHTML = '<div class="rin-card sk5-card">' + rsnHead(d.title, d.period, d.total + ' movement' + (d.total === 1 ? '' : 's') + ' by effective date. Click a row to see the original record.', rsnTools()) +
    (d.truncated ? '<div class="banner warn">Showing the newest ' + d.rows.length + ' of ' + d.total + ' movements. Narrow the dates or filters to see the rest.</div>' : '') + '<div id="sk5-mvt"></div>' +
    '<div class="sk5-note">Posted stock movements cannot be edited or deleted. A correction appears here as a separate Reversal.</div></div>';
  draw(); rsnBindTools(root, 'movement');
}
async function rsnSource(id) {
  const dr = prrDrawerShell('Stock movement ' + id, 'Original source record', true);
  let s; try { s = await api('rm.st.source', { ledger_id: id }); } catch (e) { $('#dr-b', dr.el).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const l = s.ledger;
  $('#dr-b', dr.el).innerHTML = '<div class="lbl">Source: ' + esc(s.title) + '</div>' + (s.fields.length ? '<div class="kv">' + s.fields.map((f) => rmKv(f[0], esc(f[1]))).join('') + '</div>' : '<div class="muted small">The source header is no longer available; the ledger entry below is complete.</div>') +
    (s.lines.length ? '<div><div class="lbl">Materials on the document</div><div class="tbl-wrap"><table class="t"><thead><tr><th>Material</th><th>Specification</th><th class="num">Quantity</th><th>Unit</th></tr></thead><tbody>' + s.lines.map((x) => '<tr><td>' + esc(x.material) + '</td><td>' + esc(x.specification || '—') + '</td><td class="num">' + rsnNum(x.qty) + '</td><td>' + esc(x.unit) + '</td></tr>').join('') + '</tbody></table></div></div>' : '') +
    '<div><div class="lbl">Ledger entry</div><div class="kv">' + rmKv('Transaction ID', '<span class="mono">' + esc(l.ledger_id) + '</span>') + rmKv('Effective date', esc(fmtDate(l.effective_date))) + rmKv('Posted at', esc(fmtTs(l.posted_at))) + rmKv('Recorded by', esc(l.recorded_by)) + rmKv('Movement', esc(l.movement_type)) +
    rmKv('Material', esc(l.material) + (l.specification ? ' · ' + esc(l.specification) : '')) + rmKv('From → To', esc(l.from) + ' → ' + esc(l.to)) + rmKv('Quantity', rsnNum(l.qty) + ' ' + esc(l.unit)) + rmKv('Stock status', esc(l.stock_status)) + rmKv('Reversal of', l.reversal_ref ? '<span class="mono">' + esc(l.reversal_ref) + '</span>' : '') + '</div></div>';
  if (s.route) { const f = $('#dr-f', dr.el); f.hidden = false; f.innerHTML = '<span class="grow"></span><a class="btn" href="' + esc(s.route) + '" id="sk5-open">Open in its register</a>'; $('#sk5-open', dr.el).onclick = () => dr.close(); }
}

/* ---- Low Stock Alerts ---- */
function rsnLow(res, root) {
  const d = RSN.tabData, pill = { 'Low Stock': 'warn', 'Out of Stock': 'crit', Normal: 'ok' };
  const cols = [{ key: 'material_code', label: 'Material Code', cls: 'mono nowrap' }, { key: 'material_name', label: 'Material Name' }, { key: 'specification', label: 'Specification', html: (r) => (r.specification ? esc(r.specification) : '<span class="muted">—</span>') },
    { key: 'unit', label: 'Unit', html: (r) => '<span class="sk5-unit">' + esc(r.unit || '—') + '</span>' }, { key: 'available', label: 'Available Store Stock', num: 1, html: (r) => '<b>' + rsnNum(r.available) + '</b>' + (r.quarantined ? '<div class="small muted">+' + rsnNum(r.quarantined) + ' quarantined (not available)</div>' : '') },
    { key: 'min_stock', label: 'Minimum Stock Level', num: 1, html: (r) => (r.min_stock ? rsnNum(r.min_stock) : '<span class="muted">Not set</span>') }, { key: 'shortfall', label: 'Shortfall', num: 1, html: (r) => (r.shortfall ? '<b class="neg">' + rsnNum(r.shortfall) + '</b>' : rsnDash) },
    { key: 'status', label: 'Status', html: (r) => '<span class="pill ' + pill[r.status] + '">' + esc(r.status) + '</span>' + (r.note ? '<div class="small muted">' + esc(r.note) + '</div>' : '') }];
  const t = tableHtml(cols, d.rows, { state: RSN.lowT || (RSN.lowT = {}), pageSize: 25 });
  res.innerHTML = '<div class="rin-card sk5-card">' + rsnHead(d.title, d.period, d.counts.low + ' low · ' + d.counts.out + ' out of stock · ' + d.counts.normal + ' normal. Compared only in the unit set in RM Master; quarantined stock is never counted as available.', rsnTools()) +
    '<div id="sk5-lowt">' + (d.rows.length ? t.html : '<div class="empty"><b>Nothing to show.</b>No active material matches these filters.</div>') + '</div></div>';
  bindTable($('#sk5-lowt', res), RSN.lowT, () => rsnLow(res, root)); rsnBindTools(root, 'low');
}

/* ---- export / print / summary ---- */
function rsnSheet() {
  const tab = RSN.tab, rep = RSN.rep, per = rep.period, gen = new Date().toLocaleString('en-GB'), N = (v) => (v === '' || v == null ? '' : Number(v));
  const head = (a) => a.map((v) => ({ v, s: 1 })), top = (title, sub) => [[{ v: title, s: 4 }], [sub], ['Location: ' + rep.scope.label + (RSN.cat ? ' | Category: ' + RSN.cat : '') + (RSN.matText ? ' | Material: ' + RSN.matText : '')], ['Generated: ' + gen], []];
  if (tab === 'location') { const d = RSN.tabData, ds = d.departments;
    return { name: 'Stock by Location', title: d.title, rows: top(d.title, 'As on ' + d.as_on).concat([head(['Material Code', 'Material Name', 'Specification', 'Unit', 'Store'].concat(ds).concat(['Quarantined', 'Total Company Stock']))]).concat(d.rows.map((r) => [r.material_code, r.material_name, r.specification, r.unit, N(r.store)].concat(ds.map((k) => N(r.floors[k] || 0))).concat([N(r.quarantined), N(r.total)]))) }; }
  if (tab === 'movement') { const d = RSN.tabData;
    return { name: 'Stock Movement', title: d.title, rows: top(d.title, rsnPeriodLine(per)).concat([head(['Effective Date', 'Posted At', 'Transaction ID', 'Material Code', 'Material Name', 'Specification', 'Movement Type', 'From Location', 'To Location', 'Quantity', 'Unit', 'Reference Number', 'Recorded By'])]).concat(d.rows.map((r) => [r.effective_date, r.posted_at, r.ledger_id, r.material_code, r.material_name, r.specification, r.type, r.from, r.to, N(r.qty), r.unit, r.reference, r.recorded_by])) }; }
  if (tab === 'low') { const d = RSN.tabData;
    return { name: 'Low Stock Alerts', title: d.title, rows: top(d.title, 'As on ' + d.as_on).concat([head(['Material Code', 'Material Name', 'Specification', 'Unit', 'Available Store Stock', 'Minimum Stock Level', 'Shortfall', 'Status'])]).concat(d.rows.map((r) => [r.material_code, r.material_name, r.specification, r.unit, N(r.available), r.min_stock == null ? '' : N(r.min_stock), N(r.shortfall), r.status])) }; }
  return { name: 'Stock Report', title: rep.title, rows: top(rep.title, rsnPeriodLine(per)).concat([head(['Material Code', 'Material', 'Specification', 'Unit', 'Opening Stock', 'Inward', 'Issued', 'Returned', 'Consumed', 'Adjustments', 'QC / Other', 'Closing Stock', 'Quarantined (incl. in closing)'])])
    .concat(rep.rows.map((r) => [r.material_code, r.material_name, r.specification, r.unit, N(r.opening), N(r.inward), N(r.issued), N(r.returned), N(r.consumed), N(r.adjustments), N(r.other), N(r.closing), N(r.quarantined)]))
    .concat(rep.totals.map((t) => [{ v: 'Total (' + t.unit + ')', s: 4 }, '', '', t.unit, N(t.opening), N(t.inward), N(t.issued), N(t.returned), N(t.consumed), N(t.adjustments), N(t.other), N(t.closing), N(t.quarantined)])) };
}
function rsnBindTools(root, tab) {
  const per = RSN.rep.period, audit = (action) => api(action, Object.assign({ tab, summary: (RSN.tabData && RSN.tabData.title) || RSN.rep.title }, rsnParams())).catch(() => {});
  if ($('#sk5-xls', root)) $('#sk5-xls', root).onclick = async () => { const sh = rsnSheet(); await audit('rm.st.export'); fgsXlsx('material-stock-' + tab + '-' + per.from + (per.mode === 'daily' ? '' : '_to_' + per.end), [{ name: sh.name, rows: sh.rows, widths: [16, 30, 26, 8, 14, 14, 14, 14, 14, 14, 14, 16, 16] }]); };
  if ($('#sk5-prt', root)) $('#sk5-prt', root).onclick = async () => { await audit('rm.st.print'); rsnPrint(tab); };
  if ($('#sk5-sum', root)) $('#sk5-sum', root).onclick = () => rsnSummary();
}
function rsnPrint(tab) {
  const rep = RSN.rep, sh = rsnSheet(), old = $('#sk5-print'); if (old) old.remove();
  const el = document.createElement('div'); el.id = 'sk5-print';
  const tbl = tab === 'report' ? rsnReportTable(rep, true) : '<table class="t sk5-pt"><tbody>' + sh.rows.slice(5).map((r, i) => '<tr>' + r.map((c) => (i === 0 ? '<th>' : '<td>') + esc(typeof c === 'object' ? c.v : c) + (i === 0 ? '</th>' : '</td>')).join('') + '</tr>').join('') + '</tbody></table>';
  el.innerHTML = '<h1>' + esc(sh.title) + '</h1><div class="sk5-pm">' + esc(rsnPeriodLine(rep.period)) + '</div><div class="sk5-pm">Location: ' + esc(rep.scope.label) + (RSN.cat ? ' · Category: ' + esc(RSN.cat) : '') + ' · Generated: ' + esc(new Date().toLocaleString('en-GB')) + (rep.generated_by ? ' · by ' + esc(rep.generated_by) : '') + '</div>' + tbl;
  document.body.appendChild(el); document.documentElement.classList.add('sk5-printing');
  const done = () => { document.documentElement.classList.remove('sk5-printing'); el.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  try { window.print(); } catch (e) { done(); toast('Printing is not available in this window.', 'err'); return; }
  if (window.__PREVIEW) setTimeout(done, 1500);
}
async function rsnSummary() {
  const dr = prrDrawerShell('Stock Summary', 'Concise summary of the selected period', true);
  let s; try { s = await api('rm.st.summary', rsnParams()); } catch (e) { $('#dr-b', dr.el).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const u = (a) => (a.length ? a.map((x) => '<div><b>' + rsnNum(x.qty) + '</b> ' + esc(x.unit) + '</div>').join('') : '<span class="muted">—</span>'), sg = s.signs;
  $('#dr-b', dr.el).innerHTML = '<div class="small muted">' + esc(rsnPeriodLine(s.period)) + ' · ' + esc(s.scope.label) + '</div>' +
    '<div class="kv">' + rmKv('Materials with stock or movement', String(s.materials)) + rmKv('Stock movements', String(s.movements)) + rmKv('Opening stock', u(s.opening)) + rmKv('Inward (supplier)', u(s.inward)) +
    rmKv('Issued' + (sg.issued === 'i' ? ' (internal)' : ''), u(s.issued)) + rmKv('Returned' + (sg.returned === 'i' ? ' (internal)' : ''), u(s.returned)) + rmKv('Verified consumption', u(s.consumed)) + rmKv('Adjustments', u(s.adjustments)) + rmKv('Closing stock', u(s.closing)) + rmKv('Quarantined', u(s.quarantined)) + '</div>' +
    '<div><div class="lbl">Movements by type</div>' + (s.by_type.length ? '<ul class="sk5-ul">' + s.by_type.map((t) => '<li><b>' + t.count + '</b> ' + esc(t.type) + '</li>').join('') + '</ul>' : '<div class="muted small">No movements in this period.</div>') + '</div>' +
    '<div><div class="lbl">Low stock items (' + s.low_total + ')</div>' + (s.low.length ? '<ul class="sk5-ul">' + s.low.map((i) => '<li><b>' + esc(i.material_name) + (i.specification ? ' – ' + esc(i.specification) : '') + '</b>: ' + rsnNum(i.available) + ' ' + esc(i.unit) + ' ' + (i.min_stock ? 'of minimum ' + rsnNum(i.min_stock) : '') + ' <span class="pill ' + (i.status === 'Out of Stock' ? 'crit' : 'warn') + '">' + esc(i.status) + '</span></li>').join('') + '</ul>' : '<div class="muted small">None.</div>') + '</div>' +
    '<div class="small muted">' + (s.reconciled ? 'Every row reconciles: opening + movements = closing.' : 'Some rows do not reconcile. Check the ledger.') + ' No financial valuation is shown.</div>';
}
