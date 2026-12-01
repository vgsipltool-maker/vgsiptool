'use strict';
/* ---------- Production & Reports › Cutting Production (route #prod/cutting; formerly Daily Cutting Report) ----------
   Actual cutting: one entry holds any number of Back / Side / Other sizes. The register shows one row per size; every count and total on this page
   treats an entry as ONE entry. A Draft is saved but never counts and never becomes finished stock; Submitted entries count (as every saved entry always did).
   The Sales Order and Resin Production are only validated references: nothing here writes to Sales, Resin or stock.
   Reuses the Resin screen's drawer shell, date helpers and CSV helper (86-prod-resin.js / 84-rm-consumption.js). */
const CUT = { tab: 'monthly', date: '', start: '', end: '', purpose: '', q: '', f: {}, cols: null, hl: '', tbl: { sort: 'date', dir: 'desc' }, data: null, meta: null, open: '' };
Object.assign(RM_ACT, { CUT_CREATE: 'Cutting entry created', CUT_UPDATE: 'Cutting entry edited' });

/* The nav item and route. The dashboard file later rewrites the group's item list; the label is "Cutting Production" in both places. */
(function () {
  const mods = (window.NAV_MODULES = window.NAV_MODULES || []);
  let g = mods.filter((m) => m.key === 'prod')[0];
  if (!g) { g = { key: 'prod', label: 'Production & Reports', icon: 'prod', requires: 'prod.cut.report', home: '#prod/cutting', items: [] }; mods.push(g); }
  const i = g.items.findIndex((x) => x[1] === 'Daily Cutting Report' || x[1] === 'Cutting Production');
  if (i >= 0) g.items[i] = ['#prod/cutting', 'Cutting Production']; else g.items.push(['#prod/cutting', 'Cutting Production']);
})();
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  if (h !== 'prod/cutting') return null;
  return { nav: 'prod/cutting', crumb: 'Production & Reports › Cutting Production', run: () => (can('prod.cut.report') ? pageProdCutting(pg) : (pg.innerHTML = pageHead('Cutting Production', '') + '<div class="banner warn">Your role cannot open Production reports.</div>')) };
});

/* ---- the arithmetic (the server repeats it; this only drives the live display) ---- */
const cutNum = (v) => { v = String(v == null ? '' : v).replace(/,/g, '').trim(); return v === '' ? NaN : Number(v); };
const cutPos = (v) => { const n = cutNum(v); return isFinite(n) && n > 0 ? n : NaN; };
const cutPcs = (v) => { const n = cutNum(v); return isFinite(n) && n > 0 && Math.floor(n) === n ? n : NaN; };
/** CBM of one size, unrounded: L × W × H × Pcs ÷ 1,000,000,000 (mm). NaN until all four are valid. */
const cutCbm = (r) => { const l = cutPos(r.length_mm), w = cutPos(r.width_mm), h = cutPos(r.height_mm), p = cutPcs(r.pieces); return isNaN(l + w + h + p) ? NaN : (l * w * h * p) / 1e9; };
const cutQ = (n) => (n == null || n === '' || isNaN(n) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 }));   // dimensions, whole numbers
const cutInt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const cutDash = (v) => (v ? esc(v) : '<span class="muted">—</span>');
const CUT_PILL = { Draft: '', Submitted: 'ok' };
const cutPill = (s) => '<span class="pill ' + (CUT_PILL[s] || '') + '">' + esc(s) + '</span>';
const cutDims = (r) => cutQ(r.length_mm) + ' × ' + cutQ(r.width_mm) + ' × ' + cutQ(r.height_mm);

/* ---- register columns: one per cutting size. The Columns control shows or hides them; the export always has every one. ---- */
const CUT_DEFAULT = ['entry_id', 'date', 'shift', 'line', 'order_id', 'customer_name', 'model_name', 'component', 'length_mm', 'width_mm', 'height_mm', 'distributor_mm', 'flute', 'pieces', 'cbm', 'status', 'act'];
const CUT_COLS = [
  { key: 'entry_id', label: 'Cutting Entry ID', csv: (r) => r.entry_id, html: (r) => '<a href="#" class="lnk mono" data-a="view" data-id="' + esc(r.entry_id) + '">' + esc(r.entry_id) + '</a>' },
  { key: 'month', label: 'Month', csv: (r) => r.month, html: (r) => esc(prrMonth(r.month)) },
  { key: 'date', label: 'Production Date', csv: (r) => r.date, date: 1, html: (r) => fmtDate(r.date) },
  { key: 'shift', label: 'Shift', csv: (r) => r.shift, html: (r) => cutDash(r.shift) },
  { key: 'line', label: 'Production Line', csv: (r) => r.line, html: (r) => cutDash(r.line) },
  { key: 'order_id', label: 'Sales Order ID / Reference', csv: (r) => r.order_id || '', html: (r) => (r.order_id ? '<span class="mono">' + esc(r.order_id) + '</span>' : '<span class="muted" title="Not linked to a Sales Order">—</span>') },
  { key: 'customer_name', label: 'Customer / Party', csv: (r) => r.customer_name, html: (r) => cutDash(r.customer_name) },
  { key: 'model_name', label: 'Cooler Model', csv: (r) => r.model_name, html: (r) => cutDash(r.model_name) },
  { key: 'component', label: 'Pad Type', csv: (r) => r.component, html: (r) => esc(r.component) },
  { key: 'length_mm', label: 'Length (mm)', num: 1, csv: (r) => r.length_mm, html: (r) => cutQ(r.length_mm) },
  { key: 'width_mm', label: 'Width (mm)', num: 1, csv: (r) => r.width_mm, html: (r) => cutQ(r.width_mm) },
  { key: 'height_mm', label: 'Thickness (mm)', num: 1, csv: (r) => r.height_mm, html: (r) => cutQ(r.height_mm) },
  { key: 'distributor_mm', label: 'Distributor (mm)', num: 1, csv: (r) => r.distributor_mm, html: (r) => cutQ(r.distributor_mm) },
  { key: 'flute', label: 'Flute', csv: (r) => r.flute, html: (r) => cutDash(r.flute) },
  { key: 'pieces', label: 'Pieces', num: 1, int: 1, csv: (r) => r.pieces, html: (r) => cutInt(r.pieces) },
  { key: 'cbm', label: 'Cutting CBM', num: 1, csv: (r) => r.cbm, html: (r) => prr2(r.cbm) },
  { key: 'purpose', label: 'Production Purpose', csv: (r) => r.purpose, html: (r) => esc(r.purpose) },
  { key: 'resin_ref', label: 'Resin Production Reference', csv: (r) => r.resin_ref, html: (r) => (r.resin_ref ? '<span class="mono">' + esc(r.resin_ref) + '</span>' : '<span class="muted">—</span>') },
  { key: 'row_no', label: 'Size Row No.', num: 1, int: 1, csv: (r) => r.row_no, html: (r) => cutInt(r.row_no) },
  { key: 'remarks', label: 'Remarks', csv: (r) => r.remarks, html: (r) => cutDash(r.remarks) },
  { key: 'status', label: 'Entry Status', csv: (r) => r.status, html: (r) => cutPill(r.status) },
  { key: 'act', label: 'Actions', nosort: 1, html: (r) => '<div class="prr-acts"><button class="btn sm" data-a="view" data-id="' + esc(r.entry_id) + '">View</button>' + (can('prod.cut.save') ? '<button class="btn sm" data-a="edit" data-id="' + esc(r.entry_id) + '">Edit</button>' : '') + (r.status === 'Draft' && can('prod.cut.save') ? '<button class="btn sm" data-a="submit" data-id="' + esc(r.entry_id) + '">Submit</button>' : '') + '</div>' }];
