'use strict';
/* ---------- Dispatch Department: Dashboard, New Dispatch Entry, Order-Wise Dispatch Status, Dispatch Register, Dispatch Reports ----------
   Every figure comes from the server: Ready-for-Dispatch packing (the Packing Department's cartons), Sales Orders, and the confirmed dispatch records. Nothing is typed in except the dispatch
   itself (quantities, delivery details, vehicle). Reuses the shell, drawer, table, KPI-card, reason-dialog and Excel-writer helpers of the Packing Department. */
Object.assign(RM_ACT, { DSP_CONFIRM: 'Dispatch confirmed', DSP_CANCEL: 'Dispatch cancelled', DSP_DELIVERY_OVERRIDE: 'Delivery details overridden', DSP_PACKING_OVERRIDE: 'Carton size overridden (CBM only)' });
const DSP = { dash: { q: '', city: '', status: '', tp: {}, tq: {}, ts: {} }, ord: { q_order: '', q_party: '', q_place: '', status: '', start: '', end: '', tbl: { sort: 'order_date', dir: 'desc' } },
  reg: { q_dispatch: '', q_order: '', q_party: '', q_consignee: '', q_vehicle: '', status: '', start: '', end: '', tbl: { sort: 'dispatch_date', dir: 'desc' } },
  rpt: { mode: 'daily', date: '', month: '', start: '', end: '', q_order: '', q_party: '', q_consignee: '', q_city: '', q_vehicle: '', q_transporter: '', status: 'Confirmed', tbl: { sort: 'dispatch_date', dir: 'desc' }, data: null }, open: '' };

(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'disp', label: 'Dispatch Department', icon: 'pack', requires: 'disp.dash', home: '#dispatch/dashboard', items: [
  ['#dispatch/dashboard', 'Dispatch Dashboard'], ['#dispatch/new', 'New Dispatch Entry'], ['#dispatch/orders', 'Order-Wise Dispatch Status'], ['#dispatch/register', 'Dispatch Register'], ['#dispatch/reports', 'Dispatch Reports']] });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  let m; const deny = () => (pg.innerHTML = pageHead('Dispatch Department', '') + '<div class="banner warn">Your role cannot open the Dispatch Department.</div>');
  if (h === 'dispatch/dashboard') return { nav: 'dispatch/dashboard', crumb: 'Dispatch Department › Dispatch Dashboard', run: () => (can('disp.dash') ? pageDispDash(pg) : deny()) };
  if ((m = /^dispatch\/new(?:\/(packed|stock)(?:\/([^\/]*))?(?:\/([^\/]+))?)?$/.exec(h))) return { nav: 'dispatch/new', crumb: 'Dispatch Department › New Dispatch Entry', run: () => (can('disp.confirm') ? pageDispEntry(pg, m[1] || '', m[2] || '', m[3] || '') : deny()) };
  if (h === 'dispatch/orders') return { nav: 'dispatch/orders', crumb: 'Dispatch Department › Order-Wise Dispatch Status', run: () => (can('disp.orders') ? pageDispOrders(pg) : deny()) };
  if (h === 'dispatch/register') return { nav: 'dispatch/register', crumb: 'Dispatch Department › Dispatch Register', run: () => (can('disp.register') ? pageDispRegister(pg) : deny()) };
  if (h === 'dispatch/reports') return { nav: 'dispatch/reports', crumb: 'Dispatch Department › Dispatch Reports', run: () => (can('disp.rpt') ? pageDispReports(pg) : deny()) };
  return null;
});

/* ---------------------------------------------------------------- shared small pieces ---------------------------------------------------------------- */
const dspPillClass = { 'Pending Dispatch': '', 'Partially Dispatched': 's-prod', 'Fully Dispatched': 's-disp', 'Confirmed': 'ok', 'Cancelled': 's-cancel', 'Not Started': '', 'Partially Packed': 's-part', 'Fully Packed': 'ok' };
const dspPill = (s) => '<span class="pill ' + (dspPillClass[s] || '') + '">' + esc(s) + '</span>';
const dspSize = (r) => esc(r.component) + ' ' + pkQ(r.length_mm) + ' × ' + pkQ(r.width_mm) + ' × ' + pkQ(r.thickness_mm);
const dspBox = (r) => pkQ(r.outbox_length_mm) + ' × ' + pkQ(r.outbox_width_mm) + ' × ' + pkQ(r.outbox_height_mm);
const dspDash = (v) => (v === '' || v === null || v === undefined ? '<span class="muted">—</span>' : esc(v));
const dspNone = (v) => (v ? esc(v) : '<span class="muted">—</span>');
const dspNum = (v) => Number(v) || 0;
const dspCbm = (l, w, t, n) => (dspNum(l) * dspNum(w) * dspNum(t) * dspNum(n)) / 1e9;
function dspBind(root, attr, fn) { $$('[' + attr + ']', root).forEach((b) => b.onclick = (e) => { e.preventDefault(); fn(b.getAttribute(attr)); }); }
function dspPanelTable(box, cols, rows, state, redraw, empty) {
  if (!rows.length) { box.innerHTML = rmNone(empty); return; }
  cols.forEach((c) => { if (!c.sortVal && !c.nosort) c.sortVal = (r) => r[c.key]; });
  const t = tableHtml(cols, rows, { state, pageSize: 10 }); box.innerHTML = t.html; bindTable(box, state, redraw);
}
const dspFilterChange = (root, id, key, F, fn, ev) => { const el = $(id, root); el[ev || 'oninput'] = (e) => { F[key] = e.target.value.trim ? e.target.value.trim() : e.target.value; fn(); }; };
const dspDateErr = (F, err) => { err.textContent = ''; if (F.start && F.end && F.start > F.end) { err.textContent = 'The From date cannot be later than the To date.'; return true; } return false; };

