'use strict';
/* ---------- Finished Goods Department, part 2: Stock Report, Stock Adjustments & Transfers ----------
   Every number on these screens is worked out by the backend (fgr.* / fga.*): opening and closing balances are replayed from the movement ledger as at the
   period dates, adjustments are append-only records, and nothing here edits a balance directly. The routes for all four new screens are registered here. */
Object.assign(RM_ACT, { FG_ADJ_REQUEST: 'Stock correction requested', FG_ADJ_POST: 'Stock correction posted', FG_ADJ_APPROVE: 'Stock correction approved', FG_ADJ_REJECT: 'Stock correction rejected', FG_ADJ_REVERSE: 'Stock correction reversed', FG_LOC_TRANSFER: 'Location transfer posted', FG_TRANSFER_REVERSE: 'Location transfer reversed',
  FGV_START: 'Physical verification started', FGV_SUBMIT: 'Physical verification submitted', FGV_ABANDON: 'Physical verification abandoned', FGV_UNLISTED_ADD: 'Unlisted stock counted', FGV_UNLISTED_REMOVE: 'Unlisted stock removed', FGV_CONFIG: 'Verification tracking start set' });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  const deny = (m) => (pg.innerHTML = pageHead('Finished Goods Department', '') + '<div class="banner warn">' + esc(m || 'Your role cannot open this screen.') + '</div>');
  const T = 'Finished Goods Department › ';
  if (h === 'fg/report') return { nav: 'fg/report', crumb: T + 'Stock Report', run: () => (can('fgr.report') ? pageFgReport(pg) : deny()) };
  if (h === 'fg/adjust') return { nav: 'fg/adjust', crumb: T + 'Stock Adjustments & Transfers', run: () => (can('fga.register') ? pageFgAdjust(pg) : deny()) };
  if (h === 'fg/verify') return { nav: 'fg/verify', crumb: T + 'Stock Verification', run: () => (can('fgv.status') ? pageFgVerify(pg) : deny('Your role cannot open Stock Verification.')) };
  if (h === 'fg/ageing') return { nav: 'fg/ageing', crumb: T + 'Stock Ageing & Dead Stock', run: () => (can('fgg.ageing') ? pageFgAgeing(pg) : deny()) };
  return null;
});