CUT_COLS.forEach((c) => { if (c.csv) c.sortVal = (r) => { const v = c.csv(r); return v == null || v === '' ? (c.num ? -1 : '') : v; }; });
const cutCols = () => {
  const on = CUT.cols || CUT_DEFAULT, by = {}; CUT_COLS.forEach((c) => { by[c.key] = c; });
  const lead = CUT_DEFAULT.filter((k) => on.indexOf(k) >= 0 && k !== 'act'), rest = CUT_COLS.filter((c) => c.key !== 'act' && on.indexOf(c.key) >= 0 && CUT_DEFAULT.indexOf(c.key) < 0).map((c) => c.key);
  return lead.concat(rest).concat(['act']).map((k) => by[k]);
};
const cutMeta = async (force) => { if (!CUT.meta || force) CUT.meta = await api('prod.cut.meta'); return CUT.meta; };
const cutStatus = (h) => h.status || 'Submitted';

/** Excel cell for a column value: numbers stay numbers, dates are real Excel dates. */
function cutCell(c, r) {
  const v = c.csv(r); if (v == null || v === '') return '';
  if (c.date) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? { v: Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000), s: 6 } : v; }
  if (c.num && typeof v === 'number') return { v, s: c.int ? 3 : c.key === 'cbm' ? 5 : 0 };
  return v;
}
/** The register exactly as filtered (every size row, all pages, every column): to Excel or CSV. Drafts are exported with their status; totals leave them out. */
function cutExport(rows, name, kind) {
  const cols = CUT_COLS.filter((c) => c.csv), d = CUT.data, K = d ? d.kpi : null, F = d ? d.filters : {};
  const ft = Object.keys(F).filter((k) => F[k] && k !== 'dims_text').map((k) => k + ': ' + F[k]).join('; ') || 'None';
  const info = d && !name.startsWith('cutting-entry') ? [['Cutting Production'], ['Period', d.period.mode + ': ' + d.period.start + ' to ' + d.period.end], ['Filters', ft], ['Counted in totals', 'Submitted entries only. Drafts (' + K.drafts + ') are listed but not counted.'], [],
    ['Production entries', K.entries], ['Size rows', K.size_rows], ['Total cut pieces', K.pieces], ['Total cutting CBM', K.cbm], ['Sizes processed (distinct specifications)', K.sizes]] : [['Cutting Production entry ' + name]];
  if (kind === 'xlsx') {
    const H = (a) => a.map((v) => ({ v, s: 1 })), sum = info.map((r) => (r.length === 1 ? [{ v: r[0], s: 4 }] : [r[0], typeof r[1] === 'number' ? { v: r[1], s: /CBM/.test(r[0]) ? 5 : 3 } : r[1]]));
    return fgsXlsx(name + '-' + CUT_TODAY(), [{ name: 'Summary', rows: sum, widths: [40, 60] }, { name: 'Cutting Register', rows: [H(cols.map((c) => c.label))].concat(rows.map((r) => cols.map((c) => cutCell(c, r)))), widths: cols.map((c) => Math.max(11, c.label.length + 2)) }]);
  }
  prrCsv(name, [cols.map((c) => c.label)].concat(rows.map((r) => cols.map((c) => c.csv(r)))));
}
const CUT_TODAY = () => (CUT.meta && CUT.meta.today) || new Date().toISOString().slice(0, 10);

