'use strict';
/* ---------- Production & Reports › Resin Production (route #prod/resin; formerly Daily Resin Report) ----------
   Actual daily resin production plus the raw material it used. Opening, filtering and exporting never write; only Verify (and Reverse) move stock, on the server,
   through the same posting as Material Consumption. */
const PRR = { cols: null, hl: '', tab: 'today', date: '', start: '', end: '', f: {}, q: '', tbl: { sort: 'date', dir: 'desc' }, data: null, meta: null, open: '' };
const PRR_CATS = ['Resin', 'Hardener', 'Colour', 'Glue', 'Paper'];
const PRR_PILL = { Draft: '', Submitted: 'warn', Verified: 'ok', Reversed: 'crit', Cancelled: 'crit' };
Object.assign(RM_ACT, { RES_CREATE: 'Production entry created', RES_UPDATE: 'Draft edited', RES_FIELD: 'Changed', RES_SUBMIT: 'Submitted for verification', RES_RETURN: 'Returned to draft', RES_CANCEL: 'Cancelled', RES_VERIFY: 'Verified and posted to stock', RES_REVERSE: 'Reversed', RES_ALLOCATE: 'Sales Order links changed', PROD_LINES_CHANGE: 'Production lines changed', SCRAP_DEFINITION_CHANGE: 'Scrap % definition changed' });
ICONS.prod = '<path d="M3 21h18M5 21V9l5 3V9l5 3V5h4v16"/>';
(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'prod', label: 'Production & Reports', icon: 'prod', requires: 'prod.resin.report', home: '#prod/resin', items: [
  ['soon', 'Production Dashboard'], ['#prod/resin', 'Resin Production'], ['soon', 'Daily Cutting Report'], ['soon', 'Packing Report'], ['soon', 'Dispatch Report']] });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  if (h === 'prod/resin/new') return { nav: 'prod/resin', crumb: 'Production & Reports › Resin Production › New Resin Entry', run: async () => {   // deep link used by the RM Dashboard: the same Resin page, with the one existing entry form opened
    if (!can('prod.resin.report')) { pg.innerHTML = pageHead('Resin Production', '') + '<div class="banner warn">Your role cannot open Production reports.</div>'; return; }
    await pageProdResin(pg); history.replaceState(null, '', '#prod/resin');
    const b = $('#pr-new', pg); if (b) b.click(); else toast('You can view Resin Production but not create entries.', 'err'); } };
  if (h !== 'prod/resin') return null;
  return { nav: 'prod/resin', crumb: 'Production & Reports › Resin Production', run: () => (can('prod.resin.report') ? pageProdResin(pg) : (pg.innerHTML = pageHead('Resin Production', '') + '<div class="banner warn">Your role cannot open Production reports.</div>')) };
});

const prrPill = (s) => '<span class="pill ' + (PRR_PILL[s] || '') + '">' + esc(s) + '</span>';
const prrNum = (n) => (n == null ? '<span class="muted" title="Not entered">—</span>' : prr2(n));
const prrCnt = (n) => (n == null ? '<span class="muted" title="Not entered">—</span>' : prrInt(n));
const prrRatio = (n) => (n == null ? '<span class="muted" title="Not applicable: no material of this kind, or no Block CBM">N/A</span>' : prr2(n));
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
  { key: 'hardener_per_cbm', label: 'Hardener / CBM', num: 1, csv: (r) => r.hardener_per_cbm },
  { key: 'paper_per_cbm', label: 'Paper / CBM', num: 1, csv: (r) => r.paper_per_cbm },
  { key: 'purpose', label: 'Production Purpose', csv: (r) => r.purpose },
  { key: 'status', label: 'Entry Status', csv: (r) => r.status },
  { key: 'act', label: 'Actions', nosort: 1 }];
const prrText = (v) => (v ? esc(v) : '<span class="muted">—</span>');
const PRR_HTML = {
  entry_id: (r) => '<a href="#" class="lnk mono" data-a="view" data-id="' + esc(r.entry_id) + '">' + esc(r.entry_id) + '</a>' + (r.internal_ref ? '<div class="small muted">' + esc(r.internal_ref) + '</div>' : ''),
  month: (r) => esc(prrMonth(r.month)), date: (r) => fmtDate(r.date), week_no: (r) => 'W' + r.week_no + (r.week_year && r.week_year !== +String(r.date).slice(0, 4) ? ' <span class="small muted">' + r.week_year + '</span>' : ''),
  line: (r) => esc(r.line), shift: (r) => esc(r.shift), resin: (r) => prrText(r.resin), flute: (r) => prrText(r.flute),
  block_cbm: (r) => prr2(r.block_cbm), block_qty: (r) => prrCnt(r.block_qty), ready_cbm: (r) => prrNum(r.ready_cbm),
  scrap_pct: (r) => (r.scrap_pct == null ? '<span class="muted" title="Needs a confirmed scrap definition and a Ready CBM">—</span>' : r.scrap_pct.toFixed(2) + '%'),
  resin_type: (r) => prrText(r.resin_type), resin_kg: (r) => prrNum(r.resin_kg), hardener_kg: (r) => prrNum(r.hardener_kg), colour: (r) => prrText(r.colour), colour_kg: (r) => prrNum(r.colour_kg),
  glue_supplier: (r) => prrText(r.glue_supplier), glue_kg: (r) => prrNum(r.glue_kg), paper_company: (r) => prrText(r.paper_company), paper_gsm: (r) => prrText(r.paper_gsm), paper_kg: (r) => prrNum(r.paper_kg),
  glue_per_cbm: (r) => prrRatio(r.glue_per_cbm), resin_per_cbm: (r) => prrRatio(r.resin_per_cbm), hardener_per_cbm: (r) => prrRatio(r.hardener_per_cbm), paper_per_cbm: (r) => prrRatio(r.paper_per_cbm), purpose: (r) => esc(r.purpose), status: (r) => prrPill(r.status),
  act: (r) => {
    const own = r.created_by && S.user && r.created_by === S.user.name, b = (a, label, ic, extra) => '<button class="btn sm' + ((extra && extra.cls) || '') + '" data-a="' + a + '" data-id="' + esc(r.entry_id) + '"' + ((extra && extra.attr) || '') + '>' + (ic ? icon(ic) : '') + label + '</button>';
    return '<div class="prr-acts">' + b('view', 'View', 'eye') + (r.status === 'Draft' && can('prod.resin.save') ? b('edit', 'Edit', 'edit') : '') + (r.status === 'Draft' && can('prod.resin.submit') ? b('submit', 'Submit', '', { cls: '' }) : '') +
      (r.status === 'Submitted' && can('prod.resin.verify') ? b('verify', 'Verify / Post', '', { cls: ' primary', attr: own ? ' disabled title="A different person must verify"' : '' }) : '') + b('export', 'Export', '') + '</div>';
  }
};
PRR_COLS.forEach((c) => { c.html = PRR_HTML[c.key]; if (c.csv) c.sortVal = (r) => { const v = c.csv(r); return v == null ? (c.num ? -1 : '') : v; }; });

