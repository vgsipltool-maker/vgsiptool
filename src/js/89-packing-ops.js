'use strict';
/* ---------- Packing Department, Phase 2: Order Wise Packing Status, Dispatch Readiness, Packing Report ----------
   Everything on these pages is DERIVED by the backend from saved packing entries, Sales orders and dispatch links. Nothing is typed in here except
   the readiness decision (Ready for Dispatch / On Hold with a reason) and the report filters. Reuses the shell, drawer, table, KPI-card and filter patterns of the earlier modules. */
Object.assign(RM_ACT, { PAK_READY: 'Marked Ready for Dispatch', PAK_HOLD: 'Put On Hold', PAK_CANCEL: 'Packing entry cancelled', PAK_DISPATCH: 'Cartons dispatched', PAK_DISPATCH_REVERSE: 'Dispatch reversed' });
const PKO = { ord: { q_order: '', q_party: '', q_model: '', status: '', start: '', end: '', sort: 'order_date', dir: 'desc', page: 1, per: 10, view: 'order', open: {} }, rdy: { q_order: '', q_party: '', q_entry: '', status: '', start: '', end: '', view: 'active', sort: 'last_packed', dir: 'desc', page: 1, per: 10, open: {}, known: {} } };
const PKR = { mode: 'daily', date: '', month: '', start: '', end: '', source_type: '', q: '', party: '', model: '', rq: '', group_by: 'date', metric: 'pads', tbl: { sort: 'packing_date', dir: 'desc' }, data: null, hidden: null, opts: null };

(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  const deny = () => (pg.innerHTML = pageHead('Packing Department', '') + '<div class="banner warn">Your role cannot open the Packing Department.</div>');
  if (h === 'pack/orders') return { nav: 'pack/orders', crumb: 'Packing Department › Order Wise Packing Status', run: () => (can('pack.orders') ? pageOrderStatus(pg) : deny()) };
  if (h === 'pack/ready') return { nav: 'pack/ready', crumb: 'Packing Department › Dispatch Readiness', run: () => (can('pack.ready.list') ? pageReadiness(pg) : deny()) };
  if (h === 'pack/report') return { nav: 'pack/report', crumb: 'Packing Department › Packing Report', run: () => (can('pack.rpt') ? pageReport(pg) : deny()) };
  return null;
});

/* ---------------------------------------------------------------- small shared pieces ---------------------------------------------------------------- */
const pkoPillClass = { 'Packed': '', 'Ready for Dispatch': 'ok', 'On Hold': 'warn', 'Partially Dispatched': 's-prod', 'Fully Dispatched': 's-disp', 'Cancelled': 's-cancel', 'Not Started': '', 'Partially Packed': 's-part', 'Fully Packed': 'ok' };
const pkoPill = (s) => '<span class="pill ' + (pkoPillClass[s] || '') + '">' + esc(s) + '</span>';
const pkoBar = (p) => '<div class="pk-prog" title="' + p + '%"><div class="pk-prog-bar" role="img" aria-label="' + p + ' percent packed"><i style="width:' + Math.max(0, Math.min(100, p)) + '%"></i></div><span>' + (Math.round(p * 10) / 10) + '%</span></div>';
const pkoCard = (label, v, unit, note) => '<div class="kcard"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div><small class="muted">' + (note || '&nbsp;') + '</small></div>';
const pkoDims = (r) => pkQ(r.length_mm) + ' × ' + pkQ(r.width_mm) + ' × ' + pkQ(r.thickness_mm);
const pkoBox = (r) => pkQ(r.outbox_length_mm) + ' × ' + pkQ(r.outbox_width_mm) + ' × ' + pkQ(r.outbox_height_mm);
const pkoEntryLinks = (ids) => (ids && ids.length ? ids.map((i) => '<a href="#" class="lnk mono" data-pkview="' + esc(i) + '">' + esc(i) + '</a>').join(', ') : '<span class="muted">—</span>');
function pkoBindView(root) { $$('[data-pkview]', root).forEach((a) => a.onclick = (e) => { e.preventDefault(); pkView(a.dataset.pkview); }); }
function pkoFilterBar(el, fields) { el.innerHTML = fields.join(''); }
/** One modal that asks for a reason, then runs `run(reason)`; shows the server's message inside the dialog if it refuses. */
function pkReason(title, intro, okLabel, danger, run) {
  const m = openModal('<div class="dialog-h"><h2>' + esc(title) + '</h2></div><div class="dialog-b"><div class="small muted">' + intro + '</div><div class="banner crit" id="pr-err" hidden></div>' + fld('Reason', 'reason', '', { type: 'textarea', req: 1, max: 300, rows: 3 }) +
    '</div><div class="dialog-f"><button class="btn" data-close>Not now</button><button class="btn ' + (danger ? 'danger solid' : 'primary') + '" id="pr-ok">' + esc(okLabel) + '</button></div>', { locked: true });
  $$('[data-close]', m.el).forEach((b) => b.onclick = m.close); setTimeout(() => { const t = $('[data-f="reason"]', m.el); if (t) t.focus(); }, 30);
  $('#pr-ok', m.el).onclick = async () => {
    const btn = $('#pr-ok', m.el), er = $('#pr-err', m.el), reason = val(m.el, 'reason').trim(); btn.disabled = true; er.hidden = true;
    if (reason.length < 3) { btn.disabled = false; er.hidden = false; er.textContent = 'Enter the reason, at least 3 characters.'; return; }
    try { await run(reason); m.close(); } catch (e) { btn.disabled = false; er.hidden = false; er.textContent = e.details && e.details[0] ? e.details[0].message : e.message; }
  };
}

