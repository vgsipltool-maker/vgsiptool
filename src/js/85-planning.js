'use strict';
/* ---------- Planning & Schedule, part 1: sidebar group, shared pieces, Order Planning ----------
   Order Planning reads every Sales Order together with its finished goods and raw material position and lets the planner send it to Block Production, Cutting, Packing and Dispatch.
   Nothing here changes a Sales Order, stock or an actual production record. All rules live in backend/ProdPlanning.gs. */
ICONS.plan = '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 10h18M8 2v4M16 2v4M8 14h3M13 14h3M8 17h3"/>';
Object.assign(RM_ACT, { PLAN_SUBMIT: 'Weekly plan submitted', PLAN_REVISE: 'Weekly plan revised', PLAN_EDIT: 'Weekly plan edited', PLAN_FG_RESERVE: 'Finished goods reserved', PLAN_FG_RELEASE: 'Finished goods released', PLAN_REQ_CREATE: 'Planning request sent', PLAN_REQ_REVISE: 'Planning request revised', PLAN_REQ_CANCEL: 'Planning request cancelled' });
(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'plan', label: 'Planning & Schedule', icon: 'plan', requires: 'plan.orders', home: '#plan/orders', items: [['#plan/orders', 'Order Planning'], ['#plan/week', 'Weekly Production Schedule']] });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  const deny = () => (pg.innerHTML = pageHead('Planning & Schedule', '') + '<div class="banner warn">Your role cannot open Planning & Schedule.</div>');
  if (/^plan\//.test(h) && S.meta && S.meta.planning_enabled === false) return { nav: '', crumb: 'Planning & Schedule', run: () => (pg.innerHTML = pageHead('Planning & Schedule', '') + '<div class="banner warn" role="status">' + icon('lock') + ' <span><b>Planning &amp; Schedule is temporarily disabled.</b> Its records are kept unchanged. A Super Admin can enable it under Settings › Modules.</span></div>') };
  if (h === 'plan/orders') return { nav: 'plan/orders', crumb: 'Planning & Schedule › Order Planning', run: () => (can('plan.orders') ? pagePlanOrders(pg) : deny()) };
  if (h === 'plan/week') return { nav: 'plan/week', crumb: 'Planning & Schedule › Weekly Production Schedule', run: () => (can('plan.week.get') ? pagePlanWeek(pg) : deny()) };
  return null;
});

