'use strict';
/* ---------- Production & Reports › Daily Resin Report ----------
   Actual daily resin production plus the raw material it used. Opening, filtering and exporting never write; only Verify (and Reverse) move stock, on the server,
   through the same posting as Material Consumption. */
const PRR = { tab: 'today', date: '', start: '', end: '', f: {}, q: '', tbl: { sort: 'date', dir: 'desc' }, data: null, meta: null, open: '' };
const PRR_CATS = ['Resin', 'Hardener', 'Colour', 'Glue', 'Paper'];
const PRR_PILL = { Draft: '', Submitted: 'warn', Verified: 'ok', Reversed: 'crit', Cancelled: 'crit' };
Object.assign(RM_ACT, { RES_CREATE: 'Production entry created', RES_UPDATE: 'Draft edited', RES_SUBMIT: 'Submitted for verification', RES_RETURN: 'Returned to draft', RES_CANCEL: 'Cancelled', RES_VERIFY: 'Verified and posted to stock', RES_REVERSE: 'Reversed', RES_ALLOCATE: 'Sales Order links changed', PROD_LINES_CHANGE: 'Production lines changed', SCRAP_DEFINITION_CHANGE: 'Scrap % definition changed' });
ICONS.prod = '<path d="M3 21h18M5 21V9l5 3V9l5 3V5h4v16"/>';
(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'prod', label: 'Production & Reports', icon: 'prod', requires: 'prod.resin.report', home: '#prod/resin', items: [
  ['soon', 'Production Dashboard'], ['#prod/resin', 'Daily Resin Report'], ['soon', 'Daily Cutting Report'], ['soon', 'Packing Report'], ['soon', 'Dispatch Report']] });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  if (h !== 'prod/resin') return null;
  return { nav: 'prod/resin', crumb: 'Production & Reports › Daily Resin Report', run: () => (can('prod.resin.report') ? pageProdResin(pg) : (pg.innerHTML = pageHead('Daily Resin Report', '') + '<div class="banner warn">Your role cannot open Production reports.</div>')) };
});

const prrPill = (s) => '<span class="pill ' + (PRR_PILL[s] || '') + '">' + esc(s) + '</span>';
const prrNum = (n) => (n == null ? '<span class="muted" title="Not entered">—</span>' : rmQty(n));
const prrRatio = (n) => (n == null ? '<span class="muted" title="Not applicable: no material of this kind, or no Block CBM">N/A</span>' : rcn3(n));
const prrMonth = (m) => { const p = /^(\d{4})-(\d{2})$/.exec(m || ''); return p ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+p[2] - 1] + ' ' + p[1] : m || ''; };
/** ISO 8601 week (Monday first), the one convention the server also uses. */
function prrIso(s) {
  const ms = rcnMs(s); if (isNaN(ms)) return null;
  const d = new Date(ms), wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd + 3);
  const y = d.getUTCFullYear(), j4 = new Date(Date.UTC(y, 0, 4));
  return { year: y, week: 1 + Math.round(((d - j4) / 86400000 - 3 + ((j4.getUTCDay() + 6) % 7)) / 7) };
}
const prrNumOrNull = (v) => { v = String(v == null ? '' : v).trim(); return v === '' || isNaN(Number(v)) ? null : Number(v); };
function prrCsv(name, matrix) {
  const q = (v) => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }, csv = matrix.map((r) => r.map(q).join(',')).join('\n');
  if (window.__PREVIEW) { const done = () => toast('Copied the report as CSV. Paste into a spreadsheet. (Download works in the deployed app.)'); try { navigator.clipboard.writeText(csv).then(done, () => toast('Copy was blocked by the browser.', 'err')); } catch (e) { toast('Copy was blocked by the browser.', 'err'); } return; }
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), a = document.createElement('a'); a.href = url; a.download = name + '-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
/* The 28 register columns, in the order the factory asked for. `csv` gives the raw value (blank stays blank); `html` is the on-screen cell. */
const PRR_COLS = [
  { key: 'entry_id', label: 'Entry ID', csv: (r) => r.entry_id },
  { key: 'month', label: 'Month', csv: (r) => r.month },
  { key: 'date', label: 'Date', csv: (r) => r.date },
  { key: 'week_no', label: 'Week No.', csv: (r) => r.week_no },
  { key: 'line', label: 'Production Line', csv: (r) => r.line },
  { key: 'shift', label: 'Shift', csv: (r) => r.shift },
  { key: 'resin', label: 'Resin', csv: (r) => r.resin },
  { key: 'flute', label: 'Flute', csv: (r) => r.flute },
  { key: 'block_cbm', label: 'Block CBM', num: 1, csv: (r) => r.block_cbm },
  { key: 'block_qty', label: 'Block Quantity', num: 1, csv: (r) => r.block_qty },
  { key: 'ready_cbm', label: 'Ready CBM', num: 1, csv: (r) => r.ready_cbm },
  { key: 'scrap_pct', label: 'Scrap %', num: 1, csv: (r) => r.scrap_pct },
  { key: 'resin_type', label: 'Resin Type', csv: (r) => r.resin_type },
  { key: 'resin_kg', label: 'Resin KG', num: 1, csv: (r) => r.resin_kg },
  { key: 'hardener_kg', label: 'Hardener KG', num: 1, csv: (r) => r.hardener_kg },
  { key: 'colour', label: 'Colour', csv: (r) => r.colour },
  { key: 'colour_kg', label: 'Colour KG', num: 1, csv: (r) => r.colour_kg },
  { key: 'glue_supplier', label: 'Glue Supplier', csv: (r) => r.glue_supplier },
  { key: 'glue_kg', label: 'Glue KG', num: 1, csv: (r) => r.glue_kg },
  { key: 'paper_company', label: 'Paper Company', csv: (r) => r.paper_company },
  { key: 'paper_gsm', label: 'Paper GSM', csv: (r) => r.paper_gsm },
  { key: 'paper_kg', label: 'Paper KG', num: 1, csv: (r) => r.paper_kg },
  { key: 'glue_per_cbm', label: 'Glue / CBM', num: 1, csv: (r) => r.glue_per_cbm },
  { key: 'resin_per_cbm', label: 'Resin / CBM', num: 1, csv: (r) => r.resin_per_cbm },
  { key: 'paper_per_cbm', label: 'Paper / CBM', num: 1, csv: (r) => r.paper_per_cbm },
  { key: 'purpose', label: 'Production Purpose', csv: (r) => r.purpose },
  { key: 'status', label: 'Entry Status', csv: (r) => r.status },
  { key: 'act', label: 'Actions', nosort: 1 }];