/* ====================================================== Order-Wise Packing Status ====================================================== */
const poSvg = (d) => '<svg class="po-i" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
const PO_I = {
  orders: poSvg('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>'),
  full: poSvg('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5L12 12l8-4.5M12 12v9"/>'),
  part: poSvg('<path d="M12 4l9 4-9 4-9-4z"/><path d="M3 12l9 4 9-4M3 16l9 4 9-4"/>'),
  pend: poSvg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  eye: poSvg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  doc: poSvg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>'),
  list: poSvg('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
  pack: poSvg('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 9v6M9 12h6"/>'),
  filter: poSvg('<path d="M4 5h16l-6 8v6l-4-2v-4z"/>'),
};
const poBar = (p) => '<div class="pk-prog" title="' + p.toFixed(2) + '%"><div class="pk-prog-bar" role="img" aria-label="' + p.toFixed(2) + ' percent packed"><i style="width:' + Math.max(0, Math.min(100, p)) + '%"></i></div><span>' + p.toFixed(2) + '%</span></div>';
const poRing = (p) => { const r = 20, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, p)); return '<svg class="po-ring" viewBox="0 0 52 52" role="img" aria-label="' + v.toFixed(2) + ' percent"><circle cx="26" cy="26" r="' + r + '" class="po-ring-bg"/><circle cx="26" cy="26" r="' + r + '" class="po-ring-fg" stroke-dasharray="' + (c * v / 100).toFixed(2) + ' ' + c.toFixed(2) + '" transform="rotate(-90 26 26)"/></svg>'; };
const poFilt = (F) => !!(F.q_order || F.q_party || F.q_model || F.start || F.end);
const poKard = (cls, icon, label, v, unit, note) => '<div class="kcard po-kc ' + cls + '"><span class="po-ic">' + icon + '</span><div class="po-kb"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div><small class="muted">' + (note || '&nbsp;') + '</small></div></div>';
/** Spec rows of the orders in view, with the order columns beside them (Size View, CSV and the Excel detail sheet). */
const poSpecRows = (rows) => { const out = []; rows.forEach((o) => o.lines_detail.forEach((l) => out.push(Object.assign({ order_id: o.order_id, order_date: o.order_date, party_name: o.party_name, order_status: o.status }, l)))); return out; };
const PO_SPEC_HEAD = ['Sales Order ID', 'Order Date', 'Customer / Party', 'Row', 'Cooler Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Distributor (mm)', 'Resin', 'Flute', 'Ordered Pieces', 'Packed Pieces', 'Pending Pieces', 'Packing Progress %', 'Packing Status', 'Packing Entries'];
const poSpecCells = (l) => [l.order_id, l.order_date, l.party_name, l.row_no, l.model_name, l.component, l.length_mm, l.width_mm, l.thickness_mm, l.distributor_mm, l.resin, l.flute, l.ordered_pcs, l.packed_pcs, l.pending_pcs, l.progress, l.status, (l.entry_ids || []).join(', ')];
const poStamp = () => (window.rcnToday ? rcnToday() : new Date().toISOString().slice(0, 10));
function poExport(d, kind) {
  const rows = d.rows, name = 'order-wise-packing-status-' + poStamp(), specs = poSpecRows(rows);
  if (kind === 'csv') { prrCsv(name, [PO_SPEC_HEAD].concat(specs.map(poSpecCells))); return; }
  const H = (a) => a.map((v) => ({ v, s: 1 })), N = (v) => ({ v, s: 3 }), P = (v) => ({ v, s: 5 });
  const sum = [H(['Sales Order ID', 'Order Date', 'Customer / Party', 'Model(s)', 'Ordered Pieces', 'Packed Pieces', 'Pending Pieces', 'Packing Progress %', 'Packing Status'])].concat(rows.map((o) => [o.order_id, o.order_date, o.party_name, o.models, N(o.ordered_pcs), N(o.packed_pcs), N(o.pending_pcs), P(o.progress), o.status]));
  const det = [H(PO_SPEC_HEAD)].concat(specs.map((l) => { const c = poSpecCells(l); [12, 13, 14].forEach((i) => { c[i] = N(c[i]); }); c[15] = P(c[15]); [6, 7, 8, 9].forEach((i) => { if (typeof c[i] === 'number') c[i] = { v: c[i], s: 5 }; }); return c; }));
  fgsXlsx(name, [{ name: 'Order-Wise Summary', rows: sum, widths: [20, 13, 28, 26, 14, 14, 14, 16, 18] }, { name: 'Pad-Size Details', rows: det, widths: [20, 13, 28, 6, 18, 10, 12, 12, 14, 15, 14, 8, 14, 14, 14, 16, 18, 36] }]);
}
/** A plain, real PDF (A4 landscape, Helvetica): the KPI line, the active filters and the order register for the current filters. No library needed. */
function poPdfBytes(d, F) {
  const PW = 842, PH = 595, M = 36, LH = 15, rows = d.rows, k = d.kpi, filt = [];
  const enc = (t) => String(t == null ? '' : t).replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/·/g, '.').replace(/[^\x20-\x7e]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const cut = (t, n) => { t = String(t == null ? '' : t); return t.length > n ? t.slice(0, n - 1) + '.' : t; };
  if (F.q_order) filt.push('Order ID: ' + F.q_order); if (F.q_party) filt.push('Customer: ' + F.q_party); if (F.q_model) filt.push('Model: ' + F.q_model); if (F.status) filt.push('Status: ' + F.status); if (F.start) filt.push('From: ' + F.start); if (F.end) filt.push('To: ' + F.end);
  const cols = [['Sales Order ID', 0, 'l'], ['Order Date', 112, 'l'], ['Customer / Party', 182, 'l'], ['Model(s)', 322, 'l'], ['Ordered', 0, 'r', 528], ['Packed', 0, 'r', 590], ['Pending', 0, 'r', 652], ['Progress', 0, 'r', 710], ['Status', 726, 'l']];
  const fmtI = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const per = Math.floor((PH - 2 * M - 120) / LH), pages = Math.max(1, Math.ceil(rows.length / per)), streams = [];
  for (let pg = 0; pg < pages; pg++) {
    let y = PH - M, s = '';
    const T = (x, yy, size, bold, t, right) => { const w = String(t).length * 0.52 * size; s += 'BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + (right ? (x - w).toFixed(1) : x) + ' ' + yy + ' Td (' + enc(t) + ') Tj ET\n'; };
    if (pg === 0) {
      T(M, y - 14, 16, 1, 'Order-Wise Packing Status'); y -= 32; T(M, y, 9, 0, 'Generated ' + poStamp() + '   |   ' + (poFilt(F) ? 'Filtered view' : 'All applicable (non-cancelled) Sales Orders') + (filt.length ? '   |   ' + filt.join(', ') : '')); y -= 20;
      T(M, y, 10, 1, 'Orders ' + fmtI(k.orders) + '   Fully Packed ' + fmtI(k.fully) + '   Partially Packed ' + fmtI(k.partial) + '   Not Started ' + fmtI(k.not_started) + '   Ordered ' + fmtI(k.ordered_pcs) + ' pcs   Pending ' + fmtI(k.pending_pcs) + ' pcs   Progress ' + k.progress.toFixed(2) + '%'); y -= 22;
    } else y -= 8;
    s += '0.85 0.93 0.94 rg ' + M + ' ' + (y - 4) + ' ' + (PW - 2 * M) + ' 16 re f 0 g\n';
    cols.forEach((c) => { c[2] === 'r' ? T(M + c[3], y, 8.5, 1, c[0], 1) : T(M + c[1], y, 8.5, 1, c[0]); }); y -= LH + 2;
    rows.slice(pg * per, (pg + 1) * per).forEach((o) => {
      const v = [o.order_id, fmtDate(o.order_date), cut(o.party_name, 26), cut(o.models, 28), fmtI(o.ordered_pcs), fmtI(o.packed_pcs), fmtI(o.pending_pcs), o.progress.toFixed(2) + '%', o.status];
      cols.forEach((c, i) => { c[2] === 'r' ? T(M + c[3], y, 8.5, 0, v[i], 1) : T(M + c[1], y, 8.5, 0, v[i]); });
      s += '0.8 g ' + M + ' ' + (y - 4) + ' m ' + (PW - M) + ' ' + (y - 4) + ' l S 0 g\n'; y -= LH;
    });
    T(PW - M, M - 14, 8, 0, 'Page ' + (pg + 1) + ' of ' + pages, 1); streams.push(s);
  }
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'], kids = [];
  streams.forEach((s, i) => { const pn = 5 + i * 2; kids.push(pn + ' 0 R'); objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (pn + 1) + ' 0 R >>'); objs.push('<< /Length ' + s.length + ' >>\nstream\n' + s + 'endstream'); });
  objs[1] = '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + kids.length + ' >>';
  let out = '%PDF-1.4\n'; const off = []; objs.forEach((o, i) => { off.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const xr = out.length; out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + off.map((x) => String(x).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xr + '\n%%EOF';
  return out;
}
function poPdf(d, F) {
  if (window.__PREVIEW) { toast('PDF download is switched off in the preview. It works in the deployed app; Export CSV copies the data to the clipboard here.', 'err'); return; }
  const bytes = poPdfBytes(d, F), u8 = new Uint8Array(bytes.length); for (let i = 0; i < bytes.length; i++) u8[i] = bytes.charCodeAt(i) & 255;
  const url = URL.createObjectURL(new Blob([u8], { type: 'application/pdf' })), a = document.createElement('a'); a.href = url; a.download = 'order-wise-packing-summary-' + poStamp() + '.pdf'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function pageOrderStatus(root) {
  const F = PKO.ord; let seq = 0, data = null;
  Object.assign(F, { sort: F.sort || 'order_date', dir: F.dir || 'desc', page: F.page || 1, per: F.per || 10, view: F.view || 'order', open: F.open || {}, openSpec: F.openSpec || {}, q_model: F.q_model || '', known: F.known || { p: {}, m: {} } });
  const acts = '<button class="btn" id="po-xls">Export Excel</button><button class="btn" id="po-csv">Export CSV</button><button class="btn" id="po-pdf" title="A one-to-few page PDF of the orders in view (current filters)">Download PDF Summary</button><button class="btn" id="po-refresh">Refresh</button>';
  root.innerHTML = pageHead('Order-Wise Packing Status', 'Track packing progress across Sales Orders, including individual pad specifications and pending quantities.', acts).replace('class="page-head"', 'class="page-head po-head"') +
    '<div id="po-kpis" class="loading">Loading…</div><div class="po-scope small muted" id="po-scope"></div>' +
    '<div class="panel po-fp"><div class="po-fh"><span class="po-ft">' + PO_I.filter + ' Filters</span><button class="btn sm po-ftog" id="po-ftog" aria-expanded="true">Hide filters</button></div><div class="po-fbody" id="po-fb"><div class="po-frow" id="po-f"></div><div class="small muted cn-note" id="pf-err"></div></div></div>' +
    '<div class="panel po-reg-p"><div class="ph po-rh"><h3 id="po-title">Sales Orders</h3><span class="po-chip" id="po-count"></span><span class="grow"></span><div class="seg" role="group" aria-label="View"><button class="seg-b" id="po-vo" type="button">Order View</button><button class="seg-b" id="po-vs" type="button">Size View</button></div>' +
    '<button class="btn sm" id="po-ea">Expand All</button><button class="btn sm" id="po-ca">Collapse All</button></div><div class="pb" id="po-reg"></div></div>';
  const optList = (id, o) => '<datalist id="' + id + '">' + Object.keys(o).sort().map((x) => '<option value="' + esc(x) + '">').join('') + '</datalist>';
  $('#po-f', root).innerHTML = '<div class="f"><label for="pf-o">Sales Order ID</label><input id="pf-o" type="search" placeholder="e.g. VGS-SO-2026-0012" value="' + esc(F.q_order) + '" autocomplete="off"></div>' +
    '<div class="f"><label for="pf-p">Customer / Party</label><input id="pf-p" type="search" list="pf-pl" placeholder="All customers" value="' + esc(F.q_party) + '" autocomplete="off"><span id="pf-pls">' + optList('pf-pl', F.known.p) + '</span></div>' +
    '<div class="f"><label for="pf-m">Model</label><input id="pf-m" type="search" list="pf-ml" placeholder="All models" value="' + esc(F.q_model) + '" autocomplete="off"><span id="pf-mls">' + optList('pf-ml', F.known.m) + '</span></div>' +
    '<div class="f"><label for="pf-s">Packing Status</label>' + rmSel('id="pf-s"', ['Not Started', 'Partially Packed', 'Fully Packed'].map((x) => [x, x]), F.status, 'All statuses') + '</div>' +
    '<div class="f"><label for="pf-a">Order Date From</label><input id="pf-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="pf-b">Order Date To</label><input id="pf-b" type="date" value="' + esc(F.end) + '"></div>' +
    '<div class="f po-fb"><label>&nbsp;</label><span><button class="btn" id="pf-clear" type="button">Clear Filters</button><button class="btn primary" id="pf-apply" type="button">Apply Filters</button></span></div>';
  const inView = () => (data ? data.rows : []);
  async function load() {
    const mine = ++seq, err = $('#pf-err', root); err.textContent = '';
    if (F.start && F.end && F.start > F.end) { err.textContent = 'The From date cannot be later than the To date.'; return; }
    let d; try { d = await api('pack.orders', { q_order: F.q_order, q_party: F.q_party, q_model: F.q_model, status: F.status, start: F.start, end: F.end }); } catch (e) { if (mine === seq && root.contains(err)) { $('#po-kpis', root).className = ''; $('#po-kpis', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; } return; }
    if (mine !== seq || !root.contains(err)) return; data = d;
    d.rows.forEach((o) => { F.known.p[o.party_name] = 1; (o.models || '').split(', ').forEach((m) => { if (m) F.known.m[m] = 1; }); });
    $('#pf-pls', root).innerHTML = optList('pf-pl', F.known.p); $('#pf-mls', root).innerHTML = optList('pf-ml', F.known.m); draw();
  }
  function draw() {
    const d = data, k = d.kpi, f = poFilt(F); $('#po-kpis', root).className = '';
    $('#po-scope', root).textContent = f ? 'Cards show the filtered view (Sales Order, Customer, Model and Order Date filters).' + (F.status ? ' They ignore the Packing Status filter so the whole picture stays visible.' : '') : 'Cards show all applicable (non-cancelled) Sales Orders.' + (F.status ? ' They ignore the Packing Status filter.' : '');
    const sc = f ? 'In filtered view' : 'All applicable orders';
    $('#po-kpis', root).innerHTML = '<div class="kgrid po-k5">' + poKard('po-k1', PO_I.orders, 'Total Sales Orders', pkInt(k.orders), 'orders', sc) + poKard('po-k2', PO_I.full, 'Fully Packed Orders', pkInt(k.fully), 'orders', 'Every pad size complete') + poKard('po-k3', PO_I.part, 'Partially Packed Orders', pkInt(k.partial), 'orders', pkInt(k.not_started) + ' not started') +
      poKard('po-k4', PO_I.pend, 'Pending Pads', pkInt(k.pending_pcs), 'pcs', 'of ' + pkInt(k.ordered_pcs) + ' ordered') + '<div class="kcard po-kc po-k5c po-kring"><div class="po-kb"><span class="dl">Overall Packing Progress</span><div class="dq"><b>' + k.progress.toFixed(2) + '</b> <span>%</span></div><small class="muted">' + pkInt(k.ordered_pcs - k.pending_pcs) + ' of ' + pkInt(k.ordered_pcs) + ' pcs</small></div>' + poRing(k.progress) + '</div></div>';
    $('#po-vo', root).classList.toggle('on', F.view === 'order'); $('#po-vs', root).classList.toggle('on', F.view === 'size'); $('#po-ea', root).hidden = $('#po-ca', root).hidden = F.view !== 'order';
    const rows = d.rows; $('#po-title', root).textContent = (F.view === 'order' ? 'Sales Orders' : 'Pad Sizes') + ' (' + (F.view === 'order' ? rows.length : poSpecRows(rows).length) + ')'; $('#po-count', root).textContent = rows.length + ' order' + (rows.length === 1 ? '' : 's') + ' found';
    ['po-xls', 'po-csv', 'po-pdf'].forEach((i) => { $('#' + i, root).disabled = !rows.length; });
    const box = $('#po-reg', root);
    if (!rows.length) { box.innerHTML = f || F.status ? '<div class="empty"><b>No matching orders found</b><div class="small muted">Nothing matches the current filters.</div><button class="btn" id="po-e-clear">Clear Filters</button></div>' : '<div class="empty"><b>There are no Sales Orders yet</b><div class="small muted">Orders appear here as soon as they are created.</div><a class="btn primary" href="#sales/new">Go to New Sales Entry</a></div>'; const c = $('#po-e-clear', box); if (c) c.onclick = clear; return; }
    box.innerHTML = F.view === 'order' ? orderTable(rows) : sizeTable(rows); bindReg(box);
  }
  const sorter = (key, num) => (a, b) => { const x = a[key], y = b[key]; return ((num ? x - y : String(x).localeCompare(String(y))) * (F.dir === 'desc' ? -1 : 1)) || b.order_id.localeCompare(a.order_id); };
  const th = (key, label, num, sortable) => '<th class="' + (num ? 'num ' : '') + (sortable ? 'sortable' : '') + '"' + (sortable ? ' data-sort="' + key + '" aria-sort="' + (F.sort === key ? (F.dir === 'desc' ? 'descending' : 'ascending') : 'none') + '"' : '') + '>' + esc(label) + (F.sort === key ? (F.dir === 'desc' ? ' ▾' : ' ▴') : '') + '</th>';
  function pager(n) {
    const pages = Math.max(1, Math.ceil(n / F.per)); F.page = Math.min(Math.max(1, F.page), pages);
    return '<div class="pager pg-compact"><span class="pg-info">Showing ' + (n ? (F.page - 1) * F.per + 1 : 0) + ' – ' + Math.min(F.page * F.per, n) + ' of ' + n + (F.view === 'order' ? ' orders' : ' pad sizes') + '</span><span class="grow"></span><label class="pg-per">Rows per page <select id="po-per">' + [10, 25, 50, 100].map((x) => '<option' + (x === F.per ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
      '<button class="btn sm" data-pg="-1"' + (F.page <= 1 ? ' disabled' : '') + ' aria-label="Previous page">‹</button><span class="pg-cur">' + F.page + '</span><button class="btn sm" data-pg="1"' + (F.page >= pages ? ' disabled' : '') + ' aria-label="Next page">›</button></div>';
  }
  const ib = (attr, icon, label) => '<button class="po-ib" ' + attr + ' title="' + label + '" aria-label="' + label + '">' + icon + '<span class="sr-only">' + label.split(' ')[0].replace(':', '') + '</span></button>';
  function orderTable(rows) {
    const num = { ordered_pcs: 1, packed_pcs: 1, pending_pcs: 1, progress: 1 }, list = rows.slice().sort(sorter(F.sort, num[F.sort])), view = list.slice((F.page - 1) * F.per, F.page * F.per);
    const body = view.map((o) => {
      const open = !!F.open[o.order_id], sub = open ? '<tr class="po-x"><td colspan="11">' + detail(o) + '</td></tr>' : '';
      return '<tr class="po-r' + (open ? ' open' : '') + '"><td class="po-c"><button class="po-tg" data-tg="' + esc(o.order_id) + '" aria-expanded="' + open + '" aria-label="' + (open ? 'Collapse ' : 'Expand ') + esc(o.order_id) + '">' + (open ? '▾' : '▸') + '</button></td>' +
        '<td data-label="Sales Order ID" class="po-id"><a class="lnk mono" href="#order/' + esc(o.order_id) + '">' + esc(o.order_id) + '</a></td><td data-label="Order Date" class="po-nw">' + esc(fmtDate(o.order_date)) + '</td><td data-label="Customer / Party">' + esc(o.party_name) + '</td><td data-label="Model(s)">' + (o.models ? o.models.split(', ').map((m) => '<span class="po-nw">' + esc(m) + '</span>').join(', ') : '<span class="muted">—</span>') + '</td>' +
        '<td class="num" data-label="Ordered (pcs)" title="Ordered pieces">' + pkInt(o.ordered_pcs) + '</td><td class="num" data-label="Packed (pcs)">' + pkInt(o.packed_pcs) + '</td><td class="num" data-label="Pending (pcs)"><b>' + pkInt(o.pending_pcs) + '</b></td><td data-label="Packing Progress">' + poBar(o.progress) + '</td><td data-label="Packing Status" class="po-nw">' + pkoPill(o.status) + '</td>' +
        '<td class="po-act" data-label="Actions"><a class="po-ib" href="#order/' + esc(o.order_id) + '" title="View Order" aria-label="View Order ' + esc(o.order_id) + '">' + PO_I.eye + '<span class="sr-only">View Order</span></a>' + ib('data-pd="' + esc(o.order_id) + '"', PO_I.doc, 'Details: view packing details') + ib('data-pe="' + esc(o.order_id) + '"', PO_I.list, 'Entries: open related packing entries') +
        (can('pack.save') && o.status !== 'Fully Packed' ? '<a class="po-ib" href="#pack/entry/so/' + esc(o.order_id) + '" title="Pack: open Daily Packing Entry with this order selected" aria-label="Pack ' + esc(o.order_id) + '">' + PO_I.pack + '<span class="sr-only">Pack</span></a>' : '') + '</td></tr>' + sub;
    }).join('');
    return '<div class="po-unit small muted">Quantities are in pieces (pcs).</div><div class="tbl-wrap po-wrap"><table class="t po-t"><thead><tr><th class="po-c"><span class="sr-only">Expand</span></th>' + th('order_id', 'Sales Order ID', 0, 1) + th('order_date', 'Order Date', 0, 1) + th('party_name', 'Customer / Party', 0, 1) + th('models', 'Model(s)') + th('ordered_pcs', 'Ordered', 1, 1) + th('packed_pcs', 'Packed', 1, 1) + th('pending_pcs', 'Pending', 1, 1) + th('progress', 'Packing Progress', 0, 1) + th('status', 'Packing Status') + '<th>Actions</th></tr></thead><tbody>' + body + '</tbody></table></div>' + pager(rows.length);
  }
  function detail(o) {
    const chips = '<span class="po-chip">Total Ordered: ' + pkInt(o.ordered_pcs) + ' pcs</span><span class="po-chip">Packed: ' + pkInt(o.packed_pcs) + ' pcs</span><span class="po-chip">Pending: ' + pkInt(o.pending_pcs) + ' pcs</span><span class="po-chip">Progress: ' + o.progress.toFixed(2) + '%</span>';
    return '<div class="po-d"><div class="po-dh"><b>SO: ' + esc(o.order_id) + ' – Pad Size Wise Packing Details</b><span class="grow"></span>' + chips + '</div>' + specTable(o.lines_detail.map((l) => Object.assign({ order_id: o.order_id }, l)), false) + '</div>';
  }
  const contrib = (l, cs) => '<tr class="po-cx"><td colspan="' + cs + '"><div class="po-cd"><b>Packing entries for this pad size</b>' + (l.contrib && l.contrib.length ? '<div class="tbl-wrap"><table class="t po-ct"><thead><tr><th>Packing Entry ID</th><th>Packing Date</th><th class="num">Packed (pcs)</th><th>Outbox Details</th><th>Status</th><th>Related Source ID</th></tr></thead><tbody>' + l.contrib.map((c) => '<tr><td>' + pkoEntryLinks([c.entry_id]) + '</td><td class="po-nw">' + esc(fmtDate(c.packing_date)) + '</td><td class="num">' + pkInt(c.packed_pcs) + '</td><td>' + (c.outboxes ? pkInt(c.outboxes) + ' outbox' + (c.outboxes === 1 ? '' : 'es') + (c.outbox ? ' · ' + esc(c.outbox) + ' mm' : '') : '<span class="muted">—</span>') + '</td><td>' + pkoPill(c.status) + '</td><td class="mono">' + esc(c.source_id) + '</td></tr>').join('') + '</tbody></table></div><div class="small muted">Open an entry ID for its full history.</div>' : '<div class="small muted">Nothing has been packed for this pad size yet.</div>') + '</div></td></tr>';
  function specTable(l, withOrder) {
    const cs = 12 + (withOrder ? 2 : 0);
    return '<div class="tbl-wrap"><table class="t po-t po-st"><thead><tr><th class="num">#</th>' + (withOrder ? '<th>Sales Order ID</th><th>Customer / Party</th>' : '') + '<th>Cooler Model</th><th>Pad Type</th><th>Size (L × W × T mm)</th><th class="num">Distributor (mm)</th><th>Resin</th><th>Flute</th><th class="num">Ordered (pcs)</th><th class="num">Packed (pcs)</th><th class="num">Pending (pcs)</th><th>Packing Progress</th><th>Packing Status</th><th>Packing Entries</th></tr></thead><tbody>' +
      l.map((x) => { const key = x.order_id + '#' + x.row_no, op = !!F.openSpec[key], n = (x.entry_ids || []).length;
        return '<tr><td class="num muted" data-label="#">' + x.row_no + '</td>' + (withOrder ? '<td data-label="Sales Order ID"><a class="lnk mono" href="#order/' + esc(x.order_id) + '">' + esc(x.order_id) + '</a></td><td data-label="Customer / Party">' + esc(x.party_name) + '</td>' : '') + '<td data-label="Cooler Model">' + (x.model_name ? esc(x.model_name) : '—') + '</td><td data-label="Pad Type">' + esc(x.component) + '</td><td data-label="Size (L × W × T mm)" class="po-nw">' + pkQ(x.length_mm) + ' × ' + pkQ(x.width_mm) + ' × ' + pkQ(x.thickness_mm) + '</td><td class="num" data-label="Distributor (mm)">' + (x.distributor_mm || x.distributor_mm === 0 ? pkQ(x.distributor_mm) : '—') + '</td><td data-label="Resin">' + (x.resin ? esc(x.resin) : '—') + '</td><td data-label="Flute">' + (x.flute ? esc(x.flute) : '—') + '</td>' +
          '<td class="num" data-label="Ordered (pcs)">' + pkInt(x.ordered_pcs) + '</td><td class="num" data-label="Packed (pcs)">' + pkInt(x.packed_pcs) + (x.excess_pcs ? '<div class="small muted">+' + pkInt(x.excess_pcs) + ' over</div>' : '') + '</td><td class="num" data-label="Pending (pcs)"><b>' + pkInt(x.pending_pcs) + '</b></td><td data-label="Packing Progress">' + poBar(x.progress) + '</td><td data-label="Packing Status" class="po-nw">' + pkoPill(x.status) + '</td>' +
          '<td data-label="Packing Entries" class="po-nw">' + (n ? '<button class="btn sm po-en" data-sp="' + esc(key) + '" aria-expanded="' + op + '">' + (op ? '▾ ' : '▸ ') + n + ' entr' + (n === 1 ? 'y' : 'ies') + '</button>' : '<span class="muted">—</span>') + '</td></tr>' + (op ? contrib(x, cs) : ''); }).join('') + '</tbody></table></div>';
  }
  function sizeTable(rows) {
    const all = poSpecRows(rows).sort((a, b) => a.order_id.localeCompare(b.order_id) * -1 || a.row_no - b.row_no), view = all.slice((F.page - 1) * F.per, F.page * F.per);
    return specTable(view, true) + pager(all.length);
  }
  function bindReg(box) {
    $$('[data-tg]', box).forEach((b) => b.onclick = () => { const id = b.dataset.tg; if (F.open[id]) delete F.open[id]; else F.open[id] = 1; draw(); const nb = $('[data-tg="' + id + '"]', root); if (nb) nb.focus(); });
    $$('[data-sp]', box).forEach((b) => b.onclick = () => { const k = b.dataset.sp; if (F.openSpec[k]) delete F.openSpec[k]; else F.openSpec[k] = 1; draw(); const nb = $('[data-sp="' + k + '"]', root); if (nb) nb.focus(); });
    $$('[data-sort]', box).forEach((h) => h.onclick = () => { const k = h.dataset.sort; F.dir = F.sort === k && F.dir !== 'desc' ? 'desc' : 'asc'; F.sort = k; F.page = 1; draw(); });
    $$('[data-pg]', box).forEach((b) => b.onclick = () => { F.page += Number(b.dataset.pg); draw(); });
    const per = $('#po-per', box); if (per) per.onchange = () => { F.per = Number(per.value); F.page = 1; draw(); };
    $$('[data-pd]', box).forEach((b) => b.onclick = () => pkOrderView(b.dataset.pd, load));
    $$('[data-pe]', box).forEach((b) => b.onclick = () => pkOrderView(b.dataset.pe, load, 'entries'));
    pkoBindView(box);
  }
  function clear() { Object.assign(F, { q_order: '', q_party: '', q_model: '', status: '', start: '', end: '', page: 1 }); ['pf-o', 'pf-p', 'pf-m', 'pf-s', 'pf-a', 'pf-b'].forEach((i) => { $('#' + i, root).value = ''; }); load(); }
  const bind = (id, key, ev, fn) => { $(id, root)[ev] = (e) => { F[key] = e.target.value.trim ? e.target.value.trim() : e.target.value; F.page = 1; fn(); }; };
  bind('#pf-o', 'q_order', 'oninput', debounce(load, 250)); bind('#pf-p', 'q_party', 'oninput', debounce(load, 250)); bind('#pf-m', 'q_model', 'oninput', debounce(load, 250)); bind('#pf-s', 'status', 'onchange', load); bind('#pf-a', 'start', 'onchange', load); bind('#pf-b', 'end', 'onchange', load);
  $('#pf-apply', root).onclick = load; $('#pf-clear', root).onclick = clear;
  $('#po-f', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); load(); } });
  $('#po-refresh', root).onclick = load; $('#po-xls', root).onclick = () => data && poExport(data, 'xlsx'); $('#po-csv', root).onclick = () => data && poExport(data, 'csv'); $('#po-pdf', root).onclick = () => data && poPdf(data, F);
  $('#po-vo', root).onclick = () => { F.view = 'order'; F.page = 1; if (data) draw(); }; $('#po-vs', root).onclick = () => { F.view = 'size'; F.page = 1; if (data) draw(); };
  $('#po-ea', root).onclick = () => { inView().forEach((o) => { F.open[o.order_id] = 1; }); draw(); }; $('#po-ca', root).onclick = () => { F.open = {}; F.openSpec = {}; draw(); };
  $('#po-ftog', root).onclick = () => { const b = $('#po-fb', root), h = b.hidden = !b.hidden; $('#po-ftog', root).textContent = h ? 'Show filters' : 'Hide filters'; $('#po-ftog', root).setAttribute('aria-expanded', String(!h)); };
  if (window.innerWidth <= 700) { $('#po-fb', root).hidden = true; $('#po-ftog', root).textContent = 'Show filters'; $('#po-ftog', root).setAttribute('aria-expanded', 'false'); }
  load();
}

async function pkOrderView(id, onChange, focus) {
  const dr = prrDrawerShell(id, 'Order wise packing status', true), ov = dr.el; let g;
  try { g = await api('pack.order.get', { order_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const o = g.order;
  const lines = '<div class="tbl-wrap"><table class="t cut-sizes pk-t"><thead><tr><th>#</th><th>Pad</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Thickness (mm)</th><th>Resin</th><th>Flute</th><th>GSM</th><th class="num">Ordered Pcs</th><th class="num">Packed Pcs</th><th class="num">Pending Pcs</th><th>Packing %</th><th>Status</th><th>Linked Packing Entries</th></tr></thead><tbody>' +
    g.lines.map((l, i) => '<tr><td class="muted">' + (i + 1) + '</td><td>' + esc(l.component) + (l.model_name ? '<div class="small muted">' + esc(l.model_name) + '</div>' : '') + '</td><td class="num">' + pkQ(l.length_mm) + '</td><td class="num">' + pkQ(l.width_mm) + '</td><td class="num">' + pkQ(l.thickness_mm) + '</td><td>' + (l.resin ? esc(l.resin) : '—') + '</td><td>' + (l.flute ? esc(l.flute) : '—') + '</td><td><span class="muted" title="GSM is not recorded for pads in the ERP">—</span></td><td class="num">' + pkInt(l.ordered_pcs) + '</td><td class="num">' + pkInt(l.packed_pcs) + (l.excess_pcs ? '<div class="small pk-over">+' + pkInt(l.excess_pcs) + ' over order</div>' : '') + '</td><td class="num"><b>' + pkInt(l.pending_pcs) + '</b></td><td>' + pkoBar(l.progress) + '</td><td>' + pkoPill(l.status) + '</td><td>' + pkoEntryLinks(l.entry_ids) + '</td></tr>').join('') +
    '</tbody><tfoot><tr class="cut-tot"><td colspan="8"><b>Order total · ' + o.lines + ' pad line' + (o.lines === 1 ? '' : 's') + '</b></td><td class="num"><b>' + pkInt(o.ordered_pcs) + '</b></td><td class="num"><b>' + pkInt(o.packed_pcs) + '</b></td><td class="num"><b>' + pkInt(o.pending_pcs) + '</b></td><td>' + pkoBar(o.progress) + '</td><td>' + pkoPill(o.status) + '</td><td></td></tr></tfoot></table></div>';
  const un = g.unmatched.length ? '<div class="banner warn pk-un"><b>Packed, but not a size on this order\'s current lines</b> (kept on file, never counted toward completion):<ul>' + g.unmatched.map((u) => '<li>' + esc(u.component) + ' ' + pkQ(u.length_mm) + ' × ' + pkQ(u.width_mm) + ' × ' + pkQ(u.thickness_mm) + ' · ' + pkInt(u.packed_pcs) + ' pcs · ' + pkoEntryLinks(u.entry_ids) + '</li>').join('') + '</ul></div>' : '';
  const ents = g.entries.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Packing Entry ID</th><th>Packing Date</th><th>Source</th><th>Source ID</th><th class="num">Pad Pcs</th><th class="num">Outboxes</th><th>Readiness</th></tr></thead><tbody>' +
    g.entries.map((e) => '<tr><td>' + pkoEntryLinks([e.packing_entry_id]) + '</td><td>' + fmtDate(e.packing_date) + '</td><td>' + esc(pkSrcLabel(e.source_type)) + '</td><td class="mono">' + esc(e.source_id) + '</td><td class="num">' + pkInt(e.total_pcs) + '</td><td class="num">' + pkInt(e.total_outboxes) + '</td><td>' + pkoPill(e.readiness_status) + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('Nothing has been packed for this order yet.');
  $('#dr-b', ov).innerHTML = '<div class="kv dr-kv wide3">' + [rmKv('Sales Order ID', '<span class="mono">' + esc(o.order_id) + '</span>'), rmKv('Party Name', esc(o.party_name)), rmKv('Order Date', esc(fmtDate(o.order_date))), rmKv('Order Status', esc(o.order_status)), rmKv('Customer PO', esc(o.customer_po)), rmKv('Packing Status', pkoPill(o.status))].join('') + '</div>' +
    '<h3 class="rd-sub">Pad sizes (balance kept separately for each line)</h3>' + lines + un + '<h3 class="rd-sub">Packing entries for this order</h3>' + ents;
  pkoBindView(ov);
  if (focus === 'entries') { const h = [...ov.querySelectorAll('h3.rd-sub')].pop(); if (h) h.scrollIntoView(); }
  dr.onClose = () => { if (onChange) onChange(); };
}

/* ====================================================== Dispatch Readiness (Dispatch Control Centre) ====================================================== */
const dcN2 = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DC_I = {
  ready: PO_I.full, box: poSvg('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5L12 12l8-4.5M12 12v9"/>'), cbm: poSvg('<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>'),
  part: poSvg('<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>'), hold: poSvg('<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>'),
  truck: poSvg('<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>'), hist: poSvg('<path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2"/>'), go: poSvg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
};
const DC_STATES = [['ready', 'Ready for Dispatch', 'dc-c1'], ['partial', 'Partially Dispatched', 'dc-c2'], ['packed', 'Awaiting release', 'dc-c3'], ['hold', 'On Hold', 'dc-c4']];
const dcDonut = (c, total) => {
  const r = 42, C = 2 * Math.PI * r; let off = 0, segs = '';
  if (total > 0) DC_STATES.forEach((s) => { const n = c[s[0]] || 0; if (!n) return; const len = C * n / total; segs += '<circle class="dc-seg ' + s[2] + '" cx="55" cy="55" r="' + r + '" stroke-dasharray="' + len.toFixed(3) + ' ' + (C - len).toFixed(3) + '" stroke-dashoffset="' + (-off).toFixed(3) + '" transform="rotate(-90 55 55)"><title>' + s[1] + ': ' + n + '</title></circle>'; off += len; });
  return '<svg class="dc-donut" viewBox="0 0 110 110" role="img" aria-label="' + total + ' orders by readiness status"><circle class="dc-seg-bg" cx="55" cy="55" r="' + r + '"/>' + segs + '<text x="55" y="53" text-anchor="middle" class="dc-dn">' + total + '</text><text x="55" y="68" text-anchor="middle" class="dc-dl">' + (total === 1 ? 'Order' : 'Orders') + '</text></svg>';
};
const dcRef = (o) => (o.kind === 'stock' ? '<span class="muted">Stock</span> <span class="mono" title="Packed stock with no Sales Order">' + esc(o.source_id) + '</span>' : '<a class="lnk mono" href="#order/' + esc(o.order_id) + '">' + esc(o.order_id) + '</a>');
function dcCartonRows(rows) {
  const out = [];
  rows.forEach((o) => o.entries.forEach((e) => e.details.forEach((d) => out.push({ order_id: o.order_id || '', source_id: e.source_id, entry: e, d, party: o.party_name }))));
  return out;
}
const DC_CARTON_HEAD = ['Sales Order ID', 'Packing Entry ID', 'Customer / Party', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Flute', 'Packed Pieces', 'Pads per Outbox', 'Total Outboxes', 'Outbox Length (mm)', 'Outbox Width (mm)', 'Outbox Height (mm)', 'Outbox CBM', 'Dispatched Outboxes', 'Dispatched Pieces', 'Remaining Dispatchable Outboxes', 'Remaining Dispatchable Pieces', 'Packing Date', 'Packing Status'];
const dcCartonCells = (c) => { const e = c.entry, d = c.d, rel = e.dispatchable; return [c.order_id || 'Stock · ' + c.source_id, e.packing_entry_id, c.party, d.model_name, d.component, d.length_mm, d.width_mm, d.thickness_mm, d.flute, d.packed_pcs, d.pads_per_outbox, d.total_outboxes, d.outbox_length_mm, d.outbox_width_mm, d.outbox_height_mm, d.outbox_cbm, d.dispatched_boxes, d.dispatched_pcs, rel ? d.remaining_boxes : 0, rel ? d.remaining_pcs : 0, e.packing_date, e.readiness_status]; };
function dcExport(d, F, kind) {
  const rows = d.rows, name = 'dispatch-readiness-' + F.view + '-' + poStamp(), cart = dcCartonRows(rows);
  if (kind === 'csv') { prrCsv(name, [DC_CARTON_HEAD].concat(cart.map(dcCartonCells))); return; }
  const H = (a) => a.map((v) => ({ v, s: 1 })), N = (v) => ({ v, s: 3 }), P = (v) => ({ v, s: 5 });
  const k = d.kpi, filt = [F.q_order && 'Sales Order: ' + F.q_order, F.q_party && 'Customer: ' + F.q_party, F.q_entry && 'Packing Entry: ' + F.q_entry, F.status && 'Status: ' + F.status, F.start && 'Packed from: ' + F.start, F.end && 'Packed to: ' + F.end].filter(Boolean);
  const sum = [[{ v: 'Dispatch Readiness', s: 4 }], ['Export date', poStamp()], ['View', F.view === 'history' ? 'Dispatch history (fully dispatched)' : 'Active dispatch queue'], ['Filters', filt.length ? filt.join('; ') : 'None'], [''],
    H(['Measure', 'Value']), ['Ready for Dispatch (orders)', N(k.ready_orders)], ['Ready Outboxes', N(k.ready_outboxes)], ['Ready Outbox CBM', P(k.ready_outbox_cbm)], ['Partially Dispatched (orders)', N(k.partial_orders)], ['On Hold (orders)', N(k.hold_orders)], ['Packed, awaiting release (orders)', N(k.packed_orders)], ['Fully dispatched (orders, history)', N(k.completed_orders)],
    ['Dispatchable packed pads (pcs)', N(d.stock.pads)], ['Awaiting release (outboxes)', N(d.stock.awaiting_outboxes)], ['On hold (outboxes)', N(d.stock.held_outboxes)]];
  const oh = ['Sales Order ID', 'Source ID', 'Order Date', 'Customer / Party', 'Model(s)', 'Packed Pieces', 'Packed Outboxes', 'Dispatched Outboxes', 'Available Outboxes', 'Available Outbox CBM', 'Awaiting Release Outboxes', 'On Hold Outboxes', 'Readiness Status', 'Dispatch Progress %', 'Packing Entries'];
  const ord = [H(oh)].concat(rows.map((o) => [o.order_id || 'Stock', o.source_id, o.order_date, o.party_name, o.models, N(o.packed_pcs), N(o.packed_outboxes), N(o.dispatched_outboxes), N(o.available_outboxes), P(o.available_cbm), N(o.awaiting_outboxes), N(o.held_outboxes), o.status, P(o.progress), o.entries.map((e) => e.packing_entry_id).join(', ')]));
  const car = [H(DC_CARTON_HEAD)].concat(cart.map((c) => { const v = dcCartonCells(c); [5, 6, 7, 12, 13, 14].forEach((i) => { if (typeof v[i] === 'number') v[i] = { v: v[i], s: 3 }; }); [9, 10, 11, 16, 17, 18, 19].forEach((i) => { v[i] = N(v[i]); }); v[15] = P(v[15]); return v; }));
  fgsXlsx(name, [{ name: 'Summary', rows: sum, widths: [40, 40] }, { name: 'Order Level', rows: ord, widths: [20, 20, 13, 28, 26, 14, 14, 16, 16, 18, 18, 16, 20, 18, 34] }, { name: 'Carton Level', rows: car, widths: [20, 20, 28, 16, 10, 11, 11, 13, 8, 13, 14, 14, 15, 15, 15, 12, 16, 15, 20, 20, 13, 20] }]);
}
async function pageReadiness(root) {
  const F = PKO.rdy; let seq = 0, data = null;
  Object.assign(F, { q_order: F.q_order || '', q_party: F.q_party || '', q_entry: F.q_entry || '', status: F.status || '', start: F.start || '', end: F.end || '', view: F.view || 'active', sort: F.sort || 'last_packed', dir: F.dir || 'desc', page: F.page || 1, per: F.per || 10, open: F.open || {}, known: F.known || {} });
  const canDisp = can('disp.confirm');
  const acts = (canDisp ? '<a class="btn primary" href="#dispatch/new">' + icon('plus') + 'New Dispatch Entry</a>' : '') + '<span class="dc-xw"><button class="btn" id="dc-x" aria-haspopup="true" aria-expanded="false">Export Excel ▾</button><div class="dc-menu" id="dc-xm" hidden><button class="dc-mi" id="dc-xls">Excel workbook (.xlsx)</button><button class="dc-mi" id="dc-csv">CSV (carton level)</button></div></span><button class="btn" id="dc-refresh">Refresh</button>';
  root.innerHTML = pageHead('Dispatch Readiness', 'Packed orders that can go out, what is still available, and what is on hold. Nothing here deducts stock: only a confirmed Dispatch Entry does.', acts).replace('class="page-head"', 'class="page-head po-head"') +
    '<div id="dc-kpis" class="loading">Loading…</div><div class="po-scope small muted" id="dc-scope"></div><div class="dc-ov" id="dc-ov"></div>' +
    '<div class="panel po-fp"><div class="po-fh"><span class="po-ft">' + PO_I.filter + ' Filters</span><button class="btn sm po-ftog" id="dc-ftog" aria-expanded="true">Hide filters</button></div><div class="po-fbody" id="dc-fb"><div class="po-frow dc-frow" id="dc-f"></div><div class="small muted cn-note" id="rf-err"></div></div></div>' +
    '<div class="panel po-reg-p"><div class="ph po-rh"><h3 id="dc-title">Dispatch Readiness Register</h3><span class="po-chip" id="dc-count"></span><span class="grow"></span><div class="seg" role="group" aria-label="Queue"><button class="seg-b" id="dc-va" type="button">Active Queue</button><button class="seg-b" id="dc-vh" type="button">Dispatch History</button></div></div><div class="pb" id="pd-reg"></div></div>';
  $('#dc-f', root).innerHTML = '<div class="f"><label for="rf-o">Sales Order ID</label><input id="rf-o" type="search" placeholder="e.g. VGS-SO-2026-0012" value="' + esc(F.q_order) + '" autocomplete="off"></div>' +
    '<div class="f"><label for="rf-p">Customer / Party</label><input id="rf-p" type="search" list="rf-pl" placeholder="All customers" value="' + esc(F.q_party) + '" autocomplete="off"><datalist id="rf-pl"></datalist></div>' +
    '<div class="f"><label for="rf-e">Packing Entry ID</label><input id="rf-e" type="search" placeholder="e.g. PK-000412" value="' + esc(F.q_entry) + '" autocomplete="off"></div>' +
    '<div class="f"><label for="rf-s">Readiness Status</label>' + rmSel('id="rf-s"', ['Ready for Dispatch', 'Partially Dispatched', 'Packed', 'On Hold'].map((x) => [x, x === 'Packed' ? 'Packed (awaiting release)' : x]), F.status, 'All statuses') + '</div>' +
    '<div class="f"><label for="rf-a">Packed Date From</label><input id="rf-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="rf-b">Packed Date To</label><input id="rf-b" type="date" value="' + esc(F.end) + '"></div>' +
    '<div class="f po-fb"><label>&nbsp;</label><span><button class="btn" id="rf-clear" type="button">Clear Filters</button><button class="btn primary" id="rf-apply" type="button">Apply Filters</button></span></div>';
  const filtOn = () => !!(F.q_order || F.q_party || F.q_entry || F.start || F.end);
  async function load() {
    const mine = ++seq, err = $('#rf-err', root); err.textContent = '';
    if (F.start && F.end && F.start > F.end) { err.textContent = 'The From date cannot be later than the To date.'; return; }
    let d; try { d = await api('pack.ready.orders', { q_order: F.q_order, q_party: F.q_party, q_entry: F.q_entry, status: F.status, start: F.start, end: F.end, view: F.view }); } catch (e) { if (mine === seq && root.contains(err)) { $('#dc-kpis', root).className = ''; $('#dc-kpis', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; } return; }
    if (mine !== seq || !root.contains(err)) return; data = d; d.rows.forEach((o) => { if (o.party_name) F.known[o.party_name] = 1; });
    $('#rf-pl', root).innerHTML = Object.keys(F.known).sort().map((x) => '<option value="' + esc(x) + '">').join(''); draw();
  }
  function draw() {
    const d = data, k = d.kpi, s = d.stock, c = d.counts, f = filtOn(); $('#dc-kpis', root).className = '';
    $('#dc-scope', root).textContent = (f ? 'Cards and panels show the filtered view (order, customer, packing entry and packed-date filters).' : 'Cards and panels show every active order.') + (F.status ? ' They ignore the Readiness Status filter so the whole picture stays visible.' : '') + ' An order counts under one status only.';
    $('#dc-kpis', root).innerHTML = '<div class="kgrid po-k5">' + poKard('po-k1', DC_I.ready, 'Ready for Dispatch', pkInt(k.ready_orders), 'orders', 'Approved packed goods to ship') + poKard('po-k2', DC_I.box, 'Ready Outboxes', pkInt(k.ready_outboxes), 'cartons', 'Not yet dispatched') + poKard('po-k3', DC_I.cbm, 'Ready Outbox CBM', dcN2(k.ready_outbox_cbm), 'CBM', 'Shipping volume available') +
      poKard('po-k4', DC_I.part, 'Partially Dispatched', pkInt(k.partial_orders), 'orders', 'Balance still to go') + poKard('dc-k5', DC_I.hold, 'On Hold', pkInt(k.hold_orders), 'orders', 'Blocked from dispatch') + '</div>';
    const total = c.ready + c.partial + c.hold + c.packed, pc = (n) => (total ? (n * 100 / total) : 0).toFixed(2);
    $('#dc-ov', root).innerHTML = '<div class="panel dc-p"><div class="ph"><h3>Dispatch Readiness by Order Status</h3></div><div class="pb dc-st">' + dcDonut(c, total) + '<ul class="dc-leg">' + DC_STATES.map((x) => '<li><i class="dc-sw ' + x[2] + '"></i><span>' + x[1] + '</span><b>' + pkInt(c[x[0]]) + '</b><small>(' + pc(c[x[0]]) + '%)</small></li>').join('') + '</ul></div>' + (c.completed ? '<div class="small muted dc-note">' + pkInt(c.completed) + ' fully dispatched order' + (c.completed === 1 ? '' : 's') + ' ' + (c.completed === 1 ? 'is' : 'are') + ' in Dispatch History.</div>' : '') + '</div>' +
      '<div class="panel dc-p"><div class="ph"><h3>Dispatchable Stock</h3></div><div class="pb"><div class="dc-ds"><div><span class="dl">Packed pads</span><b>' + pkInt(s.pads) + '</b><small>pcs</small></div><div><span class="dl">Outboxes</span><b>' + pkInt(s.outboxes) + '</b><small>cartons</small></div><div><span class="dl">Outbox CBM</span><b>' + dcN2(s.cbm) + '</b><small>CBM</small></div></div><div class="small muted">Approved, undispatched goods only. Awaiting release: ' + pkInt(s.awaiting_outboxes) + ' outboxes (' + pkInt(s.awaiting_pads) + ' pcs). On hold: ' + pkInt(s.held_outboxes) + ' outboxes (' + pkInt(s.held_pads) + ' pcs). Neither is counted above.</div></div></div>' +
      '<div class="panel dc-p"><div class="ph"><h3>Quick Insights</h3></div><div class="pb"><ul class="dc-ins">' + d.insights.map((i) => '<li class="dc-i-' + i.tone + '">' + esc(i.text) + '</li>').join('') + '</ul></div></div>';
    $('#dc-va', root).classList.toggle('on', F.view === 'active'); $('#dc-vh', root).classList.toggle('on', F.view === 'history');
    $('#dc-va', root).textContent = 'Active Queue (' + pkInt(k.active_orders) + ')'; $('#dc-vh', root).textContent = 'Dispatch History (' + pkInt(k.completed_orders) + ')';
    $('#dc-count', root).textContent = d.rows.length + ' order' + (d.rows.length === 1 ? '' : 's') + ' shown'; $('#dc-title', root).textContent = F.view === 'history' ? 'Dispatch History: Fully Dispatched Orders' : 'Dispatch Readiness Register';
    ['dc-xls', 'dc-csv', 'dc-x'].forEach((i) => { $('#' + i, root).disabled = !d.rows.length; });
    const box = $('#pd-reg', root);
    if (!d.rows.length) {
      const none = f || F.status ? '<div class="empty"><b>No matching records found</b><div class="small muted">No orders match the current filters.</div><button class="btn" id="po-e-clear">Clear Filters</button></div>'
        : F.view === 'history' ? '<div class="empty"><b>No order has been fully dispatched yet</b><div class="small muted">Fully dispatched orders appear here.</div></div>'
        : '<div class="empty"><b>No packed goods are currently available for dispatch.</b><div class="small muted">Packed goods appear here after they are saved in Daily Packing Entry and marked Ready for Dispatch.</div><a class="btn primary" href="#pack/entry">Go to Daily Packing Entry</a></div>';
      box.innerHTML = none; const cl = $('#po-e-clear', box); if (cl) cl.onclick = clear; return;
    }
    box.innerHTML = table(d.rows); bindReg(box);
  }
  const th = (key, label, num, sortable) => '<th class="' + (num ? 'num ' : '') + (sortable ? 'sortable' : '') + '"' + (sortable ? ' data-sort="' + key + '" aria-sort="' + (F.sort === key ? (F.dir === 'desc' ? 'descending' : 'ascending') : 'none') + '"' : '') + '>' + esc(label) + (F.sort === key ? (F.dir === 'desc' ? ' ▾' : ' ▴') : '') + '</th>';
  const NUM = { packed_pcs: 1, packed_outboxes: 1, available_outboxes: 1, available_cbm: 1, progress: 1 };
  function pager(n) {
    const pages = Math.max(1, Math.ceil(n / F.per)); F.page = Math.min(Math.max(1, F.page), pages);
    return '<div class="pager pg-compact"><span class="pg-info">Showing ' + (n ? (F.page - 1) * F.per + 1 : 0) + ' – ' + Math.min(F.page * F.per, n) + ' of ' + n + ' orders</span><span class="grow"></span><label class="pg-per">Rows per page <select id="po-per">' + [10, 25, 50, 100].map((x) => '<option' + (x === F.per ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
      '<button class="btn sm" data-pg="-1"' + (F.page <= 1 ? ' disabled' : '') + ' aria-label="Previous page">‹</button><span class="pg-cur">' + F.page + '</span><button class="btn sm" data-pg="1"' + (F.page >= pages ? ' disabled' : '') + ' aria-label="Next page">›</button></div>';
  }
  const ib = (attr, icon, label) => '<button class="po-ib" ' + attr + ' title="' + label + '" aria-label="' + label + '">' + icon + '<span class="sr-only">' + label + '</span></button>';
  function table(rows) {
    const list = rows.slice().sort((a, b) => { const x = a[F.sort], y = b[F.sort]; return ((NUM[F.sort] ? x - y : String(x || '').localeCompare(String(y || ''))) * (F.dir === 'desc' ? -1 : 1)) || b.key.localeCompare(a.key); }), view = list.slice((F.page - 1) * F.per, F.page * F.per);
    const body = view.map((o) => {
      const open = !!F.open[o.key], pk = o.kind === 'stock' ? '#dispatch/new/stock//' + encodeURIComponent(o.proceed_detail) : '#dispatch/new/packed/' + encodeURIComponent(o.order_id);
      return '<tr class="po-r' + (open ? ' open' : '') + '"><td class="po-c"><button class="po-tg" data-tg="' + esc(o.key) + '" aria-expanded="' + open + '" aria-label="' + (open ? 'Collapse ' : 'Expand ') + esc(o.order_id || o.source_id) + '">' + (open ? '▾' : '▸') + '</button></td>' +
        '<td class="po-id" data-label="Sales Order ID">' + dcRef(o) + '</td><td class="po-nw" data-label="Order Date">' + (o.order_date ? esc(fmtDate(o.order_date)) : '<span class="muted">—</span>') + '</td><td data-label="Customer / Party">' + (o.party_name ? esc(o.party_name) : '<span class="muted">—</span>') + '</td>' +
        '<td data-label="Model(s)">' + (o.models ? o.models.split(', ').map((m) => '<span class="po-nw">' + esc(m) + '</span>').join(', ') : '<span class="muted">—</span>') + '</td><td class="num" data-label="Packed Pieces">' + pkInt(o.packed_pcs) + '</td><td class="num" data-label="Packed Outboxes">' + pkInt(o.packed_outboxes) + '</td>' +
        '<td class="num" data-label="Available Outboxes"><b>' + pkInt(o.available_outboxes) + '</b></td><td class="num" data-label="Available Outbox CBM">' + dcN2(o.available_cbm) + '</td><td class="po-nw" data-label="Readiness Status">' + pkoPill(o.status === 'Packed' ? 'Packed' : o.status) + (o.status === 'On Hold' && o.hold_reasons ? '<div class="small muted pk-hold" title="' + esc(o.hold_reasons) + '">' + esc(o.hold_reasons) + '</div>' : '') + '</td>' +
        '<td data-label="Dispatch Progress">' + poBar(o.progress) + '<div class="small muted">' + pkInt(o.dispatched_outboxes) + ' of ' + pkInt(o.packed_outboxes) + ' outboxes</div></td>' +
        '<td class="po-act" data-label="Actions">' + ib('data-pd="' + esc(o.key) + '"', PO_I.doc, 'View Packing Details') + (o.kind === 'order' ? '<a class="po-ib" href="#order/' + esc(o.order_id) + '" title="View Sales Order" aria-label="View Sales Order ' + esc(o.order_id) + '">' + PO_I.eye + '<span class="sr-only">View Sales Order</span></a>' : '') +
        (o.kind === 'order' ? ib('data-dh="' + esc(o.order_id) + '"', DC_I.hist, 'View Dispatch History') : '') + (canDisp && o.available_outboxes > 0 && (o.kind === 'order' || o.proceed_detail) ? '<a class="po-ib dc-go" href="' + pk + '" title="Proceed to Dispatch (opens the form; nothing is deducted until you confirm it)" aria-label="Proceed to Dispatch ' + esc(o.order_id || o.source_id) + '">' + DC_I.go + '<span class="sr-only">Proceed to Dispatch</span></a>' : '') + '</td></tr>' +
        (open ? '<tr class="po-x"><td colspan="12">' + detail(o) + '</td></tr>' : '');
    }).join('');
    return '<div class="po-unit small muted">Quantities: pieces (pcs) and outboxes (cartons). CBM is the outbox shipping volume.</div><div class="tbl-wrap po-wrap"><table class="t po-t dc-t"><thead><tr><th class="po-c"><span class="sr-only">Expand</span></th>' + th('order_id', 'Sales Order ID', 0, 1) + th('order_date', 'Order Date', 0, 1) + th('party_name', 'Customer / Party', 0, 1) + th('models', 'Model(s)') + th('packed_pcs', 'Packed Pieces', 1, 1) + th('packed_outboxes', 'Packed Outboxes', 1, 1) + th('available_outboxes', 'Available Outboxes', 1, 1) + th('available_cbm', 'Available Outbox CBM', 1, 1) + th('status', 'Readiness Status', 0, 1) + th('progress', 'Dispatch Progress', 0, 1) + '<th>Actions</th></tr></thead><tbody>' + body + '</tbody></table></div>' + pager(rows.length);
  }
  function detail(o) {
    const ents = o.entries.map((e) => {
      const rel = e.dispatchable, rows = e.details.map((d) => '<tr><td class="po-id" data-label="Sales Order ID">' + (o.order_id ? '<span class="mono">' + esc(o.order_id) + '</span>' : '<span class="muted">Stock</span>') + '</td><td class="po-id"><a href="#" class="lnk mono" data-rd="' + esc(e.packing_entry_id) + '">' + esc(e.packing_entry_id) + '</a></td><td>' + esc(o.party_name || '—') + '</td><td>' + (d.model_name ? esc(d.model_name) : '<span class="muted">—</span>') + '</td><td>' + esc(d.component) + '</td><td class="po-nw">' + pkQ(d.length_mm) + ' × ' + pkQ(d.width_mm) + ' × ' + pkQ(d.thickness_mm) + '</td><td>' + (d.flute ? esc(d.flute) : '<span class="muted">—</span>') + '</td>' +
        '<td class="num">' + pkInt(d.packed_pcs) + '</td><td class="num">' + pkInt(d.pads_per_outbox) + '</td><td class="num">' + pkInt(d.total_outboxes) + '</td><td class="po-nw">' + pkoBox(d) + '</td><td class="num">' + dcN2(d.outbox_cbm) + '</td>' +
        '<td class="num">' + pkInt(d.dispatched_boxes) + '<div class="small muted">' + pkInt(d.dispatched_pcs) + ' pcs</div></td><td class="num">' + (rel ? '<b>' + pkInt(d.remaining_boxes) + '</b><div class="small muted">' + pkInt(d.remaining_pcs) + ' pcs</div>' : '<span class="muted" title="Not dispatchable until the entry is Ready for Dispatch">0</span>') + '</td><td class="po-nw">' + esc(fmtDate(e.packing_date)) + '</td><td class="po-nw">' + pkoPill(e.readiness_status) + '</td></tr>').join('');
      return '<div class="dc-eh"><b><a href="#" class="lnk mono" data-rd="' + esc(e.packing_entry_id) + '">' + esc(e.packing_entry_id) + '</a></b> ' + pkoPill(e.readiness_status) + '<span class="muted small"> packed ' + esc(fmtDate(e.packing_date)) + ' · ' + pkInt(e.available_outboxes) + ' of ' + pkInt(e.total_outboxes) + ' outboxes left' + (e.hold_reason ? ' · hold: ' + esc(e.hold_reason) : '') + '</span></div>' +
        '<div class="tbl-wrap"><table class="t po-t po-st dc-ct"><thead><tr><th>Sales Order ID</th><th>Packing Entry ID</th><th>Customer</th><th>Model</th><th>Pad Type</th><th>Pad Size (L × W × T mm)</th><th>Flute</th><th class="num">Packed (pcs)</th><th class="num">Pads per Outbox</th><th class="num">Total Outboxes</th><th>Outbox Size (L × W × H mm)</th><th class="num">Outbox CBM</th><th class="num">Already Dispatched</th><th class="num">Remaining Dispatchable</th><th>Packing Date</th><th>Packing Status</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }).join('');
    return '<div class="po-d dc-d"><div class="po-dh"><b>' + (o.order_id ? 'SO: ' + esc(o.order_id) : 'Stock packing: ' + esc(o.source_id)) + ' – Carton and Outbox Details</b><span class="grow"></span><span class="po-chip">' + o.entry_count + ' packing entr' + (o.entry_count === 1 ? 'y' : 'ies') + '</span><span class="po-chip">Packed: ' + pkInt(o.packed_pcs) + ' pcs / ' + pkInt(o.packed_outboxes) + ' outboxes</span><span class="po-chip">Available: ' + pkInt(o.available_outboxes) + ' outboxes · ' + dcN2(o.available_cbm) + ' CBM</span></div>' + ents + '</div>';
  }
  function bindReg(box) {
    $$('[data-tg]', box).forEach((b) => b.onclick = () => { const id = b.dataset.tg; if (F.open[id]) delete F.open[id]; else F.open[id] = 1; draw(); const nb = $('[data-tg="' + id + '"]', root); if (nb) nb.focus(); });
    $$('[data-sort]', box).forEach((h) => h.onclick = () => { const k = h.dataset.sort; F.dir = F.sort === k && F.dir !== 'desc' ? 'desc' : 'asc'; F.sort = k; F.page = 1; draw(); });
    $$('[data-pg]', box).forEach((b) => b.onclick = () => { F.page += Number(b.dataset.pg); draw(); });
    const per = $('#po-per', box); if (per) per.onchange = () => { F.per = Number(per.value); F.page = 1; draw(); };
    $$('[data-pd]', box).forEach((b) => b.onclick = () => { const o = data.rows.find((r) => r.key === b.dataset.pd); if (!o) return; if (o.order_id) pkOrderView(o.order_id, load); else pkReadyView(o.entries[0].packing_entry_id, load); });
    $$('[data-rd]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); pkReadyView(b.dataset.rd, load); });
    $$('[data-dh]', box).forEach((b) => b.onclick = () => { Object.assign(DSP.reg, { q_dispatch: '', q_order: b.dataset.dh, q_party: '', q_consignee: '', q_vehicle: '', status: '', start: '', end: '' }); location.hash = '#dispatch/register'; });
  }
  function clear() { Object.assign(F, { q_order: '', q_party: '', q_entry: '', status: '', start: '', end: '', page: 1 }); ['rf-o', 'rf-p', 'rf-e', 'rf-s', 'rf-a', 'rf-b'].forEach((i) => { $('#' + i, root).value = ''; }); load(); }
  const bind = (id, key, ev, fn) => { $(id, root)[ev] = (e) => { F[key] = e.target.value.trim ? e.target.value.trim() : e.target.value; F.page = 1; fn(); }; };
  bind('#rf-o', 'q_order', 'oninput', debounce(load, 250)); bind('#rf-p', 'q_party', 'oninput', debounce(load, 250)); bind('#rf-e', 'q_entry', 'oninput', debounce(load, 250)); bind('#rf-s', 'status', 'onchange', load); bind('#rf-a', 'start', 'onchange', load); bind('#rf-b', 'end', 'onchange', load);
  $('#rf-apply', root).onclick = load; $('#rf-clear', root).onclick = clear; $('#dc-f', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); load(); } });
  $('#dc-refresh', root).onclick = load;
  const mn = $('#dc-xm', root), xb = $('#dc-x', root); xb.onclick = (e) => { e.stopPropagation(); mn.hidden = !mn.hidden; xb.setAttribute('aria-expanded', String(!mn.hidden)); };
  root.addEventListener('click', (e) => { if (!mn.hidden && !e.target.closest('.dc-xw')) { mn.hidden = true; xb.setAttribute('aria-expanded', 'false'); } });
  $('#dc-xls', root).onclick = () => { mn.hidden = true; if (data) dcExport(data, F, 'xlsx'); }; $('#dc-csv', root).onclick = () => { mn.hidden = true; if (data) dcExport(data, F, 'csv'); };
  $('#dc-va', root).onclick = () => { F.view = 'active'; F.page = 1; load(); }; $('#dc-vh', root).onclick = () => { F.view = 'history'; F.page = 1; load(); };
  $('#dc-ftog', root).onclick = () => { const b = $('#dc-fb', root), h = b.hidden = !b.hidden; $('#dc-ftog', root).textContent = h ? 'Show filters' : 'Hide filters'; $('#dc-ftog', root).setAttribute('aria-expanded', String(!h)); };
  if (window.innerWidth <= 700) { $('#dc-fb', root).hidden = true; $('#dc-ftog', root).textContent = 'Show filters'; $('#dc-ftog', root).setAttribute('aria-expanded', 'false'); }
  load();
}

async function pkReadyView(id, onChange) {
  const dr = prrDrawerShell(id, 'Dispatch readiness · packing details', true), ov = dr.el; let changed = false;
  async function render() {
    let g; try { g = await api('pack.ready.get', { entry_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    const h = g.entry, rd = g.readiness, d = g.details, can2 = can('pack.readiness') && rd.status !== 'Fully Dispatched' && rd.status !== 'Cancelled';
    const tbl = '<div class="tbl-wrap"><table class="t cut-sizes pk-t"><thead><tr><th>#</th><th>Pad size (mm)</th><th class="num">Packed Pcs</th><th class="num">Full Outboxes</th><th class="num">Partial Outbox Pcs</th><th class="num">Total Outboxes</th><th>Outbox Dimensions (mm)</th><th class="num">Outbox CBM</th><th class="num">Already Dispatched</th><th class="num">Remaining Outboxes</th><th class="num">Remaining Pcs</th></tr></thead><tbody>' +
      d.map((x) => '<tr><td class="muted">' + x.row_no + '</td><td>' + esc(x.component) + ' ' + pkoDims(x) + '</td><td class="num">' + pkInt(x.packed_pcs) + '</td><td class="num">' + x.full_outboxes + (x.full_outboxes ? '<div class="small muted">' + x.pads_per_outbox + ' pcs each</div>' : '') + '</td><td class="num">' + (x.partial_carton_pcs || 0) + '</td><td class="num">' + x.total_outboxes + '</td><td>' + pkoBox(x) + '</td><td class="num">' + rcn3(x.outbox_cbm) + '</td><td class="num">' + x.dispatched_boxes + '</td><td class="num"><b>' + x.remaining_boxes + '</b></td><td class="num">' + pkInt(x.remaining_pcs) + '</td></tr>').join('') +
      '</tbody><tfoot><tr class="cut-tot"><td colspan="2"><b>Total</b></td><td class="num"><b>' + pkInt(h.total_pcs) + '</b></td><td></td><td></td><td class="num"><b>' + pkInt(rd.total_boxes) + '</b></td><td></td><td class="num"><b>' + rcn3(h.total_outbox_cbm) + '</b></td><td class="num"><b>' + pkInt(rd.dispatched_boxes) + '</b></td><td class="num"><b>' + pkInt(rd.available_boxes) + '</b></td><td class="num"><b>' + pkInt(rd.available_pcs) + '</b></td></tr></tfoot></table></div>';
    const dl = g.dispatch_lines.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>Dispatch Entry ID</th><th>Dispatch Date</th><th>Packed line</th><th class="num">Full cartons</th><th class="num">Partial carton</th><th class="num">Pcs</th><th>State</th></tr></thead><tbody>' +
      g.dispatch_lines.map((l) => '<tr><td class="mono">' + esc(l.dispatch_entry_id) + '</td><td>' + fmtDate(l.dispatch_date) + '</td><td class="mono">' + esc(l.packing_detail_id) + '</td><td class="num">' + l.full_cartons + '</td><td class="num">' + l.partial_cartons + '</td><td class="num">' + pkInt(l.dispatched_pcs) + '</td><td>' + (l.state === 'Active' ? '<span class="pill s-disp">Dispatched</span>' : '<span class="pill s-cancel" title="' + esc(l.reverse_reason) + '">Reversed</span>') + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('No cartons have been dispatched yet. Dispatch entries are recorded by the Dispatch Department.');
    const acts = [];
    if (can2 && h.status !== 'Ready for Dispatch') acts.push('<button class="btn primary" id="ac-ready">Mark Ready for Dispatch</button>');
    if (can2 && h.status !== 'On Hold') acts.push('<button class="btn" id="ac-hold">Put On Hold</button>');
    $('#dr-b', ov).innerHTML = '<div class="kv dr-kv wide3">' + [rmKv('Packing Entry ID', '<span class="mono">' + esc(h.packing_entry_id) + '</span>'), rmKv('Packing Date', esc(fmtDate(h.packing_date))), rmKv('Readiness Status', pkoPill(rd.status)),
      rmKv('Source', esc(pkSrcLabel(h.source_type))), rmKv('Source ID', '<span class="mono">' + esc(h.source_id) + '</span>'), rmKv('Sales Order ID', h.order_id ? '<span class="mono">' + esc(h.order_id) + '</span>' : ''), rmKv('Party Name', esc(h.party_name)),
      rmKv('Available Outboxes', pkInt(rd.available_boxes) + ' of ' + pkInt(rd.total_boxes)), rmKv('Available Outbox CBM', rcn3(rd.available_cbm)), rmKv('Hold Reason', esc(rd.hold_reason))].join('') + '</div>' +
      (rd.status === 'On Hold' ? '<div class="banner warn">On Hold: these cartons are excluded from the dispatch-ready figures until the entry is marked Ready again.</div>' : '') +
      (rd.status === 'Packed' ? '<div class="banner">Packing is complete but this entry has not been approved. Mark it Ready for Dispatch to make it available to the Dispatch Department.</div>' : '') +
      '<div class="dr-act-row">' + acts.join('') + '<a class="btn" href="#" id="ac-pk">Open packing entry</a></div>' +
      '<h3 class="rd-sub">Pad size and carton balance</h3>' + tbl + '<h3 class="rd-sub">Dispatch links</h3>' + dl +
      '<h3 class="rd-sub">Readiness history</h3>' + (g.status_log.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>When</th><th>By</th><th>Change</th><th>Reason</th></tr></thead><tbody>' + g.status_log.map((l) => '<tr><td>' + fmtTs(l.changed_at) + '</td><td>' + esc(l.changed_by) + '</td><td>' + esc(l.from_status) + ' → ' + esc(l.to_status) + '</td><td>' + esc(l.reason) + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('No readiness changes yet.')) +
      '<h3 class="rd-sub">Audit trail</h3>' + rmAuditHtml(g.history);
    if ($('#ac-pk', ov)) $('#ac-pk', ov).onclick = (e) => { e.preventDefault(); dr.close(); pkView(id); };
    const apply = async (action, reason) => { await api('pack.readiness', { entry_id: id, action, reason: reason || '', expected_status: h.status }); changed = true; toast(action === 'ready' ? id + ' is Ready for Dispatch.' : id + ' is On Hold.'); render(); };
    if ($('#ac-ready', ov)) $('#ac-ready', ov).onclick = async (e) => { const b = e.currentTarget; b.disabled = true; try { await apply('ready'); } catch (er) { b.disabled = false; toast(er.message, 'err'); } };
    if ($('#ac-hold', ov)) $('#ac-hold', ov).onclick = () => pkReason('Put ' + id + ' On Hold', 'Say why these cartons cannot be dispatched: a quality issue, a quantity discrepancy, a documentation issue or another reason. It is recorded in the history.', 'Put On Hold', false, (reason) => apply('hold', reason));
  }
  dr.onClose = () => { if (changed && onChange) onChange(); };
  await render();
}

/* ====================================================== Packing Report ====================================================== */
const PKR_MODES = [['daily', 'Daily Report'], ['weekly', 'Weekly Report'], ['monthly', 'Monthly Report'], ['custom', 'Custom Date Range']];
const PKR_GROUPS = [['date', 'Date Wise'], ['party', 'Customer Wise'], ['order', 'Sales Order Wise'], ['model', 'Model Wise'], ['source', 'Source Wise'], ['size', 'Pad Size Wise'], ['resin', 'Resin Wise'], ['flute', 'Flute Wise'], ['gsm', 'GSM Wise']];
const PKR_METRICS = [['pads', 'Packed Pads', 'pcs'], ['pad_cbm', 'Pad CBM', 'CBM'], ['outboxes', 'Outboxes', 'cartons'], ['outbox_cbm', 'Outbox CBM', 'CBM']];
const PKR_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pkrIsCbm = (m) => m === 'pad_cbm' || m === 'outbox_cbm';
const pkrFmt = (m, v) => (pkrIsCbm(m) ? dcN2(v) : pkInt(v));
const pkrDash = '<span class="muted">—</span>';
/* Every column the register can show. `hide` = hidden until chosen in Columns; `nox` = screen only (left out of CSV / Excel, which carry the separate size columns instead). */
const PKR_COLS = [
  { key: 'packing_entry_id', label: 'Packing Entry ID', v: (r) => r.packing_entry_id, html: (r) => '<a href="#" class="lnk mono" data-pkview="' + esc(r.packing_entry_id) + '">' + esc(r.packing_entry_id) + '</a>' },
  { key: 'packing_date', label: 'Packing Date', v: (r) => r.packing_date, html: (r) => '<span class="po-nw">' + esc(fmtDate(r.packing_date)) + '</span>' },
  { key: 'source_type', label: 'Source Type', v: (r) => pkSrcLabel(r.source_type), html: (r) => esc(pkSrcLabel(r.source_type)) },
  { key: 'source_id', label: 'Source ID', v: (r) => r.source_id, html: (r) => '<span class="mono">' + esc(r.source_id) + '</span>' },
  { key: 'order_id', label: 'Sales Order ID', hide: 1, v: (r) => r.order_id, html: (r) => (r.order_id ? '<span class="mono">' + esc(r.order_id) + '</span>' : pkrDash) },
  { key: 'party_name', label: 'Customer / Party', v: (r) => r.party_name, html: (r) => (r.party_name ? esc(r.party_name) : pkrDash) },
  { key: 'model_name', label: 'Model', v: (r) => r.model_name, html: (r) => (r.model_name ? '<span class="po-nw">' + esc(r.model_name) + '</span>' : pkrDash) },
  { key: 'component', label: 'Pad Type', v: (r) => r.component, html: (r) => (r.component ? esc(r.component) : pkrDash) },
  { key: 'dims', label: 'Pad Size (L × W × T mm)', nox: 1, v: (r) => pkoDims(r), html: (r) => '<span class="po-nw">' + esc(pkoDims(r)) + '</span>', sv: (r) => r.length_mm * 1e8 + r.width_mm * 1e4 + r.thickness_mm },
  { key: 'length_mm', label: 'Pad Length (mm)', hide: 1, num: 1, n: 'int', v: (r) => r.length_mm, html: (r) => pkQ(r.length_mm) },
  { key: 'width_mm', label: 'Pad Width (mm)', hide: 1, num: 1, n: 'int', v: (r) => r.width_mm, html: (r) => pkQ(r.width_mm) },
  { key: 'thickness_mm', label: 'Thickness (mm)', hide: 1, num: 1, n: 'int', v: (r) => r.thickness_mm, html: (r) => pkQ(r.thickness_mm) },
  { key: 'resin', label: 'Resin', hide: 1, v: (r) => r.resin, html: (r) => (r.resin ? esc(r.resin) : pkrDash) },
  { key: 'flute', label: 'Flute', hide: 1, v: (r) => r.flute, html: (r) => (r.flute ? esc(r.flute) : pkrDash) },
  { key: 'gsm', label: 'GSM', hide: 1, v: (r) => r.gsm, html: (r) => (r.gsm ? esc(r.gsm) : '<span class="muted" title="GSM is not recorded for pads">—</span>') },
  { key: 'packed_pcs', label: 'Packed Pieces', num: 1, n: 'int', v: (r) => r.packed_pcs, html: (r) => pkInt(r.packed_pcs) },
  { key: 'total_outboxes', label: 'Outboxes', num: 1, n: 'int', v: (r) => r.total_outboxes, html: (r) => pkInt(r.total_outboxes) },
  { key: 'pad_cbm', label: 'Pad CBM', num: 1, n: 'cbm', v: (r) => r.pad_cbm, html: (r) => dcN2(r.pad_cbm) },
  { key: 'outbox_cbm', label: 'Outbox CBM', num: 1, n: 'cbm', v: (r) => r.outbox_cbm, html: (r) => dcN2(r.outbox_cbm) },
  { key: 'outbox_dims', label: 'Outbox Size (L × W × H mm)', hide: 1, v: (r) => pkoBox(r), html: (r) => '<span class="po-nw">' + esc(pkoBox(r)) + '</span>', sv: (r) => r.outbox_length_mm * 1e8 + r.outbox_width_mm * 1e4 + r.outbox_height_mm },
  { key: 'pads_per_outbox', label: 'Pads per Outbox', hide: 1, num: 1, n: 'int', v: (r) => r.pads_per_outbox, html: (r) => pkInt(r.pads_per_outbox) },
  { key: 'full_outboxes', label: 'Full Outboxes', hide: 1, num: 1, n: 'int', v: (r) => r.full_outboxes, html: (r) => pkInt(r.full_outboxes) },
  { key: 'partial_pads', label: 'Partial Outbox Pcs', hide: 1, num: 1, n: 'int', v: (r) => r.partial_pads, html: (r) => pkInt(r.partial_pads) },
  { key: 'remarks', label: 'Remarks', hide: 1, v: (r) => r.remarks, html: (r) => (r.remarks ? '<span class="pr-rem" title="' + esc(r.remarks) + '">' + esc(r.remarks) + '</span>' : pkrDash) },
  { key: 'status', label: 'Packing Status', hide: 1, v: (r) => r.status, html: (r) => pkoPill(r.status) }];
PKR_COLS.forEach((c) => { c.sortVal = c.sv || c.v; c.get = c.v; });
const PKR_XCOLS = PKR_COLS.filter((c) => !c.nox);
const pkrDefaultHidden = () => { const h = {}; PKR_COLS.forEach((c) => { if (c.hide) h[c.key] = 1; }); return h; };
const pkrGroupLabel = (d) => PKR_GROUPS.filter((g) => g[0] === d.group_by)[0][1];
const pkrRangeText = (p) => (p.start === p.end ? fmtDate(p.start) : fmtDate(p.start) + ' – ' + fmtDate(p.end));
/** Y-axis scale: the smallest 1 / 2 / 5 × 10^k step whose four divisions reach the largest value. */
function pkrScale(mx) {
  if (!(mx > 0)) return { step: 1, max: 4 };
  for (let k = -3; k < 12; k++) for (const f of [1, 2, 5]) { const step = f * Math.pow(10, k); if (step * 4 >= mx - 1e-9) return { step, max: step * 4 }; }
  return { step: mx / 4, max: mx };
}
function pkrChart(d, metric) {
  const mdef = PKR_METRICS.filter((m) => m[0] === metric)[0], bk = d.chart.buckets, n = bk.length, cbm = pkrIsCbm(metric);
  const sc = pkrScale(Math.max.apply(null, bk.map((b) => b[metric]).concat([0]))), W = 620, H = 236, L = cbm ? 56 : 52, R = 8, T = 18, B = 34, pw = W - L - R, ph = H - T - B, slot = pw / Math.max(n, 1), bw = Math.min(46, slot * 0.62);
  const tickFmt = (v) => (cbm ? dcN2(v) : pkInt(Math.round(v)));
  const lab = (b) => (d.chart.unit === 'entry' ? (n <= 6 ? b.key : b.key.slice(-9)) : d.chart.unit === 'week' ? fmtDate(b.key).slice(0, 6) : new Date(b.key + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }));
  const every = Math.max(1, Math.ceil(n / 12)); let g = '', bars = '', xl = '';
  for (let i = 0; i <= 4; i++) { const y = T + ph - (ph * i / 4), v = sc.step * i; g += '<line class="pr-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="pr-yl" x="' + (L - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + tickFmt(v) + '</text>'; }
  bk.forEach((b, i) => {
    const v = b[metric], h = sc.max > 0 ? ph * v / sc.max : 0, x = L + slot * i + (slot - bw) / 2, y = T + ph - h, tip = (d.chart.unit === 'entry' ? b.key : fmtDate(b.key)) + ': ' + pkrFmt(metric, v) + ' ' + mdef[2];
    bars += '<g><title>' + esc(tip) + '</title><rect class="pr-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(h, v > 0 ? 1 : 0).toFixed(1) + '" rx="2"/>' + (n <= 14 && v > 0 ? '<text class="pr-vl" x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle">' + pkrFmt(metric, v) + '</text>' : '') + '</g>';
    if (i % every === 0) xl += '<text class="pr-xl" x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle">' + esc(lab(b)) + '</text>';
  });
  return '<svg class="pr-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Packing volume trend: ' + esc(mdef[1]) + '">' + g + bars + xl + '</svg>' +
    '<div class="small muted pk-unit">' + esc(mdef[1]) + ' (' + mdef[2] + ') · ' + (d.chart.unit === 'entry' ? 'one bar per packing entry' : d.chart.unit === 'week' ? 'one bar per week (Monday start)' : 'one bar per day') + '</div>';
}
/** Grouped summary: an entry with several sizes or models counts once per group, so the total row counts each entry once for the whole report. */
function pkrGroupTable(d, list, label, id, dateKeys) {
  if (!list.length) return rmNone('No packing in this period.');
  const t = list.reduce((a, g) => ({ pads: a.pads + g.pads, pad_cbm: a.pad_cbm + g.pad_cbm, outboxes: a.outboxes + g.outboxes, outbox_cbm: a.outbox_cbm + g.outbox_cbm }), { pads: 0, pad_cbm: 0, outboxes: 0, outbox_cbm: 0 });
  const split = list.reduce((a, g) => a + g.entries, 0) !== d.kpi.entries;
  return '<div class="tbl-wrap pr-gw"><table class="t pk-t pr-gt" id="' + id + '"><thead><tr><th>' + esc(label) + '</th><th class="num">Packing Entries</th><th class="num">Packed Pads (pcs)</th><th class="num">Pad CBM</th><th class="num">Outboxes</th><th class="num">Outbox CBM</th></tr></thead><tbody>' +
    list.map((g) => '<tr><td>' + (dateKeys ? '<span class="po-nw">' + esc(fmtDate(g.key)) + '</span>' : esc(g.label)) + (g.sub ? '<div class="small muted">' + esc(g.sub) + '</div>' : '') + '</td><td class="num">' + g.entries + '</td><td class="num">' + pkInt(g.pads) + '</td><td class="num">' + dcN2(g.pad_cbm) + '</td><td class="num">' + pkInt(g.outboxes) + '</td><td class="num">' + dcN2(g.outbox_cbm) + '</td></tr>').join('') +
    '</tbody><tfoot><tr class="cut-tot pr-tot"><td><b>Total</b></td><td class="num"><b>' + d.kpi.entries + '</b></td><td class="num"><b>' + pkInt(t.pads) + '</b></td><td class="num"><b>' + dcN2(t.pad_cbm) + '</b></td><td class="num"><b>' + pkInt(t.outboxes) + '</b></td><td class="num"><b>' + dcN2(t.outbox_cbm) + '</b></td></tr></tfoot></table></div>' +
    (split ? '<div class="small muted pr-note">A packing entry that spans several groups appears in each of them; the total counts every entry once.</div>' : '');
}

async function pageReport(root) {
  let meta; try { meta = await pkMeta(); } catch (e) { root.innerHTML = pageHead('Packing Report', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  if (!PKR.date) { PKR.date = meta.today; PKR.month = meta.today.slice(0, 7); PKR.start = meta.today.slice(0, 8) + '01'; PKR.end = meta.today; }
  Object.assign(PKR, { party: PKR.party || '', model: PKR.model || '', rq: PKR.rq || '', hidden: PKR.hidden || pkrDefaultHidden(), opts: PKR.opts || { parties: [], models: [] } });
  const years = []; for (let y = +meta.today.slice(0, 4); y >= +meta.today.slice(0, 4) - 6; y--) years.push(y); let seq = 0, optSig = '';
  root.innerHTML = pageHead('Packing Report', 'Analysis of packing entries, packed quantities, outboxes and volume. Built from saved packing entries by packing date; cancelled entries are left out.',
    '<button class="btn" id="rp-xlsx" type="button">' + icon('save') + 'Export Excel</button><button class="btn" id="rp-csv" type="button">' + icon('save') + 'Export CSV</button><button class="btn" id="rp-print" type="button">' + icon('print') + 'Print Report</button>').replace('class="page-head"', 'class="page-head po-head"') +
    '<div class="panel pr-top"><div class="pb cn-period"><div class="seg" id="rp-tabs" role="tablist">' + PKR_MODES.map((m) => '<button role="tab" data-m="' + m[0] + '" class="' + (PKR.mode === m[0] ? 'on' : '') + '" aria-selected="' + (PKR.mode === m[0]) + '">' + m[1] + '</button>').join('') + '</div>' +
    '<div class="cn-nav" id="rp-pick"></div><div class="cn-range pr-range" id="rp-range"></div></div></div>' +
    '<div class="panel po-fp"><div class="po-fh"><span class="po-ft">' + PO_I.filter + ' Filters</span><button class="btn sm po-ftog" id="rp-ftog" aria-expanded="true">Hide filters</button></div><div class="po-fbody" id="rp-fb"><div class="po-frow pr-frow" id="rp-f"></div></div></div>' +
    '<div id="rp-body" class="loading">Loading…</div>';
  const pick = $('#rp-pick', root);
  function drawPick() {
    const m = PKR.mode;
    pick.innerHTML = m === 'daily' ? '<div class="f"><label for="rp-d">Date</label><input id="rp-d" type="date" value="' + esc(PKR.date) + '"></div>'
      : m === 'weekly' ? '<div class="f"><label for="rp-d">Any date in the week</label><input id="rp-d" type="date" value="' + esc(PKR.date) + '"></div><div class="small muted cn-note">Weeks run Monday to Sunday.</div>'
      : m === 'monthly' ? '<div class="f"><label for="rp-mo">Month</label>' + rmSel('id="rp-mo"', PKR_MONTHS.map((x, i) => [String(i + 1).padStart(2, '0'), x]), PKR.month.slice(5, 7), false) + '</div><div class="f"><label for="rp-yr">Year</label>' + rmSel('id="rp-yr"', years.map((y) => [String(y), String(y)]), PKR.month.slice(0, 4), false) + '</div>'
      : '<div class="f"><label for="rp-a">From Date</label><input id="rp-a" type="date" value="' + esc(PKR.start) + '"></div><div class="f"><label for="rp-b">To Date</label><input id="rp-b" type="date" value="' + esc(PKR.end) + '"></div><div class="small cn-note pk-over" id="rp-err"></div>';
    $$('#rp-d, #rp-mo, #rp-yr, #rp-a, #rp-b', pick).forEach((x) => x.onchange = () => {
      if (x.id === 'rp-d') PKR.date = x.value || meta.today; if (x.id === 'rp-mo' || x.id === 'rp-yr') PKR.month = $('#rp-yr', pick).value + '-' + $('#rp-mo', pick).value; if (x.id === 'rp-a') PKR.start = x.value; if (x.id === 'rp-b') PKR.end = x.value; PKR.tbl.page = 1; load();
    });
  }
  function drawFilters() {
    const o = PKR.opts;
    $('#rp-f', root).innerHTML = '<div class="f"><label for="rp-src">Source</label>' + rmSel('id="rp-src"', [['Daily Production', 'Daily Production ID'], ['Sales Order', 'Sales Order ID']], PKR.source_type, 'All Sources') + '</div>' +
      '<div class="f"><label for="rp-grp">Group By</label>' + rmSel('id="rp-grp"', PKR_GROUPS, PKR.group_by, false) + '</div>' +
      '<div class="f"><label for="rp-party">Customer / Party</label>' + rmSel('id="rp-party"', o.parties.map((x) => [x, x]), PKR.party, 'All Customers') + '</div>' +
      '<div class="f"><label for="rp-model">Model</label>' + rmSel('id="rp-model"', o.models.map((x) => [x, x]), PKR.model, 'All Models') + '</div>' +
      '<div class="f"><label for="rp-q">Search</label><input id="rp-q" type="search" placeholder="Packing Entry ID, Sales Order ID, Production ID" value="' + esc(PKR.q) + '" autocomplete="off"></div>' +
      '<div class="f po-fb"><label>&nbsp;</label><span><button class="btn" id="rp-clear" type="button">Clear Filters</button><button class="btn primary" id="rp-apply" type="button">Apply Filters</button></span></div>';
    $('#rp-src', root).onchange = (e) => { PKR.source_type = e.target.value; PKR.tbl.page = 1; load(); };
    $('#rp-grp', root).onchange = (e) => { PKR.group_by = e.target.value; load(); };
    $('#rp-party', root).onchange = (e) => { PKR.party = e.target.value; PKR.tbl.page = 1; load(); };
    $('#rp-model', root).onchange = (e) => { PKR.model = e.target.value; PKR.tbl.page = 1; load(); };
    $('#rp-q', root).oninput = debounce((e) => { PKR.q = e.target.value.trim(); PKR.tbl.page = 1; load(); }, 250);
    $('#rp-apply', root).onclick = () => { PKR.q = $('#rp-q', root).value.trim(); PKR.tbl.page = 1; load(); };
    $('#rp-clear', root).onclick = clear;
  }
  function clear() { Object.assign(PKR, { source_type: '', q: '', party: '', model: '', rq: '', group_by: 'date' }); PKR.tbl.page = 1; drawFilters(); load(); }
  const filtOn = () => !!(PKR.source_type || PKR.q || PKR.party || PKR.model);
  const params = () => ({ mode: PKR.mode, date: PKR.date, month: PKR.month, start: PKR.start, end: PKR.end, source_type: PKR.source_type, q: PKR.q, party: PKR.party, model: PKR.model, group_by: PKR.group_by });
  $$('#rp-tabs button', root).forEach((b) => b.onclick = () => { PKR.mode = b.dataset.m; $$('#rp-tabs button', root).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); }); PKR.tbl.page = 1; drawPick(); load(); });
  $('#rp-f', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); PKR.q = $('#rp-q', root).value.trim(); PKR.tbl.page = 1; load(); } });
  $('#rp-ftog', root).onclick = () => { const b = $('#rp-fb', root), h = b.hidden = !b.hidden; $('#rp-ftog', root).textContent = h ? 'Show filters' : 'Hide filters'; $('#rp-ftog', root).setAttribute('aria-expanded', String(!h)); };
  if (window.innerWidth <= 700) { $('#rp-fb', root).hidden = true; $('#rp-ftog', root).textContent = 'Show filters'; $('#rp-ftog', root).setAttribute('aria-expanded', 'false'); }

  async function load() {
    const mine = ++seq, body = $('#rp-body', root), er = $('#rp-err', root); if (er) er.textContent = '';
    if (PKR.mode === 'custom') { if (!PKR.start || !PKR.end) { if (er) er.textContent = 'Enter both dates.'; return; } if (PKR.start > PKR.end) { if (er) er.textContent = 'The From Date cannot be later than the To Date.'; return; } }
    let d; try { d = await api('pack.rpt', params()); } catch (e) { if (mine === seq && root.contains(body)) { body.className = ''; body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; } return; }
    if (mine !== seq || !root.contains(body)) return; PKR.data = d; body.className = '';
    const sig = JSON.stringify(d.options); if (sig !== optSig) { optSig = sig; PKR.opts = d.options; const keep = $('#rp-q', root) && document.activeElement === $('#rp-q', root); if (!keep) drawFilters(); }
    draw(d);
  }
  function draw(d) {
    const p = d.period, k = d.kpi, body = $('#rp-body', root), gl = pkrGroupLabel(d), ml = PKR_MODES.filter((m) => m[0] === p.mode)[0][1], ent = k.entries + ' packing entr' + (k.entries === 1 ? 'y' : 'ies');
    $('#rp-range', root).innerHTML = '<b>' + esc(ml) + '</b><div class="small muted">' + esc(pkrRangeText(p)) + ' · ' + ent + '</div>';
    const kpis = '<div class="kgrid po-k4n" id="rp-kpis">' + poKard('po-k1', PO_I.part, 'Total Packed Pads', pkInt(k.pads), 'pcs', ent) + poKard('po-k4', DC_I.cbm, 'Pad CBM', dcN2(k.pad_cbm), 'CBM', 'Volume of packed pads') +
      poKard('po-k2', DC_I.box, 'Total Outboxes', pkInt(k.outboxes), 'cartons', 'Partial cartons count as one') + poKard('po-k3', DC_I.cbm, 'Outbox CBM', dcN2(k.outbox_cbm), 'CBM', 'Shipping volume') + '</div>';
    if (!d.rows.length) {
      body.innerHTML = kpis + '<div class="panel"><div class="pb"><div class="empty"><b>No packing was recorded for the selected period.</b><div class="small muted">' + (filtOn() ? 'Try a different period or clear the filters.' : 'Try a different period. Packing appears here once a Daily Packing Entry is saved.') + '</div><span class="pr-ea"><button class="btn" id="rp-e-period" type="button">Change period</button>' + (filtOn() ? '<button class="btn primary" id="rp-e-clear" type="button">Clear Filters</button>' : '') + '</span></div></div></div>';
      $('#rp-e-period', body).onclick = () => { const f = $('#rp-d, #rp-mo, #rp-a', root); if (f) f.focus(); }; const c = $('#rp-e-clear', body); if (c) c.onclick = clear;
      ['rp-xlsx', 'rp-csv', 'rp-print'].forEach((i) => { $('#' + i, root).disabled = true; }); return;
    }
    ['rp-xlsx', 'rp-csv', 'rp-print'].forEach((i) => { $('#' + i, root).disabled = false; });
    body.innerHTML = kpis +
      '<div class="pr-two"><div class="panel"><div class="ph"><h3>Packing Volume Trend</h3><div class="seg pk-seg pk-metric" id="rp-metric" role="group" aria-label="Trend metric">' + PKR_METRICS.map((m) => '<button data-k="' + m[0] + '" class="' + (PKR.metric === m[0] ? 'on' : '') + '">' + m[1] + '</button>').join('') + '</div></div><div class="pb" id="rp-chart">' + pkrChart(d, PKR.metric) + '</div></div>' +
      '<div class="panel"><div class="ph"><div><h3>Grouped Packing Summary</h3><div class="small muted">' + esc(gl) + ' · from size-level packing lines</div></div></div><div class="pb">' + pkrGroupTable(d, d.groups, gl.replace(/ Wise$/, ''), 'rp-gt', d.group_by === 'date') + '</div></div></div>' +
      (p.mode === 'monthly' ? '<div class="pk-two"><div class="panel"><div class="ph"><h3>Party-wise Summary</h3></div><div class="pb">' + pkrGroupTable(d, d.summaries.party, 'Party', 'rp-pt') + '</div></div><div class="panel"><div class="ph"><h3>Dimension-wise Summary</h3></div><div class="pb">' + pkrGroupTable(d, d.summaries.size, 'Pad size (L × W × T mm)', 'rp-st') + '</div></div></div>' : '') +
      '<div class="panel pr-regp"><div class="ph po-rh"><h3>Detailed Packing Register</h3><span class="po-chip" id="rp-count"></span><span class="muted small">One line per pad size</span><span class="grow"></span><label class="pr-rs"><span class="sr-only">Search in packing entries</span><input id="rp-rq" type="search" placeholder="Search in packing entries…" value="' + esc(PKR.rq) + '" autocomplete="off"></label><span id="rp-cols"></span></div><div class="pb cut-reg" id="rp-reg"></div></div>';
    $$('#rp-metric button', body).forEach((b) => b.onclick = () => { PKR.metric = b.dataset.k; $$('#rp-metric button', body).forEach((x) => x.classList.toggle('on', x === b)); $('#rp-chart', body).innerHTML = pkrChart(d, PKR.metric); });
    colsCtl($('#rp-cols', body), PKR_COLS, PKR.hidden, () => drawReg(d));
    $('#rp-rq', body).oninput = debounce((e) => { PKR.rq = e.target.value.trim(); PKR.tbl.page = 1; drawReg(d); }, 200);
    drawReg(d);
  }
  function drawReg(d) {
    const box = $('#rp-reg', root); if (!box) return;
    const q = PKR.rq.toLowerCase(), rows = q ? d.rows.filter((r) => [r.packing_entry_id, r.source_id, r.order_id, r.party_name, r.model_name, r.component, pkoDims(r), r.resin, r.flute].join(' ').toLowerCase().indexOf(q) >= 0) : d.rows;
    $('#rp-count', root).textContent = q ? rows.length + ' of ' + d.rows.length + ' lines' : d.rows.length + ' line' + (d.rows.length === 1 ? '' : 's');
    if (!rows.length) { box.innerHTML = '<div class="empty"><b>No lines match the table search.</b><div class="small muted">The search only narrows this table; the totals above still cover the whole report.</div></div>'; return; }
    const cols = PKR_COLS.filter((c) => !PKR.hidden[c.key]), t = tableHtml(cols, rows, { state: PKR.tbl, pageSize: 25, compact: 1, noun: 'line', perOptions: [10, 25, 50, 100] });
    const tot = rows.reduce((a, r) => ({ p: a.p + r.packed_pcs, o: a.o + r.total_outboxes, pc: a.pc + r.pad_cbm, oc: a.oc + r.outbox_cbm }), { p: 0, o: 0, pc: 0, oc: 0 }), foot = {};
    box.innerHTML = t.html; bindTable(box, PKR.tbl, () => drawReg(d)); pkoBindView(box);
    const tb = $('table.t', box), tf = document.createElement('tfoot'), lead = cols.findIndex((c) => c.num || c.n);
    tf.innerHTML = '<tr class="cut-tot pr-tot">' + cols.map((c, i) => '<td class="' + (c.num ? 'num' : '') + '">' + (i === 0 ? '<b>Total' + (q ? ' (filtered lines)' : '') + '</b>' : c.key === 'packed_pcs' ? '<b>' + pkInt(tot.p) + '</b>' : c.key === 'total_outboxes' ? '<b>' + pkInt(tot.o) + '</b>' : c.key === 'pad_cbm' ? '<b>' + dcN2(tot.pc) + '</b>' : c.key === 'outbox_cbm' ? '<b>' + dcN2(tot.oc) + '</b>' : '') + '</td>').join('') + '</tr>';
    if (tb) tb.appendChild(tf); void lead; void foot;
  }
  drawPick(); drawFilters();
  $('#rp-csv', root).onclick = () => PKR.data && pkrExportCsv(PKR.data);
  $('#rp-xlsx', root).onclick = () => PKR.data && pkrExportXlsx(PKR.data);
  $('#rp-print', root).onclick = () => PKR.data && pkrPrint(PKR.data);
  load();
}

/* ---------------------------------------------------------------- exports: the SAME data that is on screen (period, source, search, grouping) ---------------------------------------------------------------- */
function pkrInfo(d) {
  const p = d.period, gl = pkrGroupLabel(d), ml = PKR_MODES.filter((m) => m[0] === p.mode)[0][1], f = d.filters;
  return [['Report', 'Packing Report · ' + ml], ['Period', p.start + (p.end !== p.start ? ' to ' + p.end : '') + ' (packing date, both dates included)'], ['Source', f.source_type ? pkSrcLabel(f.source_type) : 'All Sources'], ['Customer / Party', f.party || 'All Customers'], ['Model', f.model || 'All Models'], ['Group By', gl], ['Search', f.q || '—'], ['Generated', (d.generated_at || '').replace('T', ' ').slice(0, 16) + ' IST'], ['Packing entries', d.kpi.entries]];
}
function pkrKpiRows(d) { const k = d.kpi; return [['Total Packed Pads', k.pads], ['Pad CBM', k.pad_cbm], ['Total Outboxes', k.outboxes], ['Outbox CBM', k.outbox_cbm]]; }
const pkrGroupHead = (d) => [pkrGroupLabel(d).replace(/ Wise$/, ''), 'Packing Entries', 'Packed Pads (pcs)', 'Pad CBM', 'Outboxes', 'Outbox CBM'];
const pkrGroupRow = (d, g) => [d.group_by === 'size' && g.sub ? g.label + ' (' + g.sub + ')' : g.label, g.entries, g.pads, g.pad_cbm, g.outboxes, g.outbox_cbm];
const pkrGroupTotal = (d) => ['Total', d.kpi.entries, d.groups.reduce((a, g) => a + g.pads, 0), d.groups.reduce((a, g) => a + g.pad_cbm, 0), d.groups.reduce((a, g) => a + g.outboxes, 0), d.groups.reduce((a, g) => a + g.outbox_cbm, 0)];
/** The register in the export is the whole report (every line of the period and filters), in the column order of the screen, with the separate size columns instead of the combined one. */
function pkrExportCsv(d) {
  const f2 = (v) => Number(v).toFixed(2), kp = pkrKpiRows(d).map((r) => [r[0], /CBM/.test(r[0]) ? f2(r[1]) : r[1]]), cbmCol = (i) => i === 3 || i === 5;
  const m = [['PACKING REPORT'], ...pkrInfo(d), [], ['REPORT SUMMARY'], ...kp, [], ['GROUPED SUMMARY'], pkrGroupHead(d), ...d.groups.map((g) => pkrGroupRow(d, g).map((v, i) => (cbmCol(i) ? f2(v) : v))), pkrGroupTotal(d).map((v, i) => (cbmCol(i) ? f2(v) : v)), [], ['DETAILED PACKING REGISTER'], PKR_XCOLS.map((c) => c.label),
    ...d.rows.map((r) => PKR_XCOLS.map((c) => (c.n === 'cbm' ? f2(c.v(r)) : c.v(r))))];
  prrCsv('packing-report-' + d.period.mode, m);
}
function pkrPrint(d) {
  if (window.__PREVIEW) { toast('Printing is switched off in the preview. The deployed app prints this report on A4.', 'err'); return; }
  const th = (a) => '<tr>' + a.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr>', row = (a, cls) => '<tr>' + a.map((x, i) => '<td class="' + (typeof x === 'number' ? 'num' : '') + '">' + esc(x) + '</td>').join('') + '</tr>';
  const root = $('#printroot'); if (!root) return;
  root.innerHTML = '<div class="printdoc pk-print"><div class="ph-top"><div class="co"><b>VGS<i>IPL</i></b><div>Packing Report</div></div><div class="so"><div class="id">' + esc(PKR_MODES.filter((m) => m[0] === d.period.mode)[0][1]) + '</div><div>' + esc(d.period.start + (d.period.end !== d.period.start ? ' to ' + d.period.end : '')) + '</div></div></div>' +
    '<table>' + pkrInfo(d).map((r) => '<tr><th style="width:28%">' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>').join('') + '</table>' +
    '<h3>Summary</h3><table>' + pkrKpiRows(d).map((r) => '<tr><th style="width:40%">' + esc(r[0]) + '</th><td class="num">' + (/CBM/.test(r[0]) ? Number(r[1]).toFixed(2) : pkInt(r[1])) + '</td></tr>').join('') + '</table>' +
    '<h3>Grouped summary</h3><table>' + th(pkrGroupHead(d)) + d.groups.map((g) => row(pkrGroupRow(d, g).map((v, i) => (i === 3 || i === 5 ? Number(v).toFixed(2) : v)))).join('') + '<tr class="tot">' + pkrGroupTotal(d).map((v, i) => '<td class="num"><b>' + esc(i === 3 || i === 5 ? Number(v).toFixed(2) : v) + '</b></td>').join('') + '</tr></table>' +
    '<h3>Detailed packing register</h3><table class="pk-print-reg"><thead>' + th(PKR_XCOLS.map((c) => c.label)) + '</thead><tbody>' + d.rows.map((r) => row(PKR_XCOLS.map((c) => (c.n === 'cbm' ? Number(c.v(r)).toFixed(2) : c.v(r))))).join('') + '</tbody></table>' +
    '<div class="foot"><span>Generated ' + esc((d.generated_at || '').replace('T', ' ').slice(0, 16)) + ' IST</span><span>VGSIPL Manufacturing ERP</span></div></div>';
  const done = () => { root.innerHTML = ''; window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); setTimeout(done, 1500);
}

/* ---- a small .xlsx writer: stored (uncompressed) zip + SpreadsheetML, no libraries. Opens in Excel, Google Sheets and LibreOffice. ---- */
let PKX_CRC = null;
function pkxCrc(b) { if (!PKX_CRC) { PKX_CRC = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; PKX_CRC[n] = c >>> 0; } } let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = PKX_CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function pkxZip(files) {
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  files.forEach((f) => {
    const nm = enc.encode(f.name), data = enc.encode(f.text), crc = pkxCrc(data), lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, 0, true); lh.setUint16(12, 33, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), nm, data);
    const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, 0, true); ch.setUint16(14, 33, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    cen.push(new Uint8Array(ch.buffer), nm); off += 30 + nm.length + data.length;
  });
  const csz = cen.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csz, true); end.setUint32(16, off, true);
  return new Blob(parts.concat(cen, [new Uint8Array(end.buffer)]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const pkxEsc = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pkxCol = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
/** Cells: a string, a number, or {v, s} with s = style (1 header, 2 CBM 0.000, 3 whole number, 4 bold). */
function pkxSheet(rows, widths) {
  const cells = (r, ri) => r.map((c, ci) => { const o = c !== null && typeof c === 'object' ? c : { v: c }, v = o.v, ref = pkxCol(ci) + (ri + 1), s = o.s ? ' s="' + o.s + '"' : '';
    if (v === '' || v === null || v === undefined) return ''; return typeof v === 'number' && isFinite(v) ? '<c r="' + ref + '"' + s + '><v>' + v + '</v></c>' : '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + pkxEsc(v) + '</t></is></c>'; }).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' + rows.map((r, ri) => '<row r="' + (ri + 1) + '">' + cells(r, ri) + '</row>').join('') + '</sheetData></worksheet>';
}
function pkxWorkbook(sheets) {
  const files = [
    { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' },
    { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map((s, i) => '<sheet name="' + pkxEsc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="0.000"/><numFmt numFmtId="165" formatCode="dd\-mmm\-yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE8F5"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>' }];
  sheets.forEach((s, i) => files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: pkxSheet(s.rows, s.widths) }));
  return pkxZip(files);
}
function pkrWorkbookSheets(d) {
  const H = (a) => a.map((v) => ({ v, s: 1 })), B = (v) => ({ v, s: 4 }), cbmCol = (i) => i === 3 || i === 5;
  const sum = [[B('PACKING REPORT')], ...pkrInfo(d).map((r) => [B(r[0]), r[1]]), [], [B('REPORT SUMMARY')], ...pkrKpiRows(d).map((r) => [r[0], { v: r[1], s: /CBM/.test(r[0]) ? 5 : 3 }])];
  const grp = [H(pkrGroupHead(d)), ...d.groups.map((g) => pkrGroupRow(d, g).map((v, i) => (cbmCol(i) ? { v, s: 5 } : i >= 1 ? { v, s: 3 } : v))), pkrGroupTotal(d).map((v, i) => (i === 0 ? B(v) : { v, s: cbmCol(i) ? 5 : 3 }))];
  const reg = [H(PKR_XCOLS.map((c) => c.label)), ...d.rows.map((r) => PKR_XCOLS.map((c) => { const v = c.v(r); return c.n === 'cbm' ? { v, s: 5 } : c.n === 'int' ? { v, s: 3 } : v; })),
    PKR_XCOLS.map((c, i) => (i === 0 ? B('Total') : c.key === 'packed_pcs' ? { v: d.kpi.pads, s: 3 } : c.key === 'total_outboxes' ? { v: d.kpi.outboxes, s: 3 } : c.key === 'pad_cbm' ? { v: d.kpi.pad_cbm, s: 5 } : c.key === 'outbox_cbm' ? { v: d.kpi.outbox_cbm, s: 5 } : ''))];
  return [{ name: 'Report Summary', rows: sum, widths: [26, 60] }, { name: 'Grouped Summary', rows: grp, widths: [34, 16, 18, 12, 12, 14] }, { name: 'Detailed Packing Register', rows: reg, widths: PKR_XCOLS.map((c) => Math.max(12, c.label.length + 2)) }];
}
function pkrExportXlsx(d) {
  if (window.__PREVIEW) { toast('Excel download is switched off in the preview. It works in the deployed app; CSV export copies to the clipboard here.', 'err'); return; }
  const blob = pkxWorkbook(pkrWorkbookSheets(d)), a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = 'packing-report-' + d.period.mode + '-' + d.period.start + (d.period.end !== d.period.start ? '_to_' + d.period.end : '') + '.xlsx'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
