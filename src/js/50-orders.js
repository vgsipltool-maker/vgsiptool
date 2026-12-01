'use strict';
/* ---------- Order Status & Modifications: register, quick view, Excel export; then order detail and print ---------- */
const OR_F0 = { customer: '', brand: '', id: '', po: '', model: '', priority: '', type: '', status: '', from: '', to: '', kpi: '', rp: false };
const OR = { f: Object.assign({}, OR_F0), tbl: { sort: 'order_id', dir: 'desc' }, sel: {}, qv: '' };
const orderUrl = (id) => window.__PREVIEW ? id : (BOOT.base ? BOOT.base : location.origin + location.pathname) + '?order=' + encodeURIComponent(id);
const orIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/** One bucket per order for the summary cards, from the status AND the linked department records (the sales status itself is only moved by hand).
    Cancelled > Completed (every ordered piece dispatched) > Dispatched (some dispatch recorded) > Ready (packed pieces waiting) > In production > Awaiting planning. */
function orBucket(o, fu) {
  if (o.status === 'Cancelled') return 'cancelled';
  const live = fu && fu.ordered_pcs > 0;
  if (live && fu.dispatched_pcs >= fu.ordered_pcs) return 'completed';
  if (o.status === 'Dispatched' || (fu && fu.dispatched_pcs > 0)) return 'dispatched';
  if (o.status === 'Ready' || (fu && fu.packed_pcs > 0)) return 'ready';
  if (o.status === 'In Production' || o.status === 'Partially Ready' || (fu && (fu.cut_pcs > 0 || fu.produced_cbm > 0))) return 'prod';
  return 'await';
}
const OR_KPI = [
  { k: '', label: 'Total orders', note: 'Saved sales orders (drafts not counted)' },
  { k: 'draft', label: 'Draft', note: 'Saved, not yet a sales order' },
  { k: 'await', get label() { return S.meta && S.meta.planning_enabled === false ? 'Awaiting production' : 'Awaiting planning'; }, note: 'Nothing produced, cut or packed yet' },
  { k: 'prod', label: 'In production', note: 'Block production or cutting under way' },
  { k: 'ready', label: 'Ready for dispatch', note: 'Packed, none dispatched yet' },
  { k: 'dispatched', label: 'Dispatched', note: 'Some dispatched, balance pending' },
  { k: 'completed', label: 'Completed', note: 'Every ordered piece dispatched' },
  { k: 'cancelled', label: 'Cancelled', note: 'Cancelled orders' }
];
function orProgress(o, fu) {
  if (o.status === 'Cancelled') return '<span class="muted">—</span>';
  if (!fu || !(fu.ordered_pcs > 0)) return '<span class="muted" title="Progress is not available">—</span>';
  const pct = Math.min(100, Math.round(100 * fu.dispatched_pcs / fu.ordered_pcs));
  return '<div class="or-prog" title="Dispatched ' + inr(fu.dispatched_pcs, 0) + ' of ' + inr(fu.ordered_pcs, 0) + ' pieces (Dispatch Department records)"><div class="bar"><i style="width:' + pct + '%"></i></div><span class="small">' + pct + '% · ' + inr(fu.dispatched_pcs, 0) + ' / ' + inr(fu.ordered_pcs, 0) + '</span></div>';
}
function orFilterList(all, fuMap) {
  const f = OR.f, n = norm;
  return all.filter((o) => (!f.customer || n(o.customer_name).includes(n(f.customer))) && (!f.brand || n(o.brand_name).includes(n(f.brand))) && (!f.id || n(o.order_id).includes(n(f.id))) && (!f.po || n(o.customer_po).includes(n(f.po))) &&
    (!f.model || n(o.model_names).includes(n(f.model))) && (!f.priority || o.priority === f.priority) && (!f.type || o.entry_type === f.type) && (!f.status || o.status === f.status) && (!f.from || o.order_date >= f.from) && (!f.to || o.order_date <= f.to) &&
    (!f.rp || o.revision_pending) && (!f.kpi || f.kpi === 'draft' || orBucket(o, fuMap[o.order_id]) === f.kpi));
}