/* ---------------------------------------------------------------- shared helpers ---------------------------------------------------------------- */
const PLN_DEPTS = ['Block Production', 'Cutting', 'Packing', 'Dispatch'];
const PLN_SHORT = { 'Block Production': 'Block', Cutting: 'Cutting', Packing: 'Packing', Dispatch: 'Dispatch' };
const PLN_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], PLN_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const plnErr = (e) => (e && e.details && e.details[0] ? e.details.map((d) => d.message).join(' ') : (e && e.message) || 'Something went wrong.');
const plnAdd = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const plnWs = (d) => plnAdd(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
const plnDM = (d) => (d ? d.slice(8, 10) + ' ' + PLN_MON[+d.slice(5, 7) - 1] : '—');
const plnDMY = (d) => (d ? d.slice(8, 10) + ' ' + PLN_MON[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4) : '—');
const plnDow = (d) => PLN_DAYS[(new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7];
const plnSoShort = (id) => String(id || '').replace(/^VGS-/, '');
const plnC = (n) => (Number(n) ? rcn3(n) : '<span class="muted">—</span>');
const plnPillCls = { Pending: '', Requested: 's-new', Scheduled: 's-plan', 'In Progress': 's-prod', Completed: 's-ready', Cancelled: 's-cancel', Submitted: 'ok', Revised: 'warn', Overdue: 'bad' };
const plnPill = (s) => '<span class="pill ' + (plnPillCls[s] || '') + '">' + esc(s) + '</span>';
const plnPriPill = (p) => '<span class="pill ' + (p === 'Urgent' ? 'p-urgent' : p === 'High' ? 'p-high' : '') + '">' + esc(p || '—') + '</span>';
const plnSpec = (l) => esc(l.pad_type) + ' ' + pkQ(l.length_mm) + ' × ' + pkQ(l.width_mm) + ' × ' + pkQ(l.thickness_mm);
const plnTs = (s) => (s ? fmtTs(s) : '—');
let plnRid = 0; const plnNewRid = () => 'pln-' + Date.now().toString(36) + '-' + (++plnRid) + '-' + Math.random().toString(36).slice(2, 7);

/* ---------------------------------------------------------------- Order Planning ---------------------------------------------------------------- */
const PLO = { q: '', status: '', priority: '', sel: '', tab: 'orders', tbl: {}, list: null, detail: null, reqAll: false, qpage: 1, dtab: 'pad', openProd: false, openDept: false, openHist: false };
async function pagePlanOrders(root) {
  const S0 = PLO; let seq = 0, dseq = 0;
  root.innerHTML = pageHead('Order Planning', 'Every Sales Order with its finished goods and raw material position. Send it to Block Production, Cutting, Packing or Dispatch, and change the plan whenever the order changes.') + fgsNote() +
    '<div id="po-kpi"></div><div class="pln-tabs" role="tablist"><button role="tab" data-tab="orders">Sales Orders</button><button role="tab" data-tab="requests">Department planning requests</button></div><div id="po-body"></div>';
  const tabs = $$('.pln-tabs button', root);
  const showTab = () => { tabs.forEach((b) => { const on = b.dataset.tab === S0.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }); if (S0.tab === 'orders') drawOrders(); else drawRequests(); };
  tabs.forEach((b) => { b.onclick = () => { S0.tab = b.dataset.tab; showTab(); }; });

  async function loadList(keepDetail) {
    const mine = ++seq; let d;
    try { d = await api('plan.orders', { q: S0.q, status: S0.status, priority: S0.priority }); } catch (e) { if (mine === seq && root.isConnected) toast(plnErr(e), 'err'); return; }
    if (mine !== seq || !root.isConnected) return; S0.list = d; kpi(); if (S0.tab === 'orders') { drawList(); if (!keepDetail && S0.sel) loadDetail(S0.sel); }
  }
  function kpi() {
    const k = S0.list.kpi, fr = S0.list.fg_recon || { open: 0, derived: 0 };
    $('#po-kpi', root).innerHTML = '<div class="kgrid pln-kpis">' + pkoCard('Sales Orders', pkInt(k.orders), '', 'Open and in progress') + pkoCard('Total Order Volume', rcn3(k.order_cbm), 'CBM', 'All orders shown (cancelled left out)') +
      pkoCard('Finished Goods Available', rcn3(k.fg_available_cbm), 'CBM', 'Each piece counted once, not yet reserved') + pkoCard('Net Production Requirement', rcn3(k.net_requirement_cbm), 'CBM', 'Order volume − reserved − available FG') + pkoCard('Planned Against Orders', rcn3(k.planned_cbm), 'CBM', 'In the weekly schedule') + '</div>';
    $('#po-kpi', root).insertAdjacentHTML('beforeend', (fr.open + fr.derived) ? '<div class="banner warn pln-recon" id="po-recon"><span><b>' + pkInt(fr.open + fr.derived) + ' finished-goods reservation' + (fr.open + fr.derived === 1 ? '' : 's') + ' from the earlier version ' + (fr.open + fr.derived === 1 ? 'has' : 'have') + ' no recorded stock state.</b> ' + (fr.derived ? pkInt(fr.derived) + ' can be confirmed from the ledger. ' : '') + (fr.open ? pkInt(fr.open) + ' cannot be derived and ' + (fr.open === 1 ? 'is' : 'are') + ' held back from packed and unpacked availability until reconciled.' : '') + '</span><button class="btn sm" id="po-recon-go">Review</button></div>' : '');
    const rb = $('#po-recon-go', root); if (rb) rb.onclick = () => plnFgRecon(() => { loadList(false); });
  }

  /* ----- orders tab: queue (left) | order workspace (centre) | fulfilment decision (right) ----- */
  const QSIZE = 50;
  function drawOrders() {
    const body = $('#po-body', root);
    body.innerHTML = '<div class="pow"><section class="panel pow-queue" aria-label="Sales Order Queue"><div class="ph"><h3>Sales Order Queue</h3><span class="muted small" id="po-count"></span></div><div class="pb"><div class="pow-filters">' +
      '<div class="f wide"><label for="po-q">Search</label><input id="po-q" type="search" placeholder="Order ID, customer, model" value="' + esc(S0.q) + '" autocomplete="off"></div>' +
      '<div class="f"><label for="po-pri">Priority</label><select id="po-pri"><option value="">All</option>' + ['Normal', 'High', 'Urgent'].map((p) => '<option' + (S0.priority === p ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></div>' +
      '<div class="f"><label for="po-st">Planning Status</label><select id="po-st"><option value="">All</option>' + ['Pending', 'Requested', 'Scheduled', 'In Progress', 'Completed', 'Cancelled'].map((p) => '<option' + (S0.status === p ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></div></div>' +
      '<div id="po-list" class="pow-list"></div><div id="po-pager" class="pow-pager"></div></div></section>' +
      '<section class="pow-work" id="po-detail" aria-live="polite"></section><aside class="pow-decide" id="po-decide" aria-label="Fulfilment decision"></aside></div>';
    $('#po-q', root).oninput = debounce((e) => { S0.q = e.target.value.trim(); S0.qpage = 1; loadList(true); }, 250);
    $('#po-pri', root).onchange = (e) => { S0.priority = e.target.value; S0.qpage = 1; loadList(true); };
    $('#po-st', root).onchange = (e) => { S0.status = e.target.value; S0.qpage = 1; loadList(true); };
    if (S0.list) drawList(); else loadList();
    if (S0.sel) loadDetail(S0.sel); else noSel();
  }
  const noSel = () => { $('#po-detail', root).innerHTML = '<div class="panel"><div class="empty"><b>Select a Sales Order</b>Its specifications, finished goods and raw material availability, and planning status appear here.</div></div>'; $('#po-decide', root).innerHTML = ''; };
  function drawList() {
    const d = S0.list, box = $('#po-list', root); if (!box) return; $('#po-count', root).textContent = d.rows.length + ' order' + (d.rows.length === 1 ? '' : 's');
    const pager = $('#po-pager', root);
    if (!d.rows.length) { box.innerHTML = rmNone(S0.q || S0.status || S0.priority ? 'No Sales Order matches these filters.' : 'There are no Sales Orders yet.'); pager.innerHTML = ''; return; }
    const pages = Math.max(1, Math.ceil(d.rows.length / QSIZE)); S0.qpage = Math.min(Math.max(1, S0.qpage || 1), pages);
    const rows = d.rows.slice((S0.qpage - 1) * QSIZE, S0.qpage * QSIZE);
    box.innerHTML = rows.map((r) => '<button type="button" class="pow-card' + (r.order_id === S0.sel ? ' sel' : '') + (r.planning_status === 'Cancelled' ? ' cancelled' : '') + '" data-oid="' + esc(r.order_id) + '" aria-pressed="' + (r.order_id === S0.sel) + '">' +
      '<span class="r1"><b>' + esc(r.customer_name) + '</b>' + plnPriPill(r.priority) + '</span>' +
      '<span class="r2"><span class="mono">' + esc(r.order_id) + '</span><span title="' + esc(plnDMY(r.order_date)) + '">' + esc(plnDM(r.order_date)) + '</span></span>' +
      '<span class="r3">' + plnPill(r.planning_status) + '<span class="muted small">' + pkInt(r.total_qty) + ' pcs · ' + rcn3(r.total_cbm) + ' CBM</span>' + (r.flags.length ? '<span class="pln-flag" title="' + esc(r.flags.join('. ')) + '">!</span>' : '') + '</span></button>').join('');
    pager.innerHTML = pages > 1 ? '<button class="btn sm" data-pg="-1"' + (S0.qpage <= 1 ? ' disabled' : '') + '>Previous</button><span class="small muted">Page ' + S0.qpage + ' of ' + pages + '</span><button class="btn sm" data-pg="1"' + (S0.qpage >= pages ? ' disabled' : '') + '>Next</button>' : '';
    $$('[data-pg]', pager).forEach((b) => { b.onclick = () => { S0.qpage += Number(b.dataset.pg); drawList(); }; });
    $$('.pow-card', box).forEach((c) => { c.onclick = () => { S0.sel = c.dataset.oid; $$('.pow-card', box).forEach((x) => { x.classList.toggle('sel', x === c); x.setAttribute('aria-pressed', String(x === c)); }); loadDetail(S0.sel); if (window.innerWidth < 1000) setTimeout(() => { const h = document.getElementById('po-detail'); if (h && h.scrollIntoView) h.scrollIntoView({ block: 'start' }); }, 250); }; });
  }
  async function loadDetail(id) {
    const mine = ++dseq, host = $('#po-detail', root); if (!host) return; host.innerHTML = '<div class="panel"><div class="pb loading">Loading…</div></div>'; $('#po-decide', root).innerHTML = ''; let d;
    try { d = await api('plan.order.get', { order_id: id }); } catch (e) { if (mine === dseq && root.isConnected) host.innerHTML = '<div class="banner crit">' + esc(plnErr(e)) + '</div>'; return; }
    if (mine !== dseq || !root.isConnected) return; S0.detail = d; drawDetail(d);
  }
  const refresh = async () => { await loadList(true); if (S0.sel) await loadDetail(S0.sel); };

  function drawDetail(d) {
    const host = $('#po-detail', root), dec = $('#po-decide', root), o = d.order, st = d.stats, edit = can('plan.alloc.save'), live = o.order_status !== 'Cancelled', D = d.decision;
    const kv = [['Customer', esc(o.customer_name)], ['Order Date', esc(plnDMY(o.order_date))], ['Priority', plnPriPill(o.priority)], ['Expected Delivery Date', esc(plnDMY(o.expected_delivery_date))], ['Committed Dispatch Date', esc(plnDMY(o.committed_dispatch_date))],
      ['Customer PO', esc(o.customer_po)], ['Flute', esc(o.flute)], ['Packing Instructions', esc(o.packing_instructions)], ['Dispatch Instructions (delivery address)', esc(o.delivery_address)], ['Remarks', esc(o.remarks)]];
    const models = {}; d.lines.forEach((l) => { models[l.model_name] = l.resin_type + (l.color ? ' · ' + l.color : ''); });
    const lt = '<div class="tbl-wrap pow-tw"><table class="t pln-t"><thead><tr><th>Cooler Model</th><th>Pad Type</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Thickness (mm)</th><th class="num">Distributor (mm)</th><th>Resin Type</th><th>Flute</th><th class="num">Qty (pcs)</th><th class="num">CBM</th></tr></thead><tbody>' +
      d.lines.map((l) => '<tr><td>' + esc(l.model_name) + '</td><td>' + esc(l.pad_type) + '</td><td class="num">' + pkQ(l.length_mm) + '</td><td class="num">' + pkQ(l.width_mm) + '</td><td class="num">' + pkQ(l.thickness_mm) + '</td><td class="num">' + (l.distributor === '' ? '<span class="muted">—</span>' : esc(l.distributor)) + '</td><td>' + esc(l.resin_type) + (l.color ? ' <span class="muted small">' + esc(l.color) + '</span>' : '') + '</td><td>' + (l.flute ? esc(l.flute) : '<span class="muted">—</span>') + '</td><td class="num">' + pkInt(l.ordered_pcs) + '</td><td class="num">' + rcn3(l.ordered_cbm) + '</td></tr>').join('') +
      '</tbody><tfoot><tr><td colspan="8"><b>Total</b></td><td class="num"><b>' + pkInt(st.order_pcs) + '</b></td><td class="num"><b>' + rcn3(st.order_cbm) + '</b></td></tr></tfoot></table></div>';
    const fgRows = d.lines.map((l) => '<tr><td>' + plnSpec(l) + '<div class="small muted">' + esc(l.model_name) + '</div></td><td class="num">' + pkInt(l.ordered_pcs) + '<div class="small muted">' + rcn3(l.ordered_cbm) + ' CBM</div></td>' +
      '<td class="num">' + pkInt(l.physical_packed_pcs) + '<div class="small muted">available ' + pkInt(l.available_packed_pcs) + '</div></td><td class="num">' + pkInt(l.physical_unpacked_pcs) + '<div class="small muted">available ' + pkInt(l.available_unpacked_pcs) + '</div></td>' +
      '<td class="num">' + pkInt(l.allocated_packed_pcs) + '</td><td class="num">' + pkInt(l.allocated_unpacked_pcs) + (l.allocated_unverified_pcs ? '<div class="small warn-t">+ ' + pkInt(l.allocated_unverified_pcs) + ' state not verified</div>' : '') + '</td><td class="num"><b>' + pkInt(l.remaining_pcs) + '</b><div class="small muted">' + rcn3(l.remaining_cbm) + ' CBM</div></td>' +
      '<td>' + (edit && live && (l.available_packed_pcs + l.available_unpacked_pcs) > 0 && l.remaining_pcs > 0 ? '<button class="btn sm" data-fga="' + esc(l.pad_line_id) + '">Allocate</button>' : '') + '</td></tr>').join('');
    const anyAlloc = d.lines.some((l) => l.allocated_pcs > 0), anyAvail = d.lines.some((l) => (l.available_packed_pcs + l.available_unpacked_pcs) > 0 && l.remaining_pcs > 0);
    const rmRows = d.rm.length ? d.rm.map((m) => '<tr><td>' + esc(m.material) + '</td><td>' + esc(m.specification) + '</td><td class="num">' + rcn3(m.total) + '</td><td class="num">' + rcn3(m.reserved) + '</td><td class="num"><b>' + rcn3(m.available) + '</b></td><td>' + esc(m.unit) + '</td><td class="num muted">' + rcn3(m.on_floor) + '</td></tr>').join('') : '<tr><td colspan="7" class="muted">No raw material is registered yet.</td></tr>';
    const al = d.allocations.filter((a) => a.dept === 'Resin'), dal = d.allocations.filter((a) => a.dept !== 'Resin'), tab = S0.dtab === 'fg' ? 'fg' : 'pad';
    const padPane = '<div class="pb pow-pane">' + lt + '<div class="small muted pow-note">Each pad specification is its own line. Quantities and CBM are those saved on the Sales Order.</div></div>';
    const fgPane = '<div class="pb pow-pane"><div class="pow-tools">' + (edit && live && anyAvail ? '<button class="btn sm" id="po-fg-all">Allocate all available</button>' : '') + (edit && anyAlloc ? '<button class="btn sm" id="po-fg-rel">Release allocation</button>' : '') + '</div>' +
      '<div class="tbl-wrap pow-tw"><table class="t pln-t"><thead><tr><th>Pad Specification</th><th class="num">Ordered</th><th class="num">Packed stock (pcs)</th><th class="num">Unpacked stock (pcs)</th><th class="num">Allocated packed</th><th class="num">Allocated unpacked (needs packing)</th><th class="num">Left for new production</th><th></th></tr></thead><tbody>' + fgRows + '</tbody></table></div>' +
      '<div class="small muted pow-note">Only stock of exactly this pad specification (this customer’s or general stock) is counted. <b>Packed</b> pieces can go straight to Dispatch; <b>unpacked</b> pieces must be packed first; the rest is new production. Allocating reserves pieces for this order only; <b>physical stock is never deducted</b> and unpacked stock never becomes packed until the Packing report says so.</div>' +
      '<h4 class="pow-h4">Raw material availability</h4><div class="tbl-wrap pow-tw"><table class="t pln-t"><thead><tr><th>Material</th><th>Specification</th><th class="num">Total in store</th><th class="num">Reserved</th><th class="num">Available</th><th>Unit</th><th class="num">On production floor</th></tr></thead><tbody>' + rmRows + '</tbody></table></div><div class="small muted pow-note">From the Raw Material module. Consumption is recorded in the Daily Resin Report, not estimated here.</div></div>';
    const blockPlan = '<div class="pln-mini">' + [['Production requirement', rcn3(st.requirement_cbm) + ' CBM'], ['Planned (weekly schedule)', rcn3(st.planned_cbm) + ' CBM'], ['Not yet planned', rcn3(st.unplanned_cbm) + ' CBM'], ['Produced so far', rcn3(st.produced_cbm) + ' CBM'], ['Balance to produce', rcn3(st.balance_cbm) + ' CBM']].map((p) => '<div><span>' + p[0] + '</span><b>' + p[1] + '</b></div>').join('') + '</div>' +
      (al.length ? '<div class="tbl-wrap pow-tw"><table class="t pln-t"><thead><tr><th>Date</th><th>Shift</th><th>Line</th><th class="num">Planned CBM</th><th class="num">Against order</th><th class="num">Extra stock</th><th class="num">Produced</th></tr></thead><tbody>' + al.map((a) => '<tr><td>' + esc(plnDow(a.production_date) + ' ' + plnDM(a.production_date)) + '</td><td>' + esc(a.shift) + '</td><td>Line ' + a.line_no + '</td><td class="num">' + rcn3(a.planned_cbm) + '</td><td class="num">' + rcn3(a.against_order_cbm) + '</td><td class="num">' + plnC(a.stock_cbm) + '</td><td class="num">' + plnC(a.executed_cbm) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">Nothing is scheduled for this order yet. Use Edit Planning, or add it from the Weekly Production Schedule.</div>');
    const deptPlan = dal.length ? '<div class="tbl-wrap pow-tw"><table class="t pln-t"><thead><tr><th>Department</th><th>Date</th><th class="num">Planned pcs</th><th class="num">CBM</th><th>Material source</th><th>Done</th></tr></thead><tbody>' + dal.map((a) => '<tr><td>' + esc(a.dept) + '</td><td>' + esc(plnDow(a.production_date) + ' ' + plnDM(a.production_date)) + (a.shift !== 'Single' ? ' ' + esc(a.shift) : '') + '</td><td class="num">' + pkInt(a.pcs) + '</td><td class="num">' + rcn3(a.planned_cbm) + '</td><td class="small">' + esc(a.source_label || a.source_type || '') + '</td><td class="num">' + plnC(a.executed_pcs) + '</td></tr>').join('') + '</tbody></table></div><div class="small muted pow-note">Plans, not completed work. Cutting, packing and dispatch actually done are shown by the department reports.</div>' : '';
    host.innerHTML = '<div class="panel pow-head"><div class="ph"><h3><span class="mono">' + esc(o.order_id) + '</span></h3>' + plnPriPill(o.priority) + ' ' + plnPill(o.planning_status) + '<span class="grow"></span>' + (edit && live ? '<button class="btn" id="po-editplan">' + icon('edit') + 'Edit Planning</button>' : '') + '</div><div class="pb">' +
      (o.flags.length ? '<div class="banner warn">' + o.flags.map(esc).join(' · ') + (o.flags.indexOf('Order changed after planning') >= 0 ? '. Review the department requests and revise them if needed. The Sales Order itself is changed only through the Sales module.' : '') + '</div>' : '') +
      '<div class="pln-kv pow-kv">' + kv.map((p) => rmKv(p[0], p[1])).join('') + '</div><div class="small muted pln-models">Models: ' + Object.keys(models).map((m) => esc(m) + ' (' + esc(models[m]) + ')').join(' · ') + '</div></div></div>' +
      '<div class="panel pow-tabs-p"><div class="pln-tabs pow-tabs" role="tablist"><button role="tab" data-dtab="pad" class="' + (tab === 'pad' ? 'on' : '') + '" aria-selected="' + (tab === 'pad') + '">Pad Requirements</button><button role="tab" data-dtab="fg" class="' + (tab === 'fg' ? 'on' : '') + '" aria-selected="' + (tab === 'fg') + '">Finished Goods Availability</button></div><div id="pow-pane">' + (tab === 'pad' ? padPane : fgPane) + '</div></div>' +
      '<details class="panel pow-more" id="po-prod"' + (S0.openProd ? ' open' : '') + '><summary><b>Block production plan for this order</b><a class="btn sm" href="#plan/week">Open weekly schedule</a></summary><div class="pb">' + blockPlan + '</div></details>' +
      (dal.length ? '<details class="panel pow-more" id="po-dept"' + (S0.openDept ? ' open' : '') + '><summary><b>Cutting, packing and dispatch plans for this order</b><a class="btn sm" href="#plan/week">Open weekly schedule</a></summary><div class="pb">' + deptPlan + '</div></details>' : '') +
      (d.history.length ? '<details class="panel pow-more" id="po-hist"' + (S0.openHist ? ' open' : '') + '><summary><b>Planning history</b><span class="muted small">' + d.history.length + ' change' + (d.history.length === 1 ? '' : 's') + '</span></summary><div class="pb"><ul class="timeline">' + d.history.slice(0, 25).map((h) => '<li><span class="ts">' + fmtTs(h.modified_at) + '</span><span><b>' + esc(h.change_type) + '</b> · ' + esc(h.summary) + (h.reason ? ' <span class="muted">(' + esc(h.reason) + ')</span>' : '') + ' <span class="muted">· ' + esc(h.modified_by) + '</span></span></li>').join('') + '</ul></div></details>' : '');

    /* right: fulfilment decision + the actions that apply to this order right now */
    const sm = D.summary, row = (k, v, sub, cls) => '<div class="pow-sr' + (cls ? ' ' + cls : '') + '"><span>' + k + '</span><b>' + v + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
    const shownA = D.actions.filter((a) => a.show), hiddenA = D.actions.filter((a) => !a.show);
    dec.innerHTML = '<div class="panel pow-dec"><div class="ph"><h3>Fulfilment Decision</h3></div><div class="pb pow-sum" id="po-sum">' +
      row('Ordered', pkInt(sm.ordered_pcs) + ' pcs', rcn3(st.order_cbm) + ' CBM') + row('Packed stock', pkInt(sm.packed_stock_pcs) + ' pcs', 'exact specification, not reserved') + row('Unpacked stock', pkInt(sm.unpacked_stock_pcs) + ' pcs', 'exact specification, not reserved') +
      row('Allocated to this order', pkInt(sm.allocated_pcs) + ' pcs', pkInt(sm.allocated_packed_pcs) + ' packed · ' + pkInt(sm.allocated_unpacked_pcs) + ' unpacked') + row('Remaining production requirement', pkInt(sm.production_pcs) + ' pcs', rcn3(sm.production_cbm) + ' CBM', 'key') + '</div></div>' +
      '<div class="panel pow-acts-p"><div class="ph"><h3>Available Planning Actions</h3></div><div class="pb pow-acts" id="po-acts">' +
      (live ? (shownA.length ? shownA.map((a) => actionCard(d, a, edit)).join('') : '<div class="muted small" id="po-noact">No department planning is needed right now' + (st.order_pcs > 0 && st.dispatched_pcs >= st.order_pcs ? ': the order has been dispatched.' : '.') + '</div>') : '<div class="muted small" id="po-noact">This Sales Order is cancelled. Nothing can be planned.</div>') +
      (hiddenA.length ? '<details class="pow-hid"><summary>Not available now (' + hiddenA.length + ')</summary>' + hiddenA.map((a) => '<div class="small"><b>' + esc(PLN_SHORT[a.dept]) + '</b> · ' + plnPill(d.dept.filter((x) => x.dept === a.dept)[0].status) + '<div class="muted">' + esc(a.reason) + '</div></div>').join('') + '</details>' : '') + '</div></div>';

    const q = (x) => $(x, host), qd = (x) => $(x, dec);
    if (q('#po-editplan')) q('#po-editplan').onclick = () => plnEditPlan(d, refresh);
    if (q('#po-fg-all')) q('#po-fg-all').onclick = async () => { try { await api('plan.fg.allocate', { order_id: o.order_id, auto: true }); toast('Finished goods reserved for this order.'); refresh(); } catch (e) { toast(plnErr(e), 'err'); } };
    if (q('#po-fg-rel')) q('#po-fg-rel').onclick = async () => { const why = await askReason('Release the finished goods reservation', '<p class="small">The reserved pieces become available to other orders. Physical stock is unchanged.</p>', 'Release'); if (!why) return; try { await api('plan.fg.release', { order_id: o.order_id, reason: why }); toast('Reservation released.'); refresh(); } catch (e) { toast(plnErr(e), 'err'); } };
    $$('[data-fga]', host).forEach((b) => { b.onclick = () => fgAllocate(d, d.lines.filter((l) => l.pad_line_id === b.dataset.fga)[0]); });
    $$('[data-dtab]', host).forEach((b) => { b.onclick = () => { S0.dtab = b.dataset.dtab; drawDetail(d); }; });
    [['po-prod', 'openProd'], ['po-dept', 'openDept'], ['po-hist', 'openHist']].forEach((p) => { const el = q('#' + p[0]); if (el) el.ontoggle = () => { S0[p[1]] = el.open; }; });
    $$('.pow-more summary a', host).forEach((a) => { a.onclick = (e) => e.stopPropagation(); });
    $$('[data-send]', dec).forEach((b) => { b.onclick = () => plnSendReq(d, b.dataset.send, null, refresh); });
    $$('[data-reqedit]', dec).forEach((b) => { b.onclick = () => plnSendReq(d, b.dataset.dept, d.requests.filter((r) => r.request_id === b.dataset.reqedit)[0], refresh); });
    $$('[data-reqcancel]', dec).forEach((b) => { b.onclick = () => plnCancelReq(d.requests.filter((r) => r.request_id === b.dataset.reqcancel)[0], refresh); });
    void qd;
  }
  /** One available action: only departments this order can actually be planned for right now (or already has an active request for). */
  function actionCard(d, a, edit) {
    const dp = a.dept, s = d.dept.filter((x) => x.dept === dp)[0], req = d.requests.filter((r) => r.dept === dp && r.active)[0];
    const prog = s.total > 0 ? '<div class="pln-bar" title="' + esc(rcn3(s.done)) + ' of ' + esc(rcn3(s.total)) + '"><i style="width:' + Math.min(100, Math.round((s.done / s.total) * 100)) + '%"></i></div><div class="small muted">' + (s.unit === 'CBM' ? rcn3(s.done) + ' / ' + rcn3(s.total) + ' CBM produced' : pkInt(s.done) + ' / ' + pkInt(s.total) + ' pcs') + '</div>' : '';
    return '<div class="pow-act pln-dept" data-dept="' + esc(dp) + '"><div class="pln-dept-h"><b>' + esc(PLN_SHORT[dp]) + ' Planning</b>' + plnPill(s.status) + '</div>' +
      '<div class="pow-q">' + (a.eligible_pcs > 0 ? '<b>' + pkInt(a.eligible_pcs) + ' pcs</b> · ' + rcn3(a.eligible_cbm) + ' CBM eligible' : '<span class="muted">Nothing more eligible</span>') + '</div><div class="small muted">' + esc(a.reason) + '</div>' + prog + (s.note ? '<div class="small muted">' + esc(s.note) + '</div>' : '') +
      (req ? '<div class="small pln-req"><span class="mono">' + esc(req.request_id) + '</span> · ' + pkInt(req.req_pcs) + ' pcs · ' + rcn3(req.req_cbm) + ' CBM · required ' + esc(plnDM(req.required_date)) + (req.order_changed ? ' <span class="pln-flag" title="The Sales Order changed after this request was sent">!</span>' : '') + '</div>' : '') +
      (edit ? '<div class="pln-dept-b">' + (req ? '<button class="btn sm" data-reqedit="' + esc(req.request_id) + '" data-dept="' + esc(dp) + '">Edit request</button><button class="btn sm danger" data-reqcancel="' + esc(req.request_id) + '">Cancel</button>' : '<button class="btn primary sm" data-send="' + esc(dp) + '">Send for ' + esc(PLN_SHORT[dp]) + ' Planning</button>') + '</div>' : '') + '</div>';
  }
  function fgAllocate(d, l) {
    const m = openModal('<div class="dialog-h"><h2>Allocate finished goods</h2><div class="small muted">' + plnSpec(l) + ' · ' + esc(d.order.customer_name) + '</div></div><div class="dialog-b stack">' +
      '<div class="small">Packed stock available: <b>' + pkInt(l.available_packed_pcs) + '</b> pcs · unpacked (needs packing): <b>' + pkInt(l.available_unpacked_pcs) + '</b> pcs. The order line still needs <b>' + pkInt(l.remaining_pcs) + '</b> pcs. Allocating reserves the pieces; it does not remove them from the store or pack anything.</div>' +
      '<div class="pln-g3">' + fld('Stock state', 'state', l.available_packed_pcs > 0 ? 'Packed' : 'Unpacked', { type: 'select', blank: false, options: ['Packed', 'Unpacked'] }) + fld('Take from', 'source', 'Party', { type: 'select', blank: false, options: [] }) + fld('Pieces to reserve', 'pcs', Math.min(l.remaining_pcs, l.available_packed_pcs > 0 ? l.available_packed_pcs : l.available_unpacked_pcs), { type: 'number', inputmode: 'numeric', attrs: 'min="1" step="1"' }) + '</div><div class="small crit-t" id="fa-err" role="alert"></div></div>' +
      '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="fa-ok">Reserve</button></div>');
    const sel = $('[data-f="source"]', m.el), st = $('[data-f="state"]', m.el);
    const opts = () => { sel.innerHTML = '<option value="Party">Customer stock</option><option value="General">General stock</option>'; }; opts();
    $('#fa-ok', m.el).onclick = async () => {
      try { await api('plan.fg.allocate', { order_id: d.order.order_id, pad_line_id: l.pad_line_id, source: sel.value, state: st.value, pcs: Number(val(m.el, 'pcs')) }); m.close(); toast('Finished goods reserved.'); refresh(); } catch (e) { const loose = showErrors(m.el, e.details, e.message); $('#fa-err', m.el).textContent = loose.join(' ') || (e.details ? '' : e.message); }
    };
  }

  /* ----- department planning requests (inside Order Planning) ----- */
  async function drawRequests() {
    const body = $('#po-body', root); body.innerHTML = '<div class="panel"><div class="pb loading">Loading…</div></div>'; let d;
    try { d = await api('plan.req.list', { active: !S0.reqAll }); } catch (e) { body.innerHTML = '<div class="banner crit">' + esc(plnErr(e)) + '</div>'; return; }
    if (S0.tab !== 'requests' || !root.isConnected) return; const edit = can('plan.req.save');
    body.innerHTML = '<div class="toolbar"><label class="pln-chk"><input type="checkbox" id="rq-all"' + (S0.reqAll ? ' checked' : '') + '> Show completed and cancelled requests too</label></div>' + PLN_DEPTS.map((dp) => {
      const rows = d.groups[dp];
      return '<section class="panel pln-rq" data-dept="' + esc(dp) + '"><div class="ph"><h3>' + esc(dp) + '</h3><span class="muted small">' + rows.length + ' request' + (rows.length === 1 ? '' : 's') + '</span></div>' + (rows.length ? '<div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Request</th><th>Customer</th><th>Sales Order</th><th class="num">Required Qty (pcs)</th><th class="num">Required CBM</th><th>Priority</th><th>Required Date</th><th>Status</th><th></th></tr></thead><tbody>' +
        rows.map((r) => '<tr><td class="mono">' + esc(r.request_id) + '</td><td>' + esc(r.customer_name) + '</td><td><a href="#plan/orders" data-so="' + esc(r.order_id) + '" class="mono">' + esc(r.order_id) + '</a></td><td class="num">' + pkInt(r.req_pcs) + '</td><td class="num">' + rcn3(r.req_cbm) + '</td><td>' + plnPriPill(r.priority) + '</td><td>' + esc(plnDMY(r.required_date)) + '</td><td>' + plnPill(r.status) + (r.order_changed ? ' <span class="pln-flag" title="The Sales Order changed after this request was sent">!</span>' : '') + '</td>' +
          '<td class="pln-act">' + (edit && r.active ? '<button class="btn sm" data-rs="' + esc(r.request_id) + '">' + (r.stored_status === 'Requested' ? 'Mark scheduled' : 'Mark requested') + '</button><button class="btn sm" data-re="' + esc(r.request_id) + '">Edit</button><button class="btn sm danger" data-rc="' + esc(r.request_id) + '">Cancel</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="pb muted small">No ' + (S0.reqAll ? '' : 'active ') + 'requests.</div>') + '</section>';
    }).join('');
    const all = {}; PLN_DEPTS.forEach((dp) => d.groups[dp].forEach((r) => { all[r.request_id] = r; }));
    $('#rq-all', root).onchange = (e) => { S0.reqAll = e.target.checked; drawRequests(); };
    $$('[data-so]', body).forEach((a) => { a.onclick = () => { S0.sel = a.dataset.so; S0.tab = 'orders'; showTab(); }; });
    $$('[data-rs]', body).forEach((b) => { b.onclick = async () => { const r = all[b.dataset.rs]; try { await api('plan.req.status', { request_id: r.request_id, status: r.stored_status === 'Requested' ? 'Scheduled' : 'Requested', expected_version: r.version }); drawRequests(); } catch (e) { toast(plnErr(e), 'err'); drawRequests(); } }; });
    $$('[data-rc]', body).forEach((b) => { b.onclick = () => plnCancelReq(all[b.dataset.rc], () => drawRequests()); });
    $$('[data-re]', body).forEach((b) => { b.onclick = async () => { const r = all[b.dataset.re]; try { const od = await api('plan.order.get', { order_id: r.order_id }); plnSendReq(od, r.dept, r, () => drawRequests()); } catch (e) { toast(plnErr(e), 'err'); } }; });
  }
  showTab();
}

/** Send a planning request to a department, or revise the active one. d = plan.order.get result. */
function plnSendReq(d, dept, existing, done) {
  const o = d.order, lines = d.lines, cur = {}; if (existing) existing.lines.forEach((l) => { cur[l.pad_line_id] = l.pcs; });
  const el = d.decision ? d.decision.actions.filter((x) => x.dept === dept)[0] : null, elig = (l) => (el ? (el.by_line[l.pad_line_id] || 0) : l.ordered_pcs);
  const def = (l) => (existing ? (cur[l.pad_line_id] || 0) : el ? elig(l) : (dept === 'Packing' || dept === 'Dispatch' ? l.ordered_pcs : l.remaining_pcs));
  const cap = (l) => (existing ? l.ordered_pcs : Math.min(l.ordered_pcs, elig(l)));
  const title = existing ? 'Revise ' + PLN_SHORT[dept] + ' request ' + existing.request_id : 'Send for ' + PLN_SHORT[dept] + ' Planning';
  const m = openModal('<div class="dialog-h"><h2>' + esc(title) + '</h2><div class="small muted"><span class="mono">' + esc(o.order_id) + '</span> · ' + esc(o.customer_name) + '</div></div><div class="dialog-b stack"><div class="banner small" id="rq-note">' +
    (existing ? 'Quantities can be revised up to the ordered quantity.' : dept === 'Block Production' ? 'Quantities default to the shortage: what exact-specification finished goods cannot cover.' : dept === 'Cutting' ? 'Quantities default to the pieces the block production recorded for this order can still yield.' : dept === 'Packing' ? 'Quantities default to the unpacked pieces of the exact specification that are ready to pack (stock and cutting output).' : 'Quantities default to the packed pieces of the exact specification that are ready to dispatch (stock and packing output).') + '</div>' +
    '<div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Pad Specification</th><th class="num">Ordered</th><th class="num">Allocated FG</th><th class="num">Pieces for ' + esc(PLN_SHORT[dept]) + '</th><th class="num">CBM</th></tr></thead><tbody>' +
    lines.map((l, i) => '<tr><td>' + plnSpec(l) + '</td><td class="num">' + pkInt(l.ordered_pcs) + '</td><td class="num">' + pkInt(l.allocated_pcs) + '</td><td class="num"><input type="number" min="0" step="1" max="' + cap(l) + '" class="pln-q" data-lp="lines[' + i + '].pcs" data-lid="' + esc(l.pad_line_id) + '" data-per="' + (l.ordered_cbm / Math.max(1, l.ordered_pcs)) + '" value="' + def(l) + '"></td><td class="num pln-ql">0.000</td></tr>').join('') + '</tbody><tfoot><tr><td colspan="3"><b>Total</b></td><td class="num"><b id="rq-tp">0</b></td><td class="num"><b id="rq-tc">0.000</b></td></tr></tfoot></table></div>' +
    '<div class="pln-g3">' + fld('Priority', 'priority', existing ? existing.priority : o.priority, { type: 'select', blank: false, options: ['Normal', 'High', 'Urgent'] }) + fld('Required date', 'required_date', existing ? existing.required_date : (o.expected_delivery_date || ''), { type: 'date' }) + '</div>' +
    fld('Instructions', 'instructions', existing ? existing.instructions : (dept === 'Packing' ? o.packing_instructions : dept === 'Dispatch' ? o.delivery_address : o.remarks) || '', { type: 'textarea', rows: 2, max: 500 }) +
    (existing ? fld('Reason for the change', 'reason', '', { req: true, type: 'textarea', rows: 2, max: 300 }) : '') + '<div class="banner crit" id="rq-err" role="alert" hidden></div></div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rq-ok">' + (existing ? 'Save revision' : 'Send request') + '</button></div>', { wide: true });
  const rid = plnNewRid(), sum = () => { let p = 0, c = 0; $$('.pln-q', m.el).forEach((i) => { const q = Math.max(0, Math.floor(Number(i.value) || 0)); p += q; const cb = q * Number(i.dataset.per); c += cb; i.closest('tr').querySelector('.pln-ql').textContent = rcn3(cb); }); $('#rq-tp', m.el).textContent = pkInt(p); $('#rq-tc', m.el).textContent = rcn3(c); };
  $$('.pln-q', m.el).forEach((i) => { i.oninput = sum; }); sum();
  $('#rq-ok', m.el).onclick = async () => {
    const over = !existing && $$('.pln-q', m.el).filter((i) => Number(i.value) > Number(i.max))[0];
    if (over) { const er = $('#rq-err', m.el); er.hidden = false; er.textContent = 'Only ' + pkInt(Number(over.max)) + ' pcs of this pad specification can be planned for ' + PLN_SHORT[dept] + ' right now. Reduce the quantity.'; return; }
    const ls = $$('.pln-q', m.el).map((i) => ({ pad_line_id: i.dataset.lid, pcs: i.value === '' ? 0 : Number(i.value) }));
    const body = { order_id: o.order_id, dept, lines: ls, priority: val(m.el, 'priority'), required_date: val(m.el, 'required_date'), instructions: val(m.el, 'instructions'), client_rid: rid };
    if (existing) Object.assign(body, { request_id: existing.request_id, reason: val(m.el, 'reason'), expected_version: existing.version });
    try { await api('plan.req.save', body); m.close(); toast(existing ? 'Request revised.' : PLN_SHORT[dept] + ' planning requested.'); if (done) done(); } catch (e) { const loose = rmShowErrors(m.el, '#rq-err', e.details || (e.message ? [{ path: '', message: e.message }] : []), 'Please fix'); void loose; }
  };
}
async function plnCancelReq(r, done) {
  const why = await askReason('Cancel ' + r.dept + ' request', '<p class="small"><span class="mono">' + esc(r.request_id) + '</span> · ' + esc(r.customer_name) + ' · ' + pkInt(r.req_pcs) + ' pcs. Work already done by the department is not undone.</p>', 'Cancel request', true); if (!why) return;
  try { await api('plan.req.cancel', { request_id: r.request_id, reason: why, expected_version: r.version }); toast('Request cancelled.'); if (done) done(); } catch (e) { toast(plnErr(e), 'err'); if (done) done(); }
}

/** Edit Planning / Modify Order Plan: all the order's block production allocations and requests in one place. */
function plnEditPlan(d, done) {
  const o = d.order;
  const m = openModal('<div class="dialog-h"><h2>Edit planning</h2><div class="small muted"><span class="mono">' + esc(o.order_id) + '</span> · ' + esc(o.customer_name) + '</div></div><div class="dialog-b stack" id="ep-b"></div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true, onClose: () => done && done() });
  const draw = async () => {
    let cur; try { cur = await api('plan.order.get', { order_id: o.order_id }); } catch (e) { $('#ep-b', m.el).innerHTML = '<div class="banner crit">' + esc(plnErr(e)) + '</div>'; return; }
    const al = cur.allocations.filter((a) => a.dept === 'Resin'), st = cur.stats;
    $('#ep-b', m.el).innerHTML = '<div class="pln-mini">' + [['Requirement', rcn3(st.requirement_cbm)], ['Planned', rcn3(st.planned_cbm)], ['Not yet planned', rcn3(st.unplanned_cbm)], ['Produced', rcn3(st.produced_cbm)]].map((p) => '<div><span>' + p[0] + ' (CBM)</span><b>' + p[1] + '</b></div>').join('') + '</div>' +
      '<div class="banner small">Only the part that has not been produced yet can be moved, reduced or cancelled. Production already recorded in the Daily Resin Report stays exactly as it is. To change the quantity ordered, revise the Sales Order in the Sales module.</div>' +
      '<div class="pln-ph2"><b>Block production allocations</b><button class="btn sm primary" id="ep-add">+ Add production</button></div>' +
      (al.length ? '<div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Date</th><th>Shift</th><th>Line</th><th class="num">Planned CBM</th><th class="num">Against order</th><th class="num">Extra stock</th><th class="num">Produced</th><th class="num">Remaining</th><th></th></tr></thead><tbody>' + al.map((a) => '<tr><td>' + esc(plnDow(a.production_date) + ' ' + plnDMY(a.production_date)) + '</td><td>' + esc(a.shift) + '</td><td>Line ' + a.line_no + '</td><td class="num">' + rcn3(a.planned_cbm) + '</td><td class="num">' + rcn3(a.against_order_cbm) + '</td><td class="num">' + plnC(a.stock_cbm) + '</td><td class="num">' + plnC(a.executed_cbm) + '</td><td class="num">' + rcn3(a.remaining_cbm) + '</td>' +
        '<td class="pln-act"><button class="btn sm" data-e="' + esc(a.alloc_id) + '">Edit</button><button class="btn sm" data-m="' + esc(a.alloc_id) + '"' + (a.remaining_cbm > 0 ? '' : ' disabled') + '>Move</button><button class="btn sm danger" data-c="' + esc(a.alloc_id) + '"' + (a.remaining_cbm > 0 ? '' : ' disabled') + '>' + (a.executed_cbm > 0 ? 'Cancel remaining' : 'Cancel') + '</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">Nothing is scheduled for this order yet.</div>') +
      '<div class="pln-ph2"><b>Department requests</b></div>' + (cur.requests.filter((r) => r.active).length ? '<div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Department</th><th>Request</th><th class="num">Pieces</th><th class="num">CBM</th><th>Required</th><th>Status</th><th></th></tr></thead><tbody>' + cur.requests.filter((r) => r.active).map((r) => '<tr><td>' + esc(r.dept) + '</td><td class="mono">' + esc(r.request_id) + '</td><td class="num">' + pkInt(r.req_pcs) + '</td><td class="num">' + rcn3(r.req_cbm) + '</td><td>' + esc(plnDM(r.required_date)) + '</td><td>' + plnPill(r.status) + '</td><td class="pln-act"><button class="btn sm" data-re="' + esc(r.request_id) + '">Revise</button><button class="btn sm danger" data-rc="' + esc(r.request_id) + '">Cancel</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">No active department requests.</div>');
    const byId = {}; al.forEach((a) => { byId[a.alloc_id] = a; });
    $('#ep-add', m.el).onclick = () => plnAllocForm({ pre: { order_id: o.order_id }, done: draw });
    $$('[data-e]', m.el).forEach((b) => { b.onclick = () => plnAllocEdit(byId[b.dataset.e], draw); });
    $$('[data-m]', m.el).forEach((b) => { b.onclick = () => plnAllocMove(byId[b.dataset.m], draw); });
    $$('[data-c]', m.el).forEach((b) => { b.onclick = () => plnAllocCancel(byId[b.dataset.c], draw); });
    $$('[data-re]', m.el).forEach((b) => { b.onclick = () => plnSendReq(cur, cur.requests.filter((r) => r.request_id === b.dataset.re)[0].dept, cur.requests.filter((r) => r.request_id === b.dataset.re)[0], draw); });
    $$('[data-rc]', m.el).forEach((b) => { b.onclick = () => plnCancelReq(cur.requests.filter((r) => r.request_id === b.dataset.rc)[0], draw); });
  };
  draw();
}