/* ---------------------------------------------------------------- shared pieces ---------------------------------------------------------------- */
const fgsIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const fgsDims = (r) => pkQ(r.length_mm) + ' × ' + pkQ(r.width_mm) + ' × ' + pkQ(r.thickness_mm);
const fgsNote = () => (window.__PREVIEW ? '<div class="banner fgs-note"><b>Preview mode.</b> This preview runs the real backend rules against demo data kept in this browser. In the deployed app the same screens read and write your Google Sheet, and nothing is kept in the browser.</div>' : '');
const fgsErr = (e) => (e.details && e.details[0] ? e.details.map((d) => d.message).join(' ') : e.message);
const fgsStatusPill = (s) => '<span class="pill ' + ({ Approved: 'ok', 'Pending Approval': 'warn', Rejected: 'bad', 'Not required': '' }[s] || '') + '">' + esc(s) + '</span>';
function fgsXlsx(file, sheets) {
  if (window.__PREVIEW) { toast('Excel download is switched off in the preview. It works in the deployed app; Export CSV copies the data to the clipboard here.', 'err'); return; }
  const blob = pkxWorkbook(sheets), a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = file + '.xlsx'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const fgsH = (a) => a.map((v) => ({ v, s: 1 })), fgsB = (v) => ({ v, s: 4 });
/** Sheet cell for a typed column: 'int' → whole number style, 'cbm' → 3 decimals. */
const fgsCell = (v, n) => (n === 'cbm' ? { v, s: 2 } : n === 'int' && typeof v === 'number' ? { v, s: 3 } : v);

/* ====================================================== B. Stock Report ====================================================== */
const FGR = { mode: 'weekly', date: '', month: '', start: '', end: '', party: '', model: '', type: '', status: 'All', location: '', q: '', data: null, combos: {}, open: {}, exp: 'auto', per: 10, page: 1, hid: null };
const fgrN2 = (v) => (v === '' || v === null || v === undefined ? '<span class="muted">—</span>' : /^-?\d+(\.\d+)?$/.test(String(v)) ? dcN2(v) : esc(v));
const FGR_F2 = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
/** Screen columns after the tree label. g = group-level summable, n = whole pieces, c = CBM (2 dp). `opt` columns are off by default; `auto` columns appear by themselves when a filter makes them part of the reconciliation. */
const FGR_SC = [
  { k: 'component', l: 'Pad Type', cls: 'ctr' }, { k: 'flute', l: 'Flute', cls: 'ctr' },
  { k: 'opening_pcs', l: 'Opening Qty (pcs)', n: 1 }, { k: 'inward_pcs', l: 'Inward Qty (pcs)', n: 1 }, { k: 'packed_pcs', l: 'Packed Qty (pcs)', n: 1 }, { k: 'unpacked_pcs', l: 'Unpacked Qty (pcs)', n: 1 },
  { k: 'dispatched_pcs', l: 'Dispatched Qty (pcs)', n: 1 }, { k: 'net_adj_returns_pcs', l: 'Net Adjustments & Returns (pcs)', n: 1, sg: 1 }, { k: 'closing_pcs', l: 'Closing Qty (pcs)', n: 1, strong: 1 }, { k: 'closing_cbm', l: 'Closing CBM', c: 1, strong: 1 },
  { k: 'packed_during_pcs', l: 'Packed in Period (pcs)', n: 1, opt: 1 }, { k: 'conversion_pcs', l: 'Packing Conversion, net (pcs)', n: 1, sg: 1, opt: 1, auto: 'status' }, { k: 'transfers_pcs', l: 'Location Transfers, net (pcs)', n: 1, sg: 1, opt: 1, auto: 'location' },
  { k: 'length_mm', l: 'Length (mm)', d: 1, opt: 1 }, { k: 'width_mm', l: 'Width (mm)', d: 1, opt: 1 }, { k: 'thickness_mm', l: 'Thickness (mm)', d: 1, opt: 1 }, { k: 'distributor', l: 'Distributor (mm)', d: 1, opt: 1 }];
/** Export columns: the full set (identity, every movement, closing). `n` int, `c` CBM and `d` measurements all go out with 2 dp where decimal. */
const FGR_COLS = [
  { key: 'party_name', label: 'Party', csv: (r) => r.party_name }, { key: 'model_name', label: 'Model', csv: (r) => r.model_name }, { key: 'component', label: 'Pad Type', csv: (r) => r.component },
  { key: 'length_mm', label: 'Length (mm)', n: 'dec', csv: (r) => r.length_mm }, { key: 'width_mm', label: 'Width (mm)', n: 'dec', csv: (r) => r.width_mm }, { key: 'thickness_mm', label: 'Height / Thickness (mm)', n: 'dec', csv: (r) => r.thickness_mm },
  { key: 'distributor', label: 'Distributor (mm)', n: 'dec', csv: (r) => (/^\d+(\.\d+)?$/.test(String(r.distributor)) ? Number(r.distributor) : r.distributor) }, { key: 'flute', label: 'Flute', csv: (r) => r.flute },
  { key: 'opening_pcs', label: 'Opening Qty (Pcs)', n: 'int', csv: (r) => r.opening_pcs }, { key: 'inward_pcs', label: 'Inward Qty (Pcs)', n: 'int', csv: (r) => r.inward_pcs },
  { key: 'packed_pcs', label: 'Packed Qty (Pcs)', n: 'int', csv: (r) => r.packed_pcs }, { key: 'unpacked_pcs', label: 'Unpacked Qty (Pcs)', n: 'int', csv: (r) => r.unpacked_pcs },
  { key: 'dispatched_pcs', label: 'Dispatched Qty (Pcs)', n: 'int', csv: (r) => r.dispatched_pcs }, { key: 'net_adj_returns_pcs', label: 'Net Adjustments & Returns (Pcs)', n: 'int', csv: (r) => r.net_adj_returns_pcs },
  { key: 'closing_pcs', label: 'Closing Qty (Pcs)', n: 'int', csv: (r) => r.closing_pcs }, { key: 'closing_cbm', label: 'Closing CBM', n: 'cbm', csv: (r) => r.closing_cbm },
  { key: 'packed_during_pcs', label: 'Packed in Period (Pcs)', n: 'int', csv: (r) => r.packed_during_pcs }, { key: 'conversion_pcs', label: 'Packing Conversion, net (Pcs)', n: 'int', csv: (r) => r.conversion_pcs }, { key: 'transfers_pcs', label: 'Location Transfers, net (Pcs)', n: 'int', csv: (r) => r.transfers_pcs },
];
const fgrXc = (v, n) => (n === 'cbm' || (n === 'dec' && typeof v === 'number') ? { v, s: 5 } : n === 'int' && typeof v === 'number' ? { v, s: 3 } : v);
const fgrCc = (v, n) => (n === 'cbm' || (n === 'dec' && typeof v === 'number') ? FGR_F2(v) : v);
function fgrParams() {
  const F = FGR;
  return { mode: F.mode, date: F.date, month: F.month, start: F.start, end: F.end, party: F.party, model: F.model, type: F.type, status: F.status, location: F.location, q: F.q };
}
const fgrShift = (mode, date, month, dir) => {
  if (mode === 'monthly') { const [y, m] = month.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + dir, 1)); return { month: d.toISOString().slice(0, 7) }; }
  const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + (mode === 'weekly' ? 7 : 1) * dir); return { date: d.toISOString().slice(0, 10) };
};
function fgrTree(rows) {
  const parties = [], pm = {}, SUM = ['opening_pcs', 'inward_pcs', 'packed_pcs', 'unpacked_pcs', 'dispatched_pcs', 'net_adj_returns_pcs', 'closing_pcs', 'closing_cbm', 'packed_during_pcs', 'conversion_pcs', 'transfers_pcs'], z = () => SUM.reduce((o, k) => { o[k] = 0; return o; }, {});
  rows.forEach((r, i) => {
    const pk = r.party_key || '__general'; let p = pm[pk]; if (!p) { p = pm[pk] = Object.assign({ key: pk, name: r.party_name, general: pk === '__general' || r.party_name === 'General Stock', models: [], mm: {}, specs: 0 }, z()); parties.push(p); }
    const mk = r.model_name || '(no model)'; let m = p.mm[mk]; if (!m) { m = p.mm[mk] = Object.assign({ key: pk + '|' + mk, name: mk, rows: [] }, z()); p.models.push(m); }
    m.rows.push(i); p.specs++; SUM.forEach((k) => { m[k] += r[k] || 0; p[k] += r[k] || 0; });
  });
  parties.sort((a, b) => (a.general ? 1 : b.general ? -1 : a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)); parties.forEach((p) => p.models.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)));
  return parties;
}
async function pageFgReport(root) {
  const F = FGR; let seq = 0; F.combos = {}; if (!F.hid) F.hid = FGR_SC.reduce((h, c) => { if (c.opt) h[c.k] = 1; return h; }, {});
  if (!F.date) F.date = fgsIst(); if (!F.month) F.month = fgsIst().slice(0, 7);
  root.innerHTML = pageHead('Stock Report', 'Opening, inward, packed, dispatched and closing finished goods for any day, week, month or date range. Opening and closing come from the stock ledger as at those dates, never from today\'s balance.',
    '<button class="btn" id="fr-xls" type="button">' + icon('save') + 'Export Excel</button><button class="btn" id="fr-csv" type="button">' + icon('save') + 'Export CSV</button>') + fgsNote() +
    '<div class="panel"><div class="pb fr-period"><div class="seg" id="fr-seg" role="tablist" aria-label="Period"></div><div class="fr-nav" id="fr-nav"></div></div></div>' +
    '<div class="panel"><div class="pb"><div class="toolbar cn-filters fg-filters fr-frow" id="fr-f"></div><div class="small crit-t" id="fr-err" role="alert"></div></div></div><div id="fr-body"><div class="loading">Loading…</div></div>';
  $('#fr-seg', root).innerHTML = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['custom', 'Custom Date Range']].map((m) => '<button type="button" role="tab" data-m="' + m[0] + '">' + m[1] + '</button>').join('') + '<select id="fr-mode" hidden aria-hidden="true" tabindex="-1"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="custom">Custom</option></select>';
  $('#fr-nav', root).innerHTML = '<span data-p="daily weekly"><label for="fr-date" class="small">Date</label> <input id="fr-date" type="date"></span><span data-p="monthly"><label for="fr-month" class="small">Month</label> <input id="fr-month" type="month"></span>' +
    '<span data-p="custom"><label for="fr-a" class="small">From</label> <input id="fr-a" type="date"> <label for="fr-b" class="small">To</label> <input id="fr-b" type="date"></span><button class="btn sm" id="fr-prev" type="button" data-p="daily weekly monthly">‹ Previous</button><button class="btn sm" id="fr-next" type="button" data-p="daily weekly monthly">Next ›</button><b class="fr-plabel" id="fr-plabel"></b>';
  $('#fr-f', root).innerHTML = '<div class="f"><label>Party</label><div id="frc-party"></div></div><div class="f"><label>Model</label><div id="frc-model"></div></div>' +
    '<div class="f"><label for="fr-type">Pad Type</label><select id="fr-type"><option value="">All</option><option>Back</option><option>Side</option></select></div>' +
    '<div class="f"><label for="fr-status">Packed / Non-Packed</label><select id="fr-status"><option value="All">All</option><option value="Packed">Packed</option><option value="Non-Packed">Non-Packed</option></select></div>' +
    '<div class="f"><label>Stock Location</label><div id="frc-loc"></div></div><div class="f wide"><label for="fr-q">Search</label><input id="fr-q" type="search" placeholder="Party, model, size or distributor" value="' + esc(F.q) + '" autocomplete="off"></div>' +
    '<div class="f fgs-btns"><label>&nbsp;</label><span class="fr-btns"><button class="btn primary" id="fr-go" type="button">Generate Report</button><button class="btn" id="fr-reset" type="button">Reset Filters</button></span></div>';
  const sync = () => {
    $('#fr-mode', root).value = F.mode; $('#fr-date', root).value = F.date; $('#fr-month', root).value = F.month; $('#fr-a', root).value = F.start; $('#fr-b', root).value = F.end; $('#fr-type', root).value = F.type; $('#fr-status', root).value = F.status;
    $$('#fr-seg [data-m]', root).forEach((b) => { b.classList.toggle('on', b.dataset.m === F.mode); b.setAttribute('aria-selected', b.dataset.m === F.mode); });
    $$('[data-p]', root).forEach((el) => { el.hidden = el.dataset.p.split(' ').indexOf(F.mode) < 0; });
  };
  const pull = () => { F.mode = $('#fr-mode', root).value; F.date = $('#fr-date', root).value || F.date; F.month = $('#fr-month', root).value || F.month; F.start = $('#fr-a', root).value; F.end = $('#fr-b', root).value; F.type = $('#fr-type', root).value; F.status = $('#fr-status', root).value; F.q = $('#fr-q', root).value.trim(); };
  F.combos.party = fgCombo($('#frc-party', root), { label: 'Party', all: 'All parties', options: [], value: F.party, onChange: (k) => { F.party = k; } });
  F.combos.model = fgCombo($('#frc-model', root), { label: 'Model', all: 'All models', options: [], value: F.model, onChange: (k) => { F.model = k; } });
  F.combos.loc = fgCombo($('#frc-loc', root), { label: 'Stock Location', all: 'All locations', options: [], value: F.location, onChange: (k) => { F.location = k; } });
  $$('#fr-seg [data-m]', root).forEach((b) => b.onclick = () => { $('#fr-mode', root).value = b.dataset.m; pull(); sync(); if (F.mode !== 'custom') generate(); });
  $('#fr-mode', root).onchange = () => { pull(); sync(); };
  const step = (dir) => { pull(); Object.assign(F, fgrShift(F.mode, F.date, F.month, dir)); sync(); generate(); };
  $('#fr-prev', root).onclick = () => step(-1); $('#fr-next', root).onclick = () => step(1);
  $('#fr-date', root).onchange = () => { pull(); generate(); }; $('#fr-month', root).onchange = () => { pull(); generate(); };
  $('#fr-q', root).oninput = debounce(() => { pull(); generate(); }, 350);
  async function generate() {
    pull(); const mine = ++seq, er = $('#fr-err', root); er.textContent = '';
    if (F.mode === 'custom' && (!F.start || !F.end)) { er.textContent = 'Choose both the From and To dates.'; return; }
    if (F.mode === 'custom' && F.start > F.end) { er.textContent = 'The From date cannot be later than the To date.'; return; }
    $('#fr-go', root).disabled = true; let d;
    try { d = await api('fgr.report', fgrParams()); } catch (e) { $('#fr-go', root).disabled = false; if (mine === seq && root.isConnected) { er.textContent = fgsErr(e); } return; }
    $('#fr-go', root).disabled = false; if (mine !== seq || !root.isConnected) return;
    F.data = d; F.page = 1; const o = d.options || {};
    F.combos.party.fgSet(F.party, (o.parties || []).map((p) => [p.key, p.name])); F.combos.model.fgSet(F.model, (o.models || []).map((m) => [m, m]));
    F.combos.loc.fgSet(F.location, (o.has_unassigned ? [['__none', 'Unassigned']] : []).concat((o.locations || []).map((l) => [l.location_id, l.location_name + (l.location_code ? ' (' + l.location_code + ')' : '')]))); draw();
  }
  $('#fr-go', root).onclick = generate;
  $('#fr-reset', root).onclick = () => { Object.assign(F, { mode: 'weekly', date: fgsIst(), month: fgsIst().slice(0, 7), start: '', end: '', party: '', model: '', type: '', status: 'All', location: '', q: '' }); $('#fr-q', root).value = ''; ['party', 'model', 'loc'].forEach((k) => F.combos[k].fgSet('')); sync(); generate(); };
  const isOpen = (key, n) => (F.open[key] !== undefined ? F.open[key] : F.exp === 'all' ? true : F.exp === 'none' ? false : n <= 60);
  const shown = () => FGR_SC.filter((c) => !c.opt || !F.hid[c.k] || (c.auto === 'status' && F.status !== 'All') || (c.auto === 'location' && F.location));
  function draw() {
    const d = F.data, box = $('#fr-body', root), k = d.kpi, p = d.period, t = d.totals; sync();
    $('#fr-plabel', root).textContent = p.label; $('#fr-next', root).disabled = F.mode !== 'custom' && (F.mode === 'monthly' ? F.month >= d.today.slice(0, 7) : p.end >= d.today);
    const bad = d.unreconciled_pcs !== 0 || (d.register_check && !d.register_check.match), rows = d.rows;
    const asat = (x) => esc(String(x).replace('T', ' ').slice(0, 16));
    if (!$('#fr-tbl', box)) {   // built once, so the Columns menu stays open while columns are toggled
      box.innerHTML = '<div id="fr-k"></div><div class="panel fg-reg dd-pp"><div class="ph"><div><h3 id="fr-pt"></h3><div class="small muted" id="fr-pn2"></div></div><span class="dd-ph2"><span class="muted small" id="fr-count"></span><button class="btn sm" id="fr-expand" type="button">Expand All</button><button class="btn sm" id="fr-collapse" type="button">Collapse All</button><span id="fr-cols"></span></span></div><div class="pb" id="fr-banner" hidden></div><div class="pb" id="fr-tbl"></div></div>';
      colsCtl($('#fr-cols', box), FGR_SC.filter((c) => c.opt).map((c) => ({ key: c.k, label: c.l })), F.hid, () => { if (F.data) draw(); });
      $('#fr-expand', box).onclick = () => { F.exp = 'all'; F.open = {}; draw(); }; $('#fr-collapse', box).onclick = () => { F.exp = 'none'; F.open = {}; draw(); };
    }
    $('#fr-k', box).innerHTML = '<div class="kgrid fgs-k5 fg-kpis">' + pkoCard('Opening Stock', pkInt(k.opening_pcs), 'pcs', 'Before ' + esc(String(p.start)) + ' · as at ' + esc(String(d.opening_as_at).slice(0, 10))) + pkoCard('FG Inward', pkInt(k.inward_pcs), 'pcs', 'Cutting into store') + pkoCard('Dispatched', pkInt(k.dispatched_pcs), 'pcs', 'Out to customers') +
      pkoCard('Closing Stock', pkInt(k.closing_pcs), 'pcs', 'As at ' + asat(d.closing_as_at)) + pkoCard('Closing CBM', dcN2(k.closing_cbm), 'CBM', 'Pad CBM of closing pieces') + '</div>';
    $('#fr-pt', box).innerHTML = esc(p.label) + ' <span class="small muted">· opening as at ' + asat(d.opening_as_at) + ' · closing as at ' + asat(d.closing_as_at) + '</span>';
    $('#fr-pn2', box).textContent = 'Closing = Opening + Inward − Dispatched + Net Adjustments & Returns. Packing converts Non-Packed to Packed and never adds stock; location transfers net to zero overall. Packed + Unpacked = Closing.' + (p.partial ? ' This period has not ended: closing is as at the latest confirmed ledger entry (today).' : '');
    const bn = $('#fr-banner', box); bn.hidden = !bad; bn.innerHTML = bad ? '<div class="banner crit">Check failed: ' + (d.register_check && !d.register_check.match ? 'the report closing (' + pkInt(d.register_check.report_pcs) + ' pcs) differs from the live Master Stock Register (' + pkInt(d.register_check.register_pcs) + ' pcs). ' : '') + 'Do not rely on this report until the difference is explained.</div>' : '';
    const tree = fgrTree(rows); $('#fr-count', box).textContent = tree.length + ' part' + (tree.length === 1 ? 'y' : 'ies') + ' · ' + rows.length + ' pad specification' + (rows.length === 1 ? '' : 's');
    if (!rows.length) { $('#fr-tbl', box).innerHTML = '<div class="dd-empty"><b>No finished goods activity or stock is available for the selected period and filters.</b></div>'; return; }
    const cols = shown(), per = F.per, pages = Math.max(1, Math.ceil(tree.length / per)); F.page = Math.min(Math.max(1, F.page), pages); const view = tree.slice((F.page - 1) * per, F.page * per);
    const fmt = (c, v) => (c.c ? dcN2(v) : c.sg ? (v ? fgSigned(v) : '0') : pkInt(v));
    const gcell = (c, g) => (c.n || c.c ? '<td class="num' + (c.strong ? ' fgs-strong' : '') + '">' + (c.strong ? '<b>' + fmt(c, g[c.k]) + '</b>' : fmt(c, g[c.k])) + '</td>' : '<td></td>');
    const lcell = (c, r) => (c.n || c.c ? '<td class="num' + (c.strong ? ' fgs-strong' : '') + '">' + (c.k === 'packed_pcs' && r.packed_during_pcs ? pkInt(r.packed_pcs) + '<div class="small muted">' + pkInt(r.packed_during_pcs) + ' packed in period</div>' : c.strong ? '<b>' + fmt(c, r[c.k]) + '</b>' : fmt(c, r[c.k])) + '</td>'
      : c.d ? '<td class="num">' + fgrN2(r[c.k]) + '</td>' : '<td class="ctr">' + (r[c.k] ? esc(r[c.k]) : '<span class="muted">—</span>') + '</td>');
    let html = '';
    view.forEach((pt) => {
      const po = isOpen('p:' + pt.key, rows.length);
      html += '<tr class="fg-p" data-pk="' + esc(pt.key) + '"><td class="fg-h"><button class="fg-tg" type="button" data-t="p:' + esc(pt.key) + '" aria-expanded="' + po + '" aria-label="' + (po ? 'Collapse' : 'Expand') + ' ' + esc(pt.name) + '">' + (po ? '▾' : '▸') + '</button><b>' + (pt.general ? '<span class="fg-gen">General Stock</span>' : esc(pt.name)) + '</b><span class="small muted"> · ' + pt.models.length + ' model' + (pt.models.length === 1 ? '' : 's') + ' · ' + pt.specs + ' pad specification' + (pt.specs === 1 ? '' : 's') + '</span></td>' + cols.map((c) => gcell(c, pt)).join('') + '</tr>';
      if (!po) return;
      pt.models.forEach((m) => {
        const mo = isOpen('m:' + m.key, rows.length);
        html += '<tr class="fg-m" data-mk="' + esc(m.key) + '"><td class="fg-h fg-h2"><button class="fg-tg" type="button" data-t="m:' + esc(m.key) + '" aria-expanded="' + mo + '" aria-label="' + (mo ? 'Collapse' : 'Expand') + ' ' + esc(m.name) + '">' + (mo ? '▾' : '▸') + '</button><b>' + esc(m.name) + '</b><span class="small muted"> · ' + m.rows.length + ' pad specification' + (m.rows.length === 1 ? '' : 's') + '</span></td>' + cols.map((c) => gcell(c, m)).join('') + '</tr>';
        if (!mo) return;
        m.rows.forEach((i) => { const r = rows[i]; html += '<tr class="fg-l fgs-click" tabindex="0" data-sid="' + esc(r.stock_id) + '" data-party="' + esc(r.party_name) + '" data-model="' + esc(r.model_name || '') + '"><td class="fg-h fg-h3">' + esc(r.component) + ' ' + dcN2(r.length_mm) + ' × ' + dcN2(r.width_mm) + ' × ' + dcN2(r.thickness_mm) + '<div class="small muted">Distributor ' + fgrN2(r.distributor) + (r.flute ? ' · Flute ' + esc(r.flute) : '') + '</div></td>' + cols.map((c) => lcell(c, r)).join('') + '</tr>'; });
      });
    });
    const foot = '<tfoot><tr class="fg-tot"><td>Grand total' + (F.party || F.model || F.type || F.status !== 'All' || F.location || F.q ? ' (filtered)' : '') + ' · ' + tree.length + ' part' + (tree.length === 1 ? 'y' : 'ies') + ' · ' + rows.length + ' pad specification' + (rows.length === 1 ? '' : 's') + '</td>' + cols.map((c) => gcell(c, t)).join('') + '</tr></tfoot>';
    const th = '<thead><tr><th>Party / Model / Pad Specification</th>' + cols.map((c) => '<th class="' + (c.n || c.c || c.d ? 'num' : 'ctr') + '">' + esc(c.l) + '</th>').join('') + '</tr></thead>';
    const pager = '<div class="pager fg-pager"><span class="pg-info">Showing ' + ((F.page - 1) * per + 1) + '–' + Math.min(F.page * per, tree.length) + ' of ' + tree.length + ' part' + (tree.length === 1 ? 'y' : 'ies') + ' (the grand total covers all of them)</span><span class="grow"></span><label class="small" for="fr-per">Parties per page</label> <select id="fr-per">' + [5, 10, 25, 50].map((n) => '<option value="' + n + '"' + (n === per ? ' selected' : '') + '>' + n + '</option>').join('') + '</select> <button class="btn sm" id="fr-pp" type="button"' + (F.page <= 1 ? ' disabled' : '') + '>‹ Previous</button><span class="small">Page ' + F.page + ' of ' + pages + '</span><button class="btn sm" id="fr-pn" type="button"' + (F.page >= pages ? ' disabled' : '') + '>Next ›</button></div>';
    const tb = $('#fr-tbl', box);
    tb.innerHTML = '<div class="tbl-wrap fg-wrap"><table class="t fg-t fg-tree fgr-tree">' + th + '<tbody>' + html + '</tbody>' + foot + '</table></div>' + pager + '<div class="small muted fg-foot">Click a pad specification to see how its opening became its closing, including packing during the period and the stock by location. Quantities are whole pieces; CBM and measurements show 2 decimals.</div>';
    $$('.fg-tg', tb).forEach((b) => b.onclick = () => { const k2 = b.dataset.t; F.open[k2] = !isOpen(k2, rows.length); draw(); });
    $$('tr.fg-l', tb).forEach((tr) => { const open = () => fgrDetail(rows.filter((r) => r.stock_id === tr.dataset.sid)[0], d); tr.onclick = open; tr.onkeydown = (e) => { if (e.key === 'Enter') open(); }; });
    $('#fr-per', tb).onchange = (e) => { F.per = +e.target.value; F.page = 1; draw(); }; $('#fr-pp', tb).onclick = () => { F.page--; draw(); }; $('#fr-pn', tb).onclick = () => { F.page++; draw(); };
  }
  function matrix() {
    const d = F.data; if (!d) return null; const p = d.period, f = d.filters;
    const info = [['Report period', p.label], ['Opening as at', String(d.opening_as_at).replace('T', ' ').slice(0, 16)], ['Closing as at', String(d.closing_as_at).replace('T', ' ').slice(0, 16)], ['Party', f.party ? (F.combos.party.querySelector('input').value || f.party) : 'All'], ['Model', f.model || 'All'], ['Pad type', f.type || 'All'], ['Packed / Non-Packed', f.status || 'All'], ['Stock location', f.location ? (f.location === '__none' ? 'Unassigned' : (F.combos.loc.querySelector('input').value || f.location)) : 'All'], ['Search', f.q || '—'], ['Generated', String(d.generated_at || '').replace('T', ' ').slice(0, 16)]];
    return { d, info };
  }
  const kpis = (d) => [['Opening Stock (Pcs)', d.kpi.opening_pcs], ['FG Inward (Pcs)', d.kpi.inward_pcs], ['Dispatched (Pcs)', d.kpi.dispatched_pcs], ['Closing Stock (Pcs)', d.kpi.closing_pcs], ['Closing CBM', d.kpi.closing_cbm]];
  $('#fr-csv', root).onclick = () => { const m = matrix(); if (!m) { toast('Generate the report first.', 'err'); return; } const d = m.d; prrCsv('stock-report', [['STOCK REPORT'], ...m.info, [], ['SUMMARY'], ...kpis(d).map((r) => [r[0], /CBM/.test(r[0]) ? FGR_F2(r[1]) : r[1]]), [], ['REGISTER'],
    FGR_COLS.map((c) => c.label), ...d.rows.map((r) => FGR_COLS.map((c) => fgrCc(c.csv(r), c.n))), FGR_COLS.map((c, i) => (i === 0 ? 'TOTAL' : c.n === 'int' ? d.totals[c.key] : c.n === 'cbm' ? FGR_F2(d.totals.closing_cbm) : ''))]); };
  $('#fr-xls', root).onclick = () => {
    const m = matrix(); if (!m) { toast('Generate the report first.', 'err'); return; } const d = m.d;
    const sum = [[fgsB('STOCK REPORT')], ...m.info.map((r) => [fgsB(r[0]), r[1]]), [], [fgsB('SUMMARY')], ...kpis(d).map((r) => [r[0], { v: r[1], s: /CBM/.test(r[0]) ? 5 : 3 }])];
    const reg = [fgsH(FGR_COLS.map((c) => c.label)), ...d.rows.map((r) => FGR_COLS.map((c) => fgrXc(c.csv(r), c.n))), FGR_COLS.map((c, i) => (i === 0 ? fgsB('TOTAL') : c.n === 'int' ? { v: d.totals[c.key], s: 3 } : c.n === 'cbm' ? { v: d.totals.closing_cbm, s: 5 } : ''))];
    fgsXlsx('stock-report-' + d.period.start + '-to-' + d.period.end, [{ name: 'Summary', rows: sum, widths: [26, 44] }, { name: 'Stock Report', rows: reg, widths: FGR_COLS.map((c) => Math.max(11, c.label.length + 2)) }]);
  };
  sync(); await generate();
}
function fgrDetail(r, d) {
  if (!r) return; const x = r.detail || {}, dr = prrDrawerShell((r.model_name ? r.model_name + ' · ' : '') + r.component + ' ' + fgsDims(r), r.party_name + ' · ' + d.period.label, true), ov = dr.el;
  const row = (l, np, pk, strong) => '<tr' + (strong ? ' class="cut-tot"' : '') + '><td>' + l + '</td><td class="num">' + pkInt(np) + '</td><td class="num">' + pkInt(pk) + '</td><td class="num">' + pkInt((np || 0) + (pk || 0)) + '</td></tr>';
  const sg = (n) => (n ? fgSigned(n) : '0');
  $('#dr-b', ov).innerHTML = '<div class="fg-drw"><h3 class="rd-sub">How the opening became the closing</h3><div class="tbl-wrap"><table class="t pk-t"><thead><tr><th></th><th class="num">Non-Packed</th><th class="num">Packed</th><th class="num">Total</th></tr></thead><tbody>' +
    row('Opening stock', x.opening_np, x.opening_pk) +
    '<tr><td>+ FG inward (cutting)</td><td class="num">' + pkInt(x.inward) + '</td><td class="num">0</td><td class="num">' + pkInt(x.inward) + '</td></tr>' +
    '<tr><td>Packing: Non-Packed → Packed</td><td class="num">−' + pkInt(x.packed_np_out) + '</td><td class="num">+' + pkInt(x.packed_pk_in) + '</td><td class="num">0</td></tr>' +
    '<tr><td>− Dispatched</td><td class="num">0</td><td class="num">−' + pkInt(x.dispatched) + '</td><td class="num">−' + pkInt(x.dispatched) + '</td></tr>' +
    '<tr><td>+ Returns</td><td class="num">0</td><td class="num">' + sg(x.returns) + '</td><td class="num">' + sg(x.returns) + '</td></tr>' +
    '<tr><td>± Stock corrections / write-offs</td><td class="num">' + sg(x.adj_np) + '</td><td class="num">' + sg(x.adj_pk) + '</td><td class="num">' + sg(r.adjustments_pcs) + '</td></tr>' +
    '<tr><td>± Location transfers (net)</td><td class="num">' + sg(x.transfer_np) + '</td><td class="num">' + sg(x.transfer_pk) + '</td><td class="num">' + sg(r.transfers_pcs) + '</td></tr>' +
    row('<b>Closing stock</b>', x.closing_np, x.closing_pk, true) + '</tbody></table></div>' +
    '<div class="kgrid cut-kpis fg-kpis">' + pkoCard('Packed during period', pkInt(r.packed_during_pcs), 'pcs', 'Converted from Non-Packed') + pkoCard('Closing packed balance', pkInt(r.packed_pcs), 'pcs', 'Still packed at the closing date') + pkoCard('Closing CBM', dcN2(r.closing_cbm), 'CBM', '') + pkoCard('Check', r.check_diff_pcs === 0 ? 'OK' : String(r.check_diff_pcs), '', r.check_diff_pcs === 0 ? 'Rebuilds exactly' : 'Does not rebuild') + '</div>' +
    '<h3 class="rd-sub">Closing stock by location</h3>' + ((x.by_loc || []).length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Location</th><th class="num">Non-Packed</th><th class="num">Packed</th><th class="num">Total</th></tr></thead><tbody>' +
      x.by_loc.map((l) => '<tr><td>' + esc(l.location_name || 'Unassigned') + '</td><td class="num">' + pkInt(l.closing_np) + '</td><td class="num">' + pkInt(l.closing_pk) + '</td><td class="num">' + pkInt(l.closing_pcs) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">No stock at the closing date.</div>') + '</div>';
}

/* ====================================================== D. Stock Adjustments & Transfers ====================================================== */
const FGA = { q: '', type: '', status: '', party: '', location: '', start: '', end: '', tab: 'all', data: null, tbl: {}, combos: {}, hid: null };
/** What happened to the stock: derived only from saved fields (approval status and the reversal link). */
const fgaTxStatus = (r) => (r.approval_status === 'Pending Approval' ? 'Awaiting approval' : r.approval_status === 'Rejected' ? 'Not posted' : r.reversed_by ? 'Reversed' : 'Posted');
const fgaTxPill = (s) => '<span class="pill ' + ({ Posted: 'ok', Reversed: 'warn', 'Awaiting approval': 'warn', 'Not posted': 'bad' }[s] || '') + '">' + esc(s) + '</span>';
const fgaKind = (r) => (r.kind === 'transfer' ? '<span class="pill s-prod">Transfer</span>' : '<span class="pill ' + (r.delta_pcs < 0 ? 'warn' : 'ok') + '">Adjustment</span>');
const fgaQty = (r) => (r.kind === 'transfer' ? '<span title="Moved between locations; total stock unchanged">⇄ ' + pkInt(r.pcs) + '</span>' : '<b class="' + (r.delta_pcs < 0 ? 'fg-neg' : 'fg-pos') + '">' + fgSigned(r.delta_pcs) + '</b>');
const FGA_OPT = [['bucket', 'Packed / Non-Packed'], ['reference_id', 'Reference'], ['pad_cbm', 'CBM'], ['created_by', 'Created By'], ['decided_by', 'Approval Decided By']];
async function pageFgAdjust(root) {
  const F = FGA; let seq = 0; F.combos = {}; if (!F.hid) F.hid = FGA_OPT.reduce((h, c) => { h[c[0]] = 1; return h; }, {});
  root.innerHTML = pageHead('Stock Adjustments & Transfers', 'Move stock between locations or correct inventory with a recorded reason. Every stock change is traceable and reversible.',
    '<button class="btn" id="fa-csv" type="button">' + icon('save') + 'Export CSV</button><button class="btn" id="fa-xls" type="button">' + icon('save') + 'Export Excel</button><button class="btn primary" id="fa-new" type="button">+ New Adjustment / Transfer</button>') + fgsNote() +
    '<div class="panel"><div class="pb"><div class="toolbar cn-filters fg-filters fa-frow" id="fa-f"></div><div class="small crit-t" id="fa-err" role="alert"></div></div></div><div id="fa-k"></div>' +
    '<div class="panel fg-reg dd-pp"><div class="ph"><div class="seg fa-tabs" id="fa-tabs" role="tablist"></div><span class="dd-ph2"><span class="muted small" id="fa-count"></span><span id="fa-cols"></span></span></div><div class="pb" id="fa-body"><div class="loading">Loading…</div></div></div>';
  $('#fa-f', root).innerHTML = '<div class="f wide"><label for="fa-q">Search</label><input id="fa-q" type="search" placeholder="Transaction ID, party, model, size, reason or reference" value="' + esc(F.q) + '" autocomplete="off"></div>' +
    '<div class="f"><label for="fa-t">Transaction Type</label><select id="fa-t"><option value="">All types</option></select></div><div class="f"><label for="fa-s">Approval Status</label><select id="fa-s"><option value="">All</option><option>Approved</option><option>Pending Approval</option><option>Rejected</option><option>Not required</option></select></div>' +
    '<div class="f"><label>Party</label><div id="fac-party"></div></div><div class="f"><label>Stock Location</label><div id="fac-loc"></div></div><div class="f"><label for="fa-a">From Date</label><input id="fa-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="fa-b">To Date</label><input id="fa-b" type="date" value="' + esc(F.end) + '"></div>' +
    '<div class="f fgs-btns"><label>&nbsp;</label><span class="fr-btns"><button class="btn primary" id="fa-apply" type="button">Apply Filters</button><button class="btn" id="fa-reset" type="button">Reset Filters</button></span></div>';
  F.combos.party = fgCombo($('#fac-party', root), { label: 'Party', all: 'All parties', options: [], value: F.party, onChange: (k) => { F.party = k; load(); } });
  F.combos.loc = fgCombo($('#fac-loc', root), { label: 'Stock Location', all: 'All locations', options: [], value: F.location, onChange: (k) => { F.location = k; load(); } });
  $('#fa-q', root).oninput = debounce((e) => { F.q = e.target.value.trim(); F.tbl.page = 1; load(); }, 250); $('#fa-t', root).onchange = (e) => { F.type = e.target.value; load(); }; $('#fa-s', root).onchange = (e) => { F.status = e.target.value; load(); };
  $('#fa-a', root).onchange = (e) => { F.start = e.target.value; load(); }; $('#fa-b', root).onchange = (e) => { F.end = e.target.value; load(); };
  $('#fa-apply', root).onclick = () => { F.q = $('#fa-q', root).value.trim(); F.type = $('#fa-t', root).value; F.status = $('#fa-s', root).value; F.start = $('#fa-a', root).value; F.end = $('#fa-b', root).value; load(); };
  $('#fa-reset', root).onclick = () => { Object.assign(F, { q: '', type: '', status: '', party: '', location: '', start: '', end: '', tab: 'all' }); F.tbl.page = 1; ['fa-q', 'fa-t', 'fa-s', 'fa-a', 'fa-b'].forEach((i) => { $('#' + i, root).value = ''; }); F.combos.party.fgSet(''); F.combos.loc.fgSet(''); load(); };
  $('#fa-new', root).onclick = () => fgaForm(null, load);
  colsCtl($('#fa-cols', root), FGA_OPT.map((c) => ({ key: c[0], label: c[1] })), F.hid, () => { if (F.data) draw(); });
  async function load() {
    const mine = ++seq, er = $('#fa-err', root); er.textContent = ''; if (F.start && F.end && F.start > F.end) { er.textContent = 'The From date cannot be later than the To date.'; return; } let d;
    try { d = await api('fga.register', { q: F.q, type: F.type, status: F.status, party: F.party, location: F.location, start: F.start, end: F.end }); } catch (e) { if (mine === seq && root.isConnected) $('#fa-body', root).innerHTML = '<div class="banner crit">' + esc(fgsErr(e)) + '</div>'; return; }
    if (mine !== seq || !root.isConnected) return; F.data = d;
    const ts = $('#fa-t', root); if (ts.options.length <= 1) { (d.types || []).forEach((t) => { const o = document.createElement('option'); o.textContent = t; ts.appendChild(o); }); ts.value = F.type; }
    F.combos.party.fgSet(F.party, (d.parties || []).map((p) => [p.key, p.name])); F.combos.loc.fgSet(F.location, [['__none', 'Unassigned']].concat((d.locations || []).map((l) => [l.location_id, l.location_name + (l.location_code ? ' (' + l.location_code + ')' : '')]))); draw();
  }
  const COLS = [
    { key: 'txn_id', label: 'Transaction ID', html: (r) => '<span class="mono small">' + esc(r.txn_id) + '</span>' }, { key: 'ts', label: 'Transaction Date', html: (r) => esc(fmtTs(r.ts)) },
    { key: 'type', label: 'Transaction Type', html: (r) => fgaKind(r) + '<div class="small muted">' + esc(r.type) + '</div>' }, { key: 'party_name', label: 'Party / Customer', html: (r) => esc(r.party_name) },
    { key: 'model_name', label: 'Model', html: (r) => (r.model_name ? esc(r.model_name) : '<span class="muted">—</span>') },
    { key: 'dims', label: 'Pad Specification / Details', sortVal: (r) => r.component + r.length_mm * 1e8 + r.width_mm * 1e4 + r.thickness_mm, html: (r) => esc(r.component) + ' ' + dcN2(r.length_mm) + ' × ' + dcN2(r.width_mm) + ' × ' + dcN2(r.thickness_mm) + '<div class="small muted">Dist. ' + (r.distributor === '' || r.distributor == null ? '—' : esc(/^\d+(\.\d+)?$/.test(String(r.distributor)) ? dcN2(r.distributor) : r.distributor)) + (r.flute ? ' · ' + esc(r.flute) : '') + ' · ' + esc(r.bucket) + '</div>' },
    { key: 'reason', label: 'Reason', html: (r) => '<span class="fgs-reason" title="' + esc(r.reason) + '">' + esc(r.reason) + '</span>' },
    { key: 'from_location', label: 'From Location', html: (r) => esc(r.from_location) }, { key: 'to_location', label: 'To Location', html: (r) => esc(r.to_location) },
    { key: 'delta_pcs', label: 'Quantity (pcs)', num: 1, sortVal: (r) => r.pcs * (r.kind === 'transfer' ? 1 : Math.sign(r.delta_pcs) || 1), html: fgaQty },
    { key: 'approval_status', label: 'Approval Status', cls: 'ctr', html: (r) => fgsStatusPill(r.approval_status) }, { key: 'tx_status', label: 'Transaction Status', cls: 'ctr', sortVal: fgaTxStatus, html: (r) => fgaTxPill(fgaTxStatus(r)) + (r.reversed_by ? '<div class="small muted mono">' + esc(r.reversed_by) + '</div>' : '') },
    { key: 'bucket', label: 'Packed / Non-Packed', opt: 1, html: (r) => esc(r.bucket) }, { key: 'reference_id', label: 'Reference', opt: 1, html: (r) => (r.reference_id ? '<span class="mono small">' + esc(r.reference_id) + '</span>' : '<span class="muted">—</span>') },
    { key: 'pad_cbm', label: 'CBM', num: 1, opt: 1, html: (r) => dcN2(r.pad_cbm) }, { key: 'created_by', label: 'Created By', opt: 1, html: (r) => esc(r.created_by) }, { key: 'decided_by', label: 'Approval Decided By', opt: 1, html: (r) => (r.decided_by ? esc(r.decided_by) : '<span class="muted">—</span>') },
    { key: 'act', label: 'Actions', nosort: 1, cls: 'act', html: (r) => '<button class="btn sm" data-vw="' + esc(r.txn_id) + '">View Details</button>' + (r.can_decide ? ' <button class="btn sm primary" data-dec="' + esc(r.txn_id) + '">Review</button>' : '') + (r.can_reverse ? ' <button class="btn sm" data-rev="' + esc(r.txn_id) + '">Reverse</button>' : '') },
  ];
  COLS.forEach((c) => { if (!c.sortVal && !c.nosort) c.sortVal = (r) => r[c.key]; });
  const tabRows = (d) => d.rows.filter((r) => F.tab === 'all' || r.kind === F.tab);
  function draw() {
    const d = F.data, k = d.kpi, box = $('#fa-body', root), filtered = !!(F.q || F.type || F.status || F.party || F.location || F.start || F.end);
    $('#fa-k', root).innerHTML = '<div class="kgrid cut-kpis fg-kpis">' + pkoCard('Total Adjustments', pkInt(k.adjustments), 'txns', 'Corrections, write-offs and reversals') + pkoCard('Total Transfers', pkInt(k.transfers), 'txns', 'Between locations · stock total unchanged') + pkoCard('Approved', pkInt(k.approved), 'txns', 'Adjustments approved and posted') + pkoCard('Pending Approval', pkInt(k.pending), 'txns', 'Waiting for an Admin to review') + '</div>';
    $('#fa-tabs', root).innerHTML = [['all', 'All Transactions', k.total], ['adjustment', 'Adjustments', k.adjustments], ['transfer', 'Transfers', k.transfers]].map((t) => '<button type="button" role="tab" data-tab="' + t[0] + '" class="' + (F.tab === t[0] ? 'on' : '') + '" aria-selected="' + (F.tab === t[0]) + '">' + t[1] + ' <span class="fa-n">' + t[2] + '</span></button>').join('');
    $$('#fa-tabs [data-tab]', root).forEach((b) => b.onclick = () => { F.tab = b.dataset.tab; F.tbl.page = 1; draw(); });
    const rows = tabRows(d); $('#fa-count', root).textContent = rows.length + ' transaction' + (rows.length === 1 ? '' : 's') + (k.pending ? ' · ' + k.pending + ' awaiting approval' : '');
    if (!rows.length) { box.innerHTML = '<div class="dd-empty"><b>No stock adjustments or transfers are available for the selected filters.</b>' + (k.total === 0 && !filtered ? '<div class="muted">Nothing has been recorded yet.</div><div><button class="btn primary" id="fa-first" type="button">+ Record the first Adjustment or Transfer</button></div>' : filtered ? '<div><button class="btn" id="fa-clear2" type="button">Reset Filters</button></div>' : '') + '</div>';
      const f1 = $('#fa-first', root); if (f1) f1.onclick = () => fgaForm(null, load); const c2 = $('#fa-clear2', root); if (c2) c2.onclick = () => $('#fa-reset', root).click(); return; }
    const cols = COLS.filter((c) => !c.opt || !F.hid[c.key]);
    const t = tableHtml(cols, rows, { state: F.tbl, compact: true, noun: 'transaction', perOptions: [10, 25, 50, 100] }); box.innerHTML = t.html.replace('class="tbl-wrap"', 'class="tbl-wrap fg-wrap"').replace('<table class="t"', '<table class="t fg-t fg-mt fa-t"') + '<div class="small muted fg-foot">Quantities are whole pieces. An adjustment shows its sign (+ adds stock, − removes it); a transfer (⇄) only moves stock and never changes the total. No total is shown, because adding corrections and transfers together would mislead. Posted entries are never deleted: a mistake is corrected with a linked reversal.</div>';
    bindTable(box, F.tbl, draw);
    $$('[data-vw]', box).forEach((b) => b.onclick = () => fgaDetail(d.rows.filter((r) => r.txn_id === b.dataset.vw)[0], load));
    $$('[data-dec]', box).forEach((b) => b.onclick = () => fgaDecide(d.rows.filter((r) => r.txn_id === b.dataset.dec)[0], load)); $$('[data-rev]', box).forEach((b) => b.onclick = () => fgaReverse(d.rows.filter((r) => r.txn_id === b.dataset.rev)[0], load));
  }
  const head = ['Transaction ID', 'Date & Time', 'Kind', 'Transaction Type', 'Party', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Height (mm)', 'Distributor (mm)', 'Flute', 'Packed / Non-Packed', 'From Location', 'To Location', 'Quantity (Pcs)', 'Pad CBM', 'Reason', 'Reference', 'Created By', 'Approval Status', 'Transaction Status', 'Decided By'];
  const line = (r) => [r.txn_id, r.ts.replace('T', ' ').slice(0, 19), r.kind === 'transfer' ? 'Transfer' : 'Adjustment', r.type, r.party_name, r.model_name, r.component, r.length_mm, r.width_mm, r.thickness_mm, /^\d+(\.\d+)?$/.test(String(r.distributor)) ? Number(r.distributor) : r.distributor, r.flute, r.bucket, r.from_location, r.to_location, r.kind === 'transfer' ? r.pcs : r.delta_pcs, r.pad_cbm, r.reason, r.reference_id, r.created_by, r.approval_status, fgaTxStatus(r), r.decided_by || ''];
  const scopeInfo = () => { const d = F.data, f = d.filters || {}; return [['Tab', ({ all: 'All Transactions', adjustment: 'Adjustments', transfer: 'Transfers' })[F.tab]], ['Type', f.type || 'All'], ['Approval status', f.status || 'All'], ['Party', f.party ? (F.combos.party.querySelector('input').value || f.party) : 'All'], ['Location', f.location ? (f.location === '__none' ? 'Unassigned' : (F.combos.loc.querySelector('input').value || f.location)) : 'All'], ['From date', f.start || '—'], ['To date', f.end || '—'], ['Search', f.q || '—'], ['Transactions', tabRows(d).length], ['Generated', fmtTs(new Date().toISOString())]]; };
  $('#fa-csv', root).onclick = () => { const d = F.data; if (!d) return; const rows = tabRows(d); if (!rows.length) { toast('Nothing to export for these filters.', 'err'); return; } prrCsv('stock-adjustments-transfers', [['STOCK ADJUSTMENTS & TRANSFERS'], ...scopeInfo(), [], head, ...rows.map((r) => line(r).map((v, i) => (i === 16 ? FGR_F2(v) : i >= 7 && i <= 10 && typeof v === 'number' ? FGR_F2(v) : v)))]); };
  $('#fa-xls', root).onclick = () => { const d = F.data; if (!d) return; const rows = tabRows(d); if (!rows.length) { toast('Nothing to export for these filters.', 'err'); return; }
    fgsXlsx('stock-adjustments-transfers-' + fgsIst(), [{ name: 'Summary', rows: [[fgsB('STOCK ADJUSTMENTS & TRANSFERS')], ...scopeInfo().map((r) => [fgsB(r[0]), r[1]])], widths: [22, 40] }, { name: 'Adjustments & Transfers', rows: [fgsH(head), ...rows.map((r) => line(r).map((v, i) => (i === 15 ? { v, s: 3 } : i === 16 || (i >= 7 && i <= 10 && typeof v === 'number') ? { v, s: 5 } : v)))], widths: head.map((h) => Math.max(11, h.length + 2)) }]); };
  await load();
}
/** Read-only detail drawer built from the saved transaction; the audit trail is fetched for Administrators. */
async function fgaDetail(r, done) {
  if (!r) return; const dr = prrDrawerShell(r.txn_id, (r.kind === 'transfer' ? 'Stock transfer' : 'Stock adjustment') + ' · ' + r.type, true), ov = dr.el, st = fgaTxStatus(r);
  const kvs = (a) => '<div class="kv dr-kv wide3">' + a.join('') + '</div>', sub = (t) => '<h3 class="rd-sub">' + t + '</h3>';
  const sp = esc(r.component) + ' ' + dcN2(r.length_mm) + ' × ' + dcN2(r.width_mm) + ' × ' + dcN2(r.thickness_mm);
  const isRev = /Reversal$/.test(r.type), orig = /^Reverses /.test(r.reference_id || '') ? r.reference_id.slice(9) : '';
  const hist = [orig ? '<div>This entry <b>reverses</b> <span class="mono">' + esc(orig) + '</span>, restoring the stock that entry moved.</div>' : '', r.reversed_by ? '<div>Reversed by <span class="mono">' + esc(r.reversed_by) + '</span>. The original stays on record.</div>' : '', !orig && !r.reversed_by ? '<div class="muted">Not reversed.</div>' : ''].join('');
  $('#dr-b', ov).innerHTML = '<div class="fg-drw">' + kvs([rmKv('Transaction ID', '<span class="mono">' + esc(r.txn_id) + '</span>'), rmKv('Transaction date', esc(fmtTs(r.ts))), rmKv('Kind', fgaKind(r) + ' ' + esc(r.type)), rmKv('Party', esc(r.party_name)), rmKv('Model', esc(r.model_name)), rmKv('Pad specification', sp),
    rmKv('Distributor (mm)', r.distributor === '' || r.distributor == null ? '' : esc(/^\d+(\.\d+)?$/.test(String(r.distributor)) ? dcN2(r.distributor) : r.distributor)), rmKv('Flute', esc(r.flute)), rmKv('Stock status', esc(r.bucket))]) +
    sub('Quantity') + '<div class="kgrid cut-kpis fg-kpis">' + pkoCard(r.kind === 'transfer' ? 'Quantity moved' : 'Quantity', r.kind === 'transfer' ? pkInt(r.pcs) : fgSigned(r.delta_pcs), 'pcs', r.kind === 'transfer' ? 'Total stock unchanged' : r.delta_pcs < 0 ? 'Removes stock' : 'Adds stock') + pkoCard('Pad CBM', dcN2(r.pad_cbm), 'CBM', 'L × W × H × pcs') + '</div>' +
    sub('Locations') + kvs([rmKv('Source location', esc(r.from_location)), rmKv('Destination location', esc(r.to_location))]) +
    sub('Reason and reference') + kvs([rmKv('Reason', esc(r.reason)), rmKv('Reference', r.reference_id ? '<span class="mono">' + esc(r.reference_id) + '</span>' : ''), rmKv('Linked verification', r.verification_id ? '<span class="mono">' + esc(r.verification_id) + '</span>' : '')]) +
    sub('Approval and posting') + kvs([rmKv('Created by', esc(r.created_by)), rmKv('Approval status', fgsStatusPill(r.approval_status)), rmKv('Posting status', fgaTxPill(st)), rmKv('Decided by', esc(r.decided_by)), rmKv('Decided at', r.decided_at ? esc(fmtTs(r.decided_at)) : ''), rmKv('Decision note', esc(r.decision_note))]) +
    sub('Reversal history') + '<div class="small">' + hist + '</div>' + sub('Audit trail') + '<div id="fa-aud" class="small muted">Loading…</div></div>';
  const aud = $('#fa-aud', ov);
  if (!can('audit.list')) { aud.textContent = 'The system audit trail is visible to Administrators only.'; return; }
  try { const a = await api('audit.list', { ref_id: r.txn_id, limit: 50 }); if (!ov.isConnected) return; aud.className = ''; aud.innerHTML = a.rows.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>When</th><th>User</th><th>Action</th><th>Detail</th></tr></thead><tbody>' + a.rows.map((x) => '<tr><td class="nowrap">' + esc(fmtTs(x.timestamp)) + '</td><td>' + esc(x.user_name) + '</td><td class="mono small">' + esc(x.action) + '</td><td>' + esc(x.field) + (x.previous_value || x.new_value ? '<div class="small muted">' + esc(x.previous_value) + ' → ' + esc(x.new_value) + '</div>' : '') + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted">No audit entries for this transaction.</div>'; }
  catch (e) { aud.textContent = 'The audit trail could not be loaded.'; }
}

/** New adjustment / transfer. `pre` (from a verification line) fixes the stock line, type and bucket. */
async function fgaForm(pre, done) {
  let meta; try { meta = await api('fga.meta', {}); } catch (e) { toast(fgsErr(e), 'err'); return; }
  const lines = meta.lines, noneLoc = '__none', locOpts = meta.locations.map((l) => [l.location_id, l.location_name + ' (' + l.location_code + ')']);
  const types = pre ? (pre.diff < 0 ? ['Stock Correction (−)', 'Damaged Stock / Write-Off'] : ['Stock Correction (+)']) : meta.types;
  const lbl = (l) => l.party_name + ' · ' + (l.model_name || 'No model') + ' · ' + l.component + ' ' + fgsDims(l) + ' · Dist. ' + (l.distributor === '' || l.distributor == null ? '—' : l.distributor) + (l.flute ? ' · ' + l.flute : '') + ' · ' + (l.location_id ? l.location_name : 'Unassigned');
  let cur = null;
  const m = openModal('<div class="dh"><h2>' + (pre ? 'Adjust stock from verification' : 'New Adjustment / Transfer') + '</h2></div><div class="db fgs-form"><div class="banner crit" id="fm-sum" hidden></div>' +
    (pre ? '<div class="banner">Verification line: <b>' + esc(pre.label) + '</b>. ERP stock ' + pkInt(pre.erp) + ' pcs, counted ' + pkInt(pre.actual) + ' pcs: difference <b>' + fgSigned(pre.diff) + ' pcs</b>. Stock is never changed automatically; this posts the correction you choose.</div>' : '') +
    '<div class="grid prr-grid">' + fld('Transaction type', 'txn_type', '', { type: 'select', options: types, blank: types.length > 1 ? 'Select…' : false, req: true }) +
    '<div class="f wide2" data-field="stock_id"><label>Stock line (from the Master Stock Register) <span class="req">*</span></label><div id="fm-line"></div><div class="err"></div></div></div>' +
    '<div class="kv dr-kv wide3" id="fm-spec"></div>' +
    '<div class="grid prr-grid">' + fld('Stock status', 'bucket', '', { type: 'select', options: ['Non-Packed', 'Packed'], blank: 'Select…', req: true }) + '<div class="f" data-field="from"><label>From / current location</label><input id="fm-from" readonly><div class="err"></div></div>' +
    '<div class="f" data-field="to_location_id" id="fm-tow" hidden><label for="fm-to">To location <span class="req">*</span></label>' + rmSel('id="fm-to" data-f="to_location_id"', [[noneLoc, 'Unassigned']].concat(locOpts), '', 'Select…') + '<div class="err"></div></div>' +
    fld('Quantity (Pcs)', 'pcs', pre ? String(Math.abs(pre.diff)) : '', { inputmode: 'numeric', req: true }) + '</div>' +
    '<div class="banner" id="fm-avail"></div>' +
    '<div class="grid prr-grid">' + fld('Reason', 'reason', '', { type: 'textarea', req: true, cls: 'wide2', max: 300 }) + fld('Reference ID (optional)', 'reference_id', '', { max: 60 }) + '</div>' +
    '<div class="small muted" id="fm-role"></div></div>' +
    '<div class="df"><button class="btn" data-close>Cancel</button><button class="btn primary" id="fm-ok">Post</button></div>', { wide: true, locked: true });
  const ov = m.el, typeEl = $('[data-f="txn_type"]', ov), bkEl = $('[data-f="bucket"]', ov), pcsEl = $('[data-f="pcs"]', ov);
  const lineBox = $('#fm-line', ov); let lineKey = '';
  const combo = fgCombo(lineBox, { label: 'Stock line', all: 'Select a stock line…', options: lines.map((l) => [l.row_id, lbl(l)]), value: '', onChange: (k) => { lineKey = k; cur = lines.filter((l) => l.row_id === k)[0] || null; refresh(); } });
  if (pre) {
    cur = lines.filter((l) => l.stock_id === pre.stock_id && (l.location_id || '') === (pre.location_id || ''))[0] || null;
    if (!cur && pre.row) { const r = pre.row; cur = { row_id: '__pre', stock_id: pre.stock_id, party_name: r.party_name, model_name: r.model_name, component: r.component, length_mm: r.length_mm, width_mm: r.width_mm, thickness_mm: r.thickness_mm, distributor: r.distributor, flute: r.flute, location_id: pre.location_id || '', location_name: r.location_name, nonpacked_pcs: 0, packed_pcs: 0, nonpacked_available: 0, packed_available: 0 }; }
    if (cur) { lineKey = cur.row_id; if (cur.row_id !== '__pre') combo.fgSet(cur.row_id); else { const inp = $('input', lineBox); inp.value = lbl(cur); inp.disabled = true; } }
    bkEl.value = pre.bucket; bkEl.disabled = true; typeEl.value = types[0];
  }
  function refresh() {
    const t = typeEl.value, transfer = t === 'Location Transfer', bk = bkEl.value; $('#fm-tow', ov).hidden = !transfer;
    $('#fm-spec', ov).innerHTML = cur ? [['Party', cur.party_name], ['Model', cur.model_name || '—'], ['Pad Type', cur.component], ['Length (mm)', pkQ(cur.length_mm)], ['Width (mm)', pkQ(cur.width_mm)], ['Height / Thickness (mm)', pkQ(cur.thickness_mm)], ['Distributor (mm)', cur.distributor === '' || cur.distributor == null ? '—' : cur.distributor], ['Flute', cur.flute || '—']].map((p) => rmKv(p[0], esc(p[1]))).join('') : '<div class="muted small">Choose a stock line: its party, model, pad type, size, distributor and flute fill in here and cannot be edited.</div>';
    $('#fm-from', ov).value = cur ? (cur.location_id ? cur.location_name : 'Unassigned') : '';
    const to = $('#fm-to', ov); [...to.options].forEach((o) => { o.hidden = cur && o.value === (cur.location_id || noneLoc); });
    const avail = cur ? (bk === 'Packed' ? cur.packed_available : bk === 'Non-Packed' ? cur.nonpacked_available : null) : null, q = Number(pcsEl.value), add = t === 'Stock Correction (+)';
    $('#fm-avail', ov).innerHTML = !cur ? 'Pick a stock line to see the stock at its location.' : 'At <b>' + esc(cur.location_id ? cur.location_name : 'Unassigned') + '</b>: Non-Packed <b>' + pkInt(cur.nonpacked_pcs) + '</b> (available ' + pkInt(cur.nonpacked_available) + ') · Packed <b>' + pkInt(cur.packed_pcs) + '</b> (available ' + pkInt(cur.packed_available) + ').' +
      (avail != null && t && !transfer && /^\d+$/.test(pcsEl.value) && q > 0 ? ' Stock after this: <b>' + pkInt(add ? avail + q : avail - q) + '</b> ' + bk.toLowerCase() + ' pcs' + (!add && q > avail ? ' <span class="fg-neg">(not enough stock; negative stock is never allowed)</span>' : '') + '.' : '');
    $('#fm-ok', ov).textContent = transfer ? 'Post transfer' : 'Post correction';
    $('#fm-role', ov).textContent = transfer ? 'Location transfers post immediately and are recorded in the movement ledger. Total stock never changes.' : (meta.can_approve ? 'As an Admin your correction is approved and posted immediately.' : 'Your correction is saved as “Pending Approval”: an Admin must approve it before the stock changes. Stock it would remove is held meanwhile.');
  }
  [typeEl, bkEl].forEach((e) => e.addEventListener('change', refresh)); pcsEl.addEventListener('input', refresh); refresh();
  let rid = uid();
  $('#fm-ok', ov).onclick = async (ev) => {
    const b = ev.currentTarget, t = typeEl.value, transfer = t === 'Location Transfer', loc = cur ? (cur.location_id || noneLoc) : '';
    const p = { request_id: rid, txn_type: t, stock_id: cur ? cur.stock_id : '', bucket: bkEl.value, pcs: pcsEl.value.trim(), reason: val(ov, 'reason'), reference_id: val(ov, 'reference_id') };
    if (transfer) { p.from_location_id = loc; p.to_location_id = $('#fm-to', ov).value; } else p.location_id = loc;
    if (pre) { p.verification_line_id = pre.line_id; if (cur) p.stock_id = cur.stock_id; }
    if (!cur && !pre) { showErrors(ov, [{ path: 'stock_id', message: 'Choose the stock line.' }]); return; }
    b.disabled = true; const sum = $('#fm-sum', ov);
    try { const x = await api('fga.save', p); m.close(); toast(x.status === 'Pending Approval' ? 'Saved. ' + x.adj_id + ' is waiting for Admin approval.' : (transfer ? 'Transfer posted.' : 'Correction posted.') + ' ' + x.adj_id, 'ok'); if (done) done(x); }
    catch (e) { b.disabled = false; if (e.code === 'CONFLICT' || e.code === 'NOT_FOUND') rid = uid(); const loose = showErrors(ov, e.details || []); sum.hidden = !(loose.length || !(e.details || []).length); sum.textContent = loose.length ? loose.join(' ') : (e.details && e.details.length ? '' : e.message); }
  };
}
function fgaDecide(r, done) {
  if (!r) return;
  const m = openModal('<div class="dh"><h2>Review ' + esc(r.txn_id) + '</h2></div><div class="db"><div class="banner crit" id="dc-err" hidden></div><div class="kv dr-kv wide3">' + [['Type', r.type], ['Party', r.party_name], ['Model', r.model_name || '—'], ['Pad', r.component + ' ' + fgsDims(r)], ['Status', r.bucket], ['Location', r.delta_pcs < 0 ? r.from_location : r.to_location], ['Quantity', fgSigned(r.delta_pcs) + ' pcs'], ['Requested by', r.created_by], ['Reason', r.reason]].map((p) => rmKv(p[0], esc(p[1]))).join('') + '</div>' +
    '<div class="grid prr-grid">' + fld('Note (optional)', 'note', '', { type: 'textarea', cls: 'wide2', max: 300 }) + '</div><div class="small muted">Approving re-checks the stock at the moment you approve, so stock can never go below zero.</div></div><div class="df"><button class="btn" data-close>Cancel</button><button class="btn" id="dc-no">Reject</button><button class="btn primary" id="dc-ok">Approve</button></div>', { locked: true });
  const go = (decision) => async () => { const er = $('#dc-err', m.el); er.hidden = true; [$('#dc-ok', m.el), $('#dc-no', m.el)].forEach((b) => { b.disabled = true; });
    try { await api('fga.decide', { adj_id: r.txn_id, decision, note: val(m.el, 'note'), expected_version: r.version }); m.close(); toast(decision === 'Approve' ? 'Approved and posted.' : 'Rejected.', 'ok'); done(); } catch (e) { [$('#dc-ok', m.el), $('#dc-no', m.el)].forEach((b) => { b.disabled = false; }); er.hidden = false; er.textContent = fgsErr(e); } };
  $('#dc-ok', m.el).onclick = go('Approve'); $('#dc-no', m.el).onclick = go('Reject');
}
function fgaReverse(r, done) {
  if (!r) return;
  const m = openModal('<div class="dh"><h2>Reverse ' + esc(r.txn_id) + '</h2></div><div class="db"><div class="banner crit" id="rv-err" hidden></div><div class="banner">' + (r.kind === 'transfer' ? 'This posts a mirrored transfer that moves the stock back.' : 'This posts an opposite entry. The original record stays in the register.') + ' A reversal cannot itself be reversed.</div><div class="grid prr-grid">' + fld('Reason for reversal', 'reason', '', { type: 'textarea', req: true, cls: 'wide2', max: 300 }) + '</div></div><div class="df"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rv-ok">Reverse</button></div>', { locked: true });
  let rid = uid(); $('#rv-ok', m.el).onclick = async (ev) => { const b = ev.currentTarget, er = $('#rv-err', m.el); er.hidden = true; b.disabled = true;
    try { await api('fga.reverse', { request_id: rid, adj_id: r.txn_id, reason: val(m.el, 'reason') }); m.close(); toast('Reversed.', 'ok'); done(); } catch (e) { b.disabled = false; const loose = showErrors(m.el, e.details || []); if (e.code === 'CONFLICT') rid = uid(); er.hidden = !(loose.length || !(e.details || []).length); er.textContent = loose.length ? loose.join(' ') : e.message; } };
}
