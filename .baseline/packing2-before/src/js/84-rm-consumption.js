'use strict';
/* ---------- Raw Material › Material Consumption ----------
   A reporting view over consumption records. Opening, filtering or exporting never writes; only Verify (and Reverse) move stock, on the server. */
const RCN = { mode: 'weekly', date: '', start: '', end: '', compare: 'prev', elapsed: false, f: {}, q: '', rMat: '', rLine: '', rStatus: '', tbl: { sort: 'date', dir: 'desc' }, data: null, open: '' };
Object.assign(RM_ACT, { CONS_CREATE: 'Consumption recorded', CONS_UPDATE: 'Draft edited', CONS_SUBMIT: 'Submitted for verification', CONS_RETURN: 'Returned to draft', CONS_CANCEL: 'Cancelled', CONS_VERIFY: 'Verified and posted to stock', CONS_REVERSE: 'Reversed' });
const RCN_CATS = ['Resin', 'Hardener', 'Colour', 'Glue', 'Paper'];
const RCN_PILL = { Draft: '', Submitted: 'warn', Verified: 'ok', Reversed: 'crit', Cancelled: 'crit' };
const rcnToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);   // India time, like the server
const rcnMs = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
const rcnAdd = (s, n) => new Date(rcnMs(s) + n * 86400000).toISOString().slice(0, 10);
const rcnAddMonths = (s, n) => { const d = new Date(rcnMs(s)), m = d.getUTCMonth() + n, y = d.getUTCFullYear() + Math.floor(m / 12), mm = ((m % 12) + 12) % 12, dim = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, mm, Math.min(d.getUTCDate(), dim))).toISOString().slice(0, 10); };
const rcn3 = (n) => (n == null ? 'N/A' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 }));
const rcnPill = (s) => '<span class="pill ' + (RCN_PILL[s] || '') + '">' + esc(s) + '</span>';

function rcnRange() { return RCN.mode === 'custom' ? [RCN.start, RCN.end] : null; }
function rcnShift(dir) {
  if (RCN.mode === 'daily') RCN.date = rcnAdd(RCN.date, dir);
  else if (RCN.mode === 'weekly') RCN.date = rcnAdd(RCN.date, 7 * dir);
  else if (RCN.mode === 'monthly') RCN.date = rcnAddMonths(RCN.date.slice(0, 8) + '01', dir);
  else { const n = (rcnMs(RCN.end) - rcnMs(RCN.start)) / 86400000 + 1; RCN.start = rcnAdd(RCN.start, dir * n); RCN.end = rcnAdd(RCN.end, dir * n); }
}
function rcnToToday() {
  const t = rcnToday(); RCN.date = t;
  if (RCN.mode === 'custom') { const n = (rcnMs(RCN.end) - rcnMs(RCN.start)) / 86400000; RCN.end = t; RCN.start = rcnAdd(t, -n); }
}
const rcnRangeLabel = (a, b) => (a === b ? fmtDate(a) : fmtDate(a) + ' – ' + fmtDate(b));

/** Change of a KPI against the comparison period. Neutral colours on purpose: more or less material is not good or bad by itself. */
function rcnDelta(d, unit, dec) {
  if (!d || !d.available) return '<span class="muted">' + (RCN.compare === 'none' ? 'No comparison selected' : 'No comparison data') + '</span>';
  const f = (n) => (dec ? rcn3(Math.abs(n)) : rmQty(Math.round(Math.abs(n) * 100) / 100)), arrow = d.direction === 'up' ? '▲' : d.direction === 'down' ? '▼' : '■', sign = d.direction === 'up' ? '+' : d.direction === 'down' ? '−' : '';
  const pct = d.pct == null ? (d.diff === 0 ? '' : ' <span class="muted" title="The comparison period used none of this material, so a percentage would mislead.">(% n/a)</span>') : ' (' + (d.pct > 0 ? '+' : d.pct < 0 ? '−' : '') + Math.abs(d.pct).toFixed(1) + '%)';
  return '<span class="dlt ' + d.direction + '">' + arrow + ' ' + sign + f(d.diff) + ' ' + esc(unit) + pct + '</span>';
}

