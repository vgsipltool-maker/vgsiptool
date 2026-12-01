'use strict';
/* ---------- Production & Reports › Daily Cutting Report ----------
   Actual daily cutting: one entry holds any number of Back / Side / Other sizes. The register shows one row per size; every count and total
   on this page treats an entry as ONE entry. Nothing here touches stock or Sales; the Sales Order is only a validated reference.
   Reuses the Resin report's drawer shell, CSV helper and date helpers (86-prod-resin.js / 84-rm-consumption.js). */
const CUT = { tab: 'monthly', date: '', start: '', end: '', purpose: '', q: '', tbl: {}, data: null, meta: null, open: '' };
Object.assign(RM_ACT, { CUT_CREATE: 'Cutting entry created', CUT_UPDATE: 'Cutting entry edited' });

/* Make the existing "Daily Cutting Report" menu item live. It is registered as "coming soon" by the Resin file; replace that one item, never the group. */
(function () {
  const mods = (window.NAV_MODULES = window.NAV_MODULES || []);
  let g = mods.filter((m) => m.key === 'prod')[0];
  if (!g) { g = { key: 'prod', label: 'Production & Reports', icon: 'prod', requires: 'prod.cut.report', home: '#prod/cutting', items: [] }; mods.push(g); }
  const i = g.items.findIndex((x) => x[1] === 'Daily Cutting Report');
  if (i >= 0) g.items[i] = ['#prod/cutting', 'Daily Cutting Report']; else g.items.push(['#prod/cutting', 'Daily Cutting Report']);
})();
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  if (h !== 'prod/cutting') return null;
  return { nav: 'prod/cutting', crumb: 'Production & Reports › Daily Cutting Report', run: () => (can('prod.cut.report') ? pageProdCutting(pg) : (pg.innerHTML = pageHead('Daily Cutting Report', '') + '<div class="banner warn">Your role cannot open Production reports.</div>')) };
});

/* ---- the arithmetic (the server repeats it; this only drives the live display) ---- */
const cutNum = (v) => { v = String(v == null ? '' : v).replace(/,/g, '').trim(); return v === '' ? NaN : Number(v); };
const cutPos = (v) => { const n = cutNum(v); return isFinite(n) && n > 0 ? n : NaN; };
const cutPcs = (v) => { const n = cutNum(v); return isFinite(n) && n > 0 && Math.floor(n) === n ? n : NaN; };
/** CBM of one size, unrounded: L × W × H × Pcs ÷ 1,000,000,000 (mm). NaN until all four are valid. */
const cutCbm = (r) => { const l = cutPos(r.length_mm), w = cutPos(r.width_mm), h = cutPos(r.height_mm), p = cutPcs(r.pieces); return isNaN(l + w + h + p) ? NaN : (l * w * h * p) / 1e9; };
const cutQ = (n) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 }));   // dimensions, whole numbers
const cutInt = (n) => Number(n || 0).toLocaleString('en-IN');
const cutDash = (v) => (v ? esc(v) : '<span class="muted">—</span>');

/* ---- register columns: one per cutting size ---- */
const CUT_COLS = [
  { key: 'month', label: 'Month', csv: (r) => r.month, html: (r) => esc(prrMonth(r.month)) },
  { key: 'date', label: 'Date', csv: (r) => r.date, html: (r) => fmtDate(r.date) },
  { key: 'entry_id', label: 'Cutting Entry ID', csv: (r) => r.entry_id, html: (r) => '<a href="#" class="lnk mono" data-a="view" data-id="' + esc(r.entry_id) + '">' + esc(r.entry_id) + '</a>' },
  { key: 'order_id', label: 'Sales Order ID', csv: (r) => r.order_id || '', html: (r) => (r.order_id ? '<span class="mono">' + esc(r.order_id) + '</span>' : '<span class="muted" title="Not linked to a Sales Order">—</span>') },
  { key: 'purpose', label: 'Production Purpose', csv: (r) => r.purpose, html: (r) => esc(r.purpose) },
  { key: 'flute', label: 'Flute', csv: (r) => r.flute, html: (r) => cutDash(r.flute) },
  { key: 'component', label: 'Component', csv: (r) => r.component, html: (r) => esc(r.component) },
  { key: 'length_mm', label: 'L (mm)', num: 1, csv: (r) => r.length_mm, html: (r) => cutQ(r.length_mm) },
  { key: 'width_mm', label: 'W (mm)', num: 1, csv: (r) => r.width_mm, html: (r) => cutQ(r.width_mm) },
  { key: 'height_mm', label: 'H (mm)', num: 1, csv: (r) => r.height_mm, html: (r) => cutQ(r.height_mm) },
  { key: 'pieces', label: 'Pcs', num: 1, csv: (r) => r.pieces, html: (r) => cutInt(r.pieces) },
  { key: 'cbm', label: 'CBM', num: 1, csv: (r) => r.cbm, html: (r) => rcn3(r.cbm) },
  { key: 'act', label: 'Actions', nosort: 1, html: (r) => '<div class="prr-acts"><button class="btn sm" data-a="view" data-id="' + esc(r.entry_id) + '">View</button></div>' }];