async function prrMeta(force) { if (!PRR.meta || force) PRR.meta = await api('prod.resin.meta'); return PRR.meta; }

/* ====================================================== the Resin Production page ====================================================== */
const prr2 = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const prrInt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const PRR_DEFAULT = ['entry_id', 'date', 'line', 'shift', 'resin_type', 'flute', 'purpose', 'block_qty', 'block_cbm', 'ready_cbm', 'resin_kg', 'hardener_kg', 'glue_kg', 'paper_kg', 'status', 'act'];
const PRR_COUNTED = { Submitted: 1, Verified: 1 };   // a Draft is never confirmed production; Cancelled and Reversed are out
const prrCols = () => {
  const on = PRR.cols || PRR_DEFAULT, by = {}; PRR_COLS.forEach((c) => { by[c.key] = c; });
  const lead = PRR_DEFAULT.filter((k) => on.indexOf(k) >= 0 && k !== 'act'), rest = PRR_COLS.filter((c) => c.key !== 'act' && on.indexOf(c.key) >= 0 && PRR_DEFAULT.indexOf(c.key) < 0).map((c) => c.key);
  return lead.concat(rest).concat(['act']).map((k) => by[k]);
};
/** Confirmed totals, computed from the rows in view. Ratios are total KG ÷ the Block CBM of the entries that used that material (never an average of entry ratios). */
function prrAgg(rows) {
  const A = { entries: 0, drafts: 0, submitted: 0, block_cbm: 0, blocks: 0, blocks_n: 0, ready: 0, ready_n: 0, kg: {}, used: {}, den: {} };
  PRR_CATS.forEach((c) => { A.kg[c] = 0; A.used[c] = 0; A.den[c] = 0; });
  rows.forEach((r) => {
    if (r.status === 'Draft') { A.drafts++; return; }
    if (!PRR_COUNTED[r.status]) return;
    A.entries++; if (r.status === 'Submitted') A.submitted++;
    A.block_cbm += Number(r.block_cbm) || 0;
    if (r.block_qty != null) { A.blocks += Number(r.block_qty) || 0; A.blocks_n++; }
    if (r.ready_cbm != null) { A.ready += Number(r.ready_cbm) || 0; A.ready_n++; }
    PRR_CATS.forEach((c) => { const v = r[c.toLowerCase() + '_kg']; if (v != null) { A.kg[c] += Number(v) || 0; if (Number(v) > 0) { A.used[c]++; A.den[c] += Number(r.block_cbm) || 0; } } });
  });
  A.total = ['Resin', 'Hardener', 'Glue', 'Paper'].reduce((s, c) => s + A.kg[c], 0);   // Total RM KG = Resin + Hardener + Glue + Paper
  A.per = {}; PRR_CATS.forEach((c) => { A.per[c] = A.used[c] && A.den[c] > 0 ? A.kg[c] / A.den[c] : null; });
  return A;
}
const PRR_CAT_ICON = { Resin: 'rs', Hardener: 'hd', Colour: 'cl', Glue: 'gl', Paper: 'pp' };