async function pageRmConsumption(root) {
  if (!RCN.date) RCN.date = rcnToday();
  if (!RCN.start) { RCN.end = rcnToday(); RCN.start = rcnAdd(RCN.end, -6); }
  root.innerHTML = pageHead('Raw Material Consumption', 'Track material usage, production efficiency and period-on-period performance',
    (can('rm.cons.save') ? '<button class="btn" id="cn-new">' + icon('plus') + 'New entry</button>' : '') + '<button class="btn primary" id="cn-exp">Export Report</button>') + '<div id="cn-body" class="loading">Loading…</div>';
  $('#cn-new', root) && ($('#cn-new', root).onclick = () => rcnEntryDialog(null, () => load(true)));
  $('#cn-exp', root).onclick = () => rcnExportReport();
  let seq = 0, opts = null;
  const body = $('#cn-body', root);

  async function load(rebuild) {
    const mine = ++seq;
    if (RCN.mode === 'custom' && (!RCN.start || !RCN.end || RCN.end < RCN.start)) { if (!$('#cn-kpis', root)) draw(null); $('#cn-state', root).innerHTML = '<div class="banner warn">Choose a start date and an end date (the end cannot be before the start).</div>'; return; }
    let d; try { d = await api('rm.cons.report', { mode: RCN.mode, date: RCN.date, start: RCN.start, end: RCN.end, compare: RCN.compare, elapsed_only: RCN.elapsed, filters: RCN.f }); }
    catch (e) { if (mine === seq) body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    if (mine !== seq || !root.contains(body)) return;   // a newer request, or the user has left this page
    RCN.data = d; opts = d.options; draw(d, rebuild);
    if (RCN.open) { const r = d.rows.filter((x) => x.cons_id === RCN.open)[0], id = RCN.open; RCN.open = ''; rcnDrawer(r || { cons_id: id, line_id: '' }, () => load(true)); }
  }

  function draw(d, rebuild) {
    body.className = '';
    if (!$('#cn-kpis', root) || rebuild) {
      const tab = (k, l) => '<button data-m="' + k + '" class="' + (RCN.mode === k ? 'on' : '') + '">' + l + '</button>';
      body.innerHTML = '<div class="panel"><div class="pb cn-period"><div class="seg" id="cn-tabs">' + tab('daily', 'Daily') + tab('weekly', 'Weekly') + tab('monthly', 'Monthly') + tab('custom', 'Custom') + '</div>' +
        '<div class="cn-nav"><button class="btn sm" id="cn-prev" aria-label="Previous period">‹ Previous</button><span id="cn-pick"></span><button class="btn sm" id="cn-next" aria-label="Next period">Next ›</button><button class="btn sm" id="cn-today">Today</button></div>' +
        '<div class="f"><label for="cn-cmp">Compare With</label>' + rmSel('id="cn-cmp"', [['prev', 'Previous Period'], ['month', 'Same Period Last Month'], ['year', 'Same Period Last Year'], ['none', 'No Comparison']], RCN.compare, false) + '</div>' +
        '<div class="cn-range" id="cn-range"></div></div><div id="cn-state"></div></div>' +
        '<div class="toolbar cn-filters" id="cn-filters"></div><div id="cn-kpis"></div>';
      bindPeriod();
    }
    if (!d) return;
    drawPicker(); $('#cn-range', root).innerHTML = '<b>' + esc(rcnRangeLabel(d.period.start, d.period.end)) + '</b> <span class="muted small">' + d.period.days + ' day' + (d.period.days > 1 ? 's' : '') + '</span>' +
      (d.compare.kind !== 'none' ? '<div class="small muted">Compared with ' + esc(rcnRangeLabel(d.compare.start, d.compare.end)) + (d.compare.elapsed_applied ? ' (elapsed portion only)' : '') + '</div>' : '');
    const st = [];
    if (d.period.incomplete) st.push('<div class="banner warn"><span><b>This period is not finished.</b> ' + (d.period.elapsed_days > 0 ? d.period.elapsed_days + ' of ' + d.period.days + ' days have passed, so totals are partial and a change against a full previous period is not like-for-like.' : 'It starts in the future.') + '</span>' +
      (d.compare.kind !== 'none' ? '<label class="chk"><input type="checkbox" id="cn-el"' + (RCN.elapsed ? ' checked' : '') + '> Compare only the same elapsed portion of the comparison period</label>' : '') + '</div>');
    if (d.compare.kind !== 'none' && !d.compare.has_data) st.push('<div class="banner">There is no consumption in the comparison period for these filters, so no changes are shown.</div>');
    if (d.provisional_records) st.push('<div class="banner warn"><b>' + d.provisional_records + ' of ' + d.records + ' record' + (d.records > 1 ? 's' : '') + ' in this view ' + (d.provisional_records > 1 ? 'are' : 'is') + ' Draft or Submitted.</b> They are provisional and have not reduced stock. Set Entry Status to Verified for posted figures.</div>');
    $('#cn-state', root).innerHTML = st.join('');
    if ($('#cn-el', root)) $('#cn-el', root).onchange = (e) => { RCN.elapsed = e.target.checked; load(); };
    drawFilters(d); drawKpis(d);
  }

  function bindPeriod() {
    $$('#cn-tabs button', root).forEach((b) => b.onclick = () => { RCN.mode = b.dataset.m; RCN.elapsed = false; $$('#cn-tabs button', root).forEach((x) => x.classList.toggle('on', x === b)); drawPicker(); load(); });
    $('#cn-prev', root).onclick = () => { rcnShift(-1); drawPicker(); load(); }; $('#cn-next', root).onclick = () => { rcnShift(1); drawPicker(); load(); };
    $('#cn-today', root).onclick = () => { rcnToToday(); drawPicker(); load(); };
    $('#cn-cmp', root).onchange = (e) => { RCN.compare = e.target.value; load(); };
  }
  function drawPicker() {
    const box = $('#cn-pick', root); if (!box) return;
    if (RCN.mode === 'custom') box.innerHTML = '<input type="date" id="cn-s" aria-label="Start date" value="' + esc(RCN.start) + '"> <span class="muted">to</span> <input type="date" id="cn-e" aria-label="End date" value="' + esc(RCN.end) + '">';
    else if (RCN.mode === 'monthly') box.innerHTML = '<input type="month" id="cn-d" aria-label="Month" value="' + esc(RCN.date.slice(0, 7)) + '">';
    else box.innerHTML = '<input type="date" id="cn-d" aria-label="' + (RCN.mode === 'weekly' ? 'Any date in the week' : 'Date') + '" value="' + esc(RCN.date) + '">';
    if ($('#cn-d', root)) $('#cn-d', root).onchange = (e) => { const v = e.target.value; if (!v) return; RCN.date = RCN.mode === 'monthly' ? v + '-01' : v; load(); };
    if ($('#cn-s', root)) { $('#cn-s', root).onchange = (e) => { RCN.start = e.target.value; load(); }; $('#cn-e', root).onchange = (e) => { RCN.end = e.target.value; load(); }; }
  }

  function drawFilters(d) {
    const o = d.options, F = RCN.f, sel = (k, id, label, list, blank) => '<div class="f"><label for="' + id + '">' + label + '</label>' + rmSel('id="' + id + '" data-cf="' + k + '"', list, F[k] || '', blank) + '</div>', pairs = (a) => a.map((x) => [x.value, x.label]);
    $('#cn-filters', root).innerHTML = sel('line', 'cf-line', 'Production Line', pairs(o.lines), 'All lines') + sel('shift', 'cf-shift', 'Shift', o.shifts.map((x) => [x, x]), 'All shifts') + sel('resin_grade', 'cf-resin', 'Resin Grade / Type', pairs(o.resin_grades), 'All grades') +
      sel('flute', 'cf-flute', 'Flute', pairs(o.flutes), 'All flutes') + sel('paper_supplier', 'cf-ps', 'Paper Supplier', pairs(o.paper_suppliers), 'All suppliers') + sel('gsm', 'cf-gsm', 'Paper GSM', pairs(o.gsms), 'All GSM') +
      sel('glue_supplier', 'cf-gs', 'Glue Supplier', pairs(o.glue_suppliers), 'All suppliers') + sel('material_type', 'cf-mt', 'Material Type', o.material_types.map((x) => [x, x]), 'All materials') +
      '<div class="f"><label for="cf-st">Entry Status</label>' + rmSel('id="cf-st" data-cf="status"', [['', 'All Entries']].concat(o.statuses.map((x) => [x, x])), F.status || '', false) + '</div><div class="f"><label>&nbsp;</label><button class="btn" id="cf-clear">Clear Filters</button></div>';
    $$('[data-cf]', root).forEach((s) => s.onchange = () => { RCN.f[s.dataset.cf] = s.value; load(); });
    $('#cf-clear', root).onclick = () => { RCN.f = {}; RCN.rMat = RCN.rLine = RCN.rStatus = RCN.q = ''; load(); };
  }

  function drawKpis(d) {
    const K = d.kpi, E = d.efficiency, label = { Resin: 'Resin', Hardener: 'Hardener', Colour: 'Colour', Glue: 'Glue', Paper: 'Paper', Total: 'Total RM' };
    const row1 = RCN_CATS.concat(['Total']).map((k) => '<div class="kcard' + (k === 'Total' ? ' tot' : '') + '"><span class="dl">' + label[k] + ' KG</span><div class="dq"><b>' + rmQty(Math.round(K[k].kg * 1000) / 1000) + '</b> <span>KG</span></div><small>' + rcnDelta(K[k].kg_delta, 'KG', 0) + '</small></div>').join('');
    const row2 = RCN_CATS.concat(['Total']).map((k) => '<div class="kcard' + (k === 'Total' ? ' tot' : '') + '"><span class="dl">' + label[k] + ' / CBM</span><div class="dq"><b>' + rcn3(K[k].per) + '</b>' + (K[k].per == null ? '' : ' <span>KG/CBM</span>') + '</div><small>' +
      (K[k].per == null ? (K[k].kg > 0 ? 'No production volume recorded' : 'No consumption') : rcnDelta(K[k].per_delta, 'KG/CBM', 3) + '<div class="muted">over ' + rmQty(K[k].den) + ' CBM · ' + K[k].entries + ' production entr' + (K[k].entries === 1 ? 'y' : 'ies') + '</div>') + '</small></div>').join('');
    const maxKg = Math.max.apply(null, RCN_CATS.map((c) => K[c].kg).concat([0])), tot = K.Total.kg;
    const bars = RCN_CATS.map((c) => '<div class="hrow cn-b"><span class="hn">' + c + '</span><span class="hbar"><i style="width:' + (maxKg ? Math.max(K[c].kg ? 2 : 0, Math.round(K[c].kg / maxKg * 100)) : 0) + '%"></i></span><span class="hv">' + rmQty(K[c].kg) + ' KG' + (tot ? '<small class="muted"> ' + Math.round(K[c].kg / tot * 100) + '%</small>' : '') + '</span></div>').join('');
    const otherKg = Math.round((K.Total.kg - RCN_CATS.reduce((s, c) => s + K[c].kg, 0)) * 1000) / 1000, ou = Object.keys(d.other_units || {});
    const eff = [['Total RM / CBM', 'Total'], ['Resin / CBM', 'Resin'], ['Paper / CBM', 'Paper'], ['Hardener / CBM', 'Hardener'], ['Colour / CBM', 'Colour'], ['Glue / CBM', 'Glue']].filter((x, i) => i < 3 || K[x[1]].kg > 0)
      .map((x) => '<div class="cn-eff"><span>' + x[0] + '</span><b>' + rcn3(K[x[1]].per) + '</b><span class="muted small">KG/CBM</span><span class="cn-d">' + (K[x[1]].per == null ? '' : rcnDelta(K[x[1]].per_delta, 'KG/CBM', 3)) + '</span></div>').join('');
    const vr = E.variance.filter((v) => v.standard !== undefined);
    const vtab = vr.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>Material</th><th class="num">Actual</th><th class="num">Standard</th><th class="num">Variance</th><th class="num">%</th></tr></thead><tbody>' + vr.map((v) => '<tr><td>' + esc(v.grade) + (v.entries_with_standard < v.entries ? '<div class="small muted">' + v.entries_with_standard + ' of ' + v.entries + ' entries have a standard</div>' : '') + '</td><td class="num">' + rmQty(v.actual_covered) + '</td><td class="num">' + rmQty(v.standard) + '</td><td class="num"><b class="' + (v.variance > 0 ? 'crit-t' : 'ok-t') + '">' + (v.variance > 0 ? '+' : '') + rmQty(v.variance) + '</b></td><td class="num">' + (v.variance_pct == null ? 'N/A' : (v.variance_pct > 0 ? '+' : '') + v.variance_pct.toFixed(1) + '%') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<div class="small muted rd-form">Variance = actual − approved standard (KG). Red means more than the standard, green means within it.</div>' : '<div class="small muted rd-form">No approved standard consumption rate applies to these entries, so only actual usage is shown. Standards are added under RM Dashboard → Consumption standards; nothing is assumed.</div>';
    $('#cn-kpis', root).innerHTML = '<div class="cn-sec">Total material consumption</div><div class="kgrid">' + row1 + '</div>' +
      '<div class="cn-sec">Material consumption per CBM <span class="muted small">Total consumed ÷ production volume. Each production entry’s CBM is counted once, however many material lines it has. Lower is not automatically better: check that product specification and grades have not changed.</span></div><div class="kgrid">' + row2 + '</div>' +
      '<div class="rd-two"><div class="panel"><div class="ph"><h3>Material Consumption Breakdown</h3><span class="muted small">KG, current period</span></div><div class="pb">' + (tot ? bars : rmNone('No consumption in this view')) +
      (otherKg > 0 ? '<div class="small muted rd-form">Other materials (packing, other): ' + rmQty(otherKg) + ' KG, included in Total RM.</div>' : '') + (ou.length ? '<div class="small muted rd-form">Also consumed in other units (not added to KG): ' + ou.map((u) => rmQty(d.other_units[u]) + ' ' + esc(u)).join(', ') + '.</div>' : '') + '</div></div>' +
      '<div class="panel"><div class="ph"><h3>Production Efficiency</h3></div><div class="pb"><div class="cn-eff head"><span>Total Production Volume</span><b>' + rmQty(E.volume_cbm) + '</b><span class="muted small">CBM</span><span class="cn-d">' + rcnDelta(E.volume_delta, 'CBM', 0) + '</span></div>' + eff + '<h3 class="rd-sub">Against approved standards</h3>' + vtab + '</div></div></div>' +
      '<div class="panel"><div class="ph"><h3>Consumption Register</h3><span class="muted small" id="cn-count"></span><span class="grow"></span><button class="btn sm" id="cn-rexp">Export</button></div><div class="pb"><div class="toolbar" id="cn-rtool"></div><div id="cn-reg"></div></div></div>';
    $('#cn-rexp', root).onclick = () => rcnExportRegister();
    drawRegister(d);
  }

  const regRows = () => { const q = norm(RCN.q); return (RCN.data ? RCN.data.rows : []).filter((r) => (!RCN.rMat || r.material_type === RCN.rMat) && (!RCN.rLine || r.production_line === RCN.rLine) && (!RCN.rStatus || r.status === RCN.rStatus) &&
    (!q || norm([r.cons_id, r.batch_no, r.supplier_name, r.grade, r.material_type, r.source_ref].join(' ')).indexOf(q) >= 0)); };
  function drawRegister(d) {
    const o = d.options;
    $('#cn-rtool', root).innerHTML = '<div class="f wide"><label for="cr-q">Search</label><input id="cr-q" type="search" placeholder="Batch, supplier, material or entry ID" value="' + esc(RCN.q) + '"></div>' +
      '<div class="f"><label for="cr-m">Material</label>' + rmSel('id="cr-m"', o.material_types.map((x) => [x, x]), RCN.rMat, 'All materials') + '</div><div class="f"><label for="cr-l">Production Line</label>' + rmSel('id="cr-l"', o.lines.map((x) => [x.value, x.label]), RCN.rLine, 'All lines') + '</div>' +
      '<div class="f"><label for="cr-s">Entry Status</label>' + rmSel('id="cr-s"', [['', 'All Entries']].concat(o.statuses.map((x) => [x, x])), RCN.rStatus, false) + '</div><span class="muted small cn-note">These narrow the register only.</span>';
    const redraw = () => { RCN.tbl.page = 1; drawRegTable(); };
    $('#cr-q', root).oninput = debounce((e) => { RCN.q = e.target.value; redraw(); }, 150); $('#cr-m', root).onchange = (e) => { RCN.rMat = e.target.value; redraw(); }; $('#cr-l', root).onchange = (e) => { RCN.rLine = e.target.value; redraw(); }; $('#cr-s', root).onchange = (e) => { RCN.rStatus = e.target.value; redraw(); };
    drawRegTable();
  }
  const regCols = [
    { key: 'date', label: 'Date', cls: 'nowrap', html: (r) => fmtDate(r.date) },
    { key: 'cons_id', label: 'Entry', cls: 'mono nowrap', html: (r) => '<a href="#" class="lnk" data-v="' + esc(r.line_id) + '">' + esc(r.cons_id) + '</a>' + (r.source_ref ? '<div class="small muted">' + esc(r.source_ref) + '</div>' : '') },
    { key: 'production_line', label: 'Line' }, { key: 'shift', label: 'Shift' }, { key: 'material_type', label: 'Material' },
    { key: 'grade', label: 'Type / Supplier / GSM', html: (r) => '<b>' + esc(r.grade) + '</b><div class="small muted">' + esc([r.supplier_name, r.gsm ? r.gsm + ' GSM' : '', r.flute ? 'Flute ' + r.flute : ''].filter(Boolean).join(' · ') || '—') + '</div>' },
    { key: 'batch_no', label: 'Batch', cls: 'mono' }, { key: 'qty', label: 'Quantity KG', num: 1, html: (r) => '<b>' + rmQty(r.qty) + '</b> ' + (r.unit === 'KG' ? '' : '<span class="small">' + esc(r.unit) + '</span>') },
    { key: 'status', label: 'Status', html: (r) => rcnPill(r.status) }, { key: 'act', label: 'Action', nosort: true, cls: 'act', html: (r) => '<button class="btn sm" data-v="' + esc(r.line_id) + '">' + icon('eye') + 'View</button>' }];
  function drawRegTable() {
    const rows = regRows(), box = $('#cn-reg', root), all = RCN.data.rows.length;
    $('#cn-count', root).textContent = rows.length + ' of ' + all + ' line' + (all === 1 ? '' : 's');
    if (!all) { box.innerHTML = rmNone('No consumption records in this period. ' + (can('rm.cons.save') ? 'Use New entry to record material used in production.' : '')); return; }
    const t = tableHtml(regCols, rows, { state: RCN.tbl, pageSize: 20 });
    box.innerHTML = t.total ? t.html : '<div class="empty"><b>No lines match</b>Change the search or the register filters.</div>';
    bindTable(box, RCN.tbl, drawRegTable);
    $$('[data-v]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); rcnDrawer(RCN.data.rows.filter((x) => x.line_id === b.dataset.v)[0], () => load(true)); });
  }

  /* ---------- exports: respect the selected period and filters ---------- */
  function filterText(d) { const o = d.options, nm = (list, v) => { const x = list.filter((y) => y.value === v)[0]; return x ? x.label : v; }, F = d.filters, out = [];
    [['line', 'Production Line', (v) => v], ['shift', 'Shift', (v) => v], ['resin_grade', 'Resin Grade', (v) => nm(o.resin_grades, v)], ['flute', 'Flute', (v) => v], ['paper_supplier', 'Paper Supplier', (v) => nm(o.paper_suppliers, v)], ['gsm', 'Paper GSM', (v) => v], ['glue_supplier', 'Glue Supplier', (v) => nm(o.glue_suppliers, v)], ['material_type', 'Material Type', (v) => v], ['status', 'Entry Status', (v) => v]].forEach((f) => { if (F[f[0]]) out.push(f[1] + ': ' + f[2](F[f[0]])); });
    return out.join('; ') || 'None'; }
  const csvOut = (name, matrix) => {
    const q = (v) => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }, csv = matrix.map((r) => r.map(q).join(',')).join('\n');
    if (window.__PREVIEW) { const done = () => toast('Copied the report as CSV. Paste into a spreadsheet. (Download works in the deployed app.)'); try { navigator.clipboard.writeText(csv).then(done, () => toast('Copy was blocked by the browser.', 'err')); } catch (e) { toast('Copy was blocked by the browser.', 'err'); } return; }
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), a = document.createElement('a'); a.href = url; a.download = name + '-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); };
  const regMatrix = (rows) => [['Date', 'Entry', 'Production entry / DPR', 'Line', 'Shift', 'Department', 'Material', 'Grade', 'Supplier', 'GSM', 'Flute', 'Batch', 'Quantity', 'Unit', 'Status', 'Recorded by', 'Verified by']].concat(rows.map((r) => [r.date, r.cons_id, r.source_ref, r.production_line, r.shift, r.department, r.material_type, r.grade, r.supplier_name, r.gsm, r.flute, r.batch_no, r.qty, r.unit, r.status, r.recorded_by, r.verified_by]));
  function rcnExportRegister() { if (RCN.data) csvOut('consumption-register', regMatrix(regRows())); }
  function rcnExportReport() {
    const d = RCN.data; if (!d) return; const K = d.kpi, m = [['Raw Material Consumption'], ['Period', d.period.mode + ': ' + d.period.start + ' to ' + d.period.end], ['Compared with', d.compare.kind === 'none' ? 'No comparison' : d.compare.start + ' to ' + d.compare.end + (d.compare.elapsed_applied ? ' (elapsed portion only)' : '')], ['Filters', filterText(d)],
      ['Includes', d.provisional_records ? d.provisional_records + ' Draft/Submitted record(s), not yet in stock' : 'Verified records only'], [], ['Measure', 'Current', 'Unit', 'Comparison', 'Change', 'Change %']];
    RCN_CATS.concat(['Total']).forEach((k) => { const n = k === 'Total' ? 'Total RM' : k, a = K[k].kg_delta; m.push([n + ' consumption', K[k].kg, 'KG', a.available ? a.previous : '', a.available ? a.diff : '', a.available && a.pct != null ? a.pct.toFixed(1) : '']); });
    RCN_CATS.concat(['Total']).forEach((k) => { const n = k === 'Total' ? 'Total RM' : k, a = K[k].per_delta; m.push([n + ' per CBM', K[k].per == null ? 'N/A' : K[k].per.toFixed(3), 'KG/CBM', a.available ? a.previous.toFixed(3) : '', a.available ? a.diff.toFixed(3) : '', a.available && a.pct != null ? a.pct.toFixed(1) : '']); });
    m.push(['Production volume', d.efficiency.volume_cbm, 'CBM'], []); csvOut('material-consumption', m.concat(regMatrix(d.rows)));
  }

  load(true);
}

/** Right-side details drawer for one consumption line, with the actions of its record. */
async function rcnDrawer(r, onChanged) {
  if (!r) return;
  const ov = document.createElement('div'); ov.className = 'drawer-ov';
  ov.innerHTML = '<aside class="drawer" role="dialog" aria-modal="true" aria-label="Consumption record details"><div class="drawer-h"><div><h2>' + esc(r.cons_id) + '</h2><div class="small muted">Consumption record details</div></div><button class="btn sm" id="dr-x" aria-label="Close">' + icon('x') + '</button></div><div class="drawer-b" id="dr-b"><div class="loading">Loading…</div></div></aside>';
  document.body.appendChild(ov); requestAnimationFrame(() => ov.classList.add('open'));
  const close = () => { document.removeEventListener('keydown', key); ov.classList.remove('open'); setTimeout(() => ov.remove(), 180); };
  const key = (e) => { if (e.key === 'Escape' && !$('.overlay')) close(); };
  document.addEventListener('keydown', key); $('#dr-x', ov).onclick = close; ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  let g, hist; try { [g, hist] = await Promise.all([api('rm.cons.get', { cons_id: r.cons_id }), rmAudit(r.cons_id)]); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = g.record, line = g.lines.filter((x) => x.line_id === r.line_id)[0] || g.lines[0], me = S.user.user_id;
  const dt = (v) => (v ? fmtDate(v) : ''), changed = () => { close(); RCN.open = h.cons_id; onChanged(); };
  const acts = [];
  if (h.status === 'Draft') { if (can('rm.cons.save')) acts.push('<button class="btn" id="ac-edit">' + icon('edit') + 'Edit</button>'); if (can('rm.cons.submit')) acts.push('<button class="btn primary" id="ac-submit">Submit for verification</button>'); if (can('rm.cons.cancel')) acts.push('<button class="btn danger" id="ac-cancel">Cancel entry</button>'); }
  if (h.status === 'Submitted') {
    if (can('rm.cons.verify')) { const own = h.recorded_by_id === me || h.submitted_by_id === me; acts.push('<button class="btn primary" id="ac-verify"' + (own ? ' disabled title="A different person must verify"' : '') + '>Verify and post to stock</button>'); }
    if (can('rm.cons.return')) acts.push('<button class="btn" id="ac-return">Return to draft</button>'); if (can('rm.cons.cancel')) acts.push('<button class="btn danger" id="ac-cancel">Cancel entry</button>');
  }
  if (h.status === 'Verified' && can('rm.cons.reverse')) acts.push('<button class="btn danger" id="ac-reverse">Reverse (correction)</button>');
  const note = { Draft: 'Draft: provisional. Stock has not changed.', Submitted: 'Submitted: waiting for a different person to verify. Stock has not changed.', Verified: 'Verified: posted to stock on ' + fmtTs(h.verified_at) + '. Corrected only by a reversal.', Reversed: 'Reversed: the stock deduction was undone by an audited reversal (' + (h.close_reason || '') + ').', Cancelled: 'Cancelled (' + (h.close_reason || '') + '). It never affected stock.' }[h.status];
  $('#dr-b', ov).innerHTML = '<div class="banner ' + (h.status === 'Verified' ? 'ok' : h.status === 'Reversed' || h.status === 'Cancelled' ? 'crit' : 'warn') + '">' + esc(note) + '</div>' +
    '<div class="kv dr-kv">' + [rmKv('Consumption Record ID', '<span class="mono">' + esc(h.cons_id) + '</span>'), rmKv('Production Entry / DPR ID', esc(h.source_ref)), rmKv('Consumption Date', esc(dt(h.cons_date))), rmKv('Production Line', esc(h.production_line)), rmKv('Shift', esc(h.shift)), rmKv('Department', esc(h.department)),
      rmKv('Production Batch / Run ID', esc(h.run_id)), rmKv('Linked Sales Orders', g.orders.length ? g.orders.map((o) => '<span class="mono small">' + esc(o.order_id) + '</span>' + (o.model_name ? ' <span class="muted small">' + esc(o.model_name) + '</span>' : '')).join('<br>') : '<span class="muted">None linked</span>'),
      rmKv('Material Type', esc(line.material_type)), rmKv('Material Grade', esc(line.grade)), rmKv('Supplier', esc(line.supplier_name)), rmKv('Batch / Lot Number', '<span class="mono">' + esc(line.batch_no) + '</span>'),
      rmKv('Quantity Consumed', '<b>' + rmQty(line.qty) + '</b>'), rmKv('Unit', esc(line.unit)), rmKv('Production CBM', h.production_cbm > 0 ? rmQty(h.production_cbm) : '<span class="muted">Not recorded</span>'), rmKv('Material Consumption / CBM', line.per_cbm == null ? '<span class="muted">N/A</span>' : rcn3(line.per_cbm) + ' KG/CBM'),
      line.gsm || line.flute ? rmKv('Paper', esc([line.gsm ? line.gsm + ' GSM' : '', line.flute ? 'Flute ' + line.flute : ''].filter(Boolean).join(' · '))) : '', rmKv('Entry Status', rcnPill(h.status)), rmKv('Recorded By', esc(h.recorded_by) + ' <span class="muted small">' + fmtTs(h.recorded_at) + '</span>'),
      rmKv('Verified By', esc(h.verified_by)), rmKv('Verification Timestamp', h.verified_at ? fmtTs(h.verified_at) : '')].join('') + '</div>' +
    (acts.length ? '<div class="dr-act-row">' + acts.join('') + '</div>' : '') +
    (g.lines.length > 1 ? '<h3 class="rd-sub">All materials in this record</h3><ul class="plain">' + g.lines.map((x) => '<li>' + esc(x.material_type) + ' · ' + esc(x.grade) + ' · batch <span class="mono">' + esc(x.batch_no) + '</span>: <b>' + rmQty(x.qty) + '</b> ' + esc(x.unit) + '</li>').join('') + '</ul>' : '') +
    '<h3 class="rd-sub">History</h3>' + rmAuditHtml(hist);
  const run = async (fn, okMsg) => { try { await fn(); toast(okMsg); changed(); } catch (e) { toast(e.message || 'Failed', 'err'); } };
  const el = (id) => $('#' + id, ov), ver = h.version;
  if (el('ac-edit')) el('ac-edit').onclick = () => { close(); rcnEntryDialog(g, onChanged); };
  if (el('ac-submit')) el('ac-submit').onclick = () => run(() => api('rm.cons.submit', { cons_id: h.cons_id, expected_version: ver }), 'Submitted for verification');
  if (el('ac-return')) el('ac-return').onclick = async () => { const rs = await askReason('Return to draft', 'The recorder can then edit it.', 'Return to draft'); if (rs) run(() => api('rm.cons.return', { cons_id: h.cons_id, expected_version: ver, reason: rs }), 'Returned to draft'); };
  if (el('ac-cancel')) el('ac-cancel').onclick = async () => { const rs = await askReason('Cancel this entry', 'It stays on file as Cancelled and never affects stock.', 'Cancel entry', true); if (rs) run(() => api('rm.cons.cancel', { cons_id: h.cons_id, expected_version: ver, reason: rs }), 'Entry cancelled'); };
  if (el('ac-verify')) el('ac-verify').onclick = async () => { if (await confirmDialog('Verify and post to stock', 'This deducts <b>' + g.lines.map((x) => rmQty(x.qty) + ' ' + esc(x.unit) + ' ' + esc(x.grade)).join(', ') + '</b> from the <b>' + esc(h.department) + '</b> department’s stock. It can only be undone by an audited reversal.', 'Verify and post')) run(() => api('rm.cons.verify', { cons_id: h.cons_id, expected_version: ver }), 'Verified and posted to stock'); };
  if (el('ac-reverse')) el('ac-reverse').onclick = async () => { const rs = await askReason('Reverse this verified record', 'The material goes back to the ' + esc(h.department) + ' department’s stock through an audited reversal. Enter a correct record afterwards if needed.', 'Reverse', true); if (rs) run(() => api('rm.cons.reverse', { cons_id: h.cons_id, expected_version: ver, reason: rs }), 'Reversed'); };
}

/** New entry / edit draft. Lots come from what the chosen department actually holds. */
async function rcnEntryDialog(existing, onDone) {
  let meta, depts; try { meta = await rmMeta(); } catch (e) { toast(e.message, 'err'); return; }
  const H = existing ? existing.record : { cons_date: rcnToday(), department: '', production_line: '', shift: '', production_cbm: '', source_ref: '', run_id: '', note: '' };
  const state = { lots: [], lines: existing ? existing.lines.map((l) => ({ lot_key: l.lot_key, qty: l.qty, gsm: l.gsm, flute: l.flute })) : [{ lot_key: '', qty: '', gsm: '', flute: '' }] };
  const known = (RCN.data && RCN.data.options.lines) || [];
  const m = openModal('<div class="dialog-h"><h2>' + (existing ? 'Edit ' + esc(H.cons_id) : 'New consumption entry') + '</h2><div class="small muted">Record material actually used in production. Saved as a draft, then submitted and verified by a different person: only verification reduces stock. When a Daily Production Report exists, it will write to this same record.</div></div>' +
    '<div class="dialog-b stack" id="ce"><div class="grid">' + fld('Consumption date', 'cons_date', H.cons_date, { type: 'date', req: 1, attrs: 'max="' + rcnToday() + '"' }) + fld('Department that used it', 'department', H.department, { type: 'select', options: meta.departments, req: 1 }) +
    fld('Production line', 'production_line', H.production_line, { req: 1, max: 60, list: 'ce-lines' }) + fld('Shift', 'shift', H.shift, { type: 'select', options: meta.shifts, req: 1 }) + fld('Production volume (CBM)', 'production_cbm', H.production_cbm === 0 ? '' : H.production_cbm, { inputmode: 'decimal', hint: 'Leave empty if none was produced.' }) +
    fld('Production entry / DPR ID', 'source_ref', H.source_ref, { max: 60, hint: 'Entries with the same ID must carry the same CBM.' }) + fld('Production batch / run ID', 'run_id', H.run_id, { max: 60, hint: 'Same ID as in Material Issue: links the Sales orders.' }) + fld('Note', 'note', H.note, { max: 500 }) + '</div>' +
    '<datalist id="ce-lines">' + known.map((x) => '<option value="' + esc(x.value) + '">').join('') + '</datalist>' +
    '<div class="tbl-wrap"><table class="t lines"><thead><tr><th>Material lot held by the department</th><th class="num">Quantity</th><th>GSM</th><th>Flute</th><th></th></tr></thead><tbody id="ce-l"></tbody></table></div><div><button class="btn sm" id="ce-add">' + icon('plus') + 'Add material line</button></div>' +
    '<div class="banner crit" id="ce-sum" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn" id="ce-save">Save draft</button><button class="btn primary" id="ce-sub">Save and submit</button></div>', { wide: true });
  const root = m.el, lotOf = (k) => state.lots.filter((x) => x.lot_key === k)[0];
  async function loadLots() {
    const dep = val(root, 'department'); state.lots = [];
    if (dep) { try { state.lots = (await api('rm.stock.lots', { location: 'Floor:' + dep })).lots; } catch (e) { toast(e.message, 'err'); } }
    drawLines();
  }
  function drawLines() {
    $('#ce-l', root).innerHTML = state.lines.map((l, i) => { const lot = lotOf(l.lot_key), paper = lot && lot.rm_type === 'Paper';
      return '<tr><td>' + rmSel('data-lp="lines[' + i + '].lot_key" data-i="' + i + '" data-k="lot_key"', state.lots.map((x) => [x.lot_key, x.grade + ' · batch ' + x.batch_no + ' · holds ' + rmQty(x.qty) + ' ' + x.unit]), l.lot_key, state.lots.length ? 'Select lot…' : 'Choose the department first') + '</td>' +
        '<td class="num"><input class="num" inputmode="decimal" data-lp="lines[' + i + '].qty" data-i="' + i + '" data-k="qty" value="' + esc(l.qty) + '" aria-label="Quantity"> <span class="muted small">' + esc(lot ? lot.unit : '') + '</span></td>' +
        '<td><input data-lp="lines[' + i + '].gsm" data-i="' + i + '" data-k="gsm" value="' + esc(l.gsm) + '" size="5" aria-label="GSM"' + (paper ? '' : ' disabled') + '></td><td><input data-lp="lines[' + i + '].flute" data-i="' + i + '" data-k="flute" value="' + esc(l.flute) + '" size="5" aria-label="Flute"' + (paper ? '' : ' disabled') + '></td>' +
        '<td class="act">' + (state.lines.length > 1 ? '<button class="btn sm" data-rm="' + i + '" aria-label="Remove line">' + icon('trash') + '</button>' : '') + '</td></tr>'; }).join('');
    $$('[data-k]', root).forEach((x) => { const upd = () => { if (!state.lines[+x.dataset.i]) return; state.lines[+x.dataset.i][x.dataset.k] = x.value; if (x.dataset.k === 'lot_key') drawLines(); }; x.addEventListener(x.tagName === 'SELECT' ? 'change' : 'input', upd); });
    $$('[data-rm]', root).forEach((b) => b.onclick = () => { state.lines.splice(+b.dataset.rm, 1); drawLines(); });
  }
  $('#ce-add', root).onclick = () => { state.lines.push({ lot_key: '', qty: '', gsm: '', flute: '' }); drawLines(); };
  $('[data-f="department"]', root).onchange = () => { state.lines = state.lines.map((l) => ({ lot_key: '', qty: l.qty, gsm: '', flute: '' })); loadLots(); };
  const save = async (submit) => {
    const btns = [$('#ce-save', root), $('#ce-sub', root)]; btns.forEach((b) => { b.disabled = true; });
    const header = {}; ['cons_date', 'department', 'production_line', 'shift', 'production_cbm', 'source_ref', 'run_id', 'note'].forEach((k) => { header[k] = val(root, k); });
    try { const r = await api('rm.cons.save', { request_id: uid(), cons_id: existing ? H.cons_id : undefined, expected_version: existing ? H.version : undefined, header: header, lines: state.lines.map((l) => ({ lot_key: l.lot_key, qty: l.qty, gsm: l.gsm, flute: l.flute })), submit: !!submit }); m.close(); toast(submit ? 'Saved and submitted (' + r.cons_id + ')' : 'Draft saved (' + r.cons_id + ')'); RCN.open = r.cons_id; onDone(); }
    catch (err) { btns.forEach((b) => { b.disabled = false; }); if (err.code === 'VALIDATION') { const loose = rmShowErrors(root, '#ce-sum', err.details, 'Please fix'); if (loose.length) { const s = $('#ce-sum', root); s.hidden = false; s.innerHTML += '<div>' + esc(loose.join(' ')) + '</div>'; } } else { const s = $('#ce-sum', root); s.hidden = false; s.textContent = err.message; } }
  };
  $('#ce-save', root).onclick = () => save(false); $('#ce-sub', root).onclick = () => save(true);
  drawLines(); if (H.department) loadLots();
}