const prrText = (v) => (v ? esc(v) : '<span class="muted">—</span>');
const PRR_HTML = {
  entry_id: (r) => '<a href="#" class="lnk mono" data-a="view" data-id="' + esc(r.entry_id) + '">' + esc(r.entry_id) + '</a>' + (r.internal_ref ? '<div class="small muted">' + esc(r.internal_ref) + '</div>' : ''),
  month: (r) => esc(prrMonth(r.month)), date: (r) => fmtDate(r.date), week_no: (r) => 'W' + r.week_no + (r.week_year && r.week_year !== +String(r.date).slice(0, 4) ? ' <span class="small muted">' + r.week_year + '</span>' : ''),
  line: (r) => esc(r.line), shift: (r) => esc(r.shift), resin: (r) => prrText(r.resin), flute: (r) => prrText(r.flute),
  block_cbm: (r) => rmQty(r.block_cbm), block_qty: (r) => prrNum(r.block_qty), ready_cbm: (r) => prrNum(r.ready_cbm),
  scrap_pct: (r) => (r.scrap_pct == null ? '<span class="muted" title="Needs a confirmed scrap definition and a Ready CBM">—</span>' : r.scrap_pct.toFixed(2) + '%'),
  resin_type: (r) => prrText(r.resin_type), resin_kg: (r) => prrNum(r.resin_kg), hardener_kg: (r) => prrNum(r.hardener_kg), colour: (r) => prrText(r.colour), colour_kg: (r) => prrNum(r.colour_kg),
  glue_supplier: (r) => prrText(r.glue_supplier), glue_kg: (r) => prrNum(r.glue_kg), paper_company: (r) => prrText(r.paper_company), paper_gsm: (r) => prrText(r.paper_gsm), paper_kg: (r) => prrNum(r.paper_kg),
  glue_per_cbm: (r) => prrRatio(r.glue_per_cbm), resin_per_cbm: (r) => prrRatio(r.resin_per_cbm), paper_per_cbm: (r) => prrRatio(r.paper_per_cbm), purpose: (r) => esc(r.purpose), status: (r) => prrPill(r.status),
  act: (r) => {
    const own = r.created_by && S.user && r.created_by === S.user.name, b = (a, label, ic, extra) => '<button class="btn sm' + ((extra && extra.cls) || '') + '" data-a="' + a + '" data-id="' + esc(r.entry_id) + '"' + ((extra && extra.attr) || '') + '>' + (ic ? icon(ic) : '') + label + '</button>';
    return '<div class="prr-acts">' + b('view', 'View', 'eye') + (r.status === 'Draft' && can('prod.resin.save') ? b('edit', 'Edit', 'edit') : '') + (r.status === 'Draft' && can('prod.resin.submit') ? b('submit', 'Submit', '', { cls: '' }) : '') +
      (r.status === 'Submitted' && can('prod.resin.verify') ? b('verify', 'Verify / Post', '', { cls: ' primary', attr: own ? ' disabled title="A different person must verify"' : '' }) : '') + b('export', 'Export', '') + '</div>';
  }
};
PRR_COLS.forEach((c) => { c.html = PRR_HTML[c.key]; if (c.csv) c.sortVal = (r) => { const v = c.csv(r); return v == null ? (c.num ? -1 : '') : v; }; });

async function prrMeta(force) { if (!PRR.meta || force) PRR.meta = await api('prod.resin.meta'); return PRR.meta; }