/* ====================================================== A. Dispatch Dashboard ====================================================== */
dspPillClass['Ready for Dispatch'] = 'ok'; dspPillClass['Unpacked'] = 's-part'; dspPillClass['Packed'] = 'ok';
const DD_FLOW = [['pending', 'Pending Dispatch', 'dc-c3'], ['partial', 'Partially Dispatched', 'dc-c2'], ['full', 'Fully Dispatched', 'dc-c1']];
const DD_MODES = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['custom', 'Custom']];
const DD_METRICS = [['pads', 'Dispatched Pads', 'pcs'], ['outboxes', 'Dispatched Outboxes', 'outboxes'], ['cbm', 'Dispatched CBM', 'CBM'], ['entries', 'Dispatch Entries', 'entries']];
const ddFmt = (m, v) => (m === 'cbm' ? dcN2(v) : pkInt(Math.round(v)));
const ddDonut = (c, total) => {
  const r = 42, C = 2 * Math.PI * r; let off = 0, segs = '';
  if (total > 0) DD_FLOW.forEach((s) => { const n = c[s[0]] || 0; if (!n) return; const len = C * n / total; segs += '<circle class="dc-seg ' + s[2] + '" cx="55" cy="55" r="' + r + '" stroke-dasharray="' + len.toFixed(3) + ' ' + (C - len).toFixed(3) + '" stroke-dashoffset="' + (-off).toFixed(3) + '" transform="rotate(-90 55 55)"><title>' + s[1] + ': ' + n + '</title></circle>'; off += len; });
  return '<svg class="dc-donut" viewBox="0 0 110 110" role="img" aria-label="' + total + ' Sales Orders by dispatch status"><circle class="dc-seg-bg" cx="55" cy="55" r="' + r + '"/>' + segs + '<text x="55" y="53" text-anchor="middle" class="dc-dn">' + total + '</text><text x="55" y="68" text-anchor="middle" class="dc-dl">' + (total === 1 ? 'Order' : 'Orders') + '</text></svg>';
};
function ddTrend(t) {
  if (!t.has_data) return '<div class="dd-empty">No confirmed dispatch between ' + esc(fmtDate(t.start)) + ' and ' + esc(fmtDate(t.end)) + '. Nothing is charted until a dispatch is confirmed.</div>';
  const m = t.metric, bk = t.buckets, n = bk.length, cbm = m === 'cbm', sc = pkrScale(Math.max.apply(null, bk.map((b) => b.value).concat([0]))), W = 620, H = 236, L = cbm ? 56 : 52, R = 8, T = 18, B = 34, pw = W - L - R, ph = H - T - B, slot = pw / Math.max(n, 1), bw = Math.min(46, slot * 0.62);
  const lab = (b) => (t.step === 'month' ? new Date(b.key + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }) : new Date(b.key + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }));
  const every = Math.max(1, Math.ceil(n / 12)); let g = '', bars = '', xl = '';
  for (let i = 0; i <= 4; i++) { const y = T + ph - (ph * i / 4); g += '<line class="pr-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="pr-yl" x="' + (L - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + ddFmt(m, sc.step * i) + '</text>'; }
  bk.forEach((b, i) => {
    const v = b.value, h = sc.max > 0 ? ph * v / sc.max : 0, x = L + slot * i + (slot - bw) / 2, y = T + ph - h;
    bars += '<g><title>' + esc(lab(b) + ': ' + ddFmt(m, v)) + '</title><rect class="pr-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(h, v > 0 ? 1 : 0).toFixed(1) + '" rx="2"/>' + (n <= 14 && v > 0 ? '<text class="pr-vl" x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle">' + ddFmt(m, v) + '</text>' : '') + '</g>';
    if (i % every === 0) xl += '<text class="pr-xl" x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle">' + esc(lab(b)) + '</text>';
  });
  const md = DD_METRICS.filter((x) => x[0] === m)[0];
  return '<svg class="pr-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Dispatch trend: ' + esc(md[1]) + '">' + g + bars + xl + '</svg><div class="small muted pk-unit">' + esc(md[1]) + ' (' + md[2] + ') · one bar per ' + t.step + ' · confirmed dispatch entries only · total ' + ddFmt(m, t.total) + '</div>';
}
function ddTable(box, cols, rows, state, redraw, empty, foot) {
  if (!rows.length) { box.innerHTML = rmNone(empty); return; }
  cols.forEach((c) => { if (!c.sortVal && !c.nosort) c.sortVal = (r) => r[c.key]; });
  const t = tableHtml(cols, rows, { state, pageSize: 10 });
  const tf = foot ? '<tfoot><tr class="dd-tf">' + cols.map((c, i) => '<td class="' + (c.num ? 'num' : '') + '">' + (foot[c.key] !== undefined ? foot[c.key] : i === 0 ? 'Total (all ' + rows.length + ')' : '') + '</td>').join('') + '</tr></tfoot>' : '';
  box.innerHTML = t.html.replace('</tbody></table>', '</tbody>' + tf + '</table>'); bindTable(box, state, redraw);
}
const ddSum = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
function ddPartyGroups(rows) {
  const by = {}, out = [];
  rows.forEach((r) => { const g = by[r.party_name] || (by[r.party_name] = { party_name: r.party_name, orders: [], ordered_pcs: 0, dispatched_pcs: 0, pending_pcs: 0, packed_pcs: 0 }); if (!by[r.party_name].o) { by[r.party_name].o = 1; out.push(g); } g.orders.push(r); g.ordered_pcs += r.ordered_pcs; g.dispatched_pcs += r.dispatched_pcs; g.pending_pcs += r.pending_pcs; g.packed_pcs += r.packed_pcs; });
  out.forEach((g) => {
    g.order_count = g.orders.length; const ps = g.orders.map((o) => o.packing_status), ds = g.orders.map((o) => o.dispatch_status);
    g.packing_status = ps.every((s) => s === 'Fully Packed') ? 'Fully Packed' : ps.every((s) => s === 'Not Started') ? 'Not Started' : 'Partially Packed';
    g.dispatch_status = ds.every((s) => s === 'Fully Dispatched') ? 'Fully Dispatched' : ds.every((s) => s === 'Pending Dispatch') ? 'Pending Dispatch' : 'Partially Dispatched';
  });
  return out;
}
function ddExport(d, F) {
  const H = fgsH, N = (v) => ({ v, s: 3 }), P = (v) => ({ v, s: 5 }), k = d.kpi, t = d.trend, B = fgsB;
  const filt = [F.q && 'Search: ' + F.q, F.city && 'Destination: ' + F.city, F.status && 'Status: ' + F.status, F.start && 'Order from: ' + F.start, F.end && 'Order to: ' + F.end].filter(Boolean);
  const sum = [[B('DISPATCH DASHBOARD')], ['Export date', poStamp()], ['Filters', filt.length ? filt.join('; ') : 'None'], ['Note', 'KPIs cover the whole business. Filters apply to the tables, the status overview and the trend.'], [''], H(['Measure', 'Value']),
    ['Open Sales Orders', N(k.open_orders)], ['Ready for Dispatch (orders)', N(k.ready_orders)], ['Ready Outboxes', N(k.ready_outboxes)], ['Finished Goods Stock (pcs)', N(k.fg_pcs)], ['  of which packed (pcs)', N(k.fg_packed_pcs)], ['  of which not yet packed (pcs)', N(k.fg_unpacked_pcs)],
    ['  packed and allocated to Sales Orders (pcs)', N(k.fg_allocated_pcs)], ['  packed and unreserved (pcs)', N(k.fg_available_pcs)], ['Pending Dispatch Quantity (pcs)', N(k.pending_pcs)], ['Total Dispatch Entries (confirmed)', N(k.entries)], ['Dispatched Quantity (pcs)', N(k.dispatched_pcs)], ['Total Dispatched Pad CBM', P(k.dispatched_cbm)], ['Total Dispatched Outbox CBM', P(k.dispatched_outbox_cbm)]];
  const ready = [H(['Sales Order ID', 'Packing Entry ID', 'Customer / Party', 'Delivery Party / Consignee', 'Destination City', 'Model', 'Packed Pieces Available', 'Available Outboxes', 'Outbox CBM', 'Readiness Status', 'Dispatch Status']),
    ...d.packed.map((r) => [r.order_id, r.packing_entry_id, r.party_name, r.consignee_name, r.delivery_city, r.model_name, N(r.available_pcs), N(r.ready_outboxes), P(r.available_outbox_cbm), r.readiness_status, r.dispatch_status]),
    [B('Total'), '', '', '', '', '', N(ddSum(d.packed, 'available_pcs')), N(ddSum(d.packed, 'ready_outboxes')), P(ddSum(d.packed, 'available_outbox_cbm'))]];
  const ord = [H(['Sales Order ID', 'Order Date', 'Customer / Party', 'Delivery Party / Consignee', 'Delivery City', 'Ordered Pieces', 'Packed Pieces', 'Dispatched Pieces', 'Pending Pieces', 'Packing Status', 'Dispatch Status']),
    ...d.parties.map((r) => [r.order_id, r.order_date, r.party_name, r.consignee_name, r.delivery_city, N(r.ordered_pcs), N(r.packed_pcs), N(r.dispatched_pcs), N(r.pending_pcs), r.packing_status, r.dispatch_status]),
    [B('Total'), '', '', '', '', N(ddSum(d.parties, 'ordered_pcs')), N(ddSum(d.parties, 'packed_pcs')), N(ddSum(d.parties, 'dispatched_pcs')), N(ddSum(d.parties, 'pending_pcs'))]];
  const grp = ddPartyGroups(d.parties), pty = [H(['Customer / Party', 'Sales Orders', 'Sales Order IDs', 'Ordered Pieces', 'Dispatched Pieces', 'Pending Pieces', 'Packing Status', 'Dispatch Status']),
    ...grp.map((g) => [g.party_name, N(g.order_count), g.orders.map((o) => o.order_id).join(', '), N(g.ordered_pcs), N(g.dispatched_pcs), N(g.pending_pcs), g.packing_status, g.dispatch_status])];
  const fg = [H(['Customer / Party', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Packed / Unpacked', 'Total Stock', 'Allocated Stock', 'Available Stock', 'Available CBM', 'Stock Location', 'Sales Orders']),
    ...d.fg.map((r) => [r.party_name, r.model_name, r.component, N(r.length_mm), N(r.width_mm), N(r.thickness_mm), r.state, N(r.total_pcs), N(r.allocated_pcs), N(r.available_pcs), P(r.available_cbm), r.location_name, r.orders]),
    [B('Total'), '', '', '', '', '', '', N(ddSum(d.fg, 'total_pcs')), N(ddSum(d.fg, 'allocated_pcs')), N(ddSum(d.fg, 'available_pcs')), P(ddSum(d.fg, 'available_cbm'))]];
  const st = [H(['Dispatch Status', 'Sales Orders']), ...DD_FLOW.map((s) => [s[1], N(d.flow[s[0]])]), [B('Total'), N(d.flow.pending + d.flow.partial + d.flow.full)]];
  const tr = [[B('Dispatch trend (confirmed dispatch entries only)')], ['Period', t.start + ' to ' + t.end + ' · one row per ' + t.step], [''], H(['Period', 'Pads', 'Outboxes', 'Pad CBM', 'Dispatch Entries']), ...t.buckets.map((b) => [b.key, N(b.pads), N(b.outboxes), P(b.cbm), N(b.entries)])];
  fgsXlsx('dispatch-dashboard-' + poStamp(), [{ name: 'Summary', rows: sum, widths: [44, 60] }, { name: 'Ready for Dispatch', rows: ready, widths: [18, 18, 28, 28, 18, 24, 20, 18, 14, 20, 20] }, { name: 'Pending Orders', rows: ord, widths: [18, 13, 28, 28, 18, 14, 14, 16, 14, 16, 20] },
    { name: 'Party Summary', rows: pty, widths: [30, 12, 40, 14, 16, 14, 16, 20] }, { name: 'Finished Goods', rows: fg, widths: [28, 22, 10, 12, 12, 14, 16, 12, 14, 14, 14, 20, 24] }, { name: 'Status Overview', rows: st, widths: [26, 14] }, { name: 'Dispatch Trend', rows: tr, widths: [16, 12, 12, 12, 16] }]);
}
async function pageDispDash(root) {
  const F = DSP.dash; Object.assign(F, { start: F.start || '', end: F.end || '', tmode: F.tmode || 'monthly', tmetric: F.tmetric || 'pads', tmonth: F.tmonth || '', tstart: F.tstart || '', tend: F.tend || '', grp: F.grp || 'order', exp: F.exp || {}, tab: F.tab || 'fg', tf: F.tf || {} });
  let seq = 0, data = null; const can2 = can('disp.confirm');
  const refreshBtn = '<button class="btn" id="dd-refresh" type="button">' + '↻ ' + 'Refresh</button>';
  root.innerHTML = pageHead('Dispatch Dashboard', 'Packed orders ready to go, Sales Orders still waiting, and finished goods in stock. Everything comes from Sales, the Packing Department and the Finished Goods ledger; only a confirmed Dispatch Entry deducts stock.',
    (can2 ? '<a class="btn primary" id="dd-new" href="#dispatch/new">' + icon('plus') + 'New Dispatch Entry</a>' : '') + '<button class="btn" id="dd-xlsx" type="button">' + icon('save') + 'Export Excel</button>' + refreshBtn).replace('class="page-head"', 'class="page-head po-head"') +
    '<div id="dd-kpis" class="loading">Loading…</div><div id="dd-sum" class="dd-sum"></div><div id="dd-awaiting"></div>' +
    '<div class="panel po-fp"><div class="po-fh"><span class="po-ft">' + PO_I.filter + ' Filters</span><button class="btn sm po-ftog" id="dd-ftog" aria-expanded="true">Hide filters</button></div><div class="po-fbody" id="dd-fb"><div class="po-frow dd-frow" id="dd-f"></div><div class="small muted cn-note" id="dd-err"></div></div></div>' +
    '<div class="dd-two" id="dd-an"></div>' +
    '<div class="panel dd-pp"><div class="ph"><h3>Packed Orders Ready for Dispatch</h3><span class="muted small" id="dd-ca"></span></div><div class="pb" id="dd-packed"></div></div>' +
    '<div class="panel dd-pp"><div class="ph"><h3>Party-Wise Pending Dispatch Orders</h3><span class="dd-ph2"><span class="seg" id="dd-gseg" role="tablist"><button role="tab" data-g="order">By order</button><button role="tab" data-g="party">By party</button></span><span class="muted small" id="dd-cb"></span></span></div><div class="pb" id="dd-parties"></div></div>' +
    '<div class="panel dd-pp"><div class="ph"><h3>Finished Goods Available for Dispatch</h3><span class="dd-ph2"><span class="seg" id="dd-tseg" role="tablist"><button role="tab" data-t="fg">Stock ledger</button><button role="tab" data-t="stock">Ready cartons without a Sales Order</button></span><span class="muted small" id="dd-cc"></span></span></div>' +
    '<div class="pb"><div class="small muted dd-fgnote" id="dd-fgnote"></div><div id="dd-fg"></div><div id="dd-stock"></div></div></div>';
  const years = []; { const ty = new Date().getFullYear(); for (let y = ty; y >= ty - 4; y--) years.push(y); }
  function drawFilters(cities) {
    $('#dd-f', root).innerHTML = '<div class="f dd-fq"><label for="df-q">Search</label><input id="df-q" type="search" placeholder="Sales Order ID, party, customer, consignee, brand or packing ID" value="' + esc(F.q) + '" autocomplete="off"></div>' +
      '<div class="f"><label for="df-c">Delivery destination</label>' + rmSel('id="df-c"', (cities || []).concat(F.city && (cities || []).indexOf(F.city) < 0 ? [F.city] : []).map((x) => [x, x]), F.city, 'All destinations') + '</div>' +
      '<div class="f"><label for="df-s">Dispatch status</label>' + rmSel('id="df-s"', ['Pending Dispatch', 'Partially Dispatched', 'Fully Dispatched'].map((x) => [x, x]), F.status, 'All statuses') + '</div>' +
      '<div class="f"><label for="df-a">Order date from</label><input id="df-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="df-b">Order date to</label><input id="df-b" type="date" value="' + esc(F.end) + '"></div>' +
      '<div class="f po-fb"><label>&nbsp;</label><span><button class="btn" id="df-clear" type="button">Clear Filters</button><button class="btn primary" id="df-apply" type="button">Apply Filters</button></span></div>';
    const sync = () => { F.q = $('#df-q', root).value.trim(); F.city = $('#df-c', root).value; F.status = $('#df-s', root).value; F.start = $('#df-a', root).value; F.end = $('#df-b', root).value; };
    $('#df-q', root).oninput = debounce(() => { sync(); resetPages(); load(); }, 250);
    ['df-c', 'df-s', 'df-a', 'df-b'].forEach((i) => { $('#' + i, root).onchange = () => { sync(); resetPages(); load(); }; });
    $('#df-apply', root).onclick = () => { sync(); resetPages(); load(); };
    $('#df-clear', root).onclick = () => { Object.assign(F, { q: '', city: '', status: '', start: '', end: '' }); resetPages(); drawFilters(data && data.options.cities); load(); };
    $('#dd-f', root).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); sync(); resetPages(); load(); } };
  }
  const resetPages = () => { F.tp.page = 1; F.tq.page = 1; F.ts.page = 1; F.tf.page = 1; };
  const params = () => ({ q: F.q, city: F.city, status: F.status, start: F.start, end: F.end, tmode: F.tmode, tmetric: F.tmetric, tmonth: F.tmonth, tstart: F.tstart, tend: F.tend });
  async function load() {
    const mine = ++seq, er = $('#dd-err', root); er.textContent = '';
    if (F.start && F.end && F.start > F.end) { er.textContent = 'The Order date From cannot be later than the To date.'; return; }
    if (F.tmode === 'custom' && (!F.tstart || !F.tend || F.tstart > F.tend)) { if (data) { data.trend = Object.assign({}, data.trend, { has_data: false, buckets: [] }); } drawAn(F.tstart && F.tend ? 'The trend From date cannot be later than the To date.' : 'Enter both trend dates.'); return; }
    let d; try { d = await api('disp.dash', params()); } catch (e) { if (mine === seq && root.isConnected) { $('#dd-kpis', root).className = ''; $('#dd-kpis', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; } return; }
    if (mine !== seq || !root.isConnected) return; const first = !data; data = d; if (!F.tmonth) F.tmonth = d.trend.month; if (first || !$('#df-c', root).options.length || [...$('#df-c', root).options].length - 1 !== d.options.cities.length) drawFilters(d.options.cities); draw();
  }
  function drawAn(msg) {
    const d = data, flow = d.flow, total = flow.pending + flow.partial + flow.full, t = d.trend, pc = (n) => (total ? (n * 100 / total).toFixed(2) : '0.00');
    const pick = F.tmode === 'custom' ? '<div class="f"><label for="dt-a">From</label><input id="dt-a" type="date" value="' + esc(F.tstart) + '"></div><div class="f"><label for="dt-b">To</label><input id="dt-b" type="date" value="' + esc(F.tend) + '"></div>'
      : '<div class="f"><label for="dt-m">' + (F.tmode === 'monthly' ? 'Last 12 months ending' : 'Month') + '</label><input id="dt-m" type="month" value="' + esc(F.tmonth) + '"></div>';
    $('#dd-an', root).innerHTML = '<div class="panel dd-p"><div class="ph"><h3>Dispatch Status Overview</h3><span class="small muted">' + total + ' Sales Order' + (total === 1 ? '' : 's') + ' in view</span></div><div class="pb dc-st">' + ddDonut(flow, total) +
      '<ul class="dc-leg">' + DD_FLOW.map((x) => '<li><i class="dc-sw ' + x[2] + '"></i><span>' + x[1] + '</span><b>' + pkInt(flow[x[0]]) + '</b><small>(' + pc(flow[x[0]]) + '%)</small></li>').join('') + '</ul></div>' +
      '<div class="dd-mini"><div><span>Ordered</span><b>' + pkInt(ddSum(d.parties, 'ordered_pcs')) + '</b></div><div><span>Dispatched</span><b>' + pkInt(ddSum(d.parties, 'dispatched_pcs')) + '</b></div><div><span>Pending</span><b>' + pkInt(ddSum(d.parties, 'pending_pcs')) + '</b></div><small class="muted">pcs on the orders in the table below</small></div></div>' +
      '<div class="panel dd-p"><div class="ph"><h3>Dispatch Trend</h3><span class="dd-ph2"><span class="seg" id="dt-seg" role="tablist">' + DD_MODES.map((m) => '<button role="tab" data-m="' + m[0] + '" class="' + (F.tmode === m[0] ? 'on' : '') + '" aria-selected="' + (F.tmode === m[0]) + '">' + m[1] + '</button>').join('') + '</span>' +
      '<label class="sr-only" for="dt-metric">Metric</label>' + rmSel('id="dt-metric"', DD_METRICS.map((m) => [m[0], m[1]]), F.tmetric, false) + '</span></div><div class="pb"><div class="dd-pick">' + pick + '</div>' + (msg ? '<div class="small cn-note pk-over" id="dt-err">' + esc(msg) + '</div>' : '') +
      '<div id="dt-chart">' + (msg ? '' : ddTrend(t)) + '</div></div></div>';
    $$('#dt-seg button', root).forEach((b) => b.onclick = () => { F.tmode = b.dataset.m; if (F.tmode === 'custom' && !F.tstart) { F.tend = data.today; F.tstart = (() => { const x = new Date(data.today + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - 29); return x.toISOString().slice(0, 10); })(); } load(); });
    $('#dt-metric', root).onchange = (e) => { F.tmetric = e.target.value; load(); };
    ['dt-m', 'dt-a', 'dt-b'].forEach((i) => { const el = $('#' + i, root); if (el) el.onchange = () => { if (i === 'dt-m') F.tmonth = el.value || data.trend.month; if (i === 'dt-a') F.tstart = el.value; if (i === 'dt-b') F.tend = el.value; load(); }; });
  }
  function draw() {
    const d = data, k = d.kpi; $('#dd-kpis', root).className = '';
    $('#dd-kpis', root).innerHTML = '<div class="kgrid dd-k6">' + poKard('po-k1', PO_I.orders, 'Open Sales Orders', pkInt(k.open_orders), 'orders', 'Not yet fully dispatched') + poKard('po-k2', PO_I.full, 'Ready for Dispatch', pkInt(k.ready_orders), 'orders', 'Marked Ready, cartons left') +
      poKard('po-k3', DC_I.box, 'Ready Outboxes', pkInt(k.ready_outboxes), 'outboxes', 'Orders and stock together') + poKard('po-k4', PO_I.pack, 'Finished Goods Stock', pkInt(k.fg_pcs), 'pcs', 'Packed ' + pkInt(k.fg_packed_pcs) + ' · To pack ' + pkInt(k.fg_unpacked_pcs)) +
      poKard('po-k5c', PO_I.pend, 'Pending Dispatch Quantity', pkInt(k.pending_pcs), 'pcs', 'Ordered, not yet dispatched') + poKard('po-k1', DC_I.truck, 'Total Dispatch Entries', pkInt(k.entries), 'entries', 'Confirmed, not cancelled') + '</div>';
    $('#dd-sum', root).innerHTML = '<span class="dd-sl">Dispatch summary</span><span><b>' + pkInt(k.dispatched_pcs) + '</b> pcs dispatched</span><span><b>' + dcN2(k.dispatched_cbm) + '</b> pad CBM dispatched</span><span><b>' + dcN2(k.dispatched_outbox_cbm) + '</b> outbox CBM dispatched</span>' +
      '<span><b>' + pkInt(k.fg_available_pcs) + '</b> unreserved packed pcs (' + dcN2(k.fg_available_cbm) + ' CBM)</span><span class="muted small">KPIs cover the whole business; filters apply to the charts and tables.</span>';
    $('#dd-awaiting', root).innerHTML = d.awaiting_ready ? '<div class="banner">' + pkInt(d.awaiting_ready) + ' packing entr' + (d.awaiting_ready === 1 ? 'y is' : 'ies are') + ' packed but not yet marked Ready for Dispatch, so ' + (d.awaiting_ready === 1 ? 'it is' : 'they are') + ' not listed below. <a class="lnk" href="#pack/ready">Open Dispatch Readiness</a></div>' : '';
    drawAn();
    const filt = !!(F.q || F.city || F.status || F.start || F.end);
    $('#dd-ca', root).textContent = d.packed.length + ' packing entr' + (d.packed.length === 1 ? 'y' : 'ies');
    ddTable($('#dd-packed', root), [
      { key: 'order_id', label: 'Sales Order ID', html: (r) => '<a href="#" class="lnk mono" data-so="' + esc(r.order_id) + '">' + esc(r.order_id) + '</a><div class="small muted mono">' + esc(r.packing_entry_id) + '</div>' },
      { key: 'party_name', label: 'Customer / Party', html: (r) => esc(r.party_name) + (r.brand_name ? '<div class="small muted">' + esc(r.brand_name) + '</div>' : '') }, { key: 'consignee_name', label: 'Delivery Party / Consignee', html: (r) => esc(r.consignee_name) },
      { key: 'delivery_city', label: 'Destination City', html: (r) => dspNone(r.delivery_city) }, { key: 'model_name', label: 'Model', html: (r) => dspNone(r.model_name) + r.sizes.map((z) => '<div class="small muted">' + dspSize(z) + '</div>').join('') },
      { key: 'available_pcs', label: 'Packed Pieces Available', num: 1, html: (r) => '<b>' + pkInt(r.available_pcs) + '</b>' }, { key: 'ready_outboxes', label: 'Available Outboxes', num: 1, html: (r) => pkInt(r.ready_outboxes) },
      { key: 'available_outbox_cbm', label: 'Outbox CBM', num: 1, html: (r) => dcN2(r.available_outbox_cbm) }, { key: 'readiness_status', label: 'Readiness Status', cls: 'ctr', html: (r) => dspPill(r.readiness_status) },
      { key: 'act', label: 'Actions', nosort: 1, cls: 'ctr', html: (r) => '<button class="btn sm" data-so="' + esc(r.order_id) + '">View</button>' + (can2 ? ' <a class="btn sm primary" href="#dispatch/new/packed/' + esc(r.order_id) + '/' + esc(r.packing_entry_id) + '">Dispatch</a>' : '') }],
      d.packed, F.tp, draw, filt ? 'No packed order matches these filters.' : 'No packed order is ready for dispatch. Orders appear here as soon as their packing is marked Ready for Dispatch; pending Sales Orders stay listed below.',
      { available_pcs: pkInt(ddSum(d.packed, 'available_pcs')), ready_outboxes: pkInt(ddSum(d.packed, 'ready_outboxes')), available_outbox_cbm: dcN2(ddSum(d.packed, 'available_outbox_cbm')) });
    drawParties(); drawStock();
    dspBind(root, 'data-so', (id) => dspOrderView(id, load));
    $$('[data-pty]', root).forEach((b) => b.onclick = (e) => { e.preventDefault(); const p = b.getAttribute('data-pty'); F.exp[p] = !F.exp[p]; drawParties(); dspBind($('#dd-parties', root), 'data-so', (id) => dspOrderView(id, load)); });
  }
  function drawParties() {
    const d = data, filt = !!(F.q || F.city || F.status || F.start || F.end); $$('#dd-gseg button', root).forEach((b) => { b.classList.toggle('on', b.dataset.g === F.grp); b.setAttribute('aria-selected', String(b.dataset.g === F.grp)); });
    const box = $('#dd-parties', root), empty = filt ? 'No Sales Order matches these filters.' : 'No open Sales Order with items.';
    if (F.grp === 'party') {
      const g = ddPartyGroups(d.parties); $('#dd-cb', root).textContent = g.length + ' part' + (g.length === 1 ? 'y' : 'ies') + ' · ' + d.parties.length + ' order' + (d.parties.length === 1 ? '' : 's');
      ddTable(box, [
        { key: 'party_name', label: 'Customer / Party', html: (r) => '<button class="dd-tg" data-pty="' + esc(r.party_name) + '" aria-expanded="' + !!F.exp[r.party_name] + '">' + (F.exp[r.party_name] ? '▾' : '▸') + ' ' + esc(r.party_name) + '</button>' +
          (F.exp[r.party_name] ? '<ul class="dd-ol">' + r.orders.map((o) => '<li><a href="#" class="lnk mono" data-so="' + esc(o.order_id) + '">' + esc(o.order_id) + '</a> <span class="muted small">' + esc(o.delivery_city || '') + '</span> · ordered ' + pkInt(o.ordered_pcs) + ' · pending <b>' + pkInt(o.pending_pcs) + '</b> ' + dspPill(o.dispatch_status) + '</li>').join('') + '</ul>' : '') },
        { key: 'order_count', label: 'Sales Orders', num: 1, html: (r) => pkInt(r.order_count) }, { key: 'ordered_pcs', label: 'Ordered Pieces', num: 1, html: (r) => pkInt(r.ordered_pcs) }, { key: 'dispatched_pcs', label: 'Dispatched Pieces', num: 1, html: (r) => pkInt(r.dispatched_pcs) },
        { key: 'pending_pcs', label: 'Pending Pieces', num: 1, html: (r) => '<b>' + pkInt(r.pending_pcs) + '</b>' }, { key: 'packing_status', label: 'Packing Status', cls: 'ctr', html: (r) => dspPill(r.packing_status) }, { key: 'dispatch_status', label: 'Dispatch Status', cls: 'ctr', html: (r) => dspPill(r.dispatch_status) },
        { key: 'act', label: 'View Orders', nosort: 1, cls: 'ctr', html: (r) => '<button class="btn sm" data-pty="' + esc(r.party_name) + '">' + (F.exp[r.party_name] ? 'Hide orders' : 'View orders') + '</button>' }], g, F.tq, drawParties, empty,
        { order_count: pkInt(ddSum(g, 'order_count')), ordered_pcs: pkInt(ddSum(g, 'ordered_pcs')), dispatched_pcs: pkInt(ddSum(g, 'dispatched_pcs')), pending_pcs: pkInt(ddSum(g, 'pending_pcs')) });
      $$('[data-pty]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); const p = b.getAttribute('data-pty'); F.exp[p] = !F.exp[p]; drawParties(); });
    } else {
      $('#dd-cb', root).textContent = d.parties.length + ' order' + (d.parties.length === 1 ? '' : 's');
      ddTable(box, [
        { key: 'order_id', label: 'Sales Order ID', html: (r) => '<a href="#" class="lnk mono" data-so="' + esc(r.order_id) + '">' + esc(r.order_id) + '</a><div class="small muted">' + (r.order_date ? fmtDate(r.order_date) : '') + '</div>' }, { key: 'party_name', label: 'Customer / Party', html: (r) => esc(r.party_name) },
        { key: 'consignee_name', label: 'Delivery Party / Consignee', html: (r) => esc(r.consignee_name) }, { key: 'delivery_city', label: 'Delivery City', html: (r) => dspNone(r.delivery_city) },
        { key: 'ordered_pcs', label: 'Ordered Pieces', num: 1, html: (r) => pkInt(r.ordered_pcs) }, { key: 'dispatched_pcs', label: 'Dispatched Pieces', num: 1, html: (r) => pkInt(r.dispatched_pcs) }, { key: 'pending_pcs', label: 'Pending Pieces', num: 1, html: (r) => '<b>' + pkInt(r.pending_pcs) + '</b>' },
        { key: 'packing_status', label: 'Packing Status', cls: 'ctr', html: (r) => dspPill(r.packing_status) }, { key: 'stock_available_pcs', label: 'Unreserved Stock Covers', num: 1, html: (r) => (r.stock_available_pcs ? pkInt(r.stock_available_pcs) + ' pcs' : '<span class="muted">none</span>') },
        { key: 'dispatch_status', label: 'Dispatch Status', cls: 'ctr', html: (r) => dspPill(r.dispatch_status) },
        { key: 'act', label: 'View Orders', nosort: 1, cls: 'ctr', html: (r) => '<button class="btn sm" data-so="' + esc(r.order_id) + '">View</button>' + (can2 && r.dispatch_status !== 'Fully Dispatched' && r.stock_available_pcs ? ' <a class="btn sm" href="#dispatch/new/stock/' + esc(r.order_id) + '">Dispatch stock</a>' : '') }], d.parties, F.tq, drawParties, empty,
        { ordered_pcs: pkInt(ddSum(d.parties, 'ordered_pcs')), dispatched_pcs: pkInt(ddSum(d.parties, 'dispatched_pcs')), pending_pcs: pkInt(ddSum(d.parties, 'pending_pcs')), stock_available_pcs: '' });
    }
    dspBind(box, 'data-so', (id) => dspOrderView(id, load));
  }
  function drawStock() {
    const d = data; $$('#dd-tseg button', root).forEach((b) => { b.classList.toggle('on', b.dataset.t === F.tab); b.setAttribute('aria-selected', String(b.dataset.t === F.tab)); });
    $('#dd-fg', root).hidden = F.tab !== 'fg'; $('#dd-stock', root).hidden = F.tab !== 'stock';
    $('#dd-cc', root).textContent = F.tab === 'fg' ? d.fg.length + ' stock line' + (d.fg.length === 1 ? '' : 's') : d.stock.length + ' carton line' + (d.stock.length === 1 ? '' : 's');
    $('#dd-fgnote', root).textContent = F.tab === 'fg' ? 'Packed stock that belongs to a Sales Order is Allocated to that order and can only go out on its dispatch. Packed General Stock is Available. Unpacked stock still needs packing and can not be dispatched.' : 'Cartons Ready for Dispatch that belong to no Sales Order. Dispatching one needs a Sales Order that still needs the size.';
    ddTable($('#dd-fg', root), [
      { key: 'party_name', label: 'Party / Customer', html: (r) => esc(r.party_name) }, { key: 'model_name', label: 'Model', html: (r) => dspNone(r.model_name) }, { key: 'component', label: 'Pad Type', html: (r) => esc(r.component) },
      { key: 'length_mm', label: 'L × W × Thickness (mm)', sortVal: (r) => r.length_mm * 1e6 + r.width_mm * 1e3 + r.thickness_mm, html: (r) => pkQ(r.length_mm) + ' × ' + pkQ(r.width_mm) + ' × ' + pkQ(r.thickness_mm) },
      { key: 'state', label: 'Packed / Unpacked', cls: 'ctr', html: (r) => '<span title="' + (r.state === 'Unpacked' ? 'Cut pieces that still need packing' : 'Packed into outboxes') + '">' + dspPill(r.state) + '</span>' },
      { key: 'total_pcs', label: 'Total Stock', num: 1, html: (r) => pkInt(r.total_pcs) }, { key: 'allocated_pcs', label: 'Allocated Stock', num: 1, html: (r) => (r.allocated_pcs ? '<span title="' + esc('Reserved for ' + r.orders) + '">' + pkInt(r.allocated_pcs) + '</span>' : '0') },
      { key: 'available_pcs', label: 'Available Stock', num: 1, html: (r) => '<b>' + pkInt(r.available_pcs) + '</b>' }, { key: 'available_cbm', label: 'Available CBM', num: 1, html: (r) => dcN2(r.available_cbm) },
      { key: 'location_name', label: 'Stock Location', html: (r) => esc(r.location_name) }, { key: 'act', label: 'Stock Detail', nosort: 1, cls: 'ctr', html: () => (can('fg.register') ? '<a class="btn sm" href="#fg/register">Open</a>' : '') }],
      d.fg, F.tf, drawStock, F.q ? 'No finished goods match this search.' : 'No finished goods are in stock. Stock appears here once cutting or packing produces it.',
      { total_pcs: pkInt(ddSum(d.fg, 'total_pcs')), allocated_pcs: pkInt(ddSum(d.fg, 'allocated_pcs')), available_pcs: pkInt(ddSum(d.fg, 'available_pcs')), available_cbm: dcN2(ddSum(d.fg, 'available_cbm')) });
    ddTable($('#dd-stock', root), [
      { key: 'stock_id', label: 'Stock ID / Batch ID', html: (r) => '<span class="mono">' + esc(r.packing_entry_id) + '</span><div class="small muted mono">Batch ' + esc(r.batch_id) + '</div>' },
      { key: 'component', label: 'Pad Dimensions', html: (r) => dspSize(r) }, { key: 'flute', label: 'Flute', html: (r) => dspNone(r.flute) }, { key: 'resin', label: 'Resin', html: (r) => dspNone(r.resin) },
      { key: 'available_pcs', label: 'Available Unreserved Qty', num: 1, html: (r) => '<b>' + pkInt(r.available_pcs) + '</b><div class="small muted">' + r.remaining_boxes + ' carton' + (r.remaining_boxes === 1 ? '' : 's') + '</div>' },
      { key: 'remaining_cbm', label: 'Outbox CBM', num: 1, html: (r) => dcN2(r.remaining_cbm) }, { key: 'reserved_for', label: 'Associated Sales Order', nosort: 1, html: () => '<span class="muted">none (unreserved)</span>' },
      { key: 'act', label: 'Dispatch Action', nosort: 1, cls: 'ctr', html: (r) => (can2 ? '<a class="btn sm primary" href="#dispatch/new/stock//' + esc(r.packing_detail_id) + '">Dispatch</a>' : '') }], d.stock, F.ts, drawStock, F.q ? 'No finished goods match this search.' : 'No unreserved finished goods are Ready for Dispatch.');
  }
  $$('#dd-gseg button', root).forEach((b) => b.onclick = () => { F.grp = b.dataset.g; if (data) { drawParties(); } });
  $$('#dd-tseg button', root).forEach((b) => b.onclick = () => { F.tab = b.dataset.t; if (data) drawStock(); });
  $('#dd-ftog', root).onclick = () => { const b = $('#dd-fb', root), h = b.hidden = !b.hidden; $('#dd-ftog', root).textContent = h ? 'Show filters' : 'Hide filters'; $('#dd-ftog', root).setAttribute('aria-expanded', String(!h)); };
  if (window.innerWidth <= 700) { $('#dd-fb', root).hidden = true; $('#dd-ftog', root).textContent = 'Show filters'; $('#dd-ftog', root).setAttribute('aria-expanded', 'false'); }
  $('#dd-refresh', root).onclick = () => { load(); toast('Dashboard refreshed.'); };
  $('#dd-xlsx', root).onclick = () => { if (!data) return; ddExport(data, F); };
  drawFilters([]); load();
}
const uniqList = (a) => { const u = []; a.forEach((v) => { if (v && u.indexOf(v) < 0) u.push(v); }); return u.length ? esc(u.join(' / ')) : '<span class="muted">—</span>'; };

/* ====================================================== B. New Dispatch Entry ====================================================== */
const DSP_MODES = [['packed', 'Packed Orders', 'Packed Orders'], ['stock', 'Finished Goods Stock', 'Finished Goods Stock']];
/** pads -> the cartons that hold exactly that many pads. Cartons are real: whole full cartons, plus the one partly filled carton with its own piece count. */
function dspResolve(l, pads) {
  if (pads === '' || pads === null) return { full: 0, part: 0, ok: true };
  const n = Number(pads); if (!isFinite(n) || Math.floor(n) !== n || n < 0) return { full: 0, part: 0, ok: false, msg: 'Enter a whole number of pads.' };
  if (n === 0) return { full: 0, part: 0, ok: true };
  const ppb = l.pads_per_outbox, hasPart = l.remaining_partial > 0 && l.partial_pads > 0;
  if (n % ppb === 0 && n / ppb <= l.remaining_full) return { full: n / ppb, part: 0, ok: true };
  if (hasPart && n >= l.partial_pads && (n - l.partial_pads) % ppb === 0 && (n - l.partial_pads) / ppb <= l.remaining_full) return { full: (n - l.partial_pads) / ppb, part: 1, ok: true };
  return { full: 0, part: 0, ok: false, msg: 'Cartons cannot be split: use a multiple of ' + ppb + ' (up to ' + l.remaining_full * ppb + ')' + (hasPart ? ', or add the partial carton of ' + l.partial_pads : '') + '.' };
}
/** Draft of a dispatch entry, kept in this browser only (the Dispatch module has no server-side drafts). A draft never touches stock: stock moves only when Confirm Dispatch succeeds. */
const dspDraftKey = () => 'vgs.dispatch.draft.' + String((S.user && (S.user.email || S.user.name)) || 'user').toLowerCase();
const dspDraftGet = () => { try { const j = JSON.parse(localStorage.getItem(dspDraftKey()) || 'null'); return j && j.v === 1 ? j : null; } catch (e) { return null; } };
const dspDraftPut = (d) => { try { localStorage.setItem(dspDraftKey(), JSON.stringify(d)); return true; } catch (e) { return false; } };
const dspDraftDel = () => { try { localStorage.removeItem(dspDraftKey()); } catch (e) { /* none */ } };
async function pageDispEntry(root, mode0, order0, focus0) {
  const keep = DSP.keep || {}, explicit = !!(order0 || focus0 || mode0);
  const st = { type: mode0 === 'stock' ? 'Finished Goods Stock' : (!explicit && keep.type) || 'Packed Orders', order: order0 || (!explicit && keep.order) || '', focus: focus0, src: null, lines: [], rid: uid(), saving: false, ovD: false, ovP: false, dash: null, t: {}, date: '', base: '', done: false, touched: false };
  let today = '';
  const acts = '<a class="btn" id="de-back" href="#dispatch/dashboard">Back to Dashboard</a><button class="btn" type="button" data-act="draft" id="de-draft-h">Save Draft</button><button class="btn primary" type="button" data-act="confirm" id="de-save-h" disabled>Confirm Dispatch</button>';
  root.innerHTML = pageHead('New Dispatch Entry', 'Pick the source; the order, delivery details and cartons fill in automatically. Pads and cartons can never exceed what is packed and what the order still needs.', acts).replace('class="page-head"', 'class="page-head po-head"') +
    '<div id="de-sum" class="banner crit" hidden></div><div id="de-dr"></div>' +
    '<div class="de-ind" id="de-ind"></div>' +
    '<div class="de-r1"><div class="panel" id="de-s1"></div><div class="panel" id="de-s2"></div></div><div class="panel" id="de-s3"></div>' +
    '<div class="de-r3"><div class="panel" id="de-s4"></div><div class="panel" id="de-s5"></div></div><div class="panel" id="de-s6"></div>' +
    '<div class="de-foot" id="de-foot"><span class="de-fm small" id="de-fm"></span><span class="grow"></span><button class="btn" type="button" data-act="draft" id="de-draft">Save Draft</button><button class="btn primary" type="button" data-act="confirm" id="de-save" disabled>Confirm Dispatch</button></div>';
  const q = (s) => $(s, root);
  root.addEventListener('input', (e) => { const f = e.target.closest && e.target.closest('.f.bad'); if (f) { f.classList.remove('bad'); const m = $('.err', f); if (m) m.textContent = ''; } });   // a corrected field stops showing its old error
  try { st.dash = await api('disp.dash', { lite: 1 }); today = st.dash.today; st.date = today; } catch (e) { q('#de-s1').innerHTML = '<div class="pb"><div class="banner crit">' + esc(e.message) + '</div></div>'; return; }
  const orderChoices = () => (st.type === 'Packed Orders'
    ? uniqBy(st.dash.packed, (r) => r.order_id).map((r) => [r.order_id, r.order_id + ' · ' + r.party_name + (r.delivery_city ? ' · ' + r.delivery_city : '') + ' · ' + pkInt(r.available_pcs) + ' pads ready'])
    : st.dash.parties.filter((r) => r.dispatch_status !== 'Fully Dispatched' && r.stock_available_pcs).map((r) => [r.order_id, r.order_id + ' · ' + r.party_name + (r.delivery_city ? ' · ' + r.delivery_city : '') + ' · needs ' + pkInt(r.pending_pcs) + ', stock fits ' + pkInt(r.stock_available_pcs)]));

  /* ---------- unsaved-change protection and the local draft ---------- */
  const sig = () => JSON.stringify([st.type, st.order, st.date, st.t, st.deliv, st.ovD, st.ovP, st.preason || '', st.lines.map((l) => [l.packing_detail_id, l.pads, l.ol, l.ow, l.oh])]);
  const dirty = () => !st.done && !st.saving && st.base !== sig() && document.body.contains(root);
  const rebase = () => { st.base = sig(); };
  window.LEAVE_GUARD = { dirty, ask: () => confirmDialog('Leave without saving?', 'This dispatch entry has changes that are not confirmed or saved. Leaving now loses them. <b>Save Draft</b> keeps them on this device (no stock is touched).', 'Leave and discard', true) };
  if (window.__pkUnload) window.removeEventListener('beforeunload', window.__pkUnload);
  window.__pkUnload = (e) => { if (window.LEAVE_GUARD && window.LEAVE_GUARD.dirty()) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', window.__pkUnload);
  root.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href^="#"]'); if (a && dirty()) { e.preventDefault(); const h = a.getAttribute('href'); window.LEAVE_GUARD.ask().then((ok) => { if (ok) { st.done = true; location.hash = h; } }); } });
  function saveDraft() {
    if (!st.src) { toast('Pick a Sales Order first: there is nothing to save yet.', 'err'); return; }
    const pads = {}, dims = {}; st.lines.forEach((l) => { if (l.pads !== '') pads[l.packing_detail_id] = l.pads; if (st.ovP) dims[l.packing_detail_id] = [l.ol, l.ow, l.oh]; });
    const ok = dspDraftPut({ v: 1, saved: new Date().toISOString(), type: st.type, order: st.order, focus: st.focus, date: st.date, t: st.t, deliv: st.deliv, ovD: st.ovD, ovP: st.ovP, preason: st.preason || '', pads, dims });
    if (!ok) { toast('This browser would not keep the draft (storage is blocked).', 'err'); return; }
    rebase(); drawDraftBar(); toast('Draft saved on this device. No stock was deducted.');
  }
  function drawDraftBar() {
    const d = dspDraftGet(), box = q('#de-dr'); if (!d || st.resumed === false) { box.innerHTML = ''; return; }
    const cur = st.src && d.order === st.order && d.type === st.type;
    box.innerHTML = '<div class="banner de-draft"><span><b>Draft on this device:</b> ' + esc(d.order) + ' (' + esc(d.type) + '), saved ' + esc(new Date(d.saved).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })) + '. Drafts never deduct stock and are kept only in this browser.</span><span class="grow"></span>' +
      (cur ? '' : '<button class="btn sm" type="button" id="de-dres">Resume draft</button>') + '<button class="btn sm" type="button" id="de-ddel">Discard draft</button></div>';
    if (!cur) q('#de-dres').onclick = async () => { if (dirty() && !(await confirmDialog('Replace what is on screen?', 'Resuming the draft replaces the current, unsaved entry.', 'Resume draft', true))) return; await resume(d); };
    q('#de-ddel').onclick = () => { dspDraftDel(); drawDraftBar(); toast('Draft discarded.'); };
  }
  async function resume(d) {
    st.type = d.type; st.order = d.order; st.focus = ''; await load(true);
    if (!st.src) { toast('The draft\'s Sales Order is no longer available for dispatch.', 'err'); return; }
    st.date = d.date && d.date <= today ? d.date : today; st.t = d.t || {}; if (d.deliv) { st.deliv = Object.assign(st.deliv, d.deliv); st.ovD = !!d.ovD; } st.ovP = !!d.ovP; st.preason = d.preason || '';
    st.lines.forEach((l) => { l.pads = d.pads && d.pads[l.packing_detail_id] !== undefined ? d.pads[l.packing_detail_id] : ''; const m = d.dims && d.dims[l.packing_detail_id]; if (m && st.ovP) { l.ol = m[0]; l.ow = m[1]; l.oh = m[2]; } });
    drawAll(); rebase(); drawDraftBar(); toast('Draft resumed. Quantities are re-checked against today\'s stock when you confirm.');
  }

  function drawS1() {
    const s = st.src, ids = s ? uniqBy(st.lines, (l) => l.packing_entry_id).map((l) => l.packing_entry_id) : [], avail = st.lines.reduce((a, l) => a + l.remaining_pcs, 0), boxes = st.lines.reduce((a, l) => a + l.remaining_boxes, 0);
    const msg = !orderChoices().length ? (st.type === 'Packed Orders' ? 'No packing is Ready for Dispatch. Mark packing entries Ready in Dispatch Readiness first.' : 'No unreserved finished goods match an open Sales Order.')
      : s ? (st.lines.length ? pkInt(avail) + ' eligible pads in ' + pkInt(boxes) + ' outbox' + (boxes === 1 ? '' : 'es') + ' across ' + ids.length + ' packing entr' + (ids.length === 1 ? 'y' : 'ies') + '.' : 'No cartons are available for this order from this source.')
      : (orderChoices().length + (st.type === 'Packed Orders' ? ' order' : ' order') + (orderChoices().length === 1 ? ' has' : 's have') + ' eligible ' + (st.type === 'Packed Orders' ? 'packed cartons.' : 'unreserved stock.'));
    q('#de-s1').innerHTML = '<div class="ph"><h3>Dispatch Source</h3></div><div class="pb"><div class="seg pk-seg" id="de-tabs" role="tablist">' + DSP_MODES.map((m) => '<button role="tab" data-t="' + m[1] + '" class="' + (st.type === m[1] ? 'on' : '') + '">' + m[1] + '</button>').join('') + '</div>' +
      '<div class="grid de-g2"><div class="f span2" data-field="order_id"><label for="de-o">Sales Order <span class="req">*</span></label>' + rmSel('id="de-o"', orderChoices(), st.order, st.type === 'Packed Orders' ? 'Select a packed order…' : 'Select the Sales Order this stock is for…') + '<div class="err"></div></div>' +
      '<div class="f span2"><label>' + (st.type === 'Packed Orders' ? 'Packing ID' : 'Finished Goods Stock ID') + ' <span class="small muted">(automatic)</span></label><div class="prr-auto">' + (ids.length ? esc(ids.join(', ')) : '—') + '</div></div></div>' +
      '<div class="de-av' + (!orderChoices().length || (s && !st.lines.length) ? ' warn' : '') + ' small" id="de-av">' + esc(msg) + (st.type === 'Finished Goods Stock' && !s ? ' It must go against an open Sales Order that still needs the same pad size.' : '') + '</div></div>';
    $$('#de-tabs button', root).forEach((b) => b.onclick = () => { if (b.dataset.t === st.type) return; st.type = b.dataset.t; st.order = ''; st.focus = ''; st.src = null; st.lines = []; resetOverrides(); DSP.keep = { type: st.type, order: '' }; drawAll(); rebase(); });
    q('#de-o').onchange = (e) => { st.order = e.target.value; if (st.type === 'Packed Orders') st.focus = ''; DSP.keep = { type: st.type, order: st.order }; load(); };
  }
  const resetOverrides = () => { st.ovD = false; st.ovP = false; st.deliv = null; st.preason = ''; $('#de-sum', root).hidden = true; };
  async function load(noPrefill) {
    if (!st.order) { st.src = null; st.lines = []; resetOverrides(); drawAll(); rebase(); return; }
    q('#de-s3').innerHTML = '<div class="pb loading">Loading…</div>';
    let r; try { r = await api('disp.source', { source_type: st.type, order_id: st.order, focus: st.focus }); } catch (e) { q('#de-s3').innerHTML = '<div class="pb"><div class="banner crit">' + esc(e.message) + '</div></div>'; return; }
    st.src = r; resetOverrides(); const o = r.order; st.deliv = { consignee_name: o.consignee_name, delivery_address: o.delivery_address, delivery_city: o.delivery_city, contact_person: o.contact_person, contact_phone: o.contact_phone, reason: '' };
    const left = {}; r.lines.forEach((l) => { left[l.order_pending_pcs === undefined ? '' : dspKey(l)] = l.order_pending_pcs; });
    st.lines = r.lines.map((l) => Object.assign({}, l, { pads: '', ol: l.outbox_length_mm, ow: l.outbox_width_mm, oh: l.outbox_height_mm }));
    const want = (l) => (st.type === 'Packed Orders' ? (st.focus ? l.packing_entry_id === st.focus : true) : l.packing_detail_id === st.focus);   // clicking Dispatch on a row pre-fills that row's cartons
    if (!noPrefill) { if (st.focus) st.lines.forEach((l) => { if (want(l)) { l.pads = dspMax(l, left); } });
      else if (st.type === 'Packed Orders' && st.lines.length && st.lines.length <= 12) st.lines.forEach((l) => { l.pads = dspMax(l, left); }); }
    drawAll(); rebase();
  }
  const dspKey = (l) => [l.component, l.length_mm, l.width_mm, l.thickness_mm].join('|');
  function dspMax(l, left) {   // the most this line can send: its own cartons, limited by what the order still needs (shared by lines of one size)
    const k = dspKey(l), need = left[k] === undefined ? Infinity : left[k], ppb = l.pads_per_outbox; let full = Math.min(l.remaining_full, Math.floor(need / ppb)), pads = full * ppb;
    if (l.remaining_partial > 0 && l.partial_pads > 0 && pads + l.partial_pads <= need) pads += l.partial_pads;
    left[k] = need - pads; return pads || '';
  }
  const view = () => st.lines.map((l) => { const rs = dspResolve(l, l.pads), n = rs.ok ? rs.full + rs.part : 0, pads = rs.ok && l.pads !== '' ? Number(l.pads) : 0;
    return { l, rs, pads, boxes: n, padCbm: dspCbm(l.length_mm, l.width_mm, l.thickness_mm, pads), boxCbm: dspCbm(st.ovP ? l.ol : l.outbox_length_mm, st.ovP ? l.ow : l.outbox_width_mm, st.ovP ? l.oh : l.outbox_height_mm, n) }; });

  function drawS2() {
    const s = st.src; if (!s) { q('#de-s2').innerHTML = '<div class="ph"><h3>Sales Order &amp; Customer Details</h3></div><div class="pb"><div class="muted small">Select a Sales Order to load the customer, the delivery party and the order quantities.</div></div>'; return; }
    const o = s.order, dv = st.deliv, ro = !st.ovD, editBox = (label, name, extra) => fld(label, 'delivery.' + name, dv[name], Object.assign({ ro, max: 400 }, extra || {})), models = uniqList(s.lines.map((l) => l.model_name)).replace(/<[^>]+>/g, '');
    q('#de-s2').innerHTML = '<div class="ph"><h3>Sales Order &amp; Customer Details</h3></div><div class="pb"><div class="kv dr-kv wide3 de-kv">' + [rmKv('Sales Order ID', '<span class="mono">' + esc(o.order_id) + '</span>'), rmKv('Customer / Party (Ordered By)', esc(o.party_name)), rmKv('Brand Name', esc(o.brand_name)),
      rmKv('Sales Order Date', o.order_date ? esc(fmtDate(o.order_date)) : ''), rmKv('Model(s)', esc(models === '—' ? '' : models)), rmKv('Order Quantity', pkInt(o.ordered_pcs) + ' pcs · pending ' + pkInt(o.pending_pcs)),
      rmKv('Customer PO Number', esc(o.customer_po)), rmKv('Expected Dispatch Date', o.expected_date ? esc(fmtDate(o.expected_date)) : ''), rmKv('Order Dispatch Status', dspPill(o.status))].join('') + '</div>' +
      '<label class="de-ov"><input type="checkbox" id="de-ovd"' + (st.ovD ? ' checked' : '') + '> Override Delivery Details <span class="small muted">this dispatch only; the order and Customer Master are unchanged</span></label>' +
      '<div class="grid de-g3">' + editBox('Delivery Party / Consignee', 'consignee_name', { req: 1 }) + editBox('Destination City', 'delivery_city', { req: 1 }) + editBox('Receiving Contact Person', 'contact_person') + editBox('Complete Delivery Address', 'delivery_address', { cls: 'span2' }) + editBox('Receiving Contact Number', 'contact_phone') +
      (st.ovD ? fld('Reason for override', 'delivery.reason', dv.reason, { req: 1, max: 300, cls: 'span3', hint: 'Recorded in the dispatch history.' }) : '') + '</div></div>';
    $('#de-ovd', root).onchange = (e) => { st.ovD = e.target.checked; if (!st.ovD) { const o2 = st.src.order; Object.assign(st.deliv, { consignee_name: o2.consignee_name, delivery_address: o2.delivery_address, delivery_city: o2.delivery_city, contact_person: o2.contact_person, contact_phone: o2.contact_phone, reason: '' }); } drawS2(); check(); };
    $$('[data-f^="delivery."]', root).forEach((i) => i.addEventListener('input', () => { st.deliv[i.dataset.f.slice(9)] = i.value; check(); }));
  }
  function drawS3() {
    const head = '<thead><tr><th>Model</th><th>Pad Type</th><th>Pad Dimensions (mm)</th><th>Resin</th><th>Flute</th><th>Packing ID</th><th class="num">Ordered</th><th class="num">Order Still Needs</th><th class="num">Eligible Packed Qty</th><th class="num">Dispatch Qty (pads)</th><th class="num">Pads / Outbox</th><th class="num">Available Outboxes</th><th class="num">Outbox Qty</th><th>Outbox Dimensions (mm)</th><th class="num">Pad CBM</th><th class="num">Outbox CBM</th><th class="ctr">Actions</th></tr></thead>';
    const s = st.src, hd = '<div class="ph"><h3>Product &amp; Packing Details</h3><span class="muted small">' + (s ? st.lines.length + ' line' + (st.lines.length === 1 ? '' : 's') : '') + '</span></div>';
    if (!s || !st.lines.length) { q('#de-s3').innerHTML = hd + '<div class="pb"><div class="tbl-wrap"><table class="t pk-lines pk-t de-t">' + head + '<tbody><tr><td colspan="17" class="de-empty">' + (!s ? 'Select a Sales Order above: its eligible pad sizes and cartons appear here.' : 'No cartons are available for this order from this source.') + '</td></tr></tbody></table></div></div>'; return; }
    q('#de-s3').innerHTML = hd + '<div class="pb"><label class="de-ov"><input type="checkbox" id="de-ovp"' + (st.ovP ? ' checked' : '') + '> Override Carton Details <span class="small muted">changes the carton size used for this dispatch\'s CBM only; the pads and cartons that were packed stay as recorded</span></label>' +
      (st.ovP ? '<div class="grid prr-grid">' + fld('Reason for carton override', 'packing_override.reason', st.preason || '', { req: 1, max: 300, cls: 'span2', hint: 'Recorded in the dispatch history.' }) + '</div>' : '') +
      '<div class="tbl-wrap"><table class="t pk-lines pk-t de-t">' + head + '<tbody>' +
      st.lines.map((l, i) => '<tr data-i="' + i + '"><td>' + dspNone(l.model_name) + '</td><td>' + esc(l.component) + '</td><td class="nowrap">' + pkQ(l.length_mm) + ' × ' + pkQ(l.width_mm) + ' × ' + pkQ(l.thickness_mm) + '</td><td>' + dspNone(l.resin) + '</td><td>' + dspNone(l.flute) + '</td><td class="mono small">' + esc(l.packing_entry_id) + '</td><td class="num">' + pkInt(l.order_ordered_pcs) + '</td><td class="num">' + pkInt(l.order_pending_pcs) + '</td><td class="num"><b>' + pkInt(l.remaining_pcs) + '</b></td>' +
        '<td class="num"><div class="de-qty"><input class="num" data-p="1" inputmode="numeric" value="' + esc(l.pads) + '" aria-label="Pads to dispatch"></div><div class="small pk-over" data-msg></div></td><td class="num">' + l.pads_per_outbox + '</td><td class="num">' + l.remaining_boxes + '<div class="small muted">' + l.remaining_full + ' full' + (l.remaining_partial ? ' + 1 of ' + l.partial_pads : '') + '</div></td><td class="num" data-bx>0</td>' +
        '<td class="nowrap">' + (st.ovP ? '<div class="de-dims"><input class="num" data-d="ol" value="' + esc(l.ol) + '" aria-label="Outbox length"><input class="num" data-d="ow" value="' + esc(l.ow) + '" aria-label="Outbox width"><input class="num" data-d="oh" value="' + esc(l.oh) + '" aria-label="Outbox height"></div>' : dspBox(l)) + '</td>' +
        '<td class="num" data-pc>0.00</td><td class="num" data-oc>0.00</td><td class="ctr nowrap"><button class="btn sm" type="button" data-max="1">Max</button> <button class="btn sm" type="button" data-clr="1">Clear</button></td></tr>').join('') +
      '</tbody><tfoot><tr class="dd-tf"><td colspan="9">Total</td><td class="num" id="de-tp">0</td><td></td><td></td><td class="num" id="de-tb">0</td><td></td><td class="num" id="de-tpc">0.00</td><td class="num" id="de-toc">0.00</td><td></td></tr></tfoot></table></div></div>';
    $('#de-ovp', root).onchange = (e) => { st.ovP = e.target.checked; if (!st.ovP) st.lines.forEach((l) => { l.ol = l.outbox_length_mm; l.ow = l.outbox_width_mm; l.oh = l.outbox_height_mm; }); drawS3(); calc(); };
    const pr = $('[data-f="packing_override.reason"]', root); if (pr) pr.addEventListener('input', (e) => { st.preason = e.target.value; check(); });
    $$('tr[data-i]', root).forEach((tr) => { const l = st.lines[+tr.dataset.i];
      $('[data-p]', tr).addEventListener('input', (e) => { l.pads = e.target.value.trim(); calc(); });
      $('[data-max]', tr).onclick = () => { const left = {}; st.lines.forEach((x, j) => { if (j !== +tr.dataset.i && x.pads !== '' && dspResolve(x, x.pads).ok) { const k = dspKey(x); left[k] = (left[k] === undefined ? x.order_pending_pcs : left[k]) - Number(x.pads); } }); l.pads = dspMax(l, left); $('[data-p]', tr).value = l.pads; calc(); };
      $('[data-clr]', tr).onclick = () => { l.pads = ''; $('[data-p]', tr).value = ''; calc(); };
      $$('[data-d]', tr).forEach((i) => i.addEventListener('input', (e) => { l[i.dataset.d] = e.target.value.trim(); calc(); })); });
  }
  const tot = () => { const v = view(); return { v, pads: v.reduce((a, x) => a + x.pads, 0), boxes: v.reduce((a, x) => a + x.boxes, 0), pc: v.reduce((a, x) => a + x.padCbm, 0), oc: v.reduce((a, x) => a + x.boxCbm, 0) }; };
  function calc() {
    const T = tot(); T.v.forEach((x, i) => { const tr = $('tr[data-i="' + i + '"]', root); if (tr) { $('[data-bx]', tr).textContent = x.boxes; $('[data-pc]', tr).textContent = dcN2(x.padCbm); $('[data-oc]', tr).textContent = dcN2(x.boxCbm); $('[data-msg]', tr).textContent = x.rs.ok ? (dspOver(x) || '') : x.rs.msg; $('[data-p]', tr).classList.toggle('bad', !x.rs.ok || !!dspOver(x)); } });
    const set = (id, v) => { const el = q(id); if (el) el.textContent = v; }; set('#de-tp', pkInt(T.pads)); set('#de-tb', pkInt(T.boxes)); set('#de-tpc', dcN2(T.pc)); set('#de-toc', dcN2(T.oc));
    q('#de-ind').innerHTML = [['Total Dispatch Pads', pkInt(T.pads), 'pcs'], ['Total Outboxes', pkInt(T.boxes), 'cartons'], ['Total Pad CBM', dcN2(T.pc), 'CBM'], ['Total Outbox CBM', dcN2(T.oc), 'CBM']].map((a) => '<div class="de-i"><span>' + a[0] + '</span><b>' + a[1] + '</b><small>' + a[2] + '</small></div>').join('');
    const s = st.src, need = s ? s.order.pending_pcs : 0;
    q('#de-s4').innerHTML = '<div class="ph"><h3>Quantity &amp; CBM Summary</h3><span class="muted small">Pad volume and outbox volume are separate</span></div><div class="pb"><table class="t de-qs"><tbody>' +
      '<tr><th>Pads to dispatch</th><td class="num">' + pkInt(T.pads) + ' pcs</td></tr><tr><th>Outboxes (cartons)</th><td class="num">' + pkInt(T.boxes) + '</td></tr><tr><th>Pad volume <span class="small muted">L × W × T × pads</span></th><td class="num">' + dcN2(T.pc) + ' CBM</td></tr>' +
      '<tr><th>Outbox volume <span class="small muted">carton size × cartons</span></th><td class="num">' + dcN2(T.oc) + ' CBM</td></tr>' + (s ? '<tr><th>Order still needs after this dispatch</th><td class="num">' + pkInt(Math.max(0, need - T.pads)) + ' pcs</td></tr>' : '') + '</tbody></table></div>';
    check();
  }
  function dspOver(x) {   // pads that would exceed what the order still needs (all lines of the same size together)
    const k = dspKey(x.l); let sum = 0; view().forEach((y) => { if (dspKey(y.l) === k) sum += y.pads; });
    return sum > x.l.order_pending_pcs ? 'The order needs only ' + x.l.order_pending_pcs + ' more of this size.' : '';
  }
  function drawS5() {
    const t = st.t;
    q('#de-s5').innerHTML = '<div class="ph"><h3>Vehicle &amp; Transport Details</h3></div><div class="pb"><div class="grid de-g3">' + fld('Dispatch Date', 'dispatch_date', st.date, { type: 'date', req: 1, attrs: 'max="' + today + '"' }) + fld('Vehicle Number', 'transport.vehicle_no', t.vehicle_no || '', { req: 1, max: 20, ph: 'e.g. HR55AB1234' }) +
      fld('Transporter Name', 'transport.transporter', t.transporter || '', { max: 120 }) + fld('Driver Name', 'transport.driver_name', t.driver_name || '', { max: 120 }) + fld('Driver Mobile Number', 'transport.driver_mobile', t.driver_mobile || '', { max: 20, inputmode: 'tel' }) +
      fld('LR / GR Number', 'transport.lr_gr_no', t.lr_gr_no || '', { max: 60 }) + '</div></div>';
    q('#de-s6').innerHTML = '<div class="ph"><h3>Reference &amp; Documents</h3></div><div class="pb"><div class="grid de-g4">' + fld('Invoice Number', 'transport.invoice_no', t.invoice_no || '', { max: 60 }) + fld('Delivery Challan Number', 'transport.challan_no', t.challan_no || '', { max: 60 }) +
      fld('Transport Mode', 'transport.transport_mode', t.transport_mode || 'Road', { type: 'select', options: ['Road', 'Rail', 'Air', 'Sea', 'Courier', 'Customer pickup'], blank: false }) + fld('Dispatch Remarks', 'transport.remarks', t.remarks || '', { type: 'textarea', max: 500, rows: 1 }) + '</div></div>';
    $('[data-f="dispatch_date"]', root).addEventListener('change', (e) => { st.date = e.target.value; check(); });
    $$('[data-f^="transport."]', root).forEach((i) => { i.addEventListener('input', () => { st.t[i.dataset.f.slice(10)] = i.value; check(); }); i.addEventListener('change', () => { st.t[i.dataset.f.slice(10)] = i.value; check(); }); });
  }
  /** What still blocks Confirm Dispatch: the same checks the server makes on required fields, so the button only enables when they pass. The server still re-checks everything. */
  function problems() {
    const out = [], T = tot();
    if (!st.src) return ['pick a Sales Order'];
    if (!st.lines.length) return ['no eligible cartons for this order'];
    if (T.v.some((x) => x.l.pads !== '' && !x.rs.ok)) out.push('fix the carton quantities'); else if (T.v.some((x) => dspOver(x))) out.push('a quantity exceeds what the order needs'); if (!T.v.some((x) => x.pads > 0)) out.push('enter pads to dispatch');
    if (!st.date) out.push('dispatch date'); else if (st.date > today) out.push('dispatch date cannot be in the future');
    if (!String(st.t.vehicle_no || '').trim()) out.push('vehicle number');
    if (!String(st.deliv.consignee_name || '').trim()) out.push('delivery party'); if (!String(st.deliv.delivery_city || '').trim()) out.push('destination city');
    if (st.ovD && !String(st.deliv.reason || '').trim()) out.push('reason for the delivery override'); if (st.ovP && !String(st.preason || '').trim()) out.push('reason for the carton override');
    return out;
  }
  function check() {
    const p = problems(), ok = !p.length && !st.saving;
    ['#de-save', '#de-save-h'].forEach((id) => { const b = q(id); if (b) b.disabled = !ok; });
    const fm = q('#de-fm'); if (fm) { fm.textContent = ok ? 'Ready: confirming deducts the cartons once and updates the order, dashboard, register and reports.' : 'To confirm: ' + p.join(', ') + '.'; fm.classList.toggle('ok', ok); }
  }
  function showErr(err) {
    const s = $('#de-sum', root);
    if (err.code === 'VALIDATION') { const loose = rmShowErrors(root, '#de-sum', err.details, 'Please fix'); (err.details || []).forEach((d) => { const m = /^lines\[(\d+)\]/.exec(d.path); if (m && st.payloadIdx) { const tr = $('tr[data-i="' + st.payloadIdx[+m[1]] + '"]', root); if (tr) $('[data-p]', tr).classList.add('bad'); } }); if (loose.length) s.hidden = false; }
    else { s.hidden = false; s.innerHTML = esc(err.message || 'Could not save.') + (err.code === 'CONFLICT' ? ' <b>Reload this page to see the latest cartons.</b>' : ''); }
    s.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  async function save() {
    if (st.saving || !st.src) return; const v = view(), bad = v.filter((x) => x.l.pads !== '' && !x.rs.ok)[0], use = v.filter((x) => x.pads > 0);
    if (bad) { showErr({ code: 'VALIDATION', details: [{ path: 'lines', message: bad.rs.msg }] }); return; }
    if (!use.length) { showErr({ code: 'VALIDATION', details: [{ path: 'lines', message: 'Enter the pads to dispatch for at least one pad size.' }] }); return; }
    st.payloadIdx = use.map((x) => st.lines.indexOf(x.l)); st.saving = true; check(); ['#de-save', '#de-save-h'].forEach((id) => { const b = q(id); if (b) b.textContent = 'Confirming…'; });
    const lines = use.map((x) => { const o = { packing_detail_id: x.l.packing_detail_id, full_cartons: x.rs.full, partial_cartons: x.rs.part };
      if (st.ovP && (String(x.l.ol) !== String(x.l.outbox_length_mm) || String(x.l.ow) !== String(x.l.outbox_width_mm) || String(x.l.oh) !== String(x.l.outbox_height_mm))) { o.outbox_length_mm = x.l.ol; o.outbox_width_mm = x.l.ow; o.outbox_height_mm = x.l.oh; } return o; });
    const t = {}; Object.keys(st.t).forEach((k) => { t[k] = st.t[k]; });
    const payload = { request_id: st.rid, source_type: st.type, order_id: st.order, dispatch_date: st.date, transport: t, delivery: Object.assign({ override: st.ovD }, st.deliv), packing_override: { enabled: st.ovP, reason: st.preason || '' }, lines };
    try {
      const r = await api('disp.confirm', payload); DSP.open = r.dispatch_id; st.done = true; DSP.keep = null; const dd = dspDraftGet(); if (dd && dd.order === st.order) dspDraftDel();
      toast('Dispatch ' + r.dispatch_id + ' confirmed · ' + pkInt(r.total_pads) + ' pads · ' + r.total_outboxes + ' outbox' + (r.total_outboxes === 1 ? '' : 'es') + ' · ' + dcN2(r.total_pad_cbm) + ' pad CBM · ' + dcN2(r.total_outbox_cbm) + ' outbox CBM');
      location.hash = '#dispatch/register';
    } catch (err) { st.saving = false; ['#de-save', '#de-save-h'].forEach((id) => { const b = q(id); if (b) b.textContent = 'Confirm Dispatch'; }); check(); showErr(err); }
  }
  $$('[data-act="draft"]', root).forEach((b) => b.onclick = saveDraft); $$('[data-act="confirm"]', root).forEach((b) => b.onclick = save);
  function drawAll() { drawS1(); drawS2(); drawS3(); drawS5(); calc(); }
  drawAll(); rebase(); drawDraftBar(); if (st.order) await load();
}
function uniqBy(list, f) { const seen = {}, out = []; list.forEach((x) => { const k = f(x); if (!seen[k]) { seen[k] = 1; out.push(x); } }); return out; }