/* ====================================================== the Cutting Production page ====================================================== */
async function pageProdCutting(root) {
  let meta; try { meta = await cutMeta(true); } catch (e) { root.innerHTML = pageHead('Cutting Production', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const today = meta.today || rcnToday(); if (!CUT.date) CUT.date = today; if (!CUT.start) { CUT.end = today; CUT.start = rcnAdd(today, -6); }
  root.innerHTML = pageHead('Cutting Production', 'Pad cutting, size-wise output, CBM and production reports.',
    (can('prod.cut.save') ? '<button class="btn primary" id="cu-new">' + icon('plus') + 'New Cutting Entry</button>' : '') +
    '<div class="prr-menu"><button class="btn" id="cu-exp" aria-haspopup="true" aria-expanded="false">Export ▾</button><div class="prr-menu-l" id="cu-exp-m" hidden><button data-x="xlsx">Excel (.xlsx)</button><button data-x="csv">CSV</button><button disabled title="PDF reports are not available yet">PDF report (not available yet)</button></div></div>') + '<div id="cu-body" class="loading">Loading…</div>';
  const body = $('#cu-body', root); let seq = 0;
  if ($('#cu-new', root)) $('#cu-new', root).onclick = () => cutForm(null, (id) => { CUT.hl = id || ''; load(true); });   // the only way the entry form opens from this page
  const menu = $('#cu-exp-m', root), tog = $('#cu-exp', root);
  tog.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; tog.setAttribute('aria-expanded', String(!menu.hidden)); };
  $$('[data-x]', menu).forEach((b) => b.onclick = () => { menu.hidden = true; tog.setAttribute('aria-expanded', 'false'); if (!CUT.data) return; if (!CUT.data.rows.length) { toast('There are no rows in this view to export.', 'err'); return; } cutExport(visible(), 'cutting-production', b.dataset.x); });
  const away = () => { if (!root.contains(menu)) { document.removeEventListener('click', away); return; } menu.hidden = true; tog.setAttribute('aria-expanded', 'false'); }; document.addEventListener('click', away);

  const params = () => {
    if (CUT.tab === 'today') return { mode: 'daily', date: today };
    if (CUT.tab === 'yesterday') return { mode: 'daily', date: rcnAdd(today, -1) };
    if (CUT.tab === 'custom') return { mode: 'custom', start: CUT.start, end: CUT.end };
    return { mode: CUT.tab, date: CUT.date };
  };
  const filters = () => Object.assign({}, CUT.f, { purpose: CUT.purpose });
  async function load(rebuild) {
    const mine = ++seq;
    if (CUT.tab === 'custom' && (!CUT.start || !CUT.end || CUT.end < CUT.start)) { if (!$('#cu-kpis', root)) draw(null); $('#cu-state', root).innerHTML = '<div class="banner warn">Choose a start date and an end date (the end cannot be before the start).</div>'; return; }
    let d; try { d = await api('prod.cut.report', Object.assign(params(), { filters: filters() })); }
    catch (e) { if (mine === seq && root.contains(body)) body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    if (mine !== seq || !root.contains(body)) return;   // a newer request, or the user has left this page
    CUT.data = d; draw(d, rebuild);
    if (CUT.open) { const id = CUT.open; CUT.open = ''; cutView(id, () => load(true)); }   // only set by View links from other screens
  }
  function draw(d, rebuild) {
    body.className = '';
    if (!$('#cu-kpis', root) || rebuild) {
      const tab = (k, l) => '<button data-t="' + k + '" class="' + (CUT.tab === k ? 'on' : '') + '">' + l + '</button>';
      body.innerHTML = '<div class="panel prr-date"><div class="pb cn-period"><div class="seg" id="cu-tabs">' + tab('today', 'Today') + tab('yesterday', 'Yesterday') + tab('weekly', 'This Week') + tab('monthly', 'This Month') + tab('custom', 'Custom Range') + '</div>' +
        '<div class="cn-nav"><button class="btn sm" id="cu-prev" aria-label="Previous period">‹ Previous</button><span id="cu-pick"></span><button class="btn sm" id="cu-next" aria-label="Next period">Next ›</button></div><div class="cn-range" id="cu-range"></div></div><div id="cu-state"></div></div>' +
        '<div class="panel prr-fp"><div class="ph"><h3>Production Filters</h3><button class="btn sm" id="cf-clear">Clear Filters</button></div><div class="pb"><div class="prr-fgrid" id="cu-filters"></div></div></div><div id="cu-kpis"></div>';
      bindPeriod();
    }
    if (!d) return;
    drawPicker(); $('#cu-range', root).innerHTML = '<b>' + esc(rcnRangeLabel(d.period.start, d.period.end)) + '</b> <span class="muted small">' + d.period.days + ' day' + (d.period.days > 1 ? 's' : '') + '</span>';
    const st = [];
    if (d.period.incomplete) st.push('<div class="banner"><span><b>This period is not finished.</b> Totals will grow as more entries are recorded.</span></div>');
    if (d.kpi.drafts) st.push('<div class="banner"><span><b>' + d.kpi.drafts + ' draft entr' + (d.kpi.drafts === 1 ? 'y is' : 'ies are') + ' not counted.</b> A draft is not confirmed production and is not finished stock until it is submitted.</span></div>');
    $('#cu-state', root).innerHTML = st.join('');
    drawFilters(d); drawKpis(d);
  }
  function bindPeriod() {
    $$('#cu-tabs button', root).forEach((b) => b.onclick = () => { CUT.tab = b.dataset.t; $$('#cu-tabs button', root).forEach((x) => x.classList.toggle('on', x === b)); CUT.tbl.page = 1; drawPicker(); load(); });
    $('#cu-prev', root).onclick = () => shift(-1); $('#cu-next', root).onclick = () => shift(1);
  }
  function shift(dir) {
    if (CUT.tab === 'today' || CUT.tab === 'yesterday') { CUT.date = rcnAdd(CUT.tab === 'today' ? today : rcnAdd(today, -1), dir); CUT.tab = 'custom'; CUT.start = CUT.end = CUT.date; $$('#cu-tabs button', root).forEach((x) => x.classList.toggle('on', x.dataset.t === 'custom')); }
    else if (CUT.tab === 'weekly') CUT.date = rcnAdd(CUT.date, 7 * dir);
    else if (CUT.tab === 'monthly') CUT.date = rcnAddMonths(CUT.date.slice(0, 8) + '01', dir);
    else { const n = (rcnMs(CUT.end) - rcnMs(CUT.start)) / 86400000 + 1; CUT.start = rcnAdd(CUT.start, dir * n); CUT.end = rcnAdd(CUT.end, dir * n); }
    CUT.tbl.page = 1; drawPicker(); load();
  }
  function drawPicker() {
    const box = $('#cu-pick', root); if (!box) return;
    if (CUT.tab === 'custom') box.innerHTML = '<input type="date" id="cu-s" aria-label="Start date" value="' + esc(CUT.start) + '"> <span class="muted">to</span> <input type="date" id="cu-e" aria-label="End date" value="' + esc(CUT.end) + '">';
    else if (CUT.tab === 'monthly') box.innerHTML = '<input type="month" id="cu-d" aria-label="Month" value="' + esc(CUT.date.slice(0, 7)) + '">';
    else if (CUT.tab === 'weekly') box.innerHTML = '<input type="date" id="cu-d" aria-label="Any date in the week" value="' + esc(CUT.date) + '">';
    else box.innerHTML = '<b>' + fmtDate(CUT.tab === 'today' ? today : rcnAdd(today, -1)) + '</b>';
    if ($('#cu-d', root)) $('#cu-d', root).onchange = (e) => { const v = e.target.value; if (!v) return; CUT.date = CUT.tab === 'monthly' ? v + '-01' : v; CUT.tbl.page = 1; load(); };
    if ($('#cu-s', root)) { $('#cu-s', root).onchange = (e) => { CUT.start = e.target.value; CUT.tbl.page = 1; load(); }; $('#cu-e', root).onchange = (e) => { CUT.end = e.target.value; CUT.tbl.page = 1; load(); }; }
  }
  /* The filter row is rebuilt from the options each load; typed filters (Sales Order, Model, Resin, Dimensions) are search boxes over the real values, applied when a value is chosen or cleared. */
  function drawFilters(d) {
    const o = d.options, F = CUT.f, sel = (k, id, label, list, blank) => '<div class="f"><label for="' + id + '">' + label + '</label>' + rmSel('id="' + id + '" data-cf="' + k + '"', list.map((x) => [x, x]), F[k] || '', blank) + '</div>',
      srch = (k, id, label, list, ph) => '<div class="f"><label for="' + id + '">' + label + '</label><input id="' + id + '" data-cs="' + k + '" list="dl-' + id + '" placeholder="' + ph + '" value="' + esc(F[k] || '') + '" autocomplete="off"><datalist id="dl-' + id + '">' + list.map((x) => '<option value="' + esc(x) + '">').join('') + '</datalist></div>';
    $('#cu-filters', root).innerHTML = '<div class="f"><label for="cf-purpose">Production Purpose</label>' + rmSel('id="cf-purpose"', d.purposes.map((x) => [x, x]), CUT.purpose, 'All purposes') + '</div>' +
      srch('order_id', 'cf-order', 'Sales Order ID / Reference', o.orders, 'All orders') + srch('model', 'cf-model', 'Cooler Model', o.models, 'All models') + sel('component', 'cf-comp', 'Pad Type', o.components, 'All types') +
      srch('resin_ref', 'cf-resin', 'Resin Production Reference', o.resins, 'All references') + sel('line', 'cf-line', 'Production Line', o.lines, 'All lines') + sel('shift', 'cf-shift', 'Shift', o.shifts, 'All shifts') +
      '<div class="f"><label for="cf-dims">Pad Dimensions (L × W × T)</label><input id="cf-dims" data-cs="dims" placeholder="e.g. 1000x500x100" value="' + esc(F.dims || '') + '" autocomplete="off"></div>' +
      '<div class="f"><label for="cf-status">Entry Status</label>' + rmSel('id="cf-status" data-cf="status"', [['', 'All Entries']].concat(o.statuses.map((x) => [x, x])), F.status || '', false) + '</div>';
    $('#cf-purpose', root).onchange = (e) => { CUT.purpose = e.target.value; CUT.tbl.page = 1; load(); };
    $$('[data-cf]', root).forEach((s) => s.onchange = () => { CUT.f[s.dataset.cf] = s.value; CUT.tbl.page = 1; load(); });
    $$('[data-cs]', root).forEach((s) => s.onchange = () => { const v = s.value.trim(); const k = s.dataset.cs; if (k === 'dims' && v && !/^\s*\d+(\.\d+)?\s*[x×*]\s*\d+(\.\d+)?\s*[x×*]\s*\d+(\.\d+)?\s*$/i.test(v)) { toast('Enter dimensions as Length x Width x Thickness, for example 1000x500x100.', 'err'); return; } CUT.f[k] = v; CUT.tbl.page = 1; load(); });
    $('#cf-clear', root).onclick = () => { CUT.purpose = ''; CUT.q = ''; CUT.f = {}; CUT.tab = 'monthly'; CUT.date = today; CUT.tbl.page = 1; load(true); };
  }
  const visible = () => { const q = norm(CUT.q); return (CUT.data ? CUT.data.rows : []).filter((r) => !q || norm([r.entry_id, r.order_id, r.customer_name, r.model_name, r.flute, r.resin_ref, r.line, r.shift, r.purpose].join(' ')).indexOf(q) >= 0); };
  function drawKpis(d) {
    const K = d.kpi, card = (label, v, unit, note) => '<div class="kcard prr-k"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div><small class="muted">' + (note || '&nbsp;') + '</small></div>';
    $('#cu-kpis', root).innerHTML = '<div class="kgrid prr-k4">' + card('Production Entries', cutInt(K.entries), '', K.drafts ? K.drafts + ' draft' + (K.drafts === 1 ? '' : 's') + ' not counted' : 'Each entry counted once') + card('Total Cut Pieces', cutInt(K.pieces), 'pcs', cutInt(K.size_rows) + ' size row' + (K.size_rows === 1 ? '' : 's')) +
      card('Total Cutting Production', prr2(K.cbm), 'CBM', 'Calculated from the sizes') + card('Sizes Processed', cutInt(K.sizes), '', 'Distinct specifications') + '</div>' +
      '<div class="prr-two"><div class="panel"><div class="ph"><h3>Cutting Production Trend</h3><span class="muted small" id="cu-tg"></span></div><div class="pb" id="cu-trend"></div></div>' +
      '<div class="panel"><div class="ph"><h3>Top Sizes Processed</h3><span class="muted small">By pieces</span></div><div class="pb" id="cu-top"></div></div></div>' +
      '<div class="panel prr-regp"><div class="ph"><h3>Cutting Production Register</h3><span class="muted small" id="cu-count"></span></div><div class="pb"><div class="toolbar"><div class="f wide"><label for="cf-q">Search</label><input id="cf-q" type="search" placeholder="Entry ID, Sales Order, customer, model, flute, resin…" value="' + esc(CUT.q) + '" autocomplete="off"></div>' +
      '<div class="f"><label>&nbsp;</label><div class="prr-menu"><button class="btn" id="cu-cols" aria-haspopup="true">Columns ▾</button><div class="prr-menu-l prr-colm" id="cu-cols-m" hidden></div></div></div></div>' +
      '<div class="small muted cut-note">One row per cutting size. Rows of the same entry share its Cutting Entry ID; the entry is counted once.</div><div id="cu-reg" class="cut-reg"></div></div></div>';
    $('#cf-q', root).oninput = debounce((e) => { CUT.q = e.target.value.trim(); CUT.tbl.page = 1; drawReg(); }, 200);
    drawTrend(d); drawTop(d); drawColMenu(); drawReg();
  }
  function drawTrend(d) {
    const box = $('#cu-trend', root), T = d.trend, pts = T.points, max = Math.max.apply(null, pts.map((p) => p.cbm).concat([0]));
    $('#cu-tg', root).textContent = { day: 'Daily CBM', week: 'Weekly CBM (weeks start Monday)', month: 'Monthly CBM' }[T.granularity];
    if (!d.kpi.entries) { box.innerHTML = '<div class="empty prr-empty"><b>No cutting recorded in this period</b><span>The trend appears once cutting entries are submitted.</span></div>'; return; }
    const W = 560, Hh = 190, L = 38, B = 26, n = pts.length, bw = Math.max(3, Math.min(34, (W - L - 8) / n - 4)), step = (W - L - 8) / n, nice = max <= 0 ? 1 : Math.pow(10, Math.floor(Math.log10(max))) * Math.ceil(max / Math.pow(10, Math.floor(Math.log10(max)))), top = nice;
    const y = (v) => Hh - B - (v / top) * (Hh - B - 8), every = Math.max(1, Math.ceil(n / 8)), lab = (k) => (T.granularity === 'month' ? prrMonth(k) : fmtDate(k).replace(/ \d{4}$/, ''));
    box.innerHTML = '<svg class="cu-chart" viewBox="0 0 ' + W + ' ' + Hh + '" role="img" aria-label="Cutting production in CBM">' + [0, 0.5, 1].map((f) => '<line x1="' + L + '" x2="' + (W - 4) + '" y1="' + y(top * f) + '" y2="' + y(top * f) + '" class="gl"/><text x="' + (L - 4) + '" y="' + (y(top * f) + 4) + '" text-anchor="end" class="ax">' + prr2(top * f) + '</text>').join('') +
      pts.map((p, i) => { const x = L + i * step + (step - bw) / 2, h = Math.max(p.cbm > 0 ? 2 : 0, (p.cbm / top) * (Hh - B - 8)); return '<g><rect x="' + x + '" y="' + (Hh - B - h) + '" width="' + bw + '" height="' + h + '" rx="2" class="bar"><title>' + esc(T.granularity === 'month' ? prrMonth(p.key) : fmtDate(p.key)) + ': ' + cutInt(p.pieces) + ' pcs, ' + prr2(p.cbm) + ' CBM</title></rect>' + (i % every === 0 ? '<text x="' + (x + bw / 2) + '" y="' + (Hh - 8) + '" text-anchor="middle" class="ax">' + esc(lab(p.key)) + '</text>' : '') + '</g>'; }).join('') + '</svg>';
  }
  function drawTop(d) {
    const box = $('#cu-top', root), t = d.top_sizes;
    if (!t.length) { box.innerHTML = '<div class="empty prr-empty"><b>No sizes processed</b><span>Submitted cutting entries will rank here.</span></div>'; return; }
    box.innerHTML = '<div class="tbl-wrap"><table class="t cut-topt"><thead><tr><th>#</th><th>Pad Size (L × W × T)</th><th>Pad Type</th><th>Model</th><th class="num">Pieces</th><th class="num">CBM</th></tr></thead><tbody>' +
      t.map((r, i) => '<tr><td class="muted">' + (i + 1) + '</td><td>' + cutDims(r) + '</td><td>' + esc(r.component) + '</td><td>' + cutDash(r.model_name) + '</td><td class="num">' + cutInt(r.pieces) + '</td><td class="num">' + prr2(r.cbm) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function drawColMenu() {
    const m = $('#cu-cols-m', root), on = CUT.cols || CUT_DEFAULT;
    m.innerHTML = '<div class="prr-colh"><b>Show columns</b><button class="lnk" id="cc-reset" type="button">Default</button><button class="lnk" id="cc-all" type="button">All columns</button></div><div class="prr-colg">' +
      CUT_COLS.filter((c) => c.key !== 'act').map((c) => '<label><input type="checkbox" data-ck="' + c.key + '"' + (on.indexOf(c.key) >= 0 ? ' checked' : '') + '> ' + esc(c.label) + '</label>').join('') + '</div>';
    $('#cu-cols', root).onclick = (e) => { e.stopPropagation(); m.hidden = !m.hidden; }; m.onclick = (e) => e.stopPropagation();
    $$('[data-ck]', m).forEach((x) => x.onchange = () => { const set = {}; $$('[data-ck]', m).forEach((y) => { if (y.checked) set[y.dataset.ck] = 1; }); CUT.cols = CUT_COLS.filter((c) => set[c.key] || c.key === 'act').map((c) => c.key); drawReg(); });
    $('#cc-reset', m).onclick = () => { CUT.cols = null; drawColMenu(); $('#cu-cols-m', root).hidden = false; drawReg(); };
    $('#cc-all', m).onclick = () => { CUT.cols = CUT_COLS.map((c) => c.key); drawColMenu(); $('#cu-cols-m', root).hidden = false; drawReg(); };
    document.addEventListener('click', function f() { if (!root.contains(m)) { document.removeEventListener('click', f); return; } m.hidden = true; });
  }
  function drawReg() {
    const rows = visible(), box = $('#cu-reg', root), K = CUT.data.kpi, all = CUT.data.rows.length, ents = {}; rows.forEach((r) => { ents[r.entry_id] = 1; });
    $('#cu-count', root).textContent = cutInt(rows.length) + ' size row' + (rows.length === 1 ? '' : 's') + ' in ' + Object.keys(ents).length + ' entr' + (Object.keys(ents).length === 1 ? 'y' : 'ies');
    if (!all) { box.innerHTML = '<div class="empty prr-empty"><svg viewBox="0 0 64 64" width="56" height="56" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="8" y="30" width="48" height="22" rx="3"/><path d="M8 30l8-14h32l8 14M24 40h16"/></svg><b>No cutting entries in this view</b><span>0 entries · 0 pcs · 0.00 CBM for this period and these filters.</span>' + (can('prod.cut.save') ? '<button class="btn primary" id="cu-new2">' + icon('plus') + 'New Cutting Entry</button>' : '') + '</div>'; if ($('#cu-new2', box)) $('#cu-new2', box).onclick = () => cutForm(null, (id) => { CUT.hl = id || ''; load(true); }); return; }
    const t = tableHtml(cutCols(), rows, { state: CUT.tbl, pageSize: 25, rowAttr: (r) => (CUT.hl === r.entry_id ? 'class="prr-hl' + (r.row_no === 1 ? ' cut-first' : '') + '"' : r.row_no === 1 ? 'class="cut-first"' : '') });
    box.innerHTML = t.total ? t.html.replace('<table class="t">', '<table class="t prr-t cut-t">').replace('<div class="tbl-wrap">', '<div class="tbl-wrap prr-wrap">') : '<div class="empty"><b>No entries match</b>Change the search.</div>';
    bindTable(box, CUT.tbl, drawReg);
    $$('[data-a]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); cutRowAction(b.dataset.a, b.dataset.id, () => load(true)); });
    if (CUT.hl) { const hl = $('.prr-hl', box); if (hl && hl.scrollIntoView) hl.scrollIntoView({ block: 'nearest' }); setTimeout(() => { CUT.hl = ''; $$('.prr-hl', box).forEach((x) => x.classList.remove('prr-hl')); }, 2500); }
  }
  load(true);
}
async function cutRowAction(a, id, changed) {
  if (a === 'view') return cutView(id, changed);
  try {
    const g = await api('prod.cut.get', { entry_id: id });
    if (a === 'edit') return cutForm(g, (sid) => { CUT.hl = sid || id; changed(); });
    if (a === 'submit') {
      try { await cutSubmitDraft(g); toast('Submitted: ' + id); changed(); }
      catch (e) { if (e.code !== 'VALIDATION') throw e; toast('This draft is not complete yet: ' + (e.details || []).map((d) => d.message).join(' ') + ' Complete it, then use Save & Submit.', 'err'); cutForm(g, (sid) => { CUT.hl = sid || id; changed(); }); }
    }
  } catch (e) { toast(e.details && e.details[0] ? e.details.map((d) => d.message).join(' ') : e.message || 'Failed', 'err'); }
}
/** Submits a saved draft as it stands: the same save, with submit on, so every submit rule is checked once on the server. */
const cutSubmitDraft = (g) => api('prod.cut.save', { request_id: uid(), entry_id: g.entry.cutting_entry_id, expected_version: g.entry.version, submit: true,
  header: { cutting_date: g.entry.cutting_date, shift: g.entry.shift, production_line: g.entry.production_line, purpose: g.entry.purpose, order_id: g.entry.order_id, resin_ref: g.entry.resin_ref, flute: g.entry.flute, remarks: g.entry.remarks },
  sizes: g.sizes.map((s) => ({ cutting_size_id: s.cutting_size_id, model_name: s.model_name, component: s.component, length_mm: s.length_mm, width_mm: s.width_mm, height_mm: s.height_mm, distributor_mm: s.distributor_mm, pieces: s.pieces })) });


/* ====================================================== details drawer ====================================================== */
async function cutView(id, onChanged) {
  onChanged = onChanged || function () {};
  const dr = prrDrawerShell(id, 'Cutting entry', true), ov = dr.el;
  let g; try { g = await api('prod.cut.get', { entry_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = g.entry, stt = cutStatus(h), rows = g.sizes.map((s) => Object.assign({ entry_id: h.cutting_entry_id, month: h.month, date: h.cutting_date, order_id: h.order_id, purpose: h.purpose, flute: h.flute, shift: h.shift, line: h.production_line, resin_ref: h.resin_ref, status: stt, remarks: h.remarks, customer_name: g.order ? g.order.customer_name : '' }, s));
  const so = h.order_id ? '<span class="mono">' + esc(h.order_id) + '</span>' + (g.order && g.order.customer_name ? ' <span class="muted small">' + esc(g.order.customer_name) + (g.order.status === 'Cancelled' ? ' · order now cancelled' : '') + '</span>' : '') : '';
  const rs = h.resin_ref ? '<span class="mono">' + esc(h.resin_ref) + '</span>' + (g.resin ? ' <span class="muted small">' + prr2(g.resin.remaining_cbm) + ' of ' + prr2(g.resin.block_cbm) + ' CBM block left</span>' : '') : '';
  const tbl = '<div class="tbl-wrap"><table class="t cut-sizes"><thead><tr><th>#</th><th>Cooler Model</th><th>Pad Type</th><th class="num">L (mm)</th><th class="num">W (mm)</th><th class="num">T (mm)</th><th class="num">Distributor</th><th class="num">Pcs</th><th class="num">CBM</th></tr></thead><tbody>' +
    g.sizes.map((s) => '<tr><td class="muted">' + s.row_no + '</td><td>' + cutDash(s.model_name) + '</td><td>' + esc(s.component) + '</td><td class="num">' + cutQ(s.length_mm) + '</td><td class="num">' + cutQ(s.width_mm) + '</td><td class="num">' + cutQ(s.height_mm) + '</td><td class="num">' + cutQ(s.distributor_mm) + '</td><td class="num">' + cutInt(s.pieces) + '</td><td class="num">' + prr2(s.cbm) + '</td></tr>').join('') +
    '</tbody><tfoot><tr class="cut-tot"><td colspan="7"><b>Total · ' + h.total_sizes + ' size row' + (h.total_sizes === 1 ? '' : 's') + '</b></td><td class="num"><b>' + cutInt(h.total_pieces) + '</b></td><td class="num"><b>' + prr2(h.total_cbm) + '</b></td></tr></tfoot></table></div>';
  $('#dr-b', ov).innerHTML = (stt === 'Draft' ? '<div class="banner"><span><b>Draft.</b> Not counted in production totals and not finished stock until submitted.</span></div>' : '') + '<div class="kv dr-kv wide3">' + [rmKv('Cutting Entry ID', '<span class="mono">' + esc(h.cutting_entry_id) + '</span>'), rmKv('Entry Status', cutPill(stt)), rmKv('Production Date', esc(fmtDate(h.cutting_date))),
    rmKv('Shift', esc(h.shift)), rmKv('Production Line', esc(h.production_line)), rmKv('Production Purpose', esc(h.purpose)), rmKv('Sales Order ID / Reference', so), rmKv('Resin Production Reference', rs), rmKv('Flute', esc(h.flute)),
    rmKv('Total Sizes', cutInt(h.total_sizes)), rmKv('Total Pieces', cutInt(h.total_pieces)), rmKv('Total CBM', prr2(h.total_cbm)), rmKv('Remarks', esc(h.remarks)),
    rmKv('Created By', esc(h.created_by) + ' <span class="muted small">' + fmtTs(h.created_at) + '</span>'), rmKv('Updated By', esc(h.updated_by) + ' <span class="muted small">' + fmtTs(h.updated_at) + '</span>')].join('') + '</div>' +
    '<div class="dr-act-row">' + (can('prod.cut.save') ? '<button class="btn" id="ac-edit">' + icon('edit') + 'Edit entry</button>' : '') + (stt === 'Draft' && can('prod.cut.save') ? '<button class="btn primary" id="ac-submit">Submit entry</button>' : '') + '<button class="btn" id="ac-export">Export CSV</button></div>' +
    '<h3 class="rd-sub">Cutting sizes</h3>' + tbl + '<h3 class="rd-sub">History</h3>' + rmAuditHtml(g.history);
  const el = (x) => $('#' + x, ov);
  if (el('ac-edit')) el('ac-edit').onclick = () => { dr.close(); cutForm(g, (sid) => { CUT.hl = sid || id; onChanged(); }); };
  if (el('ac-submit')) el('ac-submit').onclick = async () => { const b = el('ac-submit'); b.disabled = true; try { await cutSubmitDraft(g); dr.close(); toast('Submitted: ' + id); CUT.hl = id; onChanged(); } catch (e) { b.disabled = false; toast(e.details && e.details[0] ? e.details.map((d) => d.message).join(' ') : e.message || 'Failed', 'err'); } };
  el('ac-export').onclick = () => cutExport(rows, 'cutting-entry-' + id, 'csv');
}

/* ====================================================== new / edit entry (right-side drawer) ====================================================== */
async function cutForm(existing, onDone) {
  let meta; try { meta = await cutMeta(); } catch (e) { toast(e.message, 'err'); return; }
  const E = existing ? existing.entry : null, editing = !!E, wasSubmitted = editing && cutStatus(E) !== 'Draft';
  const H = editing ? { cutting_date: E.cutting_date, shift: E.shift, production_line: E.production_line, purpose: E.purpose, flute: E.flute, remarks: E.remarks } : { cutting_date: meta.today, shift: '', production_line: '', purpose: 'Sales Order', flute: '', remarks: '' };   // the form has no Cutting Line, Purpose or Resin reference: a new entry is Sales Order cutting; an old entry keeps what it had
  const blank = (comp, model) => ({ cutting_size_id: '', model_name: model || '', component: comp || 'Back', length_mm: '', width_mm: '', height_mm: '', distributor_mm: '', pieces: '' });
  const st = { id: editing ? E.cutting_entry_id : '', version: editing ? E.version : undefined, rid: uid(), saving: false, order: editing && existing.order ? existing.order : null, specs: editing && existing.specs ? existing.specs : [], resin: editing && E.resin_ref ? E.resin_ref : '', resinInfo: editing && existing.resin ? existing.resin : null, results: [], rres: [], ol: 0, rl: 0,
    rows: editing ? existing.sizes.map((s) => ({ cutting_size_id: s.cutting_size_id, model_name: s.model_name || '', component: s.component, length_mm: s.length_mm, width_mm: s.width_mm, height_mm: s.height_mm, distributor_mm: s.distributor_mm || '', pieces: s.pieces })) : [blank()] };
  if (editing && st.order && E.order_id) st.order = Object.assign({ order_id: E.order_id }, st.order);
  const dr = prrDrawerShell(editing ? 'Edit Cutting Entry · ' + E.cutting_entry_id : 'New Cutting Entry', editing ? 'Changes are saved against this same entry and the history is kept.' : 'Record what was actually cut. Add every size, then save a draft or submit.', true), ov = dr.el;
  const shifts = meta.shifts || ['Day', 'Night'], lines = meta.lines || [];

  ov.classList.add('prr-entry', 'cut-entry');
  const cardH = (ic, t) => '<div class="prr-ch">' + icon(ic) + '<h3>' + t + '</h3></div>';
  $('#dr-b', ov).innerHTML = '<div class="banner crit" id="cf-sum" hidden></div>' +
    '<div class="prr-pill-row"><span class="prr-draft">' + icon('edit') + (wasSubmitted ? esc(cutStatus(E)) : 'Draft') + '</span>' + (editing ? '<span class="small muted mono" style="margin-left:8px">' + esc(E.cutting_entry_id) + '</span>' : '') + '</div>' +
    '<section class="prr-card">' + cardH('clip', 'Production Details') + '<div class="prr-row cut-r4">' +
    fld('Production Date', 'cutting_date', H.cutting_date, { type: 'date', req: 1, attrs: 'max="' + meta.today + '"', hint: '<span id="cf-month"></span>' }) +
    fld('Shift', 'shift', H.shift, { type: 'select', options: shifts, req: 1, blank: 'Select…' }) +
    fld('Flute', 'flute', H.flute, { req: 1, max: 40, ph: 'e.g. B' }) +
    '<div class="f cut-order" data-field="order_id" id="cf-ofield"><label for="cf-oq">Sales Order ID / Reference <span class="req" id="cf-oreq">*</span></label><div id="cf-obox"></div><div class="err"></div></div>' +
    '</div></section>' +
    '<section class="prr-card cut-bcard"><div class="prr-ch"><h3>B · Cutting Sizes &amp; Output</h3></div><div class="small muted prr-note" style="margin:-4px 0 8px">One row per size cut. Back, Side and other pads can be mixed; the same size may be entered twice. CBM = L × W × T × Pieces ÷ 1,000,000,000 (mm). Changing a size here never changes the Sales Order or any master.</div>' +
    '<div id="cf-specs"></div><div id="cf-rows"></div><div class="prr-addrow"><button class="btn" id="cf-add" type="button">' + icon('plus') + 'Add Size</button></div><div class="cut-totals" id="cf-tot"></div></section>' +
    '<section class="prr-card prr-rem">' + cardH('edit', 'Remarks <span class="muted small" style="font-weight:400">(optional)</span>') + '<textarea data-f="remarks" rows="2" maxlength="500" placeholder="Any additional notes…" aria-label="Remarks">' + esc(H.remarks) + '</textarea></section>';
  $('#dr-f', ov).hidden = false;
  $('#dr-f', ov).innerHTML = '<span class="grow"></span><button class="btn" id="cf-cancel" type="button">Cancel</button>' + (wasSubmitted ? '' : '<button class="btn prr-save" id="cf-draft" type="button">Save Draft</button>') + '<button class="btn primary prr-submit" id="cf-save" type="button">' + icon('send') + (wasSubmitted ? 'Save Changes' : 'Submit Entry') + '</button>';
  $('#cf-cancel', ov).onclick = dr.tryClose;
  const datalist = '<datalist id="cf-models"></datalist>'; $('#dr-b', ov).insertAdjacentHTML('beforeend', datalist);

  const isOrder = () => (H.purpose || 'Sales Order') === 'Sales Order';
  const modelList = () => { const m = {}; (st.order && st.order.models || []).forEach((x) => { m[x] = 1; }); st.specs.forEach((s) => { m[s.model_name] = 1; }); (meta.models || []).forEach((x) => { m[x] = 1; }); return Object.keys(m).filter(Boolean).sort(); };
  const fillModels = () => { $('#cf-models', ov).innerHTML = modelList().map((x) => '<option value="' + esc(x) + '">').join(''); };

  /* ---- Sales Order: searchable; selecting it pulls the customer, models and the ordered / cut / pending specs ---- */
  async function pickOrder(o) {
    st.order = o; st.specs = o.specs || []; drawOrder(); drawSpecs(); fillModels();
    const w = $('#cf-ofield', ov); w.classList.remove('bad'); $('.err', w).textContent = '';
    if (!o.specs) { try { const r = await api('prod.cut.orders', { order_id: o.order_id, q: o.order_id, specs: true }); const f = r.orders.filter((x) => x.order_id === o.order_id)[0]; if (f && st.order && st.order.order_id === o.order_id) { st.order = f; st.specs = f.specs || []; drawSpecs(); fillModels(); drawOrder(); } } catch (e) { /* specs are a convenience */ } }
  }
  function drawOrder() {
    const box = $('#cf-obox', ov);
    if (st.order) {
      box.innerHTML = '<div class="cut-chip"><div><b class="mono">' + esc(st.order.order_id) + '</b>' + (st.order.customer_name ? '<div class="small muted">Customer: ' + esc(st.order.customer_name) + '</div>' : '') + '</div><button class="btn sm" id="cf-ochange" type="button">Change</button></div>';
      $('#cf-ochange', ov).onclick = () => { st.order = null; st.specs = []; drawOrder(); drawSpecs(); const i = $('#cf-oq', ov); if (i) i.focus(); };
      return;
    }
    box.innerHTML = '<input id="cf-oq" type="search" placeholder="Search by Sales Order ID, customer or model…" autocomplete="off" aria-label="Search Sales Orders"><div class="cut-olist" id="cf-olist" role="listbox"></div>';
    const find = debounce(async () => {
      const q = $('#cf-oq', ov) ? $('#cf-oq', ov).value : '', mine = ++st.ol;
      try { const r = await api('prod.cut.orders', { q: q, specs: true }); if (mine !== st.ol || !$('#cf-olist', ov)) return; st.results = r.orders; paint(r.total); }
      catch (e) { if ($('#cf-olist', ov)) $('#cf-olist', ov).innerHTML = '<div class="small cut-oempty">' + esc(e.message) + '</div>'; }
    }, 200);
    $('#cf-oq', ov).oninput = find; $('#cf-oq', ov).onfocus = () => { if (!st.results.length) find(); else paint(); };
    function paint(total) {
      const l = $('#cf-olist', ov); if (!l) return;
      l.innerHTML = st.results.length ? st.results.map((o, i) => '<button type="button" class="cut-opt" role="option" data-oi="' + i + '"><b class="mono">' + esc(o.order_id) + '</b> <span>' + esc(o.customer_name) + '</span><span class="small muted">' + esc((o.models || []).join(', ')) + '</span></button>').join('') +
        (total > st.results.length ? '<div class="small muted cut-oempty">Showing ' + st.results.length + ' of ' + total + '. Type to narrow the list.</div>' : '') : '<div class="small muted cut-oempty">No matching Sales Order. Cancelled orders are not offered.</div>';
      $$('[data-oi]', l).forEach((b) => b.onclick = () => pickOrder(st.results[+b.dataset.oi]));
    }
  }
  function syncPurpose() { $('#cf-oreq', ov).hidden = !isOrder(); }
  /* ---- the order's specifications: add one as a row in a click; pending = ordered less submitted cutting ---- */
  function drawSpecs() {
    const box = $('#cf-specs', ov);
    if (!st.specs.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<details class="cut-specs" open><summary><b>Sales Order specifications</b> <span class="muted small">' + st.specs.length + ' pad size' + (st.specs.length === 1 ? '' : 's') + ' · click Add to use one as a row</span></summary><div class="tbl-wrap"><table class="t cut-topt"><thead><tr><th>Cooler Model</th><th>Pad Type</th><th>L × W × T</th><th class="num">Ordered</th><th class="num">Cut so far</th><th class="num">Pending</th><th></th></tr></thead><tbody>' +
      st.specs.map((s, i) => '<tr><td>' + cutDash(s.model_name) + '</td><td>' + esc(s.component) + '</td><td>' + cutDims(s) + '</td><td class="num">' + cutInt(s.ordered) + '</td><td class="num">' + cutInt(s.cut) + '</td><td class="num"><b>' + cutInt(s.pending) + '</b></td><td class="act"><button class="btn sm" type="button" data-sp="' + i + '">Add</button></td></tr>').join('') + '</tbody></table></div></details>';
    $$('[data-sp]', box).forEach((b) => b.onclick = () => { const s = st.specs[+b.dataset.sp], r = blank(s.component, s.model_name); r.length_mm = s.length_mm; r.width_mm = s.width_mm; r.height_mm = s.height_mm; r.distributor_mm = s.distributor_mm || ''; r.pieces = s.pending || ''; r.fromSpec = 1;
      if (st.rows.length === 1 && !st.rows[0].length_mm && !st.rows[0].width_mm && !st.rows[0].height_mm && !st.rows[0].pieces) st.rows[0] = r; else st.rows.push(r);
      const f = $('[data-f="flute"]', ov); drawRows(); });
  }
  const specOf = (r) => st.specs.some((s) => s.component === r.component && +s.length_mm === +r.length_mm && +s.width_mm === +r.width_mm && +s.height_mm === +r.height_mm && (!r.model_name || s.model_name === r.model_name));

  /* ---- Section B: size rows. Typing updates numbers only; the table is redrawn on add/remove so focus is never lost. ---- */
  const LP = (i, k) => 'data-lp="sizes[' + i + '].' + k + '" data-i="' + i + '" data-k="' + k + '"';
  function drawRows() {
    const one = st.rows.length === 1, comps = (meta.components || ['Back', 'Side', 'Other']).map((x) => [x, x]);
    $('#cf-rows', ov).innerHTML = '<div class="tbl-wrap"><table class="t lines cut-lines"><thead><tr><th>#</th><th>Cooler Model</th><th>Pad Type</th><th class="num">L (mm)</th><th class="num">W (mm)</th><th class="num">T (mm)</th><th class="num">Distributor (mm)</th><th class="num">Pieces</th><th class="num">CBM</th><th>Actions</th></tr></thead><tbody>' +
      st.rows.map((r, i) => '<tr><td class="muted">' + (i + 1) + '</td><td><input ' + LP(i, 'model_name') + ' list="cf-models" value="' + esc(r.model_name) + '" aria-label="Cooler model" autocomplete="off" maxlength="80"></td><td>' + rmSel(LP(i, 'component') + ' aria-label="Pad type"', comps, r.component, false) + '</td>' +
        ['length_mm', 'width_mm', 'height_mm', 'distributor_mm', 'pieces'].map((k) => '<td class="num"><input class="num" inputmode="decimal" ' + LP(i, k) + ' value="' + esc(r[k]) + '" aria-label="' + { length_mm: 'Length', width_mm: 'Width', height_mm: 'Thickness', distributor_mm: 'Distributor', pieces: 'Pieces' }[k] + '" autocomplete="off"></td>').join('') +
        '<td class="num cut-cbm" id="cf-c' + i + '"></td><td class="act"><span id="cf-b' + i + '"></span><button class="btn sm" type="button" data-rm="' + i + '" aria-label="Remove size ' + (i + 1) + '"' + (one ? ' disabled title="An entry needs at least one size"' : '') + '>' + icon('trash') + 'Remove</button></td></tr>').join('') + '</tbody></table></div>';
    $$('[data-k]', ov).forEach((x) => x.addEventListener(x.tagName === 'SELECT' ? 'change' : 'input', () => { st.rows[+x.dataset.i][x.dataset.k] = x.value; calc(); }));
    $$('[data-rm]', ov).forEach((b) => b.onclick = () => { if (st.rows.length > 1) { st.rows.splice(+b.dataset.rm, 1); drawRows(); } });
    calc();
  }
  /** Live per-size CBM and entry totals: the total is the sum of the UNROUNDED sizes; only the display is rounded. */
  function calc() {
    let cbm = 0, pcs = 0;
    st.rows.forEach((r, i) => {
      const c = cutCbm(r), cell = $('#cf-c' + i, ov); if (cell) cell.textContent = isNaN(c) ? '—' : prr2(c);
      if (!isNaN(c)) cbm += c; const p = cutPcs(r.pieces); if (!isNaN(p)) pcs += p;
      const b = $('#cf-b' + i, ov); if (b) b.innerHTML = st.order && st.specs.length && r.length_mm && r.width_mm && r.height_mm && !specOf(r) ? '<span class="pill warn" title="This size is not in the Sales Order specifications. It is saved on this entry only.">Override</span> ' : '';
    });
    $('#cf-tot', ov).innerHTML = '<span>Total Sizes <b>' + st.rows.length + '</b></span><span>Total Pieces <b>' + cutInt(pcs) + '</b></span><span class="tot">Total CBM <b>' + prr2(cbm) + '</b></span>' + (st.resinInfo ? '<span>Resin left <b>' + prr2(st.resinInfo.remaining_cbm - cbm) + '</b></span>' : '');
    const d = val(ov, 'cutting_date'); const iw = /^\d{4}-\d{2}-\d{2}$/.test(d) ? prrIso(d) : null; $('#cf-month', ov).textContent = iw ? prrMonth(d.slice(0, 7)) + ' · Week ' + iw.week : '';
  }
  $('#cf-add', ov).onclick = () => { const last = st.rows[st.rows.length - 1]; st.rows.push(blank(last ? last.component : 'Back', last ? last.model_name : '')); drawRows(); const m = $$('[data-k="model_name"]', ov); if (m.length) m[m.length - 1].focus(); };
  $('[data-f="cutting_date"]', ov).addEventListener('input', calc);
  

  /* ---- unsaved-change guard: compares the whole form against how it was opened ---- */
  const sig = () => JSON.stringify([['cutting_date', 'shift', 'flute', 'remarks'].map((k) => val(ov, k)), st.order ? st.order.order_id : '', st.resin, st.rows.map((r) => [r.model_name, r.component, r.length_mm, r.width_mm, r.height_mm, r.distributor_mm, r.pieces])]);
  /* ---- save: one request id per open form, so a repeated click or retry can never create a second entry ---- */
  const showErr = (err) => {
    const s = $('#cf-sum', ov);
    if (err.code === 'VALIDATION') { s.hidden = true; s.innerHTML = ''; const loose = rmShowErrors(ov, '#cf-sum', err.details, 'Please fix'); if (loose.length) { s.hidden = false; s.innerHTML += '<div>' + esc(loose.join(' ')) + '</div>'; } }
    else { s.hidden = false; s.innerHTML = esc(err.message || 'Could not save.') + (err.code === 'CONFLICT' ? ' <b>Close this form and reopen the entry to see the latest version.</b>' : ''); }
    s.scrollIntoView({ block: 'nearest' });
    const first = $('.f.bad, .bad', ov); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  /** Checks the things the server also checks, so the person sees every missing field at once beside its input. */
  function clientCheck(submit) {
    const errs = []; const add = (path, message) => errs.push({ path, message });
    if (!val(ov, 'cutting_date')) add('cutting_date', 'Enter the production date.');
    if (submit) {
      if (!val(ov, 'shift')) add('shift', 'Choose the shift.');
      if (!val(ov, 'flute')) add('flute', 'Enter the flute.'); if (isOrder() && !st.order) add('order_id', 'Choose the Sales Order.');
    }
    st.rows.forEach((r, i) => {
      const P = (k) => 'sizes[' + i + '].' + k;
      if (isNaN(cutPos(r.length_mm))) add(P('length_mm'), 'Row ' + (i + 1) + ': enter the length in mm (more than 0).');
      if (isNaN(cutPos(r.width_mm))) add(P('width_mm'), 'Row ' + (i + 1) + ': enter the width in mm (more than 0).');
      if (isNaN(cutPos(r.height_mm))) add(P('height_mm'), 'Row ' + (i + 1) + ': enter the thickness in mm (more than 0).');
      if (isNaN(cutPcs(r.pieces))) add(P('pieces'), 'Row ' + (i + 1) + ': enter the pieces as a whole number above 0.');
      if (String(r.distributor_mm).trim() !== '' && isNaN(cutPos(r.distributor_mm))) add(P('distributor_mm'), 'Row ' + (i + 1) + ': distributor must be more than 0, or blank.');
    });
    return errs;
  }
  async function save(submit, btn) {
    if (st.saving) return;
    const pre = clientCheck(submit); if (pre.length) { showErr({ code: 'VALIDATION', details: pre }); return; }
    st.saving = true; dr.busy = true; $$('#dr-f button', ov).forEach((b) => { b.disabled = true; }); const label = btn.innerHTML; btn.textContent = 'Saving…';
    const header = { cutting_date: val(ov, 'cutting_date'), shift: val(ov, 'shift'), production_line: H.production_line || '', purpose: H.purpose || 'Sales Order', order_id: st.order ? st.order.order_id : '', resin_ref: st.resin, flute: val(ov, 'flute'), remarks: val(ov, 'remarks') };
    const payload = { request_id: st.rid, entry_id: st.id || undefined, expected_version: st.id ? st.version : undefined, submit: submit, header: header,
      sizes: st.rows.map((r) => ({ cutting_size_id: r.cutting_size_id || undefined, model_name: r.model_name, component: r.component, length_mm: r.length_mm, width_mm: r.width_mm, height_mm: r.height_mm, distributor_mm: r.distributor_mm, pieces: r.pieces })) };
    try {
      const r = await api('prod.cut.save', payload); dr.busy = false; dr.dirty = null;
      dr.close(); toast((submit ? (editing ? 'Cutting entry updated: ' : 'Cutting entry submitted: ') : 'Draft saved: ') + r.entry_id + ' · ' + r.total_sizes + ' size' + (r.total_sizes === 1 ? '' : 's') + ' · ' + cutInt(r.total_pieces) + ' pcs · ' + prr2(r.total_cbm) + ' CBM'); onDone(r.entry_id);
    } catch (err) { st.saving = false; dr.busy = false; $$('#dr-f button', ov).forEach((b) => { b.disabled = false; }); btn.innerHTML = label; showErr(err); }
  }
  if ($('#cf-draft', ov)) $('#cf-draft', ov).onclick = () => save(false, $('#cf-draft', ov));
  $('#cf-save', ov).onclick = () => save(true, $('#cf-save', ov));
  drawOrder(); syncPurpose(); drawSpecs(); fillModels(); drawRows();
  if (editing && st.order && !existing.specs) { /* specs arrive with prod.cut.get */ }
  const base = sig(); dr.dirty = () => sig() !== base;
}