async function pageProdResin(root) {
  let meta; try { meta = await prrMeta(true); } catch (e) { root.innerHTML = pageHead('Resin Production', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const today = meta.today || rcnToday(); if (!PRR.date) PRR.date = today; if (!PRR.start) { PRR.end = today; PRR.start = rcnAdd(today, -6); }
  root.innerHTML = pageHead('Resin Production', 'Block-wise production, raw material consumption and reports.',
    (can('prod.resin.save') ? '<button class="btn primary" id="pr-new">' + icon('plus') + 'New Resin Entry</button>' : '') +
    '<div class="prr-menu"><button class="btn" id="pr-exp" aria-haspopup="true" aria-expanded="false">Export ▾</button><div class="prr-menu-l" id="pr-exp-m" hidden>' +
    '<button data-x="xlsx">Excel (.xlsx)</button><button data-x="csv">CSV</button><button disabled title="PDF reports are not available yet">PDF report (not available yet)</button></div></div>' +
    (can('prod.resin.settings') ? '<button class="btn" id="pr-set">Settings</button>' : '')) + '<div id="pr-body" class="loading">Loading…</div>';
  const body = $('#pr-body', root); let seq = 0;
  if ($('#pr-new', root)) $('#pr-new', root).onclick = () => prrForm(null, () => load(true));   // the only way the entry form opens from this page
  const menu = $('#pr-exp-m', root), tog = $('#pr-exp', root);
  tog.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; tog.setAttribute('aria-expanded', String(!menu.hidden)); };
  $$('[data-x]', menu).forEach((b) => b.onclick = () => { menu.hidden = true; tog.setAttribute('aria-expanded', 'false'); prrExportReport(b.dataset.x); });
  const away = () => { if (!root.contains(menu)) { document.removeEventListener('click', away); return; } menu.hidden = true; tog.setAttribute('aria-expanded', 'false'); }; document.addEventListener('click', away);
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
    if (PRR.open) { const id = PRR.open; PRR.open = ''; prrView(id, () => load(true)); }   // only set by View / Edit links from other screens and the register
  }
  function draw(d, rebuild) {
    body.className = '';
    if (!$('#pr-kpis', root) || rebuild) {
      const tab = (k, l) => '<button data-t="' + k + '" class="' + (PRR.tab === k ? 'on' : '') + '">' + l + '</button>';
      body.innerHTML = '<div class="panel prr-date"><div class="pb cn-period"><div class="seg" id="pr-tabs">' + tab('today', 'Today') + tab('yesterday', 'Yesterday') + tab('weekly', 'This Week') + tab('monthly', 'This Month') + tab('custom', 'Custom Range') + '</div>' +
        '<div class="cn-nav" id="pr-nav"><button class="btn sm" id="pr-prev" aria-label="Previous period">‹ Previous</button><span id="pr-pick"></span><button class="btn sm" id="pr-next" aria-label="Next period">Next ›</button></div><div class="cn-range" id="pr-range"></div></div><div id="pr-state"></div></div>' +
        '<div class="panel prr-fp"><div class="ph"><h3>Production Filters</h3><button class="btn sm" id="pf-clear">Clear Filters</button></div><div class="pb"><div class="prr-fgrid" id="pr-filters"></div></div></div><div id="pr-kpis"></div>';
      bindPeriod();
    }
    if (!d) return;
    drawPicker(); $('#pr-range', root).innerHTML = '<b>' + esc(rcnRangeLabel(d.period.start, d.period.end)) + '</b> <span class="muted small">' + d.period.days + ' day' + (d.period.days > 1 ? 's' : '') + (d.period.mode === 'weekly' ? ' · ISO week ' + (prrIso(d.period.start) || {}).week : '') + '</span>';
    const st = [], A = prrAgg(d.rows);
    if (d.period.incomplete) st.push('<div class="banner"><span><b>This period is not finished.</b> Totals will grow as more entries are recorded.</span></div>');
    if (A.drafts) st.push('<div class="banner"><span><b>' + A.drafts + ' draft entr' + (A.drafts === 1 ? 'y is' : 'ies are') + ' not counted.</b> Drafts are not confirmed production and have not reduced stock.</span></div>');
    if (A.submitted) st.push('<div class="banner warn"><span><b>' + A.submitted + ' of the ' + A.entries + ' counted entr' + (A.entries === 1 ? 'y is' : 'ies are') + ' Submitted</b> and waiting for verification. Stock reduces only when an entry is verified.</span></div>');
    if (d.closed_entries) st.push('<div class="banner"><span>' + d.closed_entries + ' cancelled or reversed entr' + (d.closed_entries === 1 ? 'y is' : 'ies are') + ' left out of the totals. Filter Entry Status to see ' + (d.closed_entries === 1 ? 'it' : 'them') + '.</span></div>');
    if (!d.scrap_formula) st.push('<div class="banner"><span><b>Scrap % is not calculated yet.</b> Its definition has to be confirmed first' + (isAdmin() ? ' (Settings).' : ' by an Admin.') + ' Nothing is assumed.</span></div>');
    $('#pr-state', root).innerHTML = st.join('');
    drawFilters(d); drawKpis(d, A);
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
      '<div class="f"><label for="pf-st">Entry Status</label>' + rmSel('id="pf-st" data-pf="status"', [['', 'All Entries']].concat(o.statuses.map((x) => [x, x])), F.status || '', false) + '</div>';
    $$('[data-pf]', root).forEach((s) => s.onchange = () => { PRR.f[s.dataset.pf] = s.value; load(); });
    $('#pf-clear', root).onclick = () => { PRR.f = {}; PRR.q = ''; load(true); };
  }
  function drawKpis(d, A) {
    const card = (label, v, unit, note, ic) => '<div class="kcard prr-k"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div><small class="muted">' + (note || '&nbsp;') + '</small></div>';
    const none = A.entries === 0;
    const mat = (c) => { const has = A.used[c] > 0, v = has || none ? prr2(A.kg[c]) : null;
      return '<div class="prr-mc prr-mc-' + c.toLowerCase() + '"><span class="dl">' + c + '</span>' + (v == null ? '<div class="dq"><b class="muted" title="No ' + c.toLowerCase() + ' was recorded on the counted entries. That is not the same as zero.">Not recorded</b></div>' : '<div class="dq"><b>' + v + '</b> <span>KG</span></div>') +
        '<small class="muted">' + (has ? A.used[c] + ' of ' + A.entries + ' entr' + (A.entries === 1 ? 'y' : 'ies') : none ? 'No entries' : 'No record') + '</small></div>'; };
    const per = (c) => { const v = A.per[c]; return '<div class="prr-pc"><span class="dl">' + c + ' KG / CBM</span><div class="dq"><b>' + (v == null ? 'N/A' : prr2(v)) + '</b>' + (v == null ? '' : ' <span>KG/CBM</span>') + '</div><small class="muted">' +
      (v == null ? (A.kg[c] > 0 ? 'No Block CBM recorded' : A.used[c] ? 'No Block CBM recorded' : 'No ' + c.toLowerCase() + ' used') : 'over ' + prr2(A.den[c]) + ' CBM') + '</small></div>'; };
    $('#pr-kpis', root).innerHTML = '<div class="kgrid prr-k4">' +
      card('Production Entries', prrInt(A.entries), '', A.drafts ? A.drafts + ' draft' + (A.drafts === 1 ? '' : 's') + ' not counted' : 'Submitted and Verified') +
      card('Total Block Production', prr2(A.block_cbm), 'CBM', A.blocks_n ? prrInt(A.blocks) + ' block' + (A.blocks === 1 ? '' : 's') + (A.blocks_n < A.entries ? ' · ' + A.blocks_n + ' of ' + A.entries + ' entries stated it' : '') : 'Block count not recorded') +
      card('Total Ready Production', A.ready_n ? prr2(A.ready) : 'N/A', A.ready_n ? 'CBM' : '', A.ready_n ? A.ready_n + ' of ' + A.entries + ' entries stated it' : 'Ready CBM not entered') +
      card('Total Raw Material Consumption', prr2(A.total), 'KG', 'Resin, Hardener, Colour, Glue and Paper') + '</div>' +
      '<div class="prr-two"><div class="panel"><div class="ph"><h3>Raw Material Consumption</h3><span class="muted small">KG, counted entries</span></div><div class="pb"><div class="prr-mgrid" id="pr-mat">' + PRR_CATS.map(mat).join('') + '</div></div></div>' +
      '<div class="panel"><div class="ph"><h3>Material Consumption per CBM</h3><span class="muted small">Total KG ÷ Block CBM</span></div><div class="pb"><div class="prr-mgrid" id="pr-per">' + PRR_CATS.map(per).join('') + '</div>' +
      '<div class="small muted prr-note">Ratios use total KG ÷ the Block CBM of the entries that used that material, not an average of entry ratios. N/A means no material or no Block CBM.</div></div></div></div>' +
      '<div class="panel prr-regp"><div class="ph"><h3>Production Register</h3><span class="muted small" id="pr-count"></span></div><div class="pb"><div class="toolbar"><div class="f wide"><label for="pr-q">Search</label><input id="pr-q" type="search" placeholder="Entry ID, line, resin, flute, supplier…" value="' + esc(PRR.q) + '" autocomplete="off"></div>' +
      '<div class="f"><label>&nbsp;</label><div class="prr-menu"><button class="btn" id="pr-cols" aria-haspopup="true">Columns ▾</button><div class="prr-menu-l prr-colm" id="pr-cols-m" hidden></div></div></div></div><div id="pr-reg"></div></div></div>';
    $('#pr-q', root).oninput = debounce((e) => { PRR.q = e.target.value; PRR.tbl.page = 1; drawReg(); }, 150);
    drawColMenu(); drawReg();
  }
  function drawColMenu() {
    const m = $('#pr-cols-m', root), on = PRR.cols || PRR_DEFAULT;
    m.innerHTML = '<div class="prr-colh"><b>Show columns</b><button class="lnk" id="pc-reset" type="button">Default</button><button class="lnk" id="pc-all" type="button">All columns</button></div><div class="prr-colg">' +
      PRR_COLS.filter((c) => c.key !== 'act').map((c) => '<label><input type="checkbox" data-ck="' + c.key + '"' + (on.indexOf(c.key) >= 0 ? ' checked' : '') + '> ' + esc(c.label) + '</label>').join('') + '</div>';
    $('#pr-cols', root).onclick = (e) => { e.stopPropagation(); m.hidden = !m.hidden; };
    m.onclick = (e) => e.stopPropagation();
    $$('[data-ck]', m).forEach((x) => x.onchange = () => { const set = {}; $$('[data-ck]', m).forEach((y) => { if (y.checked) set[y.dataset.ck] = 1; }); PRR.cols = PRR_COLS.filter((c) => set[c.key] || c.key === 'act').map((c) => c.key); drawReg(); });
    $('#pc-reset', m).onclick = () => { PRR.cols = null; drawColMenu(); $('#pr-cols-m', root).hidden = false; drawReg(); };
    $('#pc-all', m).onclick = () => { PRR.cols = PRR_COLS.map((c) => c.key); drawColMenu(); $('#pr-cols-m', root).hidden = false; drawReg(); };
    document.addEventListener('click', function f() { if (!root.contains(m)) { document.removeEventListener('click', f); return; } m.hidden = true; });
  }
  const regRows = () => { const q = norm(PRR.q); return (PRR.data ? PRR.data.rows : []).filter((r) => !q || norm([r.entry_id, r.internal_ref, r.line, r.shift, r.resin, r.resin_type, r.flute, r.colour, r.glue_supplier, r.paper_company, r.paper_gsm, r.purpose, r.status, r.created_by].join(' ')).indexOf(q) >= 0); };
  PRR.visibleRows = regRows;
  function drawReg() {
    const rows = regRows(), box = $('#pr-reg', root), all = PRR.data.rows.length;
    $('#pr-count', root).textContent = rows.length + ' of ' + all + ' entr' + (all === 1 ? 'y' : 'ies');
    if (!all) { box.innerHTML = '<div class="empty prr-empty"><svg viewBox="0 0 64 64" width="56" height="56" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="10" y="22" width="30" height="26" rx="3"/><path d="M10 22l10-10h30l-10 10M50 12v26l-10 10"/><path d="M18 34h14M18 40h8"/></svg><b>No resin production entries in this view</b><span>0 entries · 0.00 CBM · ratios N/A for this period and these filters.</span>' +
      (can('prod.resin.save') ? '<button class="btn primary" id="pr-new2">' + icon('plus') + 'New Resin Entry</button>' : '') + '</div>';
      if ($('#pr-new2', box)) $('#pr-new2', box).onclick = () => prrForm(null, () => load(true));
      return;
    }
    const t = tableHtml(prrCols(), rows, { state: PRR.tbl, pageSize: 25, rowAttr: (r) => (PRR.hl === r.entry_id ? 'class="prr-hl"' : '') });
    box.innerHTML = t.total ? t.html.replace('<table class="t">', '<table class="t prr-t">').replace('<div class="tbl-wrap">', '<div class="tbl-wrap prr-wrap">') : '<div class="empty"><b>No entries match</b>Change the search.</div>';
    bindTable(box, PRR.tbl, drawReg);
    $$('[data-a]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); prrRowAction(b.dataset.a, b.dataset.id, () => load(true)); });
    if (PRR.hl) { const hl = $('.prr-hl', box); if (hl && hl.scrollIntoView) hl.scrollIntoView({ block: 'nearest' }); setTimeout(() => { PRR.hl = ''; $$('.prr-hl', box).forEach((x) => x.classList.remove('prr-hl')); }, 2500); }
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
function prrExportReport(kind) {
  const d = PRR.data; if (!d) return; const A = prrAgg(d.rows), rows = PRR.visibleRows ? PRR.visibleRows() : d.rows, F = d.filters, ft = Object.keys(F).filter((k) => F[k]).map((k) => k + ': ' + F[k]).join('; ') || 'None';
  const cols = PRR_COLS.filter((c) => c.csv), per = (c) => (A.per[c] == null ? 'N/A' : A.per[c]);
  const info = [['Resin Production'], ['Period', d.period.mode + ': ' + d.period.start + ' to ' + d.period.end], ['Filters', ft], ['Search', PRR.q || 'None'],
    ['Counted in totals', 'Submitted and Verified entries. Drafts (' + A.drafts + ') are not counted.'], ['Scrap % definition', d.scrap_formula ? 'Confirmed' : 'Not defined: Scrap % left blank'], [],
    ['Production entries', A.entries], ['Total Block CBM', A.block_cbm], ['Total blocks', A.blocks_n ? A.blocks : ''], ['Total Ready CBM', A.ready_n ? A.ready : 'N/A'], ['Resin KG', A.kg.Resin], ['Hardener KG', A.kg.Hardener], ['Colour KG', A.kg.Colour], ['Glue KG', A.kg.Glue], ['Paper KG', A.kg.Paper], ['Total RM KG', A.total],
    ['Resin KG / CBM', per('Resin')], ['Hardener KG / CBM', per('Hardener')], ['Glue KG / CBM', per('Glue')], ['Paper KG / CBM', per('Paper')], ['Colour KG / CBM', per('Colour')]];
  if (kind === 'xlsx') {
    const H = (a) => a.map((v) => ({ v, s: 1 })), cell = (c, r) => { const v = c.csv(r); if (v == null || v === '') return ''; return c.num && typeof v === 'number' ? { v, s: c.key === 'block_qty' ? 3 : 5 } : v; };
    const sum = info.map((r) => (r.length === 1 ? [{ v: r[0], s: 4 }] : [r[0], typeof r[1] === 'number' ? { v: r[1], s: /entries|blocks/i.test(r[0]) ? 3 : 5 } : r[1]]));
    return fgsXlsx('resin-production-' + d.period.start + (d.period.end !== d.period.start ? '_to_' + d.period.end : ''), [{ name: 'Summary', rows: sum, widths: [28, 60] }, { name: 'Production Register', rows: [H(cols.map((c) => c.label))].concat(rows.map((r) => cols.map((c) => cell(c, r)))), widths: cols.map((c) => Math.max(11, c.label.length + 2)) }]);
  }
  prrCsv('resin-production', info.concat([[]], [cols.map((c) => c.label)], rows.map((r) => cols.map((c) => c.csv(r)))));
}

/* ====================================================== settings ====================================================== */
function prrSettings(done) {
  const meta = PRR.meta, adm = isAdmin();
  const m = openModal('<div class="dialog-h"><h2>Resin Production settings</h2><div class="small muted">Production lines, and the Scrap % definition. Every change is audited with its reason.</div></div><div class="dialog-b stack" id="ps">' +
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
  document.documentElement.classList.add('prr-lock');   // the page behind the drawer does not scroll
  const api2 = { el: ov, dirty: null, close: () => { document.removeEventListener('keydown', key); ov.classList.remove('open'); setTimeout(() => { ov.remove(); if (!$('.drawer-ov')) document.documentElement.classList.remove('prr-lock'); }, 180); if (api2.onClose) api2.onClose(); },
    tryClose: async () => { if (api2.busy) return; if (api2.dirty && api2.dirty()) { api2.busy = true; const ok = await confirmDialog('Discard unsaved changes?', 'You have changes in this entry that have not been saved. Closing now loses them.', 'Discard changes', true); api2.busy = false; if (!ok) return; } api2.close(); } };
  const key = (e) => { if (e.key === 'Escape' && !$('.overlay')) api2.tryClose(); };
  document.addEventListener('keydown', key); $('#dr-x', ov).onclick = api2.tryClose;
  if (!wide) ov.addEventListener('mousedown', (e) => { if (e.target === ov) api2.tryClose(); });   // the entry form never closes by a stray click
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
    '<div class="prr-sum">' + [['Resin / CBM', r.resin_per_cbm], ['Hardener / CBM', r.hardener_per_cbm], ['Glue / CBM', r.glue_per_cbm], ['Paper / CBM', r.paper_per_cbm], ['Total RM / CBM', r.total_per_cbm]].map((x) => '<span>' + x[0] + ' <b>' + (x[1] == null ? 'N/A' : rcn3(x[1])) + '</b></span>').join('') + '</div>' +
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

/* ====================================================== entry form (new / edit draft / copy as correction) ======================================================
   One compact screen: Production Details, Production Output, Raw Material Consumption (Resin, Hardener, Paper, Glue side by side), Calculated (read-only, live), Remarks.
   Batches are no longer picked by hand: the server allocates them, oldest first, when the entry is submitted and verified. Colour lines, extra lines and Sales Order links
   that already exist on an old entry are kept exactly as recorded and are not shown here. */
const PRR_PURPOSE_LABEL = { 'Order': 'Customer Order', 'Replacement & Rework': 'Replacement' };
const PRR_PURPOSE_FORM = ['Order', 'Stock', 'Sample', 'Replacement & Rework'];
async function prrForm(existing, onDone, opts) {
  opts = opts || {};
  let meta;
  try { meta = await prrMeta(); } catch (e) { toast(e.message, 'err'); return; }
  const E = existing ? existing.entry : null, R = existing ? existing.row : null, copy = !!opts.copy, editing = existing && !copy;
  const H = existing ? { production_date: copy ? meta.today : E.production_date, production_line: E.production_line, shift: E.shift, resin_rm_id: E.resin_rm_id, flute: E.flute, block_cbm: E.block_cbm, block_qty: R.block_qty == null ? '' : R.block_qty, ready_cbm: R.ready_cbm == null ? '' : R.ready_cbm, purpose: E.purpose, internal_ref: E.internal_ref, remarks: E.remarks } :
    { production_date: meta.today, production_line: '', shift: '', resin_rm_id: '', flute: '', block_cbm: '', block_qty: '', ready_cbm: '', purpose: '', internal_ref: '', remarks: '' };
  const mats = meta.materials, byCat = { Resin: null, Hardener: null, Glue: null, Paper: null }, kept = [];
  (existing ? existing.materials : []).forEach((m) => { if (byCat[m.category] === null) byCat[m.category] = m; else kept.push(m); });   // Colour and any second line of a group stay as recorded
  const kgOf = (m) => (m && m.kg_set ? String(m.kg) : '');
  const supIn = (item, name) => (item ? item.suppliers : []).some((s) => s.supplier_name === name);
  const st = { id: editing ? E.entry_id : '', version: editing ? E.version : undefined, corrects: copy ? E.entry_id : (existing ? E.corrects_entry : ''), saving: false, map: [],
    resin_kg: kgOf(byCat.Resin), hard_kg: kgOf(byCat.Hardener), hard_rm: byCat.Hardener ? byCat.Hardener.rm_id : '',
    paper_co: byCat.Paper ? byCat.Paper.supplier_name : '', paper_gsm: byCat.Paper ? byCat.Paper.gsm : '', paper_kg: kgOf(byCat.Paper), paper_rm: byCat.Paper ? byCat.Paper.rm_id : '',
    glue_sup: byCat.Glue ? byCat.Glue.supplier_name : '', glue_kg: kgOf(byCat.Glue), glue_rm: byCat.Glue ? byCat.Glue.rm_id : '' };
  const paperCos = () => { const seen = {}, out = []; mats.Paper.forEach((i) => i.suppliers.forEach((s) => { if (!seen[s.supplier_name]) { seen[s.supplier_name] = 1; out.push(s.supplier_name); } })); if (st.paper_co && !seen[st.paper_co]) out.push(st.paper_co); return out; };
  const glueSups = () => { const seen = {}, out = []; mats.Glue.forEach((i) => i.suppliers.forEach((s) => { if (!seen[s.supplier_name]) { seen[s.supplier_name] = 1; out.push(s.supplier_name); } })); if (st.glue_sup && !seen[st.glue_sup]) out.push(st.glue_sup); return out; };
  const paperItem = (co, gsm) => { const c = mats.Paper.filter((i) => supIn(i, co)); return c.filter((i) => String(i.gsm) === String(gsm))[0] || c[0] || null; };
  const hardRm = () => st.hard_rm || (mats.Hardener.length === 1 ? mats.Hardener[0].rm_id : '');
  const dr = prrDrawerShell(copy ? 'New correction entry' : editing ? 'Edit Resin Production Entry' : 'New Resin Production Entry', copy ? 'A new draft that corrects ' + E.entry_id + '. The original stays on file.' : 'Record resin production and raw material consumption.', true), ov = dr.el;
  ov.classList.add('prr-entry');
  const purposes = PRR_PURPOSE_FORM.concat(H.purpose && PRR_PURPOSE_FORM.indexOf(H.purpose) < 0 ? [H.purpose] : []).map((x) => [x, PRR_PURPOSE_LABEL[x] || x]);
  const cardH = (ic, t, extra) => '<div class="prr-ch">' + icon(ic) + '<h3>' + t + '</h3>' + (extra || '') + '</div>';
  const unit = (inner, u) => '<div class="prr-ug">' + inner + '<span class="prr-u">' + u + '</span></div>';
  const resinSel = (id) => rmSel('id="' + id + '" data-resin="1"', mats.Resin.map((x) => [x.rm_id, x.grade]), st.resin_rm || H.resin_rm_id, 'Select…');
  st.resin_rm = H.resin_rm_id;
  const keptNote = kept.length || (existing && existing.allocations.length) ? '<div class="prr-kept small muted">' + (kept.length ? kept.length + ' other material line' + (kept.length > 1 ? 's' : '') + ' on this entry (' + esc(kept.map((m) => m.category + (m.kg_set ? ' ' + rmQty(m.kg) + ' KG' : '')).join(', ')) + ') are kept exactly as recorded. ' : '') + (existing && existing.allocations.length ? 'Sales Order links are kept as saved.' : '') + '</div>' : '';
  $('#dr-b', ov).innerHTML = (copy ? '<div class="banner warn">Correcting <b class="mono">' + esc(E.entry_id) + '</b>' + (E.status === 'Verified' ? '. <b>Reverse that entry first</b>, otherwise this one will deduct the material a second time.' : '. Enter the right figures below.') + '</div>' : '') + '<div class="banner crit" id="pf-sum" hidden></div>' +
    '<div class="prr-pill-row"><span class="prr-draft">' + icon('edit') + 'Draft</span></div>' +
    '<section class="prr-card">' + cardH('clip', 'Production Details') + '<div class="prr-row prr-r6">' +
      fld('Production Date', 'production_date', H.production_date, { type: 'date', req: 1, attrs: 'max="' + meta.today + '"', hint: '<span id="pf-week"></span>' }) +
      fld('Shift', 'shift', H.shift, { type: 'select', options: meta.shifts, req: 1, blank: 'Select…' }) + fld('Production Line', 'production_line', H.production_line, { type: 'select', options: meta.lines, req: 1, blank: 'Select…' }) +
      '<div class="f" data-field="resin_rm_id"><label for="pf-resin-top">Resin Type <span class="req">*</span></label>' + resinSel('pf-resin-top') + '<div class="err"></div></div>' +
      fld('Flute', 'flute', H.flute, { max: 40, ph: 'e.g. B' }) + '<div class="f" data-field="purpose"><label for="f-purpose">Production Purpose <span class="req">*</span></label>' + rmSel('id="f-purpose" data-f="purpose"', purposes, H.purpose, 'Select…') + '<div class="err"></div></div>' + '</div></section>' +
    '<section class="prr-card">' + cardH('pack', 'Production Output') + '<div class="prr-row prr-r4">' +
      '<div class="f" data-field="block_cbm"><label for="f-block_cbm">Block CBM <span class="req">*</span></label>' + unit('<input id="f-block_cbm" data-f="block_cbm" inputmode="decimal" value="' + esc(H.block_cbm) + '">', 'CBM') + '<div class="err"></div></div>' +
      '<div class="f" data-field="block_qty"><label for="f-block_qty">Block Quantity</label>' + unit('<input id="f-block_qty" data-f="block_qty" inputmode="decimal" value="' + esc(H.block_qty) + '">', 'Nos') + '<div class="err"></div></div>' +
      '<div class="f" data-field="ready_cbm"><label for="f-ready_cbm">Ready CBM</label>' + unit('<input id="f-ready_cbm" data-f="ready_cbm" inputmode="decimal" value="' + esc(H.ready_cbm) + '">', 'CBM') + '<div class="err"></div></div>' +
      '<div class="prr-scrap"><span>Scrap %</span><b id="pf-scrap">—</b><small id="pf-scrap-n"></small></div></div></section>' +
    '<section class="prr-card">' + cardH('menu', 'Raw Material Consumption') + '<div class="tbl-wrap prr-rmw"><table class="prr-rm"><thead><tr><th colspan="2" class="g-resin">Resin</th><th class="g-hard">Hardener</th><th colspan="3" class="g-paper">Paper</th><th colspan="2" class="g-glue">Glue</th></tr>' +
      '<tr><th>Resin Type <span class="req">*</span></th><th>Resin (KG)</th><th>Hardener (KG)</th><th>Company <span class="req">*</span></th><th>GSM</th><th>Paper (KG)</th><th>Supplier <span class="req">*</span></th><th>Glue (KG)</th></tr></thead><tbody><tr>' +
      '<td data-grp="Resin">' + resinSel('pf-resin-rm') + '</td>' +
      '<td data-grp="Resin"><input class="num" inputmode="decimal" data-k="resin_kg" value="' + esc(st.resin_kg) + '" aria-label="Resin KG" data-lp="grp:Resin.kg"></td>' +
      '<td data-grp="Hardener"><input class="num" inputmode="decimal" data-k="hard_kg" value="' + esc(st.hard_kg) + '" aria-label="Hardener KG" data-lp="grp:Hardener.kg">' + (mats.Hardener.length > 1 ? rmSel('data-k="hard_rm" aria-label="Hardener" data-lp="grp:Hardener.rm_id" class="prr-mini"', mats.Hardener.map((x) => [x.rm_id, x.grade]), st.hard_rm, 'Which hardener…') : '') + '</td>' +
      '<td data-grp="Paper">' + rmSel('data-k="paper_co" aria-label="Paper company" data-lp="grp:Paper.supplier_name"', paperCos().map((x) => [x, x]), st.paper_co, 'Select…') + '</td>' +
      '<td data-grp="Paper"><input class="num prr-gsm" inputmode="decimal" data-k="paper_gsm" value="' + esc(st.paper_gsm) + '" aria-label="Paper GSM" data-lp="grp:Paper.gsm"></td>' +
      '<td data-grp="Paper"><input class="num" inputmode="decimal" data-k="paper_kg" value="' + esc(st.paper_kg) + '" aria-label="Paper KG" data-lp="grp:Paper.kg"></td>' +
      '<td data-grp="Glue">' + rmSel('data-k="glue_sup" aria-label="Glue supplier" data-lp="grp:Glue.supplier_name"', glueSups().map((x) => [x, x]), st.glue_sup, 'Select…') + '</td>' +
      '<td data-grp="Glue"><input class="num" inputmode="decimal" data-k="glue_kg" value="' + esc(st.glue_kg) + '" aria-label="Glue KG" data-lp="grp:Glue.kg"></td></tr></tbody></table></div>' + keptNote +
      '<div class="small muted prr-note">Leave a quantity blank if that material was not recorded. Type 0 only if it was genuinely none: blank and zero are saved differently. Batches are taken automatically, oldest first, and stock only reduces when the entry is verified.</div></section>' +
    '<section class="prr-card">' + cardH('sales', 'Calculated', '<span class="prr-auto-t">' + icon('save') + 'Auto Calculated</span>') + '<div id="pf-calc"></div></section>' +
    '<section class="prr-card prr-rem">' + cardH('edit', 'Remarks <span class="muted small" style="font-weight:400">(optional)</span>') + '<textarea data-f="remarks" rows="2" maxlength="500" aria-label="Remarks">' + esc(H.remarks) + '</textarea></section>';
  $('#dr-f', ov).hidden = false; $('#dr-f', ov).innerHTML = '<span class="grow"></span><button class="btn" id="pf-cancel">Cancel</button><button class="btn prr-save" id="pf-save">Save Draft</button>' + (can('prod.resin.submit') ? '<button class="btn primary prr-submit" id="pf-sub">' + icon('check') + 'Submit Entry</button>' : '');
  $('#pf-cancel', ov).onclick = dr.tryClose;

  const num = (v) => prrNumOrNull(v);
  /* ---- live calculations: the same arithmetic the server repeats before it saves ---- */
  function calc() {
    const hd = val(ov, 'production_date'), iw = hd ? prrIso(hd) : null, block = num(val(ov, 'block_cbm')), ready = num(val(ov, 'ready_cbm'));
    $('#pf-week', ov).textContent = iw ? prrMonth(hd.slice(0, 7)) + ' · Week ' + iw.week : '';
    const sf = meta.scrap.formula === 'block_ready';
    $('#pf-scrap', ov).textContent = sf ? (block > 0 && ready != null ? prr2((block - ready) / block * 100) + ' %' : 'N/A') : 'Pending'; $('#pf-scrap-n', ov).textContent = sf ? '' : 'Pending Configuration';
    const g = { Resin: num(st.resin_kg), Hardener: num(st.hard_kg), Glue: num(st.glue_kg), Paper: num(st.paper_kg) }, cats = ['Resin', 'Hardener', 'Glue', 'Paper'];
    const anyKg = cats.some((c) => g[c] != null && g[c] >= 0), tot = cats.reduce((s, c) => s + (g[c] != null && g[c] >= 0 ? g[c] : 0), 0);
    const kg = (v) => (v == null || v < 0 ? '<b class="muted">—</b>' : '<b>' + prr2(v) + '</b>'), per = (v) => (block > 0 && v != null && v > 0 ? '<b>' + prr2(v / block) + '</b><em>KG/CBM</em>' : '<b class="muted">N/A</b>');
    const k = (label, inner, cls) => '<div class="prr-kc ' + (cls || '') + '"><span>' + label + '</span><div>' + inner + '</div></div>';
    const warn = ready != null && block != null && ready > block ? '<div class="banner warn">Ready CBM is more than Block CBM. Check both figures; you can still save.</div>' : '';
    $('#pf-calc', ov).innerHTML = warn + '<div class="prr-kr">' + k('Resin KG', kg(g.Resin)) + k('Hardener KG', kg(g.Hardener)) + k('Glue KG', kg(g.Glue)) + k('Paper KG', kg(g.Paper)) + k('Total RM KG', anyKg ? '<b>' + prr2(tot) + '</b>' : '<b class="muted">—</b>', 'tot') + '</div>' +
      '<h4 class="prr-sub">Consumption per CBM</h4><div class="prr-kr">' + k('Resin / CBM', per(g.Resin)) + k('Hardener / CBM', per(g.Hardener)) + k('Glue / CBM', per(g.Glue)) + k('Paper / CBM', per(g.Paper)) + k('Total RM / CBM', anyKg ? per(tot) : '<b class="muted">N/A</b>', 'tot') + '</div>' +
      '<div class="small muted prr-note"><span class="prr-i">i</span>Per CBM = KG used ÷ Block CBM. Shown as N/A when Block CBM is blank or zero, or when a material quantity is not entered or is zero.</div>';
  }
  ['production_date', 'block_cbm', 'ready_cbm'].forEach((x) => $('[data-f="' + x + '"]', ov).addEventListener('input', calc));
  $$('[data-resin]', ov).forEach((s) => s.addEventListener('change', () => { st.resin_rm = s.value; $$('[data-resin]', ov).forEach((o) => { o.value = s.value; }); }));
  $$('[data-k]', ov).forEach((x) => x.addEventListener(x.tagName === 'SELECT' ? 'change' : 'input', () => {
    const key = x.dataset.k; st[key] = x.value;
    if (key === 'paper_co') { const it = paperItem(st.paper_co, ''); st.paper_rm = it ? it.rm_id : ''; st.paper_gsm = it ? it.gsm : ''; $('[data-k="paper_gsm"]', ov).value = st.paper_gsm; }   // GSM comes from the master, still editable
    if (key === 'paper_gsm') { const it = paperItem(st.paper_co, st.paper_gsm); if (it) st.paper_rm = it.rm_id; }
    if (key === 'glue_sup') { const it = mats.Glue.filter((i) => supIn(i, st.glue_sup))[0]; st.glue_rm = it ? it.rm_id : ''; }
    calc();
  }));
  calc();

  /* ---- what is sent: the four groups, then any old lines that are kept as they were ---- */
  const lineOf = (m) => ({ category: m.category, rm_id: m.rm_id, supplier_id: m.supplier_id, supplier_name: m.supplier_name, type_grade: m.type_grade, gsm: m.category === 'Paper' ? m.gsm : '', lot_key: m.lot_key, kg: m.kg_set ? m.kg : '' });
  const payload = () => {
    const header = {}; ['production_date', 'production_line', 'shift', 'flute', 'block_cbm', 'block_qty', 'ready_cbm', 'purpose', 'remarks'].forEach((x) => { header[x] = val(ov, x); }); header.resin_rm_id = st.resin_rm || ''; header.internal_ref = H.internal_ref || ''; if (st.corrects) header.corrects_entry = st.corrects;
    const keep = (grp, rmId, lot) => (byCat[grp] && byCat[grp].rm_id === rmId ? lot : '');
    const lines = [], map = [], blank = (v) => v === '' || v == null;
    const add = (grp, o) => { lines.push(o); map.push(grp); };
    const rItem = mats.Resin.filter((x) => x.rm_id === st.resin_rm)[0];
    if (!blank(st.resin_kg)) add('Resin', { category: 'Resin', rm_id: st.resin_rm, type_grade: rItem ? rItem.grade : '', supplier_id: byCat.Resin ? byCat.Resin.supplier_id : '', supplier_name: byCat.Resin ? byCat.Resin.supplier_name : '', lot_key: keep('Resin', st.resin_rm, byCat.Resin ? byCat.Resin.lot_key : ''), kg: st.resin_kg });
    const hr = hardRm(), hItem = mats.Hardener.filter((x) => x.rm_id === hr)[0];
    if (!blank(st.hard_kg)) add('Hardener', { category: 'Hardener', rm_id: hr, type_grade: hItem ? hItem.grade : '', supplier_id: byCat.Hardener ? byCat.Hardener.supplier_id : '', supplier_name: byCat.Hardener ? byCat.Hardener.supplier_name : '', lot_key: keep('Hardener', hr, byCat.Hardener ? byCat.Hardener.lot_key : ''), kg: st.hard_kg });
    if (!blank(st.paper_kg)) { const it = paperItem(st.paper_co, st.paper_gsm), rm = it ? it.rm_id : st.paper_rm, sp = it ? it.suppliers.filter((s) => s.supplier_name === st.paper_co)[0] : null;
      add('Paper', { category: 'Paper', rm_id: rm, type_grade: it ? it.grade : (byCat.Paper ? byCat.Paper.type_grade : ''), supplier_id: sp ? sp.supplier_id : (byCat.Paper ? byCat.Paper.supplier_id : ''), supplier_name: st.paper_co, gsm: st.paper_gsm, lot_key: keep('Paper', rm, byCat.Paper ? byCat.Paper.lot_key : ''), kg: st.paper_kg }); }
    if (!blank(st.glue_kg)) { const it = mats.Glue.filter((i) => supIn(i, st.glue_sup))[0], rm = it ? it.rm_id : st.glue_rm, sp = it ? it.suppliers.filter((s) => s.supplier_name === st.glue_sup)[0] : null;
      add('Glue', { category: 'Glue', rm_id: rm, type_grade: it ? it.grade : (byCat.Glue ? byCat.Glue.type_grade : ''), supplier_id: sp ? sp.supplier_id : (byCat.Glue ? byCat.Glue.supplier_id : ''), supplier_name: st.glue_sup, lot_key: keep('Glue', rm, byCat.Glue ? byCat.Glue.lot_key : ''), kg: st.glue_kg }); }
    kept.forEach((m) => add('Kept', lineOf(m)));
    st.map = map;
    return { request_id: uid(), entry_id: st.id || undefined, expected_version: st.id ? st.version : undefined, header: header, submit: false, materials: lines, allocations: existing ? existing.allocations.map((a) => ({ order_id: a.order_id, alloc_cbm: a.alloc_cbm || '' })) : [] };
  };
  const showErr = (err) => {
    const s = $('#pf-sum', ov);
    if (err.code === 'VALIDATION') {
      const d = (err.details || []).map((x) => { const m = /^materials\[(\d+)\]\.(\w+)$/.exec(x.path || ''); return m && st.map[+m[1]] && st.map[+m[1]] !== 'Kept' ? { path: 'grp:' + st.map[+m[1]] + '.' + m[2], message: st.map[+m[1]] + ': ' + x.message } : x; });
      const loose = rmShowErrors(ov, '#pf-sum', d, 'Please fix'); if (loose.length) { s.hidden = false; s.innerHTML += '<div>' + esc(loose.join(' ')) + '</div>'; }
    } else { s.hidden = false; s.textContent = err.message; }
    const first = $('.f.bad, .bad', ov); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  let base = '';
  const sig = () => { const p = payload(); return JSON.stringify([p.header, p.materials, p.allocations]); };
  const save = async (submit) => {
    if (st.saving) return; st.saving = true; const btns = [$('#pf-save', ov), $('#pf-sub', ov)].filter(Boolean); btns.forEach((b) => { b.disabled = true; });
    let saved;
    try { saved = await api('prod.resin.save', payload()); st.id = saved.entry_id; st.version = saved.version; base = sig(); }
    catch (err) { st.saving = false; btns.forEach((b) => { b.disabled = false; }); showErr(err); return; }
    if (submit) {
      try { await api('prod.resin.submit', { entry_id: st.id, expected_version: st.version }); }
      catch (err) { st.saving = false; btns.forEach((b) => { b.disabled = false; }); st.version = (await api('prod.resin.get', { entry_id: st.id }).then((g) => g.entry.version, () => st.version)); showErr(err); const s = $('#pf-sum', ov); s.hidden = false; s.insertAdjacentHTML('afterbegin', '<div><b>Saved as draft ' + esc(st.id) + '</b>, but it could not be submitted yet:</div>'); return; }
    }
    dr.close(); toast(submit ? 'Entry submitted (' + st.id + ')' : 'Draft saved (' + st.id + ')'); PRR.hl = st.id; onDone();
  };
  $('#pf-save', ov).onclick = () => save(false); if ($('#pf-sub', ov)) $('#pf-sub', ov).onclick = () => save(true);
  base = sig(); dr.dirty = () => !st.saving && sig() !== base;
}