/* ====================================================== C. Order-Wise Dispatch Status ====================================================== */
async function pageDispOrders(root) {
  const F = DSP.ord; Object.assign(F, { all: F.all || false }); let seq = 0, data = null;
  root.innerHTML = pageHead('Order-Wise Dispatch Status', 'Track dispatch progress of every Sales Order, including packed, dispatched and pending quantities.',
    '<button class="btn" id="do-xlsx" type="button">' + icon('save') + 'Export Excel</button><button class="btn" id="do-refresh" type="button">↻ Refresh</button>').replace('class="page-head"', 'class="page-head dd-head"') +
    '<div id="do-kpis" class="loading">Loading…</div>' +
    '<div class="panel"><div class="pb"><div class="toolbar cn-filters do-frow" id="do-f"></div></div></div>' +
    '<div class="dd-two" id="do-an"></div>' +
    '<div class="panel dd-pp"><div class="ph"><h3>Sales Order Dispatch Details</h3><span class="muted small" id="do-count"></span></div><div class="pb" id="do-reg"></div></div>';
  $('#do-f', root).innerHTML = '<div class="f"><label for="of-o">Sales Order ID</label><input id="of-o" type="search" value="' + esc(F.q_order) + '" autocomplete="off"></div><div class="f"><label for="of-p">Customer / Party</label><input id="of-p" type="search" value="' + esc(F.q_party) + '" autocomplete="off"></div>' +
    '<div class="f"><label for="of-l">Consignee / City</label><input id="of-l" type="search" value="' + esc(F.q_place) + '" autocomplete="off"></div><div class="f"><label for="of-s">Dispatch Status</label>' + rmSel('id="of-s"', ['Pending Dispatch', 'Partially Dispatched', 'Fully Dispatched'].map((x) => [x, x]), F.status, 'All statuses') + '</div>' +
    '<div class="f"><label for="of-a">Order date from</label><input id="of-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="of-b">Order date to</label><input id="of-b" type="date" value="' + esc(F.end) + '"></div>' +
    '<div class="f po-fb"><label>&nbsp;</label><span><button class="btn" id="of-clear" type="button">Clear Filters</button><button class="btn primary" id="of-apply" type="button">Apply Filters</button></span></div><div class="small pk-over cn-note" id="of-err"></div>';
  const filtered = () => !!(F.q_order || F.q_party || F.q_place || F.status || F.start || F.end);
  async function load() {
    const mine = ++seq; if (dspDateErr(F, $('#of-err', root))) return; let d;
    try { d = await api('disp.orders', { q_order: F.q_order, q_party: F.q_party, q_place: F.q_place, status: F.status, start: F.start, end: F.end }); } catch (e) { if (mine === seq && root.isConnected) { $('#do-kpis', root).className = ''; $('#do-kpis', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; } return; }
    if (mine !== seq || !root.isConnected) return; data = d; draw(d);
  }
  function draw(d) {
    const k = d.kpi, rows = d.rows;
    $('#do-kpis', root).className = ''; $('#do-kpis', root).innerHTML = '<div class="kgrid cut-kpis">' + pkoCard('Sales Orders', pkInt(k.orders), 'orders', 'Active; cancelled orders left out') + pkoCard('Pending Dispatch', pkInt(k.pending), 'orders', 'Nothing dispatched yet') + pkoCard('Partially Dispatched', pkInt(k.partial), 'orders', 'Balance still outstanding') + pkoCard('Fully Dispatched', pkInt(k.full), 'orders', 'Every pad size complete') + '</div>';
    $('#do-count', root).textContent = rows.length + ' order' + (rows.length === 1 ? '' : 's');
    const total = k.pending + k.partial + k.full, pc = (n) => (total ? (n * 100 / total).toFixed(2) : '0.00'), flow = { pending: k.pending, partial: k.partial, full: k.full };
    const open = rows.filter((r) => r.status !== 'Fully Dispatched').sort((a, b) => b.pending_pcs - a.pending_pcs || (a.order_id < b.order_id ? -1 : 1)), show = F.all ? open : open.slice(0, 8);
    $('#do-an', root).innerHTML = '<div class="panel dd-p"><div class="ph"><h3>Dispatch Status Overview</h3><span class="small muted">' + total + ' Sales Order' + (total === 1 ? '' : 's') + ' (all statuses)</span></div><div class="pb dc-st">' + ddDonut(flow, total) +
      '<ul class="dc-leg">' + DD_FLOW.map((x) => '<li><i class="dc-sw ' + x[2] + '"></i><span>' + x[1] + '</span><b>' + pkInt(flow[x[0]]) + '</b><small>(' + pc(flow[x[0]]) + '%)</small></li>').join('') + '</ul></div></div>' +
      '<div class="panel dd-p"><div class="ph"><h3>Dispatch Progress by Order</h3><span class="small muted">' + (open.length ? (F.all ? 'All ' : 'Top ') + show.length + ' of ' + open.length + ' open orders, most pending first' : '') + '</span></div><div class="pb">' +
      (show.length ? '<ul class="do-prog" id="do-prog">' + show.map((r) => '<li><a href="#" class="lnk mono" data-so="' + esc(r.order_id) + '">' + esc(r.order_id) + '</a>' + pkoBar(r.completion) + '<small class="muted">' + pkInt(r.dispatched_pcs) + ' dispatched · <b>' + pkInt(r.pending_pcs) + '</b> remaining</small></li>').join('') + '</ul>'
        + (open.length > 8 ? '<button class="btn sm" id="do-all" type="button">' + (F.all ? 'Show fewer' : 'View All (' + open.length + ')') + '</button>' : '')
        : rmNone(rows.length ? 'Every order in view is fully dispatched.' : 'No Sales Order to show.')) + '</div></div>';
    const al = $('#do-all', root); if (al) al.onclick = () => { F.all = !F.all; draw(d); };
    const sum = (key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0), o = sum('ordered_pcs'), dp = sum('dispatched_pcs');
    ddTable($('#do-reg', root), [
      { key: 'order_id', label: 'Sales Order ID', html: (r) => '<a href="#" class="lnk mono" data-so="' + esc(r.order_id) + '">' + esc(r.order_id) + '</a>' }, { key: 'party_name', label: 'Ordered By / Party', html: (r) => esc(r.party_name) },
      { key: 'consignee_name', label: 'Deliver To / Consignee', html: (r) => esc(r.consignee_name) }, { key: 'delivery_city', label: 'Delivery City', html: (r) => dspNone(r.delivery_city) },
      { key: 'ordered_pcs', label: 'Ordered Qty', num: 1, html: (r) => pkInt(r.ordered_pcs) }, { key: 'packed_pcs', label: 'Packed Qty', num: 1, html: (r) => pkInt(r.packed_pcs) }, { key: 'dispatched_pcs', label: 'Dispatched Qty', num: 1, html: (r) => pkInt(r.dispatched_pcs) },
      { key: 'pending_pcs', label: 'Balance Pending', num: 1, html: (r) => '<b>' + pkInt(r.pending_pcs) + '</b>' }, { key: 'completion', label: 'Dispatch Completion %', html: (r) => pkoBar(r.completion) }, { key: 'status', label: 'Current Status', cls: 'ctr', html: (r) => dspPill(r.status) },
      { key: 'act', label: 'Action', nosort: 1, html: (r) => '<button class="btn sm" data-so="' + esc(r.order_id) + '">View Details</button>' }], rows, F.tbl, () => draw(d),
      filtered() ? 'No order matches these filters.' : 'There are no Sales Orders yet.',
      { ordered_pcs: pkInt(o), packed_pcs: pkInt(sum('packed_pcs')), dispatched_pcs: pkInt(dp), pending_pcs: pkInt(sum('pending_pcs')), completion: o ? dcN2(Math.min(100, dp * 100 / o)) + '% overall' : '' });
    dspBind(root, 'data-so', (id) => dspOrderView(id, load));
  }
  function xlsx() {
    if (!data) return; const d = data, H = fgsH, N = (v) => ({ v, s: 3 }), P = (v) => ({ v, s: 5 }), B = fgsB, rows = d.rows, k = d.kpi;
    const filt = [F.q_order && 'Order: ' + F.q_order, F.q_party && 'Party: ' + F.q_party, F.q_place && 'Consignee/City: ' + F.q_place, F.status && 'Status: ' + F.status, F.start && 'From: ' + F.start, F.end && 'To: ' + F.end].filter(Boolean);
    const S = (key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0), o = S('ordered_pcs'), dp = S('dispatched_pcs');
    const sum = [[B('ORDER-WISE DISPATCH STATUS')], ['Export date', poStamp()], ['Filters', filt.length ? filt.join('; ') : 'None'], ['Note', 'KPI counts ignore the status filter; the Orders and Size-wise sheets contain the filtered orders.'], [''], H(['Measure', 'Value']),
      ['Sales Orders', N(k.orders)], ['Pending Dispatch', N(k.pending)], ['Partially Dispatched', N(k.partial)], ['Fully Dispatched', N(k.full)], ['Orders in this export', N(rows.length)], ['Ordered (pcs)', N(o)], ['Dispatched (pcs)', N(dp)], ['Pending (pcs)', N(S('pending_pcs'))], ['Overall completion %', P(o ? Math.min(100, dp * 100 / o) : 0)]];
    const ord = [H(['Sales Order ID', 'Order Date', 'Ordered By / Party', 'Deliver To / Consignee', 'Delivery City', 'Ordered Qty', 'Packed Qty', 'Dispatched Qty', 'Balance Pending', 'Completion %', 'Current Status', 'Dispatches', 'Dispatch IDs', 'Last Dispatch']),
      ...rows.map((r) => [r.order_id, r.order_date, r.party_name, r.consignee_name, r.delivery_city, N(r.ordered_pcs), N(r.packed_pcs), N(r.dispatched_pcs), N(r.pending_pcs), P(r.completion), r.status, N(r.dispatches), (r.dispatch_ids || []).join(', '), r.last_dispatch || '']),
      [B('Total'), '', '', '', '', N(o), N(S('packed_pcs')), N(dp), N(S('pending_pcs')), P(o ? Math.min(100, dp * 100 / o) : 0)]];
    const sz = [H(['Sales Order ID', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Ordered Qty', 'Packed Qty', 'Dispatched Qty', 'Balance Pending', 'Status'])];
    rows.forEach((r) => (r.lines || []).forEach((l) => sz.push([r.order_id, l.model_name || '', l.component || '', N(l.length_mm), N(l.width_mm), N(l.thickness_mm), N(l.ordered_pcs), N(l.packed_pcs), N(l.dispatched_pcs), N(l.pending_pcs), l.status])));
    fgsXlsx('order-wise-dispatch-status-' + poStamp(), [{ name: 'Summary', rows: sum, widths: [30, 60] }, { name: 'Orders', rows: ord, widths: [18, 12, 28, 28, 18, 13, 13, 15, 15, 13, 20, 11, 36, 14] }, { name: 'Size-wise', rows: sz, widths: [18, 22, 12, 12, 12, 14, 13, 13, 15, 15, 20] }]);
  }
  const bind = (id, key, ev, fn) => dspFilterChange(root, id, key, F, fn, ev);
  bind('#of-o', 'q_order', 'oninput', debounce(load, 250)); bind('#of-p', 'q_party', 'oninput', debounce(load, 250)); bind('#of-l', 'q_place', 'oninput', debounce(load, 250)); bind('#of-s', 'status', 'onchange', load); bind('#of-a', 'start', 'onchange', load); bind('#of-b', 'end', 'onchange', load);
  $('#of-apply', root).onclick = () => { F.tbl.page = 1; load(); };
  $('#of-clear', root).onclick = () => { Object.assign(F, { q_order: '', q_party: '', q_place: '', status: '', start: '', end: '' }); ['of-o', 'of-p', 'of-l', 'of-s', 'of-a', 'of-b'].forEach((i) => { $('#' + i, root).value = ''; }); load(); };
  $('#do-refresh', root).onclick = () => load(); $('#do-xlsx', root).onclick = xlsx;
  load();
}

async function dspOrderView(id, onChange) {
  const dr = prrDrawerShell(id, 'Order-wise dispatch status', true), ov = dr.el; let g;
  try { g = await api('disp.order.get', { order_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const o = g.order;
  $('#dr-b', ov).innerHTML = '<div class="kv dr-kv wide3">' + [rmKv('Sales Order ID', '<span class="mono">' + esc(o.order_id) + '</span>'), rmKv('Ordered By / Party', esc(o.party_name)), rmKv('Brand', esc(o.brand_name)), rmKv('Deliver To / Consignee', esc(o.consignee_name)), rmKv('Delivery City', esc(o.delivery_city)), rmKv('Expected Dispatch', o.expected_date ? esc(fmtDate(o.expected_date)) : ''),
    rmKv('Ordered / Packed / Dispatched', pkInt(o.ordered_pcs) + ' / ' + pkInt(o.packed_pcs) + ' / ' + pkInt(o.dispatched_pcs)), rmKv('Balance Pending', '<b>' + pkInt(o.pending_pcs) + '</b>'), rmKv('Current Status', dspPill(o.status) + ' ' + esc(o.completion) + '%')].join('') + '</div>' +
    (can('disp.confirm') && o.status !== 'Fully Dispatched' ? '<div class="dr-act-row"><a class="btn primary" href="#dispatch/new/packed/' + esc(id) + '">Dispatch packed cartons</a><a class="btn" href="#dispatch/new/stock/' + esc(id) + '">Dispatch stock</a></div>' : '') +
    '<h3 class="rd-sub">Pad sizes</h3><div class="tbl-wrap"><table class="t cut-sizes pk-t"><thead><tr><th>Model</th><th>Pad (mm)</th><th>Resin</th><th class="num">Ordered</th><th class="num">Packed</th><th class="num">Dispatched</th><th class="num">Balance Pending</th><th>Completion</th><th>Status</th></tr></thead><tbody>' +
    g.lines.map((l) => '<tr><td>' + dspNone(l.model_name) + '</td><td>' + dspSize(l) + '</td><td>' + dspNone(l.resin) + '</td><td class="num">' + pkInt(l.ordered_pcs) + '</td><td class="num">' + pkInt(l.packed_pcs) + '</td><td class="num">' + pkInt(l.dispatched_pcs) + '</td><td class="num"><b>' + pkInt(l.pending_pcs) + '</b></td><td>' + pkoBar(l.progress) + '</td><td>' + dspPill(l.status) + '</td></tr>').join('') + '</tbody></table></div>' +
    '<h3 class="rd-sub">Dispatch history (' + g.history.length + ')</h3>' + (g.history.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Dispatch ID</th><th>Date</th><th>Deliver To</th><th class="num">Pads</th><th class="num">Outboxes</th><th class="num">Pad CBM</th><th class="num">Outbox CBM</th><th>Vehicle</th><th>Transporter</th><th>Status</th></tr></thead><tbody>' +
      g.history.map((h) => '<tr><td><a href="#" class="lnk mono" data-dv="' + esc(h.dispatch_id) + '">' + esc(h.dispatch_id) + '</a></td><td>' + fmtDate(h.dispatch_date) + '</td><td>' + esc(h.consignee_name) + (h.delivery_city ? ', ' + esc(h.delivery_city) : '') + '</td><td class="num">' + pkInt(h.total_pads) + '</td><td class="num">' + pkInt(h.total_outboxes) + '</td><td class="num">' + dcN2(h.total_pad_cbm) + '</td><td class="num">' + dcN2(h.total_outbox_cbm) + '</td><td class="mono">' + esc(h.vehicle_no) + '</td><td>' + dspNone(h.transporter) + '</td><td>' + dspPill(h.status) + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('Nothing has been dispatched for this order yet.'));
  dspBind(ov, 'data-dv', (d) => dspView(d, onChange)); $$('.dr-act-row a', ov).forEach((a) => a.addEventListener('click', () => dr.close()));
}

/* ====================================================== D. Dispatch Register ====================================================== */
const DSG_COLS = [['dispatch_id', 'Dispatch ID', 1], ['order_id', 'Sales Order ID', 1], ['party_name', 'Party / Customer', 1], ['consignee_name', 'Consignee', 1], ['vehicle_no', 'Vehicle Number', 1], ['dispatch_date', 'Dispatch Date', 1], ['dispatched_pads', 'Pads (pcs)', 1], ['total_outboxes', 'Outboxes', 1], ['pad_cbm', 'Pad CBM', 1], ['outbox_cbm', 'Outbox CBM', 1], ['status', 'Status', 1],
  ['brand_name', 'Brand Name', 0], ['delivery_city', 'Delivery City', 0], ['specs', 'Pad Specifications', 0], ['transporter', 'Transporter', 0], ['lr_gr_no', 'LR / GR Number', 0], ['invoice_no', 'Invoice / Challan', 0]];
const dsgXlsDate = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? { v: Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000), s: 6 } : (v || ''); };
async function pageDispRegister(root) {
  const F = DSP.reg; F.hidden = F.hidden || DSG_COLS.reduce((h, c) => { if (!c[2]) h[c[0]] = 1; return h; }, {}); let seq = 0, data = null;
  root.innerHTML = pageHead('Dispatch Register', 'Every confirmed shipment, newest first. Cancelled dispatches remain in the register and are marked Cancelled.', (can('disp.confirm') ? '<a class="btn primary" id="dg-new" href="#dispatch/new">' + icon('plus') + 'New Dispatch Entry</a>' : '') + '<button class="btn" id="dg-xlsx" type="button">' + icon('save') + 'Export Excel</button>') +
    '<div id="dg-kpis" class="loading">Loading…</div><div class="panel"><div class="pb"><div class="toolbar cn-filters do-frow dg-frow" id="dg-f"></div></div></div><div class="panel dd-pp"><div class="ph"><h3>Dispatches</h3><span class="dd-ph2"><span class="muted small" id="dg-count"></span><span id="dg-cols"></span></span></div><div class="pb" id="dg-reg"></div></div>';
  const lst = (id, a) => '<datalist id="' + id + '">' + (a || []).map((x) => '<option value="' + esc(x) + '"></option>').join('') + '</datalist>';
  const inp = (id, label, key, list) => '<div class="f"><label for="' + id + '">' + label + '</label><input id="' + id + '" type="search" value="' + esc(F[key]) + '" autocomplete="off"' + (list ? ' list="' + list + '"' : '') + '></div>';
  $('#dg-f', root).innerHTML = inp('rg-d', 'Dispatch ID', 'q_dispatch') + inp('rg-o', 'Sales Order ID', 'q_order') + inp('rg-p', 'Party / Customer', 'q_party', 'rg-pl') + inp('rg-c', 'Consignee', 'q_consignee', 'rg-cl') + inp('rg-v', 'Vehicle Number', 'q_vehicle') +
    '<div class="f"><label for="rg-s">Dispatch Status</label>' + rmSel('id="rg-s"', [['Confirmed', 'Confirmed'], ['Cancelled', 'Cancelled']], F.status, 'All') + '</div><div class="f"><label for="rg-a">Dispatch Date From</label><input id="rg-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="rg-b">Dispatch Date To</label><input id="rg-b" type="date" value="' + esc(F.end) + '"></div>' +
    '<div class="f po-fb"><label>&nbsp;</label><span><button class="btn" id="rg-clear" type="button">Clear Filters</button><button class="btn primary" id="rg-apply" type="button">Apply Filters</button></span></div><div class="small pk-over cn-note" id="rg-err"></div><span id="rg-dl"></span>';
  colsCtl($('#dg-cols', root), DSG_COLS.map((c) => ({ key: c[0], label: c[1] })), F.hidden, () => { if (data) draw(data); });
  const filtered = () => !!(F.q_dispatch || F.q_order || F.q_party || F.q_consignee || F.q_vehicle || F.status || F.start || F.end);
  async function load() {
    const mine = ++seq; if (dspDateErr(F, $('#rg-err', root))) return; let d;
    try { d = await api('disp.register', { q_dispatch: F.q_dispatch, q_order: F.q_order, q_party: F.q_party, q_consignee: F.q_consignee, q_vehicle: F.q_vehicle, status: F.status, start: F.start, end: F.end }); } catch (e) { if (mine === seq && root.isConnected) $('#dg-reg', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    if (mine !== seq || !root.isConnected) return; data = d; $('#rg-dl', root).innerHTML = lst('rg-pl', d.options.parties) + lst('rg-cl', d.options.consignees); draw(d);
  }
  function clearAll() { Object.assign(F, { q_dispatch: '', q_order: '', q_party: '', q_consignee: '', q_vehicle: '', status: '', start: '', end: '' }); ['rg-d', 'rg-o', 'rg-p', 'rg-c', 'rg-v', 'rg-s', 'rg-a', 'rg-b'].forEach((i) => { $('#' + i, root).value = ''; }); F.tbl.page = 1; load(); }
  const COLS = {
    dispatch_id: { key: 'dispatch_id', label: 'Dispatch ID', html: (r) => '<a href="#" class="lnk mono" data-dv="' + esc(r.dispatch_id) + '">' + esc(r.dispatch_id) + '</a>' }, order_id: { key: 'order_id', label: 'Sales Order ID', html: (r) => '<span class="mono">' + esc(r.order_id) + '</span>' },
    party_name: { key: 'party_name', label: 'Party / Customer', html: (r) => esc(r.party_name) }, consignee_name: { key: 'consignee_name', label: 'Consignee', html: (r) => esc(r.consignee_name) + (r.delivery_override ? ' <span class="pill warn" title="Delivery details were overridden for this dispatch">override</span>' : '') },
    vehicle_no: { key: 'vehicle_no', label: 'Vehicle Number', html: (r) => '<span class="mono">' + esc(r.vehicle_no) + '</span>' }, dispatch_date: { key: 'dispatch_date', label: 'Dispatch Date', html: (r) => fmtDate(r.dispatch_date) },
    dispatched_pads: { key: 'dispatched_pads', label: 'Pads (pcs)', num: 1, html: (r) => pkInt(r.dispatched_pads) }, total_outboxes: { key: 'total_outboxes', label: 'Outboxes', num: 1, html: (r) => pkInt(r.total_outboxes) },
    pad_cbm: { key: 'pad_cbm', label: 'Pad CBM', num: 1, html: (r) => dcN2(r.pad_cbm) }, outbox_cbm: { key: 'outbox_cbm', label: 'Outbox CBM', num: 1, html: (r) => dcN2(r.outbox_cbm) }, status: { key: 'status', label: 'Status', cls: 'ctr', html: (r) => dspPill(r.status) },
    brand_name: { key: 'brand_name', label: 'Brand Name', html: (r) => dspNone(r.brand_name) }, delivery_city: { key: 'delivery_city', label: 'Delivery City', html: (r) => dspNone(r.delivery_city) }, specs: { key: 'specs', label: 'Pad Specifications', nosort: 1, html: (r) => r.specs.map((s) => '<div>' + esc(s) + '</div>').join('') },
    transporter: { key: 'transporter', label: 'Transporter', html: (r) => dspNone(r.transporter) }, lr_gr_no: { key: 'lr_gr_no', label: 'LR / GR Number', html: (r) => dspNone(r.lr_gr_no) }, invoice_no: { key: 'invoice_no', label: 'Invoice / Challan', sortVal: (r) => r.invoice_no + r.challan_no, html: (r) => dspNone([r.invoice_no, r.challan_no].filter(Boolean).join(' / ')) } };
  function draw(d) {
    const k = d.kpi; $('#dg-kpis', root).className = '';
    $('#dg-kpis', root).innerHTML = '<div class="kgrid cut-kpis">' + pkoCard('Total Dispatches', pkInt(k.dispatches), 'confirmed', k.cancelled ? pkInt(k.cancelled) + ' cancelled, not counted' : 'Cancelled entries not counted') + pkoCard('Total Dispatched Pads', pkInt(k.pads), 'pcs', 'Confirmed dispatches') + pkoCard('Total Outboxes', pkInt(k.outboxes), 'cartons', 'Confirmed dispatches') + pkoCard('Total Dispatched CBM', dcN2(k.pad_cbm), 'CBM', 'Pad volume · outbox volume ' + dcN2(k.outbox_cbm) + ' CBM, separate') + '</div>';
    $('#dg-count', root).textContent = d.rows.length + ' dispatch' + (d.rows.length === 1 ? '' : 'es');
    const cols = DSG_COLS.filter((c) => !F.hidden[c[0]]).map((c) => COLS[c[0]]).concat([{ key: 'act', label: 'Action', nosort: 1, cls: 'ctr', html: (r) => '<button class="btn sm" data-dv="' + esc(r.dispatch_id) + '">View Details</button>' }]);
    const box = $('#dg-reg', root);
    if (!d.rows.length) {
      box.innerHTML = filtered() ? '<div class="dd-empty"><b>No dispatches match your filters</b><div><button class="btn" id="rg-clear2" type="button">Clear Filters</button></div></div>'
        : '<div class="dd-empty"><b>No dispatch has been confirmed yet.</b><div class="muted">Confirmed dispatch entries will appear here after a dispatch is saved and confirmed.</div>' + (can('disp.confirm') ? '<div><a class="btn primary" href="#dispatch/new">' + icon('plus') + 'New Dispatch Entry</a></div>' : '') + '</div>';
      const c2 = $('#rg-clear2', root); if (c2) c2.onclick = clearAll; return;
    }
    dspPanelTable(box, cols, d.rows, F.tbl, () => draw(d), '');
    dspBind(root, 'data-dv', (id) => dspView(id, load));
  }
  function xlsx() {
    if (!data) return; const d = data, H = fgsH, N = (v) => ({ v, s: 3 }), P = (v) => ({ v, s: 5 }), B = fgsB, k = d.kpi;
    const filt = [F.q_dispatch && 'Dispatch ID: ' + F.q_dispatch, F.q_order && 'Order: ' + F.q_order, F.q_party && 'Party: ' + F.q_party, F.q_consignee && 'Consignee: ' + F.q_consignee, F.q_vehicle && 'Vehicle: ' + F.q_vehicle, F.status && 'Status: ' + F.status, F.start && 'From: ' + F.start, F.end && 'To: ' + F.end].filter(Boolean);
    const sum = [[B('DISPATCH REGISTER')], ['Export date', poStamp()], ['Filters', filt.length ? filt.join('; ') : 'None'], ['Rows in export', N(d.rows.length)], ['Note', 'Totals below count confirmed dispatches only. Cancelled dispatches are listed in the register sheet and marked Cancelled.'], [''], H(['Measure', 'Value']),
      ['Total Dispatches (confirmed)', N(k.dispatches)], ['Cancelled dispatches', N(k.cancelled)], ['Total Dispatched Pads', N(k.pads)], ['Total Outboxes', N(k.outboxes)], ['Total Pad CBM', P(k.pad_cbm)], ['Total Outbox CBM', P(k.outbox_cbm)]];
    const reg = [H(['Dispatch ID', 'Sales Order ID', 'Party / Customer', 'Brand', 'Consignee', 'Delivery City', 'Vehicle Number', 'Transporter', 'Dispatch Date', 'Pad Specifications', 'Pads (pcs)', 'Outboxes', 'Pad CBM', 'Outbox CBM', 'Status', 'LR / GR Number', 'Invoice Number', 'Challan Number', 'Delivery Override']),
      ...d.rows.map((r) => [r.dispatch_id, r.order_id, r.party_name, r.brand_name || '', r.consignee_name, r.delivery_city || '', r.vehicle_no, r.transporter || '', dsgXlsDate(r.dispatch_date), (r.specs || []).join('; '), N(r.dispatched_pads), N(r.total_outboxes), P(r.pad_cbm), P(r.outbox_cbm), r.status, r.lr_gr_no || '', r.invoice_no || '', r.challan_no || '', r.delivery_override ? 'Yes' : 'No'])];
    fgsXlsx('dispatch-register-' + poStamp(), [{ name: 'Summary', rows: sum, widths: [30, 70] }, { name: 'Dispatch Register', rows: reg, widths: [17, 18, 28, 20, 28, 16, 16, 20, 13, 44, 11, 11, 11, 12, 12, 16, 16, 16, 12] }]);
  }
  const bind = (id, key, ev, fn) => dspFilterChange(root, id, key, F, fn, ev), lo = () => { F.tbl.page = 1; load(); };
  [['#rg-d', 'q_dispatch'], ['#rg-o', 'q_order'], ['#rg-p', 'q_party'], ['#rg-c', 'q_consignee'], ['#rg-v', 'q_vehicle']].forEach((a) => bind(a[0], a[1], 'oninput', debounce(lo, 250))); bind('#rg-s', 'status', 'onchange', lo); bind('#rg-a', 'start', 'onchange', lo); bind('#rg-b', 'end', 'onchange', lo);
  $('#rg-apply', root).onclick = lo; $('#rg-clear', root).onclick = clearAll; $('#dg-xlsx', root).onclick = xlsx;
  await load(); if (DSP.open) { const id = DSP.open; DSP.open = ''; dspView(id, load); }
}

async function dspView(id, onChange) {
  const dr = prrDrawerShell(id, 'Dispatch record', true), ov = dr.el; let changed = false;
  async function render() {
    let g; try { g = await api('disp.get', { dispatch_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    const h = g.dispatch, s = g.summary, og = g.original_delivery, ln = g.lines, kvs = (arr) => '<div class="kv dr-kv wide3">' + arr.join('') + '</div>';
    $('#dr-b', ov).innerHTML = kvs([rmKv('Dispatch ID', '<span class="mono">' + esc(h.dispatch_id) + '</span>'), rmKv('Dispatch Date', esc(fmtDate(h.dispatch_date))), rmKv('Status', dspPill(h.status)), rmKv('Source', esc(h.source_type)), rmKv('Sales Order ID', '<span class="mono">' + esc(h.order_id) + '</span>'),
      rmKv('Order Dispatch Status', g.order_status ? dspPill(g.order_status.status) + ' ' + pkInt(g.order_status.dispatched_pcs) + ' of ' + pkInt(g.order_status.ordered_pcs) : ''), rmKv('Customer / Party (Ordered By)', esc(h.party_name)), rmKv('Brand', esc(h.brand_name)), rmKv('Customer PO', esc(h.customer_po)), rmKv('Created By', esc(h.created_by)), rmKv('Created On', h.created_at ? esc(fmtTs(h.created_at)) : '')]) +
      (h.status === 'Cancelled' ? '<div class="banner warn">Cancelled by ' + esc(h.cancelled_by) + ' on ' + esc(fmtTs(h.cancelled_at)) + ': ' + esc(h.cancel_reason) + '. The cartons are back in stock and the order balance was restored.</div>' : '') +
      '<h3 class="rd-sub">Delivery</h3>' + kvs([rmKv('Deliver To / Consignee', esc(h.consignee_name)), rmKv('Delivery City', esc(h.delivery_city)), rmKv('Contact Person', esc(h.contact_person)), rmKv('Contact Number', esc(h.contact_phone)), rmKv('Delivery Address', esc(h.delivery_address))]) +
      (h.delivery_override === 'Yes' ? '<div class="banner warn"><b>Delivery details overridden for this dispatch.</b> Reason: ' + esc(h.delivery_override_reason) + '<br>Sales Order values: ' + esc([og.consignee_name, og.delivery_address, og.delivery_city, og.contact_person, og.contact_phone].filter(Boolean).join(' · ')) + '</div>' : '') +
      '<h3 class="rd-sub">Vehicle &amp; transport</h3>' + kvs([rmKv('Vehicle Number', '<span class="mono">' + esc(h.vehicle_no) + '</span>'), rmKv('Transporter', esc(h.transporter)), rmKv('Transport Mode', esc(h.transport_mode)), rmKv('Driver', esc(h.driver_name)), rmKv('Driver Mobile', esc(h.driver_mobile)), rmKv('LR / GR Number', esc(h.lr_gr_no)), rmKv('Invoice Number', esc(h.invoice_no)), rmKv('Delivery Challan', esc(h.challan_no)), rmKv('Remarks', esc(h.remarks))]) +
      '<h3 class="rd-sub">Quantity &amp; CBM <span class="small muted">(Pad CBM and Outbox CBM are separate)</span></h3>' + kvs([rmKv('Total Dispatched Pads', pkInt(h.total_pads)), rmKv('Total Outboxes', pkInt(h.total_outboxes)), rmKv('Total Pad CBM', dcN2(h.total_pad_cbm)), rmKv('Total Outbox CBM', dcN2(h.total_outbox_cbm))]) +
      (h.packing_override === 'Yes' ? '<div class="banner warn"><b>Carton size overridden (CBM only).</b> Reason: ' + esc(h.packing_override_reason) + '</div>' : '') +
      '<div class="tbl-wrap"><table class="t cut-sizes pk-t"><thead><tr><th>Packing ID</th><th>Model</th><th>Pad (mm)</th><th>Resin</th><th>Flute</th><th class="num">Pads</th><th class="num">Full Cartons</th><th class="num">Partial Carton Pads</th><th class="num">Outboxes</th><th>Outbox (mm)</th><th class="num">Pad CBM</th><th class="num">Outbox CBM</th></tr></thead><tbody>' +
      ln.map((l) => '<tr><td class="mono small">' + esc(l.packing_entry_id) + '</td><td>' + dspNone(l.model_name) + '</td><td>' + dspSize(l) + '</td><td>' + dspNone(l.resin) + '</td><td>' + dspNone(l.flute) + '</td><td class="num">' + pkInt(l.pads) + '</td><td class="num">' + l.full_cartons + '</td><td class="num">' + (l.partial_pads || 0) + '</td><td class="num">' + l.outboxes + '</td><td>' + dspBox(l) + (l.outbox_overridden ? ' <span class="pill warn">override</span>' : '') + '</td><td class="num">' + dcN2(l.pad_cbm) + '</td><td class="num">' + dcN2(l.outbox_cbm) + '</td></tr>').join('') + '</tbody></table></div>' +
      (can('disp.cancel') && h.status === 'Confirmed' ? '<div class="dr-act-row"><button class="btn danger" id="dv-cancel">Cancel dispatch</button></div>' : '') + '<h3 class="rd-sub">History</h3>' + rmAuditHtml(g.history);
    if ($('#dv-cancel', ov)) $('#dv-cancel', ov).onclick = () => pkReason('Cancel ' + id, 'The cartons go back into stock and the Sales Order balance is restored. The dispatch stays on file, marked Cancelled, with this reason.', 'Cancel dispatch', true, async (reason) => { await api('disp.cancel', { dispatch_id: id, reason, expected_version: h.version }); changed = true; toast(id + ' cancelled.'); render(); });
  }
  dr.onClose = () => { if (changed && onChange) onChange(); };
  await render();
}

/* ====================================================== E. Dispatch Reports ====================================================== */
const DSR_MODES = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['custom', 'Custom Date Range'], ['all', 'All Time']];
const DSR_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DSR_N2 = (v) => dcN2(v);
const DSR_F2 = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });   // same rounding as the screen, for CSV and print
const DSR_COLS = [
  { key: 'dispatch_id', label: 'Dispatch ID', p: 1, v: (r) => r.dispatch_id, html: (r) => '<a href="#" class="lnk mono" data-dv="' + esc(r.dispatch_id) + '">' + esc(r.dispatch_id) + '</a>' }, { key: 'dispatch_date', label: 'Dispatch Date', p: 1, v: (r) => r.dispatch_date, date: 1, html: (r) => fmtDate(r.dispatch_date) },
  { key: 'order_id', label: 'Sales Order ID', p: 1, v: (r) => r.order_id, html: (r) => '<span class="mono">' + esc(r.order_id) + '</span>' }, { key: 'party_name', label: 'Party / Customer', p: 1, v: (r) => r.party_name, html: (r) => esc(r.party_name) },
  { key: 'consignee_name', label: 'Consignee', p: 1, v: (r) => r.consignee_name, html: (r) => esc(r.consignee_name) }, { key: 'delivery_city', label: 'Delivery City', p: 1, v: (r) => r.delivery_city, html: (r) => dspNone(r.delivery_city) },
  { key: 'vehicle_no', label: 'Vehicle Number', p: 1, v: (r) => r.vehicle_no, html: (r) => '<span class="mono">' + esc(r.vehicle_no) + '</span>' }, { key: 'transporter', label: 'Transporter', p: 1, v: (r) => r.transporter, html: (r) => dspNone(r.transporter) },
  { key: 'model_name', label: 'Model', p: 1, v: (r) => r.model_name, html: (r) => dspNone(r.model_name) }, { key: 'component', label: 'Pad Type', p: 1, v: (r) => r.component, html: (r) => esc(r.component) },
  { key: 'length_mm', label: 'Length (mm)', p: 1, num: 1, n: 'int', v: (r) => r.length_mm, html: (r) => pkQ(r.length_mm) }, { key: 'width_mm', label: 'Width (mm)', p: 1, num: 1, n: 'int', v: (r) => r.width_mm, html: (r) => pkQ(r.width_mm) },
  { key: 'thickness_mm', label: 'Thickness (mm)', p: 1, num: 1, n: 'int', v: (r) => r.thickness_mm, html: (r) => pkQ(r.thickness_mm) }, { key: 'distributor_mm', label: 'Distributor (mm)', p: 1, num: 1, n: 'int', v: (r) => r.distributor_mm, html: (r) => (r.distributor_mm === '' || r.distributor_mm == null ? '<span class="muted">—</span>' : pkQ(r.distributor_mm)) },
  { key: 'pads', label: 'Dispatched Pads (pcs)', p: 1, num: 1, n: 'int', sum: 1, v: (r) => r.pads, html: (r) => pkInt(r.pads) }, { key: 'outboxes', label: 'Outboxes', p: 1, num: 1, n: 'int', sum: 1, v: (r) => r.outboxes, html: (r) => pkInt(r.outboxes) },
  { key: 'pad_cbm', label: 'Pad CBM', p: 1, num: 1, n: 'cbm', sum: 1, v: (r) => r.pad_cbm, html: (r) => DSR_N2(r.pad_cbm) }, { key: 'outbox_cbm', label: 'Outbox CBM', p: 1, num: 1, n: 'cbm', sum: 1, v: (r) => r.outbox_cbm, html: (r) => DSR_N2(r.outbox_cbm) },
  { key: 'status', label: 'Status', p: 1, cls: 'ctr', v: (r) => r.status, html: (r) => dspPill(r.status) },
  { key: 'brand_name', label: 'Brand', v: (r) => r.brand_name, html: (r) => dspNone(r.brand_name) }, { key: 'source_type', label: 'Source', v: (r) => r.source_type, html: (r) => esc(r.source_type) }, { key: 'packing_entry_id', label: 'Packing ID', v: (r) => r.packing_entry_id, html: (r) => '<span class="mono">' + esc(r.packing_entry_id) + '</span>' },
  { key: 'resin', label: 'Resin', v: (r) => r.resin, html: (r) => dspNone(r.resin) }, { key: 'flute', label: 'Flute', v: (r) => r.flute, html: (r) => dspNone(r.flute) }, { key: 'pads_per_outbox', label: 'Pads / Outbox', num: 1, n: 'int', v: (r) => r.pads_per_outbox, html: (r) => pkInt(r.pads_per_outbox) },
  { key: 'outbox_dims', label: 'Outbox (mm)', v: (r) => dspBox(r), html: (r) => dspBox(r), sv: (r) => r.outbox_length_mm * 1e8 + r.outbox_width_mm * 1e4 + r.outbox_height_mm },
  { key: 'lr_gr_no', label: 'LR / GR Number', v: (r) => r.lr_gr_no, html: (r) => dspNone(r.lr_gr_no) }, { key: 'invoice_no', label: 'Invoice Number', v: (r) => r.invoice_no, html: (r) => dspNone(r.invoice_no) }, { key: 'challan_no', label: 'Challan Number', v: (r) => r.challan_no, html: (r) => dspNone(r.challan_no) }];
DSR_COLS.forEach((c) => { c.sortVal = c.sv || c.v; });
const DSR_HCOLS = [
  { key: 'dispatch_id', label: 'Dispatch ID', v: (r) => r.dispatch_id, html: (r) => '<a href="#" class="lnk mono" data-dv="' + esc(r.dispatch_id) + '">' + esc(r.dispatch_id) + '</a>' }, { key: 'dispatch_date', label: 'Dispatch Date', date: 1, v: (r) => r.dispatch_date, html: (r) => fmtDate(r.dispatch_date) },
  { key: 'order_id', label: 'Sales Order ID', v: (r) => r.order_id, html: (r) => '<span class="mono">' + esc(r.order_id) + '</span>' }, { key: 'party_name', label: 'Party / Customer', v: (r) => r.party_name, html: (r) => esc(r.party_name) },
  { key: 'consignee_name', label: 'Consignee', v: (r) => r.consignee_name, html: (r) => esc(r.consignee_name) }, { key: 'delivery_city', label: 'Delivery City', v: (r) => r.delivery_city, html: (r) => dspNone(r.delivery_city) },
  { key: 'vehicle_no', label: 'Vehicle Number', v: (r) => r.vehicle_no, html: (r) => '<span class="mono">' + esc(r.vehicle_no) + '</span>' }, { key: 'transporter', label: 'Transporter', v: (r) => r.transporter, html: (r) => dspNone(r.transporter) },
  { key: 'pads', label: 'Dispatched Pads (pcs)', num: 1, n: 'int', sum: 1, v: (r) => r.pads, html: (r) => pkInt(r.pads) }, { key: 'outboxes', label: 'Outboxes', num: 1, n: 'int', sum: 1, v: (r) => r.outboxes, html: (r) => pkInt(r.outboxes) },
  { key: 'pad_cbm', label: 'Pad CBM', num: 1, n: 'cbm', sum: 1, v: (r) => r.pad_cbm, html: (r) => DSR_N2(r.pad_cbm) }, { key: 'outbox_cbm', label: 'Outbox CBM', num: 1, n: 'cbm', sum: 1, v: (r) => r.outbox_cbm, html: (r) => DSR_N2(r.outbox_cbm) },
  { key: 'status', label: 'Status', cls: 'ctr', v: (r) => r.status, html: (r) => dspPill(r.status) }];
DSR_HCOLS.forEach((c) => { c.sortVal = c.v; });
const DSR_METRICS = [['count', 'Dispatch Count', 'dispatches'], ['pads', 'Dispatched Pads', 'pcs'], ['pad_cbm', 'Pad CBM', 'CBM'], ['outbox_cbm', 'Outbox CBM', 'CBM']];
const DSR_BREAK = [['status', 'Dispatch Status'], ['party_name', 'Customer / Party'], ['delivery_city', 'Delivery City'], ['transporter', 'Transporter']];
const dsrShift = (iso, days) => { const x = new Date(iso + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + days); return x.toISOString().slice(0, 10); };
const dsrMonShift = (ym, n) => { const x = new Date(ym + '-01T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 7); };
const dsrMon = (iso) => iso.slice(0, 7), dsrWk = (iso) => { const x = new Date(iso + 'T00:00:00Z'), dow = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - dow); return x.toISOString().slice(0, 10); };
const dsrLab = (step, k) => (step === 'month' ? new Date(k + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }) : new Date(k + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }));
const dsrVal = (m, h) => (m === 'count' ? 1 : m === 'pads' ? h.pads : m === 'pad_cbm' ? h.pad_cbm : h.outbox_cbm);
/** Time grouping that follows the selected period; only real dispatch records fill the buckets (days without dispatch are true zeros). */
function dsrTrend(d, m) {
  const heads = d.heads, p = d.period; if (!heads.length) return { step: '', buckets: [], total: 0 };
  let step, buckets = [];
  if (p.mode === 'daily') { step = 'dispatch'; buckets = heads.slice().sort((a, b) => (a.dispatch_id < b.dispatch_id ? -1 : 1)).map((h) => ({ key: h.dispatch_id, label: h.dispatch_id.replace(/^DSP-\d{4}-/, '#'), value: dsrVal(m, h) })); }
  else {
    let s = p.start, e = p.end; const dates = heads.map((h) => h.dispatch_date).sort();
    if (p.mode === 'all') { s = dates[0]; e = dates[dates.length - 1]; step = 'month'; } else { const span = (new Date(e + 'T00:00:00Z') - new Date(s + 'T00:00:00Z')) / 86400000 + 1; step = span <= 62 ? 'day' : span <= 400 ? 'week' : 'month'; }
    const keyOf = (iso) => (step === 'month' ? dsrMon(iso) : step === 'week' ? dsrWk(iso) : iso), map = {}, order = [];
    if (step === 'month') { for (let k = dsrMon(s); k <= dsrMon(e); k = dsrMonShift(k, 1)) { map[k] = 0; order.push(k); } } else if (step === 'week') { for (let k = dsrWk(s); k <= e; k = dsrShift(k, 7)) { map[k] = 0; order.push(k); } } else { for (let k = s; k <= e; k = dsrShift(k, 1)) { map[k] = 0; order.push(k); } }
    heads.forEach((h) => { const k = keyOf(h.dispatch_date); if (map[k] !== undefined) map[k] += dsrVal(m, h); });
    buckets = order.map((k) => ({ key: k, label: dsrLab(step === 'week' ? 'day' : step, k), value: map[k] }));
  }
  return { step, buckets, total: buckets.reduce((a, b) => a + b.value, 0) };
}
function dsrBars(t, m) {
  if (!t.buckets.length) return '<div class="dd-empty">No dispatch was recorded for these dates and filters, so nothing is charted.</div>';
  const bk = t.buckets, n = bk.length, cbm = m === 'pad_cbm' || m === 'outbox_cbm', fmt = (v) => (cbm ? dcN2(v) : pkInt(Math.round(v))), sc = pkrScale(Math.max.apply(null, bk.map((b) => b.value).concat([0]))), W = 620, H = 236, L = cbm ? 56 : 52, R = 8, T = 18, B = 34, pw = W - L - R, ph = H - T - B, slot = pw / Math.max(n, 1), bw = Math.min(46, slot * 0.62), every = Math.max(1, Math.ceil(n / 12));
  let g = '', bars = '', xl = ''; const tn = cbm ? 4 : Math.max(1, Math.min(4, Math.round(sc.max)));   // whole-number axes never repeat a tick
  for (let i = 0; i <= tn; i++) { const y = T + ph - (ph * i / tn); g += '<line class="pr-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="pr-yl" x="' + (L - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + (cbm ? dcN2(sc.max * i / tn) : pkInt(Math.round(sc.max * i / tn))) + '</text>'; }
  bk.forEach((b, i) => { const h = sc.max > 0 ? ph * b.value / sc.max : 0, x = L + slot * i + (slot - bw) / 2, y = T + ph - h;
    bars += '<g><title>' + esc(b.label + ': ' + fmt(b.value)) + '</title><rect class="pr-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(h, b.value > 0 ? 1 : 0).toFixed(1) + '" rx="2"/>' + (n <= 14 && b.value > 0 ? '<text class="pr-vl" x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle">' + fmt(b.value) + '</text>' : '') + '</g>';
    if (i % every === 0) xl += '<text class="pr-xl" x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle">' + esc(b.label) + '</text>'; });
  const md = DSR_METRICS.filter((x) => x[0] === m)[0], per = { dispatch: 'one bar per dispatch entry (the time of day is not recorded)', day: 'one bar per day', week: 'one bar per week (Monday start)', month: 'one bar per month' }[t.step];
  return '<svg class="pr-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Dispatch trend: ' + esc(md[1]) + '">' + g + bars + xl + '</svg><div class="small muted pk-unit">' + esc(md[1]) + ' (' + md[2] + ') · ' + per + ' · total ' + fmt(t.total) + '</div>';
}
function dsrBreakItems(d, kind) {
  let items = [];
  if (kind === 'status') items = ['Confirmed', 'Cancelled'].map((s) => ({ name: s, n: d.status_counts[s] || 0 })).filter((x) => x.n > 0);
  else { const by = {}; d.heads.forEach((h) => { const k = h[kind] || 'Not recorded'; by[k] = (by[k] || 0) + 1; }); items = Object.keys(by).map((k) => ({ name: k, n: by[k] })).sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1)); if (items.length > 6) { const rest = items.slice(5).reduce((a, x) => a + x.n, 0); items = items.slice(0, 5).concat([{ name: 'Others (' + (items.length - 5) + ')', n: rest }]); } }
  return items;
}
function dsrDonut(items, total) {
  const r = 42, C = 2 * Math.PI * r; let off = 0, segs = '';
  if (total > 0) items.forEach((s, i) => { const len = C * s.n / total; segs += '<circle class="dc-seg dc-c' + (i + 1) + '" cx="55" cy="55" r="' + r + '" stroke-dasharray="' + len.toFixed(3) + ' ' + (C - len).toFixed(3) + '" stroke-dashoffset="' + (-off).toFixed(3) + '" transform="rotate(-90 55 55)"><title>' + esc(s.name) + ': ' + s.n + '</title></circle>'; off += len; });
  return '<svg class="dc-donut" viewBox="0 0 110 110" role="img" aria-label="' + total + ' dispatch entries"><circle class="dc-seg-bg" cx="55" cy="55" r="' + r + '"/>' + segs + '<text x="55" y="53" text-anchor="middle" class="dc-dn">' + total + '</text><text x="55" y="68" text-anchor="middle" class="dc-dl">Dispatches</text></svg>';
}
function dsrInfo(d) { const p = d.period, f = d.filters; return [['Report', 'Dispatch Report · ' + DSR_MODES.filter((m) => m[0] === p.mode)[0][1]], ['Period', p.mode === 'all' ? 'All Time' : p.start + (p.end !== p.start ? ' to ' + p.end : '') + ' (dispatch date, both dates included)'], ['Status', f.status],
  ['Sales Order', f.q_order || '—'], ['Party', f.q_party || '—'], ['Consignee', f.q_consignee || '—'], ['City', f.q_city || '—'], ['Vehicle', f.q_vehicle || '—'], ['Transporter', f.q_transporter || '—'], ['Generated', (d.generated_at || '').replace('T', ' ').slice(0, 16) + ' IST']]; }
const dsrKpi = (d) => [['Total Dispatches', d.kpi.dispatches], ['Total Dispatched Pads', d.kpi.pads], ['Total Outboxes', d.kpi.outboxes], ['Total Pad CBM', d.kpi.pad_cbm], ['Total Outbox CBM', d.kpi.outbox_cbm], ['Total Vehicles Used', d.kpi.vehicles], ['Total Orders Dispatched', d.kpi.orders]];
const dsrShown = (hidden, view) => (view === 'dispatch' ? DSR_HCOLS : DSR_COLS.filter((c) => !hidden[c.key]));
const dsrTotals = (cols, rows) => { const o = {}; cols.forEach((c) => { if (c.sum) o[c.key] = rows.reduce((a, r) => a + (Number(c.v(r)) || 0), 0); }); return o; };
function dsrCsv(d, hidden, view) {
  const cols = dsrShown(hidden, view), rows = view === 'dispatch' ? d.heads : d.rows, tot = dsrTotals(cols, rows), cell = (c, r) => (c.n === 'cbm' ? DSR_F2(c.v(r)) : c.v(r));
  prrCsv('dispatch-report-' + d.period.mode, [['DISPATCH REPORT'], ...dsrInfo(d), [], ['REPORT SUMMARY'], ...dsrKpi(d).map((r) => [r[0], /CBM/.test(r[0]) ? DSR_F2(r[1]) : r[1]]), [], [view === 'dispatch' ? 'ONE ROW PER DISPATCH' : 'DETAILED DISPATCH REPORT (one row per pad size per dispatch)'], cols.map((c) => c.label), ...rows.map((r) => cols.map((c) => cell(c, r))), cols.map((c, i) => (c.sum ? (c.n === 'cbm' ? DSR_F2(tot[c.key]) : tot[c.key]) : i === 0 ? 'Total' : ''))]);
}
function dsrPrint(d, hidden, view) {
  if (window.__PREVIEW) { toast('Printing is switched off in the preview. The deployed app prints this report.', 'err'); return; }
  const root = $('#printroot'); if (!root) return; const cols = dsrShown(hidden, view), rows = view === 'dispatch' ? d.heads : d.rows, tot = dsrTotals(cols, rows), th = (a) => '<tr>' + a.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr>';
  const cell = (c, r) => '<td class="' + (c.num ? 'num' : '') + '">' + esc(c.n === 'cbm' ? DSR_F2(c.v(r)) : c.date ? fmtDate(c.v(r)) : c.v(r)) + '</td>';
  root.innerHTML = '<div class="printdoc pk-print dr-print"><div class="ph-top"><div class="co"><img class="logo" src="' + LOGO_URI + '" alt="VGS FLOW" style="height:34px"><div>Dispatch Report</div></div><div class="so"><div class="id">' + esc(DSR_MODES.filter((m) => m[0] === d.period.mode)[0][1]) + '</div><div>' + esc(d.period.mode === 'all' ? 'All Time' : d.period.start + (d.period.end !== d.period.start ? ' to ' + d.period.end : '')) + '</div></div></div>' +
    '<table>' + dsrInfo(d).map((r) => '<tr><th style="width:18%">' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>').join('') + '</table>' +
    '<h3>Summary</h3><table>' + th(dsrKpi(d).map((r) => r[0])) + '<tr>' + dsrKpi(d).map((r) => '<td class="num">' + (/CBM/.test(r[0]) ? DSR_F2(r[1]) : pkInt(r[1])) + '</td>').join('') + '</tr></table>' +
    '<h3>' + (view === 'dispatch' ? 'Dispatches (one row per dispatch)' : 'Detailed dispatch report (one row per pad size per dispatch)') + '</h3><table class="pk-print-reg"><thead>' + th(cols.map((c) => c.label)) + '</thead><tbody>' + rows.map((r) => '<tr>' + cols.map((c) => cell(c, r)).join('') + '</tr>').join('') + '</tbody><tfoot><tr class="tot">' + cols.map((c, i) => '<td class="' + (c.num ? 'num' : '') + '"><b>' + (c.sum ? (c.n === 'cbm' ? DSR_F2(tot[c.key]) : pkInt(tot[c.key])) : i === 0 ? 'Total' : '') + '</b></td>').join('') + '</tr></tfoot></table>' +
    '<div class="foot"><span>Generated ' + esc((d.generated_at || '').replace('T', ' ').slice(0, 16)) + ' IST</span><span>VGSIPL Manufacturing ERP</span></div></div>';
  const done = () => { root.innerHTML = ''; window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); setTimeout(done, 1500);
}
function dsrXlsx(d, hidden, view) {
  if (window.__PREVIEW) { toast('Excel download is switched off in the preview. It works in the deployed app; CSV export copies to the clipboard here.', 'err'); return; }
  const H = fgsH, B = fgsB, cols = dsrShown(hidden, view), rows = view === 'dispatch' ? d.heads : d.rows, tot = dsrTotals(cols, rows);
  const sum = [[B('DISPATCH REPORT')], ...dsrInfo(d).map((r) => [B(r[0]), r[1]]), [], [B('REPORT SUMMARY')], ...dsrKpi(d).map((r) => [r[0], { v: r[1], s: /CBM/.test(r[0]) ? 5 : 3 }]), [], ['Note', 'Pad CBM and Outbox CBM are separate measurements and are never added together. Totals count each dispatch once.']];
  const cell = (c, r) => { const v = c.v(r); return c.n === 'cbm' ? { v, s: 5 } : c.n === 'int' && typeof v === 'number' ? { v, s: 3 } : c.date ? dsgXlsDate(v) : v; };
  const reg = [H(cols.map((c) => c.label)), ...rows.map((r) => cols.map((c) => cell(c, r))), cols.map((c, i) => (c.sum ? { v: tot[c.key], s: c.n === 'cbm' ? 5 : 3 } : i === 0 ? B('Total') : ''))];
  const sheets = [{ name: 'Report Summary', rows: sum, widths: [26, 70] }, { name: view === 'dispatch' ? 'Dispatches' : 'Detailed Dispatch Report', rows: reg, widths: cols.map((c) => Math.max(13, c.label.length + 2)) }];
  if (view !== 'dispatch') { const hc = DSR_HCOLS, ht = dsrTotals(hc, d.heads); sheets.push({ name: 'Dispatch-wise Summary', rows: [H(hc.map((c) => c.label)), ...d.heads.map((r) => hc.map((c) => cell(c, r))), hc.map((c, i) => (c.sum ? { v: ht[c.key], s: c.n === 'cbm' ? 5 : 3 } : i === 0 ? B('Total') : ''))], widths: hc.map((c) => Math.max(13, c.label.length + 2)) }); }
  fgsXlsx('dispatch-report-' + d.period.mode + (d.period.start ? '-' + d.period.start + (d.period.end !== d.period.start ? '_to_' + d.period.end : '') : ''), sheets);
}

async function pageDispReports(root) {
  const F = DSP.rpt; let seq = 0, today = '';
  try { today = (await api('disp.dash', {})).today; } catch (e) { root.innerHTML = pageHead('Dispatch Reports', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  if (!F.date) { F.date = today; F.month = today.slice(0, 7); F.start = today.slice(0, 8) + '01'; F.end = today; }
  Object.assign(F, { tmetric: F.tmetric || 'count', bkind: F.bkind || 'status', view: F.view || 'lines', hidden: F.hidden || DSR_COLS.reduce((h, c) => { if (!c.p) h[c.key] = 1; return h; }, {}) });
  const years = []; for (let y = +today.slice(0, 4); y >= +today.slice(0, 4) - 6; y--) years.push(y);
  root.innerHTML = pageHead('Dispatch Reports', 'Analyse confirmed dispatches by date, customer, vehicle, destination and quantity.',
    '<button class="btn" id="dr-xlsx" type="button">' + icon('save') + 'Export Excel</button><button class="btn" id="dr-csv" type="button">' + icon('save') + 'Export CSV</button><button class="btn" id="dr-print" type="button">' + icon('print') + 'Print Report</button>') +
    '<div class="panel dr-fp"><div class="pb cn-period"><div class="seg" id="dr-tabs" role="tablist">' + DSR_MODES.map((m) => '<button role="tab" data-m="' + m[0] + '" class="' + (F.mode === m[0] ? 'on' : '') + '">' + m[1] + '</button>').join('') + '</div><div class="cn-nav dr-nav" id="dr-pick"></div><div class="cn-range" id="dr-range"></div><button class="btn sm po-ftog dr-ftog" id="dr-ftog" type="button" aria-expanded="true">Hide filters</button></div>' +
    '<div class="pb dr-fb" id="dr-fb" style="padding-top:0"><div class="toolbar cn-filters dr-frow" id="dr-f"></div></div></div><div id="dr-body" class="loading">Loading…</div>';
  const lst = (id, a) => '<datalist id="' + id + '">' + (a || []).map((x) => '<option value="' + esc(x) + '"></option>').join('') + '</datalist>';
  function drawPick() {
    const m = F.mode, pick = $('#dr-pick', root), nav = (m === 'daily' || m === 'weekly' || m === 'monthly');
    const body = m === 'daily' ? '<div class="f"><label for="dr-d">Date</label><input id="dr-d" type="date" value="' + esc(F.date) + '"></div>' : m === 'weekly' ? '<div class="f"><label for="dr-d">Any date in the week</label><input id="dr-d" type="date" value="' + esc(F.date) + '"></div>'
      : m === 'monthly' ? '<div class="f"><label for="dr-mo">Month</label>' + rmSel('id="dr-mo"', DSR_MONTHS.map((x, i) => [String(i + 1).padStart(2, '0'), x]), F.month.slice(5, 7), false) + '</div><div class="f"><label for="dr-yr">Year</label>' + rmSel('id="dr-yr"', years.map((y) => [String(y), String(y)]), F.month.slice(0, 4), false) + '</div>'
      : m === 'custom' ? '<div class="f"><label for="dr-a">From Date</label><input id="dr-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="dr-b">To Date</label><input id="dr-b" type="date" value="' + esc(F.end) + '"></div><div class="small pk-over cn-note" id="dr-err"></div>' : '<div class="small muted cn-note">Every dispatch since the start.</div>';
    pick.innerHTML = (nav ? '<button class="btn sm" id="dr-prev" type="button" aria-label="Previous period">‹ Previous</button>' : '') + body + (nav ? '<button class="btn sm" id="dr-next" type="button" aria-label="Next period">Next ›</button>' : '');
    $$('#dr-d, #dr-mo, #dr-yr, #dr-a, #dr-b', pick).forEach((x) => x.onchange = () => { if (x.id === 'dr-d') F.date = x.value || today; if (x.id === 'dr-mo' || x.id === 'dr-yr') F.month = $('#dr-yr', pick).value + '-' + $('#dr-mo', pick).value; if (x.id === 'dr-a') F.start = x.value; if (x.id === 'dr-b') F.end = x.value; F.tbl.page = 1; load(); });
    const step = (dir) => { if (m === 'daily') F.date = dsrShift(F.date, dir); else if (m === 'weekly') F.date = dsrShift(F.date, 7 * dir); else F.month = dsrMonShift(F.month, dir); F.tbl.page = 1; drawPick(); load(); };
    if (nav) { $('#dr-prev', pick).onclick = () => step(-1); $('#dr-next', pick).onclick = () => step(1); }
  }
  const FIELDS = [['dr-o', 'Sales Order ID', 'q_order'], ['dr-p', 'Party / Customer', 'q_party', 'dl-p'], ['dr-c', 'Deliver To / Consignee', 'q_consignee', 'dl-c'], ['dr-y', 'Delivery City', 'q_city', 'dl-y'], ['dr-v', 'Vehicle Number', 'q_vehicle', 'dl-v'], ['dr-t', 'Transporter', 'q_transporter', 'dl-t']];
  $('#dr-f', root).innerHTML = FIELDS.map((a) => '<div class="f"><label for="' + a[0] + '">' + a[1] + '</label><input id="' + a[0] + '" type="search" value="' + esc(F[a[2]]) + '" autocomplete="off"' + (a[3] ? ' list="' + a[3] + '"' : '') + '></div>').join('') +
    '<div class="f"><label for="dr-s">Dispatch Status</label>' + rmSel('id="dr-s"', [['Confirmed', 'Confirmed'], ['Cancelled', 'Cancelled']], F.status, false) + '</div><div class="f po-fb"><label>&nbsp;</label><span><button class="btn" id="dr-clear" type="button">Clear Filters</button><button class="btn primary" id="dr-apply" type="button">Apply Filters</button></span></div><span id="dr-dl"></span>';
  $$('#dr-tabs button', root).forEach((b) => b.onclick = () => { F.mode = b.dataset.m; $$('#dr-tabs button', root).forEach((x) => x.classList.toggle('on', x === b)); F.tbl.page = 1; drawPick(); load(); });
  const lo = () => { F.tbl.page = 1; load(); };
  FIELDS.forEach((a) => dspFilterChange(root, '#' + a[0], a[2], F, debounce(lo, 250)));
  dspFilterChange(root, '#dr-s', 'status', F, lo, 'onchange');
  const clear = () => { ['q_order', 'q_party', 'q_consignee', 'q_city', 'q_vehicle', 'q_transporter'].forEach((k) => { F[k] = ''; }); F.status = 'Confirmed'; FIELDS.forEach((a) => { $('#' + a[0], root).value = ''; }); $('#dr-s', root).value = 'Confirmed'; lo(); };
  $('#dr-clear', root).onclick = clear; $('#dr-apply', root).onclick = lo;
  $('#dr-ftog', root).onclick = () => { const b = $('#dr-fb', root), h = b.hidden = !b.hidden; $('#dr-ftog', root).textContent = h ? 'Show filters' : 'Hide filters'; $('#dr-ftog', root).setAttribute('aria-expanded', String(!h)); };
  if (window.innerWidth <= 700) { $('#dr-fb', root).hidden = true; $('#dr-ftog', root).textContent = 'Show filters'; $('#dr-ftog', root).setAttribute('aria-expanded', 'false'); }
  const params = () => ({ mode: F.mode, date: F.date, month: F.month, start: F.start, end: F.end, q_order: F.q_order, q_party: F.q_party, q_consignee: F.q_consignee, q_city: F.q_city, q_vehicle: F.q_vehicle, q_transporter: F.q_transporter, status: F.status });
  async function load() {
    const mine = ++seq, body = $('#dr-body', root), er = $('#dr-err', root); if (er) er.textContent = '';
    if (F.mode === 'custom') { if (!F.start || !F.end) { if (er) er.textContent = 'Enter both dates.'; return; } if (F.start > F.end) { if (er) er.textContent = 'The From Date cannot be later than the To Date.'; return; } }
    let d; try { d = await api('disp.rpt', params()); } catch (e) { if (mine === seq && root.isConnected) { body.className = ''; body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; } return; }
    if (mine !== seq || !root.isConnected) return; F.data = d; body.className = ''; const o = d.options; $('#dr-dl', root).innerHTML = lst('dl-p', o.parties) + lst('dl-c', o.consignees) + lst('dl-y', o.cities) + lst('dl-v', o.vehicles) + lst('dl-t', o.transporters); draw(d);
  }
  const rangeText = (p) => (p.mode === 'all' ? 'All dispatches' : p.start === p.end ? fmtDate(p.start) : fmtDate(p.start) + ' – ' + fmtDate(p.end));
  const filtered = () => !!(F.q_order || F.q_party || F.q_consignee || F.q_city || F.q_vehicle || F.q_transporter || F.status !== 'Confirmed');
  function draw(d) {
    const k = d.kpi, p = d.period, body = $('#dr-body', root);
    $('#dr-range', root).innerHTML = '<b>' + esc(DSR_MODES.filter((m) => m[0] === p.mode)[0][1]) + '</b><div class="small muted" id="dr-rt">' + esc(rangeText(p)) + ' · ' + k.dispatches + ' dispatch' + (k.dispatches === 1 ? '' : 'es') + ' · by dispatch date</div>';
    body.innerHTML = '<div class="kgrid dr-k7" id="dr-kpis">' + pkoCard('Total Dispatches', pkInt(k.dispatches), 'dispatches') + pkoCard('Total Dispatched Pads', pkInt(k.pads), 'pcs') + pkoCard('Total Outboxes', pkInt(k.outboxes), 'cartons') + pkoCard('Total Pad CBM', DSR_N2(k.pad_cbm), 'CBM', 'Pad volume') + pkoCard('Total Outbox CBM', DSR_N2(k.outbox_cbm), 'CBM', 'Shipping volume') + pkoCard('Total Vehicles Used', pkInt(k.vehicles), 'vehicles', 'Distinct vehicle numbers') + pkoCard('Total Orders Dispatched', pkInt(k.orders), 'orders', 'Distinct Sales Orders') + '</div>' +
      '<div class="dd-two dr-two" id="dr-an"></div>' +
      '<div class="panel dd-pp"><div class="ph"><h3>Detailed Dispatch Report</h3><span class="dd-ph2"><span class="seg" id="dr-vseg" role="tablist"><button role="tab" data-v="lines" class="' + (F.view === 'lines' ? 'on' : '') + '">Pad-size rows</button><button role="tab" data-v="dispatch" class="' + (F.view === 'dispatch' ? 'on' : '') + '">One row per dispatch</button></span><span class="muted small" id="dr-cnt"></span><span id="dr-cols"></span></span></div><div class="pb cut-reg" id="dr-reg"></div></div>';
    drawAn(d); $$('#dr-vseg button', root).forEach((b) => b.onclick = () => { F.view = b.dataset.v; F.tbl.page = 1; F.tbl.sort = 'dispatch_date'; F.tbl.dir = 'desc'; draw(d); });
    if (F.view === 'lines') colsCtl($('#dr-cols', root), DSR_COLS.map((c) => ({ key: c.key, label: c.label })), F.hidden, () => drawReg(d)); else $('#dr-cols', root).innerHTML = '';
    drawReg(d);
  }
  function drawAn(d) {
    const m = F.tmetric, t = dsrTrend(d, m), md = DSR_METRICS.filter((x) => x[0] === m)[0], items = dsrBreakItems(d, F.bkind), total = items.reduce((a, x) => a + x.n, 0), bn = DSR_BREAK.filter((x) => x[0] === F.bkind)[0][1];
    $('#dr-an', root).innerHTML = '<div class="panel dd-p"><div class="ph"><h3>Dispatch Trend</h3><span class="dd-ph2"><label class="sr-only" for="dr-metric">Metric</label>' + rmSel('id="dr-metric"', DSR_METRICS.map((x) => [x[0], x[1]]), m, false) + '</span></div><div class="pb" id="dr-trend">' + dsrBars(t, m) + '</div></div>' +
      '<div class="panel dd-p"><div class="ph"><h3>Dispatch Breakdown <span class="small muted">· dispatch entries by ' + esc(bn.toLowerCase()) + '</span></h3><span class="dd-ph2"><label class="sr-only" for="dr-bk">Group by</label>' + rmSel('id="dr-bk"', DSR_BREAK.map((x) => [x[0], x[1]]), F.bkind, false) + '</span></div><div class="pb" id="dr-break">' +
      (total ? '<div class="dc-st">' + dsrDonut(items, total) + '<ul class="dc-leg">' + items.map((x, i) => '<li><i class="dc-sw dc-c' + (i + 1) + '"></i><span>' + esc(x.name) + '</span><b>' + pkInt(x.n) + '</b><small>(' + (x.n * 100 / total).toFixed(2) + '%)</small></li>').join('') + '</ul></div><div class="small muted pk-unit">Counts are dispatch entries, not Sales Orders' + (F.bkind === 'status' ? '. Shows both statuses regardless of the Status filter.' : '.') + '</div>' : '<div class="dd-empty">No dispatch was recorded for these dates and filters, so nothing is charted.</div>') + '</div></div>';
    $('#dr-metric', root).onchange = (e) => { F.tmetric = e.target.value; drawAn(d); }; $('#dr-bk', root).onchange = (e) => { F.bkind = e.target.value; drawAn(d); };
  }
  function drawReg(d) {
    const box = $('#dr-reg', root), rows = F.view === 'dispatch' ? d.heads : d.rows, cols = dsrShown(F.hidden, F.view);
    $('#dr-cnt', root).textContent = F.view === 'dispatch' ? rows.length + ' dispatch' + (rows.length === 1 ? '' : 'es') + ' · each counted once' : rows.length + ' line' + (rows.length === 1 ? '' : 's') + ' · one row per pad size per dispatch';
    if (!rows.length) { box.innerHTML = '<div class="dd-empty"><b>No dispatch was recorded for these dates and filters.</b><div class="muted">Try changing the date range or clearing your filters.</div><div><button class="btn" id="dr-clear2" type="button">Clear Filters</button></div></div>'; $('#dr-clear2', root).onclick = clear; return; }
    const tot = dsrTotals(cols, rows), foot = {}; cols.forEach((c) => { if (c.sum) foot[c.key] = c.n === 'cbm' ? DSR_N2(tot[c.key]) : pkInt(tot[c.key]); });
    ddTable(box, cols.map((c) => Object.assign({}, c)), rows, F.tbl, () => drawReg(d), '', foot); dspBind(box, 'data-dv', (id) => dspView(id, load));
  }
  drawPick(); $('#dr-csv', root).onclick = () => F.data && dsrCsv(F.data, F.hidden, F.view); $('#dr-xlsx', root).onclick = () => F.data && dsrXlsx(F.data, F.hidden, F.view); $('#dr-print', root).onclick = () => F.data && dsrPrint(F.data, F.hidden, F.view);
  load();
}
