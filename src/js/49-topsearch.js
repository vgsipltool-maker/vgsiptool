'use strict';
/* ---------- top-bar search: sales orders (ID, customer, brand, PO, model) and customers; opens the record ---------- */
const TBS = { orders: null, at: 0, busy: false };
async function tbsLoad() {
  if (!can('orders.list') || TBS.busy || (TBS.orders && Date.now() - TBS.at < 60000)) return; TBS.busy = true;
  try { TBS.orders = (await api('orders.list')).orders; TBS.at = Date.now(); } catch (e) { /* the search just shows customers */ } finally { TBS.busy = false; }
}
function topSearchInit() {
  const q = $('#tbs-q'), box = $('#tbs-r'); if (!q) return; let hl = -1, items = [];
  const close = () => { box.hidden = true; hl = -1; };
  const draw = () => {
    const t = norm(q.value); if (t.length < 2) { close(); return; }
    const o = (TBS.orders || []).filter((x) => norm([x.order_id, x.customer_name, x.brand_name, x.customer_po, x.model_names].join(' ')).includes(t)).slice(0, 6);
    const c = (can('customers.list') ? (S.customers || []) : []).filter((x) => norm([x.customer_id, x.customer_name, x.brand_name, x.city, x.phone].join(' ')).includes(t)).slice(0, 5);
    items = o.map((x) => ({ href: '#order/' + x.order_id })).concat(c.map((x) => ({ href: '#sales/customers', cust: x.customer_name })));
    box.innerHTML = (o.length ? '<h5>Sales orders</h5>' + o.map((x, i) => '<a href="#order/' + esc(x.order_id) + '" data-i="' + i + '"><span><b>' + esc(x.order_id) + '</b> · ' + esc(x.customer_name) + '</span><span class="muted">' + esc(x.status) + '</span></a>').join('') : '') +
      (c.length ? '<h5>Customers</h5>' + c.map((x, i) => '<a href="#sales/customers" data-cust="' + esc(x.customer_name) + '" data-i="' + (o.length + i) + '"><span>' + esc(x.customer_name) + '</span><span class="muted">' + esc(x.city || '') + '</span></a>').join('') : '') +
      (!o.length && !c.length ? '<div class="none">Nothing matches “' + esc(q.value) + '”.</div>' : '');
    box.hidden = false; hl = -1;
  };
  q.addEventListener('focus', () => { tbsLoad().then(draw); }); q.addEventListener('input', () => { tbsLoad().then(draw); draw(); });
  q.addEventListener('keydown', (e) => {
    const a = $$('a', box);
    if (e.key === 'Escape') { close(); q.blur(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hl = e.key === 'ArrowDown' ? Math.min(hl + 1, a.length - 1) : Math.max(hl - 1, 0); a.forEach((x, i) => x.classList.toggle('hl', i === hl)); }
    if (e.key === 'Enter' && a.length) { e.preventDefault(); a[hl >= 0 ? hl : 0].click(); }
  });
  box.addEventListener('click', (e) => { const a = e.target.closest('a'); if (!a) return; if (a.dataset.cust) CUS.q = a.dataset.cust; close(); q.value = ''; });
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('#tbs')) close(); });
}