async function pageOrders(root) {
  const canNew = can('orders.create');
  root.innerHTML = pageHead('Order Status & Modifications', 'Every sales order, how far it has progressed and its revision trail.', (canNew ? '<a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : '')) +
    '<div id="or-kpi"></div>' +
    '<div class="toolbar or-filters">' +
      '<div class="f wide"><label for="or-c">Customer</label><input id="or-c" type="search" placeholder="Customer name" value="' + esc(OR.f.customer) + '"></div>' +
      '<div class="f"><label for="or-b">Brand</label><input id="or-b" type="search" value="' + esc(OR.f.brand) + '"></div>' +
      '<div class="f"><label for="or-i">Order ID</label><input id="or-i" type="search" placeholder="VGS-SO-…" value="' + esc(OR.f.id) + '"></div>' +
      '<div class="f"><label for="or-po">Customer PO</label><input id="or-po" type="search" value="' + esc(OR.f.po) + '"></div>' +
      '<div class="f"><label for="or-m">Model</label><input id="or-m" type="search" value="' + esc(OR.f.model) + '"></div>' +
      '<div class="f"><label for="or-p">Priority</label><select id="or-p"><option value="">All</option>' + S.meta.enums.priorities.map((x) => '<option' + (x === OR.f.priority ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
      '<div class="f"><label for="or-t">Entry type</label><select id="or-t"><option value="">All</option>' + S.meta.enums.entryTypes.map((x) => '<option' + (x === OR.f.type ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
      '<div class="f"><label for="or-s">Status</label><select id="or-s"><option value="">All</option>' + S.meta.enums.statuses.map((x) => '<option' + (x === OR.f.status ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
      '<div class="f"><label for="or-f">Date from</label><input id="or-f" type="date" value="' + esc(OR.f.from) + '"></div><div class="f"><label for="or-to">Date to</label><input id="or-to" type="date" value="' + esc(OR.f.to) + '"></div>' +
      '<label class="or-rp"><input type="checkbox" id="or-rp"' + (OR.f.rp ? ' checked' : '') + '> Revision pending only</label><button class="btn" id="or-x">Clear</button></div><div id="or-bar"></div><div id="or-body" class="loading">Loading…</div><div id="or-qv"></div>';
  let all, fuMap = {}, fuOk = true;
  try { all = (await api('orders.list')).orders; } catch (e) { $('#or-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  try { fuMap = (await api('orders.fulfilment')).orders || {}; } catch (e) { fuOk = false; }
  let drafts = []; if (can('drafts.list')) { try { drafts = (await api('drafts.list')).drafts; } catch (e) { drafts = []; } }
  const byId = {}; all.forEach((o) => { byId[o.order_id] = o; });
  Object.keys(OR.sel).forEach((id) => { if (!byId[id]) delete OR.sel[id]; });
  const cards = () => {
    const cnt = {}; all.forEach((o) => { const b = orBucket(o, fuMap[o.order_id]); cnt[b] = (cnt[b] || 0) + 1; });
    const OI = { '': ['list', ''], draft: ['draft', 'amber'], await: ['clock', 'amber'], prod: ['hourglass', 'amber'], ready: ['pack', ''], dispatched: ['truck', 'violet'], completed: ['checkc', 'green'], cancelled: ['xc', 'red'] };
    $('#or-kpi', root).innerHTML = '<div class="kgrid or-kpis">' + OR_KPI.map((c) => kpiCard({ tag: 'button', cls: 'or-kc' + (OR.f.kpi === c.k ? ' tot' : ''), attrs: 'data-k="' + c.k + '" aria-pressed="' + (OR.f.kpi === c.k) + '" title="' + esc(c.note) + '"', icon: OI[c.k][0], tone: OI[c.k][1], label: c.label, value: (c.k === '' ? all.length : c.k === 'draft' ? drafts.length : (cnt[c.k] || 0)) })).join('') + '</div>' +
      (fuOk ? '' : '<div class="banner warn" style="margin-top:8px">Fulfilment progress could not be read just now, so Completed and the progress column are not shown. The rest of the register is unaffected.</div>');
    $$('.or-kc', root).forEach((b) => b.onclick = () => { OR.f.kpi = OR.f.kpi === b.dataset.k ? '' : b.dataset.k; OR.tbl.page = 1; cards(); draw(); });
  };
  const bar = (list) => {
    const n = Object.keys(OR.sel).length, scope = n ? n + ' selected' : list.length + ' in view';
    $('#or-bar', root).innerHTML = '<div class="or-barrow"><span class="muted small">' + scope + '</span><span class="grow"></span>' + (n ? '<button class="btn sm" id="or-clr">Clear selection</button>' : '') + '<button class="btn sm" id="or-xl">' + icon('download') + (n ? 'Export selected to Excel' : 'Export filtered list to Excel') + '</button></div>';
    const c = $('#or-clr', root); if (c) c.onclick = () => { OR.sel = {}; draw(); };
    $('#or-xl', root).onclick = () => orExportXlsx(n ? all.filter((o) => OR.sel[o.order_id]) : list, fuMap, n ? 'Selected orders' : 'Filtered list');
  };
  const drawDrafts = () => {
    const body = $('#or-body', root), f = OR.f, n = norm; $('#or-bar', root).innerHTML = '';
    const list = drafts.filter((d) => (!f.customer || n(d.customer_name).includes(n(f.customer))) && (!f.id || n(d.draft_id).includes(n(f.id))) && (!f.model || n(d.model_names).includes(n(f.model))));
    body.className = '';
    if (!list.length) { body.innerHTML = '<div class="panel"><div class="empty"><b>' + (drafts.length ? 'No draft matches these filters' : 'No drafts') + '</b>' + (drafts.length ? '' : 'Use Save draft on New Sales Entry to keep an unfinished order here.') + '</div></div>'; return; }
    const cols = [{ key: 'draft_id', label: 'Draft ID', cls: 'mono nowrap' }, { key: 'customer_name', label: 'Customer', html: (d) => d.customer_name ? esc(d.customer_name) : '<span class="muted">not chosen yet</span>' }, { key: 'model_names', label: 'Models' }, { key: 'total_qty', label: 'Pieces', num: true, html: (d) => inr(d.total_qty, 0) },
      { key: 'updated_at', label: 'Last saved', cls: 'nowrap', html: (d) => fmtTs(d.updated_at) }, { key: 'owner_name', label: 'By' }, { key: 'act', label: '', nosort: true, cls: 'act nowrap', html: (d) => '<a class="btn sm primary" href="#draft/' + esc(d.draft_id) + '">' + icon('edit') + 'Resume</a> <button class="btn sm danger or-dd" data-id="' + esc(d.draft_id) + '">Discard</button>' }];
    const t = tableHtml(cols, list, { state: OR.tbl }); body.innerHTML = '<div class="banner" style="margin-bottom:8px">Drafts are not orders: they are not planned and reserve no stock. Open one to finish it and save the sales order.</div>' + t.html; bindTable(body, OR.tbl, drawDrafts);
    $$('.or-dd', body).forEach((b) => b.onclick = async () => { if (!(await confirmDialog('Discard draft', '<p>Discard draft <b>' + esc(b.dataset.id) + '</b>? Its entries will no longer be available.</p>', 'Discard draft', true))) return; const r = await tryApi('drafts.discard', { draft_id: b.dataset.id }); if (r) { drafts = drafts.filter((d) => d.draft_id !== b.dataset.id); toast('Draft discarded'); cards(); drawDrafts(); } });
  };
  const draw = () => {
    if (OR.f.kpi === 'draft') { drawDrafts(); return; }
    const body = $('#or-body', root);
    if (!all.length) { body.className = ''; $('#or-bar', root).innerHTML = ''; body.innerHTML = '<div class="panel"><div class="empty"><b>No sales orders found</b>' + (canNew ? 'Orders appear here after they are saved from New Sales Entry.<br><br><a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : 'Orders appear here after sales saves them.') + '</div></div>'; return; }
    const list = orFilterList(all, fuMap), pdfOk = true;
    const cols = [
      { key: 'sel', label: '', nosort: true, cls: 'or-sel', html: (o) => '<input type="checkbox" class="or-ck" data-id="' + esc(o.order_id) + '" aria-label="Select ' + esc(o.order_id) + '"' + (OR.sel[o.order_id] ? ' checked' : '') + '>' },
      { key: 'order_id', label: 'Order ID', cls: 'mono nowrap', html: (o) => '<a href="#order/' + esc(o.order_id) + '">' + esc(o.order_id) + '</a>' + (o.revision ? ' <span class="muted small">R' + o.revision + '</span>' : '') },
      { key: 'order_date', label: 'Date', cls: 'nowrap small', get: (o) => o.order_date, html: (o) => fmtDate(o.order_date) },
      { key: 'customer_name', label: 'Customer', html: (o) => esc(o.customer_name) + (o.brand_name ? '<div class="small muted">' + esc(o.brand_name) + '</div>' : '') },
      { key: 'customer_po', label: 'Customer PO', cls: 'nowrap', html: (o) => o.customer_po ? esc(o.customer_po) : '<span class="muted">—</span>' },
      { key: 'model_names', label: 'Models', cls: 'or-models' }, { key: 'total_qty', label: 'Pieces', num: true, html: (o) => inr(o.total_qty, 0) }, { key: 'total_cbm', label: 'CBM', num: true, html: (o) => cbm4(o.total_cbm) },
      { key: 'total_amount', label: 'Value ₹', num: true, html: (o) => inr(o.total_amount, 2) }, { key: 'priority', label: 'Priority', html: (o) => prioPill(o.priority) },
      { key: 'status', label: 'Status', html: (o) => pill(o.status) + (o.revision_pending ? ' <span class="pill warn" title="A revision after handover is waiting for production to acknowledge it">Rev. pending</span>' : '') },
      { key: 'fulfil', label: 'Fulfilment', nosort: true, html: (o) => orProgress(o, fuMap[o.order_id]) },
      { key: 'act', label: '', nosort: true, cls: 'act nowrap', html: (o) => '<button class="btn sm or-qvb" data-id="' + esc(o.order_id) + '" title="Quick view" aria-label="Quick view ' + esc(o.order_id) + '">' + icon('eye') + '</button> ' + (can('orders.update') && VGS.perm.canRevise(S.user, o) ? '<a class="btn sm" href="#edit/' + esc(o.order_id) + '" title="Edit / revise" aria-label="Edit ' + esc(o.order_id) + '">' + icon('edit') + '</a> ' : '') + '<button class="btn sm or-pdf" data-id="' + esc(o.order_id) + '" title="Download this order as a PDF" aria-label="Download PDF ' + esc(o.order_id) + '">PDF</button>' }
    ];
    void pdfOk;
    const t = tableHtml(cols, list, { state: OR.tbl, rowAttr: (o) => 'data-oid="' + esc(o.order_id) + '"' }); body.className = '';
    body.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No sales orders found</b>No order matches these filters.</div></div>';
    bindTable(body, OR.tbl, draw);
    const th = $('thead th:first-child', body);
    if (th) { th.innerHTML = '<input type="checkbox" id="or-all" aria-label="Select every order in view">'; const a = $('#or-all', body); a.checked = list.length > 0 && list.every((o) => OR.sel[o.order_id]); a.onchange = () => { list.forEach((o) => { if (a.checked) OR.sel[o.order_id] = 1; else delete OR.sel[o.order_id]; }); draw(); }; }
    $$('.or-ck', body).forEach((c) => c.onchange = () => { if (c.checked) OR.sel[c.dataset.id] = 1; else delete OR.sel[c.dataset.id]; bar(list); const a = $('#or-all', body); if (a) a.checked = list.every((o) => OR.sel[o.order_id]); });
    $$('.or-qvb', body).forEach((b) => b.onclick = () => orQuickView(root, byId[b.dataset.id], fuMap[b.dataset.id], fuOk));
    $$('.or-pdf', body).forEach((b) => b.onclick = () => orderPdf(b.dataset.id));
    bar(list);
  };
  cards(); draw();
  if (OR.qv && byId[OR.qv]) orQuickView(root, byId[OR.qv], fuMap[OR.qv], fuOk);
  const wire = (id, k, ev) => { const el = $('#' + id, root); el.addEventListener(ev || 'input', debounce((e) => { OR.f[k] = e.target.value; OR.tbl.page = 1; cards(); draw(); }, 150)); };
  wire('or-c', 'customer'); wire('or-b', 'brand'); wire('or-i', 'id'); wire('or-po', 'po'); wire('or-m', 'model'); wire('or-p', 'priority', 'change'); $('#or-rp', root).addEventListener('change', (e) => { OR.f.rp = e.target.checked; OR.tbl.page = 1; draw(); }); wire('or-t', 'type', 'change'); wire('or-s', 'status', 'change'); wire('or-f', 'from', 'change'); wire('or-to', 'to', 'change');
  $('#or-x', root).onclick = () => { OR.f = Object.assign({}, OR_F0); OR.tbl.page = 1; pageOrders(root); };
}

/** Slide-over with the progress of one order, from the department records already linked to it. */
/** The seven fulfilment stages with their real state, from the linked Planning / Production / Packing / Dispatch records. */
function orStages(o, fu) {
  const dep = {}; ((fu && fu.dept) || []).forEach((d) => { dep[d.dept] = d; });
  const dtxt = (d, noun) => !d ? 'Not available' : d.status === 'Completed' ? 'Completed — ' + inr(d.done, d.unit === 'CBM' ? 3 : 0) + ' ' + d.unit : d.done > 0 ? d.status + ' — ' + inr(d.done, d.unit === 'CBM' ? 3 : 0) + ' of ' + inr(d.total, d.unit === 'CBM' ? 3 : 0) + ' ' + d.unit : d.status + (d.note ? ' — ' + d.note : ' — nothing ' + noun + ' yet');
  const dstate = (d) => !d ? 'na' : d.status === 'Completed' ? 'done' : (d.done > 0 || d.status === 'In Progress') ? 'doing' : 'todo';
  const cancelled = o.status === 'Cancelled', handed = !['New'].includes(o.status) && !cancelled;
  return [{ label: 'Sales confirmation', state: cancelled ? 'na' : handed ? 'done' : 'todo', text: cancelled ? 'Cancelled' : handed ? 'Handed over to production' : 'Saved, not yet sent to production' },
    { label: 'Planning', state: !fu ? 'na' : fu.planned ? 'doing' : 'todo', text: !fu ? 'Not available' : fu.planned ? 'Planned — ' + fu.planning_status : 'Not planned yet' },
    { label: 'Resin / block production', state: dstate(dep['Block Production']), text: dtxt(dep['Block Production'], 'produced') }, { label: 'Cutting', state: dstate(dep['Cutting']), text: dtxt(dep['Cutting'], 'cut') },
    { label: 'Packing', state: dstate(dep['Packing']), text: dtxt(dep['Packing'], 'packed') }, { label: 'Dispatch', state: dstate(dep['Dispatch']), text: dtxt(dep['Dispatch'], 'dispatched') },
    { label: 'Delivery', state: 'na', text: 'Not tracked — delivery confirmation is not recorded in this system' }];
}
async function orQuickView(root, o, fu, fuOk) {
  if (!o) return; OR.qv = o.order_id;
  const host = $('#or-qv', root); if (!host) return;
  const track = '<ol class="or-track">' + orStages(o, fu).map((x) => '<li class="st-' + x.state + '"><i></i><div><b>' + esc(x.label) + '</b><div class="small muted">' + esc(x.text) + '</div></div></li>').join('') + '</ol>';
  const q = fu ? '<table class="t or-qty"><tbody><tr><td>Ordered</td><td class="num">' + inr(fu.ordered_pcs, 0) + ' pcs · ' + cbm4(fu.ordered_cbm) + ' CBM</td></tr><tr><td>Reserved from finished goods</td><td class="num">' + inr(fu.fg_alloc_pcs, 0) + ' pcs</td></tr><tr><td>Cut</td><td class="num">' + inr(fu.cut_pcs, 0) + ' pcs</td></tr><tr><td>Packed</td><td class="num">' + inr(fu.packed_pcs, 0) + ' pcs</td></tr><tr><td>Dispatched</td><td class="num">' + inr(fu.dispatched_pcs, 0) + ' pcs</td></tr><tr><td><b>Remaining to dispatch</b></td><td class="num"><b>' + inr(fu.remaining_pcs, 0) + ' pcs</b></td></tr></tbody></table>' : '<div class="muted small">Quantities are not available' + (fuOk ? '' : ' right now') + '.</div>';
  host.innerHTML = '<div class="or-scrim" id="qv-x"></div><aside class="or-qv" role="dialog" aria-label="Quick view ' + esc(o.order_id) + '"><div class="qv-h"><div><div class="mono"><b>' + esc(o.order_id) + '</b>' + (o.revision ? ' <span class="muted">Rev ' + o.revision + '</span>' : '') + '</div><div class="small muted">' + esc(o.customer_name) + (o.brand_name ? ' · ' + esc(o.brand_name) : '') + '</div></div><button class="btn sm" id="qv-close" aria-label="Close quick view">Close</button></div>' +
    '<div class="qv-b stack"><div class="row" style="gap:6px">' + pill(o.status) + prioPill(o.priority) + (o.revision_pending ? '<span class="pill warn">Rev. pending</span>' : '') + '</div>' +
    '<div class="kv"><div><span>Customer PO</span><div>' + (esc(o.customer_po) || '—') + '</div></div><div><span>Order date</span><div>' + fmtDate(o.order_date) + '</div></div><div><span>Committed dispatch</span><div>' + (o.committed_dispatch_date ? fmtDate(o.committed_dispatch_date) : '—') + '</div></div><div><span>Models</span><div>' + (esc(o.model_names) || '—') + '</div></div></div>' +
    '<h4>Progress</h4>' + track + '<h4>Quantities</h4>' + q + '<h4>Revision history</h4><div id="qv-rev" class="small muted">Loading…</div>' +
    '<div class="row" style="gap:6px;flex-wrap:wrap"><a class="btn primary" href="#order/' + esc(o.order_id) + '">Open order</a>' + (can('orders.update') && VGS.perm.canRevise(S.user, o) ? '<a class="btn" href="#edit/' + esc(o.order_id) + '">Edit</a>' : '') + '<button class="btn" id="qv-pdf">Download PDF</button></div></div></aside>';
  const close = () => { OR.qv = ''; host.innerHTML = ''; };
  $('#qv-close', host).onclick = close; $('#qv-x', host).onclick = close; $('#qv-pdf', host).onclick = () => orderPdf(o.order_id);
  try {
    const r = await api('orders.get', { order_id: o.order_id }), el = $('#qv-rev', host); if (!el) return;
    el.className = ''; el.innerHTML = r.revisions.length ? r.revisions.slice(-3).reverse().map((v) => '<div class="qv-rev"><b>Revision ' + v.revision_no + '</b> · ' + fmtTs(v.timestamp) + ' · ' + esc(v.user_name) + (v.post_handover ? ' <span class="pill warn">after handover</span>' : '') + '<div class="small muted">' + esc(v.reason) + '</div></div>').join('') + (r.revisions.length > 3 ? '<div class="small muted">Older revisions are on the order page.</div>' : '') : '<span class="muted small">Not revised since it was saved.</span>';
  } catch (e) { const el = $('#qv-rev', host); if (el) el.textContent = 'Revision history could not be loaded.'; }
}

/** Excel export of the rows in view (or the selected ones). Progress comes from the same records as the register. */
function orExportXlsx(rows, fuMap, scopeLabel) {
  if (!rows.length) { toast('There are no orders to export.', 'err'); return; }
  const H = (a) => a.map((v) => ({ v, s: 1 })), B = (v) => ({ v, s: 4 });
  const head = ['Order ID', 'Revision', 'Order date', 'Customer', 'Brand', 'Customer PO', 'Entry type', 'Models', 'Pieces', 'CBM', 'Value (INR)', 'Priority', 'Status', 'Committed dispatch', 'Dispatched pcs', 'Remaining pcs', 'Fulfilment %'];
  const data = rows.map((o) => { const fu = fuMap[o.order_id], has = fu && fu.ordered_pcs > 0 && o.status !== 'Cancelled';
    return [o.order_id, { v: Number(o.revision) || 0, s: 3 }, o.order_date, o.customer_name, o.brand_name || '', o.customer_po || '', o.entry_type, o.model_names, { v: Number(o.total_qty) || 0, s: 3 }, { v: Number(o.total_cbm) || 0, s: 2 }, Number(o.total_amount) || 0, o.priority, o.status + (o.revision_pending ? ' (revision pending)' : ''), o.committed_dispatch_date || '',
      has ? { v: fu.dispatched_pcs, s: 3 } : '', has ? { v: fu.remaining_pcs, s: 3 } : '', has ? Math.round(1000 * Math.min(1, fu.dispatched_pcs / fu.ordered_pcs)) / 10 : '']; });
  const f = OR.f, filt = [['Customer', f.customer], ['Brand', f.brand], ['Order ID', f.id], ['Customer PO', f.po], ['Model', f.model], ['Priority', f.priority], ['Entry type', f.type], ['Status', f.status], ['Date from', f.from], ['Date to', f.to], ['Revision pending only', f.rp ? 'Yes' : ''], ['Summary card', f.kpi ? (OR_KPI.filter((c) => c.k === f.kpi)[0] || {}).label : '']].filter((r) => r[1]);
  const info = [[B('VGS Sales Orders export')], ['Scope', scopeLabel], ['Orders', rows.length], ['Exported by', S.user.name], ['Exported on', orIst()], ['Fulfilment', 'Dispatched pieces come from the Dispatch Department records. Delivery is not tracked.'], [], [B('Filters applied')]].concat(filt.length ? filt : [['None', 'All orders']]);
  fgsXlsx('VGS-Sales-Orders-' + orIst(), [{ name: 'Orders', rows: [H(head)].concat(data), widths: [20, 9, 12, 28, 18, 16, 14, 30, 10, 11, 14, 10, 24, 16, 14, 14, 12] }, { name: 'Export details', rows: info, widths: [22, 70] }]);
}

/* ----- order detail ----- */
const kvi = (label, v) => '<div><span>' + esc(label) + '</span>' + (v === '' || v == null ? '<span style="text-transform:none;letter-spacing:0;font-size:13.5px;color:var(--muted)">—</span>' : '<div>' + v + '</div>') + '</div>';
function modelTable(m, o, custRate) {
  return '<div class="tbl-wrap"><table class="t"><thead><tr><th>#</th><th>Pad</th><th class="num">Length</th><th class="num">Width</th><th class="num">Thickness</th><th class="num">Distributor</th><th class="num">Qty</th><th class="num">Rate ₹/CBM</th><th class="num">CBM</th><th class="num">Amount ₹</th></tr></thead><tbody>' +
    m.pads.map((p, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(p.pad_type) + '</td><td class="num">' + p.length_mm + '</td><td class="num">' + p.width_mm + '</td><td class="num">' + p.thickness_mm + '</td><td class="num">' + p.distributor_mm + '</td><td class="num">' + inr(p.quantity, 0) + '</td>' +
      '<td class="num">' + inr(p.rate_per_cbm, 2) + (custRate != null && Number(p.rate_per_cbm) !== Number(custRate) ? ' <span class="pill warn" title="Differs from the customer\'s fixed rate at the time of the order (₹' + inr(custRate, 2) + ')">≠ fixed</span>' : '') + '</td><td class="num">' + cbm4(p.cbm) + '</td><td class="num">' + inr(p.amount, 2) + '</td></tr>').join('') +
    '</tbody><tfoot><tr><td colspan="6">Model total</td><td class="num">' + inr(m.total_qty, 0) + '</td><td></td><td class="num">' + cbm4(m.total_cbm) + '</td><td class="num">' + inr(m.total_amount, 2) + '</td></tr></tfoot></table></div>';
}
const changeLine = (c) => '<div class="chg">' + esc(c.key || '') + (c.field && c.field !== '*' ? ' · ' + esc(String(c.field).replace(/_/g, ' ')) : '') + ': ' + (c.field === '*' ? '<b>' + esc(c.to) + '</b>' : '<del>' + esc(c.from === '' ? '(empty)' : c.from) + '</del> → <ins>' + esc(c.to === '' ? '(empty)' : c.to) + '</ins>') + '</div>';

const OD = { id: '', tab: 'overview' };
async function pageOrderDetail(root, id) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let r; try { r = await api('orders.get', { order_id: id }); } catch (e) { root.innerHTML = pageHead('Sales order', '') + '<div class="banner crit">' + esc(e.message) + '</div><p><a href="#sales/orders">Back to orders</a></p>'; return; }
  const o = r.order, c = o.customer || {}, rate = c.rate_per_cbm;
  const acts = '<a class="btn" href="#sales/orders">' + icon('back') + 'All orders</a><button class="btn" id="od-pdf">' + icon('download') + 'Download PDF</button>' +
    (o.can.revise && can('orders.update') ? '<a class="btn" href="#edit/' + esc(o.order_id) + '">' + icon('edit') + 'Revise</a>' : '') +
    (o.can.send && can('orders.sendToProduction') ? '<button class="btn primary" id="od-send">' + icon('send') + 'Send to Production</button>' : '') +
    (o.can.cancel && can('orders.cancel') ? '<button class="btn danger" id="od-cancel">Cancel order</button>' : '');
  let fu = null; try { fu = ((await api('orders.fulfilment')).orders || {})[id] || null; } catch (e) { fu = null; }
  const stg = orStages(o, fu), pct = fu && fu.ordered_pcs > 0 && o.status !== 'Cancelled' ? Math.min(100, Math.round(100 * fu.dispatched_pcs / fu.ordered_pcs)) : null;
  const pOverview =     '<div class="panel"><div class="ph"><h3>Order details</h3></div><div class="pb"><div class="kv">' +
      kvi('Order date', fmtDate(o.order_date)) + kvi('Customer PO', esc(o.customer_po)) + kvi('Order source', esc(o.order_source)) + kvi('Committed dispatch', fmtDate(o.committed_dispatch_date)) + kvi('Expected delivery', o.expected_delivery_date ? fmtDate(o.expected_delivery_date) : '') +
      kvi('Payment terms', esc(o.payment_terms)) + kvi('Delivery address', esc(o.delivery_address)) + kvi('Packing instructions', esc(o.packing_instructions)) + kvi('Remarks', esc(o.remarks)) +
      kvi('Created', esc(o.created_by) + ', ' + fmtTs(o.created_at)) + kvi('Last updated', esc(o.updated_by) + ', ' + fmtTs(o.updated_at)) + '</div></div></div>' +     '<div class="panel"><div class="ph"><h3>Customer (as at the order)</h3></div><div class="pb"><div class="kv">' + kvi('Customer', esc(c.customer_name) + ' <span class="muted mono">' + esc(c.customer_id) + '</span>') + kvi('Brand', esc(c.brand_name)) + kvi('City', esc(c.city)) + kvi('Contact', esc(c.contact_person)) +
      kvi('Phone', esc(c.phone)) + kvi('GSTIN', c.gstin ? '<span class="mono">' + esc(c.gstin) + '</span>' : '') + kvi('Email', esc(c.email)) + kvi('Fixed rate', rate != null ? '₹' + inr(rate, 2) + ' / CBM' : '') + '</div></div></div>' +     '<div class="panel"><div class="ph"><h3>Totals</h3></div><div class="pb"><div class="kv">' + kvi('Models', o.model_count) + kvi('Pieces', inr(o.total_qty, 0)) + kvi('Total CBM', cbm4(o.total_cbm)) + kvi('Total value', '<b>' + rupee(o.total_amount) + '</b>') + '</div></div></div>';
  const pModels =     o.models.map((m, i) => '<div class="panel"><div class="ph"><h3>Model ' + (i + 1) + ' · ' + esc(m.model_name) + '</h3><span class="muted">' + esc(m.resin_type) + (m.color ? ' · ' + esc(m.color) : '') + '</span><span class="grow"></span>' + specBadge(m) +
      (m.spec_state === 'differs' && o.can.updateSpecs && m.spec_status === 'Active' && can('specs.update') ? '<button class="btn sm" data-upd="' + i + '">Update saved specification from this order</button>' : '') + '</div><div class="pb">' + modelTable(m, o, rate) + '</div></div>').join('');
  const pProg = '<div class="panel"><div class="ph"><h3>Production progress</h3><span class="muted small">From the linked Planning, Production, Packing and Dispatch records</span></div><div class="pb"><ol class="od-prog">' + stg.map((x) => '<li class="st-' + x.state + '"><i>' + (x.state === 'done' ? icon('check') : '') + '</i><b>' + esc(x.label) + '</b><small>' + esc(x.text) + '</small></li>').join('') + '</ol>' +
    (pct == null ? '<div class="muted small" style="margin-top:12px">Overall progress is not available for this order yet.</div>' : '<div class="od-overall"><span>Overall progress (dispatched ÷ ordered pieces)</span><div class="or-prog"><div class="bar"><i style="width:' + pct + '%"></i></div></div><b>' + pct + '%</b></div>') +
    (fu ? '<table class="t or-qty" style="margin-top:10px"><tbody><tr><td>Ordered</td><td class="num">' + inr(fu.ordered_pcs, 0) + ' pcs · ' + cbm4(fu.ordered_cbm) + ' CBM</td></tr><tr><td>Reserved from finished goods</td><td class="num">' + inr(fu.fg_alloc_pcs, 0) + ' pcs</td></tr><tr><td>Cut</td><td class="num">' + inr(fu.cut_pcs, 0) + ' pcs</td></tr><tr><td>Packed</td><td class="num">' + inr(fu.packed_pcs, 0) + ' pcs</td></tr><tr><td>Dispatched</td><td class="num">' + inr(fu.dispatched_pcs, 0) + ' pcs</td></tr><tr><td><b>Remaining to dispatch</b></td><td class="num"><b>' + inr(fu.remaining_pcs, 0) + ' pcs</b></td></tr></tbody></table>' : '') + '</div></div>';
  const pRev =     '<div class="panel"><div class="ph"><h3>Status history</h3></div><div class="pb"><ul class="timeline">' + r.status_history.map((e) => '<li><span class="ts">' + fmtTs(e.timestamp) + '</span><span><b>' + esc(e.event.replace(/_/g, ' ').toLowerCase()) + '</b>' + (e.from_status || e.to_status ? ' · ' + esc(e.from_status ? e.from_status + ' → ' : '') + esc(e.to_status) : '') + ' <span class="muted">by ' + esc(e.user_name) + (e.role ? ' (' + esc(e.role) + ')' : '') + ', rev ' + e.revision + '</span>' + (e.note ? '<div class="small">' + esc(e.note) + '</div>' : '') + '</span></li>').join('') + '</ul></div></div>' +     '<div class="panel"><div class="ph"><h3>Revision history</h3></div><div class="pb">' + (r.revisions.length ? r.revisions.slice().reverse().map((v) => '<details class="rev"><summary>Revision ' + v.revision_no + ' · ' + fmtTs(v.timestamp) + ' · ' + esc(v.user_name) + (v.post_handover ? ' <span class="pill warn">after handover</span>' : '') + ' — ' + esc(v.reason) + '</summary>' + v.changes.map(changeLine).join('') + '<div class="row" style="margin:6px 0 0 16px"><button class="btn sm" data-rv="' + (v.revision_no - 1) + '">View order before this revision</button></div></details>').join('') : '<span class="muted">Not revised since it was saved (revision 0).</span>') + '</div></div>';
  const pDocs =     '<div class="panel"><div class="ph"><h3>Attachments</h3></div><div class="pb">' + (o.attachments.length ? '<div class="files">' + o.attachments.map((a) => '<button class="chip" data-att="' + esc(a.attachment_id) + '">' + icon('clip').replace('<svg', '<svg width="13" height="13"') + esc(a.name) + ' <span class="muted">' + kb(a.size) + '</span></button>').join('') + '</div>' : '<span class="muted">No attachments.</span>') + '</div></div>' +     '<div class="panel"><div class="ph"><h3>Order QR code</h3></div><div class="pb"><div class="qrbox"><div id="od-qr"></div><div class="small muted">Scanning opens this order on the web app address, after sign-in.<br><span class="mono">' + esc(orderUrl(o.order_id)) + '</span></div></div></div></div>' + '<div class="panel"><div class="ph"><h3>Sales order PDF</h3></div><div class="pb"><button class="btn" id="od-pdf2">' + icon('download') + 'Download PDF</button> <span class="small muted">A4, generated from the saved revision (' + esc(orderPdfName(o)) + ')</span></div></div>';
  const TABS = [['overview', 'Overview', pOverview], ['models', 'Materials & Models', pModels], ['progress', 'Production Progress', pProg], ['revisions', 'Revisions', pRev], ['docs', 'Documents', pDocs]];
  if (OD.id !== id) { OD.id = id; OD.tab = 'overview'; }
  root.innerHTML = pageHead(o.order_id, pill(o.status) + ' ' + prioPill(o.priority) + ' <span class="muted">Revision ' + o.revision + '</span> · ' + esc(o.entry_type) + ' · ' + esc(o.customer_name), acts + '<button class="btn" id="od-qrb" title="Show the order QR code">' + icon('qr') + 'QR</button>') +
    (o.revision_pending ? '<div class="banner warn" style="margin-bottom:12px"><b>Revision ' + o.revision + ' is waiting for production to acknowledge it.</b> The production team has not yet confirmed the changes made after handover.</div>' : '') +
    (o.status === 'Sent to Production' ? '<div class="banner" style="margin-bottom:12px">Handed over to production by ' + esc(o.handed_over_by) + ' on ' + fmtTs(o.handed_over_at) + '. Production planning has not started; this status changes only when the production side records it.</div>' : '') +
    (o.status === 'Cancelled' ? '<div class="banner crit" style="margin-bottom:12px"><b>Cancelled.</b> ' + esc(o.cancel_reason) + '</div>' : '') +
    '<div class="tabs2" role="tablist" id="od-tabs">' + TABS.map((t) => '<button type="button" role="tab" data-tab="' + t[0] + '" aria-selected="' + (OD.tab === t[0]) + '" class="' + (OD.tab === t[0] ? 'on' : '') + '">' + t[1] + (t[0] === 'revisions' && r.revisions.length ? ' <span class="cnt">' + r.revisions.length + '</span>' : '') + '</button>').join('') + '</div>' +
    TABS.map((t) => '<div class="od-pane" data-pane="' + t[0] + '" role="tabpanel"' + (OD.tab === t[0] ? '' : ' hidden') + '>' + t[2] + '</div>').join('');
  const showTab = (k) => { OD.tab = k; $$('#od-tabs button', root).forEach((b) => { const on = b.dataset.tab === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }); $$('.od-pane', root).forEach((x) => { x.hidden = x.dataset.pane !== k; }); };
  $$('#od-tabs button', root).forEach((b) => b.onclick = () => showTab(b.dataset.tab)); $('#od-qrb', root).onclick = () => { showTab('docs'); $('#od-qr', root).scrollIntoView({ block: 'center' }); };
  try { $('#od-qr', root).innerHTML = QR.svg(orderUrl(o.order_id), { scale: 4, margin: 1 }); } catch (e) { $('#od-qr', root).textContent = 'QR unavailable'; }
  $('#od-pdf', root).onclick = () => orderPdf(o.order_id); $('#od-pdf2', root).onclick = () => orderPdf(o.order_id);
  const send = $('#od-send', root);
  if (send) send.onclick = async () => { if (!(await confirmDialog('Send to Production', '<p>Hand <b>' + esc(o.order_id) + '</b> over to the production team? This records the handover. It does not mean production has accepted or started it.</p><p class="small muted">After handover, changes need a reason and are flagged for production.</p>', 'Send to Production'))) return; const x = await tryApi('orders.sendToProduction', { order_id: o.order_id, expected_version: o.version }); if (x) { toast('Handed over to production'); pageOrderDetail(root, id); } };
  const cx = $('#od-cancel', root);
  if (cx) cx.onclick = async () => { const why = await askReason('Cancel order', '<p>Cancel <b>' + esc(o.order_id) + '</b>? A cancelled order cannot be reopened or revised.</p>', 'Cancel order', true); if (!why) return; const x = await tryApi('orders.cancel', { order_id: o.order_id, expected_version: o.version, reason: why }); if (x) { toast('Order cancelled'); pageOrderDetail(root, id); } };
  $$('[data-att]', root).forEach((b) => b.onclick = () => downloadAttachment(b.dataset.att));
  $$('[data-rv]', root).forEach((b) => b.onclick = async () => { const v = await tryApi('orders.revision', { order_id: o.order_id, revision: Number(b.dataset.rv) }); if (v) showRevision(v, rate); });
  $$('[data-upd]', root).forEach((b) => b.onclick = () => updateSpecFromOrder(root, o, o.models[+b.dataset.upd], id));
}
const specBadge = (m) => m.spec_state === 'matches' ? '<span class="pill ok" title="Same as the saved specification">Saved spec v' + m.spec_version + (m.spec_current_version > m.spec_version ? ' (now v' + m.spec_current_version + ')' : '') + '</span>'
  : m.spec_state === 'differs' ? '<span class="pill warn" title="' + esc((m.spec_diffs || []).map((d) => d.field + ': ' + d.from + ' → ' + d.to).join('; ')) + '">Differs from saved spec v' + m.spec_current_version + '</span>' : '';
async function updateSpecFromOrder(root, o, m, id) {
  const content = { resin_type: m.resin_type, color: m.color || '', pads: m.pads.map((p) => ({ pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm })) };
  const reason = await askReason('Update Saved Model Specifications', '<p>Make this order\'s specification of <b>' + esc(m.model_name) + '</b> the new saved version <b>' + (m.spec_current_version + 1) + '</b> for <b>' + esc(o.customer_name) + '</b>? It applies to future orders only; earlier orders and earlier versions are kept.</p><ul class="small">' + (m.spec_diffs || []).map((d) => '<li>' + esc(d.field) + ': ' + esc(d.from) + ' → ' + esc(d.to) + '</li>').join('') + '</ul>', 'Update saved specification');
  if (!reason) return;
  const r = await tryApi('specs.update', { spec_id: m.spec_id, expected_version: m.spec_current_version, content, reason, confirm: true, source_order_id: o.order_id });
  if (r) { toast('Saved specification is now version ' + r.spec.version); pageOrderDetail(root, id); }
}
function showRevision(v, rate) {
  openModal('<div class="dialog-h"><h2>Order as it was at revision ' + v.revision + '</h2></div><div class="dialog-b stack"><div class="small muted">Read-only snapshot. Priority ' + esc(v.header.priority) + ' · dispatch ' + fmtDate(v.header.committed_dispatch_date) + ' · pieces ' + inr(v.header.total_qty, 0) + ' · CBM ' + cbm4(v.header.total_cbm) + ' · ₹' + inr(v.header.total_amount, 2) + '</div>' +
    v.models.map((m, i) => '<div><b>Model ' + (i + 1) + ' · ' + esc(m.model_name) + '</b> <span class="muted">' + esc(m.resin_type) + (m.color ? ' · ' + esc(m.color) : '') + '</span>' + modelTable(m, null, rate) + '</div>').join('') + '</div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true });
}
async function downloadAttachment(id) {
  if (window.__PREVIEW) { toast('File download is switched off in the preview. It works in the deployed app.', 'err'); return; }
  const r = await tryApi('attachments.download', { attachment_id: id }); if (!r) return;
  const bin = atob(r.base64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u8], { type: r.mime })), a = document.createElement('a'); a.href = url; a.download = r.name; a.target = '_blank'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* ----- printable sales order ----- */
async function pagePrint(root, id) {
  root.innerHTML = '<div class="loading">Preparing the sales order…</div>';
  let r; try { r = await api('orders.get', { order_id: id }); } catch (e) { root.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const o = r.order, c = o.customer || {}, st = S.meta.settings, co = st.company_legal_name || st.company_name || 'VGSIPL';
  let qr = ''; try { qr = QR.svg(orderUrl(o.order_id), { scale: 4, margin: 1 }); } catch (e) { qr = ''; }
  const doc = '<div class="ph-top"><div class="co"><b>VGS<i>IPL</i></b><div>' + esc(co) + '</div><div>' + esc(st.company_address) + '</div><div>' + (st.company_gstin ? 'GSTIN ' + esc(st.company_gstin) + ' · ' : '') + esc(st.company_phone) + (st.company_email ? ' · ' + esc(st.company_email) : '') + '</div></div>' +
    '<div class="so"><div style="font-size:10px;text-transform:uppercase;letter-spacing:.1em">Sales Order</div><div class="id">' + esc(o.order_id) + '</div><div>Revision ' + o.revision + ' · ' + esc(o.status) + '</div><div>Date ' + fmtDate(o.order_date) + '</div></div><div class="qr">' + qr + '</div></div>' +
    '<div class="two"><div class="box"><h4>Customer</h4><b>' + esc(c.customer_name) + '</b>' + (c.brand_name ? ' (' + esc(c.brand_name) + ')' : '') + '<br>' + esc(c.city) + (c.contact_person ? '<br>Contact: ' + esc(c.contact_person) : '') + '<br>Phone: ' + esc(c.phone) + (c.gstin ? '<br>GSTIN: ' + esc(c.gstin) : '') + '</div>' +
    '<div class="box"><h4>Order</h4>Entry type: <b>' + esc(o.entry_type) + '</b> · Priority: <b>' + esc(o.priority) + '</b><br>Customer PO: ' + esc(o.customer_po || '—') + ' · Source: ' + esc(o.order_source) + '<br>Committed dispatch: <b>' + fmtDate(o.committed_dispatch_date) + '</b>' + (o.expected_delivery_date ? '<br>Expected delivery: ' + fmtDate(o.expected_delivery_date) : '') + '<br>Payment terms: ' + esc(o.payment_terms || '—') + '</div></div>' +
    '<div class="two"><div class="box"><h4>Delivery address</h4>' + (esc(o.delivery_address) || '—').replace(/\n/g, '<br>') + '</div><div class="box"><h4>Packing instructions</h4>' + (esc(o.packing_instructions) || '—').replace(/\n/g, '<br>') + '</div></div>' +
    o.models.map((m, i) => '<table><thead><tr><th colspan="9">Model ' + (i + 1) + ': ' + esc(m.model_name) + ' — ' + esc(m.resin_type) + (m.color ? ', ' + esc(m.color) : '') + '</th></tr><tr><th>Pad</th><th class="num">L</th><th class="num">W</th><th class="num">T</th><th class="num">Dist.</th><th class="num">Qty</th><th class="num">Rate ₹/CBM</th><th class="num">CBM</th><th class="num">Amount ₹</th></tr></thead><tbody>' +
      m.pads.map((p) => '<tr><td>' + esc(p.pad_type) + '</td><td class="num">' + p.length_mm + '</td><td class="num">' + p.width_mm + '</td><td class="num">' + p.thickness_mm + '</td><td class="num">' + p.distributor_mm + '</td><td class="num">' + inr(p.quantity, 0) + '</td><td class="num">' + inr(p.rate_per_cbm, 2) + '</td><td class="num">' + cbm4(p.cbm) + '</td><td class="num">' + inr(p.amount, 2) + '</td></tr>').join('') +
      '<tr><th colspan="5">Model total</th><th class="num">' + inr(m.total_qty, 0) + '</th><th></th><th class="num">' + cbm4(m.total_cbm) + '</th><th class="num">' + inr(m.total_amount, 2) + '</th></tr></tbody></table>').join('') +
    '<table><tr><th>Models ' + o.model_count + '</th><th class="num">Total pieces ' + inr(o.total_qty, 0) + '</th><th class="num">Total CBM ' + cbm4(o.total_cbm) + '</th><th class="num">Total value ₹' + inr(o.total_amount, 2) + '</th></tr></table>' +
    (o.remarks ? '<div class="box"><h4>Remarks</h4>' + esc(o.remarks).replace(/\n/g, '<br>') + '</div>' : '') +
    '<div class="sign"><div>Prepared by ' + esc(o.created_by) + '</div><div>Checked by</div><div>Approved by</div></div>' +
    '<div class="foot"><span>Printed ' + new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' by ' + esc(S.user.name) + ' · Scan the QR code to open this order online</span><span>' + esc(o.order_id) + ' · Rev ' + o.revision + '</span></div>';
  root.innerHTML = '<div class="printbar"><a class="btn" href="#order/' + esc(o.order_id) + '">' + icon('back') + 'Back to order</a><button class="btn primary" id="pr-go">' + icon('print') + 'Print</button><span class="small" style="opacity:.8">A4 portrait · the QR code works only for signed-in staff</span></div><div class="printdoc" id="pr-doc">' + doc + '</div>';
  $('#pr-go', root).onclick = () => { if (window.__PREVIEW) toast('Printing is switched off in the preview. This is the A4 layout the deployed app prints.', 'err'); else window.print(); };
}