/* ====================================================== the report page ====================================================== */
async function pageProdResin(root) {
  let meta; try { meta = await prrMeta(true); } catch (e) { root.innerHTML = pageHead('Daily Resin Report', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const today = meta.today || rcnToday(); if (!PRR.date) PRR.date = today; if (!PRR.start) { PRR.end = today; PRR.start = rcnAdd(today, -6); }
  root.innerHTML = pageHead('Daily Resin Report', 'Actual resin production, material used and efficiency, by day, week or month',
    (can('prod.resin.save') ? '<button class="btn primary" id="pr-new">' + icon('plus') + 'New Resin Entry</button>' : '') + '<button class="btn" id="pr-exp">Export CSV</button>' + (can('prod.resin.settings') ? '<button class="btn" id="pr-set">Settings</button>' : '')) + '<div id="pr-body" class="loading">Loading…</div>';
  const body = $('#pr-body', root); let seq = 0;
  if ($('#pr-new', root)) $('#pr-new', root).onclick = () => prrForm(null, () => load(true));
  $('#pr-exp', root).onclick = () => prrExportReport();
  if ($('#pr-set', root)) $('#pr-set', root).onclick = () => prrSettings(() => { PRR.meta = null; load(true); });

  const params = () => {
    if (PRR.tab === 'today') return { mode: 'daily', date: today };
    if (PRR.tab === 'yesterday') return { mode: 'daily', date: rcnAdd(today, -1) };
    if (PRR.tab === 'custom') return { mode: 'custom', start: PRR.start, end: PRR.end };
    return { mode: PRR.tab, date: PRR.date };
  };
  async function load(rebuild) {
    const mine = ++seq;
    if (PRR.tab === 'custom' && (!PRR.start || !PRR.end || PRR.end < PRR.start)) { if (!$('#pr-kpis', root)) draw(null); $('#pr-state', root).innerHTML = '<div class="banner warn">Choose a start date and an end date (the end cannot be before the start).</div>'; return; }
    let d; try { d = await api('prod.resin.report', Object.assign(params(), { filters: PRR.f })); }
    catch (e) { if (mine === seq && root.contains(body)) body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    if (mine !== seq || !root.contains(body)) return;   // a newer request, or the user has left this page
    PRR.data = d; draw(d, rebuild);
    if (PRR.open) { const id = PRR.open; PRR.open = ''; prrView(id, () => load(true)); }
  }
  function draw(d, rebuild) {
    body.className = '';
    if (!$('#pr-kpis', root) || rebuild) {
      const tab = (k, l) => '<button data-t="' + k + '" class="' + (PRR.tab === k ? 'on' : '') + '">' + l + '</button>';
      body.innerHTML = '<div class="panel"><div class="pb cn-period"><div class="seg" id="pr-tabs">' + tab('today', 'Today') + tab('yesterday', 'Yesterday') + tab('weekly', 'Weekly') + tab('monthly', 'Monthly') + tab('custom', 'Custom range') + '</div>' +
        '<div class="cn-nav" id="pr-nav"><button class="btn sm" id="pr-prev" aria-label="Previous period">‹ Previous</button><span id="pr-pick"></span><button class="btn sm" id="pr-next" aria-label="Next period">Next ›</button></div><div class="cn-range" id="pr-range"></div></div><div id="pr-state"></div></div>' +
        '<div class="toolbar cn-filters" id="pr-filters"></div><div id="pr-kpis"></div>';
      bindPeriod();
    }
    if (!d) return;
    drawPicker(); $('#pr-range', root).innerHTML = '<b>' + esc(rcnRangeLabel(d.period.start, d.period.end)) + '</b> <span class="muted small">' + d.period.days + ' day' + (d.period.days > 1 ? 's' : '') + (d.period.mode === 'weekly' ? ' · ISO week ' + (prrIso(d.period.start) || {}).week : '') + '</span>';
    const st = [];
    if (d.period.incomplete) st.push('<div class="banner"><span><b>This period is not finished.</b> Totals will grow as more entries are recorded.</span></div>');
    if (d.provisional_entries) st.push('<div class="banner warn"><span><b>' + d.provisional_entries + ' of ' + d.kpi.entries + ' entr' + (d.kpi.entries === 1 ? 'y' : 'ies') + ' in this view ' + (d.provisional_entries === 1 ? 'is' : 'are') + ' Draft or Submitted.</b> They count in the production figures but have not reduced stock. Set Entry Status to Verified for posted figures.</span></div>');
    if (d.closed_entries) st.push('<div class="banner"><span>' + d.closed_entries + ' cancelled or reversed entr' + (d.closed_entries === 1 ? 'y is' : 'ies are') + ' left out of the totals. Filter Entry Status to see ' + (d.closed_entries === 1 ? 'it' : 'them') + '.</span></div>');
    if (!d.scrap_formula) st.push('<div class="banner"><span><b>Scrap % is not calculated yet.</b> Its definition has to be confirmed first' + (isAdmin() ? ' (Settings).' : ' by an Admin.') + ' Nothing is assumed.</span></div>');
    $('#pr-state', root).innerHTML = st.join('');
    drawFilters(d); drawKpis(d);
  }
  function bindPeriod() {
    $$('#pr-tabs button', root).forEach((b) => b.onclick = () => { PRR.tab = b.dataset.t; $$('#pr-tabs button', root).forEach((x) => x.classList.toggle('on', x === b)); drawPicker(); load(); });
    $('#pr-prev', root).onclick = () => shift(-1); $('#pr-next', root).onclick = () => shift(1);
  }
  function shift(dir) {
    if (PRR.tab === 'today' || PRR.tab === 'yesterday') { PRR.date = rcnAdd(PRR.tab === 'today' ? today : rcnAdd(today, -1), dir); PRR.tab = 'custom'; PRR.start = PRR.end = PRR.date; $$('#pr-tabs button', root).forEach((x) => x.classList.toggle('on', x.dataset.t === 'custom')); }
    else if (PRR.tab === 'weekly') PRR.date = rcnAdd(PRR.date, 7 * dir);
    else if (PRR.tab === 'monthly') PRR.date = rcnAddMonths(PRR.date.slice(0, 8) + '01', dir);
    else { const n = (rcnMs(PRR.end) - rcnMs(PRR.start)) / 86400000 + 1; PRR.start = rcnAdd(PRR.start, dir * n); PRR.end = rcnAdd(PRR.end, dir * n); }
    drawPicker(); load();
  }
  function drawPicker() {
    const box = $('#pr-pick', root); if (!box) return;
    if (PRR.tab === 'custom') box.innerHTML = '<input type="date" id="pr-s" aria-label="Start date" value="' + esc(PRR.start) + '"> <span class="muted">to</span> <input type="date" id="pr-e" aria-label="End date" value="' + esc(PRR.end) + '">';
    else if (PRR.tab === 'monthly') box.innerHTML = '<input type="month" id="pr-d" aria-label="Month" value="' + esc(PRR.date.slice(0, 7)) + '">';
    else if (PRR.tab === 'weekly') box.innerHTML = '<input type="date" id="pr-d" aria-label="Any date in the week" value="' + esc(PRR.date) + '">';
    else box.innerHTML = '<b>' + fmtDate(PRR.tab === 'today' ? today : rcnAdd(today, -1)) + '</b>';
    if ($('#pr-d', root)) $('#pr-d', root).onchange = (e) => { const v = e.target.value; if (!v) return; PRR.date = PRR.tab === 'monthly' ? v + '-01' : v; load(); };
    if ($('#pr-s', root)) { $('#pr-s', root).onchange = (e) => { PRR.start = e.target.value; load(); }; $('#pr-e', root).onchange = (e) => { PRR.end = e.target.value; load(); }; }
  }
  function drawFilters(d) {
    const o = d.options, F = PRR.f, sel = (k, id, label, list, blank) => '<div class="f"><label for="' + id + '">' + label + '</label>' + rmSel('id="' + id + '" data-pf="' + k + '"', list.map((x) => [x, x]), F[k] || '', blank) + '</div>';
    $('#pr-filters', root).innerHTML = sel('line', 'pf-line', 'Production Line', o.lines, 'All lines') + sel('shift', 'pf-shift', 'Shift', o.shifts, 'All shifts') + sel('resin_type', 'pf-resin', 'Resin Type', o.resin_types, 'All resins') + sel('flute', 'pf-flute', 'Flute', o.flutes, 'All flutes') +
      sel('purpose', 'pf-purpose', 'Production Purpose', o.purposes, 'All purposes') + sel('paper_company', 'pf-pc', 'Paper Company', o.paper_companies, 'All companies') + sel('gsm', 'pf-gsm', 'Paper GSM', o.gsms, 'All GSM') + sel('glue_supplier', 'pf-gs', 'Glue Supplier', o.glue_suppliers, 'All suppliers') +
      '<div class="f"><label for="pf-st">Entry Status</label>' + rmSel('id="pf-st" data-pf="status"', [['', 'All Entries']].concat(o.statuses.map((x) => [x, x])), F.status || '', false) + '</div><div class="f"><label>&nbsp;</label><button class="btn" id="pf-clear">Clear Filters</button></div>';
    $$('[data-pf]', root).forEach((s) => s.onchange = () => { PRR.f[s.dataset.pf] = s.value; load(); });
    $('#pf-clear', root).onclick = () => { PRR.f = {}; PRR.q = ''; load(true); };
  }
  function drawKpis(d) {
    const K = d.kpi, card = (label, v, unit, note) => '<div class="kcard"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div><small class="muted">' + (note || '&nbsp;') + '</small></div>';
    const kg = (c) => card(c + ' KG', rmQty(Math.round(K.kg[c] * 1000) / 1000), 'KG', K.used[c] != null ? K.used[c] + ' of ' + K.entries + ' entr' + (K.entries === 1 ? 'y' : 'ies') : '');
    const per = (c) => card(c + ' / CBM', K.per[c] == null ? 'N/A' : rcn3(K.per[c]), K.per[c] == null ? '' : 'KG/CBM', K.per[c] == null ? (K.kg[c] > 0 ? 'No Block CBM recorded' : 'No ' + c.toLowerCase() + ' used') : 'over ' + rmQty(K.den[c]) + ' CBM');
    $('#pr-kpis', root).innerHTML = '<div class="kgrid prr-kpis">' + card('Total Production Entries', rmQty(K.entries), '', '') + card('Total Block CBM', rmQty(Math.round(K.block_cbm * 1000) / 1000), 'CBM', '') +
      card('Total Ready CBM', K.ready_entries ? rmQty(Math.round(K.ready_cbm * 1000) / 1000) : '—', K.ready_entries ? 'CBM' : '', K.ready_entries ? K.ready_entries + ' of ' + K.entries + ' entries stated it' : 'Not entered yet') +
      kg('Resin') + kg('Hardener') + kg('Colour') + kg('Glue') + kg('Paper') + card('Total RM KG', rmQty(Math.round(K.kg.Total * 1000) / 1000), 'KG', 'All five materials') + per('Resin') + per('Glue') + per('Paper') + '</div>' +
      '<div class="small muted rd-form">Ratios are total KG ÷ total CBM for the period (not an average of the entries’ own ratios). Glue and Paper per CBM use only the entries that used that material.</div>' +
      '<div class="panel"><div class="ph"><h3>Production Register</h3><span class="muted small" id="pr-count"></span></div><div class="pb"><div class="toolbar"><div class="f wide"><label for="pr-q">Search</label><input id="pr-q" type="search" placeholder="Entry ID, line, resin, flute, supplier…" value="' + esc(PRR.q) + '"></div>' +
      '<span class="muted small cn-note">Scroll sideways for all 28 columns.</span></div><div id="pr-reg"></div></div></div>';
    $('#pr-q', root).oninput = debounce((e) => { PRR.q = e.target.value; PRR.tbl.page = 1; drawReg(); }, 150);
    drawReg();
  }
  const regRows = () => { const q = norm(PRR.q); return (PRR.data ? PRR.data.rows : []).filter((r) => !q || norm([r.entry_id, r.internal_ref, r.line, r.shift, r.resin, r.resin_type, r.flute, r.colour, r.glue_supplier, r.paper_company, r.paper_gsm, r.purpose, r.status, r.created_by].join(' ')).indexOf(q) >= 0); };
  PRR.visibleRows = regRows;
  function drawReg() {
    const rows = regRows(), box = $('#pr-reg', root), all = PRR.data.rows.length;
    $('#pr-count', root).textContent = rows.length + ' of ' + all + ' entr' + (all === 1 ? 'y' : 'ies');
    if (!all) { box.innerHTML = rmNone('No resin production entries in this view. ' + (can('prod.resin.save') ? 'Use New Resin Entry to record a production run.' : '')); return; }
    const t = tableHtml(PRR_COLS, rows, { state: PRR.tbl, pageSize: 25 });
    box.innerHTML = t.total ? t.html.replace('<table class="t">', '<table class="t prr-t">') : '<div class="empty"><b>No entries match</b>Change the search.</div>';
    bindTable(box, PRR.tbl, drawReg);
    $$('[data-a]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); prrRowAction(b.dataset.a, b.dataset.id, () => load(true)); });
  }
  load(true);
}

async function prrRowAction(a, id, changed) {
  const row = (PRR.data ? PRR.data.rows : []).filter((r) => r.entry_id === id)[0];
  if (a === 'view') return prrView(id, changed);
  if (a === 'export') { if (row) prrCsv('resin-entry-' + id, [PRR_COLS.filter((c) => c.csv).map((c) => c.label), PRR_COLS.filter((c) => c.csv).map((c) => c.csv(row))]); return; }
  try {
    if (a === 'edit') { const g = await api('prod.resin.get', { entry_id: id }); return prrForm(g, changed); }
    if (a === 'submit') { await api('prod.resin.submit', { entry_id: id, expected_version: row.version }); toast('Submitted for verification'); return changed(); }
    if (a === 'verify') { const g = await api('prod.resin.get', { entry_id: id }); if (await prrConfirmVerify(g)) { await api('prod.resin.verify', { entry_id: id, expected_version: g.entry.version }); toast('Verified and posted to stock'); changed(); } }
  } catch (e) { toast(e.message || 'Failed', 'err'); }
}
function prrConfirmVerify(g) {
  const used = g.materials.filter((m) => m.kg_set && m.kg > 0);
  return confirmDialog('Verify and post to stock', used.length ? 'This deducts <b>' + used.map((m) => rmQty(m.kg) + ' KG ' + esc(m.material_name)).join(', ') + '</b> from the <b>Resin</b> department’s stock and writes it to the Material Consumption report. It happens once, and can only be undone by an audited reversal.' :
    'This entry has no material lines, so verifying it records the production only. No stock moves.', 'Verify and post');
}
function prrExportReport() {
  const d = PRR.data; if (!d) return; const K = d.kpi, rows = PRR.visibleRows ? PRR.visibleRows() : d.rows, F = d.filters, ft = Object.keys(F).filter((k) => F[k]).map((k) => k + ': ' + F[k]).join('; ') || 'None';
  const m = [['Daily Resin Report'], ['Period', d.period.mode + ': ' + d.period.start + ' to ' + d.period.end], ['Filters', ft], ['Search', PRR.q || 'None'], ['Includes', d.provisional_entries ? d.provisional_entries + ' Draft/Submitted entr' + (d.provisional_entries === 1 ? 'y' : 'ies') + ', not yet in stock' : 'Verified entries only'],
    ['Scrap % definition', d.scrap_formula ? 'Confirmed' : 'Not defined: Scrap % left blank'], [],
    ['Total entries', K.entries], ['Total Block CBM', K.block_cbm], ['Total Ready CBM', K.ready_entries ? K.ready_cbm : ''], ['Resin KG', K.kg.Resin], ['Hardener KG', K.kg.Hardener], ['Colour KG', K.kg.Colour], ['Glue KG', K.kg.Glue], ['Paper KG', K.kg.Paper], ['Total RM KG', K.kg.Total],
    ['Resin / CBM', K.per.Resin == null ? 'N/A' : K.per.Resin], ['Glue / CBM', K.per.Glue == null ? 'N/A' : K.per.Glue], ['Paper / CBM', K.per.Paper == null ? 'N/A' : K.per.Paper], [],
    PRR_COLS.filter((c) => c.csv).map((c) => c.label)].concat(rows.map((r) => PRR_COLS.filter((c) => c.csv).map((c) => c.csv(r))));
  prrCsv('daily-resin-report', m);
}

/* ====================================================== settings ====================================================== */
function prrSettings(done) {
  const meta = PRR.meta, adm = isAdmin();
  const m = openModal('<div class="dialog-h"><h2>Daily Resin Report settings</h2><div class="small muted">Production lines, and the Scrap % definition. Every change is audited with its reason.</div></div><div class="dialog-b stack" id="ps">' +
    '<div class="f" data-field="lines"><label for="ps-lines">Production lines <span class="small muted">(one per line)</span></label><textarea id="ps-lines" rows="5">' + esc(meta.lines.join('\n')) + '</textarea><div class="hint">Lines already used in Material Issue or in an entry are always offered.</div><div class="err"></div></div>' +
    '<div class="f" data-field="scrap_formula"><label for="ps-scrap">Scrap % definition</label><select id="ps-scrap"' + (adm ? '' : ' disabled') + '><option value="">Not defined (Scrap % stays blank)</option>' + Object.keys(meta.scrap.options).map((k) => '<option value="' + esc(k) + '"' + (meta.scrap.formula === k ? ' selected' : '') + '>' + esc(meta.scrap.options[k]) + '</option>').join('') + '</select>' +
    '<div class="hint">' + (adm ? 'Choose only after the factory has confirmed how scrap is measured. Nothing is calculated until you do.' : 'Only an Admin can set this.') + '</div><div class="err"></div></div>' +
    '<div class="f" data-field="reason"><label for="ps-reason">Reason for the change <span class="req">*</span></label><input id="ps-reason" maxlength="200" autocomplete="off"><div class="err"></div></div><div class="banner crit" id="ps-sum" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ps-save">Save settings</button></div>');
  $('#ps-save', m.el).onclick = async () => {
    const lines = $('#ps-lines', m.el).value.split('\n').map((x) => x.trim()).filter(Boolean), p = { reason: $('#ps-reason', m.el).value }, before = meta.lines.join('\n'), sc = $('#ps-scrap', m.el).value;
    if (lines.join('\n') !== before) p.lines = lines; if (adm && sc !== (meta.scrap.formula || '')) p.scrap_formula = sc;
    if (!p.lines && p.scrap_formula === undefined) { const s = $('#ps-sum', m.el); s.hidden = false; s.textContent = 'Nothing has changed.'; return; }
    try { await api('prod.resin.settings', p); m.close(); toast('Settings saved'); done(); }
    catch (e) { const loose = rmShowErrors(m.el, '#ps-sum', e.details, 'Please fix'); if (e.code !== 'VALIDATION' || loose.length) { const s = $('#ps-sum', m.el); s.hidden = false; s.innerHTML += '<div>' + esc(e.code === 'VALIDATION' ? loose.join(' ') : e.message) + '</div>'; } }
  };
}

/* ====================================================== details drawer ====================================================== */
function prrDrawerShell(title, sub, wide) {
  const ov = document.createElement('div'); ov.className = 'drawer-ov';
  ov.innerHTML = '<aside class="drawer' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="drawer-h"><div><h2>' + esc(title) + '</h2><div class="small muted">' + esc(sub) + '</div></div><button class="btn sm" id="dr-x" aria-label="Close">' + icon('x') + '</button></div><div class="drawer-b" id="dr-b"><div class="loading">Loading…</div></div><div class="drawer-f" id="dr-f" hidden></div></aside>';
  document.body.appendChild(ov); requestAnimationFrame(() => ov.classList.add('open'));
  const api2 = { el: ov, close: () => { document.removeEventListener('keydown', key); ov.classList.remove('open'); setTimeout(() => ov.remove(), 180); if (api2.onClose) api2.onClose(); } };
  const key = (e) => { if (e.key === 'Escape' && !$('.overlay')) api2.close(); };
  document.addEventListener('keydown', key); $('#dr-x', ov).onclick = api2.close;
  if (!wide) ov.addEventListener('mousedown', (e) => { if (e.target === ov) api2.close(); });   // the entry form never closes by a stray click
  return api2;
}
async function prrView(id, onChanged) {
  const dr = prrDrawerShell(id, 'Resin production entry', true), ov = dr.el;
  let g; try { g = await api('prod.resin.get', { entry_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = g.entry, r = g.row, me = S.user.user_id, ver = h.version, live = ['Draft', 'Submitted', 'Verified'].indexOf(h.status) >= 0;
  const changed = () => { dr.close(); PRR.open = id; onChanged(); }, own = h.created_by_id === me || h.submitted_by_id === me;
  const acts = [];
  if (h.status === 'Draft') { if (can('prod.resin.save')) acts.push('<button class="btn" id="ac-edit">' + icon('edit') + 'Edit</button>'); if (can('prod.resin.submit')) acts.push('<button class="btn primary" id="ac-submit">Submit for verification</button>'); if (can('prod.resin.cancel')) acts.push('<button class="btn danger" id="ac-cancel">Cancel entry</button>'); }
  if (h.status === 'Submitted') {
    if (can('prod.resin.verify')) acts.push('<button class="btn primary" id="ac-verify"' + (own ? ' disabled title="A different person must verify"' : '') + '>Verify and post to stock</button>');
    if (can('prod.resin.return')) acts.push('<button class="btn" id="ac-return">Return to draft</button>'); if (can('prod.resin.cancel')) acts.push('<button class="btn danger" id="ac-cancel">Cancel entry</button>');
  }
  if (h.status === 'Verified' && can('prod.resin.reverse')) acts.push('<button class="btn danger" id="ac-reverse">Reverse (correction)</button>');
  if ((h.status === 'Verified' || h.status === 'Reversed') && can('prod.resin.save')) acts.push('<button class="btn" id="ac-copy">' + icon('dup') + 'Copy as a correction</button>');
  acts.push('<button class="btn" id="ac-export">Export</button>');
  const note = { Draft: 'Draft: provisional. Stock has not changed.', Submitted: 'Submitted: waiting for a different person to verify. Stock has not changed.', Verified: 'Verified: posted to stock on ' + fmtTs(h.verified_at) + '. Corrected only by a reversal.', Reversed: 'Reversed: the stock deduction was undone (' + (h.close_reason || '') + '). The entry stays on file.', Cancelled: 'Cancelled (' + (h.close_reason || '') + '). It never affected stock.' }[h.status];
  const mats = g.materials.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>Material</th><th>Name / Type / Grade</th><th>Supplier / Company</th><th>GSM</th><th>Batch / Lot</th><th class="num">KG used</th><th class="num">KG / CBM</th><th>Stock</th></tr></thead><tbody>' +
    g.materials.map((m) => '<tr><td><b>' + esc(m.category) + '</b><div class="small muted mono">' + esc(m.rm_id) + '</div></td><td>' + esc(m.type_grade || m.material_name) + (m.type_grade && m.type_grade !== m.material_name ? '<div class="small muted">Master: ' + esc(m.material_name) + '</div>' : '') + '</td><td>' + prrText(m.supplier_name) + '</td><td>' + prrText(m.gsm) + '</td><td class="mono">' + prrText(m.batch_no) +
      '</td><td class="num">' + (m.kg_set ? '<b>' + rmQty(m.kg) + '</b>' : '<span class="muted">not entered</span>') + '</td><td class="num">' + prrRatio(m.per_cbm) + '</td><td>' + esc(m.posted_status) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">No material lines were recorded on this entry.</div>';
  $('#dr-b', ov).innerHTML = '<div class="banner ' + (h.status === 'Verified' ? 'ok' : h.status === 'Reversed' || h.status === 'Cancelled' ? 'crit' : 'warn') + '">' + esc(note) + '</div>' +
    '<div class="kv dr-kv wide3">' + [rmKv('Entry ID', '<span class="mono">' + esc(h.entry_id) + '</span>'), rmKv('Production Date', esc(fmtDate(h.production_date))), rmKv('Month · Week', esc(prrMonth(h.month)) + ' · W' + h.week_no + (h.week_year !== +String(h.production_date).slice(0, 4) ? ' (' + h.week_year + ')' : '')),
      rmKv('Production Line', esc(h.production_line)), rmKv('Shift', esc(h.shift)), rmKv('Resin', esc(h.resin_name)), rmKv('Flute', esc(h.flute)), rmKv('Block CBM', rmQty(h.block_cbm)), rmKv('Block Quantity', r.block_qty == null ? '' : rmQty(r.block_qty)), rmKv('Ready CBM', r.ready_cbm == null ? '' : rmQty(r.ready_cbm)),
      rmKv('Scrap %', r.scrap_pct == null ? '<span class="muted">' + (PRR.meta && PRR.meta.scrap.formula ? 'Needs a Ready CBM' : 'Definition not confirmed') + '</span>' : r.scrap_pct.toFixed(2) + '%'), rmKv('Production Purpose', esc(h.purpose)), rmKv('Internal Reference', esc(h.internal_ref)), rmKv('Remarks', esc(h.remarks)),
      rmKv('Entered By', esc(h.created_by) + ' <span class="muted small">' + fmtTs(h.created_at) + '</span>'), rmKv('Submitted By', h.submitted_by ? esc(h.submitted_by) + ' <span class="muted small">' + fmtTs(h.submitted_at) + '</span>' : ''), rmKv('Verified By', h.verified_by ? esc(h.verified_by) + ' <span class="muted small">' + fmtTs(h.verified_at) + '</span>' : ''),
      rmKv('Consumption Record', g.consumption ? '<span class="mono">' + esc(g.consumption.cons_id) + '</span> <span class="muted small">' + esc(g.consumption.status) + ' · in Material Consumption</span>' : ''),
      rmKv('Corrects', h.corrects_entry ? '<span class="mono">' + esc(h.corrects_entry) + '</span>' : ''), rmKv('Corrected By', g.corrected_by.length ? g.corrected_by.map((x) => '<span class="mono">' + esc(x) + '</span>').join(', ') : '')].join('') + '</div>' +
    '<div class="dr-act-row">' + acts.join('') + '</div>' +
    '<h3 class="rd-sub">Raw material used</h3>' + mats +
    '<div class="prr-sum">' + [['Resin', r.resin_kg], ['Hardener', r.hardener_kg], ['Colour', r.colour_kg], ['Glue', r.glue_kg], ['Paper', r.paper_kg]].map((x) => '<span>' + x[0] + ' <b>' + (x[1] == null ? '—' : rmQty(x[1])) + '</b></span>').join('') + '<span class="tot">Total RM <b>' + rmQty(r.total_rm_kg || 0) + ' KG</b></span></div>' +
    '<div class="prr-sum">' + [['Resin / CBM', r.resin_per_cbm], ['Glue / CBM', r.glue_per_cbm], ['Paper / CBM', r.paper_per_cbm], ['Total RM / CBM', r.total_per_cbm]].map((x) => '<span>' + x[0] + ' <b>' + (x[1] == null ? 'N/A' : rcn3(x[1])) + '</b></span>').join('') + '</div>' +
    '<h3 class="rd-sub">Linked Sales Orders' + (live && can('prod.resin.allocate') ? ' <button class="btn sm" id="ac-link">' + icon('edit') + 'Change links</button>' : '') + '</h3>' +
    (g.allocations.length ? '<ul class="plain">' + g.allocations.map((a) => '<li><span class="mono">' + esc(a.order_id) + '</span> ' + esc(a.customer_name) + (a.alloc_cbm > 0 ? ' · <b>' + rmQty(a.alloc_cbm) + '</b> CBM' : '') + '</li>').join('') + '</ul>' : '<div class="muted small">None linked. Sales Orders are optional; production for stock, samples or trials needs none.</div>') +
    '<h3 class="rd-sub">History</h3>' + rmAuditHtml(g.history);
  const run = async (fn, okMsg) => { try { await fn(); toast(okMsg); changed(); } catch (e) { toast(e.message || 'Failed', 'err'); } }, el = (x) => $('#' + x, ov);
  if (el('ac-edit')) el('ac-edit').onclick = () => { dr.close(); prrForm(g, onChanged); };
  if (el('ac-copy')) el('ac-copy').onclick = () => { dr.close(); prrForm(g, onChanged, { copy: true }); };
  if (el('ac-export')) el('ac-export').onclick = () => prrCsv('resin-entry-' + id, [PRR_COLS.filter((c) => c.csv).map((c) => c.label), PRR_COLS.filter((c) => c.csv).map((c) => c.csv(r))]);
  if (el('ac-submit')) el('ac-submit').onclick = () => run(() => api('prod.resin.submit', { entry_id: id, expected_version: ver }), 'Submitted for verification');
  if (el('ac-return')) el('ac-return').onclick = async () => { const rs = await askReason('Return to draft', 'The person who entered it can then edit it.', 'Return to draft'); if (rs) run(() => api('prod.resin.return', { entry_id: id, expected_version: ver, reason: rs }), 'Returned to draft'); };
  if (el('ac-cancel')) el('ac-cancel').onclick = async () => { const rs = await askReason('Cancel this entry', 'It stays on file as Cancelled and never affects stock.', 'Cancel entry', true); if (rs) run(() => api('prod.resin.cancel', { entry_id: id, expected_version: ver, reason: rs }), 'Entry cancelled'); };
  if (el('ac-verify')) el('ac-verify').onclick = async () => { if (await prrConfirmVerify(g)) run(() => api('prod.resin.verify', { entry_id: id, expected_version: ver }), 'Verified and posted to stock'); };
  if (el('ac-reverse')) el('ac-reverse').onclick = async () => { const rs = await askReason('Reverse this verified entry', 'The material goes back to the Resin department’s stock through an audited reversal, and leaves the Material Consumption report. The entry stays on file. Use “Copy as a correction” afterwards to enter the right figures.', 'Reverse', true); if (rs) run(() => api('prod.resin.reverse', { entry_id: id, expected_version: ver, reason: rs }), 'Reversed'); };
  if (el('ac-link')) el('ac-link').onclick = () => prrLinkDialog(g, changed);
}
/** Sales Order links can be set or changed at any time, including after verification. They never touch stock. */
async function prrLinkDialog(g, done) {
  let orders = []; try { orders = (await api('rm.sales.orders', {})).orders; } catch (e) { toast(e.message, 'err'); return; }
  const st = { al: g.allocations.map((a) => ({ order_id: a.order_id, alloc_cbm: a.alloc_cbm || '' })) };
  const m = openModal('<div class="dialog-h"><h2>Sales Orders linked to ' + esc(g.entry.entry_id) + '</h2><div class="small muted">Optional. Linking never changes stock or the production purpose. Allocated CBM is optional.</div></div><div class="dialog-b stack"><div id="lk-sec"></div>' +
    '<div class="f" data-field="reason"><label for="lk-r">Reason <span class="req">*</span></label><input id="lk-r" maxlength="200" autocomplete="off" placeholder="e.g. Order confirmed"><div class="err"></div></div><div class="banner crit" id="lk-sum" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lk-save">Save links</button></div>', { wide: true });
  const sec = $('#lk-sec', m.el); const draw = () => { sec.innerHTML = prrAllocHtml(st.al, orders); prrAllocBind(sec, st.al, orders, draw); }; draw();
  $('#lk-save', m.el).onclick = async () => {
    try { await api('prod.resin.allocate', { entry_id: g.entry.entry_id, expected_version: g.entry.version, reason: $('#lk-r', m.el).value, allocations: st.al.map((a) => ({ order_id: a.order_id, alloc_cbm: a.alloc_cbm })) }); m.close(); toast('Sales Order links saved'); done(); }
    catch (e) { const loose = rmShowErrors(m.el, '#lk-sum', e.details, 'Please fix'); if (e.code !== 'VALIDATION' || loose.length) { const s = $('#lk-sum', m.el); s.hidden = false; s.innerHTML += '<div>' + esc(e.code === 'VALIDATION' ? loose.join(' ') : e.message) + '</div>'; } }
  };
}
function prrAllocHtml(al, orders) {
  const by = {}, taken = {}; orders.forEach((o) => { by[o.order_id] = o; }); al.forEach((a) => { taken[a.order_id] = 1; });
  const free = orders.filter((o) => !taken[o.order_id]);
  return '<div class="prr-alloc">' + (al.length ? '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>Sales Order</th><th>Customer / Models</th><th class="num">CBM from this run <span class="muted small">(optional)</span></th><th></th></tr></thead><tbody>' +
    al.map((a, i) => { const o = by[a.order_id]; return '<tr><td class="mono">' + esc(a.order_id) + '</td><td>' + (o ? esc(o.customer_name) + '<div class="small muted">' + esc(o.models.map((x) => x.model_name).join(', ')) + '</div>' : '<span class="muted">Order no longer in production</span>') + '</td><td class="num"><input class="num" inputmode="decimal" data-lp="allocations[' + i + '].alloc_cbm" data-al="' + i + '" value="' + esc(a.alloc_cbm) + '" aria-label="CBM"></td><td class="act"><button class="btn sm" data-alrm="' + i + '" aria-label="Remove link">' + icon('trash') + '</button></td></tr>'; }).join('') + '</tbody></table></div>' : '<div class="muted small">No Sales Order linked. This is fine: a link can be added now or later.</div>') +
    '<div class="prr-addrow"><select id="al-pick" aria-label="Sales Order to link" data-lp="allocations">' + '<option value="">' + (free.length ? 'Link a Sales Order…' : 'No other orders in production') + '</option>' + free.map((o) => '<option value="' + esc(o.order_id) + '">' + esc(o.order_id + ' · ' + o.customer_name + ' · ' + o.models.map((x) => x.model_name).join(', ')) + '</option>').join('') + '</select><button class="btn sm" id="al-add">' + icon('plus') + 'Link</button></div></div>';
}
function prrAllocBind(sec, al, orders, redraw) {
  $('#al-add', sec).onclick = () => { const v = $('#al-pick', sec).value; if (v) { al.push({ order_id: v, alloc_cbm: '' }); redraw(); } };
  $$('[data-alrm]', sec).forEach((b) => b.onclick = () => { al.splice(+b.dataset.alrm, 1); redraw(); });
  $$('[data-al]', sec).forEach((x) => x.addEventListener('input', () => { if (al[+x.dataset.al]) al[+x.dataset.al].alloc_cbm = x.value; }));
}

/* ====================================================== entry form (new / edit draft / copy as correction) ====================================================== */
async function prrForm(existing, onDone, opts) {
  opts = opts || {};
  let meta, lots = [], orders = [];
  try { meta = await prrMeta(); lots = (await api('rm.stock.lots', { location: 'Floor:Resin' })).lots; } catch (e) { toast(e.message, 'err'); return; }
  if (can('rm.sales.orders')) { try { orders = (await api('rm.sales.orders', {})).orders; } catch (e) { orders = []; } }
  const E = existing ? existing.entry : null, R = existing ? existing.row : null, copy = !!opts.copy, editing = existing && !copy;
  const H = existing ? { production_date: copy ? meta.today : E.production_date, production_line: E.production_line, shift: E.shift, resin_rm_id: E.resin_rm_id, flute: E.flute, block_cbm: E.block_cbm, block_qty: R.block_qty == null ? '' : R.block_qty, ready_cbm: R.ready_cbm == null ? '' : R.ready_cbm, purpose: E.purpose, internal_ref: E.internal_ref, remarks: E.remarks } :
    { production_date: meta.today, production_line: '', shift: '', resin_rm_id: '', flute: '', block_cbm: '', block_qty: '', ready_cbm: '', purpose: '', internal_ref: '', remarks: '' };
  const st = { id: editing ? E.entry_id : '', version: editing ? E.version : undefined, corrects: copy ? E.entry_id : (existing ? E.corrects_entry : ''), saving: false,
    mats: existing ? existing.materials.map((m) => ({ category: m.category, rm_id: m.rm_id, type_grade: m.type_grade, supplier_name: m.supplier_name, supplier_id: m.supplier_id, gsm: m.gsm, lot_key: m.lot_key, batch_no: m.batch_no, kg: m.kg_set ? m.kg : '', sup_touched: true })) : [],
    al: existing ? existing.allocations.map((a) => ({ order_id: a.order_id, alloc_cbm: a.alloc_cbm || '' })) : [] };
  const masterOf = (cat, id) => (meta.materials[cat] || []).filter((x) => x.rm_id === id)[0];
  const lotsOf = (id) => lots.filter((l) => l.rm_id === id);
  const dr = prrDrawerShell(copy ? 'New correction entry' : editing ? 'Edit ' + E.entry_id : 'New Resin Entry', copy ? 'A new draft that corrects ' + E.entry_id + '. The original stays on file.' : 'Record what was actually produced and used. Saved as a draft first; only verification reduces stock.', true), ov = dr.el;
  const opt = (list) => list.map((x) => [x, x]);
  const resinSel = '<div class="f" data-field="resin_rm_id"><label for="pf-resin-sel">Resin <span class="req">*</span></label>' + rmSel('id="pf-resin-sel" data-f="resin_rm_id"', meta.materials.Resin.map((x) => [x.rm_id, x.grade]), H.resin_rm_id, 'Select resin…') + '<div class="err"></div></div>';
  $('#dr-b', ov).innerHTML = (copy ? '<div class="banner warn">Correcting <b class="mono">' + esc(E.entry_id) + '</b>' + (E.status === 'Verified' ? '. <b>Reverse that entry first</b>, otherwise this one will deduct the material a second time.' : '. Enter the right figures below.') + '</div>' : '') + '<div class="banner crit" id="pf-sum" hidden></div>' +
    '<div class="prr-sec"><h3>A · Production details</h3><div class="grid prr-grid">' +
    fld('Production Date', 'production_date', H.production_date, { type: 'date', req: 1, attrs: 'max="' + meta.today + '"' }) +
    '<div class="f"><label>Month · Week No. <span class="small muted">(automatic)</span></label><div class="prr-auto" id="pf-week">—</div></div>' +
    fld('Production Line', 'production_line', H.production_line, { type: 'select', options: meta.lines, req: 1 }) + fld('Shift', 'shift', H.shift, { type: 'select', options: meta.shifts, req: 1 }) + resinSel +
    fld('Flute', 'flute', H.flute, { max: 40, ph: 'e.g. E, B, EB', hint: 'Typed by hand; there is no fixed list.' }) +
    fld('Block CBM', 'block_cbm', H.block_cbm, { req: 1, inputmode: 'decimal', hint: 'Total block volume produced.' }) + fld('Block Quantity', 'block_qty', H.block_qty, { inputmode: 'decimal', hint: 'Leave blank if not applicable.' }) + fld('Ready CBM', 'ready_cbm', H.ready_cbm, { inputmode: 'decimal', hint: 'Leave blank if not applicable.' }) +
    '<div class="f"><label>Scrap % <span class="small muted">(calculated)</span></label><div class="prr-auto" id="pf-scrap">—</div></div>' +
    fld('Production Purpose', 'purpose', H.purpose, { type: 'select', options: meta.purposes, req: 1 }) + fld('Internal Reference', 'internal_ref', H.internal_ref, { max: 60, hint: 'For stock, sample or trial runs. Optional.' }) + fld('Remarks', 'remarks', H.remarks, { max: 500, cls: 'span2' }) + '</div></div>' +
    '<div class="prr-sec"><h3>B · Raw material used</h3><div class="small muted prr-note">Pick each material from the master list. The type, supplier and GSM are filled in and can be edited for this entry; editing never changes the master. A category you did not use stays empty: nothing is recorded for it, and a blank is never saved as zero.' + (can('rm.master.save') ? ' Something missing? Register it first in <a href="#rm/master">RM &amp; Supplier Master</a>.' : '') + '</div><div id="pf-mats"></div></div>' +
    '<div class="prr-sec"><h3>C · Sales Orders <span class="small muted">(optional)</span></h3><div id="pf-al"></div></div>' +
    '<div class="prr-sec"><h3>Calculated</h3><div id="pf-calc"></div></div>';
  $('#dr-f', ov).hidden = false; $('#dr-f', ov).innerHTML = '<button class="btn" id="pf-cancel">Cancel</button><span class="grow"></span><button class="btn" id="pf-save">Save Draft</button>' + (can('prod.resin.submit') ? '<button class="btn primary" id="pf-sub">Save &amp; Submit</button>' : '');
  $('#pf-cancel', ov).onclick = dr.close;

  /* ---- Section B: five material blocks ---- */
  function drawMats() {
    $('#pf-mats', ov).innerHTML = PRR_CATS.map((cat) => {
      const rows = st.mats.map((m, i) => ({ m, i })).filter((x) => x.m.category === cat), paper = cat === 'Paper', list = meta.materials[cat] || [];
      return '<div class="prr-cat" data-cat="' + cat + '"><div class="prr-cat-h"><b>' + cat + '</b><span class="grow"></span><button class="btn sm" data-add="' + cat + '"' + (list.length ? '' : ' disabled title="No active ' + cat + ' in the master"') + '>' + icon('plus') + 'Add ' + cat.toLowerCase() + '</button></div>' +
        (rows.length ? '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>Name (master)</th><th>' + (cat === 'Colour' ? 'Colour name' : 'Type / Grade') + '</th><th>' + (paper ? 'Company' : 'Supplier') + '</th>' + (paper ? '<th>GSM</th>' : '') + '<th>Batch / Lot in Resin dept.</th><th class="num">KG used</th><th></th></tr></thead><tbody>' + rows.map((x) => matRow(x.m, x.i, paper, list)).join('') + '</tbody></table></div>' : '<div class="muted small prr-none">Not used in this entry.' + (list.length ? '' : ' No active ' + cat.toLowerCase() + ' in the master.') + '</div>') + '</div>';
    }).join('');
    $$('[data-add]', ov).forEach((b) => b.onclick = () => { st.mats.push({ category: b.dataset.add, rm_id: '', type_grade: '', supplier_name: '', supplier_id: '', gsm: '', lot_key: '', batch_no: '', kg: '', sup_touched: false }); drawMats(); calc(); });
    $$('[data-mrm]', ov).forEach((b) => b.onclick = () => { st.mats.splice(+b.dataset.mrm, 1); drawMats(); calc(); });
    $$('[data-mk]', ov).forEach((x) => {
      const m = () => st.mats[+x.dataset.i], k = x.dataset.mk;
      x.addEventListener(x.tagName === 'SELECT' ? 'change' : 'input', () => {
        if (!m()) return;
        if (k === 'rm_id') { const mm = st.mats[+x.dataset.i], ms = masterOf(mm.category, x.value); mm.rm_id = x.value; mm.lot_key = ''; mm.batch_no = ''; mm.type_grade = ms ? ms.grade : ''; mm.supplier_name = ms && ms.suppliers[0] ? ms.suppliers[0].supplier_name : ''; mm.supplier_id = ms && ms.suppliers[0] ? ms.suppliers[0].supplier_id : ''; mm.gsm = ms ? ms.gsm : ''; mm.sup_touched = false; drawMats(); calc(); return; }
        if (k === 'lot_key') { const mm = m(), l = lots.filter((y) => y.lot_key === x.value)[0]; mm.lot_key = x.value; mm.batch_no = l ? l.batch_no : ''; if (l && l.supplier_name && !mm.sup_touched) { mm.supplier_name = l.supplier_name; mm.supplier_id = l.supplier_id || ''; } drawMats(); calc(); return; }
        if (k === 'supplier_name') { m().sup_touched = true; const ms = masterOf(m().category, m().rm_id), hit = ms ? ms.suppliers.filter((s) => s.supplier_name === x.value)[0] : null; m().supplier_id = hit ? hit.supplier_id : ''; }
        m()[k] = x.value; calc();
      });
    });
  }
  function matRow(m, i, paper, list) {
    const ms = masterOf(m.category, m.rm_id), ml = m.rm_id ? lotsOf(m.rm_id) : [], cur = ml.filter((l) => l.lot_key === m.lot_key)[0], gone = m.lot_key && !cur;
    const lotOpts = ml.map((l) => [l.lot_key, l.batch_no + ' · ' + (l.supplier_name || 'supplier n/a') + ' · holds ' + rmQty(l.qty) + ' ' + l.unit]).concat(gone ? [[m.lot_key, (m.batch_no || m.lot_key) + ' · no longer held by the department']] : []);
    return '<tr><td>' + rmSel('data-lp="materials[' + i + '].rm_id" data-i="' + i + '" data-mk="rm_id"', list.map((x) => [x.rm_id, x.grade]), m.rm_id, 'Select…') + (m.rm_id ? '<div class="small muted mono">Code ' + esc(m.rm_id) + '</div>' : '') + '</td>' +
      '<td><input data-lp="materials[' + i + '].type_grade" data-i="' + i + '" data-mk="type_grade" value="' + esc(m.type_grade) + '" maxlength="120" aria-label="Type or grade"></td>' +
      '<td><input data-lp="materials[' + i + '].supplier_name" data-i="' + i + '" data-mk="supplier_name" value="' + esc(m.supplier_name) + '" maxlength="120" list="dl-s' + i + '" aria-label="Supplier or company"><datalist id="dl-s' + i + '">' + (ms ? ms.suppliers.map((s) => '<option value="' + esc(s.supplier_name) + '">').join('') : '') + '</datalist></td>' +
      (paper ? '<td><input data-lp="materials[' + i + '].gsm" data-i="' + i + '" data-mk="gsm" value="' + esc(m.gsm) + '" size="5" maxlength="8" inputmode="decimal" aria-label="GSM"></td>' : '') +
      '<td>' + rmSel('data-lp="materials[' + i + '].lot_key" data-i="' + i + '" data-mk="lot_key"', lotOpts, m.lot_key, !m.rm_id ? 'Choose the material first' : ml.length ? 'Select batch…' : 'None held by Resin dept.') + (cur ? '<div class="small muted">Available <b>' + rmQty(cur.qty) + '</b> ' + esc(cur.unit) + '</div>' : '') + '</td>' +
      '<td class="num"><input class="num" inputmode="decimal" data-lp="materials[' + i + '].kg" data-i="' + i + '" data-mk="kg" value="' + esc(m.kg) + '" aria-label="KG used" placeholder="KG"></td><td class="act"><button class="btn sm" data-mrm="' + i + '" aria-label="Remove line">' + icon('trash') + '</button></td></tr>';
  }

  /* ---- Section C ---- */
  function drawAl() {
    const box = $('#pf-al', ov);
    if (!can('rm.sales.orders')) { box.innerHTML = st.al.length ? '<div class="small muted">' + st.al.length + ' Sales Order link' + (st.al.length > 1 ? 's' : '') + ' kept as saved.</div>' : '<div class="muted small">Your role cannot link Sales Orders; production for stock, samples or trials needs none.</div>'; return; }
    box.innerHTML = prrAllocHtml(st.al, orders) + (val(ov, 'purpose') === 'Order' && !st.al.length ? '<div class="small muted prr-note">Purpose is “Order”. You can link the Sales Orders now or later; it is not required to save.</div>' : '');
    prrAllocBind(box, st.al, orders, () => { drawAl(); });
  }

  /* ---- live calculations (the same arithmetic the server does) ---- */
  function calc() {
    const hd = val(ov, 'production_date'), iw = hd ? prrIso(hd) : null, block = prrNumOrNull(val(ov, 'block_cbm')), ready = prrNumOrNull(val(ov, 'ready_cbm'));
    $('#pf-week', ov).textContent = iw ? prrMonth(hd.slice(0, 7)) + ' · Week ' + iw.week + (iw.year !== +hd.slice(0, 4) ? ' (' + iw.year + ')' : '') : '—';
    let sc = 'Not defined yet: the formula is awaiting confirmation.';
    if (meta.scrap.formula === 'block_ready') sc = block > 0 && ready != null ? ((block - ready) / block * 100).toFixed(2) + '%' : 'Needs Block CBM and Ready CBM';
    $('#pf-scrap', ov).textContent = sc; $('#pf-scrap', ov).classList.toggle('muted', !(meta.scrap.formula === 'block_ready' && block > 0 && ready != null));
    const kg = {}, any = {}; PRR_CATS.forEach((c) => { kg[c] = 0; any[c] = false; });
    st.mats.forEach((m) => { const v = prrNumOrNull(m.kg); if (v != null && v >= 0) { kg[m.category] += v; any[m.category] = true; } });
    const tot = PRR_CATS.reduce((s, c) => s + kg[c], 0), per = (c) => (any[c] && block > 0 ? rcn3(kg[c] / block) : 'N/A');
    const warn = ready != null && block != null && ready > block ? '<div class="banner warn">Ready CBM is more than Block CBM. Check both figures; you can still save.</div>' : '';
    $('#pf-calc', ov).innerHTML = warn + '<div class="prr-sum">' + PRR_CATS.map((c) => '<span>' + c + ' KG <b>' + (any[c] ? rmQty(Math.round(kg[c] * 1000) / 1000) : '—') + '</b></span>').join('') + '<span class="tot">Total RM KG <b>' + rmQty(Math.round(tot * 1000) / 1000) + '</b></span></div>' +
      '<div class="prr-sum"><span>Resin / CBM <b>' + per('Resin') + '</b></span><span>Glue / CBM <b>' + per('Glue') + '</b></span><span>Paper / CBM <b>' + per('Paper') + '</b></span><span>Total RM / CBM <b>' + (block > 0 && PRR_CATS.some((c) => any[c]) ? rcn3(tot / block) : 'N/A') + '</b></span></div>' +
      '<div class="small muted">Per CBM = KG used ÷ Block CBM. Shown as N/A when there is no Block CBM or none of that material was used: never a division by zero, never a made-up zero.</div>';
  }
  ['production_date', 'block_cbm', 'ready_cbm'].forEach((k) => $('[data-f="' + k + '"]', ov).addEventListener('input', calc));
  $('[data-f="purpose"]', ov).addEventListener('change', drawAl);

  /* ---- save: the draft is always saved first, then (optionally) submitted, so a submit problem never loses what was typed ---- */
  const payload = (submit) => {
    const header = {}; ['production_date', 'production_line', 'shift', 'resin_rm_id', 'flute', 'block_cbm', 'block_qty', 'ready_cbm', 'purpose', 'internal_ref', 'remarks'].forEach((k) => { header[k] = val(ov, k); }); if (st.corrects) header.corrects_entry = st.corrects;
    return { request_id: uid(), entry_id: st.id || undefined, expected_version: st.id ? st.version : undefined, header: header, submit: false,
      materials: st.mats.map((m) => ({ category: m.category, rm_id: m.rm_id, supplier_id: m.supplier_id, supplier_name: m.supplier_name, type_grade: m.type_grade, gsm: m.category === 'Paper' ? m.gsm : '', lot_key: m.lot_key, kg: m.kg })),
      allocations: st.al.map((a) => ({ order_id: a.order_id, alloc_cbm: a.alloc_cbm })) };
  };
  const showErr = (err) => {
    const s = $('#pf-sum', ov);
    if (err.code === 'VALIDATION') { const loose = rmShowErrors(ov, '#pf-sum', err.details, 'Please fix'); if (loose.length) { s.hidden = false; s.innerHTML += '<div>' + esc(loose.join(' ')) + '</div>'; } } else { s.hidden = false; s.textContent = err.message; }
    const first = $('.f.bad, .bad', ov); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  const save = async (submit) => {
    if (st.saving) return; st.saving = true; const btns = [$('#pf-save', ov), $('#pf-sub', ov)].filter(Boolean); btns.forEach((b) => { b.disabled = true; });
    let saved;
    try { saved = await api('prod.resin.save', payload()); st.id = saved.entry_id; st.version = saved.version; }
    catch (err) { st.saving = false; btns.forEach((b) => { b.disabled = false; }); showErr(err); return; }
    if (submit) {
      try { await api('prod.resin.submit', { entry_id: st.id, expected_version: st.version }); }
      catch (err) { st.saving = false; btns.forEach((b) => { b.disabled = false; }); st.version = (await api('prod.resin.get', { entry_id: st.id }).then((g) => g.entry.version, () => st.version)); showErr(err); const s = $('#pf-sum', ov); s.hidden = false; s.insertAdjacentHTML('afterbegin', '<div><b>Saved as draft ' + esc(st.id) + '</b>, but it could not be submitted yet:</div>'); return; }
    }
    dr.close(); toast(submit ? 'Saved and submitted (' + st.id + ')' : 'Draft saved (' + st.id + ')'); PRR.open = st.id; onDone();
  };
  $('#pf-save', ov).onclick = () => save(false); if ($('#pf-sub', ov)) $('#pf-sub', ov).onclick = () => save(true);
  drawMats(); drawAl(); calc();
}
