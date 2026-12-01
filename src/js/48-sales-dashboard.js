'use strict';
/* ---------- Sales Dashboard (approved UI reference): counts and values come from the real order, draft and fulfilment records ---------- */
const SD_BUCKETS = [
  { k: 'await', get label() { return S.meta && S.meta.planning_enabled === false ? 'Awaiting production' : 'Awaiting planning'; }, color: 'var(--st-new)' }, { k: 'prod', label: 'In production', color: 'var(--st-prod)' }, { k: 'ready', label: 'Ready for dispatch', color: 'var(--st-ready)' },
  { k: 'dispatched', label: 'Dispatched', color: 'var(--st-disp)' }, { k: 'completed', label: 'Completed', color: 'var(--st-done)' }, { k: 'cancelled', label: 'Cancelled', color: 'var(--st-cancel)' }
];
/* Icons used only by the pipeline strip (additive). */
if (!ICONS.calendar) ICONS.calendar = '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>';
function sdDonut(parts, total) {
  const R = 58, C = 2 * Math.PI * R, live = parts.filter((p) => p.n > 0), gap = live.length > 1 ? 2.2 : 0; let off = 0;
  const segs = live.map((p) => { const full = C * p.n / total, len = Math.max(0.5, full - gap), s = '<circle cx="80" cy="80" r="' + R + '" fill="none" stroke="' + p.color + '" stroke-width="18" stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-(off + gap / 2)).toFixed(2) + '" transform="rotate(-90 80 80)"><title>' + esc(p.label) + ': ' + p.n + '</title></circle>'; off += full; return s; }).join('');
  return '<svg viewBox="0 0 160 160" class="sd-donut" role="img" aria-label="Orders this month by stage"><circle cx="80" cy="80" r="' + R + '" fill="none" stroke="var(--line)" stroke-width="18"/>' + segs + '<text x="80" y="82" text-anchor="middle" class="dn">' + total + '</text><text x="80" y="102" text-anchor="middle" class="dl2">' + (total === 1 ? 'Order' : 'Orders') + '</text></svg>';
}
/** Month label such as "Nov 2026" from "2026-11". */
function sdMonthLabel(ym) { const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return M[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4); }
function sdShiftMonth(ym, d) { let y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) + d; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return y + '-' + String(m).padStart(2, '0'); }
/** Order Status panel for one month; the figures are counted from the same order and fulfilment records as the cards. */
function sdStatusPanel(orders, fu, ym, cur) {
  const month = orders.filter((o) => String(o.order_date || '').slice(0, 7) === ym), mc = {};
  month.forEach((o) => { const b = orBucket(o, fu[o.order_id]); mc[b] = (mc[b] || 0) + 1; });
  const parts = SD_BUCKETS.map((b) => ({ n: mc[b.k] || 0, label: b.label, color: b.color }));
  return '<div class="ph"><h3>Order Status <span class="sd-when">(' + (ym === cur ? 'This Month' : 'Selected Month') + ')</span></h3><span class="grow"></span><div class="sd-month" role="group" aria-label="Choose month"><button type="button" class="sd-mb" id="sd-prev" aria-label="Previous month">' + icon('chev') + '</button><span class="sd-mlab">' + icon('calendar') + '<b id="sd-ml">' + esc(sdMonthLabel(ym)) + '</b></span><button type="button" class="sd-mb nx" id="sd-next" aria-label="Next month"' + (ym >= cur ? ' disabled' : '') + '>' + icon('chev') + '</button></div></div><div class="pb">' +
    (month.length ? '<div class="sd-donutwrap">' + sdDonut(parts, month.length) + '<ul class="sd-leg">' + SD_BUCKETS.map((b) => '<li><i style="background:' + b.color + '"></i><span>' + esc(b.label) + '</span><b>' + (mc[b.k] || 0) + '</b></li>').join('') + '</ul></div>' : '<div class="empty"><b>No orders in ' + esc(sdMonthLabel(ym)) + '</b>' + (ym === cur ? 'Orders created this month will appear here by stage.' : 'Use the arrows to look at another month.') + '</div>') + '</div>';
}
/** Manufacturing Pipeline: informational only. Every figure is counted from order and fulfilment records already on this screen; a stage with no data link says so. */
function sdPipeline(orders, fu, fuOk, rmLow) {
  const live = orders.filter((o) => o.status !== 'Cancelled'), F = (o) => fu[o.order_id];
  const planned = live.filter((o) => F(o) && F(o).planned).length;
  const inProd = live.filter((o) => orBucket(o, F(o)) === 'prod').length;
  const packPend = live.filter((o) => { const f = F(o); return f && f.ordered_pcs > 0 && (f.cut_pcs > 0 || f.produced_cbm > 0) && f.packed_pcs < f.ordered_pcs && f.dispatched_pcs < f.ordered_pcs; }).length;
  const ready = live.filter((o) => orBucket(o, F(o)) === 'ready').length;
  const na = { v: 'Unavailable', unavail: true };
  const st = [
    { ic: 'file', name: 'Sales Order', v: live.length + (live.length === 1 ? ' Order' : ' Orders'), tip: 'Saved sales orders that are not cancelled' },
    ...(S.meta && S.meta.planning_enabled === false ? [] : [fuOk ? { ic: 'calendar', name: 'Planning', v: planned + ' Planned', tip: 'Orders with a production request, a finished-goods reservation or planned quantity' } : Object.assign({ ic: 'calendar', name: 'Planning', tip: 'Fulfilment data could not be read just now' }, na)]),
    rmLow === null ? { ic: 'layers', name: 'Raw Material', v: 'Not linked to orders', unavail: true, tip: 'Raw material is not tracked per sales order, or you do not have access to stock figures' } : { ic: 'layers', name: 'Raw Material', v: rmLow ? rmLow + ' Low Stock' : 'No Low Stock', tip: 'Materials below their minimum stock (store-wide, not per order)' },
    fuOk ? { ic: 'factory', name: 'Production', v: inProd + ' In Process', tip: 'Orders with block production or cutting under way' } : Object.assign({ ic: 'factory', name: 'Production', tip: 'Fulfilment data could not be read just now' }, na),
    fuOk ? { ic: 'pack', name: 'Packing', v: packPend + ' Pending', tip: 'Orders produced or cut but not fully packed yet' } : Object.assign({ ic: 'pack', name: 'Packing', tip: 'Fulfilment data could not be read just now' }, na),
    fuOk ? { ic: 'truck', name: 'Dispatch', v: ready + ' Ready', tip: 'Orders packed with nothing dispatched yet' } : Object.assign({ ic: 'truck', name: 'Dispatch', tip: 'Fulfilment data could not be read just now' }, na)
  ];
  return '<div class="panel sd-pipe"><div class="ph"><h3>Manufacturing Pipeline</h3><span class="grow"></span><span class="muted small">Live counts, for information only</span></div><div class="pb"><ol class="sd-flow">' +
    st.map((s) => '<li class="sd-stage' + (s.unavail ? ' na' : '') + '" title="' + esc(s.tip) + '"><span class="sd-sic">' + icon(s.ic) + '</span><b>' + esc(s.name) + '</b><span class="sd-sv">' + esc(s.v) + '</span></li>').join('') + '</ol></div></div>';
}
async function pageSalesDashboard(root) {
  root.innerHTML = pageHead('Sales Dashboard', 'Sales performance, order pipeline and fulfilment at a glance.', can('orders.create') ? '<a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : '') + '<div class="panel"><div class="empty">Loading…</div></div>';
  let orders = [], fu = {}, drafts = [], fuOk = true, rmLow = null;
  try { orders = (await api('orders.list')).orders; } catch (e) { root.innerHTML = pageHead('Sales Dashboard', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  try { fu = (await api('orders.fulfilment')).orders || {}; } catch (e) { fuOk = false; }
  if (can('drafts.list')) { try { drafts = (await api('drafts.list')).drafts; } catch (e) { drafts = []; } }
  if (can('rm.stock.dashboard')) { try { const d = await api('rm.stock.dashboard', {}, { quiet: true }); if (d && d.cards && typeof d.cards.low_stock === 'number') rmLow = d.cards.low_stock; } catch (e) { rmLow = null; } }
  const cnt = {}; orders.forEach((o) => { const b = orBucket(o, fu[o.order_id]); cnt[b] = (cnt[b] || 0) + 1; });
  const live = orders.filter((o) => o.status !== 'Cancelled'), value = live.reduce((s, o) => s + (Number(o.total_amount) || 0), 0);
  const cur = String(S.meta.today || '').slice(0, 7); let ym = cur;
  const link = (k, inner) => '<a class="kc-link" href="#sales/orders" data-k="' + k + '">' + inner + '</a>';
  const K = [{ k: '', icon: 'list', label: 'Total Orders', v: orders.length, tone: '' }, { k: 'draft', icon: 'draft', label: 'Draft Orders', v: drafts.length, tone: 'amber' }, { k: 'prod', icon: 'hourglass', label: 'In Production', v: cnt.prod || 0, tone: 'violet' }, { k: 'ready', icon: 'pack', label: 'Ready for Dispatch', v: cnt.ready || 0, tone: '' },
    { k: 'dispatched', icon: 'truck', label: 'Dispatched', v: cnt.dispatched || 0, tone: 'violet' }, { k: 'completed', icon: 'checkc', label: 'Completed', v: cnt.completed || 0, tone: 'green' }, { k: 'cancelled', icon: 'xc', label: 'Cancelled', v: cnt.cancelled || 0, tone: 'red' }];
  const kp = K.map((c) => link(c.k, kpiCard({ icon: c.icon, label: c.label, value: c.v, tone: c.tone, cls: 'sd-t-' + (c.tone || 'teal'), note: c.k === '' ? (cnt.await || 0) + (S.meta && S.meta.planning_enabled === false ? ' awaiting production' : ' awaiting planning') : '' }))).join('') + '<div class="kc-wrap">' + kpiCard({ icon: 'rupee', label: 'Order Value', value: inrShort(value), note: 'Excludes cancelled', tone: '', cls: 'sd-t-teal' }) + '</div>';
  const recent = orders.slice().sort((a, b) => String(b.order_id).localeCompare(String(a.order_id))).slice(0, 6);
  root.innerHTML = pageHead('Sales Dashboard', 'Sales performance, order pipeline and fulfilment at a glance.', (can('orders.create') ? '<a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : '')) +
    '<div class="sd-kpis">' + kp + '</div>' + (fuOk ? '' : '<div class="banner warn" style="margin-bottom:10px">Fulfilment progress could not be read just now, so the stage counts may be incomplete.</div>') +
    '<div class="sd-grid"><div class="panel sd-status" id="sd-status"></div>' +
    '<div class="panel"><div class="ph"><h3>Recent Orders</h3><span class="grow"></span><a href="#sales/orders" class="small sd-all">View All ' + icon('arrow').replace('<svg', '<svg width="13" height="13"') + '</a></div><div class="pb tight">' +
    (recent.length ? '<table class="t sd-recent"><thead><tr><th>Order ID</th><th>Customer</th><th class="num">Order Value</th><th>Status</th></tr></thead><tbody>' + recent.map((o) => '<tr data-oid="' + esc(o.order_id) + '"><td class="mono nowrap"><a href="#order/' + esc(o.order_id) + '">' + esc(o.order_id) + '</a></td><td>' + esc(o.customer_name) + (o.brand_name ? '<div class="muted small">' + esc(o.brand_name) + '</div>' : '') + '</td><td class="num">₹ ' + inr(o.total_amount, 0) + '</td><td>' + pill(o.status) + '</td></tr>').join('') + '</tbody></table>' : '<div class="empty"><b>No orders yet</b>Use New Sales Entry to punch the first order.</div>') + '</div></div></div>' +
    sdPipeline(orders, fu, fuOk, rmLow);
  const paint = () => { const box = $('#sd-status', root); if (!box) return; box.innerHTML = sdStatusPanel(orders, fu, ym, cur); $('#sd-prev', box).onclick = () => { ym = sdShiftMonth(ym, -1); paint(); $('#sd-prev', root).focus(); }; $('#sd-next', box).onclick = () => { if (ym < cur) { ym = sdShiftMonth(ym, 1); paint(); const n = $('#sd-next', root); (n.disabled ? $('#sd-prev', root) : n).focus(); } }; };
  paint();
}