CUT_COLS.forEach((c) => { if (c.csv) c.sortVal = (r) => { const v = c.csv(r); return v == null ? '' : v; }; });

const cutMeta = async (force) => { if (!CUT.meta || force) CUT.meta = await api('prod.cut.meta'); return CUT.meta; };

/** The filtered register exactly as shown (every size row, all pages) as a clean table: it opens straight into a spreadsheet. */
function cutExport(rows, name) {
  const cols = CUT_COLS.filter((c) => c.csv);
  prrCsv(name || 'daily-cutting-report', [cols.map((c) => c.label)].concat(rows.map((r) => cols.map((c) => c.csv(r)))));
}

/* ====================================================== the report page ====================================================== */
async function pageProdCutting(root) {
  let meta; try { meta = await cutMeta(true); } catch (e) { root.innerHTML = pageHead('Daily Cutting Report', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const today = meta.today || rcnToday(); if (!CUT.date) CUT.date = today; if (!CUT.start) { CUT.end = today; CUT.start = rcnAdd(today, -6); }
  root.innerHTML = pageHead('Daily Cutting Report', 'Actual cutting by day, with every size cut. Each size is one row; each entry counts once.',
    (can('prod.cut.save') ? '<button class="btn primary" id="cu-new">' + icon('plus') + 'New Cutting Entry</button>' : '') + '<button class="btn" id="cu-exp">Export CSV</button>') + '<div id="cu-body" class="loading">Loading…</div>';
  const body = $('#cu-body', root); let seq = 0;
  if ($('#cu-new', root)) $('#cu-new', root).onclick = () => cutForm(null, (id) => { CUT.open = id || ''; load(true); });
  $('#cu-exp', root).onclick = () => { if (!CUT.data) return; if (!CUT.data.rows.length) { toast('There are no rows in this view to export.', 'err'); return; } cutExport(CUT.data.rows); };

  const params = () => {
    if (CUT.tab === 'today') return { mode: 'daily', date: today };
    if (CUT.tab === 'yesterday') return { mode: 'daily', date: rcnAdd(today, -1) };
    if (CUT.tab === 'custom') return { mode: 'custom', start: CUT.start, end: CUT.end };
    return { mode: CUT.tab, date: CUT.date };
  };
  async function load(rebuild) {
    const mine = ++seq;
    if (CUT.tab === 'custom' && (!CUT.start || !CUT.end || CUT.end < CUT.start)) { if (!$('#cu-kpis', root)) draw(null); $('#cu-state', root).innerHTML = '<div class="banner warn">Choose a start date and an end date (the end cannot be before the start).</div>'; return; }
    let d; try { d = await api('prod.cut.report', Object.assign(params(), { filters: { purpose: CUT.purpose, q: CUT.q } })); }
    catch (e) { if (mine === seq && root.contains(body)) body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    if (mine !== seq || !root.contains(body)) return;   // a newer request, or the user has left this page
    CUT.data = d; draw(d, rebuild);
    if (CUT.open) { const id = CUT.open; CUT.open = ''; cutView(id, () => load(true)); }
  }
  function draw(d, rebuild) {
    body.className = '';
    if (!$('#cu-kpis', root) || rebuild) {
      const tab = (k, l) => '<button data-t="' + k + '" class="' + (CUT.tab === k ? 'on' : '') + '">' + l + '</button>';
      body.innerHTML = '<div class="panel"><div class="pb cn-period"><div class="seg" id="cu-tabs">' + tab('today', 'Today') + tab('yesterday', 'Yesterday') + tab('weekly', 'Weekly') + tab('monthly', 'Monthly') + tab('custom', 'Custom range') + '</div>' +
        '<div class="cn-nav"><button class="btn sm" id="cu-prev" aria-label="Previous period">‹ Previous</button><span id="cu-pick"></span><button class="btn sm" id="cu-next" aria-label="Next period">Next ›</button></div><div class="cn-range" id="cu-range"></div></div><div id="cu-state"></div></div>' +
        '<div class="toolbar cn-filters" id="cu-filters"></div><div id="cu-kpis"></div>';
      bindPeriod(); drawFilters();
    }
    if (!d) return;
    drawPicker(); $('#cu-range', root).innerHTML = '<b>' + esc(rcnRangeLabel(d.period.start, d.period.end)) + '</b> <span class="muted small">' + d.period.days + ' day' + (d.period.days > 1 ? 's' : '') + '</span>';
    $('#cu-state', root).innerHTML = d.period.incomplete ? '<div class="banner"><span><b>This period is not finished.</b> Totals will grow as more entries are recorded.</span></div>' : '';
    drawKpis(d);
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
  /* The filter row is built once, so typing in Search never loses focus while the register reloads. */
  function drawFilters() {
    $('#cu-filters', root).innerHTML = '<div class="f"><label for="cf-purpose">Production Purpose</label>' + rmSel('id="cf-purpose"', meta.purposes.map((x) => [x, x]), CUT.purpose, 'All purposes') + '</div>' +
      '<div class="f wide"><label for="cf-q">Search Sales Order ID / Flute</label><input id="cf-q" type="search" placeholder="e.g. SO-2026-0012, EB, CUT-2026-0004" value="' + esc(CUT.q) + '" autocomplete="off"></div>' +
      '<div class="f"><label>&nbsp;</label><button class="btn" id="cf-clear">Clear Filters</button></div>';
    $('#cf-purpose', root).onchange = (e) => { CUT.purpose = e.target.value; CUT.tbl.page = 1; load(); };
    $('#cf-q', root).oninput = debounce((e) => { CUT.q = e.target.value.trim(); CUT.tbl.page = 1; load(); }, 250);
    $('#cf-clear', root).onclick = () => { CUT.purpose = ''; CUT.q = ''; CUT.tab = 'monthly'; CUT.date = today; CUT.tbl = {}; $('#cf-purpose', root).value = ''; $('#cf-q', root).value = ''; $$('#cu-tabs button', root).forEach((x) => x.classList.toggle('on', x.dataset.t === 'monthly')); drawPicker(); load(); };
  }
  function drawKpis(d) {
    const K = d.kpi, card = (label, v, unit, note) => '<div class="kcard"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div><small class="muted">' + (note || '&nbsp;') + '</small></div>';
    const filtered = CUT.purpose || CUT.q;
    $('#cu-kpis', root).innerHTML = '<div class="kgrid cut-kpis">' + card('Total Entries', cutInt(K.entries), '', 'Each entry counted once') + card('Total Cut Pieces', cutInt(K.pieces), 'pcs', '') + card('Total Cutting CBM', rcn3(K.cbm), 'CBM', '') +
      card('Sizes Processed', cutInt(K.sizes), '', 'Size rows in the register') + '</div>' +
      '<div class="panel"><div class="ph"><h3>Daily Cutting Register</h3><span class="muted small" id="cu-count"></span></div><div class="pb"><div class="small muted cut-note">One row per cutting size. Rows of the same entry share its Cutting Entry ID. Scroll sideways on a small screen.' + (filtered ? ' <b>Filters applied.</b>' : '') + '</div><div id="cu-reg" class="cut-reg"></div></div></div>';
    drawReg();
  }
  function drawReg() {
    const rows = CUT.data.rows, box = $('#cu-reg', root);
    $('#cu-count', root).textContent = cutInt(rows.length) + ' size row' + (rows.length === 1 ? '' : 's') + ' in ' + cutInt(CUT.data.kpi.entries) + ' entr' + (CUT.data.kpi.entries === 1 ? 'y' : 'ies');
    if (!rows.length) { box.innerHTML = rmNone(CUT.purpose || CUT.q ? 'No cutting entries match these filters. Change or clear them.' : 'No cutting recorded in this period.' + (can('prod.cut.save') ? ' Use New Cutting Entry to record a day’s cutting.' : '')); return; }
    const t = tableHtml(CUT_COLS, rows, { state: CUT.tbl, pageSize: 25, rowAttr: (r) => (r.row_no === 1 ? 'class="cut-first"' : '') });
    box.innerHTML = t.html.replace('<table class="t">', '<table class="t prr-t cut-t">');
    bindTable(box, CUT.tbl, drawReg);
    $$('[data-a="view"]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); cutView(b.dataset.id, () => load(true)); });
  }
  load(true);
}

/* ====================================================== details drawer ====================================================== */
async function cutView(id, onChanged) {
  const dr = prrDrawerShell(id, 'Cutting entry', true), ov = dr.el;
  let g; try { g = await api('prod.cut.get', { entry_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = g.entry, rows = g.sizes.map((s) => Object.assign({ entry_id: h.cutting_entry_id, month: h.month, date: h.cutting_date, order_id: h.order_id, purpose: h.purpose, flute: h.flute, row_no: s.row_no }, s));
  const so = h.order_id ? '<span class="mono">' + esc(h.order_id) + '</span>' + (g.order && g.order.customer_name ? ' <span class="muted small">' + esc(g.order.customer_name) + (g.order.status === 'Cancelled' ? ' · order now cancelled' : '') + '</span>' : '') : '';
  const tbl = '<div class="tbl-wrap"><table class="t cut-sizes"><thead><tr><th>#</th><th>Component</th><th class="num">L (mm)</th><th class="num">W (mm)</th><th class="num">H (mm)</th><th class="num">Pcs</th><th class="num">CBM</th></tr></thead><tbody>' +
    g.sizes.map((s) => '<tr><td class="muted">' + s.row_no + '</td><td>' + esc(s.component) + '</td><td class="num">' + cutQ(s.length_mm) + '</td><td class="num">' + cutQ(s.width_mm) + '</td><td class="num">' + cutQ(s.height_mm) + '</td><td class="num">' + cutInt(s.pieces) + '</td><td class="num">' + rcn3(s.cbm) + '</td></tr>').join('') +
    '</tbody><tfoot><tr class="cut-tot"><td colspan="2"><b>Total · ' + h.total_sizes + ' size' + (h.total_sizes === 1 ? '' : 's') + '</b></td><td></td><td></td><td></td><td class="num"><b>' + cutInt(h.total_pieces) + '</b></td><td class="num"><b>' + rcn3(h.total_cbm) + '</b></td></tr></tfoot></table></div>';
  $('#dr-b', ov).innerHTML = '<div class="kv dr-kv wide3">' + [rmKv('Cutting Entry ID', '<span class="mono">' + esc(h.cutting_entry_id) + '</span>'), rmKv('Cutting Date', esc(fmtDate(h.cutting_date))), rmKv('Month', esc(prrMonth(h.month))),
    rmKv('Production Purpose', esc(h.purpose)), rmKv('Sales Order ID', so), rmKv('Flute', esc(h.flute)),
    rmKv('Total Cutting Sizes', cutInt(h.total_sizes)), rmKv('Total Pieces', cutInt(h.total_pieces)), rmKv('Total CBM', rcn3(h.total_cbm)), rmKv('Remarks', esc(h.remarks)),
    rmKv('Created By', esc(h.created_by) + ' <span class="muted small">' + fmtTs(h.created_at) + '</span>'), rmKv('Updated By', esc(h.updated_by) + ' <span class="muted small">' + fmtTs(h.updated_at) + '</span>')].join('') + '</div>' +
    '<div class="dr-act-row">' + (can('prod.cut.save') ? '<button class="btn" id="ac-edit">' + icon('edit') + 'Edit entry</button>' : '') + '<button class="btn" id="ac-export">Export CSV</button></div>' +
    '<h3 class="rd-sub">Cutting sizes</h3>' + tbl + '<h3 class="rd-sub">History</h3>' + rmAuditHtml(g.history);
  const el = (x) => $('#' + x, ov);
  if (el('ac-edit')) el('ac-edit').onclick = () => { dr.close(); cutForm(g, (sid) => { CUT.open = sid || id; onChanged(); }); };
  el('ac-export').onclick = () => cutExport(rows, 'cutting-entry-' + id);
}

/* ====================================================== new / edit entry ====================================================== */
async function cutForm(existing, onDone) {
  let meta; try { meta = await cutMeta(); } catch (e) { toast(e.message, 'err'); return; }
  const E = existing ? existing.entry : null, editing = !!E;
  const H = editing ? { cutting_date: E.cutting_date, purpose: E.purpose, flute: E.flute, remarks: E.remarks } : { cutting_date: meta.today, purpose: '', flute: '', remarks: '' };
  const blank = (comp) => ({ cutting_size_id: '', component: comp || 'Back', length_mm: '', width_mm: '', height_mm: '', pieces: '' });
  const st = { id: editing ? E.cutting_entry_id : '', version: editing ? E.version : undefined, rid: uid(), saving: false, order: editing && existing.order ? existing.order : null, results: [], ol: 0,
    rows: editing ? existing.sizes.map((s) => ({ cutting_size_id: s.cutting_size_id, component: s.component, length_mm: s.length_mm, width_mm: s.width_mm, height_mm: s.height_mm, pieces: s.pieces })) : [blank()] };
  const dr = prrDrawerShell(editing ? 'Edit ' + E.cutting_entry_id : 'New Cutting Entry', editing ? 'Changes are saved against this same entry, and the history is kept.' : 'Record what was actually cut. Add every size cut, then save once.', true), ov = dr.el;

  $('#dr-b', ov).innerHTML = '<div class="banner crit" id="cf-sum" hidden></div>' +
    '<div class="prr-sec"><h3>01 · Cutting Information</h3><div class="grid prr-grid">' +
    fld('Cutting Date', 'cutting_date', H.cutting_date, { type: 'date', req: 1, attrs: 'max="' + meta.today + '"' }) +
    '<div class="f"><label>Month <span class="small muted">(automatic)</span></label><div class="prr-auto" id="cf-month">—</div></div>' +
    fld('Production Purpose', 'purpose', H.purpose, { type: 'select', options: meta.purposes, req: 1 }) +
    '<div class="f cut-order" data-field="order_id" id="cf-ofield" hidden><label for="cf-oq">Sales Order ID <span class="req">*</span></label><div id="cf-obox"></div><div class="hint">Choose from the orders in the Sales module.</div><div class="err"></div></div>' +
    fld('Flute', 'flute', H.flute, { req: 1, max: 40, ph: 'e.g. E, B, EB', hint: 'Typed by hand; there is no fixed list.' }) +
    '<div class="f"><label>Cutting Entry ID <span class="small muted">(system)</span></label><div class="prr-auto">' + (editing ? esc(E.cutting_entry_id) : 'Assigned when saved') + '</div></div>' +
    fld('Remarks', 'remarks', H.remarks, { type: 'textarea', max: 500, cls: 'span2', rows: 2 }) + '</div></div>' +
    '<div class="prr-sec"><h3>02 · Cutting Size Details</h3><div class="small muted prr-note">One row per size cut. Mix Back, Side and Other sizes freely in one entry. CBM = L × W × H × Pcs ÷ 1,000,000,000 (dimensions in mm).</div><div id="cf-rows"></div>' +
    '<div class="prr-addrow"><button class="btn" id="cf-add">' + icon('plus') + 'Add Another Size</button></div></div>';
  $('#dr-f', ov).hidden = false;
  $('#dr-f', ov).innerHTML = '<span class="cut-h3">03 · Entry Summary</span><div class="prr-sum cut-sum" id="cf-tot"></div><span class="grow"></span><button class="btn" id="cf-cancel">Cancel</button><button class="btn primary" id="cf-save">Save Cutting Entry</button>';
  $('#cf-cancel', ov).onclick = dr.close;

  /* ---- Sales Order: a searchable list fed by the Sales module ---- */
  const ofield = $('#cf-ofield', ov), isOrder = () => val(ov, 'purpose') === 'Sales Order';
  function drawOrder() {
    const box = $('#cf-obox', ov);
    if (st.order) {
      box.innerHTML = '<div class="cut-chip"><div><b class="mono">' + esc(st.order.order_id) + '</b> <span class="muted">' + esc(st.order.customer_name || '') + '</span>' + (st.order.models && st.order.models.length ? '<div class="small muted">' + esc(st.order.models.join(', ')) + '</div>' : '') + '</div><button class="btn sm" id="cf-ochange" type="button">Change</button></div>';
      $('#cf-ochange', ov).onclick = () => { st.order = null; drawOrder(); const i = $('#cf-oq', ov); if (i) i.focus(); };
      return;
    }
    box.innerHTML = '<input id="cf-oq" type="search" placeholder="Search by Sales Order ID, customer or model…" autocomplete="off" aria-label="Search Sales Orders"><div class="cut-olist" id="cf-olist" role="listbox"></div>';
    const find = debounce(async () => {
      const q = $('#cf-oq', ov) ? $('#cf-oq', ov).value : '', mine = ++st.ol;
      try { const r = await api('prod.cut.orders', { q: q }); if (mine !== st.ol || !$('#cf-olist', ov)) return; st.results = r.orders; paintList(r.total); }
      catch (e) { if ($('#cf-olist', ov)) $('#cf-olist', ov).innerHTML = '<div class="small cut-oempty">' + esc(e.message) + '</div>'; }
    }, 200);
    $('#cf-oq', ov).oninput = find; $('#cf-oq', ov).onfocus = () => { if (!st.results.length) find(); else paintList(); };
    function paintList(total) {
      const l = $('#cf-olist', ov); if (!l) return;
      l.innerHTML = st.results.length ? st.results.map((o, i) => '<button type="button" class="cut-opt" role="option" data-oi="' + i + '"><b class="mono">' + esc(o.order_id) + '</b> <span>' + esc(o.customer_name) + '</span><span class="small muted">' + esc((o.models || []).join(', ')) + '</span></button>').join('') +
        (total > st.results.length ? '<div class="small muted cut-oempty">Showing ' + st.results.length + ' of ' + total + '. Type to narrow the list.</div>' : '') : '<div class="small muted cut-oempty">No matching Sales Order. Cancelled orders are not offered.</div>';
      $$('[data-oi]', l).forEach((b) => b.onclick = () => { st.order = st.results[+b.dataset.oi]; const w = $('#cf-ofield', ov); w.classList.remove('bad'); $('.err', w).textContent = ''; drawOrder(); });
    }
  }
  function syncPurpose() {
    ofield.hidden = !isOrder();
    if (isOrder() && !st.results.length && !st.order) { /* list loads when the search box is focused */ }
  }

  /* ---- Section 02: the size rows. Typing updates the numbers only; the table is redrawn on add/remove, so focus is never lost. ---- */
  const LP = (i, k) => 'data-lp="sizes[' + i + '].' + k + '" data-i="' + i + '" data-k="' + k + '"';
  function drawRows() {
    const one = st.rows.length === 1;
    $('#cf-rows', ov).innerHTML = '<div class="tbl-wrap"><table class="t lines cut-lines"><thead><tr><th>#</th><th>Component</th><th class="num">L (mm)</th><th class="num">W (mm)</th><th class="num">H (mm)</th><th class="num">Pcs</th><th class="num">CBM</th><th></th></tr></thead><tbody>' +
      st.rows.map((r, i) => '<tr><td class="muted">' + (i + 1) + '</td><td>' + rmSel(LP(i, 'component') + ' aria-label="Component"', meta.components.map((x) => [x, x]), r.component, false) + '</td>' +
        ['length_mm', 'width_mm', 'height_mm', 'pieces'].map((k) => '<td class="num"><input class="num" inputmode="decimal" ' + LP(i, k) + ' value="' + esc(r[k]) + '" aria-label="' + { length_mm: 'Length', width_mm: 'Width', height_mm: 'Height', pieces: 'Pieces' }[k] + '" autocomplete="off"></td>').join('') +
        '<td class="num cut-cbm" id="cf-c' + i + '"></td><td class="act"><button class="btn sm" type="button" data-rm="' + i + '" aria-label="Remove size ' + (i + 1) + '"' + (one ? ' disabled title="An entry needs at least one size"' : '') + '>' + icon('trash') + 'Remove</button></td></tr>').join('') + '</tbody></table></div>';
    $$('[data-k]', ov).forEach((x) => x.addEventListener(x.tagName === 'SELECT' ? 'change' : 'input', () => { st.rows[+x.dataset.i][x.dataset.k] = x.value; calc(); }));
    $$('[data-rm]', ov).forEach((b) => b.onclick = () => { if (st.rows.length > 1) { st.rows.splice(+b.dataset.rm, 1); drawRows(); } });
    calc();
  }
  /** Live per-size CBM and entry totals. The total is the sum of the UNROUNDED sizes; only the display is rounded. */
  function calc() {
    let cbm = 0, pcs = 0;
    st.rows.forEach((r, i) => {
      const c = cutCbm(r), cell = $('#cf-c' + i, ov); if (cell) cell.textContent = isNaN(c) ? '—' : rcn3(c);
      if (!isNaN(c)) cbm += c; const p = cutPcs(r.pieces); if (!isNaN(p)) pcs += p;
    });
    $('#cf-tot', ov).innerHTML = '<span>Total Sizes <b>' + st.rows.length + '</b></span><span>Total Pieces <b>' + cutInt(pcs) + '</b></span><span class="tot">Total CBM <b>' + rcn3(cbm) + '</b></span>';
    const d = val(ov, 'cutting_date'); $('#cf-month', ov).textContent = /^\d{4}-\d{2}-\d{2}$/.test(d) ? prrMonth(d.slice(0, 7)) : '—';
  }
  $('#cf-add', ov).onclick = () => { st.rows.push(blank(st.rows.length ? st.rows[st.rows.length - 1].component : 'Back')); drawRows(); const sels = $$('[data-k="component"]', ov); if (sels.length) sels[sels.length - 1].focus(); };
  $('[data-f="cutting_date"]', ov).addEventListener('input', calc);
  $('[data-f="purpose"]', ov).addEventListener('change', syncPurpose);

  /* ---- save: all-or-nothing on the server; one request id per open form, so a repeated click or retry can never create a second entry ---- */
  const showErr = (err) => {
    const s = $('#cf-sum', ov);
    if (err.code === 'VALIDATION') { const loose = rmShowErrors(ov, '#cf-sum', err.details, 'Please fix'); if (loose.length) { s.hidden = false; s.innerHTML += '<div>' + esc(loose.join(' ')) + '</div>'; } }
    else { s.hidden = false; s.innerHTML = esc(err.message || 'Could not save.') + (err.code === 'CONFLICT' ? ' <b>Close this form and reopen the entry to see the latest version.</b>' : ''); }
    s.scrollIntoView({ block: 'nearest' });
    const first = $('.f.bad, .bad', ov); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  $('#cf-save', ov).onclick = async () => {
    if (st.saving) return; st.saving = true; const btn = $('#cf-save', ov); btn.disabled = true; btn.textContent = 'Saving…';
    const header = { cutting_date: val(ov, 'cutting_date'), purpose: val(ov, 'purpose'), order_id: isOrder() && st.order ? st.order.order_id : '', flute: val(ov, 'flute'), remarks: val(ov, 'remarks') };
    const payload = { request_id: st.rid, entry_id: st.id || undefined, expected_version: st.id ? st.version : undefined, header: header,
      sizes: st.rows.map((r) => ({ cutting_size_id: r.cutting_size_id || undefined, component: r.component, length_mm: r.length_mm, width_mm: r.width_mm, height_mm: r.height_mm, pieces: r.pieces })) };
    try {
      const r = await api('prod.cut.save', payload);
      dr.close(); toast((editing ? 'Cutting entry updated: ' : 'Cutting entry saved: ') + r.entry_id + ' · ' + r.total_sizes + ' size' + (r.total_sizes === 1 ? '' : 's') + ' · ' + cutInt(r.total_pieces) + ' pcs · ' + rcn3(r.total_cbm) + ' CBM'); onDone(r.entry_id);
    } catch (err) { st.saving = false; btn.disabled = false; btn.textContent = 'Save Cutting Entry'; showErr(err); }
  };
  drawOrder(); syncPurpose(); drawRows();
}
